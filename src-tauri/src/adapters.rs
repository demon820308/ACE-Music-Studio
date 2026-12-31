//! LoRA / LoKR adapter inspection and `adapter.json` metadata management.
//! Parses `.safetensors` headers before installation to detect adapter format,
//! rank, input width, tensor slots, and model family compatibility.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_HEADER_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AdapterInspection {
    /// `"lora"` or `"lokr"`.
    pub format: String,
    /// Inferred model family: `"flash"`, `"ace-step-1.5"`, `"yue2"`, or `"unknown"`.
    pub family: String,
    pub input_width: Option<u64>,
    pub rank: Option<u64>,
    pub slots: Vec<String>,
    pub tensor_count: usize,
    pub compatible_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AdapterMeta {
    pub id: String,
    pub name: String,
    pub filename: String,
    pub family: String,
    pub format: String,
    #[serde(default)]
    pub input_width: Option<u64>,
    #[serde(default)]
    pub rank: Option<u64>,
    #[serde(default)]
    pub slots: Vec<String>,
    #[serde(default)]
    pub trigger: Option<String>,
    #[serde(default)]
    pub repo_id: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub bytes: u64,
    #[serde(default)]
    pub installed_at: u64,
    #[serde(default)]
    pub compatible_models: Vec<String>,
    #[serde(default)]
    pub legacy: bool,
}

fn tensor_names(header: &Map<String, Value>) -> Vec<&str> {
    header
        .keys()
        .map(String::as_str)
        .filter(|name| *name != "__metadata__")
        .collect()
}

fn tensor_shape(header: &Map<String, Value>, name: &str) -> Vec<u64> {
    header
        .get(name)
        .and_then(|e| e.get("shape"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_u64)
        .collect()
}

fn detect_format(names: &[&str]) -> Result<&'static str, String> {
    let has = |part: &str| names.iter().any(|n| n.contains(part));
    if has(".hada_w") {
        return Err("不支持的适配器格式：LoHa（仅支持 LoRA / LoKR）".to_string());
    }
    if has("lora_magnitude_vector") {
        return Err("不支持的适配器格式：PEFT DoRA（仅支持 LoRA / LoKR）".to_string());
    }
    if has(".lokr_w1") || has(".lokr_w2") {
        return Ok("lokr");
    }
    if has(".lora_A") || has(".lora_down") {
        return Ok("lora");
    }
    Err("未检测到有效的 LoRA / LoKR 适配器张量键".to_string())
}

fn detect_input_width(header: &Map<String, Value>, names: &[&str]) -> Option<u64> {
    let entry_input =
        |n: &str| n.contains("q_proj") || n.contains("gate_proj") || n.contains("up_proj");
    let lora = names
        .iter()
        .filter(|n| (n.contains(".lora_A") || n.contains(".lora_down")) && entry_input(n))
        .find_map(|n| tensor_shape(header, n).get(1).copied());
    lora.or_else(|| {
        names
            .iter()
            .filter(|n| n.ends_with(".lokr_w1") && entry_input(n))
            .find_map(|n| {
                let prefix = &n[..n.len() - ".lokr_w1".len()];
                let first = tensor_shape(header, n);
                let second = [format!("{prefix}.lokr_w2"), format!("{prefix}.lokr_w2_b")]
                    .iter()
                    .map(|other| tensor_shape(header, other))
                    .find(|s| s.len() == 2)?;
                (first.len() == 2).then(|| first[1] * second[1])
            })
    })
}

fn detect_rank(header: &Map<String, Value>, names: &[&str]) -> Option<u64> {
    names
        .iter()
        .filter(|n| n.contains(".lora_A") || n.contains(".lora_down"))
        .find_map(|n| tensor_shape(header, n).first().copied())
}

fn detect_slots(names: &[&str]) -> Vec<String> {
    let mut slots = BTreeSet::new();
    for n in names {
        let lower = n.to_ascii_lowercase();
        if lower.contains("cross_attn") || lower.contains("self_attn") || lower.contains("dit") || lower.contains("transformer") || lower.contains("layers.") || lower.contains("lycoris_layers_") {
            slots.insert("dit".to_string());
        }
        if lower.contains("audio_encoder") {
            slots.insert("audio_encoder".to_string());
        }
        if lower.contains("text_encoder") || lower.contains("embedding") {
            slots.insert("tokenizer".to_string());
        }
        if lower.contains("decoder") && !lower.contains("decoder.layers.") {
            slots.insert("vae".to_string());
        }
        if lower.contains("lm.") || lower.contains("language_model") {
            slots.insert("lm".to_string());
        }
    }
    if slots.is_empty() {
        slots.insert("backbone".to_string());
    }
    slots.into_iter().collect()
}

fn infer_family_and_compat(header: &Map<String, Value>, names: &[&str], input_width: Option<u64>) -> (String, Vec<String>) {
    if let Some(meta) = header.get("__metadata__").and_then(Value::as_object) {
        let joined = meta
            .values()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_lowercase();
        if joined.contains("ace-step-1.5") || joined.contains("acestep-v15") || joined.contains("step15") {
            return ("ace-step-1.5".to_string(), vec!["ace-step-1.5".to_string()]);
        }
        if joined.contains("ace-music-v1-flash") || joined.contains("acemusic-flash") || joined.contains("flash") {
            return ("flash".to_string(), vec!["flash".to_string()]);
        }
        if joined.contains("yue2") || joined.contains("yue-2") {
            return ("yue2".to_string(), vec!["yue2".to_string()]);
        }
    }
    let has_decoder_prefix = names.iter().any(|n| n.starts_with("decoder.layers."));
    if input_width == Some(2560) || has_decoder_prefix {
        return ("ace-step-1.5".to_string(), vec!["ace-step-1.5".to_string()]);
    }
    if input_width == Some(2048) {
        return ("ace-step-1.5".to_string(), vec!["ace-step-1.5".to_string()]);
    }
    ("unknown".to_string(), Vec::new())
}

/// Parses a `.safetensors` header and inspects adapter format, slots, rank, width, and family.
pub fn inspect_safetensors_header(path: &Path) -> Result<AdapterInspection, String> {
    let mut f = fs::File::open(path).map_err(|e| format!("无法读取权重文件：{e}"))?;
    let mut len_buf = [0u8; 8];
    f.read_exact(&mut len_buf)
        .map_err(|_| "safetensors 文件头不完整".to_string())?;
    let hdr_len = u64::from_le_bytes(len_buf);
    if hdr_len == 0 || hdr_len > MAX_HEADER_BYTES {
        return Err("无效的 safetensors 头长度".to_string());
    }
    let mut hdr_buf = vec![0u8; hdr_len as usize];
    f.read_exact(&mut hdr_buf)
        .map_err(|_| "safetensors 头内容被截断".to_string())?;
    let val: Value =
        serde_json::from_slice(&hdr_buf).map_err(|_| "safetensors 头不是有效 JSON".to_string())?;
    let header = val
        .as_object()
        .ok_or_else(|| "safetensors 头格式无效".to_string())?;

    let names = tensor_names(header);
    let format = detect_format(&names)?.to_string();
    let input_width = detect_input_width(header, &names);
    let rank = detect_rank(header, &names);
    let slots = detect_slots(&names);
    let (family, compatible_models) = infer_family_and_compat(header, &names, input_width);

    Ok(AdapterInspection {
        format,
        family,
        input_width,
        rank,
        slots,
        tensor_count: names.len(),
        compatible_models,
    })
}

/// Returns `<stem>.adapter.json` for single `.safetensors` files or `<dir>/adapter.json` for directories.
pub fn adapter_meta_path(weight_path: &Path) -> PathBuf {
    if weight_path.is_dir() {
        return weight_path.join("adapter.json");
    }
    let stem = weight_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("adapter");
    weight_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!("{stem}.adapter.json"))
}

/// Writes `adapter.json` (or `<stem>.adapter.json`) atomically via temp file + fsync + replace.
pub fn write_adapter_meta_atomic(weight_path: &Path, meta: &AdapterMeta) -> Result<PathBuf, String> {
    let dest = adapter_meta_path(weight_path);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建元数据目录失败：{e}"))?;
    }
    let tmp = dest.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(meta).map_err(|e| format!("序列化 adapter.json 失败：{e}"))?;
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("创建临时元数据失败：{e}"))?;
        f.write_all(&data).map_err(|e| format!("写入临时元数据失败：{e}"))?;
        f.sync_all().map_err(|e| format!("刷新临时元数据失败：{e}"))?;
    }
    #[cfg(windows)]
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&tmp, &dest).map_err(|e| format!("保存 adapter.json 失败：{e}"))?;
    Ok(dest)
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Lists installed LoRAs in `loras_dir`, reading sidecar/directory `adapter.json` when available
/// and falling back to read-only header inspection (`legacy = true`) for older `.safetensors`.
pub fn list_installed_adapters(loras_dir: &Path) -> Vec<AdapterMeta> {
    let Ok(entries) = fs::read_dir(loras_dir) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let fname = entry.file_name().to_string_lossy().to_string();
        if fname.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            let meta_path = path.join("adapter.json");
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(meta) = serde_json::from_str::<AdapterMeta>(&raw) {
                    items.push(meta);
                }
            }
            continue;
        }
        if !fname.to_ascii_lowercase().ends_with(".safetensors") {
            continue;
        }
        let meta_path = adapter_meta_path(&path);
        if let Ok(raw) = fs::read_to_string(&meta_path) {
            if let Ok(meta) = serde_json::from_str::<AdapterMeta>(&raw) {
                items.push(meta);
                continue;
            }
        }
        let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&fname)
            .to_string();
        let insp = inspect_safetensors_header(&path).ok();
        items.push(AdapterMeta {
            id: stem.clone(),
            name: stem,
            filename: fname,
            family: insp.as_ref().map(|i| i.family.clone()).unwrap_or_else(|| "unknown".to_string()),
            format: insp.as_ref().map(|i| i.format.clone()).unwrap_or_else(|| "unknown".to_string()),
            input_width: insp.as_ref().and_then(|i| i.input_width),
            rank: insp.as_ref().and_then(|i| i.rank),
            slots: insp.as_ref().map(|i| i.slots.clone()).unwrap_or_default(),
            trigger: None,
            repo_id: None,
            sha256: None,
            bytes,
            installed_at: fs::metadata(&path)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0),
            compatible_models: insp.as_ref().map(|i| i.compatible_models.clone()).unwrap_or_default(),
            legacy: true,
        });
    }
    items.sort_by_key(|a| std::cmp::Reverse(a.installed_at));
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_safetensors(path: &Path, header: Value) {
        let hdr = serde_json::to_vec(&header).unwrap();
        let mut f = fs::File::create(path).unwrap();
        f.write_all(&(hdr.len() as u64).to_le_bytes()).unwrap();
        f.write_all(&hdr).unwrap();
        f.write_all(&[0u8; 8]).unwrap();
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "ace-music-adapters-{}-{}-{}",
            tag,
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn inspects_lora_and_lokr_and_rejects_unsupported_formats() {
        let d = temp_dir("inspect");
        let lora = d.join("style.safetensors");
        write_safetensors(
            &lora,
            serde_json::json!({
                "__metadata__": { "base_model": "ACE-Step/Ace-Step1.5" },
                "decoder.layers.0.cross_attn.k_proj.lora_A.weight": { "dtype": "F32", "shape": [64, 2048], "data_offsets": [0, 0] },
                "decoder.layers.0.cross_attn.q_proj.lora_A.weight": { "dtype": "F32", "shape": [64, 2560], "data_offsets": [0, 0] }
            }),
        );
        let insp = inspect_safetensors_header(&lora).unwrap();
        assert_eq!(insp.format, "lora");
        assert_eq!(insp.input_width, Some(2560));
        assert_eq!(insp.rank, Some(64));
        assert_eq!(insp.family, "ace-step-1.5");
        assert!(insp.slots.contains(&"dit".to_string()));

        let lokr = d.join("lokr.safetensors");
        write_safetensors(
            &lokr,
            serde_json::json!({
                "lycoris_layers_0_self_attn_q_proj.lokr_w1": { "dtype": "F32", "shape": [8, 8], "data_offsets": [0, 0] },
                "lycoris_layers_0_self_attn_q_proj.lokr_w2": { "dtype": "F32", "shape": [256, 256], "data_offsets": [0, 0] }
            }),
        );
        let insp_lokr = inspect_safetensors_header(&lokr).unwrap();
        assert_eq!(insp_lokr.format, "lokr");
        assert_eq!(insp_lokr.input_width, Some(2048));

        let loha = d.join("loha.safetensors");
        write_safetensors(&loha, serde_json::json!({ "x.hada_w1_a": { "dtype": "F32", "shape": [8, 8], "data_offsets": [0, 0] } }));
        assert!(inspect_safetensors_header(&loha).unwrap_err().contains("LoHa"));

        let dora = d.join("dora.safetensors");
        write_safetensors(
            &dora,
            serde_json::json!({
                "x.q_proj.lora_A.weight": { "dtype": "F32", "shape": [8, 8], "data_offsets": [0, 0] },
                "x.q_proj.lora_magnitude_vector": { "dtype": "F32", "shape": [8], "data_offsets": [0, 0] }
            }),
        );
        assert!(inspect_safetensors_header(&dora).unwrap_err().contains("DoRA"));

        let junk = d.join("plain.safetensors");
        write_safetensors(&junk, serde_json::json!({ "decoder.condition_embedder.weight": { "dtype": "F32", "shape": [8, 8], "data_offsets": [0, 0] } }));
        assert!(inspect_safetensors_header(&junk).is_err());

        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn writes_sidecar_adapter_json_and_lists_legacy_files() {
        let d = temp_dir("meta");
        let w1 = d.join("new_style.safetensors");
        write_safetensors(
            &w1,
            serde_json::json!({
                "layers.0.self_attn.q_proj.lora_A.weight": { "dtype": "F32", "shape": [32, 2560], "data_offsets": [0, 0] }
            }),
        );
        let meta = AdapterMeta {
            id: "owner/new-style".to_string(),
            name: "New Style".to_string(),
            filename: "new_style.safetensors".to_string(),
            family: "ace-step-1.5".to_string(),
            format: "lora".to_string(),
            input_width: Some(2560),
            rank: Some(32),
            slots: vec!["dit".to_string()],
            trigger: Some("indie rock".to_string()),
            repo_id: Some("owner/new-style".to_string()),
            sha256: None,
            bytes: 123,
            installed_at: 100,
            compatible_models: vec!["ace-step-1.5".to_string()],
            legacy: false,
        };
        let meta_path = write_adapter_meta_atomic(&w1, &meta).unwrap();
        assert_eq!(meta_path, d.join("new_style.adapter.json"));
        assert!(!meta_path.with_extension("json.tmp").exists());

        let w_legacy = d.join("old_style.safetensors");
        write_safetensors(
            &w_legacy,
            serde_json::json!({
                "layers.0.self_attn.q_proj.lora_down.weight": { "dtype": "F32", "shape": [16, 2048], "data_offsets": [0, 0] }
            }),
        );

        let list = list_installed_adapters(&d);
        assert_eq!(list.len(), 2);
        let new_item = list.iter().find(|x| x.filename == "new_style.safetensors").unwrap();
        assert!(!new_item.legacy);
        assert_eq!(new_item.trigger.as_deref(), Some("indie rock"));
        let old_item = list.iter().find(|x| x.filename == "old_style.safetensors").unwrap();
        assert!(old_item.legacy);
        assert_eq!(old_item.rank, Some(16));

        let _ = fs::remove_dir_all(&d);
    }
}
