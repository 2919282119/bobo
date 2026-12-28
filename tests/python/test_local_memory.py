import unittest

from app.local_memory import LocalMemory, MODEL, PYTHON


class MemoryTest(unittest.IsolatedAsyncioTestCase):
    async def test_unavailable_keeps_preferences(self):
        notes = ["甲", "乙", "丙", "丁"]
        data = {"notes": notes}
        await LocalMemory().select(data)
        self.assertIs(data["notes"], notes)

    @unittest.skipUnless(PYTHON.exists() and MODEL.exists(), "未安装本机 Mem0")
    async def test_local_recall_isolated_between_requests(self):
        memory = LocalMemory()
        self.addAsyncCleanup(memory.close)
        await memory.start()
        self.assertTrue(memory.ready)
        for topic in ("羽毛球", "咖啡"):
            notes = ["喜欢猫", "喜欢电影", "喜欢游泳", "喜欢" + topic]
            data = {"parts": [{"text": topic}], "notes": notes}
            await memory.select(data)
            self.assertTrue(memory.ready)
            self.assertEqual(len(data["notes"]), 3)
            self.assertEqual(data["notes"][0], notes[-1])
            self.assertTrue(set(data["notes"]) <= set(notes))
