"""Audio stem separation module for ACE-Music using torchaudio HDEMUCS."""

from __future__ import annotations

import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch
import torchaudio

CHUNK_SECONDS = 10
OVERLAP_SECONDS = 1
MIN_CUDA_FREE_BYTES = int(1.5 * 1024**3)
DOWNLOAD_CHUNK_BYTES = 256 * 1024
DOWNLOAD_ATTEMPTS = 4

_MODEL_CACHE: dict[str, Any] = {}
_STEM_LOCK = threading.Lock()

STEM_LABELS = {
    "vocals": "人声",
    "instrumental": "伴奏",
    "drums": "鼓",
    "bass": "贝斯",
    "other": "其他",
}


def _ensure_hdemucs_weights(bundle, on_progress=None) -> Path:
    dest = Path(torch.hub.get_dir()) / "torchaudio" / Path(bundle._model_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and dest.stat().st_size > 0:
        return dest

    url = f"https://download.pytorch.org/torchaudio/{bundle._model_path}"
    part = dest.with_suffix(dest.suffix + ".part")
    last_err: Exception | None = None

    for attempt in range(1, DOWNLOAD_ATTEMPTS + 1):
        use_proxy = (attempt % 2) == 1
        opener = (
            urllib.request.build_opener()
            if use_proxy
            else urllib.request.build_opener(urllib.request.ProxyHandler({}))
        )
        existing = part.stat().st_size if part.is_file() else 0
        req = urllib.request.Request(url)
        if existing > 0:
            req.add_header("Range", f"bytes={existing}-")

        try:
            try:
                resp = opener.open(req, timeout=60)
            except urllib.error.HTTPError as exc:
                if exc.code == 416 and part.is_file():
                    part.unlink(missing_ok=True)
                    existing = 0
                    resp = opener.open(urllib.request.Request(url), timeout=60)
                else:
                    raise

            with resp:
                status = getattr(resp, "status", 200)
                is_partial = status == 206 and existing > 0
                offset = existing if is_partial else 0
                content_len = resp.headers.get("Content-Length")
                expected_total = (offset + int(content_len)) if content_len and content_len.isdigit() else None
                mode = "ab" if is_partial else "wb"
                done = offset
                last_emit = 0.0

                with open(part, mode) as f:
                    while True:
                        chunk = resp.read(DOWNLOAD_CHUNK_BYTES)
                        if not chunk:
                            break
                        f.write(chunk)
                        done += len(chunk)
                        now = time.monotonic()
                        if on_progress and (now - last_emit >= 0.5 or (expected_total and done >= expected_total)):
                            last_emit = now
                            mb = done / (1024 * 1024)
                            if expected_total:
                                total_mb = expected_total / (1024 * 1024)
                                msg = f"正在下载 HDemucs 权重 ({mb:.1f}/{total_mb:.1f} MB)..."
                            else:
                                msg = f"正在下载 HDemucs 权重 ({mb:.1f} MB)..."
                            on_progress("load_model", msg, done, expected_total)

                if expected_total is not None and done != expected_total:
                    raise IOError(f"下载不完整 ({done}/{expected_total} bytes)")
                part.replace(dest)
                return dest
        except Exception as exc:
            last_err = exc
            if on_progress and attempt < DOWNLOAD_ATTEMPTS:
                via = "代理" if use_proxy else "直连"
                on_progress("load_model", f"下载 HDemucs 权重失败（{via}），正在重试 ({attempt}/{DOWNLOAD_ATTEMPTS})...", None, None)

    raise RuntimeError(
        f"下载 HDemucs 权重失败：{last_err}。请检查网络/代理设置，或在「多轨 Studio (audio.cpp)」中使用已安装的分轨模型。"
    )


def _get_hdemucs(on_progress=None):
    if "bundle" not in _MODEL_CACHE:
        bundle = torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS
        _ensure_hdemucs_weights(bundle, on_progress=on_progress)
        model = bundle.get_model().eval()
        _MODEL_CACHE["bundle"] = (bundle, model)
    return _MODEL_CACHE["bundle"]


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


def _separate_chunks(
    model: torch.nn.Module,
    mix: torch.Tensor,
    sample_rate: int,
    device: torch.device,
    on_progress=None,
) -> torch.Tensor:
    """Run overlap-add chunked separation on (1, 2, T) tensor -> (4, 2, T) on CPU."""
    total_len = mix.shape[-1]
    chunk_len = CHUNK_SECONDS * sample_rate
    overlap = OVERLAP_SECONDS * sample_rate
    stride = chunk_len - overlap
    assert stride > 0

    starts = list(range(0, total_len, stride))
    if len(starts) > 1 and starts[-1] + chunk_len > total_len and starts[-2] + chunk_len >= total_len:
        starts.pop()
    total_chunks = max(1, len(starts))
    dev_label = "GPU" if device.type == "cuda" else "CPU"

    num_sources = len(model.sources)
    out = torch.zeros((num_sources, 2, total_len), dtype=torch.float32)
    weight = torch.zeros(total_len, dtype=torch.float32)

    fade = torch.ones(chunk_len, dtype=torch.float32)
    if overlap > 0:
        ramp = torch.linspace(0.0, 1.0, overlap)
        fade[:overlap] = ramp
        fade[-overlap:] = 1.0 - ramp

    model.to(device)
    try:
        if on_progress:
            on_progress("separate", f"正在分离音轨 ({dev_label})...", 0, total_chunks)
        with torch.inference_mode():
            for idx, start in enumerate(starts, 1):
                end = min(total_len, start + chunk_len)
                seg = mix[..., start:end]
                seg_len = seg.shape[-1]
                if seg_len < chunk_len:
                    seg = torch.nn.functional.pad(seg, (0, chunk_len - seg_len))
                ref = seg.mean(0, keepdim=True)
                std = ref.std().clamp_min(1e-5)
                mean = ref.mean()
                norm_seg = (seg - mean) / std
                est = model(norm_seg.to(device))[0].cpu()
                est = est * std + mean

                w = fade[:seg_len].clone()
                if start == 0 and overlap > 0:
                    w[: min(overlap, seg_len)] = 1.0
                if end == total_len and overlap > 0:
                    tail = min(overlap, seg_len)
                    w[-tail:] = 1.0

                out[..., start:end] += est[:, :, :seg_len] * w
                weight[start:end] += w
                if on_progress:
                    on_progress("separate", f"正在分离音轨 ({dev_label} · {idx}/{total_chunks} 段)...", idx, total_chunks)
                if end == total_len:
                    break
        return out / weight.clamp_min(1e-6)
    finally:
        if device.type == "cuda":
            model.to("cpu")
            torch.cuda.empty_cache()


def separate_stems_for_session(vdir: Path, wav_path: Path, on_progress=None) -> list[dict[str, str]]:
    """Separate wav_path into stems under vdir/studio-stems and return stem metadata."""
    stems_dir = vdir / "studio-stems"
    stems_dir.mkdir(parents=True, exist_ok=True)

    with _STEM_LOCK:
        if on_progress:
            msg = "正在准备 HDemucs 分轨模型..." if "bundle" in _MODEL_CACHE else "正在加载 HDemucs 分轨模型（首次需下载权重）..."
            on_progress("load_model", msg, None, None)
        bundle, model = _get_hdemucs(on_progress=on_progress)
        target_sr = bundle.sample_rate

        if on_progress:
            on_progress("prepare", "正在读取并重采样音频...", None, None)
        data, sr = sf.read(str(wav_path), dtype="float32", always_2d=True)
        if data.shape[1] == 1:
            data = np.repeat(data, 2, axis=1)
        elif data.shape[1] > 2:
            data = data[:, :2]

        wav = torch.from_numpy(data.T).unsqueeze(0)  # (1, 2, T)
        if sr != target_sr:
            wav = torchaudio.functional.resample(wav, sr, target_sr)

        device = _pick_device()
        sources = _separate_chunks(model, wav, target_sr, device, on_progress=on_progress)
        src_map = {name: sources[idx] for idx, name in enumerate(model.sources)}
        src_map["instrumental"] = src_map["drums"] + src_map["bass"] + src_map["other"]

        stem_names = ("vocals", "instrumental", "drums", "bass", "other")
        for idx, name in enumerate(stem_names, 1):
            if on_progress:
                on_progress("export", f"正在保存分轨音频 ({STEM_LABELS[name]} · {idx}/{len(stem_names)})...", idx - 1, len(stem_names))
            tensor = src_map[name].clamp(-1.0, 1.0).numpy().T
            out_file = stems_dir / f"{name}.wav"
            tmp = stems_dir / f"{name}.wav.part"
            sf.write(str(tmp), tensor, target_sr, subtype="PCM_16", format="WAV")
            tmp.replace(out_file)
        if on_progress:
            on_progress("export", "分轨音频保存完成", len(stem_names), len(stem_names))

    return [{"id": k, "label": STEM_LABELS[k]} for k in ("vocals", "instrumental", "drums", "bass", "other")]
