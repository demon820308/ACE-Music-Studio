//! Storage governance breakdown (`models`, `audiocpp`, `rvc`, `loras`, `uv-cache`),
//! fresh `.part` detection, and migration preflight / active-download mutex.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::config::StudioConfig;
use crate::models_mover::{self, MovePlan};
use crate::platform;

/// Any `.part` file modified within this window is treated as an active download write.
pub const PART_FRESH: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FolderUsage {
    pub name: &'static str,
    pub path: String,
    pub bytes: u64,
    pub exists: bool,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageBreakdown {
    pub models_dir: Option<String>,
    pub data_dir: Option<String>,
    pub total_used_bytes: u64,
    pub available_bytes: Option<u64>,
    pub portable_mode: bool,
    pub temp_dir: Option<String>,
    pub folders: Vec<FolderUsage>,
    pub active_downloads: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ActiveDownloadFlags {
    pub audiocpp_active: bool,
    pub hub_active: bool,
    pub installer_active: bool,
}

#[derive(Debug, Clone)]
pub struct MovePreflight {
    pub plan: MovePlan,
    pub same_volume: bool,
    pub copy_bytes: u64,
    pub available_bytes: Option<u64>,
}

fn dir_size_excluding(root: &Path, exclude_names: &[&str]) -> u64 {
    let Ok(entries) = fs::read_dir(root) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| {
            let name = entry.file_name();
            let name_s = name.to_string_lossy();
            if exclude_names.iter().any(|ex| name_s.eq_ignore_ascii_case(ex)) {
                return 0;
            }
            let p = entry.path();
            if p.is_dir() {
                platform::system::dir_size_bytes(&p)
            } else {
                fs::metadata(&p).map(|m| m.len()).unwrap_or(0)
            }
        })
        .sum()
}

/// Computes non-overlapping disk usage across `models`, `audiocpp`, `rvc`, `loras`, and `uv-cache`.
pub fn inspect_storage_breakdown(
    cfg: &StudioConfig,
    active_downloads: Vec<String>,
) -> StorageBreakdown {
    let data_dir = cfg.data_dir.as_deref();
    let models_dir = cfg.resolved_models_dir();
    let exe = std::env::current_exe().ok();
    let portable_mode = platform::paths::is_portable_mode(exe.as_deref());
    let temp_dir = data_dir.map(|d| platform::paths::portable_temp_dir(d).display().to_string());

    let mut folders = Vec::with_capacity(5);

    // 1. models (excluding audio.cpp, loras, and rvc so categories never double-count)
    let models_bytes = models_dir
        .as_deref()
        .map(|md| dir_size_excluding(md, &["audio.cpp", "loras", "rvc"]))
        .unwrap_or(0);
    folders.push(FolderUsage {
        name: "models",
        path: models_dir.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
        bytes: models_bytes,
        exists: models_dir.as_ref().is_some_and(|p| p.is_dir()),
        note: Some("基础生成模型与扩展（不含 audio.cpp / loras / rvc）".to_string()),
    });

    // 2. audiocpp (bin/audiocpp + models/audio.cpp)
    let ac_bin = data_dir.map(|d| d.join("bin").join("audiocpp"));
    let ac_models = models_dir.as_ref().map(|m| m.join("audio.cpp"));
    let ac_bytes = ac_bin.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0)
        .saturating_add(ac_models.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0));
    folders.push(FolderUsage {
        name: "audiocpp",
        path: ac_models
            .as_ref()
            .or(ac_bin.as_ref())
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        bytes: ac_bytes,
        exists: ac_bin.as_ref().is_some_and(|p| p.is_dir())
            || ac_models.as_ref().is_some_and(|p| p.is_dir()),
        note: Some("audio.cpp 推理运行时与音频工具 GGUF 模型".to_string()),
    });

    // 3. rvc (data/rvc + tools/rvc + models/rvc if present)
    let rvc_data = data_dir.map(|d| d.join("data").join("rvc"));
    let rvc_tools = data_dir.map(|d| d.join("tools").join("rvc"));
    let rvc_models = models_dir.as_ref().map(|m| m.join("rvc"));
    let rvc_bytes = rvc_data.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0)
        .saturating_add(rvc_tools.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0))
        .saturating_add(rvc_models.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0));
    folders.push(FolderUsage {
        name: "rvc",
        path: rvc_data
            .as_ref()
            .or(rvc_tools.as_ref())
            .map(|p| p.display().to_string())
            .unwrap_or_default(),
        bytes: rvc_bytes,
        exists: rvc_data.as_ref().is_some_and(|p| p.is_dir())
            || rvc_tools.as_ref().is_some_and(|p| p.is_dir())
            || rvc_models.as_ref().is_some_and(|p| p.is_dir()),
        note: Some("RVC 本地变声模型与工具目录".to_string()),
    });

    // 4. loras (models/loras + distinct legacy <data_dir>/loras)
    let loras_main = models_dir.as_ref().map(|m| m.join("loras"));
    let loras_legacy = data_dir.map(|d| d.join("loras"));
    let mut loras_bytes = loras_main.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0);
    if let (Some(main), Some(leg)) = (loras_main.as_deref(), loras_legacy.as_deref()) {
        if leg.is_dir() && !models_mover::paths_equal(main, leg) {
            loras_bytes = loras_bytes.saturating_add(platform::system::dir_size_bytes(leg));
        }
    }
    folders.push(FolderUsage {
        name: "loras",
        path: loras_main.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
        bytes: loras_bytes,
        exists: loras_main.as_ref().is_some_and(|p| p.is_dir())
            || loras_legacy.as_ref().is_some_and(|p| p.is_dir()),
        note: Some("LoRA / LoKR 风格微调适配器与 adapter.json".to_string()),
    });

    // 5. uv-cache
    let uv_cache = data_dir.map(|d| d.join("uv-cache"));
    let uv_bytes = uv_cache.as_deref().map(platform::system::dir_size_bytes).unwrap_or(0);
    folders.push(FolderUsage {
        name: "uv-cache",
        path: uv_cache.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
        bytes: uv_bytes,
        exists: uv_cache.as_ref().is_some_and(|p| p.is_dir()),
        note: Some("Python uv 依赖缓存（可在设置中安全清理）".to_string()),
    });

    let total_used_bytes = folders.iter().map(|f| f.bytes).sum();
    let available_bytes = models_dir
        .as_deref()
        .or(data_dir)
        .and_then(|p| platform::system::available_disk_bytes(p).ok());

    StorageBreakdown {
        models_dir: models_dir.map(|p| p.display().to_string()),
        data_dir: data_dir.map(|p| p.display().to_string()),
        total_used_bytes,
        available_bytes,
        portable_mode,
        temp_dir,
        folders,
        active_downloads,
    }
}

/// Scans `roots` up to depth 5 for any `.part` file modified within `max_age`.
pub fn find_fresh_part_file(roots: &[PathBuf], max_age: Duration) -> Option<PathBuf> {
    fn walk(dir: &Path, depth: usize, max_age: Duration) -> Option<PathBuf> {
        let entries = fs::read_dir(dir).ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if depth > 0 {
                    if let Some(hit) = walk(&path, depth - 1, max_age) {
                        return Some(hit);
                    }
                }
                continue;
            }
            let is_part = path
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("part"));
            if !is_part {
                continue;
            }
            let is_fresh = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age < max_age);
            if is_fresh {
                return Some(path);
            }
        }
        None
    }

    for root in roots {
        if root.is_dir() {
            if let Some(hit) = walk(root, 5, max_age) {
                return Some(hit);
            }
        }
    }
    None
}

/// Collects human-readable descriptions of active downloads blocking migration.
pub fn collect_active_downloads(cfg: &StudioConfig, flags: ActiveDownloadFlags) -> Vec<String> {
    let mut reasons = Vec::new();
    if flags.audiocpp_active {
        reasons.push("audio.cpp 模型下载进行中".to_string());
    }
    if flags.hub_active {
        reasons.push("模型中心下载队列进行中".to_string());
    }
    if flags.installer_active {
        reasons.push("引擎/基础模型安装进行中".to_string());
    }
    let mut roots = Vec::new();
    if let Some(md) = cfg.resolved_models_dir() {
        roots.push(md);
    }
    if let Some(dd) = &cfg.data_dir {
        roots.push(dd.join("tmp"));
    }
    if let Some(part) = find_fresh_part_file(&roots, PART_FRESH) {
        let fname = part
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown.part");
        reasons.push(format!("检测到活跃写入中的临时文件：{fname}"));
    }
    reasons
}

/// Runs full preflight checks before stopping services or moving the models directory.
pub fn preflight_move(
    old_dir: Option<&Path>,
    raw_new: &str,
    move_files: bool,
    cfg: &StudioConfig,
    flags: ActiveDownloadFlags,
) -> Result<MovePreflight, String> {
    let active = collect_active_downloads(cfg, flags);
    if !active.is_empty() {
        return Err(format!(
            "当前有活跃下载，禁止迁移模型目录：{}",
            active.join("；")
        ));
    }

    let plan = models_mover::validate_dir_change(old_dir, raw_new, move_files)?;
    if plan.unchanged || !move_files || !plan.has_entries {
        let same_volume = old_dir.is_some_and(|old| models_mover::is_same_volume(old, &plan.new_dir));
        let available_bytes = platform::system::available_disk_bytes(&plan.new_dir).ok();
        return Ok(MovePreflight {
            plan,
            same_volume,
            copy_bytes: 0,
            available_bytes,
        });
    }

    // Write probe on target directory (clean up immediately if we created it).
    let created_target = !plan.new_dir.exists();
    fs::create_dir_all(&plan.new_dir)
        .map_err(|e| format!("无法创建目标模型目录 {}：{e}", plan.new_dir.display()))?;
    let probe = plan.new_dir.join(".acemusic-write-probe");
    if let Err(e) = fs::write(&probe, b"ok") {
        if created_target {
            let _ = fs::remove_dir_all(&plan.new_dir);
        }
        return Err(format!("目标模型目录不可写：{e}"));
    }
    let _ = fs::remove_file(&probe);

    let same_volume = old_dir.is_some_and(|old| models_mover::is_same_volume(old, &plan.new_dir));
    let copy_bytes = if same_volume {
        0
    } else {
        old_dir.map(platform::system::dir_size_bytes).unwrap_or(0)
    };
    let available_bytes = platform::system::available_disk_bytes(&plan.new_dir).ok();

    if !same_volume {
        let needed = copy_bytes.saturating_add(models_mover::DISK_SAFETY_MARGIN_BYTES);
        if let Some(avail) = available_bytes {
            if avail < needed {
                if created_target {
                    let _ = fs::remove_dir_all(&plan.new_dir);
                }
                let need_gib = needed as f64 / (1024.0 * 1024.0 * 1024.0);
                let avail_gib = avail as f64 / (1024.0 * 1024.0 * 1024.0);
                return Err(format!(
                    "目标磁盘剩余空间不足（预检需要至少 {need_gib:.1} GB，当前仅剩 {avail_gib:.1} GB）"
                ));
            }
        }
    }

    Ok(MovePreflight {
        plan,
        same_volume,
        copy_bytes,
        available_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "ace-music-storage-{}-{}-{}",
            tag,
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn breakdown_counts_five_categories_without_overlap() {
        let root = temp_dir("breakdown");
        let models = root.join("models");
        fs::create_dir_all(models.join("dit")).unwrap();
        fs::create_dir_all(models.join("audio.cpp")).unwrap();
        fs::create_dir_all(models.join("loras")).unwrap();
        fs::create_dir_all(root.join("bin").join("audiocpp")).unwrap();
        fs::create_dir_all(root.join("data").join("rvc")).unwrap();
        fs::create_dir_all(root.join("uv-cache")).unwrap();

        fs::write(models.join("dit").join("a.bin"), vec![1u8; 100]).unwrap();
        fs::write(models.join("audio.cpp").join("b.gguf"), vec![2u8; 200]).unwrap();
        fs::write(root.join("bin").join("audiocpp").join("srv.exe"), vec![3u8; 50]).unwrap();
        fs::write(root.join("data").join("rvc").join("v.pth"), vec![4u8; 70]).unwrap();
        fs::write(models.join("loras").join("l.safetensors"), vec![5u8; 30]).unwrap();
        fs::write(root.join("uv-cache").join("c.whl"), vec![6u8; 40]).unwrap();

        let cfg = StudioConfig {
            data_dir: Some(root.clone()),
            ..Default::default()
        };
        let bd = inspect_storage_breakdown(&cfg, Vec::new());
        let get = |name: &str| bd.folders.iter().find(|f| f.name == name).unwrap().bytes;
        assert_eq!(get("models"), 100);
        assert_eq!(get("audiocpp"), 250);
        assert_eq!(get("rvc"), 70);
        assert_eq!(get("loras"), 30);
        assert_eq!(get("uv-cache"), 40);
        assert_eq!(bd.total_used_bytes, 490);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn fresh_part_blocks_preflight_move_while_active_flags_also_block() {
        let root = temp_dir("mutex");
        let models = root.join("models");
        let target = root.join("new_models");
        fs::create_dir_all(&models).unwrap();
        fs::write(models.join("w.bin"), b"data").unwrap();
        let cfg = StudioConfig {
            data_dir: Some(root.clone()),
            ..Default::default()
        };

        // Active flag blocks migration.
        let err = preflight_move(
            Some(&models),
            &target.to_string_lossy(),
            true,
            &cfg,
            ActiveDownloadFlags { hub_active: true, ..Default::default() },
        );
        assert!(err.is_err());

        // Fresh .part blocks migration.
        let part = models.join("download.bin.part");
        fs::write(&part, b"partial").unwrap();
        let err2 = preflight_move(
            Some(&models),
            &target.to_string_lossy(),
            true,
            &cfg,
            ActiveDownloadFlags::default(),
        );
        assert!(err2.unwrap_err().contains("download.bin.part"));

        // Zero max_age simulates stale .part (allowed).
        assert!(find_fresh_part_file(&[models.clone()], Duration::from_secs(0)).is_none());

        fs::remove_file(&part).unwrap();
        let ok = preflight_move(
            Some(&models),
            &target.to_string_lossy(),
            true,
            &cfg,
            ActiveDownloadFlags::default(),
        );
        assert!(ok.is_ok());

        let _ = fs::remove_dir_all(&root);
    }
}
