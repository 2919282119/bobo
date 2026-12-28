#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"
cd "$BOBO_ROOT"

SESSION="bobo-vllm"
VLLM_BIN="$BOBO_ROOT/.models/vllm-env/bin/vllm"
MODEL_DIR="$BOBO_ROOT/.models/qwen3-vl-8b"

if [ ! -x "$VLLM_BIN" ] || [ ! -f "$MODEL_DIR/config.json" ]; then
  echo "未找到 vLLM 或视觉模型，请先运行 bash deploy/setup_vllm.sh" >&2
  exit 1
fi

if tmux has-session -t "$SESSION" 2>/dev/null; then
  echo "vLLM 服务已在 tmux 会话 '$SESSION' 中运行"
  exit 0
fi

# 48GB 卡预留 0.55 (~26GB) 给 Qwen3-VL-8B BF16，其余留给 TTS (5GB) 和 ASR (1.5GB)
CMD="source '$SCRIPT_DIR/env.sh' && exec '$VLLM_BIN' serve '$MODEL_DIR' \
  --served-model-name bobo-vlm \
  --host 127.0.0.1 --port 8000 \
  --max-model-len 8192 \
  --limit-mm-per-prompt '{\"image\": 4}' \
  --gpu-memory-utilization 0.55 \
  --disable-log-requests \
  2>&1 | tee -a '$BOBO_ROOT/vllm.log'"

tmux new-session -d -s "$SESSION" "bash -lc \"$CMD\""
echo "正在后台启动 vLLM (bobo-vlm @ 127.0.0.1:8000)..."
for i in $(seq 1 90); do
  if curl -fsS -o /dev/null http://127.0.0.1:8000/health 2>/dev/null; then
    echo "vLLM 服务已就绪（http://127.0.0.1:8000）"
    exit 0
  fi
  sleep 2
done
echo "vLLM 仍在加载权重，请用 'tail -f $BOBO_ROOT/vllm.log' 查看进度。"
