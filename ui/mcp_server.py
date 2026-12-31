"""Lightweight stateless Streamable HTTP MCP server mounted at `/mcp` inside ui/server.py.

Every tool delegates to the studio's own `/api/*` HTTP endpoints on loopback so agents
execute the exact same validation, engine wake-up, task tracking, and offline fallbacks
as the web UI.
"""

from __future__ import annotations

from http import HTTPStatus
import json
import os
import re
import threading
import time
from typing import Any, Callable
import urllib.error
import urllib.parse
import urllib.request

from creative_store import apply_duration_mode

SERVER_NAME = "ace-music-studio"
SUPPORTED_PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")
SKILL_URI = "studio://skill"
RESULT_CHAR_LIMIT = 60_000
MAX_MCP_BODY_BYTES = 2 * 1024 * 1024
AGENT_HEADER = "X-Studio-Agent"
_LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")

_activity_lock = threading.Lock()
_last_activity = time.monotonic()

SKILL_TEXT = """# ACE Music Studio — MCP Skill

Drive the local ACE Music Studio server over Streamable HTTP (`/mcp`).

## Quick Workflow
1. Call `studio_status` to check engine readiness, active model, and system metrics.
2. Call `studio_models` to inspect installed models and LoRA adapters.
3. Generate with `studio_generate`:
   - `duration_mode`: `"auto"` (model chooses), `"about"` (target `duration` seconds), or `"at_most"` (cap `max_duration` seconds).
   - Provide `caption`, `lyrics`, and optional `plan_caption`, `score` (ABC), `bpm`, `keyscale`, `seed`, `steps`, `hissyfilter`.
4. Poll `studio_get_progress` with the returned session `id` (or `task_id` for async audio tasks) until status is `complete`, `done`, `failed`, or `error`.
5. Call `studio_get_outputs` to list audio download URLs, cover URL, cached stems, and saved Plan/Codes status.
6. Re-render an existing session with `studio_rerender_session` (reuses saved Plan/ABC/Codes and options; override `seed`, `steps`, `duration_mode`, etc.).
7. Post-process & inspect audio:
   - `studio_extract_stems` splits vocals/instrumental/drums/bass/other.
   - `studio_audio_qc` measures LUFS, true peak, clipping, dynamic range (crest / PLR / LRA), stereo correlation, and artifacts (metallic, word cuts, hiss).
   - `studio_audio_master` applies optional de-hiss, loudness normalization, true-peak limiting, and single-stem remixing.
   - `studio_audio_mix_back` mixes a cover vocal stem onto another song's instrumental stem.

## Headless Mode
Start without opening a browser window:
```bash
python ui/server.py --headless --idle-shutdown 600
```
Environment override: `ACEMUSIC_IDLE_SHUTDOWN_S` (seconds; `0` disables idle exit).
The server shuts itself down cleanly after the idle window when no tasks or MCP calls are active.
"""


def touch_activity() -> None:
    global _last_activity
    with _activity_lock:
        _last_activity = time.monotonic()


def idle_seconds() -> float:
    with _activity_lock:
        return max(0.0, time.monotonic() - _last_activity)


def start_idle_watchdog(server: Any, timeout_sec: float, is_busy: Callable[[], bool]) -> threading.Thread | None:
    """Exit `server` cleanly after `timeout_sec` with no MCP/HTTP activity and no running jobs."""
    if timeout_sec <= 0:
        return None
    touch_activity()
    poll_interval = max(0.5, min(10.0, timeout_sec / 4.0))

    def _watch() -> None:
        while True:
            time.sleep(poll_interval)
            if is_busy():
                touch_activity()
                continue
            if idle_seconds() >= timeout_sec:
                print(f"[mcp] Idle for {timeout_sec:.0f}s with no active tasks; shutting down.", flush=True)
                server.shutdown()
                return

    thread = threading.Thread(target=_watch, name="mcp-idle-watchdog", daemon=True)
    thread.start()
    return thread


def _is_local_origin(origin: str | None) -> bool:
    if not origin:
        return True
    try:
        parsed = urllib.parse.urlparse(origin)
    except ValueError:
        return False
    host = (parsed.hostname or "").lower()
    return host in _LOOPBACK_HOSTS


def _api_request(base_url: str, method: str, path: str, body: dict[str, Any] | None = None, timeout: float = 120.0) -> tuple[int, Any]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {AGENT_HEADER: "1"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base_url.rstrip('/')}{path}", data=data, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read()
            text = raw.decode("utf-8", errors="replace") if raw else ""
            try:
                return resp.status, json.loads(text) if text else {}
            except ValueError:
                return resp.status, {"text": text}
    except urllib.error.HTTPError as err:
        raw = err.read()
        text = raw.decode("utf-8", errors="replace") if raw else ""
        try:
            return err.code, json.loads(text) if text else {"error": f"HTTP {err.code}"}
        except ValueError:
            return err.code, {"error": text or f"HTTP {err.code}"}
    except Exception as exc:
        return 502, {"error": str(exc)}


def _valid_id(val: Any) -> str:
    sid = str(val or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,64}", sid):
        raise ValueError("Invalid session id")
    return sid


def _compact_session(detail: dict[str, Any], *, include_score: bool = False, include_plan: bool = False) -> dict[str, Any]:
    opts = detail.get("options") if isinstance(detail.get("options"), dict) else {}
    song = detail.get("song") if isinstance(detail.get("song"), dict) else {}
    out: dict[str, Any] = {
        "id": detail.get("id") or song.get("id"),
        "status": detail.get("status"),
        "title": song.get("title"),
        "seconds": song.get("seconds"),
        "workspace": song.get("workspace"),
        "caption": opts.get("caption"),
        "lyrics": opts.get("lyrics"),
        "bpm": opts.get("bpm"),
        "keyscale": opts.get("keyscale"),
        "timesignature": opts.get("timesignature"),
        "language": opts.get("language"),
        "duration": opts.get("duration"),
        "max_duration": opts.get("max_duration"),
        "seed": opts.get("seed"),
        "steps": opts.get("steps"),
        "sampler": opts.get("sampler"),
        "cfg_scale": opts.get("cfg_scale"),
        "has_score": bool(opts.get("score")),
        "has_plan_caption": bool(opts.get("plan_caption")),
    }
    if include_score and opts.get("score"):
        out["score"] = opts["score"]
    if include_plan and opts.get("plan_caption"):
        out["plan_caption"] = opts["plan_caption"]
    return out


def _tool_status(base_url: str, _args: dict[str, Any]) -> tuple[bool, Any]:
    s_info, info = _api_request(base_url, "GET", "/api/info", timeout=10.0)
    _, launch = _api_request(base_url, "GET", "/api/launch", timeout=10.0)
    _, metrics = _api_request(base_url, "GET", "/api/studio/system/metrics", timeout=10.0)
    _, cfg = _api_request(base_url, "GET", "/api/studio-config", timeout=10.0)
    return False, {
        "engine_reachable": 200 <= s_info < 300,
        "info": info if 200 <= s_info < 300 else {"error": info.get("error") if isinstance(info, dict) else str(info)},
        "launch": launch if isinstance(launch, dict) else {},
        "config": cfg if isinstance(cfg, dict) else {},
        "metrics": metrics if isinstance(metrics, dict) else {},
    }


def _tool_models(base_url: str, _args: dict[str, Any]) -> tuple[bool, Any]:
    _, installed = _api_request(base_url, "GET", "/api/models/installed", timeout=10.0)
    _, loras = _api_request(base_url, "GET", "/api/studio/loras", timeout=10.0)
    return False, {"installed": installed, "loras": loras}


def _tool_list_sessions(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    status, data = _api_request(base_url, "GET", "/api/sessions", timeout=15.0)
    if status >= 400:
        return True, data
    sessions = data.get("sessions") if isinstance(data, dict) else []
    ws = str(args.get("workspace") or "").strip()
    q = str(args.get("search") or "").strip().lower()
    limit = max(1, min(100, int(args.get("limit") or 25)))
    filtered = []
    for item in sessions if isinstance(sessions, list) else []:
        if not isinstance(item, dict):
            continue
        if ws and str(item.get("workspace") or "default") != ws:
            continue
        if q and q not in f"{item.get('title', '')} {item.get('caption', '')} {item.get('comment', '')}".lower():
            continue
        filtered.append({
            "id": item.get("id"),
            "title": item.get("title"),
            "status": item.get("status"),
            "source": item.get("source"),
            "seconds": item.get("seconds"),
            "bpm": item.get("bpm"),
            "keyscale": item.get("keyscale"),
            "workspace": item.get("workspace"),
            "rating": item.get("rating"),
            "updated": item.get("updated"),
        })
        if len(filtered) >= limit:
            break
    return False, {"count": len(filtered), "total": len(sessions) if isinstance(sessions, list) else 0, "sessions": filtered}


def _tool_get_session(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    status, data = _api_request(base_url, "GET", f"/api/sessions/{sid}", timeout=15.0)
    if status >= 400:
        return True, data
    if not isinstance(data, dict):
        return False, data
    return False, _compact_session(
        data,
        include_score=bool(args.get("include_score", False)),
        include_plan=bool(args.get("include_plan", False)),
    )


def _tool_generate(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    payload: dict[str, Any] = {
        "caption": str(args.get("caption") or "").strip(),
        "lyrics": str(args.get("lyrics") or ""),
        "abc": bool(args.get("abc", True)),
        "music": bool(args.get("music", True)),
        "workspace": str(args.get("workspace") or "default"),
        "batch": max(1, min(8, int(args.get("batch") or 1))),
    }
    for key in (
        "language", "bpm", "keyscale", "timesignature", "seed", "steps",
        "cfg_scale", "sampler", "redo", "score_batch", "plan_caption",
        "plan_caption_prompt", "score", "streaming", "hissyfilter", "yue2_cot",
    ):
        if key in args and args[key] not in (None, ""):
            payload[key] = args[key]
    payload = apply_duration_mode(payload, args.get("duration_mode"), args.get("duration"), args.get("max_duration"))
    status, data = _api_request(base_url, "POST", "/api/sessions", payload, timeout=120.0)
    return status >= 400, data


def _tool_get_progress(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    task_id = str(args.get("task_id") or "").strip()
    if task_id:
        if not re.fullmatch(r"[a-f0-9]{8,32}", task_id):
            raise ValueError("Invalid task_id")
        status, data = _api_request(base_url, "GET", f"/api/studio/tasks/{task_id}", timeout=10.0)
        return status >= 400, data
    sid = _valid_id(args.get("id"))
    since = max(0, int(args.get("since") or 0))
    status, data = _api_request(base_url, "GET", f"/api/sessions/{sid}/events?since={since}&progress=1", timeout=15.0)
    if status >= 400:
        return True, data
    if isinstance(data, dict) and isinstance(data.get("events"), list) and len(data["events"]) > 30:
        data = {**data, "events": data["events"][-30:], "events_truncated": True}
    return False, data


def _tool_control_session(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    action = str(args.get("action") or "").strip().lower()
    if action not in ("pause", "resume", "stop"):
        raise ValueError("action must be one of: pause, resume, stop")
    status, data = _api_request(base_url, "POST", f"/api/sessions/{sid}/{action}", {}, timeout=30.0)
    return status >= 400, data


def _tool_get_outputs(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    status, detail = _api_request(base_url, "GET", f"/api/sessions/{sid}", timeout=15.0)
    if status >= 400:
        return True, detail
    _, stems = _api_request(base_url, "GET", f"/api/studio/stems/{sid}", timeout=10.0)
    _, plan_codes = _api_request(base_url, "GET", f"/api/studio/sessions/{sid}/plan-codes", timeout=10.0)
    pc = plan_codes if isinstance(plan_codes, dict) else {}
    return False, {
        "id": sid,
        "status": detail.get("status") if isinstance(detail, dict) else None,
        "audio": {fmt: f"{base_url}/api/sessions/{sid}/{fmt}" for fmt in ("wav", "mp3", "flac", "ogg", "m4a", "opus")},
        "cover": f"{base_url}/api/sessions/{sid}/cover",
        "score_endpoint": f"{base_url}/api/sessions/{sid}/score",
        "stems": stems.get("stems") if isinstance(stems, dict) else [],
        "plan_codes": {
            "saved": bool(pc.get("saved")),
            "duration_mode": pc.get("duration_mode"),
            "has_plan_caption": bool(pc.get("plan_caption")),
            "has_score": bool(pc.get("score")),
            "has_music_codes": bool(pc.get("music_codes")),
            "has_checkpoint_npz": bool(pc.get("has_checkpoint_npz")),
        },
    }


def _tool_rerender_session(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    overrides = {k: v for k, v in args.items() if k != "id"}
    status, data = _api_request(base_url, "POST", f"/api/studio/sessions/{sid}/rerender", overrides, timeout=120.0)
    return status >= 400, data


def _tool_extract_stems(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    body = {"id": sid, "async": bool(args.get("async", False)), "force": bool(args.get("force", False))}
    status, data = _api_request(base_url, "POST", "/api/studio/stems", body, timeout=300.0)
    return status >= 400, data


def _tool_audio_qc(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    body: dict[str, Any] = {"id": sid, "track": str(args.get("track") or "full")}
    if args.get("patch_id"):
        body["patch_id"] = str(args["patch_id"])
    status, data = _api_request(base_url, "POST", "/api/studio/audio/qc", body, timeout=120.0)
    return status >= 400, data


def _tool_audio_master(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    sid = _valid_id(args.get("id"))
    body: dict[str, Any] = {
        "id": sid,
        "track": str(args.get("track") or "full"),
        "normalize": bool(args.get("normalize", True)),
        "target_lufs": float(args.get("target_lufs", -14.0)),
        "true_peak_db": float(args.get("true_peak_db", -1.0)),
        "dehiss": float(args.get("dehiss", 0.0)),
        "remix": bool(args.get("remix", False)),
        "async": bool(args.get("async", False)),
    }
    status, data = _api_request(base_url, "POST", "/api/studio/audio/master", body, timeout=300.0)
    return status >= 400, data


def _tool_audio_mix_back(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    body = {
        "vocal_id": _valid_id(args.get("vocal_id")),
        "inst_id": _valid_id(args.get("inst_id")),
        "vocal_db": float(args.get("vocal_db", 0.0)),
        "inst_db": float(args.get("inst_db", 0.0)),
        "offset_ms": float(args.get("offset_ms", 0.0)),
        "async": bool(args.get("async", False)),
    }
    status, data = _api_request(base_url, "POST", "/api/studio/audio/mix-back", body, timeout=300.0)
    return status >= 400, data


def _tool_delete_session(base_url: str, args: dict[str, Any]) -> tuple[bool, Any]:
    if not args.get("confirm"):
        return True, {"error": "Refused: pass confirm=true to delete a session."}
    sid = _valid_id(args.get("id"))
    status, data = _api_request(base_url, "DELETE", f"/api/sessions/{sid}", timeout=30.0)
    return status >= 400, data


TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "studio_status",
        "description": "Get engine reachability, active model info, studio config, and CPU/RAM/GPU metrics.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "handler": _tool_status,
    },
    {
        "name": "studio_models",
        "description": "List installed generation models and local LoRA adapters.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "handler": _tool_models,
    },
    {
        "name": "studio_list_sessions",
        "description": "List songs/sessions in the studio library with optional workspace/search filter.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace": {"type": "string"},
                "search": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 25},
            },
        },
        "handler": _tool_list_sessions,
    },
    {
        "name": "studio_get_session",
        "description": "Get details for a single session (compact by default; toggle score/plan inclusion).",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "include_score": {"type": "boolean", "default": False},
                "include_plan": {"type": "boolean", "default": False},
            },
        },
        "handler": _tool_get_session,
    },
    {
        "name": "studio_generate",
        "description": "Start a new song generation job with 3-tier duration_mode (auto / about / at_most).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "caption": {"type": "string"},
                "lyrics": {"type": "string"},
                "duration_mode": {"type": "string", "enum": ["auto", "about", "at_most"], "default": "auto"},
                "duration": {"type": "number", "minimum": 0.08, "maximum": 600},
                "max_duration": {"type": "number", "minimum": 0.08, "maximum": 600},
                "language": {"type": "string"},
                "bpm": {"type": "number"},
                "keyscale": {"type": "string"},
                "timesignature": {"type": "string"},
                "plan_caption": {"type": "string"},
                "score": {"type": "string"},
                "seed": {"type": "integer"},
                "steps": {"type": "integer"},
                "cfg_scale": {"type": "number"},
                "sampler": {"type": "string"},
                "batch": {"type": "integer", "minimum": 1, "maximum": 8, "default": 1},
                "hissyfilter": {"type": "number", "minimum": 0, "maximum": 1},
                "workspace": {"type": "string"},
            },
        },
        "handler": _tool_generate,
    },
    {
        "name": "studio_get_progress",
        "description": "Poll progress events for a generation session id or an async studio task_id.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "task_id": {"type": "string"},
                "since": {"type": "integer", "minimum": 0, "default": 0},
            },
        },
        "handler": _tool_get_progress,
    },
    {
        "name": "studio_control_session",
        "description": "Pause, resume, or stop a running generation session.",
        "inputSchema": {
            "type": "object",
            "required": ["id", "action"],
            "properties": {
                "id": {"type": "string"},
                "action": {"type": "string", "enum": ["pause", "resume", "stop"]},
            },
        },
        "handler": _tool_control_session,
    },
    {
        "name": "studio_get_outputs",
        "description": "Return audio URLs, cover URL, cached stems, and saved Plan/Codes flags for a session.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {"id": {"type": "string"}},
        },
        "handler": _tool_get_outputs,
    },
    {
        "name": "studio_rerender_session",
        "description": "Re-render a session using its saved Plan/ABC/Codes snapshot with optional overrides.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "seed": {"type": "integer"},
                "steps": {"type": "integer"},
                "duration_mode": {"type": "string", "enum": ["auto", "about", "at_most"]},
                "duration": {"type": "number"},
                "max_duration": {"type": "number"},
                "caption": {"type": "string"},
                "lyrics": {"type": "string"},
                "plan_caption": {"type": "string"},
                "batch": {"type": "integer", "minimum": 1, "maximum": 8},
            },
        },
        "handler": _tool_rerender_session,
    },
    {
        "name": "studio_extract_stems",
        "description": "Extract stems (vocals/instrumental/drums/bass/other) for a session.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "async": {"type": "boolean", "default": False},
                "force": {"type": "boolean", "default": False},
            },
        },
        "handler": _tool_extract_stems,
    },
    {
        "name": "studio_audio_qc",
        "description": "Run acoustic QC (LUFS, true peak, clipping, dynamic range, stereo correlation, artifacts).",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "track": {"type": "string", "default": "full"},
                "patch_id": {"type": "string"},
            },
        },
        "handler": _tool_audio_qc,
    },
    {
        "name": "studio_audio_master",
        "description": "Apply de-hiss, loudness normalization, true-peak limiting, and optional single-stem remix.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "track": {"type": "string", "default": "full"},
                "normalize": {"type": "boolean", "default": True},
                "target_lufs": {"type": "number", "default": -14.0},
                "true_peak_db": {"type": "number", "default": -1.0},
                "dehiss": {"type": "number", "minimum": 0, "maximum": 1, "default": 0.0},
                "remix": {"type": "boolean", "default": False},
                "async": {"type": "boolean", "default": False},
            },
        },
        "handler": _tool_audio_master,
    },
    {
        "name": "studio_audio_mix_back",
        "description": "Mix a vocal stem from vocal_id onto the instrumental stem of inst_id.",
        "inputSchema": {
            "type": "object",
            "required": ["vocal_id", "inst_id"],
            "properties": {
                "vocal_id": {"type": "string"},
                "inst_id": {"type": "string"},
                "vocal_db": {"type": "number", "default": 0.0},
                "inst_db": {"type": "number", "default": 0.0},
                "offset_ms": {"type": "number", "default": 0.0},
                "async": {"type": "boolean", "default": False},
            },
        },
        "handler": _tool_audio_mix_back,
    },
    {
        "name": "studio_delete_session",
        "description": "Delete a session from the studio library (requires confirm=true).",
        "inputSchema": {
            "type": "object",
            "required": ["id", "confirm"],
            "properties": {
                "id": {"type": "string"},
                "confirm": {"type": "boolean"},
            },
        },
        "handler": _tool_delete_session,
    },
)

_TOOL_MAP = {t["name"]: t for t in TOOLS}


def _rpc_ok(req_id: Any, result: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    return int(HTTPStatus.OK), {"jsonrpc": "2.0", "id": req_id, "result": result}


def _rpc_err(req_id: Any, code: int, message: str, http_status: int = 200) -> tuple[int, dict[str, Any]]:
    return http_status, {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def dispatch_rpc(message: dict[str, Any], base_url: str) -> tuple[int, dict[str, Any] | None]:
    """Process one JSON-RPC 2.0 MCP message and return (http_status, payload_or_none)."""
    touch_activity()
    if not isinstance(message, dict) or not isinstance(message.get("method"), str):
        return _rpc_err(None, -32600, "Invalid JSON-RPC request", int(HTTPStatus.BAD_REQUEST))
    method = message["method"]
    params = message.get("params") if isinstance(message.get("params"), dict) else {}
    if "id" not in message:
        return int(HTTPStatus.ACCEPTED), None
    req_id = message["id"]

    if method == "initialize":
        asked = str(params.get("protocolVersion") or "")
        protocol = asked if asked in SUPPORTED_PROTOCOLS else SUPPORTED_PROTOCOLS[0]
        return _rpc_ok(req_id, {
            "protocolVersion": protocol,
            "capabilities": {"tools": {}, "resources": {}, "prompts": {}},
            "serverInfo": {"name": SERVER_NAME, "version": os.environ.get("ACEMUSIC_APP_VERSION", "dev")},
            "instructions": "Read studio://skill and start with studio_status.",
        })
    if method == "ping":
        return _rpc_ok(req_id, {})
    if method == "resources/list":
        return _rpc_ok(req_id, {
            "resources": [{
                "uri": SKILL_URI,
                "name": "studio-skill",
                "title": "ACE Music Studio Skill",
                "description": "Self-describing guide for driving ACE Music Studio via MCP tools.",
                "mimeType": "text/markdown",
            }],
        })
    if method == "resources/templates/list":
        return _rpc_ok(req_id, {"resourceTemplates": []})
    if method == "resources/read":
        uri = str(params.get("uri") or "")
        if uri == SKILL_URI:
            return _rpc_ok(req_id, {"contents": [{"uri": SKILL_URI, "mimeType": "text/markdown", "text": SKILL_TEXT}]})
        return _rpc_err(req_id, -32002, f"Resource not found: {uri}")
    if method == "prompts/list":
        return _rpc_ok(req_id, {
            "prompts": [{
                "name": "studio",
                "title": "Studio skill",
                "description": "Load the ACE Music Studio MCP skill and tool recipes.",
            }],
        })
    if method == "prompts/get":
        if str(params.get("name") or "") == "studio":
            return _rpc_ok(req_id, {"messages": [{"role": "user", "content": {"type": "text", "text": SKILL_TEXT}}]})
        return _rpc_err(req_id, -32602, f"Unknown prompt: {params.get('name')}")
    if method == "tools/list":
        return _rpc_ok(req_id, {
            "tools": [
                {"name": t["name"], "title": t["name"].replace("_", " ").title(), "description": t["description"], "inputSchema": t["inputSchema"]}
                for t in TOOLS
            ],
        })
    if method == "tools/call":
        name = str(params.get("name") or "")
        tool = _TOOL_MAP.get(name)
        if tool is None:
            return _rpc_err(req_id, -32602, f"Unknown tool: {name}; call tools/list first.")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        try:
            is_err, payload = tool["handler"](base_url, args)
        except ValueError as exc:
            is_err, payload = True, {"error": str(exc)}
        except Exception as exc:
            is_err, payload = True, {"error": f"{name} failed: {exc}"}
        text = json.dumps(payload, ensure_ascii=False, indent=2)
        if len(text) > RESULT_CHAR_LIMIT:
            text = text[:RESULT_CHAR_LIMIT] + "\n... [truncated]"
        res: dict[str, Any] = {"content": [{"type": "text", "text": text}], "isError": bool(is_err)}
        if isinstance(payload, dict) and len(text) <= RESULT_CHAR_LIMIT:
            res["structuredContent"] = payload
        return _rpc_ok(req_id, res)
    return _rpc_err(req_id, -32601, f"Method not found: {method}")


def handle_mcp_http(handler: Any, base_url: str) -> None:
    """Handle POST /mcp on StudioHandler."""
    if not _is_local_origin(handler.headers.get("Origin")):
        return handler._send_json(HTTPStatus.FORBIDDEN, {"error": "Foreign Origin rejected on /mcp"})
    try:
        length = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        status, err = _rpc_err(None, -32700, "Invalid Content-Length", int(HTTPStatus.BAD_REQUEST))
        return handler._send_json(status, err)
    if length < 0:
        status, err = _rpc_err(None, -32700, "Invalid Content-Length", int(HTTPStatus.BAD_REQUEST))
        return handler._send_json(status, err)
    if length > MAX_MCP_BODY_BYTES:
        status, err = _rpc_err(None, -32600, "Request body too large", int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
        return handler._send_json(status, err)
    try:
        raw = handler.rfile.read(length) if length > 0 else b""
        message = json.loads(raw.decode("utf-8"))
    except Exception:
        status, err = _rpc_err(None, -32700, "Parse error", int(HTTPStatus.BAD_REQUEST))
        return handler._send_json(status, err)
    status, payload = dispatch_rpc(message, base_url)
    if payload is None:
        handler.send_response(status)
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return
    handler._send_json(status, payload)
