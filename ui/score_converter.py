"""Pure-stdlib ABC to Jianpu (简谱) HTML and SMF Type 1 MIDI converter."""

from __future__ import annotations

from functools import lru_cache
import html
import math
import re
import struct
from fractions import Fraction
from typing import Any

# Note letter base semitone offsets inside an octave (C=0 .. B=11)
_LETTER_SEMI = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_PC_NAMES_SHARP = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
_PC_NAMES_FLAT = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")

# Standard major key signatures: tonic -> (pitch_class, letter->accidental, use_flats)
_MAJOR_KEYS: dict[str, tuple[int, dict[str, int], bool]] = {
    "C": (0, {}, False),
    "G": (7, {"F": 1}, False),
    "D": (2, {"F": 1, "C": 1}, False),
    "A": (9, {"F": 1, "C": 1, "G": 1}, False),
    "E": (4, {"F": 1, "C": 1, "G": 1, "D": 1}, False),
    "B": (11, {"F": 1, "C": 1, "G": 1, "D": 1, "A": 1}, False),
    "F#": (6, {"F": 1, "C": 1, "G": 1, "D": 1, "A": 1, "E": 1}, False),
    "C#": (1, {"F": 1, "C": 1, "G": 1, "D": 1, "A": 1, "E": 1, "B": 1}, False),
    "F": (5, {"B": -1}, True),
    "BB": (10, {"B": -1, "E": -1}, True),
    "EB": (3, {"B": -1, "E": -1, "A": -1}, True),
    "AB": (8, {"B": -1, "E": -1, "A": -1, "D": -1}, True),
    "DB": (1, {"B": -1, "E": -1, "A": -1, "D": -1, "G": -1}, True),
    "GB": (6, {"B": -1, "E": -1, "A": -1, "D": -1, "G": -1, "C": -1}, True),
    "CB": (11, {"B": -1, "E": -1, "A": -1, "D": -1, "G": -1, "C": -1, "F": -1}, True),
}
_MINOR_TO_REL_MAJOR = {
    "A": "C",
    "E": "G",
    "B": "D",
    "F#": "A",
    "C#": "E",
    "G#": "B",
    "D#": "F#",
    "A#": "C#",
    "D": "F",
    "G": "BB",
    "C": "EB",
    "F": "AB",
    "BB": "DB",
    "EB": "GB",
    "AB": "CB",
}

# Relative semitone -> (jianpu_degree, accidental_when_sharp, accidental_when_flat)
_SEMI_TO_DEGREE: dict[int, tuple[str, str, str]] = {
    0: ("1", "", ""),
    1: ("1", "#", "b2"),
    2: ("2", "", ""),
    3: ("2", "#", "b3"),
    4: ("3", "", ""),
    5: ("4", "", ""),
    6: ("4", "#", "b5"),
    7: ("5", "", ""),
    8: ("5", "#", "b6"),
    9: ("6", "", ""),
    10: ("6", "#", "b7"),
    11: ("7", "", ""),
}

_NOTE_RE = re.compile(r"(\^{1,2}|_{1,2}|=)?([A-Ga-g])([,']*)(\d*(?:/\d*)?)")
_REST_RE = re.compile(r"([Zzx])(\d*(?:/\d*)?)")
_VOICE_DECL_RE = re.compile(r"^V:\s*([^\s]+)(.*)$")
_VOICE_NAME_RE = re.compile(r'name="([^"]+)"')
_KEY_RE = re.compile(r"^([A-Ga-g])([#b]?)\s*(m|min|minor|maj|major)?", re.IGNORECASE)
_BARLINE_RE = re.compile(r"^(\|\||\|\]|\|:|:\||\[\||:\||::|\|)\s*(\d)?")

PPQ = 480


def _parse_frac(text: str, default: Fraction) -> Fraction:
    s = (text or "").strip()
    if not s:
        return default
    if "/" not in s:
        try:
            v = int(s)
            return Fraction(v, 1) if v > 0 else default
        except ValueError:
            return default
    parts = s.split("/", 1)
    try:
        num = int(parts[0]) if parts[0] else 1
        den_s = parts[1]
        if not den_s:
            return Fraction(num, 2)
        den = int(den_s)
        if den <= 0:
            return default
        return Fraction(num, den)
    except ValueError:
        return default


def _parse_key(raw: str) -> dict[str, Any]:
    raw_clean = (raw or "C").strip().split()[0] if (raw or "").strip() else "C"
    m = _KEY_RE.match(raw_clean)
    if not m:
        return {
            "raw": raw_clean or "C",
            "major_name": "C",
            "tonic_pc": 0,
            "accs": {},
            "use_flats": False,
            "is_minor": False,
            "label": "1=C",
        }
    letter = m.group(1).upper()
    acc = m.group(2) or ""
    mode = (m.group(3) or "").lower()
    is_minor = mode.startswith("m") and not mode.startswith("maj")
    key_token = f"{letter}{acc}".upper()
    if is_minor:
        rel_maj = _MINOR_TO_REL_MAJOR.get(key_token, "C")
        pc, accs, use_flats = _MAJOR_KEYS[rel_maj]
        maj_name = rel_maj[0] + rel_maj[1:].lower()
        disp_minor = f"{letter}{acc}m"
        return {
            "raw": disp_minor,
            "major_name": maj_name,
            "tonic_pc": pc,
            "accs": dict(accs),
            "use_flats": use_flats,
            "is_minor": True,
            "label": f"1={maj_name} ({disp_minor})",
        }
    if key_token not in _MAJOR_KEYS:
        key_token = "C"
    pc, accs, use_flats = _MAJOR_KEYS[key_token]
    maj_name = key_token[0] + key_token[1:].lower()
    return {
        "raw": maj_name,
        "major_name": maj_name,
        "tonic_pc": pc,
        "accs": dict(accs),
        "use_flats": use_flats,
        "is_minor": False,
        "label": f"1={maj_name}",
    }


def _parse_meter(raw: str) -> tuple[int, int, str]:
    s = (raw or "4/4").strip()
    if s == "C":
        return (4, 4, "4/4")
    if s == "C|":
        return (2, 2, "2/2")
    if "/" in s:
        p = s.split("/", 1)
        try:
            num, den = int(p[0].strip()), int(p[1].strip())
            if num > 0 and den in (1, 2, 4, 8, 16, 32):
                return (num, den, f"{num}/{den}")
        except ValueError:
            pass
    return (4, 4, "4/4")


def _parse_tempo(raw: str) -> int:
    s = (raw or "").strip()
    if "=" in s:
        left, right = s.split("=", 1)
        try:
            val = float(right.strip())
            unit = _parse_frac(left.strip(), Fraction(1, 4))
            q_bpm = val * float(unit * 4)
            return max(20, min(320, int(round(q_bpm))))
        except ValueError:
            return 120
    try:
        return max(20, min(320, int(round(float(s)))))
    except ValueError:
        return 120


def _note_to_midi(acc_str: str | None, letter: str, oct_marks: str, key_accs: dict[str, int], bar_accs: dict[str, int]) -> int:
    base_oct = 5 if letter.islower() else 4
    upper = letter.upper()
    for ch in oct_marks or "":
        if ch == "'":
            base_oct += 1
        elif ch == ",":
            base_oct -= 1
    acc_key = f"{upper}:{base_oct}"
    if acc_str:
        if acc_str == "=":
            acc_val = 0
        elif acc_str == "^":
            acc_val = 1
        elif acc_str == "^^":
            acc_val = 2
        elif acc_str == "_":
            acc_val = -1
        else:
            acc_val = -2
        bar_accs[acc_key] = acc_val
    elif acc_key in bar_accs:
        acc_val = bar_accs[acc_key]
    else:
        acc_val = key_accs.get(upper, 0)
    midi = (base_oct + 1) * 12 + _LETTER_SEMI[upper] + acc_val
    return max(0, min(127, midi))


def _tokenize_body_line(
    line: str,
    *,
    unit_len: Fraction,
    meter_beats: Fraction,
    key_accs: dict[str, int],
    state: dict[str, Any],
) -> list[dict[str, Any]]:
    """Parse one ABC music line into measure/event tokens."""
    events: list[dict[str, Any]] = []
    i = 0
    n = len(line)
    bar_accs: dict[str, int] = state["bar_accs"]
    pending_chord = state.get("pending_chord") or ""

    while i < n:
        ch = line[i]
        if ch.isspace() or ch in "()":
            i += 1
            continue
        if ch == "%":
            break
        if ch == '"':
            end = line.find('"', i + 1)
            if end > i:
                chord_txt = line[i + 1 : end].strip()
                if chord_txt and not chord_txt.startswith(("^", "_", "@", "<", ">")):
                    pending_chord = chord_txt
                i = end + 1
                continue
            i += 1
            continue
        if ch == "{":
            end = line.find("}", i + 1)
            i = (end + 1) if end > i else (i + 1)
            continue
        if ch == "!":
            end = line.find("!", i + 1)
            i = (end + 1) if end > i else (i + 1)
            continue
        if ch == "[" and i + 1 < n and line[i + 1 : i + 3] in ("M:", "L:", "K:", "Q:", "V:"):
            end = line.find("]", i + 1)
            i = (end + 1) if end > i else (i + 1)
            continue
        bm = _BARLINE_RE.match(line[i:])
        if bm:
            bar_accs.clear()
            events.append({"kind": "bar", "symbol": bm.group(1)})
            i += bm.end()
            continue
        # Chord bracket [CEG]2
        if ch == "[":
            end = line.find("]", i + 1)
            if end > i:
                inner = line[i + 1 : end]
                after_i = end + 1
                mult_m = re.match(r"(\d*(?:/\d*)?)", line[after_i:])
                mult_s = mult_m.group(1) if mult_m else ""
                after_i += len(mult_s)
                tied = False
                if after_i < n and line[after_i] == "-":
                    tied = True
                    after_i += 1
                mult = _parse_frac(mult_s, Fraction(1, 1))
                beats = float(unit_len * mult * 4)
                pitches = []
                for nm in _NOTE_RE.finditer(inner):
                    pitches.append(_note_to_midi(nm.group(1), nm.group(2), nm.group(3), key_accs, bar_accs))
                if pitches:
                    events.append(
                        {
                            "kind": "note",
                            "midi": max(pitches),
                            "pitches": pitches,
                            "beats": beats,
                            "tied": tied,
                            "chord": pending_chord,
                        }
                    )
                    pending_chord = ""
                i = after_i
                continue
        rm = _REST_RE.match(line[i:])
        if rm:
            sym, mult_s = rm.group(1), rm.group(2)
            mult = _parse_frac(mult_s, Fraction(1, 1))
            if sym == "Z":
                count = int(mult) if mult >= 1 else 1
                for idx in range(count):
                    events.append({"kind": "rest", "beats": float(meter_beats), "chord": pending_chord if idx == 0 else "", "multi": count > 1})
                    pending_chord = ""
                    if idx < count - 1:
                        events.append({"kind": "bar", "symbol": "|"})
            else:
                events.append({"kind": "rest", "beats": float(unit_len * mult * 4), "chord": pending_chord})
                pending_chord = ""
            i += rm.end()
            continue
        nm = _NOTE_RE.match(line[i:])
        if nm:
            acc_s, letter, oct_m, mult_s = nm.groups()
            midi = _note_to_midi(acc_s, letter, oct_m, key_accs, bar_accs)
            mult = _parse_frac(mult_s, Fraction(1, 1))
            after_i = i + nm.end()
            tied = False
            if after_i < n and line[after_i] == "-":
                tied = True
                after_i += 1
            events.append(
                {
                    "kind": "note",
                    "midi": midi,
                    "pitches": [midi],
                    "beats": float(unit_len * mult * 4),
                    "tied": tied,
                    "chord": pending_chord,
                }
            )
            pending_chord = ""
            i = after_i
            continue
        if ch == "\\":
            break
        i += 1

    state["pending_chord"] = pending_chord
    return events


def parse_abc(abc: str) -> dict[str, Any]:
    """Parse an ABC tune into structured header metadata and per-voice events."""
    title = ""
    meter_num, meter_den, meter_str = 4, 4, "4/4"
    unit_len = Fraction(1, 8)
    bpm = 120
    key_info = _parse_key("C")
    voice_names: dict[str, str] = {}
    voices: dict[str, list[dict[str, Any]]] = {}
    voice_states: dict[str, dict[str, Any]] = {}
    current_voice = "Main"
    in_body = False
    pending_section = ""

    for raw_line in (abc or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("%"):
            sec = line.lstrip("%").strip()
            if sec and not sec.startswith("!"):
                pending_section = sec
            continue
        if not in_body:
            if line.startswith("T:"):
                val = line[2:].strip()
                if val and not title:
                    title = val
                continue
            if line.startswith("M:"):
                meter_num, meter_den, meter_str = _parse_meter(line[2:])
                continue
            if line.startswith("L:"):
                unit_len = _parse_frac(line[2:].strip(), Fraction(1, 8))
                continue
            if line.startswith("Q:"):
                bpm = _parse_tempo(line[2:])
                continue
            if line.startswith("V:"):
                vm = _VOICE_DECL_RE.match(line)
                if vm:
                    vid = vm.group(1).strip()
                    nm = _VOICE_NAME_RE.search(vm.group(2))
                    voice_names[vid] = nm.group(1) if nm else vid
                    current_voice = vid
                continue
            if line.startswith("K:"):
                key_info = _parse_key(line[2:])
                in_body = True
                continue
            if line[:2] in ("X:", "C:", "R:", "S:", "N:", "O:", "Z:", "W:"):
                continue
            continue

        # Body
        if line.startswith("V:"):
            vm = _VOICE_DECL_RE.match(line)
            if vm:
                vid = vm.group(1).strip()
                nm = _VOICE_NAME_RE.search(vm.group(2))
                if nm or vid not in voice_names:
                    voice_names[vid] = nm.group(1) if nm else vid
                current_voice = vid
                if pending_section:
                    voices.setdefault(current_voice, []).append({"kind": "section", "label": pending_section})
            continue
        if line[:2] in ("M:", "L:", "Q:", "K:", "w:", "W:"):
            if line.startswith("M:"):
                meter_num, meter_den, meter_str = _parse_meter(line[2:])
            elif line.startswith("L:"):
                unit_len = _parse_frac(line[2:].strip(), unit_len)
            elif line.startswith("Q:"):
                bpm = _parse_tempo(line[2:])
            elif line.startswith("K:"):
                key_info = _parse_key(line[2:])
            continue

        v_events = voices.setdefault(current_voice, [])
        if pending_section:
            # Attach pending section to this voice if not already last event
            if not (v_events and v_events[-1].get("kind") == "section" and v_events[-1].get("label") == pending_section):
                v_events.append({"kind": "section", "label": pending_section})
            pending_section = ""

        st = voice_states.setdefault(current_voice, {"bar_accs": {}, "pending_chord": ""})
        meter_beats = Fraction(meter_num, 1) * Fraction(4, meter_den)
        tokens = _tokenize_body_line(
            line,
            unit_len=unit_len,
            meter_beats=meter_beats,
            key_accs=key_info["accs"],
            state=st,
        )
        v_events.extend(tokens)

    # Filter out empty voices
    non_empty_voices = {
        vid: evs for vid, evs in voices.items() if any(e["kind"] in ("note", "rest") for e in evs)
    }
    return {
        "title": title,
        "meter_num": meter_num,
        "meter_den": meter_den,
        "meter": meter_str,
        "bpm": bpm,
        "key": key_info,
        "voice_names": voice_names,
        "voices": non_empty_voices,
    }


def _midi_to_jianpu(midi: int, tonic_pc: int, use_flats: bool) -> tuple[str, str, int]:
    """Convert MIDI pitch to (degree '1'..'7', acc '#'/'b'/'', octave_shift)."""
    rel_semi = (midi - (60 + tonic_pc)) % 12
    deg, sharp_acc, flat_tok = _SEMI_TO_DEGREE[rel_semi]
    if use_flats and flat_tok.startswith("b"):
        acc = "b"
        deg = flat_tok[1:]
        # If flat raises degree across octave boundary (not possible here since max is b7), keep shift aligned.
        midi_base = midi + 1
    else:
        acc = sharp_acc
        midi_base = midi - (1 if acc == "#" else 0)
    octave_shift = (midi_base - (60 + tonic_pc)) // 12
    return deg, acc, octave_shift


def _decompose_beats(beats: float) -> list[tuple[int, bool, int]]:
    """Split a duration in quarter-note beats into (underlines, dotted, dashes) tokens.

    Returns a list of chunks so compound lengths like 2.5 render as clean tied/chained notes.
    """
    b = max(0.0625, round(beats * 16) / 16)
    out: list[tuple[int, bool, int]] = []
    # Exact common durations first (no split needed)
    if b >= 1.0:
        if abs(b - round(b)) < 1e-4:
            whole = int(round(b))
            out.append((0, False, max(0, whole - 1)))
            return out
        if abs(b - 1.5) < 1e-4:
            return [(0, True, 0)]
        whole = int(b)
        out.append((0, False, max(0, whole - 1)))
        rem = b - whole
        out.extend(_decompose_beats(rem))
        return out
    if abs(b - 0.75) < 1e-4:
        return [(1, True, 0)]
    if abs(b - 0.5) < 1e-4:
        return [(1, False, 0)]
    if abs(b - 0.375) < 1e-4:
        return [(2, True, 0)]
    if abs(b - 0.25) < 1e-4:
        return [(2, False, 0)]
    if abs(b - 0.125) < 1e-4:
        return [(3, False, 0)]
    # Fallback quantization
    if b >= 0.625:
        return [(1, True, 0)]
    if b >= 0.375:
        return [(1, False, 0)]
    if b >= 0.1875:
        return [(2, False, 0)]
    return [(3, False, 0)]


_CHORD_TUNINGS: dict[str, tuple[int, ...]] = {
    "guitar": (40, 45, 50, 55, 59, 64),
    "ukulele": (67, 60, 64, 69),
}
_CHORD_QUALITIES: dict[str, tuple[int, ...]] = {
    "": (0, 4, 7),
    "maj": (0, 4, 7),
    "m": (0, 3, 7),
    "min": (0, 3, 7),
    "dim": (0, 3, 6),
    "°": (0, 3, 6),
    "aug": (0, 4, 8),
    "+": (0, 4, 8),
    "sus2": (0, 2, 7),
    "sus4": (0, 5, 7),
    "sus": (0, 5, 7),
    "5": (0, 7),
    "6": (0, 4, 7, 9),
    "m6": (0, 3, 7, 9),
    "7": (0, 4, 7, 10),
    "m7": (0, 3, 7, 10),
    "maj7": (0, 4, 7, 11),
    "M7": (0, 4, 7, 11),
    "7sus4": (0, 5, 7, 10),
    "dim7": (0, 3, 6, 9),
    "m7b5": (0, 3, 6, 10),
    "add9": (0, 2, 4, 7),
    "madd9": (0, 2, 3, 7),
}
_CHORD_PARSE_RE = re.compile(r"^([A-G])([#b♯♭]?)([^/]*)(?:/([A-G])([#b♯♭]?))?$")
_CHORD_TRANSPOSE_RE = re.compile(
    r"(^|/)([A-G])([#b♯♭]?)(?=[^a-z]|$|maj|min|dim|aug|sus|m|add)"
)


def _named_pc(letter: str, acc: str) -> int:
    off = 1 if acc in ("#", "♯") else (-1 if acc in ("b", "♭") else 0)
    return (_LETTER_SEMI[letter] + off) % 12


def _transpose_chord(chord: str, semitones: int) -> str:
    if not chord or not semitones:
        return chord

    def _repl(m: re.Match[str]) -> str:
        prefix, letter, acc = m.groups()
        pc = (_named_pc(letter, acc) + semitones) % 12
        names = _PC_NAMES_FLAT if acc in ("b", "♭") else _PC_NAMES_SHARP
        return prefix + names[pc]

    return _CHORD_TRANSPOSE_RE.sub(_repl, chord)


def _transpose_key_info(key_info: dict[str, Any], semitones: int) -> dict[str, Any]:
    if not semitones:
        return key_info
    new_pc = (int(key_info["tonic_pc"]) + semitones) % 12
    names = _PC_NAMES_FLAT if key_info.get("use_flats") else _PC_NAMES_SHARP
    maj = names[new_pc]
    if key_info.get("is_minor"):
        minor = names[(new_pc - 3) % 12] + "m"
        label = f"1={maj} ({minor})"
    else:
        label = f"1={maj}"
    return {**key_info, "tonic_pc": new_pc, "major_name": maj, "label": label}


@lru_cache(maxsize=256)
def _chord_shape(chord: str, instrument: str = "guitar") -> tuple[int, ...] | None:
    """Compute a playable 4-fret chord fingering (low to high string; -1=mute, 0=open)."""
    m = _CHORD_PARSE_RE.match((chord or "").strip())
    if not m:
        return None
    quality = _CHORD_QUALITIES.get(m.group(3))
    if quality is None:
        return None
    root = _named_pc(m.group(1), m.group(2) or "")
    bass = _named_pc(m.group(4), m.group(5) or "") if m.group(4) else None
    pitches = {(root + iv) % 12 for iv in quality}
    if bass is not None:
        pitches.add(bass)

    tuning = _CHORD_TUNINGS.get(instrument, _CHORD_TUNINGS["guitar"])
    n_str = len(tuning)
    best: tuple[int, ...] | None = None
    best_cost = math.inf
    frets = [0] * n_str

    for first in range(1, 10):
        options = [
            tuple(f for f in (-1, 0, first, first + 1, first + 2, first + 3) if f < 0 or (op + f) % 12 in pitches)
            for op in tuning
        ]
        if any(not opts for opts in options):
            continue

        def _visit(idx: int) -> None:
            nonlocal best, best_cost
            if idx != n_str:
                for f in options[idx]:
                    frets[idx] = f
                    _visit(idx + 1)
                return
            sounding = [tuning[i] + frets[i] for i in range(n_str) if frets[i] >= 0]
            if len({p % 12 for p in sounding}) != len(pitches):
                return
            lowest = min(sounding) % 12
            if bass is not None and lowest != bass:
                return
            held = [f for f in frets if f > 0]
            if len(held) > 4:
                return
            muted = n_str - len(sounding)
            played_idx = [i for i in range(n_str) if frets[i] >= 0]
            interior_mute = any(f == -1 for f in frets[played_idx[0] : played_idx[-1]])
            highest = max(held, default=0)
            span = (highest - min(held)) if held else 0
            cost = highest * 3 + span * 2 + len(held) + muted * 3 + (8 if interior_mute else 0) + (0 if lowest == root else 2)
            if cost < best_cost:
                best_cost = cost
                best = tuple(frets)

        _visit(0)
    return best


def _render_chord_svg(name: str, frets: tuple[int, ...], color: str = "#18181b") -> str:
    held = [f for f in frets if f > 0]
    base = 1 if (not held or max(held) <= 4) else min(held)
    width = 24 + 9 * (len(frets) - 1)
    height = 76
    parts = [f'<svg viewBox="0 0 {width} {height}" width="{width}" height="{height}" xmlns="http://www.w3.org/2000/svg">']
    for s, fret in enumerate(frets):
        x = 12 + s * 9
        parts.append(f'<line x1="{x}" x2="{x}" y1="18" y2="62" stroke="{color}" stroke-width="1"/>')
        if fret > 0:
            y = 23.5 + 11 * (fret - base)
            parts.append(f'<circle cx="{x}" cy="{y:.1f}" r="3.1" fill="{color}"/>')
        else:
            sym = "×" if fret < 0 else "○"
            parts.append(f'<text x="{x}" y="13" text-anchor="middle" font-size="9" fill="#64748b">{sym}</text>')
    end_x = 12 + 9 * (len(frets) - 1)
    for r in range(5):
        y = 18 + r * 11
        sw = 2.2 if (base == 1 and r == 0) else 1.0
        parts.append(f'<line x1="12" x2="{end_x}" y1="{y}" y2="{y}" stroke="{color}" stroke-width="{sw}"/>')
    if base > 1:
        parts.append(f'<text x="1" y="27" font-size="8.5" font-weight="600" fill="#475569">{base}</text>')
    parts.append("</svg>")
    return f'<figure class="chord-card"><figcaption>{html.escape(name)}</figcaption>{"".join(parts)}</figure>'


def _render_chord_strip(chords: list[str], instrument: str = "guitar", color: str = "#18181b") -> str:
    cards: list[str] = []
    for ch in chords:
        shape = _chord_shape(ch, instrument)
        if shape:
            cards.append(_render_chord_svg(ch, shape, color=color))
    return "".join(cards)


_PAREN_COMMENT_RE = re.compile(r"（[^）]*）|\([^)]*\)")
_PUNCT_ONLY_RE = re.compile(r"^[\s，。、；：！？,\.;:!?—…·\"'“”‘’]+$")
_CJK_RUN_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")


def _clean_lyric_lines(lyrics: str) -> list[list[str]]:
    out: list[list[str]] = []
    for raw in (lyrics or "").splitlines():
        line = raw.strip()
        if not line or re.match(r"^\[.*\]$", line):
            continue
        line = _PAREN_COMMENT_RE.sub("", line).strip()
        if not line:
            continue
        tokens: list[str] = []
        for part in re.split(r"[\s\-]+", line):
            if not part or _PUNCT_ONLY_RE.match(part):
                continue
            buf = ""
            for ch in part:
                if _PUNCT_ONLY_RE.match(ch):
                    if buf:
                        tokens.append(buf)
                        buf = ""
                elif _CJK_RUN_RE.match(ch):
                    if buf:
                        tokens.append(buf)
                        buf = ""
                    tokens.append(ch)
                else:
                    buf += ch
            if buf:
                tokens.append(buf)
        if tokens:
            out.append(tokens)
    return out


def _dp_group(weights: list[int], targets: list[int]) -> list[int]:
    n, k = len(weights), len(targets)
    sums = [0]
    for w in weights:
        sums.append(sums[-1] + w)
    cost = [[math.inf] * (n + 1) for _ in range(k + 1)]
    prev = [[0] * (n + 1) for _ in range(k + 1)]
    cost[0][0] = 0
    for r in range(1, k + 1):
        for end in range(r, n - (k - r) + 1):
            for start in range(r - 1, end):
                val = cost[r - 1][start] + abs((sums[end] - sums[start]) - targets[r - 1])
                if val < cost[r][end]:
                    cost[r][end] = val
                    prev[r][end] = start
    ends: list[int] = []
    end = n
    for r in range(k, 0, -1):
        ends.insert(0, end)
        end = prev[r][end]
    return ends


def _prepare_voice_events(
    events: list[dict[str, Any]],
    lyrics: str,
    transpose: int,
    capo: int,
) -> tuple[list[dict[str, Any]], list[list[dict[str, Any]]], list[str], int]:
    chord_shift = transpose - capo
    prepared: list[dict[str, Any]] = []
    prev_tied = False
    chords_seen: list[str] = []

    for src in events:
        ev = dict(src)
        kind = ev["kind"]
        if kind == "note":
            ev["midi"] = int(ev["midi"]) + transpose
            ev["is_attack"] = not prev_tied
            prev_tied = bool(ev.get("tied"))
        elif kind == "rest":
            ev["is_attack"] = False
            prev_tied = False
        else:
            ev["is_attack"] = False
        if ev.get("chord"):
            disp_ch = _transpose_chord(str(ev["chord"]), chord_shift)
            ev["chord"] = disp_ch
            if disp_ch not in chords_seen:
                chords_seen.append(disp_ch)
        prepared.append(ev)

    # Group into sung phrases separated by rests >= 1.5 quarter-note beats
    phrases: list[list[dict[str, Any]]] = []
    cur: list[dict[str, Any]] = []
    gap: list[dict[str, Any]] = []
    resting = 0.0
    for ev in prepared:
        if ev["kind"] in ("section", "bar"):
            gap.append(ev)
            continue
        if ev["kind"] == "note" and ev.get("is_attack"):
            if cur and resting >= 1.5:
                phrases.append(cur)
                cur = []
            cur.extend(gap)
            cur.append(ev)
            gap = []
            resting = 0.0
        elif ev["kind"] == "note" and cur:
            cur.extend(gap)
            cur.append(ev)
            gap = []
        else:
            resting += float(ev.get("beats", 0.0))
            gap.append(ev)
    if cur:
        cur.extend(gap)
        phrases.append(cur)

    lyric_lines = _clean_lyric_lines(lyrics)
    aligned = 0
    if lyric_lines and phrases:
        attacks_per_phrase = [sum(1 for e in p if e.get("is_attack")) for p in phrases]
        chars_per_line = [len(ln) for ln in lyric_lines]
        pairs: list[tuple[list[dict[str, Any]], list[str]]] = []
        if len(phrases) >= len(lyric_lines):
            start = 0
            for idx, end in enumerate(_dp_group(attacks_per_phrase, chars_per_line)):
                pairs.append(([e for p in phrases[start:end] for e in p], lyric_lines[idx]))
                start = end
        else:
            start = 0
            for idx, end in enumerate(_dp_group(chars_per_line, attacks_per_phrase)):
                pairs.append((phrases[idx], [ch for ln in lyric_lines[start:end] for ch in ln]))
                start = end
        for evs, chars in pairs:
            notes = [e for e in evs if e.get("is_attack")]
            if not notes:
                continue
            for i, ch in enumerate(chars):
                target = notes[min(i, len(notes) - 1)]
                target["lyric"] = (target.get("lyric") or "") + ch
                aligned += 1

    return prepared, phrases, chords_seen, aligned


def _render_note_cell(
    ev: dict[str, Any],
    tonic_pc: int,
    use_flats: bool,
    *,
    show_notes: bool = True,
    show_lyrics: bool = True,
    lyric_cls: str = "jp-lyric",
) -> str:
    esc = html.escape
    chord_html = f'<span class="jp-chord">{esc(ev["chord"])}</span>' if ev.get("chord") else '<span class="jp-chord"></span>'
    tokens_html = ""
    if show_notes:
        chunks = _decompose_beats(ev.get("beats", 1.0))
        is_rest = ev["kind"] == "rest"
        if is_rest:
            deg, acc, oct_s = "0", "", 0
        else:
            deg, acc, oct_s = _midi_to_jianpu(ev["midi"], tonic_pc, use_flats)

        parts: list[str] = []
        for idx, (underlines, dotted, dashes) in enumerate(chunks):
            ul_cls = f" jp-u{underlines}" if underlines > 0 else ""
            tie_cls = " jp-tie" if (ev.get("tied") and idx == len(chunks) - 1) else ""
            dots_hi = "·" * max(0, oct_s)
            dots_lo = "·" * max(0, -oct_s)
            hi_html = f'<span class="jp-oct-hi">{dots_hi}</span>' if dots_hi else '<span class="jp-oct-hi"></span>'
            lo_html = f'<span class="jp-oct-lo">{dots_lo}</span>' if dots_lo else '<span class="jp-oct-lo"></span>'
            acc_html = f'<sup class="jp-acc">{esc(acc)}</sup>' if acc and not is_rest else ""
            dot_html = '<span class="jp-dot">.</span>' if dotted else ""
            parts.append(
                f'<span class="jp-n{ul_cls}{tie_cls}">{hi_html}'
                f'<span class="jp-glyph">{acc_html}{deg}{dot_html}</span>'
                f'{lo_html}</span>'
            )
            for _ in range(dashes):
                parts.append('<span class="jp-dash">-</span>')
        tokens_html = f'<span class="jp-tokens">{"".join(parts)}</span>'
    lyr_html = f'<span class="{lyric_cls}">{esc(ev.get("lyric") or "")}</span>' if show_lyrics else ""
    return f'<span class="jp-cell">{chord_html}{tokens_html}{lyr_html}</span>'


def render_jianpu_fragment(
    parsed: dict[str, Any],
    *,
    voice: str = "",
    lyrics: str = "",
    transpose: int = 0,
    capo: int = 0,
    instrument: str = "guitar",
    show_notes: bool = True,
    show_lyrics: bool = True,
    show_bars: bool = True,
    layout: str = "songbook",
) -> dict[str, Any]:
    """Render parsed ABC into an HTML fragment (Option B 'songbook' or Option C 'editorial')."""
    voices = parsed.get("voices") or {}
    voice_ids = list(voices.keys())
    voice_names = parsed.get("voice_names") or {}
    transpose = max(-12, min(12, int(transpose)))
    capo = max(0, min(12, int(capo)))
    instrument = "ukulele" if str(instrument).lower() == "ukulele" else "guitar"
    key_info = _transpose_key_info(parsed["key"], transpose)

    if not voice_ids:
        return {
            "html": '<div class="jp-empty">暂无可渲染为简谱的音符数据</div>',
            "voice": "",
            "voices": [],
            "key_label": key_info["label"],
            "meter": parsed["meter"],
            "bpm": parsed["bpm"],
            "chords": [],
            "aligned_lyrics": 0,
            "transpose": transpose,
            "capo": capo,
            "instrument": instrument,
        }

    selected = voice if voice in voices else ""
    if not selected:
        for vid in voice_ids:
            if "vocal" in vid.lower() or "vocal" in str(voice_names.get(vid, "")).lower():
                selected = vid
                break
        if not selected:
            selected = voice_ids[0]

    tonic_pc = key_info["tonic_pc"]
    use_flats = key_info["use_flats"]
    prepared, phrases, chords_seen, aligned_count = _prepare_voice_events(
        voices[selected], lyrics=lyrics, transpose=transpose, capo=capo
    )
    esc = html.escape
    html_parts: list[str] = []

    if layout == "editorial":
        # Option C: 4-bar high-density grid with running measure numbers
        sections: list[tuple[str, list[list[dict[str, Any]]]]] = []
        cur_label = ""
        cur_measures: list[list[dict[str, Any]]] = []
        cur_bar: list[dict[str, Any]] = []

        def _flush_bar() -> None:
            nonlocal cur_bar
            if cur_bar:
                cur_measures.append(cur_bar)
                cur_bar = []

        def _flush_section() -> None:
            nonlocal cur_measures
            _flush_bar()
            if cur_measures:
                sections.append((cur_label, cur_measures))
                cur_measures = []

        for ev in prepared:
            kind = ev["kind"]
            if kind == "section":
                _flush_section()
                cur_label = str(ev.get("label") or "").strip()
            elif kind == "bar":
                _flush_bar()
            elif kind in ("note", "rest"):
                cur_bar.append(ev)
        _flush_section()

        bar_num = 1
        for sec_label, measures in sections:
            html_parts.append('<div class="ed-sec">')
            if sec_label:
                html_parts.append(f'<div class="jp-sec-title ed-sec-label">{esc(sec_label.upper())}</div>')
            for start in range(0, len(measures), 4):
                row = measures[start : start + 4]
                html_parts.append(f'<div class="ed-row-wrap"><span class="ed-barnum">{bar_num}</span><div class="jp-row">')
                for m_evs in row:
                    cells = "".join(
                        _render_note_cell(e, tonic_pc, use_flats, show_notes=show_notes, show_lyrics=show_lyrics, lyric_cls="ed-lyric")
                        for e in m_evs
                    )
                    html_parts.append(f'<div class="jp-bar">{cells}</div>')
                html_parts.append("</div></div>")
                bar_num += len(row)
            html_parts.append("</div>")
    else:
        # Option B: Modern Songbook (phrase-based rows + light barlines + large lyrics + chord diagrams)
        for p in phrases:
            cells: list[str] = []
            for e in p:
                if e["kind"] == "bar":
                    if show_bars and cells:
                        cells.append('<span class="sb-barline"></span>')
                elif e["kind"] in ("note", "rest"):
                    if not show_notes and not e.get("chord") and not e.get("lyric"):
                        continue
                    cells.append(
                        _render_note_cell(e, tonic_pc, use_flats, show_notes=show_notes, show_lyrics=show_lyrics, lyric_cls="sb-lyric")
                    )
            if cells:
                html_parts.append(f'<div class="sb-line">{"".join(cells)}</div>')
        strip = _render_chord_strip(chords_seen, instrument=instrument, color="#18181b")
        if strip:
            inst_label = "尤克里里" if instrument == "ukulele" else "吉他"
            html_parts.append(
                f'<div class="sb-chords-box"><h3>和弦指法图（{inst_label}标准调弦）</h3>'
                f'<div class="sb-chords-grid">{strip}</div></div>'
            )

    return {
        "html": "".join(html_parts) or '<div class="jp-empty">暂无可渲染为简谱的音符数据</div>',
        "voice": selected,
        "voices": [{"id": vid, "label": voice_names.get(vid, vid)} for vid in voice_ids],
        "key_label": key_info["label"],
        "meter": parsed["meter"],
        "bpm": parsed["bpm"],
        "chords": chords_seen,
        "aligned_lyrics": aligned_count,
        "transpose": transpose,
        "capo": capo,
        "instrument": instrument,
    }


def abc_to_jianpu_html(
    abc: str,
    *,
    title: str = "",
    voice: str = "",
    lyrics: str = "",
    transpose: int = 0,
    capo: int = 0,
    instrument: str = "guitar",
) -> str:
    """Render Option C: standalone printable A4 editorial Jianpu HTML document."""
    parsed = parse_abc(abc)
    frag = render_jianpu_fragment(
        parsed,
        voice=voice,
        lyrics=lyrics,
        transpose=transpose,
        capo=capo,
        instrument=instrument,
        layout="editorial",
    )
    esc = html.escape
    disp_title = (title or parsed.get("title") or "未命名作品").strip()
    voice_label = next(
        (v["label"] for v in frag["voices"] if v["id"] == frag["voice"]),
        frag["voice"] or "主旋律",
    )
    meta_items = [frag["key_label"], frag["meter"], f"♩={frag['bpm']}", str(voice_label)]
    if frag["capo"] > 0:
        meta_items.append(f"Capo {frag['capo']}")
    meta_text = " | ".join(meta_items)
    chord_strip = _render_chord_strip(frag["chords"], instrument=frag["instrument"], color="#0f172a")
    chords_footer = (
        f'<div class="ed-chords"><span class="lbl">和弦一览：</span>{chord_strip}</div>'
        if chord_strip
        else ""
    )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(disp_title)} - 简谱</title>
<style>
  * {{ box-sizing:border-box; }}
  body {{ margin:0; padding:24px 18px 40px; background:#f1f5f9; color:#0f172a; font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; }}
  .paper {{ max-width:960px; margin:0 auto; background:#fff; border:1px solid #cbd5e1; padding:24px 28px 28px; }}
  .top-row {{ display:flex; align-items:flex-start; justify-content:space-between; gap:14px; border-bottom:2px solid #0f766e; padding-bottom:10px; margin-bottom:14px; }}
  .top-row h1 {{ margin:0; font-size:22px; font-weight:800; letter-spacing:0.02em; }}
  .top-right {{ display:flex; align-items:center; gap:10px; flex-shrink:0; }}
  .meta-pill {{ background:#f0fdfa; border:1px solid #99f6e4; color:#0f766e; font-size:11.5px; font-weight:700; padding:5px 10px; border-radius:6px; white-space:nowrap; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; }}
  .print-btn {{ padding:5px 12px; border:1px solid #0f172a; background:#0f172a; color:#fff; border-radius:5px; font-size:12px; cursor:pointer; }}
  .ed-sec {{ margin-bottom:8px; }}
  .ed-sec-label {{ display:inline-block; font-size:10px; font-weight:800; color:#0f766e; border:1px solid #0f766e; border-radius:3px; padding:0 5px; margin:4px 0 3px 28px; letter-spacing:0.06em; }}
  .ed-row-wrap {{ display:grid; grid-template-columns:24px 1fr; align-items:stretch; margin-bottom:4px; break-inside:avoid; page-break-inside:avoid; }}
  .ed-barnum {{ font-size:9.5px; font-weight:700; color:#94a3b8; font-family:ui-monospace,monospace; text-align:right; padding:8px 6px 0 0; }}
  .jp-row {{ display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); border-top:1px solid #e2e8f0; border-bottom:1px solid #e2e8f0; }}
  .jp-bar {{ display:flex; flex-wrap:wrap; align-items:flex-start; gap:1px 2px; padding:3px 6px 4px; border-right:1px solid #475569; min-height:58px; }}
  .jp-bar:first-child {{ border-left:1.5px solid #0f172a; }}
  .jp-bar:last-child {{ border-right:1.5px solid #0f172a; }}
  .jp-cell {{ display:inline-flex; flex-direction:column; align-items:center; min-width:15px; }}
  .jp-chord {{ font-size:9.5px; color:#0f766e; min-height:12px; line-height:12px; font-weight:700; white-space:nowrap; }}
  .jp-tokens {{ display:inline-flex; align-items:flex-start; gap:0; }}
  .jp-n {{ display:inline-flex; flex-direction:column; align-items:center; min-width:11px; padding:0 1px; position:relative; }}
  .jp-glyph {{ font-size:14.5px; line-height:1.1; font-weight:600; font-family:"Times New Roman",Georgia,serif; white-space:nowrap; }}
  .jp-acc {{ font-size:9px; font-weight:700; margin-right:0.5px; }}
  .jp-dot {{ font-size:14px; font-weight:700; margin-left:0.5px; }}
  .jp-oct-hi, .jp-oct-lo {{ font-size:12px; line-height:6px; height:6px; font-weight:900; color:#0f172a; }}
  .jp-u1 .jp-glyph {{ border-bottom:1.25px solid #0f172a; padding-bottom:1px; }}
  .jp-u2 .jp-glyph {{ border-bottom:1.25px solid #0f172a; box-shadow:0 2.5px 0 -1.25px #0f172a; padding-bottom:1.5px; margin-bottom:1.5px; }}
  .jp-u3 .jp-glyph {{ border-bottom:1.25px solid #0f172a; box-shadow:0 2.5px 0 -1.25px #0f172a, 0 5px 0 -1.25px #0f172a; padding-bottom:1.5px; margin-bottom:4px; }}
  .jp-tie::after {{ content:""; position:absolute; top:1px; right:-4px; width:7px; height:3.5px; border-top:1px solid #475569; border-radius:50% 50% 0 0; }}
  .jp-dash {{ font-size:13px; font-weight:600; padding:6px 1px 0; }}
  .ed-lyric {{ font-size:10.5px; color:#334155; min-height:13px; line-height:13px; margin-top:1px; white-space:nowrap; }}
  .jp-empty {{ color:#666; padding:24px; text-align:center; }}
  .ed-chords {{ margin-top:14px; padding-top:10px; border-top:1px solid #cbd5e1; display:flex; align-items:center; gap:14px; flex-wrap:wrap; break-inside:avoid; page-break-inside:avoid; }}
  .ed-chords .lbl {{ font-size:11px; font-weight:700; color:#0f766e; white-space:nowrap; }}
  .chord-card {{ margin:0; text-align:center; }}
  .chord-card figcaption {{ font-size:10.5px; font-weight:700; color:#0f766e; }}
  .chord-card svg {{ width:50px; height:58px; display:block; }}
  @media print {{
    body {{ background:#fff; padding:0; }}
    .paper {{ border:none; padding:0; max-width:none; }}
    .no-print {{ display:none !important; }}
    @page {{ size:A4; margin:12mm; }}
  }}
</style>
</head>
<body>
<div class="paper">
  <div class="top-row">
    <h1>{esc(disp_title)}</h1>
    <div class="top-right">
      <div class="meta-pill">{esc(meta_text)}</div>
      <button type="button" class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button>
    </div>
  </div>
  {frag['html']}
  {chords_footer}
</div>
</body>
</html>
"""


# --- Pure-stdlib SMF Type 1 MIDI writer ---


def _vlq(value: int) -> bytes:
    value = max(0, int(value))
    out = [value & 0x7F]
    value >>= 7
    while value:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    return bytes(reversed(out))


def _midi_meta(meta_type: int, data: bytes) -> bytes:
    return bytes([0xFF, meta_type]) + _vlq(len(data)) + data


def _midi_chunk(tag: bytes, payload: bytes) -> bytes:
    return tag + struct.pack(">I", len(payload)) + payload


def abc_to_midi_bytes(abc: str, *, title: str = "") -> bytes:
    """Convert ABC score text to a standard SMF Type 1 MIDI file (bytes)."""
    parsed = parse_abc(abc)
    voices = parsed.get("voices") or {}
    if not voices:
        return b""

    bpm = max(20, min(320, int(parsed.get("bpm") or 120)))
    mpqn = int(round(60_000_000 / bpm))
    meter_num = int(parsed.get("meter_num") or 4)
    meter_den = int(parsed.get("meter_den") or 4)
    den_pow = max(0, meter_den.bit_length() - 1) if meter_den > 0 else 2

    tracks: list[bytes] = []

    # Track 0: tempo, time signature, title
    t0 = bytearray()
    disp_title = (title or parsed.get("title") or "ACE-Music Score").encode("utf-8")[:120]
    t0 += _vlq(0) + _midi_meta(0x03, disp_title)
    t0 += _vlq(0) + _midi_meta(0x51, struct.pack(">I", mpqn)[1:])
    t0 += _vlq(0) + _midi_meta(0x58, bytes([meter_num & 0xFF, den_pow & 0xFF, 24, 8]))
    t0 += _vlq(0) + _midi_meta(0x2F, b"")
    tracks.append(_midi_chunk(b"MTrk", bytes(t0)))

    voice_names = parsed.get("voice_names") or {}
    next_ch = 0
    for vid, evs in voices.items():
        if next_ch == 9:  # skip GM percussion channel
            next_ch += 1
        ch = next_ch % 16
        next_ch += 1
        is_vocal = "vocal" in vid.lower() or "vocal" in str(voice_names.get(vid, "")).lower()
        program = 52 if is_vocal else 0  # Choir Aahs for vocal, Acoustic Grand Piano otherwise

        raw_events: list[tuple[int, int, bytes]] = []
        tick = 0
        # Track active tied notes: pitch -> start_tick
        tied_start: dict[int, int] = {}
        has_notes = False

        for ev in evs:
            kind = ev["kind"]
            if kind not in ("note", "rest"):
                continue
            dur_ticks = max(1, int(round(float(ev.get("beats", 1.0)) * PPQ)))
            if kind == "rest":
                # Close any lingering ties before a rest
                for p, st_tick in list(tied_start.items()):
                    raw_events.append((st_tick, 2, bytes([0x90 | ch, p, 90])))
                    raw_events.append((tick, 1, bytes([0x80 | ch, p, 0])))
                    has_notes = True
                tied_start.clear()
                tick += dur_ticks
                continue

            pitches = ev.get("pitches") or [ev["midi"]]
            is_tied = bool(ev.get("tied"))
            for p in pitches:
                p = max(0, min(127, int(p)))
                if p in tied_start:
                    if not is_tied:
                        st_tick = tied_start.pop(p)
                        raw_events.append((st_tick, 2, bytes([0x90 | ch, p, 90])))
                        raw_events.append((tick + dur_ticks, 1, bytes([0x80 | ch, p, 0])))
                        has_notes = True
                else:
                    if is_tied:
                        tied_start[p] = tick
                    else:
                        raw_events.append((tick, 2, bytes([0x90 | ch, p, 90])))
                        raw_events.append((tick + dur_ticks, 1, bytes([0x80 | ch, p, 0])))
                        has_notes = True
            tick += dur_ticks

        for p, st_tick in tied_start.items():
            raw_events.append((st_tick, 2, bytes([0x90 | ch, p, 90])))
            raw_events.append((tick, 1, bytes([0x80 | ch, p, 0])))
            has_notes = True

        if not has_notes:
            continue

        raw_events.sort(key=lambda item: (item[0], item[1]))
        tr = bytearray()
        tname = str(voice_names.get(vid, vid)).encode("utf-8")[:80]
        tr += _vlq(0) + _midi_meta(0x03, tname)
        tr += _vlq(0) + bytes([0xC0 | ch, program & 0x7F])
        last_tick = 0
        for abs_tick, _prio, msg in raw_events:
            tr += _vlq(abs_tick - last_tick) + msg
            last_tick = abs_tick
        tr += _vlq(0) + _midi_meta(0x2F, b"")
        tracks.append(_midi_chunk(b"MTrk", bytes(tr)))

    if len(tracks) <= 1:
        return b""
    header = _midi_chunk(b"MThd", struct.pack(">HHH", 1, len(tracks), PPQ))
    return header + b"".join(tracks)
