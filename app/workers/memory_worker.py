"""本机 Mem0 只索引本次请求的偏好，浏览器保留唯一持久副本。"""
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def load(directory):
    os.environ.update(MEM0_DIR=directory, MEM0_TELEMETRY="False", HF_HUB_OFFLINE="1",
                      CUDA_VISIBLE_DEVICES="", OPENAI_API_KEY="offline",
                      OPENAI_BASE_URL="http://127.0.0.1:1/v1")
    from mem0 import Memory
    from qdrant_client import QdrantClient

    model = Path(__file__).resolve().parents[2] / ".models/bge-small-zh"
    return Memory.from_config({
        "history_db_path": ":memory:",
        "embedder": {"provider": "huggingface", "config": {
            "model": str(model), "model_kwargs": {"device": "cpu", "local_files_only": True}
        }},
        "vector_store": {"provider": "qdrant", "config": {
            "client": QdrantClient(":memory:"), "path": directory, "embedding_model_dims": 512
        }}
    })


def recall(memory, query, notes):
    try:
        memory.add([{"role": "user", "content": note} for note in notes],
                   user_id="bobo", infer=False)
        hits = memory.search(query, user_id="bobo", limit=3, rerank=False)
        return [hit["memory"] for hit in hits["results"]]
    finally:
        memory.delete_all(user_id="bobo")
        # mem0ai 1.0.1 的 SQLiteManager.reset 会重复获取同一把锁。
        memory.db.close()
        memory.db = type(memory.db)(":memory:")


if __name__ == "__main__":
    pipe = sys.stdout
    sys.stdout = sys.stderr
    with TemporaryDirectory() as directory:
        engine = load(directory)
        print("ready", file=pipe, flush=True)
        for line in sys.stdin:
            print(json.dumps(recall(engine, **json.loads(line))), file=pipe, flush=True)
