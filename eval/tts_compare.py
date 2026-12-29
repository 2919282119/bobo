"""P6 TTS 语音表现对比脚本：用同一组含笑声、叹气、害羞、安慰的句子生成样本 WAV 供盲听对比。"""
import json
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "eval/tts_samples"
URL = "http://127.0.0.1:8765/api/stream"

LINES = [
    ("01-laugh", "哈哈真的假的，它现在是不是圆得像个球了？", "joy", "开头轻轻笑一声，语气明亮俏皮。"),
    ("02-shy", "突然这么夸我，怪不好意思的……不过我还挺高兴的。", "gentle", "带点害羞停顿，声音放轻。"),
    ("03-sigh", "唉……你后半夜写出来的代码明天还得改，早点睡嘛。", "gentle", "开头轻叹一声，温柔念叨。"),
    ("04-comfort", "辛苦啦，先别硬撑着了，我在这儿陪你待一会儿。", "calm", "语速放慢，轻声安抚，句尾放轻。"),
]


def main(speakers=("Vivian", "Serena")):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for spk in speakers:
        for tag, text, emotion, instruction in LINES:
            req = urllib.request.Request(
                URL,
                method="POST",
                headers={"Host": "127.0.0.1:8765", "Content-Type": "application/json"},
                data=json.dumps({
                    "text": text, "speaker": spk, "emotion": emotion, "instruction": instruction, "rate": 1.05
                }).encode("utf-8"),
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                pcm = resp.read()
            path = OUT_DIR / f"{spk.lower()}_{tag}.wav"
            with wave.open(str(path), "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(24000)
                wav.writeframes(pcm)
            print(f"Saved {path.name} ({len(pcm)/48000:.2f}s)")


if __name__ == "__main__":
    main()
