# Bobo · AI 女友

## 项目简介

Bobo 是一个运行在网页里的中文 AI 女友：屏幕上是一张会动的动漫电子脸，她能听你说话、看你的摄像头画面、用带情绪的声音回应你。她知道自己是 AI，但有自己的性格、心情和记性。**项目的目标是让她的表现尽可能像真人**，靠的是行为，不是长相。

**预期效果**
- **自然的对话**：不抢话也不冷场，你说一半停顿她会等；你打断她，她会停下来听，必要时接着刚才的话说；回复有长有短，不是固定的"共情 + 复述 + 提问"。
- **一直在动、有即时反应**：会眨眼、呼吸、发呆；被吓到、被摸、有人出现时 150 ms 内就有反应；思考时眼睛往上看，深夜会打哈欠、打盹。
- **有自己的状态**：情绪来自"这件事对她意味着什么"，有喜好、小脾气，会主动开口，也会在你想安静时安静。
- **看得懂你**：能理解你在做什么、认得你和陌生人，视线会跟着你。
- **记得你、惦记你**：会追问你提过的事，对你有印象，知道你的作息。

**架构**：浏览器负责感知、反射和渲染，以及情绪、驱力、记忆这些状态；所有模型（语音识别、语音合成、视觉）运行在租用的 GPU 服务器上；思考交给 DeepSeek API。

**当前进度**：P0～P6 核心能力已全部上线（服务器部署、人格与去 AI 腔、参数化 9 种情绪脸部、事件队列与反射仲裁、流式中间转写与语义断句、vLLM Qwen3-VL-8B 场景理解与 30 fps 浏览器视线、四维驱力与思考循环、频谱元音口型与预合成短音），剩余 P7 打磨（流式首句合成与延迟埋点），见 [TODO.md](TODO.md)。

**文档导览**

| 想了解 | 看这里 |
| --- | --- |
| 目标、诊断、14 个目标场景 | [docs/human_likeness.md](docs/human_likeness.md) |
| 整体技术方案与路线图 | [docs/bobo_master_plan.md](docs/bobo_master_plan.md) |
| 进度与待办 | [TODO.md](TODO.md) |
| 服务器部署与踩坑 | [docs/deploy_troubleshooting.md](docs/deploy_troubleshooting.md) |

## 项目结构

```text
├─ README.md  TODO.md            说明与进度
├─ Bobo.cmd  StopBobo.cmd        双击启动 / 停止（自动建 SSH 隧道）
├─ server.py                     服务入口（aiohttp，127.0.0.1:8765）
├─ app/                          后端模块
│   ├─ persona.py                人格档案编译与 AI 腔检查
│   ├─ companion.py              DeepSeek 对话与上下文组装
│   ├─ speech.py                 VAD 断句、SenseVoice 转写、emotion2vec 语气
│   ├─ streaming.py              情感语音子进程管理
│   ├─ vision.py  counters.py    看图问答、人数与手指计数
│   ├─ local_memory.py           Mem0 偏好检索子进程管理
│   ├─ voice.py                  Windows 系统朗读（仅本机运行时可用）
│   └─ workers/                  独立 venv 中运行的子进程：tts_worker.py、memory_worker.py
├─ persona/                      人格档案（bobo.json）
├─ eval/                         30 剧本场景测试集与 AI 腔评测脚本
├─ web/                          前端（原生 HTML/CSS/JS，无需打包）
├─ tests/
│   ├─ python/                   后端单元测试
│   ├─ js/                       前端单元测试（node --test）
│   └─ browser/                  Playwright 浏览器测试，截图输出到 screenshots/（不入库）
├─ deploy/                       服务器部署、启停、冒烟测试；lock/ 为锁定版本
├─ docs/
│   ├─ human_likeness.md         目标：让她像真人（需求、诊断、原则、目标效果）
│   ├─ bobo_master_plan.md       整体技术方案与路线图
│   ├─ vision_plan.md            视觉理解方案（P4）
│   ├─ deploy_troubleshooting.md 服务器部署踩坑记录
│   ├─ architecture.md           v0.1 实现的复现指南
│   └─ art.md                    美术素材生成记录
└─ samples/                      情感语音示例

## 服务器部署（推荐）

所有模型运行在租用的 GPU 服务器上（当前为 AutoDL RTX 4090 48 GB），笔记本只需浏览器和 SSH。整体方案见 [docs/bobo_master_plan.md](docs/bobo_master_plan.md)，部署遇到问题先看 [docs/deploy_troubleshooting.md](docs/deploy_troubleshooting.md)。

**换新服务器**：开机拿到 SSH 地址和端口后，本机运行 `.\deploy\new_server.ps1 -ServerHost 地址 -Port 端口`，会自动完成免密登录、上传代码、安装环境、下载模型和冒烟测试（约 40 分钟）。注意「释放实例」会删除数据盘，不用时选「关机」更省事。详见 [docs/deploy_troubleshooting.md](docs/deploy_troubleshooting.md)。

**服务器端**（代码放在 `/root/autodl-tmp/bobo`，环境、缓存和模型全部在数据盘）：

```bash
bash deploy/setup.sh      # 首次：建 3 个 venv（主服务 / TTS / Mem0）并下载全部模型
# 把 DEEPSEEK_API_KEY、DEEPSEEK_BASE_URL 写入 .env
bash deploy/start.sh      # 在 tmux 会话 bobo 中启动，只监听 127.0.0.1:8765
bash deploy/smoke.sh      # 重启并冒烟测试：情感语音、对话、看图
bash deploy/run_tests.sh  # 运行 Python 测试
bash deploy/sync.sh       # 本机打包上传 bobo-src.tar.gz 后：替换代码、跑测试和冒烟测试
bash deploy/stop.sh
```

**笔记本端**：复制 `remote.env.example` 为 `remote.env` 填好 SSH 地址，配置免密登录后双击 [Bobo.cmd](Bobo.cmd)。它会建立 `ssh -L 8765:127.0.0.1:8765` 隧道并打开 http://127.0.0.1:8765 。浏览器访问的仍是 localhost，所以麦克风和摄像头权限照常可用。[StopBobo.cmd](StopBobo.cmd) 关闭隧道。没有 `remote.env` 时退回本机运行。

「系统朗读」改用浏览器自带的 `speechSynthesis`，在笔记本上用 Edge/Chrome 的中文语音播放。麦克风上行改为 16 位整数，带宽减半。

## 本机 Mem0 与行为仲裁

主服务使用独立子进程预热 Mem0，中文向量模型在 CPU 离线运行。普通对话有超过三条偏好时，按当前问题检索最多三条。预热、忙碌或失败时沿用原有偏好列表。检索超过一秒会停止记忆子进程，重启服务可恢复。原有 DeepSeek 对话仍会收到选中的偏好，智能问候仍使用完整偏好。没有启用 Mem0 云服务。

浏览器仍保留唯一持久记录。Mem0 每次在内存中索引本轮提供的偏好，关闭推理提取和遥测，完成后清空索引和历史。旧对话继续使用 BM25。重建时沿用主环境中的 sentence-transformers 和 PyTorch，在项目根目录运行以下命令。

```powershell
python -m venv --system-site-packages --without-pip .models/memory-env
uv pip install --python .models/memory-env/Scripts/python.exe --no-deps mem0ai==1.0.1 qdrant-client==1.16.2 portalocker posthog diskcache pytz sqlalchemy grpcio backoff "protobuf>=5.29,<6" greenlet
python -c "from huggingface_hub import snapshot_download; snapshot_download('BAAI/bge-small-zh-v1.5',local_dir='.models/bge-small-zh',allow_patterns=['*.json','vocab.txt','model.safetensors','1_Pooling/*'])"
python -B -X utf8 -m unittest discover -s tests/python -p test_local_memory.py -v
```

行为验收覆盖三种冲突。等待智能问候时允许即时表情，表情尚未结束时丢弃迟到的问候。用户插话或清空记录后旧意图失效。智能问候超过 12 秒后不补发。普通对话不受此时限影响。

在这台 Windows 电脑上双击 [Bobo.cmd](Bobo.cmd) 即可打开 [Bobo](http://127.0.0.1:8765/)。已有服务时复用它。手动运行时请用原项目的 Python 3.11 环境。

```powershell
python -B -X utf8 server.py --open
```

- 推荐用本机 Chrome 或 Edge。点击面部展开或收起操作栏，按 Enter 展开并输入，Esc 收起。点击「嗨」听到招呼，右上角喇叭切换自动朗读。打开设置，选择温暖细心、俏皮好奇或安静内敛，再选声音、调语速并试听。朗读默认「稍快」，可以调回「自然」。试听只在本机合成。
- 输入文字按回车发送。点「开始语音」后授权麦克风，显示「聆听中」时即可连续说话。模型后台预热需要几十秒，期间可以打字。点「结束语音」会处理最后一段有效语音。
- 可以试着说「今天有点累」，等 Bobo 开始思考后接着说「不过我把最难的事做完了」。它会把未回复的两句话放在一起回应。开始朗读后再说话会停播并开启新一轮。
- 输入框左侧的摄像头默认关闭。开启后，等预览显示「本机感知中」，就可以问「画面里有几个人？」「我伸了几根手指？」「我手里拿的是什么？」。换个手势，45 秒内接着问「那现在呢？」，Bobo 会重新看当前画面。用语音提问时，请把手掌和指尖完整留在镜头里，直到预览显示结果。
- 摄像头开启、网页可见时，本机通过 /api/gaze 以最多约 15 帧/秒追踪最大人脸的双眼中点，另每 2 秒分析一次动作。收起操作栏不停止采集，点设备提示可重新展开。连续两帧识别到同一新动作时，空闲的 Bobo 会短暂改变表情。隐藏页面会暂停摄像头感知，点击预览的关闭按钮可停用。已经开启的麦克风在后台仍会监听，离开前可以点「结束语音」。
- 右上角「对话记录」可查看和清空偏好及对话。设置可关闭跨刷新记忆。关闭网页会停止采集。自行从命令行或脚本启动的服务可在启动窗口按 Ctrl+C 关闭。

## 情绪和主动陪伴

右上角设置里展开「查看情绪变化」，可以看到用户与 Bobo 各自的效价和唤醒度。默认只在当前页面保留。开启「随本地记忆保存情绪」后，刷新会按经过的时间衰减。清空对话也会重置状态。

[网页 Agent](web/agent.mjs) 处理有效回复、输入、打断、动作、空闲和清空事件。它把融合情绪标签映射为 VA 坐标，模态冲突或高不确定性时降低权重，离线时用关键词近似。用户与 Bobo 分别以 15 分钟和 8 分钟的半衰期回归基线。参数为体验初值，不能用来测量真实情绪。两者的状态和选定的陪伴风格会影响下一轮对话、语气和表情。

回复结束后，页面可见且空闲约 1 分钟，Bobo 会根据状态选择一句本地关心语。每轮最多一次，至少间隔 5 分钟。输入、发言、等待回复、朗读、打开设置或记录时不会发起。说「我想安静一下」可取消本轮关心。主动朗读默认关闭，可单独开启，并受总朗读开关控制。主动关心默认采用本地规则。开启「让 DeepSeek 决定是否问候」后，每次满足条件会额外请求一次模型，可能计费，模型也可以选择保持安静。问候会随本轮回复进入后续对话历史。

明确评价上一轮陪伴方式时，模型会给出正向、负向或中性反馈。网页把累计分限制在 −3 到 3。负反馈取消本轮问候，后续延长等候并减少追问，正反馈可逐步恢复节奏。清空记忆会一并重置反馈和情绪，并通知同一浏览器、同一地址的其他标签页。

## 情感语音

同一句「我在呀。想和我聊聊今天发生的事吗？」可以对比 [温柔版](samples/gentle.wav) 和 [轻快版](samples/joy.wav)。两段都使用本机 Vivian 音色合成。

对话模型一次返回完整回复、表情、语气和一句具体的朗读指令。网页显示完整回复时算作已回答，之后插话会停止合成和播放，并开启新一轮。[本机合成器](app/workers/tts_worker.py) 用 [Qwen3-TTS 1.7B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice) 合成中文，每 6 个语音帧解码一次。浏览器边收边播放 24 kHz 单声道 PCM，嘴型跟随音量变化。「减少动态效果」模式下嘴型固定。语速滑块对情感声音提供快慢指令，实际时长因句子和语气而异。

服务启动时会预加载模型。首次预热可能需要几十秒。选「系统朗读」可直接使用 Windows Huihui。情感语音不可用且尚未开播时会自动回退，已开播的句子中断后不会从头重播。插话时浏览器立即停掉所有排队音频，服务收到断开信号后停止该句合成。

这台电脑已配置完成。只有需要重建语音环境时才执行下列命令。使用装有原项目依赖和 CUDA 版 PyTorch 的 Python 3.11，另需 uv。主服务继续用原环境运行，语音子进程单独使用本目录的 `.venv`，以免两个 transformers 版本相互影响。

```powershell
python -m venv --system-site-packages --without-pip .venv
uv pip install --python .venv/Scripts/python.exe --no-deps qwen-tts==0.1.1 transformers==4.57.3 huggingface-hub==0.36.2 einops==0.8.2 accelerate==1.12.0 setuptools==80.9.0 wheel==0.48.0 tokenizers==0.22.2
uv pip install --python .venv/Scripts/python.exe --no-build-isolation --no-deps sox==1.5.0
python -X utf8 -c "from modelscope import snapshot_download; snapshot_download('Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice', local_dir='.models/bobo-tts')"
```

模型文件约 4.5 GB。加速路径针对以上版本和本机 CUDA 显卡，采用 PyTorch SDPA 和 CUDA Graph。当前预设音色合成不需要 SoX 命令行工具。

## 摄像头问答

每次看图回答都取摄像头当前的一帧，无法统计整段视频里先后出现的不同人物。人数取人脸数和人体数的较大值。遮挡、远景、镜面反射和画面里的照片都可能干扰判断。手势按实际伸出的手指数计算，最多识别两只手，双手会分别计数并求和。单手表示 6 到 10 的约定手势暂未支持。普通物品、颜色和衣着由小型视觉模型描述，细节可能出错。

本机已经配置好。换电脑复现时，先配好下方主服务环境，包括 NumPy、Pillow 和 MediaPipe 所需的通用依赖，并将 [SmolVLM2](https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct) 缓存到 Hugging Face 默认目录。以下命令在项目根目录执行，使用与主服务相同的 Python 3.11。`--no-deps` 沿用主环境已有依赖，四个指定包放在项目内。

```powershell
uv pip install --python (Get-Command python).Source --target .models/vision-runtime --no-deps mediapipe==0.10.21 protobuf==4.25.8 opencv-python-headless==4.12.0.88 absl-py==2.3.1
New-Item -ItemType Directory -Force -Path .models/vision | Out-Null
curl.exe -fLSs -o .models/vision/hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
curl.exe -fLSs -o .models/vision/efficientdet_lite2.tflite https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float32/1/efficientdet_lite2.tflite
curl.exe -fLSs -o .models/vision/yunet.onnx https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx
```

## 本机配置与数据

程序仅监听 127.0.0.1:8765。请固定使用同一个浏览器和地址，避免将浏览器的多份本地存储混在一起。本项目不写入相邻的 desk_senti_robot。

| 组件 | 运行方式 |
| --- | --- |
| 对话 | 优先读取环境变量，其次读取本目录 .env，再读取 ../desk_senti_robot/.env 中的 DEEPSEEK_API_KEY 和 DEEPSEEK_BASE_URL。沿用 deepseek-flash。连接失败时标注本地模式，只能根据关键词做简短回复。 |
| 语音感知 | 本机 Silero VAD，FunASR 并行调用 SenseVoiceSmall 和 emotion2vec_plus_base。使用 ~/.cache/modelscope/models/iic--模型名/snapshots/master 的现有快照。 |
| 视觉 | SmolVLM2-500M 负责微笑、挥手、低头和一般看图问答。[Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) 提取手部关键点，[EfficientDet-Lite2](https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector) 和 [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 分别检测人体与人脸。 |
| 中文朗读 | 默认本机 Qwen3-TTS，支持 Vivian、Serena 和 Ryan。另可使用 Windows SAPI。 |
| 记忆 | 当前浏览器 localStorage 明文保留最近 100 轮和最多 20 条已提取的记忆。使用中文分词和 BM25 从较早的用户发言中检索相关话题。关闭后仅在本页保留新对话。 |

麦克风、摄像头和合成音频通过回环地址在本机处理，Bobo 不保存原始录音或照片。DeepSeek 接收当前文本、各段语气分数、可用的动作或画面文字描述（包括计数）、陪伴风格、情绪坐标、反馈、最近 8 轮对话、最多 3 条相关旧对话和偏好。清除浏览器记录只影响本机。语音分类分数不能当作用户真实情绪的概率。

16 kHz 单声道，每 512 个采样点一帧，保留约 0.3 秒预录。累计 8 帧有效语音时停止朗读、作废未完成的回复。连续静音 38 帧或接近 30 秒时断句。新段为空时保留前文。请求一旦发送，即使旧回复已作废，模型服务也可能计费。

## 验证

```powershell
$env:HF_HUB_OFFLINE='1'
python -B -X utf8 -m unittest discover -s tests/python -p 'test_*.py' -v
node --test (Get-ChildItem tests\js -Filter "*.test.mjs").FullName
```

使用本机现有依赖。主要包括 aiohttp、openai、python-dotenv、numpy、torch、torchaudio、funasr、modelscope、silero-vad、transformers 5.17.0、pillow、pywin32、soundfile 和 scipy。语音、视觉模型集成测试使用本机缓存，服务路由测试使用模拟模型。如果 Windows 报错 1455，可在启动网页服务前先跑完 Python 测试，避免同时加载两份模型。

[计数测试](tests/python/test_counters.py) 使用 `.models/visual-samples/` 下的公开样图。手部几何测试无需下载模型。新环境若跳过实图测试，可备好上面的计数模型，再按以下命令下载 [MediaPipe 测试图](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/testdata/vision)、[Ultralytics 双人图](https://github.com/ultralytics/ultralytics/blob/main/ultralytics/assets/zidane.jpg) 和 [数字手势示例](https://github.com/ardamavi/Sign-Language-Digits-Dataset/tree/master/Examples)，单独运行计数测试。

```powershell
$samples = '.models/visual-samples'
New-Item -ItemType Directory -Force -Path $samples | Out-Null
foreach ($name in 'fist','pointing_up','thumb_up','victory','right_hands','left_hands_rotated','portrait','pose','burger') {
    curl.exe -fLSs -o "$samples/$name.jpg" "https://storage.googleapis.com/mediapipe-assets/$name.jpg"
}
curl.exe -fLSs -o "$samples/zidane.jpg" https://raw.githubusercontent.com/ultralytics/ultralytics/main/ultralytics/assets/zidane.jpg
foreach ($i in 1..5) {
    curl.exe -fLSs -o "$samples/sign$i.jpg" "https://raw.githubusercontent.com/ardamavi/Sign-Language-Digits-Dataset/master/Examples/example_$i.JPG"
}
python -B -X utf8 -m unittest discover -s tests/python -p 'test_counters.py' -v
```

服务启动后可另跑浏览器测试。需要 Node 22、Playwright 和 Chrome。下方路径指向本机已有 Playwright。默认模拟对话请求，使用模型附带样音和 Chrome 模拟摄像头，不打开真实设备。可选环境变量 BOBO_LIVE=1 将第一条样音的转写和分数发给 DeepSeek。

```powershell
$env:NODE_PATH="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
$env:BOBO_TTS='1'  # 要求两次朗读都使用本机情感语音，并检查嘴型随音量变化
node tests/browser/browser.cjs
node tests/browser/agent-browser.cjs
node tests/browser/vision-browser.cjs
```

样音开头的「开放」在部分切帧位置会被转写成「开饭」。固定样音测试检查开头词，浏览器测试检查完整时间段并报告开头误差。emotion2vec 加载会提示缺少部分 decoder 参数，当前可以输出 9 项分数。真人识别准确率、房间回声下的误打断率和实际朗读听感尚未量化验证。

[场景及角色的生成记录](docs/art.md)
