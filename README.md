# ACE Music Studio（本地增强版 WebUI & 一键启动器）

基于官方 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash) 引擎的第三方本地增强版 WebUI 与绿色一键启动器。

> **免责与开源声明**：本仓库**不包含**官方二进制文件与任何模型权重。首次运行时由启动脚本直接从官方 GitHub Releases（带 SHA-256 校验）和 Hugging Face / 魔搭（ModelScope）下载到当前目录，全部环境与缓存均隔离在程序目录内，不污染系统环境与 C 盘。

## 特性

- **零前置依赖**：无需手动安装 Python、Conda、CUDA Toolkit 或 PyTorch，首次双击 `start.bat` 自动完成全部配置。
- **硬件自适应**：自动检测本机显卡与显存，按推荐量化精度（如 `int4` / `int8` / `bf16`）下载对应模型权重。
- **增强版 WebUI**：单进程零第三方依赖反向代理（[ui/server.py](ui/server.py)），提供创作面板、歌词结构标签、乐谱预览/扒谱翻唱、提示词库、LoRA 挂载与本地曲库管理。
- **国内网络友好**：内置 ModelScope 魔搭自动回退，支持通过 `config.env` 一键配置代理、PyPI 镜像与 GitHub Release 加速。

## 环境要求

- **操作系统**：Windows 10 / 11（64 位 x64）
- **显卡**：推荐 NVIDIA 独立显卡（已安装较新驱动）；显存越大推理越快
- **磁盘空间**：首次安装峰值需约 **40 GB** 可用空间（模型 ~18.5 GB + 独立运行环境 ~8.8 GB + `uv` 缓存 ~11.5 GB；安装完成后清理 `uv-cache` 可释放约 11.5 GB）

## 快速开始

1. 下载本仓库（点击 GitHub 页面 `Code -> Download ZIP` 并解压，或 `git clone`），**建议放在剩余空间 ≥ 40 GB 的非系统盘目录**。
2. 双击 **`start.bat`**：
   - 首次运行会自动依次完成：**下载并校验 `acemusic.exe` → 初始化独立 Python/uv 推理环境 → 下载模型权重 → 启动服务并打开浏览器**（`http://127.0.0.1:23766`）。
   - 后续使用双击 `start.bat` 即可秒开。
3. 使用完毕后，双击 **`stop.bat`** 停止 WebUI 与后台推理服务，彻底释放显存。
4. 如需升级官方引擎，双击 **`update.bat`**。

## 国内加速与自定义配置（可选）

如果首次下载 `acemusic.exe` 或安装 Python 依赖较慢：

1. 将根目录的 `config.env.example` 复制一份并重命名为 `config.env`。
2. 用记事本打开 `config.env`，取消对应行的 `#` 注释并保存（支持代理 `HTTP_PROXY`、魔搭源 `ACEMUSIC_MODEL_SOURCE=modelscope`、清华 PyPI 源 `UV_INDEX_URL`、GitHub 镜像 `GITHUB_MIRROR`、自定义端口和模型目录等）。
3. 重新双击 `start.bat`。

## 许可证与第三方说明

- 本项目的 WebUI 与启动脚本遵循本仓库许可证；底层推理引擎与基础模型归属 [ACE-Music/ACE-Music-V1-Flash](https://github.com/ACE-Music/ACE-Music-V1-Flash)，请遵守其上游许可协议。
- 首次下载时若选择安装翻唱/扒谱扩展 **SheetSage2 / MERT**，请注意上游明确标注其为 **仅限非商用（non-commercial）**。
