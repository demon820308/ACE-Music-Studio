use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};

use crate::platform;

const COPY_BUF_BYTES: usize = 4 * 1024 * 1024;
pub(crate) const DISK_SAFETY_MARGIN_BYTES: u64 = 512 * 1024 * 1024;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Serialize)]
pub struct ModelsMoveProgress {
    pub stage: String,
    pub message: String,
    pub current_file: Option<String>,
    pub files_done: usize,
    pub total_files: usize,
    pub bytes_done: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_mb_s: Option<f64>,
    pub eta_sec: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct MovePlan {
    pub old_dir: Option<PathBuf>,
    pub new_dir: PathBuf,
    pub unchanged: bool,
    pub has_entries: bool,
}

#[derive(Debug, Clone)]
pub struct MoveOutcome {
    pub moved_files: usize,
    pub moved_bytes: u64,
    pub unchanged: bool,
    pub cleanup_old_dir: Option<PathBuf>,
}

struct ScannedEntry {
    rel: PathBuf,
    is_dir: bool,
    size: u64,
}

/// Lexically normalizes a path and canonicalizes its nearest existing ancestor so
/// Windows drive-letter casing, 8.3 short paths (e.g. `RUNNER~1`), `\\?\` prefixes,
/// and symlinks (e.g. macOS `/var` -> `/private/var`) don't break same/nesting checks.
pub fn normalize_for_compare(path: &Path) -> PathBuf {
    let raw_in = path.to_string_lossy();
    let stripped_in = raw_in.strip_prefix(r"\\?\").unwrap_or(&raw_in);
    let mut lexical = PathBuf::new();
    for comp in Path::new(stripped_in).components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                lexical.pop();
            }
            other => lexical.push(other.as_os_str()),
        }
    }

    let mut missing_tail = Vec::new();
    let mut probe = lexical.as_path();
    let resolved = loop {
        if let Ok(canon) = fs::canonicalize(probe) {
            let mut full = canon;
            for seg in missing_tail.iter().rev() {
                full.push(seg);
            }
            break full;
        }
        match (probe.parent(), probe.file_name()) {
            (Some(parent), Some(name)) if parent != probe => {
                missing_tail.push(name.to_os_string());
                probe = parent;
            }
            _ => break lexical,
        }
    };

    let raw = resolved.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let out = PathBuf::from(stripped);
    #[cfg(windows)]
    {
        PathBuf::from(out.to_string_lossy().to_ascii_lowercase())
    }
    #[cfg(not(windows))]
    {
        out
    }
}

pub fn paths_equal(a: &Path, b: &Path) -> bool {
    normalize_for_compare(a) == normalize_for_compare(b)
}

/// Best-effort check whether two paths reside on the same filesystem volume/drive.
pub fn is_same_volume(a: &Path, b: &Path) -> bool {
    let na = normalize_for_compare(a);
    let nb = normalize_for_compare(b);
    #[cfg(windows)]
    {
        na.components().next() == nb.components().next()
    }
    #[cfg(not(windows))]
    {
        let dev = |p: &Path| {
            use std::os::unix::fs::MetadataExt;
            p.ancestors()
                .find(|anc| anc.exists())
                .and_then(|anc| fs::metadata(anc).ok())
                .map(|m| m.dev())
        };
        dev(&na).is_some() && dev(&na) == dev(&nb)
    }
}

pub fn is_nested_path(a: &Path, b: &Path) -> bool {
    let na = normalize_for_compare(a);
    let nb = normalize_for_compare(b);
    na != nb && (na.starts_with(&nb) || nb.starts_with(&na))
}

fn dir_has_entries(dir: &Path) -> Result<bool, String> {
    if !dir.exists() {
        return Ok(false);
    }
    if !dir.is_dir() {
        return Err(format!("路径不是文件夹：{}", dir.display()));
    }
    let mut iter = fs::read_dir(dir).map_err(|e| format!("无法读取目录 {}：{e}", dir.display()))?;
    Ok(iter.next().is_some())
}

/// Validates target path against current models directory before stopping services or touching disk.
pub fn validate_move(old_dir: Option<&Path>, raw_new: &str) -> Result<MovePlan, String> {
    validate_dir_change(old_dir, raw_new, true)
}

/// Validates a models directory change. When `move_files` is false, non-empty targets are allowed
/// so users can switch directly between existing model libraries without moving files.
pub fn validate_dir_change(
    old_dir: Option<&Path>,
    raw_new: &str,
    move_files: bool,
) -> Result<MovePlan, String> {
    let trimmed = raw_new.trim();
    if trimmed.is_empty() {
        return Err("模型目录路径不能为空".to_string());
    }
    let new_dir = PathBuf::from(trimmed);
    if !new_dir.is_absolute() {
        return Err("请输入完整的绝对路径".to_string());
    }
    if new_dir.exists() && !new_dir.is_dir() {
        return Err(format!("目标路径已存在且不是文件夹：{}", new_dir.display()));
    }

    if let Some(old) = old_dir {
        if paths_equal(old, &new_dir) {
            return Ok(MovePlan {
                old_dir: Some(old.to_path_buf()),
                new_dir,
                unchanged: true,
                has_entries: false,
            });
        }
        if move_files && is_nested_path(old, &new_dir) {
            return Err("目标文件夹不能是当前模型目录的子目录或父目录".to_string());
        }
    }

    let has_entries = if move_files {
        match old_dir {
            Some(old) => dir_has_entries(old)?,
            None => false,
        }
    } else {
        false
    };

    if move_files && has_entries && dir_has_entries(&new_dir)? {
        return Err("目标目录非空，请选择一个空文件夹或新建文件夹来存放移动后的模型".to_string());
    }

    Ok(MovePlan {
        old_dir: old_dir.map(Path::to_path_buf),
        new_dir,
        unchanged: false,
        has_entries,
    })
}

fn scan_directory(root: &Path) -> Result<(Vec<ScannedEntry>, usize, u64), String> {
    let mut entries = Vec::new();
    let mut total_files = 0usize;
    let mut total_bytes = 0u64;
    let mut stack = vec![PathBuf::new()];

    while let Some(rel_dir) = stack.pop() {
        let abs_dir = if rel_dir.as_os_str().is_empty() {
            root.to_path_buf()
        } else {
            root.join(&rel_dir)
        };
        let rd = fs::read_dir(&abs_dir)
            .map_err(|e| format!("扫描目录失败 {}：{e}", abs_dir.display()))?;
        for item in rd {
            let item = item.map_err(|e| format!("读取目录项失败：{e}"))?;
            let rel = if rel_dir.as_os_str().is_empty() {
                PathBuf::from(item.file_name())
            } else {
                rel_dir.join(item.file_name())
            };
            let meta = fs::metadata(item.path())
                .map_err(|e| format!("读取文件属性失败 {}：{e}", item.path().display()))?;
            if meta.is_dir() {
                entries.push(ScannedEntry {
                    rel: rel.clone(),
                    is_dir: true,
                    size: 0,
                });
                stack.push(rel);
            } else {
                total_files += 1;
                total_bytes = total_bytes.saturating_add(meta.len());
                entries.push(ScannedEntry {
                    rel,
                    is_dir: false,
                    size: meta.len(),
                });
            }
        }
    }

    Ok((entries, total_files, total_bytes))
}

fn is_cross_device_error(err: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        // ERROR_NOT_SAME_DEVICE = 17
        err.raw_os_error() == Some(17)
    }
    #[cfg(unix)]
    {
        // EXDEV = 18 on Linux and macOS
        err.raw_os_error() == Some(18)
    }
}

/// Attempts fast same-volume rename of top-level entries.
/// Returns `Ok(Some(moved_top_names))` on success, `Ok(None)` if cross-device (nothing moved),
/// or `Err(...)` after rolling back any already-renamed entries.
fn try_same_volume_rename(
    old_dir: &Path,
    new_dir: &Path,
    total_files: usize,
    total_bytes: u64,
    on_progress: &mut impl FnMut(ModelsMoveProgress),
) -> Result<bool, String> {
    let top_entries: Vec<std::ffi::OsString> = fs::read_dir(old_dir)
        .map_err(|e| format!("读取原模型目录失败：{e}"))?
        .filter_map(|e| e.ok().map(|x| x.file_name()))
        .collect();

    let mut moved: Vec<std::ffi::OsString> = Vec::with_capacity(top_entries.len());
    let total_top = top_entries.len().max(1);

    for (idx, name) in top_entries.iter().enumerate() {
        let src = old_dir.join(name);
        let dst = new_dir.join(name);
        match fs::rename(&src, &dst) {
            Ok(()) => {
                moved.push(name.clone());
                let pct = 10.0 + ((idx + 1) as f64 / total_top as f64) * 85.0;
                on_progress(ModelsMoveProgress {
                    stage: "moving".to_string(),
                    message: format!("正在同盘移动 {}", name.to_string_lossy()),
                    current_file: Some(name.to_string_lossy().to_string()),
                    files_done: if idx + 1 == total_top { total_files } else { idx + 1 },
                    total_files,
                    bytes_done: if idx + 1 == total_top { total_bytes } else { 0 },
                    total_bytes,
                    percent: pct.min(95.0),
                    speed_mb_s: None,
                    eta_sec: Some(0),
                });
            }
            Err(err) if moved.is_empty() && is_cross_device_error(&err) => {
                return Ok(false);
            }
            Err(err) => {
                for prev in moved.iter().rev() {
                    let _ = fs::rename(new_dir.join(prev), old_dir.join(prev));
                }
                return Err(format!("移动 {} 失败：{err}", name.to_string_lossy()));
            }
        }
    }

    Ok(true)
}

fn cleanup_partial_target(new_dir: &Path, created_new_dir: bool) {
    if created_new_dir {
        let _ = fs::remove_dir_all(new_dir);
    } else if let Ok(rd) = fs::read_dir(new_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let _ = fs::remove_dir_all(p);
            } else {
                let _ = fs::remove_file(p);
            }
        }
    }
}

/// Removes contents of `old_dir` (and `old_dir` itself if empty) after config has been switched.
pub fn cleanup_old_models_dir(old_dir: &Path) -> Result<(), String> {
    if !old_dir.exists() {
        return Ok(());
    }
    let mut failed = Vec::new();
    if let Ok(rd) = fs::read_dir(old_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            let res = if p.is_dir() {
                fs::remove_dir_all(&p)
            } else {
                fs::remove_file(&p)
            };
            if let Err(e) = res {
                failed.push(format!("{}: {e}", p.display()));
            }
        }
    }
    // Best-effort remove the now-empty old directory itself.
    let _ = fs::remove_dir(old_dir);
    if failed.is_empty() {
        Ok(())
    } else {
        Err(failed.join("；"))
    }
}

/// Moves models from `plan.old_dir` to `plan.new_dir`, emitting progress updates.
/// For cross-volume moves, copies and verifies all files first without deleting `old_dir`;
/// the caller must save config atomically before calling `cleanup_old_models_dir`.
pub fn execute_move(
    plan: &MovePlan,
    mut on_progress: impl FnMut(ModelsMoveProgress),
) -> Result<MoveOutcome, String> {
    if plan.unchanged {
        return Ok(MoveOutcome {
            moved_files: 0,
            moved_bytes: 0,
            unchanged: true,
            cleanup_old_dir: None,
        });
    }

    let created_new_dir = !plan.new_dir.exists();
    fs::create_dir_all(&plan.new_dir)
        .map_err(|e| format!("无法创建目标模型目录 {}：{e}", plan.new_dir.display()))?;

    let Some(old_dir) = plan.old_dir.as_deref() else {
        return Ok(MoveOutcome {
            moved_files: 0,
            moved_bytes: 0,
            unchanged: false,
            cleanup_old_dir: None,
        });
    };

    if !plan.has_entries {
        return Ok(MoveOutcome {
            moved_files: 0,
            moved_bytes: 0,
            unchanged: false,
            cleanup_old_dir: None,
        });
    }

    on_progress(ModelsMoveProgress {
        stage: "scanning".to_string(),
        message: "正在扫描现有模型文件...".to_string(),
        current_file: None,
        files_done: 0,
        total_files: 0,
        bytes_done: 0,
        total_bytes: 0,
        percent: 5.0,
        speed_mb_s: None,
        eta_sec: None,
    });

    let (entries, total_files, total_bytes) = scan_directory(old_dir)?;
    if total_files == 0 && entries.is_empty() {
        return Ok(MoveOutcome {
            moved_files: 0,
            moved_bytes: 0,
            unchanged: false,
            cleanup_old_dir: None,
        });
    }

    // Fast path: same-volume rename.
    if try_same_volume_rename(old_dir, &plan.new_dir, total_files, total_bytes, &mut on_progress)? {
        // Best-effort remove empty old_dir shell after entries are moved.
        let _ = fs::remove_dir(old_dir);
        return Ok(MoveOutcome {
            moved_files: total_files,
            moved_bytes: total_bytes,
            unchanged: false,
            cleanup_old_dir: None,
        });
    }

    // Cross-volume path: verify free disk space before copying.
    let needed = total_bytes.saturating_add(DISK_SAFETY_MARGIN_BYTES);
    if let Ok(avail) = platform::system::available_disk_bytes(&plan.new_dir) {
        if avail < needed {
            cleanup_partial_target(&plan.new_dir, created_new_dir);
            let need_gib = (needed as f64) / (1024.0 * 1024.0 * 1024.0);
            let avail_gib = (avail as f64) / (1024.0 * 1024.0 * 1024.0);
            return Err(format!(
                "目标磁盘剩余空间不足（需要至少 {need_gib:.1} GB，当前仅剩 {avail_gib:.1} GB）"
            ));
        }
    }

    let copy_result = (|| -> Result<(), String> {
        for entry in entries.iter().filter(|e| e.is_dir) {
            let dst_dir = plan.new_dir.join(&entry.rel);
            fs::create_dir_all(&dst_dir)
                .map_err(|e| format!("创建子目录失败 {}：{e}", dst_dir.display()))?;
        }

        let mut buf = vec![0u8; COPY_BUF_BYTES];
        let started = Instant::now();
        let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;
        let mut bytes_done: u64 = 0;
        let mut files_done: usize = 0;

        for entry in entries.iter().filter(|e| !e.is_dir) {
            let rel_display = entry.rel.to_string_lossy().replace('\\', "/");
            let src_path = old_dir.join(&entry.rel);
            let dst_path = plan.new_dir.join(&entry.rel);
            if let Some(parent) = dst_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("创建目标子目录失败 {}：{e}", parent.display()))?;
            }

            let mut reader = fs::File::open(&src_path)
                .map_err(|e| format!("打开源文件失败 {}：{e}", src_path.display()))?;
            let mut writer = fs::File::create(&dst_path)
                .map_err(|e| format!("创建目标文件失败 {}：{e}", dst_path.display()))?;

            let mut file_copied: u64 = 0;
            loop {
                let n = reader
                    .read(&mut buf)
                    .map_err(|e| format!("读取文件失败 {}：{e}", src_path.display()))?;
                if n == 0 {
                    break;
                }
                writer
                    .write_all(&buf[..n])
                    .map_err(|e| format!("写入文件失败 {}：{e}", dst_path.display()))?;
                file_copied = file_copied.saturating_add(n as u64);
                bytes_done = bytes_done.saturating_add(n as u64);

                if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
                    let elapsed = started.elapsed().as_secs_f64().max(0.05);
                    let speed_bps = (bytes_done as f64) / elapsed;
                    let speed_mb_s = speed_bps / (1024.0 * 1024.0);
                    let eta_sec = if speed_bps > 1.0 && total_bytes > bytes_done {
                        Some(((total_bytes - bytes_done) as f64 / speed_bps).ceil() as u64)
                    } else {
                        Some(0)
                    };
                    let ratio = if total_bytes > 0 {
                        (bytes_done as f64 / total_bytes as f64).clamp(0.0, 1.0)
                    } else {
                        (files_done as f64 / total_files.max(1) as f64).clamp(0.0, 1.0)
                    };
                    on_progress(ModelsMoveProgress {
                        stage: "moving".to_string(),
                        message: format!(
                            "正在移动 {} ({}/{})",
                            rel_display,
                            files_done + 1,
                            total_files
                        ),
                        current_file: Some(rel_display.clone()),
                        files_done,
                        total_files,
                        bytes_done,
                        total_bytes,
                        percent: 8.0 + ratio * 84.0,
                        speed_mb_s: Some(speed_mb_s),
                        eta_sec,
                    });
                    last_emit = Instant::now();
                }
            }

            writer
                .sync_all()
                .map_err(|e| format!("刷新文件到磁盘失败 {}：{e}", dst_path.display()))?;
            if file_copied != entry.size {
                return Err(format!(
                    "文件大小校验不一致：{}（预期 {} 字节，实际 {} 字节）",
                    rel_display, entry.size, file_copied
                ));
            }

            files_done += 1;
            let elapsed = started.elapsed().as_secs_f64().max(0.05);
            let speed_bps = (bytes_done as f64) / elapsed;
            let ratio = if total_bytes > 0 {
                (bytes_done as f64 / total_bytes as f64).clamp(0.0, 1.0)
            } else {
                (files_done as f64 / total_files.max(1) as f64).clamp(0.0, 1.0)
            };
            on_progress(ModelsMoveProgress {
                stage: "moving".to_string(),
                message: format!("已移动 {} ({}/{})", rel_display, files_done, total_files),
                current_file: Some(rel_display),
                files_done,
                total_files,
                bytes_done,
                total_bytes,
                percent: 8.0 + ratio * 84.0,
                speed_mb_s: Some(speed_bps / (1024.0 * 1024.0)),
                eta_sec: if speed_bps > 1.0 && total_bytes > bytes_done {
                    Some(((total_bytes - bytes_done) as f64 / speed_bps).ceil() as u64)
                } else {
                    Some(0)
                },
            });
            last_emit = Instant::now();
        }
        Ok(())
    })();

    if let Err(err) = copy_result {
        cleanup_partial_target(&plan.new_dir, created_new_dir);
        return Err(err);
    }

    Ok(MoveOutcome {
        moved_files: total_files,
        moved_bytes: total_bytes,
        unchanged: false,
        cleanup_old_dir: Some(old_dir.to_path_buf()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ace-music-mover-{}-{}-{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_nested_and_non_empty_targets() {
        let root = temp_test_dir("validate");
        let old = root.join("models");
        let sub = old.join("sub");
        let non_empty = root.join("other");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("weights.bin"), b"abc").unwrap();
        fs::create_dir_all(&non_empty).unwrap();
        fs::write(non_empty.join("existing.txt"), b"keep").unwrap();

        assert!(validate_move(Some(&old), &sub.to_string_lossy()).is_err());
        assert!(validate_move(Some(&old), &sub.join("deep").to_string_lossy()).is_err());
        assert!(validate_move(Some(&old), &old.join("x").join("..").join("sub").to_string_lossy()).is_err());
        assert!(validate_move(Some(&old), &root.to_string_lossy()).is_err());
        assert!(validate_move(Some(&old), &non_empty.to_string_lossy()).is_err());

        let same = validate_move(Some(&old), &old.to_string_lossy()).unwrap();
        assert!(same.unchanged);

        // Switching without moving allows pointing directly at an existing non-empty library.
        let switched = validate_dir_change(Some(&old), &non_empty.to_string_lossy(), false).unwrap();
        assert!(!switched.unchanged);
        assert!(!switched.has_entries);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn moves_nested_model_files_and_emits_progress() {
        let root = temp_test_dir("move");
        let old = root.join("old_models");
        let new = root.join("new_models");
        fs::create_dir_all(old.join("dit")).unwrap();
        fs::create_dir_all(old.join("decoder")).unwrap();
        fs::write(old.join("dit").join("weights.safetensors"), vec![7u8; 4096]).unwrap();
        fs::write(old.join("decoder").join("weights.safetensors"), vec![9u8; 2048]).unwrap();
        fs::write(old.join("config.json"), b"{}").unwrap();

        let plan = validate_move(Some(&old), &new.to_string_lossy()).unwrap();
        assert!(!plan.unchanged);
        assert!(plan.has_entries);

        let mut events = Vec::new();
        let outcome = execute_move(&plan, |p| events.push(p)).unwrap();
        assert_eq!(outcome.moved_files, 3);
        assert_eq!(outcome.moved_bytes, 4096 + 2048 + 2);
        assert!(new.join("dit").join("weights.safetensors").is_file());
        assert!(new.join("decoder").join("weights.safetensors").is_file());
        assert!(new.join("config.json").is_file());
        assert!(!events.is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
