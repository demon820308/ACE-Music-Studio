pub mod adapters;
pub mod audiocpp;
pub mod catalog;
pub mod config;
pub mod diagnostics;
pub mod installer;
pub mod menu_text;
pub mod model_hub;
pub mod model_roles;
pub mod model_storage;
pub mod models_mover;
pub mod platform;
pub mod supervisor;
pub mod tray;
pub mod updater;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

use config::{config_file_path, load_or_bootstrap_config, save_config_atomic, StudioConfig};
use diagnostics::{CacheStats, CleanCacheResult};
use installer::NetworkProbeResult;
use models_mover::ModelsMoveProgress;
use platform::system::{HardwareProfile, PathHealth};
use supervisor::{EnvironmentCheck, LaunchStatus, LaunchStep, ServiceSupervisor};
use updater::AppUpdateInfo;

pub struct AppState {
    pub config: Mutex<StudioConfig>,
    pub supervisor: Mutex<ServiceSupervisor>,
    pub needs_onboarding: Mutex<bool>,
    pub pending_app_update: Mutex<Option<AppUpdateInfo>>,
    pub audiocpp: audiocpp::AudioCppManager,
    pub model_hub: model_hub::ModelHubManager,
    pub catalog: catalog::CatalogStore,
    pub launch_status: Mutex<LaunchStatus>,
    pub models_moving: AtomicBool,
    pub installer_busy: AtomicBool,
    pub model_waking: AtomicBool,
}

fn build_launch_steps(phase: &str, percent: u8) -> Vec<LaunchStep> {
    let step = |id: &str, label: &str, state: &str| LaunchStep {
        id: id.to_string(),
        label: label.to_string(),
        state: state.to_string(),
    };
    match phase {
        "ready" => vec![
            step("models", "检查模型与环境", "done"),
            step("engine", "启动推理引擎", "done"),
            step("ui", "启动本地工作台", "done"),
        ],
        "error" => vec![
            step("models", "检查模型与环境", "done"),
            step("engine", "启动推理引擎", "error"),
            step("ui", "启动本地工作台", "pending"),
        ],
        _ if percent < 28 => vec![
            step("models", "检查模型与环境", "done"),
            step("engine", "启动推理引擎", "active"),
            step("ui", "启动本地工作台", "pending"),
        ],
        _ => vec![
            step("models", "检查模型与环境", "done"),
            step("engine", "启动推理引擎", "done"),
            step("ui", "启动本地工作台", "active"),
        ],
    }
}

fn current_engine_log_lines(cfg: &StudioConfig) -> Vec<String> {
    supervisor::engine_log_path_for(cfg)
        .map(|p| supervisor::read_log_tail_lines(&p, 40))
        .unwrap_or_default()
}

fn set_launch_status(
    app: &AppHandle,
    phase: &str,
    percent: u8,
    title: impl Into<String>,
    detail: impl Into<String>,
    ui_url: Option<String>,
    eta_secs: Option<u64>,
) {
    let title = title.into();
    let raw_detail = detail.into();
    let (foreign_port, clean_detail) = if phase == "error" {
        if let Some(rest) = raw_detail.strip_prefix("PORT_IN_USE:") {
            let msg = rest.split_once('|').map(|(_, m)| m).unwrap_or(rest).to_string();
            (Some(msg.clone()), msg)
        } else {
            (None, raw_detail)
        }
    } else {
        (None, raw_detail)
    };
    let state = app.state::<AppState>();
    let log_lines = {
        let cfg = state.config.lock().unwrap().clone();
        current_engine_log_lines(&cfg)
    };
    let mut guard = state.launch_status.lock().unwrap();
    let eta_deadline_ms = eta_secs.map(|secs| {
        if guard.phase == "booting" && guard.title == title && guard.eta_deadline_ms.is_some() {
            guard.eta_deadline_ms.unwrap()
        } else {
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            now_ms.saturating_add(secs.saturating_mul(1000))
        }
    });
    let last_error = (phase == "error").then(|| clean_detail.clone()).filter(|s| !s.is_empty());
    let status = LaunchStatus {
        phase: phase.to_string(),
        percent,
        title,
        detail: clean_detail,
        ui_url,
        eta_deadline_ms,
        steps: build_launch_steps(phase, percent),
        log_lines,
        foreign_port,
        last_error,
    };
    *guard = status.clone();
    drop(guard);
    let _ = app.emit("launch-progress", &status);
}

fn spawn_engine_prewarm(app: AppHandle) {
    {
        let state = app.state::<AppState>();
        let status = state.launch_status.lock().unwrap();
        if status.phase == "booting" {
            return;
        }
        let cfg = state.config.lock().unwrap().clone();
        if !ServiceSupervisor::inspect(&cfg).missing_items.is_empty() {
            return;
        }
    }

    set_launch_status(
        &app,
        "booting",
        10,
        "正在启动本地服务",
        "可随时点击「进入工作台」先浏览曲库与编辑提示词",
        None,
        None,
    );

    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let cfg = state.config.lock().unwrap().clone();

        let shell_res = {
            let mut sup = state.supervisor.lock().unwrap();
            sup.start_ui_shell(&cfg, |percent, title, detail| {
                set_launch_status(&app, "booting", percent, title, detail, None, None);
            })
        };

        let (url, needs_model_wake) = match shell_res {
            Ok(v) => v,
            Err(err) => {
                set_launch_status(&app, "error", 0, "启动失败", err, None, None);
                return;
            }
        };

        if !needs_model_wake {
            if let Some(data_dir) = &cfg.data_dir {
                let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
                let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
                let sheetsage_dir = models_dir.join("sheetsage2");
                if sheetsage_dir.join("ready").is_file() {
                    let engine_path = platform::paths::engine_path_in(data_dir, platform::current_os());
                    supervisor::register_sheetsage2_if_needed(
                        &engine_path,
                        data_dir,
                        &sheetsage_dir,
                        &out_dir,
                        &cfg,
                    );
                }
            }
            state.supervisor.lock().unwrap().set_engine_sleeping(false);
            set_launch_status(&app, "ready", 100, "推理引擎已就绪", "", Some(url), None);
            return;
        }

        spawn_model_wake(app, url);
    });
}

fn spawn_model_wake(app: AppHandle, url: String) {
    let cfg = {
        let state = app.state::<AppState>();
        let cfg = state.config.lock().unwrap().clone();
        if cfg.model_load_mode != "resident" {
            set_launch_status(&app, "ready", 100, "按需加载已就绪", "", Some(url), None);
            return;
        }
        // Separate wake guard from launch_status=="booting" set by start_ui_shell().
        if state.model_waking.swap(true, Ordering::SeqCst) {
            return;
        }
        cfg
    };

    set_launch_status(
        &app,
        "booting",
        35,
        "正在加载推理模型到显存",
        "可先进入工作台浏览曲库与编辑提示词...",
        Some(url.clone()),
        Some(supervisor::normal_eta_secs(cfg.last_startup_secs)),
    );

    std::thread::spawn(move || {
        struct WakeBusyGuard<'a>(&'a AtomicBool);
        impl Drop for WakeBusyGuard<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let state = app.state::<AppState>();
        let _guard = WakeBusyGuard(&state.model_waking);
        let wake_start = std::time::Instant::now();
        let url_for_cb = url.clone();
        let app_for_cb = app.clone();
        let wake_res = supervisor::wake_engine_unlocked(
            &state.supervisor,
            &cfg,
            |pct, title, detail, eta| {
                set_launch_status(
                    &app_for_cb,
                    "booting",
                    pct,
                    title,
                    detail,
                    Some(url_for_cb.clone()),
                    eta,
                );
            },
        );

        match wake_res {
            Ok(is_first_compile) => {
                if !is_first_compile {
                    let secs = wake_start.elapsed().as_secs().clamp(10, 600);
                    let mut cfg_guard = state.config.lock().unwrap();
                    cfg_guard.last_startup_secs = Some(secs);
                    let _ = save_config_atomic(&config_file_path(), &cfg_guard);
                }
                set_launch_status(&app, "ready", 100, "推理引擎已就绪", "", Some(url), None);
            }
            Err(err) => {
                set_launch_status(&app, "error", 0, "推理引擎加载失败", err, Some(url), None);
            }
        }
    });
}

#[derive(Debug, Serialize)]
pub struct BootstrapState {
    pub app_version: String,
    pub os: platform::TargetOs,
    pub arch: platform::TargetArch,
    pub needs_onboarding: bool,
    pub is_ui_running: bool,
    pub engine_version: Option<String>,
    pub engine_outdated: bool,
    pub target_engine_version: String,
    pub path_health: Option<PathHealth>,
    pub models_path_health: Option<PathHealth>,
    pub cache_stats: Option<CacheStats>,
    pub resolved_models_dir: Option<PathBuf>,
    pub active_model: String,
    pub hardware: HardwareProfile,
    pub config: StudioConfig,
    pub check: EnvironmentCheck,
}

#[derive(Debug, Serialize)]
pub struct MoveModelsResult {
    pub state: BootstrapState,
    pub moved_files: usize,
    pub moved_bytes: u64,
    pub unchanged: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DeferredState {
    pub data_dir: Option<String>,
    pub engine_version: Option<String>,
    pub engine_outdated: bool,
    pub cache_stats: CacheStats,
}

#[derive(Debug, Deserialize)]
pub struct SettingsPatch {
    pub model_source: Option<String>,
    pub hf_mirror: Option<bool>,
    pub http_proxy: Option<String>,
    pub audio_vram_gib: Option<String>,
    pub model_load_mode: Option<String>,
    pub launch_mode: Option<String>,
    pub lm_precision: Option<String>,
    pub staged: Option<bool>,
    pub low_vram: Option<bool>,
    pub split_vocab: Option<bool>,
    pub decoder_half: Option<bool>,
    pub gpu_memory_utilization: Option<String>,
    pub kv_cache_memory_mib: Option<String>,
    pub backend_port: Option<u16>,
    pub ui_port: Option<u16>,
    pub close_to_tray: Option<bool>,
    pub audiocpp_gpu_mode: Option<String>,
}

fn build_bootstrap_state(
    cfg: StudioConfig,
    needs_onboarding: bool,
    is_ui_running: bool,
) -> BootstrapState {
    let check = ServiceSupervisor::inspect(&cfg);
    let path_health = cfg
        .data_dir
        .as_deref()
        .map(platform::system::inspect_path_health);
    let target_engine_version = platform::upstream::SUPPORTED_ENGINE_VERSION.to_string();
    let resolved_models_dir = cfg.resolved_models_dir();
    let models_path_health = resolved_models_dir
        .as_deref()
        .map(platform::system::inspect_path_health);
    let active_model = acemusic_settings_path()
        .map(|p| read_active_model(&p))
        .unwrap_or_else(|| "flash".to_string());
    let hardware = platform::system::detect_hardware(resolved_models_dir.as_deref().or(cfg.data_dir.as_deref()));
    BootstrapState {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: platform::current_os(),
        arch: platform::current_arch(),
        needs_onboarding,
        is_ui_running,
        engine_version: None,
        engine_outdated: false,
        target_engine_version,
        path_health,
        models_path_health,
        cache_stats: None,
        resolved_models_dir,
        active_model,
        hardware,
        config: cfg,
        check,
    }
}

#[tauri::command]
async fn get_bootstrap_state(app: AppHandle) -> Result<BootstrapState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let cfg = {
            let mut guard = state.config.lock().unwrap();
            if let Some(settings_path) = acemusic_settings_path() {
                if import_acemusic_launch_settings(&settings_path, &mut guard) {
                    let _ = save_config_atomic(&config_file_path(), &guard);
                }
            }
            guard.clone()
        };
        let needs_onboarding = *state.needs_onboarding.lock().unwrap();
        let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
        build_bootstrap_state(cfg, needs_onboarding, is_ui_running)
    })
    .await
    .map_err(|e| format!("读取状态任务异常：{e}"))
}

#[tauri::command]
async fn get_deferred_state(app: AppHandle) -> Result<DeferredState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let cfg = state.config.lock().unwrap().clone();
        let data_dir = cfg.data_dir.as_ref().map(|p| p.to_string_lossy().to_string());
        let cache_stats = diagnostics::inspect_cache(&cfg);
        let engine_version = diagnostics::read_local_engine_version(&cfg);
        let target = platform::upstream::SUPPORTED_ENGINE_VERSION;
        let engine_outdated = engine_version.as_deref().is_some_and(|local| {
            platform::upstream::compare_engine_versions(local, target)
                == Some(std::cmp::Ordering::Less)
        });
        DeferredState {
            data_dir,
            engine_version,
            engine_outdated,
            cache_stats,
        }
    })
    .await
    .map_err(|e| format!("后台检测任务异常：{e}"))
}

#[tauri::command]
fn set_data_dir(path: String, state: State<'_, AppState>) -> Result<BootstrapState, String> {
    if state.models_moving.load(Ordering::SeqCst) {
        return Err("正在更改模型目录，请等待完成后再修改数据目录".to_string());
    }
    if state.launch_status.lock().unwrap().phase == "booting" {
        return Err("正在加载推理引擎，请等待完成后再修改数据目录".to_string());
    }
    let dir = PathBuf::from(path.trim());
    if dir.as_os_str().is_empty() {
        return Err("目录路径不能为空".to_string());
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法访问或创建目录：{e}"))?;

    let mut cfg = state.config.lock().unwrap();
    let prev_models_dir = cfg.models_dir.clone();
    let prev_out_dir = cfg.out_dir.clone();
    cfg.data_dir = Some(dir.clone());

    // Import legacy config.env read-only without overwriting explicit custom models/output dirs.
    let legacy_env = dir.join("config.env");
    if let Ok(raw) = std::fs::read_to_string(&legacy_env) {
        config::apply_legacy_config_env(&mut cfg, &raw);
    }
    if prev_models_dir.is_some() {
        cfg.models_dir = prev_models_dir;
    }
    if prev_out_dir.is_some() {
        cfg.out_dir = prev_out_dir;
    }

    save_config_atomic(&config_file_path(), &cfg)?;
    *state.needs_onboarding.lock().unwrap() = false;

    let snapshot = cfg.clone();
    drop(cfg);
    let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
    Ok(build_bootstrap_state(snapshot, false, is_ui_running))
}

struct MoveBusyGuard<'a>(&'a AtomicBool);
impl Drop for MoveBusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn write_json_atomic(path: &std::path::Path, doc: &serde_json::Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let text = serde_json::to_string_pretty(doc)
        .map_err(|e| format!("序列化 acemusic settings.json 失败：{e}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text)
        .map_err(|e| format!("写入 acemusic settings.json.tmp 失败：{e}"))?;
    #[cfg(windows)]
    if path.exists() {
        let _ = std::fs::remove_file(path);
    }
    std::fs::rename(&tmp, path)
        .map_err(|e| format!("替换 acemusic settings.json 失败：{e}"))?;
    Ok(())
}

fn sync_acemusic_settings_file(settings_path: &std::path::Path, new_dir: &std::path::Path) -> Result<(), String> {
    if !settings_path.is_file() {
        return Ok(());
    }
    let raw = std::fs::read_to_string(settings_path)
        .map_err(|e| format!("读取 acemusic settings.json 失败：{e}"))?;
    let mut doc: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| format!("解析 acemusic settings.json 失败：{e}"))?;
    let Some(obj) = doc.as_object_mut() else {
        return Ok(());
    };
    obj.insert(
        "models".to_string(),
        serde_json::Value::String(new_dir.display().to_string()),
    );
    let sheetsage_dir = new_dir.join("sheetsage2");
    if sheetsage_dir.join("ready").is_file() {
        obj.insert(
            "sheetsage2".to_string(),
            serde_json::Value::String(sheetsage_dir.display().to_string()),
        );
    }
    write_json_atomic(settings_path, &doc)
}

pub(crate) fn read_active_model(settings_path: &std::path::Path) -> String {
    let Ok(raw) = std::fs::read_to_string(settings_path) else {
        return "flash".to_string();
    };
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return "flash".to_string();
    };
    doc.get("launch")
        .and_then(|v| v.get("model"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("flash")
        .to_string()
}

#[derive(Debug, Serialize)]
pub struct SetActiveModelResult {
    pub state: BootstrapState,
    pub restarted: bool,
    pub model_installed: bool,
}

#[tauri::command]
async fn set_active_model(model: String, app: AppHandle) -> Result<SetActiveModelResult, String> {
    let normalized = model.trim().to_string();
    if !matches!(normalized.as_str(), "flash" | "yue2" | "ace-step-1.5" | "ace-step-1.0") {
        return Err(format!("不支持的模型标识：{normalized}"));
    }
    let app_for_task = app.clone();
    let (state_out, restarted, model_installed, needs_wake, url_opt) =
        tauri::async_runtime::spawn_blocking(move || {
            let settings_path = acemusic_settings_path()
                .ok_or_else(|| "无法定位 acemusic settings.json".to_string())?;
            let app_state = app_for_task.state::<AppState>();
            let cfg = {
                let mut cfg_guard = app_state.config.lock().unwrap();
                let mut doc: serde_json::Value = if settings_path.is_file() {
                    std::fs::read_to_string(&settings_path)
                        .ok()
                        .and_then(|r| serde_json::from_str(&r).ok())
                        .unwrap_or_else(|| serde_json::json!({}))
                } else {
                    serde_json::json!({})
                };
                model_hub::transition_launch_settings(&mut cfg_guard, &mut doc, &normalized, None);
                write_json_atomic(&settings_path, &doc)?;
                let _ = save_config_atomic(&config_file_path(), &cfg_guard);
                cfg_guard.clone()
            };
            let needs_onboarding = *app_state.needs_onboarding.lock().unwrap();
            let check = ServiceSupervisor::inspect(&cfg);
            let model_installed = check
                .installed_models
                .get(&normalized)
                .copied()
                .unwrap_or(false);

            let mut sup = app_state.supervisor.lock().unwrap();
            let was_running = sup.is_ui_alive();
            let mut restarted = false;
            let mut needs_wake = false;
            let mut url_opt = None;

            if was_running && model_installed {
                set_launch_status(
                    &app_for_task,
                    "booting",
                    10,
                    "正在重启工作台",
                    "正在切换生成模型...",
                    None,
                    None,
                );
                let report = sup.stop_all_and_wait(&cfg, Duration::from_secs(20));
                if !report.all_stopped() {
                    return Err("后台服务未能完全退出，请稍后重试或手动重启工作台。".to_string());
                }
                let (url, wake) = sup.start_ui_shell(&cfg, |percent, title, detail| {
                    set_launch_status(&app_for_task, "booting", percent, title, detail, None, None);
                })?;
                restarted = true;
                needs_wake = wake;
                url_opt = Some(url);
            }

            let is_ui_running = sup.is_ui_alive();
            drop(sup);
            Ok::<_, String>((
                build_bootstrap_state(cfg, needs_onboarding, is_ui_running),
                restarted,
                model_installed,
                needs_wake,
                url_opt,
            ))
        })
        .await
        .map_err(|e| e.to_string())??;

    if restarted && needs_wake {
        if let Some(url) = url_opt {
            spawn_model_wake(app, url);
        }
    } else if restarted {
        set_launch_status(&app, "ready", 100, "推理引擎已就绪", "", url_opt, None);
    }
    Ok(SetActiveModelResult {
        state: state_out,
        restarted,
        model_installed,
    })
}

fn sync_acemusic_launch_settings(settings_path: &std::path::Path, cfg: &StudioConfig) -> Result<(), String> {
    let mut doc: serde_json::Value = if settings_path.is_file() {
        let raw = std::fs::read_to_string(settings_path)
            .map_err(|e| format!("读取 acemusic settings.json 失败：{e}"))?;
        serde_json::from_str(&raw)
            .map_err(|e| format!("解析 acemusic settings.json 失败：{e}"))?
    } else {
        serde_json::json!({})
    };
    let Some(root) = doc.as_object_mut() else {
        return Ok(());
    };

    let mut launch = root
        .get("launch")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    // Do not overwrite Flash-only launch flags when the active model is not Flash.
    let active = launch
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("flash");
    if active != "flash" {
        return Ok(());
    }

    const MANUAL_KEYS: &[&str] = &[
        "precision",
        "staged",
        "low_vram",
        "split_vocab",
        "decoder_half",
        "audio_vram_gib",
        "gpu_memory_utilization",
        "kv_cache_memory_bytes",
    ];
    for key in MANUAL_KEYS {
        launch.remove(*key);
    }

    if cfg.launch_mode == "manual" {
        launch.insert("mode".to_string(), serde_json::json!("manual"));
        launch.insert("staged".to_string(), serde_json::json!(cfg.staged));
        launch.insert("low_vram".to_string(), serde_json::json!(cfg.low_vram));
        launch.insert("split_vocab".to_string(), serde_json::json!(cfg.split_vocab));
        launch.insert("decoder_half".to_string(), serde_json::json!(cfg.decoder_half));
        if let Some(prec) = &cfg.lm_precision {
            if !prec.is_empty() {
                launch.insert("precision".to_string(), serde_json::json!(prec));
            }
        }
        if cfg.low_vram {
            if let Some(vram) = cfg
                .audio_vram_gib
                .as_deref()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| *v > 0.0)
            {
                launch.insert("audio_vram_gib".to_string(), serde_json::json!(vram));
            }
        }
        if let Some(util) = cfg
            .gpu_memory_utilization
            .as_deref()
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| *v > 0.0)
        {
            launch.insert("gpu_memory_utilization".to_string(), serde_json::json!(util));
        }
        if let Some(kv_mib) = cfg.kv_cache_memory_mib {
            launch.insert(
                "kv_cache_memory_bytes".to_string(),
                serde_json::json!(kv_mib * 1024 * 1024),
            );
        }
    } else {
        launch.insert("mode".to_string(), serde_json::json!("auto"));
    }

    root.insert("launch".to_string(), serde_json::Value::Object(launch));
    write_json_atomic(settings_path, &doc)
}

fn import_acemusic_launch_settings(settings_path: &std::path::Path, cfg: &mut StudioConfig) -> bool {
    let Ok(raw) = std::fs::read_to_string(settings_path) else {
        return false;
    };
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    let Some(launch) = doc.get("launch").and_then(|v| v.as_object()) else {
        return false;
    };
    let Some(mode) = launch.get("mode").and_then(|v| v.as_str()) else {
        return false;
    };
    if mode != "auto" && mode != "manual" {
        return false;
    }

    let before = cfg.clone();
    cfg.launch_mode = mode.to_string();
    if mode == "manual" {
        cfg.lm_precision = launch
            .get("precision")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| matches!(s.as_str(), "bf16" | "mxfp8" | "fp8" | "int8" | "int4"));
        cfg.staged = launch.get("staged").and_then(|v| v.as_bool()).unwrap_or(true);
        cfg.low_vram = launch.get("low_vram").and_then(|v| v.as_bool()).unwrap_or(false);
        cfg.split_vocab = launch.get("split_vocab").and_then(|v| v.as_bool()).unwrap_or(false);
        cfg.decoder_half = launch.get("decoder_half").and_then(|v| v.as_bool()).unwrap_or(false);
        cfg.audio_vram_gib = launch
            .get("audio_vram_gib")
            .and_then(|v| v.as_f64())
            .filter(|v| *v > 0.0 && *v <= 128.0)
            .map(|v| v.to_string());
        cfg.gpu_memory_utilization = launch
            .get("gpu_memory_utilization")
            .and_then(|v| v.as_f64())
            .filter(|v| (0.05..=0.98).contains(v))
            .map(|v| v.to_string());
        cfg.kv_cache_memory_mib = launch
            .get("kv_cache_memory_bytes")
            .and_then(|v| v.as_u64())
            .map(|b| b / (1024 * 1024))
            .filter(|mib| (64..=65536).contains(mib));
    }
    *cfg != before
}

pub(crate) fn acemusic_settings_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".config").join("acemusic").join("settings.json"))
}

#[tauri::command]
async fn set_models_dir(
    path: String,
    move_files: Option<bool>,
    app: AppHandle,
) -> Result<MoveModelsResult, String> {
    let should_move = move_files.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if state
            .models_moving
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("正在移动模型目录，请等待当前任务完成".to_string());
        }
        let _guard = MoveBusyGuard(&state.models_moving);

        if state.launch_status.lock().unwrap().phase == "booting" {
            return Err("正在加载推理引擎，请等待完成后再更改模型存放位置".to_string());
        }

        let cfg_snapshot = state.config.lock().unwrap().clone();
        let active_flags = model_storage::ActiveDownloadFlags {
            audiocpp_active: state.audiocpp.status(&cfg_snapshot).job.active,
            hub_active: state.model_hub.is_busy(),
            installer_active: state.installer_busy.load(Ordering::SeqCst),
        };
        let old_dir = cfg_snapshot.resolved_models_dir();
        let plan = model_storage::preflight_move(
            old_dir.as_deref(),
            &path,
            should_move,
            &cfg_snapshot,
            active_flags,
        )?
        .plan;

        let emit = |p: ModelsMoveProgress| {
            let _ = app.emit("models-move-progress", &p);
        };

        if plan.unchanged {
            let needs_onboarding = *state.needs_onboarding.lock().unwrap();
            let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
            return Ok(MoveModelsResult {
                state: build_bootstrap_state(cfg_snapshot, needs_onboarding, is_ui_running),
                moved_files: 0,
                moved_bytes: 0,
                unchanged: true,
                warning: None,
            });
        }

        if !should_move {
            std::fs::create_dir_all(&plan.new_dir)
                .map_err(|e| format!("无法访问或创建模型目录：{e}"))?;

            let mut cfg = state.config.lock().unwrap();
            let default_models_dir = cfg.data_dir.as_ref().map(|d| d.join("models"));
            cfg.models_dir = match default_models_dir {
                Some(ref def) if models_mover::paths_equal(def, &plan.new_dir) => None,
                _ => Some(plan.new_dir.clone()),
            };
            save_config_atomic(&config_file_path(), &cfg)?;
            let snapshot = cfg.clone();
            drop(cfg);

            let mut warnings = Vec::new();
            if let Some(settings_path) = acemusic_settings_path() {
                if let Err(sync_err) = sync_acemusic_settings_file(&settings_path, &plan.new_dir) {
                    warnings.push(format!(
                        "模型目录已切换，但未能同步更新 acemusic 配置（{sync_err}）"
                    ));
                }
            }
            let needs_onboarding = *state.needs_onboarding.lock().unwrap();
            let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
            if is_ui_running {
                warnings.push("模型目录已切换；重启工作台后推理引擎将从新目录加载模型。".to_string());
            }
            return Ok(MoveModelsResult {
                state: build_bootstrap_state(snapshot, needs_onboarding, is_ui_running),
                moved_files: 0,
                moved_bytes: 0,
                unchanged: false,
                warning: if warnings.is_empty() {
                    None
                } else {
                    Some(warnings.join(" "))
                },
            });
        }

        if plan.has_entries {
            emit(ModelsMoveProgress {
                stage: "stopping".to_string(),
                message: "正在停止后台服务以释放模型文件占用...".to_string(),
                current_file: None,
                files_done: 0,
                total_files: 0,
                bytes_done: 0,
                total_bytes: 0,
                percent: 2.0,
                speed_mb_s: None,
                eta_sec: None,
            });
            let report = state
                .supervisor
                .lock()
                .unwrap()
                .stop_all_and_wait(&cfg_snapshot, Duration::from_secs(10));
            if !report.all_stopped() {
                return Err("后台服务未能及时释放模型占用，请先点击「彻底退出」或稍后重试".to_string());
            }
            set_launch_status(&app, "idle", 0, "", "", None, None);
        }

        let outcome = match models_mover::execute_move(&plan, |p| emit(p)) {
            Ok(o) => o,
            Err(err) => {
                emit(ModelsMoveProgress {
                    stage: "error".to_string(),
                    message: err.clone(),
                    current_file: None,
                    files_done: 0,
                    total_files: 0,
                    bytes_done: 0,
                    total_bytes: 0,
                    percent: 0.0,
                    speed_mb_s: None,
                    eta_sec: None,
                });
                return Err(err);
            }
        };

        // Atomically persist new models_dir BEFORE deleting old_dir so a crash never loses models.
        let mut cfg = state.config.lock().unwrap();
        let default_models_dir = cfg.data_dir.as_ref().map(|d| d.join("models"));
        cfg.models_dir = match default_models_dir {
            Some(ref def) if models_mover::paths_equal(def, &plan.new_dir) => None,
            _ => Some(plan.new_dir.clone()),
        };
        save_config_atomic(&config_file_path(), &cfg)?;
        let snapshot = cfg.clone();
        drop(cfg);

        let mut warning = None;
        if let Some(settings_path) = acemusic_settings_path() {
            if let Err(sync_err) = sync_acemusic_settings_file(&settings_path, &plan.new_dir) {
                warning = Some(format!(
                    "模型已移动到新目录，但未能同步更新 acemusic 配置（{sync_err}）"
                ));
            }
        }
        if let Some(old_to_clean) = outcome.cleanup_old_dir {
            emit(ModelsMoveProgress {
                stage: "cleaning".to_string(),
                message: "配置已更新，正在清理原目录中的旧模型文件...".to_string(),
                current_file: None,
                files_done: outcome.moved_files,
                total_files: outcome.moved_files,
                bytes_done: outcome.moved_bytes,
                total_bytes: outcome.moved_bytes,
                percent: 95.0,
                speed_mb_s: None,
                eta_sec: Some(0),
            });
            if let Err(clean_err) = models_mover::cleanup_old_models_dir(&old_to_clean) {
                warning = Some(format!(
                    "模型已成功移动到新目录，但原目录部分文件未能自动删除（可手动清理）：{clean_err}"
                ));
            }
        }

        emit(ModelsMoveProgress {
            stage: "done".to_string(),
            message: if outcome.moved_files > 0 {
                format!("模型移动完成（共 {} 个文件）", outcome.moved_files)
            } else {
                "模型存放位置已更新".to_string()
            },
            current_file: None,
            files_done: outcome.moved_files,
            total_files: outcome.moved_files,
            bytes_done: outcome.moved_bytes,
            total_bytes: outcome.moved_bytes,
            percent: 100.0,
            speed_mb_s: None,
            eta_sec: Some(0),
        });

        let needs_onboarding = *state.needs_onboarding.lock().unwrap();
        let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
        Ok(MoveModelsResult {
            state: build_bootstrap_state(snapshot, needs_onboarding, is_ui_running),
            moved_files: outcome.moved_files,
            moved_bytes: outcome.moved_bytes,
            unchanged: false,
            warning,
        })
    })
    .await
    .map_err(|e| format!("移动模型任务异常：{e}"))?
}

#[tauri::command]
fn update_settings(
    patch: SettingsPatch,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    let mut cfg = state.config.lock().unwrap();

    if let Some(src) = patch.model_source {
        match src.as_str() {
            "auto" | "modelscope" | "huggingface" => cfg.model_source = src,
            other => return Err(format!("不支持的模型源：{other}")),
        }
    }
    if let Some(hm) = patch.hf_mirror {
        cfg.hf_mirror = hm;
    }
    if let Some(proxy) = patch.http_proxy {
        let trimmed = proxy.trim();
        cfg.http_proxy = if trimmed.is_empty() {
            None
        } else {
            if !trimmed.starts_with("http://")
                && !trimmed.starts_with("https://")
                && !trimmed.starts_with("socks5://")
            {
                return Err("代理地址必须以 http://、https:// 或 socks5:// 开头".to_string());
            }
            Some(trimmed.to_string())
        };
    }
    if let Some(vram) = patch.audio_vram_gib {
        let trimmed = vram.trim();
        cfg.audio_vram_gib = if trimmed.is_empty() {
            None
        } else {
            let parsed: f64 = trimmed
                .parse()
                .map_err(|_| "显存上限必须是正数（单位 GiB，例如 4.5）".to_string())?;
            if !(parsed > 0.0 && parsed <= 128.0) {
                return Err("显存上限需在 0 ~ 128 GiB 之间".to_string());
            }
            Some(trimmed.to_string())
        };
    }
    if let Some(mode) = patch.model_load_mode {
        match mode.as_str() {
            "on_demand" | "resident" => cfg.model_load_mode = mode,
            other => return Err(format!("不支持的模型加载模式：{other}")),
        }
    }
    if let Some(launch_mode) = patch.launch_mode {
        match launch_mode.as_str() {
            "auto" | "manual" => cfg.launch_mode = launch_mode,
            other => return Err(format!("不支持的推理配置模式：{other}")),
        }
    }
    if let Some(prec) = patch.lm_precision {
        let trimmed = prec.trim().to_ascii_lowercase();
        cfg.lm_precision = match trimmed.as_str() {
            "" => None,
            "bf16" | "mxfp8" | "fp8" | "int8" | "int4" => Some(trimmed),
            other => return Err(format!("不支持的语言模型精度：{other}")),
        };
    }
    if let Some(staged) = patch.staged {
        cfg.staged = staged;
    }
    if let Some(low_vram) = patch.low_vram {
        cfg.low_vram = low_vram;
    }
    if let Some(split_vocab) = patch.split_vocab {
        cfg.split_vocab = split_vocab;
    }
    if let Some(decoder_half) = patch.decoder_half {
        cfg.decoder_half = decoder_half;
    }
    if let Some(gpu_util) = patch.gpu_memory_utilization {
        let trimmed = gpu_util.trim();
        cfg.gpu_memory_utilization = if trimmed.is_empty() {
            None
        } else {
            let parsed: f64 = trimmed
                .parse()
                .map_err(|_| "vLLM GPU 利用率必须是数字（例如 0.3）".to_string())?;
            if !(0.05..=0.98).contains(&parsed) {
                return Err("vLLM GPU 利用率需在 0.05 ~ 0.98 之间".to_string());
            }
            Some(trimmed.to_string())
        };
    }
    if let Some(kv_mib) = patch.kv_cache_memory_mib {
        let trimmed = kv_mib.trim();
        cfg.kv_cache_memory_mib = if trimmed.is_empty() {
            None
        } else {
            let parsed: u64 = trimmed
                .parse()
                .map_err(|_| "KV Cache (MiB) 必须是整数（例如 512）".to_string())?;
            if !(64..=65536).contains(&parsed) {
                return Err("KV Cache (MiB) 需在 64 ~ 65536 之间".to_string());
            }
            Some(parsed)
        };
    }

    let next_backend = patch.backend_port.unwrap_or(cfg.backend_port);
    let next_ui = patch.ui_port.unwrap_or(cfg.ui_port);
    if next_backend < 1024 || next_ui < 1024 {
        return Err("端口号需在 1024 ~ 65535 之间".to_string());
    }
    if next_backend == next_ui {
        return Err("推理后端端口与 WebUI 端口不能相同".to_string());
    }
    if (next_backend != cfg.backend_port || next_ui != cfg.ui_port)
        && state.launch_status.lock().unwrap().phase == "booting"
    {
        return Err("正在加载推理引擎，请等待完成后再修改端口".to_string());
    }
    cfg.backend_port = next_backend;
    cfg.ui_port = next_ui;

    if let Some(tray_close) = patch.close_to_tray {
        cfg.close_to_tray = tray_close;
    }
    if let Some(gpu_mode) = patch.audiocpp_gpu_mode {
        match gpu_mode.as_str() {
            "auto" | "cpu" => cfg.audiocpp_gpu_mode = gpu_mode,
            other => return Err(format!("不支持的 audio.cpp 显卡加速模式：{other}")),
        }
    }

    save_config_atomic(&config_file_path(), &cfg)?;
    if let Some(settings_path) = acemusic_settings_path() {
        sync_acemusic_launch_settings(&settings_path, &cfg)?;
    }
    let snapshot = cfg.clone();
    drop(cfg);

    let needs_onboarding = *state.needs_onboarding.lock().unwrap();
    let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
    Ok(build_bootstrap_state(
        snapshot,
        needs_onboarding,
        is_ui_running,
    ))
}

#[tauri::command]
async fn probe_network(state: State<'_, AppState>) -> Result<NetworkProbeResult, String> {
    let (proxy, hf_mirror) = {
        let cfg = state.config.lock().unwrap();
        (cfg.http_proxy.clone(), cfg.hf_mirror)
    };
    tauri::async_runtime::spawn_blocking(move || {
        installer::probe_network_with_mirror(proxy.as_deref(), hf_mirror)
    })
    .await
    .map_err(|e| format!("网络探测任务异常：{e}"))?
}

#[tauri::command]
fn list_manual_downloads(state: State<'_, AppState>) -> Vec<model_hub::ManualDownloadEntry> {
    let cfg = state.config.lock().unwrap().clone();
    model_hub::manual_downloads(&cfg)
}

#[tauri::command]
fn list_partial_files(state: State<'_, AppState>) -> Vec<model_hub::PartialFileEntry> {
    let cfg = state.config.lock().unwrap().clone();
    model_hub::scan_partial_files(&cfg)
}

#[tauri::command]
fn discard_partial_file(path: String, state: State<'_, AppState>) -> Result<u64, String> {
    let cfg = state.config.lock().unwrap().clone();
    model_hub::discard_partial_file(&cfg, &path)
}

#[tauri::command]
async fn adopt_models_from_dir(
    path: String,
    state: State<'_, AppState>,
) -> Result<model_hub::AdoptReport, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        model_hub::adopt_local_weights(&cfg, std::path::Path::new(&path))
    })
    .await
    .map_err(|e| format!("导入本地模型任务异常：{e}"))?
}

#[tauri::command]
async fn install_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    if state.models_moving.load(Ordering::SeqCst) {
        return Err("正在迁移模型目录，请等待完成后再安装或更新引擎".to_string());
    }
    if state
        .installer_busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有引擎或模型安装任务正在进行中".to_string());
    }
    let _busy = MoveBusyGuard(&state.installer_busy);
    let cfg = state.config.lock().unwrap().clone();
    let cfg_clone = cfg.clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Stop running services and wait for ports to close before replacing the engine binary on Windows.
        let report = app_clone
            .state::<AppState>()
            .supervisor
            .lock()
            .unwrap()
            .stop_all_and_wait(&cfg_clone, Duration::from_secs(30));
        if !report.all_stopped() {
            return Err("后台服务尚未完全退出，请稍后重试或先在托盘彻底退出再更新引擎。".to_string());
        }
        installer::install_or_update_engine(&app_clone, &cfg_clone)
    })
    .await
    .map_err(|e| format!("引擎安装任务异常：{e}"))??;

    let latest_cfg = state.config.lock().unwrap().clone();
    let needs_onboarding = *state.needs_onboarding.lock().unwrap();
    let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
    Ok(build_bootstrap_state(
        latest_cfg,
        needs_onboarding,
        is_ui_running,
    ))
}

#[tauri::command]
async fn install_models(
    precision: Option<String>,
    model: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    if state.models_moving.load(Ordering::SeqCst) {
        return Err("正在迁移模型目录，请等待完成后再下载模型".to_string());
    }
    if state
        .installer_busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有引擎或模型安装任务正在进行中".to_string());
    }
    let _busy = MoveBusyGuard(&state.installer_busy);
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        installer::setup_runtime_and_models(&app, &cfg, precision.as_deref(), model.as_deref())
    })
    .await
    .map_err(|e| format!("模型安装任务异常：{e}"))??;

    let latest_cfg = state.config.lock().unwrap().clone();
    let needs_onboarding = *state.needs_onboarding.lock().unwrap();
    let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
    Ok(build_bootstrap_state(
        latest_cfg,
        needs_onboarding,
        is_ui_running,
    ))
}

#[tauri::command]
async fn clean_cache(state: State<'_, AppState>) -> Result<CleanCacheResult, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || diagnostics::clean_cache(&cfg))
        .await
        .map_err(|e| format!("清理缓存任务异常：{e}"))?
}

#[tauri::command]
async fn export_diagnostics(state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        diagnostics::export_diagnostics(&cfg).map(|p| p.display().to_string())
    })
    .await
    .map_err(|e| format!("导出诊断任务异常：{e}"))?
}

#[tauri::command]
fn get_launch_status(state: State<'_, AppState>) -> LaunchStatus {
    let cfg = state.config.lock().unwrap().clone();
    let mut st = state.launch_status.lock().unwrap().clone();
    if st.phase == "booting" || st.phase == "error" {
        st.log_lines = current_engine_log_lines(&cfg);
    }
    st
}

#[tauri::command]
fn prewarm_studio(app: AppHandle) {
    spawn_engine_prewarm(app);
}

#[tauri::command]
async fn launch_studio(app: AppHandle, _state: State<'_, AppState>) -> Result<String, String> {
    let cfg = _state.config.lock().unwrap().clone();
    let app_for_task = app.clone();
    let (url, needs_model_wake) = tauri::async_runtime::spawn_blocking(move || {
        let app_state = app_for_task.state::<AppState>();
        let mut sup = app_state.supervisor.lock().unwrap();
        sup.start_ui_shell(&cfg, |percent, title, detail| {
            // Do not regress progress if background prewarm already progressed further.
            let current = app_state.launch_status.lock().unwrap().clone();
            if current.phase != "booting" || percent > current.percent {
                set_launch_status(&app_for_task, "booting", percent, title, detail, None, None);
            }
        })
    })
    .await
    .map_err(|e| format!("启动服务任务异常：{e}"))??;

    if needs_model_wake {
        spawn_model_wake(app, url.clone());
    } else {
        set_launch_status(&app, "ready", 100, "推理引擎已就绪", "", Some(url.clone()), None);
    }
    Ok(url)
}

#[tauri::command]
fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    let dir = cfg.data_dir.ok_or_else(|| "尚未配置数据目录".to_string())?;
    platform::process::open_in_file_manager(&dir)
}

#[tauri::command]
fn open_output_dir(state: State<'_, AppState>) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    let dir = cfg
        .resolved_out_dir()
        .ok_or_else(|| "尚未配置作品输出目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建输出目录：{e}"))?;
    platform::process::open_in_file_manager(&dir)
}

#[tauri::command]
fn open_models_dir(state: State<'_, AppState>) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    let dir = cfg
        .resolved_models_dir()
        .ok_or_else(|| "尚未配置模型存放目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建模型目录：{e}"))?;
    platform::process::open_in_file_manager(&dir)
}

fn set_tray_update_tooltip(app: &AppHandle, version: &str) {
    if let Some(tray) = app.tray_by_id("main") {
        let tip = format!("Ace-Music-Studio (发现新版本 {version})");
        let _ = tray.set_tooltip(Some(tip));
    }
}

#[tauri::command]
fn get_pending_app_update(state: State<'_, AppState>) -> Option<AppUpdateInfo> {
    state.pending_app_update.lock().unwrap().clone()
}

#[tauri::command]
async fn check_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<AppUpdateInfo, String> {
    let cfg = state.config.lock().unwrap().clone();
    let info = tauri::async_runtime::spawn_blocking(move || updater::check_app_update(&cfg))
        .await
        .map_err(|e| format!("客户端更新检查任务异常：{e}"))??;

    if info.update_available {
        if let Some(ver) = &info.latest_version {
            set_tray_update_tooltip(&app, ver);
        }
        *state.pending_app_update.lock().unwrap() = Some(info.clone());
    } else {
        *state.pending_app_update.lock().unwrap() = None;
    }
    Ok(info)
}

#[tauri::command]
async fn install_app_update(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap().clone();
    let cached = state.pending_app_update.lock().unwrap().clone();
    let info = match cached {
        Some(i) if i.update_available => i,
        _ => {
            let cfg_check = cfg.clone();
            let fresh =
                tauri::async_runtime::spawn_blocking(move || updater::check_app_update(&cfg_check))
                    .await
                    .map_err(|e| format!("客户端更新检查任务异常：{e}"))??;
            if !fresh.update_available {
                return Err("当前已是最新版本。".to_string());
            }
            *state.pending_app_update.lock().unwrap() = Some(fresh.clone());
            fresh
        }
    };

    // Download & verify SHA-256 before stopping running services so failures leave Studio intact.
    let app_dl = app.clone();
    let cfg_dl = cfg.clone();
    let info_dl = info.clone();
    let installer_path = tauri::async_runtime::spawn_blocking(move || {
        updater::download_and_verify_update(&app_dl, &cfg_dl, &info_dl)
    })
    .await
    .map_err(|e| format!("下载更新任务异常：{e}"))??;

    // Wait for both backend and WebUI ports to release before launching the installer.
    let app_stop = app.clone();
    let cfg_stop = cfg.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        app_stop
            .state::<AppState>()
            .supervisor
            .lock()
            .unwrap()
            .stop_all_and_wait(&cfg_stop, Duration::from_secs(30))
    })
    .await
    .map_err(|e| format!("停止后台服务任务异常：{e}"))?;
    if !report.all_stopped() {
        let mut busy = Vec::new();
        if !report.backend_stopped {
            busy.push(format!("推理引擎端口 {}", cfg.backend_port));
        }
        if !report.ui_stopped {
            busy.push(format!("WebUI 端口 {}", cfg.ui_port));
        }
        return Err(format!(
            "安装包已下载并校验通过（{}），但后台服务尚未完全停止（仍占用：{}）。请先等待当前任务结束或彻底退出后台服务后重试，避免文件占用导致升级失败。",
            installer_path.display(),
            busy.join("、")
        ));
    }

    let kind = info.install_kind;
    updater::launch_verified_installer(&installer_path, kind)?;
    app.exit(0);
    Ok(installer_path.to_string_lossy().to_string())
}

fn start_update_bridge(app: AppHandle) -> Option<String> {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    let port = listener.local_addr().ok()?.port();
    let url = format!("http://127.0.0.1:{port}");

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || {
                let mut stream = stream;
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut raw = Vec::with_capacity(2048);
                let mut chunk = [0u8; 2048];
                let mut header_end: Option<usize> = None;
                let mut content_len: usize = 0;
                loop {
                    match stream.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            raw.extend_from_slice(&chunk[..n]);
                            if header_end.is_none() {
                                if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                                    header_end = Some(pos + 4);
                                    let hdr = String::from_utf8_lossy(&raw[..pos]);
                                    for line in hdr.lines() {
                                        if let Some((k, v)) = line.split_once(':') {
                                            if k.trim().eq_ignore_ascii_case("content-length") {
                                                content_len = v.trim().parse::<usize>().unwrap_or(0).min(65536);
                                            }
                                        }
                                    }
                                }
                            }
                            if let Some(hend) = header_end {
                                if raw.len() >= hend + content_len {
                                    break;
                                }
                            }
                            if raw.len() >= 65536 {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                if raw.is_empty() {
                    return;
                }
                let req = String::from_utf8_lossy(&raw);
                let first_line = req.lines().next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let raw_target = parts.next().unwrap_or("");
                let (path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));
                let req_body = header_end
                    .and_then(|hend| raw.get(hend..raw.len().min(hend + content_len)))
                    .map(|b| String::from_utf8_lossy(b).into_owned())
                    .unwrap_or_default();
                let req_body = req_body.as_str();

                let (status, body) = match (method, path) {
                    ("GET", "/check") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        match updater::check_app_update(&cfg) {
                            Ok(info) => {
                                if info.update_available {
                                    if let Some(ver) = &info.latest_version {
                                        set_tray_update_tooltip(&app, ver);
                                    }
                                    *state.pending_app_update.lock().unwrap() = Some(info.clone());
                                } else {
                                    *state.pending_app_update.lock().unwrap() = None;
                                }
                                (
                                    "200 OK",
                                    serde_json::to_string(&info)
                                        .unwrap_or_else(|_| "{}".to_string()),
                                )
                            }
                            Err(err) => (
                                "502 Bad Gateway",
                                serde_json::json!({ "error": err }).to_string(),
                            ),
                        }
                    }
                    ("POST", "/install") => {
                        let has_update = app
                            .state::<AppState>()
                            .pending_app_update
                            .lock()
                            .unwrap()
                            .as_ref()
                            .is_some_and(|i| i.update_available);
                        if !has_update {
                            (
                                "400 Bad Request",
                                serde_json::json!({ "error": "请先检查更新并确认有新版本。" }).to_string(),
                            )
                        } else {
                            tray::open_settings_view_with_hash(&app, "settings-install");
                            (
                                "200 OK",
                                serde_json::json!({ "ok": true }).to_string(),
                            )
                        }
                    }
                    ("POST", "/open-release") => {
                        let release_url = app
                            .state::<AppState>()
                            .pending_app_update
                            .lock()
                            .unwrap()
                            .as_ref()
                            .map(|i| i.release_url.clone())
                            .unwrap_or_else(updater::releases_page_url);
                        match platform::process::open_external_url(&release_url) {
                            Ok(()) => ("200 OK", serde_json::json!({ "ok": true }).to_string()),
                            Err(err) => (
                                "500 Internal Server Error",
                                serde_json::json!({ "error": err }).to_string(),
                            ),
                        }
                    }
                    ("GET", "/audiocpp/status") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let status = state.audiocpp.status(&cfg);
                        (
                            "200 OK",
                            serde_json::to_string(&status).unwrap_or_else(|_| "{}".to_string()),
                        )
                    }
                    ("POST", "/audiocpp/install") => {
                        let state = app.state::<AppState>();
                        if state.models_moving.load(Ordering::SeqCst) {
                            (
                                "409 Conflict",
                                serde_json::json!({ "error": "正在迁移模型目录，请等待完成后再下载模型" }).to_string(),
                            )
                        } else {
                            let cfg = state.config.lock().unwrap().clone();
                            let model_id = serde_json::from_str::<serde_json::Value>(req_body)
                                .ok()
                                .and_then(|v| v.get("model_id").and_then(|m| m.as_str()).map(String::from));
                            match state.audiocpp.start_install(cfg, model_id) {
                                Ok(()) => ("200 OK", serde_json::json!({ "ok": true }).to_string()),
                                Err(err) => (
                                    "409 Conflict",
                                    serde_json::json!({ "error": err }).to_string(),
                                ),
                            }
                        }
                    }
                    ("POST", "/audiocpp/cancel") => {
                        app.state::<AppState>().audiocpp.cancel_current();
                        ("200 OK", serde_json::json!({ "ok": true }).to_string())
                    }
                    ("GET", "/launch/status") => {
                        let st = app.state::<AppState>().launch_status.lock().unwrap().clone();
                        (
                            "200 OK",
                            serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string()),
                        )
                    }
                    ("POST", "/navigate/launcher") => {
                        tray::open_settings_view(&app);
                        ("200 OK", serde_json::json!({ "ok": true }).to_string())
                    }
                    ("GET", "/engine/status") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let eng = state.supervisor.lock().unwrap().engine_state(&cfg);
                        ("200 OK", serde_json::json!({ "state": eng }).to_string())
                    }
                    ("GET", "/models/precisions") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let check = supervisor::ServiceSupervisor::inspect(&cfg);
                        (
                            "200 OK",
                            serde_json::json!({ "precisions": check.lm_precisions }).to_string(),
                        )
                    }
                    ("GET", "/models/hub") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let include_picture = query_str.contains("include_picture=1");
                        let refresh = query_str.contains("refresh=1");
                        let active = acemusic_settings_path()
                            .map(|p| read_active_model(&p))
                            .unwrap_or_else(|| "flash".to_string());
                        let snap = state.model_hub.snapshot(&cfg, &state.audiocpp, &active, include_picture, refresh);
                        (
                            "200 OK",
                            serde_json::to_string(&snap).unwrap_or_else(|_| "{}".to_string()),
                        )
                    }
                    ("GET", "/models/hub/picture") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let refresh = query_str.contains("refresh=1");
                        match state.model_hub.picture_catalog(&cfg, refresh) {
                            Some(val) => (
                                "200 OK",
                                serde_json::to_string(&val).unwrap_or_else(|_| "{}".to_string()),
                            ),
                            None => (
                                "503 Service Unavailable",
                                serde_json::json!({ "error": "无法读取本地图像/视频模型列表，请确认推理引擎已安装" }).to_string(),
                            ),
                        }
                    }
                    ("GET", "/models/hub/loras") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let refresh = query_str.contains("refresh=1");
                        let catalog = state.model_hub.lora_catalog(&cfg, refresh);
                        (
                            "200 OK",
                            serde_json::to_string(&catalog).unwrap_or_else(|_| "{}".to_string()),
                        )
                    }
                    ("GET", "/models/hub/manual") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let items = model_hub::manual_downloads(&cfg);
                        (
                            "200 OK",
                            serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string()),
                        )
                    }
                    ("GET", "/models/hub/partials") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let items = model_hub::scan_partial_files(&cfg);
                        (
                            "200 OK",
                            serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string()),
                        )
                    }
                    ("POST", "/models/hub/partials/discard") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let target = serde_json::from_str::<serde_json::Value>(req_body)
                            .ok()
                            .and_then(|v| v.get("path").and_then(|s| s.as_str()).map(str::to_string))
                            .unwrap_or_default();
                        match model_hub::discard_partial_file(&cfg, &target) {
                            Ok(freed) => ("200 OK", serde_json::json!({ "ok": true, "freed_bytes": freed }).to_string()),
                            Err(err) => ("400 Bad Request", serde_json::json!({ "error": err }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/adopt") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let folder = serde_json::from_str::<serde_json::Value>(req_body)
                            .ok()
                            .and_then(|v| v.get("path").and_then(|s| s.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string));
                        match folder {
                            Some(p) => match model_hub::adopt_local_weights(&cfg, std::path::Path::new(&p)) {
                                Ok(report) => ("200 OK", serde_json::to_string(&report).unwrap_or_else(|_| "{}".to_string())),
                                Err(err) => ("400 Bad Request", serde_json::json!({ "error": err }).to_string()),
                            },
                            None => ("400 Bad Request", serde_json::json!({ "error": "请提供要扫描导入的本地目录路径 path" }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/install") => {
                        let state = app.state::<AppState>();
                        if state.models_moving.load(Ordering::SeqCst) {
                            (
                                "409 Conflict",
                                serde_json::json!({ "error": "正在迁移模型目录，请等待完成后再下载模型" }).to_string(),
                            )
                        } else {
                            let cfg = state.config.lock().unwrap().clone();
                            match serde_json::from_str::<model_hub::HubInstallRequest>(req_body) {
                                Ok(install_req) => {
                                    match state.model_hub.enqueue_install(app.clone(), cfg, install_req, &state.audiocpp) {
                                        Ok(()) => ("200 OK", serde_json::json!({ "ok": true }).to_string()),
                                        Err(err) => ("409 Conflict", serde_json::json!({ "error": err }).to_string()),
                                    }
                                }
                                Err(e) => ("400 Bad Request", serde_json::json!({ "error": format!("参数无效：{e}") }).to_string()),
                            }
                        }
                    }
                    ("GET", "/models/hub/catalog") => {
                        let state = app.state::<AppState>();
                        let st = state.catalog.state();
                        ("200 OK", serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string()))
                    }
                    ("POST", "/models/hub/catalog/refresh") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        match state.catalog.refresh(&cfg) {
                            Ok(st) => ("200 OK", serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string())),
                            Err(err) => ("502 Bad Gateway", serde_json::json!({ "error": err, "state": state.catalog.state() }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/catalog/apply") => {
                        let state = app.state::<AppState>();
                        let seq = serde_json::from_str::<serde_json::Value>(req_body)
                            .ok()
                            .and_then(|v| v.get("sequence").and_then(|s| s.as_u64()))
                            .unwrap_or(0);
                        match state.catalog.accept_pending(seq, &catalog::default_catalog_dir()) {
                            Ok(st) => ("200 OK", serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string())),
                            Err(err) => ("409 Conflict", serde_json::json!({ "error": err }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/catalog/skip") => {
                        let state = app.state::<AppState>();
                        let seq = serde_json::from_str::<serde_json::Value>(req_body)
                            .ok()
                            .and_then(|v| v.get("sequence").and_then(|s| s.as_u64()))
                            .unwrap_or(0);
                        match state.catalog.skip_sequence(seq, &catalog::default_catalog_dir()) {
                            Ok(st) => ("200 OK", serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string())),
                            Err(err) => ("400 Bad Request", serde_json::json!({ "error": err }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/catalog/reset") => {
                        let state = app.state::<AppState>();
                        match state.catalog.reset_to_builtin(&catalog::default_catalog_dir()) {
                            Ok(st) => ("200 OK", serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string())),
                            Err(err) => ("500 Internal Server Error", serde_json::json!({ "error": err }).to_string()),
                        }
                    }
                    ("GET", "/models/hub/loras/installed") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let items = cfg
                            .resolved_models_dir()
                            .map(|md| adapters::list_installed_adapters(&md.join("loras")))
                            .unwrap_or_default();
                        ("200 OK", serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string()))
                    }
                    ("GET", "/models/hub/storage") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let flags = model_storage::ActiveDownloadFlags {
                            audiocpp_active: state.audiocpp.status(&cfg).job.active,
                            hub_active: state.model_hub.is_busy(),
                            installer_active: state.installer_busy.load(Ordering::SeqCst),
                        };
                        let active = model_storage::collect_active_downloads(&cfg, flags);
                        let bd = model_storage::inspect_storage_breakdown(&cfg, active);
                        ("200 OK", serde_json::to_string(&bd).unwrap_or_else(|_| "{}".to_string()))
                    }
                    ("POST", "/models/hub/cancel") => {
                        let state = app.state::<AppState>();
                        state.model_hub.cancel_current(&state.audiocpp);
                        ("200 OK", serde_json::json!({ "ok": true }).to_string())
                    }
                    ("POST", "/models/hub/delete") => {
                        let state = app.state::<AppState>();
                        let cfg = state.config.lock().unwrap().clone();
                        let active = acemusic_settings_path()
                            .map(|p| read_active_model(&p))
                            .unwrap_or_else(|| "flash".to_string());
                        match serde_json::from_str::<model_hub::HubDeleteRequest>(req_body) {
                            Ok(del_req) => match state.model_hub.delete_item(&cfg, &active, &del_req) {
                                Ok(freed) => {
                                    state.model_hub.invalidate_picture_cache();
                                    ("200 OK", serde_json::json!({ "ok": true, "freed_bytes": freed }).to_string())
                                }
                                Err(err) => ("409 Conflict", serde_json::json!({ "error": err }).to_string()),
                            },
                            Err(e) => ("400 Bad Request", serde_json::json!({ "error": format!("参数无效：{e}") }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/source") => {
                        let state = app.state::<AppState>();
                        let parsed = serde_json::from_str::<serde_json::Value>(req_body).ok();
                        let src = parsed
                            .as_ref()
                            .and_then(|v| v.get("model_source").and_then(|s| s.as_str()))
                            .unwrap_or("");
                        match src {
                            "auto" | "modelscope" | "huggingface" => {
                                let mut cfg = state.config.lock().unwrap();
                                cfg.model_source = src.to_string();
                                let res = save_config_atomic(&config_file_path(), &cfg);
                                drop(cfg);
                                match res {
                                    Ok(()) => ("200 OK", serde_json::json!({ "ok": true, "model_source": src }).to_string()),
                                    Err(err) => ("500 Internal Server Error", serde_json::json!({ "error": err }).to_string()),
                                }
                            }
                            _ => ("400 Bad Request", serde_json::json!({ "error": "不支持的下载源" }).to_string()),
                        }
                    }
                    ("POST", "/models/hub/switch") => {
                        let state = app.state::<AppState>();
                        if state.model_waking.load(Ordering::SeqCst) {
                            (
                                "409 Conflict",
                                serde_json::json!({ "error": "推理引擎正在加载模型到显存，请等待加载完成后再切换" }).to_string(),
                            )
                        } else {
                            let parsed = serde_json::from_str::<serde_json::Value>(req_body).ok();
                            let target = parsed
                                .as_ref()
                                .and_then(|v| v.get("model").and_then(|s| s.as_str()))
                                .map(str::trim)
                                .unwrap_or("")
                                .to_string();
                            if !matches!(target.as_str(), "flash" | "yue2" | "ace-step-1.5" | "ace-step-1.0") {
                                ("400 Bad Request", serde_json::json!({ "error": format!("不支持的模型：{target}") }).to_string())
                            } else {
                                let overrides = parsed
                                    .as_ref()
                                    .and_then(|v| v.get("launch").and_then(|o| o.as_object()));
                                let settings_path = match acemusic_settings_path() {
                                    Some(p) => p,
                                    None => return,
                                };
                                let cfg_after = {
                                    let mut cfg_guard = state.config.lock().unwrap();
                                    let mut doc: serde_json::Value = if settings_path.is_file() {
                                        std::fs::read_to_string(&settings_path)
                                            .ok()
                                            .and_then(|r| serde_json::from_str(&r).ok())
                                            .unwrap_or_else(|| serde_json::json!({}))
                                    } else {
                                        serde_json::json!({})
                                    };
                                    model_hub::transition_launch_settings(&mut cfg_guard, &mut doc, &target, overrides);
                                    if let Err(err) = write_json_atomic(&settings_path, &doc) {
                                        let _ = stream.write_all(format!("HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\n\r\n{{\"error\":{}}}", serde_json::json!(err)).as_bytes());
                                        return;
                                    }
                                    let _ = save_config_atomic(&config_file_path(), &cfg_guard);
                                    cfg_guard.clone()
                                };
                                let stopped = state.supervisor.lock().unwrap().stop_backend_only(&cfg_after, Duration::from_secs(20));
                                if !stopped {
                                    (
                                        "409 Conflict",
                                        serde_json::json!({ "error": "旧推理引擎未能及时释放端口，请稍后重试" }).to_string(),
                                    )
                                } else {
                                    match state.supervisor.lock().unwrap().start_cold_engine_only(&cfg_after, &target) {
                                        Ok(log_offset) => {
                                            let mut status_payload = serde_json::json!({
                                                "ok": true,
                                                "active_model": target,
                                                "log_offset": log_offset,
                                                "state": "sleeping",
                                            });
                                            if cfg_after.model_load_mode == "resident" {
                                                spawn_model_wake(app.clone(), cfg_after.ui_url());
                                                status_payload["state"] = serde_json::json!("booting");
                                            } else {
                                                set_launch_status(
                                                    &app,
                                                    "ready",
                                                    100,
                                                    "按需加载已就绪",
                                                    "",
                                                    Some(cfg_after.ui_url()),
                                                    None,
                                                );
                                            }
                                            ("200 OK", status_payload.to_string())
                                        }
                                        Err(err) => (
                                            "500 Internal Server Error",
                                            serde_json::json!({ "error": err }).to_string(),
                                        ),
                                    }
                                }
                            }
                        }
                    }
                    ("POST", "/engine/wake") => {
                        let state = app.state::<AppState>();
                        if state.launch_status.lock().unwrap().phase == "booting" {
                            // Wait for in-flight wake/prewarm instead of double-waking.
                            let start = std::time::Instant::now();
                            loop {
                                let st = state.launch_status.lock().unwrap().clone();
                                if st.phase == "ready" {
                                    break ("200 OK", serde_json::json!({ "ok": true, "state": "running" }).to_string());
                                }
                                if st.phase == "error" {
                                    break (
                                        "500 Internal Server Error",
                                        serde_json::json!({ "error": st.detail }).to_string(),
                                    );
                                }
                                if start.elapsed() >= supervisor::MODEL_WAKE_TIMEOUT {
                                    break (
                                        "504 Gateway Timeout",
                                        serde_json::json!({ "error": "等待模型加载超时" }).to_string(),
                                    );
                                }
                                std::thread::sleep(Duration::from_millis(250));
                            }
                        } else {
                            let cfg = state.config.lock().unwrap().clone();
                            let ui_url = state
                                .launch_status
                                .lock()
                                .unwrap()
                                .ui_url
                                .clone()
                                .or_else(|| Some(cfg.ui_url()));
                            if state.supervisor.lock().unwrap().engine_state(&cfg) == "running" {
                                ("200 OK", serde_json::json!({ "ok": true, "state": "running" }).to_string())
                            } else {
                                set_launch_status(
                                    &app,
                                    "booting",
                                    35,
                                    "正在加载推理模型到显存",
                                    "按需加载中，完成后自动开始生成...",
                                    ui_url.clone(),
                                    Some(supervisor::normal_eta_secs(cfg.last_startup_secs)),
                                );
                                let app_cb = app.clone();
                                let url_cb = ui_url.clone();
                                match supervisor::wake_engine_unlocked(
                                    &state.supervisor,
                                    &cfg,
                                    |pct, title, detail, eta| {
                                        set_launch_status(
                                            &app_cb,
                                            "booting",
                                            pct,
                                            title,
                                            detail,
                                            url_cb.clone(),
                                            eta,
                                        );
                                    },
                                ) {
                                    Ok(_) => {
                                        set_launch_status(
                                            &app,
                                            "ready",
                                            100,
                                            "推理引擎已就绪",
                                            "",
                                            ui_url,
                                            None,
                                        );
                                        ("200 OK", serde_json::json!({ "ok": true, "state": "running" }).to_string())
                                    }
                                    Err(err) => {
                                        set_launch_status(
                                            &app,
                                            "error",
                                            0,
                                            "推理引擎加载失败",
                                            err.clone(),
                                            ui_url,
                                            None,
                                        );
                                        (
                                            "500 Internal Server Error",
                                            serde_json::json!({ "error": err }).to_string(),
                                        )
                                    }
                                }
                            }
                        }
                    }
                    ("POST", "/engine/sleep") => {
                        let state = app.state::<AppState>();
                        if state.launch_status.lock().unwrap().phase == "booting" {
                            (
                                "409 Conflict",
                                serde_json::json!({ "ok": false, "error": "引擎正在启动中，请稍候再释放显存" }).to_string(),
                            )
                        } else {
                            let cfg = state.config.lock().unwrap().clone();
                            let mut sup = state.supervisor.lock().unwrap();
                            let stopped = sup.stop_backend_only(&cfg, Duration::from_secs(20));
                            sup.set_engine_sleeping(true);
                            (
                                "200 OK",
                                serde_json::json!({ "ok": true, "stopped": stopped, "state": "sleeping" }).to_string(),
                            )
                        }
                    }
                    _ => (
                        "404 Not Found",
                        serde_json::json!({ "error": "Not found" }).to_string(),
                    ),
                };

                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            });
        }
    });

    Some(url)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    platform::process::open_external_url(&url)
}

#[tauri::command]
fn quit_and_release_vram(app: AppHandle, state: State<'_, AppState>) {
    let cfg = state.config.lock().unwrap().clone();
    state.supervisor.lock().unwrap().stop_all(&cfg);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let (mut cfg, needs_onboarding) = load_or_bootstrap_config();
    if let Some(settings_path) = acemusic_settings_path() {
        if import_acemusic_launch_settings(&settings_path, &mut cfg) && !needs_onboarding {
            let _ = save_config_atomic(&config_file_path(), &cfg);
        }
    }

    let catalog_store = catalog::CatalogStore::new();
    let _ = catalog_store.load_cached(&catalog::default_catalog_dir());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            config: Mutex::new(cfg.clone()),
            supervisor: Mutex::new(ServiceSupervisor::default()),
            needs_onboarding: Mutex::new(needs_onboarding),
            pending_app_update: Mutex::new(None),
            audiocpp: audiocpp::AudioCppManager::default(),
            model_hub: model_hub::ModelHubManager::default(),
            catalog: catalog_store,
            launch_status: Mutex::new(LaunchStatus::default()),
            models_moving: AtomicBool::new(false),
            installer_busy: AtomicBool::new(false),
            model_waking: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            get_deferred_state,
            set_data_dir,
            set_models_dir,
            set_active_model,
            update_settings,
            probe_network,
            list_manual_downloads,
            list_partial_files,
            discard_partial_file,
            adopt_models_from_dir,
            check_app_update,
            get_pending_app_update,
            install_app_update,
            open_external_url,
            install_models,
            install_engine,
            clean_cache,
            export_diagnostics,
            get_launch_status,
            prewarm_studio,
            launch_studio,
            open_data_dir,
            open_models_dir,
            open_output_dir,
            quit_and_release_vram
        ])
        .setup(move |app| {
            if let Ok(res_dir) = app.path().resource_dir() {
                platform::paths::set_resource_dir(res_dir);
            }
            tray::setup_tray(app.handle())?;

            if let Some(bridge_url) = start_update_bridge(app.handle().clone()) {
                app.state::<AppState>()
                    .supervisor
                    .lock()
                    .unwrap()
                    .set_update_bridge_url(bridge_url);
            }

            // Silent background update check on startup; notifies only when a newer version exists.
            let handle = app.handle().clone();
            let startup_cfg = cfg.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                if let Ok(info) = updater::check_app_update(&startup_cfg) {
                    if info.update_available {
                        if let Some(ver) = &info.latest_version {
                            set_tray_update_tooltip(&handle, ver);
                        }
                        let state = handle.state::<AppState>();
                        *state.pending_app_update.lock().unwrap() = Some(info.clone());
                        let _ = handle.emit("app-update-available", info);
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let close_to_tray = state.config.lock().unwrap().close_to_tray;
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    let cfg = state.config.lock().unwrap().clone();
                    state.supervisor.lock().unwrap().stop_all(&cfg);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Ace-Music-Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_acemusic_settings_updates_models_and_sheetsage2() {
        let base = std::env::temp_dir().join(format!("ace_sync_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let new_models = base.join("models");
        let sheetsage = new_models.join("sheetsage2");
        std::fs::create_dir_all(&sheetsage).unwrap();
        std::fs::write(sheetsage.join("ready"), "ready").unwrap();

        let settings = base.join("settings.json");
        std::fs::write(
            &settings,
            r#"{"models":"F:\\old\\models","sheetsage2":"F:\\old\\models\\sheetsage2","onboarded":true}"#,
        )
        .unwrap();

        sync_acemusic_settings_file(&settings, &new_models).unwrap();
        let out: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(out["models"], new_models.display().to_string());
        assert_eq!(out["sheetsage2"], sheetsage.display().to_string());
        assert_eq!(out["onboarded"], true);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn sync_acemusic_launch_settings_writes_manual_and_auto() {
        let base = std::env::temp_dir().join(format!("ace_launch_sync_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let settings = base.join("settings.json");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(
            &settings,
            r#"{"models":"K:\\models","launch":{"mode":"auto","loop_depth":2,"model":"flash"},"onboarded":true}"#,
        )
        .unwrap();

        let mut cfg = StudioConfig::default();
        cfg.launch_mode = "manual".to_string();
        cfg.lm_precision = Some("bf16".to_string());
        cfg.staged = true;
        cfg.low_vram = true;
        cfg.audio_vram_gib = Some("4.5".to_string());
        cfg.split_vocab = true;
        cfg.decoder_half = false;
        cfg.gpu_memory_utilization = Some("0.35".to_string());
        cfg.kv_cache_memory_mib = Some(512);

        sync_acemusic_launch_settings(&settings, &cfg).unwrap();
        let out: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(out["models"], "K:\\models");
        assert_eq!(out["onboarded"], true);
        assert_eq!(out["launch"]["mode"], "manual");
        assert_eq!(out["launch"]["model"], "flash");
        assert_eq!(out["launch"]["loop_depth"], 2);
        assert_eq!(out["launch"]["precision"], "bf16");
        assert_eq!(out["launch"]["staged"], true);
        assert_eq!(out["launch"]["low_vram"], true);
        assert_eq!(out["launch"]["audio_vram_gib"], 4.5);
        assert_eq!(out["launch"]["split_vocab"], true);
        assert_eq!(out["launch"]["decoder_half"], false);
        assert_eq!(out["launch"]["gpu_memory_utilization"], 0.35);
        assert_eq!(out["launch"]["kv_cache_memory_bytes"], 512 * 1024 * 1024);

        cfg.launch_mode = "auto".to_string();
        sync_acemusic_launch_settings(&settings, &cfg).unwrap();
        let out_auto: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(out_auto["launch"]["mode"], "auto");
        assert_eq!(out_auto["launch"]["model"], "flash");
        assert!(out_auto["launch"].get("precision").is_none());
        assert!(out_auto["launch"].get("staged").is_none());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_acemusic_launch_settings_syncs_webui_changes_back() {
        let base = std::env::temp_dir().join(format!("ace_launch_import_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let settings = base.join("settings.json");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(
            &settings,
            r#"{
                "launch": {
                    "mode": "manual",
                    "precision": "bf16",
                    "staged": false,
                    "low_vram": true,
                    "audio_vram_gib": 4.5,
                    "split_vocab": true,
                    "decoder_half": true,
                    "gpu_memory_utilization": 0.4,
                    "kv_cache_memory_bytes": 536870912
                }
            }"#,
        )
        .unwrap();

        let mut cfg = StudioConfig::default();
        assert!(import_acemusic_launch_settings(&settings, &mut cfg));
        assert_eq!(cfg.launch_mode, "manual");
        assert_eq!(cfg.lm_precision.as_deref(), Some("bf16"));
        assert!(!cfg.staged);
        assert!(cfg.low_vram);
        assert_eq!(cfg.audio_vram_gib.as_deref(), Some("4.5"));
        assert!(cfg.split_vocab);
        assert!(cfg.decoder_half);
        assert_eq!(cfg.gpu_memory_utilization.as_deref(), Some("0.4"));
        assert_eq!(cfg.kv_cache_memory_mib, Some(512));
        // Second import with identical content is a no-op.
        assert!(!import_acemusic_launch_settings(&settings, &mut cfg));

        let _ = std::fs::remove_dir_all(&base);
    }
}
