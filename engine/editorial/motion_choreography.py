"""Beat-Level Motion Choreography Schema & Density Validator for Athar Studio.

Guarantees ZERO static frames by requiring every scene to emit a structured
`motion_beats` array (one new visual beat every 2-3 seconds), strictly locked to
one of the 11 official visual modes, exact `display_text` trigger anchor word,
non-empty data-rich `visual_payload`, and English archival/cinematic B-roll query.
"""

from __future__ import annotations

import re
from typing import Any, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine.editorial.script_validator import (
    normalize_arabic_for_match,
    strip_diacritics,
    verify_comparison_item_polarity,
)

MotionVisualMode = Literal[
    "crash_curve",
    "divergence_chart",
    "animated_scale",
    "flow_arrows",
    "flying_documents",
    "kinetic_counter",
    "marker_highlight",
    "focus_callout",
    "classical_broll",
    "split_contrast",
    "kinetic_quote",
]

VALID_MOTION_VISUAL_MODES: tuple[MotionVisualMode, ...] = (
    "crash_curve",
    "divergence_chart",
    "animated_scale",
    "flow_arrows",
    "flying_documents",
    "kinetic_counter",
    "marker_highlight",
    "focus_callout",
    "classical_broll",
    "split_contrast",
    "kinetic_quote",
)

_MODE_SET: frozenset[str] = frozenset(VALID_MOTION_VISUAL_MODES)
_AR_LETTER_RE = re.compile(r"[\u0621-\u064A]")
_EN_WORD_RE = re.compile(r"[A-Za-z]{2,}")
_NUMBER_TOKEN_RE = re.compile(r"\d+(?:[.,]\d+)?")
_YEAR_RE = re.compile(r"\b(1[4-9]\d{2}|20[0-2]\d)\b")
_AR_STOP_TRIGGERS: frozenset[str] = frozenset(
    {
        "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "ما", "لا", "و", "ثم", "أو", "او",
        "هو", "هي", "كان", "قد", "هذا", "هذه", "التي", "الذي", "لكن", "ولكن", "ففي", "وفي", "ومن",
        "وعلى", "بل", "لم", "لن", "حيث", "بينما", "عندما", "إذا", "اذا", "حتى", "مع", "كل",
        "ثلاثين", "وثلاثين", "أربعين", "واربعين", "عشرين", "وعشرين", "خمسين", "ستين", "سبعين",
        "ثمانين", "تسعين", "العشرات", "المئات", "المقارنة",
    }
)
_AR_DANGLING_TAIL_WORDS: frozenset[str] = frozenset(
    {
        "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "لكن", "ولكن", "ثم", "أو", "او",
        "بل", "و", "ف", "مع", "بين", "عند", "عندما", "بينما", "لأن", "لان", "كي", "لكي", "حتى",
        "عام", "سنة", "منذ", "لها", "له", "لهم", "إليها", "منها", "فيها", "عليها", "أكثر",
    }
)
_ENGLISH_STYLE_LEAK_RE = re.compile(
    r"\b(?:dark\s+chiaroscuro|chiaroscuro\s+tension|moody\s+lighting|slow\s+push[- ]?in|"
    r"medium\s+archival\s+frame|editorial\s+tension|cinematic\s+dark|visual\s+style|mood\s+hint|"
    r"subtitle\s+hint|prompt\s+hint|style\s+hint)\b",
    re.IGNORECASE,
)
_DOC_MENTION_RE = re.compile(
    r"(?:عقد|عقود|ورق|ورقة|أوراق|اوراق|وثيق|وثائق|كتاب|كتب|مخطوط|سجل|سجلات|أرشيف|ارشيف|"
    r"قانون|مرسوم|خطاب|رسالة|صحيفة|جريدة|فاتورة|إيصال|ايصال|توقيع|توقّع|صك|محاكم|محكمة)"
)
MAX_FLYING_DOCUMENTS_PER_EPISODE: int = 2
_BANNED_PLACEHOLDERS: tuple[str, ...] = (
    "تصاعد الرهان",
    "السبب الخفي",
    "نقطة اللاعودة",
)
_MODE_ROTATION_ORDER: tuple[MotionVisualMode, ...] = (
    "kinetic_counter",
    "animated_scale",
    "divergence_chart",
    "crash_curve",
    "split_contrast",
    "flow_arrows",
    "marker_highlight",
    "kinetic_quote",
    "classical_broll",
    "focus_callout",
)


def is_leaked_english_style_string(val: Any) -> bool:
    """Detect English style/mood/prompt hint strings that must NEVER render on Arabic screens."""
    s = str(val or "").strip()
    if not s or _AR_LETTER_RE.search(s):
        return False
    if _ENGLISH_STYLE_LEAK_RE.search(s):
        return True
    latin_words = _EN_WORD_RE.findall(s)
    return len(latin_words) >= 2 and not _NUMBER_TOKEN_RE.search(s)


def _is_bad_semantic_fragment(val: Any) -> bool:
    """Return True when a label is empty, English style leakage, a stop-word, or a dangling fragment."""
    s = strip_diacritics(str(val or "")).strip()
    if not s:
        return True
    if is_leaked_english_style_string(s):
        return True
    cleaned = re.sub(r"[.,،؛:!؟\"'«»()—–…\[\]{}]+", " ", s)
    tokens = [t for t in cleaned.split() if t]
    if not tokens:
        return True
    if len(tokens) == 1:
        norm = normalize_arabic_for_match(tokens[0])
        if norm in _AR_STOP_TRIGGERS or tokens[0] in _AR_STOP_TRIGGERS:
            return True
        if _AR_LETTER_RE.search(norm) and len(norm) <= 2:
            return True
        return False
    if all(normalize_arabic_for_match(t) in _AR_STOP_TRIGGERS or t in _AR_STOP_TRIGGERS for t in tokens):
        return True
    last_norm = normalize_arabic_for_match(tokens[-1])
    if last_norm in _AR_DANGLING_TAIL_WORDS:
        return True
    return False


def _truncate_arabic_words(text: str, *, max_chars: int = 86, max_words: int = 12) -> str:
    """Truncate Arabic text strictly at complete word boundaries (NEVER mid-word)."""
    s = re.sub(r"\s+", " ", strip_diacritics(str(text or ""))).strip()
    if not s:
        return ""
    kept: list[str] = []
    cur_len = 0
    for w in s.split():
        if len(kept) >= max_words:
            break
        add_len = (1 if kept else 0) + len(w)
        if kept and cur_len + add_len > max_chars:
            break
        kept.append(w)
        cur_len += add_len
    while len(kept) > 1 and normalize_arabic_for_match(kept[-1]) in _AR_DANGLING_TAIL_WORDS:
        kept.pop()
    return " ".join(kept).rstrip("،؛, ")


def _scene_mentions_documents(display_text: str) -> bool:
    return bool(_DOC_MENTION_RE.search(strip_diacritics(str(display_text or ""))))


def _infer_contextual_stamp_label(display_text: str) -> tuple[str, str]:
    """Return a contextual `(stamp_label, stamp_tone)` — NEVER blindly hardcode `باطل`."""
    d = strip_diacritics(str(display_text or ""))
    if re.search(r"انهار|انهيار|سقوط|إفلاس|افلاس|هوت|هوى|صفر", d):
        return "انهيار", "red"
    if re.search(r"عقد|عقود|ورق|آجل|مؤجل", d):
        return "عقد ورق", "gold"
    if re.search(r"محكم|قانون|مرسوم|قرار|رفضت", d):
        return "قرار رسمي", "red"
    if re.search(r"صفق|مزاد|شراء|بيع|تاجر", d):
        return "صفقة", "gold"
    if re.search(r"سجل|سجلات|أرشيف|ارشيف|مخطوط|كتاب", d):
        return "سجل أرشيفي", "gold"
    return "وثيقة تاريخية", "gold"


def _extract_scene_ordinal(scene: dict[str, Any], explicit_index: int | None) -> int:
    if explicit_index is not None:
        return max(0, int(explicit_index))
    sid = str(scene.get("id") or "")
    m = re.search(r"(\d+)", sid)
    if m:
        return max(0, int(m.group(1)) - 1)
    return 0


class MotionBeat(BaseModel):
    """Single millisecond-bindable visual beat inside a scene's `motion_beats` array."""

    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)

    beat_id: str = Field(..., min_length=1)
    visual_mode: MotionVisualMode
    trigger_word: str = Field(..., min_length=1)
    visual_payload: dict[str, Any]
    visual_search_query: str = Field(..., min_length=3)
    offset_sec: float = Field(default=0.0, ge=0.0)
    duration_sec: float = Field(default=2.5, ge=0.8, le=6.0)
    trigger_sec: float | None = Field(default=None, ge=0.0)
    trigger_ms: int | None = Field(default=None, ge=0)

    @field_validator("visual_mode")
    @classmethod
    def _check_mode(cls, val: str) -> str:
        if val not in _MODE_SET:
            raise ValueError(f"Unsupported visual_mode {val!r}. Must be one of {VALID_MOTION_VISUAL_MODES}.")
        return val

    @field_validator("visual_search_query")
    @classmethod
    def _check_english_query(cls, val: str) -> str:
        if not _EN_WORD_RE.search(val or ""):
            raise ValueError(
                f"visual_search_query must contain concrete English archival/B-roll terms, got {val!r}."
            )
        return val


def validate_visual_payload(visual_mode: str, payload: Any) -> list[str]:
    """Validate structured data requirements for each of the 11 motion visual modes."""
    if not isinstance(payload, dict) or not payload:
        return [f"{visual_mode}: visual_payload must be a non-empty structured dict (zero empty text-only cards)."]

    payload_blob = str(payload)
    for ph in _BANNED_PLACEHOLDERS:
        if ph in payload_blob:
            return [f"{visual_mode}: visual_payload contains banned generic placeholder {ph!r}."]

    errors: list[str] = []

    # Ban leaked English style/mood/prompt hint strings in ANY on-screen display field
    for disp_key in ("title", "label", "accent_label", "peak_label", "note", "era", "subject", "stamp_label", "stampLabel", "left_label", "right_label"):
        val = payload.get(disp_key)
        if isinstance(val, str) and is_leaked_english_style_string(val):
            errors.append(f"{visual_mode}.{disp_key}: leaked English style/prompt string {val!r} is forbidden on screen.")

    if visual_mode == "crash_curve":
        pts = payload.get("points")
        if not isinstance(pts, list) or len(pts) < 2:
            errors.append("crash_curve requires `points` list with at least 2 numeric data points.")
        else:
            for p in pts:
                if not isinstance(p, dict) or not isinstance(p.get("value"), (int, float)):
                    errors.append("crash_curve `points` entries require numeric `value` and `label`.")
                    break
        for ck in ("title", "accent_label"):
            if payload.get(ck) is not None and _is_bad_semantic_fragment(payload.get(ck)):
                errors.append(f"crash_curve.{ck} must be a concise semantic label, not a stop-word/fragment ({payload.get(ck)!r}).")

    elif visual_mode == "divergence_chart":
        sa = payload.get("series_a")
        sb = payload.get("series_b")
        if not isinstance(sa, list) or len(sa) < 2 or not isinstance(sb, list) or len(sb) < 2:
            errors.append("divergence_chart requires both `series_a` and `series_b` with >= 2 points each.")

    elif visual_mode == "animated_scale":
        left = payload.get("left_side")
        right = payload.get("right_side")
        if not isinstance(left, dict) or not isinstance(right, dict):
            # Also support concise flat semantic payload (`left_label`, `right_label`, `counter_label`)
            if not (str(payload.get("left_label") or "").strip() and str(payload.get("right_label") or "").strip()):
                errors.append("animated_scale requires structured `left_side`/`right_side` objects or `left_label`/`right_label`.")
            else:
                for fk in ("left_label", "right_label"):
                    if _is_bad_semantic_fragment(payload.get(fk)):
                        errors.append(f"animated_scale.{fk} must be a concise semantic label ({payload.get(fk)!r}).")
        else:
            for side_name, side in (("left_side", left), ("right_side", right)):
                lbl = str(side.get("label") or "").strip()
                if not lbl:
                    errors.append(f"animated_scale.{side_name} requires a non-empty `label`.")
                elif _is_bad_semantic_fragment(lbl):
                    errors.append(f"animated_scale.{side_name}.label must be a concise semantic label, not a stop-word/fragment ({lbl!r}).")
                if not isinstance(side.get("weight", side.get("value")), (int, float)):
                    errors.append(f"animated_scale.{side_name} requires numeric `weight` or `value`.")
                if side.get("polarity") is not None:
                    ok, _exp, err = verify_comparison_item_polarity(side)
                    if not ok and err:
                        errors.append(f"animated_scale.{side_name}: {err}")

    elif visual_mode == "flow_arrows":
        nodes = payload.get("nodes")
        if not isinstance(nodes, list) or len(nodes) < 2 or not all(str(n).strip() for n in nodes):
            errors.append("flow_arrows requires `nodes` list with at least 2 non-empty step labels.")
        else:
            for ni, n in enumerate(nodes):
                n_lbl = n.get("label") if isinstance(n, dict) else n
                if _is_bad_semantic_fragment(n_lbl):
                    errors.append(f"flow_arrows.nodes[{ni}] must be a complete conceptual stage, not a chopped fragment/stop-word ({n_lbl!r}).")

    elif visual_mode == "flying_documents":
        docs = payload.get("documents")
        if not isinstance(docs, list) or len(docs) < 1:
            errors.append("flying_documents requires `documents` list with at least 1 archival document object.")
        elif not isinstance(docs[0], dict) or not str(docs[0].get("title") or "").strip():
            errors.append("flying_documents entries require a non-empty `title`.")

    elif visual_mode == "kinetic_counter":
        if not isinstance(payload.get("to_value"), (int, float)):
            errors.append("kinetic_counter requires numeric `to_value`.")
        if not isinstance(payload.get("from_value", 0), (int, float)):
            errors.append("kinetic_counter requires numeric `from_value`.")
        if not str(payload.get("unit") or "").strip():
            errors.append("kinetic_counter requires non-empty `unit` label.")

    elif visual_mode == "marker_highlight":
        excerpt = str(payload.get("excerpt") or "").strip()
        words = payload.get("highlight_words")
        if not excerpt or not isinstance(words, list) or not [w for w in words if str(w).strip()]:
            errors.append("marker_highlight requires non-empty `excerpt` and `highlight_words` list.")

    elif visual_mode == "focus_callout":
        coords = payload.get("target_coords")
        lbl = str(payload.get("label") or "").strip()
        if not lbl:
            errors.append("focus_callout requires non-empty `label`.")
        elif _is_bad_semantic_fragment(lbl):
            errors.append(f"focus_callout.label must be a concise 2-5 word analytical label, not a stop-word/fragment ({lbl!r}).")
        if not isinstance(coords, dict) or not isinstance(coords.get("x"), (int, float)) or not isinstance(coords.get("y"), (int, float)):
            errors.append("focus_callout requires `target_coords: {x, y}` numeric coordinates (0..100).")
        elif not (0.0 <= float(coords["x"]) <= 100.0 and 0.0 <= float(coords["y"]) <= 100.0):
            errors.append("focus_callout `target_coords` must fall within 0..100.")

    elif visual_mode == "classical_broll":
        if not str(payload.get("subject") or "").strip():
            errors.append("classical_broll requires concrete `subject`.")
        if payload.get("mood") and is_leaked_english_style_string(payload.get("mood")):
            errors.append("classical_broll.mood must not leak English style prompts into visual payload.")
        if not str(payload.get("era") or payload.get("framing") or payload.get("context") or "").strip():
            errors.append("classical_broll requires Arabic `era` or concise `context` direction.")

    elif visual_mode == "split_contrast":
        items = payload.get("items")
        if not isinstance(items, list) or len(items) != 2:
            errors.append("split_contrast requires `items` list with exactly 2 contrasting items.")
        else:
            for idx, it in enumerate(items):
                ok, _exp, err = verify_comparison_item_polarity(it)
                if not ok and err:
                    errors.append(f"split_contrast.items[{idx}]: {err}")

    elif visual_mode == "kinetic_quote":
        if not str(payload.get("quote_text") or "").strip():
            errors.append("kinetic_quote requires non-empty `quote_text`.")
        if not str(payload.get("accent_word") or payload.get("attribution") or "").strip():
            errors.append("kinetic_quote requires `accent_word` or `attribution`.")

    else:
        errors.append(f"Unsupported visual_mode: {visual_mode!r}.")

    return errors


def trigger_word_in_display_text(trigger_word: str, display_text: str) -> bool:
    """Return True if `trigger_word` appears cleanly inside `display_text` (normalized Arabic/digits)."""
    t_norm = normalize_arabic_for_match(trigger_word)
    d_norm = normalize_arabic_for_match(display_text)
    if not t_norm or not d_norm:
        return False
    if t_norm in d_norm.split():
        return True
    # Allow multi-word phrase or prefix-attached proclitics (e.g., 'وانهار' matching 'انهار')
    if t_norm in d_norm and len(t_norm) >= 2:
        return True
    return False


def _pick_anchor_tokens(display_text: str, count: int) -> list[str]:
    """Select meaningful, spaced-out anchor words directly from `display_text`."""
    raw_tokens = [
        strip_diacritics(tok).strip(".,،؛:!؟\"'«»()—–…")
        for tok in str(display_text or "").split()
    ]
    clean_tokens = [t for t in raw_tokens if t and (_AR_LETTER_RE.search(t) or _NUMBER_TOKEN_RE.search(t))]
    if not clean_tokens:
        return ["المشهد"]

    # Prefer numeric figures and high-signal content tokens first
    meaningful = [
        (idx, tok)
        for idx, tok in enumerate(clean_tokens)
        if normalize_arabic_for_match(tok) not in _AR_STOP_TRIGGERS and len(tok) >= 2
    ]
    pool = meaningful if len(meaningful) >= count else [(i, t) for i, t in enumerate(clean_tokens)]
    if len(pool) <= count:
        return [tok for _, tok in pool]

    picked: list[str] = []
    step = (len(pool) - 1) / float(max(1, count - 1))
    used_indices: set[int] = set()
    for i in range(count):
        pos = int(round(i * step))
        while pos in used_indices and pos + 1 < len(pool):
            pos += 1
        used_indices.add(pos)
        picked.append(pool[pos][1])
    return picked


def _build_semantic_scale_labels(display_text: str) -> tuple[str, str, str, str]:
    """Return concise standalone semantic labels `(left_label, right_label, left_pol, right_pol)`."""
    d = strip_diacritics(display_text)
    if re.search(r"منزل|بيت|عقار", d) and re.search(r"بصل|زهر|توليب", d):
        return "منزل كامل", "بصلة زهرة واحدة", "positive", "negative"
    if re.search(r"قيم[ةه]", d) and re.search(r"سعر|ضجيج|وهم", d):
        return "القيمة الحقيقية", "السعر الوهمي", "positive", "negative"
    if re.search(r"قطيع|جار|جماع", d) and re.search(r"عقل|فحص|انضباط|صمت", d):
        return "الفحص البارد", "عدوى القطيع", "positive", "negative"
    if re.search(r"ثرو[ةه]|مكسب|ربح", d) and re.search(r"فقاع|خسار|دين|ديون", d):
        return "أصل منتج", "رهان مؤقت", "positive", "negative"
    return "القيمة الحقيقية", "وهم السوق", "positive", "negative"


def _build_semantic_flow_nodes(display_text: str) -> tuple[str, list[str]]:
    """Return `(title, [3 complete conceptual stage labels])` — NEVER chopped sentence slices."""
    d = strip_diacritics(display_text)
    if re.search(r"عقد|عقود|ورق|آجل", d) and re.search(r"انهار|انهيار|سقوط|فقاع", d):
        return "مسار الفقاعة", ["شراء الورق", "تضخم الوهم", "انهيار فوري"]
    if re.search(r"جار|قطيع|خوف|فوات|مكان[ةه]", d):
        return "عدوى القطيع", ["مراقبة الجار", "خوف الفوات", "شراء متأخر"]
    if re.search(r"مزاد|هارلم|صمت|مشتري", d):
        return "لحظة الانكشاف", ["صمت المزاد", "غياب المشتري", "سقوط السعر"]
    if re.search(r"قاعد[ةه]|قرار|فحص|اختبار|توقف", d):
        return "اختبار القرار", ["توقف مؤقت", "فحص الفائدة", "قرار هادئ"]
    return "آلية الأزمة", ["اندفاع جماعي", "تسعير وهمي", "انفجار الفقاعة"]


def _build_semantic_callout(display_text: str, years: list[str]) -> tuple[str, str]:
    """Return concise standalone analytical `(label, note)` — NEVER stray stop-words or lone numbers."""
    d = strip_diacritics(display_text)
    yr_suffix = f" ({years[0]})" if years else ""
    if re.search(r"مزاد|هارلم|صمت", d):
        return "توقف المزايدة", f"بداية الذعر في السوق{yr_suffix}"
    if re.search(r"عقد|عقود|ورق|دين|ديون", d):
        return "مخاطرة العقود الورقية", "تداول مؤجل بلا أصل حقيقي"
    if re.search(r"جار|قطيع|خوف|ندم|مكان", d):
        return "ضغط المقارنة الاجتماعية", "الشراء بدافع الخوف لا القيمة"
    if re.search(r"انهار|انهيار|سقوط|هوت|هوى|إفلاس", d):
        return "لحظة الانكسار", f"هوى السعر بسرعة قياسية{yr_suffix}"
    if re.search(r"قاعد|فائدة|فحص|توقف", d):
        return "مقياس القيمة", "افحص الأثر قبل دفع السعر"
    return "نقطة التحوّل", f"تحوّل حاسم في مسار القصة{yr_suffix}"


def _build_semantic_crash_meta(display_text: str, nums: list[float], years: list[str]) -> tuple[str, str, int]:
    """Return `(title, peak_label, drop_percent)` for `crash_curve`."""
    d = strip_diacritics(display_text)
    if re.search(r"توليب|زهر|بصل|هارلم", d):
        title = "انهيار سوق التوليب"
    elif re.search(r"فقاع", d):
        title = "انفجار الفقاعة المالية"
    elif re.search(r"عقد|عقود|ورق", d):
        title = "سقوط العقود الآجلة"
    else:
        title = "انهيار الأسعار المفاجئ"
    peak_label = f"ذروة {years[-1]}" if years else "ذروة المضاربة"
    pct_match = re.search(r"(\d{2,3})\s*%", display_text)
    drop_pct = int(pct_match.group(1)) if pct_match and 10 <= int(pct_match.group(1)) <= 99 else 90
    return title, peak_label, drop_pct


def _build_payload_for_mode(
    mode: MotionVisualMode,
    *,
    scene: dict[str, Any],
    display_text: str,
    clauses: list[str],
    nums: list[float],
    years: list[str],
    trigger: str,
    base_query: str,
    idx: int,
) -> tuple[dict[str, Any], str]:
    """Construct clean, standalone, human-quality semantic `visual_payload` + English query for `mode`."""
    clean_clause = _truncate_arabic_words(clauses[idx % len(clauses)], max_chars=74, max_words=11)
    if not clean_clause or _is_bad_semantic_fragment(clean_clause):
        clean_clause = _truncate_arabic_words(display_text, max_chars=74, max_words=11)

    if mode == "kinetic_counter":
        if nums:
            val = nums[idx % len(nums)]
            is_yr = bool(years and str(int(val)) in years)
            unit = "عام" if is_yr else ("%" if "%" in display_text and val <= 100 else "وحدة")
            lbl = f"تحوّل حاسم في {int(val)}" if is_yr else ("نسبة التغير القياسية" if unit == "%" else "رقم مفصلي في القصة")
            payload: dict[str, Any] = {
                "from_value": max(0, int(val - 12)) if is_yr else 0,
                "to_value": int(val) if float(val).is_integer() else val,
                "unit": unit,
                "label": lbl,
                "is_year": is_yr,
                "polarity": "negative" if re.search(r"انهار|خسار|هوت|هوى|سقوط", display_text) else "gold",
            }
        else:
            payload = {
                "from_value": 1,
                "to_value": max(2, len(clauses)),
                "unit": "مراحل",
                "label": "تسلسل التحوّل",
            }
        return payload, f"{base_query} vintage ledger closeup"

    if mode == "crash_curve":
        peak_v = max([n for n in nums if n < 1500] or [100.0])
        title, peak_label, drop_pct = _build_semantic_crash_meta(display_text, nums, years)
        start_lbl = years[0] if years else "البداية"
        end_lbl = years[-1] if len(years) >= 2 else "الانهيار"
        payload = {
            "title": title,
            "peak_label": peak_label,
            "drop_percent": drop_pct,
            "accent_label": peak_label,
            "points": [
                {"label": start_lbl, "value": round(max(1.0, peak_v * 0.18), 1)},
                {"label": "الصعود", "value": round(max(1.0, peak_v * 0.62), 1)},
                {"label": peak_label if len(peak_label) <= 12 else "الذروة", "value": round(peak_v, 1)},
                {"label": end_lbl, "value": round(max(0.0, peak_v * (1 - drop_pct / 100.0)), 1)},
            ],
            "polarity": "negative",
        }
        return payload, f"{base_query} stock collapse historic archive"

    if mode == "divergence_chart":
        payload = {
            "title": "انفصال السعر عن القيمة",
            "label_a": "القيمة الحقيقية",
            "label_b": "السعر الوهمي",
            "gap_label": "فجوة الوهم",
            "series_a": [
                {"label": years[0] if years else "1", "value": 20},
                {"label": "2", "value": 22},
                {"label": "3", "value": 24},
                {"label": years[-1] if len(years) >= 2 else "4", "value": 23},
            ],
            "series_b": [
                {"label": years[0] if years else "1", "value": 22},
                {"label": "2", "value": 48},
                {"label": "3", "value": 98},
                {"label": years[-1] if len(years) >= 2 else "4", "value": 10},
            ],
            "polarity": "negative",
        }
        return payload, f"{base_query} antique exchange engraving"

    if mode == "animated_scale":
        l_lbl, r_lbl, l_pol, r_pol = _build_semantic_scale_labels(display_text)
        left_obj: dict[str, Any] = {"label": l_lbl, "weight": 35, "polarity": l_pol}
        right_obj: dict[str, Any] = {"label": r_lbl, "weight": 88, "polarity": r_pol}
        for side_obj in (left_obj, right_obj):
            ok_s, exp_s, _ = verify_comparison_item_polarity(side_obj)
            if not ok_s:
                side_obj["polarity"] = exp_s
        payload = {
            "left_label": l_lbl,
            "right_label": r_lbl,
            "counter_label": years[0] if years else "",
            "year": years[0] if years else "",
            "left_side": left_obj,
            "right_side": right_obj,
            "note": "حين يطغى الوهم تنقلب موازين القيمة",
        }
        return payload, "antique brass balance scale dark dramatic studio"

    if mode == "flow_arrows":
        flow_title, flow_nodes = _build_semantic_flow_nodes(display_text)
        payload = {
            "title": flow_title,
            "nodes": flow_nodes,
        }
        return payload, f"{base_query} dark editorial desk"

    if mode == "flying_documents":
        stamp_label, stamp_tone = _infer_contextual_stamp_label(display_text)
        doc_title = "عقد بيع آجل" if "عقد" in display_text else ("سجل مزاد تاريخي" if "مزاد" in display_text else "وثيقة تاريخية")
        safe_excerpt = _truncate_arabic_words(clean_clause, max_chars=72, max_words=11)
        payload = {
            "stamp_label": stamp_label,
            "stamp_tone": stamp_tone,
            "documents": [
                {
                    "title": doc_title,
                    "year": years[0] if years else "",
                    "excerpt": safe_excerpt,
                }
            ],
        }
        return payload, "archival historical parchment contracts desk lamp"

    if mode == "focus_callout":
        c_lbl, c_note = _build_semantic_callout(display_text, years)
        payload = {
            "label": c_lbl,
            "note": c_note,
            "target_coords": {"x": 52, "y": 42},
            "ring_color": "red" if re.search(r"انهار|سقوط|صمت|مخاطرة", c_lbl) else "gold",
        }
        return payload, f"{base_query} spotlight detail"

    if mode == "split_contrast":
        l_lbl, r_lbl, _, _ = _build_semantic_scale_labels(display_text)
        payload = {
            "title": "الوهم مقابل الحقيقة",
            "items": [
                {"label": r_lbl, "text": "مضاربة بلا أصل ثابت", "polarity": "negative"},
                {"label": l_lbl, "text": "فحص هادئ للقيمة الحقيقية", "polarity": "positive"},
            ],
        }
        return payload, f"{base_query} historical contrast painting"

    if mode == "kinetic_quote":
        quote_src = str(scene.get("quoteText") or "").strip() or clean_clause
        accent = trigger if not _is_bad_semantic_fragment(trigger) else "الحقيقة"
        payload = {
            "quote_text": _truncate_arabic_words(quote_src, max_chars=96, max_words=15),
            "accent_word": accent,
        }
        return payload, f"{base_query} dramatic portrait"

    if mode == "marker_highlight":
        safe_hl = [trigger] if not _is_bad_semantic_fragment(trigger) else []
        if not safe_hl:
            for tok in clean_clause.split():
                if not _is_bad_semantic_fragment(tok):
                    safe_hl = [tok]
                    break
        payload = {
            "excerpt": clean_clause,
            "highlight_words": safe_hl or ["السوق"],
            "year": years[0] if years else "",
        }
        return payload, f"{base_query} historic newspaper print"

    # classical_broll — ZERO English mood/style hint strings rendered on screen!
    payload = {
        "subject": clean_clause,
        "era": f"عام {years[0]}" if years else "أرشيف تاريخي",
        "context": "لقطة أرشيفية وثائقية",
    }
    return payload, f"{base_query} classical oil painting"


def synthesize_scene_motion_beats(
    scene: dict[str, Any],
    *,
    scene_duration_sec: float | None = None,
    default_query: str = "Dutch Golden Age tulip still life painting",
    target_beat_sec: float = 2.5,
    scene_index: int | None = None,
    allow_flying_documents: bool | None = None,
    prev_primary_modes: Sequence[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Deterministically build beat-level `motion_beats` (1 beat every ~2.5s) strictly grounded
    in real numbers, dates, contrast cues, and standalone semantic Arabic payloads.
    - Hard-caps `flying_documents` (only on document/contract scenes, max 2/episode).
    - Actively rotates across ALL visual primitives so adjacent scenes never repeat sequences.
    - NEVER leaks English mood/style strings (e.g. `dark chiaroscuro tension`).
    """
    display_text = str(scene.get("display_text") or scene.get("displayText") or scene.get("narration") or "").strip()
    if not display_text:
        return []

    word_count = max(1, len(display_text.split()))
    est_sec = float(
        scene_duration_sec
        or scene.get("estimatedDurationSec")
        or max(2.5, word_count / 2.35)
    )
    desired_count = max(1, int(round(est_sec / max(1.8, target_beat_sec))))
    if est_sec / desired_count > 3.0:
        desired_count = max(desired_count, int(-(-est_sec // 2.8)))
    desired_count = min(desired_count, max(1, len(display_text.split())))

    anchors = _pick_anchor_tokens(display_text, desired_count)
    nums = [float(n.replace(",", "")) for n in _NUMBER_TOKEN_RE.findall(display_text)]
    years = _YEAR_RE.findall(display_text)
    base_query = str(scene.get("visual_search_query_en") or scene.get("image_query") or default_query).strip()
    if not _EN_WORD_RE.search(base_query):
        base_query = default_query

    clauses = [
        c.strip()
        for c in re.split(r"[،.؛!؟\n—]+", strip_diacritics(display_text))
        if len(c.strip().split()) >= 2
    ] or [strip_diacritics(display_text)]

    has_crash = bool(re.search(r"انهار|انهيار|سقوط|إفلاس|فقاعة|تصفير|خسارة|هوى|هوت|دمار", display_text))
    has_compare = bool(re.search(r"مقابل|بينما|الفرق|مقارنة|أغلى|منزل|بيت|أكثر\s+من", display_text))
    is_quote_scene = bool(scene.get("template") == "peak_quote" or scene.get("quoteText"))
    mentions_docs = _scene_mentions_documents(display_text)
    scene_ordinal = _extract_scene_ordinal(scene, scene_index)
    # Even when called standalone in a per-scene loop, restrict flying_documents to at most 2 scene ordinals (Scene03, Scene06)
    can_use_docs = mentions_docs and (
        allow_flying_documents is True
        or (allow_flying_documents is None and scene_ordinal in (2, 5))
    )

    prev_first = prev_primary_modes[0] if prev_primary_modes else None
    prev_seq = tuple(prev_primary_modes or ())

    # Build a rich, rotated candidate mode list tailored to this scene's semantics
    prioritized: list[MotionVisualMode] = []
    if nums and scene_ordinal % 2 == 0:
        prioritized.append("kinetic_counter")
    if has_compare:
        prioritized.append("animated_scale")
    if has_crash:
        prioritized.append("crash_curve")
    if can_use_docs:
        prioritized.append("flying_documents")

    rot_start = (scene_ordinal * 3) % len(_MODE_ROTATION_ORDER)
    rotated_pool = list(_MODE_ROTATION_ORDER[rot_start:] + _MODE_ROTATION_ORDER[:rot_start])
    for m in rotated_pool:
        if m not in prioritized:
            prioritized.append(m)

    # Guarantee adjacent scenes never start with the exact same primary visual mode
    if prev_first and len(prioritized) >= 2 and prioritized[0] == prev_first:
        prioritized[0], prioritized[1] = prioritized[1], prioritized[0]

    # Put `kinetic_quote` cleanly at the tail on quote scenes
    if is_quote_scene and "kinetic_quote" in prioritized:
        prioritized.remove("kinetic_quote")

    beat_dur = round(est_sec / max(1, len(anchors)), 2)
    beats: list[dict[str, Any]] = []
    used_modes: list[str] = []

    for idx, trigger in enumerate(anchors):
        offset = round(idx * beat_dur, 2)
        if is_quote_scene and idx == len(anchors) - 1:
            mode: MotionVisualMode = "kinetic_quote"
        else:
            unused = [m for m in prioritized if m not in used_modes]
            if unused:
                mode = unused[0]
            else:
                # Avoid consecutive duplicate mode inside the same scene
                fallback_candidates = [m for m in rotated_pool if m != (used_modes[-1] if used_modes else None)]
                mode = fallback_candidates[idx % len(fallback_candidates)]

        # Break any accidental identical leading sequence vs previous scene
        if idx == 1 and len(prev_seq) >= 2 and tuple([used_modes[0], mode]) == prev_seq[:2]:
            alts = [m for m in prioritized if m not in used_modes and m != mode]
            if alts:
                mode = alts[0]

        payload, q = _build_payload_for_mode(
            mode,
            scene=scene,
            display_text=display_text,
            clauses=clauses,
            nums=nums,
            years=years,
            trigger=trigger,
            base_query=base_query,
            idx=idx,
        )
        used_modes.append(mode)
        beats.append(
            MotionBeat(
                beat_id=f"{scene.get('id') or 'Scene'}-b{idx + 1}",
                visual_mode=mode,
                trigger_word=trigger,
                visual_payload=payload,
                visual_search_query=q,
                offset_sec=offset,
                duration_sec=max(0.8, min(5.5, beat_dur)),
            ).model_dump()
        )
    return beats


def choreograph_episode_motion_beats(
    scenes: Sequence[dict[str, Any]],
    *,
    default_query: str = "Dutch Golden Age tulip still life painting",
    target_beat_sec: float = 2.5,
) -> list[dict[str, Any]]:
    """
    Choreograph `motion_beats` across an entire episode enforcing:
    - MAX 2 `flying_documents` appearances per episode (ONLY on contract/paper/record scenes)
    - Active rotation across all visual primitives with zero adjacent identical primary sequences.
    """
    flying_docs_used = 0
    prev_modes: list[str] = []
    out_scenes: list[dict[str, Any]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        existing = sc.get("motion_beats")
        if isinstance(existing, list) and existing:
            # Trim any excess `flying_documents` beyond episode cap of 2
            cleaned_existing: list[dict[str, Any]] = []
            for beat in existing:
                if isinstance(beat, dict) and beat.get("visual_mode") == "flying_documents":
                    if flying_docs_used >= MAX_FLYING_DOCUMENTS_PER_EPISODE or not _scene_mentions_documents(disp):
                        repl = dict(beat)
                        repl["visual_mode"] = "marker_highlight"
                        repl["visual_payload"] = {
                            "excerpt": _truncate_arabic_words(disp, max_chars=74, max_words=11),
                            "highlight_words": [str(beat.get("trigger_word") or "السوق")],
                        }
                        cleaned_existing.append(repl)
                        continue
                    flying_docs_used += 1
                cleaned_existing.append(beat)
            sc["motion_beats"] = cleaned_existing
            prev_modes = [str(b.get("visual_mode") or "") for b in cleaned_existing[:2] if isinstance(b, dict)]
            out_scenes.append(sc)
            continue

        allow_docs = flying_docs_used < MAX_FLYING_DOCUMENTS_PER_EPISODE and _scene_mentions_documents(disp)
        beats = synthesize_scene_motion_beats(
            sc,
            default_query=default_query,
            target_beat_sec=target_beat_sec,
            scene_index=idx,
            allow_flying_documents=allow_docs,
            prev_primary_modes=prev_modes,
        )
        flying_docs_used += sum(1 for b in beats if b.get("visual_mode") == "flying_documents")
        sc["motion_beats"] = beats
        prev_modes = [str(b.get("visual_mode") or "") for b in beats[:2]]
        out_scenes.append(sc)
    return out_scenes


def validate_motion_beats_density(
    scenes: Sequence[dict[str, Any]],
    *,
    max_avg_beat_sec: float = 3.2,
    max_flying_documents: int = MAX_FLYING_DOCUMENTS_PER_EPISODE,
) -> list[str]:
    """
    Validate every scene has a dense `motion_beats` array (new beat every ~2-3s),
    valid `visual_mode`, exact `trigger_word` inside `display_text`, non-empty validated
    `visual_payload`, concrete English `visual_search_query`, AND episode-wide cap of
    `flying_documents <= 2` with zero leaked English mood strings.
    """
    errors: list[str] = []
    flying_doc_count = 0
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        display_text = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        est_sec = float(sc.get("estimatedDurationSec") or max(2.5, len(display_text.split()) / 2.35))
        beats = sc.get("motion_beats")
        if not isinstance(beats, list) or len(beats) == 0:
            errors.append(f"{sid}: missing `motion_beats` array (zero static frames allowed).")
            continue

        avg_sec_per_beat = est_sec / max(1, len(beats))
        if est_sec >= 4.0 and avg_sec_per_beat > max_avg_beat_sec:
            errors.append(
                f"{sid}: motion_beats too sparse ({len(beats)} beats over {est_sec:.1f}s = "
                f"{avg_sec_per_beat:.2f}s/beat; must change every 2-3s, <= {max_avg_beat_sec:.1f}s)."
            )

        for bi, beat in enumerate(beats):
            if not isinstance(beat, dict):
                errors.append(f"{sid}.motion_beats[{bi}]: must be a dict.")
                continue
            mode = str(beat.get("visual_mode") or "").strip()
            if mode == "flying_documents":
                flying_doc_count += 1
            if mode not in _MODE_SET:
                errors.append(
                    f"{sid}.motion_beats[{bi}]: invalid visual_mode {mode!r}. "
                    f"Allowed: {', '.join(VALID_MOTION_VISUAL_MODES)}"
                )
            trig = str(beat.get("trigger_word") or "").strip()
            if not trig:
                errors.append(f"{sid}.motion_beats[{bi}]: missing trigger_word.")
            elif display_text and not trigger_word_in_display_text(trig, display_text):
                errors.append(
                    f"{sid}.motion_beats[{bi}]: trigger_word {trig!r} does not appear in scene display_text."
                )
            payload_errs = validate_visual_payload(mode, beat.get("visual_payload"))
            for pe in payload_errs:
                errors.append(f"{sid}.motion_beats[{bi}]: {pe}")
            q = str(beat.get("visual_search_query") or "").strip()
            if not q or not _EN_WORD_RE.search(q):
                errors.append(
                    f"{sid}.motion_beats[{bi}]: visual_search_query must be concrete English B-roll/archival query, got {q!r}."
                )

    if flying_doc_count > max_flying_documents:
        errors.append(
            f"Episode exceeds flying_documents cap ({flying_doc_count} > {max_flying_documents}); "
            "rotate across animated_scale, crash_curve, divergence_chart, split_contrast, and flow_arrows."
        )
    return errors
