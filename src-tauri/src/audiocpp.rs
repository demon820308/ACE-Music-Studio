use flate2::read::GzDecoder;
use reqwest::blocking::Client;
use reqwest::header::RANGE;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::config::StudioConfig;
use crate::installer::{self, GH_MIRRORS};
use crate::platform::{self, upstream, TargetArch, TargetOs};

pub const AUDIOCPP_PIN: &str = "b677fc9b7517";

#[derive(Debug, Clone, Copy)]
pub struct AudioCppAsset {
    pub archive_name: &'static str,
    pub gz_sha256: &'static str,
    pub exe_name: &'static str,
}

#[derive(Debug, Clone, Copy)]
pub struct StudioModelFile {
    pub url: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

#[derive(Debug, Clone, Copy)]
pub struct StudioModelSpec {
    pub id: &'static str,
    pub kind: &'static str,
    pub family: &'static str,
    pub license: &'static str,
    pub file: StudioModelFile,
    pub aligner: Option<StudioModelFile>,
    pub slow_on_cpu: bool,
}

pub const STUDIO_MODELS: &[StudioModelSpec] = &[
    StudioModelSpec {
        id: "bs-roformer",
        kind: "sep",
        family: "bs_roformer",
        license: "Apache-2.0 as listed by the GGUF repository; the checkpoint's source is undocumented",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/BS-RoFormer-ep368-GGUF/bs-roformer-ep368-q8_0.gguf",
            sha256: "c3d3fc0ebf20a21f6dec38df66f919c892efed680dd006de367ec462611200bc",
            size: 172_533_760,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "htdemucs",
        kind: "sep",
        family: "htdemucs",
        license: "MIT (Meta Demucs)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/HTDemucs-GGUF/htdemucs-q8_0.gguf",
            sha256: "b0f532ac6e5f373aeb11fa0df73253251e133832d9c8b9942dc58f50bc5b4388",
            size: 61_940_768,
        },
        aligner: None,
        slow_on_cpu: false,
    },
    StudioModelSpec {
        id: "htdemucs-6s",
        kind: "sep",
        family: "htdemucs_6stems",
        license: "MIT (Meta Demucs)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/HTDemucs-6stems-GGUF/htdemucs-6stems-q8_0.gguf",
            sha256: "71f3d65681a25c28fbf6278fee579f810312eae47d3b26eb04bcd77c77934c0d",
            size: 42_477_600,
        },
        aligner: None,
        slow_on_cpu: false,
    },
    StudioModelSpec {
        id: "bs-roformer-sw",
        kind: "sep",
        family: "bs_roformer",
        license: "Unclear: weight license not stated by the checkpoint's publisher",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/BS-RoFormer-SW-GGUF/bs-roformer-sw-q8_0.gguf",
            sha256: "eaaa4319db0d486f228beb277849055f02fac20c51338b411d9f2aca97618c1c",
            size: 188_281_088,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "mel-roformer",
        kind: "sep",
        family: "mel_band_roformer",
        license: "MIT",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/Mel-Band-RoFormer-GGUF/mel-band-roformer-q8_0.gguf",
            sha256: "2dd898ceb0e3812c18d6125dcd60174d35d3da22c94add76b029fbb21fc238fd",
            size: 251_748_928,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "dbs",
        kind: "sep",
        family: "dbs",
        license: "Apache-2.0",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/DBS-GGUF/dbs-bsrnn-dnr-f32.gguf",
            sha256: "71fb7e90bda319abdcccd40d25e6a1d37db9dbf30d39a328e98e1028850799d4",
            size: 18_912_928,
        },
        aligner: None,
        slow_on_cpu: false,
    },
    StudioModelSpec {
        id: "deformer-s",
        kind: "sep",
        family: "deformer",
        license: "CC-BY-NC-4.0 (non-commercial)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/DeFormer-GGUF/deformer-s-f32.gguf",
            sha256: "0bc66a29e6903a1cb8a6dc4cf14be7cfa003ca8106290313b7ca79f7344ed2be",
            size: 184_104_000,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "deformer",
        kind: "sep",
        family: "deformer",
        license: "CC-BY-NC-4.0 (non-commercial)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/DeFormer-GGUF/deformer-m-f32.gguf",
            sha256: "d0766afe705227eba13eae867e7d504b6ff2dcd38ee6ede8a3f3eb68c04313c1",
            size: 610_025_568,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "dettato",
        kind: "midi",
        family: "dettato",
        license: "Apache-2.0",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/Dettato-GGUF/dettato-f16.gguf",
            sha256: "cf43934f7b55d8e09b0d65bd2a5a86d63d9849c0aeb7df8b07364a4e45fb36e5",
            size: 75_177_344,
        },
        aligner: None,
        slow_on_cpu: false,
    },
    StudioModelSpec {
        id: "muscriptor",
        kind: "midi",
        family: "muscriptor",
        license: "CC-BY-NC-4.0 (non-commercial)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/MuScriptor-Small-GGUF/muscriptor-small-f32.gguf",
            sha256: "4bff6f1c45b445e144c176434fbe27614ad6c4686e03f99ee11b17e15163fba2",
            size: 411_908_672,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "rosvot",
        kind: "midi",
        family: "rosvot",
        license: "Apache-2.0 (checkpoints), MIT (code)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/ROSVOT-GGUF/rosvot-f32.gguf",
            sha256: "2b034b15126b21bd3f8ba7008f35aca51500f0443e5c36bdc85eba957c02ee38",
            size: 456_486_848,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "qwen3-asr-small",
        kind: "asr",
        family: "qwen3_asr",
        license: "Apache-2.0 (Qwen3-ASR and Qwen3-ForcedAligner)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/Qwen3-ASR-0.6B-GGUF/qwen3-asr-0.6b-q8_0.gguf",
            sha256: "5c53bbb9a6b2ade85c16c290c560658ca18b78a23c323378528f1f945683fcbe",
            size: 1_151_279_968,
        },
        aligner: Some(StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/Qwen3-ForcedAligner-0.6B-GGUF/qwen3-forced-aligner-0.6b-q8_0.gguf",
            sha256: "d37d7be5f34ee71a495fe7f391267f1cab88e91b7b7b257df07061eecdea936e",
            size: 1_142_622_368,
        }),
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "qwen3-asr",
        kind: "asr",
        family: "qwen3_asr",
        license: "Apache-2.0 (Qwen3-ASR and Qwen3-ForcedAligner)",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/Qwen3-ASR-1.7B-GGUF/qwen3-asr-1.7b-q8_0.gguf",
            sha256: "3bc2462eca3a3a8f56abcd860d0943ffdc0546547dde55a9d08589607d6f3936",
            size: 2_473_017_600,
        },
        aligner: Some(StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/7bf59653219e111a6850422fdbdf27faeb4c3c33/Qwen3-ForcedAligner-0.6B-GGUF/qwen3-forced-aligner-0.6b-q8_0.gguf",
            sha256: "d37d7be5f34ee71a495fe7f391267f1cab88e91b7b7b257df07061eecdea936e",
            size: 1_142_622_368,
        }),
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "soulx-svc",
        kind: "svc",
        family: "soulx_singer",
        license: "Apache-2.0",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/SoulX-Singer-SVC-GGUF/soulx-singer-svc-q8_0.gguf",
            sha256: "1ed47055d338ddaadd7951fd8e19057fb9c367725c91e21b1b3761515db39bbb",
            size: 1_593_903_776,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "seed-vc",
        kind: "svc",
        family: "seed_vc",
        license: "GPL-3.0",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/6cfb9fb92f11caa4c99665eff95f9ed44daad818/SeedVC-MLX-GGUF/seed-vc-mlx-q8_0.gguf",
            sha256: "17aaccb16e230a5b105187b7bccf3a67ec9899047cddac255c335c73091a88c8",
            size: 3_120_809_440,
        },
        aligner: None,
        slow_on_cpu: true,
    },
    StudioModelSpec {
        id: "soulx-svs",
        kind: "svs",
        family: "soulx_singer",
        license: "Apache-2.0",
        file: StudioModelFile {
            url: "https://huggingface.co/audio-cpp/SoulX-Singer-GGUF/resolve/ded36295f789661e590e4bf6ad49a25470cf830d/SoulX-Singer-GGUF/soulx-singer-q8_0.gguf",
            sha256: "c146c09427f88202db37a71869cdd498e6c0e92fa2cd08065bd5c2f735eb82fd",
            size: 1_173_681_632,
        },
        aligner: None,
        slow_on_cpu: true,
    },
];

/// Maps OS/arch to the official v0.4.4 CPU (Win/Linux) or Metal (macOS) audio.cpp `.gz` asset.
pub fn resolve_audiocpp_asset(os: TargetOs, arch: TargetArch) -> Result<AudioCppAsset, String> {
    match (os, arch) {
        (TargetOs::Windows, TargetArch::X86_64) => Ok(AudioCppAsset {
            archive_name: "audio-cpu-windows-x64-8e88c5c08397ea0d75213d5fb64473a4101abc7d89206d308080cacaba7f2207.gz",
            gz_sha256: "ce38b03f06b367a0c291fd1ebbc1bf42b530590ace19b3db4d4b6d05f9f9a7c4",
            exe_name: "audiocpp_server.exe",
        }),
        (TargetOs::Macos, TargetArch::Aarch64) => Ok(AudioCppAsset {
            archive_name: "audio-metal-arm64-13f2902b6f63d721ffd2319fd3a2a849da913107224c59200b61cd02a844a175.gz",
            gz_sha256: "af48b9ae5af74f2e334f6bb1a68e45fbe38d4d5c44b1051cadd03e430dae207c",
            exe_name: "audiocpp_server",
        }),
        (TargetOs::Linux, TargetArch::X86_64) => Ok(AudioCppAsset {
            archive_name: "audio-cpu-linux-x64-976d17880b0b844de71433be496576a1ad05fbdfd18ab6733f7a4b4cff9117a6.gz",
            gz_sha256: "860eae10c9255228bd9eb187af3a5bdc290fa018d3cd400286c5d7d5515f253a",
            exe_name: "audiocpp_server",
        }),
        _ => Err(format!("暂不支持 {os:?}/{arch:?} 的预编译 audio.cpp 运行时")),
    }
}

/// Maps OS/arch to the official v0.4.4 Vulkan audio.cpp `.gz` asset (Windows/Linux only; macOS uses Metal).
pub fn resolve_audiocpp_vulkan_asset(os: TargetOs, arch: TargetArch) -> Option<AudioCppAsset> {
    match (os, arch) {
        (TargetOs::Windows, TargetArch::X86_64) => Some(AudioCppAsset {
            archive_name: "audio-vulkan-windows-x64-da8b9e0b11a15a5fef804fb4a51f18dd9f9e0ae4f72e9b2e3db8c1ffeed3a32f.gz",
            gz_sha256: "29acee8c346382335fa2ee6fb0837b1bc8cc13ec3021eb66998b9ac9cd41a997",
            exe_name: "audiocpp_server.exe",
        }),
        (TargetOs::Linux, TargetArch::X86_64) => Some(AudioCppAsset {
            archive_name: "audio-vulkan-linux-x64-cd65223a16f31518477e4eb0eb4d5d9f030c8417cf24ce3b5266e3409d48646a.gz",
            gz_sha256: "27fa4f65f10523ecc25955776fc55a6b4f86126b5553fc75bd7dc567dbc0d6f0",
            exe_name: "audiocpp_server",
        }),
        _ => None,
    }
}

pub fn default_backend(os: TargetOs, arch: TargetArch) -> &'static str {
    match (os, arch) {
        (TargetOs::Macos, TargetArch::Aarch64) => "metal",
        _ => "cpu",
    }
}

pub fn find_model_spec(id: &str) -> Option<&'static StudioModelSpec> {
    STUDIO_MODELS.iter().find(|m| m.id == id)
}

pub fn server_dir(cfg: &StudioConfig) -> Option<PathBuf> {
    cfg.data_dir
        .as_ref()
        .map(|d| d.join("bin").join("audiocpp").join(AUDIOCPP_PIN))
}

pub fn vulkan_server_dir(cfg: &StudioConfig) -> Option<PathBuf> {
    server_dir(cfg).map(|d| d.join("vulkan"))
}

pub fn audiocpp_models_dir(cfg: &StudioConfig) -> Option<PathBuf> {
    cfg.resolved_models_dir().map(|m| m.join("audio.cpp"))
}

pub fn resolve_server_path(cfg: &StudioConfig) -> Option<PathBuf> {
    if let Some(custom) = &cfg.audiocpp_server_path {
        if custom.is_file() {
            return Some(custom.clone());
        }
    }
    let asset = resolve_audiocpp_asset(platform::current_os(), platform::current_arch()).ok()?;
    let path = server_dir(cfg)?.join(asset.exe_name);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

pub fn resolve_vulkan_server_path_for(
    cfg: &StudioConfig,
    os: TargetOs,
    arch: TargetArch,
) -> Option<PathBuf> {
    if cfg.audiocpp_server_path.is_some() {
        return None;
    }
    let asset = resolve_audiocpp_vulkan_asset(os, arch)?;
    let path = vulkan_server_dir(cfg)?.join(asset.exe_name);
    path.is_file().then_some(path)
}

pub fn resolve_vulkan_server_path(cfg: &StudioConfig) -> Option<PathBuf> {
    resolve_vulkan_server_path_for(cfg, platform::current_os(), platform::current_arch())
}

pub fn resolve_graphics_server_for_env_for(
    cfg: &StudioConfig,
    os: TargetOs,
    arch: TargetArch,
) -> Option<PathBuf> {
    if cfg.audiocpp_gpu_mode != "auto" {
        return None;
    }
    resolve_vulkan_server_path_for(cfg, os, arch)
}

pub fn resolve_graphics_server_for_env(cfg: &StudioConfig) -> Option<PathBuf> {
    resolve_graphics_server_for_env_for(cfg, platform::current_os(), platform::current_arch())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AudioCppJobState {
    pub active: bool,
    pub target: Option<String>,
    pub stage: Option<String>,
    pub percent: Option<f64>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudioModelStatus {
    pub id: &'static str,
    pub kind: &'static str,
    pub family: &'static str,
    pub license: &'static str,
    pub size_bytes: u64,
    pub installed: bool,
    pub slow_on_cpu: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AudioCppStatus {
    pub pin: &'static str,
    pub server_installed: bool,
    pub server_path: Option<String>,
    pub vulkan_supported: bool,
    pub vulkan_installed: bool,
    pub vulkan_server_path: Option<String>,
    pub gpu_mode: String,
    pub models_dir: Option<String>,
    pub models: Vec<StudioModelStatus>,
    pub job: AudioCppJobState,
}

#[derive(Default)]
pub struct AudioCppManager {
    pub job: Arc<Mutex<AudioCppJobState>>,
    pub cancel: Arc<AtomicBool>,
}

impl AudioCppManager {
    pub fn status(&self, cfg: &StudioConfig) -> AudioCppStatus {
        let server_path = resolve_server_path(cfg);
        let os = platform::current_os();
        let arch = platform::current_arch();
        let vulkan_supported = resolve_audiocpp_vulkan_asset(os, arch).is_some();
        let vulkan_server_path = resolve_vulkan_server_path_for(cfg, os, arch);
        let models_dir = audiocpp_models_dir(cfg);
        if let Some(ref dir) = models_dir {
            repair_legacy_recipes(dir);
        }
        let models = STUDIO_MODELS
            .iter()
            .map(|m| {
                let installed = models_dir
                    .as_ref()
                    .is_some_and(|dir| dir.join(format!("{}.json", m.id)).is_file());
                let size_bytes = m.file.size + m.aligner.map_or(0, |a| a.size);
                StudioModelStatus {
                    id: m.id,
                    kind: m.kind,
                    family: m.family,
                    license: m.license,
                    size_bytes,
                    installed,
                    slow_on_cpu: m.slow_on_cpu,
                }
            })
            .collect();
        AudioCppStatus {
            pin: AUDIOCPP_PIN,
            server_installed: server_path.is_some(),
            server_path: server_path.map(|p| p.display().to_string()),
            vulkan_supported,
            vulkan_installed: vulkan_server_path.is_some(),
            vulkan_server_path: vulkan_server_path.map(|p| p.display().to_string()),
            gpu_mode: cfg.audiocpp_gpu_mode.clone(),
            models_dir: models_dir.map(|p| p.display().to_string()),
            models,
            job: self.job.lock().unwrap().clone(),
        }
    }

    pub fn cancel_current(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }

    pub fn delete_model(cfg: &StudioConfig, model_id: &str) -> Result<u64, String> {
        let spec = find_model_spec(model_id).ok_or_else(|| format!("未知的 Studio 模型：{model_id}"))?;
        let models_dir = audiocpp_models_dir(cfg).ok_or_else(|| "无法定位模型目录".to_string())?;
        let recipe_path = models_dir.join(format!("{}.json", spec.id));
        let mut freed: u64 = 0;

        if recipe_path.is_file() {
            if let Ok(m) = fs::metadata(&recipe_path) {
                freed = freed.saturating_add(m.len());
            }
            fs::remove_file(&recipe_path).map_err(|e| format!("删除模型配方失败：{e}"))?;
        }

        // Collect filenames still referenced by other installed recipes (e.g. shared Qwen3-ForcedAligner).
        let mut still_used = std::collections::HashSet::new();
        if let Ok(entries) = fs::read_dir(&models_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) != Some("json") {
                    continue;
                }
                if let Ok(raw) = fs::read_to_string(&p) {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                        for k in ["path", "model", "aligner"] {
                            if let Some(name) = val.get(k).and_then(|v| v.as_str()) {
                                still_used.insert(name.to_string());
                            }
                        }
                    }
                }
            }
        }

        let mut candidates = vec![filename_from_url(spec.file.url)];
        if let Some(aligner) = spec.aligner {
            candidates.push(filename_from_url(aligner.url));
        }
        for fname in candidates {
            if still_used.contains(&fname) {
                continue;
            }
            let fpath = models_dir.join(&fname);
            if fpath.is_file() {
                if let Ok(m) = fs::metadata(&fpath) {
                    freed = freed.saturating_add(m.len());
                }
                fs::remove_file(&fpath).map_err(|e| format!("删除模型文件 {fname} 失败：{e}"))?;
            }
            let part = fpath.with_extension(format!(
                "{}.part",
                fpath.extension().and_then(|s| s.to_str()).unwrap_or("bin")
            ));
            if part.is_file() {
                let _ = fs::remove_file(part);
            }
        }
        Ok(freed)
    }

    pub fn start_install(&self, cfg: StudioConfig, model_id: Option<String>) -> Result<(), String> {
        {
            let mut job = self.job.lock().unwrap();
            if job.active {
                return Err("已有正在进行的 Studio 组件下载任务".to_string());
            }
            if let Some(ref id) = model_id {
                if find_model_spec(id).is_none() {
                    return Err(format!("未知的 Studio 模型：{id}"));
                }
            }
            self.cancel.store(false, Ordering::Relaxed);
            *job = AudioCppJobState {
                active: true,
                target: model_id.clone().or_else(|| Some("server".to_string())),
                stage: Some("preparing".to_string()),
                percent: Some(0.0),
                downloaded_bytes: 0,
                total_bytes: None,
                message: Some("正在准备下载…".to_string()),
                error: None,
            };
        }

        let job = self.job.clone();
        let cancel = self.cancel.clone();
        std::thread::spawn(move || {
            let result = run_install(&cfg, model_id.as_deref(), &cancel, &job);
            let mut st = job.lock().unwrap();
            st.active = false;
            if cancel.load(Ordering::Relaxed) {
                st.stage = Some("cancelled".to_string());
                st.percent = None;
                st.message = None;
                st.error = None;
            } else {
                match result {
                    Ok(()) => {
                        st.stage = Some("done".to_string());
                        st.percent = Some(100.0);
                        st.message = Some("安装完成".to_string());
                        st.error = None;
                    }
                    Err(err) => {
                        st.stage = Some("error".to_string());
                        st.error = Some(err.clone());
                        st.message = Some(err);
                    }
                }
            }
        });
        Ok(())
    }
}

fn update_job(
    job: &Mutex<AudioCppJobState>,
    stage: &str,
    percent: Option<f64>,
    downloaded: u64,
    total: Option<u64>,
    msg: String,
) {
    let mut st = job.lock().unwrap();
    st.stage = Some(stage.to_string());
    st.percent = percent;
    st.downloaded_bytes = downloaded;
    st.total_bytes = total;
    st.message = Some(msg);
}

fn download_with_cancel(
    client: &Client,
    url: &str,
    part_path: &Path,
    stage: &str,
    label: &str,
    cancel: &AtomicBool,
    job: &Mutex<AudioCppJobState>,
) -> Result<(), String> {
    let mut existing = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(url).timeout(Duration::from_secs(900));
    if existing > 0 {
        req = req.header(RANGE, format!("bytes={existing}-"));
    }
    let mut resp = req.send().map_err(|e| format!("下载请求失败：{e}"))?;
    if resp.status().as_u16() == 416 {
        let _ = fs::remove_file(part_path);
        existing = 0;
        resp = client
            .get(url)
            .timeout(Duration::from_secs(900))
            .send()
            .map_err(|e| format!("重新下载请求失败：{e}"))?;
    }
    if !resp.status().is_success() && resp.status().as_u16() != 206 {
        return Err(format!("下载返回 HTTP {}", resp.status()));
    }
    let is_partial = resp.status().as_u16() == 206 && existing > 0;
    let offset = if is_partial { existing } else { 0 };
    let total_bytes = resp
        .content_length()
        .map(|len| if is_partial { offset + len } else { len });

    let mut out = if is_partial {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(part_path)
            .map_err(|e| format!("打开续传文件失败：{e}"))?
    } else {
        File::create(part_path).map_err(|e| format!("创建临时文件失败：{e}"))?
    };

    let mut buf = [0u8; 65536];
    let mut session_bytes: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("下载已取消".to_string());
        }
        let n = resp.read(&mut buf).map_err(|e| format!("读取下载流失败：{e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("写入临时文件失败：{e}"))?;
        session_bytes += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(200) {
            last_emit = Instant::now();
            let downloaded = offset + session_bytes;
            let pct = total_bytes.map(|t| ((downloaded as f64) * 100.0 / (t.max(1) as f64)).min(100.0));
            update_job(
                job,
                stage,
                pct,
                downloaded,
                total_bytes,
                format!(
                    "正在下载 {label}… {:.1} MB{}",
                    downloaded as f64 / (1024.0 * 1024.0),
                    total_bytes
                        .map(|t| format!(" / {:.1} MB", t as f64 / (1024.0 * 1024.0)))
                        .unwrap_or_default()
                ),
            );
        }
    }
    out.sync_all().map_err(|e| format!("落盘临时文件失败：{e}"))?;
    Ok(())
}

fn candidate_urls(official_url: &str, has_proxy: bool, hf_mirror: bool) -> Vec<String> {
    let mut urls = Vec::new();
    if hf_mirror {
        if let Some(rest) = official_url.strip_prefix("https://huggingface.co/") {
            urls.push(format!("https://hf-mirror.com/{rest}"));
        }
    }
    urls.push(official_url.to_string());
    if !has_proxy {
        if official_url.starts_with("https://github.com/") {
            for m in GH_MIRRORS {
                urls.push(format!("{m}/{official_url}"));
            }
        } else if !hf_mirror {
            if let Some(rest) = official_url.strip_prefix("https://huggingface.co/") {
                urls.push(format!("https://hf-mirror.com/{rest}"));
            }
        }
    }
    urls
}

fn download_verified_file(
    client: &Client,
    official_url: &str,
    expected_sha256: &str,
    dest_path: &Path,
    stage: &str,
    label: &str,
    has_proxy: bool,
    hf_mirror: bool,
    cancel: &AtomicBool,
    job: &Mutex<AudioCppJobState>,
) -> Result<(), String> {
    if dest_path.is_file() {
        if let Ok(actual) = installer::sha256_file_hex(dest_path) {
            if actual.eq_ignore_ascii_case(expected_sha256) {
                return Ok(());
            }
        }
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    }
    let part_path = dest_path.with_extension(format!(
        "{}.part",
        dest_path.extension().and_then(|s| s.to_str()).unwrap_or("bin")
    ));
    let mut last_err = String::new();
    for url in candidate_urls(official_url, has_proxy, hf_mirror) {
        if cancel.load(Ordering::Relaxed) {
            return Err("下载已取消".to_string());
        }
        match download_with_cancel(client, &url, &part_path, stage, label, cancel, job) {
            Ok(()) => {
                update_job(job, "verifying", Some(100.0), 0, None, format!("正在校验 {label} SHA-256…"));
                let actual = installer::sha256_file_hex(&part_path)?;
                if !actual.eq_ignore_ascii_case(expected_sha256) {
                    let _ = fs::remove_file(&part_path);
                    last_err = format!("{label} SHA-256 校验失败（期望 {expected_sha256}，实际 {actual}）");
                    continue;
                }
                if dest_path.exists() {
                    let _ = fs::remove_file(dest_path);
                }
                fs::rename(&part_path, dest_path).map_err(|e| format!("发布文件失败：{e}"))?;
                return Ok(());
            }
            Err(e) => {
                if e == "下载已取消" {
                    return Err(e);
                }
                last_err = e;
            }
        }
    }
    Err(if last_err.is_empty() {
        format!("下载 {label} 失败")
    } else {
        last_err
    })
}

pub(crate) fn filename_from_url(url: &str) -> String {
    url.rsplit('/').next().unwrap_or("model.gguf").to_string()
}

pub(crate) fn write_recipe_atomic(models_dir: &Path, spec: &StudioModelSpec, model_file: &Path, aligner_file: Option<&Path>) -> Result<(), String> {
    let mut recipe = json!({
        "family": spec.family,
        "kind": spec.kind,
        "license": spec.license,
        "path": model_file.file_name().and_then(|s| s.to_str()).unwrap_or_default(),
        "backend": default_backend(platform::current_os(), platform::current_arch()),
        "mode": "offline",
    });
    // Upstream v0.4.4 keeps speech recipes on CPU except minimax_h3.
    if spec.kind == "tts" && spec.family != "minimax_h3" {
        recipe["graphics"] = json!(false);
    }
    if spec.id == "dettato" {
        recipe["sample_rate"] = json!(44100);
    }
    if let Some(aligner) = aligner_file {
        recipe["aligner"] = json!(aligner.file_name().and_then(|s| s.to_str()).unwrap_or_default());
        if spec.family == "qwen3_asr" {
            recipe["session_options"] = json!({
                "qwen3_asr.aligner_model_path": aligner.display().to_string(),
            });
        }
    }
    let out = models_dir.join(format!("{}.json", spec.id));
    let tmp = models_dir.join(format!("{}.json.tmp", spec.id));
    let data = serde_json::to_vec_pretty(&recipe).map_err(|e| format!("序列化模型清单失败：{e}"))?;
    fs::write(&tmp, data).map_err(|e| format!("写入模型清单临时文件失败：{e}"))?;
    if out.exists() {
        let _ = fs::remove_file(&out);
    }
    fs::rename(&tmp, &out).map_err(|e| format!("发布模型清单失败：{e}"))?;
    Ok(())
}

fn repair_legacy_recipes(models_dir: &Path) {
    if !models_dir.is_dir() {
        return;
    }
    let backend = default_backend(platform::current_os(), platform::current_arch());
    for spec in STUDIO_MODELS {
        let path = models_dir.join(format!("{}.json", spec.id));
        if !path.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let Some(obj) = val.as_object_mut() else {
            continue;
        };
        let mut changed = false;
        if !obj.contains_key("path") {
            if let Some(model_name) = obj.get("model").and_then(|v| v.as_str()).map(str::to_string) {
                obj.insert("path".to_string(), json!(model_name));
                obj.remove("model");
                changed = true;
            }
        }
        if !obj.contains_key("backend") {
            obj.insert("backend".to_string(), json!(backend));
            changed = true;
        }
        if !obj.contains_key("mode") {
            obj.insert("mode".to_string(), json!("offline"));
            changed = true;
        }
        if !changed {
            continue;
        }
        let tmp = models_dir.join(format!("{}.json.tmp", spec.id));
        if let Ok(data) = serde_json::to_vec_pretty(&val) {
            if fs::write(&tmp, data).is_ok() {
                let _ = fs::remove_file(&path);
                let _ = fs::rename(&tmp, &path);
            }
        }
    }
}

fn extract_verified_gz_server(
    gz_path: &Path,
    expected_sha256: &str,
    out_dir: &Path,
    exe_name: &str,
    meta: serde_json::Value,
) -> Result<PathBuf, String> {
    let actual = installer::sha256_file_hex(gz_path)?;
    if !actual.eq_ignore_ascii_case(expected_sha256) {
        return Err(format!(
            "{exe_name} 压缩包 SHA-256 校验失败（期望 {expected_sha256}，实际 {actual}）"
        ));
    }
    fs::create_dir_all(out_dir).map_err(|e| format!("创建 audiocpp 目录失败：{e}"))?;
    let gz_file = File::open(gz_path).map_err(|e| format!("打开压缩包失败：{e}"))?;
    let mut decoder = GzDecoder::new(gz_file);
    let exe_path = out_dir.join(exe_name);
    let exe_tmp = out_dir.join(format!("{exe_name}.tmp"));
    let mut out = File::create(&exe_tmp).map_err(|e| format!("创建可执行文件失败：{e}"))?;
    std::io::copy(&mut decoder, &mut out).map_err(|e| format!("解压 {exe_name} 失败：{e}"))?;
    out.sync_all().map_err(|e| format!("落盘 {exe_name} 失败：{e}"))?;
    drop(out);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(m) = fs::metadata(&exe_tmp) {
            let mut perms = m.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(&exe_tmp, perms);
        }
    }

    if exe_path.exists() {
        let _ = fs::remove_file(&exe_path);
    }
    fs::rename(&exe_tmp, &exe_path).map_err(|e| format!("发布 {exe_name} 失败：{e}"))?;
    let _ = fs::write(
        out_dir.join("build.json"),
        serde_json::to_vec_pretty(&meta).unwrap_or_default(),
    );
    Ok(exe_path)
}

fn install_server_asset(
    client: &Client,
    cfg: &StudioConfig,
    asset: AudioCppAsset,
    out_dir: &Path,
    label: &str,
    backend: &str,
    has_proxy: bool,
    cancel: &AtomicBool,
    job: &Mutex<AudioCppJobState>,
) -> Result<(), String> {
    let data_dir = cfg.data_dir.as_ref().ok_or_else(|| "请先选择数据目录".to_string())?;
    let tmp_gz = data_dir.join("tmp").join(asset.archive_name);
    let official_url = format!("{}/{}", upstream::engine_release_base(), asset.archive_name);

    download_verified_file(
        client,
        &official_url,
        asset.gz_sha256,
        &tmp_gz,
        "audiocpp_server",
        label,
        has_proxy,
        cfg.hf_mirror,
        cancel,
        job,
    )?;

    update_job(job, "extracting", Some(100.0), 0, None, format!("正在解压 {label}…"));
    let build_meta = json!({
        "pin": AUDIOCPP_PIN,
        "backend": backend,
        "asset": asset.archive_name,
        "gz_sha256": asset.gz_sha256,
    });
    extract_verified_gz_server(&tmp_gz, asset.gz_sha256, out_dir, asset.exe_name, build_meta)?;
    let _ = fs::remove_file(&tmp_gz);
    Ok(())
}

fn install_server(
    client: &Client,
    cfg: &StudioConfig,
    has_proxy: bool,
    cancel: &AtomicBool,
    job: &Mutex<AudioCppJobState>,
) -> Result<(), String> {
    let os = platform::current_os();
    let arch = platform::current_arch();
    if resolve_server_path(cfg).is_none() {
        let asset = resolve_audiocpp_asset(os, arch)?;
        let out_dir = server_dir(cfg).ok_or_else(|| "无法定位 audio.cpp 安装目录".to_string())?;
        install_server_asset(
            client,
            cfg,
            asset,
            &out_dir,
            "audiocpp_server",
            default_backend(os, arch),
            has_proxy,
            cancel,
            job,
        )?;
    }
    // Optional Vulkan side-by-side binary for Win/Linux auto mode; CPU stays usable if download fails.
    if cfg.audiocpp_gpu_mode == "auto"
        && cfg.audiocpp_server_path.is_none()
        && resolve_vulkan_server_path_for(cfg, os, arch).is_none()
    {
        if let Some(vk_asset) = resolve_audiocpp_vulkan_asset(os, arch) {
            if let Some(vk_dir) = vulkan_server_dir(cfg) {
                if let Err(err) = install_server_asset(
                    client,
                    cfg,
                    vk_asset,
                    &vk_dir,
                    "audiocpp_server (Vulkan)",
                    "vulkan",
                    has_proxy,
                    cancel,
                    job,
                ) {
                    if err == "下载已取消" {
                        return Err(err);
                    }
                    eprintln!("audio.cpp Vulkan runtime install skipped (CPU remains active): {err}");
                }
            }
        }
    }
    Ok(())
}

fn ensure_singing_extra(cfg: &StudioConfig, job: &Mutex<AudioCppJobState>) {
    let Some(data_dir) = &cfg.data_dir else { return };
    let marker = data_dir.join("runtime").join("extras").join("singing");
    if marker.is_file() {
        return;
    }
    let Some(py) = platform::paths::find_studio_python(data_dir, platform::current_os()) else {
        return;
    };
    update_job(job, "extras", Some(100.0), 0, None, "正在安装 pypinyin 歌词注音依赖…".to_string());
    let mut cmd = std::process::Command::new(py);
    cmd.args(["-m", "pip", "install", "pypinyin>=0.53,<1"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    if cmd.status().is_ok_and(|s| s.success()) {
        if let Some(parent) = marker.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(marker, b"pypinyin>=0.53,<1\n");
    }
}

fn run_install(
    cfg: &StudioConfig,
    model_id: Option<&str>,
    cancel: &AtomicBool,
    job: &Mutex<AudioCppJobState>,
) -> Result<(), String> {
    let has_proxy = cfg
        .http_proxy
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 60)?;

    install_server(&client, cfg, has_proxy, cancel, job)?;

    let Some(id) = model_id else {
        return Ok(());
    };
    let spec = find_model_spec(id).ok_or_else(|| format!("未知的 Studio 模型：{id}"))?;
    let models_dir = audiocpp_models_dir(cfg).ok_or_else(|| "无法定位模型目录".to_string())?;
    fs::create_dir_all(&models_dir).map_err(|e| format!("创建 audio.cpp 模型目录失败：{e}"))?;

    let model_dest = models_dir.join(filename_from_url(spec.file.url));
    download_verified_file(
        &client,
        spec.file.url,
        spec.file.sha256,
        &model_dest,
        "model_download",
        spec.id,
        has_proxy,
        cfg.hf_mirror,
        cancel,
        job,
    )?;

    let mut aligner_dest = None;
    if let Some(aligner) = spec.aligner {
        let dest = models_dir.join(filename_from_url(aligner.url));
        download_verified_file(
            &client,
            aligner.url,
            aligner.sha256,
            &dest,
            "model_download",
            &format!("{}-aligner", spec.id),
            has_proxy,
            cfg.hf_mirror,
            cancel,
            job,
        )?;
        aligner_dest = Some(dest);
    }

    write_recipe_atomic(&models_dir, spec, &model_dest, aligner_dest.as_deref())?;

    if spec.id == "soulx-svs" {
        ensure_singing_extra(cfg, job);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_platform_audiocpp_assets() {
        let win = resolve_audiocpp_asset(TargetOs::Windows, TargetArch::X86_64).unwrap();
        assert_eq!(win.exe_name, "audiocpp_server.exe");
        assert!(win.archive_name.starts_with("audio-cpu-windows-x64-"));
        let win_vk = resolve_audiocpp_vulkan_asset(TargetOs::Windows, TargetArch::X86_64).unwrap();
        assert_eq!(win_vk.exe_name, "audiocpp_server.exe");
        assert!(win_vk.archive_name.starts_with("audio-vulkan-windows-x64-"));

        let mac = resolve_audiocpp_asset(TargetOs::Macos, TargetArch::Aarch64).unwrap();
        assert_eq!(mac.exe_name, "audiocpp_server");
        assert!(mac.archive_name.starts_with("audio-metal-arm64-"));
        assert!(resolve_audiocpp_vulkan_asset(TargetOs::Macos, TargetArch::Aarch64).is_none());

        let linux = resolve_audiocpp_asset(TargetOs::Linux, TargetArch::X86_64).unwrap();
        assert_eq!(linux.exe_name, "audiocpp_server");
        assert!(linux.archive_name.starts_with("audio-cpu-linux-x64-"));
        let linux_vk = resolve_audiocpp_vulkan_asset(TargetOs::Linux, TargetArch::X86_64).unwrap();
        assert_eq!(linux_vk.exe_name, "audiocpp_server");
        assert!(linux_vk.archive_name.starts_with("audio-vulkan-linux-x64-"));

        let all = [win, win_vk, mac, linux, linux_vk];
        let mut hashes = std::collections::HashSet::new();
        for asset in all {
            assert_eq!(asset.gz_sha256.len(), 64);
            assert!(asset.gz_sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(asset.archive_name.ends_with(".gz"));
            assert!(hashes.insert(asset.gz_sha256), "duplicate gz_sha256");
        }
        assert!(upstream::engine_release_base().ends_with("/v0.4.4"));
    }

    #[test]
    fn vulkan_resolution_respects_gpu_mode_and_custom_server() {
        let dir = std::env::temp_dir().join(format!("ace-audiocpp-vk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut cfg = StudioConfig::default();
        cfg.data_dir = Some(dir.clone());
        let vk_dir = vulkan_server_dir(&cfg).unwrap();
        fs::create_dir_all(&vk_dir).unwrap();
        let win_vk = vk_dir.join("audiocpp_server.exe");
        fs::write(&win_vk, b"vk").unwrap();

        assert_eq!(
            resolve_graphics_server_for_env_for(&cfg, TargetOs::Windows, TargetArch::X86_64),
            Some(win_vk.clone())
        );
        assert_eq!(
            resolve_graphics_server_for_env_for(&cfg, TargetOs::Macos, TargetArch::Aarch64),
            None
        );

        cfg.audiocpp_gpu_mode = "cpu".to_string();
        assert_eq!(
            resolve_graphics_server_for_env_for(&cfg, TargetOs::Windows, TargetArch::X86_64),
            None
        );

        cfg.audiocpp_gpu_mode = "auto".to_string();
        cfg.audiocpp_server_path = Some(dir.join("custom.exe"));
        assert_eq!(
            resolve_graphics_server_for_env_for(&cfg, TargetOs::Windows, TargetArch::X86_64),
            None
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_verified_gz_server_enforces_sha256() {
        use flate2::{write::GzEncoder, Compression};
        let dir = std::env::temp_dir().join(format!("ace-audiocpp-gz-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let gz_path = dir.join("server.gz");
        let mut enc = GzEncoder::new(File::create(&gz_path).unwrap(), Compression::fast());
        enc.write_all(b"fake-bin").unwrap();
        enc.finish().unwrap();
        let good_sha = installer::sha256_file_hex(&gz_path).unwrap();
        let out_dir = dir.join("out");

        let bad_err = extract_verified_gz_server(&gz_path, &"0".repeat(64), &out_dir, "srv", json!({})).unwrap_err();
        assert!(bad_err.contains("SHA-256"));
        assert!(!out_dir.join("srv").exists());

        let exe = extract_verified_gz_server(&gz_path, &good_sha, &out_dir, "srv", json!({"backend": "vulkan"})).unwrap();
        assert_eq!(fs::read(&exe).unwrap(), b"fake-bin");
        assert!(out_dir.join("build.json").is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn catalog_hashes_are_valid_sha256_hex() {
        assert!(!STUDIO_MODELS.is_empty());
        for m in STUDIO_MODELS {
            assert_eq!(m.file.sha256.len(), 64, "bad sha256 for {}", m.id);
            assert!(m.file.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            if let Some(a) = m.aligner {
                assert_eq!(a.sha256.len(), 64, "bad aligner sha256 for {}", m.id);
                assert!(a.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            }
        }
        assert!(find_model_spec("htdemucs").is_some());
        assert!(find_model_spec("nonexistent").is_none());
    }

    #[test]
    fn writes_recipe_atomically() {
        let dir = std::env::temp_dir().join(format!("ace-audiocpp-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let spec = find_model_spec("htdemucs").unwrap();
        let model_path = dir.join("htdemucs-q8_0.gguf");
        write_recipe_atomic(&dir, spec, &model_path, None).unwrap();
        let raw = fs::read_to_string(dir.join("htdemucs.json")).unwrap();
        let val: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(val["family"], "htdemucs");
        assert_eq!(val["kind"], "sep");
        assert_eq!(val["path"], "htdemucs-q8_0.gguf");
        assert!(val["backend"] == "cpu" || val["backend"] == "metal");
        assert_eq!(val["mode"], "offline");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn repairs_legacy_recipe_format() {
        let dir = std::env::temp_dir().join(format!("ace-audiocpp-repair-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let legacy = json!({
            "family": "bs_roformer",
            "kind": "sep",
            "model": "bs-roformer-ep368-q8_0.gguf",
        });
        let p = dir.join("bs-roformer.json");
        fs::write(&p, serde_json::to_vec_pretty(&legacy).unwrap()).unwrap();
        repair_legacy_recipes(&dir);
        let raw = fs::read_to_string(&p).unwrap();
        let val: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(val["family"], "bs_roformer");
        assert_eq!(val["kind"], "sep");
        assert_eq!(val["path"], "bs-roformer-ep368-q8_0.gguf");
        assert!(val.get("model").is_none());
        assert!(val["backend"] == "cpu" || val["backend"] == "metal");
        assert_eq!(val["mode"], "offline");
        let _ = fs::remove_dir_all(&dir);
    }
}
