@echo off
cd /d "%~dp0"
where railway >nul 2>nul
if errorlevel 1 (
  echo Railway CLI not found. Install it using https://docs.railway.com/cli
  pause
  exit /b 1
)
REM railway up can open authentication and create a fresh project/service.
railway up --new --name mirafriends-p2p-signaling
if errorlevel 1 exit /b 1
railway domain
if errorlevel 1 exit /b 1
echo.
echo Check the generated domain with /healthz, then save wss://YOUR-DOMAIN/signal in Mirafriends.
pause
