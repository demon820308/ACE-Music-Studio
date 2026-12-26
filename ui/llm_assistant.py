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

PROVIDERS = ("ollama", "openai", "anthropic", "gemini")
DEFAULT_URLS = {
    "ollama": "http://127.0.0.1:11434/v1",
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
        return {"activeProfileId": "", "profiles": []}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        profiles = [
            item for item in (raw.get("profiles") or [])
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id")
        ]
        active = raw.get("activeProfileId") if isinstance(raw.get("activeProfileId"), str) else ""
        if active and not any(x["id"] == active for x in profiles):
            active = profiles[0]["id"] if profiles else ""
        return {"activeProfileId": active, "profiles": profiles}
    except Exception:
        return {"activeProfileId": "", "profiles": []}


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
    return {"activeProfileId": cfg["activeProfileId"], "profiles": masked}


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


def _http_json(url: str, method: str = "GET", headers: dict = None, body: dict = None, timeout: int = 45) -> dict:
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


def fetch_models(out_dir: Path, payload: dict) -> list:
    prof = _resolve_runtime_profile(out_dir, payload)
    base = prof["baseUrl"].rstrip("/")
    if not re.match(r"^https?://.+", base, re.I):
        raise ValueError("Base URL 格式不正确")
    provider = prof["provider"]
    key = prof["apiKey"]

    if provider == "ollama":
        root = re.sub(r"/v1$", "", base, flags=re.I)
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


def _chat_completion(prof: dict, system_prompt: str, user_content, max_tokens: int = 1600, timeout: int = 60) -> str:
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
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": 0.7},
        }
        data = _http_json(url, method="POST", headers=headers, body=body, timeout=timeout)
        candidates = data.get("candidates") or []
        resp_parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        text = "".join(str(p.get("text", "")) for p in resp_parts if isinstance(p, dict)).strip()
        if not text:
            raise RuntimeError("模型返回为空")
        return text

    # OpenAI / Ollama (OpenAI-compatible /v1/chat/completions)
    if provider == "ollama" and not base.lower().endswith("/v1"):
        base = f"{base}/v1"
    url = f"{base}/chat/completions"
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    body = {
        "model": model,
        "temperature": 0.7,
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
    }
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
    start = s.find("{")
    end = s.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("模型未返回有效 JSON")
    return json.loads(s[start : end + 1])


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
        "Default to the language implied by the user's idea.\n"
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
        "language": "" if instrumental else str(parsed.get("language") or language or "").strip(),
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
    bpm_hint: float = None,
    target_model: str = "flash",
) -> dict:
    src = (lyrics or "").strip()
    if not src:
        raise ValueError("请先导入或粘贴原文歌词")
    if len(src) > 8000:
        raise ValueError("原文歌词过长，请精简至 8000 字符以内")
    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 写词模型，请在右上角「设置 → AI 辅助模型」中添加本地 Ollama 或 API")

    mode_key = mode if mode in _REWRITE_MODES else "polish"
    mode_desc = _REWRITE_MODES[mode_key]
    sec = (selected_section or "").strip()
    constraints = [
        f"Mode ({mode_key}): {mode_desc}",
        "Preserve exact bracketed section tags and order." if keep_structure else "You may refine section tags/order if it improves the song.",
        "Strictly match line count and syllable/character count per line (±1-2) and keep natural end-rhyme positions." if match_syllables else "Prioritize natural phrasing and imagery over strict syllable counts.",
    ]
    if sec:
        constraints.append(
            f'PARTIAL REWRITE ONLY: rewrite ONLY the section matching "{sec}". '
            "Return ONLY that rewritten section starting with its bracketed tag, matching the surrounding lyrics' voice, tense, and metaphor."
        )
    if target_language:
        constraints.append(f'Target language: "{target_language}". Write singable lyrics in this language.')
    else:
        constraints.append("Keep the same language as the original lyrics.")

    sys_prompt = (
        f"You are an expert lyricist and vocal adapter for ACE Music ({target_model or 'flash'}). "
        "Rewrite the provided lyrics according to the instructions and return ONLY a valid JSON object with keys:\n"
        '- "lyrics": string (rewritten lyrics; or ONLY the target section if partial rewrite is requested).\n'
        '- "caption": optional updated English caption string ONLY if the user asked to change musical style, otherwise "".\n'
        '- "language": ISO 2-letter code like "zh", "en", "ja", "ko".\n'
        '- "notes": short 1-sentence Chinese note explaining the key change made.\n\n'
        f"Rewrite constraints:\n- " + "\n- ".join(constraints) + "\n\n"
        f"{_SONGWRITING_RULES}\nOutput raw JSON only."
    )
    user_msg = f"Original lyrics:\n{src}"
    if style_hint.strip():
        user_msg += f"\n\nExisting style/caption:\n{style_hint.strip()[:500]}"
    if sec:
        user_msg += f"\n\nSection to rewrite ONLY: {sec}"
    if instruction.strip():
        user_msg += f"\n\nUser instruction: {instruction.strip()[:600]}"
    struct = _structure_hint(bpm_hint=bpm_hint)
    if struct:
        user_msg += f"\n\n{struct}"

    raw = _chat_completion(prof, sys_prompt, user_msg, max_tokens=2048, timeout=90)
    parsed = extract_json_object(raw)
    out_lyrics = _clean_lyrics(str(parsed.get("lyrics") or ""), instrumental=False, target_model=target_model)
    if not out_lyrics:
        raise ValueError("模型未返回有效歌词，请重试")
    out_caption = str(parsed.get("caption") or "").strip()
    budget_cap = out_caption or style_hint.strip()
    _, out_lyrics = _trim_to_budget(budget_cap, out_lyrics)
    return {
        "ok": True,
        "lyrics": out_lyrics,
        "caption": out_caption,
        "language": str(parsed.get("language") or target_language or "").strip(),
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


def read_style_cache(vdir: Path) -> dict:
    p = vdir / "style-cache.json"
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _prepare_audio_snippet_b64(audio_path: Path) -> tuple[str, str]:
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
            tmp_mp3 = Path(tf.name)
        try:
            proc = subprocess.run(
                [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-t", "45", "-ac", "1", "-b:a", "64k", str(tmp_mp3)],
                capture_output=True,
                timeout=30,
            )
            if proc.returncode == 0 and tmp_mp3.is_file() and tmp_mp3.stat().st_size > 0:
                return base64.b64encode(tmp_mp3.read_bytes()).decode("ascii"), "mp3"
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
    return base64.b64encode(raw).decode("ascii"), fmt


def analyze_audio_style(out_dir: Path, session_id: str, audio_path: Path) -> dict:
    prof = get_active_profile(out_dir)
    if not prof:
        raise RuntimeError("尚未配置 AI 辅助模型，请在「设置 → AI 辅助模型」中添加支持音频理解的端点（如 Gemini / GPT-4o-audio / Qwen-Audio）")
    b64, fmt = _prepare_audio_snippet_b64(audio_path)
    sys_prompt = (
        "You are an expert musicologist writing prompts for ACE Music V1 Flash. "
        "Listen to the audio clip and output ONLY a JSON object with keys:\n"
        '- "caption": English sonic description (150-450 chars, concrete what-a-listener-hears style, no markdown) '
        "covering specific genre/style, vocal gender/register/delivery (or 'instrumental'), main instruments, "
        "mood/energy arc, and production/mix texture (e.g. warm, punchy, wide spacious mix). "
        "NEVER name reference artists, NEVER include contradictions, and do NOT put BPM or key in caption (put them in bpm/keyscale fields).\n"
        '- "summary": short 1-line Chinese summary <= 24 chars, e.g. "抒情流行 · 女声 · 钢琴弦乐".\n'
        '- "bpm": estimated integer BPM or null.\n'
        '- "keyscale": estimated key like "G major", "F# minor", or "".\n'
        "Output raw JSON only."
    )
    user_content = [
        {"type": "text", "text": "Analyze the musical style, vocal timbre, instrumentation, mood, and production of this reference song."},
        {"type": "input_audio", "input_audio": {"data": b64, "format": fmt}},
    ]
    raw = _chat_completion(prof, sys_prompt, user_content, max_tokens=800, timeout=90)
    parsed = extract_json_object(raw)
    caption = str(parsed.get("caption") or "").strip()
    if not caption:
        raise RuntimeError("未能从模型返回中解析出风格描述")
    result = {
        "caption": caption,
        "summary": str(parsed.get("summary") or "").strip(),
        "bpm": parsed.get("bpm") if isinstance(parsed.get("bpm"), (int, float)) else None,
        "keyscale": str(parsed.get("keyscale") or "").strip(),
        "model": prof["model"],
        "updated": int(time.time()),
    }
    vdir = out_dir / "versions" / session_id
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
