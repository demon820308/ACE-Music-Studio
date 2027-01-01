"""Lightweight local HTTP + reverse-proxy server for the enhanced ACE Music Web UI."""

from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import ctypes
import hashlib
import io
import json
import logging
from logging.handlers import RotatingFileHandler
import math
import mimetypes
import os
from pathlib import Path
import platform
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile

UI_DIR = Path(__file__).resolve().parent
if str(UI_DIR) not in sys.path:
    sys.path.insert(0, str(UI_DIR))
import llm_assistant
import ai_theme
import creative_store
import evidence_pack
import mcp_server
import score_converter
import score_preflight

OUT_DIR = Path(os.environ.get("ACEMUSIC_OUT_DIR", str(UI_DIR.parent / "output")))
MODELS_DIR = Path(os.environ.get("ACEMUSIC_MODELS_DIR", str(UI_DIR.parent / "models")))
BACKEND_URL = os.environ.get("ACEMUSIC_BACKEND_URL", "http://127.0.0.1:23765").rstrip("/")
UPDATE_BRIDGE_URL = os.environ.get("ACEMUSIC_UPDATE_BRIDGE_URL", "").rstrip("/")
UI_HOST = os.environ.get("ACEMUSIC_UI_HOST", "127.0.0.1")
UI_PORT = int(os.environ.get("ACEMUSIC_UI_PORT", "23766"))
STUDIO_LLM_KEY_SENTINEL = "__STUDIO_LLM_KEY__"
_GPU_WAKE_RE = re.compile(r"^/api/sessions(?:/[A-Za-z0-9_-]{4,64}/(?:retake|resume|encode))?$")
_engine_wake_lock = threading.Lock()

_last_model_meta: dict = {}
_backend_identity_cache: tuple[float, str] = (0.0, "")
_switch_log_offset: int = 0
_LAST_META_KEYS = ("model", "flash_precision", "audio_device", "loop_depth", "lora", "lm_backend", "audio_backend")

_LLM_WRITE_ENDPOINTS = frozenset({
    "/api/studio/llm/inspire",
    "/api/studio/llm/rewrite",
    "/api/studio/llm/format-lyrics",
    "/api/studio/llm/optimize-prompts",
    "/api/studio/llm/rewrite-style",
    "/api/studio/llm/pronunciation-rules",
    "/api/studio/llm/analyze-audio",
    "/api/studio/llm/analyze-media",
})


def _parse_engine_version(version: str) -> tuple[int, int, int] | None:
    m = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", str(version or ""))
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3) or 0))


def _derive_info_capabilities(info: dict, engine_version: str = "") -> dict:
    """Attach engine_version and capability flags as the single source of truth for UI gating."""
    ver = str(info.get("engine_version") or engine_version or "").strip()
    if ver:
        info.setdefault("engine_version", ver)
    model = str(info.get("model") or "flash").strip().lower()
    is_flash = model == "flash"
    parsed = _parse_engine_version(ver)
    v044 = bool(is_flash and parsed and parsed >= (0, 4, 4))
    defaults = {
        "cover_speed": v044,
        "score_instrumental": v044,
        "voice_style_refs": v044,
        "streaming": is_flash or (model in ("audiocpp", "ace-step-1.5") and info.get("streaming") is True),
        "reference": model not in ("ace-step-1.0", "audiocpp"),
        "score_output": is_flash,
        "plan_fields": is_flash,
        "theory_fields": model in ("flash", "ace-step-1.5"),
        "hissyfilter": is_flash,
        "retake": is_flash,
        "yue2_cot": model == "yue2",
        "duration_min": 1 if model == "yue2" else (0.08 if is_flash else 10),
        "duration_max": 240 if model == "ace-step-1.0" else (360 if model == "yue2" else 600),
    }
    caps = info.get("capabilities")
    if isinstance(caps, dict):
        for k, v in defaults.items():
            caps.setdefault(k, v)
    else:
        info["capabilities"] = defaults
    return info


def _get_backend_version() -> str:
    global _backend_identity_cache
    now = time.monotonic()
    cached_ts, cached_ver = _backend_identity_cache
    if cached_ver and (now - cached_ts) < 10.0:
        return cached_ver
    ver = ""
    try:
        ident = _no_proxy_json(f"{BACKEND_URL}/api/identity", timeout=1.0)
        if isinstance(ident, dict) and ident.get("version"):
            ver = str(ident["version"]).strip()
    except Exception:
        ver = ""
    _backend_identity_cache = (now, ver)
    return ver

_STUDIO_TASKS: dict[str, dict] = {}
_STUDIO_TASKS_LOCK = threading.Lock()
_STUDIO_TASK_RE = re.compile(r"^/api/studio/tasks/([a-f0-9]{8,32})$")
_STUDIO_TASK_CANCEL_RE = re.compile(r"^/api/studio/tasks/([a-f0-9]{8,32})/cancel$")

_ENG_TIME_RE = re.compile(r"^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\s*\|")
_ENG_LOADING_RE = re.compile(r"Loading\s+(.+?)\s+\[([^\]]+)\]\s+—\s+(.+)$")
_ENG_LOADED_RE = re.compile(r"Loaded\s+(.+?)\s+\[([^\]]+)\]\s+in\s+([\d.]+)\s*s(?:\s+—\s+(.+))?$")
_ENG_WARMUP_RE = re.compile(r"Warmup\s+(\w+):\s+(warming|warmed)\s+\(([\d.]+)\s*s\)")
_ENG_PREC_RE = re.compile(r"'weight_precision':\s*'([^']+)'")
_ENG_BACKEND_RE = re.compile(r"'backend':\s*'([^']+)'")
_ENG_ART_PREC_RE = re.compile(r"(int8|int4|bf16|fp8|mxfp8|fp16)", re.IGNORECASE)


def _read_session_event_abc(session_id: str) -> str:
    """Return the latest ABC score text recorded in a session's events.jsonl."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", session_id or ""):
        return ""
    events_path = OUT_DIR / "versions" / session_id / "events.jsonl"
    if not events_path.is_file():
        return ""
    latest = ""
    try:
        with events_path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if '"abc"' not in line:
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if isinstance(ev, dict) and ev.get("event") == "abc":
                    text = ev.get("text")
                    if isinstance(text, str) and text.strip():
                        latest = text.strip()
    except OSError:
        return ""
    return latest


def _log_hms_elapsed_sec(line: str, now_ts: float) -> float | None:
    m = _ENG_TIME_RE.match(line)
    if not m:
        return None
    hh, mm, ss = int(m.group(1)), int(m.group(2)), int(m.group(3))
    lt = time.localtime(now_ts)
    line_sec = hh * 3600 + mm * 60 + ss
    now_sec = lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec
    diff = now_sec - line_sec
    if diff < -43200:
        diff += 86400
    elif diff < 0:
        diff = 0
    return float(max(0, diff))


def _artifact_name(path_text: str) -> str:
    clean = path_text.strip().rstrip("\\/")
    return clean.replace("\\", "/").rsplit("/", 1)[-1] if clean else ""


def _parse_engine_load_stage(log_path: Path) -> dict:
    """Parse tail of desktop-engine.log for real-time model load/switch sub-stage and historical durations."""
    result = {
        "phase": "idle",
        "group": None,
        "detail": "",
        "artifact": "",
        "backend": "",
        "precision": "",
        "phase_elapsed_sec": None,
        "durations": {},
    }
    if not log_path.is_file():
        return result
    try:
        size = log_path.stat().st_size
        start = max(size - 49152, _switch_log_offset) if size >= _switch_log_offset else max(0, size - 49152)
        with log_path.open("rb") as fh:
            fh.seek(start)
            chunk = fh.read(size - start).decode("utf-8", errors="replace")
    except Exception:
        return result

    lines = chunk.splitlines()
    if start > 0 and start != _switch_log_offset and lines:
        lines = lines[1:]

    durations: dict[str, float] = {}
    last_prec = ""
    last_lm_backend = ""
    last_audio_backend = ""
    last_lm_artifact = ""

    for line in lines:
        m_ld = _ENG_LOADED_RE.search(line)
        if m_ld:
            what, backend, sec_s, path_s = m_ld.group(1), m_ld.group(2), m_ld.group(3), m_ld.group(4) or ""
            sec = float(sec_s)
            wl = what.lower()
            art = _artifact_name(path_s)
            if "language model" in wl:
                durations["lm"] = sec
                last_lm_backend = backend
                if art:
                    last_lm_artifact = art
            elif "dit" in wl:
                durations["dit"] = sec
                last_audio_backend = backend
            elif "decoder" in wl:
                durations["decoder"] = sec
                last_audio_backend = backend
            continue
        m_w = _ENG_WARMUP_RE.search(line)
        if m_w and m_w.group(2) == "warmed":
            durations[f"warmup_{m_w.group(1).lower()}"] = float(m_w.group(3))
            continue
        if "lm worker ready:" in line:
            mp = _ENG_PREC_RE.search(line)
            if mp:
                last_prec = mp.group(1)
            mb = _ENG_BACKEND_RE.search(line)
            if mb:
                last_lm_backend = mb.group(1)
        elif "audio worker ready:" in line:
            mb = _ENG_BACKEND_RE.search(line)
            if mb:
                last_audio_backend = mb.group(1)

    now_ts = time.time()
    phase = "idle"
    group = None
    detail = ""
    artifact = last_lm_artifact
    backend = ""
    phase_idx = -1

    # Scan backwards to find the latest active load/unload/warmup event before inference resumes.
    for idx in range(len(lines) - 1, -1, -1):
        line = lines[idx]
        if (
            "plan: sampling starts" in line
            or "music: sampling starts" in line
            or "DiT window " in line
            or "complete:" in line
            or "models ready:" in line
        ):
            break
        m_w = _ENG_WARMUP_RE.search(line)
        if m_w:
            target, state_w = m_w.group(1).lower(), m_w.group(2)
            if state_w == "warming":
                phase = f"warmup_{target}"
                group = "lm" if target == "lm" else "audio"
                detail = "预热语言模型" if target == "lm" else "预热 DiT 声学模型"
                backend = last_lm_backend if group == "lm" else last_audio_backend
                phase_idx = idx
                break
            continue
        if "lm worker ready:" in line:
            phase, group, detail, backend, phase_idx = "lm_ready", "lm", "语言模型已就绪", last_lm_backend, idx
            break
        if "audio worker ready:" in line:
            phase, group, detail, backend, phase_idx = "audio_ready", "audio", "声学推理进程已就绪", last_audio_backend, idx
            break
        m_loading = _ENG_LOADING_RE.search(line)
        if m_loading:
            what, bkd, path_s = m_loading.group(1), m_loading.group(2), m_loading.group(3)
            wl = what.lower()
            art = _artifact_name(path_s)
            backend = bkd
            if "language model" in wl:
                phase, group, artifact = "loading_lm", "lm", art or last_lm_artifact
                detail = f"语言模型 {artifact}" if artifact else "语言模型"
            elif "dit" in wl:
                phase, group, artifact = "loading_dit", "audio", art or "dit"
                detail = "DiT 声学模型"
            elif "decoder" in wl:
                phase, group, artifact = "loading_decoder", "audio", art or "decoder"
                detail = "Audio Decoder 音频解码器"
            else:
                phase, group, artifact = "loading_lm", "lm", art
                detail = what
            phase_idx = idx
            break
        if "starting the lm worker" in line:
            phase, group, detail, backend, phase_idx = "starting_lm", "lm", "启动语言模型进程", last_lm_backend, idx
            break
        if "starting the audio worker" in line:
            phase, group, detail, backend, phase_idx = "starting_audio", "audio", "启动声学渲染进程", last_audio_backend, idx
            break
        if "stopping the dit, decoder worker" in line or "handing the device to the language model" in line:
            phase, group, detail, backend, phase_idx = "unloading_audio", "lm", "卸载 DiT/解码器释放显存", last_lm_backend, idx
            break
        if "stopping the lm worker" in line or "handing the device to the DiT" in line:
            phase, group, detail, backend, phase_idx = "unloading_lm", "audio", "卸载语言模型切换声学渲染", last_audio_backend, idx
            break

    prec_source = artifact or last_lm_artifact
    if not last_prec and prec_source:
        mp_art = _ENG_ART_PREC_RE.search(prec_source)
        if mp_art:
            last_prec = mp_art.group(1).upper()

    result["phase"] = phase
    result["group"] = group
    result["detail"] = detail
    result["artifact"] = artifact
    result["backend"] = backend or (last_lm_backend if group == "lm" else last_audio_backend)
    result["precision"] = last_prec
    result["durations"] = durations
    if phase_idx >= 0:
        for back in range(phase_idx, max(-1, phase_idx - 4), -1):
            el = _log_hms_elapsed_sec(lines[back], now_ts)
            if el is not None:
                result["phase_elapsed_sec"] = el
                break
    return result

_METRICS_LOCK = threading.Lock()
_METRICS_CACHE: tuple[float, dict] = (0.0, {})
_CPU_PREV_SAMPLE: tuple[int, int] | None = None
_NVIDIA_SMI_PATH: str | None = shutil.which("nvidia-smi")


def _read_cpu_ticks() -> tuple[int, int] | None:
    sys_name = platform.system()
    if sys_name == "Windows":
        class _FILETIME(ctypes.Structure):
            _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]

        idle, kernel, user = _FILETIME(), _FILETIME(), _FILETIME()
        if not ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
            return None
        to_int = lambda ft: (ft.dwHighDateTime << 32) | ft.dwLowDateTime
        idle_t, total_t = to_int(idle), to_int(kernel) + to_int(user)
        return (idle_t, total_t)
    if sys_name == "Linux":
        try:
            parts = Path("/proc/stat").read_text(encoding="ascii").splitlines()[0].split()[1:]
            vals = [int(x) for x in parts]
            idle_t = vals[3] + (vals[4] if len(vals) > 4 else 0)
            return (idle_t, sum(vals))
        except Exception:
            return None
    return None


def _sample_cpu_percent() -> float | None:
    global _CPU_PREV_SAMPLE
    cur = _read_cpu_ticks()
    if cur is not None:
        if _CPU_PREV_SAMPLE is None:
            _CPU_PREV_SAMPLE = cur
            time.sleep(0.12)
            cur = _read_cpu_ticks() or cur
        prev_idle, prev_total = _CPU_PREV_SAMPLE
        _CPU_PREV_SAMPLE = cur
        d_total = cur[1] - prev_total
        d_idle = cur[0] - prev_idle
        if d_total > 0:
            return round(max(0.0, min(100.0, (1.0 - d_idle / d_total) * 100.0)), 1)
        return 0.0
    if platform.system() == "Darwin":
        try:
            out = subprocess.check_output(["ps", "-A", "-o", "%cpu"], text=True, timeout=1.5)
            cpus = os.cpu_count() or 1
            total = sum(float(x) for x in out.splitlines()[1:] if x.strip())
            return round(max(0.0, min(100.0, total / cpus)), 1)
        except Exception:
            return None
    return None


def _sample_memory() -> tuple[float | None, float | None, float | None]:
    sys_name = platform.system()
    if sys_name == "Windows":
        class _MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_uint32),
                ("dwMemoryLoad", ctypes.c_uint32),
                ("ullTotalPhys", ctypes.c_uint64),
                ("ullAvailPhys", ctypes.c_uint64),
                ("ullTotalPageFile", ctypes.c_uint64),
                ("ullAvailPageFile", ctypes.c_uint64),
                ("ullTotalVirtual", ctypes.c_uint64),
                ("ullAvailVirtual", ctypes.c_uint64),
                ("ullAvailExtendedVirtual", ctypes.c_uint64),
            ]

        st = _MEMORYSTATUSEX()
        st.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            return (None, None, None)
        total_gb = st.ullTotalPhys / (1024 ** 3)
        used_gb = max(0.0, (st.ullTotalPhys - st.ullAvailPhys) / (1024 ** 3))
        pct = (used_gb / total_gb * 100.0) if total_gb > 0 else float(st.dwMemoryLoad)
        return (round(pct, 1), round(used_gb, 1), round(total_gb, 1))
    if sys_name == "Linux":
        try:
            info = {}
            for line in Path("/proc/meminfo").read_text(encoding="ascii").splitlines():
                k, _, rest = line.partition(":")
                if k in ("MemTotal", "MemAvailable"):
                    info[k] = int(rest.strip().split()[0]) * 1024
            if "MemTotal" in info and "MemAvailable" in info and info["MemTotal"] > 0:
                total_gb = info["MemTotal"] / (1024 ** 3)
                used_gb = max(0.0, (info["MemTotal"] - info["MemAvailable"]) / (1024 ** 3))
                return (round(used_gb / total_gb * 100.0, 1), round(used_gb, 1), round(total_gb, 1))
        except Exception:
            return (None, None, None)
    if sys_name == "Darwin":
        try:
            total_b = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=1.5).strip())
            vm = subprocess.check_output(["vm_stat"], text=True, timeout=1.5)
            page_m = re.search(r"page size of (\d+) bytes", vm)
            page_sz = int(page_m.group(1)) if page_m else 4096
            counts = {}
            for line in vm.splitlines():
                m = re.match(r"^([^:]+):\s+(\d+)\.", line)
                if m:
                    counts[m.group(1).strip()] = int(m.group(2))
            used_pages = counts.get("Pages active", 0) + counts.get("Pages wired down", 0) + counts.get("Pages occupied by compressor", 0)
            total_gb = total_b / (1024 ** 3)
            used_gb = min(total_gb, (used_pages * page_sz) / (1024 ** 3))
            return (round(used_gb / total_gb * 100.0, 1), round(used_gb, 1), round(total_gb, 1))
        except Exception:
            return (None, None, None)
    return (None, None, None)


def _sample_gpu() -> dict | None:
    if not _NVIDIA_SMI_PATH:
        return None
    try:
        kwargs: dict = {"capture_output": True, "text": True, "timeout": 1.5}
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        res = subprocess.run(
            [_NVIDIA_SMI_PATH, "--query-gpu=utilization.gpu,memory.used,memory.total,name", "--format=csv,noheader,nounits"],
            **kwargs,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return None
        parts = [p.strip() for p in res.stdout.strip().splitlines()[0].split(",")]
        if len(parts) < 4:
            return None
        util = float(parts[0]) if parts[0] not in ("", "N/A", "[N/A]") else None
        v_used = float(parts[1]) if parts[1] not in ("", "N/A", "[N/A]") else None
        v_total = float(parts[2]) if parts[2] not in ("", "N/A", "[N/A]") else None
        v_pct = round(v_used / v_total * 100.0, 1) if (v_used is not None and v_total and v_total > 0) else None
        return {
            "percent": round(util, 1) if util is not None else None,
            "vram_used_mb": round(v_used) if v_used is not None else None,
            "vram_total_mb": round(v_total) if v_total is not None else None,
            "vram_percent": v_pct,
            "name": ",".join(parts[3:]).strip(),
        }
    except Exception:
        return None


def _collect_system_metrics() -> dict:
    global _METRICS_CACHE
    with _METRICS_LOCK:
        now = time.monotonic()
        if _METRICS_CACHE[1] and (now - _METRICS_CACHE[0]) < 1.0:
            return _METRICS_CACHE[1]
        cpu_pct = _sample_cpu_percent()
        mem_pct, mem_used, mem_total = _sample_memory()
        gpu = _sample_gpu()
        data = {
            "cpu_percent": cpu_pct,
            "mem_percent": mem_pct,
            "mem_used_gb": mem_used,
            "mem_total_gb": mem_total,
            "gpu": gpu,
        }
        _METRICS_CACHE = (time.monotonic(), data)
        return data


def _prune_studio_tasks_locked(now: float) -> None:
    stale = [tid for tid, t in _STUDIO_TASKS.items() if t["status"] != "running" and now - t["updated_at"] > 1800]
    for tid in stale:
        _STUDIO_TASKS.pop(tid, None)


def _public_task_snapshot(task: dict) -> dict:
    return {k: v for k, v in task.items() if k != "cancel_event"}


def _cancel_studio_task(tid: str) -> bool:
    with _STUDIO_TASKS_LOCK:
        task = _STUDIO_TASKS.get(tid)
        if not task:
            return False
        ev = task.get("cancel_event")
        if ev is not None:
            ev.set()
        return True


def _start_studio_task(kind: str, sid: str, initial_label: str, worker_fn, cancel_event: threading.Event | None = None) -> dict:
    """Start or reuse an in-flight background studio task and return its initial snapshot."""
    now = time.time()
    with _STUDIO_TASKS_LOCK:
        _prune_studio_tasks_locked(now)
        for task in _STUDIO_TASKS.values():
            if task["kind"] == kind and task["sid"] == sid and task["status"] == "running":
                return _public_task_snapshot(task)
        tid = uuid.uuid4().hex[:16]
        task = {
            "task_id": tid,
            "kind": kind,
            "sid": sid,
            "status": "running",
            "stage": "init",
            "label": initial_label,
            "current": None,
            "total": None,
            "started_at": now,
            "updated_at": now,
            "result": None,
            "error": None,
            "cancel_event": cancel_event,
        }
        _STUDIO_TASKS[tid] = task
        snap = _public_task_snapshot(task)

    def _on_progress(stage: str, label: str, current=None, total=None):
        with _STUDIO_TASKS_LOCK:
            t = _STUDIO_TASKS.get(tid)
            if t and t["status"] == "running":
                t["stage"] = stage
                t["label"] = label
                t["current"] = current
                t["total"] = total
                t["updated_at"] = time.time()

    def _runner():
        try:
            result = worker_fn(_on_progress)
            with _STUDIO_TASKS_LOCK:
                t = _STUDIO_TASKS.get(tid)
                if t:
                    t["status"] = "done"
                    t["result"] = result
                    t["updated_at"] = time.time()
        except Exception as exc:
            logger.exception("Studio task %s (%s) failed for %s", kind, tid, sid)
            with _STUDIO_TASKS_LOCK:
                t = _STUDIO_TASKS.get(tid)
                if t:
                    t["status"] = "error"
                    t["error"] = str(exc)
                    t["updated_at"] = time.time()

    threading.Thread(target=_runner, daemon=True).start()
    return snap


def _get_studio_task(tid: str) -> dict | None:
    with _STUDIO_TASKS_LOCK:
        task = _STUDIO_TASKS.get(tid)
        return _public_task_snapshot(task) if task else None


def _switch_backend_model(
    target_model: str,
    settings: dict,
    base_launch: dict,
    on_progress,
    cancel_event: threading.Event | None,
    stage: str,
    label: str,
    timeout_sec: float = 300.0,
) -> None:
    next_launch = {"mode": "auto", **base_launch, "model": target_model}
    payload = json.dumps(
        {
            "models": settings.get("models"),
            "audio": settings.get("audio"),
            "launch": next_launch,
        }
    ).encode("utf-8")
    try:
        _no_proxy_json(f"{BACKEND_URL}/api/settings", method="POST", data=payload, timeout=15.0)
    except Exception:
        # Engine may drop the connection immediately while restarting into the target model.
        pass

    started = time.time()
    time.sleep(1.5)
    while time.time() - started <= timeout_sec:
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("任务已取消")
        elapsed = int(time.time() - started)
        on_progress(stage, f"{label} ({elapsed}s)...", None, None)
        try:
            info = _no_proxy_json(f"{BACKEND_URL}/api/info", timeout=3.0)
        except Exception:
            time.sleep(1.5)
            continue
        if isinstance(info, dict):
            readiness = info.get("readiness")
            cur_model = info.get("model")
            if readiness == "failed":
                raise RuntimeError(f"切换到 {target_model} 失败，请检查模型配置")
            if readiness == "cold":
                try:
                    launch = _no_proxy_json(f"{BACKEND_URL}/api/launch", timeout=2.0)
                except Exception:
                    launch = None
                if isinstance(launch, dict) and launch.get("model") == target_model:
                    ok, err = _ensure_engine_awake()
                    if not ok and err:
                        logger.warning("Engine wake during switch to %s returned: %s", target_model, err)
                time.sleep(1.5)
                continue
            if cur_model == target_model and readiness == "ready":
                return
        time.sleep(1.5)
    raise RuntimeError(f"切换到 {target_model} 超时（>{int(timeout_sec)}s）")


def _run_yue2_flash_compose(body: dict, on_progress, cancel_event: threading.Event) -> dict:
    caption = str(body.get("caption") or "").strip()
    lyrics = str(body.get("lyrics") or "")
    language = str(body.get("language") or "").strip()
    duration = body.get("duration")
    max_duration = body.get("max_duration")
    try:
        batch = max(1, min(8, int(body.get("batch") or 1)))
    except Exception:
        batch = 1
    seed = body.get("seed")

    launch = _no_proxy_json(f"{BACKEND_URL}/api/launch", timeout=5.0)
    if isinstance(launch, dict) and launch.get("model_source") == "cli":
        raise RuntimeError("当前以命令行参数固定了模型，无法自动切换 Flash 作曲；请改选「旋律+和弦」或去掉命令行模型参数")

    try:
        installed = _no_proxy_json(f"{BACKEND_URL}/api/models/installed", timeout=5.0)
    except Exception:
        installed = None
    if isinstance(installed, dict) and installed.get("flash") is False:
        raise RuntimeError("未安装 ACE Music V1 Flash 模型，无法使用「Flash 作曲」；请先安装 Flash 或改选「旋律+和弦」")

    settings = _no_proxy_json(f"{BACKEND_URL}/api/settings", timeout=5.0)
    orig_saved = dict((launch or {}).get("saved") or {})
    orig_model = (launch or {}).get("model") or orig_saved.get("model") or "yue2"

    switched_to_flash = False
    flash_sid = None
    abc = ""
    flash_seconds = None

    try:
        if orig_model != "flash":
            on_progress("switch_flash", "第 1/2 步：正在切换到 Flash LM...", None, None)
            _switch_backend_model(
                "flash",
                settings,
                orig_saved,
                on_progress,
                cancel_event,
                "switch_flash",
                "第 1/2 步：正在切换到 Flash LM",
            )
            switched_to_flash = True

        flash_payload = {
            "caption": caption,
            "lyrics": lyrics,
            "abc": True,
            "music": False,
            "batch": 1,
        }
        if language:
            flash_payload["language"] = language
        if duration:
            flash_payload["duration"] = duration

        on_progress("flash_compose", "第 1/2 步：Flash LM 正在作曲生成 ABC 乐谱...", None, None)
        ver = _no_proxy_json(
            f"{BACKEND_URL}/api/sessions",
            method="POST",
            data=json.dumps(flash_payload).encode("utf-8"),
            timeout=30.0,
        )
        flash_sid = ver["id"]

        cursor = 0
        while True:
            if cancel_event.is_set():
                try:
                    _no_proxy_json(f"{BACKEND_URL}/api/sessions/{flash_sid}/stop", method="POST", data=b"{}", timeout=5.0)
                except Exception:
                    pass
                raise RuntimeError("已取消 Flash 作曲")
            data = _no_proxy_json(
                f"{BACKEND_URL}/api/sessions/{flash_sid}/events?since={cursor}&progress=1",
                timeout=15.0,
            )
            for ev in (data or {}).get("events") or []:
                seq = ev.get("seq")
                if isinstance(seq, int):
                    cursor = max(cursor, seq + 1)
            prog = (data or {}).get("progress") or {}
            on_progress(
                "flash_compose",
                "第 1/2 步：Flash LM 正在作曲生成 ABC 乐谱...",
                prog.get("current"),
                prog.get("total"),
            )
            status = (data or {}).get("status")
            if status == "complete":
                break
            if status in ("failed", "stopped", "paused"):
                raise RuntimeError(f"Flash LM 作曲未完成（状态：{status}）")
            time.sleep(0.9)

        score_res = _no_proxy_json(f"{BACKEND_URL}/api/sessions/{flash_sid}/score", timeout=15.0)
        abc = str((score_res or {}).get("abc") or (score_res or {}).get("score") or _read_session_event_abc(flash_sid) or "").strip()
        if not abc or not re.search(r"^K:", abc, re.M):
            raise RuntimeError("Flash LM 未生成有效的 ABC 乐谱（缺少 K: 调号）")

        try:
            detail = _no_proxy_json(f"{BACKEND_URL}/api/sessions/{flash_sid}", timeout=10.0)
            flash_seconds = ((detail or {}).get("song") or {}).get("seconds")
        except Exception:
            flash_seconds = None
    finally:
        if switched_to_flash:
            # Always restore YuE2 even after cancellation so the UI never stays stranded on Flash.
            on_progress("switch_yue2", "第 2/2 步：正在切回 YuE2 准备渲染...", None, None)
            _switch_backend_model(
                "yue2",
                settings,
                orig_saved,
                on_progress,
                None,
                "switch_yue2",
                "第 2/2 步：正在切回 YuE2",
            )

    if cancel_event.is_set():
        raise RuntimeError("任务已取消")

    yue2_payload = {
        "caption": caption,
        "lyrics": lyrics,
        "abc": True,
        "music": True,
        "score": abc,
        "yue2_cot": "full",
        "batch": batch,
    }
    if language:
        yue2_payload["language"] = language
    if seed is not None:
        yue2_payload["seed"] = seed
    eff_dur = duration or flash_seconds
    if eff_dur:
        yue2_payload["duration"] = min(360, max(1, math.ceil(float(eff_dur))))
    if max_duration:
        yue2_payload["max_duration"] = min(360, max(1, math.ceil(float(max_duration))))

    on_progress("yue2_submit", "第 2/2 步：正在提交 YuE2 音频渲染...", None, None)
    yue2_ver = _no_proxy_json(
        f"{BACKEND_URL}/api/sessions",
        method="POST",
        data=json.dumps(yue2_payload).encode("utf-8"),
        timeout=30.0,
    )
    return {"session": yue2_ver, "flash_session_id": flash_sid, "abc": abc}


def _run_align_lyrics(vdir: Path, raw_lyrics: str | None, on_progress=None) -> str:
    py = _find_align_python()
    if py and py != sys.executable:
        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.Popen(
            [py, str(UI_DIR / "align_lyrics.py"), str(vdir), "--json", "--progress"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
        )
        assert proc.stdin and proc.stdout and proc.stderr
        try:
            proc.stdin.write(json.dumps({"raw_lyrics": raw_lyrics}))
            proc.stdin.close()
        except Exception:
            pass
        stderr_lines: list[str] = []

        def _drain_stderr():
            for line in proc.stderr:
                s = line.strip()
                if s.startswith("@@PROGRESS@@"):
                    if on_progress:
                        try:
                            p = json.loads(s[len("@@PROGRESS@@"):])
                            on_progress(p.get("stage") or "align", p.get("label") or "正在对齐歌词...", p.get("current"), p.get("total"))
                        except Exception:
                            pass
                elif s:
                    stderr_lines.append(s)

        t_err = threading.Thread(target=_drain_stderr, daemon=True)
        t_err.start()
        try:
            out_txt = proc.stdout.read()
            proc.wait(timeout=180)
        except subprocess.TimeoutExpired:
            proc.kill()
            raise RuntimeError("歌词对齐超时 (180s)")
        finally:
            t_err.join(timeout=2)
        if proc.returncode != 0:
            err_msg = stderr_lines[-1] if stderr_lines else "Alignment failed"
            raise RuntimeError(err_msg)
        lrc = json.loads(out_txt).get("lrc", "")
    else:
        if str(UI_DIR) not in sys.path:
            sys.path.insert(0, str(UI_DIR))
        from align_lyrics import align_lyrics_for_session

        lrc = align_lyrics_for_session(vdir, raw_lyrics=raw_lyrics, on_progress=on_progress)
    lrc = _strip_lrc_tags(lrc)
    (vdir / "lyrics.lrc").write_text(lrc, encoding="utf-8")
    return lrc


def _normalize_rvc_bridge_url(raw_url: str) -> str:
    """Validate loopback-only HTTP URL for local YoYo-RVC-Cover bridge."""
    from urllib.parse import urlparse

    text = (raw_url or "").strip() or "http://127.0.0.1:18765"
    parsed = urlparse(text)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost"):
        raise ValueError("仅允许连接本机 http://127.0.0.1:<端口> 或 localhost")
    try:
        port = parsed.port if parsed.port is not None else 18765
    except ValueError as exc:
        raise ValueError("端口无效") from exc
    if not (1 <= port <= 65535):
        raise ValueError("端口超出范围")
    return f"http://{parsed.hostname}:{port}"


def _rvc_bridge_info_path() -> Path:
    return Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "YoYo-RVC-Cover" / "bridge.json"


def _read_rvc_bridge_info() -> dict | None:
    try:
        data = json.loads(_rvc_bridge_info_path().read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        norm_url = _normalize_rvc_bridge_url(str(data.get("url") or ""))
        return {
            "url": norm_url,
            "token": str(data.get("token") or "").strip(),
            "pid": data.get("pid"),
        }
    except Exception:
        return None


def _resolve_rvc_bridge_target(raw_url: str) -> tuple[str, str, dict | None]:
    from urllib.parse import parse_qs, urlparse

    text = (raw_url or "").strip()
    inline_token = ""
    if text:
        parsed = urlparse(text)
        inline_token = (parse_qs(parsed.query).get("token") or [""])[0].strip()
    explicit_url = _normalize_rvc_bridge_url(text)
    info = _read_rvc_bridge_info()
    if (not text or explicit_url == "http://127.0.0.1:18765") and info:
        base_url = info["url"]
    else:
        base_url = explicit_url
    if inline_token:
        token = inline_token
    elif info and info["url"] == base_url:
        token = info["token"]
    else:
        token = ""
    return base_url, token, info


def _no_proxy_json(
    url: str,
    method: str = "GET",
    data: bytes | None = None,
    timeout: float = 5.0,
    headers: dict | None = None,
):
    req_headers = {"Content-Type": "application/json"} if data is not None else {}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=timeout) as resp:
        raw = resp.read()
        return json.loads(raw.decode("utf-8")) if raw else {}


def _ensure_engine_awake() -> tuple[bool, str]:
    """Wakes a cold engine on demand before forwarding GPU requests."""
    if not UPDATE_BRIDGE_URL:
        return True, ""
    with _engine_wake_lock:
        try:
            st = _no_proxy_json(f"{UPDATE_BRIDGE_URL}/engine/status", timeout=3.0)
            eng_state = st.get("state") if isinstance(st, dict) else None
        except Exception:
            eng_state = None
        if eng_state == "running":
            return True, ""
        if eng_state is None:
            try:
                info = _no_proxy_json(f"{BACKEND_URL}/api/info", timeout=2.0)
                if info.get("readiness") != "cold":
                    return True, ""
            except Exception:
                return True, ""
        logger.info("Lazy-waking ACE Music engine (state=%s)...", eng_state)
        try:
            res = _no_proxy_json(f"{UPDATE_BRIDGE_URL}/engine/wake", method="POST", data=b"{}", timeout=1260.0)
            if isinstance(res, dict) and res.get("ok"):
                return True, ""
            return False, str((res or {}).get("error") or "唤醒 ACE Music 引擎失败")
        except urllib.error.HTTPError as err:
            try:
                payload = json.loads(err.read().decode("utf-8"))
                return False, str(payload.get("error") or f"唤醒失败 ({err.code})")
            except Exception:
                return False, f"唤醒失败 ({err.code})"
        except Exception as err:
            return False, f"唤醒 ACE Music 引擎失败：{err}"


def _release_engine_vram() -> tuple[bool, str]:
    """Ask the Tauri supervisor to sleep the GPU engine and release VRAM."""
    if not UPDATE_BRIDGE_URL:
        return False, "no_bridge"
    try:
        st = _no_proxy_json(f"{UPDATE_BRIDGE_URL}/engine/status", timeout=3.0)
        if isinstance(st, dict) and st.get("state") in ("sleeping", "stopped"):
            return True, "already_sleeping"
        res = _no_proxy_json(f"{UPDATE_BRIDGE_URL}/engine/sleep", method="POST", data=b"{}", timeout=25.0)
        if isinstance(res, dict) and res.get("ok"):
            return True, "released"
        return False, str((res or {}).get("error") or "释放显存失败")
    except Exception as exc:
        logger.warning("Failed to release ACE Music engine VRAM: %s", exc)
        return False, str(exc)


def _atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    try:
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _save_local_library_upload(raw_bytes: bytes, filename: str, workspace: str = "default") -> dict:
    """Save an uploaded audio file directly to OUT_DIR/versions without waking the GPU engine."""
    if not raw_bytes:
        raise ValueError("上传的音频文件为空")
    import numpy as np
    from urllib.parse import unquote

    if str(UI_DIR) not in sys.path:
        sys.path.insert(0, str(UI_DIR))
    import audio_patch

    safe_name = Path(unquote(filename or "upload.wav")).name or "upload.wav"
    title = Path(safe_name).stem or "未命名音频"
    sid = uuid.uuid4().hex
    vdir = OUT_DIR / "versions" / sid
    vdir.mkdir(parents=True, exist_ok=True)
    tmp_in = vdir / f".upload-{uuid.uuid4().hex[:8]}{Path(safe_name).suffix or '.wav'}"
    try:
        tmp_in.write_bytes(raw_bytes)
        audio, sr = audio_patch.read_wav_f32(tmp_in)
    finally:
        tmp_in.unlink(missing_ok=True)
    if len(audio) == 0 or sr <= 0:
        raise ValueError("音频内容为空或无法解码")
    audio_48k = audio_patch._resample_linear(audio, sr, 48000) if sr != 48000 else audio
    audio_48k = np.ascontiguousarray(audio_48k, dtype="<f4")
    samples = int(len(audio_48k))
    seconds = round(samples / 48000.0, 3)

    f32_path = vdir / "audio.f32"
    f32_tmp = f32_path.with_name(f32_path.name + ".part")
    try:
        f32_tmp.write_bytes(audio_48k.tobytes())
        os.replace(f32_tmp, f32_path)
    except Exception:
        f32_tmp.unlink(missing_ok=True)
        raise

    audio_patch.write_wav_i16_atomic(vdir / "studio-cache.wav", audio_48k, 48000)

    versions_dir = OUT_DIR / "versions"
    max_order = 0
    if versions_dir.is_dir():
        for sp in versions_dir.glob("*/session.json"):
            try:
                d = json.loads(sp.read_text(encoding="utf-8"))
                max_order = max(max_order, int(d.get("order") or 0))
            except Exception:
                continue
    next_order = max_order + 1

    _atomic_write_json(vdir / "song.json", {"title": title, "rating": 0, "workspace": workspace})
    _atomic_write_json(
        vdir / "session.json",
        {
            "order": next_order,
            "id": sid,
            "status": "complete",
            "saved_status": "complete",
            "samples": samples,
            "saved_samples": samples,
            "updated": time.time(),
            "options": {"upload": safe_name, "duration": seconds},
            "input": {"upload": safe_name},
            "song": {"title": title, "rating": 0, "workspace": workspace, "seconds": seconds},
        },
    )
    return {
        "id": sid,
        "song": {
            "id": sid,
            "title": title,
            "seconds": seconds,
            "rating": 0,
            "workspace": workspace,
            "source": "upload",
        },
    }


def _read_local_session_summary(vdir: Path) -> dict | None:
    sp = vdir / "session.json"
    if not sp.is_file():
        return None
    try:
        sess = json.loads(sp.read_text(encoding="utf-8"))
    except Exception:
        return None
    song_file = vdir / "song.json"
    song_disk = {}
    if song_file.is_file():
        try:
            song_disk = json.loads(song_file.read_text(encoding="utf-8"))
        except Exception:
            song_disk = {}
    opts = sess.get("options") if isinstance(sess.get("options"), dict) else {}
    song_in = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    samples = int(sess.get("samples") or 0)
    seconds = song_in.get("seconds") or opts.get("duration") or (round(samples / 48000.0, 3) if samples > 0 else 0)
    return {
        "id": str(sess.get("id") or vdir.name),
        "order": int(sess.get("order") or 0),
        "status": str(sess.get("status") or "complete"),
        "updated": float(sess.get("updated") or 0.0),
        "title": str(song_disk.get("title") or song_in.get("title") or vdir.name),
        "rating": int(song_disk.get("rating") if song_disk.get("rating") is not None else (song_in.get("rating") or 0)),
        "workspace": str(song_disk.get("workspace") or song_in.get("workspace") or "default"),
        "seconds": seconds,
        "caption": str(opts.get("caption") or ""),
        "samples": samples,
        "encoded": bool(song_in.get("encoded") or sess.get("encoded") or (vdir / "tokens.bin").is_file() or (vdir / "latents.bin").is_file()),
    }


def _read_local_library() -> dict:
    lib_file = OUT_DIR / "versions" / "library.json"
    if lib_file.is_file():
        try:
            data = json.loads(lib_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                wss = data.get("workspaces") if isinstance(data.get("workspaces"), list) else [{"id": "default", "name": ""}]
                pls = data.get("playlists") if isinstance(data.get("playlists"), list) else []
                return {"workspaces": wss, "playlists": pls}
        except Exception:
            pass
    return {"workspaces": [{"id": "default", "name": ""}], "playlists": []}


_ALBUMS_META_LOCK = threading.Lock()
_LRC_TS_PREFIX_RE = re.compile(r"^(?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*)+")
_LRC_TAG_ONLY_RE = re.compile(r"^\[[^\]]+\]$")
_ALBUM_COVER_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
_ALBUM_COVER_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def _strip_lrc_tags(text: str) -> str:
    """Drop empty or section-tag-only lines (e.g. [Bridge], [Outro]) from timestamped LRC."""
    raw = str(text or "")
    has_ts = bool(re.search(r"\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]", raw))
    out: list[str] = []
    for ln in raw.splitlines():
        s = ln.strip()
        if not s:
            continue
        m = _LRC_TS_PREFIX_RE.match(s)
        if m:
            body = s[m.end():].strip()
            if not body or _LRC_TAG_ONLY_RE.match(body):
                continue
            out.append(s)
        elif has_ts and _LRC_TAG_ONLY_RE.match(s):
            continue
        else:
            out.append(s)
    return ("\n".join(out) + "\n") if out else ""


def _read_albums_meta() -> dict:
    meta_file = OUT_DIR / "versions" / "studio-albums.json"
    if meta_file.is_file():
        try:
            data = json.loads(meta_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def _write_albums_meta(data: dict) -> None:
    _atomic_write_json(OUT_DIR / "versions" / "studio-albums.json", data)


def _album_cover_path(album_id: str) -> Path | None:
    covers_dir = OUT_DIR / "versions" / "studio-album-covers"
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        p = covers_dir / f"{album_id}{ext}"
        if p.is_file():
            return p
    return None


def _format_album_meta_entry(album_id: str, raw: dict | None) -> dict:
    entry = raw if isinstance(raw, dict) else {}
    cover_path = _album_cover_path(album_id)
    return {
        "id": album_id,
        "description": str(entry.get("description") or ""),
        "artist": str(entry.get("artist") or ""),
        "genre": str(entry.get("genre") or ""),
        "release_date": str(entry.get("release_date") or ""),
        "has_cover": cover_path is not None,
        "cover_url": f"/api/studio/albums/{album_id}/cover" if cover_path is not None else "",
    }


def _read_song_release(vdir: Path) -> dict:
    rel_file = vdir / "studio-release.json"
    if rel_file.is_file():
        try:
            data = json.loads(rel_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def _build_local_sessions_payload(workspace: str = "default", playlist: str = "") -> bytes:
    items = []
    allowed_ids = None
    if playlist:
        lib = _read_local_library()
        for pl in lib["playlists"]:
            if isinstance(pl, dict) and pl.get("id") == playlist:
                songs = pl.get("songs")
                allowed_ids = set(songs) if isinstance(songs, list) else set()
                break
        if allowed_ids is None:
            allowed_ids = set()
    versions_dir = OUT_DIR / "versions"
    if versions_dir.is_dir():
        for vdir in versions_dir.iterdir():
            if not vdir.is_dir():
                continue
            item = _read_local_session_summary(vdir)
            if not item:
                continue
            if allowed_ids is not None:
                if item["id"] not in allowed_ids:
                    continue
            elif workspace and (item.get("workspace") or "default") != workspace:
                continue
            items.append(item)
    items.sort(key=lambda x: (x.get("order", 0), x.get("updated", 0.0)), reverse=True)
    return json.dumps({"sessions": items}, ensure_ascii=False).encode("utf-8")


def _build_local_session_detail(sid: str) -> bytes | None:
    vdir = OUT_DIR / "versions" / sid
    sp = vdir / "session.json"
    if not sp.is_file():
        return None
    try:
        sess = json.loads(sp.read_text(encoding="utf-8"))
    except Exception:
        return None
    song_file = vdir / "song.json"
    song_disk = {}
    if song_file.is_file():
        try:
            song_disk = json.loads(song_file.read_text(encoding="utf-8"))
        except Exception:
            song_disk = {}
    song_in = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    song = {**song_in, **song_disk, "id": sid}
    payload = {
        "id": sid,
        "status": str(sess.get("status") or "complete"),
        "samples": int(sess.get("samples") or 0),
        "updated": float(sess.get("updated") or 0.0),
        "options": sess.get("options") if isinstance(sess.get("options"), dict) else {},
        "song": song,
    }
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def _setup_logger() -> logging.Logger:
    log = logging.getLogger("ace_studio")
    if log.handlers:
        return log
    log.setLevel(logging.INFO)
    log.propagate = False
    try:
        log_dir = OUT_DIR / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            log_dir / "studio.log",
            maxBytes=2 * 1024 * 1024,
            backupCount=3,
            encoding="utf-8",
        )
        handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
        log.addHandler(handler)
    except Exception:
        log.addHandler(logging.NullHandler())
    return log


logger = _setup_logger()

AUDIO_RE = re.compile(r"/api/sessions/([A-Za-z0-9_-]{4,64})/(mp3|wav|flac|ogg|m4a|opus)")
COVER_RE = re.compile(r"/api/sessions/([A-Za-z0-9_-]{4,64})/cover")
COVERS_DIR = UI_DIR / "covers"
IMMERSIVE_DIR = UI_DIR / "immersive"
COVER_GENRE_RULES = (
    ("guofeng_trap", ("国风嘻哈", "国风说唱", "古风嘻哈", "古风说唱", "中式说唱", "侠客", "暗黑国风", "guofeng trap", "chinese trap", "oriental trap", "guofeng hiphop", "guofeng hip-hop", "guofeng-hiphop", "guofeng rap")),
    ("guofeng_epic", ("古风史诗", "国风史诗", "战鼓", "金戈", "沙场", "苍凉", "史诗国风", "guofeng epic", "chinese epic", "oriental epic", "wuxia")),
    ("guofeng", ("国风", "古风", "戏腔", "中国风", "民乐", "二胡", "古筝", "琵琶", "竹笛", "guofeng", "oriental", "chinese traditional", "erhu", "guzheng")),
    ("synthwave", ("复古合成器", "合成器波", "80s", "霓虹复古", "synthwave", "retrowave", "vaporwave", "outrun")),
    ("cyberpunk", ("赛博朋克", "赛博", "工业电子", "cyberpunk", "darksynth", "industrial")),
    ("electronic", ("电子", "电音", "舞曲", "合成器", "electronic", "edm", "techno", "house", "trance", "dubstep", "electro", "dnb")),
    ("hiphop", ("说唱", "嘻哈", "饶舌", "hip-hop", "hiphop", "hip hop", "rap", "trap", "drill", "boom bap")),
    ("rnb", ("灵魂乐", "节奏布鲁斯", "当代r&b", "r&b", "rnb", "neo-soul", "neosoul", "soul")),
    ("lofi", ("学习", "深夜", "咖啡厅", "lo-fi", "lofi", "chillhop", "beats")),
    ("jazz", ("爵士", "蓝调", "布鲁斯", "慵懒", "jazz", "blues", "bossa")),
    ("ballad", ("华语抒情", "抒情", "伤感", "怀旧", "苦情", "慢歌", "华语流行", "ballad", "mandopop", "c-pop", "cpop")),
    ("jpop", ("日系", "日语", "日系清新", "轻快流行", "二次元", "j-pop", "jpop", "anisong", "anime", "city pop", "citypop")),
    ("kpop", ("韩流", "韩语", "女团", "男团", "k-pop", "kpop", "idol", "dance pop")),
    ("folk", ("乡村", "公路", "篝火", "民谣", "folk", "country", "americana")),
    ("acoustic", ("原声", "木吉他", "校园", "弹唱", "acoustic", "indie", "singer-songwriter", "unplugged")),
    ("metal", ("重金属", "金属", "朋克", "硬摇", "metal", "heavy metal", "hardcore", "punk")),
    ("rock", ("摇滚", "rock", "grunge", "alt-rock")),
    ("piano", ("钢琴曲", "钢琴独奏", "独奏", "piano", "solo piano", "neoclassical")),
    ("cinematic", ("古典", "交响", "史诗", "配乐", "管弦", "大提琴", "classical", "orchestral", "cinematic", "symphony", "soundtrack", "epic", "baroque")),
    ("ambient", ("氛围", "梦幻", "纯音乐", "轻音乐", "治愈", "冥想", "睡眠", "白噪音", "ambient", "dream pop", "chill", "chillout", "new age", "ethereal", "instrumental")),
    ("pop", ("流行", "都市", "复古", "迪斯科", "放克", "pop", "disco", "funk")),
)
COVER_VARIANT_GROUPS = {
    "ballad": ("ballad", "ballad_2", "ballad_3", "ballad_4"),
    "guofeng": ("guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5"),
    "jpop": ("jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5"),
    "studio": ("studio", "studio_2", "studio_3"),
    "cassette": ("cassette", "cassette_2", "cassette_3"),
    "vinyl": ("vinyl", "vinyl_2", "vinyl_3"),
    "ambient": ("ambient", "ambient_2", "ambient_3"),
    "pop": ("pop", "pop_2", "pop_3"),
}
COVER_FALLBACK_ORDER = (
    "vinyl", "vinyl_2", "vinyl_3", "pop", "pop_2", "pop_3",
    "ballad", "ballad_2", "ballad_3", "ballad_4",
    "jpop", "jpop_2", "jpop_3", "jpop_4", "jpop_5", "kpop",
    "electronic", "synthwave", "cyberpunk", "acoustic", "folk",
    "rock", "metal", "jazz", "lofi", "rnb",
    "guofeng", "guofeng_2", "guofeng_3", "guofeng_4", "guofeng_5",
    "guofeng_epic", "guofeng_trap", "cinematic", "piano",
    "ambient", "ambient_2", "ambient_3", "hiphop",
    "studio", "studio_2", "studio_3", "cassette", "cassette_2", "cassette_3",
)
COVER_UPLOAD_FALLBACK_ORDER = (
    "studio", "studio_2", "studio_3",
    "cassette", "cassette_2", "cassette_3",
    "vinyl", "vinyl_2", "vinyl_3",
)
_COVER_GENRE_PATTERNS = tuple(
    (
        name,
        re.compile(
            "|".join(
                rf"(?<![a-z]){re.escape(kw)}(?![a-z])" if kw.isascii() else re.escape(kw)
                for kw in keywords
            )
        ),
    )
    for name, keywords in COVER_GENRE_RULES
)
STEM_LIST_RE = re.compile(r"/api/studio/stems/([A-Za-z0-9_-]{4,64})")
STEM_FILE_RE = re.compile(r"/api/studio/stems/([A-Za-z0-9_-]{4,64})/(vocals|instrumental|drums|bass|other)")
PATCH_FILE_RE = re.compile(r"/api/studio/audio/patch/([A-Za-z0-9_-]{4,64})/([A-Za-z0-9_-]{4,64})")
PLAN_CODES_RE = re.compile(r"/api/studio/sessions/([A-Za-z0-9_-]{4,64})/plan-codes")
RERENDER_RE = re.compile(r"/api/studio/sessions/([A-Za-z0-9_-]{4,64})/rerender")
EVIDENCE_PACK_RE = re.compile(r"^/api/studio/sessions/([A-Za-z0-9_-]{4,64})/evidence-pack$")
LINEAGE_RE = re.compile(r"^/api/studio/sessions/([A-Za-z0-9_-]{4,64})/reference$")
ALBUM_META_RE = re.compile(r"^/api/studio/albums/([A-Za-z0-9_-]{1,64})$")
ALBUM_COVER_RE = re.compile(r"^/api/studio/albums/([A-Za-z0-9_-]{1,64})/cover$")
SONG_RELEASE_RE = re.compile(r"^/api/studio/sessions/([A-Za-z0-9_-]{4,64})/release$")
SONG_LOCK_RE = re.compile(r"^/api/studio/sessions/([A-Za-z0-9_-]{4,64})/lock$")
LOCK_SIDECAR = "studio-lock.flag"
STEM_ORDER = (("vocals", "人声"), ("instrumental", "伴奏"), ("drums", "鼓"), ("bass", "贝斯"), ("other", "其他"))
AUDIO_TYPES = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "m4a": "audio/mp4",
    "opus": "audio/ogg",
}
TRANSCODE_FMTS = set()
_audio_locks = {}
_audio_locks_guard = threading.Lock()
_ALIGN_PYTHON_CACHE = None
_ALIGN_PY_LOCK = threading.Lock()


def _pick_default_cover(sid: str, vdir: Path) -> Path | None:
    """Pick a deterministic genre-matched cover from ui/covers/ for songs without a custom cover."""
    if not COVERS_DIR.is_dir():
        return None
    available = {p.stem: p for p in COVERS_DIR.glob("*.webp") if p.is_file()}
    if not available:
        return None
    parts = []
    is_cover_or_upload = False
    for fname in ("session.json", "song.json"):
        fp = vdir / fname
        if not fp.is_file():
            continue
        try:
            obj = json.loads(fp.read_text(encoding="utf-8"))
        except Exception:
            continue
        opts = obj.get("options") if isinstance(obj.get("options"), dict) else {}
        if opts.get("upload") or opts.get("score"):
            is_cover_or_upload = True
        parts.extend(str(x or "") for x in (opts.get("caption"), opts.get("plan_caption"), obj.get("title"), opts.get("upload")))
    haystack = " ".join(parts).lower()
    sid_seed = int.from_bytes(hashlib.sha256(sid.encode("utf-8")).digest()[:4], "big")
    if haystack.strip():
        for name, pattern in _COVER_GENRE_PATTERNS:
            if pattern.search(haystack):
                variants = [available[v] for v in COVER_VARIANT_GROUPS.get(name, (name,)) if v in available]
                if variants:
                    return variants[sid_seed % len(variants)]
    fallback_order = COVER_UPLOAD_FALLBACK_ORDER if is_cover_or_upload else COVER_FALLBACK_ORDER
    pool = [available[n] for n in fallback_order if n in available] or sorted(available.values())
    return pool[sid_seed % len(pool)]


def _mark_custom_cover(sid: str) -> None:
    """Atomically record that this session has a user-uploaded custom cover."""
    vdir = OUT_DIR / "versions" / sid
    if not vdir.is_dir():
        return
    flag = vdir / "studio-custom-cover.flag"
    tmp = vdir / f"studio-custom-cover.{os.getpid()}.tmp"
    try:
        tmp.write_text(f"{int(time.time())}\n", encoding="utf-8")
        os.replace(tmp, flag)
    except Exception:
        tmp.unlink(missing_ok=True)


def _is_song_locked(sid: str) -> bool:
    if not sid or not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", str(sid)):
        return False
    return (OUT_DIR / "versions" / str(sid) / LOCK_SIDECAR).is_file()


def _set_song_locked(sid: str, locked: bool) -> bool:
    vdir = OUT_DIR / "versions" / sid
    flag = vdir / LOCK_SIDECAR
    if locked:
        tmp = vdir / f".{LOCK_SIDECAR}.{os.getpid()}.tmp"
        try:
            tmp.write_text(f"{int(time.time())}\n", encoding="utf-8")
            os.replace(tmp, flag)
        except Exception:
            tmp.unlink(missing_ok=True)
            raise
    else:
        flag.unlink(missing_ok=True)
    return locked


def _has_modules(py: str, mods: tuple[str, ...]) -> bool:
    code = f"import importlib.util, sys; sys.exit(0 if all(importlib.util.find_spec(m) for m in {mods!r}) else 1)"
    try:
        return subprocess.run([py, "-c", code], capture_output=True, timeout=10).returncode == 0
    except Exception:
        return False


def _find_align_python() -> str | None:
    global _ALIGN_PYTHON_CACHE
    if _ALIGN_PYTHON_CACHE is not None:
        return _ALIGN_PYTHON_CACHE or None
    with _ALIGN_PY_LOCK:
        if _ALIGN_PYTHON_CACHE is not None:
            return _ALIGN_PYTHON_CACHE or None
        runtime_dir = Path(os.environ.get("ACEMUSIC_RUNTIME_DIR", str(UI_DIR.parent / "runtime")))
        candidates = [sys.executable]
        if runtime_dir.is_dir():
            for p in sorted(runtime_dir.glob("*/venv/Scripts/python.exe")) + sorted(runtime_dir.glob("*/venv/bin/python")):
                candidates.append(str(p))
        torch_only = None
        for py in candidates:
            if _has_modules(py, ("torch", "torchaudio", "pypinyin")):
                _ALIGN_PYTHON_CACHE = py
                return py
            if torch_only is None and _has_modules(py, ("torch", "torchaudio")):
                torch_only = py
        if torch_only:
            uv = next(
                (str(p) for p in (runtime_dir / "tools" / "uv.exe", runtime_dir / "tools" / "uv") if p.is_file()),
                shutil.which("uv"),
            )
            cmd = [uv, "pip", "install", "--python", torch_only, "pypinyin"] if uv else [torch_only, "-m", "pip", "install", "pypinyin"]
            try:
                r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
                if r.returncode == 0 and _has_modules(torch_only, ("torch", "torchaudio", "pypinyin")):
                    _ALIGN_PYTHON_CACHE = torch_only
                    return torch_only
                logger.warning("Auto-install pypinyin failed: %s", (r.stderr or r.stdout or "").strip())
            except Exception as exc:
                logger.warning("Auto-install pypinyin error: %s", exc)
        return None


def _audio_stamp(vdir: Path) -> float:
    # audio.f32/export-* are rewritten on every export, and session.json's mtime
    # changes on metadata edits (rating/title/workspace) without altering audio.
    stamps = [p.stat().st_mtime for p in vdir.iterdir() if p.suffix in (".npy", ".npz")]
    sess = vdir / "session.json"
    if sess.is_file():
        try:
            data = json.loads(sess.read_text(encoding="utf-8"))
            updated = data.get("updated") if isinstance(data, dict) else None
            if isinstance(updated, (int, float)) and not isinstance(updated, bool) and updated > 0:
                stamps.append(float(updated))
            elif not stamps:
                stamps.append(sess.stat().st_mtime)
        except Exception:
            if not stamps:
                stamps.append(sess.stat().st_mtime)
    return max(stamps, default=0.0)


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
        # Keep console quiet; only record HTTP 4xx/5xx or error messages to studio.log.
        if len(args) >= 2 and str(args[1]).isdigit() and int(args[1]) < 400:
            return
        logger.warning(fmt, *args)

    def end_headers(self):
        path_only = getattr(self, "path", "").split("?", 1)[0]
        if (
            (path_only == "/" or path_only.endswith((".js", ".css", ".html")))
            and not path_only.startswith("/api/")
            and not path_only.startswith("/immersive/assets/")
            and not any(
                h.lower().startswith(b"cache-control:")
                for h in getattr(self, "_headers_buffer", ())
            )
        ):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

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

    def _proxy(self, body=None):
        target = BACKEND_URL + self.path
        if body is None:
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
            with urllib.request.urlopen(req, timeout=1800) as resp:
                self._write_upstream_response(resp.status, resp.headers, resp)
                return resp.status
        except urllib.error.HTTPError as err:
            self._write_upstream_response(err.code, err.headers, err)
            return err.code
        except urllib.error.URLError as err:
            path_only = self.path.split("?", 1)[0]
            if self.command == "POST" and path_only == "/api/library/upload":
                try:
                    filename = self.headers.get("X-Filename") or "upload.wav"
                    workspace = (self.headers.get("X-Workspace") or "default").strip() or "default"
                    res = _save_local_library_upload(body or b"", filename, workspace)
                    self._send_json(HTTPStatus.OK, res)
                    return int(HTTPStatus.OK)
                except ValueError as exc:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return int(HTTPStatus.BAD_REQUEST)
                except Exception as exc:
                    logger.exception("Offline local library upload failed")
                    self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
                    return int(HTTPStatus.INTERNAL_SERVER_ERROR)
            if self.command == "GET" and path_only == "/api/library":
                self._send_json(HTTPStatus.OK, _read_local_library())
                return int(HTTPStatus.OK)
            if self.command == "GET" and path_only == "/api/sessions":
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                ws = (qs.get("workspace") or ["default"])[0]
                pl = (qs.get("playlist") or [""])[0]
                raw = self._enrich_sessions_payload(_build_local_sessions_payload(workspace=ws, playlist=pl))
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return int(HTTPStatus.OK)
            detail_m = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{4,64})", path_only)
            if self.command == "GET" and detail_m:
                raw = _build_local_session_detail(detail_m.group(1))
                if raw is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
                    return int(HTTPStatus.NOT_FOUND)
                raw = self._enrich_session_detail(detail_m.group(1), raw)
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return int(HTTPStatus.OK)
            logger.error("Proxy %s %s failed: %s", self.command, self.path, err.reason)
            self._send_json(
                HTTPStatus.BAD_GATEWAY,
                {"error": f"无法连接本地 ACE Music 服务 ({BACKEND_URL})，请通过 start.bat 启动服务", "detail": str(err.reason)},
            )
            return int(HTTPStatus.BAD_GATEWAY)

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
                    with urllib.request.urlopen(req, timeout=1800) as resp, open(tmp, "wb") as f:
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
                    f32 = vdir / "audio.f32"
                    if fmt == "wav" and f32.is_file():
                        try:
                            import numpy as np
                            if str(UI_DIR) not in sys.path:
                                sys.path.insert(0, str(UI_DIR))
                            import audio_patch
                            arr = np.fromfile(f32, dtype="<f4")
                            if len(arr) >= 2 and len(arr) % 2 == 0:
                                audio_patch.write_wav_i16_atomic(cache, arr.reshape(-1, 2), 48000)
                                disp_file.write_text(f'attachment; filename="{sid}.wav"', encoding="utf-8")
                                return cache, disp_file
                        except Exception as rec_err:
                            logger.warning("Reconstruct WAV from audio.f32 failed for %s: %s", sid, rec_err)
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
            cache = vdir / f"studio-cache.{fmt}"
            disp_file = vdir / f"studio-cache.{fmt}.disp"
            with _audio_locks_guard:
                lock = _audio_locks.setdefault((sid, fmt), threading.Lock())
            with lock:
                if not cache.is_file() or cache.stat().st_mtime < _audio_stamp(vdir):
                    req = urllib.request.Request(f"{BACKEND_URL}/api/sessions/{sid}/{fmt}")
                    tmp = cache.with_name(cache.name + ".part")
                    try:
                        with urllib.request.urlopen(req, timeout=1800) as resp, open(tmp, "wb") as f:
                            while chunk := resp.read(1 << 20):
                                f.write(chunk)
                            disp = resp.headers.get("Content-Disposition") or ""
                        os.replace(tmp, cache)
                        disp_file.write_text(disp, encoding="utf-8")
                    except urllib.error.HTTPError as err:
                        tmp.unlink(missing_ok=True)
                        # Fallback to local ffmpeg/soundfile for m4a/ogg when running an older engine (< v0.4.1).
                        if fmt in ("m4a", "ogg") and err.code == HTTPStatus.NOT_FOUND:
                            wav_cache, wav_disp = self._ensure_upstream_audio(vdir, sid, "wav")
                            if not wav_cache:
                                return
                            try:
                                self._transcode_audio(wav_cache, cache, fmt)
                            except FileNotFoundError as ff_err:
                                return self._send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(ff_err)})
                            except Exception as ff_err:
                                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{fmt.upper()} 转码失败", "detail": str(ff_err)})
                            disp = wav_disp.read_text(encoding="utf-8") if wav_disp.is_file() else ""
                            disp = re.sub(r"\.wav\b", f".{fmt}", disp, flags=re.IGNORECASE) if disp else f'attachment; filename="{sid}.{fmt}"'
                            disp_file.write_text(disp, encoding="utf-8")
                        else:
                            self._write_upstream_response(err.code, err.headers, err)
                            return
                    except (urllib.error.URLError, OSError) as err:
                        tmp.unlink(missing_ok=True)
                        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "音频导出失败", "detail": str(err)})
                        return

        self._serve_file_with_range(cache, AUDIO_TYPES[fmt], disp_file.read_text(encoding="utf-8") if disp_file.is_file() else "")

    def _serve_file_with_range(self, file_path: Path, content_type: str, disp: str = "", cache_control: str = "no-cache"):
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
        self.send_header("Cache-Control", cache_control)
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
                while left > 0 and (chunk := f.read(min(1 << 20, left))):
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
        sess_file = vdir / "session.json"
        rel_file = vdir / "studio-release.json"
        lock_file = vdir / LOCK_SIDECAR
        if not lrc_file.is_file() and not style_cache and not sess_file.is_file() and not rel_file.is_file() and not lock_file.is_file():
            return raw
        try:
            data = json.loads(raw.decode("utf-8"))
            if sess_file.is_file():
                try:
                    disk = json.loads(sess_file.read_text(encoding="utf-8"))
                    disk_opts = disk.get("options") if isinstance(disk.get("options"), dict) else {}
                    dst_opts = data.setdefault("options", {})
                    for k, v in disk_opts.items():
                        if k != "duration" and (k not in dst_opts or dst_opts[k] in (None, "", [])):
                            dst_opts[k] = v
                    if disk_opts.get("repaired_from") and "upload" not in disk_opts:
                        dst_opts.pop("upload", None)
                    disk_song = disk.get("song") if isinstance(disk.get("song"), dict) else {}
                    dst_song = data.setdefault("song", {})
                    for k in ("workspace", "playlists", "reference_id"):
                        if k in disk_song and dst_song.get(k) in (None, "", []):
                            dst_song[k] = disk_song[k]
                except Exception:
                    pass
            lineage_file = vdir / evidence_pack.LINEAGE_SIDECAR
            if lineage_file.is_file():
                try:
                    sc = json.loads(lineage_file.read_text(encoding="utf-8"))
                    if isinstance(sc, dict):
                        dst_opts = data.setdefault("options", {})
                        dst_song = data.setdefault("song", {})
                        for k in ("reference_id", "reference_title"):
                            val = sc.get(k)
                            if val not in (None, "", []):
                                if dst_opts.get(k) in (None, "", []):
                                    dst_opts[k] = val
                                if k == "reference_id" and dst_song.get(k) in (None, "", []):
                                    dst_song[k] = val
                except Exception:
                    pass
            try:
                data["studio_provenance"] = evidence_pack.resolve_provenance(vdir)
            except Exception as err:
                logger.warning("Resolve provenance for %s failed: %s", sid, err)
            if lrc_file.is_file():
                data["studio_lrc"] = _strip_lrc_tags(lrc_file.read_text(encoding="utf-8"))
            if rel_file.is_file():
                release = _read_song_release(vdir)
                if release:
                    data["studio_release"] = release
            if style_cache:
                data["studio_style_cache"] = style_cache
            data.setdefault("song", {})["locked"] = lock_file.is_file()
            return json.dumps(data, ensure_ascii=False).encode("utf-8")
        except Exception as err:
            logger.warning("Enrich session detail %s failed: %s", sid, err)
            return raw

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}

    def _resolve_immersive_llm_body(self, body: dict) -> dict:
        resolved = dict(body or {})
        raw_key = str(resolved.get("apiKey") or "").strip()
        active = llm_assistant.get_active_profile(OUT_DIR)
        if active:
            real_key = str(active.get("apiKey") or "").strip()
            masked_key = llm_assistant.mask_key(real_key)
            if raw_key == STUDIO_LLM_KEY_SENTINEL or (masked_key and raw_key == masked_key):
                resolved["apiKey"] = real_key
        if str(resolved.get("protocol") or "").strip().lower() == "anthropic":
            u = str(resolved.get("apiUrl") or "").strip().rstrip("/")
            if u and not u.lower().endswith(("/v1", "/messages")):
                resolved["apiUrl"] = f"{u}/v1"
        return resolved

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
            if path_only == "/api/studio/llm/config/audio-profile":
                return self._send_json(HTTPStatus.OK, llm_assistant.set_audio_profile(OUT_DIR, str(req.get("id") or "")))
            if path_only == "/api/studio/llm/config/delete":
                return self._send_json(HTTPStatus.OK, llm_assistant.delete_profile(OUT_DIR, str(req.get("id") or "")))
            if path_only == "/api/studio/llm/models":
                models = llm_assistant.fetch_models(OUT_DIR, req)
                return self._send_json(HTTPStatus.OK, {"ok": True, "models": models})
            if path_only == "/api/studio/llm/test":
                return self._send_json(HTTPStatus.OK, llm_assistant.test_profile(OUT_DIR, req))
            if path_only == "/api/studio/llm/unload":
                pid = str(req.get("id") or "").strip()
                if pid:
                    raw_cfg = llm_assistant.load_raw_config(OUT_DIR)
                    prof = next((p for p in raw_cfg["profiles"] if p.get("id") == pid), None)
                else:
                    prof = llm_assistant.get_active_profile(OUT_DIR)
                return self._send_json(HTTPStatus.OK, llm_assistant.unload_ollama_model(prof, timeout=3.0))
            unload_prof = None
            if path_only in _LLM_WRITE_ENDPOINTS:
                unload_prof = (
                    llm_assistant.get_audio_profile(OUT_DIR)
                    if path_only == "/api/studio/llm/analyze-audio"
                    else llm_assistant.get_active_profile(OUT_DIR)
                )
            try:
                if path_only == "/api/studio/llm/inspire":
                    dur_raw = req.get("durationSec")
                    bpm_raw = req.get("bpmHint")
                    res = llm_assistant.expand_inspiration(
                        OUT_DIR,
                        str(req.get("prompt") or ""),
                        bool(req.get("instrumental")),
                        str(req.get("language") or ""),
                        str(req.get("styleHint") or ""),
                        str(req.get("existingLyrics") or ""),
                        duration_sec=float(dur_raw) if isinstance(dur_raw, (int, float)) else None,
                        bpm_hint=float(bpm_raw) if isinstance(bpm_raw, (int, float)) else None,
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/rewrite":
                    bpm_raw = req.get("bpmHint")
                    dur_raw = req.get("durationSec")
                    sec_idx_raw = req.get("selectedSectionIndex")
                    res = llm_assistant.rewrite_lyrics(
                        OUT_DIR,
                        str(req.get("lyrics") or ""),
                        mode=str(req.get("mode") or "polish"),
                        instruction=str(req.get("instruction") or ""),
                        target_language=str(req.get("targetLanguage") or ""),
                        style_hint=str(req.get("styleHint") or ""),
                        keep_structure=bool(req.get("keepStructure", True)),
                        match_syllables=bool(req.get("matchSyllables", True)),
                        selected_section=str(req.get("selectedSection") or ""),
                        selected_section_index=int(sec_idx_raw) if isinstance(sec_idx_raw, int) and not isinstance(sec_idx_raw, bool) else -1,
                        selected_section_text=str(req.get("selectedSectionText") or ""),
                        bpm_hint=float(bpm_raw) if isinstance(bpm_raw, (int, float)) else None,
                        duration_sec=float(dur_raw) if isinstance(dur_raw, (int, float)) else None,
                        ui_language=str(req.get("uiLanguage") or "zh"),
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/analyze-audio":
                    sid = str(req.get("id") or "").strip()
                    if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
                        return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的会话 ID"})
                    vdir = OUT_DIR / "versions" / sid
                    if not vdir.is_dir():
                        return self._send_json(HTTPStatus.NOT_FOUND, {"error": "未找到音频目录"})
                    audio_path, _ = self._ensure_upstream_audio(vdir, sid, "wav")
                    if not audio_path:
                        return
                    if not audio_path.is_file():
                        return self._send_json(HTTPStatus.NOT_FOUND, {"error": "无法获取参考音频文件"})
                    res = llm_assistant.analyze_audio_style(
                        OUT_DIR,
                        sid,
                        audio_path,
                        abc=str(req.get("abc") or ""),
                        mode=str(req.get("mode") or "auto"),
                        extract_lyrics=bool(req.get("extractLyrics")),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/analyze-media":
                    res = llm_assistant.analyze_media_for_song(
                        OUT_DIR,
                        req.get("images") or [],
                        str(req.get("hint") or ""),
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/format-lyrics":
                    res = llm_assistant.format_lyrics_for_model(
                        OUT_DIR,
                        str(req.get("lyrics") or ""),
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/optimize-prompts":
                    res = llm_assistant.optimize_prompts(
                        OUT_DIR,
                        caption=str(req.get("caption") or ""),
                        lyrics=str(req.get("lyrics") or ""),
                        target=str(req.get("target") or "caption"),
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/rewrite-style":
                    res = llm_assistant.rewrite_style_prompt(
                        OUT_DIR,
                        caption=str(req.get("caption") or ""),
                        lyrics=str(req.get("lyrics") or ""),
                        options=req.get("options") if isinstance(req.get("options"), dict) else {},
                        sync_lyrics=bool(req.get("syncLyrics")),
                        target_model=str(req.get("targetModel") or "flash"),
                    )
                    return self._send_json(HTTPStatus.OK, res)
                if path_only == "/api/studio/llm/pronunciation-rules":
                    existing = req.get("existingKeys")
                    res = llm_assistant.suggest_pronunciation_rules(
                        OUT_DIR,
                        lyrics=str(req.get("lyrics") or ""),
                        existing_keys=existing if isinstance(existing, list) else [],
                    )
                    return self._send_json(HTTPStatus.OK, res)
            finally:
                if isinstance(unload_prof, dict) and str(unload_prof.get("provider") or "").lower() == "ollama":
                    threading.Thread(
                        target=llm_assistant.unload_ollama_model,
                        args=(unload_prof,),
                        kwargs={"timeout": 3.0},
                        daemon=True,
                    ).start()
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown LLM endpoint"})
        except ValueError as e:
            logger.warning("LLM %s bad request: %s", path_only, e)
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(e)})
        except Exception as e:
            logger.exception("LLM %s failed", path_only)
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
        raw_lyrics = req.get("lyrics") or None
        if req.get("async"):
            snap = _start_studio_task(
                "align_lyrics",
                sid,
                "正在准备歌词对齐...",
                lambda cb: {"id": sid, "lrc": _run_align_lyrics(vdir, raw_lyrics, on_progress=cb)},
            )
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            lrc = _run_align_lyrics(vdir, raw_lyrics)
            return self._send_json(HTTPStatus.OK, {"id": sid, "lrc": lrc})
        except Exception as exc:
            logger.exception("Align lyrics exception for %s", sid)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_score_check(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body"})
        abc = req.get("abc")
        if not isinstance(abc, str):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing string field: abc"})
        return self._send_json(HTTPStatus.OK, {"ok": True, "problem": score_preflight.check_score(abc)})

    def _handle_score_fix(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body"})
        abc = req.get("abc")
        code = req.get("code")
        if not isinstance(abc, str) or not isinstance(code, str):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing string fields: abc, code"})
        try:
            result = score_preflight.fix_score(abc, code)
            return self._send_json(HTTPStatus.OK, {"ok": True, **result})
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        except LookupError as exc:
            return self._send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"ok": False, "error": str(exc)})

    def _handle_score_jianpu(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body"})
        abc = str(req.get("abc") or "").strip()
        if not abc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing ABC score"})
        title = str(req.get("title") or "").strip()
        voice = str(req.get("voice") or "").strip()
        lyrics = str(req.get("lyrics") or "")
        try:
            transpose = max(-12, min(12, int(req.get("transpose") or 0)))
        except (TypeError, ValueError):
            transpose = 0
        try:
            capo = max(0, min(12, int(req.get("capo") or 0)))
        except (TypeError, ValueError):
            capo = 0
        instrument = "ukulele" if str(req.get("instrument") or "").strip().lower() == "ukulele" else "guitar"
        show_notes = bool(req.get("show_notes", True))
        show_lyrics = bool(req.get("show_lyrics", True))
        show_bars = bool(req.get("show_bars", True))
        try:
            parsed = score_converter.parse_abc(abc)
            frag = score_converter.render_jianpu_fragment(
                parsed,
                voice=voice,
                lyrics=lyrics,
                transpose=transpose,
                capo=capo,
                instrument=instrument,
                show_notes=show_notes,
                show_lyrics=show_lyrics,
                show_bars=show_bars,
                layout="songbook",
            )
            standalone_html = score_converter.abc_to_jianpu_html(
                abc,
                title=title,
                voice=frag["voice"],
                lyrics=lyrics,
                transpose=transpose,
                capo=capo,
                instrument=instrument,
            )
            return self._send_json(HTTPStatus.OK, {"ok": True, "standalone_html": standalone_html, **frag})
        except Exception as err:
            logger.exception("Render jianpu failed")
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(err)})

    def _handle_score_midi(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body"})
        abc = str(req.get("abc") or "").strip()
        if not abc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing ABC score"})
        title = str(req.get("title") or "").strip()
        try:
            midi_bytes = score_converter.abc_to_midi_bytes(abc, title=title)
        except Exception as err:
            logger.exception("Convert ABC to MIDI failed")
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(err)})
        if not midi_bytes:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "乐谱中未找到可导出的音符"})
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "audio/midi")
        self.send_header("Content-Length", str(len(midi_bytes)))
        self.end_headers()
        self.wfile.write(midi_bytes)

    def _handle_score_match_sections(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body"})
        abc = str(req.get("abc") or "")
        lyrics = str(req.get("lyrics") or "")
        if not abc.strip():
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing ABC score"})
        if not score_preflight.has_sung_lines(lyrics):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Lyrics have no sung lines"})
        provided_lrc = req.get("lrc")
        sid = str(req.get("song_id") or "").strip()

        def _compute(on_progress=None):
            if isinstance(provided_lrc, str) and provided_lrc.strip():
                lrc_text = provided_lrc
            else:
                if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
                    raise ValueError("Invalid song_id")
                vdir = OUT_DIR / "versions" / sid
                if not vdir.is_dir():
                    raise FileNotFoundError("Session directory not found")
                cached_lrc = vdir / "lyrics.lrc"
                lrc_text = ""
                if cached_lrc.is_file():
                    candidate = cached_lrc.read_text(encoding="utf-8", errors="ignore")
                    parsed = score_preflight.parse_lrc_line_starts(candidate, lyrics)
                    if any(sec is not None for _, sec in parsed):
                        lrc_text = candidate
                if not lrc_text:
                    if on_progress:
                        on_progress("align", "正在对齐原曲人声时间戳...", None, None)
                    lrc_text = _run_align_lyrics(vdir, lyrics, on_progress=on_progress)
            if on_progress:
                on_progress("match", "正在匹配歌词与乐谱段落...", None, None)
            line_starts = score_preflight.parse_lrc_line_starts(lrc_text, lyrics)
            proposal = score_preflight.match_sections(abc, lyrics, line_starts)
            return {"ok": True, "proposal": proposal}

        if req.get("async"):
            snap = _start_studio_task(
                "match_sections",
                sid or "score",
                "正在对齐歌词与乐谱段落...",
                _compute,
            )
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            return self._send_json(HTTPStatus.OK, _compute())
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        except FileNotFoundError as exc:
            return self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": str(exc)})
        except Exception as exc:
            logger.exception("Match score sections failed for %s", sid)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(exc)})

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

    def _handle_clone_metadata(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        src_id = str(req.get("src_id") or "").strip()
        dst_id = str(req.get("dst_id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", src_id) or not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", dst_id):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        src_vdir = OUT_DIR / "versions" / src_id
        dst_vdir = OUT_DIR / "versions" / dst_id
        if not src_vdir.is_dir() or not dst_vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
        src_sess_file = src_vdir / "session.json"
        dst_sess_file = dst_vdir / "session.json"
        try:
            src_sess = json.loads(src_sess_file.read_text(encoding="utf-8")) if src_sess_file.is_file() else {}
            dst_sess = json.loads(dst_sess_file.read_text(encoding="utf-8")) if dst_sess_file.is_file() else {}
            src_opts = src_sess.get("options") if isinstance(src_sess.get("options"), dict) else {}
            dst_opts = dst_sess.setdefault("options", {})
            copy_keys = (
                "caption", "plan_caption", "lyrics", "bpm", "keyscale",
                "timesignature", "language", "vocal_language", "instrumental",
                "reference_id", "reference_title", "score", "tags", "prompt",
            )
            for k in copy_keys:
                val = src_opts.get(k)
                if val not in (None, "", []):
                    dst_opts[k] = val
            dst_opts.pop("upload", None)
            dst_opts["repaired_from"] = src_id
            src_song = src_sess.get("song") if isinstance(src_sess.get("song"), dict) else {}
            dst_song = dst_sess.setdefault("song", {})
            for k in ("workspace", "playlists", "reference_id"):
                val = src_song.get(k)
                if val not in (None, "", []):
                    dst_song[k] = val
            tmp_sess = dst_vdir / f"session.{os.getpid()}.tmp"
            tmp_sess.write_text(json.dumps(dst_sess, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp_sess, dst_sess_file)
        except Exception as exc:
            logger.exception("Failed to clone session metadata %s -> %s", src_id, dst_id)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
        for fname in ("lyrics.lrc", "style-cache.json", "studio-custom-cover.flag"):
            src_f = src_vdir / fname
            if src_f.is_file():
                (dst_vdir / fname).write_bytes(src_f.read_bytes())
        if (src_vdir / "studio-custom-cover.flag").is_file():
            for cov in src_vdir.glob("cover.*"):
                if cov.is_file():
                    (dst_vdir / cov.name).write_bytes(cov.read_bytes())
        return self._send_json(HTTPStatus.OK, {"ok": True, "src_id": src_id, "dst_id": dst_id})

    def _cached_stems(self, vdir: Path) -> list[dict[str, str]]:
        # Isolated from upstream v0.3.3 `stems/` (*.opus + stems.json).
        stems_dir = vdir / "studio-stems"
        if not stems_dir.is_dir():
            return []
        stamp = _audio_stamp(vdir)
        files = [stems_dir / f"{k}.wav" for k, _ in STEM_ORDER]
        if all(p.is_file() and p.stat().st_mtime >= stamp for p in files):
            return [{"id": k, "label": label} for k, label in STEM_ORDER]
        return []

    def _resolve_acemusic_binary(self) -> Path | None:
        exe = "acemusic.exe" if os.name == "nt" else "acemusic"
        runtime_dir = Path(os.environ.get("ACEMUSIC_RUNTIME_DIR", str(UI_DIR.parent / "runtime")))
        for candidate in (runtime_dir.parent / "bin" / exe, UI_DIR.parent / "bin" / exe):
            if candidate.is_file():
                return candidate
        found = shutil.which("acemusic")
        return Path(found) if found else None

    def _is_audio_encoder_installed(self) -> bool:
        models_dir = ""
        try:
            settings = _no_proxy_json(f"{BACKEND_URL}/api/settings", timeout=3.0)
            if isinstance(settings, dict):
                models_dir = str(settings.get("models") or "").strip()
        except Exception:
            pass
        base = Path(models_dir) if models_dir else (UI_DIR.parent / "models")
        return (base / "audio-encoder" / "hissyfilter" / "hissyfilter.safetensors").is_file()

    def _handle_install_audio_encoder(self):
        client_ip = self.client_address[0] if self.client_address else ""
        if client_ip not in ("127.0.0.1", "::1"):
            return self.send_error(HTTPStatus.FORBIDDEN)
        engine_bin = self._resolve_acemusic_binary()
        if not engine_bin:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "未找到 acemusic 引擎可执行文件"})

        def _worker(on_progress):
            cmd = [str(engine_bin), "setup", "--audio-encoder"]
            try:
                settings = _no_proxy_json(f"{BACKEND_URL}/api/settings", timeout=5.0)
                models_dir = str(settings.get("models") or "").strip() if isinstance(settings, dict) else ""
                if models_dir:
                    cmd.extend(["--models", models_dir])
            except Exception:
                pass
            kwargs = {
                "stdout": subprocess.PIPE,
                "stderr": subprocess.STDOUT,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
            }
            if os.name == "nt":
                kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
            proc = subprocess.Popen(cmd, **kwargs)
            tail: list[str] = []
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = raw.strip()
                if not line:
                    continue
                tail.append(line)
                if len(tail) > 10:
                    tail.pop(0)
                on_progress("download", line[:120])
            code = proc.wait()
            if code != 0:
                detail = "\n".join(tail[-5:])
                raise RuntimeError(f"acemusic setup --audio-encoder 退出码 {code}" + (f"\n{detail}" if detail else ""))
            return {"ok": True}

        snap = _start_studio_task("addon_audio_encoder", "global", "正在准备安装音频编码器与去嘶声滤镜...", _worker)
        return self._send_json(HTTPStatus.ACCEPTED, snap)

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
        if req.get("async"):
            def _worker(cb):
                if str(UI_DIR) not in sys.path:
                    sys.path.insert(0, str(UI_DIR))
                from separate_stems import separate_stems_for_session

                stems = separate_stems_for_session(vdir, wav_cache, on_progress=cb)
                return {"id": sid, "stems": stems}

            snap = _start_studio_task("stems", sid, "正在准备音轨分离...", _worker)
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            from separate_stems import separate_stems_for_session

            stems = separate_stems_for_session(vdir, wav_cache)
            return self._send_json(HTTPStatus.OK, {"id": sid, "stems": stems})
        except Exception as exc:
            logger.exception("Extract stems failed for %s", sid)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_yue2_auto_compose(self):
        try:
            body = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        cancel_ev = threading.Event()
        snap = _start_studio_task(
            "yue2_flash_compose",
            "active",
            "第 1/2 步：正在切换到 Flash LM...",
            lambda cb: _run_yue2_flash_compose(body, cb, cancel_ev),
            cancel_event=cancel_ev,
        )
        return self._send_json(HTTPStatus.OK, snap)

    def _resolve_track_wav(self, sid: str, track: str, *, auto_stems: bool = False) -> Path | None:
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品目录不存在"})
            return None
        if track == "full":
            wav_cache, _ = self._ensure_upstream_audio(vdir, sid, "wav")
            return wav_cache
        if track not in ("vocals", "instrumental", "drums", "bass", "other"):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的轨道: {track}"})
            return None
        wav = vdir / "studio-stems" / f"{track}.wav"
        if wav.is_file() and wav.stat().st_mtime >= _audio_stamp(vdir):
            return wav
        if not auto_stems:
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "该作品尚未提取分轨，请先点击「提取分轨」"})
            return None
        wav_cache, _ = self._ensure_upstream_audio(vdir, sid, "wav")
        if not wav_cache:
            return None
        if str(UI_DIR) not in sys.path:
            sys.path.insert(0, str(UI_DIR))
        from separate_stems import separate_stems_for_session

        separate_stems_for_session(vdir, wav_cache)
        if not wav.is_file():
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"分轨提取后未找到 {track}.wav"})
            return None
        return wav

    def _handle_audio_peaks(self):
        from urllib.parse import parse_qs, urlparse

        qs = parse_qs(urlparse(self.path).query)
        sid = (qs.get("id") or [""])[0].strip()
        track = (qs.get("track") or ["full"])[0].strip()
        try:
            bins = int((qs.get("bins") or ["160"])[0])
        except ValueError:
            bins = 160
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        wav = self._resolve_track_wav(sid, track, auto_stems=False)
        if not wav:
            return
        try:
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            import audio_patch

            data = audio_patch.compute_waveform_peaks(wav, bins=bins)
            return self._send_json(HTTPStatus.OK, {"id": sid, "track": track, **data})
        except Exception as exc:
            logger.exception("Compute peaks failed for %s/%s", sid, track)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_audio_slice(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        track = str(req.get("track") or "full").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        try:
            start = float(req.get("start", 0))
            end = float(req.get("end", 0))
            fade_ms = float(req.get("fade_ms", 10))
        except (TypeError, ValueError):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "时间参数无效"})
        wav = self._resolve_track_wav(sid, track, auto_stems=False)
        if not wav:
            return
        try:
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            import audio_patch

            payload = audio_patch.slice_audio_bytes(wav, start, end, fade_ms=fade_ms)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Content-Disposition", f'attachment; filename="{sid}-{track}-{start:.2f}s-{end:.2f}s.wav"')
            self.end_headers()
            self.wfile.write(payload)
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            logger.exception("Audio slice failed for %s/%s", sid, track)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_audio_patch(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        dst_id = str(req.get("dst_id") or "").strip()
        src_id = str(req.get("src_id") or dst_id).strip()
        mode = str(req.get("mode") or "vocals").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", dst_id) or not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", src_id):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        if mode not in ("full", "vocals", "instrumental"):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的替换模式: {mode}"})
        try:
            dst_start = float(req.get("dst_start", 0))
            dst_end = float(req.get("dst_end", 0))
            src_start = float(req.get("src_start", dst_start))
            src_end_raw = req.get("src_end")
            src_end = float(src_end_raw) if src_end_raw is not None and src_end_raw != "" else None
            offset_ms = float(req.get("offset_ms", 0))
            crossfade_ms = float(req.get("crossfade_ms", 30))
            gain_db = float(req.get("gain_db", 0))
            match_loudness = bool(req.get("match_loudness", False))
        except (TypeError, ValueError):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "音频参数无效"})

        auto_stems = bool(req.get("auto_stems", True))
        if mode == "full":
            dst_wav = self._resolve_track_wav(dst_id, "full")
            if not dst_wav:
                return
            src_wav = dst_wav if src_id == dst_id else self._resolve_track_wav(src_id, "full")
            if not src_wav:
                return
            companion_wav = None
        else:
            companion_track = "instrumental" if mode == "vocals" else "vocals"
            dst_wav = self._resolve_track_wav(dst_id, mode, auto_stems=auto_stems)
            if not dst_wav:
                return
            companion_wav = self._resolve_track_wav(dst_id, companion_track, auto_stems=auto_stems)
            if not companion_wav:
                return
            src_wav = dst_wav if src_id == dst_id else self._resolve_track_wav(src_id, mode, auto_stems=auto_stems)
            if not src_wav:
                return

        try:
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            import audio_patch
            import time

            patch_id = f"p{int(time.time() * 1000)}"
            patch_dir = OUT_DIR / "versions" / dst_id / "studio-patches"
            out_wav = patch_dir / f"{patch_id}.wav"
            info = audio_patch.patch_audio_to_file(
                dst_wav,
                src_wav,
                out_wav,
                dst_start=dst_start,
                dst_end=dst_end,
                src_start=src_start,
                src_end=src_end,
                offset_ms=offset_ms,
                crossfade_ms=crossfade_ms,
                gain_db=gain_db,
                match_loudness=match_loudness,
                companion_wav=companion_wav,
            )
            # Keep at most 12 recent preview patches per song to avoid unbounded disk growth.
            old_files = sorted(patch_dir.glob("p*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
            for stale in old_files[12:]:
                stale.unlink(missing_ok=True)
            return self._send_json(
                HTTPStatus.OK,
                {
                    "patch_id": patch_id,
                    "dst_id": dst_id,
                    "src_id": src_id,
                    "mode": mode,
                    "url": f"/api/studio/audio/patch/{dst_id}/{patch_id}",
                    **info,
                },
            )
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            logger.exception("Audio patch failed for %s <- %s", dst_id, src_id)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_audio_mix_back(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        vocal_id = str(req.get("vocal_id") or "").strip()
        inst_id = str(req.get("inst_id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", vocal_id) or not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", inst_id):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        vocal_vdir = OUT_DIR / "versions" / vocal_id
        inst_vdir = OUT_DIR / "versions" / inst_id
        if not vocal_vdir.is_dir() or not inst_vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品目录不存在"})
        try:
            vocal_db = float(req.get("vocal_db", 0.0))
            inst_db = float(req.get("inst_db", 0.0))
            offset_ms = float(req.get("offset_ms", 0.0))
        except (TypeError, ValueError):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "音频参数无效"})

        vocal_stem = vocal_vdir / "studio-stems" / "vocals.wav"
        inst_stem = inst_vdir / "studio-stems" / "instrumental.wav"
        need_vocal_sep = not (vocal_stem.is_file() and vocal_stem.stat().st_mtime >= _audio_stamp(vocal_vdir))
        need_inst_sep = not (inst_stem.is_file() and inst_stem.stat().st_mtime >= _audio_stamp(inst_vdir))

        vocal_full_wav = None
        if need_vocal_sep:
            vocal_full_wav, _ = self._ensure_upstream_audio(vocal_vdir, vocal_id, "wav")
            if not vocal_full_wav:
                return
        inst_full_wav = None
        if need_inst_sep:
            inst_full_wav, _ = self._ensure_upstream_audio(inst_vdir, inst_id, "wav")
            if not inst_full_wav:
                return

        def _run_mix(cb=None):
            if str(UI_DIR) not in sys.path:
                sys.path.insert(0, str(UI_DIR))
            import audio_patch
            from separate_stems import separate_stems_for_session
            import time

            if need_vocal_sep:
                if cb:
                    cb("stems", "正在提取翻唱人声分轨...")
                separate_stems_for_session(vocal_vdir, vocal_full_wav, on_progress=cb)
            if need_inst_sep:
                if cb:
                    cb("stems", "正在提取原曲伴奏分轨...")
                separate_stems_for_session(inst_vdir, inst_full_wav, on_progress=cb)
            if not vocal_stem.is_file():
                raise ValueError("未找到翻唱歌曲的 vocals.wav 分轨")
            if not inst_stem.is_file():
                raise ValueError("未找到原曲的 instrumental.wav 分轨")
            if cb:
                cb("mix", "正在合成人声与原曲伴奏...")

            patch_id = f"m{int(time.time() * 1000)}"
            patch_dir = vocal_vdir / "studio-patches"
            out_wav = patch_dir / f"{patch_id}.wav"
            info = audio_patch.mix_vocal_with_inst_to_file(
                vocal_stem,
                inst_stem,
                out_wav,
                vocal_db=vocal_db,
                inst_db=inst_db,
                offset_ms=offset_ms,
            )
            old_files = sorted(patch_dir.glob("m*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
            for stale in old_files[12:]:
                stale.unlink(missing_ok=True)
            return {
                "patch_id": patch_id,
                "vocal_id": vocal_id,
                "inst_id": inst_id,
                "url": f"/api/studio/audio/patch/{vocal_id}/{patch_id}",
                **info,
            }

        if req.get("async"):
            snap = _start_studio_task("mix_back", vocal_id, "正在准备合回原曲伴奏...", _run_mix)
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            return self._send_json(HTTPStatus.OK, _run_mix())
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            logger.exception("Audio mix-back failed for %s + %s", vocal_id, inst_id)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _resolve_qc_or_master_wav(self, sid: str, track: str, patch_id: str = "") -> Path | None:
        if patch_id:
            if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", patch_id):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid patch id"})
                return None
            wav = OUT_DIR / "versions" / sid / "studio-patches" / f"{patch_id}.wav"
            if not wav.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "音频预览文件不存在"})
                return None
            return wav
        return self._resolve_track_wav(sid, track, auto_stems=False)

    def _handle_audio_qc(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        track = str(req.get("track") or "full").strip()
        patch_id = str(req.get("patch_id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        wav = self._resolve_qc_or_master_wav(sid, track, patch_id)
        if not wav:
            return
        try:
            import audio_patch

            report = audio_patch.analyze_audio_quality(wav)
            return self._send_json(HTTPStatus.OK, {"id": sid, "track": track, "patch_id": patch_id or None, **report})
        except Exception as exc:
            logger.exception("Audio QC failed for %s/%s", sid, track)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_audio_master(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        track = str(req.get("track") or "full").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        try:
            normalize = bool(req.get("normalize", True))
            target_lufs = float(req.get("target_lufs", -14.0))
            true_peak_db = float(req.get("true_peak_db", -1.0))
            dehiss = float(req.get("dehiss", 0.0))
            remix = bool(req.get("remix", False))
        except (TypeError, ValueError):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "母带参数无效"})
        target_wav = self._resolve_track_wav(sid, track, auto_stems=False)
        if not target_wav:
            return
        companion_wavs: list[Path] = []
        if remix and track != "full":
            stems_dir = OUT_DIR / "versions" / sid / "studio-stems"
            if track == "vocals":
                cand_names = ("instrumental",)
            elif track == "instrumental":
                cand_names = ("vocals",)
            else:
                cand_names = tuple(k for k in ("vocals", "drums", "bass", "other") if k != track)
            for name in cand_names:
                cp = stems_dir / f"{name}.wav"
                if cp.is_file():
                    companion_wavs.append(cp)
            if not companion_wavs:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "缺少用于重新混音的其余分轨，请先提取分轨"})

        def _run_master(cb=None):
            import audio_patch

            if cb:
                cb("master", "正在执行母带处理与声学质检...")
            patch_id = f"master_{int(time.time() * 1000)}"
            patch_dir = OUT_DIR / "versions" / sid / "studio-patches"
            out_wav = patch_dir / f"{patch_id}.wav"
            info = audio_patch.master_audio_to_file(
                target_wav,
                out_wav,
                companion_wavs=companion_wavs or None,
                dehiss=dehiss,
                normalize=normalize,
                target_lufs=target_lufs,
                true_peak_db=true_peak_db,
            )
            old_files = sorted(patch_dir.glob("master_*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
            for stale in old_files[12:]:
                stale.unlink(missing_ok=True)
            return {
                "patch_id": patch_id,
                "id": sid,
                "track": track,
                "url": f"/api/studio/audio/patch/{sid}/{patch_id}",
                **info,
            }

        if req.get("async"):
            snap = _start_studio_task("master", sid, "正在准备母带处理...", _run_master)
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            return self._send_json(HTTPStatus.OK, _run_master())
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            logger.exception("Audio master failed for %s/%s", sid, track)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _handle_get_plan_codes(self, sid: str):
        try:
            snap = creative_store.load_plan_codes(OUT_DIR, sid)
            if snap is None:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
            return self._send_json(HTTPStatus.OK, snap)
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

    def _handle_save_plan_codes(self, sid: str):
        try:
            body = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        try:
            snap = creative_store.save_plan_codes(OUT_DIR, sid, body)
            return self._send_json(HTTPStatus.OK, snap)
        except FileNotFoundError:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

    def _handle_rerender_session(self, sid: str):
        try:
            body = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        try:
            payload = creative_store.build_rerender_payload(OUT_DIR, sid, body)
        except FileNotFoundError:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        ok, err = _ensure_engine_awake()
        if not ok:
            return self._send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": err})
        try:
            created = _no_proxy_json(
                f"{BACKEND_URL}/api/sessions",
                method="POST",
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                timeout=30.0,
            )
            return self._send_json(HTTPStatus.OK, {"session": created, "payload_keys": sorted(payload.keys())})
        except urllib.error.HTTPError as err:
            raw = err.read()
            try:
                return self._send_json(err.code, json.loads(raw.decode("utf-8")))
            except Exception:
                return self._send_json(err.code, {"error": f"重渲染失败 (HTTP {err.code})"})
        except Exception as exc:
            return self._send_json(HTTPStatus.BAD_GATEWAY, {"error": f"连接推理服务失败：{exc}"})

    def _handle_export_evidence_pack(self, sid: str):
        body = self._read_json_body()
        if body is None:
            return
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir() or not (vdir / "session.json").is_file():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
        try:
            ev_kwargs = dict(
                author=str(body.get("author") or ""),
                lyricist=str(body.get("lyricist") or ""),
                composer=str(body.get("composer") or ""),
                include_stems=bool(body.get("include_stems")),
                include_tsa=bool(body.get("include_tsa")),
                tsa_url=str(body.get("tsa_url") or ""),
                staff_svg=str(body.get("staff_svg") or ""),
                stem_order=STEM_ORDER,
            )
            if bool(body.get("stream")):
                with tempfile.TemporaryDirectory(prefix="ace_ev_") as tmpdir:
                    result = evidence_pack.create_evidence_zip(vdir, Path(tmpdir), **ev_kwargs)
                    zip_path = Path(result["path"])
                    filename = str(result.get("filename") or "evidence-pack.zip")
                    size = zip_path.stat().st_size
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Length", str(size))
                    self.send_header(
                        "Content-Disposition",
                        f'attachment; filename="evidence-pack.zip"; filename*=UTF-8\'\'{urllib.parse.quote(filename)}',
                    )
                    self.send_header("X-Evidence-Filename", urllib.parse.quote(filename))
                    self.send_header("X-Evidence-Tsa-Status", str(result.get("tsa_status") or ""))
                    self.send_header("X-Evidence-Tsa-Error", urllib.parse.quote(str(result.get("tsa_error") or "")))
                    self.end_headers()
                    with open(zip_path, "rb") as f:
                        while chunk := f.read(1 << 20):
                            self.wfile.write(chunk)
                    return
            result = evidence_pack.create_evidence_zip(vdir, Path.home() / "Downloads", **ev_kwargs)
            return self._send_json(HTTPStatus.OK, result)
        except FileNotFoundError:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
        except Exception as err:
            logger.exception("Export evidence pack failed for %s", sid)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"导出权属证据包失败：{err}"})

    def _handle_save_session_reference(self, sid: str):
        body = self._read_json_body()
        if body is None:
            return
        ref_id = str(body.get("reference_id") or "").strip()
        if not evidence_pack.SESSION_ID_RE.fullmatch(ref_id):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的 reference_id"})
        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品不存在"})
        ref_title = str(body.get("reference_title") or "").strip()[:120]
        payload = {"reference_id": ref_id, "reference_title": ref_title}
        dest = vdir / evidence_pack.LINEAGE_SIDECAR
        tmp = vdir / f".{evidence_pack.LINEAGE_SIDECAR}.{os.getpid()}.tmp"
        try:
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, **payload})
        except Exception as err:
            tmp.unlink(missing_ok=True)
            logger.exception("Save session reference failed for %s", sid)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})

    def _handle_rvc_bridge_status(self):
        from urllib.parse import parse_qs, urlparse

        qs = parse_qs(urlparse(self.path).query)
        raw_url = (qs.get("url") or [""])[0].strip()
        try:
            base_url, token, info = _resolve_rvc_bridge_target(raw_url)
        except ValueError as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        try:
            st = _no_proxy_json(f"{base_url}/api/studio/rvc/status", timeout=3.0)
            models_res = _no_proxy_json(f"{base_url}/api/studio/rvc/models", timeout=3.0)
        except Exception as exc:
            if info and info["url"] != base_url:
                try:
                    base_url = info["url"]
                    token = info["token"]
                    st = _no_proxy_json(f"{base_url}/api/studio/rvc/status", timeout=3.0)
                    models_res = _no_proxy_json(f"{base_url}/api/studio/rvc/models", timeout=3.0)
                except Exception as retry_exc:
                    return self._send_json(
                        HTTPStatus.OK,
                        {"online": False, "url": base_url, "models": [], "error": str(retry_exc)},
                    )
            else:
                return self._send_json(
                    HTTPStatus.OK,
                    {"online": False, "url": base_url, "models": [], "error": str(exc)},
                )
        return self._send_json(
            HTTPStatus.OK,
            {
                "online": True,
                "url": base_url,
                "ready": bool(st.get("ready")),
                "has_token": bool(token),
                "job": st.get("job") or {},
                "models": models_res.get("models") or [],
            },
        )

    def _handle_rvc_bridge_convert(self):
        try:
            req = self._read_json_body()
        except Exception:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
        sid = str(req.get("id") or "").strip()
        model_id = str(req.get("model_id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid session id"})
        if not model_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", model_id):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid RVC model_id"})
        cross_gender = str(req.get("cross_gender") or "off").strip()
        if cross_gender not in ("off", "f2m", "m2f", "f2m_strong", "m2f_strong"):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"不支持的跨性别模式: {cross_gender}"})
        try:
            base_url, token, info = _resolve_rvc_bridge_target(str(req.get("url") or ""))
            if not token and info and info["url"] == base_url:
                token = info["token"]
            index_rate = max(0.0, min(1.0, float(req.get("index_rate", 0.65))))
            protect = max(0.0, min(0.5, float(req.get("protect", 0.33))))
            reverb = max(0.0, min(1.0, float(req.get("reverb", 0.15))))
        except (TypeError, ValueError) as exc:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        pitch_raw = req.get("pitch", "auto")
        pitch = "auto" if pitch_raw is None or str(pitch_raw).strip() in ("", "auto") else str(pitch_raw).strip()
        title = str(req.get("title") or sid).strip()[:120]

        vdir = OUT_DIR / "versions" / sid
        if not vdir.is_dir():
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "作品目录不存在"})
        wav_cache, _ = self._ensure_upstream_audio(vdir, sid, "wav")
        if not wav_cache:
            return

        cancel_ev = threading.Event()

        def _run_rvc(cb=None):
            if UPDATE_BRIDGE_URL:
                if cb:
                    cb("vram", "正在释放 ACE-Music 引擎显存...")
                released, reason = _release_engine_vram()
                if released and reason == "released":
                    time.sleep(0.6)
            if cb:
                cb("submit", "正在提交至 YoYo RVC...")
            payload = json.dumps(
                {
                    "local_path": str(wav_cache.resolve()),
                    "model_id": model_id,
                    "title": title,
                    "pitch": pitch,
                    "cross_gender": cross_gender,
                    "index_rate": index_rate,
                    "protect": protect,
                    "reverb": reverb,
                }
            ).encode("utf-8")
            auth_headers = {"X-YoYo-Token": token} if token else None
            try:
                start_res = _no_proxy_json(
                    f"{base_url}/api/studio/rvc/convert",
                    method="POST",
                    data=payload,
                    timeout=15.0,
                    headers=auth_headers,
                )
            except urllib.error.HTTPError as exc:
                if exc.code == 403:
                    raise RuntimeError("YoYo RVC 鉴权失败 (403)：请重启一次 YoYo RVC Studio 以同步本地会话令牌") from exc
                raise
            cover_id = str(start_res.get("cover_id") or "").strip()
            if not cover_id:
                raise RuntimeError(str(start_res.get("error") or "YoYo RVC 未返回 cover_id"))

            deadline = time.time() + 1800.0
            while True:
                if cancel_ev.is_set():
                    try:
                        _no_proxy_json(
                            f"{base_url}/api/studio/rvc/cancel",
                            method="POST",
                            data=b"{}",
                            timeout=5.0,
                            headers=auth_headers,
                        )
                    except Exception:
                        pass
                    raise RuntimeError("任务已取消")
                if time.time() > deadline:
                    raise RuntimeError("YoYo RVC 换声超时")
                time.sleep(1.0)
                st = _no_proxy_json(f"{base_url}/api/studio/rvc/status", timeout=5.0)
                job = st.get("job") or {}
                stage = str(job.get("stage") or "running")
                msg = str(job.get("message") or "YoYo RVC 换声处理中...")
                pct = job.get("percent")
                if pct is None and isinstance(job.get("progress"), (int, float)):
                    pct = round(float(job["progress"]) * 100)
                if cb:
                    if isinstance(pct, (int, float)):
                        cb(stage, msg, int(pct), 100)
                    else:
                        cb(stage, msg)
                if not job.get("active"):
                    if stage == "done":
                        break
                    if stage == "cancelled":
                        raise RuntimeError("YoYo RVC 任务已取消")
                    raise RuntimeError(str(job.get("error") or msg or "YoYo RVC 换声失败"))

            if cb:
                cb("download", "正在下载换声成品...")
            patch_id = f"rvc{int(time.time() * 1000)}"
            patch_dir = vdir / "studio-patches"
            patch_dir.mkdir(parents=True, exist_ok=True)
            out_wav = patch_dir / f"{patch_id}.wav"
            tmp_wav = out_wav.with_name(out_wav.name + ".part")
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                with opener.open(f"{base_url}/api/studio/rvc/covers/{cover_id}/audio", timeout=60.0) as resp:
                    with tmp_wav.open("wb") as fh:
                        while True:
                            chunk = resp.read(131072)
                            if not chunk:
                                break
                            fh.write(chunk)
                os.replace(tmp_wav, out_wav)
            except Exception:
                tmp_wav.unlink(missing_ok=True)
                raise
            old_files = sorted(patch_dir.glob("rvc*.wav"), key=lambda p: p.stat().st_mtime, reverse=True)
            for stale in old_files[12:]:
                stale.unlink(missing_ok=True)
            return {
                "patch_id": patch_id,
                "id": sid,
                "cover_id": cover_id,
                "model_id": model_id,
                "url": f"/api/studio/audio/patch/{sid}/{patch_id}",
            }

        if req.get("async"):
            snap = _start_studio_task("rvc_bridge", sid, "正在提交至 YoYo RVC...", _run_rvc, cancel_event=cancel_ev)
            return self._send_json(HTTPStatus.ACCEPTED, snap)
        try:
            return self._send_json(HTTPStatus.OK, _run_rvc())
        except Exception as exc:
            logger.exception("RVC bridge convert failed for %s", sid)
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
            logger.exception("Extract MXL failed")
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"MXL 解压失败: {e}"})

    @staticmethod
    def _peek_safetensors_meta(path: Path) -> dict:
        info = {}
        try:
            with open(path, "rb") as f:
                raw_len = f.read(8)
                if len(raw_len) < 8:
                    return info
                header_len = struct.unpack("<Q", raw_len)[0]
                if header_len <= 0 or header_len > 4 * 1024 * 1024:
                    return info
                header = json.loads(f.read(header_len).decode("utf-8"))
            meta = header.get("__metadata__") or {}
            if isinstance(meta, dict):
                if meta.get("rank") is not None:
                    info["rank"] = meta.get("rank")
                if meta.get("alpha") is not None or meta.get("lora_alpha") is not None:
                    info["alpha"] = meta.get("alpha", meta.get("lora_alpha"))
                if meta.get("base_model"):
                    info["base_model"] = str(meta.get("base_model"))
                if meta.get("target"):
                    info["target"] = str(meta.get("target"))
            tensor_keys = [k for k in header.keys() if k != "__metadata__"]
            info["tensors"] = len(tensor_keys)
            # Infer rank from first A matrix if metadata omitted rank.
            if "rank" not in info:
                for k in tensor_keys:
                    if k.endswith("/A") or ".lora_A" in k:
                        shape = (header.get(k) or {}).get("shape")
                        if isinstance(shape, list) and len(shape) == 2:
                            info["rank"] = shape[0]
                        break
        except Exception:
            pass
        return info

    @classmethod
    def _describe_lora_entry(cls, path: Path) -> dict | None:
        adapter_files = ("adapter_model.safetensors", "pytorch_lora_weights.safetensors")
        if path.is_file() and path.suffix == ".safetensors":
            st = path.stat()
            meta = cls._peek_safetensors_meta(path)
            return {
                "name": path.stem,
                "filename": path.name,
                "path": str(path),
                "kind": "file",
                "size_bytes": st.st_size,
                "mtime": st.st_mtime,
                **meta,
            }
        if path.is_dir():
            candidates = list(path.glob("*.safetensors"))
            standard = [p for p in candidates if p.name in adapter_files]
            picked = standard or candidates
            if len(picked) != 1:
                return None
            target = picked[0]
            st = target.stat()
            meta = cls._peek_safetensors_meta(target)
            cfg_path = path / "adapter_config.json"
            if target.name == adapter_files[0] and cfg_path.is_file():
                try:
                    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
                    if cfg.get("r") is not None:
                        meta.setdefault("rank", cfg.get("r"))
                    if cfg.get("lora_alpha") is not None:
                        meta.setdefault("alpha", cfg.get("lora_alpha"))
                    if cfg.get("base_model_name_or_path"):
                        meta.setdefault("base_model", str(cfg.get("base_model_name_or_path")))
                except Exception:
                    pass
            return {
                "name": path.name,
                "filename": target.name,
                "path": str(path),
                "kind": "dir",
                "size_bytes": st.st_size,
                "mtime": st.st_mtime,
                **meta,
            }
        return None

    def _handle_get_loras(self):
        loras_dir = MODELS_DIR / "loras"
        scan_dirs = [loras_dir]
        legacy_dir = UI_DIR.parent / "loras"
        if legacy_dir.is_dir() and os.path.normcase(str(legacy_dir)) != os.path.normcase(str(loras_dir)):
            scan_dirs.append(legacy_dir)
        seen = set()
        items = []
        for base in scan_dirs:
            if not base.is_dir():
                continue
            try:
                for entry in base.iterdir():
                    if entry.name.startswith("."):
                        continue
                    item = self._describe_lora_entry(entry)
                    if not item:
                        continue
                    norm = os.path.normcase(os.path.abspath(item["path"]))
                    if norm in seen:
                        continue
                    seen.add(norm)
                    items.append(item)
            except Exception:
                logger.exception("Scan loras failed in %s", base)
        items.sort(key=lambda x: x.get("mtime", 0), reverse=True)
        return self._send_json(HTTPStatus.OK, {"dir": str(loras_dir), "items": items})

    def _handle_import_lora(self):
        from urllib.parse import unquote

        raw_name = unquote(self.headers.get("X-Filename") or "").strip()
        safe_name = re.sub(r'[\\/:*?"<>|]+', "_", Path(raw_name).name).strip()
        if not safe_name or not safe_name.lower().endswith(".safetensors"):
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "仅支持导入 .safetensors 格式的 LoRA 文件"})
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length <= 16 or length > 2 * 1024 * 1024 * 1024:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "文件大小无效（需 16B ~ 2GB）"})

        loras_dir = MODELS_DIR / "loras"
        loras_dir.mkdir(parents=True, exist_ok=True)
        dest = loras_dir / safe_name
        tmp = loras_dir / f".{safe_name}.{os.getpid()}.part"
        try:
            remaining = length
            with open(tmp, "wb") as f:
                while remaining > 0:
                    chunk = self.rfile.read(min(1 << 20, remaining))
                    if not chunk:
                        break
                    f.write(chunk)
                    remaining -= len(chunk)
            if remaining != 0:
                tmp.unlink(missing_ok=True)
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "文件上传未完成"})
            with open(tmp, "rb") as f:
                hdr_len = struct.unpack("<Q", f.read(8))[0]
                if hdr_len <= 0 or hdr_len > 10 * 1024 * 1024:
                    raise ValueError("无效的 safetensors 头长度")
                json.loads(f.read(hdr_len).decode("utf-8"))
            os.replace(tmp, dest)
            item = self._describe_lora_entry(dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, "path": str(dest), "item": item})
        except Exception as err:
            tmp.unlink(missing_ok=True)
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"导入失败：{err}"})

    def _handle_open_url(self):
        import webbrowser
        from urllib.parse import urlparse

        data = self._read_json_body() or {}
        url = str(data.get("url") or "").strip()
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or host not in {"huggingface.co", "hf-mirror.com"}:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "仅允许打开受信任的 Hugging Face 链接"})
        try:
            webbrowser.open(url, new=2)
            return self._send_json(HTTPStatus.OK, {"ok": True})
        except Exception as err:
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"打开网页失败：{err}"})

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
            if opts.get("repaired_from"):
                item["source"] = "retake"
            elif opts.get("upload"):
                item["source"] = "upload"
            elif opts.get("score"):
                item["source"] = "cover"
            else:
                item["source"] = "generated"
            if opts.get("caption") and not item.get("caption"):
                item["caption"] = opts["caption"]
            item["seconds"] = item.get("seconds") or song.get("seconds") or opts.get("duration")
            item["bpm"] = opts.get("bpm") or item.get("bpm")
            item["keyscale"] = opts.get("keyscale") or item.get("keyscale")
            item["timesignature"] = opts.get("timesignature") or item.get("timesignature")
            item["has_lyrics"] = bool((opts.get("lyrics") or "").strip())
            if not item.get("encoded") and (song.get("encoded") or sess.get("encoded")):
                item["encoded"] = True
            if song.get("comment") and not item.get("comment"):
                item["comment"] = song["comment"]
            sc = {}
            lineage_file = OUT_DIR / "versions" / sid / evidence_pack.LINEAGE_SIDECAR
            if lineage_file.is_file():
                try:
                    loaded_sc = json.loads(lineage_file.read_text(encoding="utf-8"))
                    if isinstance(loaded_sc, dict):
                        sc = loaded_sc
                except Exception:
                    sc = {}
            ref_id = str(opts.get("reference_id") or song.get("reference_id") or sc.get("reference_id") or "").strip()
            ref_title = str(opts.get("reference_title") or sc.get("reference_title") or "").strip()
            if ref_id:
                item["reference_id"] = ref_id
            if ref_title:
                item["reference_title"] = ref_title
            model_id = str(opts.get("model") or ((sess.get("parameter_contract") or {}).get("model_revision") or {}).get("model") or "").strip()
            if not model_id and item.get("source") != "upload":
                model_id = "flash"
            if model_id:
                item["model"] = model_id
            item["locked"] = _is_song_locked(sid)
        return json.dumps(data, ensure_ascii=False).encode("utf-8")

    def _write_upstream_response(self, status, headers, stream):
        global _last_model_meta
        path_only = self.path.split("?", 1)[0]
        if self.command == "GET" and status == 200 and path_only == "/api/info":
            raw = stream.read()
            try:
                info = json.loads(raw.decode("utf-8"))
                if isinstance(info, dict):
                    readiness = info.get("readiness")
                    if readiness == "ready":
                        # Replace snapshot wholesale so outgoing model's keys (lora/precision/etc.) never bleed.
                        _last_model_meta = {k: info[k] for k in _LAST_META_KEYS if info.get(k) is not None}
                    elif readiness == "cold":
                        # Cold /api/info omits `model`, so fall back to /api/launch to avoid defaulting to flash.
                        try:
                            launch = _no_proxy_json(f"{BACKEND_URL}/api/launch", timeout=1.5)
                            lm = launch.get("model") if isinstance(launch, dict) else None
                            if isinstance(lm, str) and lm.strip() and lm.strip() != _last_model_meta.get("model"):
                                _last_model_meta = {"model": lm.strip()}
                        except Exception:
                            pass
                        for k, v in _last_model_meta.items():
                            if info.get(k) is None:
                                info[k] = v
                    _derive_info_capabilities(info, _get_backend_version())
                    raw = json.dumps(info, ensure_ascii=False).encode("utf-8")
            except Exception:
                pass
            self.send_response(status)
            for k, v in headers.items():
                if k.lower() not in HOP_BY_HOP and k.lower() != "content-length":
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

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

        score_m = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{4,64})/score", path_only)
        if self.command == "GET" and status == 200 and score_m:
            raw = stream.read()
            body = raw
            try:
                payload = json.loads(raw.decode("utf-8"))
                opts = payload.get("options") if isinstance(payload, dict) else None
                if isinstance(payload, dict) and not (payload.get("abc") or payload.get("score") or (isinstance(opts, dict) and opts.get("score"))):
                    abc = _read_session_event_abc(score_m.group(1))
                    if abc:
                        payload["abc"] = abc
                        payload.setdefault("source", "events")
                        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            except Exception:
                pass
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

    def _proxy_update_bridge(self, method: str, bridge_path: str, *, forward_body: bool = False, timeout: int = 20):
        if not UPDATE_BRIDGE_URL:
            return self._send_json(HTTPStatus.NOT_FOUND, {"error": "更新桥接未启用（请通过桌面端启动）。"})
        client_ip = self.client_address[0] if self.client_address else ""
        if client_ip not in ("127.0.0.1", "::1"):
            return self.send_error(HTTPStatus.FORBIDDEN)
        data = None
        headers = {}
        if forward_body:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 0:
                data = self.rfile.read(length)
                headers["Content-Type"] = "application/json"
        req = urllib.request.Request(f"{UPDATE_BRIDGE_URL}{bridge_path}", data=data, headers=headers, method=method)
        # Bypass any HTTP_PROXY env var for loopback bridge calls.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
        except urllib.error.HTTPError as err:
            raw = err.read()
            self.send_response(err.code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        except Exception as err:
            return self._send_json(HTTPStatus.BAD_GATEWAY, {"error": f"连接桌面端更新服务失败：{err}"})

    def do_GET(self):
        mcp_server.touch_activity()
        path_only = self.path.split("?", 1)[0]
        if path_only == "/mcp":
            self.send_response(HTTPStatus.METHOD_NOT_ALLOWED)
            self.send_header("Allow", "POST, OPTIONS")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            body = json.dumps({"error": "Use POST /mcp for stateless Streamable HTTP MCP."}).encode("utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path_only == "/api/studio/launch/status":
            return self._proxy_update_bridge("GET", "/launch/status")
        if path_only == "/api/studio/engine/status":
            return self._proxy_update_bridge("GET", "/engine/status")
        if path_only == "/api/studio/app-update/check":
            return self._proxy_update_bridge("GET", "/check")
        if path_only == "/api/studio/audiocpp/status":
            return self._proxy_update_bridge("GET", "/audiocpp/status")
        if path_only == "/api/studio/rvc-bridge/status":
            return self._handle_rvc_bridge_status()
        if path_only == "/api/studio/models/precisions":
            return self._proxy_update_bridge("GET", "/models/precisions")
        if path_only == "/api/studio/models/hub":
            qs = self.path.split("?", 1)[1] if "?" in self.path else ""
            target = f"/models/hub?{qs}" if qs else "/models/hub"
            return self._proxy_update_bridge("GET", target, timeout=30)
        if path_only == "/api/studio/models/hub/picture":
            qs = self.path.split("?", 1)[1] if "?" in self.path else ""
            target = f"/models/hub/picture?{qs}" if qs else "/models/hub/picture"
            return self._proxy_update_bridge("GET", target, timeout=30)
        if path_only == "/api/studio/models/hub/loras":
            qs = self.path.split("?", 1)[1] if "?" in self.path else ""
            target = f"/models/hub/loras?{qs}" if qs else "/models/hub/loras"
            return self._proxy_update_bridge("GET", target, timeout=30)
        if path_only == "/api/studio/models/hub/manual":
            return self._proxy_update_bridge("GET", "/models/hub/manual", timeout=15)
        if path_only == "/api/studio/models/hub/partials":
            return self._proxy_update_bridge("GET", "/models/hub/partials", timeout=15)
        if path_only == "/api/studio/models/hub/catalog":
            return self._proxy_update_bridge("GET", "/models/hub/catalog", timeout=15)
        if path_only == "/api/studio/models/hub/storage":
            return self._proxy_update_bridge("GET", "/models/hub/storage", timeout=15)
        if path_only == "/api/studio/models/hub/loras/installed":
            return self._proxy_update_bridge("GET", "/models/hub/loras/installed", timeout=15)
        if path_only == "/api/studio/addons/status":
            installed = self._is_audio_encoder_installed()
            return self._send_json(HTTPStatus.OK, {"audio_encoder": installed, "hissyfilter": installed})
        if path_only == "/api/studio/albums":
            meta = _read_albums_meta()
            ids = set(meta.keys())
            for pl in _read_local_library().get("playlists", []):
                if isinstance(pl, dict) and pl.get("id"):
                    ids.add(str(pl["id"]))
            return self._send_json(HTTPStatus.OK, {"albums": {aid: _format_album_meta_entry(aid, meta.get(aid)) for aid in ids}})
        album_cover_m = ALBUM_COVER_RE.fullmatch(path_only)
        if album_cover_m:
            cover_path = _album_cover_path(album_cover_m[1])
            if cover_path is None:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Album cover not found"})
            data = cover_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", _ALBUM_COVER_MIME.get(cover_path.suffix.lower(), "image/jpeg"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)
            return
        song_rel_m = SONG_RELEASE_RE.fullmatch(path_only)
        if song_rel_m:
            return self._send_json(HTTPStatus.OK, {"id": song_rel_m[1], "release": _read_song_release(OUT_DIR / "versions" / song_rel_m[1])})
        if path_only == "/api/studio-config":
            payload = json.dumps(
                {
                    "backend_url": BACKEND_URL,
                    "ui_port": UI_PORT,
                    "app_version": os.environ.get("ACEMUSIC_APP_VERSION", ""),
                    "update_bridge": bool(UPDATE_BRIDGE_URL),
                },
                ensure_ascii=False,
            ).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        cover_m = COVER_RE.fullmatch(self.path.split("?", 1)[0])
        if cover_m:
            sid = cover_m[1]
            vdir = OUT_DIR / "versions" / sid
            if not (vdir / "studio-custom-cover.flag").is_file():
                cover_path = _pick_default_cover(sid, vdir)
                if cover_path is not None:
                    data = cover_path.read_bytes()
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "image/webp")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "no-cache")
                    self.end_headers()
                    self.wfile.write(data)
                    return
            return self._proxy()
        audio_m = AUDIO_RE.fullmatch(self.path.split("?", 1)[0])
        if audio_m:
            return self._serve_cached_audio(audio_m[1], audio_m[2])
        stem_file_m = STEM_FILE_RE.fullmatch(self.path.split("?", 1)[0])
        if stem_file_m:
            sid, stem = stem_file_m[1], stem_file_m[2]
            wav = OUT_DIR / "versions" / sid / "studio-stems" / f"{stem}.wav"
            if not wav.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "分轨文件尚未生成"})
            return self._serve_file_with_range(wav, "audio/wav", f'attachment; filename="{sid}-{stem}.wav"')
        stem_list_m = STEM_LIST_RE.fullmatch(self.path.split("?", 1)[0])
        if stem_list_m:
            vdir = OUT_DIR / "versions" / stem_list_m[1]
            if not vdir.is_dir():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
            return self._send_json(HTTPStatus.OK, {"id": stem_list_m[1], "stems": self._cached_stems(vdir)})
        if self.path.split("?", 1)[0] == "/api/studio/audio/peaks":
            return self._handle_audio_peaks()
        patch_file_m = PATCH_FILE_RE.fullmatch(self.path.split("?", 1)[0])
        if patch_file_m:
            sid, pid = patch_file_m[1], patch_file_m[2]
            wav = OUT_DIR / "versions" / sid / "studio-patches" / f"{pid}.wav"
            if not wav.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "修复音频文件不存在或已清理"})
            return self._serve_file_with_range(wav, "audio/wav", f'attachment; filename="{sid}-repaired-{pid}.wav"')
        task_m = _STUDIO_TASK_RE.fullmatch(path_only)
        if task_m:
            task = _get_studio_task(task_m[1])
            if not task:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Task not found"})
            return self._send_json(HTTPStatus.OK, task)
        plan_m = PLAN_CODES_RE.fullmatch(path_only)
        if plan_m:
            return self._handle_get_plan_codes(plan_m[1])
        if self.path.split("?", 1)[0] == "/api/studio/llm/config":
            return self._send_json(HTTPStatus.OK, llm_assistant.get_masked_config(OUT_DIR))
        if self.path.split("?", 1)[0] == "/api/studio/loras":
            return self._handle_get_loras()
        if path_only == "/api/studio/engine/stage":
            return self._send_json(HTTPStatus.OK, _parse_engine_load_stage(OUT_DIR / "logs" / "desktop-engine.log"))
        if path_only == "/api/studio/system/metrics":
            return self._send_json(HTTPStatus.OK, _collect_system_metrics())
        if path_only == "/immersive" or path_only.startswith("/immersive/"):
            rel = path_only[len("/immersive"):].lstrip("/") or "index.html"
            root_dir = IMMERSIVE_DIR.resolve()
            target = (root_dir / rel).resolve()
            if not target.is_relative_to(root_dir):
                return self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden"})
            if target.is_dir():
                target = target / "index.html"
            if not target.is_file():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Immersive asset not found"})
            ext = target.suffix.lower()
            mime = {
                ".html": "text/html; charset=utf-8",
                ".js": "application/javascript; charset=utf-8",
                ".mjs": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8",
                ".svg": "image/svg+xml",
                ".wasm": "application/wasm",
                ".fpx": "application/octet-stream",
                ".woff2": "font/woff2",
                ".webp": "image/webp",
                ".png": "image/png",
                ".jpg": "image/jpeg",
            }.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            body = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            cache = "public, max-age=31536000, immutable" if rel.startswith("assets/") else "no-cache"
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self._should_proxy():
            return self._proxy()
        if self.path == "/" or self.path.startswith("/?"):
            self.path = "/index.html"
        return super().do_GET()

    def _handle_save_download(self):
        body = self._read_json_body()
        if body is None:
            return
        suggested = re.sub(r'[\\/:*?"<>|]+', "_", str(body.get("filename") or "")).strip() or "acemusic-audio.mp3"
        downloads_dir = Path.home() / "Downloads"
        downloads_dir.mkdir(parents=True, exist_ok=True)
        stem = Path(suggested).stem or "acemusic-audio"
        suffix = Path(suggested).suffix or ".mp3"
        dest = downloads_dir / f"{stem}{suffix}"
        idx = 1
        while dest.exists():
            dest = downloads_dir / f"{stem} ({idx}){suffix}"
            idx += 1
        tmp = downloads_dir / f".{dest.name}.{os.getpid()}.part"

        content_b64 = body.get("content_b64")
        if content_b64 is not None:
            import base64
            try:
                raw_bytes = base64.b64decode(str(content_b64), validate=True)
            except Exception:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的导出内容"})
            try:
                with open(tmp, "wb") as f:
                    f.write(raw_bytes)
                os.replace(tmp, dest)
                return self._send_json(HTTPStatus.OK, {"ok": True, "filename": dest.name, "path": str(dest)})
            except Exception as err:
                tmp.unlink(missing_ok=True)
                return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"保存失败：{err}"})

        raw_url = str(body.get("url") or "").strip()
        if raw_url.startswith("http://") or raw_url.startswith("https://"):
            from urllib.parse import urlparse
            parsed = urlparse(raw_url)
            raw_url = parsed.path + (f"?{parsed.query}" if parsed.query else "")
        if not raw_url.startswith("/api/") or ".." in raw_url or "\\" in raw_url:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "无效的下载地址"})
        req = urllib.request.Request(f"http://127.0.0.1:{UI_PORT}{raw_url}")
        try:
            with urllib.request.urlopen(req, timeout=1800) as resp:
                with open(tmp, "wb") as f:
                    while chunk := resp.read(1 << 20):
                        f.write(chunk)
                os.replace(tmp, dest)
            return self._send_json(HTTPStatus.OK, {"ok": True, "filename": dest.name, "path": str(dest)})
        except urllib.error.HTTPError as err:
            tmp.unlink(missing_ok=True)
            return self._send_json(err.code, {"error": f"音频导出失败 ({err.code})"})
        except Exception as err:
            tmp.unlink(missing_ok=True)
            return self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"保存失败：{err}"})

    def do_POST(self):
        mcp_server.touch_activity()
        path_only = self.path.split("?", 1)[0]
        if path_only == "/mcp":
            return mcp_server.handle_mcp_http(self, f"http://127.0.0.1:{UI_PORT}")
        if path_only == "/api/studio/navigate/launcher":
            return self._proxy_update_bridge("POST", "/navigate/launcher")
        if path_only == "/api/studio/engine/wake":
            with _engine_wake_lock:
                return self._proxy_update_bridge("POST", "/engine/wake", timeout=1260)
        if path_only == "/api/studio/engine/sleep":
            return self._proxy_update_bridge("POST", "/engine/sleep", timeout=30)
        if path_only == "/api/studio/app-update/install":
            return self._proxy_update_bridge("POST", "/install")
        if path_only == "/api/studio/app-update/open-release":
            return self._proxy_update_bridge("POST", "/open-release")
        if path_only == "/api/studio/audiocpp/install":
            return self._proxy_update_bridge("POST", "/audiocpp/install", forward_body=True)
        if path_only == "/api/studio/audiocpp/cancel":
            return self._proxy_update_bridge("POST", "/audiocpp/cancel")
        if path_only == "/api/studio/models/hub/install":
            return self._proxy_update_bridge("POST", "/models/hub/install", forward_body=True, timeout=30)
        if path_only == "/api/studio/models/hub/cancel":
            return self._proxy_update_bridge("POST", "/models/hub/cancel")
        if path_only == "/api/studio/models/hub/delete":
            return self._proxy_update_bridge("POST", "/models/hub/delete", forward_body=True, timeout=30)
        if path_only == "/api/studio/models/hub/source":
            return self._proxy_update_bridge("POST", "/models/hub/source", forward_body=True, timeout=15)
        if path_only == "/api/studio/models/hub/partials/discard":
            return self._proxy_update_bridge("POST", "/models/hub/partials/discard", forward_body=True, timeout=15)
        if path_only == "/api/studio/models/hub/adopt":
            return self._proxy_update_bridge("POST", "/models/hub/adopt", forward_body=True, timeout=300)
        if path_only == "/api/studio/models/hub/catalog/refresh":
            return self._proxy_update_bridge("POST", "/models/hub/catalog/refresh", timeout=60)
        if path_only == "/api/studio/models/hub/catalog/apply":
            return self._proxy_update_bridge("POST", "/models/hub/catalog/apply", forward_body=True, timeout=30)
        if path_only == "/api/studio/models/hub/catalog/skip":
            return self._proxy_update_bridge("POST", "/models/hub/catalog/skip", forward_body=True, timeout=15)
        if path_only == "/api/studio/models/hub/catalog/reset":
            return self._proxy_update_bridge("POST", "/models/hub/catalog/reset", timeout=15)
        if path_only == "/api/studio/models/hub/switch":
            global _last_model_meta, _switch_log_offset
            if not UPDATE_BRIDGE_URL:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "切换桥接未启用（请通过桌面端启动）。"})
            length = int(self.headers.get("Content-Length") or 0)
            body_bytes = self.rfile.read(length) if length > 0 else b"{}"
            req = urllib.request.Request(
                f"{UPDATE_BRIDGE_URL}/models/hub/switch",
                data=body_bytes,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                with opener.open(req, timeout=60) as resp:
                    raw = resp.read()
                    data = json.loads(raw.decode("utf-8")) if raw else {}
                    if isinstance(data, dict) and data.get("ok"):
                        _last_model_meta = {"model": data.get("active_model")} if data.get("active_model") else {}
                        if isinstance(data.get("log_offset"), int):
                            _switch_log_offset = data["log_offset"]
                    return self._send_json(resp.status, data)
            except urllib.error.HTTPError as err:
                raw = err.read()
                try:
                    return self._send_json(err.code, json.loads(raw.decode("utf-8")))
                except Exception:
                    return self._send_json(err.code, {"error": "模型切换失败"})
            except Exception as err:
                return self._send_json(HTTPStatus.BAD_GATEWAY, {"error": f"连接桌面端切换服务失败：{err}"})
        if path_only == "/api/studio/shutdown":
            # Only allow loopback callers to stop the local UI server.
            client_ip = self.client_address[0] if self.client_address else ""
            if client_ip not in ("127.0.0.1", "::1"):
                return self.send_error(HTTPStatus.FORBIDDEN)
            self._send_json(HTTPStatus.OK, {"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if path_only.startswith("/api/studio/llm/"):
            return self._handle_llm_post(path_only)
        if path_only in ("/api/immersive/ai-theme", "/api/immersive/ai-theme/test", "/api/immersive/ai-theme/models"):
            try:
                body = self._read_json_body()
            except Exception:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            try:
                resolved = self._resolve_immersive_llm_body(body)
                if path_only == "/api/immersive/ai-theme":
                    return self._send_json(HTTPStatus.OK, ai_theme.generate_ai_theme(resolved))
                if path_only == "/api/immersive/ai-theme/test":
                    return self._send_json(HTTPStatus.OK, ai_theme.test_ai_connection(resolved))
                return self._send_json(HTTPStatus.OK, ai_theme.list_ai_models(resolved))
            except ValueError as err:
                payload = {"ok": False, "error": str(err)}
                if path_only.endswith("/models"):
                    payload["models"] = []
                return self._send_json(HTTPStatus.BAD_REQUEST, payload)
            except Exception as err:
                payload = {"ok": False, "error": str(err)}
                if path_only.endswith("/models"):
                    payload["models"] = []
                return self._send_json(HTTPStatus.BAD_GATEWAY, payload)
        if path_only == "/api/studio/align-lyrics":
            return self._handle_align_lyrics()
        if path_only == "/api/studio/score/check":
            return self._handle_score_check()
        if path_only == "/api/studio/score/fix":
            return self._handle_score_fix()
        if path_only == "/api/studio/score/jianpu":
            return self._handle_score_jianpu()
        if path_only == "/api/studio/score/midi":
            return self._handle_score_midi()
        if path_only == "/api/studio/score/match-sections":
            return self._handle_score_match_sections()
        if path_only == "/api/studio/save-lyrics":
            return self._handle_save_lyrics()
        if path_only == "/api/studio/clone-metadata":
            return self._handle_clone_metadata()
        if path_only == "/api/studio/stems":
            return self._handle_extract_stems()
        if path_only == "/api/studio/addons/audio-encoder":
            return self._handle_install_audio_encoder()
        if path_only == "/api/studio/extract-mxl":
            return self._handle_extract_mxl()
        if path_only == "/api/studio/audio/slice":
            return self._handle_audio_slice()
        if path_only == "/api/studio/audio/patch":
            return self._handle_audio_patch()
        if path_only == "/api/studio/audio/mix-back":
            return self._handle_audio_mix_back()
        if path_only == "/api/studio/audio/qc":
            return self._handle_audio_qc()
        if path_only == "/api/studio/audio/master":
            return self._handle_audio_master()
        plan_m = PLAN_CODES_RE.fullmatch(path_only)
        if plan_m:
            return self._handle_save_plan_codes(plan_m[1])
        rerender_m = RERENDER_RE.fullmatch(path_only)
        if rerender_m:
            return self._handle_rerender_session(rerender_m[1])
        ev_m = EVIDENCE_PACK_RE.fullmatch(path_only)
        if ev_m:
            return self._handle_export_evidence_pack(ev_m[1])
        lin_m = LINEAGE_RE.fullmatch(path_only)
        if lin_m:
            return self._handle_save_session_reference(lin_m[1])
        album_cover_m = ALBUM_COVER_RE.fullmatch(path_only)
        if album_cover_m:
            aid = album_cover_m[1]
            ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            ext = _ALBUM_COVER_TYPES.get(ctype)
            if not ext:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Only JPG, PNG, or WebP images are supported"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > 10 * 1024 * 1024:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Image size must be between 1 byte and 10 MB"})
            raw_img = self.rfile.read(length)
            covers_dir = OUT_DIR / "versions" / "studio-album-covers"
            covers_dir.mkdir(parents=True, exist_ok=True)
            dst = covers_dir / f"{aid}{ext}"
            tmp = covers_dir / f".{aid}.{os.getpid()}.tmp"
            tmp.write_bytes(raw_img)
            for old_ext in (".jpg", ".jpeg", ".png", ".webp"):
                old_p = covers_dir / f"{aid}{old_ext}"
                if old_p != dst and old_p.is_file():
                    old_p.unlink(missing_ok=True)
            os.replace(tmp, dst)
            return self._send_json(HTTPStatus.OK, {"ok": True, "cover_url": f"/api/studio/albums/{aid}/cover"})
        album_meta_m = ALBUM_META_RE.fullmatch(path_only)
        if album_meta_m:
            aid = album_meta_m[1]
            try:
                req = self._read_json_body()
            except Exception:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            if not isinstance(req, dict):
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            with _ALBUMS_META_LOCK:
                all_meta = _read_albums_meta()
                cur = all_meta.get(aid) if isinstance(all_meta.get(aid), dict) else {}
                cur["description"] = str(req.get("description") or "").strip()[:4000]
                cur["artist"] = str(req.get("artist") or "").strip()[:200]
                cur["genre"] = str(req.get("genre") or "").strip()[:200]
                cur["release_date"] = str(req.get("release_date") or "").strip()[:32]
                all_meta[aid] = cur
                _write_albums_meta(all_meta)
            return self._send_json(HTTPStatus.OK, {"ok": True, "album": _format_album_meta_entry(aid, cur)})
        song_rel_m = SONG_RELEASE_RE.fullmatch(path_only)
        if song_rel_m:
            sid = song_rel_m[1]
            vdir = OUT_DIR / "versions" / sid
            if not vdir.is_dir():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
            try:
                req = self._read_json_body()
            except Exception:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            if not isinstance(req, dict):
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            saved = {
                "artist": str(req.get("artist") or "").strip()[:200],
                "lyricist": str(req.get("lyricist") or "").strip()[:200],
                "composer": str(req.get("composer") or "").strip()[:200],
                "arranger": str(req.get("arranger") or "").strip()[:200],
                "genre": str(req.get("genre") or "").strip()[:200],
                "language": str(req.get("language") or "").strip()[:100],
                "release_date": str(req.get("release_date") or "").strip()[:32],
                "description": str(req.get("description") or "").strip()[:4000],
                "lyrics": str(req.get("lyrics") or "")[:30000],
            }
            _atomic_write_json(vdir / "studio-release.json", saved)
            return self._send_json(HTTPStatus.OK, {"ok": True, "release": saved})
        if path_only == "/api/studio/rvc-bridge/convert":
            return self._handle_rvc_bridge_convert()
        if path_only == "/api/studio/save-download":
            return self._handle_save_download()
        if path_only == "/api/studio/open-url":
            return self._handle_open_url()
        if path_only == "/api/studio/loras/import":
            return self._handle_import_lora()
        if path_only == "/api/studio/yue2/auto-compose":
            return self._handle_yue2_auto_compose()
        task_cancel_m = _STUDIO_TASK_CANCEL_RE.match(path_only)
        if task_cancel_m:
            ok = _cancel_studio_task(task_cancel_m.group(1))
            return self._send_json(HTTPStatus.OK, {"ok": ok})
        cover_m = COVER_RE.fullmatch(path_only)
        if cover_m:
            status = self._proxy()
            if status and 200 <= status < 300:
                _mark_custom_cover(cover_m[1])
            return
        if _GPU_WAKE_RE.fullmatch(path_only):
            ok, err = _ensure_engine_awake()
            if not ok:
                return self._send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": err})
        song_lock_m = SONG_LOCK_RE.fullmatch(path_only)
        if song_lock_m:
            sid = song_lock_m[1]
            vdir = OUT_DIR / "versions" / sid
            if not vdir.is_dir():
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "Session directory not found"})
            try:
                req = self._read_json_body()
            except Exception:
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            if not isinstance(req, dict) or not isinstance(req.get("locked"), bool):
                return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "locked boolean is required"})
            _set_song_locked(sid, req["locked"])
            return self._send_json(HTTPStatus.OK, {"ok": True, "id": sid, "locked": req["locked"]})
        if path_only == "/api/library":
            length = int(self.headers.get("Content-Length") or 0)
            raw_body = self.rfile.read(length) if length > 0 else b""
            if raw_body:
                try:
                    req = json.loads(raw_body.decode("utf-8"))
                except Exception:
                    req = None
                if isinstance(req, dict) and req.get("action") == "delete_song" and _is_song_locked(req.get("id")):
                    return self._send_json(HTTPStatus.CONFLICT, {"error": "作品已锁定，请先解锁后再删除"})
            return self._proxy(body=raw_body) if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_PUT(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_PATCH(self):
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_DELETE(self):
        path_only = self.path.split("?", 1)[0]
        del_m = re.fullmatch(r"/api/sessions/([A-Za-z0-9_-]{4,64})", path_only)
        if del_m and _is_song_locked(del_m.group(1)):
            return self._send_json(HTTPStatus.CONFLICT, {"error": "作品已锁定，请先解锁后再删除"})
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NOT_FOUND)

    def do_OPTIONS(self):
        if self.path.split("?", 1)[0] == "/mcp":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Allow", "POST, OPTIONS")
            self.end_headers()
            return
        return self._proxy() if self._should_proxy() else self.send_error(HTTPStatus.NO_CONTENT)


def _has_active_studio_work() -> bool:
    with _STUDIO_TASKS_LOCK:
        return any(t.get("status") == "running" for t in _STUDIO_TASKS.values())


def main(argv=None):
    import argparse

    parser = argparse.ArgumentParser(description="ACE Music Studio local UI & MCP server")
    parser.add_argument("--headless", action="store_true", help="Run without desktop window; enables idle shutdown by default.")
    parser.add_argument(
        "--idle-shutdown",
        type=float,
        default=None,
        help="Seconds of inactivity before shutting down (env: ACEMUSIC_IDLE_SHUTDOWN_S; default 600 in --headless).",
    )
    args, _ = parser.parse_known_args(argv)
    env_idle = os.environ.get("ACEMUSIC_IDLE_SHUTDOWN_S", "").strip()
    if args.idle_shutdown is not None:
        idle_sec = float(args.idle_shutdown)
    elif env_idle:
        idle_sec = float(env_idle)
    else:
        idle_sec = 600.0 if args.headless else 0.0

    # Self-check: ensure index.html exists before binding.
    assert (UI_DIR / "index.html").is_file(), f"Missing {UI_DIR / 'index.html'}"
    server = ThreadingHTTPServer((UI_HOST, UI_PORT), StudioHandler)
    mcp_server.start_idle_watchdog(server, idle_sec, _has_active_studio_work)
    mode_tag = " [headless]" if args.headless else ""
    idle_tag = f" idle_shutdown={int(idle_sec)}s" if idle_sec > 0 else ""
    logger.info("Ace-Music-Studio UI%s starting on http://%s:%s (MCP /mcp)%s -> %s", mode_tag, UI_HOST, UI_PORT, idle_tag, BACKEND_URL)
    print(f"Ace-Music-Studio UI{mode_tag} running at http://{UI_HOST}:{UI_PORT} (MCP: http://{UI_HOST}:{UI_PORT}/mcp){idle_tag} -> {BACKEND_URL}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        logger.info("Ace-Music-Studio UI stopped")
        server.server_close()


if __name__ == "__main__":
    sys.exit(main())
