import asyncio
import base64
import logging
import os
import sys
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress

import numpy as np
from aiohttp import WSMsgType, web

from app.companion import ROOT, VISUAL_PREFIX, create_client, proactive, reflect, respond, think
from app.persona import public_profile
from app.scene import SceneAnalyzer, extract_scene_events, summarize_scene
from app.speech import Segmenter, Speech, endpoint_decision
from app.local_memory import LocalMemory
from app.streaming import VoiceEngine, speech_request
from app.vision import Gaze, Vision
from app.voice import synthesize


PORT = 8765
URL = f"http://127.0.0.1:{PORT}"
CLIENT = web.AppKey("client")
MEMORY = web.AppKey("memory", LocalMemory)
ENGINE = web.AppKey("engine", VoiceEngine)
VISION = web.AppKey("vision", Vision)
SCENE = web.AppKey("scene", SceneAnalyzer)
VISION_POOL = web.AppKey("vision_pool", ThreadPoolExecutor)
GAZE_POOL = web.AppKey("gaze_pool", ThreadPoolExecutor)
GAZE = web.AppKey("gaze", Gaze)
SPEECH = web.AppKey("speech", asyncio.Future)
SPEECH_POOL = web.AppKey("speech_pool", ThreadPoolExecutor)


@web.middleware
async def local_only(request, handler):
    if request.host not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
        raise web.HTTPForbidden()
    origin = request.headers.get("Origin")
    if origin and origin != f"http://{request.host}":
        raise web.HTTPForbidden()
    response = await handler(request)
    if request.method == "GET" and not request.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


async def home(request):
    return web.FileResponse(ROOT / "web/index.html")


async def persona_info(request):
    return web.json_response(public_profile(), headers={"Cache-Control": "no-store"})


async def chat(request):
    try:
        routes = {
            "/api/proactive": proactive,
            "/api/think": think,
            "/api/reflect": reflect,
        }
        handler = routes.get(request.path, respond)
        data = await request.json()
        if handler is respond and MEMORY in request.app and isinstance(data, dict):
            await request.app[MEMORY].select(data)
        result = await handler(request.app[CLIENT], data)
    except (ValueError, KeyError, TypeError):
        raise web.HTTPBadRequest()
    return web.json_response(result)


async def stream_voice(request):
    try:
        params = speech_request(await request.json())
    except (ValueError, KeyError, TypeError):
        raise web.HTTPBadRequest()
    response = web.StreamResponse(headers={
        "Content-Type": "application/octet-stream", "Cache-Control": "no-store"
    })

    async def send(pcm):
        if request.transport is None or request.transport.is_closing():
            raise ConnectionResetError()
        if not response.prepared:
            await response.prepare(request)
        await response.write(pcm)

    try:
        await request.app[ENGINE].generate(params, send)
    except (OSError, RuntimeError, asyncio.IncompleteReadError):
        logging.exception("本机情感语音不可用")
        if response.prepared and request.transport:
            request.transport.close()
    if not response.prepared:
        raise web.HTTPServiceUnavailable()
    return response


async def voice(request):
    data = await request.json()
    text = data.get("text")
    if not isinstance(text, str) or not 0 < len(text) <= 1000:
        raise web.HTTPBadRequest()
    try:
        wav = await asyncio.to_thread(synthesize, text, data.get("rate", 1.0))
    except (ImportError, NotImplementedError):
        raise web.HTTPServiceUnavailable()
    return web.Response(body=wav, content_type="audio/wav")


async def gaze(request):
    app = request.app
    target = await asyncio.get_running_loop().run_in_executor(
        app[GAZE_POOL], app[GAZE].locate, await request.read()
    )
    return web.json_response(target, headers={"Cache-Control": "no-store"})


async def scene_understand(request):
    """P4 场景理解：接收关键帧 JPEG，调用 vLLM Qwen3-VL 返回结构化场景、中文摘要与变化事件。"""
    try:
        data = await request.clone(client_max_size=2 * 1024 * 1024).json()
        jpeg = base64.b64decode(data["image"], validate=True)
        if not jpeg:
            raise ValueError
    except (TypeError, KeyError, ValueError, AttributeError):
        raise web.HTTPBadRequest()
    analyzer = request.app[SCENE]
    prev_summary = str(data.get("prev_summary") or "")[:300]
    prev_scene = data.get("prev_scene") if isinstance(data.get("prev_scene"), dict) else None
    trigger = str(data.get("trigger") or "")[:60]
    question = str(data.get("question") or "")[:300]
    scene = await analyzer.analyze(jpeg, prev_summary=prev_summary, trigger=trigger, question=question)
    if scene is None:
        raise web.HTTPServiceUnavailable()
    visual = summarize_scene(scene)
    events = extract_scene_events(prev_scene, scene)
    return web.json_response(
        {"scene": scene, "visual": visual, "events": events},
        headers={"Cache-Control": "no-store"},
    )


async def look(request):
    vision = request.app[VISION]
    analyzer = request.app[SCENE]
    inspect_frame = request.path == "/api/see"
    if inspect_frame:
        try:
            # 高清 JPEG 加上 base64 后可能超过普通后台取帧的 512 KiB 上限。
            data = await request.clone(client_max_size=2 * 1024 * 1024).json()
            question = data["question"].strip()
            jpeg = base64.b64decode(data["image"], validate=True)
            if not jpeg or not question or len(question) > 4096:
                raise ValueError
        except (TypeError, KeyError, ValueError, AttributeError):
            raise web.HTTPBadRequest()
        # 优先使用本地精确计数（人数、手指）；一般看图优先走 Qwen3-VL，未就绪时回退旧路径。
        if analyzer.check_health_sync():
            counted = await asyncio.get_running_loop().run_in_executor(
                request.app[VISION_POOL], vision.inspect_counts, jpeg, question
            )
            if counted:
                cue = VISUAL_PREFIX + counted
            else:
                scene = await analyzer.analyze(jpeg, question=question)
                answer = (scene.get("answer") or summarize_scene(scene)) if scene else ""
                cue = VISUAL_PREFIX + (answer or "无法确认，画面没有识别清楚。")
            return web.json_response({"visual": cue}, headers={"Cache-Control": "no-store"})
        work = (vision.inspect, jpeg, question)
    elif request.method == "DELETE":
        work = (vision.close,)
        jpeg = b""
    else:
        jpeg = await request.read()
        if not jpeg and analyzer.check_health_sync():
            return web.json_response({"visual": "", "vlm": True}, headers={"Cache-Control": "no-store", "X-Bobo-VLM": "1"})
        work = (vision.describe, jpeg) if jpeg else (vision.load,)
    try:
        cue = await asyncio.get_running_loop().run_in_executor(
            request.app[VISION_POOL], *work
        )
    except Exception:
        logging.exception("视觉模型不可用")
        raise web.HTTPServiceUnavailable()
    if inspect_frame:
        cue = VISUAL_PREFIX + (cue or "无法确认，画面没有识别清楚。")
    return web.json_response({"visual": cue if jpeg else ""}, headers={"Cache-Control": "no-store"})


async def listen(request):
    ws = web.WebSocketResponse(max_msg_size=4096)
    await ws.prepare(request)

    async def send(event):
        # 页面关闭时，最后几帧静音或转写可能还在处理中。
        with suppress(ConnectionResetError):
            await ws.send_json(event)

    app = request.app
    try:
        speech = await asyncio.shield(app[SPEECH])
        vad = await asyncio.to_thread(Segmenter)
    except Exception:
        logging.exception("语音模型不可用")
        await send({"type": "unavailable"})
        return ws

    queue = asyncio.Queue()

    async def transcribe():
        while True:
            audio = await queue.get()
            try:
                text, scores = await asyncio.get_running_loop().run_in_executor(
                    app[SPEECH_POOL], speech.recognize, audio
                )
                sound_events = scores.pop("_events", []) if isinstance(scores, dict) else []
                for ev in sound_events:
                    await send({"type": "sound_event", "event": ev})
                await send({"type": "text", "text": text, "scores": scores})
            except Exception:
                logging.exception("转写失败")
                await send({"type": "error"})
            finally:
                queue.task_done()

    partial_task = None

    async def probe_partial(kind, audio):
        try:
            text = await asyncio.get_running_loop().run_in_executor(
                app[SPEECH_POOL], speech.transcribe_only, audio
            )
            if not isinstance(text, str) or not text:
                return
            state, limit = endpoint_decision(text)
            if kind == "pause" and hasattr(vad, "set_silence_limit"):
                vad.set_silence_limit(limit)
            await send({"type": "partial", "text": text, "state": state})
        except Exception:
            pass

    async def feed(frame, *, allow_partial=True):
        nonlocal partial_task
        event = await asyncio.to_thread(vad.feed, frame)
        if isinstance(event, str):
            await send({"type": "start"})
        elif event is not None:
            if partial_task and not partial_task.done():
                partial_task.cancel()
            await send({"type": "end"})
            queue.put_nowait(event)
        elif allow_partial and hasattr(vad, "should_probe_partial") and hasattr(speech, "transcribe_only"):
            probe = vad.should_probe_partial()
            if probe in ("pause", "chunk") and (partial_task is None or partial_task.done()):
                snap = vad.snapshot()
                if isinstance(snap, np.ndarray) and snap.size:
                    partial_task = asyncio.create_task(probe_partial(probe, snap))

    worker = asyncio.create_task(transcribe())
    try:
        await send({"type": "ready"})
        async for msg in ws:
            if msg.type == WSMsgType.BINARY and len(msg.data) == 1024:
                await feed(np.frombuffer(msg.data, dtype="<i2").astype(np.float32) / 32768.0)
            elif msg.type == WSMsgType.BINARY and len(msg.data) == 2048:
                await feed(np.frombuffer(msg.data, dtype="<f4").copy())
            elif msg.type == WSMsgType.TEXT and msg.data == "finish":
                for _ in range(38):
                    await feed(np.zeros(512, dtype=np.float32), allow_partial=False)
                await queue.join()
                break
    finally:
        if partial_task and not partial_task.done():
            partial_task.cancel()
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)
    return ws


async def models(app):
    app[CLIENT] = create_client()
    app[VISION] = Vision()
    app[SCENE] = SceneAnalyzer()
    app[GAZE] = Gaze()
    with ThreadPoolExecutor(1) as speech_pool, ThreadPoolExecutor(1) as vision_pool, ThreadPoolExecutor(1) as gaze_pool:
        app[GAZE_POOL] = gaze_pool
        app[SPEECH_POOL] = speech_pool
        app[VISION_POOL] = vision_pool
        app[SPEECH] = asyncio.get_running_loop().run_in_executor(speech_pool, Speech)
        yield
        await app[ENGINE].close()
        await app[SCENE].close()
        if app[CLIENT]:
            await app[CLIENT].close()
        loop = asyncio.get_running_loop()
        await loop.run_in_executor(vision_pool, app[VISION].close)
        speech, = await asyncio.gather(app[SPEECH], return_exceptions=True)
        if not isinstance(speech, BaseException):
            speech.close()


async def memory_runtime(app):
    memory = app[MEMORY] = LocalMemory()
    task = asyncio.create_task(memory.start())
    yield
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    await memory.close()


def create_app(preload=False):
    app = web.Application(middlewares=[local_only], client_max_size=512 * 1024)
    app[ENGINE] = VoiceEngine()
    app.cleanup_ctx.append(models)
    if preload:
        app.cleanup_ctx.append(memory_runtime)
        app.on_startup.append(preload_voice)
    app.router.add_post("/api/chat", chat)
    app.router.add_post("/api/proactive", chat)
    app.router.add_post("/api/think", chat)
    app.router.add_post("/api/reflect", chat)
    app.router.add_post("/api/stream", stream_voice)
    app.router.add_post("/api/voice", voice)
    app.router.add_post("/api/look", look)
    app.router.add_post("/api/scene", scene_understand)
    app.router.add_post("/api/gaze", gaze)
    app.router.add_post("/api/see", look)
    app.router.add_delete("/api/look", look)
    app.router.add_get("/api/persona", persona_info)
    app.router.add_get("/api/listen", listen)
    app.router.add_get("/", home)
    app.router.add_static("/", ROOT / "web")
    return app


async def preload_voice(app):
    try:
        await app[ENGINE].start()
    except OSError:
        logging.warning("情感语音未安装，使用系统朗读")


def ready(message):
    print(message, flush=True)
    if "--open" in sys.argv:
        webbrowser.open(URL)


if __name__ == "__main__":
    os.environ["HF_HUB_OFFLINE"] = "1"
    logging.basicConfig(level=logging.WARNING)
    web.run_app(create_app(preload=True), host="127.0.0.1", port=PORT, print=ready, access_log=None)
