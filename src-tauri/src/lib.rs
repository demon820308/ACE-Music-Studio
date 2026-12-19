pub mod config;
pub mod diagnostics;
pub mod installer;
pub mod menu_text;
pub mod platform;
pub mod supervisor;
pub mod tray;
pub mod updater;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

use config::{config_file_path, load_or_bootstrap_config, save_config_atomic, StudioConfig};
use diagnostics::{CacheStats, CleanCacheResult};
use installer::NetworkProbeResult;
use platform::system::PathHealth;
use supervisor::{EnvironmentCheck, ServiceSupervisor};
use updater::AppUpdateInfo;

pub struct AppState {
    pub config: Mutex<StudioConfig>,
    pub supervisor: Mutex<ServiceSupervisor>,
    pub needs_onboarding: Mutex<bool>,
    pub pending_app_update: Mutex<Option<AppUpdateInfo>>,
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
                let mut buf = [0u8; 2048];
                let n = match stream.read(&mut buf) {
                    Ok(n) if n > 0 => n,
                    _ => return,
                };
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let path = parts.next().unwrap_or("").split('?').next().unwrap_or("");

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
    let (cfg, needs_onboarding) = load_or_bootstrap_config();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            config: Mutex::new(cfg.clone()),
            supervisor: Mutex::new(ServiceSupervisor::default()),
            needs_onboarding: Mutex::new(needs_onboarding),
            pending_app_update: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            set_data_dir,
            update_settings,
            probe_network,
            check_app_update,
            get_pending_app_update,
            install_app_update,
            open_external_url,
            install_models,
            install_engine,
            clean_cache,
            export_diagnostics,
            launch_studio,
            open_data_dir,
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
