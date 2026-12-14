@echo off
title WishFlow Server
color 0A

echo ============================================
echo  WishFlow - Birthday ^& Anniversary System
echo  Mary Queen's Mission Hospital
echo ============================================
echo.
echo Starting server...
echo.

:: Change to the directory where this batch file lives
cd /d "%~dp0"

:: Check if node is installed
node --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js is not installed or not in PATH.
    echo Please install Node.js from https://nodejs.org
    pause
    exit /b 1
)

:: Check if node_modules exists
if not exist "node_modules" (
    echo Installing dependencies, please wait...
    npm install
    echo.
)

:RESTART
echo [%date% %time%] Starting WishFlow server...
node proxy.js

:: If node crashes, wait 5 seconds and restart automatically
echo.
echo [%date% %time%] Server stopped. Restarting in 5 seconds...
timeout /t 5 /nobreak >nul
goto RESTART
