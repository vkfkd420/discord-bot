@echo off
rem Jarvis supervisor (started by Task Scheduler at boot). Restart loop and logging live in run-jarvis.js
rem Pick the newest nvm Node (v20 or later, one with Claude Code first) so "nvm use" for other projects does not change it.
rem Without nvm, the installed Node on PATH is used.
set "NODE_NEW="
set "NODE_CLAUDE="
for /f "delims=" %%v in ('dir /b /ad /on "%APPDATA%\nvm" 2^>nul ^| findstr /r "^v[2-9][0-9]\."') do (
  set "NODE_NEW=%%v"
  if exist "%APPDATA%\nvm\%%v\claude.cmd" set "NODE_CLAUDE=%%v"
)
if defined NODE_CLAUDE set "NODE_NEW=%NODE_CLAUDE%"
if defined NODE_NEW set "PATH=%APPDATA%\nvm\%NODE_NEW%;%PATH%"
chcp 65001 >nul
cd /d "%~dp0.."
node scripts\run-jarvis.js
