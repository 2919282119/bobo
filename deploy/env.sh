#!/usr/bin/env bash
# 共享环境变量：将缓存和模型全部放到数据盘，避免占满 AutoDL 30GB 系统盘。
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export BOBO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -z "${BOBO_DATA_DIR:-}" ]; then
  if [ -d "/root/autodl-tmp" ]; then
    export BOBO_DATA_DIR="/root/autodl-tmp"
  else
    export BOBO_DATA_DIR="$BOBO_ROOT"
  fi
fi

export PATH="$HOME/.local/bin:/root/miniconda3/bin:$PATH"
export XDG_CACHE_HOME="$BOBO_DATA_DIR/cache"
export HF_HOME="$BOBO_DATA_DIR/cache/huggingface"
export MODELSCOPE_CACHE="$BOBO_DATA_DIR/cache/modelscope"
export UV_CACHE_DIR="$BOBO_DATA_DIR/cache/uv"
export PIP_CACHE_DIR="$BOBO_DATA_DIR/cache/pip"
export TORCH_HOME="$BOBO_DATA_DIR/cache/torch"
export UV_PYTHON_INSTALL_DIR="$BOBO_DATA_DIR/cache/uv-python"

mkdir -p "$HF_HOME" "$MODELSCOPE_CACHE" "$UV_CACHE_DIR" "$PIP_CACHE_DIR" "$TORCH_HOME" "$UV_PYTHON_INSTALL_DIR"
