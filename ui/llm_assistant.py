"""Multi-profile LLM assistant (Ollama / OpenAI / Anthropic) for Ace-Music-Studio."""

import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

import logging

logger = logging.getLogger("acemusic.llm")

PROVIDERS = ("ollama", "lmstudio", "openai", "anthropic", "gemini")
DEFAULT_URLS = {
    "ollama": "http://127.0.0.1:11434/v1",
    "lmstudio": "http://127.0.0.1:1234/v1",
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}


def _config_path(out_dir: Path) -> Path:
    return out_dir / "llm-config.json"


def mask_key(key: str) -> str:
    k = (key or "").strip()
    if not k:
        return ""
    if len(k) <= 8:
        return "*" * len(k)
    return f"{k[:4]}...{k[-4:]}"


def _atomic_write_json(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def load_raw_config(out_dir: Path) -> dict:
    p = _config_path(out_dir)
    if not p.is_file():
        return {"activeProfileId": "", "audioProfileId": "", "profiles": []}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        profiles = [
            item for item in (raw.get("profiles") or [])
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id")
        ]
        active = raw.get("activeProfileId") if isinstance(raw.get("activeProfileId"), str) else ""
        if active and not any(x["id"] == active for x in profiles):
            active = profiles[0]["id"] if profiles else ""
        audio_pid = raw.get("audioProfileId") if isinstance(raw.get("audioProfileId"), str) else ""
        if audio_pid and not any(x["id"] == audio_pid for x in profiles):
            audio_pid = ""
        return {"activeProfileId": active, "audioProfileId": audio_pid, "profiles": profiles}
    except Exception:
        return {"activeProfileId": "", "audioProfileId": "", "profiles": []}


def get_masked_config(out_dir: Path) -> dict:
    cfg = load_raw_config(out_dir)
    masked = []
    for p in cfg["profiles"]:
        key = str(p.get("apiKey") or "")
        masked.append({
            "id": p["id"],
            "name": str(p.get("name") or ""),
            "provider": p.get("provider") if p.get("provider") in PROVIDERS else "openai",
            "baseUrl": str(p.get("baseUrl") or ""),
            "model": str(p.get("model") or ""),
            "apiKeyMasked": mask_key(key),
            "hasApiKey": bool(key.strip()),
        })
    return {
        "activeProfileId": cfg["activeProfileId"],
        "audioProfileId": cfg["audioProfileId"],
        "profiles": masked,
    }


def _find_profile(cfg: dict, profile_id: str):
    for p in cfg["profiles"]:
        if p["id"] == profile_id:
            return p
    return None


def get_active_profile(out_dir: Path):
    cfg = load_raw_config(out_dir)
    if not cfg["activeProfileId"]:
        return None
    return _find_profile(cfg, cfg["activeProfileId"])


def get_audio_profile(out_dir: Path):
    """Return dedicated audio analysis profile if configured, else active profile."""
    cfg = load_raw_config(out_dir)
    if cfg.get("audioProfileId"):
        prof = _find_profile(cfg, cfg["audioProfileId"])
        if prof:
            return prof
    if cfg["activeProfileId"]:
        return _find_profile(cfg, cfg["activeProfileId"])
    return None


def set_audio_profile(out_dir: Path, profile_id: str) -> dict:
    cfg = load_raw_config(out_dir)
    pid = (profile_id or "").strip()
    if pid and not _find_profile(cfg, pid):
        raise ValueError("找不到对应的音频分析模型配置")
    cfg["audioProfileId"] = pid
    _atomic_write_json(_config_path(out_dir), cfg)
    return get_masked_config(out_dir)


def save_profile(out_dir: Path, payload: dict) -> dict:
    provider = str(payload.get("provider") or "openai").strip().lower()
    if provider not in PROVIDERS:
        raise ValueError(f"不支持的接口格式: {provider}")
    base_url = str(payload.get("baseUrl") or DEFAULT_URLS[provider]).strip().rstrip("/")
    if not re.match(r"^https?://.+", base_url, re.I):
        raise ValueError("Base URL 必须以 http:// 或 https:// 开头")
    model = str(payload.get("model") or "").strip()
    if not model:
        raise ValueError("请填写或选择 Model 名称")
    name = str(payload.get("name") or "").strip() or model

    cfg = load_raw_config(out_dir)
    pid = str(payload.get("id") or "").strip()
    existing = _find_profile(cfg, pid) if pid else None
    raw_key = str(payload.get("apiKey") or "").strip()
    if existing:
        existing_key = str(existing.get("apiKey") or "")
        if not raw_key or raw_key == mask_key(existing_key):
            raw_key = existing_key
        existing.update({
            "name": name,
            "provider": provider,
            "baseUrl": base_url,
            "apiKey": raw_key,
            "model": model,
        })
        saved_id = existing["id"]
    else:
        saved_id = uuid.uuid4().hex[:12]
        cfg["profiles"].append({
            "id": saved_id,
            "name": name,
            "provider": provider,
            "baseUrl": base_url,
            "apiKey": raw_key,
            "model": model,
        })

    if payload.get("activate", True) or not cfg["activeProfileId"]:
        cfg["activeProfileId"] = saved_id
    _atomic_write_json(_config_path(out_dir), cfg)
    return get_masked_config(out_dir)


def activate_profile(out_dir: Path, profile_id: str) -> dict:
    cfg = load_raw_config(out_dir)
    pid = (profile_id or "").strip()
    if pid and not _find_profile(cfg, pid):
        raise ValueError("找不到对应的模型配置")
    cfg["activeProfileId"] = pid
    _atomic_write_json(_config_path(out_dir), cfg)
    return get_masked_config(out_dir)


def delete_profile(out_dir: Path, profile_id: str) -> dict:
    cfg = load_raw_config(out_dir)
    pid = (profile_id or "").strip()
    cfg["profiles"] = [p for p in cfg["profiles"] if p["id"] != pid]
    if cfg["activeProfileId"] == pid:
        cfg["activeProfileId"] = cfg["profiles"][0]["id"] if cfg["profiles"] else ""
    if cfg.get("audioProfileId") == pid:
        cfg["audioProfileId"] = ""
    _atomic_write_json(_config_path(out_dir), cfg)
    return get_masked_config(out_dir)


def _resolve_runtime_profile(out_dir: Path, payload: dict) -> dict:
    cfg = load_raw_config(out_dir)
    pid = str(payload.get("id") or "").strip()
    existing = _find_profile(cfg, pid) if pid else None
    provider = str(payload.get("provider") or (existing or {}).get("provider") or "openai").strip().lower()
    if provider not in PROVIDERS:
        raise ValueError(f"不支持的接口格式: {provider}")
    base_url = str(payload.get("baseUrl") or (existing or {}).get("baseUrl") or DEFAULT_URLS[provider]).strip().rstrip("/")
    model = str(payload.get("model") or (existing or {}).get("model") or "").strip()
    raw_key = str(payload.get("apiKey") or "").strip()
    if existing and (not raw_key or raw_key == mask_key(str(existing.get("apiKey") or ""))):
        raw_key = str(existing.get("apiKey") or "")
    return {"provider": provider, "baseUrl": base_url, "apiKey": raw_key, "model": model}


def _http_json(url: str, method: str = "GET", headers: dict = None, body: dict = None, timeout: float = 45) -> dict:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req_headers = {"Accept": "application/json"}
    if data is not None:
        req_headers["Content-Type"] = "application/json"
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")[:400]
        try:
            err_json = json.loads(detail)
            msg = err_json.get("error", {}).get("message") if isinstance(err_json.get("error"), dict) else err_json.get("error")
            if msg:
                detail = str(msg)
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code}: {detail or e.reason}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"无法连接服务 ({e.reason})") from e


def _extract_model_ids(data: dict) -> list:
    items = data.get("data") if isinstance(data.get("data"), list) else (data.get("models") if isinstance(data.get("models"), list) else [])
    ids = set()
    for m in items:
        if isinstance(m, dict):
            mid = m.get("id") or m.get("name")
            if mid:
                ids.add(str(mid))
        elif isinstance(m, str) and m:
            ids.add(m)
    return sorted(ids)


def _ollama_root_url(base_url: str) -> str:
    return re.sub(r"/v1$", "", str(base_url or "").strip().rstrip("/"), flags=re.I)


def unload_ollama_model(profile: dict | None, timeout: float = 3.0) -> dict:
    """Ask local Ollama to evict the loaded model (keep_alive: 0); never raises."""
    if not isinstance(profile, dict):
        return {"ok": True, "skipped": True, "reason": "no_profile"}
    if str(profile.get("provider") or "").strip().lower() != "ollama":
        return {"ok": True, "skipped": True, "reason": "not_ollama"}
    model = str(profile.get("model") or "").strip()
    base = str(profile.get("baseUrl") or "").strip()
    if not model or not re.match(r"^https?://.+", base, re.I):
        return {"ok": False, "skipped": True, "reason": "missing_config"}
    url = f"{_ollama_root_url(base)}/api/generate"
    clamped_timeout = min(max(float(timeout or 3.0), 0.1), 3.0)
    key = str(profile.get("apiKey") or "").strip()
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    try:
        _http_json(url, method="POST", headers=headers, body={"model": model, "keep_alive": 0}, timeout=clamped_timeout)
        return {"ok": True, "skipped": False, "model": model, "url": url}
    except Exception as e:
        logger.debug("Ollama unload failed (%s): %s", url, e)
        return {"ok": False, "skipped": False, "model": model, "url": url, "error": str(e)}


def fetch_models(out_dir: Path, payload: dict) -> list:
    prof = _resolve_runtime_profile(out_dir, payload)
    base = prof["baseUrl"].rstrip("/")
    if not re.match(r"^https?://.+", base, re.I):
        raise ValueError("Base URL 格式不正确")
    provider = prof["provider"]
    key = prof["apiKey"]

    if provider == "ollama":
        root = _ollama_root_url(base)
        try:
            data = _http_json(f"{root}/api/tags", timeout=15)
            models = [m.get("name") for m in (data.get("models") or []) if isinstance(m, dict) and m.get("name")]
            if models:
                return sorted(set(models))
        except Exception:
            pass
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        v1 = base if base.lower().endswith("/v1") else f"{root}/v1"
        data = _http_json(f"{v1}/models", headers=headers, timeout=15)
        return _extract_model_ids(data)

    if provider == "anthropic":
        if not key:
            raise ValueError("请先填写 API Key")
        url = f"{base}/models" if base.lower().endswith("/v1") else f"{base}/v1/models"
        try:
            data = _http_json(url, headers={"x-api-key": key, "anthropic-version": "2023-06-01"}, timeout=20)
        except RuntimeError as e:
            if "HTTP 401" in str(e) or "HTTP 403" in str(e):
                data = _http_json(url, headers={"Authorization": f"Bearer {key}", "anthropic-version": "2023-06-01"}, timeout=20)
            else:
                raise
        return _extract_model_ids(data)

    if provider == "gemini":
        if not key:
            raise ValueError("请先填写 API Key")
        data = _http_json(f"{base}/models", headers={"x-goog-api-key": key}, timeout=20)
        models = []
        for m in data.get("models") or []:
            if not isinstance(m, dict) or not m.get("name"):
                continue
            methods = m.get("supportedGenerationMethods")
            if methods and "generateContent" not in methods:
                continue
            models.append(str(m["name"]).removeprefix("models/"))
        return sorted(set(models))

    # OpenAI compatible
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    try:
        data = _http_json(f"{base}/models", headers=headers, timeout=20)
    except RuntimeError as e:
        if "HTTP 404" in str(e) and not base.lower().endswith("/v1"):
            data = _http_json(f"{base}/v1/models", headers=headers, timeout=20)
        else:
            raise
    return _extract_model_ids(data)


def _http_sse_text(url: str, headers: dict, body: dict, timeout: int = 90) -> str:
    """POST an OpenAI-compatible SSE streaming request and assemble delta text."""
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req_headers = {"Accept": "text/event-stream", "Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST")
    chunks = []
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line or not line.startswith("data:"):
                    continue
                payload = line[5:].strip()
                if payload == "[DONE]":
                    break
                obj = json.loads(payload)
                if isinstance(obj.get("error"), dict):
                    raise RuntimeError(str(obj["error"].get("message") or obj["error"]))
                choices = obj.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                content = delta.get("content")
                if isinstance(content, str):
                    chunks.append(content)
                elif isinstance(content, list):
                    chunks.extend(str(p.get("text", "")) for p in content if isinstance(p, dict))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")[:400]
        try:
            err_json = json.loads(detail)
            msg = err_json.get("error", {}).get("message") if isinstance(err_json.get("error"), dict) else err_json.get("error")
            if msg:
                detail = str(msg)
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code}: {detail or e.reason}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"无法连接服务 ({e.reason})") from e
    text = "".join(chunks).strip()
    if not text:
        raise RuntimeError("模型流式返回内容为空")
    return text


def _is_bailian_omni(prof: dict) -> bool:
    base = str(prof.get("baseUrl") or "").lower()
    model = str(prof.get("model") or "").lower()
    return ("omni" in model and "qwen" in model) or (
        ("dashscope" in base or "aliyuncs.com" in base) and ("omni" in model or "audio" in model)
    )


def _supports_direct_audio(prof: dict) -> bool:
    """Best-effort capability check before sending input_audio payloads."""
    provider = str(prof.get("provider") or "").lower()
    model = str(prof.get("model") or "").lower()
    if provider == "gemini":
        return True
    if provider == "anthropic":
        return False
    # Known audio-capable OpenAI-compatible model families.
    if any(k in model for k in ("omni", "audio", "gemini", "gpt-4o-audio", "gpt-audio", "vox")):
        return True
    # Known text/vision-only families (e.g. MiniMax M3, DeepSeek).
    if any(k in model for k in ("minimax", "deepseek", "glm-", "claude", "llama", "mistral", "yi-")):
        return False
    # Unknown custom proxy/ollama endpoint: allow trying once, then fallback on error.
    return True


def _is_audio_unsupported_error(err: Exception) -> bool:
    msg = str(err).lower()
    keys = (
        "input_audio",
        "audio",
        "modality",
        "unsupported",
        "not support",
        "invalid content",
        "unknown type",
        "does not accept",
        "multimodal",
        "stream",
    )
    return any(k in msg for k in keys)


def _chat_completion(prof: dict, system_prompt: str, user_content, max_tokens: int = 1600, timeout: int = 60, stream: bool = False, temperature: float = 0.7) -> str:
    provider = prof["provider"]
    base = prof["baseUrl"].rstrip("/")
    key = prof["apiKey"]
    model = prof["model"]
    if not model:
        raise ValueError("未指定模型名称")

    if provider == "anthropic":
        if isinstance(user_content, str):
            anth_content = user_content
        elif isinstance(user_content, list):
            anth_content = []
            for part in user_content:
                if not isinstance(part, dict):
                    continue
                if part.get("type") == "text":
                    anth_content.append({"type": "text", "text": str(part.get("text") or "")})
                elif part.get("type") == "image_url":
                    raw_url = str((part.get("image_url") or {}).get("url") or "")
                    m = re.match(r"^data:([^;]+);base64,(.+)$", raw_url, re.DOTALL)
                    if not m:
                        raise ValueError("Anthropic 接口仅支持 base64 图片数据")
                    anth_content.append({
                        "type": "image",
                        "source": {"type": "base64", "media_type": m.group(1), "data": m.group(2)},
                    })
                else:
                    raise ValueError("Anthropic 接口暂不支持直接音频分析，请改用 OpenAI 兼容端点")
        else:
            raise ValueError("不支持的消息格式")
        url = f"{base}/messages" if base.lower().endswith("/v1") else f"{base}/v1/messages"
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        body = {
            "model": model,
            "max_tokens": max_tokens,
            "temperature": max(0.0, min(1.0, float(temperature))),
            "system": system_prompt,
            "messages": [{"role": "user", "content": anth_content}],
        }
        data = _http_json(url, method="POST", headers=headers, body=body, timeout=timeout)
        blocks = data.get("content") or []
        text = "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text").strip()
        if not text:
            raise RuntimeError("模型返回为空")
        return text

    if provider == "gemini":
        if isinstance(user_content, str):
            parts = [{"text": user_content}]
        elif isinstance(user_content, list):
            parts = []
            for part in user_content:
                if not isinstance(part, dict):
                    continue
                if part.get("type") == "text":
                    parts.append({"text": str(part.get("text") or "")})
                elif part.get("type") == "image_url":
                    raw_url = str((part.get("image_url") or {}).get("url") or "")
                    m = re.match(r"^data:([^;]+);base64,(.+)$", raw_url, re.DOTALL)
                    if not m:
                        raise ValueError("Gemini 接口仅支持 base64 图片数据")
                    parts.append({"inlineData": {"mimeType": m.group(1), "data": m.group(2)}})
                elif part.get("type") == "input_audio":
                    audio_obj = part.get("input_audio") or {}
                    fmt = str(audio_obj.get("format") or "mp3").strip().lower()
                    raw_data = str(audio_obj.get("data") or "")
                    if not raw_data:
                        continue
                    parts.append({"inlineData": {"mimeType": f"audio/{fmt}", "data": raw_data}})
        else:
            raise ValueError("不支持的消息格式")
        model_id = model.removeprefix("models/")
        url = f"{base}/models/{urllib.parse.quote(model_id, safe='.-_')}:generateContent"
        headers = {"x-goog-api-key": key}
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": float(temperature)},
        }
        data = _http_json(url, method="POST", headers=headers, body=body, timeout=timeout)
        candidates = data.get("candidates") or []
        resp_parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        text = "".join(str(p.get("text", "")) for p in resp_parts if isinstance(p, dict)).strip()
        if not text:
            raise RuntimeError("模型返回为空")
        return text

    # OpenAI / Ollama / Bailian Qwen-Omni (OpenAI-compatible /v1/chat/completions)
    if provider == "ollama" and not base.lower().endswith("/v1"):
        base = f"{base}/v1"
    url = f"{base}/chat/completions"
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    body = {
        "model": model,
        "temperature": float(temperature),
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
    }
    if stream or _is_bailian_omni(prof):
        body["stream"] = True
        return _http_sse_text(url, headers=headers, body=body, timeout=timeout)
    data = _http_json(url, method="POST", headers=headers, body=body, timeout=timeout)
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("模型未返回 choices")
    msg = choices[0].get("message") or {}
    content = msg.get("content")
    if isinstance(content, list):
        content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
    text = str(content or "").strip()
    if not text:
        raise RuntimeError("模型返回内容为空")
    return text


def test_profile(out_dir: Path, payload: dict) -> dict:
    prof = _resolve_runtime_profile(out_dir, payload)
    t0 = time.perf_counter()
    try:
        reply = _chat_completion(prof, "You are a connectivity check. Reply with OK.", "ping", max_tokens=16, timeout=25)
        ms = int((time.perf_counter() - t0) * 1000)
        return {"ok": True, "message": f"连接成功 ({prof['model']}): {reply[:40]}", "latencyMs": ms}
    except Exception as e:
        ms = int((time.perf_counter() - t0) * 1000)
        return {"ok": False, "error": str(e), "latencyMs": ms}


def extract_json_object(text: str) -> dict:
    s = (text or "").strip()
    # Strip <think>...</think> reasoning blocks if present
    s = re.sub(r"<think>[\s\S]*?</think>", "", s, flags=re.I).strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", s, flags=re.I)
    if fence:
        s = fence.group(1).strip()
    elif "<think>" in s.lower():
        if "</think>" in s.lower():
            s = re.split(r"</think>", s, flags=re.I)[-1].strip()
    start = s.find("{")
    end = s.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("模型未返回有效 JSON")
    candidate = s[start : end + 1]
    try:
        return json.loads(candidate)
    except json.JSONDecodeError:
        try:
            return json.loads(candidate, strict=False)
        except json.JSONDecodeError:
            cleaned = re.sub(r",\s*([}\]])", r"\1", candidate)
            return json.loads(cleaned, strict=False)


_SONGWRITING_RULES = (
    "Caption rules (English, 120-450 chars, concrete what-a-listener-hears style, no markdown): "
    "Order: (1) specific genre/style, (2) voice (gender, register, delivery; or 'instrumental'), "
    "(3) main instruments, (4) mood and energy arc, (5) mix/production texture. "
    "NEVER name reference artists; NEVER put BPM or key in caption (use bpm/keyscale fields). "
    "Turn style contrasts into time evolution instead of contradictions (e.g. 'soft strings intro evolving into heavy rock chorus').\n"
    "Lyrics rules: "
    "(1) anti-AI-slop: anchor the song on ONE core metaphor or concrete scene; avoid empty adjective stacking "
    "(e.g. neon skies, electric hearts, endless dreams / 霓虹、星辰大海、破碎的梦) and mixed metaphors; "
    "(2) bracketed section tags with concise arrangement notes after a dash (max 1-2 short cues), "
    "e.g. [Intro - Soft Piano], [Verse 1 - Warm Male Vocal], [Pre-Chorus - Snare Build], "
    "[Chorus - Full Band, Stacked Harmonies], [Bridge - Stripped Back], [Guitar Solo], [Outro - Fade Out]; "
    "useful cue tags: whispered, raspy vocal, falsetto, powerful belting, spoken word, harmonies, Build, Drop, Breakdown, Fade Out; "
    "(3) keep caption and lyrics consistent in instruments, vocal style, and mood; "
    "(4) instrumental-only sections have no sung lines; write out repeated [Chorus] lyrics in full each time; "
    "(5) one singable phrase per line (English 6-10 syllables, Chinese 6-14 chars), balanced line lengths within each section (±1-2), blank line between sections; "
    "(6) backing vocals/ad-libs in parentheses like (oh yeah); no numbering, emoji, or non-tag stage directions; "
    "(7) caption + lyrics together MUST be under 4096 characters."
)


def _sanitize_bpm(val):
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return None
    bpm = int(round(val))
    return bpm if 30 <= bpm <= 300 else None


def _structure_hint(duration_sec=None, bpm_hint=None) -> str:
    parts = []
    if isinstance(duration_sec, (int, float)) and duration_sec > 0:
        d = int(round(duration_sec))
        if d <= 75:
            parts.append(f"Target duration ~{d}s: concise structure (short intro, 1 verse, 1 chorus, outro).")
        elif d <= 150:
            parts.append(f"Target duration ~{d}s: compact structure (2 verses + 2 choruses, optional short intro/outro).")
        else:
            parts.append(f"Target duration ~{d}s: full song (intro, 2 verses, pre-chorus, 2-3 choruses, bridge, outro).")
    if isinstance(bpm_hint, (int, float)) and 30 <= bpm_hint <= 300:
        b = int(round(bpm_hint))
        pace = "slow — fewer lines, leave breathing room" if b < 85 else ("fast — crisp lines, clear section breaks" if b >= 140 else "mid-tempo")
        parts.append(f"Target BPM ~{b} ({pace}).")
    return "\n".join(parts)


def _clean_lyrics(text: str, instrumental: bool = False, target_model: str = "flash") -> str:
    raw = (text or "").strip()
    is_flash = not target_model or target_model == "flash"
    if instrumental:
        if not is_flash:
            return "[Instrumental]"
        # Keep only bracketed section arrangement tags so Flash gets instrumental structure without vocals.
        tags = []
        for line in raw.splitlines():
            s = re.sub(r"^\*{1,2}(.*)\*{1,2}$", r"\1", line.strip()).strip()
            if re.fullmatch(r"\[[^\[\]\n]{1,80}\]", s):
                tags.append(s)
        return "\n\n".join(tags) if tags else "[Instrumental]"

    lines = []
    for line in raw.splitlines():
        s = line.strip()
        if not s:
            if lines and lines[-1] != "":
                lines.append("")
            continue
        s = re.sub(r"^\*{1,2}(\[[^\[\]]+\])\*{1,2}$", r"\1", s)
        if not s.startswith("["):
            s = re.sub(r"^\d+[\.\)、]\s*", "", s)
        if s.startswith("[") and lines and lines[-1] != "":
            lines.append("")
        lines.append(s)
    return "\n".join(lines).strip()


def _trim_to_budget(caption: str, lyrics: str, max_total: int = 4096) -> tuple[str, str]:
    if len(caption) + len(lyrics) <= max_total:
        return caption, lyrics
    cap = caption[: max(0, max_total - 200)].rstrip() if len(caption) > max_total - 200 else caption
    budget = max(0, max_total - len(cap))
    kept = []
    used = 0
    for line in lyrics.splitlines():
        add = len(line) + (1 if kept else 0)
        if used + add > budget:
            break
        kept.append(line)
        used += add
    while kept and re.fullmatch(r"\[[^\[\]]+\]", kept[-1].strip()):
        kept.pop()
    return cap, "\n".join(kept).strip()


def expand_inspiration(
    out_dir: Path,
    prompt: str,
    instrumental: bool = False,
    language: str = "",
    style_hint: str = "",
    existing_lyrics: str = "",
    duration_sec: float = None,
    bpm_hint: float = None,
    target_model: str = "flash",
) -> dict:
    idea = (prompt or "").strip()
    if not idea:
        raise ValueError("请输入灵感描述")
    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 写词模型，请在右上角「设置 → AI 辅助模型」中添加本地 Ollama 或 API")

    is_flash = not target_model or target_model == "flash"
    inst_rule = (
        'If instrumental is requested, return a pure section-tag arrangement with NO sung lines '
        '(e.g. "[Intro - Soft Synth]\\n\\n[Groove A - Driving Beat]\\n\\n[Hook - Bright Lead]\\n\\n[Breakdown - Bass Only]\\n\\n[Outro - Fade Out]").'
        if is_flash
        else 'If instrumental is requested, return "[Instrumental]".'
    )
    sys_prompt = (
        f"You are an expert songwriter and prompt engineer for ACE Music ({target_model or 'flash'}). "
        "Given a user song idea, return ONLY a valid JSON object with keys:\n"
        '- "caption": string.\n'
        '- "lyrics": string.\n'
        '- "language": ISO 2-letter code like "zh", "en", "ja", "ko", or "" if instrumental. '
        "If Target language is specified, you MUST write lyrics strictly in that language and return that exact code (caption stays English). "
        "Otherwise, if the user's idea explicitly requests a language (e.g. 中文/Chinese, 日语/Japanese), you MUST write lyrics in that requested language even if the style description is in English; only fall back to the idea's dominant language when unspecified.\n"
        '- "bpm": integer BPM (30-300), or null.\n'
        '- "keyscale": prefer stable common keys like "C major", "G major", "D major", "F major", "A minor", "E minor", "D minor", or "".\n\n'
        f"{_SONGWRITING_RULES}\n{inst_rule}\nOutput raw JSON only."
    )
    user_msg = f"Idea: {idea}\nInstrumental only: {'yes' if instrumental else 'no'}"
    if language:
        user_msg += f"\nTarget language: {language}"
    struct = _structure_hint(duration_sec, bpm_hint)
    if struct:
        user_msg += f"\n{struct}"
    if style_hint.strip():
        user_msg += f"\nExisting style/caption to match: {style_hint.strip()[:500]}"
    if existing_lyrics.strip():
        user_msg += f"\nExisting lyrics/structure reference (keep or adapt structure if helpful):\n{existing_lyrics.strip()[:1200]}"

    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=2048, timeout=90)
    parsed = extract_json_object(raw)
    caption = str(parsed.get("caption") or "").strip() or idea
    lyrics = _clean_lyrics(str(parsed.get("lyrics") or ""), instrumental=instrumental, target_model=target_model)
    caption, lyrics = _trim_to_budget(caption, lyrics)
    return {
        "caption": caption,
        "lyrics": lyrics,
        "language": "" if instrumental else str(language or parsed.get("language") or "").strip(),
        "bpm": _sanitize_bpm(parsed.get("bpm")),
        "keyscale": str(parsed.get("keyscale") or "").strip(),
        "model": prof["model"],
    }


_REWRITE_MODES = {
    "polish": "Polish & elevate: keep the original meaning, emotion, and story; replace clichés and flat phrasing with sharper, more singable imagery.",
    "retheme": "Retheme rewrite: keep the musical structure and singable cadence, but write a completely fresh story/theme guided by the user's instruction.",
    "cover_fit": "Lyric-fit cover rewrite: prioritize matching every line's syllable/character count, phrasing rhythm, and rhyme scheme so the new lyrics can be sung over the original melody.",
    "restyle": "Style shift rewrite: transform the tone, vocabulary, and delivery style (e.g. ballad to rap, modern to classical) while staying cohesive and singable.",
    "translate": "Singable translation/adaptation: adapt into the target language prioritizing natural vocal phrasing, rhythm, and emotional accuracy over literal translation.",
}


_REWRITE_TEMPS = {
    "polish": 0.6,
    "retheme": 0.8,
    "cover_fit": 0.45,
    "restyle": 0.8,
    "translate": 0.45,
}


def _count_lyric_units(line: str) -> tuple[int, str]:
    text = (line or "").strip()
    if not text or re.fullmatch(r"\[[^\[\]\n]{1,80}\]", text):
        return (0, "字")
    cjk = len(re.findall(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", text))
    latin_syl = 0
    for w in re.findall(r"[A-Za-z]+", text):
        lw = w.lower()
        groups = len(re.findall(r"[aeiouy]+", lw))
        if lw.endswith("e") and len(lw) > 2 and groups > 1:
            groups -= 1
        latin_syl += max(1, groups)
    return (cjk + latin_syl, "字" if cjk >= latin_syl else "syl")


def _annotate_syllable_guide(text: str) -> str:
    out = []
    for line in (text or "").splitlines():
        stripped = line.strip()
        if not stripped or re.fullmatch(r"\[[^\[\]\n]{1,80}\]", stripped):
            out.append(line)
            continue
        count, unit = _count_lyric_units(stripped)
        out.append(f"{line}  // {count}{unit}" if count > 0 else line)
    return "\n".join(out)


def _extract_single_section(text: str, expected_tag: str, expected_index: int = -1) -> str:
    raw = (text or "").strip()
    tag = (expected_tag or "").strip()
    if not raw:
        return raw
    lines = raw.splitlines()
    sections = []
    for i, line in enumerate(lines):
        stripped = line.strip()
        if re.fullmatch(r"\[[^\[\]\n]{1,80}\]", stripped):
            if sections:
                sections[-1]["end"] = i
            sections.append({"tag": stripped, "start": i, "end": len(lines)})
    if not sections:
        return f"{tag}\n{raw}".strip() if tag else raw
    if len(sections) == 1:
        return raw

    def _base_tag(t: str) -> str:
        inner = t.strip("[] ").split("-", 1)[0].strip().lower()
        return inner

    exp_lower = tag.lower()
    exp_base = _base_tag(tag) if tag else ""
    chosen = None
    if 0 <= expected_index < len(sections):
        cand = sections[expected_index]
        if not tag or cand["tag"].lower() == exp_lower or _base_tag(cand["tag"]) == exp_base:
            chosen = cand
    if chosen is None and tag:
        chosen = next((s for s in sections if s["tag"].lower() == exp_lower), None)
    if chosen is None and exp_base:
        chosen = next((s for s in sections if _base_tag(s["tag"]) == exp_base), None)
    if chosen is None and 0 <= expected_index < len(sections):
        chosen = sections[expected_index]
    if chosen is None:
        chosen = sections[0]
    return "\n".join(lines[chosen["start"] : chosen["end"]]).strip()


def rewrite_lyrics(
    out_dir: Path,
    lyrics: str,
    mode: str = "polish",
    instruction: str = "",
    target_language: str = "",
    style_hint: str = "",
    keep_structure: bool = True,
    match_syllables: bool = True,
    selected_section: str = "",
    selected_section_index: int = -1,
    selected_section_text: str = "",
    bpm_hint: float = None,
    duration_sec: float = None,
    ui_language: str = "zh",
    target_model: str = "flash",
) -> dict:
    src = (lyrics or "").strip()
    if not src:
        raise ValueError("请先导入或粘贴原文歌词")
    if len(src) > 8000:
        raise ValueError("原文歌词过长，请精简至 8000 字符以内")
    mode_key = mode if mode in _REWRITE_MODES else "polish"
    target_lang = (target_language or "").strip()
    if mode_key == "translate" and not target_lang:
        raise ValueError("可唱译配模式请先选择目标语言")

    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 写词模型，请在右上角「设置 → AI 辅助模型」中添加本地 Ollama 或 API")

    mode_desc = _REWRITE_MODES[mode_key]
    sec = (selected_section or "").strip()
    user_instr = (instruction or "").strip()
    is_flash = not target_model or target_model == "flash"
    allow_caption_update = mode_key == "restyle" or bool(user_instr)

    constraints = [
        f"Mode ({mode_key}): {mode_desc}",
        "Preserve exact bracketed section tags and order." if keep_structure else "You may refine section tags/order if it improves the song.",
        (
            "Strictly match line count and each line's annotated unit count (// N字 or // Nsyl, within ±1), keep natural end-rhyme positions, and OMIT all // annotations from your output."
            if match_syllables
            else "Prioritize natural phrasing and imagery over strict syllable counts."
        ),
    ]
    if sec:
        pos_hint = f" (section #{selected_section_index + 1})" if selected_section_index >= 0 else ""
        constraints.append(
            f'PARTIAL REWRITE ONLY: rewrite ONLY the section matching "{sec}"{pos_hint}. '
            "Return ONLY that rewritten section starting with its bracketed tag, matching the surrounding lyrics' voice, tense, and metaphor."
        )
    if target_lang:
        constraints.append(f'Target language: "{target_lang}". Write singable lyrics in this language.')
    else:
        constraints.append("Keep the same language as the original lyrics.")

    tag_rule = (
        "bracketed section tags with concise arrangement cues after a dash are allowed, e.g. [Verse 1 - Warm Male Vocal], [Chorus - Full Band]"
        if is_flash
        else "plain bracketed section tags ONLY without extra dashes or cues, e.g. [Intro], [Verse], [Pre-Chorus], [Chorus], [Bridge], [Outro]"
    )
    line_len_rule = (
        "keep one singable phrase per line matching the original line's annotated length, blank line between sections"
        if match_syllables
        else "one singable phrase per line (English 6-10 syllables, Chinese 6-14 chars), balanced line lengths within each section, blank line between sections"
    )
    rewrite_rules = (
        "Rewrite quality rules:\n"
        "(1) anti-AI-slop: anchor on concrete imagery; avoid empty clichés (e.g. neon skies, electric hearts, endless dreams / 霓虹、星辰大海、破碎的梦);\n"
        f"(2) {tag_rule};\n"
        "(3) instrumental-only sections have no sung lines; write out repeated [Chorus] lyrics in full each time;\n"
        f"(4) {line_len_rule};\n"
        "(5) backing vocals/ad-libs in parentheses like (oh yeah); no numbering, emoji, markdown, or // count annotations;\n"
        "(6) caption + lyrics together MUST be under 4096 characters."
    )
    caption_spec = (
        '- "caption": optional updated English style caption string (120-450 chars, concrete genre/voice/instruments/mood/texture, no artist names/BPM/key) ONLY if musical style actually changed, otherwise "".'
        if allow_caption_update
        else '- "caption": must be "" (do not modify the existing musical style caption).'
    )
    notes_lang = "English" if (ui_language or "").lower().startswith("en") else "Chinese"

    sys_prompt = (
        f"You are an expert lyricist and vocal adapter for ACE Music ({target_model or 'flash'}). "
        "Rewrite the provided lyrics according to the instructions and return ONLY a valid JSON object with keys:\n"
        '- "lyrics": string (rewritten lyrics; or ONLY the target section if partial rewrite is requested).\n'
        f"{caption_spec}\n"
        '- "language": ISO 2-letter code like "zh", "en", "ja", "ko".\n'
        f'- "notes": short 1-sentence {notes_lang} note explaining the key change made.\n\n'
        "Rewrite constraints:\n- " + "\n- ".join(constraints) + "\n\n"
        f"{rewrite_rules}\nOutput raw JSON only."
    )

    display_src = _annotate_syllable_guide(src) if (match_syllables and not sec) else src
    user_msg = f"Original lyrics:\n{display_src}"
    if style_hint.strip():
        user_msg += f"\n\nExisting style/caption:\n{style_hint.strip()[:500]}"
    if sec:
        pos_hint = f" (section #{selected_section_index + 1})" if selected_section_index >= 0 else ""
        user_msg += f"\n\nSection to rewrite ONLY: {sec}{pos_hint}"
        sec_text = (selected_section_text or "").strip()
        if sec_text:
            annotated_sec = _annotate_syllable_guide(sec_text) if match_syllables else sec_text
            user_msg += f"\nTarget section text:\n{annotated_sec}"
    if user_instr:
        user_msg += f"\n\nUser instruction: {user_instr[:600]}"
    struct = _structure_hint(duration_sec=duration_sec, bpm_hint=bpm_hint)
    if struct:
        user_msg += f"\n\n{struct}"

    max_tokens = min(4096, max(2560, len(src) * 2 + 1024))
    temp = _REWRITE_TEMPS.get(mode_key, 0.7)
    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=max_tokens, timeout=90, temperature=temp)
    parsed = extract_json_object(raw)
    out_lyrics = _clean_lyrics(str(parsed.get("lyrics") or ""), instrumental=False, target_model=target_model)
    if not out_lyrics:
        raise ValueError("模型未返回有效歌词，请重试")
    if sec:
        out_lyrics = _extract_single_section(out_lyrics, sec, selected_section_index)
    out_caption = str(parsed.get("caption") or "").strip() if allow_caption_update else ""
    budget_cap = out_caption or style_hint.strip()
    _, out_lyrics = _trim_to_budget(budget_cap, out_lyrics)
    return {
        "ok": True,
        "lyrics": out_lyrics,
        "caption": out_caption,
        "language": str(parsed.get("language") or target_lang or "").strip(),
        "notes": str(parsed.get("notes") or "").strip(),
        "section": sec,
        "model": prof["model"],
    }


def format_lyrics_for_model(out_dir: Path, lyrics: str, target_model: str = "flash") -> dict:
    src = (lyrics or "").strip()
    if not src:
        raise ValueError("请先输入或上传歌词")
    if len(src) > 8000:
        raise ValueError("歌词过长，请精简至 8000 字符以内")
    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 辅助模型")

    is_flash = not target_model or target_model == "flash"
    tag_guide = (
        "Use standard English bracketed section tags on their own lines, such as "
        "[Intro], [Verse], [Pre-Chorus], [Chorus], [Bridge], [Outro], [Instrumental]"
        + (" (brief arrangement cues like [Chorus - Full Band] are allowed)." if is_flash else " (plain tags without extra dashes).")
    )
    sys_prompt = (
        f"You are a lyrics formatter for ACE Music ({target_model or 'flash'}). "
        "Add model-recognized section tags and clean line breaks to the user's lyrics. "
        "STRICT RULE: Do NOT rewrite, translate, add, or delete any sung lyric words. "
        "Only add section tags based on structure and repeated choruses, separate sections with a blank line, "
        f"and remove any leftover timestamps or credit lines. {tag_guide}\n"
        'Return ONLY a valid JSON object: {"lyrics": "..."}.'
    )
    raw = _chat_completion(prof, sys_prompt, src, max_tokens=2048, timeout=60)
    parsed = extract_json_object(raw)
    out = _clean_lyrics(str(parsed.get("lyrics") or ""), instrumental=False, target_model=target_model)
    if not out:
        raise ValueError("模型未返回有效歌词")
    return {"ok": True, "lyrics": out, "model": prof["model"]}


def _sanitize_pronunciation_rules(raw_rules, lyrics: str, existing_keys: set[str]) -> list[dict]:
    if not isinstance(raw_rules, list):
        return []
    plain = re.sub(r"\[[^\]]*\]", "", lyrics or "")
    seen = set(existing_keys or ())
    out = []
    for item in raw_rules:
        if not isinstance(item, dict):
            continue
        src = str(item.get("from") or "").strip()
        dst = str(item.get("to") or "").strip()
        reason = str(item.get("reason") or "").strip()[:40]
        if not src or not dst or src == dst or len(src) != len(dst):
            continue
        if not (1 <= len(src) <= 6) or "[" in src or "]" in src or "\n" in src or "\r" in src:
            continue
        if src not in plain or src in seen:
            continue
        seen.add(src)
        out.append({"from": src, "to": dst, "reason": reason})
        if len(out) >= 30:
            break
    return out


def suggest_pronunciation_rules(out_dir: Path, lyrics: str, existing_keys=None) -> dict:
    src = (lyrics or "").strip()
    if not src:
        raise ValueError("请先输入或上传歌词")
    if len(src) > 8000:
        raise ValueError("歌词过长，请精简至 8000 字符以内")
    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 辅助模型")

    existing = {str(k).strip() for k in (existing_keys or []) if str(k).strip()}
    sys_prompt = (
        "You are a Mandarin pronunciation checker for AI singing models (YuE2 / ACE Music Flash). "
        "Identify Chinese polyphone words (多音字词) and rare/literary characters (生僻字/古风词) "
        "in the given lyrics that a singing model might mispronounce.\n"
        "STRICT RULES:\n"
        "1. Return 2-4 character word phrases whenever possible (avoid single characters so other contexts are not broken).\n"
        "2. Replace ONLY the risky character(s) with common single-pronunciation homophones of the EXACT same tone and syllable.\n"
        "3. Keep `from` and `to` the EXACT same character length.\n"
        "4. Skip section tags like [Verse], [Chorus], and skip any phrase already in the existing rules list.\n"
        "5. Do NOT include ordinary words the model already sings clearly.\n"
        'Return ONLY valid JSON: {"rules": [{"from": "重逢", "to": "虫逢", "reason": "重读chóng"}]}. '
        'If none are needed, return {"rules": []}.'
    )
    user_msg = src
    if existing:
        sample = "、".join(sorted(existing)[:80])
        user_msg = f"{src}\n\n已存在规则（请勿重复返回）：{sample}"
    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=1024, timeout=60, temperature=0.2)
    parsed = extract_json_object(raw)
    rules = _sanitize_pronunciation_rules(parsed.get("rules"), src, existing)
    return {"ok": True, "rules": rules, "model": prof["model"]}


def optimize_prompts(
    out_dir: Path,
    caption: str = "",
    lyrics: str = "",
    target: str = "caption",
    target_model: str = "flash",
) -> dict:
    """Optimize style caption and/or lyrics section tags for cleaner, drier vocals."""
    cap = (caption or "").strip()
    lyr = (lyrics or "").strip()
    mode = (target or "caption").strip().lower()
    if mode not in ("caption", "lyrics", "both"):
        raise ValueError(f"不支持的优化目标: {mode}")
    if mode in ("caption", "both") and not cap:
        raise ValueError("请先输入风格描述")
    if mode in ("lyrics", "both") and not lyr:
        raise ValueError("请先输入或上传歌词")
    if len(cap) > 4000 or len(lyr) > 8000:
        raise ValueError("输入内容过长，请适当精简后再试")

    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 辅助模型")

    if mode == "caption":
        sys_prompt = (
            f"You are a prompt engineer for ACE Music ({target_model or 'flash'}). "
            "Optimize the user's style caption to produce cleaner, more natural, less metallic/plastic vocals.\n"
            "Rules:\n"
            "1. Fix typos, duplicated words, and malformed tags (e.g. 'ThisVerse', 'has has').\n"
            "2. Keep the original genre, language, mood, tempo feel, instruments, vocal gender, and any LoRA trigger words (like 'hoppouai').\n"
            "3. Replace vague/wet/over-airy cues (such as 'dreamy texture', 'airy feel', 'heavy reverb', 'reverberant', 'breathy') "
            "with dry, close-mic, focused chest/mixed-voice cues, tight low-mid clarity, and smooth natural sibilance.\n"
            "4. Keep the result concise, cohesive, and in the same language style as the input (prefer English for ACE Music).\n"
            '5. Return ONLY a valid JSON object: {"caption": "...", "summary": "简短中文说明改了什么"}.'
        )
        user_msg = cap
    elif mode == "lyrics":
        sys_prompt = (
            f"You are a vocal-tag optimizer for ACE Music ({target_model or 'flash'}). "
            "Optimize ONLY the bracketed section/arrangement/vocal cue lines (e.g. [Verse 1 - ...], [Chorus - ...]) inside the lyrics.\n"
            "STRICT RULES:\n"
            "1. Do NOT change, translate, add, delete, or reorder ANY sung lyric line or word.\n"
            "2. Remove or replace cues that trigger wet reverb tails, white-noise breathiness, or outro artifacts "
            "(e.g. 'Reverberant', 'Breathy', 'Airy', 'Wordless Vocal Ad-libs') with dry, close-mic, focused, supported vocal cues "
            "(e.g. 'Dry Close-Mic Clear Vocal', 'Supported Chest-Mixed Belt', 'Soft Hum').\n"
            "3. If a section tag has no dash cues, add brief, natural dry/vocal-support cues appropriate to its section.\n"
            '4. Return ONLY a valid JSON object: {"lyrics": "...", "summary": "简短中文说明改了什么"}.'
        )
        user_msg = lyr
    else:
        sys_prompt = (
            f"You are a prompt engineer for ACE Music ({target_model or 'flash'}). "
            "Optimize the style caption AND ONLY the bracketed section tags in lyrics for cleaner, drier, more natural vocals.\n"
            "STRICT RULES:\n"
            "1. Fix typos/duplicates in caption; keep genre, instruments, mood, vocal gender, and LoRA triggers.\n"
            "2. Replace wet/airy/breathy cues ('dreamy', 'airy', 'reverberant', 'breathy', 'Wordless Vocal Ad-libs') "
            "with dry, close-mic, focused, supported vocal cues and smooth natural sibilance.\n"
            "3. Do NOT change, translate, add, or delete ANY sung lyric line or word.\n"
            '4. Return ONLY a valid JSON object: {"caption": "...", "lyrics": "...", "summary": "简短中文说明改了什么"}.'
        )
        user_msg = json.dumps({"caption": cap, "lyrics": lyr}, ensure_ascii=False)

    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=2048, timeout=60)
    parsed = extract_json_object(raw)
    out_cap = str(parsed.get("caption") or "").strip() if mode in ("caption", "both") else cap
    out_lyr = (
        _clean_lyrics(str(parsed.get("lyrics") or ""), instrumental=False, target_model=target_model)
        if mode in ("lyrics", "both")
        else lyr
    )
    if mode in ("caption", "both") and not out_cap:
        raise ValueError("模型未返回有效风格描述")
    if mode in ("lyrics", "both") and not out_lyr:
        raise ValueError("模型未返回有效歌词标签")
    summary = str(parsed.get("summary") or "").strip()[:120]
    return {"ok": True, "caption": out_cap, "lyrics": out_lyr, "summary": summary, "model": prof["model"]}


_BRACKET_TAG_LINE_RE = re.compile(r"^\s*\[[^\r\n\[\]]+\]\s*$")


def _extract_section_tag_lines(lyrics: str) -> list[tuple[int, str]]:
    return [(i, line.strip()) for i, line in enumerate(lyrics.splitlines()) if _BRACKET_TAG_LINE_RE.match(line)]


def _apply_section_tag_lines(lyrics: str, tag_positions: list[tuple[int, str]], new_tags: list) -> str:
    if not isinstance(new_tags, list) or len(new_tags) != len(tag_positions):
        return lyrics
    lines = lyrics.splitlines()
    for (idx, orig), raw_tag in zip(tag_positions, new_tags):
        cand = str(raw_tag or "").strip()
        lines[idx] = cand if _BRACKET_TAG_LINE_RE.match(cand) else orig
    return "\n".join(lines)


def rewrite_style_prompt(
    out_dir: Path,
    caption: str = "",
    lyrics: str = "",
    options=None,
    sync_lyrics: bool = False,
    target_model: str = "flash",
) -> dict:
    """Rewrite or generate style caption (and optional lyrics vocal tags) per user-selected style dimensions."""
    cap = (caption or "").strip()
    lyr = (lyrics or "").strip()
    opts = options if isinstance(options, dict) else {}

    def _clean_val(key: str, max_len: int = 120) -> str:
        return str(opts.get(key) or "").strip()[:max_len]

    singer = _clean_val("singer")
    traits_raw = opts.get("vocal_traits")
    vocal_traits = [str(x).strip()[:60] for x in traits_raw if str(x).strip()][:3] if isinstance(traits_raw, list) else []
    genre = _clean_val("genre")
    sub_genre = _clean_val("sub_genre")
    mood = _clean_val("mood")
    vocal_space = _clean_val("vocal_space")
    arrangement = _clean_val("arrangement")
    tempo = _clean_val("tempo")
    era = _clean_val("era")
    custom_note = _clean_val("custom_note", 300)

    if not any([singer, vocal_traits, genre, sub_genre, mood, vocal_space, arrangement, tempo, era, custom_note]):
        raise ValueError("请至少选择一项风格或演唱者调整，或填写补充要求")
    if len(cap) > 4000 or len(lyr) > 8000:
        raise ValueError("输入内容过长，请适当精简后再试")

    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 辅助模型")

    is_instrumental = "instrumental" in singer.lower()
    is_flash = (target_model or "flash") == "flash"
    tag_positions = _extract_section_tag_lines(lyr) if (sync_lyrics and is_flash and lyr and not is_instrumental) else []
    do_sync_lyrics = bool(tag_positions)

    directives = []
    if singer:
        directives.append(f"- Singer / Vocalist: {singer}")
    if vocal_traits and not is_instrumental:
        directives.append(f"- Vocal Timbre & Technique: {', '.join(vocal_traits)}")
    if genre and sub_genre and sub_genre != genre:
        directives.append(f"- Primary Genre: {genre}; Fusion Sub-Genre: {sub_genre}")
    elif genre:
        directives.append(f"- Genre / Style: {genre}")
    elif sub_genre:
        directives.append(f"- Genre / Style: {sub_genre}")
    if mood:
        directives.append(f"- Mood / Atmosphere: {mood}")
    if vocal_space:
        directives.append(f"- Vocal Space / Mix Texture: {vocal_space}")
    if arrangement:
        directives.append(f"- Arrangement / Instrumentation: {arrangement}")
    if tempo:
        directives.append(f"- Tempo / Groove Feel: {tempo}")
    if era:
        directives.append(f"- Era / Production Style: {era}")
    if custom_note:
        directives.append(f"- Additional User Note: {custom_note}")

    base_rules = (
        f"You are an expert music prompt engineer for ACE Music ({target_model or 'flash'}).\n"
        "Task: Rewrite the existing style caption (or create a fresh one if empty) to accurately reflect the requested style/vocal changes.\n"
        "STRICT RULES:\n"
        "1. Preserve any existing LoRA trigger words (such as 'hoppouai') at the beginning of the caption.\n"
        "2. Keep unspecified dimensions from the existing caption intact; ONLY replace or add what the requested changes specify.\n"
        "3. Do NOT add choir, group chorus, or backing-vocal ensemble cues unless explicitly asked in Additional User Note.\n"
        "4. Write concise, cohesive, natural English music production terms that ACE Music follows reliably (avoid typos, duplicated words, or muddy contradictions).\n"
    )
    if do_sync_lyrics:
        # Only pass bracketed tag lines so the LLM can never alter or misspell sung lyric lines.
        sys_prompt = (
            base_rules
            + f"5. Also update ONLY the {len(tag_positions)} bracketed section/vocal cue tags in section_tags (e.g. [Verse 1 - ...], [Chorus - ...]) to match the new singer, style, and vocal space.\n"
            + f"6. section_tags MUST be a JSON array of EXACTLY {len(tag_positions)} bracketed strings in the same order.\n"
            + '7. Return ONLY a valid JSON object: {"caption": "...", "section_tags": ["[Verse - ...]", ...], "summary": "简短中文说明改成了什么风格/唱法"}.'
        )
        user_msg = json.dumps(
            {"existing_caption": cap, "requested_changes": directives, "section_tags": [t for _, t in tag_positions]},
            ensure_ascii=False,
        )
    else:
        sys_prompt = (
            base_rules
            + '5. Return ONLY a valid JSON object: {"caption": "...", "summary": "简短中文说明改成了什么风格/唱法"}.'
        )
        user_msg = json.dumps(
            {"existing_caption": cap, "requested_changes": directives},
            ensure_ascii=False,
        )

    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=2048, timeout=60)
    parsed = extract_json_object(raw)
    out_cap = str(parsed.get("caption") or "").strip()
    if not out_cap:
        raise ValueError("模型未返回有效风格描述")
    out_lyr = _apply_section_tag_lines(lyr, tag_positions, parsed.get("section_tags")) if do_sync_lyrics else lyr
    summary = str(parsed.get("summary") or "").strip()[:120]
    return {"ok": True, "caption": out_cap, "lyrics": out_lyr, "summary": summary, "model": prof["model"]}


def read_style_cache(vdir: Path) -> dict:
    p = vdir / "style-cache.json"
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


_ABC_KEY_MODE_MAP = {
    "maj": "major", "major": "major",
    "m": "minor", "min": "minor", "minor": "minor",
    "dor": "dorian", "phr": "phrygian", "lyd": "lydian", "mix": "mixolydian",
    "aeo": "minor", "loc": "locrian",
}


def _normalize_abc_key(raw: str) -> str:
    s = (raw or "").strip().split()[0] if (raw or "").strip() else ""
    m = re.match(r"^([A-G][#b]?)(major|minor|maj|min|dor|phr|lyd|mix|aeo|loc|m)?$", s, re.I)
    if not m:
        return (raw or "").strip()
    tonic = m.group(1)[0].upper() + (m.group(1)[1:] if len(m.group(1)) > 1 else "")
    mode = _ABC_KEY_MODE_MAP.get((m.group(2) or "major").lower(), "major")
    return f"{tonic} {mode}"


def parse_abc_metadata(abc: str) -> dict:
    """Extract deterministic BPM, key, meter, sections, and vocal range hint from SheetSage2 ABC."""
    text = (abc or "").strip()
    if not text:
        return {}
    bpm = None
    keyscale = ""
    timesig = ""
    sections = []
    vocal_notes = 0
    vocal_rests = 0
    vocal_midis = []
    cur_voice = ""
    letter_semi = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("%") and not line.startswith("%%"):
            sec = line.lstrip("%").strip()
            if sec and (not sections or sections[-1].lower() != sec.lower()):
                sections.append(sec)
            continue
        if line.startswith("Q:") and bpm is None:
            m = re.search(r"=\s*(\d+(?:\.\d+)?)", line)
            if not m:
                m = re.search(r"Q:\s*(\d+(?:\.\d+)?)", line)
            if m:
                bpm = _sanitize_bpm(float(m.group(1)))
            continue
        if line.startswith("M:") and not timesig:
            val = line[2:].strip().split()[0]
            if val:
                timesig = "4/4" if val == "C" else ("2/2" if val == "C|" else val)
            continue
        if line.startswith("K:") and not keyscale:
            keyscale = _normalize_abc_key(line[2:].strip())
            continue
        if line.startswith("V:"):
            cur_voice = line[2:].strip().split()[0].lower()
            continue
        if line.startswith(("X:", "T:", "L:", "W:", "w:", "%%")):
            continue
        if cur_voice == "vocal":
            # Strip quoted chord symbols and inline [K:]/[M:] tags.
            cleaned = re.sub(r'"[^"]*"', "", line)
            cleaned = re.sub(r"\[[A-Za-z]:[^\]]*\]", "", cleaned)
            for tok in re.finditer(r"([_^=]?[A-Ga-gz])([,']*)", cleaned):
                pitch, octs = tok.group(1), tok.group(2)
                ch = pitch[-1]
                if ch == "z":
                    vocal_rests += 1
                    continue
                vocal_notes += 1
                base = 60 if ch.isupper() else 72
                midi = base + letter_semi[ch.upper()]
                if pitch[0] == "^":
                    midi += 1
                elif pitch[0] == "_":
                    midi -= 1
                midi += octs.count("'") * 12 - octs.count(",") * 12
                if 36 <= midi <= 96:
                    vocal_midis.append(midi)

    total_v = vocal_notes + vocal_rests
    has_vocal = vocal_notes >= 4 if total_v else None
    vocal_range = ""
    if has_vocal and vocal_midis:
        median = sorted(vocal_midis)[len(vocal_midis) // 2]
        if median >= 66:
            vocal_range = "high / female-leaning register"
        elif median <= 57:
            vocal_range = "low / male-leaning register"
        else:
            vocal_range = "mid / tenor-alto register"

    return {
        "bpm": bpm,
        "keyscale": keyscale,
        "timesignature": timesig,
        "sections": sections[:20],
        "hasVocal": has_vocal,
        "vocalRange": vocal_range,
    }


def _probe_audio_tags(audio_path: Path) -> dict:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe or not audio_path or not audio_path.is_file():
        return {}
    try:
        proc = subprocess.run(
            [ffprobe, "-v", "quiet", "-print_format", "json", "-show_format", str(audio_path)],
            capture_output=True,
            timeout=10,
        )
        if proc.returncode != 0:
            return {}
        data = json.loads(proc.stdout.decode("utf-8", errors="replace") or "{}")
        fmt = data.get("format") or {}
        tags = {str(k).lower(): str(v).strip() for k, v in (fmt.get("tags") or {}).items() if str(v).strip()}
        dur = float(fmt["duration"]) if fmt.get("duration") else None
        out = {"durationSec": round(dur, 2) if dur else None}
        if tags.get("genre"):
            out["tagGenre"] = tags["genre"]
        bpm_raw = tags.get("bpm") or tags.get("tbpm")
        if bpm_raw:
            try:
                out["tagBpm"] = _sanitize_bpm(float(re.findall(r"\d+(?:\.\d+)?", bpm_raw)[0]))
            except Exception:
                pass
        if tags.get("lyrics") or tags.get("unsyncedlyrics"):
            out["embeddedLyrics"] = (tags.get("lyrics") or tags.get("unsyncedlyrics"))[:4000]
        return out
    except Exception:
        return {}


def _extract_acoustic_features(audio_path: Path) -> dict:
    """Compute lightweight energy arc, smart chorus segments, low-end ratio, and brightness via ffmpeg + numpy."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg or not audio_path or not audio_path.is_file():
        return {}
    try:
        import numpy as np
    except Exception:
        return {}
    sr = 16000
    try:
        proc = subprocess.run(
            [ffmpeg, "-v", "error", "-i", str(audio_path), "-t", "420", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
            capture_output=True,
            timeout=25,
        )
        if proc.returncode != 0 or not proc.stdout:
            return {}
        samples = np.frombuffer(proc.stdout, dtype=np.float32)
        if samples.size < sr * 2:
            return {}
        dur = samples.size / sr
        sec_count = max(1, int(dur))
        trimmed = samples[: sec_count * sr].reshape(sec_count, sr)
        rms = np.sqrt(np.mean(trimmed ** 2, axis=1) + 1e-12)
        db = 20.0 * np.log10(np.maximum(rms, 1e-6))
        p95 = float(np.percentile(db, 95))
        p20 = float(np.percentile(db, 20))
        dyn_db = round(max(0.0, p95 - p20), 1)

        # Pick 3 representative windows for long songs: opening/verse, peak chorus, bridge/outro.
        peak_win = min(35, max(10, int(dur * 0.2)))
        if sec_count > peak_win + 10:
            kernel = np.ones(peak_win) / peak_win
            mov = np.convolve(rms, kernel, mode="valid")
            # Avoid picking the very first 10 seconds if song is long enough.
            search_start = min(12, len(mov) - 1)
            peak_start = int(np.argmax(mov[search_start:])) + search_start
        else:
            peak_start = 0
        open_start = min(5, max(0, sec_count - 20))
        late_start = max(0, min(sec_count - 20, int(dur * 0.72)))
        raw_segs = [
            (float(open_start), float(min(dur, open_start + 20))),
            (float(peak_start), float(min(dur, peak_start + peak_win))),
            (float(late_start), float(min(dur, late_start + 20))),
        ]
        # Merge overlapping segments cleanly.
        merged = []
        for s, e in sorted(raw_segs):
            if merged and s <= merged[-1][1] + 2:
                merged[-1] = (merged[-1][0], max(merged[-1][1], e))
            else:
                merged.append((round(s, 1), round(e, 1)))

        # Spectrum snapshot from the peak window (up to 30s).
        spec_seg = samples[int(peak_start * sr) : int(min(dur, peak_start + 30) * sr)]
        if spec_seg.size >= 4096:
            mag = np.abs(np.fft.rfft(spec_seg[: min(spec_seg.size, sr * 12)]))
            freqs = np.fft.rfftfreq(min(spec_seg.size, sr * 12), d=1.0 / sr)
            power = mag ** 2
            total_p = float(np.sum(power) + 1e-12)
            low_ratio = round(float(np.sum(power[freqs < 200.0]) / total_p), 3)
            centroid = round(float(np.sum(freqs * mag) / (np.sum(mag) + 1e-12)), 0)
        else:
            low_ratio = None
            centroid = None

        # Energy arc description.
        first_q = float(np.mean(rms[: max(1, sec_count // 4)]))
        mid_q = float(np.mean(rms[max(0, sec_count // 4) : max(1, (sec_count * 3) // 4)]))
        last_q = float(np.mean(rms[max(0, (sec_count * 3) // 4) :]))
        if first_q < mid_q * 0.72 and dyn_db >= 6.0:
            arc = "gentle intro building into fuller chorus"
        elif last_q > mid_q * 1.15:
            arc = "rising climax toward the outro"
        elif dyn_db < 4.5:
            arc = "consistent dense loudness throughout"
        else:
            arc = "balanced verse-chorus dynamic contrast"

        return {
            "durationSec": round(dur, 2),
            "peakRange": [round(float(peak_start), 1), round(float(min(dur, peak_start + peak_win)), 1)],
            "smartSegments": merged,
            "dynamicRangeDb": dyn_db,
            "lowEndRatio": low_ratio,
            "brightnessHz": centroid,
            "energyArc": arc,
        }
    except Exception:
        return {}


def analyze_local_features(audio_path: Path = None, abc: str = "") -> dict:
    """Zero-model L1 analysis combining SheetSage2 ABC, embedded tags, and acoustic features."""
    abc_meta = parse_abc_metadata(abc)
    tags = _probe_audio_tags(audio_path) if audio_path else {}
    acoustics = _extract_acoustic_features(audio_path) if audio_path else {}
    bpm = abc_meta.get("bpm") or tags.get("tagBpm")
    keyscale = abc_meta.get("keyscale") or ""
    timesig = abc_meta.get("timesignature") or ""
    sections = abc_meta.get("sections") or []
    parts = []
    if tags.get("tagGenre"):
        parts.append(tags["tagGenre"])
    if abc_meta.get("hasVocal") is False:
        parts.append("纯音乐")
    elif abc_meta.get("hasVocal") is True:
        vr = abc_meta.get("vocalRange") or ""
        parts.append("高音区人声" if "high" in vr else ("低音区人声" if "low" in vr else "人声"))
    if bpm:
        parts.append(f"{bpm} BPM")
    if keyscale:
        parts.append(keyscale)
    if timesig:
        parts.append(timesig)
    return {
        "bpm": bpm,
        "keyscale": keyscale,
        "timesignature": timesig,
        "sections": sections,
        "hasVocal": abc_meta.get("hasVocal"),
        "vocalRange": abc_meta.get("vocalRange") or "",
        "durationSec": acoustics.get("durationSec") or tags.get("durationSec"),
        "tagGenre": tags.get("tagGenre") or "",
        "embeddedLyrics": tags.get("embeddedLyrics") or "",
        "peakRange": acoustics.get("peakRange"),
        "smartSegments": acoustics.get("smartSegments") or [],
        "dynamicRangeDb": acoustics.get("dynamicRangeDb"),
        "lowEndRatio": acoustics.get("lowEndRatio"),
        "brightnessHz": acoustics.get("brightnessHz"),
        "energyArc": acoustics.get("energyArc") or "",
        "summary": " · ".join(parts),
    }


def _format_local_report(local: dict) -> str:
    lines = []
    if local.get("durationSec"):
        lines.append(f"- Duration: {local['durationSec']}s")
    if local.get("bpm"):
        lines.append(f"- BPM (ground truth): {local['bpm']}")
    if local.get("keyscale"):
        lines.append(f"- Key (ground truth): {local['keyscale']}")
    if local.get("timesignature"):
        lines.append(f"- Time signature: {local['timesignature']}")
    if local.get("hasVocal") is False:
        lines.append("- Vocals: instrumental (no vocal melody detected in score)")
    elif local.get("hasVocal") is True:
        lines.append(f"- Vocals: present ({local.get('vocalRange') or 'unknown register'})")
    if local.get("sections"):
        lines.append(f"- Detected sections: {' -> '.join(local['sections'])}")
    if local.get("tagGenre"):
        lines.append(f"- Embedded file genre tag: {local['tagGenre']}")
    if local.get("dynamicRangeDb") is not None:
        lines.append(f"- Dynamic range (p95-p20): {local['dynamicRangeDb']} dB")
    if local.get("lowEndRatio") is not None:
        lines.append(f"- Sub/bass energy ratio (<200Hz): {local['lowEndRatio']}")
    if local.get("brightnessHz") is not None:
        lines.append(f"- Spectral brightness centroid: {int(local['brightnessHz'])} Hz")
    if local.get("energyArc"):
        lines.append(f"- Energy arc: {local['energyArc']}")
    if local.get("peakRange"):
        lines.append(f"- Peak chorus region: {local['peakRange'][0]}s - {local['peakRange'][1]}s")
    return "\n".join(lines) or "- No deterministic features available."


def _prepare_audio_snippet_b64(audio_path: Path, duration_sec: float = None, smart_segments: list = None) -> tuple[str, str, str]:
    """Encode full stereo song (<=210s) or stitched smart multi-segments (>210s) for audio LLMs."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
            tmp_mp3 = Path(tf.name)
        try:
            use_segments = (duration_sec and duration_sec > 210 and smart_segments)
            if use_segments:
                # Stitch opening/verse + peak chorus + bridge/outro in stereo.
                parts = []
                labels = []
                for idx, (s, e) in enumerate(smart_segments[:3]):
                    parts.append(f"[0:a]atrim=start={s}:end={e},asetpts=PTS-STARTPTS[a{idx}]")
                    labels.append(f"[a{idx}]")
                fc = ";".join(parts) + f";{''.join(labels)}concat=n={len(labels)}:v=0:a=1[out]"
                cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-filter_complex", fc, "-map", "[out]", "-ac", "2", "-b:a", "48k", str(tmp_mp3)]
                coverage = f"smart_segments:{len(labels)}"
            else:
                cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-ac", "2", "-b:a", "48k", str(tmp_mp3)]
                coverage = "full_stereo"
            proc = subprocess.run(cmd, capture_output=True, timeout=45)
            # If full stereo file is too large (>3.2MB), re-encode at 32k mono/stereo fallback.
            if proc.returncode == 0 and tmp_mp3.is_file() and tmp_mp3.stat().st_size > 3.2 * 1024 * 1024:
                proc = subprocess.run(
                    [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-ac", "2", "-b:a", "32k", str(tmp_mp3)],
                    capture_output=True,
                    timeout=45,
                )
                coverage = "full_stereo_32k"
            if proc.returncode == 0 and tmp_mp3.is_file() and tmp_mp3.stat().st_size > 0:
                return base64.b64encode(tmp_mp3.read_bytes()).decode("ascii"), "mp3", coverage
        finally:
            try:
                tmp_mp3.unlink(missing_ok=True)
            except Exception:
                pass
    raw = audio_path.read_bytes()
    if len(raw) > 8 * 1024 * 1024:
        raise RuntimeError("音频文件过大且系统未安装 ffmpeg，无法压缩切片进行风格反推")
    ext = audio_path.suffix.lstrip(".").lower()
    fmt = ext if ext in ("mp3", "wav") else "mp3"
    return base64.b64encode(raw).decode("ascii"), fmt, "raw"


def _merge_analysis_result(parsed: dict, local: dict, prof_model: str, source: str, note: str = "", coverage: str = "") -> dict:
    caption = str(parsed.get("caption") or "").strip()
    if not caption:
        raise RuntimeError("未能从模型返回中解析出风格描述")
    raw_sections = parsed.get("sections")
    sections = []
    if isinstance(raw_sections, list):
        sections = [str(s).strip() for s in raw_sections if str(s).strip()][:24]
    if not sections and local.get("sections"):
        sections = [f"[{s}]" for s in local["sections"]]
    tags = parsed.get("tags") if isinstance(parsed.get("tags"), dict) else {}
    # Single source of truth: deterministic SheetSage2 values override LLM guesses.
    bpm = local.get("bpm") or _sanitize_bpm(parsed.get("bpm"))
    keyscale = local.get("keyscale") or str(parsed.get("keyscale") or "").strip()
    timesig = local.get("timesignature") or str(parsed.get("timesignature") or "").strip()
    return {
        "ok": True,
        "source": source,
        "coverage": coverage,
        "note": note,
        "caption": caption,
        "plan_caption": str(parsed.get("plan_caption") or "").strip(),
        "summary": str(parsed.get("summary") or "").strip() or local.get("summary") or "",
        "language": str(parsed.get("language") or "").strip(),
        "bpm": bpm,
        "keyscale": keyscale,
        "timesignature": timesig,
        "hasVocal": local.get("hasVocal") if local.get("hasVocal") is not None else parsed.get("hasVocal"),
        "vocalRange": local.get("vocalRange") or "",
        "energyArc": local.get("energyArc") or "",
        "sections": sections,
        "tags": {
            "genre": str(tags.get("genre") or "").strip(),
            "vocal": str(tags.get("vocal") or "").strip(),
            "instruments": str(tags.get("instruments") or "").strip(),
            "mood": str(tags.get("mood") or "").strip(),
        },
        "lyrics": str(parsed.get("lyrics") or "").strip() or local.get("embeddedLyrics") or "",
        "model": prof_model,
        "updated": int(time.time()),
    }


def _run_text_fallback_analysis(prof: dict, local: dict, note: str = "") -> dict:
    report = _format_local_report(local)
    sys_prompt = (
        "You are an expert musicologist writing cover-style prompts for ACE Music V1 Flash. "
        "You cannot hear the raw audio directly; infer the most plausible, faithful arrangement and style caption "
        "strictly from the provided deterministic music theory and acoustic feature measurements. "
        "Output ONLY a JSON object with keys:\n"
        '- "caption": English sonic description (150-420 chars, concrete style, vocal/instrumental direction, mood/energy arc, mix texture; NO BPM or key inside caption; NO artist names).\n'
        '- "plan_caption": concise 1-sentence English arrangement evolution plan.\n'
        '- "summary": short 1-line Chinese summary <= 24 chars, e.g. "流行抒情 · 中音区 · 动态起伏".\n'
        '- "language": ISO 639-1 guess or "".\n'
        '- "tags": {"genre":"", "vocal":"", "instruments":"", "mood":""} (short Chinese words).\n'
        '- "sections": array of bracketed section tags with concise cues matching the detected sections.\n'
        "Output raw JSON only."
    )
    user_text = f"Deterministic music theory & acoustic measurements of the reference song:\n{report}"
    raw = _chat_completion(prof, sys_prompt, user_text, max_tokens=900, timeout=60)
    parsed = extract_json_object(raw)
    return _merge_analysis_result(
        parsed,
        local,
        prof["model"],
        source="llm_text",
        note=note or f"当前模型 {prof['model']} 不支持直接听音频，已基于乐理与声学特征推断（建议配置 Gemini 2.5 Flash / Qwen3.5-Omni 获得最高还原度）",
        coverage="local_features",
    )


def analyze_audio_style(
    out_dir: Path,
    session_id: str,
    audio_path: Path,
    abc: str = "",
    mode: str = "auto",
    extract_lyrics: bool = False,
) -> dict:
    """Analyze reference song using L1 deterministic features + optional L2 native audio LLM (with text fallback)."""
    local = analyze_local_features(audio_path, abc=abc)
    vdir = out_dir / "versions" / session_id
    req_mode = (mode or "auto").strip().lower()

    if req_mode == "local":
        result = {
            "ok": True,
            "source": "local",
            "coverage": "local_only",
            "note": "",
            "caption": "",
            "plan_caption": "",
            "summary": local.get("summary") or "",
            "language": "",
            "bpm": local.get("bpm"),
            "keyscale": local.get("keyscale") or "",
            "timesignature": local.get("timesignature") or "",
            "hasVocal": local.get("hasVocal"),
            "vocalRange": local.get("vocalRange") or "",
            "energyArc": local.get("energyArc") or "",
            "sections": [f"[{s}]" for s in (local.get("sections") or [])],
            "tags": {"genre": local.get("tagGenre") or "", "vocal": "", "instruments": "", "mood": ""},
            "lyrics": local.get("embeddedLyrics") or "",
            "model": "",
            "updated": int(time.time()),
        }
        # Merge into existing style-cache without clobbering a prior AI caption.
        existing = read_style_cache(vdir) if vdir.is_dir() else {}
        if existing.get("caption"):
            merged = dict(existing)
            for k in ("bpm", "keyscale", "timesignature", "hasVocal", "vocalRange", "energyArc"):
                if result.get(k) not in (None, ""):
                    merged[k] = result[k]
            if not merged.get("sections") and result.get("sections"):
                merged["sections"] = result["sections"]
            if vdir.is_dir():
                _atomic_write_json(vdir / "style-cache.json", merged)
            return merged
        if vdir.is_dir():
            _atomic_write_json(vdir / "style-cache.json", result)
        return result

    prof = get_audio_profile(out_dir)
    if not prof:
        return {
            "ok": True,
            "source": "local",
            "coverage": "local_only",
            "note": "尚未配置 AI 辅助模型，仅完成本地乐理与声学分析。可在「设置 → AI 辅助模型」中添加 Gemini / Qwen-Omni 获取完整听感风格。",
            "caption": "",
            "plan_caption": "",
            "summary": local.get("summary") or "",
            "language": "",
            "bpm": local.get("bpm"),
            "keyscale": local.get("keyscale") or "",
            "timesignature": local.get("timesignature") or "",
            "hasVocal": local.get("hasVocal"),
            "vocalRange": local.get("vocalRange") or "",
            "energyArc": local.get("energyArc") or "",
            "sections": [f"[{s}]" for s in (local.get("sections") or [])],
            "tags": {"genre": local.get("tagGenre") or "", "vocal": "", "instruments": "", "mood": ""},
            "lyrics": local.get("embeddedLyrics") or "",
            "model": "",
            "updated": int(time.time()),
        }

    # Explicit text mode or known text-only model (e.g., MiniMax M3, Anthropic).
    if req_mode == "text" or not _supports_direct_audio(prof):
        result = _run_text_fallback_analysis(prof, local)
        if vdir.is_dir():
            _atomic_write_json(vdir / "style-cache.json", result)
        return result

    b64, fmt, coverage = _prepare_audio_snippet_b64(
        audio_path,
        duration_sec=local.get("durationSec"),
        smart_segments=local.get("smartSegments"),
    )
    report = _format_local_report(local)
    lyrics_instr = (
        '- "lyrics": transcribed original lyrics grouped with bracketed section tags (e.g. [Verse 1], [Chorus]), or "" if instrumental.\n'
        if extract_lyrics
        else ""
    )
    sys_prompt = (
        "You are an expert musicologist and producer writing cover-style prompts for ACE Music. "
        "Listen carefully to the FULL provided audio (including chorus/drop/outro) and combine what you hear with the deterministic prior measurements. "
        "Output ONLY a raw JSON object with keys:\n"
        '- "caption": English sonic description (180-450 chars, concrete what-a-listener-hears style, no markdown) '
        "covering (1) specific genre/sub-genre, (2) vocal gender/register/timbre/delivery (or 'instrumental'), "
        "(3) main instruments & groove, (4) mood and verse-to-chorus energy arc, (5) mix/production texture (warm, punchy, wide stereo, reverb, etc.). "
        "NEVER name reference artists; NEVER put BPM or key inside caption.\n"
        '- "plan_caption": concise 1-sentence English arrangement & section progression plan.\n'
        '- "summary": short 1-line Chinese summary <= 24 chars, e.g. "抒情流行 · 女声 · 钢琴弦乐".\n'
        '- "language": ISO 639-1 code of sung lyrics (e.g. "zh", "en", "ja", "ko") or "" if instrumental.\n'
        '- "bpm": integer BPM (30-300) or null (trust the ground-truth prior if provided).\n'
        '- "keyscale": key like "G major", "F# minor" or "" (trust the ground-truth prior if provided).\n'
        '- "timesignature": like "4/4", "3/4", "6/8" or "".\n'
        '- "tags": {"genre":"", "vocal":"", "instruments":"", "mood":""} (concise Chinese tags).\n'
        '- "sections": array of bracketed section tags with concise arrangement cues, e.g. ["[Intro - Soft Piano]", "[Verse 1 - Intimate Vocal]", "[Chorus - Full Band, Stacked Harmonies]"].\n'
        f"{lyrics_instr}"
        "Output raw JSON only."
    )
    audio_data_val = f"data:audio/{fmt};base64,{b64}" if _is_bailian_omni(prof) else b64
    user_content = [
        {"type": "text", "text": f"Analyze this reference song for a faithful cover.\nPrior deterministic measurements:\n{report}"},
        {"type": "input_audio", "input_audio": {"data": audio_data_val, "format": fmt}},
    ]
    try:
        raw = _chat_completion(prof, sys_prompt, user_content, max_tokens=1600 if extract_lyrics else 1000, timeout=110)
        parsed = extract_json_object(raw)
        result = _merge_analysis_result(parsed, local, prof["model"], source="audio_llm", coverage=coverage)
    except Exception as exc:
        if _is_audio_unsupported_error(exc):
            result = _run_text_fallback_analysis(
                prof,
                local,
                note=f"模型 {prof['model']} 不支持音频直传（{str(exc)[:80]}），已自动降级为乐理+声学特征推断",
            )
        else:
            raise
    if vdir.is_dir():
        _atomic_write_json(vdir / "style-cache.json", result)
    return result


def analyze_media_for_song(out_dir: Path, images: list, hint: str = "", target_model: str = "flash") -> dict:
    """Use configured vision LLM to generate a song concept, style caption, and lyrics from images/video frames."""
    prof = get_active_profile(out_dir)
    if not prof:
        raise ValueError("请先在设置中配置并启用支持识图的 LLM（如 GPT-4o / Claude / Gemini / Qwen-VL）")
    clean_imgs = [str(u).strip() for u in (images or []) if isinstance(u, str) and u.strip().startswith("data:image/")][:4]
    if not clean_imgs:
        raise ValueError("未收到有效的图片或视频帧数据")

    sys_prompt = (
        f"You are an imaginative music director and songwriter for ACE Music ({target_model or 'flash'}). "
        "Observe the uploaded photo(s) or video keyframes and compose an original song tailored to the mood, setting, and story. "
        "Return ONLY valid JSON with keys: "
        '"prompt" (1-2 sentence Chinese inspiration description), '
        '"title" (short song title), '
        '"caption" (string), '
        '"lyrics" (string, same language as hint or Chinese), '
        '"language" (ISO 639-1 like zh or en), '
        '"bpm" (integer 30-300 or null), '
        '"keyscale" (prefer C/G/D/F major or A/E/D minor, or "").\n\n'
        f"{_SONGWRITING_RULES}\nOutput raw JSON only."
    )
    user_content = [
        {"type": "text", "text": f"请根据以下画面内容创作一首契合氛围的歌曲。补充主题：{hint or '自由发挥'}"},
        *[{"type": "image_url", "image_url": {"url": u}} for u in clean_imgs],
    ]
    raw = _chat_completion(prof, sys_prompt, user_content, max_tokens=1600, timeout=75)
    obj = extract_json_object(raw)
    caption = str(obj.get("caption") or "").strip()
    lyrics = _clean_lyrics(str(obj.get("lyrics") or ""), instrumental=False, target_model=target_model)
    caption, lyrics = _trim_to_budget(caption, lyrics)
    return {
        "ok": True,
        "prompt": str(obj.get("prompt") or "").strip(),
        "title": str(obj.get("title") or "").strip(),
        "caption": caption,
        "lyrics": lyrics,
        "language": str(obj.get("language") or "").strip(),
        "bpm": _sanitize_bpm(obj.get("bpm")),
        "keyscale": str(obj.get("keyscale") or "").strip(),
    }


# Self-checks for non-trivial helpers
assert mask_key("") == ""
assert mask_key("123456") == "******"
assert mask_key("sk-1234567890abcd") == "sk-1...abcd"
assert extract_json_object('<think>hmm</think>\n```json\n{"caption":"pop","lyrics":"hi"}\n```')["caption"] == "pop"
assert _sanitize_bpm(92.4) == 92 and _sanitize_bpm(500) is None and _sanitize_bpm(True) is None
assert _clean_lyrics("[Intro - Piano]\nOops vocal\n[Outro - Fade Out]", instrumental=True, target_model="flash") == "[Intro - Piano]\n\n[Outro - Fade Out]"
assert _clean_lyrics("Oops vocal", instrumental=True, target_model="flash") == "[Instrumental]"
assert _clean_lyrics("[Intro - Piano]", instrumental=True, target_model="ace-step-1.5") == "[Instrumental]"
assert _clean_lyrics("**[Verse 1]**\n1. Hello world\n[Chorus]\nSing it", instrumental=False) == "[Verse 1]\nHello world\n\n[Chorus]\nSing it"
_c, _l = _trim_to_budget("a" * 100, "[Verse]\n" + ("x" * 2000 + "\n") * 3, max_total=4096)
assert len(_c) + len(_l) <= 4096
assert set(_REWRITE_MODES.keys()) == {"polish", "retheme", "cover_fit", "restyle", "translate"}
_abc_sample = "X:1\nM:6/8\nQ:1/4=96\nK:F#m\n% Intro\nV: Vocal\nz4\n% Chorus\nV: Vocal\nA B c d e f g\n"
_abc_meta = parse_abc_metadata(_abc_sample)
assert _abc_meta["bpm"] == 96 and _abc_meta["keyscale"] == "F# minor" and _abc_meta["timesignature"] == "6/8"
assert _abc_meta["sections"] == ["Intro", "Chorus"] and _abc_meta["hasVocal"] is True
assert _supports_direct_audio({"provider": "openai", "model": "MiniMax-M3"}) is False
assert _supports_direct_audio({"provider": "openai", "model": "qwen3.5-omni-flash"}) is True
assert _supports_direct_audio({"provider": "gemini", "model": "gemini-2.5-flash"}) is True
_tp = _extract_section_tag_lines("[Verse]\n我知道你很难过\n\n[Chorus]\n爱才能长久")
assert _apply_section_tag_lines("[Verse]\n我知道你很难过\n\n[Chorus]\n爱才能长久", _tp, ["[Verse - Warm]", "[Chorus - Full]"]) == "[Verse - Warm]\n我知道你很难过\n\n[Chorus - Full]\n爱才能长久"
