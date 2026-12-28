@echo off
setlocal
cd /d "%~dp0" || exit /b 1
python -B -X utf8 -c "from pathlib import Path; exec(Path('StopBobo.cmd').read_text(encoding='utf8').split('# Python' + ' code', 1)[1])"
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0
# Python code
import sys
import psutil

root = Path.cwd()
for connection in psutil.net_connections("tcp"):
    if connection.status != psutil.CONN_LISTEN or connection.laddr != ("127.0.0.1", 8765):
        continue
    server = psutil.Process(connection.pid)
    if (server.name().lower() not in ("python.exe", "pythonw.exe")
            or Path(server.cwd()) != root
            or server.cmdline()[1:] not in (["-B", "-X", "utf8", "server.py"],
                                            ["-B", "-X", "utf8", "server.py", "--open"],
                                            ["server.py"], ["server.py", "--open"])):
        sys.exit("端口 8765 由其他程序占用，未停止任何进程。")
    workers = server.children(recursive=True)
    server.terminate()
    for worker in workers:
        if worker.is_running():
            worker.terminate()
    _, alive = psutil.wait_procs([server, *workers], timeout=8)
    if alive:
        sys.exit("部分进程未退出，请检查任务管理器。")
    print("Bobo 服务已停止。")
    break
else:
    print("Bobo 服务未运行。")
