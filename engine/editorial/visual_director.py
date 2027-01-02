"""Crayotter-Inspired Two-Pass Visual Bible & Traceable 5D Scene Graph Director
(`engine/editorial/visual_director.py`).

Decouples scriptwriting from visual direction into TWO strict, auditable passes producing
an inspectable, replayable JSON artifact (`out/<slug>-director-trace.json`) for localized
per-beat repair without regenerating the entire episode.

Pass 1 — Script, Arabic Orthography & Semantic Title Lock:
  - Strictly separates `display_text` (proper Arabic spelling retaining all hamzas:
    `أن`, `إن`, `إلى`, `لأنهم`, `الآخرين`, `أوراقك`) from `tts_text` (cleaned for
    natural spoken narration without classical case endings / tanween).
  - Semantic Title Audit catching inverted meanings (e.g. `"فن الهزيمة قبل البدء"`
    when the thesis is a trap/warning `"فخ الهزيمة قبل البدء"` or `"كيف تحسم المعركة قبل أن تبدأ"`).

Pass 2 — Episode Visual Bible & 5-Dimension Narrative Scene Graph:
  - Locks ONE unified artistic world: exact palette hex anchors (`#0E1014` charcoal,
    `#D4AF37` tungsten gold rim light, `#C62828` crimson accent, `#EAE4D7` paper rim),
    consistent illustration texture, lighting mood, and motif family.
  - Plans every sentence beat with:
    * Episode Uniqueness Ledger (zero repeated subjects/metaphors)
    * 5D Production Tags (`T_scene ∪ T_act ∪ T_style ∪ T_story ∪ T_shot`):
      `scene_setting`, `core_action`, `visual_style`, `narrative_role`, `shot_evidence`
    * `visual_bridge`: editorial relation to previous shot
      (`contrast` | `cause_effect` | `scale_jump` | `escalation` | `resolution`)
    * Strict geometry-aware `visual_mode`:
      - `integrated_cutout` (single isolated physical objects ONLY — NEVER rooms/doors/crowds/humans)
      - `editorial_scene_full` (human actions, confrontations, doors, rooms, environments directly in `#0E1014`/`#D4AF37`)
      - `broll_video` (concrete real-world motion; must pass Module 3 reranker & Module 4 Vision Critic)
      - `archival_doc` (MAX 1 per Short, core thesis/quote only, NEVER closing beat, NEVER truncated)
    * Strict alternating `camera_framing`: `wide` / `medium` / `close`
    * Editorial Restraint Budget:
      - `hand_circle`: MAX 2 per Short, min 10.0s apart, climax/twist beats only
      - `stamp`: MAX 2 per Short, 1-2 grounded Arabic words only
      - Transitions: direct `cut` default; `whip_pan` major shift; `zoom_punch` genuine twist
  - Positive-only Flux prompts (strips negative noun lists strictly in Python).
  - ZERO canned fallback prop arrays!
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import json
from pathlib import Path
import re
from typing import Any, Callable, Sequence

from engine.core.gemini_models import (
    DEFAULT_JSON_MAX_OUTPUT_TOKENS,
    call_gemini_generate_content,
)

# Locked Athar Dark Paper-Collage palette anchors (non-negotiable invariant)
ATHAR_PALETTE_ANCHORS: dict[str, str] = {
    "shadow_base": "#0E1014",
    "surface": "#14171D",
    "gold_rim": "#D4AF37",
    "crimson_accent": "#C62828",
    "paper_accent": "#EAE4D7",
}

VALID_NARRATIVE_ROLES: tuple[str, ...] = (
    "hook",
    "setup",
    "escalation",
    "contrast",
    "twist",
    "resolution",
)
VALID_VISUAL_BRIDGES: tuple[str, ...] = (
    "opening",
    "contrast",
    "cause_effect",
    "scale_jump",
    "escalation",
    "resolution",
)
VALID_DIRECTOR_VISUAL_MODES: tuple[str, ...] = (
    "integrated_cutout",
    "editorial_scene_full",
    "broll_video",
    "archival_doc",
)
VALID_CAMERA_FRAMINGS: tuple[str, ...] = ("wide", "medium", "close")
VALID_TRANSITIONS: tuple[str, ...] = ("cut", "whip_pan", "zoom_punch")

VALID_MOTION_STAGE_TYPES: tuple[str, ...] = (
    "hero_kinetic",
    "gauge_barrier",
    "vector_prism",
    "split_wipe",
    "evidence_highlighter",
    "parallax_25d",
    "editorial_scene_full",
    "broll_video",
    "archival_doc",
)
VALID_CARRY_TRANSITIONS: tuple[str, ...] = (
    "whip_rtl",
    "dive_push",
    "paper_peel",
    "tear_apart",
    "match_expand",
    "cut_on_motion",
)
VALID_PACING_CLASSES: tuple[str, ...] = ("punch", "standard", "breathe")
PACING_DURATION_BOUNDS_SEC: dict[str, tuple[float, float]] = {
    "punch": (0.8, 1.5),
    "standard": (1.8, 3.2),
    "breathe": (3.5, 4.8),
}
VALID_VECTOR_ICON_SHAPES: tuple[str, ...] = (
    "circle",
    "shield",
    "barrier",
    "arrow",
    "clock",
    "brain",
    "chain",
    "target",
    "bars",
)
MAX_CONSECUTIVE_STATIC_SCENES = 2
PROGRAMMATIC_MOTION_STAGES: tuple[str, ...] = (
    "hero_kinetic",
    "gauge_barrier",
    "vector_prism",
    "split_wipe",
    "evidence_highlighter",
    "parallax_25d",
)

# Arabic accusative/genitive decade hygiene (`tts_text` ONLY, never `display_text`)
_NOM_TO_OBL_DECADE: dict[str, str] = {
    "عشرون": "عشرين",
    "ثلاثون": "ثلاثين",
    "أربعون": "أربعين",
    "اربعون": "اربعين",
    "خمسون": "خمسين",
    "ستون": "ستين",
    "سبعون": "سبعين",
    "ثمانون": "ثمانين",
    "تسعون": "تسعين",
}
_DECADE_OBL_TRIGGER_RE = re.compile(
    r"(^|[\s،,.؛:!؟«»\"'(])("
    r"من|إلى|الى|على|عن|في|سوى|إلا|الا|بعد|قبل|نحو|حوالي|قرابة|فوق|تحت|دون|بين|حتى|"
    r"مقابل|بنسبة|بمقدار|بقيمة|نسبة|أكثر\s+من|أقل\s+من|"
    r"تكتشف|يكتشف|تكشف|يكشف|تجد|يجد|ترى|يرى|تصل|يصل|تخسر|يخسر|تكسب|يكسب|تربح|يربح|"
    r"تدفع|يدفع|تعرف|يعرف|تملك|يملك|تستهلك|يستهلك|تحتاج|يحتاج|تحقق|يحقق|"
    r"تهدر|يهدر|تضيع|يضيع|تنفق|ينفق|تحفظ|يحفظ|تحمي|يحمي|تمنح|يمنح|تسرق|يسرق|تعطي|يعطي|"
    r"تتجاوز|يتجاوز|تتخطى|يتخطى|تفوق|يفوق|تتوقف|يتوقف|تبلغ|يبلغ|تقطع|يقطع|"
    r"تختصر|يختصر|تتذكر|يتذكر|تصنع|يصنع|تضاعف|يضاعف"
    r")(\s+)(عشرون|ثلاثون|أربعون|اربعون|خمسون|ستون|سبعون|ثمانون|تسعون)(?=$|[\s،,.؛:!؟«»\"')])"
)
_DECADE_WORD_MAP: dict[str, int] = {
    "عشرون": 20, "عشرين": 20, "ثلاثون": 30, "ثلاثين": 30,
    "اربعون": 40, "اربعين": 40, "خمسون": 50, "خمسين": 50,
    "ستون": 60, "ستين": 60, "سبعون": 70, "سبعين": 70,
    "ثمانون": 80, "ثمانين": 80, "تسعون": 90, "تسعين": 90,
}
_CONTRAST_CUE_RE = re.compile(
    r"(?:بينما|لكن|مقابل|بدلاً\s+من|بدلا\s+من|وليس|وليست|الوهم|الحقيقة|القلة|الأغلب|الفخ|المسار|عكس)"
)

MAX_HAND_CIRCLES_PER_SHORT = 2
MIN_HAND_CIRCLE_GAP_SEC = 10.0
MAX_STAMPS_PER_SHORT = 2
MAX_ARCHIVAL_DOCS_PER_SHORT = 1
STAMP_MAX_WORDS = 2
STAMP_MAX_CHARS = 14

# Geometry detector: if an `integrated_cutout` prompt describes any of these environments /
# complex scenes / human interactions, Python MUST route it to `editorial_scene_full`.
_COMPLEX_SCENE_GEOMETRY_RE = re.compile(
    r"\b(?:room|rooms|office|offices|hallway|corridor|corridors|doorway|doorways|door|doors|"
    r"landscape|landscapes|cityscape|street|streets|alley|building|buildings|bridge|"
    r"forest|ocean|mountain|roomful|crowd|crowds|audience|conference|meeting|boardroom|"
    r"confrontation|argument|conversation|negotiation|two\s+people|group\s+of|"
    r"man\s+and\s+woman|person\s+walking|person\s+sitting|person\s+standing|people\s+|"
    r"silhouette|interior|exterior|hall|cafe|restaurant|store|aisle|supermarket|classroom|"
    r"courtroom|warehouse|window\s+view|skyline|horizon|stage|audience|team|couple)\b",
    re.IGNORECASE,
)

# Negative phrase stripper (positive-only prompts for Flux)
_NEG_PAREN_RE = re.compile(
    r"\(\s*(?:strictly\s+)?(?:no|without|avoid(?:ing)?|never|exclude|excluding|zero)\b[^)]*\)",
    re.IGNORECASE,
)
_NEG_CLAUSE_RE = re.compile(
    r"(?:,\s*|;\s*|\s+)?\b(?:"
    r"strictly\s+no|avoid(?:ing)?|without|excluding|"
    r"zero\s+(?:text|letters|words|numbers|watermarks?|logos?|frames?|clutter|icons?|silhouettes?|shadows?)|"
    r"never\s+(?:draw|include|show|add|use)|"
    r"do\s+not\s+(?:draw|include|show|add|use)"
    r")\b[^,.;()]*",
    re.IGNORECASE,
)
_NEG_NO_ITEM_RE = re.compile(r"(?:,\s*|;\s*|\s+)(?<!saying\s)(?<!say\s)\bno\s+[^,.;()]+", re.IGNORECASE)
_NEG_LEADING_NO_RE = re.compile(r"^\s*no\s+[^,.;()]+(?:,\s*|;\s*|$)", re.IGNORECASE)
_GARBLED_SCREEN_OR_TEXT_RE = re.compile(
    r"\b(?:(?:smartphone|mobile|phone|tablet|laptop|computer|monitor|tv|digital|app)\s+(?:screen|display|interface|ui|notifications?|dashboard|menu)|"
    r"close[- ]?up\s+(?:of\s+)?(?:screen|phone\s+screen|ui|text|sign|signage|document|headline|newspaper)|"
    r"readable\s+(?:text|words|letters|headline|sign|writing|screen)|"
    r"neon\s+sign(?:age)?|street\s+sign(?:age)?|billboards?|shop\s+sign(?:age)?|"
    r"text\s+overlay|caption\s+text|subtitle(?:s)?|english\s+(?:words|text|screen))\b",
    re.IGNORECASE,
)


def sanitize_flux_no_screens_or_text(prompt: str) -> str:
    """Steer Flux prompts away from close-up phone screens, UI interfaces, signage, and readable text."""
    text = str(prompt or "")
    if not text:
        return ""
    text = _GARBLED_SCREEN_OR_TEXT_RE.sub("dramatic light shadow across clean blank matte prop", text)
    return re.sub(r"\s+", " ", text).strip()

# Arabic hamza preservation patterns (fixes commonly dropped hamzas in display_text)
_HAMZA_RESTORATION_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])ان(?=\s+[\u0621-\u064A])"), r"\1أن"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])ان(?=ك|كم|كما|كن|ه|ها|هم|هما|هن|نا|ي)(?=$|[\s،,.؛:!؟«»\"')])"), r"\1إن"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])الى(?=$|[\s،,.؛:!؟«»\"')])"), r"\1إلى"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])لان(?=ك|كم|كما|كن|ه|ها|هم|هما|هن|نا|ي)?(?=$|[\s،,.؛:!؟«»\"')])"), r"\1لأن"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])الاخرين(?=$|[\s،,.؛:!؟«»\"')])"), r"\1الآخرين"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])الاخر(?=$|[\s،,.؛:!؟«»\"')])"), r"\1الآخر"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اوراق(?=(?:ك|كم|ه|ها|هم|نا)?(?:$|[\s،,.؛:!؟«»\"')]))"), r"\1أوراق"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اذا(?=$|[\s،,.؛:!؟«»\"')])"), r"\1إذا"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اكثر(?=$|[\s،,.؛:!؟«»\"')])"), r"\1أكثر"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اول(?=$|[\s،,.؛:!؟«»\"')])"), r"\1أول"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اي(?=$|[\s،,.؛:!؟«»\"')])"), r"\1أي"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])امام(?=$|[\s،,.؛:!؟«»\"')])"), r"\1أمام"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])احد(?=$|[\s،,.؛:!؟«»\"')])"), r"\1أحد"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])انسان(?=$|[\s،,.؛:!؟«»\"')])"), r"\1إنسان"),
    (re.compile(r"(^|[\s،,.؛:!؟«»\"'(])اجعل(?=$|[\s،,.؛:!؟«»\"')])"), r"\1اجعل"),
)

# Inverted-title detector: catches praising framing (`فن X`) paired with negative nouns
# (`الهزيمة`, `الفشل`, `الاستسلام`, `الخسارة`, `الانكسار`) when the thesis warns against them!
_INVERTED_TITLE_RE = re.compile(
    r"^\s*فن\s+(الهزيمة|الفشل|الاستسلام|الخسارة|الانكسار|التراجع|الضعف|الوهم|الخداع)(.*)$"
)
_THESIS_WARNING_CUE_RE = re.compile(
    r"(?:فخ|احذر|لا\s+|قبل\s+أن|تخسر|تنهزم|تحسم|تكسب|تتجنب|خطأ|مكيدة|خسارة|تتحكم|يسيطر|انتصر)"
)
_TANWEEN_RE = re.compile(r"[\u064B\u064C\u064D]")
_FINAL_SHORT_VOWEL_RE = re.compile(
    r"([\u0621-\u064A])[\u064E\u064F\u0650\u0652]*(?=[\s،,.؛:!؟?…—–\"'«»)]|$)"
)
_DIACRITICS_ALL_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")


def sanitize_positive_prompt(prompt: str) -> str:
    """Strip ALL negative noun lists / clauses and garbled UI/screen/signage cues strictly in Python."""
    text = str(prompt or "")
    if not text:
        return ""
    text = _NEG_PAREN_RE.sub(" ", text)
    text = _NEG_CLAUSE_RE.sub(" ", text)
    text = _NEG_LEADING_NO_RE.sub(" ", text)
    text = _NEG_NO_ITEM_RE.sub(" ", text)
    text = sanitize_flux_no_screens_or_text(text)
    text = re.sub(r"\s*,\s*(?:,\s*)+", ", ", text)
    text = re.sub(r"\s+([,.;])", r"\1", text)
    text = re.sub(r"^[,\s;:\-]+|[,\s;:\-]+$", "", text)
    return re.sub(r"\s+", " ", text).strip()


def restore_arabic_hamzas(text: str) -> str:
    """Preserve and repair essential Arabic hamzas (`أن`, `إن`, `إلى`, `لأنهم`, `الآخرين`, `أوراقك`)."""
    out = str(text or "").strip()
    if not out:
        return ""
    # Fix specific pronoun-attached `لانهم` -> `لأنهم`, `انهم` -> `إنهم`, etc.
    out = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(])لان(هم|هما|هن|كم|كما|كن|نا|ها|ك|ه|ي)(?=$|[\s،,.؛:!؟«»\"')])",
        r"\1لأن\2",
        out,
    )
    out = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(])ان(هم|هما|هن|كم|كما|كن|نا|ها|ك|ه)(?=$|[\s،,.؛:!؟«»\"')])",
        r"\1إن\2",
        out,
    )
    for pat, repl in _HAMZA_RESTORATION_RULES:
        out = pat.sub(repl, out)
    # Fix doubled alif/hamza mistakes if any
    out = re.sub(r"أإ|إأ", "أ", out)
    return re.sub(r"\s+", " ", out).strip()


def fix_arabic_spoken_decade_cases(text: str) -> str:
    """Fix obvious accusative/genitive Arabic decade case errors in `tts_text` ONLY.

    Example:
      - `سوى أربعون` -> `سوى أربعين`
      - `تكتشف ستون` -> `تكتشف ستين`
      - `من أربعون/خمسون/ستون` -> `من أربعين/خمسين/ستين`
    Never alters `display_text`.
    """
    out = str(text or "")
    if not out:
        return ""
    out = _DECADE_OBL_TRIGGER_RE.sub(
        lambda m: f"{m.group(1)}{m.group(2)}{m.group(3)}{_NOM_TO_OBL_DECADE.get(m.group(4), m.group(4))}",
        out,
    )
    # Also fix attached preposition prefixes like `بأربعون`, `لستون`, `كخمسون`
    out = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(])([بلك])(عشرون|ثلاثون|أربعون|اربعون|خمسون|ستون|سبعون|ثمانون|تسعون)(?=$|[\s،,.؛:!؟«»\"')])",
        lambda m: f"{m.group(1)}{m.group(2)}{_NOM_TO_OBL_DECADE.get(m.group(3), m.group(3))}",
        out,
    )
    # Propagate oblique case across coordinated decades (e.g. `من أربعين وخمسون وستون` -> `من أربعين وخمسين وستين`)
    conj_re = re.compile(
        r"((?:^|[\s،,.؛:!؟«»\"'(]|[وف])(?:عشرين|ثلاثين|أربعين|اربعين|خمسين|ستين|سبعين|ثمانين|تسعين)\s+(?:[وف]|أو\s+|او\s+)?)"
        r"(عشرون|ثلاثون|أربعون|اربعون|خمسون|ستون|سبعون|ثمانون|تسعون)(?=$|[\s،,.؛:!؟«»\"')])"
    )
    for _ in range(4):
        updated = conj_re.sub(
            lambda m: f"{m.group(1)}{_NOM_TO_OBL_DECADE.get(m.group(2), m.group(2))}",
            out,
        )
        if updated == out:
            break
        out = updated
    return out


def build_clean_tts_text(display_text: str, raw_tts_text: str = "") -> str:
    """Produce natural spoken Arabic TTS text stripped of classical case endings & tanween.

    Applies accusative/genitive decade case hygiene strictly to `tts_text` while
    keeping `display_text` strictly separate so Arabic hamzas remain intact on screen.
    """
    src = str(raw_tts_text or display_text or "").strip()
    if not src:
        return ""
    # Strip tanween everywhere
    src = _TANWEEN_RE.sub("", src)
    # Preserve shadda, strip trailing classical case endings before spaces/punctuation
    tokens = src.split()
    cleaned_tokens: list[str] = []
    for tok in tokens:
        m = re.match(r"^(.*?)([،,.؛:!؟?…—–\"'«»()]*)$", tok)
        if not m:
            cleaned_tokens.append(tok)
            continue
        core, trail = m.group(1), m.group(2)
        if core and re.search(r"[\u0621-\u064A]", core):
            # Keep shadda if it's on the final letter, strip fatha/damma/kasra/sukun
            core = re.sub(r"[\u064E\u064F\u0650\u0652]*(\u0651)[\u064E\u064F\u0650\u0652]*$", r"\1", core)
            core = re.sub(r"[\u064E\u064F\u0650\u0652]+$", "", core)
            core = re.sub(r"([\u0621-\u064A])[\u064E\u064F\u0650](\u0647)$", r"\1\2", core)
        cleaned_tokens.append(f"{core}{trail}")
    cleaned = re.sub(r"\s+", " ", " ".join(cleaned_tokens)).strip()
    return fix_arabic_spoken_decade_cases(cleaned)


def semantic_title_audit(
    title: str,
    thesis: str = "",
    narration_corpus: str = "",
) -> dict[str, Any]:
    """Detect and repair inverted semantic meanings in Arabic documentary titles.

    Example: `"فن الهزيمة قبل البدء"` when thesis warns against defeat ->
    corrected to `"فخ الهزيمة قبل البدء"`.
    """
    clean_title = restore_arabic_hamzas(_DIACRITICS_ALL_RE.sub("", str(title or "")))
    ctx = f"{thesis} {narration_corpus}"
    match = _INVERTED_TITLE_RE.match(clean_title)
    if match:
        neg_noun = match.group(1)
        tail = (match.group(2) or "").strip()
        is_warning = bool(_THESIS_WARNING_CUE_RE.search(ctx)) or True
        if is_warning:
            corrected = f"فخ {neg_noun}{(' ' + tail) if tail else ''}".strip()
            return {
                "passed": False,
                "original_title": clean_title,
                "corrected_title": corrected,
                "issue": f"Inverted semantic framing: 'فن {neg_noun}' praises a negative outcome; reframed to 'فخ {neg_noun}'.",
            }
    return {
        "passed": True,
        "original_title": clean_title,
        "corrected_title": clean_title,
        "issue": "",
    }


def _strip_all_diacritics_for_match(text: str) -> str:
    s = _DIACRITICS_ALL_RE.sub("", str(text or ""))
    s = re.sub(r"[أإآ]", "ا", s).replace("ة", "ه").replace("ى", "ي")
    return re.sub(r"[^\w\u0600-\u06FF]+", " ", s).strip().lower()


def is_single_isolated_object_prompt(prompt: str, scene_setting: str = "", core_action: str = "") -> bool:
    """Return True strictly when geometry depicts ONE isolated physical object with crisp silhouette."""
    blob = f"{prompt} {scene_setting} {core_action}".strip()
    if not blob:
        return False
    if _COMPLEX_SCENE_GEOMETRY_RE.search(blob):
        return False
    return True


def enforce_geometry_visual_mode(
    requested_mode: str,
    *,
    prompt: str,
    scene_setting: str = "",
    core_action: str = "",
    is_closing_beat: bool = False,
    archival_docs_used: int = 0,
    is_short: bool = True,
) -> tuple[str, str]:
    """Deterministically enforce geometry & story rules on `visual_mode`.

    Returns `(resolved_mode, reason)`.
    """
    m = str(requested_mode or "").strip().lower()
    # Map legacy aliases cleanly
    if m == "cutout_prop":
        m = "integrated_cutout"
    elif m == "editorial_scene":
        m = "editorial_scene_full"
    if m not in VALID_DIRECTOR_VISUAL_MODES:
        m = "editorial_scene_full"

    if m == "archival_doc":
        if is_closing_beat:
            return "editorial_scene_full", "archival_doc_forbidden_on_closing_beat"
        if is_short and archival_docs_used >= MAX_ARCHIVAL_DOCS_PER_SHORT:
            return "editorial_scene_full", "archival_doc_cap_exceeded"
        return "archival_doc", "approved_archival_doc"

    if m == "integrated_cutout":
        # FIX 2: Permanently ban floating void cutouts on vertical Shorts — every image beat is full-bleed!
        if is_short:
            return "editorial_scene_full", "cutout_banned_in_shorts_full_bleed"
        if not is_single_isolated_object_prompt(prompt, scene_setting, core_action):
            return "editorial_scene_full", "geometry_too_complex_for_cutout"
        return "integrated_cutout", "approved_single_object_cutout"

    if m == "broll_video":
        return "broll_video", "pending_reranker_and_vision_critic"

    return "editorial_scene_full", "approved_editorial_scene_full"


@dataclass
class EpisodeVisualBible:
    """Locks ONE unified artistic world for an entire Short or documentary episode."""

    world_title: str
    world_setting: str
    illustration_texture: str
    lighting_mood: str
    motif_family: list[str]
    palette_anchors: dict[str, str] = field(default_factory=lambda: dict(ATHAR_PALETTE_ANCHORS))
    style_reference_prompt: str = ""
    scene0_reference_path: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def build_editorial_prompt(self, positive_subject: str) -> str:
        clean_subject = sanitize_positive_prompt(positive_subject)
        return (
            f"{clean_subject}, {self.illustration_texture}, {self.lighting_mood}, "
            f"deep charcoal shadows {self.palette_anchors['shadow_base']}, "
            f"warm tungsten gold rim light {self.palette_anchors['gold_rim']}, "
            f"subtle crimson accent {self.palette_anchors['crimson_accent']}, "
            f"unified editorial documentary composition, clean surfaces"
        )

    def build_cutout_prompt(self, positive_object: str) -> str:
        clean_obj = sanitize_positive_prompt(positive_object)
        return (
            f"Single isolated physical object: {clean_obj}, "
            f"centered cleanly on pure solid white studio surface #FFFFFF, "
            f"{self.illustration_texture}, rich muted gold {self.palette_anchors['gold_rim']} "
            f"and crimson {self.palette_anchors['crimson_accent']} accents, crisp outer silhouette, clean blank surface"
        )


@dataclass
class Scene5DTags:
    """Crayotter-inspired 5-Dimension Narrative Production Tags (T_scene ∪ T_act ∪ T_style ∪ T_story ∪ T_shot)."""

    scene_setting: str
    core_action: str
    visual_style: str
    narrative_role: str
    shot_evidence: str
    visual_bridge: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class DirectedBeat:
    beat_id: str
    beat_index: int
    display_text: str
    tts_text: str
    visual_mode: str
    camera_framing: str
    transition: str
    tags_5d: Scene5DTags
    positive_prompt: str
    broll_query: str = ""
    subject_key: str = ""
    collage_accent: str = "gold"
    highlight_words: list[str] = field(default_factory=list)
    stamp_text: str | None = None
    allow_hand_circle: bool = False
    estimated_duration_sec: float = 3.2
    start_frame: int = 0
    end_frame: int = 0
    focal_x: float = 0.5
    focal_y: float = 0.45
    dhash_hex: str = ""
    asset_path: str = ""
    source_provider: str = ""
    mode_resolution_reason: str = ""
    motion_spec: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["tags_5d"] = self.tags_5d.to_dict()
        return data


@dataclass
class DirectorTrace:
    """Inspectable, replayable JSON trace artifact (`out/<slug>-director-trace.json`)."""

    slug: str
    platform: str
    original_title: str
    locked_title: str
    thesis: str
    title_audit: dict[str, Any]
    visual_bible: EpisodeVisualBible
    beats: list[DirectedBeat]
    uniqueness_ledger: list[str]
    budget_usage: dict[str, Any]
    vision_critic_log: list[dict[str, Any]] = field(default_factory=list)
    global_cohesion_score: float | None = None
    model_used: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "slug": self.slug,
            "platform": self.platform,
            "original_title": self.original_title,
            "locked_title": self.locked_title,
            "thesis": self.thesis,
            "title_audit": self.title_audit,
            "visual_bible": self.visual_bible.to_dict(),
            "uniqueness_ledger": list(self.uniqueness_ledger),
            "budget_usage": dict(self.budget_usage),
            "global_cohesion_score": self.global_cohesion_score,
            "vision_critic_log": list(self.vision_critic_log),
            "model_used": self.model_used,
            "beats": [b.to_dict() for b in self.beats],
        }


def derive_layout_contract(
    focal_x: float = 0.5,
    focal_y: float = 0.45,
    stage_type: str = "editorial_scene_full",
) -> dict[str, str]:
    """ACT Layout Contract: derive non-overlapping `(subject_zone, text_zone)` from Sobel `(focal_x, focal_y)`."""
    fx = max(0.0, min(1.0, float(focal_x)))
    fy = max(0.0, min(1.0, float(focal_y)))

    if fy < 0.36:
        subject_zone = "top"
        text_zone = "bottom_safe"
    elif fx < 0.38:
        subject_zone = "left"
        text_zone = "top" if stage_type in ("vector_prism", "gauge_barrier") else "bottom_safe"
    elif fx > 0.62:
        subject_zone = "right"
        text_zone = "top" if stage_type in ("vector_prism", "gauge_barrier") else "bottom_safe"
    else:
        subject_zone = "center"
        text_zone = "center" if stage_type == "hero_kinetic" else "bottom_safe"

    return {
        "subject_zone": subject_zone,
        "text_zone": text_zone,
    }


def _extract_grounded_percentages(text: str) -> list[float]:
    """Return ordered grounded percentages (`0 < v <= 100`) explicitly present in Arabic/numeric text."""
    ascii_txt = (
        str(text or "")
        .translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
        .replace("٪", "%")
    )
    found: list[float] = []
    for m in re.finditer(r"(\d+(?:[.,]\d+)?)\s*(?:%|بالم[ئا]ة|في\s+الم[ئا]ة)", ascii_txt):
        val = float(m.group(1).replace(",", "."))
        if 0.0 < val <= 100.0 and val not in found:
            found.append(val)
    norm = _DIACRITICS_ALL_RE.sub("", ascii_txt)
    norm = re.sub(r"[أإآ]", "ا", norm).replace("ة", "ه")
    for m in re.finditer(
        r"(عشرون|عشرين|ثلاثون|ثلاثين|اربعون|اربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين)"
        r"(?:\s+(?:بالم[ئا]ه|بالمائه|بالميه|في\s+الم[ئا]ه|في\s+المائه))?",
        norm,
    ):
        val = float(_DECADE_WORD_MAP[m.group(1)])
        if val not in found:
            found.append(val)
    return found


def validate_and_normalize_motion_spec(
    raw_spec: dict[str, Any] | None,
    *,
    display_text: str,
    visual_mode: str,
    narrative_role: str = "setup",
    visual_bridge: str = "cause_effect",
    focal_x: float = 0.5,
    focal_y: float = 0.45,
    estimated_duration_sec: float = 3.0,
) -> dict[str, Any]:
    """Validate optional Pass 2 `motion_spec` strictly (zero hallucinated stats or invalid shapes)."""
    raw = raw_spec if isinstance(raw_spec, dict) else {}
    req_stage = str(raw.get("stage_type") or "").strip().lower()
    if req_stage not in VALID_MOTION_STAGE_TYPES:
        if visual_mode == "archival_doc":
            req_stage = "archival_doc"
        elif visual_mode == "broll_video":
            req_stage = "broll_video"
        elif visual_mode == "integrated_cutout":
            req_stage = "parallax_25d"
        else:
            req_stage = "editorial_scene_full"

    grounded_pcts = _extract_grounded_percentages(display_text)
    spec: dict[str, Any] = {}

    # Validate grounded numeric gauge_barrier
    if req_stage == "gauge_barrier":
        raw_init = raw.get("initial_pct")
        raw_final = raw.get("final_pct")
        init_ok = isinstance(raw_init, (int, float)) and 0 < float(raw_init) <= 100 and any(abs(float(raw_init) - g) < 0.01 for g in grounded_pcts)
        final_ok = isinstance(raw_final, (int, float)) and 0 < float(raw_final) <= 100 and any(abs(float(raw_final) - g) < 0.01 for g in grounded_pcts)
        if init_ok:
            init_val = float(raw_init)
            final_val = float(raw_final) if final_ok else (grounded_pcts[1] if len(grounded_pcts) > 1 else min(100.0, init_val))
            spec["initial_pct"] = round(init_val, 1)
            spec["final_pct"] = round(final_val, 1)
            barrier_lbl = restore_arabic_hamzas(str(raw.get("barrier_label_ar") or "").strip())
            if barrier_lbl:
                _dangling_tail = {
                    "في", "من", "على", "عن", "إلى", "الى", "مع", "دون", "بدون", "قبل",
                    "بعد", "بين", "عند", "أن", "ان", "لا", "لن", "لم", "أو", "او", "ثم", "لكن", "بل", "حتى",
                }
                b_toks = [t for t in barrier_lbl.split() if t]
                while b_toks and b_toks[-1] in _dangling_tail:
                    b_toks.pop()
                if b_toks:
                    spec["barrier_label_ar"] = " ".join(b_toks)[:28]
            break_word = str(raw.get("break_on_word") or "").strip()
            if break_word:
                spec["break_on_word"] = break_word
        elif grounded_pcts:
            init_val = grounded_pcts[0]
            final_val = grounded_pcts[1] if len(grounded_pcts) > 1 else init_val
            spec["initial_pct"] = round(init_val, 1)
            spec["final_pct"] = round(final_val, 1)
            barrier_lbl = restore_arabic_hamzas(str(raw.get("barrier_label_ar") or "").strip())
            if barrier_lbl:
                _dangling_tail = {
                    "في", "من", "على", "عن", "إلى", "الى", "مع", "دون", "بدون", "قبل",
                    "بعد", "بين", "عند", "أن", "ان", "لا", "لن", "لم", "أو", "او", "ثم", "لكن", "بل", "حتى",
                }
                b_toks = [t for t in barrier_lbl.split() if t]
                while b_toks and b_toks[-1] in _dangling_tail:
                    b_toks.pop()
                if b_toks:
                    spec["barrier_label_ar"] = " ".join(b_toks)[:28]
            break_word = str(raw.get("break_on_word") or "").strip()
            if break_word:
                spec["break_on_word"] = break_word
        else:
            # No grounded number in spoken narration -> safely downgrade!
            words_n = len(display_text.split())
            req_stage = "hero_kinetic" if 0 < words_n <= 7 else "parallax_25d"

    # Validate structured semantic vector_prism nodes & edges (max 3-4 nodes)
    if req_stage == "vector_prism":
        raw_nodes = raw.get("nodes") if isinstance(raw.get("nodes"), list) else []
        clean_nodes: list[dict[str, Any]] = []
        valid_ids: set[str] = set()
        for n_idx, rn in enumerate(raw_nodes[:4]):
            if not isinstance(rn, dict):
                continue
            nid = str(rn.get("id") or f"n{n_idx + 1}").strip()
            lbl = restore_arabic_hamzas(str(rn.get("label_ar") or "").strip())
            shape = str(rn.get("icon_shape") or "circle").strip().lower()
            if shape not in VALID_VECTOR_ICON_SHAPES:
                shape = "circle"
            nx = float(rn.get("x") if isinstance(rn.get("x"), (int, float)) else (0.24 + n_idx * 0.26))
            ny = float(rn.get("y") if isinstance(rn.get("y"), (int, float)) else 0.42)
            # Keep strictly inside ACT safe zone above bottom caption band (y <= 0.66)
            nx = round(max(0.14, min(0.86, nx)), 3)
            ny = round(max(0.20, min(0.64, ny)), 3)
            if lbl:
                clean_nodes.append({"id": nid, "label_ar": lbl[:28], "icon_shape": shape, "x": nx, "y": ny})
                valid_ids.add(nid)
        clean_edges: list[dict[str, Any]] = []
        for re_item in (raw.get("edges") if isinstance(raw.get("edges"), list) else []):
            if not isinstance(re_item, dict):
                continue
            src_id = str(re_item.get("from") or "").strip()
            dst_id = str(re_item.get("to") or "").strip()
            if src_id in valid_ids and dst_id in valid_ids and src_id != dst_id:
                curve_val = float(re_item.get("curve") if isinstance(re_item.get("curve"), (int, float)) else 0.2)
                clean_edges.append({"from": src_id, "to": dst_id, "curve": round(max(-1.0, min(1.0, curve_val)), 2)})
        if len(clean_nodes) >= 2:
            spec["nodes"] = clean_nodes
            spec["edges"] = clean_edges
            m_from = str(raw.get("morph_from") or "").strip().lower()
            m_to = str(raw.get("morph_to") or "").strip().lower()
            if m_from in VALID_VECTOR_ICON_SHAPES:
                spec["morph_from"] = m_from
            if m_to in VALID_VECTOR_ICON_SHAPES:
                spec["morph_to"] = m_to
        else:
            req_stage = "parallax_25d"

    if req_stage == "evidence_highlighter":
        raw_lines = raw.get("lines") if isinstance(raw.get("lines"), list) else []
        clean_lines = [restore_arabic_hamzas(str(ln or "").strip()) for ln in raw_lines[:2] if str(ln or "").strip()]
        if clean_lines:
            spec["lines"] = clean_lines
        src_lbl = restore_arabic_hamzas(str(raw.get("source_label") or "").strip())
        if src_lbl:
            spec["source_label"] = src_lbl[:36]

    if req_stage == "hero_kinetic" and len(display_text.split()) > 7:
        # Enforce crisp punch readability (<= 7 words) on hero_kinetic
        req_stage = "parallax_25d"

    # Carry transition
    carry = str(raw.get("carry_transition") or "").strip().lower()
    if carry not in VALID_CARRY_TRANSITIONS:
        if visual_bridge == "contrast":
            carry = "tear_apart"
        elif narrative_role == "twist":
            carry = "dive_push"
        elif visual_bridge == "scale_jump":
            carry = "whip_rtl"
        elif req_stage == "archival_doc":
            carry = "paper_peel"
        else:
            carry = "cut_on_motion"

    # Pacing class (motionmaxxing 4x contrast)
    pacing = str(raw.get("pacing_class") or "").strip().lower()
    if pacing not in VALID_PACING_CLASSES:
        if narrative_role in ("hook", "twist") or estimated_duration_sec <= 1.65:
            pacing = "punch"
        elif estimated_duration_sec >= 3.45 or narrative_role == "resolution":
            pacing = "breathe"
        else:
            pacing = "standard"

    raw_layout = raw.get("layout_contract") if isinstance(raw.get("layout_contract"), dict) else {}
    auto_layout = derive_layout_contract(focal_x, focal_y, stage_type=req_stage)
    subj_zone = str(raw_layout.get("subject_zone") or "").strip().lower()
    text_zone = str(raw_layout.get("text_zone") or "").strip().lower()
    layout_contract = {
        "subject_zone": subj_zone if subj_zone in ("center", "top", "left", "right") else auto_layout["subject_zone"],
        "text_zone": text_zone if text_zone in ("top", "center", "bottom_safe") else auto_layout["text_zone"],
    }

    return {
        "stage_type": req_stage,
        "layout_contract": layout_contract,
        "carry_transition": carry,
        "pacing_class": pacing,
        **spec,
    }


def enforce_anti_slideshow_cap(beats: list["DirectedBeat"]) -> int:
    """Enforce HARD cap: NO Short ever schedules > 2 consecutive static `editorial_scene_full` beats
    without a programmatic motion-graphics stage (`hero_kinetic`, `gauge_barrier`, `vector_prism`,
    `split_wipe`, `parallax_25d`) or `broll_video`.

    Returns count of beats upgraded to programmatic motion-graphics stages.
    """
    static_run = 0
    upgraded = 0
    for beat in beats:
        ms = beat.motion_spec if isinstance(beat.motion_spec, dict) else {}
        stage = str(ms.get("stage_type") or ("editorial_scene_full" if beat.visual_mode == "editorial_scene_full" else beat.visual_mode))
        if stage == "editorial_scene_full":
            static_run += 1
            if static_run > MAX_CONSECUTIVE_STATIC_SCENES:
                pcts = _extract_grounded_percentages(beat.display_text)
                words_n = len(beat.display_text.split())
                if pcts:
                    new_stage = "gauge_barrier"
                elif 0 < words_n <= 7:
                    new_stage = "hero_kinetic"
                elif _CONTRAST_CUE_RE.search(beat.display_text):
                    new_stage = "split_wipe"
                else:
                    new_stage = "parallax_25d"
                beat.motion_spec = validate_and_normalize_motion_spec(
                    {**ms, "stage_type": new_stage},
                    display_text=beat.display_text,
                    visual_mode=beat.visual_mode,
                    narrative_role=beat.tags_5d.narrative_role,
                    visual_bridge=beat.tags_5d.visual_bridge,
                    focal_x=beat.focal_x,
                    focal_y=beat.focal_y,
                    estimated_duration_sec=beat.estimated_duration_sec,
                )
                static_run = 0
                upgraded += 1
        else:
            static_run = 0
    return upgraded


def enforce_episode_asset_uniqueness(beats: list["DirectedBeat"], *, max_dhash_distance: int = 10) -> int:
    """Ban reusing the exact same visual asset path or perceptual `dhash_hex` (hamming <= 10) across ANY two beats in a Short."""
    seen_paths: set[str] = set()
    seen_dhashes: list[int] = []
    cleared = 0
    for beat in beats:
        raw_path = str(beat.asset_path or "").strip().lower().replace("\\", "/")
        norm_stem = re.sub(r"\.(?:mp4|webm|mov|png|jpg|jpeg|webp)$", "", raw_path) if raw_path else ""
        dh = str(beat.dhash_hex or "").strip().lower().replace("0x", "")
        dh_int: int | None = None
        if re.fullmatch(r"[0-9a-f]{16}", dh):
            dh_int = int(dh, 16)
        dh_dup = dh_int is not None and any(bin(dh_int ^ prev).count("1") <= max_dhash_distance for prev in seen_dhashes)
        is_dup = (bool(norm_stem) and norm_stem in seen_paths) or dh_dup
        if is_dup:
            beat.asset_path = ""
            beat.dhash_hex = ""
            beat.mode_resolution_reason = f"{beat.mode_resolution_reason}|episode_duplicate_asset_cleared".strip("|")
            cleared += 1
            continue
        if norm_stem:
            seen_paths.add(norm_stem)
        if dh_int is not None:
            seen_dhashes.append(dh_int)
    return cleared


def _normalize_subject_key(setting: str, action: str, prompt: str) -> str:
    raw = f"{setting} {action}".strip() or prompt
    words = [w for w in re.findall(r"[A-Za-z0-9]{3,}", raw.lower()) if w not in {"the", "and", "with", "dark", "warm", "gold", "editorial"}]
    if not words:
        return re.sub(r"\W+", "_", prompt.lower())[:40].strip("_")
    return "_".join(words[:4])


def _enforce_restraint_budgets_and_framing(
    beats: list[DirectedBeat],
    *,
    is_short: bool = True,
) -> dict[str, Any]:
    """Enforce camera framing alternation, uniqueness ledger, archival_doc cap,
    hand_circle <= 2 (min 10s apart, climax/twist only), stamp <= 2 (1-2 grounded words),
    and restrained transitions (`cut` default, `whip_pan` shift, `zoom_punch` twist).
    """
    framing_cycle = VALID_CAMERA_FRAMINGS
    prev_framing = ""
    archival_used = 0
    hand_circles_used = 0
    last_hand_circle_sec = -999.0
    stamps_used = 0
    elapsed_sec = 0.0
    ledger: list[str] = []
    seen_keys: set[str] = set()

    for idx, beat in enumerate(beats):
        is_closing = idx == len(beats) - 1

        # 1) Geometry & story check for visual_mode
        new_mode, reason = enforce_geometry_visual_mode(
            beat.visual_mode,
            prompt=beat.positive_prompt,
            scene_setting=beat.tags_5d.scene_setting,
            core_action=beat.tags_5d.core_action,
            is_closing_beat=is_closing,
            archival_docs_used=archival_used,
            is_short=is_short,
        )
        beat.visual_mode = new_mode
        beat.mode_resolution_reason = reason
        if new_mode == "archival_doc":
            archival_used += 1

        # 2) Positive-only prompt hygiene
        beat.positive_prompt = sanitize_positive_prompt(beat.positive_prompt)

        # 3) Episode Uniqueness Ledger (deduplicate keys transparently without canned props)
        key = _normalize_subject_key(beat.tags_5d.scene_setting, beat.tags_5d.core_action, beat.positive_prompt)
        if not key:
            key = f"beat_{idx + 1}"
        if key in seen_keys:
            # Tag beat with explicit duplicate flag for Pass 2 regeneration / Vision Critic
            key = f"{key}_dup{idx + 1}"
            beat.mode_resolution_reason = f"{beat.mode_resolution_reason}|duplicate_subject_detected"
        seen_keys.add(key)
        beat.subject_key = key
        ledger.append(key)

        # 4) Strict camera framing alternation: wide / medium / close
        req_framing = str(beat.camera_framing or "").strip().lower()
        if req_framing in framing_cycle and req_framing != prev_framing:
            chosen_framing = req_framing
        else:
            candidates = [f for f in framing_cycle if f != prev_framing]
            chosen_framing = candidates[idx % len(candidates)]
        beat.camera_framing = chosen_framing
        prev_framing = chosen_framing

        # 5) Editorial Restraint Budget: hand_circle (MAX 2/Short, min 10s apart, climax/twist only)
        role = beat.tags_5d.narrative_role.lower()
        is_climax_or_twist = role in ("twist", "resolution", "hook") or beat.tags_5d.visual_bridge == "contrast"
        can_circle = (
            beat.allow_hand_circle
            and beat.visual_mode == "integrated_cutout"
            and is_climax_or_twist
            and (not is_short or hand_circles_used < MAX_HAND_CIRCLES_PER_SHORT)
            and (elapsed_sec - last_hand_circle_sec >= MIN_HAND_CIRCLE_GAP_SEC)
        )
        beat.allow_hand_circle = bool(can_circle)
        if can_circle:
            hand_circles_used += 1
            last_hand_circle_sec = elapsed_sec

        # 6) Editorial Restraint Budget: stamp (0 on vertical Shorts; MAX 2/long-form, 1-2 grounded Arabic words only)
        clean_stamp: str | None = None
        if not is_short and beat.stamp_text:
            st = _DIACRITICS_ALL_RE.sub("", str(beat.stamp_text)).strip()
            st = re.sub(r"\s+", " ", st)
            words = st.split()
            if 1 <= len(words) <= STAMP_MAX_WORDS and len(st) <= STAMP_MAX_CHARS and stamps_used < MAX_STAMPS_PER_SHORT:
                clean_stamp = st
                stamps_used += 1
        beat.stamp_text = clean_stamp

        # 7) Restrained transitions: direct `cut` default; `whip_pan` major shift; `zoom_punch` genuine twist
        req_tr = str(beat.transition or "cut").strip().lower()
        if idx == 0:
            beat.transition = "zoom_punch" if role == "hook" and req_tr == "zoom_punch" else "cut"
        elif req_tr == "whip_pan" and beat.tags_5d.visual_bridge in ("scale_jump", "cause_effect", "contrast"):
            beat.transition = "whip_pan"
        elif req_tr == "zoom_punch" and role == "twist":
            beat.transition = "zoom_punch"
        else:
            beat.transition = "cut"

        elapsed_sec += max(0.5, float(beat.estimated_duration_sec or 3.2))

    return {
        "is_short": is_short,
        "archival_docs_used": archival_used,
        "archival_docs_cap": MAX_ARCHIVAL_DOCS_PER_SHORT if is_short else None,
        "hand_circles_used": hand_circles_used,
        "hand_circles_cap": MAX_HAND_CIRCLES_PER_SHORT if is_short else None,
        "hand_circle_min_gap_sec": MIN_HAND_CIRCLE_GAP_SEC,
        "stamps_used": stamps_used,
        "stamps_cap": MAX_STAMPS_PER_SHORT if is_short else None,
    }


def _build_pass1_prompt(topic: str, *, platform: str, target_duration_sec: int) -> str:
    is_short = platform != "youtube"
    beat_guide = "8-12 tight sentence beats (2.5-4.0s each, 70-95 Arabic words total)" if is_short else "16-22 documentary beats across 5 chapters (650-900 Arabic words total)"
    return (
        "You are the Lead Arabic Scriptwriter & Semantic Editor for Athar Studio.\n"
        f"PASS 1 ONLY — SCRIPT, ARABIC ORTHOGRAPHY & SEMANTIC TITLE LOCK for topic: {topic}\n"
        f"Format: {platform} (~{target_duration_sec}s), {beat_guide}.\n"
        "STRICT RULES:\n"
        "1. Output strictly valid JSON with keys: title, thesis, beats ([{beat_id, display_text, tts_text, estimated_duration_sec, narrative_role, highlight_words, stamp_text}]).\n"
        "2. display_text MUST preserve proper Arabic spelling with ALL hamzas intact (أن، إن، إلى، لأنهم، الآخرين، أوراقك).\n"
        "3. tts_text MUST use natural spoken contemporary Arabic with ZERO tanween (ً ٌ ٍ) and ZERO classical final-letter case endings.\n"
        "4. SEMANTIC TITLE LOCK: never invert meaning (e.g. never 'فن الهزيمة قبل البدء' when warning against defeat — use 'فخ الهزيمة قبل البدء' or 'كيف تحسم المعركة قبل أن تبدأ').\n"
        "5. stamp_text is optional (null on most beats; 1-2 grounded Arabic words max, at most 2 per Short).\n"
        "6. End Shorts with a provocative debate question ending in `؟`."
    )


def _build_pass2_prompt(pass1: dict[str, Any], *, platform: str) -> str:
    beats_compact = json.dumps(
        [
            {
                "beat_id": b.get("beat_id"),
                "display_text": b.get("display_text"),
                "narrative_role": b.get("narrative_role"),
            }
            for b in (pass1.get("beats") or [])
        ],
        ensure_ascii=False,
    )
    return (
        "You are the AI Film Director for Athar Studio (Dark Paper-Collage Identity).\n"
        f"PASS 2 ONLY — EPISODE VISUAL BIBLE & 5-DIMENSION SCENE GRAPH.\n"
        f"Locked Title: {pass1.get('locked_title') or pass1.get('title')}\n"
        f"Thesis: {pass1.get('thesis')}\n"
        f"Platform: {platform}\n"
        f"Beats:\n{beats_compact}\n\n"
        "LOCKED PALETTE HEX ANCHORS: #0E1014 charcoal shadows, #D4AF37 tungsten gold rim light, #C62828 crimson accent, #EAE4D7 paper sticker rim.\n"
        "RULES:\n"
        "1. First define `visual_bible`: {world_title, world_setting, illustration_texture, lighting_mood, motif_family: [str], style_reference_prompt}.\n"
        "2. Plan EVERY beat in `directed_beats` with 5D tags (scene_setting, core_action, visual_style, narrative_role, shot_evidence, visual_bridge).\n"
        "3. `visual_mode` MUST obey format & geometry strictly:\n"
        "   - On vertical Shorts (`tiktok` / `shorts`): NEVER emit `integrated_cutout`; use FULL-BLEED `editorial_scene_full`, `broll_video`, or programmatic `motion_spec`.\n"
        "   - On 16:9 `youtube`: `integrated_cutout` is allowed ONLY for a SINGLE isolated physical object.\n"
        "   - `editorial_scene_full`: physical human actions, lighting, shadows, clean props, environments directly inside #0E1014/#D4AF37 atmosphere.\n"
        "   - `broll_video`: 2-3 concrete real-world motion clips per Short that genuinely elevate the sentence.\n"
        "   - `archival_doc`: MAX 1 per Short, core thesis/quote ONLY, NEVER on closing beat.\n"
        "4. Alternate `camera_framing` (`wide` | `medium` | `close`) strictly across consecutive beats.\n"
        "5. ZERO repeated subjects/metaphors across the episode.\n"
        "6. `positive_prompt` MUST describe ONLY positive visible physical elements (lighting, shadows, body language, clean unmarked props) — NEVER close-up phone screens, app UIs, documents with readable words, signage, or negative lists.\n"
        "7. `allow_hand_circle`: true on at most 2 climax/twist beats spaced >=10s apart.\n"
        "8. `transition`: default `cut`; `whip_pan` only on major idea shift; `zoom_punch` only on genuine twist.\n"
        "9. Target balanced visual mix: ~40% programmatic motion graphics (`hero_kinetic`, `gauge_barrier`, `vector_prism`, `split_wipe`, `parallax_25d`), ~40% camera-driven Flux visuals, ~20% B-roll/Archival. NEVER schedule >2 consecutive `editorial_scene_full` beats.\n"
        "10. Emit optional `motion_spec` per beat: {stage_type, layout_contract: {subject_zone, text_zone}, carry_transition (whip_rtl|dive_push|paper_peel|tear_apart|match_expand|cut_on_motion), pacing_class (punch|standard|breathe), plus for vector_prism: nodes (max 3-4, icon_shape in circle|shield|barrier|arrow|clock|brain|chain|target|bars), edges, morph_from, morph_to; for gauge_barrier (ONLY when spoken text has numbers!): initial_pct, barrier_label_ar, final_pct, break_on_word}.\n"
        "Output STRICT JSON: {visual_bible: {...}, directed_beats: [{beat_id, visual_mode, camera_framing, transition, scene_setting, core_action, visual_style, narrative_role, shot_evidence, visual_bridge, positive_prompt, broll_query, collage_accent, allow_hand_circle, motion_spec}]}"
    )


LLMJsonCaller = Callable[[str, str], dict[str, Any]]


def run_two_pass_visual_director(
    topic: str,
    *,
    slug: str,
    platform: str = "tiktok",
    target_duration_sec: int = 35,
    api_key: str = "",
    llm_caller: LLMJsonCaller | None = None,
    pass1_override: dict[str, Any] | None = None,
    pass2_override: dict[str, Any] | None = None,
    trace_out_path: str | Path | None = None,
) -> DirectorTrace:
    """Execute Crayotter-inspired Two-Pass Visual Direction and emit a traceable JSON artifact.

    Uses `gemini-helium` with `thinking_level='medium'` (zero `top_k`) when calling live Gemini.
    Never invents canned fallback prop arrays if LLM data is missing — raises cleanly instead.
    """
    is_short = platform != "youtube"
    model_used = "override"

    def _call_llm(prompt_text: str, stage: str) -> dict[str, Any]:
        nonlocal model_used
        if llm_caller is not None:
            model_used = "injected_llm"
            return llm_caller(prompt_text, stage)
        if not api_key:
            raise ValueError(f"GEMINI_API_KEY required for Visual Director {stage} when no override is supplied.")
        model_used = "gemini-helium"
        return call_gemini_generate_content(
            api_key=api_key,
            parts=[{"text": prompt_text}],
            thinking_level="medium",
            timeout_sec=45.0,
            max_output_tokens=DEFAULT_JSON_MAX_OUTPUT_TOKENS,
            response_mime_type="application/json",
            log_prefix=f"[visual-director:{stage}]",
        )

    # --- PASS 1: Script, Arabic Orthography & Semantic Title Lock ---
    pass1 = dict(pass1_override) if pass1_override is not None else _call_llm(
        _build_pass1_prompt(topic, platform=platform, target_duration_sec=target_duration_sec),
        "pass1",
    )
    raw_beats_p1 = pass1.get("beats") if isinstance(pass1.get("beats"), list) else []
    if not raw_beats_p1:
        raise ValueError("Visual Director Pass 1 returned zero beats.")

    thesis = restore_arabic_hamzas(str(pass1.get("thesis") or topic).strip())
    raw_title = str(pass1.get("title") or topic).strip()
    corpus = " ".join(str(b.get("display_text") or "") for b in raw_beats_p1 if isinstance(b, dict))
    title_audit = semantic_title_audit(raw_title, thesis=thesis, narration_corpus=corpus)
    locked_title = str(title_audit["corrected_title"])
    pass1["locked_title"] = locked_title

    # --- PASS 2: Episode Visual Bible & 5-Dimension Narrative Scene Graph ---
    pass2 = dict(pass2_override) if pass2_override is not None else _call_llm(
        _build_pass2_prompt(pass1, platform=platform),
        "pass2",
    )
    raw_bible = pass2.get("visual_bible") if isinstance(pass2.get("visual_bible"), dict) else {}
    bible = EpisodeVisualBible(
        world_title=str(raw_bible.get("world_title") or locked_title).strip(),
        world_setting=str(raw_bible.get("world_setting") or "").strip(),
        illustration_texture=str(raw_bible.get("illustration_texture") or "tactile dark archival editorial realism").strip(),
        lighting_mood=str(raw_bible.get("lighting_mood") or "dramatic directional chiaroscuro tungsten light").strip(),
        motif_family=[str(m).strip() for m in (raw_bible.get("motif_family") or []) if str(m).strip()],
        palette_anchors=dict(ATHAR_PALETTE_ANCHORS),
        style_reference_prompt=sanitize_positive_prompt(str(raw_bible.get("style_reference_prompt") or "")),
    )

    raw_directed = pass2.get("directed_beats") if isinstance(pass2.get("directed_beats"), list) else []
    directed_by_id = {
        str(d.get("beat_id")): d
        for d in raw_directed
        if isinstance(d, dict) and d.get("beat_id")
    }

    beats: list[DirectedBeat] = []
    for idx, b1 in enumerate(raw_beats_p1):
        if not isinstance(b1, dict):
            continue
        bid = str(b1.get("beat_id") or f"Scene{idx + 1:02d}")
        b2 = directed_by_id.get(bid) or (raw_directed[idx] if idx < len(raw_directed) and isinstance(raw_directed[idx], dict) else {})

        display_text = restore_arabic_hamzas(str(b1.get("display_text") or "").strip())
        tts_text = build_clean_tts_text(display_text, str(b1.get("tts_text") or ""))
        if not display_text:
            raise ValueError(f"Beat {bid} is missing display_text.")

        role = str(b2.get("narrative_role") or b1.get("narrative_role") or ("hook" if idx == 0 else "setup")).strip().lower()
        if role not in VALID_NARRATIVE_ROLES:
            role = "hook" if idx == 0 else ("resolution" if idx == len(raw_beats_p1) - 1 else "setup")

        bridge = str(b2.get("visual_bridge") or ("opening" if idx == 0 else "cause_effect")).strip().lower()
        if bridge not in VALID_VISUAL_BRIDGES:
            bridge = "opening" if idx == 0 else "escalation"

        tags = Scene5DTags(
            scene_setting=sanitize_positive_prompt(str(b2.get("scene_setting") or "")),
            core_action=sanitize_positive_prompt(str(b2.get("core_action") or "")),
            visual_style=str(b2.get("visual_style") or bible.illustration_texture).strip(),
            narrative_role=role,
            shot_evidence=str(b2.get("shot_evidence") or "").strip(),
            visual_bridge=bridge,
        )

        pos_prompt = sanitize_positive_prompt(
            str(
                b2.get("positive_prompt")
                or b2.get("flux_prompt")
                or b2.get("image_prompt")
                or b2.get("literal_prop_prompt")
                or ", ".join(
                    part
                    for part in (
                        str(b2.get("literal_subject") or "").strip(),
                        tags.scene_setting,
                        tags.core_action,
                        tags.shot_evidence,
                    )
                    if part
                )
            ).strip()
        )
        raw_broll_q = sanitize_positive_prompt(str(b2.get("broll_query") or ""))
        if not raw_broll_q:
            q_tokens = [
                w
                for w in re.findall(r"[A-Za-z0-9\-]+", f"{tags.scene_setting} {tags.core_action} {pos_prompt}")
                if len(w) >= 3
            ]
            raw_broll_q = " ".join(q_tokens[:4]) if len(q_tokens) >= 2 else ""
        accent_raw = str(b2.get("collage_accent") or "").strip().lower()
        accent = accent_raw if accent_raw in ("gold", "crimson") else ("crimson" if role in ("hook", "twist") else "gold")
        est_dur = max(1.2, float(b1.get("estimated_duration_sec") or 3.2))
        resolved_motion_spec = validate_and_normalize_motion_spec(
            b2.get("motion_spec") if isinstance(b2.get("motion_spec"), dict) else None,
            display_text=display_text,
            visual_mode=str(b2.get("visual_mode") or "editorial_scene_full"),
            narrative_role=role,
            visual_bridge=bridge,
            focal_x=0.5,
            focal_y=0.45,
            estimated_duration_sec=est_dur,
        )

        beats.append(
            DirectedBeat(
                beat_id=bid,
                beat_index=idx,
                display_text=display_text,
                tts_text=tts_text,
                visual_mode=str(b2.get("visual_mode") or "editorial_scene_full"),
                camera_framing=str(b2.get("camera_framing") or VALID_CAMERA_FRAMINGS[idx % 3]),
                transition=str(b2.get("transition") or "cut"),
                tags_5d=tags,
                positive_prompt=pos_prompt,
                broll_query=raw_broll_q,
                collage_accent=accent,
                highlight_words=[str(w).strip() for w in (b1.get("highlight_words") or []) if str(w).strip()],
                stamp_text=str(b1["stamp_text"]).strip() if b1.get("stamp_text") else None,
                allow_hand_circle=bool(b2.get("allow_hand_circle", False)),
                estimated_duration_sec=est_dur,
                asset_path=str(b2.get("asset_path") or "").strip(),
                dhash_hex=str(b2.get("dhash_hex") or "").strip(),
                motion_spec=resolved_motion_spec,
            )
        )

    budget_usage = _enforce_restraint_budgets_and_framing(beats, is_short=is_short)
    # Anti-slideshow cap + strict episode-wide asset uniqueness
    anti_slideshow_upgraded = enforce_anti_slideshow_cap(beats) if is_short else 0
    duplicate_assets_cleared = enforce_episode_asset_uniqueness(beats) if is_short else 0
    budget_usage["anti_slideshow_upgraded"] = anti_slideshow_upgraded
    budget_usage["duplicate_assets_cleared"] = duplicate_assets_cleared
    ledger = [b.subject_key for b in beats]

    trace = DirectorTrace(
        slug=slug,
        platform=platform,
        original_title=raw_title,
        locked_title=locked_title,
        thesis=thesis,
        title_audit=title_audit,
        visual_bible=bible,
        beats=beats,
        uniqueness_ledger=ledger,
        budget_usage=budget_usage,
        model_used=model_used,
    )

    if trace_out_path is not None:
        write_director_trace(trace, trace_out_path)
    return trace


def write_director_trace(trace: DirectorTrace | dict[str, Any], out_path: str | Path) -> Path:
    """Persist traceable JSON artifact (`out/<slug>-director-trace.json`)."""
    dest = Path(out_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    payload = trace.to_dict() if isinstance(trace, DirectorTrace) else dict(trace)
    dest.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return dest


def trace_to_script_scenes(trace: DirectorTrace) -> list[dict[str, Any]]:
    """Convert a `DirectorTrace` into authoritative Remotion/pipeline scene dicts (single source of truth)."""
    scenes: list[dict[str, Any]] = []
    bible_hint = ", ".join(
        part
        for part in (
            sanitize_positive_prompt(trace.visual_bible.world_setting),
            sanitize_positive_prompt(trace.visual_bible.illustration_texture),
        )
        if part
    )
    for b in trace.beats:
        composed_prompt = sanitize_positive_prompt(b.positive_prompt)
        if not composed_prompt:
            composed_prompt = sanitize_positive_prompt(
                ", ".join(
                    part
                    for part in (
                        b.tags_5d.scene_setting,
                        b.tags_5d.core_action,
                        b.tags_5d.shot_evidence,
                        bible_hint,
                    )
                    if part
                )
            )
        broll_q = sanitize_positive_prompt(b.broll_query)
        if not broll_q and composed_prompt:
            q_toks = [w for w in re.findall(r"[A-Za-z0-9\-]+", composed_prompt) if len(w) >= 3]
            broll_q = " ".join(q_toks[:4]) if len(q_toks) >= 2 else ""
        scenes.append(
            {
                "id": b.beat_id,
                "display_text": b.display_text,
                "displayText": b.display_text,
                "narration": b.display_text,
                "spokenText": b.tts_text,
                "tts_text": b.tts_text,
                "narration_tashkeel": b.tts_text,
                "visual_mode": b.visual_mode,
                "collage_visual_mode": b.visual_mode,
                "camera_framing": b.camera_framing,
                "shot_size": b.camera_framing,
                "transition": b.transition,
                "collage_accent": b.collage_accent,
                "highlight_words": list(b.highlight_words),
                "highlightWords": list(b.highlight_words),
                "stamp_text": b.stamp_text,
                "allow_hand_circle": b.allow_hand_circle,
                "literal_prop_prompt": composed_prompt,
                "flux_prompt": composed_prompt,
                "broll_query": broll_q,
                "tags_5d": b.tags_5d.to_dict(),
                "subject_key": b.subject_key,
                "estimatedDurationSec": b.estimated_duration_sec,
                "focal_x": b.focal_x,
                "focal_y": b.focal_y,
                "focalPoint": {"x": round(b.focal_x * 100.0, 2), "y": round(b.focal_y * 100.0, 2)},
                **({"motion_spec": dict(b.motion_spec)} if b.motion_spec else {}),
                **({"dhash_hex": b.dhash_hex} if b.dhash_hex else {}),
                **({"source_provider": b.source_provider} if b.source_provider else {}),
                **({"media_url": b.asset_path, "mediaPath": b.asset_path, "imageUrl": b.asset_path} if b.asset_path and b.visual_mode == "editorial_scene_full" else {}),
                **({"cutout_url": b.asset_path} if b.asset_path and b.visual_mode == "integrated_cutout" else {}),
                **({"video_url": b.asset_path, "brollUrl": b.asset_path} if b.asset_path and b.visual_mode == "broll_video" else {}),
            }
        )
    return scenes


def repair_beat_in_trace(
    trace: DirectorTrace,
    beat_id: str,
    *,
    new_visual_mode: str | None = None,
    new_positive_prompt: str | None = None,
    new_asset_path: str | None = None,
    new_focal: tuple[float, float] | None = None,
    new_dhash_hex: str | None = None,
    reason: str = "",
) -> DirectedBeat | None:
    """Apply localized single-beat repair directly inside the traceable `DirectorTrace`."""
    for b in trace.beats:
        if b.beat_id != beat_id:
            continue
        if new_visual_mode is not None:
            b.visual_mode = new_visual_mode
        if new_positive_prompt is not None:
            b.positive_prompt = sanitize_positive_prompt(new_positive_prompt)
        if new_asset_path is not None:
            b.asset_path = new_asset_path
        if new_focal is not None:
            b.focal_x = max(0.25, min(0.75, float(new_focal[0])))
            b.focal_y = max(0.25, min(0.75, float(new_focal[1])))
        if new_dhash_hex is not None:
            b.dhash_hex = new_dhash_hex
        if reason:
            b.mode_resolution_reason = reason
        return b
    return None


__all__ = [
    "ATHAR_PALETTE_ANCHORS",
    "DirectedBeat",
    "DirectorTrace",
    "EpisodeVisualBible",
    "MAX_ARCHIVAL_DOCS_PER_SHORT",
    "MAX_CONSECUTIVE_STATIC_SCENES",
    "MAX_HAND_CIRCLES_PER_SHORT",
    "MAX_STAMPS_PER_SHORT",
    "MIN_HAND_CIRCLE_GAP_SEC",
    "PACING_DURATION_BOUNDS_SEC",
    "PROGRAMMATIC_MOTION_STAGES",
    "Scene5DTags",
    "VALID_CAMERA_FRAMINGS",
    "VALID_CARRY_TRANSITIONS",
    "VALID_DIRECTOR_VISUAL_MODES",
    "VALID_MOTION_STAGE_TYPES",
    "VALID_NARRATIVE_ROLES",
    "VALID_PACING_CLASSES",
    "VALID_TRANSITIONS",
    "VALID_VECTOR_ICON_SHAPES",
    "VALID_VISUAL_BRIDGES",
    "build_clean_tts_text",
    "derive_layout_contract",
    "enforce_anti_slideshow_cap",
    "enforce_episode_asset_uniqueness",
    "enforce_geometry_visual_mode",
    "fix_arabic_spoken_decade_cases",
    "is_single_isolated_object_prompt",
    "repair_beat_in_trace",
    "restore_arabic_hamzas",
    "run_two_pass_visual_director",
    "sanitize_positive_prompt",
    "semantic_title_audit",
    "trace_to_script_scenes",
    "validate_and_normalize_motion_spec",
    "write_director_trace",
]
