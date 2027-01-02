"""Fast deterministic unit tests for Phase 2 CPU-only Depth Parallax Engine
(`engine/visual/depth_parallax_engine.py`).

Zero model downloads, zero Chromium renders, zero GPU/PyTorch.
Mocks Depth-Anything-V2 and LaMa inference cleanly and verifies:
  - Foreground coverage calculation & Smart 3D Eligibility Gate
  - Guided-Filter anti-aliased feathered alpha (`0 < alpha < 255` transition pixels exist)
  - 16px circular mask dilation expands inpaint mask strictly beyond foreground mask
  - Deterministic OpenCV/NumPy fallback fills occluded background with `mean >= 18`
  - Lossless RGBA `*_fg.png` and RGB `*_bg_inpaint.jpg` output creation
  - Accurate `touches_bottom == True` border-strip detection in `depth_meta`
  - Flat-depth scene (`depth_std < 0.05`) cleanly rejected (`ready=False`, `mode=depth_zoom_only`)
  - Download integrity guard rejects `<html` 404 stub files and undersized files
  - Two-pass sequential RAM management + non-repeating camera choreography
  - Strict Short B-roll gating (max 1 beat, semantic >= 7, luma <= 125, cliche rejection)
  - Pre-render heal border-leak check (`border_letterbox_leak`)
"""

from __future__ import annotations

import io
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from engine.media.asset_guard import (  # noqa: E402
    BrollVideoCandidate,
    MAX_SHORT_BROLL_MEAN_LUMA,
    SHORT_BROLL_MIN_5D_SCORE,
    fetch_and_rerank_pixabay_broll,
)
from engine.media.scene_vision_critic import parse_vision_critic_payload  # noqa: E402
from engine.visual.depth_parallax_engine import (  # noqa: E402
    INPAINT_DILATE_RADIUS_PX,
    apply_guided_filter,
    build_depth_foreground_mask,
    compute_edge_contact_anchors,
    create_foreground_cutout_rgba,
    dilate_mask_circular,
    download_model_with_integrity_guard,
    inpaint_background_opencv_fallback,
    normalize_depth_map,
    normalize_lama_output,
    process_episode_depth_parallax,
    select_camera_move,
)
from scripts.prerender_visual_heal import (  # noqa: E402
    compute_still_metrics,
    evaluate_beat_health,
    find_programmatic_beats,
)
from scripts.verify_render_assets import verify_script_assets  # noqa: E402


def _make_synthetic_portrait_and_depth(w: int = 1080, h: int = 1920) -> tuple[np.ndarray, np.ndarray]:
    """Synthetic 1080x1920 dark-luxury editorial scene with a hero torso touching bottom edge."""
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    # Textured moody dark-gold background (luminance ~38..75)
    yy, xx = np.mgrid[0:h, 0:w]
    rgb[..., 0] = np.clip(38 + (yy * 28) // h + ((xx * 18) // w), 0, 255).astype(np.uint8)
    rgb[..., 1] = np.clip(34 + (yy * 22) // h, 0, 255).astype(np.uint8)
    rgb[..., 2] = np.clip(40 + ((w - xx) * 20) // w, 0, 255).astype(np.uint8)

    depth = np.full((h, w), 0.12, dtype=np.float32)
    # Subtle depth gradient across background
    depth += (yy.astype(np.float32) / float(h)) * 0.08

    # Hero head (circle) + torso (trapezoid touching bottom border y=h-1)
    head_mask = ((xx - w // 2) ** 2 + (yy - int(h * 0.40)) ** 2) <= int(w * 0.16) ** 2
    torso_mask = (yy >= int(h * 0.48)) & (np.abs(xx - w // 2) <= int(w * 0.27))
    hero_mask = head_mask | torso_mask

    # Distinct warm tungsten-lit foreground colors for edge-aware Guided Filter
    rgb[hero_mask, 0] = 205
    rgb[hero_mask, 1] = 168
    rgb[hero_mask, 2] = 102
    depth[hero_mask] = 0.92
    return rgb, depth


class TestDepthParallaxEngine(unittest.TestCase):
    def test_synthetic_1080x1920_matting_dilation_fallback_and_anchors(self) -> None:
        rgb, mock_depth = _make_synthetic_portrait_and_depth(1080, 1920)
        norm_depth = normalize_depth_map(mock_depth, 1080, 1920)
        binary_fg, gate = build_depth_foreground_mask(norm_depth)
        self.assertTrue(gate["eligible"], f"Expected hero scene eligible, got {gate}")
        self.assertGreaterEqual(gate["fg_coverage"], 0.08)
        self.assertLessEqual(gate["fg_coverage"], 0.68)
        self.assertGreaterEqual(gate["depth_std"], 0.14)

        # Guided filter + anti-aliased feather must emit smooth semi-transparent transition pixels
        rgba_fg, alpha_fg = create_foreground_cutout_rgba(rgb, binary_fg)
        self.assertEqual(rgba_fg.shape, (1920, 1080, 4))
        alpha_u8 = rgba_fg[..., 3]
        transition_px = int(np.sum((alpha_u8 > 0) & (alpha_u8 < 255)))
        self.assertGreater(transition_px, 200, "Expected anti-aliased semi-transparent edge pixels")

        # 16px circular dilation must expand strictly beyond foreground mask
        dilated = dilate_mask_circular(binary_fg, radius_px=INPAINT_DILATE_RADIUS_PX)
        fg_sum = int(np.sum(binary_fg > 0))
        dilated_sum = int(np.sum(dilated > 0))
        self.assertGreater(dilated_sum, fg_sum, "Dilated inpaint mask must exceed foreground mask")
        self.assertGreaterEqual(dilated_sum - fg_sum, 30000)

        # Fallback inpainting fills occluded zone cleanly with mean >= 18
        inpainted, backend = inpaint_background_opencv_fallback(rgb, dilated)
        self.assertEqual(backend, "opencv_telea")
        self.assertEqual(inpainted.shape, rgb.shape)
        self.assertTrue(np.isfinite(inpainted).all())
        luma = 0.2126 * inpainted[..., 0] + 0.7152 * inpainted[..., 1] + 0.0722 * inpainted[..., 2]
        self.assertGreaterEqual(float(luma.mean()), 18.0)

        # Edge-contact anchoring accurately detects bottom border contact
        anchors = compute_edge_contact_anchors(binary_fg)
        self.assertTrue(anchors["touches_bottom"])
        self.assertFalse(anchors["touches_top"])
        self.assertFalse(anchors["touches_left"])
        self.assertFalse(anchors["touches_right"])

        # Camera choreography skips pedestal_rise when touches_bottom=True & never repeats consecutively
        moves = []
        prev = None
        for i in range(6):
            mv = select_camera_move(i, anchors, prev_move=prev)
            self.assertNotEqual(mv, "pedestal_rise")
            self.assertNotEqual(mv, prev)
            moves.append(mv)
            prev = mv

        # Direct Guided Filter sanity check
        gf = apply_guided_filter(rgb, binary_fg.astype(np.float32))
        self.assertEqual(gf.shape, (1920, 1080))
        self.assertGreaterEqual(float(gf.min()), 0.0)
        self.assertLessEqual(float(gf.max()), 1.0)

    def test_two_pass_process_saves_rgba_fg_and_rgb_bg_and_rejects_flat_scene(self) -> None:
        rgb_hero, depth_hero = _make_synthetic_portrait_and_depth(540, 960)
        rgb_flat = np.full((960, 540, 3), 64, dtype=np.uint8)
        depth_flat = np.full((960, 540), 0.50, dtype=np.float32)

        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            assets_dir = pub / "assets" / "demo-ep"
            assets_dir.mkdir(parents=True)
            Image.fromarray(rgb_hero, mode="RGB").save(assets_dir / "Scene01.png", format="PNG")
            Image.fromarray(rgb_flat, mode="RGB").save(assets_dir / "Scene02.png", format="PNG")

            scenes = [
                {
                    "id": "Scene01",
                    "visual_mode": "editorial_scene_full",
                    "media_url": "assets/demo-ep/Scene01.png",
                },
                {
                    "id": "Scene02",
                    "visual_mode": "editorial_scene_full",
                    "media_url": "assets/demo-ep/Scene02.png",
                },
            ]

            def fake_depth(img_arr: np.ndarray) -> np.ndarray:
                if float(np.std(img_arr)) < 1.0:
                    return depth_flat.copy()
                return depth_hero.copy()

            # Force LaMa failure -> verifies automatic fallback to opencv_telea!
            def failing_lama(_img: np.ndarray, _mask: np.ndarray) -> np.ndarray:
                raise RuntimeError("simulated transient lama error")

            report = process_episode_depth_parallax(
                scenes,
                assets_dir=assets_dir,
                slug="demo-ep",
                is_short=True,
                public_dir=pub,
                depth_runner=fake_depth,
                lama_runner=failing_lama,
            )
            self.assertEqual(report["ready_count"], 1)

            d1 = scenes[0]["depth_3d"]
            self.assertTrue(d1["ready"])
            self.assertEqual(d1["mode"], "multiplane_3d")
            self.assertTrue(d1["touches_bottom"])
            self.assertEqual(d1["inpaint_backend"], "opencv_telea")
            self.assertEqual(d1["fg_url"], "assets/demo-ep/Scene01_fg.png")
            self.assertEqual(d1["bg_inpaint_url"], "assets/demo-ep/Scene01_bg_inpaint.jpg")
            self.assertEqual(d1["bg_inpaint_bokeh_url"], "assets/demo-ep/Scene01_bg_inpaint_bokeh.jpg")

            fg_p = pub / d1["fg_url"]
            bg_p = pub / d1["bg_inpaint_url"]
            bokeh_p = pub / d1["bg_inpaint_bokeh_url"]
            self.assertTrue(fg_p.is_file())
            self.assertTrue(bg_p.is_file())
            self.assertTrue(bokeh_p.is_file())
            with Image.open(fg_p) as fg_im:
                self.assertEqual(fg_im.mode, "RGBA")
            with Image.open(bg_p) as bg_im:
                self.assertEqual(bg_im.mode, "RGB")
            with Image.open(bokeh_p) as bk_im:
                self.assertEqual(bk_im.mode, "RGB")

            d2 = scenes[1]["depth_3d"]
            self.assertFalse(d2["ready"])
            self.assertEqual(d2["mode"], "depth_zoom_only")

            # verify_render_assets must pass clean when both layers exist & bg >= 18 luminance
            ok, _res, errs = verify_script_assets(
                {"slug": "demo-ep", "platform": "tiktok", "scenes": [scenes[0]]},
                public_dir=pub,
                strict=True,
            )
            self.assertTrue(ok, f"Expected verify_script_assets clean, got {errs}")

            # Corrupt/delete bg_inpaint -> verify_render_assets gracefully downgrades depth_3d ONLY
            bg_p.unlink()
            sc_copy = dict(scenes[0])
            sc_copy["depth_3d"] = dict(d1)
            ok2, _res2, errs2 = verify_script_assets(
                {"slug": "demo-ep", "platform": "tiktok", "scenes": [sc_copy]},
                public_dir=pub,
                strict=True,
            )
            self.assertTrue(ok2, f"Expected graceful downgrade keeping media_url, got {errs2}")
            self.assertFalse(sc_copy["depth_3d"]["ready"])
            self.assertEqual(sc_copy["depth_3d"]["mode"], "depth_zoom_only")

    def test_download_integrity_guard_rejects_html_stub_and_tiny_file(self) -> None:
        class _FakeStream:
            def __init__(self, payload: bytes) -> None:
                self._buf = io.BytesIO(payload)

            def read(self, n: int = -1) -> bytes:
                return self._buf.read(n)

            def __enter__(self) -> "_FakeStream":
                return self

            def __exit__(self, *_args: object) -> None:
                pass

        with tempfile.TemporaryDirectory() as td:
            dest = Path(td) / "model.onnx"
            # 1) HTML 404 page stub rejected
            got, reason = download_model_with_integrity_guard(
                "https://example.invalid/model.onnx",
                dest,
                min_bytes=1024,
                stream_opener=lambda _u, _t: _FakeStream(b"<!DOCTYPE html><html><body>404</body></html>" + b"x" * 2048),
            )
            self.assertIsNone(got)
            self.assertIn("html_error_response", reason)
            self.assertFalse(dest.exists())

            # 2) Tiny non-HTML file rejected (< min_bytes)
            got2, reason2 = download_model_with_integrity_guard(
                "https://example.invalid/model.onnx",
                dest,
                min_bytes=5 * 1024 * 1024,
                stream_opener=lambda _u, _t: _FakeStream(b"ONNX" * 256),
            )
            self.assertIsNone(got2)
            self.assertIn("download_too_small", reason2)
            self.assertFalse(dest.exists())

    def test_strict_short_broll_gates_and_prerender_border_leak(self) -> None:
        # 1) Pixabay Short B-roll rejects bright daylight (luma>125) and statue/mixer/gavel clichés
        bright_png = io.BytesIO()
        Image.fromarray(np.full((120, 200, 3), 210, dtype=np.uint8), mode="RGB").save(bright_png, format="PNG")
        bright_bytes = bright_png.getvalue()

        def fake_json(_url: str, _headers: dict[str, str], _timeout: float) -> dict[str, object]:
            return {
                "hits": [
                    {
                        "id": 101,
                        "tags": "audio mixer sound board dark studio desk",
                        "duration": 10,
                        "videos": {"large": {"url": "https://cdn.example/mixer.mp4", "thumbnail": "https://cdn.example/mixer.jpg", "width": 1920, "height": 1080, "size": 2_000_000}},
                    },
                    {
                        "id": 102,
                        "tags": "dark night office desk typing focus shadow",
                        "duration": 10,
                        "videos": {"large": {"url": "https://cdn.example/bright.mp4", "thumbnail": "https://cdn.example/bright.jpg", "width": 1920, "height": 1080, "size": 2_000_000}},
                    },
                ]
            }

        winner, diag = fetch_and_rerank_pixabay_broll(
            "dark night office desk typing",
            tags_5d={"scene_setting": "dark night office", "core_action": "typing desk", "shot_evidence": "focus shadow"},
            api_key="test-key",
            min_relevance_score=SHORT_BROLL_MIN_5D_SCORE,
            max_mean_luma=MAX_SHORT_BROLL_MEAN_LUMA,
            reject_short_cliches=True,
            reject_extreme_landscape_crop=True,
            http_get_json=fake_json,
            http_get_bytes=lambda _u, _t: bright_bytes,
        )
        self.assertIsNone(winner)
        self.assertTrue(any("short_cliche_statue_mixer_gavel" in r for r in diag["rejected"]))
        self.assertTrue(any("bright_daylight_luma" in r for r in diag["rejected"]))

        # 2) Vision Critic strict_short_broll=True rejects semantic=6 stock B-roll (< 7)
        _, verdicts = parse_vision_critic_payload(
            {
                "global_audit": {"global_cohesion_score": 7.0, "hook_impact_score": 7.0},
                "beats": [
                    {
                        "beat_index": 1,
                        "beat_id": "Scene01",
                        "semantic_alignment": 6,
                        "aesthetic_integration": 6,
                        "artifact_free": 9,
                        "is_duplicate": False,
                        "repair_action": "replace_broll_with_editorial_scene",
                    }
                ],
            },
            [{"id": "Scene01", "visual_mode": "broll_video"}],
            strict_short_broll=True,
        )
        self.assertEqual(verdicts[0].repair_action, "replace_broll_with_editorial_scene")

        # 3) Pre-render heal detects pitch-black letterbox border leak when center > 20
        arr = np.full((320, 180, 3), 90, dtype=np.uint8)
        arr[:16, :, :] = 0
        arr[-16:, :, :] = 0
        metrics = compute_still_metrics(Image.fromarray(arr, mode="RGB"))
        health = evaluate_beat_health(
            [({"scene_index": 0, "scene_id": "Scene01", "stage_type": "depth_3d", "mid_frame": 45}, metrics)]
        )
        self.assertFalse(health[0]["healthy"])
        self.assertIn("border_letterbox_leak", health[0]["reasons"])

        # find_programmatic_beats picks up ready depth_3d scenes (capped at 4)
        props = {
            "platform": "tiktok",
            "fps": 30,
            "script": {
                "scenes": [
                    {
                        "id": f"Scene0{i + 1}",
                        "visual_mode": "editorial_scene_full",
                        "estimatedDurationSec": 3.0,
                        "depth_3d": {
                            "ready": True,
                            "fg_url": f"assets/ep/Scene0{i + 1}_fg.png",
                            "bg_inpaint_url": f"assets/ep/Scene0{i + 1}_bg_inpaint.jpg",
                        },
                    }
                    for i in range(6)
                ]
            },
            "timings": {"fps": 30, "totalFrames": 540, "scenes": []},
        }
        found = find_programmatic_beats(props, max_stills=8)
        self.assertEqual(len([t for t in found if t["stage_type"] == "depth_3d"]), 4)

    def test_lama_output_scale_guard_and_reused_summary_log(self) -> None:
        # 1) [0..1] float NCHW output scales cleanly to [0..255] uint8
        out_01 = np.full((1, 3, 64, 64), 0.5, dtype=np.float32)
        norm_01 = normalize_lama_output(out_01, target_w=64, target_h=64)
        self.assertEqual(norm_01.dtype, np.uint8)
        self.assertEqual(norm_01.shape, (64, 64, 3))
        self.assertAlmostEqual(float(norm_01.mean()), 127.5, delta=1.5)

        # 2) [0..255] float NHWC output is NOT multiplied by 255 (ZERO white-wash overflow!)
        out_255 = np.full((1, 64, 64, 3), 120.0, dtype=np.float32)
        norm_255 = normalize_lama_output(out_255, target_w=64, target_h=64)
        self.assertEqual(norm_255.dtype, np.uint8)
        self.assertEqual(norm_255.shape, (64, 64, 3))
        self.assertAlmostEqual(float(norm_255.mean()), 120.0, delta=0.5)

        # 3) Already-computed/reused depth_3d scenes print accurate Summary counts (never misleading "No eligible...")
        import contextlib

        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            ep_dir = pub / "assets" / "reuse-ep"
            ep_dir.mkdir(parents=True)
            Image.fromarray(np.full((64, 64, 4), 180, dtype=np.uint8), mode="RGBA").save(ep_dir / "Scene01_fg.png")
            Image.fromarray(np.full((64, 64, 3), 60, dtype=np.uint8), mode="RGB").save(ep_dir / "Scene01_bg_inpaint.jpg")
            scenes = [
                {
                    "id": "Scene01",
                    "visual_mode": "editorial_scene_full",
                    "depth_3d": {
                        "ready": True,
                        "mode": "multiplane_3d",
                        "fg_url": "assets/reuse-ep/Scene01_fg.png",
                        "bg_inpaint_url": "assets/reuse-ep/Scene01_bg_inpaint.jpg",
                        "fg_coverage": 0.32,
                        "depth_std": 0.28,
                        "inpaint_backend": "lama_onnx",
                        "camera_move": "dolly_in_orbit",
                    },
                }
            ]
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                rep = process_episode_depth_parallax(
                    scenes,
                    assets_dir=ep_dir,
                    slug="reuse-ep",
                    is_short=True,
                    public_dir=pub,
                )
            stdout_txt = buf.getvalue()
            self.assertEqual(rep["reused_count"], 1)
            self.assertEqual(rep["newly_decomposed"], 0)
            self.assertEqual(rep["lama_onnx"], 1)
            self.assertIn("[depth-3d] Summary: reused=1 newly_decomposed=0 lama_onnx=1 opencv_telea=0 depth_zoom_only=0", stdout_txt)
            self.assertNotIn("No eligible local editorial images", stdout_txt)

    def test_text_behind_subject_geometry_gates_reject_high_head_pass_lower_subject(self) -> None:
        from engine.visual.depth_parallax_engine import is_text_behind_subject_eligible

        # High-head subject entering upper display band (y=0.08..0.95, upper_band_cov > 0.45) -> REJECT!
        high_mask = np.zeros((1000, 600), dtype=np.uint8)
        high_mask[80:950, 140:460] = 1
        anchors_high = compute_edge_contact_anchors(high_mask)
        self.assertLess(anchors_high["fg_top_y"], 0.20)
        self.assertGreater(anchors_high["fg_upper_band_coverage"], 0.45)
        self.assertFalse(
            is_text_behind_subject_eligible(
                {"ready": True, "fg_coverage": 0.36, **anchors_high}
            )
        )

        # Clean mid/lower hero subject starting at y=0.38..0.98 -> PASS!
        low_mask = np.zeros((1000, 600), dtype=np.uint8)
        low_mask[380:980, 140:460] = 1
        anchors_low = compute_edge_contact_anchors(low_mask)
        self.assertGreaterEqual(anchors_low["fg_top_y"], 0.20)
        self.assertLessEqual(anchors_low["fg_upper_band_coverage"], 0.35)
        self.assertTrue(
            is_text_behind_subject_eligible(
                {"ready": True, "fg_coverage": 0.32, **anchors_low}
            )
        )


if __name__ == "__main__":
    unittest.main()
