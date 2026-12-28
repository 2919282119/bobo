import io
import sys
import unittest
import wave
from array import array
from concurrent.futures import ThreadPoolExecutor

from app.voice import synthesize


@unittest.skipUnless(sys.platform == "win32", "需要 Windows 中文语音 Huihui")
class VoiceTest(unittest.TestCase):
    def test_chinese_wav_in_worker(self):
        text = "你好，今天过得怎么样？"
        with ThreadPoolExecutor(max_workers=1) as pool:
            slow = pool.submit(synthesize, text, 0.8).result()
            fast = pool.submit(synthesize, text, 1.2).result()
        self.assertGreater(len(slow), len(fast))
        with wave.open(io.BytesIO(fast), "rb") as wav:
            self.assertEqual(wav.getnchannels(), 1)
            self.assertEqual(wav.getsampwidth(), 2)
            self.assertGreater(wav.getnframes(), wav.getframerate() // 2)
            samples = array("h", wav.readframes(wav.getnframes()))
            self.assertGreater(max(samples), 100)

    def test_unclosed_xml_is_plain_text(self):
        self.assertTrue(synthesize("<voice>我在听").startswith(b"RIFF"))


if __name__ == "__main__":
    unittest.main()
