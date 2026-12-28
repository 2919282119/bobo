import asyncio
import json
import logging
import sys

from .companion import ROOT


PYTHON = ROOT / (
    ".models/memory-env/Scripts/python.exe"
    if sys.platform == "win32"
    else ".models/memory-env/bin/python"
)
MODEL = ROOT / ".models/bge-small-zh/model.safetensors"


class LocalMemory:
    def __init__(self):
        self.child = None
        self.ready = False

    async def start(self):
        if not PYTHON.exists() or not MODEL.exists():
            return
        try:
            self.child = await asyncio.create_subprocess_exec(
                str(PYTHON), "-B", "-X", "utf8", "-u", str(ROOT / "app/workers/memory_worker.py"),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, cwd=ROOT
            )
            async with asyncio.timeout(120):
                self.ready = (await self.child.stdout.readline()).strip() == b"ready"
        except OSError:
            await self.close()
            logging.warning("Mem0 预热失败，沿用浏览器偏好")

    async def select(self, data):
        notes = data.get("notes")
        if not self.ready or not isinstance(notes, list) or len(notes) <= 3:
            return
        if not all(isinstance(note, str) and len(note) <= 500 for note in notes):
            return
        query = " ".join(part["text"] for part in data["parts"])
        # 预热或正在服务其他请求时直接降级，不排队阻塞对话。
        self.ready = False
        try:
            payload = json.dumps({"query": query[-1000:], "notes": notes[-20:]})
            self.child.stdin.write(payload.encode() + b"\n")
            async with asyncio.timeout(1):
                result = json.loads(await self.child.stdout.readline())
            if result and all(note in notes for note in result):
                data["notes"] = result
            self.ready = True
        except (OSError, ValueError):
            logging.warning("Mem0 检索失败，沿用浏览器偏好")
            await self.close()

    async def close(self):
        self.ready = False
        if self.child and self.child.returncode is None:
            self.child.terminate()
            await self.child.wait()
