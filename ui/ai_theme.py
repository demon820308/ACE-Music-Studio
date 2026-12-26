"""Local LLM proxy for Folia-compatible dual light/dark AI theme generation."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

THEME_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "light": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "name": {"type": "string", "description": "Chinese theme name, <= 10 chars"},
                "description": {"type": "string", "description": "Chinese 1-sentence poetic mood description, 15-30 chars"},
                "backgroundColor": {"type": "string", "description": "Hex code for light background"},
                "primaryColor": {"type": "string", "description": "Hex code for main text (dark)"},
                "accentColor": {"type": "string", "description": "Hex code for highlighted text/effects"},
                "secondaryColor": {"type": "string", "description": "Hex code for secondary elements"},
                "wordColors": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "word": {"type": "string"},
                            "color": {"type": "string"},
                        },
                        "required": ["word", "color"],
                    },
                },
                "lyricsIcons": {"type": "array", "items": {"type": "string"}},
            },
            "required": [
                "name", "description", "backgroundColor", "primaryColor",
                "accentColor", "secondaryColor", "wordColors", "lyricsIcons",
            ],
        },
        "dark": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "name": {"type": "string", "description": "Chinese theme name, <= 10 chars"},
                "description": {"type": "string", "description": "Chinese 1-sentence poetic mood description, 15-30 chars"},
                "backgroundColor": {"type": "string", "description": "Hex code for dark background"},
                "primaryColor": {"type": "string", "description": "Hex code for main text (light)"},
                "accentColor": {"type": "string", "description": "Hex code for highlighted text/effects"},
                "secondaryColor": {"type": "string", "description": "Hex code for secondary elements"},
                "wordColors": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "word": {"type": "string"},
                            "color": {"type": "string"},
                        },
                        "required": ["word", "color"],
                    },
                },
                "lyricsIcons": {"type": "array", "items": {"type": "string"}},
            },
            "required": [
                "name", "description", "backgroundColor", "primaryColor",
                "accentColor", "secondaryColor", "wordColors", "lyricsIcons",
            ],
        },
    },
    "required": ["light", "dark"],
}


def build_theme_system_prompt() -> str:
    return (
        "Analyze the mood of the provided song source text and generate TWO visual theme "
        "configurations for a music player - one for LIGHT mode and one for DARK mode.\n\n"
        "DUAL THEME REQUIREMENTS:\n"
        "1. Generate TWO complete themes: one optimized for LIGHT/DAYLIGHT mode, one for DARK/MIDNIGHT mode.\n"
        "2. Both themes must capture the same emotional essence with appropriate palettes for their modes.\n"
        "3. Theme names must be in Chinese and <= 10 characters, reflecting mood and mode (e.g. \"忧郁破晓\" / \"忧郁子夜\").\n"
        "4. Theme descriptions must be one brief poetic Chinese sentence (15-30 chars), first-person listener mood.\n"
        "5. LIGHT theme: rich light background (avoid pure #ffffff), dark coordinated primaryColor (avoid pure #000000), clear accentColor & secondaryColor.\n"
        "6. DARK theme: rich dark background (avoid pure #000000), soft bright primaryColor (avoid pure #ffffff), expressive accentColor & secondaryColor.\n"
        "7. wordColors: 10-20 exact emotional standalone words from the source snippet with harmonious hex colors. Same for both modes.\n"
        "8. lyricsIcons: 3-5 valid Lucide React icon names in PascalCase related to imagery in the song. Same for both modes.\n\n"
        "Response MUST be a valid JSON object only (no markdown fences).\n\n"
        f"JSON Schema:\n{json.dumps(THEME_JSON_SCHEMA, ensure_ascii=False, indent=2)}"
    )


def build_theme_source_prompt(snippet: str, is_pure_music: bool, song_title: str) -> str:
    title_line = f"Song title: {song_title}\n" if song_title else ""
    return (
        f"Pure instrumental: {'yes' if is_pure_music else 'no'}\n"
        f"{title_line}"
        f"Source snippet:\n{snippet}"
    )


def _is_local_host(hostname: str) -> bool:
    h = hostname.strip().lower().rstrip(".")
    return h in {"localhost", "127.0.0.1", "::1"}


def _validate_base_url(raw_url: str) -> tuple[str, str]:
    url = (raw_url or "").strip().rstrip("/")
    if not url:
        raise ValueError("请填写接口地址 (API URL)")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("接口地址必须以 http:// 或 https:// 开头")
    return url, parsed.hostname


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = (text or "").strip()
    if not cleaned:
        raise RuntimeError("模型返回内容为空")
    # Strip optional markdown code fences
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise RuntimeError("模型返回内容不包含有效 JSON 对象")
    parsed = json.loads(cleaned[start : end + 1])
    if not isinstance(parsed, dict):
        raise RuntimeError("模型返回的 JSON 根节点不是对象")
    return parsed


def _redact_key(msg: str, api_key: str) -> str:
    if api_key and api_key in msg:
        return msg.replace(api_key, "***")
    return msg


def _post_json(url: str, headers: dict[str, str], body: dict[str, Any], timeout: int, api_key: str) -> tuple[int, dict[str, Any] | str]:
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace") if err.fp else str(err)
        return err.code, _redact_key(raw[:800], api_key)
    except urllib.error.URLError as err:
        raise RuntimeError(f"无法连接 AI 接口: {_redact_key(str(err.reason), api_key)}") from None
    except json.JSONDecodeError:
        raise RuntimeError("AI 接口返回的不是合法 JSON 响应") from None


def _get_json(url: str, headers: dict[str, str], timeout: int, api_key: str) -> tuple[int, dict[str, Any] | str]:
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace") if err.fp else str(err)
        return err.code, _redact_key(raw[:800], api_key)
    except urllib.error.URLError as err:
        raise RuntimeError(f"无法连接 AI 接口: {_redact_key(str(err.reason), api_key)}") from None
    except json.JSONDecodeError:
        raise RuntimeError("AI 接口返回的不是合法 JSON 响应") from None


def _extract_error_detail(status: int, resp: dict[str, Any] | str) -> str:
    if isinstance(resp, dict):
        err = resp.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("status")
            if msg:
                return f"HTTP {status}: {str(msg)[:240]}"
        if isinstance(err, str) and err:
            return f"HTTP {status}: {err[:240]}"
        return f"HTTP {status}: {json.dumps(resp, ensure_ascii=False)[:240]}"
    try:
        parsed = json.loads(resp)
        if isinstance(parsed, dict):
            return _extract_error_detail(status, parsed)
    except Exception:
        pass
    return f"HTTP {status}: {resp[:240]}"


def _call_provider(
    protocol: str,
    api_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
    expect_json: bool = True,
    timeout: int = 45,
) -> str:
    if protocol == "openai":
        endpoint = api_url if api_url.endswith("/chat/completions") else f"{api_url}/chat/completions"
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        body: dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.7,
        }
        if expect_json:
            body["response_format"] = {"type": "json_object"}
        status, resp = _post_json(endpoint, headers, body, timeout, api_key)
        if status == 400 and expect_json and "response_format" in str(resp).lower():
            body.pop("response_format", None)
            status, resp = _post_json(endpoint, headers, body, timeout, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        choices = resp.get("choices") or []
        if not choices:
            raise RuntimeError("模型未返回 choices 内容")
        content = (choices[0].get("message") or {}).get("content")
        if isinstance(content, list):
            content = "".join(str(p.get("text", "")) for p in content if isinstance(p, dict))
        return str(content or "")

    if protocol == "gemini":
        model_id = model.removeprefix("models/")
        endpoint = f"{api_url}/models/{urllib.parse.quote(model_id, safe='.-_')}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "x-goog-api-key": api_key,
        }
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        }
        if expect_json:
            body["generationConfig"] = {"responseMimeType": "application/json"}
        status, resp = _post_json(endpoint, headers, body, timeout, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        candidates = resp.get("candidates") or []
        if not candidates:
            raise RuntimeError("Gemini 未返回 candidates 内容")
        parts = ((candidates[0].get("content") or {}).get("parts") or [])
        return "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict))

    if protocol == "anthropic":
        endpoint = api_url if api_url.endswith("/messages") else f"{api_url}/messages"
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        }
        body = {
            "model": model,
            "max_tokens": 4096 if expect_json else 128,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt}],
        }
        status, resp = _post_json(endpoint, headers, body, timeout, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        blocks = resp.get("content") or []
        return "".join(
            str(b.get("text", ""))
            for b in blocks
            if isinstance(b, dict) and b.get("type") == "text"
        )

    raise ValueError(f"不支持的协议类型: {protocol}")


def _validate_request_config(payload: dict[str, Any]) -> tuple[str, str, str, str]:
    if not isinstance(payload, dict):
        raise ValueError("请求参数格式错误")
    protocol = str(payload.get("protocol") or "openai").strip().lower()
    if protocol not in {"openai", "gemini", "anthropic"}:
        raise ValueError(f"不支持的协议: {protocol}")
    api_url, hostname = _validate_base_url(str(payload.get("apiUrl") or ""))
    model = str(payload.get("model") or "").strip()
    if not model:
        raise ValueError("请填写模型名称")
    api_key = str(payload.get("apiKey") or "").strip()
    if not api_key and not _is_local_host(hostname):
        raise ValueError("请填写 API Key")
    return protocol, api_url, api_key, model


def generate_ai_theme(payload: dict[str, Any]) -> dict[str, Any]:
    protocol, api_url, api_key, model = _validate_request_config(payload)
    lyrics_text = str(payload.get("lyricsText") or "")[:2000]
    song_title = str(payload.get("songTitle") or "").strip()[:200]
    is_pure_music = bool(payload.get("isPureMusic")) or not lyrics_text.strip()
    snippet = lyrics_text.strip() or song_title or "无标题音乐"

    raw_text = _call_provider(
        protocol=protocol,
        api_url=api_url,
        api_key=api_key,
        model=model,
        system_prompt=build_theme_system_prompt(),
        user_prompt=build_theme_source_prompt(snippet, is_pure_music, song_title),
        expect_json=True,
        timeout=45,
    )
    parsed = _extract_json_object(raw_text)
    if not isinstance(parsed.get("light"), dict) or not isinstance(parsed.get("dark"), dict):
        raise RuntimeError("模型返回缺少 light 或 dark 主题对象")
    return {"ok": True, "theme": parsed, "provider": model}


def list_ai_models(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("请求参数格式错误")
    protocol = str(payload.get("protocol") or "openai").strip().lower()
    if protocol not in {"openai", "gemini", "anthropic"}:
        raise ValueError(f"不支持的协议: {protocol}")
    api_url, hostname = _validate_base_url(str(payload.get("apiUrl") or ""))
    api_key = str(payload.get("apiKey") or "").strip()
    if not api_key and not _is_local_host(hostname):
        raise ValueError("请填写 API Key")

    if protocol == "openai":
        base = re.sub(r"/chat/completions/?$", "", api_url)
        endpoint = f"{base}/models"
        headers = {"Accept": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        status, resp = _get_json(endpoint, headers, 15, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        rows = resp.get("data") if isinstance(resp.get("data"), list) else resp.get("models")
        if not isinstance(rows, list):
            return {"ok": True, "models": []}
        raw_ids = []
        for row in rows:
            if isinstance(row, str):
                raw_ids.append(row.strip())
            elif isinstance(row, dict):
                mid = row.get("id") or row.get("name")
                if isinstance(mid, str) and mid.strip():
                    raw_ids.append(mid.strip())
    elif protocol == "gemini":
        endpoint = f"{api_url}/models?pageSize=200"
        headers = {"Accept": "application/json", "x-goog-api-key": api_key}
        status, resp = _get_json(endpoint, headers, 15, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        rows = resp.get("models") if isinstance(resp.get("models"), list) else []
        raw_ids = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            methods = row.get("supportedGenerationMethods")
            if isinstance(methods, list) and "generateContent" not in methods:
                continue
            name = row.get("name")
            if isinstance(name, str) and name.strip():
                raw_ids.append(name.strip().removeprefix("models/"))
    else:
        endpoint = f"{api_url}/models?limit=100"
        headers = {
            "Accept": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        }
        status, resp = _get_json(endpoint, headers, 15, api_key)
        if status >= 400 or not isinstance(resp, dict):
            raise RuntimeError(_extract_error_detail(status, resp))
        rows = resp.get("data") if isinstance(resp.get("data"), list) else []
        raw_ids = [
            str(row.get("id")).strip()
            for row in rows
            if isinstance(row, dict) and isinstance(row.get("id"), str) and row.get("id").strip()
        ]

    models = sorted(set(m for m in raw_ids if m))[:300]
    return {"ok": True, "models": models}


def test_ai_connection(payload: dict[str, Any]) -> dict[str, Any]:
    protocol, api_url, api_key, model = _validate_request_config(payload)
    t0 = time.perf_counter()
    reply = _call_provider(
        protocol=protocol,
        api_url=api_url,
        api_key=api_key,
        model=model,
        system_prompt="Reply briefly.",
        user_prompt="Reply with OK.",
        expect_json=False,
        timeout=20,
    )
    latency_ms = int((time.perf_counter() - t0) * 1000)
    return {"ok": True, "latencyMs": latency_ms, "reply": reply.strip()[:80]}
