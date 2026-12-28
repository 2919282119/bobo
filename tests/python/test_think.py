import json
import unittest
from unittest.mock import AsyncMock, Mock

from app.companion import reflect, respond, think


class ThinkAndReflectTest(unittest.IsolatedAsyncioTestCase):
    def _mock_client(self, payload):
        client = Mock()
        choice = Mock()
        choice.message.content = json.dumps(payload)
        client.chat.completions.create = AsyncMock(return_value=Mock(choices=[choice]))
        return client

    async def test_think_sanitizes_actions_and_keeps_thought(self):
        client = self._mock_client({
            "thought": "他揉眼睛好几次了，先关心一下。",
            "actions": [
                {"tool": "express", "emotion": "worry", "intensity": 1.5},
                {"tool": "gesture", "type": "tilt"},
                {"tool": "speak", "text": "眼睛酸了吗？歇两分钟吧。", "emotion": "gentle"},
                {"tool": "invalid_tool"},
            ],
        })
        result = await think(client, {
            "event": {"type": "frequent_eye_rub"},
            "drives": {"social": 0.4, "concern": 0.7, "energy": 0.6, "curiosity": 0.3},
            "follow_ups": ["明天面试"],
        })
        self.assertFalse(result["local"])
        self.assertIn("揉眼睛", result["thought"])
        self.assertEqual(len(result["actions"]), 3)
        self.assertEqual(result["actions"][0], {"tool": "express", "emotion": "worry", "intensity": 1.0})
        self.assertEqual(result["actions"][1], {"tool": "gesture", "type": "tilt"})
        self.assertEqual(result["actions"][2]["tool"], "speak")

    async def test_think_defaults_to_stay_silent_when_actions_empty(self):
        client = self._mock_client({"thought": "他在忙，先不打扰。", "actions": []})
        result = await think(client, {"event": {"type": "drive_threshold"}})
        self.assertEqual(result["actions"][0]["tool"], "stay_silent")
        self.assertEqual(await think(None, {}), {"local": True})

    async def test_reflect_returns_bounded_impressions(self):
        client = self._mock_client({"impressions": ["经常熬夜写代码", "喜欢猫", ""]})
        result = await reflect(client, {
            "history": [{"user": "又熬夜了", "reply": "早点睡呀"}],
            "notes": ["喜欢猫"],
        })
        self.assertEqual(result, {"impressions": ["经常熬夜写代码", "喜欢猫"], "local": False})

    async def test_respond_extracts_valid_follow_up(self):
        client = self._mock_client({
            "response": "加油！明晚我问你结果。",
            "expression": "joy",
            "follow_up": {"topic": "面试结果", "due_hours": 24},
        })
        result = await respond(client, {"parts": [{"text": "我明天下午面试"}]})
        self.assertEqual(result["follow_up"], {"topic": "面试结果", "due_hours": 24.0})


if __name__ == "__main__":
    unittest.main()
