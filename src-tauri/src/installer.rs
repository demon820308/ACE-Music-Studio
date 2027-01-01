use flate2::read::GzDecoder;
use reqwest::blocking::Client;
use reqwest::header::RANGE;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tar::Archive;
use tauri::{AppHandle, Emitter};
use zip::ZipArchive;

use crate::config::StudioConfig;
use crate::platform::{self, upstream};

pub(crate) const GH_MIRRORS: &[&str] = &[
    "https://gh-proxy.com",
    "https://v6.gh-proxy.org",
    "https://ghfast.top",
];

#[derive(Debug, Clone, Serialize)]
pub struct NetworkProbeResult {
    pub using_proxy: bool,
    pub proxy_address: Option<String>,
    pub proxy_failed: bool,
    pub hf_mirror_enabled: bool,
    pub hf_mirror_ok: Option<bool>,
    pub github_direct_ok: bool,
    pub huggingface_direct_ok: bool,
    pub huggingface_error: Option<String>,
    pub hf_mirror_error: Option<String>,
    /// "ok" | "proxy_down" | "hf_blocked_mirror_ok" | "hf_blocked_mirror_down" | "github_blocked"
    pub diagnosis: String,
    pub recommended_release_base: String,
    pub recommended_model_source: String,
    pub recommended_hf_endpoint: Option<String>,
    pub recommended_pypi_index: Option<String>,
    pub recommended_uv_python_mirror: Option<String>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallerProgress {
    pub stage: String,
    pub percent: Option<f64>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_mb_s: Option<f64>,
    pub eta_sec: Option<u64>,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
}

pub(crate) fn build_http_client(proxy: Option<&str>, timeout_secs: u64) -> Result<Client, String> {
    let mut builder = Client::builder()
        .user_agent(format!("ACE-Music-Studio/{}", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs));
    if let Some(p) = proxy.map(str::trim).filter(|s| !s.is_empty()) {
        let parsed = reqwest::Proxy::all(p).map_err(|e| format!("代理地址无效（{p}）：{e}"))?;
        builder = builder.proxy(parsed);
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))
}

fn probe_url(client: &Client, url: &str) -> (bool, Option<String>) {
    match client.get(url).timeout(Duration::from_secs(5)).send() {
        Ok(resp) if resp.status().is_success() || resp.status().is_redirection() => (true, None),
        Ok(resp) => (false, Some(format!("HTTP {}", resp.status()))),
        Err(e) => (false, Some(e.to_string())),
    }
}

fn url_reachable(client: &Client, url: &str) -> bool {
    probe_url(client, url).0
}

fn is_proxy_transport_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("proxy")
        || lower.contains("connection refused")
        || lower.contains("connect")
        || lower.contains("tunnel")
        || lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("dns")
        || lower.contains("407")
}

pub(crate) fn classify_network_diagnosis(
    using_proxy: bool,
    gh_ok: bool,
    hf_ok: bool,
    hf_err: Option<&str>,
    mirror_ok: Option<bool>,
) -> &'static str {
    if using_proxy && !hf_ok && !gh_ok && hf_err.is_some_and(is_proxy_transport_error) {
        return "proxy_down";
    }
    if !hf_ok {
        return if mirror_ok == Some(true) {
            "hf_blocked_mirror_ok"
        } else {
            "hf_blocked_mirror_down"
        };
    }
    if !gh_ok {
        return "github_blocked";
    }
    "ok"
}

pub fn probe_network_with_mirror(proxy: Option<&str>, hf_mirror_enabled: bool) -> Result<NetworkProbeResult, String> {
    let trimmed_proxy = proxy.map(str::trim).filter(|s| !s.is_empty());
    let using_proxy = trimmed_proxy.is_some();
    let proxy_address = trimmed_proxy.map(crate::diagnostics::sanitize_proxy_url);
    let client = build_http_client(trimmed_proxy, 8)?;

    let release_base_official = upstream::engine_release_base();
    let asset = upstream::resolve_engine_asset(platform::current_os(), platform::current_arch())
        .map(|a| a.sha256_name)
        .unwrap_or("acemusic-windows-amd64.zip.sha256");

    let (gh_direct, _gh_err) = probe_url(&client, &format!("{release_base_official}/{asset}"));
    let (hf_direct, hf_err) = probe_url(&client, "https://huggingface.co");

    let mut release_base = release_base_official.clone();
    let mut uv_mirror = None;
    if !using_proxy && !gh_direct {
        for m in GH_MIRRORS {
            let candidate = format!("{m}/{release_base_official}");
            if url_reachable(&client, &format!("{candidate}/{asset}")) {
                release_base = candidate;
                uv_mirror = Some(format!(
                    "{m}/https://github.com/astral-sh/python-build-standalone/releases/download"
                ));
                break;
            }
        }
    }

    let (hf_mirror_ok, hf_mirror_error) = if !hf_direct {
        let (ok, err) = probe_url(&client, "https://hf-mirror.com");
        (Some(ok), err)
    } else {
        (None, None)
    };

    let diagnosis = classify_network_diagnosis(
        using_proxy,
        gh_direct,
        hf_direct,
        hf_err.as_deref(),
        hf_mirror_ok,
    );
    let proxy_failed = diagnosis == "proxy_down";

    let (model_source, hf_endpoint, pypi_index) = if proxy_failed {
        ("huggingface".to_string(), None, None)
    } else if hf_direct {
        (
            "huggingface".to_string(),
            hf_mirror_enabled.then(|| "https://hf-mirror.com".to_string()),
            None,
        )
    } else {
        let tuna = "https://pypi.tuna.tsinghua.edu.cn/simple";
        let pypi = if !using_proxy && url_reachable(&client, tuna) {
            Some(tuna.to_string())
        } else if !using_proxy {
            Some("https://mirrors.aliyun.com/pypi/simple/".to_string())
        } else {
            None
        };
        let endpoint = (hf_mirror_ok == Some(true) || hf_mirror_enabled)
            .then(|| "https://hf-mirror.com".to_string());
        let src = if using_proxy { "huggingface" } else { "modelscope" };
        (src.to_string(), endpoint, pypi)
    };

    let summary = match diagnosis {
        "proxy_down" => format!(
            "本地代理 {} 无法连接官方源（请确认代理软件已启动，或清空代理改为直连后重测）。",
            proxy_address.as_deref().unwrap_or("")
        ),
        "hf_blocked_mirror_ok" => {
            if hf_mirror_enabled {
                "Hugging Face 直连受阻，已启用 hf-mirror.com 镜像源（实测可达）。".to_string()
            } else {
                "Hugging Face 直连受阻，但 hf-mirror.com 可达；可一键切换至 HF 镜像或改用 ModelScope。".to_string()
            }
        }
        "hf_blocked_mirror_down" => {
            "Hugging Face 与 hf-mirror.com 均不可达；请检查网络/代理，或使用手动下载兜底。".to_string()
        }
        "github_blocked" => "Hugging Face 畅通，GitHub Releases 不可直连（已自动探测镜像加速）。".to_string(),
        _ => if using_proxy {
            "代理连接正常，GitHub 与 Hugging Face 均可访问。".to_string()
        } else {
            "直连 GitHub 与 Hugging Face 畅通，将优先使用官方源。".to_string()
        },
    };

    Ok(NetworkProbeResult {
        using_proxy,
        proxy_address,
        proxy_failed,
        hf_mirror_enabled,
        hf_mirror_ok,
        github_direct_ok: gh_direct,
        huggingface_direct_ok: hf_direct,
        huggingface_error: hf_err,
        hf_mirror_error,
        diagnosis: diagnosis.to_string(),
        recommended_release_base: release_base,
        recommended_model_source: model_source,
        recommended_hf_endpoint: hf_endpoint,
        recommended_pypi_index: pypi_index,
        recommended_uv_python_mirror: uv_mirror,
        summary,
    })
}

pub fn probe_network(proxy: Option<&str>) -> Result<NetworkProbeResult, String> {
    probe_network_with_mirror(proxy, false)
}

pub fn normalize_version(raw: &str) -> String {
    upstream::normalize_engine_version(raw)
}

fn emit_progress(app: &AppHandle, progress: InstallerProgress) {
    let _ = app.emit("installer-progress", progress);
}

pub(crate) fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| format!("打开文件校验失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("读取文件校验失败：{e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn part_sha_sidecar_path(part_path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.sha256", part_path.display()))
}

/// Reuses a complete cached archive on exact SHA-256 match; clears stale partial bytes from another version.
fn reconcile_part_cache(part_path: &Path, expected_sha: &str) -> bool {
    let sidecar = part_sha_sidecar_path(part_path);
    if part_path.is_file() {
        if let Ok(existing_sha) = sha256_file_hex(part_path) {
            if existing_sha == expected_sha {
                return true;
            }
        }
        let recorded = fs::read_to_string(&sidecar).ok().map(|s| s.trim().to_ascii_lowercase());
        if recorded.as_deref() != Some(expected_sha) {
            let _ = fs::remove_file(part_path);
        }
    }
    let _ = fs::write(&sidecar, expected_sha);
    false
}

pub fn is_safe_archive_path(path: &Path) -> bool {
    !path.as_os_str().is_empty()
        && path
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

fn extract_binary_from_archive(
    archive_path: &Path,
    binary_name: &str,
    dest_temp: &Path,
) -> Result<(), String> {
    let name_lower = archive_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if name_lower.ends_with(".zip") {
        let file = File::open(archive_path).map_err(|e| format!("打开 ZIP 失败：{e}"))?;
        let mut archive = ZipArchive::new(file).map_err(|e| format!("解析 ZIP 失败：{e}"))?;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("读取 ZIP 条目失败：{e}"))?;
            let Some(enclosed) = entry.enclosed_name().map(PathBuf::from) else {
                continue;
            };
            if !entry.is_file() || !is_safe_archive_path(&enclosed) {
                continue;
            }
            if enclosed.file_name().and_then(|n| n.to_str()) == Some(binary_name) {
                let mut out =
                    File::create(dest_temp).map_err(|e| format!("创建临时引擎文件失败：{e}"))?;
                std::io::copy(&mut entry, &mut out)
                    .map_err(|e| format!("解压引擎文件失败：{e}"))?;
                out.sync_all()
                    .map_err(|e| format!("刷新引擎文件失败：{e}"))?;
                return Ok(());
            }
        }
        Err(format!("压缩包内未找到 {binary_name}"))
    } else if name_lower.ends_with(".tar.gz") {
        let file = File::open(archive_path).map_err(|e| format!("打开 tar.gz 失败：{e}"))?;
        let gz = GzDecoder::new(file);
        let mut archive = Archive::new(gz);
        let entries = archive
            .entries()
            .map_err(|e| format!("解析 tar.gz 失败：{e}"))?;
        for item in entries {
            let mut entry = item.map_err(|e| format!("读取 tar 条目失败：{e}"))?;
            let path = entry
                .path()
                .map_err(|e| format!("读取 tar 路径失败：{e}"))?
                .into_owned();
            if !is_safe_archive_path(&path) {
                continue;
            }
            if path.file_name().and_then(|n| n.to_str()) == Some(binary_name) {
                let mut out =
                    File::create(dest_temp).map_err(|e| format!("创建临时引擎文件失败：{e}"))?;
                std::io::copy(&mut entry, &mut out)
                    .map_err(|e| format!("解压引擎文件失败：{e}"))?;
                out.sync_all()
                    .map_err(|e| format!("刷新引擎文件失败：{e}"))?;
                return Ok(());
            }
        }
        Err(format!("压缩包内未找到 {binary_name}"))
    } else {
        Err(format!("不支持的归档格式：{}", archive_path.display()))
    }
}

/// Downloads, SHA-256 verifies, and atomically installs `acemusic` with HTTP Range resume.
pub fn install_or_update_engine(app: &AppHandle, cfg: &StudioConfig) -> Result<PathBuf, String> {
    let data_dir = cfg
        .data_dir
        .clone()
        .ok_or_else(|| "请先选择数据目录后再安装引擎".to_string())?;
    let asset = upstream::resolve_engine_asset(platform::current_os(), platform::current_arch())?;

    let bin_dir = data_dir.join("bin");
    let cache_dir = data_dir.join("tmp");
    fs::create_dir_all(&bin_dir).map_err(|e| format!("创建 bin 目录失败：{e}"))?;
    fs::create_dir_all(&cache_dir).map_err(|e| format!("创建缓存目录失败：{e}"))?;

    let part_path = cache_dir.join(format!("{}.part", asset.archive_name));
    let client = build_http_client(cfg.http_proxy.as_deref(), 60)?;

    let release_base_official = upstream::engine_release_base();
    let mut candidates = vec![release_base_official.clone()];
    if cfg.http_proxy.as_deref().map(str::trim).unwrap_or("").is_empty() {
        for m in GH_MIRRORS {
            candidates.push(format!("{m}/{release_base_official}"));
        }
    }

    let mut last_err = String::new();
    let mut verified = false;

    for base in &candidates {
        emit_progress(
            app,
            InstallerProgress {
                stage: "engine_download".to_string(),
                percent: Some(0.0),
                downloaded_bytes: 0,
                total_bytes: None,
                speed_mb_s: None,
                eta_sec: None,
                message: format!("正在连接下载源：{base}"),
                done: false,
                error: None,
            },
        );

        let sha_url = format!("{base}/{}", asset.sha256_name);
        let sha_raw = match client.get(&sha_url).timeout(Duration::from_secs(15)).send() {
            Ok(r) if r.status().is_success() => match r.text() {
                Ok(t) => t,
                Err(e) => {
                    last_err = format!("读取校验文件失败：{e}");
                    continue;
                }
            },
            Ok(r) => {
                last_err = format!("校验文件返回状态码 {}", r.status());
                continue;
            }
            Err(e) => {
                last_err = format!("连接源失败：{e}");
                continue;
            }
        };

        let expected_sha = match upstream::parse_sha256_manifest(&sha_raw) {
            Ok(h) => h,
            Err(e) => {
                last_err = e;
                continue;
            }
        };

        // Reuse already-complete cached download if SHA-256 matches; reset stale partials from other versions.
        if reconcile_part_cache(&part_path, &expected_sha) {
            emit_progress(
                app,
                InstallerProgress {
                    stage: "engine_verify".to_string(),
                    percent: Some(100.0),
                    downloaded_bytes: fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0),
                    total_bytes: fs::metadata(&part_path).map(|m| m.len()).ok(),
                    speed_mb_s: None,
                    eta_sec: Some(0),
                    message: "命中本地完整缓存且 SHA-256 校验通过，直接安装。".to_string(),
                    done: false,
                    error: None,
                },
            );
            verified = true;
            break;
        }

        let download_url = format!("{base}/{}", asset.archive_name);
        match resumable_download(app, &client, &download_url, &part_path) {
            Ok(()) => {
                emit_progress(
                    app,
                    InstallerProgress {
                        stage: "engine_verify".to_string(),
                        percent: Some(100.0),
                        downloaded_bytes: fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0),
                        total_bytes: fs::metadata(&part_path).map(|m| m.len()).ok(),
                        speed_mb_s: None,
                        eta_sec: Some(0),
                        message: "下载完成，正在执行 SHA-256 完整性校验...".to_string(),
                        done: false,
                        error: None,
                    },
                );
                match sha256_file_hex(&part_path) {
                    Ok(actual) if actual == expected_sha => {
                        verified = true;
                        break;
                    }
                    Ok(actual) => {
                        let _ = fs::remove_file(&part_path);
                        let _ = fs::remove_file(part_sha_sidecar_path(&part_path));
                        last_err = format!("SHA-256 不匹配（期望 {expected_sha}，实际 {actual}）");
                    }
                    Err(e) => {
                        last_err = e;
                    }
                }
            }
            Err(e) => {
                last_err = e;
            }
        }
    }

    if !verified {
        let msg = format!("所有下载源均失败：{last_err}");
        emit_progress(
            app,
            InstallerProgress {
                stage: "engine_download".to_string(),
                percent: None,
                downloaded_bytes: 0,
                total_bytes: None,
                speed_mb_s: None,
                eta_sec: None,
                message: msg.clone(),
                done: true,
                error: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    emit_progress(
        app,
        InstallerProgress {
            stage: "engine_extract".to_string(),
            percent: Some(100.0),
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mb_s: None,
            eta_sec: None,
            message: "SHA-256 校验通过，正在解压并替换引擎...".to_string(),
            done: false,
            error: None,
        },
    );

    let archive_path = cache_dir.join(asset.archive_name);
    if archive_path.exists() {
        let _ = fs::remove_file(&archive_path);
    }
    fs::rename(&part_path, &archive_path).map_err(|e| format!("重命名归档文件失败：{e}"))?;

    let dest = bin_dir.join(asset.binary_name);
    let temp_dest = bin_dir.join(format!(".{}.new", asset.binary_name));
    let backup_dest = bin_dir.join(format!("{}.previous", asset.binary_name));

    extract_binary_from_archive(&archive_path, asset.binary_name, &temp_dest)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&temp_dest, fs::Permissions::from_mode(0o755));
    }

    if dest.exists() {
        let _ = fs::remove_file(&backup_dest);
        fs::rename(&dest, &backup_dest).map_err(|e| {
            format!("无法替换当前引擎（请确认推理服务已停止）：{e}")
        })?;
    }
    if let Err(e) = fs::rename(&temp_dest, &dest) {
        // Roll back previous binary if atomic replace fails.
        if backup_dest.exists() && !dest.exists() {
            let _ = fs::rename(&backup_dest, &dest);
        }
        return Err(format!("安装新引擎失败：{e}"));
    }

    let _ = fs::remove_file(&archive_path);
    let _ = fs::remove_file(part_sha_sidecar_path(&part_path));

    emit_progress(
        app,
        InstallerProgress {
            stage: "engine_done".to_string(),
            percent: Some(100.0),
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mb_s: None,
            eta_sec: Some(0),
            message: format!("推理引擎安装完成：{}", dest.display()),
            done: true,
            error: None,
        },
    );

    Ok(dest)
}

pub(crate) fn resumable_download(
    app: &AppHandle,
    client: &Client,
    url: &str,
    part_path: &Path,
) -> Result<(), String> {
    let mut existing = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(url).timeout(Duration::from_secs(600));
    if existing > 0 {
        req = req.header(RANGE, format!("bytes={existing}-"));
    }

    let mut resp = req.send().map_err(|e| format!("下载请求失败：{e}"))?;
    if resp.status().as_u16() == 416 {
        let _ = fs::remove_file(part_path);
        existing = 0;
        resp = client
            .get(url)
            .timeout(Duration::from_secs(600))
            .send()
            .map_err(|e| format!("重新下载请求失败：{e}"))?;
    }

    if !resp.status().is_success() && resp.status().as_u16() != 206 {
        return Err(format!("下载返回 HTTP {}", resp.status()));
    }

    let is_partial = resp.status().as_u16() == 206 && existing > 0;
    let offset = if is_partial { existing } else { 0 };
    let total_bytes = resp
        .content_length()
        .map(|len| if is_partial { offset + len } else { len });

    let mut out = if is_partial {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(part_path)
            .map_err(|e| format!("打开续传文件失败：{e}"))?
    } else {
        File::create(part_path).map_err(|e| format!("创建下载缓存文件失败：{e}"))?
    };

    let mut buf = [0u8; 65536];
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut session_bytes: u64 = 0;

    loop {
        let n = resp.read(&mut buf).map_err(|e| format!("读取下载流失败：{e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("写入下载缓存失败：{e}"))?;
        session_bytes += n as u64;

        if last_emit.elapsed() >= Duration::from_millis(200) {
            last_emit = Instant::now();
            let downloaded = offset + session_bytes;
            let elapsed = started.elapsed().as_secs_f64().max(0.05);
            let bps = (session_bytes as f64) / elapsed;
            let speed_mb_s = bps / (1024.0 * 1024.0);
            let percent = total_bytes.map(|t| ((downloaded as f64) * 100.0 / (t.max(1) as f64)).min(100.0));
            let eta_sec = total_bytes
                .filter(|_| bps > 1.0)
                .map(|t| ((t.saturating_sub(downloaded) as f64) / bps).ceil() as u64);

            emit_progress(
                app,
                InstallerProgress {
                    stage: "engine_download".to_string(),
                    percent,
                    downloaded_bytes: downloaded,
                    total_bytes,
                    speed_mb_s: Some((speed_mb_s * 100.0).round() / 100.0),
                    eta_sec,
                    message: format!(
                        "正在下载引擎... {:.1} MB{}",
                        downloaded as f64 / (1024.0 * 1024.0),
                        total_bytes
                            .map(|t| format!(" / {:.1} MB", t as f64 / (1024.0 * 1024.0)))
                            .unwrap_or_default()
                    ),
                    done: false,
                    error: None,
                },
            );
        }
    }

    out.sync_all().map_err(|e| format!("落盘下载缓存失败：{e}"))?;
    Ok(())
}

fn parse_progress_line(line: &str) -> (Option<f64>, Option<f64>, Option<u64>) {
    let mut percent = None;
    if let Some(pos) = line.find('%') {
        let before = line[..pos].trim_end();
        let num_str: String = before
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        if let Ok(v) = num_str.parse::<f64>() {
            if (0.0..=100.0).contains(&v) {
                percent = Some(v);
            }
        }
    }

    let mut speed_mb_s = None;
    for (unit, scale) in [
        ("GiB/s", 1024.0),
        ("GB/s", 1000.0),
        ("MiB/s", 1.0),
        ("MB/s", 1.0),
        ("KiB/s", 1.0 / 1024.0),
        ("KB/s", 1.0 / 1000.0),
        ("B/s", 1.0 / (1024.0 * 1024.0)),
    ] {
        if let Some(pos) = line.find(unit) {
            let before = line[..pos].trim_end();
            let num_str: String = before
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit() || *c == '.')
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            if let Ok(v) = num_str.parse::<f64>() {
                speed_mb_s = Some(v * scale);
                break;
            }
        }
    }

    // Parse tqdm ETA like "[00:12<00:45, 12.3MB/s]" or "ETA 01:23".
    let parse_clock = |s: &str| -> Option<u64> {
        let token: String = s
            .trim_start()
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == ':')
            .collect();
        let parts: Vec<u64> = token
            .split(':')
            .filter_map(|p| p.parse::<u64>().ok())
            .collect();
        match parts.as_slice() {
            [m, sec] => Some(m * 60 + sec),
            [h, m, sec] => Some(h * 3600 + m * 60 + sec),
            _ => None,
        }
    };
    let eta_sec = line
        .find('<')
        .and_then(|i| parse_clock(&line[i + 1..]))
        .or_else(|| line.find("ETA").and_then(|i| parse_clock(&line[i + 3..])));

    (percent, speed_mb_s, eta_sec)
}

fn read_progress_lines<R: Read>(stream: R, mut on_line: impl FnMut(&str)) {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while let Ok(n) = reader.read(&mut byte) {
        if n == 0 {
            break;
        }
        if byte[0] == b'\n' || byte[0] == b'\r' {
            if !buf.is_empty() {
                let s = String::from_utf8_lossy(&buf);
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    on_line(trimmed);
                }
                buf.clear();
            }
        } else {
            buf.push(byte[0]);
        }
    }
    if !buf.is_empty() {
        let s = String::from_utf8_lossy(&buf);
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            on_line(trimmed);
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct SetupOptions {
    pub model: Option<String>,
    pub precision: Option<String>,
    pub step_lm: Option<String>,
    pub step_vae: Option<String>,
    pub step_dit: Vec<String>,
    pub with_drafter: bool,
    pub sheetsage2: bool,
    pub audio_encoder: bool,
}

/// Runs `acemusic setup` (and `download` for flash), streaming progress lines to the desktop UI.
pub fn setup_runtime_and_models(
    app: &AppHandle,
    cfg: &StudioConfig,
    precision: Option<&str>,
    model: Option<&str>,
) -> Result<(), String> {
    setup_with_options(
        app,
        cfg,
        &SetupOptions {
            model: model.map(String::from),
            precision: precision.map(String::from),
            ..Default::default()
        },
        None,
        |_, _| {},
    )
}

pub fn setup_with_options<F>(
    app: &AppHandle,
    cfg: &StudioConfig,
    opts: &SetupOptions,
    cancel: Option<&std::sync::atomic::AtomicBool>,
    on_line_cb: F,
) -> Result<(), String>
where
    F: Fn(Option<f64>, &str) + Send + Sync + 'static,
{
    let on_line_cb = std::sync::Arc::new(on_line_cb);
    let target_model = match opts.model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("flash") => "flash",
        Some("yue2") => "yue2",
        Some("ace-step-1.5") => "ace-step-1.5",
        Some("ace-step-1.0") => "ace-step-1.0",
        Some(other) => return Err(format!("不支持的模型：{other}")),
    };
    let data_dir = cfg
        .data_dir
        .clone()
        .ok_or_else(|| "请先选择数据目录".to_string())?;
    let engine = platform::paths::engine_path_in(&data_dir, platform::current_os());
    if !engine.is_file() {
        return Err("尚未安装推理引擎，请先下载引擎。".to_string());
    }
    let models_dir = cfg
        .resolved_models_dir()
        .unwrap_or_else(|| data_dir.join("models"));
    let out_dir = cfg
        .resolved_out_dir()
        .unwrap_or_else(|| data_dir.join("output"));
    fs::create_dir_all(&models_dir).map_err(|e| format!("创建模型目录失败：{e}"))?;
    fs::create_dir_all(&out_dir).map_err(|e| format!("创建输出目录失败：{e}"))?;

    let net = probe_network_with_mirror(cfg.http_proxy.as_deref(), cfg.hf_mirror).ok();
    let effective_source = match cfg.model_source.as_str() {
        "huggingface" | "modelscope" => cfg.model_source.clone(),
        _ => net
            .as_ref()
            .map(|n| n.recommended_model_source.clone())
            .unwrap_or_else(|| "auto".to_string()),
    };

    let explicit_precision = if target_model == "flash" {
        opts.precision
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "auto")
    } else {
        None
    };
    let python_ready =
        platform::paths::find_studio_python(&data_dir, platform::current_os()).is_some();

    let is_addon_only = opts.sheetsage2 || opts.audio_encoder || opts.with_drafter;
    let mut stages: Vec<(String, &'static str, String)> = Vec::new();
    if opts.sheetsage2 {
        stages.push(("sheetsage2_setup".to_string(), "setup", "安装 SheetSage2 扒谱扩展".to_string()));
    } else if opts.audio_encoder {
        stages.push(("audio_encoder_setup".to_string(), "setup", "安装 Flash 音频编码器与 Hissyfilter".to_string()));
    } else if opts.with_drafter {
        stages.push(("drafter_setup".to_string(), "setup", "安装 DSpark Drafter 加速模型".to_string()));
    } else if target_model != "flash" {
        stages.push((
            format!("{target_model}_setup"),
            "setup",
            format!("安装 {target_model} 独立运行环境与模型权重"),
        ));
    } else {
        if !python_ready || explicit_precision.is_none() {
            stages.push(("runtime_setup".to_string(), "setup", "准备独立 Python 运行环境".to_string()));
        }
        stages.push(("model_download".to_string(), "download", "下载核心音乐生成模型".to_string()));
    }

    for (stage, subcmd, label) in stages {
        if cancel.is_some_and(|c| c.load(std::sync::atomic::Ordering::Relaxed)) {
            return Err("下载已取消".to_string());
        }
        on_line_cb(None, &format!("开始{label}（源：{effective_source}）..."));
        emit_progress(
            app,
            InstallerProgress {
                stage: stage.to_string(),
                percent: None,
                downloaded_bytes: 0,
                total_bytes: None,
                speed_mb_s: None,
                eta_sec: None,
                message: format!("开始{label}（源：{effective_source}）..."),
                done: false,
                error: None,
            },
        );

        let mut cmd = Command::new(&engine);
        cmd.arg(subcmd)
            .arg("--models")
            .arg(&models_dir)
            .arg("--source")
            .arg(&effective_source);

        if opts.sheetsage2 {
            cmd.arg("--sheetsage2");
        } else if opts.audio_encoder {
            cmd.arg("--audio-encoder");
        } else if opts.with_drafter {
            cmd.arg("--with-drafter");
            if let Some(prec) = explicit_precision {
                cmd.arg("--precision").arg(prec);
            }
        } else {
            if target_model != "flash" {
                cmd.arg("--model").arg(target_model);
            }
            if target_model == "ace-step-1.5" {
                if let Some(lm) = opts.step_lm.as_deref().filter(|s| !s.is_empty()) {
                    cmd.arg("--step-lm").arg(lm);
                }
                if let Some(vae) = opts.step_vae.as_deref().filter(|s| !s.is_empty()) {
                    cmd.arg("--step-vae").arg(vae);
                }
                for dit in &opts.step_dit {
                    if !dit.is_empty() {
                        cmd.arg("--step-dit").arg(dit);
                    }
                }
            }
            if !is_addon_only {
                if let Some(prec) = explicit_precision {
                    cmd.arg("--precision").arg(prec);
                }
            }
        }

        cmd.env("ACEMUSIC_RUNTIME_DIR", data_dir.join("runtime"))
            .env("UV_CACHE_DIR", data_dir.join("uv-cache"))
            .env("HF_HOME", out_dir.join(".hf-cache"))
            .env("ACEMUSIC_MODEL_SOURCE", &effective_source);

        // Clear inherited HF_ENDPOINT when user explicitly selected a source so a stale mirror env var does not break download.
        if cfg.hf_mirror {
            cmd.env("HF_ENDPOINT", "https://hf-mirror.com");
        } else if matches!(cfg.model_source.as_str(), "huggingface" | "modelscope") {
            cmd.env_remove("HF_ENDPOINT");
        }

        if let Some(proxy) = cfg.http_proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd.env("HTTP_PROXY", proxy).env("HTTPS_PROXY", proxy);
        } else if let Some(n) = &net {
            if !cfg.hf_mirror && !matches!(cfg.model_source.as_str(), "huggingface" | "modelscope") {
                if let Some(hf) = &n.recommended_hf_endpoint {
                    cmd.env("HF_ENDPOINT", hf);
                }
            }
            if let Some(pypi) = &n.recommended_pypi_index {
                cmd.env("UV_DEFAULT_INDEX", pypi)
                    .env("UV_INDEX_URL", pypi)
                    .env("PIP_INDEX_URL", pypi);
            }
            if let Some(uv_py) = &n.recommended_uv_python_mirror {
                cmd.env("UV_PYTHON_INSTALL_MIRROR", uv_py);
            }
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("执行 acemusic {subcmd} 失败：{e}"))?;

        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        let app_err = app.clone();
        let stage_err = stage.to_string();
        let cb_err = on_line_cb.clone();
        let stderr_thread = std::thread::spawn(move || {
            let mut last_line = String::new();
            if let Some(err_stream) = stderr {
                read_progress_lines(err_stream, |trimmed| {
                    last_line = trimmed.to_string();
                    let (percent, speed_mb_s, eta_sec) = parse_progress_line(trimmed);
                    cb_err(percent, trimmed);
                    emit_progress(
                        &app_err,
                        InstallerProgress {
                            stage: stage_err.clone(),
                            percent,
                            downloaded_bytes: 0,
                            total_bytes: None,
                            speed_mb_s,
                            eta_sec,
                            message: trimmed.to_string(),
                            done: false,
                            error: None,
                        },
                    );
                });
            }
            last_line
        });

        let app_out = app.clone();
        let stage_out = stage.to_string();
        let cb_out = on_line_cb.clone();
        let stdout_thread = std::thread::spawn(move || {
            if let Some(out_stream) = stdout {
                read_progress_lines(out_stream, |trimmed| {
                    let (percent, speed_mb_s, eta_sec) = parse_progress_line(trimmed);
                    cb_out(percent, trimmed);
                    emit_progress(
                        &app_out,
                        InstallerProgress {
                            stage: stage_out.clone(),
                            percent,
                            downloaded_bytes: 0,
                            total_bytes: None,
                            speed_mb_s,
                            eta_sec,
                            message: trimmed.to_string(),
                            done: false,
                            error: None,
                        },
                    );
                });
            }
        });

        let status = loop {
            if cancel.is_some_and(|c| c.load(std::sync::atomic::Ordering::Relaxed)) {
                let _ = child.kill();
                let _ = child.wait();
                let _ = stdout_thread.join();
                let _ = stderr_thread.join();
                return Err("下载已取消".to_string());
            }
            match child.try_wait() {
                Ok(Some(st)) => break st,
                Ok(None) => std::thread::sleep(std::time::Duration::from_millis(200)),
                Err(e) => {
                    let _ = stdout_thread.join();
                    let _ = stderr_thread.join();
                    return Err(format!("等待 acemusic {subcmd} 退出失败：{e}"));
                }
            }
        };

        let _ = stdout_thread.join();
        let last_err_line = stderr_thread.join().unwrap_or_default();
        if cancel.is_some_and(|c| c.load(std::sync::atomic::Ordering::Relaxed)) {
            return Err("下载已取消".to_string());
        }
        if !status.success() {
            let msg = if last_err_line.is_empty() {
                format!("{label}失败（退出码 {status}）")
            } else {
                format!("{label}失败：{last_err_line}")
            };
            emit_progress(
                app,
                InstallerProgress {
                    stage: stage.to_string(),
                    percent: None,
                    downloaded_bytes: 0,
                    total_bytes: None,
                    speed_mb_s: None,
                    eta_sec: None,
                    message: msg.clone(),
                    done: true,
                    error: Some(msg.clone()),
                },
            );
            return Err(msg);
        }
    }

    emit_progress(
        app,
        InstallerProgress {
            stage: "models_done".to_string(),
            percent: Some(100.0),
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mb_s: None,
            eta_sec: Some(0),
            message: "Python 运行环境与核心模型已全部就绪。".to_string(),
            done: true,
            error: None,
        },
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_zipslip_paths() {
        assert!(is_safe_archive_path(Path::new("acemusic.exe")));
        assert!(is_safe_archive_path(Path::new("bin/acemusic")));
        assert!(!is_safe_archive_path(Path::new("../evil.exe")));
        assert!(!is_safe_archive_path(Path::new("a/../../evil.exe")));
        assert!(!is_safe_archive_path(Path::new("/etc/passwd")));
    }

    #[test]
    fn normalizes_engine_version_strings() {
        assert_eq!(normalize_version("acemusic 0.2.2"), "0.2.2");
        assert_eq!(normalize_version("v0.3.1"), "0.3.1");
        assert_eq!(normalize_version("0.3.1"), "0.3.1");
    }

    #[test]
    fn reconciles_part_cache_across_versions() {
        let dir = std::env::temp_dir().join(format!("ace-part-cache-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let part = dir.join("acemusic-windows-amd64.zip.part");
        let sidecar = part_sha_sidecar_path(&part);
        let expected = format!("{:x}", Sha256::digest(b"hello"));

        // Exact match reuses complete cached archive.
        fs::write(&part, b"hello").unwrap();
        assert!(reconcile_part_cache(&part, &expected));
        assert!(part.is_file());

        // Stale partial from an earlier version is wiped before Range resume.
        fs::write(&part, b"old-partial").unwrap();
        fs::write(&sidecar, "0000000000000000000000000000000000000000000000000000000000000000").unwrap();
        assert!(!reconcile_part_cache(&part, &expected));
        assert!(!part.exists());
        assert_eq!(fs::read_to_string(&sidecar).unwrap(), expected);

        // Partial matching the recorded expected SHA is kept for resume.
        fs::write(&part, b"hel").unwrap();
        assert!(!reconcile_part_cache(&part, &expected));
        assert!(part.is_file());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_setup_progress_lines() {
        let (p, s, e) = parse_progress_line("model.safetensors:  42%|####2     | 1.2G/2.8G [00:18<00:25, 64.5MB/s]");
        assert_eq!(p, Some(42.0));
        assert_eq!(s, Some(64.5));
        assert_eq!(e, Some(25));

        let (p2, s2, e2) = parse_progress_line("Downloading 78.5% at 1.2 GB/s ETA 01:05");
        assert_eq!(p2, Some(78.5));
        assert_eq!(s2, Some(1200.0));
        assert_eq!(e2, Some(65));

        let (p3, s3, e3) = parse_progress_line("Preparing runtime...");
        assert_eq!((p3, s3, e3), (None, None, None));
    }

    #[test]
    fn classifies_proxy_down_vs_hf_blocked() {
        assert_eq!(
            classify_network_diagnosis(true, false, false, Some("proxy connect refused"), Some(false)),
            "proxy_down"
        );
        assert_eq!(
            classify_network_diagnosis(false, true, false, Some("timed out"), Some(true)),
            "hf_blocked_mirror_ok"
        );
        assert_eq!(
            classify_network_diagnosis(false, false, false, Some("timed out"), Some(false)),
            "hf_blocked_mirror_down"
        );
        assert_eq!(
            classify_network_diagnosis(false, false, true, None, None),
            "github_blocked"
        );
        assert_eq!(
            classify_network_diagnosis(true, true, true, None, None),
            "ok"
        );
    }
}
