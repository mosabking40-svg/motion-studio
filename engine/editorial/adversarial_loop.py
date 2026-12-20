"""3-Agent Adversarial Viral Loop (`HUNTER -> WRITER -> EXECUTIONER`, max_passes=2).

Supports two flagship Athar Studio modes:
- `youtube_master` (4-6 min, 650-950 Arabic words, 5 chapters, `silence_intro`, ~60s re-hooks,
  3 standalone 25-45s `viral_spinoffs`, 3 genuinely distinct Test & Compare concepts).
- `tiktok_viral` (standalone 9:16, 45-60s, 115-155 Arabic words, 0:00-0:06 `silence_intro`,
  vivid everyday scenario + authority anchor, knockout punchline + debate closer).
"""

from __future__ import annotations

import copy
from dataclasses import asdict, dataclass, field
import json
import os
import re
from typing import Any, Callable, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine.core.gemini_models import call_gemini_generate_content
from engine.editorial.anti_cliche_memory import AntiClicheMemory, is_blacklisted
from engine.editorial.fact_hunter import SourceDossier
from engine.editorial.motion_choreography import (
    VALID_MOTION_VISUAL_MODES,
    choreograph_episode_motion_beats,
    synthesize_scene_motion_beats,
    validate_motion_beats_density,
)
from engine.editorial.script_validator import (
    check_title_not_repeated_in_first_item,
    count_arabic_narration_words,
    normalize_arabic_for_match,
    strip_diacritics,
    verify_comparison_item_polarity,
)
from engine.editorial.tts_preprocessor import (
    build_display_text,
    build_tts_text,
    infer_scene_tone_hint,
    verify_dual_track_hygiene,
)

ViralMode = Literal["youtube_master", "tiktok_viral"]
TestAndCompareAngleType = Literal[
    "paradox_number_shock",
    "personal_social_provocation",
    "hidden_mechanism_mystery",
]

REQUIRED_TEST_AND_COMPARE_ANGLES: tuple[TestAndCompareAngleType, ...] = (
    "paradox_number_shock",
    "personal_social_provocation",
    "hidden_mechanism_mystery",
)

LLMJsonCaller = Callable[[str, str], dict[str, Any]]

BANNED_AI_ARABIC_CLICHES: tuple[str, ...] = (
    "ومما لا شك فيه",
    "مما لا شك فيه",
    "في عالم مليء ب",
    "في عالم مليء",
    "لكن ما لم يكن يعلمه أحد",
    "لكن ما لم يكن يعلمه احد",
    "تجدر الإشارة",
    "تجدر الاشارة",
    "وفي الختام",
    "في الختام",
    "الخلاصة هي",
    "لا تنسوا الاشتراك",
    "لا تنسى الاشتراك",
    "اشترك في القناة",
)

BANNED_PLACEHOLDER_STRINGS: tuple[str, ...] = (
    "تصاعد الرهان",
    "السبب الخفي",
    "نقطة اللاعودة",
)

BANNED_COLD_OPEN_GREETINGS: tuple[str, ...] = (
    "السلام عليكم",
    "أهلاً بكم",
    "اهلا بكم",
    "مرحباً بكم",
    "مرحبا بكم",
    "يا هلا",
    "في حلقة اليوم",
    "اليوم سنتحدث عن",
)

BANNED_CLICKBAIT_TERMS: tuple[str, ...] = (
    "صادم جداً",
    "صادم جدا",
    "لن تصدق",
    "شاهد قبل الحذف",
    "مستحيل تصدق",
    "لن تتوقع",
    "انصدام",
)

_WIKI_BIO_OPENING_RE = re.compile(
    r"(?:^|\s)(?:وُلد|ولد|وُلِدَ)\s+(?:في\s+)?عام\s+\d{4}|نشأ\s+في\s+(?:أسرة|عائلة)|تخرج\s+من\s+جامعة",
    re.UNICODE,
)
_SENTENCE_SPLIT_RE = re.compile(r"[.؟!؛\n]+")
_AR_STOP_FOR_TITLE_OVERLAP: frozenset[str] = frozenset(
    {"في", "من", "على", "إلى", "عن", "أن", "إن", "ما", "لا", "هذا", "هذه", "كيف", "لماذا", "هل", "و", "ب", "ل", "ال"}
)


@dataclass(frozen=True)
class ViralModeProfile:
    mode: ViralMode
    aspect_ratio: str
    duration_min_sec: int
    duration_max_sec: int
    word_min: int
    word_max: int
    silence_intro_min_sec: float
    silence_intro_max_sec: float
    require_chapters: bool
    required_chapters: int
    require_rehooks: bool
    required_spinoffs: int
    required_test_compare_covers: int
    avg_sentence_words_min: float = 4.0
    avg_sentence_words_max: float = 10.5
    max_single_sentence_words: int = 16


VIRAL_MODE_PROFILES: dict[ViralMode, ViralModeProfile] = {
    "youtube_master": ViralModeProfile(
        mode="youtube_master",
        aspect_ratio="16:9",
        duration_min_sec=240,
        duration_max_sec=360,
        word_min=650,
        word_max=900,
        silence_intro_min_sec=7.0,
        silence_intro_max_sec=12.0,
        require_chapters=True,
        required_chapters=5,
        require_rehooks=True,
        required_spinoffs=3,
        required_test_compare_covers=3,
    ),
    "tiktok_viral": ViralModeProfile(
        mode="tiktok_viral",
        aspect_ratio="9:16",
        duration_min_sec=45,
        duration_max_sec=60,
        word_min=115,
        word_max=155,
        silence_intro_min_sec=3.5,
        silence_intro_max_sec=7.5,
        require_chapters=False,
        required_chapters=0,
        require_rehooks=False,
        required_spinoffs=0,
        required_test_compare_covers=0,
    ),
}


class HunterBrief(BaseModel):
    """Output of Agent 1 (`HUNTER`): sharp primary-source angle brief grounded in `SourceDossier`."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    topic_query: str
    mode: ViralMode
    contrarian_hook_seed: str = Field(..., min_length=10)
    hidden_mechanism: str = Field(..., min_length=10)
    primary_anchor_title: str = Field(..., min_length=2)
    primary_anchor_summary: str = Field(..., min_length=20)
    primary_anchor_url: str = Field(..., min_length=8)
    numerical_contrasts: list[dict[str, str]] = Field(default_factory=list)
    historical_quotes: list[dict[str, str]] = Field(default_factory=list)
    avoid_memory_block: str = ""


class ViralSpinoffSegment(BaseModel):
    """Standalone 25-45s vertical spinoff segment embedded inside `youtube_master`."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    spinoff_id: str = Field(..., min_length=1)
    title: str = Field(..., min_length=4)
    scene_ids: list[str] = Field(..., min_length=1)
    duration_target_sec: float = Field(..., ge=25.0, le=45.0)
    contrarian_truth: str = Field(..., min_length=8)
    vivid_proof: str = Field(..., min_length=10)
    knockout_line: str = Field(..., min_length=6)
    start_sec: float | None = None
    end_sec: float | None = None


class TestAndCompareConcept(BaseModel):
    """Distinct YouTube Test & Compare Title + Thumbnail concept."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    angle_type: TestAndCompareAngleType
    title: str = Field(..., min_length=42, max_length=58)
    thumbnail_hook: str = Field(..., min_length=3)
    thumbnail_visual_brief: str = Field(..., min_length=20)

    @field_validator("thumbnail_hook")
    @classmethod
    def _validate_hook_words(cls, val: str) -> str:
        words = [w for w in strip_diacritics(val).split() if w.strip()]
        if not (2 <= len(words) <= 3):
            raise ValueError(
                f"thumbnail_hook must be strictly 2-3 ultra-bold Arabic words, got {len(words)} ({val!r})."
            )
        return val


@dataclass
class ExecutionerViolation:
    rule_id: str
    severity: Literal["high", "medium"]
    message: str
    scene_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ExecutionerVerdict:
    passed: bool
    score: float
    word_count: int
    avg_sentence_words: float
    violations: list[ExecutionerViolation] = field(default_factory=list)
    rewrite_instructions: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "score": self.score,
            "word_count": self.word_count,
            "avg_sentence_words": self.avg_sentence_words,
            "violations": [v.to_dict() for v in self.violations],
            "rewrite_instructions": list(self.rewrite_instructions),
        }


@dataclass
class AdversarialLoopResult:
    passed: bool
    mode: ViralMode
    passes_used: int
    max_passes: int
    hunter_brief: HunterBrief
    script: dict[str, Any]
    final_verdict: ExecutionerVerdict
    pass_history: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "mode": self.mode,
            "passes_used": self.passes_used,
            "max_passes": self.max_passes,
            "hunter_brief": self.hunter_brief.model_dump(),
            "script": self.script,
            "final_verdict": self.final_verdict.to_dict(),
            "pass_history": list(self.pass_history),
        }


def _default_llm_caller(system_prompt: str, user_prompt: str) -> dict[str, Any]:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is required for live adversarial viral loop generation.")
    return call_gemini_generate_content(
        api_key=api_key,
        parts=[{"text": user_prompt}],
        system_prompt=system_prompt,
        temperature=0.55,
        timeout_sec=150.0,
        connect_timeout_sec=15.0,
        max_output_tokens=32768,
        response_mime_type="application/json",
        log_prefix="[adversarial-loop]",
    )


def _compute_sentence_cadence(display_texts: Sequence[str]) -> tuple[float, int]:
    """Compute (average words per sentence, max single sentence words) across spoken sentences."""
    lengths: list[int] = []
    for txt in display_texts:
        clean = strip_diacritics(str(txt or "")).strip()
        for sent in _SENTENCE_SPLIT_RE.split(clean):
            wc = count_arabic_narration_words(sent)
            if wc > 0:
                lengths.append(wc)
    if not lengths:
        return 0.0, 0
    avg = round(sum(lengths) / float(len(lengths)), 2)
    return avg, max(lengths)


def _validate_test_and_compare_concepts(raw_concepts: Any) -> list[ExecutionerViolation]:
    violations: list[ExecutionerViolation] = []
    if not isinstance(raw_concepts, list) or len(raw_concepts) != 3:
        count = len(raw_concepts) if isinstance(raw_concepts, list) else 0
        violations.append(
            ExecutionerViolation(
                rule_id="test_and_compare_count",
                severity="high",
                message=f"youtube_master requires exactly 3 Test & Compare cover concepts, got {count}.",
            )
        )
        return violations

    seen_angles: set[str] = set()
    seen_titles: set[str] = set()
    for idx, raw_item in enumerate(raw_concepts):
        if not isinstance(raw_item, dict):
            violations.append(
                ExecutionerViolation(
                    rule_id="test_and_compare_schema",
                    severity="high",
                    message=f"test_and_compare_concepts[{idx}] must be an object.",
                )
            )
            continue
        angle = str(raw_item.get("angle_type") or "").strip()
        title = strip_diacritics(str(raw_item.get("title") or "")).strip()
        hook = strip_diacritics(str(raw_item.get("thumbnail_hook") or "")).strip()
        brief = str(raw_item.get("thumbnail_visual_brief") or "").strip()

        if angle not in REQUIRED_TEST_AND_COMPARE_ANGLES:
            violations.append(
                ExecutionerViolation(
                    rule_id="test_and_compare_angle",
                    severity="high",
                    message=(
                        f"Concept #{idx + 1} invalid angle_type {angle!r}; "
                        f"expected one of {REQUIRED_TEST_AND_COMPARE_ANGLES}."
                    ),
                )
            )
        elif angle in seen_angles:
            violations.append(
                ExecutionerViolation(
                    rule_id="test_and_compare_duplicate_angle",
                    severity="high",
                    message=f"Duplicate Test & Compare angle_type {angle!r}; all 3 must be genuinely distinct.",
                )
            )
        seen_angles.add(angle)

        t_len = len(title)
        if not (42 <= t_len <= 58):
            violations.append(
                ExecutionerViolation(
                    rule_id="test_and_compare_title_len",
                    severity="high",
                    message=f"Concept '{angle}' title length must be 42-58 chars, got {t_len} ({title!r}).",
                )
            )
        for cb in BANNED_CLICKBAIT_TERMS:
            if cb in title or cb in hook:
                violations.append(
                    ExecutionerViolation(
                        rule_id="cheap_clickbait",
                        severity="high",
                        message=f"Concept '{angle}' uses banned cheap clickbait term {cb!r}.",
                    )
                )
        t_norm = normalize_arabic_for_match(title)
        if t_norm in seen_titles:
            violations.append(
                ExecutionerViolation(
                    rule_id="test_and_compare_duplicate_title",
                    severity="high",
                    message=f"Concept '{angle}' duplicates another concept's title.",
                )
            )
        seen_titles.add(t_norm)

        hook_words = [w for w in hook.split() if w.strip()]
        if not (2 <= len(hook_words) <= 3):
            violations.append(
                ExecutionerViolation(
                    rule_id="thumbnail_hook_words",
                    severity="high",
                    message=f"Concept '{angle}' thumbnail_hook must be strictly 2-3 bold words, got {len(hook_words)} ({hook!r}).",
                )
            )
        else:
            title_sig = {
                normalize_arabic_for_match(w)
                for w in title.split()
                if len(normalize_arabic_for_match(w)) >= 3
                and normalize_arabic_for_match(w) not in _AR_STOP_FOR_TITLE_OVERLAP
            }
            hook_sig = {
                normalize_arabic_for_match(w)
                for w in hook_words
                if len(normalize_arabic_for_match(w)) >= 3
                and normalize_arabic_for_match(w) not in _AR_STOP_FOR_TITLE_OVERLAP
            }
            overlap = title_sig & hook_sig
            if hook_sig and (len(overlap) >= len(hook_sig) or normalize_arabic_for_match(hook) in t_norm):
                violations.append(
                    ExecutionerViolation(
                        rule_id="thumbnail_hook_repeats_title",
                        severity="high",
                        message=(
                            f"Concept '{angle}' thumbnail_hook ({hook!r}) repeats words from title ({title!r}); "
                            "must complement, NEVER repeat."
                        ),
                    )
                )
        if len(brief) < 20:
            violations.append(
                ExecutionerViolation(
                    rule_id="thumbnail_visual_brief",
                    severity="high",
                    message=f"Concept '{angle}' requires a concrete focal thumbnail_visual_brief (>= 20 chars).",
                )
            )
    return violations


def _validate_viral_spinoffs(
    raw_spinoffs: Any,
    valid_scene_ids: set[str],
) -> list[ExecutionerViolation]:
    violations: list[ExecutionerViolation] = []
    if not isinstance(raw_spinoffs, list) or len(raw_spinoffs) != 3:
        count = len(raw_spinoffs) if isinstance(raw_spinoffs, list) else 0
        violations.append(
            ExecutionerViolation(
                rule_id="viral_spinoffs_count",
                severity="high",
                message=f"youtube_master requires exactly 3 standalone `viral_spinoffs`, got {count}.",
            )
        )
        return violations

    for idx, sp in enumerate(raw_spinoffs):
        if not isinstance(sp, dict):
            violations.append(
                ExecutionerViolation(
                    rule_id="viral_spinoff_schema",
                    severity="high",
                    message=f"viral_spinoffs[{idx}] must be an object.",
                )
            )
            continue
        sp_id = str(sp.get("spinoff_id") or f"spinoff-{idx + 1}")
        dur = sp.get("duration_target_sec")
        if not isinstance(dur, (int, float)) or not (25.0 <= float(dur) <= 45.0):
            violations.append(
                ExecutionerViolation(
                    rule_id="viral_spinoff_duration",
                    severity="high",
                    message=f"{sp_id}: duration_target_sec must be 25-45s, got {dur!r}.",
                )
            )
        for req_k in ("contrarian_truth", "vivid_proof", "knockout_line"):
            if len(str(sp.get(req_k) or "").strip()) < 6:
                violations.append(
                    ExecutionerViolation(
                        rule_id="viral_spinoff_incomplete",
                        severity="high",
                        message=f"{sp_id}: missing self-contained field `{req_k}`.",
                    )
                )
        sids = sp.get("scene_ids")
        if not isinstance(sids, list) or not sids:
            violations.append(
                ExecutionerViolation(
                    rule_id="viral_spinoff_scene_ids",
                    severity="high",
                    message=f"{sp_id}: must reference at least 1 valid master scene_id.",
                )
            )
        elif valid_scene_ids:
            unknown = [s for s in sids if str(s) not in valid_scene_ids]
            if unknown:
                violations.append(
                    ExecutionerViolation(
                        rule_id="viral_spinoff_unknown_scene",
                        severity="high",
                        message=f"{sp_id}: references unknown scene_ids {unknown}.",
                    )
                )
    return violations


class HunterAgent:
    """Agent 1 (`HUNTER`): converts a verified `SourceDossier` + `AntiClicheMemory` into a sharp brief."""

    def __init__(self, llm_caller: LLMJsonCaller | None = None) -> None:
        self.llm_caller = llm_caller

    def run(
        self,
        dossier: SourceDossier,
        *,
        mode: ViralMode,
        memory: AntiClicheMemory | None = None,
    ) -> HunterBrief:
        if not dossier.verified_facts and not dossier.authoritative_anchors:
            raise ValueError("HunterAgent requires a SourceDossier with at least 1 verified fact or anchor.")

        mem = memory or AntiClicheMemory()
        avoid_block = mem.build_memory_avoidance_block()
        anchor = (
            dossier.authoritative_anchors[0]
            if dossier.authoritative_anchors
            else dossier.verified_facts[0]
        )

        contrasts = [
            {"value": c.value, "context": c.context, "source_provider": c.source_provider}
            for c in dossier.numerical_contrasts[:8]
        ]
        quotes = [
            {"quote": q.quote, "attribution": q.attribution, "year_or_context": q.year_or_context}
            for q in dossier.historical_quotes[:4]
        ]

        # Optional LLM angle sharpening (strictly grounded in dossier facts)
        if self.llm_caller is not None:
            sys_prompt = (
                "You are Agent 1 (HUNTER) for Athar Studio. Extract ONLY verified paradoxes, "
                "concrete numerical contrasts, and the hidden behavioral mechanism from the dossier. "
                "NEVER repeat published topics or user-killed hooks. Output strictly valid JSON."
            )
            usr_prompt = (
                f"MODE: {mode}\nTOPIC: {dossier.topic_query}\n"
                f"AVOID MEMORY:\n{avoid_block or '(none)'}\n\n"
                f"ANCHOR: {anchor.title} ({anchor.year_or_figure}) — {anchor.verified_summary[:900]}\n"
                f"NUMERICAL CONTRASTS: {json.dumps(contrasts, ensure_ascii=False)}\n"
                f"QUOTES: {json.dumps(quotes, ensure_ascii=False)}\n\n"
                'RETURN JSON: {"contrarian_hook_seed": "...", "hidden_mechanism": "..."}'
            )
            raw = self.llm_caller(sys_prompt, usr_prompt)
            hook_seed = str(raw.get("contrarian_hook_seed") or "").strip()
            mech = str(raw.get("hidden_mechanism") or "").strip()
            if hook_seed and mech:
                return HunterBrief(
                    topic_query=dossier.topic_query,
                    mode=mode,
                    contrarian_hook_seed=hook_seed,
                    hidden_mechanism=mech,
                    primary_anchor_title=anchor.title,
                    primary_anchor_summary=anchor.verified_summary[:1200],
                    primary_anchor_url=anchor.source_url,
                    numerical_contrasts=contrasts,
                    historical_quotes=quotes,
                    avoid_memory_block=avoid_block,
                )

        # Deterministic dossier synthesis (zero invented facts, zero banned placeholders)
        top_num = contrasts[0]["value"] if contrasts else anchor.year_or_figure
        hook_seed = f"مفارقة {anchor.title} ({top_num}): كيف انهار التوقع البديهي أمام الحقيقة الموثقة؟"
        mech = f"الآلية الموثقة في مصدر {anchor.source_provider} ({anchor.year_or_figure}): {anchor.verified_summary[:180]}"
        return HunterBrief(
            topic_query=dossier.topic_query,
            mode=mode,
            contrarian_hook_seed=hook_seed,
            hidden_mechanism=mech,
            primary_anchor_title=anchor.title,
            primary_anchor_summary=anchor.verified_summary[:1200],
            primary_anchor_url=anchor.source_url,
            numerical_contrasts=contrasts,
            historical_quotes=quotes,
            avoid_memory_block=avoid_block,
        )


class WriterAgent:
    """Agent 2 (`WRITER`): drafts or rewrites mode-specific scripts enforcing dual-track & motion beats."""

    def __init__(self, llm_caller: LLMJsonCaller | None = None) -> None:
        self.llm_caller = llm_caller or _default_llm_caller

    def build_prompts(
        self,
        brief: HunterBrief,
        *,
        mode: ViralMode,
        previous_draft: dict[str, Any] | None = None,
        verdict: ExecutionerVerdict | None = None,
    ) -> tuple[str, str]:
        profile = VIRAL_MODE_PROFILES[mode]
        banned_str = " | ".join(BANNED_AI_ARABIC_CLICHES[:10])
        modes_str = ", ".join(VALID_MOTION_VISUAL_MODES)

        if mode == "youtube_master":
            structure_block = (
                "MODE: `youtube_master` (16:9, 4-6 min, 650-900 Arabic words in `display_text`).\n"
                "5-CHAPTER ARCHITECTURE:\n"
                "1) Chapter 1 (`chapter_number: 1`, 0:00-0:25): Cold-Open Contrarian Hook. Opening 8-10s scene(s) MUST have `silence_intro: true`, ZERO greetings.\n"
                "2) Chapter 2 (`chapter_number: 2`): Concrete high-stakes relatable setup (NO chronological Wikipedia bio).\n"
                "3) Chapter 3 (`chapter_number: 3`): Escalation, hidden mechanism & verified anchor. Include curiosity `re_hook: true` every ~60s.\n"
                "4) Chapter 4 (`chapter_number: 4`): Psychological/social mirror + flag 3 standalone `viral_spinoffs` (25-45s each: `contrarian_truth`, `vivid_proof`, `knockout_line`, `scene_ids`).\n"
                "5) Chapter 5 (`chapter_number: 5`): Single sharp practical rule & abrupt memorable exit.\n"
                "TEST & COMPARE COVERS: Output `test_and_compare_concepts` with EXACTLY 3 objects for angles: "
                "`paradox_number_shock`, `personal_social_provocation`, `hidden_mechanism_mystery`. "
                "Each has `title` (42-58 Arabic chars, zero cheap clickbait), `thumbnail_hook` (strictly 2-3 bold words complementing, NEVER repeating title), "
                "`thumbnail_visual_brief` (concrete high-contrast focal scene)."
            )
        else:
            structure_block = (
                "MODE: `tiktok_viral` (9:16, 45-60s, 115-155 Arabic words in `display_text`).\n"
                "3-BEAT ARCHITECTURE:\n"
                "1) 0:00-0:06 (`silence_intro: true`): Premise-shattering opener that sparks immediate debate.\n"
                "2) 0:06-0:35: Vivid everyday scenario + 1 historical/scientific authority reference.\n"
                "3) 0:35-0:55: Quotable knockout punchline + subtle debate-sparking closing line ending with `؟`."
            )

        rewrite_block = ""
        if previous_draft and verdict and not verdict.passed:
            bullets = "\n".join(f"- [{v.rule_id}] {v.message}" for v in verdict.violations)
            instructions = "\n".join(f"- {ins}" for ins in verdict.rewrite_instructions)
            rewrite_block = (
                "\n\n=== EXECUTIONER REJECTION — MANDATORY REWRITE (PASS 2 OF 2) ===\n"
                f"VIOLATIONS TO FIX:\n{bullets}\n"
                f"REWRITE INSTRUCTIONS:\n{instructions}\n"
                f"PREVIOUS DRAFT:\n{json.dumps(previous_draft, ensure_ascii=False)}\n"
            )

        system_prompt = (
            "You are Agent 2 (WRITER) — an elite Arabic investigative documentary screenwriter for Athar Studio. "
            "Write razor-sharp spoken Arabic (5-9 words per sentence on average, active verbs, sharp contrasts). "
            "Maintain ZERO leaks between `display_text` (clean Western numerals like 1634, 1637, 300, 1.3 مليار دولار, zero diacritics) "
            "and `tts_text` (carefully vowelled Arabic with mandatory homograph diacritics like بَصَلَة, دَيْن, عَقْد, عِلْم, "
            "expanded spoken numbers, no raw digits, unvoweled ة before pauses, clean phonetic foreign names). "
            "Emit strictly valid JSON only."
        )

        user_prompt = (
            f"{structure_block}\n\n"
            f"HUNTER BRIEF:\n{json.dumps(brief.model_dump(), ensure_ascii=False, indent=2)}\n\n"
            f"BANNED AI CLICHÉS: {banned_str}\n"
            f"BANNED PLACEHOLDERS: {' | '.join(BANNED_PLACEHOLDER_STRINGS)}\n"
            f"MOTION BEATS: Every scene MUST include `motion_beats` (1 beat every 2-3s) using ONLY visual_mode in [{modes_str}], "
            "exact `trigger_word` copied from `display_text`, non-empty data-rich SEMANTIC `visual_payload`, and concrete topic-specific English `visual_search_query`.\n"
            "SEMANTIC PAYLOAD RULES (ZERO sentence-chopping, ZERO stop-words like لكن/في/من/و, ZERO English mood/style strings rendered on screen):\n"
            "- `animated_scale`: `left_label` (2-4 words e.g. 'منزل كامل'), `right_label` (2-4 words e.g. 'بصلة زهرة واحدة'), `counter_label` (e.g. '1634'), plus `left_side`/`right_side` with weights & polarity.\n"
            "- `crash_curve`: concise 2-4 word `title` (e.g. 'انهيار سوق التوليب'), `peak_label` (e.g. '1637'), `drop_percent` (e.g. 95), plus numeric `points`.\n"
            "- `flow_arrows`: 3 complete conceptual stages (2-4 words each e.g. ['شراء الورق','تضخم الوهم','انهيار فوري']).\n"
            "- `focus_callout`: concise 2-5 word analytical `label` + `note` + `target_coords: {x, y}`.\n"
            "- `flying_documents`: HARD CAP MAX 2 per ENTIRE episode (ONLY when narration mentions contracts, papers, books, or official records), contextual `stamp_label` (e.g. 'عقد ورق', 'وثيقة تاريخية', 'انهيار', 'صفقة' — NEVER spam 'باطل').\n"
            "- `classical_broll`: concise Arabic `subject` + optional Arabic `era` (NEVER emit English `mood` like 'dark chiaroscuro tension').\n"
            "DATA HYGIENE: Never repeat a card title verbatim as item #1 in a list; every comparison item MUST declare "
            '`polarity: "positive" | "negative"` verified semantically (crash/trap/zero-value MUST be `"negative"`).\n'
            f"WORD COUNT HARD RANGE: {profile.word_min}-{profile.word_max} Arabic words."
            f"{rewrite_block}"
        )
        return system_prompt, user_prompt

    def draft(
        self,
        brief: HunterBrief,
        *,
        mode: ViralMode,
        previous_draft: dict[str, Any] | None = None,
        verdict: ExecutionerVerdict | None = None,
    ) -> dict[str, Any]:
        sys_p, usr_p = self.build_prompts(
            brief, mode=mode, previous_draft=previous_draft, verdict=verdict
        )
        raw = self.llm_caller(sys_p, usr_p)
        if not isinstance(raw, dict):
            raise ValueError("WriterAgent LLM caller must return a JSON object.")
        return raw


class ExecutionerAgent:
    """Agent 3 (`EXECUTIONER`): ruthless gatekeeper rejecting clichés, leaks, bloat, and static frames."""

    def __init__(self, llm_reviewer: LLMJsonCaller | None = None) -> None:
        self.llm_reviewer = llm_reviewer

    def judge(
        self,
        draft: dict[str, Any],
        *,
        mode: ViralMode,
        memory: AntiClicheMemory | None = None,
    ) -> ExecutionerVerdict:
        profile = VIRAL_MODE_PROFILES[mode]
        violations: list[ExecutionerViolation] = []
        scenes = draft.get("scenes") if isinstance(draft.get("scenes"), list) else []

        if not scenes:
            violations.append(
                ExecutionerViolation(
                    rule_id="empty_scenes",
                    severity="high",
                    message="Script draft contains zero scenes.",
                )
            )
            return ExecutionerVerdict(
                passed=False,
                score=0.0,
                word_count=0,
                avg_sentence_words=0.0,
                violations=violations,
                rewrite_instructions=["Emit a complete `scenes` array matching the target mode structure."],
            )

        all_display_texts: list[str] = []
        valid_scene_ids: set[str] = set()
        total_est_sec = 0.0
        chapters_seen: set[int] = set()
        rehook_count = 0
        silence_intro_sec = 0.0
        has_silence_intro = False

        for idx, sc in enumerate(scenes):
            if not isinstance(sc, dict):
                continue
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            valid_scene_ids.add(sid)

            disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
            tts = str(sc.get("tts_text") or sc.get("narration_tashkeel") or sc.get("spokenText") or "").strip()
            all_display_texts.append(disp)

            wc = count_arabic_narration_words(disp)
            est_sec = float(sc.get("estimatedDurationSec") or max(2.2, wc / 2.35))
            total_est_sec += est_sec

            if sc.get("silence_intro") is True:
                has_silence_intro = True
                silence_intro_sec += est_sec
                if idx == 0:
                    disp_bare = strip_diacritics(disp)
                    for greet in BANNED_COLD_OPEN_GREETINGS:
                        if greet in disp_bare:
                            violations.append(
                                ExecutionerViolation(
                                    rule_id="cold_open_greeting",
                                    severity="high",
                                    scene_id=sid,
                                    message=f"{sid}: Cold open MUST have zero greetings; found {greet!r}.",
                                )
                            )

            ch_num = sc.get("chapter_number", sc.get("chapterNumber"))
            if isinstance(ch_num, int) and 1 <= ch_num <= 5:
                chapters_seen.add(ch_num)
                if ch_num == 2 and _WIKI_BIO_OPENING_RE.search(strip_diacritics(disp)):
                    violations.append(
                        ExecutionerViolation(
                            rule_id="wikipedia_bio_banned",
                            severity="high",
                            scene_id=sid,
                            message=f"{sid}: Chapter 2 contains boring chronological Wikipedia bio phrasing.",
                        )
                    )

            if sc.get("re_hook") is True:
                rehook_count += 1

            # 1. Banned AI clichés & banned placeholders
            disp_clean = strip_diacritics(disp)
            for cliche in BANNED_AI_ARABIC_CLICHES:
                if cliche in disp_clean:
                    violations.append(
                        ExecutionerViolation(
                            rule_id="banned_ai_cliche",
                            severity="high",
                            scene_id=sid,
                            message=f"{sid}: Banned AI Arabic cliché detected: {cliche!r}.",
                        )
                    )
            for ph in BANNED_PLACEHOLDER_STRINGS:
                scene_blob = json.dumps(sc, ensure_ascii=False)
                if ph in scene_blob:
                    violations.append(
                        ExecutionerViolation(
                            rule_id="banned_placeholder",
                            severity="high",
                            scene_id=sid,
                            message=f"{sid}: Banned generic placeholder string detected: {ph!r}.",
                        )
                    )

            # 2. Strict display_text vs tts_text separation
            dual_errs = verify_dual_track_hygiene(disp, tts)
            for err in dual_errs:
                violations.append(
                    ExecutionerViolation(
                        rule_id="dual_track_leak",
                        severity="high",
                        scene_id=sid,
                        message=f"{sid}: {err}",
                    )
                )

            # 3. Data hygiene: no title repeated verbatim as list item #1
            headline = str(sc.get("hookHeadline") or sc.get("card_title") or sc.get("secondaryText") or sc.get("title") or "").strip()
            for lk in ("steps", "dossier_items", "items", "bullets"):
                lst = sc.get(lk)
                if isinstance(lst, list) and lst and not check_title_not_repeated_in_first_item(headline, lst):
                    violations.append(
                        ExecutionerViolation(
                            rule_id="title_repeated_in_list",
                            severity="high",
                            scene_id=sid,
                            message=f"{sid}: Card title {headline!r} is repeated verbatim as item #1 in `{lk}`.",
                        )
                    )

            # 4. Data hygiene: explicit & semantically verified comparison polarity
            comp = sc.get("comparisonData")
            if isinstance(comp, dict):
                if isinstance(comp.get("items"), list):
                    for ci, c_item in enumerate(comp["items"]):
                        ok_pol, _exp, pol_err = verify_comparison_item_polarity(c_item)
                        if not ok_pol and pol_err:
                            violations.append(
                                ExecutionerViolation(
                                    rule_id="comparison_polarity",
                                    severity="high",
                                    scene_id=sid,
                                    message=f"{sid}.comparisonData.items[{ci}]: {pol_err}",
                                )
                            )
                else:
                    side_a = {
                        "label": f"{comp.get('sideALabel', '')} {comp.get('sideAText', '')}".strip(),
                        "polarity": comp.get("sideAVerdict") or comp.get("sideAPolarity"),
                    }
                    side_b = {
                        "label": f"{comp.get('sideBLabel', '')} {comp.get('sideBText', '')}".strip(),
                        "polarity": comp.get("sideBVerdict") or comp.get("sideBPolarity"),
                    }
                    for s_name, s_obj in (("sideA", side_a), ("sideB", side_b)):
                        if s_obj["label"]:
                            ok_pol, _exp, pol_err = verify_comparison_item_polarity(s_obj)
                            if not ok_pol and pol_err:
                                violations.append(
                                    ExecutionerViolation(
                                        rule_id="comparison_polarity",
                                        severity="high",
                                        scene_id=sid,
                                        message=f"{sid}.comparisonData.{s_name}: {pol_err}",
                                    )
                                )
            comp_items_top = sc.get("comparison_items")
            if isinstance(comp_items_top, list):
                for ci, c_item in enumerate(comp_items_top):
                    ok_pol, _exp, pol_err = verify_comparison_item_polarity(c_item)
                    if not ok_pol and pol_err:
                        violations.append(
                            ExecutionerViolation(
                                rule_id="comparison_polarity",
                                severity="high",
                                scene_id=sid,
                                message=f"{sid}.comparison_items[{ci}]: {pol_err}",
                            )
                        )

        # 5. Also scan top-level title/outro/spinoffs for banned clichés, placeholders, & killed memory
        top_blob = json.dumps(
            {
                "title": draft.get("title"),
                "outro_question": draft.get("outro_question"),
                "viral_spinoffs": draft.get("viral_spinoffs"),
                "test_and_compare_concepts": draft.get("test_and_compare_concepts"),
            },
            ensure_ascii=False,
        )
        for ph in BANNED_PLACEHOLDER_STRINGS:
            if ph in top_blob:
                violations.append(
                    ExecutionerViolation(
                        rule_id="banned_placeholder",
                        severity="high",
                        message=f"Top-level metadata contains banned placeholder {ph!r}.",
                    )
                )
        for cliche in BANNED_AI_ARABIC_CLICHES:
            if cliche in strip_diacritics(top_blob):
                violations.append(
                    ExecutionerViolation(
                        rule_id="banned_ai_cliche",
                        severity="high",
                        message=f"Top-level metadata contains banned AI cliché {cliche!r}.",
                    )
                )

        if memory is not None:
            hook_opening = all_display_texts[0] if all_display_texts else ""
            chk = memory.check_candidate(
                title=str(draft.get("title") or ""),
                summary=" ".join(all_display_texts[:2]),
                hook_text=hook_opening,
            )
            if chk.matched_blacklist or chk.matched_killed_angles:
                violations.append(
                    ExecutionerViolation(
                        rule_id="anti_cliche_memory",
                        severity="high",
                        message="; ".join(chk.reasons),
                    )
                )

        # 6. Word budget & ear-first cadence
        total_words = sum(count_arabic_narration_words(t) for t in all_display_texts)
        if not (profile.word_min <= total_words <= profile.word_max):
            violations.append(
                ExecutionerViolation(
                    rule_id="word_budget",
                    severity="high",
                    message=(
                        f"{mode} requires {profile.word_min}-{profile.word_max} Arabic words "
                        f"in display_text, got {total_words}."
                    ),
                )
            )
        avg_sent, max_sent = _compute_sentence_cadence(all_display_texts)
        if total_words >= 30 and not (profile.avg_sentence_words_min <= avg_sent <= profile.avg_sentence_words_max):
            violations.append(
                ExecutionerViolation(
                    rule_id="sentence_cadence",
                    severity="high",
                    message=(
                        f"Ear-first cadence violation: average sentence length is {avg_sent:.1f} words "
                        f"(target {profile.avg_sentence_words_min}-{profile.avg_sentence_words_max}, ideal 5-9 words)."
                    ),
                )
            )
        if max_sent > profile.max_single_sentence_words:
            violations.append(
                ExecutionerViolation(
                    rule_id="sentence_too_long",
                    severity="medium",
                    message=f"Found run-on spoken sentence of {max_sent} words (max {profile.max_single_sentence_words}).",
                )
            )

        # 7. Opening `silence_intro: true` bounds
        if not has_silence_intro:
            violations.append(
                ExecutionerViolation(
                    rule_id="missing_silence_intro",
                    severity="high",
                    scene_id=str(scenes[0].get("id") or "Scene01"),
                    message="Opening scene(s) MUST be tagged `silence_intro: true`.",
                )
            )
        elif not (profile.silence_intro_min_sec <= silence_intro_sec <= profile.silence_intro_max_sec):
            violations.append(
                ExecutionerViolation(
                    rule_id="silence_intro_duration",
                    severity="high",
                    message=(
                        f"{mode} `silence_intro: true` duration is {silence_intro_sec:.1f}s; "
                        f"expected {profile.silence_intro_min_sec:.1f}-{profile.silence_intro_max_sec:.1f}s."
                    ),
                )
            )

        # 8. Mode-specific structural rules
        if mode == "youtube_master":
            missing_ch = sorted(set(range(1, 6)) - chapters_seen)
            if missing_ch:
                violations.append(
                    ExecutionerViolation(
                        rule_id="missing_chapters",
                        severity="high",
                        message=f"youtube_master requires all 5 chapters; missing chapter_number(s): {missing_ch}.",
                    )
                )
            required_rehooks = max(2, int(total_est_sec // 75))
            if rehook_count < required_rehooks:
                violations.append(
                    ExecutionerViolation(
                        rule_id="insufficient_rehooks",
                        severity="high",
                        message=(
                            f"youtube_master requires curiosity `re_hook: true` roughly every 60s "
                            f"(expected >= {required_rehooks}, got {rehook_count})."
                        ),
                    )
                )
            violations.extend(_validate_viral_spinoffs(draft.get("viral_spinoffs"), valid_scene_ids))
            violations.extend(_validate_test_and_compare_concepts(draft.get("test_and_compare_concepts")))
        else:
            last_disp = all_display_texts[-1] if all_display_texts else ""
            outro_q = str(draft.get("outro_question") or "").strip()
            if not (last_disp.endswith("؟") or outro_q.endswith("؟")):
                violations.append(
                    ExecutionerViolation(
                        rule_id="tiktok_debate_closer",
                        severity="high",
                        scene_id=str(scenes[-1].get("id") or "SceneLast"),
                        message="tiktok_viral closing line MUST spark comment debate (end with '؟').",
                    )
                )

        # 9. Motion beats density & schema validation (zero static frames)
        for mb_err in validate_motion_beats_density(scenes):
            violations.append(
                ExecutionerViolation(
                    rule_id="motion_beats",
                    severity="high",
                    message=mb_err,
                )
            )

        # Optional LLM editorial polish audit
        if self.llm_reviewer is not None and not any(v.severity == "high" for v in violations):
            try:
                rev = self.llm_reviewer(
                    "You are Agent 3 (EXECUTIONER). Reject weak hooks, boring textbook tone, or forced analogies. Return JSON.",
                    json.dumps({"mode": mode, "scenes": scenes}, ensure_ascii=False)[:6000],
                )
                for msg in (rev.get("violations") or []):
                    if isinstance(msg, str) and msg.strip():
                        violations.append(
                            ExecutionerViolation(rule_id="editorial_executioner", severity="medium", message=msg.strip())
                        )
            except Exception:
                pass

        high_count = sum(1 for v in violations if v.severity == "high")
        med_count = sum(1 for v in violations if v.severity == "medium")
        score = round(max(0.0, 100.0 - high_count * 12.0 - med_count * 4.0), 1)
        passed = high_count == 0
        instructions = [f"Fix `{v.rule_id}`: {v.message}" for v in violations]
        return ExecutionerVerdict(
            passed=passed,
            score=score,
            word_count=total_words,
            avg_sentence_words=avg_sent,
            violations=violations,
            rewrite_instructions=instructions,
        )


def _normalize_draft_tracks(draft: dict[str, Any]) -> dict[str, Any]:
    """Ensure dual-track fields & missing `motion_beats` are properly populated before Executioner runs? No — only normalize aliases safely."""
    working = copy.deepcopy(draft)
    scenes = working.get("scenes")
    if not isinstance(scenes, list):
        return working
    total = len(scenes)
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sc.setdefault("id", f"Scene{idx + 1:02d}")
        if "display_text" in sc and sc["display_text"]:
            sc["displayText"] = sc["display_text"]
            sc["narration"] = sc["display_text"]
        elif "displayText" in sc or "narration" in sc:
            d = str(sc.get("displayText") or sc.get("narration") or "")
            sc["display_text"] = d
            sc["displayText"] = d
            sc["narration"] = d
        if "tts_text" in sc and sc["tts_text"]:
            sc["spokenText"] = sc["tts_text"]
            sc["narration_tashkeel"] = sc["tts_text"]
        elif "narration_tashkeel" in sc or "spokenText" in sc:
            t = str(sc.get("narration_tashkeel") or sc.get("spokenText") or "")
            sc["tts_text"] = t
            sc["spokenText"] = t
            sc["narration_tashkeel"] = t
        sc.setdefault("tone_hint", infer_scene_tone_hint(sc, index=idx, total=total))
    return working


def run_adversarial_viral_loop(
    dossier: SourceDossier,
    *,
    mode: ViralMode = "youtube_master",
    max_passes: int = 2,
    memory: AntiClicheMemory | None = None,
    hunter: HunterAgent | None = None,
    writer: WriterAgent | None = None,
    executioner: ExecutionerAgent | None = None,
    auto_fill_motion_beats: bool = False,
    auto_prepare_tts_track: bool = False,
    strict: bool = False,
) -> AdversarialLoopResult:
    """
    Execute the 3-agent Adversarial Viral Loop (`HUNTER -> WRITER -> EXECUTIONER`),
    strictly enforcing `1 <= max_passes <= 2`.
    """
    if mode not in VIRAL_MODE_PROFILES:
        raise ValueError(f"Unsupported viral mode {mode!r}. Expected 'youtube_master' or 'tiktok_viral'.")
    capped_passes = max(1, min(2, int(max_passes)))

    mem = memory or AntiClicheMemory()
    h_agent = hunter or HunterAgent()
    w_agent = writer or WriterAgent()
    e_agent = executioner or ExecutionerAgent()

    brief = h_agent.run(dossier, mode=mode, memory=mem)
    pass_history: list[dict[str, Any]] = []
    current_draft: dict[str, Any] = {}
    verdict: ExecutionerVerdict | None = None
    passes_used = 0

    for pass_num in range(1, capped_passes + 1):
        passes_used = pass_num
        raw_draft = w_agent.draft(
            brief,
            mode=mode,
            previous_draft=current_draft if pass_num > 1 else None,
            verdict=verdict if pass_num > 1 else None,
        )
        current_draft = _normalize_draft_tracks(raw_draft)

        if auto_prepare_tts_track:
            for idx, sc in enumerate(current_draft.get("scenes") or []):
                if isinstance(sc, dict):
                    d_clean = build_display_text(str(sc.get("display_text") or ""))
                    t_clean = build_tts_text(
                        str(sc.get("tts_text") or d_clean),
                        tone_hint=str(sc.get("tone_hint") or infer_scene_tone_hint(sc, index=idx)),
                    )
                    sc["display_text"] = sc["displayText"] = sc["narration"] = d_clean
                    sc["tts_text"] = sc["spokenText"] = sc["narration_tashkeel"] = t_clean

        if auto_fill_motion_beats:
            choreograph_episode_motion_beats(current_draft.get("scenes") or [])

        current_draft["viral_mode"] = mode
        current_draft["source_dossier"] = dossier.model_dump()
        current_draft["hunter_brief"] = brief.model_dump()

        verdict = e_agent.judge(current_draft, mode=mode, memory=mem)
        pass_history.append(
            {
                "pass_number": pass_num,
                "passed": verdict.passed,
                "score": verdict.score,
                "word_count": verdict.word_count,
                "avg_sentence_words": verdict.avg_sentence_words,
                "violation_count": len(verdict.violations),
                "violation_rules": sorted({v.rule_id for v in verdict.violations}),
            }
        )
        if verdict.passed:
            break

    assert verdict is not None
    current_draft["adversarial_loop_meta"] = {
        "mode": mode,
        "passes_used": passes_used,
        "max_passes": capped_passes,
        "passed": verdict.passed,
        "score": verdict.score,
        "pass_history": pass_history,
    }

    if strict and not verdict.passed:
        reasons = "\n- ".join(v.message for v in verdict.violations)
        raise ValueError(
            f"Adversarial viral loop ({mode}) failed after {passes_used}/{capped_passes} pass(es):\n- {reasons}"
        )

    return AdversarialLoopResult(
        passed=verdict.passed,
        mode=mode,
        passes_used=passes_used,
        max_passes=capped_passes,
        hunter_brief=brief,
        script=current_draft,
        final_verdict=verdict,
        pass_history=pass_history,
    )
