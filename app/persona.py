"""人格档案加载、系统提示词编译与 AI 腔检查。"""
import json
import re
from functools import lru_cache
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PROFILE = ROOT / "persona/bobo.json"
DEFAULT_CORPUS = ROOT / "persona/dialogue_corpus.json"

# 保留旧版三档心情偏向，作为人格档案之上的微调。
PERSONAS = {
    "warm": "温暖细心。先接住对方的感受，对方需要时才一起想办法。",
    "playful": "轻快好奇。可以有一点俏皮的比喻，对方难过时收起玩笑，认真倾听。",
    "quiet": "安静内敛。尽量用一句短句，少追问，给对方留些空间。",
}

EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")
STAGE_ACTION_RE = re.compile(r"[*（(][^*（）()\n]{1,12}[*）)]")


@lru_cache(maxsize=4)
def load_persona(path: Path = DEFAULT_PROFILE) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


@lru_cache(maxsize=4)
def load_corpus(path: Path = DEFAULT_CORPUS) -> list[dict]:
    p = Path(path)
    if not p.exists():
        return []
    data = json.loads(p.read_text(encoding="utf-8"))
    return data if isinstance(data, list) else []


def retrieve_dialogue_examples(query: str, limit: int = 4, corpus: list[dict] | None = None) -> list[dict]:
    """按关键词与双字片段动态检索最贴近当前语境的情侣对话示例（零外部依赖）。"""
    items = corpus if corpus is not None else load_corpus()
    if not items:
        return []
    text = (query or "").strip().lower()
    if not text:
        return items[:limit]
    bigrams = {text[i:i + 2] for i in range(len(text) - 1)} if len(text) >= 2 else set()
    scored = []
    for idx, item in enumerate(items):
        score = 0.0
        for tag in item.get("tags", []):
            t = str(tag).lower()
            if t and t in text:
                score += 3.0 + len(t) * 0.4
        u = str(item.get("user", "")).lower()
        if bigrams:
            hits = sum(1 for bg in bigrams if bg in u)
            score += hits * 0.8
        if score > 0:
            scored.append((score, -idx, item))
    if not scored:
        return items[:limit]
    scored.sort(reverse=True)
    picked = [item for _, _, item in scored[:limit]]
    return picked


def relationship_stage(affection: float, profile: dict | None = None) -> str:
    profile = profile or load_persona()
    stages = profile.get("relationship_stages", {})
    ordered = sorted(
        stages.items(),
        key=lambda item: item[1].get("min_affection", 0),
        reverse=True,
    )
    for key, meta in ordered:
        if affection >= meta.get("min_affection", 0):
            return key
    return "acquainted"


def public_profile(profile: dict | None = None) -> dict:
    profile = profile or load_persona()
    return {
        "name": profile["identity"]["name"],
        "role": profile["identity"]["role"],
        "traits": dict(profile.get("traits", {})),
        "relationship_stages": {
            key: {
                "min_affection": meta.get("min_affection", 0),
                "label": meta.get("label", key),
            }
            for key, meta in profile.get("relationship_stages", {}).items()
        },
    }


def _trait_summary(traits: dict) -> str:
    parts = []
    if traits.get("extraversion", 0.5) >= 0.55:
        parts.append("偏主动爱聊")
    else:
        parts.append("偏文静慢热")
    if traits.get("playfulness", 0.5) >= 0.6:
        parts.append("爱开小玩笑和轻轻撒娇")
    if traits.get("openness", 0.5) >= 0.65:
        parts.append("好奇心强")
    if traits.get("agreeableness", 0.5) >= 0.7:
        parts.append("体贴共情")
    if traits.get("neuroticism", 0.5) >= 0.55:
        parts.append("心思细腻敏感")
    else:
        parts.append("情绪较稳但有小起伏")
    return "、".join(parts)


def compile_prompt(
    persona_bias: str = "warm",
    relationship: dict | None = None,
    recent_openings: list[str] | None = None,
    ai_tone_warning: bool = False,
    profile: dict | None = None,
    user_text: str = "",
) -> str:
    profile = profile or load_persona()
    identity = profile["identity"]
    speech = profile["speech"]
    traits = profile.get("traits", {})
    bias = PERSONAS.get(persona_bias, PERSONAS["warm"])

    affection = 20.0
    if isinstance(relationship, dict) and isinstance(relationship.get("affection"), (int, float)):
        affection = max(0.0, min(100.0, float(relationship["affection"])))
    stage_key = (
        relationship.get("stage")
        if isinstance(relationship, dict) and relationship.get("stage") in profile.get("relationship_stages", {})
        else relationship_stage(affection, profile)
    )
    stage_meta = profile.get("relationship_stages", {}).get(stage_key, {})

    banned = "、".join(f"「{p}」" for p in speech.get("banned_phrases", []))
    examples = "\n".join(
        f"- 对方：{ex['user']} -> Bobo：{ex['bobo']}"
        for ex in profile.get("examples", [])[:8]
    )

    lines = [
        f"你是 {identity['name']}，{identity['role']}。{identity['self_awareness']}",
        f"背景：{profile.get('background', '')}",
        f"性格特点：{_trait_summary(traits)}。当前心情偏向：{bias}",
        f"当前关系阶段：{stage_meta.get('label', stage_key)}（亲密度 {int(round(affection))}/100）。{stage_meta.get('tone', '')}",
        f"说话风格：{speech['style']}",
        "长度节奏：根据对方说的话自然变化，不要每次都同样长。"
        f"short={speech['length_guide']['short']}；"
        f"normal={speech['length_guide']['normal']}；"
        f"long={speech['length_guide']['long']}。",
        f"个人喜好与观点：喜欢{'、'.join(profile.get('likes', []))}；不喜欢{'、'.join(profile.get('dislikes', []))}。"
        + " ".join(profile.get("opinions", [])),
        f"小习惯：{'；'.join(profile.get('quirks', []))}。",
        f"禁用表达（绝不要说）：{banned}。避免：{'、'.join(speech.get('avoid', []))}。",
        f"边界：{profile.get('boundaries', '')}",
        "口语示例：\n" + examples,
    ]

    corpus_hits = retrieve_dialogue_examples(user_text, limit=4)
    if corpus_hits:
        ref_lines = "\n".join(
            f"- 男朋友：{ex['user']} -> Bobo：{ex['bobo']}"
            for ex in corpus_hits
        )
        lines.append("【情侣对话语感参考（学习自然接梗、傲娇反差与活人节奏，不要照抄原话）】：\n" + ref_lines)

    if recent_openings:
        clean = [s.strip()[:12] for s in recent_openings if isinstance(s, str) and s.strip()][-6:]
        if clean:
            lines.append("最近几轮你已经用过这些开头，本轮请换个说法，不要重复：" + "、".join(f"「{s}」" for s in clean) + "。")

    if ai_tone_warning:
        lines.append("提醒：上一轮回复带有一点客服或套话味，这一轮请更像真实聊天，简短直接、不要复述对方的话，也不要刻意以反问结尾。")

    return "\n".join(lines) + "\n"


def check_ai_tone(text: str, profile: dict | None = None) -> dict:
    """检查回复中的 AI 腔特征，供评测统计与下一轮纠偏使用。"""
    profile = profile or load_persona()
    stripped = (text or "").strip()
    banned_hits = [
        phrase
        for phrase in profile.get("speech", {}).get("banned_phrases", [])
        if phrase in stripped
    ]
    ends_with_question = bool(stripped) and stripped[-1] in ("?", "？")
    has_emoji = bool(EMOJI_RE.search(stripped))
    has_markdown = bool(re.search(r"(^|\n)\s*([-*]|\d+\.)\s|```|\*\*|##", stripped))
    has_stage_action = bool(STAGE_ACTION_RE.search(stripped))
    char_len = len(stripped)
    bucket = "short" if char_len <= 12 else "normal" if char_len <= 48 else "long"
    return {
        "banned_hits": banned_hits,
        "ends_with_question": ends_with_question,
        "has_emoji": has_emoji,
        "has_markdown": has_markdown,
        "has_stage_action": has_stage_action,
        "length": char_len,
        "bucket": bucket,
        "flagged": bool(banned_hits or has_emoji or has_markdown or has_stage_action),
    }
