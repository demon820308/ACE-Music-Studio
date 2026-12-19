use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

const RAW_MENU_TEXT: &str = include_str!("menu_text.json");

#[derive(Debug, Clone, Deserialize)]
pub struct TrayText {
    pub tooltip: String,
    pub show: String,
    pub settings: String,
    pub check_update: String,
    pub open_output: String,
    pub quit_keep_service: String,
    pub quit: String,
}

fn catalog() -> &'static HashMap<String, TrayText> {
    static CATALOG: OnceLock<HashMap<String, TrayText>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(RAW_MENU_TEXT).expect("src-tauri/src/menu_text.json must be valid")
    })
}

fn detect_locale() -> &'static str {
    for key in ["ACEMUSIC_LOCALE", "LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(key) {
            let lower = val.to_lowercase();
            if lower.starts_with("zh") {
                return "zh-CN";
            }
            if lower.starts_with("en") {
                return "en-US";
            }
        }
    }
    "zh-CN"
}

pub fn tray_text() -> &'static TrayText {
    let map = catalog();
    let locale = detect_locale();
    map.get(locale)
        .or_else(|| map.get("en-US"))
        .or_else(|| map.get("zh-CN"))
        .expect("menu_text.json must contain at least one locale")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_text_contains_zh_and_en() {
        let map = catalog();
        assert!(map.contains_key("zh-CN"));
        assert!(map.contains_key("en-US"));
        assert!(!map["zh-CN"].show.is_empty());
        assert!(!map["en-US"].show.is_empty());
    }
}
