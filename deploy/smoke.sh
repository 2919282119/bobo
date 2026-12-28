#!/usr/bin/env bash
# 重启服务并做一次端到端冒烟测试：首页、情感语音流、对话接口
cd /root/autodl-tmp/bobo
source deploy/env.sh
bash deploy/stop.sh >/dev/null 2>&1
sleep 2
: > bobo.log
bash deploy/start.sh
echo "== 等待 TTS 预热（最多 180 秒）"
for i in $(seq 1 36); do
  code=$(curl -s -o /tmp/tts.pcm -w '%{http_code}' -H 'Host: 127.0.0.1:8765' -H 'Content-Type: application/json' \
    -d '{"text":"我在呀，今天过得怎么样？","speaker":"Vivian","emotion":"gentle"}' http://127.0.0.1:8765/api/stream)
  if [ "$code" = "200" ] && [ -s /tmp/tts.pcm ]; then
    echo "TTS OK: $(stat -c %s /tmp/tts.pcm) bytes PCM (~$(( $(stat -c %s /tmp/tts.pcm) / 48000 )) s)"
    break
  fi
  sleep 5
done
[ "$code" = "200" ] || { echo "TTS FAILED (last code $code)"; grep -iE "error|Traceback|No module" bobo.log | tail -n 10; }
echo "== 对话接口"
curl -s -H 'Host: 127.0.0.1:8765' -H 'Content-Type: application/json' \
  -d '{"parts":[{"text":"今天有点累","scores":{}}],"history":[],"notes":[]}' http://127.0.0.1:8765/api/chat
echo
echo "== 视觉模型预热与看图"
curl -s -o /dev/null -w "look warmup: %{http_code} %{time_total}s\n" -H 'Host: 127.0.0.1:8765' -X POST http://127.0.0.1:8765/api/look
.models/core-env/bin/python - <<'PY'
import base64, io, json, urllib.request
from PIL import Image
img = Image.open("web/bobo.png").convert("RGB"); img.thumbnail((640, 640))
buf = io.BytesIO(); img.save(buf, "JPEG")
req = urllib.request.Request("http://127.0.0.1:8765/api/see", method="POST",
    headers={"Host": "127.0.0.1:8765", "Content-Type": "application/json"},
    data=json.dumps({"question": "画面里是什么东西？", "image": base64.b64encode(buf.getvalue()).decode()}).encode())
print("see:", json.loads(urllib.request.urlopen(req, timeout=60).read()))
PY
nvidia-smi --query-gpu=memory.used --format=csv,noheader
