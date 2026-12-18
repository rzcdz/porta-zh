@echo off
cd /d "%~dp0"
echo Starting Porta (configured via .env)...
node scripts/dev.mjs
pause
