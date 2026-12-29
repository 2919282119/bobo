import unittest

import numpy as np

from app.speech import Segmenter, Speech, _resolve_model, endpoint_decision, parse_sensevoice


class SegmenterTest(unittest.TestCase):
    def setUp(self):
        self.segmenter = Segmenter()
        self.segmenter._is_speech = lambda frame: frame[0] > 0
        self.silence = np.zeros(512, dtype=np.float32)
        self.voice = np.ones(512, dtype=np.float32)

    def feed(self, frame, count):
        return [self.segmenter.feed(frame) for _ in range(count)]

    def test_start_once_and_stop_after_38_silent_frames(self):
        self.feed(self.silence, 20)
        self.assertEqual(self.feed(self.voice, 10), [None] * 7 + ["start", None, None])
        self.assertEqual(self.feed(self.silence, 37), [None] * 37)
        audio = self.segmenter.feed(self.silence)
        expected = np.concatenate([self.silence] * 9 + [self.voice] * 10 + [self.silence] * 38)
        np.testing.assert_array_equal(audio, expected)

    def test_short_noise_and_reset_do_not_trigger_interruption(self):
        self.assertEqual(self.feed(self.voice, 7) + self.feed(self.silence, 38), [None] * 45)
        self.assertEqual(self.feed(self.voice, 7), [None] * 7)
        self.segmenter.reset()
        self.assertEqual(self.feed(self.voice, 8), [None] * 7 + ["start"])

    def test_long_speech_is_split_at_30_seconds(self):
        audio = self.feed(self.voice, 938)[-1]
        self.assertEqual(audio.shape, (938 * 512,))
        self.assertEqual(self.feed(self.voice, 8), [None] * 7 + ["start"])

    def test_semantic_endpoint_decision_and_dynamic_silence_limit(self):
        state, limit = endpoint_decision("我今天其实本来想说但是")
        self.assertEqual(state, "incomplete")
        self.assertEqual(limit, 62)

        state, limit = endpoint_decision("你觉得怎么样呢？")
        self.assertEqual(state, "complete")
        self.assertEqual(limit, 14)

        self.feed(self.voice, 10)
        self.segmenter.set_silence_limit(14)
        self.assertEqual(self.feed(self.silence, 13), [None] * 13)
        audio = self.segmenter.feed(self.silence)
        self.assertIsNotNone(audio)

    def test_parse_sensevoice_extracts_cough_and_bgm_and_filters_yeah_hallucination(self):
        text, events = parse_sensevoice("<|en|><|NEUTRAL|><|Cough|><|woitn|>yeah", audio_seconds=0.7)
        self.assertEqual(text, "")
        self.assertEqual(events, ["cough"])

        text, events = parse_sensevoice("<|en|><|NEUTRAL|><|BGM|><|woitn|>oh", audio_seconds=1.2)
        self.assertEqual(text, "")
        self.assertEqual(events, ["music"])

        text, events = parse_sensevoice("<|zh|><|HAPPY|><|BGM|><|withitn|>这首歌真好听", audio_seconds=2.5)
        self.assertEqual(text, "这首歌真好听")
        self.assertEqual(events, ["music"])


class LocalSpeechTest(unittest.TestCase):
    def test_chinese_sample(self):
        try:
            sample = _resolve_model("SenseVoiceSmall") / "example/zh.mp3"
        except FileNotFoundError:
            sample = None
        if sample is None or not sample.is_file():
            self.skipTest("本机没有 SenseVoice 中文样音")

        import soundfile as sf
        from scipy.signal import resample_poly

        audio, rate = sf.read(sample, dtype="float32")
        audio = resample_poly(audio, 16000, rate)
        audio = np.pad(audio, (0, 42 * 512 - len(audio) % 512))
        segmenter = Segmenter()
        events = [segmenter.feed(frame) for frame in audio.reshape(-1, 512)]
        events = [event for event in events if event is not None]
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0], "start")
        speech = Speech()
        self.addCleanup(speech.close)
        text, scores = speech.recognize(events[1])
        self.assertIn("开放时间", text)
        self.assertIn("中立/neutral", scores)
        self.assertTrue(all(isinstance(value, float) for value in scores.values()))


if __name__ == "__main__":
    unittest.main()
