@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

curl.exe --noproxy "*" -fs -o NUL http://127.0.0.1:8765/index.html
if not errorlevel 1 (
    start "" http://127.0.0.1:8765/
    exit /b 0
)

if exist "remote.env" (
    for /f "usebackq tokens=1,* delims==" %%A in ("remote.env") do (
        set "K=%%A"
        if not "!K:~0,1!"=="#" if not "!K!"=="" set "%%A=%%B"
    )
    if not defined BOBO_SSH_HOST (
        echo remote.env 缺少 BOBO_SSH_HOST
        pause
        exit /b 1
    )
    if not defined BOBO_SSH_PORT set "BOBO_SSH_PORT=22"
    if not defined BOBO_SSH_USER set "BOBO_SSH_USER=root"
    echo 正在连接服务器 !BOBO_SSH_USER!@!BOBO_SSH_HOST!:!BOBO_SSH_PORT! ...
    start "Bobo SSH Tunnel" /min ssh -N -o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L 8765:127.0.0.1:8765 -p !BOBO_SSH_PORT! !BOBO_SSH_USER!@!BOBO_SSH_HOST!
    for /l %%I in (1,1,15) do (
        timeout /t 1 /nobreak >nul
        curl.exe --noproxy "*" -fs -o NUL http://127.0.0.1:8765/index.html
        if not errorlevel 1 (
            start "" http://127.0.0.1:8765/
            exit /b 0
        )
    )
    echo 未能连接到远端 Bobo 服务（127.0.0.1:8765）。
    echo 请确认 SSH 免密可用且服务器已运行 bash deploy/start.sh。
    pause
    exit /b 1
)

python -B -X utf8 server.py --open
if errorlevel 1 pause
