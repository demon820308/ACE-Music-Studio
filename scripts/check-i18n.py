#!/usr/bin/env python3
"""Validate i18n catalogs across desktop/, ui/, and src-tauri/src/menu_text.json."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z0-9_]+)\}")


def _placeholders(text: str) -> set[str]:
    return set(PLACEHOLDER_RE.findall(text))


def _check_pair(label: str, zh_path: Path, en_path: Path) -> list[str]:
    errors: list[str] = []
    try:
        zh = json.loads(zh_path.read_text(encoding="utf-8"))
        en = json.loads(en_path.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"[{label}] Invalid JSON: {exc}"]

    if not isinstance(zh, dict) or not isinstance(en, dict):
        return [f"[{label}] Root JSON value must be an object"]

    zh_keys = set(zh.keys())
    en_keys = set(en.keys())
    for k in sorted(zh_keys - en_keys):
        errors.append(f"[{label}] Missing key in en-US: {k}")
    for k in sorted(en_keys - zh_keys):
        errors.append(f"[{label}] Extra key in en-US (missing in zh-CN): {k}")

    for k in sorted(zh_keys & en_keys):
        zv, ev = zh[k], en[k]
        if not isinstance(zv, str) or not isinstance(ev, str):
            errors.append(f"[{label}] Non-string value for key: {k}")
            continue
        if not zv.strip():
            errors.append(f"[{label}] Empty zh-CN value for key: {k}")
        if not ev.strip():
            errors.append(f"[{label}] Empty en-US value for key: {k}")
        zp, ep = _placeholders(zv), _placeholders(ev)
        if zp != ep:
            errors.append(f"[{label}] Placeholder mismatch for {k}: zh={sorted(zp)} en={sorted(ep)}")
    return errors


def _check_menu_text(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"[menu_text] Invalid JSON: {exc}"]

    for loc in ("zh-CN", "en-US"):
        if loc not in data or not isinstance(data[loc], dict):
            errors.append(f"[menu_text] Missing locale object: {loc}")
            return errors

    zh_keys = set(data["zh-CN"].keys())
    en_keys = set(data["en-US"].keys())
    if zh_keys != en_keys:
        errors.append(f"[menu_text] Key mismatch: zh_only={sorted(zh_keys - en_keys)} en_only={sorted(en_keys - zh_keys)}")
    for loc in ("zh-CN", "en-US"):
        for k, v in data[loc].items():
            if not isinstance(v, str) or not v.strip():
                errors.append(f"[menu_text] Empty or non-string {loc}.{k}")
    return errors


def main() -> int:
    errors: list[str] = []
    errors.extend(_check_pair("desktop", ROOT / "desktop/locales/zh-CN.json", ROOT / "desktop/locales/en-US.json"))
    errors.extend(_check_pair("ui", ROOT / "ui/locales/zh-CN.json", ROOT / "ui/locales/en-US.json"))
    errors.extend(_check_menu_text(ROOT / "src-tauri/src/menu_text.json"))

    if errors:
        print(f"i18n check FAILED ({len(errors)} issue(s)):")
        for e in errors:
            print("  -", e)
        return 1

    desktop_n = len(json.loads((ROOT / "desktop/locales/zh-CN.json").read_text(encoding="utf-8")))
    ui_n = len(json.loads((ROOT / "ui/locales/zh-CN.json").read_text(encoding="utf-8")))
    menu_n = len(json.loads((ROOT / "src-tauri/src/menu_text.json").read_text(encoding="utf-8"))["zh-CN"])
    print(f"i18n check PASSED (desktop={desktop_n}, ui={ui_n}, menu_text={menu_n} keys)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
