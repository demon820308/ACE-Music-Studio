# ACE Music Studio（跨平台本地 AI 音乐桌面客户端 & 增强版 WebUI）

基于官方 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) 引擎的免费开源跨平台桌面客户端（Tauri v2 + Rust）与本地增强版 WebUI。

> **免责与开源声明**：本仓库及桌面安装包**不包含**官方二进制文件与任何模型权重。首次运行时由程序直接从官方 GitHub Releases（强制 SHA-256 校验）和 Hugging Face / 魔搭（ModelScope）下载到您指定的数据目录，全部环境与缓存均隔离在该目录内，不污染系统环境。

## 特性

- **三端桌面客户端**：支持 **Windows x64**、**macOS Apple Silicon (M1–M4)**、**Linux x64**（不支持 Intel Mac `x86_64`，因上游引擎仅提供 `darwin-arm64`）。
- **自定义数据目录**：首次启动引导选择模型与作品存储位置（推荐非系统盘 ≥ 40 GB），并自动兼容继承已有旧版 `ACE-Music` 工作区。
- **内置一键安装与维护**：支持网络自动探测与国内镜像回退（GitHub 加速 + ModelScope 魔搭）、断点续传与 SHA-256 校验、量化精度选择（`auto` / `int8` / `int4` / `fp8` / `bf16`）、系统托盘「设置与环境管理」、一键清理 `uv-cache` 与脱敏诊断导出。
- **增强版 WebUI**：单进程零第三方依赖反向代理（[ui/server.py](ui/server.py)），提供创作面板、歌词结构标签、乐谱预览/扒谱翻唱、提示词库、LoRA 挂载与本地曲库管理。

## 安装与快速开始

### 方式一：桌面客户端（推荐，Windows / macOS Apple Silicon / Linux）

1. 前往 GitHub Releases 下载对应平台的安装包（详见 [三端安装与未签名打开说明](docs/INSTALL.md)）。
2. 首次打开后按界面引导选择数据目录并一键安装官方引擎与模型；之后每次打开即自动启动本地服务并进入创作界面。
3. 可随时在系统托盘右键选择 **「设置与环境管理」** 修改配置、检查引擎更新或彻底退出并释放显存。

### 方式二：传统绿色脚本（仅 Windows 兼容保留）

1. 下载本仓库并解压到剩余空间 ≥ 40 GB 的非系统盘目录。
2. 双击 **`start.bat`** 自动完成下载、初始化并打开浏览器（`http://127.0.0.1:23766`）。
3. 使用完毕后双击 **`stop.bat`** 停止服务释放显存；如需升级官方引擎双击 **`update.bat`**。
4. 国内加速或自定义端口可复制 `config.env.example` 为 `config.env` 后按注释修改。

## 许可证与第三方说明

- 本项目的 WebUI 与启动脚本遵循本仓库许可证；底层推理引擎与基础模型归属 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash)，请遵守其上游许可协议。
- 首次下载时若选择安装翻唱/扒谱扩展 **SheetSage2 / MERT**，请注意上游明确标注其为 **仅限非商用（non-commercial）**。
