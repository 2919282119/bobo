# Bobo 项目进度

整体方案见 [docs/bobo_master_plan.md](docs/bobo_master_plan.md)，项目目标和验收标准见 [docs/human_likeness.md](docs/human_likeness.md)，部署问题见 [docs/deploy_troubleshooting.md](docs/deploy_troubleshooting.md)。每完成一个阶段打一个 tag。

## 版本

| Tag | 日期 | 内容 |
| --- | --- | --- |
| `v0.1-local` | 2026-12-28 | 本机版快照：Mem0 偏好检索、视线跟随、行为仲裁、整体方案文档 |
| `v0.2-server` | 2026-12-28 | P0：全部模型迁到 AutoDL，笔记本经 SSH 隧道访问 |
| `v0.2.1-tidy` | 2026-12-28 | 整理目录：后端模块移到 `app/`，测试按语言分目录，文档集中到 `docs/`；新增「像真人」需求文档 |
| `v0.3-p1-persona` | 2026-12-28 | P1：人格档案 `persona/bobo.json`、关系状态、去 AI 腔与去重、打断续说、没听清反问、30 剧本评测集 |
| `v0.4-p2-emotion-face` | 2026-12-28 | P2：评价式情绪、9 种离散情绪衰减、参数化 SVG 脸部渲染器（四层叠加 + 弹簧平滑）、基础微行为、说话多模态同步 |
| `v0.5-p3-reflex` | 2026-12-28 | P3（本地部分）：事件检测队列 `web/events.mjs`、巨响受惊、鼠标抚摸/戳脸反射、TTS 暂停恢复仲裁 |
| `v0.6-p5-mind` | 2026-12-28 | P5（大脑与作息部分）：四维驱力、思考循环 `/api/think` 与行为原语执行器、内心记忆、惦记清单、反思 `/api/reflect`、哈欠与打盹 |
| `v0.7-p4-vision` | 2026-12-29 | P4：vLLM 部署 Qwen3-VL-8B（实测 1.5s 看图、总显存 31.3 GB）、`/api/scene`、`WorldState` 关键帧、浏览器 30fps Face Landmarker 与自然对视 |
| `v0.8-p3-turn-taking` | 2026-12-29 | P3 完成：流式中间转写（`partial`）、中文语义断句（0.45s/0.77s/2.0s 动态静音阈值）、听时即时表情与半句点头附和 |
| `v0.9-p6-voice` | 2026-12-29 | P6：口语韵律指令、频谱元音口型宽窄联动、Vivian 预合成短音库（嗯/嗯？/诶？/哈哈/叹气/哈欠）与 TTS 对比脚本 |
| `main`（`e7a09a0`） | 2026-12-29 | 实测联调大修：Serena 默认音色 + 音色锚点、去重音、粉白甜心主题 + 动漫小猫嘴、情侣语料动态检索、`Mind` 负反馈锁死修复 + 12 秒追问、视觉阈值调敏、互斥情绪压制 + 单边挑眉 + 声画同步、去刻意傲娇 + 持续 `internal_state` |

## 路线图

- [x] **P0 服务器迁移**（`v0.2-server`）
- [x] **P1 人格、去 AI 腔、评测基础**（`v0.3-p1-persona`）
- [x] **P2 情绪与表情**（`v0.4-p2-emotion-face`）
- [x] **P3 反射、仲裁与对话节奏**（`v0.5-p3-reflex` + `v0.8-p3-turn-taking`）
- [x] **P4 视觉理解**（`v0.7-p4-vision`，人脸识别认人留作后续可选）
- [ ] **P5 内在驱动与关系**（大脑与作息部分已完成 `v0.6-p5-mind`，剩余天气 API 与外部视觉/声音事件接入）
- [x] **P6 声音**（`v0.9-p6-voice`，后续可继续盲听对比 CosyVoice 3 / IndexTTS2 或克隆专属音色）
- [ ] **P7 打磨**

## P0 服务器迁移 ✅

- [x] 代码兼容 Linux（venv 路径、ModelScope 缓存目录）
- [x] 系统朗读改用浏览器 `speechSynthesis`
- [x] 麦克风上行改为 Int16
- [x] `deploy/` 一键部署、启停、冒烟测试、测试脚本
- [x] `Bobo.cmd` 自动建 SSH 隧道，`StopBobo.cmd` 关闭隧道
- [x] 服务器上测试全部通过；语音识别、情感语音、DeepSeek、看图端到端跑通
- [x] 记录部署踩坑和锁定版本
- [ ] **待你验收**：在浏览器里真机试用麦克风插话、情感朗读、摄像头问答

## P1 人格、去 AI 腔、评测基础 ✅

- [x] 细化设计并确认
- [x] `persona/bobo.json` 人格档案（身份：AI 女友、性格数值、喜好、说话风格、边界、示例对话）
- [x] `app/persona.py` 把档案编译成系统提示词，替换 `app/companion.py` 里写死的提示词，新增 `GET /api/persona`
- [x] 关系状态：亲密度和三个关系阶段，持久化到 localStorage
- [x] 去 AI 腔：禁用句式清单、最近用过的说法去重、`length` 字段让回复长短有变化
- [x] 打断续说：停播时记录说到哪儿，下一轮请求带上 `interrupted`
- [x] 没听清就反问
- [x] 场景测试集（30 个剧本 `eval/scenarios.json`）和 AI 腔自动检查（`eval/run_eval.py`）

## P2 情绪与表情 ✅

- [x] 评价式情绪：按「这件事对她意味着什么」产生情绪，心境可以跨天延续
- [x] 离散情绪层（9 种）+ `bobo_emotion` 和 `gesture` 回复字段
- [x] 参数化脸部渲染器（`web/face.mjs`）+ 弹簧插值，替换 CSS 类切换
- [x] 四层叠加：情绪层、活动层、微行为层、反射层
- [x] 基础微行为：自适应眨眼、呼吸、空闲视线扫视
- [x] 说话时的多模态同步：开口微移视线、重读挑眉点头、句末眨眼、回应 LLM 动作指令

## P3 反射、仲裁与对话节奏 ✅

- [x] 事件检测模块（`web/events.mjs` 异步事件队列，支持瞬时刺激与时间窗口聚合）
- [x] 反射：巨响受惊、鼠标抚摸（含连续抚摸害羞躲开）、双击戳脸、凑近
- [x] 仲裁：TTS 暂停与恢复（说话时巨响暂停 0.5s，抚摸不打断），反射层优先
- [x] 流式中间转写（`partial`）+ 中文语义断句（未说完等 2.0s，说完 0.45s 接话）
- [x] 听的时候实时显示字幕、表情跟着关键词变化、半句停顿轻点头附和

## P4 视觉理解 ✅

- [x] `app/scene.py` 场景理解代理、`POST /api/scene`、`/api/see` 优先计数 + Qwen3-VL
- [x] `web/world.mjs` 世界状态、64×48 帧差变化检测、关键帧限流、用户在忙判断
- [x] `deploy/setup_vllm.sh` 与 `deploy/start_vllm.sh`（vLLM 部署 Qwen3-VL-8B，总显存 31.3 GB / 48 GB，实测看图 1.5～2.1 秒）
- [x] 浏览器 Face Landmarker（`web/perception.mjs`）30 fps 视线、自然对视移开、微笑模仿与皱眉/凑近快信号（不可用时自动回退 `/api/gaze`）
- [ ] 人脸识别（认得你，后续可选增强）

## P5 内在驱动与关系

- [x] 驱力：社交欲、好奇、精力、担心（`web/mind.mjs`，按真实时间差演化）
- [x] 思考循环 `/api/think` + 行为原语（`speak` / `express` / `gesture` / `gaze` / `observe_closely` / `remember_followup` / `rest` / `stay_silent`）+ 内心记忆
- [x] 惦记清单（对话自动提取 `follow_up`，到期触发追问）、定期反思 `/api/reflect`
- [x] 作息学习（记录来访时段、久未见面与深夜事件）
- [x] 打哈欠、打盹、被唤醒动画与逻辑
- [ ] 外部天气与节日 API 接入、像人的记性加权衰减

## P6 声音 ✅

- [x] 口语韵律指令增强（允许轻笑、叹气、停顿等自然语言情感指令）
- [x] 预合成短音库（`web/backchannel.mjs` + `deploy/gen_backchannels.py`，用同音色生成嗯/嗯？/诶？/哈哈/叹气/哈欠，零延迟本地播放）
- [x] 嘴型按发音频谱变化（低频圆唇收窄 vs 中高频拉宽嘴角，区分啊/哦/咿/闭嘴）
- [x] TTS 对比评估脚本（`eval/tts_compare.py`）
- [ ] 盲听对比 CosyVoice 3 / IndexTTS2 与定制专属音色（后续可选）

## P7 打磨

- [ ] 流式回复（第一句话就开始合成）
- [ ] 记忆混合检索（向量 + BM25）
- [ ] 反应快慢变化
- [ ] 延迟埋点与优化

## 待办杂项

- [ ] **新服复测验收**：在下一台 AutoDL 实例上重点验收 `e7a09a0` 修复后的 6 项核心体验（12 秒追问与主动开场、视觉变化触发决策、声画情绪同步与微表情、去刻意傲娇的自然对话、粉白新 UI 与小猫嘴），完整问题记录见 [docs/human_likeness.md](docs/human_likeness.md#6-实测暴露的问题根因与修复记录2026-12-29)
- [ ] **非人声音频事件识别（遗留）**：在 Silero VAD 之前增加轻量音频事件分类器（如 PANNs / YAMNet），彻底解决咳嗽、笑声、背景音乐被浏览器回声消除或 VAD 过滤的问题
- [ ] 服务器 `uv` 缓存约 12 GB，空间不够时运行 `uv cache prune`
- [ ] 新服务器上用 `deploy/new_server.ps1` 一键部署的流程尚未实际跑过（脚本只做了语法检查），第一次用到时要盯着输出
- [ ] `tests/python/test_counters.py` 的实图测试缺少样图（`.models/visual-samples/`），本机和服务器都跳过了
