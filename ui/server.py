"""Lightweight local HTTP + reverse-proxy server for the enhanced ACE Music Web UI."""

from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

UI_DIR = Path(__file__).resolve().parent
if str(UI_DIR) not in sys.path:
    sys.path.insert(0, str(UI_DIR))
import llm_assistant

OUT_DIR = Path(os.environ.get("ACEMUSIC_OUT_DIR", str(UI_DIR.parent / "output")))
BACKEND_URL = os.environ.get("ACEMUSIC_BACKEND_URL", "http://127.0.0.1:23765").rstrip("/")
UI_HOST = os.environ.get("ACEMUSIC_UI_HOST", "127.0.0.1")
UI_PORT = int(os.environ.get("ACEMUSIC_UI_PORT", "23766"))

AUDIO_RE = re.compile(r"/api/sessions/([A-Za-z0-9_-]{4,64})/(mp3|wav|flac|ogg|m4a)")
STEM_LIST_RE = re.compile(r"/api/studio/stems/([A-Za-z0-9_-]{4,64})")
STEM_FILE_RE = re.compile(r"/api/studio/stems/([A-Za-z0-9_-]{4,64})/(vocals|instrumental|drums|bass|other)")
STEM_ORDER = (("vocals", "人声"), ("instrumental", "伴奏"), ("drums", "鼓"), ("bass", "贝斯"), ("other", "其他"))
AUDIO_TYPES = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "m4a": "audio/mp4",
}
TRANSCODE_FMTS = {"ogg", "m4a"}
_audio_locks = {}
_audio_locks_guard = threading.Lock()
_ALIGN_PYTHON_CACHE = None


def _find_align_python() -> str | None:
    global _ALIGN_PYTHON_CACHE
    if _ALIGN_PYTHON_CACHE is not None:
        return _ALIGN_PYTHON_CACHE or None
    runtime_dir = Path(os.environ.get("ACEMUSIC_RUNTIME_DIR", str(UI_DIR.parent / "runtime")))
    candidates = [sys.executable]
    if runtime_dir.is_dir():
        for p in sorted(runtime_dir.glob("*/venv/Scripts/python.exe")) + sorted(runtime_dir.glob("*/venv/bin/python")):
            candidates.append(str(p))
    for py in candidates:
        try:
            r = subprocess.run(
                [py, "-c", "import torch, torchaudio, pypinyin"],
                capture_output=True,
                timeout=10,
            )
            if r.returncode == 0:
                _ALIGN_PYTHON_CACHE = py
                return py
        except Exception:
            pass
    _ALIGN_PYTHON_CACHE = ""
    return None


def _audio_stamp(vdir: Path) -> float:
    # audio.f32/export-* are rewritten on every export, so only render sources decide staleness.
    return max(
        (p.stat().st_mtime for p in vdir.iterdir() if p.name == "session.json" or p.suffix in (".npy", ".npz")),
        default=0.0,
    )


def _parse_range(header: str, size: int):
    """Returns (start, end) inclusive, None for full body, or False if unsatisfiable."""
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", (header or "").strip())
    if not m or not (m[1] or m[2]):
        return None
    if m[1]:
        start, end = int(m[1]), min(int(m[2]), size - 1) if m[2] else size - 1
    else:
        start, end = max(0, size - int(m[2])), size - 1
    return (start, end) if start <= end and start < size else False


assert _parse_range("bytes=0-", 10) == (0, 9)
assert _parse_range("bytes=2-4", 10) == (2, 4)
assert _parse_range("bytes=-3", 10) == (7, 9)
assert _parse_range("bytes=20-", 10) is False
assert _parse_range("", 10) is None

HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "host",
}


class StudioHandler(SimpleHTTPRequestHandler):
    """Serves static UI files from ui/ and proxies /api/* and /logo.jpg to acemusic.exe."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(UI_DIR), **kwargs)

    def log_message(self, fmt, *args):
        # Keep console output quiet for normal static/polling requests.
        pass

    def _should_proxy(self) -> bool:
        path_only = self.path.split("?", 1)[0]
        return (
            path_only.startswith("/api/")
            or path_only == "/api"
            or path_only in {
                "/logo.jpg",
                "/abcjs.js",
                "/score.js",
                "/score-worker.js",
                "/examples.json",
                "/step-examples.json",
                "/wsb.json",
            }
        )

    def _proxy(self):
        target = BACKEND_URL + self.path
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length > 0 else None

        headers = {
            k: v for k, v in self.headers.items() if k.lower() not in HOP_BY_HOP
        }
        # Rewrite Origin/Referer so acemusic.exe's same-origin check accepts proxied mutations.
        if "Origin" in headers:
            headers["Origin"] = BACKEND_URL
        if "Referer" in headers:
            headers["Referer"] = BACKEND_URL + "/"
        req = urllib.request.Request(target, data=body, headers=headers, method=self.command)

        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                self._write_upstream_response(resp.status, resp.headers, resp)
        except urllib.error.HTTPError as err:
            self._write_upstream_response(err.code, err.headers, err)
        except urllib.error.URLError as err:
            self._send_json(
                HTTPStatus.BAD_GATEWAY,
                {"error": f"无法连接本地 ACE Music 服务 ({BACKEND_URL})，请通过 start.bat 启动服务", "detail": str(err.reason)},
            )

    def _ensure_upstream_audio(self, vdir: Path, sid: str, fmt: str):
        cache = vdir / f"studio-cache.{fmt}"
        disp_file = vdir / f"studio-cache.{fmt}.disp"
        with _audio_locks_guard:
            lock = _audio_locks.setdefault((sid, fmt), threading.Lock())
        with lock:
            if not cache.is_file() or cache.stat().st_mtime < _audio_stamp(vdir):
                req = urllib.request.Request(f"{BACKEND_URL}/api/sessions/{sid}/{fmt}")
                tmp = cache.with_name(cache.name + ".part")
                try:
                    with urllib.request.urlopen(req, timeout=600) as resp, open(tmp, "wb") as f:
                        while chunk := resp.read(1 << 20):
                            f.write(chunk)
                        disp = resp.headers.get("Content-Disposition") or ""
                    os.replace(tmp, cache)
                    disp_file.write_text(disp, encoding="utf-8")
                except urllib.error.HTTPError as err:
                    tmp.unlink(missing_ok=True)
                    self._write_upstream_response(err.code, err.headers, err)
                    return None, None
                except (urllib.error.URLError, OSError) as err:
                    tmp.unlink(missing_ok=True)
                    self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "音频导出失败", "detail": str(err)})
                    return None, None
        return cache, disp_file

    def _transcode_audio(self, wav_path: Path, out_path: Path, fmt: str):
        tmp = out_path.with_name(out_path.name + f".part.{fmt}")
        ffmpeg = shutil.which("ffmpeg")
        try:
            if ffmpeg:
                args = ["-c:a", "libvorbis", "-q:a", "6"] if fmt == "ogg" else ["-c:a", "aac", "-b:a", "256k", "-f", "mp4"]
                res = subprocess.run(
                    [ffmpeg, "-y", "-loglevel", "error", "-i", str(wav_path), *args, str(tmp)],
                    capture_output=True,
                    text=True,
                    timeout=180,
                )
                if res.returncode != 0:
                    raise RuntimeError(res.stderr.strip() or f"ffmpeg exit {res.returncode}")
            elif fmt == "ogg":
                import soundfile as sf

                data, sr = sf.read(str(wav_path), dtype="float32")
                sf.write(str(tmp), data, sr, format="OGG", subtype="VORBIS")
            else:
                raise FileNotFoundError("未找到 ffmpeg，无法导出 M4A 格式")
            os.replace(tmp, out_path)
        except Exception:
            tmp.unlink(missing_ok=True)
            raise

    def _serve_cached_audio(self, sid: str, fmt: str):
        """acemusic.exe re-renders audio on every request (6-17s) and ignores Range, so cache it here."""
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._proxy()
        if fmt in TRANSCODE_FMTS:
            wav_cache, wav_disp = self._ensure_upstream_audio(vdir, sid, "wav")
            if not wav_cache:
                return
            cache = vdir / f"studio-cache.{fmt}"
            disp_file = vdir / f"studio-cache.{fmt}.disp"
            with _audio_locks_guard:
                lock = _audio_locks.setdefault((sid, fmt), threading.Lock())
            with lock:
                if not cache.is_file() or cache.stat().st_mtime < wav_cache.stat().st_mtime:
                    try:
                        self._transcode_audio(wav_cache, cache, fmt)
                    except FileNotFoundError as err:
                        return self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(err)})
                    except Exception as err:
                        return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{fmt.upper()} 转码失败", "detail": str(err)})
                    disp = wav_disp.read_text(encoding="utf-8") if wav_disp.is_file() else ""
                    disp = re.sub(r"\.wav\b", f".{fmt}", disp, flags=re.IGNORECASE) if disp else f'attachment; filename="{sid}.{fmt}"'
                    disp_file.write_text(disp, encoding="utf-8")
        else:
            cache, disp_file = self._ensure_upstream_audio(vdir, sid, fmt)
            if not cache:
                return

        self._serve_file_with_range(cache, AUDIO_TYPES[fmt], disp_file.read_text(encoding="utf-8") if disp_file.is_file() else "")

    def _serve_file_with_range(self, file_path: Path, content_type: str, disp: str = ""):
        size = file_path.stat().st_size
        rng = _parse_range(self.headers.get("Range"), size)
        if rng is False:
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        start, end = rng or (0, size - 1)
        self.send_response(HTTPStatus.PARTIAL_CONTENT if rng else HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(end - start + 1))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        if disp:
            self.send_header("Content-Disposition", disp)
        self.end_headers()
        try:
            with open(file_path, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0 and (chunk := f.read(min(1 << 16, left))):
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _send_json(self, status, data):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _enrich_session_detail(self, sid: str, raw: bytes) -> bytes:
        vdir = OUT_DIR / "versions" / sid
        lrc_file = vdir / "lyrics.lrc"
        style_cache = llm_assistant.read_style_cache(vdir)
        if not lrc_file.is_file() and not style_cache:
            return raw
        try:
            data = json.loads(raw.decode("utf-8"))
            if lrc_file.is_file():
                data["studio_lrc"] = lrc_file.read_text(encoding="utf-8")
            if style_cache:
                data["studio_style_cache"] = style_cache
            return json.dumps(data, ensure_ascii=False).encode("utf-8")
        except Exception:
            return raw

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}

    def _handle_llm_post(self, path_only: str):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        try:
            if path_only == "/api/studio/llm/config/save":
                return self._send_json(HTTPStatus.OK, llm_assistant.save_profile(OUT_DIR, req))
            if path_only == "/api/studio/llm/config/activate":
                return self._send_json(HTTPStatus.OK, llm_assistant.activate_profile(OUT_DIR, str(req.get("id") or "")))
            if path_only == "/api/studio/llm/config/delete":
                return self._send_json(HTTPStatus.OK, llm_assistant.delete_profile(OUT_DIR, str(req.get("id") or "")))
            if path_only == "/api/studio/llm/models":
                models = llm_assistant.fetch_models(OUT_DIR, req)
                return self._send_json(HTTPStatus.OK, {"ok": True, "models": models})
            if path_only == "/api/studio/llm/test":
                return self._send_json(HTTPStatus.OK, llm_assistant.test_profile(OUT_DIR, req))
            if path_only == "/api/studio/llm/inspire":
                res = llm_assistant.expand_inspiration(
                    OUT_DIR,
                    str(req.get("prompt") or ""),
                    bool(req.get("instrumental")),
                    str(req.get("language") or ""),
                    str(req.get("styleHint") or ""),
                    str(req.get("existingLyrics") or ""),
                )
                return self._send_json(HTTPStatus.OK, res)
            if path_only == "/api/studio/llm/analyze-audio":
                sid = str(req.get("id") or "").strip()
                if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的会话 ID"})
                vdir = OUT_DIR / "versions" / sid
                if not vdir.is_dir():
                    return self._send_json(HTTPStatus.NOT_FOUND, {"error": "未找到音频目录"})
                audio_path = self._ensure_upstream_audio(sid, "mp3")
                if not audio_path or not audio_path.is_file():
                    return self._send_json(HTTPStatus.NOT_FOUND, {"error": "无法获取参考音频文件"})
                res = llm_assistant.analyze_audio_style(OUT_DIR, sid, audio_path)
                return self._send_json(HTTPStatus.OK, res)
            if path_only == "/api/studio/llm/analyze-media":
                res = llm_assistant.analyze_media_for_song(
                    OUT_DIR,
                    req.get("images") or [],
                    str(req.get("hint") or ""),
                )
                return self._send_json(HTTPStatus.OK, res)
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown LLM endpoint"})
        except ValueError as e:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(e)})
        except Exception as e:
            return self._send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": str(e)})

    def _handle_align_lyrics(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
        try:
            raw_lyrics = req.get("lyrics") or None
            py = _find_align_python()
            if py and py != sys.executable:
                res = subprocess.run(
                    [py, str(UI_DIR / "align_lyrics.py"), str(vdir), "--json"],
                    input=json.dumps({"raw_lyrics": raw_lyrics}, ensure_ascii=False),
                    text=True,
                    capture_output=True,
                    encoding="utf-8",
                    timeout=180,
                )
                if res.returncode != 0:
                    err_msg = (res.stderr or res.stdout or "").strip().splitlines()[-1:] or ["Alignment failed"]
                    return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": err_msg[0]})
                lrc = json.loads(res.stdout).get("lrc", "")
            else:
                if str(UI_DIR) not in sys.path:
                    sys.path.insert(0, str(UI_DIR))
                from align_lyrics import align_lyrics_for_session

                lrc = align_lyrics_for_session(vdir, raw_lyrics=raw_lyrics)
            (vdir / "lyrics.lrc").write_text(lrc, encoding="utf-8")
            return self._send_json(HTTPStatus.OK, {"id": sid, "lrc": lrc})
        except Exception as exc:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_save_lyrics(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
        text = str(req.get("lyrics") or "").replace("\r\n", "\n").strip()
        lrc_file = vdir / "lyrics.lrc"
        if text:
            lrc_file.write_text(text + "\n", encoding="utf-8")
        elif lrc_file.is_file():
            lrc_file.unlink()
        return self._send_json(HTTPStatus.OK, {"id": sid, "lyrics": text})

    def _cached_stems(self, vdir: Path) -> list[dict[str, str]]:
        stems_dir = vdir / "stems"
        if not stems_dir.is_dir():
            return []
        stamp = _audio_stamp(vdir)
        files = [stems_dir / f"{k}.wav" for k, _ in STEM_ORDER]
        if all(p.is_file() and p.stat().st_mtime >= stamp for p in files):
            return [{"id": k, "label": label} for k, label in STEM_ORDER]
        return []

    def _handle_extract_stems(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
        cached = self._cached_stems(vdir)
        if cached and not req.get("force"):
            return self._send_json(HTTPStatus.OK, {"id": sid, "stems": cached})
        wav_cache, _ = self._ensure_upstream_audio(vdir, sid, "wav")
        if not wav_cache:
            return
        try:
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            from separate_stems import separate_stems_for_session

            stems = separate_stems_for_session(vdir, wav_cache)
            return self._send_json(HTTPStatus.OK, {"id": sid, "stems": stems})
        except Exception as exc:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_extract_mxl(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 20 * 1024 * 1024:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 MXL 文件大小"})
        raw = self.rfile.read(length)
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                target = None
                if "META-INF/container.xml" in zf.namelist():
                    root = ET.fromstring(zf.read("META-INF/container.xml"))
                    rf = root.find(".//{*}rootfile")
                    if rf is not None and rf.attrib.get("full-path") in zf.namelist():
                        target = rf.attrib["full-path"]
                if not target:
                    target = next((n for n in zf.namelist() if n.lower().endswith((".musicxml", ".xml")) and not n.startswith("META-INF/")), None)
                if not target:
                    return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "MXL 压缩包中未找到 MusicXML 文件"})
                return self._send_json(HTTPStatus.OK, {"xml": zf.read(target).decode("utf-8", errors="replace")})
        except Exception as e:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"MXL 解压失败: {e}"})

    def _enrich_sessions_payload(self, raw: bytes) -> bytes:
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            return raw
        sessions = data.get("sessions")
        if not isinstance(sessions, list):
            return raw
        for item in sessions:
            sid = item.get("id")
            if not sid:
                continue
            session_file = OUT_DIR / "versions" / sid / "session.json"
            try:
                sess = json.loads(session_file.read_text(encoding="utf-8"))
                opts = sess.get("options", {})
                song = sess.get("song", {})
            except Exception:
                opts, song = {}, {}
            if opts.get("upload"):
                item["source"] = "upload"
            elif opts.get("score"):
                item["source"] = "cover"
            else:
                item["source"] = "generated"
            item["seconds"] = item.get("seconds") or song.get("seconds") or opts.get("duration")
            item["bpm"] = opts.get("bpm") or item.get("bpm")
            item["keyscale"] = opts.get("keyscale") or item.get("keyscale")
            item["timesignature"] = opts.get("timesignature") or item.get("timesignature")
            item["has_lyrics"] = bool((opts.get("lyrics") or "").strip())
        return json.dumps(data, ensure_ascii=False).encode("utf-8")

    def _write_upstream_response(self, status, headers, stream):
        path_only = self.path.split("?", 1)[0]
        detail_m = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{4,64})", path_only)
        if self.command == "GET" and status == 200 and (path_only == "/api/sessions" or detail_m):
            raw = stream.read()
            body = self._enrich_sessions_payload(raw) if path_only == "/api/sessions" else self._enrich_session_detail(detail_m.group(1), raw)
            self.send_response(status)
            for k, v in headers.items():
                if k.lower() not in HOP_BY_HOP and k.lower() != "content-length":
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        self.send_response(status)
        for k, v in headers.items():
            if k.lower() not in HOP_BY_HOP:
                self.send_header(k, v)
        self.end_headers()
        try:
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Browser aborted range request or switched tracks mid-stream.
            pass

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/studio-config":
            payload = json.dumps(
                {"backend_url": BACKEND_URL, "ui_port": UI_PORT}, ensure_ascii=False
            ).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        audio_m = AUDIO_RE.fullmatch(self.path.split("?", 1)[0])
        if audio_m:
            return self._serve_cached_audio(audio_m[1], audio_m[2])
        stem_file_m = STEM_FILE_RE.fullmatch(self.path.split("?", 1)[0])
        if stem_file_m:
            sid, stem = stem_file_m[1], stem_file_m[2]
            wav = OUT_DIR / "versions" / sid / "stems" / f"{stem}.wav"
            if not wav.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "分轨文件尚未生成"})
            return self._serve_file_with_range(wav, "audio/wav", f'attachment; filename="{sid}-{stem}.wav"')
        stem_list_m = STEM_LIST_RE.fullmatch(self.path.split("?", 1)[0])
        if stem_list_m:
            vdir = OUT_DIR / "versions" / stem_list_m[1]
            if not vdir.is_dir():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
            return self._send_json(HTTPStatus.OK, {"id": stem_list_m[1], "stems": self._cached_stems(vdir)})
        if self.path.split("?", 1)[0] == "/api/studio/llm/config":
            return self._send_json(HTTPStatus.OK, llm_assistant.get_masked_config(OUT_DIR))
        if self._should_proxy():
            return self._proxy()
        if self.path == "/" or self.path.startswith("/?"):
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        path_only = self.path.split("?", 1)[0]
        if path_only.startswith("/api/studio/llm/"):
            return self._handle_llm_post(path_only)
        if path_only == "/api/studio/align-lyrics":
            return self._handle_align_lyrics()
        if path_only == "/api/studio/save-lyrics":
            return self._handle_save_lyrics()
        if path_only == "/api/studio/stems":
            return self._handle_extract_stems()
        if path_only == "/api/studio/extract-mxl":
            return self._handle_extract_mxl()
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_PUT(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_PATCH(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_DELETE(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_OPTIONS(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NO_CONTENT)


def main():
    # Self-check: ensure index.html exists before binding.
    assert (UI_DIR / "index.html").is_file(), f"Missing {UI_DIR / 'index.html'}"
    server = ThreadingHTTPServer((UI_HOST, UI_PORT), StudioHandler)
    print(f"ACE Music Studio UI running at http://{UI_HOST}:{UI_PORT} -> {BACKEND_URL}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    sys.exit(main())
