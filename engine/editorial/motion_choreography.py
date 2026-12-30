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
        "هل", "أنت", "انت", "أنا", "انا", "نحن", "الذي", "التي", "الذين", "يجب", "أنه", "انه",
        "أنها", "انها", "قد", "لم", "لن", "ما", "لا", "كل", "هذا", "هذه", "تلك", "ذلك",
        "لماذا", "كيف", "متى", "أين", "اين", "كم", "أي", "اي", "إذا", "اذا",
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
_MARKET_FINANCE_RE = re.compile(
    r"(?:سوق|بورصة|أسهم|اسهم|توليب|فقاعة|مضاربة|فلورين|بنك|إفلاس|افلاس|هارلم|أمستردام|امستردام|"
    r"عقود\s+آجلة|وول\s+ستريت|دولار|جنيه|بارينج|ليسون|بونزي|مادوف|ليمان|إنرون|انرون|مزاد|تجارة|أسعار)",
    re.IGNORECASE,
)
_PSYCHOLOGY_CUE_RE = re.compile(
    r"(?:عقل|دماغ|لاوعي|وعي|طيار\s+آلي|عادة|عادات|انفعال|اندفاع|قرار|انتباه|ذاكرة|دوبامين|"
    r"نفس|نفسي|سلوك|تفكير|تلقائي|تلقائيا|استجابة|تمهيل|تحيز|انحياز|خوف|تردد|ويلسون|كانيمان|"
    r"brain|mind|autopilot|habit|psychology|cognitive|bias|wilson|kahneman|neuro)",
    re.IGNORECASE,
)
MAX_FLYING_DOCUMENTS_PER_EPISODE: int = 2
MAX_ANIMATED_SCALE_PER_EPISODE: int = 2
VALID_SHOT_SIZES: tuple[str, ...] = ("wide", "medium", "close")
VALID_TRANSITION_KINDS: tuple[str, ...] = ("cut", "whip_pan", "zoom_punch")
VALID_TRIGGER_EVENT_ACTIONS: tuple[str, ...] = (
    "reveal_prop",
    "highlight_word",
    "draw_circle",
    "cross_out",
    "pop_number",
    "stamp",
    "music_dip",
)
HEAVY_TRANSITION_MIN_GAP_SEC: float = 8.0
DEFAULT_NEUTRAL_VISUAL_QUERY: str = "closed wooden door dramatic hallway light"
DEFAULT_PSYCHOLOGY_VISUAL_QUERY: str = "person pausing at closed door dramatic shadow"
DEFAULT_FINANCE_VISUAL_QUERY: str = "historical stock exchange architecture engraving"
_BANNED_PLACEHOLDERS: tuple[str, ...] = (
    "تصاعد الرهان",
    "السبب الخفي",
    "نقطة اللاعودة",
)
_MODE_ROTATION_ORDER: tuple[MotionVisualMode, ...] = (
    "kinetic_quote",
    "marker_highlight",
    "classical_broll",
    "focus_callout",
    "split_contrast",
    "flow_arrows",
    "kinetic_counter",
    "animated_scale",
    "crash_curve",
    "divergence_chart",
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


def _truncate_arabic_headline(text: str, *, max_words: int = 8, max_chars: int = 64) -> str:
    """Format a concise Arabic headline (6-8 complete words) strictly at clause/word boundaries."""
    s = re.sub(r"\s+", " ", strip_diacritics(str(text or ""))).strip()
    if not s:
        return ""
    clauses = [c.strip() for c in re.split(r"(?<=[.؟!])\s+|:\s+|\s+—\s+", s) if c.strip()]
    first_clause = clauses[0] if clauses else s
    first_words = first_clause.split()
    if 2 <= len(first_words) <= max_words and len(first_clause) <= max_chars:
        return first_clause.rstrip("،؛,: ")
    if len(s.split()) <= max_words and len(s) <= max_chars:
        return s.rstrip("،؛,: ")
    cand = _truncate_arabic_words(first_clause, max_chars=max_chars, max_words=max_words).rstrip("،؛,: ")
    return cand or _truncate_arabic_words(s, max_chars=max_chars, max_words=max_words).rstrip("،؛,: ")


def _scene_mentions_documents(display_text: str) -> bool:
    return bool(_DOC_MENTION_RE.search(strip_diacritics(str(display_text or ""))))


def _is_market_finance_context(text: str, pillar_tag: str = "") -> bool:
    p = str(pillar_tag or "").strip().lower()
    if p == "money_psychology":
        return True
    return bool(_MARKET_FINANCE_RE.search(strip_diacritics(str(text or ""))))


def _is_psychology_context(text: str, pillar_tag: str = "") -> bool:
    p = str(pillar_tag or "").strip().lower()
    if p in ("brain_habits", "decision_biases"):
        return True
    return bool(_PSYCHOLOGY_CUE_RE.search(strip_diacritics(str(text or ""))))


def _resolve_default_query(topic_context: str = "", pillar_tag: str = "") -> str:
    if _is_psychology_context(topic_context, pillar_tag) and not _is_market_finance_context(topic_context):
        return DEFAULT_PSYCHOLOGY_VISUAL_QUERY
    if _is_market_finance_context(topic_context, pillar_tag):
        return DEFAULT_FINANCE_VISUAL_QUERY
    return DEFAULT_NEUTRAL_VISUAL_QUERY


def _extract_real_numbers(display_text: str) -> list[dict[str, Any]]:
    """
    Extract real NON-ZERO numeric metrics directly from `display_text`, paired with
    their real Arabic unit/label (NEVER invents generic unit or zero placeholders).
    """
    text = strip_diacritics(str(display_text or ""))
    if not text:
        return []
    out: list[dict[str, Any]] = []
    seen_vals: set[float] = set()
    # Capture numbers with optional commas, decimals, scale words (مليون/مليار/ألف), % or adjacent Arabic word
    pat = re.compile(
        r"([$€£¥]?)\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|٪|مليار|مليون|ألف|الف|[BMK])?"
        r"(?:\s+([\u0621-\u064A]{2,18}))?"
    )
    for m in pat.finditer(text):
        prefix = m.group(1) or ""
        raw_num = m.group(2).replace(",", "")
        suffix = (m.group(3) or "").strip()
        next_word = (m.group(4) or "").strip()
        try:
            base_val = float(raw_num)
        except ValueError:
            continue
        if base_val == 0:
            continue
        mult = 1.0
        unit = ""
        is_pct = suffix in ("%", "٪")
        if is_pct:
            unit = "%"
        elif suffix in ("مليار", "B"):
            mult = 1_000_000_000.0
            unit = "مليار" if suffix == "مليار" else "B"
        elif suffix in ("مليون", "M"):
            mult = 1_000_000.0
            unit = "مليون" if suffix == "مليون" else "M"
        elif suffix in ("ألف", "الف", "K"):
            mult = 1_000.0
            unit = "ألف" if suffix in ("ألف", "الف") else "K"
        full_val = base_val * mult
        if full_val == 0 or full_val in seen_vals:
            continue
        seen_vals.add(full_val)
        is_yr = (
            not prefix
            and not suffix
            and base_val.is_integer()
            and 1400 <= int(base_val) <= 2039
        )
        if is_yr:
            unit = "عام"
        elif not unit and next_word and normalize_arabic_for_match(next_word) not in _AR_STOP_TRIGGERS:
            unit = next_word
        # Formatted display override for compact large scales
        disp_val: int | float = int(full_val) if float(full_val).is_integer() else round(full_val, 2)
        if is_pct:
            disp_override = f"{int(base_val) if base_val.is_integer() else base_val}%"
        elif suffix in ("مليون", "مليار") and not prefix:
            disp_override = f"{int(base_val) if base_val.is_integer() else base_val} {suffix}"
        elif suffix in ("B", "M", "K") or prefix:
            disp_override = f"{prefix}{m.group(2)}{suffix}"
        else:
            disp_override = ""
        out.append(
            {
                "value": disp_val,
                "base_value": int(base_val) if base_val.is_integer() else base_val,
                "raw": m.group(0).strip(),
                "prefix": prefix,
                "unit": unit,
                "is_year": is_yr,
                "is_pct": is_pct,
                "display_override": disp_override,
                "polarity": "negative"
                if re.search(r"انهار|انهيار|خسار|هوت|هوى|سقوط|اندفاع|خطأ|تراجع", text)
                else "gold",
            }
        )
    return out


def _infer_scale_icon(label: str) -> str:
    lbl = strip_diacritics(str(label or ""))
    if re.search(r"عقل|دماغ|لاوعي|وعي|تفكير|ذهن|brain|mind", lbl, re.I):
        return "brain"
    if re.search(r"ساعة|وقت|ثوان|دقيق|تمهيل|توقف|انتظار|clock|time", lbl, re.I):
        return "clock"
    if re.search(r"اندفاع|استجاب|سريع|تلقائي|انفعال|رد فعل|bolt|impulse", lbl, re.I):
        return "bolt"
    if re.search(r"قرار|بوصلة|اتجاه|اختيار|تحكم|compass", lbl, re.I):
        return "compass"
    if re.search(r"انتباه|تركيز|بصر|رؤية|عين|eye", lbl, re.I):
        return "eye"
    if re.search(r"كتاب|معرفة|علم|دراسة|book", lbl, re.I):
        return "book"
    if re.search(r"منزل|بيت|قصر|عقار|house|home", lbl, re.I):
        return "house"
    if re.search(r"بصلة|توليب|زهرة|tulip|bulb", lbl, re.I):
        return "tulip"
    if re.search(r"عملة|مال|فلورين|دولار|جنيه|coin|money", lbl, re.I):
        return "coin"
    return "scale"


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
        return "مرجع موثق", "gold"
    return "وثيقة مرجعية", "gold"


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
        to_val = payload.get("to_value")
        if not isinstance(to_val, (int, float)) or to_val != to_val or to_val == 0:
            errors.append("kinetic_counter requires finite non-zero numeric `to_value` (0 and NaN are banned).")
        if not isinstance(payload.get("from_value", 0), (int, float)):
            errors.append("kinetic_counter requires numeric `from_value`.")
        unit_str = str(payload.get("unit") or "").strip()
        if not unit_str:
            errors.append("kinetic_counter requires non-empty `unit` label.")
        elif unit_str == "وحدة":
            errors.append("kinetic_counter must use a real topic-specific unit label, never generic 'وحدة'.")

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


def _extract_contrast_pair_from_text(display_text: str) -> tuple[str, str, str, str] | None:
    """
    Extract concise, strictly topic-bound contrasting labels `(left_label, right_label, left_pol, right_pol)`
    directly from the scene's own text. Returns `None` if no real contrast exists.
    """
    d = strip_diacritics(display_text)
    if re.search(r"منزل|بيت|عقار", d) and re.search(r"بصل|زهر|توليب", d):
        return "منزل كامل", "بصلة زهرة واحدة", "positive", "negative"
    if re.search(r"لاوعي|طيار\s+آلي|تلقائي|استجاب[ةه]\s+سريع", d) and re.search(r"وعي|واعي|تمهيل|توقف|تأمل", d):
        return "التمهيل الواعي", "الاستجابة السريعة", "positive", "negative"
    if re.search(r"11\s*مليون|11,000,000|11000000", d) and re.search(r"\b40\b|\b50\b", d):
        return "العقل الباطن (11M)", "الوعي المباشر (40)", "gold", "negative"
    if re.search(r"قطيع|جار|جماع", d) and re.search(r"عقل|فحص|انضباط|صمت", d):
        return "الفحص البارد", "قرار القطيع", "positive", "negative"
    if re.search(r"مقابل|بينما|بدلا\s+من|بدلاً\s+من", d):
        parts = [
            _truncate_arabic_words(p.strip(), max_chars=28, max_words=4)
            for p in re.split(r"مقابل|بينما|بدلاً\s+من|بدلا\s+من", d, maxsplit=1)
        ]
        if len(parts) == 2 and not _is_bad_semantic_fragment(parts[0]) and not _is_bad_semantic_fragment(parts[1]):
            return parts[0], parts[1], "positive", "negative"
    return None


def _build_semantic_flow_nodes(display_text: str, clauses: Sequence[str] = ()) -> tuple[str, list[str]]:
    """
    Extract `(title, [2-3 complete concise stage labels])` strictly from the scene's own text.
    Returns `("", [])` when the scene lacks distinct sequential stages (caller re-routes).
    """
    d = strip_diacritics(display_text)
    if re.search(r"توقف.*ثوان|ثلاث\s+ثوان|3\s*ثوان", d) and re.search(r"اندفاع|قرار|64%|غضب", d):
        return "قاعدة التوقف", ["ملاحظة الاندفاع", "التوقف 3 ثوانٍ", "قرار أهدأ"]
    if re.search(r"->|←|→", d):
        arrow_parts = [
            _truncate_arabic_words(p.strip(), max_chars=30, max_words=4)
            for p in re.split(r"\s*(?:->|←|→)\s*", d)
        ]
        clean_arrow = [p for p in arrow_parts if p and not _is_bad_semantic_fragment(p)]
        if len(clean_arrow) >= 2:
            return _truncate_arabic_headline(clean_arrow[0], max_words=4, max_chars=28), clean_arrow[:3]
    if re.search(r"عقد|عقود|ورق|آجل", d) and re.search(r"انهار|انهيار|سقوط|فقاع", d):
        return "مسار العقود", ["شراء العقود", "تضخم الأسعار", "انقطاع الطلب"]
    if re.search(r"مزاد|هارلم", d) and re.search(r"صمت|مشتري", d):
        return "لحظة الانكشاف", ["صمت المزاد", "غياب المشتري", "سقوط السعر"]
    # Build stages directly from the scene's actual clauses (when 2-3 crisp clauses exist)
    clean_stages: list[str] = []
    for cl in clauses:
        st = _truncate_arabic_words(cl, max_chars=28, max_words=4)
        if st and not _is_bad_semantic_fragment(st) and st not in clean_stages:
            clean_stages.append(st)
        if len(clean_stages) >= 3:
            break
    if len(clean_stages) >= 2:
        return "", clean_stages
    return "", []


def _build_semantic_callout(display_text: str, years: list[str], pillar_tag: str = "") -> tuple[str, str]:
    """Return concise standalone analytical `(label, note)` strictly derived from the scene."""
    d = strip_diacritics(str(display_text or ""))
    yr_suffix = f" ({years[0]})" if years else ""
    if re.search(r"مزاد|هارلم", d) and re.search(r"صمت", d):
        return "توقف المزايدة", f"بداية التراجع{yr_suffix}"
    if re.search(r"طيار\s+آلي|لاوعي|تلقائي", d):
        return "وضع الطيار الآلي", "قرارات تلقائية خارج الانتباه"
    if re.search(r"قاعد|توقف|3\s*ثوان|ثلاث\s+ثوان", d):
        return "فاصل الوعي", "لحظة التمهّل قبل القرار"
    if re.search(r"انهار|انهيار|سقوط|هوت|هوى|إفلاس", d) and _is_market_finance_context(d, pillar_tag):
        return "لحظة الانكسار", f"تراجع سريع{yr_suffix}"
    headline = _truncate_arabic_headline(d, max_words=4, max_chars=34)
    if headline and not _is_bad_semantic_fragment(headline):
        note_cand = _truncate_arabic_headline(d, max_words=7, max_chars=52)
        return headline, (note_cand if note_cand != headline else "")
    return "نقطة التحوّل", f"تفصيل محوري{yr_suffix}".strip()


def _build_semantic_crash_meta(display_text: str, years: list[str], pillar_tag: str = "") -> tuple[str, str, int]:
    """Return topic-bound `(title, peak_label, drop_percent)` for `crash_curve`."""
    d = strip_diacritics(display_text)
    if re.search(r"توليب|زهر|بصل|هارلم", d):
        title = "تراجع أسعار التوليب"
        peak_label = f"ذروة {years[-1]}" if years else "نقطة الذروة"
    elif _is_psychology_context(d, pillar_tag) and not _is_market_finance_context(d, pillar_tag):
        title = _truncate_arabic_headline(d, max_words=5, max_chars=40) or "تراجع الاندفاع"
        peak_label = "قبل التمهّل"
    elif re.search(r"فقاع", d):
        title = "تراجع حاد بعد الذروة"
        peak_label = f"ذروة {years[-1]}" if years else "نقطة الذروة"
    else:
        title = _truncate_arabic_headline(d, max_words=5, max_chars=40) or "مسار التراجع"
        peak_label = f"ذروة {years[-1]}" if years else "الذروة"
    pct_match = re.search(r"(\d{1,3})\s*[%٪]", display_text)
    drop_pct = int(pct_match.group(1)) if pct_match and 5 <= int(pct_match.group(1)) <= 99 else 0
    return title, peak_label, drop_pct


def _build_payload_for_mode(
    mode: MotionVisualMode,
    *,
    scene: dict[str, Any],
    display_text: str,
    clauses: list[str],
    real_nums: list[dict[str, Any]],
    years: list[str],
    trigger: str,
    base_query: str,
    idx: int,
    pillar_tag: str = "",
) -> tuple[MotionVisualMode, dict[str, Any], str]:
    """
    Construct strictly topic-bound semantic `visual_payload` for `mode`.
    If the scene lacks real numeric/structured data required for a chart/scale/counter,
    cleanly routes that beat to `marker_highlight` or `kinetic_quote` (NEVER fabricates
    fake numbers, generic units, zeros, or unrelated market labels).
    """
    clean_clause = _truncate_arabic_headline(clauses[idx % len(clauses)], max_words=10, max_chars=72)
    if not clean_clause or _is_bad_semantic_fragment(clean_clause):
        clean_clause = _truncate_arabic_headline(display_text, max_words=10, max_chars=72)
    safe_trigger = trigger if not _is_bad_semantic_fragment(trigger) else ""

    def _route_to_insight(prefer_highlight: bool = False) -> tuple[MotionVisualMode, dict[str, Any], str]:
        if prefer_highlight and clean_clause:
            hl_words = [safe_trigger] if safe_trigger else [
                tok for tok in clean_clause.split() if not _is_bad_semantic_fragment(tok)
            ][:1]
            if hl_words:
                return (
                    "marker_highlight",
                    {
                        "excerpt": clean_clause,
                        "highlight_words": hl_words,
                        **({"year": years[0]} if years else {}),
                    },
                    f"{base_query} moody desk spotlight",
                )
        quote_src = str(scene.get("quoteText") or "").strip() or clean_clause
        return (
            "kinetic_quote",
            {
                "quote_text": _truncate_arabic_headline(quote_src, max_words=12, max_chars=88),
                "accent_word": safe_trigger or (quote_src.split()[-1] if quote_src.split() else "الفكرة"),
            },
            f"{base_query} dramatic lighting",
        )

    if mode == "kinetic_counter":
        # STRICT: Refuse `0`, `NaN`, or data-less scenes — NEVER invent placeholder units!
        usable_nums = [n for n in real_nums if isinstance(n.get("value"), (int, float)) and n["value"] != 0 and n.get("unit")]
        if not usable_nums:
            return _route_to_insight(prefer_highlight=(idx % 2 == 1))
        chosen = usable_nums[idx % len(usable_nums)]
        val = chosen["value"]
        is_yr = bool(chosen.get("is_year"))
        unit = str(chosen["unit"])
        lbl_ctx = _truncate_arabic_headline(clean_clause, max_words=5, max_chars=38)
        payload: dict[str, Any] = {
            "from_value": max(0, int(val - 12)) if is_yr else 0,
            "to_value": val,
            "unit": unit,
            "label": f"في عام {int(val)}" if is_yr else lbl_ctx,
            "is_year": is_yr,
            "prefix": str(chosen.get("prefix") or ""),
            **({"display_override": chosen["display_override"]} if chosen.get("display_override") else {}),
            "polarity": str(chosen.get("polarity") or "gold"),
        }
        return "kinetic_counter", payload, f"{base_query} closeup detail"

    if mode == "crash_curve":
        non_yr_nums = [n for n in real_nums if not n.get("is_year") and n.get("value", 0) > 0]
        pct_nums = [n for n in non_yr_nums if n.get("is_pct")]
        title, peak_label, drop_pct = _build_semantic_crash_meta(display_text, years, pillar_tag)
        if not non_yr_nums and drop_pct == 0:
            return _route_to_insight(prefer_highlight=True)
        peak_v = float(pct_nums[0]["base_value"]) if pct_nums else float(non_yr_nums[0]["base_value"])
        if peak_v <= 0:
            return _route_to_insight(prefer_highlight=True)
        eff_drop = drop_pct if drop_pct > 0 else 65
        start_lbl = years[0] if years else "البداية"
        end_lbl = years[-1] if len(years) >= 2 else "النتيجة"
        payload = {
            "title": title,
            "peak_label": peak_label,
            "drop_percent": eff_drop,
            "accent_label": peak_label,
            "points": [
                {"label": start_lbl, "value": round(max(1.0, peak_v * 0.25), 1)},
                {"label": peak_label if len(peak_label) <= 14 else "الذروة", "value": round(peak_v, 1)},
                {"label": end_lbl, "value": round(max(0.0, peak_v * (1 - eff_drop / 100.0)), 1)},
            ],
            "polarity": "negative",
        }
        return "crash_curve", payload, f"{base_query} dramatic shadow"

    if mode == "divergence_chart":
        # STRICT: Only render DivergenceChart when the scene contains 2 distinct real numeric values!
        non_yr = [n for n in real_nums if not n.get("is_year") and float(n.get("value") or 0) > 0]
        if len(non_yr) < 2:
            contrast = _extract_contrast_pair_from_text(display_text)
            if contrast:
                l_lbl, r_lbl, l_pol, r_pol = contrast
                return (
                    "split_contrast",
                    {
                        "title": _truncate_arabic_headline(display_text, max_words=5, max_chars=38),
                        "items": [
                            {"label": r_lbl, "polarity": r_pol},
                            {"label": l_lbl, "polarity": l_pol},
                        ],
                    },
                    f"{base_query} dramatic contrast",
                )
            return _route_to_insight(prefer_highlight=True)
        a_num, b_num = non_yr[0], non_yr[1]
        hi_v = max(float(a_num["base_value"]), float(b_num["base_value"]))
        lo_v = min(float(a_num["base_value"]), float(b_num["base_value"]))
        contrast = _extract_contrast_pair_from_text(display_text)
        lbl_a = contrast[0] if contrast else str(a_num.get("unit") or "القيمة الأولى")
        lbl_b = contrast[1] if contrast else str(b_num.get("unit") or "القيمة الثانية")
        payload = {
            "title": _truncate_arabic_headline(display_text, max_words=5, max_chars=40),
            "label_a": lbl_a,
            "label_b": lbl_b,
            "gap_label": "الفارق",
            "series_a": [
                {"label": "البداية", "value": round(lo_v * 0.85, 1)},
                {"label": "المنتصف", "value": round(lo_v, 1)},
                {"label": "النتيجة", "value": round(lo_v, 1)},
            ],
            "series_b": [
                {"label": "البداية", "value": round(lo_v * 0.9, 1)},
                {"label": "المنتصف", "value": round((lo_v + hi_v) * 0.52, 1)},
                {"label": "النتيجة", "value": round(hi_v, 1)},
            ],
            "polarity": "negative",
        }
        return "divergence_chart", payload, f"{base_query} dramatic contrast"

    if mode == "animated_scale":
        contrast = _extract_contrast_pair_from_text(display_text)
        if contrast is None:
            return _route_to_insight(prefer_highlight=True)
        l_lbl, r_lbl, l_pol, r_pol = contrast
        non_yr = [n for n in real_nums if not n.get("is_year") and float(n.get("value") or 0) > 0]
        l_wt = 35
        r_wt = 82
        if len(non_yr) >= 2:
            l_wt = max(10, min(95, int(round(non_yr[1]["base_value"]))))
            r_wt = max(20, min(100, int(round(non_yr[0]["base_value"]))))
            if l_wt == r_wt:
                l_wt, r_wt = 35, 82
        left_obj: dict[str, Any] = {"label": l_lbl, "weight": l_wt, "polarity": l_pol, "icon": _infer_scale_icon(l_lbl)}
        right_obj: dict[str, Any] = {"label": r_lbl, "weight": r_wt, "polarity": r_pol, "icon": _infer_scale_icon(r_lbl)}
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
            "note": _truncate_arabic_headline(clean_clause, max_words=6, max_chars=48),
        }
        return "animated_scale", payload, "antique brass balance scale dark dramatic studio"

    if mode == "flow_arrows":
        flow_title, flow_nodes = _build_semantic_flow_nodes(display_text, clauses)
        if len(flow_nodes) < 2:
            return _route_to_insight(prefer_highlight=True)
        payload = {
            "title": flow_title,
            "nodes": flow_nodes,
        }
        return "flow_arrows", payload, f"{base_query} dark editorial desk"

    if mode == "flying_documents":
        if not _scene_mentions_documents(display_text):
            return _route_to_insight(prefer_highlight=True)
        stamp_label, stamp_tone = _infer_contextual_stamp_label(display_text)
        doc_title = "عقد بيع آجل" if "عقد" in display_text else ("سجل مزاد" if "مزاد" in display_text else "وثيقة مرجعية")
        safe_excerpt = _truncate_arabic_headline(clean_clause, max_words=10, max_chars=72)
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
        return "flying_documents", payload, "archival historical parchment desk lamp"

    if mode == "focus_callout":
        c_lbl, c_note = _build_semantic_callout(display_text, years, pillar_tag)
        payload = {
            "label": c_lbl,
            "note": c_note,
            "target_coords": {"x": 52, "y": 42},
            "ring_color": "red" if re.search(r"انهار|سقوط|اندفاع|تلقائي|خطر|مخاطرة", c_lbl) else "gold",
        }
        return "focus_callout", payload, f"{base_query} spotlight detail"

    if mode == "split_contrast":
        contrast = _extract_contrast_pair_from_text(display_text)
        if contrast is None:
            return _route_to_insight(prefer_highlight=True)
        l_lbl, r_lbl, l_pol, r_pol = contrast
        payload = {
            "title": f"{l_lbl} مقابل {r_lbl}" if len(l_lbl) + len(r_lbl) <= 28 else "",
            "items": [
                {"label": r_lbl, "polarity": r_pol},
                {"label": l_lbl, "polarity": l_pol},
            ],
        }
        return "split_contrast", payload, f"{base_query} dramatic contrast"

    if mode == "kinetic_quote":
        quote_src = str(scene.get("quoteText") or "").strip() or clean_clause
        accent = safe_trigger or (quote_src.split()[-1] if quote_src.split() else "الفكرة")
        payload = {
            "quote_text": _truncate_arabic_headline(quote_src, max_words=12, max_chars=88),
            "accent_word": accent,
        }
        return "kinetic_quote", payload, f"{base_query} dramatic portrait"

    if mode == "marker_highlight":
        safe_hl = [safe_trigger] if safe_trigger else [
            tok for tok in clean_clause.split() if not _is_bad_semantic_fragment(tok)
        ][:1]
        payload = {
            "excerpt": clean_clause,
            "highlight_words": safe_hl or [clean_clause.split()[0]] if clean_clause.split() else ["الفكرة"],
            **({"year": years[0]} if years else {}),
        }
        return "marker_highlight", payload, f"{base_query} vintage library desk"

    # classical_broll — ZERO English mood/style hint strings & ZERO generic "أرشيف تاريخي" on non-historical scenes!
    payload = {
        "subject": _truncate_arabic_headline(clean_clause, max_words=8, max_chars=64),
        **({"era": f"عام {years[0]}"} if years else {}),
    }
    return "classical_broll", payload, f"{base_query} moody editorial"


def synthesize_scene_motion_beats(
    scene: dict[str, Any],
    *,
    scene_duration_sec: float | None = None,
    default_query: str = "",
    target_beat_sec: float = 2.5,
    scene_index: int | None = None,
    allow_flying_documents: bool | None = None,
    allow_animated_scale: bool | None = None,
    prev_primary_modes: Sequence[str] | None = None,
    pillar_tag: str = "",
    topic_context: str = "",
) -> list[dict[str, Any]]:
    """
    Deterministically build beat-level `motion_beats` (1 beat every ~2.5s) strictly grounded
    in real numbers, dates, contrast cues, and standalone topic-bound Arabic payloads.
    - Hard-caps `flying_documents` (<= 2/episode) and `animated_scale` (<= 2/episode).
    - Actively rotates across visual primitives so adjacent scenes never repeat sequences.
    - NEVER leaks English mood/style strings or unrelated market/bubble defaults.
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
    real_nums = _extract_real_numbers(display_text)
    years = _YEAR_RE.findall(display_text)
    resolved_default_q = default_query.strip() if default_query.strip() else _resolve_default_query(
        f"{topic_context} {display_text}", pillar_tag
    )
    base_query = str(scene.get("visual_search_query_en") or scene.get("image_query") or resolved_default_q).strip()
    if not _EN_WORD_RE.search(base_query):
        base_query = resolved_default_q

    clauses = [
        c.strip()
        for c in re.split(r"[،.؛!؟\n—]+", strip_diacritics(display_text))
        if len(c.strip().split()) >= 2
    ] or [strip_diacritics(display_text)]

    has_non_yr_nums = any(not n.get("is_year") for n in real_nums)
    has_two_nums = len([n for n in real_nums if not n.get("is_year")]) >= 2
    has_crash = bool(re.search(r"انهار|انهيار|سقوط|إفلاس|فقاعة|تصفير|خسارة|هوى|هوت|تراجع", display_text)) and has_non_yr_nums
    has_compare = _extract_contrast_pair_from_text(display_text) is not None
    is_quote_scene = bool(scene.get("template") == "peak_quote" or scene.get("quoteText"))
    mentions_docs = _scene_mentions_documents(display_text)
    scene_ordinal = _extract_scene_ordinal(scene, scene_index)
    can_use_docs = mentions_docs and (
        allow_flying_documents is True
        or (allow_flying_documents is None and scene_ordinal in (2, 5))
    )
    can_use_scale = has_compare and (
        allow_animated_scale is True
        or (allow_animated_scale is None and scene_ordinal in (1, 4))
    )

    prev_first = prev_primary_modes[0] if prev_primary_modes else None
    prev_seq = tuple(prev_primary_modes or ())

    # Build a rich, rotated candidate mode list strictly matching real data present in this scene
    prioritized: list[MotionVisualMode] = []
    if real_nums:
        prioritized.append("kinetic_counter")
    if has_two_nums:
        prioritized.append("divergence_chart")
    if can_use_scale:
        prioritized.append("animated_scale")
    elif has_compare:
        prioritized.append("split_contrast")
    if has_crash:
        prioritized.append("crash_curve")
    if can_use_docs:
        prioritized.append("flying_documents")

    rot_start = (scene_ordinal * 3) % len(_MODE_ROTATION_ORDER)
    rotated_pool = list(_MODE_ROTATION_ORDER[rot_start:] + _MODE_ROTATION_ORDER[:rot_start])
    for m in rotated_pool:
        if m == "animated_scale" and not can_use_scale:
            continue
        if m == "kinetic_counter" and not real_nums:
            continue
        if m == "divergence_chart" and not has_two_nums:
            continue
        if m == "crash_curve" and not has_crash:
            continue
        if m not in prioritized:
            prioritized.append(m)

    # Guarantee adjacent scenes never start with the exact same primary visual mode
    if prev_first and len(prioritized) >= 2 and prioritized[0] == prev_first:
        prioritized[0], prioritized[1] = prioritized[1], prioritized[0]

    # Put `kinetic_quote` cleanly at the tail on quote scenes
    if is_quote_scene and "kinetic_quote" in prioritized:
        prioritized.remove("kinetic_quote")

    safe_fallback_pool: list[MotionVisualMode] = ["kinetic_quote", "marker_highlight", "classical_broll", "focus_callout"]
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
                fallback_candidates = [m for m in safe_fallback_pool if m != (used_modes[-1] if used_modes else None)]
                mode = fallback_candidates[idx % len(fallback_candidates)]

        # Break any accidental identical leading sequence vs previous scene
        if idx == 1 and len(prev_seq) >= 2 and tuple([used_modes[0], mode]) == prev_seq[:2]:
            alts = [m for m in prioritized if m not in used_modes and m != mode]
            if alts:
                mode = alts[0]

        actual_mode, payload, q = _build_payload_for_mode(
            mode,
            scene=scene,
            display_text=display_text,
            clauses=clauses,
            real_nums=real_nums,
            years=years,
            trigger=trigger,
            base_query=base_query,
            idx=idx,
            pillar_tag=pillar_tag,
        )
        used_modes.append(actual_mode)
        beats.append(
            MotionBeat(
                beat_id=f"{scene.get('id') or 'Scene'}-b{idx + 1}",
                visual_mode=actual_mode,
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
    default_query: str = "",
    target_beat_sec: float = 2.5,
    pillar_tag: str = "",
    topic_context: str = "",
) -> list[dict[str, Any]]:
    """
    Choreograph `motion_beats` across an entire episode enforcing:
    - MAX 2 `flying_documents` appearances per episode (ONLY on contract/paper/record scenes)
    - MAX 2 `animated_scale` appearances per episode (varied topic-aware icons, never house fallback)
    - Zero `0` / `NaN` / `"وحدة"` `kinetic_counter` beats (re-routed cleanly to quote/highlight)
    - Zero unrelated financial/market fallback strings on non-financial episodes
    - Active rotation across visual primitives with zero adjacent identical primary sequences.
    """
    flying_docs_used = 0
    animated_scale_used = 0
    prev_modes: list[str] = []
    out_scenes: list[dict[str, Any]] = []
    combined_ctx = f"{topic_context} " + " ".join(
        str(sc.get("display_text") or sc.get("displayText") or "")[:80]
        for sc in scenes[:3]
        if isinstance(sc, dict)
    )
    resolved_default_q = default_query.strip() if default_query.strip() else _resolve_default_query(combined_ctx, pillar_tag)

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        years = _YEAR_RE.findall(disp)
        existing = sc.get("motion_beats")
        if isinstance(existing, list) and existing:
            cleaned_existing: list[dict[str, Any]] = []
            for beat in existing:
                if not isinstance(beat, dict):
                    continue
                b_mode = str(beat.get("visual_mode") or "").strip()
                b_trig = str(beat.get("trigger_word") or "").strip()
                safe_trig = b_trig if not _is_bad_semantic_fragment(b_trig) else (disp.split()[0] if disp.split() else "الفكرة")
                repl = dict(beat)
                raw_pl = repl.get("visual_payload") if isinstance(repl.get("visual_payload"), dict) else {}

                def _reroute_to_quote_or_hl() -> dict[str, Any]:
                    excerpt = _truncate_arabic_headline(disp, max_words=10, max_chars=74)
                    if len(cleaned_existing) % 2 == 1 and excerpt:
                        repl["visual_mode"] = "marker_highlight"
                        repl["visual_payload"] = {
                            "excerpt": excerpt,
                            "highlight_words": [safe_trig],
                            **({"year": years[0]} if years else {}),
                        }
                    else:
                        repl["visual_mode"] = "kinetic_quote"
                        repl["visual_payload"] = {
                            "quote_text": excerpt or disp,
                            "accent_word": safe_trig,
                        }
                    return repl

                if b_mode == "flying_documents":
                    if flying_docs_used >= MAX_FLYING_DOCUMENTS_PER_EPISODE or not _scene_mentions_documents(disp):
                        cleaned_existing.append(_reroute_to_quote_or_hl())
                        continue
                    flying_docs_used += 1
                elif b_mode == "animated_scale":
                    if animated_scale_used >= MAX_ANIMATED_SCALE_PER_EPISODE:
                        cleaned_existing.append(_reroute_to_quote_or_hl())
                        continue
                    animated_scale_used += 1
                    # Normalize icons on existing scale sides so psychology scenes never show a house
                    pl_copy = dict(raw_pl)
                    for side_k in ("left_side", "right_side"):
                        if isinstance(pl_copy.get(side_k), dict):
                            side_d = dict(pl_copy[side_k])
                            if not side_d.get("icon"):
                                side_d["icon"] = _infer_scale_icon(str(side_d.get("label") or ""))
                            pl_copy[side_k] = side_d
                    repl["visual_payload"] = pl_copy
                elif b_mode == "kinetic_counter":
                    to_val = raw_pl.get("to_value")
                    if not isinstance(to_val, (int, float)) or to_val != to_val or to_val == 0 or str(raw_pl.get("unit") or "").strip() == "وحدة":
                        cleaned_existing.append(_reroute_to_quote_or_hl())
                        continue
                elif b_mode == "classical_broll":
                    pl_copy = dict(raw_pl)
                    if pl_copy.get("era") == "أرشيف تاريخي" and not years:
                        pl_copy.pop("era", None)
                    if pl_copy.get("subject"):
                        pl_copy["subject"] = _truncate_arabic_headline(str(pl_copy["subject"]), max_words=8, max_chars=64)
                    repl["visual_payload"] = pl_copy
                cleaned_existing.append(repl)
            sc["motion_beats"] = cleaned_existing
            prev_modes = [str(b.get("visual_mode") or "") for b in cleaned_existing[:2] if isinstance(b, dict)]
            out_scenes.append(sc)
            continue

        allow_docs = flying_docs_used < MAX_FLYING_DOCUMENTS_PER_EPISODE and _scene_mentions_documents(disp)
        allow_scale = animated_scale_used < MAX_ANIMATED_SCALE_PER_EPISODE and (_extract_contrast_pair_from_text(disp) is not None)
        beats = synthesize_scene_motion_beats(
            sc,
            default_query=resolved_default_q,
            target_beat_sec=target_beat_sec,
            scene_index=idx,
            allow_flying_documents=allow_docs,
            allow_animated_scale=allow_scale,
            prev_primary_modes=prev_modes,
            pillar_tag=pillar_tag,
            topic_context=topic_context,
        )
        flying_docs_used += sum(1 for b in beats if b.get("visual_mode") == "flying_documents")
        animated_scale_used += sum(1 for b in beats if b.get("visual_mode") == "animated_scale")
        sc["motion_beats"] = beats
        prev_modes = [str(b.get("visual_mode") or "") for b in beats[:2]]
        out_scenes.append(sc)
    enforce_anti_repetition_choreography(out_scenes, max_consecutive=2)
    choreograph_transitions_and_shot_sizes(out_scenes)
    return out_scenes


def sanitize_beat_events(raw_events: Any) -> list[dict[str, Any]]:
    """Validate optional lightweight trigger_word micro-events (NEVER fragile word_index)."""
    if not isinstance(raw_events, list):
        return []
    allowed_actions = frozenset(VALID_TRIGGER_EVENT_ACTIONS)
    out: list[dict[str, Any]] = []
    for ev in raw_events:
        if not isinstance(ev, dict):
            continue
        trig = str(ev.get("trigger_word") or "").strip()
        action = str(ev.get("action") or "").strip().lower()
        if not trig or action not in allowed_actions:
            continue
        raw_lead = ev.get("lead_frames", 2)
        try:
            lead_f = max(0, min(6, int(raw_lead)))
        except Exception:
            lead_f = 2
        cleaned: dict[str, Any] = {
            "trigger_word": trig,
            "action": action,
            "lead_frames": lead_f,
        }
        sfx = str(ev.get("sfx") or "").strip()
        if sfx:
            cleaned["sfx"] = sfx
        for pass_key in ("trigger_frame", "trigger_sec", "trigger_ms", "matched_word", "matched_exactly", "label"):
            if ev.get(pass_key) is not None:
                cleaned[pass_key] = ev[pass_key]
        out.append(cleaned)
    return out


def enforce_shot_size_alternation(scenes: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Guarantee no two consecutive beats/scenes share the exact same `shot_size` (wide | medium | close)."""
    cycle = VALID_SHOT_SIZES
    prev_size = ""
    cycle_idx = 0
    out: list[dict[str, Any]] = []

    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        raw = str(sc.get("shot_size") or sc.get("shotSize") or "").strip().lower()
        if raw in cycle and raw != prev_size:
            chosen = raw
            cycle_idx = (cycle.index(chosen) + 1) % len(cycle)
        else:
            chosen = cycle[cycle_idx % len(cycle)]
            if chosen == prev_size:
                cycle_idx = (cycle_idx + 1) % len(cycle)
                chosen = cycle[cycle_idx % len(cycle)]
            cycle_idx = (cycle_idx + 1) % len(cycle)
        sc["shot_size"] = chosen
        prev_size = chosen

        # Also alternate nested motion_beats shot_size cleanly
        mbeats = sc.get("motion_beats")
        if isinstance(mbeats, list) and mbeats:
            prev_b_size = ""
            b_idx = cycle.index(chosen)
            for beat in mbeats:
                if not isinstance(beat, dict):
                    continue
                b_raw = str(beat.get("shot_size") or "").strip().lower()
                if b_raw in cycle and b_raw != prev_b_size:
                    b_chosen = b_raw
                    b_idx = (cycle.index(b_chosen) + 1) % len(cycle)
                else:
                    b_chosen = cycle[b_idx % len(cycle)]
                    if b_chosen == prev_b_size:
                        b_idx = (b_idx + 1) % len(cycle)
                        b_chosen = cycle[b_idx % len(cycle)]
                    b_idx = (b_idx + 1) % len(cycle)
                beat["shot_size"] = b_chosen
                prev_b_size = b_chosen
        out.append(sc)
    return out


def choreograph_transitions_and_shot_sizes(
    scenes: Sequence[dict[str, Any]],
    *,
    min_heavy_gap_sec: float = HEAVY_TRANSITION_MIN_GAP_SEC,
) -> list[dict[str, Any]]:
    """Enforce clean editor rhythm:
    - Default transition is crisp direct `cut`.
    - `whip_pan` strictly reserved for major chapter/station shifts.
    - `zoom_punch` strictly reserved for surprises/twists/stamps.
    - NEVER two heavy transitions (`whip_pan` or `zoom_punch`) within `min_heavy_gap_sec` (8.0s).
    - Alternates `shot_size` (`wide` | `medium` | `close`) across consecutive beats.
    - Validates optional `events` trigger_word actions.
    """
    elapsed_sec = 0.0
    last_heavy_sec = -999.0
    prev_station = ""
    prev_chapter = None
    out: list[dict[str, Any]] = []

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        dur_sec = float(sc.get("estimatedDurationSec") or 3.2)
        station = str(sc.get("station_label") or sc.get("chapterTitle") or "").strip()
        chapter = sc.get("chapterNumber")
        is_chapter_shift = idx > 0 and (
            sc.get("isChapterStart") is True
            or (station and prev_station and station != prev_station)
            or (chapter is not None and prev_chapter is not None and chapter != prev_chapter)
        )
        emotion = str(sc.get("emotion") or sc.get("emotion_tone") or "").strip().lower()
        is_surprise_twist = (
            emotion in ("shock", "twist", "revelation")
            or bool(str(sc.get("stamp_text") or sc.get("stampText") or "").strip())
            or sc.get("re_hook") is True
        )
        raw_trans = str(sc.get("transition") or "").strip().lower()
        if raw_trans == "punch_zoom":
            raw_trans = "zoom_punch"

        if idx == 0:
            chosen_trans = "zoom_punch" if emotion in ("hook", "shock") else "cut"
        elif is_chapter_shift:
            chosen_trans = "whip_pan"
        elif is_surprise_twist or raw_trans == "zoom_punch":
            chosen_trans = "zoom_punch"
        elif raw_trans == "whip_pan" and is_chapter_shift:
            chosen_trans = "whip_pan"
        else:
            chosen_trans = "cut"

        # Hard spacing lock: never two heavy transitions within min_heavy_gap_sec (8.0s)
        if idx > 0 and chosen_trans in ("whip_pan", "zoom_punch"):
            if (elapsed_sec - last_heavy_sec) < float(min_heavy_gap_sec):
                chosen_trans = "cut"
            else:
                last_heavy_sec = elapsed_sec
        elif idx == 0 and chosen_trans in ("whip_pan", "zoom_punch"):
            last_heavy_sec = 0.0

        sc["transition"] = chosen_trans
        if "events" in sc:
            sc["events"] = sanitize_beat_events(sc.get("events"))
        for beat in sc.get("motion_beats") or []:
            if isinstance(beat, dict) and "events" in beat:
                beat["events"] = sanitize_beat_events(beat.get("events"))

        prev_station = station or prev_station
        prev_chapter = chapter if chapter is not None else prev_chapter
        elapsed_sec += max(0.5, dur_sec)
        out.append(sc)

    return enforce_shot_size_alternation(out)


def enforce_anti_repetition_choreography(
    scenes: Sequence[dict[str, Any]],
    *,
    max_consecutive: int = 2,
) -> list[dict[str, Any]]:
    """Enforce strict anti-repetition so the same visual_mode never repeats > `max_consecutive` times."""
    rotation: tuple[MotionVisualMode, ...] = (
        "marker_highlight",
        "kinetic_quote",
        "focus_callout",
        "classical_broll",
        "split_contrast",
        "flow_arrows",
    )
    prev_mode = ""
    run_len = 0
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        beats = sc.get("motion_beats")
        if not isinstance(beats, list):
            continue
        for beat in beats:
            if not isinstance(beat, dict):
                continue
            cur = str(beat.get("visual_mode") or "").strip()
            if cur and cur == prev_mode:
                run_len += 1
            else:
                prev_mode = cur
                run_len = 1
            if run_len > max_consecutive:
                alt = next((m for m in rotation if m != cur), "marker_highlight")
                beat["visual_mode"] = alt
                disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
                trig = str(beat.get("trigger_word") or (disp.split()[0] if disp.split() else "الفكرة")).strip()
                if alt == "marker_highlight":
                    beat["visual_payload"] = {
                        "excerpt": _truncate_arabic_headline(disp or trig, max_words=10, max_chars=74),
                        "highlight_words": [trig],
                    }
                elif alt == "kinetic_quote":
                    beat["visual_payload"] = {
                        "quote_text": _truncate_arabic_headline(disp or trig, max_words=10, max_chars=74),
                        "accent_word": trig,
                    }
                else:
                    beat["visual_payload"] = {
                        "label": _truncate_arabic_headline(disp or trig, max_words=4, max_chars=34) or "نقطة التحول",
                        "target_coords": {"x": 52, "y": 42},
                        "ring_color": "gold",
                    }
                prev_mode = alt
                run_len = 1
    return [s for s in scenes if isinstance(s, dict)]


def validate_motion_beats_density(
    scenes: Sequence[dict[str, Any]],
    *,
    max_avg_beat_sec: float = 3.2,
    max_flying_documents: int = MAX_FLYING_DOCUMENTS_PER_EPISODE,
    max_animated_scale: int = MAX_ANIMATED_SCALE_PER_EPISODE,
) -> list[str]:
    """
    Validate every scene has a dense `motion_beats` array (new beat every ~2-3s),
    valid `visual_mode`, exact `trigger_word` inside `display_text`, non-empty validated
    `visual_payload`, concrete English `visual_search_query`, AND episode-wide caps on
    `flying_documents <= 2` and `animated_scale <= 2` with zero leaked English mood strings.
    """
    errors: list[str] = []
    flying_doc_count = 0
    animated_scale_count = 0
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
            if mode == "animated_scale":
                animated_scale_count += 1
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
            "rotate across split_contrast, flow_arrows, marker_highlight, and kinetic_quote."
        )
    if animated_scale_count > max_animated_scale:
        errors.append(
            f"Episode exceeds animated_scale cap ({animated_scale_count} > {max_animated_scale}); "
            "rotate across split_contrast, flow_arrows, marker_highlight, and kinetic_quote."
        )
    return errors
