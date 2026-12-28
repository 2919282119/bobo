"""P1 评测脚本：离线校验剧本与 AI 腔检测器；--live 模式真实调用 DeepSeek 统计指标。"""
import argparse
import asyncio
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.companion import create_client, respond  # noqa: E402
from app.persona import check_ai_tone, compile_prompt, load_persona  # noqa: E402

SCENARIOS_PATH = Path(__file__).resolve().parent / "scenarios.json"


def load_scenarios() -> list[dict]:
    return json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))


def run_offline() -> int:
    scenarios = load_scenarios()
    profile = load_persona()
    assert len(scenarios) >= 30, f"期望至少 30 个剧本，实际 {len(scenarios)}"
    ids = [s["id"] for s in scenarios]
    assert len(ids) == len(set(ids)), "存在重复剧本 id"

    # 验证每个剧本都能正常编译系统提示词
    for sc in scenarios:
        data = sc["data"]
        prompt = compile_prompt(
            persona_bias=data.get("persona", "warm"),
            relationship=data.get("relationship"),
            recent_openings=data.get("recent_openings"),
            profile=profile,
        )
        assert "AI 女友" in prompt

    # 验证 AI 腔检测器对典型正反例的区分能力
    bad_samples = [
        "听起来你今天很辛苦，我理解你的感受，有什么我可以帮你的吗？",
        "太棒了！😊 *抱抱*",
        "你可以尝试以下方法：\n1. 早点睡",
    ]
    good_samples = [
        "辛苦啦，快瘫着歇会儿。",
        "哈哈真的假的，有拍到吗？",
        "啊……那也太憋屈了，我站你这边。",
    ]
    for text in bad_samples:
        assert check_ai_tone(text, profile)["flagged"], f"应检出 AI 腔：{text}"
    for text in good_samples:
        assert not check_ai_tone(text, profile)["flagged"], f"误报自然口语：{text}"

    print(f"离线评测通过：{len(scenarios)} 个剧本结构有效，提示词编译正常，AI 腔检查器校验通过。")
    return 0


async def run_live(limit: int | None = None) -> int:
    client = create_client()
    if not client:
        print("未配置 DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL，无法运行 --live 评测。", file=sys.stderr)
        return 1
    scenarios = load_scenarios()
    if limit:
        scenarios = scenarios[:limit]

    banned_count = 0
    flagged_count = 0
    question_count = 0
    buckets = Counter()
    openings = []

    try:
        for sc in scenarios:
            res = await respond(client, sc["data"])
            text = res["response"]
            tone = check_ai_tone(text)
            if tone["banned_hits"]:
                banned_count += 1
            if tone["flagged"]:
                flagged_count += 1
            if tone["ends_with_question"]:
                question_count += 1
            buckets[tone["bucket"]] += 1
            openings.append(text[:2])
            mark = " [AI腔!]" if tone["flagged"] else ""
            print(f"[{sc['id']}] ({res.get('length', tone['bucket'])}) {text}{mark}")
    finally:
        await client.close()

    total = len(scenarios)
    unique_ratio = len(set(openings)) / total if total else 1.0
    print("\n=== 评测汇总 ===")
    print(f"样本数：{total}")
    print(f"禁用句式命中率：{banned_count}/{total} ({banned_count / total:.1%})")
    print(f"AI 腔违规率（含表情/旁白/Markdown）：{flagged_count}/{total} ({flagged_count / total:.1%})")
    print(f"问句结尾比例：{question_count}/{total} ({question_count / total:.1%})")
    print(f"长度分布：short={buckets['short']}, normal={buckets['normal']}, long={buckets['long']}")
    print(f"前两字去重率：{unique_ratio:.1%}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Bobo P1 场景与 AI 腔评测")
    parser.add_argument("--live", action="store_true", help="真实调用 DeepSeek（可能产生少量费用）")
    parser.add_argument("--limit", type=int, default=None, help="只跑前 N 个剧本")
    args = parser.parse_args()
    if args.live:
        return asyncio.run(run_live(args.limit))
    return run_offline()


if __name__ == "__main__":
    raise SystemExit(main())
