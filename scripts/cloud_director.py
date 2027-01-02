#!/usr/bin/env python3
"""
Athar Studio Cloud Director:
Uses Gemini (`GEMINI_API_KEY`) with dynamic `ListModels` auto-discovery and automatic
fallback across active Flash/Pro models to generate complete Arabic documentary scripts
for TikTok (9:16, 5-7 punchy scenes) or YouTube (16:9, 16-22 multi-chapter scenes),
strictly enforcing dual-track 1-to-1 word parity between clean `narration` (`displayText`)
and fully vocalized `narration_tashkeel` (`spokenText`) with complete Arabic diacritics
(التشكيل الكامل) and natural breathing punctuation (`،` `—` `…`), plus viral metadata.
"""

import argparse
import copy
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from factory_paths import build_episode_dna, build_timeline_map, derive_book_slug, write_episode_workspace

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))
from engine.core.blueprints import get_blueprint  # noqa: E402
from engine.core.gemini_models import (  # noqa: E402
    DEFAULT_JSON_MAX_OUTPUT_TOKENS,
    YOUTUBE_LONG_MAX_OUTPUT_TOKENS,
    call_gemini_generate_content,
    discover_gemini_models as _discover_unified_gemini_models,
    redact_api_key,
)
from engine.core.locks import (  # noqa: E402
    _condense_arabic_clause_cleanly,
    compute_locked_total_frames,
    enforce_card_copy_constraints,
    probe_audio_duration_sec,
    slice_arabic_sentences,
)
from engine.core.technique_router import apply_technique_routing_to_scene  # noqa: E402
from engine.critics import CriticCouncil  # noqa: E402
from engine.editorial import (  # noqa: E402
    PILLAR_TAGS,
    AntiClicheMemory,
    PipelineTelemetryTracker,
    SourceDossier,
    allocate_next_episode_number,
    apply_athar_metadata_and_repairs,
    apply_athar_tiktok_metadata_and_repairs,
    build_constitution_prompt_block,
    build_curiosity_gap_thumbnail_hook,
    build_source_dossier,
    build_thumbnail_concept_blueprint,
    choreograph_episode_motion_beats,
    choreograph_transitions_and_shot_sizes,
    classify_comparison_polarity,
    count_script_narration_words,
    deduplicate_list_title_from_items,
    enforce_shot_size_alternation,
    hunt_rare_facts,
    is_generic_self_help_topic,
    preprocess_script_dual_track,
    reframe_youtube_topic_to_documentary,
    repair_arabic_orthography,
    resolve_approval_mode,
    restore_spelled_years_to_digits,
    run_adversarial_viral_loop,
    run_pitch_court_and_gate,
    sanitize_beat_events,
    synthesize_scene_motion_beats,
    validate_athar_tiktok_script,
    validate_pillar_tag,
)
from engine.editorial.tts_preprocessor import convert_percentage_digits_for_tts  # noqa: E402
from engine.editorial.visual_director import (  # noqa: E402
    _extract_grounded_percentages,
    derive_layout_contract,
    fix_arabic_spoken_decade_cases,
    restore_arabic_hamzas,
    sanitize_positive_prompt,
    semantic_title_audit,
    validate_and_normalize_motion_spec,
    write_director_trace,
)
from engine.media.color_harmonizer import (  # noqa: E402
    DEFAULT_DHASH_MAX_HAMMING,
    compute_dhash,
    format_dhash_hex,
    is_dhash_duplicate,
)
from engine.audio.prosody_cuts import apply_prosody_cuts_to_timings  # noqa: E402
from engine.audio.word_aligner import (  # noqa: E402
    TTSInstructionLeakError,
    WordTiming as AlignedWordTiming,
    align_audio_to_manifest,
    normalize_align_token,
    resolve_trigger_word_events,
)
from engine.media.asset_guard import (  # noqa: E402
    EpisodeAssetRegistry,
    MAX_YOUTUBE_FLUX_IMAGES,
    TIER1_MAX_CLIP_PLAY_SEC,
    enforce_episode_wide_asset_uniqueness,
    enforce_hook_cutout_prompt,
    enforce_no_consecutive_asset_reuse,
    is_banned_antique_cliche_prompt,
    is_banned_cartoon_style_prompt,
    is_banned_vague_dark_prompt,
    is_cf_quota_exhausted,
    ensure_non_empty_scene_flux_prompt,
    enrich_flux_prompt_for_depth,
    generate_cloudflare_flux_with_ladder,
    resolve_scene_flux_prompt,
    sanitize_flux_anti_text_props,
    sanitize_flux_style_prompt,
    source_episode_visual_assets,
    strip_negative_phrases_for_flux,
    strip_or_replace_antique_cliche_prompt,
    synthesize_english_visual_query,
)
from engine.media.cutout_processor import (  # noqa: E402
    create_25d_blurred_backdrop,
    extract_paper_cutout,
)
from engine.media.scene_vision_critic import run_global_local_vision_critic  # noqa: E402

DEFAULT_CHANNEL_HANDLE = "@.athar953"
DEFAULT_ELEVENLABS_VOICE_ID = "pNInz6obpgDQGcFmaJgB"  # Adam — locked primary documentary voice
DEFAULT_GEMINI_VOICE = "Orus"
DEFAULT_GEMINI_VOICE_FALLBACK_ORDER = ("Orus", "Achird", "Fenrir", "Charon")
VALID_GEMINI_VOICES = {
    "Orus",
    "Achird",
    "Fenrir",
    "Charon",
    "Kore",
    "Aoede",
    "Puck",
    "Sulafat",
    "Gacrux",
    "Zubenelgenubi",
}
FLAT_FALLBACK_VOICES_BLOCKLIST = {
    "onwK4e9ZLuTAKqWW03F9",
}


def normalize_channel_handle(raw_handle: Any) -> str:
    cleaned = str(raw_handle or "").strip()
    if not cleaned:
        return DEFAULT_CHANNEL_HANDLE
    return cleaned if cleaned.startswith("@") else f"@{cleaned}"


DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
SSML_RE = re.compile(r"<[^>]+>")
TRAILING_SHORT_VOWEL_BEFORE_PUNCT_RE = re.compile(r"([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+([،,.:؛!؟]+)$")
TRAILING_SHORT_VOWEL_AT_END_RE = re.compile(r"([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+$")

ARABIC_INDIC_TRANS = str.maketrans("٠١٢٣٤٥٦٧٨٩٪", "0123456789%")

_ONES_AR = ["صفر", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"]
_TEENS_AR = [
    "عشرة",
    "أحد عشر",
    "اثنا عشر",
    "ثلاثة عشر",
    "أربعة عشر",
    "خمسة عشر",
    "ستة عشر",
    "سبعة عشر",
    "ثمانية عشر",
    "تسعة عشر",
]
_TENS_AR = ["", "عشرة", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"]
_HUNDREDS_AR = [
    "",
    "مئة",
    "مئتان",
    "ثلاثمئة",
    "أربعمئة",
    "خمسمئة",
    "ستمئة",
    "سبعمئة",
    "ثمانمئة",
    "تسعمئة",
]


def _under_1000_to_ar(n: int) -> str:
    if n < 0 or n >= 1000:
        return str(n)
    if n < 10:
        return _ONES_AR[n]
    if n < 20:
        return _TEENS_AR[n - 10]
    parts: List[str] = []
    h = n // 100
    rem = n % 100
    if h:
        parts.append(_HUNDREDS_AR[h])
    if rem:
        if rem < 10:
            parts.append(_ONES_AR[rem])
        elif rem < 20:
            parts.append(_TEENS_AR[rem - 10])
        else:
            ones = rem % 10
            tens = rem // 10
            if ones:
                parts.append(f"{_ONES_AR[ones]} و{_TENS_AR[tens]}")
            else:
                parts.append(_TENS_AR[tens])
    return " و".join(parts)


def arabic_int_to_words(n: int) -> str:
    if n < 0:
        return f"ناقص {arabic_int_to_words(abs(n))}"
    if n < 1000:
        return _under_1000_to_ar(n)
    if n < 1_000_000:
        thousands = n // 1000
        rem = n % 1000
        if thousands == 1:
            t_str = "ألف"
        elif thousands == 2:
            t_str = "ألفان"
        elif 3 <= thousands <= 10:
            t_str = f"{_ONES_AR[thousands]} آلاف"
        else:
            t_str = f"{_under_1000_to_ar(thousands)} ألف"
        return f"{t_str} و{_under_1000_to_ar(rem)}" if rem else t_str
    return str(n)


def normalize_digits_for_tts(text: str) -> str:
    """
    Safety fallback converting stray numeric digits (e.g. '48', '75%', '1513') inside
    Arabic narration text into clean spoken Arabic words while preserving punctuation.
    """
    s = (text or "").translate(ARABIC_INDIC_TRANS)

    def _replace_percent(m: re.Match) -> str:
        num = int(m.group(1))
        return f"{arabic_int_to_words(num)} بالمئة"

    s = re.sub(r"(?<!\S)(\d{1,4})%", _replace_percent, s)

    def _replace_int(m: re.Match) -> str:
        num = int(m.group(1))
        if num > 9999:
            return m.group(1)
        return arabic_int_to_words(num)

    s = re.sub(r"\b(\d{1,4})\b", _replace_int, s)
    return re.sub(r"\s+", " ", s).strip()


# Module 0 Architectural Invariant: ZERO hardcoded fallback prop/metaphor arrays.
CLASSICAL_STATUE_RE = re.compile(
    r"\b(?:greek\s+statue|marble\s+bust|roman\s+sculpture|classical\s+(?:marble\s+)?(?:bust|statue|sculpture)|marble\s+statue|stone\s+bust|philosopher\s+bust|ancient\s+bust)\b",
    re.IGNORECASE,
)
ANCIENT_HISTORY_TOPIC_RE = re.compile(
    r"(?:\b(?:greece|greek|roman|rome|plato|aristotle|socrates|stoic|stoicism|marcus\s+aurelius|seneca|epictetus|ancient\s+history|philosophy|philosopher)\b|"
    r"(?:فلسف|رواق|يونان|رومان|أفلاطون|أرسطو|سقراط|سينيكا|أوريليوس|تاريخ\s+قديم))",
    re.IGNORECASE,
)


def is_classical_statue_mismatch(prompt: str, spoken_text: str = "", topic_context: str = "") -> bool:
    """Reject Greek/Roman classical statues unless narration/topic discusses ancient history or philosophy."""
    if not CLASSICAL_STATUE_RE.search(str(prompt or "")):
        return False
    return not bool(ANCIENT_HISTORY_TOPIC_RE.search(f"{spoken_text} {topic_context}".strip()))


def derive_literal_scene0_prop(spoken_text: str) -> str:
    """Module 0 invariant: no canned prop substitution — Visual Director emits literal Scene 0 prompts."""
    _ = spoken_text
    return ""

VAGUE_BODY_QUERY_RE = re.compile(
    r"\b(shirt|suit|jacket|pants|trousers|shoes|tie|standing|walking|wearing|clothes)\b",
    re.IGNORECASE,
)
PORTRAIT_FRAMING_RE = re.compile(
    r"\b(portrait|face|closeup|close-up|eye|iris|headshot|bust|statue|sculpture|silhouette|desk|hands|crowd)\b",
    re.IGNORECASE,
)

SCENE1_HUMAN_OR_SUBJECT_RE = re.compile(
    r"\b(portrait|face|person|people|man|woman|human|silhouette|statue|bust|sculpture|"
    r"eye|iris|hands|handshake|meeting|office|worker|businessman|executive|philosopher|"
    r"thinker|speaker|leader|crowd)\b",
    re.IGNORECASE,
)

GENERIC_WALL_BUILDING_NOISE_RE = re.compile(
    r"\b(wall|walls|brick|bricks|fence|fences|concrete|asphalt|pavement|sidewalk|"
    r"sign|signage|billboard|parking|roof|rooftop|barn|shed|warehouse|empty|building|facade)\b",
    re.IGNORECASE,
)

CHEERFUL_OR_SURREAL_QUERY_RE = re.compile(
    r"\b(smile|smiling|laugh|laughing|happy|cheerful|party|celebration|beach|vacation|"
    r"cartoon|anime|pirate|treasure\s+chest|chibi|2d\s+comic(?:\s+characters?)?|comic\s+characters?|"
    r"alien|spaceship|fantasy|surreal|unicorn|rainbow|joyful|grinning)\b",
    re.IGNORECASE,
)


def sanitize_visual_query(
    raw_query: Optional[str],
    scene_idx: int,
    used_queries: Set[str],
    fallback_motif: str = "bust",
    author_en: str = "",
    book_title_en: str = "",
    is_hook_scene: bool = False,
    spoken_text: str = "",
    topic_context: str = "",
) -> str:
    """
    Ensures every scene carries a unique, concrete 2-5 word visual_search_query_en
    describing an actual photo/portrait/artwork/scene, free of generic abstract terms.
    For Scene 1 (`hook`), strictly requires the literal subject or concrete focal visual
    and bans generic Greek/Roman statues unless the topic discusses ancient history/philosophy.
    """
    cleaned = re.sub(
        r"\b(?:silent\s+danger|mental\s+trap|unspoken\s+decision|dark\s+psychology|cognitive\s+bias|inner\s+turmoil|hidden\s+truth|emotional\s+barrier)\b",
        " ",
        str(raw_query or ""),
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"[^A-Za-z0-9\s\-']", " ", cleaned).strip()
    words = [
        w
        for w in cleaned.split()
        if w.lower() not in BANNED_ABSTRACT_QUERY_WORDS and len(w) > 1
    ]
    cand = " ".join(words[:5]).strip()

    if CHEERFUL_OR_SURREAL_QUERY_RE.search(cand):
        cand = "dramatic dark portrait man shadow" if is_hook_scene else "dimly lit office table moody shadow"
        words = cand.split()

    if is_hook_scene:
        if is_classical_statue_mismatch(cand, spoken_text, topic_context):
            cand = ""
            words = []
        has_noise = bool(GENERIC_WALL_BUILDING_NOISE_RE.search(cand))
        has_human_or_subject = bool(SCENE1_HUMAN_OR_SUBJECT_RE.search(cand)) or bool(
            re.search(r"\b(shirt|price|tag|wallet|coins|receipt|cart|phone|clock|scale|chess|book|desk|key|hourglass)\b", cand, re.I)
        )
        if has_noise or (cand and not has_human_or_subject):
            cand = ""
            words = []

    # Upgrade vague body/clothing queries (e.g. "man black shirt office") to face-centered portrait framing
    if VAGUE_BODY_QUERY_RE.search(cand) and not PORTRAIT_FRAMING_RE.search(cand):
        cand = " ".join(cand.split()[:4])

    if len(cand.split()) < 2:
        if scene_idx == 1 and book_title_en:
            cand = f"{book_title_en} book".strip()
        elif author_en and scene_idx in (2, 3):
            cand = f"{author_en} portrait".strip()
        else:
            cand = ""
        words = [w for w in re.sub(r"[^A-Za-z0-9\s\-']", " ", cand).split() if len(w) > 1]
        cand = " ".join(words[:5]).strip()

    # Enforce <= 5 words and minimum 2 words
    tokens = cand.split()
    if len(tokens) > 5:
        tokens = tokens[:5]
    elif len(tokens) == 1:
        tokens.append("editorial")
    cand = " ".join(tokens)

    # Deduplicate against previously used queries across the episode/campaign
    disambiguators = (
        ["portrait", "shadow", "dramatic", "closeup", "studio"]
        if is_hook_scene
        else ["closeup", "shadow", "archive", "dramatic", "window"]
    )
    base_norm = cand.lower()
    if cand and base_norm in used_queries:
        for qual in disambiguators:
            base_tokens = tokens[:4] + [qual]
            trial = " ".join(base_tokens[:5])
            if trial.lower() not in used_queries:
                cand = trial
                break

    if cand:
        used_queries.add(cand.lower())
    return cand

VALID_ARCHETYPES = {
    "hook-card",
    "twist-card",
    "book-card",
    "author-quote",
    "real-world-card",
    "peak_quote",
    "signature-outro",
    "HookImpactScene",
    "SplitPhilosophyScene",
    "RealityTensionScene",
    "QuestionCardScene",
    "PracticalBlueprintScene",
    "LoopTakeawayScene",
}

VALID_EMOTIONS = {
    "hook",
    "tension",
    "philosophy",
    "revelation",
    "calm",
    "action",
    "takeaway",
    "loop",
}

VALID_SFX = {
    "paper-tear",
    "page-flip",
    "whip-pan",
    "pen-scratch",
    "clock-tick",
    "heartbeat",
    "bass-boom",
    "riser",
    "camera-click",
    "chime-gold",
    "whoosh-soft",
    "ambient-drone",
}

VALID_MOTIFS = {
    "bust",
    "watch",
    "hourglass",
    "compass",
    "scale",
    "book",
    "chess",
    "handshake",
    "pen",
    "brain",
    "pillar",
    "lantern",
    "key",
    "crown",
    "scroll",
    "ship",
    "mirror",
    "mountain",
    "eye",
    "heart",
}

VALID_THEMES = {"power", "mind", "habits"}
STEP2_VISUAL_MODES = ("integrated_cutout", "editorial_scene_full", "broll_video", "archival_doc", "cutout_prop", "editorial_scene")
BANNED_BROLL_ABSTRACT_WORDS = {
    "autopilot", "control", "danger", "habit", "habits", "psychology",
    "psychological", "mindset", "success", "fear", "trap", "illusion",
    "power", "decision", "focus", "emotion", "emotional", "stress",
    "brain", "mind", "thought", "thinking", "idea", "concept", "secret",
    "truth", "motivation", "productivity", "freedom", "discipline",
    "failure", "risk", "anxiety", "bias", "cognitive", "unconscious",
    "conscious", "subconscious", "memory", "attention", "behavior",
    "behaviour", "growth", "happiness", "wisdom", "philosophy", "abstract",
    "background", "silent", "hidden", "unspoken", "mental", "inner",
}
BANNED_META_FILLER_RE = re.compile(
    r"(?:يعلمنا\s+الملف\s+الصارم(?:\s+هنا)?|القاعدة\s+الميدانية|سجل\s+التحقيق(?:\s+الوثائقي)?|ملف\s*#?\s*\d{1,4})"
)


def strip_meta_filler_phrases(text: str) -> str:
    """Scrub robotic meta-filler phrases (`يعلمنا الملف الصارم هنا`, `القاعدة الميدانية`, `سجل التحقيق`, `ملف 64`)."""
    s = str(text or "")
    if not s:
        return ""
    s = BANNED_META_FILLER_RE.sub(" ", s)
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"^[\s،,:؛\-—–]+", "", s)
    return re.sub(r"\s+", " ", s).strip()
BANNED_HALLUCINATED_CHECKLIST_PHRASES: Tuple[str, ...] = (
    "راقب أفعالك التلقائية",
    "توقف عند مفارق الطرق",
    "فعل التفكير التحليلي",
    "فعّل التفكير التحليلي",
)
DRAMATIC_STAMP_RULES: Tuple[Tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?:فخ|مصيدة|كمين|شَرَك)"), "فخ"),
    (re.compile(r"(?:وهم|خدعة|سراب|زيف|خرافة)"), "وهم"),
    (re.compile(r"(?:مؤكد|مثبت|موثق|بدليل|تجربة|دراسة)"), "مؤكد"),
    (re.compile(r"(?:حقيقة|الحقيقة|واقع|الواقع|كشف|انكشاف)"), "حقيقة"),
    (re.compile(r"(?:كارثة|انهار|انهيار|سقوط|إفلاس|خسارة)"), "تحذير"),
)
ALLOWED_SHORT_STAMPS = {"فخ", "وهم", "حقيقة", "مؤكد", "تحذير", "خطأ", "كشف", "انكشاف", "دليل", "صدمة"}
STATION_LABELS_FALLBACK = ("الفخ", "الدليل", "الآلية", "المثال", "الحسم")

# Arabic negation particles MUST NEVER be stripped from card/display/highlight text
ARABIC_NEGATION_WORDS: Tuple[str, ...] = (
    "لا", "لم", "لن", "ليس", "ليست", "ما", "غير", "بلا", "دون", "بدون", "إلا",
)
_ARABIC_NEGATION_NORMS: Set[str] = {
    "لا", "لم", "لن", "ليس", "ليست", "ما", "غير", "بلا", "دون", "بدون", "الا",
}

# Strict Arabic stop-word ban list for highlighter (`highlight_words` / ArchivalDocStage / captions)
HIGHLIGHT_STOP_WORDS_RAW: Tuple[str, ...] = (
    "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "بل",
    "هو", "هي", "هم", "هن", "هما", "أنا", "انا", "نحن", "أنت", "انت", "أنتِ", "أنتم", "انتم", "أنتن", "انتن",
    "إياه", "إياك", "إياها", "إياهم", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "الذين", "اللذان", "اللتان", "اللائي", "اللاتي",
    "مع", "قد", "كان", "كانت", "كانوا", "أو", "او", "أم", "ام", "ثم", "كما", "كل",
    "عند", "بعد", "قبل", "بين", "حتى", "حتي", "بها", "فيه", "منه", "له", "لها",
    "به", "عنها", "عنه", "فيها", "عليها", "عليه", "إليها", "إليه", "منها", "لهم", "لهن",
    "منهم", "منهن", "عنهم", "عنهن", "بهم", "بهن", "فيهم", "فيهن", "عليهم", "عليهن", "إليهم", "إليهن",
    "لنا", "لك", "لكم", "منا", "منك", "منكم", "فينا", "فيك", "فيكم", "بنا", "بك", "بكم", "عنا", "عنك", "عنكم",
    "علينا", "عليك", "عليكم", "إلينا", "إليك", "إليكم", "معنا", "معك", "معهم",
    "هنا", "هناك", "أي", "اي", "إذا", "اذا", "لو", "كي", "لكي", "لكن", "ولكن", "التى", "فقط", "مثل", "نحو", "حول", "ضد", "لأن", "لان", "أنه", "انه", "أنها", "انها", "أنهم", "انهم",
)

_DANGLING_STATION_END_WORDS: Set[str] = {
    "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "كيف", "لماذا", "هل",
    "ما", "ماذا", "متى", "أين", "عندما", "بينما", "التي", "الذي", "الذين", "هذا", "هذه",
    "ذلك", "تلك", "مع", "قد", "لم", "لن", "أو", "او", "ثم", "بل", "كما", "كل", "دون",
    "بعد", "قبل", "بين", "حتى", "هو", "هي", "هم", "يسرق", "يجعل", "تجعلك", "يمنع",
    "يحدث", "تبدأ", "يبدأ", "بيئة", "طريقة", "سبب", "سر", "قصة",
}

_AR_UNIT_PATTERN = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*"
    r"(%|٪|بالمئة|في\s+المئة|"
    r"دقائق|دقيقة|دقيقتين|ثوانٍ|ثواني|ثانية|ثانيتين|"
    r"ساعات|ساعة|ساعتين|أيام|ايام|يومين|يوم|أسابيع|أسبوع|"
    r"أشهر|شهور|شهر|سنوات|سنة|أعوام|عام|مرات|مرة|"
    r"دولار|جنيه|يورو|مليار|مليون|ألف|خطوات|خطوة|حالات|حالة|أشخاص|شخص|نقاط|نقطة)"
)

_FEM_PLURAL_NOUNS_FOR_NUM_AGREEMENT = (
    r"حالات|دقائق|ساعات|مرات|ثوانٍ|ثوان|خطوات|عادات|أزمات|ازمات|"
    r"محطات|دراسات|تجارب|علامات|سنوات|صفقات|نقاط|لحظات|سقطات|"
    r"خسارات|قرارات_IGNORE|مؤشرات_IGNORE"
).replace("قرارات_IGNORE|مؤشرات_IGNORE|", "")

_MASC_TO_FEM_NUMERAL_MAP: Dict[str, str] = {
    "ثلاثة": "ثلاث",
    "أربعة": "أربع",
    "اربعة": "أربع",
    "خمسة": "خمس",
    "ستة": "ست",
    "سبعة": "سبع",
    "ثمانية": "ثماني",
    "تسعة": "تسع",
    "عشرة": "عشر",
}


def pre_normalize_arabic_for_tts(text: str) -> str:
    """Lightweight pre-TTS Arabic editorial & agreement hygiene pass.

    Catches numeral-gender agreement & phrasing slips observed in real renders
    without altering `generate-voice.mjs` or breaking word count parity.
    """
    if not text:
        return ""
    s = str(text)
    # 1. Numeral-noun gender agreement: e.g. 'أربعة حالات' -> 'أربع حالات'
    num_pat = "|".join(_MASC_TO_FEM_NUMERAL_MAP.keys())
    fem_nouns = (
        r"حالات|دقائق|ساعات|مرات|ثوانٍ|ثوان|ثواني|خطوات|عادات|"
        r"أزمات|ازمات|محطات|دراسات|تجارب|علامات|سنوات|صفقات|نقاط|لحظات|ورقات|أوراق"
    )
    def _fix_num_agree(m: re.Match[str]) -> str:
        prefix = m.group(1) or ""
        num_w = m.group(2)
        noun_w = m.group(3)
        return f"{prefix}{_MASC_TO_FEM_NUMERAL_MAP.get(num_w, num_w)} {noun_w}"
    s = re.sub(rf"(^|[\s،,.])({num_pat})\s+({fem_nouns})(?=\s|[،.؛:!؟—]|$)", _fix_num_agree, s)

    # 2. Specific grammatical agreement / definite article traps
    replacements: Tuple[Tuple[str, str], ...] = (
        (r"(^|[\s،,.])الطيار\s+الآلية(?=[\s،.؛:!؟—]|$)", r"\1الطيار الآلي"),
        (r"(^|[\s،,.])اللاواعي\s+التلقائية(?=[\s،.؛:!؟—]|$)", r"\1اللاواعي التلقائي"),
        (r"(^|[\s،,.])الوعي\s+المباشرة(?=[\s،.؛:!؟—]|$)", r"\1الوعي المباشر"),
        (r"(^|[\s،,.])طاقة\s+العصبية(?=[\s،.؛:!؟—]|$)", r"\1الطاقة العصبية"),
        (r"(^|[\s،,.])ثلاثة\s+قواعد(?=[\s،.؛:!؟—]|$)", r"\1ثلاث قواعد"),
        (r"(^|[\s،,.])أربعة\s+قواعد(?=[\s،.؛:!؟—]|$)", r"\1أربع قواعد"),
    )
    for pat, repl in replacements:
        s = re.sub(pat, repl, s)
    # 3. Fix alif/hamza insertion typos (تاتخذه -> تتخذه, تأتخذه -> تتخذه, ياتخذ -> يتخذ, ناتخذ -> نتخذ)
    s = repair_arabic_orthography(s)
    return s


BANNED_GENERIC_CARD_TITLES_AR: Set[str] = {
    "الدليل",
    "دليل",
    "مشهد",
    "المشهد",
    "نص",
    "النص",
    "عنصر",
    "العنصر",
    "بطاقه",
    "البطاقه",
    "نقطه",
    "النقطه",
    "ملاحظه",
    "الملاحظه",
}

_AR_PCT_ONES: Dict[str, int] = {
    "واحد": 1, "واحده": 1, "اثنان": 2, "اثنين": 2, "ثلاثه": 3, "ثلاث": 3,
    "اربعه": 4, "اربع": 4, "خمسه": 5, "خمس": 5, "سته": 6, "ست": 6,
    "سبعه": 7, "سبع": 7, "ثمانيه": 8, "ثماني": 8, "تسعه": 9, "تسع": 9,
}
_AR_PCT_TEENS: Dict[str, int] = {
    "عشره": 10, "عشر": 10,
    "احد عشر": 11, "اثنا عشر": 12, "ثلاثه عشر": 13, "اربعه عشر": 14,
    "خمسه عشر": 15, "سته عشر": 16, "سبعه عشر": 17, "ثمانيه عشر": 18, "تسعه عشر": 19,
}
_AR_PCT_TENS: Dict[str, int] = {
    "عشرون": 20, "عشرين": 20, "ثلاثون": 30, "ثلاثين": 30,
    "اربعون": 40, "اربعين": 40, "خمسون": 50, "خمسين": 50,
    "ستون": 60, "ستين": 60, "سبعون": 70, "سبعين": 70,
    "ثمانون": 80, "ثمانين": 80, "تسعون": 90, "تسعين": 90,
}


def is_generic_placeholder_card_title(label: str) -> bool:
    """Return True when an evidence card title is a banned generic placeholder (e.g. 'الدليل', 'مشهد')."""
    s = re.sub(r"^المحطة\s*\d+\s*[:\-—–]?\s*", "", str(label or "").strip())
    s = re.sub(r"^دليل\s*\d+\s*[:\-—–]?\s*", "", s).strip()
    norm = normalize_arabic(s)
    return (not norm) or len(norm) < 2 or norm in BANNED_GENERIC_CARD_TITLES_AR


def extract_arabic_spoken_percentage(text: str) -> Optional[Dict[str, Any]]:
    """Detect explicit digit OR spelled-out Arabic percentages (`90%`, `تسعين بالمائة`, `43%`)."""
    raw = strip_diacritics(str(text or "")).translate(ARABIC_INDIC_TRANS)
    if not raw.strip():
        return None
    m_dig = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:%|بالم[ئا]ة|في\s+الم[ئا]ة)", raw)
    if m_dig:
        val = float(m_dig.group(1).replace(",", "."))
        if 0 < val <= 100:
            return {"value": int(val) if val.is_integer() else val, "suffix": "%", "from": 0}
    norm = re.sub(r"""[.,،؛:!؟"'«»()\-—–…]""", " ", normalize_arabic(raw))
    norm = re.sub(r"\s+", " ", norm).strip()
    for m in re.finditer(
        r"(?:^|\s)([وفب]?(?:مئه|مائه)|[وفب]?[\u0621-\u064A]+\s+و[\u0621-\u064A]+|[وفب]?[\u0621-\u064A]+)\s+"
        r"(?:بالم[ئا]ه|بالمائه|بالميه|في\s+الم[ئا]ه|في\s+المائه|في\s+الميه)(?=\s|$)",
        norm,
    ):
        phrase = re.sub(r"^[وفب](?=(?:تسع|ثمان|سبع|ست|خمس|اربع|ثلاث|عشر|مئ|مائ))", "", m.group(1).strip())
        parts = phrase.split()
        val_num: Optional[int] = None
        if phrase in ("مئه", "مائه"):
            val_num = 100
        elif len(parts) == 1:
            val_num = _AR_PCT_TENS.get(parts[0]) or _AR_PCT_TEENS.get(parts[0]) or _AR_PCT_ONES.get(parts[0])
        elif len(parts) == 2:
            two = f"{parts[0]} {parts[1]}"
            if two in _AR_PCT_TEENS:
                val_num = _AR_PCT_TEENS[two]
            elif parts[0] in _AR_PCT_ONES and parts[1].startswith("و") and parts[1][1:] in _AR_PCT_TENS:
                val_num = _AR_PCT_ONES[parts[0]] + _AR_PCT_TENS[parts[1][1:]]
        if val_num is not None and 0 < val_num <= 100:
            return {"value": val_num, "suffix": "%", "from": 0}
    return None


def detect_checklist_items_ar(text: str) -> List[str]:
    """Extract 3–4 enumerated Arabic items ONLY when explicitly spoken verbatim in `text`.

    Strictly rejects banned hallucinated advice fallbacks (`راقب أفعالك التلقائية`, etc.).
    """
    s = repair_arabic_orthography(strip_diacritics(str(text or "").strip()))
    if not s:
        return []
    s_norm = normalize_arabic(s)
    banned_norms = {normalize_arabic(p) for p in BANNED_HALLUCINATED_CHECKLIST_PHRASES}
    body = s.split(":", 1)[1].strip() if ":" in s else s
    has_cue = bool(re.search(r"(?:أربع|اربعة|أربعة|4|ثلاث|ثلاثة|3|خمس|5)\s*(?:علامات|أسباب|اسباب|أخطاء|اخطاء|خطوات|إشارات|اشارات)", s))
    raw_parts = [p.strip(" .،؛:!؟") for p in re.split(r"[،؛]+", body) if p.strip()]
    cleaned_parts: List[str] = []
    for p in raw_parts:
        p_clean = re.sub(r"^[وف](?=(?:ال|تكرار|نسيان|الشراء|الاعتقاد|تجاهل|عدم|فقدان|التفكير))", "", p).strip()
        wc = len(p_clean.split())
        if 2 <= wc <= 12:
            cleaned_parts.append(p_clean)
    if len(cleaned_parts) == 3:
        m_and = re.match(r"^(.{8,}?)\s+و(ال[\u0621-\u064A]+(?:\s+[\u0621-\u064A]+){1,6})$", cleaned_parts[2])
        if m_and:
            cleaned_parts[2] = m_and.group(1).strip()
            cleaned_parts.append(m_and.group(2).strip())
    unique_items: List[str] = []
    for it in cleaned_parts:
        it_norm = normalize_arabic(it)
        if not it_norm or it_norm in banned_norms:
            continue
        if len(it) >= 5 and it_norm in s_norm and it not in unique_items:
            unique_items.append(it)
    if len(unique_items) >= 3 and (has_cue or len(unique_items) >= 4 or ":" in s):
        return unique_items[:4]
    return []


def sanitize_short_title_claims(
    raw_title: str,
    scenes: Sequence[Dict[str, Any]],
    *,
    max_words: int = 6,
) -> str:
    """Guarantee a crisp Short title (`<= 6` words) with:
    - ZERO `...` or `…` truncation
    - ZERO unverified statistics/percentages (e.g., `تسعين بالمائة`, `90%`) not spoken in that Short.
    """
    cleaned = re.sub(r"[…\.]{2,}|\.{3}|[«»\"'“”]", " ", str(raw_title or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    narration_blob = " ".join(
        str(sc.get("displayText") or sc.get("display_text") or sc.get("narration") or "")
        for sc in scenes
        if isinstance(sc, dict)
    )
    narr_no_diac = strip_diacritics(narration_blob).translate(ARABIC_INDIC_TRANS)
    narr_norm = normalize_arabic(narr_no_diac)
    narr_pct = extract_arabic_spoken_percentage(narration_blob)
    narr_pct_val = narr_pct["value"] if narr_pct else None

    title_pct = extract_arabic_spoken_percentage(cleaned)
    if title_pct is not None:
        t_val = title_pct["value"]
        # Reject title if it claims a percentage NOT actually spoken in that Short
        if narr_pct_val is None or float(narr_pct_val) != float(t_val):
            cleaned = ""

    # Also reject stray digit claims in title (e.g., "7 أخطاء") not appearing in the Short narration
    if cleaned:
        t_no_diac = strip_diacritics(cleaned).translate(ARABIC_INDIC_TRANS)
        for m_num in re.finditer(r"\b(\d{1,4})\b", t_no_diac):
            num_tok = m_num.group(1)
            num_word = arabic_int_to_words(int(num_tok)) if int(num_tok) <= 9999 else ""
            if num_tok not in narr_no_diac and (not num_word or normalize_arabic(num_word) not in narr_norm):
                cleaned = ""
                break

    if not cleaned:
        fallback_src = ""
        if scenes and isinstance(scenes[0], dict):
            fallback_src = str(scenes[0].get("hookHeadline") or scenes[0].get("displayText") or scenes[0].get("display_text") or "")
        cleaned = re.sub(r"[،,.؛:!؟«»\"'“”…]+", " ", fallback_src).strip()
        cleaned = re.sub(r"\s+", " ", cleaned)

    words = [w for w in cleaned.split() if w]
    if len(words) > max_words:
        words = words[:max_words]
    while len(words) > 2 and (words[-1] in _EVIDENCE_DANGLING_TAIL_WORDS or _is_highlight_stop_word(words[-1])):
        words.pop()
    return " ".join(words) or "ملف أثر"


def split_narration_into_sentence_beats(
    scenes: List[Dict[str, Any]],
    *,
    target_beat_sec: float = 3.2,
    max_beat_sec: float = 4.0,
    max_words_per_beat: int = 10,
    wps: float = 2.5,
) -> List[Dict[str, Any]]:
    """Split oversized scenes into crisp sentence/clause visual beats targeting **2.5s–4.0s per beat**.

    Preserves checklist beats and scenes that already fit inside `<= 4.0s`.
    Ensures every sentence gets its own concrete visual (banning 9-second stagnant clips!).
    """
    out: List[Dict[str, Any]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        disp = str(sc.get("displayText") or sc.get("display_text") or sc.get("narration") or "").strip()
        spoken = str(sc.get("spokenText") or sc.get("narration_tashkeel") or disp).strip()
        wc = len([t for t in disp.split() if _is_word_token(t)])
        est_sec = float(sc.get("estimatedDurationSec") or max(2.5, wc / max(0.5, wps)))
        has_checklist = isinstance(sc.get("checklist_items"), list) and len(sc["checklist_items"]) >= 3
        # Keep short beats & checklist enumerations intact
        if has_checklist or (est_sec <= max_beat_sec and wc <= max_words_per_beat):
            sc["estimatedDurationSec"] = round(min(max_beat_sec, max(2.2, est_sec)) if not has_checklist else est_sec, 2)
            out.append(sc)
            continue

        clauses = slice_arabic_sentences(disp, max_words_per_slice=max_words_per_beat, min_words_per_slice=3)
        if len(clauses) < 2:
            # Force balanced split at comma/conjunction if still > max_beat_sec
            comma_parts = [c.strip() for c in re.split(r"[،؛.!؟—–]+", disp) if len(c.strip().split()) >= 3]
            if len(comma_parts) >= 2:
                clauses = comma_parts
        if len(clauses) < 2:
            out.append(sc)
            continue

        spoken_tokens = [t for t in spoken.split() if t]
        disp_tokens = [t for t in disp.split() if t]
        use_exact_token_slice = len(spoken_tokens) == len(disp_tokens) and len(spoken_tokens) > 0
        tok_cursor = 0

        for ci, cl_text in enumerate(clauses):
            cl_disp = cl_text.strip()
            cl_wc = max(1, len([t for t in cl_disp.split() if _is_word_token(t)]))
            if use_exact_token_slice:
                raw_len = len(cl_disp.split())
                if ci == len(clauses) - 1:
                    cl_sp = " ".join(spoken_tokens[tok_cursor:])
                else:
                    cl_sp = " ".join(spoken_tokens[tok_cursor : tok_cursor + raw_len])
                    tok_cursor += raw_len
            else:
                cl_sp = cl_disp

            cl_dur = round(max(2.5, min(max_beat_sec, cl_wc / max(0.5, wps) + 0.15)), 2)
            sub_sc = dict(sc)
            sub_sc["id"] = f"{sc.get('id') or f'Scene{idx + 1:02d}'}" if len(clauses) == 1 else f"Scene{len(out) + 1:02d}"
            sub_sc["displayText"] = cl_disp
            sub_sc["display_text"] = cl_disp
            sub_sc["narration"] = cl_disp
            sub_sc["spokenText"] = cl_sp or cl_disp
            sub_sc["narration_tashkeel"] = cl_sp or cl_disp
            sub_sc["estimatedDurationSec"] = cl_dur
            sub_sc["target_beat_sec"] = target_beat_sec
            # Clear duplicated media & stale literal prompts on subsequent split clauses so each sentence gets its own distinct visual
            # (5D tags remain preserved; empty Arabic-only split beats are synthesized on-the-fly by Gemini in asset_guard.)
            if ci > 0:
                for mk in (
                    "video_url", "videoUrl", "brollUrl", "backgroundVideo",
                    "media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage",
                    "cutout_url", "bg_blur_url", "source_provider", "asset_id", "dhash_hex",
                    "literal_prop_prompt", "flux_prompt", "editorial_scene_prompt", "visual_prompt", "positive_prompt",
                    "broll_query", "motion_spec",
                ):
                    sub_sc.pop(mk, None)
                sub_sc.pop("stamp_text", None)
                sub_sc.pop("stampText", None)
                sub_sc.pop("motion_beats", None)
            sub_sc["highlight_words"] = _pick_beat_highlight_words(cl_disp, sc.get("highlight_words") or sc.get("highlightWords"))
            sub_sc["highlightWords"] = sub_sc["highlight_words"]
            out.append(sub_sc)

    for i_re, item in enumerate(out):
        if isinstance(item, dict):
            item["id"] = f"Scene{i_re + 1:02d}"
    return out


_SHORT_CONTRAST_CUE_RE = re.compile(
    r"(?:بينما|ولكن|لكن|بل|مقابل|بدلاً\s+من|بدلا\s+من|وليس|وليست|عكس|الفرق|تظن.+?الحقيقة)"
)
_SHORT_MECHANISM_CUE_RE = re.compile(
    r"(?:خطوات|أسباب|اسباب|علامات|لصوص|طرق|مراحل|دلائل|ثلاث|ثلاثة|أربع|اربعة|أربعة|أولاً|اولا|ثانياً|ثانيا|آلية|الآلية)"
)
MAX_STATIC_VISUAL_HOLD_SEC = 3.5
_BADGE_PLACEHOLDER_LABELS_NORM: Set[str] = {
    "الفخ",
    "فخ",
    "الوهم",
    "وهم",
    "الحقيقه",
    "حقيقه",
    "الخطا",
    "خطا",
    "المسار المكلف",
    "الخيار الاذكى",
    "الجانب الاول",
    "الجانب الثاني",
}


_CARD_DANGLING_TAIL_WORDS_RAW: Tuple[str, ...] = (
    "قبل", "بعد", "من", "في", "على", "عن", "إلى", "الى", "مع", "دون", "بدون",
    "عند", "بين", "فتح", "عدم", "أن", "ان", "لا", "لن", "لم", "و", "أو", "او",
    "ثم", "لكن", "بل", "حتى", "كي", "لكي", "لأن", "لان", "الذي", "التي",
)
_CARD_DANGLING_TAIL_NORMS: Set[str] = {
    "قبل", "بعد", "من", "في", "علي", "على", "عن", "الي", "إلى", "الى", "مع",
    "دون", "بدون", "عند", "بين", "فتح", "عدم", "ان", "أن", "لا", "لن", "لم",
    "و", "او", "أو", "ثم", "لكن", "بل", "حتي", "حتى", "كي", "لكي", "لان", "لأن",
    "الذي", "التي",
}


def _strip_polarity_symbols(raw_s: str) -> str:
    s = re.sub(r"\s*\(\s*[✓✔☑×✗✕✘]*\s*\)\s*", " ", str(raw_s or ""))
    s = re.sub(r"[✓✔☑×✗✕✘]+", " ", s)
    s = re.sub(r"\s*\(\s*\)\s*", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def extract_complete_hero_kinetic_headline(raw_text: str, max_words: int = 7) -> str:
    """Extract a complete `hero_kinetic` headline starting strictly at word 0 of the sentence
    or a clean post-punctuation clause — NEVER slicing mid-clause dropping the opening verb/noun."""
    cleaned = _strip_polarity_symbols(str(raw_text or ""))
    cleaned = re.sub(r"[«»\"'()\[\]{}]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,،؛.:!؟—–…")
    if not cleaned:
        return ""
    limit = max(2, int(max_words))
    # Split cleanly into intact clauses on punctuation only; always prefer clause 0 starting at word 0
    clauses = [
        re.sub(r"\s+", " ", c).strip()
        for c in re.split(r"[،؛.:!؟—–…]+", cleaned)
        if re.sub(r"\s+", " ", c).strip()
    ]
    if not clauses:
        return cleaned
    chosen = clauses[0]
    words = [t for t in chosen.split() if t]
    if len(words) <= limit:
        cand = words
    else:
        cand = words[:limit]
    while len(cand) > 2 and _is_dangling_arabic_card_word(cand[-1]):
        cand.pop()
    return " ".join(cand).strip()


def _is_dangling_arabic_card_word(word: str) -> bool:
    clean = re.sub(r"""[.,،؛:!؟"'«»()\-—–…\[\]{}✓✔☑×✗✕✘]""", "", strip_diacritics(str(word or ""))).strip()
    if not clean:
        return True
    if clean in _CARD_DANGLING_TAIL_WORDS_RAW:
        return True
    norm = normalize_arabic(clean)
    return norm in _CARD_DANGLING_TAIL_NORMS


def sanitize_arabic_card_phrase(text: str, max_words: int = 5) -> str:
    """Guarantee zero mid-phrase Arabic truncation on on-screen cards (`<= max_words`, completes
    1-word missing constructs cleanly when `<= 6` source words, recursively strips dangling tails)."""
    cleaned = _strip_polarity_symbols(str(text or ""))
    cleaned = re.sub(r"[«»\"'()\[\]{}]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,،؛.:!؟—–…")
    if not cleaned:
        return ""
    limit = max(2, int(max_words))
    clauses = [
        re.sub(r"\s+", " ", c).strip()
        for c in re.split(r"[،؛.:!؟—–…]+", cleaned)
        if re.sub(r"\s+", " ", c).strip()
    ]
    chosen_clause = next((c for c in clauses if len([t for t in c.split() if _is_word_token(t)]) >= 2), clauses[0] if clauses else cleaned)
    words = [t for t in chosen_clause.split() if _is_word_token(t)]
    if not words:
        return ""
    if len(words) <= limit:
        cand = list(words)
    else:
        cand = list(words[:limit])
        # Complete 1-word missing construct cleanly when <= 6 words (e.g. "اقطع الإشارة قبل فتح" + "الهاتف")
        if _is_dangling_arabic_card_word(cand[-1]) and len(words) > limit and (limit + 1) <= 6:
            nxt = words[limit]
            if not _is_dangling_arabic_card_word(nxt):
                cand.append(nxt)
    while cand and _is_dangling_arabic_card_word(cand[-1]):
        cand.pop()
    return " ".join(cand).strip()


def _clean_compare_clause(raw_s: str, max_words: int = 5) -> str:
    s = _strip_polarity_symbols(re.sub(r"[.,،؛:!؟«»\"'()\-—–…]+", " ", str(raw_s or "")))
    s = re.sub(r"^(?:ان|أن|أنه|انه|أنك|انك|و|ف)\s+", "", s).strip()
    sanitized = sanitize_arabic_card_phrase(s, max_words=max_words)
    toks = [t for t in sanitized.split() if _is_word_token(t)]
    while len(toks) > 2 and (toks[-1] in _EVIDENCE_DANGLING_TAIL_WORDS or _is_dangling_arabic_card_word(toks[-1])):
        toks.pop()
    return " ".join(toks).strip()


def _is_valid_short_comparison_data(comp_obj: Any) -> bool:
    if not isinstance(comp_obj, dict):
        return False
    a_lbl = str(comp_obj.get("sideALabel") or "").strip()
    b_lbl = str(comp_obj.get("sideBLabel") or "").strip()
    a_txt = str(comp_obj.get("sideAText") or "").strip()
    b_txt = str(comp_obj.get("sideBText") or "").strip()
    a_primary = a_txt or a_lbl
    b_primary = b_txt or b_lbl
    a_norm = normalize_arabic(re.sub(r"[.,،؛:!؟«»\"'()\-—–…✗✓×]+", " ", a_primary))
    b_norm = normalize_arabic(re.sub(r"[.,،؛:!؟«»\"'()\-—–…✗✓×]+", " ", b_primary))
    if not a_norm or not b_norm or a_norm == b_norm:
        return False
    if a_norm in _BADGE_PLACEHOLDER_LABELS_NORM or b_norm in _BADGE_PLACEHOLDER_LABELS_NORM:
        return False
    a_words = [t for t in a_primary.split() if _is_word_token(t)]
    b_words = [t for t in b_primary.split() if _is_word_token(t)]
    if len(a_words) < 2 or len(b_words) < 2:
        return False
    # Never allow badge label == headline when explicit text is supplied
    if a_txt and normalize_arabic(a_txt) == normalize_arabic(a_lbl) and normalize_arabic(a_lbl) in _BADGE_PLACEHOLDER_LABELS_NORM:
        return False
    if b_txt and normalize_arabic(b_txt) == normalize_arabic(b_lbl) and normalize_arabic(b_lbl) in _BADGE_PLACEHOLDER_LABELS_NORM:
        return False
    return True


def _derive_short_comparison_from_text(display_text: str) -> Optional[Dict[str, Any]]:
    """Extract TWO genuine non-empty Arabic contrast phrases (`>= 2` words each, distinct from badge labels).

    Returns `None` when the sentence lacks two genuinely distinct contrast clauses so callers route
    to `hero_kinetic` or `editorial_scene_full` instead of emitting `"الفخ / المسار المكلف"` placeholders.
    """
    txt = re.sub(r"\s+", " ", str(display_text or "").strip())
    if not txt:
        return None
    m_think = re.search(
        r"(?:تظن|نعتقد|يعتقد\s+البعض|يبدو)\s+(.{6,}?)\s+(?:و?الحقيقة|لكن\s+الحقيقة|بل\s+الحقيقة)\s+(?:أن\s+|ان\s+)?(.{6,})",
        txt,
    )
    if m_think:
        raw_a, raw_b = m_think.group(1), m_think.group(2)
    else:
        parts = re.split(
            r"\s+(?:ولكن|لكن|بل|بينما|مقابل|بدلاً\s+من|بدلا\s+من|وليس|وليست|عكس)\s+",
            txt,
            maxsplit=1,
        )
        if len(parts) < 2:
            return None
        raw_a, raw_b = parts[0], parts[1]

    a_lbl = _clean_compare_clause(raw_a)
    b_lbl = _clean_compare_clause(raw_b)
    if not a_lbl or not b_lbl:
        return None
    cand = classify_comparison_polarity({"sideALabel": a_lbl, "sideBLabel": b_lbl, "positiveSide": "B"})
    if not _is_valid_short_comparison_data(cand):
        return None
    return cand


def _build_short_vector_nodes_from_scene(sc: Dict[str, Any], display_text: str) -> List[Dict[str, Any]]:
    raw_items: List[str] = []
    for lk in ("checklist_items", "dossier_items", "steps"):
        if isinstance(sc.get(lk), list):
            for it in sc[lk]:
                clean_it = re.sub(r"\s+", " ", str(it or "").strip())
                if len(clean_it) >= 2 and clean_it not in raw_items:
                    raw_items.append(clean_it)
    if len(raw_items) < 2:
        clauses = [
            re.sub(r"[.,،؛:!؟«»\"'()\-—–…]+", " ", c).strip()
            for c in re.split(r"[،؛.:—–]+", display_text)
            if len(c.strip().split()) >= 2
        ]
        raw_items = clauses[:3]
    if len(raw_items) < 2:
        toks = [t for t in re.sub(r"[.,،؛:!؟«»\"'()\-—–…]+", " ", display_text).split() if len(t) >= 2]
        if len(toks) >= 4:
            step = max(2, len(toks) // 3)
            raw_items = [
                " ".join(toks[i : i + step]).strip()
                for i in range(0, min(len(toks), step * 3), step)
                if toks[i : i + step]
            ]
    shapes = ("brain", "barrier", "target", "shield")
    coords_map = {
        2: ((0.28, 0.42), (0.72, 0.42)),
        3: ((0.24, 0.34), (0.52, 0.50), (0.78, 0.32)),
        4: ((0.22, 0.28), (0.76, 0.28), (0.26, 0.54), (0.74, 0.54)),
    }
    trimmed = raw_items[:4]
    coords = coords_map.get(len(trimmed), coords_map[3])
    nodes: List[Dict[str, Any]] = []
    for idx_n, lbl in enumerate(trimmed):
        clean_lbl = sanitize_arabic_card_phrase(lbl, max_words=5) or " ".join(lbl.split()[:4])
        nodes.append(
            {
                "id": f"n{idx_n + 1}",
                "label_ar": clean_lbl,
                "icon_shape": shapes[idx_n % len(shapes)],
                "x": coords[idx_n][0],
                "y": coords[idx_n][1],
            }
        )
    return nodes


_SHORT_EVIDENCE_CUE_RE = re.compile(
    r"(?:قاعد[ةه]|قانون|مبدأ|حقيق[ةه]\s+علمي|دراس[ةه]|بحث|تجرب[ةه]|أثبتت|اثبتت|يقول|قال|"
    r"«[^»]{4,}»|\"[^\"]{4,}\"|تذكر\s+أن|السر\s+هو|المعيار\s+هو|بحسب)"
)
_MOMENTUM_CHAIN: Tuple[str, ...] = ("push_in", "pan_right", "pan_left", "rise")
_POWER_WORD_IMPACT_RE = re.compile(
    r"(?:^\d+%?$|\d+%|٪|مفاج|صادم|خدع|وهم|حقيق|كارث|انهي|تخسر|تضيع|تهدر|تكسر|السر|فخ|خطأ|الحاسم|مضاعف|أبد|مستحيل|مجان|صفر)"
)
_SENTENCE_END_AR_RE = re.compile(r"[.!؟?…]\s*$")


def split_evidence_highlighter_lines(display_text: str, max_lines: int = 2) -> List[str]:
    """Split a concise Arabic fact/rule/quote into 1-2 clean phrases sanitized against dangling tails."""
    txt = re.sub(r"[«»\"'()]+", " ", str(display_text or "")).strip()
    txt = re.sub(r"\s+", " ", txt)
    if not txt:
        return []
    clauses = [
        re.sub(r"\s+", " ", c).strip()
        for c in re.split(r"[،؛.:!؟—–]+", txt)
        if len([t for t in c.split() if _is_word_token(t)]) >= 2
    ]
    out: List[str] = []
    if len(clauses) >= 2:
        for cl in clauses[:max_lines]:
            clean = sanitize_arabic_card_phrase(cl, max_words=5)
            if clean:
                out.append(clean)
    else:
        words = [w for w in txt.split() if _is_word_token(w)]
        if len(words) <= 5:
            clean = sanitize_arabic_card_phrase(" ".join(words), max_words=5)
            if clean:
                out.append(clean)
        else:
            mid = max(2, min(5, math.ceil(len(words) / 2)))
            p1 = sanitize_arabic_card_phrase(" ".join(words[:mid]), max_words=5)
            p2 = sanitize_arabic_card_phrase(" ".join(words[mid:]), max_words=5)
            if p1:
                out.append(p1)
            if p2 and p2 != p1:
                out.append(p2)
    return out[:max_lines]


def assign_momentum_chain(scenes: List[Dict[str, Any]]) -> None:
    """Attach deterministic `entry_momentum` / `exit_momentum` (`push_in|pan_right|pan_left|rise`)
    so consecutive Short beats carry continuous motion direction across cuts."""
    prev_exit: Optional[str] = None
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        if prev_exit is None:
            entry = "push_in"
        else:
            entry = prev_exit
        # Alternate cleanly so motion energy flows across cuts without monotony
        exit_cand = _MOMENTUM_CHAIN[(idx + 1) % len(_MOMENTUM_CHAIN)]
        if exit_cand == entry:
            exit_cand = _MOMENTUM_CHAIN[(idx + 2) % len(_MOMENTUM_CHAIN)]
        # Respect bottom-anchored foreground depth subjects (never force vertical rise off bottom edge!)
        d3 = sc.get("depth_3d") if isinstance(sc.get("depth_3d"), dict) else None
        if exit_cand == "rise" and d3 and d3.get("touches_bottom"):
            exit_cand = "push_in"
        if entry == "rise" and d3 and d3.get("touches_bottom"):
            entry = "pan_right"
        sc["entry_momentum"] = entry
        sc["exit_momentum"] = exit_cand
        prev_exit = exit_cand


def assign_text_behind_subject(scenes: List[Dict[str, Any]], *, max_beats: int = 2) -> int:
    """Populate `text_behind_subject: { text, accent_gold }` on at most `2` eligible `depth_3d` beats
    ONLY when ALL 3 geometric legibility gates pass:
      0.18 <= fg_coverage <= 0.52, fg_top_y >= 0.20, fg_upper_band_coverage <= 0.35.
    """
    candidates: List[Tuple[int, int, str, bool]] = []
    prog_set = {"hero_kinetic", "gauge_barrier", "vector_prism", "split_wipe", "evidence_highlighter"}
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        ms = sc.get("motion_spec") if isinstance(sc.get("motion_spec"), dict) else {}
        if str(ms.get("stage_type") or "").strip().lower() in prog_set:
            continue
        d3 = sc.get("depth_3d") if isinstance(sc.get("depth_3d"), dict) else None
        if not d3 or d3.get("ready") is not True:
            continue
        cov = float(d3.get("fg_coverage") or 0.0)
        top_y = float(d3.get("fg_top_y") if d3.get("fg_top_y") is not None else 0.0)
        upper_cov = float(
            d3.get("fg_upper_band_coverage")
            if d3.get("fg_upper_band_coverage") is not None
            else 1.0
        )
        if not (0.18 <= cov <= 0.52 and top_y >= 0.20 and upper_cov <= 0.35):
            sc.pop("text_behind_subject", None)
            continue
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        pcts = _extract_grounded_percentages(disp)
        if pcts:
            label = f"{int(round(pcts[0]))}%"
            if len(label) <= 14:
                candidates.append((0, idx, label, True))
            continue
        focal_phrase = sanitize_arabic_card_phrase(disp, max_words=2)
        words = [w for w in focal_phrase.split() if _is_word_token(w)][:2]
        label = " ".join(words).strip()
        if len(label) > 14 and len(words) >= 2:
            # Prefer strongest single complete word within 14 chars over clipping mid-word
            label = words[0] if len(words[0]) <= 14 else ""
        if label and 1 <= len(label.split()) <= 2 and len(label) <= 14:
            candidates.append((1, idx, label, idx == 0 or str(sc.get("emotion") or "") in ("hook", "revelation", "twist")))

    candidates.sort(key=lambda item: (item[0], item[1]))
    chosen_idxs: Set[int] = set()
    assigned = 0
    for _prio, idx, text_val, is_gold in candidates:
        if assigned >= max_beats:
            break
        scenes[idx]["text_behind_subject"] = {"text": text_val, "accent_gold": bool(is_gold)}
        chosen_idxs.add(idx)
        assigned += 1
    for idx, sc in enumerate(scenes):
        if isinstance(sc, dict) and idx not in chosen_idxs:
            sc.pop("text_behind_subject", None)
    return assigned


def assign_word_impulses(
    scenes: List[Dict[str, Any]],
    word_manifest: Optional[Dict[str, Any]],
    *,
    fps: int = 30,
    max_impulses: int = 3,
) -> int:
    """Pick AT MOST `3` high-impact power words per Short from `word_timings` on visual/3D beats
    and emit `word_impulses: [{ frame, strength }]`."""
    for sc in scenes:
        if isinstance(sc, dict):
            sc.pop("word_impulses", None)
    words = word_manifest.get("words") if isinstance(word_manifest, dict) else None
    if not isinstance(words, list) or not words:
        return 0
    safe_fps = max(1, int(fps))
    prog_set = {"hero_kinetic", "gauge_barrier", "vector_prism", "split_wipe", "evidence_highlighter"}
    scene_by_id: Dict[str, Dict[str, Any]] = {}
    for idx, sc in enumerate(scenes):
        if isinstance(sc, dict):
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            scene_by_id[sid] = sc

    scored: List[Tuple[int, int, str, int, float]] = []
    for w in words:
        if not isinstance(w, dict):
            continue
        sid = str(w.get("scene_id") or "")
        sc = scene_by_id.get(sid)
        if not sc:
            continue
        ms = sc.get("motion_spec") if isinstance(sc.get("motion_spec"), dict) else {}
        if str(ms.get("stage_type") or "").strip().lower() in prog_set:
            continue
        tok = re.sub(r"[.,،؛:!؟«»\"'()\-—–…]", "", strip_diacritics(str(w.get("word") or ""))).strip()
        if not tok:
            continue
        raw_start = float(
            w.get("start")
            if isinstance(w.get("start"), (int, float))
            else float(w.get("start_ms") or 0.0) / 1000.0
        )
        frame_idx = max(0, int(round(raw_start * safe_fps)))
        if frame_idx < 6:
            continue
        # Higher priority for numbers/percentages, then shock/contrast/climax verbs
        if re.search(r"\d|%", tok) or tok in ("بالمئة", "بالمائة"):
            scored.append((0, frame_idx, sid, frame_idx, 1.0))
        elif _POWER_WORD_IMPACT_RE.search(tok):
            scored.append((1, frame_idx, sid, frame_idx, 0.85))

    scored.sort(key=lambda item: (item[0], item[1]))
    chosen_frames: List[int] = []
    min_gap = max(18, int(round(safe_fps * 1.4)))
    total_emitted = 0
    for _prio, _sort_f, sid, f_idx, strength in scored:
        if total_emitted >= max_impulses:
            break
        if any(abs(f_idx - prev) < min_gap for prev in chosen_frames):
            continue
        sc = scene_by_id[sid]
        sc.setdefault("word_impulses", []).append({"frame": f_idx, "strength": strength})
        chosen_frames.append(f_idx)
        total_emitted += 1
    return total_emitted


def compute_silence_drop_window(
    word_manifest: Optional[Dict[str, Any]],
    *,
    fps: int = 30,
    total_frames: int = 0,
) -> Optional[Dict[str, int]]:
    """Compute a single word-boundary-locked `silence_drop_window` (`7-8 frames = ~0.25s`)
    positioned in the natural inter-word pause right before the final sentence.
    Strictly returns `None` if `start_frame <= 90` or no clean boundary exists (NEVER mid-word!)."""
    words = word_manifest.get("words") if isinstance(word_manifest, dict) else None
    if not isinstance(words, list) or len(words) < 6:
        return None
    safe_fps = max(1, int(fps))
    drop_len = 8 if safe_fps >= 30 else max(4, int(round(0.25 * safe_fps)))
    riser_len = int(round(1.8 * safe_fps))

    # Find the LAST sentence boundary before the final punchline (must leave >= 3 words in final sentence)
    boundary_idx = -1
    for i in range(len(words) - 4, 1, -1):
        wt = words[i]
        if not isinstance(wt, dict):
            continue
        raw_w = str(wt.get("word") or "").strip()
        if _SENTENCE_END_AR_RE.search(raw_w):
            boundary_idx = i
            break
    # Fallback: largest scene transition gap in the final third
    if boundary_idx < 0:
        best_gap = -1.0
        for i in range(max(2, len(words) // 2), len(words) - 3):
            w_cur = words[i]
            w_nxt = words[i + 1]
            if not (isinstance(w_cur, dict) and isinstance(w_nxt, dict)):
                continue
            same_scene = str(w_cur.get("scene_id") or "") == str(w_nxt.get("scene_id") or "")
            if same_scene:
                continue
            end_s = float(w_cur.get("end") if isinstance(w_cur.get("end"), (int, float)) else float(w_cur.get("end_ms") or 0) / 1000.0)
            start_nxt = float(w_nxt.get("start") if isinstance(w_nxt.get("start"), (int, float)) else float(w_nxt.get("start_ms") or 0) / 1000.0)
            gap = start_nxt - end_s
            if gap >= best_gap:
                best_gap = gap
                boundary_idx = i

    if boundary_idx < 0 or boundary_idx + 1 >= len(words):
        return None
    w_prev = words[boundary_idx]
    w_next = words[boundary_idx + 1]
    prev_end_s = float(
        w_prev.get("end") if isinstance(w_prev.get("end"), (int, float)) else float(w_prev.get("end_ms") or 0.0) / 1000.0
    )
    next_start_s = float(
        w_next.get("start") if isinstance(w_next.get("start"), (int, float)) else float(w_next.get("start_ms") or 0.0) / 1000.0
    )
    # Lock cleanly right after prev word end (inside inter-word pause, never slicing mid-word!)
    start_frame = int(math.ceil(prev_end_s * safe_fps))
    if start_frame <= 90:
        return None
    end_frame = start_frame + drop_len
    if next_start_s > prev_end_s:
        next_start_f = int(math.floor(next_start_s * safe_fps))
        if next_start_f > start_frame + 1 and next_start_f < end_frame:
            # Keep minimum 7f drop while respecting real boundary when gap permits
            pass
    if total_frames > 0 and end_frame >= total_frames - 4:
        return None
    riser_start_frame = max(0, start_frame - riser_len)
    return {
        "start_frame": start_frame,
        "end_frame": end_frame,
        "riser_start_frame": riser_start_frame,
    }


def assign_shorts_motion_specs(
    scenes: List[Dict[str, Any]],
    *,
    is_short_or_fast_test: bool = True,
) -> Dict[str, int]:
    """Live pipeline wiring for Athar Shorts (`tiktok_viral`, `fast_test_45s`, `extract-shorts`).

    Enforces a **Cinema-First Stage Budget** so Shorts play like living documentary cinema
    (`>= 60%` routed to `editorial_scene_full` -> Phase 2 3D Parallax, `<= 40%` programmatic cards):
      - `hero_kinetic`: max `2` (Opening Hook + Final Punchline only)
      - `split_wipe`: max `1`
      - `gauge_barrier`: max `1`
      - `vector_prism`: max `2` (only when a clear numbered/multi-step list exists)
      - `evidence_highlighter`: max `1` (ONLY on clear rule/fact/study/quote, inside `<= 40%` cap)
      - Preserves strong visual variety (`>= 3` distinct stage types when script supports them)
    """
    stats = {
        "hero_kinetic": 0,
        "gauge_barrier": 0,
        "split_wipe": 0,
        "vector_prism": 0,
        "evidence_highlighter": 0,
        "broll_video": 0,
    }
    if not is_short_or_fast_test or not scenes:
        return stats

    total = len(scenes)
    prog_stages = ("hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism", "evidence_highlighter")
    stage_caps: Dict[str, int] = {
        "hero_kinetic": 2,
        "split_wipe": 1,
        "gauge_barrier": 1,
        "vector_prism": 2,
        "evidence_highlighter": 1,
    }
    if total >= 8:
        max_total_prog = min(5, max(3, int(math.floor(total * 0.40))))
    elif total >= 3:
        max_total_prog = max(3, int(math.floor(total * 0.50)))
    else:
        max_total_prog = total

    def _current_stage(sc_obj: Dict[str, Any]) -> str:
        ms_obj = sc_obj.get("motion_spec")
        if isinstance(ms_obj, dict):
            return str(ms_obj.get("stage_type") or "").strip().lower()
        return ""

    def _demote_to_editorial_full(sc_obj: Dict[str, Any]) -> None:
        sc_obj["visual_mode"] = "editorial_scene_full"
        sc_obj["collage_visual_mode"] = "editorial_scene_full"
        sc_obj.pop("cutout_url", None)
        sc_obj["motion_spec"] = {
            "stage_type": "editorial_scene_full",
            "carry_transition": "cut_on_motion",
            "pacing_class": "standard",
            "layout_contract": derive_layout_contract(
                float(sc_obj.get("focal_x") or 0.5),
                float(sc_obj.get("focal_y") or 0.45),
                "editorial_scene_full",
            ),
        }

    def _count_stage(stage_name: str) -> int:
        return sum(1 for s in scenes if isinstance(s, dict) and _current_stage(s) == stage_name)

    def _count_all_prog() -> int:
        return sum(1 for s in scenes if isinstance(s, dict) and _current_stage(s) in prog_stages)

    def _sanitize_comp_polarity(comp_obj: Dict[str, Any]) -> Dict[str, Any]:
        cleaned_c = dict(comp_obj)
        for k in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
            if isinstance(cleaned_c.get(k), str):
                cleaned_c[k] = _strip_polarity_symbols(cleaned_c[k])
        return classify_comparison_polarity(cleaned_c)

    def _sanitize_vp_nodes(ms_obj: Dict[str, Any]) -> Dict[str, Any]:
        out_ms = dict(ms_obj)
        if isinstance(out_ms.get("nodes"), list):
            new_nodes = []
            for n in out_ms["nodes"]:
                if isinstance(n, dict):
                    nn = dict(n)
                    if nn.get("label_ar"):
                        nn["label_ar"] = sanitize_arabic_card_phrase(str(nn["label_ar"]), max_words=5) or str(nn["label_ar"]).strip()
                    new_nodes.append(nn)
            out_ms["nodes"] = new_nodes
        return out_ms

    # 1) Normalize away void cutouts & stamps on Shorts; validate existing motion_spec
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        vm = str(sc.get("visual_mode") or "").strip().lower()
        if vm in ("cutout_prop", "integrated_cutout"):
            sc["visual_mode"] = "editorial_scene_full"
            sc["collage_visual_mode"] = "editorial_scene_full"
            sc.pop("cutout_url", None)
        sc["stamp_text"] = None
        sc.pop("stampText", None)

        existing_ms = sc.get("motion_spec") if isinstance(sc.get("motion_spec"), dict) else None
        if existing_ms and str(existing_ms.get("stage_type") or "").strip().lower() in prog_stages:
            ex_stage = str(existing_ms.get("stage_type") or "").strip().lower()
            if ex_stage == "split_wipe":
                comp_ok = _is_valid_short_comparison_data(sc.get("comparisonData"))
                if not comp_ok:
                    derived_comp = _derive_short_comparison_from_text(disp)
                    if derived_comp:
                        sc["comparisonData"] = derived_comp
                        comp_ok = True
                elif isinstance(sc.get("comparisonData"), dict):
                    sc["comparisonData"] = _sanitize_comp_polarity(sc["comparisonData"])
                if not comp_ok:
                    sc.pop("comparisonData", None)
                    if str(sc.get("template") or "").lower() == "split_contrast":
                        sc["template"] = "cutout_story"
                    _demote_to_editorial_full(sc)
                    continue
            norm_ms = validate_and_normalize_motion_spec(
                existing_ms,
                display_text=disp,
                visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                narrative_role=str(sc.get("emotion") or "setup"),
                focal_x=float(sc.get("focal_x") or 0.5),
                focal_y=float(sc.get("focal_y") or 0.45),
                estimated_duration_sec=float(sc.get("estimatedDurationSec") or 2.5),
            )
            if ex_stage == "vector_prism":
                norm_ms = _sanitize_vp_nodes(norm_ms)
                if existing_ms.get("active_index") is not None:
                    try:
                        norm_ms["active_index"] = max(0, int(existing_ms["active_index"]))
                    except Exception:
                        pass
            elif ex_stage == "gauge_barrier":
                if norm_ms.get("barrier_label_ar"):
                    norm_ms["barrier_label_ar"] = sanitize_arabic_card_phrase(
                        str(norm_ms["barrier_label_ar"]), max_words=4
                    )
                for gk in ("hookHeadline", "secondaryText"):
                    if isinstance(sc.get(gk), str) and sc[gk].strip():
                        san_g = sanitize_arabic_card_phrase(sc[gk], max_words=5)
                        if san_g:
                            sc[gk] = san_g
            elif ex_stage == "hero_kinetic":
                for hk in ("hookHeadline",):
                    if isinstance(sc.get(hk), str) and sc[hk].strip():
                        clean_hk = extract_complete_hero_kinetic_headline(sc[hk], max_words=7)
                        if clean_hk:
                            sc[hk] = clean_hk
            sc["motion_spec"] = norm_ms

    # 2) Pass A0: Reserve opening hook (idx 0) as `hero_kinetic` when punchy (2..7 words) so hook lands hard
    if isinstance(scenes[0], dict) and _current_stage(scenes[0]) not in prog_stages and _count_stage("hero_kinetic") < stage_caps["hero_kinetic"]:
        s0 = scenes[0]
        d0 = str(s0.get("display_text") or s0.get("displayText") or s0.get("narration") or "").strip()
        wc0 = len([t for t in d0.split() if _is_word_token(t)])
        pcts0 = _extract_grounded_percentages(d0)
        if 2 <= wc0 <= 7 and not pcts0:
            s0["motion_spec"] = validate_and_normalize_motion_spec(
                {
                    "stage_type": "hero_kinetic",
                    "carry_transition": "whip_rtl",
                    "pacing_class": "punch",
                },
                display_text=d0,
                visual_mode=str(s0.get("visual_mode") or "editorial_scene_full"),
                narrative_role="hook",
                focal_x=float(s0.get("focal_x") or 0.5),
                focal_y=float(s0.get("focal_y") or 0.45),
                estimated_duration_sec=float(s0.get("estimatedDurationSec") or 2.2),
            )

    # 2b) Pass A: Wire grounded semantic motion stages respecting Cinema-First per-stage caps!
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict) or _current_stage(sc) in prog_stages:
            continue
        if _count_all_prog() >= max_total_prog:
            break
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        wc = len([t for t in disp.split() if _is_word_token(t)])
        pcts = _extract_grounded_percentages(disp)
        has_comp = _is_valid_short_comparison_data(sc.get("comparisonData"))
        has_list = (
            (isinstance(sc.get("checklist_items"), list) and len(sc["checklist_items"]) >= 2)
            or (isinstance(sc.get("dossier_items"), list) and len(sc["dossier_items"]) >= 2)
            or (isinstance(sc.get("steps"), list) and len(sc["steps"]) >= 2)
        )
        est_dur = float(sc.get("estimatedDurationSec") or 2.5)
        fx = float(sc.get("focal_x") or 0.5)
        fy = float(sc.get("focal_y") or 0.45)

        if pcts and _count_stage("gauge_barrier") < stage_caps["gauge_barrier"]:
            init_p = pcts[0]
            final_p = pcts[1] if len(pcts) > 1 else init_p
            break_word = ""
            m_brk = re.search(r"(?:لكنك|تكتشف|وتكتشف|تصل|فتصل|ترتفع|تهدر|تضيع|يتجاوز|تتجاوز)\s+(\S+)", disp)
            if m_brk:
                break_word = m_brk.group(1).strip("،,.؛:!؟")
            raw_gb = validate_and_normalize_motion_spec(
                {
                    "stage_type": "gauge_barrier",
                    "initial_pct": init_p,
                    "final_pct": final_p,
                    "break_on_word": break_word,
                    "carry_transition": "dive_push",
                    "pacing_class": "standard",
                },
                display_text=disp,
                visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                focal_x=fx,
                focal_y=fy,
                estimated_duration_sec=est_dur,
            )
            if raw_gb.get("barrier_label_ar"):
                raw_gb["barrier_label_ar"] = sanitize_arabic_card_phrase(str(raw_gb["barrier_label_ar"]), max_words=4)
            for gk in ("hookHeadline", "secondaryText"):
                if isinstance(sc.get(gk), str) and sc[gk].strip():
                    san_g = sanitize_arabic_card_phrase(sc[gk], max_words=5)
                    if san_g:
                        sc[gk] = san_g
            sc["motion_spec"] = raw_gb
            if str(sc.get("template") or "").lower() == "stat_timeline":
                sc["template"] = "animated_data_visual"
        elif (has_list or _SHORT_MECHANISM_CUE_RE.search(disp)) and _count_stage("vector_prism") < stage_caps["vector_prism"]:
            nodes = _build_short_vector_nodes_from_scene(sc, disp)
            if len(nodes) >= 2:
                edges = [
                    {"from": nodes[ni]["id"], "to": nodes[ni + 1]["id"], "curve": 0.22 if ni % 2 == 0 else -0.22}
                    for ni in range(len(nodes) - 1)
                ]
                sc["motion_spec"] = _sanitize_vp_nodes(
                    validate_and_normalize_motion_spec(
                        {
                            "stage_type": "vector_prism",
                            "nodes": nodes,
                            "edges": edges,
                            "morph_from": "chain",
                            "morph_to": "shield",
                            "carry_transition": "paper_peel",
                            "pacing_class": "standard",
                        },
                        display_text=disp,
                        visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                        focal_x=fx,
                        focal_y=fy,
                        estimated_duration_sec=est_dur,
                    )
                )
                if str(sc.get("template") or "").lower() in ("pause_dossier", "practical"):
                    sc["template"] = "cutout_story"
        elif (has_comp or _SHORT_CONTRAST_CUE_RE.search(disp)) and _count_stage("split_wipe") < stage_caps["split_wipe"]:
            comp_obj = (
                _sanitize_comp_polarity(sc["comparisonData"])
                if has_comp and isinstance(sc.get("comparisonData"), dict)
                else _derive_short_comparison_from_text(disp)
            )
            if comp_obj:
                sc["comparisonData"] = comp_obj
                sc["template"] = "split_contrast"
                sc["motion_spec"] = validate_and_normalize_motion_spec(
                    {
                        "stage_type": "split_wipe",
                        "carry_transition": "tear_apart",
                        "pacing_class": "standard",
                    },
                    display_text=disp,
                    visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                    focal_x=fx,
                    focal_y=fy,
                    estimated_duration_sec=est_dur,
                )
        elif (
            idx > 0
            and idx < total - 1
            and _SHORT_EVIDENCE_CUE_RE.search(disp)
            and _count_stage("evidence_highlighter") < stage_caps["evidence_highlighter"]
        ):
            ev_lines = split_evidence_highlighter_lines(disp, max_lines=2)
            if ev_lines:
                ev_spec_in: Dict[str, Any] = {
                    "stage_type": "evidence_highlighter",
                    "lines": ev_lines,
                    "carry_transition": "paper_peel",
                    "pacing_class": "standard",
                }
                sc["motion_spec"] = validate_and_normalize_motion_spec(
                    ev_spec_in,
                    display_text=disp,
                    visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                    focal_x=fx,
                    focal_y=fy,
                    estimated_duration_sec=est_dur,
                )
                sc["evidence_highlighter"] = {"lines": ev_lines}
        elif (idx == 0 or idx == total - 1) and 2 <= wc <= 7 and _count_stage("hero_kinetic") < stage_caps["hero_kinetic"]:
            sc["motion_spec"] = validate_and_normalize_motion_spec(
                {
                    "stage_type": "hero_kinetic",
                    "carry_transition": "whip_rtl" if idx == 0 else "dive_push",
                    "pacing_class": "punch",
                },
                display_text=disp,
                visual_mode=str(sc.get("visual_mode") or "editorial_scene_full"),
                narrative_role="hook" if idx == 0 else "twist",
                focal_x=fx,
                focal_y=fy,
                estimated_duration_sec=est_dur,
            )

    # 3) Pass B: Guarantee >= 3 distinct programmatic stages when script supports them (within budget cap!)
    target_prog = min(max_total_prog, 3) if total >= 3 else total

    # Ensure at least one punchy `hero_kinetic` (prioritizing opening hook index 0 or final punchline)
    if _count_stage("hero_kinetic") == 0 and _count_all_prog() < max_total_prog:
        for cand_idx in [0, total - 1] + list(range(1, max(1, total - 1))):
            if cand_idx >= total or not isinstance(scenes[cand_idx], dict):
                continue
            sc_c = scenes[cand_idx]
            if _current_stage(sc_c) in prog_stages:
                continue
            d_c = str(sc_c.get("display_text") or sc_c.get("displayText") or sc_c.get("narration") or "").strip()
            wc_c = len([t for t in d_c.split() if _is_word_token(t)])
            if 2 <= wc_c <= 7:
                sc_c["motion_spec"] = validate_and_normalize_motion_spec(
                    {"stage_type": "hero_kinetic", "carry_transition": "whip_rtl", "pacing_class": "punch"},
                    display_text=d_c,
                    visual_mode=str(sc_c.get("visual_mode") or "editorial_scene_full"),
                    narrative_role="hook" if cand_idx == 0 else "twist",
                    estimated_duration_sec=float(sc_c.get("estimatedDurationSec") or 2.2),
                )
                break

    for cand_idx in range(1, total):
        if _count_all_prog() >= target_prog:
            break
        if not isinstance(scenes[cand_idx], dict) or _current_stage(scenes[cand_idx]) in prog_stages:
            continue
        sc_c = scenes[cand_idx]
        d_c = str(sc_c.get("display_text") or sc_c.get("displayText") or sc_c.get("narration") or "").strip()
        if _count_stage("vector_prism") == 0:
            nodes = _build_short_vector_nodes_from_scene(sc_c, d_c)
            if len(nodes) >= 2:
                edges = [{"from": nodes[ni]["id"], "to": nodes[ni + 1]["id"], "curve": 0.22 if ni % 2 == 0 else -0.22} for ni in range(len(nodes) - 1)]
                sc_c["motion_spec"] = _sanitize_vp_nodes(
                    validate_and_normalize_motion_spec(
                        {
                            "stage_type": "vector_prism",
                            "nodes": nodes,
                            "edges": edges,
                            "morph_from": "chain",
                            "morph_to": "shield",
                            "carry_transition": "paper_peel",
                            "pacing_class": "standard",
                        },
                        display_text=d_c,
                        visual_mode=str(sc_c.get("visual_mode") or "editorial_scene_full"),
                        estimated_duration_sec=float(sc_c.get("estimatedDurationSec") or 2.6),
                    )
                )
                continue
        if _count_stage("split_wipe") == 0:
            comp_obj = _derive_short_comparison_from_text(d_c)
            if comp_obj:
                sc_c["comparisonData"] = comp_obj
                sc_c["template"] = "split_contrast"
                sc_c["motion_spec"] = validate_and_normalize_motion_spec(
                    {"stage_type": "split_wipe", "carry_transition": "tear_apart", "pacing_class": "standard"},
                    display_text=d_c,
                    visual_mode=str(sc_c.get("visual_mode") or "editorial_scene_full"),
                    estimated_duration_sec=float(sc_c.get("estimatedDurationSec") or 2.6),
                )
                continue
        wc_c = len([t for t in d_c.split() if _is_word_token(t)])
        if cand_idx == total - 1 and 2 <= wc_c <= 7 and _count_stage("hero_kinetic") < stage_caps["hero_kinetic"]:
            sc_c["motion_spec"] = validate_and_normalize_motion_spec(
                {"stage_type": "hero_kinetic", "carry_transition": "dive_push", "pacing_class": "punch"},
                display_text=d_c,
                visual_mode=str(sc_c.get("visual_mode") or "editorial_scene_full"),
                estimated_duration_sec=float(sc_c.get("estimatedDurationSec") or 2.2),
            )

    # 3b) Final hard Cinema-First Budget Enforcement Pass:
    # Enforce per-stage caps FIRST (hero_kinetic <= 2 favoring 0 & last, split_wipe <= 1,
    # gauge_barrier <= 1, vector_prism <= 2), then enforce total programmatic cap <= max_total_prog!
    for st_name, cap_val in stage_caps.items():
        idxs = [i for i, s in enumerate(scenes) if isinstance(s, dict) and _current_stage(s) == st_name]
        if len(idxs) <= cap_val:
            continue
        if st_name == "hero_kinetic":
            # Strictly keep opening hook (0) and final punchline (total - 1) over middle beats
            keep_priority = sorted(idxs, key=lambda i: (0 if i == 0 else (1 if i == total - 1 else 2), i))
            drop_idxs = keep_priority[cap_val:]
        else:
            drop_idxs = idxs[cap_val:]
        for di in drop_idxs:
            _demote_to_editorial_full(scenes[di])

    # Total programmatic card budget cap (<= 40% on 12–15 beat Shorts, preserving >= 3 distinct types!)
    while _count_all_prog() > max_total_prog:
        prog_now = [i for i, s in enumerate(scenes) if isinstance(s, dict) and _current_stage(s) in prog_stages]
        if not prog_now:
            break
        stage_counts_now: Dict[str, int] = {}
        for i in prog_now:
            st = _current_stage(scenes[i])
            stage_counts_now[st] = stage_counts_now.get(st, 0) + 1
        # Prefer dropping duplicates first (especially middle hero_kinetic, then extra vector_prism),
        # never sacrificing the only instance of a distinct stage type when duplicates exist!
        def _drop_rank(i: int) -> Tuple[int, int, int]:
            st = _current_stage(scenes[i])
            is_dup = 0 if stage_counts_now.get(st, 0) > 1 else 1
            is_anchor = 1 if (st == "hero_kinetic" and i in (0, total - 1)) else 0
            type_pref = {
                "hero_kinetic": 0,
                "vector_prism": 1,
                "evidence_highlighter": 2,
                "split_wipe": 3,
                "gauge_barrier": 4,
            }.get(st, 0)
            return (is_dup, is_anchor, type_pref)

        drop_i = sorted(prog_now, key=_drop_rank)[0]
        _demote_to_editorial_full(scenes[drop_i])

    # 4) Pass C (Phase 2): Flux + 3D Parallax is primary! Cap stock `broll_video` to AT MOST 1 beat per Short
    # and demote any excess stock beats to `editorial_scene_full` (auto-upgraded to Phase 2 multiplane 3D).
    broll_indices = [
        i for i, s in enumerate(scenes)
        if isinstance(s, dict) and str(s.get("visual_mode") or "").lower() == "broll_video" and _current_stage(s) not in prog_stages
    ]
    max_short_broll = 1
    for extra_idx in broll_indices[max_short_broll:]:
        sc_ex = scenes[extra_idx]
        sc_ex["video_url"] = ""
        sc_ex.pop("video_url", None)
        sc_ex.pop("brollUrl", None)
        _demote_to_editorial_full(sc_ex)

    # 4b) Pass D: Progressive VectorPrism reveal capped at <= 2 beats (cinema-first!)
    vp_i = 0
    while vp_i < len(scenes):
        sc_vp = scenes[vp_i]
        if not isinstance(sc_vp, dict) or _current_stage(sc_vp) != "vector_prism":
            vp_i += 1
            continue
        vp_j = vp_i
        while vp_j < len(scenes) and isinstance(scenes[vp_j], dict) and _current_stage(scenes[vp_j]) == "vector_prism":
            vp_j += 1
        run_len = vp_j - vp_i
        if run_len == 1:
            ms_single = _sanitize_vp_nodes(dict(sc_vp.get("motion_spec") or {}))
            ms_single.pop("active_index", None)
            sc_vp["motion_spec"] = ms_single
        elif run_len >= 2:
            best_nodes = max(
                (
                    (scenes[k].get("motion_spec") or {}).get("nodes") or []
                    for k in range(vp_i, vp_j)
                ),
                key=lambda nl: len(nl) if isinstance(nl, list) else 0,
            )
            target_card_count = min(3, run_len)
            shared_nodes = (
                [
                    {**n, "label_ar": sanitize_arabic_card_phrase(str(n.get("label_ar") or ""), max_words=5) or str(n.get("label_ar") or "").strip()}
                    for n in list(best_nodes)[:target_card_count]
                    if isinstance(n, dict)
                ]
                if isinstance(best_nodes, list) and len(best_nodes) >= 2
                else []
            )
            max_vp_beats = min(2, max(1, len(shared_nodes))) if shared_nodes else min(2, run_len)
            shared_edges = [
                {"from": shared_nodes[ni]["id"], "to": shared_nodes[ni + 1]["id"], "curve": 0.22 if ni % 2 == 0 else -0.22}
                for ni in range(len(shared_nodes) - 1)
            ] if shared_nodes else []
            for offset in range(run_len):
                cur_idx = vp_i + offset
                cur_sc = scenes[cur_idx]
                if offset < max_vp_beats:
                    ms_cur = _sanitize_vp_nodes(dict(cur_sc.get("motion_spec") or {}))
                    if shared_nodes:
                        ms_cur["nodes"] = copy.deepcopy(shared_nodes)
                        ms_cur["edges"] = copy.deepcopy(shared_edges)
                    ms_cur["active_index"] = offset
                    ms_cur.pop("active_index_end", None)
                    cur_sc["motion_spec"] = ms_cur
                else:
                    _demote_to_editorial_full(cur_sc)
        vp_i = vp_j

    # 4c) Pass E: Enforce hard max static visual hold <= 3.5s on pre-prosody scenes
    # Keep split `_cut1` sub-beats on `editorial_scene_full` (reframed close/wide) so card ratio stays <= 40%!
    paced_scenes: List[Dict[str, Any]] = []
    for sc_p in scenes:
        if not isinstance(sc_p, dict):
            continue
        est_p = float(sc_p.get("estimatedDurationSec") or 0.0)
        st_p = _current_stage(sc_p)
        vm_p = str(sc_p.get("visual_mode") or "").lower()
        is_static_img = (st_p in ("", "editorial_scene_full", "parallax_25d")) and vm_p != "broll_video"
        if is_static_img and est_p > MAX_STATIC_VISUAL_HOLD_SEC:
            n_splits = max(2, math.ceil(est_p / MAX_STATIC_VISUAL_HOLD_SEC))
            disp_p = str(sc_p.get("display_text") or sc_p.get("displayText") or sc_p.get("narration") or "").strip()
            disp_toks = [t for t in disp_p.split() if t]
            spoken_p = str(sc_p.get("tts_text") or sc_p.get("narration_tashkeel") or sc_p.get("spokenText") or disp_p).strip()
            sp_toks = [t for t in spoken_p.split() if t]
            same_toks = len(disp_toks) == len(sp_toks) and len(disp_toks) > 0
            part_dur = round(est_p / n_splits, 2)
            base_fx = float(sc_p.get("focal_x") or 0.5)
            base_fy = float(sc_p.get("focal_y") or 0.45)
            for si in range(n_splits):
                sub = copy.deepcopy(sc_p)
                sub["id"] = str(sc_p.get("id") or "Scene") if si == 0 else f"{sc_p.get('id') or 'Scene'}_cut{si}"
                sub["estimatedDurationSec"] = part_dur
                if len(disp_toks) >= n_splits * 2:
                    # Prefer splitting at punctuation boundaries so clauses never lose opening verbs/nouns
                    punct_clauses = [
                        c.strip()
                        for c in re.split(r"(?<=[،؛.!؟—–])\s+", disp_p)
                        if c.strip()
                    ]
                    if len(punct_clauses) >= n_splits:
                        s_cl = round((si / n_splits) * len(punct_clauses))
                        e_cl = round(((si + 1) / n_splits) * len(punct_clauses))
                        sub_disp = " ".join(punct_clauses[s_cl:e_cl]).strip()
                    else:
                        s_idx = round((si / n_splits) * len(disp_toks))
                        e_idx = round(((si + 1) / n_splits) * len(disp_toks))
                        sub_disp = " ".join(disp_toks[s_idx:e_idx]).strip()
                    sub["display_text"] = sub_disp
                    sub["displayText"] = sub_disp
                    sub["narration"] = sub_disp
                    if same_toks:
                        sub_tok_len = len(sub_disp.split())
                        if len(punct_clauses) >= n_splits:
                            tok_before = len(" ".join(punct_clauses[: round((si / n_splits) * len(punct_clauses))]).split())
                            sub_sp = " ".join(sp_toks[tok_before : tok_before + sub_tok_len]).strip()
                        else:
                            s_idx = round((si / n_splits) * len(disp_toks))
                            e_idx = round(((si + 1) / n_splits) * len(disp_toks))
                            sub_sp = " ".join(sp_toks[s_idx:e_idx]).strip()
                        sub["tts_text"] = sub_sp
                        sub["narration_tashkeel"] = sub_sp
                        sub["spokenText"] = sub_sp
                if si > 0:
                    sub["camera_framing"] = "close" if si % 2 == 1 else "wide"
                    sub["shot_size"] = sub["camera_framing"]
                    sub["focal_x"] = round(min(0.72, max(0.28, base_fx + (0.12 if si % 2 == 1 else -0.10))), 3)
                    sub["focal_y"] = round(min(0.68, max(0.30, base_fy - 0.06)), 3)
                    sub["cut_in_reframe"] = True
                    _demote_to_editorial_full(sub)
                paced_scenes.append(sub)
        else:
            paced_scenes.append(sc_p)
    if len(paced_scenes) != len(scenes):
        scenes[:] = paced_scenes

    # 5) Populate default editorial_scene_full motion_spec on remaining image beats,
    # sanitize Short Flux prompts against English text-inducing props,
    # attach momentum cut chain & text_behind_subject gates, and count stats
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        for fp_key in ("flux_prompt", "literal_prop_prompt", "editorial_scene_prompt", "visual_prompt", "positive_prompt"):
            if isinstance(sc.get(fp_key), str) and sc[fp_key].strip():
                sc[fp_key] = sanitize_flux_anti_text_props(sc[fp_key], append_suffix=True)
        st = _current_stage(sc)
        if st in stats:
            stats[st] += 1
        elif str(sc.get("visual_mode") or "").lower() == "broll_video":
            stats["broll_video"] += 1
        elif not st:
            _demote_to_editorial_full(sc)
    assign_momentum_chain(scenes)
    assign_text_behind_subject(scenes, max_beats=2)
    assign_blender_hero_specs(scenes, is_short=is_short_or_fast_test)
    return stats


_BLENDER_ARCHETYPE_CAMERA_MAP: Dict[str, str] = {
    "obsidian_hourglass": "crane_orbit",
    "neural_synapse_core": "crane_orbit",
    "domino_chain_reaction": "low_tracking",
    "golden_scale_balance": "rack_focus_dolly",
    "monolith_data_pillars": "dolly_push",
    "labyrinth_vault_door": "portal_advance",
}

_BLENDER_ARCHETYPE_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "obsidian_hourglass": (
        "وقت", "الوقت", "تأجيل", "التأجيل", "تسويف", "التسويف", "دقيقة", "دقائق",
        "ثانية", "ثوان", "ساعة", "ساعات", "غدا", "غداً", "موعد", "أجل", "عمر",
        "مهلة", "فوات", "انتظار", "time", "clock", "hourglass", "procrastinat",
        "deadline", "urgent", "second", "minute", "delay",
    ),
    "neural_synapse_core": (
        "دماغ", "الدماغ", "عقل", "العقل", "مخ", "المخ", "دوبامين", "الدوبامين",
        "عادة", "العادة", "عادات", "تركيز", "التركيز", "نفسي", "نفسية", "تفكير",
        "التفكير", "قلق", "خلايا", "عصبي", "إدمان", "تشتت", "وعي", "ذاكرة",
        "brain", "dopamine", "neural", "synapse", "habit", "focus", "mind", "overthink",
    ),
    "domino_chain_reaction": (
        "تراكم", "التراكم", "سلسلة", "السلسلة", "دومينو", "زخم", "الزخم",
        "خطوة", "خطوات", "متتالية", "مضاعف", "استمرار", "الاستمرار", "تتابع",
        "يوميا", "يومياً", "انهيار", "انتشار", "عدوى", "compound", "chain",
        "domino", "momentum", "cascade", "effect", "snowball",
    ),
    "golden_scale_balance": (
        "قرار", "القرار", "اختيار", "الاختيار", "ميزان", "الميزان", "تحيز", "التحيز",
        "انحياز", "مال", "المال", "فلوس", "مخاطرة", "خسارة", "مكسب", "ربح",
        "تكلفة", "مقابل", "مقارنة", "ثمن", "وازن", "تضحية", "فرصة", "قيمة",
        "choice", "decision", "bias", "money", "risk", "reward", "balance", "scale", "cost",
    ),
    "monolith_data_pillars": (
        "%", "٪", "نسبة", "النسبة", "معدل", "إحصاء", "إحصائية", "رقم", "أرقام",
        "نمو", "النمو", "قفزة", "ضعف", "أضعاف", "مليون", "بالمئة", "بالمائة",
        "ارتفاع", "تراجع", "نتائج", "بيانات", "مقياس", "دراسة", "تحليل",
        "percent", "stat", "growth", "number", "metric", "data", "chart", "multiplier",
    ),
    "labyrinth_vault_door": (
        "فخ", "الفخ", "راحة", "الراحة", "منطقة الراحة", "خزنة", "باب", "الباب",
        "هروب", "سر", "السر", "خفي", "وهم", "الوهم", "سجن", "السجن", "قيد",
        "تحرر", "انفراج", "اختراق", "عزلة", "ظلام", "حقيقة", "اكتشاف",
        "vault", "trap", "comfort", "escape", "secret", "door", "breakthrough", "prison", "hidden",
    ),
}

_BLENDER_STAT_ASCII_RE = re.compile(r"^[0-9%xX+.,\-]{1,6}$")
_AR_INDIC_TO_ASCII = str.maketrans("٠١٢٣٤٥٦٧٨٩٪×", "0123456789%X")
_SPOKEN_STAT_MAP: Tuple[Tuple[str, str], ...] = (
    ("تسعين بالمئة", "90%"), ("تسعين بالمائة", "90%"),
    ("ثمانين بالمئة", "80%"), ("ثمانين بالمائة", "80%"),
    ("سبعين بالمئة", "70%"), ("سبعين بالمائة", "70%"),
    ("ستين بالمئة", "60%"), ("ستين بالمائة", "60%"),
    ("خمسين بالمئة", "50%"), ("خمسين بالمائة", "50%"),
    ("اربعين بالمئة", "40%"), ("أربعين بالمئة", "40%"),
    ("اربعين بالمائة", "40%"), ("أربعين بالمائة", "40%"),
    ("ثلاثين بالمئة", "30%"), ("ثلاثين بالمائة", "30%"),
    ("عشرين بالمئة", "20%"), ("عشرين بالمائة", "20%"),
    ("عشرة بالمئة", "10%"), ("عشرة بالمائة", "10%"),
    ("واحد بالمئة", "1%"), ("واحد بالمائة", "1%"),
    ("خمس ثوان", "5"), ("ثلاث أضعاف", "3X"), ("ثلاث اضعاف", "3X"),
    ("عشرة أضعاف", "10X"), ("عشرة اضعاف", "10X"),
)


def _extract_blender_ascii_hero_metric(text: str) -> Optional[str]:
    """Extract strictly ASCII numeric metric (`^[0-9%xX+.,\\-]{1,6}$`) for Blender 3D stat monument."""
    raw = str(text or "").strip()
    if not raw:
        return None
    norm = raw.translate(_AR_INDIC_TO_ASCII)
    # Prefer explicit percentage / multiplier tokens first
    for pat in (r"\b(\d{1,3}%)", r"\b(\d{1,2}[xX])\b", r"([+\-]?\d{1,3}(?:\.\d+)?%?)"):
        m = re.search(pat, norm)
        if m:
            cand = m.group(1).strip().upper() if "x" in m.group(1).lower() else m.group(1).strip()
            if _BLENDER_STAT_ASCII_RE.fullmatch(cand):
                return cand
    low = raw.lower()
    for phrase, token in _SPOKEN_STAT_MAP:
        if phrase in low and _BLENDER_STAT_ASCII_RE.fullmatch(token):
            return token
    return None


def _score_blender_archetypes(text: str, *, scene_idx: int) -> List[Tuple[int, str]]:
    """Rank all 6 Phase 3 documentary 3D archetypes semantically for a narration beat."""
    low = str(text or "").translate(_AR_INDIC_TO_ASCII).lower()
    archetype_order = list(_BLENDER_ARCHETYPE_KEYWORDS.keys())
    scored: List[Tuple[int, int, str]] = []
    for order_idx, arch in enumerate(archetype_order):
        score = 0
        for kw in _BLENDER_ARCHETYPE_KEYWORDS[arch]:
            kw_low = kw.lower()
            if kw_low in low:
                # Longer phrases & exact % markers carry stronger semantic weight
                score += 3 if (len(kw_low) >= 6 or kw_low in ("%", "٪")) else 2
        # Deterministic rotation tie-breaker so distinct beats diversify naturally
        tie = (order_idx + scene_idx) % len(archetype_order)
        scored.append((score, -tie, arch))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [(s, a) for s, _t, a in scored]


def assign_blender_hero_specs(
    scenes: List[Dict[str, Any]],
    script: Optional[Dict[str, Any]] = None,
    *,
    is_short: bool = True,
    max_shots: int = 2,
    timings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Plan 1–2 bespoke headless Blender 4.2 LTS Cycles CPU hero 3D shots per vertical Short.

    Prefers eligible `editorial_scene_full` beats between `1.8s` and `3.3s` and locks exact
    `beat_duration_sec` + 24fps `duration_frames = clamp(round(beat_duration_sec * 24), 44, 78)`.
    Runs in `0ms` during `Stage Draft` (ZERO rendering inside Draft!). Actual Cycles CPU
    rendering executes exclusively inside the CI `Render` job with automatic fallback to
    Phase 2 `DepthParallaxStage`.
    """
    if not scenes or not is_short or os.environ.get("ATHAR_ENABLE_BLENDER_3D", "1") == "0":
        return {"assigned": 0, "archetypes": []}

    prog_blocked = frozenset(
        {"hero_kinetic", "split_wipe", "gauge_barrier", "vector_prism", "evidence_highlighter", "archival_doc"}
    )
    total = len(scenes)
    cap = max(0, min(2, int(max_shots)))
    if cap == 0 or total < 4:
        return {"assigned": 0, "archetypes": []}

    timing_dur_by_id: Dict[str, float] = {}
    if isinstance(timings, dict) and isinstance(timings.get("scenes"), list):
        fps_t = float(timings.get("fps") or (script or {}).get("fps") or 30.0)
        for ts in timings["scenes"]:
            if isinstance(ts, dict) and ts.get("sceneId") and isinstance(ts.get("durationFrames"), (int, float)):
                timing_dur_by_id[str(ts["sceneId"])] = round(float(ts["durationFrames"]) / max(1.0, fps_t), 3)

    # Clear stale planned specs cleanly so re-runs stay 100% deterministic
    for sc in scenes:
        if isinstance(sc, dict):
            ex_b3 = sc.get("blender_3d")
            if isinstance(ex_b3, dict) and ex_b3.get("ready") is True and ex_b3.get("video_url"):
                continue
            sc.pop("blender_3d", None)

    def _scene_duration_sec(sc: Dict[str, Any]) -> float:
        sid = str(sc.get("id") or "")
        if sid and sid in timing_dur_by_id:
            return timing_dur_by_id[sid]
        return round(float(sc.get("estimatedDurationSec") or 2.8), 3)

    def _is_eligible_hero_slot(idx: int) -> bool:
        if idx <= 0 or idx >= total:
            return False
        sc = scenes[idx]
        if not isinstance(sc, dict):
            return False
        vm = str(sc.get("visual_mode") or sc.get("collage_visual_mode") or "").strip().lower()
        ms = sc.get("motion_spec") if isinstance(sc.get("motion_spec"), dict) else {}
        st = str(ms.get("stage_type") or sc.get("stage_type") or "").strip().lower()
        if st in prog_blocked or vm in ("broll_video", "archival_doc"):
            return False
        if vm and vm not in ("editorial_scene_full", "editorial_scene"):
            return False
        return True

    def _scene_text(sc: Dict[str, Any]) -> str:
        parts = [
            str(sc.get("display_text") or sc.get("displayText") or ""),
            str(sc.get("narration") or ""),
            str(sc.get("literal_prop_prompt") or ""),
            str(sc.get("visualPrompt") or ""),
            str(sc.get("visual_search_query_en") or ""),
        ]
        return " ".join(p for p in parts if p.strip())

    def _pick_slot(indices: Sequence[int], excluded: Set[int]) -> Optional[int]:
        preferred = [
            i for i in indices
            if i not in excluded and _is_eligible_hero_slot(i) and (1.8 <= _scene_duration_sec(scenes[i]) <= 3.3)
        ]
        if preferred:
            return preferred[0]
        fallback_slots = [i for i in indices if i not in excluded and _is_eligible_hero_slot(i)]
        return fallback_slots[0] if fallback_slots else None

    # Slot 1: first prime visual metaphor beat in index range 2..6 (preferring 1.8s..3.3s)
    chosen_indices: List[int] = []
    s1 = _pick_slot(range(2, min(7, total)), set())
    if s1 is not None:
        chosen_indices.append(s1)

    # Slot 2 (optional, only if total beats >= 10): climax/breakthrough beat in 8..total-2 (preferring 1.8s..3.3s)
    if cap >= 2 and total >= 10:
        s2 = _pick_slot(range(8, max(8, total - 1)), set(chosen_indices))
        if s2 is not None:
            chosen_indices.append(s2)

    script_slug = str((script or {}).get("slug") or (script or {}).get("title") or "athar").strip()
    used_archetypes: set[str] = set()
    assigned_archetypes: List[str] = []

    for slot_pos, idx in enumerate(chosen_indices[:cap]):
        sc = scenes[idx]
        combined_text = _scene_text(sc)
        ranked = _score_blender_archetypes(combined_text, scene_idx=idx)
        chosen_arch = "obsidian_hourglass"
        for _score, arch in ranked:
            if arch not in used_archetypes:
                chosen_arch = arch
                break
        used_archetypes.add(chosen_arch)
        assigned_archetypes.append(chosen_arch)

        beat_duration_sec = round(max(1.0, _scene_duration_sec(sc)), 3)
        dur_frames = max(44, min(78, int(round(beat_duration_sec * 24.0))))
        accent_raw = str(sc.get("collage_accent") or "").strip().lower()
        accent_palette = "obsidian_crimson" if accent_raw == "crimson" else ("obsidian_amber" if slot_pos == 1 else "obsidian_gold")
        seed = (sum(ord(ch) for ch in f"{script_slug}:{sc.get('id', idx)}:{chosen_arch}") * 31) % 9999 + 1
        hero_metric = (
            _extract_blender_ascii_hero_metric(combined_text)
            if chosen_arch == "monolith_data_pillars"
            else None
        )

        # Preserve existing Flux media_url & depth_3d 100% intact for Draft & instant fallback!
        sc["blender_3d"] = {
            "enabled": True,
            "ready": False,
            "archetype": chosen_arch,
            "seed": seed,
            "accent_palette": accent_palette,
            "hero_metric": hero_metric,
            "camera_style": _BLENDER_ARCHETYPE_CAMERA_MAP.get(chosen_arch, "crane_orbit"),
            "beat_duration_sec": beat_duration_sec,
            "duration_frames": dur_frames,
            "video_url": None,
        }

    return {"assigned": len(assigned_archetypes), "archetypes": assigned_archetypes}


def enforce_max_static_hold_pacing(
    script: Dict[str, Any],
    timings: Dict[str, Any],
    *,
    max_hold_sec: float = MAX_STATIC_VISUAL_HOLD_SEC,
) -> int:
    """Split any static editorial image beat exceeding `max_hold_sec` (default 3.5s) AFTER prosody alignment.

    Preserves exact contiguous timing bounds (`0 .. totalFrames`) and remaps word timings cleanly
    so zero audio/caption drift occurs and NO single static image holds for 6–8 seconds.
    Returns count of extra visual cut beats inserted.
    """
    scenes = script.get("scenes")
    t_scenes = timings.get("scenes")
    if not isinstance(scenes, list) or not isinstance(t_scenes, list) or not scenes or not t_scenes:
        return 0
    fps = max(1, int(timings.get("fps") or script.get("fps") or 30))
    max_frames = max(1, int(round(max_hold_sec * fps)))
    t_by_id = {str(ts.get("sceneId")): ts for ts in t_scenes if isinstance(ts, dict) and ts.get("sceneId")}
    all_words = timings.get("words") if isinstance(timings.get("words"), list) else []

    new_scenes: List[Dict[str, Any]] = []
    new_t_scenes: List[Dict[str, Any]] = []
    inserted = 0

    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or "")
        ts = t_by_id.get(sid)
        if not ts:
            new_scenes.append(sc)
            continue
        sf = int(ts.get("startFrame") or 0)
        ef = int(ts.get("endFrame") or (sf + int(ts.get("durationFrames") or 1)))
        dur_f = max(1, ef - sf)
        ms = sc.get("motion_spec") if isinstance(sc.get("motion_spec"), dict) else {}
        stage_type = str(ms.get("stage_type") or "").strip().lower()
        vm = str(sc.get("visual_mode") or "").strip().lower()
        is_static = (stage_type in ("", "editorial_scene_full", "parallax_25d")) and vm != "broll_video"

        if not is_static or dur_f <= max_frames:
            new_scenes.append(sc)
            new_t_scenes.append(ts)
            continue

        n_parts = max(2, math.ceil(dur_f / max_frames))
        sc_words = [w for w in all_words if isinstance(w, dict) and str(w.get("sceneId") or "") == sid]
        sc_words.sort(key=lambda w: int(w.get("startFrame") or 0))
        cuts: List[int] = [sf]
        for j in range(1, n_parts):
            target_f = int(round(sf + (dur_f * j) / n_parts))
            # Snap split cleanly to nearest inter-word gap, strongly preferring punctuation clause bounds
            if sc_words:
                best_f = target_f
                best_score = float(max_frames)
                punct_bonus = float(int(0.9 * fps))
                for wi in range(len(sc_words) - 1):
                    gap_f = int(sc_words[wi + 1].get("startFrame") or target_f)
                    if cuts[-1] + int(0.8 * fps) <= gap_f <= ef - int(0.8 * fps):
                        d = float(abs(gap_f - target_f))
                        prev_w = str(sc_words[wi].get("word") or "").strip()
                        if re.search(r"[،؛.!؟—–]\s*$", prev_w):
                            d -= punct_bonus
                        if d < best_score:
                            best_score = d
                            best_f = gap_f
                target_f = best_f
            cuts.append(max(cuts[-1] + 1, min(ef - (n_parts - j), target_f)))
        cuts.append(ef)

        base_fx = float(sc.get("focal_x") or 0.5)
        base_fy = float(sc.get("focal_y") or 0.45)
        disp_full = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        disp_toks = [t for t in disp_full.split() if t]

        for j in range(n_parts):
            psf, pef = cuts[j], cuts[j + 1]
            pdur = max(1, pef - psf)
            sub_id = sid if j == 0 else f"{sid}_cut{j}"
            sub_sc = copy.deepcopy(sc)
            sub_sc["id"] = sub_id
            sub_sc["estimatedDurationSec"] = round(pdur / fps, 2)
            part_words = [w for w in sc_words if psf <= int(w.get("startFrame") or 0) < pef]
            for pw in part_words:
                pw["sceneId"] = sub_id
            if part_words and len(part_words) >= 1 and len(sc_words) >= 2:
                sub_disp = " ".join(str(pw.get("word") or "").strip() for pw in part_words if str(pw.get("word") or "").strip())
                if sub_disp:
                    sub_sc["display_text"] = sub_disp
                    sub_sc["displayText"] = sub_disp
                    sub_sc["narration"] = sub_disp
            elif len(disp_toks) >= n_parts * 2:
                s_idx = round((j / n_parts) * len(disp_toks))
                e_idx = round(((j + 1) / n_parts) * len(disp_toks))
                sub_disp = " ".join(disp_toks[s_idx:e_idx]).strip()
                if sub_disp:
                    sub_sc["display_text"] = sub_disp
                    sub_sc["displayText"] = sub_disp
                    sub_sc["narration"] = sub_disp

            if j > 0:
                inserted += 1
                sub_sc["camera_framing"] = "close" if j % 2 == 1 else "wide"
                sub_sc["shot_size"] = sub_sc["camera_framing"]
                sub_sc["focal_x"] = round(min(0.72, max(0.28, base_fx + (0.12 if j % 2 == 1 else -0.10))), 3)
                sub_sc["focal_y"] = round(min(0.68, max(0.30, base_fy - 0.06)), 3)
                sub_sc["cut_in_reframe"] = True
                # Keep reframed split cuts as living visual shots (`editorial_scene_full`) so card budget stays <= 40%!
                sub_sc["motion_spec"] = {
                    "stage_type": "editorial_scene_full",
                    "carry_transition": "cut_on_motion",
                    "pacing_class": "standard",
                    "layout_contract": derive_layout_contract(sub_sc["focal_x"], sub_sc["focal_y"], "editorial_scene_full"),
                }
            new_scenes.append(sub_sc)
            new_t_scenes.append(
                {
                    **ts,
                    "sceneId": sub_id,
                    "startFrame": psf,
                    "endFrame": pef,
                    "durationFrames": pdur,
                    "startMs": int(round((psf / fps) * 1000.0)),
                    "endMs": int(round((pef / fps) * 1000.0)),
                }
            )

    if inserted > 0:
        script["scenes"] = new_scenes
        timings["scenes"] = new_t_scenes
    return inserted


def reindex_short_stations(scenes: List[Dict[str, Any]]) -> None:
    """Re-index `station_label` strictly sequentially (`المحطة 1`, `المحطة 2`, `المحطة 3`)
    across the scenes actually included in a Short, carrying forward the last valid label."""
    seq = 0
    last_body_norm = ""
    last_label = ""
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        raw = clean_label(str(sc.get("station_label") or sc.get("chapterTitle") or ""))
        body = re.sub(r"^المحطة\s*\d+\s*[:\-—–]?\s*", "", raw).strip()
        if not body:
            sc["station_label"] = last_label or "المحطة 1: الفخ"
            continue
        b_norm = normalize_arabic(body)
        if not last_label or b_norm != last_body_norm:
            seq += 1
            last_body_norm = b_norm
            last_label = f"المحطة {seq}: {body}"
        sc["station_label"] = last_label
        # Keep motion_beat station_label aligned too
        for beat in sc.get("motion_beats") or []:
            if isinstance(beat, dict):
                beat["station_label"] = last_label


_MASC_SUBJECT_CUE_RE = re.compile(
    r"(?:الطيار\s+الآلي|الدماغ|العقل|اللاوعي|اللاواعي|الوهم|الفخ|النظام|التفكير|السلوك|التحيز|الانحياز)"
)
_EVIDENCE_DANGLING_TAIL_WORDS: Set[str] = {
    "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "بأن", "كيف", "لماذا",
    "هل", "ما", "ماذا", "متى", "أين", "عندما", "بينما", "التي", "الذي", "الذين",
    "هذا", "هذه", "ذلك", "تلك", "مع", "قد", "كان", "كانت", "لم", "لن", "أو", "او", "أم", "ام",
    "ثم", "بل", "كما", "كل", "دون", "بعد", "قبل", "بين", "حتى", "عند", "إلا", "الا", "حين",
    "غير", "مثل", "نحو", "حول", "ضد", "لأن", "لان", "إذا", "اذا", "لو", "يسرق",
    "تسرق", "يهرب", "يكشف", "يجعل", "تجعلك", "يمنع", "يبدأ", "تبدأ",
}


def repair_arabic_title_grammar(title: str, topic_context: str = "") -> str:
    """Fix subject-verb gender slips in Arabic documentary titles (e.g. `الطيار الآلي: كيف تسرق قراراتك` -> `كيف يسرق قراراتك`)."""
    s = str(title or "").strip()
    if not s:
        return s
    ctx = f"{s} {topic_context}".strip()
    # When referring to masculine subjects like الطيار الآلي / الدماغ / العقل, fix feminine `كيف تسرق <noun>ك` -> `كيف يسرق <noun>ك`
    if _MASC_SUBJECT_CUE_RE.search(ctx):
        s = re.sub(
            r"(كيف|لماذا|هكذا)\s+تسرق\s+(قراراتك|وقتك|تركيزك|انتباهك|طاقتك|يومك|عقلك|عمرك|حياتك|أيامك)",
            r"\1 يسرق \2",
            s,
        )
        s = re.sub(
            r"(الطيار\s+الآلي[^:]{0,20}?)تسرق\s+(قراراتك|وقتك|تركيزك|انتباهك|طاقتك|يومك|عقلك|عمرك|حياتك)",
            r"\1يسرق \2",
            s,
        )
    s = pre_normalize_arabic_for_tts(s)
    return s


def ensure_complete_evidence_headline(raw_text: str, max_words: int = 5, fallback: str = "نقطة التحول") -> str:
    """Ensure Arabic evidence card items are complete 2–5 word phrases, never truncated mid-sentence."""
    cleaned = clean_label(str(raw_text or ""))
    cleaned = re.sub(r"^(?:هذا الكتاب يكشف|في الحقيقة|تخيل أن|تخيل ان)\s+", "", cleaned).strip()
    if not cleaned:
        return fallback
    clauses = [c.strip() for c in re.split(r"[،,.؛:!؟—–…]+", cleaned) if len(c.strip().split()) >= 2]
    for cl in clauses or [cleaned]:
        words = cl.split()
        end = min(max_words, len(words))
        # Do not sever a trailing Arabic negation particle/chain from the word it negates.
        while end < len(words) and normalize_arabic(words[end - 1]) in _ARABIC_NEGATION_NORMS and end < max_words + 2:
            end += 1
        cand = words[:end]
        while cand and cand[-1] in _EVIDENCE_DANGLING_TAIL_WORDS and normalize_arabic(cand[-1]) not in _ARABIC_NEGATION_NORMS:
            cand.pop()
        if cand and normalize_arabic(cand[-1]) in _ARABIC_NEGATION_NORMS:
            while cand and normalize_arabic(cand[-1]) in _ARABIC_NEGATION_NORMS:
                cand.pop()
        if len(cand) >= 2:
            return " ".join(cand)
        if len(words) <= 8:
            trimmed = list(words)
            while trimmed and trimmed[-1] in _EVIDENCE_DANGLING_TAIL_WORDS:
                trimmed.pop()
            if len(trimmed) >= 2:
                return " ".join(trimmed)
    return fallback


def _is_highlight_stop_word(token: str) -> bool:
    clean = re.sub(r"""[.,،؛:!؟"'«»()\-—–…\[\]{}]""", "", strip_diacritics(str(token or ""))).strip()
    if not clean:
        return True
    if re.search(r"\d", clean):
        return False
    norm = normalize_arabic(clean)
    if not norm or len(norm) < 2:
        return True
    if clean in ARABIC_NEGATION_WORDS or norm in _ARABIC_NEGATION_NORMS:
        return False
    stop_norms = {normalize_arabic(w) for w in HIGHLIGHT_STOP_WORDS_RAW}
    if clean in HIGHLIGHT_STOP_WORDS_RAW or norm in stop_norms:
        return True
    return False


def format_complete_station_label(chapter_num: int, raw_title: str, explicit_station: str = "") -> str:
    """Return a crisp, complete 2-4 word Arabic station pill label — NEVER sliced mid-phrase."""
    fallback = f"المحطة {chapter_num}: {STATION_LABELS_FALLBACK[(chapter_num - 1) % len(STATION_LABELS_FALLBACK)]}"

    def _clean_phrase(raw_p: str) -> str:
        s = clean_label(raw_p)
        s = re.sub(r"^المحطة\s*\d+\s*[:\-—–]?\s*", "", s).strip()
        # Drop leading question words that turn a pill into a broken half-question
        s = re.sub(r"^(?:كيف|لماذا|ماذا|هل|متى)\s+", "", s).strip()
        toks = [t for t in s.split() if t]
        if not toks:
            return ""
        # Keep up to 4 complete words without truncating incomplete verb/construct phrases
        if len(toks) > 4:
            return ""
        while toks and (toks[-1] in _DANGLING_STATION_END_WORDS or _is_highlight_stop_word(toks[-1])):
            toks.pop()
        if not toks:
            return ""
        if len(toks) == 1 and toks[0] in _DANGLING_STATION_END_WORDS:
            return ""
        return " ".join(toks)

    exp_body = _clean_phrase(explicit_station) if explicit_station else ""
    if exp_body:
        # Also preserve custom prefix if non-empty & already valid complete phrase
        exp_clean = clean_label(explicit_station)
        if exp_clean.startswith("المحطة") and len(exp_clean.split()) <= 6:
            last_tok = exp_clean.split()[-1]
            if last_tok not in _DANGLING_STATION_END_WORDS and not _is_highlight_stop_word(last_tok):
                return f"المحطة {chapter_num}: {exp_body}"
        return f"المحطة {chapter_num}: {exp_body}"

    ch_body = _clean_phrase(raw_title)
    if ch_body:
        return f"المحطة {chapter_num}: {ch_body}"
    return fallback


_AR_SPOKEN_ONES_VAL: Dict[str, int] = {
    "واحد": 1, "واحده": 1, "اثنان": 2, "اثنين": 2, "ثلاثه": 3, "ثلاث": 3,
    "اربعه": 4, "اربع": 4, "خمسه": 5, "خمس": 5, "سته": 6, "ست": 6,
    "سبعه": 7, "سبع": 7, "ثمانيه": 8, "ثماني": 8, "تسعه": 9, "تسع": 9,
}
_AR_SPOKEN_TEENS_VAL: Dict[str, int] = {
    "عشره": 10, "عشر": 10,
    "احد عشر": 11, "احدى عشره": 11, "اثنا عشر": 12, "اثنتا عشره": 12,
    "ثلاثه عشر": 13, "اربعه عشر": 14, "خمسه عشر": 15,
    "سته عشر": 16, "سبعه عشر": 17, "ثمانيه عشر": 18, "تسعه عشر": 19,
}
_AR_SPOKEN_TENS_VAL: Dict[str, int] = {
    "عشرون": 20, "عشرين": 20, "ثلاثون": 30, "ثلاثين": 30,
    "اربعون": 40, "اربعين": 40, "خمسون": 50, "خمسين": 50,
    "ستون": 60, "ستين": 60, "سبعون": 70, "سبعين": 70,
    "ثمانون": 80, "ثمانين": 80, "تسعون": 90, "تسعين": 90,
}
_AR_SPOKEN_HUNDREDS_VAL: Dict[str, int] = {
    "مئه": 100, "مائه": 100, "مئتان": 200, "مئتين": 200, "مائتان": 200, "مائتين": 200,
    "ثلاثمئه": 300, "ثلاثمائه": 300, "اربعمئه": 400, "اربعمائه": 400,
    "خمسمئه": 500, "خمسمائه": 500, "ستمئه": 600, "ستمائه": 600,
    "سبعمئه": 700, "سبعمائه": 700, "ثمانمئه": 800, "ثمانمائه": 800,
    "تسعمئه": 900, "تسعمائه": 900,
}
_SCIENTIFIC_STUDY_OR_BOOK_RE = re.compile(
    r"(?:دراس[ةه]|بحث|ابحاث|تجرب[ةه]|جامع[ةه]|باحث|عالم|دكتور|كتاب|مؤلف|تاليف|بحسب|وفقا\s+ل|اثبتت|كشفت\s+دراس|في\s+كتاب)"
)
_UNGROUNDED_SOURCE_STAMP_RE = re.compile(
    r"(?:المصدر\s+العلمي|مرجع\s+علمي|دراس[ةه]\s+علمي[ةه]|بحث\s+علمي|مصدر\s+موثق)"
)
_TOPIC_ALLOWS_RIYAL_RE = re.compile(
    r"(?:السعودي|سعودي|الرياض|قطر|الدوحة|عمان|اليمن|خليج|ريال\s+سعودي|ريال\s+قطري|ريال\s+عماني|saudi|qatar|oman|yemen)",
    re.IGNORECASE,
)
_TOPIC_ALLOWS_DIRHAM_RE = re.compile(
    r"(?:الإمارات|الامارات|إماراتي|دبي|أبوظبي|المغرب|مغربي|درهم\s+إماراتي|درهم\s+مغربي|uae|dubai|morocco)",
    re.IGNORECASE,
)
_TOPIC_ALLOWS_POUND_RE = re.compile(
    r"(?:مصر|مصري|القاهرة|بريطانيا|لندن|إسترليني|استرليني|بارينجز|barings|egypt|cairo|britain|uk|sterling|london)",
    re.IGNORECASE,
)


def is_number_grounded_in_text(value: Any, spoken_text: str) -> bool:
    """Return True strictly when `value` appears literally as digits or Arabic number word in `spoken_text`."""
    try:
        num = float(value)
    except Exception:
        return False
    if not math.isfinite(num) or num == 0:
        return False
    raw = str(spoken_text or "").strip()
    if not raw:
        return False
    ascii_txt = raw.translate(ARABIC_INDIC_TRANS).replace("٪", "%").replace(",", "")
    abs_val = abs(num)
    num_str = str(int(abs_val)) if abs_val.is_integer() else str(abs_val)
    if re.search(rf"(?:^|[^0-9]){re.escape(num_str)}(?:[^0-9]|$)", ascii_txt):
        return True
    pct_hit = extract_arabic_spoken_percentage(raw)
    if pct_hit and abs(float(pct_hit["value"]) - abs_val) < 0.01:
        return True
    if not abs_val.is_integer():
        return False
    target = int(abs_val)
    norm = re.sub(r"[أإآ]", "ا", strip_diacritics(raw)).replace("ة", "ه")
    norm = re.sub(r"""[.,،؛:!؟"'«»()\-—–…]""", " ", norm)
    toks = [
        re.sub(r"^(?:ب|ل|ك|و|ف)(?=(?:مئ|مائ|ثلاث|اربع|خمس|ست|سبع|ثمان|تسع|عشر|واحد|اثن))", "", t)
        for t in norm.split()
        if t
    ]
    if target == 1000 and "الف" in toks:
        return True
    if target == 1_000_000 and "مليون" in toks:
        return True
    if target == 1_000_000_000 and "مليار" in toks:
        return True
    for i, t in enumerate(toks):
        if _AR_SPOKEN_HUNDREDS_VAL.get(t) == target or _AR_SPOKEN_TENS_VAL.get(t) == target or _AR_SPOKEN_ONES_VAL.get(t) == target or _AR_SPOKEN_TEENS_VAL.get(t) == target:
            return True
        if i + 1 < len(toks):
            pair = f"{t} {toks[i + 1]}"
            if _AR_SPOKEN_TEENS_VAL.get(pair) == target:
                return True
            p1 = _AR_SPOKEN_ONES_VAL.get(t)
            p2 = _AR_SPOKEN_TENS_VAL.get(toks[i + 1])
            if p1 is not None and p2 is not None and p1 + p2 == target:
                return True
    return False


def is_citation_or_book_grounded(label: Any, spoken_text: str) -> bool:
    """Reject `المصدر العلمي` or unmentioned book titles unless narration cites a scientific study or book."""
    clean = str(label or "").strip()
    if not clean:
        return False
    norm_spoken = re.sub(r"[أإآ]", "ا", strip_diacritics(str(spoken_text or ""))).replace("ة", "ه")
    if re.fullmatch(r"(?:ملف\s+أثر(?:\s+الأرشيفي)?|وثيقة\s+ملف\s+أثر|أرشيف\s+موثق)", clean):
        return True
    if _UNGROUNDED_SOURCE_STAMP_RE.search(clean):
        return bool(_SCIENTIFIC_STUDY_OR_BOOK_RE.search(norm_spoken))
    if re.match(r"^(?:المحطة\s*\d+|أرشيف|سجل)", clean):
        return True
    return bool(_SCIENTIFIC_STUDY_OR_BOOK_RE.search(norm_spoken))


def normalize_regional_currency(text: str, topic_context: str = "") -> str:
    """Replace regional currencies (ريال/درهم/جنيه) with pan-Arab دولار unless topic is country-specific."""
    s = str(text or "")
    if not s:
        return s
    ctx = str(topic_context or "")
    if not _TOPIC_ALLOWS_RIYAL_RE.search(ctx):
        s = re.sub(r"(?<![\u0621-\u064A])ريال(?:اً|ا|ٍ|ٌ|َ|ُ|ِ)?(?![\u0621-\u064A])", "دولار", s)
        s = re.sub(r"(?<![\u0621-\u064A])ريالات(?![\u0621-\u064A])", "دولارات", s)
    if not _TOPIC_ALLOWS_DIRHAM_RE.search(ctx):
        s = re.sub(r"(?<![\u0621-\u064A])درهم(?:اً|ا|ٍ|ٌ|َ|ُ|ِ)?(?![\u0621-\u064A])", "دولار", s)
        s = re.sub(r"(?<![\u0621-\u064A])دراهم(?![\u0621-\u064A])", "دولارات", s)
    if not _TOPIC_ALLOWS_POUND_RE.search(ctx):
        s = re.sub(r"(?<![\u0621-\u064A])جنيه(?:اً|ا|ٍ|ٌ|َ|ُ|ِ)?(?![\u0621-\u064A])", "دولار", s)
        s = re.sub(r"(?<![\u0621-\u064A])جنيهات(?![\u0621-\u064A])", "دولارات", s)
    return s


def strip_final_case_endings(text: str) -> str:
    """Strip ALL Arabic tanween (ً ٌ ٍ) and ALL final-letter harakat (َ ُ ِ ْ) on EVERY word,
    preserving ONLY shadda (ّ) and internal vowel marks on non-final letters where needed.
    """
    if not text:
        return ""
    tokens = str(text).split()
    out: List[str] = []
    for tok in tokens:
        m = re.match(r"^(.*?)([،,.:؛!؟?…—–\"'«»()]*)$", tok)
        if not m:
            out.append(tok)
            continue
        core, trail = m.group(1), m.group(2)
        if core and re.search(r"[\u0621-\u064A]", core):
            core = re.sub(r"[\u064B\u064C\u064D]+", "", core)
            core = re.sub(r"[\u064E\u064F\u0650\u0652]*(\u0651)[\u064E\u064F\u0650\u0652]*$", r"\1", core)
            core = re.sub(r"[\u064E\u064F\u0650\u0652]+$", "", core)
            core = re.sub(r"([\u0621-\u064A])[\u064E\u064F\u0650](\u0647)$", r"\1\2", core)
        out.append(f"{core}{trail}")
    return " ".join(out)


def split_closing_question_from_doc_scene(scenes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Ensure closing rhetorical questions (`؟`) NEVER stay trapped inside `ArchivalDocStage` / `peak_quote`."""
    if not scenes:
        return scenes
    out = list(scenes)
    last = out[-1]
    if not isinstance(last, dict):
        return out
    tpl = str(last.get("template") or "").strip().lower()
    arch = str(last.get("archetype") or "").strip().lower()
    if tpl not in ("peak_quote", "document_highlighter", "archival_doc") and arch not in ("peak_quote", "author-quote"):
        return out
    disp = str(last.get("display_text") or last.get("displayText") or last.get("narration") or "").strip()
    m = re.match(
        r"^(.{8,}?)(?:[\s.!…—–،؛]+)((?:[وف]?(?:هل|لماذا|ماذا|كيف|من|أين|متى)|أتعتقد|أتظن|أليست|أليس|أترى|ترى)\s+[^؟?]{5,}[؟?])$",
        disp,
    )
    if not m:
        # Pure closing question scene: convert directly out of peak_quote/archival_doc into visual cutout beat!
        if disp.endswith(("؟", "?")):
            last_copy = dict(last)
            last_copy["template"] = "cutout_story"
            last_copy["archetype"] = "twist-card"
            last_copy.pop("quoteText", None)
            last_copy["is_closing_question"] = True
            last_copy["visual_mode"] = "cutout_prop"
            last_copy["collage_accent"] = "crimson"
            out[-1] = last_copy
        return out
    quote_part, q_part = m.group(1).strip(), m.group(2).strip()
    spoken = str(last.get("narration_tashkeel") or last.get("spokenText") or disp).strip()
    ms = re.match(
        r"^(.{8,}?)(?:[\s.!…—–،؛]+)((?:[وف]?(?:هل|لماذا|ماذا|كيف|من|أين|متى)|أتعتقد|أتظن|أليست|أليس|أترى|ترى)\s+[^؟?]{5,}[؟?])$",
        spoken,
    )
    sp_quote, sp_q = (ms.group(1).strip(), ms.group(2).strip()) if ms else (quote_part, q_part)
    last_copy = dict(last)
    last_copy["narration"] = quote_part
    last_copy["displayText"] = quote_part
    last_copy["display_text"] = quote_part
    last_copy["quoteText"] = quote_part
    last_copy["narration_tashkeel"] = sp_quote
    last_copy["spokenText"] = sp_quote
    last_copy["tts_text"] = sp_quote
    last_copy["estimatedDurationSec"] = max(1.8, min(3.8, float(last.get("estimatedDurationSec") or 4.0) - 2.0))

    q_scene = dict(last)
    q_scene["id"] = f"Scene{len(out) + 1:02d}"
    q_scene["template"] = "cutout_story"
    q_scene["archetype"] = "twist-card"
    q_scene.pop("quoteText", None)
    q_scene["narration"] = q_part
    q_scene["displayText"] = q_part
    q_scene["display_text"] = q_part
    q_scene["narration_tashkeel"] = sp_q
    q_scene["spokenText"] = sp_q
    q_scene["tts_text"] = sp_q
    q_scene["stamp_text"] = "فخ"
    q_scene["stampText"] = "فخ"
    q_scene["collage_accent"] = "crimson"
    q_scene["is_closing_question"] = True
    q_scene["estimatedDurationSec"] = 2.0
    q_scene["visual_mode"] = "cutout_prop"
    # Ensure split closing question beat receives its OWN fresh Flux/Pixabay asset instead of reusing quote media
    # (5D tags remain preserved; empty Arabic-only split beats are synthesized on-the-fly by Gemini in asset_guard.)
    for mk in (
        "video_url", "videoUrl", "brollUrl", "backgroundVideo",
        "media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage",
        "cutout_url", "bg_blur_url", "source_provider", "asset_id",
        "literal_prop_prompt", "flux_prompt", "editorial_scene_prompt", "visual_prompt", "positive_prompt",
        "broll_query", "motion_beats",
    ):
        q_scene.pop(mk, None)
    out[-1] = last_copy
    out.append(q_scene)
    return out


def sanitize_metric_unit(metric_obj: Dict[str, Any], display_text: str) -> Dict[str, Any]:
    """Never blindly append `%` unless the script explicitly says `%`, `بالمئة`, or `في المئة`."""
    out = dict(metric_obj)
    txt = strip_diacritics(str(display_text or ""))
    has_explicit_pct = bool(re.search(r"(?:[%٪]|بالمئة|في\s+المئة)", txt))
    suffix = str(out.get("suffix") or "").strip()

    # Find matching explicit unit in display_text around the target number if present
    val = out.get("value") if "value" in out else out.get("to")
    matched_unit = ""
    val_has_pct = False
    if val is not None:
        try:
            num_str = str(int(val)) if float(val).is_integer() else str(val)
        except Exception:
            num_str = str(val)
        for m in _AR_UNIT_PATTERN.finditer(txt):
            m_num = m.group(1).replace(",", ".")
            if m_num == num_str:
                raw_u = m.group(2).strip()
                if raw_u in ("%", "٪") or "المئة" in raw_u:
                    val_has_pct = True
                else:
                    matched_unit = raw_u
                break

    if suffix in ("%", "٪"):
        if not (val_has_pct or (has_explicit_pct and not matched_unit)):
            out["suffix"] = ""
            if matched_unit and not out.get("unitLabel") and not out.get("label"):
                if "value" in out:
                    out["unitLabel"] = matched_unit
                else:
                    out["label"] = matched_unit
    elif matched_unit:
        if "value" in out and not out.get("unitLabel"):
            out["unitLabel"] = matched_unit
        elif "to" in out and not out.get("label"):
            out["label"] = matched_unit
    return out


def sanitize_broll_query(raw_query: Any, scene_idx: int = 0, used_queries: Optional[Set[str]] = None) -> str:
    """Return a concise 2-4 word concrete English query for Pixabay Video API.

    ZERO canned fallback B-roll pools — strips abstract terms and returns `""` if insufficient.
    """
    _ = scene_idx
    cleaned = re.sub(r"[^A-Za-z0-9\s]", " ", str(raw_query or "")).strip()
    tokens = [
        w.lower()
        for w in cleaned.split()
        if len(w) > 2 and w.lower() not in BANNED_BROLL_ABSTRACT_WORDS
    ]
    cand = " ".join(tokens[:4]).strip()
    if len(cand.split()) < 2:
        return ""
    if used_queries is not None:
        used_queries.add(cand)
    return cand


def sanitize_literal_prop_prompt(
    raw_prompt: Any,
    fallback_idx: int = 0,
    *,
    is_editorial: bool = False,
    spoken_text: str = "",
) -> str:
    """Ensure a clean POSITIVE single-subject prompt (zero negative lists, silhouettes, cartoons, clichés, or canned arrays)."""
    _ = (fallback_idx, is_editorial)
    cleaned = sanitize_positive_prompt(strip_negative_phrases_for_flux(str(raw_prompt or "").strip()))
    if is_banned_vague_dark_prompt(cleaned):
        return ""
    if is_banned_antique_cliche_prompt(cleaned, spoken_text):
        cleaned = strip_or_replace_antique_cliche_prompt(cleaned, spoken_text, 0)
    if is_banned_cartoon_style_prompt(cleaned):
        cleaned = sanitize_flux_style_prompt(cleaned, 0, spoken_text=spoken_text)
    cleaned = re.sub(r"\b(?:with\s+text|text|letters|words|caption|title|label|logo|watermark|typography|quote)\b", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"[^A-Za-z0-9\s,\-']", " ", cleaned)
    words = [
        w
        for w in re.sub(r"\s+", " ", cleaned).strip().split()
        if w.lower().strip(",-'") not in BANNED_BROLL_ABSTRACT_WORDS or len(w) > 12
    ]
    cand = sanitize_positive_prompt(" ".join(words).strip(" ,-"))
    if (
        len(cand.split()) < 3
        or is_banned_vague_dark_prompt(cand)
        or is_banned_cartoon_style_prompt(cand)
        or is_banned_antique_cliche_prompt(cand, spoken_text)
    ):
        return ""
    return cand


STAMP_MAX_WORDS = 2
STAMP_MAX_CHARS = 14


def _is_explicitly_spoken_in_beat(phrase: str, spoken_text: str) -> bool:
    p_norm = normalize_arabic(strip_diacritics(re.sub(r"[،,.؛:!؟\"'«»()\-—–…]+", " ", str(phrase or ""))))
    s_norm = normalize_arabic(strip_diacritics(re.sub(r"[،,.؛:!؟\"'«»()\-—–…]+", " ", str(spoken_text or ""))))
    p_toks = [t for t in p_norm.split() if len(t) >= 2]
    if not p_toks or not s_norm:
        return False
    return p_norm in s_norm or all(t in s_norm.split() for t in p_toks)


def sanitize_stamp_text(
    raw_stamp: Any,
    spoken_text: str = "",
    *,
    book_title_ar: str = "",
) -> Optional[str]:
    """Enforce stamp text <= 2 words (<= 14 chars) and reject any unspoken book title or ungrounded citation."""
    if raw_stamp is None:
        return None
    cleaned = strip_diacritics(clean_label(str(raw_stamp))).strip()
    if not cleaned:
        return None
    # Strictly reject robotic meta-filler stamps (e.g. `ملف 64`, `سجل التحقيق`, `القاعدة الميدانية`)
    if BANNED_META_FILLER_RE.search(cleaned):
        return None
    # Reject ungrounded scientific source labels
    if _UNGROUNDED_SOURCE_STAMP_RE.search(cleaned) and not is_citation_or_book_grounded(cleaned, spoken_text):
        return None
    # Strictly reject book titles (exact, substring, or overlapping with book_title_ar) not explicitly spoken in this beat
    if book_title_ar:
        bt_norm = normalize_arabic(strip_diacritics(re.sub(r"[،,.؛:!؟\"'«»()\-—–…]+", " ", str(book_title_ar))))
        st_norm = normalize_arabic(strip_diacritics(re.sub(r"[،,.؛:!؟\"'«»()\-—–…]+", " ", cleaned)))
        bt_toks = {t for t in bt_norm.split() if len(t) >= 3}
        st_toks = {t for t in st_norm.split() if len(t) >= 3}
        looks_like_book = bool(st_norm and bt_norm and (st_norm == bt_norm or st_norm in bt_norm or bt_norm in st_norm or (st_toks and st_toks.issubset(bt_toks))))
        if looks_like_book and not _is_explicitly_spoken_in_beat(cleaned, spoken_text):
            return None
    # Hard length cap: <= 2 words AND <= 14 chars
    words = [w for w in cleaned.split() if w]
    if len(words) > STAMP_MAX_WORDS or len(cleaned) > STAMP_MAX_CHARS:
        return None
    return cleaned


def pick_dramatic_stamp(
    display_text: str,
    raw_stamp: Any = None,
    *,
    emotion: str = "",
    book_title_ar: str = "",
) -> Optional[str]:
    """Return an optional short <= 2 word (<= 14 char) Arabic stamp when narratively dramatic, else None.
    Strictly bans ungrounded `المصدر العلمي` / unspoken book-title stamps.
    """
    cleaned_raw = sanitize_stamp_text(raw_stamp, display_text, book_title_ar=book_title_ar)
    if cleaned_raw:
        if any(cleaned_raw == st or st in cleaned_raw for st in ALLOWED_SHORT_STAMPS):
            return cleaned_raw
    text = strip_diacritics(str(display_text or ""))
    for pat, stamp in DRAMATIC_STAMP_RULES:
        if pat.search(text):
            return stamp
    if str(emotion or "").lower() in ("tension", "shock", "twist"):
        return "فخ"
    return None


def _pick_beat_highlight_words(spoken_or_display: str, candidates: Any = None, *, is_doc_or_quote: bool = False) -> List[str]:
    """Select exact high-signal Arabic content words (strictly banning pronouns/prepositions/stop-words).

    On doc/quote beats, preserves ALL valid non-stop-word `highlight_words` so the highlighter
    sweeps smoothly across every target word instead of stalling after word #3.
    """
    base = strip_diacritics(str(spoken_or_display or ""))
    picked = pick_highlight_words(base, candidates, max_words=(12 if is_doc_or_quote else 6))
    out = [w for w in picked if w and w in base and not _is_highlight_stop_word(w)]
    if not out:
        raw_toks = [
            re.sub(r"""[.,،؛:!؟"'«»()\-—–…“”]""", "", t).strip()
            for t in base.split()
        ]
        out = [t for t in raw_toks if len(t) >= 3 and not _is_highlight_stop_word(t)][:3]
    return out[:12] if is_doc_or_quote else out[:3]


_PLACEHOLDER_ASSET_PROMPT_RE = re.compile(
    r"concrete\s+human-situation\s+visual\s+metaphor\s+matching\s+the\s+exact\s+arabic\s+sentence",
    re.IGNORECASE,
)


def _is_existing_local_public_asset(ref: str, slug: str, public_dir: Path = Path("public")) -> bool:
    clean = str(ref or "").strip().replace("\\", "/")
    if not clean:
        return False
    if clean.lower().startswith(("http://", "https://", "data:", "blob:")):
        return True
    rel = clean.lstrip("/")
    if rel.startswith("public/"):
        rel = rel[len("public/"):]
    if (public_dir / rel).is_file():
        return True
    if "/" not in rel and slug and (public_dir / "assets" / slug / rel).is_file():
        return True
    return False


def _strip_hallucinated_local_asset_refs(
    scene: Dict[str, Any],
    slug: str,
    public_dir: Path = Path("public"),
) -> int:
    """Remove non-existent LLM-hallucinated local filenames (e.g. `street-queue-scene.png`,
    `joining-queue.png`) BEFORE asset acquisition so `[media-verify]` never sees ghost paths.
    Salvages any real concrete English `prompt` onto `literal_prop_prompt` if currently empty.
    """
    removed = 0
    raw_assets = scene.get("assets")
    if isinstance(raw_assets, list):
        kept_assets: List[Dict[str, Any]] = []
        for entry in raw_assets:
            if isinstance(entry, str):
                if _is_existing_local_public_asset(entry, slug, public_dir):
                    kept_assets.append({"filename": Path(entry).name, "localPath": entry})
                else:
                    removed += 1
                continue
            if not isinstance(entry, dict):
                removed += 1
                continue
            e_prompt = str(entry.get("prompt") or "").strip()
            if (
                e_prompt
                and re.search(r"[A-Za-z]", e_prompt)
                and not _PLACEHOLDER_ASSET_PROMPT_RE.search(e_prompt)
                and not str(scene.get("literal_prop_prompt") or "").strip()
            ):
                scene["literal_prop_prompt"] = e_prompt
            cand_ref = str(entry.get("localPath") or entry.get("filename") or "").strip()
            if cand_ref and _is_existing_local_public_asset(cand_ref, slug, public_dir):
                kept_assets.append(entry)
            else:
                removed += 1
        scene["assets"] = kept_assets

    for ref_key in (
        "media_url",
        "mediaPath",
        "imageUrl",
        "mediaUrl",
        "photoUrl",
        "backgroundImage",
        "cutout_url",
        "bg_blur_url",
        "video_url",
        "videoUrl",
        "brollUrl",
        "backgroundVideo",
    ):
        val = scene.get(ref_key)
        if isinstance(val, str) and val.strip():
            if not _is_existing_local_public_asset(val, slug, public_dir):
                scene[ref_key] = ""
                removed += 1
    return removed


def enrich_scene_collage_direction(
    sc: Dict[str, Any],
    idx: int,
    total_scenes: int,
    *,
    used_broll_queries: Set[str],
    used_prop_prompts: Optional[Set[str]] = None,
    is_short_or_fast_test: bool = False,
    book_title_ar: str = "",
    visual_bible: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Populate Step 2 Dark Paper-Collage literal visual direction fields on a scene & its beats.

    - Targets crisp **2.5s–4.0s** sentence-level visual beat pacing (target 3.2s).
    - Quota-aware default sourcing:
      * Shorts & `fast_test_45s` (`<= 16` beats): ~80% Flux cutouts/scenes + ~20% Pixabay accents.
      * Long-form `youtube_master`: balanced Flux (capped `<= 32`/ep in `asset_guard.py`) + short-cut Pixabay HD (`<= 4.0s`).
    - Bans vague dark silhouettes and preserves complete station labels & stop-word-free highlights.
    """
    display_text = str(sc.get("displayText") or sc.get("display_text") or sc.get("narration") or "").strip()
    emotion = str(sc.get("emotion") or sc.get("emotion_tone") or "").lower()
    chapter_num = int(sc.get("chapterNumber") or min(5, max(1, (idx * 5) // max(1, total_scenes) + 1)))
    raw_ch_title = clean_label(str(sc.get("chapterTitle") or ""))
    raw_station = clean_label(str(sc.get("station_label") or ""))
    sc["station_label"] = format_complete_station_label(chapter_num, raw_ch_title, raw_station)

    raw_mode = str(sc.get("visual_mode") or "").strip().lower()
    if raw_mode in STEP2_VISUAL_MODES:
        # FIX 2: Permanently ban `cutout_prop` / `integrated_cutout` on vertical Shorts / fast_test_45s!
        if is_short_or_fast_test and raw_mode in ("cutout_prop", "integrated_cutout"):
            step2_mode = "editorial_scene_full"
        else:
            step2_mode = raw_mode
    elif raw_mode == "archival_person" and (sc.get("allow_wikimedia") is True or sc.get("is_historical_archival") is True):
        step2_mode = "archival_person"
    else:
        if is_short_or_fast_test:
            # Phase 2: Flux + 3D Parallax (`editorial_scene_full`) is primary for ALL vertical Short beats!
            step2_mode = "editorial_scene_full"
        else:
            # Long-form youtube_master: keep expressive Flux balanced with short-cut Pixabay HD
            if idx == 0 or emotion in ("hook", "revelation"):
                step2_mode = "cutout_prop"
            elif idx >= MAX_YOUTUBE_FLUX_IMAGES or emotion in ("tension", "action") or (idx % 3 == 1):
                step2_mode = "broll_video"
            elif idx % 3 == 2:
                step2_mode = "editorial_scene"
            else:
                step2_mode = "cutout_prop"
        if raw_mode and raw_mode not in STEP2_VISUAL_MODES:
            sc.setdefault("legacy_visual_mode", raw_mode)
    sc["visual_mode"] = step2_mode
    if is_short_or_fast_test:
        sc["collage_visual_mode"] = step2_mode
        sc.pop("cutout_url", None)

    raw_prop = resolve_scene_flux_prompt(sc, visual_bible=visual_bible, spoken_text=display_text)
    prop_prompt = sanitize_literal_prop_prompt(
        raw_prop,
        idx,
        is_editorial=(step2_mode in ("editorial_scene", "editorial_scene_full", "archival_doc")),
        spoken_text=display_text,
    )
    if idx == 0:
        if is_classical_statue_mismatch(prop_prompt, display_text):
            literal_s0 = derive_literal_scene0_prop(display_text)
            prop_prompt = literal_s0 or enforce_hook_cutout_prompt("", display_text)
        elif step2_mode in ("cutout_prop", "integrated_cutout"):
            literal_s0 = derive_literal_scene0_prop(display_text)
            hook_prompt = literal_s0 if literal_s0 and len(str(raw_prop or "").split()) < 4 else enforce_hook_cutout_prompt(prop_prompt, display_text)
            if hook_prompt:
                prop_prompt = hook_prompt
            elif raw_prop:
                # Never wipe a concrete Scene01 editorial prompt to "" just because cutout heuristics rejected it!
                ed_s0 = sanitize_literal_prop_prompt(raw_prop, idx, is_editorial=True, spoken_text=display_text)
                if ed_s0:
                    prop_prompt = ed_s0
                    step2_mode = "editorial_scene_full"
                    sc["visual_mode"] = "editorial_scene_full"
                    sc["collage_visual_mode"] = "editorial_scene_full"
    if used_prop_prompts is not None and prop_prompt:
        used_prop_prompts.add(prop_prompt.lower())
    sc["literal_prop_prompt"] = prop_prompt
    sc["flux_prompt"] = (
        enrich_flux_prompt_for_depth(prop_prompt, orientation="portrait")
        if (is_short_or_fast_test and step2_mode == "editorial_scene_full" and prop_prompt)
        else prop_prompt
    )

    raw_bq = (
        sc.get("broll_query")
        or sc.get("search_query")
        or sc.get("english_prompt")
        or sc.get("visual_search_query_en")
        or sc.get("image_query")
        or prop_prompt
        or ""
    )
    sc["broll_query"] = sanitize_broll_query(raw_bq, idx, used_broll_queries)
    if is_banned_antique_cliche_prompt(sc["broll_query"], display_text):
        sc["broll_query"] = strip_or_replace_antique_cliche_prompt(sc["broll_query"], display_text)
    if step2_mode == "broll_video":
        sc["clip_max_sec"] = TIER1_MAX_CLIP_PLAY_SEC
        sc["trim_end_sec"] = TIER1_MAX_CLIP_PLAY_SEC

    raw_accent = str(sc.get("collage_accent") or "").strip().lower()
    if raw_accent in ("gold", "crimson"):
        sc["collage_accent"] = raw_accent
    else:
        sc["collage_accent"] = "crimson" if emotion in ("hook", "tension", "shock", "twist") or (idx % 2 == 1 and re.search(r"فخ|خطأ|خسار|انهار|وهم|تحذير", display_text)) else "gold"

    eff_book_title = str(book_title_ar or sc.get("bookTitle") or "").strip()
    if is_short_or_fast_test:
        # FIX 1: Zero tilted corner stamps (`فخ`, `حقيقة`, `تحذير`, `طبقها اليوم`, `سؤال لك`, `وهم`) on Shorts!
        sc["stamp_text"] = None
        sc.pop("stampText", None)
    else:
        sc["stamp_text"] = pick_dramatic_stamp(
            display_text,
            sc.get("stamp_text") if "stamp_text" in sc else sc.get("stampText"),
            emotion=emotion,
            book_title_ar=eff_book_title,
        )
        if sc.get("stampText") is not None:
            sanitized_camel_stamp = sanitize_stamp_text(sc.get("stampText"), display_text, book_title_ar=eff_book_title)
            if sanitized_camel_stamp:
                sc["stampText"] = sanitized_camel_stamp
            else:
                sc.pop("stampText", None)
    is_doc_or_quote = bool(sc.get("quoteText")) or str(sc.get("template") or "").lower() in ("peak_quote", "document_highlighter", "archival_doc")
    sc["highlight_words"] = _pick_beat_highlight_words(
        display_text,
        sc.get("highlight_words") or sc.get("highlightWords"),
        is_doc_or_quote=is_doc_or_quote,
    )
    if isinstance(sc.get("events"), list):
        sc["events"] = sanitize_beat_events(sc["events"])
    # Auto-detect spoken percentages (e.g. `90%` / `تسعين بالمائة`) to populate statData HUD trigger
    # AND strictly strip ANY hallucinated statData / kineticAccent counter whose number is NOT spoken in this beat!
    pct_hit = extract_arabic_spoken_percentage(display_text)
    if isinstance(sc.get("statData"), dict):
        s_val = sc["statData"].get("value")
        if s_val is None:
            s_val = sc["statData"].get("to") if sc["statData"].get("to") is not None else sc["statData"].get("target")
        if s_val is not None and not is_number_grounded_in_text(s_val, display_text):
            sc.pop("statData", None)
            if str(sc.get("template") or "").lower() == "stat_timeline":
                sc["template"] = "cutout_story"
    if isinstance(sc.get("kineticAccent"), dict) and sc["kineticAccent"].get("type") == "counter":
        k_val = sc["kineticAccent"].get("to")
        if k_val is None or not is_number_grounded_in_text(k_val, display_text):
            sc.pop("kineticAccent", None)
    if pct_hit and not isinstance(sc.get("statData"), dict):
        sc["statData"] = {
            "value": pct_hit["value"],
            "from": 0,
            "suffix": "%",
            "unitLabel": "",
        }
    # Strip ungrounded book titles & scientific-source stamps on beats with no study/book cue
    for cite_k in ("bookTitle", "dossierTag", "authorName"):
        if sc.get(cite_k) and not is_citation_or_book_grounded(sc[cite_k], display_text):
            sc.pop(cite_k, None)
    if sc.get("stamp_text") and not is_citation_or_book_grounded(sc["stamp_text"], display_text) and _UNGROUNDED_SOURCE_STAMP_RE.search(str(sc["stamp_text"])):
        sc["stamp_text"] = None
    if sc.get("stampText") and not is_citation_or_book_grounded(sc["stampText"], display_text) and _UNGROUNDED_SOURCE_STAMP_RE.search(str(sc["stampText"])):
        sc.pop("stampText", None)
    # Auto-detect 3–4 item Arabic enumerations ONLY when verbatim spoken in this exact beat
    if sc.get("checklist_items"):
        narr_norm = normalize_arabic(strip_diacritics(display_text))
        banned_norms = {normalize_arabic(p) for p in BANNED_HALLUCINATED_CHECKLIST_PHRASES}
        verified_items = [
            it for it in sc["checklist_items"]
            if normalize_arabic(strip_diacritics(str(it))) not in banned_norms
            and normalize_arabic(strip_diacritics(str(it))) in narr_norm
        ]
        if len(verified_items) >= 2:
            sc["checklist_items"] = verified_items[:4]
        else:
            sc.pop("checklist_items", None)
    elif not sc.get("checklist_items"):
        cl_items = detect_checklist_items_ar(display_text)
        if len(cl_items) >= 3:
            sc["checklist_items"] = cl_items
            sc.setdefault("checklist_title", sc.get("hookHeadline") or sc.get("dossierTag") or f"ملف سري • {len(cl_items)} علامات")
    # Ban generic placeholder card titles (`الدليل`, `دليل`, `مشهد`, `نص`, `عنصر`)
    for title_k in ("hookHeadline", "secondaryText"):
        if isinstance(sc.get(title_k), str) and is_generic_placeholder_card_title(sc[title_k]):
            if pct_hit:
                author_hint = clean_label(str(sc.get("authorName") or sc.get("bookTitle") or ""))
                sc[title_k] = f"{author_hint} • {pct_hit['value']}%" if author_hint else f"مؤشر حاسم • {pct_hit['value']}%"
            else:
                sc[title_k] = ensure_complete_evidence_headline(display_text, max_words=4, fallback="نقطة التحول")
    # Ensure evidence/dossier items & steps are short, complete 2-5 word Arabic headlines (never sliced mid-sentence)
    for list_key in ("dossier_items", "steps"):
        if isinstance(sc.get(list_key), list) and sc[list_key]:
            sc[list_key] = [
                ensure_complete_evidence_headline(str(item), max_words=5, fallback="دليل محوري")
                for item in sc[list_key]
                if str(item or "").strip()
            ]

    # Target crisp 2.5s–4.0s visual beats and mirror structured direction fields onto each beat
    est_dur = float(sc.get("estimatedDurationSec") or 3.2)
    sc["target_beat_sec"] = 3.2
    motion_beats = sc.get("motion_beats")
    if isinstance(motion_beats, list) and motion_beats:
        beat_span = max(2.5, min(4.0, est_dur / max(1, len(motion_beats))))
        for bi, beat in enumerate(motion_beats):
            if not isinstance(beat, dict):
                continue
            b_raw_mode = str(beat.get("collage_visual_mode") or beat.get("visual_mode") or "").strip().lower()
            if b_raw_mode not in STEP2_VISUAL_MODES:
                b_raw_mode = STEP2_VISUAL_MODES[(idx + bi) % len(STEP2_VISUAL_MODES)]
            beat.setdefault("collage_visual_mode", b_raw_mode)
            if not beat.get("literal_prop_prompt"):
                b_src_p = beat.get("flux_prompt") or beat.get("visual_search_query") or sc["literal_prop_prompt"]
                beat["literal_prop_prompt"] = sanitize_literal_prop_prompt(b_src_p, idx + bi, is_editorial=(b_raw_mode in ("editorial_scene", "editorial_scene_full", "archival_doc")))
            if not beat.get("flux_prompt") and beat.get("literal_prop_prompt"):
                beat["flux_prompt"] = beat["literal_prop_prompt"]
            if not beat.get("broll_query"):
                b_src_q = beat.get("visual_search_query") or sc["broll_query"]
                beat["broll_query"] = sanitize_broll_query(b_src_q, idx + bi, used_broll_queries)
            if beat.get("collage_accent") not in ("gold", "crimson"):
                beat["collage_accent"] = sc["collage_accent"] if bi % 2 == 0 else ("crimson" if sc["collage_accent"] == "gold" else "gold")
            if "stamp_text" not in beat:
                beat["stamp_text"] = sc["stamp_text"] if bi == 0 else None
            if not beat.get("highlight_words"):
                beat["highlight_words"] = _pick_beat_highlight_words(
                    str(beat.get("spoken_text") or display_text),
                    [beat.get("trigger_word")] if beat.get("trigger_word") else sc["highlight_words"],
                    is_doc_or_quote=is_doc_or_quote,
                )
            if not beat.get("station_label"):
                beat["station_label"] = sc["station_label"]
            if isinstance(beat.get("events"), list):
                beat["events"] = sanitize_beat_events(beat["events"])
            beat.setdefault("target_duration_sec", round(beat_span, 2))
    return sc

VALID_TEMPLATES = {
    "hook",
    "comparison",
    "stat_timeline",
    "cutout_story",
    "book_reveal",
    "peak_quote",
    "practical",
    "pause_dossier",
}

DEFAULT_TEMPLATE_BY_ARCHETYPE = {
    "hook-card": "hook",
    "HookCardScene": "hook",
    "HookImpactScene": "hook",
    "book-card": "book_reveal",
    "BookCardScene": "book_reveal",
    "author-quote": "peak_quote",
    "AuthorQuoteScene": "peak_quote",
    "peak_quote": "peak_quote",
    "comparison": "comparison",
    "stat_timeline": "stat_timeline",
    "PracticalBlueprintScene": "practical",
    "real-world-card": "practical",
    "RealWorldCardScene": "practical",
    "SplitPhilosophyScene": "cutout_story",
    "RealityTensionScene": "cutout_story",
    "twist-card": "cutout_story",
    "TwistCardScene": "cutout_story",
    "QuestionCardScene": "cutout_story",
    "LoopTakeawayScene": "peak_quote",
    "signature-outro": "peak_quote",
    "SignatureOutroScene": "peak_quote",
}

BANNED_ABSTRACT_QUERY_WORDS = {
    "success",
    "mindset",
    "motivation",
    "happiness",
    "growth",
    "productivity",
    "philosophy",
    "psychology",
    "inspiration",
    "wisdom",
    "thinking",
    "thought",
    "idea",
    "concept",
    "life",
    "future",
    "power",
    "habits",
    "truth",
    "secret",
    "background",
    "abstract",
}

ARABIC_CHAR_RE = re.compile(r"[\u0600-\u06FF]")
PROMPT_NOISE_RE = re.compile(
    r"\b(archival|engraving|vintage|19th[- ]century|hardcover|book cover|illustration|prompt|placeholder|fallback|monochrome|halftone|portrait)\b",
    re.IGNORECASE,
)
DUPLICATE_PARTICLE_SET = {
    "و", "ف", "ب", "ك", "ل", "ال", "في", "من", "على", "الى", "عن", "ان",
    "ما", "لا", "قد", "لم", "لن", "او", "ثم", "بل", "هذا", "هذه", "التي", "الذي",
}


def strip_diacritics(text: str) -> str:
    return DIACRITICS_RE.sub("", text or "")


def strip_ssml(text: str) -> str:
    return re.sub(r"\s+", " ", SSML_RE.sub(" ", text or "")).strip()


def sanitize_arabic_text(text: str, strip_tashkeel: bool = False) -> str:
    """
    Cleans Arabic narration & card copy before TTS/rendering:
    - Removes tatweel/detached article stubs causing stutters (e.g. 'الـ اللطف' -> 'اللطف')
    - Collapses consecutive duplicate particles (e.g. 'في في', 'من من')
    - Preserves full diacritics and natural breathing punctuation (`،` `—` `…`) when `strip_tashkeel=False`
    - Strips diacritics and standalone dash/ellipsis breaks when `strip_tashkeel=True` for crisp captions
    """
    s = strip_ssml(text)
    if not s:
        return ""

    # Fix detached tatweel prefix stubs like 'الـ اللطف' or 'والـ لطف' before removing tatweel
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: f"{m.group(1) or ''}ال",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبكل])\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1),
        s,
    )
    s = s.replace("\u0640", "")

    # Also catch detached 'ال اللطف' / 'وال اللطف' without tatweel
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )

    # Fix common Arabic editorial & preposition typos (preserve proper names via repair_arabic_orthography)
    s = repair_arabic_orthography(s)

    # Normalize punctuation & spacing
    if strip_tashkeel:
        s = re.sub(r"\.{3,}|…+", "، ", s)
        s = re.sub(r"\s*[—–]+\s*", " ", s)
    else:
        s = re.sub(r"\.{3,}|…+", "…", s)
        s = re.sub(r"\s*[—–]{1,2}\s*", " — ", s)
    s = re.sub(r"[،,]{2,}", "،", s)
    s = re.sub(r"(?<!\.)\.\.(?!\.)", ".", s)
    if ARABIC_CHAR_RE.search(s):
        s = re.sub(r"\?+", "؟", s)
        s = re.sub(r"؟{2,}", "؟", s)
    else:
        s = re.sub(r"[؟?]{2,}", "؟", s)
    s = re.sub(r"!{2,}", "!", s)
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:…])", r"\1 \2", s)
    s = re.sub(r"(…)(?=[^\s،.؛!؟:])", r"\1 ", s)

    # Collapse immediate consecutive duplicate particles
    tokens = s.split()
    deduped: List[str] = []
    for tok in tokens:
        norm = normalize_arabic(tok)
        if deduped:
            prev_norm = normalize_arabic(deduped[-1])
            if norm and norm == prev_norm and norm in DUPLICATE_PARTICLE_SET:
                # Prefer the token that carries punctuation if the previous lacked it
                if re.search(r"[،.؛!؟:…]$", tok) and not re.search(r"[،.؛!؟:…]$", deduped[-1]):
                    deduped[-1] = tok
                continue
        deduped.append(tok)

    result = re.sub(r"\s+", " ", " ".join(deduped)).strip()
    if strip_tashkeel:
        result = strip_diacritics(result)
        result = " ".join(t for t in result.split() if normalize_arabic(t) or ARABIC_CHAR_RE.search(t) or re.search(r"[A-Za-z0-9]", t))
    return result


def clean_label(text: Optional[str]) -> str:
    return sanitize_arabic_text(text or "", strip_tashkeel=True)


def ensure_arabic_field(text: Optional[str], fallback: str = "") -> str:
    cleaned = clean_label(text)
    if not cleaned:
        return fallback
    if PROMPT_NOISE_RE.search(cleaned):
        return fallback
    if ARABIC_CHAR_RE.search(cleaned):
        return cleaned
    return fallback


def ensure_episode_description(
    raw_caption: Any,
    *,
    title: str = "",
    book_title_ar: str = "",
    subtitle: str = "",
    scenes: Optional[List[Dict[str, Any]]] = None,
    hashtags: Optional[List[str]] = None,
    channel_handle: str = DEFAULT_CHANNEL_HANDLE,
) -> str:
    """
    Guarantees a non-empty Arabic publishing description (caption + hashtags/hook)
    even when Gemini omits `caption` or provides only hashtags.
    """
    cleaned = clean_label(str(raw_caption or ""))
    # Preserve line breaks if present in raw_caption while cleaning diacritics
    raw_lines = [clean_label(ln) for ln in str(raw_caption or "").splitlines()]
    raw_lines = [ln for ln in raw_lines if ln]
    prose_without_tags = re.sub(r"#[^\s#]+", " ", cleaned).strip()
    prose_words = [w for w in prose_without_tags.split() if len(w) > 1]

    tags: List[str] = []
    for h in (hashtags or []):
        hs = clean_label(str(h))
        if hs:
            tags.append(hs if hs.startswith("#") else f"#{hs.replace(' ', '_')}")
    for fallback_tag in ("#أثر", "#علم_النفس", "#ملخص_كتاب", "#تطوير_الذات", "#كتب"):
        if len(tags) >= 5:
            break
        if fallback_tag not in tags:
            tags.append(fallback_tag)
    tags = tags[:7]

    if len(prose_words) >= 3:
        base_text = "\n".join(raw_lines) if raw_lines else cleaned
    else:
        scene_hook = ""
        if isinstance(scenes, list):
            snippets: List[str] = []
            for sc in scenes[:2]:
                if isinstance(sc, dict):
                    txt = clean_label(sc.get("displayText") or sc.get("narration") or sc.get("spokenText") or "")
                    if txt:
                        snippets.append(txt)
            scene_hook = " ".join(snippets).strip()
        clean_title = clean_label(title)
        clean_sub = clean_label(subtitle)
        clean_book = clean_label(book_title_ar)
        lead = clean_sub if len(clean_sub.split()) >= 4 else (scene_hook or clean_title)
        parts: List[str] = []
        if clean_title and clean_title not in lead:
            parts.append(clean_title)
        if lead:
            parts.append(lead)
        if clean_book and clean_book not in " ".join(parts):
            parts.append(f"من كتاب: {clean_book}")
        base_text = "\n\n".join(p for p in parts if p).strip() or "حلقة وثائقية من استوديو أثر."

    missing_tags = [t for t in tags if t not in base_text]
    if missing_tags:
        base_text = f"{base_text}\n\n{' '.join(missing_tags)}".strip()
    _ = channel_handle
    return base_text


def normalize_arabic(token: str) -> str:
    t = strip_diacritics(token)
    t = re.sub(r"[أإآ]", "ا", t)
    t = t.replace("ة", "ه").replace("ى", "ي")
    t = re.sub(r"""[.,،؛:!؟"'«»()\-—–…]""", "", t)
    return t.strip()


def _is_word_token(token: str) -> bool:
    return bool(normalize_arabic(token))


def compute_tashkeel_ratio(text: str) -> float:
    """Returns ratio of Arabic diacritic marks to base Arabic letters (0.0 .. ~1.2)."""
    if not text:
        return 0.0
    letters = re.findall(r"[\u0621-\u064A]", text)
    if not letters:
        return 0.0
    marks = re.findall(r"[\u064B-\u0652\u0670]", text)
    return len(marks) / len(letters)


def _clean_caption_token(token: str) -> str:
    t = strip_diacritics(token)
    t = t.replace("…", "").replace("—", "").replace("–", "")
    return t.strip()


_PAUSE_END_PUNCT = set("،,.:؛!؟—–…")
_AR_VOWEL_CHARS = "\u064B\u064C\u064D\u064E\u064F\u0650\u0670"
_AR_SHORT_VOWEL_RE = re.compile(r"[\u064B-\u0650\u0670]+")
_SUKOON_MARK = "\u0652"
_SHADDA_MARK = "\u0651"
_NO_SUKOON_FINALS = {"ا", "أ", "إ", "آ", "ى", "و", "ي", "ئ", "ؤ"}


def _apply_pausal_sukoon_to_word(word_part: str) -> str:
    if not word_part or not ARABIC_CHAR_RE.search(word_part):
        return word_part
    had_trailing_vowel = bool(re.search(rf"[{_AR_VOWEL_CHARS}]+$", word_part))
    stripped = re.sub(rf"[{_AR_VOWEL_CHARS}]+$", "", word_part)
    if not stripped:
        return word_part
    last_char = stripped[-1]
    if last_char == _SUKOON_MARK or last_char == _SHADDA_MARK or last_char in _NO_SUKOON_FINALS:
        return stripped
    # Apply explicit Sukoon on consonants and taa marbuta (ة) when pausing or stopping
    if (had_trailing_vowel or "\u0621" <= last_char <= "\u064A") and last_char not in _NO_SUKOON_FINALS:
        return stripped + _SUKOON_MARK
    return stripped


def enforce_pausal_sukoon(text: str) -> str:
    """
    Modern Documentary Pausal Form (الوقوف على سكون):
    Keeps internal syllables vocalized while forcing the final letter of any word
    immediately before a pause (، — . ؟ …) or at the end of a scene to end in Sukoon (ْ)
    or omit classical case endings (e.g., `مِنَ المَكْسَبْ` instead of `مِنَ المَكْسَبِ`,
    `بِالأَرْقَامِ البَارِدَةْ` instead of `بِالأَرْقَامِ البَارِدَةِ`).
    """
    if not text or not ARABIC_CHAR_RE.search(text):
        return text
    tokens = text.split()
    out: List[str] = []
    n = len(tokens)
    for i, tok in enumerate(tokens):
        is_last = i == n - 1
        next_is_pause = i + 1 < n and all(ch in _PAUSE_END_PUNCT for ch in tokens[i + 1])
        m = re.match(r"^(.*?)([،,.:؛!؟—–…\"'«»()]*)$", tok)
        if not m:
            out.append(tok)
            continue
        core, punct = m.group(1), m.group(2)
        at_pause = is_last or next_is_pause or any(ch in _PAUSE_END_PUNCT for ch in punct)
        if core and at_pause and ARABIC_CHAR_RE.search(core):
            core = _apply_pausal_sukoon_to_word(core)
        out.append(f"{core}{punct}")
    return " ".join(out)


def enforce_word_parity(display_text: str, spoken_text: str) -> Tuple[str, str]:
    """
    Strictly preserves dual-track separation between:
    - `display_text` (`narration` / `displayText`): clean unvoweled Arabic keeping crisp Western digits
      (`1634`, `1637`, `$1.3B`, `96%`) — NEVER converts digits into Arabic words and NEVER overwrites
      `display_text` from `spoken_word_tokens`!
    - `spoken_text` (`narration_tashkeel` / `spokenText` / `tts_text`): expands digits into spoken
      Arabic words + applies modern documentary pausal sukoon (`الوقوف على سكون`) for Gemini TTS ONLY.
    """
    raw_disp = str(display_text or "").strip()
    raw_sp = str(spoken_text or "").strip()

    # Restore unambiguous spelled-out 4-digit years back to crisp digits if leaked into display_text
    disp_restored = restore_spelled_years_to_digits(raw_disp) if raw_disp else restore_spelled_years_to_digits(raw_sp)
    disp_restored = disp_restored.translate(ARABIC_INDIC_TRANS)
    clean_display = sanitize_arabic_text(disp_restored, strip_tashkeel=True)

    # Expand numeric digits into spoken Arabic words EXCLUSIVELY inside the TTS track
    tts_source = raw_sp or clean_display
    normalized_spoken = (
        normalize_digits_for_tts(tts_source)
        if re.search(r"[\d\u0660-\u0669]", tts_source or "")
        else tts_source
    )
    clean_tashkeel = strip_final_case_endings(sanitize_arabic_text(normalized_spoken, strip_tashkeel=False))

    if not clean_tashkeel and clean_display:
        expanded_disp = (
            normalize_digits_for_tts(clean_display)
            if re.search(r"[\d\u0660-\u0669]", clean_display)
            else clean_display
        )
        clean_tashkeel = strip_final_case_endings(sanitize_arabic_text(expanded_disp, strip_tashkeel=False))

    return clean_display, clean_tashkeel


def compute_scene_plan(
    platform: str,
    target_duration_sec: int,
    user_prompt: str = "",
    production_mode: str = "standard_30s",
) -> Tuple[int, int]:
    """
    Returns (target_scenes, target_total_words) enforcing high-tension 150 WPM documentary density:
    - 75-95 Arabic words across 7-9 rapid scenes (~3.1-4.0s each, ~28-35s total) for Track-A Shorts (9:16)
    - ~135 words/minute (2.25 wps) for YouTube (16:9) long-form documentaries
    - Never truncating user-provided long scripts (>= 96 Arabic words)
    """
    dur = max(28 if platform != "youtube" else 12, min(1800, int(target_duration_sec)))

    if platform != "youtube":
        if production_mode == "tiktok_viral":
            clamped_dur = max(45, min(60, dur))
            scenes = 5 if clamped_dur <= 50 else 6
            target_words = max(115, min(155, int(round(clamped_dur * 2.55))))
        else:
            clamped_dur = max(26, min(33, dur))
            scenes = 7 if clamped_dur <= 28 else (8 if clamped_dur <= 31 else 9)
            target_words = max(70, min(90, 74 if clamped_dur <= 28 else (80 if clamped_dur <= 31 else 86)))
    else:
        if production_mode in ("youtube_master", "youtube_long"):
            # Defect #7: enforce TRUE youtube_master length (4-6 min, 650-900 Arabic words across 5 chapters)
            clamped_yt_dur = max(240, min(360, dur))
            target_words = max(650, min(900, int(round(clamped_yt_dur * 2.5))))
            scenes = max(16, min(24, int(round(clamped_yt_dur / 16))))
        else:
            words_per_sec = 135.0 / 60.0
            target_words = max(36, int(round(dur * words_per_sec)))
            if dur >= 150:
                scenes = max(16, min(30, int(round(dur / 15))))
            else:
                scenes = max(6, min(15, int(round(dur / 12))))

    # Never silently truncate user-provided long scripts
    prompt_ar_words = len([w for w in (user_prompt or "").split() if ARABIC_CHAR_RE.search(w)])
    if prompt_ar_words >= 96:
        target_words = max(target_words, int(round(prompt_ar_words * 0.98)))
        needed_scenes = (target_words + 21) // 22
        scenes = max(scenes, min(42, max(7, needed_scenes)))

    return scenes, target_words


BEHAVIORAL_CONSTITUTION_TEXT = """
ATHAR BEHAVIORAL SCIENCE DIRECTOR CONSTITUTION (8 NON-NEGOTIABLE PRINCIPLES):
1. ZEIGARNIK EFFECT & INFORMATION GAP:
   - NEVER spoil the core takeaway or open Scene01 with a dry intro like "في كتاب كذا...".
   - Scene01 (first 4 seconds) MUST open inside an unresolved paradox, hidden social cost, or shocking exception.
   - Delay the official Book Reveal (`template: "book_reveal"`, `archetype: "book-card"`) to Scene02 (or after the initial tension hook).
   - For 16:9 YouTube scripts, inject a fresh curiosity re-hook every 60-90 seconds at chapter openings or mid-video pivot scenes so retention never dips.
2. LOSS AVERSION:
   - Frame `hookHeadline`, `title`, `cover_a_headline`, and `cover_b_headline` around what the viewer secretly loses, an unseen mistake, or a psychological trap — NEVER generic positive advice.
3. ORIENTING RESPONSE (2.5-3s RAPID VISUAL PACING):
   - Every scene MUST explicitly set `"template"` chosen dynamically from these 7 templates:
     * `"hook"` (Opening tension impact card — Scene01)
     * `"book_reveal"` (Authentic book cover spotlight — Scene02 or earliest reveal)
     * `"comparison"` (Split-screen Side A vs Side B with distinct contrasting images)
     * `"stat_timeline"` (Kinetic animated number/year counter like 1513, 48, 75%)
     * `"cutout_story"` (Archival documentary cutout narrative / real-world / twist / philosophy)
     * `"peak_quote"` (Peak-End dramatic dark spotlight on one pivotal sentence)
     * `"practical"` (Actionable application / steps / real-world payoff)
   - STRICTLY FORBIDDEN: Never assign the exact same `"template"` to two consecutive scenes (`scene[i].template != scene[i-1].template`). Alternate pacing dynamically instead of repeating flat bullet cards.
4. EPISODE VISUAL WORLD, REAL QUERY GROUNDING & FACE-CENTERED FRAMING:
   - Always output top-level `"book_title_ar"`, `"book_title_en"`, `"author_ar"`, `"author_en"`, `"cover_search_query_en"`, AND `"episode_visual_world"`:
     `{"setting": "one cohesive physical environment for the episode (e.g. dark executive negotiation room, dimly lit psychology lab)", "concrete_motifs": ["3-5 filmable real-world objects/subjects"], "forbidden_motifs": ["off-topic visuals banned for this episode"]}`.
   - EVERY scene (Scene01..Final) MUST explicitly emit:
     * `"visual_mode"`: `"photo"` | `"archival_person"` | `"graphic_only"`.
       - Use `"archival_person"` when featuring a real named person, historical event, or university experiment (+ `"entity_name"`).
       - Use `"graphic_only"` ONLY for pure `VS` comparison duels, numbered 1-2-3 `practical` steps, book mockups (`book_reveal`), isotype grids, and closing `peak_quote` maxims (while keeping >=50% of Short scenes as `"photo"` / `"archival_person"`).
       - Use `"photo"` for concrete real-world scenes/subjects (MANDATORY for Scene01 hook unless `"archival_person"`).
     * `"image_query"` (mirrored to `"visual_search_query_en"`): 3-5 concrete filmable English words grounded inside `episode_visual_world` (or `""` if `"graphic_only"`). STRICTLY FORBIDDEN: abstract psychological phrases (`"silent danger"`, `"mental trap"`, `"unspoken decision"`, `"dark psychology"`, `"mindset"`, `"success"`), cheerful/smiling/wedding/flower/pet stock clichés, or repeated queries.
     * `"entity_name"` (optional): exact real person or university experiment name when `"visual_mode": "archival_person"`.
   - SCENE 1 HOOK IMAGE RULE (STRICT): Scene01's `literal_prop_prompt` and `image_query` MUST depict the **exact physical object named in sentence 1** (e.g., if sentence 1 mentions a shirt with a crossed-out price tag, draw `"folded crisp cotton shirt with bold red crossed-out price tag hanging by twine"`). STRICTLY BAN generic classical statues (`greek statue`, `marble bust`, `roman sculpture`) unless the narration explicitly discusses ancient history or philosophy! NEVER request empty walls, bricks, fences, weather filler (`rain`, `clouds`, `fog`), or blurry signs.
   - ZERO UNGROUNDED STAMPS, BOOKS, OR NUMBERS: NEVER emit `المصدر العلمي` or book titles (`المتوقع غير العقلاني`) unless that exact beat's spoken narration explicitly cites a scientific study or book. NEVER emit a numeric `statData` or counter HUD unless that exact number (digits or Arabic number word) is literally spoken in that beat.
   - PAN-ARAB CURRENCY HYGIENE: Avoid regional currencies (`ريال`, `درهم`, `جنيه`) unless the episode topic is specifically about that country; default to universal phrasing (`دولار` or pure price numbers like `200` and `80`).
5. SELF-REFERENCE + ONE CONCRETE 1-LINE PRACTICAL EXAMPLE:
   - Include a relatable second-person everyday micro-scenario AND **ONE crisp, concrete 1-line real-world practical example sentence** (showing verbatim what to say or do in that exact situation, e.g. `"قُل بهدوء: يبدو أن لديك سبباً وجيهاً لهذا..."`) while maintaining tight 28-35s pacing.
6. COMPLETE PUNCHY ENDING & COGNITIVE DISSONANCE DEBATE PIN (NEVER TRUNCATE MID-SENTENCE):
   - For ALL 9:16 TikTok/Reels/Shorts, NEVER generate a blank Q&A outro screen, AND **NEVER trap the closing question inside `ArchivalDocStage` / `peak_quote`!** Finish Final Scene (`template: "cutout_story"`, `archetype: "twist-card"`, `visual_mode: "cutout_prop"`, ~2.0-3.0s) with a concrete human-situation visual metaphor matching the closing debate question (`؟`)!
   - Move extended debate triggers into `publish_kit.pinned_comment` as a sharp, hyper-specific real-world confession or Cunningham's Law debate test (NEVER a generic philosophical cliché). Only 16:9 YouTube may end with a traditional `signature-outro`.
7. ZERO GENERIC FILLER CARD COPY & MAX 1 WHITE PAPER CARD:
   - STRICTLY FORBIDDEN generic filler bullets anywhere inside `steps`, `dossier_items`, `comparisonData`, or `margin_note` (NEVER emit boilerplate like `"مؤشر الخطر الصامت"`, `"القرار غير المعلن"`, `"نقطة الانكسار الأولى"`, `"القاعدة المخفية في السياق"`, `"يعلمنا الملف الصارم هنا"`, `"القاعدة الميدانية"`). Every bullet point, comparison row, and step item MUST directly reflect specific facts or arguments spoken in THAT exact scene!
   - On 9:16 Shorts, cap `ArchivalDocStage` (`peak_quote` / `pause_dossier` / `document_highlighter`) at **MAX 1 card per Short**, NEVER back-to-back, and NEVER on the closing question.
8. SHORT, PUNCHY, DIRECT SPOKEN ARABIC & ZERO TANWEEN / FINAL CASE ENDINGS:
   - Write **short, punchy, direct spoken Arabic sentences** (`فصحى بيضاء مسموعة`) — warm, human, conversational rhythm, zero stiff classical literary filler.
   - STRICTLY BAN robotic meta-filler phrases anywhere in scripts, cards, or stamps: `"يعلمنا الملف الصارم هنا"`, `"يعلمنا الملف الصارم"`, `"القاعدة الميدانية"`, `"سجل التحقيق"`, `"ملف 64"`!
   - NEVER add ANY Arabic tanween (`ً ٌ ٍ`) or final-letter case harakat (`َ ُ ِ`) on ANY word in `tts_text` / `narration_tashkeel`. Keep ONLY shadda (`ّ`) and internal vowel marks on non-final letters where strictly needed to disambiguate meaning (e.g., `يُشطَب`, `تُقارن`).
   - STRICT DUAL-TRACK DIGITS RULE: Keep clean Western digits (`1634`, `1637`, `3 ثوان`, `48`, `96%`, `$1.3B`) inside ALL visual/display tracks (`display_text`, `displayText`, `narration`, subtitles, `statData`, `hookHeadline`, `kineticAccent`, `steps`, `comparisonData`), and spell out numbers in Arabic words EXCLUSIVELY inside `tts_text` / `narration_tashkeel` / `spokenText` (sent ONLY to Gemini TTS). NEVER write `"ألف وستمائة وأربعة وثلاثين"` on screen!
   - Do NOT summarize or silently drop sections if the user supplied a full script/text — honor the full word target cleanly.
"""


def resolve_voice_config_from_settings(studio_settings: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    cfg = (studio_settings or {}).get("analytics_config")
    if not isinstance(cfg, dict):
        cfg = {}
    raw_gem = str(cfg.get("gemini_tts_voice") or DEFAULT_GEMINI_VOICE).strip()
    gemini_voice = (
        DEFAULT_GEMINI_VOICE
        if (not raw_gem or raw_gem in FLAT_FALLBACK_VOICES_BLOCKLIST or raw_gem not in VALID_GEMINI_VOICES)
        else raw_gem
    )
    raw_el = str(cfg.get("elevenlabs_voice_id") or "").strip()
    elevenlabs_voice_id = DEFAULT_ELEVENLABS_VOICE_ID if (not raw_el or raw_el in FLAT_FALLBACK_VOICES_BLOCKLIST) else raw_el
    return {
        "voice_engine": "gemini",
        "voice_locked": True,
        "elevenlabs_voice_id": elevenlabs_voice_id,
        "gemini_tts_voice": gemini_voice,
    }


def fetch_studio_settings_from_supabase() -> Dict[str, Any]:
    """
    Fetches live channel handle, autopilot toggle, and analytics settings from Supabase `studio_settings`.
    Safely defaults to `@.athar953` when unconfigured or offline.
    """
    defaults: Dict[str, Any] = {
        "channel_handle": DEFAULT_CHANNEL_HANDLE,
        "autopilot_auto_render": True,
        "analytics_config": {},
    }
    supa_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supa_url or not supa_key:
        return defaults
    try:
        headers = {
            "apikey": supa_key,
            "Authorization": f"Bearer {supa_key}",
            "Accept": "application/json",
        }
        req = urllib.request.Request(
            f"{supa_url}/rest/v1/studio_settings?id=eq.default&select=channel_handle,autopilot_auto_render,analytics_config",
            headers=headers,
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            row = rows[0]
            defaults["channel_handle"] = normalize_channel_handle(row.get("channel_handle"))
            if row.get("autopilot_auto_render") is not None:
                defaults["autopilot_auto_render"] = bool(row["autopilot_auto_render"])
            if isinstance(row.get("analytics_config"), dict):
                defaults["analytics_config"] = row["analytics_config"]
    except Exception:
        pass
    return defaults


def fetch_recent_episodes_for_autopilot(limit: int = 30) -> List[Dict[str, Any]]:
    supa_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supa_url or not supa_key:
        return []
    headers = {
        "apikey": supa_key,
        "Authorization": f"Bearer {supa_key}",
        "Accept": "application/json",
    }
    for select_cols in (
        "id,slug,title,platform,status,user_prompt,production_mode,performance_tier,composite_score,source_episode_id,script_json",
        "id,slug,title,platform,status,user_prompt,script_json",
    ):
        try:
            q = urllib.parse.urlencode({"select": select_cols, "order": "created_at.desc", "limit": str(limit)})
            req = urllib.request.Request(f"{supa_url}/rest/v1/episodes?{q}", headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=12) as resp:
                rows = json.loads(resp.read().decode("utf-8"))
            if isinstance(rows, list):
                return rows
        except Exception:
            continue
    return []


def fetch_learning_context_from_supabase() -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Safely fetches the live `channel_playbook` and recent `content_memory` (covered topics,
    books, psychological angles, hooks) from Supabase REST without failing if unconfigured
    or if migration `003_factory_learning_engine.sql` has not yet been applied.
    """
    supa_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supa_url or not supa_key:
        return None, []

    headers = {
        "apikey": supa_key,
        "Authorization": f"Bearer {supa_key}",
        "Accept": "application/json",
    }

    def _get(path_qs: str) -> Any:
        req = urllib.request.Request(f"{supa_url}/rest/v1/{path_qs}", headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    playbook: Optional[Dict[str, Any]] = None
    try:
        rows = _get("channel_playbook?id=eq.global&select=playbook,diagnosed_count")
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            pb = rows[0].get("playbook")
            if isinstance(pb, dict) and pb:
                playbook = pb
    except Exception:
        playbook = None

    memory: List[Dict[str, Any]] = []
    try:
        ep_rows: Any = []
        for select_cols in (
            "id,slug,title,platform,user_prompt,file_number,book_slug,script_json",
            "id,slug,title,platform,user_prompt,script_json",
        ):
            try:
                q = urllib.parse.urlencode(
                    {
                        "select": select_cols,
                        "order": "created_at.desc",
                        "limit": "30",
                    }
                )
                ep_rows = _get(f"episodes?{q}")
                break
            except Exception:
                continue
        if isinstance(ep_rows, list):
            for ep in ep_rows:
                if not isinstance(ep, dict):
                    continue
                sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
                dna = sj.get("episode_dna") if isinstance(sj.get("episode_dna"), dict) else {}
                ep_title = clean_label(ep.get("title") or sj.get("title") or "")
                book_ar = clean_label(dna.get("book_title_ar") or sj.get("book_title_ar") or "")
                angle = clean_label(dna.get("psychological_angle") or dna.get("topic_summary") or "")
                hook = clean_label(dna.get("hook_pattern") or "")
                file_num = ep.get("file_number") or sj.get("file_number") or dna.get("file_number")
                try:
                    file_num_int = int(file_num) if file_num is not None else None
                except Exception:
                    file_num_int = None
                if ep_title or book_ar:
                    memory.append(
                        {
                            "id": str(ep.get("id") or ""),
                            "title": ep_title,
                            "book_title_ar": book_ar,
                            "book_slug": str(ep.get("book_slug") or sj.get("book_slug") or ""),
                            "file_number": file_num_int,
                            "angle": angle,
                            "hook_pattern": hook,
                            "platform": ep.get("platform"),
                        }
                    )
    except Exception:
        pass

    return playbook, memory


def format_learning_prompt_block(
    playbook: Optional[Dict[str, Any]],
    content_memory: List[Dict[str, Any]],
) -> str:
    sections: List[str] = []
    if isinstance(playbook, dict) and playbook:
        lines = ["LIVE CHANNEL PLAYBOOK (PROVEN WINNERS FROM REAL ANALYTICS — PRIORITIZE THESE):"]
        for key, label in (
            ("winning_hooks", "- Winning Hook Patterns"),
            ("winning_templates", "- Winning Scene Templates"),
            ("winning_angles", "- Winning Psychological Angles"),
            ("winning_debate_styles", "- Winning Debate Question Styles"),
            ("drop_off_traps_to_avoid", "- DROP-OFF TRAPS TO STRICTLY AVOID"),
        ):
            vals = playbook.get(key)
            if isinstance(vals, list) and vals:
                lines.append(f"{label}: " + " | ".join(clean_label(str(v)) for v in vals[:5]))
        opt = playbook.get("optimal_duration_sec")
        if isinstance(opt, dict) and opt:
            lines.append(f"- Optimal Durations: {json.dumps(opt, ensure_ascii=False)}")
        sections.append("\n".join(lines))

    if content_memory:
        mem_lines = [
            "CONTENT MEMORY RADAR (ALREADY COVERED BY THIS CHANNEL — DO NOT REPEAT SAME BOOK LAW, HOOK ANGLE, OR TOPIC):"
        ]
        for item in content_memory[:18]:
            t = item.get("title") or ""
            b = item.get("book_title_ar") or ""
            a = item.get("angle") or ""
            mem_lines.append(f"- [{b or 'مستقل'}] {t}" + (f" ({a})" if a else ""))
        sections.append("\n".join(mem_lines))

    return ("\n\n" + "\n\n".join(sections)) if sections else ""


def build_prompt(
    user_prompt: str,
    platform: str,
    target_duration_sec: int,
    slug: str,
    preferred_theme: str = "",
    playbook_context: Optional[Dict[str, Any]] = None,
    content_memory: Optional[List[Dict[str, Any]]] = None,
    production_mode: str = "standard_30s",
    seamless_loop: Optional[bool] = None,
    tone_intensity: str = "",
    file_number: Optional[int] = None,
    cliffhanger_ref_file: Optional[int] = None,
    channel_handle: str = DEFAULT_CHANNEL_HANDLE,
    pillar_tag: str = "",
    pitch_context: Optional[Dict[str, Any]] = None,
) -> str:
    resolved_mode = (
        production_mode
        if production_mode in ("standard_30s", "youtube_long", "youtube_master", "tiktok_viral")
        else ("youtube_master" if platform == "youtube" else "standard_30s")
    )
    is_loop_shock = resolved_mode == "loop_shock_15s"
    # Seamless infinite loop is the mandatory default for ALL 9:16 vertical videos
    is_seamless = (platform != "youtube") if seamless_loop is None else (bool(seamless_loop) and platform != "youtube")
    resolved_tone = (
        tone_intensity
        if tone_intensity in ("sharp", "balanced")
        else ("sharp" if platform == "tiktok" else "balanced")
    )

    scene_count, total_words = compute_scene_plan(
        platform,
        target_duration_sec,
        user_prompt=user_prompt,
        production_mode=resolved_mode,
    )
    words_per_scene = max(7, int(round(total_words / scene_count)))
    is_youtube = platform == "youtube"
    chapter_count = 4 if scene_count <= 18 else (5 if scene_count <= 26 else 6)
    prompt_ar_words = len([w for w in (user_prompt or "").split() if ARABIC_CHAR_RE.search(w)])
    preserve_long_note = (
        f"\n- IMPORTANT: User provided a long source script (~{prompt_ar_words} Arabic words). Preserve its full depth, arguments, and examples across the scenes without truncating or over-summarizing."
        if prompt_ar_words >= 85
        else ""
    )

    archetype_guide = (
        "Pair each scene's `template` (`hook`, `book_reveal`, `comparison`, `stat_timeline`, `cutout_story`, `peak_quote`, `practical`, `pause_dossier`) with an editorial `archetype`: "
        "'hook-card' (Scene01 — crisp <= 3.5s), 'book-card' (Scene02 book reveal), 'author-quote', 'SplitPhilosophyScene', "
        "'RealityTensionScene', 'QuestionCardScene', 'twist-card', 'PracticalBlueprintScene', "
        "'real-world-card', and end the final scene with "
        + ("'peak_quote' (with `template: \"peak_quote\"`, ~2.2-3.0s seamless grammatical bridge into Scene01 — NEVER 'signature-outro')." if not is_youtube else "'signature-outro'.")
        + " Include 'comparison', 'stat_timeline', or 'pause_dossier' alongside 'cutout_story', 'peak_quote', and 'practical' so consecutive scenes NEVER repeat the same `template`."
    )

    theme_hint = (
        f'Use `"theme": "{preferred_theme}"`.'
        if preferred_theme in VALID_THEMES
        else 'Choose the best mood `"theme"` automatically for the book/subject from: `"power"` (authority/strategy/signal-red+gold+charcoal), '
        '`"mind"` (psychology/philosophy/warm-gold+charcoal), or '
        '`"habits"` (discipline/productivity/bronze-gold+charcoal).'
    )

    if is_youtube:
        duration_guide = f"- Target narration budget: ~{total_words} Arabic words (~135 words/minute across {scene_count} scenes, ~{words_per_scene} words/scene)."
    else:
        duration_guide = (
            f"- STRICT `athar_tiktok_ar` PACING (26-33s): Aim for {total_words} Arabic words (recommended 70-90 words; accepted 55-105 words) across {scene_count} (7-9) rapid scenes (~3.0-3.9s/scene). "
            "Store author/source name EXCLUSIVELY inside `metadata.author` (STRICTLY FORBIDDEN to speak any author/book-author name inside `narration` or `narration_tashkeel`). "
            "Finish Final Scene (`template: \"cutout_story\"`, `archetype: \"twist-card\"`, `visual_mode: \"cutout_prop\"`) with a short, provocative closing debate question targeting comments (`outro_question`, ending with `؟`). NEVER trap the closing question in `peak_quote` / `ArchivalDocStage`!"
        )

    dangling_guard_note = (
        "\n- CLEAN CLAUSE BOUNDARIES (ZERO DANGLING WORDS): NEVER end ANY scene (`Scene01` .. Final Scene) on a dangling conjunction/preposition (`\"لأن\"`, `\"لأنّ\"`, `\"و\"`, `\"ثم\"`, `\"لكن\"`, `\"أو\"`, `\"عندما\"`, `\"بينما\"`, `\"إذا\"`). Finish every scene and the Final closing maxim cleanly on a complete thought!"
    )

    loop_bridge_block = ""
    if is_seamless:
        loop_bridge_block = """
BENCHMARK COMPLETE CLOSING & TENSION PROTOCOL (MANDATORY FOR ALL 9:16 SHORTS):
- NEVER use a blank black Q&A outro card, AND NEVER truncate Final Scene mid-sentence.
- Scene01 MUST open MID-CONSEQUENCE with explosive tension — ZERO greetings, ZERO "في كتاب...".
- Final Scene MUST deliver an expressive visual scene (NEVER `ArchivalDocStage` / `peak_quote` / white paper card on the closing question!): use `"template": "cutout_story"`, `"archetype": "twist-card"`, `"visual_mode": "cutout_prop"`, ~2.0-3.0 seconds with a **concrete human-situation visual metaphor** matching the closing question (`؟`).
- Move extended debate prompts into `publish_kit.pinned_comment`: write a hyper-specific real-world confession or Cunningham's Law debate question tied to the episode's exact behavior trap (NEVER a generic philosophical cliché)."""

    tone_block = ""
    if resolved_tone == "sharp":
        tone_block = f"""
ELITE TRIBE POSITIONING & CUNNINGHAM'S LAW COMMENT-WAR (TONE: SHARP & PROVOCATIVE):
- Reject safe generic "everyone" phrasing. Speak directly to an observant minority ("معظم الناس يظنون... لكن القلة التي تقرأ المشهد تعرف...", "الأغلبية تقع في هذا الفخ كل يوم...").
- Trigger Cunningham's Law in `{("publish_kit.pinned_comment" if is_seamless else "Final Scene narration AND publish_kit.pinned_comment")}`: assert a daring, specific real-world confession prompt or provocative test that compels commenters to share a real situation or argue back!"""

    pause_bait_block = """
INTENTIONAL VISUAL FRICTION (MAX 1 `pause_dossier` / WHITE PAPER CARD PER SHORT):
- On Shorts (`9:16`), emit AT MOST **1** `pause_dossier` / `peak_quote` white paper card in the entire video — NEVER back-to-back, and NEVER on the closing question beat!
- On a `pause_dossier` scene you MUST include:
  * `"hookHeadline"`: crisp editorial title (e.g. `"3 علامات واضحة"`) — NEVER write literal phrases like `"أوقف الشاشة للقراءة"` or `"إيقاف مؤقت"`, and NEVER invent fake file stamps like `"ملف 64"` or `"سجل التحقيق"`!
  * `"dossierTag"` / `"stampText"`: optional short 1–2 word stamp (`"فخ"`, `"حقيقة"`, `"تحذير"`) — NO robotic meta-filler!
  * `"dossier_items"`: array of 3-4 concise Arabic bullet clues (3-5 words each, ZERO diacritics) spoken verbatim in the scene
  * `"margin_note"`: sharp 3-6 word red margin note written beside the list (ZERO diacritics)
- Keep numbered card lists to ONLY 2-3 crisp items (never <2 or >3 items) with 3-6 words per item while narration focuses on crisp high-tension meaning without reading boring instructions.""" + dangling_guard_note

    dossier_block = ""
    if file_number and is_youtube:
        dossier_block += f"\n- NUMBERED DOSSIER IDENTITY: This YouTube episode is numbered `ملف #{file_number:02d}` (NEVER stamp ungrounded numbers like `ملف 64` onto Shorts!)."
    if cliffhanger_ref_file:
        dossier_block += f"\n- PROFILE-BINGE CLIFFHANGER: Naturally weave ONE sharp reference to earlier Dossier `ملف رقم {cliffhanger_ref_file}` (e.g., inside the final twist, `secondaryText`, or `caption` inviting viewers to open `ملف #{cliffhanger_ref_file}` on the profile to uncover the other half of the law!). Include top-level `\"cliffhanger_ref_file\": {cliffhanger_ref_file}`."

    chapter_instruction = (
        f"""
- Because platform='youtube', build a Giant High-Retention Documentary (`4:00 – 6:00` arc, STRICTLY **650–900 Arabic words** across {scene_count} scenes and 5 structured documentary chapters, PLUS 3 distinct 25-45s `viral_spinoffs`) at Vox / Johnny Harris / MagnatesMedia level! NEVER output a short 2-minute (~200 word) summary.
- FIRST 5-SECOND HOOK LAW: Scene01 MUST open immediately with a paradoxical high-stakes question or concrete numerical shock (ZERO slow greetings, ZERO generic wind-ups).
- INVESTIGATIVE MECHANICS & SPECIFICS: Expose the hidden mechanism (*why* and *how* the event or psychological trap actually worked — cultural meanings of codes, structural loopholes, human cognitive pressure). Whenever quoting foreign currency/units, immediately clarify USD equivalence in clean Arabic (`827 مليون جنيه إسترليني، أي ما يعادل 1.3 مليار دولار`).
- KINETIC VISUAL BEAT-SYNC (EVERY 2.5–5.0 SECONDS): Every YouTube scene MUST include `"visual_beats": [...]` listing 2-4 sub-beats (`startFraction`, `endFraction`, `triggerPhrase`, `module`, `headline`, `accentColor`) switching visual modules across `"archival_photo"`, `"animated_chart"` (`chartPoints`), `"map_route"` (`routeFrom`, `routeTo`, `routeDate`), `"rapid_counter"` (`counterFrom`, `counterTo`, `counterPrefix`, `counterSuffix`), `"decision_flow"` (`flowNodes`), `"vs_comparison"`, and `"newspaper_highlight"` (`calloutQuote`) so screen visuals evolve every 2.5–5 seconds in sync with the narrator!
- CONTEXT-LOCKED IMAGERY: Financial/historical crises require archival portraits, ledgers, trading floors, newspapers, cityscapes, or maps — STRICTLY FORBID cliché off-topic stock (café coffee cups, beach/yoga photos, sleeping office workers).
- ACTIONABLE CLOSING MENTAL MODEL: Final chapter MUST equip the viewer with a sharp psychological decision test they can apply today, concluding cleanly with the narrator right before the 2.5s Athar logo outro.
- Every scene MUST include `"chapterNumber"` (1..{chapter_count}) and `"chapterTitle"` (complete crisp Arabic chapter title, 2-5 words, ZERO truncated trailing prepositions like `في`/`عام`/`منذ`, ZERO diacritics), and mark the first scene of each chapter with `"isChapterStart": true` (others `false`).
- Open every chapter with a mini Zeigarnik curiosity re-hook every 60-90 seconds so long-form retention stays locked.
- Include at least 3 `"kineticAccent"` moments across the video (`counter`, `timeline`, or `badge`).{dossier_block}
"""
        if is_youtube
        else (
            f"""
- Maintain unbroken forward momentum into Frame 0 using the Seamless Infinite Loop Bridge (NO closing proverb, NO dead pause at the end).
- Include 1 `"kineticAccent"` moment (`counter`, `timeline`, or `badge`) where numbers or progression add impact.{dossier_block}
"""
            if is_seamless
            else f"""
- End the final scene with a sharp polarizing either/or question in both narration (`narration`/`narration_tashkeel`) and `pinned_comment` to ignite debate.
- Include 1-2 `"kineticAccent"` moments (`counter`, `timeline`, or `badge`) where numbers or progression add impact.{dossier_block}
"""
        )
    )

    resolved_handle = normalize_channel_handle(channel_handle)
    editorial_constitution_block = ""
    if pillar_tag:
        try:
            editorial_constitution_block = "\n" + build_constitution_prompt_block(
                pillar_tag,
                "athar_youtube_ar" if is_youtube else "athar_tiktok_ar",
            )
        except Exception:
            editorial_constitution_block = ""
    pitch_block = ""
    if isinstance(pitch_context, dict) and pitch_context:
        pitch_block = (
            "\nAPPROVED EDITORIAL PITCH BRIEF:\n"
            f"- Story Source: {pitch_context.get('story_source', '')}\n"
            f"- Hook (First 3s): {pitch_context.get('hook_3s', '')}\n"
            f"- Angle: {pitch_context.get('angle', '')}\n"
            f"- Closing Debate Question (`outro_question`): {pitch_context.get('outro_question', '')}\n"
        )
    return f"""You are the Lead Director & Behavioral Psychologist for "أَثَر" ({resolved_handle}), a premier Arabic editorial philosophy & psychology documentary studio.

TASK:
Create a complete production JSON script for the following topic/book/idea:
"{user_prompt}"{editorial_constitution_block}{pitch_block}

TARGET FORMAT:
- slug: "{slug}"
- platform: "{platform}" ({'16:9 YouTube multi-chapter documentary' if is_youtube else ('9:16 15s Loop-Shock viral vertical loop' if is_loop_shock else '9:16 TikTok/Reels/Shorts high-retention vertical documentary')})
- production_mode: "{resolved_mode}" | seamless_loop: {str(is_seamless).lower()} | tone_intensity: "{resolved_tone}"{f' | file_number: {file_number}' if file_number else ''}
- target_duration_sec: {target_duration_sec} seconds
- exact scene count: {scene_count} scenes (Scene01 .. Scene{scene_count:02d})
{duration_guide}{preserve_long_note}
- {theme_hint}

{BEHAVIORAL_CONSTITUTION_TEXT}{pause_bait_block}{loop_bridge_block}{tone_block}{format_learning_prompt_block(playbook_context, content_memory or [])}

NON-NEGOTIABLE DUAL-TRACK ARABIC & FULL TASHKEEL RULES:
1. DUAL-TRACK NARRATION (`narration` + `narration_tashkeel`) WITH EXACT 1:1 WORD PARITY:
   - Every scene MUST output BOTH `"narration"` AND `"narration_tashkeel"` containing the EXACT SAME Arabic words in the EXACT SAME order! NEVER insert `<break/>` tags, never omit words, never summarize, never reorder words between `"narration"` and `"narration_tashkeel"`.
2. CLEAN ON-SCREEN CAPTIONS (`narration` & Visual Copy):
   - `"narration"`, `"title"`, `"cover_headline"`, `"cover_a_headline"`, `"cover_b_headline"`, `"publish_kit.*"`, `"caption"`, `"pinned_comment"`, and all card labels (`bookTitle`, `authorName`, `hookHeadline`, `quoteText`, `stampText`, `secondaryText`, `steps`, `chapterTitle`) MUST have ZERO diacritics/Tashkeel so on-screen Word-Pop captions and Arabic typography render razor-sharp.
3. NATURAL SPOKEN ARABIC — ZERO TANWEEN & ZERO FINAL-LETTER HARAKAT:
   - Write short, punchy, direct Arabic sentences without stiff literary phrasing (`يعلمنا الملف الصارم هنا`, `القاعدة الميدانية`, `سجل التحقيق`, `ملف 64` are STRICTLY FORBIDDEN).
   - Inside `"narration_tashkeel"`, strip ALL Arabic tanween (`ً`, `ٌ`, `ٍ`) and ALL final-letter harakat (`َ`, `ُ`, `ِ`) on EVERY word! Keep ONLY shadda (`ّ`) and internal vowel marks on non-final letters where needed (e.g. `يُشطَب`, `تُقارن`).
     * Generate `تقدم ثغرة مجانية وخسارة فادحة` NOT `تقدم ثغرةً مجانيةً وخسارةً فادحةً`
     * Generate `مستعدّ لقطع العلاقات بحجة الظروف` NOT `مستعدٌّ لقطعِ العلاقاتِ بحجةِ الظروفِ`
4. SCENE ARCHITECTURE & REQUIRED FIELDS:
   - {archetype_guide}
   - Top-level book & visual-world metadata (required when discussing any book or thinker):
     * `book_title_ar`, `book_title_en`, `author_ar`, `author_en`, `cover_search_query_en`, `episode_visual_world` (`{{"setting": str, "concrete_motifs": [str], "forbidden_motifs": [str]}}`).
   - Every scene (Scene01..Final) MUST include Step 2 Dark Paper-Collage literal visual direction fields (targeting **2.5s–4.0s** sentence-level visual beat pacing — NEVER 9-second stagnant clips!) PLUS backward-compatible fields:
     * `"visual_mode"`: `"cutout_prop"` (fresh **concrete human situation, body language, everyday scene, or direct visual metaphor** matching ONLY the exact spoken Arabic sentence — e.g., for boundaries/saying no: a firm raised hand stopping an intruding shadow, a glowing red barrier line between two figures, an exhausted person carrying heavy weights for others, a cracked glass shield, a closed door! STRICTLY BAN generic antique desk filler props — NO `compass`, NO `fountain pen`, NO `inkwell`, NO `magnifying glass`, NO `pocket watch`, NO `wall clock`, NO `typewriter`, NO `euro bills` unless the exact Arabic sentence literally mentions them! Also NO `cartoon`, `anime`, `pirate`, `treasure chest`, `chibi`, or `2d comic characters`) | `"broll_video"` (real concrete everyday moving footage matching the sentence — e.g., closed wooden door, person walking away from crowd, two people at opposite sides of table; NO corridors/empty hallways, NO close-up faces/eyes, NO foreign signs/text/logos/billboards) | `"editorial_scene"` (realistic editorial scene of human body language or everyday situation harmonized for `#0E1014` dark canvas).
     * `"literal_prop_prompt"`: describe a **POSITIVE single concrete human situation, body language, everyday scene, or direct visual metaphor** matching the exact Arabic sentence (clear studio lighting, blank surfaces). Write ONLY positive subjects — NEVER write `"no ..."`, `"avoid ..."`, or `"without ..."` lists inside `literal_prop_prompt` because Flux draws negated words! Choose subjects outside antique office clichés, cartoons, silhouettes, and abstract orbs.
     * `"broll_query"`: concise 2–4 word concrete everyday English query for Pixabay Video API (STRICTLY BAN antique desk filler like `wall clock`/`pocket watch`/`typewriter`/`compass`/`fountain pen`, abstract words like `autopilot`/`control`/`danger`/`habit`/`psychology`, AND `face`/`portrait`/`eyes`/`woman`/`girl`/`red light`/`sign`/`text`/`logo`/`billboard`).
     * `"collage_accent"`: `"gold"` or `"crimson"`.
     * `"shot_size"`: `"wide"` | `"medium"` | `"close"` (alternate cleanly across consecutive beats — NEVER repeat the same `shot_size` back-to-back).
     * `"transition"`: default `"cut"` (reserve `"whip_pan"` strictly for major chapter shifts, `"zoom_punch"` strictly for surprises/twists; NEVER two heavy transitions within 8s).
     * `"events"`: optional lightweight trigger-word micro-events (NEVER `word_index`): `[{{"trigger_word": "الفخ", "action": "stamp"|"draw_circle"|"cross_out"|"pop_number"|"reveal_prop"|"highlight_word"|"music_dip", "sfx": "stamp_slam", "lead_frames": 2}}]`.
     * `"stamp_text"`: optional short 1–2 word Arabic stamp when narratively dramatic (e.g., `"فخ"`, `"وهم"`, `"حقيقة"`, `"مؤكد"`), otherwise `null`.
     * `"highlight_words"`: list of exact Arabic content words from that beat's spoken text (STRICTLY BAN pronouns/prepositions like `هو`, `هي`, `هم`, `هن`, `أنا`, `نحن`, `أنت`, `في`, `من`).
     * `"station_label"`: short Arabic chapter pill label (e.g., `"المحطة 1: الفخ"`, `"المحطة 2: الدليل"`).
     * Backward-compatible `"image_query"` / `"visual_search_query_en"` (concrete 3-5 word English query), optional `"entity_name"`, AND 1-2 `assets` (`[]` if `youtube` `signature-outro`):
     `id` (kebab-case ASCII), `filename` (`<id>.png`), `prompt`, `type` (`"cutout"`), `motif` (`bust`, `watch`, `hourglass`, `compass`, `scale`, `book`, `chess`, `handshake`, `pen`, `brain`, `pillar`, `lantern`, `key`, `crown`, `scroll`, `ship`, `mirror`, `mountain`, `eye`, `heart`).
   - Clean Arabic visual card fields by archetype/template (CRITICAL OVERLAP RULE: keep `hookHeadline`, `secondaryText`, and `fieldNoteAction` ultra-concise 2-5 punchy keywords summarizing the idea — NEVER repeat verbatim `displayText`!):
     * `hook-card`: `hookHeadline` (3-6 words, Loss Aversion!), `stampText`, optional `strikeWord` or `hookKeyword`
     * `book-card`: `bookTitle`, `bookSubtitle` (`author_ar`), `book_title_en`, `author_en`, `stampText`
     * `author-quote`: `authorName`, `authorRole`, `dossierTag`, `quoteText` (2-3 crisp lines `\n`), `line2CuePhrase`, `highlightPhrase`, `highlightCuePhrase`
     * `twist-card`: `stampText`, `dossierTag`, `quoteText`, `strikeWord`, `secondaryText`
     * `real-world-card`: `stampText` (`على أرض الواقع`), `fieldNoteLabel` (`التطبيق العملي`), `fieldNoteAction`
     * `PracticalBlueprintScene`: `steps` (3 crisp actionable Arabic bullets)
     * If `template === "comparison"`: `comparisonData`: `{{"sideALabel": "الجانب السلبي أو الخطأ (✕)", "sideAText": "...", "sideAVerdict": "negative", "sideAQueryEn": "concrete 3-word photo query", "sideBLabel": "الجانب الصحيح أو الخبير (✓)", "sideBText": "...", "sideBVerdict": "positive", "positiveSide": "B", "sideBQueryEn": "concrete 3-word photo query"}}` (ALWAYS set `positiveSide` explicitly to `"A"` or `"B"` matching whichever side represents wisdom/expertise/reality!)
     * If `template === "stat_timeline"`: `statData`: `{{"value": 1513, "from": 1450, "prefix": "", "suffix": "", "unitLabel": "...", "isYear": true, "timelineTicks": ["...", "..."]}}`
     * If `template === "peak_quote"`: `quoteText` (one unforgettable pivotal sentence), `authorName`, `highlightWords`
     * If `template === "pause_dossier"`: `dossierTag` (`"ملف مصنّف"`), `dossier_items` (4-5 crisp Arabic bullet clues, 3-6 words each), `margin_note` (3-6 word red margin note warning)
   - Reserve `sfxCue: "bass-boom"` ONLY for Scene01 and optionally Final scene; others use `"chime-gold"`, `"paper-tear"`, `"page-flip"`, `"clock-tick"`, `"heartbeat"`, or `"pen-scratch"`.
   - `annotations`: `[]` on most scenes; at most 2 intentional `circle` or `cross-out` annotations across the entire script.
   - `highlightWords`: 2-4 exact words copied verbatim from `displayText`.
{chapter_instruction}
5. READY-TO-PUBLISH KIT (`publish_kit`), CURIOSITY-GAP THUMBNAIL & DUAL COVERS:
   - Output BOTH top-level fields AND `"publish_kit"` object containing:
     * `title`: High-CTR Arabic title framed with Loss Aversion / Curiosity Gap (4-8 words, ZERO diacritics)
     * `thumbnail_hook`: Strictly **2 to 4 punchy Arabic words** creating an open curiosity gap complementary to — NEVER verbatim repeating — `title` (e.g., `"بجنيه واحد فقط!"`, `"فخ الـ 88888"`, `"خدعهم 3 سنوات"`). ZERO duplicate watermarks.
     * `thumbnail_concept`: `{{"thumbnail_hook": "...", "highlight_word": "...", "numeric_badge": "...", "dominant_focal_visual": "...", "emotional_contrast_cue": "shock|paradox|collapse|secret_file", "directional_trigger": "arrow_red|arrow_gold|marker_circle|value_contrast", "safe_zone_reserved": "bottom_right"}}`
     * `cover_text_a`: Punchy 2-4 word Loss-Aversion headline for Cover A (mirrored cleanly to `cover_a_headline` / `cover_headline`)
     * `cover_text_b`: Crisp 3-5 word Curiosity headline for Cover B alongside the real book cover (mirrored cleanly to `cover_b_headline`)
     * `caption`: Concise engaging Arabic post description + exactly 5 relevant Arabic hashtags (`#أثر ...`)
     * `pinned_comment`: Hyper-specific real-world confession or Cunningham's Law debate trigger tied directly to this scenario (e.g., asking viewers to admit a real situation or challenge a bold claim — NEVER a generic cliché like "أيهما أقرب للواقع؟")

OUTPUT STRICTLY VALID JSON MATCHING THIS SCHEMA (NO markdown fences, NO commentary):
{{
  "theme": "power",
  "title": "...",
  "thumbnail_hook": "2-4 punchy words",
  "thumbnail_concept": {{
    "thumbnail_hook": "2-4 punchy words",
    "highlight_word": "...",
    "numeric_badge": "...",
    "dominant_focal_visual": "...",
    "emotional_contrast_cue": "collapse",
    "directional_trigger": "arrow_red",
    "safe_zone_reserved": "bottom_right"
  }},
  "cover_headline": "...",
  "cover_a_headline": "...",
  "cover_b_headline": "...",
  "subtitle": "...",
  "book_title_ar": "...",
  "book_title_en": "...",
  "author_ar": "...",
  "author_en": "...",
  "cover_search_query_en": "...",
  "episode_visual_world": {{
    "setting": "modern everyday human relationship environment",
    "concrete_motifs": ["firm raised hand", "closed wooden door", "glass barrier between two figures"],
    "forbidden_motifs": ["compass", "fountain pen", "inkwell", "magnifying glass", "pocket watch", "wall clock", "typewriter", "euro bills", "vintage office", "cartoon", "anime", "pirate", "treasure chest", "chibi", "2d comic characters"]
  }},
  "caption": "...",
  "pinned_comment": "...",
  "hashtags": ["#أثر", "#علم_النفس", "#تطوير_الذات", "#ملخص_كتاب", "#كتب"],
  "episode_dna": {{
    "hook_pattern": "وصف قصير لنمط الخطاف المستخدم",
    "psychological_angle": "الزاوية النفسية أو الفخ السلوكي",
    "ending_question_type": "سؤال جدلي ثنائي الاختيار",
    "topic_summary": "خلاصة الموضوع في جملة واحدة"
  }},
  "publish_kit": {{
    "title": "...",
    "cover_text_a": "...",
    "cover_text_b": "...",
    "caption": "...",
    "pinned_comment": "..."
  }},
  "coverPrompt": "concise English prompt for archival hero cutout",
  "scenes": [
    {{
      "id": "Scene01",
      "archetype": "hook-card",
      "template": "hook",
      "visual_search_query_en": "firm raised hand glowing red barrier",
      "chapterNumber": 1,
      "chapterTitle": "...",
      "isChapterStart": true,
      "narration": "clean Arabic narration for Word-Pop captions without diacritics",
      "narration_tashkeel": "التَّشْكِيلُ الكَامِلُ لِنَفْسِ النَّصِّ بِدِقَّةٍ — مَعَ وَقَفَاتِ النَّفَسِ الطَّبِيعِيَّةِ…",
      "hookHeadline": "...",
      "stampText": "...",
      "secondaryText": "...",
      "emotion": "hook",
      "sfxCue": "bass-boom",
      "highlightWords": ["...", "..."],
      "estimatedDurationSec": 5.0,
      "assets": [
        {{
          "id": "hero-object",
          "filename": "hero-object.png",
          "prompt": "concrete human-situation visual metaphor matching the exact Arabic sentence",
          "type": "cutout",
          "motif": "chess"
        }}
      ],
      "annotations": []
    }}
  ]
}}"""


def build_extract_shorts_prompt(
    parent_ep: Dict[str, Any],
    playbook_context: Optional[Dict[str, Any]] = None,
    content_memory: Optional[List[Dict[str, Any]]] = None,
    channel_handle: str = DEFAULT_CHANNEL_HANDLE,
) -> str:
    """
    Prompts Gemini to extract the 3 strongest standalone 25-30s (9:16) behavioral
    episodes from a full 16:9 YouTube episode while upholding all 8 Constitution rules.
    """
    sj = parent_ep.get("script_json") if isinstance(parent_ep.get("script_json"), dict) else {}
    theme = str(parent_ep.get("theme") or sj.get("theme") or "power").strip().lower()
    if theme not in VALID_THEMES:
        theme = "power"

    title_ar = clean_label(parent_ep.get("title") or sj.get("title") or parent_ep.get("user_prompt") or "حلقة أثر")
    book_ar = clean_label(sj.get("book_title_ar") or "")
    book_en = str(sj.get("book_title_en") or "").strip()
    author_ar = clean_label(sj.get("author_ar") or "")
    author_en = str(sj.get("author_en") or "").strip()
    cover_q = str(sj.get("cover_search_query_en") or "").strip()

    raw_scenes = sj.get("scenes") if isinstance(sj.get("scenes"), list) else []
    narrative_summary_lines: List[str] = []
    for idx, sc in enumerate(raw_scenes):
        if not isinstance(sc, dict):
            continue
        ch = clean_label(sc.get("chapterTitle") or "")
        txt = clean_label(sc.get("displayText") or sc.get("spokenText") or "")
        if txt:
            prefix = f"[{ch}] " if ch else ""
            narrative_summary_lines.append(f"- Scene {idx + 1}: {prefix}{txt}")

    source_material = "\n".join(narrative_summary_lines) or str(parent_ep.get("user_prompt") or title_ar)

    resolved_handle = normalize_channel_handle(channel_handle)
    return f"""You are the Lead Director & Behavioral Strategist for "أَثَر" ({resolved_handle}).
CAMPAIGN TASK ("ONE BOOK = FULL CAMPAIGN"):
Read the complete 16:9 YouTube documentary below and extract the **3 strongest standalone 25-30s vertical (9:16) Shorts/TikTok episodes** from distinct high-retention moments, counter-intuitive paradoxes, or psychological traps in the book.

SOURCE EPISODE METADATA:
- Parent Title: "{title_ar}"
- Theme (MUST preserve across all 3 Shorts): "{theme}"
- Book Title (Arabic): "{book_ar}"
- Book Title (English): "{book_en}"
- Author (Arabic): "{author_ar}"
- Author (English): "{author_en}"
- Cover Search Query (English): "{cover_q}"

SOURCE YOUTUBE SCRIPT SCENES:
{source_material}

{BEHAVIORAL_CONSTITUTION_TEXT}{format_learning_prompt_block(playbook_context, content_memory or [])}

CAMPAIGN REQUIREMENTS FOR ALL 3 EXTRACTED SHORTS:
1. Return JSON strictly matching `{{"shorts": [ <Short 1>, <Short 2>, <Short 3> ]}}` (exact length: 3 distinct Shorts).
2. Each Short MUST follow the exact single-episode JSON schema (`theme`, `title`, `cover_headline`, `cover_a_headline`, `cover_b_headline`, `subtitle`, `book_title_ar`, `book_title_en`, `author_ar`, `author_en`, `cover_search_query_en`, `episode_visual_world`, `caption`, `pinned_comment`, `hashtags`, `publish_kit`, `coverPrompt`, `scenes`) with `"seamless_loop": true`.
3. Every Short targets `28-35 seconds` at urgent `150 WPM` documentary pace: **8-12 sentence-level visual beats (2.5s–4.0s each — EVERY spoken sentence gets its own vivid visual!)** and **68-90 Arabic narration words total** (~6-10 words/beat — strictly NO 9-second stagnant clips!). Keep the Short `title` crisp, complete, and **<= 6 words** (NEVER truncate with `...`, NEVER claim any statistic like `تسعين بالمائة` unless actually spoken in that Short!). Prefer vivid warm vintage editorial Flux `cutout_prop` / `editorial_scene` visuals (70%-85% of beats, ZERO dark silhouettes or shadow heads) plus short-cut Pixabay accents (`<= 4s`, zero corridors/foreign signage). NEVER invent fake checklist items or generic filler advice!
4. Each Short MUST stand completely on its own with a tight complete closing arc:
   - Scene01 (`template: "hook"`, `visual_mode: "photo"` or `"archival_person"`, `archetype: "hook-card"`, `sfxCue: "bass-boom"`): unique mid-consequence Loss-Aversion / Zeigarnik paradox hook (NO `"في كتاب..."` opening).
   - Scene02 (`template: "book_reveal"`, `visual_mode: "editorial_scene_full"`, `archetype: "book-card"`): inherits authentic `book_title_ar`, `book_title_en`, `author_ar`, `author_en`, AND MUST still provide concrete positive English `literal_prop_prompt`, `flux_prompt`, and `broll_query`!
   - Scene03..Penultimate: rapid visual orienting response using varied non-consecutive templates (`cutout_story`, `comparison`, `stat_timeline`, `pause_dossier`, `practical`), concrete 1-line real-world scenario, zero boilerplate filler bullets, explicit `"visual_mode"` (`"integrated_cutout" | "editorial_scene_full" | "broll_video" | "archival_doc"`), optional `"entity_name"`, and concrete positive English `"literal_prop_prompt"`, `"flux_prompt"`, `"broll_query"`, `"tags_5d"` (`scene_setting`, `core_action`, `visual_style`, `narrative_role`, `shot_evidence`), plus `"image_query"`/`"visual_search_query_en"` grounded in `episode_visual_world` (never cheerful/smiling stock photos, never empty prompt fields, never abstract phrases like `"silent danger"`).
   - Final Scene (`template: "cutout_story"`, `archetype: "twist-card"`, `visual_mode: "cutout_prop"`, ~2.0-3.0s): closing question (`؟`) MUST render as an expressive visual scene with active karaoke captions — NEVER `peak_quote`, NEVER `ArchivalDocStage` white paper card, NEVER `signature-outro`! Place extended debate prompt inside `publish_kit.pinned_comment`!
5. SHORT PUNCHY SPOKEN ARABIC — ZERO TANWEEN, ZERO FINAL HARAKAT & ZERO META-FILLER: Output `"narration"` (ZERO diacritics) and `"narration_tashkeel"` (EXACT same words in short punchy spoken Arabic with ALL tanween `ً ٌ ٍ` and ALL final-letter harakat `َ ُ ِ` stripped — keep ONLY shadda `ّ` and internal vowel marks where needed!). Strictly BAN meta-filler phrases (`يعلمنا الملف الصارم هنا`, `القاعدة الميدانية`, `سجل التحقيق`, `ملف 64`) AND antique desk filler props (`compass`, `fountain pen`, `inkwell`, `magnifying glass`, `pocket watch`, `wall clock`, `typewriter`, `euro bills`) unless literally spoken in that sentence!

OUTPUT STRICTLY VALID JSON `{{"shorts": [...]}}` WITH NO MARKDOWN FENCES OR COMMENTARY."""


def discover_gemini_models(api_key: str) -> List[Tuple[str, str]]:
    """
    Dynamically queries unified `v1beta` Gemini `ListModels` (process-cached),
    returning `("v1beta", normalized_model_id)` tuples for downstream callers.
    """
    ranked = _discover_unified_gemini_models(api_key)
    print(
        f"[cloud-director] Discovered Gemini generateContent models ({len(ranked)}): "
        f"{[f'v1beta/{m}' for m in ranked]}",
        flush=True,
    )
    return [("v1beta", m) for m in ranked]


def _validate_script_keys(obj: Dict[str, Any]) -> None:
    if not isinstance(obj.get("scenes"), list) and not isinstance(obj.get("shorts"), list):
        raise ValueError("Parsed JSON is missing valid 'scenes' or 'shorts' list")


def _expand_numeric_tokens_for_parity(text: str) -> str:
    """Normalize digits, currencies ($1.3B, £20K, 85%), and Arabic-Indic numbers into spoken-like word counts."""
    s = strip_diacritics(text or "").translate(ARABIC_INDIC_TRANS)
    s = re.sub(
        r"[\$£€]\s*(\d+(?:\.\d+)?)\s*([BMK])\b",
        lambda m: f"{m.group(1)} مليار دولار" if m.group(2).upper() == "B" else (
            f"{m.group(1)} مليون دولار" if m.group(2).upper() == "M" else f"{m.group(1)} ألف دولار"
        ),
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"\b(\d+)\.(\d{1,2})\b", lambda m: f"{m.group(1)} فاصلة {m.group(2)}", s)
    s = re.sub(r"(\d{1,3}),(\d{3})\b", r"\1\2", s)
    return normalize_digits_for_tts(s)


def check_dual_track_word_parity(
    display_text: str,
    spoken_text: str,
) -> Tuple[bool, int, int, str]:
    """Check dual-track parity allowing intentional digits vs vowelled/spelled-out Arabic expansion.

    Returns `(is_within_tolerance, normalized_display_count, normalized_spoken_count, note)`.
    Never treats valid `$1.3B` / `1634` / `300` / phonetic foreign-name expansions as fatal errors.
    """
    d_raw = str(display_text or "").strip()
    s_raw = str(spoken_text or "").strip()
    if not d_raw or not s_raw:
        return True, len(d_raw.split()), len(s_raw.split()), "empty_auto_reconcilable"

    d_norm_text = _expand_numeric_tokens_for_parity(d_raw)
    s_norm_text = _expand_numeric_tokens_for_parity(s_raw)
    d_tokens = [t for t in d_norm_text.split() if _is_word_token(t)]
    s_tokens = [t for t in s_norm_text.split() if _is_word_token(t)]
    d_cnt, s_cnt = len(d_tokens), len(s_tokens)

    if d_cnt == s_cnt:
        return True, d_cnt, s_cnt, "exact_normalized"

    has_digits_or_currency = bool(re.search(r"[\d\u0660-\u0669$£€%]", d_raw))
    has_latin_tokens = bool(re.search(r"[A-Za-z]{2,}", d_raw))
    max_cnt = max(d_cnt, s_cnt, 1)
    # Generous tolerance when display_text intentionally carries digits/currencies/foreign names
    tolerance = max(4, int(round(max_cnt * (0.45 if (has_digits_or_currency or has_latin_tokens) else 0.30))))
    diff = abs(d_cnt - s_cnt)
    if diff <= tolerance:
        return True, d_cnt, s_cnt, f"within_tolerance(diff={diff},tol={tolerance})"
    return False, d_cnt, s_cnt, f"variance_exceeds_tolerance(display={d_cnt},spoken={s_cnt},diff={diff},tol={tolerance})"


def call_gemini_json(
    prompt: str,
    api_key: str,
    require_script_keys: bool = False,
    max_output_tokens: int | None = None,
    thinking_level: str | None = None,
    model_tier: str | None = None,
) -> Dict[str, Any]:
    candidates = discover_gemini_models(api_key)
    model_ids = [model_name for _, model_name in candidates]
    resolved_max_tokens = (
        int(max_output_tokens)
        if max_output_tokens is not None
        else (YOUTUBE_LONG_MAX_OUTPUT_TOKENS if require_script_keys else DEFAULT_JSON_MAX_OUTPUT_TOKENS)
    )
    resolved_thinking = thinking_level or ("medium" if require_script_keys else "low")
    return call_gemini_generate_content(
        api_key=api_key,
        parts=[{"text": prompt}],
        temperature=None,  # Omitted automatically on gemini-helium / Gemini 3.8+; safe default otherwise
        thinking_level=resolved_thinking,
        timeout_sec=45.0,
        connect_timeout_sec=15.0,
        max_output_tokens=resolved_max_tokens,
        response_mime_type="application/json",
        models=(None if model_tier == "utility" else model_ids),
        model_tier=model_tier,
        response_validator=_validate_script_keys if require_script_keys else None,
        log_prefix="[cloud-director]",
    )


def call_gemini_flash(prompt: str, api_key: str, max_output_tokens: int | None = None) -> Dict[str, Any]:
    return call_gemini_json(prompt, api_key, require_script_keys=True, max_output_tokens=max_output_tokens)


def pick_highlight_words(display_text: str, candidate_words: Any, *, max_words: int = 4) -> List[str]:
    """Pick high-signal Arabic nouns, numbers, percentages, and thesis concepts ONLY.

    Strictly strips all Arabic prepositions, conjunctions, pronouns, and stop-words.
    """
    tokens = display_text.split()
    if not tokens:
        return []

    picked: List[str] = []
    if isinstance(candidate_words, list):
        for cand in candidate_words:
            if _is_highlight_stop_word(str(cand)):
                continue
            cand_norm = normalize_arabic(str(cand))
            if not cand_norm:
                continue
            for tok in tokens:
                clean_tok = re.sub(r"""[.,،؛:!؟"'«»()\-—–…“”]""", "", tok).strip()
                if not clean_tok or _is_highlight_stop_word(clean_tok):
                    continue
                if normalize_arabic(clean_tok) == cand_norm and clean_tok not in picked:
                    picked.append(clean_tok)
                    break

    if len(picked) >= 2:
        return picked[:max_words]

    # Prefer numbers/percentages first, then strong non-stop-word nouns (>= 4 chars)
    clean_tokens = [
        re.sub(r"""[.,،؛:!؟"'«»()\-—–…“”]""", "", t).strip()
        for t in tokens
    ]
    non_stop = [t for t in clean_tokens if t and not _is_highlight_stop_word(t)]
    num_tokens = [t for t in non_stop if re.search(r"\d", t)]
    long_tokens = [t for t in non_stop if len(normalize_arabic(t)) >= 4 and t not in num_tokens]
    source = num_tokens + (long_tokens if long_tokens else [t for t in non_stop if t not in num_tokens])
    for tok in source:
        if len(picked) >= min(3, max_words):
            break
        if tok not in picked:
            picked.append(tok)
    return picked[:max_words]


def sanitize_asset_id(raw_id: str, fallback: str) -> str:
    cleaned = re.sub(r"[^a-z0-9-]+", "-", (raw_id or "").lower()).strip("-")
    return cleaned or fallback


def _condense_card_label(raw_val: str, display_text: str, max_words: int = 6) -> str:
    clean_val = repair_arabic_orthography(strip_diacritics(raw_val or "")).strip()
    if not clean_val:
        return ""
    tokens = clean_val.split()
    narr_norm = " ".join(normalize_arabic(t) for t in (display_text or "").split() if normalize_arabic(t))
    cand_norm = " ".join(normalize_arabic(t) for t in tokens if normalize_arabic(t))
    if len(tokens) <= max_words and not (narr_norm and cand_norm == narr_norm and len(tokens) > 3):
        return clean_val
    return _condense_arabic_clause_cleanly(
        clean_val,
        min_words=min(3, max_words),
        max_words=max_words,
        avoid_norm=narr_norm,
    )


def postprocess_director_output(
    raw: Dict[str, Any],
    slug: str,
    platform: str,
    target_duration_sec: int,
    user_prompt: str,
    preferred_theme: str = "",
    used_queries: Optional[Set[str]] = None,
    production_mode: str = "standard_30s",
    seamless_loop: Optional[bool] = None,
    tone_intensity: str = "",
    file_number: Optional[int] = None,
    cliffhanger_ref_file: Optional[int] = None,
    source_episode_id: str = "",
    channel_handle: str = DEFAULT_CHANNEL_HANDLE,
    auto_generated: bool = False,
    pillar_tag: str = "",
    outro_question: str = "",
) -> Dict[str, Any]:
    raw_theme = str(preferred_theme or raw.get("theme") or "power").strip().lower()
    theme = raw_theme if raw_theme in VALID_THEMES else "power"
    theme_mode = "manual" if preferred_theme in VALID_THEMES else "resolved"

    raw_mode = str(production_mode or raw.get("production_mode") or "").strip()
    if platform == "youtube":
        raw_mode = raw_mode if raw_mode in ("youtube_master", "youtube_long") else "youtube_master"
    else:
        raw_mode = raw_mode if raw_mode in ("tiktok_viral", "standard_30s") else "standard_30s"
    is_seamless = (
        False
        if platform == "youtube"
        else (bool(seamless_loop) if seamless_loop is not None else (bool(raw["seamless_loop"]) if raw.get("seamless_loop") is not None else True))
    )
    raw_tone = str(tone_intensity or raw.get("tone_intensity") or "").strip().lower()
    resolved_tone = raw_tone if raw_tone in ("sharp", "balanced") else ("sharp" if platform == "tiktok" else "balanced")

    def _to_pos_int(v: Any) -> Optional[int]:
        try:
            n = int(v)
            return n if n > 0 else None
        except Exception:
            return None

    resolved_file_number = _to_pos_int(file_number if file_number is not None else raw.get("file_number"))
    resolved_cliff_ref = _to_pos_int(cliffhanger_ref_file if cliffhanger_ref_file is not None else raw.get("cliffhanger_ref_file"))

    raw_pk = raw.get("publish_kit") if isinstance(raw.get("publish_kit"), dict) else {}

    title = repair_arabic_title_grammar(
        clean_label(raw_pk.get("title") or raw.get("title")) or clean_label(user_prompt)[:60] or "حلقة أثر",
        topic_context=user_prompt,
    )
    thumbnail_hook = build_curiosity_gap_thumbnail_hook(
        title,
        subtitle=clean_label(raw.get("subtitle")),
        narration_hook=clean_label((raw.get("scenes") or [{}])[0].get("narration") or (raw.get("scenes") or [{}])[0].get("displayText") or "") if isinstance(raw.get("scenes"), list) and raw.get("scenes") else "",
        raw_hook=clean_label(raw.get("thumbnail_hook") or raw_pk.get("thumbnail_hook") or (raw.get("thumbnail_concept") or {}).get("thumbnail_hook") if isinstance(raw.get("thumbnail_concept"), dict) else raw.get("thumbnail_concept") or ""),
        book_title_ar=clean_label(raw.get("book_title_ar")),
    )
    raw_tc = raw.get("thumbnail_concept") if isinstance(raw.get("thumbnail_concept"), dict) else {}
    thumbnail_concept = build_thumbnail_concept_blueprint(
        thumbnail_hook,
        title=title,
        topic=user_prompt,
        accent_word=clean_label(raw_tc.get("highlight_word") or ""),
        numeric_badge=clean_label(raw_tc.get("numeric_badge") or ""),
        contrast_cue=str(raw_tc.get("emotional_contrast_cue") or "paradox"),
        dominant_focal_visual=str(raw_tc.get("dominant_focal_visual") or raw.get("coverPrompt") or ""),
    )
    cover_headline = (
        thumbnail_hook
        if platform == "youtube"
        else (clean_label(raw.get("cover_headline") or raw_pk.get("cover_text_a")) or thumbnail_hook)
    )
    cover_headline_words = cover_headline.split()
    if len(cover_headline_words) > 7:
        cover_headline = " ".join(cover_headline_words[:6])
    cover_a_headline = (
        thumbnail_hook
        if platform == "youtube"
        else (clean_label(raw.get("cover_a_headline") or raw_pk.get("cover_text_a")) or cover_headline)
    )
    cover_b_headline = clean_label(raw.get("cover_b_headline") or raw_pk.get("cover_text_b")) or clean_label(raw.get("subtitle")) or thumbnail_hook
    cover_text_a = " ".join(cover_a_headline.split()[:4]) if platform == "youtube" else (" ".join(cover_a_headline.split()[:5]) or title)
    cover_text_b = " ".join(cover_b_headline.split()[:5]) or title

    book_title_ar = clean_label(raw.get("book_title_ar"))
    book_title_en = str(raw.get("book_title_en") or "").strip()
    author_ar = ensure_arabic_field(raw.get("author_ar"))
    author_en = str(raw.get("author_en") or "").strip()
    cover_search_query_en = str(raw.get("cover_search_query_en") or "").strip()

    subtitle = clean_label(raw.get("subtitle"))
    caption_raw = clean_label(raw_pk.get("caption") or raw.get("caption"))
    hashtags_raw = raw.get("hashtags") if isinstance(raw.get("hashtags"), list) else []
    hashtags = [
        clean_label(str(h)) if str(h).startswith("#") else f"#{clean_label(str(h)).replace(' ', '_')}"
        for h in hashtags_raw
        if clean_label(str(h))
    ]
    for fallback_tag in ("#أثر", "#علم_النفس", "#ملخص_كتاب", "#تطوير_الذات", "#كتب"):
        if len(hashtags) >= 5:
            break
        if fallback_tag not in hashtags:
            hashtags.append(fallback_tag)
    hashtags = hashtags[:7]

    caption = caption_raw
    if hashtags:
        missing_tags = [t for t in hashtags if t not in caption]
        if missing_tags:
            caption = f"{caption}\n\n{' '.join(missing_tags)}".strip()

    pinned_comment = (
        clean_label(raw_pk.get("pinned_comment") or raw.get("pinned_comment"))
        or "بصراحة تامّة: ما الموقف الأخير الذي دفعتَ فيه ثمن سُكوتك أو طيبتك الزائدة رغم أن حدسك حذّرك منذ اللحظة الأولى؟"
    )

    publish_kit: Dict[str, Any] = {
        "title": title,
        "thumbnail_hook": thumbnail_hook,
        "thumbnail_concept": thumbnail_concept,
        "cover_text_a": cover_text_a,
        "cover_text_b": cover_text_b,
        "caption": caption,
        "pinned_comment": pinned_comment,
    }

    raw_scenes = raw.get("scenes")
    if not isinstance(raw_scenes, list) or len(raw_scenes) == 0:
        raise ValueError("Gemini output contained no valid 'scenes' array.")

    scenes: List[Dict[str, Any]] = []
    total_annotations = 0
    seen_filenames = set()
    first_cutout_filename: Optional[str] = None
    prev_chapter = ""
    prev_template = ""
    episode_queries: Set[str] = used_queries if used_queries is not None else set()

    raw_words_total = 0
    prelim_scenes: List[Dict[str, Any]] = []

    for idx, sc in enumerate(raw_scenes):
        if not isinstance(sc, dict):
            continue
        scene_id = f"Scene{idx + 1:02d}"
        display_raw = strip_meta_filler_phrases(normalize_regional_currency(
            str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or sc.get("spokenText") or sc.get("narration_tashkeel") or "").strip(),
            topic_context=user_prompt,
        ))
        spoken_raw = strip_meta_filler_phrases(normalize_regional_currency(
            str(sc.get("tts_text") or sc.get("narration_tashkeel") or sc.get("spokenText") or display_raw).strip(),
            topic_context=user_prompt,
        ))
        display_text, spoken_text = enforce_word_parity(display_raw, strip_final_case_endings(spoken_raw))
        if not display_text:
            continue

        is_first = idx == 0
        is_last = idx == len(raw_scenes) - 1

        if is_seamless and is_last:
            ban_re = re.compile(
                r"^(?:و?\s*في\s+النهاية|و?\s*الخلاصة|خلاصة\s+القول|تذك[ّ\u0651]?ر\s+أن|تذكر\s+أن|أخيراً|ختاماً)[،,:؛\s\-—]*"
            )
            d_stripped = ban_re.sub("", display_text).strip()
            s_stripped = ban_re.sub("", spoken_text).strip()
            if d_stripped and s_stripped:
                display_text, spoken_text = enforce_word_parity(d_stripped, s_stripped)

        archetype = str(sc.get("archetype") or "").strip()
        if archetype not in VALID_ARCHETYPES:
            archetype = "hook-card" if is_first else ("peak_quote" if (is_last and platform != "youtube") else ("signature-outro" if is_last else "SplitPhilosophyScene"))
        if is_first and archetype in ("signature-outro", "SignatureOutroScene", "book-card", "BookCardScene"):
            archetype = "hook-card"
        if is_last:
            if platform != "youtube":
                raw_last_tpl = str(sc.get("template") or "").strip().lower()
                is_closing_q = display_text.strip().endswith(("؟", "?"))
                # NEVER trap the closing question inside `peak_quote` / `ArchivalDocStage`!
                if is_closing_q:
                    archetype = "twist-card"
                elif raw_last_tpl not in ("pause_dossier", "practical", "checklist", "comparison", "stat_timeline"):
                    archetype = "peak_quote"
                elif archetype in ("signature-outro", "SignatureOutroScene"):
                    archetype = "RealWorldCardScene"
            elif archetype not in ("signature-outro", "SignatureOutroScene", "LoopTakeawayScene", "peak_quote"):
                archetype = "signature-outro"

        emotion = str(sc.get("emotion") or "").strip().lower()
        if emotion not in VALID_EMOTIONS:
            emotion = "hook" if is_first else ("loop" if (is_last and is_seamless) else ("takeaway" if is_last else "philosophy"))

        sfx_cue = str(sc.get("sfxCue") or "").strip()
        if sfx_cue not in VALID_SFX:
            sfx_cue = "bass-boom" if is_first else ("chime-gold" if is_last else "page-flip")
        if sfx_cue == "bass-boom" and not is_first and not is_last:
            sfx_cue = "chime-gold"

        assets_out: List[Dict[str, Any]] = []
        salvaged_asset_prompt = ""
        primary_motif = "chess" if is_first else ("book" if "book" in archetype.lower() else "bust")
        if not (platform == "youtube" and archetype in ("signature-outro", "SignatureOutroScene")):
            raw_assets = sc.get("assets") if isinstance(sc.get("assets"), list) else []
            for a_idx, a in enumerate(raw_assets[:2]):
                if isinstance(a, str):
                    if _is_existing_local_public_asset(a, slug, Path("public")):
                        assets_out.append({"id": sanitize_asset_id(Path(a).stem, f"scene{idx + 1:02d}-asset-{a_idx + 1}"), "filename": Path(a).name, "localPath": a, "type": "cutout", "motif": primary_motif})
                    continue
                if not isinstance(a, dict):
                    continue
                raw_ap = str(a.get("prompt") or "").strip()
                if (
                    raw_ap
                    and re.search(r"[A-Za-z]", raw_ap)
                    and not _PLACEHOLDER_ASSET_PROMPT_RE.search(raw_ap)
                    and not salvaged_asset_prompt
                ):
                    salvaged_asset_prompt = raw_ap
                motif = str(a.get("motif") or "bust").strip().lower()
                if motif not in VALID_MOTIFS:
                    motif = "bust"
                if a_idx == 0:
                    primary_motif = motif
                cand_local = str(a.get("localPath") or a.get("filename") or "").strip()
                if not cand_local or not _is_existing_local_public_asset(cand_local, slug, Path("public")):
                    # Strip hallucinated non-existent local filenames emitted by LLM (e.g. street-queue-scene.png)
                    continue
                aid = sanitize_asset_id(str(a.get("id") or ""), f"scene{idx + 1:02d}-asset-{a_idx + 1}")
                fname = Path(cand_local).name
                if fname in seen_filenames:
                    fname = f"{scene_id.lower()}-{fname}"
                seen_filenames.add(fname)
                atype = "backdrop" if a.get("type") == "backdrop" else "cutout"
                if atype == "cutout" and first_cutout_filename is None:
                    first_cutout_filename = fname
                assets_out.append(
                    {
                        "id": aid,
                        "filename": fname,
                        "localPath": str(a.get("localPath") or f"assets/{slug}/{fname}"),
                        "prompt": raw_ap or f"editorial visual matching {scene_id} ({motif})",
                        "type": atype,
                        "motif": motif,
                        **({"tint": a["tint"]} if a.get("tint") in ("obsidian", "gold", "crimson", "parchment", "monochrome") else {}),
                        **({"bottomFeather": True} if a.get("bottomFeather") or motif in ("bust", "pillar") else {}),
                    }
                )

        annotations_out: List[Dict[str, Any]] = []
        raw_anns = sc.get("annotations") if isinstance(sc.get("annotations"), list) else []
        for ann in raw_anns[:1]:
            if total_annotations >= 2 or not isinstance(ann, dict):
                break
            atype = str(ann.get("type") or "")
            if atype in ("circle", "underline", "cross-out", "bracket"):
                annotations_out.append(
                    {
                        "type": atype,
                        "color": ann.get("color") or "crimson",
                        "atProgress": float(ann.get("atProgress") or 0.28),
                        "strokeWidth": 7,
                        "insetPct": 11,
                    }
                )
                total_annotations += 1

        word_count = max(1, len([t for t in display_text.split() if _is_word_token(t)]))
        raw_words_total += word_count

        scene_obj: Dict[str, Any] = {
            "id": scene_id,
            "archetype": archetype,
            "narration": display_text,
            "narration_tashkeel": spoken_text,
            "displayText": display_text,
            "spokenText": spoken_text,
            "emotion": emotion,
            "sfxCue": sfx_cue,
            "highlightWords": pick_highlight_words(display_text, sc.get("highlightWords")),
            "assets": assets_out,
            "annotations": annotations_out,
            "_wordCount": word_count,
        }

        # Preserve ALL Visual Director 5D & explicit English Flux prompt fields (never silently drop them!)
        for prompt_key in (
            "flux_prompt",
            "editorial_scene_prompt",
            "literal_prop_prompt",
            "visual_prompt",
            "image_prompt",
            "imagePrompt",
            "positive_prompt",
            "broll_query",
            "search_query",
            "english_prompt",
            "literal_subject",
            "scene_setting",
            "core_action",
            "shot_evidence",
        ):
            pv = sc.get(prompt_key)
            if isinstance(pv, str) and pv.strip():
                scene_obj[prompt_key] = pv.strip()
        if salvaged_asset_prompt and not scene_obj.get("literal_prop_prompt") and not scene_obj.get("flux_prompt"):
            scene_obj["literal_prop_prompt"] = salvaged_asset_prompt
        if isinstance(sc.get("tags_5d"), dict) and sc["tags_5d"]:
            scene_obj["tags_5d"] = dict(sc["tags_5d"])

        # Clean optional card/editorial fields (strictly Arabic for editorial labels; never English/prompt leakage)
        arabic_strict_keys = {
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "quoteText",
            "highlightPhrase",
            "highlightCuePhrase",
            "line2CuePhrase",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
            "illustrationCuePhrase",
            "checkmarkCuePhrase",
        }
        for str_key in (
            "secondaryText",
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "quoteText",
            "highlightPhrase",
            "highlightCuePhrase",
            "line2CuePhrase",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
            "clockLabel",
            "illustrationCuePhrase",
            "checkmarkCuePhrase",
        ):
            val = sc.get(str_key)
            if isinstance(val, str) and val.strip():
                if str_key == "quoteText":
                    lines = [ensure_arabic_field(l) for l in val.splitlines()]
                    lines = [l for l in lines if l]
                    if lines:
                        scene_obj[str_key] = "\n".join(lines[:3])
                elif str_key == "clockLabel":
                    cleaned_clock = clean_label(val)
                    if re.search(r"0?2:00", cleaned_clock) and not re.search(
                        r"0?2:00|2\s*am|الثانية", user_prompt, re.IGNORECASE
                    ):
                        continue
                    if cleaned_clock:
                        scene_obj[str_key] = cleaned_clock
                elif str_key in arabic_strict_keys:
                    cleaned_ar = ensure_arabic_field(val)
                    if cleaned_ar:
                        scene_obj[str_key] = cleaned_ar
                else:
                    cleaned_sec = clean_label(val)
                    if cleaned_sec and not PROMPT_NOISE_RE.search(cleaned_sec):
                        scene_obj[str_key] = cleaned_sec

        # Guarantee book-card always carries a valid Arabic bookTitle & clean Arabic bookSubtitle
        if archetype in ("book-card", "BookCardScene"):
            if not scene_obj.get("bookTitle"):
                m_book = re.search(
                    r"(?:في\s+)?كتاب\s+([^\s،.؛:!؟]+(?:\s+[^\s،.؛:!؟]+){0,3})",
                    display_text,
                )
                scene_obj["bookTitle"] = (
                    book_title_ar
                    or (
                        f"كتاب {m_book.group(1).strip()}"
                        if m_book and ARABIC_CHAR_RE.search(m_book.group(1))
                        else (title if ARABIC_CHAR_RE.search(title) else "ملخص الكتاب")
                    )
                )
            if not scene_obj.get("bookSubtitle") and author_ar:
                scene_obj["bookSubtitle"] = author_ar

        # Guarantee author-quote highlightPhrase matches words in quoteText (preferring final line)
        if archetype in ("author-quote", "AuthorQuoteScene") and scene_obj.get("quoteText"):
            q_lines = [l.strip() for l in scene_obj["quoteText"].splitlines() if l.strip()]
            last_line = q_lines[-1] if q_lines else scene_obj["quoteText"]
            hp = scene_obj.get("highlightPhrase", "")
            hp_norms = [normalize_arabic(w) for w in hp.split() if normalize_arabic(w)]
            q_norm_text = " ".join(normalize_arabic(w) for w in scene_obj["quoteText"].split())
            if not hp_norms or not all(tok in q_norm_text for tok in hp_norms):
                last_tokens = last_line.split()
                tail_n = 3 if len(last_tokens) >= 4 else min(2, len(last_tokens))
                if tail_n > 0:
                    scene_obj["highlightPhrase"] = " ".join(last_tokens[-tail_n:])

        if sc.get("highlighterColor") in ("crimson", "gold"):
            scene_obj["highlighterColor"] = sc["highlighterColor"]

        if isinstance(sc.get("steps"), list) and sc["steps"]:
            cleaned_steps = [clean_label(str(s)) for s in sc["steps"] if clean_label(str(s))]
            heading_ref = str(scene_obj.get("hookHeadline") or scene_obj.get("secondaryText") or "").strip()
            deduped_steps = deduplicate_list_title_from_items(heading_ref, cleaned_steps)
            if len(deduped_steps) >= 2:
                scene_obj["steps"] = deduped_steps
            elif cleaned_steps:
                scene_obj["steps"] = cleaned_steps

        if isinstance(sc.get("dossier_items"), list) and sc["dossier_items"]:
            cleaned_items = [clean_label(str(it)) for it in sc["dossier_items"] if clean_label(str(it))]
            heading_ref = str(scene_obj.get("hookHeadline") or scene_obj.get("dossierTag") or scene_obj.get("secondaryText") or "").strip()
            deduped_items = deduplicate_list_title_from_items(heading_ref, cleaned_items)
            if len(deduped_items) >= 2:
                scene_obj["dossier_items"] = deduped_items[:5]
            elif cleaned_items:
                scene_obj["dossier_items"] = cleaned_items[:5]
        if isinstance(sc.get("margin_note"), str) and sc["margin_note"].strip():
            cleaned_mn = ensure_arabic_field(sc["margin_note"]) or clean_label(sc["margin_note"])
            if cleaned_mn and not PROMPT_NOISE_RE.search(cleaned_mn):
                scene_obj["margin_note"] = cleaned_mn

        ka = sc.get("kineticAccent")
        if isinstance(ka, dict) and ka.get("type") in ("counter", "timeline", "badge"):
            ka_clean: Dict[str, Any] = {"type": ka["type"]}
            if ka.get("label"):
                ka_clean["label"] = clean_label(str(ka["label"]))
            if ka.get("from") is not None:
                ka_clean["from"] = int(ka["from"])
            if ka.get("to") is not None:
                ka_clean["to"] = int(ka["to"])
            if ka.get("prefix"):
                ka_clean["prefix"] = str(ka["prefix"])
            if ka.get("suffix"):
                ka_clean["suffix"] = str(ka["suffix"])
            if isinstance(ka.get("ticks"), list):
                ka_clean["ticks"] = [clean_label(str(t)) for t in ka["ticks"][:4]]
            ka_clean["atProgress"] = float(ka.get("atProgress") or 0.25)
            ka_sanitized = sanitize_metric_unit(ka_clean, display_text)
            if ka_sanitized["type"] != "counter" or (ka_sanitized.get("to") is not None and is_number_grounded_in_text(ka_sanitized["to"], display_text)):
                scene_obj["kineticAccent"] = ka_sanitized

        if isinstance(sc.get("motion_beats"), list) and sc["motion_beats"]:
            scene_obj["motion_beats"] = sc["motion_beats"]
        if sc.get("silence_intro") is not None:
            scene_obj["silence_intro"] = bool(sc["silence_intro"])
        if sc.get("re_hook") is not None:
            scene_obj["re_hook"] = bool(sc["re_hook"])

        if platform == "youtube":
            raw_ch = clean_label(sc.get("chapterTitle"))
            raw_ch = re.sub(r"\s+(?:عام|في|منذ|حتى|إلى|من|عن|عند|بين)$", "", raw_ch).strip(" ،:-")
            ch_title = raw_ch if len(raw_ch.split()) >= 2 else (prev_chapter or "مدخل التحقيق")
            ch_num = sc.get("chapterNumber")
            is_ch_start = bool(sc.get("isChapterStart")) or (ch_title != prev_chapter) or is_first
            if ch_title != prev_chapter or is_first:
                prev_chapter = ch_title
            scene_obj["chapterTitle"] = ch_title
            if isinstance(ch_num, int) and ch_num > 0:
                scene_obj["chapterNumber"] = ch_num
            scene_obj["isChapterStart"] = is_ch_start
            if isinstance(sc.get("visual_beats"), list) and sc["visual_beats"]:
                scene_obj["visual_beats"] = sc["visual_beats"]

        if isinstance(sc.get("book_title_en"), str) and sc["book_title_en"].strip():
            scene_obj["book_title_en"] = sc["book_title_en"].strip()
        elif book_title_en and archetype in ("book-card", "BookCardScene"):
            scene_obj["book_title_en"] = book_title_en
        if isinstance(sc.get("author_en"), str) and sc["author_en"].strip():
            scene_obj["author_en"] = sc["author_en"].strip()
        elif author_en and archetype in ("book-card", "BookCardScene"):
            scene_obj["author_en"] = author_en

        comp = sc.get("comparisonData")
        if isinstance(comp, dict):
            comp_clean: Dict[str, Any] = {}
            for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
                if isinstance(comp.get(ck), str) and comp[ck].strip():
                    comp_clean[ck] = clean_label(comp[ck])
            for ck in ("sideAMotif", "sideBMotif"):
                if isinstance(comp.get(ck), str) and comp[ck].strip():
                    comp_clean[ck] = comp[ck].strip()
            for vk in ("sideAVerdict", "sideBVerdict", "positiveSide", "top_verdict", "bottom_verdict", "positive_side", "left_verdict", "right_verdict"):
                if comp.get(vk) is not None:
                    comp_clean[vk] = comp[vk]
            for qk, default_m in (("sideAQueryEn", "chess"), ("sideBQueryEn", "handshake")):
                if comp_clean.get("sideALabel") or comp_clean.get("sideBLabel"):
                    comp_clean[qk] = sanitize_visual_query(
                        comp.get(qk), idx, episode_queries, fallback_motif=default_m
                    )
            if comp_clean.get("sideALabel") or comp_clean.get("sideBLabel"):
                scene_obj["comparisonData"] = classify_comparison_polarity(comp_clean)

        stat = sc.get("statData")
        if isinstance(stat, dict):
            stat_clean: Dict[str, Any] = {}
            raw_val = stat.get("value")
            if raw_val is None:
                raw_val = stat.get("to") if stat.get("to") is not None else (stat.get("target") if stat.get("target") is not None else stat.get("end"))
            if raw_val is not None:
                try:
                    stat_clean["value"] = float(raw_val) if "." in str(raw_val) else int(raw_val)
                except Exception:
                    pass
            raw_from = stat.get("from") if stat.get("from") is not None else stat.get("start")
            if raw_from is not None:
                try:
                    stat_clean["from"] = float(raw_from) if "." in str(raw_from) else int(raw_from)
                except Exception:
                    pass
            for sk in ("prefix", "suffix"):
                if isinstance(stat.get(sk), str):
                    stat_clean[sk] = stat[sk]
            for ak in ("unitLabel", "subtitle"):
                if isinstance(stat.get(ak), str) and stat[ak].strip():
                    stat_clean[ak] = clean_label(stat[ak])
            if stat.get("isYear") is not None:
                stat_clean["isYear"] = bool(stat["isYear"])
            if isinstance(stat.get("timelineTicks"), list):
                stat_clean["timelineTicks"] = [
                    clean_label(str(t)) for t in stat["timelineTicks"][:4] if clean_label(str(t))
                ]
            if stat_clean.get("value") is None and isinstance(stat_clean.get("timelineTicks"), list) and stat_clean["timelineTicks"]:
                tick_nums = [
                    float(m) if "." in m else int(m)
                    for m in re.findall(r"\b(\d{1,5}(?:\.\d+)?)\b", " ".join(stat_clean["timelineTicks"]))
                ]
                if tick_nums:
                    stat_clean["value"] = tick_nums[-1]
                    if stat_clean.get("from") is None and len(tick_nums) >= 2:
                        stat_clean["from"] = tick_nums[0]
            if stat_clean:
                stat_sanitized = sanitize_metric_unit(stat_clean, display_text)
                if stat_sanitized.get("value") is not None and is_number_grounded_in_text(stat_sanitized["value"], display_text):
                    scene_obj["statData"] = stat_sanitized

        # Resolve semantic behavioral template and enforce ZERO consecutive duplicates
        cand_tpl = str(sc.get("template") or "").strip().lower()
        if cand_tpl not in VALID_TEMPLATES:
            cand_tpl = DEFAULT_TEMPLATE_BY_ARCHETYPE.get(archetype, "cutout_story")
        if is_first and cand_tpl == "book_reveal":
            cand_tpl = "hook"
        if cand_tpl == "comparison" and "comparisonData" not in scene_obj:
            cand_tpl = "cutout_story"
        if cand_tpl == "stat_timeline" and "statData" not in scene_obj:
            cand_tpl = "cutout_story"
        if cand_tpl == "pause_dossier":
            literal_pause_re = re.compile(r"(?:—|-)?\s*(?:أوقف\s+الشاشة(?:\s+للقراءة)?|إيقاف\s+مؤقت)\s*")
            for pk in ("hookHeadline", "secondaryText", "stampText", "dossierTag"):
                if isinstance(scene_obj.get(pk), str):
                    cleaned_pk = literal_pause_re.sub(" ", scene_obj[pk]).strip(" -—،:")
                    if cleaned_pk:
                        scene_obj[pk] = cleaned_pk
                    else:
                        scene_obj.pop(pk, None)
            if "dossier_items" not in scene_obj or len(scene_obj["dossier_items"]) < 3:
                fallback_items = list(scene_obj.get("steps") or [])
                chunks = [c.strip() for c in re.split(r"[،؛.!؟\n]+", display_text) if len(c.strip().split()) >= 2]
                heading_ref_n = normalize_arabic(str(scene_obj.get("hookHeadline") or scene_obj.get("secondaryText") or ""))
                for ch in chunks:
                    if len(fallback_items) >= 4:
                        break
                    cl = clean_label(ch)
                    if cl and normalize_arabic(cl) != heading_ref_n and cl not in fallback_items:
                        fallback_items.append(_condense_arabic_clause_cleanly(cl, min_words=2, max_words=6))
                if fallback_items:
                    scene_obj["dossier_items"] = fallback_items[:4]
                else:
                    scene_obj.pop("dossier_items", None)
            else:
                scene_obj["dossier_items"] = scene_obj["dossier_items"][:4]
            if not scene_obj.get("margin_note") and scene_obj.get("fieldNoteAction"):
                scene_obj["margin_note"] = clean_label(str(scene_obj["fieldNoteAction"]))
            if not scene_obj.get("dossierTag") and book_title_ar:
                scene_obj["dossierTag"] = book_title_ar
            if not scene_obj.get("stampText"):
                derived_stamp = pick_dramatic_stamp(display_text, None, emotion=emotion, book_title_ar=book_title_ar)
                if derived_stamp:
                    scene_obj["stampText"] = derived_stamp
            else:
                sanitized_st = sanitize_stamp_text(scene_obj.get("stampText"), display_text, book_title_ar=book_title_ar)
                if sanitized_st:
                    scene_obj["stampText"] = sanitized_st
                else:
                    scene_obj.pop("stampText", None)

        if is_last and platform != "youtube":
            # Closing question MUST render as an expressive visual scene, NEVER ArchivalDocStage (`peak_quote`)!
            if display_text.strip().endswith(("؟", "?")):
                cand_tpl = "cutout_story"
                scene_obj.pop("quoteText", None)
                scene_obj["is_closing_question"] = True
            else:
                cand_tpl = "cutout_story" if any(s.get("template") in ("peak_quote", "pause_dossier") for s in prelim_scenes) else "peak_quote"
                if cand_tpl == "peak_quote" and not scene_obj.get("quoteText"):
                    scene_obj["quoteText"] = display_text

        if cand_tpl == prev_template:
            rotation = [
                DEFAULT_TEMPLATE_BY_ARCHETYPE.get(archetype, ""),
                "cutout_story",
                "practical",
                "peak_quote",
                "hook",
                "book_reveal",
            ]
            for opt in rotation:
                if not opt or opt == prev_template:
                    continue
                if is_first and opt == "book_reveal":
                    continue
                if is_last and platform != "youtube" and opt != "peak_quote":
                    continue
                if opt == "book_reveal" and archetype in ("signature-outro", "SignatureOutroScene"):
                    continue
                cand_tpl = opt
                break

        prev_template = cand_tpl
        scene_obj["template"] = cand_tpl

        raw_mode_sc = str(sc.get("visual_mode") or "").strip().lower()
        entity_name_sc = str(sc.get("entity_name") or "").strip()
        if raw_mode_sc in ("photo", "archival_person", "graphic_only"):
            resolved_visual_mode = raw_mode_sc
        elif entity_name_sc:
            resolved_visual_mode = "archival_person"
        elif (is_last and cand_tpl == "peak_quote") or cand_tpl in ("book_reveal", "comparison", "practical"):
            resolved_visual_mode = "graphic_only"
        else:
            resolved_visual_mode = "photo"
        if is_first and resolved_visual_mode == "graphic_only":
            resolved_visual_mode = "photo"

        scene_obj["visual_mode"] = resolved_visual_mode
        if entity_name_sc:
            scene_obj["entity_name"] = entity_name_sc

        if resolved_visual_mode == "graphic_only":
            scene_obj["image_query"] = ""
            scene_obj["visual_search_query_en"] = ""
            scene_obj["assets"] = []
        else:
            concrete_q = sanitize_visual_query(
                sc.get("image_query") or sc.get("visual_search_query_en") or entity_name_sc,
                idx,
                episode_queries,
                fallback_motif=primary_motif,
                author_en=author_en,
                book_title_en=book_title_en,
                is_hook_scene=(idx == 0 or cand_tpl == "hook"),
                spoken_text=display_text,
                topic_context=user_prompt,
            )
            scene_obj["image_query"] = concrete_q
            scene_obj["visual_search_query_en"] = concrete_q

        # Guarantee unique visual card headlines without repeating verbatim narration sentences
        for card_key, lim in (("hookHeadline", 5), ("secondaryText", 5), ("fieldNoteAction", 5)):
            if scene_obj.get(card_key):
                scene_obj[card_key] = _condense_card_label(str(scene_obj[card_key]), display_text, max_words=lim)

        prelim_scenes.append(scene_obj)

    if not prelim_scenes:
        raise ValueError("No valid scenes remained after post-processing.")

    # Prevent any intermediate scene from ending on a dangling Arabic conjunction (`لأن`, `و`, `ثم`, `لكن`...)
    dangling_ends = {
        "لان", "لأن", "و", "او", "أو", "ثم", "لكن", "حيث",
        "ان", "أن", "إن", "بينما", "عندما", "اذا", "إذا", "كي", "لكي", "لذلك",
    }
    for i in range(len(prelim_scenes) - 1):
        cur_sc = prelim_scenes[i]
        nxt_sc = prelim_scenes[i + 1]
        d_toks = [t for t in cur_sc["displayText"].split() if _is_word_token(t)]
        s_toks = [t for t in cur_sc["spokenText"].split() if _is_word_token(t)]
        if len(d_toks) >= 4 and len(d_toks) == len(s_toks):
            last_norm = normalize_arabic(d_toks[-1].strip("،؛.!؟:-\"'()«»—…"))
            if last_norm in dangling_ends:
                moved_d = d_toks.pop()
                moved_s = s_toks.pop()
                d_toks[-1] = d_toks[-1].rstrip("،,") + ("،" if not d_toks[-1].endswith((".", "!", "؟")) else "")
                s_toks[-1] = s_toks[-1].rstrip("،,—…") + ("،" if not s_toks[-1].endswith((".", "!", "؟")) else "")
                cur_d = " ".join(d_toks)
                cur_s = " ".join(s_toks)
                nxt_d = f"{moved_d} {nxt_sc['displayText']}".strip()
                nxt_s = f"{moved_s} {nxt_sc['spokenText']}".strip()
                cur_sc["displayText"], cur_sc["spokenText"] = enforce_word_parity(cur_d, cur_s)
                cur_sc["narration"] = cur_sc["displayText"]
                cur_sc["narration_tashkeel"] = cur_sc["spokenText"]
                nxt_sc["displayText"], nxt_sc["spokenText"] = enforce_word_parity(nxt_d, nxt_s)
                nxt_sc["narration"] = nxt_sc["displayText"]
                nxt_sc["narration_tashkeel"] = nxt_sc["spokenText"]
                cur_sc["_wordCount"] = len([t for t in cur_sc["displayText"].split() if _is_word_token(t)])
                nxt_sc["_wordCount"] = len([t for t in nxt_sc["displayText"].split() if _is_word_token(t)])
                cur_sc["highlightWords"] = pick_highlight_words(cur_sc["displayText"], cur_sc.get("highlightWords"))
                nxt_sc["highlightWords"] = pick_highlight_words(nxt_sc["displayText"], nxt_sc.get("highlightWords"))
    # Split any oversized vertical intermediate scene (> 12 words) ONLY at clean Arabic sentence/clause boundaries
    prompt_ar_words_cnt = len([w for w in (user_prompt or "").split() if ARABIC_CHAR_RE.search(w)])
    if platform != "youtube" and prompt_ar_words_cnt < 96:
        max_vertical_scenes = 9
        split_scenes: List[Dict[str, Any]] = []
        for idx_p, sc in enumerate(prelim_scenes):
            d_words = [t for t in sc["displayText"].split() if _is_word_token(t)]
            is_edge_scene = idx_p == 0 or idx_p == len(prelim_scenes) - 1
            if (
                not is_edge_scene
                and len(d_words) > 12
                and len(prelim_scenes) < max_vertical_scenes
                and sc.get("template") not in ("comparison", "stat_timeline", "book_reveal", "pause_dossier")
            ):
                s_all = sc["spokenText"].split()
                s_words = [t for t in s_all if _is_word_token(t)]
                sentence_slices = slice_arabic_sentences(
                    sc["displayText"],
                    max_words_per_slice=max(8, (len(d_words) * 2) // 3),
                    min_words_per_slice=3,
                )
                split_left_wc = 0
                if len(sentence_slices) >= 2:
                    split_left_wc = len([t for t in sentence_slices[0].split() if _is_word_token(t)])
                if (
                    len(s_words) == len(d_words)
                    and 3 <= split_left_wc <= len(d_words) - 3
                ):
                    d_left = sentence_slices[0]
                    d_right = " ".join(sentence_slices[1:]).strip()
                    s_left, s_right = " ".join(s_words[:split_left_wc]), " ".join(s_words[split_left_wc:])
                    ld, ls = enforce_word_parity(d_left, s_left)
                    rd, rs = enforce_word_parity(d_right, s_right)
                    sc["displayText"], sc["spokenText"] = ld, ls
                    sc["narration"], sc["narration_tashkeel"] = ld, ls
                    sc["_wordCount"] = len([t for t in ld.split() if _is_word_token(t)])
                    sc["highlightWords"] = pick_highlight_words(ld, sc.get("highlightWords"))
                    alt_tpl = "practical" if sc.get("template") != "practical" else "cutout_story"
                    right_assets = []
                    for a_i, orig_a in enumerate((sc.get("assets") or [])[:1]):
                        if isinstance(orig_a, dict):
                            ra_id = sanitize_asset_id(f"{orig_a.get('id') or 'asset'}-b", f"scene{idx_p + 1:02d}b-asset")
                            right_assets.append({**orig_a, "id": ra_id, "filename": f"{ra_id}.png"})
                    right_sc = {
                        "id": sc["id"],
                        "archetype": "RealityTensionScene" if alt_tpl == "cutout_story" else "PracticalBlueprintScene",
                        "narration": rd,
                        "narration_tashkeel": rs,
                        "displayText": rd,
                        "spokenText": rs,
                        "emotion": sc.get("emotion") or "revelation",
                        "sfxCue": "page-flip",
                        "highlightWords": pick_highlight_words(rd, None),
                        "assets": right_assets,
                        "annotations": [],
                        "template": alt_tpl,
                        "visual_search_query_en": sanitize_visual_query(
                            f"{author_en} portrait shadow" if author_en else "close up portrait dramatic lighting serious face",
                            idx_p + 10,
                            episode_queries,
                        ),
                        "_wordCount": len([t for t in rd.split() if _is_word_token(t)]),
                    }
                    split_scenes.extend([sc, right_sc])
                    continue
            split_scenes.append(sc)
        if len(split_scenes) != len(prelim_scenes):
            for re_i, item_sc in enumerate(split_scenes):
                item_sc["id"] = f"Scene{re_i + 1:02d}"
            prelim_scenes = split_scenes

    blueprint_id = "athar_youtube_ar" if platform == "youtube" else "athar_tiktok_ar"
    bp = get_blueprint(blueprint_id)

    # Enforce Track-A/B card density (2-3 list items only; 3-6 word concise non-verbatim copy)
    # & strip accidental author-name mentions from Track-A spoken narration.
    author_variants = [
        clean_label(v)
        for v in (author_ar, author_en)
        if v and len(clean_label(v)) >= 3
    ]
    for idx_c, sc in enumerate(prelim_scenes):
        if bp.forbid_author_name_in_audio and author_variants:
            for av in author_variants:
                for txt_key in ("displayText", "spokenText", "narration", "narration_tashkeel"):
                    raw_val = str(sc.get(txt_key) or "")
                    if av in raw_val:
                        cleaned_val = re.sub(rf"\s*[—\-–:,]?\s*{re.escape(av)}\b", "", raw_val).strip()
                        cleaned_val = re.sub(r"\s+", " ", cleaned_val).strip()
                        if cleaned_val:
                            sc[txt_key] = cleaned_val
            d_clean, s_clean = enforce_word_parity(
                str(sc.get("displayText") or ""),
                str(sc.get("spokenText") or ""),
            )
            sc["displayText"], sc["spokenText"] = d_clean, s_clean
            sc["narration"], sc["narration_tashkeel"] = d_clean, s_clean
            sc["_wordCount"] = len([t for t in d_clean.split() if _is_word_token(t)])

        raw_steps = sc.get("steps") if isinstance(sc.get("steps"), list) else None
        if raw_steps is not None:
            card_res = enforce_card_copy_constraints(
                str(sc.get("hookHeadline") or sc.get("secondaryText") or ""),
                subtitle_text=str(sc.get("displayText") or ""),
                items=[str(x) for x in raw_steps],
                min_words=bp.min_card_words,
                max_words=bp.max_card_words,
            )
            if not card_res["list_allowed"]:
                # Forbid numbered list template when item count < 2 or > 3
                sc["steps"] = []
                if str(sc.get("template") or "").lower() == "practical":
                    sc["template"] = "cutout_story"
                if str(sc.get("archetype") or "") == "PracticalBlueprintScene":
                    sc["archetype"] = "RealWorldCardScene"
            else:
                sc["steps"] = card_res["items"]

        for hl_key in ("hookHeadline", "secondaryText", "headline", "cardHeadline"):
            if sc.get(hl_key):
                max_w = 4 if (idx_c == 0 and hl_key == "hookHeadline") else bp.max_card_words
                hl_res = enforce_card_copy_constraints(
                    str(sc[hl_key]),
                    subtitle_text=str(sc.get("displayText") or ""),
                    min_words=min(bp.min_card_words, max_w),
                    max_words=max_w,
                )
                sc[hl_key] = hl_res["headline"]

    raw_words_total = sum(int(sc.get("_wordCount") or 1) for sc in prelim_scenes)

    # Split any closing rhetorical question (`؟`, e.g. `فهل وقعت في هذا الفخ مؤخراً؟`) out of peak_quote/archival_doc
    # into its own snappy final kinetic beat (`1.5s–2.5s`) with active karaoke captions & decisive `فخ` stamp!
    prelim_scenes = split_closing_question_from_doc_scene(prelim_scenes)

    # Cap ArchivalDocStage-triggering templates (`peak_quote`, `pause_dossier`, `document_highlighter`, `book_reveal`)
    # at MAX 1 per Short, NEVER back-to-back, and NEVER on the closing question!
    if platform != "youtube":
        doc_card_count = 0
        for i_doc, sc_doc in enumerate(prelim_scenes):
            tpl_d = str(sc_doc.get("template") or "").strip().lower()
            is_doc_tpl = tpl_d in ("peak_quote", "pause_dossier", "document_highlighter", "archival_doc", "book_reveal")
            is_last_q = i_doc == len(prelim_scenes) - 1 and str(sc_doc.get("displayText") or "").strip().endswith(("؟", "?"))
            if is_doc_tpl and (is_last_q or doc_card_count >= 1 or (i_doc > 0 and str(prelim_scenes[i_doc - 1].get("template") or "").lower() in ("peak_quote", "pause_dossier", "document_highlighter", "archival_doc", "book_reveal"))):
                sc_doc["template"] = "cutout_story"
                sc_doc.pop("quoteText", None)
                if is_last_q:
                    sc_doc["archetype"] = "twist-card"
                    sc_doc["is_closing_question"] = True
            elif is_doc_tpl:
                doc_card_count += 1
    elif len(prelim_scenes) >= 4 and not any(s.get("template") == "peak_quote" for s in prelim_scenes):
        for i in range(len(prelim_scenes) - 1, 0, -1):
            prev_t = prelim_scenes[i - 1].get("template")
            next_t = prelim_scenes[i + 1].get("template") if i + 1 < len(prelim_scenes) else ""
            if prev_t != "peak_quote" and next_t != "peak_quote" and prelim_scenes[i].get("template") not in ("comparison", "stat_timeline", "book_reveal", "pause_dossier"):
                prelim_scenes[i]["template"] = "peak_quote"
                prelim_scenes[i].setdefault("quoteText", prelim_scenes[i]["displayText"])
                break

    # Scale estimatedDurationSec at urgent 150 WPM (2.5 wps + 0.065s cut tail) for 9:16 vertical
    min_scene_sec = 2.0 if raw_mode == "loop_shock_15s" else 2.2
    for idx_e, sc in enumerate(prelim_scenes):
        wc = sc.pop("_wordCount", 10)
        if platform != "youtube":
            est = max(min_scene_sec, wc / 2.5 + 0.065)
            if idx_e == len(prelim_scenes) - 1 and sc.get("template") == "peak_quote":
                est = min(3.0, max(2.2, est))
        else:
            est = max(2.8, wc / 2.25 + 0.35)
        list_items_count = max(
            len(sc.get("steps") or []) if isinstance(sc.get("steps"), list) else 0,
            len(sc.get("dossier_items") or []) if isinstance(sc.get("dossier_items"), list) else 0,
        )
        if sc.get("template") == "pause_dossier":
            est = min(4.6 if list_items_count >= 3 else 3.8, max(3.0 if list_items_count >= 2 else 2.5, est))
        elif sc.get("template") in ("practical", "list", "numbered_list") and list_items_count >= 2 and raw_mode != "loop_shock_15s":
            # Ensure comfortable viewer reading time for 2-3 list points
            min_read_sec = 3.8 if list_items_count == 2 else 4.5
            est = max(est, min_read_sec)
        sc["estimatedDurationSec"] = round(est, 2)
        if platform == "youtube" and str(sc.get("archetype") or "") not in ("signature-outro", "SignatureOutroScene"):
            raw_beats = sc.get("visual_beats") if isinstance(sc.get("visual_beats"), list) else []
            valid_modules = {
                "archival_photo",
                "animated_chart",
                "map_route",
                "rapid_counter",
                "decision_flow",
                "vs_comparison",
                "newspaper_highlight",
                "clean_typography",
            }
            norm_beats: List[Dict[str, Any]] = []
            for b_idx, b in enumerate(raw_beats[:5]):
                if not isinstance(b, dict):
                    continue
                mod = str(b.get("module") or "archival_photo").strip()
                if mod not in valid_modules:
                    mod = "archival_photo"
                norm_beats.append({
                    **b,
                    "id": str(b.get("id") or f"beat-{b_idx + 1}"),
                    "module": mod,
                    "headline": clean_label(b.get("headline") or ""),
                    "sublabel": clean_label(b.get("sublabel") or ""),
                    "startFraction": float(b.get("startFraction") if b.get("startFraction") is not None else (b_idx / max(1, len(raw_beats)))),
                    "endFraction": float(b.get("endFraction") if b.get("endFraction") is not None else ((b_idx + 1) / max(1, len(raw_beats)))),
                })
            # Enforce kinetic visual beat cadence every ~2.5-5.0s across longer scenes
            desired_beats = max(2, min(4, int(round(est / 3.5))))
            if len(norm_beats) < 2:
                d_txt = str(sc.get("displayText") or "")
                clauses = [c.strip() for c in re.split(r"[،؛.!؟\n]+", d_txt) if len(c.strip().split()) >= 2]
                nums = re.findall(r"\d+(?:[.,]\d+)?", d_txt)
                has_map = bool(re.search(r"لندن|سنغافورة|طوكيو|نيويورك|باريس|أمريكا|بريطانيا|سوق|بورصة|London|Singapore|Tokyo|New York", d_txt, re.I))
                stat_d = sc.get("statData") if isinstance(sc.get("statData"), dict) else {}
                synth_beats: List[Dict[str, Any]] = []
                for bi in range(desired_beats):
                    s_frac = round(bi / desired_beats, 3)
                    e_frac = round((bi + 1) / desired_beats, 3)
                    clause_head = _condense_arabic_clause_cleanly(
                        clean_label(clauses[bi] if bi < len(clauses) else (sc.get("hookHeadline") or sc.get("chapterTitle") or d_txt)),
                        max_words=7,
                    )
                    if bi == 0 and str(sc.get("visual_mode") or "") != "graphic_only":
                        mod = "archival_photo"
                        beat_item: Dict[str, Any] = {"id": f"beat-{bi+1}", "module": mod, "headline": clause_head, "startFraction": s_frac, "endFraction": e_frac}
                    elif (stat_d or len(nums) >= 1) and bi == 1:
                        target_n = float(stat_d.get("value") or (nums[-1] if nums else 100))
                        beat_item = {
                            "id": f"beat-{bi+1}",
                            "module": "animated_chart",
                            "headline": clause_head,
                            "accentColor": "red" if re.search(r"خسارة|انهيار|سقوط|أزمة|فخ|خطر", d_txt) else "gold",
                            "chartPoints": [
                                {"label": "البداية", "value": max(1.0, round(target_n * 0.12, 1))},
                                {"label": "التصاعد", "value": max(2.0, round(target_n * 0.48, 1))},
                                {"label": "الذروة", "value": max(3.0, target_n), "highlight": True},
                            ],
                            "startFraction": s_frac,
                            "endFraction": e_frac,
                        }
                    elif has_map and bi == desired_beats - 1 and re.search(r"لندن|London", d_txt, re.I) and re.search(r"سنغافورة|Singapore", d_txt, re.I):
                        beat_item = {
                            "id": f"beat-{bi+1}",
                            "module": "map_route",
                            "headline": clause_head,
                            "routeFrom": "لندن",
                            "routeTo": "سنغافورة",
                            "startFraction": s_frac,
                            "endFraction": e_frac,
                        }
                    else:
                        step_list = [
                            str(s).strip()
                            for s in (sc.get("steps") or [])
                            if str(s).strip()
                        ]
                        beat_item = {
                            "id": f"beat-{bi+1}",
                            "module": "decision_flow",
                            "headline": clause_head,
                            "flowNodes": step_list[:3] if step_list else [clause_head],
                            "startFraction": s_frac,
                            "endFraction": e_frac,
                        }
                    synth_beats.append(beat_item)
                norm_beats = synth_beats
            sc["visual_beats"] = norm_beats
        apply_technique_routing_to_scene(
            sc,
            blueprint_id=blueprint_id,
            scene_index=idx_e,
            book_title=book_title_ar or book_title_en,
            is_closing=(idx_e == len(prelim_scenes) - 1),
        )
        scenes.append(sc)

    # Sentence-level pacing: tight 1.6s–2.8s on vertical Shorts / fast_test_45s (2.5s–4.0s on 16:9 long-form)
    _is_short_or_fast = (platform != "youtube") or bool(raw.get("fast_test_45s"))
    scenes = split_narration_into_sentence_beats(
        scenes,
        target_beat_sec=2.2 if _is_short_or_fast else 3.2,
        max_beat_sec=2.8 if _is_short_or_fast else 4.0,
        max_words_per_beat=8 if _is_short_or_fast else 10,
    )
    _used_broll_qs: Set[str] = set()
    _used_prop_ps: Set[str] = set()
    _raw_vb = raw.get("visual_bible") if isinstance(raw.get("visual_bible"), dict) else (raw.get("episode_visual_world") if isinstance(raw.get("episode_visual_world"), dict) else None)
    for _si, _sc in enumerate(scenes):
        enrich_scene_collage_direction(
            _sc,
            _si,
            len(scenes),
            used_broll_queries=_used_broll_qs,
            used_prop_prompts=_used_prop_ps,
            is_short_or_fast_test=_is_short_or_fast,
            book_title_ar=book_title_ar,
            visual_bible=_raw_vb,
        )
    if _is_short_or_fast:
        ms_stats = assign_shorts_motion_specs(scenes, is_short_or_fast_test=True)
        print(f"[cloud-director] wired Short motion_spec stages: {ms_stats}", flush=True)
    choreograph_transitions_and_shot_sizes(scenes)
    # Sequential station re-indexing, crisp <= 6 word Short title (zero `...` / unspoken stats) & zero duplication
    if platform != "youtube":
        reindex_short_stations(scenes)
        title = sanitize_short_title_claims(title, scenes, max_words=6)
        publish_kit["title"] = title
        cover_headline = sanitize_short_title_claims(cover_headline, scenes, max_words=6)
        enforce_episode_wide_asset_uniqueness(scenes)
    else:
        enforce_no_consecutive_asset_reuse(scenes)

    cover_asset = "cover-hero.png" if raw.get("coverPrompt") else (first_cutout_filename or "cover-hero.png")
    cover_prompt = str(raw.get("coverPrompt") or "").strip() or (
        scenes[0]["assets"][0]["prompt"] if scenes[0].get("assets") else "firm open human hand raised calmly forming a clear boundary line, warm editorial realism"
    )

    raw_fps = raw.get("fps")
    resolved_fps = (int(raw_fps) if raw_fps in (30, 60) else 30) if platform == "youtube" else 30

    voice_mp3_candidate = Path("public") / "assets" / slug / "voice.mp3"
    raw_audio_sec = raw.get("probedAudioDurationSec")
    probed_audio_sec = (
        probe_audio_duration_sec(voice_mp3_candidate)
        if voice_mp3_candidate.exists()
        else (float(raw_audio_sec) if raw_audio_sec is not None else None)
    )
    calc_frames = max(
        1,
        int(round(sum(float(sc.get("estimatedDurationSec") or 3.5) for sc in scenes) * resolved_fps)),
    )
    tail_frames_lock = round(2.5 * resolved_fps) if platform == "youtube" else (6 if resolved_fps <= 35 else 15)
    locked_total_frames = compute_locked_total_frames(
        calculated_frames=calc_frames,
        audio_duration_sec=probed_audio_sec,
        fps=resolved_fps,
        tail_frames=tail_frames_lock,
        hard_lock_to_audio=(probed_audio_sec is not None and probed_audio_sec > 0),
    )

    resolved_handle = normalize_channel_handle(channel_handle or raw.get("channel_handle"))
    raw_world = raw.get("episode_visual_world") if isinstance(raw.get("episode_visual_world"), dict) else {}
    episode_visual_world = {
        "setting": str(raw_world.get("setting") or "modern everyday human relationship environment").strip(),
        "concrete_motifs": [
            str(m).strip()
            for m in (raw_world.get("concrete_motifs") or [])
            if str(m or "").strip()
        ][:5]
        or ["firm raised hand", "closed wooden door", "glass barrier between two figures"],
        "forbidden_motifs": [
            str(m).strip()
            for m in (raw_world.get("forbidden_motifs") or [])
            if str(m or "").strip()
        ][:12]
        or ["compass", "fountain pen", "inkwell", "magnifying glass", "pocket watch", "wall clock", "typewriter", "euro bills"],
    }

    raw_dna = raw.get("episode_dna") if isinstance(raw.get("episode_dna"), dict) else {}
    raw_meta_block = raw.get("metadata") if isinstance(raw.get("metadata"), dict) else {}
    resolved_author_meta = str(
        raw_meta_block.get("author") or author_ar or author_en or ""
    ).strip()
    metadata_block: Dict[str, Any] = {
        **raw_meta_block,
        **({"author": resolved_author_meta} if resolved_author_meta else {}),
        **({"pillar_tag": pillar_tag} if pillar_tag else {}),
    }
    resolved_outro_question = str(
        outro_question
        or raw.get("outro_question")
        or raw_pk.get("outro_question")
        or ""
    ).strip()
    if not resolved_outro_question and scenes:
        last_d = str(scenes[-1].get("displayText") or "").strip()
        if last_d.endswith("؟"):
            resolved_outro_question = last_d

    caption = ensure_episode_description(
        caption_raw or caption,
        title=title,
        book_title_ar=book_title_ar,
        subtitle=subtitle,
        scenes=scenes,
        hashtags=hashtags,
        channel_handle=resolved_handle,
    )
    publish_kit["caption"] = caption

    script_json: Dict[str, Any] = {
        "slug": slug,
        "platform": platform,
        "blueprint_id": blueprint_id,
        "fps": resolved_fps,
        "lockedTotalFrames": locked_total_frames,
        **({"probedAudioDurationSec": round(probed_audio_sec, 4)} if probed_audio_sec is not None else {}),
        "theme": theme,
        "themeMode": theme_mode,
        "channel_handle": resolved_handle,
        "auto_generated": bool(auto_generated),
        "targetDurationSec": int(target_duration_sec),
        "episode_visual_world": episode_visual_world,
        "metadata": metadata_block,
        **({"outro_question": resolved_outro_question} if resolved_outro_question else {}),
        "title": title,
        "description": caption,
        "thumbnail_hook": thumbnail_hook,
        "thumbnail_concept": thumbnail_concept,
        "thumbnail_blueprint": thumbnail_concept,
        "coverHeadline": cover_headline,
        "cover_a_headline": cover_a_headline,
        "cover_b_headline": cover_b_headline,
        "subtitle": subtitle or clean_label(scenes[0]["displayText"]),
        "voice": DEFAULT_GEMINI_VOICE,
        "voice_locked": True,
        "voice_config": {
            "voice_engine": "gemini",
            "voice_locked": True,
            "elevenlabs_voice_id": DEFAULT_ELEVENLABS_VOICE_ID,
            "gemini_tts_voice": DEFAULT_GEMINI_VOICE,
        },
        "coverPrompt": cover_prompt,
        "coverAsset": cover_asset,
        **({"book_title_ar": book_title_ar} if book_title_ar else {}),
        **({"book_title_en": book_title_en} if book_title_en else {}),
        **({"author_ar": author_ar} if author_ar else {}),
        **({"author_en": author_en} if author_en else {}),
        **({"cover_search_query_en": cover_search_query_en} if cover_search_query_en else {}),
        **({"episode_dna": raw_dna} if raw_dna else {}),
        **({"viral_mode": str(raw["viral_mode"])} if raw.get("viral_mode") in ("youtube_master", "tiktok_viral") else {}),
        **({"source_dossier": raw["source_dossier"]} if isinstance(raw.get("source_dossier"), dict) else {}),
        **({"viral_spinoffs": raw["viral_spinoffs"]} if isinstance(raw.get("viral_spinoffs"), list) else {}),
        **({"test_and_compare_concepts": raw["test_and_compare_concepts"]} if isinstance(raw.get("test_and_compare_concepts"), list) else {}),
        "production_mode": raw_mode,
        "seamless_loop": is_seamless,
        "tone_intensity": resolved_tone,
        **({"file_number": resolved_file_number} if resolved_file_number else {}),
        **({"cliffhanger_ref_file": resolved_cliff_ref} if resolved_cliff_ref else {}),
        **({"source_episode_id": source_episode_id} if source_episode_id else {}),
        "postKit": {
            "caption": caption,
            "hashtags": hashtags,
            "pinnedComment": pinned_comment,
        },
        "publish_kit": publish_kit,
        "scenes": scenes,
    }

    book_slug = derive_book_slug(script_json)
    episode_dna = build_episode_dna(script_json, book_slug=book_slug)
    if is_seamless:
        episode_dna["ending_question_type"] = "حلقة لانهائية متصلة لغوياً بالافتتاحية (Seamless Loop)"
    timeline_map = build_timeline_map(script_json)
    script_json["book_slug"] = book_slug
    script_json["episode_dna"] = episode_dna
    script_json["timeline_map"] = timeline_map

    preprocess_script_dual_track(script_json)

    apply_athar_metadata_and_repairs(
        script_json,
        author_name=resolved_author_meta,
        outro_question=resolved_outro_question,
        platform=platform,
        blueprint_id=blueprint_id,
    )
    if blueprint_id == "athar_tiktok_ar":
        validation_rep = validate_athar_tiktok_script(script_json, strict=False)
        script_json["editorial_validation"] = {
            "passed": validation_rep.passed,
            "word_count": validation_rep.word_count,
            "errors": validation_rep.errors,
        }

    return {
        "title": title,
        "theme": theme,
        "book_slug": book_slug,
        "channel_handle": resolved_handle,
        "auto_generated": bool(auto_generated),
        "production_mode": raw_mode,
        "seamless_loop": is_seamless,
        "tone_intensity": resolved_tone,
        **({"file_number": resolved_file_number} if resolved_file_number else {}),
        **({"cliffhanger_ref_file": resolved_cliff_ref} if resolved_cliff_ref else {}),
        **({"source_episode_id": source_episode_id} if source_episode_id else {}),
        "cover_headline": cover_headline,
        "cover_a_headline": cover_a_headline,
        "cover_b_headline": cover_b_headline,
        "thumbnail_hook": thumbnail_hook,
        "thumbnail_concept": thumbnail_concept,
        "thumbnail_blueprint": thumbnail_concept,
        "caption": caption,
        "description": caption,
        "pinned_comment": pinned_comment,
        "publish_kit": publish_kit,
        "blueprint_id": blueprint_id,
        **({"episode_number": resolved_file_number} if resolved_file_number else {}),
        "storyboard": scenes,
        "episode_dna": episode_dna,
        "timeline_map": timeline_map,
        "script_json": script_json,
    }


def _law(item_id: str, book_ar: str, book_en: str, author_ar: str, author_en: str, theme: str, angle: str, prompt: str) -> Dict[str, str]:
    return {
        "id": item_id,
        "book_ar": book_ar,
        "book_en": book_en,
        "author_ar": author_ar,
        "author_en": author_en,
        "theme": theme,
        "angle": angle,
        "prompt": prompt,
    }


AUTOPILOT_KNOWLEDGE_BANK: List[Dict[str, str]] = [
    _law("48laws-01-outshine-master", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "لا تتفوق على من فوقك", "القانون الأول من 48 قانوناً للقوة: لماذا يدمر إظهار ذكائك أمام مديرك مستقبلك المهني دون أن يخبرك أحد؟"),
    _law("48laws-03-conceal-intentions", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "إخفاء النوايا الحقيقية", "القانون الثالث من 48 قانوناً للقوة: لماذا يفشل الصادق دائماً في كشف نواياه مبكراً وكيف يحمي الغموض خططك؟"),
    _law("48laws-04-say-less", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "هيبة قلة الكلام", "القانون الرابع من 48 قانوناً للقوة: كلما تكلمت أكثر لتثبت قيمتك، صغرت صورتك في عيون الحاضرين."),
    _law("48laws-05-reputation", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "السمعة هي خط الدفاع الأول", "القانون الخامس من 48 قانوناً للقوة: كيف تسقط مكانتك في لحظة تردد واحدة دون أي خطأ مادي؟"),
    _law("48laws-07-credit", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "حفظ الإنجاز دون احتكاك", "القانون السابع من 48 قانوناً للقوة: لماذا يأخذ غيرك الفضل على تعبك الصامت في الاجتماعات وكيف تغلق الثغرة؟"),
    _law("48laws-09-win-through-actions", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "الانتصار بالفعل لا بالجدل", "القانون التاسع من 48 قانوناً للقوة: كل جدال كلامي تكسبه يصنع لك عدواً صامتاً ينتظر فرصته."),
    _law("48laws-16-use-absence", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "قيمة الندرة والغياب", "القانون السادس عشر من 48 قانوناً للقوة: متى يجعلك حضورك الدائم رخيصاً ويمحو هيبتك مقابل انسحاب محسوب؟"),
    _law("48laws-18-isolation-danger", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "خطر الانعزال المفرط", "القانون الثامن عشر من 48 قانوناً للقوة: لماذا يحولك بناء قلعة عاجية حول نفسك إلى هدف أعمى لأبسط المؤامرات؟"),
    _law("48laws-19-know-who-dealing", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "قراءة نوع الخصم", "القانون التاسع عشر من 48 قانوناً للقوة: كيف تكتشف الشخص الذي ينتقم بصمت لسنوات بسبب إهانة عابرة؟"),
    _law("48laws-20-do-not-commit", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "استقلالية القرار بين الأطراف", "القانون العشرون من 48 قانوناً للقوة: لماذا يخسر من ينحاز بسرعة في صراعات الآخرين ولا يملك أحد زمام استقلاله؟"),
    _law("48laws-21-play-sucker", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "إخفاء دهائك مؤقتاً", "القانون الحادي والعشرون من 48 قانوناً للقوة: لماذا يستدرج التظاهر ببراءة السؤال خصمك لكشف أوراقه كاملة؟"),
    _law("48laws-28-boldness", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "تكلفة التردد القاتلة", "القانون الثامن والعشرون من 48 قانوناً للقوة: التردد في اللحظة الحاسمة يضاعف المخاطر بينما يربك الحسم خصومك."),
    _law("48laws-33-thumbscrew", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "اكتشاف نقطة الضعف العاطفية", "القانون الثالث والثلاثون من 48 قانوناً للقوة: ما الجوع الخفي في طفولة كل إنسان والذي يفتح لك مفاتيح قراره؟"),
    _law("48laws-38-think-as-you-like", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "حرية التفكير تحت قناع الانسجام", "القانون الثامن والثلاثون من 48 قانوناً للقوة: متى تساير القطيع في القشور لتحمي أفكارك الجريئة من الرفض؟"),
    _law("human-01-irrationality", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "وهم العقلانية في القرارات", "قانون اللاعقلانية من كتاب قوانين الطبيعة البشرية: كيف تتحكم مشاعرنا القديمة في قرارات نظنها منطقية تماماً؟"),
    _law("human-02-narcissism", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "فخ النرجسية المبطنة", "قانون النرجسية من كتاب قوانين الطبيعة البشرية: ثلاث علامات صامتة تكشف الشخص النرجسي في أول لقاء عمل."),
    _law("human-03-role-playing", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "كشف الأقنعة من الإشارات الصامتة", "قانون التظاهر من كتاب قوانين الطبيعة البشرية: لماذا تكشف النبرة ونظرة العين الخاطفة ما يخفيه اللسان المنمق؟"),
    _law("human-06-myopia", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "قصر النظر الزمني", "قانون قصر النظر من كتاب قوانين الطبيعة البشرية: لماذا ينفجر الإنسان أمام مشكلة اليوم وينسى اللعبة الطويلة؟"),
    _law("human-07-defensiveness", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "power", "إذابة الجدار الدفاعي", "قانون الدفاعية من كتاب قوانين الطبيعة البشرية: كلما حاولت إقناع أحد بخطئه زاد عناده، إلا بهذه الحيلة."),
    _law("human-09-shadow-side", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "الجانب المظلم المكبوت", "قانون الكبت من كتاب قوانين الطبيعة البشرية: لماذا يتسرب عدوانك المكبوت في نكات بريئة تفضح حقيقتك للآخرين؟"),
    _law("human-10-envy", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "power", "الحسد المقنّع بالمحبة", "قانون الحسد من كتاب قوانين الطبيعة البشرية: أخطر حسد هو الذي يأتي على لسان صديق يشكر نجاحك بابتسامة متوترة."),
    _law("voss-01-mirroring", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "قوة تكرار الكلمات الثلاث", "تقنية المرآة من كتاب لا تقسم الفرق أبداً: ثلاث كلمات تكررها بصوت هادئ تجعل خصمك يكشف كل ما يخفيه."),
    _law("voss-02-tactical-empathy", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "تسمية خوف الخصم علناً", "التعاطف التكتيكي عند كريس فوس: عندما تصف قلق الشخص المقابل بكلماتك قبل أن يتكلم، يسقط دفاعه فوراً."),
    _law("voss-03-power-of-no", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "لماذا تحرر كلمة لا المحاور", "مفارقة كلمة لا في التفاوض: لماذا يرتعب المحاور من قول نعم بينما تمنحه لا إحساساً بالسيطرة يجعله يلين؟"),
    _law("voss-04-thats-right", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "الفرق بين محق وأنت على حق", "خدعة المفاوض الخبير: إذا قال لك خصمك أنت محق فهو يريد التخلص منك، متى يتحقق الاختراق الحقيقي؟"),
    _law("voss-05-calibrated-how", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "إعادة القوة بسؤال كيف", "السؤال المعاير عند كريس فوس: جملة واحدة تبدأ بكيف أفعل ذلك تجعل خصمك يحل مشكلتك بدلاً من مهاجمتك."),
    _law("voss-06-accusation-audit", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "تسمية الاتهام قبل خصمك", "جرد الاتهامات في المفاوضات الصعبة: لماذا تبطل مفعول أخطر انتقادات خصمك حين تنطقها أنت أولاً؟"),
    _law("voss-07-late-night-dj", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "إيقاع الصوت الهابط للسلطة", "نبرة مذيع آخر الليل عند كريس فوس: كيف يغير خفض النبرة في نهاية الجملة استجابة الدماغ خلال ثانية؟"),
    _law("prince-01-feared-loved", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "المهابة مقابل المحبة المصلحية", "معضلة مكيافيلي الخالدة: لماذا يسهل كسر علاقة قائمة على الود مقارنة باحترام يخشى عواقب تجاوز الحدود؟"),
    _law("prince-02-avoid-hated", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "فرق المهابة عن الكراهية", "الخط الفاصل عند مكيافيلي: متى يتحول الحزم من هيبة تحمي قيادتك إلى احتقار يجمع الخصوم ضدك؟"),
    _law("prince-03-flatterers", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "سمّ المديح المبالغ فيه", "تحذير مكيافيلي من المتملقين: كيف تفرق بين نصيحة مخلصة وإطراء يعميك عن الفخ حتى فوات الأوان؟"),
    _law("prince-04-fox-lion", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "ازدواجية الأسد والثعلب", "قاعدة الأسد والثعلب في كتاب الأمير: لماذا لا تكفي القوة لكشف الفخاخ ولا يكفي الدهاء لهزيمة الذئاب؟"),
    _law("prince-05-half-measures", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "كلفة الحلول الوسط", "خطأ أنصاف الحلول عند مكيافيلي: لماذا يرتد العقاب الخفيف أو التساهل المؤقت بانتقام مضاعف لاحقاً؟"),
    _law("atomic-01-cue-blindness", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "وهم ضعف الإرادة والبيئة", "فخ الإرادة في العادات الذرية: لماذا تفشل قوة العزيمة أمام غرفة مصممة لاستهلاك انتباهك دون وعي؟"),
    _law("atomic-02-two-minute-rule", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "كسر مقاومة البداية", "قاعدة الدقيقتين من كتاب العادات الذرية: كيف تتحايل على مقاومة دماغك لأصعب مهمة دون حماس كاذب؟"),
    _law("atomic-03-identity-habits", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "الهوية تسبق النتيجة", "سر التغيير العميق عند جيمس كلير: كل قرار يومي ليس خطوة نحو هدف، بل صوت انتخابي لشخصيتك القادمة."),
    _law("atomic-04-plateau-latent", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "وادي الإحباط المخفي", "وادي الإحباط في العادات الذرية: لماذا يتوقف 90% من الناس قبل اللحظة التي يتفجر فيها التراكم؟"),
    _law("atomic-05-never-miss-twice", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "قانون ألا تخطئ مرتين", "القاعدة الذهبية عند السقوط في العادات الذرية: ليست الزلة الأولى هي التي تدمرك، بل الاستسلام في اليوم الثاني."),
    _law("atomic-06-friction-design", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "هندسة الاحتكاك السلوكي", "قانون الاحتكاك عند جيمس كلير: عشرون ثانية إضافية بينك وبين هاتفك تكفي لكسر عادة تسرق ثلاث ساعات يومياً."),
    _law("kahneman-01-system1-trap", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "فخ النظام الأول السريع", "فخ الدماغ الكسول عند كانيمان: كيف يصدر عقلك حكماً نهائياً خاطئاً في نصف ثانية ويدافع عنه بمنطق لاحق؟"),
    _law("kahneman-02-anchoring", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "سحر رقم الإرساء الأول", "تأثير الإرساء من كتاب التفكير السريع والبطيء: أول رقم يُطرح في أي صفقة يأسر عقلك دون أن تلاحظ."),
    _law("kahneman-03-loss-aversion", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "ألم الخسارة يضاعف متعة الربح", "سر الخسارة عند كانيمان: ألم فقدان مئة دولار يضرب أعصابك بقوة مضاعفة عن فرحة ربح المبلغ نفسه."),
    _law("kahneman-04-halo-effect", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "عمى هالة الانطباع الأول", "تأثير الهالة في علم النفس: كيف تخدع الثقة الظاهرية عقلك فتصدق كفاءة شخص لم يثبت جدارته بعد؟"),
    _law("kahneman-05-peak-end", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "تزوير الذاكرة عبر الذروة والنهاية", "قاعدة الذروة والنهاية عند كانيمان: الذاكرة لا تحفظ طول التجربة بل أقوى لحظة فيها وطريقة انتهائها فقط."),
    _law("cialdini-01-reciprocity", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "قيد الدين غير المرئي", "فخ المعاملة بالمثل عند تشالديني: هدية بسيطة مجانية قد تجعل الإنسان يقدم تنازلاً يفوق قيمتها بعشرة أضعاف."),
    _law("cialdini-02-commitment", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "تدرج الالتزام الصامت", "تقنية القدم في الباب عند تشالديني: الموافقة على طلب صغير تغير صورتك الذاتية لتقول نعم لأصعب الطلبات."),
    _law("cialdini-03-social-proof", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "mind", "غريزة الدليل الاجتماعي", "خديعة الدليل الاجتماعي عند تشالديني: كلما زاد غموض الموقف قلّد الإنسان الحشد حتى لو كان يسير نحو الخطر."),
    _law("cialdini-04-authority", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "رموز السلطة والطاعة العمياء", "تأثير رموز السلطة عند تشالديني: بدلة رسمية ولقب أو نبرة حاسمة تعطل التفكير النقدي لدى معظم الناس."),
    _law("cialdini-05-scarcity", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "هوس الندرة والفرص المغلقة", "مبدأ الندرة عند تشالديني: لماذا تشتد رغبة الإنسان فجأة فيما كاد يرفضه لمجرد أن الباب يوشك أن يغلق؟"),
    _law("suntzu-01-subdue-without-fight", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "الانتصار قبل المواجهة", "أعلى مهارة في فن الحرب لسون تزو: هزيمة خطة خصمك بصمت قبل أن تبدأ أي مواجهة مكلفة."),
    _law("suntzu-02-deception", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "التضليل الهادئ حول القدرات", "قاعدة القوة والضعف عند سون تزو: عندما تكون مستعداً أظهر الهدوء العادي، وعندما تبعد أوهم خصمك بالقرب."),
    _law("suntzu-03-anger-bait", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "استفزاز خصم متوتر ليفقد توازنه", "خدعة استفزاز الغاضب في فن الحرب: من السهل هزيمة خصم يتخذ قراره تحت ضغط الاستفزاز لا الحساب."),
    _law("suntzu-04-know-terrain", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "اختيار ساحة النقاش", "قاعدة أرض المعركة عند سون تزو: لا تخض نقاشاً أو تفاوضاً في ملعب حدد خصمك قواعده وتوقيته مسبقاً."),
    _law("marcus-01-control", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "mind", "فصل السيطرة الداخلية", "مبدأ السيطرة في تأملات ماركوس أوريليوس: لماذا ينهار الإنسان حين يحاول حكم ردود أفعال الناس ويهمل عقله؟"),
    _law("marcus-02-obstacle-way", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "habits", "تحويل العقبة إلى مسار", "فلسفة ماركوس أوريليوس في الأزمات: العائق الذي يغلق طريقك اليوم هو نفسه المادة التي تصنع قوتك الجديدة."),
    _law("marcus-03-opinion-vs-fact", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "mind", "الحكم المضاف يصنع الألم", "سر الهدوء الرواقي عند ماركوس أوريليوس: الحدث لا يؤذيك؛ القصة المبالغ فيها التي تضيفها فوق الحدث هي السم."),
    _law("berne-01-ego-states", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "فخ حوار الأب والطفل", "تحليل المعاملات لإريك بيرن: كيف تجرك نبرة لوم واحدة للرد بعقلية طفل غاضب رغم سنك ومنصبك؟"),
    _law("berne-02-victim-rescuer", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "مثلث الضحية والمنقذ والجلاد", "مثلث الدراما من كتاب ألعاب يلعبها الناس: لماذا ينقلب الشخص الذي تتطوع لإنقاذه دائماً إلى لومك لاحقاً؟"),
    _law("berne-03-kick-me", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "لعبة استدراج الرفض", "لعبة ارفضني في علم النفس السلوكي: أشخاص يستفزون كل علاقة جديدة حتى يفشل الطرف الآخر فيتحقق ظنهم القديم."),
    _law("franklin-01-ben-franklin", "علم النفس المظلم والإقناع", "Dark Psychology & Persuasion", "بنجامين فرانكلين", "Benjamin Franklin", "power", "تأثير طلب المعروف الصغير", "تأثير بنجامين فرانكلين النفسي: أسرع طريقة لكسب احترام شخص يكرهك هي أن تطلب منه خدمة صغيرة لا أن تخدمه."),
    _law("dark-01-spotlight-effect", "علم النفس المظلم والإقناع", "Dark Psychology & Persuasion", "علم النفس المعرفي", "Cognitive Psychology", "mind", "وهم بقعة الضوء", "وهم بقعة الضوء النفسي: أنت تظن الجميع يراقب خطأك، بينما في الحقيقة كل شخص منشغل بمظهره هو."),
    _law("dark-02-door-in-face", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "الباب في الوجه ثم التراجع", "تكتيك الباب في الوجه: ابدأ بطلب كبير يرفضه الطرف الآخر ليشعر بالذنب فيوافق فوراً على هدفك الحقيقي."),
    _law("dark-03-strategic-silence", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "فخ الثواني الثلاث الصامتة", "قاعدة الثواني الثلاث من صمت المفاوض: صمتك الهادئ بعد سؤال حرج يدفع الكاذب لإضافة تبرير يفضح قصته."),
    _law("war33-01-grand-strategy", "33 استراتيجية للحرب", "The 33 Strategies of War", "روبرت غرين", "Robert Greene", "power", "الهدف البعيد وسط الفوضى", "الاستراتيجية الكبرى عند روبرت غرين: لماذا يربح المعارك الصغيرة من يملك أعصاباً باردة ويرفض الاستفزاز الفوري؟"),
    _law("money-01-quiet-wealth", "سيكولوجية المال", "The Psychology of Money", "مورغان هاوسل", "Morgan Housel", "habits", "الغرور مقابل الحرية الحقيقية", "أعمق مفارقة في سيكولوجية المال: ما تراه من سيارات فاخرة ليس الثروة بل المبلغ الذي خسره أصحابها لشراء نظرة الناس."),
]


def plan_next_autopilot_episode(
    playbook: Optional[Dict[str, Any]],
    content_memory: List[Dict[str, Any]],
    recent_episodes: Optional[List[Dict[str, Any]]] = None,
    studio_settings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    recent = recent_episodes if isinstance(recent_episodes, list) else []
    settings = studio_settings if isinstance(studio_settings, dict) else {}
    handle = normalize_channel_handle(settings.get("channel_handle"))

    promoted_source_ids = {
        str(ep.get("source_episode_id") or (ep.get("script_json") or {}).get("source_episode_id") or "").strip()
        for ep in recent
        if ep.get("platform") == "youtube"
    }
    latest_platform = str(recent[0].get("platform") or "").strip().lower() if recent else ""

    winning_short_to_promote: Optional[Dict[str, Any]] = None
    if latest_platform != "youtube":
        for ep in recent:
            if ep.get("platform") != "tiktok" or ep.get("status") != "completed":
                continue
            eid = str(ep.get("id") or "").strip()
            if not eid or eid in promoted_source_ids:
                continue
            tier = str(ep.get("performance_tier") or "").upper()
            score = float(ep.get("composite_score") or 0)
            if tier == "S" or score >= 78.0:
                winning_short_to_promote = ep
                break

    if winning_short_to_promote is not None:
        source_ep_id = str(winning_short_to_promote.get("id") or "")
        promo_title = clean_label(winning_short_to_promote.get("title") or winning_short_to_promote.get("user_prompt") or "")
        sj_win = winning_short_to_promote.get("script_json") if isinstance(winning_short_to_promote.get("script_json"), dict) else {}
        promo_book_ar = clean_label(sj_win.get("book_title_ar") or "")
        promo_theme = str(sj_win.get("theme") or winning_short_to_promote.get("theme") or "power")
        if promo_theme not in VALID_THEMES:
            promo_theme = "power"
        return {
            "platform": "youtube",
            "production_mode": "youtube_long",
            "target_duration_sec": 300,
            "seamless_loop": False,
            "tone_intensity": "balanced",
            "theme": promo_theme,
            "source_episode_id": source_ep_id,
            "book_title_ar": promo_book_ar,
            "book_title_en": str(sj_win.get("book_title_en") or ""),
            "author_ar": clean_label(sj_win.get("author_ar") or ""),
            "author_en": str(sj_win.get("author_en") or ""),
            "prompt": (
                f"تحويل وتوسيع هذا الشورت الفائز إلى حلقة يوتيوب وثائقية عميقة (5 دقائق): {promo_title}"
                + (f" — الكتاب: {promo_book_ar}" if promo_book_ar else "")
            ),
            "strategy_reason_ar": "ترقية تلقائية لفيديو قصير فائز (فئة S / أداء مرتفع) إلى حلقة يوتيوب موسعة (5 دقائق).",
            "channel_handle": handle,
        }

    chosen_mode = "standard_30s"
    target_duration_sec = 30

    used_blobs: List[str] = []
    for item in content_memory:
        used_blobs.append(f"{item.get('title') or ''} {item.get('book_title_ar') or ''} {item.get('angle') or ''}".lower())
    for ep in recent:
        used_blobs.append(f"{ep.get('title') or ''} {ep.get('user_prompt') or ''}".lower())
    joined_used = "\n".join(used_blobs)

    playbook_angles_txt = " ".join(
        str(x) for x in ((playbook or {}).get("winning_angles") or []) + ((playbook or {}).get("winning_hooks") or [])
    ).lower()

    best_law = AUTOPILOT_KNOWLEDGE_BANK[0]
    best_score = -999.0
    for idx, law in enumerate(AUTOPILOT_KNOWLEDGE_BANK):
        angle_tokens = [t for t in re.split(r"\s+", law["angle"]) if len(t) >= 3]
        angle_hits = sum(1 for t in angle_tokens if t.lower() in joined_used)
        already_covered = angle_hits >= max(2, len(angle_tokens) - 1)
        score = -100.0 if already_covered else 50.0
        latest_two_text = " ".join(used_blobs[:2])
        if law["book_ar"].lower() in latest_two_text or law["book_en"].lower() in latest_two_text:
            score -= 18.0
        if playbook_angles_txt:
            pb_hits = sum(1 for t in angle_tokens if t.lower() in playbook_angles_txt)
            score += pb_hits * 8.0
        score -= idx * 0.01
        if score > best_score:
            best_score = score
            best_law = law

    return {
        "platform": "tiktok",
        "production_mode": chosen_mode,
        "target_duration_sec": target_duration_sec,
        "seamless_loop": True,
        "tone_intensity": "sharp",
        "theme": best_law["theme"] if best_law["theme"] in VALID_THEMES else "power",
        "source_episode_id": "",
        "book_title_ar": best_law["book_ar"],
        "book_title_en": best_law["book_en"],
        "author_ar": best_law["author_ar"],
        "author_en": best_law["author_en"],
        "prompt": best_law["prompt"],
        "law_id": best_law["id"],
        "strategy_reason_ar": (
            "اختيار قانون نفسي جديد بإيقاع 28–35 ثانية (7–9 مشاهد) وحلقة لانهائية لتعظيم الإكمال."
        ),
        "channel_handle": handle,
    }


def _fallback_jury_decision(meta: Dict[str, Any], script_json: Dict[str, Any]) -> Dict[str, Any]:
    title_cand = clean_label(meta.get("title") or script_json.get("title") or "حلقة أثر")
    cover_a = clean_label(meta.get("cover_a_headline") or meta.get("cover_headline") or title_cand)
    cover_b = clean_label(meta.get("cover_b_headline") or "")
    loss_triggers = ("تخسر", "خسارة", "فخ", "تهديد", "خطأ", "سر", "صمت", "عدو", "انهيار")
    b_hits = sum(1 for w in loss_triggers if w in cover_b)
    a_hits = sum(1 for w in loss_triggers if w in cover_a)
    win_variant = "B" if (cover_b and b_hits > a_hits) else "A"
    win_cover_hl = cover_b if win_variant == "B" else cover_a
    scenes = script_json.get("scenes") or []
    s1_hook = clean_label((scenes[0] or {}).get("hookHeadline") or cover_a) if scenes else cover_a
    return {
        "winning_title": title_cand,
        "winning_cover_variant": win_variant,
        "winning_cover_headline": win_cover_hl,
        "winning_hook_headline": _condense_card_label(s1_hook, (scenes[0] or {}).get("displayText", "") if scenes else "", 5),
        "winning_hook_reason": "اختارت اللجنة العنوان الأقوى في إثارة الفضول النفسي وتأثير الخسارة دون حرق الفكرة.",
        "confidence_score": 86,
        "scene_query_upgrades": [],
        "panel_notes_ar": {
            "algorithm_analyst": "خطاف الافتتاحية قصير ومشحون بتوتر نفسي مناسب لأول 3 ثوانٍ.",
            "behavior_analyst": "الزاوية تضع المشاهد في اختبار سلوكي مباشر وتشجع النقاش.",
            "visual_director": f"اعتماد الغلاف {win_variant} مع استعلامات بصرية واقعية محددة.",
        },
    }


def run_analyst_jury(
    meta: Dict[str, Any],
    api_key: str,
    playbook_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    script_json = meta.get("script_json") if isinstance(meta.get("script_json"), dict) else {}
    scenes = script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else []

    scene_briefs = [
        {
            "id": sc.get("id"),
            "template": sc.get("template"),
            "displayText": sc.get("displayText"),
            "hookHeadline": sc.get("hookHeadline", ""),
            "visual_search_query_en": sc.get("visual_search_query_en", ""),
        }
        for sc in scenes[:12]
        if isinstance(sc, dict)
    ]

    pb_note = ""
    if isinstance(playbook_context, dict) and playbook_context:
        pb_note = f"\nCHANNEL PLAYBOOK CONTEXT:\n{json.dumps(playbook_context, ensure_ascii=False)[:900]}"

    prompt = f"""You are the Autonomous 3-Member Internal Analyst Jury ("لجنة المحللين") for Arabic psychology documentary studio "أَثَر".
Evaluate the draft script package below using ALL 3 specialist personas in ONE strict JSON response:
1. محلل الخوارزمية (Retention & Scroll-Stopper Analyst): evaluates Scene01 hook tension, scroll-stopping power, loop flow, and pacing.
2. محلل السلوك والهوية (Behavioral & Comment-War Analyst): evaluates psychological tension, Loss Aversion, elite-tribe framing, and polarizing debate power.
3. المدير البصري (Visual & Thumbnail Director): chooses the single stronger Cover variant ("A" or "B") between Cover A and Cover B, crafts/confirms the best Arabic title and short 3-5 word Scene01 hookHeadline, and upgrades any weak/abstract/vague clothing `visual_search_query_en` (e.g. replace vague "man black shirt office" with clear balanced editorial framing like "medium editorial portrait dark studio silhouette" or symbolic classical bust/sculpture — NEVER extreme nose/eye macro closeups, empty buildings, or blank walls).

CANDIDATE PACKAGE:
- Candidate Title: {json.dumps(meta.get("title"), ensure_ascii=False)}
- Cover A (Loss Aversion): {json.dumps(meta.get("cover_a_headline") or meta.get("cover_headline"), ensure_ascii=False)}
- Cover B (Curiosity Book Split): {json.dumps(meta.get("cover_b_headline"), ensure_ascii=False)}
- Pinned Comment: {json.dumps(meta.get("pinned_comment"), ensure_ascii=False)}
- Scenes: {json.dumps(scene_briefs, ensure_ascii=False)}
{pb_note}

OUTPUT STRICTLY VALID JSON matching this schema (NO markdown fences, NO Arabic diacritics in headlines):
{{
  "winning_title": "أقوى عنوان للحلقة بدون تشكيل (4-8 كلمات)",
  "winning_cover_variant": "A" | "B",
  "winning_cover_headline": "عنوان الغلاف الفائز (3-5 كلمات بدون تشكيل)",
  "winning_hook_headline": "عنوان البطاقة الافتتاحية الخاطف (2-4 كلمات قوية)",
  "winning_hook_reason": "مبرر موجز لاختيار القرار (جملة أو جملتان)",
  "confidence_score": 92,
  "scene_query_upgrades": [
    {{"id": "Scene01", "visual_search_query_en": "medium editorial portrait dark studio silhouette"}}
  ],
  "panel_notes_ar": {{
    "algorithm_analyst": "ملاحظة محلل الخوارزمية (جملة موجزة)",
    "behavior_analyst": "ملاحظة محلل السلوك والهوية (جملة موجزة)",
    "visual_director": "ملاحظة المدير البصري ومبرر اختيار الغلاف (جملة موجزة)"
  }}
}}"""

    jury: Optional[Dict[str, Any]] = None
    if api_key.strip():
        try:
            raw_jury = call_gemini_json(prompt, api_key, require_script_keys=False)
            win_var = "B" if str(raw_jury.get("winning_cover_variant") or "").strip().upper() == "B" else "A"
            win_title = clean_label(raw_jury.get("winning_title")) or clean_label(meta.get("title") or "")
            win_cover_hl = clean_label(raw_jury.get("winning_cover_headline")) or clean_label(
                meta.get("cover_b_headline") if win_var == "B" else meta.get("cover_a_headline") or meta.get("cover_headline") or win_title
            )
            win_cover_hl = " ".join(win_cover_hl.split()[:6])
            s1_display = str((scenes[0] or {}).get("displayText") or "") if scenes else ""
            raw_s1_hl = clean_label(raw_jury.get("winning_hook_headline")) or clean_label((scenes[0] or {}).get("hookHeadline") or "")
            win_hook_hl = _condense_card_label(raw_s1_hl, s1_display, 5)
            conf_raw = raw_jury.get("confidence_score")
            try:
                conf = max(65, min(99, int(round(float(conf_raw)))))
            except Exception:
                conf = 90
            notes_raw = raw_jury.get("panel_notes_ar") if isinstance(raw_jury.get("panel_notes_ar"), dict) else {}
            upgrades_raw = raw_jury.get("scene_query_upgrades") if isinstance(raw_jury.get("scene_query_upgrades"), list) else []
            upgrades_clean: List[Dict[str, str]] = []
            for item in upgrades_raw:
                if not isinstance(item, dict):
                    continue
                sid = str(item.get("id") or "").strip()
                raw_q_upg = item.get("image_query") or item.get("visual_search_query_en")
                q_en = sanitize_visual_query(raw_q_upg, 0, set(), is_hook_scene=(sid == "Scene01"))
                if sid and q_en:
                    upgrades_clean.append({"id": sid, "image_query": q_en, "visual_search_query_en": q_en})

            jury = {
                "winning_title": win_title,
                "winning_cover_variant": win_var,
                "winning_cover_headline": win_cover_hl,
                "winning_hook_headline": win_hook_hl,
                "winning_hook_reason": clean_label(raw_jury.get("winning_hook_reason")) or "اختارت اللجنة النسخة الأعلى في الصدمة البصرية والتشويق النفسي.",
                "confidence_score": conf,
                "scene_query_upgrades": upgrades_clean,
                "panel_notes_ar": {
                    "algorithm_analyst": clean_label(notes_raw.get("algorithm_analyst")) or "إيقاع الخطاف والوتيرة البصرية محسّنان للاحتفاظ بالمشاهد.",
                    "behavior_analyst": clean_label(notes_raw.get("behavior_analyst")) or "الرسالة توظف تجنّب الخسارة والجدل الذكي.",
                    "visual_director": clean_label(notes_raw.get("visual_director")) or f"الغلاف {win_var} يحقق التباين الأقوى.",
                },
            }
        except Exception as exc:
            print(f"[analyst-jury] Gemini jury fallback triggered: {exc}", flush=True)

    if jury is None:
        jury = _fallback_jury_decision(meta, script_json)

    if jury.get("winning_title"):
        meta["title"] = jury["winning_title"]
        script_json["title"] = jury["winning_title"]
        if isinstance(meta.get("publish_kit"), dict):
            meta["publish_kit"]["title"] = jury["winning_title"]
        if isinstance(script_json.get("publish_kit"), dict):
            script_json["publish_kit"]["title"] = jury["winning_title"]

    if jury.get("winning_cover_headline"):
        meta["cover_headline"] = jury["winning_cover_headline"]
        script_json["coverHeadline"] = jury["winning_cover_headline"]
        if jury.get("winning_cover_variant") == "B":
            meta["cover_b_headline"] = jury["winning_cover_headline"]
            script_json["cover_b_headline"] = jury["winning_cover_headline"]
            if isinstance(meta.get("publish_kit"), dict):
                meta["publish_kit"]["cover_text_b"] = " ".join(jury["winning_cover_headline"].split()[:5])
        else:
            meta["cover_a_headline"] = jury["winning_cover_headline"]
            script_json["cover_a_headline"] = jury["winning_cover_headline"]
            if isinstance(meta.get("publish_kit"), dict):
                meta["publish_kit"]["cover_text_a"] = " ".join(jury["winning_cover_headline"].split()[:5])

    if scenes and isinstance(scenes[0], dict) and jury.get("winning_hook_headline"):
        scenes[0]["hookHeadline"] = jury["winning_hook_headline"]

    upgrades_by_id = {u["id"]: u["visual_search_query_en"] for u in (jury.get("scene_query_upgrades") or []) if u.get("id") and u.get("visual_search_query_en")}
    used_qs: Set[str] = set()
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        if sid in upgrades_by_id:
            sc["visual_search_query_en"] = sanitize_visual_query(
                upgrades_by_id[sid],
                idx,
                used_qs,
                is_hook_scene=(idx == 0),
            )
        elif sc.get("visual_search_query_en"):
            used_qs.add(str(sc["visual_search_query_en"]).lower())

    meta["jury_decision"] = jury
    script_json["jury_decision"] = jury
    print(
        f"[analyst-jury] Decision locked (confidence={jury['confidence_score']}%, cover={jury['winning_cover_variant']}, title='{jury['winning_title']}')",
        flush=True,
    )
    return jury


def auto_tashkeel_scenes(
    scenes: List[Dict[str, Any]],
    api_key: str,
    min_ratio: float = 0.08,
) -> None:
    """
    Applies **Selective Disambiguating Tashkeel ONLY** (التشكيل الانتقائي لفكّ اللبس فقط)
    plus deterministic `strip_final_case_endings` (تسكين الأواخر) so Gemini TTS sounds like
    a warm, natural Arab documentary storyteller instead of a classical-grammar robot.
    """
    if not scenes:
        return
    needs_upgrade: List[Dict[str, str]] = []
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        clean_src = str(sc.get("narration") or sc.get("displayText") or "").strip()
        cur_tashkeel = str(sc.get("narration_tashkeel") or sc.get("spokenText") or clean_src).strip()
        if clean_src and compute_tashkeel_ratio(cur_tashkeel) < min_ratio:
            needs_upgrade.append({"id": str(sc.get("id") or ""), "narration": clean_src})

    if not needs_upgrade or not api_key.strip():
        # Deterministically strip final grammatical case endings / tanween across all existing scenes
        for sc in scenes:
            if isinstance(sc, dict):
                d_txt = str(sc.get("narration") or sc.get("displayText") or "").strip()
                s_txt = strip_final_case_endings(str(sc.get("narration_tashkeel") or sc.get("spokenText") or d_txt).strip())
                if d_txt or s_txt:
                    d_out, s_out = enforce_word_parity(d_txt, s_txt)
                    s_out = fix_arabic_spoken_decade_cases(convert_percentage_digits_for_tts(strip_final_case_endings(s_out)))
                    sc["narration"] = d_out
                    sc["displayText"] = d_out
                    sc["narration_tashkeel"] = s_out
                    sc["spokenText"] = s_out
                    sc["tts_text"] = s_out
        return

    prompt = f"""أنت مخرج صوتي عربـي متخصص في الإلقاء الوثائقي الدافئ والطبيعي (فصحى بيضاء مسموعة).
المطلوب: أضف **تشكيلاً انتقائياً خفيفاً جداً لفكّ اللبس فقط** مع حظر تام لإعراب أواخر الكلمات:
- ضع حركات داخلية فقط على الكلمات التي قد يُخطئ القارئ في نطقها أو يلتبس مبنيها للمجهول بالمعلوم (مثل: يُشطَب، تُقارن، يُبنَى، مُغرٍ) وأسماء الأعلام الأجنبية فقط.
- **ممنوع منعاً باتاً** وضع حركات إعراب أو تنوين على أواخر الكلمات (مثل: ريالٍ، مشطوبٍ، ثمانينَ، تحتَهُ). اكتبها مسكّنة بدون تشكيل آخر الكلمة (ريال مشطوب، ثمانين، تحته).
- حافظ على إيقاع حديث طبيعي مع فواصل وعلامات ترقيم مريحة للتنفس (، ... ؟).
- ممنوع تغيير أي كلمة أو إضافتها أو حذفها أو تغيير ترتيب الكلمات!

INPUT:
{json.dumps(needs_upgrade, ensure_ascii=False)}

OUTPUT STRICTLY VALID JSON (no markdown fences):
{{
  "scenes": [
    {{ "id": "Scene01", "narration_tashkeel": "..." }}
  ]
}}"""

    try:
        res = call_gemini_json(
            prompt,
            api_key,
            require_script_keys=True,
            thinking_level="low",
            model_tier="utility",
        )
        out_list = res.get("scenes") if isinstance(res.get("scenes"), list) else []
        by_id = {
            str(item.get("id") or "").strip(): str(item.get("narration_tashkeel") or "").strip()
            for item in out_list
            if isinstance(item, dict) and item.get("id") and item.get("narration_tashkeel")
        }
        upgraded_count = 0
        for sc in scenes:
            if not isinstance(sc, dict):
                continue
            sid = str(sc.get("id") or "").strip()
            cand = by_id.get(sid)
            orig_clean = str(sc.get("narration") or sc.get("displayText") or "").strip()
            if not cand:
                # Still strip classical final case endings & convert spoken percentages on untouched scenes
                cur_s = fix_arabic_spoken_decade_cases(
                    convert_percentage_digits_for_tts(
                        strip_final_case_endings(str(sc.get("narration_tashkeel") or sc.get("spokenText") or orig_clean))
                    )
                )
                sc["narration_tashkeel"] = cur_s
                sc["spokenText"] = cur_s
                sc["tts_text"] = cur_s
                continue
            orig_norms = [normalize_arabic(w) for w in orig_clean.split() if _is_word_token(w)]
            cand_sanitized = strip_final_case_endings(sanitize_arabic_text(cand, strip_tashkeel=False))
            cand_norms = [normalize_arabic(w) for w in cand_sanitized.split() if _is_word_token(w)]
            if orig_norms and orig_norms == cand_norms:
                d_out, s_out = enforce_word_parity(orig_clean, cand_sanitized)
                s_out = fix_arabic_spoken_decade_cases(convert_percentage_digits_for_tts(strip_final_case_endings(s_out)))
                sc["narration"] = d_out
                sc["displayText"] = d_out
                sc["narration_tashkeel"] = s_out
                sc["spokenText"] = s_out
                sc["tts_text"] = s_out
                upgraded_count += 1
        if upgraded_count:
            print(f"[auto-tashkeel] Applied selective disambiguating tashkeel + sukun endings to {upgraded_count}/{len(needs_upgrade)} scene(s).", flush=True)
    except Exception as exc:
        print(f"[auto-tashkeel] Non-fatal enrichment skip: {exc}", flush=True)


def extract_shorts_from_episode(parent_ep: Dict[str, Any], api_key: str) -> Dict[str, Any]:
    """
    Runs the 'One Book = Full Campaign' Gemini director pass to extract 3 standalone
    25-30s (9:16) behavioral Shorts from a 16:9 YouTube episode.
    """
    sj = parent_ep.get("script_json") if isinstance(parent_ep.get("script_json"), dict) else {}
    inherited_theme = str(parent_ep.get("theme") or sj.get("theme") or "power").strip().lower()
    if inherited_theme not in VALID_THEMES:
        inherited_theme = "power"

    studio_settings = fetch_studio_settings_from_supabase()
    voice_cfg = resolve_voice_config_from_settings(studio_settings)
    channel_handle = normalize_channel_handle(studio_settings.get("channel_handle"))
    playbook, memory = fetch_learning_context_from_supabase()
    prompt = build_extract_shorts_prompt(parent_ep, playbook_context=playbook, content_memory=memory, channel_handle=channel_handle)
    raw = call_gemini_flash(prompt, api_key)
    raw_shorts = raw.get("shorts")
    if not isinstance(raw_shorts, list) or len(raw_shorts) == 0:
        raise ValueError("Gemini did not return a valid 'shorts' list.")

    parent_slug = str(parent_ep.get("slug") or sj.get("slug") or "athar-yt").strip()
    ts_part = hex(int(time.time()))[2:]
    shared_queries: Set[str] = set()
    book_cover_path = str(sj.get("bookCoverPath") or "").strip()

    shorts_out: List[Dict[str, Any]] = []
    for idx, short_raw in enumerate(raw_shorts[:3]):
        if not isinstance(short_raw, dict):
            continue
        # Ensure book metadata & visual bible cascade cleanly even if model omitted a field on one Short
        for bk in (
            "book_title_ar",
            "book_title_en",
            "author_ar",
            "author_en",
            "cover_search_query_en",
            "episode_visual_world",
            "visual_bible",
        ):
            if not short_raw.get(bk) and sj.get(bk):
                short_raw[bk] = sj[bk]

        short_slug = f"athar-tt-{ts_part}-{idx + 1}"
        meta = postprocess_director_output(
            short_raw,
            slug=short_slug,
            platform="tiktok",
            target_duration_sec=28,
            user_prompt=str(short_raw.get("title") or parent_ep.get("user_prompt") or "مقطع قصير"),
            preferred_theme=inherited_theme,
            used_queries=shared_queries,
            production_mode="standard_30s",
            seamless_loop=True,
            channel_handle=channel_handle,
        )
        auto_tashkeel_scenes(meta["script_json"]["scenes"], api_key)
        reindex_short_stations(meta["script_json"]["scenes"])
        assign_shorts_motion_specs(meta["script_json"]["scenes"], is_short_or_fast_test=True)
        choreograph_transitions_and_shot_sizes(meta["script_json"]["scenes"])
        enforce_episode_wide_asset_uniqueness(meta["script_json"]["scenes"])
        clean_short_t = sanitize_short_title_claims(meta["title"], meta["script_json"]["scenes"], max_words=6)
        meta["title"] = clean_short_t
        meta["script_json"]["title"] = clean_short_t
        if isinstance(meta.get("publish_kit"), dict):
            meta["publish_kit"]["title"] = clean_short_t
        if isinstance(meta["script_json"].get("publish_kit"), dict):
            meta["script_json"]["publish_kit"]["title"] = clean_short_t
        meta["script_json"]["voice"] = voice_cfg["gemini_tts_voice"]
        meta["script_json"]["voice_config"] = voice_cfg
        meta["script_json"]["seamless_loop"] = True
        if book_cover_path:
            meta["script_json"]["bookCoverPath"] = book_cover_path

        short_prompt = (
            f"مقطع قصير مستخرج ({idx + 1}/3) من حلقة: {clean_label(parent_ep.get('title') or sj.get('title') or parent_slug)}\n"
            f"{meta['title']}"
        )
        shorts_out.append(
            {
                "slug": short_slug,
                "platform": "tiktok",
                "theme": inherited_theme,
                "production_mode": "standard_30s",
                "seamless_loop": True,
                "target_duration_sec": 28,
                "user_prompt": short_prompt,
                "status": "script_ready",
                "book_slug": meta["book_slug"],
                "title": meta["title"],
                "cover_headline": meta["cover_headline"],
                "caption": meta["caption"],
                "pinned_comment": meta["pinned_comment"],
                "publish_kit": meta["publish_kit"],
                "episode_dna": meta["episode_dna"],
                "timeline_map": meta["timeline_map"],
                "script_json": meta["script_json"],
            }
        )

    if not shorts_out:
        raise ValueError("No valid Shorts could be extracted from YouTube episode.")

    return {
        "parent_episode_id": str(parent_ep.get("id") or ""),
        "parent_slug": parent_slug,
        "theme": inherited_theme,
        "shorts": shorts_out,
    }


def write_post_kit(out_dir: Path, slug: str, meta: Dict[str, Any], channel_handle: str = "") -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    post_path = out_dir / f"{slug}-post.txt"
    pk = meta.get("publish_kit") if isinstance(meta.get("publish_kit"), dict) else {}
    sj = meta.get("script_json") if isinstance(meta.get("script_json"), dict) else {}
    resolved_handle = normalize_channel_handle(channel_handle or meta.get("channel_handle") or sj.get("channel_handle"))
    cover_a = pk.get("cover_text_a") or meta.get("cover_a_headline") or meta.get("cover_headline") or ""
    cover_b = pk.get("cover_text_b") or meta.get("cover_b_headline") or ""
    fn = meta.get("file_number") or sj.get("file_number")
    dossier_line = f"DOSSIER:\nملف #{int(fn):02d} • {resolved_handle}\n\n" if fn else f"CHANNEL:\nأَثَر ({resolved_handle})\n\n"
    caption_val = pk.get("caption") or meta.get("caption", "")
    if resolved_handle not in caption_val:
        caption_val = f"{caption_val.rstrip()}\n\nتابع السلسلة الكاملة على {resolved_handle}".strip()
    jury = meta.get("jury_decision") or sj.get("jury_decision")
    jury_line = (
        f"JURY DECISION:\nالنسخة المختارة: غلاف {jury.get('winning_cover_variant', 'A')} (ثقة {jury.get('confidence_score', 90)}%) — {jury.get('winning_hook_reason', '')}\n\n"
        if isinstance(jury, dict) and jury
        else ""
    )
    content = (
        f"{dossier_line}"
        f"TITLE:\n{pk.get('title') or meta.get('title', '')}\n\n"
        f"{jury_line}"
        f"COVER TEXT A:\n{cover_a}\n\n"
        f"COVER TEXT B:\n{cover_b}\n\n"
        f"CAPTION:\n{caption_val}\n\n"
        f"PINNED COMMENT:\n{pk.get('pinned_comment') or meta.get('pinned_comment', '')}\n"
    )
    post_path.write_text(content, encoding="utf-8")


def sync_existing_episode(ep: Dict[str, Any], out_script_path: Path, out_meta_path: Optional[Path]) -> None:
    """
    Validates & writes `src/videos/<slug>/script.json` and `out/<slug>-post.txt` from
    an existing Supabase episode row (after mobile script review/editing).
    """
    slug = str(ep.get("slug") or out_script_path.parent.name).strip()
    script_json = ep.get("script_json")
    if not isinstance(script_json, dict) or not isinstance(script_json.get("scenes"), list) or not script_json["scenes"]:
        raise ValueError("Episode has no valid script_json.scenes to render.")

    raw_bp = str(script_json.get("blueprint_id") or script_json.get("blueprint") or "").strip()
    platform = str(ep.get("platform") or script_json.get("platform") or "tiktok").strip().lower()
    if raw_bp == "athar_youtube_ar":
        platform = "youtube"
    elif raw_bp == "athar_tiktok_ar" and platform != "youtube":
        platform = "tiktok"
    if platform not in ("tiktok", "youtube"):
        platform = "tiktok"
    duration = int(ep.get("target_duration_sec") or 30)
    script_json["blueprint_id"] = raw_bp or ("athar_youtube_ar" if platform == "youtube" else "athar_tiktok_ar")

    title = clean_label(ep.get("title") or script_json.get("title")) or "حلقة أثر"
    cover_headline = clean_label(ep.get("cover_headline") or script_json.get("coverHeadline")) or title
    raw_caption = (
        ep.get("description")
        or ep.get("caption")
        or (script_json.get("publish_kit") or {}).get("caption")
        or (script_json.get("postKit") or {}).get("caption")
        or script_json.get("description")
    )
    caption = ensure_episode_description(
        raw_caption,
        title=title,
        book_title_ar=str(script_json.get("book_title_ar") or ""),
        subtitle=str(script_json.get("subtitle") or ""),
        scenes=script_json.get("scenes") or [],
        hashtags=(script_json.get("postKit") or {}).get("hashtags") or [],
    )
    pinned_comment = clean_label(ep.get("pinned_comment") or (script_json.get("postKit") or {}).get("pinnedComment"))

    script_json["slug"] = slug
    script_json["platform"] = platform
    raw_fps = script_json.get("fps") or ep.get("fps")
    script_json["fps"] = 30 if platform != "youtube" else (int(raw_fps) if raw_fps in (30, 60) else 30)
    script_json["targetDurationSec"] = duration
    script_json["title"] = title
    script_json["description"] = caption
    script_json["coverHeadline"] = cover_headline
    raw_theme = str(script_json.get("theme") or ep.get("theme") or "power").strip().lower()
    resolved_theme = raw_theme if raw_theme in VALID_THEMES else "power"
    script_json["theme"] = resolved_theme

    # Enforce Upgrade 8 mandatory seamless loop & zero dead-air peak_quote closing for all 9:16
    prod_mode = str(ep.get("production_mode") or script_json.get("production_mode") or ("youtube_long" if platform == "youtube" else ("loop_shock_15s" if duration <= 18 else "standard_30s"))).strip()
    is_seamless = (platform != "youtube") if (ep.get("seamless_loop") is None and script_json.get("seamless_loop") is None) else (bool(ep.get("seamless_loop") if ep.get("seamless_loop") is not None else script_json.get("seamless_loop")) and platform != "youtube")
    if platform != "youtube" and script_json.get("scenes"):
        is_seamless = True
        last_sc = script_json["scenes"][-1]
        if isinstance(last_sc, dict):
            last_disp = str(last_sc.get("displayText") or last_sc.get("narration") or "").strip()
            if str(last_sc.get("archetype") or "").lower() in ("signature-outro", "signatureoutroscene") or last_disp.endswith(("؟", "?")):
                last_sc["archetype"] = "twist-card"
                last_sc["template"] = "cutout_story"
                last_sc.pop("quoteText", None)
                if last_disp.endswith(("؟", "?")):
                    last_sc["is_closing_question"] = True
    # Apply meta-filler scrubbing + tanween/final-harakat stripping + 1:1 parity safely across synced scenes
    for sc in script_json.get("scenes") or []:
        if isinstance(sc, dict):
            d_txt = strip_meta_filler_phrases(str(sc.get("narration") or sc.get("displayText") or "").strip())
            s_txt = strip_meta_filler_phrases(str(sc.get("narration_tashkeel") or sc.get("spokenText") or d_txt).strip())
            if d_txt or s_txt:
                d_out, s_out = enforce_word_parity(d_txt, s_txt)
                sc["narration"] = d_out
                sc["displayText"] = d_out
                sc["narration_tashkeel"] = s_out
                sc["spokenText"] = s_out
    tone_val = str(ep.get("tone_intensity") or script_json.get("tone_intensity") or ("sharp" if platform == "tiktok" else "balanced")).strip()
    script_json["production_mode"] = prod_mode
    script_json["seamless_loop"] = is_seamless
    script_json["tone_intensity"] = tone_val
    file_num_raw = ep.get("file_number") if ep.get("file_number") is not None else script_json.get("file_number")
    if file_num_raw is not None:
        try:
            script_json["file_number"] = int(file_num_raw)
        except Exception:
            pass
    cliff_raw = ep.get("cliffhanger_ref_file") if ep.get("cliffhanger_ref_file") is not None else script_json.get("cliffhanger_ref_file")
    if cliff_raw is not None:
        try:
            script_json["cliffhanger_ref_file"] = int(cliff_raw)
        except Exception:
            pass
    if ep.get("source_episode_id") or script_json.get("source_episode_id"):
        script_json["source_episode_id"] = str(ep.get("source_episode_id") or script_json.get("source_episode_id"))

    post_kit = script_json.get("postKit")
    if not isinstance(post_kit, dict):
        post_kit = {}
    if caption:
        post_kit["caption"] = caption
    if pinned_comment:
        post_kit["pinnedComment"] = pinned_comment
    if not isinstance(post_kit.get("hashtags"), list) or not post_kit["hashtags"]:
        post_kit["hashtags"] = ["#أثر"]
    script_json["postKit"] = post_kit

    cover_a_headline = clean_label(script_json.get("cover_a_headline")) or cover_headline
    cover_b_headline = clean_label(script_json.get("cover_b_headline")) or clean_label(script_json.get("subtitle")) or cover_headline
    existing_pk = script_json.get("publish_kit") if isinstance(script_json.get("publish_kit"), dict) else {}
    publish_kit = {
        "title": title,
        "cover_text_a": clean_label(existing_pk.get("cover_text_a")) or " ".join(cover_a_headline.split()[:5]),
        "cover_text_b": clean_label(existing_pk.get("cover_text_b")) or " ".join(cover_b_headline.split()[:5]),
        "caption": caption or clean_label(existing_pk.get("caption")) or post_kit.get("caption", ""),
        "pinned_comment": pinned_comment or clean_label(existing_pk.get("pinned_comment")) or post_kit.get("pinnedComment", ""),
    }
    script_json["publish_kit"] = publish_kit

    studio_settings = fetch_studio_settings_from_supabase()
    voice_cfg = resolve_voice_config_from_settings(studio_settings)
    script_json["voice_config"] = voice_cfg
    if not script_json.get("voice") or str(script_json.get("voice")).endswith("Neural"):
        script_json["voice"] = voice_cfg["gemini_tts_voice"]

    for sc in script_json["scenes"]:
        d_txt = str(sc.get("narration") or sc.get("displayText") or sc.get("spokenText") or sc.get("narration_tashkeel") or "")
        s_txt = str(sc.get("narration_tashkeel") or sc.get("spokenText") or sc.get("narration") or sc.get("displayText") or "")
        d_clean, s_clean = enforce_word_parity(d_txt, s_txt)
        sc["narration"] = d_clean
        sc["narration_tashkeel"] = s_clean
        sc["displayText"] = d_clean
        sc["spokenText"] = s_clean
        sc["highlightWords"] = pick_highlight_words(d_clean, sc.get("highlightWords"))
        for k in (
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
            "margin_note",
        ):
            if isinstance(sc.get(k), str) and sc[k].strip():
                cleaned_val = ensure_arabic_field(sc[k])
                if cleaned_val:
                    sc[k] = cleaned_val
                else:
                    sc.pop(k, None)
        if isinstance(sc.get("dossier_items"), list):
            cleaned_di = [clean_label(str(x)) for x in sc["dossier_items"] if clean_label(str(x))]
            if cleaned_di:
                sc["dossier_items"] = cleaned_di[:5]

    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if gemini_key:
        auto_tashkeel_scenes(script_json["scenes"], gemini_key)

    council = CriticCouncil(use_script_llm=bool(gemini_key))
    council_report, script_json = council.run(
        script_json,
        verify_disk_assets=False,
        enable_visual_critic=False,
        episode_id=str(ep.get("id") or slug),
        persist_to_supabase=False,
    )
    _sync_final_captions_and_punctuation(script_json)
    if platform != "youtube" and isinstance(script_json.get("scenes"), list):
        reindex_short_stations(script_json["scenes"])
    if isinstance(script_json.get("scenes"), list):
        enforce_no_consecutive_asset_reuse(script_json["scenes"])
    script_json["critic_council_report"] = council_report.to_dict()
    if not council_report.passed:
        print(
            f"[cloud-director] CriticCouncil (Tiers 1-2) flagged issues on synced script '{slug}': "
            f"script_passed={council_report.script_critic['passed']}, code_guard_passed={council_report.code_guard['passed']}",
            flush=True,
        )

    ep_folder_id = str(ep.get("id") or slug)
    ws_info = write_episode_workspace(script_json, episode_id=ep_folder_id)

    out_script_path.parent.mkdir(parents=True, exist_ok=True)
    out_script_path.write_text(
        json.dumps(script_json, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    resolved_desc = caption or post_kit.get("caption", "") or publish_kit.get("caption", "")
    meta = {
        "title": title,
        "theme": resolved_theme,
        "book_slug": ws_info["book_slug"],
        "blueprint_id": script_json["blueprint_id"],
        "production_mode": prod_mode,
        "seamless_loop": is_seamless,
        "tone_intensity": tone_val,
        **({"file_number": script_json["file_number"], "episode_number": script_json["file_number"]} if script_json.get("file_number") else {}),
        **({"cliffhanger_ref_file": script_json["cliffhanger_ref_file"]} if script_json.get("cliffhanger_ref_file") else {}),
        **({"source_episode_id": script_json["source_episode_id"]} if script_json.get("source_episode_id") else {}),
        "cover_headline": cover_headline,
        "caption": resolved_desc,
        "description": resolved_desc,
        "pinned_comment": pinned_comment or post_kit.get("pinnedComment", ""),
        "publish_kit": publish_kit,
        "storyboard": script_json.get("scenes") or [],
        "episode_dna": ws_info["episode_dna"],
        "timeline_map": ws_info["timeline_map"],
        "script_json": script_json,
    }
    write_post_kit(Path("out"), slug, meta)
    if out_meta_path:
        out_meta_path.parent.mkdir(parents=True, exist_ok=True)
        out_meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _sync_final_captions_and_punctuation(script: Dict[str, Any]) -> None:
    """
    Guarantee Remotion captions (`displayText`) derive strictly from the final post-critic
    `narration_text` (normalized Arabic `?` -> `؟`, stripped of diacritics) rather than stale drafts/cards.
    """
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        raw_final = str(
            sc.get("display_text")
            or sc.get("displayText")
            or sc.get("narration_text")
            or sc.get("narration")
            or ""
        ).strip()
        raw_spoken = str(
            sc.get("tts_text")
            or sc.get("spokenText")
            or sc.get("narration_tashkeel")
            or raw_final
        ).strip()
        if raw_final:
            if ARABIC_CHAR_RE.search(raw_final):
                raw_final = re.sub(r"\?+", "؟", raw_final)
            if ARABIC_CHAR_RE.search(raw_spoken):
                raw_spoken = re.sub(r"\?+", "؟", raw_spoken)
            disp_clean, spoken_clean = enforce_word_parity(
                pre_normalize_arabic_for_tts(
                    sanitize_arabic_text(restore_spelled_years_to_digits(raw_final), strip_tashkeel=True)
                ),
                pre_normalize_arabic_for_tts(
                    sanitize_arabic_text(raw_spoken, strip_tashkeel=False) or raw_final
                ),
            )
            sc["narration_text"] = disp_clean
            sc["narration"] = disp_clean
            sc["display_text"] = disp_clean
            sc["displayText"] = disp_clean
            sc["tts_text"] = spoken_clean
            sc["spokenText"] = spoken_clean
            sc["narration_tashkeel"] = spoken_clean
        for card_k in (
            "hookHeadline",
            "secondaryText",
            "quoteText",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "hookKeyword",
            "margin_note",
        ):
            cval = sc.get(card_k)
            if isinstance(cval, str) and ARABIC_CHAR_RE.search(cval) and "?" in cval:
                sc[card_k] = re.sub(r"\?+", "؟", cval)
        for lk in ("steps", "dossier_items"):
            lvals = sc.get(lk)
            if isinstance(lvals, list):
                sc[lk] = [
                    re.sub(r"\?+", "؟", str(it)) if ARABIC_CHAR_RE.search(str(it)) else it
                    for it in lvals
                ]


def _extract_scene_media_pool(script: Dict[str, Any]) -> List[str]:
    """Collect unique vetted image URLs/paths across scenes and motion_beats for covers & preview strip."""
    pool: List[str] = []
    seen: Set[str] = set()
    for sc in script.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        candidates: List[Any] = [
            sc.get("mediaPath"),
            sc.get("imageUrl"),
            sc.get("mediaUrl"),
            sc.get("photoUrl"),
            sc.get("backgroundImage"),
        ]
        for beat in sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("visual_payload"), dict):
                vp = beat["visual_payload"]
                candidates.extend([vp.get("media_url"), vp.get("mediaUrl"), vp.get("image_url")])
        for raw in candidates:
            s = str(raw or "").strip()
            if not s or s.startswith("data:") or s in seen:
                continue
            if re.search(r"avatar[-_ ]?placeholder|fallback[-_ ]?motif|procedural[-_ ]?svg", s, re.I):
                continue
            seen.add(s)
            pool.append(s)
    return pool


def ensure_test_and_compare_concepts(script: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Guarantee all 3 distinct `Test & Compare` cover payloads (A/B/C) are populated
    with exact props expected by `CoverPoster.tsx` (`ThumbnailA`, `ThumbnailB`, `ThumbnailC`).
    """
    media_pool = _extract_scene_media_pool(script)
    raw_concepts = script.get("test_and_compare_concepts")
    existing = [dict(c) for c in raw_concepts if isinstance(c, dict)] if isinstance(raw_concepts, list) else []

    title = clean_label(script.get("title") or "حلقة أثر")
    hook_a = clean_label(script.get("cover_a_headline") or script.get("thumbnail_hook") or script.get("coverHeadline") or title)
    hook_b = clean_label(script.get("cover_b_headline") or script.get("subtitle") or "خطأ صامت")
    hook_c = clean_label(script.get("cover_c_headline") or "الحقيقة المخفية")

    defaults = [
        {
            "variant": "A",
            "angle_type": "paradox_number_shock",
            "title": title,
            "thumbnail_hook": " ".join(hook_a.split()[:3]) or "الصدمة الخفية",
            "accent_tone": "gold",
        },
        {
            "variant": "B",
            "angle_type": "personal_social_provocation",
            "title": title,
            "thumbnail_hook": " ".join(hook_b.split()[:3]) or "قرار يكلفك",
            "accent_tone": "red",
        },
        {
            "variant": "C",
            "angle_type": "hidden_mechanism_mystery",
            "title": title,
            "thumbnail_hook": " ".join(hook_c.split()[:3]) or "الملف السري",
            "accent_tone": "gold",
        },
    ]

    out: List[Dict[str, Any]] = []
    for idx, base in enumerate(defaults):
        src = existing[idx] if idx < len(existing) else {}
        variant = str(src.get("variant") or base["variant"]).upper()
        if variant not in ("A", "B", "C"):
            variant = base["variant"]
        raw_hook = clean_label(src.get("thumbnail_hook") or base["thumbnail_hook"])
        hook_words = raw_hook.split()[:3]
        hero_path = str(src.get("hero_image_path") or "").strip()
        if not hero_path and media_pool:
            hero_path = media_pool[idx % len(media_pool)]
        sec_path = str(src.get("secondary_image_path") or "").strip()
        if not sec_path and len(media_pool) >= 2:
            sec_path = media_pool[(idx + 1) % len(media_pool)]

        concept = {
            **base,
            **src,
            "variant": variant,
            "thumbnail_hook": " ".join(hook_words) or base["thumbnail_hook"],
            "accent_tone": "red" if str(src.get("accent_tone") or base["accent_tone"]).lower() == "red" else "gold",
            **({"hero_image_path": hero_path} if hero_path else {}),
            **({"secondary_image_path": sec_path} if sec_path else {}),
        }
        out.append(concept)

    script["test_and_compare_concepts"] = out
    script["cover_a_headline"] = out[0]["thumbnail_hook"]
    script["cover_b_headline"] = out[1]["thumbnail_hook"]
    script["cover_c_headline"] = out[2]["thumbnail_hook"]
    if media_pool and not script.get("coverAHeroPath"):
        script["coverAHeroPath"] = media_pool[0]
    return out


def source_and_wire_episode_assets(
    script: Dict[str, Any],
    *,
    word_timings_manifest: Optional[Dict[str, Any]] = None,
    output_dir: Optional[Path] = None,
    pexels_api_key: Optional[str] = None,
    pixabay_api_key: Optional[str] = None,
    gemini_api_key: Optional[str] = None,
    cloudflare_account_id: Optional[str] = None,
    cloudflare_api_token: Optional[str] = None,
    unsplash_access_key: Optional[str] = None,
    storyboard_out_path: Optional[Path] = None,
    http_get_json: Any = None,
    http_get_bytes: Any = None,
    vision_caller: Any = None,
    style_image_generator: Any = None,
) -> Dict[str, Any]:
    """
    Explicit end-to-end wiring from `cloud_director.py` into Prompt 3's
    `engine/media/asset_guard.py` (3-tier B-roll + Wikimedia archival + Gemini Vision gate).
    Ensures every scene and `motion_beat.visual_payload` populates the EXACT keys expected by
    `LivingCanvas.tsx`, `MotionBeatStage.tsx`, `AudioRig.tsx`, and `CoverPoster.tsx`.
    """
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug_for_strip = str(script.get("slug") or "episode").strip()
    pillar_tag = str(script.get("pillar_tag") or "").strip()
    ghost_refs_removed = 0
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sc.setdefault("id", f"Scene{idx + 1:02d}")
        ghost_refs_removed += _strip_hallucinated_local_asset_refs(sc, slug_for_strip, Path("public"))
    if ghost_refs_removed:
        print(
            f"[cloud-director] stripped {ghost_refs_removed} hallucinated non-existent local asset ref(s) before acquisition.",
            flush=True,
        )
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        if not str(sc.get("visual_search_query_en") or "").strip():
            synthesized_q = synthesize_english_visual_query(
                str(sc.get("image_query") or ""),
                scene=sc,
                pillar_tag=pillar_tag,
                scene_index=idx,
            )
            sc["visual_search_query_en"] = synthesized_q
            sc.setdefault("image_query", synthesized_q)
        focal = sc.get("focal_point") or sc.get("focalPoint")
        if not isinstance(focal, dict) or "x" not in focal or "y" not in focal:
            focal = {"x": 50, "y": 38}
        sc["focal_point"] = focal
        sc["focalPoint"] = focal

    # Episode-wide motion choreography enforcing MAX 2 flying_documents, MAX 2 animated_scale & topic-bound payloads
    topic_ctx = " ".join(
        str(x or "")
        for x in (script.get("title"), script.get("slug"), script.get("topic"))
    ).strip()
    try:
        choreograph_episode_motion_beats(
            scenes,
            pillar_tag=pillar_tag,
            topic_context=topic_ctx,
        )
    except Exception:
        pass

    # Enrich Step 2 Dark Paper-Collage literal direction fields before asset sourcing
    is_short_or_fast = (str(script.get("platform") or "").lower() != "youtube") or bool(script.get("fast_test_45s"))
    used_bq_set: Set[str] = set()
    used_pp_set: Set[str] = set()
    _book_title_ar = str(script.get("book_title_ar") or "").strip()
    _script_vb = (
        script.get("visual_bible")
        if isinstance(script.get("visual_bible"), dict)
        else (script.get("episode_visual_world") if isinstance(script.get("episode_visual_world"), dict) else None)
    )
    for s_idx, s_obj in enumerate(scenes):
        if isinstance(s_obj, dict):
            enrich_scene_collage_direction(
                s_obj,
                s_idx,
                len(scenes),
                used_broll_queries=used_bq_set,
                used_prop_prompts=used_pp_set,
                is_short_or_fast_test=is_short_or_fast,
                book_title_ar=_book_title_ar,
                visual_bible=_script_vb,
            )
    if is_short_or_fast:
        ms_stats = assign_shorts_motion_specs(scenes, is_short_or_fast_test=True)
        print(f"[cloud-director] source_and_wire Short motion_spec stages: {ms_stats}", flush=True)
    choreograph_transitions_and_shot_sizes(scenes)

    slug_for_storyboard = str(script.get("slug") or "episode").strip()
    storyboard_out = storyboard_out_path if storyboard_out_path is not None else (Path("out") / f"{slug_for_storyboard}-storyboard.json")
    audit = source_episode_visual_assets(
        script,
        word_timings_manifest=word_timings_manifest,
        output_dir=output_dir,
        pexels_api_key=pexels_api_key if pexels_api_key is not None else os.environ.get("PEXELS_API_KEY", ""),
        pixabay_api_key=pixabay_api_key if pixabay_api_key is not None else os.environ.get("PIXABAY_API_KEY", ""),
        gemini_api_key=gemini_api_key if gemini_api_key is not None else os.environ.get("GEMINI_API_KEY", ""),
        cloudflare_account_id=cloudflare_account_id if cloudflare_account_id is not None else os.environ.get("CLOUDFLARE_ACCOUNT_ID", ""),
        cloudflare_api_token=cloudflare_api_token if cloudflare_api_token is not None else os.environ.get("CLOUDFLARE_API_TOKEN", ""),
        unsplash_access_key=unsplash_access_key if unsplash_access_key is not None else os.environ.get("UNSPLASH_ACCESS_KEY", ""),
        storyboard_out_path=storyboard_out,
        http_get_json=http_get_json,
        http_get_bytes=http_get_bytes,
        vision_caller=vision_caller,
        style_image_generator=style_image_generator,
    )

    # Mirror canonical media/video/focal keys cleanly across scene & motion_beat payloads
    preview_thumbs: List[Dict[str, str]] = []
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        sc_focal = sc.get("focal_point") or {"x": 50, "y": 38}
        for beat in sc.get("motion_beats") or []:
            if not isinstance(beat, dict):
                continue
            payload = beat.setdefault("visual_payload", {})
            if not isinstance(payload, dict):
                payload = {}
                beat["visual_payload"] = payload
            v_url = str(payload.get("video_url") or payload.get("videoUrl") or sc.get("video_url") or "").strip()
            m_url = str(payload.get("media_url") or payload.get("mediaUrl") or sc.get("mediaPath") or sc.get("imageUrl") or "").strip()
            if v_url:
                payload["video_url"] = v_url
                payload["videoUrl"] = v_url
                sc.setdefault("video_url", v_url)
                sc.setdefault("brollUrl", v_url)
            if m_url:
                payload["media_url"] = m_url
                payload["mediaUrl"] = m_url
                sc.setdefault("media_url", m_url)
                sc.setdefault("mediaPath", m_url)
                sc.setdefault("imageUrl", m_url)
            cut_url = str(payload.get("cutout_url") or sc.get("cutout_url") or "").strip()
            blur_url = str(payload.get("bg_blur_url") or sc.get("bg_blur_url") or "").strip()
            if cut_url:
                payload["cutout_url"] = cut_url
                sc.setdefault("cutout_url", cut_url)
            if blur_url:
                payload["bg_blur_url"] = blur_url
                sc.setdefault("bg_blur_url", blur_url)
            if sc.get("source_provider") and not payload.get("source_provider"):
                payload["source_provider"] = sc["source_provider"]
            bf = payload.get("focal_point") or payload.get("focalPoint") or sc_focal
            payload["focal_point"] = bf
            payload["focalPoint"] = bf

        thumb_url = str(sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or "").strip()
        if thumb_url and len(preview_thumbs) < 12:
            preview_thumbs.append(
                {
                    "scene_id": str(sc.get("id") or ""),
                    "url": thumb_url,
                    "tier": "tier1_broll" if sc.get("video_url") else "tier2_archival",
                    "video_url": str(sc.get("video_url") or ""),
                }
            )

    script["scene_preview_thumbnails"] = preview_thumbs
    ensure_test_and_compare_concepts(script)
    return audit


def _build_word_timings_fallback_from_timings(
    slug: str,
    script: Dict[str, Any],
    timings: Dict[str, Any],
) -> Dict[str, Any]:
    """Synthesize a clean WordTimingsManifest from timings.json when faster-whisper file is absent."""
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    words_out: List[Dict[str, Any]] = []
    for w in (timings.get("words") or []):
        if not isinstance(w, dict):
            continue
        s_ms = int(round(float(w.get("startMs") or 0)))
        e_ms = int(round(max(s_ms + 40, float(w.get("endMs") or s_ms + 80))))
        words_out.append(
            {
                "word": str(w.get("word") or ""),
                "scene_id": str(w.get("sceneId") or ""),
                "start": round(s_ms / 1000.0, 3),
                "end": round(e_ms / 1000.0, 3),
                "start_ms": s_ms,
                "end_ms": e_ms,
            }
        )

    timing_by_id = {
        str(st.get("sceneId")): st
        for st in (timings.get("scenes") or [])
        if isinstance(st, dict) and st.get("sceneId")
    }
    manifest_scenes: List[Dict[str, Any]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        st = timing_by_id.get(sid) or {}
        s_sec = round(float(st.get("startMs") or 0) / 1000.0, 3)
        e_sec = round(float(st.get("endMs") or (s_sec + float(sc.get("estimatedDurationSec") or 4.0)) * 1000) / 1000.0, 3)
        beats = sc.get("motion_beats") if isinstance(sc.get("motion_beats"), list) else []
        bound_beats: List[Dict[str, Any]] = []
        for b_idx, beat in enumerate(beats):
            if not isinstance(beat, dict):
                continue
            trig = beat.get("trigger_sec")
            if not isinstance(trig, (int, float)):
                trig = round(min(e_sec, s_sec + float(beat.get("offset_sec") or b_idx * 2.2)), 3)
            b_copy = {**beat, "trigger_sec": float(trig), "trigger_ms": int(round(float(trig) * 1000))}
            beat["trigger_sec"] = b_copy["trigger_sec"]
            beat["trigger_ms"] = b_copy["trigger_ms"]
            bound_beats.append(b_copy)
        manifest_scenes.append(
            {
                "scene_id": sid,
                "start_sec": s_sec,
                "end_sec": e_sec,
                "start_ms": int(round(s_sec * 1000)),
                "end_ms": int(round(e_sec * 1000)),
                "silence_intro": bool(sc.get("silence_intro", idx == 0)),
                "re_hook": bool(sc.get("re_hook", False)),
                "word_count": int(st.get("wordCount") or len(str(sc.get("displayText") or "").split())),
                "motion_beats": bound_beats,
            }
        )

    music_drop_sec = float(script.get("music_drop_sec") or 0.0)
    if music_drop_sec <= 0 and manifest_scenes:
        first_scene = manifest_scenes[0]
        if first_scene.get("silence_intro"):
            music_drop_sec = round(min(8.5, max(1.8, float(first_scene.get("end_sec") or 3.0))), 3)

    dur_sec = round(
        float(timings.get("audioDurationMs") or timings.get("totalMs") or 0) / 1000.0
        or sum(float(sc.get("estimatedDurationSec") or 4.0) for sc in scenes if isinstance(sc, dict)),
        3,
    )
    return {
        "slug": slug,
        "duration_sec": dur_sec,
        "alignment_mode": "timings_derived",
        "music_drop_sec": music_drop_sec,
        "music_drop_ms": int(round(music_drop_sec * 1000)),
        "words": words_out,
        "scenes": manifest_scenes,
        "viral_spinoffs": list(script.get("viral_spinoffs") or []),
    }


def lock_timings_to_audio_duration(
    timings: Dict[str, Any],
    audio_duration_sec: float,
    fps: int,
    *,
    tail_hold_frames: int = 6,
) -> Tuple[int, bool]:
    """Strictly lock `timings` (totalFrames, scene spans, and word bounds) to actual voice audio + tail hold.

    Prevents stale/reused draft scene timings from extending videos 4+ seconds past the end of `voice.mp3`.
    Returns `(locked_total_frames, was_modified)`.
    """
    safe_fps = max(1, int(fps))
    safe_tail = max(0, int(tail_hold_frames))
    audio_ms = max(1, int(round(float(audio_duration_sec) * 1000.0)))
    audio_frames = max(1, int(math.ceil(float(audio_duration_sec) * safe_fps)))
    locked_total_frames = audio_frames + safe_tail
    locked_total_ms = int(round((locked_total_frames / float(safe_fps)) * 1000.0))

    old_total = int(timings.get("totalFrames") or 0)
    src_fps = max(1, int(timings.get("fps") or safe_fps))
    was_modified = old_total != locked_total_frames or src_fps != safe_fps

    timings["fps"] = safe_fps
    timings["audioDurationMs"] = audio_ms
    timings["tailBufferMs"] = int(round((safe_tail / float(safe_fps)) * 1000.0))
    timings["loopTailFrames"] = safe_tail
    timings["totalFrames"] = locked_total_frames
    timings["totalMs"] = locked_total_ms

    t_scenes = timings.get("scenes")
    if isinstance(t_scenes, list) and t_scenes:
        fps_ratio = float(safe_fps) / float(src_fps)
        scaled_ends = [
            int(round(int(ts.get("endFrame") or 0) * fps_ratio))
            for ts in t_scenes
            if isinstance(ts, dict)
        ]
        last_end = max(scaled_ends, default=0)
        needs_rescale = last_end > locked_total_frames or (last_end > 0 and abs(last_end - locked_total_frames) > safe_tail)
        if needs_rescale and last_end > 0:
            scale = float(audio_frames) / float(last_end)
            cursor = 0
            for idx, ts in enumerate(t_scenes):
                if not isinstance(ts, dict):
                    continue
                is_last = idx == len(t_scenes) - 1
                sf = 0 if idx == 0 else cursor
                raw_ef = int(round(int(ts.get("endFrame") or 0) * fps_ratio))
                ef = locked_total_frames if is_last else max(sf + 1, min(locked_total_frames - max(0, len(t_scenes) - 1 - idx), int(round(raw_ef * scale))))
                ts["startFrame"] = sf
                ts["endFrame"] = ef
                ts["durationFrames"] = max(1, ef - sf)
                ts["startMs"] = int(round((sf / float(safe_fps)) * 1000.0))
                ts["endMs"] = locked_total_ms if is_last else min(audio_ms, int(round((ef / float(safe_fps)) * 1000.0)))
                cursor = ef
            was_modified = True
        else:
            # Ensure final scene closes cleanly at locked_total_frames without overflowing
            last_ts = t_scenes[-1]
            if isinstance(last_ts, dict) and int(last_ts.get("endFrame") or 0) != locked_total_frames:
                sf_last = min(locked_total_frames - 1, max(0, int(last_ts.get("startFrame") or 0)))
                last_ts["startFrame"] = sf_last
                last_ts["endFrame"] = locked_total_frames
                last_ts["durationFrames"] = max(1, locked_total_frames - sf_last)
                last_ts["endMs"] = locked_total_ms
                was_modified = True

    t_words = timings.get("words")
    if isinstance(t_words, list):
        for w in t_words:
            if not isinstance(w, dict):
                continue
            ws_ms = max(0, min(audio_ms, int(w.get("startMs") or 0)))
            we_ms = max(ws_ms, min(audio_ms, int(w.get("endMs") or ws_ms)))
            sf_w = max(0, min(locked_total_frames - 1, int(round((ws_ms / 1000.0) * safe_fps))))
            ef_w = max(sf_w + 1, min(locked_total_frames, int(round((we_ms / 1000.0) * safe_fps))))
            if w.get("startMs") != ws_ms or w.get("endMs") != we_ms or w.get("endFrame") != ef_w:
                w["startMs"] = ws_ms
                w["endMs"] = we_ms
                w["startFrame"] = sf_w
                w["endFrame"] = ef_w
                was_modified = True

    return locked_total_frames, was_modified


def write_remotion_props(
    slug: str,
    script_path: Path,
    timings_path: Path,
    out_props_path: Path,
    episode_id: str = "",
    *,
    word_timings_path: Optional[Path] = None,
    skip_asset_sourcing: bool = False,
    skip_critic_council: bool = False,
    skip_vision_critic: bool = False,
) -> Dict[str, Any]:
    try:
        from media_fetcher import verify_and_sanitize_script_assets  # type: ignore

        verify_and_sanitize_script_assets(script_path, episode_id=episode_id or slug)
    except Exception as exc:
        print(f"[cloud-director] Pre-render disk verify note: {exc}", flush=True)

    script = json.loads(script_path.read_text(encoding="utf-8"))
    timings = json.loads(timings_path.read_text(encoding="utf-8")) if timings_path.is_file() else {}
    theme = str(script.get("theme") or "power").strip().lower()
    if theme not in VALID_THEMES:
        theme = "power"

    platform_val = str(script.get("platform") or "tiktok").strip().lower()
    raw_fps = script.get("fps") or timings.get("fps")
    resolved_fps = (int(raw_fps) if raw_fps in (30, 60) else 30) if platform_val == "youtube" else 30
    script["fps"] = resolved_fps

    # Read-only audio duration probe -> enforce Zero-Cutoff Lock: ceil(audioSec * fps) + 15
    voice_mp3_path = Path("public") / "assets" / slug / "voice.mp3"
    probed_audio_sec = probe_audio_duration_sec(voice_mp3_path)
    if probed_audio_sec is None and isinstance(timings, dict) and timings.get("totalDurationSec"):
        probed_audio_sec = float(timings["totalDurationSec"])
    if probed_audio_sec is None and isinstance(timings, dict) and timings.get("durationInFrames"):
        probed_audio_sec = float(timings["durationInFrames"]) / max(1, resolved_fps)
    calc_frames = int(
        round(
            sum(float(sc.get("estimatedDurationSec") or 3.5) for sc in (script.get("scenes") or []))
            * resolved_fps
        )
    )
    tail_frames_sync = round(2.5 * resolved_fps) if platform_val == "youtube" else (5 if resolved_fps <= 35 else 15)
    locked_total_frames = compute_locked_total_frames(
        calculated_frames=max(1, calc_frames),
        audio_duration_sec=probed_audio_sec,
        fps=resolved_fps,
        tail_frames=tail_frames_sync,
        hard_lock_to_audio=(probed_audio_sec is not None and probed_audio_sec > 0),
    )
    if probed_audio_sec is not None and probed_audio_sec > 0 and isinstance(timings, dict) and timings:
        locked_total_frames, timings_clamped = lock_timings_to_audio_duration(
            timings,
            probed_audio_sec,
            resolved_fps,
            tail_hold_frames=tail_frames_sync,
        )
        if timings_clamped and timings_path.is_file():
            timings_path.write_text(
                json.dumps(timings, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            print(
                f"[cloud-director] Hard-locked stale timings.json -> {locked_total_frames} frames "
                f"(audio={probed_audio_sec:.3f}s + tail={tail_frames_sync}f @ {resolved_fps}fps)",
                flush=True,
            )
    script["lockedTotalFrames"] = locked_total_frames
    if probed_audio_sec is not None:
        script["probedAudioDurationSec"] = round(probed_audio_sec, 4)

    # Load or build millisecond WordTimingsManifest (`word_timings.json`)
    wt_candidates = [
        word_timings_path,
        script_path.parent / "word_timings.json",
        Path("public") / "assets" / slug / "word_timings.json",
    ]
    word_manifest: Optional[Dict[str, Any]] = None
    for cand in wt_candidates:
        if cand is not None and Path(cand).is_file():
            try:
                loaded = json.loads(Path(cand).read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    word_manifest = loaded
                    break
            except Exception:
                pass
    if word_manifest is None:
        if voice_mp3_path.is_file():
            try:
                word_manifest = align_audio_to_manifest(
                    script,
                    audio_path=voice_mp3_path,
                    duration_sec=probed_audio_sec,
                    out_manifest_path=script_path.parent / "word_timings.json",
                )
            except TTSInstructionLeakError:
                raise
            except Exception as exc:
                print(f"[cloud-director] word_aligner fallback ({exc})", flush=True)
        if word_manifest is None:
            word_manifest = _build_word_timings_fallback_from_timings(slug, script, timings)

    music_drop_sec = float(
        word_manifest.get("music_drop_sec")
        or script.get("music_drop_sec")
        or 0.0
    )
    script["music_drop_sec"] = round(music_drop_sec, 3)
    script["music_drop_ms"] = int(round(music_drop_sec * 1000))
    if isinstance(word_manifest.get("viral_spinoffs"), list) and word_manifest["viral_spinoffs"]:
        script["viral_spinoffs"] = word_manifest["viral_spinoffs"]
    script["wordTimingsManifest"] = word_manifest

    # Hydrate motion_beats `trigger_sec` AND resolve trigger_word `events` -> exact `trigger_frame`
    manifest_scene_map = {
        str(ms.get("scene_id")): ms
        for ms in (word_manifest.get("scenes") or [])
        if isinstance(ms, dict) and ms.get("scene_id")
    }
    for sc in script.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        ms_hit = manifest_scene_map.get(str(sc.get("id") or ""))
        if ms_hit and isinstance(ms_hit.get("motion_beats"), list) and ms_hit["motion_beats"]:
            sc["motion_beats"] = ms_hit["motion_beats"]
    wm_words: List[AlignedWordTiming] = []
    for raw_w in word_manifest.get("words") or []:
        if not isinstance(raw_w, dict):
            continue
        w_txt = str(raw_w.get("word") or "")
        w_s = float(raw_w.get("start") if raw_w.get("start") is not None else float(raw_w.get("start_ms") or 0) / 1000.0)
        w_e = float(raw_w.get("end") if raw_w.get("end") is not None else max(w_s + 0.05, float(raw_w.get("end_ms") or 0) / 1000.0))
        wm_words.append(
            AlignedWordTiming(
                word=w_txt,
                normalized=normalize_align_token(w_txt),
                scene_id=str(raw_w.get("scene_id") or ""),
                word_index=int(raw_w.get("word_index") or 0),
                start=w_s,
                end=w_e,
                start_ms=int(round(w_s * 1000)),
                end_ms=int(round(w_e * 1000)),
                probability=raw_w.get("probability"),
            )
        )
    if wm_words:
        resolve_trigger_word_events(script.get("scenes") or [], wm_words, fps=resolved_fps)
    choreograph_transitions_and_shot_sizes(script.get("scenes") or [])

    # Module 1: Semantic Title Audit, Arabic hamza preservation, live Short `motion_spec` wiring,
    # and spoken Arabic percentage/decade hygiene (`tts_text` ONLY, keeping `display_text` digits intact!).
    t_audit = semantic_title_audit(
        str(script.get("title") or ""),
        thesis=str(script.get("subtitle") or script.get("title") or ""),
    )
    if not t_audit.get("passed"):
        script["title"] = t_audit["corrected_title"]
        print(f"[cloud-director][title-audit] {t_audit['issue']}", flush=True)
    is_short_props = (platform_val != "youtube") or bool(script.get("fast_test_45s"))
    for sc in script.get("scenes") or []:
        if isinstance(sc, dict):
            disp = str(sc.get("display_text") or sc.get("displayText") or "").strip()
            if disp:
                restored = restore_arabic_hamzas(disp)
                sc["display_text"] = restored
                sc["displayText"] = restored
            raw_tts = str(sc.get("tts_text") or sc.get("narration_tashkeel") or sc.get("spokenText") or disp).strip()
            if raw_tts:
                clean_tts = fix_arabic_spoken_decade_cases(
                    convert_percentage_digits_for_tts(strip_final_case_endings(raw_tts))
                )
                sc["tts_text"] = clean_tts
                sc["narration_tashkeel"] = clean_tts
                sc["spokenText"] = clean_tts
    if is_short_props and isinstance(script.get("scenes"), list):
        ms_props_stats = assign_shorts_motion_specs(script["scenes"], is_short_or_fast_test=True)
        b3_stats = assign_blender_hero_specs(script["scenes"], script, is_short=True, timings=timings)
        imp_cnt = assign_word_impulses(script["scenes"], word_manifest, fps=resolved_fps, max_impulses=3)
        silence_drop_win = compute_silence_drop_window(
            word_manifest,
            fps=resolved_fps,
            total_frames=locked_total_frames,
        )
        if silence_drop_win is not None:
            script["silence_drop_window"] = silence_drop_win
        else:
            script.pop("silence_drop_window", None)
        print(
            f"[cloud-director][draft-props] Short motion_spec stages locked: {ms_props_stats} "
            f"| blender_3d={b3_stats} | word_impulses={imp_cnt} | silence_drop={silence_drop_win}",
            flush=True,
        )

    # Module 2: Acoustic Breath-Pause Cut Snapping (pure wave+numpy, contiguous frames + J-cuts)
    try:
        prosody_report = apply_prosody_cuts_to_timings(
            script,
            timings,
            word_manifest=word_manifest,
            audio_path=(voice_mp3_path if voice_mp3_path.is_file() else None),
        )
        print(
            f"[prosody-cuts] valleys={len(prosody_report.valleys)} "
            f"snapped={len(prosody_report.snapped_cuts)} j_cuts={len(prosody_report.j_cuts)} "
            f"contiguous={prosody_report.contiguous}",
            flush=True,
        )
    except Exception as exc:
        print(f"[prosody-cuts] note (non-fatal): {exc}", flush=True)

    # Hard max static visual hold <= 3.5s on vertical Shorts AFTER prosody alignment
    if is_short_props and isinstance(script.get("scenes"), list):
        split_cnt = enforce_max_static_hold_pacing(
            script,
            timings,
            max_hold_sec=MAX_STATIC_VISUAL_HOLD_SEC,
        )
        if split_cnt > 0:
            print(
                f"[cloud-director] paced {split_cnt} extra visual cut(s) to enforce <= {MAX_STATIC_VISUAL_HOLD_SEC}s max static hold",
                flush=True,
            )
        # Re-lock Blender 3D hero beat durations strictly to final post-prosody timings frames!
        t_dur_map = {
            str(ts.get("sceneId")): round(float(ts.get("durationFrames") or 0) / max(1.0, float(resolved_fps)), 3)
            for ts in (timings.get("scenes") or [])
            if isinstance(ts, dict) and ts.get("sceneId") and isinstance(ts.get("durationFrames"), (int, float))
        }
        for sc_sync in script["scenes"]:
            b3_sync = sc_sync.get("blender_3d") if isinstance(sc_sync, dict) else None
            if isinstance(b3_sync, dict) and b3_sync.get("enabled") is True:
                exact_sec = t_dur_map.get(str(sc_sync.get("id") or ""))
                if exact_sec and exact_sec > 0.5:
                    b3_sync["beat_duration_sec"] = exact_sec
                    b3_sync["duration_frames"] = max(44, min(78, int(round(exact_sec * 24.0))))

    # Wire Module 3 `engine/media/asset_guard.py` (FLUX.2 ladder, B-roll reranker, CIE-LAB, saliency, dHash)
    if not skip_asset_sourcing and not script.get("episode_asset_audit"):
        try:
            asset_audit = source_and_wire_episode_assets(
                script,
                word_timings_manifest=word_manifest,
            )
            print(
                f"[cloud-director] asset_guard wired: unique={asset_audit['unique_count']} "
                f"(tier1_broll={asset_audit['tier1_broll_count']}, "
                f"tier2_archival={asset_audit['tier2_archival_count']}, "
                f"tier3_gen={asset_audit['tier3_generated_count']}, "
                f"rejected={asset_audit['rejected_count']})",
                flush=True,
            )
        except Exception as exc:
            print(f"[cloud-director] asset_guard sourcing note (non-fatal): {exc}", flush=True)

    # Pre-critic asset completeness guard: acquire any still-empty scenes BEFORE building contact sheet
    # (prevents blank MISSING ASSET tiles from dragging global_cohesion_score down to 4.0).
    if not skip_asset_sourcing and isinstance(script.get("scenes"), list):
        missing_before_vc = [
            sc for sc in script["scenes"]
            if isinstance(sc, dict)
            and str(sc.get("visual_mode") or sc.get("collage_visual_mode") or "").lower() != "archival_doc"
            and not (sc.get("cutout_url") or sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or sc.get("video_url") or sc.get("brollUrl"))
        ]
        if missing_before_vc:
            try:
                print(
                    f"[cloud-director] filling {len(missing_before_vc)} empty scene(s) before vision-critic audit...",
                    flush=True,
                )
                # Seed registry with already-used assets so gap-fill never picks duplicates
                # that enforce_episode_wide_asset_uniqueness would wipe back to empty.
                fill_registry = EpisodeAssetRegistry()
                for existing_sc in script["scenes"]:
                    if not isinstance(existing_sc, dict):
                        continue
                    if existing_sc.get("asset_id"):
                        fill_registry.register(str(existing_sc["asset_id"]))
                    for uk in ("video_url", "videoUrl", "brollUrl", "cutout_url", "media_url", "mediaPath", "imageUrl", "mediaUrl"):
                        u_val = str(existing_sc.get(uk) or "").strip()
                        if u_val:
                            fill_registry.register("", url=u_val)
                    dh_hex = str(existing_sc.get("dhash_hex") or "").strip().lower().replace("0x", "")
                    if re.fullmatch(r"[0-9a-f]{16}", dh_hex):
                        fill_registry.register_dhash(int(dh_hex, 16))
                fill_script = {
                    **script,
                    "scenes": missing_before_vc,
                }
                source_episode_visual_assets(
                    fill_script,
                    word_timings_manifest=word_manifest,
                    gemini_api_key=os.environ.get("GEMINI_API_KEY", ""),
                    cloudflare_account_id=os.environ.get("CLOUDFLARE_ACCOUNT_ID", ""),
                    cloudflare_api_token=os.environ.get("CLOUDFLARE_API_TOKEN", ""),
                    pixabay_api_key=os.environ.get("PIXABAY_API_KEY", ""),
                    unsplash_access_key=os.environ.get("UNSPLASH_ACCESS_KEY", ""),
                    registry=fill_registry,
                )
            except Exception as fill_exc:
                print(f"[cloud-director] pre-critic gap fill note: {fill_exc}", flush=True)

    # Module 4: Global-Local Multimodal Vision Critic BEFORE Remotion starts (runs in draft/tiktok_viral too, fail-safe!)
    trace_out_file = Path("out") / f"{slug}-director-trace.json"
    if not skip_vision_critic and isinstance(script.get("scenes"), list) and script["scenes"]:
        try:
            eff_vc_bible = (
                script.get("visual_bible")
                if isinstance(script.get("visual_bible"), dict)
                else (
                    script.get("episode_visual_world")
                    if isinstance(script.get("episode_visual_world"), dict)
                    else {}
                )
            )
            write_director_trace(
                {
                    "slug": slug,
                    "platform": platform_val,
                    "locked_title": script.get("title") or "",
                    "title_audit": t_audit,
                    "visual_bible": eff_vc_bible,
                    "beats": [
                        {
                            "beat_id": s.get("id"),
                            "visual_mode": s.get("visual_mode") or s.get("collage_visual_mode"),
                            "camera_framing": s.get("camera_framing") or s.get("shot_size"),
                            "focal_x": s.get("focal_x", 0.5),
                            "focal_y": s.get("focal_y", 0.45),
                            "dhash_hex": s.get("dhash_hex", ""),
                            "asset_path": s.get("cutout_url") or s.get("media_url") or s.get("video_url") or "",
                        }
                        for s in script["scenes"]
                        if isinstance(s, dict)
                    ],
                },
                trace_out_file,
            )
            gemini_key_vc = os.environ.get("GEMINI_API_KEY", "").strip()
            cf_acct_vc = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
            cf_token_vc = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
            vc_orient = "portrait" if platform_val != "youtube" else "landscape"
            vc_assets_dir = Path("public") / "assets" / slug
            vc_repair_counter = {"n": 0}

            def _regenerate_beat_for_vision_critic(
                sc: Dict[str, Any],
                action: str,
                positive_prompt: str,
            ) -> Optional[Dict[str, Any]]:
                if not cf_acct_vc or not cf_token_vc or is_cf_quota_exhausted():
                    return None
                vc_repair_counter["n"] += 1
                sid = str(sc.get("id") or f"Scene{vc_repair_counter['n']:02d}")
                spoken = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "")
                want_cutout = (action == "regenerate_cutout") and (not is_short_props)
                target_mode = "integrated_cutout" if want_cutout else "editorial_scene_full"
                eff_prompt = sanitize_positive_prompt(positive_prompt) or resolve_scene_flux_prompt(
                    sc, visual_bible=eff_vc_bible, spoken_text=spoken
                )
                img_bytes, used_model = generate_cloudflare_flux_with_ladder(
                    eff_prompt,
                    visual_mode=target_mode,
                    orientation=vc_orient,
                    spoken_text=spoken,
                    scene=sc,
                    visual_bible=eff_vc_bible,
                    gemini_api_key=gemini_key_vc,
                    account_id=cf_acct_vc,
                    api_token=cf_token_vc,
                    prefer_fast_model=True,
                )
                if not img_bytes:
                    return None
                # FIX 5: Prevent Vision Critic repairs from saving perceptual dHash duplicates on Shorts!
                new_dh_val: Optional[int] = None
                if is_short_props:
                    try:
                        from PIL import Image as _PILImage  # type: ignore
                        import io as _io
                        with _PILImage.open(_io.BytesIO(img_bytes)) as _vim:
                            new_dh_val = compute_dhash(_vim)
                        other_dhashes = [
                            int(str(o.get("dhash_hex")).lower().replace("0x", ""), 16)
                            for o in (script.get("scenes") or [])
                            if isinstance(o, dict)
                            and str(o.get("id") or "") != sid
                            and re.fullmatch(r"[0-9a-f]{16}", str(o.get("dhash_hex") or "").lower().replace("0x", ""))
                        ]
                        if is_dhash_duplicate(new_dh_val, other_dhashes, max_distance=DEFAULT_DHASH_MAX_HAMMING):
                            print(f"[vision-critic] rejected duplicate dHash repair image for {sid}", flush=True)
                            return None
                    except Exception:
                        new_dh_val = None
                vc_assets_dir.mkdir(parents=True, exist_ok=True)
                stamp = f"vcrepair{vc_repair_counter['n']}"
                updated = dict(sc)
                if new_dh_val is not None:
                    updated["dhash_hex"] = format_dhash_hex(new_dh_val)
                if want_cutout:
                    raw_p = vc_assets_dir / f"{sid}_{stamp}_raw.png"
                    cut_p = vc_assets_dir / f"{sid}_{stamp}_cutout.png"
                    raw_p.write_bytes(img_bytes)
                    try:
                        extract_paper_cutout(raw_p, cut_p, mode="editorial_color")
                        cut_rel = f"assets/{slug}/{cut_p.name}"
                        raw_rel = f"assets/{slug}/{raw_p.name}"
                        updated["cutout_url"] = cut_rel
                        updated["media_url"] = raw_rel
                        updated["mediaPath"] = raw_rel
                        updated["imageUrl"] = raw_rel
                        updated["visual_mode"] = "integrated_cutout"
                        updated["collage_visual_mode"] = "integrated_cutout"
                        updated["source_provider"] = "cloudflare_flux_cutout"
                    except Exception:
                        cut_p.unlink(missing_ok=True)
                        ed_p = vc_assets_dir / f"{sid}_{stamp}_scene.png"
                        raw_p.replace(ed_p)
                        blur_p = vc_assets_dir / f"{sid}_{stamp}_bg_blur.jpg"
                        try:
                            create_25d_blurred_backdrop(ed_p, blur_p, blur_radius=14)
                            updated["bg_blur_url"] = f"assets/{slug}/{blur_p.name}"
                        except Exception:
                            pass
                        ed_rel = f"assets/{slug}/{ed_p.name}"
                        updated.pop("cutout_url", None)
                        updated["media_url"] = ed_rel
                        updated["mediaPath"] = ed_rel
                        updated["imageUrl"] = ed_rel
                        updated["visual_mode"] = "editorial_scene_full"
                        updated["collage_visual_mode"] = "editorial_scene_full"
                        updated["source_provider"] = "cloudflare_flux_scene"
                else:
                    ed_p = vc_assets_dir / f"{sid}_{stamp}_scene.png"
                    ed_p.write_bytes(img_bytes)
                    blur_p = vc_assets_dir / f"{sid}_{stamp}_bg_blur.jpg"
                    try:
                        create_25d_blurred_backdrop(ed_p, blur_p, blur_radius=14)
                        updated["bg_blur_url"] = f"assets/{slug}/{blur_p.name}"
                    except Exception:
                        pass
                    ed_rel = f"assets/{slug}/{ed_p.name}"
                    for stale_k in ("video_url", "videoUrl", "brollUrl", "cutout_url"):
                        updated.pop(stale_k, None)
                    updated["media_url"] = ed_rel
                    updated["mediaPath"] = ed_rel
                    updated["imageUrl"] = ed_rel
                    updated["visual_mode"] = "editorial_scene_full"
                    updated["collage_visual_mode"] = "editorial_scene_full"
                    updated["source_provider"] = "cloudflare_flux_scene"
                if eff_prompt:
                    updated["literal_prop_prompt"] = eff_prompt
                    updated["flux_prompt"] = eff_prompt
                updated["vision_critic_repaired_model"] = used_model
                return updated

            print(
                f"[vision-critic] auditing {len(script['scenes'])} beat(s) "
                f"(slug={slug}, mode={script.get('production_mode') or platform_val}, "
                f"fast_test_45s={bool(script.get('fast_test_45s'))})",
                flush=True,
            )
            vc_res = run_global_local_vision_critic(
                script["scenes"],
                visual_bible=eff_vc_bible or None,
                slug=slug,
                public_dir=Path("public"),
                out_dir=Path("out"),
                gemini_api_key=gemini_key_vc,
                trace_path=trace_out_file,
                max_repair_passes=(1 if is_short_props else 2),
                max_repairs_per_pass=(2 if is_short_props else 4),
                strict_short_broll=is_short_props,
                regenerate_fn=(
                    _regenerate_beat_for_vision_critic
                    if (cf_acct_vc and cf_token_vc and not is_cf_quota_exhausted())
                    else None
                ),
            )
            script["vision_critic_report"] = vc_res.to_dict()
        except Exception as vc_exc:
            print(f"[vision-critic] non-fatal skip: {vc_exc}", flush=True)

    # Guarantee all 3 Test & Compare cover concepts (A/B/C) exist with hero media paths
    concepts = ensure_test_and_compare_concepts(script)

    # Execute 3-Tier Critic Council pre-final-render (Tiers 1 -> 2 -> 3 Contact Sheet 3x3)
    if not skip_critic_council:
        gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        council = CriticCouncil(use_script_llm=bool(gemini_key))
        council_report, script = council.run(
            script,
            timings=timings if isinstance(timings, dict) and timings else None,
            audio_path=voice_mp3_path if voice_mp3_path.is_file() else None,
            audio_duration_sec=probed_audio_sec,
            out_dir=Path("out"),
            episode_id=episode_id or slug,
            persist_to_supabase=True,
        )
        _sync_final_captions_and_punctuation(script)
        script["critic_council_report"] = council_report.to_dict()
        if council_report.contact_sheet_url:
            script["contact_sheet_url"] = council_report.contact_sheet_url
        locked_total_frames = int(script.get("lockedTotalFrames") or locked_total_frames)
        print(
            f"[cloud-director] CriticCouncil pre-render verdict: passed={council_report.passed}, "
            f"retries={council_report.retries_used}, repairs={len(council_report.applied_repairs)}, "
            f"vision_fallback={council_report.vision_fallback_used}",
            flush=True,
        )

    # Final hard audio-video duration lock before serializing props
    if probed_audio_sec is not None and probed_audio_sec > 0 and isinstance(timings, dict) and timings:
        locked_total_frames, timings_clamped_final = lock_timings_to_audio_duration(
            timings,
            probed_audio_sec,
            resolved_fps,
            tail_hold_frames=tail_frames_sync,
        )
        script["lockedTotalFrames"] = locked_total_frames
        if timings_clamped_final and timings_path.is_file():
            timings_path.write_text(
                json.dumps(timings, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )

    # Final invariant right before serializing /tmp/draft-props.json: enforce uniqueness on Shorts
    if is_short_props and isinstance(script.get("scenes"), list):
        enforce_episode_wide_asset_uniqueness(script["scenes"])
    # Refresh exact millisecond-synced timeline_map + actual_duration_sec before rendering
    write_episode_workspace(script, episode_id=episode_id or slug, timings=timings)
    script_path.write_text(
        json.dumps(script, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    props = {
        "slug": slug,
        "platform": platform_val,
        "fps": resolved_fps,
        "cinema_motion_blur_samples": 1 if platform_val == "youtube" else 6,
        "durationInFrames": locked_total_frames,
        "lockedTotalFrames": locked_total_frames,
        **({"probedAudioDurationSec": round(probed_audio_sec, 4)} if probed_audio_sec is not None else {}),
        "music_drop_sec": round(music_drop_sec, 3),
        "musicDropSec": round(music_drop_sec, 3),
        "wordTimingsManifest": word_manifest,
        **({"silence_drop_window": script["silence_drop_window"]} if script.get("silence_drop_window") else {}),
        "viral_spinoffs": list(script.get("viral_spinoffs") or []),
        "test_and_compare_concepts": concepts,
        "theme": theme,
        "channel_handle": normalize_channel_handle(script.get("channel_handle") or fetch_studio_settings_from_supabase().get("channel_handle")),
        "targetDurationSec": script.get("targetDurationSec", 30),
        "coverHeadline": script.get("coverHeadline") or script.get("thumbnail_hook") or script.get("title") or "",
        "coverHeadlineA": script.get("cover_a_headline") or concepts[0]["thumbnail_hook"],
        "coverHeadlineB": script.get("cover_b_headline") or concepts[1]["thumbnail_hook"],
        "coverHeadlineC": script.get("cover_c_headline") or concepts[2]["thumbnail_hook"],
        **({"coverAHeroPath": script["coverAHeroPath"]} if script.get("coverAHeroPath") else {}),
        **({"thumbnail_hook": script["thumbnail_hook"]} if script.get("thumbnail_hook") else {}),
        **({"thumbnail_concept": script["thumbnail_concept"]} if script.get("thumbnail_concept") else {}),
        "bookCoverPath": script.get("bookCoverPath") or "",
        "production_mode": script.get("production_mode") or ("youtube_long" if script.get("platform") == "youtube" else "standard_30s"),
        "seamless_loop": False if script.get("platform") == "youtube" else (True if script.get("seamless_loop") is None else bool(script.get("seamless_loop"))),
        **({"file_number": int(script["file_number"])} if script.get("file_number") else {}),
        "script": script,
        "timings": timings,
    }
    out_props_path.parent.mkdir(parents=True, exist_ok=True)
    out_props_path.write_text(json.dumps(props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return props


def _parse_bool_flag(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return str(value or "").strip().lower() in ("true", "1", "yes", "on")


def _argparse_bool(raw: str) -> bool:
    low = str(raw or "").strip().lower()
    if low in ("true", "1", "yes", "on"):
        return True
    if low in ("false", "0", "no", "off", ""):
        return False
    raise argparse.ArgumentTypeError(f"Expected boolean value (true/false), got {raw!r}")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate Athar Studio script.json via Gemini ListModels auto-discovery")
    p.add_argument("--episode-file", default="", help="Optional JSON file fetched from Supabase episodes table")
    p.add_argument("--sync-existing", action="store_true", help="Sync existing script_json from --episode-file instead of calling Gemini")
    p.add_argument("--extract-shorts", default="", help="Path to 16:9 YouTube episode JSON to extract 3 standalone 9:16 Shorts")
    p.add_argument("--out-shorts", default="", help="Output path for extracted 3 Shorts bundle JSON")
    p.add_argument("--write-props", default="", help="Write combined Remotion input props JSON from script.json + timings.json")
    p.add_argument("--episode-id", default="", help="Supabase episode UUID for isolated episodes/<book_slug>/<episode_id>/ workspace")
    p.add_argument("--timings", default="", help="Path to timings.json when using --write-props")
    p.add_argument("--word-timings", default="", help="Path to word_timings.json when using --write-props")
    p.add_argument("--skip-asset-sourcing", action="store_true", help="Skip asset_guard sourcing when reusing vetted draft manifest")
    p.add_argument("--skip-critic-council", action="store_true", help="Skip CriticCouncil pre-render pass (used for fast unit/draft props)")
    p.add_argument("--stage", default="", choices=["", "draft", "render"], help="Two-stage factory routing (draft | render)")
    p.add_argument("--source-assets-only", action="store_true", help="Invoke Prompt 3 engine/media/asset_guard.py on --out-script and save updated manifest")
    p.add_argument("--autopilot", action="store_true", help="Autonomously pick next unrepeated topic & cadence via editorial brain + anti-cliche memory")
    p.add_argument("--editorial-brain", action="store_true", help="Run full Package 2 Editorial Brain (RareFactHunter + AntiClicheMemory + 5-to-1 Pitch Court + Approval Gate)")
    p.add_argument("--pillar", default="", help="Editorial pillar tag (brain_habits, decision_biases, rare_cases, money_psychology)")
    p.add_argument("--approval-mode", default="", choices=["", "manual", "auto"], help="Override APPROVAL_MODE (manual | auto)")
    p.add_argument("--hunt-only", action="store_true", help="Explicit pitch-hunt-only run (may halt when APPROVAL_MODE=manual)")
    p.add_argument(
        "--fast-test-45s",
        nargs="?",
        const=True,
        default=None,
        type=_argparse_bool,
        help="Generate a tight 45-second documentary test (10-12 visual beats @ 3.5-4.5s); accepts optional true/false",
    )
    p.add_argument("--viral-mode", default="", choices=["", "youtube_master", "tiktok_viral"], help="Run 3-agent Adversarial Viral Loop (youtube_master | tiktok_viral)")
    p.add_argument("--prompt", default="", help="Episode prompt / book / idea")
    p.add_argument("--platform", default="tiktok", choices=["tiktok", "youtube"])
    p.add_argument("--duration", type=int, default=30, help="Target duration in seconds")
    p.add_argument("--slug", default="", help="Episode slug")
    p.add_argument("--out-script", default="", help="Path to write script.json")
    p.add_argument("--out-meta", default="", help="Path to write full metadata + script_json JSON")
    return p.parse_args()


def main() -> None:
    args = parse_args()

    if args.source_assets_only:
        slug = args.slug.strip()
        script_p = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
        if not script_p.is_file():
            raise FileNotFoundError(f"Script file not found: {script_p}")
        script_data = json.loads(script_p.read_text(encoding="utf-8"))
        wt_data = None
        if args.word_timings and Path(args.word_timings).is_file():
            wt_data = json.loads(Path(args.word_timings).read_text(encoding="utf-8"))
        audit = source_and_wire_episode_assets(script_data, word_timings_manifest=wt_data)
        script_p.write_text(json.dumps(script_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if args.out_meta:
            mp = Path(args.out_meta)
            mp.parent.mkdir(parents=True, exist_ok=True)
            mp.write_text(
                json.dumps({"asset_audit": audit, "script_json": script_data}, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
        print(f"[cloud-director] Sourced 3-tier assets -> {script_p} (unique={audit['unique_count']})", flush=True)
        return

    if args.write_props:
        slug = args.slug.strip()
        if not slug:
            raise ValueError("--slug is required with --write-props")
        script_p = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
        timings_p = Path(args.timings) if args.timings else Path("src") / "videos" / slug / "timings.json"
        wt_p = Path(args.word_timings) if args.word_timings else None
        write_remotion_props(
            slug,
            script_p,
            timings_p,
            Path(args.write_props),
            episode_id=args.episode_id.strip(),
            word_timings_path=wt_p,
            skip_asset_sourcing=args.skip_asset_sourcing,
            skip_critic_council=args.skip_critic_council,
        )
        print(f"[cloud-director] Wrote Remotion props & synced timeline_map -> {args.write_props}", flush=True)
        return

    if args.sync_existing:
        if not args.episode_file:
            raise ValueError("--episode-file is required with --sync-existing")
        ep = json.loads(Path(args.episode_file).read_text(encoding="utf-8"))
        slug = str(ep.get("slug") or args.slug).strip()
        out_script_path = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
        out_meta_path = Path(args.out_meta) if args.out_meta else None
        sync_existing_episode(ep, out_script_path, out_meta_path)
        print(f"[cloud-director] Synced existing episode '{slug}' -> {out_script_path}", flush=True)
        return

    if args.extract_shorts:
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("Missing GEMINI_API_KEY environment variable.")
        parent_ep = json.loads(Path(args.extract_shorts).read_text(encoding="utf-8"))
        bundle = extract_shorts_from_episode(parent_ep, api_key)
        out_p = Path(args.out_shorts) if args.out_shorts else Path("out") / "extracted-shorts.json"
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"[cloud-director] Extracted {len(bundle['shorts'])} standalone 9:16 Shorts -> {out_p}",
            flush=True,
        )
        return

    if args.viral_mode:
        viral_pillar = args.pillar.strip() or "money_psychology"
        viral_topic = args.prompt.strip()
        if not viral_topic:
            raise ValueError("--prompt is required with --viral-mode")
        viral_slug = args.slug.strip() or f"athar-{args.viral_mode.replace('_', '-')}-{int(time.time())}"
        res_dict = run_viral_brain_pipeline(
            viral_topic,
            pillar_tag=viral_pillar,
            mode=args.viral_mode,
            auto_fill_motion_beats=True,
            auto_prepare_tts_track=True,
            auto_source_assets=(not args.skip_asset_sourcing),
        )
        script_payload = res_dict["script"]
        script_payload.setdefault("slug", viral_slug)
        script_payload.setdefault("platform", "youtube" if args.viral_mode == "youtube_master" else "tiktok")
        script_payload.setdefault("blueprint_id", "athar_youtube_ar" if args.viral_mode == "youtube_master" else "athar_tiktok_ar")
        if args.stage:
            script_payload["workflow_stage"] = "awaiting_approval" if args.stage == "draft" else "rendering"
        ensure_test_and_compare_concepts(script_payload)
        out_script_path = Path(args.out_script) if args.out_script else Path("src") / "videos" / viral_slug / "script.json"
        out_script_path.parent.mkdir(parents=True, exist_ok=True)
        out_script_path.write_text(json.dumps(script_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if args.out_meta:
            meta_p = Path(args.out_meta)
            meta_p.parent.mkdir(parents=True, exist_ok=True)
            meta_payload = {
                **res_dict,
                "slug": viral_slug,
                "platform": script_payload["platform"],
                "blueprint_id": script_payload["blueprint_id"],
                "title": script_payload.get("title") or viral_topic,
                "cover_headline": script_payload.get("cover_a_headline") or script_payload.get("coverHeadline") or viral_topic,
                "script_json": script_payload,
            }
            meta_p.write_text(json.dumps(meta_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"[cloud-director] Viral brain ({args.viral_mode}, stage={args.stage or 'full'}) passed={res_dict['passed']} "
            f"passes={res_dict['passes_used']}/{res_dict['max_passes']} -> {out_script_path}",
            flush=True,
        )
        return

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY environment variable.")

    prompt_text = args.prompt.strip()
    platform = args.platform
    duration = args.duration
    slug = args.slug.strip()
    preferred_theme = ""
    fast_test_45s = (
        bool(args.fast_test_45s)
        if args.fast_test_45s is not None
        else _parse_bool_flag(os.environ.get("FAST_TEST_45S"))
    )
    production_mode = "youtube_master" if platform == "youtube" else "tiktok_viral"
    if platform != "youtube" and duration < 28:
        duration = 30
    seamless_loop = platform != "youtube"
    tone_intensity = "sharp" if platform == "tiktok" else "balanced"
    file_number: Optional[int] = None
    cliffhanger_ref_file: Optional[int] = None
    cliffhanger_enabled = False
    source_episode_id = ""
    ep: Dict[str, Any] = {}

    resolved_pitch_id: Optional[str] = None
    raw_pillar_from_ep = ""
    raw_blueprint_from_ep = str(os.environ.get("ATHAR_BLUEPRINT") or "").strip()
    outro_question_from_pitch = ""
    pitch_context: Optional[Dict[str, Any]] = None

    if args.episode_file:
        ep = json.loads(Path(args.episode_file).read_text(encoding="utf-8"))
        prompt_text = str(ep.get("user_prompt") or prompt_text).strip()
        sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
        if sj.get("blueprint_id") or sj.get("blueprint"):
            raw_blueprint_from_ep = str(sj.get("blueprint_id") or sj.get("blueprint") or "").strip()
        platform = str(ep.get("platform") or platform).strip().lower()
        if raw_blueprint_from_ep == "athar_youtube_ar":
            platform = "youtube"
        elif raw_blueprint_from_ep == "athar_tiktok_ar" and platform not in ("youtube",):
            platform = "tiktok"
        if platform not in ("tiktok", "youtube"):
            platform = "tiktok"
        duration = int(ep.get("target_duration_sec") or duration)
        slug = str(ep.get("slug") or slug).strip()
        raw_pillar_from_ep = str(sj.get("pillar_tag") or ep.get("pillar_tag") or "").strip()
        outro_question_from_pitch = str(sj.get("outro_question") or "").strip()
        resolved_pitch_id = str(sj.get("pitch_id") or ep.get("pitch_id") or "").strip() or None
        if resolved_pitch_id or sj.get("story_source") or sj.get("hook_3s") or sj.get("angle"):
            pitch_context = {
                "pitch_id": resolved_pitch_id,
                "pillar_tag": raw_pillar_from_ep,
                "story_source": str(sj.get("story_source") or ""),
                "hook_3s": str(sj.get("hook_3s") or ""),
                "angle": str(sj.get("angle") or ""),
                "outro_question": outro_question_from_pitch,
            }
        theme_mode = str(sj.get("themeMode") or "").strip().lower()
        if theme_mode == "auto":
            preferred_theme = ""
        else:
            cand_theme = str(sj.get("theme") or ep.get("theme") or "").strip().lower()
            if cand_theme in VALID_THEMES:
                preferred_theme = cand_theme

        if args.fast_test_45s is None and (
            _parse_bool_flag(sj.get("fast_test_45s")) or _parse_bool_flag(ep.get("fast_test_45s"))
        ):
            fast_test_45s = True
        raw_pm = str(ep.get("production_mode") or sj.get("production_mode") or "").strip()
        if fast_test_45s:
            duration = 45
            production_mode = "youtube_master" if platform == "youtube" else "tiktok_viral"
        elif platform == "youtube":
            production_mode = "youtube_master" if (args.stage == "draft" or raw_blueprint_from_ep == "athar_youtube_ar" or raw_pm == "youtube_master") else (raw_pm or "youtube_master")
            if production_mode in ("youtube_master", "youtube_long"):
                duration = max(240, min(360, int(duration or 300)))
        else:
            production_mode = "tiktok_viral" if args.stage == "draft" else "standard_30s"
            duration = max(45, min(60, int(duration or 50))) if production_mode == "tiktok_viral" else max(28, min(35, int(duration or 30)))
        explicit_loop = ep.get("seamless_loop") if ep.get("seamless_loop") is not None else sj.get("seamless_loop")
        seamless_loop = (platform != "youtube") if explicit_loop is None else (bool(explicit_loop) and platform != "youtube")
        raw_tone = str(ep.get("tone_intensity") or sj.get("tone_intensity") or "").strip().lower()
        tone_intensity = raw_tone if raw_tone in ("sharp", "balanced") else ("sharp" if platform == "tiktok" else "balanced")

        fn_raw = ep.get("file_number") if ep.get("file_number") is not None else sj.get("file_number")
        try:
            file_number = int(fn_raw) if fn_raw is not None and int(fn_raw) > 0 else None
        except Exception:
            file_number = None

        cliff_raw = ep.get("cliffhanger_ref_file") if ep.get("cliffhanger_ref_file") is not None else sj.get("cliffhanger_ref_file")
        try:
            cliffhanger_ref_file = int(cliff_raw) if cliff_raw is not None and int(cliff_raw) > 0 else None
        except Exception:
            cliffhanger_ref_file = None
        cliffhanger_enabled = bool(sj.get("cliffhangerEnabled") or sj.get("cliffhanger_enabled") or cliffhanger_ref_file)
        source_episode_id = str(ep.get("source_episode_id") or sj.get("source_episode_id") or "").strip()

    studio_settings = fetch_studio_settings_from_supabase()
    voice_cfg = resolve_voice_config_from_settings(studio_settings)
    channel_handle = normalize_channel_handle(studio_settings.get("channel_handle"))
    playbook, memory = fetch_learning_context_from_supabase()

    effective_approval_mode = (args.approval_mode or os.environ.get("APPROVAL_MODE") or "").strip().lower()
    if effective_approval_mode not in ("manual", "auto"):
        acfg = studio_settings.get("analytics_config") if isinstance(studio_settings.get("analytics_config"), dict) else {}
        pflags = acfg.get("pipeline_flags") if isinstance(acfg.get("pipeline_flags"), dict) else {}
        flag_mode = str(pflags.get("APPROVAL_MODE") or "").strip().lower()
        if flag_mode in ("manual", "auto"):
            effective_approval_mode = flag_mode
        elif studio_settings.get("autopilot_auto_render") is True:
            effective_approval_mode = "auto"
        else:
            effective_approval_mode = "manual"

    is_auto_generated = bool(args.autopilot or args.editorial_brain or ep.get("auto_generated"))
    raw_pillar_env = str(args.pillar or raw_pillar_from_ep or os.environ.get("ATHAR_PILLAR_TAG") or "").strip()
    has_explicit_pillar = False
    if raw_pillar_env:
        try:
            requested_pillar = validate_pillar_tag(raw_pillar_env)
            has_explicit_pillar = True
        except ValueError:
            requested_pillar = PILLAR_TAGS[int(time.time()) % len(PILLAR_TAGS)]
    else:
        requested_pillar = PILLAR_TAGS[int(time.time()) % len(PILLAR_TAGS)]

    ep_id_for_telemetry = str(ep.get("id") or args.episode_id or "").strip()
    telemetry = PipelineTelemetryTracker(
        episode_id=ep_id_for_telemetry,
        script_json=(ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}),
    )

    if args.editorial_brain or args.autopilot or (ep and ep.get("auto_generated") and (not prompt_text or prompt_text.lower() in ("autopilot", "auto"))):
        blueprint_target = (
            "athar_youtube_ar"
            if (platform == "youtube" or raw_blueprint_from_ep == "athar_youtube_ar")
            else "athar_tiktok_ar"
        )
        telemetry.start_stage("fact_hunting")
        mem = AntiClicheMemory()
        seeds = hunt_rare_facts(requested_pillar)
        fresh_seeds, _blocked_seeds = mem.filter_fact_seeds(seeds)
        if not fresh_seeds:
            for alt_pillar in PILLAR_TAGS:
                if alt_pillar == requested_pillar:
                    continue
                alt_seeds = hunt_rare_facts(alt_pillar)
                alt_fresh, _ = mem.filter_fact_seeds(alt_seeds)
                if alt_fresh:
                    print(
                        f"[cloud-director] Pillar '{requested_pillar}' yielded no fresh seeds after AntiClicheMemory filter; rotated to '{alt_pillar}'.",
                        flush=True,
                    )
                    requested_pillar = alt_pillar
                    seeds = alt_seeds
                    break
        telemetry.start_stage("jury_selection")
        gate_res = run_pitch_court_and_gate(
            seeds,
            blueprint_id=blueprint_target,
            pillar_tag=requested_pillar,
            approval_mode=effective_approval_mode,
            memory=mem,
        )
        if gate_res.halted:
            print(
                f"[cloud-director] APPROVAL_MODE=manual: Pitch '{gate_res.pitch.title}' saved as 'pending_approval' (id={gate_res.pitch_id}). Halting downstream pipeline.",
                flush=True,
            )
            if args.out_meta:
                meta_path = Path(args.out_meta)
                meta_path.parent.mkdir(parents=True, exist_ok=True)
                meta_path.write_text(
                    json.dumps(
                        {
                            "status": gate_res.status,
                            "halted": True,
                            "should_render": False,
                            "approval_mode": gate_res.approval_mode,
                            "episode_id": str(ep.get("id") or "").strip(),
                            "slug": slug,
                            "pitch_id": gate_res.pitch_id,
                            "pillar_tag": requested_pillar,
                            "reason": gate_res.reason,
                            "pitch": gate_res.pitch.model_dump(),
                        },
                        ensure_ascii=False,
                        indent=2,
                    )
                    + "\n",
                    encoding="utf-8",
                )
            return
        resolved_pitch_id = gate_res.pitch_id or resolved_pitch_id
        telemetry.complete_stage("jury_selection", flush=False)
        pitch_context = gate_res.pitch.model_dump()
        if resolved_pitch_id:
            pitch_context["pitch_id"] = resolved_pitch_id
        outro_question_from_pitch = gate_res.pitch.outro_question
        prompt_text = (
            f"{gate_res.pitch.title}\n"
            f"المصدر الموثق: {gate_res.pitch.story_source}\n"
            f"الخطاف: {gate_res.pitch.hook_3s}\n"
            f"الزاوية: {gate_res.pitch.angle}"
        )

    if not prompt_text:
        raise ValueError("Episode prompt is empty.")
    if platform == "youtube" and is_generic_self_help_topic(prompt_text):
        reframed_topic, reframed_pillar, was_reframed = reframe_youtube_topic_to_documentary(
            prompt_text,
            pillar_tag=requested_pillar,
        )
        if was_reframed:
            print(
                f"[cloud-director] 3-pillar documentary filter reframed generic self-help topic "
                f"'{prompt_text[:80]}' -> '{reframed_topic[:100]}' (pillar={reframed_pillar})",
                flush=True,
            )
            prompt_text = reframed_topic
            requested_pillar = reframed_pillar
            has_explicit_pillar = True
    if not slug:
        slug = f"athar-{int(time.time())}"

    if file_number is None:
        offline_base = max((int(m["file_number"]) for m in memory if m.get("file_number")), default=len(memory))
        file_number = allocate_next_episode_number(offline_baseline=offline_base)
    if cliffhanger_enabled and cliffhanger_ref_file is None and memory:
        for mem_item in memory:
            mfn = mem_item.get("file_number")
            if not mfn or mfn == file_number:
                continue
            mb = str(mem_item.get("book_title_ar") or "").strip()
            if mb and mb in prompt_text:
                cliffhanger_ref_file = int(mfn)
                break
        if cliffhanger_ref_file is None:
            for mem_item in memory:
                mfn = mem_item.get("file_number")
                if mfn and mfn != file_number and (ep.get("id") != mem_item.get("id")):
                    cliffhanger_ref_file = int(mfn)
                    break

    if fast_test_45s:
        duration = 45
    elif platform == "youtube" and production_mode in ("youtube_master", "youtube_long"):
        duration = max(240, min(360, int(duration or 300)))
    telemetry.start_stage("script_drafting")
    director_prompt = build_prompt(
        prompt_text,
        platform,
        duration,
        slug,
        preferred_theme=preferred_theme,
        playbook_context=playbook,
        content_memory=memory,
        production_mode=production_mode,
        seamless_loop=seamless_loop,
        tone_intensity=tone_intensity,
        file_number=file_number,
        cliffhanger_ref_file=cliffhanger_ref_file,
        channel_handle=channel_handle,
        pillar_tag=requested_pillar if (has_explicit_pillar or pitch_context or is_auto_generated) else "",
        pitch_context=pitch_context,
    )
    if fast_test_45s:
        director_prompt += (
            "\n\nFAST TEST MODE (`fast_test_45s=true` — OVERRIDES LONG DURATION & WORD BUDGET): "
            "Produce a tight, high-impact **45-second** Dark Paper-Collage documentary test script "
            "with **12 to 15 vivid sentence-level beats (2.5s–4.0s each)** and **105–135 Arabic words total**. "
            "Default primarily to expressive warm editorial **Cloudflare Flux `cutout_prop` / `editorial_scene`** visuals (70%–85% of beats, ZERO dark silhouettes or shadow heads) "
            "plus short-cut Pixabay `broll_video` accents (`<= 4s`, zero corridors/foreign signs). "
            "Include at least 2 dramatic `stamp_text` hits (e.g. `فخ`, `وهم`, `حقيقة`), 1 numeric stat/counter reveal, "
            "alternating `shot_size` (`wide`|`medium`|`close`), default `cut` transitions, and optional `trigger_word` `events`. "
            "Output concise Arabic `station_label` pills transitioning across 3 short stations."
        )
    print(
        f"[cloud-director] Generating {platform} script (mode={production_mode}, fast_test_45s={fast_test_45s}, loop={seamless_loop}, tone={tone_intensity}, file=#{file_number or '?'}, handle={channel_handle}, {duration}s, theme={preferred_theme or 'auto'}, memory={len(memory)}) for '{slug}'...",
        flush=True,
    )
    raw = call_gemini_flash(
        director_prompt,
        api_key,
        max_output_tokens=(YOUTUBE_LONG_MAX_OUTPUT_TOKENS if platform == "youtube" else DEFAULT_JSON_MAX_OUTPUT_TOKENS),
    )
    if fast_test_45s:
        print(f"[cloud-director] fast_test_45s active: skipping 650-900w expansion retry; scenes={len(raw.get('scenes') or [])}", flush=True)
    elif platform == "youtube" and production_mode in ("youtube_master", "youtube_long"):
        def _count_yt_stats(payload: Dict[str, Any]) -> Tuple[int, int, int]:
            sc_list = payload.get("scenes") if isinstance(payload.get("scenes"), list) else []
            wc_sum = sum(
                len([t for t in str(s.get("display_text") or s.get("narration") or s.get("displayText") or "").split() if _is_word_token(t)])
                for s in sc_list
                if isinstance(s, dict)
            )
            chapters = {
                int(s.get("chapter_number") or s.get("chapterNumber"))
                for s in sc_list
                if isinstance(s, dict) and str(s.get("chapter_number") or s.get("chapterNumber") or "").isdigit()
            }
            return len(sc_list), wc_sum, len(chapters)

        best_raw = raw
        best_sc, best_wc, best_ch = _count_yt_stats(raw)
        for retry_i in range(2):
            if 650 <= best_wc <= 900 and best_ch >= 5:
                break
            deficit_note = (
                f"Only {best_wc} words ({best_sc} scenes, {best_ch} chapters) — WAY TOO SHORT! EXPAND richly with deep historical evidence, mechanisms, psychological proof, and vivid scenes to hit 650-900 Arabic words across 5 structured chapters + 3 distinct `viral_spinoffs`."
                if best_wc < 650
                else (
                    f"{best_wc} words exceeds 900-word cap; tighten cleanly to 650-900 Arabic words across 5 chapters."
                    if best_wc > 900
                    else f"Missing chapters (got {best_ch}/5); structure cleanly into chapters 1..5."
                )
            )
            yt_retry_prompt = (
                director_prompt
                + f"\n\nCRITICAL `youtube_master` LENGTH ENFORCEMENT (RETRY {retry_i + 1}/2): {deficit_note} "
                "Keep clean Western digits (e.g. 1634, 1637, 96%, $1.3B) ONLY inside `display_text`/`narration`, "
                "and vowelled spelled-out Arabic numbers ONLY inside `tts_text`/`narration_tashkeel`."
            )
            try:
                cand_raw = call_gemini_flash(yt_retry_prompt, api_key, max_output_tokens=YOUTUBE_LONG_MAX_OUTPUT_TOKENS)
                c_sc, c_wc, c_ch = _count_yt_stats(cand_raw)
                cand_dist = 0 if 650 <= c_wc <= 900 else min(abs(c_wc - 650), abs(c_wc - 900))
                best_dist = 0 if 650 <= best_wc <= 900 else min(abs(best_wc - 650), abs(best_wc - 900))
                if (cand_dist < best_dist) or (cand_dist == best_dist and c_ch > best_ch):
                    best_raw, best_sc, best_wc, best_ch = cand_raw, c_sc, c_wc, c_ch
            except Exception as yt_err:
                print(f"[cloud-director] youtube_master length retry {retry_i + 1} skipped: {yt_err}", flush=True)
                break
        raw = best_raw
        print(f"[cloud-director] youtube_master length check: scenes={best_sc}, words={best_wc}, chapters={best_ch}", flush=True)
    elif platform != "youtube":
        def _count_short_words(payload: Dict[str, Any]) -> Tuple[int, int]:
            sc_list = payload.get("scenes") if isinstance(payload.get("scenes"), list) else []
            wc_sum = sum(
                len([t for t in str(s.get("narration") or s.get("displayText") or s.get("spokenText") or "").split() if _is_word_token(t)])
                for s in sc_list
                if isinstance(s, dict)
            )
            return len(sc_list), wc_sum

        sc_cnt, wc_cnt = _count_short_words(raw)
        if sc_cnt < 7 or sc_cnt > 9 or wc_cnt < 55 or wc_cnt > 105:
            expand_prompt = (
                director_prompt
                + f"\n\nCRITICAL LENGTH ENFORCEMENT: Your draft contained {sc_cnt} scenes and {wc_cnt} Arabic words, which falls outside the mandatory athar_tiktok_ar budget. Rewrite the full JSON to strictly 7-9 scenes and 70-90 recommended (55-105 accepted) total Arabic words across scenes, NO author names in spoken narration (put author only in metadata.author), and end the closing scene with a provocative debate question ending with `؟`."
            )
            try:
                expanded_raw = call_gemini_flash(expand_prompt, api_key)
                ex_cnt, ex_wc = _count_short_words(expanded_raw)
                if (7 <= ex_cnt <= 9 and 55 <= ex_wc <= 105) or (
                    (sc_cnt < 7 or sc_cnt > 9) and 7 <= ex_cnt <= 9 and ex_wc > 0
                ):
                    raw = expanded_raw
            except Exception:
                pass
    resolved_pillar_for_meta = (
        requested_pillar if (has_explicit_pillar or pitch_context or is_auto_generated) else ""
    )
    meta = postprocess_director_output(
        raw,
        slug,
        platform,
        duration,
        prompt_text,
        preferred_theme=preferred_theme,
        production_mode=production_mode,
        seamless_loop=seamless_loop,
        tone_intensity=tone_intensity,
        file_number=file_number,
        cliffhanger_ref_file=cliffhanger_ref_file,
        source_episode_id=source_episode_id,
        channel_handle=channel_handle,
        auto_generated=is_auto_generated,
        pillar_tag=resolved_pillar_for_meta,
        outro_question=outro_question_from_pitch,
    )
    telemetry.bind_script_json(meta["script_json"])
    telemetry.start_stage("critic_audit")
    run_analyst_jury(meta, api_key, playbook_context=playbook)
    auto_tashkeel_scenes(meta["script_json"]["scenes"], api_key)
    resolved_bp_for_repair = str(
        meta["script_json"].get("blueprint_id")
        or raw_blueprint_from_ep
        or ("athar_youtube_ar" if platform == "youtube" else "athar_tiktok_ar")
    ).strip()
    apply_athar_metadata_and_repairs(
        meta["script_json"],
        author_name=str((meta["script_json"].get("metadata") or {}).get("author") or ""),
        outro_question=outro_question_from_pitch,
        platform=platform,
        blueprint_id=resolved_bp_for_repair,
    )

    # Run Tiers 1 & 2 Critic Council pre-export on generated script & storyboard
    council = CriticCouncil(use_script_llm=bool(api_key.strip()))
    council_report, repaired_sj = council.run(
        meta["script_json"],
        verify_disk_assets=False,
        enable_visual_critic=False,
        episode_id=str(ep.get("id") or slug),
        episode_number=file_number,
        pitch_id=resolved_pitch_id,
        persist_to_supabase=False,
    )
    repaired_sj["critic_council_report"] = council_report.to_dict()
    meta["script_json"] = repaired_sj
    meta["critic_council_report"] = council_report.to_dict()
    if platform != "youtube":
        sc_list = meta["script_json"].get("scenes") if isinstance(meta["script_json"].get("scenes"), list) else []
        if sc_list and isinstance(sc_list[-1], dict):
            last_sc = sc_list[-1]
            last_disp = str(last_sc.get("displayText") or last_sc.get("narration") or "").strip()
            last_sp = str(last_sc.get("spokenText") or last_sc.get("narration_tashkeel") or last_disp).strip()
            if last_disp and not last_disp.endswith("؟"):
                if last_disp.endswith("?"):
                    fixed_disp = last_disp[:-1] + "؟"
                    fixed_sp = (last_sp[:-1] + "؟") if last_sp.endswith("?") else (last_sp.rstrip(".!") + "؟")
                elif outro_question_from_pitch.strip():
                    q_fix = outro_question_from_pitch.strip().rstrip("?.!") + "؟"
                    fixed_disp = q_fix if len(last_disp.split()) > 10 else f"{last_disp.rstrip('.!')} {q_fix}".strip()
                    fixed_sp = q_fix if len(last_disp.split()) > 10 else f"{last_sp.rstrip('.!')} {q_fix}".strip()
                else:
                    fixed_disp = last_disp.rstrip(".!?") + "؟"
                    fixed_sp = last_sp.rstrip(".!?") + "؟"
                last_sc["displayText"] = fixed_disp
                last_sc["narration"] = fixed_disp
                last_sc["spokenText"] = fixed_sp
                last_sc["narration_tashkeel"] = fixed_sp
        validate_and_repair_athar_tiktok_script(
            meta["script_json"],
            api_key=api_key,
            author_name=str((meta["script_json"].get("metadata") or {}).get("author") or ""),
            outro_question=outro_question_from_pitch,
        )
        _sync_final_captions_and_punctuation(meta["script_json"])
    elif not council_report.passed:
        # YouTube fallback repair retry: apply deterministic metadata/card repairs and rerun
        # CriticCouncil deterministically (avoid re-hitting exhausted LLM on 429/quota/timeout).
        fallback_reason = str(council_report.script_critic.get("llm_fallback_reason") or "").lower()
        llm_exhausted = any(tok in fallback_reason for tok in ("429", "quota", "timeout", "timed out", "cooldown", "no live gemini"))
        apply_athar_metadata_and_repairs(
            meta["script_json"],
            author_name=str((meta["script_json"].get("metadata") or {}).get("author") or ""),
            outro_question=outro_question_from_pitch,
            platform=platform,
            blueprint_id=resolved_bp_for_repair,
        )
        _sync_final_captions_and_punctuation(meta["script_json"])
        retry_council = CriticCouncil(use_script_llm=(bool(api_key.strip()) and not llm_exhausted))
        council_report, repaired_sj = retry_council.run(
            meta["script_json"],
            verify_disk_assets=False,
            enable_visual_critic=False,
            episode_id=str(ep.get("id") or slug),
            episode_number=file_number,
            pitch_id=resolved_pitch_id,
            persist_to_supabase=False,
        )
        repaired_sj["critic_council_report"] = council_report.to_dict()
        meta["script_json"] = repaired_sj
        meta["critic_council_report"] = council_report.to_dict()
    if not council_report.passed:
        fallback_reason = str(council_report.script_critic.get("llm_fallback_reason") or "").lower()
        llm_degraded = (
            not bool(council_report.script_critic.get("llm_used"))
            and any(tok in fallback_reason for tok in ("429", "quota", "timeout", "timed out", "cooldown", "no live gemini"))
        )
        tier2_passed = bool(council_report.code_guard.get("passed"))
        all_script_issues = [
            i for i in (council_report.script_critic.get("issues") or [])
            if isinstance(i, dict)
        ]

        def _is_non_blocking_polarity_issue(issue: Dict[str, Any]) -> bool:
            rule_id = str(issue.get("rule_id") or "")
            field_name = str(issue.get("field") or "")
            severity = str(issue.get("severity") or "").lower()
            message = str(issue.get("message") or "").lower()
            if severity in ("warning", "low", "info"):
                return True
            is_polarity_heuristic = (
                (rule_id == "card_to_voice_alignment" or field_name == "card_vs_narration")
                and ("contradict narration numeric" not in message)
                and ("contradict narration year" not in message)
            )
            return is_polarity_heuristic and (issue.get("suggestion") is None or "polarity" in message)

        fatal_script_issues = [
            i for i in all_script_issues
            if str(i.get("severity") or "").lower() in ("high", "medium")
            and not _is_non_blocking_polarity_issue(i)
        ]
        code_violations = council_report.code_guard.get("violations_found") or []
        # Resilient pre-export fallback:
        # 1) Never abort on stylistic/heuristic Arabic `card_vs_narration` polarity warnings.
        # 2) If Tier-1 LLM critic hit 429/quota exhaustion and Tier-2 deterministic guard passed,
        #    keep the completed draft instead of aborting.
        if tier2_passed and not fatal_script_issues:
            print(
                f"[cloud-director] Warning: Proceeding for '{slug}' with non-blocking Tier-1 warning(s) "
                f"(script_issues={len(all_script_issues)}, code_violations=0).",
                flush=True,
            )
            repaired_sj.setdefault("critic_council_summary", {})["non_blocking_polarity_proceeded"] = True
        elif llm_degraded and tier2_passed:
            print(
                f"[cloud-director] Warning: Tier-1 LLM critic degraded ({fallback_reason[:160]}); "
                f"proceeding on Tier-2 deterministic guard for '{slug}' "
                f"(non-blocking remaining script issues={len(fatal_script_issues)}).",
                flush=True,
            )
            repaired_sj.setdefault("critic_council_summary", {})["llm_degraded_proceeded"] = True
        else:
            telemetry.fail_stage("critic_audit", error_message="CriticCouncil rejected script")
            raise RuntimeError(
                f"Pre-export CriticCouncil (Tiers 1-2) rejected script '{slug}': "
                f"script_issues={council_report.script_critic.get('issues')}, "
                f"code_violations={code_violations}"
            )

    telemetry.bind_script_json(meta["script_json"])
    telemetry.complete_stage("critic_audit", flush=False)
    telemetry.start_stage("script_synced")

    ep_id_val = str(ep.get("id") or "").strip()
    resolved_bp_id = str(
        meta["script_json"].get("blueprint_id")
        or raw_blueprint_from_ep
        or ("athar_youtube_ar" if platform == "youtube" else "athar_tiktok_ar")
    ).strip()
    meta["script_json"]["blueprint_id"] = resolved_bp_id
    if fast_test_45s:
        meta["script_json"]["fast_test_45s"] = True
        meta["script_json"]["targetDurationSec"] = 45
        meta["target_duration_sec"] = 45
        meta["fast_test_45s"] = True
    if file_number:
        meta["script_json"]["file_number"] = file_number
        meta["script_json"]["episode_number"] = file_number
    resolved_desc_main = str(
        meta.get("description")
        or meta.get("caption")
        or (meta["script_json"].get("publish_kit") or {}).get("caption")
        or (meta["script_json"].get("postKit") or {}).get("caption")
        or ""
    ).strip()
    if resolved_desc_main:
        meta["description"] = resolved_desc_main
        meta["caption"] = resolved_desc_main
        meta["script_json"]["description"] = resolved_desc_main
    meta["halted"] = False
    meta["should_render"] = True
    meta["approval_mode"] = effective_approval_mode
    meta["blueprint_id"] = resolved_bp_id
    meta["episode_number"] = file_number
    meta["storyboard"] = meta["script_json"].get("scenes") or []
    meta["slug"] = slug
    meta["episode_id"] = ep_id_val
    meta["pitch_id"] = resolved_pitch_id
    meta["pillar_tag"] = resolved_pillar_for_meta or str(meta["script_json"].get("pillar_tag") or "").strip()
    if resolved_pitch_id:
        meta["script_json"]["pitch_id"] = resolved_pitch_id

    meta["script_json"]["voice"] = voice_cfg["gemini_tts_voice"]
    meta["script_json"]["voice_config"] = voice_cfg
    meta["user_prompt"] = prompt_text
    meta["platform"] = platform
    meta["target_duration_sec"] = int(duration)
    if args.stage:
        meta["workflow_stage"] = "awaiting_approval" if args.stage == "draft" else "rendering"
        meta["script_json"]["workflow_stage"] = meta["workflow_stage"]
    if not args.skip_asset_sourcing and (args.stage == "draft" or not meta["script_json"].get("episode_asset_audit")):
        try:
            audit = source_and_wire_episode_assets(meta["script_json"])
            meta["asset_audit"] = audit
            print(
                f"[cloud-director] asset_guard wired (stage={args.stage or 'default'}): "
                f"unique={audit['unique_count']} tier1={audit['tier1_broll_count']} "
                f"tier2={audit['tier2_archival_count']} tier3={audit['tier3_generated_count']} "
                f"fallback_hits={audit.get('tier2_fallback_hits', 0)} rejected={audit['rejected_count']} "
                f"pexels_key={audit.get('pexels_key_configured')} pixabay_key={audit.get('pixabay_key_configured')}",
                flush=True,
            )
        except Exception as exc:
            print(f"[cloud-director] asset_guard note (non-fatal): {exc}", flush=True)
    else:
        ensure_test_and_compare_concepts(meta["script_json"])
    if meta["script_json"].get("test_and_compare_concepts"):
        meta["test_and_compare_concepts"] = meta["script_json"]["test_and_compare_concepts"]
    if meta["script_json"].get("scene_preview_thumbnails"):
        meta["scene_preview_thumbnails"] = meta["script_json"]["scene_preview_thumbnails"]
    telemetry.complete_stage("script_synced", flush=False)
    telemetry.bind_script_json(meta["script_json"])
    if meta["script_json"].get("pipeline_telemetry") is not None:
        meta["pipeline_telemetry"] = meta["script_json"]["pipeline_telemetry"]
    if meta["script_json"].get("pipeline_stage") is not None:
        meta["pipeline_stage"] = meta["script_json"]["pipeline_stage"]
    if meta["script_json"].get("github_run_id") is not None:
        meta["github_run_id"] = meta["script_json"]["github_run_id"]
    if args.episode_file:
        write_episode_workspace(meta["script_json"], episode_id=ep_id_val or slug)

    out_script_path = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
    out_script_path.parent.mkdir(parents=True, exist_ok=True)
    out_script_path.write_text(
        json.dumps(meta["script_json"], ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    write_post_kit(Path("out"), slug, meta)

    if args.out_meta:
        meta_path = Path(args.out_meta)
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Resilient dual-track parity audit (normalizes digits, currencies, diacritics & phonetic names; NEVER fatals)
    total_scenes = len(meta["script_json"]["scenes"])
    parity_warnings: List[str] = []
    for sc in meta["script_json"]["scenes"]:
        if not isinstance(sc, dict):
            continue
        disp_val = str(sc.get("displayText") or sc.get("narration") or "").strip()
        spok_val = str(sc.get("spokenText") or sc.get("narration_tashkeel") or "").strip()
        if disp_val and not spok_val:
            sc["spokenText"] = disp_val
            sc["narration_tashkeel"] = disp_val
            spok_val = disp_val
        elif spok_val and not disp_val:
            cleaned_disp = sanitize_arabic_text(spok_val, strip_tashkeel=True)
            sc["displayText"] = cleaned_disp
            sc["narration"] = cleaned_disp
            disp_val = cleaned_disp
        ok_parity, _d_cnt, _s_cnt, note = check_dual_track_word_parity(disp_val, spok_val)
        if not ok_parity:
            sid = str(sc.get("id") or "Scene")
            parity_warnings.append(f"{sid}: {note}")
    if parity_warnings:
        meta["script_json"]["word_parity_warnings"] = parity_warnings
        print(
            f"[cloud-director] Warning: Non-fatal dual-track word parity variance on scenes: {parity_warnings}",
            flush=True,
        )

    avg_tashkeel = sum(
        compute_tashkeel_ratio(sc.get("narration_tashkeel") or sc.get("spokenText") or "")
        for sc in meta["script_json"]["scenes"]
    ) / max(1, total_scenes)
    parity_status = "with warnings" if parity_warnings else "verified"
    print(
        f"[cloud-director] Generated '{meta['title']}' ({total_scenes} scenes, word parity {parity_status}, tashkeel_ratio={avg_tashkeel:.2f}) -> {out_script_path}",
        flush=True,
    )


def run_viral_brain_pipeline(
    topic_query: str,
    *,
    pillar_tag: str = "money_psychology",
    mode: str = "youtube_master",
    memory: Optional[AntiClicheMemory] = None,
    dossier: Optional[SourceDossier] = None,
    max_passes: int = 2,
    hunter: Any = None,
    writer: Any = None,
    executioner: Any = None,
    auto_fill_motion_beats: bool = False,
    auto_prepare_tts_track: bool = False,
    auto_source_assets: bool = False,
    strict: bool = False,
    http_get_json: Any = None,
    http_get_bytes: Any = None,
    vision_caller: Any = None,
    style_image_generator: Any = None,
) -> Dict[str, Any]:
    """
    End-to-end zero-manual Athar Viral Brain entrypoint:
    1) Fetches live primary-source `SourceDossier` (Wikipedia deep extracts + arXiv + PsycArXiv + Wikimedia)
    2) Applies persistent `AntiClicheMemory` (published topics + killed hooks/angles)
    3) Runs 3-agent adversarial loop (`HUNTER -> WRITER -> EXECUTIONER`, `max_passes <= 2`)
    4) Optionally invokes Prompt 3 `engine/media/asset_guard.py` (3-tier B-roll + archival + Vision gate)
       and populates all 3 `Test & Compare` cover payloads.
    """
    resolved_dossier = dossier or build_source_dossier(
        pillar_tag,
        topic_query=topic_query,
        require_anchor=True,
    )
    resolved_memory = memory or AntiClicheMemory()
    loop_res = run_adversarial_viral_loop(
        resolved_dossier,
        mode="youtube_master" if mode == "youtube_master" else "tiktok_viral",
        max_passes=max_passes,
        memory=resolved_memory,
        hunter=hunter,
        writer=writer,
        executioner=executioner,
        auto_fill_motion_beats=auto_fill_motion_beats,
        auto_prepare_tts_track=auto_prepare_tts_track,
        strict=strict,
    )
    result = loop_res.to_dict()
    if auto_source_assets and isinstance(result.get("script"), dict):
        result["asset_audit"] = source_and_wire_episode_assets(
            result["script"],
            http_get_json=http_get_json,
            http_get_bytes=http_get_bytes,
            vision_caller=vision_caller,
            style_image_generator=style_image_generator,
        )
    return result


def _scene_ends_with_ar_question(scene: Optional[Dict[str, Any]]) -> bool:
    if not isinstance(scene, dict):
        return False
    narr = str(scene.get("narration") or scene.get("displayText") or "").strip()
    return narr.endswith("؟")


def _normalize_trailing_ar_question_mark(text: str) -> str:
    s = str(text or "").strip()
    if not s:
        return ""
    if s.endswith("?"):
        return s[:-1].rstrip() + "؟"
    return s


def _ensure_final_scene_closing_question(
    script_json: Dict[str, Any],
    *,
    original_final_scene: Optional[Dict[str, Any]] = None,
    fallback_outro_question: str = "",
) -> bool:
    """Guarantee trailing `?` -> `؟` and preserve/restore a closing debate question on the final scene."""
    changed = False
    scenes = script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else []
    cur_outro_q = _normalize_trailing_ar_question_mark(str(script_json.get("outro_question") or ""))
    if cur_outro_q and cur_outro_q != str(script_json.get("outro_question") or "").strip():
        script_json["outro_question"] = cur_outro_q
        changed = True

    pk = script_json.get("publish_kit")
    if isinstance(pk, dict) and isinstance(pk.get("outro_question"), str):
        pk_q = _normalize_trailing_ar_question_mark(pk["outro_question"])
        if pk_q and pk_q != pk["outro_question"].strip():
            pk["outro_question"] = pk_q
            changed = True

    if scenes and isinstance(scenes[-1], dict):
        last_sc = scenes[-1]
        for fk in ("displayText", "narration", "spokenText", "narration_tashkeel"):
            raw_v = str(last_sc.get(fk) or "").strip()
            norm_v = _normalize_trailing_ar_question_mark(raw_v)
            if norm_v and norm_v != raw_v:
                last_sc[fk] = norm_v
                changed = True

        last_disp = str(last_sc.get("narration") or last_sc.get("displayText") or "").strip()
        if not last_disp.endswith("؟"):
            orig_disp = (
                _normalize_trailing_ar_question_mark(
                    str(original_final_scene.get("narration") or original_final_scene.get("displayText") or "")
                )
                if isinstance(original_final_scene, dict)
                else ""
            )
            orig_sp = (
                _normalize_trailing_ar_question_mark(
                    str(original_final_scene.get("narration_tashkeel") or original_final_scene.get("spokenText") or orig_disp)
                )
                if isinstance(original_final_scene, dict)
                else ""
            )
            if orig_disp.endswith("؟"):
                last_sc["narration"] = orig_disp
                last_sc["displayText"] = orig_disp
                last_sc["narration_tashkeel"] = orig_sp or orig_disp
                last_sc["spokenText"] = orig_sp or orig_disp
                changed = True
            else:
                q_cand = _normalize_trailing_ar_question_mark(fallback_outro_question or cur_outro_q)
                if not q_cand:
                    q_cand = "هل ترى ذلك في حياتك؟"
                elif not q_cand.endswith("؟"):
                    q_cand = q_cand.rstrip(".!،:؛") + "؟"
                base_disp = last_disp.rstrip(".!،:؛")
                base_sp = str(last_sc.get("narration_tashkeel") or last_sc.get("spokenText") or last_disp).strip().rstrip(".!،:؛")
                if not base_disp or len(base_disp.split()) > 10:
                    fixed_disp = q_cand
                    fixed_sp = q_cand
                else:
                    fixed_disp = f"{base_disp} {q_cand}".strip()
                    fixed_sp = f"{base_sp} {q_cand}".strip()
                last_sc["narration"] = fixed_disp
                last_sc["displayText"] = fixed_disp
                last_sc["narration_tashkeel"] = fixed_sp
                last_sc["spokenText"] = fixed_sp
                changed = True

        final_disp = str(last_sc.get("narration") or last_sc.get("displayText") or "").strip()
        if final_disp.endswith("؟") and (not cur_outro_q or not cur_outro_q.endswith("؟")):
            script_json["outro_question"] = final_disp
            changed = True
    elif cur_outro_q and not cur_outro_q.endswith("؟"):
        script_json["outro_question"] = cur_outro_q.rstrip(".!،:؛") + "؟"
        changed = True
    return changed


def _merge_repaired_tiktok_script(
    script_json: Dict[str, Any],
    repaired_payload: Dict[str, Any],
    *,
    locked_scene_ids: Optional[Set[str]] = None,
    original_scenes: Optional[List[Dict[str, Any]]] = None,
    preserve_final_scene: bool = False,
) -> None:
    """Safely merge Gemini-repaired fields into `script_json` while keeping locked/unflagged scenes intact."""
    orig_list = (
        original_scenes
        if original_scenes is not None
        else (script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else [])
    )
    orig_outro_q = str(script_json.get("outro_question") or "").strip()
    locked_ids = set(locked_scene_ids or ())

    new_scenes = repaired_payload.get("scenes")
    if isinstance(new_scenes, list) and new_scenes:
        if locked_ids and orig_list:
            repaired_by_id: Dict[str, Dict[str, Any]] = {}
            for new_sc in new_scenes:
                if isinstance(new_sc, dict):
                    nid = str(new_sc.get("id") or "").strip()
                    if nid:
                        repaired_by_id[nid] = new_sc
            merged_scenes: List[Dict[str, Any]] = []
            for idx, orig_sc in enumerate(orig_list):
                if not isinstance(orig_sc, dict):
                    continue
                sid = str(orig_sc.get("id") or f"Scene{idx + 1:02d}").strip()
                is_last = idx == len(orig_list) - 1
                if sid in locked_ids or (preserve_final_scene and is_last):
                    merged_scenes.append(copy.deepcopy(orig_sc))
                    continue
                cand_new = repaired_by_id.get(sid)
                if cand_new is None and idx < len(new_scenes) and isinstance(new_scenes[idx], dict):
                    cand_id = str(new_scenes[idx].get("id") or "").strip()
                    if not cand_id or cand_id == sid:
                        cand_new = new_scenes[idx]
                if cand_new is None:
                    merged_scenes.append(copy.deepcopy(orig_sc))
                    continue
                base_sc = copy.deepcopy(orig_sc)
                base_sc.update(cand_new)
                d_txt = str(base_sc.get("displayText") or base_sc.get("narration") or "").strip()
                s_txt = str(base_sc.get("spokenText") or base_sc.get("narration_tashkeel") or d_txt).strip()
                d_clean, s_clean = enforce_word_parity(d_txt, s_txt)
                base_sc["narration"] = d_clean
                base_sc["displayText"] = d_clean
                base_sc["narration_tashkeel"] = s_clean
                base_sc["spokenText"] = s_clean
                merged_scenes.append(base_sc)
            if merged_scenes:
                script_json["scenes"] = merged_scenes
        else:
            merged_scenes = []
            for idx, new_sc in enumerate(new_scenes):
                if not isinstance(new_sc, dict):
                    continue
                orig_sc = orig_list[idx] if idx < len(orig_list) and isinstance(orig_list[idx], dict) else None
                is_last = orig_sc is not None and idx == len(orig_list) - 1
                if preserve_final_scene and is_last and _scene_ends_with_ar_question(orig_sc):
                    merged_scenes.append(copy.deepcopy(orig_sc))
                    continue
                base_sc = copy.deepcopy(orig_sc) if orig_sc is not None else {}
                base_sc.update(new_sc)
                d_txt = str(base_sc.get("displayText") or base_sc.get("narration") or "").strip()
                s_txt = str(base_sc.get("spokenText") or base_sc.get("narration_tashkeel") or d_txt).strip()
                d_clean, s_clean = enforce_word_parity(d_txt, s_txt)
                base_sc["narration"] = d_clean
                base_sc["displayText"] = d_clean
                base_sc["narration_tashkeel"] = s_clean
                base_sc["spokenText"] = s_clean
                merged_scenes.append(base_sc)
            if merged_scenes:
                script_json["scenes"] = merged_scenes

    repaired_q = _normalize_trailing_ar_question_mark(str(repaired_payload.get("outro_question") or ""))
    if repaired_q:
        if not repaired_q.endswith("؟"):
            repaired_q = repaired_q.rstrip(".!") + "؟"
        if not (preserve_final_scene and orig_outro_q.endswith("؟")):
            script_json["outro_question"] = repaired_q


def validate_and_repair_athar_tiktok_script(
    script_json: Dict[str, Any],
    *,
    api_key: str = "",
    author_name: str = "",
    outro_question: str = "",
) -> Any:
    """
    Validate an `athar_tiktok_ar` script; if any validation errors remain, run a
    deterministic auto-repair pass (`apply_athar_tiktok_metadata_and_repairs`), followed
    by at most 1 targeted Gemini repair retry if errors still persist, before final
    strict validation.
    """
    report = validate_athar_tiktok_script(script_json, strict=False)
    if not report.passed:
        print(
            f"[cloud-director] Initial athar_tiktok_ar validation flagged {len(report.errors)} issue(s); running deterministic auto-repair...",
            flush=True,
        )
        apply_athar_tiktok_metadata_and_repairs(
            script_json,
            author_name=author_name,
            outro_question=outro_question,
        )
        _ensure_final_scene_closing_question(
            script_json,
            fallback_outro_question=outro_question,
        )
        report = validate_athar_tiktok_script(script_json, strict=False)

    orig_scenes_snapshot = copy.deepcopy(script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else [])
    orig_final_scene = (
        copy.deepcopy(orig_scenes_snapshot[-1])
        if orig_scenes_snapshot and _scene_ends_with_ar_question(orig_scenes_snapshot[-1])
        else None
    )

    if not report.passed and api_key.strip():
        print(
            f"[cloud-director] Running 1 targeted Gemini repair retry for remaining validation issue(s): {report.errors}",
            flush=True,
        )
        flagged_scene_ids: Set[str] = {
            sid for err in report.errors for sid in re.findall(r"\bScene\d+\b", err)
        }
        has_global_error = any(not re.search(r"\bScene\d+\b", err) for err in report.errors)
        final_scene_id = (
            str(orig_scenes_snapshot[-1].get("id") or f"Scene{len(orig_scenes_snapshot):02d}").strip()
            if orig_scenes_snapshot and isinstance(orig_scenes_snapshot[-1], dict)
            else ""
        )
        final_scene_flagged = (
            (final_scene_id in flagged_scene_ids)
            or any(
                ("final scene" in err.lower()) or ("outro_question" in err.lower())
                for err in report.errors
            )
        )
        preserve_final = bool(orig_final_scene is not None and not final_scene_flagged)
        locked_scene_ids: Set[str] = set()
        if flagged_scene_ids and not has_global_error:
            for idx, sc in enumerate(orig_scenes_snapshot):
                if isinstance(sc, dict):
                    sid = str(sc.get("id") or f"Scene{idx + 1:02d}").strip()
                    if sid not in flagged_scene_ids:
                        locked_scene_ids.add(sid)
        elif preserve_final and final_scene_id:
            locked_scene_ids.add(final_scene_id)

        compact_payload = {
            "outro_question": script_json.get("outro_question") or outro_question,
            "metadata": script_json.get("metadata") or {},
            "scenes": script_json.get("scenes") or [],
        }
        repair_prompt = (
            "You are repairing an `athar_tiktok_ar` Arabic script JSON that failed validation.\n"
            f"Validation errors to fix:\n- " + "\n- ".join(report.errors) + "\n\n"
            "STRICT RULES:\n"
            "1. Keep 7-9 scenes and 70-90 recommended (55-105 accepted) total Arabic words across scenes.\n"
            "2. NEVER mention the author/source name in spoken narration (`narration`, `displayText`, `spokenText`, `narration_tashkeel`); keep it only in `metadata.author`.\n"
            "3. Ensure on-screen cards (`statData`, `hookHeadline`, `secondaryText`, `steps`, `comparisonData`) stay concise (3-6 words) and 100% consistent with narration numbers and polarity (do NOT alter factual narration unless needed for word count/question).\n"
            "4. Final scene narration and `outro_question` MUST end with `؟`.\n"
            "5. Output ONLY valid JSON object `{\"outro_question\": \"...\", \"scenes\": [...]}`.\n\n"
            f"CURRENT SCRIPT JSON:\n{json.dumps(compact_payload, ensure_ascii=False)}"
        )
        try:
            repaired_raw = call_gemini_flash(repair_prompt, api_key)
            if isinstance(repaired_raw, dict):
                _merge_repaired_tiktok_script(
                    script_json,
                    repaired_raw,
                    locked_scene_ids=locked_scene_ids,
                    original_scenes=orig_scenes_snapshot,
                    preserve_final_scene=preserve_final,
                )
                apply_athar_tiktok_metadata_and_repairs(
                    script_json,
                    author_name=author_name,
                    outro_question=outro_question,
                )
                _ensure_final_scene_closing_question(
                    script_json,
                    original_final_scene=orig_final_scene,
                    fallback_outro_question=outro_question,
                )
        except Exception as repair_exc:
            print(
                f"[cloud-director] Warning: optional Gemini repair retry failed ({repair_exc}); falling back to deterministic validation.",
                file=sys.stderr,
                flush=True,
            )

    _ensure_final_scene_closing_question(
        script_json,
        original_final_scene=orig_final_scene,
        fallback_outro_question=outro_question,
    )
    final_report = validate_athar_tiktok_script(script_json, strict=True)
    script_json["editorial_validation"] = {
        "passed": final_report.passed,
        "word_count": final_report.word_count,
        "errors": final_report.errors,
    }
    return final_report


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        safe_err = redact_api_key(str(exc), os.environ.get("GEMINI_API_KEY", ""))
        print(f"[cloud-director] Error: {safe_err}", file=sys.stderr, flush=True)
        sys.exit(1)
