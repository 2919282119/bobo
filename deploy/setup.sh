#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"
cd "$BOBO_ROOT"

echo "==> [1/6] 检查系统工具 (tmux, uv)"
if ! command -v tmux >/dev/null 2>&1; then
  apt-get update -qq && apt-get install -y -qq tmux curl >/dev/null
fi
if ! command -v uv >/dev/null 2>&1; then
  pip install -q -U uv -i https://pypi.tuna.tsinghua.edu.cn/simple || pip install -q -U uv
fi

TORCH_INDEX="https://download.pytorch.org/whl/cu124"
CORE_TORCH_INDEX="https://download.pytorch.org/whl/cu126"

echo "==> [2/6] 安装主服务环境 (.models/core-env, Python 3.11)"
if [ ! -x ".models/core-env/bin/python" ]; then
  uv venv --python 3.11 .models/core-env
fi
uv pip install --python .models/core-env/bin/python \
  --index-url "$CORE_TORCH_INDEX" --extra-index-url "https://pypi.org/simple" --index-strategy unsafe-best-match \
  "torch==2.7.1+cu126" "torchaudio==2.7.1+cu126" \
  aiohttp openai python-dotenv numpy pillow soundfile scipy psutil \
  funasr modelscope silero-vad "transformers>=5.0,<6" sentence-transformers

echo "==> [3/6] 安装 TTS 专用环境 (.venv, Python 3.11 + transformers 4.57.3)"
if [ ! -x ".venv/bin/python" ]; then
  uv venv --python 3.11 .venv
fi
uv pip install --python .venv/bin/python \
  --index-url "$TORCH_INDEX" --extra-index-url "https://pypi.org/simple" --index-strategy unsafe-best-match \
  "torch==2.5.1+cu124" "torchaudio==2.5.1+cu124" \
  "transformers==4.57.3" "huggingface-hub==0.36.2" "einops==0.8.2" "accelerate==1.12.0" \
  "tokenizers==0.22.2" "soundfile" "scipy" "numpy" "librosa" "onnxruntime"
uv pip install --python .venv/bin/python --no-deps "qwen-tts==0.1.1"
uv pip install --python .venv/bin/python "sox==1.5.0"

echo "==> [4/6] 安装 Mem0 记忆环境 (.models/memory-env, Python 3.11)"
if [ ! -x ".models/memory-env/bin/python" ]; then
  uv venv --python 3.11 .models/memory-env
fi
uv pip install --python .models/memory-env/bin/python \
  --index-url "https://download.pytorch.org/whl/cpu" --extra-index-url "https://pypi.org/simple" --index-strategy unsafe-best-match \
  torch sentence-transformers \
  "mem0ai==1.0.1" "qdrant-client==1.16.2" portalocker posthog diskcache pytz sqlalchemy grpcio backoff "protobuf>=5.29,<6" greenlet

echo "==> [5/6] 安装视觉计数运行时 (.models/vision-runtime)"
if [ ! -d ".models/vision-runtime/mediapipe" ]; then
  uv pip install --python .models/core-env/bin/python --target .models/vision-runtime --no-deps \
    "mediapipe==0.10.21" "protobuf==4.25.8" "opencv-python-headless==4.12.0.88" "absl-py==2.3.1"
fi

# 清理 uv wheel 缓存，为 50GB 数据盘腾出空间
uv cache clean >/dev/null 2>&1 || true

echo "==> [6/6] 下载模型权重到数据盘"
.models/core-env/bin/python -X utf8 - <<'PY'
import os
from pathlib import Path
from modelscope import snapshot_download as ms_download

root = Path.cwd()
ms_cache = Path(os.environ["MODELSCOPE_CACHE"])

for model_id in ("iic/SenseVoiceSmall", "iic/emotion2vec_plus_base"):
    name = model_id.split("/")[-1]
    target = ms_cache / "models" / "iic" / name
    if not (target / "model.pt").is_file():
        print(f"Downloading {model_id} -> {target}", flush=True)
        ms_download(model_id, local_dir=str(target))
    else:
        print(f"Exists: {target}", flush=True)

tts_dir = root / ".models/bobo-tts"
if not (tts_dir / "model.safetensors").is_file():
    print(f"Downloading Qwen3-TTS -> {tts_dir}", flush=True)
    ms_download("Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice", local_dir=str(tts_dir))
else:
    print(f"Exists: {tts_dir}", flush=True)

bge_dir = root / ".models/bge-small-zh"
if not (bge_dir / "model.safetensors").is_file():
    print(f"Downloading bge-small-zh-v1.5 -> {bge_dir}", flush=True)
    ms_download("BAAI/bge-small-zh-v1.5", local_dir=str(bge_dir),
                allow_patterns=["*.json", "vocab.txt", "model.safetensors", "1_Pooling/*"])
else:
    print(f"Exists: {bge_dir}", flush=True)
PY

# HuggingFace 走国内镜像（自带 3 次重试防 502）；Google Storage 文件尝试 AutoDL 学术加速
export HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}"

for i in 1 2 3; do
  if .models/core-env/bin/python -X utf8 - <<'PY'
from huggingface_hub import snapshot_download
print("Checking HuggingFaceTB/SmolVLM2-500M-Video-Instruct ...", flush=True)
snapshot_download("HuggingFaceTB/SmolVLM2-500M-Video-Instruct")
PY
  then
    break
  fi
  echo "hf-mirror 偶发错误，5 秒后重试 ($i/3)..."
  sleep 5
done

if [ -f "/etc/network_turbo" ]; then
  # shellcheck disable=SC1091
  source /etc/network_turbo || true
fi

mkdir -p .models/vision
[ -f .models/vision/hand_landmarker.task ] || curl -fLSs -o .models/vision/hand_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
[ -f .models/vision/efficientdet_lite2.tflite ] || curl -fLSs -o .models/vision/efficientdet_lite2.tflite \
  https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float32/1/efficientdet_lite2.tflite
[ -f .models/vision/yunet.onnx ] || curl -fLSs -o .models/vision/yunet.onnx \
  https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx

echo "==> 安装完成！请配置 $BOBO_ROOT/.env 后运行 bash deploy/start.sh"
