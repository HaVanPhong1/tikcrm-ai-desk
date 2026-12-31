@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Chua cai Node.js. Tai ban LTS tai https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install
start "" http://localhost:3901
call npm run demo
pause
