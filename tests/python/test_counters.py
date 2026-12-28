import unittest
from io import BytesIO
from types import SimpleNamespace

import numpy as np
from PIL import Image

from app.counters import ROOT, RUNTIME, WEIGHTS, Counters, finger_count, hand_only
from app.vision import Gaze

SAMPLES = ROOT / "visual-samples"


class FingerTest(unittest.TestCase):
    @unittest.skipUnless((SAMPLES / "portrait.jpg").exists() and (WEIGHTS / "yunet.onnx").exists(),
                         "需要人像样图与 YuNet")
    def test_gaze_mirrors_horizontal_position(self):
        gaze = Gaze()
        with Image.open(SAMPLES / "portrait.jpg") as portrait:
            portrait.thumbnail((150, 180))
            for x in (0, 170):
                frame = Image.new("RGB", (320, 180))
                frame.paste(portrait, (x, 0))
                buf = BytesIO()
                frame.save(buf, "JPEG")
                horizontal, vertical = gaze.locate(buf.getvalue())
                self.assertEqual(horizontal > .5, x == 0)
                self.assertTrue(0 < vertical < 1)
        self.assertIsNone(gaze.locate(b""))

    def test_rotated_and_mirrored_hand(self):
        # 掌心朝向镜头，拇指收拢，食指和中指伸出。
        hand = np.array([
            (100, 180), (80, 150), (70, 135), (80, 125), (95, 115),
            (70, 110), (70, 75), (70, 55), (70, 40),
            (90, 100), (90, 65), (90, 45), (90, 35),
            (110, 105), (110, 90), (110, 110), (110, 125),
            (130, 110), (130, 95), (130, 115), (130, 130)
        ])
        for points in (hand, 200 - hand, hand[:, ::-1], hand * [-1, 1] + [200, 0]):
            self.assertEqual(finger_count(points, (200, 200)), 2)
        self.assertIsNone(finger_count(hand / 5, (200, 200)))
        self.assertIsNone(finger_count(hand, (150, 160)))
        self.assertTrue(hand_only(SimpleNamespace(origin_x=0, origin_y=0, width=160, height=200), hand))

    def test_live_hand_samples(self):
        if not (RUNTIME.is_dir() and (WEIGHTS / "hand_landmarker.task").is_file()
                and (SAMPLES / "sign1.jpg").is_file()):
            self.skipTest("本地缺少手势检测依赖、模型或公开测试样图")
        counters = Counters()
        self.addCleanup(counters.close)
        samples = {"fist": 0, "victory": 2, "thumb_up": 1, "pointing_up": 1}
        samples.update({f"sign{i}": i for i in range(1, 6)})
        for name, count in samples.items():
            with self.subTest(name=name):
                image = Image.open(SAMPLES / (name + ".jpg")).convert("RGB")
                self.assertIn(f" {count} 根", counters.fingers(image))
                jpeg = BytesIO()
                image.save(jpeg, "JPEG", quality=80)
                self.assertIn(f" {count} 根", counters.fingers(Image.open(jpeg).convert("RGB")))
        for name in ("right_hands", "left_hands_rotated"):
            self.assertIn("10 根", counters.fingers(Image.open(SAMPLES / (name + ".jpg")).convert("RGB")))
        for name in ("burger", "portrait"):
            self.assertIn("无法确认", counters.fingers(Image.open(SAMPLES / (name + ".jpg")).convert("RGB")))

    def test_live_person_samples(self):
        if not (RUNTIME.is_dir() and (WEIGHTS / "yunet.onnx").is_file()
                and (SAMPLES / "zidane.jpg").is_file()):
            self.skipTest("本地缺少人数检测依赖、模型或公开测试样图")
        counters = Counters()
        self.addCleanup(counters.close)
        for name, expected in (("portrait", "1 个人"), ("zidane", "2 个人"), ("pose", "1 个人"),
                               ("burger", "无法确认"), ("victory", "无法确认")):
            with self.subTest(name=name):
                image = Image.open(SAMPLES / (name + ".jpg")).convert("RGB")
                self.assertIn(expected, counters.count_people(image))
        self.assertIn("2 张人脸", counters.count_people(Image.open(SAMPLES / "zidane.jpg").convert("RGB"), True))
        counters.close()
        self.assertIsNone(counters.people)
        self.assertIsNone(counters.hands)
        self.assertIsNone(counters.faces)


if __name__ == "__main__":
    unittest.main()
