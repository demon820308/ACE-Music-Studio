use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::config::StudioConfig;
use crate::platform;
use crate::supervisor::ServiceSupervisor;

#[derive(Debug, Clone, Serialize)]
pub struct CacheStats {
    pub uv_cache_bytes: u64,
    pub tmp_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CleanCacheResult {
    pub freed_bytes: u64,
    pub remaining_bytes: u64,
}

/// Redacts embedded credentials in proxy URLs before writing diagnostic reports.
pub fn sanitize_proxy_url(raw: &str) -> String {
    if let Some((scheme, rest)) = raw.split_once("://") {
        if let Some((_, host)) = rest.rsplit_once('@') {
            return format!("{scheme}://***:***@{host}");
        }
    }
    raw.to_string()
}

pub fn inspect_cache(cfg: &StudioConfig) -> CacheStats {
    let Some(data_dir) = &cfg.data_dir else {
        return CacheStats {
            uv_cache_bytes: 0,
            tmp_bytes: 0,
            total_bytes: 0,
        };
    };
    let uv_cache_bytes = platform::system::dir_size_bytes(&data_dir.join("uv-cache"));
    let tmp_bytes = platform::system::dir_size_bytes(&data_dir.join("tmp"));
    CacheStats {
        uv_cache_bytes,
        tmp_bytes,
        total_bytes: uv_cache_bytes.saturating_add(tmp_bytes),
    }
}

/// Safely cleans `uv-cache` and `tmp` only; never touches `models/` or `output/`.
pub fn clean_cache(cfg: &StudioConfig) -> Result<CleanCacheResult, String> {
    let data_dir = cfg
        .data_dir
        .as_ref()
        .ok_or_else(|| "尚未配置数据目录".to_string())?;
    let before = inspect_cache(cfg).total_bytes;

    for sub in ["uv-cache", "tmp"] {
        let target = data_dir.join(sub);
        if target.is_dir() {
            if let Ok(entries) = fs::read_dir(&target) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        let _ = fs::remove_dir_all(&p);
                    } else {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }

    let after = inspect_cache(cfg).total_bytes;
    Ok(CleanCacheResult {
        freed_bytes: before.saturating_sub(after),
        remaining_bytes: after,
    })
}

pub fn read_local_engine_version(cfg: &StudioConfig) -> Option<String> {
    let data_dir = cfg.data_dir.as_ref()?;
    let engine = platform::paths::engine_path_in(data_dir, platform::current_os());
    if !engine.is_file() {
        return None;
    }
    let mut cmd = Command::new(engine);
    cmd.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

fn read_log_tail(path: &Path, max_lines: usize) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    if lines.is_empty() {
        return None;
    }
    let start = lines.len().saturating_sub(max_lines);
    Some(lines[start..].join("\n"))
}

pub fn export_diagnostics(cfg: &StudioConfig) -> Result<PathBuf, String> {
    let base_dir = cfg
        .data_dir
        .clone()
        .unwrap_or_else(platform::paths::runtime_config_dir);
    let tmp_dir = base_dir.join("tmp");
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("无法创建诊断输出目录：{e}"))?;

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let report_path = tmp_dir.join(format!("ace-music-diagnostics-{ts}.txt"));

    let check = ServiceSupervisor::inspect(cfg);
    let cache = inspect_cache(cfg);
    let engine_ver = read_local_engine_version(cfg).unwrap_or_else(|| "未安装或无法读取".to_string());
    let disk_line = cfg
        .data_dir
        .as_ref()
        .map(|d| {
            let h = platform::system::inspect_path_health(d);
            format!(
                "path={} free_gib={:?} warnings={:?}",
                h.path.display(),
                h.available_gib.map(|v| (v * 10.0).round() / 10.0),
                h.warnings
            )
        })
        .unwrap_or_else(|| "未设置数据目录".to_string());

    let proxy_redacted = cfg
        .http_proxy
        .as_deref()
        .map(sanitize_proxy_url)
        .unwrap_or_else(|| "未配置".to_string());

    let mut content = format!(
        "=== ACE Music Studio Diagnostics ===\n\
         Timestamp: {ts}\n\
         App Version: {}\n\
         Platform: {:?} / {:?}\n\
         Engine Version: {engine_ver}\n\
         Backend Port: {} | UI Port: {}\n\
         Model Source: {}\n\
         Audio VRAM Limit: {}\n\
         Close To Tray: {}\n\
         Proxy (sanitized): {proxy_redacted}\n\
         Disk Health: {disk_line}\n\
         Cache (bytes): uv_cache={} tmp={} total={}\n\
         Engine Exists: {} ({:?})\n\
         Python Runtime: {:?}\n\
         UI Server Script: {:?}\n\
         Models Ready: {}\n\
         Missing Items: {:?}\n",
        env!("CARGO_PKG_VERSION"),
        platform::current_os(),
        platform::current_arch(),
        cfg.backend_port,
        cfg.ui_port,
        cfg.model_source,
        cfg.audio_vram_gib.as_deref().unwrap_or("自动"),
        cfg.close_to_tray,
        cache.uv_cache_bytes,
        cache.tmp_bytes,
        cache.total_bytes,
        check.engine_exists,
        check.engine_path,
        check.python_path,
        check.ui_server_path,
        check.models_ready,
        check.missing_items,
    );

    let logs_dir = cfg
        .resolved_out_dir()
        .unwrap_or_else(|| base_dir.join("output"))
        .join("logs");
    for name in [
        "studio.log",
        "desktop-ui.log",
        "desktop-engine.log",
        "audio.log",
        "lm.log",
    ] {
        if let Some(tail) = read_log_tail(&logs_dir.join(name), 120) {
            content.push_str(&format!("\n=== Log Tail: {name} ===\n{tail}\n"));
        }
    }

    fs::write(&report_path, content).map_err(|e| format!("写入诊断报告失败：{e}"))?;
    let _ = platform::process::open_in_file_manager(&tmp_dir);
    Ok(report_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_proxy_credentials() {
        assert_eq!(
            sanitize_proxy_url("http://alice:s3cr3t@127.0.0.1:7890"),
            "http://***:***@127.0.0.1:7890"
        );
        assert_eq!(
            sanitize_proxy_url("http://127.0.0.1:7890"),
            "http://127.0.0.1:7890"
        );
    }
}
