@echo off
chcp 65001 >nul
cd /d "%~dp0.."

echo.
echo == AiMate optional Python dependencies ==
echo   yt-dlp          : download Bilibili videos
echo   faster-whisper  : local speech-to-text fallback
echo   Python 3.10-3.12 recommended (3.13 has no ctranslate2 wheel on Windows)
echo.

where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python not found in PATH.
  pause
  exit /b 1
)

set HF_ENDPOINT=https://hf-mirror.com
python -m pip install -U pip
python -m pip install yt-dlp faster-whisper

echo.
echo Done. Restart AiMate so it can detect the new Python packages.
pause
