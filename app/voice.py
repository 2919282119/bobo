import io
import wave


HUIHUI = r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices\Tokens\TTS_MS_ZH-CN_HUIHUI_11.0"
SVSF_IS_NOT_XML = 16


def synthesize(text: str, rate: float = 1.0) -> bytes:
    """用 Windows 本机中文语音在内存中生成 WAV，允许在线程池调用。"""
    import pythoncom
    from win32com.client import Dispatch

    pythoncom.CoInitialize()
    try:
        stream = Dispatch("SAPI.SpMemoryStream")
        voice = Dispatch("SAPI.SpVoice")
        voice.AudioOutputStream = stream
        token = Dispatch("SAPI.SpObjectToken")
        token.SetId(HUIHUI)
        voice.Voice = token
        voice.Rate = round((max(0.8, min(rate, 1.2)) - 1) * 10)
        voice.Speak(text, SVSF_IS_NOT_XML)

        fmt = stream.Format.GetWaveFormatEx()
        result = io.BytesIO()
        with wave.open(result, "wb") as wav:
            wav.setnchannels(fmt.Channels)
            wav.setsampwidth(fmt.BitsPerSample // 8)
            wav.setframerate(fmt.SamplesPerSec)
            wav.writeframes(stream.GetData())
        return result.getvalue()
    finally:
        pythoncom.CoUninitialize()
