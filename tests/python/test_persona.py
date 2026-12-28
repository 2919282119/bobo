import json
import unittest
from unittest.mock import AsyncMock, Mock

from app.companion import respond
from app.persona import check_ai_tone, compile_prompt, load_persona, public_profile, relationship_stage
from eval.run_eval import run_offline


class PersonaTest(unittest.IsolatedAsyncioTestCase):
    def test_profile_compiles_with_identity_stage_and_dedup(self):
        profile = load_persona()
        self.assertEqual(profile["identity"]["name"], "Bobo")
        self.assertEqual(relationship_stage(10), "acquainted")
        self.assertEqual(relationship_stage(50), "familiar")
        self.assertEqual(relationship_stage(85), "close")

        prompt = compile_prompt(
            persona_bias="playful",
            relationship={"affection": 80},
            recent_openings=["哈哈", "辛苦啦"],
            ai_tone_warning=True,
        )
        self.assertIn("AI 女友", prompt)
        self.assertIn("亲密", prompt)
        self.assertIn("「哈哈」", prompt)
        self.assertIn("不要重复", prompt)
        self.assertIn("套话味", prompt)

        pub = public_profile()
        self.assertIn("extraversion", pub["traits"])
        self.assertIn("close", pub["relationship_stages"])

    def test_ai_tone_detector(self):
        bad = check_ai_tone("听起来你今天很累，有什么我可以帮你的吗？")
        self.assertTrue(bad["flagged"])
        self.assertIn("听起来你", bad["banned_hits"])
        self.assertTrue(bad["ends_with_question"])

        emoji = check_ai_tone("辛苦啦😊")
        self.assertTrue(emoji["flagged"])
        self.assertTrue(emoji["has_emoji"])

        good = check_ai_tone("辛苦啦，快瘫着歇会儿。")
        self.assertFalse(good["flagged"])
        self.assertFalse(good["ends_with_question"])
        self.assertEqual(good["bucket"], "short")

    async def test_respond_forwards_relationship_interrupted_and_flags_ai_tone(self):
        client = Mock()
        choice = Mock()
        choice.message.content = json.dumps({
            "response": "听起来你今天很累，我理解你的感受。",
            "length": "short",
            "expression": "gentle",
            "bobo_emotion": {"type": "worry", "intensity": 0.65, "reason": "对方太累了"},
            "gesture": "nod",
        })
        client.chat.completions.create = AsyncMock(return_value=Mock(choices=[choice]))
        data = {
            "parts": [{"text": "先等等，手机没电了"}],
            "relationship": {"affection": 72},
            "interrupted": {"said": "你那杯咖啡", "unsaid": "都快凉了"},
            "recent_openings": ["嗯嗯"],
            "ai_tone_warning": True,
        }
        result = await respond(client, data)
        self.assertEqual(result["length"], "short")
        self.assertEqual(result["bobo_emotion"], {"type": "worry", "intensity": 0.65, "reason": "对方太累了"})
        self.assertEqual(result["gesture"], "nod")
        self.assertTrue(result["ai_tone_flagged"])

        system, user = client.chat.completions.create.await_args.kwargs["messages"]
        self.assertIn("亲密", system["content"])
        self.assertIn("「嗯嗯」", system["content"])
        payload = json.loads(user["content"])
        self.assertEqual(payload["relationship"], {"affection": 72.0, "stage": "close"})
        self.assertEqual(payload["interrupted"], {"said": "你那杯咖啡", "unsaid": "都快凉了"})

    def test_eval_suite_offline_passes(self):
        self.assertEqual(run_offline(), 0)


if __name__ == "__main__":
    unittest.main()
