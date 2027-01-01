# Ace-Music-Studio 安装与发布指南

本指南说明如何在 **Windows / macOS (Apple Silicon) / Linux** 上安装、运行或从源码构建 Ace-Music-Studio 桌面客户端。

## 1. 平台支持矩阵

| 平台 | 架构 | 发布格式 | 状态 | 说明 |
| --- | --- | --- | --- | --- |
| Windows 10 / 11 | `x86_64` | NSIS `.exe` 安装包 / Portable `.zip` | 支持 | 推荐 NVIDIA 独立显卡（驱动较新） |
| macOS 13+ | `arm64` (Apple Silicon M1–M4) | `.dmg` | 支持 | 使用 Apple 统一内存推理 |
| macOS (Intel) | `x86_64` | — | **不支持** | 上游 `ACE-Music-V1-Flash` 仅发布 `darwin-arm64` 引擎，应用启动时会明确提示 |
| Linux (Ubuntu 22.04+ 等) | `x86_64` | `.AppImage` / `.deb` | 支持 | 需桌面环境 WebKitGTK 4.1 |

## 2. 首次启动与数据目录说明

安装包本身仅包含轻量级桌面壳与增强版 WebUI（约十几 MB），**不包含**约 18 GB+ 的模型权重与运行环境：

1. 首次启动后，应用会自动检测本机是否已有旧版 `ACE-Music` 目录；若无，请点击选择数据目录。
2. 建议选择**非系统盘**且剩余空间 **≥ 40 GB** 的目录（模型 ~18.5 GB + 独立 Python 运行环境 ~8.8 GB + 首次安装缓存 ~11.5 GB；安装完成后可在「设置与维护」中一键清理缓存释放约 11.5 GB）。
3. 应用内支持一键探测网络（自动回退至 GitHub 加速镜像与 ModelScope 魔搭源）、断点续传并强制校验 SHA-256 下载官方引擎、以及自动配置独立运行环境与模型。
4. 启动进入主界面后，随时可通过系统托盘右键菜单 **「设置与环境管理」** 返回设置页，调整代理/端口/显存上限、检查引擎更新、清理缓存或导出脱敏诊断报告。

## 3. 未签名软件首次打开说明

本项目为免费开源分发，未使用商业代码签名或 Apple Developer 公证服务。下载前请先通过 Release 附带的 `SHA256SUMS.txt` 校验文件完整性。

### Windows（SmartScreen 提示）
- 运行 `*-windows-x64-setup.exe` 或 `ACE-Music-Studio.exe` 时，若弹出「Windows 已保护你的电脑」：
  1. 点击 **「更多信息」**。
  2. 点击 **「仍要运行」**。
- NSIS 安装包默认以当前用户模式（`currentUser`）安装，无需管理员权限。

### macOS Apple Silicon（Gatekeeper 提示）
- 打开 `.dmg` 并将 `Ace-Music-Studio.app` 拖入「应用程序」文件夹。
- 首次打开若提示「无法打开，因为无法验证开发者」或「已损坏，无法打开」，请打开「终端」执行：
  ```bash
  xattr -cr "/Applications/Ace-Music-Studio.app"
  ```
- 然后重新从「应用程序」中双击打开即可。

### Linux（AppImage / `.deb`）
- **AppImage**：
  ```bash
  chmod +x ACE-Music-Studio_*_linux-x64.AppImage
  ./ACE-Music-Studio_*_linux-x64.AppImage
  ```
  如 Ubuntu 22.04+ 提示缺少 `libfuse.so.2`，可直接运行：
  ```bash
  ./ACE-Music-Studio_*_linux-x64.AppImage --appimage-extract-and-run
  ```
- **DEB（Debian / Ubuntu）**：
  ```bash
  sudo apt install ./ACE-Music-Studio_*_linux-x64.deb
  ```

## 4. 从源码构建（开发者）

前置工具：Rust 稳定版工具链（`rustup`）、Tauri CLI v2（`cargo install tauri-cli --version "^2" --locked`）。Linux 额外需要 `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev patchelf gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-libav`（GStreamer 插件用于 WebKitGTK 音频播放）。

```bash
# 1. 校验版本号一致性
python3 scripts/check-version-sync.py

# 2. 运行 Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 3. 构建当前平台安装包
cd src-tauri
cargo tauri build
```

## 5. 发布新版本流程（维护者）

1. 同步更新 `src-tauri/Cargo.toml` 与 `src-tauri/tauri.conf.json` 中的 `version`。
2. 运行 `python3 scripts/check-version-sync.py --tag vX.Y.Z` 确认一致。
3. 提交并推送 Tag：`git tag vX.Y.Z && git push origin vX.Y.Z`。
4. GitHub Actions（`.github/workflows/release.yml`）会自动构建三端产物、生成 `SHA256SUMS.txt` 并发布到 GitHub Releases。
