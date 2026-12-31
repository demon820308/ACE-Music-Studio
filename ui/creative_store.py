"""Persistent Plan / Music Codes snapshots, 3-tier duration mapping, and re-render helpers."""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
import re
import time
from typing import Any

SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
PLAN_CODES_FILENAME = "studio-plan-codes.json"
VALID_DURATION_MODES = ("auto", "about", "at_most")
MAX_PLAN_CODES_CHARS = 512_000

_REUSABLE_OPT_KEYS = (
    "caption",
    "lyrics",
    "plan_caption",
    "plan_caption_prompt",
    "bpm",
    "keyscale",
    "timesignature",
    "language",
    "seed",
    "steps",
    "cfg_scale",
    "sampler",
    "redo",
    "score_batch",
    "concurrency",
    "sampling",
    "hissyfilter",
    "streaming",
    "yue2_cot",
    "score_octaves",
    "score_semitones",
    "reference_id",
)


def _atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def infer_duration_mode(options: dict[str, Any]) -> tuple[str, float | None]:
    """Derive (mode, value) from stored session options without conflicting duration fields."""
    max_d = options.get("max_duration")
    dur = options.get("duration")
    if max_d not in (None, "") and float(max_d) > 0:
        return "at_most", float(max_d)
    if dur not in (None, "") and float(dur) > 0:
        return "about", float(dur)
    return "auto", None


def apply_duration_mode(
    payload: dict[str, Any],
    mode: str | None,
    duration: Any = None,
    max_duration: Any = None,
) -> dict[str, Any]:
    """Apply the single 3-tier duration rule (auto / about / at_most) to a generation payload."""
    out = dict(payload)
    norm_mode = (mode or "").strip().lower()
    if norm_mode not in VALID_DURATION_MODES:
        if max_duration not in (None, "") and float(max_duration) > 0:
            norm_mode = "at_most"
        elif duration not in (None, "") and float(duration) > 0:
            norm_mode = "about"
        else:
            norm_mode = "auto"

    out.pop("duration", None)
    out.pop("max_duration", None)
    if norm_mode == "about":
        raw = duration if duration not in (None, "") else max_duration
        if raw not in (None, ""):
            val = float(raw)
            if not math.isfinite(val) or val <= 0:
                raise ValueError("duration must be a positive number")
            out["duration"] = min(600.0, max(0.08, round(val, 2)))
    elif norm_mode == "at_most":
        raw = max_duration if max_duration not in (None, "") else duration
        if raw not in (None, ""):
            val = float(raw)
            if not math.isfinite(val) or val <= 0:
                raise ValueError("max_duration must be a positive number")
            out["max_duration"] = min(600.0, max(0.08, round(val, 2)))
    return out


def _read_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _extract_events_snapshot(vdir: Path) -> tuple[dict[str, Any], str]:
    """Scan events.jsonl once to recover final metadata/condition plan and latest ABC score."""
    events_path = vdir / "events.jsonl"
    if not events_path.is_file():
        return {}, ""
    meta: dict[str, Any] = {}
    abc = ""
    try:
        with events_path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if '"metadata"' not in line and '"abc"' not in line:
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(ev, dict):
                    continue
                kind = ev.get("event")
                if kind == "metadata":
                    if isinstance(ev.get("metadata"), dict):
                        meta["metadata"] = ev["metadata"]
                    if isinstance(ev.get("condition"), dict):
                        meta["condition"] = ev["condition"]
                elif kind == "abc":
                    text = ev.get("text")
                    if isinstance(text, str) and text.strip():
                        abc = text.strip()
    except OSError:
        return {}, ""
    return meta, abc


def _build_session_snapshot(vdir: Path, sid: str) -> dict[str, Any]:
    sess = _read_json(vdir / "session.json")
    opts = sess.get("options") if isinstance(sess.get("options"), dict) else {}
    song = sess.get("song") if isinstance(sess.get("song"), dict) else {}
    plan_meta, event_abc = _extract_events_snapshot(vdir)
    score = str(opts.get("score") or event_abc or "").strip()
    dur_mode, dur_val = infer_duration_mode(opts)
    has_npz = any(vdir.glob("compute-*.npz"))
    return {
        "version": 1,
        "session_id": sid,
        "saved": False,
        "saved_at": None,
        "title": str(song.get("title") or sid),
        "duration_mode": dur_mode,
        "duration": dur_val if dur_mode == "about" else None,
        "max_duration": dur_val if dur_mode == "at_most" else None,
        "plan_caption": str(opts.get("plan_caption") or "").strip(),
        "plan_metadata": plan_meta,
        "score": score,
        "music_codes": str(opts.get("music_tokens") or opts.get("audio_codes") or "").strip() or None,
        "has_checkpoint_npz": has_npz,
        "options": {k: opts[k] for k in _REUSABLE_OPT_KEYS if k in opts and opts[k] not in (None, "")},
    }


def load_plan_codes(out_dir: Path, sid: str) -> dict[str, Any] | None:
    if not SESSION_ID_RE.fullmatch(sid or ""):
        raise ValueError("Invalid session id")
    vdir = out_dir / "versions" / sid
    if not vdir.is_dir():
        return None
    saved_path = vdir / PLAN_CODES_FILENAME
    if saved_path.is_file():
        saved = _read_json(saved_path)
        if saved:
            saved.setdefault("session_id", sid)
            saved["saved"] = True
            saved.setdefault("has_checkpoint_npz", any(vdir.glob("compute-*.npz")))
            return saved
    return _build_session_snapshot(vdir, sid)


def save_plan_codes(out_dir: Path, sid: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    if not SESSION_ID_RE.fullmatch(sid or ""):
        raise ValueError("Invalid session id")
    vdir = out_dir / "versions" / sid
    if not vdir.is_dir():
        raise FileNotFoundError("Session directory not found")

    base = _build_session_snapshot(vdir, sid)
    incoming = body if isinstance(body, dict) else {}

    if "plan_caption" in incoming:
        base["plan_caption"] = str(incoming.get("plan_caption") or "").strip()
    if "score" in incoming:
        base["score"] = str(incoming.get("score") or "").strip()
    if "music_codes" in incoming:
        raw_codes = incoming.get("music_codes")
        base["music_codes"] = str(raw_codes).strip() or None if raw_codes is not None else None
    if "label" in incoming:
        base["label"] = str(incoming.get("label") or "").strip()[:120]
    if isinstance(incoming.get("plan_metadata"), dict):
        base["plan_metadata"] = incoming["plan_metadata"]
    if isinstance(incoming.get("options"), dict):
        merged = dict(base.get("options") or {})
        for k in _REUSABLE_OPT_KEYS:
            if k in incoming["options"]:
                merged[k] = incoming["options"][k]
        base["options"] = merged

    dur_mode = incoming.get("duration_mode") or base.get("duration_mode") or "auto"
    tmp = apply_duration_mode(
        {},
        dur_mode,
        incoming.get("duration", base.get("duration")),
        incoming.get("max_duration", base.get("max_duration")),
    )
    if "max_duration" in tmp:
        base["duration_mode"] = "at_most"
        base["duration"] = None
        base["max_duration"] = tmp["max_duration"]
    elif "duration" in tmp:
        base["duration_mode"] = "about"
        base["duration"] = tmp["duration"]
        base["max_duration"] = None
    else:
        base["duration_mode"] = "auto"
        base["duration"] = None
        base["max_duration"] = None

    total_len = len(base["score"]) + len(base["music_codes"] or "") + len(base["plan_caption"])
    if total_len > MAX_PLAN_CODES_CHARS:
        raise ValueError("Plan / Music Codes payload exceeds size limit")

    base["saved"] = True
    base["saved_at"] = int(time.time())
    _atomic_write_json(vdir / PLAN_CODES_FILENAME, base)
    return base


def build_rerender_payload(out_dir: Path, sid: str, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    snap = load_plan_codes(out_dir, sid)
    if snap is None:
        raise FileNotFoundError("Session directory not found")

    ov = overrides if isinstance(overrides, dict) else {}
    opts = dict(snap.get("options") or {})
    meta_cond = (snap.get("plan_metadata") or {}).get("condition") or {}
    payload: dict[str, Any] = {
        "caption": str(ov.get("caption") if "caption" in ov else (opts.get("caption") or meta_cond.get("caption") or "")),
        "lyrics": str(ov.get("lyrics") if "lyrics" in ov else (opts.get("lyrics") or meta_cond.get("lyrics") or "")),
        "abc": True,
        "music": True,
        "workspace": str(ov.get("workspace") or "default"),
        "batch": max(1, min(8, int(ov.get("batch") or 1))),
    }
    for k in (
        "bpm",
        "keyscale",
        "timesignature",
        "language",
        "seed",
        "steps",
        "cfg_scale",
        "sampler",
        "redo",
        "score_batch",
        "concurrency",
        "sampling",
        "hissyfilter",
        "streaming",
        "yue2_cot",
        "score_octaves",
        "score_semitones",
    ):
        val = ov.get(k) if k in ov else opts.get(k)
        if val not in (None, ""):
            payload[k] = val

    plan_cap = str(ov.get("plan_caption") if "plan_caption" in ov else (snap.get("plan_caption") or "")).strip()
    if plan_cap:
        payload["plan_caption"] = plan_cap
    if opts.get("plan_caption_prompt"):
        payload["plan_caption_prompt"] = True

    score = str(ov.get("score") if "score" in ov else (snap.get("score") or "")).strip()
    if score:
        payload["score"] = score

    codes = str(ov.get("music_codes") if "music_codes" in ov else (snap.get("music_codes") or "")).strip()
    if codes:
        payload["music_tokens"] = codes

    mode = ov.get("duration_mode") if "duration_mode" in ov else snap.get("duration_mode")
    dur = ov.get("duration") if "duration" in ov else snap.get("duration")
    max_dur = ov.get("max_duration") if "max_duration" in ov else snap.get("max_duration")
    payload = apply_duration_mode(payload, mode, dur, max_dur)
    return payload
