import asyncio
import base64
import json
import unittest
from io import BytesIO
from threading import Event
from unittest.mock import AsyncMock, Mock, patch

import numpy as np
from aiohttp.test_utils import TestClient, TestServer

import server


class ServerTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        llm = Mock(close=AsyncMock())
        self.generate = llm.chat.completions.create = AsyncMock()
        self.speech, self.vad, self.vision = Mock(), Mock(), Mock()
        self.enterContext(patch.multiple(
            server, create_client=lambda: llm, Speech=lambda: self.speech,
            Segmenter=lambda: self.vad, Vision=lambda: self.vision
        ))
        self.client = TestClient(
            TestServer(server.create_app()), headers={"Host": f"127.0.0.1:{server.PORT}"}
        )
        self.addAsyncCleanup(self.client.close)
        await self.client.start_server()

    async def test_persona_endpoint_exposes_traits(self):
        response = await self.client.get("/api/persona")
        self.assertEqual(response.status, 200)
        data = await response.json()
        self.assertEqual(data["name"], "Bobo")
        self.assertIn("extraversion", data["traits"])
        self.assertIn("close", data["relationship_stages"])

    async def test_chat_combines_parts_without_raw_media(self):
        reply = Mock()
        reply.message.content = '{"response":"替你开心！"}'
        self.generate.return_value.choices = [reply]
        first = {"text": "今天好累", "scores": {"难过/sad": 0.6}}
        second = {"text": "不过刚收到好消息", "scores": {"开心/happy": 0.7}}
        context = {
            "history": [{"role": "user", "content": "早安"}],
            "notes": ["喜欢爬山"],
            "visual": "可能在微笑"
        }
        data = {**context, "parts": [{**first, "audio": "raw-audio"}, second], "image": "raw-image"}
        response = await self.client.post("/api/chat", json=data)
        self.assertEqual(await response.json(), {"response": "替你开心！", "local": False})
        self.generate.assert_awaited_once()
        messages = self.generate.await_args.kwargs["messages"]
        self.assertEqual(json.loads(messages[-1]["content"]), {**context, "parts": [first, second]})

    async def test_reject_empty_and_cross_origin(self):
        for parts in ([], [{"text": "  "}]):
            response = await self.client.post("/api/chat", json={"parts": parts})
            self.assertEqual(response.status, 400)
        response = await self.client.post("/api/chat", headers={"Origin": "https://example.org"})
        self.assertEqual(response.status, 403)
        self.generate.assert_not_awaited()

    async def test_local_reply_on_invalid_completion(self):
        self.generate.return_value.choices = []
        response = await self.client.post("/api/chat", json={"parts": [{"text": "今天好累"}]})
        reply = await response.json()
        self.assertTrue(reply["local"])
        self.assertTrue(reply["response"])

    async def test_proactive_can_stay_silent(self):
        reply = Mock()
        reply.message.content = '{"response":""}'
        self.generate.return_value.choices = [reply]
        response = await self.client.post("/api/proactive", json={
            "history": [{"user": "我先忙了", "reply": "好。"}], "persona": "quiet"
        })
        self.assertEqual((await response.json())["response"], "")
        self.generate.assert_awaited_once()

    async def test_stream_voice(self):
        async def generate(params, send):
            self.assertEqual(params["speaker"], "Serena")
            self.assertIn("轻声", params["instruction"])
            await send(b"\x00\x01")
            await send(b"\x02\x03")

        data = {"text": "我在。", "speaker": "Serena", "emotion": "gentle"}
        with patch.object(self.client.app[server.ENGINE], "generate", generate):
            response = await self.client.post("/api/stream", json=data)
            self.assertEqual(response.content_type, "application/octet-stream")
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(await response.read(), bytes(range(4)))
            response = await self.client.post("/api/stream", json={"text": " "})
            self.assertEqual(response.status, 400)
        with patch.object(self.client.app[server.ENGINE], "generate", side_effect=FileNotFoundError):
            with self.assertLogs(level="ERROR"):
                response = await self.client.post("/api/stream", json=data)
            self.assertEqual(response.status, 503)
        self.generate.assert_not_awaited()

    async def test_listen_accepts_another_utterance_during_transcription(self):
        started, release = Event(), Event()

        def recognize(audio):
            started.set()
            release.wait(5)
            return str(int(audio[0])), {}

        def feed(frame):
            if frame[0] == -1:
                return "start"
            if frame[0] > 0:
                return frame

        self.speech.recognize.side_effect = recognize
        self.vad.feed.side_effect = feed
        async with self.client.ws_connect("/api/listen") as ws:
            self.assertEqual(await ws.receive_json(timeout=2), {"type": "ready"})
            try:
                for number in (1, 2):
                    for sample, event in ((-1, "start"), (number, "end")):
                        await ws.send_bytes(np.full(512, sample, dtype="<f4").tobytes())
                        self.assertEqual(await ws.receive_json(timeout=2), {"type": event})
                    if number == 1:
                        self.assertTrue(await asyncio.to_thread(started.wait, 2))
                self.assertEqual(self.speech.recognize.call_count, 1)
            finally:
                release.set()
            await ws.send_str("finish")
            for text in ("1", "2"):
                message = await ws.receive_json(timeout=2)
                self.assertEqual(message, {"type": "text", "text": text, "scores": {}})
        self.generate.assert_not_awaited()

    async def test_disconnect_during_final_frames(self):
        self.vad.feed.side_effect = [np.zeros(512)] + [None] * 37
        self.speech.recognize.return_value = ("最后一句", {})
        async with self.client.ws_connect("/api/listen") as ws:
            await ws.receive_json(timeout=2)
            with patch.object(server.web.WebSocketResponse, "send_json",
                              side_effect=ConnectionResetError) as send:
                with self.assertNoLogs(level="ERROR"):
                    await ws.send_str("finish")
                    await ws.receive(timeout=2)
                self.assertEqual([c.args[0]["type"] for c in send.await_args_list], ["end", "text"])

    async def test_gaze_stays_local(self):
        with patch.object(self.client.app[server.GAZE], "locate", return_value=[.2, .4]):
            response = await self.client.post("/api/gaze", data=b"jpeg")
            self.assertEqual(await response.json(), [.2, .4])
            self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.generate.assert_not_awaited()
        self.vision.describe.assert_not_called()

    async def test_listen_accepts_int16_frames(self):
        received = []

        def feed(frame):
            received.append(frame)
            if len(received) == 1:
                return "start"
            return frame

        self.vad.feed.side_effect = feed
        self.speech.recognize.return_value = ("你好", {})
        async with self.client.ws_connect("/api/listen") as ws:
            await ws.receive_json(timeout=2)
            await ws.send_bytes(np.full(512, -32768, dtype="<i2").tobytes())
            self.assertEqual(await ws.receive_json(timeout=2), {"type": "start"})
            await ws.send_bytes(np.full(512, 16384, dtype="<i2").tobytes())
            self.assertEqual(await ws.receive_json(timeout=2), {"type": "end"})
            await ws.send_str("finish")
            self.assertEqual(await ws.receive_json(timeout=2), {"type": "text", "text": "你好", "scores": {}})
        self.assertAlmostEqual(float(received[0][0]), -1.0, places=4)
        self.assertAlmostEqual(float(received[1][0]), 0.5, places=4)

    async def test_voice_returns_503_without_sapi(self):
        with patch.object(server, "synthesize", side_effect=ImportError("no win32com")):
            response = await self.client.post("/api/voice", json={"text": "你好"})
            self.assertEqual(response.status, 503)

    async def test_voice_and_look_stay_local(self):
        with patch.object(server, "synthesize", return_value=b"RIFF") as synthesize:
            response = await self.client.post("/api/voice", json={"text": "你好", "rate": 0.9})
            self.assertEqual(response.content_type, "audio/wav")
            self.assertEqual(await response.read(), b"RIFF")
            synthesize.assert_called_once_with("你好", 0.9)
        self.vision.describe.return_value = "可能在挥手"
        response = await self.client.post("/api/look", data=b"jpeg")
        self.vision.describe.assert_called_once_with(b"jpeg")
        self.assertEqual(await response.json(), {"visual": "可能在挥手"})
        response = await self.client.delete("/api/look")
        self.assertEqual(await response.json(), {"visual": ""})
        self.vision.close.assert_called_once_with()
        self.generate.assert_not_awaited()

    async def test_inspection_receives_current_frame_and_question_locally(self):
        jpeg = b'x' * 450000  # base64 编码后超出后台取帧的上限
        data = {"question": "视频里有几个人？", "image": base64.b64encode(jpeg).decode()}
        self.vision.inspect.return_value = "画面里检测到 2 个人。"
        response = await self.client.post("/api/see", json=data)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(await response.json(), {"visual": "本次看图：画面里检测到 2 个人。"})
        self.vision.inspect.assert_called_once_with(jpeg, data["question"])
        self.vision.describe.assert_not_called()
        self.generate.assert_not_awaited()

    async def test_bad_inspection_does_not_reach_models(self):
        for bad in [{"image": "??", "question": "几个人"}, {"image": "YQ==", "question": ""},
                    {"image": None}, {"image": "", "question": "这是什么"}]:
            response = await self.client.post("/api/see", json=bad)
            self.assertEqual(response.status, 400)
        large = BytesIO(json.dumps({"image": "A" * 2100000, "question": "几个人"}).encode())
        response = await self.client.post("/api/see", data=large, headers={"Content-Type": "application/json"})
        self.assertEqual(response.status, 413)
        self.vision.inspect.assert_not_called()
        self.generate.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
