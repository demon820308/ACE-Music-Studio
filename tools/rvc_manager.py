"""RVC v2 voice model training, full-song cover inference, and VRAM sleep/wake orchestration."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Optional

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
SEPARATOR_MODEL_FILES = {
    "karaoke": {
        "aufr33_viperx": "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
        "gabox": "mel_band_roformer_karaoke_gabox.ckpt",
    },
    "dereverb": {
        "anvuew": "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
        "less_aggressive": "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt",
    },
}
PRETRAINED_BASE_FILES = {
    "klm43_x3": {
        "40k": ("G_KLM43_X3_40k.pth", "D_KLM43_X3_40k.pth"),
        "48k": ("G_KLM43_X3_48k.pth", "D_KLM43_X3_48k.pth"),
    },
    "titan": {
        "40k": ("G-f040k-TITAN-Medium.pth", "D-f040k-TITAN-Medium.pth"),
        "48k": ("G-f048k-TITAN-Medium.pth", "D-f048k-TITAN-Medium.pth"),
    },
    "lj1995": {
        "40k": ("f0G40k.pth", "f0D40k.pth"),
    },
}


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _kill_process_tree(proc: subprocess.Popen[Any]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=10,
                creationflags=0x08000000,
            )
            return
        except Exception:
            pass
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


class RvcManager:
    def __init__(self, out_dir: Path, update_bridge_url: str = ""):
        self.out_dir = out_dir
        self.update_bridge_url = update_bridge_url.rstrip("/")
        self.models_root = Path(os.environ.get("ACEMUSIC_MODELS_DIR", str(REPO_ROOT / "models")))
        self.runtime_root = Path(os.environ.get("ACEMUSIC_RUNTIME_DIR", str(REPO_ROOT / "runtime")))
        self.voice_models_dir = self.out_dir / "voice-models"
        self.voice_covers_dir = self.out_dir / "voice-covers"
        self.uploads_dir = self.out_dir / "tmp" / "rvc-uploads"
        self.voice_models_dir.mkdir(parents=True, exist_ok=True)
        self.voice_covers_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.Lock()
        self._wake_lock = threading.Lock()
        self._proc: Optional[subprocess.Popen[str]] = None
        self._cancelled = False
        self._engine_sleeping_hint = False
        self._job_start_ts: float = 0.0
        self._job_end_ts: float = 0.0
        self._eta_updated_ts: float = 0.0
        self._job: dict[str, Any] = {
            "active": False,
            "kind": "",
            "stage": "",
            "progress": 0.0,
            "message": "",
            "warning": "",
            "error": "",
            "result": None,
            "started_at": 0,
            "finished_at": 0,
            "elapsed_sec": 0.0,
            "eta_sec": None,
            "eta_scope": "",
        }

    def venv_python(self) -> Path:
        if os.name == "nt":
            return self.runtime_root / "rvc-venv" / "Scripts" / "python.exe"
        return self.runtime_root / "rvc-venv" / "bin" / "python"

    def worker_script(self) -> Path:
        return TOOLS_DIR / "rvc_worker.py"

    def is_venv_ready(self) -> bool:
        return self.venv_python().is_file()

    def pretrained_bases_status(self) -> dict[str, dict[str, bool]]:
        pre_dir = self.models_root / "rvc" / "pretrained_v2"
        return {
            name: {sr_tag: all((pre_dir / f).is_file() for f in files) for sr_tag, files in sr_map.items()}
            for name, sr_map in PRETRAINED_BASE_FILES.items()
        }

    def is_weights_ready(self) -> bool:
        rvc = self.models_root / "rvc"
        sep = self.models_root / "separator"
        required = [
            rvc / "rmvpe.pt",
            rvc / "content-vec-best" / "config.json",
            rvc / "content-vec-best" / "pytorch_model.bin",
            sep / "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        ]
        has_base = any(ok for sr_map in self.pretrained_bases_status().values() for ok in sr_map.values())
        return has_base and all(p.is_file() for p in required)

    def _call_bridge(self, method: str, path: str, timeout: float = 30.0) -> Optional[dict[str, Any]]:
        if not self.update_bridge_url:
            return None
        req = urllib.request.Request(f"{self.update_bridge_url}{path}", method=method)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            return None

    def engine_state(self) -> str:
        if not self.update_bridge_url:
            return "running"
        res = self._call_bridge("GET", "/engine/status", timeout=3.0)
        if res and isinstance(res.get("state"), str):
            st = res["state"]
            self._engine_sleeping_hint = st == "sleeping"
            return st
        return "sleeping" if self._engine_sleeping_hint else "running"

    def is_engine_sleeping(self) -> bool:
        if not self.update_bridge_url:
            return False
        if not self._engine_sleeping_hint:
            return False
        return self.engine_state() == "sleeping"

    def sleep_engine_for_gpu(self) -> None:
        if not self.update_bridge_url:
            return
        if self.engine_state() != "running":
            return
        res = self._call_bridge("POST", "/engine/sleep", timeout=30.0)
        if res and res.get("ok"):
            self._engine_sleeping_hint = True

    def wake_engine_if_sleeping(self) -> tuple[bool, str]:
        if not self.update_bridge_url:
            return True, ""
        with self._wake_lock:
            if self.engine_state() != "sleeping":
                self._engine_sleeping_hint = False
                return True, ""
            res = self._call_bridge("POST", "/engine/wake", timeout=240.0)
            if res and res.get("ok"):
                self._engine_sleeping_hint = False
                return True, ""
            err = (res or {}).get("error") or "唤醒 ACE Music 引擎失败"
            return False, str(err)

    def get_status(self) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            job_copy = dict(self._job)
            if job_copy["active"] and self._job_start_ts > 0:
                job_copy["elapsed_sec"] = round(max(0.0, now - self._job_start_ts), 1)
                raw_eta = job_copy.get("eta_sec")
                if raw_eta is not None and self._eta_updated_ts > 0:
                    decayed = float(raw_eta) - max(0.0, now - self._eta_updated_ts)
                    job_copy["eta_sec"] = round(max(1.0, decayed), 1)
            elif self._job_start_ts > 0 and self._job_end_ts >= self._job_start_ts:
                job_copy["elapsed_sec"] = round(self._job_end_ts - self._job_start_ts, 1)
                job_copy["eta_sec"] = 0.0 if job_copy.get("stage") == "done" else None
        sep = self.models_root / "separator"
        separator_models = {
            group: {key: (sep / fname).is_file() for key, fname in items.items()}
            for group, items in SEPARATOR_MODEL_FILES.items()
        }
        return {
            "venv_ready": self.is_venv_ready(),
            "weights_ready": self.is_weights_ready(),
            "ready": self.is_venv_ready() and self.is_weights_ready(),
            "engine_state": self.engine_state(),
            "separator_models": separator_models,
            "pretrained_bases": self.pretrained_bases_status(),
            "job": job_copy,
        }

    def list_models(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.voice_models_dir.is_dir():
            return items
        for d in sorted(self.voice_models_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not d.is_dir() or not SAFE_ID_RE.fullmatch(d.name):
                continue
            pth = d / "model.pth"
            if not pth.is_file():
                continue
            meta_path = d / "meta.json"
            meta: dict[str, Any] = {}
            if meta_path.is_file():
                try:
                    meta = json.loads(meta_path.read_text("utf-8-sig"))
                except Exception:
                    meta = {}
            dataset_dir = d / "dataset"
            dataset_count = sum(1 for _ in dataset_dir.glob("*.wav")) if dataset_dir.is_dir() else 0
            items.append({
                "id": d.name,
                "name": str(meta.get("name") or d.name),
                "sr": int(meta.get("sr") or 40000),
                "version": str(meta.get("version") or "v2"),
                "base_model": str(meta.get("base_model") or ""),
                "epochs": int(meta.get("epochs") or 0),
                "clean_vocal_seconds": float(meta.get("clean_vocal_seconds") or 0.0),
                "median_f0_hz": float(meta.get("median_f0_hz") or 0.0),
                "f0_p05_hz": float(meta.get("f0_p05_hz") or 0.0),
                "f0_p95_hz": float(meta.get("f0_p95_hz") or 0.0),
                "has_index": (d / "added.index").is_file(),
                "dataset_count": dataset_count,
                "source": str(meta.get("source") or "trained"),
                "created_at": int(meta.get("created_at") or int(pth.stat().st_mtime)),
            })
        return items

    def delete_model(self, model_id: str) -> bool:
        if not SAFE_ID_RE.fullmatch(model_id):
            raise ValueError("无效的模型 ID")
        target = self.voice_models_dir / model_id
        if not target.is_dir():
            return False
        shutil.rmtree(target)
        return True

    def import_model(self, name: str, pth_bytes: bytes, index_bytes: Optional[bytes] = None) -> dict[str, Any]:
        if len(pth_bytes) < 1024:
            raise ValueError("无效的 .pth 模型文件")
        model_id = f"vm_{uuid.uuid4().hex[:8]}"
        dest = self.voice_models_dir / model_id
        dest.mkdir(parents=True, exist_ok=True)
        _atomic_write_bytes(dest / "model.pth", pth_bytes)
        if index_bytes:
            _atomic_write_bytes(dest / "added.index", index_bytes)
        meta = {
            "name": name.strip() or model_id,
            "sr": 40000,
            "version": "v2",
            "epochs": 0,
            "clean_vocal_seconds": 0.0,
            "median_f0_hz": 0.0,
            "source": "imported",
            "created_at": int(time.time()),
        }
        _atomic_write_json(dest / "meta.json", meta)
        return {"id": model_id, **meta, "has_index": bool(index_bytes)}

    def list_covers(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.voice_covers_dir.is_dir():
            return items
        for d in sorted(self.voice_covers_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not d.is_dir() or not SAFE_ID_RE.fullmatch(d.name):
                continue
            wav = d / "cover.wav"
            if not wav.is_file():
                continue
            meta_path = d / "meta.json"
            meta: dict[str, Any] = {}
            if meta_path.is_file():
                try:
                    meta = json.loads(meta_path.read_text("utf-8-sig"))
                except Exception:
                    meta = {}
            items.append({
                "id": d.name,
                "title": str(meta.get("title") or d.name),
                "model_id": str(meta.get("model_id") or ""),
                "model_name": str(meta.get("model_name") or ""),
                "pitch_shift": int(meta.get("pitch_shift") or 0),
                "inst_pitch_shift": int(meta.get("inst_pitch_shift") or 0),
                "song_f0_p05_hz": float(meta.get("song_f0_p05_hz") or 0.0),
                "song_f0_p50_hz": float(meta.get("song_f0_p50_hz") or 0.0),
                "song_f0_p95_hz": float(meta.get("song_f0_p95_hz") or 0.0),
                "duration_seconds": float(meta.get("duration_seconds") or 0.0),
                "has_vocals": (d / "vocals.wav").is_file(),
                "has_vocals_dry": (d / "vocals_dry.wav").is_file(),
                "has_inst": (d / "instrumental.wav").is_file(),
                "has_backing": (d / "backing.wav").is_file(),
                "vocal_gain_db": float(meta.get("vocal_gain_db") or 0.0),
                "inst_gain_db": float(meta.get("inst_gain_db") or 0.0),
                "backing_gain_db": float(meta.get("backing_gain_db") or 0.0),
                "reverb": float(meta.get("reverb") if meta.get("reverb") is not None else 0.15),
                "presence_db": float(meta.get("presence_db") or 0.0),
                "audio_url": f"/api/studio/rvc/covers/{d.name}/audio",
                "vocals_url": f"/api/studio/rvc/covers/{d.name}/vocals" if (d / "vocals.wav").is_file() else "",
                "inst_url": f"/api/studio/rvc/covers/{d.name}/instrumental" if (d / "instrumental.wav").is_file() else "",
                "backing_url": f"/api/studio/rvc/covers/{d.name}/backing" if (d / "backing.wav").is_file() else "",
                "created_at": int(meta.get("created_at") or int(wav.stat().st_mtime)),
            })
        return items

    def get_cover_audio_path(self, cover_id: str, kind: str = "audio") -> Optional[Path]:
        if not SAFE_ID_RE.fullmatch(cover_id):
            return None
        fname = {
            "vocals": "vocals.wav",
            "vocals_dry": "vocals_dry.wav",
            "instrumental": "instrumental.wav",
            "backing": "backing.wav",
        }.get(kind, "cover.wav")
        p = self.voice_covers_dir / cover_id / fname
        return p if p.is_file() else None

    def remix_cover(
        self,
        cover_id: str,
        vocal_gain_db: float = 0.0,
        inst_gain_db: float = 0.0,
        reverb: Optional[float] = None,
        presence_db: float = 0.0,
        backing_gain_db: float = 0.0,
    ) -> dict[str, Any]:
        if not SAFE_ID_RE.fullmatch(cover_id):
            raise ValueError("无效的翻唱 ID")
        cover_dir = self.voice_covers_dir / cover_id
        voc_path = cover_dir / "vocals.wav"
        voc_dry_path = cover_dir / "vocals_dry.wav"
        inst_path = cover_dir / "instrumental.wav"
        backing_path = cover_dir / "backing.wav"
        if not (voc_path.is_file() or voc_dry_path.is_file()) or not inst_path.is_file():
            raise FileNotFoundError("该翻唱记录缺少人声或伴奏分轨，无法重新合并")

        import math
        import numpy as np
        import soundfile as sf

        voc_db = max(-18.0, min(12.0, float(vocal_gain_db)))
        inst_db = max(-18.0, min(12.0, float(inst_gain_db)))
        back_db = max(-24.0, min(12.0, float(backing_gain_db)))
        pres_db = max(-4.0, min(4.0, float(presence_db)))

        meta_path = cover_dir / "meta.json"
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text("utf-8-sig"))
            except Exception:
                meta = {}

        rev_mix = float(meta.get("reverb") if meta.get("reverb") is not None else 0.15) if reverb is None else max(0.0, min(0.6, float(reverb)))

        if voc_dry_path.is_file():
            dry_arr, sr_v = sf.read(str(voc_dry_path), dtype="float32", always_2d=False)
            dry = np.mean(dry_arr, axis=1).astype(np.float32) if dry_arr.ndim > 1 else np.asarray(dry_arr, dtype=np.float32)
            # Zero-phase high-shelf presence EQ (1.5-4.5 kHz smooth ramp)
            if abs(pres_db) > 0.01 and dry.size >= 256:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                w = np.clip((freqs - 1500.0) / 3000.0, 0.0, 1.0)
                w = w * w * (3.0 - 2.0 * w)
                dry = np.fft.irfft(spec * np.power(10.0, (pres_db * w) / 20.0).astype(np.float32), n=dry.size).astype(np.float32)
            # Pure-NumPy Abbey Road stereo reverb matching rvc_worker
            if rev_mix <= 0.0 or dry.size < 256:
                voc = np.stack([dry, dry], axis=1)
            else:
                spec = np.fft.rfft(dry)
                freqs = np.fft.rfftfreq(dry.size, d=1.0 / sr_v)
                hp = np.clip((freqs - 180.0) / 80.0, 0.0, 1.0)
                lp = np.clip((5800.0 - freqs) / 800.0, 0.0, 1.0)
                send = np.fft.irfft(spec * (hp * lp).astype(np.float32), n=dry.size).astype(np.float32)
                pre = int(sr_v * 0.022)
                if 0 < pre < send.size:
                    send = np.concatenate([np.zeros(pre, dtype=np.float32), send[:-pre]])

                def _comb(x: np.ndarray, d: int, fb: float) -> np.ndarray:
                    out = x.astype(np.float32, copy=True)
                    for pos in range(d, out.size, d):
                        end = min(pos + d, out.size)
                        out[pos:end] += fb * out[pos - d : pos - d + (end - pos)]
                    return out

                def _ap(x: np.ndarray, d: int, g: float = 0.55) -> np.ndarray:
                    ww = x.astype(np.float32, copy=True)
                    for pos in range(d, ww.size, d):
                        end = min(pos + d, ww.size)
                        ww[pos:end] += g * ww[pos - d : pos - d + (end - pos)]
                    yy = -g * ww
                    yy[d:] += ww[:-d]
                    return yy

                fb = 0.62 + 0.16 * min(rev_mix / 0.6, 1.0)
                wl = sum(_comb(send, int(sr_v * m / 1000.0), fb) for m in (29.7, 37.1, 41.1, 43.7)) * 0.25
                wr = sum(_comb(send, int(sr_v * m / 1000.0), fb) for m in (31.3, 38.9, 42.7, 45.1)) * 0.25
                for m in (5.1, 12.3):
                    wl = _ap(wl, int(sr_v * m / 1000.0))
                for m in (5.7, 13.1):
                    wr = _ap(wr, int(sr_v * m / 1000.0))
                s_rms = float(np.sqrt(np.mean(send**2)))
                w_rms = float(np.sqrt(0.5 * (np.mean(wl**2) + np.mean(wr**2))))
                if s_rms > 1e-5 and w_rms > 1e-5:
                    nrm = min(2.0, max(0.25, s_rms / w_rms))
                    wl *= nrm
                    wr *= nrm
                voc = np.stack([dry * (1.0 - rev_mix * 0.25) + wl * (rev_mix * 0.85), dry * (1.0 - rev_mix * 0.25) + wr * (rev_mix * 0.85)], axis=1).astype(np.float32)
            # Keep vocals.wav in sync with latest EQ/reverb settings
            tmp_voc = cover_dir / "vocals.wav.part"
            sf.write(str(tmp_voc), np.clip(voc, -0.99, 0.99), sr_v, subtype="PCM_16", format="WAV")
            os.replace(tmp_voc, voc_path)
        else:
            voc, sr_v = sf.read(str(voc_path), dtype="float32", always_2d=True)

        inst, sr_i = sf.read(str(inst_path), dtype="float32", always_2d=True)
        if sr_v != sr_i:
            raise ValueError("人声与伴奏采样率不一致，无法合并")
        if voc.shape[1] == 1:
            voc = np.repeat(voc, 2, axis=1)
        if inst.shape[1] == 1:
            inst = np.repeat(inst, 2, axis=1)
        min_len = min(len(voc), len(inst))
        bed = inst[:min_len] * (10.0 ** (inst_db / 20.0))
        if backing_path.is_file() and back_db > -23.5:
            back, sr_b = sf.read(str(backing_path), dtype="float32", always_2d=True)
            if sr_b == sr_i:
                if back.shape[1] == 1:
                    back = np.repeat(back, 2, axis=1)
                blen = min(min_len, len(back))
                bed[:blen] += back[:blen] * (10.0 ** (back_db / 20.0))
        mixed = bed + voc[:min_len] * (10.0 ** (voc_db / 20.0))
        abs_peak = np.max(np.abs(mixed), axis=1)
        ceiling = 0.89  # ~ -1 dBFS ceiling
        if float(np.max(abs_peak)) > ceiling:
            blk = max(32, int(0.003 * sr_v))
            n_blk = int(math.ceil(abs_peak.size / blk))
            pad_n = n_blk * blk - abs_peak.size
            p_pad = np.pad(abs_peak, (0, pad_n)) if pad_n > 0 else abs_peak
            blk_peak = np.max(p_pad.reshape(n_blk, blk), axis=1)
            blk_g = np.where(blk_peak > ceiling, ceiling / np.maximum(blk_peak, 1e-8), 1.0).astype(np.float32)
            node_g = np.ones(n_blk + 1, dtype=np.float32)
            node_g[0], node_g[-1] = blk_g[0], blk_g[-1]
            if n_blk > 1:
                node_g[1:-1] = np.minimum(blk_g[:-1], blk_g[1:])
            rel_c = 1.0 - math.exp(-((blk / float(sr_v)) * 1000.0) / 50.0)
            smoothed = np.empty_like(node_g)
            g = float(node_g[0])
            for i in range(node_g.size):
                req = float(node_g[i])
                g = req if req < g else min(req, g + (1.0 - g) * rel_c)
                smoothed[i] = g
            gain_env = np.interp(np.arange(abs_peak.size, dtype=np.float32), np.arange(n_blk + 1, dtype=np.float32) * blk, smoothed).astype(np.float32)
            mixed = np.clip(mixed * gain_env[:, None], -ceiling, ceiling).astype(np.float32)

        out_wav = cover_dir / "cover.wav"
        tmp_wav = cover_dir / "cover.wav.part"
        sf.write(str(tmp_wav), mixed, sr_v, subtype="PCM_16", format="WAV")
        os.replace(tmp_wav, out_wav)

        meta["vocal_gain_db"] = round(voc_db, 2)
        meta["inst_gain_db"] = round(inst_db, 2)
        meta["backing_gain_db"] = round(back_db, 2)
        meta["reverb"] = round(rev_mix, 3)
        meta["presence_db"] = round(pres_db, 2)
        meta["duration_seconds"] = round(min_len / float(sr_v), 2)
        _atomic_write_json(meta_path, meta)
        return {
            "ok": True,
            "cover_id": cover_id,
            "vocal_gain_db": meta["vocal_gain_db"],
            "inst_gain_db": meta["inst_gain_db"],
            "backing_gain_db": meta["backing_gain_db"],
            "reverb": meta["reverb"],
            "presence_db": meta["presence_db"],
        }

    def delete_cover(self, cover_id: str) -> bool:
        if not SAFE_ID_RE.fullmatch(cover_id):
            raise ValueError("无效的翻唱 ID")
        target = self.voice_covers_dir / cover_id
        if not target.is_dir():
            return False
        shutil.rmtree(target)
        return True

    def cancel_job(self) -> bool:
        with self._lock:
            if not self._job["active"]:
                return False
            self._cancelled = True
            proc = self._proc
        if proc is not None:
            _kill_process_tree(proc)
        return True

    def _run_worker_job(
        self,
        kind: str,
        cmd: list[str],
        *,
        sleep_engine: bool,
        cleanup_paths: list[Path],
        on_done=None,
    ) -> None:
        try:
            if sleep_engine and self.update_bridge_url and self.engine_state() == "running":
                with self._lock:
                    self._job.update({"stage": "sleep", "progress": 0.02, "message": "正在释放主引擎显存..."})
                self.sleep_engine_for_gpu()

            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            env["ACEMUSIC_MODELS_DIR"] = str(self.models_root)
            env.setdefault("HF_ENDPOINT", "https://huggingface.co")

            popen_kwargs: dict[str, Any] = {
                "stdout": subprocess.PIPE,
                "stderr": subprocess.STDOUT,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
                "bufsize": 1,
                "env": env,
            }
            if os.name == "nt":
                popen_kwargs["creationflags"] = 0x08000000

            proc = subprocess.Popen(cmd, **popen_kwargs)
            with self._lock:
                self._proc = proc

            last_error = ""
            done_payload: Optional[dict[str, Any]] = None
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                if line.startswith("{") and line.endswith("}"):
                    try:
                        ev = json.loads(line)
                    except Exception:
                        continue
                    etype = ev.get("event")
                    with self._lock:
                        if etype == "progress":
                            prev_stage = self._job["stage"]
                            new_stage = str(ev.get("stage") or prev_stage)
                            self._job["stage"] = new_stage
                            if "progress" in ev:
                                self._job["progress"] = float(ev["progress"])
                            if ev.get("message"):
                                self._job["message"] = str(ev["message"])
                            if "eta_sec" in ev and ev["eta_sec"] is not None:
                                self._job["eta_sec"] = round(max(0.0, float(ev["eta_sec"])), 1)
                                self._job["eta_scope"] = str(ev.get("eta_scope") or "total")
                                self._eta_updated_ts = time.time()
                            elif new_stage != prev_stage:
                                self._job["eta_sec"] = None
                                self._job["eta_scope"] = ""
                                self._eta_updated_ts = 0.0
                            elif self._job["kind"] == "install" and 0.08 <= self._job["progress"] < 0.99 and self._job_start_ts > 0:
                                elapsed = max(0.1, time.time() - self._job_start_ts)
                                self._job["eta_sec"] = round(elapsed * (1.0 - self._job["progress"]) / self._job["progress"], 1)
                                self._job["eta_scope"] = "total"
                                self._eta_updated_ts = time.time()
                        elif etype == "warning":
                            self._job["warning"] = str(ev.get("message") or "")
                        elif etype == "error":
                            last_error = str(ev.get("message") or "")
                        elif etype == "done":
                            done_payload = ev

            rc = proc.wait()
            with self._lock:
                cancelled = self._cancelled
                self._proc = None

            if cancelled:
                now = time.time()
                with self._lock:
                    self._job_end_ts = now
                    self._job.update({
                        "active": False,
                        "stage": "cancelled",
                        "message": "任务已取消",
                        "finished_at": int(now),
                        "eta_sec": None,
                    })
                return

            if rc != 0:
                now = time.time()
                with self._lock:
                    self._job_end_ts = now
                    self._job.update({
                        "active": False,
                        "stage": "error",
                        "error": last_error or f"RVC 任务执行失败（退出码 {rc}）",
                        "message": last_error or f"执行失败（退出码 {rc}）",
                        "finished_at": int(now),
                        "eta_sec": None,
                    })
                return

            result = on_done(done_payload or {}) if on_done else done_payload
            now = time.time()
            with self._lock:
                self._job_end_ts = now
                self._job.update({
                    "active": False,
                    "stage": "done",
                    "progress": 1.0,
                    "message": "完成",
                    "result": result,
                    "finished_at": int(now),
                    "eta_sec": 0.0,
                })
        except Exception as exc:
            now = time.time()
            with self._lock:
                self._proc = None
                self._job_end_ts = now
                self._job.update({
                    "active": False,
                    "stage": "error",
                    "error": str(exc),
                    "message": str(exc),
                    "finished_at": int(now),
                    "eta_sec": None,
                })
        finally:
            for p in cleanup_paths:
                try:
                    if p.is_dir():
                        shutil.rmtree(p, ignore_errors=True)
                    elif p.exists():
                        p.unlink(missing_ok=True)
                except Exception:
                    pass

    def _begin_job(self, kind: str, message: str) -> None:
        now = time.time()
        with self._lock:
            if self._job["active"]:
                raise RuntimeError("当前已有正在进行的音色训练或翻唱任务，请等待完成或先取消。")
            self._cancelled = False
            self._job_start_ts = now
            self._job_end_ts = 0.0
            self._eta_updated_ts = 0.0
            self._job = {
                "active": True,
                "kind": kind,
                "stage": "starting",
                "progress": 0.0,
                "message": message,
                "warning": "",
                "error": "",
                "result": None,
                "started_at": int(now),
                "finished_at": 0,
                "elapsed_sec": 0.0,
                "eta_sec": None,
                "eta_scope": "",
            }

    def start_install(self) -> None:
        if not self.is_venv_ready():
            raise RuntimeError("未检测到 runtime/rvc-venv 独立环境，请先安装 RVC 运行环境。")
        self._begin_job("install", "正在下载并校验 RVC v2 与 Roformer 权重...")
        cmd = [str(self.venv_python()), str(self.worker_script()), "--models-dir", str(self.models_root), "download-models"]
        threading.Thread(
            target=self._run_worker_job,
            args=("install", cmd),
            kwargs={"sleep_engine": False, "cleanup_paths": []},
            daemon=True,
        ).start()

    def start_train(
        self,
        name: str,
        input_paths: list[Path],
        *,
        epochs: int = 0,
        batch_size: int = 8,
        sample_rate: int = 0,
        base_model: str = "auto",
        no_karaoke: bool = False,
        no_dereverb: bool = False,
        append_model_id: str = "",
        cleanup_dir: Optional[Path] = None,
    ) -> str:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        if not input_paths:
            raise ValueError("请至少上传一段参考音频")
        append_id = append_model_id.strip()
        if append_id:
            if not SAFE_ID_RE.fullmatch(append_id):
                raise ValueError("无效的模型 ID")
            out_dir = self.voice_models_dir / append_id
            if not (out_dir / "model.pth").is_file():
                raise FileNotFoundError("目标音色模型不存在")
            dataset_dir = out_dir / "dataset"
            if not dataset_dir.is_dir() or not any(dataset_dir.glob("*.wav")):
                raise ValueError("该音色模型未保留旧干声素材，无法追加重训")
            model_id = append_id
            display_name = name.strip()
            if not display_name and (out_dir / "meta.json").is_file():
                try:
                    display_name = str(json.loads((out_dir / "meta.json").read_text("utf-8-sig")).get("name") or "")
                except Exception:
                    display_name = ""
            display_name = display_name or model_id
            self._begin_job("train", f"准备向「{display_name}」追加素材并重训...")
        else:
            model_id = f"vm_{uuid.uuid4().hex[:8]}"
            out_dir = self.voice_models_dir / model_id
            display_name = name.strip() or model_id
            self._begin_job("train", f"准备训练音色「{display_name}」...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "train",
            "--inputs",
            *[str(p) for p in input_paths],
            "--output-dir",
            str(out_dir),
            "--name",
            display_name,
            "--epochs",
            str(max(0, min(500, int(epochs)))),
            "--batch-size",
            str(max(2, min(16, int(batch_size)))),
            "--base",
            (base_model or "auto").strip().lower() if (base_model or "auto").strip().lower() in ("auto", *PRETRAINED_BASE_FILES.keys()) else "auto",
        ]
        if int(sample_rate or 0) in (40000, 48000):
            cmd.extend(["--sample-rate", str(int(sample_rate))])
        if append_id:
            cmd.append("--append")
        if no_karaoke:
            cmd.append("--no-karaoke")
        if no_dereverb:
            cmd.append("--no-dereverb")

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            return {"model_id": model_id, "name": display_name, "meta": payload.get("meta") or {}}

        threading.Thread(
            target=self._run_worker_job,
            args=("train", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
        return model_id

    def start_convert(
        self,
        model_id: str,
        target_path: Path,
        title: str,
        *,
        pitch: str = "auto",
        index_rate: float = 0.65,
        protect: float = 0.33,
        reverb: float = 0.15,
        vocal_gain_db: float = 0.0,
        no_karaoke: bool = False,
        no_dereverb: bool = False,
        karaoke_model: str = "gabox",
        dereverb_model: str = "less_aggressive",
        cross_gender: str = "off",
        smooth_f0: bool = False,
        cleanup_dir: Optional[Path] = None,
    ) -> str:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        if not SAFE_ID_RE.fullmatch(model_id):
            raise ValueError("无效的模型 ID")
        model_dir = self.voice_models_dir / model_id
        if not (model_dir / "model.pth").is_file():
            raise FileNotFoundError("所选音色模型不存在")
        model_name = model_id
        meta_path = model_dir / "meta.json"
        if meta_path.is_file():
            try:
                model_name = str(json.loads(meta_path.read_text("utf-8")).get("name") or model_id)
            except Exception:
                pass

        cover_id = f"vc_{uuid.uuid4().hex[:8]}"
        cover_dir = self.voice_covers_dir / cover_id
        cover_dir.mkdir(parents=True, exist_ok=True)
        out_wav = cover_dir / "cover.wav"
        vocals_wav = cover_dir / "vocals.wav"
        vocals_dry_wav = cover_dir / "vocals_dry.wav"
        inst_wav = cover_dir / "instrumental.wav"
        backing_wav = cover_dir / "backing.wav"

        self._begin_job("convert", f"正在用「{model_name}」翻唱《{title}》...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "convert",
            "--target",
            str(target_path),
            "--model",
            str(model_dir),
            "--output",
            str(out_wav),
            "--save-vocals",
            str(vocals_wav),
            "--save-vocals-dry",
            str(vocals_dry_wav),
            "--save-inst",
            str(inst_wav),
            "--save-backing",
            str(backing_wav),
            "--pitch",
            str(pitch),
            "--index-rate",
            str(max(0.0, min(1.0, float(index_rate)))),
            "--protect",
            str(max(0.0, min(0.5, float(protect)))),
            "--reverb",
            str(max(0.0, min(0.6, float(reverb)))),
            "--vocal-gain-db",
            str(max(-12.0, min(12.0, float(vocal_gain_db)))),
        ]
        if no_karaoke:
            cmd.append("--no-karaoke")
        if no_dereverb:
            cmd.append("--no-dereverb")
        if karaoke_model in ("aufr33_viperx", "gabox"):
            cmd.extend(["--karaoke-model", karaoke_model])
        if dereverb_model in ("anvuew", "less_aggressive"):
            cmd.extend(["--dereverb-model", dereverb_model])
        if cross_gender in ("f2m", "m2f"):
            cmd.extend(["--cross-gender", cross_gender])
        if smooth_f0:
            cmd.append("--smooth-f0")

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            meta = {
                "title": f"{title} ({model_name} 翻唱)",
                "model_id": model_id,
                "model_name": model_name,
                "pitch_shift": int(payload.get("pitch_shift") or 0),
                "inst_pitch_shift": int(payload.get("inst_pitch_shift") or 0),
                "song_f0_p05_hz": float(payload.get("song_f0_p05_hz") or 0.0),
                "song_f0_p50_hz": float(payload.get("song_f0_p50_hz") or 0.0),
                "song_f0_p95_hz": float(payload.get("song_f0_p95_hz") or 0.0),
                "vocal_gain_db": round(max(-12.0, min(12.0, float(vocal_gain_db))), 2),
                "inst_gain_db": 0.0,
                "backing_gain_db": float(payload.get("backing_gain_db") or 0.0),
                "cross_gender": str(payload.get("cross_gender") or cross_gender),
                "reverb": round(max(0.0, min(0.6, float(reverb))), 3),
                "presence_db": 0.0,
                "duration_seconds": float(payload.get("duration_seconds") or 0.0),
                "created_at": int(time.time()),
            }
            _atomic_write_json(cover_dir / "meta.json", meta)
            return {
                "cover_id": cover_id,
                "audio_url": f"/api/studio/rvc/covers/{cover_id}/audio",
                "vocals_url": f"/api/studio/rvc/covers/{cover_id}/vocals",
                "inst_url": f"/api/studio/rvc/covers/{cover_id}/instrumental" if inst_wav.is_file() else "",
                "backing_url": f"/api/studio/rvc/covers/{cover_id}/backing" if backing_wav.is_file() else "",
                **meta,
            }

        threading.Thread(
            target=self._run_worker_job,
            args=("convert", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
        return cover_id

    def start_analyze_song(
        self,
        target_path: Path,
        title: str,
        *,
        cleanup_dir: Optional[Path] = None,
    ) -> None:
        if not self.is_venv_ready() or not self.is_weights_ready():
            raise RuntimeError("RVC 扩展环境或权重尚未就绪")
        self._begin_job("analyze", f"正在检测《{title}》的人声音域...")
        cmd = [
            str(self.venv_python()),
            str(self.worker_script()),
            "--models-dir",
            str(self.models_root),
            "analyze-f0",
            "--input",
            str(target_path),
        ]

        def _on_done(payload: dict[str, Any]) -> dict[str, Any]:
            return {
                "title": title,
                "f0_p05_hz": float(payload.get("f0_p05_hz") or 0.0),
                "f0_p50_hz": float(payload.get("f0_p50_hz") or 0.0),
                "f0_p95_hz": float(payload.get("f0_p95_hz") or 0.0),
            }

        threading.Thread(
            target=self._run_worker_job,
            args=("analyze", cmd),
            kwargs={
                "sleep_engine": True,
                "cleanup_paths": [cleanup_dir] if cleanup_dir else [],
                "on_done": _on_done,
            },
            daemon=True,
        ).start()
