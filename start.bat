@echo off
chcp 65001 >nul
title Money Flow
cd /d "%~dp0"

echo.
echo   Money Flow - mini app dlya Telegram
echo   -----------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js ne nayden. Ustanovite Node.js 22+ s https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   Ustanavlivayu zavisimosti...
  call npm.cmd install --no-audit --no-fund
)

node server.js

echo.
echo   Money Flow ostanovlen.
echo.
pause
