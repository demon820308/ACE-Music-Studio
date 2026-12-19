pub mod config;
pub mod diagnostics;
pub mod installer;
pub mod menu_text;
pub mod platform;
pub mod supervisor;
pub mod tray;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

use config::{config_file_path, load_or_bootstrap_config, save_config_atomic, StudioConfig};
use diagnostics::{CacheStats, CleanCacheResult};
use installer::{EngineUpdateInfo, NetworkProbeResult};
use platform::system::PathHealth;
use supervisor::{EnvironmentCheck, ServiceSupervisor};

pub struct AppState {
    pub config: Mutex<StudioConfig>,
    pub supervisor: Mutex<ServiceSupervisor>,
    pub needs_onboarding: Mutex<bool>,
}

#[derive(Debug, Serialize)]
pub struct BootstrapState {
    pub app_version: String,
    pub os: platform::TargetOs,
    pub arch: platform::TargetArch,
    pub needs_onboarding: bool,
    pub is_ui_running: bool,
    pub engine_version: Option<String>,
    pub path_health: Option<PathHealth>,
    pub cache_stats: CacheStats,
    pub config: StudioConfig,
    pub check: EnvironmentCheck,
}

#[derive(Debug, Deserialize)]
pub struct SettingsPatch {
    pub model_source: Option<String>,
    pub http_proxy: Option<String>,
    pub audio_vram_gib: Option<String>,
    pub backend_port: Option<u16>,
    pub ui_port: Option<u16>,
    pub close_to_tray: Option<bool>,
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
    let cache_stats = diagnostics::inspect_cache(&cfg);
    let engine_version = diagnostics::read_local_engine_version(&cfg);
    BootstrapState {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: platform::current_os(),
        arch: platform::current_arch(),
        needs_onboarding,
        is_ui_running,
        engine_version,
        path_health,
        cache_stats,
        config: cfg,
        check,
    }
}

#[tauri::command]
async fn get_bootstrap_state(app: AppHandle) -> Result<BootstrapState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let cfg = state.config.lock().unwrap().clone();
        let needs_onboarding = *state.needs_onboarding.lock().unwrap();
        let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
        build_bootstrap_state(cfg, needs_onboarding, is_ui_running)
    })
    .await
    .map_err(|e| format!("读取状态任务异常：{e}"))
}

#[tauri::command]
fn set_data_dir(path: String, state: State<'_, AppState>) -> Result<BootstrapState, String> {
    let dir = PathBuf::from(path.trim());
    if dir.as_os_str().is_empty() {
        return Err("目录路径不能为空".to_string());
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法访问或创建目录：{e}"))?;

    let mut cfg = state.config.lock().unwrap();
    cfg.data_dir = Some(dir.clone());
    cfg.models_dir = None;
    cfg.out_dir = None;

    // Import legacy config.env read-only if the selected directory already has one.
    let legacy_env = dir.join("config.env");
    if let Ok(raw) = std::fs::read_to_string(&legacy_env) {
        config::apply_legacy_config_env(&mut cfg, &raw);
    }

    save_config_atomic(&config_file_path(), &cfg)?;
    *state.needs_onboarding.lock().unwrap() = false;

    let snapshot = cfg.clone();
    drop(cfg);
    let is_ui_running = state.supervisor.lock().unwrap().is_ui_alive();
    Ok(build_bootstrap_state(snapshot, false, is_ui_running))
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

    let next_backend = patch.backend_port.unwrap_or(cfg.backend_port);
    let next_ui = patch.ui_port.unwrap_or(cfg.ui_port);
    if next_backend < 1024 || next_ui < 1024 {
        return Err("端口号需在 1024 ~ 65535 之间".to_string());
    }
    if next_backend == next_ui {
        return Err("推理后端端口与 WebUI 端口不能相同".to_string());
    }
    cfg.backend_port = next_backend;
    cfg.ui_port = next_ui;

    if let Some(tray_close) = patch.close_to_tray {
        cfg.close_to_tray = tray_close;
    }

    save_config_atomic(&config_file_path(), &cfg)?;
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
    let proxy = state.config.lock().unwrap().http_proxy.clone();
    tauri::async_runtime::spawn_blocking(move || installer::probe_network(proxy.as_deref()))
        .await
        .map_err(|e| format!("网络探测任务异常：{e}"))?
}

#[tauri::command]
async fn check_engine_update(state: State<'_, AppState>) -> Result<EngineUpdateInfo, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || installer::check_engine_update(&cfg))
        .await
        .map_err(|e| format!("版本检查任务异常：{e}"))?
}

#[tauri::command]
async fn install_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    let cfg = state.config.lock().unwrap().clone();
    let cfg_clone = cfg.clone();
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Stop running services before replacing the engine binary on Windows.
        app_clone
            .state::<AppState>()
            .supervisor
            .lock()
            .unwrap()
            .stop_all(&cfg_clone);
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
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapState, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        installer::setup_runtime_and_models(&app, &cfg, precision.as_deref())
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
async fn launch_studio(app: AppHandle, _state: State<'_, AppState>) -> Result<String, String> {
    let cfg = _state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let app_state = app.state::<AppState>();
        let mut sup = app_state.supervisor.lock().unwrap();
        sup.start_services(&cfg, |percent, title, detail| {
            let _ = app.emit(
                "launch-progress",
                serde_json::json!({
                    "percent": percent,
                    "title": title,
                    "detail": detail,
                }),
            );
        })
    })
    .await
    .map_err(|e| format!("启动服务任务异常：{e}"))?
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
fn quit_and_release_vram(app: AppHandle, state: State<'_, AppState>) {
    let cfg = state.config.lock().unwrap().clone();
    state.supervisor.lock().unwrap().stop_all(&cfg);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let (cfg, needs_onboarding) = load_or_bootstrap_config();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            config: Mutex::new(cfg),
            supervisor: Mutex::new(ServiceSupervisor::default()),
            needs_onboarding: Mutex::new(needs_onboarding),
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            set_data_dir,
            update_settings,
            probe_network,
            check_engine_update,
            install_engine,
            install_models,
            clean_cache,
            export_diagnostics,
            launch_studio,
            open_data_dir,
            open_output_dir,
            quit_and_release_vram
        ])
        .setup(|app| {
            if let Ok(res_dir) = app.path().resource_dir() {
                platform::paths::set_resource_dir(res_dir);
            }
            tray::setup_tray(app.handle())?;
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
        .expect("error while running ACE Music Studio");
}
