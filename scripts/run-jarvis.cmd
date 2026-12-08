@echo off
rem Jarvis auto-restart loop (started by Task Scheduler at logon)
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
:loop
if exist logs\jarvis.log for %%F in (logs\jarvis.log) do if %%~zF GTR 10485760 move /y logs\jarvis.log logs\jarvis.old.log >nul
echo [%date% %time%] jarvis start>> logs\jarvis.log
node jarvis\main.js >> logs\jarvis.log 2>&1
echo [%date% %time%] jarvis exited, restart in 10s>> logs\jarvis.log
ping -n 11 127.0.0.1 >nul
goto loop
