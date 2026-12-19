@echo off
chcp 65001 >nul
setlocal EnableExtensions

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "ACEMUSIC_RUNTIME_DIR=%ROOT%\runtime"
set "ACEMUSIC_INSTALL_DIR=%ROOT%\bin"

if exist "%ROOT%\config.env" (
    for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ROOT%\config.env") do (
        if not "%%~A"=="" set "%%~A=%%~B"
    )
)
set "ENGINE=%ACEMUSIC_INSTALL_DIR%\acemusic.exe"

if not exist "%ENGINE%" (
    echo 未检测到 %ENGINE%，将下载当前项目支持的引擎版本...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\install-engine.ps1" -InstallDir "%ACEMUSIC_INSTALL_DIR%" -CacheDir "%ROOT%\tmp"
    pause
    exit /b %errorlevel%
)

echo 当前本地引擎版本：
"%ENGINE%" --version
echo.
choice /c YN /n /m "将安装/同步当前项目已验证的引擎版本（会先停止运行中的服务），是否继续? [Y/N]: "
if errorlevel 2 goto :end

echo 正在停止 ACE-Music 服务...
"%ENGINE%" service stop >nul 2>&1
echo 正在下载并校验已验证版本到 %ACEMUSIC_INSTALL_DIR% ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\install-engine.ps1" -InstallDir "%ACEMUSIC_INSTALL_DIR%" -CacheDir "%ROOT%\tmp"
if errorlevel 1 (
    echo 更新失败，原版本未被破坏。
    pause
    exit /b 1
)
echo.
"%ENGINE%" --version

:end
pause
