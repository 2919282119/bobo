"""Qwen3-TTS 使用独立的 transformers 版本，常驻子进程复用 GPU 权重。"""
import asyncio
import json
import math
import struct
import sys

from .companion import ROOT, STYLES


PYTHON = ROOT / (".venv/Scripts/python.exe" if sys.platform == "win32" else ".venv/bin/python")
WEIGHTS = ROOT / ".models/bobo-tts/model.safetensors"


SPEAKER_ANCHOR = {
    "Serena": "年轻可爱的少女女声，音色始终保持清甜稳定。",
    "Vivian": "明亮清脆的年轻女声，音色始终保持稳定。",
    "Ryan": "温和自然的年轻男声，音色始终保持稳定。",
}


def speech_request(data):
    text = data["text"]
    rate = float(data.get("rate", 1))
    speaker = data.get("speaker", "Vivian")
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 500:
        raise ValueError("朗读内容无效")
    if speaker not in ("Vivian", "Serena", "Ryan") or not math.isfinite(rate):
        raise ValueError("声音或语速无效")
    style = STYLES.get(data.get("emotion"), STYLES["smile"])
    detail = data.get("instruction")
    if isinstance(detail, str) and detail.strip() and detail.strip() != style:
        style += detail.strip()[:80]
    if rate != 1:
        style += ("语速" + ("明显" if abs(rate - 1) > .15 else "稍微")
                  + ("放慢。" if rate < 1 else "加快。"))
    anchor = SPEAKER_ANCHOR.get(speaker, "")
    if anchor and speaker == "Serena":
        style = anchor + style
    return {"text": text.strip(), "speaker": speaker, "instruction": style}


class VoiceEngine:
    def __init__(self):
        self.process = None
        self.lock = asyncio.Lock()

    async def start(self):
        if self.process and self.process.returncode is None:
            return
        if not PYTHON.exists() or not WEIGHTS.exists():
            raise FileNotFoundError("未安装本机情感语音")
        self.process = await asyncio.create_subprocess_exec(
            str(PYTHON), "-B", "-X", "utf8", "-u", str(ROOT / "app/workers/tts_worker.py"),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, cwd=ROOT
        )

    async def close(self):
        child, self.process = self.process, None
        if child and child.returncode is None:
            child.terminate()
            await child.wait()

    async def generate(self, params, send):
        # 单个合成器按序处理。客户端打断时通知 GPU 停止，并读完本条尾标记。
        async with self.lock:
            await self.start()
            child = self.process
            child.stdin.write(json.dumps(params).encode() + b"\n")
            cancelled = False
            try:
                while True:
                    async with asyncio.timeout(60):
                        size, = struct.unpack("<I", await child.stdout.readexactly(4))
                        if not size:
                            return
                        if size > 65536:
                            raise RuntimeError("情感语音合成失败")
                        pcm = await child.stdout.readexactly(size)
                    if not cancelled:
                        try:
                            await send(pcm)
                        except ConnectionError:
                            child.stdin.write(b"\n")
                            cancelled = True
            except (asyncio.IncompleteReadError, TimeoutError, asyncio.CancelledError):
                await self.close()
                raise
