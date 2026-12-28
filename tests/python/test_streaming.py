import asyncio
import struct
import unittest
from unittest.mock import AsyncMock, Mock, call

from app.companion import STYLES
from app.streaming import VoiceEngine, speech_request


class StreamingTest(unittest.IsolatedAsyncioTestCase):
    def test_speech_style_and_rate(self):
        request = {"text": " 早呀 ", "instruction": "开头轻快一点。", "emotion": "joy", "rate": 1.2}
        self.assertEqual(speech_request(request), {
            "text": "早呀", "speaker": "Vivian",
            "instruction": STYLES["joy"] + "开头轻快一点。语速明显加快。"
        })
        for invalid in ({"speaker": "other"}, {"text": ""}, {"rate": "nan"}):
            with self.assertRaises(ValueError):
                speech_request({**request, **invalid})

    async def test_disconnect_discards_old_audio_and_preserves_next_reply(self):
        engine = VoiceEngine()
        child = engine.process = Mock(returncode=None, stdout=asyncio.StreamReader())
        for data in (b"first", b"stale", b"", b"next", b""):
            child.stdout.feed_data(struct.pack("<I", len(data)) + data)
        disconnected = AsyncMock(side_effect=ConnectionResetError)
        await engine.generate({"text": "第一句"}, disconnected)
        disconnected.assert_awaited_once_with(b"first")
        self.assertEqual(child.stdin.write.call_args_list[-1], call(b"\n"))
        received = AsyncMock()
        await engine.generate({"text": "新回复"}, received)
        received.assert_awaited_once_with(b"next")

    async def test_broken_child_is_discarded(self):
        engine = VoiceEngine()
        child = engine.process = Mock(returncode=None, stdout=asyncio.StreamReader(), wait=AsyncMock())
        child.stdout.feed_eof()
        with self.assertRaises(asyncio.IncompleteReadError):
            await engine.generate({"text": "早呀"}, AsyncMock())
        self.assertIsNone(engine.process)
        child.terminate.assert_called_once()


if __name__ == "__main__":
    unittest.main()
