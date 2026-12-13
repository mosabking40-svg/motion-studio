"""Stage 4 Pass-4 Visual Director, Bounded Lint Auto-Repair & Dry-Run Storyboard.

Compiles grounded ChapterScripts + T3 QuantizedChapterTimelines into a frozen,
lint-validated VisualIR JSON:
- Locks every start_frame and duration_frames strictly to T3 Quantizer output
  (LLM draft schema uses extra='forbid' and never supplies timing math).
- Enforces ColdOpenHook on Scene 1 matching NarrativeAST.first_5s_promise_hook.
- Resolves copyright-safe 16:9 media or procedural SVG fallbacks via TrackBMediaResolver.
- Caches per-chapter visual plans in ContentAddressedCache via SHA-256 keys.
- Computes deterministic Remotion chapter shard keys via build_shard_cache_key().
- Runs Fail-Fast Static Linter ([INV-07]) with at most 1 bounded repair pass.
- Exports self-contained dark-mode storyboard_preview.html + storyboard_manifest.json.
"""

from __future__ import annotations

import argparse
import html
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any, Literal, Sequence

from pydantic import Field, field_validator, model_validator

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import (
    DEFAULT_CACHE_ROOT,
    ContentAddressedCache,
    build_shard_cache_key,
    build_stage_cache_key,
    sha256_data,
    sha256_file,
)
from track_b.channel_loader import (
    channel_cache_signature,
    format_channel_prompt_block,
)
from track_b.linter import (
    ANTI_REPETITION_WINDOW,
    COMPONENT_TEXT_BUDGETS,
    DEFAULT_COMPONENT_TEXT_BUDGET,
    HOOK_WINDOW_SEC,
    MAX_CARD_WORDS,
    MAX_CONSECUTIVE_IDENTICAL_COMPONENTS,
    MAX_HOOK_SHOT_SEC,
    MAX_LIST_ITEMS,
    MAX_STATIC_NON_BREATHER_SEC,
    MILLERS_LAW_LIST_KEYS,
    MIN_SCENE_FRAMES,
    NON_DISPLAY_PAYLOAD_KEYS,
    LintReport,
    StaticLintError,
    assert_visual_ir_valid,
    count_card_words,
    estimate_wrapped_lines,
    lint_visual_ir,
)
from track_b.llm_client import TrackBLLMClient
from track_b.media_track_b import TrackBMediaResolver
from track_b.schemas import (
    BANNED_AI_CLICHES,
    EXPANSION_VISUAL_COMPONENTS,
    MVP_VISUAL_COMPONENTS,
    SCHEMA_VERSION,
    ChannelVisualDNAType,
    ChapterScript,
    EmotionToneType,
    NarrativeAST,
    QuantizedChapterTimeline,
    TrackBBaseModel,
    TrackBJobConfig,
    VisualComponentType,
    VisualIR,
    VisualSceneNode,
    normalize_visual_component_name,
)
from track_b.template_catalog import (
    CHANNEL_VISUAL_DNA_PRESETS,
    TEMPLATE_CATALOG,
    TEMPLATE_LIST,
    TemplateSpec,
    resolve_channel_visual_dna,
    select_semantic_psychology_template,
)
from track_b.vault_reader import load_failover_credentials, scrub_text
from track_b.visual_media_matcher import sanitize_concrete_image_query
from engine.core.technique_router import route_scene_technique
from engine.guards.asset_guard import contains_banned_placeholder, inspect_image_asset

VISUAL_DIRECTOR_PROMPT_VERSION = "track-b-visual-director-v1.1"
_BANNED_CLICHES_TEXT = ", ".join(f'"{phrase}"' for phrase in BANNED_AI_CLICHES)

_VISUAL_SYSTEM_PROMPT = (
    "You are the Lead 16:9 Motion Graphics Director for a crisp English editorial documentary. "
    "Output strictly valid JSON matching ChapterVisualPlanDraft with top-level keys "
    "'chapter_index' and 'scenes'. Each scene object in 'scenes' MUST use the exact keys "
    "'scene_id', 'component', 'headline', 'subtext', 'data_payload', 'media_query', "
    "'book_title', 'book_author', 'fallback_motif', and 'pattern_interrupt'. "
    "Design strictly for native 16:9 (1920x1080) dark editorial layouts—never vertical/9:16 cards. "
    "NEVER include start_frame or duration_frames; timing is locked deterministically by audio quantization. "
    "Never use banned AI clichés: " + _BANNED_CLICHES_TEXT + "."
)


def _promote_scene_key_alias(
    payload: dict[str, Any], target: str, aliases: tuple[str, ...]
) -> None:
    """Promote the first present alias into target and strip it when target is missing/None."""
    if target not in payload or payload.get(target) is None:
        for alias in aliases:
            if alias in payload and payload[alias] is not None:
                payload[target] = payload.pop(alias)
                return
        for alias in aliases:
            if alias in payload:
                payload[target] = payload.pop(alias)
                return


class EpisodeVisualWorld(TrackBBaseModel):
    """Cohesive episode visual world anchoring every concrete media query."""

    setting: str = "dark investigative dossier room"
    concrete_motifs: list[str] = Field(default_factory=list)
    forbidden_motifs: list[str] = Field(default_factory=list)


class SceneVisualPlanItem(TrackBBaseModel):
    """LLM-authored creative/visual plan for one scene (frame math strictly forbidden)."""

    scene_id: str = Field(..., min_length=1, max_length=80)
    component: VisualComponentType
    headline: str = Field(..., min_length=1)
    subtext: str = ""
    data_payload: dict[str, Any] = Field(default_factory=dict)
    media_query: str | None = None
    visual_mode: Literal["photo", "archival_person", "graphic_only"] | None = None
    image_query: str | None = None
    entity_name: str | None = None
    book_title: str | None = None
    book_author: str | None = None
    fallback_motif: str = Field(default="grid_radar", min_length=1)
    pattern_interrupt: bool = False
    max_headline_chars: int = Field(default=68, ge=1, le=120)
    max_subtext_chars: int = Field(default=140, ge=0, le=200)
    technique_id: str | None = None
    confidence_score: float | None = Field(default=None, ge=0.0, le=1.0)
    selection_reason: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _normalize_llm_key_aliases(cls, data: Any) -> Any:
        """Normalize common LLM scene key aliases before strict extra='forbid' validation."""
        if not isinstance(data, dict):
            return data
        normalized = dict(data)
        _promote_scene_key_alias(normalized, "scene_id", ("id", "sceneId"))
        _promote_scene_key_alias(
            normalized,
            "component",
            ("visual_component", "component_name", "component_type", "type"),
        )
        if not normalized.get("image_query") and normalized.get("media_query"):
            normalized["image_query"] = normalized["media_query"]
        elif normalized.get("image_query") and not normalized.get("media_query"):
            normalized["media_query"] = normalized["image_query"]
        return normalized

    @field_validator("component", mode="before")
    @classmethod
    def _coerce_legacy_component(cls, value: Any) -> Any:
        if isinstance(value, str):
            return normalize_visual_component_name(value)
        return value


class ChapterVisualPlanDraft(TrackBBaseModel):
    """LLM-authored Pass-4 visual plan for a single ChapterScript."""

    chapter_index: int = Field(..., ge=0)
    episode_visual_world: EpisodeVisualWorld | dict[str, Any] | None = None
    scenes: list[SceneVisualPlanItem] = Field(..., min_length=1)


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_json(dest: Path, data: Any) -> None:
    payload = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    _atomic_write_bytes(dest, payload)


def _format_timecode(frame_idx: int, fps: int = 30) -> str:
    safe_fps = max(1, int(fps))
    total_sec, rem_frames = divmod(max(0, int(frame_idx)), safe_fps)
    mins, secs = divmod(total_sec, 60)
    return f"{mins:02d}:{secs:02d}.{rem_frames:02d}"


def _validate_chapter_plan_draft(
    draft: ChapterVisualPlanDraft,
    *,
    chapter: ChapterScript,
    mvp_only: bool,
    is_first_chapter: bool,
) -> None:
    if draft.chapter_index != chapter.chapter_index:
        raise ValueError(
            f"Draft chapter_index ({draft.chapter_index}) != expected ({chapter.chapter_index})"
        )

    expected_ids = [beat.scene_id for beat in chapter.beats]
    actual_ids = [item.scene_id for item in draft.scenes]
    if actual_ids != expected_ids:
        raise ValueError(
            f"Draft scene_ids {actual_ids!r} do not match ChapterScript beats {expected_ids!r}"
        )

    if is_first_chapter and draft.scenes[0].component != "KineticTitleCard":
        raise ValueError(
            f"Scene 1 ({draft.scenes[0].scene_id!r}) must use component='KineticTitleCard', "
            f"got {draft.scenes[0].component!r}"
        )

    allowed_components = (
        MVP_VISUAL_COMPONENTS
        if mvp_only
        else (MVP_VISUAL_COMPONENTS + EXPANSION_VISUAL_COMPONENTS)
    )
    for item in draft.scenes:
        if item.component not in allowed_components:
            raise ValueError(
                f"Scene {item.scene_id!r} selected disallowed component {item.component!r} "
                f"(mvp_only={mvp_only})"
            )
        if not item.headline.strip():
            raise ValueError(f"Scene {item.scene_id!r} headline cannot be empty")
        if len(item.headline) > item.max_headline_chars:
            raise ValueError(
                f"Scene {item.scene_id!r} headline length ({len(item.headline)}) > "
                f"max_headline_chars ({item.max_headline_chars})"
            )
        if len(item.subtext) > item.max_subtext_chars:
            raise ValueError(
                f"Scene {item.scene_id!r} subtext length ({len(item.subtext)}) > "
                f"max_subtext_chars ({item.max_subtext_chars})"
            )


def _build_visual_prompt(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    chapter: ChapterScript,
    timeline: QuantizedChapterTimeline,
    *,
    mvp_only: bool,
    is_first_chapter: bool,
    repair_feedback: str | None = None,
) -> str:
    allowed = MVP_VISUAL_COMPONENTS if mvp_only else (MVP_VISUAL_COMPONENTS + EXPANSION_VISUAL_COMPONENTS)
    timing_by_id = {s.scene_id: s for s in timeline.scenes}

    beat_specs = []
    for idx, beat in enumerate(chapter.beats):
        t = timing_by_id.get(beat.scene_id)
        dur_frames = t.duration_frames if t else 120
        dur_sec = round(dur_frames / float(config.fps), 2)
        beat_specs.append(
            {
                "order": idx,
                "scene_id": beat.scene_id,
                "duration_sec_locked": dur_sec,
                "narration_text": beat.narration_text,
                "claims_grounded": beat.claims_grounded,
            }
        )

    channel_block = format_channel_prompt_block(config)
    prompt_parts = [
        f"Compile Pass-4 ChapterVisualPlanDraft JSON for Chapter {chapter.chapter_index}: {chapter.title!r}.",
        f"Episode topic: {config.topic}",
        f"First 5s promise hook: {ast.first_5s_promise_hook}",
        f"Allowed components ({'MVP-only' if mvp_only else 'Full 14-Component Broadcast Library'}): {', '.join(allowed)}",
    ]
    if channel_block:
        prompt_parts.append(channel_block.strip())
    prompt_parts.extend([
        f"Beats (audio-locked durations in seconds):\n{json.dumps(beat_specs, ensure_ascii=False, indent=2)}",
        "",
        "Strict Director Rules:",
        (
            f"1. Output top-level JSON keys 'chapter_index' ({chapter.chapter_index}), 'episode_visual_world' "
            "({'setting': str, 'concrete_motifs': [3-5 filmable objects], 'forbidden_motifs': [off-topic items]}), and 'scenes'. "
            "Each scene object in 'scenes' MUST use exact keys 'scene_id' and 'component' "
            "(along with 'headline', 'subtext', 'data_payload', 'fallback_motif', 'pattern_interrupt', "
            "'visual_mode' ['photo'|'archival_person'|'graphic_only'], concrete 3-5 word 'image_query'/'media_query' "
            "grounded in episode_visual_world [forbidding abstract phrases like 'silent danger', 'mental trap', 'unspoken decision'], "
            "and optional 'entity_name', 'book_title', 'book_author'). "
            "Use 'archival_person' for real named people/historical events/university experiments, and 'graphic_only' for pure VS comparisons, 1-2-3 steps, book mockups, and maxims. "
            'Use EXACT keys "scene_id" and "component" for every scene. '
            'NEVER use "id", "sceneId", "visual_component", "component_name", or "type". '
            "Preserve exact scene_id order from Beats. NEVER emit start_frame or duration_frames."
        ),
        "Required JSON shape snippet:",
        (
            f'{{"chapter_index": {chapter.chapter_index}, "scenes": ['
            '{"scene_id": "ch01_sc01", "component": "KineticTitleCard", '
            '"headline": "...", "subtext": "...", "data_payload": {"promise_label": "..."}, '
            '"fallback_motif": "grid_radar", "pattern_interrupt": false}]}}'
        ),
        "2. Keep headlines crisp (<= 55 chars, max 2 wrapped lines) and subtext <= 110 chars.",
        "3. Never repeat the same component > 2 times consecutively; use varied components across chapters.",
        "4. Mark pattern_interrupt=true at least every 45-60 seconds across long chapters.",
        "5. Required data_payload keys by component:",
        "   - KineticTitleCard: {'promise_label': str}",
        "   - SplitComparison: {'left_title': str, 'right_title': str, 'left_points': [str, ...], 'right_points': [str, ...]}",
        "   - AnimatedStatCounter: {'value': number, 'unit': str, 'prefix': str, 'label': str, 'context': str}",
        "   - TimelineFlow: {'events': [{'year': str, 'label': str, 'detail': str}, ...] (>=2 events)}",
        "   - MindMapDiagram: {'center_node': str, 'branches': [{'label': str, 'detail': str}, ...] (>=2 branches)}",
        "   - QuoteSpotlight: {'quote_text': str, 'attribution': str, 'emphasis_words': [str, ...]}",
        "   - DataBarChart: {'series': [{'label': str, 'value': number}, ...] (>=2 points), 'unit': str}",
        "   - LineTrendGraph: {'points': [{'label': str, 'value': number}, ...] (>=3 points), 'unit': str}",
        "   - HighlightedDocument: {'excerpt': str, 'highlight_phrases': [str, ...], 'source_title': str, 'author': str} (+ optional top-level book_title & book_author)",
        "   - ProcessSteps: {'steps': [{'title': str, 'detail': str}, ...] (>=2 steps)}",
        "   - ContrastCallout: {'myth': str, 'reality': str, 'takeaway': str}",
        "   - ChapterDivider: {'chapter_number': int|str, 'chapter_title': str, 'open_loop': str}",
        "   - FocusChecklist: {'items': [{'text': str, 'checked': bool}, ...] (>=2 items)}",
        "   - SummaryTakeawayCard: {'takeaways': [str, ...] (>=2 takeaways), 'action_prompt': str}",
        "6. Provide non-empty fallback_motif (grid_radar, balance_scale, compound_curve, dossier_frame, or book_emblem) and optional landscape media_query.",
        "7. Zero banned AI clichés: " + _BANNED_CLICHES_TEXT + ".",
    ])
    if is_first_chapter:
        prompt_parts.append(
            f"8. MANDATORY: Scene 0 (scene_id={chapter.beats[0].scene_id!r}) MUST use exact key component='KineticTitleCard' directly visualizing {ast.first_5s_promise_hook!r}."
        )
    if repair_feedback:
        prompt_parts.extend(
            [
                "",
                "STATIC LINTER REPAIR REQUIRED — fix ALL listed issues cleanly:",
                repair_feedback,
            ]
        )
    prompt_parts.append(
        "\nReturn ONLY valid JSON matching ChapterVisualPlanDraft using exact keys 'chapter_index', 'scenes', 'scene_id', and 'component'."
    )
    return "\n".join(prompt_parts)


def _normalize_asset_ref(asset_ref: str | None, base_dir: Path | None) -> str | None:
    if not asset_ref:
        return None
    ref_path = Path(asset_ref)
    if base_dir is not None:
        try:
            return ref_path.resolve().relative_to(base_dir.resolve()).as_posix()
        except ValueError:
            pass
    return ref_path.as_posix()


def compile_chapter_visuals(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    chapter: ChapterScript,
    timeline: QuantizedChapterTimeline,
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    media_resolver: TrackBMediaResolver,
    mvp_only: bool,
    is_first_chapter: bool,
    *,
    _start_frame_offset: int = 0,
    _assets_base_dir: Path | None = None,
    _repair_feedback: str | None = None,
    _bypass_cache: bool = False,
    _stats: dict[str, int] | None = None,
) -> list[VisualSceneNode]:
    """Compile one ChapterScript + QuantizedChapterTimeline into locked VisualSceneNodes."""
    if chapter.chapter_index != timeline.chapter_index:
        raise ValueError(
            f"ChapterScript index ({chapter.chapter_index}) != QuantizedChapterTimeline index ({timeline.chapter_index})"
        )

    timing_by_id = {scene.scene_id: scene for scene in timeline.scenes}
    missing_beats = [b.scene_id for b in chapter.beats if b.scene_id not in timing_by_id]
    if missing_beats:
        raise ValueError(
            f"QuantizedChapterTimeline missing scene timing(s) for chapter {chapter.chapter_index}: {missing_beats}"
        )

    chapter_hash = sha256_data(chapter.model_dump(mode="json"))
    timeline_sig = [
        {
            "scene_id": s.scene_id,
            "start_frame": s.start_frame,
            "duration_frames": s.duration_frames,
            "audio_sha256": s.audio_sha256,
        }
        for s in timeline.scenes
    ]
    cache_payload: dict[str, Any] = {
        "prompt_version": VISUAL_DIRECTOR_PROMPT_VERSION,
        "episode_slug": config.episode_slug,
        "chapter_index": chapter.chapter_index,
        "chapter_sha256": chapter_hash,
        "timeline_signature": timeline_sig,
        "mvp_only": bool(mvp_only),
        "is_first_chapter": bool(is_first_chapter),
    }
    ch_sig = channel_cache_signature(config)
    if ch_sig is not None:
        cache_payload["channel_context"] = ch_sig
    cache_key = build_stage_cache_key("visual_chapter", cache_payload)

    draft: ChapterVisualPlanDraft | None = None
    if not _bypass_cache:
        cached = cache.get_json(cache_key)
        if cached is not None:
            try:
                candidate = ChapterVisualPlanDraft.model_validate(cached)
                _validate_chapter_plan_draft(
                    candidate,
                    chapter=chapter,
                    mvp_only=mvp_only,
                    is_first_chapter=is_first_chapter,
                )
                draft = candidate
                if _stats is not None:
                    _stats["hits"] = _stats.get("hits", 0) + 1
            except Exception:
                draft = None

    if draft is None:
        if _stats is not None and not _bypass_cache:
            _stats["misses"] = _stats.get("misses", 0) + 1
        user_prompt = _build_visual_prompt(
            config,
            ast,
            chapter,
            timeline,
            mvp_only=mvp_only,
            is_first_chapter=is_first_chapter,
            repair_feedback=_repair_feedback,
        )
        draft = llm.generate_structured(
            _VISUAL_SYSTEM_PROMPT,
            user_prompt,
            ChapterVisualPlanDraft,
            max_schema_repairs=config.max_schema_repairs,
            validator_fn=lambda parsed: _validate_chapter_plan_draft(
                parsed,
                chapter=chapter,
                mvp_only=mvp_only,
                is_first_chapter=is_first_chapter,
            ),
        )
        _validate_chapter_plan_draft(
            draft,
            chapter=chapter,
            mvp_only=mvp_only,
            is_first_chapter=is_first_chapter,
        )
        cache.put_json(
            cache_key,
            draft.model_dump(mode="json"),
            metadata={
                "stage": "visual_chapter",
                "episode_slug": config.episode_slug,
                "chapter_index": chapter.chapter_index,
            },
        )

    plan_by_id = {item.scene_id: item for item in draft.scenes}
    episode_visual_world = (
        draft.episode_visual_world.model_dump(mode="json")
        if isinstance(draft.episode_visual_world, EpisodeVisualWorld)
        else (draft.episode_visual_world if isinstance(draft.episode_visual_world, dict) else {})
    )

    # Shift local-zero timelines seamlessly onto global frame cursor when multi-chapter timelines start at 0
    tl_first_start = timeline.scenes[0].start_frame
    shift_offset = _start_frame_offset if (tl_first_start == 0 and _start_frame_offset > 0) else 0

    batched_assets_by_scene: dict[str, dict[str, Any]] | None = None
    batch_fn = getattr(media_resolver, "resolve_episode_assets", None)
    if callable(batch_fn):
        batch_scene_inputs: list[dict[str, Any]] = []
        for beat in chapter.beats:
            plan = plan_by_id[beat.scene_id]
            raw_q = plan.image_query or plan.media_query
            clean_q = (
                sanitize_concrete_image_query(raw_q, episode_visual_world)
                if raw_q and plan.visual_mode != "graphic_only"
                else raw_q
            )
            batch_scene_inputs.append(
                {
                    "scene_id": beat.scene_id,
                    "component": plan.component,
                    "visual_mode": plan.visual_mode,
                    "image_query": clean_q,
                    "media_query": clean_q,
                    "entity_name": plan.entity_name,
                    "book_title": plan.book_title,
                    "book_author": plan.book_author,
                    "fallback_motif": plan.fallback_motif,
                    "headline": plan.headline,
                    "narration": beat.narration_text,
                }
            )
        gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
        batched_assets_by_scene = batch_fn(
            scenes=batch_scene_inputs,
            episode_visual_world=episode_visual_world,
            gemini_key=gemini_key,
        )

    nodes: list[VisualSceneNode] = []
    is_first_chapter = chapter.chapter_index == 1
    for scene_idx, beat in enumerate(chapter.beats):
        t_scene = timing_by_id[beat.scene_id]
        plan = plan_by_id[beat.scene_id]

        raw_q = plan.image_query or plan.media_query
        effective_q = (
            sanitize_concrete_image_query(raw_q, episode_visual_world)
            if raw_q and plan.visual_mode != "graphic_only"
            else raw_q
        )

        if batched_assets_by_scene is not None and beat.scene_id in batched_assets_by_scene:
            asset_meta = batched_assets_by_scene[beat.scene_id]
        else:
            asset_meta = media_resolver.resolve_scene_asset(
                scene_id=beat.scene_id,
                query=effective_q,
                component=plan.component,
                fallback_motif=plan.fallback_motif,
                book_title=plan.book_title,
                book_author=plan.book_author,
            )
        asset_ref = _normalize_asset_ref(asset_meta.get("asset_ref"), _assets_base_dir)
        is_fallback_asset = bool(asset_meta.get("is_fallback"))

        payload = dict(plan.data_payload or {})
        if isinstance(asset_meta.get("focal_point"), dict) and "focalPoint" not in payload:
            payload["focalPoint"] = asset_meta["focal_point"]

        # Deterministic AssetGuard check on local raster assets + smart OpenCV face focalPoint
        asset_guard_passed: bool | None = None
        has_real_image = bool(asset_ref and not is_fallback_asset and not str(asset_ref).lower().endswith(".svg"))
        banned_hit = contains_banned_placeholder(asset_ref, plan.fallback_motif)
        if banned_hit is not None:
            asset_ref = None
            has_real_image = False
            asset_guard_passed = False
        elif has_real_image and asset_meta.get("asset_ref"):
            raw_disk_path = Path(str(asset_meta["asset_ref"]))
            if raw_disk_path.is_file():
                try:
                    guard_res = inspect_image_asset(
                        raw_disk_path,
                        is_frame_zero=(scene_idx == 0 and is_first_chapter),
                        alt_or_metadata_text=f"{plan.headline} {plan.subtext}",
                    )
                    asset_guard_passed = guard_res.passed
                    if not guard_res.passed:
                        asset_ref = None
                        has_real_image = False
                        payload.pop("focalPoint", None)
                    elif guard_res.focal_point is not None:
                        payload["focalPoint"] = guard_res.focal_point
                except Exception:
                    asset_guard_passed = True

        lang_val = (
            str(getattr(config.channel_profile, "language", "") or "en").strip().lower()
            if config.channel_profile is not None
            else "en"
        )
        blueprint_id = "athar_youtube_ar" if lang_val == "ar" else "documentary_longform_en"
        has_face = isinstance(payload.get("focalPoint"), dict) or (plan.visual_mode == "archival_person")
        route_res = route_scene_technique(
            scene_text=f"{beat.narration_text} {plan.subtext}",
            headline=plan.headline,
            visual_prompt=str(effective_q or ""),
            component=plan.component,
            blueprint_id=blueprint_id,
            scene_index=scene_idx,
            is_frame_zero=(scene_idx == 0 and is_first_chapter),
            has_image_candidate=has_real_image,
            asset_guard_passed=asset_guard_passed,
            has_face=has_face,
            entity_name=str(plan.entity_name or ""),
            book_title=str(plan.book_title or ""),
            preferred_technique_id=plan.technique_id,
            explicit_confidence=plan.confidence_score,
        )
        if route_res.cleared_image_ref and has_real_image:
            asset_ref = None
            payload.pop("focalPoint", None)

        if (
            plan.component in ("QuoteSpotlight", "KineticTitleCard")
            and t_scene.word_timings
            and "word_timings" not in payload
        ):
            payload["word_timings"] = [
                wt.model_dump(mode="json") for wt in t_scene.word_timings
            ]

        node = VisualSceneNode(
            scene_id=beat.scene_id,
            chapter_index=chapter.chapter_index,
            component=plan.component,
            start_frame=t_scene.start_frame + shift_offset,
            duration_frames=t_scene.duration_frames,
            headline=plan.headline,
            subtext=plan.subtext,
            data_payload=payload,
            asset_ref=asset_ref,
            fallback_motif=plan.fallback_motif,
            pattern_interrupt=plan.pattern_interrupt,
            max_headline_chars=plan.max_headline_chars,
            max_subtext_chars=plan.max_subtext_chars,
            technique_id=route_res.technique_id,
            confidence_score=route_res.confidence_score,
            selection_reason=route_res.selection_reason,
        )
        nodes.append(node)

    return nodes


def export_dry_run_storyboard(
    visual_ir: VisualIR,
    out_dir: Path | str,
) -> tuple[Path, Path]:
    """Export storyboard_manifest.json and self-contained dark-mode storyboard_preview.html."""
    workspace = Path(out_dir)
    workspace.mkdir(parents=True, exist_ok=True)
    fps = visual_ir.config.fps

    manifest_scenes: list[dict[str, Any]] = []
    cards_html: list[str] = []

    for idx, scene in enumerate(visual_ir.scenes):
        end_frame = scene.start_frame + scene.duration_frames
        tc_start = _format_timecode(scene.start_frame, fps)
        tc_end = _format_timecode(end_frame, fps)

        # Keep storyboard JSON preview concise by summarizing word_timings list length
        preview_payload = dict(scene.data_payload or {})
        if isinstance(preview_payload.get("word_timings"), list):
            preview_payload["word_timings"] = (
                f"[{len(preview_payload['word_timings'])} quantized words]"
            )

        manifest_entry = {
            "index": idx + 1,
            "scene_id": scene.scene_id,
            "chapter_index": scene.chapter_index,
            "component": scene.component,
            "template_id": scene.template_id,
            "emotion_tone": scene.emotion_tone,
            "is_story_moment": scene.is_story_moment,
            "is_breather": scene.is_breather,
            "channel_visual_dna": scene.channel_visual_dna,
            "start_frame": scene.start_frame,
            "duration_frames": scene.duration_frames,
            "end_frame": end_frame,
            "timecode_start": tc_start,
            "timecode_end": tc_end,
            "pattern_interrupt": scene.pattern_interrupt,
            "headline": scene.headline,
            "subtext": scene.subtext,
            "fallback_motif": scene.fallback_motif,
            "asset_ref": scene.asset_ref,
            "data_payload": preview_payload,
        }
        manifest_scenes.append(manifest_entry)

        asset_preview_html = '<div class="asset-placeholder">NO ASSET (MOTIF ONLY)</div>'
        if scene.asset_ref:
            ref_path = Path(scene.asset_ref)
            resolved = ref_path if ref_path.is_absolute() else (workspace / ref_path)
            if resolved.is_file() and resolved.suffix.lower() == ".svg":
                try:
                    svg_inline = resolved.read_text(encoding="utf-8", errors="replace")
                    asset_preview_html = f'<div class="svg-thumb">{svg_inline}</div>'
                except OSError:
                    asset_preview_html = f'<div class="asset-placeholder">{html.escape(scene.asset_ref)}</div>'
            else:
                safe_src = html.escape(scene.asset_ref)
                asset_preview_html = f'<img class="img-thumb" src="{safe_src}" alt="{html.escape(scene.scene_id)}"/>'

        interrupt_badge = (
            '<span class="badge badge-interrupt">PATTERN INTERRUPT</span>'
            if scene.pattern_interrupt
            else ""
        )
        payload_pretty = html.escape(json.dumps(preview_payload, indent=2, ensure_ascii=False))
        subtext_html = (
            f'<p class="subtext">{html.escape(scene.subtext)}</p>'
            if scene.subtext.strip()
            else ""
        )

        cards_html.append(
            f'<article class="card">\n'
            f'  <div class="meta-row">\n'
            f'    <span class="tc">{tc_start} – {tc_end}</span>\n'
            f'    <span class="frames">f{scene.start_frame}..{end_frame} ({scene.duration_frames}f)</span>\n'
            f'    <span class="badge badge-comp">{html.escape(scene.component)}</span>\n'
            f'    {interrupt_badge}\n'
            f'  </div>\n'
            f'  <div class="preview-box">{asset_preview_html}</div>\n'
            f'  <h3>{html.escape(scene.headline)}</h3>\n'
            f'  {subtext_html}\n'
            f'  <div class="motif">Scene <code>{html.escape(scene.scene_id)}</code> · Ch {scene.chapter_index} · Motif: <code>{html.escape(scene.fallback_motif)}</code></div>\n'
            f'  <pre class="payload">{payload_pretty}</pre>\n'
            f'</article>'
        )

    manifest_path = workspace / "storyboard_manifest.json"
    manifest_payload: dict[str, Any] = {
        "schema_version": visual_ir.schema_version,
        "episode_slug": visual_ir.episode_slug,
        "topic": visual_ir.config.topic,
        "fps": fps,
        "total_frames": visual_ir.total_frames,
        "total_duration_sec": round(visual_ir.total_frames / float(fps), 3),
        "scene_count": len(manifest_scenes),
        "scenes": manifest_scenes,
    }
    if visual_ir.channel_visual_dna is not None:
        manifest_payload["channel_visual_dna"] = visual_ir.channel_visual_dna
    _atomic_write_json(manifest_path, manifest_payload)

    total_tc = _format_timecode(visual_ir.total_frames, fps)
    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Track-B Dry-Run Storyboard — {html.escape(visual_ir.episode_slug)}</title>
  <style>
    :root {{ color-scheme: dark; }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0; padding: 32px; background: #0B0F17; color: #E2E8F0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }}
    header {{
      max-width: 1440px; margin: 0 auto 28px; padding-bottom: 20px;
      border-bottom: 1px solid #1E293B;
    }}
    h1 {{ margin: 0 0 8px; font-size: 24px; color: #F8FAFC; }}
    .summary {{ color: #94A3B8; font-size: 14px; }}
    .grid {{
      max-width: 1440px; margin: 0 auto;
      display: grid; grid-template-columns: repeat(auto-fill, minmax(400px, 1fr)); gap: 20px;
    }}
    .card {{
      background: #111827; border: 1px solid #1E293B; border-radius: 12px;
      padding: 16px; display: flex; flex-direction: column; gap: 10px;
    }}
    .meta-row {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12px; }}
    .tc {{ font-family: ui-monospace, monospace; color: #38BDF8; font-weight: 600; }}
    .frames {{ font-family: ui-monospace, monospace; color: #94A3B8; }}
    .badge {{
      padding: 2px 8px; border-radius: 999px; font-weight: 600; font-size: 11px;
    }}
    .badge-comp {{ background: #1E293B; color: #F8FAFC; border: 1px solid #334155; }}
    .badge-interrupt {{ background: #78350F; color: #FDE68A; border: 1px solid #F59E0B; }}
    .preview-box {{
      width: 100%; aspect-ratio: 16 / 9; background: #090D14;
      border: 1px solid #1E293B; border-radius: 8px; overflow: hidden;
      display: flex; align-items: center; justify-content: center;
    }}
    .svg-thumb, .svg-thumb svg, .img-thumb {{
      width: 100%; height: 100%; object-fit: cover; display: block;
    }}
    .asset-placeholder {{ color: #64748B; font-size: 12px; letter-spacing: 1px; }}
    h3 {{ margin: 4px 0 0; font-size: 17px; color: #F8FAFC; line-height: 1.3; }}
    .subtext {{ margin: 0; font-size: 13px; color: #CBD5E1; line-height: 1.4; }}
    .motif {{ font-size: 12px; color: #94A3B8; }}
    .payload {{
      margin: 0; padding: 10px; background: #090D14; border: 1px solid #1E293B;
      border-radius: 8px; font-size: 11px; color: #93C5FD;
      max-height: 140px; overflow: auto; white-space: pre-wrap;
    }}
  </style>
</head>
<body>
  <header>
    <h1>{html.escape(visual_ir.config.topic)}</h1>
    <div class="summary">
      Slug: <code>{html.escape(visual_ir.episode_slug)}</code> ·
      Duration: <strong>{total_tc}</strong> ({visual_ir.total_frames} frames @ {fps}fps) ·
      Scenes: <strong>{len(visual_ir.scenes)}</strong> ·
      Schema: <code>{html.escape(visual_ir.schema_version)}</code>
    </div>
  </header>
  <main class="grid">
    {"".join(cards_html)}
  </main>
</body>
</html>
"""
    html_path = workspace / "storyboard_preview.html"
    _atomic_write_bytes(html_path, html_doc.encode("utf-8"))
    return html_path, manifest_path


_STAT_TOKEN_RE = re.compile(
    r"(?:\b\d+\s+(?:in|out\s+of)\s+10\b|[$€£]?\d+(?:[.,]\d+)?%?(?:\s*[xX])?)"
)
_RATIO_10_RE = re.compile(r"\b(\d+)\s+(?:in|out\s+of)\s+10\b", re.IGNORECASE)
_EMPHASIS_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "that",
        "with",
        "from",
        "into",
        "why",
        "how",
        "what",
        "when",
        "where",
        "your",
        "this",
        "are",
        "was",
        "were",
        "have",
        "has",
        "more",
        "than",
        "about",
        "scene",
        "chapter",
    }
)


_LEADING_LIST_PREFIX_RE = re.compile(r"^\s*(?:\d+[.)]\s+|[-•*–—]\s+)")
_DANGLING_TRAILING_WORDS = frozenset(
    {
        "a", "an", "the", "of", "in", "on", "at", "to", "for", "by", "with",
        "from", "into", "onto", "upon", "and", "or", "but", "nor", "so", "yet",
        "as", "is", "are", "was", "were", "be", "that", "this", "these", "those",
        "their", "your", "our", "its", "his", "her",
    }
)
_DOWNWARD_POLARITY_RE = re.compile(
    r"\b(?:drop|drops|dropped|collapse|collapses|collapsed|crash|crashes|crashed|"
    r"decline|declines|declined|fall|falls|fell|falling|plummet|plummets|plummeted|"
    r"loss|losses|lose|shrink|shrinks|shrank|decay|decays|decayed|sink|sinks|sank|"
    r"erosion|erode|erodes)\b",
    re.IGNORECASE,
)
_UPWARD_POLARITY_RE = re.compile(
    r"\b(?:rise|rises|rose|rising|growth|grow|grows|grew|surge|surges|surged|"
    r"climb|climbs|climbed|gain|gains|gained|increase|increases|increased|"
    r"spike|spikes|spiked|boom|soar|soars)\b",
    re.IGNORECASE,
)
_INTERNAL_SCENE_ID_RE = re.compile(r"^(?:ch|chapter)\d+[_-]?sc\d+(?:[_-]?p\d+)?$", re.IGNORECASE)
_MYTH_LIMIT_PER_EPISODE = 2
_MYTH_MIN_SCENE_GAP = 12


def _strip_list_prefix(text: Any) -> str:
    return _LEADING_LIST_PREFIX_RE.sub("", " ".join(str(text or "").split())).strip()


def _norm_dedup_text(text: Any) -> str:
    return re.sub(r"[\s.,;:!?\"'«»—–-]+", " ", str(text or "").lower()).strip()


def _is_myth_reality_template(tpl: TemplateSpec | None) -> bool:
    if tpl is None:
        return False
    return ("myth" in tpl.archetype_id.lower()) or ("myth" in tpl.family.lower())


def _is_internal_label(text: Any) -> bool:
    clean = str(text or "").strip()
    if not clean:
        return False
    if _INTERNAL_SCENE_ID_RE.match(clean):
        return True
    compact = re.sub(r"[^A-Z0-9]", "", clean.upper())
    return compact in {
        "ACADEMICAUTHORITYDOSSIER",
        "BOOKREFERENCESTAGE",
        "MYTHREALITYSPLITWIPE",
        "MYTHVSREALITYSPLITWIPE",
        "ODOMETERSHOCKSTAT",
        "HORIZONTALTIMELINESWEEP",
        "CHECKLISTEVIDENCESHEET",
    }


def _fit_text_lines(text: str, max_cpl: int, max_lines: int, max_chars: int) -> str:
    clean = _strip_list_prefix(text)
    if not clean:
        return ""
    words = clean.split()
    while words:
        candidate = " ".join(words)
        if len(candidate) <= max_chars and estimate_wrapped_lines(candidate, max_cpl) <= max_lines:
            while len(words) > 1 and words[-1].lower().rstrip(".,;:!?\"'") in _DANGLING_TRAILING_WORDS:
                words.pop()
            return " ".join(words)
        words.pop()
    return clean[: max(1, max_chars)].strip()


def _clamp_millers_law_dict(payload: dict[str, Any]) -> dict[str, Any]:
    out = dict(payload)
    for key in MILLERS_LAW_LIST_KEYS:
        val = out.get(key)
        if isinstance(val, list) and len(val) > MAX_LIST_ITEMS:
            out[key] = list(val[:MAX_LIST_ITEMS])
    comparison = out.get("comparison")
    if isinstance(comparison, dict):
        comp_copy = dict(comparison)
        for comp_key in ("leftItems", "rightItems"):
            val = comp_copy.get(comp_key)
            if isinstance(val, list) and len(val) > MAX_LIST_ITEMS:
                comp_copy[comp_key] = list(val[:MAX_LIST_ITEMS])
        out["comparison"] = comp_copy
    return out


def _coerce_items_to_strings(raw_items: Any) -> list[str]:
    if not isinstance(raw_items, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw_items:
        text = ""
        if isinstance(item, str) and item.strip():
            text = _strip_list_prefix(item)
        elif isinstance(item, dict):
            title = _strip_list_prefix(item.get("title") or item.get("label") or item.get("text") or "")
            detail = _strip_list_prefix(item.get("detail") or "")
            if title and detail and _norm_dedup_text(title) != _norm_dedup_text(detail):
                text = f"{title}: {detail}"
            elif title or detail:
                text = title or detail
        norm = _norm_dedup_text(text)
        if text and norm not in seen:
            seen.add(norm)
            out.append(text)
        if len(out) >= MAX_LIST_ITEMS:
            break
    return out[:MAX_LIST_ITEMS]


def _extract_emphasis_keyword(scene: VisualSceneNode) -> str | None:
    if scene.emphasis_keyword and scene.emphasis_keyword.strip():
        return scene.emphasis_keyword.strip()
    stat_match = _STAT_TOKEN_RE.search(scene.headline)
    if stat_match:
        return stat_match.group(0).strip()
    words = [
        re.sub(r"[^\w$%.-]", "", w)
        for w in scene.headline.split()
    ]
    candidates = [
        w for w in words if len(w) >= 3 and w.lower() not in _EMPHASIS_STOPWORDS
    ]
    if candidates:
        return max(candidates, key=len)
    return words[-1] if words and words[-1] else None


def _extract_stat_value(scene: VisualSceneNode) -> str | None:
    dp = scene.data_payload or {}
    raw_val = dp.get("value") if "value" in dp else dp.get("target_value")
    if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool):
        prefix = str(dp.get("prefix") or "")
        unit = str(dp.get("unit") or "")
        num_str = str(int(raw_val)) if float(raw_val).is_integer() else f"{raw_val:g}"
        return f"{prefix}{num_str}{unit}"
    joined = f"{scene.headline} {scene.subtext}"
    ratio_m = _RATIO_10_RE.search(joined)
    if ratio_m:
        return f"{ratio_m.group(1)}/10"
    stat_m = _STAT_TOKEN_RE.search(joined)
    if stat_m:
        return stat_m.group(0).strip()
    return None


def _build_visual_payload(
    scene: VisualSceneNode,
    tpl: TemplateSpec,
    *,
    is_climax: bool = False,
    is_closing: bool = False,
) -> dict[str, Any]:
    dp = _clamp_millers_law_dict(scene.data_payload or {})
    existing_vp = _clamp_millers_law_dict(scene.visual_payload or {})

    headline_norm = _norm_dedup_text(scene.headline)
    items: list[str] = []
    for key in ("items", "takeaways", "steps", "branches", "nodes"):
        if key in dp:
            items = [
                it for it in _coerce_items_to_strings(dp.get(key))
                if _norm_dedup_text(it) != headline_norm
            ]
            if items:
                break
    if not items and ("left_points" in dp or "right_points" in dp):
        left_pts = _coerce_items_to_strings(dp.get("left_points"))
        right_pts = _coerce_items_to_strings(dp.get("right_points"))
        seen_lr: set[str] = set()
        merged_lr: list[str] = []
        for it in left_pts[:2] + right_pts[:2]:
            n = _norm_dedup_text(it)
            if n and n not in seen_lr and n != headline_norm:
                seen_lr.add(n)
                merged_lr.append(it)
        items = merged_lr[:MAX_LIST_ITEMS]

    comparison = None
    if any(k in dp for k in ("left_title", "right_title", "myth", "reality")):
        left_title = _strip_list_prefix(dp.get("left_title") or dp.get("myth") or scene.subtext or scene.headline)
        right_title = _strip_list_prefix(dp.get("right_title") or dp.get("reality") or dp.get("takeaway") or "")
        if _norm_dedup_text(right_title) == _norm_dedup_text(left_title):
            right_title = _strip_list_prefix(dp.get("takeaway") or "")
        left_items = _coerce_items_to_strings(dp.get("left_points"))
        right_items = _coerce_items_to_strings(dp.get("right_points"))
        left_norms = {_norm_dedup_text(x) for x in left_items} | {_norm_dedup_text(left_title)}
        right_items = [x for x in right_items if _norm_dedup_text(x) not in left_norms]
        if not left_items and left_title:
            left_items = [left_title]
        comparison = {
            "leftTitle": left_title,
            "leftItems": left_items[:MAX_LIST_ITEMS],
            "rightTitle": right_title,
            "rightItems": right_items[:MAX_LIST_ITEMS],
            "badge": "VS",
        }

    timeline = None
    if isinstance(dp.get("events"), list) and dp["events"]:
        tl_out = []
        raw_evs = dp["events"][:MAX_LIST_ITEMS]
        for idx, ev in enumerate(raw_evs):
            if isinstance(ev, dict):
                tl_out.append(
                    {
                        "date": str(ev.get("year") or ev.get("date") or ev.get("time") or f"T{idx + 1}").strip(),
                        "label": _strip_list_prefix(ev.get("label") or ev.get("title") or scene.headline),
                        "detail": _strip_list_prefix(ev.get("detail") or ""),
                        "highlighted": idx == len(raw_evs) - 1,
                    }
                )
        if tl_out:
            timeline = tl_out

    polarity_text = f"{scene.headline} {scene.subtext}"
    has_downward_cue = bool(_DOWNWARD_POLARITY_RE.search(polarity_text))
    has_upward_cue = bool(_UPWARD_POLARITY_RE.search(polarity_text)) and not has_downward_cue

    series = None
    raw_series = dp.get("series") if isinstance(dp.get("series"), list) else dp.get("points")
    if isinstance(raw_series, list) and raw_series:
        s_out = []
        for idx, pt in enumerate(raw_series):
            if isinstance(pt, dict) and isinstance(pt.get("value"), (int, float)):
                s_out.append(
                    {
                        "label": str(pt.get("label") or f"T{idx + 1}").strip(),
                        "value": pt["value"],
                        "alert": bool(pt.get("alert", idx == len(raw_series) - 1 and (is_climax or has_downward_cue))),
                    }
                )
            elif isinstance(pt, (int, float)) and not isinstance(pt, bool):
                s_out.append({"label": f"T{idx + 1}", "value": pt})
        if s_out:
            if has_downward_cue and s_out[-1]["value"] >= s_out[0]["value"]:
                desc_vals = sorted((p["value"] for p in s_out), reverse=True)
                s_out = [
                    {**p, "value": desc_vals[i], "alert": (i == len(s_out) - 1)}
                    for i, p in enumerate(s_out)
                ]
            elif has_upward_cue and s_out[-1]["value"] < s_out[0]["value"]:
                asc_vals = sorted(p["value"] for p in s_out)
                s_out = [{**p, "value": asc_vals[i], "alert": False} for i, p in enumerate(s_out)]
            series = s_out
    elif tpl.archetype_id == "CliffhangerCrashGraph":
        if has_downward_cue:
            series = [
                {"label": "T1", "value": 88},
                {"label": "T2", "value": 76},
                {"label": "T3", "value": 62},
                {"label": "T4", "value": 48},
                {"label": "T5", "value": 32},
                {"label": "DROP", "value": 14, "alert": True},
            ]
        elif has_upward_cue:
            series = [
                {"label": "T1", "value": 22},
                {"label": "T2", "value": 36},
                {"label": "T3", "value": 51},
                {"label": "T4", "value": 66},
                {"label": "T5", "value": 80},
                {"label": "PEAK", "value": 92, "alert": False},
            ]

    stat_val = _extract_stat_value(scene)
    stat_label = str(
        dp.get("metric_label") or dp.get("label") or scene.subtext or ""
    ).strip()
    if _norm_dedup_text(stat_label) == headline_norm:
        stat_label = ""
    raw_eyebrow = str(dp.get("promise_label") or dp.get("open_loop") or "").strip()
    eyebrow = "" if _is_internal_label(raw_eyebrow) else raw_eyebrow

    subheadline = "" if _norm_dedup_text(scene.subtext) == headline_norm else scene.subtext
    raw_body = str(
        dp.get("excerpt") or dp.get("takeaway") or dp.get("context") or subheadline or ""
    ).strip()
    body = "" if _norm_dedup_text(raw_body) == headline_norm else raw_body

    # Keep body <= MAX_CARD_WORDS so retention density stays clean
    if len(body.split()) > MAX_CARD_WORDS:
        body = _fit_text_lines(body, 52, 3, 200) or " ".join(body.split()[:MAX_CARD_WORDS])

    payload: dict[str, Any] = {
        "headline": scene.headline,
        "subheadline": subheadline,
        "body": body,
        "eyebrow": eyebrow,
        "emphasisWord": scene.emphasis_keyword,
        "chapterLabel": f"CHAPTER {scene.chapter_index:02d}",
        "caseNumber": "",
        "seed": scene.scene_id,
    }
    if stat_val:
        payload["statValue"] = stat_val
        payload["statLabel"] = stat_label
    focal_point = dp.get("focalPoint") or existing_vp.get("focalPoint")
    if isinstance(focal_point, dict) and "x" in focal_point and "y" in focal_point:
        payload["focalPoint"] = {
            "x": max(0, min(100, float(focal_point["x"]))),
            "y": max(0, min(100, float(focal_point["y"]))),
        }
    if items:
        payload["items"] = items[:MAX_LIST_ITEMS]
    if comparison:
        payload["comparison"] = comparison
    if timeline:
        payload["timeline"] = timeline
    if series:
        payload["series"] = series
    if dp.get("quote_text"):
        q = str(dp["quote_text"]).strip()
        if len(q.split()) > MAX_CARD_WORDS:
            q = " ".join(q.split()[:MAX_CARD_WORDS])
        payload["quote"] = q
    if dp.get("author") or dp.get("attribution"):
        payload["author"] = str(dp.get("author") or dp.get("attribution")).strip()
    if dp.get("book_title"):
        payload["bookTitle"] = str(dp["book_title"]).strip()
    if dp.get("source_title"):
        payload["sourceLabel"] = str(dp["source_title"]).strip()
    if tpl.archetype_id == "OpenLoopUnsolvedHook":
        payload["stampLabel"] = "UNSOLVED"
    elif tpl.archetype_id == "RedInkVerdictSlam":
        payload["stampLabel"] = "VERIFIED" if is_closing else "FATAL FLAW"
    elif tpl.archetype_id == "RedactedBarReveal":
        payload["redactedText"] = scene.emphasis_keyword or scene.headline
    elif tpl.archetype_id == "TeaserNextChapterCard" and dp.get("open_loop"):
        payload["nextChapterTeaser"] = str(dp["open_loop"]).strip()

    for k, v in existing_vp.items():
        if v is not None:
            if k in ("caseNumber", "eyebrow") and _is_internal_label(v):
                continue
            if k in ("body", "subheadline") and _norm_dedup_text(v) == headline_norm:
                continue
            payload[k] = v

    return {k: v for k, v in payload.items() if v is not None}


def _split_scene_for_retention(
    scene: VisualSceneNode,
    *,
    num_parts: int,
    fps: int,
    seen_ids: set[str],
    allow_text_split: bool,
) -> list[VisualSceneNode]:
    """Split a scene cleanly into `num_parts` balanced contiguous sub-scenes."""
    if num_parts <= 1:
        return [scene]

    total_frames = scene.duration_frames
    base_dur, rem = divmod(total_frames, num_parts)
    durations = [base_dur + (1 if i < rem else 0) for i in range(num_parts)]

    headline_words = _strip_list_prefix(scene.headline).split()
    subtext_words = _strip_list_prefix(scene.subtext).split()
    combined_words = headline_words + subtext_words
    total_words = len(combined_words)

    parts_text: list[tuple[str, str]] = []
    if allow_text_split and total_words > MAX_CARD_WORDS:
        # Evenly partition words across parts so every chunk stays <= 16 words (<= 18 cap)
        chunk_base, chunk_rem = divmod(total_words, num_parts)
        cursor = 0
        for i in range(num_parts):
            take = chunk_base + (1 if i < chunk_rem else 0)
            chunk = combined_words[cursor : cursor + take]
            cursor += take
            if len(chunk) > MAX_CARD_WORDS:
                chunk = chunk[:MAX_CARD_WORDS]
            split_idx = min(max(1, min(6, len(chunk))), len(chunk))
            h_raw = _strip_list_prefix(" ".join(chunk[:split_idx]))
            s_raw = _strip_list_prefix(" ".join(chunk[split_idx:]))
            h_fit = _fit_text_lines(h_raw, 32, 2, scene.max_headline_chars)
            s_fit = _fit_text_lines(s_raw, 52, 2, scene.max_subtext_chars)
            parts_text.append((h_fit or "Key Shift", s_fit))
    else:
        h_base = _fit_text_lines(_strip_list_prefix(scene.headline), 32, 2, scene.max_headline_chars)
        s_base = _fit_text_lines(_strip_list_prefix(scene.subtext), 52, 2, scene.max_subtext_chars)
        parts_text.append((h_base or _strip_list_prefix(scene.headline), s_base))
        dp = scene.data_payload or {}
        alt_items = _coerce_items_to_strings(
            dp.get("takeaways") or dp.get("items") or dp.get("left_points") or dp.get("right_points")
        )
        for i in range(1, num_parts):
            if alt_items and i - 1 < len(alt_items):
                h_alt = _fit_text_lines(_strip_list_prefix(alt_items[i - 1]), 32, 2, scene.max_headline_chars)
                s_alt = _fit_text_lines(_strip_list_prefix(scene.headline), 52, 2, scene.max_subtext_chars)
            elif len(subtext_words) >= 2:
                h_alt = _fit_text_lines(_strip_list_prefix(scene.subtext), 32, 2, scene.max_headline_chars)
                s_alt = _fit_text_lines(_strip_list_prefix(scene.headline), 52, 2, scene.max_subtext_chars)
            else:
                h_alt = _fit_text_lines(f"{_strip_list_prefix(scene.headline)} ({i + 1})", 32, 2, scene.max_headline_chars)
                s_alt = s_base
            parts_text.append((h_alt or h_base, s_alt))

    out_nodes: list[VisualSceneNode] = []
    cur_start = scene.start_frame
    base_dp = _clamp_millers_law_dict(scene.data_payload or {})
    # Ensure any verbose quote_text/excerpt inside split parts also respects MAX_CARD_WORDS
    for text_key in ("quote_text", "excerpt"):
        if isinstance(base_dp.get(text_key), str) and len(base_dp[text_key].split()) > MAX_CARD_WORDS:
            base_dp[text_key] = " ".join(base_dp[text_key].split()[:MAX_CARD_WORDS])

    for idx in range(num_parts):
        if idx == 0 and scene.scene_id not in seen_ids:
            part_id = scene.scene_id
        else:
            suffix_num = idx + 1
            part_id = f"{scene.scene_id}__p{suffix_num}"
            while part_id in seen_ids:
                suffix_num += 1
                part_id = f"{scene.scene_id}__p{suffix_num}"
        seen_ids.add(part_id)

        h_part, s_part = parts_text[idx]
        part_dp = dict(base_dp)
        node = scene.model_copy(
            update={
                "scene_id": part_id,
                "start_frame": cur_start,
                "duration_frames": durations[idx],
                "headline": h_part,
                "subtext": s_part,
                "data_payload": part_dp,
            }
        )
        out_nodes.append(node)
        cur_start += durations[idx]

    return out_nodes


def _prevent_consecutive_component_violation(
    scenes: list[VisualSceneNode],
) -> list[VisualSceneNode]:
    """Ensure canonical `component` never repeats > MAX_CONSECUTIVE_IDENTICAL_COMPONENTS (2) after splits."""
    out: list[VisualSceneNode] = []
    prev_comp: str | None = None
    run_len = 0

    for scene in scenes:
        comp = scene.component
        dp = dict(scene.data_payload or {})
        if comp == prev_comp:
            run_len += 1
        else:
            prev_comp = comp
            run_len = 1

        if run_len > MAX_CONSECUTIVE_IDENTICAL_COMPONENTS:
            if comp != "QuoteSpotlight":
                new_comp: VisualComponentType = "QuoteSpotlight"
                dp = {
                    "quote_text": (
                        _fit_text_lines(scene.subtext or scene.headline, 60, 2, 120)
                    ),
                    "attribution": str((scene.data_payload or {}).get("author") or scene.headline),
                    "emphasis_words": [w for w in scene.headline.split()[:2] if w] or [scene.headline[:16]],
                }
            else:
                new_comp = "ContrastCallout"
                dp = {
                    "myth": _fit_text_lines(scene.headline, 40, 2, 85),
                    "reality": _fit_text_lines(scene.subtext or scene.headline, 40, 2, 85),
                    "takeaway": _fit_text_lines(scene.subtext or scene.headline, 40, 2, 85),
                }
            scene = scene.model_copy(update={"component": new_comp, "data_payload": dp})
            prev_comp = new_comp
            run_len = 1

        out.append(scene)
    return out


GLOBAL_PATTERN_INTERRUPT_THRESHOLD_SEC = 26.0


def _trim_text_to_char_limit(text: str, limit: int) -> str:
    """Deterministically trim display text at sentence/clause or complete-word boundary <= limit chars."""
    if limit <= 0:
        return ""
    raw = str(text)
    if len(raw) <= limit and len(raw.strip()) <= limit:
        return raw
    clean = " ".join(raw.split()).strip()
    if len(clean) <= limit:
        return clean
    if limit == 1:
        return clean[:1]

    min_sentence_len = max(10, int(limit * 0.45))
    if min_sentence_len <= limit:
        window = clean[:limit]
        best_sentence_end = -1
        for idx, ch in enumerate(window):
            if ch in ".!?" and (idx + 1 == len(clean) or clean[idx + 1].isspace()):
                if ch == "." and idx > 0 and clean[idx - 1].isdigit():
                    continue
                if idx + 1 >= min_sentence_len:
                    best_sentence_end = idx + 1
        if best_sentence_end > 0:
            return clean[:best_sentence_end].rstrip()

        best_clause_end = -1
        for idx, ch in enumerate(window):
            if ch in ",;:—–" and (idx + 1 == len(clean) or clean[idx + 1].isspace()):
                if idx >= min_sentence_len:
                    best_clause_end = idx
        if best_clause_end > 0:
            clause_body = clean[:best_clause_end].rstrip(",;:—–- ")
            if clause_body:
                return clause_body

    candidate = clean[:limit]
    if limit < len(clean) and not clean[limit].isspace():
        last_space = candidate.rfind(" ")
        body = candidate[:last_space].rstrip() if last_space > 0 else candidate.rstrip()
    else:
        body = candidate.rstrip()

    body = body.rstrip(",;:-—–([{\"' …")
    words = body.split()
    while len(words) > 1 and words[-1].lower().rstrip(".,;:!?\"'") in _DANGLING_TRAILING_WORDS:
        words.pop()
    result = " ".join(words).rstrip(",;:-—–([{\"' …")
    if not result:
        result = clean[:limit].rstrip()
    return result[:limit] if len(result) > limit else result


def _clamp_payload_value(value: Any, limit: int) -> Any:
    if isinstance(value, str):
        return _trim_text_to_char_limit(value, limit)
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, val in value.items():
            if str(key) in NON_DISPLAY_PAYLOAD_KEYS:
                out[key] = val
            else:
                out[key] = _clamp_payload_value(val, limit)
        return out
    if isinstance(value, list):
        return [_clamp_payload_value(item, limit) for item in value]
    if isinstance(value, tuple):
        return tuple(_clamp_payload_value(item, limit) for item in value)
    return value


def _clamp_payload_dict_for_component(
    payload: dict[str, Any] | None,
    component: str,
) -> dict[str, Any]:
    if not payload:
        return {}
    budget = COMPONENT_TEXT_BUDGETS.get(component, DEFAULT_COMPONENT_TEXT_BUDGET)
    payload_max_chars = int(budget[4])
    clamped = _clamp_payload_value(dict(payload), payload_max_chars)
    return clamped if isinstance(clamped, dict) else dict(payload)


def _clamp_scene_payloads(scenes: Sequence[VisualSceneNode]) -> list[VisualSceneNode]:
    """Guarantee every display string in data_payload obeys COMPONENT_TEXT_BUDGETS."""
    clamped_scenes: list[VisualSceneNode] = []
    for scene in scenes:
        clamped_dp = _clamp_payload_dict_for_component(scene.data_payload, scene.component)
        if clamped_dp != (scene.data_payload or {}):
            clamped_scenes.append(scene.model_copy(update={"data_payload": clamped_dp}))
        else:
            clamped_scenes.append(scene)
    return clamped_scenes


def _can_use_myth_template(scenes: Sequence[VisualSceneNode], target_idx: int) -> bool:
    myth_indices: list[int] = []
    for idx, sc in enumerate(scenes):
        if idx == target_idx or not sc.template_id:
            continue
        tpl = TEMPLATE_CATALOG.get(sc.template_id.strip().upper())
        if _is_myth_reality_template(tpl):
            myth_indices.append(idx)
    if len(myth_indices) >= _MYTH_LIMIT_PER_EPISODE:
        return False
    return all(abs(target_idx - m_idx) >= _MYTH_MIN_SCENE_GAP for m_idx in myth_indices)


def _select_psychological_interrupt_template(
    scenes: Sequence[VisualSceneNode],
    target_idx: int,
    *,
    channel_dna: ChannelVisualDNAType,
) -> TemplateSpec:
    """Pick a deterministic group=='psychological' template obeying #97 and #74 across neighbors."""
    scene = scenes[target_idx]
    allow_myth = _can_use_myth_template(scenes, target_idx)
    cur_tpl = (
        TEMPLATE_CATALOG.get(scene.template_id.strip().upper())
        if scene.template_id
        else None
    )

    window_start = max(0, target_idx - ANTI_REPETITION_WINDOW)
    window_end = min(len(scenes), target_idx + ANTI_REPETITION_WINDOW + 1)
    forbidden_ids = {
        scenes[j].template_id.strip().upper()
        for j in range(window_start, window_end)
        if j != target_idx and scenes[j].template_id
    }

    prev_tpl = (
        TEMPLATE_CATALOG.get(scenes[target_idx - 1].template_id.strip().upper())
        if target_idx > 0 and scenes[target_idx - 1].template_id
        else None
    )
    next_tpl = (
        TEMPLATE_CATALOG.get(scenes[target_idx + 1].template_id.strip().upper())
        if target_idx + 1 < len(scenes) and scenes[target_idx + 1].template_id
        else None
    )
    forbidden_families = {t.family for t in (prev_tpl, next_tpl) if t is not None}
    forbidden_slots = {t.layout_slot for t in (prev_tpl, next_tpl) if t is not None}

    if (
        cur_tpl is not None
        and cur_tpl.group == "psychological"
        and (allow_myth or not _is_myth_reality_template(cur_tpl))
        and cur_tpl.id not in forbidden_ids
        and cur_tpl.family not in forbidden_families
        and cur_tpl.layout_slot not in forbidden_slots
    ):
        return cur_tpl

    def _candidates(
        enforce_slot: bool, enforce_family: bool, enforce_window: bool
    ) -> list[TemplateSpec]:
        out: list[TemplateSpec] = []
        for tpl in TEMPLATE_LIST:
            if tpl.group != "psychological":
                continue
            if not allow_myth and _is_myth_reality_template(tpl):
                continue
            if enforce_window and tpl.id in forbidden_ids:
                continue
            if enforce_family and tpl.family in forbidden_families:
                continue
            if enforce_slot and tpl.layout_slot in forbidden_slots:
                continue
            out.append(tpl)
        return out

    candidates = _candidates(enforce_slot=True, enforce_family=True, enforce_window=True)
    if not candidates:
        candidates = _candidates(enforce_slot=False, enforce_family=True, enforce_window=True)
    if not candidates:
        candidates = _candidates(enforce_slot=False, enforce_family=False, enforce_window=True)
    if not candidates:
        candidates = _candidates(enforce_slot=False, enforce_family=False, enforce_window=False)

    preset = CHANNEL_VISUAL_DNA_PRESETS[channel_dna]
    family_bias: dict[str, float] = preset["family_bias"]
    archetype_bias: dict[str, float] = preset["archetype_bias"]
    preferred_springs: tuple[str, ...] = preset["preferred_springs"]

    comp = scene.component
    preferred_archetypes: tuple[str, ...] = ()
    if comp in ("SplitComparison", "ContrastCallout"):
        preferred_archetypes = (
            ("MythVsRealitySplitWipe", "SymmetricSplitDuel", "TwoColumnEvidenceMatrix", "VisualAnchorContrast")
            if allow_myth
            else ("SymmetricSplitDuel", "TwoColumnEvidenceMatrix", "VisualAnchorContrast")
        )
    elif comp in ("AnimatedStatCounter", "DataBarChart"):
        preferred_archetypes = (
            "OdometerShockStat",
            "IsotypeHumanStatGrid",
            "ProportionalGapShock",
            "ProbabilityGaugeDial",
            "KeyStatMonolith",
        )
    elif comp == "LineTrendGraph":
        preferred_archetypes = ("CliffhangerCrashGraph", "HorizontalTimelineSweep")
    elif comp == "HighlightedDocument":
        preferred_archetypes = ("AcademicAuthorityDossier", "MagnifierDocumentScan")
    elif comp in ("ProcessSteps", "MindMapDiagram"):
        preferred_archetypes = (
            "CauseEffectMechanismFlow",
            "ProcessFlowChain",
            "IcebergDepthReveal",
        )
    elif comp == "TimelineFlow":
        preferred_archetypes = ("HorizontalTimelineSweep",)
    elif comp == "ChapterDivider":
        preferred_archetypes = ("GoalGradientChapterTrack", "TeaserNextChapterCard")

    arch_rank = {
        arch: (len(preferred_archetypes) - i)
        for i, arch in enumerate(preferred_archetypes)
    }

    def _score(tpl: TemplateSpec) -> tuple[float, int]:
        score = 0.0
        if tpl.archetype_id in arch_rank:
            score += 30.0 + arch_rank[tpl.archetype_id] * 10.0
        if tpl.accent_role == "red":
            score += 10.0
        score += family_bias.get(tpl.family, 0.0) * 3.0
        score += archetype_bias.get(tpl.archetype_id, 0.0) * 3.5
        if tpl.default_spring in preferred_springs:
            score += (3 - preferred_springs.index(tpl.default_spring)) * 1.8
        t_num = int(tpl.id[1:])
        tie = -((t_num + target_idx * 7) % 13)
        return (round(score, 4), tie)

    return max(candidates, key=_score)


def _upgrade_scene_to_psych_interrupt(
    scenes: list[VisualSceneNode],
    target_idx: int,
    *,
    channel_dna: ChannelVisualDNAType,
) -> None:
    scene = scenes[target_idx]
    psych_tpl = _select_psychological_interrupt_template(
        scenes, target_idx, channel_dna=channel_dna
    )
    tone = scene.emotion_tone
    if tone is None or (psych_tpl.accent_role == "red" and tone in ("analytical", "stark_fact")):
        tone = "tension"
    callout = scene.editorial_callout
    if callout and _is_internal_label(callout):
        callout = None
    if not callout:
        dp = scene.data_payload or {}
        raw_callout = str(dp.get("promise_label") or dp.get("takeaway") or "").strip()
        if raw_callout and not _is_internal_label(raw_callout):
            cand = " ".join(raw_callout.split()[:4]).upper()
            if _norm_dedup_text(cand) != _norm_dedup_text(scene.headline):
                callout = cand

    scenes[target_idx] = scene.model_copy(
        update={
            "template_id": psych_tpl.id,
            "pattern_interrupt": True,
            "emotion_tone": tone,
            "editorial_callout": callout,
        }
    )


def _enforce_global_pattern_interrupt_cadence(
    scenes: Sequence[VisualSceneNode],
    *,
    fps: int,
    channel_dna: ChannelVisualDNAType,
    max_gap_sec: float = GLOBAL_PATTERN_INTERRUPT_THRESHOLD_SEC,
) -> list[VisualSceneNode]:
    """Global cross-chapter scan (#75): prevent any >= 26.0s gap without a psychological interrupt."""
    if not scenes:
        return []
    safe_fps = max(1, int(fps))
    out = list(scenes)
    last_psych_start_sec = out[0].start_frame / float(safe_fps)
    last_eligible_non_breather_idx: int | None = None

    for idx in range(len(out)):
        sc = out[idx]
        sc_start_sec = sc.start_frame / float(safe_fps)
        sc_end_sec = (sc.start_frame + sc.duration_frames) / float(safe_fps)

        if (
            sc_start_sec - last_psych_start_sec >= max_gap_sec
            and last_eligible_non_breather_idx is not None
        ):
            _upgrade_scene_to_psych_interrupt(
                out, last_eligible_non_breather_idx, channel_dna=channel_dna
            )
            last_psych_start_sec = out[last_eligible_non_breather_idx].start_frame / float(safe_fps)
            last_eligible_non_breather_idx = None

        tpl = TEMPLATE_CATALOG.get(sc.template_id.strip().upper()) if sc.template_id else None
        is_psych_interrupt = bool(
            not sc.is_breather
            and sc.pattern_interrupt
            and tpl is not None
            and tpl.group == "psychological"
        )
        if is_psych_interrupt:
            last_psych_start_sec = sc_start_sec
            last_eligible_non_breather_idx = None
            continue

        if not sc.is_breather:
            if sc_end_sec - last_psych_start_sec >= max_gap_sec:
                _upgrade_scene_to_psych_interrupt(out, idx, channel_dna=channel_dna)
                last_psych_start_sec = sc_start_sec
                last_eligible_non_breather_idx = None
            else:
                last_eligible_non_breather_idx = idx
        elif (
            sc_end_sec - last_psych_start_sec >= max_gap_sec
            and last_eligible_non_breather_idx is not None
        ):
            _upgrade_scene_to_psych_interrupt(
                out, last_eligible_non_breather_idx, channel_dna=channel_dna
            )
            last_psych_start_sec = out[last_eligible_non_breather_idx].start_frame / float(safe_fps)
            last_eligible_non_breather_idx = None

    return out


def _resolve_chapter_end_indices(
    scenes: list[VisualSceneNode],
    chapter_boundaries: Sequence[int] | None,
) -> set[int]:
    """Identify scene indices that end non-final chapters (#72)."""
    if not scenes:
        return set()
    distinct_chapters: list[int] = []
    for s in scenes:
        if s.chapter_index not in distinct_chapters:
            distinct_chapters.append(s.chapter_index)

    end_indices: set[int] = set()
    if len(distinct_chapters) >= 2:
        for idx in range(len(scenes) - 1):
            if scenes[idx].chapter_index != scenes[idx + 1].chapter_index:
                end_indices.add(idx)

    if chapter_boundaries:
        total_end_frame = scenes[-1].start_frame + scenes[-1].duration_frames
        for raw_b in chapter_boundaries:
            if not isinstance(raw_b, int):
                continue
            if 0 < raw_b < len(scenes) and (raw_b not in {s.start_frame + s.duration_frames for s in scenes}):
                # Treated as scene-count / start-index boundary
                end_indices.add(raw_b - 1)
            elif 0 < raw_b < total_end_frame:
                # Match boundary frame to closest scene end_frame
                for idx in range(len(scenes) - 1):
                    end_f = scenes[idx].start_frame + scenes[idx].duration_frames
                    if end_f == raw_b:
                        end_indices.add(idx)
                        break

    return end_indices


def enrich_visual_retention_plan(
    scenes: Sequence[VisualSceneNode | dict[str, Any]],
    *,
    channel_slug: str | None = None,
    chapter_boundaries: Sequence[int] | None = None,
    fps: int = 30,
    allow_scene_splits: bool = True,
    ast: NarrativeAST | None = None,
) -> list[VisualSceneNode]:
    """Apply deterministic Wave 4 psychology & retention choreography (#21, #25, #72, #74, #75, #91, #92, #96-#98)."""
    if not scenes:
        return []

    safe_fps = max(1, int(fps))
    dna = resolve_channel_visual_dna(channel_slug)
    preset = CHANNEL_VISUAL_DNA_PRESETS[dna]
    interrupt_interval_sec = float(preset["pattern_interrupt_interval_sec"])
    hook_window_frames = int(round(HOOK_WINDOW_SEC * safe_fps))
    max_hook_frames = int(round(MAX_HOOK_SHOT_SEC * safe_fps))
    max_static_frames = int(round(MAX_STATIC_NON_BREATHER_SEC * safe_fps))

    normalized_input: list[VisualSceneNode] = [
        s if isinstance(s, VisualSceneNode) else VisualSceneNode.model_validate(s)
        for s in scenes
    ]

    # Step 1: Miller's Law (#21) list clamping + Step 2: Density (#25) & Pacing (#91, #100) splitting
    seen_ids: set[str] = set()
    expanded: list[VisualSceneNode] = []
    frame_cursor = 0

    for orig in normalized_input:
        clamped_dp = _clamp_millers_law_dict(orig.data_payload or {})
        clamped_vp = _clamp_millers_law_dict(orig.visual_payload or {}) if orig.visual_payload else None
        cur_scene = orig.model_copy(
            update={
                "start_frame": frame_cursor,
                "data_payload": clamped_dp,
                "visual_payload": clamped_vp,
            }
        )

        # Ensure quote_text / excerpt don't exceed 18 words if not split
        if allow_scene_splits:
            in_hook = frame_cursor < hook_window_frames
            max_dur_frames = max_hook_frames if in_hook else max_static_frames
            k_dur = (
                int(math.ceil(cur_scene.duration_frames / float(max_dur_frames)))
                if (not cur_scene.is_breather or in_hook) and cur_scene.duration_frames > max_dur_frames
                else 1
            )
            word_cnt = count_card_words(cur_scene)
            k_words = (
                int(math.ceil(word_cnt / 16.0))
                if (not cur_scene.is_breather and word_cnt > MAX_CARD_WORDS)
                else 1
            )
            max_feasible_k = max(1, cur_scene.duration_frames // MIN_SCENE_FRAMES)
            num_parts = min(max_feasible_k, max(k_dur, k_words))
            split_list = _split_scene_for_retention(
                cur_scene,
                num_parts=num_parts,
                fps=safe_fps,
                seen_ids=seen_ids,
                allow_text_split=(word_cnt > MAX_CARD_WORDS),
            )
        else:
            seen_ids.add(cur_scene.scene_id)
            split_list = [cur_scene]

        # Safety tighten if duration < 90f prevented splitting > 18w card
        for item in split_list:
            if not item.is_breather and count_card_words(item) > MAX_CARD_WORDS:
                h_words = item.headline.split()[:8]
                rem_budget = max(0, MAX_CARD_WORDS - len(h_words))
                s_words = item.subtext.split()[:rem_budget]
                fixed_dp = dict(item.data_payload or {})
                for txt_k in ("quote_text", "excerpt"):
                    if isinstance(fixed_dp.get(txt_k), str) and len(fixed_dp[txt_k].split()) > MAX_CARD_WORDS:
                        fixed_dp[txt_k] = " ".join(fixed_dp[txt_k].split()[:MAX_CARD_WORDS])
                item = item.model_copy(
                    update={
                        "headline": " ".join(h_words) or "Key Insight",
                        "subtext": " ".join(s_words),
                        "data_payload": fixed_dp,
                    }
                )
            expanded.append(item)
            frame_cursor += item.duration_frames

    expanded = _prevent_consecutive_component_violation(expanded)

    # Step 3: Mandatory Chapter-End Breather (#72)
    chapter_end_indices = _resolve_chapter_end_indices(expanded, chapter_boundaries)
    breather_flags = [s.is_breather for s in expanded]
    for end_idx in chapter_end_indices:
        if 0 <= end_idx < len(expanded) - 1:
            breather_flags[end_idx] = True

    # Final takeaway scene is reserved for Kahneman Peak-End (#92), never a breather
    if len(expanded) >= 2 and breather_flags[-1]:
        breather_flags[-1] = False

    # Step 4: Kahneman's Peak-End Rule (#92) — climax beat + final takeaway beat
    closing_idx = len(expanded) - 1
    climax_idx: int | None = None
    if len(expanded) >= 3:
        search_start = max(1, int(len(expanded) * 0.65))
        candidates_climax = [
            i
            for i in range(search_start, closing_idx)
            if not breather_flags[i]
        ]
        if not candidates_climax:
            candidates_climax = [i for i in range(1, closing_idx) if not breather_flags[i]]
        if candidates_climax:
            # Prefer an existing pattern_interrupt or high-tension beat
            preferred = [i for i in candidates_climax if expanded[i].pattern_interrupt]
            climax_idx = preferred[-1] if preferred else candidates_climax[-1]
    elif len(expanded) == 2 and not breather_flags[0]:
        climax_idx = 0

    # Step 5: Scheduled Pattern Interrupts (#75) every 20-30s
    interrupt_flags = [bool(s.pattern_interrupt) for s in expanded]
    if breather_flags[0]:
        interrupt_flags[0] = False
    else:
        interrupt_flags[0] = True  # Immediate hook salience (#91)

    for idx in range(len(expanded)):
        if breather_flags[idx]:
            interrupt_flags[idx] = False
    if climax_idx is not None and not breather_flags[climax_idx]:
        interrupt_flags[climax_idx] = True

    last_interrupt_sec = expanded[0].start_frame / float(safe_fps)
    max_gap_sec = min(GLOBAL_PATTERN_INTERRUPT_THRESHOLD_SEC, interrupt_interval_sec)
    last_non_breather_idx: int | None = None
    for idx, sc in enumerate(expanded):
        sc_start_sec = sc.start_frame / float(safe_fps)
        sc_end_sec = (sc.start_frame + sc.duration_frames) / float(safe_fps)
        if interrupt_flags[idx] and not breather_flags[idx]:
            last_interrupt_sec = sc_start_sec
            last_non_breather_idx = None
            continue
        if not breather_flags[idx]:
            if sc_end_sec - last_interrupt_sec >= max_gap_sec:
                interrupt_flags[idx] = True
                last_interrupt_sec = sc_start_sec
                last_non_breather_idx = None
            else:
                last_non_breather_idx = idx
        elif sc_end_sec - last_interrupt_sec >= max_gap_sec and last_non_breather_idx is not None:
            interrupt_flags[last_non_breather_idx] = True
            last_interrupt_sec = expanded[last_non_breather_idx].start_frame / float(safe_fps)
            last_non_breather_idx = None

    total_sec = (expanded[-1].start_frame + expanded[-1].duration_frames) / float(safe_fps)
    if total_sec - last_interrupt_sec > max_gap_sec:
        for idx in range(len(expanded) - 1, -1, -1):
            if not breather_flags[idx]:
                interrupt_flags[idx] = True
                break

    # Step 6: Semantic Psychology Template Selection (#96, #97, #74, #98) & Payload Hydration
    used_template_ids: list[str] = []
    myth_scene_indices: list[int] = []
    last_family: str | None = None
    last_layout_slot: str | None = None
    enriched: list[VisualSceneNode] = []

    for idx, scene in enumerate(expanded):
        is_breather = breather_flags[idx]
        is_interrupt = interrupt_flags[idx] and not is_breather
        is_climax = (climax_idx == idx) and not is_breather
        is_closing = (closing_idx == idx) and not is_breather
        is_hook_window = scene.start_frame < hook_window_frames

        dp = scene.data_payload or {}
        intent_pieces = [
            scene.headline,
            scene.subtext,
            str(dp.get("quote_text") or ""),
            str(dp.get("excerpt") or ""),
            str(dp.get("myth") or ""),
            str(dp.get("reality") or ""),
            str(dp.get("promise_label") or ""),
            str(dp.get("open_loop") or ""),
        ]
        if idx == 0 and ast is not None:
            intent_pieces.append(ast.first_5s_promise_hook)
        intent_text = " ".join(p for p in intent_pieces if p).strip()

        prefer_group = "psychological" if (is_interrupt or (is_hook_window and idx == 0)) else None
        prefer_red = (idx == 0) or is_climax or (is_hook_window and idx <= 1)

        tpl = select_semantic_psychology_template(
            intent_text=intent_text,
            component=scene.component,
            channel_dna=dna,
            used_template_ids=used_template_ids,
            last_family=last_family,
            last_layout_slot=last_layout_slot,
            prefer_group=prefer_group,
            prefer_red_accent=prefer_red,
            is_hook_window=is_hook_window,
            is_climax=is_climax,
            is_closing=is_closing,
            is_breather=is_breather,
            is_pattern_interrupt=is_interrupt,
            scene_index=idx,
        )
        if _is_myth_reality_template(tpl) and (
            len(myth_scene_indices) >= _MYTH_LIMIT_PER_EPISODE
            or (myth_scene_indices and idx - myth_scene_indices[-1] < _MYTH_MIN_SCENE_GAP)
        ):
            myth_ids = [t.id for t in TEMPLATE_LIST if _is_myth_reality_template(t)]
            tpl = select_semantic_psychology_template(
                intent_text=intent_text,
                component=scene.component,
                channel_dna=dna,
                used_template_ids=used_template_ids + myth_ids,
                last_family=last_family,
                last_layout_slot=last_layout_slot,
                prefer_group=prefer_group,
                prefer_red_accent=prefer_red,
                is_hook_window=is_hook_window,
                is_climax=is_climax,
                is_closing=is_closing,
                is_breather=is_breather,
                is_pattern_interrupt=is_interrupt,
                scene_index=idx,
            )
            if _is_myth_reality_template(tpl):
                non_myth = [
                    t for t in TEMPLATE_LIST
                    if not _is_myth_reality_template(t)
                    and (t.group == tpl.group)
                    and t.family != last_family
                    and t.layout_slot != last_layout_slot
                ] or [t for t in TEMPLATE_LIST if not _is_myth_reality_template(t)]
                tpl = non_myth[idx % len(non_myth)]
        if _is_myth_reality_template(tpl):
            myth_scene_indices.append(idx)
        used_template_ids.append(tpl.id)
        last_family = tpl.family
        last_layout_slot = tpl.layout_slot

        is_story_moment = bool(scene.is_story_moment or is_climax or is_closing)
        show_light_leak = bool(scene.show_light_leak or is_climax or is_closing)

        if scene.emotion_tone is not None:
            emotion_tone: EmotionToneType = scene.emotion_tone
        elif is_breather or is_closing:
            emotion_tone = "story"
        elif is_climax or tpl.accent_role == "red" or is_interrupt:
            emotion_tone = "tension"
        elif tpl.family in (
            "Empirical Data Anchors",
            "Contrast & Dialectics",
            "Cognitive Contrast & Reframing",
        ):
            emotion_tone = "stark_fact"
        else:
            emotion_tone = preset["default_emotion_tone"]

        emphasis_kw = _extract_emphasis_keyword(scene)
        callout = scene.editorial_callout
        if callout and _is_internal_label(callout):
            callout = None
        if not callout and not is_breather and (is_climax or is_closing or is_interrupt):
            raw_callout = str(dp.get("promise_label") or dp.get("takeaway") or "").strip()
            if raw_callout and not _is_internal_label(raw_callout):
                cand = " ".join(raw_callout.split()[:4]).upper()
                if _norm_dedup_text(cand) != _norm_dedup_text(scene.headline):
                    callout = cand

        clamped_dp = _clamp_payload_dict_for_component(scene.data_payload, scene.component)
        updated_base = scene.model_copy(
            update={
                "data_payload": clamped_dp,
                "pattern_interrupt": is_interrupt,
                "template_id": tpl.id,
                "emotion_tone": emotion_tone,
                "is_story_moment": is_story_moment,
                "is_breather": is_breather,
                "show_light_leak": show_light_leak,
                "emphasis_keyword": emphasis_kw,
                "editorial_callout": callout,
                "channel_visual_dna": dna,
            }
        )
        visual_payload = _build_visual_payload(
            updated_base,
            tpl,
            is_climax=is_climax,
            is_closing=is_closing,
        )
        enriched.append(
            updated_base.model_copy(update={"visual_payload": visual_payload})
        )

    # Step 7: Global cross-chapter pattern-interrupt scan (#75) across all chapters, breathers & splits
    enriched = _enforce_global_pattern_interrupt_cadence(
        enriched,
        fps=safe_fps,
        channel_dna=dna,
        max_gap_sec=GLOBAL_PATTERN_INTERRUPT_THRESHOLD_SEC,
    )

    # Step 8: Final deterministic payload char-limit clamp & zero-gap contiguous timeline
    clamped_out = _clamp_scene_payloads(enriched)
    contiguous: list[VisualSceneNode] = []
    cursor = 0
    for sc in clamped_out:
        dur = max(1, int(sc.duration_frames))
        if sc.start_frame != cursor or sc.duration_frames != dur:
            contiguous.append(sc.model_copy(update={"start_frame": cursor, "duration_frames": dur}))
        else:
            contiguous.append(sc)
        cursor += dur
    return contiguous


def _apply_retention_and_payload_clamps(
    *,
    chapters: list[ChapterScript],
    chapter_nodes_map: dict[int, list[VisualSceneNode]],
    chapter_offsets: dict[int, int],
    config: TrackBJobConfig,
    ast: NarrativeAST,
    active_retention: bool,
) -> dict[int, list[VisualSceneNode]]:
    if active_retention:
        flat_nodes = [
            node
            for ch in chapters
            for node in chapter_nodes_map[ch.chapter_index]
        ]
        ch_end_frames = [
            chapter_offsets[ch.chapter_index]
            + sum(n.duration_frames for n in chapter_nodes_map[ch.chapter_index])
            for ch in chapters[:-1]
        ]
        enriched_nodes = enrich_visual_retention_plan(
            flat_nodes,
            channel_slug=config.channel_slug,
            chapter_boundaries=ch_end_frames,
            fps=config.fps,
            allow_scene_splits=True,
            ast=ast,
        )
        regrouped: dict[int, list[VisualSceneNode]] = {ch.chapter_index: [] for ch in chapters}
        for node in enriched_nodes:
            regrouped.setdefault(node.chapter_index, []).append(node)
        return regrouped
    return {
        ch_idx: _clamp_scene_payloads(nodes)
        for ch_idx, nodes in chapter_nodes_map.items()
    }


def _assemble_visual_ir(
    *,
    config: TrackBJobConfig,
    chapters: list[ChapterScript],
    timelines: list[QuantizedChapterTimeline],
    chapter_nodes_map: dict[int, list[VisualSceneNode]],
    audio_dir: Path | None,
    renderer_version: str,
    channel_visual_dna: ChannelVisualDNAType | None = None,
) -> tuple[VisualIR, dict[str, str]]:
    all_scenes: list[VisualSceneNode] = []
    chapter_hashes: dict[str, str] = {}
    shard_keys: dict[str, str] = {}
    chapters_manifest: list[dict[str, Any]] = []

    for chapter, timeline in zip(chapters, timelines):
        nodes = chapter_nodes_map[chapter.chapter_index]
        all_scenes.extend(nodes)
        serialized_nodes = [n.model_dump(mode="json") for n in nodes]
        ch_hash = sha256_data(serialized_nodes)
        chapter_hashes[str(chapter.chapter_index)] = ch_hash

        ch_wav_path: Path | None = None
        if audio_dir is not None:
            candidate = audio_dir / f"chapter_{chapter.chapter_index:02d}_voice.wav"
            if candidate.is_file():
                ch_wav_path = candidate
                ch_audio_sha = sha256_file(candidate)
            else:
                ch_audio_sha = sha256_data([s.audio_sha256 for s in timeline.scenes])
        else:
            ch_audio_sha = sha256_data([s.audio_sha256 for s in timeline.scenes])

        shard_key = build_shard_cache_key(
            episode_slug=config.episode_slug,
            chapter_index=chapter.chapter_index,
            visual_ir_slice=serialized_nodes,
            audio_sha256=ch_audio_sha,
            renderer_version=renderer_version,
        )
        shard_keys[str(chapter.chapter_index)] = shard_key

        ch_start = nodes[0].start_frame
        ch_dur = sum(n.duration_frames for n in nodes)
        chapters_manifest.append(
            {
                "chapter_index": chapter.chapter_index,
                "title": chapter.title,
                "start_frame": ch_start,
                "end_frame": ch_start + ch_dur,
                "duration_frames": ch_dur,
                "shard_cache_key": shard_key,
                "audio_sha256": ch_audio_sha,
                "chapter_wav": str(ch_wav_path) if ch_wav_path else None,
            }
        )

    total_frames = sum(n.duration_frames for n in all_scenes)
    visual_ir = VisualIR(
        schema_version=SCHEMA_VERSION,
        episode_slug=config.episode_slug,
        config=config,
        total_frames=total_frames,
        chapter_hashes=chapter_hashes,
        scenes=all_scenes,
        chapters_manifest=chapters_manifest,
        channel_visual_dna=channel_visual_dna,
    )
    return visual_ir, shard_keys


def _identify_failing_chapters(
    report: LintReport,
    chapters: list[ChapterScript],
    chapter_nodes_map: dict[int, list[VisualSceneNode]],
) -> dict[int, list[str]]:
    scene_to_chapter: dict[str, int] = {}
    for ch_idx, nodes in chapter_nodes_map.items():
        for node in nodes:
            scene_to_chapter[node.scene_id] = ch_idx

    errors_by_chapter: dict[int, list[str]] = {}
    global_errors: list[str] = []
    for err in report.errors:
        line = f"[{err.code}] ({err.scene_id or 'global'}) {err.message}"
        if err.scene_id and err.scene_id in scene_to_chapter:
            ch_idx = scene_to_chapter[err.scene_id]
            errors_by_chapter.setdefault(ch_idx, []).append(line)
        else:
            global_errors.append(line)

    if global_errors:
        for ch in chapters:
            errors_by_chapter.setdefault(ch.chapter_index, []).extend(global_errors)
    return errors_by_chapter


def build_visual_ir(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    chapters: list[ChapterScript],
    timelines: list[QuantizedChapterTimeline],
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    out_dir: Path | str,
    media_resolver: TrackBMediaResolver | None = None,
    audio_dir: Path | str | None = None,
    mvp_only: bool | None = None,
    renderer_version: str = "track-b-v2.0",
    *,
    retention_mode: bool | None = None,
) -> dict[str, Any]:
    """Compile VisualIR from T2 scripts + T3 timelines, lint fail-fast, and export storyboard."""
    if not chapters:
        raise ValueError("chapters must be non-empty")
    if len(chapters) != len(timelines):
        raise ValueError(
            f"chapters ({len(chapters)}) and timelines ({len(timelines)}) must have equal length"
        )

    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    audio_path = Path(audio_dir) if audio_dir is not None else None
    resolved_mvp = False if mvp_only is None else bool(mvp_only)
    active_retention = (
        bool(retention_mode)
        if retention_mode is not None
        else (
            (mvp_only is False)
            or (config.channel_slug is not None)
            or (config.channel_profile is not None)
        )
    )
    resolver = media_resolver or TrackBMediaResolver(
        cache=cache, assets_dir=out_path / "assets"
    )

    cache_stats = {"hits": 0, "misses": 0}
    chapter_nodes_map: dict[int, list[VisualSceneNode]] = {}
    chapter_offsets: dict[int, int] = {}
    cursor_frame = 0

    for idx, (chapter, timeline) in enumerate(zip(chapters, timelines)):
        chapter_offsets[chapter.chapter_index] = cursor_frame
        nodes = compile_chapter_visuals(
            config=config,
            ast=ast,
            chapter=chapter,
            timeline=timeline,
            llm=llm,
            cache=cache,
            media_resolver=resolver,
            mvp_only=resolved_mvp,
            is_first_chapter=(idx == 0),
            _start_frame_offset=cursor_frame,
            _assets_base_dir=out_path,
            _stats=cache_stats,
        )
        chapter_nodes_map[chapter.chapter_index] = nodes
        cursor_frame += sum(n.duration_frames for n in nodes)

    episode_dna: ChannelVisualDNAType | None = (
        resolve_channel_visual_dna(config.channel_slug) if active_retention else None
    )
    chapter_nodes_map = _apply_retention_and_payload_clamps(
        chapters=chapters,
        chapter_nodes_map=chapter_nodes_map,
        chapter_offsets=chapter_offsets,
        config=config,
        ast=ast,
        active_retention=active_retention,
    )

    visual_ir, shard_keys = _assemble_visual_ir(
        config=config,
        chapters=chapters,
        timelines=timelines,
        chapter_nodes_map=chapter_nodes_map,
        audio_dir=audio_path,
        renderer_version=renderer_version,
        channel_visual_dna=episode_dna,
    )

    lint_report = lint_visual_ir(
        visual_ir,
        chapter_timelines=timelines,
        audio_dir=audio_path,
        assets_root=out_path,
        mvp_only=resolved_mvp,
        enforce_retention=active_retention,
    )

    repairs_attempted = 0
    if not lint_report.passed:
        failing_by_ch = _identify_failing_chapters(lint_report, chapters, chapter_nodes_map)
        if failing_by_ch:
            repairs_attempted = 1
            for idx, (chapter, timeline) in enumerate(zip(chapters, timelines)):
                ch_issues = failing_by_ch.get(chapter.chapter_index)
                if not ch_issues:
                    continue
                feedback = "\n".join(f"- {msg}" for msg in ch_issues)
                chapter_nodes_map[chapter.chapter_index] = compile_chapter_visuals(
                    config=config,
                    ast=ast,
                    chapter=chapter,
                    timeline=timeline,
                    llm=llm,
                    cache=cache,
                    media_resolver=resolver,
                    mvp_only=resolved_mvp,
                    is_first_chapter=(idx == 0),
                    _start_frame_offset=chapter_offsets[chapter.chapter_index],
                    _assets_base_dir=out_path,
                    _repair_feedback=feedback,
                    _bypass_cache=True,
                )

            chapter_nodes_map = _apply_retention_and_payload_clamps(
                chapters=chapters,
                chapter_nodes_map=chapter_nodes_map,
                chapter_offsets=chapter_offsets,
                config=config,
                ast=ast,
                active_retention=active_retention,
            )

            visual_ir, shard_keys = _assemble_visual_ir(
                config=config,
                chapters=chapters,
                timelines=timelines,
                chapter_nodes_map=chapter_nodes_map,
                audio_dir=audio_path,
                renderer_version=renderer_version,
                channel_visual_dna=episode_dna,
            )

        lint_report = assert_visual_ir_valid(
            visual_ir,
            chapter_timelines=timelines,
            audio_dir=audio_path,
            assets_root=out_path,
            mvp_only=resolved_mvp,
            enforce_retention=active_retention,
        )

    visual_ir_path = out_path / "visual_ir.json"
    _atomic_write_json(visual_ir_path, visual_ir.model_dump(mode="json"))

    storyboard_html, storyboard_manifest = export_dry_run_storyboard(visual_ir, out_path)

    return {
        "visual_ir": visual_ir,
        "visual_ir_path": visual_ir_path,
        "lint_report": lint_report,
        "storyboard_html": storyboard_html,
        "storyboard_manifest": storyboard_manifest,
        "cache_hits": cache_stats["hits"],
        "cache_misses": cache_stats["misses"],
        "shard_keys": shard_keys,
        "repairs_attempted": repairs_attempted,
    }


def _load_chapters_file(path: Path) -> list[ChapterScript]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw["chapters"] if isinstance(raw, dict) and "chapters" in raw else raw
    if isinstance(items, dict):
        items = [items]
    return [ChapterScript.model_validate(item) for item in items]


def _load_timelines_file(path: Path) -> list[QuantizedChapterTimeline]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw["timelines"] if isinstance(raw, dict) and "timelines" in raw else raw
    if isinstance(items, dict):
        items = [items]
    return [QuantizedChapterTimeline.model_validate(item) for item in items]


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Track-B Pass-4 Visual Director, Fail-Fast Static Linter & Dry-Run Storyboard",
    )
    parser.add_argument("--config-json", required=True, help="Path to TrackBJobConfig JSON.")
    parser.add_argument("--ast-json", required=True, help="Path to NarrativeAST JSON.")
    parser.add_argument("--chapters-json", required=True, help="Path to grounded ChapterScript list JSON.")
    parser.add_argument("--timelines-json", required=True, help="Path to T3 QuantizedChapterTimeline list JSON.")
    parser.add_argument("--out-dir", required=True, help="Output directory for visual_ir.json and storyboard.")
    parser.add_argument(
        "--cache-dir",
        default=str(DEFAULT_CACHE_ROOT),
        help="Directory for ContentAddressedCache (default: .cache/track_b).",
    )
    parser.add_argument(
        "--audio-dir",
        default=None,
        help="Optional directory containing chapter_XX_voice.wav files for static lint audio checks.",
    )
    parser.add_argument(
        "--mvp-only",
        action="store_true",
        help="Restrict visual components strictly to the 5 MVP_VISUAL_COMPONENTS.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    config = TrackBJobConfig.model_validate_json(Path(args.config_json).read_text(encoding="utf-8"))
    ast = NarrativeAST.model_validate_json(Path(args.ast_json).read_text(encoding="utf-8"))
    chapters = _load_chapters_file(Path(args.chapters_json))
    timelines = _load_timelines_file(Path(args.timelines_json))

    credentials = load_failover_credentials(allow_vault=True)
    if not credentials:
        sys.stderr.write("[track_b.visual_director] ERROR: No LLM credentials found.\n")
        sys.stderr.flush()
        return 1

    llm = TrackBLLMClient(credentials=credentials)
    cache = ContentAddressedCache(root=args.cache_dir)
    mvp_flag: bool | None = True if args.mvp_only else None

    try:
        result = build_visual_ir(
            config=config,
            ast=ast,
            chapters=chapters,
            timelines=timelines,
            llm=llm,
            cache=cache,
            out_dir=args.out_dir,
            audio_dir=args.audio_dir,
            mvp_only=mvp_flag,
        )
    except StaticLintError as exc:
        sys.stderr.write(f"[track_b.visual_director] LINT FAILED: {exc}\n")
        sys.stderr.flush()
        return 2
    except Exception as exc:
        secret_vals = [c.api_key for c in credentials]
        sys.stderr.write(
            f"[track_b.visual_director] ERROR: {scrub_text(str(exc), secret_vals)}\n"
        )
        sys.stderr.flush()
        return 3

    summary = {
        "episode_slug": config.episode_slug,
        "total_frames": result["visual_ir"].total_frames,
        "scene_count": len(result["visual_ir"].scenes),
        "lint_passed": result["lint_report"].passed,
        "visual_ir_path": str(result["visual_ir_path"]),
        "storyboard_html": str(result["storyboard_html"]),
        "cache_hits": result["cache_hits"],
        "cache_misses": result["cache_misses"],
        "shard_keys": result["shard_keys"],
    }
    sys.stdout.write(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "ChapterVisualPlanDraft",
    "SceneVisualPlanItem",
    "VISUAL_DIRECTOR_PROMPT_VERSION",
    "build_visual_ir",
    "compile_chapter_visuals",
    "enrich_visual_retention_plan",
    "export_dry_run_storyboard",
    "main",
]
