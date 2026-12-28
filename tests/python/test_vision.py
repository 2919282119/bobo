import unittest
from io import BytesIO
from unittest.mock import Mock

from PIL import Image

from app.vision import MODEL, Vision


class VisionTest(unittest.TestCase):
    def setUp(self):
        self.vision = Vision()
        self.addCleanup(self.vision.close)
        self.image = Image.new("RGB", (480, 360), "red")
        buffer = BytesIO()
        self.image.save(buffer, format="JPEG")
        self.jpeg = buffer.getvalue()

    def test_invalid_image_does_not_load_model(self):
        self.assertEqual(self.vision.describe(b"invalid"), "")
        self.assertEqual(self.vision.describe(self.jpeg[:800]), "")
        self.assertIsNone(self.vision.model)

    def test_uncertain_face_skips_action(self):
        self.vision._ask = Mock(return_value="unclear")
        self.assertEqual(self.vision.describe(self.jpeg), "")
        self.vision._ask.assert_called_once()

    def test_only_visible_actions_are_returned(self):
        self.vision._ask = Mock(side_effect=["yes", "smiling", "yes", "angry", "yes", "none"])
        self.assertIn("微笑", self.vision.describe(self.jpeg))
        self.assertEqual(self.vision.describe(self.jpeg), "")
        self.assertEqual(self.vision.describe(self.jpeg), "")

    def test_inspection_routes_hands_and_people_without_a_face_gate(self):
        self.vision.counters = Mock()
        self.vision.counters.fingers.return_value = "3 根。"
        self.vision.counters.count_people.return_value = "2 人。"
        for question in ("手指比的是几", "我比的几？", "这个是几", "我手上的数字是多少", "这是数字几", "几根指头"):
            self.assertEqual(self.vision.inspect(self.jpeg, question), "3 根。")
        for question in ("视频里面有几个人", "画面中有多少人", "数人数"):
            self.assertEqual(self.vision.inspect(self.jpeg, question), "2 人。")
            self.assertFalse(self.vision.counters.count_people.call_args.kwargs["faces_only"])
        self.vision.inspect(self.jpeg, "这里有几张人脸")
        self.assertTrue(self.vision.counters.count_people.call_args.kwargs["faces_only"])
        self.assertEqual(self.vision.inspect(self.jpeg, "几个人？手指比的是几？"), "2 人。3 根。")
        self.assertIsNone(self.vision.model)

    def test_general_question_uses_a_longer_answer_and_handles_uncertainty(self):
        self.vision._ask = Mock(side_effect=["a red cup", "unknown", "yes", "yes"])
        self.assertIn("red cup", self.vision.inspect(self.jpeg, "我手里拿的什么？"))
        self.assertIn("hand", self.vision._ask.call_args.args[1])
        self.assertGreater(self.vision._ask.call_args.kwargs["max_tokens"], 6)
        self.assertIn("无法确认", self.vision.inspect(self.jpeg, "我穿的什么颜色？"))
        self.assertIn("无法确认", self.vision.inspect(self.jpeg, "我戴眼镜吗"))
        self.assertIn("无法确认", self.vision.inspect(b"bad", "这是几？"))

    def test_local_model_on_synthetic_image(self):
        from huggingface_hub import try_to_load_from_cache

        if not isinstance(try_to_load_from_cache(MODEL, "model.safetensors"), str):
            self.skipTest("本机没有缓存 SmolVLM2 权重")
        self.vision.load()
        self.assertIn("red", self.vision._ask(self.image, "What color is visible?"))
        self.assertEqual(self.vision.describe(self.jpeg), "")
        self.vision.close()
        self.assertIsNone(self.vision.model)
        self.assertIsNone(self.vision.processor)


if __name__ == "__main__":
    unittest.main()
