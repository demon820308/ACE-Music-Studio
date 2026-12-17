@echo off
chcp 65001 >nul
setlocal EnableExtensions

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

rem Portable defaults first (isolate from host global env vars like UV_CACHE_DIR)
set "ACEMUSIC_BACKEND_PORT=23765"
set "ACEMUSIC_UI_HOST=127.0.0.1"
set "ACEMUSIC_UI_PORT=23766"
set "ACEMUSIC_MODELS_DIR=%ROOT%\models"
set "ACEMUSIC_OUT_DIR=%ROOT%\output"
set "ACEMUSIC_RUNTIME_DIR=%ROOT%\runtime"
set "UV_CACHE_DIR=%ROOT%\uv-cache"
set "UV_PYTHON_INSTALL_DIR="
set "ACEMUSIC_INSTALL_DIR=%ROOT%\bin"
set "UV_LINK_MODE=copy"

rem Load optional user overrides from config.env (takes precedence over defaults)
if exist "%ROOT%\config.env" (
    for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ROOT%\config.env") do (
        if not "%%~A"=="" set "%%~A=%%~B"
    )
)

set "TEMP=%ROOT%\tmp"
set "TMP=%ROOT%\tmp"
if "%UV_PYTHON_INSTALL_DIR%"=="" set "UV_PYTHON_INSTALL_DIR=%ACEMUSIC_RUNTIME_DIR%\python"
set "XDG_CONFIG_HOME=%ROOT%\.config"
set "XDG_DATA_HOME=%ROOT%\.local"
set "HF_HOME=%ACEMUSIC_OUT_DIR%\.hf-cache"
set "HF_MODULES_CACHE=%ACEMUSIC_OUT_DIR%\.hf-cache\modules"
set "PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True"
set "ACEMUSIC_BACKEND_URL=http://127.0.0.1:%ACEMUSIC_BACKEND_PORT%"

if not exist "%ROOT%\tmp" mkdir "%ROOT%\tmp"
if not exist "%ROOT%\.config" mkdir "%ROOT%\.config"
if not exist "%UV_PYTHON_INSTALL_DIR%" mkdir "%UV_PYTHON_INSTALL_DIR%"
if not exist "%UV_CACHE_DIR%" mkdir "%UV_CACHE_DIR%"
if not exist "%ACEMUSIC_OUT_DIR%\.hf-cache\modules" mkdir "%ACEMUSIC_OUT_DIR%\.hf-cache\modules"

set "ENGINE=%ACEMUSIC_INSTALL_DIR%\acemusic.exe"
set "SETUP_DONE=%ACEMUSIC_RUNTIME_DIR%\.studio-setup.done"
set "MODELS_DONE=%ACEMUSIC_MODELS_DIR%\.studio-models.done"
set "RESUME_STATE=%ROOT%\tmp\setup-state.env"

echo ========================================================
echo   ACE Music Studio - 本地一键启动器（支持断点续传）
echo ========================================================

rem Determine which stages still need to run
set "NEED_ENGINE=0"
if not exist "%ENGINE%" set "NEED_ENGINE=1"

call :find_python
set "NEED_SETUP=0"
if "%PY%"=="" set "NEED_SETUP=1"
if exist "%ROOT%\tmp\setup-running.flag" set "NEED_SETUP=1"
if not exist "%SETUP_DONE%" (
    if "%PY_HAS_TORCH%"=="0" set "NEED_SETUP=1"
) else if exist "%ENGINE%" (
    call :check_engine_version_changed
)

set "NEED_MODELS=0"
if not exist "%MODELS_DONE%" (
    if not exist "%ACEMUSIC_MODELS_DIR%\dit\weights.safetensors" set "NEED_MODELS=1"
    if not exist "%ACEMUSIC_MODELS_DIR%\decoder\weights.safetensors" set "NEED_MODELS=1"
)
if exist "%RESUME_STATE%" set "NEED_MODELS=1"

set "NEED_INIT=0"
if "%NEED_ENGINE%"=="1" set "NEED_INIT=1"
if "%NEED_SETUP%"=="1" set "NEED_INIT=1"
if "%NEED_MODELS%"=="1" set "NEED_INIT=1"

rem Step 0: Preflight checks (disk space + Windows path length + automatic no-proxy mirror fallback)
if "%NEED_INIT%"=="1" (
    call :show_overall 0 5 "#-------------------" "环境与网络预检"
    call :check_long_path
    if "%NEED_MODELS%"=="1" call :check_disk_space
    call :detect_network
)

rem Step 1: Install official acemusic.exe if missing (with progress bar, speed & resume)
if "%NEED_ENGINE%"=="1" (
    call :show_overall 1 15 "###-----------------" "下载并校验 ACE-Music 引擎"
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\install-engine.ps1" -InstallDir "%ACEMUSIC_INSTALL_DIR%" -CacheDir "%ROOT%\tmp"
    if errorlevel 1 (
        echo [错误] 下载 acemusic.exe 失败。重新双击 start.bat 可自动断点续传，或在 config.env 配置代理后重试。
        pause
        exit /b 1
    )
)

rem Step 2: Prepare isolated Python + PyTorch/vLLM runtime if missing or interrupted
if "%NEED_SETUP%"=="1" (
    call :step_setup_env
    if errorlevel 1 exit /b 1
)

if "%PY%"=="" (
    echo [错误] 未能在 %ACEMUSIC_RUNTIME_DIR% 找到 Python 虚拟环境。
    pause
    exit /b 1
)

rem Step 3: Download models if missing or interrupted (auto-resume saved choices)
if "%NEED_MODELS%"=="1" (
    call :step_download_models
    if errorlevel 1 exit /b 1
)

rem Step 3.5: If SheetSage2 weights exist, ensure its .venv uses portable local Python (not global %APPDATA%\uv)
if exist "%ACEMUSIC_MODELS_DIR%\sheetsage2\SheetSage2" (
    if exist "%ACEMUSIC_MODELS_DIR%\sheetsage2\.venv\pyvenv.cfg" (
        findstr /i /c:"%UV_PYTHON_INSTALL_DIR%" "%ACEMUSIC_MODELS_DIR%\sheetsage2\.venv\pyvenv.cfg" >nul 2>&1
        if errorlevel 1 (
            echo [修复] 检测到 SheetSage2 指向全局 Python，正在重建为本地隔离 Python 环境（复用缓存，无需重下模型）...
            rmdir /s /q "%ACEMUSIC_MODELS_DIR%\sheetsage2\.venv" >nul 2>&1
            del /q "%ACEMUSIC_MODELS_DIR%\sheetsage2\ready" >nul 2>&1
        )
    )
    if not exist "%ACEMUSIC_MODELS_DIR%\sheetsage2\ready" (
        call :step_setup_sheetsage2
    )
)

rem Step 4: Start backend service + enhanced WebUI
:start_service_stage
call :show_overall 4 90 "##################--" "启动推理服务与加载模型"
"%ENGINE%" service start --port %ACEMUSIC_BACKEND_PORT% --models "%ACEMUSIC_MODELS_DIR%" --out "%ACEMUSIC_OUT_DIR%"
if errorlevel 1 (
    echo.
    echo [错误] ACE-Music 服务启动失败（常见原因：依赖环境损坏、杀软拦截或端口冲突）。
    choice /c YN /n /m "是否自动修复推理环境并重试（仅重建 venv，不删除已下载的模型与缓存）? [Y/N]: "
    if errorlevel 2 exit /b 1
    call :clean_broken_venvs
    call :step_setup_env
    if errorlevel 1 exit /b 1
    goto :start_service_stage
)

if exist "%ACEMUSIC_MODELS_DIR%\sheetsage2\ready" (
    echo 正在注册并校验 SheetSage2 扒谱状态...
    set "ACEMUSIC_HOST=http://127.0.0.1:%ACEMUSIC_BACKEND_PORT%"
    "%ENGINE%" sheetsage2 "%ACEMUSIC_MODELS_DIR%\sheetsage2" >nul 2>&1
    if errorlevel 1 (
        timeout /t 2 /nobreak >nul
        "%ENGINE%" sheetsage2 "%ACEMUSIC_MODELS_DIR%\sheetsage2" >nul 2>&1
    )
)

"%PY%" -c "import pypinyin" >nul 2>&1
if errorlevel 1 (
    echo 正在补充安装歌词对齐依赖 pypinyin ...
    if exist "%ACEMUSIC_RUNTIME_DIR%\tools\uv.exe" (
        "%ACEMUSIC_RUNTIME_DIR%\tools\uv.exe" pip install --python "%PY%" pypinyin
    ) else (
        "%PY%" -m pip install pypinyin
    )
)

call :show_overall 4 100 "####################" "全部就绪，正在打开 WebUI"
echo 服务地址：http://%ACEMUSIC_UI_HOST%:%ACEMUSIC_UI_PORT%
echo （关闭本窗口不会释放显存，完全退出请双击 stop.bat）
echo.
start "" "http://%ACEMUSIC_UI_HOST%:%ACEMUSIC_UI_PORT%"
"%PY%" "%ROOT%\ui\server.py"
exit /b %errorlevel%

:show_overall
title ACE Music Studio [总进度 %~2%%] %~4
echo.
echo --------------------------------------------------------
echo  总进度 [%~3] %~2%% （步骤 %~1/4）: %~4
echo --------------------------------------------------------
exit /b 0

:check_disk_space
powershell -NoProfile -Command "$drive = (Split-Path -Qualifier '%ROOT%').TrimEnd(':'); $freeGB = [math]::Round((Get-PSDrive -Name $drive).Free / 1GB, 1); if ($freeGB -lt 40) { Write-Host ('[提示] 当前盘符 ' + $drive + ': 仅剩 ' + $freeGB + ' GB，首次安装依赖+模型峰值约需 40 GB（安装后可清理 uv-cache 省 ~11GB）。') -ForegroundColor Yellow }"
exit /b 0

:check_long_path
powershell -NoProfile -Command "$p = '%ROOT%'; $lp = (Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -ErrorAction SilentlyContinue).LongPathsEnabled; if ($lp -ne 1 -and $p.Length -gt 45) { Write-Host ('[警告] 当前目录路径较长（' + $p.Length + ' 字符）且系统未开启长路径支持，依赖安装可能触发 Windows 260 字符限制（os error 3）。建议将整个文件夹移至短路径（如 D:\ACE-Music）。') -ForegroundColor Yellow }"
exit /b 0

:check_engine_version_changed
set "CUR_VER="
for /f "delims=" %%V in ('"%ENGINE%" --version 2^>nul') do set "CUR_VER=%%V"
set "DONE_VER="
for /f "usebackq delims=" %%V in ("%SETUP_DONE%") do set "DONE_VER=%%V"
if not "%CUR_VER%"=="" (
    if not "%DONE_VER%"=="%CUR_VER%" (
        if not "%DONE_VER%"=="ok" set "NEED_SETUP=1"
    )
)
exit /b 0

:step_setup_env
call :show_overall 2 40 "########------------" "初始化独立 Python 推理环境"
if exist "%ROOT%\tmp\setup-running.flag" (
    echo [续传] 检测到上次环境安装未完成，正在清理半成品 venv 并复用 uv-cache 自动继续...
    call :clean_broken_venvs
)
echo running>"%ROOT%\tmp\setup-running.flag"
"%ENGINE%" hardware
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\run-with-progress.ps1" -FilePath "%ENGINE%" -Arguments "setup --models ""%ACEMUSIC_MODELS_DIR%""" -OverallPercent 40 -StageLabel "安装 Python 推理依赖"
if errorlevel 1 (
    echo.
    echo [自愈] 依赖安装异常，正在清理损坏的 venv 并自动重试一次（保留已下载缓存，无需重下）...
    call :clean_broken_venvs
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\run-with-progress.ps1" -FilePath "%ENGINE%" -Arguments "setup --models ""%ACEMUSIC_MODELS_DIR%""" -OverallPercent 40 -StageLabel "重试安装推理依赖"
    if errorlevel 1 (
        echo [错误] 推理环境初始化仍失败。请检查磁盘空间、杀毒软件拦截，或将程序移至短路径（如 D:\ACE-Music）后重试。
        pause
        exit /b 1
    )
)
del /q "%ROOT%\tmp\setup-running.flag" >nul 2>&1
set "CUR_VER=ok"
for /f "delims=" %%V in ('"%ENGINE%" --version 2^>nul') do set "CUR_VER=%%V"
echo %CUR_VER%>"%SETUP_DONE%"
if "%ACEMUSIC_CLEAN_UV_CACHE%"=="1" (
    echo 正在清理 uv-cache 以释放约 11GB 磁盘空间...
    rmdir /s /q "%UV_CACHE_DIR%" >nul 2>&1
)
call :find_python
exit /b 0

:detect_network
echo 正在检测网络环境（无代理时自动切换国内镜像源）...
for /f "usebackq tokens=1,* delims==" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\detect-network.ps1"`) do (
    if not "%%~A"=="" set "%%~A=%%~B"
)
if "%ACEMUSIC_NET_FALLBACK%"=="1" (
    echo [网络] 已自动启用国内镜像加速（ModelScope / 清华 PyPI / GitHub 镜像）。
)
exit /b 0

:find_python
set "PY="
set "PY_HAS_TORCH=0"
for /d %%D in ("%ACEMUSIC_RUNTIME_DIR%\*") do (
    if exist "%%~D\venv\Scripts\python.exe" (
        set "PY=%%~D\venv\Scripts\python.exe"
        if exist "%%~D\venv\Lib\site-packages\torch" set "PY_HAS_TORCH=1"
    )
)
exit /b 0

:clean_broken_venvs
for /d %%D in ("%ACEMUSIC_RUNTIME_DIR%\*") do (
    if exist "%%~D\venv" rmdir /s /q "%%~D\venv" >nul 2>&1
)
exit /b 0

:step_setup_sheetsage2
call :show_overall 3 82 "################----" "初始化 SheetSage2 扒谱/翻唱环境"
echo 检测到已下载 SheetSage2 权重，正在初始化其独立 Python 3.11 环境（仅首次需要，含约 3.3GB PyTorch）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\run-with-progress.ps1" -FilePath "%ENGINE%" -Arguments "setup --sheetsage2 --models ""%ACEMUSIC_MODELS_DIR%""" -OverallPercent 82 -StageLabel "安装 SheetSage2 依赖"
if errorlevel 1 (
    echo [自愈] SheetSage2 首次校验失败（常见于刚解压完成时被系统杀毒扫描短暂占用），3 秒后自动重试一次...
    timeout /t 3 /nobreak >nul
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\run-with-progress.ps1" -FilePath "%ENGINE%" -Arguments "setup --sheetsage2 --models ""%ACEMUSIC_MODELS_DIR%""" -OverallPercent 82 -StageLabel "重试校验 SheetSage2"
    if errorlevel 1 (
        echo [警告] SheetSage2 环境初始化失败（不影响正常文生音乐，仅扒谱/翻唱不可用）。再次启动会自动重试。
        exit /b 0
    )
)
exit /b 0

:step_download_models
call :show_overall 3 70 "##############------" "下载适配当前显卡的模型权重"
set "DL_SOURCE=%ACEMUSIC_MODEL_SOURCE%"
set "DL_EXTRA="
if exist "%RESUME_STATE%" (
    echo [续传] 检测到上次模型下载未完成，自动沿用上次配置继续断点续传...
    for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%RESUME_STATE%") do (
        if not "%%~A"=="" set "%%~A=%%~B"
    )
) else (
    call :prompt_download_options
    call :save_resume_state
)
if "%DL_SOURCE%"=="" set "DL_SOURCE=auto"
echo 下载源: %DL_SOURCE% %DL_EXTRA%
echo （下载过程中会实时显示当前文件进度与速度；若意外关闭，重新双击 start.bat 可继续上次进度）
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\run-with-progress.ps1" -FilePath "%ENGINE%" -Arguments "download --models ""%ACEMUSIC_MODELS_DIR%"" --source ""%DL_SOURCE%"" %DL_EXTRA%" -OverallPercent 70 -StageLabel "下载模型权重"
if errorlevel 1 (
    echo [错误] 模型下载中断或失败。重新双击 start.bat 将自动断点续传，无需重新下载已完成部分。
    pause
    exit /b 1
)
del /q "%RESUME_STATE%" >nul 2>&1
echo ok>"%MODELS_DONE%"
exit /b 0

:save_resume_state
> "%RESUME_STATE%.tmp" (
    echo DL_SOURCE=%DL_SOURCE%
    echo DL_EXTRA=%DL_EXTRA%
)
move /y "%RESUME_STATE%.tmp" "%RESUME_STATE%" >nul
exit /b 0

:prompt_download_options
set "DL_EXTRA="
if "%DL_SOURCE%"=="" (
    echo 请选择模型下载源：
    echo   [1] 自动选择（默认，优先 HuggingFace，不通自动切换魔搭 ModelScope）
    echo   [2] 强制魔搭 ModelScope（国内直连推荐）
    echo   [3] 强制 HuggingFace
    choice /c 123 /n /t 10 /d 1 /m "请输入 1/2/3（10 秒后默认 1）: "
    if errorlevel 3 (
        set "DL_SOURCE=huggingface"
    ) else if errorlevel 2 (
        set "DL_SOURCE=modelscope"
    ) else (
        set "DL_SOURCE=auto"
    )
)
echo.
choice /c YN /n /t 10 /d N /m "是否同时下载翻唱/扒谱扩展 SheetSage2（仅限非商用，额外占用约 3GB）? [Y/N，10秒默认N]: "
if errorlevel 2 (
    set "DL_EXTRA="
) else (
    set "DL_EXTRA=--sheetsage2"
)
exit /b 0
