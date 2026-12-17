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
    echo 未检测到 %ENGINE%，将直接下载最新版本...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\install-engine.ps1" -InstallDir "%ACEMUSIC_INSTALL_DIR%" -CacheDir "%ROOT%\tmp"
    pause
    exit /b %errorlevel%
)

echo 正在检查 ACE-Music 引擎更新...
"%ENGINE%" update > "%TEMP%\acemusic_update.txt"
if errorlevel 1 (
    type "%TEMP%\acemusic_update.txt"
    del /q "%TEMP%\acemusic_update.txt" >nul 2>&1
    echo 检查更新失败。
    pause
    exit /b 1
)
type "%TEMP%\acemusic_update.txt"
findstr /c:"is available" "%TEMP%\acemusic_update.txt" >nul
set "HAS_UPDATE=%errorlevel%"
del /q "%TEMP%\acemusic_update.txt" >nul 2>&1
if not "%HAS_UPDATE%"=="0" goto :end

echo.
choice /c YN /n /m "发现新版本，是否立即更新（会先停止运行中的服务）? [Y/N]: "
if errorlevel 2 goto :end

echo 正在停止 ACE-Music 服务...
"%ENGINE%" service stop >nul 2>&1
echo 正在下载并校验最新版本到 %ACEMUSIC_INSTALL_DIR% ...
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
