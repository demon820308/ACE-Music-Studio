@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY=%~dp0runtime\rvc-venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" "%~dp0tools\rvc_studio.py" %*
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start RVC Studio. Check Python or runtime\rvc-venv.
  pause
)
