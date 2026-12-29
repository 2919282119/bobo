#!/usr/bin/env bash
set -euo pipefail

SESSION="bobo"
if tmux has-session -t "$SESSION" 2>/dev/null; then
  tmux kill-session -t "$SESSION"
  echo "已停止 tmux 会话 '$SESSION'。"
fi

# 清理可能残留的子进程（精确匹配，避免误杀 vLLM 的 api_server.py）
pkill -f "app/workers/tts_worker.py" 2>/dev/null || true
pkill -f "app/workers/memory_worker.py" 2>/dev/null || true
pkill -f "utf8 server.py" 2>/dev/null || true
echo "Bobo 服务已停止。"
