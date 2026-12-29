#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"
cd "$BOBO_ROOT"

SESSION="bobo"
PYTHON="$BOBO_ROOT/.models/core-env/bin/python"

if [ ! -x "$PYTHON" ]; then
  echo "未找到主服务环境 $PYTHON，请先运行 bash deploy/setup.sh" >&2
  exit 1
fi

if tmux has-session -t "=$SESSION" 2>/dev/null; then
  echo "Bobo 服务已在 tmux 会话 '$SESSION' 中运行（查看日志：tmux attach -t $SESSION）"
  exit 0
fi

# 仅监听 127.0.0.1:8765，由本机 SSH 隧道安全转发
CMD="source '$SCRIPT_DIR/env.sh' && cd '$BOBO_ROOT' && exec '$PYTHON' -B -X utf8 server.py 2>&1 | tee -a '$BOBO_ROOT/bobo.log'"
tmux new-session -d -s "$SESSION" "bash -lc \"$CMD\""

echo "正在启动 Bobo 服务..."
for i in $(seq 1 30); do
  if curl -fsS -o /dev/null http://127.0.0.1:8765/index.html 2>/dev/null; then
    echo "Bobo 服务已就绪（http://127.0.0.1:8765）"
    exit 0
  fi
  sleep 1
done

echo "服务正在后台预热模型，请用 'tail -f $BOBO_ROOT/bobo.log' 查看进度。"
