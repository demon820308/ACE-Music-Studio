"""Lyrics forced-alignment module for ACE-Music (Plan A: torchaudio MMS_FA + pypinyin)."""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torchaudio
from pypinyin import Style, lazy_pinyin

SAMPLE_RATE_DEFAULT = 48000
CHUNK_SECONDS = 30
MIN_CUDA_FREE_BYTES = int(1.8 * 1024**3)
TAG_LINE_RE = re.compile(r"^\[[^\]]+\]$")
LRC_PREFIX_RE = re.compile(r"^(?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*)+")

_BUNDLE_CACHE: dict[str, Any] = {}
_ALIGN_LOCK = threading.Lock()


def _get_mms_fa():
    if "cpu" not in _BUNDLE_CACHE:
        bundle = torchaudio.pipelines.MMS_FA
        model = bundle.get_model(with_star=False).eval()
        tokenizer = bundle.get_tokenizer()
        aligner = bundle.get_aligner()
        _BUNDLE_CACHE["cpu"] = (bundle, model, tokenizer, aligner)
    return _BUNDLE_CACHE["cpu"]


def _pick_device() -> torch.device:
    if not torch.cuda.is_available():
        return torch.device("cpu")
    try:
        free_bytes, _ = torch.cuda.mem_get_info()
        if free_bytes >= MIN_CUDA_FREE_BYTES:
            return torch.device("cuda")
    except Exception:
        pass
    return torch.device("cpu")


def _infer_emission(model: torch.nn.Module, wav: torch.Tensor, sample_rate: int, device: torch.device, on_progress=None) -> torch.Tensor:
    chunk_len = CHUNK_SECONDS * sample_rate
    starts = list(range(0, wav.shape[1], chunk_len))
    total_chunks = max(1, len(starts))
    dev_label = "GPU" if device.type == "cuda" else "CPU"
    ems: list[torch.Tensor] = []
    model.to(device)
    try:
        if on_progress:
            on_progress("infer", f"正在提取声学特征 ({dev_label})...", 0, total_chunks)
        with torch.inference_mode():
            for idx, start in enumerate(starts, 1):
                end = min(wav.shape[1], start + chunk_len)
                em, _ = model(wav[:, start:end].to(device))
                ems.append(torch.log_softmax(em, dim=-1).cpu())
                if on_progress:
                    on_progress("infer", f"正在提取声学特征 ({dev_label} · {idx}/{total_chunks} 段)...", idx, total_chunks)
        return torch.cat(ems, dim=1)
    finally:
        if device.type == "cuda":
            model.to("cpu")
            torch.cuda.empty_cache()


def load_session_audio_16k(version_dir: Path, target_sr: int = 16000) -> torch.Tensor:
    """Load audio.f32 (48kHz stereo float32) or export-*.mp3, return [1, T] mono 16kHz tensor."""
    f32_path = version_dir / "audio.f32"
    if f32_path.is_file():
        raw = np.fromfile(f32_path, dtype=np.float32)
        if raw.size % 2 == 0 and raw.size > 0:
            stereo = raw.reshape(-1, 2)
            mono = stereo.mean(axis=1)
        else:
            mono = raw
        sr = SAMPLE_RATE_DEFAULT
    else:
        import soundfile as sf

        mp3s = sorted(version_dir.glob("export-*.mp3"))
        if not mp3s:
            raise FileNotFoundError(f"No audio.f32 or export-*.mp3 found in {version_dir}")
        data, sr = sf.read(str(mp3s[0]), dtype="float32")
        mono = data.mean(axis=1) if data.ndim == 2 else data

    wav = torch.from_numpy(np.ascontiguousarray(mono)).unsqueeze(0)
    if sr != target_sr:
        wav = torchaudio.functional.resample(wav, sr, target_sr)
    # High-pass >150Hz to attenuate kick/sub-bass while preserving vocal fundamentals/harmonics.
    wav = torchaudio.functional.highpass_biquad(wav, target_sr, cutoff_freq=150.0)
    peak = wav.abs().max()
    if peak > 0:
        wav = wav / peak
    return wav


def _text_to_mms_tokens(line: str, valid_labels: set[str]) -> list[str]:
    """Convert mixed Chinese/English lyric line into MMS_FA-compatible lowercase word tokens."""
    clean = LRC_PREFIX_RE.sub("", line).strip()
    # Split into CJK characters, ASCII words, or separators.
    parts = re.findall(r"[\u4e00-\u9fff]+|[A-Za-z0-9']+", clean)
    words: list[str] = []
    for part in parts:
        if re.match(r"^[A-Za-z0-9']+$", part):
            w = "".join(ch for ch in part.lower() if ch in valid_labels)
            if w:
                words.append(w)
        else:
            for py in lazy_pinyin(part, style=Style.NORMAL):
                w = "".join(ch for ch in py.lower() if ch in valid_labels)
                if w:
                    words.append(w)
    return words


def _fmt_lrc_time(sec: float) -> str:
    sec = max(0.0, sec)
    m = int(sec // 60)
    s = sec - m * 60
    return f"[{m:02d}:{s:05.2f}]"


def strip_lrc_section_tags(lrc_text: str) -> str:
    """Drop empty or section-tag-only lines (e.g. [Bridge], [Outro]) from timestamped LRC."""
    raw = str(lrc_text or "")
    has_ts = bool(re.search(r"\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]", raw))
    out: list[str] = []
    for ln in raw.splitlines():
        s = ln.strip()
        if not s:
            continue
        m = LRC_PREFIX_RE.match(s)
        if m:
            body = s[m.end():].strip()
            if not body or TAG_LINE_RE.match(body):
                continue
            out.append(s)
        elif has_ts and TAG_LINE_RE.match(s):
            continue
        else:
            out.append(s)
    return ("\n".join(out) + "\n") if out else ""


def align_lyrics_for_session(version_dir: Path, raw_lyrics: str | None = None, on_progress=None) -> str:
    """Run MMS_FA forced alignment on a session directory and return standard LRC text."""
    if raw_lyrics is None:
        sess_path = version_dir / "session.json"
        if not sess_path.is_file():
            raise FileNotFoundError(f"Missing {sess_path}")
        sess = json.loads(sess_path.read_text(encoding="utf-8"))
        raw_lyrics = (sess.get("options") or {}).get("lyrics") or (sess.get("input") or {}).get("lyrics") or ""

    lines = [ln.strip() for ln in str(raw_lyrics).splitlines() if ln.strip()]
    if not lines:
        raise ValueError("Lyrics are empty")

    if on_progress:
        on_progress("prepare", "正在读取并预处理音频...", None, None)
    wav = load_session_audio_16k(version_dir, target_sr=16000)

    with _ALIGN_LOCK:
        if on_progress:
            msg = "正在准备 MMS_FA 对齐模型..." if "cpu" in _BUNDLE_CACHE else "正在加载 MMS_FA 歌词对齐模型..."
            on_progress("load_model", msg, None, None)
        bundle, model, tokenizer, aligner = _get_mms_fa()
        valid_labels = set(bundle.get_labels())
        if bundle.sample_rate != 16000:
            wav = load_session_audio_16k(version_dir, target_sr=bundle.sample_rate)
        duration_sec = wav.shape[1] / bundle.sample_rate
        device = _pick_device()
        try:
            emission = _infer_emission(model, wav, bundle.sample_rate, device, on_progress=on_progress)
        except RuntimeError as exc:
            if device.type == "cuda" and "out of memory" in str(exc).lower():
                if on_progress:
                    on_progress("infer", "显存不足，回退至 CPU 提取声学特征...", None, None)
                emission = _infer_emission(model, wav, bundle.sample_rate, torch.device("cpu"), on_progress=on_progress)
            else:
                raise

    if on_progress:
        on_progress("align", "正在计算逐词时间戳对齐...", None, None)
    num_frames = emission.shape[1]
    frame_dur = duration_sec / num_frames

    # Build word list & remember which word range belongs to each lyric line.
    transcript_words: list[str] = []
    line_word_ranges: list[tuple[int, int] | None] = []
    clean_lines: list[str] = []

    for ln in lines:
        stripped = LRC_PREFIX_RE.sub("", ln).strip()
        if not stripped or TAG_LINE_RE.match(stripped):
            continue
        words = _text_to_mms_tokens(stripped, valid_labels)
        if not words:
            clean_lines.append(stripped)
            line_word_ranges.append(None)
            continue
        clean_lines.append(stripped)
        start_idx = len(transcript_words)
        transcript_words.extend(words)
        line_word_ranges.append((start_idx, len(transcript_words)))

    if not transcript_words:
        raise ValueError("No alignable lyric words found")

    tokens = tokenizer(transcript_words)
    # aligner expects emission [T, C] on CPU or GPU; move emission to CPU for aligner stability.
    word_spans = aligner(emission[0].cpu(), tokens)

    # Compute start time for each lyric line.
    line_times: list[float | None] = []
    for rng in line_word_ranges:
        if rng is None:
            line_times.append(None)
            continue
        first_word_spans = word_spans[rng[0]]
        line_times.append(first_word_spans[0].start * frame_dur)

    # Fill tag/empty lines so they sit right before the next sung line (or after previous).
    last_t = 0.0
    for i in range(len(line_times)):
        if line_times[i] is None:
            nxt = next((line_times[j] for j in range(i + 1, len(line_times)) if line_times[j] is not None), None)
            line_times[i] = max(0.0, nxt - 0.1) if nxt is not None else last_t
        last_t = line_times[i] or last_t

    lrc_out = [f"{_fmt_lrc_time(t or 0.0)}{text}" for t, text in zip(line_times, clean_lines)]
    return "\n".join(lrc_out) + "\n"


if __name__ == "__main__":
    import sys

    for _stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    if len(sys.argv) < 2:
        print("Usage: python align_lyrics.py <version_dir> [--json] [--progress]", file=sys.stderr)
        sys.exit(1)
    vdir = Path(sys.argv[1])
    emit_progress = "--progress" in sys.argv[2:]

    def _stderr_progress(stage: str, label: str, current, total):
        if emit_progress:
            print("@@PROGRESS@@" + json.dumps({"stage": stage, "label": label, "current": current, "total": total}), file=sys.stderr, flush=True)

    if "--json" in sys.argv[2:]:
        payload = json.loads(sys.stdin.read() or "{}")
        lrc = align_lyrics_for_session(vdir, raw_lyrics=payload.get("raw_lyrics") or None, on_progress=_stderr_progress if emit_progress else None)
        print(json.dumps({"lrc": lrc}))
    else:
        lrc = align_lyrics_for_session(vdir, on_progress=_stderr_progress if emit_progress else None)
        out_path = vdir / "lyrics.lrc"
        out_path.write_text(lrc, encoding="utf-8")
        print(f"Saved {out_path} ({len(lrc.splitlines())} lines)")
        print(lrc)
