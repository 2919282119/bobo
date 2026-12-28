"""仅在语音专用虚拟环境中运行。标准输出为长度前缀 + 24 kHz PCM。"""
import json
import os
import struct
import sys
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace


def capture_predictor(talker):
    """固定单样本、15 个残差码本，避免每个音频帧重复调度小模型。"""
    import torch

    predictor = talker.code_predictor
    example = talker.codec_head.weight.new_zeros(1, 2, talker.config.hidden_size)

    def predict():
        codes = []
        cache = None
        for step in range(talker.config.num_code_groups - 1):
            output = predictor(
                inputs_embeds=example if step == 0 else None,
                input_ids=codes[-1] if step else None,
                generation_steps=step, past_key_values=cache, use_cache=True,
                attention_mask={"full_attention": None}
            )
            cache = output.past_key_values
            # 沿用模型的 top_k=50、temperature=0.9，用 GPU 上的指数分布采样。
            values, indices = output.logits[:, -1].float().topk(50)
            noise = torch.empty_like(values).exponential_().log_()
            choice = (values / .9 - noise).argmax(-1, keepdim=True)
            codes.append(indices.gather(1, choice))
        return torch.cat(codes, dim=1)

    stream = torch.cuda.Stream()
    stream.wait_stream(torch.cuda.current_stream())
    with torch.cuda.stream(stream):
        for _ in range(3):
            predict()
        graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(graph, stream=stream):
            result = predict()
    torch.cuda.current_stream().wait_stream(stream)

    def replay(inputs_embeds, **kwargs):
        example.copy_(inputs_embeds)
        graph.replay()
        return SimpleNamespace(sequences=result.clone())

    predictor.generate = replay


def load():
    os.environ["HF_HUB_OFFLINE"] = "1"
    import torch
    from qwen_tts import Qwen3TTSModel

    if not torch.cuda.is_available():
        raise RuntimeError("本机情感语音需要 CUDA")
    torch.set_num_threads(2)
    model = Qwen3TTSModel.from_pretrained(
        str(Path(__file__).resolve().parents[2] / ".models/bobo-tts"),
        device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa"
    )
    with torch.no_grad():
        capture_predictor(model.model.talker)
    return model


class Interrupted(Exception):
    pass


def stream(model, request, emit, cancelled):
    import torch

    tokenizer = model.model.speech_tokenizer
    hop = tokenizer.get_decode_upsample_rate()
    frames = []
    sent = 0

    def on_frame(module, args, output):
        nonlocal sent
        if cancelled.is_set():
            raise Interrupted
        codes = output.hidden_states[-1]
        if codes is None:  # 文本预填充
            return
        frames.append(codes)
        if len(frames) % 6 == 0:
            # 因果解码器采用与模型分块解码相同的 25 帧左侧上下文。
            chunk = torch.stack(frames[-31:], dim=1)
            audio, _ = tokenizer.decode({"audio_codes": chunk})
            emit(audio[0][-6 * hop:])
            sent += 6 * hop

    text = request["text"]
    hook = model.model.talker.register_forward_hook(on_frame)
    try:
        audio, _ = model.generate_custom_voice(
            text=text, language="Chinese", speaker=request["speaker"],
            instruct=request["instruction"], max_new_tokens=min(1024, max(80, len(text) * 7 + 32))
        )
        if len(audio[0]) > sent and not cancelled.is_set():
            emit(audio[0][sent:])
    finally:
        hook.remove()


def main():
    pipe = sys.stdout.buffer
    sys.stdout = sys.stderr
    model = load()

    def emit(audio):
        pcm = (audio.clip(-1, 1) * 32767).astype("<i2").tobytes()
        pipe.write(struct.pack("<I", len(pcm)) + pcm)
        pipe.flush()

    def run(request, cancelled):
        size = 0
        try:
            stream(model, request, emit, cancelled)
        except Interrupted:
            pass
        except Exception:
            traceback.print_exc()
            size = 0xffffffff
        pipe.write(struct.pack("<I", size))
        pipe.flush()

    cancelled = threading.Event()
    with ThreadPoolExecutor(1) as pool:
        for line in sys.stdin:
            if not line.strip():
                cancelled.set()
            else:
                cancelled = threading.Event()
                pool.submit(run, json.loads(line), cancelled)
        cancelled.set()


if __name__ == "__main__":
    main()
