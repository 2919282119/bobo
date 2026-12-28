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
stopped = False
for connection in psutil.net_connections("tcp"):
    if connection.status != psutil.CONN_LISTEN or connection.laddr != ("127.0.0.1", 8765):
        continue
    proc = psutil.Process(connection.pid)
    name = proc.name().lower()
    cmdline = proc.cmdline()
    is_tunnel = name == "ssh.exe" and any("8765:127.0.0.1:8765" in arg for arg in cmdline)
    is_local = (
        name in ("python.exe", "pythonw.exe")
        and Path(proc.cwd()) == root
        and cmdline[1:] in (
            ["-B", "-X", "utf8", "server.py"],
            ["-B", "-X", "utf8", "server.py", "--open"],
            ["server.py"],
            ["server.py", "--open"],
        )
    )
    if not (is_tunnel or is_local):
        sys.exit("端口 8765 由其他程序占用，未停止任何进程。")
    workers = proc.children(recursive=True)
    proc.terminate()
    for worker in workers:
        if worker.is_running():
            worker.terminate()
    _, alive = psutil.wait_procs([proc, *workers], timeout=8)
    if alive:
        sys.exit("部分进程未退出，请检查任务管理器。")
    print("Bobo SSH 隧道已关闭。" if is_tunnel else "Bobo 服务已停止。")
    stopped = True
    break
if not stopped:
    print("Bobo 服务或隧道未运行。")
