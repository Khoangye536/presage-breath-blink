@echo off
setlocal
cd /d "%~dp0"

REM Unset ELECTRON_RUN_AS_NODE so launching from VS Code or Electron-based terminals works reliably
set ELECTRON_RUN_AS_NODE=

echo ========================================================
echo   BREATH ^& BLINK - Presage SmartSpectra Bio-Runner
echo ========================================================
echo.

if not exist "node_modules" (
    echo [Setup] Installing dependencies for the first time...
    call npm install
    if errorlevel 1 (
        echo [Error] npm install failed. Please check Node.js ^(>=20^) and try again.
        pause
        exit /b 1
    )
)

if not exist "logs" mkdir logs
echo [Launch] Building renderer bundle and starting Electron...
call npm start 2>logs\native.log
if errorlevel 1 (
    echo.
    echo [Error] App exited with an error.
    pause
)
endlocal
