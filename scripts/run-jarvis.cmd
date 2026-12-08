@echo off
rem Jarvis supervisor (started by Task Scheduler at logon). Restart loop and logging live in run-jarvis.js
chcp 65001 >nul
cd /d "%~dp0.."
node scripts\run-jarvis.js
