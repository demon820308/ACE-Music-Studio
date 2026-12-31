use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use super::TargetOs;

pub const RECOMMENDED_MIN_FREE_GIB: f64 = 40.0;

#[derive(Debug, Clone, Serialize)]
pub struct PathHealth {
    pub path: PathBuf,
    pub available_bytes: Option<u64>,
    pub available_gib: Option<f64>,
    pub recommended_min_gib: f64,
    pub is_system_drive: bool,
    pub path_length: usize,
    pub warnings: Vec<String>,
}

/// Returns available disk bytes for `path` (walking up to the nearest existing ancestor).
pub fn available_disk_bytes(path: &Path) -> Result<u64, String> {
    let mut probe = path.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            return Err(format!("No existing ancestor for {}", path.display()));
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let wide: Vec<u16> = probe
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut free_bytes: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes as *mut u64,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(format!("GetDiskFreeSpaceExW failed for {}", probe.display()));
        }
        Ok(free_bytes)
    }

    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;

        let c_path = CString::new(probe.as_os_str().as_bytes())
            .map_err(|_| "Invalid path containing NUL byte".to_string())?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
        if rc != 0 {
            return Err(format!("statvfs failed for {}", probe.display()));
        }
        Ok((stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
    }
}

/// Evaluates path health (free disk space, system drive, Windows long path risk).
pub fn evaluate_path_health(path: &Path, os: TargetOs, available_bytes: Option<u64>) -> PathHealth {
    let path_str = path.to_string_lossy();
    let path_length = path_str.chars().count();
    let available_gib = available_bytes.map(|b| (b as f64) / (1024.0 * 1024.0 * 1024.0));

    let is_system_drive = match os {
        TargetOs::Windows => {
            let sys_drive = std::env::var("SystemDrive")
                .unwrap_or_else(|_| "C:".to_string())
                .to_ascii_uppercase();
            path_str.to_ascii_uppercase().starts_with(&sys_drive)
        }
        _ => false,
    };

    let mut warnings = Vec::new();
    if is_system_drive {
        warnings.push("当前位于系统盘，完整模型与缓存约占 18~30 GB，建议改选非系统盘目录。".to_string());
    }
    if let Some(gib) = available_gib {
        if gib < RECOMMENDED_MIN_FREE_GIB {
            warnings.push(format!(
                "目标磁盘剩余空间仅 {:.1} GB，建议预留至少 {:.0} GB 以容纳模型与作品。",
                gib, RECOMMENDED_MIN_FREE_GIB
            ));
        }
    }
    if os == TargetOs::Windows && path_length > 100 {
        warnings.push(format!(
            "当前路径长度 {} 字符较深，Windows 下 Python 虚拟环境可能触发 260 字符长路径限制，建议使用更短路径（如 D:\\ACE-Music）。",
            path_length
        ));
    }

    PathHealth {
        path: path.to_path_buf(),
        available_bytes,
        available_gib,
        recommended_min_gib: RECOMMENDED_MIN_FREE_GIB,
        is_system_drive,
        path_length,
        warnings,
    }
}

pub fn inspect_path_health(path: &Path) -> PathHealth {
    let bytes = available_disk_bytes(path).ok();
    evaluate_path_health(path, super::current_os(), bytes)
}

/// Recursively computes total file size in bytes; ignores unreadable entries.
pub fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    let mut total: u64 = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                stack.push(entry.path());
            }
        }
    }
    total
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct HardwareProfile {
    pub gpu_name: Option<String>,
    pub vendor: String,
    pub vram_gib: Option<f64>,
    pub ram_gib: Option<f64>,
    pub cuda_available: bool,
    pub cuda_version: Option<String>,
    pub driver_version: Option<String>,
    pub disk_free_gib: Option<f64>,
    pub tier: String,
    pub recommended_model: String,
    pub recommended_precision: String,
    pub recommended_low_vram: bool,
    pub reason: String,
}

#[derive(Debug, Clone)]
struct StaticHardwareInfo {
    gpu_name: Option<String>,
    vram_gib: Option<f64>,
    ram_gib: Option<f64>,
    cuda_available: bool,
    cuda_version: Option<String>,
    driver_version: Option<String>,
}

fn hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn parse_nvidia_smi_output(text: &str) -> Option<(String, Option<f64>, Option<String>)> {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    let mut parts = line.split(',').map(str::trim);
    let name = parts.next()?.to_string();
    if name.is_empty() {
        return None;
    }
    let vram_gib = parts
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|m| *m > 0.0)
        .map(|mib| ((mib / 1024.0) * 10.0).round() / 10.0);
    let driver = parts
        .next()
        .filter(|s| !s.is_empty() && *s != "[N/A]" && *s != "N/A")
        .map(str::to_string);
    Some((name, vram_gib, driver))
}

fn parse_cuda_version(text: &str) -> Option<String> {
    let marker = "CUDA Version:";
    let idx = text.find(marker)?;
    let rest = text[idx + marker.len()..].trim_start();
    let ver: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    (!ver.is_empty()).then_some(ver)
}

fn infer_gpu_vendor(name: Option<&str>, os: TargetOs) -> String {
    let lower = name.unwrap_or("").to_ascii_lowercase();
    if lower.contains("nvidia") || lower.contains("geforce") || lower.contains("rtx") || lower.contains("gtx") || lower.contains("quadro") || lower.contains("tesla") {
        "nvidia".to_string()
    } else if lower.contains("amd") || lower.contains("radeon") {
        "amd".to_string()
    } else if lower.contains("intel") || lower.contains("arc") || lower.contains("iris") {
        "intel".to_string()
    } else if lower.contains("apple") || os == TargetOs::Macos {
        "apple".to_string()
    } else {
        "unknown".to_string()
    }
}

fn detect_nvidia_gpu() -> Option<(String, Option<f64>, Option<String>, Option<String>)> {
    let query = hidden_cmd("nvidia-smi")
        .args([
            "--query-gpu=name,memory.total,driver_version",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()?;
    if !query.status.success() {
        return None;
    }
    let out = String::from_utf8_lossy(&query.stdout);
    let (name, vram_gib, driver) = parse_nvidia_smi_output(&out)?;
    let cuda_version = hidden_cmd("nvidia-smi")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| parse_cuda_version(&String::from_utf8_lossy(&o.stdout)));
    Some((name, vram_gib, driver, cuda_version))
}

#[cfg(windows)]
fn detect_host_fallback() -> (Option<String>, Option<f64>, Option<f64>) {
    let script = "$gpu = Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1 Name,AdapterRAM; $ram = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory; [pscustomobject]@{ gpu = $gpu.Name; vram = $gpu.AdapterRAM; ram = $ram } | ConvertTo-Json -Compress";
    let Ok(out) = hidden_cmd("powershell")
        .args(["-NoProfile", "-Command", script])
        .output()
    else {
        return (None, None, None);
    };
    if !out.status.success() {
        return (None, None, None);
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return (None, None, None);
    };
    let gpu = val
        .get("gpu")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let vram = val
        .get("vram")
        .and_then(|v| v.as_f64())
        .filter(|b| *b > 0.0)
        .map(|b| ((b / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0);
    let ram = val
        .get("ram")
        .and_then(|v| v.as_f64())
        .filter(|b| *b > 0.0)
        .map(|b| ((b / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0);
    (gpu, vram, ram)
}

#[cfg(target_os = "macos")]
fn detect_host_fallback() -> (Option<String>, Option<f64>, Option<f64>) {
    let ram = hidden_cmd("sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().ok())
        .filter(|b| *b > 0.0)
        .map(|b| ((b / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0);
    let gpu = hidden_cmd("sysctl")
        .args(["-n", "machdep.cpu.brand_string"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());
    (gpu, ram, ram)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn detect_host_fallback() -> (Option<String>, Option<f64>, Option<f64>) {
    let ram = std::fs::read_to_string("/proc/meminfo")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("MemTotal:"))
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|kb| kb.parse::<f64>().ok())
                .map(|kb| ((kb / (1024.0 * 1024.0)) * 10.0).round() / 10.0)
        });
    (None, None, ram)
}

fn static_hardware_info() -> &'static StaticHardwareInfo {
    static INFO: OnceLock<StaticHardwareInfo> = OnceLock::new();
    INFO.get_or_init(|| {
        let nvidia = detect_nvidia_gpu();
        let (fb_gpu, fb_vram, ram_gib) = detect_host_fallback();
        if let Some((name, vram_gib, driver_version, cuda_version)) = nvidia {
            StaticHardwareInfo {
                gpu_name: Some(name),
                vram_gib: vram_gib.or(fb_vram),
                ram_gib,
                cuda_available: true,
                cuda_version,
                driver_version,
            }
        } else {
            StaticHardwareInfo {
                gpu_name: fb_gpu,
                vram_gib: fb_vram,
                ram_gib,
                cuda_available: false,
                cuda_version: None,
                driver_version: None,
            }
        }
    })
}

/// Pure recommendation policy mapping probed hardware specs to a default ACE-Music Flash tier.
pub fn recommend_for_hardware(
    os: TargetOs,
    gpu_name: Option<String>,
    vram_gib: Option<f64>,
    ram_gib: Option<f64>,
    cuda_available: bool,
    cuda_version: Option<String>,
    driver_version: Option<String>,
    disk_free_gib: Option<f64>,
) -> HardwareProfile {
    let vendor = infer_gpu_vendor(gpu_name.as_deref(), os);
    let mem = if os == TargetOs::Macos && vendor == "apple" {
        ram_gib.or(vram_gib)
    } else {
        vram_gib
    };

    let (tier, precision, low_vram, reason) = match (cuda_available || (os == TargetOs::Macos && vendor == "apple"), mem) {
        (true, Some(g)) if g >= 20.0 => (
            "workstation",
            "bf16",
            false,
            format!("检测到 {:.1} GB 可用显存/统一内存，推荐使用原精度 bf16 获得最佳音质。", g),
        ),
        (true, Some(g)) if g >= 14.0 => (
            "high",
            "fp8",
            false,
            format!("检测到 {:.1} GB 显存，推荐 fp8 兼顾音质与速度（若显存偏紧可改用 int8）。", g),
        ),
        (true, Some(g)) if g >= 10.0 => (
            "standard",
            "int8",
            false,
            format!("检测到 {:.1} GB 显存，推荐均衡的 int8 模型组合。", g),
        ),
        (true, Some(g)) if g >= 5.5 => (
            "entry",
            "int4",
            true,
            format!("检测到 {:.1} GB 显存，推荐低显存 int4 并开启单模型显存保护。", g),
        ),
        (true, Some(g)) => (
            "cpu",
            "int4",
            true,
            format!("检测到 {:.1} GB 显存低于 6 GB，推荐 int4 + 低显存模式以减少 OOM。", g),
        ),
        _ => (
            "cpu",
            "int4",
            true,
            "未检测到可用 CUDA 或高显存 Apple 显卡，推荐使用轻量 int4 与低显存模式。".to_string(),
        ),
    };

    HardwareProfile {
        gpu_name,
        vendor,
        vram_gib,
        ram_gib,
        cuda_available,
        cuda_version,
        driver_version,
        disk_free_gib,
        tier: tier.to_string(),
        recommended_model: "flash".to_string(),
        recommended_precision: precision.to_string(),
        recommended_low_vram: low_vram,
        reason,
    }
}

pub fn detect_hardware(disk_probe_path: Option<&Path>) -> HardwareProfile {
    let info = static_hardware_info();
    let disk_free_gib = disk_probe_path
        .and_then(|p| available_disk_bytes(p).ok())
        .map(|b| ((b as f64 / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0);
    recommend_for_hardware(
        super::current_os(),
        info.gpu_name.clone(),
        info.vram_gib,
        info.ram_gib,
        info.cuda_available,
        info.cuda_version.clone(),
        info.driver_version.clone(),
        disk_free_gib,
    )
}

/// Best-effort lookup of the process listening on a local TCP port (used when a foreign service holds a port).
pub fn describe_port_owner(port: u16) -> Option<String> {
    #[cfg(windows)]
    {
        let script = format!(
            "$c = Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) {{ $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; if ($p) {{ \"$($p.ProcessName) (PID $($p.Id))\" }} else {{ \"PID $($c.OwningProcess)\" }} }}"
        );
        let out = hidden_cmd("powershell")
            .args(["-NoProfile", "-Command", &script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (!text.is_empty()).then_some(text)
    }
    #[cfg(unix)]
    {
        let out = hidden_cmd("lsof")
            .args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN"])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().nth(1)?;
        let mut cols = line.split_whitespace();
        let cmd = cols.next()?;
        let pid = cols.next()?;
        Some(format!("{cmd} (PID {pid})"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_low_disk_and_long_windows_path() {
        let long_path = PathBuf::from(format!("C:\\{}", "nested_folder\\".repeat(9)));
        let health = evaluate_path_health(
            &long_path,
            TargetOs::Windows,
            Some(12 * 1024 * 1024 * 1024),
        );
        assert!(health.is_system_drive);
        assert!(health.warnings.iter().any(|w| w.contains("系统盘")));
        assert!(health.warnings.iter().any(|w| w.contains("剩余空间")));
        assert!(health.warnings.iter().any(|w| w.contains("260 字符")));
    }

    #[test]
    fn reads_real_temp_dir_free_space() {
        let free = available_disk_bytes(&std::env::temp_dir()).unwrap();
        assert!(free > 0);
    }

    #[test]
    fn parses_nvidia_smi_and_cuda_version() {
        let parsed = parse_nvidia_smi_output("NVIDIA GeForce RTX 4090, 24564, 560.94\n").unwrap();
        assert_eq!(parsed.0, "NVIDIA GeForce RTX 4090");
        assert!((parsed.1.unwrap() - 24.0).abs() < 0.2);
        assert_eq!(parsed.2.as_deref(), Some("560.94"));
        let banner = "| NVIDIA-SMI 560.94   Driver Version: 560.94   CUDA Version: 12.6 |";
        assert_eq!(parse_cuda_version(banner).as_deref(), Some("12.6"));
    }

    #[test]
    fn recommends_precision_tiers_from_hardware() {
        let ws = recommend_for_hardware(
            TargetOs::Windows,
            Some("NVIDIA GeForce RTX 4090".into()),
            Some(24.0),
            Some(64.0),
            true,
            Some("12.6".into()),
            Some("560.94".into()),
            Some(120.0),
        );
        assert_eq!(ws.tier, "workstation");
        assert_eq!(ws.recommended_precision, "bf16");
        assert!(!ws.recommended_low_vram);

        let entry = recommend_for_hardware(
            TargetOs::Windows,
            Some("NVIDIA GeForce RTX 3060 Laptop GPU".into()),
            Some(6.0),
            Some(16.0),
            true,
            Some("12.4".into()),
            Some("551.86".into()),
            Some(80.0),
        );
        assert_eq!(entry.tier, "entry");
        assert_eq!(entry.recommended_precision, "int4");
        assert!(entry.recommended_low_vram);

        let cpu = recommend_for_hardware(
            TargetOs::Linux,
            None,
            None,
            Some(32.0),
            false,
            None,
            None,
            Some(50.0),
        );
        assert_eq!(cpu.tier, "cpu");
        assert_eq!(cpu.recommended_precision, "int4");
        assert!(cpu.recommended_low_vram);
    }
}
