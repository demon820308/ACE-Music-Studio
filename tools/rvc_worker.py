#!/usr/bin/env python3
"""Standalone CLI worker for top-tier vocal separation + fairseq-free RVC v2 training & cover inference.

Emits newline-delimited JSON status/progress events to stdout so both CLI users
and ui/server.py can consume progress cleanly.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Optional

import faiss
import librosa
import numpy as np
import scipy.signal as signal
import soundfile as sf
import torch
import torch.nn as nn
import torch.nn.functional as F
from huggingface_hub import hf_hub_download, snapshot_download
from sklearn.cluster import MiniBatchKMeans
from torch.utils.data import DataLoader, Dataset
from transformers import HubertModel

# Allow running both as `python ui/rvc_worker.py` and imported from ui/
TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from rvc.models import (  # noqa: E402
    MultiPeriodDiscriminatorV2,
    RVC_V2_40K_CONFIG,
    RVC_V2_48K_CONFIG,
    RVC_V2_TRAIN_CONFIGS,
    SynthesizerTrnMs768NSFsid,
    build_synthesizer_from_ckpt,
    discriminator_loss,
    feature_loss,
    generator_loss,
    kl_loss,
    mel_spectrogram_torch,
    slice_segments,
    spectrogram_torch,
)
from rvc.rmvpe import RMVPE  # noqa: E402

SEPARATOR_MODELS = {
    "vocals": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
    "karaoke": "mel_band_roformer_karaoke_gabox.ckpt",
    "dereverb": "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt",
}
KARAOKE_MODELS = {
    "aufr33_viperx": "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
    "gabox": "mel_band_roformer_karaoke_gabox.ckpt",
}
DEREVERB_MODELS = {
    "anvuew": "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
    "less_aggressive": "dereverb_mel_band_roformer_less_aggressive_anvuew_sdr_18.8050.ckpt",
}

RVC_FILES = [
    ("lj1995/VoiceConversionWebUI", "rmvpe.pt", "rmvpe.pt"),
]
# Pretrained RVC v2 base models with authoritative HuggingFace LFS SHA-256 hashes.
# Order defines auto-selection priority (best singing quality first).
PRETRAINED_BASES: dict[str, dict[str, tuple[tuple[str, str, str, str], tuple[str, str, str, str]]]] = {
    "klm43_x3": {
        "40k": (
            ("Politrees/RVC_resources", "pretrained/v2/40k/KLM/G_KLM43_X3_40k.pth", "pretrained_v2/G_KLM43_X3_40k.pth", "5d74015b43bdfa113677a3345e4ad13f40b281f7d0e5dfaec9107c1e6013447d"),
            ("Politrees/RVC_resources", "pretrained/v2/40k/KLM/D_KLM43_X3_40k.pth", "pretrained_v2/D_KLM43_X3_40k.pth", "ae73eb722b17a628de4403fa5f87094e731f1d49ed5b56e07de46ae561ae8078"),
        ),
        "48k": (
            ("Politrees/RVC_resources", "pretrained/v2/48k/KLM/G_KLM43_X3_48k.pth", "pretrained_v2/G_KLM43_X3_48k.pth", "a7e6f63aee6dba6854f89628fb220b8890dffb33d20dd3da93ea8170774ee026"),
            ("Politrees/RVC_resources", "pretrained/v2/48k/KLM/D_KLM43_X3_48k.pth", "pretrained_v2/D_KLM43_X3_48k.pth", "c20b7d4e2d8efae2e670ad41c63964b570899a7af98d98d84911a8fc216a0e3c"),
        ),
    },
    "titan": {
        "40k": (
            ("blaise-tk/TITAN", "models/medium/40k/pretrained/G-f040k-TITAN-Medium.pth", "pretrained_v2/G-f040k-TITAN-Medium.pth", "217de2fd349f48856aa6a6d9d1257b07a0addccde7b69fc7b22097f1fee5924d"),
            ("blaise-tk/TITAN", "models/medium/40k/pretrained/D-f040k-TITAN-Medium.pth", "pretrained_v2/D-f040k-TITAN-Medium.pth", "bc804da752ba9cb8e3aaa90ad102edc0a6e7f033c90db53bfcce135f100d5ad1"),
        ),
        "48k": (
            ("blaise-tk/TITAN", "models/medium/48k/pretrained/G-f048k-TITAN-Medium.pth", "pretrained_v2/G-f048k-TITAN-Medium.pth", "51a6dc93687f7e1a6051be3dec958289958c9c738d5c520e4fa956e7886ee153"),
            ("blaise-tk/TITAN", "models/medium/48k/pretrained/D-f048k-TITAN-Medium.pth", "pretrained_v2/D-f048k-TITAN-Medium.pth", "4999a5b66aec0a9ab7e845063eeb242e47a611ab0e6260fb0b5ca44a7c5bbc44"),
        ),
    },
    "lj1995": {
        "40k": (
            ("lj1995/VoiceConversionWebUI", "pretrained_v2/f0G40k.pth", "pretrained_v2/f0G40k.pth", "3b2c44035e782c4b14ddc0bede9e2f4a724d025cd073f736d4f43708453adfcb"),
            ("lj1995/VoiceConversionWebUI", "pretrained_v2/f0D40k.pth", "pretrained_v2/f0D40k.pth", "6b6ab091e70801b28e3f41f335f2fc5f3f35c75b39ae2628d419644ec2b0fa09"),
        ),
    },
}
CONTENTVEC_REPO = "lengyue233/content-vec-best"

SR_TRAIN = 40000
HOP_TRAIN = 400
N_FFT = 2048
WIN_LENGTH = 2048
F0_MIN = 50.0
F0_MAX = 1100.0
F0_MEL_MIN = 1127.0 * math.log(1.0 + F0_MIN / 700.0)
F0_MEL_MAX = 1127.0 * math.log(1.0 + F0_MAX / 700.0)


def emit(event: str, **payload: Any) -> None:
    record = {"event": event, **payload}
    print(json.dumps(record, ensure_ascii=False), flush=True)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_write_bytes(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, dest)


def atomic_write_json(dest: Path, obj: Any) -> None:
    atomic_write_bytes(dest, json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8"))


def atomic_torch_save(dest: Path, obj: Any) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    torch.save(obj, str(tmp))
    os.replace(tmp, dest)


def atomic_write_wav(dest: Path, audio: np.ndarray, sr: int) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    sf.write(str(tmp), audio, sr, format="WAV", subtype="PCM_16")
    os.replace(tmp, dest)


def default_models_dir() -> Path:
    return Path(os.environ.get("ACEMUSIC_MODELS_DIR", str(REPO_ROOT / "models")))


def load_audio_mono(path: Path, sr: int) -> np.ndarray:
    audio, _ = librosa.load(str(path), sr=sr, mono=True)
    return audio.astype(np.float32)


def load_audio_stereo(path: Path, sr: int) -> np.ndarray:
    audio, _ = librosa.load(str(path), sr=sr, mono=False)
    if audio.ndim == 1:
        audio = np.stack([audio, audio], axis=0)
    elif audio.shape[0] > 2:
        audio = audio[:2]
    return audio.T.astype(np.float32)  # (N, 2)


class HubertModelWithFinalProj(HubertModel):
    def __init__(self, config):
        super().__init__(config)
        self.final_proj = nn.Linear(config.hidden_size, config.classifier_proj_size)


class ContentVecExtractor:
    def __init__(self, model_dir: Path, device: str = "cuda", is_half: bool = True):
        self.device = torch.device(device if torch.cuda.is_available() else "cpu")
        self.is_half = bool(is_half and self.device.type == "cuda")
        self.model = HubertModelWithFinalProj.from_pretrained(str(model_dir))
        self.model.eval()
        if self.is_half:
            self.model = self.model.half()
        self.model = self.model.to(self.device)

    @torch.no_grad()
    def extract(self, audio_16k: np.ndarray, version: str = "v2") -> torch.Tensor:
        """Return (1, T_frames, 768 or 256) tensor on self.device."""
        feats = torch.from_numpy(audio_16k).float()
        if feats.ndim == 2:
            feats = feats.mean(-1)
        feats = feats.unsqueeze(0).to(self.device)
        if self.is_half:
            feats = feats.half()
        outputs = self.model(feats, output_hidden_states=True)
        if version == "v2":
            hidden = outputs.last_hidden_state
        else:
            hidden = self.model.final_proj(outputs.hidden_states[9])
        return hidden


def f0_to_coarse(f0: np.ndarray) -> np.ndarray:
    f0_mel = 1127.0 * np.log(1.0 + f0 / 700.0)
    f0_mel[f0_mel > 0] = (f0_mel[f0_mel > 0] - F0_MEL_MIN) * 254.0 / (F0_MEL_MAX - F0_MEL_MIN) + 1.0
    f0_mel[f0_mel <= 1.0] = 1.0
    f0_mel[f0_mel > 255.0] = 255.0
    return np.rint(f0_mel).astype(np.int64)


def median_voiced_f0(f0: np.ndarray) -> float:
    voiced = f0[f0 > 40.0]
    if voiced.size == 0:
        return 0.0
    return float(np.median(voiced))


def f0_range_stats(f0_voiced: np.ndarray) -> dict[str, float]:
    if f0_voiced.size == 0:
        return {"f0_p05_hz": 0.0, "f0_p50_hz": 0.0, "f0_p95_hz": 0.0}
    p05, p50, p95 = np.percentile(f0_voiced, [5, 50, 95])
    return {
        "f0_p05_hz": round(float(p05), 2),
        "f0_p50_hz": round(float(p50), 2),
        "f0_p95_hz": round(float(p95), 2),
    }


def estimate_song_f0(vocals_16k: np.ndarray, rmvpe: "RMVPE") -> dict[str, float]:
    # Sample up to 120s (3 x 40s spread across verse & chorus for longer tracks)
    win = 16000 * 40
    total = len(vocals_16k)
    if total <= win * 3:
        slices = [vocals_16k]
    else:
        starts = [min(total - win, int(total * r)) for r in (0.1, 0.4, 0.7)]
        slices = [vocals_16k[s : s + win] for s in starts]
    voiced_chunks = []
    for sl in slices:
        if len(sl) < 1600:
            continue
        v = rmvpe.infer_from_audio(sl, thred=0.03)
        v = v[v > 40.0]
        if v.size > 0:
            voiced_chunks.append(v)
    return f0_range_stats(np.concatenate(voiced_chunks)) if voiced_chunks else f0_range_stats(np.array([], dtype=np.float32))


def _with_hf_fallback(fn):
    endpoints = ["https://huggingface.co", "https://hf-mirror.com"]
    env_ep = os.environ.get("HF_ENDPOINT", "").strip()
    if env_ep and env_ep not in endpoints:
        endpoints.insert(0, env_ep)
    last_err: Optional[Exception] = None
    for idx, ep in enumerate(endpoints):
        try:
            return fn(ep)
        except Exception as err:
            last_err = err
            if idx + 1 < len(endpoints):
                emit("log", message=f"Download from {ep} failed ({err}), retrying via {endpoints[idx + 1]}")
    raise last_err  # type: ignore[misc]


def resolve_pretrained_base(rvc_dir: Path, sr_tag: str, base_pref: str = "auto") -> tuple[str, Path, Path]:
    pref = (base_pref or "auto").strip().lower()
    candidates = list(PRETRAINED_BASES.keys()) if pref == "auto" else [pref]
    for name in candidates:
        spec = PRETRAINED_BASES.get(name, {}).get(sr_tag)
        if not spec:
            continue
        g_path = rvc_dir / spec[0][2]
        d_path = rvc_dir / spec[1][2]
        if g_path.is_file() and d_path.is_file():
            return name, g_path, d_path
    raise FileNotFoundError(
        f"Pretrained RVC v2 base model not found for sr={sr_tag}, base={pref}. "
        f"Run: download-models --base {pref if pref != 'auto' else 'klm43_x3'} --sample-rate {sr_tag}"
    )


def _download_checked_file(
    rvc_dir: Path,
    manifest: dict[str, str],
    repo_id: str,
    remote_name: str,
    rel_local: str,
    auth_sha256: str | None = None,
) -> None:
    dest = rvc_dir / rel_local
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        cached = _with_hf_fallback(
            lambda ep, r=repo_id, f=remote_name: hf_hub_download(repo_id=r, filename=f, endpoint=ep)
        )
        tmp = dest.with_name(dest.name + ".part")
        shutil.copy2(cached, tmp)
        os.replace(tmp, dest)
    digest = sha256_file(dest)
    expected = auth_sha256 or manifest.get(rel_local)
    if expected and expected != digest:
        raise RuntimeError(f"SHA-256 mismatch for {dest}: expected {expected}, got {digest}")
    manifest[rel_local] = digest


def cmd_download_models(args: argparse.Namespace) -> int:
    models_root = Path(args.models_dir)
    rvc_dir = models_root / "rvc"
    sep_dir = models_root / "separator"
    rvc_dir.mkdir(parents=True, exist_ok=True)
    sep_dir.mkdir(parents=True, exist_ok=True)

    manifest_path = rvc_dir / "checksums.json"
    manifest = json.loads(manifest_path.read_text("utf-8")) if manifest_path.exists() else {}

    base_name = getattr(args, "base", "klm43_x3") or "klm43_x3"
    sr_arg = getattr(args, "sample_rate", "all") or "all"
    sr_tags = list(PRETRAINED_BASES[base_name].keys()) if sr_arg == "all" else [sr_arg]
    base_files: list[tuple[str, str, str, str]] = []
    for tag in sr_tags:
        pair = PRETRAINED_BASES[base_name].get(tag)
        if not pair:
            raise ValueError(f"Base model '{base_name}' does not provide sample rate '{tag}'")
        base_files.extend(pair)

    total_steps = len(RVC_FILES) + len(base_files) + 1 + (0 if args.skip_separator else len(SEPARATOR_MODELS))
    done = 0

    for repo_id, remote_name, rel_local in RVC_FILES:
        emit("progress", stage="download", progress=done / total_steps, message=f"Downloading {rel_local}")
        _download_checked_file(rvc_dir, manifest, repo_id, remote_name, rel_local)
        done += 1

    for repo_id, remote_name, rel_local, auth_sha256 in base_files:
        emit("progress", stage="download", progress=done / total_steps, message=f"Downloading {rel_local}")
        _download_checked_file(rvc_dir, manifest, repo_id, remote_name, rel_local, auth_sha256=auth_sha256)
        done += 1

    cv_dir = rvc_dir / "content-vec-best"
    cv_dir.mkdir(parents=True, exist_ok=True)
    for cv_file in ("config.json", "pytorch_model.bin"):
        cv_dest = cv_dir / cv_file
        if not cv_dest.exists():
            emit("progress", stage="download", progress=done / total_steps, message=f"Downloading ContentVec-best/{cv_file}")
            cached = _with_hf_fallback(
                lambda ep, f=cv_file: hf_hub_download(repo_id=CONTENTVEC_REPO, filename=f, endpoint=ep)
            )
            tmp = cv_dest.with_name(cv_dest.name + ".part")
            shutil.copy2(cached, tmp)
            os.replace(tmp, cv_dest)
        rel_key = f"content-vec-best/{cv_file}"
        digest = sha256_file(cv_dest)
        expected = manifest.get(rel_key)
        if expected and expected != digest:
            raise RuntimeError(f"SHA-256 mismatch for {cv_dest}: expected {expected}, got {digest}")
        manifest[rel_key] = digest
    done += 1

    if not args.skip_separator:
        from audio_separator.separator import Separator

        for key, model_file in SEPARATOR_MODELS.items():
            emit("progress", stage="download", progress=done / total_steps, message=f"Ensuring separator model {key}")
            sep = Separator(model_file_dir=str(sep_dir), output_dir=str(sep_dir))
            sep.load_model(model_filename=model_file)
            del sep
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            done += 1

    atomic_write_json(manifest_path, manifest)
    emit("done", stage="download", rvc_dir=str(rvc_dir), separator_dir=str(sep_dir))
    return 0


def _pick_stem(output_files: list[str], preferred_keywords: tuple[str, ...]) -> Path:
    for kw in preferred_keywords:
        for f in output_files:
            if kw in Path(f).name.lower():
                return Path(f)
    return Path(output_files[0])


def run_separation_pipeline(
    input_path: Path,
    out_dir: Path,
    sep_model_dir: Path,
    remove_backing: bool = True,
    remove_reverb: bool = True,
    karaoke_model: str = "gabox",
    dereverb_model: str = "less_aggressive",
    progress_range: tuple[float, float] = (0.0, 1.0),
    eta_tail_ratio: float = 0.0,
    msg_prefix: str = "",
    batch_state: Optional[dict[str, Any]] = None,
) -> dict[str, Path]:
    from audio_separator.separator import Separator

    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = out_dir / "_sep_tmp"
    if tmp_dir.exists():
        shutil.rmtree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)

    p0, p1 = progress_range
    n_passes = 1 + int(remove_backing) + int(remove_reverb)
    state = batch_state if batch_state is not None else {"t0": time.monotonic(), "done": 0, "total": n_passes}
    passes_done_local = 0
    eta_scope = "total" if eta_tail_ratio > 0.0 else "stage"

    def _p(frac: float) -> float:
        return round(p0 + (p1 - p0) * max(0.0, min(1.0, frac)), 4)

    def _sep_eta() -> Optional[float]:
        done = int(state["done"])
        if done <= 0:
            return None
        avg_pass = (time.monotonic() - float(state["t0"])) / done
        rem = max(0, int(state["total"]) - done) + eta_tail_ratio
        return round(max(0.0, avg_pass * rem), 1)

    try:
        emit(
            "progress",
            stage="separate",
            progress=_p(0.05 / n_passes),
            eta_sec=_sep_eta(),
            eta_scope=eta_scope,
            message=f"{msg_prefix}Running BS-Roformer vocal separation",
        )
        sep1 = Separator(
            model_file_dir=str(sep_model_dir),
            output_dir=str(tmp_dir),
            output_format="WAV",
        )
        sep1.load_model(model_filename=SEPARATOR_MODELS["vocals"])
        files1 = sep1.separate(str(input_path))
        del sep1
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        passes_done_local += 1
        state["done"] = int(state["done"]) + 1

        files1_abs = [str(tmp_dir / Path(f).name) if not Path(f).is_absolute() else f for f in files1]
        vocals_raw = _pick_stem(files1_abs, ("(vocals)", "vocals"))
        inst_raw = _pick_stem(files1_abs, ("(instrumental)", "instrumental", "no_vocals"))

        # Rename to clean short filenames before next stage so old stem tags never confuse downstream matching
        # and Windows MAX_PATH is never exceeded.
        lead_path = tmp_dir / "s1_vocals.wav"
        inst_path = tmp_dir / "s1_instrumental.wav"
        os.replace(vocals_raw, lead_path)
        os.replace(inst_raw, inst_path)
        backing_path: Optional[Path] = None

        if remove_backing:
            k_ckpt = KARAOKE_MODELS.get(karaoke_model, SEPARATOR_MODELS["karaoke"])
            emit(
                "progress",
                stage="separate",
                progress=_p(passes_done_local / n_passes),
                eta_sec=_sep_eta(),
                eta_scope=eta_scope,
                message=f"{msg_prefix}Removing backing/harmony vocals ({karaoke_model})",
            )
            sep2 = Separator(
                model_file_dir=str(sep_model_dir),
                output_dir=str(tmp_dir),
                output_format="WAV",
            )
            sep2.load_model(model_filename=k_ckpt)
            files2 = sep2.separate(str(lead_path))
            del sep2
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            passes_done_local += 1
            state["done"] = int(state["done"]) + 1
            files2_abs = [str(tmp_dir / Path(f).name) if not Path(f).is_absolute() else f for f in files2]
            lead_raw = _pick_stem(files2_abs, ("(vocals)", "vocals", "lead"))
            backing_raw = _pick_stem(files2_abs, ("(instrumental)", "instrumental", "backing"))
            if backing_raw == lead_raw and len(files2_abs) > 1:
                backing_raw = Path(next(f for f in files2_abs if Path(f) != lead_raw))
            lead_path = tmp_dir / "s2_lead.wav"
            backing_path = tmp_dir / "s2_backing.wav"
            os.replace(lead_raw, lead_path)
            os.replace(backing_raw, backing_path)

        final_vocals_src = lead_path
        if remove_reverb:
            d_ckpt = DEREVERB_MODELS.get(dereverb_model, SEPARATOR_MODELS["dereverb"])
            emit(
                "progress",
                stage="separate",
                progress=_p(passes_done_local / n_passes),
                eta_sec=_sep_eta(),
                eta_scope=eta_scope,
                message=f"{msg_prefix}Removing reverb/echo ({dereverb_model})",
            )
            sep3 = Separator(
                model_file_dir=str(sep_model_dir),
                output_dir=str(tmp_dir),
                output_format="WAV",
            )
            sep3.load_model(model_filename=d_ckpt)
            files3 = sep3.separate(str(final_vocals_src))
            del sep3
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            passes_done_local += 1
            state["done"] = int(state["done"]) + 1
            files3_abs = [str(tmp_dir / Path(f).name) if not Path(f).is_absolute() else f for f in files3]
            final_vocals_src = _pick_stem(files3_abs, ("(noreverb)", "noreverb", "dry"))

        final_vocals = out_dir / "vocals.wav"
        final_inst = out_dir / "instrumental.wav"
        shutil.copy2(final_vocals_src, final_vocals)
        shutil.copy2(inst_path, final_inst)

        result: dict[str, Path] = {"vocals": final_vocals, "instrumental": final_inst}
        if backing_path is not None and backing_path.exists():
            final_backing = out_dir / "backing.wav"
            shutil.copy2(backing_path, final_backing)
            result["backing"] = final_backing
        return result
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def cmd_separate(args: argparse.Namespace) -> int:
    models_root = Path(args.models_dir)
    res = run_separation_pipeline(
        input_path=Path(args.input),
        out_dir=Path(args.output_dir),
        sep_model_dir=models_root / "separator",
        remove_backing=not args.no_karaoke,
        remove_reverb=not args.no_dereverb,
    )
    emit("done", stage="separate", outputs={k: str(v) for k, v in res.items()})
    return 0


def slice_clean_vocals(audio_40k: np.ndarray, sr: int = SR_TRAIN) -> list[np.ndarray]:
    """High-pass filter, trim silence via librosa.effects.split, and slice into 3.0-3.7s training clips."""
    b, a = signal.butter(5, 48.0 / (sr / 2.0), btype="high")
    audio_40k = signal.filtfilt(b, a, audio_40k).astype(np.float32)

    intervals = librosa.effects.split(audio_40k, top_db=35, frame_length=2048, hop_length=512)
    clip_len = int(3.7 * sr)
    hop_len = int(3.4 * sr)
    min_len = int(1.0 * sr)

    clips: list[np.ndarray] = []
    for start, end in intervals:
        seg = audio_40k[start:end]
        if len(seg) < min_len:
            continue
        if len(seg) <= clip_len:
            clips.append(seg)
        else:
            pos = 0
            while pos < len(seg):
                chunk = seg[pos : pos + clip_len]
                if len(chunk) >= min_len:
                    clips.append(chunk)
                if pos + clip_len >= len(seg):
                    break
                pos += hop_len

    normalized: list[np.ndarray] = []
    for c in clips:
        peak = float(np.max(np.abs(c)))
        if peak < 1e-4:
            continue
        if peak > 0.95:
            c = c * (0.95 / peak)
        normalized.append(c.astype(np.float32))
    return normalized


class RVCTrainDataset(Dataset):
    def __init__(self, items: list[dict[str, Any]]):
        self.items = items

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, idx: int) -> dict[str, torch.Tensor]:
        it = self.items[idx]
        wav = torch.from_numpy(it["wav"])
        spec = torch.from_numpy(it["spec"])
        phone = torch.from_numpy(it["phone"])
        pitch = torch.from_numpy(it["pitch"])
        pitchf = torch.from_numpy(it["pitchf"])
        return {"wav": wav, "spec": spec, "phone": phone, "pitch": pitch, "pitchf": pitchf}


def collate_rvc_batch(batch: list[dict[str, torch.Tensor]]) -> dict[str, torch.Tensor]:
    max_spec = max(x["spec"].shape[1] for x in batch)
    max_wav = max(x["wav"].shape[0] for x in batch)
    bsz = len(batch)
    spec_dim = batch[0]["spec"].shape[0]
    phone_dim = batch[0]["phone"].shape[1]

    specs = torch.zeros(bsz, spec_dim, max_spec, dtype=torch.float32)
    wavs = torch.zeros(bsz, 1, max_wav, dtype=torch.float32)
    phones = torch.zeros(bsz, max_spec, phone_dim, dtype=torch.float32)
    pitches = torch.zeros(bsz, max_spec, dtype=torch.long)
    pitchfs = torch.zeros(bsz, max_spec, dtype=torch.float32)
    lengths = torch.zeros(bsz, dtype=torch.long)

    for i, x in enumerate(batch):
        t = x["spec"].shape[1]
        w = x["wav"].shape[0]
        specs[i, :, :t] = x["spec"]
        wavs[i, 0, :w] = x["wav"]
        phones[i, :t, :] = x["phone"]
        pitches[i, :t] = x["pitch"]
        pitchfs[i, :t] = x["pitchf"]
        lengths[i] = t

    return {
        "spec": specs,
        "wav": wavs,
        "phone": phones,
        "pitch": pitches,
        "pitchf": pitchfs,
        "lengths": lengths,
    }


def extract_inference_weights(net_g: SynthesizerTrnMs768NSFsid) -> dict[str, torch.Tensor]:
    state = net_g.state_dict()
    opt: dict[str, torch.Tensor] = {}
    for k, v in state.items():
        if k.startswith("enc_q."):
            continue
        opt[k] = v.detach().cpu().half()
    return opt


def cmd_train(args: argparse.Namespace) -> int:
    t0 = time.time()
    models_root = Path(args.models_dir)
    rvc_dir = models_root / "rvc"
    sep_dir = models_root / "separator"
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device != "cuda":
        emit("warning", message="CUDA unavailable; training on CPU will be very slow.")

    work_dir = Path(tempfile.mkdtemp(prefix="ace_rvc_train_"))
    try:
        dataset_dir = out_dir / "dataset"
        existing_dataset_wavs = sorted(dataset_dir.glob("*.wav")) if dataset_dir.is_dir() else []
        clean_wavs: list[np.ndarray] = []
        new_clean_wavs: list[np.ndarray] = []

        meta_path = out_dir / "meta.json"
        req_sr = int(getattr(args, "sample_rate", 0) or 0)
        if args.append and meta_path.is_file() and req_sr <= 0:
            try:
                old_meta = json.loads(meta_path.read_text("utf-8-sig"))
                old_sr = int(old_meta.get("sr") or 0)
                if old_sr in RVC_V2_TRAIN_CONFIGS:
                    req_sr = old_sr
            except Exception:
                pass
        if req_sr <= 0:
            req_sr = 40000
        if req_sr not in RVC_V2_TRAIN_CONFIGS:
            raise ValueError(f"Unsupported training sample rate: {req_sr} (supported: {sorted(RVC_V2_TRAIN_CONFIGS)})")
        tr_cfg = RVC_V2_TRAIN_CONFIGS[req_sr]
        sr_train = int(tr_cfg["sr"])
        sr_tag = str(tr_cfg["sr_tag"])
        hop_train = int(tr_cfg["hop"])
        n_mels = int(tr_cfg["n_mels"])
        model_cfg = tr_cfg["config"]
        base_name, g_base_path, d_base_path = resolve_pretrained_base(
            rvc_dir, sr_tag, getattr(args, "base", "auto")
        )
        emit("log", message=f"Training config: RVC v2 {sr_tag} (hop={hop_train}, n_mels={n_mels}), base={base_name}")

        if args.append:
            if not existing_dataset_wavs:
                raise RuntimeError(
                    "Existing voice model has no cached clean vocal dataset; cannot append and retrain."
                )
            emit(
                "progress",
                stage="separate",
                progress=0.0,
                message=f"Loading {len(existing_dataset_wavs)} cached clean vocal track(s)...",
            )
            for cached_wav in existing_dataset_wavs:
                clean_wavs.append(load_audio_mono(cached_wav, sr_train))

        input_paths = [Path(p) for p in args.inputs]
        n_inputs = max(len(input_paths), 1)
        passes_per_song = 1 + int(not args.no_karaoke) + int(not args.no_dereverb)
        sep_batch_state = {"t0": time.monotonic(), "done": 0, "total": len(input_paths) * passes_per_song}
        for idx, src in enumerate(input_paths):
            if not src.exists():
                raise FileNotFoundError(f"Input audio not found: {src}")
            if args.skip_separation:
                wav_path = src
            else:
                done_p = int(sep_batch_state["done"])
                sep_eta = (
                    round(((time.monotonic() - float(sep_batch_state["t0"])) / done_p) * max(0, int(sep_batch_state["total"]) - done_p), 1)
                    if done_p > 0
                    else None
                )
                song_prefix = f"第 {idx + 1}/{len(input_paths)} 首 · " if len(input_paths) > 1 else ""
                emit(
                    "progress",
                    stage="separate",
                    progress=round(0.12 * (idx / n_inputs), 4),
                    eta_sec=sep_eta,
                    eta_scope="stage",
                    message=f"{song_prefix}Separating {src.name}",
                )
                stems = run_separation_pipeline(
                    input_path=src,
                    out_dir=work_dir / f"sep_{idx}",
                    sep_model_dir=sep_dir,
                    remove_backing=not args.no_karaoke,
                    remove_reverb=not args.no_dereverb,
                    dereverb_model="anvuew",
                    progress_range=(0.12 * (idx / n_inputs), 0.12 * ((idx + 1) / n_inputs)),
                    msg_prefix=song_prefix,
                    batch_state=sep_batch_state,
                )
                wav_path = stems["vocals"]
            wav_sr = load_audio_mono(wav_path, sr_train)
            clean_wavs.append(wav_sr)
            new_clean_wavs.append(wav_sr)

        emit("progress", stage="preprocess", progress=0.12, message="Slicing and cleaning vocals")
        clips: list[np.ndarray] = []
        for w in clean_wavs:
            clips.extend(slice_clean_vocals(w, sr_train))

        total_seconds = sum(len(c) for c in clips) / sr_train
        if total_seconds < 10.0 or len(clips) < 3:
            raise RuntimeError(
                f"Effective clean vocals too short ({total_seconds:.1f}s, {len(clips)} clips). "
                "Need at least 15s of clean vocals."
            )

        short_sample_warning = None
        if total_seconds < 120.0:
            short_sample_warning = (
                f"Effective clean vocals is {total_seconds:.1f}s (<120s). "
                "Using conservative epoch cap to reduce overfitting; 3-6 min of clean vocals is recommended."
            )
            emit("warning", message=short_sample_warning)

        epochs = args.epochs
        if epochs <= 0:
            epochs = 120 if total_seconds < 120.0 else 200

        emit(
            "progress",
            stage="extract",
            progress=0.15,
            message=f"Extracting RMVPE pitch & ContentVec features for {len(clips)} clips ({total_seconds:.1f}s)",
        )
        rmvpe = RMVPE(str(rvc_dir / "rmvpe.pt"), is_half=(device == "cuda"), device=device)
        contentvec = ContentVecExtractor(rvc_dir / "content-vec-best", device=device, is_half=(device == "cuda"))

        dataset_items: list[dict[str, Any]] = []
        all_phones_for_index: list[np.ndarray] = []
        all_f0_voiced: list[np.ndarray] = []
        min_frames = model_cfg[1] + 4  # segment_size + margin
        dropped_noise = 0
        extract_t0 = time.monotonic()
        last_extract_emit = extract_t0

        for i, clip_wav in enumerate(clips):
            clip_16k = librosa.resample(clip_wav, orig_sr=sr_train, target_sr=16000).astype(np.float32)
            f0 = rmvpe.infer_from_audio(clip_16k, thred=0.03)
            voiced = f0[f0 > 40.0]
            voiced_ratio = float(voiced.size) / max(1, int(f0.shape[0]))
            # Drop near-silent / accompaniment-bleed clips before feature extraction unless dataset would starve
            if voiced_ratio < 0.12 and (len(clips) - dropped_noise) > 2:
                dropped_noise += 1
                continue
            if voiced.size > 0:
                all_f0_voiced.append(voiced)

            feats = contentvec.extract(clip_16k, version="v2")  # (1, T_50, 768)
            all_phones_for_index.append(feats.squeeze(0).float().cpu().numpy())
            # Upsample 50fps -> 100fps to match sr_train / hop_train
            feats_100 = F.interpolate(feats.permute(0, 2, 1).float(), scale_factor=2, mode="nearest").permute(0, 2, 1)
            phone_np = feats_100.squeeze(0).cpu().numpy()

            wav_t = torch.from_numpy(clip_wav).unsqueeze(0)
            spec_np = spectrogram_torch(wav_t, N_FFT, hop_train, WIN_LENGTH, center=False).squeeze(0).numpy()

            n_frames = min(spec_np.shape[1], phone_np.shape[0], f0.shape[0])
            if n_frames < min_frames:
                continue

            spec_np = spec_np[:, :n_frames].astype(np.float32)
            phone_np = phone_np[:n_frames, :].astype(np.float32)
            f0_trim = f0[:n_frames].astype(np.float32)
            pitch_np = f0_to_coarse(f0_trim)
            wav_trim = clip_wav[: n_frames * hop_train].astype(np.float32)

            dataset_items.append(
                {
                    "wav": wav_trim,
                    "spec": spec_np,
                    "phone": phone_np,
                    "pitch": pitch_np,
                    "pitchf": f0_trim,
                }
            )
            now_t = time.monotonic()
            if (i + 1) % 5 == 0 or i + 1 == len(clips) or (now_t - last_extract_emit) >= 1.5:
                last_extract_emit = now_t
                avg_clip = (now_t - extract_t0) / (i + 1)
                emit(
                    "progress",
                    stage="extract",
                    progress=round(0.15 + 0.15 * ((i + 1) / len(clips)), 4),
                    eta_sec=round(max(0.0, avg_clip * (len(clips) - (i + 1))), 1),
                    eta_scope="stage",
                    message=f"Extracted features {i + 1}/{len(clips)}",
                )

        if dropped_noise > 0:
            emit("log", message=f"Filtered out {dropped_noise} low-voiced/noise clip(s) (voiced < 12%)")

        del rmvpe, contentvec
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

        if len(dataset_items) < 2:
            raise RuntimeError("Too few valid clips after feature extraction.")

        ref_f0_stats = (
            f0_range_stats(np.concatenate(all_f0_voiced))
            if all_f0_voiced
            else f0_range_stats(np.array([], dtype=np.float32))
        )
        ref_median_f0 = ref_f0_stats["f0_p50_hz"]

        # Build Faiss index
        emit("progress", stage="index", progress=0.32, message="Building Faiss timbre index")
        big_npy = np.concatenate(all_phones_for_index, axis=0).astype(np.float32)
        np.random.shuffle(big_npy)
        if big_npy.shape[0] > 200000:
            big_npy = (
                MiniBatchKMeans(n_clusters=10000, batch_size=256, init="random", n_init=3)
                .fit(big_npy)
                .cluster_centers_
                .astype(np.float32)
            )
        n_ivf = min(int(16 * math.sqrt(big_npy.shape[0])), max(1, big_npy.shape[0] // 39))
        index = faiss.index_factory(768, f"IVF{n_ivf},Flat")
        index_ivf = faiss.extract_index_ivf(index)
        index_ivf.nprobe = 1
        index.train(big_npy)
        for start in range(0, big_npy.shape[0], 8192):
            index.add(big_npy[start : start + 8192])
        index_staged = work_dir / "added.index"
        faiss.write_index(index, str(index_staged))

        # Initialize RVC v2 Generator + Discriminator from selected pretrained base
        emit("progress", stage="train", progress=0.35, message=f"Loading pretrained RVC v2 {sr_tag} ({base_name}) base models")
        net_g = SynthesizerTrnMs768NSFsid(*model_cfg, is_half=(device == "cuda")).to(device)
        net_d = MultiPeriodDiscriminatorV2(use_spectral_norm=False).to(device)

        g_ckpt = torch.load(str(g_base_path), map_location="cpu", weights_only=False)
        d_ckpt = torch.load(str(d_base_path), map_location="cpu", weights_only=False)
        net_g.load_state_dict(g_ckpt["model"], strict=True)
        net_d.load_state_dict(d_ckpt["model"], strict=True)
        del g_ckpt, d_ckpt

        optim_g = torch.optim.AdamW(net_g.parameters(), lr=1e-4, betas=(0.8, 0.99), eps=1e-9)
        optim_d = torch.optim.AdamW(net_d.parameters(), lr=1e-4, betas=(0.8, 0.99), eps=1e-9)
        scheduler_g = torch.optim.lr_scheduler.ExponentialLR(optim_g, gamma=0.999875)
        scheduler_d = torch.optim.lr_scheduler.ExponentialLR(optim_d, gamma=0.999875)
        scaler = torch.amp.GradScaler("cuda", enabled=(device == "cuda"))

        mel_basis = torch.from_numpy(
            librosa.filters.mel(sr=sr_train, n_fft=N_FFT, n_mels=n_mels, fmin=0.0, fmax=None)
        ).float().to(device)

        batch_size = min(args.batch_size, len(dataset_items))
        loader = DataLoader(
            RVCTrainDataset(dataset_items),
            batch_size=batch_size,
            shuffle=True,
            drop_last=len(dataset_items) >= batch_size,
            collate_fn=collate_rvc_batch,
        )

        net_g.train()
        net_d.train()
        seg_frames = model_cfg[1]
        seg_samples = seg_frames * hop_train

        last_loss_g = 0.0
        last_loss_d = 0.0
        best_mel = float("inf")
        best_epoch = 0
        best_weight: Optional[dict[str, torch.Tensor]] = None
        best_start_epoch = max(10, epochs // 2)
        ema_epoch_sec: Optional[float] = None
        last_train_emit = time.monotonic()
        for epoch in range(1, epochs + 1):
            ep_t0 = time.monotonic()
            epoch_mel_sum = 0.0
            epoch_steps = 0
            for batch in loader:
                spec = batch["spec"].to(device, non_blocking=True)
                wav = batch["wav"].to(device, non_blocking=True)
                phone = batch["phone"].to(device, non_blocking=True)
                pitch = batch["pitch"].to(device, non_blocking=True)
                pitchf = batch["pitchf"].to(device, non_blocking=True)
                lengths = batch["lengths"].to(device, non_blocking=True)
                sid = torch.zeros(spec.size(0), dtype=torch.long, device=device)

                with torch.amp.autocast("cuda", enabled=(device == "cuda")):
                    y_hat, ids_slice, x_mask, z_mask, (z, z_p, m_p, logs_p, m_q, logs_q) = net_g(
                        phone, lengths, pitch, pitchf, spec, lengths, sid
                    )
                    wave_real = slice_segments(wav, ids_slice * hop_train, seg_samples)
                    y_d_hat_r, y_d_hat_g, _, _ = net_d(wave_real, y_hat.detach())
                    loss_disc = discriminator_loss(y_d_hat_r, y_d_hat_g)

                optim_d.zero_grad(set_to_none=True)
                scaler.scale(loss_disc).backward()
                scaler.unscale_(optim_d)
                torch.nn.utils.clip_grad_norm_(net_d.parameters(), 100.0)
                scaler.step(optim_d)

                with torch.amp.autocast("cuda", enabled=(device == "cuda")):
                    y_d_hat_r, y_d_hat_g, fmap_r, fmap_g = net_d(wave_real, y_hat)
                    y_mel = mel_spectrogram_torch(
                        wave_real.squeeze(1), N_FFT, n_mels, sr_train, hop_train, WIN_LENGTH, 0.0, None, mel_basis
                    )
                    y_hat_mel = mel_spectrogram_torch(
                        y_hat.squeeze(1), N_FFT, n_mels, sr_train, hop_train, WIN_LENGTH, 0.0, None, mel_basis
                    )
                    loss_mel = F.l1_loss(y_mel, y_hat_mel) * 45.0
                    loss_kl = kl_loss(z_p, logs_q, m_p, logs_p, z_mask)
                    loss_fm = feature_loss(fmap_r, fmap_g)
                    loss_gen = generator_loss(y_d_hat_g)
                    loss_gen_all = loss_gen + loss_fm + loss_mel + loss_kl

                optim_g.zero_grad(set_to_none=True)
                scaler.scale(loss_gen_all).backward()
                scaler.unscale_(optim_g)
                torch.nn.utils.clip_grad_norm_(net_g.parameters(), 100.0)
                scaler.step(optim_g)
                scaler.update()

                last_loss_g = float(loss_gen_all.item())
                last_loss_d = float(loss_disc.item())
                epoch_mel_sum += float(loss_mel.item())
                epoch_steps += 1

            scheduler_g.step()
            scheduler_d.step()

            avg_mel = epoch_mel_sum / max(1, epoch_steps)
            if epoch >= best_start_epoch and avg_mel < best_mel:
                best_mel = avg_mel
                best_epoch = epoch
                best_weight = extract_inference_weights(net_g)

            now_t = time.monotonic()
            ep_dt = now_t - ep_t0
            # Reset EMA on epoch 2 so CUDA JIT warmup on epoch 1 doesn't skew steady-state ETA
            if ema_epoch_sec is None or epoch == 2:
                ema_epoch_sec = ep_dt
            else:
                ema_epoch_sec = 0.3 * ep_dt + 0.7 * ema_epoch_sec

            if epoch in (1, 2) or epoch % 5 == 0 or epoch == epochs or (now_t - last_train_emit) >= 1.5:
                last_train_emit = now_t
                eta_rem = max(0.0, ema_epoch_sec * (epochs - epoch) + (2.0 if epoch < epochs else 0.0))
                emit(
                    "progress",
                    stage="train",
                    epoch=epoch,
                    total_epochs=epochs,
                    loss_g=round(last_loss_g, 3),
                    loss_d=round(last_loss_d, 3),
                    progress=round(0.35 + 0.62 * (epoch / epochs), 4),
                    eta_sec=round(eta_rem, 1),
                    eta_scope="total",
                    message=f"Epoch {epoch}/{epochs} (loss_g={last_loss_g:.2f}, mel={avg_mel:.2f}, loss_d={last_loss_d:.2f})",
                )

        # Commit model, index, cached clean vocals, and metadata atomically after training succeeds
        final_weight = best_weight if best_weight is not None else extract_inference_weights(net_g)
        saved_epoch = best_epoch if best_weight is not None else epochs
        if best_weight is not None and best_epoch != epochs:
            emit("log", message=f"Selected best checkpoint at epoch {best_epoch}/{epochs} (avg loss_mel={best_mel:.2f})")
        model_dest = out_dir / "model.pth"
        ckpt_out = {
            "weight": final_weight,
            "config": list(model_cfg),
            "info": f"{saved_epoch}epoch",
            "sr": sr_tag,
            "f0": 1,
            "version": "v2",
        }
        atomic_torch_save(model_dest, ckpt_out)
        atomic_write_bytes(out_dir / "added.index", index_staged.read_bytes())

        dataset_dir.mkdir(parents=True, exist_ok=True)
        next_idx = len(existing_dataset_wavs) + 1 if args.append else 1
        for w in new_clean_wavs:
            while (dataset_dir / f"vocal_{next_idx:03d}.wav").exists():
                next_idx += 1
            atomic_write_wav(dataset_dir / f"vocal_{next_idx:03d}.wav", w, sr_train)
            next_idx += 1
        total_dataset_count = sum(1 for _ in dataset_dir.glob("*.wav"))

        now_ts = int(time.time())
        created_at = now_ts
        meta_path = out_dir / "meta.json"
        if args.append and meta_path.is_file():
            try:
                old_meta = json.loads(meta_path.read_text("utf-8-sig"))
                if int(old_meta.get("created_at") or 0) > 0:
                    created_at = int(old_meta["created_at"])
            except Exception:
                pass

        meta = {
            "name": args.name or out_dir.name,
            "sr": sr_train,
            "version": "v2",
            "base_model": base_name,
            "epochs": epochs,
            "best_epoch": saved_epoch,
            "dropped_noise_clips": dropped_noise,
            "clean_vocal_seconds": round(total_seconds, 2),
            "clip_count": len(dataset_items),
            "dataset_count": total_dataset_count,
            "median_f0_hz": round(ref_median_f0, 2),
            "f0_p05_hz": ref_f0_stats["f0_p05_hz"],
            "f0_p95_hz": ref_f0_stats["f0_p95_hz"],
            "warning": short_sample_warning,
            "elapsed_seconds": round(time.time() - t0, 1),
            "created_at": created_at,
            "updated_at": now_ts,
        }
        atomic_write_json(meta_path, meta)
        emit("done", stage="train", model_dir=str(out_dir), meta=meta)
        return 0
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def apply_rms_envelope(src_audio: np.ndarray, tgt_audio: np.ndarray, rate: float) -> np.ndarray:
    if rate <= 0.0:
        return tgt_audio
    src_rms = librosa.feature.rms(y=src_audio, frame_length=2048, hop_length=512)[0]
    tgt_rms = librosa.feature.rms(y=tgt_audio, frame_length=2048, hop_length=512)[0]
    src_env = np.interp(np.linspace(0, len(src_rms) - 1, len(tgt_audio)), np.arange(len(src_rms)), src_rms)
    tgt_env = np.interp(np.linspace(0, len(tgt_rms) - 1, len(tgt_audio)), np.arange(len(tgt_rms)), tgt_rms)
    ratio = np.power(np.maximum(src_env, 1e-4) / np.maximum(tgt_env, 1e-4), rate)
    ratio = np.clip(ratio, 0.2, 5.0)
    return (tgt_audio * ratio).astype(np.float32)


def perceptual_active_rms(audio: np.ndarray, sr: int = 44100) -> float:
    """Active-frame RMS with mild 1-4 kHz presence weighting so bright vocals don't sound louder at equal RMS."""
    mono = np.mean(audio, axis=1) if audio.ndim > 1 else audio
    mono = np.asarray(mono, dtype=np.float32)
    if mono.size == 0:
        return 0.0
    nyq = sr * 0.5
    if mono.size > 64 and nyq > 4200.0:
        sos_hp = signal.butter(2, 100.0 / nyq, btype="high", output="sos")
        y = signal.sosfilt(sos_hp, mono).astype(np.float32)
        sos_mid = signal.butter(2, [1000.0 / nyq, 4000.0 / nyq], btype="band", output="sos")
        y_mid = signal.sosfilt(sos_mid, y).astype(np.float32)
        y = y + 0.4 * y_mid  # ~+3 dB in human ear sensitivity peak
    else:
        y = mono
    win = max(1, int(0.05 * sr))
    n_frames = len(y) // win
    if n_frames == 0:
        return float(np.sqrt(np.mean(y**2)))
    frames = y[: n_frames * win].reshape(n_frames, win)
    frame_rms = np.sqrt(np.mean(frames**2, axis=1))
    p95 = float(np.percentile(frame_rms, 95))
    if p95 <= 1e-6:
        return 0.0
    active = frame_rms[frame_rms >= max(1e-4, 0.05 * p95)]
    if active.size == 0:
        return float(np.sqrt(np.mean(frame_rms**2)))
    return float(np.sqrt(np.mean(active**2)))


def _comb_filter(x: np.ndarray, delay: int, fb: float) -> np.ndarray:
    if delay <= 0 or delay >= x.size:
        return x.copy()
    out = x.astype(np.float32, copy=True)
    for pos in range(delay, out.size, delay):
        end = min(pos + delay, out.size)
        n = end - pos
        out[pos:end] += fb * out[pos - delay : pos - delay + n]
    return out


def _allpass_filter(x: np.ndarray, delay: int, g: float = 0.55) -> np.ndarray:
    if delay <= 0 or delay >= x.size:
        return x.copy()
    w = np.zeros_like(x, dtype=np.float32)
    # w[n] = x[n] + g * w[n - delay], y[n] = -g * w[n] + w[n - delay]
    w[:] = x
    for pos in range(delay, w.size, delay):
        end = min(pos + delay, w.size)
        n = end - pos
        w[pos:end] += g * w[pos - delay : pos - delay + n]
    y = -g * w
    y[delay:] += w[:-delay]
    return y


def _smooth_block_gain(target_blocks: np.ndarray, sr: int, hop: int, attack_ms: float, release_ms: float) -> np.ndarray:
    if target_blocks.size == 0:
        return target_blocks
    hop_ms = (hop / float(sr)) * 1000.0
    atk_c = 1.0 - math.exp(-hop_ms / max(attack_ms, 1.0))
    rel_c = 1.0 - math.exp(-hop_ms / max(release_ms, 1.0))
    out = np.empty_like(target_blocks)
    g = float(target_blocks[0])
    for i in range(target_blocks.size):
        tgt = float(target_blocks[i])
        c = atk_c if tgt < g else rel_c
        g += (tgt - g) * c
        out[i] = g
    return out


def process_vocal_chain(mono: np.ndarray, sr: int = 44100) -> np.ndarray:
    """Lightweight broadcast vocal strip: 85Hz HPF + dynamic de-esser + gentle 2.5:1 compressor."""
    y = np.asarray(mono, dtype=np.float32)
    if y.size < 256:
        return y
    nyq = sr * 0.5
    # 1. Remove sub-bass rumble / DC offset
    sos_hp = signal.butter(2, 85.0 / nyq, btype="high", output="sos")
    y = signal.sosfiltfilt(sos_hp, y).astype(np.float32)

    active_rms = perceptual_active_rms(y, sr)
    if active_rms <= 1e-5:
        return y

    hop = max(64, int(0.01 * sr))  # 10 ms blocks
    n_blk = int(math.ceil(y.size / hop))
    pad_n = n_blk * hop - y.size
    centers = np.arange(n_blk, dtype=np.float32) * hop + hop * 0.5
    sample_idx = np.arange(y.size, dtype=np.float32)

    # 2. Split-band dynamic de-esser (5.5-9.5 kHz, max ~4.5 dB reduction)
    if nyq > 9800.0:
        sos_sib = signal.butter(2, [5500.0 / nyq, 9500.0 / nyq], btype="band", output="sos")
        sib = signal.sosfiltfilt(sos_sib, y).astype(np.float32)
        sib_pad = np.pad(sib, (0, pad_n)) if pad_n > 0 else sib
        sib_rms = np.sqrt(np.mean(sib_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
        sib_thr = max(1e-3, active_rms * 0.28)
        over = np.maximum(sib_rms / sib_thr, 1.0)
        sib_g_blk = np.clip(np.power(over, -(1.0 - 1.0 / 3.0)), 0.595, 1.0).astype(np.float32)
        sib_g_blk = _smooth_block_gain(sib_g_blk, sr, hop, attack_ms=4.0, release_ms=45.0)
        sib_g = np.interp(sample_idx, centers, sib_g_blk).astype(np.float32)
        y = y - sib * (1.0 - sib_g)

    # 3. Gentle 2.5:1 RMS compressor relative to active loudness (max 6 dB GR)
    y_pad = np.pad(y, (0, pad_n)) if pad_n > 0 else y
    env_rms = np.sqrt(np.mean(y_pad.reshape(n_blk, hop) ** 2, axis=1) + 1e-12)
    comp_thr = max(1e-3, active_rms * 0.85)
    over_c = np.maximum(env_rms / comp_thr, 1.0)
    comp_g_blk = np.clip(np.power(over_c, -(1.0 - 1.0 / 2.5)), 0.5, 1.0).astype(np.float32)
    comp_g_blk = _smooth_block_gain(comp_g_blk, sr, hop, attack_ms=10.0, release_ms=120.0)
    comp_g = np.interp(sample_idx, centers, comp_g_blk).astype(np.float32)
    return (y * comp_g).astype(np.float32)


def lookahead_soft_limiter(audio: np.ndarray, sr: int = 44100, ceiling: float = 0.89) -> np.ndarray:
    """Zero-overshoot block-lookahead limiter (~3ms attack, ~50ms release) to preserve mix loudness."""
    x = np.asarray(audio, dtype=np.float32)
    if x.size == 0:
        return x
    abs_peak = np.max(np.abs(x), axis=1) if x.ndim > 1 else np.abs(x)
    if float(np.max(abs_peak)) <= ceiling:
        return x

    blk = max(32, int(0.003 * sr))  # 3 ms block lookahead
    n_blk = int(math.ceil(abs_peak.size / blk))
    pad_n = n_blk * blk - abs_peak.size
    p_pad = np.pad(abs_peak, (0, pad_n)) if pad_n > 0 else abs_peak
    blk_peak = np.max(p_pad.reshape(n_blk, blk), axis=1)
    blk_g = np.where(blk_peak > ceiling, ceiling / np.maximum(blk_peak, 1e-8), 1.0).astype(np.float32)

    # Gain node k sits at boundary k*blk and must satisfy both adjacent blocks to avoid overshoot.
    node_g = np.ones(n_blk + 1, dtype=np.float32)
    node_g[0] = blk_g[0]
    node_g[-1] = blk_g[-1]
    if n_blk > 1:
        node_g[1:-1] = np.minimum(blk_g[:-1], blk_g[1:])

    # Fast release smoothing never raises a node above its required ceiling.
    rel_c = 1.0 - math.exp(-((blk / float(sr)) * 1000.0) / 50.0)
    smoothed = np.empty_like(node_g)
    g = float(node_g[0])
    for i in range(node_g.size):
        req = float(node_g[i])
        g = req if req < g else min(req, g + (1.0 - g) * rel_c)
        smoothed[i] = g

    idx = np.arange(abs_peak.size, dtype=np.float32)
    node_pos = np.arange(n_blk + 1, dtype=np.float32) * blk
    gain_env = np.interp(idx, node_pos, smoothed).astype(np.float32)
    out = x * gain_env[:, None] if x.ndim > 1 else x * gain_env
    return np.clip(out, -ceiling, ceiling).astype(np.float32)


def add_subtle_reverb(mono: np.ndarray, sr: int, mix: float) -> np.ndarray:
    """Abbey Road EQ'd stereo reverb with pre-delay, damped feedback combs, and 2-stage all-pass diffusion."""
    dry = np.asarray(mono, dtype=np.float32)
    if mix <= 0.0 or dry.size < 256:
        return np.stack([dry, dry], axis=1)

    nyq = sr * 0.5
    # Abbey Road reverb trick: band-limit wet send so lows stay tight and sibilance never splashes.
    sos_hp = signal.butter(2, 220.0 / nyq, btype="high", output="sos")
    send = signal.sosfiltfilt(sos_hp, dry).astype(np.float32)
    if nyq > 5800.0:
        sos_lp = signal.butter(2, 5500.0 / nyq, btype="low", output="sos")
        send = signal.sosfiltfilt(sos_lp, send).astype(np.float32)

    pre_samp = int(sr * 0.022)  # 22 ms pre-delay keeps dry vocal upfront
    if 0 < pre_samp < send.size:
        send = np.concatenate([np.zeros(pre_samp, dtype=np.float32), send[:-pre_samp]])

    fb = 0.62 + 0.16 * min(float(mix) / 0.6, 1.0)
    combs_l = [29.7, 37.1, 41.1, 43.7]
    combs_r = [31.3, 38.9, 42.7, 45.1]
    ap_l = [5.1, 12.3]
    ap_r = [5.7, 13.1]

    wet_l = np.zeros_like(send)
    wet_r = np.zeros_like(send)
    for d_ms in combs_l:
        wet_l += _comb_filter(send, int(sr * d_ms / 1000.0), fb)
    for d_ms in combs_r:
        wet_r += _comb_filter(send, int(sr * d_ms / 1000.0), fb)
    wet_l *= 0.25
    wet_r *= 0.25

    for d_ms in ap_l:
        wet_l = _allpass_filter(wet_l, int(sr * d_ms / 1000.0), 0.55)
    for d_ms in ap_r:
        wet_r = _allpass_filter(wet_r, int(sr * d_ms / 1000.0), 0.55)

    send_rms = float(np.sqrt(np.mean(send**2)))
    wet_rms = float(np.sqrt(0.5 * (np.mean(wet_l**2) + np.mean(wet_r**2))))
    if send_rms > 1e-5 and wet_rms > 1e-5:
        norm = min(2.0, max(0.25, send_rms / wet_rms))
        wet_l *= norm
        wet_r *= norm

    out_l = dry * (1.0 - mix * 0.25) + wet_l * (mix * 0.85)
    out_r = dry * (1.0 - mix * 0.25) + wet_r * (mix * 0.85)
    return np.stack([out_l, out_r], axis=1).astype(np.float32)


def _median_filter_voiced_f0(f0: np.ndarray, kernel: int = 3) -> np.ndarray:
    """Smooth jitter inside contiguous voiced spans without pulling edges toward 0."""
    out = f0.copy()
    n = len(out)
    i = 0
    while i < n:
        if out[i] <= 0.0:
            i += 1
            continue
        j = i
        while j < n and out[j] > 0.0:
            j += 1
        if j - i >= kernel:
            out[i:j] = signal.medfilt(out[i:j], kernel_size=kernel)
        i = j
    return out


def _rubberband_shift(audio: np.ndarray, sr: int, semitones: float, work_dir: Path, tag: str) -> np.ndarray:
    """High-quality pitch shift via ffmpeg rubberband (stereo phase-locked, transient-preserving)."""
    ratio = 2.0 ** (float(semitones) / 12.0)
    in_wav = work_dir / f"rb_in_{tag}.wav"
    out_wav = work_dir / f"rb_out_{tag}.wav"
    sf.write(str(in_wav), audio, sr, subtype="FLOAT")
    af = f"rubberband=pitch={ratio:.8f}:pitchq=quality:transients=crisp:phase=laminar:channels=together"
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(in_wav), "-af", af, "-ar", str(sr), "-c:a", "pcm_f32le", str(out_wav)],
            check=True,
        )
        shifted, _ = sf.read(str(out_wav), dtype="float32", always_2d=(audio.ndim == 2))
    finally:
        in_wav.unlink(missing_ok=True)
        out_wav.unlink(missing_ok=True)
    target_len = audio.shape[0]
    if shifted.shape[0] > target_len:
        shifted = shifted[:target_len]
    elif shifted.shape[0] < target_len:
        pad = ((0, target_len - shifted.shape[0]), (0, 0)) if shifted.ndim == 2 else (0, target_len - shifted.shape[0])
        shifted = np.pad(shifted, pad)
    return shifted.astype(np.float32)


def _calc_sweet_spot_pitch(meta: dict[str, Any], song_stats: dict[str, float], mode: str = "f2m") -> int:
    """Cross-gender key shift: align median p50 while clamping p95 (f2m) or flooring p05 (m2f)."""
    ref_p05 = float(meta.get("f0_p05_hz", 0.0))
    ref_p50 = float(meta.get("median_f0_hz", 0.0))
    ref_p95 = float(meta.get("f0_p95_hz", 0.0))
    tgt_p05 = float(song_stats.get("f0_p05_hz", 0.0))
    tgt_p50 = float(song_stats.get("f0_p50_hz", 0.0))
    tgt_p95 = float(song_stats.get("f0_p95_hz", 0.0))
    if ref_p50 <= 40.0 or tgt_p50 <= 40.0:
        return -5 if mode == "m2f" else 5
    shift = int(round(12.0 * math.log2(ref_p50 / tgt_p50)))
    if mode == "m2f":
        if ref_p05 > 40.0 and tgt_p05 > 40.0:
            # Allow at most -1 semitone below model's p05 floor to avoid muffled/growly lows.
            min_shift = int(round(12.0 * math.log2(ref_p05 / tgt_p05))) - 1
            shift = max(shift, min_shift)
        else:
            shift = max(shift, -7)
        return max(-12, min(6, shift))
    if ref_p95 > 40.0 and tgt_p95 > 40.0:
        # Allow at most +1 semitone above model's p95 ceiling to prevent cracked/robotic high notes.
        max_shift = int(round(12.0 * math.log2(ref_p95 / tgt_p95))) + 1
        shift = min(shift, max_shift)
    else:
        shift = min(shift, 7)
    return max(-6, min(12, shift))


def rvc_infer_chunk(
    audio_16k: np.ndarray,
    contentvec: ContentVecExtractor,
    rmvpe: RMVPE,
    net_g: SynthesizerTrnMs768NSFsid,
    tgt_sr: int,
    version: str,
    f0_up_key: int,
    index: Optional[Any],
    big_npy: Optional[np.ndarray],
    index_rate: float,
    protect: float,
    device: str,
    is_half: bool,
    content_audio_16k: Optional[np.ndarray] = None,
    smooth_f0: bool = False,
) -> np.ndarray:
    f0 = rmvpe.infer_from_audio(audio_16k, thred=0.03)
    if smooth_f0:
        f0 = _median_filter_voiced_f0(f0, kernel=3)
    f0 = f0 * (2.0 ** (f0_up_key / 12.0))
    pitch_np = f0_to_coarse(f0)

    cv_input = content_audio_16k if content_audio_16k is not None else audio_16k
    feats = contentvec.extract(cv_input, version=version)  # (1, T_50, C)
    feats0 = feats.clone() if protect < 0.5 else None

    if index is not None and big_npy is not None and index_rate > 0.0:
        npy = feats[0].float().cpu().numpy()
        score, ix = index.search(npy, k=8)
        weight = np.square(1.0 / np.maximum(score, 1e-6))
        weight /= weight.sum(axis=1, keepdims=True)
        npy_retrieved = np.sum(big_npy[ix] * np.expand_dims(weight, axis=2), axis=1)
        blended = npy_retrieved * index_rate + (1.0 - index_rate) * npy
        feats = torch.from_numpy(blended).unsqueeze(0).to(device)
        if is_half:
            feats = feats.half()

    feats = F.interpolate(feats.permute(0, 2, 1), scale_factor=2, mode="nearest").permute(0, 2, 1)
    if feats0 is not None:
        feats0 = F.interpolate(feats0.permute(0, 2, 1), scale_factor=2, mode="nearest").permute(0, 2, 1)

    p_len = min(feats.shape[1], f0.shape[0])
    feats = feats[:, :p_len, :]
    f0_t = torch.from_numpy(f0[:p_len]).unsqueeze(0).to(device)
    pitch_t = torch.from_numpy(pitch_np[:p_len]).unsqueeze(0).to(device)

    if feats0 is not None and protect < 0.5:
        feats0 = feats0[:, :p_len, :]
        pitchff = f0_t.clone()
        pitchff[pitchff > 0] = 1.0
        pitchff[pitchff < 1] = protect
        pitchff = pitchff.unsqueeze(-1).to(feats.dtype)
        feats = feats * pitchff + feats0 * (1.0 - pitchff)

    p_len_t = torch.tensor([p_len], dtype=torch.long, device=device)
    sid_t = torch.tensor([0], dtype=torch.long, device=device)

    with torch.no_grad():
        audio_out = net_g.infer(feats, p_len_t, pitch_t, f0_t.float(), sid_t)[0][0, 0]
    return audio_out.float().cpu().numpy()


def cmd_convert(args: argparse.Namespace) -> int:
    models_root = Path(args.models_dir)
    rvc_dir = models_root / "rvc"
    sep_dir = models_root / "separator"

    model_arg = Path(args.model)
    if model_arg.is_dir():
        model_pth = model_arg / "model.pth"
        index_path = model_arg / "added.index"
        meta_path = model_arg / "meta.json"
    else:
        model_pth = model_arg
        index_path = Path(args.index) if args.index else model_arg.with_suffix(".index")
        meta_path = model_arg.parent / "meta.json"

    if not model_pth.exists():
        raise FileNotFoundError(f"RVC model not found: {model_pth}")

    meta = json.loads(meta_path.read_text("utf-8")) if meta_path.exists() else {}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    is_half = device == "cuda"

    work_dir = Path(tempfile.mkdtemp(prefix="ace_rvc_conv_"))
    try:
        target_path = Path(args.target)
        if not target_path.exists():
            raise FileNotFoundError(f"Target audio not found: {target_path}")

        inst_stereo: Optional[np.ndarray] = None
        backing_stereo: Optional[np.ndarray] = None
        if args.skip_separation:
            vocals_path = target_path
        else:
            stems = run_separation_pipeline(
                input_path=target_path,
                out_dir=work_dir / "sep",
                sep_model_dir=sep_dir,
                remove_backing=not args.no_karaoke,
                remove_reverb=not args.no_dereverb,
                karaoke_model=args.karaoke_model,
                dereverb_model=args.dereverb_model,
                progress_range=(0.05, 0.55),
                eta_tail_ratio=0.35,
            )
            vocals_path = stems["vocals"]
            inst_stereo = load_audio_stereo(stems["instrumental"], sr=44100)
            if "backing" in stems and stems["backing"].exists():
                backing_raw = load_audio_stereo(stems["backing"], sr=44100)
                if args.save_backing:
                    backing_stereo = backing_raw
                else:
                    min_len = min(len(inst_stereo), len(backing_raw))
                    inst_stereo = inst_stereo[:min_len] + backing_raw[:min_len]

        emit("progress", stage="convert", progress=0.55, message="Loading RVC v2 voice model")
        vocals_16k = load_audio_mono(vocals_path, 16000)
        b, a = signal.butter(5, 48.0 / 8000.0, btype="high")
        vocals_16k = signal.filtfilt(b, a, vocals_16k).astype(np.float32)

        rmvpe = RMVPE(str(rvc_dir / "rmvpe.pt"), is_half=is_half, device=device)
        contentvec = ContentVecExtractor(rvc_dir / "content-vec-best", device=device, is_half=is_half)
        ckpt = torch.load(str(model_pth), map_location="cpu", weights_only=False)
        net_g, tgt_sr, version = build_synthesizer_from_ckpt(ckpt, is_half=is_half, device=device)
        del ckpt

        index = None
        big_npy = None
        if index_path and index_path.exists() and args.index_rate > 0.0:
            index = faiss.read_index(str(index_path))
            big_npy = index.reconstruct_n(0, index.ntotal)

        song_f0_stats = estimate_song_f0(vocals_16k, rmvpe)

        # Auto pitch estimation
        cross_gender = str(args.cross_gender or "off")
        is_cross_gender = cross_gender in ("f2m", "m2f")
        if str(args.pitch).lower() == "auto":
            if is_cross_gender:
                f0_up_key = _calc_sweet_spot_pitch(meta, song_f0_stats, mode=cross_gender)
                emit("log", message=f"Cross-gender ({cross_gender}) sweet-spot pitch shift selected: {f0_up_key:+d} semitones")
            else:
                ref_f0 = float(meta.get("median_f0_hz", 0.0))
                tgt_f0 = song_f0_stats["f0_p50_hz"]
                if ref_f0 > 40.0 and tgt_f0 > 40.0:
                    raw_semitones = 12.0 * math.log2(ref_f0 / tgt_f0)
                    # Keep in-key with untouched instrumental: snap auto pitch to octave shifts (-12, 0, +12).
                    if raw_semitones >= 6.0:
                        f0_up_key = 12
                    elif raw_semitones <= -6.0:
                        f0_up_key = -12
                    else:
                        f0_up_key = 0
                else:
                    f0_up_key = 0
                emit("log", message=f"Auto pitch shift selected: {f0_up_key:+d} semitones")
        else:
            f0_up_key = int(args.pitch)

        content_vocals_16k: Optional[np.ndarray] = None
        if is_cross_gender:
            formant_shift = 2.0 if cross_gender == "f2m" else -2.0
            try:
                emit("log", message=f"Applying cross-gender ({cross_gender}) formant pre-shift ({formant_shift:+.1f} st) for ContentVec")
                content_vocals_16k = _rubberband_shift(vocals_16k, 16000, formant_shift, work_dir, "cv_formant")
            except Exception as exc:
                emit("log", message=f"Formant pre-shift skipped (ffmpeg rubberband unavailable): {exc}")
                content_vocals_16k = None

        # Chunked overlap-add inference (18s window, 1.5s crossfade)
        chunk_sec = 18.0
        ov_sec = 1.5
        chunk_16k = int(chunk_sec * 16000)
        ov_16k = int(ov_sec * 16000)
        step_16k = chunk_16k - ov_16k

        total_16k = len(vocals_16k)
        out_total = int(math.ceil(total_16k * (tgt_sr / 16000.0)))
        out_buf = np.zeros(out_total + tgt_sr, dtype=np.float32)
        win_buf = np.zeros(out_total + tgt_sr, dtype=np.float32)

        starts = list(range(0, max(1, total_16k), step_16k))
        inst_shift = (f0_up_key + 6) % 12 - 6
        mix_buf_sec = 5.0 if (inst_stereo is not None and inst_shift != 0) else 2.5
        ema_chunk_sec: Optional[float] = None
        for idx, st in enumerate(starts):
            chunk_t0 = time.monotonic()
            en = min(total_16k, st + chunk_16k)
            seg = vocals_16k[st:en]
            if len(seg) < 1600:
                continue
            cv_seg = content_vocals_16k[st:en] if content_vocals_16k is not None else None
            conv = rvc_infer_chunk(
                seg,
                contentvec,
                rmvpe,
                net_g,
                tgt_sr,
                version,
                f0_up_key,
                index,
                big_npy,
                args.index_rate,
                args.protect,
                device,
                is_half,
                content_audio_16k=cv_seg,
                smooth_f0=(is_cross_gender or bool(getattr(args, "smooth_f0", False))),
            )
            seg_tgt_sr = librosa.resample(seg, orig_sr=16000, target_sr=tgt_sr)
            conv = apply_rms_envelope(seg_tgt_sr, conv, args.rms_mix_rate)

            out_st = int(round(st * (tgt_sr / 16000.0)))
            out_en = out_st + len(conv)
            if out_en > len(out_buf):
                pad = out_en - len(out_buf)
                out_buf = np.pad(out_buf, (0, pad))
                win_buf = np.pad(win_buf, (0, pad))

            w = np.ones(len(conv), dtype=np.float32)
            fade = min(int(ov_sec * tgt_sr), len(conv) // 3)
            if idx > 0 and fade > 0:
                w[:fade] = np.linspace(0.0, 1.0, fade, dtype=np.float32)
            if en < total_16k and fade > 0:
                w[-fade:] = np.linspace(1.0, 0.0, fade, dtype=np.float32)

            out_buf[out_st:out_en] += conv * w
            win_buf[out_st:out_en] += w

            chunk_dt = time.monotonic() - chunk_t0
            if ema_chunk_sec is None or idx == 1:
                ema_chunk_sec = chunk_dt
            else:
                ema_chunk_sec = 0.35 * chunk_dt + 0.65 * ema_chunk_sec
            rem_chunks = max(0, len(starts) - (idx + 1))

            emit(
                "progress",
                stage="convert",
                progress=round(0.58 + 0.32 * ((idx + 1) / len(starts)), 4),
                eta_sec=round(max(0.0, ema_chunk_sec * rem_chunks + mix_buf_sec), 1),
                eta_scope="total",
                message=f"Converted chunk {idx + 1}/{len(starts)}",
            )
            if en >= total_16k:
                break

        converted_mono = out_buf[:out_total] / np.maximum(win_buf[:out_total], 1e-6)
        converted_44k = librosa.resample(converted_mono, orig_sr=tgt_sr, target_sr=44100).astype(np.float32)

        if inst_stereo is not None and inst_shift != 0:
            emit("progress", stage="mix", progress=0.90, eta_sec=4.0, eta_scope="total", message=f"Pitch-shifting instrumental by {inst_shift:+d} semitones")
            inst_loud_before = perceptual_active_rms(inst_stereo, 44100)
            used_rb = False
            try:
                inst_stereo = _rubberband_shift(inst_stereo, 44100, inst_shift, work_dir, "inst")
                used_rb = True
            except Exception as exc:
                emit("log", message=f"Rubberband instrumental shift failed, falling back to librosa: {exc}")
            if not used_rb:
                shifted_l = librosa.effects.pitch_shift(inst_stereo[:, 0], sr=44100, n_steps=inst_shift)
                shifted_r = librosa.effects.pitch_shift(inst_stereo[:, 1], sr=44100, n_steps=inst_shift)
                inst_stereo = np.stack([shifted_l, shifted_r], axis=1).astype(np.float32)
            inst_loud_after = perceptual_active_rms(inst_stereo, 44100)
            if inst_loud_before > 1e-5 and inst_loud_after > 1e-5:
                inst_gain = min(2.0, max(0.5, inst_loud_before / inst_loud_after))
                inst_stereo = (inst_stereo * inst_gain).astype(np.float32)
            if backing_stereo is not None:
                if used_rb:
                    backing_stereo = _rubberband_shift(backing_stereo, 44100, inst_shift, work_dir, "backing")
                else:
                    b_l = librosa.effects.pitch_shift(backing_stereo[:, 0], sr=44100, n_steps=inst_shift)
                    b_r = librosa.effects.pitch_shift(backing_stereo[:, 1], sr=44100, n_steps=inst_shift)
                    backing_stereo = np.stack([b_l, b_r], axis=1).astype(np.float32)

        emit("progress", stage="mix", progress=0.93, eta_sec=2.0, eta_scope="total", message="Mixing converted vocals with instrumental")
        processed_44k = process_vocal_chain(converted_44k, 44100)
        vocals_stereo = add_subtle_reverb(processed_44k, 44100, args.reverb)

        # Match perceptual active loudness AFTER vocal chain & reverb so vocals sit level with original.
        orig_vocals_44k = load_audio_mono(vocals_path, 44100)
        orig_loud = perceptual_active_rms(orig_vocals_44k, 44100)
        conv_loud = perceptual_active_rms(vocals_stereo, 44100)
        voc_match_gain = 1.0
        if orig_loud > 1e-5 and conv_loud > 1e-5:
            voc_match_gain = min(3.0, max(0.25, orig_loud / conv_loud))
            vocals_stereo = (vocals_stereo * voc_match_gain).astype(np.float32)
        vocals_dry_44k = (processed_44k * voc_match_gain).astype(np.float32)

        out_path = Path(args.output)
        initial_backing_gain_db = -24.0 if (is_cross_gender and backing_stereo is not None) else 0.0
        if inst_stereo is not None:
            min_len = min(len(inst_stereo), len(vocals_stereo))
            bed = inst_stereo[:min_len]
            if backing_stereo is not None and not is_cross_gender:
                blen = min(min_len, len(backing_stereo))
                bed = bed.copy()
                bed[:blen] += backing_stereo[:blen]
            mixed = bed + vocals_stereo[:min_len] * (10.0 ** (args.vocal_gain_db / 20.0))
        else:
            mixed = vocals_stereo

        mixed = lookahead_soft_limiter(mixed, 44100, ceiling=0.89)

        atomic_write_wav(out_path, mixed, 44100)
        if args.save_vocals:
            atomic_write_wav(Path(args.save_vocals), vocals_stereo, 44100)
        if args.save_vocals_dry:
            atomic_write_wav(Path(args.save_vocals_dry), vocals_dry_44k, 44100)
        if args.save_inst and inst_stereo is not None:
            atomic_write_wav(Path(args.save_inst), inst_stereo, 44100)
        if args.save_backing and backing_stereo is not None:
            atomic_write_wav(Path(args.save_backing), backing_stereo, 44100)

        emit(
            "done",
            stage="convert",
            output=str(out_path),
            pitch_shift=f0_up_key,
            inst_pitch_shift=inst_shift,
            cross_gender=cross_gender,
            backing_gain_db=initial_backing_gain_db,
            song_f0_p05_hz=song_f0_stats["f0_p05_hz"],
            song_f0_p50_hz=song_f0_stats["f0_p50_hz"],
            song_f0_p95_hz=song_f0_stats["f0_p95_hz"],
            duration_seconds=round(len(mixed) / 44100.0, 2),
        )
        return 0
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def cmd_analyze_f0(args: argparse.Namespace) -> int:
    models_dir = Path(args.models_dir)
    rvc_dir = models_dir / "rvc"
    sep_dir = models_dir / "separator"
    in_path = Path(args.input)
    if not in_path.exists():
        raise FileNotFoundError(f"Input not found: {in_path}")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    is_half = device == "cuda"
    work_dir = Path(tempfile.mkdtemp(prefix="ace_rvc_f0_"))
    try:
        if in_path.is_dir():
            wavs = sorted(in_path.glob("*.wav"))
            if not wavs:
                raise RuntimeError(f"No WAV files found in {in_path}")
            emit("progress", stage="analyze", progress=0.2, message=f"Analyzing {len(wavs)} vocal clips")
            rmvpe = RMVPE(str(rvc_dir / "rmvpe.pt"), is_half=is_half, device=device)
            voiced_chunks = []
            for idx, wp in enumerate(wavs):
                y16 = load_audio_mono(wp, 16000)
                v = rmvpe.infer_from_audio(y16, thred=0.03)
                v = v[v > 40.0]
                if v.size > 0:
                    voiced_chunks.append(v)
                if (idx + 1) % 10 == 0 or idx + 1 == len(wavs):
                    emit("progress", stage="analyze", progress=0.2 + 0.75 * ((idx + 1) / len(wavs)), message=f"Analyzed {idx + 1}/{len(wavs)}")
            stats = f0_range_stats(np.concatenate(voiced_chunks)) if voiced_chunks else f0_range_stats(np.array([], dtype=np.float32))
        else:
            if args.skip_separation:
                vocals_path = in_path
            else:
                stems = run_separation_pipeline(
                    input_path=in_path,
                    out_dir=work_dir / "sep",
                    sep_model_dir=sep_dir,
                    remove_backing=True,
                    remove_reverb=False,
                )
                vocals_path = stems["vocals"]
            emit("progress", stage="analyze", progress=0.75, message="Extracting vocal pitch range (RMVPE)")
            vocals_16k = load_audio_mono(vocals_path, 16000)
            b, a = signal.butter(5, 48.0 / 8000.0, btype="high")
            vocals_16k = signal.filtfilt(b, a, vocals_16k).astype(np.float32)
            rmvpe = RMVPE(str(rvc_dir / "rmvpe.pt"), is_half=is_half, device=device)
            stats = estimate_song_f0(vocals_16k, rmvpe)
        emit("done", stage="analyze", **stats)
        return 0
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="ACE Music Studio RVC v2 + Roformer Worker")
    p.add_argument("--models-dir", default=str(default_models_dir()), help="Root models directory")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_dl = sub.add_parser("download-models", help="Download and verify RVC v2 & Roformer weights")
    p_dl.add_argument("--skip-separator", action="store_true")
    p_dl.add_argument("--base", choices=list(PRETRAINED_BASES), default="klm43_x3", help="Pretrained base model family")
    p_dl.add_argument("--sample-rate", choices=["40k", "48k", "all"], default="all", help="Pretrained sample rate(s)")
    p_dl.set_defaults(func=cmd_download_models)

    p_sep = sub.add_parser("separate", help="Run BS-Roformer + Karaoke + Dereverb vocal separation")
    p_sep.add_argument("--input", required=True)
    p_sep.add_argument("--output-dir", required=True)
    p_sep.add_argument("--no-karaoke", action="store_true")
    p_sep.add_argument("--no-dereverb", action="store_true")
    p_sep.set_defaults(func=cmd_separate)

    p_tr = sub.add_parser("train", help="Train an RVC v2 voice model from reference audio(s)")
    p_tr.add_argument("--inputs", nargs="+", required=True, help="One or more reference audio files")
    p_tr.add_argument("--output-dir", required=True, help="Output directory for model.pth + added.index")
    p_tr.add_argument("--name", default="")
    p_tr.add_argument("--epochs", type=int, default=0, help="0 = auto (120 for <2min, 200 otherwise)")
    p_tr.add_argument("--batch-size", type=int, default=8)
    p_tr.add_argument("--sample-rate", type=int, choices=[0, 40000, 48000], default=0, help="0 = auto (keep on append, else 40000)")
    p_tr.add_argument("--base", choices=["auto", *PRETRAINED_BASES.keys()], default="auto", help="Pretrained base model")
    p_tr.add_argument("--skip-separation", action="store_true")
    p_tr.add_argument("--no-karaoke", action="store_true")
    p_tr.add_argument("--no-dereverb", action="store_true")
    p_tr.add_argument("--append", action="store_true", help="Merge new inputs with cached dataset/*.wav in --output-dir and retrain")
    p_tr.set_defaults(func=cmd_train)

    p_cv = sub.add_parser("convert", help="Convert target song vocals using an RVC v2 model")
    p_cv.add_argument("--target", required=True, help="Target song (or dry vocals with --skip-separation)")
    p_cv.add_argument("--model", required=True, help="Voice model directory or .pth file")
    p_cv.add_argument("--index", default="", help="Optional .index file when --model is a .pth")
    p_cv.add_argument("--output", required=True, help="Output WAV path")
    p_cv.add_argument("--save-vocals", default="", help="Optional path to also save converted vocals WAV")
    p_cv.add_argument("--save-vocals-dry", default="", help="Optional path to save dry level-matched vocals WAV")
    p_cv.add_argument("--save-inst", default="", help="Optional path to also save (pitch-shifted) instrumental WAV")
    p_cv.add_argument("--save-backing", default="", help="Optional path to save separated backing vocals WAV")
    p_cv.add_argument("--pitch", default="auto", help="'auto' or integer semitones (-12..+12)")
    p_cv.add_argument("--index-rate", type=float, default=0.65)
    p_cv.add_argument("--protect", type=float, default=0.33)
    p_cv.add_argument("--rms-mix-rate", type=float, default=0.25)
    p_cv.add_argument("--reverb", type=float, default=0.15)
    p_cv.add_argument("--vocal-gain-db", type=float, default=0.0)
    p_cv.add_argument("--skip-separation", action="store_true")
    p_cv.add_argument("--no-karaoke", action="store_true")
    p_cv.add_argument("--no-dereverb", action="store_true")
    p_cv.add_argument("--karaoke-model", choices=list(KARAOKE_MODELS), default="gabox")
    p_cv.add_argument("--dereverb-model", choices=list(DEREVERB_MODELS), default="less_aggressive")
    p_cv.add_argument("--cross-gender", choices=["off", "f2m", "m2f"], default="off", help="Cross-gender optimization mode")
    p_cv.add_argument("--smooth-f0", action="store_true", help="Apply median F0 smoothing to reduce pitch jitter/glitches")
    p_cv.set_defaults(func=cmd_convert)

    p_f0 = sub.add_parser("analyze-f0", help="Analyze vocal F0 range (p05/p50/p95 Hz) for a song or dry vocal folder")
    p_f0.add_argument("--input", required=True, help="Audio file or directory of dry vocal WAVs")
    p_f0.add_argument("--skip-separation", action="store_true", help="Treat input as dry vocals")
    p_f0.set_defaults(func=cmd_analyze_f0)

    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return int(args.func(args))
    except Exception as exc:
        emit("error", message=str(exc))
        raise


if __name__ == "__main__":
    raise SystemExit(main())
