use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::adapters;
use crate::audiocpp::{self, AudioCppManager, AudioCppStatus};
use crate::config::StudioConfig;
use crate::installer::{self, SetupOptions};
use crate::model_roles;
use crate::platform;
use crate::supervisor;

/// Whitelist of launch keys allowed for each generation model (prevents cross-model residue).
pub fn allowed_launch_keys(model: &str) -> &'static [&'static str] {
    match model {
        "flash" => &[
            "model",
            "mode",
            "precision",
            "staged",
            "low_vram",
            "split_vocab",
            "decoder_half",
            "audio_vram_gib",
            "gpu_memory_utilization",
            "kv_cache_memory_bytes",
            "loop_depth",
            "with_drafter",
            "compile_audio",
            "lora",
            "lora_scale",
        ],
        "ace-step-1.5" => &[
            "model",
            "mode",
            "step_lm",
            "step_vae",
            "step_dit",
            "loop_depth",
            "lora",
            "lora_scale",
        ],
        "yue2" | "ace-step-1.0" => &["model", "mode", "loop_depth"],
        _ => &["model", "mode"],
    }
}

/// Saves the outgoing model's launch keys into `cfg.per_model_launch[outgoing]` and projects
/// only valid whitelisted keys for `target` back into `settings.json` `launch`.
pub fn transition_launch_settings(
    cfg: &mut StudioConfig,
    doc: &mut serde_json::Value,
    target_model: &str,
    overrides: Option<&serde_json::Map<String, serde_json::Value>>,
) {
    let root = match doc.as_object_mut() {
        Some(o) => o,
        None => {
            *doc = serde_json::json!({});
            doc.as_object_mut().unwrap()
        }
    };
    let prev_launch = root
        .get("launch")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let prev_model = prev_launch
        .get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("flash")
        .to_string();

    // Snapshot outgoing model's clean keys into its isolated bucket.
    let mut prev_bucket = serde_json::Map::new();
    for key in allowed_launch_keys(&prev_model) {
        if *key == "model" {
            continue;
        }
        if let Some(val) = prev_launch.get(*key) {
            if !val.is_null() {
                prev_bucket.insert((*key).to_string(), val.clone());
            }
        }
    }
    if !prev_bucket.is_empty() {
        cfg.per_model_launch
            .insert(prev_model.clone(), serde_json::Value::Object(prev_bucket));
    }

    // Build target launch exclusively from target's isolated bucket + explicit overrides.
    let mut next_launch = serde_json::Map::new();
    if let Some(saved) = cfg
        .per_model_launch
        .get(target_model)
        .and_then(|v| v.as_object())
    {
        for key in allowed_launch_keys(target_model) {
            if let Some(val) = saved.get(*key) {
                if !val.is_null() {
                    next_launch.insert((*key).to_string(), val.clone());
                }
            }
        }
    }
    if let Some(ov) = overrides {
        for key in allowed_launch_keys(target_model) {
            if let Some(val) = ov.get(*key) {
                if val.is_null() {
                    next_launch.remove(*key);
                } else {
                    next_launch.insert((*key).to_string(), val.clone());
                }
            }
        }
    }
    next_launch.insert(
        "model".to_string(),
        serde_json::Value::String(target_model.to_string()),
    );
    next_launch
        .entry("mode".to_string())
        .or_insert_with(|| serde_json::Value::String("auto".to_string()));

    // Keep Flash manual flags aligned with StudioConfig when switching back to Flash.
    if target_model == "flash" && overrides.is_none() && next_launch.get("mode").and_then(|v| v.as_str()) == Some("manual") {
        next_launch.insert("staged".to_string(), serde_json::json!(cfg.staged));
        next_launch.insert("low_vram".to_string(), serde_json::json!(cfg.low_vram));
        next_launch.insert("split_vocab".to_string(), serde_json::json!(cfg.split_vocab));
        next_launch.insert("decoder_half".to_string(), serde_json::json!(cfg.decoder_half));
        if let Some(prec) = cfg.lm_precision.as_deref().filter(|s| !s.is_empty()) {
            next_launch.insert("precision".to_string(), serde_json::json!(prec));
        }
    }
    if target_model == "ace-step-1.5" {
        next_launch
            .entry("step_lm".to_string())
            .or_insert_with(|| serde_json::json!("4B"));
        next_launch
            .entry("step_vae".to_string())
            .or_insert_with(|| serde_json::json!("official"));
        next_launch
            .entry("step_dit".to_string())
            .or_insert_with(|| serde_json::json!("xl-sft"));
    }

    root.insert("launch".to_string(), serde_json::Value::Object(next_launch));
}

#[derive(Debug, Clone, Serialize)]
pub struct HubStorageInfo {
    pub models_dir: Option<String>,
    pub total_used_bytes: u64,
    pub available_bytes: Option<u64>,
    pub model_source: String,
    pub lora_dir: Option<String>,
    pub torch_cache_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HubSubItem {
    pub id: String,
    pub group: String,
    pub label: String,
    pub installed: bool,
    pub size_bytes: u64,
    pub approx_download_bytes: u64,
    pub license: Option<String>,
    pub note: Option<String>,
    pub role: Option<String>,
    pub advanced: bool,
    pub shared_by: Vec<String>,
    pub protected: bool,
    pub delete_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HubMainModel {
    pub id: String,
    pub label: String,
    pub installed: bool,
    pub active: bool,
    pub size_bytes: u64,
    pub scene_group: String,
    pub advanced: bool,
    pub protected: bool,
    pub delete_reason: Option<String>,
    pub sub_items: Vec<HubSubItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HubAddonItem {
    pub id: String,
    pub label: String,
    pub desc: String,
    pub installed: bool,
    pub size_bytes: u64,
    pub approx_download_bytes: u64,
    pub license: String,
    pub non_commercial: bool,
    pub dependency: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HubPythonToolItem {
    pub id: String,
    pub label: String,
    pub desc: String,
    pub installed: bool,
    pub size_bytes: u64,
    pub approx_download_bytes: u64,
    pub path: Option<String>,
    pub url: Option<String>,
    pub license: String,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct HubJobState {
    pub active: bool,
    pub target_kind: Option<String>,
    pub target_id: Option<String>,
    pub stage: Option<String>,
    pub percent: Option<f64>,
    pub message: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelHubSnapshot {
    pub storage: HubStorageInfo,
    pub active_model: String,
    pub generation: Vec<HubMainModel>,
    pub addons: Vec<HubAddonItem>,
    pub audiocpp: AudioCppStatus,
    pub python_tools: Vec<HubPythonToolItem>,
    pub picture: Option<serde_json::Value>,
    pub job: HubJobState,
    pub queue_len: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AdoptRefusal {
    pub file: String,
    pub path: String,
    /// "size" | "sha256" | "invalid" | "unknown" | "io"
    pub kind: String,
    pub reason: String,
    pub size: u64,
    pub expected_bytes: Option<u64>,
    pub expected_sha256: Option<String>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdoptReport {
    pub picked: bool,
    pub adopted: Vec<String>,
    pub skipped_existing: Vec<String>,
    pub refused: Vec<AdoptRefusal>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ManualDownloadEntry {
    pub id: String,
    pub label: String,
    pub group: String,
    pub filename: String,
    pub url: String,
    pub mirror_url: Option<String>,
    pub target_path: String,
    pub bytes: Option<u64>,
    pub sha256: Option<String>,
    pub installed: bool,
    pub partial_bytes: u64,
    pub partial_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PartialFileEntry {
    pub id: String,
    pub label: String,
    pub path: String,
    pub bytes: u64,
    pub expected_bytes: Option<u64>,
    pub resume_kind: Option<String>,
    pub resume_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoraCatalogItem {
    pub repo_id: String,
    pub label: String,
    pub category: Option<String>,
    pub desc: String,
    pub base_model: String,
    pub trigger: Option<String>,
    pub license: Option<String>,
    pub non_commercial: bool,
    pub curated: bool,
    pub installed: bool,
    pub filename: Option<String>,
    pub size_bytes: Option<u64>,
    pub sha256: Option<String>,
    pub downloads: Option<u64>,
    pub likes: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoraCatalogResponse {
    pub curated: Vec<LoraCatalogItem>,
    pub dynamic: Vec<LoraCatalogItem>,
    pub dynamic_error: Option<String>,
    pub fetched_at: u64,
    pub source_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct HubInstallRequest {
    /// "generation" | "precision" | "drafter" | "addon" | "audiocpp" | "python_tool" | "picture" | "picture_engine" | "lora"
    pub kind: String,
    pub id: String,
    #[serde(default)]
    pub precision: Option<String>,
    #[serde(default)]
    pub step_lm: Option<String>,
    #[serde(default)]
    pub step_vae: Option<String>,
    #[serde(default)]
    pub step_dit: Vec<String>,
    #[serde(default)]
    pub repo_id: Option<String>,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct HubDeleteRequest {
    pub kind: String,
    pub id: String,
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total: u64 = 0;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            total = total.saturating_add(dir_size_bytes(&p));
        } else if let Ok(m) = entry.metadata() {
            total = total.saturating_add(m.len());
        }
    }
    total
}

fn is_non_empty(path: &Path) -> bool {
    fs::metadata(path)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

fn has_safetensors_in(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if is_non_empty(&dir.join("model.safetensors"))
        || is_non_empty(&dir.join("diffusion_pytorch_model.safetensors"))
        || is_non_empty(&dir.join("model.safetensors.index.json"))
        || is_non_empty(&dir.join("transformer").join("diffusion_pytorch_model.safetensors.index.json"))
    {
        return true;
    }
    fs::read_dir(dir)
        .ok()
        .map(|es| {
            es.flatten()
                .any(|e| e.path().extension().and_then(|s| s.to_str()) == Some("safetensors"))
        })
        .unwrap_or(false)
}

fn available_disk_bytes(path: &Path) -> Option<u64> {
    let health = platform::system::inspect_path_health(path);
    health
        .available_gib
        .map(|g| (g * 1024.0 * 1024.0 * 1024.0) as u64)
}

fn torch_checkpoints_dir(models_dir: &Path) -> PathBuf {
    models_dir.join("torch-cache").join("hub").join("checkpoints")
}

fn find_torch_checkpoint(models_dir: &Path, filename: &str) -> Option<PathBuf> {
    let managed = torch_checkpoints_dir(models_dir).join(filename);
    if is_non_empty(&managed) {
        return Some(managed);
    }
    // Read-only fallback check in legacy user TORCH_HOME (~/.cache/torch/hub/checkpoints).
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let legacy = PathBuf::from(home)
            .join(".cache")
            .join("torch")
            .join("hub")
            .join("checkpoints")
            .join(filename);
        if is_non_empty(&legacy) {
            return Some(legacy);
        }
    }
    None
}

fn inspect_python_tools(models_dir: &Path) -> Vec<HubPythonToolItem> {
    let mms_path = find_torch_checkpoint(models_dir, "model.pt");
    let mms_size = mms_path
        .as_deref()
        .and_then(|p| fs::metadata(p).ok().map(|m| m.len()))
        .unwrap_or(0);
    let hdemucs_path = find_torch_checkpoint(models_dir, "hdemucs_high_trained.pt");
    let hdemucs_size = hdemucs_path
        .as_deref()
        .and_then(|p| fs::metadata(p).ok().map(|m| m.len()))
        .unwrap_or(0);

    vec![
        HubPythonToolItem {
            id: "mms-fa".to_string(),
            label: "MMS_FA 歌词对齐模型".to_string(),
            desc: "torchaudio 多语种强制对齐，用于生成 LRC 逐句时间戳歌词。".to_string(),
            installed: mms_path.is_some(),
            size_bytes: mms_size,
            approx_download_bytes: 1_260_000_000,
            path: mms_path.map(|p| p.display().to_string()),
            url: Some("https://dl.fbaipublicfiles.com/mms/torchaudio/ctc_alignment_mling_uroman/model.pt".to_string()),
            license: "CC-BY-NC-4.0".to_string(),
        },
        HubPythonToolItem {
            id: "hdemucs".to_string(),
            label: "HDemucs 四轨分离模型".to_string(),
            desc: "torchaudio 内置分离器，用于提取人声、伴奏、鼓、贝斯与其他乐器。".to_string(),
            installed: hdemucs_path.is_some(),
            size_bytes: hdemucs_size,
            approx_download_bytes: 335_000_000,
            path: hdemucs_path.map(|p| p.display().to_string()),
            url: Some("https://download.pytorch.org/torchaudio/models/hdemucs_high_trained.pt".to_string()),
            license: "MIT".to_string(),
        },
    ]
}

fn inspect_generation_models(data_dir: &Path, models_dir: &Path, active_model: &str) -> Vec<HubMainModel> {
    let env_check_flash = models_dir.join("dit").join("weights.safetensors").is_file()
        && models_dir.join("decoder").join("weights.safetensors").is_file();
    let installed_map = supervisor::inspect_installed_models(data_dir, models_dir, env_check_flash);
    let lm_precs = supervisor::inspect_lm_precisions(models_dir);

    let approx_prec_bytes = |id: &str| -> u64 {
        match id {
            "bf16" => 3_930_000_000,
            "mxfp8" => 2_200_000_000,
            "fp8" => 2_200_000_000,
            "int8" => 2_150_000_000,
            "int4" => 1_550_000_000,
            _ => 0,
        }
    };

    let mut flash_subs: Vec<HubSubItem> = lm_precs
        .iter()
        .map(|p| {
            let d = models_dir.join(&p.dir_name);
            HubSubItem {
                id: p.id.clone(),
                group: "precision".to_string(),
                label: format!("LM {}", p.id.to_ascii_uppercase()),
                installed: p.installed,
                size_bytes: if p.installed { dir_size_bytes(&d) } else { 0 },
                approx_download_bytes: approx_prec_bytes(&p.id),
                license: None,
                note: None,
                role: Some("lm".to_string()),
                advanced: p.id != "bf16",
                shared_by: Vec::new(),
                protected: false,
                delete_reason: None,
            }
        })
        .collect();
    let drafter_dir = models_dir.join("drafter");
    let drafter_ok = is_non_empty(&drafter_dir.join("model.safetensors"))
        || is_non_empty(&drafter_dir.join("config.json"));
    flash_subs.push(HubSubItem {
        id: "drafter".to_string(),
        group: "drafter".to_string(),
        label: "DSpark Drafter 投机加速".to_string(),
        installed: drafter_ok,
        size_bytes: if drafter_ok { dir_size_bytes(&drafter_dir) } else { 0 },
        approx_download_bytes: 600_000_000,
        license: None,
        note: Some("用于加速 Flash LM 生成吞吐".to_string()),
        role: Some("drafter".to_string()),
        advanced: true,
        shared_by: Vec::new(),
        protected: false,
        delete_reason: None,
    });

    let flash_size = dir_size_bytes(&models_dir.join("dit"))
        .saturating_add(dir_size_bytes(&models_dir.join("decoder")))
        .saturating_add(flash_subs.iter().map(|s| s.size_bytes).sum::<u64>());

    let yue2_dir = models_dir.join("yue2");
    let yue2_size = dir_size_bytes(&yue2_dir);

    let step15_dir = models_dir.join("step15");
    let step15_subs = vec![
        ("shared", "shared", "Qwen3-Embedding-0.6B（共享）", step15_dir.join("Qwen3-Embedding-0.6B"), 1_205_000_000u64),
        ("lm-0.6B", "step_lm", "LM 0.6B", step15_dir.join("acestep-5Hz-lm-0.6B"), 1_369_000_000),
        ("lm-4B", "step_lm", "LM 4B", step15_dir.join("acestep-5Hz-lm-4B"), 8_424_000_000),
        ("vae-official", "step_vae", "VAE 官方", step15_dir.join("vae"), 337_000_000),
        ("vae-scragvae", "step_vae", "VAE ScragVAE（社区）", step15_dir.join("scragvae"), 675_000_000),
        ("dit-sft", "step_dit", "DiT 2B SFT", step15_dir.join("acestep-v15-sft"), 4_791_000_000),
        ("dit-turbo", "step_dit", "DiT 2B Turbo", step15_dir.join("acestep-v15-turbo"), 4_791_000_000),
        ("dit-xl-sft", "step_dit", "DiT 4B XL-SFT", step15_dir.join("acestep-v15-xl-sft-diffusers"), 9_976_000_000),
        ("dit-xl-turbo", "step_dit", "DiT 4B XL-Turbo", step15_dir.join("acestep-v15-xl-turbo"), 19_953_000_000),
    ]
    .into_iter()
    .map(|(id, group, label, path, approx)| {
        let installed = has_safetensors_in(&path);
        HubSubItem {
            id: id.to_string(),
            group: group.to_string(),
            label: label.to_string(),
            installed,
            size_bytes: if installed { dir_size_bytes(&path) } else { 0 },
            approx_download_bytes: approx,
            license: None,
            note: None,
            role: Some(match group {
                "shared" => "tokenizer",
                "step_lm" => "lm",
                "step_vae" => "vae",
                "step_dit" => "backbone",
                _ => "backbone",
            }.to_string()),
            advanced: matches!(id, "lm-0.6B" | "vae-scragvae" | "dit-sft" | "dit-turbo" | "dit-xl-turbo"),
            shared_by: Vec::new(),
            protected: false,
            delete_reason: None,
        }
    })
    .collect();

    let step10_dir = models_dir.join("step10");

    vec![
        HubMainModel {
            id: "flash".to_string(),
            label: "ACE Music V1 Flash".to_string(),
            installed: installed_map.get("flash").copied().unwrap_or(false),
            active: active_model == "flash",
            size_bytes: flash_size,
            scene_group: "vocals".to_string(),
            advanced: false,
            protected: false,
            delete_reason: None,
            sub_items: flash_subs,
        },
        HubMainModel {
            id: "yue2".to_string(),
            label: "YuE2".to_string(),
            installed: installed_map.get("yue2").copied().unwrap_or(false),
            active: active_model == "yue2",
            size_bytes: yue2_size,
            scene_group: "vocals".to_string(),
            advanced: false,
            protected: false,
            delete_reason: None,
            sub_items: Vec::new(),
        },
        HubMainModel {
            id: "ace-step-1.5".to_string(),
            label: "ACE-Step 1.5".to_string(),
            installed: installed_map.get("ace-step-1.5").copied().unwrap_or(false),
            active: active_model == "ace-step-1.5",
            size_bytes: dir_size_bytes(&step15_dir),
            scene_group: "vocals".to_string(),
            advanced: false,
            protected: false,
            delete_reason: None,
            sub_items: step15_subs,
        },
        HubMainModel {
            id: "ace-step-1.0".to_string(),
            label: "ACE-Step 1.0".to_string(),
            installed: installed_map.get("ace-step-1.0").copied().unwrap_or(false),
            active: active_model == "ace-step-1.0",
            size_bytes: dir_size_bytes(&step10_dir),
            scene_group: "vocals".to_string(),
            advanced: true,
            protected: false,
            delete_reason: None,
            sub_items: Vec::new(),
        },
    ]
}

fn inspect_addons(models_dir: &Path) -> Vec<HubAddonItem> {
    let ss_dir = models_dir.join("sheetsage2");
    let ss_installed = ss_dir.join("ready").is_file()
        || (is_non_empty(&ss_dir.join("SheetSage2").join("model.safetensors"))
            && is_non_empty(&ss_dir.join("MERT-v2-FullSong").join("model.safetensors")));

    let ae_dir = models_dir.join("audio-encoder");
    let ae_installed = is_non_empty(&ae_dir.join("hissyfilter").join("hissyfilter.safetensors"))
        && is_non_empty(&ae_dir.join("ms2").join("ms2_latent_encoder.safetensors"));

    vec![
        HubAddonItem {
            id: "sheetsage2".to_string(),
            label: "SheetSage2 + MERT 扒谱扩展".to_string(),
            desc: "用于上传歌曲自动扒谱提取旋律与和弦，支持 Flash / YuE2 翻唱。".to_string(),
            installed: ss_installed,
            size_bytes: if ss_installed { dir_size_bytes(&ss_dir) } else { 0 },
            approx_download_bytes: 2_760_000_000,
            license: "Non-Commercial（仅限非商用）".to_string(),
            non_commercial: true,
            dependency: None,
        },
        HubAddonItem {
            id: "audio-encoder".to_string(),
            label: "Flash Audio Encoder 与 Hissyfilter".to_string(),
            desc: "解锁上传音频编码重绘与去嘶声滤镜，安装时会自动补齐 Flash BF16 语言模型。".to_string(),
            installed: ae_installed,
            size_bytes: if ae_installed { dir_size_bytes(&ae_dir) } else { 0 },
            approx_download_bytes: 4_380_000_000,
            license: "Research / Personal（研究、学习与个人使用）".to_string(),
            non_commercial: true,
            dependency: Some("依赖 Flash BF16 语言模型".to_string()),
        },
    ]
}

fn fetch_picture_catalog_cli(cfg: &StudioConfig) -> Option<serde_json::Value> {
    let data_dir = cfg.data_dir.as_ref()?;
    let engine_path = platform::paths::engine_path_in(data_dir, platform::current_os());
    if !engine_path.is_file() {
        return None;
    }
    let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
    let mut cmd = Command::new(engine_path);
    cmd.args(["picture", "--list", "--json"]);
    supervisor::apply_portable_env(&mut cmd, data_dir, &out_dir, cfg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let list_out = cmd.output().ok()?;
    if !list_out.status.success() {
        return None;
    }
    let mut val = serde_json::from_slice::<serde_json::Value>(&list_out.stdout).ok()?;

    // Attach published sd.cpp engine versions when available.
    let mut eng_cmd = Command::new(platform::paths::engine_path_in(data_dir, platform::current_os()));
    eng_cmd.args(["picture", "--engines", "--json"]);
    supervisor::apply_portable_env(&mut eng_cmd, data_dir, &out_dir, cfg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        eng_cmd.creation_flags(0x0800_0000);
    }
    if let Ok(eng_out) = eng_cmd.output() {
        if eng_out.status.success() {
            if let Ok(eng_val) = serde_json::from_slice::<serde_json::Value>(&eng_out.stdout) {
                if let Some(obj) = val.as_object_mut() {
                    obj.insert("engines_info".to_string(), eng_val);
                }
            }
        }
    }
    Some(val)
}

struct CuratedLoraSpec {
    repo_id: &'static str,
    label: &'static str,
    category: &'static str,
    desc: &'static str,
    base_model: &'static str,
    trigger: Option<&'static str>,
    license: Option<&'static str>,
    non_commercial: bool,
}

// Keep base_model aligned with allowed_launch_keys() (currently flash & ace-step-1.5).
const CURATED_LORAS: &[CuratedLoraSpec] = &[
    CuratedLoraSpec {
        repo_id: "HoppouAI/ACE-Music-v1-Flash-LM-HoppouAI-LoRA",
        label: "HoppouAI Flash LM",
        category: "编曲 · 人声",
        desc: "语言模型风格微调，强化编曲、旋律与人声演绎。",
        base_model: "flash",
        trigger: Some("hoppouai"),
        license: None,
        non_commercial: false,
    },
    CuratedLoraSpec {
        repo_id: "ACE-Music/ACE-Step-v1.5-chinese-new-year-LoRA",
        label: "春节民乐风格（官方）",
        category: "民乐 · 节日",
        desc: "官方出品，侧重中国民乐与节日喜庆氛围。",
        base_model: "ace-step-1.5",
        trigger: None,
        license: None,
        non_commercial: false,
    },
    CuratedLoraSpec {
        repo_id: "worstplayer/acestep15_drumnbass_lora",
        label: "Drum & Bass",
        category: "电子 · DnB",
        desc: "社区制作，侧重鼓打贝斯（DnB）电子节奏与低音。",
        base_model: "ace-step-1.5",
        trigger: None,
        license: None,
        non_commercial: false,
    },
    CuratedLoraSpec {
        repo_id: "tarn59/super_eurobeats_ACE_STEP-1.5-lora",
        label: "Super Eurobeat",
        category: "舞曲 · Eurobeat",
        desc: "社区制作，侧重高能 Eurobeat 舞曲与合成器旋律。",
        base_model: "ace-step-1.5",
        trigger: None,
        license: None,
        non_commercial: false,
    },
    CuratedLoraSpec {
        repo_id: "DisturbingTheField/ACE-Step-v1.5-ambient_dream1-LoRA",
        label: "Ambient Dream",
        category: "氛围 · 音景",
        desc: "社区制作，侧重梦幻氛围铺陈与环境音景。",
        base_model: "ace-step-1.5",
        trigger: None,
        license: None,
        non_commercial: false,
    },
];

const LORA_HUB_SOURCE_URL: &str = "https://huggingface.co/models?other=ACE-Step/Ace-Step1.5";
const MAX_LORA_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn hf_api_bases(cfg: &StudioConfig) -> Vec<&'static str> {
    if cfg.hf_mirror {
        vec!["https://hf-mirror.com", "https://huggingface.co"]
    } else if cfg.model_source == "huggingface"
        || cfg.http_proxy.as_deref().map(str::trim).is_some_and(|s| !s.is_empty())
    {
        vec!["https://huggingface.co", "https://hf-mirror.com"]
    } else {
        vec!["https://hf-mirror.com", "https://huggingface.co"]
    }
}

fn is_valid_hf_repo_id(repo_id: &str) -> bool {
    let mut parts = repo_id.split('/');
    let (Some(owner), Some(name), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let ok_seg = |s: &str| {
        !s.is_empty()
            && !s.contains("..")
            && s.len() <= 120
            && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    ok_seg(owner) && ok_seg(name)
}

fn lora_repo_slug(repo_id: &str) -> String {
    repo_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') { c } else { '_' })
        .collect()
}

fn safe_lora_dest_name(repo_id: &str, rfilename: &str) -> Result<String, String> {
    let base = Path::new(rfilename)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "无效的 LoRA 文件名".to_string())?;
    let clean: String = base
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') { c } else { '_' })
        .collect();
    if clean.is_empty() || !clean.to_ascii_lowercase().ends_with(".safetensors") {
        return Err("仅支持下载 .safetensors 格式的 LoRA 权重".to_string());
    }
    let slug = lora_repo_slug(repo_id);
    if clean.to_ascii_lowercase().starts_with(&slug.to_ascii_lowercase()) {
        Ok(clean)
    } else {
        Ok(format!("{slug}__{clean}"))
    }
}

fn is_lora_repo_installed(models_dir: Option<&Path>, repo_id: &str, filename: Option<&str>) -> bool {
    let Some(md) = models_dir else { return false };
    let loras_dir = md.join("loras");
    if !loras_dir.is_dir() {
        return false;
    }
    if let Some(f) = filename {
        if let Ok(dest_name) = safe_lora_dest_name(repo_id, f) {
            if loras_dir.join(&dest_name).is_file() {
                return true;
            }
        }
        if let Some(base) = Path::new(f).file_name() {
            if loras_dir.join(base).is_file() {
                return true;
            }
        }
    }
    let slug_prefix = format!("{}__", lora_repo_slug(repo_id)).to_ascii_lowercase();
    fs::read_dir(&loras_dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .any(|e| {
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            name.ends_with(".safetensors") && name.starts_with(&slug_prefix)
        })
}

fn infer_lora_category(repo_id: &str, tags: &[&str]) -> String {
    let hay = format!("{} {}", repo_id, tags.join(" ")).to_ascii_lowercase();
    for (keys, label) in [
        (&["dnb", "drumnbass", "drum-and-bass", "drum_and_bass"][..], "电子 · DnB"),
        (&["eurobeat", "dance", "edm", "house", "techno", "trance"][..], "舞曲 · 电子"),
        (&["ambient", "dream", "lofi", "lo-fi", "chill"][..], "氛围 · 音景"),
        (&["rap", "hiphop", "hip-hop", "trap"][..], "说唱 · Hip-Hop"),
        (&["metal", "rock", "punk", "guitar"][..], "摇滚 · 金属"),
        (&["jazz", "blues", "soul", "funk"][..], "爵士 · 灵魂"),
        (&["folk", "chinese", "new-year", "cny", "guzheng", "erhu"][..], "民乐 · 民族"),
        (&["vocal", "voice", "singer", "choir"][..], "人声 · 演唱"),
        (&["orchestra", "piano", "classical", "symphon"][..], "古典 · 器乐"),
        (&["pop", "citypop", "jpop", "kpop", "cpop"][..], "流行"),
    ] {
        if keys.iter().any(|k| hay.contains(k)) {
            return label.to_string();
        }
    }
    "风格微调".to_string()
}

fn parse_hf_lora_list(val: &serde_json::Value, models_dir: Option<&Path>) -> Vec<LoraCatalogItem> {
    let Some(arr) = val.as_array() else { return Vec::new() };
    let curated_ids: std::collections::HashSet<String> = CURATED_LORAS
        .iter()
        .map(|c| c.repo_id.to_ascii_lowercase())
        .collect();
    let mut out = Vec::new();
    for entry in arr {
        let Some(repo_id) = entry.get("id").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if !is_valid_hf_repo_id(repo_id) || curated_ids.contains(&repo_id.to_ascii_lowercase()) {
            continue;
        }
        let tags: Vec<&str> = entry
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|t| t.as_str()).collect())
            .unwrap_or_default();
        let license = tags
            .iter()
            .find_map(|t| t.strip_prefix("license:"))
            .map(str::to_string);
        let non_commercial = license
            .as_deref()
            .is_some_and(|l| l.to_ascii_lowercase().contains("-nc"));
        let label = repo_id.split('/').nth(1).unwrap_or(repo_id).to_string();
        let category = infer_lora_category(repo_id, &tags);
        out.push(LoraCatalogItem {
            repo_id: repo_id.to_string(),
            label,
            category: Some(category),
            desc: String::new(),
            base_model: "ace-step-1.5".to_string(),
            trigger: None,
            license,
            non_commercial,
            curated: false,
            installed: is_lora_repo_installed(models_dir, repo_id, None),
            filename: None,
            size_bytes: None,
            sha256: None,
            downloads: entry.get("downloads").and_then(|v| v.as_u64()),
            likes: entry.get("likes").and_then(|v| v.as_u64()),
            url: format!("https://huggingface.co/{repo_id}"),
        });
    }
    out
}

fn curated_lora_items(models_dir: Option<&Path>) -> Vec<LoraCatalogItem> {
    CURATED_LORAS
        .iter()
        .map(|spec| LoraCatalogItem {
            repo_id: spec.repo_id.to_string(),
            label: spec.label.to_string(),
            category: Some(spec.category.to_string()),
            desc: spec.desc.to_string(),
            base_model: spec.base_model.to_string(),
            trigger: spec.trigger.map(str::to_string),
            license: spec.license.map(str::to_string),
            non_commercial: spec.non_commercial,
            curated: true,
            installed: is_lora_repo_installed(models_dir, spec.repo_id, None),
            filename: None,
            size_bytes: None,
            sha256: None,
            downloads: None,
            likes: None,
            url: format!("https://huggingface.co/{}", spec.repo_id),
        })
        .collect()
}

fn fetch_hf_lora_dynamic(cfg: &StudioConfig, models_dir: Option<&Path>) -> Result<Vec<LoraCatalogItem>, String> {
    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 12)?;
    let mut last_err = String::new();
    for base in hf_api_bases(cfg) {
        let url = format!("{base}/api/models?other=ACE-Step/Ace-Step1.5&sort=downloads&direction=-1&limit=24");
        match client.get(&url).timeout(Duration::from_secs(12)).send() {
            Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>() {
                Ok(val) => return Ok(parse_hf_lora_list(&val, models_dir)),
                Err(e) => last_err = format!("解析响应失败：{e}"),
            },
            Ok(resp) => last_err = format!("HTTP {}", resp.status()),
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(if last_err.is_empty() { "无法连接 Hugging Face API".to_string() } else { last_err })
}

fn validate_safetensors_file(path: &Path) -> Result<(), String> {
    use std::io::Read;
    let mut f = fs::File::open(path).map_err(|e| format!("无法读取权重文件：{e}"))?;
    let mut len_buf = [0u8; 8];
    f.read_exact(&mut len_buf).map_err(|_| "safetensors 文件头不完整".to_string())?;
    let hdr_len = u64::from_le_bytes(len_buf);
    if hdr_len == 0 || hdr_len > 10 * 1024 * 1024 {
        return Err("无效的 safetensors 头长度".to_string());
    }
    let mut hdr_buf = vec![0u8; hdr_len as usize];
    f.read_exact(&mut hdr_buf).map_err(|_| "safetensors 头内容被截断".to_string())?;
    let val: serde_json::Value = serde_json::from_slice(&hdr_buf).map_err(|_| "safetensors 头不是有效 JSON".to_string())?;
    if !val.is_object() {
        return Err("safetensors 头格式无效".to_string());
    }
    Ok(())
}

fn resolve_lora_download_target(
    cfg: &StudioConfig,
    repo_id: &str,
    requested_filename: Option<&str>,
    requested_sha256: Option<&str>,
) -> Result<(String, String, Option<String>), String> {
    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 15)?;
    let mut last_err = String::new();
    for base in hf_api_bases(cfg) {
        let api_url = format!("{base}/api/models/{repo_id}?blobs=true");
        let resp = match client.get(&api_url).timeout(Duration::from_secs(15)).send() {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_err = format!("仓库查询返回 HTTP {}", r.status());
                continue;
            }
            Err(e) => {
                last_err = format!("查询仓库失败：{e}");
                continue;
            }
        };
        let info = match resp.json::<serde_json::Value>() {
            Ok(v) => v,
            Err(e) => {
                last_err = format!("解析仓库信息失败：{e}");
                continue;
            }
        };
        let siblings = info
            .get("siblings")
            .and_then(|v| v.as_array())
            .ok_or_else(|| "仓库未返回文件列表".to_string())?;
        let mut candidates: Vec<(String, u64, Option<String>)> = Vec::new();
        for s in siblings {
            let Some(rf) = s.get("rfilename").and_then(|v| v.as_str()) else { continue };
            if !rf.to_ascii_lowercase().ends_with(".safetensors") {
                continue;
            }
            let size = s.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let sha = s
                .get("lfs")
                .and_then(|l| l.get("sha256"))
                .and_then(|v| v.as_str())
                .map(str::to_string);
            candidates.push((rf.to_string(), size, sha));
        }
        if candidates.is_empty() {
            return Err(format!("仓库 {repo_id} 中未找到 .safetensors 文件"));
        }
        let chosen = if let Some(req_f) = requested_filename.map(str::trim).filter(|s| !s.is_empty()) {
            candidates
                .into_iter()
                .find(|(rf, _, _)| rf == req_f)
                .ok_or_else(|| format!("仓库 {repo_id} 中未找到指定文件 {req_f}"))?
        } else {
            candidates.sort_by_key(|(_, sz, _)| std::cmp::Reverse(*sz));
            candidates.remove(0)
        };
        let (rfilename, size, lfs_sha) = chosen;
        if size > MAX_LORA_BYTES {
            return Err("LoRA 文件超过 2GB 上限".to_string());
        }
        let sha = lfs_sha.or_else(|| requested_sha256.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string));
        return Ok((base.to_string(), rfilename, sha));
    }
    Err(if last_err.is_empty() { format!("无法读取仓库 {repo_id}") } else { last_err })
}

fn download_lora(
    cfg: &StudioConfig,
    req: &HubInstallRequest,
    cancel: &AtomicBool,
    job: &Arc<Mutex<HubJobState>>,
) -> Result<(), String> {
    use reqwest::header::RANGE;
    use std::io::{Read, Write};

    let repo_id = req
        .repo_id
        .as_deref()
        .unwrap_or(&req.id)
        .trim();
    if !is_valid_hf_repo_id(repo_id) {
        return Err(format!("无效的 Hugging Face 仓库 ID：{repo_id}"));
    }
    let models_dir = cfg.resolved_models_dir().ok_or_else(|| "尚未配置模型目录".to_string())?;
    let loras_dir = models_dir.join("loras");
    fs::create_dir_all(&loras_dir).map_err(|e| format!("创建 loras 目录失败：{e}"))?;

    set_hub_progress(job, Some(0.0), &format!("正在解析 {repo_id} 权重信息…"));
    let (preferred_base, rfilename, expected_sha256) =
        resolve_lora_download_target(cfg, repo_id, req.filename.as_deref(), req.sha256.as_deref())?;
    let dest_name = safe_lora_dest_name(repo_id, &rfilename)?;
    let dest = loras_dir.join(&dest_name);
    let part = loras_dir.join(format!(".{dest_name}.part"));

    // Skip download when target already exists and satisfies hash (or safetensors header if no hash).
    if dest.is_file() {
        let valid = match expected_sha256.as_deref() {
            Some(h) => installer::sha256_file_hex(&dest).is_ok_and(|a| a.eq_ignore_ascii_case(h)),
            None => validate_safetensors_file(&dest).is_ok(),
        };
        if valid {
            set_hub_progress(job, Some(100.0), &format!("{dest_name} 已存在且校验通过"));
            return Ok(());
        }
    }

    let mut urls = vec![format!("{preferred_base}/{repo_id}/resolve/main/{rfilename}")];
    for base in hf_api_bases(cfg) {
        if base != preferred_base {
            urls.push(format!("{base}/{repo_id}/resolve/main/{rfilename}"));
        }
    }
    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 60)?;
    let mut last_err = String::new();
    for url in urls {
        if cancel.load(Ordering::Relaxed) {
            return Err("下载已取消".to_string());
        }
        let mut existing = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        let mut http_req = client.get(&url).timeout(Duration::from_secs(1800));
        if existing > 0 {
            http_req = http_req.header(RANGE, format!("bytes={existing}-"));
        }
        let mut resp = match http_req.send() {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("下载请求失败：{e}");
                continue;
            }
        };
        if resp.status().as_u16() == 416 {
            let _ = fs::remove_file(&part);
            existing = 0;
            resp = match client.get(&url).timeout(Duration::from_secs(1800)).send() {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("重新下载失败：{e}");
                    continue;
                }
            };
        }
        if !resp.status().is_success() && resp.status().as_u16() != 206 {
            last_err = format!("下载返回 HTTP {}", resp.status());
            continue;
        }
        let is_partial = resp.status().as_u16() == 206 && existing > 0;
        let offset = if is_partial { existing } else { 0 };
        let total = resp.content_length().map(|l| if is_partial { offset + l } else { l });
        if total.is_some_and(|t| t > MAX_LORA_BYTES) {
            let _ = fs::remove_file(&part);
            return Err("LoRA 文件超过 2GB 上限".to_string());
        }
        let mut out = if is_partial {
            fs::OpenOptions::new().create(true).append(true).open(&part)
        } else {
            fs::File::create(&part)
        }
        .map_err(|e| format!("创建临时文件失败：{e}"))?;

        let mut buf = [0u8; 65536];
        let mut session_bytes: u64 = 0;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut stream_err = None;
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("下载已取消".to_string());
            }
            match resp.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if offset + session_bytes + n as u64 > MAX_LORA_BYTES {
                        drop(out);
                        let _ = fs::remove_file(&part);
                        return Err("LoRA 文件超过 2GB 上限".to_string());
                    }
                    if let Err(e) = out.write_all(&buf[..n]) {
                        return Err(format!("写入文件失败：{e}"));
                    }
                    session_bytes += n as u64;
                    if last_emit.elapsed() >= Duration::from_millis(250) {
                        last_emit = Instant::now();
                        let done = offset + session_bytes;
                        let pct = total.map(|t| (done as f64 * 100.0 / t.max(1) as f64).min(100.0));
                        set_hub_progress(
                            job,
                            pct,
                            &format!(
                                "正在下载 {dest_name}… {:.1} MB{}",
                                done as f64 / (1024.0 * 1024.0),
                                total.map(|t| format!(" / {:.1} MB", t as f64 / (1024.0 * 1024.0))).unwrap_or_default()
                            ),
                        );
                    }
                }
                Err(e) => {
                    stream_err = Some(format!("读取下载流失败：{e}"));
                    break;
                }
            }
        }
        if let Some(err) = stream_err {
            last_err = err;
            continue;
        }
        out.sync_all().map_err(|e| format!("落盘失败：{e}"))?;
        drop(out);

        set_hub_progress(job, Some(100.0), &format!("正在校验 {dest_name}…"));
        if let Some(expected) = expected_sha256.as_deref() {
            let actual = installer::sha256_file_hex(&part)?;
            if !actual.eq_ignore_ascii_case(expected) {
                let _ = fs::remove_file(&part);
                return Err(format!("SHA-256 校验失败（期望 {}，实际 {}）", &expected[..expected.len().min(12)], &actual[..actual.len().min(12)]));
            }
        }
        let insp = match adapters::inspect_safetensors_header(&part) {
            Ok(i) => i,
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(e);
            }
        };
        if dest.exists() {
            let _ = fs::remove_file(&dest);
        }
        fs::rename(&part, &dest).map_err(|e| format!("发布权重文件失败：{e}"))?;
        let file_bytes = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
        let meta = adapters::AdapterMeta {
            id: repo_id.to_string(),
            name: req.id.clone(),
            filename: dest_name.clone(),
            family: insp.family,
            format: insp.format,
            input_width: insp.input_width,
            rank: insp.rank,
            slots: insp.slots,
            trigger: None,
            repo_id: Some(repo_id.to_string()),
            sha256: expected_sha256.clone(),
            bytes: file_bytes,
            installed_at: adapters::now_unix_secs(),
            compatible_models: insp.compatible_models,
            legacy: false,
        };
        let _ = adapters::write_adapter_meta_atomic(&dest, &meta);
        return Ok(());
    }
    Err(if last_err.is_empty() { format!("下载 {repo_id} 失败") } else { last_err })
}

#[derive(Default)]
pub struct ModelHubManager {
    job: Arc<Mutex<HubJobState>>,
    queue: Arc<Mutex<Vec<HubInstallRequest>>>,
    cancel: Arc<AtomicBool>,
    picture_cache: Arc<Mutex<Option<(Instant, serde_json::Value)>>>,
    lora_cache: Arc<Mutex<Option<(Instant, LoraCatalogResponse)>>>,
}

impl ModelHubManager {
    pub fn is_busy(&self) -> bool {
        self.job.lock().unwrap().active
    }

    pub fn lora_catalog(&self, cfg: &StudioConfig, refresh: bool) -> LoraCatalogResponse {
        use std::time::{SystemTime, UNIX_EPOCH};
        let models_dir = cfg.resolved_models_dir();
        if !refresh {
            if let Some((ts, cached)) = self.lora_cache.lock().unwrap().as_ref() {
                if ts.elapsed() < Duration::from_secs(300) {
                    // Reconcile installed flags against current local loras dir.
                    let mut resp = cached.clone();
                    for item in resp.curated.iter_mut().chain(resp.dynamic.iter_mut()) {
                        item.installed = is_lora_repo_installed(
                            models_dir.as_deref(),
                            &item.repo_id,
                            item.filename.as_deref(),
                        );
                    }
                    return resp;
                }
            }
        }
        let curated = curated_lora_items(models_dir.as_deref());
        let (dynamic, dynamic_error) = match fetch_hf_lora_dynamic(cfg, models_dir.as_deref()) {
            Ok(list) => (list, None),
            Err(err) => (Vec::new(), Some(err)),
        };
        let fetched_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let resp = LoraCatalogResponse {
            curated,
            dynamic,
            dynamic_error,
            fetched_at,
            source_url: LORA_HUB_SOURCE_URL.to_string(),
        };
        *self.lora_cache.lock().unwrap() = Some((Instant::now(), resp.clone()));
        resp
    }

    pub fn picture_catalog(&self, cfg: &StudioConfig, refresh: bool) -> Option<serde_json::Value> {
        if !refresh {
            if let Some((ts, val)) = self.picture_cache.lock().unwrap().as_ref() {
                if ts.elapsed() < Duration::from_secs(60) {
                    return Some(val.clone());
                }
            }
        }
        let fetched = fetch_picture_catalog_cli(cfg);
        if let Some(ref v) = fetched {
            *self.picture_cache.lock().unwrap() = Some((Instant::now(), v.clone()));
        }
        fetched
    }

    pub fn snapshot(
        &self,
        cfg: &StudioConfig,
        audiocpp_mgr: &AudioCppManager,
        active_model: &str,
        include_picture: bool,
        refresh_picture: bool,
    ) -> ModelHubSnapshot {
        let data_dir = cfg.data_dir.clone();
        let models_dir = cfg.resolved_models_dir();
        let (total_used_bytes, available_bytes, mut generation, addons, python_tools) =
            match (data_dir.as_deref(), models_dir.as_deref()) {
                (Some(dd), Some(md)) => (
                    dir_size_bytes(md),
                    available_disk_bytes(md),
                    inspect_generation_models(dd, md, active_model),
                    inspect_addons(md),
                    inspect_python_tools(md),
                ),
                _ => (0, None, Vec::new(), Vec::new(), Vec::new()),
            };

        if let Some(md) = models_dir.as_deref() {
            let refs = model_roles::build_role_refs(md, &generation);
            for m in &mut generation {
                if let Err(reason) = model_roles::check_delete_guard("generation", &m.id, active_model, cfg, md, &refs) {
                    m.protected = true;
                    m.delete_reason = Some(reason);
                }
                for s in &mut m.sub_items {
                    let (kind, asset_id) = if s.group == "precision" {
                        ("precision", format!("precision:{}", s.id))
                    } else if s.group == "drafter" {
                        ("drafter", "drafter:drafter".to_string())
                    } else {
                        ("step15_part", format!("step15_part:{}", s.id))
                    };
                    s.shared_by = model_roles::shared_by_for(&asset_id, &refs);
                    if let Err(reason) = model_roles::check_delete_guard(kind, &s.id, active_model, cfg, md, &refs) {
                        s.protected = true;
                        s.delete_reason = Some(reason);
                    }
                }
            }
        }

        let storage = HubStorageInfo {
            models_dir: models_dir.as_ref().map(|p| p.display().to_string()),
            total_used_bytes,
            available_bytes,
            model_source: cfg.model_source.clone(),
            lora_dir: models_dir.as_ref().map(|p| p.join("loras").display().to_string()),
            torch_cache_dir: models_dir.as_ref().map(|p| p.join("torch-cache").display().to_string()),
        };

        let picture = if include_picture {
            self.picture_catalog(cfg, refresh_picture)
        } else {
            self.picture_cache.lock().unwrap().as_ref().map(|(_, v)| v.clone())
        };

        ModelHubSnapshot {
            storage,
            active_model: active_model.to_string(),
            generation,
            addons,
            audiocpp: audiocpp_mgr.status(cfg),
            python_tools,
            picture,
            job: self.job.lock().unwrap().clone(),
            queue_len: self.queue.lock().unwrap().len(),
        }
    }

    pub fn cancel_current(&self, audiocpp_mgr: &AudioCppManager) {
        self.cancel.store(true, Ordering::Relaxed);
        self.queue.lock().unwrap().clear();
        audiocpp_mgr.cancel_current();
    }

    pub fn enqueue_install(
        &self,
        app: AppHandle,
        cfg: StudioConfig,
        req: HubInstallRequest,
        audiocpp_mgr: &AudioCppManager,
    ) -> Result<(), String> {
        // Delegate audio.cpp directly to AudioCppManager (preserves existing studio-tracks progress & SHA-256).
        if req.kind == "audiocpp" {
            let model_id = if req.id == "server" { None } else { Some(req.id) };
            return audiocpp_mgr.start_install(cfg, model_id);
        }

        let start_worker = {
            let mut job = self.job.lock().unwrap();
            if job.active {
                self.queue.lock().unwrap().push(req);
                return Ok(());
            }
            self.cancel.store(false, Ordering::Relaxed);
            *job = HubJobState {
                active: true,
                target_kind: Some(req.kind.clone()),
                target_id: Some(req.id.clone()),
                stage: Some("preparing".to_string()),
                percent: Some(0.0),
                message: Some(format!("准备安装 {}…", req.id)),
                error: None,
            };
            true
        };
        let _ = start_worker;

        let job = self.job.clone();
        let queue = self.queue.clone();
        let cancel = self.cancel.clone();
        let picture_cache = self.picture_cache.clone();
        std::thread::spawn(move || {
            let mut current = Some(req);
            while let Some(item) = current {
                {
                    let mut st = job.lock().unwrap();
                    st.active = true;
                    st.target_kind = Some(item.kind.clone());
                    st.target_id = Some(item.id.clone());
                    st.stage = Some("running".to_string());
                    st.percent = Some(0.0);
                    st.message = Some(format!("正在安装 {}…", item.id));
                    st.error = None;
                }
                let res = run_hub_install_item(&app, &cfg, &item, &cancel, &job);
                if matches!(item.kind.as_str(), "picture" | "picture_engine") {
                    *picture_cache.lock().unwrap() = None;
                }
                if cancel.load(Ordering::Relaxed) {
                    queue.lock().unwrap().clear();
                    let mut st = job.lock().unwrap();
                    st.active = false;
                    st.stage = Some("cancelled".to_string());
                    st.percent = None;
                    st.message = None;
                    st.error = None;
                    return;
                }
                if let Err(err) = res {
                    queue.lock().unwrap().clear();
                    let mut st = job.lock().unwrap();
                    st.active = false;
                    st.stage = Some("error".to_string());
                    st.error = Some(err.clone());
                    st.message = Some(err);
                    return;
                }
                current = {
                    let mut q = queue.lock().unwrap();
                    if q.is_empty() { None } else { Some(q.remove(0)) }
                };
            }
            let mut st = job.lock().unwrap();
            st.active = false;
            st.stage = Some("done".to_string());
            st.percent = Some(100.0);
            st.message = Some("安装完成".to_string());
            st.error = None;
        });
        Ok(())
    }

    pub fn invalidate_picture_cache(&self) {
        *self.picture_cache.lock().unwrap() = None;
    }

    pub fn delete_item(
        &self,
        cfg: &StudioConfig,
        active_model: &str,
        req: &HubDeleteRequest,
    ) -> Result<u64, String> {
        if self.job.lock().unwrap().active {
            return Err("当前有下载任务正在进行，请等待完成或取消后再删除".to_string());
        }
        let models_dir = cfg.resolved_models_dir().ok_or_else(|| "尚未配置模型目录".to_string())?;
        let gen_for_refs = cfg
            .data_dir
            .as_deref()
            .map(|dd| inspect_generation_models(dd, &models_dir, active_model))
            .unwrap_or_default();
        let role_refs = model_roles::build_role_refs(&models_dir, &gen_for_refs);
        if matches!(req.kind.as_str(), "precision" | "generation" | "step15_part") {
            model_roles::check_delete_guard(&req.kind, &req.id, active_model, cfg, &models_dir, &role_refs)?;
        }
        match req.kind.as_str() {
            "audiocpp" => audiocpp::AudioCppManager::delete_model(cfg, &req.id),
            "python_tool" => {
                let fname = match req.id.as_str() {
                    "mms-fa" => "model.pt",
                    "hdemucs" => "hdemucs_high_trained.pt",
                    other => return Err(format!("未知的 Python 工具模型：{other}")),
                };
                let Some(target) = find_torch_checkpoint(&models_dir, fname) else {
                    return Ok(0);
                };
                let size = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
                fs::remove_file(&target).map_err(|e| format!("删除文件失败：{e}"))?;
                Ok(size)
            }
            "addon" => {
                let dir = match req.id.as_str() {
                    "sheetsage2" => models_dir.join("sheetsage2"),
                    "audio-encoder" => models_dir.join("audio-encoder"),
                    other => return Err(format!("未知的扩展：{other}")),
                };
                if !dir.is_dir() {
                    return Ok(0);
                }
                let size = dir_size_bytes(&dir);
                fs::remove_dir_all(&dir).map_err(|e| format!("删除扩展目录失败：{e}"))?;
                Ok(size)
            }
            "precision" => {
                let dir_name = match req.id.as_str() {
                    "bf16" => "lm",
                    "mxfp8" => "lm-mxfp8",
                    "fp8" => "lm-fp8",
                    "int8" => "lm-int8",
                    "int4" => "lm-int4",
                    other => return Err(format!("未知的精度：{other}")),
                };
                if active_model == "flash" {
                    if cfg.lm_precision.as_deref() == Some(req.id.as_str()) {
                        return Err("不能删除当前正在启用的语言模型精度，请先切换到其他精度".to_string());
                    }
                    let installed_count = supervisor::inspect_lm_precisions(&models_dir)
                        .into_iter()
                        .filter(|p| p.installed)
                        .count();
                    if installed_count <= 1 {
                        return Err("不能删除 Flash 唯一已安装的语言模型精度".to_string());
                    }
                }
                let dir = models_dir.join(dir_name);
                if !dir.is_dir() {
                    return Ok(0);
                }
                let size = dir_size_bytes(&dir);
                fs::remove_dir_all(&dir).map_err(|e| format!("删除精度目录失败：{e}"))?;
                Ok(size)
            }
            "drafter" => {
                let dir = models_dir.join("drafter");
                if !dir.is_dir() {
                    return Ok(0);
                }
                let size = dir_size_bytes(&dir);
                fs::remove_dir_all(&dir).map_err(|e| format!("删除 Drafter 目录失败：{e}"))?;
                Ok(size)
            }
            "generation" => {
                if req.id == active_model {
                    return Err("不能删除当前正在使用的生成模型，请先切换到其他模型".to_string());
                }
                let dir = match req.id.as_str() {
                    "yue2" => models_dir.join("yue2"),
                    "ace-step-1.5" => models_dir.join("step15"),
                    "ace-step-1.0" => models_dir.join("step10"),
                    "flash" => return Err("ACE Music V1 Flash 为默认底座模型，请按需清理其不用的量化精度目录".to_string()),
                    other => return Err(format!("未知的生成模型：{other}")),
                };
                if !dir.is_dir() {
                    return Ok(0);
                }
                let size = dir_size_bytes(&dir);
                fs::remove_dir_all(&dir).map_err(|e| format!("删除模型目录失败：{e}"))?;
                Ok(size)
            }
            "step15_part" => {
                if active_model == "ace-step-1.5" {
                    return Err("当前正在使用 ACE-Step 1.5，请先切换到其他模型后再删除其子组件".to_string());
                }
                let sub = match req.id.as_str() {
                    "lm-0.6B" => "acestep-5Hz-lm-0.6B",
                    "lm-4B" => "acestep-5Hz-lm-4B",
                    "vae-official" => "vae",
                    "vae-scragvae" => "scragvae",
                    "dit-sft" => "acestep-v15-sft",
                    "dit-turbo" => "acestep-v15-turbo",
                    "dit-xl-sft" => "acestep-v15-xl-sft-diffusers",
                    "dit-xl-turbo" => "acestep-v15-xl-turbo",
                    other => return Err(format!("未知的 Step 1.5 组件：{other}")),
                };
                let dir = models_dir.join("step15").join(sub);
                if !dir.is_dir() {
                    return Ok(0);
                }
                let size = dir_size_bytes(&dir);
                fs::remove_dir_all(&dir).map_err(|e| format!("删除组件目录失败：{e}"))?;
                Ok(size)
            }
            other => Err(format!("暂不支持删除类型：{other}")),
        }
    }
}

fn set_hub_progress(job: &Mutex<HubJobState>, pct: Option<f64>, msg: &str) {
    let mut st = job.lock().unwrap();
    if let Some(p) = pct {
        st.percent = Some(p);
    }
    st.message = Some(msg.to_string());
}

fn download_python_tool(
    cfg: &StudioConfig,
    id: &str,
    cancel: &AtomicBool,
    job: &Mutex<HubJobState>,
) -> Result<(), String> {
    use reqwest::header::RANGE;
    use std::io::{Read, Write};

    let (url, fname) = match id {
        "mms-fa" => (
            "https://dl.fbaipublicfiles.com/mms/torchaudio/ctc_alignment_mling_uroman/model.pt",
            "model.pt",
        ),
        "hdemucs" => (
            "https://download.pytorch.org/torchaudio/models/hdemucs_high_trained.pt",
            "hdemucs_high_trained.pt",
        ),
        other => return Err(format!("未知的 Python 工具模型：{other}")),
    };
    let models_dir = cfg.resolved_models_dir().ok_or_else(|| "尚未配置模型目录".to_string())?;
    let dest_dir = torch_checkpoints_dir(&models_dir);
    fs::create_dir_all(&dest_dir).map_err(|e| format!("创建 torch-cache 目录失败：{e}"))?;
    let dest = dest_dir.join(fname);
    let part = dest_dir.join(format!("{fname}.part"));

    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 60)?;
    let mut existing = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(url).timeout(Duration::from_secs(1800));
    if existing > 0 {
        req = req.header(RANGE, format!("bytes={existing}-"));
    }
    let mut resp = req.send().map_err(|e| format!("下载请求失败：{e}"))?;
    if resp.status().as_u16() == 416 {
        let _ = fs::remove_file(&part);
        existing = 0;
        resp = client
            .get(url)
            .timeout(Duration::from_secs(1800))
            .send()
            .map_err(|e| format!("重新下载失败：{e}"))?;
    }
    if !resp.status().is_success() && resp.status().as_u16() != 206 {
        return Err(format!("下载返回 HTTP {}", resp.status()));
    }
    let is_partial = resp.status().as_u16() == 206 && existing > 0;
    let offset = if is_partial { existing } else { 0 };
    let total = resp.content_length().map(|l| if is_partial { offset + l } else { l });
    let mut out = if is_partial {
        fs::OpenOptions::new().create(true).append(true).open(&part)
    } else {
        fs::File::create(&part)
    }
    .map_err(|e| format!("创建临时文件失败：{e}"))?;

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
        out.write_all(&buf[..n]).map_err(|e| format!("写入文件失败：{e}"))?;
        session_bytes += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(250) {
            last_emit = Instant::now();
            let done = offset + session_bytes;
            let pct = total.map(|t| (done as f64 * 100.0 / t.max(1) as f64).min(100.0));
            set_hub_progress(
                job,
                pct,
                &format!(
                    "正在下载 {id}… {:.1} MB{}",
                    done as f64 / (1024.0 * 1024.0),
                    total.map(|t| format!(" / {:.1} MB", t as f64 / (1024.0 * 1024.0))).unwrap_or_default()
                ),
            );
        }
    }
    out.sync_all().map_err(|e| format!("落盘失败：{e}"))?;
    drop(out);
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&part, &dest).map_err(|e| format!("发布权重文件失败：{e}"))?;
    Ok(())
}

fn run_picture_cli_install(
    cfg: &StudioConfig,
    args: &[String],
    cancel: &AtomicBool,
    job: &Arc<Mutex<HubJobState>>,
) -> Result<(), String> {
    let data_dir = cfg.data_dir.as_ref().ok_or_else(|| "尚未配置数据目录".to_string())?;
    let engine = platform::paths::engine_path_in(data_dir, platform::current_os());
    if !engine.is_file() {
        return Err("尚未安装推理引擎".to_string());
    }
    let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
    let mut cmd = Command::new(engine);
    cmd.args(args);
    supervisor::apply_portable_env(&mut cmd, data_dir, &out_dir, cfg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("启动 acemusic picture 失败：{e}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let err_tail = Arc::new(Mutex::new(String::new()));
    let err_tail_t = err_tail.clone();
    let job_err = job.clone();
    let t_err = std::thread::spawn(move || {
        use std::io::BufRead;
        if let Some(s) = stderr {
            for line in std::io::BufReader::new(s).lines().flatten() {
                let tr = line.trim();
                if !tr.is_empty() {
                    *err_tail_t.lock().unwrap() = tr.to_string();
                    set_hub_progress(&job_err, None, tr);
                }
            }
        }
    });
    let job_out = job.clone();
    let t_out = std::thread::spawn(move || {
        use std::io::BufRead;
        if let Some(s) = stdout {
            for line in std::io::BufReader::new(s).lines().flatten() {
                let tr = line.trim();
                if !tr.is_empty() {
                    set_hub_progress(&job_out, None, tr);
                }
            }
        }
    });
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = t_out.join();
            let _ = t_err.join();
            return Err("下载已取消".to_string());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let _ = t_out.join();
                let _ = t_err.join();
                if !status.success() {
                    let msg = err_tail.lock().unwrap().clone();
                    return Err(if msg.is_empty() {
                        format!("下载失败（退出码 {status}）")
                    } else {
                        msg
                    });
                }
                return Ok(());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(250)),
            Err(e) => {
                let _ = t_out.join();
                let _ = t_err.join();
                return Err(format!("等待任务失败：{e}"));
            }
        }
    }
}

fn run_hub_install_item(
    app: &AppHandle,
    cfg: &StudioConfig,
    req: &HubInstallRequest,
    cancel: &AtomicBool,
    job: &Arc<Mutex<HubJobState>>,
) -> Result<(), String> {
    match req.kind.as_str() {
        "python_tool" => download_python_tool(cfg, &req.id, cancel, job),
        "lora" => download_lora(cfg, req, cancel, job),
        "picture" => {
            let args = vec!["picture".to_string(), "--install".to_string(), req.id.clone()];
            run_picture_cli_install(cfg, &args, cancel, job)
        }
        "picture_engine" => {
            let args = vec!["picture".to_string(), "--engine".to_string(), req.id.clone()];
            run_picture_cli_install(cfg, &args, cancel, job)
        }
        "addon" => {
            let opts = SetupOptions {
                sheetsage2: req.id == "sheetsage2",
                audio_encoder: req.id == "audio-encoder",
                ..Default::default()
            };
            if !opts.sheetsage2 && !opts.audio_encoder {
                return Err(format!("未知的扩展：{}", req.id));
            }
            let job_cb = job.clone();
            installer::setup_with_options(app, cfg, &opts, Some(cancel), move |pct, msg| {
                set_hub_progress(&job_cb, pct, msg);
            })?;
            // Hot-register SheetSage2 if backend is already running.
            if req.id == "sheetsage2" {
                if let (Some(dd), Some(md)) = (cfg.data_dir.as_deref(), cfg.resolved_models_dir()) {
                    let ss_dir = md.join("sheetsage2");
                    if ss_dir.join("ready").is_file() {
                        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| dd.join("output"));
                        let ep = platform::paths::engine_path_in(dd, platform::current_os());
                        supervisor::register_sheetsage2_if_needed(&ep, dd, &ss_dir, &out_dir, cfg);
                    }
                }
            }
            Ok(())
        }
        "drafter" => {
            let opts = SetupOptions {
                model: Some("flash".to_string()),
                precision: req.precision.clone(),
                with_drafter: true,
                ..Default::default()
            };
            let job_cb = job.clone();
            installer::setup_with_options(app, cfg, &opts, Some(cancel), move |pct, msg| {
                set_hub_progress(&job_cb, pct, msg);
            })
        }
        "precision" => {
            let opts = SetupOptions {
                model: Some("flash".to_string()),
                precision: Some(req.id.clone()),
                ..Default::default()
            };
            let job_cb = job.clone();
            installer::setup_with_options(app, cfg, &opts, Some(cancel), move |pct, msg| {
                set_hub_progress(&job_cb, pct, msg);
            })
        }
        "generation" => {
            let opts = SetupOptions {
                model: Some(req.id.clone()),
                precision: req.precision.clone(),
                step_lm: req.step_lm.clone(),
                step_vae: req.step_vae.clone(),
                step_dit: req.step_dit.clone(),
                ..Default::default()
            };
            let job_cb = job.clone();
            installer::setup_with_options(app, cfg, &opts, Some(cancel), move |pct, msg| {
                set_hub_progress(&job_cb, pct, msg);
            })
        }
        other => Err(format!("不支持的安装类型：{other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolates_per_model_launch_flags_without_bleeding() {
        let mut cfg = StudioConfig::default();
        let mut doc = serde_json::json!({
            "launch": {
                "model": "flash",
                "mode": "manual",
                "precision": "int4",
                "lora": "C:/loras/flash_style.safetensors",
                "lora_scale": 0.8,
                "low_vram": true
            }
        });

        // Switch Flash -> YuE2: Flash lora/precision/low_vram must NOT leak into YuE2.
        transition_launch_settings(&mut cfg, &mut doc, "yue2", None);
        let yue2_launch = doc["launch"].as_object().unwrap();
        assert_eq!(yue2_launch.get("model").and_then(|v| v.as_str()), Some("yue2"));
        assert!(!yue2_launch.contains_key("lora"));
        assert!(!yue2_launch.contains_key("precision"));
        assert!(!yue2_launch.contains_key("low_vram"));

        // Switch YuE2 -> Flash: Flash's isolated settings come back cleanly.
        transition_launch_settings(&mut cfg, &mut doc, "flash", None);
        let flash_launch = doc["launch"].as_object().unwrap();
        assert_eq!(flash_launch.get("model").and_then(|v| v.as_str()), Some("flash"));
        assert_eq!(flash_launch.get("precision").and_then(|v| v.as_str()), Some("int4"));
        assert_eq!(
            flash_launch.get("lora").and_then(|v| v.as_str()),
            Some("C:/loras/flash_style.safetensors")
        );
    }

    #[test]
    fn step15_gets_clean_defaults_and_filters_foreign_keys() {
        let mut cfg = StudioConfig::default();
        let mut doc = serde_json::json!({
            "launch": {
                "model": "flash",
                "precision": "bf16",
                "split_vocab": true
            }
        });
        transition_launch_settings(&mut cfg, &mut doc, "ace-step-1.5", None);
        let s = doc["launch"].as_object().unwrap();
        assert_eq!(s.get("model").and_then(|v| v.as_str()), Some("ace-step-1.5"));
        assert_eq!(s.get("step_lm").and_then(|v| v.as_str()), Some("4B"));
        assert_eq!(s.get("step_vae").and_then(|v| v.as_str()), Some("official"));
        assert_eq!(s.get("step_dit").and_then(|v| v.as_str()), Some("xl-sft"));
        assert!(!s.contains_key("precision"));
        assert!(!s.contains_key("split_vocab"));
    }

    #[test]
    fn lora_repo_validation_and_dest_name() {
        assert!(is_valid_hf_repo_id("HoppouAI/ACE-Music-v1-Flash-LM-HoppouAI-LoRA"));
        assert!(!is_valid_hf_repo_id("../evil/repo"));
        assert!(!is_valid_hf_repo_id("only-one-part"));
        assert!(!is_valid_hf_repo_id("a/b/c"));
        let dest = safe_lora_dest_name("owner/my-lora", "sub/adapter_model.safetensors").unwrap();
        assert_eq!(dest, "owner_my-lora__adapter_model.safetensors");
        assert!(safe_lora_dest_name("owner/my-lora", "bad.bin").is_err());
    }

    #[test]
    fn lora_dynamic_list_deduplicates_curated_and_flags_nc() {
        let payload = serde_json::json!([
            { "id": "ACE-Music/ACE-Step-v1.5-chinese-new-year-LoRA", "downloads": 999, "tags": [] },
            { "id": "someone/cool-jazz-lora", "downloads": 42, "likes": 7, "tags": ["license:cc-by-nc-4.0"] },
            { "id": "bad/repo/id", "downloads": 100, "tags": [] }
        ]);
        let list = parse_hf_lora_list(&payload, None);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].repo_id, "someone/cool-jazz-lora");
        assert!(list[0].non_commercial);
        assert_eq!(list[0].downloads, Some(42));
        assert_eq!(list[0].likes, Some(7));
    }

    #[test]
    fn safetensors_header_check_accepts_json_object_and_rejects_junk() {
        let dir = std::env::temp_dir();
        let ok_path = dir.join("ace_music_test_ok.safetensors");
        let bad_path = dir.join("ace_music_test_bad.safetensors");
        let hdr = br#"{"__metadata__":{"format":"pt"}}"#;
        let mut bytes = (hdr.len() as u64).to_le_bytes().to_vec();
        bytes.extend_from_slice(hdr);
        fs::write(&ok_path, bytes).unwrap();
        fs::write(&bad_path, b"not a safetensors file").unwrap();
        assert!(validate_safetensors_file(&ok_path).is_ok());
        assert!(validate_safetensors_file(&bad_path).is_err());
        let _ = fs::remove_file(&ok_path);
        let _ = fs::remove_file(&bad_path);
    }

    #[test]
    fn adopt_checks_sha256_and_reports_exact_refusal_reasons() {
        let base = std::env::temp_dir().join(format!("ace_music_adopt_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let src = base.join("src");
        let models = base.join("models");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&models).unwrap();

        let cfg = StudioConfig {
            data_dir: Some(base.clone()),
            models_dir: Some(models.clone()),
            ..Default::default()
        };

        let unknown = src.join("random-other.gguf");
        fs::write(&unknown, b"abc").unwrap();

        let spec = &audiocpp::STUDIO_MODELS[0];
        let spec_name = audiocpp::filename_from_url(spec.file.url);
        let bad_size = src.join(&spec_name);
        fs::write(&bad_size, b"tiny-wrong-size").unwrap();

        let report = adopt_local_weights(&cfg, &src).unwrap();
        assert!(report.picked);
        assert!(report.adopted.is_empty());
        assert_eq!(report.refused.len(), 2);
        assert!(report.refused.iter().any(|r| r.file == "random-other.gguf" && r.kind == "unknown"));
        assert!(report.refused.iter().any(|r| r.file == spec_name && r.kind == "size" && r.expected_bytes == Some(spec.file.size)));

        assert_eq!(
            installer::sha256_file_hex(&unknown).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );

        // Safe discard rejects path outside managed roots and accepts .part inside models_dir.
        let part_in = models.join("audio.cpp").join("demo.gguf.part");
        fs::create_dir_all(part_in.parent().unwrap()).unwrap();
        fs::write(&part_in, b"partial-data").unwrap();
        assert!(discard_partial_file(&cfg, &unknown.display().to_string()).is_err());
        let freed = discard_partial_file(&cfg, &part_in.display().to_string()).unwrap();
        assert_eq!(freed, 12);
        assert!(!part_in.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn manual_downloads_expose_pinned_urls_bytes_and_hashes() {
        let cfg = StudioConfig {
            data_dir: Some(PathBuf::from("D:/ACE-Music-Test")),
            models_dir: Some(PathBuf::from("D:/ACE-Music-Test/models")),
            ..Default::default()
        };
        let entries = manual_downloads(&cfg);
        assert!(entries.len() >= audiocpp::STUDIO_MODELS.len());
        let bs = entries.iter().find(|e| e.id == "audiocpp:bs-roformer").unwrap();
        assert_eq!(bs.sha256.as_deref(), Some(audiocpp::STUDIO_MODELS[0].file.sha256));
        assert_eq!(bs.bytes, Some(audiocpp::STUDIO_MODELS[0].file.size));
        assert!(bs.mirror_url.as_deref().unwrap_or("").starts_with("https://hf-mirror.com/"));
    }
}

fn hf_mirror_for(url: &str) -> Option<String> {
    url.strip_prefix("https://huggingface.co/")
        .map(|rest| format!("https://hf-mirror.com/{rest}"))
}

fn audiocpp_part_path(dest_path: &Path) -> PathBuf {
    dest_path.with_extension(format!(
        "{}.part",
        dest_path.extension().and_then(|s| s.to_str()).unwrap_or("bin")
    ))
}

fn collect_part_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if path.extension().and_then(|s| s.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("part")) {
                out.push(path);
            }
        } else if depth > 0 && path.is_dir() {
            collect_part_files(&path, depth - 1, out);
        }
    }
}

pub fn scan_partial_files(cfg: &StudioConfig) -> Vec<PartialFileEntry> {
    let mut results = Vec::new();
    let mut seen = std::collections::HashSet::new();

    // 1) Engine archive .part under data_dir/tmp
    if let Some(data_dir) = &cfg.data_dir {
        if let Ok(asset) = platform::upstream::resolve_engine_asset(platform::current_os(), platform::current_arch()) {
            let eng_part = data_dir.join("tmp").join(format!("{}.part", asset.archive_name));
            if eng_part.is_file() {
                if let Ok(meta) = fs::metadata(&eng_part) {
                    if seen.insert(eng_part.clone()) {
                        results.push(PartialFileEntry {
                            id: format!("engine:{}", asset.archive_name),
                            label: format!("推理引擎 ({})", asset.archive_name),
                            path: eng_part.display().to_string(),
                            bytes: meta.len(),
                            expected_bytes: None,
                            resume_kind: Some("engine".to_string()),
                            resume_id: Some("engine".to_string()),
                        });
                    }
                }
            }
        }
    }

    let Some(models_dir) = cfg.resolved_models_dir() else {
        return results;
    };

    // 2) Known audio.cpp model & aligner .part files
    if let Some(ac_dir) = audiocpp::audiocpp_models_dir(cfg) {
        for spec in audiocpp::STUDIO_MODELS {
            for (file, tag) in std::iter::once((spec.file, spec.id.to_string())).chain(
                spec.aligner.map(|a| (a, format!("{} aligner", spec.id))),
            ) {
                let fname = audiocpp::filename_from_url(file.url);
                let part = audiocpp_part_path(&ac_dir.join(&fname));
                if part.is_file() {
                    if let Ok(meta) = fs::metadata(&part) {
                        if seen.insert(part.clone()) {
                            results.push(PartialFileEntry {
                                id: format!("audiocpp:{tag}"),
                                label: format!("{tag} ({fname})"),
                                path: part.display().to_string(),
                                bytes: meta.len(),
                                expected_bytes: Some(file.size),
                                resume_kind: Some("audiocpp".to_string()),
                                resume_id: Some(spec.id.to_string()),
                            });
                        }
                    }
                }
            }
        }
    }

    // 3) Python tool checkpoints .part
    let torch_dir = torch_checkpoints_dir(&models_dir);
    for (id, fname, expected) in [
        ("mms-fa", "model.pt", 1_260_000_000u64),
        ("hdemucs", "hdemucs_high_trained.pt", 335_000_000u64),
    ] {
        let part = torch_dir.join(format!("{fname}.part"));
        if part.is_file() {
            if let Ok(meta) = fs::metadata(&part) {
                if seen.insert(part.clone()) {
                    results.push(PartialFileEntry {
                        id: format!("python_tool:{id}"),
                        label: format!("{id} ({fname})"),
                        path: part.display().to_string(),
                        bytes: meta.len(),
                        expected_bytes: Some(expected),
                        resume_kind: Some("python_tool".to_string()),
                        resume_id: Some(id.to_string()),
                    });
                }
            }
        }
    }

    // 4) Any other leftover .part files inside models_dir or data_dir/tmp
    let mut extras = Vec::new();
    collect_part_files(&models_dir, 3, &mut extras);
    if let Some(data_dir) = &cfg.data_dir {
        collect_part_files(&data_dir.join("tmp"), 2, &mut extras);
    }
    for path in extras {
        if !seen.insert(path.clone()) {
            continue;
        }
        let Ok(meta) = fs::metadata(&path) else { continue };
        let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("unknown.part");
        results.push(PartialFileEntry {
            id: format!("file:{fname}"),
            label: fname.to_string(),
            path: path.display().to_string(),
            bytes: meta.len(),
            expected_bytes: None,
            resume_kind: None,
            resume_id: None,
        });
    }
    results
}

pub fn discard_partial_file(cfg: &StudioConfig, target: &str) -> Result<u64, String> {
    let raw = PathBuf::from(target.trim());
    if !raw.is_file() {
        return Err("目标 .part 文件不存在".to_string());
    }
    if !raw
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("part"))
    {
        return Err("出于安全考虑，只允许丢弃扩展名为 .part 的未完成下载文件".to_string());
    }
    let canon = fs::canonicalize(&raw).map_err(|e| format!("无法解析文件路径：{e}"))?;
    let mut roots = Vec::new();
    if let Some(md) = cfg.resolved_models_dir() {
        if let Ok(c) = fs::canonicalize(md) {
            roots.push(c);
        }
    }
    if let Some(dd) = &cfg.data_dir {
        if let Ok(c) = fs::canonicalize(dd.join("tmp")) {
            roots.push(c);
        }
    }
    if !roots.iter().any(|r| canon.starts_with(r)) {
        return Err("拒绝删除：目标文件不在受控的 models 或 tmp 目录内".to_string());
    }
    let bytes = fs::metadata(&canon).map(|m| m.len()).unwrap_or(0);
    fs::remove_file(&canon).map_err(|e| format!("删除 .part 文件失败：{e}"))?;
    Ok(bytes)
}

pub fn manual_downloads(cfg: &StudioConfig) -> Vec<ManualDownloadEntry> {
    let mut items = Vec::new();
    let models_dir = cfg.resolved_models_dir();

    // 1) Engine archive (pinned release version & .sha256 sidecar URL)
    if let Ok(asset) = platform::upstream::resolve_engine_asset(platform::current_os(), platform::current_arch()) {
        let base = platform::upstream::engine_release_base();
        let installed = cfg
            .data_dir
            .as_ref()
            .is_some_and(|d| platform::paths::engine_path_in(d, platform::current_os()).is_file());
        let part = cfg
            .data_dir
            .as_ref()
            .map(|d| d.join("tmp").join(format!("{}.part", asset.archive_name)));
        let partial_bytes = part.as_ref().and_then(|p| fs::metadata(p).ok().map(|m| m.len())).unwrap_or(0);
        let target_path = cfg
            .data_dir
            .as_ref()
            .map(|d| d.join("tmp").join(asset.archive_name).display().to_string())
            .unwrap_or_else(|| format!("<data_dir>/tmp/{}", asset.archive_name));
        items.push(ManualDownloadEntry {
            id: "engine".to_string(),
            label: format!("推理引擎 {}（含 .sha256 清单）", platform::upstream::SUPPORTED_ENGINE_VERSION),
            group: "engine".to_string(),
            filename: asset.archive_name.to_string(),
            url: format!("{base}/{}", asset.archive_name),
            mirror_url: Some(format!("{}/{base}/{}", installer::GH_MIRRORS[0], asset.archive_name)),
            target_path,
            bytes: None,
            sha256: None,
            installed,
            partial_bytes,
            partial_path: (partial_bytes > 0).then(|| part.unwrap().display().to_string()),
        });
    }

    // 2) audio.cpp pinned GGUF models (exact URL, bytes, and authoritative SHA-256)
    let ac_dir = audiocpp::audiocpp_models_dir(cfg);
    let mut seen_files = std::collections::HashSet::new();
    for spec in audiocpp::STUDIO_MODELS {
        let fname = audiocpp::filename_from_url(spec.file.url);
        let dest = ac_dir
            .as_ref()
            .map(|d| d.join(&fname))
            .unwrap_or_else(|| PathBuf::from("<models_dir>/audio.cpp").join(&fname));
        let part = audiocpp_part_path(&dest);
        let installed = ac_dir.as_ref().is_some_and(|d| d.join(format!("{}.json", spec.id)).is_file());
        let partial_bytes = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        if seen_files.insert(fname.clone()) {
            items.push(ManualDownloadEntry {
                id: format!("audiocpp:{}", spec.id),
                label: format!("audio.cpp · {}", spec.id),
                group: "audiocpp".to_string(),
                filename: fname,
                url: spec.file.url.to_string(),
                mirror_url: hf_mirror_for(spec.file.url),
                target_path: dest.display().to_string(),
                bytes: Some(spec.file.size),
                sha256: Some(spec.file.sha256.to_string()),
                installed,
                partial_bytes,
                partial_path: (partial_bytes > 0).then(|| part.display().to_string()),
            });
        }
        if let Some(aligner) = spec.aligner {
            let afname = audiocpp::filename_from_url(aligner.url);
            if seen_files.insert(afname.clone()) {
                let adest = ac_dir
                    .as_ref()
                    .map(|d| d.join(&afname))
                    .unwrap_or_else(|| PathBuf::from("<models_dir>/audio.cpp").join(&afname));
                let apart = audiocpp_part_path(&adest);
                let apbytes = fs::metadata(&apart).map(|m| m.len()).unwrap_or(0);
                items.push(ManualDownloadEntry {
                    id: format!("audiocpp:{}-aligner", spec.id),
                    label: format!("audio.cpp · {} aligner", spec.id),
                    group: "audiocpp".to_string(),
                    filename: afname,
                    url: aligner.url.to_string(),
                    mirror_url: hf_mirror_for(aligner.url),
                    target_path: adest.display().to_string(),
                    bytes: Some(aligner.size),
                    sha256: Some(aligner.sha256.to_string()),
                    installed: adest.is_file(),
                    partial_bytes: apbytes,
                    partial_path: (apbytes > 0).then(|| apart.display().to_string()),
                });
            }
        }
    }

    // 3) Python tool checkpoints (fixed upstream URLs; no bundled SHA-256 manifest)
    let torch_dir = models_dir.as_ref().map(|m| torch_checkpoints_dir(m));
    for (id, label, fname, url, approx) in [
        (
            "mms-fa",
            "MMS_FA 歌词对齐模型",
            "model.pt",
            "https://dl.fbaipublicfiles.com/mms/torchaudio/ctc_alignment_mling_uroman/model.pt",
            1_260_000_000u64,
        ),
        (
            "hdemucs",
            "HDemucs 四轨分离模型",
            "hdemucs_high_trained.pt",
            "https://download.pytorch.org/torchaudio/models/hdemucs_high_trained.pt",
            335_000_000u64,
        ),
    ] {
        let dest = torch_dir
            .as_ref()
            .map(|d| d.join(fname))
            .unwrap_or_else(|| PathBuf::from("<models_dir>/torch-cache/hub/checkpoints").join(fname));
        let part = dest.with_file_name(format!("{fname}.part"));
        let pbytes = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        let installed = models_dir
            .as_ref()
            .is_some_and(|m| find_torch_checkpoint(m, fname).is_some());
        items.push(ManualDownloadEntry {
            id: format!("python_tool:{id}"),
            label: label.to_string(),
            group: "python_tool".to_string(),
            filename: fname.to_string(),
            url: url.to_string(),
            mirror_url: None,
            target_path: dest.display().to_string(),
            bytes: Some(approx),
            sha256: None,
            installed,
            partial_bytes: pbytes,
            partial_path: (pbytes > 0).then(|| part.display().to_string()),
        });
    }

    items
}

fn collect_adoptable_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if name.starts_with('.') {
            continue;
        }
        if path.is_file() {
            out.push(path);
        } else if depth > 0 && path.is_dir() {
            collect_adoptable_files(&path, depth - 1, out);
        }
    }
}

fn link_or_copy_atomic(src: &Path, dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败：{e}"))?;
    }
    if fs::hard_link(src, dest).is_ok() {
        return Ok(());
    }
    let tmp = dest.with_extension(format!(
        "{}.adopt.tmp",
        dest.extension().and_then(|s| s.to_str()).unwrap_or("bin")
    ));
    let mut reader = fs::File::open(src).map_err(|e| format!("读取源文件失败：{e}"))?;
    let mut writer = fs::File::create(&tmp).map_err(|e| format!("创建临时文件失败：{e}"))?;
    std::io::copy(&mut reader, &mut writer).map_err(|e| format!("复制文件失败：{e}"))?;
    writer.sync_all().map_err(|e| format!("落盘临时文件失败：{e}"))?;
    drop(writer);
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("发布文件失败：{e}")
    })
}

pub fn adopt_local_weights(cfg: &StudioConfig, source_dir: &Path) -> Result<AdoptReport, String> {
    if !source_dir.is_dir() {
        return Err("所选路径不是有效文件夹".to_string());
    }
    let models_dir = cfg.resolved_models_dir().ok_or_else(|| "尚未配置模型目录".to_string())?;
    let ac_dir = models_dir.join("audio.cpp");

    let mut entries = Vec::new();
    collect_adoptable_files(source_dir, 6, &mut entries);

    let mut adopted = Vec::new();
    let mut skipped_existing = Vec::new();
    let mut refused = Vec::new();

    // Build pinned lookup table for audio.cpp GGUFs + aligners
    let mut pinned: Vec<(&str, audiocpp::StudioModelFile, Option<&audiocpp::StudioModelSpec>, String)> = Vec::new();
    for spec in audiocpp::STUDIO_MODELS {
        pinned.push((spec.id, spec.file, Some(spec), audiocpp::filename_from_url(spec.file.url)));
        if let Some(aligner) = spec.aligner {
            pinned.push((spec.id, aligner, None, audiocpp::filename_from_url(aligner.url)));
        }
    }

    for path in entries {
        let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);

        if ext == "gguf" {
            let Some((_id, file, spec_opt, expected_name)) = pinned.iter().find(|(_, _, _, n)| n == &fname) else {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "unknown".to_string(),
                    reason: "未在本地音频工具清单中找到该 GGUF 文件名，已跳过。".to_string(),
                    size,
                    expected_bytes: None,
                    expected_sha256: None,
                    source: None,
                });
                continue;
            };
            if size != file.size {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "size".to_string(),
                    reason: format!("文件字节数不匹配（当前 {size} 字节，要求精确 {} 字节）。", file.size),
                    size,
                    expected_bytes: Some(file.size),
                    expected_sha256: Some(file.sha256.to_string()),
                    source: Some(file.url.to_string()),
                });
                continue;
            }
            let dest = ac_dir.join(expected_name);
            if dest.is_file() {
                if let Ok(existing_sha) = installer::sha256_file_hex(&dest) {
                    if existing_sha.eq_ignore_ascii_case(file.sha256) {
                        skipped_existing.push(fname);
                        continue;
                    }
                }
            }
            let actual_sha = match installer::sha256_file_hex(&path) {
                Ok(h) => h,
                Err(e) => {
                    refused.push(AdoptRefusal {
                        file: fname,
                        path: path.display().to_string(),
                        kind: "io".to_string(),
                        reason: e,
                        size,
                        expected_bytes: Some(file.size),
                        expected_sha256: Some(file.sha256.to_string()),
                        source: Some(file.url.to_string()),
                    });
                    continue;
                }
            };
            if !actual_sha.eq_ignore_ascii_case(file.sha256) {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "sha256".to_string(),
                    reason: format!("SHA-256 校验失败（期望 {}，实际 {actual_sha}），拒绝导入。", file.sha256),
                    size,
                    expected_bytes: Some(file.size),
                    expected_sha256: Some(file.sha256.to_string()),
                    source: Some(file.url.to_string()),
                });
                continue;
            }
            if let Err(e) = link_or_copy_atomic(&path, &dest) {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "io".to_string(),
                    reason: e,
                    size,
                    expected_bytes: Some(file.size),
                    expected_sha256: Some(file.sha256.to_string()),
                    source: Some(file.url.to_string()),
                });
                continue;
            }
            if let Some(spec) = spec_opt {
                let aligner_dest = spec.aligner.map(|a| ac_dir.join(audiocpp::filename_from_url(a.url)));
                let aligner_ready = aligner_dest.as_ref().filter(|p| p.is_file()).map(PathBuf::as_path);
                let _ = audiocpp::write_recipe_atomic(&ac_dir, spec, &dest, aligner_ready);
            } else {
                // If an aligner was adopted after its parent model, refresh matching recipes.
                for s in audiocpp::STUDIO_MODELS {
                    if let Some(a) = s.aligner {
                        if audiocpp::filename_from_url(a.url) == *expected_name {
                            let model_dest = ac_dir.join(audiocpp::filename_from_url(s.file.url));
                            if model_dest.is_file() {
                                let _ = audiocpp::write_recipe_atomic(&ac_dir, s, &model_dest, Some(&dest));
                            }
                        }
                    }
                }
            }
            adopted.push(format!("{fname}（SHA-256 已校验）"));
            continue;
        }

        if ext == "safetensors" {
            // Only adopt recognized ACE-Music core subdirectories; reject ambiguous weights with clear reason.
            let parent_name = path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .unwrap_or("");
            let known_dir = matches!(
                parent_name,
                "dit" | "decoder" | "lm" | "lm-int4" | "lm-int8" | "lm-fp8" | "lm-mxfp8" | "drafter"
            );
            if !known_dir || !matches!(fname.as_str(), "weights.safetensors" | "model.safetensors") {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "unknown".to_string(),
                    reason: "未位于已知核心模型子目录（dit/decoder/lm*/drafter），请手动确认或直接使用模型目录切换。".to_string(),
                    size,
                    expected_bytes: None,
                    expected_sha256: None,
                    source: None,
                });
                continue;
            }
            if let Err(err) = validate_safetensors_file(&path) {
                refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "invalid".to_string(),
                    reason: format!("safetensors 头校验失败：{err}"),
                    size,
                    expected_bytes: None,
                    expected_sha256: None,
                    source: None,
                });
                continue;
            }
            let dest = models_dir.join(parent_name).join(&fname);
            if dest.is_file() {
                skipped_existing.push(format!("{parent_name}/{fname}"));
                continue;
            }
            match link_or_copy_atomic(&path, &dest) {
                Ok(()) => adopted.push(format!("{parent_name}/{fname}（已校验 safetensors 头，无上游固定 SHA-256）")),
                Err(e) => refused.push(AdoptRefusal {
                    file: fname,
                    path: path.display().to_string(),
                    kind: "io".to_string(),
                    reason: e,
                    size,
                    expected_bytes: None,
                    expected_sha256: None,
                    source: None,
                }),
            }
        }
    }

    Ok(AdoptReport {
        picked: true,
        adopted,
        skipped_existing,
        refused,
    })
}
