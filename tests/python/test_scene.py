import json
import unittest
from unittest.mock import AsyncMock, Mock

from app.scene import SceneAnalyzer, extract_scene_events, sanitize_scene, summarize_scene


class SceneTest(unittest.IsolatedAsyncioTestCase):
    def test_sanitize_and_summarize_scene(self):
        scene = sanitize_scene({
            "present": True,
            "people": 1,
            "user": {
                "activity": "在电脑前打字",
                "expression": "略疲惫",
                "posture": "揉眼睛",
                "attention": "screen",
            },
            "environment": {"lighting": "台灯较暗", "place": "书桌", "objects": ["咖啡杯", "耳机"]},
            "changes": ["戴上耳机"],
            "salient": "用户在揉眼睛",
            "answer": "",
            "confidence": "high",
        })
        self.assertIsNotNone(scene)
        summary = summarize_scene(scene)
        self.assertIn("在电脑前打字", summary)
        self.assertIn("咖啡杯", summary)
        self.assertIn("揉眼睛", summary)

        prev = sanitize_scene({"present": True, "people": 1, "environment": {"objects": ["咖啡杯"]}})
        events = extract_scene_events(prev, scene)
        types = [e["type"] for e in events]
        self.assertIn("scene_changed", types)
        self.assertIn("new_object", types)

    async def test_analyzer_parses_vlm_json_and_handles_failure(self):
        client = Mock()
        choice = Mock()
        choice.message.content = json.dumps({
            "present": True,
            "people": 1,
            "user": {"activity": "喝水", "expression": "放松", "posture": "坐直", "attention": "screen"},
            "environment": {"lighting": "明亮", "place": "书桌", "objects": ["马克杯"]},
            "changes": [],
            "salient": "",
            "answer": "你手里拿着一个白色马克杯。",
            "confidence": "high",
        })
        client.chat.completions.create = AsyncMock(return_value=Mock(choices=[choice]))
        analyzer = SceneAnalyzer(client=client, model="bobo-vlm")
        scene = await analyzer.analyze(b"\xff\xd8\xff\xd9", question="我手里拿的是什么？")
        self.assertEqual(scene["answer"], "你手里拿着一个白色马克杯。")
        self.assertEqual(scene["user"]["activity"], "喝水")

        client.chat.completions.create = AsyncMock(side_effect=ValueError("bad json"))
        self.assertIsNone(await analyzer.analyze(b"\xff\xd8\xff\xd9"))


if __name__ == "__main__":
    unittest.main()
