#!/usr/bin/env bash
# 在服务器上跑 Python 测试（离线）
cd /root/autodl-tmp/bobo
source deploy/env.sh
export HF_HUB_OFFLINE=1
.models/core-env/bin/python -B -X utf8 -m unittest discover -s tests/python -p "${1:-test_*.py}" -v 2>&1 | grep -E "\.\.\. |^Ran |^OK|^FAILED|Error|error:" | grep -v "^\s*$" | tail -n 80
