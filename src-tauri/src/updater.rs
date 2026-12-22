use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Emitter};

use crate::config::StudioConfig;
use crate::installer::{self, InstallerProgress};
use crate::platform::{self, upstream, TargetArch, TargetOs};

pub const APP_REPO: &str = "demon820308/ACE-Music-Studio";
pub const APP_CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallKind {
    WindowsNsis,
    WindowsPortable,
    MacosDmg,
    Unsupported,
}

impl InstallKind {
    pub fn as_str(self) -> &'static str {
        match self {
            InstallKind::WindowsNsis => "windows_nsis",
            InstallKind::WindowsPortable => "windows_portable",
            InstallKind::MacosDmg => "macos_dmg",
            InstallKind::Unsupported => "unsupported",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: String,
    pub release_notes: Option<String>,
    pub install_kind: &'static str,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub sha256_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

pub fn releases_page_url() -> String {
    format!("https://github.com/{APP_REPO}/releases/latest")
}

/// Detects whether the current executable is an NSIS install, a Windows portable zip, or macOS DMG app.
pub fn detect_install_kind(os: TargetOs, arch: TargetArch, exe_path: Option<&Path>) -> InstallKind {
    match (os, arch) {
        (TargetOs::Windows, TargetArch::X86_64) => {
            // NSIS places uninstall.exe alongside the main executable.
            let is_nsis = exe_path
                .and_then(Path::parent)
                .is_some_and(|dir| dir.join("uninstall.exe").is_file());
            if is_nsis {
                InstallKind::WindowsNsis
            } else {
                InstallKind::WindowsPortable
            }
        }
        (TargetOs::Macos, TargetArch::Aarch64) => InstallKind::MacosDmg,
        _ => InstallKind::Unsupported,
    }
}

pub fn current_install_kind() -> InstallKind {
    let exe = std::env::current_exe().ok();
    detect_install_kind(platform::current_os(), platform::current_arch(), exe.as_deref())
}

fn match_release_asset<'a>(
    assets: &'a [GithubAsset],
    kind: InstallKind,
) -> Option<&'a GithubAsset> {
    let suffix = match kind {
        InstallKind::WindowsNsis => "_windows-x64-setup.exe",
        InstallKind::WindowsPortable => "_windows-x64-portable.zip",
        InstallKind::MacosDmg => "_macos-arm64.dmg",
        InstallKind::Unsupported => return None,
    };
    assets.iter().find(|a| a.name.ends_with(suffix))
}

/// Parses a `SHA256SUMS.txt` file (sha256sum format: `<hex>  <name>` or `<hex> *<name>`) for a single asset.
pub fn parse_sha256sums_for_asset(manifest: &str, asset_name: &str) -> Result<String, String> {
    for line in manifest.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let hash_raw = parts.next().unwrap_or("");
        let name_raw = parts
            .next()
            .unwrap_or("")
            .trim()
            .trim_start_matches('*');
        let base_name = name_raw.rsplit(['/', '\\']).next().unwrap_or(name_raw);
        if base_name == asset_name {
            return upstream::parse_sha256_manifest(hash_raw);
        }
    }
    Err(format!("SHA256SUMS.txt 中未找到 {asset_name} 的校验值"))
}

fn parse_tag_from_release_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let idx = url.find(marker)?;
    let rest = &url[idx + marker.len()..];
    let tag = rest.split(['?', '#', '/']).next()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

fn parse_assets_from_expanded_html(html: &str, tag: &str) -> Vec<GithubAsset> {
    let prefix = format!("/{APP_REPO}/releases/download/{tag}/");
    let mut assets = Vec::new();
    let mut rest = html;
    while let Some(pos) = rest.find(&prefix) {
        let after_prefix = &rest[pos + prefix.len()..];
        let end = after_prefix
            .find(['"', '\'', '?', '#', ' '])
            .unwrap_or(after_prefix.len());
        let name = after_prefix[..end].trim();
        if !name.is_empty() && !assets.iter().any(|a: &GithubAsset| a.name == name) {
            assets.push(GithubAsset {
                name: name.to_string(),
                browser_download_url: format!(
                    "https://github.com/{APP_REPO}/releases/download/{tag}/{name}"
                ),
            });
        }
        rest = &after_prefix[end..];
    }
    assets
}

fn fetch_latest_release_via_html(client: &reqwest::blocking::Client) -> Result<GithubRelease, String> {
    let latest_url = releases_page_url();
    let resp = client
        .get(&latest_url)
        .send()
        .map_err(|e| format!("无法连接 GitHub 发布页：{e}"))?;
    let final_url = resp.url().as_str().to_string();
    let status = resp.status();
    if status.as_u16() == 404 || final_url.ends_with("/releases") {
        return Err("NO_RELEASE".to_string());
    }
    if !status.is_success() {
        return Err(format!("GitHub 发布页返回异常状态：{status}"));
    }
    let tag = parse_tag_from_release_url(&final_url)
        .ok_or_else(|| "无法从 GitHub 发布页解析最新版本号".to_string())?;
    let expanded_url = format!("https://github.com/{APP_REPO}/releases/expanded_assets/{tag}");
    let assets_html = client
        .get(&expanded_url)
        .send()
        .ok()
        .filter(|r| r.status().is_success())
        .and_then(|r| r.text().ok())
        .unwrap_or_default();
    let assets = parse_assets_from_expanded_html(&assets_html, &tag);
    Ok(GithubRelease {
        tag_name: tag.clone(),
        html_url: format!("https://github.com/{APP_REPO}/releases/tag/{tag}"),
        body: None,
        assets,
    })
}

fn no_release_info() -> AppUpdateInfo {
    AppUpdateInfo {
        current_version: APP_CURRENT_VERSION.to_string(),
        latest_version: None,
        update_available: false,
        release_url: releases_page_url(),
        release_notes: None,
        install_kind: current_install_kind().as_str(),
        asset_name: None,
        asset_url: None,
        sha256_url: None,
        message: format!("当前已是最新版本（v{APP_CURRENT_VERSION}）。"),
    }
}

pub fn check_app_update(cfg: &StudioConfig) -> Result<AppUpdateInfo, String> {
    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 12)?;
    let url = format!("https://api.github.com/repos/{APP_REPO}/releases/latest");
    let release = match client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
    {
        Ok(resp) if resp.status().as_u16() == 404 => return Ok(no_release_info()),
        Ok(resp) if resp.status().as_u16() == 403 || resp.status().as_u16() == 429 => {
            // Fall back to release HTML redirect + expanded_assets when GitHub API is rate-limited.
            match fetch_latest_release_via_html(&client) {
                Ok(r) => r,
                Err(e) if e == "NO_RELEASE" => return Ok(no_release_info()),
                Err(e) => return Err(format!("GitHub API 触发频率限制，且回退发布页失败：{e}")),
            }
        }
        Ok(resp) if resp.status().is_success() => resp
            .json::<GithubRelease>()
            .map_err(|e| format!("解析发布信息失败：{e}"))?,
        Ok(resp) => return Err(format!("GitHub API 返回异常状态：{}", resp.status())),
        Err(e) => return Err(format!("无法连接 GitHub 检查更新：{e}")),
    };

    let latest_norm = upstream::normalize_engine_version(&release.tag_name);
    let update_available = match upstream::compare_engine_versions(APP_CURRENT_VERSION, &latest_norm)
    {
        Some(std::cmp::Ordering::Less) => true,
        Some(_) => false,
        None => upstream::normalize_engine_version(APP_CURRENT_VERSION) != latest_norm,
    };

    let kind = current_install_kind();
    let asset = match_release_asset(&release.assets, kind);
    let sha256_url = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
        .map(|a| a.browser_download_url.clone());

    let message = if update_available {
        match kind {
            InstallKind::WindowsPortable => format!(
                "发现新版本 {}（当前 v{APP_CURRENT_VERSION}），当前为便携版，请前往发布页下载替换。",
                release.tag_name
            ),
            InstallKind::Unsupported => format!(
                "发现新版本 {}（当前 v{APP_CURRENT_VERSION}），请前往发布页下载。",
                release.tag_name
            ),
            _ => format!(
                "发现新版本 {}（当前 v{APP_CURRENT_VERSION}），可下载校验后安装。",
                release.tag_name
            ),
        }
    } else {
        format!("当前已是最新版本（v{APP_CURRENT_VERSION}）。")
    };

    Ok(AppUpdateInfo {
        current_version: APP_CURRENT_VERSION.to_string(),
        latest_version: Some(release.tag_name),
        update_available,
        release_url: release.html_url,
        release_notes: release.body.map(|b| b.chars().take(600).collect()),
        install_kind: kind.as_str(),
        asset_name: asset.map(|a| a.name.clone()),
        asset_url: asset.map(|a| a.browser_download_url.clone()),
        sha256_url,
        message,
    })
}

fn emit_progress(app: &AppHandle, message: String, percent: Option<f64>, done: bool) {
    let _ = app.emit(
        "installer-progress",
        InstallerProgress {
            stage: "app-update".to_string(),
            message,
            downloaded_bytes: 0,
            total_bytes: None,
            percent,
            speed_mb_s: None,
            eta_sec: None,
            done,
            error: None,
        },
    );
}

/// Downloads the installer to a temp folder and verifies its SHA-256 against `SHA256SUMS.txt`.
pub fn download_and_verify_update(
    app: &AppHandle,
    cfg: &StudioConfig,
    info: &AppUpdateInfo,
) -> Result<PathBuf, String> {
    if !matches!(info.install_kind, "windows_nsis" | "macos_dmg") {
        return Err("当前为便携版或未支持的自动安装形态，请前往 Release 页面手动下载。".to_string());
    }
    let asset_name = info
        .asset_name
        .as_deref()
        .ok_or_else(|| "新版本发布资产中未找到对应安装包，请前往 Release 页下载。".to_string())?;
    let asset_url = info
        .asset_url
        .as_deref()
        .ok_or_else(|| "缺少安装包下载地址，请前往 Release 页下载。".to_string())?;
    let sha256_url = info
        .sha256_url
        .as_deref()
        .ok_or_else(|| "发布资产缺少 SHA256SUMS.txt，出于安全原因拒绝自动运行。".to_string())?;

    let client = installer::build_http_client(cfg.http_proxy.as_deref(), 60)?;

    emit_progress(app, "正在获取官方 SHA256SUMS.txt 校验清单...".to_string(), Some(2.0), false);
    let manifest_resp = client
        .get(sha256_url)
        .send()
        .map_err(|e| format!("下载 SHA256SUMS.txt 失败：{e}"))?;
    if !manifest_resp.status().is_success() {
        return Err(format!("下载 SHA256SUMS.txt 返回异常状态：{}", manifest_resp.status()));
    }
    let manifest_text = manifest_resp
        .text()
        .map_err(|e| format!("读取 SHA256SUMS.txt 失败：{e}"))?;
    let expected_hash = parse_sha256sums_for_asset(&manifest_text, asset_name)?;

    let safe_name = asset_name.rsplit(['/', '\\']).next().unwrap_or(asset_name);
    let updates_dir = std::env::temp_dir().join("ace-music-studio-updates");
    fs::create_dir_all(&updates_dir).map_err(|e| format!("创建临时更新目录失败：{e}"))?;
    let dest = updates_dir.join(safe_name);
    let part = updates_dir.join(format!("{safe_name}.part"));

    // Reuse an already-downloaded verified installer if present.
    if dest.is_file() {
        if let Ok(actual) = installer::sha256_file_hex(&dest) {
            if actual == expected_hash {
                emit_progress(app, "安装包已存在且校验通过，准备安装...".to_string(), Some(100.0), true);
                return Ok(dest);
            }
        }
        let _ = fs::remove_file(&dest);
    }

    emit_progress(app, format!("正在下载 {safe_name} ..."), Some(5.0), false);
    installer::resumable_download(app, &client, asset_url, &part)?;

    emit_progress(app, "正在校验安装包 SHA-256...".to_string(), Some(98.0), false);
    let actual_hash = installer::sha256_file_hex(&part)?;
    if actual_hash != expected_hash {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "安装包 SHA-256 校验失败，已删除临时文件（期望 {expected_hash}，实际 {actual_hash}）"
        ));
    }

    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&part, &dest).map_err(|e| format!("保存安装包失败：{e}"))?;
    emit_progress(app, "安装包下载并校验完成。".to_string(), Some(100.0), true);
    Ok(dest)
}

/// Launches the verified NSIS installer (Windows) or mounts the verified DMG (macOS).
pub fn launch_verified_installer(installer_path: &Path, install_kind: &str) -> Result<(), String> {
    if !installer_path.is_file() {
        return Err(format!("未找到安装包：{}", installer_path.display()));
    }
    match install_kind {
        "windows_nsis" => {
            Command::new(installer_path)
                .spawn()
                .map_err(|e| format!("启动安装程序失败：{e}"))?;
            Ok(())
        }
        "macos_dmg" => {
            Command::new("open")
                .arg(installer_path)
                .spawn()
                .map_err(|e| format!("打开 DMG 镜像失败：{e}"))?;
            Ok(())
        }
        _ => Err("当前平台不支持直接启动安装程序。".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sha256sums_manifest_entries() {
        let manifest = "\
2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  ACE-Music-Studio_0.2.0_windows-x64-setup.exe
486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7 *ACE-Music-Studio_0.2.0_macos-arm64.dmg
";
        assert_eq!(
            parse_sha256sums_for_asset(manifest, "ACE-Music-Studio_0.2.0_windows-x64-setup.exe").unwrap(),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(
            parse_sha256sums_for_asset(manifest, "ACE-Music-Studio_0.2.0_macos-arm64.dmg").unwrap(),
            "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7"
        );
        assert!(parse_sha256sums_for_asset(manifest, "missing.exe").is_err());
    }

    #[test]
    fn detects_nsis_vs_portable_and_macos() {
        let dir = std::env::temp_dir().join(format!("ace-music-upd-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("ACE-Music-Studio.exe");
        fs::write(&exe, b"bin").unwrap();

        assert_eq!(
            detect_install_kind(TargetOs::Windows, TargetArch::X86_64, Some(&exe)),
            InstallKind::WindowsPortable
        );

        fs::write(dir.join("uninstall.exe"), b"uninst").unwrap();
        assert_eq!(
            detect_install_kind(TargetOs::Windows, TargetArch::X86_64, Some(&exe)),
            InstallKind::WindowsNsis
        );

        assert_eq!(
            detect_install_kind(TargetOs::Macos, TargetArch::Aarch64, None),
            InstallKind::MacosDmg
        );
        assert_eq!(
            detect_install_kind(TargetOs::Macos, TargetArch::X86_64, None),
            InstallKind::Unsupported
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn matches_expected_release_asset_suffix() {
        let assets = vec![
            GithubAsset {
                name: "ACE-Music-Studio_0.2.0_windows-x64-setup.exe".to_string(),
                browser_download_url: "https://example.com/setup.exe".to_string(),
            },
            GithubAsset {
                name: "ACE-Music-Studio_0.2.0_windows-x64-portable.zip".to_string(),
                browser_download_url: "https://example.com/portable.zip".to_string(),
            },
            GithubAsset {
                name: "ACE-Music-Studio_0.2.0_macos-arm64.dmg".to_string(),
                browser_download_url: "https://example.com/app.dmg".to_string(),
            },
        ];
        assert_eq!(
            match_release_asset(&assets, InstallKind::WindowsNsis).unwrap().name,
            "ACE-Music-Studio_0.2.0_windows-x64-setup.exe"
        );
        assert_eq!(
            match_release_asset(&assets, InstallKind::WindowsPortable).unwrap().name,
            "ACE-Music-Studio_0.2.0_windows-x64-portable.zip"
        );
        assert_eq!(
            match_release_asset(&assets, InstallKind::MacosDmg).unwrap().name,
            "ACE-Music-Studio_0.2.0_macos-arm64.dmg"
        );
        assert!(match_release_asset(&assets, InstallKind::Unsupported).is_none());
    }

    #[test]
    fn parses_tag_and_assets_from_html_fallback() {
        let url = "https://github.com/demon820308/ACE-Music-Studio/releases/tag/v0.2.0";
        assert_eq!(parse_tag_from_release_url(url).as_deref(), Some("v0.2.0"));
        assert!(parse_tag_from_release_url("https://github.com/demon820308/ACE-Music-Studio/releases").is_none());

        let html = r#"
            <a href="/demon820308/ACE-Music-Studio/releases/download/v0.2.0/ACE-Music-Studio_0.2.0_windows-x64-setup.exe">Setup</a>
            <a href="/demon820308/ACE-Music-Studio/releases/download/v0.2.0/ACE-Music-Studio_0.2.0_windows-x64-setup.exe">Dup</a>
            <a href="/demon820308/ACE-Music-Studio/releases/download/v0.2.0/SHA256SUMS.txt">Sums</a>
        "#;
        let assets = parse_assets_from_expanded_html(html, "v0.2.0");
        assert_eq!(assets.len(), 2);
        assert_eq!(assets[0].name, "ACE-Music-Studio_0.2.0_windows-x64-setup.exe");
        assert_eq!(assets[1].name, "SHA256SUMS.txt");
    }
}
