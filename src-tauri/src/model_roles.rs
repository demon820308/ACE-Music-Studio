//! Role-based shared asset tracking and delete protection for Model Hub.
//! Single source of truth for both UI (`shared_by` / `protected` / `delete_reason`)
//! and backend (`ModelHubManager::delete_item`).

use serde::Serialize;
use std::path::Path;

use crate::config::StudioConfig;
use crate::model_hub::HubMainModel;
use crate::supervisor;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetRole {
    Backbone,
    Vae,
    Tokenizer,
    Lm,
    Drafter,
    Addon,
}

impl AssetRole {
    pub fn as_str(self) -> &'static str {
        match self {
            AssetRole::Backbone => "backbone",
            AssetRole::Vae => "vae",
            AssetRole::Tokenizer => "tokenizer",
            AssetRole::Lm => "lm",
            AssetRole::Drafter => "drafter",
            AssetRole::Addon => "addon",
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct RoleAssetRef {
    pub asset_id: String,
    pub role: AssetRole,
    pub rel_path: String,
    pub used_by: Vec<String>,
    pub installed: bool,
}

fn is_audio_encoder_installed(models_dir: &Path) -> bool {
    let ae = models_dir.join("audio-encoder");
    ae.join("hissyfilter").join("hissyfilter.safetensors").is_file()
        && ae.join("ms2").join("ms2_latent_encoder.safetensors").is_file()
}

/// Builds the canonical role-based reference graph for all generation models and addons.
pub fn build_role_refs(models_dir: &Path, generation: &[HubMainModel]) -> Vec<RoleAssetRef> {
    let mut refs = Vec::new();
    let ae_installed = is_audio_encoder_installed(models_dir);

    if let Some(flash) = generation.iter().find(|m| m.id == "flash") {
        refs.push(RoleAssetRef {
            asset_id: "flash:dit".to_string(),
            role: AssetRole::Backbone,
            rel_path: "dit".to_string(),
            used_by: vec!["flash".to_string()],
            installed: models_dir.join("dit").join("weights.safetensors").is_file(),
        });
        refs.push(RoleAssetRef {
            asset_id: "flash:decoder".to_string(),
            role: AssetRole::Vae,
            rel_path: "decoder".to_string(),
            used_by: vec!["flash".to_string()],
            installed: models_dir.join("decoder").join("weights.safetensors").is_file(),
        });
        for s in &flash.sub_items {
            if s.group == "precision" {
                let mut users = vec!["flash".to_string()];
                if s.id == "bf16" && ae_installed {
                    users.push("audio-encoder".to_string());
                }
                refs.push(RoleAssetRef {
                    asset_id: format!("precision:{}", s.id),
                    role: AssetRole::Lm,
                    rel_path: match s.id.as_str() {
                        "bf16" => "lm",
                        "mxfp8" => "lm-mxfp8",
                        "fp8" => "lm-fp8",
                        "int8" => "lm-int8",
                        "int4" => "lm-int4",
                        _ => "lm",
                    }
                    .to_string(),
                    used_by: users,
                    installed: s.installed,
                });
            } else if s.group == "drafter" {
                refs.push(RoleAssetRef {
                    asset_id: "drafter:drafter".to_string(),
                    role: AssetRole::Drafter,
                    rel_path: "drafter".to_string(),
                    used_by: vec!["flash".to_string()],
                    installed: s.installed,
                });
            }
        }
    }

    if let Some(step15) = generation.iter().find(|m| m.id == "ace-step-1.5") {
        let installed_parts: Vec<String> = step15
            .sub_items
            .iter()
            .filter(|s| s.group != "shared" && s.installed)
            .map(|s| format!("ace-step-1.5/{}", s.id))
            .collect();
        for s in &step15.sub_items {
            let (role, used_by, rel_path) = match s.group.as_str() {
                "shared" => (
                    AssetRole::Tokenizer,
                    installed_parts.clone(),
                    "step15/Qwen3-Embedding-0.6B",
                ),
                "step_lm" => (
                    AssetRole::Lm,
                    vec!["ace-step-1.5".to_string()],
                    if s.id == "lm-0.6B" {
                        "step15/acestep-5Hz-lm-0.6B"
                    } else {
                        "step15/acestep-5Hz-lm-4B"
                    },
                ),
                "step_vae" => (
                    AssetRole::Vae,
                    vec!["ace-step-1.5".to_string()],
                    if s.id == "vae-official" {
                        "step15/vae"
                    } else {
                        "step15/scragvae"
                    },
                ),
                "step_dit" => (
                    AssetRole::Backbone,
                    vec!["ace-step-1.5".to_string()],
                    match s.id.as_str() {
                        "dit-sft" => "step15/acestep-v15-sft",
                        "dit-turbo" => "step15/acestep-v15-turbo",
                        "dit-xl-sft" => "step15/acestep-v15-xl-sft-diffusers",
                        _ => "step15/acestep-v15-xl-turbo",
                    },
                ),
                _ => continue,
            };
            refs.push(RoleAssetRef {
                asset_id: format!("step15_part:{}", s.id),
                role,
                rel_path: rel_path.to_string(),
                used_by,
                installed: s.installed,
            });
        }
    }

    for id in ["yue2", "ace-step-1.0"] {
        if let Some(m) = generation.iter().find(|x| x.id == id) {
            refs.push(RoleAssetRef {
                asset_id: format!("generation:{id}"),
                role: AssetRole::Backbone,
                rel_path: if id == "yue2" { "yue2" } else { "step10" }.to_string(),
                used_by: vec![id.to_string()],
                installed: m.installed,
            });
        }
    }

    refs
}

/// Returns the list of dependents that share a given asset (excluding its own primary model when appropriate).
pub fn shared_by_for(asset_id: &str, refs: &[RoleAssetRef]) -> Vec<String> {
    refs.iter()
        .find(|r| r.asset_id == asset_id)
        .map(|r| r.used_by.clone())
        .unwrap_or_default()
}

/// Single delete-guard policy shared by UI hints and `ModelHubManager::delete_item`.
pub fn check_delete_guard(
    kind: &str,
    id: &str,
    active_model: &str,
    cfg: &StudioConfig,
    models_dir: &Path,
    refs: &[RoleAssetRef],
) -> Result<(), String> {
    match kind {
        "precision" => {
            if id == "bf16" {
                if let Some(r) = refs.iter().find(|r| r.asset_id == "precision:bf16") {
                    if r.used_by.iter().any(|u| u == "audio-encoder") {
                        return Err(
                            "Flash BF16 语言模型正被扩展「audio-encoder」共享引用，请先卸载该扩展后再删除"
                                .to_string(),
                        );
                    }
                }
            }
            if active_model == "flash" {
                if cfg.lm_precision.as_deref() == Some(id) {
                    return Err("不能删除当前正在启用的语言模型精度，请先切换到其他精度".to_string());
                }
                let installed_count = supervisor::inspect_lm_precisions(models_dir)
                    .into_iter()
                    .filter(|p| p.installed)
                    .count();
                if installed_count <= 1 {
                    return Err("不能删除 Flash 唯一已安装的语言模型精度".to_string());
                }
            }
            Ok(())
        }
        "generation" => {
            if id == active_model {
                return Err("不能删除当前正在使用的生成模型，请先切换到其他模型".to_string());
            }
            if id == "flash" {
                return Err(
                    "ACE Music V1 Flash 为默认底座模型，请按需清理其不用的量化精度目录".to_string(),
                );
            }
            Ok(())
        }
        "step15_part" => {
            if id == "shared" {
                if let Some(r) = refs.iter().find(|r| r.asset_id == "step15_part:shared") {
                    if !r.used_by.is_empty() {
                        return Err(format!(
                            "共享分词/编码器 Qwen3-Embedding-0.6B 正被以下组件引用：{}，请先卸载它们",
                            r.used_by.join("、")
                        ));
                    }
                }
                return Ok(());
            }
            if active_model == "ace-step-1.5" {
                return Err("当前正在使用 ACE-Step 1.5，请先切换到其他模型后再删除其子组件".to_string());
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model_hub::HubSubItem;
    use std::fs;

    fn sub(id: &str, group: &str, installed: bool) -> HubSubItem {
        HubSubItem {
            id: id.to_string(),
            group: group.to_string(),
            label: id.to_string(),
            installed,
            size_bytes: 0,
            approx_download_bytes: 0,
            license: None,
            note: None,
            role: None,
            advanced: false,
            shared_by: Vec::new(),
            protected: false,
            delete_reason: None,
        }
    }

    fn model(id: &str, installed: bool, subs: Vec<HubSubItem>) -> HubMainModel {
        HubMainModel {
            id: id.to_string(),
            label: id.to_string(),
            installed,
            active: false,
            size_bytes: 0,
            scene_group: "vocals".to_string(),
            advanced: false,
            protected: false,
            delete_reason: None,
            sub_items: subs,
        }
    }

    #[test]
    fn protects_shared_tokenizer_and_bf16_addon_dependency() {
        let dir = std::env::temp_dir().join(format!("ace-music-roles-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("audio-encoder").join("hissyfilter")).unwrap();
        fs::create_dir_all(dir.join("audio-encoder").join("ms2")).unwrap();
        fs::write(dir.join("audio-encoder").join("hissyfilter").join("hissyfilter.safetensors"), b"x").unwrap();
        fs::write(dir.join("audio-encoder").join("ms2").join("ms2_latent_encoder.safetensors"), b"x").unwrap();

        let gen = vec![
            model("flash", true, vec![sub("bf16", "precision", true), sub("int8", "precision", true)]),
            model("ace-step-1.5", true, vec![sub("shared", "shared", true), sub("dit-sft", "step_dit", true)]),
        ];
        let refs = build_role_refs(&dir, &gen);
        let cfg = StudioConfig::default();

        // BF16 protected while audio-encoder addon is installed.
        let bf16_err = check_delete_guard("precision", "bf16", "yue2", &cfg, &dir, &refs).unwrap_err();
        assert!(bf16_err.contains("audio-encoder"));

        // Shared tokenizer protected while Step 1.5 DiT is installed.
        let tok_err = check_delete_guard("step15_part", "shared", "yue2", &cfg, &dir, &refs).unwrap_err();
        assert!(tok_err.contains("dit-sft"));

        // Removing addon unblocks BF16 deletion when another precision exists.
        fs::remove_dir_all(dir.join("audio-encoder")).unwrap();
        let refs_after = build_role_refs(&dir, &gen);
        assert!(check_delete_guard("precision", "bf16", "yue2", &cfg, &dir, &refs_after).is_ok());

        // Removing all Step 1.5 parts unblocks shared tokenizer deletion.
        let gen_empty = vec![model("ace-step-1.5", false, vec![sub("shared", "shared", true)])];
        let refs_empty = build_role_refs(&dir, &gen_empty);
        assert!(check_delete_guard("step15_part", "shared", "yue2", &cfg, &dir, &refs_empty).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }
}
