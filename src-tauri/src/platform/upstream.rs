use sha2::{Digest, Sha256};

use super::{TargetArch, TargetOs};

pub const UPSTREAM_REPO: &str = "ACE-Music/ACE-Music-V1-Flash";
pub const SUPPORTED_ENGINE_VERSION: &str = "v0.4.4";

pub fn engine_release_base_for(version: &str) -> String {
    format!("https://github.com/{UPSTREAM_REPO}/releases/download/{version}")
}

pub fn engine_release_base() -> String {
    engine_release_base_for(SUPPORTED_ENGINE_VERSION)
}

pub fn normalize_engine_version(raw: &str) -> String {
    raw.split_whitespace()
        .find(|tok| tok.trim_start_matches('v').chars().next().is_some_and(|c| c.is_ascii_digit()))
        .unwrap_or(raw)
        .trim()
        .trim_start_matches('v')
        .to_string()
}

pub fn compare_engine_versions(a: &str, b: &str) -> Option<std::cmp::Ordering> {
    let parse = |s: &str| -> Option<Vec<u64>> {
        let norm = normalize_engine_version(s);
        let parts: Vec<u64> = norm
            .split('.')
            .map(|p| p.parse::<u64>().ok())
            .collect::<Option<Vec<_>>>()?;
        (!parts.is_empty()).then_some(parts)
    };
    let va = parse(a)?;
    let vb = parse(b)?;
    let max_len = va.len().max(vb.len());
    for i in 0..max_len {
        let ord = va.get(i).copied().unwrap_or(0).cmp(&vb.get(i).copied().unwrap_or(0));
        if ord != std::cmp::Ordering::Equal {
            return Some(ord);
        }
    }
    Some(std::cmp::Ordering::Equal)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineAsset {
    pub archive_name: &'static str,
    pub sha256_name: &'static str,
    pub binary_name: &'static str,
}

/// Maps current process OS/arch to official ACE-Music release assets (verified against v0.4.4).
pub fn resolve_engine_asset(os: TargetOs, arch: TargetArch) -> Result<EngineAsset, String> {
    match (os, arch) {
        (TargetOs::Windows, TargetArch::X86_64) => Ok(EngineAsset {
            archive_name: "acemusic-windows-amd64.zip",
            sha256_name: "acemusic-windows-amd64.zip.sha256",
            binary_name: "acemusic.exe",
        }),
        (TargetOs::Macos, TargetArch::Aarch64) => Ok(EngineAsset {
            archive_name: "acemusic-darwin-arm64.tar.gz",
            sha256_name: "acemusic-darwin-arm64.tar.gz.sha256",
            binary_name: "acemusic",
        }),
        (TargetOs::Macos, TargetArch::X86_64) => Err(
            "Upstream ACE-Music does not provide prebuilt binaries for Intel macOS (x86_64); Apple Silicon (arm64) is required."
                .to_string(),
        ),
        (TargetOs::Linux, TargetArch::X86_64) => Ok(EngineAsset {
            archive_name: "acemusic-linux-x86_64.tar.gz",
            sha256_name: "acemusic-linux-x86_64.tar.gz.sha256",
            binary_name: "acemusic",
        }),
        _ => Err(format!("Unsupported platform target: {:?} / {:?}", os, arch)),
    }
}

pub fn engine_binary_name(os: TargetOs) -> &'static str {
    match os {
        TargetOs::Windows => "acemusic.exe",
        TargetOs::Macos | TargetOs::Linux => "acemusic",
    }
}

pub fn parse_sha256_manifest(raw: &str) -> Result<String, String> {
    let token = raw
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(token)
    } else {
        Err("Invalid SHA-256 manifest content".to_string())
    }
}

pub fn verify_sha256_bytes(bytes: &[u8], expected_hex: &str) -> Result<(), String> {
    let expected = parse_sha256_manifest(expected_hex)?;
    let actual = format!("{:x}", Sha256::digest(bytes));
    if actual == expected {
        Ok(())
    } else {
        Err(format!("SHA-256 mismatch: expected {expected}, got {actual}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_all_supported_platforms_and_rejects_intel_macos() {
        let win = resolve_engine_asset(TargetOs::Windows, TargetArch::X86_64).unwrap();
        assert_eq!(win.archive_name, "acemusic-windows-amd64.zip");
        assert_eq!(win.binary_name, "acemusic.exe");

        let mac = resolve_engine_asset(TargetOs::Macos, TargetArch::Aarch64).unwrap();
        assert_eq!(mac.archive_name, "acemusic-darwin-arm64.tar.gz");
        assert_eq!(mac.binary_name, "acemusic");

        let linux = resolve_engine_asset(TargetOs::Linux, TargetArch::X86_64).unwrap();
        assert_eq!(linux.archive_name, "acemusic-linux-x86_64.tar.gz");
        assert_eq!(linux.binary_name, "acemusic");

        let err = resolve_engine_asset(TargetOs::Macos, TargetArch::X86_64).unwrap_err();
        assert!(err.contains("Intel macOS"));
    }

    #[test]
    fn verifies_authoritative_sha256() {
        let manifest = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  hello.bin\n";
        assert!(verify_sha256_bytes(b"hello", manifest).is_ok());
        assert!(verify_sha256_bytes(b"world", manifest).is_err());
        assert!(parse_sha256_manifest("not-a-hash").is_err());
    }

    #[test]
    fn pins_release_base_and_compares_versions() {
        assert_eq!(SUPPORTED_ENGINE_VERSION, "v0.4.4");
        assert_eq!(
            engine_release_base(),
            format!("https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/download/{SUPPORTED_ENGINE_VERSION}")
        );
        assert_eq!(
            engine_release_base_for("v0.4.2"),
            "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/download/v0.4.2"
        );
        assert_eq!(normalize_engine_version("acemusic 0.3.2 (ACE Music V1 Flash)"), "0.3.2");
        assert_eq!(normalize_engine_version("v0.3.5"), "0.3.5");
        assert_eq!(compare_engine_versions("0.4.2", "v0.4.4"), Some(std::cmp::Ordering::Less));
        assert_eq!(compare_engine_versions("0.3.2", "v0.3.5"), Some(std::cmp::Ordering::Less));
        assert_eq!(compare_engine_versions("0.3.2", "0.3.10"), Some(std::cmp::Ordering::Less));
        assert_eq!(compare_engine_versions("v0.3.2", "0.3.2"), Some(std::cmp::Ordering::Equal));
        assert_eq!(compare_engine_versions("0.3.6", "0.3.5"), Some(std::cmp::Ordering::Greater));
        assert_eq!(compare_engine_versions("dev", "0.3.2"), None);
    }
}
