use serde::Serialize;
use std::path::{Path, PathBuf};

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
}
