<div align="center">

# ACE Music Studio

**跨平台本地 AI 音乐工作站（Tauri v2 桌面端 + 增强版 WebUI）**

基于 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) 推理引擎构建的开源本地 AI 音乐创作与编曲工作室。  
开箱即用的环境管理、钢琴卷帘旋律编辑器、分轨与歌词对齐、本地/云端 LLM 创作助手，全部数据与模型本地隔离运行。

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20(Apple%20Silicon)%20%7C%20Linux-blue?style=flat-square)](docs/INSTALL.md)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](src-tauri/tauri.conf.json)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?style=flat-square&logo=rust&logoColor=white)](src-tauri/Cargo.toml)
[![CI](https://img.shields.io/github/actions/workflow/status/demon820308/ACE-Music-Studio/ci.yml?style=flat-square&label=CI)](.github/workflows/ci.yml)

[安装指南](docs/INSTALL.md) · [核心特性](#-核心特性) · [快速开始](#-快速开始) · [架构与目录](#-项目结构) · [从源码构建](#-从源码构建)

<br />

<img src="docs/assets/studio-preview.jpg" alt="ACE Music Studio 桌面端界面预览" width="100%" />

</div>

---

> **免责与开源声明**  
> 本仓库与桌面安装包仅包含轻量级桌面壳与增强版 WebUI，**不包含**官方引擎二进制文件与任何模型权重。首次运行时由客户端直接从官方 GitHub Releases（强制 SHA-256 校验）与 Hugging Face / 魔搭（ModelScope）拉取至您指定的数据目录，全部运行环境与缓存均隔离在该目录内，不污染系统环境。

---

## ✨ 核心特性

### 1. 跨平台原生桌面客户端（Tauri v2 + Rust）
- **三端原生支持**：提供 **Windows x64**（NSIS 安装包 / 绿色便携版）、**macOS Apple Silicon `arm64`**（`.dmg`）与 **Linux x64**（`.AppImage` / `.deb`）。*(注：不支持 Intel Mac `x86_64`，因上游引擎仅发布 `darwin-arm64`)*
- **自定义隔离数据目录**：首次启动引导选择模型与作品存储位置（建议非系统盘 ≥ 40 GB），并自动检测继承已有旧版 `ACE-Music` 工作区。
- **智能网络探测与镜像回退**：内置网络环境探测，支持 GitHub 加速与 ModelScope 魔搭源自动切换、断点续传与强制 SHA-256 完整性校验。
- **量化与显存管理**：支持 `auto` / `int8` / `int4` / `fp8` / `bf16` 量化精度选择，系统托盘提供 **「设置与环境管理」**、一键清理 `uv-cache`（可释放约 11.5 GB 空间）、脱敏诊断导出与彻底退出释放显存。

### 2. 专业级增强 WebUI 创作工作台
- **零依赖反向代理服务**（[`ui/server.py`](ui/server.py)）：单进程 Python HTTP + 反向代理（默认 `127.0.0.1:23766` → 引擎 `127.0.0.1:23765`），原生支持 `mp3` / `wav` / `flac` / `ogg` / `m4a` Range 分片流式播放与按需转码。
- **钢琴卷帘旋律与和弦编辑器**（[`ui/melody-editor.js`](ui/melody-editor.js)）：
  - 无损 ABC 记谱法解析与双向序列化
  - 内置 Web Audio 合成器（人声 / 乐器 / 和弦伴奏 / 节拍器）
  - 支持 QWERTY 键盘与 Web MIDI 外接键盘实时录音
- **乐谱导入转换**（[`ui/score-import.js`](ui/score-import.js)）：零第三方依赖将 MIDI（`.mid` / `.midi`）与 MusicXML（`.xml` / `.musicxml`）直接转换为可编辑的 ABC 旋律。
- **多模型 AI 创作助手**（[`ui/llm_assistant.py`](ui/llm_assistant.py)）：支持配置多个 Profile，接入 **Ollama（本地）**、**OpenAI** 与 **Anthropic**，辅助作词、编曲结构规划与提示词优化（API Key 本地脱敏存储）。
- **分轨与歌词对齐**：集成多音轨分离（[`ui/separate_stems.py`](ui/separate_stems.py)，支持 `vocals` / `instrumental` / `drums` / `bass` / `other`）与歌词时间戳对齐（[`ui/align_lyrics.py`](ui/align_lyrics.py)），支持 LoRA 挂载与 SheetSage2 / MERT 扒谱翻唱。

---

## 💻 平台支持矩阵

| 平台 | 架构 | 发布格式 | 状态 | 说明 |
| --- | --- | --- | --- | --- |
| Windows 10 / 11 | `x86_64` | NSIS `.exe` / Portable `.zip` | ✅ 支持 | 推荐 NVIDIA 独立显卡 |
| macOS 13+ | `arm64` (M1–M4) | `.dmg` | ✅ 支持 | 使用 Apple 统一内存推理 |
| macOS (Intel) | `x86_64` | — | ❌ 不支持 | 上游引擎未提供 `x86_64` 构建 |
| Linux (Ubuntu 22.04+ 等) | `x86_64` | `.AppImage` / `.deb` | ✅ 支持 | 需桌面环境 WebKitGTK 4.1 |

---

## 🚀 快速开始

### 方式一：桌面客户端（推荐）

1. 前往 [GitHub Releases](https://github.com/demon820308/ACE-Music-Studio/releases) 下载对应平台的安装包，下载后建议通过 `SHA256SUMS.txt` 校验文件完整性。
2. 首次启动若遇到系统未签名提示（Windows SmartScreen / macOS Gatekeeper），请参考 [三端安装与未签名打开说明](docs/INSTALL.md)。
3. 按照界面引导选择数据目录并一键安装官方引擎与模型，安装完成后即可自动启动本地服务进入创作工作台。
4. 可随时在系统托盘右键菜单打开 **「设置与环境管理」** 调整代理、端口、显存上限、检查更新或释放缓存。

### 方式二：传统绿色脚本（仅 Windows 兼容保留）

1. 克隆或下载本仓库至剩余空间 ≥ 40 GB 的非系统盘目录。
2. 如需配置国内镜像或自定义端口，可复制 [`config.env.example`](config.env.example) 为 `config.env` 后按注释修改。
3. 双击 **`start.bat`** 自动完成初始化并打开浏览器（`http://127.0.0.1:23766`）。
4. 使用完毕后双击 **`stop.bat`** 停止服务释放显存；如需升级官方引擎，双击 **`update.bat`**。

---

## 📁 项目结构

```text
ACE-Music-Studio/
├── src-tauri/                 # Tauri v2 + Rust 桌面端核心（窗口、托盘、安装器、网络探测、诊断）
├── desktop/                   # 桌面端引导与设置面板前端页面
├── ui/                        # 增强版 WebUI（反向代理、钢琴卷帘、乐谱导入、LLM 助手、分轨与对齐）
├── scripts/                   # 环境安装脚本、网络探测与版本一致性校验
├── docs/                      # 安装与发布指南（INSTALL.md）
├── .github/workflows/         # CI 检查与三端自动构建发布工作流
├── config.env.example         # 环境变量配置模板（镜像源、端口等）
└── start.bat / stop.bat / update.bat
```

---

## 🛠️ 从源码构建

**前置依赖**：
- Rust 稳定版工具链（`rustup`）与 Tauri CLI v2（`cargo install tauri-cli --version "^2" --locked`）
- Python 3（用于版本校验与本地 WebUI 服务）
- Linux 额外需要：`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libgtk-3-dev patchelf`

```bash
# 1. 校验版本号一致性
python3 scripts/check-version-sync.py

# 2. 运行 Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 3. 构建当前平台安装包
cd src-tauri
cargo tauri build
```

更多构建与发布流程请参见 [docs/INSTALL.md](docs/INSTALL.md)。

---

## 📜 许可证与第三方说明

- 本项目的桌面客户端、增强版 WebUI 与脚本代码遵循本仓库开源协议；底层推理引擎与基础模型归属 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash)，请遵守其上游许可协议。
- 若在首次初始化时选择安装翻唱/扒谱扩展 **SheetSage2 / MERT**，请注意上游明确标注其为 **仅限非商用（Non-Commercial）**。
