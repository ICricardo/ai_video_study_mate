@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-audit --no-fund
)

echo.
echo   AiMate  ->  http://localhost:5178
echo   Close this window to stop.
echo.
start "" "http://localhost:5178"
node server/index.js
pause
