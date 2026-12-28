import re
from io import BytesIO

from PIL import Image

from .counters import Counters


MODEL = "HuggingFaceTB/SmolVLM2-500M-Video-Instruct"
GESTURES = {
    "smiling": "画面中的人可能在微笑",
    "waving": "画面中的人可能在挥手",
    "down": "画面中的人可能在低头",
}


def read_frame(jpeg):
    try:
        with Image.open(BytesIO(jpeg), formats=["JPEG"]) as source:
            if min(source.size) < 32 or max(source.size) > 1280:
                return None
            return source.convert("RGB")
    except (OSError, Image.DecompressionBombError):
        return None


class Gaze:
    """独立于慢速视觉问答，在 CPU 上找最大人脸的双眼中点。"""
    detector = None

    def locate(self, jpeg):
        import cv2
        import numpy as np
        from .counters import WEIGHTS

        image = read_frame(jpeg)
        if image is None:
            return None
        if self.detector is None:
            self.detector = cv2.FaceDetectorYN.create(str(WEIGHTS / "yunet.onnx"), "", image.size, .75)
        self.detector.setInputSize(image.size)
        boxes = self.detector.detect(cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR))[1]
        if boxes is None:
            return None
        face = max(boxes, key=lambda row: row[2] * row[3])
        return [1 - float(face[4] + face[6]) / (2 * image.width),
                float(face[5] + face[7]) / (2 * image.height)]


def visual_prompt(text):
    # 小模型对短英文视觉问题更稳定。其他问题保留原话，要求简短描述可见证据。
    if re.search("衣服|穿|上衣|外套", text):
        return "Describe the person's visible clothing and its colors briefly. If hidden, say unknown."
    if re.search("手里|手上|拿|举着", text):
        return "What object is visible in the person's hand? Answer briefly or say unknown."
    if "表情" in text:
        return "What is the facial expression? If no face is clear, say unknown."
    if "颜色" in text:
        return "Name the main object and its most visible colors in a few words."
    if re.fullmatch("[这那]个?是个?(什么|啥)(东西)?[呀呢啊吗]?", text):
        return "What is the main object? Answer briefly in English or say unknown."
    return ("Answer this question about the image using visible details only: " + text[-140:]
            + ". Answer briefly in English. If unclear, say unknown.")


class Vision:
    """后台识别简单动作，明确看图提问时另取当前帧。原图始终留在本机。"""

    def __init__(self):
        self.model = None
        self.processor = None
        self.counters = Counters()

    def load(self):
        if self.model is not None:
            return

        import torch
        from transformers import AutoModelForImageTextToText, AutoTokenizer, Idefics3Processor
        from transformers.models.smolvlm.image_processing_pil_smolvlm import SmolVLMImageProcessorPil

        # SmolVLM2 单帧沿用 Idefics3 的 64 个图像标记，无需视频处理依赖。
        tokenizer = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)
        images = SmolVLMImageProcessorPil.from_pretrained(MODEL, local_files_only=True)
        self.processor = Idefics3Processor(
            images, tokenizer, image_seq_len=64, chat_template=tokenizer.chat_template
        )
        cuda = torch.cuda.is_available()
        self.model = AutoModelForImageTextToText.from_pretrained(
            MODEL, local_files_only=True, dtype=torch.float16 if cuda else torch.float32
        ).to("cuda" if cuda else "cpu").eval()

    def _ask(self, image, question, max_tokens=6):
        import torch

        self.load()
        content = [{"type": "image"}, {"type": "text", "text": question}]
        prompt = self.processor.apply_chat_template(
            [{"role": "user", "content": content}], add_generation_prompt=True, tokenize=False
        )
        inputs = self.processor(
            text=prompt, images=[image], return_tensors="pt", do_image_splitting=False, do_resize=False
        ).to(self.model.device, self.model.dtype)
        with torch.inference_mode():
            tokens = self.model.generate(**inputs, max_new_tokens=max_tokens, do_sample=False)
        answer = self.processor.decode(tokens[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)
        return answer.strip().lower().rstrip(".")

    def describe(self, jpeg: bytes) -> str:
        image = read_frame(jpeg)
        if image is None:
            return ""

        if self._ask(image, "Is a human face clearly visible? Answer yes or no.") != "yes":
            return ""
        action = self._ask(
            image, "Is a person smiling, waving, or looking down? Answer smiling, waving, down or none. "
            "If unsure, answer none."
        )
        return GESTURES.get(action, "")

    def inspect_counts(self, jpeg: bytes, question: str) -> str | None:
        """精确计数（人数、人脸数、手指数）仍由本地 MediaPipe / YuNet 完成。"""
        image = read_frame(jpeg)
        if image is None:
            return "无法确认，画面不完整或分辨率太低。"
        text = re.sub(r"[\s，。！？、,.!?~～]", "", question)
        people = re.search(r"(几|多少)(个|位|张)?(人|脸)|人数|看[得不]?[到见清]我了?吗$", text)
        fingers = re.search(r"手指|指头|手势|手[上里中]的?数字|伸[出了]|举起几|比[划了的着几多个出]|在比"
                            r"|[这那]个?是(数字)?几(根)?[呀呢啊吗]?$", text)
        answers = []
        if people:
            answers.append(self.counters.count_people(image, faces_only="脸" in text))
        if fingers:
            answers.append(self.counters.fingers(image))
        return "".join(answers) if answers else None

    def inspect(self, jpeg: bytes, question: str) -> str:
        image = read_frame(jpeg)
        if image is None:
            return "无法确认，画面不完整或分辨率太低。"
        text = re.sub(r"[\s，。！？、,.!?~～]", "", question)
        people = re.search(r"(几|多少)(个|位|张)?(人|脸)|人数|看[得不]?[到见清]我了?吗$", text)
        fingers = re.search(r"手指|指头|手势|手[上里中]的?数字|伸[出了]|举起几|比[划了的着几多个出]|在比"
                            r"|[这那]个?是(数字)?几(根)?[呀呢啊吗]?$", text)
        answers = []
        if people:
            answers.append(self.counters.count_people(image, faces_only="脸" in text))
        if fingers:
            answers.append(self.counters.fingers(image))
        if answers:
            return "".join(answers)

        image.thumbnail((512, 512))
        if "眼镜" in text:
            # 小模型有迎合是非问句的倾向。正反问法不一致时保留不确定性。
            wearing = self._ask(image, "Is the person wearing glasses? Answer yes or no.")
            bare = self._ask(image, "Are the person's eyes free of eyewear? Answer yes or no.")
            return {("yes", "no"): "看起来戴着眼镜。", ("no", "yes"): "看起来没有戴眼镜。"}.get(
                (wearing, bare), "无法确认，我没看清眼睛附近。"
            )
        answer = self._ask(image, visual_prompt(text), max_tokens=36)
        if not answer or answer in ("none", "unknown", "unclear", "不确定", "看不清"):
            return "无法确认，请把要看的东西放在亮一点的地方。"
        return "本机模型的观察（可能有误）：" + answer

    def close(self):
        self.counters.close()
        self.processor = None
        if self.model is not None:
            import torch

            self.model = None
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
