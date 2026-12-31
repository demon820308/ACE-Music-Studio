//! Signed remote component catalog: verifies Minisign Ed25519 signatures,
//! prevents rollback via monotonic `sequence`, previews updates in `pending`
//! until explicitly applied, and records unknown/invalid entries in `skipped`
//! so older clients remain forward-compatible.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::config::StudioConfig;
use crate::installer;

/// Minisign Ed25519 public keys trusted for remote catalog updates.
pub const PUBLIC_KEYS: &[&str] = &["RWQqR+lY4VV23n54RRkEd33jriF2wvGcfuhb5Id1zbdItC36PobGYJ5i"];
pub const PRODUCT: &str = "ace-music-studio";
pub const URLS: &[&str] = &[
    "https://demon820308.github.io/ACE-Music-Studio/catalog/1/catalog.json",
    "https://raw.githubusercontent.com/demon820308/ACE-Music-Studio/master/docs/catalog/1/catalog.json",
];

const SNAPSHOT_FILE: &str = "catalog.snapshot";
const PREVIOUS_SNAPSHOT_FILE: &str = "catalog.previous.snapshot";
const PREFS_FILE: &str = "catalog-prefs.json";
const MAX_CATALOG_BYTES: usize = 4 * 1024 * 1024;
const REFRESH_TIMEOUT: Duration = Duration::from_secs(30);

const BUILT_IN_JSON: &[u8] = include_bytes!("../../docs/catalog/1/catalog.json");
const BUILT_IN_SIG: &[u8] = include_bytes!("../../docs/catalog/1/catalog.json.sig");

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct CatalogFileEntry {
    pub label: String,
    #[serde(default)]
    pub kind: Option<String>,
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
    pub path: String,
    #[serde(default)]
    pub part: Option<String>,
    #[serde(default)]
    pub mirrors: Vec<String>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct CatalogModelSet {
    pub id: String,
    pub label: BTreeMap<String, String>,
    #[serde(default)]
    pub vram_gb: f64,
    #[serde(default)]
    pub advanced: bool,
    #[serde(default)]
    pub roles: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Catalog {
    pub product: String,
    pub sequence: u64,
    pub published: String,
    pub files: BTreeMap<String, CatalogFileEntry>,
    pub sets: BTreeMap<String, Vec<CatalogModelSet>>,
    #[serde(skip)]
    pub skipped: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RefreshProblem {
    Unreachable,
    NotFound,
    Rejected,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogState {
    pub sequence: u64,
    pub pending_sequence: Option<u64>,
    pub pending_changes: Vec<String>,
    pub published: String,
    pub source: &'static str,
    pub built_in_sequence: u64,
    pub built_in_signed: bool,
    pub files: usize,
    pub sets: usize,
    pub skipped: Vec<String>,
    pub skipped_sequences: Vec<u64>,
    pub checked_at: Option<u64>,
    pub checked_url: Option<String>,
    pub refresh_error: Option<String>,
    pub refresh_problem: Option<RefreshProblem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct CatalogPrefs {
    #[serde(default)]
    skipped_sequences: BTreeSet<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredSnapshot {
    json_b64: String,
    sig_b64: String,
}

#[derive(Clone)]
struct PendingCatalog {
    sequence: u64,
    changes: Vec<String>,
    json: Vec<u8>,
    signature: Vec<u8>,
}

struct LoadedCatalog {
    catalog: Catalog,
    source: &'static str,
}

#[derive(Default)]
struct RefreshMeta {
    checked_at: Option<u64>,
    checked_url: Option<String>,
    refresh_error: Option<String>,
    refresh_problem: Option<RefreshProblem>,
}

pub struct CatalogStore {
    current: RwLock<Option<Arc<LoadedCatalog>>>,
    pending: Mutex<Option<PendingCatalog>>,
    prefs: Mutex<CatalogPrefs>,
    refresh_meta: Mutex<RefreshMeta>,
    built_in_signed: bool,
}

impl Default for CatalogStore {
    fn default() -> Self {
        Self::new()
    }
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_safe_rel_path(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains(':') {
        return false;
    }
    let mut saw_normal = false;
    for comp in Path::new(trimmed).components() {
        match comp {
            std::path::Component::Normal(_) => saw_normal = true,
            _ => return false,
        }
    }
    saw_normal
}

fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败 {}：{e}", parent.display()))?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|s| s.to_str()).unwrap_or("dat")
    ));
    {
        let mut f = fs::File::create(&tmp)
            .map_err(|e| format!("创建临时文件失败 {}：{e}", tmp.display()))?;
        f.write_all(bytes)
            .map_err(|e| format!("写入临时文件失败 {}：{e}", tmp.display()))?;
        f.sync_all()
            .map_err(|e| format!("刷新临时文件失败 {}：{e}", tmp.display()))?;
    }
    #[cfg(windows)]
    if path.exists() {
        // shortcut: tiny window between remove and rename on Windows; upgrade to ReplaceFileW if concurrent writers exist.
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp, path).map_err(|e| format!("原子替换文件失败 {}：{e}", path.display()))
}

fn decode_signature_text(raw: &[u8]) -> Result<String, String> {
    let trimmed = raw.trim_ascii();
    if trimmed.is_empty() {
        return Err("目录签名为空".to_string());
    }
    if let Ok(text) = std::str::from_utf8(trimmed) {
        if text.contains("untrusted comment:") || text.lines().count() >= 2 {
            return Ok(text.to_string());
        }
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|_| "目录签名既不是有效的 minisign 文本也不是 base64".to_string())?;
    String::from_utf8(decoded).map_err(|_| "目录签名 base64 解码后不是有效 UTF-8".to_string())
}

/// Verifies the Minisign Ed25519 signature over `json` using `keys`, then parses the catalog.
pub fn verify_with_keys(json: &[u8], signature: &[u8], keys: &[&str]) -> Result<Catalog, String> {
    if json.len() > MAX_CATALOG_BYTES {
        return Err(format!("目录文件超过 {} 字节上限", MAX_CATALOG_BYTES));
    }
    let sig_text = decode_signature_text(signature)?;
    let sig = minisign_verify::Signature::decode(&sig_text)
        .map_err(|e| format!("解析 minisign 签名失败：{e}"))?;
    let verified = keys.iter().any(|key| {
        minisign_verify::PublicKey::from_base64(key)
            .is_ok_and(|pk| pk.verify(json, &sig, false).is_ok())
    });
    if !verified {
        return Err("目录 Minisign 签名校验不通过".to_string());
    }
    parse_catalog(json)
}

/// Parses catalog JSON, keeping valid entries and recording invalid/unknown ones in `skipped`
/// so newer remote catalogs never crash older clients.
pub fn parse_catalog(json: &[u8]) -> Result<Catalog, String> {
    if json.len() > MAX_CATALOG_BYTES {
        return Err(format!("目录文件超过 {} 字节上限", MAX_CATALOG_BYTES));
    }
    #[derive(Deserialize)]
    struct RawCatalog {
        product: String,
        sequence: u64,
        published: String,
        #[serde(default)]
        files: BTreeMap<String, serde_json::Value>,
        #[serde(default)]
        sets: BTreeMap<String, Vec<serde_json::Value>>,
    }

    let raw: RawCatalog =
        serde_json::from_slice(json).map_err(|e| format!("解析 catalog.json 失败：{e}"))?;
    if raw.product != PRODUCT {
        return Err(format!(
            "目录产品标识不匹配（期望 {PRODUCT}，实际 {}）",
            raw.product
        ));
    }

    let mut skipped = Vec::new();
    let mut files = BTreeMap::new();
    for (id, value) in raw.files {
        let entry = match serde_json::from_value::<CatalogFileEntry>(value) {
            Ok(e) => e,
            Err(e) => {
                skipped.push(format!("file {id}: {e}"));
                continue;
            }
        };
        if !entry.url.starts_with("https://") {
            skipped.push(format!("file {id}: 非 HTTPS 下载地址"));
        } else if !is_valid_sha256(&entry.sha256) {
            skipped.push(format!("file {id}: 缺少有效 SHA-256"));
        } else if !is_safe_rel_path(&entry.path) {
            skipped.push(format!("file {id}: 非法相对路径"));
        } else if entry.mirrors.iter().any(|m| !m.starts_with("https://")) {
            skipped.push(format!("file {id}: 包含非 HTTPS 镜像地址"));
        } else {
            files.insert(id, entry);
        }
    }

    let mut sets = BTreeMap::new();
    for (engine, values) in raw.sets {
        let mut usable = Vec::new();
        for value in values {
            let set = match serde_json::from_value::<CatalogModelSet>(value) {
                Ok(s) => s,
                Err(e) => {
                    skipped.push(format!("set {engine}: {e}"));
                    continue;
                }
            };
            if set.id.trim().is_empty() || set.label.is_empty() {
                skipped.push(format!("set {engine}: 缺少 id 或 label"));
                continue;
            }
            if let Some(missing_file) = set.roles.values().find(|fid| !files.contains_key(*fid)) {
                skipped.push(format!(
                    "set {engine}/{}: 引用的文件 {missing_file} 不可用",
                    set.id
                ));
                continue;
            }
            usable.push(set);
        }
        sets.insert(engine, usable);
    }

    Ok(Catalog {
        product: raw.product,
        sequence: raw.sequence,
        published: raw.published,
        files,
        sets,
        skipped,
    })
}

/// Computes a human-readable diff summary between the active catalog and a candidate update.
pub fn catalog_changes(before: &Catalog, after: &Catalog) -> Vec<String> {
    let mut changes = Vec::new();
    for (id, entry) in &after.files {
        match before.files.get(id) {
            None => changes.push(format!("新增文件：{id} ({})", entry.label)),
            Some(prev) if prev != entry => changes.push(format!("更新文件：{id} ({})", entry.label)),
            _ => {}
        }
    }
    for id in before.files.keys() {
        if !after.files.contains_key(id) {
            changes.push(format!("移除文件：{id}"));
        }
    }
    for (engine, after_sets) in &after.sets {
        let before_sets = before.sets.get(engine);
        for s in after_sets {
            let prev = before_sets.and_then(|list| list.iter().find(|x| x.id == s.id));
            match prev {
                None => changes.push(format!("新增模型组合：{engine}/{}", s.id)),
                Some(p) if p != s => changes.push(format!("更新模型组合：{engine}/{}", s.id)),
                _ => {}
            }
        }
        if let Some(list) = before_sets {
            for p in list {
                if !after_sets.iter().any(|x| x.id == p.id) {
                    changes.push(format!("移除模型组合：{engine}/{}", p.id));
                }
            }
        }
    }
    for skipped in &after.skipped {
        changes.push(format!("兼容性跳过：{skipped}"));
    }
    changes
}

fn built_in_entry() -> &'static (Arc<LoadedCatalog>, bool) {
    static BUILT_IN: OnceLock<(Arc<LoadedCatalog>, bool)> = OnceLock::new();
    BUILT_IN.get_or_init(|| {
        let sig_trimmed = BUILT_IN_SIG.trim_ascii();
        if !sig_trimmed.is_empty() {
            let cat = verify_with_keys(BUILT_IN_JSON, sig_trimmed, PUBLIC_KEYS)
                .expect("built-in catalog signature must be valid");
            (
                Arc::new(LoadedCatalog {
                    catalog: cat,
                    source: "built-in",
                }),
                true,
            )
        } else {
            // shortcut: unsigned built-in seed until user runs minisign -S -s to populate docs/catalog/1/catalog.json.sig.
            let cat = parse_catalog(BUILT_IN_JSON).expect("built-in catalog seed must parse");
            (
                Arc::new(LoadedCatalog {
                    catalog: cat,
                    source: "built-in",
                }),
                false,
            )
        }
    })
}

fn read_verified_snapshot(path: &Path, keys: &[&str]) -> Result<Option<(Catalog, Vec<u8>, Vec<u8>)>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read(path).map_err(|e| format!("读取快照失败 {}：{e}", path.display()))?;
    let snap: StoredSnapshot =
        serde_json::from_slice(&raw).map_err(|e| format!("快照格式损坏：{e}"))?;
    let json = base64::engine::general_purpose::STANDARD
        .decode(snap.json_b64.as_bytes())
        .map_err(|_| "快照 json_b64 无效".to_string())?;
    let sig = base64::engine::general_purpose::STANDARD
        .decode(snap.sig_b64.as_bytes())
        .map_err(|_| "快照 sig_b64 无效".to_string())?;
    let cat = verify_with_keys(&json, &sig, keys)?;
    Ok(Some((cat, json, sig)))
}

fn write_snapshot_atomic(path: &Path, json: &[u8], sig: &[u8]) -> Result<(), String> {
    let snap = StoredSnapshot {
        json_b64: base64::engine::general_purpose::STANDARD.encode(json),
        sig_b64: base64::engine::general_purpose::STANDARD.encode(sig),
    };
    let bytes = serde_json::to_vec(&snap).map_err(|e| format!("序列化目录快照失败：{e}"))?;
    write_bytes_atomic(path, &bytes)
}

fn read_prefs(dir: &Path) -> CatalogPrefs {
    let path = dir.join(PREFS_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_prefs_atomic(dir: &Path, prefs: &CatalogPrefs) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(prefs).map_err(|e| format!("序列化目录偏好失败：{e}"))?;
    write_bytes_atomic(&dir.join(PREFS_FILE), &bytes)
}

pub fn default_catalog_dir() -> PathBuf {
    crate::platform::paths::runtime_config_dir().join("catalog")
}

impl CatalogStore {
    pub fn new() -> Self {
        let (_, signed) = built_in_entry();
        Self {
            current: RwLock::new(None),
            pending: Mutex::new(None),
            prefs: Mutex::new(CatalogPrefs::default()),
            refresh_meta: Mutex::new(RefreshMeta::default()),
            built_in_signed: *signed,
        }
    }

    pub fn current_catalog(&self) -> Catalog {
        self.current_loaded().catalog.clone()
    }

    fn current_loaded(&self) -> Arc<LoadedCatalog> {
        self.current
            .read()
            .unwrap()
            .clone()
            .unwrap_or_else(|| built_in_entry().0.clone())
    }

    pub fn state(&self) -> CatalogState {
        let loaded = self.current_loaded();
        let built_in_seq = built_in_entry().0.catalog.sequence;
        let pending_guard = self.pending.lock().unwrap();
        let (pending_sequence, pending_changes) = match pending_guard.as_ref() {
            Some(p) if p.sequence > loaded.catalog.sequence => (Some(p.sequence), p.changes.clone()),
            _ => (None, Vec::new()),
        };
        drop(pending_guard);
        let prefs = self.prefs.lock().unwrap();
        let meta = self.refresh_meta.lock().unwrap();
        CatalogState {
            sequence: loaded.catalog.sequence,
            pending_sequence,
            pending_changes,
            published: loaded.catalog.published.clone(),
            source: loaded.source,
            built_in_sequence: built_in_seq,
            built_in_signed: self.built_in_signed,
            files: loaded.catalog.files.len(),
            sets: loaded.catalog.sets.values().map(Vec::len).sum(),
            skipped: loaded.catalog.skipped.clone(),
            skipped_sequences: prefs.skipped_sequences.iter().copied().collect(),
            checked_at: meta.checked_at,
            checked_url: meta.checked_url.clone(),
            refresh_error: meta.refresh_error.clone(),
            refresh_problem: meta.refresh_problem,
        }
    }

    /// Loads cached signed snapshots from `dir`. Corrupt snapshots safely fall back to
    /// `catalog.previous.snapshot` (if verified and >= built-in sequence), else built-in.
    pub fn load_cached(&self, dir: &Path) -> Result<(), String> {
        self.load_cached_with_keys(dir, PUBLIC_KEYS)
    }

    fn load_cached_with_keys(&self, dir: &Path, keys: &[&str]) -> Result<(), String> {
        *self.prefs.lock().unwrap() = read_prefs(dir);
        let min_seq = self.current_loaded().catalog.sequence;

        let loaded_cat = match read_verified_snapshot(&dir.join(SNAPSHOT_FILE), keys) {
            Ok(Some((cat, _, _))) => Some(cat),
            Ok(None) | Err(_) => match read_verified_snapshot(&dir.join(PREVIOUS_SNAPSHOT_FILE), keys) {
                Ok(Some((cat, _, _))) => Some(cat),
                Ok(None) | Err(_) => None,
            },
        };

        if let Some(cat) = loaded_cat {
            if cat.sequence >= min_seq {
                *self.current.write().unwrap() = Some(Arc::new(LoadedCatalog {
                    catalog: cat,
                    source: "downloaded",
                }));
            }
        }
        Ok(())
    }

    /// Fetches remote catalog candidates in order, verifies signature, guards against
    /// rollback, and stages newer versions into `pending` without auto-activating.
    pub fn refresh(&self, cfg: &StudioConfig) -> Result<CatalogState, String> {
        let client = installer::build_http_client(cfg.http_proxy.as_deref(), REFRESH_TIMEOUT.as_secs())?;
        let mut failures = Vec::new();
        let mut saw_not_found = true;
        let mut saw_rejected = false;

        for &url in URLS {
            let sig_url = format!("{url}.sig");
            let json_resp = match client.get(url).timeout(REFRESH_TIMEOUT).send() {
                Ok(r) if r.status().as_u16() == 404 => {
                    failures.push(format!("{url}: HTTP 404"));
                    continue;
                }
                Ok(r) if r.status().is_success() => r,
                Ok(r) => {
                    saw_not_found = false;
                    failures.push(format!("{url}: HTTP {}", r.status()));
                    continue;
                }
                Err(e) => {
                    saw_not_found = false;
                    failures.push(format!("{url}: {e}"));
                    continue;
                }
            };
            let json_bytes = match json_resp.bytes() {
                Ok(b) if b.len() <= MAX_CATALOG_BYTES => b.to_vec(),
                Ok(_) => {
                    saw_not_found = false;
                    saw_rejected = true;
                    failures.push(format!("{url}: 超过 {MAX_CATALOG_BYTES} 字节上限"));
                    continue;
                }
                Err(e) => {
                    saw_not_found = false;
                    failures.push(format!("{url}: 读取失败 {e}"));
                    continue;
                }
            };
            let sig_bytes = match client.get(&sig_url).timeout(REFRESH_TIMEOUT).send() {
                Ok(r) if r.status().is_success() => match r.bytes() {
                    Ok(b) => b.to_vec(),
                    Err(e) => {
                        saw_not_found = false;
                        failures.push(format!("{sig_url}: 读取签名失败 {e}"));
                        continue;
                    }
                },
                Ok(r) if r.status().as_u16() == 404 => {
                    failures.push(format!("{sig_url}: HTTP 404"));
                    continue;
                }
                Ok(r) => {
                    saw_not_found = false;
                    failures.push(format!("{sig_url}: HTTP {}", r.status()));
                    continue;
                }
                Err(e) => {
                    saw_not_found = false;
                    failures.push(format!("{sig_url}: {e}"));
                    continue;
                }
            };

            match self.ingest_remote(url, &json_bytes, &sig_bytes, PUBLIC_KEYS) {
                Ok(()) => return Ok(self.state()),
                Err(err) => {
                    saw_not_found = false;
                    saw_rejected = true;
                    failures.push(format!("{url}: {err}"));
                }
            }
        }

        let problem = if saw_rejected {
            RefreshProblem::Rejected
        } else if saw_not_found {
            RefreshProblem::NotFound
        } else {
            RefreshProblem::Unreachable
        };
        let msg = format!("远端目录更新不可用：{}", failures.join("；"));
        {
            let mut meta = self.refresh_meta.lock().unwrap();
            meta.checked_at = Some(now_unix_secs());
            meta.refresh_error = Some(msg.clone());
            meta.refresh_problem = Some(problem);
        }
        Err(msg)
    }

    fn ingest_remote(
        &self,
        url: &str,
        json_bytes: &[u8],
        sig_bytes: &[u8],
        keys: &[&str],
    ) -> Result<(), String> {
        let candidate = verify_with_keys(json_bytes, sig_bytes, keys)?;
        let active = self.current_loaded();
        if candidate.sequence < active.catalog.sequence {
            return Err(format!(
                "拒绝回滚：远端目录版本 {} 低于当前版本 {}",
                candidate.sequence, active.catalog.sequence
            ));
        }

        {
            let mut meta = self.refresh_meta.lock().unwrap();
            meta.checked_at = Some(now_unix_secs());
            meta.checked_url = Some(url.to_string());
            meta.refresh_error = None;
            meta.refresh_problem = None;
        }

        if candidate.sequence == active.catalog.sequence {
            return Ok(());
        }

        if self.prefs.lock().unwrap().skipped_sequences.contains(&candidate.sequence) {
            return Ok(());
        }

        let mut pending = self.pending.lock().unwrap();
        if pending.as_ref().is_none_or(|p| p.sequence < candidate.sequence) {
            let changes = catalog_changes(&active.catalog, &candidate);
            *pending = Some(PendingCatalog {
                sequence: candidate.sequence,
                changes,
                json: json_bytes.to_vec(),
                signature: sig_bytes.to_vec(),
            });
        }
        Ok(())
    }

    /// Explicitly applies a staged pending catalog update after re-verifying its signature.
    pub fn accept_pending(&self, sequence: u64, dir: &Path) -> Result<CatalogState, String> {
        self.accept_pending_with_keys(sequence, dir, PUBLIC_KEYS)
    }

    fn accept_pending_with_keys(
        &self,
        sequence: u64,
        dir: &Path,
        keys: &[&str],
    ) -> Result<CatalogState, String> {
        let pending = self
            .pending
            .lock()
            .unwrap()
            .as_ref()
            .filter(|p| p.sequence == sequence)
            .cloned()
            .ok_or_else(|| format!("未找到待应用的目录版本 {sequence}，请先刷新目录"))?;
        let verified = verify_with_keys(&pending.json, &pending.signature, keys)?;
        let active_seq = self.current_loaded().catalog.sequence;
        if verified.sequence <= active_seq {
            return Err(format!(
                "拒绝回滚：待应用版本 {} 不高于当前版本 {}",
                verified.sequence, active_seq
            ));
        }

        fs::create_dir_all(dir).map_err(|e| format!("创建目录缓存文件夹失败：{e}"))?;
        let snap_path = dir.join(SNAPSHOT_FILE);
        if snap_path.is_file() {
            if let Ok(prev_bytes) = fs::read(&snap_path) {
                let _ = write_bytes_atomic(&dir.join(PREVIOUS_SNAPSHOT_FILE), &prev_bytes);
            }
        }
        write_snapshot_atomic(&snap_path, &pending.json, &pending.signature)?;

        *self.current.write().unwrap() = Some(Arc::new(LoadedCatalog {
            catalog: verified,
            source: "downloaded",
        }));
        {
            let mut p = self.pending.lock().unwrap();
            if p.as_ref().is_some_and(|x| x.sequence == sequence) {
                *p = None;
            }
        }
        Ok(self.state())
    }

    /// Marks an anomalous remote sequence as skipped so refreshes ignore it.
    pub fn skip_sequence(&self, sequence: u64, dir: &Path) -> Result<CatalogState, String> {
        {
            let mut prefs = self.prefs.lock().unwrap();
            prefs.skipped_sequences.insert(sequence);
            write_prefs_atomic(dir, &prefs)?;
        }
        {
            let mut p = self.pending.lock().unwrap();
            if p.as_ref().is_some_and(|x| x.sequence == sequence) {
                *p = None;
            }
        }
        Ok(self.state())
    }

    /// Clears downloaded snapshots and falls back to the built-in seed catalog.
    pub fn reset_to_builtin(&self, dir: &Path) -> Result<CatalogState, String> {
        for name in [SNAPSHOT_FILE, PREVIOUS_SNAPSHOT_FILE] {
            let p = dir.join(name);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
        *self.pending.lock().unwrap() = None;
        *self.current.write().unwrap() = None;
        {
            let mut meta = self.refresh_meta.lock().unwrap();
            meta.refresh_error = None;
            meta.refresh_problem = None;
        }
        Ok(self.state())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_PUB: &str = "RWTYPPkRq5zodwoKtp7/7JPtcX4j+WzpiRy69vv2fJvBOptvMNZkO/Yh";
    const C1_JSON: &str = r#"{"product":"ace-music-studio","sequence":1,"published":"2026-12-01","files":{"demo":{"label":"Demo","url":"https://example.com/demo.bin","bytes":10,"sha256":"0000000000000000000000000000000000000000000000000000000000000000","path":"models/demo.bin"}},"sets":{"flash":[{"id":"default","label":{"zh":"默认","en":"Default"},"vram_gb":8.0,"advanced":false,"roles":{"backbone":"demo"}}]}}"#;
    const C1_SIG: &str = "untrusted comment: signature from minisign secret key\nRUTYPPkRq5zodyijFA1FYE4kK+OTmiUEJbnCEe9RUXH/HHeOg1w0Y6vbCpNfJmSBJyZJ2gNjkKJuQqYi9HiBHs2+s30GUmwUbQg=\ntrusted comment: timestamp:1798697262\tfile:c1.json\thashed\nGtuDQhD8JaXiJLnl55I+jZOWv0tvwpUXkO8AeK3kZA02iOxn4rGde03ZhG7TT2s8sBVazeYl3aI/u1Yrp24xCQ==\n";
    const C2_JSON: &str = r#"{"product":"ace-music-studio","sequence":2,"published":"2026-12-31","files":{"demo":{"label":"Demo v2","url":"https://example.com/demo-v2.bin","bytes":20,"sha256":"1111111111111111111111111111111111111111111111111111111111111111","path":"models/demo.bin"},"extra":{"label":"Extra","url":"https://example.com/extra.bin","bytes":30,"sha256":"2222222222222222222222222222222222222222222222222222222222222222","path":"models/extra.bin"},"bad_http":{"label":"Bad","url":"http://insecure.example.com/x.bin","bytes":5,"sha256":"3333333333333333333333333333333333333333333333333333333333333333","path":"models/x.bin"}},"sets":{"flash":[{"id":"default","label":{"zh":"默认","en":"Default"},"vram_gb":8.0,"advanced":false,"roles":{"backbone":"demo"}},{"id":"broken","label":{"zh":"坏条目","en":"Broken"},"vram_gb":0.0,"advanced":false,"roles":{"backbone":"missing"}}]}}"#;
    const C2_SIG: &str = "untrusted comment: signature from minisign secret key\nRUTYPPkRq5zod7z6JfAt3QEvHtXHjdVDgeztOWt65uDEw7X7Xtwn0A0FvC6WjEvu34z7hEQGqroXwTwXYMt8oa83PTOoPbXJHQU=\ntrusted comment: timestamp:1798697262\tfile:c2.json\thashed\nFW9RKXfxLOJ48/M1eEGRgFBQl24rLOgBjp1ghZCMrkw+XCqKPRs61Vy490Sx4cr/+eFEIZ0WHabYc0TjzZ4aDA==\n";

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ace-music-catalog-{}-{}-{}",
            tag,
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn verifies_minisign_and_skips_invalid_entries() {
        let c1 = verify_with_keys(C1_JSON.as_bytes(), C1_SIG.as_bytes(), &[TEST_PUB]).unwrap();
        assert_eq!(c1.sequence, 1);
        assert_eq!(c1.files.len(), 1);
        assert!(c1.skipped.is_empty());

        // Base64-wrapped signature also accepted.
        let b64_sig = base64::engine::general_purpose::STANDARD.encode(C1_SIG.as_bytes());
        assert!(verify_with_keys(C1_JSON.as_bytes(), b64_sig.as_bytes(), &[TEST_PUB]).is_ok());

        // Tampered JSON & wrong key rejected.
        let tampered = C1_JSON.replace("Demo", "Evil");
        assert!(verify_with_keys(tampered.as_bytes(), C1_SIG.as_bytes(), &[TEST_PUB]).is_err());
        assert!(verify_with_keys(C1_JSON.as_bytes(), C1_SIG.as_bytes(), PUBLIC_KEYS).is_err());

        // Oversized catalog rejected.
        let big = vec![b' '; MAX_CATALOG_BYTES + 1];
        assert!(verify_with_keys(&big, C1_SIG.as_bytes(), &[TEST_PUB]).is_err());

        // Forward compatibility: invalid file (non-HTTPS) and set referencing missing file land in `skipped`.
        let c2 = verify_with_keys(C2_JSON.as_bytes(), C2_SIG.as_bytes(), &[TEST_PUB]).unwrap();
        assert_eq!(c2.sequence, 2);
        assert_eq!(c2.files.len(), 2);
        assert_eq!(c2.sets["flash"].len(), 1);
        assert!(c2.skipped.iter().any(|s| s.contains("bad_http")));
        assert!(c2.skipped.iter().any(|s| s.contains("broken")));
    }

    #[test]
    fn stages_pending_prevents_rollback_skips_and_resets() {
        let dir = temp_dir("flow");
        let store = CatalogStore::new();

        // Refresh stages sequence 2 without auto-activating.
        store
            .ingest_remote("https://example.com/1.json", C2_JSON.as_bytes(), C2_SIG.as_bytes(), &[TEST_PUB])
            .unwrap();
        let st = store.state();
        assert_eq!(st.sequence, 1);
        assert_eq!(st.pending_sequence, Some(2));
        assert!(!st.pending_changes.is_empty());

        // Explicit apply activates sequence 2 and persists snapshot.
        let applied = store.accept_pending_with_keys(2, &dir, &[TEST_PUB]).unwrap();
        assert_eq!(applied.sequence, 2);
        assert_eq!(applied.source, "downloaded");
        assert_eq!(applied.pending_sequence, None);

        // Rollback to sequence 1 is rejected.
        let err = store.ingest_remote("https://example.com/old.json", C1_JSON.as_bytes(), C1_SIG.as_bytes(), &[TEST_PUB]);
        assert!(err.is_err());
        assert_eq!(store.state().sequence, 2);

        // Corrupt snapshot falls back to previous or stays safe on reload.
        fs::write(dir.join(SNAPSHOT_FILE), b"corrupt").unwrap();
        let reloaded = CatalogStore::new();
        reloaded.load_cached_with_keys(&dir, &[TEST_PUB]).unwrap();
        assert_eq!(reloaded.state().sequence, 1);

        // Skip sequence prevents staging it again.
        let after_skip = reloaded.skip_sequence(2, &dir).unwrap();
        assert!(after_skip.skipped_sequences.contains(&2));
        reloaded
            .ingest_remote("https://example.com/2.json", C2_JSON.as_bytes(), C2_SIG.as_bytes(), &[TEST_PUB])
            .unwrap();
        assert_eq!(reloaded.state().pending_sequence, None);

        // Reset restores built-in seed and removes snapshot files.
        let reset = store.reset_to_builtin(&dir).unwrap();
        assert_eq!(reset.source, "built-in");
        assert!(!dir.join(SNAPSHOT_FILE).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn built_in_seed_parses_cleanly() {
        let cat = parse_catalog(BUILT_IN_JSON).unwrap();
        assert_eq!(cat.product, PRODUCT);
        assert!(cat.sequence >= 1);
        assert!(!cat.files.is_empty());
        assert!(cat.skipped.is_empty());
    }

    #[test]
    fn skips_unsafe_paths_and_non_https_mirrors() {
        let sha = "0".repeat(64);
        let raw = format!(
            r#"{{
                "product": "{PRODUCT}",
                "sequence": 9,
                "published": "2026-12-31",
                "files": {{
                    "ok": {{"label":"OK","url":"https://example.com/ok.gguf","bytes":1,"sha256":"{sha}","path":"models/ok.gguf","mirrors":["https://mirror.example.com/ok.gguf"]}},
                    "dotdot": {{"label":"Bad","url":"https://example.com/a.gguf","bytes":1,"sha256":"{sha}","path":"../escape.gguf"}},
                    "abs": {{"label":"Bad","url":"https://example.com/b.gguf","bytes":1,"sha256":"{sha}","path":"/abs/path.gguf"}},
                    "win": {{"label":"Bad","url":"https://example.com/c.gguf","bytes":1,"sha256":"{sha}","path":"C:\\win.gguf"}},
                    "http_mirror": {{"label":"Bad","url":"https://example.com/d.gguf","bytes":1,"sha256":"{sha}","path":"models/d.gguf","mirrors":["http://insecure.example.com/d.gguf"]}}
                }},
                "sets": {{}}
            }}"#
        );
        let cat = parse_catalog(raw.as_bytes()).unwrap();
        assert_eq!(cat.files.len(), 1);
        assert!(cat.files.contains_key("ok"));
        for bad in ["dotdot", "abs", "win", "http_mirror"] {
            assert!(
                cat.skipped.iter().any(|s| s.contains(bad)),
                "expected {bad} in skipped: {:?}",
                cat.skipped
            );
        }
    }
}
