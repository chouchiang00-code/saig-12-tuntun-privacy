@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo This demo needs Node.js 24. Install Node.js and try again.
  pause
  exit /b 1
)
if not defined T12_OPEN_BROWSER set "T12_OPEN_BROWSER=1"
node.exe --env-file-if-exists=.env server.mjs
if errorlevel 1 pause

