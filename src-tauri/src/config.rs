use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::platform;

pub const CONFIG_FILE_NAME: &str = "studio-config.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct StudioConfig {
    pub schema_version: u32,
    pub data_dir: Option<PathBuf>,
    pub models_dir: Option<PathBuf>,
    pub out_dir: Option<PathBuf>,
    pub backend_port: u16,
    pub ui_port: u16,
    pub close_to_tray: bool,
    pub http_proxy: Option<String>,
    pub model_source: String,
    pub hf_mirror: bool,
    pub audio_vram_gib: Option<String>,
    pub model_load_mode: String,
    pub launch_mode: String,
    pub lm_precision: Option<String>,
    pub staged: bool,
    pub low_vram: bool,
    pub split_vocab: bool,
    pub decoder_half: bool,
    pub gpu_memory_utilization: Option<String>,
    pub kv_cache_memory_mib: Option<u64>,
    pub audiocpp_server_path: Option<PathBuf>,
    pub audiocpp_gpu_mode: String,
    pub last_startup_secs: Option<u64>,
    /// Isolated per-model launch settings so switching models never leaks flags/LoRA across models.
    pub per_model_launch: BTreeMap<String, serde_json::Value>,
}

impl Default for StudioConfig {
    fn default() -> Self {
        Self {
            schema_version: 1,
            data_dir: None,
            models_dir: None,
            out_dir: None,
            backend_port: 23765,
            ui_port: 23766,
            close_to_tray: true,
            http_proxy: None,
            model_source: "auto".to_string(),
            hf_mirror: false,
            audio_vram_gib: None,
            model_load_mode: "on_demand".to_string(),
            launch_mode: "auto".to_string(),
            lm_precision: None,
            staged: true,
            low_vram: false,
            split_vocab: false,
            decoder_half: false,
            gpu_memory_utilization: None,
            kv_cache_memory_mib: None,
            audiocpp_server_path: None,
            audiocpp_gpu_mode: "auto".to_string(),
            last_startup_secs: None,
            per_model_launch: BTreeMap::new(),
        }
    }
}

impl StudioConfig {
    pub fn resolved_models_dir(&self) -> Option<PathBuf> {
        self.models_dir
            .clone()
            .or_else(|| self.data_dir.as_ref().map(|d| d.join("models")))
    }

    pub fn resolved_out_dir(&self) -> Option<PathBuf> {
        self.out_dir
            .clone()
            .or_else(|| self.data_dir.as_ref().map(|d| d.join("output")))
    }

    pub fn ui_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.ui_port)
    }

    pub fn backend_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.backend_port)
    }
}

pub fn config_file_path() -> PathBuf {
    platform::paths::runtime_config_dir().join(CONFIG_FILE_NAME)
}

pub fn load_or_bootstrap_config() -> (StudioConfig, bool) {
    let path = config_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<StudioConfig>(&raw) {
            return (cfg, false);
        }
    }

    // First launch: auto-detect existing ACE-Music workspace & import config.env read-only.
    let mut cfg = StudioConfig::default();
    if let Some(workspace) = platform::paths::detect_existing_workspace(platform::current_os()) {
        cfg.data_dir = Some(workspace.clone());
        let env_path = workspace.join("config.env");
        if let Ok(raw_env) = fs::read_to_string(&env_path) {
            apply_legacy_config_env(&mut cfg, &raw_env);
        }
        let _ = save_config_atomic(&path, &cfg);
        return (cfg, false);
    }

    (cfg, true)
}

/// Parses legacy `config.env` key=value lines (read-only migration helper).
pub fn parse_legacy_config_env(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim();
            let val = v.trim().trim_matches('"').trim_matches('\'');
            if !key.is_empty() && !val.is_empty() {
                map.insert(key.to_string(), val.to_string());
            }
        }
    }
    map
}

pub fn apply_legacy_config_env(cfg: &mut StudioConfig, content: &str) {
    let map = parse_legacy_config_env(content);
    if let Some(p) = map.get("ACEMUSIC_BACKEND_PORT").and_then(|v| v.parse().ok()) {
        cfg.backend_port = p;
    }
    if let Some(p) = map.get("ACEMUSIC_UI_PORT").and_then(|v| v.parse().ok()) {
        cfg.ui_port = p;
    }
    if let Some(v) = map.get("ACEMUSIC_MODELS_DIR") {
        cfg.models_dir = Some(PathBuf::from(v));
    }
    if let Some(v) = map.get("ACEMUSIC_OUT_DIR") {
        cfg.out_dir = Some(PathBuf::from(v));
    }
    if let Some(v) = map.get("HTTP_PROXY").or_else(|| map.get("HTTPS_PROXY")) {
        cfg.http_proxy = Some(v.clone());
    }
    if let Some(v) = map.get("ACEMUSIC_MODEL_SOURCE") {
        cfg.model_source = v.clone();
    }
    if let Some(v) = map.get("ACEMUSIC_AUDIO_VRAM_GIB") {
        cfg.audio_vram_gib = Some(v.clone());
    }
}

/// Writes user config atomically using temp file + fsync + replace (Baseline #4).
pub fn save_config_atomic(path: &Path, cfg: &StudioConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create config dir failed: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_string_pretty(cfg).map_err(|e| format!("Serialize failed: {e}"))?;
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("Create temp file failed: {e}"))?;
        f.write_all(data.as_bytes())
            .map_err(|e| format!("Write temp file failed: {e}"))?;
        f.sync_all().map_err(|e| format!("Sync temp file failed: {e}"))?;
    }
    if path.exists() {
        // Windows fs::rename does not overwrite existing files reliably; remove after tmp is synced.
        // shortcut: tiny window between remove and rename on Windows; upgrade to ReplaceFileW if concurrent writers are added.
        #[cfg(windows)]
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| format!("Atomic replace failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_legacy_config_env_fields() {
        let raw = r#"
# comment
ACEMUSIC_BACKEND_PORT=24001
ACEMUSIC_UI_PORT=24002
ACEMUSIC_MODEL_SOURCE=modelscope
HTTP_PROXY=http://127.0.0.1:7890
ACEMUSIC_AUDIO_VRAM_GIB=4.5
"#;
        let mut cfg = StudioConfig::default();
        apply_legacy_config_env(&mut cfg, raw);
        assert_eq!(cfg.backend_port, 24001);
        assert_eq!(cfg.ui_port, 24002);
        assert_eq!(cfg.model_source, "modelscope");
        assert_eq!(cfg.http_proxy.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(cfg.audio_vram_gib.as_deref(), Some("4.5"));
    }

    #[test]
    fn saves_and_reloads_config_atomically() {
        let dir = std::env::temp_dir().join(format!("ace-music-cfg-test-{}", std::process::id()));
        let file = dir.join(CONFIG_FILE_NAME);
        let mut cfg = StudioConfig::default();
        cfg.data_dir = Some(PathBuf::from("D:/ACE-Music"));
        save_config_atomic(&file, &cfg).unwrap();
        let loaded: StudioConfig =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(loaded, cfg);
        assert!(!file.with_extension("json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn defaults_new_launch_fields_for_legacy_json() {
        let legacy = r#"{"schema_version":1,"backend_port":23765,"ui_port":23766}"#;
        let cfg: StudioConfig = serde_json::from_str(legacy).unwrap();
        assert_eq!(cfg.launch_mode, "auto");
        assert!(cfg.staged);
        assert_eq!(cfg.lm_precision, None);
        assert!(!cfg.low_vram);
        assert!(!cfg.split_vocab);
        assert!(!cfg.decoder_half);
        assert_eq!(cfg.gpu_memory_utilization, None);
        assert_eq!(cfg.kv_cache_memory_mib, None);
        assert_eq!(cfg.audiocpp_gpu_mode, "auto");
    }
}
