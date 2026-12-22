@echo off
cd /d "%~dp0"
echo.
echo Countdown before start: config.yaml startCountdownSeconds (B=rebuild, Space=skip)
echo Open in browser after the server is ready.
echo (Keep this window running; port in config.yaml serverPort)
echo For development use: npm run dev
echo.
call npm start
pause
