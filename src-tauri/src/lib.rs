pub mod config;
pub mod platform;
pub mod supervisor;
pub mod tray;

use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WindowEvent};

use config::{config_file_path, load_or_bootstrap_config, save_config_atomic, StudioConfig};
use supervisor::{EnvironmentCheck, ServiceSupervisor};

pub struct AppState {
    pub config: Mutex<StudioConfig>,
    pub supervisor: Mutex<ServiceSupervisor>,
    pub needs_onboarding: Mutex<bool>,
}

#[derive(Debug, Serialize)]
pub struct BootstrapState {
    pub os: platform::TargetOs,
    pub arch: platform::TargetArch,
    pub needs_onboarding: bool,
    pub config: StudioConfig,
    pub check: EnvironmentCheck,
}

#[tauri::command]
fn get_bootstrap_state(state: State<'_, AppState>) -> BootstrapState {
    let cfg = state.config.lock().unwrap().clone();
    let needs_onboarding = *state.needs_onboarding.lock().unwrap();
    let check = ServiceSupervisor::inspect(&cfg);
    BootstrapState {
        os: platform::current_os(),
        arch: platform::current_arch(),
        needs_onboarding,
        config: cfg,
        check,
    }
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

    Ok(BootstrapState {
        os: platform::current_os(),
        arch: platform::current_arch(),
        needs_onboarding: false,
        check: ServiceSupervisor::inspect(&snapshot),
        config: snapshot,
    })
}

#[tauri::command]
fn launch_studio(state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap().clone();
    let mut sup = state.supervisor.lock().unwrap();
    sup.start_services(&cfg)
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
            launch_studio,
            open_data_dir,
            open_output_dir,
            quit_and_release_vram
        ])
        .setup(|app| {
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
