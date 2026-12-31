"""ABC score preflight check/repair and cover lyric section matching (pure stdlib)."""

from __future__ import annotations

import re
from typing import Any

PICKUP_BARS = 1.0
MAX_SECTION_FRACTION = 0.75

_VOICE_VOCAL_DECL = 'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"'
_VOICE_INS_DECL = 'V: Ins clef=treble name="Ins Melody" snm="Inst."'
_FIELD_RE = re.compile(r"^[A-Za-z]:")
_TAG_LINE_RE = re.compile(r"^\[([^\[\]]+)\]$")
_LRC_LINE_RE = re.compile(r"^((?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+)(.*)$")
_LRC_TIME_RE = re.compile(r"\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]")
_Q_RE = re.compile(r"(?:^|\[)\s*Q\s*:\s*(?:(\d+)\s*/\s*(\d+)\s*=\s*)?(\d+(?:\.\d+)?)")
_M_HEADER_RE = re.compile(r"^\s*M\s*:\s*([^\s%]+)")
_M_INLINE_RE = re.compile(r"\[\s*M\s*:\s*([^\]]+)\]")
_V_ID_RE = re.compile(r"^\s*V\s*:\s*([^\s\]]+)")
_WHOLE_REST_BAR_RE = re.compile(r"^\s*Z(\d*)\s*$")
_NOTE_PITCH_RE = re.compile(r'"[^"]*"|\[[^\]]*\]|([A-Ga-g])')
_NORM_TEXT_RE = re.compile(r"[\s\W_]+", re.UNICODE)

_SECTION_CANONICAL = {
    "intro": "Intro",
    "verse": "Verse",
    "prechorus": "Pre-Chorus",
    "pre-chorus": "Pre-Chorus",
    "pre chorus": "Pre-Chorus",
    "chorus": "Chorus",
    "postchorus": "Post-Chorus",
    "post-chorus": "Post-Chorus",
    "post chorus": "Post-Chorus",
    "bridge": "Bridge",
    "outro": "Outro",
    "instrumental": "Instrumental",
    "inst": "Instrumental",
    "interlude": "Interlude",
    "hook": "Hook",
    "solo": "Solo",
    "rap": "Rap",
    "refrain": "Refrain",
    "coda": "Coda",
}
_UNSUNG_TAGS = frozenset({"Instrumental", "Interlude"})


def _positive_fraction(value: str) -> bool:
    value = value.split("\0", 1)[0]
    if "/" not in value:
        return False
    num_s, den_s = value.split("/", 1)
    try:
        return int(num_s.lstrip()) > 0 and int(den_s.lstrip()) > 0
    except ValueError:
        return False


def _is_field(line: str) -> bool:
    return bool(_FIELD_RE.match(line))


def _is_note_line(line: str) -> bool:
    return bool(line) and not line.startswith("%") and not _is_field(line)


def _stray_colon_indices(line: str) -> list[int]:
    quoted = False
    depth = 0
    hits: list[int] = []
    n = len(line)
    for i, ch in enumerate(line):
        if ch == '"':
            quoted = not quoted
        elif quoted:
            continue
        elif ch == "[":
            depth += 1
        elif ch == "]":
            depth = max(0, depth - 1)
        elif ch == ":" and depth == 0:
            before = line[i - 1] if i > 0 else ""
            after = line[i + 1] if i + 1 < n else ""
            if before not in ("|", ":") and after not in ("|", ":"):
                hits.append(i)
    return hits


def _scan_header(abc: str) -> tuple[bool, bool, bool]:
    meter = False
    length = False
    key = False
    for raw in abc.split("\n"):
        line = raw.rstrip("\r")
        if not _is_field(line):
            continue
        val = line[2:].strip(" \t")
        code = line[0]
        if code == "M":
            meter = meter or _positive_fraction(val) or val in ("C", "C|", "none")
        elif code == "L":
            length = length or _positive_fraction(val)
        elif code == "K" and val:
            key = True
            break
    return meter, length, key


def _voice_def_matches(line: str, expected: str) -> bool:
    stripped = line.rstrip("\r\n")
    voice_name = expected.split(" clef=", 1)[0]
    return stripped == expected or stripped.startswith(voice_name + " ") and "clef=" in stripped


def _has_body_voice(lines: list[str], voice_id: str) -> bool:
    target = voice_id.lower()
    for raw in lines:
        line = raw.rstrip("\r\n")
        if line.startswith("V:") and "clef=" not in line:
            m = _V_ID_RE.match(line)
            if m and m.group(1).lower() == target:
                return True
    return False


def _fill_native_header(abc: str) -> tuple[str, list[str]] | None:
    lines = abc.splitlines(keepends=True)
    if len(lines) < 3:
        return None
    if lines[0].rstrip("\r\n") != "X:1" or lines[1].rstrip("\r\n") != "T:":
        return None

    idx = 2
    meter = None
    length = None
    if idx < len(lines) and lines[idx].startswith("M:"):
        meter = lines[idx]
        idx += 1
    if idx < len(lines) and lines[idx].startswith("L:"):
        length = lines[idx]
        idx += 1
    if idx >= len(lines) or not lines[idx].startswith("Q:1/4="):
        return None
    tempo = lines[idx]
    idx += 1

    vocal = None
    ins = None
    if idx < len(lines) and _voice_def_matches(lines[idx], _VOICE_VOCAL_DECL):
        vocal = lines[idx]
        idx += 1
    if idx < len(lines) and _voice_def_matches(lines[idx], _VOICE_INS_DECL):
        ins = lines[idx]
        idx += 1
    key = None
    if idx < len(lines) and lines[idx].startswith("K:"):
        key = lines[idx]
        idx += 1

    rest = lines[idx:]
    if (vocal is None and ins is None) or not rest:
        return None
    if rest[0].startswith("V:") and "clef=" in rest[0]:
        return None
    if all(x is not None for x in (meter, length, key, vocal, ins)):
        return None

    # Only synthesize a missing V: header declaration when that voice actually appears in the body.
    if vocal is None and not _has_body_voice(rest, "Vocal"):
        return None
    if ins is None and not _has_body_voice(rest, "Ins"):
        return None

    nl = "\r\n" if lines[0].endswith("\r\n") else "\n"
    added: list[str] = []
    out: list[str] = [lines[0], lines[1]]

    def _emit(found: str | None, default: str) -> None:
        if found is not None:
            out.append(found)
        else:
            added.append(default)
            out.append(default + nl)

    _emit(meter, "M:4/4")
    _emit(length, "L:1/16")
    out.append(tempo)
    _emit(vocal, _VOICE_VOCAL_DECL)
    _emit(ins, _VOICE_INS_DECL)
    _emit(key, "K:C")
    out.extend(rest)
    return "".join(out), added


def check_score(abc: str) -> dict[str, Any] | None:
    """Return the first blocking ABC issue dict, or None when clean."""
    if not isinstance(abc, str) or not abc.strip():
        return {"code": "header_missing", "fields": ["M:", "L:", "K:"], "fixable": True}

    native = _fill_native_header(abc)
    if native is not None:
        _, added = native
        fields = [item.split(" clef=", 1)[0] if " clef=" in item else item[:2] for item in added]
        return {"code": "header_missing", "fields": fields, "fixable": True}

    meter, length, key = _scan_header(abc)
    missing = [name for ok, name in ((meter, "M:"), (length, "L:"), (key, "K:")) if not ok]
    if missing:
        return {"code": "header_missing", "fields": missing, "fixable": True}

    has_voice = False
    has_bars = False
    colon_count = 0
    first_line: str | None = None
    for raw in abc.split("\n"):
        line = raw.rstrip("\r")
        if line.startswith("V:"):
            has_voice = True
        if not _is_note_line(line):
            continue
        if "|" in line:
            has_bars = True
        hits = _stray_colon_indices(line)
        if hits:
            if first_line is None:
                first_line = line
            colon_count += len(hits)

    if not has_voice or not has_bars:
        return {"code": "no_voice_bars", "fixable": False}

    if first_line is not None:
        snippet = first_line[:40] + "..." if len(first_line) > 40 else first_line
        return {"code": "stray_colons", "count": colon_count, "first": snippet, "fixable": True}
    return None


def _fill_header(abc: str) -> tuple[str, list[str]]:
    native = _fill_native_header(abc)
    if native is not None:
        return native

    meter, length, key = _scan_header(abc)
    if meter and length and key:
        return abc, []

    kept_parts: list[str] = []
    voice_at: int | None = None
    for raw in abc.splitlines(keepends=True):
        line = raw.rstrip("\r\n")
        if voice_at is None:
            if line.startswith("V:"):
                voice_at = sum(len(p) for p in kept_parts)
            elif _is_note_line(line):
                continue
        kept_parts.append(raw)
    kept = "".join(kept_parts) if voice_at is not None else abc

    at = 0
    if kept.startswith("X:"):
        nl_idx = kept.find("\n")
        at = len(kept) if nl_idx < 0 else nl_idx + 1

    out = kept[:at]
    added: list[str] = []
    for ok, line in ((meter, "M:4/4"), (length, "L:1/16")):
        if not ok:
            added.append(line)
            out += line + "\n"

    rest = kept[at:]
    if key:
        out += rest
    else:
        if voice_at is not None:
            insert = max(0, voice_at - at)
        else:
            bar_idx = rest.find("|")
            if bar_idx >= 0:
                prev_nl = rest[:bar_idx].rfind("\n")
                insert = 0 if prev_nl < 0 else prev_nl + 1
            else:
                insert = len(rest)
        added.append("K:C")
        out += rest[:insert] + "K:C\n" + rest[insert:]
    return out, added


def _remove_stray_colons(abc: str) -> tuple[str, int]:
    removed = 0
    out_parts: list[str] = []
    for raw in abc.splitlines(keepends=True):
        has_nl = raw.endswith("\n")
        body = raw[:-1] if has_nl else raw
        has_cr = body.endswith("\r")
        line = body[:-1] if has_cr else body
        if _is_note_line(line):
            hits = set(_stray_colon_indices(line))
            if hits:
                removed += len(hits)
                line = "".join(ch for i, ch in enumerate(line) if i not in hits)
        out_parts.append(line + ("\r" if has_cr else "") + ("\n" if has_nl else ""))
    return "".join(out_parts), removed


def fix_score(abc: str, code: str) -> dict[str, Any]:
    """Repair a detected fixable ABC issue; raise ValueError/LookupError on mismatch."""
    if code not in ("header_missing", "stray_colons"):
        raise ValueError(f"Unsupported fix code: {code}")
    prob = check_score(abc)
    if prob is None or prob["code"] != code:
        raise LookupError(f"Score does not have problem '{code}'")
    if code == "header_missing":
        fixed, added = _fill_header(abc)
        return {"abc": fixed, "added": added}
    fixed, removed = _remove_stray_colons(abc)
    return {"abc": fixed, "removed": removed}


def _parse_meter_quarters(text: str) -> float:
    t = text.strip()
    if t == "C":
        return 4.0
    if t == "C|":
        return 2.0
    if "/" in t:
        try:
            num_s, den_s = t.split("/", 1)
            num = int(num_s.strip())
            den = int(den_s.strip())
            if num > 0 and den > 0:
                return 4.0 * num / den
        except ValueError:
            pass
    return 4.0


def _section_kind(label: str) -> str:
    clean = re.sub(r"\s+\d+$", "", label.strip().lower()).replace("_", "-")
    clean = re.sub(r"\s+", " ", clean)
    return _SECTION_CANONICAL.get(clean, clean.title()).lower()


def _section_tag(label: str) -> str:
    clean = re.sub(r"\s+\d+$", "", label.strip().lower()).replace("_", "-")
    clean = re.sub(r"\s+", " ", clean)
    return _SECTION_CANONICAL.get(clean, clean.title() if clean else "Verse")


def _line_has_pitched_note(segment: str) -> bool:
    for m in _NOTE_PITCH_RE.finditer(segment):
        if m.group(1):
            return True
    return False


def _extract_q_bpm(line: str) -> float | None:
    m = _Q_RE.search(line)
    if not m:
        return None
    val = float(m.group(3))
    if m.group(1) and m.group(2):
        unit = int(m.group(1)) / max(1, int(m.group(2)))
        bpm = val * (unit / 0.25)
    else:
        bpm = val
    return bpm if bpm > 0 else None


def parse_abc_sections(abc: str) -> tuple[float, list[dict[str, Any]]]:
    """Parse section spans and timing from an ABC score."""
    if not isinstance(abc, str) or not abc.strip():
        raise ValueError("Score is empty.")

    lines = [raw.rstrip("\r") for raw in abc.split("\n")]
    bpm: float | None = None
    in_body = False
    header_meter_q = 4.0
    body_voices: list[str] = []

    for line in lines:
        if not in_body:
            if line.startswith("K:"):
                in_body = True
                continue
            q = _extract_q_bpm(line)
            if q is not None:
                bpm = q
            mm = _M_HEADER_RE.match(line)
            if mm:
                header_meter_q = _parse_meter_quarters(mm.group(1))
        else:
            q = _extract_q_bpm(line)
            if q is not None and bpm is not None and abs(q - bpm) > 0.1:
                raise ValueError("Multiple tempo changes (Q:) are not supported for section matching.")
            if line.startswith("V:") and "clef=" not in line:
                vm = _V_ID_RE.match(line)
                if vm and vm.group(1) not in body_voices:
                    body_voices.append(vm.group(1))

    if bpm is None:
        bpm = 120.0
    if not body_voices:
        raise ValueError("The score has no voice sections.")

    primary_voice = next((v for v in body_voices if v.lower() == "vocal"), body_voices[0])
    meter_q = header_meter_q
    first_bar_q: float | None = None
    cur_q = 0.0
    cur_voice = ""
    sections: list[dict[str, Any]] = []
    in_body = False

    def _sec_of(quarters: float) -> float:
        return quarters * 60.0 / max(1.0, bpm)

    for line in lines:
        if not in_body:
            if line.startswith("K:"):
                in_body = True
            continue
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("%"):
            label = stripped.lstrip("%").strip()
            if label:
                sections.append({
                    "label": label,
                    "tag": _section_tag(label),
                    "kind": _section_kind(label),
                    "start_q": cur_q,
                    "start": _sec_of(cur_q),
                    "notes": 0,
                })
            continue
        if stripped.startswith("V:") and "clef=" not in stripped:
            vm = _V_ID_RE.match(stripped)
            if vm:
                cur_voice = vm.group(1)
            continue
        if cur_voice != primary_voice:
            continue
        mm = _M_HEADER_RE.match(stripped)
        if mm:
            meter_q = _parse_meter_quarters(mm.group(1))
            continue
        if _is_field(stripped):
            continue

        # Process inline meter changes and bars on note lines.
        pos = 0
        for im in _M_INLINE_RE.finditer(stripped):
            chunk = stripped[pos : im.start()]
            cur_q, first_bar_q = _consume_bars(chunk, meter_q, cur_q, first_bar_q, sections)
            meter_q = _parse_meter_quarters(im.group(1))
            pos = im.end()
        cur_q, first_bar_q = _consume_bars(stripped[pos:], meter_q, cur_q, first_bar_q, sections)

    if not sections:
        raise ValueError("The score has no section labels.")
    if first_bar_q is None or cur_q <= 0:
        raise ValueError("The score has no bars.")

    bar_sec = _sec_of(first_bar_q)
    song_end = _sec_of(cur_q)
    for idx, sec in enumerate(sections):
        sec["end"] = sections[idx + 1]["start"] if idx + 1 < len(sections) else song_end
        sec["sung"] = sec["notes"] > 0 and sec["tag"] not in _UNSUNG_TAGS
    return bar_sec, sections


def _consume_bars(
    chunk: str,
    meter_q: float,
    cur_q: float,
    first_bar_q: float | None,
    sections: list[dict[str, Any]],
) -> tuple[float, float | None]:
    if "|" not in chunk:
        return cur_q, first_bar_q
    parts = chunk.split("|")
    for seg in parts[:-1]:
        s = seg.strip()
        if not s or s == ":":
            continue
        s_clean = s.strip(":")
        if not s_clean:
            continue
        if first_bar_q is None:
            first_bar_q = meter_q
        rm = _WHOLE_REST_BAR_RE.match(s_clean)
        if rm:
            bars = int(rm.group(1)) if rm.group(1) else 1
            cur_q += bars * meter_q
        else:
            cur_q += meter_q
            if sections and _line_has_pitched_note(s_clean):
                sections[-1]["notes"] += 1
    return cur_q, first_bar_q


def _tag_of_line(line: str) -> str | None:
    m = _TAG_LINE_RE.match(line.strip())
    return m.group(1).strip() if m and m.group(1).strip() else None


def _split_lyric_blocks(lyrics: str) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    sung = 0
    for line in lyrics.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        tag = _tag_of_line(line)
        if tag is not None:
            blocks.append({"tag": tag, "body": "", "first_line": sung, "lines": 0})
            continue
        if not blocks:
            blocks.append({"tag": None, "body": "", "first_line": sung, "lines": 0})
        blk = blocks[-1]
        if blk["body"] or line.strip():
            blk["body"] = (blk["body"] + "\n" + line) if blk["body"] else line
        if line.strip():
            blk["lines"] += 1
            sung += 1
    for blk in blocks:
        blk["body"] = blk["body"].rstrip("\n").rstrip()
    return [b for b in blocks if b["tag"] is not None or b["body"].strip()]


def _norm_match_text(text: str) -> str:
    return _NORM_TEXT_RE.sub("", text).lower()


def parse_lrc_line_starts(lrc_text: str, lyrics: str) -> list[tuple[str, float | None]]:
    """Map each sung lyric line in order to its LRC start time in seconds."""
    lrc_entries: list[tuple[str, float]] = []
    for raw in (lrc_text or "").splitlines():
        m = _LRC_LINE_RE.match(raw.strip())
        if not m:
            continue
        times = _LRC_TIME_RE.findall(m.group(1))
        text = m.group(2).strip()
        if not times or not text or _tag_of_line(text) is not None:
            continue
        mm, ss = int(times[-1][0]), float(times[-1][1])
        lrc_entries.append((_norm_match_text(text), mm * 60.0 + ss))

    sung_lines = [
        ln.strip()
        for ln in lyrics.replace("\r\n", "\n").replace("\r", "\n").splitlines()
        if ln.strip() and _tag_of_line(ln) is None
    ]

    result: list[tuple[str, float | None]] = []
    cursor = 0
    for line in sung_lines:
        needle = _norm_match_text(line)
        found_t: float | None = None
        if needle:
            for idx in range(cursor, len(lrc_entries)):
                hay, sec = lrc_entries[idx]
                if hay == needle or (len(needle) >= 3 and (needle in hay or hay in needle)):
                    found_t = sec
                    cursor = idx + 1
                    break
        result.append((line, found_t))
    return result


def has_sung_lines(lyrics: str) -> bool:
    return any(
        ln.strip() and _tag_of_line(ln) is None
        for ln in (lyrics or "").splitlines()
    )


def match_sections(
    abc: str,
    lyrics: str,
    line_starts: list[tuple[str, float | None]],
) -> dict[str, Any]:
    """Build a non-destructive section retag proposal preserving all lyric words."""
    bar_sec, spans = parse_abc_sections(abc)
    blocks = _split_lyric_blocks(lyrics)
    tags = [b["tag"] for b in blocks if b["tag"]]
    lower = sum(1 for t in tags if t[0].islower()) * 2 > len(tags)

    def _tag_of(idx: int) -> str:
        t = spans[idx]["tag"]
        return t.lower() if lower else t

    def _containing(at: float) -> int:
        pos = 0
        for i, sp in enumerate(spans):
            if sp["start"] <= at:
                pos = i
        return pos

    last: int | None = None
    placed: list[tuple[float | None, int | None]] = []
    for blk in blocks:
        heard: float | None = None
        if blk["lines"] > 0 and blk["first_line"] < len(line_starts):
            heard = line_starts[blk["first_line"]][1]
        section: int | None = None
        if heard is not None:
            cur = _containing(heard)
            idx = cur
            if cur + 1 < len(spans) and spans[cur + 1]["sung"] and spans[cur + 1]["start"] <= heard + PICKUP_BARS * bar_sec:
                idx = cur + 1
            dur = max(spans[idx]["end"] - spans[idx]["start"], 1e-6)
            late = (heard - spans[idx]["start"]) / dur > MAX_SECTION_FRACTION
            if spans[idx]["sung"] and (idx == last or not late):
                section = idx
        if section is not None and last is not None and section < last:
            section = None
        if section is not None:
            last = section
        placed.append((heard, section))

    out: list[str] = []
    report: list[dict[str, Any]] = []
    filled: list[dict[str, Any]] = []
    last_of_kind: dict[str, int] = {}
    emitted: set[int] = set()
    current: int | None = None
    unsure_since = False
    last_was_placed = False

    def _fill(up_to: int, instrumental_only: bool) -> None:
        nonlocal last_was_placed
        start_idx = 0 if current is None else current + 1
        for idx in range(start_idx, up_to):
            if idx in emitted or (instrumental_only and spans[idx]["sung"]):
                continue
            source = None
            if spans[idx]["sung"] and not unsure_since:
                source = last_of_kind.get(spans[idx]["kind"])
            if spans[idx]["sung"] and source is None:
                continue
            body = blocks[source]["body"] if source is not None else ""
            out.append(f"[{_tag_of(idx)}]\n{body}" if body else f"[{_tag_of(idx)}]")
            emitted.add(idx)
            last_was_placed = False
            filled.append({
                "section": idx + 1,
                "tag": _tag_of(idx),
                "copied_from": (source + 1) if source is not None else None,
            })

    first_sung = next((i for i, sp in enumerate(spans) if sp["sung"]), None)
    if first_sung is not None:
        _fill(first_sung, True)

    for pos, (blk, (heard, section)) in enumerate(zip(blocks, placed)):
        if not blk["body"].strip():
            report.append({
                "index": pos + 1,
                "tag": blk["tag"],
                "new_tag": None,
                "section": None,
                "first_line_seconds": None,
                "status": "dropped",
            })
            continue
        mergeable = section is not None and section == current and last_was_placed
        if section is None or (section == current and not mergeable):
            if heard is not None:
                _fill(_containing(heard), True)
            if blk["tag"]:
                out.append(f"[{blk['tag']}]\n{blk['body']}")
            else:
                out.append(blk["body"])
            report.append({
                "index": pos + 1,
                "tag": blk["tag"],
                "new_tag": blk["tag"],
                "section": None,
                "first_line_seconds": heard,
                "status": "unsure",
            })
            unsure_since = True
            last_was_placed = False
            continue
        if mergeable:
            if out:
                out[-1] = out[-1] + "\n\n" + blk["body"]
            report.append({
                "index": pos + 1,
                "tag": blk["tag"],
                "new_tag": None,
                "section": section + 1,
                "first_line_seconds": heard,
                "status": "merged",
            })
            continue
        _fill(section, False)
        sp_kind = spans[section]["kind"]
        keep = blk["tag"] is not None and (
            _section_kind(blk["tag"]) == sp_kind
            or _section_kind(blk["tag"]) == _section_kind(spans[section]["tag"])
        )
        new_tag = blk["tag"] if keep else _tag_of(section)
        out.append(f"[{new_tag}]\n{blk['body']}")
        report.append({
            "index": pos + 1,
            "tag": blk["tag"],
            "new_tag": new_tag,
            "section": section + 1,
            "first_line_seconds": heard,
            "status": "kept" if keep else "renamed",
        })
        last_of_kind[sp_kind] = pos
        emitted.add(section)
        current = section
        unsure_since = False
        last_was_placed = True

    _fill(len(spans), False)
    result = "\n\n".join(out)
    unchanged = result == lyrics.replace("\r\n", "\n").strip()
    return {"lyrics": result, "blocks": report, "filled": filled, "unchanged": unchanged}
