"""本机单帧计数。手和人独立检测，不要求手势画面中有人脸。"""
import sys
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[1] / ".models"
WEIGHTS = ROOT / "vision"
# 与主服务一起启动时，先选用项目内与 MediaPipe 兼容的 protobuf。
RUNTIME = ROOT / "vision-runtime"
if RUNTIME.is_dir():
    sys.path.insert(0, str(RUNTIME))


def finger_count(xy, size):
    """使用关节夹角和相对掌宽，避免把手旋转或镜像后上下颠倒。"""
    if (xy < 1).any() or (xy >= np.array(size) - 1).any():
        return None

    def distance(a, b):
        return np.linalg.norm(xy[a] - xy[b])

    width = distance(5, 17)
    # 远处、侧放或遮住的手很容易产生一组看似完整的预测关节点。
    if width < max(20, min(size) * .075):
        return None

    def straight(base, joint, tip):
        first, last = xy[joint] - xy[base], xy[tip] - xy[joint]
        return first @ last > .65 * np.linalg.norm(first) * np.linalg.norm(last)

    # 拇指横向张开，指尖应远离掌心，避免把压在掌内的拇指算入。
    count = int(straight(2, 3, 4) and distance(4, 17) > 1.07 * distance(3, 17)
                and distance(4, 5) > .6 * width)
    for tip in (8, 12, 16, 20):
        if distance(tip, 0) > 1.13 * distance(tip - 2, 0) and straight(tip - 3, tip - 2, tip):
            count += 1
        elif distance(tip, 0) > 1.03 * distance(tip - 2, 0):
            return None  # 半弯、侧对镜头等情况不报确定数字
    return count


def hand_only(box, hand):
    # 近景手掌和前臂有时也会被检测成一个人。仅当手在框内且占据大半高度才排除。
    x, y = hand[9]
    return (box.origin_x <= x <= box.origin_x + box.width
            and box.origin_y <= y <= box.origin_y + box.height
            and np.ptp(hand[:, 1]) > .5 * box.height)


class Counters:
    def __init__(self):
        self.hands = self.people = self.faces = None

    def _landmarks(self, image):
        import mediapipe as mp
        from PIL import ImageOps

        if self.hands is None:
            vision = mp.tasks.vision
            self.hands = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
                base_options=mp.tasks.BaseOptions(model_asset_path=str(WEIGHTS / "hand_landmarker.task")),
                num_hands=2, min_hand_detection_confidence=.55, min_hand_presence_confidence=.55
            ))
        # 近景手掌占满画面时留出边距。仍用原始画幅判断指尖是否被截断。
        padding = int(.12 * min(image.size))
        padded = ImageOps.expand(image, padding, fill=(127, 127, 127))
        frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(padded))
        hands = self.hands.detect(frame).hand_landmarks
        return [np.array([(p.x, p.y) for p in points]) * padded.size - padding for points in hands]

    def fingers(self, image):
        counts = [finger_count(hand, image.size) for hand in self._landmarks(image)]
        if not counts or None in counts:
            return "无法确认，请把手掌和指尖完整朝向镜头，稍微停一下。"
        if len(counts) == 1:
            return f"我看到你伸出了 {counts[0]} 根手指。" if counts[0] else "我看到的是握拳，伸出了 0 根手指。"
        return f"两只手分别伸出了 {counts[0]} 根和 {counts[1]} 根手指，合计 {sum(counts)} 根。"

    def count_people(self, image, faces_only=False):
        import cv2
        import mediapipe as mp

        if self.faces is None:
            self.faces = cv2.FaceDetectorYN.create(str(WEIGHTS / "yunet.onnx"), "", image.size, .75)
        rgb = np.asarray(image)
        self.faces.setInputSize(image.size)
        boxes = self.faces.detect(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))[1]
        faces = 0 if boxes is None else len(boxes)
        if faces_only:
            return f"画面里能看清 {faces} 张人脸。" if faces else "无法确认，画面里没有清晰的人脸。"

        if self.people is None:
            vision = mp.tasks.vision
            self.people = vision.ObjectDetector.create_from_options(vision.ObjectDetectorOptions(
                base_options=mp.tasks.BaseOptions(model_asset_path=str(WEIGHTS / "efficientdet_lite2.tflite")),
                category_allowlist=["person"], score_threshold=.6
            ))
        frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        boxes = [d.bounding_box for d in self.people.detect(frame).detections]
        if len(boxes) > faces:
            hands = self._landmarks(image)
            boxes = [box for box in boxes if not any(hand_only(box, hand) for hand in hands)]
        # 近距离人像、相互遮挡时身体框会漏检。同一人不能按脸和身体计两次。
        count = max(faces, len(boxes))
        if not count:
            return "无法确认，当前画面里没有检测到清晰的人。"
        return f"画面里检测到 {count} 个人。"

    def close(self):
        for detector in (self.hands, self.people):
            if detector is not None:
                detector.close()
        self.hands = self.people = self.faces = None
