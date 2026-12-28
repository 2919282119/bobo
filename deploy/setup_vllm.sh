#!/usr/bin/env bash
# P4 视觉服务器安装：独立 vLLM 环境 + 下载 Qwen3-VL-8B-Instruct 到数据盘（同时清理旧 SmolVLM2 缓存）。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"
cd "$BOBO_ROOT"

PYPI_MIRROR="${PYPI_MIRROR:-https://pypi.tuna.tsinghua.edu.cn/simple}"

echo "==> [1/3] 清理旧 SmolVLM2 缓存释放空间"
rm -rf "$HF_HOME/hub/models--HuggingFaceTB--SmolVLM2-500M-Video-Instruct" 2>/dev/null || true

echo "==> [2/3] 安装 vLLM 环境 (.models/vllm-env, Python 3.11)"
if [ ! -x ".models/vllm-env/bin/python" ]; then
  uv venv --python 3.11 .models/vllm-env
fi
uv pip install --python .models/vllm-env/bin/python \
  --default-index "$PYPI_MIRROR" \
  vllm qwen-vl-utils
uv cache clean >/dev/null 2>&1 || true

echo "==> [3/3] 从 ModelScope 下载 Qwen3-VL-8B-Instruct（约 17 GB）"
.models/core-env/bin/python -X utf8 - <<'PY'
from pathlib import Path
from modelscope import snapshot_download

target = Path.cwd() / ".models/qwen3-vl-8b"
if (target / "config.json").is_file() and list(target.glob("*.safetensors")):
    print(f"Exists: {target}", flush=True)
else:
    for repo in ("Qwen/Qwen3-VL-8B-Instruct", "Qwen/Qwen2.5-VL-7B-Instruct"):
        try:
            print(f"Downloading {repo} -> {target}", flush=True)
            snapshot_download(repo, local_dir=str(target))
            print(f"Downloaded {repo}", flush=True)
            break
        except Exception as e:
            print(f"Failed {repo}: {e}", flush=True)
    else:
        raise SystemExit("All VLM repos failed")
PY

echo "==> vLLM 与视觉模型就绪！运行 bash deploy/start_vllm.sh 启动视觉服务。"
