"""Strict Pydantic v2 Intermediate Representation (IR) schemas for Track-B.

Covers all 6 compiler stages for the isolated English 16:9 long-form documentary
compiler: configuration, multi-channel profiles, narrative AST, grounded chapter
scripts with AI-cliché guardrails, zero-drift 30fps quantized timelines, 14 native
16:9 broadcast-grade visual scene components, and YouTube CTR packaging kits.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION: str = "1.2.0"
VAULT_PASSPHRASE_MIN_LENGTH: int = 16

DOCUMENTARY_8_12M_MIN_SEC: int = 480
DOCUMENTARY_8_12M_MAX_SEC: int = 720

BANNED_AI_CLICHES: tuple[str, ...] = (
    "delve",
    "tapestry",
    "unlock",
    "realm",
    "testament",
    "game-changer",
    "in today's fast-paced world",
    "navigate the complexities",
    "ever-evolving",
    "dive deep",
    "double-edged sword",
    "it's important to note",
)

MVP_VISUAL_COMPONENTS: tuple[str, ...] = (
    "KineticTitleCard",
    "SplitComparison",
    "QuoteSpotlight",
    "DataBarChart",
    "HighlightedDocument",
)

EXPANSION_VISUAL_COMPONENTS: tuple[str, ...] = (
    "AnimatedStatCounter",
    "TimelineFlow",
    "MindMapDiagram",
    "LineTrendGraph",
    "ProcessSteps",
    "ContrastCallout",
    "ChapterDivider",
    "FocusChecklist",
    "SummaryTakeawayCard",
)

ALL_VISUAL_COMPONENTS: tuple[str, ...] = (
    MVP_VISUAL_COMPONENTS + EXPANSION_VISUAL_COMPONENTS
)

VisualComponentType = Literal[
    "KineticTitleCard",
    "SplitComparison",
    "AnimatedStatCounter",
    "TimelineFlow",
    "MindMapDiagram",
    "QuoteSpotlight",
    "DataBarChart",
    "LineTrendGraph",
    "HighlightedDocument",
    "ProcessSteps",
    "ContrastCallout",
    "ChapterDivider",
    "FocusChecklist",
    "SummaryTakeawayCard",
]

LEGACY_COMPONENT_ALIASES: dict[str, str] = {
    "ColdOpenHook": "KineticTitleCard",
    "KineticQuoteReveal": "QuoteSpotlight",
    "AnimatedDataChart": "DataBarChart",
    "BookCitationCard": "HighlightedDocument",
    "HorizontalTimeline": "TimelineFlow",
    "PsychExperimentCard": "ContrastCallout",
    "CausalFlowMap": "MindMapDiagram",
    "RedactedDocument": "HighlightedDocument",
    "StatCounterHighlight": "AnimatedStatCounter",
    "ScenarioDialogueUI": "ProcessSteps",
    "PatternInterruptChapterCard": "ChapterDivider",
    "DocumentaryPhotoFrame": "ContrastCallout",
    "EvidenceMatrixGrid": "FocusChecklist",
}

SfxCueType = Literal[
    "none",
    "whoosh",
    "whoosh_soft",
    "riser",
    "subtle_riser",
    "impact",
    "low_boom",
    "click",
    "typewriter_tick",
    "page_turn",
    "chime",
    "chime_accent",
    "sting",
    "tension_sting",
    "stamp_thud",
    "ambient_swell",
]

EmotionToneType = Literal["analytical", "tension", "stark_fact", "story"]
ChannelVisualDNAType = Literal["deep_psychology", "curious_minds", "athar_dossier"]

_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_SCENE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
_SHA256_RE = re.compile(r"^[a-f0-9]{64}$")
_MMSS_RE = re.compile(r"^\d{2,}:\d{2}$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$")
_TEMPLATE_ID_RE = re.compile(r"^T(?:00[1-9]|0[1-9]\d|1\d\d|200)$")


def normalize_visual_component_name(value: Any) -> Any:
    """Normalize legacy pre-T9 component names onto the canonical 14 T9 components."""
    if isinstance(value, str):
        cleaned = value.strip()
        return LEGACY_COMPONENT_ALIASES.get(cleaned, cleaned)
    return value


def validate_documentary_duration_sec(
    duration_sec: int, *, pacing_profile: str | None = None
) -> int:
    """Validate duration bounds [60, 900] and 8-12m documentary range [480, 720]."""
    if isinstance(duration_sec, bool) or not isinstance(duration_sec, int):
        raise ValueError("target_duration_sec must be an integer")
    if duration_sec < 60 or duration_sec > 900:
        raise ValueError(
            f"target_duration_sec ({duration_sec}) must be between 60 and 900 seconds"
        )
    if pacing_profile == "documentary_8_12m" and not (
        DOCUMENTARY_8_12M_MIN_SEC <= duration_sec <= DOCUMENTARY_8_12M_MAX_SEC
    ):
        raise ValueError(
            f"documentary_8_12m pacing profile expects duration between "
            f"{DOCUMENTARY_8_12M_MIN_SEC} and {DOCUMENTARY_8_12M_MAX_SEC} seconds, "
            f"got {duration_sec}"
        )
    return duration_sec


def _compile_cliche_pattern(phrase: str) -> re.Pattern[str]:
    parts = [re.escape(part) for part in phrase.split()]
    body = r"\s+".join(parts)
    body = body.replace(r"\-", r"[-\s]")
    return re.compile(rf"(?<!\w){body}(?!\w)", re.IGNORECASE)


_CLICHE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (cliche, _compile_cliche_pattern(cliche)) for cliche in BANNED_AI_CLICHES
)


def _normalize_typography(text: str) -> str:
    return text.replace("\u2019", "'").replace("\u2018", "'")


def find_banned_cliches(text: str) -> list[str]:
    """Return all banned AI clichés detected in text via whole-word/phrase regex."""
    if not text or not text.strip():
        return []
    normalized = _normalize_typography(text)
    found: list[str] = []
    for canonical, pattern in _CLICHE_PATTERNS:
        if pattern.search(normalized):
            found.append(canonical)
    return found


def _require_non_empty_text(value: str, field_name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field_name} must be a non-empty string")
    return value


class TrackBBaseModel(BaseModel):
    """Base Pydantic v2 model for all Track-B IR structures."""

    model_config = ConfigDict(extra="forbid")


class ChannelColorPalette(TrackBBaseModel):
    """Channel-level 16:9 theme palette injected into Remotion compositions."""

    bg: str = Field(default="#0B0F19", pattern=_HEX_COLOR_RE)
    surface: str = Field(default="#141B2D", pattern=_HEX_COLOR_RE)
    primary: str = Field(default="#F59E0B", pattern=_HEX_COLOR_RE)
    accent: str = Field(default="#38BDF8", pattern=_HEX_COLOR_RE)
    text: str = Field(default="#F8FAFC", pattern=_HEX_COLOR_RE)


class ChannelProfileConfig(TrackBBaseModel):
    """Resolved Track-B channel profile guiding script tone, rules, and Remotion theme."""

    id: str | None = None
    slug: str = Field(..., min_length=2, max_length=80, pattern=_SLUG_RE)
    name: str = Field(..., min_length=1, max_length=120)
    niche: str = Field(..., min_length=1, max_length=500)
    tone_style: str = Field(..., min_length=1, max_length=500)
    pacing_profile: str = Field(
        default="documentary_8_12m", min_length=1, max_length=80
    )
    color_palette: ChannelColorPalette = Field(default_factory=ChannelColorPalette)
    default_voice_engine: Literal["kokoro", "edge_andrew", "ab_compare"] = "kokoro"
    default_target_duration_sec: int = Field(default=600, ge=60, le=900)
    learned_rules: list[str] = Field(default_factory=list)
    is_active: bool = True

    @field_validator("name", "niche", "tone_style", "pacing_profile")
    @classmethod
    def _validate_channel_strings(cls, value: str, info: Any) -> str:
        return _require_non_empty_text(value, info.field_name)

    @field_validator("learned_rules", mode="before")
    @classmethod
    def _normalize_learned_rules(cls, value: Any) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("learned_rules must be a list")
        cleaned: list[str] = []
        for item in value:
            if isinstance(item, str):
                text = item.strip()
                if text:
                    cleaned.append(text)
            elif isinstance(item, dict):
                approved = item.get("approved")
                status = str(item.get("status") or "").strip().lower()
                if approved is False or status in ("rejected", "pending", "archived"):
                    continue
                text = str(
                    item.get("rule")
                    or item.get("text")
                    or item.get("description")
                    or item.get("summary")
                    or ""
                ).strip()
                if text:
                    cleaned.append(text)
        return cleaned


class TrackBJobConfig(TrackBBaseModel):
    """Stage 0 job configuration for an isolated Track-B 16:9 documentary run."""

    episode_slug: str = Field(..., min_length=2, max_length=80, pattern=_SLUG_RE)
    topic: str = Field(..., min_length=3, max_length=300)
    target_duration_sec: int = Field(default=105, ge=60, le=900)
    fps: Literal[30] = 30
    width: Literal[1920] = 1920
    height: Literal[1080] = 1080
    crf: int = Field(default=20, ge=18, le=24)
    voice_engine: Literal["kokoro", "edge_andrew", "ab_compare"] = "kokoro"
    whisper_model: Literal["small.en", "base.en"] = "small.en"
    max_llm_retries: int = Field(default=2, ge=0, le=10)
    max_schema_repairs: int = Field(default=2, ge=0, le=10)
    dry_run_only: bool = False
    channel_slug: str | None = Field(
        default=None, min_length=2, max_length=80, pattern=_SLUG_RE
    )
    channel_profile: ChannelProfileConfig | None = None

    @field_validator("channel_slug", mode="before")
    @classmethod
    def _normalize_channel_slug(cls, value: Any) -> str | None:
        if value is None:
            return None
        if isinstance(value, str):
            trimmed = value.strip()
            return trimmed or None
        return value

    @field_validator("topic")
    @classmethod
    def _validate_topic(cls, value: str) -> str:
        return _require_non_empty_text(value, "topic")


class ChapterOutline(TrackBBaseModel):
    """Structural chapter plan node inside the Narrative AST."""

    chapter_index: int = Field(..., ge=0)
    title: str = Field(..., min_length=1, max_length=200)
    re_hook_open_loop: str = Field(..., min_length=1, max_length=400)
    estimated_words: int = Field(..., ge=1)
    key_claims: list[str] = Field(..., min_length=1)

    @field_validator("title", "re_hook_open_loop")
    @classmethod
    def _validate_strings(cls, value: str, info: Any) -> str:
        return _require_non_empty_text(value, info.field_name)

    @field_validator("key_claims")
    @classmethod
    def _validate_claims(cls, value: list[str]) -> list[str]:
        for idx, claim in enumerate(value):
            _require_non_empty_text(claim, f"key_claims[{idx}]")
        return value


class NarrativeAST(TrackBBaseModel):
    """Stage 1 Narrative AST enforcing retention hooks, pacing, and chapter arcs."""

    first_5s_promise_hook: str = Field(..., min_length=1, max_length=400)
    hook_0_to_30s: str = Field(..., min_length=1, max_length=1200)
    target_wpm: int = Field(default=155, ge=145, le=165)
    chapters: list[ChapterOutline] = Field(..., min_length=1)

    @field_validator("first_5s_promise_hook", "hook_0_to_30s")
    @classmethod
    def _validate_hooks(cls, value: str, info: Any) -> str:
        return _require_non_empty_text(value, info.field_name)

    @model_validator(mode="after")
    def _validate_chapter_order(self) -> NarrativeAST:
        seen: set[int] = set()
        prev_idx = -1
        for chapter in self.chapters:
            if chapter.chapter_index in seen:
                raise ValueError(
                    f"Duplicate chapter_index {chapter.chapter_index} in NarrativeAST"
                )
            if chapter.chapter_index <= prev_idx:
                raise ValueError(
                    "chapters must be ordered by strictly ascending chapter_index"
                )
            seen.add(chapter.chapter_index)
            prev_idx = chapter.chapter_index
        return self


class SceneBeat(TrackBBaseModel):
    """Single narrated scene beat with anti-metronomic pause and cliché guardrails."""

    scene_id: str = Field(..., min_length=1, max_length=80, pattern=_SCENE_ID_RE)
    chapter_index: int = Field(..., ge=0)
    narration_text: str = Field(..., min_length=1)
    pause_after_ms: int = Field(default=450, ge=200, le=750)
    sfx_cue: SfxCueType | None = None
    claims_grounded: list[str] = Field(default_factory=list)
    unverified_claims: list[str] = Field(default_factory=list)

    @field_validator("narration_text")
    @classmethod
    def _validate_narration(cls, value: str) -> str:
        text = _require_non_empty_text(value, "narration_text")
        offending = find_banned_cliches(text)
        if offending:
            raise ValueError(
                "narration_text contains banned AI cliché(s): "
                + ", ".join(offending)
            )
        return text


class ChapterScript(TrackBBaseModel):
    """Stage 2 grounded chapter script composed of validated SceneBeat entries."""

    chapter_index: int = Field(..., ge=0)
    title: str = Field(..., min_length=1, max_length=200)
    beats: list[SceneBeat] = Field(..., min_length=1)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        return _require_non_empty_text(value, "title")

    @model_validator(mode="after")
    def _validate_beats(self) -> ChapterScript:
        seen_ids: set[str] = set()
        for beat in self.beats:
            if beat.chapter_index != self.chapter_index:
                raise ValueError(
                    f"SceneBeat {beat.scene_id!r} has chapter_index={beat.chapter_index}, "
                    f"expected {self.chapter_index}"
                )
            if beat.scene_id in seen_ids:
                raise ValueError(
                    f"Duplicate scene_id {beat.scene_id!r} in ChapterScript {self.chapter_index}"
                )
            seen_ids.add(beat.scene_id)
        return self


class WordTimestamp(TrackBBaseModel):
    """Word-level audio and quantized 30fps frame boundary."""

    word: str = Field(..., min_length=1)
    start_ms: float = Field(..., ge=0.0, allow_inf_nan=False)
    end_ms: float = Field(..., ge=0.0, allow_inf_nan=False)
    start_frame: int = Field(..., ge=0)
    end_frame: int = Field(..., ge=0)

    @field_validator("word")
    @classmethod
    def _validate_word(cls, value: str) -> str:
        return _require_non_empty_text(value, "word")

    @model_validator(mode="after")
    def _validate_monotonic_bounds(self) -> WordTimestamp:
        if self.end_ms < self.start_ms:
            raise ValueError(
                f"WordTimestamp end_ms ({self.end_ms}) must be >= start_ms ({self.start_ms})"
            )
        if self.end_frame < self.start_frame:
            raise ValueError(
                f"WordTimestamp end_frame ({self.end_frame}) must be >= start_frame ({self.start_frame})"
            )
        return self


class QuantizedSceneTiming(TrackBBaseModel):
    """Stage 3 frame-quantized timing record for a single scene audio segment."""

    scene_id: str = Field(..., min_length=1, max_length=80, pattern=_SCENE_ID_RE)
    chapter_index: int = Field(..., ge=0)
    audio_sha256: str = Field(..., pattern=_SHA256_RE)
    raw_audio_ms: float = Field(..., ge=0.0, allow_inf_nan=False)
    tail_buffer_ms: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)
    pause_after_ms: int = Field(default=450, ge=0)
    absorbed_fraction_ms: float = Field(default=0.0, allow_inf_nan=False)
    start_frame: int = Field(..., ge=0)
    duration_frames: int = Field(..., ge=1)
    end_frame: int = Field(..., ge=1)
    word_timings: list[WordTimestamp] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_frame_math(self) -> QuantizedSceneTiming:
        expected_end = self.start_frame + self.duration_frames
        if self.end_frame != expected_end:
            raise ValueError(
                f"Scene {self.scene_id!r} end_frame ({self.end_frame}) must equal "
                f"start_frame + duration_frames ({expected_end})"
            )
        return self


class QuantizedChapterTimeline(TrackBBaseModel):
    """Stage 3 zero-drift 30fps chapter timeline with strict scene continuity."""

    chapter_index: int = Field(..., ge=0)
    fps: Literal[30] = 30
    cumulative_drift_ms: float = Field(default=0.0, allow_inf_nan=False)
    scenes: list[QuantizedSceneTiming] = Field(..., min_length=1)

    @model_validator(mode="after")
    def _validate_timeline_invariants(self) -> QuantizedChapterTimeline:
        if self.fps != 30:
            raise ValueError(f"QuantizedChapterTimeline fps must be 30, got {self.fps}")
        if self.cumulative_drift_ms != 0.0:
            raise ValueError(
                f"QuantizedChapterTimeline cumulative_drift_ms must be exactly 0.0, "
                f"got {self.cumulative_drift_ms}"
            )

        seen_ids: set[str] = set()
        for idx, scene in enumerate(self.scenes):
            if scene.chapter_index != self.chapter_index:
                raise ValueError(
                    f"Scene {scene.scene_id!r} chapter_index ({scene.chapter_index}) "
                    f"does not match timeline chapter_index ({self.chapter_index})"
                )
            if scene.scene_id in seen_ids:
                raise ValueError(
                    f"Duplicate scene_id {scene.scene_id!r} in QuantizedChapterTimeline"
                )
            seen_ids.add(scene.scene_id)

            expected_end = scene.start_frame + scene.duration_frames
            if scene.end_frame != expected_end:
                raise ValueError(
                    f"Scene {scene.scene_id!r} end_frame ({scene.end_frame}) != "
                    f"start_frame + duration_frames ({expected_end})"
                )
            if idx > 0:
                prev = self.scenes[idx - 1]
                if scene.start_frame != prev.end_frame:
                    raise ValueError(
                        f"Frame continuity broken at index {idx} ({scene.scene_id!r}): "
                        f"start_frame ({scene.start_frame}) != previous end_frame ({prev.end_frame})"
                    )
        return self

    @property
    def total_frames(self) -> int:
        """Total contiguous frame count spanned by this chapter timeline."""
        return sum(scene.duration_frames for scene in self.scenes)


class VisualSceneNode(TrackBBaseModel):
    """Stage 4 compiled 16:9 visual scene node mapped to one of 14 components or T001-T200."""

    scene_id: str = Field(..., min_length=1, max_length=80, pattern=_SCENE_ID_RE)
    chapter_index: int = Field(..., ge=0)
    component: VisualComponentType
    start_frame: int = Field(..., ge=0)
    duration_frames: int = Field(..., ge=1)
    headline: str = Field(..., min_length=1)
    subtext: str = ""
    data_payload: dict[str, Any] = Field(default_factory=dict)
    asset_ref: str | None = None
    fallback_motif: str = Field(..., min_length=1)
    pattern_interrupt: bool = False
    max_headline_chars: int = Field(default=80, ge=1)
    max_subtext_chars: int = Field(default=180, ge=0)
    template_id: str | None = None
    visual_payload: dict[str, Any] | None = None
    emotion_tone: EmotionToneType | None = None
    is_story_moment: bool = False
    is_breather: bool = False
    show_light_leak: bool = False
    emphasis_keyword: str | None = None
    editorial_callout: str | None = None
    channel_visual_dna: ChannelVisualDNAType | None = None
    technique_id: str | None = None
    confidence_score: float | None = Field(default=None, ge=0.0, le=1.0)
    selection_reason: str | None = None

    @field_validator("component", mode="before")
    @classmethod
    def _normalize_component(cls, value: Any) -> Any:
        return normalize_visual_component_name(value)

    @field_validator("template_id")
    @classmethod
    def _validate_template_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        if not _TEMPLATE_ID_RE.fullmatch(cleaned):
            raise ValueError(
                f"Invalid template_id {value!r}; expected T001..T200"
            )
        return cleaned

    @field_validator("headline", "fallback_motif")
    @classmethod
    def _validate_required_strings(cls, value: str, info: Any) -> str:
        return _require_non_empty_text(value, info.field_name)

    @model_validator(mode="after")
    def _validate_text_budgets(self) -> VisualSceneNode:
        if len(self.headline) > self.max_headline_chars:
            raise ValueError(
                f"Scene {self.scene_id!r} headline length ({len(self.headline)}) exceeds "
                f"max_headline_chars ({self.max_headline_chars})"
            )
        if len(self.subtext) > self.max_subtext_chars:
            raise ValueError(
                f"Scene {self.scene_id!r} subtext length ({len(self.subtext)}) exceeds "
                f"max_subtext_chars ({self.max_subtext_chars})"
            )
        return self


class VisualIR(TrackBBaseModel):
    """Stage 4/5 complete visual intermediate representation for Remotion 16:9 rendering."""

    schema_version: str = Field(default=SCHEMA_VERSION)
    episode_slug: str = Field(..., min_length=2, max_length=80, pattern=_SLUG_RE)
    config: TrackBJobConfig
    total_frames: int = Field(..., ge=1)
    chapter_hashes: dict[str, str] = Field(default_factory=dict)
    scenes: list[VisualSceneNode] = Field(..., min_length=1)
    chapters_manifest: list[dict[str, Any]] = Field(default_factory=list)
    channel_visual_dna: ChannelVisualDNAType | None = None

    @model_validator(mode="after")
    def _validate_visual_ir(self) -> VisualIR:
        if self.schema_version != SCHEMA_VERSION:
            raise ValueError(
                f"Unsupported VisualIR schema_version {self.schema_version!r}; "
                f"expected {SCHEMA_VERSION!r}"
            )
        if self.episode_slug != self.config.episode_slug:
            raise ValueError(
                f"VisualIR episode_slug ({self.episode_slug!r}) must match "
                f"config.episode_slug ({self.config.episode_slug!r})"
            )
        if self.scenes[0].start_frame != 0:
            raise ValueError(
                f"First VisualSceneNode must start at frame 0, got {self.scenes[0].start_frame}"
            )

        seen_ids: set[str] = set()
        expected_start = 0
        for scene in self.scenes:
            if scene.scene_id in seen_ids:
                raise ValueError(f"Duplicate scene_id {scene.scene_id!r} in VisualIR")
            seen_ids.add(scene.scene_id)
            if scene.start_frame != expected_start:
                raise ValueError(
                    f"VisualSceneNode {scene.scene_id!r} start_frame ({scene.start_frame}) "
                    f"does not match contiguous cursor ({expected_start})"
                )
            expected_start += scene.duration_frames

        if self.total_frames != expected_start:
            raise ValueError(
                f"VisualIR total_frames ({self.total_frames}) must equal sum of scene "
                f"durations ({expected_start})"
            )
        return self


class ThumbnailBlueprint(TrackBBaseModel):
    """High-contrast 16:9 thumbnail design specification."""

    concept_name: str = Field(..., min_length=1, max_length=120)
    focal_subject: str = Field(..., min_length=1, max_length=200)
    contrast_scheme: str = Field(..., min_length=1, max_length=120)
    overlay_text: str = Field(..., min_length=1, max_length=80)

    @field_validator("concept_name", "focal_subject", "contrast_scheme")
    @classmethod
    def _validate_non_empty(cls, value: str, info: Any) -> str:
        return _require_non_empty_text(value, info.field_name)

    @field_validator("overlay_text")
    @classmethod
    def _validate_overlay_words(cls, value: str) -> str:
        text = _require_non_empty_text(value, "overlay_text")
        word_count = len(text.strip().split())
        if word_count < 1 or word_count > 4:
            raise ValueError(
                f"ThumbnailBlueprint overlay_text must contain 1 to 4 words, got {word_count}"
            )
        return text


class YouTubeChapterMark(TrackBBaseModel):
    """Synchronized YouTube description chapter timestamp entry."""

    timestamp_mmss: str = Field(..., pattern=_MMSS_RE)
    start_sec: int = Field(..., ge=0)
    title: str = Field(..., min_length=1, max_length=100)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        return _require_non_empty_text(value, "title")

    @model_validator(mode="after")
    def _validate_timestamp_consistency(self) -> YouTubeChapterMark:
        mm_str, ss_str = self.timestamp_mmss.split(":")
        minutes = int(mm_str)
        seconds = int(ss_str)
        if seconds >= 60:
            raise ValueError(
                f"Invalid seconds in timestamp_mmss {self.timestamp_mmss!r}: must be < 60"
            )
        computed_sec = minutes * 60 + seconds
        if computed_sec != self.start_sec:
            raise ValueError(
                f"timestamp_mmss ({self.timestamp_mmss!r} = {computed_sec}s) does not match "
                f"start_sec ({self.start_sec}s)"
            )
        return self


class PackagingKit(TrackBBaseModel):
    """Stage 6 YouTube CTR packaging metadata and alignment gate."""

    titles: list[str] = Field(..., min_length=5, max_length=5)
    thumbnail_blueprints: list[ThumbnailBlueprint] = Field(
        ..., min_length=3, max_length=3
    )
    first_5s_alignment_verdict: bool
    youtube_description: str = Field(..., min_length=1)
    youtube_chapters: list[YouTubeChapterMark] = Field(..., min_length=1)

    @field_validator("titles")
    @classmethod
    def _validate_titles(cls, value: list[str]) -> list[str]:
        if len(value) != 5:
            raise ValueError(f"PackagingKit must include exactly 5 titles, got {len(value)}")
        for idx, title in enumerate(value):
            _require_non_empty_text(title, f"titles[{idx}]")
        return value

    @field_validator("youtube_description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        return _require_non_empty_text(value, "youtube_description")

    @model_validator(mode="after")
    def _validate_chapters(self) -> PackagingKit:
        if len(self.thumbnail_blueprints) != 3:
            raise ValueError(
                f"PackagingKit must include exactly 3 thumbnail_blueprints, "
                f"got {len(self.thumbnail_blueprints)}"
            )
        if self.youtube_chapters[0].start_sec != 0:
            raise ValueError(
                f"First YouTube chapter must start at 0s (00:00), "
                f"got {self.youtube_chapters[0].start_sec}s"
            )
        for idx in range(1, len(self.youtube_chapters)):
            prev_sec = self.youtube_chapters[idx - 1].start_sec
            curr_sec = self.youtube_chapters[idx].start_sec
            if curr_sec <= prev_sec:
                raise ValueError(
                    f"YouTube chapters must have strictly increasing start_sec: "
                    f"{curr_sec} <= {prev_sec} at index {idx}"
                )
        return self


__all__ = [
    "ALL_VISUAL_COMPONENTS",
    "BANNED_AI_CLICHES",
    "ChannelColorPalette",
    "ChannelProfileConfig",
    "ChannelVisualDNAType",
    "ChapterOutline",
    "ChapterScript",
    "DOCUMENTARY_8_12M_MAX_SEC",
    "DOCUMENTARY_8_12M_MIN_SEC",
    "EXPANSION_VISUAL_COMPONENTS",
    "EmotionToneType",
    "LEGACY_COMPONENT_ALIASES",
    "MVP_VISUAL_COMPONENTS",
    "NarrativeAST",
    "PackagingKit",
    "QuantizedChapterTimeline",
    "QuantizedSceneTiming",
    "SCHEMA_VERSION",
    "SceneBeat",
    "SfxCueType",
    "ThumbnailBlueprint",
    "TrackBBaseModel",
    "TrackBJobConfig",
    "VAULT_PASSPHRASE_MIN_LENGTH",
    "VisualComponentType",
    "VisualIR",
    "VisualSceneNode",
    "WordTimestamp",
    "YouTubeChapterMark",
    "find_banned_cliches",
    "normalize_visual_component_name",
    "validate_documentary_duration_sec",
]
