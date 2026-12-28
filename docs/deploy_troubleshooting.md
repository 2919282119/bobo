# 服务器部署踩坑记录

记录 2026-12-28 首次在 AutoDL 上部署 Bobo（P0）时遇到的问题和解决办法。换机器或重装前先看一遍，大部分问题已经在 `deploy/setup.sh` 里修好了。

## 1. 已验证可用的环境

| 项目 | 版本 |
| --- | --- |
| 机器 | AutoDL RTX 4090 48 GB，驱动 595.71.05 |
| 镜像 | 官方基础镜像：PyTorch 2.5.1 / Python 3.12 / CUDA 12.4 / Ubuntu 22.04（镜像自带的 Python 不用，只用来提供驱动） |
| 磁盘 | 系统盘 30 GB，数据盘 `/root/autodl-tmp` 100 GB |
| Python | 3 个 venv 都是 **3.11.18**（由 `uv` 下载，装在数据盘） |

三个环境的关键版本（完整列表见 [core.txt](../deploy/lock/core.txt)、[tts.txt](../deploy/lock/tts.txt)、[memory.txt](../deploy/lock/memory.txt)）：

| 环境 | 路径 | 关键包 |
| --- | --- | --- |
| 主服务 | `.models/core-env` | torch **2.7.1+cu126**、transformers **5.27.1**、funasr 1.5.0、modelscope 1.40.3、silero-vad 6.3、huggingface-hub 2.8.0、numpy 2.4.6 |
| TTS | `.venv` | torch **2.5.1+cu124**、transformers **4.57.3**、qwen-tts 0.1.1、sox 1.5.0、huggingface-hub 0.36.2 |
| Mem0 | `.models/memory-env` | torch 2.16.0+cpu、mem0ai 1.0.1、qdrant-client 1.16.2、sentence-transformers 6.3.0 |

> [!IMPORTANT]
> **两个 transformers 版本不能合并。** 主服务（SmolVLM2）要 transformers 5.x，而 5.x 要求 torch ≥ 2.6；qwen-tts 0.1.1 固定在 transformers 4.57.3。所以 TTS 必须是独立 venv，由主服务以子进程方式拉起。

## 2. 问题清单

### 2.1 版本与依赖

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `AutoModelForImageTextToText requires PyTorch >= 2.6, but PyTorch was not found`，`/api/look` 返回 503 | transformers 5.x 要求 torch ≥ 2.6，而主环境装的是 2.5.1。报错说「没找到 PyTorch」，**有误导性**，其实是版本太低 | 主环境改用 `torch==2.7.1+cu126`（索引 `https://download.pytorch.org/whl/cu126`）。驱动 595 支持 CUDA 12.6 |
| TTS 子进程启动失败：`ModuleNotFoundError: No module named 'sox'` | 原脚本用 `--no-build-isolation --no-deps` 装 `sox`，venv 里没有 setuptools，构建失败，又被 `|| true` 吞掉了错误 | 直接 `uv pip install sox==1.5.0`（允许构建隔离）。**不要在安装命令后面加 `|| true`** |
| `qwen-tts` 依赖装不齐 | 用了 `--no-deps`，避免它把 transformers 升级上去 | 先手动装好 transformers 4.57.3 等依赖，再 `--no-deps` 装 qwen-tts，见 `setup.sh` 第 3 步 |
| `Warning: flash-attn is not installed` | qwen-tts 的提示 | 可以忽略，用的是 SDPA |
| emotion2vec 提示缺少部分 decoder 参数、silero 的 `DeprecationWarning`、Mem0 的 PostHog 多客户端警告 | 上游库的提示 | 都可以忽略，功能正常 |

### 2.2 网络与下载

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| HuggingFace 下载报 `[Errno 101] Network is unreachable` | AutoDL 服务器直连不了 huggingface.co，`source /etc/network_turbo` 也没用 | 设置 `HF_ENDPOINT=https://hf-mirror.com`（已写进 `setup.sh`） |
| hf-mirror 偶尔返回 `502 Bad Gateway` | 镜像站不稳定 | 直接重试，已下载的文件会保留并续传。连续 3 次重试一般能成功 |
| Google Storage、`media.githubusercontent.com` 上的 MediaPipe 模型可能下载失败 | 同上 | 从本机 `.models/vision/` 直接 `scp` 上去（共 30 MB） |
| ModelScope 下载慢 | 每个文件约 4 MB/s | 正常速度。Qwen3-TTS（3.8 GB）约 15 分钟，不用换源 |
| PyTorch 和 CUDA 相关 wheel 下载约 8 分钟或直接卡死 | 这批 AutoDL 机器直连 `pypi.org` / `download.pytorch.org` 极慢，阿里云 PyTorch 镜像返回 403 | 全部改走清华 PyPI 镜像（`https://pypi.tuna.tsinghua.edu.cn/simple`）：Linux 上标准 `torch==2.7.1` 自带 cu126，`torch==2.5.1` 自带 cu124，无需访问 `download.pytorch.org`（已写入 `setup.sh`） |

### 2.3 磁盘

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| 系统盘只有 30 GB | 模型、venv、各类缓存默认都写到 `~` | `deploy/env.sh` 把 `HF_HOME`、`MODELSCOPE_CACHE`、`UV_CACHE_DIR`、`UV_PYTHON_INSTALL_DIR`、`PIP_CACHE_DIR`、`TORCH_HOME` 全部指向 `/root/autodl-tmp/cache`。**所有脚本都要先 `source deploy/env.sh`** |
| `uv` 缓存占 12 GB | 缓存了多个版本的 torch wheel | 空间不够时运行 `uv cache prune`（或 `uv cache clean`），不影响已装好的环境 |

部署完成后数据盘占用：

| 内容 | 大小 |
| --- | --- |
| `.models/core-env` | 5.7 GB |
| `.models/bobo-tts`（Qwen3-TTS 权重） | 4.3 GB |
| `.models/memory-env` | 1.3 GB |
| `cache/huggingface`（SmolVLM2 等） | 6.7 GB |
| `cache/modelscope`（SenseVoice、emotion2vec） | 2.0 GB |
| `cache/uv`（可清理） | 12 GB |
| 合计 | 约 32 GB |

### 2.4 Windows → Linux 代码差异

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| 找不到 TTS / Mem0 子进程的 Python | 代码写死了 Windows 路径 `Scripts/python.exe` | Linux 上用 `bin/python`，按 `sys.platform` 选择（`app/streaming.py`、`app/local_memory.py`） |
| 找不到 SenseVoice / emotion2vec | ModelScope 的缓存目录结构不同：Windows 上是 `iic--名称/snapshots/master`，用 `local_dir` 下载后是 `models/iic/名称` | `app/speech.py` 的 `_resolve_model()` 会依次尝试几种路径，并读取 `MODELSCOPE_CACHE` 环境变量 |
| 系统朗读不可用 | Linux 上没有 Windows SAPI（`win32com`） | 改用浏览器的 `speechSynthesis`；`/api/voice` 在没有 SAPI 时返回 503 |
| 服务器上 `bash xxx.sh` 报 `$'\r': command not found` | Windows 签出文件时把 `.sh` 转成了 CRLF | 已加 `.gitattributes`（`*.sh text eol=lf`）。临时处理：`sed -i 's/\r$//' deploy/*.sh` |

### 2.5 本机操作（Windows / PowerShell）

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `tar ... \| ssh ... "tar -x"` 报 `gzip: stdin: not in gzip format` | PowerShell 5.1 的管道会改写二进制流 | 先在本机生成压缩包，再用 `scp` 传上去 |
| `ssh ... "python -c '...'"` 报引号或语法错误 | PowerShell → ssh → bash 三层引号转义很容易出错 | 把命令写成 `.sh` 脚本，`scp` 上去再执行（`deploy/smoke.sh`、`deploy/run_tests.sh` 就是这么来的） |
| AutoDL 只给了密码登录 | 默认配置 | 本机 `ssh-keygen -t ed25519`，把公钥追加到服务器的 `~/.ssh/authorized_keys`，之后都免密（`Bobo.cmd` 需要用 `BatchMode`） |
| `git push` 报 `Failed to connect to github.com port 443 via 127.0.0.1` 或 `Connection was reset` | 直连 GitHub 不稳定，全局 git 代理端口不对 | 本机代理端口是 **7897**（备选 7890）。本仓库已配置 `git config --local http.https://github.com.proxy http://127.0.0.1:7897`，只对 GitHub 生效。代理没开时会推送失败，先开代理 |

## 3. 下次全新部署的步骤

预计 40～50 分钟，主要时间花在下载上。

> [!WARNING]
> **释放实例会连数据盘一起删掉**，环境和模型（约 32 GB）都要重装。只是暂时不用的话，在控制台选「关机」而不是「释放」：数据盘会保留，下次开机直接 `start.sh`（关机期间可能按数据盘容量少量计费，以平台规则为准）。

### 一键方式（推荐）

选好镜像、开机、拿到 SSH 地址和端口后，在本机项目根目录运行：

```powershell
.\deploy\new_server.ps1 -ServerHost connect.xxx.seetacloud.com -Port 12345
```

脚本依次完成：写 `remote.env`、配免密登录（输入一次密码）、打包上传代码、上传本机 `.models/vision/` 的三个文件、上传 `.env`、运行 `setup.sh`、启动并冒烟测试。最后双击 `Bobo.cmd`。

`setup.sh` 中途失败（比如 hf-mirror 502）时，在服务器上重新运行 `bash deploy/setup.sh` 即可，装好的部分会跳过。

### 手动方式

1. 选**官方基础镜像**（PyTorch + CUDA 12.x + Ubuntu 22.04），不要用社区镜像；数据盘至少 80 GB。
2. 本机配好免密：`type $HOME\.ssh\id_ed25519.pub | ssh -p 端口 root@地址 "cat >> ~/.ssh/authorized_keys"`。
3. 把代码传到 `/root/autodl-tmp/bobo`：可以 `git clone`；服务器连 GitHub 不稳时，在本机打包后 `scp`。
4. 把本机 `.models/vision/` 的三个文件 `scp` 到服务器同名目录（避免 Google 下载失败）。
5. 运行 `bash deploy/setup.sh`。如果 hf-mirror 报 502，重新运行即可，已经装好的部分会跳过。
6. 写好 `.env`（`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`），然后运行 `bash deploy/smoke.sh`。确认三项都正常：`TTS OK`、对话返回 `"local": false`、`see:` 有画面描述。
7. 运行 `bash deploy/run_tests.sh`，全部 OK。
8. 本机写好 `remote.env`，双击 `Bobo.cmd`。

## 4. 换机器时要注意

- **换 50 系显卡**（5090 等）：主环境的 torch 要换成支持 CUDA 12.8 的版本（`cu128`），TTS 环境的 torch 2.5.1 不支持 50 系，也要一起升级，并重新验证 qwen-tts。
- **只有 24 GB 显存**：P0 当前占用约 7.5 GB，没有压力；P4 加上 Qwen3-VL 后要重新估算，见 [bobo_master_plan.md](bobo_master_plan.md) 的 2.2 节。
- **升级 transformers 或 qwen-tts**：TTS 的 `app/workers/tts_worker.py` 依赖 Qwen3-TTS 的内部接口（前向钩子、`code_predictor`），升级后必须用 `deploy/smoke.sh` 验证语音合成。
