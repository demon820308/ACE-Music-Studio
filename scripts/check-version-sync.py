#!/usr/bin/env python3
"""Verify single version source of truth across Cargo.toml, tauri.conf.json, and optional git tag."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
CARGO_TOML = ROOT / "src-tauri" / "Cargo.toml"
TAURI_CONF = ROOT / "src-tauri" / "tauri.conf.json"
UPSTREAM_RS = ROOT / "src-tauri" / "src" / "platform" / "upstream.rs"
INSTALL_ENGINE_PS1 = ROOT / "scripts" / "install-engine.ps1"
DETECT_NETWORK_PS1 = ROOT / "scripts" / "detect-network.ps1"


def read_cargo_version(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    in_package = False
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("["):
            in_package = line == "[package]"
            continue
        if in_package:
            m = re.match(r'^version\s*=\s*"([^"]+)"', line)
            if m:
                return m.group(1)
    raise ValueError(f"Could not find [package] version in {path}")


def read_tauri_version(path: Path) -> str:
    data = json.loads(path.read_text(encoding="utf-8"))
    version = data.get("version")
    if not isinstance(version, str) or not version.strip():
        raise ValueError(f"Could not find top-level version in {path}")
    return version.strip()


def read_pinned_engine_version(path: Path, pattern: str) -> str:
    text = path.read_text(encoding="utf-8")
    m = re.search(pattern, text)
    if not m:
        raise ValueError(f"Could not find pinned engine version in {path}")
    return m.group(1).strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="Check version consistency.")
    parser.add_argument("--tag", default="", help="Optional git tag (e.g. v0.1.0)")
    args = parser.parse_args()

    cargo_ver = read_cargo_version(CARGO_TOML)
    tauri_ver = read_tauri_version(TAURI_CONF)
    engine_rs = read_pinned_engine_version(
        UPSTREAM_RS, r'pub const SUPPORTED_ENGINE_VERSION:\s*&str\s*=\s*"([^"]+)"'
    )
    engine_install = read_pinned_engine_version(
        INSTALL_ENGINE_PS1, r'\$engineVersion\s*=\s*"([^"]+)"'
    )
    engine_detect = read_pinned_engine_version(
        DETECT_NETWORK_PS1, r'\$engineVersion\s*=\s*"([^"]+)"'
    )

    errors: list[str] = []
    if cargo_ver != tauri_ver:
        errors.append(
            f"Version mismatch: Cargo.toml={cargo_ver} != tauri.conf.json={tauri_ver}"
        )
    if not (engine_rs == engine_install == engine_detect):
        errors.append(
            f"Engine version mismatch: upstream.rs={engine_rs}, "
            f"install-engine.ps1={engine_install}, detect-network.ps1={engine_detect}"
        )

    if args.tag:
        tag = args.tag.strip()
        if not tag.startswith("v"):
            errors.append(f"Release tag must start with 'v': got '{tag}'")
        else:
            tag_ver = tag[1:]
            if tag_ver != cargo_ver:
                errors.append(
                    f"Version mismatch: git tag={tag_ver} != Cargo.toml={cargo_ver}"
                )

    if errors:
        for err in errors:
            print(f"[ERROR] {err}", file=sys.stderr)
        return 1

    tag_note = f", tag={args.tag}" if args.tag else ""
    print(f"[OK] Version synced: {cargo_ver} (engine={engine_rs}){tag_note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
