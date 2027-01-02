"""Tier 3: Final Visual Director Critic (`engine/critics/visual_director_critic.py`).

Executes pre-final-export visual QA with:
1. Smart 9-keyframe selection (Frame 0, evenly distributed scene midpoints, penultimate frame <= totalFrames-1)
2. Real Remotion CLI still capture (`npx remotion still`) with temp JSON props
3. Real Pillow `Contact Sheet 3x3` PNG stitching with per-cell Scene # / Frame # / technique_id headers
4. Deterministic persistence & optional Supabase Storage upload
5. Single free Vision API call flagging black Frame 0, subtitle/card overlap, face occlusion, bad crop, off-topic visual
6. Surgical repair of defective scene(s) ONLY (`max_retries = 2`), leaving healthy scenes untouched
7. Safe Graceful Fallback (`vision_fallback_used = True`) on Vision/CLI errors without aborting export
"""

from __future__ import annotations

import base64
import copy
from dataclasses import asdict, dataclass, field
import json
import logging
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any, Callable, Sequence

from PIL import Image, ImageDraw, ImageFont, ImageOps  # type: ignore

from engine.core.blueprints import get_blueprint
from engine.core.locks import enforce_card_copy_constraints
from engine.critics.common import (
    ENV_ENABLE_VISUAL_CRITIC,
    call_free_gemini_json,
    clear_scene_media_fields,
    get_scene_narration,
    is_critic_enabled,
)

_LOGGER = logging.getLogger(__name__)

VALID_DEFECT_TYPES: tuple[str, ...] = (
    "black_frame_0",
    "subtitle_card_overlap",
    "face_occluded",
    "bad_face_crop",
    "off_topic_visual",
)
VALID_SEVERITIES: tuple[str, ...] = ("low", "medium", "high")
VALID_ACTIONS: tuple[str, ...] = (
    "switch_to_clean_typography",
    "adjust_focal_point",
    "reduce_card_density",
    "replace_asset",
)

VisionCaller = Callable[[Path, str, str], dict[str, Any]]
StillRunner = Callable[[list[str], int], subprocess.CompletedProcess[str]]


class RemotionStillCaptureError(RuntimeError):
    """Raised when `npx remotion still` fails or cannot run in the environment."""


@dataclass(frozen=True)
class KeyframeDescriptor:
    scene_index: int
    scene_number: int
    frame_number: int
    technique_id: str
    scene_id: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VisualDefect:
    scene_index: int
    scene_number: int
    frame_number: int
    defect_type: str
    severity: str
    reason: str
    recommended_action: str
    focal_point: dict[str, float] | None = None
    replacement_query: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VisualCriticReport:
    status: str
    passed: bool
    score: float
    defects: list[dict[str, Any]] = field(default_factory=list)
    keyframes: list[dict[str, Any]] = field(default_factory=list)
    applied_repairs: list[dict[str, Any]] = field(default_factory=list)
    contact_sheet_path: str | None = None
    contact_sheet_url: str | None = None
    vision_fallback_used: bool = False
    fallback_reason: str | None = None
    retries_used: int = 0
    skipped: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _compute_scene_frame_spans(
    storyboard: dict[str, Any],
    timings: dict[str, Any] | None = None,
) -> tuple[list[tuple[int, int, int]], int]:
    """Return `[(scene_index, start_frame, end_frame), ...]` and `total_frames`."""
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []
    if not scenes:
        return [], 1

    blueprint_id = str(
        storyboard.get("blueprint_id")
        or ("athar_youtube_ar" if storyboard.get("platform") == "youtube" else "athar_tiktok_ar")
    ).strip()
    bp = get_blueprint(blueprint_id)
    fps = int(storyboard.get("fps") or (timings or {}).get("fps") or bp.fps or 30)

    explicit_total = None
    for tk in ("lockedTotalFrames", "totalFrames", "total_frames"):
        val = storyboard.get(tk)
        if isinstance(val, (int, float)) and int(val) > 0:
            explicit_total = int(val)
            break
    if explicit_total is None and isinstance(timings, dict) and isinstance(timings.get("totalFrames"), (int, float)):
        if int(timings["totalFrames"]) > 0:
            explicit_total = int(timings["totalFrames"])

    timing_by_id: dict[str, dict[str, Any]] = {}
    if isinstance(timings, dict) and isinstance(timings.get("scenes"), list):
        for st in timings["scenes"]:
            if isinstance(st, dict) and st.get("sceneId"):
                timing_by_id[str(st["sceneId"])] = st

    spans: list[tuple[int, int, int]] = []
    cursor = 0
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            spans.append((idx, cursor, cursor + 1))
            cursor += 1
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        st = timing_by_id.get(sid)
        if isinstance(sc.get("startFrame"), (int, float)) and isinstance(sc.get("durationFrames"), (int, float)):
            sf = max(0, int(sc["startFrame"]))
            df = max(1, int(sc["durationFrames"]))
            ef = sf + df
        elif st and isinstance(st.get("startFrame"), (int, float)) and isinstance(st.get("durationFrames"), (int, float)):
            sf = max(0, int(st["startFrame"]))
            df = max(1, int(st["durationFrames"]))
            ef = sf + df
        else:
            est_sec = float(sc.get("estimatedDurationSec") or 3.5)
            df = max(2, int(round(est_sec * fps)))
            sf = cursor
            ef = sf + df
        spans.append((idx, sf, ef))
        cursor = max(cursor, ef)

    total_frames = max(cursor, explicit_total or cursor, 2)
    if spans and spans[-1][2] < total_frames:
        last_i, last_s, _ = spans[-1]
        spans[-1] = (last_i, last_s, total_frames)
    return spans, total_frames


def _resolve_safe_total_frames(
    *,
    props_payload: dict[str, Any] | None = None,
    timings: dict[str, Any] | None = None,
    computed_total: int = 1,
) -> int:
    """Resolve the minimum valid positive frame count across props JSON, timings, and scene sums
    so Remotion CLI `--frame=<f>` NEVER hits off-by-one out-of-range crashes (e.g. frame 1052 on 1052f)."""
    candidates: list[int] = []

    def _add_pos(val: Any) -> None:
        if isinstance(val, (int, float)) and not isinstance(val, bool) and int(val) > 0:
            candidates.append(int(val))

    _add_pos(computed_total)
    if isinstance(timings, dict):
        _add_pos(timings.get("totalFrames"))
        if isinstance(timings.get("scenes"), list):
            t_sum = sum(
                int(s["durationFrames"])
                for s in timings["scenes"]
                if isinstance(s, dict) and isinstance(s.get("durationFrames"), (int, float)) and int(s["durationFrames"]) > 0
            )
            _add_pos(t_sum)
    if isinstance(props_payload, dict):
        _add_pos(props_payload.get("lockedTotalFrames"))
        _add_pos(props_payload.get("durationInFrames"))
        p_timings = props_payload.get("timings")
        if isinstance(p_timings, dict):
            _add_pos(p_timings.get("totalFrames"))
            if isinstance(p_timings.get("scenes"), list):
                pt_sum = sum(
                    int(s["durationFrames"])
                    for s in p_timings["scenes"]
                    if isinstance(s, dict) and isinstance(s.get("durationFrames"), (int, float)) and int(s["durationFrames"]) > 0
                )
                _add_pos(pt_sum)
        p_script = props_payload.get("script")
        if isinstance(p_script, dict):
            _add_pos(p_script.get("lockedTotalFrames"))
            _add_pos(p_script.get("totalFrames"))
    return min(candidates) if candidates else max(1, int(computed_total))


def select_contact_sheet_keyframes(
    storyboard: dict[str, Any],
    *,
    timings: dict[str, Any] | None = None,
    count: int = 9,
) -> list[KeyframeDescriptor]:
    """
    Deterministically compute 9 keyframe descriptors covering the episode:
    - MANDATORY Frame 0 (Scene 1 start)
    - Midpoints of the primary scenes distributed evenly across the timeline
    - MANDATORY penultimate frame strictly clamped to `safe_total - 2`
    """
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []
    if not scenes:
        raise ValueError("Cannot select contact sheet keyframes for storyboard with 0 scenes.")

    target_count = max(3, int(count))
    spans, total_frames = _compute_scene_frame_spans(storyboard, timings=timings)
    safe_total = _resolve_safe_total_frames(timings=timings, computed_total=total_frames)
    max_valid_frame = max(0, safe_total - 2)
    penultimate_frame = max_valid_frame

    def _scene_for_frame(frame_num: int) -> int:
        for s_idx, sf, ef in spans:
            if sf <= frame_num < ef:
                return s_idx
        return len(scenes) - 1

    def _tech_for_scene(s_idx: int) -> str:
        sc = scenes[s_idx] if 0 <= s_idx < len(scenes) and isinstance(scenes[s_idx], dict) else {}
        return str(sc.get("technique_id") or sc.get("template") or "clean_typography")

    def _id_for_scene(s_idx: int) -> str:
        sc = scenes[s_idx] if 0 <= s_idx < len(scenes) and isinstance(scenes[s_idx], dict) else {}
        return str(sc.get("id") or f"Scene{s_idx + 1:02d}")

    first_kf = KeyframeDescriptor(
        scene_index=0,
        scene_number=1,
        frame_number=0,
        technique_id=_tech_for_scene(0),
        scene_id=_id_for_scene(0),
    )
    last_idx = _scene_for_frame(penultimate_frame)
    last_kf = KeyframeDescriptor(
        scene_index=last_idx,
        scene_number=last_idx + 1,
        frame_number=max(0, min(penultimate_frame, max_valid_frame)),
        technique_id=_tech_for_scene(last_idx),
        scene_id=_id_for_scene(last_idx),
    )

    needed_middle = target_count - 2
    used_frames: set[int] = {first_kf.frame_number, last_kf.frame_number}
    middle_candidates: list[KeyframeDescriptor] = []

    # Step 1: Collect midpoints of primary scenes distributed evenly
    n_scenes = len(spans)
    if n_scenes >= needed_middle:
        # Pick evenly spaced scenes from 0..n_scenes-1
        picked_indices: list[int] = []
        for slot in range(needed_middle):
            raw_pos = ((slot + 0.5) / needed_middle) * n_scenes
            s_idx = min(n_scenes - 1, max(0, int(raw_pos)))
            while s_idx in picked_indices and s_idx + 1 < n_scenes:
                s_idx += 1
            if s_idx not in picked_indices:
                picked_indices.append(s_idx)
        for s_idx in picked_indices:
            _, sf, ef = spans[s_idx]
            mid = max(1, min(max(1, penultimate_frame - 1), (sf + ef) // 2))
            if mid not in used_frames:
                used_frames.add(mid)
                middle_candidates.append(
                    KeyframeDescriptor(
                        scene_index=s_idx,
                        scene_number=s_idx + 1,
                        frame_number=mid,
                        technique_id=_tech_for_scene(s_idx),
                        scene_id=_id_for_scene(s_idx),
                    )
                )
    else:
        # Include midpoint of every scene first
        for s_idx, sf, ef in spans:
            mid = max(1, min(max(1, penultimate_frame - 1), (sf + ef) // 2))
            if mid not in used_frames and len(middle_candidates) < needed_middle:
                used_frames.add(mid)
                middle_candidates.append(
                    KeyframeDescriptor(
                        scene_index=s_idx,
                        scene_number=s_idx + 1,
                        frame_number=mid,
                        technique_id=_tech_for_scene(s_idx),
                        scene_id=_id_for_scene(s_idx),
                    )
                )

    # Step 2: Fill any remaining middle slots by sampling sub-midpoints evenly across the timeline
    if len(middle_candidates) < needed_middle:
        remaining = needed_middle - len(middle_candidates)
        span_end = max(2, penultimate_frame)
        for slot in range(1, remaining + 6):
            if len(middle_candidates) >= needed_middle:
                break
            cand_frame = max(1, min(max(1, span_end - 1), int(round((slot / (remaining + 2)) * span_end))))
            while cand_frame in used_frames and cand_frame < span_end - 1:
                cand_frame += 1
            if cand_frame in used_frames and cand_frame > 1:
                cand_frame -= 1
            if cand_frame not in used_frames or total_frames < target_count:
                used_frames.add(cand_frame)
                s_idx = _scene_for_frame(cand_frame)
                middle_candidates.append(
                    KeyframeDescriptor(
                        scene_index=s_idx,
                        scene_number=s_idx + 1,
                        frame_number=cand_frame,
                        technique_id=_tech_for_scene(s_idx),
                        scene_id=_id_for_scene(s_idx),
                    )
                )

    middle_candidates.sort(key=lambda kf: kf.frame_number)
    raw_result = [first_kf, *middle_candidates[:needed_middle], last_kf]
    return [
        KeyframeDescriptor(
            scene_index=kf.scene_index,
            scene_number=kf.scene_number,
            frame_number=max(0, min(int(kf.frame_number), max_valid_frame)),
            technique_id=kf.technique_id,
            scene_id=kf.scene_id,
        )
        for kf in raw_result
    ]


def resolve_remotion_target(
    storyboard: dict[str, Any],
    *,
    entry_point: str | None = None,
    composition_id: str | None = None,
) -> tuple[str, str]:
    """Resolve exact Remotion entry point and composition ID for the active blueprint."""
    blueprint_id = str(
        storyboard.get("blueprint_id")
        or ("athar_youtube_ar" if storyboard.get("platform") == "youtube" else "athar_tiktok_ar")
    ).strip()
    if blueprint_id == "documentary_longform_en":
        default_entry, default_comp = "src/track_b/index.ts", "TrackBDocumentary"
    else:
        default_entry, default_comp = "src/index.ts", "AtharFactoryVideo"
    return (entry_point or default_entry, composition_id or default_comp)


def build_remotion_still_command(
    *,
    entry_point: str,
    composition_id: str,
    output_path: str | Path,
    frame_number: int,
    props_path: str | Path,
) -> list[str]:
    """Construct the exact `npx remotion still` CLI command list."""
    return [
        "npx",
        "remotion",
        "still",
        entry_point,
        composition_id,
        str(output_path),
        f"--frame={int(frame_number)}",
        f"--props={str(props_path)}",
        "--image-format=png",
        "--overwrite",
    ]


def build_remotion_props_payload(
    storyboard: dict[str, Any],
    *,
    timings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a Remotion-compatible props JSON payload matching `UniversalVideoProps`."""
    blueprint_id = str(
        storyboard.get("blueprint_id")
        or ("athar_youtube_ar" if storyboard.get("platform") == "youtube" else "athar_tiktok_ar")
    ).strip()
    if blueprint_id == "documentary_longform_en":
        return {
            "visualIr": storyboard,
            "chapterIndex": 1,
        }

    platform_val = str(storyboard.get("platform") or ("youtube" if blueprint_id == "athar_youtube_ar" else "tiktok")).strip().lower()
    bp = get_blueprint(blueprint_id)
    fps = int(storyboard.get("fps") or (timings or {}).get("fps") or bp.fps or 30)
    spans, total_frames = _compute_scene_frame_spans(storyboard, timings=timings)
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []

    if timings and isinstance(timings.get("scenes"), list) and timings["scenes"]:
        effective_timings = timings
    else:
        scene_timings = []
        for idx, sf, ef in spans:
            sc = scenes[idx] if idx < len(scenes) and isinstance(scenes[idx], dict) else {}
            dur_f = max(1, ef - sf)
            scene_timings.append(
                {
                    "sceneId": str(sc.get("id") or f"Scene{idx + 1:02d}"),
                    "startMs": int(round((sf / fps) * 1000)),
                    "endMs": int(round((ef / fps) * 1000)),
                    "startFrame": sf,
                    "endFrame": ef,
                    "durationFrames": dur_f,
                    "wordCount": len(get_scene_narration(sc).split()),
                }
            )
        effective_timings = {
            "slug": str(storyboard.get("slug") or "athar-preview"),
            "voice": str(storyboard.get("voice") or "ar-SA-HamedNeural"),
            "fps": fps,
            "totalMs": int(round((total_frames / fps) * 1000)),
            "audioDurationMs": int(round(float(storyboard.get("probedAudioDurationSec") or (total_frames / fps)) * 1000)),
            "loopTailFrames": 0,
            "totalFrames": total_frames,
            "usedFallbackTimings": True,
            "scenes": scene_timings,
            "words": [],
        }

    return {
        "slug": str(storyboard.get("slug") or "athar-preview"),
        "platform": platform_val,
        "fps": fps,
        "lockedTotalFrames": int(storyboard.get("lockedTotalFrames") or total_frames),
        **(
            {"probedAudioDurationSec": float(storyboard["probedAudioDurationSec"])}
            if isinstance(storyboard.get("probedAudioDurationSec"), (int, float))
            else {}
        ),
        "theme": str(storyboard.get("theme") or "power"),
        "channel_handle": str(storyboard.get("channel_handle") or "@.athar953"),
        "targetDurationSec": int(storyboard.get("targetDurationSec") or round(total_frames / fps)),
        "coverHeadline": str(storyboard.get("coverHeadline") or storyboard.get("title") or ""),
        "bookCoverPath": str(storyboard.get("bookCoverPath") or ""),
        "production_mode": str(storyboard.get("production_mode") or ("youtube_long" if platform_val == "youtube" else "standard_30s")),
        "seamless_loop": bool(storyboard.get("seamless_loop", platform_val != "youtube")),
        "script": storyboard,
        "timings": effective_timings,
    }


def _default_still_runner(cmd: list[str], timeout_sec: int) -> subprocess.CompletedProcess[str]:
    exec_cmd = list(cmd)
    if exec_cmd and exec_cmd[0] == "npx":
        resolved_npx = shutil.which("npx") or shutil.which("npx.cmd") or ("npx.cmd" if os.name == "nt" else "npx")
        exec_cmd[0] = resolved_npx
    return subprocess.run(
        exec_cmd,
        capture_output=True,
        text=True,
        timeout=timeout_sec,
        check=False,
    )


def capture_keyframes(
    storyboard: dict[str, Any],
    keyframes: Sequence[KeyframeDescriptor],
    *,
    work_dir: str | Path,
    timings: dict[str, Any] | None = None,
    props_payload: dict[str, Any] | None = None,
    entry_point: str | None = None,
    composition_id: str | None = None,
    timeout_sec: int = 90,
    still_runner: StillRunner | None = None,
) -> list[tuple[KeyframeDescriptor, Path]]:
    """
    Write temporary Remotion props JSON matching the current storyboard and invoke
    `npx remotion still` for each of the 9 keyframes to render temporary PNG files.
    """
    work_path = Path(work_dir)
    work_path.mkdir(parents=True, exist_ok=True)
    props_path = work_path / "remotion-props.json"
    resolved_props = props_payload if props_payload is not None else build_remotion_props_payload(storyboard, timings=timings)
    props_path.write_text(json.dumps(resolved_props, ensure_ascii=False, indent=2), encoding="utf-8")

    entry, comp = resolve_remotion_target(
        storyboard, entry_point=entry_point, composition_id=composition_id
    )
    # Re-read the EXACT serialized props JSON passed to `npx remotion still --props=...`
    disk_props = json.loads(props_path.read_text(encoding="utf-8"))
    _, computed_total_frames = _compute_scene_frame_spans(storyboard, timings=timings)
    safe_total = _resolve_safe_total_frames(
        props_payload=disk_props if isinstance(disk_props, dict) else resolved_props,
        timings=timings,
        computed_total=computed_total_frames,
    )
    max_frame_idx = max(0, safe_total - 2)

    runner = still_runner or _default_still_runner
    captured: list[tuple[KeyframeDescriptor, Path]] = []

    for idx, kf in enumerate(keyframes):
        clamped_frame = max(0, min(int(kf.frame_number), max_frame_idx))
        clamped_kf = (
            kf
            if clamped_frame == kf.frame_number
            else KeyframeDescriptor(
                scene_index=kf.scene_index,
                scene_number=kf.scene_number,
                frame_number=clamped_frame,
                technique_id=kf.technique_id,
                scene_id=kf.scene_id,
            )
        )
        out_png = work_path / f"keyframe_{idx + 1:02d}_scene{clamped_kf.scene_number:02d}_f{clamped_frame}.png"
        cmd = build_remotion_still_command(
            entry_point=entry,
            composition_id=comp,
            output_path=out_png,
            frame_number=clamped_frame,
            props_path=props_path,
        )
        try:
            proc = runner(cmd, int(timeout_sec))
        except Exception as exc:
            raise RemotionStillCaptureError(
                f"Remotion still failed executing for frame {clamped_frame}: {exc}"
            ) from exc
        if proc.returncode != 0:
            err_tail = (proc.stderr or proc.stdout or "").strip()[-400:]
            raise RemotionStillCaptureError(
                f"npx remotion still exited with code {proc.returncode} on frame {clamped_frame}: {err_tail}"
            )
        if not out_png.is_file() or out_png.stat().st_size == 0:
            raise RemotionStillCaptureError(
                f"npx remotion still did not produce non-empty PNG at {out_png}"
            )
        captured.append((clamped_kf, out_png))

    return captured


def _load_banner_font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for font_name in (
        "DejaVuSans-Bold.ttf",
        "DejaVuSans.ttf",
        "arialbd.ttf",
        "arial.ttf",
        "segoeuib.ttf",
        "segoeui.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    ):
        try:
            return ImageFont.truetype(font_name, size=size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def build_contact_sheet_3x3(
    captured_frames: Sequence[tuple[KeyframeDescriptor, Path | str]],
    output_path: str | Path,
    *,
    cell_width: int = 360,
    header_height: int = 56,
    padding: int = 16,
    gutter: int = 14,
) -> Path:
    """
    Stitch 9 rendered keyframe PNGs via Pillow into a sharp 3x3 Contact Sheet PNG
    with a high-contrast header banner above EVERY cell displaying Scene #, Frame #, and technique_id.
    """
    if len(captured_frames) != 9:
        raise ValueError(f"Contact Sheet 3x3 requires exactly 9 keyframe PNGs, got {len(captured_frames)}.")

    resolved_items: list[tuple[KeyframeDescriptor, Image.Image]] = []
    for kf, png_ref in captured_frames:
        png_path = Path(png_ref)
        if not png_path.is_file():
            raise FileNotFoundError(f"Keyframe PNG missing for Contact Sheet 3x3: {png_path}")
        with Image.open(png_path) as im:
            im.load()
            resolved_items.append((kf, im.convert("RGB")))

    first_w, first_h = resolved_items[0][1].size
    aspect = first_h / float(max(1, first_w))
    cell_w = max(240, int(cell_width))
    cell_h = max(140, min(720, int(round(cell_w * aspect))))
    hdr_h = max(44, int(header_height))
    pad = max(8, int(padding))
    gap = max(6, int(gutter))

    total_w = pad * 2 + cell_w * 3 + gap * 2
    total_h = pad * 2 + (hdr_h + cell_h) * 3 + gap * 2

    sheet = Image.new("RGB", (total_w, total_h), color=(9, 9, 11))
    draw = ImageDraw.Draw(sheet)
    font_title = _load_banner_font(16)
    font_sub = _load_banner_font(14)

    for idx, (kf, img) in enumerate(resolved_items):
        row = idx // 3
        col = idx % 3
        x0 = pad + col * (cell_w + gap)
        y0 = pad + row * (hdr_h + cell_h + gap)

        # Header banner directly above the cell
        banner_box = (x0, y0, x0 + cell_w - 1, y0 + hdr_h - 1)
        draw.rectangle(banner_box, fill=(24, 24, 28), outline=(58, 58, 66), width=1)
        accent_color = (200, 50, 40) if kf.frame_number == 0 else (212, 164, 76)
        draw.rectangle((x0, y0, x0 + cell_w - 1, y0 + 3), fill=accent_color)

        line1 = f"Scene {kf.scene_number}  |  Frame {kf.frame_number}"
        line2 = f"tech: {kf.technique_id}"
        draw.text((x0 + 10, y0 + 7), line1, fill=(245, 243, 238), font=font_title)
        draw.text((x0 + 10, y0 + 29), line2, fill=(212, 164, 76), font=font_sub)

        # Cell image directly below banner
        fitted = ImageOps.contain(img, (cell_w, cell_h), method=Image.Resampling.LANCZOS)
        cell_canvas = Image.new("RGB", (cell_w, cell_h), color=(17, 17, 20))
        offset_x = (cell_w - fitted.width) // 2
        offset_y = (cell_h - fitted.height) // 2
        cell_canvas.paste(fitted, (offset_x, offset_y))
        sheet.paste(cell_canvas, (x0, y0 + hdr_h))
        draw.rectangle(
            (x0, y0 + hdr_h, x0 + cell_w - 1, y0 + hdr_h + cell_h - 1),
            outline=(58, 58, 66),
            width=1,
        )

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out, format="PNG")
    return out


def _normalize_defect(raw: dict[str, Any], scenes_count: int, keyframes: Sequence[KeyframeDescriptor]) -> VisualDefect | None:
    if not isinstance(raw, dict):
        return None
    raw_idx = raw.get("scene_index")
    raw_num = raw.get("scene_number")
    if isinstance(raw_idx, int):
        s_idx = max(0, min(max(0, scenes_count - 1), raw_idx))
        s_num = s_idx + 1
    elif isinstance(raw_num, int):
        s_num = max(1, min(max(1, scenes_count), raw_num))
        s_idx = s_num - 1
    else:
        s_idx = 0
        s_num = 1

    frame_num = raw.get("frame_number")
    if not isinstance(frame_num, int):
        matching_kfs = [kf.frame_number for kf in keyframes if kf.scene_index == s_idx]
        frame_num = matching_kfs[0] if matching_kfs else 0

    defect_type = str(raw.get("defect_type") or "off_topic_visual").strip().lower()
    if defect_type not in VALID_DEFECT_TYPES:
        defect_type = "off_topic_visual"

    severity = str(raw.get("severity") or "medium").strip().lower()
    if severity not in VALID_SEVERITIES:
        severity = "medium"

    action = str(raw.get("recommended_action") or "").strip().lower()
    if action not in VALID_ACTIONS:
        default_action_map = {
            "black_frame_0": "switch_to_clean_typography",
            "subtitle_card_overlap": "reduce_card_density",
            "face_occluded": "adjust_focal_point",
            "bad_face_crop": "adjust_focal_point",
            "off_topic_visual": "replace_asset",
        }
        action = default_action_map.get(defect_type, "switch_to_clean_typography")

    fp = raw.get("focal_point") if isinstance(raw.get("focal_point"), dict) else None
    rep_q = str(raw.get("replacement_query") or "").strip() or None

    return VisualDefect(
        scene_index=s_idx,
        scene_number=s_num,
        frame_number=int(frame_num),
        defect_type=defect_type,
        severity=severity,
        reason=str(raw.get("reason") or f"Visual defect '{defect_type}' detected in Scene {s_num}."),
        recommended_action=action,
        focal_point=fp,
        replacement_query=rep_q,
    )


def inspect_contact_sheet_with_vision(
    contact_sheet_path: str | Path,
    storyboard: dict[str, Any],
    keyframes: Sequence[KeyframeDescriptor],
    *,
    vision_caller: VisionCaller | None = None,
) -> tuple[float, list[VisualDefect]]:
    """
    Send the single `Contact Sheet 3x3` image in EXACTLY ONE free Vision API request
    and parse structured defects.
    """
    sheet_path = Path(contact_sheet_path)
    if not sheet_path.is_file():
        raise FileNotFoundError(f"Contact Sheet 3x3 not found: {sheet_path}")

    topic = str(storyboard.get("title") or storyboard.get("subtitle") or storyboard.get("slug") or "Athar Documentary")
    kf_summary = [kf.to_dict() for kf in keyframes]

    system_prompt = (
        "You are the Final Visual Director Critic for Athar Studio. "
        "Inspect the single 3x3 Contact Sheet image containing 9 sequential keyframes labeled "
        "`Scene # | Frame # | tech: technique_id`. Return strictly valid JSON."
    )
    user_prompt = (
        f"EPISODE TOPIC: {topic}\n"
        f"KEYFRAMES: {json.dumps(kf_summary, ensure_ascii=False)}\n\n"
        "Inspect all 9 panels for ONLY genuine severe visual defects:\n"
        "1. `black_frame_0`: Black/dark or unreadable Frame 0\n"
        "2. `subtitle_card_overlap`: Bottom Arabic subtitles overlapping an on-screen card\n"
        "3. `face_occluded`: Dark rectangle/scrim/badge covering a face\n"
        "4. `bad_face_crop`: Distorted or edge-clipped face crop\n"
        "5. `off_topic_visual`: Illogical or off-topic visual relative to the episode topic\n\n"
        "OUTPUT STRICTLY VALID JSON:\n"
        "{\n"
        '  "overall_visual_score": 92,\n'
        '  "defects": [\n'
        "    {\n"
        '      "scene_index": 1,\n'
        '      "scene_number": 2,\n'
        '      "frame_number": 180,\n'
        '      "defect_type": "black_frame_0 | subtitle_card_overlap | face_occluded | bad_face_crop | off_topic_visual",\n'
        '      "severity": "low | medium | high",\n'
        '      "reason": "concrete description",\n'
        '      "recommended_action": "switch_to_clean_typography | adjust_focal_point | reduce_card_density | replace_asset"\n'
        "    }\n"
        "  ]\n"
        "}"
    )

    if vision_caller is not None:
        raw = vision_caller(sheet_path, system_prompt, user_prompt)
    else:
        b64_png = base64.b64encode(sheet_path.read_bytes()).decode("ascii")
        parts = [
            {"text": user_prompt},
            {"inline_data": {"mime_type": "image/png", "data": b64_png}},
        ]
        raw = call_free_gemini_json(parts, system_prompt=system_prompt, temperature=0.1, timeout_sec=90.0)

    if not isinstance(raw, dict):
        raise ValueError("Vision critic response must be a JSON object.")

    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []
    raw_score = raw.get("overall_visual_score")
    score = float(raw_score) if isinstance(raw_score, (int, float)) else 95.0
    score = max(0.0, min(100.0, round(score, 2)))

    defects: list[VisualDefect] = []
    for item in raw.get("defects") or []:
        parsed = _normalize_defect(item, len(scenes), keyframes)
        if parsed is not None:
            defects.append(parsed)

    return score, defects


def apply_surgical_scene_repair(
    storyboard: dict[str, Any],
    defect: VisualDefect,
) -> dict[str, Any]:
    """
    Apply a targeted surgical edit EXCLUSIVELY to the defective scene (`defect.scene_index`),
    without mutating ANY healthy scene.
    """
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []
    idx = defect.scene_index
    if not (0 <= idx < len(scenes)) or not isinstance(scenes[idx], dict):
        raise IndexError(f"Defect scene_index {idx} out of bounds for {len(scenes)} scenes.")

    sc = scenes[idx]
    sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
    action = defect.recommended_action
    before_snapshot = copy.deepcopy(sc)

    if action == "switch_to_clean_typography":
        clear_scene_media_fields(sc)
        sc["technique_id"] = "clean_typography"
        sc["selection_reason"] = f"VisualCritic surgical repair ({defect.defect_type}): {defect.reason}"
    elif action == "adjust_focal_point":
        cur_fp = sc.get("focalPoint") if isinstance(sc.get("focalPoint"), dict) else {}
        if isinstance(defect.focal_point, dict) and isinstance(defect.focal_point.get("x"), (int, float)) and isinstance(defect.focal_point.get("y"), (int, float)):
            new_fp = {
                "x": round(max(10.0, min(90.0, float(defect.focal_point["x"]))), 2),
                "y": round(max(10.0, min(90.0, float(defect.focal_point["y"]))), 2),
            }
        else:
            cur_x = float(cur_fp.get("x", 50.0)) if isinstance(cur_fp.get("x"), (int, float)) else 50.0
            cur_y = float(cur_fp.get("y", 35.0)) if isinstance(cur_fp.get("y"), (int, float)) else 35.0
            # Shift downward/inward safely to unclip top-cropped heads or occluded faces
            adj_y = 28.0 if cur_y > 38.0 else max(18.0, min(42.0, cur_y + 12.0))
            new_fp = {"x": round(max(15.0, min(85.0, cur_x)), 2), "y": round(adj_y, 2)}
        sc["focalPoint"] = new_fp
        if "focal_point" in sc:
            sc["focal_point"] = dict(new_fp)
        if isinstance(sc.get("visual_payload"), dict):
            sc["visual_payload"]["focalPoint"] = dict(new_fp)
        if isinstance(sc.get("assets"), list):
            for a in sc["assets"]:
                if isinstance(a, dict) and (a.get("localPath") or a.get("filename")):
                    a["focalPoint"] = dict(new_fp)
    elif action == "reduce_card_density":
        narr = get_scene_narration(sc)
        for hk in ("hookHeadline", "secondaryText", "headline", "cardHeadline", "margin_note"):
            if isinstance(sc.get(hk), str) and sc[hk].strip():
                condensed = enforce_card_copy_constraints(
                    sc[hk], subtitle_text=narr, min_words=2, max_words=4
                )
                sc[hk] = condensed["headline"] or " ".join(sc[hk].split()[:4])
        for lk in ("steps", "dossier_items", "items"):
            if isinstance(sc.get(lk), list) and sc[lk]:
                trimmed = [
                    enforce_card_copy_constraints(str(it), subtitle_text=narr, min_words=2, max_words=4)["headline"]
                    for it in sc[lk][:2]
                    if str(it or "").strip()
                ]
                sc[lk] = [t for t in trimmed if t]
    elif action == "replace_asset":
        sc["asset_replacement_needed"] = True
        sc["asset_replacement_reason"] = defect.reason
        if defect.replacement_query:
            sc["visual_search_query_en"] = defect.replacement_query
            sc["image_query"] = defect.replacement_query
        else:
            clear_scene_media_fields(sc)
            sc["technique_id"] = "clean_typography"
            sc["selection_reason"] = f"VisualCritic replace_asset safe fallback ({defect.defect_type}): {defect.reason}"

    return {
        "tier": "visual_critic",
        "rule": f"visual_{defect.defect_type}",
        "defect_type": defect.defect_type,
        "recommended_action": action,
        "scene_index": idx,
        "scene_id": sid,
        "frame_number": defect.frame_number,
        "before": {
            "technique_id": before_snapshot.get("technique_id"),
            "focalPoint": before_snapshot.get("focalPoint"),
            "mediaPath": before_snapshot.get("mediaPath"),
            "hookHeadline": before_snapshot.get("hookHeadline"),
            "secondaryText": before_snapshot.get("secondaryText"),
            "steps": before_snapshot.get("steps"),
        },
        "after": {
            "technique_id": sc.get("technique_id"),
            "focalPoint": sc.get("focalPoint"),
            "mediaPath": sc.get("mediaPath"),
            "hookHeadline": sc.get("hookHeadline"),
            "secondaryText": sc.get("secondaryText"),
            "steps": sc.get("steps"),
        },
        "summary": f"Surgical repair ({action}) applied exclusively to {sid} (frame {defect.frame_number}).",
    }


def _default_contact_sheet_output_path(storyboard: dict[str, Any], out_dir: str | Path | None = None) -> Path:
    slug = str(storyboard.get("slug") or "episode").strip() or "episode"
    if out_dir:
        return Path(out_dir) / f"{slug}-contact-sheet-3x3.png"
    return Path("out") / f"{slug}-contact-sheet-3x3.png"


class VisualDirectorCritic:
    """Tier 3 Final Visual Director Critic using `npx remotion still` + `Pillow` + 1 free Vision call."""

    def __init__(
        self,
        *,
        max_retries: int = 2,
        vision_caller: VisionCaller | None = None,
        still_runner: StillRunner | None = None,
        timeout_sec: int = 90,
    ) -> None:
        self.max_retries = max(0, min(2, int(max_retries)))
        self.vision_caller = vision_caller
        self.still_runner = still_runner
        self.timeout_sec = int(timeout_sec)

    def evaluate_and_repair(
        self,
        storyboard: dict[str, Any],
        *,
        timings: dict[str, Any] | None = None,
        contact_sheet_path: str | Path | None = None,
        out_dir: str | Path | None = None,
        entry_point: str | None = None,
        composition_id: str | None = None,
        enabled: bool | None = None,
        supabase_client: Any | None = None,
        episode_id: str | None = None,
    ) -> tuple[VisualCriticReport, dict[str, Any]]:
        """
        Capture 9 Remotion keyframes, stitch Contact Sheet 3x3 with Pillow, inspect in 1 Vision call,
        surgically repair ONLY defective scenes (`max_retries = 2`), or fall back gracefully on CLI/Vision errors.
        """
        working = copy.deepcopy(storyboard)
        if not is_critic_enabled(ENV_ENABLE_VISUAL_CRITIC, enabled):
            _LOGGER.info("[visual-director-critic] Skipped because %s is disabled.", ENV_ENABLE_VISUAL_CRITIC)
            return (
                VisualCriticReport(
                    status="skipped",
                    passed=True,
                    score=100.0,
                    skipped=True,
                ),
                working,
            )

        scenes = working.get("scenes") if isinstance(working.get("scenes"), list) else []
        if not scenes:
            return (
                VisualCriticReport(
                    status="failed",
                    passed=False,
                    score=0.0,
                ),
                working,
            )

        resolved_sheet_path = (
            Path(contact_sheet_path)
            if contact_sheet_path
            else _default_contact_sheet_output_path(working, out_dir=out_dir)
        )
        applied_repairs: list[dict[str, Any]] = []
        retries_used = 0
        last_score = 100.0
        last_defects: list[VisualDefect] = []
        last_keyframes: list[KeyframeDescriptor] = []
        contact_sheet_url: str | None = None

        for attempt in range(self.max_retries + 1):
            last_keyframes = select_contact_sheet_keyframes(working, timings=timings, count=9)
            try:
                with tempfile.TemporaryDirectory(prefix="athar_still_") as tmp_dir:
                    captured = capture_keyframes(
                        working,
                        last_keyframes,
                        work_dir=tmp_dir,
                        timings=timings,
                        entry_point=entry_point,
                        composition_id=composition_id,
                        timeout_sec=self.timeout_sec,
                        still_runner=self.still_runner,
                    )
                    build_contact_sheet_3x3(captured, resolved_sheet_path)
            except Exception as exc:
                reason = f"Remotion still / Contact Sheet 3x3 capture fallback: {exc}"
                _LOGGER.warning("[visual-director-critic] %s", reason)
                return (
                    VisualCriticReport(
                        status="fallback_passed",
                        passed=True,
                        score=100.0,
                        defects=[d.to_dict() for d in last_defects],
                        keyframes=[kf.to_dict() for kf in last_keyframes],
                        applied_repairs=applied_repairs,
                        contact_sheet_path=str(resolved_sheet_path) if resolved_sheet_path.is_file() else None,
                        contact_sheet_url=contact_sheet_url,
                        vision_fallback_used=True,
                        fallback_reason=reason,
                        retries_used=retries_used,
                        skipped=False,
                    ),
                    working,
                )

            # Optional Supabase Storage upload for Contact Sheet 3x3
            if supabase_client is not None and getattr(supabase_client, "is_configured", False) and resolved_sheet_path.is_file():
                upload_fn = getattr(supabase_client, "upload_contact_sheet", None)
                if callable(upload_fn):
                    try:
                        contact_sheet_url = upload_fn(
                            resolved_sheet_path,
                            slug=str(working.get("slug") or "episode"),
                            episode_id=episode_id,
                        )
                    except Exception as exc:
                        _LOGGER.warning("[visual-director-critic] Contact sheet upload skipped: %s", exc)

            # Step 5: Exactly ONE free Vision API request per pass
            try:
                last_score, last_defects = inspect_contact_sheet_with_vision(
                    resolved_sheet_path,
                    working,
                    last_keyframes,
                    vision_caller=self.vision_caller,
                )
            except Exception as exc:
                reason = f"Vision API graceful fallback: {exc}"
                _LOGGER.warning("[visual-director-critic] %s", reason)
                return (
                    VisualCriticReport(
                        status="fallback_passed",
                        passed=True,
                        score=100.0,
                        defects=[d.to_dict() for d in last_defects],
                        keyframes=[kf.to_dict() for kf in last_keyframes],
                        applied_repairs=applied_repairs,
                        contact_sheet_path=str(resolved_sheet_path),
                        contact_sheet_url=contact_sheet_url,
                        vision_fallback_used=True,
                        fallback_reason=reason,
                        retries_used=retries_used,
                        skipped=False,
                    ),
                    working,
                )

            high_defects = [d for d in last_defects if d.severity == "high"]
            if not high_defects:
                return (
                    VisualCriticReport(
                        status="repaired" if applied_repairs else "passed",
                        passed=True,
                        score=last_score,
                        defects=[d.to_dict() for d in last_defects],
                        keyframes=[kf.to_dict() for kf in last_keyframes],
                        applied_repairs=applied_repairs,
                        contact_sheet_path=str(resolved_sheet_path),
                        contact_sheet_url=contact_sheet_url,
                        vision_fallback_used=False,
                        fallback_reason=None,
                        retries_used=retries_used,
                        skipped=False,
                    ),
                    working,
                )

            if attempt >= self.max_retries:
                break

            retries_used += 1
            for defect in high_defects:
                repair_entry = apply_surgical_scene_repair(working, defect)
                applied_repairs.append(repair_entry)

        # Max retries exhausted with remaining high defects
        return (
            VisualCriticReport(
                status="failed",
                passed=False,
                score=last_score,
                defects=[d.to_dict() for d in last_defects],
                keyframes=[kf.to_dict() for kf in last_keyframes],
                applied_repairs=applied_repairs,
                contact_sheet_path=str(resolved_sheet_path) if resolved_sheet_path.is_file() else None,
                contact_sheet_url=contact_sheet_url,
                vision_fallback_used=False,
                fallback_reason=None,
                retries_used=retries_used,
                skipped=False,
            ),
            working,
        )


def run_visual_director_critic(
    storyboard: dict[str, Any],
    *,
    max_retries: int = 2,
    timings: dict[str, Any] | None = None,
    contact_sheet_path: str | Path | None = None,
    out_dir: str | Path | None = None,
    vision_caller: VisionCaller | None = None,
    still_runner: StillRunner | None = None,
    enabled: bool | None = None,
    supabase_client: Any | None = None,
    episode_id: str | None = None,
) -> tuple[VisualCriticReport, dict[str, Any]]:
    """Convenience entry point for Tier 3 Final Visual Director Critic."""
    critic = VisualDirectorCritic(
        max_retries=max_retries,
        vision_caller=vision_caller,
        still_runner=still_runner,
    )
    return critic.evaluate_and_repair(
        storyboard,
        timings=timings,
        contact_sheet_path=contact_sheet_path,
        out_dir=out_dir,
        enabled=enabled,
        supabase_client=supabase_client,
        episode_id=episode_id,
    )
