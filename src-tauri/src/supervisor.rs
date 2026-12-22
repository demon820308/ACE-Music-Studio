use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::config::StudioConfig;
use crate::platform::{self, process::ManagedProcess};

#[derive(Debug, Clone, Serialize)]
pub struct EnvironmentCheck {
    pub data_dir: Option<PathBuf>,
    pub engine_path: Option<PathBuf>,
    pub engine_exists: bool,
    pub python_path: Option<PathBuf>,
    pub ui_server_path: Option<PathBuf>,
    pub models_ready: bool,
    pub expected_asset: Result<String, String>,
    pub missing_items: Vec<String>,
}

pub struct StopReport {
    pub backend_stopped: bool,
    pub ui_stopped: bool,
}

impl StopReport {
    pub fn all_stopped(&self) -> bool {
        self.backend_stopped && self.ui_stopped
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LaunchStatus {
    /// "idle" | "booting" | "ready" | "error"
    pub phase: String,
    pub percent: u8,
    pub title: String,
    pub detail: String,
    pub ui_url: Option<String>,
}

impl Default for LaunchStatus {
    fn default() -> Self {
        Self {
            phase: "idle".to_string(),
            percent: 0,
            title: String::new(),
            detail: String::new(),
            ui_url: None,
        }
    }
}

pub struct ServiceSupervisor {
    ui_process: Option<ManagedProcess>,
    cold_engine_process: Option<ManagedProcess>,
    running_ui_url: Option<String>,
    update_bridge_url: Option<String>,
    engine_sleeping: bool,
}

impl Default for ServiceSupervisor {
    fn default() -> Self {
        Self {
            ui_process: None,
            cold_engine_process: None,
            running_ui_url: None,
            update_bridge_url: None,
            engine_sleeping: false,
        }
    }
}

impl ServiceSupervisor {
    pub fn set_update_bridge_url(&mut self, url: String) {
        self.update_bridge_url = Some(url);
    }
    pub fn inspect(cfg: &StudioConfig) -> EnvironmentCheck {
        let os = platform::current_os();
        let arch = platform::current_arch();
        let expected_asset = platform::upstream::resolve_engine_asset(os, arch)
            .map(|a| a.archive_name.to_string());

        let Some(data_dir) = cfg.data_dir.clone() else {
            return EnvironmentCheck {
                data_dir: None,
                engine_path: None,
                engine_exists: false,
                python_path: None,
                ui_server_path: None,
                models_ready: false,
                expected_asset,
                missing_items: vec!["尚未选择数据目录（用于存放模型与作品，建议避开系统盘）".to_string()],
            };
        };

        let engine_path = platform::paths::engine_path_in(&data_dir, os);
        let engine_exists = engine_path.is_file();
        let python_path = platform::paths::find_studio_python(&data_dir, os);
        let ui_server_path = platform::paths::find_ui_server_script(&data_dir);
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let models_ready = models_dir.join("dit").join("weights.safetensors").is_file()
            && models_dir.join("decoder").join("weights.safetensors").is_file();

        let mut missing_items = Vec::new();
        if !engine_exists {
            missing_items.push(format!("缺少推理引擎：{}", engine_path.display()));
        }
        if python_path.is_none() {
            missing_items.push(format!("缺少独立 Python 运行环境：{}", data_dir.join("runtime").display()));
        }
        if ui_server_path.is_none() {
            missing_items.push("缺少 ui/server.py".to_string());
        }
        if !models_ready {
            missing_items.push(format!("缺少核心模型权重：{}", models_dir.display()));
        }

        EnvironmentCheck {
            data_dir: Some(data_dir),
            engine_path: Some(engine_path),
            engine_exists,
            python_path,
            ui_server_path,
            models_ready,
            expected_asset,
            missing_items,
        }
    }

    pub fn is_ui_alive(&mut self) -> bool {
        self.ui_process
            .as_mut()
            .map(|p| p.is_running())
            .unwrap_or(false)
    }

    pub fn start_services(
        &mut self,
        cfg: &StudioConfig,
        mut on_progress: impl FnMut(u8, &str, &str),
    ) -> Result<String, String> {
        if self.is_ui_alive() {
            if let Some(url) = &self.running_ui_url {
                on_progress(100, "工作台已在后台运行", "正在直接进入 Ace-Music-Studio...");
                return Ok(url.clone());
            }
        }

        on_progress(10, "检查运行环境", "正在校验推理引擎、Python 运行时与模型目录...");
        let check = Self::inspect(cfg);
        if !check.missing_items.is_empty() {
            return Err(check.missing_items.join("；"));
        }

        let data_dir = check.data_dir.unwrap();
        let engine_path = check.engine_path.unwrap();
        let python_path = check.python_path.unwrap();
        let ui_server_path = check.ui_server_path.unwrap();
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));

        let logs_dir = out_dir.join("logs");
        let _ = fs::create_dir_all(&out_dir);
        let _ = fs::create_dir_all(&logs_dir);
        let _ = fs::create_dir_all(data_dir.join("tmp"));

        // 1. Start ACE-Music inference daemon if backend port is not already listening.
        if !tcp_port_open(cfg.backend_port) {
            on_progress(
                25,
                "正在启动推理引擎并加载模型",
                "首次将模型权重加载到显存/内存可能需要 10~30 秒，请耐心等待...",
            );
            start_engine_daemon(&engine_path, &data_dir, &models_dir, &out_dir, &logs_dir, cfg, "启动")?;
        }
        on_progress(65, "推理引擎已就绪", "正在准备本地扩展与 WebUI 服务...");

        // 2. Register SheetSage2 extension if installed and ready.
        let sheetsage_dir = models_dir.join("sheetsage2");
        if sheetsage_dir.join("ready").is_file() {
            on_progress(75, "正在挂载 SheetSage2 扩展", "正在向推理引擎注册扒谱能力...");
            register_sheetsage2_if_needed(&engine_path, &data_dir, &sheetsage_dir, &out_dir, cfg);
        }

        // 3. Start ui/server.py under cross-platform process tree supervision.
        if !tcp_port_open(cfg.ui_port) {
            on_progress(
                85,
                "正在启动本地 WebUI 服务",
                &format!("正在监听端口 {} 并等待工作台页面就绪...", cfg.ui_port),
            );
            let mut ui_cmd = Command::new(&python_path);
            ui_cmd.arg(&ui_server_path);
            apply_portable_env(&mut ui_cmd, &data_dir, &out_dir, cfg);
            if let Some(bridge_url) = &self.update_bridge_url {
                ui_cmd.env("ACEMUSIC_UPDATE_BRIDGE_URL", bridge_url);
            }
            attach_log(&mut ui_cmd, &logs_dir.join("desktop-ui.log"));
            let managed = ManagedProcess::spawn(ui_cmd)?;
            self.ui_process = Some(managed);

            if !wait_for_port(cfg.ui_port, Duration::from_secs(15)) {
                self.stop_ui_only();
                return Err(format!(
                    "本地 WebUI 服务在端口 {} 未能按时就绪",
                    cfg.ui_port
                ));
            }
        }

        on_progress(100, "全部服务已就绪", "正在进入 Ace-Music-Studio 工作台...");
        let url = cfg.ui_url();
        self.running_ui_url = Some(url.clone());
        self.engine_sleeping = false;
        Ok(url)
    }

    pub fn set_engine_sleeping(&mut self, sleeping: bool) {
        self.engine_sleeping = sleeping;
    }

    /// Starts the zero-VRAM cold engine shell and local WebUI so the studio opens immediately.
    /// Returns `(ui_url, needs_model_wake)`.
    pub fn start_ui_shell(
        &mut self,
        cfg: &StudioConfig,
        mut on_progress: impl FnMut(u8, &str, &str),
    ) -> Result<(String, bool), String> {
        let check = Self::inspect(cfg);
        if !check.missing_items.is_empty() {
            return Err(check.missing_items.join("；"));
        }

        let data_dir = check.data_dir.unwrap();
        let engine_path = check.engine_path.unwrap();
        let python_path = check.python_path.unwrap();
        let ui_server_path = check.ui_server_path.unwrap();
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));

        let logs_dir = out_dir.join("logs");
        let _ = fs::create_dir_all(&out_dir);
        let _ = fs::create_dir_all(&logs_dir);
        let _ = fs::create_dir_all(data_dir.join("tmp"));

        let mut needs_model_wake = true;
        if !tcp_port_open(cfg.backend_port) {
            on_progress(15, "正在启动本地服务", "正在准备曲库与工作台界面...");
            let mut cold_cmd = Command::new(&engine_path);
            cold_cmd
                .arg("serve")
                .arg("--port")
                .arg(cfg.backend_port.to_string())
                .arg("--models")
                .arg(&models_dir)
                .arg("--out")
                .arg(&out_dir)
                .env("ACEMUSIC_DEFER_MODELS", "1");
            apply_portable_env(&mut cold_cmd, &data_dir, &out_dir, cfg);
            attach_log(&mut cold_cmd, &logs_dir.join("desktop-engine.log"));
            let managed = ManagedProcess::spawn(cold_cmd)?;
            self.cold_engine_process = Some(managed);
            if !wait_for_port(cfg.backend_port, Duration::from_secs(12)) {
                self.stop_cold_engine_only();
                return Err(format!("推理引擎冷启动在端口 {} 超时", cfg.backend_port));
            }
            self.engine_sleeping = true;
        } else if is_backend_ready(cfg) {
            needs_model_wake = false;
            self.engine_sleeping = false;
        }

        if !tcp_port_open(cfg.ui_port) {
            on_progress(
                28,
                "正在启动本地 WebUI 服务",
                &format!("正在监听端口 {} ...", cfg.ui_port),
            );
            let mut ui_cmd = Command::new(&python_path);
            ui_cmd.arg(&ui_server_path);
            apply_portable_env(&mut ui_cmd, &data_dir, &out_dir, cfg);
            if let Some(bridge_url) = &self.update_bridge_url {
                ui_cmd.env("ACEMUSIC_UPDATE_BRIDGE_URL", bridge_url);
            }
            attach_log(&mut ui_cmd, &logs_dir.join("desktop-ui.log"));
            let managed = ManagedProcess::spawn(ui_cmd)?;
            self.ui_process = Some(managed);

            if !wait_for_port(cfg.ui_port, Duration::from_secs(15)) {
                self.stop_ui_only();
                return Err(format!(
                    "本地 WebUI 服务在端口 {} 未能按时就绪",
                    cfg.ui_port
                ));
            }
        }

        let url = cfg.ui_url();
        self.running_ui_url = Some(url.clone());
        Ok((url, needs_model_wake))
    }

    pub fn engine_state(&self, cfg: &StudioConfig) -> &'static str {
        if !tcp_port_open(cfg.backend_port) {
            "stopped"
        } else if self.engine_sleeping {
            "sleeping"
        } else {
            "running"
        }
    }

    fn stop_cold_engine_only(&mut self) {
        if let Some(mut proc) = self.cold_engine_process.take() {
            proc.terminate();
        }
    }

    /// Stops GPU inference workers and brings up a zero-VRAM cold acemusic shell so the library stays online.
    pub fn sleep_engine(&mut self, cfg: &StudioConfig) -> Result<(), String> {
        let Some(data_dir) = cfg.data_dir.clone() else {
            return Err("未配置数据目录".into());
        };
        let os = platform::current_os();
        let engine_path = platform::paths::engine_path_in(&data_dir, os);
        if !engine_path.is_file() {
            return Err("推理引擎可执行文件缺失".into());
        }
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
        let logs_dir = out_dir.join("logs");
        let _ = fs::create_dir_all(&logs_dir);

        if self.engine_sleeping && self.cold_engine_process.is_some() && tcp_port_open(cfg.backend_port) {
            return Ok(());
        }

        // Stop any previously managed cold shell or resident GPU service and wait for the port to close.
        self.stop_cold_engine_only();
        if tcp_port_open(cfg.backend_port) {
            let mut cmd = Command::new(&engine_path);
            cmd.arg("service").arg("stop");
            cmd.env("ACEMUSIC_HOST", cfg.backend_url());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let _ = cmd.status();
            let start = Instant::now();
            while tcp_port_open(cfg.backend_port) && start.elapsed() < Duration::from_secs(15) {
                std::thread::sleep(Duration::from_millis(200));
            }
            if tcp_port_open(cfg.backend_port) {
                return Err("推理引擎未能按时释放显存并停止".into());
            }
        }

        // Relaunch acemusic as a zero-VRAM cold HTTP/library server.
        let mut cold_cmd = Command::new(&engine_path);
        cold_cmd
            .arg("serve")
            .arg("--port")
            .arg(cfg.backend_port.to_string())
            .arg("--models")
            .arg(&models_dir)
            .arg("--out")
            .arg(&out_dir)
            .env("ACEMUSIC_DEFER_MODELS", "1");
        apply_portable_env(&mut cold_cmd, &data_dir, &out_dir, cfg);
        attach_log(&mut cold_cmd, &logs_dir.join("desktop-engine.log"));
        let managed = ManagedProcess::spawn(cold_cmd)?;
        self.cold_engine_process = Some(managed);
        if !wait_for_port(cfg.backend_port, Duration::from_secs(10)) {
            self.stop_cold_engine_only();
            return Err("冷待机服务启动超时".into());
        }

        self.engine_sleeping = true;
        Ok(())
    }

    /// Wakes the ACE-Music inference engine after VRAM sleep (in-place /api/model/wake with cold restart fallback).
    pub fn wake_engine(&mut self, cfg: &StudioConfig) -> Result<(), String> {
        let Some(data_dir) = cfg.data_dir.clone() else {
            return Err("未配置数据目录".into());
        };
        let os = platform::current_os();
        let engine_path = platform::paths::engine_path_in(&data_dir, os);
        if !engine_path.is_file() {
            return Err("推理引擎可执行文件缺失".into());
        }
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
        let logs_dir = out_dir.join("logs");
        let _ = fs::create_dir_all(&logs_dir);

        let mut woke_in_place = false;
        if self.cold_engine_process.is_some() && tcp_port_open(cfg.backend_port) {
            if let Ok(()) = wake_cold_engine_in_place(cfg, &logs_dir.join("desktop-engine.log")) {
                woke_in_place = true;
            } else {
                // Fall back cleanly to stopping the cold shell and launching via `service start`.
                self.stop_cold_engine_only();
                let start = Instant::now();
                while tcp_port_open(cfg.backend_port) && start.elapsed() < Duration::from_secs(10) {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
        } else if self.cold_engine_process.is_some() {
            self.stop_cold_engine_only();
        }

        if !woke_in_place && !tcp_port_open(cfg.backend_port) {
            start_engine_daemon(&engine_path, &data_dir, &models_dir, &out_dir, &logs_dir, cfg, "唤醒")?;
        }

        let sheetsage_dir = models_dir.join("sheetsage2");
        if sheetsage_dir.join("ready").is_file() {
            register_sheetsage2_if_needed(&engine_path, &data_dir, &sheetsage_dir, &out_dir, cfg);
        }
        self.engine_sleeping = false;
        Ok(())
    }

    pub fn stop_ui_only(&mut self) {
        if let Some(mut proc) = self.ui_process.take() {
            proc.terminate();
        }
        self.running_ui_url = None;
    }

    pub fn detach_all(&mut self) {
        if let Some(mut proc) = self.ui_process.take() {
            proc.detach();
        }
        if let Some(mut proc) = self.cold_engine_process.take() {
            proc.detach();
        }
        self.running_ui_url = None;
    }

    pub fn stop_all(&mut self, cfg: &StudioConfig) {
        self.stop_ui_only();
        self.stop_cold_engine_only();
        self.engine_sleeping = false;

        // Also ask any detached/reused ui/server.py (e.g. from "Quit keeping services") to exit cleanly.
        if tcp_port_open(cfg.ui_port) {
            let shutdown_url = format!("{}/api/studio/shutdown", cfg.ui_url());
            if let Ok(client) = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(2))
                .no_proxy()
                .build()
            {
                let _ = client.post(shutdown_url).send();
            }
        }

        if let Some(data_dir) = &cfg.data_dir {
            let engine_path = platform::paths::engine_path_in(data_dir, platform::current_os());
            if engine_path.is_file() {
                let mut cmd = Command::new(engine_path);
                cmd.arg("service").arg("stop");
                cmd.env("ACEMUSIC_HOST", cfg.backend_url());
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x0800_0000);
                }
                let _ = cmd.status();
            }
        }
    }

    /// Stops managed and detached local services and waits until both ports close.
    pub fn stop_all_and_wait(&mut self, cfg: &StudioConfig, timeout: Duration) -> StopReport {
        self.stop_all(cfg);
        let start = Instant::now();
        loop {
            let backend_stopped = !tcp_port_open(cfg.backend_port);
            let ui_stopped = !tcp_port_open(cfg.ui_port);
            if (backend_stopped && ui_stopped) || start.elapsed() >= timeout {
                return StopReport {
                    backend_stopped,
                    ui_stopped,
                };
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

fn start_engine_daemon(
    engine_path: &Path,
    data_dir: &Path,
    models_dir: &Path,
    out_dir: &Path,
    logs_dir: &Path,
    cfg: &StudioConfig,
    action: &str,
) -> Result<(), String> {
    let mut engine_cmd = Command::new(engine_path);
    engine_cmd
        .arg("service")
        .arg("start")
        .arg("--port")
        .arg(cfg.backend_port.to_string())
        .arg("--models")
        .arg(models_dir)
        .arg("--out")
        .arg(out_dir);
    apply_portable_env(&mut engine_cmd, data_dir, out_dir, cfg);
    let engine_log_path = logs_dir.join("desktop-engine.log");
    attach_log(&mut engine_cmd, &engine_log_path);
    let log_offset = fs::metadata(&engine_log_path).map(|m| m.len()).unwrap_or(0);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        engine_cmd.creation_flags(0x0800_0000);
    }
    let status = engine_cmd
        .status()
        .map_err(|e| format!("{action}推理引擎失败：{e}"))?;
    if !status.success() {
        return Err(match last_log_error(&engine_log_path, log_offset) {
            Some(detail) => format!("{action}推理引擎失败（{status}）：{detail}"),
            None => format!("{action}推理引擎返回非零退出码：{status}"),
        });
    }
    Ok(())
}

pub(crate) fn wake_cold_engine_in_place(cfg: &StudioConfig, engine_log_path: &Path) -> Result<(), String> {
    let log_offset = fs::metadata(engine_log_path).map(|m| m.len()).unwrap_or(0);
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .no_proxy()
        .build()
        .map_err(|e| format!("构造本地唤醒请求失败：{e}"))?;
    let base = cfg.backend_url();
    let wake_resp = client
        .post(format!("{base}/api/model/wake"))
        .json(&serde_json::json!({}))
        .send()
        .map_err(|e| format!("发送唤醒请求失败：{e}"))?;
    if !wake_resp.status().is_success() {
        return Err(format!("唤醒接口返回状态 {}", wake_resp.status()));
    }

    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(400));
        if !tcp_port_open(cfg.backend_port) {
            return Err("冷待机服务在唤醒过程中退出".into());
        }
        let Ok(resp) = client.get(format!("{base}/api/info")).send() else {
            continue;
        };
        let Ok(info) = resp.json::<serde_json::Value>() else {
            continue;
        };
        match info.get("readiness").and_then(|v| v.as_str()) {
            Some("ready") => return Ok(()),
            Some("failed") => {
                return Err(match last_log_error(engine_log_path, log_offset) {
                    Some(detail) => format!("模型唤醒失败：{detail}"),
                    None => "模型唤醒失败，请查看引擎日志".into(),
                });
            }
            _ => {}
        }
    }
    Err("模型唤醒超时".into())
}

pub(crate) fn register_sheetsage2_if_needed(
    engine_path: &Path,
    data_dir: &Path,
    sheetsage_dir: &Path,
    out_dir: &Path,
    cfg: &StudioConfig,
) {
    if let Ok(client) = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .no_proxy()
        .build()
    {
        if let Ok(resp) = client.get(format!("{}/api/cover", cfg.backend_url())).send() {
            if let Ok(cov) = resp.json::<serde_json::Value>() {
                if cov.get("ready").and_then(|v| v.as_bool()) == Some(true) {
                    return;
                }
            }
        }
    }
    let mut reg_cmd = Command::new(engine_path);
    reg_cmd.arg("sheetsage2").arg(sheetsage_dir);
    reg_cmd.env("ACEMUSIC_HOST", cfg.backend_url());
    apply_portable_env(&mut reg_cmd, data_dir, out_dir, cfg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        reg_cmd.creation_flags(0x0800_0000);
    }
    let _ = reg_cmd.status();
}

fn apply_portable_env(cmd: &mut Command, data_dir: &Path, out_dir: &Path, cfg: &StudioConfig) {
    cmd.env("ACEMUSIC_APP_VERSION", env!("CARGO_PKG_VERSION"))
        .env("ACEMUSIC_BACKEND_PORT", cfg.backend_port.to_string())
        .env("ACEMUSIC_BACKEND_URL", cfg.backend_url())
        .env("ACEMUSIC_UI_HOST", "127.0.0.1")
        .env("ACEMUSIC_UI_PORT", cfg.ui_port.to_string())
        .env("ACEMUSIC_OUT_DIR", out_dir)
        .env("ACEMUSIC_RUNTIME_DIR", data_dir.join("runtime"))
        .env("UV_CACHE_DIR", data_dir.join("uv-cache"))
        .env("HF_HOME", out_dir.join(".hf-cache"))
        .env("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True");

    if let Some(proxy) = &cfg.http_proxy {
        cmd.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
    }
    if let Some(vram) = &cfg.audio_vram_gib {
        cmd.env("ACEMUSIC_AUDIO_VRAM_GIB", vram);
    }
    if let Some(server) = crate::audiocpp::resolve_server_path(cfg) {
        cmd.env("ACEMUSIC_AUDIOCPP_SERVER", server);
    }
}

pub(crate) fn tcp_port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

pub(crate) fn is_backend_ready(cfg: &StudioConfig) -> bool {
    let Ok(client) = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .no_proxy()
        .build()
    else {
        return false;
    };
    let Ok(resp) = client.get(format!("{}/api/info", cfg.backend_url())).send() else {
        return false;
    };
    let Ok(info) = resp.json::<serde_json::Value>() else {
        return false;
    };
    info.get("readiness").and_then(|v| v.as_str()) == Some("ready")
}

fn attach_log(cmd: &mut Command, log_path: &Path) {
    const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
    if let Ok(meta) = fs::metadata(log_path) {
        if meta.len() > MAX_LOG_BYTES {
            let _ = fs::rename(log_path, log_path.with_extension("log.1"));
        }
    }
    if let Ok(out) = OpenOptions::new().create(true).append(true).open(log_path) {
        if let Ok(err) = out.try_clone() {
            cmd.stdout(Stdio::from(out)).stderr(Stdio::from(err));
        }
    }
}

fn last_log_error(log_path: &Path, start_offset: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};

    const MAX_TAIL_BYTES: u64 = 16 * 1024;
    let mut file = fs::File::open(log_path).ok()?;
    let len = file.metadata().ok()?.len();
    if len <= start_offset {
        return None;
    }
    let read_from = start_offset.max(len.saturating_sub(MAX_TAIL_BYTES));
    file.seek(SeekFrom::Start(read_from)).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let picked = lines
        .iter()
        .rev()
        .copied()
        .find(|l| l.starts_with("Error:") || l.starts_with("error:"))
        .or_else(|| lines.last().copied())?;
    const MAX_CHARS: usize = 300;
    if picked.chars().count() > MAX_CHARS {
        let truncated: String = picked.chars().take(MAX_CHARS).collect();
        Some(format!("{truncated}..."))
    } else {
        Some(picked.to_string())
    }
}

fn wait_for_port(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if tcp_port_open(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::last_log_error;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn last_log_error_reads_only_new_output() {
        let path = std::env::temp_dir().join(format!(
            "acemusic-supervisor-test-{}.log",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let prev = "Error: stale error from previous run\n";
        fs::write(&path, prev).unwrap();
        let offset = prev.len() as u64;

        // No new bytes -> must not leak stale error.
        assert_eq!(last_log_error(&path, offset), None);

        // Prefers Error: line in the new slice.
        let with_err = format!("{prev}Starting...\nError: port busy\ntrailing info\n");
        fs::write(&path, &with_err).unwrap();
        assert_eq!(
            last_log_error(&path, offset).as_deref(),
            Some("Error: port busy")
        );

        // Falls back to last non-empty line when no Error: prefix exists.
        let no_err = format!("{prev}Starting...\nboom happened\n\n");
        fs::write(&path, &no_err).unwrap();
        assert_eq!(
            last_log_error(&path, offset).as_deref(),
            Some("boom happened")
        );

        let _ = fs::remove_file(&path);
    }
}
