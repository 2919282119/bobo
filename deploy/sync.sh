#!/usr/bin/env bash
# 本机打包上传后在服务器执行：清掉旧布局的文件，解压新代码，跑测试和冒烟测试
set -e
cd /root/autodl-tmp/bobo
bash deploy/stop.sh >/dev/null 2>&1 || true
rm -f companion.py speech.py streaming.py vision.py counters.py voice.py local_memory.py \
      tts_worker.py memory_worker.py PROJECT_CONTEXT.md ART.md deploy/lock-*.txt \
      deploy/fetch_smolvlm.sh deploy/upgrade_torch.sh \
      tests/*.py tests/*.mjs tests/*.cjs
rm -rf __pycache__ tests/__pycache__
tar -xzf /root/autodl-tmp/bobo-src.tar.gz -C /root/autodl-tmp/bobo
rm -f /root/autodl-tmp/bobo-src.tar.gz
sed -i 's/\r$//' deploy/*.sh
bash deploy/run_tests.sh | grep -E "^Ran|^OK|^FAILED|ERROR|FAIL:"
bash deploy/smoke.sh
