#!/usr/bin/env python3
"""
Athar Studio Zero-AI Pre-Render Single-Frame Visual Gate & Deterministic Auto-Heal
(`scripts/prerender_visual_heal.py`).

Purpose:
- Runs strictly ONCE (`MAX_PASSES = 1`) right AFTER props JSON + assets are finalized
  and BEFORE the full 30fps Cinema-CPU chunked render step on `tiktok_viral` / Shorts renders.
- Uses `cinema_motion_blur_samples: 1` during single-frame checks so healing stays fast.
- Captures 1 mid-beat PNG still frame per programmatic stage beat
  (`hero_kinetic`, `gauge_barrier`, `vector_prism`, `split_wipe`), capped at 8 stills
  with a strict per-still timeout so CI can never hang.
- Computes deterministic BT.709 luminance metrics (`mean`, `std`, `bright_pct > 55`)
  and a 16x16 grayscale `frame_hash` signature to catch blank/duplicate low-content frames.
- Deterministically heals ONLY unhealthy beats to full-bleed `editorial_scene_full`
  inside the props JSON (keeping/borrowing a valid full-bleed `media_url` / `video_url`)
  so the full 60fps render runs ONCE and passes `qa-gate`.
- Zero Gemini calls, zero Cloudflare calls, zero retry loops.
- Fails open safely on unexpected CLI/still-capture errors (`qa-gate` stays the hard gate).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image

MAX_PASSES = 1
PROGRAMMATIC_STAGES = frozenset(
    {"hero_kinetic", "gauge_barrier", "vector_prism", "split_wipe", "evidence_highlighter"}
)
DEPTH_3D_STAGE_LABEL = "depth_3d"
BLENDER_HERO_STAGE_LABEL = "blender_hero"
SPLIT_VIDEO_STAGE_LABEL = "split_video"
SPLIT_EDITORIAL_STAGE_LABEL = "split_editorial"
DEFAULT_MAX_DEPTH_3D_STILLS = 4
DEFAULT_MAX_BLENDER_STILLS = 2
DEFAULT_MAX_SPLIT_CUT_STILLS = 3
_SPLIT_CUT_ID_RE = re.compile(r"_cut\d+$", re.IGNORECASE)
BORDER_STRIP_PX = 12
BORDER_BLACK_MAX_LUMA = 4.0
BORDER_CENTER_MIN_LUMA = 20.0
HEAL_TARGET_MODE = "editorial_scene_full"
DEFAULT_COMPOSITION = "AtharFactoryVideo"
DEFAULT_MAX_STILLS = 8
DEFAULT_STILL_TIMEOUT_SEC = 75

BRIGHT_PIXEL_LUMA_THRESHOLD = 55.0
MIN_MEAN_LUMA = 15.0
MIN_BRIGHT_PCT = 3.0
MIN_STD_LUMA = 14.0
DEPTH_3D_MIN_MEAN_LUMA = 16.0
DEPTH_3D_MOODY_PASS_MEAN_LUMA = 22.0
DEPTH_3D_MIN_BRIGHT_PCT = 1.2
DUPLICATE_LOW_BRIGHT_PCT = 5.0

HEAL_CLEAR_MOTION_KEYS = (
    "nodes",
    "edges",
    "initial_pct",
    "final_pct",
    "barrier_label_ar",
    "break_on_word",
    "morph_from",
    "morph_to",
)
HEAL_CLEAR_TEMPLATES = frozenset(
    {"split_contrast", "stat_timeline", "comparison", "animated_data_visual", "pause_dossier"}
)

IMAGE_ASSET_KEYS = (
    "media_url",
    "imageUrl",
    "mediaPath",
    "mediaUrl",
    "photoUrl",
    "backgroundImage",
    "bg_blur_url",
)
VIDEO_ASSET_KEYS = (
    "video_url",
    "videoUrl",
    "backgroundVideo",
    "brollUrl",
)
ASSET_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp"})
ASSET_SKIP_TOKENS = ("cover", "scrim", "vignette", "cutout", "qa-", "qa_", "thumb", "preview")

CaptureStillFn = Callable[[Path, int, Path], Tuple[bool, Optional[str]]]


def compute_still_metrics(img_or_path: Path | Image.Image) -> Dict[str, Any]:
    """Compute BT.709 luminance stats (`mean`, `std`, `bright_pct > 55`) and 16x16 `frame_hash`."""
    if isinstance(img_or_path, Image.Image):
        rgb = img_or_path.convert("RGB")
        close_after = False
    else:
        with Image.open(img_or_path) as opened:
            rgb = opened.convert("RGB")
        close_after = True

    try:
        arr = np.asarray(rgb, dtype=np.float32)
        if arr.ndim == 3 and arr.shape[-1] >= 3:
            luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
        else:
            luma = arr

        mean_luma = float(luma.mean())
        std_luma = float(luma.std())
        bright_ratio = float(np.mean(luma > BRIGHT_PIXEL_LUMA_THRESHOLD))

        # Border-leak check: 12px border strip pitch-black (< 4.0) while frame center > 20.0
        lh, lw = luma.shape[:2]
        bs = max(1, min(BORDER_STRIP_PX, lh // 4, lw // 4))
        cy0, cy1 = lh // 4, max(lh // 4 + 1, (3 * lh) // 4)
        cx0, cx1 = lw // 4, max(lw // 4 + 1, (3 * lw) // 4)
        border_top = float(luma[:bs, :].mean())
        border_bottom = float(luma[lh - bs :, :].mean())
        border_left = float(luma[:, :bs].mean())
        border_right = float(luma[:, lw - bs :].mean())
        center_luma = float(luma[cy0:cy1, cx0:cx1].mean())
        min_border = min(border_top, border_bottom, border_left, border_right)

        gray_16 = rgb.convert("L").resize((16, 16), Image.Resampling.BILINEAR)
        sig_bytes = np.asarray(gray_16, dtype=np.uint8).tobytes()
        frame_hash = hashlib.sha256(sig_bytes).hexdigest()[:16]

        return {
            "mean": round(mean_luma, 2),
            "std": round(std_luma, 2),
            "bright_pct": round(bright_ratio * 100.0, 3),
            "border_min_mean": round(min_border, 2),
            "center_mean": round(center_luma, 2),
            "frame_hash": frame_hash,
        }
    finally:
        if close_after:
            rgb.close()


def _detect_programmatic_stage(scene: Dict[str, Any], *, is_vertical: bool) -> Optional[str]:
    ms = scene.get("motion_spec") if isinstance(scene.get("motion_spec"), dict) else {}
    ms_stage = str(ms.get("stage_type") or "").strip().lower()
    if ms_stage in PROGRAMMATIC_STAGES:
        return ms_stage

    sc_stage = str(scene.get("stage_type") or "").strip().lower()
    if sc_stage in PROGRAMMATIC_STAGES:
        return sc_stage

    vm = str(scene.get("collage_visual_mode") or scene.get("visual_mode") or "").strip().lower()
    if vm in PROGRAMMATIC_STAGES:
        return vm

    tpl = str(scene.get("template") or "").strip().lower()
    comp = scene.get("comparisonData") if isinstance(scene.get("comparisonData"), dict) else {}
    if tpl == "split_contrast" and comp.get("sideALabel") and comp.get("sideBLabel"):
        return "split_wipe"

    checklist = scene.get("checklist_items")
    if (
        is_vertical
        and isinstance(checklist, list)
        and (len(checklist) >= 3 or (len(checklist) >= 2 and tpl == "pause_dossier"))
    ):
        return "vector_prism"

    return None


def _compute_scene_frame_ranges(
    props: Dict[str, Any],
) -> Tuple[List[Tuple[int, int]], int, float]:
    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    timings = props.get("timings") if isinstance(props.get("timings"), dict) else {}
    platform = str(props.get("platform") or script.get("platform") or "tiktok").strip().lower()
    is_youtube = platform == "youtube"

    explicit_fps = props.get("fps") or script.get("fps")
    try:
        fps = float(explicit_fps) if explicit_fps else 30.0
    except Exception:
        fps = 30.0
    fps = max(1.0, fps)

    try:
        src_fps = max(1.0, float(timings.get("fps") or fps))
    except Exception:
        src_fps = fps
    scale = fps / src_fps

    raw_total = timings.get("totalFrames")
    try:
        total_frames = int(math.ceil(float(raw_total) * scale)) if raw_total else 0
    except Exception:
        total_frames = 0

    raw_scene_timings = timings.get("scenes") if isinstance(timings.get("scenes"), list) else []
    timing_by_id: Dict[str, Dict[str, Any]] = {}
    for st in raw_scene_timings:
        if isinstance(st, dict) and st.get("sceneId"):
            timing_by_id[str(st["sceneId"])] = st

    if total_frames <= 0:
        est_sum = 0.0
        for sc in scenes:
            if isinstance(sc, dict):
                try:
                    est_sum += max(0.5, float(sc.get("estimatedDurationSec") or 4.0))
                except Exception:
                    est_sum += 4.0
        total_frames = max(1, int(math.ceil(max(2.0, est_sum) * fps)))

    if not scenes:
        return [], total_frames, fps

    ranges: List[Tuple[int, int]] = []
    if timing_by_id or raw_scene_timings:
        cursor = 0
        for idx, sc in enumerate(scenes):
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}") if isinstance(sc, dict) else f"Scene{idx + 1:02d}"
            st = timing_by_id.get(sid)
            if st is None and idx < len(raw_scene_timings) and isinstance(raw_scene_timings[idx], dict):
                st = raw_scene_timings[idx]
            if st is not None:
                try:
                    sf_raw = st.get("startFrame")
                    ef_raw = st.get("endFrame")
                    if sf_raw is not None:
                        start_f = int(round(float(sf_raw) * scale))
                    else:
                        start_f = int(round((float(st.get("startMs") or 0.0) / 1000.0) * fps))
                    if ef_raw is not None:
                        end_f = int(round(float(ef_raw) * scale))
                    elif st.get("durationFrames") is not None:
                        end_f = start_f + int(round(float(st["durationFrames"]) * scale))
                    else:
                        end_f = int(round((float(st.get("endMs") or 0.0) / 1000.0) * fps))
                    start_f = max(0, min(total_frames - 1, start_f))
                    end_f = max(start_f + 1, min(total_frames, end_f))
                except Exception:
                    start_f = cursor
                    end_f = max(start_f + 1, total_frames)
            else:
                start_f = max(0, min(total_frames - 1, cursor))
                end_f = total_frames if idx == len(scenes) - 1 else max(
                    start_f + 1,
                    min(total_frames, start_f + int(round(4.0 * fps))),
                )
            cursor = end_f
            ranges.append((start_f, end_f))
        return ranges, max(total_frames, ranges[-1][1]), fps

    weights: List[float] = []
    for sc in scenes:
        try:
            weights.append(max(0.5, float((sc or {}).get("estimatedDurationSec") or 4.0)))
        except Exception:
            weights.append(4.0)
    total_w = max(1.0, sum(weights))
    cursor = 0
    for idx, w in enumerate(weights):
        start_f = cursor
        end_f = total_frames if idx == len(weights) - 1 else max(
            start_f + 1,
            min(total_frames, int(round(start_f + (w / total_w) * total_frames))),
        )
        cursor = end_f
        ranges.append((start_f, end_f))
    return ranges, total_frames, fps


def find_programmatic_beats(
    props: Dict[str, Any],
    *,
    max_stills: int = DEFAULT_MAX_STILLS,
) -> List[Dict[str, Any]]:
    """Locate programmatic stage beats plus up to 4 evenly distributed `depth_3d` beats across the full timeline."""
    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    platform = str(props.get("platform") or script.get("platform") or "tiktok").strip().lower()
    is_vertical = platform != "youtube"

    ranges, total_frames, fps = _compute_scene_frame_ranges(props)
    cap = max(1, int(max_stills))
    primary_targets: List[Dict[str, Any]] = []
    depth_3d_candidates: List[Dict[str, Any]] = []
    split_cut_added = 0

    def _build_entry(idx: int, sid: str, stage: str) -> Dict[str, Any]:
        start_f, end_f = ranges[idx] if idx < len(ranges) else (0, max(1, total_frames))
        span = max(1, end_f - start_f)
        mid_f = start_f + span // 2
        if span >= 8:
            mid_f = max(start_f + 4, min(end_f - 2, mid_f))
        mid_f = max(0, min(max(0, total_frames - 1), mid_f))
        return {
            "scene_index": idx,
            "scene_id": sid,
            "stage_type": stage,
            "start_frame": start_f,
            "end_frame": end_f,
            "mid_frame": mid_f,
            "fps": fps,
        }

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        stage = _detect_programmatic_stage(sc, is_vertical=is_vertical)
        d3 = sc.get("depth_3d") if isinstance(sc.get("depth_3d"), dict) else None
        is_d3_ready = bool(
            is_vertical
            and d3
            and d3.get("ready") is True
            and d3.get("fg_url")
            and d3.get("bg_inpaint_url")
        )
        b3 = sc.get("blender_3d") if isinstance(sc.get("blender_3d"), dict) else None
        is_b3_ready = bool(
            is_vertical
            and b3
            and b3.get("ready") is True
            and b3.get("video_url")
        )
        has_video_ref = any(str(sc.get(k) or "").strip() for k in VIDEO_ASSET_KEYS)
        has_img_ref = any(str(sc.get(k) or "").strip() for k in IMAGE_ASSET_KEYS)
        is_split_cut = bool(_SPLIT_CUT_ID_RE.search(sid) or sc.get("cut_in_reframe") is True)
        if stage:
            primary_targets.append(_build_entry(idx, sid, stage))
        elif is_b3_ready and sum(1 for t in primary_targets if t.get("stage_type") == BLENDER_HERO_STAGE_LABEL) < DEFAULT_MAX_BLENDER_STILLS:
            primary_targets.append(_build_entry(idx, sid, BLENDER_HERO_STAGE_LABEL))
        elif is_split_cut and (has_video_ref or has_img_ref) and split_cut_added < DEFAULT_MAX_SPLIT_CUT_STILLS:
            # Always inspect split `_cut1` video/editorial beats for `border_letterbox_leak`!
            primary_targets.append(
                _build_entry(idx, sid, SPLIT_VIDEO_STAGE_LABEL if has_video_ref else SPLIT_EDITORIAL_STAGE_LABEL)
            )
            split_cut_added += 1
        elif is_d3_ready:
            depth_3d_candidates.append(_build_entry(idx, sid, DEPTH_3D_STAGE_LABEL))

    # Reserve slots evenly for up to 4 `depth_3d` beats spanning start, middle, and end of the timeline
    remaining_for_d3 = max(0, cap - len(primary_targets))
    d3_quota = min(DEFAULT_MAX_DEPTH_3D_STILLS, remaining_for_d3, len(depth_3d_candidates))
    selected_d3: List[Dict[str, Any]] = []
    if d3_quota == 1:
        selected_d3 = [depth_3d_candidates[len(depth_3d_candidates) // 2]]
    elif d3_quota > 1:
        n_cands = len(depth_3d_candidates)
        seen_pos: set[int] = set()
        for k in range(d3_quota):
            pos = int(round((k * (n_cands - 1)) / float(d3_quota - 1)))
            pos = max(0, min(n_cands - 1, pos))
            while pos in seen_pos and pos + 1 < n_cands:
                pos += 1
            seen_pos.add(pos)
            selected_d3.append(depth_3d_candidates[pos])

    targets = (primary_targets[:cap] + selected_d3)[:cap]
    targets.sort(key=lambda item: int(item["scene_index"]))
    return targets


def evaluate_beat_health(
    entries: Sequence[Tuple[Dict[str, Any], Dict[str, Any]]],
) -> List[Dict[str, Any]]:
    """Evaluate captured beat metrics and flag dark voids, faint UI, flat frames, or duplicate low-content frames."""
    results: List[Dict[str, Any]] = []
    seen_hashes: Dict[str, List[int]] = {}

    for pos, (target, metrics) in enumerate(entries):
        stage_type = str(target.get("stage_type") or "")
        is_depth_3d = stage_type in (DEPTH_3D_STAGE_LABEL, BLENDER_HERO_STAGE_LABEL)
        mean_luma = float(metrics.get("mean", 0.0))
        std_luma = float(metrics.get("std", 0.0))
        bright_pct = float(metrics.get("bright_pct", 0.0))
        frame_hash = str(metrics.get("frame_hash") or "").strip()

        reasons: List[str] = []
        if is_depth_3d:
            # Dark-luxury moody 3D shots pass whenever mean>=22, std>=14, bright_pct>=1.2%
            if mean_luma < DEPTH_3D_MIN_MEAN_LUMA:
                reasons.append("underexposed_void")
                reasons.append("low_bright_coverage")
            elif bright_pct < DEPTH_3D_MIN_BRIGHT_PCT:
                reasons.append("low_bright_coverage")
            elif mean_luma < DEPTH_3D_MOODY_PASS_MEAN_LUMA and bright_pct < MIN_BRIGHT_PCT:
                reasons.append("low_bright_coverage")
            if std_luma < MIN_STD_LUMA:
                reasons.append("flat_low_contrast")
        else:
            if mean_luma < MIN_MEAN_LUMA:
                reasons.append("underexposed_void")
            if bright_pct < MIN_BRIGHT_PCT:
                reasons.append("low_bright_coverage")
            if std_luma < MIN_STD_LUMA:
                reasons.append("flat_low_contrast")
        border_min = metrics.get("border_min_mean")
        center_mean = metrics.get("center_mean")
        if (
            border_min is not None
            and center_mean is not None
            and float(border_min) < BORDER_BLACK_MAX_LUMA
            and float(center_mean) > BORDER_CENTER_MIN_LUMA
        ):
            reasons.append("border_letterbox_leak")

        if frame_hash:
            prev_indices = seen_hashes.get(frame_hash, [])
            if prev_indices and bright_pct < DUPLICATE_LOW_BRIGHT_PCT:
                low_prev = [
                    pi for pi in prev_indices
                    if float(results[pi]["bright_pct"]) < DUPLICATE_LOW_BRIGHT_PCT
                ]
                if low_prev:
                    reasons.append("duplicate_low_content_frame")
                    for pi in low_prev:
                        if "duplicate_low_content_frame" not in results[pi]["reasons"]:
                            results[pi]["reasons"].append("duplicate_low_content_frame")
                            results[pi]["healthy"] = False
            seen_hashes.setdefault(frame_hash, []).append(pos)

        results.append(
            {
                "scene_index": int(target["scene_index"]),
                "scene_id": str(target["scene_id"]),
                "stage_type": str(target["stage_type"]),
                "mid_frame": int(target["mid_frame"]),
                "mean": round(mean_luma, 2),
                "std": round(std_luma, 2),
                "bright_pct": round(bright_pct, 3),
                "frame_hash": frame_hash,
                "reasons": reasons,
                "healthy": len(reasons) == 0,
            }
        )
    return results


def _is_asset_usable(url: Any, public_dir: Optional[Path]) -> bool:
    if not isinstance(url, str):
        return False
    clean = url.strip()
    if not clean:
        return False
    if clean.startswith(("http://", "https://", "data:")):
        return True
    if public_dir is None or not public_dir.exists():
        return True
    rel = clean.lstrip("/\\")
    cand = public_dir / rel
    return cand.is_file() and cand.stat().st_size > 256


def _extract_scene_media_pair(
    scene: Dict[str, Any],
    public_dir: Optional[Path],
) -> Tuple[Optional[str], Optional[str]]:
    img_url: Optional[str] = None
    vid_url: Optional[str] = None
    for key in IMAGE_ASSET_KEYS:
        val = scene.get(key)
        if _is_asset_usable(val, public_dir):
            img_url = str(val).strip()
            break
    for key in VIDEO_ASSET_KEYS:
        val = scene.get(key)
        if _is_asset_usable(val, public_dir):
            vid_url = str(val).strip()
            break
    payload = scene.get("visual_payload") if isinstance(scene.get("visual_payload"), dict) else {}
    if not img_url:
        for key in ("media_url", "mediaUrl", "bg_blur_url"):
            val = payload.get(key)
            if _is_asset_usable(val, public_dir):
                img_url = str(val).strip()
                break
    if not vid_url:
        for key in ("video_url", "videoUrl"):
            val = payload.get(key)
            if _is_asset_usable(val, public_dir):
                vid_url = str(val).strip()
                break
    return img_url, vid_url


def _collect_episode_asset_pool(
    scenes: Sequence[Any],
    public_dir: Optional[Path],
    slug: str,
) -> List[Tuple[str, str]]:
    """Collect verified `(kind, rel_url)` assets preferring unused local disk images first."""
    referenced: set[str] = set()
    scene_pool: List[Tuple[str, str]] = []
    seen_urls: set[str] = set()

    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        img_u, vid_u = _extract_scene_media_pair(sc, public_dir)
        if img_u:
            referenced.add(img_u.lstrip("/\\").replace("\\", "/"))
            if img_u not in seen_urls:
                seen_urls.add(img_u)
                scene_pool.append(("image", img_u))
        if vid_u:
            referenced.add(vid_u.lstrip("/\\").replace("\\", "/"))
            if vid_u not in seen_urls:
                seen_urls.add(vid_u)
                scene_pool.append(("video", vid_u))

    disk_unreferenced: List[Tuple[str, str]] = []
    if public_dir is not None and slug:
        slug_dir = public_dir / "assets" / slug
        if slug_dir.is_dir():
            for fp in sorted(slug_dir.iterdir()):
                if not fp.is_file() or fp.suffix.lower() not in ASSET_EXTENSIONS:
                    continue
                low_name = fp.name.lower()
                if any(tok in low_name for tok in ASSET_SKIP_TOKENS):
                    continue
                if fp.stat().st_size <= 256:
                    continue
                rel = f"assets/{slug}/{fp.name}"
                if rel not in referenced and rel not in seen_urls:
                    seen_urls.add(rel)
                    disk_unreferenced.append(("image", rel))

    return disk_unreferenced + scene_pool


def heal_scene_to_editorial_full(
    scene: Dict[str, Any],
    *,
    all_scenes: Sequence[Any],
    public_dir: Optional[Path],
    slug: str,
    reason: str,
    borrow_counts: Dict[str, int],
) -> Dict[str, Any]:
    """Deterministically demote a failing programmatic beat to full-bleed `editorial_scene_full`."""
    own_img, own_vid = _extract_scene_media_pair(scene, public_dir)
    chosen_img = own_img
    chosen_vid = own_vid
    borrowed_from_pool = False

    if not chosen_img and not chosen_vid:
        pool = _collect_episode_asset_pool(all_scenes, public_dir, slug)
        if pool:
            # Prefer least-borrowed image assets first so distinct healed beats avoid duplicating if possible
            pool.sort(key=lambda item: (borrow_counts.get(item[1], 0), 0 if item[0] == "image" else 1))
            kind, picked_url = pool[0]
            borrow_counts[picked_url] = borrow_counts.get(picked_url, 0) + 1
            borrowed_from_pool = True
            if kind == "video":
                chosen_vid = picked_url
            else:
                chosen_img = picked_url

    prev_ms = scene.get("motion_spec") if isinstance(scene.get("motion_spec"), dict) else {}
    carry = str(prev_ms.get("carry_transition") or "cut_on_motion").strip() or "cut_on_motion"
    new_ms: Dict[str, Any] = {
        "stage_type": HEAL_TARGET_MODE,
        "carry_transition": carry,
        "pacing_class": "standard",
    }
    for key in HEAL_CLEAR_MOTION_KEYS:
        new_ms.pop(key, None)

    scene["stage_type"] = HEAL_TARGET_MODE
    scene["visual_mode"] = HEAL_TARGET_MODE
    scene["collage_visual_mode"] = HEAL_TARGET_MODE
    scene["motion_spec"] = new_ms
    scene.pop("cutout_url", None)

    tpl = str(scene.get("template") or "").strip().lower()
    if tpl in HEAL_CLEAR_TEMPLATES:
        scene["template"] = HEAL_TARGET_MODE
    scene.pop("checklist_items", None)
    scene.pop("checklist_title", None)

    if chosen_img:
        scene["media_url"] = chosen_img
        if borrowed_from_pool:
            scene["imageUrl"] = chosen_img
            scene["mediaUrl"] = chosen_img
            scene["bg_blur_url"] = chosen_img
            scene.pop("dhash_hex", None)
        elif not scene.get("bg_blur_url"):
            scene["bg_blur_url"] = chosen_img
    if chosen_vid:
        scene["video_url"] = chosen_vid
        if borrowed_from_pool:
            scene["videoUrl"] = chosen_vid

    scene["prerender_healed"] = True
    scene["prerender_heal_reason"] = reason
    return {
        "healed_asset": chosen_img or chosen_vid or "",
        "borrowed_from_pool": borrowed_from_pool,
    }


def _find_npx_bin() -> str:
    return shutil.which("npx.cmd" if os.name == "nt" else "npx") or shutil.which("npx") or "npx"


def _maybe_bundle_remotion(
    bundle_out_dir: Path,
    *,
    timeout_sec: int = 120,
) -> Optional[Path]:
    npx_bin = _find_npx_bin()
    cmd = [npx_bin, "remotion", "bundle", f"--out-dir={bundle_out_dir}"]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_sec)
        if res.returncode == 0 and (bundle_out_dir / "index.html").is_file():
            return bundle_out_dir
        tail = (res.stderr or res.stdout or "").strip()[-400:]
        print(f"[prerender-heal] WARN: bundle skipped (falling back to direct still): {tail}", flush=True)
    except Exception as exc:
        print(f"[prerender-heal] WARN: bundle failed (falling back to direct still): {exc}", flush=True)
    return None


def capture_still_remotion(
    props_path: Path,
    frame: int,
    out_png: Path,
    *,
    composition: str = DEFAULT_COMPOSITION,
    bundle_dir: Optional[Path] = None,
    public_dir: Optional[Path] = None,
    timeout_sec: int = DEFAULT_STILL_TIMEOUT_SEC,
) -> Tuple[bool, Optional[str]]:
    """Capture 1 PNG still frame via `npx remotion still` with strict per-still timeout."""
    npx_bin = _find_npx_bin()
    out_png.parent.mkdir(parents=True, exist_ok=True)
    if bundle_dir is not None and (bundle_dir / "index.html").is_file():
        cmd = [npx_bin, "remotion", "still", str(bundle_dir), composition, str(out_png)]
    else:
        cmd = [npx_bin, "remotion", "still", composition, str(out_png)]
        if public_dir is not None and public_dir.is_dir():
            cmd.append(f"--public-dir={public_dir}")
    cmd.extend(
        [
            f"--props={props_path}",
            f"--frame={int(frame)}",
            "--gl=angle",
            "--image-format=png",
            "--overwrite",
        ]
    )
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=max(5, int(timeout_sec)))
    except subprocess.TimeoutExpired:
        return False, f"timeout after {timeout_sec}s"
    except Exception as exc:
        return False, str(exc)

    if res.returncode != 0 or not out_png.is_file() or out_png.stat().st_size <= 256:
        tail = (res.stderr or res.stdout or "").strip()[-320:]
        return False, f"exit={res.returncode} {tail}".strip()
    return True, None


def _print_summary_table(rows: Sequence[Dict[str, Any]]) -> None:
    print("[prerender-heal] === Pre-Render Single-Frame Visual Audit (MAX_PASSES=1) ===", flush=True)
    print(
        f"[prerender-heal] {'scene_id':<12} {'stage':<15} {'frame':>6} {'mean':>6} {'std':>6} {'bright%':>8}  status",
        flush=True,
    )
    for row in rows:
        status = row.get("status") or ("PASS" if row.get("healthy") else f"HEALED -> {HEAL_TARGET_MODE}")
        reasons = row.get("reasons") or []
        suffix = f" ({','.join(reasons)})" if reasons and status.startswith("HEALED") else ""
        print(
            f"[prerender-heal] {str(row.get('scene_id', '')):<12} "
            f"{str(row.get('stage_type', '')):<15} "
            f"{int(row.get('mid_frame', 0)):>6} "
            f"{float(row.get('mean', 0.0)):>6.2f} "
            f"{float(row.get('std', 0.0)):>6.2f} "
            f"{float(row.get('bright_pct', 0.0)):>7.3f}%  "
            f"{status}{suffix}",
            flush=True,
        )


def _atomic_write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, path)


def run_prerender_visual_heal(
    props_path: Path,
    *,
    public_dir: Optional[Path] = None,
    composition: str = DEFAULT_COMPOSITION,
    bundle_dir: Optional[Path] = None,
    out_dir: Optional[Path] = None,
    report_json: Optional[Path] = None,
    max_stills: int = DEFAULT_MAX_STILLS,
    still_timeout_sec: int = DEFAULT_STILL_TIMEOUT_SEC,
    dry_run: bool = False,
    capture_fn: Optional[CaptureStillFn] = None,
) -> Dict[str, Any]:
    """Single-pass (`MAX_PASSES = 1`) pre-render visual gate & deterministic heal."""
    if not props_path.is_file():
        print(f"[prerender-heal] WARN: props file not found ({props_path}); skipping fail-open.", flush=True)
        return {"skipped": True, "reason": "missing_props", "passes": 0, "inspected": 0, "healed": 0, "rows": []}

    try:
        props = json.loads(props_path.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"[prerender-heal] WARN: failed reading props ({exc}); skipping fail-open.", flush=True)
        return {"skipped": True, "reason": "invalid_props", "passes": 0, "inspected": 0, "healed": 0, "rows": []}

    if not isinstance(props, dict):
        return {"skipped": True, "reason": "invalid_props_shape", "passes": 0, "inspected": 0, "healed": 0, "rows": []}

    targets = find_programmatic_beats(props, max_stills=max_stills)
    if not targets:
        print("[prerender-heal] No programmatic stages found; nothing to audit.", flush=True)
        rep = {"skipped": True, "reason": "no_programmatic_stages", "passes": 0, "inspected": 0, "healed": 0, "rows": []}
        if report_json is not None:
            _atomic_write_json(report_json, rep)
        return rep

    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug = str(props.get("slug") or script.get("slug") or "").strip()

    temp_ctx: Optional[tempfile.TemporaryDirectory[str]] = None
    work_dir = out_dir
    if work_dir is None:
        temp_ctx = tempfile.TemporaryDirectory(prefix="athar-prerender-heal-")
        work_dir = Path(temp_ctx.name)
    else:
        work_dir.mkdir(parents=True, exist_ok=True)

    bundle_tmp_ctx: Optional[tempfile.TemporaryDirectory[str]] = None
    heal_props_tmp_ctx: Optional[tempfile.TemporaryDirectory[str]] = None
    effective_bundle = bundle_dir if (bundle_dir is not None and (bundle_dir / "index.html").is_file()) else None
    try:
        if capture_fn is None:
            # Force cinema_motion_blur_samples=1 in a temporary props copy so single-frame checks stay fast
            heal_props_tmp_ctx = tempfile.TemporaryDirectory(prefix="athar-prerender-props-")
            fast_props_path = Path(heal_props_tmp_ctx.name) / "heal-props.json"
            fast_props = json.loads(json.dumps(props))
            fast_props["cinema_motion_blur_samples"] = 1
            if isinstance(fast_props.get("script"), dict):
                fast_props["script"]["cinema_motion_blur_samples"] = 1
            fast_props_path.write_text(json.dumps(fast_props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

            if effective_bundle is None and len(targets) >= 2:
                bundle_tmp_ctx = tempfile.TemporaryDirectory(prefix="athar-prerender-bundle-")
                effective_bundle = _maybe_bundle_remotion(Path(bundle_tmp_ctx.name))

            def _default_capture(_pp: Path, fr: int, out_p: Path) -> Tuple[bool, Optional[str]]:
                return capture_still_remotion(
                    fast_props_path,
                    fr,
                    out_p,
                    composition=composition,
                    bundle_dir=effective_bundle,
                    public_dir=public_dir,
                    timeout_sec=still_timeout_sec,
                )

            active_capture: CaptureStillFn = _default_capture
        else:
            active_capture = capture_fn

        captured: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
        capture_warnings: List[Dict[str, Any]] = []

        # Strictly single pass (MAX_PASSES == 1) — never retries or loops.
        for target in targets:
            out_png = work_dir / f"{target['scene_id']}_f{target['mid_frame']}_{target['stage_type']}.png"
            try:
                ok, err = active_capture(props_path, int(target["mid_frame"]), out_png)
            except Exception as exc:
                ok, err = False, str(exc)

            if not ok or not out_png.is_file():
                print(
                    f"[prerender-heal] WARN: capture failed for {target['scene_id']} "
                    f"(stage={target['stage_type']}, frame={target['mid_frame']}): {err} — fail-open.",
                    flush=True,
                )
                capture_warnings.append(
                    {
                        "scene_index": target["scene_index"],
                        "scene_id": target["scene_id"],
                        "stage_type": target["stage_type"],
                        "mid_frame": target["mid_frame"],
                        "mean": 0.0,
                        "std": 0.0,
                        "bright_pct": 0.0,
                        "healthy": True,
                        "status": "SKIPPED_CAPTURE_ERR",
                        "error": str(err or "unknown"),
                    }
                )
                continue

            try:
                metrics = compute_still_metrics(out_png)
            except Exception as exc:
                print(
                    f"[prerender-heal] WARN: pixel analysis failed for {target['scene_id']}: {exc} — fail-open.",
                    flush=True,
                )
                capture_warnings.append(
                    {
                        "scene_index": target["scene_index"],
                        "scene_id": target["scene_id"],
                        "stage_type": target["stage_type"],
                        "mid_frame": target["mid_frame"],
                        "mean": 0.0,
                        "std": 0.0,
                        "bright_pct": 0.0,
                        "healthy": True,
                        "status": "SKIPPED_ANALYSIS_ERR",
                        "error": str(exc),
                    }
                )
                continue

            captured.append((target, metrics))

        evaluated = evaluate_beat_health(captured)
        borrow_counts: Dict[str, int] = {}
        healed_count = 0

        for row in evaluated:
            if row["healthy"]:
                row["status"] = "PASS"
                continue
            healed_count += 1
            reason = ",".join(row["reasons"]) or "unhealthy"
            if not dry_run:
                s_idx = int(row["scene_index"])
                if 0 <= s_idx < len(scenes) and isinstance(scenes[s_idx], dict):
                    if row.get("stage_type") == BLENDER_HERO_STAGE_LABEL:
                        b3_obj = scenes[s_idx].get("blender_3d")
                        if isinstance(b3_obj, dict):
                            b3_obj["ready"] = False
                            b3_obj["prerender_heal_reason"] = reason
                        row["status"] = "HEALED -> blender_3d_disabled"
                    elif row.get("stage_type") == DEPTH_3D_STAGE_LABEL:
                        d3_obj = scenes[s_idx].get("depth_3d")
                        if isinstance(d3_obj, dict):
                            d3_obj["ready"] = False
                            d3_obj["mode"] = "depth_zoom_only"
                            d3_obj["prerender_heal_reason"] = reason
                        row["status"] = "HEALED -> depth_3d_disabled"
                    else:
                        if row.get("stage_type") == SPLIT_VIDEO_STAGE_LABEL:
                            for vk in VIDEO_ASSET_KEYS:
                                scenes[s_idx].pop(vk, None)
                        patch_info = heal_scene_to_editorial_full(
                            scenes[s_idx],
                            all_scenes=scenes,
                            public_dir=public_dir,
                            slug=slug,
                            reason=reason,
                            borrow_counts=borrow_counts,
                        )
                        row.update(patch_info)
                        row["status"] = f"HEALED -> {HEAL_TARGET_MODE}"
                else:
                    row["status"] = f"HEALED -> {HEAL_TARGET_MODE}"
            else:
                row["status"] = f"DRY_RUN_WOULD_HEAL -> {HEAL_TARGET_MODE}"

        if healed_count > 0 and not dry_run:
            _atomic_write_json(props_path, props)

        all_rows = evaluated + capture_warnings
        _print_summary_table(all_rows)

        report = {
            "skipped": False,
            "passes": MAX_PASSES,
            "dry_run": dry_run,
            "props_path": str(props_path),
            "inspected": len(evaluated),
            "capture_errors": len(capture_warnings),
            "healed": healed_count,
            "rows": all_rows,
        }
        if report_json is not None:
            _atomic_write_json(report_json, report)
        return report
    finally:
        if heal_props_tmp_ctx is not None:
            heal_props_tmp_ctx.cleanup()
        if bundle_tmp_ctx is not None:
            bundle_tmp_ctx.cleanup()
        if temp_ctx is not None:
            temp_ctx.cleanup()


def _parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Zero-AI Pre-Render Single-Frame Visual Gate & Deterministic Auto-Heal"
    )
    p.add_argument("--props", required=True, help="Path to draft/remotion props JSON (patched in-place on heal)")
    p.add_argument("--public-dir", default="public", help="Public directory containing episode assets")
    p.add_argument("--composition", default=DEFAULT_COMPOSITION, help="Remotion composition ID")
    p.add_argument("--bundle-dir", default="", help="Optional pre-bundled Remotion directory")
    p.add_argument("--out-dir", default="", help="Optional directory to keep captured PNG stills")
    p.add_argument("--report-json", default="", help="Optional path to emit JSON heal summary report")
    p.add_argument("--max-stills", type=int, default=DEFAULT_MAX_STILLS, help="Max programmatic stills to inspect")
    p.add_argument("--still-timeout", type=int, default=DEFAULT_STILL_TIMEOUT_SEC, help="Per-still timeout seconds")
    p.add_argument("--dry-run", action="store_true", help="Report findings without patching props JSON")
    return p.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = _parse_args(argv)
    try:
        run_prerender_visual_heal(
            Path(args.props),
            public_dir=Path(args.public_dir) if args.public_dir else None,
            composition=args.composition,
            bundle_dir=Path(args.bundle_dir) if args.bundle_dir else None,
            out_dir=Path(args.out_dir) if args.out_dir else None,
            report_json=Path(args.report_json) if args.report_json else None,
            max_stills=args.max_stills,
            still_timeout_sec=args.still_timeout,
            dry_run=args.dry_run,
        )
    except Exception as exc:
        # Fail-open safety: never block workflow on unexpected pre-check errors; qa-gate remains hard gate.
        print(f"[prerender-heal] WARN: unexpected pre-render heal error ({exc}); continuing fail-open.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
