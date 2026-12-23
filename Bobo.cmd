@echo off
setlocal
cd /d "%~dp0"
curl.exe --noproxy "*" -fs -o NUL http://127.0.0.1:8765/bobo.png
if not errorlevel 1 (
    start "" http://127.0.0.1:8765/
    exit /b
)
python -B -X utf8 server.py --open
if errorlevel 1 pause
