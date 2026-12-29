#!/usr/bin/env python3
"""利用已启动的本地 Bobo TTS 服务（Qwen3-TTS）预合成常用短音 WAV 到 web/audio/backchannels/。"""
import json
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "web/audio/backchannels"
URL = "http://127.0.0.1:8765/api/stream"

CLIPS = [
    ("hmm", "嗯……", "calm", "轻声思考拉长音，像在想事情。"),
    ("huh", "嗯？", "smile", "极短促轻声上扬，像被打断时回应对方。"),
    ("eh", "诶？", "joy", "轻快好奇，微微惊讶。"),
    ("yeah", "嗯。", "gentle", "极轻柔简短地点头附和。"),
    ("haha", "哈哈。", "joy", "自然轻笑两声，轻松愉悦。"),
    ("sigh", "唉……", "gentle", "轻轻叹一口气，声音放轻。"),
    ("yawn", "唔……哈……", "calm", "困倦轻柔地打个小哈欠，声音放轻。"),
]


def synth_clip(name: str, text: str, emotion: str, instruction: str, speaker: str = "Serena"):
    req = urllib.request.Request(
        URL,
        method="POST",
        headers={"Host": "127.0.0.1:8765", "Content-Type": "application/json"},
        data=json.dumps({
            "text": text,
            "speaker": speaker,
            "emotion": emotion,
            "instruction": instruction,
            "rate": 1.05,
        }).encode("utf-8"),
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        pcm = resp.read()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / f"{name}.wav"
    with wave.open(str(out), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(pcm)
    print(f"OK {name}.wav ({len(pcm)} bytes, {len(pcm)/48000:.2f}s)", flush=True)


def main():
    for clip in CLIPS:
        synth_clip(*clip)


if __name__ == "__main__":
    main()
