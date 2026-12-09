@echo off
rem Jarvis supervisor (started by Task Scheduler at boot). Restart loop and logging live in run-jarvis.js
rem Pin Node v26 so "nvm use" for other projects does not change the Node version Jarvis runs on
set "PATH=%APPDATA%\nvm\v26.14.0;%PATH%"
chcp 65001 >nul
cd /d "%~dp0.."
node scripts\run-jarvis.js
