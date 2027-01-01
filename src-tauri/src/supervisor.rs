use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::config::StudioConfig;
use crate::platform::{self, process::ManagedProcess};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LmPrecisionStatus {
    pub id: String,
    pub dir_name: String,
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct EnvironmentCheck {
    pub data_dir: Option<PathBuf>,
    pub engine_path: Option<PathBuf>,
    pub engine_exists: bool,
    pub python_path: Option<PathBuf>,
    pub ui_server_path: Option<PathBuf>,
    pub models_ready: bool,
    pub installed_models: BTreeMap<String, bool>,
    pub lm_precisions: Vec<LmPrecisionStatus>,
    pub expected_asset: Result<String, String>,
    pub missing_items: Vec<String>,
}

const LM_PRECISION_DIRS: &[(&str, &str)] = &[
    ("bf16", "lm"),
    ("mxfp8", "lm-mxfp8"),
    ("fp8", "lm-fp8"),
    ("int8", "lm-int8"),
    ("int4", "lm-int4"),
];

fn is_non_empty_file(path: &Path) -> bool {
    fs::metadata(path)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

fn is_lm_dir_installed(dir: &Path) -> bool {
    let has_weights = is_non_empty_file(&dir.join("model.safetensors"))
        || is_non_empty_file(&dir.join("model.safetensors.index.json"));
    has_weights
        && is_non_empty_file(&dir.join("config.json"))
        && is_non_empty_file(&dir.join("tokenizer.json"))
        && is_non_empty_file(&dir.join("loop").join("weights.safetensors"))
}

pub fn inspect_lm_precisions(models_dir: &Path) -> Vec<LmPrecisionStatus> {
    LM_PRECISION_DIRS
        .iter()
        .map(|(id, dir_name)| LmPrecisionStatus {
            id: (*id).to_string(),
            dir_name: (*dir_name).to_string(),
            installed: is_lm_dir_installed(&models_dir.join(dir_name)),
        })
        .collect()
}

fn has_profile_ready(data_dir: &Path, model_id: &str) -> bool {
    let profiles_dir = data_dir.join("runtime").join("profiles");
    let Ok(backends) = fs::read_dir(profiles_dir) else {
        return false;
    };
    for backend in backends.flatten() {
        let model_dir = backend.path().join(model_id);
        let Ok(hashes) = fs::read_dir(model_dir) else {
            continue;
        };
        if hashes.flatten().any(|h| h.path().join("ready").is_file()) {
            return true;
        }
    }
    false
}

pub fn inspect_installed_models(
    data_dir: &Path,
    models_dir: &Path,
    flash_ready: bool,
) -> BTreeMap<String, bool> {
    let mut map = BTreeMap::new();
    map.insert("flash".to_string(), flash_ready);
    map.insert(
        "yue2".to_string(),
        is_non_empty_file(&models_dir.join("yue2").join("model.safetensors"))
            && is_non_empty_file(&models_dir.join("yue2").join("config.json"))
            && has_profile_ready(data_dir, "yue2"),
    );
    for (id, dir_name) in [("ace-step-1.5", "step15"), ("ace-step-1.0", "step10")] {
        let dir = models_dir.join(dir_name);
        map.insert(
            id.to_string(),
            dir.is_dir() && has_profile_ready(data_dir, id),
        );
    }
    map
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
pub struct LaunchStep {
    pub id: String,
    pub label: String,
    /// "pending" | "active" | "done" | "error"
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LaunchStatus {
    /// "idle" | "booting" | "ready" | "error"
    pub phase: String,
    pub percent: u8,
    pub title: String,
    pub detail: String,
    pub ui_url: Option<String>,
    pub eta_deadline_ms: Option<u64>,
    pub steps: Vec<LaunchStep>,
    pub log_lines: Vec<String>,
    pub foreign_port: Option<String>,
    pub last_error: Option<String>,
}

impl Default for LaunchStatus {
    fn default() -> Self {
        Self {
            phase: "idle".to_string(),
            percent: 0,
            title: String::new(),
            detail: String::new(),
            ui_url: None,
            eta_deadline_ms: None,
            steps: Vec::new(),
            log_lines: Vec::new(),
            foreign_port: None,
            last_error: None,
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
                installed_models: BTreeMap::from([
                    ("flash".to_string(), false),
                    ("yue2".to_string(), false),
                    ("ace-step-1.5".to_string(), false),
                    ("ace-step-1.0".to_string(), false),
                ]),
                lm_precisions: LM_PRECISION_DIRS
                    .iter()
                    .map(|(id, dir_name)| LmPrecisionStatus {
                        id: (*id).to_string(),
                        dir_name: (*dir_name).to_string(),
                        installed: false,
                    })
                    .collect(),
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
        let lm_precisions = inspect_lm_precisions(&models_dir);
        let installed_models = inspect_installed_models(&data_dir, &models_dir, models_ready);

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
            installed_models,
            lm_precisions,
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
            start_engine_daemon(
                &engine_path,
                &data_dir,
                &models_dir,
                &out_dir,
                &logs_dir,
                cfg,
                "启动",
                &mut |pct, title, detail, _| on_progress(pct, title, detail),
            )?;
        }
        on_progress(65, "推理引擎已就绪", "正在准备本地扩展与 WebUI 服务...");

        // 2. Register SheetSage2 extension if installed and ready.
        let sheetsage_dir = models_dir.join("sheetsage2");
        if sheetsage_dir.join("ready").is_file() {
            on_progress(75, "正在挂载 SheetSage2 扩展", "正在向推理引擎注册扒谱能力...");
            register_sheetsage2_if_needed(&engine_path, &data_dir, &sheetsage_dir, &out_dir, cfg);
        }

        // 3. Start (or refresh a detached) ui/server.py so it always has the current bridge URL.
        self.ensure_ui_server(
            cfg,
            &python_path,
            &ui_server_path,
            &data_dir,
            &out_dir,
            &logs_dir,
            85,
            "正在监听端口",
            &mut on_progress,
        )?;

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
            let active_model = current_active_model();
            let engine_log_path = logs_dir.join("desktop-engine.log");
            let log_offset = fs::metadata(&engine_log_path).map(|m| m.len()).unwrap_or(0);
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
            apply_engine_launch_options(&mut cold_cmd, cfg, &active_model);
            apply_portable_env(&mut cold_cmd, &data_dir, &out_dir, cfg);
            attach_log(&mut cold_cmd, &engine_log_path);
            let managed = ManagedProcess::spawn(cold_cmd)?;
            self.cold_engine_process = Some(managed);
            let start = Instant::now();
            let timeout = Duration::from_secs(12);
            loop {
                if tcp_port_open(cfg.backend_port) {
                    break;
                }
                let exited = self
                    .cold_engine_process
                    .as_mut()
                    .map(|p| !p.is_running())
                    .unwrap_or(true);
                if exited {
                    self.stop_cold_engine_only();
                    return Err(match last_log_error(&engine_log_path, log_offset) {
                        Some(detail) => format!("推理引擎冷启动提前退出：{detail}"),
                        None => "推理引擎冷启动提前退出".to_string(),
                    });
                }
                if start.elapsed() >= timeout {
                    self.stop_cold_engine_only();
                    return Err(match last_log_error(&engine_log_path, log_offset) {
                        Some(detail) => {
                            format!("推理引擎冷启动在端口 {} 超时：{detail}", cfg.backend_port)
                        }
                        None => format!("推理引擎冷启动在端口 {} 超时", cfg.backend_port),
                    });
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            self.engine_sleeping = true;
        } else if is_backend_ready(cfg) {
            needs_model_wake = false;
            self.engine_sleeping = false;
        } else if !is_acemusic_backend(cfg) {
            let owner = platform::system::describe_port_owner(cfg.backend_port)
                .map(|o| format!("（占用进程：{o}）"))
                .unwrap_or_default();
            return Err(format!(
                "PORT_IN_USE:{}|端口 {} 已被外部程序占用{owner}。请关闭该程序，或在「设置与维护」中修改引擎端口。",
                cfg.backend_port, cfg.backend_port
            ));
        }

        self.ensure_ui_server(
            cfg,
            &python_path,
            &ui_server_path,
            &data_dir,
            &out_dir,
            &logs_dir,
            28,
            "正在监听端口",
            &mut on_progress,
        )?;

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

    pub(crate) fn has_cold_engine(&self) -> bool {
        self.cold_engine_process.is_some()
    }

    pub(crate) fn stop_cold_engine_only(&mut self) {
        if let Some(mut proc) = self.cold_engine_process.take() {
            proc.terminate();
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn ensure_ui_server(
        &mut self,
        cfg: &StudioConfig,
        python_path: &Path,
        ui_server_path: &Path,
        data_dir: &Path,
        out_dir: &Path,
        logs_dir: &Path,
        progress: u8,
        detail_prefix: &str,
        on_progress: &mut impl FnMut(u8, &str, &str),
    ) -> Result<(), String> {
        if self.ui_process.is_none() && tcp_port_open(cfg.ui_port) {
            // A detached ui/server.py from a prior launch holds a dead bridge URL; recycle only UI.
            on_progress(progress, "正在刷新本地 WebUI 服务", "正在重连桌面端控制桥...");
            if let Ok(client) = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(2))
                .no_proxy()
                .build()
            {
                let _ = client
                    .post(format!("{}/api/studio/shutdown", cfg.ui_url()))
                    .send();
            }
            let start = Instant::now();
            while tcp_port_open(cfg.ui_port) && start.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(100));
            }
        }

        if !tcp_port_open(cfg.ui_port) {
            on_progress(
                progress,
                "正在启动本地 WebUI 服务",
                &format!("{detail_prefix} {} 并等待工作台页面就绪...", cfg.ui_port),
            );
            let mut ui_cmd = Command::new(python_path);
            ui_cmd.arg(ui_server_path);
            apply_portable_env(&mut ui_cmd, data_dir, out_dir, cfg);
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

    pub fn stop_backend_only(&mut self, cfg: &StudioConfig, timeout: Duration) -> bool {
        self.stop_cold_engine_only();
        self.engine_sleeping = false;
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
        let start = Instant::now();
        while tcp_port_open(cfg.backend_port) && start.elapsed() < timeout {
            std::thread::sleep(Duration::from_millis(150));
        }
        !tcp_port_open(cfg.backend_port)
    }

    /// Starts only the zero-VRAM cold engine shell for the currently active model (leaving UI alive).
    pub fn start_cold_engine_only(&mut self, cfg: &StudioConfig, active_model: &str) -> Result<u64, String> {
        let data_dir = cfg.data_dir.as_ref().ok_or_else(|| "尚未配置数据目录".to_string())?;
        let engine_path = platform::paths::engine_path_in(data_dir, platform::current_os());
        if !engine_path.is_file() {
            return Err("推理引擎可执行文件缺失".to_string());
        }
        let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
        let out_dir = cfg.resolved_out_dir().unwrap_or_else(|| data_dir.join("output"));
        let logs_dir = out_dir.join("logs");
        let _ = fs::create_dir_all(&logs_dir);
        let engine_log_path = logs_dir.join("desktop-engine.log");
        let log_offset = fs::metadata(&engine_log_path).map(|m| m.len()).unwrap_or(0);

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
        apply_engine_launch_options(&mut cold_cmd, cfg, active_model);
        apply_portable_env(&mut cold_cmd, data_dir, &out_dir, cfg);
        attach_log(&mut cold_cmd, &engine_log_path);
        let managed = ManagedProcess::spawn(cold_cmd)?;
        self.cold_engine_process = Some(managed);
        let start = Instant::now();
        let timeout = Duration::from_secs(12);
        loop {
            if tcp_port_open(cfg.backend_port) {
                self.engine_sleeping = true;
                return Ok(log_offset);
            }
            let exited = self
                .cold_engine_process
                .as_mut()
                .map(|p| !p.is_running())
                .unwrap_or(true);
            if exited {
                self.stop_cold_engine_only();
                return Err(match last_log_error(&engine_log_path, log_offset) {
                    Some(detail) => format!("推理引擎冷启动提前退出：{detail}"),
                    None => "推理引擎冷启动提前退出".to_string(),
                });
            }
            if start.elapsed() >= timeout {
                self.stop_cold_engine_only();
                return Err(match last_log_error(&engine_log_path, log_offset) {
                    Some(detail) => format!("推理引擎冷启动在端口 {} 超时：{detail}", cfg.backend_port),
                    None => format!("推理引擎冷启动在端口 {} 超时", cfg.backend_port),
                });
            }
            std::thread::sleep(Duration::from_millis(150));
        }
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct EngineStage {
    pub percent: u8,
    pub title: &'static str,
    pub detail: &'static str,
    pub eta_secs: Option<u64>,
    pub is_first_compile: bool,
    pub is_retry: bool,
}

pub(crate) struct LogTailer {
    path: PathBuf,
    offset: u64,
}

impl LogTailer {
    pub(crate) fn from_end(path: &Path) -> Self {
        let offset = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        Self {
            path: path.to_path_buf(),
            offset,
        }
    }

    pub(crate) fn read_new(&mut self) -> String {
        use std::io::{Read, Seek, SeekFrom};
        let Ok(mut file) = fs::File::open(&self.path) else {
            return String::new();
        };
        let Ok(meta) = file.metadata() else {
            return String::new();
        };
        let len = meta.len();
        if len < self.offset {
            self.offset = 0;
        }
        if len == self.offset {
            return String::new();
        }
        if file.seek(SeekFrom::Start(self.offset)).is_err() {
            return String::new();
        }
        let mut buf = Vec::new();
        if file.read_to_end(&mut buf).is_err() {
            return String::new();
        }
        self.offset = len;
        String::from_utf8_lossy(&buf).into_owned()
    }
}

pub(crate) fn engine_log_path_for(cfg: &StudioConfig) -> Option<PathBuf> {
    let out_dir = cfg.resolved_out_dir()?;
    Some(out_dir.join("logs").join("desktop-engine.log"))
}

pub(crate) fn read_log_tail_lines(path: &Path, max_lines: usize) -> Vec<String> {
    use std::io::{Read, Seek, SeekFrom};
    const MAX_TAIL_BYTES: u64 = 32 * 1024;
    let Ok(mut file) = fs::File::open(path) else {
        return Vec::new();
    };
    let Ok(meta) = file.metadata() else {
        return Vec::new();
    };
    let len = meta.len();
    if len == 0 {
        return Vec::new();
    }
    let start = len.saturating_sub(MAX_TAIL_BYTES);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let mut buf = Vec::new();
    if file.read_to_end(&mut buf).is_err() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let lines: Vec<String> = text
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    let keep_from = lines.len().saturating_sub(max_lines);
    lines[keep_from..].to_vec()
}

pub(crate) fn normal_eta_secs(last_startup_secs: Option<u64>) -> u64 {
    match last_startup_secs {
        Some(secs) if (15..=300).contains(&secs) => secs,
        _ => 90,
    }
}

pub(crate) fn parse_engine_log_stage(chunk: &str, last_startup_secs: Option<u64>) -> Option<EngineStage> {
    if chunk.contains("models ready") || chunk.contains("Service ready at") {
        return Some(EngineStage {
            percent: 90,
            title: "推理引擎已就绪",
            detail: "正在完成最后检查...",
            eta_secs: None,
            is_first_compile: false,
            is_retry: false,
        });
    }
    if chunk.contains("lm worker ready") || chunk.contains("audio worker ready") {
        return Some(EngineStage {
            percent: 78,
            title: "模型权重已加载，正在预热",
            detail: "正在预热推理管线，即将完成...",
            eta_secs: Some(15),
            is_first_compile: false,
            is_retry: false,
        });
    }
    if chunk.contains("compiles the language model") {
        return Some(EngineStage {
            percent: 62,
            title: "正在为当前显卡首次编译模型",
            detail: "仅更新或首次启动触发，完成后将自动缓存（请勿关闭）",
            eta_secs: Some(900),
            is_first_compile: true,
            is_retry: false,
        });
    }
    let lower = chunk.to_ascii_lowercase();
    if lower.contains("failed to find c compiler") {
        return Some(EngineStage {
            percent: 48,
            title: "缺少 C 编译器",
            detail: "语言模型编译需要 C 编译器（Ubuntu/Debian 可运行 sudo apt install gcc 后重试）",
            eta_secs: None,
            is_first_compile: false,
            is_retry: true,
        });
    }
    if lower.contains("did not finish within 30 minutes") {
        return Some(EngineStage {
            percent: 48,
            title: "模型推理超时已中止（30 分钟）",
            detail: "模型在 30 分钟内未完成，已自动中止；请换用更小模型或缩短时长",
            eta_secs: None,
            is_first_compile: false,
            is_retry: true,
        });
    }
    if chunk.contains("Trying a configuration that needs less")
        || chunk.contains("Starting them with settings that need less memory")
        || chunk.contains("The recommended configuration did not start here")
        || chunk.contains("The recommended settings did not start here")
        || chunk.contains("Starting it again without the matrix extensions")
        || chunk.contains("Starting it again on the processor")
    {
        return Some(EngineStage {
            percent: 48,
            title: "显存或驱动异常，正在自动降配重试",
            detail: "当前配置启动失败，正在改用更省资源的设置重启...",
            eta_secs: Some(normal_eta_secs(last_startup_secs)),
            is_first_compile: false,
            is_retry: true,
        });
    }
    if chunk.contains("starting the lm worker")
        || chunk.contains("starting the audio worker")
        || chunk.contains("Starting ACE Music in the background")
    {
        return Some(EngineStage {
            percent: 48,
            title: "正在加载推理模型到显存",
            detail: "可先进入工作台浏览曲库与编辑提示词...",
            eta_secs: Some(normal_eta_secs(last_startup_secs)),
            is_first_compile: false,
            is_retry: false,
        });
    }
    if chunk.contains("Python environment verified") || chunk.contains("Environment ready") {
        return Some(EngineStage {
            percent: 42,
            title: "推理环境已就绪",
            detail: "正在启动推理进程并加载模型...",
            eta_secs: Some(normal_eta_secs(last_startup_secs)),
            is_first_compile: false,
            is_retry: false,
        });
    }
    if chunk.contains("Building acemusic") || chunk.contains("Installed ") {
        return Some(EngineStage {
            percent: 32,
            title: "正在安装推理依赖",
            detail: "正在安装与校验推理所需依赖包...",
            eta_secs: Some(45),
            is_first_compile: false,
            is_retry: false,
        });
    }
    if chunk.contains("Preparing the flash environment") || chunk.contains("Creating virtual environment") {
        return Some(EngineStage {
            percent: 22,
            title: "正在重建推理环境",
            detail: "引擎更新后首次启动，正在创建 Python 虚拟环境...",
            eta_secs: Some(45),
            is_first_compile: false,
            is_retry: false,
        });
    }
    None
}

/// Wakes the inference engine without holding the supervisor mutex during blocking waits.
pub(crate) fn wake_engine_unlocked(
    supervisor: &Mutex<ServiceSupervisor>,
    cfg: &StudioConfig,
    mut on_progress: impl FnMut(u8, &str, &str, Option<u64>),
) -> Result<bool, String> {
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
    let engine_log_path = logs_dir.join("desktop-engine.log");

    let has_cold = supervisor.lock().unwrap().has_cold_engine();
    let mut woke_in_place = false;
    let mut is_first_compile = false;

    if has_cold && tcp_port_open(cfg.backend_port) {
        match wake_cold_engine_in_place(cfg, &engine_log_path, &mut on_progress) {
            Ok(compiled) => {
                woke_in_place = true;
                is_first_compile = compiled;
            }
            Err(_) => {
                supervisor.lock().unwrap().stop_cold_engine_only();
                let start = Instant::now();
                while tcp_port_open(cfg.backend_port) && start.elapsed() < Duration::from_secs(10) {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
        }
    } else if has_cold {
        supervisor.lock().unwrap().stop_cold_engine_only();
    }

    if !woke_in_place && !tcp_port_open(cfg.backend_port) {
        is_first_compile = start_engine_daemon(
            &engine_path,
            &data_dir,
            &models_dir,
            &out_dir,
            &logs_dir,
            cfg,
            "唤醒",
            &mut on_progress,
        )?;
    }

    let sheetsage_dir = models_dir.join("sheetsage2");
    if sheetsage_dir.join("ready").is_file() {
        on_progress(92, "正在挂载 SheetSage2 扩展", "即将完成...", None);
        register_sheetsage2_if_needed(&engine_path, &data_dir, &sheetsage_dir, &out_dir, cfg);
    }

    supervisor.lock().unwrap().set_engine_sleeping(false);
    Ok(is_first_compile)
}

#[allow(clippy::too_many_arguments)]
fn start_engine_daemon(
    engine_path: &Path,
    data_dir: &Path,
    models_dir: &Path,
    out_dir: &Path,
    logs_dir: &Path,
    cfg: &StudioConfig,
    action: &str,
    on_progress: &mut impl FnMut(u8, &str, &str, Option<u64>),
) -> Result<bool, String> {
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
    let active_model = current_active_model();
    apply_engine_launch_options(&mut engine_cmd, cfg, &active_model);
    apply_portable_env(&mut engine_cmd, data_dir, out_dir, cfg);
    let engine_log_path = logs_dir.join("desktop-engine.log");
    attach_log(&mut engine_cmd, &engine_log_path);
    let log_offset = fs::metadata(&engine_log_path).map(|m| m.len()).unwrap_or(0);
    let mut tailer = LogTailer::from_end(&engine_log_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        engine_cmd.creation_flags(0x0800_0000);
    }
    let mut child = engine_cmd
        .spawn()
        .map_err(|e| format!("{action}推理引擎失败：{e}"))?;

    let mut max_percent: u8 = 0;
    let mut is_first_compile = false;
    let status = loop {
        let chunk = tailer.read_new();
        if !chunk.is_empty() {
            if let Some(stage) = parse_engine_log_stage(&chunk, cfg.last_startup_secs) {
                if stage.is_first_compile {
                    is_first_compile = true;
                }
                if stage.percent > max_percent || stage.is_first_compile || stage.is_retry {
                    max_percent = max_percent.max(stage.percent);
                    on_progress(max_percent, stage.title, stage.detail, stage.eta_secs);
                }
            }
        }
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => std::thread::sleep(Duration::from_millis(400)),
            Err(e) => return Err(format!("{action}推理引擎状态异常：{e}")),
        }
    };

    if !status.success() {
        return Err(match last_log_error(&engine_log_path, log_offset) {
            Some(detail) => format!("{action}推理引擎失败（{status}）：{detail}"),
            None => format!("{action}推理引擎返回非零退出码：{status}"),
        });
    }
    Ok(is_first_compile)
}

// Cold HDD loads take 5+ min and first-time GPU compilation can take 10–20 min.
pub(crate) const MODEL_WAKE_TIMEOUT: Duration = Duration::from_secs(1200);

pub(crate) fn wake_cold_engine_in_place(
    cfg: &StudioConfig,
    engine_log_path: &Path,
    on_progress: &mut impl FnMut(u8, &str, &str, Option<u64>),
) -> Result<bool, String> {
    let log_offset = fs::metadata(engine_log_path).map(|m| m.len()).unwrap_or(0);
    let mut tailer = LogTailer::from_end(engine_log_path);
    let wake_client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(90))
        .no_proxy()
        .build()
        .map_err(|e| format!("构造本地唤醒请求失败：{e}"))?;
    let poll_client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .no_proxy()
        .build()
        .map_err(|e| format!("构造本地状态查询失败：{e}"))?;
    let base = cfg.backend_url();
    let wake_resp = wake_client
        .post(format!("{base}/api/model/wake"))
        .json(&serde_json::json!({}))
        .send()
        .map_err(|e| format!("发送唤醒请求失败：{e}"))?;
    if !wake_resp.status().is_success() {
        return Err(format!("唤醒接口返回状态 {}", wake_resp.status()));
    }

    let mut max_percent: u8 = 0;
    let mut is_first_compile = false;
    let deadline = Instant::now() + MODEL_WAKE_TIMEOUT;
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(400));
        let chunk = tailer.read_new();
        if !chunk.is_empty() {
            if let Some(stage) = parse_engine_log_stage(&chunk, cfg.last_startup_secs) {
                if stage.is_first_compile {
                    is_first_compile = true;
                }
                if stage.percent > max_percent || stage.is_first_compile || stage.is_retry {
                    max_percent = max_percent.max(stage.percent);
                    on_progress(max_percent, stage.title, stage.detail, stage.eta_secs);
                }
            }
        }
        if !tcp_port_open(cfg.backend_port) {
            return Err("冷待机服务在唤醒过程中退出".into());
        }
        let Ok(resp) = poll_client.get(format!("{base}/api/info")).send() else {
            continue;
        };
        let Ok(info) = resp.json::<serde_json::Value>() else {
            continue;
        };
        match info.get("readiness").and_then(|v| v.as_str()) {
            Some("ready") => return Ok(is_first_compile),
            Some("failed") => {
                return Err(format_warmup_failure(
                    &info,
                    last_log_error(engine_log_path, log_offset),
                ));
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

fn current_active_model() -> String {
    crate::acemusic_settings_path()
        .map(|p| crate::read_active_model(&p))
        .unwrap_or_else(|| "flash".to_string())
}

fn apply_engine_launch_options(cmd: &mut Command, cfg: &StudioConfig, active_model: &str) {
    // These launch flags (`--staged`, `--precision`, vLLM memory overrides, low-VRAM envs) are Flash-only;
    // non-Flash models (YuE2, ACE-Step 1.0/1.5) reject incompatible flags on startup.
    if active_model != "flash" {
        return;
    }
    if cfg.launch_mode == "manual" {
        if cfg.staged {
            cmd.arg("--staged");
        }
        if let Some(prec) = &cfg.lm_precision {
            if !prec.is_empty() {
                cmd.arg("--precision").arg(prec);
            }
        }
        if let Some(util) = &cfg.gpu_memory_utilization {
            if !util.is_empty() {
                cmd.arg("--gpu-memory-utilization").arg(util);
            }
        }
        if let Some(kv_mib) = cfg.kv_cache_memory_mib {
            cmd.arg("--kv-cache-memory-bytes")
                .arg((kv_mib * 1024 * 1024).to_string());
        }
        cmd.env("ACEMUSIC_LOW_VRAM", if cfg.low_vram { "1" } else { "0" })
            .env("ACEMUSIC_SPLIT_VOCAB", if cfg.split_vocab { "1" } else { "0" })
            .env("ACEMUSIC_DECODER_HALF", if cfg.decoder_half { "1" } else { "0" });
    } else if cfg.model_load_mode != "resident" {
        cmd.arg("--staged");
    }
}

pub(crate) fn apply_portable_env(cmd: &mut Command, data_dir: &Path, out_dir: &Path, cfg: &StudioConfig) {
    let models_dir = cfg.resolved_models_dir().unwrap_or_else(|| data_dir.join("models"));
    let tmp_dir = platform::paths::portable_temp_dir(data_dir);
    let _ = fs::create_dir_all(&tmp_dir);
    cmd.env("ACEMUSIC_APP_VERSION", env!("CARGO_PKG_VERSION"))
        .env("ACEMUSIC_BACKEND_PORT", cfg.backend_port.to_string())
        .env("ACEMUSIC_BACKEND_URL", cfg.backend_url())
        .env("ACEMUSIC_UI_HOST", "127.0.0.1")
        .env("ACEMUSIC_UI_PORT", cfg.ui_port.to_string())
        .env("ACEMUSIC_MODELS_DIR", &models_dir)
        .env("ACEMUSIC_OUT_DIR", out_dir)
        .env("ACEMUSIC_RUNTIME_DIR", data_dir.join("runtime"))
        .env("UV_CACHE_DIR", data_dir.join("uv-cache"))
        .env("HF_HOME", out_dir.join(".hf-cache"))
        .env("TORCH_HOME", models_dir.join("torch-cache"))
        .env("TEMP", &tmp_dir)
        .env("TMP", &tmp_dir)
        .env("TMPDIR", &tmp_dir)
        .env("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True");

    if let Some(proxy) = &cfg.http_proxy {
        cmd.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
    }
    if cfg.launch_mode != "manual" || cfg.low_vram {
        if let Some(vram) = &cfg.audio_vram_gib {
            cmd.env("ACEMUSIC_AUDIO_VRAM_GIB", vram);
        }
    }
    apply_audiocpp_env(cmd, cfg, platform::current_os(), platform::current_arch());
}

pub(crate) fn apply_audiocpp_env(
    cmd: &mut Command,
    cfg: &StudioConfig,
    os: platform::TargetOs,
    arch: platform::TargetArch,
) {
    if let Some(server) = crate::audiocpp::resolve_server_path(cfg) {
        cmd.env("ACEMUSIC_AUDIOCPP_SERVER", server);
    }
    // Pass Vulkan beside CPU in auto mode so upstream Python `acemusic/backend/audiocpp.py`
    // owns the COOPMAT2-off -> COOPMAT-off -> CPU fallback chain (no duplicate retry loop).
    // shortcut: upstream v0.4.4 daemon/audiocpp.rs ignores ACEMUSIC_AUDIOCPP_GRAPHICS for
    // one-shot Studio tools when ACEMUSIC_AUDIOCPP_SERVER is set; revisit when upstream honors it.
    if let Some(graphics) = crate::audiocpp::resolve_graphics_server_for_env_for(cfg, os, arch) {
        cmd.env("ACEMUSIC_AUDIOCPP_GRAPHICS", graphics);
    } else {
        cmd.env_remove("ACEMUSIC_AUDIOCPP_GRAPHICS");
    }
}

pub(crate) fn tcp_port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

pub(crate) fn is_acemusic_backend(cfg: &StudioConfig) -> bool {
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
    info.get("readiness").is_some() || info.get("service").is_some() || info.get("version").is_some()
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

pub(crate) fn format_warmup_failure(
    info: &serde_json::Value,
    log_fallback: Option<String>,
) -> String {
    let failure = info.get("failure");
    let cause = failure
        .and_then(|f| f.get("cause"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let kind = failure
        .and_then(|f| f.get("kind"))
        .and_then(|v| v.as_str());
    let detail = cause.map(str::to_string).or(log_fallback);
    let prefix = match kind {
        Some("graphics") => Some("显存不足"),
        Some("memory") => Some("系统内存不足"),
        Some("crash") => Some("显卡驱动或推理内核异常"),
        Some("compiler") => Some("缺少 C 编译器（Ubuntu/Debian 可运行 sudo apt install gcc 后重试）"),
        _ => None,
    };
    match (prefix, detail) {
        (Some(p), Some(d)) => format!("模型唤醒失败（{p}）：{d}"),
        (Some(p), None) => format!("模型唤醒失败：{p}"),
        (None, Some(d)) => format!("模型唤醒失败：{d}"),
        (None, None) => "模型唤醒失败，请查看引擎日志".into(),
    }
}

pub(crate) fn last_log_error(log_path: &Path, start_offset: u64) -> Option<String> {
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
        .find(|l| {
            let lower = l.to_ascii_lowercase();
            l.starts_with("Error:")
                || l.starts_with("error:")
                || l.starts_with("Model warmup failed:")
                || l.starts_with("The service could not load its models:")
                || lower.contains("failed to find c compiler")
                || lower.contains("did not finish within 30 minutes")
        })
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
    use super::{last_log_error, normal_eta_secs, parse_engine_log_stage};
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn normal_eta_secs_uses_history_and_fallback() {
        assert_eq!(normal_eta_secs(None), 90);
        assert_eq!(normal_eta_secs(Some(5)), 90);
        assert_eq!(normal_eta_secs(Some(45)), 45);
        assert_eq!(normal_eta_secs(Some(70)), 70);
        assert_eq!(normal_eta_secs(Some(400)), 90);
    }

    #[test]
    fn parse_engine_log_stage_maps_expected_stages() {
        let s1 = parse_engine_log_stage("Preparing the flash environment...\nCreating virtual environment", None).unwrap();
        assert_eq!(s1.percent, 22);
        assert_eq!(s1.eta_secs, Some(45));

        let s2 = parse_engine_log_stage("Installed 98 packages in 29.06s", None).unwrap();
        assert_eq!(s2.percent, 32);

        let s3 = parse_engine_log_stage("starting the lm worker (loading its models)", Some(72)).unwrap();
        assert_eq!(s3.percent, 48);
        assert_eq!(s3.eta_secs, Some(72));
        assert!(!s3.is_first_compile);

        let s4 = parse_engine_log_stage("The first start compiles the language model for this GPU", Some(72)).unwrap();
        assert_eq!(s4.percent, 62);
        assert!(s4.is_first_compile);
        assert_eq!(s4.eta_secs, Some(900));

        let s5 = parse_engine_log_stage("lm worker ready: {'backend': 'vllm'}", None).unwrap();
        assert_eq!(s5.percent, 78);
        assert_eq!(s5.eta_secs, Some(15));

        let s6 = parse_engine_log_stage("models ready: vllm language model on pytorch audio", None).unwrap();
        assert_eq!(s6.percent, 90);
        assert_eq!(s6.eta_secs, None);

        let retry = parse_engine_log_stage("Trying a configuration that needs less: {\"no_drafter\":true}", Some(60)).unwrap();
        assert!(retry.is_retry);
        assert!(!retry.is_first_compile);
        assert_eq!(retry.title, "显存或驱动异常，正在自动降配重试");

        let compiler = parse_engine_log_stage("RuntimeError: Failed to find C compiler. Please specify via CC", None).unwrap();
        assert!(compiler.is_retry);
        assert_eq!(compiler.title, "缺少 C 编译器");
        assert_eq!(compiler.eta_secs, None);

        let timeout = parse_engine_log_stage("The model did not finish within 30 minutes. Choose a smaller model or a shorter length", None).unwrap();
        assert!(timeout.is_retry);
        assert_eq!(timeout.title, "模型推理超时已中止（30 分钟）");
        assert_eq!(timeout.eta_secs, None);
    }

    #[test]
    fn format_warmup_failure_prefers_v044_info_failure_fields() {
        let info = serde_json::json!({
            "readiness": "failed",
            "failure": { "kind": "compiler", "cause": "RuntimeError: Failed to find C compiler." }
        });
        let msg = super::format_warmup_failure(&info, Some("stale".into()));
        assert!(msg.contains("缺少 C 编译器") && msg.contains("Failed to find C compiler."));

        let oom = serde_json::json!({
            "readiness": "failed",
            "failure": { "kind": "graphics", "cause": "CUDA out of memory" }
        });
        assert_eq!(
            super::format_warmup_failure(&oom, None),
            "模型唤醒失败（显存不足）：CUDA out of memory"
        );

        let fallback = serde_json::json!({ "readiness": "failed" });
        assert_eq!(
            super::format_warmup_failure(&fallback, Some("Error: boom".into())),
            "模型唤醒失败：Error: boom"
        );
    }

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

        // Picks v0.4.4 warmup / compiler / timeout root-cause lines ahead of trailing details.
        let warmup = format!("{prev}Model warmup failed: CUDA out of memory\nDetails: /tmp/service.log\n");
        fs::write(&path, &warmup).unwrap();
        assert_eq!(
            last_log_error(&path, offset).as_deref(),
            Some("Model warmup failed: CUDA out of memory")
        );

        let slow = format!("{prev}The model did not finish within 30 minutes. Choose a smaller model or a shorter length\ntrailing\n");
        fs::write(&path, &slow).unwrap();
        assert_eq!(
            last_log_error(&path, offset).as_deref(),
            Some("The model did not finish within 30 minutes. Choose a smaller model or a shorter length")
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

    #[test]
    fn inspect_lm_precisions_detects_installed_and_incomplete() {
        let root = std::env::temp_dir().join(format!(
            "acemusic-lm-prec-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let bf16_dir = root.join("lm");
        fs::create_dir_all(bf16_dir.join("loop")).unwrap();
        fs::write(bf16_dir.join("model.safetensors"), b"weights").unwrap();
        fs::write(bf16_dir.join("config.json"), b"{}").unwrap();
        fs::write(bf16_dir.join("tokenizer.json"), b"{}").unwrap();
        fs::write(bf16_dir.join("loop").join("weights.safetensors"), b"loop").unwrap();

        // Incomplete int8 dir (missing loop/weights.safetensors) must not report installed.
        let int8_dir = root.join("lm-int8");
        fs::create_dir_all(&int8_dir).unwrap();
        fs::write(int8_dir.join("model.safetensors"), b"weights").unwrap();
        fs::write(int8_dir.join("config.json"), b"{}").unwrap();
        fs::write(int8_dir.join("tokenizer.json"), b"{}").unwrap();

        let statuses = super::inspect_lm_precisions(&root);
        let find = |id: &str| statuses.iter().find(|s| s.id == id).unwrap().installed;
        assert!(find("bf16"));
        assert!(!find("int8"));
        assert!(!find("fp8"));
        assert!(!find("int4"));
        assert!(!find("mxfp8"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn inspect_installed_models_checks_weights_and_ready_marker() {
        let root = std::env::temp_dir().join(format!(
            "acemusic-installed-models-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let data_dir = root.join("data");
        let models_dir = root.join("models");
        let yue2_dir = models_dir.join("yue2");
        fs::create_dir_all(&yue2_dir).unwrap();
        fs::write(yue2_dir.join("model.safetensors"), b"weights").unwrap();
        fs::write(yue2_dir.join("config.json"), b"{}").unwrap();

        // Without runtime ready marker, yue2 must report false.
        let before = super::inspect_installed_models(&data_dir, &models_dir, true);
        assert_eq!(before.get("flash"), Some(&true));
        assert_eq!(before.get("yue2"), Some(&false));
        assert_eq!(before.get("ace-step-1.5"), Some(&false));

        let ready_dir = data_dir.join("runtime/profiles/cuda/yue2/abc123");
        fs::create_dir_all(&ready_dir).unwrap();
        fs::write(ready_dir.join("ready"), b"ok").unwrap();

        let after = super::inspect_installed_models(&data_dir, &models_dir, false);
        assert_eq!(after.get("flash"), Some(&false));
        assert_eq!(after.get("yue2"), Some(&true));
        assert_eq!(after.get("ace-step-1.0"), Some(&false));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn apply_engine_launch_options_passes_flash_flags_only_for_flash() {
        let mut cfg = crate::config::StudioConfig::default();
        cfg.launch_mode = "manual".to_string();
        cfg.staged = true;
        cfg.lm_precision = Some("bf16".to_string());

        let mut flash_cmd = std::process::Command::new("acemusic");
        super::apply_engine_launch_options(&mut flash_cmd, &cfg, "flash");
        let flash_args: Vec<_> = flash_cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(flash_args.iter().any(|a| a == "--staged"));
        assert!(flash_args.windows(2).any(|w| w == ["--precision", "bf16"]));

        for model in ["ace-step-1.5", "yue2", "ace-step-1.0"] {
            let mut cmd = std::process::Command::new("acemusic");
            super::apply_engine_launch_options(&mut cmd, &cfg, model);
            assert_eq!(cmd.get_args().count(), 0, "unexpected Flash flags for {model}");
        }
    }

    #[test]
    fn apply_audiocpp_env_sets_or_removes_vulkan_by_mode_and_platform() {
        use crate::config::StudioConfig;
        use crate::platform::{TargetArch, TargetOs};
        use std::process::Command;

        let dir = std::env::temp_dir().join(format!("ace-sup-audiocpp-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut cfg = StudioConfig::default();
        cfg.data_dir = Some(dir.clone());
        let vk_dir = crate::audiocpp::vulkan_server_dir(&cfg).unwrap();
        fs::create_dir_all(&vk_dir).unwrap();
        let vk_exe = vk_dir.join("audiocpp_server.exe");
        fs::write(&vk_exe, b"vk").unwrap();

        let mut cmd_auto = Command::new("noop");
        super::apply_audiocpp_env(&mut cmd_auto, &cfg, TargetOs::Windows, TargetArch::X86_64);
        assert!(cmd_auto.get_envs().any(|(k, v)| {
            k == "ACEMUSIC_AUDIOCPP_GRAPHICS" && v == Some(vk_exe.as_os_str())
        }));

        let mut cmd_mac = Command::new("noop");
        super::apply_audiocpp_env(&mut cmd_mac, &cfg, TargetOs::Macos, TargetArch::Aarch64);
        assert!(cmd_mac.get_envs().any(|(k, v)| k == "ACEMUSIC_AUDIOCPP_GRAPHICS" && v.is_none()));

        cfg.audiocpp_gpu_mode = "cpu".to_string();
        let mut cmd_cpu = Command::new("noop");
        super::apply_audiocpp_env(&mut cmd_cpu, &cfg, TargetOs::Windows, TargetArch::X86_64);
        assert!(cmd_cpu.get_envs().any(|(k, v)| k == "ACEMUSIC_AUDIOCPP_GRAPHICS" && v.is_none()));
        let _ = fs::remove_dir_all(&dir);
    }
}
