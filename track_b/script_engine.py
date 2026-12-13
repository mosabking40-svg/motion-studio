"""Stages 1 & 2 of the Track-B Media Compiler: cached 4-pass script engine.

Implements:
  Pass 1 -> NarrativeAST (title/thumbnail alignment, 0-30s hook, open loops, WPM)
  Pass 2 -> Per-chapter drafted ChapterScript with <= 250-word Rolling Narrative State
  Pass 3 -> Independent Critic & Grounding Pass (anti-cliché & anti-metronomic pauses)
  Pass 4 (Packaging) -> PackagingKit (5 titles, 3 thumbnail blueprints, 5s alignment, chapters)

All stages and per-chapter drafts/grounded scripts are checkpointed in
``ContentAddressedCache`` using SHA-256 keys for deterministic mid-run resume.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import DEFAULT_CACHE_ROOT, ContentAddressedCache, build_stage_cache_key, sha256_data
from track_b.channel_loader import (
    channel_cache_signature,
    format_channel_prompt_block,
    resolve_channel_profile,
)
from track_b.llm_client import LLMClientError, TrackBLLMClient
from track_b.schemas import (
    BANNED_AI_CLICHES,
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    PackagingKit,
    SceneBeat,
    TrackBJobConfig,
    find_banned_cliches,
)
from track_b.vault_reader import load_failover_credentials, scrub_text

SCRIPT_ENGINE_PROMPT_VERSION = "track-b-script-engine-v1.2"
ROLLING_STATE_MAX_WORDS = 250

_BANNED_CLICHES_TEXT = ", ".join(f'"{phrase}"' for phrase in BANNED_AI_CLICHES)
_CHAPTER_SCRIPT_KEYS_TEXT = ", ".join(f'"{k}"' for k in ChapterScript.model_fields)
_SCENE_BEAT_KEYS_TEXT = ", ".join(f'"{k}"' for k in SceneBeat.model_fields)

_AST_SYSTEM_PROMPT = (
    "You are the Lead Narrative Architect for a high-retention English 16:9 "
    "documentary channel. Output strictly valid JSON matching NarrativeAST. "
    "Never use banned AI clichés: " + _BANNED_CLICHES_TEXT + "."
)

_DRAFT_SYSTEM_PROMPT = (
    "You are a documentary scriptwriter writing one self-contained ChapterScript "
    "with crisp spoken documentary cadence (145-165 WPM). Write short, punchy "
    "sentences meant to be spoken aloud (target average 10-16 words; mix 5-word "
    "beats with clear explanations). Use natural spoken contractions (don't, it's, "
    "that's, you're, wasn't) and direct active voice instead of stiff academic "
    "essay prose (avoid 'do not', 'it is', 'furthermore', 'moreover', 'consequently'). "
    "Ground every beat in concrete scenes, numbers, and historical/scientific facts "
    "with varied anti-metronomic pauses (250ms continuation, 450ms conceptual pivot, "
    "650ms high-impact reveal). Output strictly valid JSON matching ChapterScript. "
    "Never use banned AI clichés: " + _BANNED_CLICHES_TEXT + "."
)

_CRITIC_SYSTEM_PROMPT = (
    "You are an independent Documentary Critic & Fact-Grounding Editor. "
    "Rewrite narration into crisp spoken documentary cadence (145-165 WPM): cut "
    "long essay-style sentences into short, punchy spoken beats (target average "
    "10-16 words; mix 5-word hits with clear explanations), swap stiff academic "
    "prose ('do not', 'it is', 'furthermore', 'moreover', 'consequently') for "
    "natural spoken contractions (don't, it's, that's, you're, wasn't) and direct "
    "active voice, strip filler, enforce concept <-> concrete example alternation, "
    "strip unverified numeric claims (recording any flagged claims in "
    "unverified_claims), eliminate every banned AI cliché (" + _BANNED_CLICHES_TEXT + "), "
    "and enforce varied anti-metronomic pause_after_ms values across scenes (never "
    "identical across >= 3 scenes). Output strictly valid JSON matching ChapterScript."
)

_PACKAGING_SYSTEM_PROMPT = (
    "You are a YouTube Documentary Packaging Strategist. Generate 5 high-CTR "
    "curiosity-gap titles, 3 distinct ThumbnailBlueprint concepts (1-4 overlay words "
    "each, single focal subject, clear contrast scheme), an honest "
    "first_5s_alignment_verdict verifying whether first_5s_promise_hook pays off "
    "the top title, a concise youtube_description, and initial youtube_chapters "
    "starting at 00:00 (start_sec=0). Output strictly valid JSON matching PackagingKit. "
    "Avoid banned AI clichés: " + _BANNED_CLICHES_TEXT + "."
)


def recommended_chapter_bounds(target_duration_sec: int) -> tuple[int, int]:
    """Scale chapter count cleanly to target documentary duration."""
    dur = int(target_duration_sec)
    if dur < 90:
        return (1, 2)
    if dur <= 150:
        return (2, 2)
    if dur <= 300:
        return (3, 4)
    if dur <= 479:
        return (4, 6)
    if dur <= 600:
        return (6, 8)
    if dur <= 720:
        return (7, 10)
    return (8, 12)


def cap_words(text: str, max_words: int = ROLLING_STATE_MAX_WORDS) -> str:
    """Return whitespace-normalized text strictly capped to ``max_words`` words."""
    if max_words <= 0:
        return ""
    tokens = (text or "").split()
    if len(tokens) <= max_words:
        return " ".join(tokens)
    return " ".join(tokens[:max_words])


def _compress_beat_gist(chapter: ChapterScript, max_beats: int = 3) -> str:
    snippets: list[str] = []
    for beat in chapter.beats[:max_beats]:
        words = beat.narration_text.split()
        excerpt = " ".join(words[:10])
        if len(words) > 10:
            excerpt += "..."
        snippets.append(f"{beat.scene_id}: {excerpt}")
    return " | ".join(snippets)


def update_rolling_narrative_state(
    prior_state: str,
    chapter_outline: ChapterOutline,
    grounded_chapter: ChapterScript,
    max_words: int = ROLLING_STATE_MAX_WORDS,
) -> str:
    """Append chapter claims, examples, and open loop while capping <= 250 words."""
    grounded_claims: list[str] = []
    seen_claims: set[str] = set()
    for beat in grounded_chapter.beats:
        for claim in beat.claims_grounded:
            clean_claim = " ".join(claim.split())
            if clean_claim and clean_claim not in seen_claims:
                seen_claims.add(clean_claim)
                grounded_claims.append(clean_claim)

    if not grounded_claims:
        for claim in chapter_outline.key_claims:
            clean_claim = " ".join(claim.split())
            if clean_claim and clean_claim not in seen_claims:
                seen_claims.add(clean_claim)
                grounded_claims.append(clean_claim)

    claims_str = "; ".join(grounded_claims[:4]) or "none"
    examples_str = _compress_beat_gist(grounded_chapter, max_beats=2)
    latest_entry = (
        f"[Ch {chapter_outline.chapter_index}: {grounded_chapter.title}] "
        f"Claims: {claims_str}. "
        f"Examples: {examples_str}. "
        f"Open loop: {chapter_outline.re_hook_open_loop}."
    )

    prior_lines = [line.strip() for line in (prior_state or "").splitlines() if line.strip()]
    combined_lines = prior_lines + [latest_entry]
    combined = "\n".join(combined_lines)
    if len(combined.split()) <= max_words:
        return combined

    # Compact older chapters first while keeping the latest chapter's full thread.
    compacted_history: list[str] = []
    for line in prior_lines:
        if line.startswith("[Ch "):
            compact_line = cap_words(line, 24)
            compacted_history.append(compact_line)
        else:
            compacted_history.append(cap_words(line, 20))

    while compacted_history:
        candidate = "\n".join(compacted_history + [latest_entry])
        if len(candidate.split()) <= max_words:
            return candidate
        compacted_history.pop(0)

    return cap_words(latest_entry, max_words)


def validate_anti_metronomic_pauses(chapter: ChapterScript) -> None:
    """Reject uniform pause_after_ms across >= 3 scenes to prevent metronomic pacing."""
    if len(chapter.beats) < 3:
        return
    distinct_pauses = {beat.pause_after_ms for beat in chapter.beats}
    if len(distinct_pauses) <= 1:
        sole_pause = next(iter(distinct_pauses))
        raise ValueError(
            f"Anti-metronomic pause violation in chapter {chapter.chapter_index}: "
            f"all {len(chapter.beats)} scenes share identical pause_after_ms={sole_pause}ms. "
            "Vary pause_after_ms across 250ms (continuation), 450ms (pivot), and 650ms (reveal)."
        )


def validate_narrative_ast(
    ast: NarrativeAST,
    *,
    min_chapters: int,
    max_chapters: int,
) -> None:
    """Enforce chapter count scaling and anti-cliché rules on NarrativeAST."""
    count = len(ast.chapters)
    if count < min_chapters or count > max_chapters:
        raise ValueError(
            f"NarrativeAST chapter count ({count}) must be between "
            f"{min_chapters} and {max_chapters} for target duration."
        )

    texts_to_check: list[tuple[str, str]] = [
        ("first_5s_promise_hook", ast.first_5s_promise_hook),
        ("hook_0_to_30s", ast.hook_0_to_30s),
    ]
    for chapter in ast.chapters:
        texts_to_check.append((f"chapters[{chapter.chapter_index}].title", chapter.title))
        texts_to_check.append(
            (f"chapters[{chapter.chapter_index}].re_hook_open_loop", chapter.re_hook_open_loop)
        )

    for field_name, text in texts_to_check:
        cliches = find_banned_cliches(text)
        if cliches:
            raise ValueError(
                f"{field_name} contains banned AI cliché(s): {', '.join(cliches)}"
            )


def validate_chapter_grounding(
    chapter: ChapterScript,
    *,
    expected_chapter_index: int,
    enforce_pause_variance: bool = True,
) -> None:
    """Enforce chapter index alignment, cliché-free narration, and pause variance."""
    if chapter.chapter_index != expected_chapter_index:
        raise ValueError(
            f"ChapterScript chapter_index={chapter.chapter_index} does not match "
            f"expected chapter_index={expected_chapter_index}."
        )

    title_cliches = find_banned_cliches(chapter.title)
    if title_cliches:
        raise ValueError(
            f"ChapterScript title contains banned AI cliché(s): {', '.join(title_cliches)}"
        )

    for beat in chapter.beats:
        cliches = find_banned_cliches(beat.narration_text)
        if cliches:
            raise ValueError(
                f"SceneBeat {beat.scene_id!r} contains banned AI cliché(s): "
                f"{', '.join(cliches)}"
            )

    if enforce_pause_variance:
        validate_anti_metronomic_pauses(chapter)


def _new_cache_stats() -> dict[str, Any]:
    return {
        "hits": 0,
        "misses": 0,
        "ast_hit": False,
        "chapter_draft_hits": 0,
        "chapter_draft_misses": 0,
        "chapter_grounded_hits": 0,
        "chapter_grounded_misses": 0,
        "packaging_hit": False,
    }


def _record_cache_outcome(
    stats: dict[str, Any] | None, *, kind: str, hit: bool
) -> None:
    if stats is None:
        return
    if hit:
        stats["hits"] += 1
    else:
        stats["misses"] += 1

    if kind == "ast":
        stats["ast_hit"] = hit
    elif kind == "chapter_draft":
        key = "chapter_draft_hits" if hit else "chapter_draft_misses"
        stats[key] += 1
    elif kind == "chapter_grounded":
        key = "chapter_grounded_hits" if hit else "chapter_grounded_misses"
        stats[key] += 1
    elif kind == "packaging":
        stats["packaging_hit"] = hit


def _target_total_words(target_duration_sec: int, target_wpm: int = 155) -> int:
    return max(120, int(round((float(target_duration_sec) / 60.0) * float(target_wpm or 155))))


def _build_ast_prompt(
    config: TrackBJobConfig, min_chapters: int, max_chapters: int
) -> str:
    approx_total_words = _target_total_words(config.target_duration_sec, 155)
    min_ch_words = max(45, int(round(approx_total_words / float(max(1, max_chapters)))))
    max_ch_words = max(min_ch_words + 20, int(round(approx_total_words / float(max(1, min_chapters)))))
    chapter_range_desc = (
        f"exactly {min_chapters}"
        if min_chapters == max_chapters
        else f"{min_chapters} to {max_chapters}"
    )
    channel_block = format_channel_prompt_block(config)
    long_form_rule = (
        f"   - Total word budget: sum of chapter estimated_words MUST total ~{approx_total_words} spoken words "
        f"(~1,450-1,600 words for a 10-minute episode at 150-160 WPM; do NOT under-write at 700-900 words).\n"
        if config.target_duration_sec >= 480
        else ""
    )
    return (
        f"Create a NarrativeAST JSON plan for an English 16:9 documentary.\n"
        f"Episode slug: {config.episode_slug}\n"
        f"Topic: {config.topic}\n"
        f"Target duration: {config.target_duration_sec} seconds (~{approx_total_words} spoken words).\n"
        f"{channel_block}\n"
        "Requirements [INV-05]:\n"
        "1. first_5s_promise_hook: Immediately confirms the title/thumbnail promise within the first 5 seconds.\n"
        "2. hook_0_to_30s: Tension-driven 0:00-0:30 curiosity gap establishing why this matters now.\n"
        "3. target_wpm: Integer between 145 and 165 (recommended 155).\n"
        f"4. chapters: List of {chapter_range_desc} ChapterOutline items with strictly ascending chapter_index starting at 0 or 1.\n"
        f"   - Each chapter must include title, re_hook_open_loop (re-hook every 90-120s), estimated_words (~{min_ch_words}-{max_ch_words} words so all chapters total ~{approx_total_words} words), and key_claims (non-empty list).\n"
        f"{long_form_rule}"
        "5. Forbidden AI clichés: " + _BANNED_CLICHES_TEXT + ".\n\n"
        "Return ONLY valid JSON matching NarrativeAST."
    )


def _build_draft_prompt(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    outline: ChapterOutline,
    rolling_state: str,
) -> str:
    outline_json = json.dumps(outline.model_dump(mode="json"), ensure_ascii=False)
    state_block = rolling_state.strip() or f"Opening premise: {ast.first_5s_promise_hook}"
    channel_block = format_channel_prompt_block(config)
    target_wpm = float(ast.target_wpm or 155)
    episode_target_words = _target_total_words(config.target_duration_sec, int(round(target_wpm)))
    per_ch_floor = max(40, int(round(episode_target_words / float(max(1, len(ast.chapters))))))
    effective_words = max(int(outline.estimated_words), int(round(per_ch_floor * 0.95)))
    est_sec = max(20.0, (float(effective_words) / target_wpm) * 60.0)
    target_beats = max(3, int(round(est_sec / 8.0)))
    return (
        f"Write Pass 2 ChapterScript draft for chapter_index={outline.chapter_index}.\n"
        f"Topic: {config.topic}\n"
        f"Target WPM: {ast.target_wpm} (145-165 WPM spoken documentary cadence).\n"
        f"Target chapter words: {effective_words} spoken words (~{target_beats} scenes of 14-22 spoken words each; write the full chapter word budget without stopping short).\n"
        f"{channel_block}\n"
        f"Rolling Narrative State (<= 250 words; do NOT repeat covered claims/examples):\n"
        f"{state_block}\n\n"
        f"ChapterOutline:\n{outline_json}\n\n"
        "Directives:\n"
        f"- Output ChapterScript JSON with exact top-level keys [{_CHAPTER_SCRIPT_KEYS_TEXT}] (chapter_index={outline.chapter_index}, title, and >= 3 (aim ~{target_beats}) SceneBeat items in beats). Allowed SceneBeat keys inside \"beats\" ONLY: [{_SCENE_BEAT_KEYS_TEXT}]. ChapterOutline above is planning context only. Do NOT add extra keys (such as \"re_hook_open_loop\"); weave any chapter-end hook naturally into the final beat's narration_text.\n"
        f"- Keep each beat's narration_text crisp (14-22 words so spoken duration stays <= 10 seconds and never exceeds 12 seconds).\n"
        f"- Use scene_id format like ch{outline.chapter_index:02d}_sc01, ch{outline.chapter_index:02d}_sc02, ...\n"
        "- Every SceneBeat MUST set chapter_index equal to "
        f"{outline.chapter_index}.\n"
        "- Spoken documentary cadence: write short, punchy sentences meant to be spoken aloud "
        "(target average 10-16 words; mix crisp 5-word beats with clear explanations). "
        "Use natural spoken contractions (don't, it's, that's, you're, wasn't) and active conversational rhythm — "
        "zero stiff academic essay phrasing ('furthermore', 'moreover', 'consequently', 'it is', 'do not').\n"
        "- Ground every beat in concrete scenes, real numbers, and verifiable actions.\n"
        "- Anti-metronomic pause directives (pause_after_ms in 200..750): use 250 for crisp sentence continuation, "
        "450 for conceptual pivot, and 650 for high-impact reveal (vary across scenes!).\n"
        "- Populate claims_grounded with specific factual claims used in each beat.\n"
        "- Strictly avoid banned AI clichés: " + _BANNED_CLICHES_TEXT + ".\n\n"
        "Return ONLY valid JSON matching ChapterScript."
    )


def _build_critic_prompt(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    outline: ChapterOutline,
    draft_chapter: ChapterScript,
) -> str:
    draft_json = json.dumps(draft_chapter.model_dump(mode="json"), ensure_ascii=False)
    channel_block = format_channel_prompt_block(config)
    episode_target_words = _target_total_words(config.target_duration_sec, int(ast.target_wpm or 155))
    per_ch_floor = max(35, int(round((episode_target_words / float(max(1, len(ast.chapters)))) * 0.9)))
    min_keep_words = max(int(outline.estimated_words * 0.9), per_ch_floor)
    return (
        f"Run Pass 3 Critic & Grounding Pass on ChapterScript chapter_index={outline.chapter_index}.\n"
        f"Topic: {config.topic}\n"
        f"Target WPM: {ast.target_wpm}\n"
        f"Target chapter-closing narrative transition (weave into the final beat's narration_text; do NOT emit any JSON key for it): {outline.re_hook_open_loop}\n"
        f"{channel_block}\n"
        f"Draft ChapterScript:\n{draft_json}\n\n"
        "Critic Checklist (enforce ALL items):\n"
        "1. Enforce spoken documentary cadence: break up long academic sentences into short, punchy spoken beats "
        "(target average 10-16 words; mix 5-word hits with clear explanations), swap stiff essay connectors "
        "('furthermore', 'moreover', 'consequently', 'it is', 'do not') for natural spoken contractions "
        "(don't, it's, that's, you're, wasn't), use direct active voice, and strip filler.\n"
        "2. Enforce cognitive-load alternation (abstract concept <-> concrete real-world example with vivid scenes/numbers).\n"
        "3. Flag or remove unverified numeric claims (never invent unsupported statistics; record any flagged claims in unverified_claims).\n"
        "4. Zero banned AI clichés: " + _BANNED_CLICHES_TEXT + ".\n"
        "5. Anti-metronomic pause variance: if >= 3 scenes, pause_after_ms values MUST vary across scenes (e.g. 250, 450, 650).\n"
        f"6. Preserve chapter_index={outline.chapter_index} on ChapterScript and every SceneBeat, and preserve chapter length (~{min_keep_words}+ spoken words total so episode pacing hits target duration).\n"
        f"7. Allowed top-level ChapterScript JSON keys ONLY: [{_CHAPTER_SCRIPT_KEYS_TEXT}]. Allowed SceneBeat keys inside \"beats\" ONLY: [{_SCENE_BEAT_KEYS_TEXT}]. Do NOT add extra keys (never emit \"re_hook_open_loop\").\n\n"
        "Return ONLY valid JSON matching ChapterScript."
    )


def _estimate_initial_chapter_marks(
    ast: NarrativeAST, chapters: list[ChapterScript]
) -> list[dict[str, Any]]:
    wpm = float(ast.target_wpm or 155)
    cursor_sec = 0
    marks: list[dict[str, Any]] = []
    for idx, ch in enumerate(chapters):
        mm = cursor_sec // 60
        ss = cursor_sec % 60
        marks.append(
            {
                "timestamp_mmss": f"{mm:02d}:{ss:02d}",
                "start_sec": cursor_sec,
                "title": ch.title,
            }
        )
        word_count = sum(len(beat.narration_text.split()) for beat in ch.beats)
        pause_sec = sum(beat.pause_after_ms for beat in ch.beats) / 1000.0
        est_sec = max(15, int(round((word_count / wpm) * 60.0 + pause_sec)))
        if idx < len(chapters) - 1:
            cursor_sec += est_sec
    return marks


def _build_packaging_prompt(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    chapters: list[ChapterScript],
) -> str:
    est_marks = _estimate_initial_chapter_marks(ast, chapters)
    chapter_summaries = [
        {
            "chapter_index": ch.chapter_index,
            "title": ch.title,
            "beat_count": len(ch.beats),
            "opening_line": ch.beats[0].narration_text if ch.beats else "",
        }
        for ch in chapters
    ]
    channel_block = format_channel_prompt_block(config)
    return (
        "Generate CTR PackagingKit JSON for this completed Track-B documentary script.\n"
        f"Episode slug: {config.episode_slug}\n"
        f"Topic: {config.topic}\n"
        f"First 5s promise hook: {ast.first_5s_promise_hook}\n"
        f"0-30s curiosity hook: {ast.hook_0_to_30s}\n"
        f"{channel_block}"
        f"Chapters summary: {json.dumps(chapter_summaries, ensure_ascii=False)}\n"
        f"Initial estimated chapter markers: {json.dumps(est_marks, ensure_ascii=False)}\n\n"
        "Packaging Requirements:\n"
        "1. titles: Exactly 5 curiosity-gap YouTube titles (no clickbait lies, zero banned clichés).\n"
        "2. thumbnail_blueprints: Exactly 3 ThumbnailBlueprint objects, each with concept_name, "
        "focal_subject (1 primary subject), contrast_scheme, and overlay_text (strictly 1 to 4 words).\n"
        "3. first_5s_alignment_verdict: Boolean confirming whether first_5s_promise_hook directly "
        "delivers on titles[0] and the thumbnail blueprints.\n"
        "4. youtube_description: Compelling documentary summary.\n"
        "5. youtube_chapters: List of YouTubeChapterMark starting at timestamp_mmss='00:00' (start_sec=0) "
        "with strictly increasing start_sec values matching timestamp_mmss.\n\n"
        "Return ONLY valid JSON matching PackagingKit."
    )


def generate_narrative_ast(
    config: TrackBJobConfig,
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    *,
    _stats: dict[str, Any] | None = None,
) -> NarrativeAST:
    """Pass 1: Generate or load cached NarrativeAST enforcing [INV-05] retention rules."""
    min_chapters, max_chapters = recommended_chapter_bounds(config.target_duration_sec)
    cache_payload: dict[str, Any] = {
        "prompt_version": SCRIPT_ENGINE_PROMPT_VERSION,
        "episode_slug": config.episode_slug,
        "topic": config.topic,
        "target_duration_sec": config.target_duration_sec,
        "min_chapters": min_chapters,
        "max_chapters": max_chapters,
    }
    ch_sig = channel_cache_signature(config)
    if ch_sig is not None:
        cache_payload["channel_context"] = ch_sig
    cache_key = build_stage_cache_key("ast", cache_payload)
    cached_data = cache.get_json(cache_key)
    if cached_data is not None:
        ast = NarrativeAST.model_validate(cached_data)
        validate_narrative_ast(
            ast, min_chapters=min_chapters, max_chapters=max_chapters
        )
        _record_cache_outcome(_stats, kind="ast", hit=True)
        return ast

    _record_cache_outcome(_stats, kind="ast", hit=False)
    user_prompt = _build_ast_prompt(config, min_chapters, max_chapters)
    ast = llm.generate_structured(
        _AST_SYSTEM_PROMPT,
        user_prompt,
        NarrativeAST,
        max_schema_repairs=config.max_schema_repairs,
        validator_fn=lambda parsed: validate_narrative_ast(
            parsed, min_chapters=min_chapters, max_chapters=max_chapters
        ),
    )
    validate_narrative_ast(ast, min_chapters=min_chapters, max_chapters=max_chapters)
    cache.put_json(
        cache_key,
        ast.model_dump(mode="json"),
        metadata={"stage": "ast", "episode_slug": config.episode_slug},
    )
    return ast


def generate_grounded_chapters(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    *,
    _stats: dict[str, Any] | None = None,
) -> list[ChapterScript]:
    """Passes 2 & 3: Write and independently ground chapters one-by-one with SHA-256 resume."""
    ast_hash = sha256_data(ast)
    rolling_state = cap_words(
        f"Opening hook premise: {ast.first_5s_promise_hook}",
        ROLLING_STATE_MAX_WORDS,
    )
    grounded_chapters: list[ChapterScript] = []

    ch_sig = channel_cache_signature(config)
    for outline in ast.chapters:
        rolling_state_hash = sha256_data({"rolling_state": rolling_state})
        draft_payload: dict[str, Any] = {
            "prompt_version": SCRIPT_ENGINE_PROMPT_VERSION,
            "episode_slug": config.episode_slug,
            "ast_hash": ast_hash,
            "chapter_index": outline.chapter_index,
            "rolling_state_sha256": rolling_state_hash,
        }
        if ch_sig is not None:
            draft_payload["channel_context"] = ch_sig
        draft_key = build_stage_cache_key("chapter_draft", draft_payload)
        cached_draft = cache.get_json(draft_key)

        if cached_draft is not None:
            draft_chapter = ChapterScript.model_validate(cached_draft)
            validate_chapter_grounding(
                draft_chapter,
                expected_chapter_index=outline.chapter_index,
                enforce_pause_variance=False,
            )
            _record_cache_outcome(_stats, kind="chapter_draft", hit=True)
        else:
            _record_cache_outcome(_stats, kind="chapter_draft", hit=False)
            draft_prompt = _build_draft_prompt(config, ast, outline, rolling_state)
            draft_chapter = llm.generate_structured(
                _DRAFT_SYSTEM_PROMPT,
                draft_prompt,
                ChapterScript,
                max_schema_repairs=config.max_schema_repairs,
                validator_fn=lambda parsed, idx=outline.chapter_index: validate_chapter_grounding(
                    parsed,
                    expected_chapter_index=idx,
                    enforce_pause_variance=False,
                ),
            )
            validate_chapter_grounding(
                draft_chapter,
                expected_chapter_index=outline.chapter_index,
                enforce_pause_variance=False,
            )
            cache.put_json(
                draft_key,
                draft_chapter.model_dump(mode="json"),
                metadata={
                    "stage": "chapter_draft",
                    "episode_slug": config.episode_slug,
                    "chapter_index": outline.chapter_index,
                },
            )

        draft_hash = sha256_data(draft_chapter)
        grounded_payload: dict[str, Any] = {
            "prompt_version": SCRIPT_ENGINE_PROMPT_VERSION,
            "episode_slug": config.episode_slug,
            "ast_hash": ast_hash,
            "chapter_index": outline.chapter_index,
            "draft_hash": draft_hash,
        }
        if ch_sig is not None:
            grounded_payload["channel_context"] = ch_sig
        grounded_key = build_stage_cache_key("chapter_grounded", grounded_payload)
        cached_grounded = cache.get_json(grounded_key)

        if cached_grounded is not None:
            grounded_chapter = ChapterScript.model_validate(cached_grounded)
            validate_chapter_grounding(
                grounded_chapter,
                expected_chapter_index=outline.chapter_index,
                enforce_pause_variance=True,
            )
            _record_cache_outcome(_stats, kind="chapter_grounded", hit=True)
        else:
            _record_cache_outcome(_stats, kind="chapter_grounded", hit=False)
            critic_prompt = _build_critic_prompt(config, ast, outline, draft_chapter)
            grounded_chapter = llm.generate_structured(
                _CRITIC_SYSTEM_PROMPT,
                critic_prompt,
                ChapterScript,
                max_schema_repairs=config.max_schema_repairs,
                validator_fn=lambda parsed, idx=outline.chapter_index: validate_chapter_grounding(
                    parsed,
                    expected_chapter_index=idx,
                    enforce_pause_variance=True,
                ),
            )
            validate_chapter_grounding(
                grounded_chapter,
                expected_chapter_index=outline.chapter_index,
                enforce_pause_variance=True,
            )
            cache.put_json(
                grounded_key,
                grounded_chapter.model_dump(mode="json"),
                metadata={
                    "stage": "chapter_grounded",
                    "episode_slug": config.episode_slug,
                    "chapter_index": outline.chapter_index,
                },
            )

        grounded_chapters.append(grounded_chapter)
        rolling_state = update_rolling_narrative_state(
            rolling_state,
            outline,
            grounded_chapter,
            max_words=ROLLING_STATE_MAX_WORDS,
        )

    return grounded_chapters


def generate_packaging_kit(
    config: TrackBJobConfig,
    ast: NarrativeAST,
    chapters: list[ChapterScript],
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    *,
    _stats: dict[str, Any] | None = None,
) -> PackagingKit:
    """CTR Packaging pass: Generate or load cached PackagingKit from grounded chapters."""
    ast_hash = sha256_data(ast)
    chapters_hash = sha256_data([ch.model_dump(mode="json") for ch in chapters])
    pkg_payload: dict[str, Any] = {
        "prompt_version": SCRIPT_ENGINE_PROMPT_VERSION,
        "episode_slug": config.episode_slug,
        "ast_hash": ast_hash,
        "chapters_hash": chapters_hash,
    }
    ch_sig = channel_cache_signature(config)
    if ch_sig is not None:
        pkg_payload["channel_context"] = ch_sig
    pkg_key = build_stage_cache_key("packaging", pkg_payload)
    cached_pkg = cache.get_json(pkg_key)
    if cached_pkg is not None:
        packaging = PackagingKit.model_validate(cached_pkg)
        _record_cache_outcome(_stats, kind="packaging", hit=True)
        return packaging

    _record_cache_outcome(_stats, kind="packaging", hit=False)
    packaging_prompt = _build_packaging_prompt(config, ast, chapters)
    packaging = llm.generate_structured(
        _PACKAGING_SYSTEM_PROMPT,
        packaging_prompt,
        PackagingKit,
        max_schema_repairs=config.max_schema_repairs,
    )
    cache.put_json(
        pkg_key,
        packaging.model_dump(mode="json"),
        metadata={"stage": "packaging", "episode_slug": config.episode_slug},
    )
    return packaging


def _atomic_write_json(dest: Path, data: Any) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    payload_bytes = (
        json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    ).encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _extract_llm_stats(llm: TrackBLLMClient) -> dict[str, Any]:
    if hasattr(llm, "get_telemetry") and callable(llm.get_telemetry):
        return dict(llm.get_telemetry())
    return {
        "calls_made": getattr(llm, "calls_made", 0),
        "failovers_triggered": getattr(llm, "failovers_triggered", 0),
        "repairs_used": getattr(llm, "repairs_used", 0),
        "estimated_tokens": getattr(llm, "estimated_tokens", 0),
    }


def run_script_pipeline(
    config: TrackBJobConfig,
    llm: TrackBLLMClient,
    cache: ContentAddressedCache,
    out_dir: Path | str | None = None,
) -> dict[str, Any]:
    """Execute full cached 4-pass script compiler and optionally write workspace JSON."""
    cache_stats = _new_cache_stats()

    ast = generate_narrative_ast(config, llm, cache, _stats=cache_stats)
    chapters = generate_grounded_chapters(
        config, ast, llm, cache, _stats=cache_stats
    )
    packaging = generate_packaging_kit(
        config, ast, chapters, llm, cache, _stats=cache_stats
    )
    llm_stats = _extract_llm_stats(llm)

    if out_dir is not None:
        workspace = Path(out_dir)
        workspace.mkdir(parents=True, exist_ok=True)
        _atomic_write_json(
            workspace / "narrative_ast.json", ast.model_dump(mode="json")
        )
        _atomic_write_json(
            workspace / "chapters.json",
            [chapter.model_dump(mode="json") for chapter in chapters],
        )
        _atomic_write_json(
            workspace / "packaging_kit.json", packaging.model_dump(mode="json")
        )
        _atomic_write_json(
            workspace / "script_pipeline_manifest.json",
            {
                "episode_slug": config.episode_slug,
                "prompt_version": SCRIPT_ENGINE_PROMPT_VERSION,
                "chapter_count": len(chapters),
                "cache_stats": cache_stats,
                "llm_stats": llm_stats,
            },
        )

    return {
        "ast": ast,
        "chapters": chapters,
        "packaging": packaging,
        "cache_stats": cache_stats,
        "llm_stats": llm_stats,
    }


def _derive_slug(topic: str) -> str:
    lowered = re.sub(r"[^a-z0-9]+", "-", topic.lower()).strip("-")
    slug = lowered[:80].strip("-")
    return slug if len(slug) >= 2 else "track-b-episode"


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Track-B 4-Pass Documentary Script & CTR Packaging Compiler",
    )
    parser.add_argument(
        "--topic",
        required=True,
        help="Documentary topic or thesis statement.",
    )
    parser.add_argument(
        "--slug",
        default=None,
        help="Episode slug matching ^[a-z0-9]+(?:-[a-z0-9]+)*$ (derived from topic if omitted).",
    )
    parser.add_argument(
        "--duration",
        type=int,
        default=None,
        help="Target documentary duration in seconds (default: channel default or 105).",
    )
    parser.add_argument(
        "--channel-slug",
        default="",
        help="Optional Track-B channel profile slug to inject niche/tone/rules.",
    )
    parser.add_argument(
        "--cache-dir",
        default=str(DEFAULT_CACHE_ROOT),
        help="Directory for ContentAddressedCache (default: .cache/track_b).",
    )
    parser.add_argument(
        "--out-dir",
        default=None,
        help="Optional directory to write narrative_ast.json, chapters.json, and packaging_kit.json.",
    )
    parser.add_argument(
        "--no-vault",
        action="store_true",
        help="Skip Supabase public.track_b_vault lookup and read env credentials only.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    slug = args.slug or _derive_slug(args.topic)
    ch_slug = (args.channel_slug or "").strip() or None
    ch_profile = (
        resolve_channel_profile(ch_slug, fallback_to_builtins=True)
        if ch_slug
        else None
    )
    resolved_duration = (
        args.duration
        if args.duration is not None
        else (ch_profile.default_target_duration_sec if ch_profile else 105)
    )
    config = TrackBJobConfig(
        episode_slug=slug,
        topic=args.topic,
        target_duration_sec=resolved_duration,
        channel_slug=ch_slug,
        channel_profile=ch_profile,
    )
    credentials = load_failover_credentials(allow_vault=not args.no_vault)
    if not credentials:
        sys.stderr.write(
            "[track_b.script_engine] ERROR: No LLM credentials found in environment or vault.\n"
        )
        sys.stderr.flush()
        return 1

    llm = TrackBLLMClient(credentials=credentials)
    cache = ContentAddressedCache(root=args.cache_dir)

    try:
        result = run_script_pipeline(config, llm, cache, out_dir=args.out_dir)
    except LLMClientError as exc:
        secret_vals = [c.api_key for c in credentials]
        sys.stderr.write(
            f"[track_b.script_engine] ERROR: {scrub_text(str(exc), secret_vals)}\n"
        )
        sys.stderr.flush()
        return 2

    summary = {
        "episode_slug": config.episode_slug,
        "chapters_compiled": len(result["chapters"]),
        "top_title": result["packaging"].titles[0],
        "first_5s_alignment_verdict": result["packaging"].first_5s_alignment_verdict,
        "cache_stats": result["cache_stats"],
        "llm_stats": result["llm_stats"],
    }
    sys.stdout.write(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "ROLLING_STATE_MAX_WORDS",
    "SCRIPT_ENGINE_PROMPT_VERSION",
    "cap_words",
    "generate_grounded_chapters",
    "generate_narrative_ast",
    "generate_packaging_kit",
    "main",
    "recommended_chapter_bounds",
    "run_script_pipeline",
    "update_rolling_narrative_state",
    "validate_anti_metronomic_pauses",
    "validate_chapter_grounding",
    "validate_narrative_ast",
]
