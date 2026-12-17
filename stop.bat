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

echo 正在停止 ACE Music Studio WebUI ...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*ui\server.py*' -and $_.CommandLine -like '*%ROOT%*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"

if exist "%ENGINE%" (
    echo 正在停止 ACE-Music 推理服务并释放显存...
    "%ENGINE%" service stop
) else (
    echo 未找到 %ENGINE%，跳过引擎停止。
)

echo 完成。
pause
