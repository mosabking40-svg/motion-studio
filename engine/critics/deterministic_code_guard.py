"""Tier 2: Deterministic Code Guard (`engine/critics/deterministic_code_guard.py`).

100% mathematical, deterministic local guard ($0 cost, ZERO LLM calls) with
strict veto power and direct programmatic mutations on `storyboard.json`:
1. Zero-Cutoff Duration Lock: totalFrames >= ceil(audioDurationSec * fps) + 15
2. Sentence-Boundary Slicing Lock: detects & repairs mid-clause splits / 1-word orphans
3. Absolute Primitive Asset Ban: strips 👤 / placeholders / clipart / AssetGuard pixel failures
4. Card Density & Anti-Verbatim Rules: 2-3 list items ONLY, 3-6 words, never verbatim subtitle
5. FocalPoint & Confidence Gate: validates {x:0..100, y:0..100}; confidence < 0.80 -> clean_typography
"""

from __future__ import annotations

import copy
from dataclasses import asdict, dataclass, field
import logging
import math
from pathlib import Path
import re
from typing import Any, Sequence

from engine.core.blueprints import get_blueprint
from engine.core.locks import (
    _ends_with_boundary_punct,
    _normalize_ar_token,
    compute_locked_total_frames,
    enforce_card_copy_constraints,
    has_orphaned_word_split,
    probe_audio_duration_sec,
    slice_arabic_sentences,
    validate_card_list_count,
)
from engine.core.technique_router import (
    CONFIDENCE_FALLBACK_THRESHOLD,
    TECHNIQUE_REGISTRY,
    apply_technique_routing_to_scene,
)
from engine.critics.common import (
    ENV_ENABLE_CODE_GUARD,
    MEDIA_REF_KEYS,
    clear_scene_media_fields,
    get_scene_narration,
    is_critic_enabled,
    set_scene_narration,
)
from engine.editorial.script_validator import normalize_arabic_for_match, strip_diacritics
from engine.guards.asset_guard import (
    contains_banned_placeholder,
    inspect_image_asset,
    validate_scene_asset,
)

_LOGGER = logging.getLogger(__name__)

_CARD_HEADLINE_KEYS: tuple[str, ...] = ("hookHeadline", "secondaryText", "headline", "cardHeadline")
_LIST_KEYS: tuple[str, ...] = ("steps", "items", "bullets", "list_items", "dossier_items")
_STOP_WORDS_AR: frozenset[str] = frozenset(
    {
        "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "ما", "لا", "لم", "لن",
        "أو", "او", "ثم", "لكن", "و", "هذا", "هذه", "التي", "الذي", "عندما", "لماذا", "كيف",
        "كل", "بين", "مع", "هو", "هي", "كان", "قد", "انه", "انها",
    }
)
_DANGLING_TAIL_TOKENS: frozenset[str] = frozenset(
    {
        "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "لأن", "لان",
        "و", "أو", "او", "ثم", "لكن", "ولكن", "حيث", "بينما", "عندما", "بل", "كي", "إذا", "اذا",
    }
)
_CLAUSE_CONJUNCTIONS_RE = re.compile(
    r"\s+(?=(?:لكن|ولكن|بينما|إلا\s+أن|حيث|لأن|عندما|بل|ثم|وتبدأ|ويبدأ|فتبدأ|فيبدأ|أما)\s+)"
)


@dataclass
class CodeGuardViolation:
    rule: str
    severity: str
    scene_index: int | None
    scene_id: str | None
    message: str
    repaired: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class CodeGuardRepair:
    tier: str
    rule: str
    scene_index: int | None
    scene_id: str | None
    field: str
    before: Any
    after: Any
    summary: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class CodeGuardReport:
    status: str
    passed: bool
    score: float
    violations_found: list[dict[str, Any]] = field(default_factory=list)
    applied_repairs: list[dict[str, Any]] = field(default_factory=list)
    skipped: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _resolve_audio_duration_sec(
    storyboard: dict[str, Any],
    *,
    audio_path: str | Path | None = None,
    timings: dict[str, Any] | None = None,
    fps: int = 60,
) -> float | None:
    for key in ("probedAudioDurationSec", "audioDurationSec", "audio_duration_sec"):
        raw = storyboard.get(key)
        if isinstance(raw, (int, float)) and math.isfinite(float(raw)) and float(raw) > 0:
            return float(raw)

    if isinstance(timings, dict):
        if isinstance(timings.get("audioDurationMs"), (int, float)) and float(timings["audioDurationMs"]) > 0:
            return float(timings["audioDurationMs"]) / 1000.0
        if isinstance(timings.get("totalDurationSec"), (int, float)) and float(timings["totalDurationSec"]) > 0:
            return float(timings["totalDurationSec"])
        if isinstance(timings.get("totalMs"), (int, float)) and float(timings["totalMs"]) > 0:
            return float(timings["totalMs"]) / 1000.0

    cand_audio = Path(audio_path) if audio_path else None
    if cand_audio is None and storyboard.get("slug"):
        cand_audio = Path("public") / "assets" / str(storyboard["slug"]) / "voice.mp3"
    if cand_audio is not None and cand_audio.is_file():
        return probe_audio_duration_sec(cand_audio)
    return None


def _current_scene_frames(scene: dict[str, Any], fps: int) -> int:
    for fk in ("durationFrames", "duration_frames"):
        val = scene.get(fk)
        if isinstance(val, (int, float)) and float(val) > 0:
            return int(math.ceil(float(val)))
    est = scene.get("estimatedDurationSec")
    if isinstance(est, (int, float)) and float(est) > 0:
        return max(1, int(round(float(est) * fps)))
    return max(1, int(round(3.5 * fps)))


def _norm_compare(text: str) -> str:
    return " ".join(_normalize_ar_token(w) for w in (text or "").split() if _normalize_ar_token(w))


def _make_non_verbatim_concise_copy(
    raw_text: str,
    subtitle_text: str,
    *,
    min_words: int = 3,
    max_words: int = 6,
) -> str:
    """Condense card copy to 3-6 words while guaranteeing it never matches `subtitle_text` verbatim."""
    res = enforce_card_copy_constraints(
        raw_text,
        subtitle_text=subtitle_text,
        min_words=min_words,
        max_words=max_words,
    )
    candidate = str(res["headline"] or "").strip()
    sub_norm = _norm_compare(subtitle_text)
    cand_norm = _norm_compare(candidate)

    if cand_norm == sub_norm or not candidate:
        words = [w for w in strip_diacritics(candidate or raw_text).split() if w.strip()]
        # Never strip negation/function words (`لا`, `ما`, `في`, `هذا`); take a grammatical clause
        if len(words) >= 4:
            candidate = " ".join(words[: min(4, max_words)])
        elif len(words) >= 2:
            core = " ".join(words[:3])
            candidate = f"جوهر الفكرة: {core}" if len(core.split()) <= 3 else core
        else:
            candidate = f"مبدأ نفسي: {candidate or raw_text}".strip()

    # Enforce strict 3..6 word bounds without dropping interior function words
    c_words = candidate.split()
    if len(c_words) > max_words:
        c_words = c_words[:max_words]
    elif 0 < len(c_words) < min_words:
        sub_clauses = [
            p.strip(" :-—،.")
            for p in re.split(r"[:—–،؛.!؟\n]+", strip_diacritics(subtitle_text))
            if p.strip()
        ]
        chosen_clause = next((cl.split() for cl in sub_clauses if min_words <= len(cl.split()) <= max_words), None)
        if chosen_clause and _norm_compare(" ".join(chosen_clause)) != sub_norm:
            c_words = chosen_clause
        else:
            sub_words = [
                w.strip("،.؟!:؛")
                for w in strip_diacritics(subtitle_text).split()
                if _normalize_ar_token(w) and _normalize_ar_token(w) not in _STOP_WORDS_AR
            ]
            existing_norm = {_normalize_ar_token(w) for w in c_words}
            for sw in sub_words:
                if _normalize_ar_token(sw) not in existing_norm:
                    c_words.append(sw)
                    existing_norm.add(_normalize_ar_token(sw))
                if len(c_words) >= min_words:
                    break
            if len(c_words) < min_words:
                for pad in ("النفسي", "الموثق", "الحاسم"):
                    if len(c_words) >= min_words:
                        break
                    if _normalize_ar_token(pad) not in existing_norm:
                        c_words.append(pad)

    final = " ".join(c_words[:max_words]).strip()
    if _norm_compare(final) == sub_norm:
        f_words = final.split()
        if len(f_words) > min_words:
            final = " ".join(f_words[:-1])
        else:
            final = " ".join(["مفهوم", *f_words][:max_words])
    return final


def _repair_sentence_pair(left_text: str, right_text: str) -> tuple[str, str]:
    """Repair truncated Arabic split or 1-word orphan across two adjacent scenes."""
    combined = re.sub(r"\s+", " ", f"{left_text.strip()} {right_text.strip()}").strip()
    if not combined:
        return left_text, right_text

    # 1. Try package 1 deterministic Arabic sentence-boundary slicer
    slices = slice_arabic_sentences(combined, max_words_per_slice=16, min_words_per_slice=3)
    if len(slices) >= 2 and not has_orphaned_word_split(slices):
        left_out = slices[0].strip()
        right_out = " ".join(slices[1:]).strip()
        if len(left_out.split()) >= 2 and len(right_out.split()) >= 2:
            return left_out, right_out

    # 2. Check dangling preposition/conjunction at end of left_text or conjunction inside left_text
    left_words = left_text.strip().split()
    right_words = right_text.strip().split()
    if left_words:
        last_bare = normalize_arabic_for_match(left_words[-1].strip("،.؟!:؛"))
        if last_bare in _DANGLING_TAIL_TOKENS and len(left_words) >= 3:
            moved = left_words.pop()
            left_body = " ".join(left_words).rstrip("،, ")
            if not _ends_with_boundary_punct(left_body):
                left_body = f"{left_body}،"
            right_body = f"{moved} {right_text.strip()}".strip()
            if len(left_body.split()) >= 2 and len(right_body.split()) >= 2:
                return left_body, right_body

    # 3. Try splitting combined sentence at Arabic clause conjunction boundary
    clause_parts = [c.strip() for c in _CLAUSE_CONJUNCTIONS_RE.split(combined) if c.strip()]
    if len(clause_parts) >= 2:
        l_cand = clause_parts[0].rstrip("،, ")
        r_cand = " ".join(clause_parts[1:]).strip()
        if len(l_cand.split()) >= 2 and len(r_cand.split()) >= 2:
            if not _ends_with_boundary_punct(l_cand):
                l_cand = f"{l_cand}،"
            return l_cand, r_cand

    # 4. If one side has < 2 words (orphan), pull/balance cleanly at clause or midpoint >= 3 words
    all_words = combined.split()
    if len(all_words) >= 6:
        mid = max(3, min(len(all_words) - 3, len(left_words) if len(left_words) >= 3 else len(all_words) // 2))
        l_cand = " ".join(all_words[:mid]).rstrip("،, ")
        r_cand = " ".join(all_words[mid:]).strip()
        if not _ends_with_boundary_punct(l_cand):
            l_cand = f"{l_cand}،"
        return l_cand, r_cand

    return left_text, right_text


def _has_any_image_ref(scene: dict[str, Any]) -> bool:
    for key in MEDIA_REF_KEYS:
        val = scene.get(key)
        if isinstance(val, str) and val.strip():
            return True
    if isinstance(scene.get("assets"), list):
        for asset in scene["assets"]:
            if isinstance(asset, dict) and (asset.get("localPath") or asset.get("filename")):
                return True
    return False


def _resolve_local_image_path(raw_ref: str, base_dir: Path | None) -> Path | None:
    if not raw_ref or raw_ref.startswith(("http://", "https://", "data:")):
        return None
    p = Path(raw_ref)
    if p.is_file():
        return p
    if base_dir is not None:
        rel = base_dir / raw_ref.lstrip("/\\")
        if rel.is_file():
            return rel
    repo_root = Path(__file__).resolve().parent.parent.parent
    for cand in (repo_root / raw_ref.lstrip("/\\"), repo_root / "public" / raw_ref.lstrip("/\\")):
        if cand.is_file():
            return cand
    return None


class DeterministicCodeGuard:
    """Tier 2 $0 Deterministic Code Guard with strict veto power & programmatic repairs."""

    def __init__(self, *, auto_repair: bool = True) -> None:
        self.auto_repair = bool(auto_repair)

    def evaluate_and_repair(
        self,
        storyboard: dict[str, Any],
        *,
        audio_path: str | Path | None = None,
        audio_duration_sec: float | None = None,
        timings: dict[str, Any] | None = None,
        base_dir: str | Path | None = None,
        verify_disk_assets: bool = True,
        enabled: bool | None = None,
    ) -> tuple[CodeGuardReport, dict[str, Any]]:
        """Run all 5 deterministic mathematical checks and apply direct repairs to `storyboard`."""
        working = copy.deepcopy(storyboard)
        if not is_critic_enabled(ENV_ENABLE_CODE_GUARD, enabled):
            _LOGGER.info("[deterministic-code-guard] Skipped because %s is disabled.", ENV_ENABLE_CODE_GUARD)
            return (
                CodeGuardReport(
                    status="skipped",
                    passed=True,
                    score=100.0,
                    skipped=True,
                ),
                working,
            )

        violations: list[CodeGuardViolation] = []
        repairs: list[CodeGuardRepair] = []
        base_path = Path(base_dir) if base_dir else None

        scenes = working.get("scenes")
        if not isinstance(scenes, list) or not scenes:
            violations.append(
                CodeGuardViolation(
                    rule="empty_storyboard",
                    severity="high",
                    scene_index=None,
                    scene_id=None,
                    message="Storyboard contains zero scenes (hard veto).",
                    repaired=False,
                )
            )
            return (
                CodeGuardReport(
                    status="failed",
                    passed=False,
                    score=0.0,
                    violations_found=[v.to_dict() for v in violations],
                    applied_repairs=[],
                ),
                working,
            )

        blueprint_id = str(
            working.get("blueprint_id")
            or ("athar_youtube_ar" if working.get("platform") == "youtube" else "athar_tiktok_ar")
        ).strip()
        bp = get_blueprint(blueprint_id)
        fps = int(working.get("fps") or (timings or {}).get("fps") or bp.fps or 60)
        tail_frames = 15

        # ------------------------------------------------------------------
        # CHECK 1: Zero-Cutoff Duration Lock (totalFrames >= ceil(audioSec * fps) + 15)
        # ------------------------------------------------------------------
        resolved_audio_sec = (
            float(audio_duration_sec)
            if (audio_duration_sec is not None and math.isfinite(audio_duration_sec) and audio_duration_sec > 0)
            else _resolve_audio_duration_sec(working, audio_path=audio_path, timings=timings, fps=fps)
        )
        if resolved_audio_sec is not None and resolved_audio_sec > 0:
            required_frames = compute_locked_total_frames(
                1, resolved_audio_sec, fps=fps, tail_frames=tail_frames
            )
            explicit_total = None
            for tk in ("lockedTotalFrames", "totalFrames", "total_frames"):
                if isinstance(working.get(tk), (int, float)) and int(working[tk]) > 0:
                    explicit_total = int(working[tk])
                    break
            scene_frames_list = [_current_scene_frames(sc, fps) for sc in scenes if isinstance(sc, dict)]
            scene_sum = sum(scene_frames_list)
            current_total = explicit_total if explicit_total is not None else scene_sum

            if current_total < required_frames or scene_sum < required_frames:
                delta_from_current = required_frames - min(current_total, scene_sum)
                viol = CodeGuardViolation(
                    rule="zero_cutoff_duration_lock",
                    severity="high",
                    scene_index=len(scenes) - 1,
                    scene_id=str(scenes[-1].get("id") or f"Scene{len(scenes):02d}"),
                    message=(
                        f"Total frames ({min(current_total, scene_sum)}) < required zero-cutoff "
                        f"frames ceil({resolved_audio_sec:.3f}*{fps})+15 = {required_frames}."
                    ),
                    repaired=self.auto_repair,
                )
                violations.append(viol)
                if self.auto_repair:
                    last_idx = len(scenes) - 1
                    last_sc = scenes[last_idx]
                    before_state = {
                        "totalFrames": working.get("totalFrames"),
                        "lockedTotalFrames": working.get("lockedTotalFrames"),
                        "last_scene_durationFrames": last_sc.get("durationFrames"),
                        "last_scene_estimatedDurationSec": last_sc.get("estimatedDurationSec"),
                    }
                    scene_delta = max(0, required_frames - scene_sum)
                    old_last_frames = scene_frames_list[-1] if scene_frames_list else 1
                    new_last_frames = old_last_frames + scene_delta
                    if "durationFrames" in last_sc:
                        last_sc["durationFrames"] = new_last_frames
                    if "duration_frames" in last_sc:
                        last_sc["duration_frames"] = new_last_frames
                    if "endFrame" in last_sc and isinstance(last_sc.get("startFrame"), (int, float)):
                        last_sc["endFrame"] = int(last_sc["startFrame"]) + new_last_frames
                    if "estimatedDurationSec" in last_sc or "durationFrames" not in last_sc:
                        last_sc["estimatedDurationSec"] = round(new_last_frames / float(max(1, fps)), 3)

                    new_total = max(required_frames, scene_sum + scene_delta)
                    working["lockedTotalFrames"] = new_total
                    working["totalFrames"] = new_total
                    if "total_frames" in working:
                        working["total_frames"] = new_total
                    working["probedAudioDurationSec"] = round(resolved_audio_sec, 4)

                    repairs.append(
                        CodeGuardRepair(
                            tier="code_guard",
                            rule="zero_cutoff_duration_lock",
                            scene_index=last_idx,
                            scene_id=str(last_sc.get("id") or f"Scene{last_idx + 1:02d}"),
                            field="totalFrames",
                            before=before_state,
                            after={
                                "totalFrames": working["totalFrames"],
                                "lockedTotalFrames": working["lockedTotalFrames"],
                                "frame_delta": delta_from_current,
                                "last_scene_durationFrames": last_sc.get("durationFrames"),
                                "last_scene_estimatedDurationSec": last_sc.get("estimatedDurationSec"),
                            },
                            summary=f"Extended final scene and locked totalFrames +{delta_from_current} frames -> {new_total}.",
                        )
                    )

        # ------------------------------------------------------------------
        # CHECK 2: Sentence-Boundary Slicing Lock
        # ------------------------------------------------------------------
        if len(scenes) > 1:
            for idx in range(len(scenes) - 1):
                cur_sc = scenes[idx]
                nxt_sc = scenes[idx + 1]
                if not isinstance(cur_sc, dict) or not isinstance(nxt_sc, dict):
                    continue
                cur_narr = get_scene_narration(cur_sc)
                nxt_narr = get_scene_narration(nxt_sc)
                if not cur_narr or not nxt_narr:
                    continue

                cur_words = cur_narr.split()
                nxt_words = nxt_narr.split()
                cur_tail_bare = normalize_arabic_for_match(cur_words[-1].strip("،.؟!:؛")) if cur_words else ""
                orphan_or_midcut = (
                    has_orphaned_word_split([cur_narr, nxt_narr])
                    or len(cur_words) < 2
                    or len(nxt_words) < 2
                    or cur_tail_bare in _DANGLING_TAIL_TOKENS
                )
                if orphan_or_midcut:
                    sid_cur = str(cur_sc.get("id") or f"Scene{idx + 1:02d}")
                    sid_nxt = str(nxt_sc.get("id") or f"Scene{idx + 2:02d}")
                    violations.append(
                        CodeGuardViolation(
                            rule="sentence_boundary_slicing_lock",
                            severity="high",
                            scene_index=idx,
                            scene_id=sid_cur,
                            message=f"Truncated Arabic sentence or orphaned word detected across {sid_cur} -> {sid_nxt}.",
                            repaired=self.auto_repair,
                        )
                    )
                    if self.auto_repair:
                        new_cur, new_nxt = _repair_sentence_pair(cur_narr, nxt_narr)
                        if new_cur != cur_narr or new_nxt != nxt_narr:
                            set_scene_narration(cur_sc, new_cur)
                            set_scene_narration(nxt_sc, new_nxt)
                            repairs.append(
                                CodeGuardRepair(
                                    tier="code_guard",
                                    rule="sentence_boundary_slicing_lock",
                                    scene_index=idx,
                                    scene_id=sid_cur,
                                    field="narration_boundary",
                                    before={"left": cur_narr, "right": nxt_narr},
                                    after={"left": new_cur, "right": new_nxt},
                                    summary=f"Repaired Arabic sentence boundary across {sid_cur}/{sid_nxt}.",
                                )
                            )

        # ------------------------------------------------------------------
        # CHECK 3, 4, 5: Per-Scene Asset Ban, Card Density/Anti-Verbatim, FocalPoint & Confidence Gate
        # ------------------------------------------------------------------
        book_title = str(working.get("book_title_ar") or working.get("book_title_en") or "")
        for idx, sc in enumerate(scenes):
            if not isinstance(sc, dict):
                continue
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            is_frame_zero = bool(sc.get("is_frame_zero") or idx == 0)
            narr = get_scene_narration(sc)

            # CHECK 3: Absolute Primitive Asset Ban + AssetGuard
            media_candidates = [sc.get(k) for k in MEDIA_REF_KEYS if sc.get(k)]
            asset_entries = [
                str(a.get(ak))
                for a in (sc.get("assets") or [])
                if isinstance(a, dict)
                for ak in ("localPath", "filename", "imageUrl", "mediaUrl", "source_url", "url", "prompt", "motif")
                if a.get(ak)
            ]
            comp = sc.get("comparisonData") if isinstance(sc.get("comparisonData"), dict) else {}
            comp_refs = [comp.get("sideAMediaPath"), comp.get("sideBMediaPath")]
            banned_hit = contains_banned_placeholder(
                *media_candidates,
                *asset_entries,
                *comp_refs,
                sc.get("fallback_motif"),
                sc.get("motif"),
                sc.get("imageAlt"),
                sc.get("bookCoverPath"),
            )

            asset_failed_reason: str | None = None
            if banned_hit is not None:
                asset_failed_reason = f"Banned primitive placeholder/clipart detected: {banned_hit!r}"
            elif _has_any_image_ref(sc):
                # Find primary local ref if present and validate pixels with AssetGuard
                raw_local: str | None = None
                from_pending_filename = False
                for k in MEDIA_REF_KEYS:
                    v = sc.get(k)
                    if isinstance(v, str) and v.strip():
                        raw_local = v.strip()
                        break
                if raw_local is None and isinstance(sc.get("assets"), list):
                    for a in sc["assets"]:
                        if isinstance(a, dict):
                            if isinstance(a.get("localPath"), str) and a["localPath"].strip():
                                raw_local = a["localPath"].strip()
                                break
                            if isinstance(a.get("filename"), str) and a["filename"].strip():
                                raw_local = a["filename"].strip()
                                from_pending_filename = True
                                break
                if raw_local and not raw_local.startswith(("http://", "https://", "data:")):
                    resolved_disk = _resolve_local_image_path(raw_local, base_path)
                    if resolved_disk is not None:
                        topic_context = " ".join(
                            str(sc.get(k) or "").strip()
                            for k in (
                                "imagePrompt",
                                "imageAlt",
                                "visualQuery",
                                "visual_query",
                                "hookHeadline",
                                "secondaryText",
                                "displayText",
                                "narration",
                            )
                            if sc.get(k)
                        )
                        guard_res = inspect_image_asset(
                            resolved_disk,
                            is_frame_zero=is_frame_zero,
                            scene_index=idx,
                            alt_or_metadata_text=str(sc.get("imageAlt") or sc.get("imagePrompt") or ""),
                            scene_topic_text=topic_context,
                            visual_mode=str(sc.get("visualMode") or sc.get("visual_mode") or ""),
                        )
                        if not guard_res.passed:
                            asset_failed_reason = guard_res.reason
                        elif guard_res.focal_point is not None and not sc.get("focalPoint"):
                            sc["focalPoint"] = guard_res.focal_point
                            repairs.append(
                                CodeGuardRepair(
                                    tier="code_guard",
                                    rule="focal_point_autofill",
                                    scene_index=idx,
                                    scene_id=sid,
                                    field="focalPoint",
                                    before=None,
                                    after=guard_res.focal_point,
                                    summary=f"Computed real OpenCV face focalPoint for {sid}.",
                                )
                            )
                    elif verify_disk_assets or not from_pending_filename:
                        # Local file missing on disk -> reject cleanly via AssetGuard rule
                        asset_failed_reason = f"Local image asset missing on disk: {raw_local!r}"

            if asset_failed_reason:
                violations.append(
                    CodeGuardViolation(
                        rule="primitive_asset_ban",
                        severity="high",
                        scene_index=idx,
                        scene_id=sid,
                        message=f"{sid}: {asset_failed_reason}",
                        repaired=self.auto_repair,
                    )
                )
                if self.auto_repair:
                    before_media = {k: sc.get(k) for k in MEDIA_REF_KEYS if sc.get(k) is not None}
                    before_tech = sc.get("technique_id")
                    clear_scene_media_fields(sc)
                    sc["asset_guard_reason"] = asset_failed_reason
                    sc["selection_reason"] = f"CodeGuard safe fallback to clean_typography: {asset_failed_reason}"
                    for ck in ("sideAMediaPath", "sideBMediaPath"):
                        if isinstance(comp, dict) and comp.get(ck) and contains_banned_placeholder(comp.get(ck)):
                            comp[ck] = None
                    repairs.append(
                        CodeGuardRepair(
                            tier="code_guard",
                            rule="primitive_asset_ban",
                            scene_index=idx,
                            scene_id=sid,
                            field="media_and_technique",
                            before={"technique_id": before_tech, "media": before_media},
                            after={"technique_id": "clean_typography", "media": None},
                            summary=f"Stripped defective/banned media on {sid} and switched to clean_typography.",
                        )
                    )

            # CHECK 5a: Confidence Gate (confidence_score < 0.80 -> clean_typography)
            raw_conf = sc.get("confidence_score")
            if isinstance(raw_conf, (int, float)) and float(raw_conf) < CONFIDENCE_FALLBACK_THRESHOLD:
                conf_val = float(raw_conf)
                already_clean = (
                    sc.get("technique_id") == "clean_typography"
                    and not _has_any_image_ref(sc)
                )
                if not already_clean or sc.get("technique_id") != "clean_typography":
                    violations.append(
                        CodeGuardViolation(
                            rule="confidence_gate",
                            severity="high",
                            scene_index=idx,
                            scene_id=sid,
                            message=(
                                f"{sid}: confidence_score {conf_val:.2f} < "
                                f"{CONFIDENCE_FALLBACK_THRESHOLD:.2f}; forcing clean_typography."
                            ),
                            repaired=self.auto_repair,
                        )
                    )
                    if self.auto_repair:
                        before_tech = sc.get("technique_id")
                        before_media = {k: sc.get(k) for k in MEDIA_REF_KEYS if sc.get(k) is not None}
                        clear_scene_media_fields(sc)
                        sc["selection_reason"] = (
                            f"CodeGuard confidence gate fallback: {conf_val:.2f} < {CONFIDENCE_FALLBACK_THRESHOLD:.2f}"
                        )
                        repairs.append(
                            CodeGuardRepair(
                                tier="code_guard",
                                rule="confidence_gate",
                                scene_index=idx,
                                scene_id=sid,
                                field="technique_id",
                                before={"technique_id": before_tech, "confidence_score": conf_val, "media": before_media},
                                after={"technique_id": "clean_typography", "confidence_score": conf_val, "media": None},
                                summary=f"Switched {sid} to clean_typography due to low confidence ({conf_val:.2f}).",
                            )
                        )
            elif not sc.get("technique_id") or sc.get("technique_id") not in TECHNIQUE_REGISTRY:
                violations.append(
                    CodeGuardViolation(
                        rule="technique_validation",
                        severity="medium",
                        scene_index=idx,
                        scene_id=sid,
                        message=f"{sid}: Missing or unknown technique_id {sc.get('technique_id')!r}.",
                        repaired=self.auto_repair,
                    )
                )
                if self.auto_repair:
                    before_tech = sc.get("technique_id")
                    res_route = apply_technique_routing_to_scene(
                        sc,
                        blueprint_id=bp.blueprint_id,
                        scene_index=idx,
                        book_title=book_title,
                        is_closing=(idx == len(scenes) - 1),
                    )
                    repairs.append(
                        CodeGuardRepair(
                            tier="code_guard",
                            rule="technique_validation",
                            scene_index=idx,
                            scene_id=sid,
                            field="technique_id",
                            before=before_tech,
                            after=res_route.technique_id,
                            summary=f"Routed valid technique_id={res_route.technique_id} for {sid}.",
                        )
                    )

            # CHECK 5b: FocalPoint range validation on imaged scenes
            tech_now = str(sc.get("technique_id") or "")
            tech_def = TECHNIQUE_REGISTRY.get(tech_now)
            needs_focal = bool(
                _has_any_image_ref(sc)
                and tech_now != "clean_typography"
                and (tech_def is None or tech_def.requires_image_asset or sc.get("focalPoint") is not None or sc.get("focal_point") is not None)
            )
            fp_raw = sc.get("focalPoint") if sc.get("focalPoint") is not None else sc.get("focal_point")
            if needs_focal:
                if fp_raw is None:
                    violations.append(
                        CodeGuardViolation(
                            rule="focal_point_guard",
                            severity="medium",
                            scene_index=idx,
                            scene_id=sid,
                            message=f"{sid}: Imaged scene missing focalPoint {{x:0..100, y:0..100}}.",
                            repaired=self.auto_repair,
                        )
                    )
                    if self.auto_repair:
                        safe_fp = {"x": 50.0, "y": 35.0}
                        sc["focalPoint"] = safe_fp
                        repairs.append(
                            CodeGuardRepair(
                                tier="code_guard",
                                rule="focal_point_guard",
                                scene_index=idx,
                                scene_id=sid,
                                field="focalPoint",
                                before=None,
                                after=safe_fp,
                                summary=f"Assigned safe upper-center focalPoint {safe_fp} for {sid}.",
                            )
                        )
                else:
                    valid_fp = (
                        isinstance(fp_raw, dict)
                        and isinstance(fp_raw.get("x"), (int, float))
                        and isinstance(fp_raw.get("y"), (int, float))
                        and math.isfinite(float(fp_raw["x"]))
                        and math.isfinite(float(fp_raw["y"]))
                        and 0.0 <= float(fp_raw["x"]) <= 100.0
                        and 0.0 <= float(fp_raw["y"]) <= 100.0
                    )
                    if not valid_fp:
                        violations.append(
                            CodeGuardViolation(
                                rule="focal_point_guard",
                                severity="medium",
                                scene_index=idx,
                                scene_id=sid,
                                message=f"{sid}: Invalid/out-of-bounds focalPoint {fp_raw!r}.",
                                repaired=self.auto_repair,
                            )
                        )
                        if self.auto_repair:
                            if isinstance(fp_raw, dict) and isinstance(fp_raw.get("x"), (int, float)) and isinstance(fp_raw.get("y"), (int, float)):
                                rx = float(fp_raw["x"])
                                ry = float(fp_raw["y"])
                                repaired_fp = {
                                    "x": round(max(0.0, min(100.0, rx if math.isfinite(rx) else 50.0)), 2),
                                    "y": round(max(0.0, min(100.0, ry if math.isfinite(ry) else 35.0)), 2),
                                }
                            else:
                                repaired_fp = {"x": 50.0, "y": 35.0}
                            sc["focalPoint"] = repaired_fp
                            if "focal_point" in sc:
                                sc["focal_point"] = repaired_fp
                            repairs.append(
                                CodeGuardRepair(
                                    tier="code_guard",
                                    rule="focal_point_guard",
                                    scene_index=idx,
                                    scene_id=sid,
                                    field="focalPoint",
                                    before=fp_raw,
                                    after=repaired_fp,
                                    summary=f"Clamped/normalized focalPoint to {repaired_fp} on {sid}.",
                                )
                            )

            # CHECK 4a: Card List Density (strictly 2-3 items ONLY)
            for lk in _LIST_KEYS:
                raw_list = sc.get(lk)
                if not isinstance(raw_list, list):
                    continue
                if len(raw_list) == 0:
                    continue
                non_empty = [re.sub(r"\s+", " ", str(x)).strip() for x in raw_list if str(x or "").strip()]
                if not validate_card_list_count(non_empty):
                    violations.append(
                        CodeGuardViolation(
                            rule="card_list_density",
                            severity="high",
                            scene_index=idx,
                            scene_id=sid,
                            message=f"{sid}.{lk}: Numbered list has {len(non_empty)} item(s); strictly 2-3 items allowed.",
                            repaired=self.auto_repair,
                        )
                    )
                    if self.auto_repair:
                        before_list = list(raw_list)
                        before_tpl = sc.get("template")
                        if len(non_empty) < bp.min_card_items:
                            # < 2 items: convert scene out of numbered list template cleanly
                            sc[lk] = []
                            if str(sc.get("template") or "").lower() in ("practical", "list", "numbered_list", "pause_dossier"):
                                sc["template"] = "cutout_story" if _has_any_image_ref(sc) else "clean_typography"
                            if str(sc.get("archetype") or "") == "PracticalBlueprintScene":
                                sc["archetype"] = "RealWorldCardScene"
                            if non_empty and not sc.get("secondaryText"):
                                sc["secondaryText"] = _make_non_verbatim_concise_copy(
                                    non_empty[0],
                                    narr,
                                    min_words=bp.min_card_words,
                                    max_words=bp.max_card_words,
                                )
                            repairs.append(
                                CodeGuardRepair(
                                    tier="code_guard",
                                    rule="card_list_density",
                                    scene_index=idx,
                                    scene_id=sid,
                                    field=lk,
                                    before={"items": before_list, "template": before_tpl},
                                    after={"items": [], "template": sc.get("template"), "secondaryText": sc.get("secondaryText")},
                                    summary=f"Converted <2-item list in {sid}.{lk} to non-list template {sc.get('template')!r}.",
                                )
                            )
                        else:
                            # > 3 items: condense/trim to 3 concise 3-6 word items
                            trimmed_items = [
                                _make_non_verbatim_concise_copy(
                                    it, narr, min_words=bp.min_card_words, max_words=bp.max_card_words
                                )
                                for it in non_empty[: bp.max_card_items]
                            ]
                            sc[lk] = trimmed_items
                            repairs.append(
                                CodeGuardRepair(
                                    tier="code_guard",
                                    rule="card_list_density",
                                    scene_index=idx,
                                    scene_id=sid,
                                    field=lk,
                                    before=before_list,
                                    after=trimmed_items,
                                    summary=f"Normalized >3-item list in {sid}.{lk} to {len(trimmed_items)} concise items.",
                                )
                            )
                else:
                    # Validate 3-6 words & anti-verbatim on every item in the 2-3 item list
                    updated_items: list[str] = []
                    list_changed = False
                    sub_ref = str(sc.get("subtitle") or narr or "")
                    for it in non_empty:
                        wc = len(it.split())
                        is_verb = bool(sub_ref and _norm_compare(it) == _norm_compare(sub_ref))
                        if wc < bp.min_card_words or wc > bp.max_card_words or is_verb:
                            violations.append(
                                CodeGuardViolation(
                                    rule="card_item_word_budget" if not is_verb else "anti_verbatim_card",
                                    severity="medium",
                                    scene_index=idx,
                                    scene_id=sid,
                                    message=f"{sid}.{lk} item {it!r} violates 3-6 word or anti-verbatim rule.",
                                    repaired=self.auto_repair,
                                )
                            )
                            if self.auto_repair:
                                fixed_it = _make_non_verbatim_concise_copy(
                                    it, sub_ref, min_words=bp.min_card_words, max_words=bp.max_card_words
                                )
                                updated_items.append(fixed_it)
                                list_changed = True
                            else:
                                updated_items.append(it)
                        else:
                            updated_items.append(it)
                    if self.auto_repair and list_changed:
                        before_items = list(non_empty)
                        sc[lk] = updated_items
                        repairs.append(
                            CodeGuardRepair(
                                tier="code_guard",
                                rule="card_item_word_budget",
                                scene_index=idx,
                                scene_id=sid,
                                field=lk,
                                before=before_items,
                                after=updated_items,
                                summary=f"Normalized {sid}.{lk} items to 3-6 concise non-verbatim words.",
                            )
                        )

            # CHECK 4b & 4c: Card headline 3-6 words + Anti-Verbatim against subtitle/narration
            sub_compare_ref = str(sc.get("subtitle") or working.get("subtitle") or narr or "")
            narr_compare_ref = str(narr or "")
            is_centered_peak_quote = str(sc.get("template") or "") == "peak_quote" or str(sc.get("archetype") or "") == "peak_quote"
            keys_to_check = list(_CARD_HEADLINE_KEYS) + ([] if is_centered_peak_quote else ["quoteText"])

            for ck in keys_to_check:
                val = sc.get(ck)
                if not isinstance(val, str) or not val.strip():
                    continue
                cleaned_val = re.sub(r"\s+", " ", val).strip()
                wc = len(cleaned_val.split())
                c_norm = _norm_compare(cleaned_val)
                matches_subtitle = bool(
                    c_norm
                    and (
                        (narr_compare_ref and c_norm == _norm_compare(narr_compare_ref))
                        or (sc.get("subtitle") and c_norm == _norm_compare(str(sc["subtitle"])))
                        or (idx == 0 and working.get("subtitle") and c_norm == _norm_compare(str(working["subtitle"])) and len(cleaned_val.split()) > 6)
                    )
                )
                out_of_word_bounds = wc < bp.min_card_words or wc > bp.max_card_words

                if matches_subtitle or out_of_word_bounds:
                    rule_name = "anti_verbatim_card" if matches_subtitle else "card_headline_word_budget"
                    violations.append(
                        CodeGuardViolation(
                            rule=rule_name,
                            severity="high" if matches_subtitle else "medium",
                            scene_index=idx,
                            scene_id=sid,
                            message=(
                                f"{sid}.{ck} matches spoken subtitle verbatim."
                                if matches_subtitle
                                else f"{sid}.{ck} has {wc} words (expected {bp.min_card_words}-{bp.max_card_words})."
                            ),
                            repaired=self.auto_repair,
                        )
                    )
                    if self.auto_repair:
                        target_sub = narr_compare_ref or sub_compare_ref
                        repaired_hl = _make_non_verbatim_concise_copy(
                            cleaned_val,
                            target_sub,
                            min_words=bp.min_card_words,
                            max_words=bp.max_card_words,
                        )
                        sc[ck] = repaired_hl
                        repairs.append(
                            CodeGuardRepair(
                                tier="code_guard",
                                rule=rule_name,
                                scene_index=idx,
                                scene_id=sid,
                                field=ck,
                                before=cleaned_val,
                                after=repaired_hl,
                                summary=f"Condensed/deduplicated {sid}.{ck} ({wc}w -> {len(repaired_hl.split())}w, non-verbatim).",
                            )
                        )

        unrepaired = [v for v in violations if not v.repaired]
        passed = len(unrepaired) == 0
        score = 100.0 if passed else max(0.0, round(100.0 - len(unrepaired) * 20.0, 2))
        status = "repaired" if (passed and repairs) else ("passed" if passed else "failed")

        return (
            CodeGuardReport(
                status=status,
                passed=passed,
                score=score,
                violations_found=[v.to_dict() for v in violations],
                applied_repairs=[r.to_dict() for r in repairs],
                skipped=False,
            ),
            working,
        )


def run_deterministic_code_guard(
    storyboard: dict[str, Any],
    *,
    auto_repair: bool = True,
    audio_path: str | Path | None = None,
    audio_duration_sec: float | None = None,
    timings: dict[str, Any] | None = None,
    base_dir: str | Path | None = None,
    verify_disk_assets: bool = True,
    enabled: bool | None = None,
) -> tuple[CodeGuardReport, dict[str, Any]]:
    """Convenience entry point for Tier 2 Deterministic Code Guard ($0, zero LLM)."""
    guard = DeterministicCodeGuard(auto_repair=auto_repair)
    return guard.evaluate_and_repair(
        storyboard,
        audio_path=audio_path,
        audio_duration_sec=audio_duration_sec,
        timings=timings,
        base_dir=base_dir,
        verify_disk_assets=verify_disk_assets,
        enabled=enabled,
    )
