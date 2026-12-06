@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo == AiMate Windows source installer ==
echo.

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 18+ is required. Download from https://nodejs.org
  pause
  exit /b 1
)

echo [1/3] Installing npm dependencies...
call npm install --no-audit --no-fund
if errorlevel 1 goto :fail

echo [2/3] Building desktop client...
call npm run build:dir
if errorlevel 1 goto :fail

echo [3/3] Installing to %%LOCALAPPDATA%%\Programs\AiMate ...
call npm run install:app
if errorlevel 1 goto :fail

echo.
echo Done. Starting AiMate...
if exist "%LOCALAPPDATA%\Programs\AiMate\AiMate.exe" (
  start "" "%LOCALAPPDATA%\Programs\AiMate\AiMate.exe"
)
echo.
echo Optional: npm run enable-startup   (enable auto-start)
echo           npm run disable-startup  (disable auto-start)
pause
exit /b 0

:fail
echo.
echo [ERROR] Install failed. See the messages above.
pause
exit /b 1
