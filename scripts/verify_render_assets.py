#!/usr/bin/env python3
"""
Mandatory Pre-Render CI Asset Verification Gate (`scripts/verify_render_assets.py`).

Runs right before `npx remotion render` in BOTH `render` and `extract-shorts` / spinoff flows
so Remotion can NEVER waste 15 minutes rendering empty dotted boxes, blank white squares,
transparent cutouts, pitch-black images, or green-screen chroma-key B-roll clips.

Checks for every scene in script.json / props.json / shorts-bundle.json:
1. Local path exists on disk under `public/` (automatically strips accidental leading `public/`).
2. File size > 2048 bytes (2 KB).
3. For images/cutouts (`.png`, `.jpg`, `.jpeg`, `.webp`): Pillow/numpy verifies:
   - NOT solid black (`mean_luminance >= 24.0`)
   - NOT solid white / blank cream (`mean_luminance <= 235.0`)
   - NOT low-contrast flat/blank (`std_dev >= 12.0`)
   - NOT empty transparent (`visible_ratio >= 0.06`, alpha > 20)
   - For `*_cutout.png` / `cutout_url`: NOT unkeyed opaque rectangle (`visible_ratio <= 0.94`)
   - NOT green/blue chroma-key screen (`chroma_green_ratio <= 0.12` and `chroma_blue_ratio <= 0.12`)
4. For local video files (`.mp4`, `.webm`): exists, size > 2048 bytes, and if OpenCV is available,
   samples the first frame to reject chroma-key green/blue screens (`> 0.12`).

Supports `--auto-repair` (regenerates missing `bg_blur_url` from valid `media_url`, swaps bad
`cutout_url` cleanly to valid `media_url`, clears dangling unrecoverable local refs, and optionally
re-sources missing scene assets via Cloudflare Flux / Unsplash / Pixabay when API keys exist)
and `--strict` (fails non-zero if any required scene asset fails verification).
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import json
import os
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Tuple

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from engine.media.cutout_processor import (  # noqa: E402
    compute_chroma_key_ratios,
    compute_image_luminance_stats,
    create_25d_blurred_backdrop,
)

MIN_ASSET_FILE_BYTES = 2048
MIN_IMAGE_DIM_PX = 64
MIN_MEAN_LUMINANCE = 24.0
MIN_VIDEO_MEAN_LUMINANCE = 18.0
MIN_VIDEO_STD_DEV = 14.0
VIDEO_SAMPLE_FRACTIONS: Tuple[float, ...] = (0.25, 0.50, 0.75)
MAX_MEAN_LUMINANCE = 235.0
MIN_STD_DEV = 12.0
MIN_VISIBLE_RATIO = 0.06
MAX_CUTOUT_VISIBLE_RATIO = 0.94
MAX_CHROMA_KEY_RATIO = 0.12

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
VIDEO_EXTS = {".mp4", ".webm", ".mov"}


@dataclass
class AssetCheckResult:
    scene_id: str
    field: str
    ref_path: str
    resolved_path: str
    is_remote: bool
    exists: bool
    size_bytes: int
    mean_luminance: float
    std_dev: float
    visible_ratio: float
    chroma_green_ratio: float
    chroma_blue_ratio: float
    passed: bool
    reason: str
    repaired: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def is_remote_url(ref: str) -> bool:
    low = str(ref or "").strip().lower()
    return low.startswith(("http://", "https://", "data:", "blob:"))


def normalize_public_rel(ref: str) -> str:
    cleaned = str(ref or "").strip().replace("\\", "/").lstrip("/")
    if cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if cleaned.startswith("public/"):
        cleaned = cleaned[len("public/"):]
    return cleaned


def resolve_local_asset_path(ref: str, public_dir: Path) -> Path:
    raw = str(ref or "").strip()
    if raw and Path(raw).is_absolute():
        return Path(raw)
    rel = normalize_public_rel(raw)
    return public_dir / rel


def _inspect_video_sampled_frames(
    path: Path,
    *,
    sample_fractions: Tuple[float, ...] = VIDEO_SAMPLE_FRACTIONS,
) -> Tuple[Optional[Dict[str, float]], Optional[str]]:
    """Sample video frames at 25%, 50%, 75% duration to detect pitch-black, flat, or chroma-key clips."""
    from engine.media.asset_guard import inspect_video_sampled_frames

    return inspect_video_sampled_frames(path, sample_fractions=sample_fractions)


def _inspect_video_first_frame(path: Path) -> Tuple[Optional[Dict[str, float]], Optional[str]]:
    """Backward-compatible wrapper delegating to multi-point (25%, 50%, 75%) video frame inspection."""
    return _inspect_video_sampled_frames(path)


def inspect_asset_file(
    ref: str,
    *,
    scene_id: str,
    field: str,
    public_dir: Path,
    min_bytes: int = MIN_ASSET_FILE_BYTES,
    min_mean: float = MIN_MEAN_LUMINANCE,
    min_video_mean: float = MIN_VIDEO_MEAN_LUMINANCE,
    min_video_std: float = MIN_VIDEO_STD_DEV,
    max_mean: float = MAX_MEAN_LUMINANCE,
    min_std: float = MIN_STD_DEV,
    min_visible_ratio: float = MIN_VISIBLE_RATIO,
    max_cutout_visible_ratio: float = MAX_CUTOUT_VISIBLE_RATIO,
    max_chroma_ratio: float = MAX_CHROMA_KEY_RATIO,
) -> AssetCheckResult:
    """Validate a single scene asset reference (existence, size, luminance, contrast, alpha, chroma)."""
    ref_str = str(ref or "").strip()
    if is_remote_url(ref_str):
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=ref_str,
            is_remote=True,
            exists=True,
            size_bytes=0,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=1.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=True,
            reason="remote_url_ok",
        )

    fpath = resolve_local_asset_path(ref_str, public_dir)
    if not fpath.is_file():
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=str(fpath),
            is_remote=False,
            exists=False,
            size_bytes=0,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=0.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=False,
            reason="missing_file",
        )

    size_bytes = int(fpath.stat().st_size)
    if size_bytes <= min_bytes:
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=str(fpath),
            is_remote=False,
            exists=True,
            size_bytes=size_bytes,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=0.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=False,
            reason=f"file_too_small({size_bytes}B<={min_bytes}B)",
        )

    ext = fpath.suffix.lower()
    if ext in VIDEO_EXTS:
        v_stats, v_err = _inspect_video_sampled_frames(fpath)
        if v_stats is not None:
            cg = float(v_stats.get("chroma_green_ratio") or 0.0)
            cb = float(v_stats.get("chroma_blue_ratio") or 0.0)
            mean_l = float(v_stats.get("mean_luminance") or 0.0)
            std_d = float(v_stats.get("std_dev") or 0.0)
            if cg > max_chroma_ratio or cb > max_chroma_ratio:
                return AssetCheckResult(
                    scene_id=scene_id,
                    field=field,
                    ref_path=ref_str,
                    resolved_path=str(fpath),
                    is_remote=False,
                    exists=True,
                    size_bytes=size_bytes,
                    mean_luminance=mean_l,
                    std_dev=std_d,
                    visible_ratio=1.0,
                    chroma_green_ratio=cg,
                    chroma_blue_ratio=cb,
                    passed=False,
                    reason=f"chroma_key_video(g={cg:.3f},b={cb:.3f})",
                )
            if mean_l < min_video_mean:
                return AssetCheckResult(
                    scene_id=scene_id,
                    field=field,
                    ref_path=ref_str,
                    resolved_path=str(fpath),
                    is_remote=False,
                    exists=True,
                    size_bytes=size_bytes,
                    mean_luminance=mean_l,
                    std_dev=std_d,
                    visible_ratio=1.0,
                    chroma_green_ratio=cg,
                    chroma_blue_ratio=cb,
                    passed=False,
                    reason=f"dark_black_video(mean={mean_l:.1f}<{min_video_mean:.1f})",
                )
            if std_d < min_video_std:
                return AssetCheckResult(
                    scene_id=scene_id,
                    field=field,
                    ref_path=ref_str,
                    resolved_path=str(fpath),
                    is_remote=False,
                    exists=True,
                    size_bytes=size_bytes,
                    mean_luminance=mean_l,
                    std_dev=std_d,
                    visible_ratio=1.0,
                    chroma_green_ratio=cg,
                    chroma_blue_ratio=cb,
                    passed=False,
                    reason=f"low_contrast_video(std={std_d:.1f}<{min_video_std:.1f})",
                )
            return AssetCheckResult(
                scene_id=scene_id,
                field=field,
                ref_path=ref_str,
                resolved_path=str(fpath),
                is_remote=False,
                exists=True,
                size_bytes=size_bytes,
                mean_luminance=mean_l,
                std_dev=std_d,
                visible_ratio=1.0,
                chroma_green_ratio=cg,
                chroma_blue_ratio=cb,
                passed=True,
                reason="ok",
            )
        if v_err:
            return AssetCheckResult(
                scene_id=scene_id,
                field=field,
                ref_path=ref_str,
                resolved_path=str(fpath),
                is_remote=False,
                exists=True,
                size_bytes=size_bytes,
                mean_luminance=0.0,
                std_dev=0.0,
                visible_ratio=0.0,
                chroma_green_ratio=0.0,
                chroma_blue_ratio=0.0,
                passed=False,
                reason=f"corrupt_or_unreadable_video({v_err})",
            )
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=str(fpath),
            is_remote=False,
            exists=True,
            size_bytes=size_bytes,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=1.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=True,
            reason="video_size_ok(no_cv2)",
        )

    if ext not in IMAGE_EXTS:
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=str(fpath),
            is_remote=False,
            exists=True,
            size_bytes=size_bytes,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=1.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=True,
            reason="ok_non_image",
        )

    try:
        with Image.open(fpath) as im:
            im.load()
            stats = compute_image_luminance_stats(im)
            chroma = compute_chroma_key_ratios(im)
    except Exception as exc:
        return AssetCheckResult(
            scene_id=scene_id,
            field=field,
            ref_path=ref_str,
            resolved_path=str(fpath),
            is_remote=False,
            exists=True,
            size_bytes=size_bytes,
            mean_luminance=0.0,
            std_dev=0.0,
            visible_ratio=0.0,
            chroma_green_ratio=0.0,
            chroma_blue_ratio=0.0,
            passed=False,
            reason=f"corrupt_image({type(exc).__name__})",
        )

    w = int(stats["width"])
    h = int(stats["height"])
    mean_l = float(stats["mean_luminance"])
    std_d = float(stats["std_dev"])
    vis_r = float(stats["visible_ratio"])
    cg = float(chroma["chroma_green_ratio"])
    cb = float(chroma["chroma_blue_ratio"])
    is_cutout = field == "cutout_url" or ref_str.lower().endswith("_cutout.png")
    is_blur_bg = field == "bg_blur_url" or ref_str.lower().endswith("_bg_blur.jpg")

    # Pre-darkened 2.5D backdrops legitimately sit darker (brightness 0.42x), so use gentler black/std bounds for them
    eff_min_mean = 6.0 if is_blur_bg else min_mean
    eff_min_std = 4.0 if is_blur_bg else min_std

    reason = "ok"
    passed = True
    if w < MIN_IMAGE_DIM_PX or h < MIN_IMAGE_DIM_PX:
        passed, reason = False, f"tiny_dims({w}x{h})"
    elif vis_r < min_visible_ratio:
        passed, reason = False, f"transparent_blank(vis={vis_r:.3f}<{min_visible_ratio:.2f})"
    elif is_cutout and vis_r > max_cutout_visible_ratio:
        passed, reason = False, f"unkeyed_cutout(vis={vis_r:.3f}>{max_cutout_visible_ratio:.2f})"
    elif mean_l < eff_min_mean:
        passed, reason = False, f"solid_black(mean={mean_l:.1f}<{eff_min_mean:.1f})"
    elif mean_l > max_mean:
        passed, reason = False, f"blank_white(mean={mean_l:.1f}>{max_mean:.1f})"
    elif cg > max_chroma_ratio or cb > max_chroma_ratio:
        passed, reason = False, f"chroma_key_screen(g={cg:.3f},b={cb:.3f})"
    elif std_d < eff_min_std:
        passed, reason = False, f"low_contrast_blank(std={std_d:.1f}<{eff_min_std:.1f})"

    return AssetCheckResult(
        scene_id=scene_id,
        field=field,
        ref_path=ref_str,
        resolved_path=str(fpath),
        is_remote=False,
        exists=True,
        size_bytes=size_bytes,
        mean_luminance=mean_l,
        std_dev=std_d,
        visible_ratio=vis_r,
        chroma_green_ratio=cg,
        chroma_blue_ratio=cb,
        passed=passed,
        reason=reason,
    )


def _scene_expects_visual(sc: Dict[str, Any]) -> bool:
    arch = str(sc.get("archetype") or sc.get("type") or "").strip().lower()
    if arch in ("signature-outro", "signatureoutroscene"):
        return False
    # EVERY content scene in both Shorts and long-form MUST resolve to a real verified visual file on disk
    # (never fall back to a blank "أثر" text-only placeholder box!).
    return True


def verify_script_assets(
    script: Dict[str, Any],
    *,
    public_dir: Path = Path("public"),
    auto_repair: bool = False,
    allow_network_repair: bool = False,
    strict: bool = True,
) -> Tuple[bool, List[AssetCheckResult], List[str]]:
    """Verify (and optionally auto-repair) every visual asset referenced by `script['scenes']`."""
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug = str(script.get("slug") or "episode").strip()
    results: List[AssetCheckResult] = []
    fatal_errors: List[str] = []
    modified = False

    def _clear_scene_field(sc: Dict[str, Any], field_name: str) -> None:
        aliases = {
            "cutout_url": ("cutout_url",),
            "bg_blur_url": ("bg_blur_url",),
            "video_url": ("video_url", "videoUrl", "brollUrl", "backgroundVideo"),
            "media_url": ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage"),
        }
        for key in aliases.get(field_name, (field_name,)):
            if key in sc:
                sc[key] = ""
        for beat in sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("visual_payload"), dict):
                pl = beat["visual_payload"]
                for key in aliases.get(field_name, (field_name,)):
                    if key in pl:
                        pl[key] = ""

    def _build_used_registry(exclude_scene: Optional[Dict[str, Any]] = None) -> Any:
        import re as _re
        from engine.media.asset_guard import EpisodeAssetRegistry
        reg = EpisodeAssetRegistry()
        for other_sc in scenes:
            if not isinstance(other_sc, dict) or other_sc is exclude_scene:
                continue
            has_ref = False
            for rk in ("asset_id",):
                if other_sc.get(rk):
                    reg.register(str(other_sc[rk]))
                    has_ref = True
            for uk in ("video_url", "videoUrl", "brollUrl", "cutout_url", "media_url", "mediaPath", "imageUrl", "mediaUrl"):
                u_val = str(other_sc.get(uk) or "").strip()
                if u_val:
                    reg.register("", url=u_val)
                    has_ref = True
            if has_ref:
                dh_hex = str(other_sc.get("dhash_hex") or "").strip().lower().replace("0x", "")
                if _re.fullmatch(r"[0-9a-f]{16}", dh_hex):
                    reg.register_dhash(int(dh_hex, 16))
        return reg

    def _network_repair_scene(sc: Dict[str, Any], sid: str, sc_results: Dict[str, AssetCheckResult]) -> None:
        nonlocal modified
        try:
            from engine.media.asset_guard import (
                STEP2_COLLAGE_MODES,
                ensure_non_empty_scene_flux_prompt,
                source_episode_visual_assets,
            )
            eff_bible = (
                script.get("visual_bible")
                if isinstance(script.get("visual_bible"), dict)
                else (
                    script.get("episode_visual_world")
                    if isinstance(script.get("episode_visual_world"), dict)
                    else None
                )
            )
            eff_gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
            topic_ctx = str(script.get("topic") or script.get("title") or slug)
            repaired_prompt, was_synth = ensure_non_empty_scene_flux_prompt(
                sc,
                visual_bible=eff_bible,
                topic_context=topic_ctx,
                gemini_api_key=eff_gemini_key,
            )
            cur_mode = str(sc.get("visual_mode") or "").strip().lower()
            if cur_mode not in STEP2_COLLAGE_MODES or was_synth or (
                not repaired_prompt and cur_mode in ("cutout_prop", "integrated_cutout")
            ):
                # Default repaired legacy/empty/synthesized beats to editorial_scene_full so
                # Flux produces a full-bleed harmonized image matching _scene_expects_visual cleanly.
                sc["visual_mode"] = "editorial_scene_full"
                sc["collage_visual_mode"] = "editorial_scene_full"
            single_script: Dict[str, Any] = {
                "slug": slug,
                "title": script.get("title") or slug,
                "topic": topic_ctx,
                "platform": script.get("platform") or "tiktok",
                "pillar_tag": script.get("pillar_tag") or "",
                "scenes": [sc],
            }
            if isinstance(script.get("visual_bible"), dict):
                single_script["visual_bible"] = script["visual_bible"]
            if isinstance(script.get("episode_visual_world"), dict):
                single_script["episode_visual_world"] = script["episode_visual_world"]
            source_episode_visual_assets(
                single_script,
                output_dir=public_dir / "assets" / slug,
                gemini_api_key=eff_gemini_key,
                registry=_build_used_registry(exclude_scene=sc),
            )
            modified = True
            for k in ("cutout_url", "media_url", "video_url", "bg_blur_url"):
                new_v = str(sc.get(k) or "").strip()
                if new_v:
                    re_res = inspect_asset_file(new_v, scene_id=sid, field=k, public_dir=public_dir)
                    results.append(re_res)
                    sc_results[k] = re_res
        except Exception as exc:
            print(f"[verify-assets] Network auto-repair failed for {sid}: {exc}", flush=True)

    def _find_unused_local_editorial_photo(exclude_scene: Dict[str, Any], sid: str) -> Optional[str]:
        slug_dir = public_dir / "assets" / slug
        if not slug_dir.is_dir():
            return None
        used_rels: set[str] = set()
        for other in scenes:
            if not isinstance(other, dict) or other is exclude_scene:
                continue
            for uk in ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "cutout_url"):
                u_val = str(other.get(uk) or "").strip()
                if u_val:
                    used_rels.add(normalize_public_rel(u_val).lower())
        skip_tokens = ("_cutout", "_bg_blur", "_fg.", "_bg_inpaint", "cover", "scrim", "vignette", "qa-", "qa_", "thumb")
        for fp in sorted(slug_dir.iterdir()):
            if not fp.is_file() or fp.suffix.lower() not in IMAGE_EXTS:
                continue
            low_name = fp.name.lower()
            if any(tok in low_name for tok in skip_tokens):
                continue
            rel = normalize_public_rel(f"assets/{slug}/{fp.name}")
            if rel.lower() in used_rels:
                continue
            chk = inspect_asset_file(
                rel,
                scene_id=sid,
                field="media_url",
                public_dir=public_dir,
                min_mean=MIN_VIDEO_MEAN_LUMINANCE,
                min_std=MIN_VIDEO_STD_DEV,
            )
            if chk.passed:
                return rel
        return None

    def _check_and_repair_scene(sc: Dict[str, Any], sc_idx: int) -> None:
        nonlocal modified
        sid = str(sc.get("id") or f"Scene{sc_idx + 1:02d}")
        fields_to_check: List[Tuple[str, str]] = []
        for canonical, keys in (
            ("cutout_url", ("cutout_url",)),
            ("media_url", ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl")),
            ("bg_blur_url", ("bg_blur_url",)),
            ("video_url", ("video_url", "videoUrl", "brollUrl")),
        ):
            val = ""
            for k in keys:
                cand = str(sc.get(k) or "").strip()
                if cand:
                    val = cand
                    break
            if val:
                fields_to_check.append((canonical, val))

        sc_results: Dict[str, AssetCheckResult] = {}
        for field_name, ref_val in fields_to_check:
            res = inspect_asset_file(
                ref_val,
                scene_id=sid,
                field=field_name,
                public_dir=public_dir,
            )
            results.append(res)
            sc_results[field_name] = res

            # Auto-repair normalization: strip leading public/ prefix on disk-valid refs
            if res.passed and not res.is_remote and ref_val.replace("\\", "/").lstrip("/").startswith("public/"):
                norm_rel = normalize_public_rel(ref_val)
                sc[field_name] = norm_rel
                if field_name == "media_url":
                    sc["mediaPath"] = norm_rel
                    sc["imageUrl"] = norm_rel
                modified = True

        if auto_repair:
            # 1) Bad cutout_url -> drop cutout_url so CutoutPropStage falls back to valid media_url (or repairs)
            if "cutout_url" in sc_results and not sc_results["cutout_url"].passed:
                _clear_scene_field(sc, "cutout_url")
                sc_results["cutout_url"].repaired = True
                modified = True
            # 2) Bad video_url -> drop dark/black/green-screen video_url & replace cleanly with verified local editorial photo
            if "video_url" in sc_results and not sc_results["video_url"].passed:
                _clear_scene_field(sc, "video_url")
                sc_results["video_url"].repaired = True
                modified = True
                cur_media_ok = sc_results.get("media_url") is not None and sc_results["media_url"].passed and not sc_results["media_url"].is_remote
                if not cur_media_ok:
                    replacement_rel = _find_unused_local_editorial_photo(sc, sid)
                    if replacement_rel:
                        sc["media_url"] = replacement_rel
                        sc["mediaPath"] = replacement_rel
                        sc["imageUrl"] = replacement_rel
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                        rep_res = inspect_asset_file(replacement_rel, scene_id=sid, field="media_url", public_dir=public_dir)
                        rep_res.repaired = True
                        results.append(rep_res)
                        sc_results["media_url"] = rep_res
                    else:
                        sc["visual_mode"] = "editorial_scene_full"
                        sc["collage_visual_mode"] = "editorial_scene_full"
                else:
                    sc["visual_mode"] = "editorial_scene_full"
                    sc["collage_visual_mode"] = "editorial_scene_full"
            # 3) Bad media_url -> drop broken/blank media_url
            if "media_url" in sc_results and not sc_results["media_url"].passed:
                _clear_scene_field(sc, "media_url")
                sc_results["media_url"].repaired = True
                modified = True
            # 4) Bad/missing bg_blur_url -> regenerate locally from valid media_url when available
            valid_media_ref = str(sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or "").strip()
            if (
                "bg_blur_url" in sc_results
                and not sc_results["bg_blur_url"].passed
            ):
                rebuilt = False
                if valid_media_ref and not is_remote_url(valid_media_ref):
                    src_p = resolve_local_asset_path(valid_media_ref, public_dir)
                    if src_p.is_file():
                        blur_dst = public_dir / "assets" / slug / f"{sid}_repaired_bg_blur.jpg"
                        try:
                            create_25d_blurred_backdrop(src_p, blur_dst, blur_radius=14)
                            rel = normalize_public_rel(f"assets/{slug}/{blur_dst.name}")
                            sc["bg_blur_url"] = rel
                            sc_results["bg_blur_url"].repaired = True
                            modified = True
                            rebuilt = True
                        except Exception:
                            pass
                if not rebuilt:
                    _clear_scene_field(sc, "bg_blur_url")
                    sc_results["bg_blur_url"].repaired = True
                    modified = True

            # 5) Check if scene still lacks ANY valid hero visual
            has_any_valid_hero = any(
                sc_results.get(k) is not None and sc_results[k].passed
                for k in ("cutout_url", "media_url", "video_url")
            )
            if not has_any_valid_hero and _scene_expects_visual(sc) and allow_network_repair:
                _network_repair_scene(sc, sid, sc_results)

        # Phase 2 depth_3d verification: verify fg_url & bg_inpaint_url exist, are non-empty,
        # and bg_inpaint_url passes luminance guard (>= 18.0). Cleanly downgrade ONLY depth_3d on failure.
        d3 = sc.get("depth_3d") if isinstance(sc.get("depth_3d"), dict) else None
        if d3 and d3.get("ready") is True:
            fg_ref = str(d3.get("fg_url") or "").strip()
            bg_ref = str(d3.get("bg_inpaint_url") or "").strip()
            fg_res = (
                inspect_asset_file(
                    fg_ref,
                    scene_id=sid,
                    field="depth_3d.fg_url",
                    public_dir=public_dir,
                    min_mean=4.0,
                    min_std=2.0,
                    min_visible_ratio=0.02,
                    max_cutout_visible_ratio=0.98,
                )
                if fg_ref
                else None
            )
            bg_res = (
                inspect_asset_file(
                    bg_ref,
                    scene_id=sid,
                    field="depth_3d.bg_inpaint_url",
                    public_dir=public_dir,
                    min_mean=18.0,
                    min_std=4.0,
                    min_visible_ratio=0.95,
                )
                if bg_ref
                else None
            )
            if fg_res is not None:
                results.append(fg_res)
            if bg_res is not None:
                results.append(bg_res)
            bokeh_ref = str(d3.get("bg_inpaint_bokeh_url") or "").strip()
            if bokeh_ref:
                bokeh_res = inspect_asset_file(
                    bokeh_ref,
                    scene_id=sid,
                    field="depth_3d.bg_inpaint_bokeh_url",
                    public_dir=public_dir,
                    min_mean=18.0,
                    min_std=4.0,
                    min_visible_ratio=0.95,
                )
                results.append(bokeh_res)
                if not bokeh_res.passed:
                    d3["bg_inpaint_bokeh_url"] = None
                    bokeh_res.repaired = True
                    modified = True
                    print(
                        f"[verify-assets] Cleared bad {sid}.depth_3d.bg_inpaint_bokeh_url ({bokeh_res.reason}); falling back to CSS blur.",
                        flush=True,
                    )
            fg_ok = fg_res is not None and fg_res.passed
            bg_ok = bg_res is not None and bg_res.passed
            if not (fg_ok and bg_ok):
                bad_reason = (
                    f"fg={fg_res.reason if fg_res else 'missing'},"
                    f"bg={bg_res.reason if bg_res else 'missing'}"
                )
                d3["ready"] = False
                d3["mode"] = "depth_zoom_only"
                d3["downgrade_reason"] = bad_reason
                if fg_res is not None and not fg_res.passed:
                    fg_res.repaired = True
                if bg_res is not None and not bg_res.passed:
                    bg_res.repaired = True
                modified = True
                print(
                    f"[verify-assets] Downgraded {sid}.depth_3d -> depth_zoom_only ({bad_reason}); keeping media_url full-bleed.",
                    flush=True,
                )

        # Phase 3 blender_3d verification: verify hero MP4 exists, is non-empty, and passes 25/50/75%
        # dark-luxury luminance/contrast checks (18.0 <= mean <= 145.0, std >= 12.0). Cleanly downgrade ONLY
        # blender_3d.ready on failure so Phase 2 DepthParallaxStage / Flux media_url takes over seamlessly.
        b3 = sc.get("blender_3d") if isinstance(sc.get("blender_3d"), dict) else None
        if b3 and b3.get("ready") is True:
            b3_ref = str(b3.get("video_url") or "").strip()
            b3_res = (
                inspect_asset_file(
                    b3_ref,
                    scene_id=sid,
                    field="blender_3d.video_url",
                    public_dir=public_dir,
                    min_video_mean=18.0,
                    min_video_std=12.0,
                )
                if b3_ref
                else None
            )
            if b3_res is not None:
                results.append(b3_res)
            overexposed = b3_res is not None and b3_res.passed and float(b3_res.mean_luminance) > 145.0
            if b3_res is None or not b3_res.passed or overexposed:
                bad_b3 = (
                    f"overexposed(mean={b3_res.mean_luminance:.1f}>145.0)"
                    if overexposed and b3_res is not None
                    else (b3_res.reason if b3_res is not None else "missing_video_url")
                )
                b3["ready"] = False
                b3["downgrade_reason"] = bad_b3
                if b3_res is not None:
                    b3_res.passed = False
                    b3_res.reason = bad_b3
                    b3_res.repaired = True
                modified = True
                print(
                    f"[verify-assets] Downgraded {sid}.blender_3d -> ready=False ({bad_b3}); falling back to Phase 2 3D/Flux.",
                    flush=True,
                )

        # Evaluate failures
        for field_name, res in sc_results.items():
            if not res.passed and not (auto_repair and res.repaired):
                fatal_errors.append(f"{sid}.{field_name}: {res.reason} ({res.ref_path})")
        if strict and _scene_expects_visual(sc):
            has_valid_hero_now = any(
                k in sc_results and sc_results[k].passed
                for k in ("cutout_url", "media_url", "video_url")
            )
            if not has_valid_hero_now:
                # Avoid duplicate message if already recorded above
                msg = f"{sid}: no valid visible hero asset (cutout/media/video)"
                if not any(e.startswith(f"{sid}:") for e in fatal_errors):
                    fatal_errors.append(msg)

    for idx, sc in enumerate(scenes):
        if isinstance(sc, dict):
            _check_and_repair_scene(sc, idx)

    # Asset reuse guard:
    # - Shorts / vertical (platform != "youtube"): episode-wide zero duplication across ALL scenes
    # - Long-form YouTube: no consecutive asset reuse
    def _stem(u: str) -> str:
        s = str(u or "").strip().split("?", 1)[0].split("#", 1)[0].lower()
        for ext in (".mp4", ".webm", ".mov", ".png", ".jpg", ".jpeg", ".webp"):
            if s.endswith(ext):
                return s[: -len(ext)]
        return s

    is_short_script = str(script.get("platform") or "tiktok").strip().lower() != "youtube"
    if is_short_script:
        seen_stems: set[str] = set()
        for idx, cur_sc in enumerate(scenes):
            if not isinstance(cur_sc, dict):
                continue
            sc_stems: set[str] = set()
            for fk in ("video_url", "cutout_url", "media_url"):
                val = str(cur_sc.get(fk) or "").strip()
                st_key = _stem(val)
                if not st_key:
                    continue
                if st_key in seen_stems:
                    if auto_repair:
                        _clear_scene_field(cur_sc, fk)
                        modified = True
                    else:
                        fatal_errors.append(
                            f"{cur_sc.get('id') or f'Scene{idx+1:02d}'}.{fk}: episode_wide_asset_reuse ({val})"
                        )
                else:
                    sc_stems.add(st_key)
            if auto_repair and allow_network_repair and _scene_expects_visual(cur_sc):
                if not any(str(cur_sc.get(k) or "").strip() for k in ("cutout_url", "media_url", "video_url")):
                    _sid = str(cur_sc.get("id") or f"Scene{idx+1:02d}")
                    _rep_results: Dict[str, AssetCheckResult] = {}
                    _network_repair_scene(cur_sc, _sid, _rep_results)
                    for k in ("video_url", "cutout_url", "media_url"):
                        nst = _stem(str(cur_sc.get(k) or ""))
                        if nst:
                            sc_stems.add(nst)
            seen_stems.update(sc_stems)
    else:
        for idx in range(1, len(scenes)):
            prev_sc, cur_sc = scenes[idx - 1], scenes[idx]
            if not isinstance(prev_sc, dict) or not isinstance(cur_sc, dict):
                continue
            prev_stems = {
                _stem(str(prev_sc.get(k) or ""))
                for k in ("video_url", "videoUrl", "brollUrl", "media_url", "mediaPath", "imageUrl", "cutout_url")
                if _stem(str(prev_sc.get(k) or ""))
            }
            for fk in ("video_url", "cutout_url", "media_url"):
                val = str(cur_sc.get(fk) or "").strip()
                if val and _stem(val) in prev_stems:
                    if auto_repair:
                        _clear_scene_field(cur_sc, fk)
                        modified = True
                    else:
                        fatal_errors.append(
                            f"{cur_sc.get('id') or f'Scene{idx+1:02d}'}.{fk}: consecutive_asset_reuse ({val})"
                        )

    if modified:
        script["_assets_verified_repaired"] = True

    return (len(fatal_errors) == 0), results, fatal_errors


def print_verification_table(results: List[AssetCheckResult]) -> None:
    print("\n[verify-assets] Pre-Render Asset Verification Table", flush=True)
    header = (
        f"{'Scene':<9} | {'Field':<12} | {'Size':>8} | {'Mean':>5} | {'Std':>5} | "
        f"{'Vis%':>5} | {'ChromaG':>7} | {'Status':<10} | Path"
    )
    sep = "-" * len(header)
    print(header, flush=True)
    print(sep, flush=True)
    for r in results:
        status = "REPAIRED" if (not r.passed and r.repaired) else ("PASS" if r.passed else f"FAIL:{r.reason}")
        size_label = "remote" if r.is_remote else f"{r.size_bytes}B"
        print(
            f"{r.scene_id:<9} | {r.field:<12} | {size_label:>8} | "
            f"{r.mean_luminance:>5.1f} | {r.std_dev:>5.1f} | {r.visible_ratio * 100:>4.0f}% | "
            f"{r.chroma_green_ratio:>7.3f} | {status:<10} | {r.ref_path}",
            flush=True,
        )
    print(sep, flush=True)


def _sync_props_with_script(props_path: Path, script: Dict[str, Any]) -> None:
    if not props_path.is_file():
        return
    props = json.loads(props_path.read_text(encoding="utf-8"))
    props["script"] = script
    props_path.write_text(json.dumps(props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    p = argparse.ArgumentParser(description="Mandatory pre-render asset verification gate for Athar Studio")
    p.add_argument("--script", default="", help="Path to script.json")
    p.add_argument("--props", default="", help="Optional Remotion props JSON (synced when --auto-repair modifies script)")
    p.add_argument("--shorts-bundle", default="", help="Optional extracted shorts bundle JSON")
    p.add_argument("--public-dir", default="public", help="Remotion public/ directory root")
    p.add_argument("--auto-repair", action="store_true", help="Strip/rebuild broken asset references before render")
    p.add_argument("--allow-network-repair", action="store_true", help="Re-source empty scenes via Flux/Unsplash/Pixabay when keys exist")
    p.add_argument("--strict", action="store_true", help="Exit non-zero if any required scene lacks a valid visible asset")
    p.add_argument("--out-json", default="", help="Optional JSON report path")
    args = p.parse_args()

    public_dir = Path(args.public_dir)
    all_results: List[AssetCheckResult] = []
    all_errors: List[str] = []

    if args.shorts_bundle:
        sb_path = Path(args.shorts_bundle)
        bundle = json.loads(sb_path.read_text(encoding="utf-8"))
        shorts = bundle.get("shorts") if isinstance(bundle.get("shorts"), list) else []
        for idx, sh in enumerate(shorts):
            if not isinstance(sh, dict) or not isinstance(sh.get("script_json"), dict):
                continue
            ok, res, errs = verify_script_assets(
                sh["script_json"],
                public_dir=public_dir,
                auto_repair=args.auto_repair,
                allow_network_repair=args.allow_network_repair,
                strict=args.strict,
            )
            all_results.extend(res)
            all_errors.extend([f"short[{idx+1}].{e}" for e in errs])
        if args.auto_repair:
            sb_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    elif args.script:
        sc_path = Path(args.script)
        script = json.loads(sc_path.read_text(encoding="utf-8"))
        ok, res, errs = verify_script_assets(
            script,
            public_dir=public_dir,
            auto_repair=args.auto_repair,
            allow_network_repair=args.allow_network_repair,
            strict=args.strict,
        )
        all_results.extend(res)
        all_errors.extend(errs)
        if args.auto_repair and script.pop("_assets_verified_repaired", False):
            sc_path.write_text(json.dumps(script, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            if args.props:
                _sync_props_with_script(Path(args.props), script)
    elif args.props:
        pr_path = Path(args.props)
        props = json.loads(pr_path.read_text(encoding="utf-8"))
        script = props.get("script") if isinstance(props.get("script"), dict) else {}
        ok, res, errs = verify_script_assets(
            script,
            public_dir=public_dir,
            auto_repair=args.auto_repair,
            allow_network_repair=args.allow_network_repair,
            strict=args.strict,
        )
        all_results.extend(res)
        all_errors.extend(errs)
        if args.auto_repair and script.pop("_assets_verified_repaired", False):
            props["script"] = script
            pr_path.write_text(json.dumps(props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        p.error("Must specify one of --script, --props, or --shorts-bundle")

    print_verification_table(all_results)

    if args.out_json:
        out_p = Path(args.out_json)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(
            json.dumps(
                {
                    "passed": len(all_errors) == 0,
                    "checked_count": len(all_results),
                    "error_count": len(all_errors),
                    "errors": all_errors,
                    "results": [r.to_dict() for r in all_results],
                },
                ensure_ascii=False,
                indent=2,
            ) + "\n",
            encoding="utf-8",
        )

    if all_errors:
        print("\n[verify-assets] FAILED:", flush=True)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr, flush=True)
        sys.exit(1)

    print(f"[verify-assets] PASSED ({len(all_results)} asset check(s) verified clean).", flush=True)


if __name__ == "__main__":
    main()
