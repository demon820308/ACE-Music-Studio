use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::{upstream::engine_binary_name, TargetOs};

static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

/// Pure path derivation for platform config directory (testable on a single OS).
pub fn default_config_dir_for(
    os: TargetOs,
    home: Option<&Path>,
    local_app_data: Option<&Path>,
    xdg_config_home: Option<&Path>,
) -> PathBuf {
    match os {
        TargetOs::Windows => {
            if let Some(base) = local_app_data {
                return base.join("ACEMusicStudio");
            }
            home.unwrap_or_else(|| Path::new("."))
                .join("AppData")
                .join("Local")
                .join("ACEMusicStudio")
        }
        TargetOs::Macos => home
            .unwrap_or_else(|| Path::new("."))
            .join("Library")
            .join("Application Support")
            .join("ACEMusicStudio"),
        TargetOs::Linux => {
            if let Some(xdg) = xdg_config_home {
                return xdg.join("ace-music-studio");
            }
            home.unwrap_or_else(|| Path::new("."))
                .join(".config")
                .join("ace-music-studio")
        }
    }
}

pub fn runtime_config_dir() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let xdg_config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from);
    default_config_dir_for(
        super::current_os(),
        home.as_deref(),
        local_app_data.as_deref(),
        xdg_config.as_deref(),
    )
}

pub fn engine_path_in(data_dir: &Path, os: TargetOs) -> PathBuf {
    data_dir.join("bin").join(engine_binary_name(os))
}

pub fn venv_python_relpath(os: TargetOs) -> &'static [&'static str] {
    match os {
        TargetOs::Windows => &["venv", "Scripts", "python.exe"],
        TargetOs::Macos | TargetOs::Linux => &["venv", "bin", "python"],
    }
}

/// Finds an isolated venv Python under `<data_dir>/runtime/<hash>/venv/...`, falling back to system python.
pub fn find_studio_python(data_dir: &Path, os: TargetOs) -> Option<PathBuf> {
    let runtime_dir = data_dir.join("runtime");
    let rel = venv_python_relpath(os);
    if let Ok(entries) = std::fs::read_dir(&runtime_dir) {
        let mut candidates: Vec<PathBuf> = entries
            .flatten()
            .map(|e| {
                let mut p = e.path();
                for seg in rel {
                    p.push(seg);
                }
                p
            })
            .filter(|p| p.is_file())
            .collect();
        candidates.sort();
        if let Some(found) = candidates.into_iter().next() {
            return Some(found);
        }
    }
    None
}

/// Locates `ui/server.py` relative to data_dir, bundled resource_dir, cwd, or executable ancestors.
pub fn find_ui_server_script(data_dir: &Path) -> Option<PathBuf> {
    find_ui_server_script_with_resource(data_dir, RESOURCE_DIR.get().map(PathBuf::as_path))
}

pub fn find_ui_server_script_with_resource(
    data_dir: &Path,
    resource_dir: Option<&Path>,
) -> Option<PathBuf> {
    let mut roots = vec![data_dir.to_path_buf()];
    if let Some(res) = resource_dir {
        roots.push(res.to_path_buf());
        roots.push(res.join("_up_"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            roots.push(parent.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            roots.push(ancestor.to_path_buf());
        }
    }
    for root in roots {
        let candidate = root.join("ui").join("server.py");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn portable_temp_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("tmp")
}

/// Detects portable installation mode strictly inside the platform boundary.
pub fn is_portable_mode(exe_path: Option<&Path>) -> bool {
    if std::env::var_os("ACEMUSIC_PORTABLE").is_some_and(|v| v == "1") {
        return true;
    }
    let Some(dir) = exe_path.and_then(Path::parent) else {
        return false;
    };
    if dir.join(".portable").is_file() {
        return true;
    }
    #[cfg(windows)]
    {
        return !dir.join("uninstall.exe").is_file();
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Detects an existing legacy ACE-Music workspace (with `models/` or `bin/acemusic` or `config.env`).
pub fn detect_existing_workspace(os: TargetOs) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            candidates.push(ancestor.to_path_buf());
        }
    }
    for dir in candidates {
        let has_engine = engine_path_in(&dir, os).is_file();
        let has_models = dir.join("models").is_dir();
        let has_ui = dir.join("ui").join("server.py").is_file();
        if has_ui && (has_engine || has_models || dir.join("config.env").is_file()) {
            return Some(dir);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_config_dirs_for_all_three_platforms() {
        let home = Path::new("/home/alice");
        let win = default_config_dir_for(
            TargetOs::Windows,
            Some(home),
            Some(Path::new("C:/Users/Alice/AppData/Local")),
            None,
        );
        assert!(win.ends_with("ACEMusicStudio"));

        let mac = default_config_dir_for(TargetOs::Macos, Some(home), None, None);
        assert!(mac.ends_with(Path::new("Library/Application Support/ACEMusicStudio")));

        let linux = default_config_dir_for(
            TargetOs::Linux,
            Some(home),
            None,
            Some(Path::new("/xdg/cfg")),
        );
        assert_eq!(linux, Path::new("/xdg/cfg/ace-music-studio"));
    }

    #[test]
    fn derives_portable_temp_dir_and_marker_mode() {
        let dir = std::env::temp_dir().join(format!("ace-music-portable-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("ACE-Music-Studio.exe");
        std::fs::write(&exe, b"bin").unwrap();
        assert_eq!(portable_temp_dir(&dir), dir.join("tmp"));
        std::fs::write(dir.join(".portable"), b"1").unwrap();
        assert!(is_portable_mode(Some(&exe)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_platform_engine_and_venv_paths() {
        let root = Path::new("/data");
        assert!(engine_path_in(root, TargetOs::Windows).ends_with("acemusic.exe"));
        assert!(engine_path_in(root, TargetOs::Macos).ends_with("acemusic"));
        assert_eq!(venv_python_relpath(TargetOs::Windows), &["venv", "Scripts", "python.exe"]);
        assert_eq!(venv_python_relpath(TargetOs::Linux), &["venv", "bin", "python"]);
    }

    #[test]
    fn finds_ui_server_in_bundled_resource_dir() {
        let base = std::env::temp_dir().join(format!(
            "ace-music-res-test-{}",
            std::process::id()
        ));
        let data_dir = base.join("data");
        let res_dir = base.join("resources");
        let server_py = res_dir.join("ui").join("server.py");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(server_py.parent().unwrap()).unwrap();
        std::fs::write(&server_py, "# test").unwrap();

        let found = find_ui_server_script_with_resource(&data_dir, Some(&res_dir));
        assert_eq!(found.as_deref(), Some(server_py.as_path()));

        let _ = std::fs::remove_dir_all(&base);
    }
}
