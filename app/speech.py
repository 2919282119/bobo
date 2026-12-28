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

    def recognize(self, audio):
        from funasr.utils.postprocess_utils import rich_transcription_postprocess

        asr = self.executor.submit(
            self.asr.generate, input=audio, cache={}, language="auto", use_itn=True
        )
        ser = self.executor.submit(
            self.ser.generate, input=audio, granularity="utterance", extract_embedding=False
        )
        wait([asr, ser])
        text = rich_transcription_postprocess(asr.result()[0]["text"])
        text = re.sub(r"<\|.*?\|>|[\U0001F000-\U0001FAFF\u2600-\u27BF]", "", text)
        result = ser.result()[0]
        scores = {
            label: float(score)
            for label, score in zip(result["labels"], result["scores"])
        }
        return text.strip(), scores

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
            if self.speech_count == 8:  # 约 0.25 秒有效语音
                return "start"
        else:
            self.silence_count += 1

        if self.silence_count >= 38 or len(self.frames) >= 938:  # 静音 1.2 秒或总长 30 秒
            audio = np.concatenate(self.frames) if self.speech_count >= 8 else None
            self.reset()
            return audio
        return None
