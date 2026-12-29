import os
import re
from collections import deque
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path

import numpy as np


def _model_cache():
    env = os.environ.get("MODELSCOPE_CACHE")
    if env:
        base = Path(env)
        return base / "models" if (base / "models").is_dir() else base
    return Path.home() / ".cache/modelscope/models"


MODEL_CACHE = _model_cache()


def _resolve_model(name):
    cache = _model_cache()
    candidates = [
        cache / f"iic--{name}" / "snapshots/master",
        cache / "iic" / name,
        cache / "models" / "iic" / name,
        Path(__file__).resolve().parents[1] / ".models" / name,
    ]
    for path in candidates:
        if (path / "model.pt").is_file():
            return path
    raise FileNotFoundError(f"找不到本地语音模型：{candidates[0]}")


INCOMPLETE_ENDINGS = (
    "但是", "不过", "因为", "所以", "然后", "而且", "并且", "或者", "还是", "如果", "虽然",
    "既然", "比如", "就是", "那个", "这个", "其实", "反正", "本来", "刚才", "突然",
    "我觉得", "我想", "我说", "我今天", "我想问", "你可以", "能不能",
    "嗯", "呃", "额", "啊", "的", "了", "着", "在", "把", "被", "给", "和", "跟", "对", "向", "从",
)
COMPLETE_ENDINGS = (
    "吗", "呢", "吧", "呀", "啦", "嘛", "哦", "呗", "哈", "哈哈", "嗯嗯", "好的", "好呀", "行",
    "晚安", "拜拜", "再见", "你好", "谢谢", "早安", "午安",
    "好不好", "对不对", "是不是", "行不行", "怎么样", "了没", "可以吗", "对吗", "是吗",
)


def endpoint_decision(text: str) -> tuple[str, int]:
    """根据中文中间转写文本判断语义是否完整，返回 (状态, 建议静音帧数)。"""
    raw = (text or "").strip()
    if not raw:
        return "neutral", 24
    if raw.endswith(("…", "...", "，", ",", "、")):
        return "incomplete", 62
    if raw.endswith(("？", "?", "！", "!", "。")):
        core = raw.rstrip("？?!！。")
        if core and not any(core.endswith(w) for w in INCOMPLETE_ENDINGS):
            return "complete", 14
    clean = re.sub(r"[\s，。！？、,.!?~～…]+$", "", raw)
    if not clean:
        return "neutral", 24
    if any(clean.endswith(w) for w in COMPLETE_ENDINGS):
        return "complete", 14
    if len(clean) <= 3 or any(clean.endswith(w) for w in INCOMPLETE_ENDINGS):
        return "incomplete", 62
    return "neutral", 24


EVENT_TAG_MAP = {
    "BGM": "music",
    "Cough": "cough",
    "Sneeze": "sneeze",
    "Laughter": "laughter",
    "Cry": "cry",
    "Applause": "applause",
}
NOISE_HALLUCINATIONS = {
    "yeah", "yes", "yep", "oh", "uh", "um", "hm", "hmm", "ah", "ha", "ok", "okay",
    "you", "bye", "thank you", "thanks", "hey", "hi", "no", "so", "well", "the",
}


def parse_sensevoice(raw_text: str, audio_seconds: float = 2.0) -> tuple[str, list[str]]:
    """从 SenseVoiceSmall 原始输出中提取音频事件标签（咳嗽/音乐/笑声等），并过滤短噪音幻觉。"""
    raw = raw_text or ""
    tags = re.findall(r"<\|([^|>]+)\|>", raw)
    events = []
    for tag in tags:
        mapped = EVENT_TAG_MAP.get(tag)
        if mapped and mapped not in events:
            events.append(mapped)

    try:
        from funasr.utils.postprocess_utils import rich_transcription_postprocess
        cleaned = rich_transcription_postprocess(raw)
    except Exception:
        cleaned = raw
    cleaned = re.sub(r"<\|.*?\|>|[\U0001F000-\U0001FAFF\u2600-\u27BF]", "", cleaned).strip()

    # 短促咳嗽/清嗓/背景音乐常被误转写为极短英文拟声词（如 "yeah"、"oh"），含预录与尾部静音总段长可达 3 秒
    bare = re.sub(r"[\s，。！？、,.!?~～…]+", " ", cleaned).strip().lower()
    has_cjk = bool(re.search(r"[\u4e00-\u9fff]", cleaned))
    if not has_cjk and bare in NOISE_HALLUCINATIONS:
        if audio_seconds < 3.5 or any(e in ("cough", "sneeze", "music", "applause") for e in events):
            cleaned = ""
    # 检测到咳嗽/打喷嚏且仅剩单字语气词，也视作纯咳嗽事件而非说话
    if any(e in ("cough", "sneeze") for e in events) and len(re.sub(r"[\s，。！？,.!?]", "", cleaned)) <= 2:
        cleaned = ""
    return cleaned, events


class Speech:
    """在本机并行处理同一段 16 kHz 单声道音频，不写入录音文件。"""

    def __init__(self):
        import torch
        from funasr import AutoModel

        self.device = "cuda:0" if torch.cuda.is_available() else "cpu"

        def load(name):
            path = _resolve_model(name)
            return AutoModel(
                model=str(path), device=self.device, disable_update=True,
                disable_pbar=True, log_level="WARNING"
            )

        self.asr = load("SenseVoiceSmall")
        self.ser = load("emotion2vec_plus_base")
        self.executor = ThreadPoolExecutor(max_workers=2)

    def transcribe_only(self, audio):
        """只跑 SenseVoiceSmall（不跑 emotion2vec），供流式中间转写与语义断句使用。"""
        res = self.asr.generate(input=audio, cache={}, language="auto", use_itn=True)
        secs = len(audio) / 16000.0 if hasattr(audio, "__len__") else 2.0
        text, _events = parse_sensevoice(res[0]["text"], audio_seconds=secs)
        return text

    def recognize(self, audio):
        asr = self.executor.submit(
            self.asr.generate, input=audio, cache={}, language="auto", use_itn=True
        )
        ser = self.executor.submit(
            self.ser.generate, input=audio, granularity="utterance", extract_embedding=False
        )
        wait([asr, ser])
        secs = len(audio) / 16000.0 if hasattr(audio, "__len__") else 2.0
        text, events = parse_sensevoice(asr.result()[0]["text"], audio_seconds=secs)
        result = ser.result()[0]
        scores = {
            label: float(score)
            for label, score in zip(result["labels"], result["scores"])
        }
        if events:
            scores["_events"] = events
        return text, scores

    def close(self):
        self.executor.shutdown()


class Segmenter:
    """每帧 512 个采样点，32 ms。开口确认与断句分别通知调用方。"""

    def __init__(self):
        from silero_vad import load_silero_vad

        self.model = load_silero_vad()
        self.reset()

    def reset(self):
        self.model.reset_states()
        self.pre_buffer = deque(maxlen=10)  # 约 0.3 秒预录
        self.frames = []
        self.speech_count = 0
        self.silence_count = 0
        self.silence_limit = 38
        self._last_partial_frames = 0
        self._pause_probed = False

    def set_silence_limit(self, frames: int):
        self.silence_limit = max(12, min(75, int(frames)))

    def snapshot(self):
        if self.speech_count < 8 or not self.frames:
            return None
        return np.concatenate(self.frames)

    def should_probe_partial(self):
        if self.speech_count < 8:
            return None
        if self.silence_count == 10 and not self._pause_probed:
            self._pause_probed = True
            return "pause"
        if self.silence_count == 0 and len(self.frames) - self._last_partial_frames >= 25:
            self._last_partial_frames = len(self.frames)
            return "chunk"
        return None

    def _is_speech(self, frame):
        import torch

        with torch.inference_mode():
            return self.model(torch.from_numpy(frame), 16000).item() >= 0.5

    def feed(self, frame):
        speech = self._is_speech(frame)
        if not self.frames:
            self.pre_buffer.append(frame)
            if not speech:
                return None
            self.frames.extend(self.pre_buffer)
        else:
            self.frames.append(frame)

        if speech:
            self.speech_count += 1
            self.silence_count = 0
            self.silence_limit = 38
            self._pause_probed = False
            if self.speech_count == 8:  # 约 0.25 秒有效语音
                return "start"
        else:
            self.silence_count += 1

        if self.silence_count >= self.silence_limit or len(self.frames) >= 938:  # 语义断句或总长 30 秒
            audio = np.concatenate(self.frames) if self.speech_count >= 8 else None
            self.reset()
            return audio
        return None
