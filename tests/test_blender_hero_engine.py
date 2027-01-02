"""Fast deterministic unit tests for Phase 3 Blender 4.2 LTS Cycles CPU hero engine.

Strictly local/mocked — ZERO 330MB Blender download and ZERO local Blender/Chromium renders.
"""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
import py_compile
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.visual import blender_hero_engine as bhe
from engine.visual.blender_scenes import studio_core as sc
import cloud_director as cd
from scripts import prerender_visual_heal as pvh
from scripts import verify_render_assets as vra


class _FakeStreamResponse(io.BytesIO):
    def __enter__(self) -> "_FakeStreamResponse":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        self.close()
        return False


class _FakeSocket:
    def __init__(self, default_value):
        self.default_value = default_value


class _FakeBsdf:
    def __init__(self, sockets):
        self.inputs = {k: _FakeSocket(v) for k, v in sockets.items()}


class TestBlenderHeroEngine(unittest.TestCase):
    def test_bpy_scripts_compile_and_zero_eevee_or_legacy_sockets(self) -> None:
        files = [
            REPO_ROOT / "engine" / "visual" / "blender_hero_engine.py",
            REPO_ROOT / "engine" / "visual" / "blender_scenes" / "__init__.py",
            REPO_ROOT / "engine" / "visual" / "blender_scenes" / "studio_core.py",
            REPO_ROOT / "engine" / "visual" / "blender_scenes" / "archetypes.py",
            REPO_ROOT / "engine" / "visual" / "blender_scenes" / "render_hero.py",
        ]
        for fp in files:
            self.assertTrue(fp.is_file(), f"Missing {fp}")
            py_compile.compile(str(fp), doraise=True)
            txt = fp.read_text(encoding="utf-8")
            self.assertNotIn("BLENDER_EEVEE", txt.upper(), f"Forbidden EEVEE reference in {fp}")
            self.assertNotIn("use_auto_smooth", txt, f"Removed Blender 3.x API in {fp}")

        studio_txt = (REPO_ROOT / "engine" / "visual" / "blender_scenes" / "studio_core.py").read_text(encoding="utf-8")
        for req_tok in (
            "CYCLES",
            "OPENIMAGEDENOISE",
            "RGB_ALBEDO_NORMAL",
            "AgX",
            "Specular IOR Level",
            "Transmission Weight",
            "Coat Weight",
            "Emission Color",
            "Emission Strength",
        ):
            self.assertIn(req_tok, studio_txt, f"Missing required Blender 4.2 setting {req_tok}")

    def test_ascii_only_3d_stat_guard_and_bsdf_v2_helper(self) -> None:
        for ok_val in ("40%", "5", "3X", "1%", "+12.5", "-3", "10x"):
            self.assertEqual(sc.validate_ascii_stat_text(ok_val), ok_val)
        for bad_val in ("التسويف", "٤٠٪", "أربعين", "40% هنا", "1234567", "abc", "", None):
            self.assertIsNone(sc.validate_ascii_stat_text(bad_val), f"Should reject {bad_val!r}")

        fake = _FakeBsdf(
            {
                "Specular IOR Level": 0.5,
                "Transmission Weight": 0.0,
                "Coat Weight": 0.0,
                "Emission Color": (0.0, 0.0, 0.0, 1.0),
            }
        )
        self.assertEqual(sc.set_bsdf_input(fake, "Specular", 0.72), "Specular IOR Level")
        self.assertAlmostEqual(fake.inputs["Specular IOR Level"].default_value, 0.72)
        self.assertEqual(sc.set_bsdf_input(fake, "Transmission", 0.92), "Transmission Weight")
        self.assertEqual(sc.set_bsdf_input(fake, "Coat", 0.25), "Coat Weight")
        self.assertEqual(sc.set_bsdf_input(fake, "Emission", (1.0, 0.8, 0.3)), "Emission Color")
        self.assertEqual(fake.inputs["Emission Color"].default_value, (1.0, 0.8, 0.3, 1.0))
        self.assertIsNone(sc.set_bsdf_input(fake, "NonExistentSocket", 1.0))

    def test_semantic_archetype_routing_and_card_budget(self) -> None:
        def _mk(idx: int, text: str, stage: str = "editorial_scene_full", vm: str = "editorial_scene_full"):
            return {
                "id": f"Scene{idx + 1:02d}",
                "display_text": text,
                "narration": text,
                "visual_mode": vm,
                "collage_visual_mode": vm,
                "estimatedDurationSec": 2.8,
                "media_url": f"assets/test/s{idx + 1}.png",
                "depth_3d": {"ready": True, "fg_url": f"assets/test/s{idx + 1}_fg.png", "bg_inpaint_url": f"assets/test/s{idx + 1}_bg.jpg"},
                "motion_spec": {"stage_type": stage},
            }

        scenes = [
            _mk(0, "قاعدة الخمس ثوان", stage="hero_kinetic"),
            _mk(1, "تبدأ المشكلة هنا", stage="editorial_scene_full"),
            _mk(2, "التسويف يسرق عمرك والوقت ينفد كل دقيقة", stage="editorial_scene_full"),
            _mk(3, "مقارنة واضحة", stage="split_wipe"),
            _mk(4, "إحصائية صادمة 40%", stage="gauge_barrier"),
            _mk(5, "ثلاث خطوات متصلة", stage="vector_prism"),
            _mk(6, "دليل موثق", stage="evidence_highlighter"),
            _mk(7, "مشهد عادي للانتقال", stage="editorial_scene_full"),
            _mk(8, "افتح باب الخزنة واخرج من فخ منطقة الراحة", stage="editorial_scene_full"),
            _mk(9, "لقطة فيديو سريعة", stage="broll_video", vm="broll_video"),
            _mk(10, "تحليل هادئ للعقل", stage="editorial_scene_full"),
            _mk(11, "تفاصيل إضافية", stage="editorial_scene_full"),
            _mk(12, "ختام المشهد", stage="editorial_scene_full"),
            _mk(13, "فأين تقف اليوم؟", stage="hero_kinetic"),
        ]

        res = cd.assign_blender_hero_specs(scenes, {"slug": "unit-short"}, is_short=True)
        self.assertLessEqual(res["assigned"], 2)
        self.assertEqual(res["assigned"], 2)
        self.assertEqual(len(set(res["archetypes"])), 2, "2 Blender hero shots must have distinct archetypes")
        self.assertEqual(scenes[2]["blender_3d"]["archetype"], "obsidian_hourglass")
        self.assertEqual(scenes[8]["blender_3d"]["archetype"], "labyrinth_vault_door")
        # Beat 0 & programmatic stages untouched
        for protected_idx in (0, 3, 4, 5, 6, 9, 13):
            self.assertNotIn("blender_3d", scenes[protected_idx])
        # Flux media_url & Phase 2 depth_3d preserved for instant fallback
        self.assertTrue(scenes[2]["depth_3d"]["ready"])
        self.assertEqual(scenes[2]["media_url"], "assets/test/s3.png")
        self.assertFalse(scenes[2]["blender_3d"]["ready"])
        self.assertTrue(scenes[2]["blender_3d"]["enabled"])

        # Test topic matcher accuracy across all 6 archetypes
        topics = [
            ("التسويف يضيع الوقت والدقائق", "obsidian_hourglass"),
            ("الدماغ والدوبامين يبنيان العادة والتركيز", "neural_synapse_core"),
            ("تراكم الخطوات يصنع سلسلة دومينو وزخم", "domino_chain_reaction"),
            ("كل قرار ومخاطرة له ثمن في الميزان", "golden_scale_balance"),
            ("البيانات تكشف نمو بنسبة 40% هذا العام", "monolith_data_pillars"),
            ("اخرج من فخ منطقة الراحة وافتح الباب", "labyrinth_vault_door"),
        ]
        for text, expected in topics:
            ranked = cd._score_blender_archetypes(text, scene_idx=0)
            self.assertEqual(ranked[0][1], expected, f"Expected {expected} for {text!r}, got {ranked}")
        self.assertEqual(cd._extract_blender_ascii_hero_metric("نسبة 40% فقط"), "40%")
        self.assertEqual(cd._extract_blender_ascii_hero_metric("مضاعفة ٤٠٪"), "40%")
        self.assertEqual(cd._extract_blender_ascii_hero_metric("تأثير أربعين بالمئة"), "40%")

        # Verify card budget stays <= 40% on the 14-beat Short
        prog_set = {"hero_kinetic", "split_wipe", "gauge_barrier", "vector_prism", "evidence_highlighter"}
        prog_count = sum(1 for s in scenes if s["motion_spec"]["stage_type"] in prog_set)
        self.assertLessEqual(prog_count / len(scenes), 0.45)

    def test_orchestrator_pass_luminance_reject_and_timeout_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            props_path = root / "remotion-props.json"
            pub_dir = root / "public"
            (pub_dir / "assets" / "demo").mkdir(parents=True, exist_ok=True)
            props = {
                "slug": "demo",
                "platform": "tiktok",
                "script": {
                    "slug": "demo",
                    "platform": "tiktok",
                    "scenes": [
                        {
                            "id": "Scene03",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/demo/s3.png",
                            "depth_3d": {"ready": True, "fg_url": "assets/demo/s3_fg.png", "bg_inpaint_url": "assets/demo/s3_bg.jpg"},
                            "blender_3d": {
                                "enabled": True,
                                "ready": False,
                                "archetype": "obsidian_hourglass",
                                "seed": 7,
                                "accent_palette": "obsidian_gold",
                                "hero_metric": None,
                                "camera_style": "crane_orbit",
                                "duration_frames": 60,
                                "video_url": None,
                            },
                        },
                        {
                            "id": "Scene09",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/demo/s9.png",
                            "depth_3d": {"ready": True, "fg_url": "assets/demo/s9_fg.png", "bg_inpaint_url": "assets/demo/s9_bg.jpg"},
                            "blender_3d": {
                                "enabled": True,
                                "ready": False,
                                "archetype": "labyrinth_vault_door",
                                "seed": 13,
                                "accent_palette": "obsidian_amber",
                                "hero_metric": None,
                                "camera_style": "portal_advance",
                                "duration_frames": 60,
                                "video_url": None,
                            },
                        },
                    ],
                },
            }
            props_path.write_text(json.dumps(props), encoding="utf-8")

            def _make_fake_pngs(_bin, _spec, frames_dir: Path, _timeout):
                arr = np.full((64, 64, 3), 62, dtype=np.uint8)
                arr[:, :32, :] = 20
                for idx in (1, 2):
                    Image.fromarray(arr, mode="RGB").save(frames_dir / f"frame_{idx:04d}.png")
                return True, None

            def _fake_encode(_frames_dir: Path, out_mp4: Path, _ff: str, _t: float):
                out_mp4.parent.mkdir(parents=True, exist_ok=True)
                out_mp4.write_bytes(b"\x00" * 4096)
                return True, None

            # Case 1: Both pass quality gate -> ready=True & valid video_url
            summary_ok = bhe.process_episode_blender_heroes(
                props_path,
                pub_dir,
                "demo",
                blender_bin="/fake/blender",
                blender_runner=_make_fake_pngs,
                encoder_runner=_fake_encode,
                quality_checker=lambda _p: (True, {"mean_luminance": 44.0, "std_dev": 21.0}, None),
            )
            self.assertEqual(summary_ok["rendered"], 2)
            self.assertEqual(summary_ok["fallback"], 0)
            updated = json.loads(props_path.read_text(encoding="utf-8"))
            self.assertTrue(updated["script"]["scenes"][0]["blender_3d"]["ready"])
            self.assertEqual(updated["script"]["scenes"][0]["blender_3d"]["video_url"], "assets/demo/Scene03_blender3d.mp4")

            # Case 2: Pitch-black render rejected -> clean fallback ready=False (no exception!)
            (pub_dir / "assets" / "demo" / "Scene03_blender3d.mp4").unlink(missing_ok=True)
            (pub_dir / "assets" / "demo" / "Scene09_blender3d.mp4").unlink(missing_ok=True)
            summary_dark = bhe.process_episode_blender_heroes(
                props_path,
                pub_dir,
                "demo",
                blender_bin="/fake/blender",
                blender_runner=_make_fake_pngs,
                encoder_runner=_fake_encode,
                quality_checker=lambda _p: (False, {"mean_luminance": 6.2, "std_dev": 2.1}, "too_dark(mean=6.2<18.0)"),
            )
            self.assertEqual(summary_dark["rendered"], 0)
            self.assertEqual(summary_dark["fallback"], 2)
            updated_dark = json.loads(props_path.read_text(encoding="utf-8"))
            self.assertFalse(updated_dark["script"]["scenes"][0]["blender_3d"]["ready"])
            self.assertTrue(updated_dark["script"]["scenes"][0]["depth_3d"]["ready"])

            # Case 3: TimeoutExpired -> graceful fallback ready=False leaving depth_3d intact!
            def _timeout_runner(_bin, _spec, _frames_dir: Path, _timeout):
                raise subprocess.TimeoutExpired(cmd="blender", timeout=10)

            summary_to = bhe.process_episode_blender_heroes(
                props_path,
                pub_dir,
                "demo",
                blender_bin="/fake/blender",
                blender_runner=_timeout_runner,
                encoder_runner=_fake_encode,
                quality_checker=lambda _p: (True, {"mean_luminance": 44.0, "std_dev": 21.0}, None),
            )
            self.assertEqual(summary_to["rendered"], 0)
            self.assertEqual(summary_to["fallback"], 2)
            updated_to = json.loads(props_path.read_text(encoding="utf-8"))
            for sc_obj in updated_to["script"]["scenes"]:
                self.assertFalse(sc_obj["blender_3d"]["ready"])
                self.assertIn("timeout", sc_obj["blender_3d"]["fallback_reason"])
                self.assertTrue(sc_obj["depth_3d"]["ready"])

    def test_download_integrity_guard_rejects_html_and_small_stubs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cdir = Path(tmp)
            # HTML error page stub rejected immediately
            p_html, reason_html = bhe.download_and_extract_blender(
                "https://example.invalid/blender.tar.xz",
                cdir,
                stream_opener=lambda _u, _t: _FakeStreamResponse(b"<!DOCTYPE html><html>404</html>"),
            )
            self.assertIsNone(p_html)
            self.assertIn("html_error_response", reason_html)

            # Too-small binary (< 120 MB) rejected
            p_small, reason_small = bhe.download_and_extract_blender(
                "https://example.invalid/blender.tar.xz",
                cdir,
                stream_opener=lambda _u, _t: _FakeStreamResponse(b"\xfd7zXZ\x00" + b"\x01" * 4096),
            )
            self.assertIsNone(p_small)
            self.assertIn("download_too_small", reason_small)

    def test_workflow_caches_and_runs_blender_only_in_render_job(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        data = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
        draft_steps = json.dumps(data["jobs"]["draft"]["steps"])
        render_steps = json.dumps(data["jobs"]["render"]["steps"])

        # NEVER run or download Blender inside Stage Draft (<90s)!
        self.assertNotIn("blender_hero_engine.py", draft_steps)
        self.assertNotIn("athar-blender-4.2", draft_steps)

        # MUST cache & invoke ONLY inside Render job!
        self.assertIn("~/.cache/athar-blender-4.2", render_steps)
        self.assertIn("athar-blender-4.2-lts-v1", render_steps)
        self.assertIn("blender_hero_engine.py", render_steps)
        self.assertLess(
            render_steps.index("depth_parallax_engine.py"),
            render_steps.index("blender_hero_engine.py"),
            "Blender 3D must run right AFTER Phase 2 ONNX parallax",
        )
        self.assertLess(
            render_steps.index("blender_hero_engine.py"),
            render_steps.rindex("verify_render_assets.py"),
            "Blender 3D must run BEFORE post-3D verify_render_assets.py gate",
        )

    def test_verify_render_assets_and_prerender_heal_downgrade_bad_blender3d(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pub = Path(tmp) / "public"
            (pub / "assets" / "ep").mkdir(parents=True, exist_ok=True)
            rng = np.random.default_rng(7)
            img = rng.integers(50, 180, size=(256, 256, 3), dtype=np.uint8)
            Image.fromarray(img).save(pub / "assets" / "ep" / "s1.png")

            script = {
                "slug": "ep",
                "platform": "tiktok",
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "editorial_scene_full",
                        "media_url": "assets/ep/s1.png",
                        "blender_3d": {
                            "enabled": True,
                            "ready": True,
                            "video_url": "assets/ep/missing_blender3d.mp4",
                        },
                    }
                ],
            }
            ok, _results, errs = vra.verify_script_assets(script, public_dir=pub, strict=True)
            self.assertTrue(ok, f"Bad blender_3d should downgrade cleanly, got errors={errs}")
            self.assertFalse(script["scenes"][0]["blender_3d"]["ready"])

            # prerender_visual_heal discovers ready blender_hero beats
            props = {
                "slug": "ep",
                "platform": "tiktok",
                "fps": 30,
                "timings": {
                    "fps": 30,
                    "totalFrames": 90,
                    "scenes": [{"sceneId": "Scene01", "startFrame": 0, "endFrame": 90, "durationFrames": 90}],
                },
                "script": {
                    "slug": "ep",
                    "platform": "tiktok",
                    "scenes": [
                        {
                            "id": "Scene01",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/ep/s1.png",
                            "blender_3d": {"enabled": True, "ready": True, "video_url": "assets/ep/s1_b3.mp4"},
                        }
                    ],
                },
            }
            beats = pvh.find_programmatic_beats(props, max_stills=8)
            self.assertEqual(len(beats), 1)
            self.assertEqual(beats[0]["stage_type"], pvh.BLENDER_HERO_STAGE_LABEL)

    def test_cycles_5x_speed_profile_and_fast_obsidian_pillars(self) -> None:
        prof = sc.CYCLES_CPU_PROFILE
        self.assertEqual(prof["resolution_x"], 432)
        self.assertEqual(prof["resolution_y"], 768)
        self.assertEqual(prof["fps"], 24)
        self.assertLessEqual(prof["samples"], 14)
        self.assertTrue(prof["use_persistent_data"])
        self.assertFalse(prof["caustics_reflective"])
        self.assertFalse(prof["caustics_refractive"])
        self.assertEqual(prof["denoising_prefilter"], "FAST")
        self.assertFalse(prof["use_motion_blur"])
        self.assertTrue(prof["use_fast_gi"])
        self.assertEqual(prof["ao_bounces_render"], 1)

        studio_txt = (REPO_ROOT / "engine" / "visual" / "blender_scenes" / "studio_core.py").read_text(encoding="utf-8")
        # All ShaderNodeTexNoise Detail values must be <= 4.0
        import re as _re

        detail_vals = [float(m.group(1)) for m in _re.finditer(r'inputs\["Detail"\]\.default_value\s*=\s*([0-9.]+)', studio_txt)]
        self.assertGreaterEqual(len(detail_vals), 4)
        self.assertTrue(all(v <= 4.0 for v in detail_vals), f"Expected Noise Detail <= 4, got {detail_vals}")

        # mat_frosted_obsidian (used by monolith_data_pillars) must NOT have slow refractive transmission > 0.5
        m_frost = _re.search(r"def mat_frosted_obsidian\(\).*?(?=\ndef )", studio_txt, _re.DOTALL)
        self.assertIsNotNone(m_frost)
        self.assertNotIn("Transmission", m_frost.group(0))
        self.assertIn('"Metallic", 0.72', m_frost.group(0))
        self.assertIn('"Roughness", 0.14', m_frost.group(0))

    def test_budget_starts_after_install_corrupt_png_purge_setpts_and_70pct_rescue(self) -> None:
        import contextlib
        import time as _time

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            props_path = root / "remotion-props.json"
            pub_dir = root / "public"
            (pub_dir / "assets" / "sync").mkdir(parents=True, exist_ok=True)
            props = {
                "slug": "sync",
                "platform": "tiktok",
                "fps": 30,
                "timings": {"fps": 30, "scenes": [{"sceneId": "Scene02", "durationFrames": 75}]},
                "script": {
                    "slug": "sync",
                    "platform": "tiktok",
                    "scenes": [
                        {
                            "id": "Scene02",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/sync/s2.png",
                            "depth_3d": {"ready": True, "fg_url": "assets/sync/s2_fg.png", "bg_inpaint_url": "assets/sync/s2_bg.jpg"},
                            "blender_3d": {
                                "enabled": True,
                                "ready": False,
                                "archetype": "monolith_data_pillars",
                                "seed": 5,
                                "accent_palette": "obsidian_gold",
                                "hero_metric": "40%",
                                "camera_style": "dolly_push",
                                "beat_duration_sec": 2.5,
                                "duration_frames": 60,
                                "video_url": None,
                            },
                        }
                    ],
                },
            }
            props_path.write_text(json.dumps(props), encoding="utf-8")

            # Verify FFmpeg command carries exact setpts scaling & Lanczos upscale
            cmd = bhe.build_ffmpeg_encode_command(
                root,
                root / "out.mp4",
                "ffmpeg",
                actual_frames=42,
                target_duration_sec=2.5,
                render_fps=24,
                output_fps=30,
            )
            vf_idx = cmd.index("-vf") + 1
            vf_str = cmd[vf_idx]
            # 2.5 / (42 / 24.0) = 1.428571
            self.assertIn("setpts=(1.428571)*PTS", vf_str)
            self.assertIn("fps=30", vf_str)
            self.assertIn("scale=1080:1920:flags=lanczos", vf_str)

            # Test binary install time excluded from render budget + corrupt trailing PNG purged + 70% rescue!
            arr = np.full((64, 64, 3), 68, dtype=np.uint8)
            arr[:, :32, :] = 24
            valid_buf = io.BytesIO()
            Image.fromarray(arr, mode="RGB").save(valid_buf, format="PNG")
            valid_png_bytes = valid_buf.getvalue()

            def _fake_discover(*_a, **_kw):
                _time.sleep(0.25)  # simulates portable Blender download/extract
                return "/fake/blender", "downloaded"

            rescued_frame_counts = []

            def _partial_timeout_runner(_bin, _spec, frames_dir: Path, shot_timeout: float):
                # Budget should NOT have lost the simulated install delay significantly (still close to 420s/840s)
                self.assertGreaterEqual(shot_timeout, 29.0)
                # Write 42 intact PNGs (= 70% of 60!) + 1 corrupt truncated trailing PNG + 1 zero-byte PNG
                for i in range(1, 43):
                    (frames_dir / f"frame_{i:04d}.png").write_bytes(valid_png_bytes)
                (frames_dir / "frame_0043.png").write_bytes(b"\x89PNG\r\n\x1a\ntruncated")
                (frames_dir / "frame_0044.png").write_bytes(b"")
                raise subprocess.TimeoutExpired(cmd="blender", timeout=shot_timeout)

            def _capture_encode(frames_dir: Path, out_mp4: Path, _ff: str, _t: float):
                left = sorted(frames_dir.glob("frame_*.png"))
                rescued_frame_counts.append(len(left))
                # Trailing corrupt & 0-byte frames MUST already be purged before encode!
                self.assertFalse((frames_dir / "frame_0043.png").exists())
                self.assertFalse((frames_dir / "frame_0044.png").exists())
                out_mp4.write_bytes(b"\x00" * 4096)
                return True, None

            stdout_buf = io.StringIO()
            with patch.object(bhe, "discover_blender_binary", side_effect=_fake_discover):
                with contextlib.redirect_stdout(stdout_buf):
                    summary = bhe.process_episode_blender_heroes(
                        props_path,
                        pub_dir,
                        "sync",
                        total_budget_sec=30,
                        per_shot_timeout_sec=30,
                        blender_runner=_partial_timeout_runner,
                        encoder_runner=_capture_encode,
                        quality_checker=lambda _p: (True, {"mean_luminance": 48.0, "std_dev": 19.0}, None),
                    )
            self.assertEqual(summary["rendered"], 1)
            self.assertEqual(summary["rescued"], 1)
            self.assertEqual(rescued_frame_counts, [42])
            out_log = stdout_buf.getvalue()
            self.assertIn("frames=42/60", out_log)
            self.assertIn("s/frame)", out_log)
            self.assertIn("RESCUE scene=Scene02", out_log)


if __name__ == "__main__":
    unittest.main()
