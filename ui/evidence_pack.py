"""Build portable ownership/creation evidence packages (歌名-权属证据.zip).

Uses Python standard library only. Finished audio and covers are intentionally
excluded from the archive; instead, SHA-256 fingerprints of available rendered
audio files are recorded in the summary reports and SHA256SUMS.txt to bind the
evidence pack to the separately uploaded track.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import html
import json
import os
import re
import secrets
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

import score_converter

DEFAULT_TSA_URLS = (
    "http://timestamp.digicert.com",
    "https://freetsa.org/tsr",
)

# DER-encoded AlgorithmIdentifier for SHA-256 (OID 2.16.840.1.101.3.4.2.1 + NULL)
_SHA256_ALG_ID = bytes.fromhex("300d06096086480165030402010500")

_SENSITIVE_KEY_RE = re.compile(
    r"(api[_-]?key|secret|token|password|passwd|authorization|cookie|credential)",
    re.IGNORECASE,
)
_ABS_PATH_RE = re.compile(
    r"^(?:[A-Za-z]:[\\/]|/(?:Users|home|root|var|tmp|opt|mnt|media|private|Volumes)/)"
)
_MILESTONE_EVENTS = frozenset(
    {"status", "metadata", "metadata_preview", "stage_handoff", "stage_end", "first_pcm", "abc"}
)
_DEFAULT_STEM_ORDER: tuple[tuple[str, str], ...] = (
    ("vocals", "人声"),
    ("instrumental", "伴奏"),
    ("drums", "鼓"),
    ("bass", "贝斯"),
    ("other", "其他"),
)
_AUDIO_CANDIDATES = (
    ("wav", "studio-cache.wav"),
    ("flac", "studio-cache.flac"),
    ("mp3", "studio-cache.mp3"),
)
SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
LINEAGE_SIDECAR = "studio-lineage.json"
MAX_LINEAGE_DEPTH = 10


def sanitize_filename(name: str, fallback: str = "未命名作品", max_len: int = 80) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", str(name or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ._")
    if not cleaned:
        return fallback
    return cleaned[:max_len].rstrip(" ._") or fallback


def _utc_iso(ts: float | None = None) -> str:
    if ts is None:
        return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    return dt.datetime.fromtimestamp(float(ts), tz=dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def _local_iso(ts: float | None = None) -> str:
    if ts is None:
        return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    return dt.datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d %H:%M:%S")


def _strip_host_paths(obj: Any) -> Any:
    """Recursively redact secrets and host-local absolute paths."""
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for k, v in obj.items():
            ks = str(k)
            if _SENSITIVE_KEY_RE.search(ks):
                out[ks] = "[REDACTED]"
            else:
                out[ks] = _strip_host_paths(v)
        return out
    if isinstance(obj, list):
        return [_strip_host_paths(item) for item in obj]
    if isinstance(obj, str):
        s = obj.strip()
        if _ABS_PATH_RE.match(s):
            name = os.path.basename(s.rstrip("\\/"))
            return f"[LOCAL_PATH]/{name}" if name else "[LOCAL_PATH]"
        return obj
    return obj


def _read_lineage_sidecar(vdir: Path) -> dict[str, Any]:
    path = vdir / LINEAGE_SIDECAR
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _detect_local_mode(sess: dict[str, Any], sidecar: dict[str, Any] | None = None) -> tuple[str, str | None]:
    opts = sess.get("options") if isinstance(sess.get("options"), dict) else {}
    song = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    sc = sidecar or {}
    repaired_from = str(opts.get("repaired_from") or "").strip()
    if repaired_from:
        return ("repaired", repaired_from)
    ref_id = str(opts.get("reference_id") or song.get("reference_id") or sc.get("reference_id") or "").strip()
    if ref_id:
        return ("cover", ref_id)
    if opts.get("score") or opts.get("reference_title") or sc.get("reference_title"):
        return ("cover", None)
    if opts.get("upload"):
        return ("upload", None)
    return ("original", None)


def _read_session_title_and_time(vdir: Path, sess: dict[str, Any]) -> tuple[str, float]:
    song_disk: dict[str, Any] = {}
    song_path = vdir / "song.json"
    if song_path.is_file():
        try:
            loaded = json.loads(song_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                song_disk = loaded
        except Exception:
            song_disk = {}
    song_in = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    title = str(song_disk.get("title") or song_in.get("title") or vdir.name).strip() or "未命名作品"
    updated_ts = sess.get("updated")
    if isinstance(updated_ts, (int, float)) and updated_ts > 0:
        created_ts = float(updated_ts)
    else:
        try:
            created_ts = (vdir / "session.json").stat().st_mtime
        except OSError:
            created_ts = 0.0
    return title, created_ts


def resolve_provenance(vdir: Path, sess: dict[str, Any] | None = None) -> dict[str, Any]:
    """Resolve local-lineage provenance (JSON-only; never hashes audio files)."""
    cur_sess = sess
    if cur_sess is None:
        session_path = vdir / "session.json"
        if not session_path.is_file():
            return {
                "source_mode": "original",
                "source_label": "AI 原创生成",
                "is_derived": False,
                "self_derived": False,
                "lineage_complete": True,
                "root_id": "",
                "root_title": "",
                "ancestors": [],
            }
        try:
            loaded = json.loads(session_path.read_text(encoding="utf-8"))
            cur_sess = loaded if isinstance(loaded, dict) else {}
        except Exception:
            return {
                "source_mode": "original",
                "source_label": "AI 原创生成",
                "is_derived": False,
                "self_derived": False,
                "lineage_complete": True,
                "root_id": "",
                "root_title": "",
                "ancestors": [],
            }

    cur_id = str(cur_sess.get("id") or vdir.name).strip() or vdir.name
    cur_mode, parent_id = _detect_local_mode(cur_sess, _read_lineage_sidecar(vdir))

    ancestors_rev: list[dict[str, Any]] = []
    visited: set[str] = {cur_id}
    versions_dir = vdir.parent
    lineage_complete = True

    while parent_id:
        if len(ancestors_rev) >= MAX_LINEAGE_DEPTH:
            lineage_complete = False
            break
        if not SESSION_ID_RE.fullmatch(parent_id) or parent_id in visited:
            lineage_complete = False
            break
        visited.add(parent_id)
        pdir = versions_dir / parent_id
        psess_path = pdir / "session.json"
        if not psess_path.is_file():
            lineage_complete = False
            break
        try:
            psess = json.loads(psess_path.read_text(encoding="utf-8"))
            if not isinstance(psess, dict):
                lineage_complete = False
                break
        except Exception:
            lineage_complete = False
            break
        pmode, next_parent_id = _detect_local_mode(psess, _read_lineage_sidecar(pdir))
        ptitle, pts = _read_session_title_and_time(pdir, psess)
        ancestors_rev.append(
            {
                "session_id": str(psess.get("id") or parent_id).strip() or parent_id,
                "title": ptitle,
                "local_mode": pmode,
                "created_utc": _utc_iso(pts) if pts else "",
                "created_local": _local_iso(pts) if pts else "",
            }
        )
        parent_id = next_parent_id

    ancestors = list(reversed(ancestors_rev))
    root_verified_original = (
        cur_mode in ("cover", "repaired")
        and len(ancestors) > 0
        and lineage_complete
        and ancestors[0]["local_mode"] == "original"
        and all(a["local_mode"] != "upload" for a in ancestors)
    )

    if root_verified_original:
        if cur_mode == "cover":
            source_mode, source_label, is_derived, self_derived = ("self_cover", "原创改版 / 改词翻唱", False, True)
        else:
            source_mode, source_label, is_derived, self_derived = ("self_repaired", "原创局部重绘 / 修复", False, True)
    elif cur_mode == "repaired":
        source_mode, source_label, is_derived, self_derived = ("repaired", "AI 局部重绘 / 修复", True, False)
    elif cur_mode == "cover":
        source_mode, source_label, is_derived, self_derived = ("cover", "基于参考音频翻唱 / 改编", True, False)
    elif cur_mode == "upload":
        source_mode, source_label, is_derived, self_derived = ("upload", "本地上传音频", True, False)
    else:
        source_mode, source_label, is_derived, self_derived = ("original", "AI 原创生成", False, False)

    return {
        "source_mode": source_mode,
        "source_label": source_label,
        "is_derived": is_derived,
        "self_derived": self_derived,
        "lineage_complete": lineage_complete,
        "root_id": ancestors[0]["session_id"] if ancestors else "",
        "root_title": ancestors[0]["title"] if ancestors else "",
        "ancestors": ancestors,
    }


def _detect_source_mode(sess: dict[str, Any]) -> tuple[str, str, bool]:
    mode, _ = _detect_local_mode(sess)
    if mode == "repaired":
        return ("repaired", "AI 局部重绘 / 修复", True)
    if mode == "cover":
        return ("cover", "基于参考音频翻唱 / 改编", True)
    if mode == "upload":
        return ("upload", "本地上传音频", True)
    return ("original", "AI 原创生成", False)


def _hash_file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def _audio_stamp(vdir: Path) -> float:
    stamps = []
    for name in ("session.json", "audio.f32", "decoded.npy"):
        p = vdir / name
        if p.is_file():
            try:
                stamps.append(p.stat().st_mtime)
            except OSError:
                pass
    return max(stamps) if stamps else 0.0


def _collect_referenced_audio(vdir: Path, title: str) -> list[dict[str, Any]]:
    """Compute SHA-256 fingerprints of rendered audio without bundling them."""
    items: list[dict[str, Any]] = []
    safe_title = sanitize_filename(title)
    for fmt, fname in _AUDIO_CANDIDATES:
        p = vdir / fname
        if not p.is_file():
            continue
        try:
            st = p.stat()
            items.append(
                {
                    "filename": f"{safe_title}.{fmt}",
                    "cache_name": fname,
                    "format": fmt.upper(),
                    "size_bytes": st.st_size,
                    "sha256": _hash_file_sha256(p),
                    "mtime_utc": _utc_iso(st.st_mtime),
                }
            )
        except OSError:
            continue
    return items


def _extract_timeline_and_abc(vdir: Path, sess: dict[str, Any]) -> tuple[list[dict[str, Any]], str]:
    opts = sess.get("options") if isinstance(sess.get("options"), dict) else {}
    abc = str(opts.get("score") or "").strip()
    timeline: list[dict[str, Any]] = []
    events_path = vdir / "events.jsonl"
    if not events_path.is_file():
        return timeline, abc
    abc_chunks = 0
    abc_last_t: Any = None
    try:
        with open(events_path, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                if not isinstance(ev, dict):
                    continue
                kind = str(ev.get("event") or "")
                if kind not in _MILESTONE_EVENTS:
                    continue
                if kind == "abc":
                    cand = str(ev.get("text") or ev.get("abc") or ev.get("score") or "").strip()
                    if cand:
                        abc = cand
                    abc_chunks += 1
                    abc_last_t = ev.get("elapsed") if ev.get("elapsed") is not None else (ev.get("t") or ev.get("ts") or ev.get("time"))
                    continue
                compact: dict[str, Any] = {"event": kind}
                for k in ("t", "ts", "time", "stage", "status", "message", "elapsed", "duration", "seconds", "bpm", "keyscale", "timesignature"):
                    if k in ev and ev[k] not in (None, ""):
                        compact[k] = ev[k]
                if kind in ("metadata", "metadata_preview") and isinstance(ev.get("data"), dict):
                    compact["data"] = _strip_host_paths(ev["data"])
                timeline.append(compact)
    except OSError:
        pass
    if abc_chunks > 0:
        timeline.append(
            {
                "event": "abc_summary",
                "chunks": abc_chunks,
                "elapsed": abc_last_t,
                "chars": len(abc),
            }
        )
    return timeline, abc


# --- Minimal ASN.1 DER helpers for RFC 3161 TimeStampReq / PKIStatusInfo ---


def _der_len(n: int) -> bytes:
    if n < 0x80:
        return bytes([n])
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(raw)]) + raw


def _der_tlv(tag: int, body: bytes) -> bytes:
    return bytes([tag]) + _der_len(len(body)) + body


def _der_int(value: int) -> bytes:
    if value == 0:
        raw = b"\x00"
    else:
        raw = value.to_bytes((value.bit_length() + 7) // 8, "big")
        if raw[0] & 0x80:
            raw = b"\x00" + raw
    return _der_tlv(0x02, raw)


def _der_read_tlv(data: bytes, offset: int = 0) -> tuple[int, bytes, int]:
    if offset + 2 > len(data):
        raise ValueError("Truncated DER element")
    tag = data[offset]
    offset += 1
    first = data[offset]
    offset += 1
    if first < 0x80:
        length = first
    else:
        num_bytes = first & 0x7F
        if num_bytes == 0 or offset + num_bytes > len(data):
            raise ValueError("Invalid DER length")
        length = int.from_bytes(data[offset : offset + num_bytes], "big")
        offset += num_bytes
    end = offset + length
    if end > len(data):
        raise ValueError("DER content exceeds buffer")
    return tag, data[offset:end], end


def build_rfc3161_request(data: bytes) -> tuple[bytes, bytes]:
    """Build a DER-encoded RFC 3161 TimeStampReq for SHA-256(data)."""
    digest = hashlib.sha256(data).digest()
    nonce = int.from_bytes(secrets.token_bytes(8), "big") | (1 << 62)
    message_imprint = _der_tlv(0x30, _SHA256_ALG_ID + _der_tlv(0x04, digest))
    req_body = _der_int(1) + message_imprint + _der_int(nonce) + _der_tlv(0x01, b"\xff")
    return _der_tlv(0x30, req_body), digest


def _parse_tsr_status(tsr: bytes) -> int | None:
    """Return PKIStatus integer (0=granted, 1=grantedWithMods) or None if invalid."""
    try:
        outer_tag, outer_body, _ = _der_read_tlv(tsr, 0)
        if outer_tag != 0x30:
            return None
        info_tag, info_body, _ = _der_read_tlv(outer_body, 0)
        if info_tag != 0x30:
            return None
        status_tag, status_body, _ = _der_read_tlv(info_body, 0)
        if status_tag != 0x02 or not status_body:
            return None
        return int.from_bytes(status_body, "big", signed=True)
    except Exception:
        return None


def request_rfc3161_timestamp(
    data: bytes,
    tsa_url: str | None = None,
    timeout: float = 12.0,
) -> dict[str, Any]:
    """Request an RFC 3161 timestamp token for `data`. Never raises on network failure."""
    tsq, digest = build_rfc3161_request(data)
    requested_at = _utc_iso()
    candidates: list[str] = []
    if tsa_url and tsa_url.strip():
        u = tsa_url.strip()
        if not (u.startswith("http://") or u.startswith("https://")):
            return {
                "status": "failed",
                "tsa_url": u,
                "error": "TSA 地址必须以 http:// 或 https:// 开头",
                "digest_hex": digest.hex(),
                "requested_at_utc": requested_at,
            }
        candidates.append(u)
    else:
        candidates.extend(DEFAULT_TSA_URLS)

    last_err: Exception | str = "未收到有效响应"
    last_url = candidates[0]
    for url in candidates:
        last_url = url
        req = urllib.request.Request(
            url,
            data=tsq,
            headers={"Content-Type": "application/timestamp-query"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if getattr(resp, "status", 200) != 200:
                    last_err = f"HTTP {resp.status}"
                    continue
                raw = resp.read(256 * 1024)
            pki_status = _parse_tsr_status(raw)
            if pki_status in (0, 1):
                return {
                    "status": "ok",
                    "tsa_url": url,
                    "pki_status": pki_status,
                    "tsq": tsq,
                    "tsr": raw,
                    "digest_hex": digest.hex(),
                    "requested_at_utc": requested_at,
                }
            last_err = f"TSA 返回无效状态 ({pki_status})"
        except urllib.error.HTTPError as err:
            last_err = f"HTTP {err.code}"
        except Exception as err:
            last_err = str(err)
    return {
        "status": "failed",
        "tsa_url": last_url,
        "error": str(last_err),
        "digest_hex": digest.hex(),
        "requested_at_utc": requested_at,
    }


def _fmt_bytes(n: int) -> str:
    if n < 1024:
        return f"{n} B"
    if n < 1024 * 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n / (1024 * 1024):.2f} MB"


def _fmt_duration(sec: float | int | None) -> str:
    try:
        total = max(0, int(round(float(sec or 0))))
    except (TypeError, ValueError):
        return "-"
    if total == 0:
        return "-"
    m, s = divmod(total, 60)
    return f"{m}:{s:02d} ({total}s)"


def render_summary_txt(ctx: dict[str, Any]) -> str:
    lines: list[str] = [
        "============================================================",
        "  ACE-Music 作品权属与创作过程说明",
        "============================================================",
        "",
        "【一、作品基本信息】",
        f"  作品名称: {ctx['title']}",
        f"  会话 ID : {ctx['session_id']}",
        f"  来源类型: {ctx['source_label']} ({ctx['source_mode']})",
        f"  作品时长: {_fmt_duration(ctx.get('duration_sec'))}",
        f"  创建时间: {ctx.get('created_local') or '-'} ({ctx.get('created_utc') or '-'})",
        f"  导出时间: {ctx['exported_local']} ({ctx['exported_utc']})",
        "",
        "【二、权属署名】",
        f"  权利人 / 署名: {ctx.get('author') or '（未填写）'}",
        f"  作词         : {ctx.get('lyricist') or '（未填写）'}",
        f"  作曲         : {ctx.get('composer') or '（未填写）'}",
        "",
    ]
    if ctx["is_derived"]:
        lines.extend(
            [
                "【三、来源与合规风险提示】",
                f"  ! 注意：本作品被识别为「{ctx['source_label']}」，并非纯 AI 原创生成。",
                "    如涉及他人参考音频、曲谱或上传素材，请确认已获得合法授权，",
                "    并在上传平台时如实申报改编/翻唱来源，切勿作为纯原创提交。",
                "",
            ]
        )
    elif ctx.get("self_derived"):
        lines.extend(
            [
                "【三、来源与合规提示】",
                f"  本作品基于本地 AI 原创源曲《{ctx.get('root_title') or ctx.get('root_id')}》（{ctx.get('root_id')}）二次迭代生成。",
                "  证据包已一并附带源曲创作参数、歌词、时间线与成品 SHA-256 指纹，形成完整自证链条。",
                "  本证据包属于创作过程留痕与平台审核辅助材料，不等同于法定版权登记证书。",
                "",
            ]
        )
    else:
        lines.extend(
            [
                "【三、来源与合规提示】",
                "  本作品在本地 ACE-Music Studio 中通过 AI 辅助生成，未检测到上游上传音频或参考曲谱。",
                "  本证据包属于创作过程留痕与平台审核辅助材料，不等同于法定版权登记证书；",
                "  请按目标平台要求如实申报 AI 辅助创作属性。",
                "",
            ]
        )

    lineage_chain = ctx.get("lineage_chain") or []
    if len(lineage_chain) > 1:
        lines.append("【创作血统链（源曲溯源）】")
        for idx, item in enumerate(lineage_chain, start=1):
            role = "源曲" if idx == 1 else ("当前作品" if idx == len(lineage_chain) else "中间版本")
            lines.append(
                f"  {idx}. [{role}] {item.get('title')} ({item.get('session_id')}) · {item.get('local_mode')} · {item.get('created_local') or '-'}"
            )
            auds = item.get("referenced_audio") or []
            if auds:
                lines.append(f"     音频 SHA-256: {auds[0]['sha256']} ({auds[0]['format']})")
        lines.append("")

    params = ctx.get("params_summary") or {}
    lines.append("【四、核心创作参数】")
    for k, v in params.items():
        lines.append(f"  {k}: {v}")
    lines.append("")

    if ctx.get("caption"):
        lines.extend(["【五、风格提示词 (Caption)】", ctx["caption"].strip(), ""])
    if ctx.get("plan_caption"):
        lines.extend(["【六、编曲规划提示词 (Plan Caption)】", ctx["plan_caption"].strip(), ""])
    if ctx.get("lyrics"):
        lines.extend(["【七、歌词内容】", ctx["lyrics"].strip(), ""])

    lines.append("【八、关联成品音频 SHA-256 指纹（未打包音频本体）】")
    ref_audio = ctx.get("referenced_audio") or []
    if ref_audio:
        for item in ref_audio:
            lines.append(
                f"  - {item['format']} ({item['filename']}, {_fmt_bytes(item['size_bytes'])})"
            )
            lines.append(f"    SHA-256: {item['sha256']}")
            lines.append(f"    修改时间: {item['mtime_utc']}")
    else:
        lines.append("  （当前本地未找到 studio-cache.wav/flac/mp3 成品缓存文件）")
    lines.append("")

    lines.append("【九、证据包核心文件 SHA-256 清单】")
    for entry in ctx.get("file_entries") or []:
        lines.append(f"  {entry['sha256']}  {entry['arcname']} ({_fmt_bytes(entry['size'])})")
    lines.append("")

    lines.append("【十、RFC 3161 可信时间戳】")
    tsa_state = ctx.get("tsa_state", "skipped")
    if tsa_state == "requested":
        lines.append("  已启用在线可信时间戳：请求结果与验证说明将在打包完成后写入 04-可信时间戳/ 目录。")
    else:
        lines.append("  未启用（离线导出）。如需第三方时间证明，可在导出时勾选 RFC 3161 可信时间戳。")
    lines.append("")

    lines.extend(
        [
            "【十一、原创 / AI 辅助创作声明参考模板】",
            f"  本人（{ctx.get('author') or '__________'}）确认作品《{ctx['title']}》的上述参数、词曲与时间戳记录",
            "  均为本人在本地创作环境中真实产生。提交平台时本人承诺如实披露创作方式与来源，",
            "  对所提交内容的真实性与合法性承担相应责任。",
            "",
            "  签署人：____________________    日期：____________________",
            "",
        ]
    )
    return "\n".join(lines)


def render_summary_html(ctx: dict[str, Any]) -> str:
    esc = html.escape
    params_rows = "".join(
        f"<tr><th>{esc(str(k))}</th><td class=\"mono\">{esc(str(v))}</td></tr>"
        for k, v in (ctx.get("params_summary") or {}).items()
    )
    ref_audio = ctx.get("referenced_audio") or []
    if ref_audio:
        audio_rows = "".join(
            "<tr>"
            f"<td>{esc(item['format'])}</td>"
            f"<td>{esc(item['filename'])}</td>"
            f"<td>{esc(_fmt_bytes(item['size_bytes']))}</td>"
            f"<td class=\"mono break\">{esc(item['sha256'])}</td>"
            "</tr>"
            for item in ref_audio
        )
        audio_block = (
            "<table><thead><tr><th>格式</th><th>参考文件名</th><th>大小</th><th>SHA-256 指纹</th></tr></thead>"
            f"<tbody>{audio_rows}</tbody></table>"
        )
    else:
        audio_block = "<p class=\"muted\">当前本地未检测到 studio-cache.wav/flac/mp3 成品缓存文件。</p>"

    file_rows = "".join(
        "<tr>"
        f"<td>{esc(e['arcname'])}</td>"
        f"<td>{esc(_fmt_bytes(e['size']))}</td>"
        f"<td class=\"mono break\">{esc(e['sha256'])}</td>"
        "</tr>"
        for e in (ctx.get("file_entries") or [])
    )

    warn_html = ""
    if ctx["is_derived"]:
        warn_html = (
            "<div class=\"callout warn\">"
            f"<strong>来源风险提示：</strong>本作品被识别为「{esc(ctx['source_label'])}」，并非纯 AI 原创生成。"
            "若涉及他人音频、曲谱或上传素材，请确认已获授权并在平台如实申报来源。"
            "</div>"
        )
    elif ctx.get("self_derived"):
        warn_html = (
            "<div class=\"callout ok\">"
            f"<strong>原创溯源已核验：</strong>本作品基于本人本地 AI 原创源曲《{esc(ctx.get('root_title') or ctx.get('root_id'))}》"
            f"（<span class=\"mono\">{esc(ctx.get('root_id'))}</span>）迭代/改词生成。"
            "源曲参数、歌词、时间线及成品 SHA-256 已一并打包，构成完整权属链。"
            "</div>"
        )
    else:
        warn_html = (
            "<div class=\"callout\">"
            "本证据包记录本地 AI 辅助创作过程与哈希指纹，用作平台审核辅助材料，"
            "<strong>不等同于法定版权登记证书</strong>。请按目标平台规则如实申报 AI 创作属性。"
            "</div>"
        )

    lineage_chain = ctx.get("lineage_chain") or []
    lineage_html = ""
    if len(lineage_chain) > 1:
        l_rows = "".join(
            "<tr>"
            f"<td>{idx}</td>"
            f"<td>{esc('源曲' if idx == 1 else ('当前作品' if idx == len(lineage_chain) else '中间版本'))}</td>"
            f"<td>{esc(item.get('title'))}<br><span class=\"mono muted\">{esc(item.get('session_id'))}</span></td>"
            f"<td>{esc(item.get('local_mode'))}</td>"
            f"<td>{esc(item.get('created_local') or '-')}</td>"
            f"<td class=\"mono break\">{esc((item.get('referenced_audio') or [{}])[0].get('sha256', '-'))}</td>"
            "</tr>"
            for idx, item in enumerate(lineage_chain, start=1)
        )
        lineage_html = (
            "<section class=\"card\"><h2>创作血统链（源曲溯源）</h2>"
            "<table><thead><tr><th>#</th><th>角色</th><th>作品 / 会话 ID</th><th>类型</th><th>创建时间</th><th>成品 SHA-256</th></tr></thead>"
            f"<tbody>{l_rows}</tbody></table></section>"
        )

    caption_html = (
        f"<section class=\"card\"><h2>风格提示词 (Caption)</h2><pre>{esc(ctx['caption'].strip())}</pre></section>"
        if ctx.get("caption")
        else ""
    )
    plan_html = (
        f"<section class=\"card\"><h2>编曲规划 (Plan Caption)</h2><pre>{esc(ctx['plan_caption'].strip())}</pre></section>"
        if ctx.get("plan_caption")
        else ""
    )
    lyrics_html = (
        f"<section class=\"card\"><h2>歌词内容</h2><pre>{esc(ctx['lyrics'].strip())}</pre></section>"
        if ctx.get("lyrics")
        else ""
    )
    tsa_note = (
        "已请求在线 RFC 3161 可信时间戳，凭证与 OpenSSL 验证命令见包内 <code>04-可信时间戳/</code> 目录。"
        if ctx.get("tsa_state") == "requested"
        else "未启用（纯离线导出）。如需第三方时间证明，可在导出时勾选 RFC 3161 可信时间戳。"
    )
    author_disp = esc(ctx.get("author") or "（未填写）")
    lyricist_disp = esc(ctx.get("lyricist") or "（未填写）")
    composer_disp = esc(ctx.get("composer") or "（未填写）")

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(ctx['title'])} - 权属与创作说明</title>
<style>
  :root {{ --ink:#171717; --muted:#525252; --line:#d4d4d4; --bg:#f5f5f4; --card:#ffffff; --warn-bg:#fef3c7; --warn-bd:#d97706; --warn-ink:#78350f; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; padding:28px 18px 48px; background:var(--bg); color:var(--ink); font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; }}
  .wrap {{ max-width:860px; margin:0 auto; }}
  .topbar {{ display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:18px; }}
  h1 {{ margin:0 0 4px; font-size:24px; letter-spacing:-0.01em; }}
  h2 {{ margin:0 0 10px; font-size:15px; border-bottom:1px solid var(--line); padding-bottom:6px; }}
  .subtitle {{ color:var(--muted); font-size:13px; }}
  .print-btn {{ padding:8px 14px; border:1px solid #171717; background:#171717; color:#fff; border-radius:6px; font-size:13px; cursor:pointer; white-space:nowrap; }}
  .card {{ background:var(--card); border:1px solid var(--line); border-radius:8px; padding:16px 18px; margin-bottom:14px; break-inside:avoid; }}
  .callout {{ background:#f0f4ff; border-left:4px solid #2950ff; padding:10px 14px; border-radius:4px; margin-bottom:14px; font-size:13px; }}
  .callout.warn {{ background:var(--warn-bg); border-left-color:var(--warn-bd); color:var(--warn-ink); }}
  .callout.ok {{ background:#ecfdf5; border-left-color:#10b981; color:#065f46; }}
  .meta-grid {{ display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 20px; font-size:13px; }}
  .meta-grid div strong {{ color:var(--muted); font-weight:600; margin-right:6px; }}
  table {{ width:100%; border-collapse:collapse; font-size:12.5px; }}
  th, td {{ text-align:left; padding:6px 8px; border-bottom:1px solid #e5e5e5; vertical-align:top; }}
  th {{ width:170px; color:var(--muted); font-weight:600; }}
  thead th {{ width:auto; background:#fafafa; }}
  pre {{ margin:0; white-space:pre-wrap; word-break:break-word; font:12.5px/1.6 ui-monospace,SFMono-Regular,Consolas,"Microsoft YaHei",monospace; background:#fafafa; padding:10px 12px; border-radius:6px; border:1px solid #ececec; }}
  .mono {{ font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; }}
  .break {{ word-break:break-all; }}
  .muted {{ color:var(--muted); }}
  .sign-row {{ display:flex; justify-content:space-between; margin-top:22px; padding-top:10px; font-size:13px; }}
  @media print {{
    body {{ background:#fff; padding:0; }}
    .wrap {{ max-width:none; }}
    .no-print {{ display:none !important; }}
    .card {{ border-color:#bbb; margin-bottom:10px; padding:12px 14px; }}
    @page {{ size:A4; margin:14mm; }}
  }}
</style>
</head>
<body>
<div class="wrap">
  <header class="topbar">
    <div>
      <h1>{esc(ctx['title'])}</h1>
      <div class="subtitle">ACE-Music 作品权属与创作过程说明 · 会话 <span class="mono">{esc(ctx['session_id'])}</span></div>
    </div>
    <button type="button" class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button>
  </header>

  {warn_html}

  <section class="card">
    <h2>基本信息与权属署名</h2>
    <div class="meta-grid">
      <div><strong>来源类型:</strong>{esc(ctx['source_label'])}</div>
      <div><strong>作品时长:</strong>{esc(_fmt_duration(ctx.get('duration_sec')))}</div>
      <div><strong>创建时间:</strong>{esc(ctx.get('created_local') or '-')}</div>
      <div><strong>导出时间:</strong>{esc(ctx['exported_local'])}</div>
      <div><strong>权利人/署名:</strong>{author_disp}</div>
      <div><strong>作词:</strong>{lyricist_disp}</div>
      <div><strong>作曲:</strong>{composer_disp}</div>
      <div><strong>可信时间戳:</strong>{tsa_note}</div>
    </div>
  </section>

  <section class="card">
    <h2>核心创作参数</h2>
    <table><tbody>{params_rows}</tbody></table>
  </section>

  {lineage_html}
  {caption_html}
  {plan_html}
  {lyrics_html}

  <section class="card">
    <h2>关联成品音频 SHA-256 指纹（未打包音频本体）</h2>
    <p class="muted" style="margin:0 0 8px;font-size:12px;">为控制附件体积，本压缩包不含成品音频与封面。以下指纹用于与平台单独上传的音频文件一一核验绑定。</p>
    {audio_block}
  </section>

  <section class="card">
    <h2>证据包核心文件 SHA-256 清单</h2>
    <table>
      <thead><tr><th>包内路径</th><th>大小</th><th>SHA-256</th></tr></thead>
      <tbody>{file_rows}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>声明参考模板</h2>
    <p style="margin:0;">本人（{author_disp}）确认《{esc(ctx['title'])}》的上述创作参数、词曲文本与时间记录均产生于本地创作环境，并承诺在提交各平台时如实申报创作方式与素材来源，对其真实性与合法性负责。</p>
    <div class="sign-row">
      <span>签署人：______________________</span>
      <span>日期：______________________</span>
    </div>
  </section>
</div>
</body>
</html>
"""


def _unique_dest(dest_dir: Path, base_name: str, suffix: str = ".zip") -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    candidate = dest_dir / f"{base_name}{suffix}"
    idx = 1
    while candidate.exists():
        candidate = dest_dir / f"{base_name} ({idx}){suffix}"
        idx += 1
    return candidate


def _wrap_staff_svg_html(svg: str, title: str) -> str:
    """Validate and wrap one or more ABCJS-rendered staff SVGs in a printable A4 HTML document."""
    raw = (svg or "").strip()
    if not raw or len(raw) > 5 * 1024 * 1024:
        return ""
    svgs = re.findall(r"<svg\b[^>]*>.*?</svg>", raw, flags=re.IGNORECASE | re.DOTALL)
    if not svgs or re.sub(r"<svg\b[^>]*>.*?</svg>", "", raw, flags=re.IGNORECASE | re.DOTALL).strip():
        return ""
    cleaned = "\n".join(
        re.sub(r"<script\b[^>]*>.*?</script>", "", s, flags=re.IGNORECASE | re.DOTALL)
        for s in svgs
    )
    esc = html.escape
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)} - 五线谱</title>
<style>
  * {{ box-sizing:border-box; }}
  body {{ margin:0; padding:26px 18px 40px; background:#f5f5f4; color:#111; font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; }}
  .paper {{ max-width:940px; margin:0 auto; background:#fff; border:1px solid #d4d4d4; border-radius:8px; padding:24px 26px; }}
  .head {{ position:relative; text-align:center; margin-bottom:16px; border-bottom:1px solid #e5e5e5; padding-bottom:12px; }}
  .head h1 {{ margin:0; font-size:22px; }}
  .print-btn {{ position:absolute; right:0; top:0; padding:6px 12px; border:1px solid #111; background:#111; color:#fff; border-radius:5px; font-size:12px; cursor:pointer; }}
  .staff svg {{ display:block; width:100%; max-width:100%; height:auto; margin:0 auto 4px; break-inside:avoid; page-break-inside:avoid; }}
  @media print {{
    body {{ background:#fff; padding:0; }}
    .paper {{ border:none; border-radius:0; padding:0; max-width:none; }}
    .no-print {{ display:none !important; }}
    @page {{ size:A4; margin:12mm; }}
  }}
</style>
</head>
<body>
<div class="paper">
  <div class="head">
    <button type="button" class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button>
    <h1>{esc(title)} — 五线谱</h1>
  </div>
  <div class="staff">{cleaned}</div>
</div>
</body>
</html>
"""


def create_evidence_zip(
    vdir: Path,
    dest_dir: Path,
    *,
    author: str = "",
    lyricist: str = "",
    composer: str = "",
    include_stems: bool = False,
    include_tsa: bool = False,
    tsa_url: str = "",
    staff_svg: str = "",
    stem_order: tuple[tuple[str, str], ...] = _DEFAULT_STEM_ORDER,
) -> dict[str, Any]:
    """Assemble `<歌名>-权属证据.zip` atomically in `dest_dir`."""
    session_path = vdir / "session.json"
    if not vdir.is_dir() or not session_path.is_file():
        raise FileNotFoundError(f"Session not found: {vdir.name}")

    sess = json.loads(session_path.read_text(encoding="utf-8"))
    song_disk: dict[str, Any] = {}
    song_path = vdir / "song.json"
    if song_path.is_file():
        try:
            song_disk = json.loads(song_path.read_text(encoding="utf-8"))
        except Exception:
            song_disk = {}

    opts = sess.get("options") if isinstance(sess.get("options"), dict) else {}
    song_in = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    title = str(song_disk.get("title") or song_in.get("title") or vdir.name).strip() or "未命名作品"
    safe_title = sanitize_filename(title)
    session_id = str(sess.get("id") or vdir.name)
    prov = resolve_provenance(vdir, sess)
    source_mode = prov["source_mode"]
    source_label = prov["source_label"]
    is_derived = prov["is_derived"]
    self_derived = prov["self_derived"]

    samples = int(sess.get("samples") or 0)
    duration_sec = song_in.get("seconds") or opts.get("duration") or (round(samples / 48000.0, 3) if samples > 0 else 0)
    updated_ts = sess.get("updated")
    created_ts = float(updated_ts) if isinstance(updated_ts, (int, float)) and updated_ts > 0 else session_path.stat().st_mtime

    timeline, abc_score = _extract_timeline_and_abc(vdir, sess)
    lyrics_text = str(opts.get("lyrics") or (sess.get("input") or {}).get("lyrics") or "").strip()
    lrc_path = vdir / "lyrics.lrc"
    has_lrc = lrc_path.is_file()
    has_abc = bool(abc_score)

    sanitized_params = _strip_host_paths(
        {
            "id": session_id,
            "order": sess.get("order"),
            "status": sess.get("status"),
            "source_mode": source_mode,
            "source_label": source_label,
            "title": title,
            "duration_sec": duration_sec,
            "updated": created_ts,
            "created_utc": _utc_iso(created_ts),
            "elapsed": sess.get("elapsed"),
            "parameter_contract": sess.get("parameter_contract"),
            "options": opts,
            "song": song_disk or song_in,
        }
    )

    params_summary: dict[str, Any] = {
        "seed": opts.get("seed", "-"),
        "sampler": opts.get("sampler", "-"),
        "steps": opts.get("steps", "-"),
        "cfg_scale": opts.get("cfg_scale", "-"),
        "loop_depth": opts.get("loop_depth", "-"),
        "bpm": opts.get("bpm") or "auto",
        "keyscale": opts.get("keyscale") or "auto",
        "timesignature": opts.get("timesignature") or "auto",
        "abc_enabled": opts.get("abc", "-"),
        "music_enabled": opts.get("music", "-"),
        "elapsed_sec": f"{float(sess['elapsed']):.1f}s" if isinstance(sess.get("elapsed"), (int, float)) else "-",
    }
    if opts.get("reference_title"):
        params_summary["reference_title"] = opts["reference_title"]
    if opts.get("repaired_from"):
        params_summary["repaired_from"] = opts["repaired_from"]

    referenced_audio = _collect_referenced_audio(vdir, title)

    # Collect core payload entries (bytes or file path) to hash before rendering reports.
    in_memory_entries: list[tuple[str, bytes]] = [
        ("01-创作记录/session-params.json", json.dumps(sanitized_params, ensure_ascii=False, indent=2).encode("utf-8"))
    ]
    if timeline:
        in_memory_entries.append(
            ("01-创作记录/generation-timeline.json", json.dumps(timeline, ensure_ascii=False, indent=2).encode("utf-8"))
        )

    lineage_chain: list[dict[str, Any]] = []
    if prov["ancestors"]:
        versions_dir = vdir.parent
        for anc in prov["ancestors"]:
            adir = versions_dir / anc["session_id"]
            a_params: dict[str, Any] = {}
            asess_path = adir / "session.json"
            if asess_path.is_file():
                try:
                    asess = json.loads(asess_path.read_text(encoding="utf-8"))
                    aopts = asess.get("options") if isinstance(asess.get("options"), dict) else {}
                    a_params = {
                        "seed": aopts.get("seed", "-"),
                        "bpm": aopts.get("bpm") or "auto",
                        "keyscale": aopts.get("keyscale") or "auto",
                    }
                except Exception:
                    pass
            lineage_chain.append(
                {
                    **anc,
                    "params": a_params,
                    "referenced_audio": _collect_referenced_audio(adir, anc["title"]),
                }
            )
        cur_local_mode, _ = _detect_local_mode(sess, _read_lineage_sidecar(vdir))
        lineage_chain.append(
            {
                "session_id": session_id,
                "title": title,
                "local_mode": cur_local_mode,
                "created_utc": _utc_iso(created_ts),
                "created_local": _local_iso(created_ts),
                "params": {
                    "seed": opts.get("seed", "-"),
                    "bpm": opts.get("bpm") or "auto",
                    "keyscale": opts.get("keyscale") or "auto",
                },
                "referenced_audio": referenced_audio,
            }
        )
        in_memory_entries.append(
            ("01-创作记录/lineage-chain.json", json.dumps(lineage_chain, ensure_ascii=False, indent=2).encode("utf-8"))
        )
        if self_derived and prov["root_id"]:
            root_vdir = versions_dir / prov["root_id"]
            root_sess_path = root_vdir / "session.json"
            if root_sess_path.is_file():
                try:
                    root_sess = json.loads(root_sess_path.read_text(encoding="utf-8"))
                    if isinstance(root_sess, dict):
                        root_opts = root_sess.get("options") if isinstance(root_sess.get("options"), dict) else {}
                        root_sanitized = _strip_host_paths(
                            {
                                "id": prov["root_id"],
                                "title": prov["root_title"],
                                "status": root_sess.get("status"),
                                "updated": root_sess.get("updated"),
                                "elapsed": root_sess.get("elapsed"),
                                "options": root_opts,
                            }
                        )
                        in_memory_entries.append(
                            (
                                "01-创作记录/origin-session-params.json",
                                json.dumps(root_sanitized, ensure_ascii=False, indent=2).encode("utf-8"),
                            )
                        )
                        root_timeline, _ = _extract_timeline_and_abc(root_vdir, root_sess)
                        if root_timeline:
                            in_memory_entries.append(
                                (
                                    "01-创作记录/origin-generation-timeline.json",
                                    json.dumps(root_timeline, ensure_ascii=False, indent=2).encode("utf-8"),
                                )
                            )
                        root_lyrics = str(root_opts.get("lyrics") or (root_sess.get("input") or {}).get("lyrics") or "").strip()
                        if root_lyrics:
                            in_memory_entries.append(
                                ("02-词曲与结构/origin-lyrics.txt", (root_lyrics + "\n").encode("utf-8"))
                            )
                except Exception:
                    pass
    if lyrics_text:
        in_memory_entries.append(("02-词曲与结构/lyrics.txt", (lyrics_text + "\n").encode("utf-8")))
    if has_lrc:
        in_memory_entries.append(("02-词曲与结构/lyrics.lrc", lrc_path.read_bytes()))
    if has_abc:
        in_memory_entries.append(("02-词曲与结构/score.abc", (abc_score + "\n").encode("utf-8")))
    has_jianpu = False
    has_midi = False
    if has_abc:
        try:
            jianpu_html = score_converter.abc_to_jianpu_html(abc_score, title=title, lyrics=lyrics_text)
            if jianpu_html:
                in_memory_entries.append(("02-词曲与结构/score-jianpu.html", jianpu_html.encode("utf-8")))
                has_jianpu = True
        except Exception:
            pass
        try:
            midi_bytes = score_converter.abc_to_midi_bytes(abc_score, title=title)
            if midi_bytes:
                in_memory_entries.append(("02-词曲与结构/score.mid", midi_bytes))
                has_midi = True
        except Exception:
            pass
    has_staff = False
    staff_html = _wrap_staff_svg_html(staff_svg, title)
    if staff_html:
        in_memory_entries.append(("02-词曲与结构/score-staff.html", staff_html.encode("utf-8")))
        has_staff = True

    stem_files: list[tuple[str, Path]] = []
    if include_stems:
        stems_dir = vdir / "studio-stems"
        stamp = _audio_stamp(vdir)
        cand_paths = [(k, stems_dir / f"{k}.wav") for k, _ in stem_order]
        if stems_dir.is_dir() and all(p.is_file() and p.stat().st_mtime >= stamp for _, p in cand_paths):
            for k, p in cand_paths:
                stem_files.append((f"03-分轨干声/{k}.wav", p))

    file_entries: list[dict[str, Any]] = []
    for arcname, raw in in_memory_entries:
        file_entries.append(
            {"arcname": arcname, "size": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
        )
    for arcname, path in stem_files:
        file_entries.append(
            {"arcname": arcname, "size": path.stat().st_size, "sha256": _hash_file_sha256(path)}
        )

    now_utc = _utc_iso()
    now_local = _local_iso()
    ctx: dict[str, Any] = {
        "title": title,
        "session_id": session_id,
        "source_mode": source_mode,
        "source_label": source_label,
        "is_derived": is_derived,
        "self_derived": self_derived,
        "root_id": prov["root_id"],
        "root_title": prov["root_title"],
        "lineage_chain": lineage_chain,
        "duration_sec": duration_sec,
        "created_utc": _utc_iso(created_ts),
        "created_local": _local_iso(created_ts),
        "exported_utc": now_utc,
        "exported_local": now_local,
        "author": author.strip(),
        "lyricist": lyricist.strip(),
        "composer": composer.strip(),
        "params_summary": params_summary,
        "caption": str(opts.get("caption") or ""),
        "plan_caption": str(opts.get("plan_caption") or ""),
        "lyrics": lyrics_text,
        "referenced_audio": referenced_audio,
        "file_entries": file_entries,
        "tsa_state": "requested" if include_tsa else "skipped",
    }

    txt_bytes = render_summary_txt(ctx).encode("utf-8")
    html_bytes = render_summary_html(ctx).encode("utf-8")

    # Build SHA256SUMS.txt covering 00- reports and 01..03 core evidence files.
    checksum_lines: list[str] = [
        f"# ACE-Music Evidence Pack SHA-256 Checksums ({now_utc})",
        f"# Title: {title} | Session: {session_id}",
        f"{hashlib.sha256(html_bytes).hexdigest()}  00-权属与创作说明.html",
        f"{hashlib.sha256(txt_bytes).hexdigest()}  00-权属与创作说明.txt",
    ]
    for e in file_entries:
        checksum_lines.append(f"{e['sha256']}  {e['arcname']}")
    if referenced_audio:
        checksum_lines.append("")
        checksum_lines.append("# Referenced Finished Audio (not bundled in this zip)")
        for item in referenced_audio:
            checksum_lines.append(
                f"# {item['sha256']}  {item['filename']} ({item['format']}, {item['size_bytes']} bytes)"
            )
    sha256sums_bytes = ("\n".join(checksum_lines) + "\n").encode("utf-8")

    tsa_status = "skipped"
    tsa_used_url = ""
    tsa_error = ""
    tsa_result: dict[str, Any] | None = None
    if include_tsa:
        tsa_result = request_rfc3161_timestamp(sha256sums_bytes, tsa_url=tsa_url or None)
        tsa_status = tsa_result["status"]
        tsa_used_url = str(tsa_result.get("tsa_url") or "")
        tsa_error = str(tsa_result.get("error") or "")

    dest = _unique_dest(dest_dir, f"{safe_title}-权属证据", ".zip")
    tmp = dest.parent / f".{dest.name}.{os.getpid()}.part"
    files_count = 0
    try:
        with zipfile.ZipFile(tmp, "w", allowZip64=True) as zf:
            zf.writestr("00-权属与创作说明.html", html_bytes, compress_type=zipfile.ZIP_DEFLATED)
            zf.writestr("00-权属与创作说明.txt", txt_bytes, compress_type=zipfile.ZIP_DEFLATED)
            files_count += 2
            for arcname, raw in in_memory_entries:
                zf.writestr(arcname, raw, compress_type=zipfile.ZIP_DEFLATED)
                files_count += 1
            for arcname, path in stem_files:
                zf.write(path, arcname=arcname, compress_type=zipfile.ZIP_STORED)
                files_count += 1
            zf.writestr("SHA256SUMS.txt", sha256sums_bytes, compress_type=zipfile.ZIP_DEFLATED)
            files_count += 1
            if tsa_result and tsa_result["status"] == "ok":
                zf.writestr("04-可信时间戳/SHA256SUMS.txt.tsq", tsa_result["tsq"], compress_type=zipfile.ZIP_STORED)
                zf.writestr("04-可信时间戳/SHA256SUMS.txt.tsr", tsa_result["tsr"], compress_type=zipfile.ZIP_STORED)
                verify_note = "\n".join(
                    [
                        "RFC 3161 可信时间戳验证说明",
                        "================================",
                        f"TSA 服务地址: {tsa_used_url}",
                        f"请求时间 UTC: {tsa_result.get('requested_at_utc', now_utc)}",
                        f"目标文件    : SHA256SUMS.txt",
                        f"SHA-256 摘要: {tsa_result.get('digest_hex', '')}",
                        "",
                        "OpenSSL 验证命令示例（需准备对应 TSA 的 CA 根证书）：",
                        "  openssl ts -verify -data SHA256SUMS.txt -in 04-可信时间戳/SHA256SUMS.txt.tsr -CAfile <tsa-ca.pem>",
                        "或查看时间戳令牌详情：",
                        "  openssl ts -reply -in 04-可信时间戳/SHA256SUMS.txt.tsr -text",
                        "",
                    ]
                ).encode("utf-8")
                zf.writestr("04-可信时间戳/TSA-验证说明.txt", verify_note, compress_type=zipfile.ZIP_DEFLATED)
                files_count += 3
        os.replace(tmp, dest)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise

    return {
        "ok": True,
        "filename": dest.name,
        "path": str(dest),
        "size": dest.stat().st_size,
        "files_count": files_count,
        "has_stems": bool(stem_files),
        "has_abc": has_abc,
        "has_jianpu": has_jianpu,
        "has_staff": has_staff,
        "has_midi": has_midi,
        "has_lrc": has_lrc,
        "source_mode": source_mode,
        "is_derived": is_derived,
        "self_derived": self_derived,
        "root_id": prov["root_id"],
        "tsa_status": tsa_status,
        "tsa_url": tsa_used_url,
        "tsa_error": tsa_error,
    }
