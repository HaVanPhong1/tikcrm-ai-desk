@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Chua cai Node.js. Tai ban LTS tai https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install
if not exist .env (copy .env.example .env >nul & echo Da tao file .env. Hay dien token TikCRM, luu lai roi chay lai file nay. & notepad .env & pause & exit /b 0)
start "" http://localhost:3900
call npm start
pause
