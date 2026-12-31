"""Local audio waveform peaks, slicing, clone-patching, and stem-level splice utilities."""

from __future__ import annotations

import io
import math
import os
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

VALID_TRACKS = ("full", "vocals", "instrumental", "drums", "bass", "other")


def _decode_via_ffmpeg(path: Path) -> tuple[np.ndarray, int]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError(f"无法读取非标准 WAV 文件且未找到 ffmpeg: {path.name}")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        tmp = Path(tf.name)
    try:
        res = subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-i", str(path), "-ac", "2", "-c:a", "pcm_s16le", str(tmp)],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if res.returncode != 0:
            raise RuntimeError(res.stderr.strip() or f"ffmpeg decode failed ({res.returncode})")
        return _read_pcm_wav_direct(tmp)
    finally:
        tmp.unlink(missing_ok=True)


def _read_pcm_wav_direct(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)
    if sw == 2:
        data = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    elif sw == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"unsupported sample width: {sw}")
    if ch == 1:
        stereo = np.stack([data, data], axis=1)
    else:
        stereo = data.reshape(-1, ch)[:, :2]
    return np.ascontiguousarray(stereo, dtype=np.float32), int(sr)


def read_wav_f32(path: Path) -> tuple[np.ndarray, int]:
    """Read WAV into contiguous float32 stereo array in [-1, 1], with ffmpeg fallback."""
    try:
        return _read_pcm_wav_direct(path)
    except (wave.Error, ValueError):
        return _decode_via_ffmpeg(path)


def _resample_linear(audio: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr or len(audio) == 0:
        return audio
    new_len = max(1, int(round(len(audio) * dst_sr / src_sr)))
    old_x = np.linspace(0.0, 1.0, len(audio), endpoint=False)
    new_x = np.linspace(0.0, 1.0, new_len, endpoint=False)
    out = np.empty((new_len, audio.shape[1]), dtype=np.float32)
    for c in range(audio.shape[1]):
        out[:, c] = np.interp(new_x, old_x, audio[:, c])
    return out


def encode_wav_i16_bytes(audio: np.ndarray, sr: int) -> bytes:
    clipped = np.clip(audio, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(int(sr))
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


def write_wav_i16_atomic(out_path: Path, audio: np.ndarray, sr: int) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_name(out_path.name + ".part")
    try:
        tmp.write_bytes(encode_wav_i16_bytes(audio, sr))
        os.replace(tmp, out_path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def compute_waveform_peaks(wav_path: Path, bins: int = 1000) -> dict:
    audio, sr = read_wav_f32(wav_path)
    n = len(audio)
    duration = n / sr if sr > 0 else 0.0
    bins = max(32, min(2000, int(bins)))
    if n == 0:
        return {"duration": 0.0, "peaks": [0.0] * bins}
    mono = np.abs(audio).max(axis=1)
    edges = np.linspace(0, n, bins + 1, dtype=np.int64)
    peaks = []
    for i in range(bins):
        a, b = int(edges[i]), int(edges[i + 1])
        peaks.append(float(mono[a:b].max()) if b > a else 0.0)
    top = max(peaks) if peaks else 0.0
    if top > 1e-6:
        peaks = [round(p / top, 4) for p in peaks]
    return {"duration": round(duration, 3), "peaks": peaks}


def slice_audio_bytes(wav_path: Path, start_sec: float, end_sec: float, fade_ms: float = 10.0) -> bytes:
    audio, sr = read_wav_f32(wav_path)
    n = len(audio)
    if n == 0 or sr <= 0:
        raise ValueError("音频为空")
    dur = n / sr
    s = max(0.0, min(float(start_sec), dur))
    e = max(0.0, min(float(end_sec), dur))
    if e - s < 0.05:
        raise ValueError("选区时长过短（至少需要 0.05 秒）")
    i0 = int(round(s * sr))
    i1 = min(n, int(round(e * sr)))
    seg = audio[i0:i1].copy()
    fade_n = min(len(seg) // 2, max(0, int(round(max(0.0, float(fade_ms)) * sr / 1000.0))))
    if fade_n > 1:
        ramp = np.linspace(0.0, 1.0, fade_n, dtype=np.float32)[:, None]
        seg[:fade_n] *= ramp
        seg[-fade_n:] *= ramp[::-1]
    return encode_wav_i16_bytes(seg, sr)


def _auto_align_offset(
    dst: np.ndarray,
    src: np.ndarray,
    sr: int,
    d0: int,
    s0: int,
    take_len: int,
    max_lag_ms: float = 50.0,
) -> int:
    """Find best sample lag in [-max_lag_ms, +max_lag_ms] via normalized waveform / envelope correlation."""
    max_lag = min(int(round(max_lag_ms * sr / 1000.0)), take_len // 2)
    if max_lag < 4 or take_len < 64:
        return 0
    a = dst[d0 : d0 + take_len].mean(axis=1)
    n_src = len(src)
    b = np.zeros(take_len + 2 * max_lag, dtype=np.float32)
    src_a = max(0, s0 - max_lag)
    src_b = min(n_src, s0 + take_len + max_lag)
    if src_b <= src_a:
        return 0
    b[src_a - (s0 - max_lag) : src_b - (s0 - max_lag)] = src[src_a:src_b].mean(axis=1)

    def _best_lag(x: np.ndarray, y: np.ndarray, lag_lim: int) -> tuple[int, float]:
        lx = len(x)
        nfft = 1 << (len(y) + lx - 1).bit_length()
        corr = np.fft.irfft(np.fft.rfft(y, nfft) * np.conj(np.fft.rfft(x, nfft)), nfft)[: 2 * lag_lim + 1]
        cs = np.concatenate(([0.0], np.cumsum(y.astype(np.float64) ** 2)))
        e_y = np.maximum(cs[lx : lx + 2 * lag_lim + 1] - cs[: 2 * lag_lim + 1], 1e-12)
        e_x = float(np.dot(x.astype(np.float64), x.astype(np.float64)))
        if e_x < 1e-10:
            return 0, 0.0
        ncc = corr / np.sqrt(e_x * e_y)
        idx = int(np.argmax(ncc))
        return idx - lag_lim, float(ncc[idx])

    lag, score = _best_lag(a, b, max_lag)
    if score >= 0.15:
        return lag

    # Fallback to 5ms RMS envelope when raw waveforms are phase-incoherent (e.g. vocals-only stems).
    hop = max(1, int(round(0.005 * sr)))
    na = len(a) // hop
    nb = len(b) // hop
    env_lag = min(max_lag // hop, na // 2)
    if env_lag < 2 or nb < na + 2 * env_lag:
        return 0
    ea = np.sqrt(np.mean(a[: na * hop].reshape(na, hop) ** 2, axis=1))
    eb = np.sqrt(np.mean(b[: nb * hop].reshape(nb, hop) ** 2, axis=1))
    elag, escore = _best_lag(ea - ea.mean(), eb - eb.mean(), env_lag)
    return elag * hop if escore >= 0.35 else 0


def _snap_single_quiet(arr: np.ndarray, sr: int, pos: int, max_snap: int) -> int:
    """Return sample shift within [-max_snap, +max_snap] with lowest RMS energy in arr."""
    if max_snap < 4:
        return 0
    win = max(1, int(round(0.02 * sr)))
    half = win // 2
    n = len(arr)
    lo = max(-max_snap, half - pos)
    hi = min(max_snap, n - 1 - half - pos)
    if hi <= lo:
        return 0
    count = hi - lo + 1
    seg = arr[pos + lo - half : pos + lo + count + half].astype(np.float64)
    cs = np.concatenate(([0.0], np.cumsum(np.mean(seg ** 2, axis=1))))
    energy = (cs[win : win + count] - cs[:count]) / win
    offsets = np.arange(lo, hi + 1, dtype=np.float64)
    # Gentle bias toward 0 so flat silence stays near the user's chosen cut point.
    weighted = energy * (1.0 + 0.15 * np.abs(offsets) / max(1, max_snap))
    return int(offsets[int(np.argmin(weighted))])


def _elastic_align_wsola(dst_seg: np.ndarray, src_seg: np.ndarray, sr: int) -> np.ndarray:
    """VocAlign-style DTW + WSOLA time-warping of src_seg to match dst_seg syllable timing & length."""
    n_dst, n_src = len(dst_seg), len(src_seg)
    if n_dst < int(0.2 * sr) or n_src < int(0.2 * sr) or max(n_dst / n_src, n_src / n_dst) > 1.8:
        out = np.zeros((n_dst, 2), dtype=np.float32)
        take = min(n_dst, n_src)
        out[:take] = src_seg[:take]
        return out

    try:
        import librosa
    except Exception:
        out = np.zeros((n_dst, 2), dtype=np.float32)
        take = min(n_dst, n_src)
        out[:take] = src_seg[:take]
        return out

    def _features(arr: np.ndarray, hop: int) -> np.ndarray:
        mono = arr.mean(axis=1).astype(np.float32)
        mfcc = librosa.feature.mfcc(y=mono, sr=sr, n_mfcc=13, n_fft=1024, hop_length=hop)[1:]
        rms = librosa.feature.rms(y=mono, frame_length=1024, hop_length=hop)
        feat = np.vstack([mfcc, np.log1p(rms * 50.0)])
        std = np.maximum(feat.std(axis=1, keepdims=True), 1e-5)
        return (feat - feat.mean(axis=1, keepdims=True)) / std

    hop = max(1, int(round(0.01 * sr)))
    f_dst = _features(dst_seg, hop)
    f_src = _features(src_seg, hop)
    _, wp = librosa.sequence.dtw(
        X=f_dst,
        Y=f_src,
        metric="euclidean",
        step_sizes_sigma=np.array([[1, 1], [1, 2], [2, 1]]),
    )
    wp = wp[::-1]
    t_dst_frames = f_dst.shape[1]
    # Interpolate across any skipped dst frames (from [2, 1] DTW steps) before smoothing.
    sums = np.zeros(t_dst_frames, dtype=np.float64)
    counts = np.zeros(t_dst_frames, dtype=np.float64)
    for di, si in wp:
        sums[di] += si
        counts[di] += 1.0
    valid = counts > 0
    src_of_dst = np.interp(np.arange(t_dst_frames), np.flatnonzero(valid), sums[valid] / counts[valid])
    if t_dst_frames >= 7:
        k = np.ones(7, dtype=np.float64) / 7.0
        src_of_dst = np.convolve(np.pad(src_of_dst, 3, mode="edge"), k, mode="valid")
    src_of_dst = np.maximum.accumulate(src_of_dst)
    src_of_dst[0] = 0.0
    src_of_dst[-1] = max(0, f_src.shape[1] - 1)

    dst_x = np.linspace(0, n_dst - 1, t_dst_frames)
    src_y = src_of_dst * ((n_src - 1) / max(1, f_src.shape[1] - 1))
    src_map = np.interp(np.arange(n_dst), dst_x, src_y)

    # WSOLA overlap-add with 50% periodic Hann window (sums to exact 1.0)
    win_len = max(64, int(round(0.04 * sr)) & ~1)
    h_out = win_len // 2
    search = max(8, int(round(0.012 * sr)))
    win = (0.5 * (1.0 - np.cos(2.0 * np.pi * np.arange(win_len) / win_len))).astype(np.float32)

    out = np.zeros((n_dst + win_len, 2), dtype=np.float32)
    src_pad = np.pad(src_seg, ((0, win_len + search), (0, 0)), mode="edge")
    src_mono = src_pad.mean(axis=1)
    prev_s = 0

    for k_idx, out_a in enumerate(range(0, n_dst, h_out)):
        ideal_s = int(round(src_map[min(out_a, n_dst - 1)]))
        ideal_s = max(0, min(n_src - 1, ideal_s))
        if k_idx == 0:
            best_s = ideal_s
        else:
            nat = min(n_src - 1, prev_s + h_out)
            ref = src_mono[nat : nat + h_out]
            ref_norm = float(np.dot(ref, ref))
            if ref_norm < 1e-8:
                best_s = ideal_s
            else:
                lo = max(0, ideal_s - search)
                hi = min(n_src, ideal_s + search)
                cands = src_mono[lo : hi + h_out]
                corr = np.correlate(cands, ref, mode="valid")
                best_s = lo + int(np.argmax(corr))
        out[out_a : out_a + win_len] += src_pad[best_s : best_s + win_len] * win[:, None]
        prev_s = best_s

    edge = min(h_out, n_dst // 2)
    if edge > 0:
        out[:edge] = src_seg[:edge] * (1.0 - win[:edge, None]) + out[:edge]
    return out[:n_dst].astype(np.float32)


def _match_spectral_eq(rep: np.ndarray, dst_seg: np.ndarray, sr: int) -> np.ndarray:
    """Apply a smooth, zero-phase spectral EQ curve (±6 dB) to match rep's timbre to dst_seg."""
    n_fft = 2048
    hop = 512
    n = min(len(rep), len(dst_seg))
    if n < n_fft:
        return rep

    win = np.hanning(n_fft).astype(np.float32)

    def _avg_mag(arr: np.ndarray) -> np.ndarray:
        mono = arr[:n].mean(axis=1)
        starts = range(0, n - n_fft + 1, hop)
        acc = np.zeros(n_fft // 2 + 1, dtype=np.float64)
        cnt = 0
        for st in starts:
            spec = np.abs(np.fft.rfft(mono[st : st + n_fft] * win))
            acc += spec ** 2
            cnt += 1
        return np.sqrt(acc / max(1, cnt))

    spec_dst = _avg_mag(dst_seg)
    spec_rep = _avg_mag(rep)
    peak = max(float(spec_dst.max()), float(spec_rep.max()))
    if peak < 1e-5:
        return rep

    eps = max(1e-5, 0.02 * peak)
    diff_db = 20.0 * np.log10((spec_dst + eps) / (spec_rep + eps))
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    core = (freqs >= 100.0) & (freqs <= 8000.0)
    if np.any(core):
        diff_db -= float(np.mean(diff_db[core]))

    # Two-pass boxcar smooth for a broad musical EQ curve, clamped to ±6 dB with band-edge taper.
    k = 19
    kernel = np.ones(k, dtype=np.float64) / k
    for _ in range(2):
        diff_db = np.convolve(np.pad(diff_db, k // 2, mode="edge"), kernel, mode="valid")
    diff_db = np.clip(diff_db, -6.0, 6.0)
    taper = np.ones_like(freqs)
    low = freqs < 120.0
    taper[low] = np.clip((freqs[low] - 50.0) / 70.0, 0.0, 1.0)
    high = freqs > 12000.0
    taper[high] = np.clip((16000.0 - freqs[high]) / 4000.0, 0.0, 1.0)
    gain_curve = (10.0 ** ((diff_db * taper) / 20.0)).astype(np.float32)

    pad = min(1024, len(rep) - 1)
    padded = np.pad(rep, ((pad, pad), (0, 0)), mode="reflect") if pad > 0 else rep
    nfft_sig = 1 << (len(padded) + n_fft).bit_length()
    sig_freqs = np.fft.rfftfreq(nfft_sig, 1.0 / sr)
    h_interp = np.interp(sig_freqs, freqs, gain_curve).astype(np.float32)[:, None]
    out = np.fft.irfft(np.fft.rfft(padded, nfft_sig, axis=0) * h_interp, nfft_sig, axis=0)
    return out[pad : pad + len(rep)].astype(np.float32)


def _match_dynamic_envelope(rep: np.ndarray, dst_seg: np.ndarray, sr: int) -> np.ndarray:
    """Vocal-Rider-style syllable-level dynamics matching (±8 dB) after time alignment."""
    n = min(len(rep), len(dst_seg))
    win = max(1, int(round(0.08 * sr)))
    if n < win * 2:
        return rep

    def _rms_env(arr: np.ndarray) -> np.ndarray:
        e = np.mean(arr[:n].astype(np.float64) ** 2, axis=1)
        pad = win // 2
        ep = np.pad(e, (pad, win - 1 - pad), mode="edge")
        cs = np.concatenate(([0.0], np.cumsum(ep)))
        return np.sqrt(np.maximum(0.0, (cs[win : win + n] - cs[:n]) / win))

    env_dst = _rms_env(dst_seg)
    env_rep = _rms_env(rep)
    peak = max(float(env_dst.max()), float(env_rep.max()))
    if peak < 1e-4:
        return rep

    floor = max(1e-4, 0.05 * peak)
    raw_gain = np.clip(env_dst / np.maximum(env_rep, floor), 0.4, 2.5)
    # Only shape active vocal regions; smoothly relax to 1.0 in breaths/silence.
    active = np.clip((np.minimum(env_dst, env_rep) - floor) / floor, 0.0, 1.0)
    gain = 1.0 + active * (raw_gain - 1.0)

    smooth_n = max(1, int(round(0.10 * sr)))
    k = np.ones(smooth_n, dtype=np.float64) / smooth_n
    pad = smooth_n // 2
    gain = np.convolve(np.pad(gain, (pad, smooth_n - 1 - pad), mode="edge"), k, mode="valid")
    return (rep * gain.astype(np.float32)[:, None]).astype(np.float32)


def _splice_track(
    dst: np.ndarray,
    src: np.ndarray,
    sr: int,
    dst_start: float,
    dst_end: float,
    src_start: float,
    src_end: float | None,
    *,
    offset_ms: float = 0.0,
    crossfade_ms: float = 30.0,
    gain_db: float = 0.0,
    match_loudness: bool = False,
) -> tuple[np.ndarray, float, float]:
    n_dst = len(dst)
    n_src = len(src)
    if n_dst == 0 or n_src == 0:
        raise ValueError("源或目标音频为空")
    dur_dst = n_dst / sr
    ds = max(0.0, min(float(dst_start), dur_dst))
    de = max(0.0, min(float(dst_end), dur_dst))
    if de - ds < 0.05:
        raise ValueError("目标修复区间过短（至少 0.05 秒）")

    # Apply fine timing offset to source start; keep exact target length so song tempo/length stays locked.
    target_len = max(1, int(round((de - ds) * sr)))
    ss_sec = float(src_start) + float(offset_ms) / 1000.0
    if src_end is not None and float(src_end) > float(src_start):
        src_span = max(1, int(round((float(src_end) - float(src_start)) * sr)))
    else:
        src_span = target_len

    s0 = int(round(ss_sec * sr))
    d0 = int(round(ds * sr))
    d1 = min(n_dst, d0 + target_len)
    target_len = d1 - d0
    s1 = min(n_src, max(s0 + 1, s0 + src_span))

    # 1) Auto-align within ±50ms when user left manual offset at 0.
    auto_offset_ms = 0.0
    if abs(float(offset_ms)) < 0.5:
        lag = _auto_align_offset(dst, src, sr, d0, s0, min(target_len, s1 - s0))
        if lag != 0:
            s0 = max(0, s0 + lag)
            s1 = min(n_src, max(s0 + 1, s1 + lag))
            auto_offset_ms = round(lag * 1000.0 / sr, 2)

    # 2) Independently snap dst and src seams to quietest breath/word gaps within ±80ms.
    max_snap = min(int(round(0.08 * sr)), target_len // 4, max(0, (s1 - s0) // 4))
    if max_snap >= 4:
        new_d0 = max(0, d0 + _snap_single_quiet(dst, sr, d0, max_snap))
        new_d1 = min(n_dst, d1 + _snap_single_quiet(dst, sr, d1, max_snap))
        if new_d1 - new_d0 >= max(1, int(round(0.05 * sr))):
            d0, d1 = new_d0, new_d1
            target_len = d1 - d0
        new_s0 = max(0, s0 + _snap_single_quiet(src, sr, s0, max_snap))
        new_s1 = min(n_src, s1 + _snap_single_quiet(src, sr, s1, max_snap))
        if new_s1 - new_s0 >= max(1, int(round(0.05 * sr))):
            s0, s1 = new_s0, new_s1

    # 3) VocAlign-style DTW + WSOLA elastic alignment so syllable rate & word boundaries match dst.
    src_seg = src[max(0, s0) : min(n_src, s1)]
    rep = _elastic_align_wsola(dst[d0:d1], src_seg, sr)

    # 4) Spectral EQ matching so replacement timbre blends into destination.
    rep = _match_spectral_eq(rep, dst[d0:d1], sr)

    auto_gain_db = 0.0
    if match_loudness:
        rms_dst = float(np.sqrt(np.mean(dst[d0:d1] ** 2)))
        rms_rep = float(np.sqrt(np.mean(rep ** 2)))
        if rms_dst > 1e-4 and rms_rep > 1e-4:
            auto_gain = max(0.25, min(4.0, rms_dst / rms_rep))
            auto_gain_db = round(20.0 * math.log10(auto_gain), 2)
            rep *= auto_gain
        rep = _match_dynamic_envelope(rep, dst[d0:d1], sr)

    if abs(float(gain_db)) > 1e-4:
        gain = float(10.0 ** (max(-24.0, min(24.0, float(gain_db))) / 20.0))
        rep *= gain

    # Equal-power crossfade inside [d0, d1] boundaries so total duration & downstream timing stay 100% intact.
    out = dst.copy()
    cf = min(target_len // 2, max(0, int(round(max(0.0, min(500.0, float(crossfade_ms))) * sr / 1000.0))))
    if cf > 1:
        t = np.linspace(0.0, math.pi * 0.5, cf, dtype=np.float32)[:, None]
        fade_in = np.sin(t)
        fade_out = np.cos(t)
        # Left seam: blend dst -> rep
        out[d0 : d0 + cf] = dst[d0 : d0 + cf] * fade_out + rep[:cf] * fade_in
        # Middle body
        if target_len > 2 * cf:
            out[d0 + cf : d1 - cf] = rep[cf : target_len - cf]
        # Right seam: blend rep -> dst
        out[d1 - cf : d1] = rep[target_len - cf :] * fade_out + dst[d1 - cf : d1] * fade_in
    else:
        out[d0:d1] = rep
    return out, auto_gain_db, auto_offset_ms


def patch_audio_to_file(
    dst_wav: Path,
    src_wav: Path,
    out_wav: Path,
    *,
    dst_start: float,
    dst_end: float,
    src_start: float,
    src_end: float | None = None,
    offset_ms: float = 0.0,
    crossfade_ms: float = 30.0,
    gain_db: float = 0.0,
    match_loudness: bool = False,
    companion_wav: Path | None = None,
) -> dict:
    """Splice src segment into dst (optionally remixing with untouched companion stem) and write atomically."""
    dst, sr = read_wav_f32(dst_wav)
    src, src_sr = read_wav_f32(src_wav)
    if src_sr != sr:
        src = _resample_linear(src, src_sr, sr)

    patched, auto_gain_db, auto_offset_ms = _splice_track(
        dst,
        src,
        sr,
        dst_start,
        dst_end,
        src_start,
        src_end,
        offset_ms=offset_ms,
        crossfade_ms=crossfade_ms,
        gain_db=gain_db,
        match_loudness=match_loudness,
    )

    if companion_wav is not None:
        comp, comp_sr = read_wav_f32(companion_wav)
        if comp_sr != sr:
            comp = _resample_linear(comp, comp_sr, sr)
        n = min(len(patched), len(comp))
        mixed = patched[:n] + comp[:n]
        peak = float(np.abs(mixed).max()) if n else 0.0
        if peak > 0.98:
            mixed = mixed * (0.98 / peak)
        final_audio = mixed
    else:
        final_audio = patched

    write_wav_i16_atomic(out_wav, final_audio, sr)
    return {
        "duration": round(len(final_audio) / sr, 3) if sr > 0 else 0.0,
        "sample_rate": sr,
        "auto_gain_db": auto_gain_db,
        "auto_offset_ms": auto_offset_ms,
    }


def mix_vocal_with_inst_to_file(
    vocal_wav: Path,
    inst_wav: Path,
    out_wav: Path,
    *,
    vocal_db: float = 0.0,
    inst_db: float = 0.0,
    offset_ms: float = 0.0,
) -> dict:
    """Mix a vocal stem onto an instrumental stem with gain (dB), offset (ms), and peak limiting."""
    vocal, vocal_sr = read_wav_f32(vocal_wav)
    inst, inst_sr = read_wav_f32(inst_wav)
    if len(vocal) == 0 or vocal_sr <= 0:
        raise ValueError("人声音轨为空")
    if len(inst) == 0 or inst_sr <= 0:
        raise ValueError("伴奏音轨为空")
    if vocal_sr != inst_sr:
        vocal = _resample_linear(vocal, vocal_sr, inst_sr)

    vocal_db = max(-24.0, min(12.0, float(vocal_db)))
    inst_db = max(-24.0, min(12.0, float(inst_db)))
    offset_ms = max(-5000.0, min(5000.0, float(offset_ms)))
    vocal_gain = 10.0 ** (vocal_db / 20.0)
    inst_gain = 10.0 ** (inst_db / 20.0)

    shift = int(round(offset_ms * inst_sr / 1000.0))
    if shift >= 0:
        v_src_start = 0
        v_dst_start = shift
        v_len = len(vocal)
    else:
        v_src_start = -shift
        v_dst_start = 0
        v_len = max(0, len(vocal) - v_src_start)

    out_len = max(len(inst), v_dst_start + v_len)
    mixed = np.zeros((out_len, 2), dtype=np.float32)
    mixed[: len(inst)] += inst * inst_gain
    if v_len > 0:
        mixed[v_dst_start : v_dst_start + v_len] += vocal[v_src_start : v_src_start + v_len] * vocal_gain

    peak = float(np.abs(mixed).max()) if out_len else 0.0
    limited = peak > 0.98
    if limited:
        mixed *= 0.98 / peak

    write_wav_i16_atomic(out_wav, mixed, inst_sr)
    return {
        "duration": round(out_len / inst_sr, 3),
        "sr": inst_sr,
        "peak": round(peak, 4),
        "limited": limited,
        "vocal_db": round(vocal_db, 1),
        "inst_db": round(inst_db, 1),
        "offset_ms": round(offset_ms, 1),
    }


def _db_from_amp(val: float) -> float:
    return round(20.0 * math.log10(val), 2) if val > 1e-12 else -120.0


def _biquad_coeffs_kweight(sr: int) -> tuple[tuple[np.ndarray, np.ndarray], tuple[np.ndarray, np.ndarray]]:
    """ITU-R BS.1770-4 K-weighting high-shelf + RLB high-pass coefficients for any sample rate."""
    fs = float(sr)
    f0, gain_db, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = math.tan(math.pi * f0 / fs)
    vh = 10.0 ** (gain_db / 20.0)
    vb = vh ** 0.4996667741545416
    a0 = 1.0 + k / q + k * k
    shelf_b = np.array([(vh + vb * k / q + k * k) / a0, 2.0 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0], dtype=np.float64)
    shelf_a = np.array([1.0, 2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0], dtype=np.float64)

    f0_hp, q_hp = 38.13547087602444, 0.5003270373238773
    k_hp = math.tan(math.pi * f0_hp / fs)
    a0_hp = 1.0 + k_hp / q_hp + k_hp * k_hp
    hp_b = np.array([1.0, -2.0, 1.0], dtype=np.float64) / a0_hp
    hp_a = np.array([1.0, 2.0 * (k_hp * k_hp - 1.0) / a0_hp, (1.0 - k_hp / q_hp + k_hp * k_hp) / a0_hp], dtype=np.float64)
    return (shelf_b, shelf_a), (hp_b, hp_a)


def _apply_biquad(x: np.ndarray, b: np.ndarray, a: np.ndarray) -> np.ndarray:
    try:
        from scipy.signal import lfilter

        return lfilter(b, a, x)
    except Exception:
        # Pure-numpy impulse-response FFT fallback when scipy is absent in minimal runtimes.
        imp = np.zeros(min(2048, max(256, len(x))), dtype=np.float64)
        y1 = y2 = x1 = x2 = 0.0
        for i in range(len(imp)):
            xi = 1.0 if i == 0 else 0.0
            yi = b[0] * xi + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2
            imp[i] = yi
            x2, x1, y2, y1 = x1, xi, y1, yi
        nfft = 1 << (len(x) + len(imp) - 1).bit_length()
        return np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(imp, nfft), nfft)[: len(x)]


def _lufs_from_power(power: float) -> float:
    return -0.691 + 10.0 * math.log10(power) if power > 1e-18 else -120.0


def _true_peak_factor(sr: int) -> int:
    if sr <= 50_000:
        return 4
    if sr <= 100_000:
        return 2
    return 1


def _kaiser_phase_kernels(factor: int, half: int = 8) -> list[np.ndarray]:
    taps = 2 * half
    beta = 8.0
    i0_beta = float(np.i0(beta))
    kernels: list[np.ndarray] = []
    for phase in range(1, factor):
        offset = phase / factor
        t = np.arange(taps, dtype=np.float64) - (half - 1.0) - offset
        sinc = np.sinc(t)
        pos = (t + half) / float(taps)
        rad = np.maximum(0.0, 1.0 - (2.0 * pos - 1.0) ** 2)
        win = np.i0(beta * np.sqrt(rad)) / i0_beta
        ker = sinc * win
        ker /= np.sum(ker) if abs(np.sum(ker)) > 1e-12 else 1.0
        kernels.append(ker.astype(np.float32))
    return kernels


def _true_peak_envelope(audio: np.ndarray, sr: int) -> np.ndarray:
    """Return per-sample peak estimate across L/R including inter-sample oversampled phases."""
    base = np.max(np.abs(audio), axis=1).astype(np.float32)
    factor = _true_peak_factor(sr)
    if factor == 1 or len(audio) < 32:
        return base
    kernels = _kaiser_phase_kernels(factor)
    peak = base.copy()
    for ker in kernels:
        for ch in range(audio.shape[1]):
            interp = np.abs(np.convolve(audio[:, ch], ker, mode="same"))
            np.maximum(peak, interp, out=peak)
    return peak


def measure_loudness(audio: np.ndarray, sr: int) -> dict:
    """Measure ITU-R BS.1770-4 integrated LUFS, LRA (approx.), RMS, sample peak, and true peak."""
    n = len(audio)
    if n == 0 or sr <= 0:
        return {
            "integrated_lufs": -120.0,
            "loudness_range_lu": 0.0,
            "rms_db": -120.0,
            "sample_peak_db": -120.0,
            "true_peak_db": -120.0,
        }
    (sb, sa), (hb, ha) = _biquad_coeffs_kweight(sr)
    left = _apply_biquad(_apply_biquad(audio[:, 0].astype(np.float64), sb, sa), hb, ha)
    right = _apply_biquad(_apply_biquad(audio[:, 1].astype(np.float64), sb, sa), hb, ha)
    sq = left * left + right * right
    cs = np.concatenate(([0.0], np.cumsum(sq)))

    def _block_lufs(block_sec: float, step_sec: float) -> list[float]:
        blk = max(1, int(round(sr * block_sec)))
        stp = max(1, int(round(sr * step_sec)))
        if n < blk:
            return []
        starts = np.arange(0, n - blk + 1, stp)
        powers = (cs[starts + blk] - cs[starts]) / blk
        return [_lufs_from_power(float(p)) for p in powers if p > 1e-18]

    blk_400 = [p for p in _block_lufs(0.4, 0.1) if p > -70.0]
    if blk_400:
        abs_mean_p = float(np.mean([10.0 ** ((v + 0.691) / 10.0) for v in blk_400]))
        rel_gate = _lufs_from_power(abs_mean_p) - 10.0
        gated = [v for v in blk_400 if v > rel_gate]
        if gated:
            integrated = _lufs_from_power(float(np.mean([10.0 ** ((v + 0.691) / 10.0) for v in gated])))
        else:
            integrated = -120.0
    else:
        integrated = -120.0

    blk_3s = [p for p in _block_lufs(3.0, 1.0) if p > -70.0]
    lra = 0.0
    if len(blk_3s) >= 2:
        st_mean_p = float(np.mean([10.0 ** ((v + 0.691) / 10.0) for v in blk_3s]))
        st_gated = [v for v in blk_3s if v > _lufs_from_power(st_mean_p) - 20.0]
        if len(st_gated) >= 2:
            lra = float(np.percentile(st_gated, 95) - np.percentile(st_gated, 10))

    rms = float(np.sqrt(np.mean(audio.astype(np.float64) ** 2)))
    sample_peak = float(np.max(np.abs(audio)))
    true_peak = float(np.max(_true_peak_envelope(audio, sr)))
    return {
        "integrated_lufs": round(integrated, 2),
        "loudness_range_lu": round(max(0.0, lra), 2),
        "rms_db": _db_from_amp(rms),
        "sample_peak_db": _db_from_amp(sample_peak),
        "true_peak_db": _db_from_amp(true_peak),
    }


def _sigmoid(x: float, centre: float, k: float) -> float:
    z = max(-60.0, min(60.0, k * (x - centre)))
    return 1.0 / (1.0 + math.exp(z))


def _evaluate_artifacts(audio: np.ndarray, sr: int) -> dict:
    """Artifact check matching YuE2 audio-post quality.rs (metallic rolloff, word cuts, hiss ZCR)."""
    mono = audio.mean(axis=1).astype(np.float64)
    n_fft = 2048
    hop = 512
    if len(mono) < n_fft or sr <= 0:
        return {"score": 0.5, "metallic": 0.5, "word_cuts": 0.5, "noise": 0.5, "rolloff_hz": 0.0, "severe_cuts": 0, "moderate_cuts": 0, "zcr": 0.0}

    win = 0.5 * (1.0 - np.cos(2.0 * np.pi * np.arange(n_fft) / (n_fft - 1)))
    frames = np.lib.stride_tricks.sliding_window_view(mono, n_fft)[::hop]
    mags = np.abs(np.fft.rfft(frames * win, axis=1))
    power = mags * mags
    total = np.sum(power, axis=1, keepdims=True)
    cum = np.cumsum(power, axis=1)
    hits = cum >= (total * 0.85)
    rolloff_bins = np.argmax(hits, axis=1)
    rolloff_bins = np.where(np.any(hits, axis=1), rolloff_bins, mags.shape[1] - 1)
    mean_rolloff = float(np.mean(rolloff_bins * sr / n_fft))
    metallic = _sigmoid(mean_rolloff, 3500.0, 0.0015)

    if len(mags) < 2:
        word_cuts, severe, moderate = 0.5, 0, 0
    else:
        flux = np.sqrt(np.sum((mags[1:] - mags[:-1]) ** 2, axis=1))
        f_mean = float(np.mean(flux))
        f_std = float(np.std(flux))
        if f_std < 1e-6:
            word_cuts, severe, moderate = 1.0, 0, 0
        else:
            z = (flux - f_mean) / f_std
            severe = int(np.sum(z > 4.0))
            moderate = int(np.sum((z > 3.0) & (z <= 4.0)))
            severe_pct = severe / len(flux) * 100.0
            moderate_pct = moderate / len(flux) * 100.0
            word_cuts = _sigmoid(severe_pct, 0.04, 100.0) * 0.6 + _sigmoid(moderate_pct, 0.5, 6.0) * 0.4

    crossings = int(np.sum((mono[:-1] >= 0.0) != (mono[1:] >= 0.0)))
    zcr = crossings / max(1, len(mono) - 1) * (sr / 48_000.0)
    noise = math.exp(-((zcr - 0.065) ** 2) / (2.0 * 0.02 ** 2))
    score = metallic * 0.4 + word_cuts * 0.4 + noise * 0.2
    return {
        "score": round(score, 3),
        "metallic": round(metallic, 3),
        "word_cuts": round(word_cuts, 3),
        "noise": round(noise, 3),
        "rolloff_hz": round(mean_rolloff, 1),
        "severe_cuts": severe,
        "moderate_cuts": moderate,
        "zcr": round(zcr, 5),
    }


def analyze_audio_array(audio: np.ndarray, sr: int) -> dict:
    """Compute acoustic QC: loudness, true peak, clipping, dynamic range, stereo correlation, artifacts."""
    n = len(audio)
    loud = measure_loudness(audio, sr)
    abs_audio = np.abs(audio)
    clipped_samples = int(np.sum(abs_audio >= 0.999))
    clipped_ratio = clipped_samples / max(1, abs_audio.size)
    crest_db = round(max(0.0, loud["sample_peak_db"] - loud["rms_db"]), 2) if loud["rms_db"] > -119 else 0.0
    plr_db = round(max(0.0, loud["true_peak_db"] - loud["integrated_lufs"]), 2) if loud["integrated_lufs"] > -119 else 0.0

    left = audio[:, 0].astype(np.float64)
    right = audio[:, 1].astype(np.float64)
    el = float(np.dot(left, left))
    er = float(np.dot(right, right))
    if el < 1e-12 or er < 1e-12:
        corr = 1.0
    else:
        corr = float(np.clip(np.dot(left, right) / math.sqrt(el * er), -1.0, 1.0))
    mid_rms = float(np.sqrt(np.mean(((left + right) * 0.5) ** 2))) if n else 0.0
    side_rms = float(np.sqrt(np.mean(((left - right) * 0.5) ** 2))) if n else 0.0
    ms_ratio_db = round(20.0 * math.log10(mid_rms / side_rms), 2) if mid_rms > 1e-12 and side_rms > 1e-12 else 120.0

    artifacts = _evaluate_artifacts(audio, sr)
    issues: list[str] = []
    if clipped_samples > 0:
        issues.append("clipping")
    if loud["true_peak_db"] > -0.1:
        issues.append("true_peak_hot")
    if corr < 0.0:
        issues.append("phase_inversion")
    if loud["integrated_lufs"] > -60 and crest_db < 5.0:
        issues.append("low_dynamic_range")
    if artifacts["noise"] < 0.35:
        issues.append("high_hiss")
    if artifacts["metallic"] < 0.35:
        issues.append("metallic_top")
    if artifacts["severe_cuts"] > 2:
        issues.append("word_cuts")

    return {
        "duration": round(n / sr, 3) if sr > 0 else 0.0,
        "sample_rate": int(sr),
        "clipping": {
            "clipped_samples": clipped_samples,
            "clipped_ratio": round(clipped_ratio, 6),
            "sample_peak_db": loud["sample_peak_db"],
            "true_peak_db": loud["true_peak_db"],
            "is_clipping": bool(clipped_samples > 0 or loud["true_peak_db"] > -0.1),
        },
        "dynamic_range": {
            "integrated_lufs": loud["integrated_lufs"],
            "rms_db": loud["rms_db"],
            "crest_factor_db": crest_db,
            "plr_db": plr_db,
            "loudness_range_lu": loud["loudness_range_lu"],
        },
        "stereo": {
            "correlation": round(corr, 4),
            "mid_side_ratio_db": ms_ratio_db,
            "phase_warning": bool(corr < 0.0),
        },
        "artifacts": artifacts,
        "issues": issues,
    }


def analyze_audio_quality(wav_path: Path) -> dict:
    audio, sr = read_wav_f32(wav_path)
    return analyze_audio_array(audio, sr)


def apply_true_peak_limiter(
    audio: np.ndarray,
    sr: int,
    *,
    ceiling_db: float = -1.0,
    lookahead_ms: float = 1.5,
    release_ms: float = 180.0,
) -> tuple[np.ndarray, bool]:
    """Smooth vectorized lookahead limiter targeting true-peak ceiling_db."""
    ceiling_db = max(-12.0, min(-0.05, float(ceiling_db)))
    ceiling = float(10.0 ** (ceiling_db / 20.0))
    n = len(audio)
    if n == 0 or sr <= 0:
        return audio.copy(), False
    env = _true_peak_envelope(audio, sr)
    if float(np.max(env)) <= ceiling:
        return audio.copy(), False

    needed = np.minimum(1.0, ceiling / np.maximum(env, 1e-12)).astype(np.float32)
    # Control-rate (0.5 ms) block min + lookahead keeps peak limiting O(n) fast on long tracks.
    blk = max(1, int(round(0.0005 * sr)))
    n_blk = (n + blk - 1) // blk
    padded_g = np.pad(needed, (0, n_blk * blk - n), mode="edge").reshape(n_blk, blk)
    g_blk = np.min(padded_g, axis=1).astype(np.float64)
    la_blk = max(1, int(math.ceil(lookahead_ms / 0.5)))
    if la_blk > 0 and n_blk > 1:
        win_blk = np.pad(g_blk, la_blk, mode="constant", constant_values=1.0)
        g_blk = np.min(np.lib.stride_tricks.sliding_window_view(win_blk, 2 * la_blk + 1), axis=1)

    alpha = math.exp(-float(blk) / max(1.0, release_ms * sr / 1000.0))
    smooth_blk = np.empty_like(g_blk)
    cur = 1.0
    for i, target in enumerate(g_blk):
        cur = target if target < cur else (alpha * cur + (1.0 - alpha) * target)
        smooth_blk[i] = cur
    centers = np.minimum(n - 1, np.arange(n_blk) * blk + blk // 2)
    gain = np.interp(np.arange(n), centers, smooth_blk).astype(np.float32)
    np.minimum(gain, needed, out=gain)
    out = audio * gain[:, None]

    # One final true-peak trim pass catches residual inter-sample overshoot from rapid gain curves.
    tp = float(np.max(_true_peak_envelope(out, sr)))
    if tp > ceiling:
        out = out * (ceiling / tp)
    return out.astype(np.float32), True


def normalize_loudness(
    audio: np.ndarray,
    sr: int,
    *,
    target_lufs: float = -14.0,
    ceiling_db: float = -1.0,
) -> tuple[np.ndarray, dict]:
    """Normalize integrated loudness to target_lufs with true-peak brickwall limiting."""
    target_lufs = max(-30.0, min(-5.0, float(target_lufs)))
    before = measure_loudness(audio, sr)
    if before["integrated_lufs"] <= -100.0:
        out, limited = apply_true_peak_limiter(audio, sr, ceiling_db=ceiling_db)
        return out, {"gain_db": 0.0, "limited": limited, "target_lufs": target_lufs}
    delta_db = max(-24.0, min(24.0, target_lufs - before["integrated_lufs"]))
    gained = audio * float(10.0 ** (delta_db / 20.0))
    out, limited = apply_true_peak_limiter(gained, sr, ceiling_db=ceiling_db)
    return out.astype(np.float32), {"gain_db": round(delta_db, 2), "limited": limited, "target_lufs": target_lufs}


def dehiss_audio(
    audio: np.ndarray,
    sr: int,
    *,
    strength: float = 0.35,
    smoothing: float = 0.5,
    mix: float = 1.0,
) -> np.ndarray:
    """Gentle spectral-subtraction de-hiss following YuE2 audio-post denoise.rs (vectorized numpy)."""
    strength = max(0.0, min(1.0, float(strength)))
    smoothing = max(0.0, min(1.0, float(smoothing)))
    mix = max(0.0, min(1.0, float(mix)))
    n = len(audio)
    n_fft = 4096
    hop = n_fft // 4
    if strength <= 0.0 or mix <= 0.0 or n < n_fft:
        return audio.copy()

    win = np.hanning(n_fft).astype(np.float32)
    pad = n_fft // 2
    padded = np.pad(audio, ((pad, pad + hop), (0, 0)), mode="reflect")
    starts = np.arange(0, len(padded) - n_fft + 1, hop)
    frames_l = np.stack([padded[s : s + n_fft, 0] * win for s in starts])
    frames_r = np.stack([padded[s : s + n_fft, 1] * win for s in starts])
    spec_l = np.fft.rfft(frames_l, axis=1)
    spec_r = np.fft.rfft(frames_r, axis=1)

    mag_mid = 0.5 * (np.abs(spec_l) + np.abs(spec_r))
    # 10th percentile over time + median across nearby bins isolates broadband hiss from held notes.
    p10 = np.percentile(mag_mid, 10, axis=0)
    bins = len(p10)
    noise = np.empty_like(p10)
    for b in range(bins):
        half = max(6, b // 24)
        noise[b] = float(np.median(p10[max(0, b - half) : min(bins, b + half + 1)]))

    over_sub = 0.5 + 3.0 * strength
    floor_val = 0.02
    sig_sq = mag_mid * mag_mid
    noi_sq = (noise * over_sub) ** 2
    mask = np.where(sig_sq > 1e-12, np.maximum(floor_val, np.sqrt(np.maximum(0.0, 1.0 - noi_sq / np.maximum(sig_sq, 1e-12)))), floor_val).astype(np.float32)

    # Smooth mask over frequency (small box blur) and over time (exponential release).
    blur_w = 1 + int(round(2.0 * smoothing)) * 2
    if blur_w > 1:
        ker = np.ones(blur_w, dtype=np.float32) / blur_w
        mask = np.apply_along_axis(lambda row: np.convolve(np.pad(row, blur_w // 2, mode="edge"), ker, mode="valid"), 1, mask)
    rel = 0.45 + 0.45 * smoothing
    atk = 0.25
    for f_idx in range(1, len(mask)):
        prev = mask[f_idx - 1]
        cur = mask[f_idx]
        coeff = np.where(cur > prev, atk, rel)
        mask[f_idx] = coeff * prev + (1.0 - coeff) * cur

    wet_l_frames = np.fft.irfft(spec_l * mask, n=n_fft, axis=1) * win
    wet_r_frames = np.fft.irfft(spec_r * mask, n=n_fft, axis=1) * win
    out_len = len(padded)
    wet_l = np.zeros(out_len, dtype=np.float32)
    wet_r = np.zeros(out_len, dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)
    win_sq = win * win
    for i, s in enumerate(starts):
        wet_l[s : s + n_fft] += wet_l_frames[i]
        wet_r[s : s + n_fft] += wet_r_frames[i]
        norm[s : s + n_fft] += win_sq
    valid = norm > 1e-6
    wet_l[valid] /= norm[valid]
    wet_r[valid] /= norm[valid]
    wet = np.stack([wet_l[pad : pad + n], wet_r[pad : pad + n]], axis=1)
    return ((1.0 - mix) * audio + mix * wet).astype(np.float32)


def master_audio_to_file(
    target_wav: Path,
    out_wav: Path,
    *,
    companion_wavs: list[Path] | None = None,
    dehiss: float = 0.0,
    normalize: bool = True,
    target_lufs: float = -14.0,
    true_peak_db: float = -1.0,
) -> dict:
    """Process full audio or single stem (+ optional remix with companion stems), QC before/after, write atomically."""
    audio, sr = read_wav_f32(target_wav)
    if len(audio) == 0 or sr <= 0:
        raise ValueError("音频为空")

    before_qc = analyze_audio_array(audio, sr)
    processed = audio
    dehiss_strength = max(0.0, min(1.0, float(dehiss)))
    if dehiss_strength > 0.0:
        processed = dehiss_audio(processed, sr, strength=dehiss_strength)

    remixed = False
    if companion_wavs:
        out_len = len(processed)
        comps: list[np.ndarray] = []
        for cp in companion_wavs:
            c_arr, c_sr = read_wav_f32(cp)
            if c_sr != sr:
                c_arr = _resample_linear(c_arr, c_sr, sr)
            out_len = max(out_len, len(c_arr))
            comps.append(c_arr)
        mixed = np.zeros((out_len, 2), dtype=np.float32)
        mixed[: len(processed)] += processed
        for c_arr in comps:
            mixed[: len(c_arr)] += c_arr
        processed = mixed
        remixed = True

    norm_info: dict = {"gain_db": 0.0, "limited": False, "target_lufs": float(target_lufs)}
    if normalize:
        processed, norm_info = normalize_loudness(processed, sr, target_lufs=target_lufs, ceiling_db=true_peak_db)
    else:
        processed, limited = apply_true_peak_limiter(processed, sr, ceiling_db=true_peak_db)
        norm_info["limited"] = limited

    write_wav_i16_atomic(out_wav, processed, sr)
    after_qc = analyze_audio_array(processed, sr)
    return {
        "duration": round(len(processed) / sr, 3),
        "sample_rate": int(sr),
        "applied": {
            "dehiss": round(dehiss_strength, 2),
            "normalize": bool(normalize),
            "target_lufs": round(float(target_lufs), 1),
            "true_peak_db": round(float(true_peak_db), 2),
            "gain_db": norm_info["gain_db"],
            "limited": bool(norm_info["limited"]),
            "remixed": remixed,
            "companion_count": len(companion_wavs or []),
        },
        "before_qc": before_qc,
        "after_qc": after_qc,
    }
