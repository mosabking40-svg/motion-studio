"""Prompt 4 Final Production Factory Verification Suite.

Covers:
1. `cloud_director.py` -> `engine/media/asset_guard.py` -> exact Remotion props wiring
   (`video_url`, `media_url`, `focal_point`, `motion_beats` + `trigger_sec`,
    `musicDropSec`/`music_drop_sec`, `wordTimingsManifest`, `viral_spinoffs`,
    all 3 `Test & Compare` covers A/B/C).
2. `render-video.yml` two-stage `draft` vs `render` routing, YAML validity, <= 10 inputs,
   OOM-safe `1920x1080` (`PNG`, `--concurrency=2`) + FFmpeg Lanczos `2K` upscale, `pytest` CI job.
3. Auto `1 -> 4` spinoff slicing (`scripts/spinoff_slicer.py`): audio slicing, timestamp
   rebasing, `music_drop_sec`, `1.5s` outro, `1080x1920 @ 60fps`.
4. Dual Pre-Upload QA Gate (`engine/guards/qa_gate.py`): deterministic pass/fail
   (duration lock, resolution/fps, leaked diacritics/spelled-out numbers, polarity, black frame),
   `3x2` JPEG contact sheet stitching, Gemini Vision rejection & graceful fallback.
5. `scripts/publish_release.py` mock release upload & `supabase_sync.py save-draft`
   CHECK-constraint graceful fallback.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import yaml
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
import publish_release  # noqa: E402
import spinoff_slicer  # noqa: E402
import supabase_sync  # noqa: E402
from engine.guards.qa_gate import (  # noqa: E402
    build_3x2_contact_sheet,
    call_gemini_art_director,
    check_dual_track_and_polarity,
    compute_tile_luma_stats,
    is_tile_black_frame_collapsed,
    pick_art_director_timestamps,
    run_qa_gate,
)


def _mock_media_http(url: str, _headers: dict[str, str], _timeout: float):
    if "api.pexels.com/videos/search" in url:
        return {
            "videos": [
                {
                    "id": 901,
                    "duration": 8,
                    "url": "https://www.pexels.com/video/dark-candle-901/",
                    "image": "https://images.pexels.com/videos/901/thumb.jpg",
                    "video_files": [
                        {"file_type": "video/mp4", "width": 1920, "height": 1080, "link": "https://cdn.pexels.com/901.mp4"},
                    ],
                },
            ]
        }
    if "commons.wikimedia.org" in url and "filetype%3Avideo" in url:
        return {"query": {"pages": {}}}
    if "commons.wikimedia.org" in url:
        return {
            "query": {
                "pages": {
                    "701": {
                        "title": "File:Rembrandt_Merchants_1662.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 1600,
                                "height": 1200,
                                "url": "https://upload.wikimedia.org/rembrandt_701.jpg",
                                "extmetadata": {"ImageDescription": {"value": "17th century Dutch oil painting"}},
                            }
                        ],
                    },
                    "702": {
                        "title": "File:Amsterdam_Ledger_1637.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 1800,
                                "height": 1200,
                                "url": "https://upload.wikimedia.org/ledger_702.jpg",
                                "extmetadata": {"ImageDescription": {"value": "Archival historical document ledger"}},
                            }
                        ],
                    },
                }
            }
        }
    return {}


class TestPrompt4ProductionFactory(unittest.TestCase):
    def test_cloud_director_wires_asset_guard_and_exact_remotion_props(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            slug = "tulip-factory-test"
            script_path = tmp / "script.json"
            timings_path = tmp / "timings.json"
            wt_path = tmp / "word_timings.json"
            props_path = tmp / "props.json"

            script = {
                "slug": slug,
                "platform": "youtube",
                "fps": 30,
                "title": "فقاعة التوليب: كيف بيعت بصلة مقابل منزل؟",
                "subtitle": "انهيار سوق 1637 بالأرقام",
                "music_drop_sec": 3.2,
                "viral_spinoffs": [
                    {
                        "spinoff_id": "spinoff-1",
                        "title": "بصلة بسعر منزل",
                        "scene_ids": ["Scene01", "Scene02"],
                        "start_sec": 0.0,
                        "end_sec": 28.0,
                        "duration_target_sec": 28.0,
                    }
                ],
                "scenes": [
                    {
                        "id": "Scene01",
                        "emotion": "tension",
                        "silence_intro": True,
                        "displayText": "في عام 1634 بيعت بصلة توليب مقابل منزل كامل.",
                        "spokenText": "في عام ألف وستمئة وأربعة وثلاثين بيعت بصلة توليب مقابل منزل كامل.",
                        "estimatedDurationSec": 12.0,
                        "motion_beats": [
                            {
                                "beat_id": "b1",
                                "visual_mode": "classical_broll",
                                "trigger_word": "توليب",
                                "offset_sec": 3.5,
                                "visual_search_query": "17th century dutch tavern candle",
                                "visual_payload": {},
                            }
                        ],
                    },
                    {
                        "id": "Scene02",
                        "emotion": "calm",
                        "displayText": "ثم انهار السوق عام 1637 خلال أيام قليلة.",
                        "spokenText": "ثم انهار السوق عام ألف وستمئة وسبعة وثلاثين خلال أيام قليلة.",
                        "estimatedDurationSec": 16.0,
                        "motion_beats": [
                            {
                                "beat_id": "b2",
                                "visual_mode": "marker_highlight",
                                "trigger_word": "انهار",
                                "offset_sec": 2.0,
                                "visual_search_query": "archival dutch ledger document",
                                "visual_payload": {"excerpt": "سجل انهيار 1637", "highlight_words": ["انهيار"]},
                            }
                        ],
                    },
                ],
            }
            cloud_director.source_and_wire_episode_assets(
                script,
                output_dir=tmp / "gen",
                pexels_api_key="demo-pexels",
                http_get_json=_mock_media_http,
                http_get_bytes=lambda u, _t: b"\xff\xd8\xff" + u.encode("utf-8"),
                vision_caller=lambda _b, _q, _s, _h: {"relevant": True, "quality_score": 9.0, "reason": "ok"},
            )
            self.assertIn("episode_asset_audit", script)
            self.assertEqual(script["scenes"][0]["video_url"], "https://cdn.pexels.com/901.mp4")
            self.assertEqual(
                script["scenes"][0]["motion_beats"][0]["visual_payload"]["video_url"],
                "https://cdn.pexels.com/901.mp4",
            )
            self.assertTrue(script["scenes"][1]["motion_beats"][0]["visual_payload"]["media_url"].startswith("https://upload.wikimedia.org/"))
            self.assertEqual(len(script["test_and_compare_concepts"]), 3)

            timings = {
                "slug": slug,
                "fps": 30,
                "totalMs": 30500,
                "audioDurationMs": 28000,
                "totalFrames": 915,
                "scenes": [
                    {"sceneId": "Scene01", "startMs": 0, "endMs": 12000, "startFrame": 0, "endFrame": 360, "durationFrames": 360, "wordCount": 8},
                    {"sceneId": "Scene02", "startMs": 12000, "endMs": 28000, "startFrame": 360, "endFrame": 840, "durationFrames": 480, "wordCount": 7},
                ],
                "words": [
                    {"word": "توليب", "sceneId": "Scene01", "startMs": 3500, "endMs": 3950, "startFrame": 105, "endFrame": 119},
                    {"word": "انهار", "sceneId": "Scene02", "startMs": 14000, "endMs": 14400, "startFrame": 420, "endFrame": 432},
                ],
            }
            wt_manifest = {
                "slug": slug,
                "duration_sec": 28.0,
                "music_drop_sec": 3.2,
                "music_drop_ms": 3200,
                "words": [
                    {"word": "توليب", "scene_id": "Scene01", "start": 3.5, "end": 3.95, "start_ms": 3500, "end_ms": 3950},
                    {"word": "انهار", "scene_id": "Scene02", "start": 14.0, "end": 14.4, "start_ms": 14000, "end_ms": 14400},
                ],
                "scenes": [
                    {"scene_id": "Scene01", "start_sec": 0.0, "end_sec": 12.0, "motion_beats": [{"beat_id": "b1", "visual_mode": "classical_broll", "trigger_word": "توليب", "trigger_sec": 3.5, "trigger_ms": 3500, "visual_payload": script["scenes"][0]["motion_beats"][0]["visual_payload"]}]},
                    {"scene_id": "Scene02", "start_sec": 12.0, "end_sec": 28.0, "motion_beats": [{"beat_id": "b2", "visual_mode": "marker_highlight", "trigger_word": "انهار", "trigger_sec": 14.0, "trigger_ms": 14000, "visual_payload": script["scenes"][1]["motion_beats"][0]["visual_payload"]}]},
                ],
                "viral_spinoffs": script["viral_spinoffs"],
            }
            script_path.write_text(json.dumps(script, ensure_ascii=False), encoding="utf-8")
            timings_path.write_text(json.dumps(timings, ensure_ascii=False), encoding="utf-8")
            wt_path.write_text(json.dumps(wt_manifest, ensure_ascii=False), encoding="utf-8")

            with mock.patch.object(cloud_director, "fetch_studio_settings_from_supabase", return_value={"channel_handle": "@.athar953"}):
                props = cloud_director.write_remotion_props(
                    slug,
                    script_path,
                    timings_path,
                    props_path,
                    episode_id="ep-123",
                    word_timings_path=wt_path,
                    skip_asset_sourcing=True,
                    skip_critic_council=True,
                )

            self.assertEqual(props["music_drop_sec"], 3.2)
            self.assertEqual(props["musicDropSec"], 3.2)
            self.assertEqual(props["wordTimingsManifest"]["slug"], slug)
            self.assertEqual(len(props["viral_spinoffs"]), 1)
            self.assertEqual(len(props["test_and_compare_concepts"]), 3)
            self.assertTrue(props["coverHeadlineA"])
            self.assertTrue(props["coverHeadlineB"])
            self.assertTrue(props["coverHeadlineC"])
            self.assertEqual(props["script"]["scenes"][0]["focal_point"], {"x": 50, "y": 38})
            self.assertEqual(props["script"]["scenes"][0]["motion_beats"][0]["trigger_sec"], 3.5)

    def test_workflow_two_stage_and_oom_safe_2k_lanczos(self) -> None:
        wf = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8"))
        on_block = wf.get("on") if "on" in wf else wf.get(True)
        self.assertNotIn("push", on_block)
        inputs = on_block["workflow_dispatch"]["inputs"]
        self.assertLessEqual(len(inputs), 10)
        mode_opts = inputs["mode"]["options"]
        for opt in ("draft_youtube_master", "draft_tiktok_viral", "render_youtube_master", "render_tiktok_viral"):
            self.assertIn(opt, mode_opts)

        jobs = wf["jobs"]
        self.assertIn("python-tests", jobs)
        self.assertIn("pytest tests/ -v", "\n".join(s.get("run", "") for s in jobs["python-tests"]["steps"]))
        self.assertIn("draft", jobs)
        self.assertIn("render", jobs)
        self.assertEqual(jobs["render"]["timeout-minutes"], 95)

        render_text = "\n".join(str(s.get("run") or "") for s in jobs["render"]["steps"])
        self.assertIn("--concurrency=3", render_text)
        self.assertIn("--image-format=jpeg", render_text)
        self.assertIn("--jpeg-quality=92", render_text)
        self.assertIn("-preset medium", render_text)
        self.assertIn("[timing]", render_text)
        self.assertIn("scale=2560:1440:flags=lanczos", render_text)
        self.assertIn("ThumbnailC", render_text)
        self.assertIn("qa_gate.py", render_text)
        self.assertIn("publish_release.py", render_text)
        self.assertIn("spinoff_slicer.py", render_text)
        fail_step = next(s for s in jobs["render"]["steps"] if "Mark episode failed" in s.get("name", ""))
        self.assertIn("cancelled()", fail_step.get("if", ""))

    def test_spinoff_slicer_generates_3_vertical_60fps_bundles(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            parent_audio = tmp / "voice.mp3"
            parent_audio.write_bytes(b"ID3dummy-audio-bytes")
            script = {
                "slug": "barings-master",
                "platform": "youtube",
                "theme": "power",
                "scenes": [
                    {"id": f"Scene0{i}", "displayText": f"مشهد رقم {i}.", "motion_beats": [{"beat_id": f"b{i}", "visual_mode": "kinetic_quote", "trigger_sec": (i - 1) * 20.0 + 5.0}]}
                    for i in range(1, 6)
                ],
                "viral_spinoffs": [
                    {"spinoff_id": "spinoff-1", "title": "المقطع الأول", "scene_ids": ["Scene01", "Scene02"], "start_sec": 0.0, "end_sec": 30.0},
                    {"spinoff_id": "spinoff-2", "title": "المقطع الثاني", "scene_ids": ["Scene03", "Scene04"], "start_sec": 35.0, "end_sec": 68.0},
                    {"spinoff_id": "spinoff-3", "title": "المقطع الثالث", "scene_ids": ["Scene04", "Scene05"], "start_sec": 65.0, "end_sec": 95.0},
                ],
            }
            wt_manifest = {
                "slug": "barings-master",
                "duration_sec": 100.0,
                "music_drop_sec": 4.0,
                "scenes": [
                    {"scene_id": f"Scene0{i}", "start_sec": (i - 1) * 20.0, "end_sec": i * 20.0, "motion_beats": []}
                    for i in range(1, 6)
                ],
                "words": [
                    {"word": "صدمة.", "scene_id": "Scene01", "start": 2.4, "end": 2.9, "start_ms": 2400, "end_ms": 2900},
                    {"word": "خسارة.", "scene_id": "Scene03", "start": 37.2, "end": 37.8, "start_ms": 37200, "end_ms": 37800},
                    {"word": "انهيار.", "scene_id": "Scene04", "start": 67.5, "end": 68.1, "start_ms": 67500, "end_ms": 68100},
                ],
            }
            sliced_calls: list[tuple[float, float]] = []

            def fake_slicer(_src: Path, dst: Path, s: float, e: float) -> None:
                sliced_calls.append((s, e))
                dst.write_bytes(b"sliced-mp3")

            out_items = spinoff_slicer.slice_viral_spinoff_bundle(
                parent_slug="barings-master",
                script=script,
                word_timings_manifest=wt_manifest,
                parent_audio_path=parent_audio,
                out_dir=tmp / "spinoffs",
                public_assets_root=tmp / "public_assets",
                audio_slicer=fake_slicer,
            )
            self.assertEqual(len(out_items), 3)
            self.assertEqual(len(sliced_calls), 3)
            for item in out_items:
                self.assertEqual(item["width"], 1080)
                self.assertEqual(item["height"], 1920)
                self.assertEqual(item["fps"], 60)
                self.assertEqual(item["outro_sec"], 1.5)
                props = json.loads(Path(item["props_path"]).read_text(encoding="utf-8"))
                self.assertEqual(props["platform"], "tiktok")
                self.assertEqual(props["fps"], 60)
                self.assertGreater(props["music_drop_sec"], 0.0)
                self.assertEqual(
                    props["lockedTotalFrames"],
                    int(round((item["duration_sec"] + 1.5) * 60)),
                )

    def test_dual_qa_gate_deterministic_3x2_sheet_and_vision_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            video_p = tmp / "master_2k.mp4"
            video_p.write_bytes(b"mp4data" * 1000)
            thumb_p = tmp / "cover_a.png"
            Image.fromarray(np.full((720, 1280, 3), 110, dtype=np.uint8)).save(thumb_p)

            def good_extract(_vid: Path, _sec: float, out_jpg: Path) -> bool:
                Image.fromarray(np.full((360, 640, 3), 90, dtype=np.uint8)).save(out_jpg, format="JPEG")
                return True

            def good_probe(_vid: Path) -> dict:
                return {
                    "streams": [
                        {"codec_type": "video", "width": 2560, "height": 1440, "r_frame_rate": "30/1"},
                        {"codec_type": "audio", "codec_name": "aac"},
                    ],
                    "format": {"duration": "62.5"},
                }

            clean_script = {
                "slug": "qa-ok",
                "music_drop_sec": 3.0,
                "scenes": [
                    {"id": "Scene01", "display_text": "في عام 1637 انهار السوق.", "motion_beats": []},
                ],
            }

            # 1) Pass + 3x2 contact sheet exists
            ok_rep = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="youtube_master",
                audio_duration_sec=60.0,
                outro_sec=2.5,
                thumbnail_path=thumb_p,
                contact_sheet_out=tmp / "sheet.jpg",
                ffprobe_fn=good_probe,
                frame_extract_fn=good_extract,
                vision_caller=lambda _p, _r: {"score": 9.1, "passed": True, "critical_defects": [], "warnings": [], "verdict": "حادة ومتميزة"},
            )
            self.assertTrue(ok_rep.passed)
            self.assertEqual(ok_rep.art_director_score, 9.1)
            self.assertTrue((tmp / "sheet.jpg").is_file())
            with Image.open(tmp / "sheet.jpg") as im:
                self.assertEqual(im.format, "JPEG")
                self.assertGreater(im.width, 1500)

            # 2) Fail on duration drift > 0.5s, leaked diacritics & spelled-out numbers
            dirty_script = {
                "scenes": [
                    {"id": "Scene01", "display_text": "فِي عَام ألف وست مئة انهار السُّوق"},
                ],
            }
            bad_rep = run_qa_gate(
                video_path=video_p,
                script=dirty_script,
                mode="youtube_master",
                audio_duration_sec=50.0,  # drift = 10s > 0.5s
                outro_sec=2.5,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=good_extract,
                skip_vision=True,
            )
            self.assertFalse(bad_rep.passed)
            codes = {d.code for d in bad_rep.defects}
            self.assertIn("duration_lock_violation", codes)
            self.assertIn("diacritics_leak_in_display", codes)
            self.assertIn("spelled_out_number_in_display", codes)

            # 3) Vision critical defect blocks upload
            vis_bad = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="youtube_master",
                audio_duration_sec=60.0,
                outro_sec=2.5,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=good_extract,
                vision_caller=lambda _p, _r: {"score": 3.0, "passed": False, "critical_defects": ["clipped Arabic glyphs on tile 1"], "verdict": "reject"},
            )
            self.assertFalse(vis_bad.passed)
            self.assertIn("visual_critical_defect", {d.code for d in vis_bad.defects})

            # 4) Vision rate-limit gracefully falls back without hanging or crashing
            def raise_429(_p: Path, _r: str) -> dict:
                raise RuntimeError("HTTP 429 rate limit")

            fb_rep = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="youtube_master",
                audio_duration_sec=60.0,
                outro_sec=2.5,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=good_extract,
                vision_caller=raise_429,
            )
            self.assertTrue(fb_rep.passed)
            self.assertTrue(fb_rep.vision_fallback_used)
            self.assertIn("429", fb_rep.vision_fallback_reason or "")

            # 5) Black frame collapse fails deterministically
            def black_extract(_vid: Path, _sec: float, out_jpg: Path) -> bool:
                Image.fromarray(np.zeros((360, 640, 3), dtype=np.uint8)).save(out_jpg, format="JPEG")
                return True

            blk_rep = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="youtube_master",
                audio_duration_sec=60.0,
                outro_sec=2.5,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=black_extract,
                skip_vision=True,
            )
            self.assertFalse(blk_rep.passed)
            self.assertIn("black_frame_collapse", {d.code for d in blk_rep.defects})

    def test_black_frame_collapse_variance_and_content_aware(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            video_p = tmp / "master.mp4"
            video_p.write_bytes(b"mp4bytes" * 100)
            thumb_p = tmp / "thumb.png"
            Image.fromarray(np.full((360, 640, 3), 24, dtype=np.uint8)).save(thumb_p)

            def good_probe(_p: Path) -> dict:
                return {
                    "streams": [
                        {"codec_type": "video", "width": 1080, "height": 1920, "r_frame_rate": "60/1", "duration": "30.0"},
                        {"codec_type": "audio", "codec_name": "aac", "duration": "30.0"},
                    ],
                    "format": {"duration": "30.0", "size": str(video_p.stat().st_size)},
                }

            clean_script = {
                "scenes": [
                    {"id": "Scene01", "display_text": "لا تتوقف عند أول ألم", "motion_beats": []},
                ],
            }

            # Build synthetic dark-luxury motion tile: dark charcoal (~6-7 mean luma) WITH crisp #D4AF37 gold & #EAE4D7 white strokes
            dark_motion_arr = np.zeros((640, 360, 3), dtype=np.uint8)
            dark_motion_arr[:, :] = (4, 5, 7)  # crushed dark floor (~4.9 luma)
            dark_motion_arr[240:252, 80:280] = (234, 228, 215)  # #EAE4D7 white headline stroke
            dark_motion_arr[274:282, 110:250] = (212, 175, 55)  # #D4AF37 gold accent bar

            dark_stats = compute_tile_luma_stats(dark_motion_arr)
            self.assertGreaterEqual(dark_stats["mean"], 5.0)
            self.assertLessEqual(dark_stats["mean"], 9.0)
            self.assertGreaterEqual(dark_stats["std"], 12.0)
            self.assertGreaterEqual(dark_stats["bright_pixel_ratio"], 0.01)
            self.assertFalse(is_tile_black_frame_collapsed(dark_stats))

            def dark_luxury_extract(_vid: Path, _sec: float, out_jpg: Path) -> bool:
                Image.fromarray(dark_motion_arr).save(out_jpg, format="JPEG", quality=92)
                return True

            lux_rep = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="tiktok_viral",
                audio_duration_sec=30.0,
                outro_sec=0.0,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=dark_luxury_extract,
                skip_vision=True,
            )
            self.assertTrue(lux_rep.passed, f"Dark-luxury motion tile falsely blocked: {lux_rep.defects}")
            self.assertFalse(lux_rep.checks.get("black_frame_collapse"))
            self.assertNotIn("black_frame_collapse", {d.code for d in lux_rep.defects})
            tile_stats_log = lux_rep.checks.get("tile_stats")
            self.assertIsInstance(tile_stats_log, list)
            self.assertEqual(len(tile_stats_log), 6)
            for entry in tile_stats_log[:5]:
                self.assertIn("mean", entry)
                self.assertIn("std", entry)
                self.assertIn("bright_pct", entry)
                self.assertGreaterEqual(entry["std"], 12.0)
                self.assertGreaterEqual(entry["bright_pct"], 1.0)

            # Genuinely collapsed pitch-black tile (mean <= 2.0, std <= 2.0, bright_pixel_ratio == 0) MUST still fail
            collapsed_arr = np.full((640, 360, 3), 2, dtype=np.uint8)
            collapsed_stats = compute_tile_luma_stats(collapsed_arr)
            self.assertLessEqual(collapsed_stats["mean"], 2.0)
            self.assertLessEqual(collapsed_stats["std"], 2.0)
            self.assertEqual(collapsed_stats["bright_pixel_ratio"], 0.0)
            self.assertTrue(is_tile_black_frame_collapsed(collapsed_stats))

            def collapsed_extract(_vid: Path, _sec: float, out_jpg: Path) -> bool:
                Image.fromarray(collapsed_arr).save(out_jpg, format="JPEG", quality=92)
                return True

            blk_rep = run_qa_gate(
                video_path=video_p,
                script=clean_script,
                mode="tiktok_viral",
                audio_duration_sec=30.0,
                outro_sec=0.0,
                thumbnail_path=thumb_p,
                ffprobe_fn=good_probe,
                frame_extract_fn=collapsed_extract,
                skip_vision=True,
            )
            self.assertFalse(blk_rep.passed)
            self.assertTrue(blk_rep.checks.get("black_frame_collapse"))
            blk_defects = [d for d in blk_rep.defects if d.code == "black_frame_collapse"]
            self.assertEqual(len(blk_defects), 1)
            self.assertEqual(blk_defects[0].severity, "critical")

            # Flat unlit near-black frame between 2.5 and 5.0 (std == 0, bright == 0) MUST also fail
            self.assertTrue(
                is_tile_black_frame_collapsed({"mean": 4.2, "std": 1.2, "bright_pixel_ratio": 0.0})
            )
            # Ultra-flat mean < 2.5 MUST fail even with sparse bright specks
            self.assertTrue(
                is_tile_black_frame_collapsed({"mean": 2.1, "std": 10.0, "bright_pixel_ratio": 0.005})
            )

    def test_qa_gate_post_fade_sampling_and_dark_luxury_rubric(self) -> None:
        music_drop = 3.2
        script = {
            "slug": "run135-sampling",
            "music_drop_sec": music_drop,
            "scenes": [
                {
                    "id": "Scene01",
                    "estimatedDurationSec": 10.0,
                    "motion_beats": [
                        {"beat_id": "b1", "visual_mode": "crash_curve", "trigger_sec": 0.0},
                        {"beat_id": "b2", "visual_mode": "kinetic_counter", "trigger_sec": 6.0},
                    ],
                },
                {
                    "id": "Scene02",
                    "estimatedDurationSec": 10.0,
                    "video_url": "https://cdn.example.com/broll.mp4",
                    "motion_beats": [
                        {"beat_id": "b3", "visual_mode": "classical_broll", "trigger_sec": 10.0},
                    ],
                },
                {
                    "id": "Scene03",
                    "estimatedDurationSec": 10.0,
                    "clip_worthy": True,
                    "motion_beats": [
                        {"beat_id": "b4", "visual_mode": "split_contrast", "trigger_sec": 20.0},
                    ],
                },
            ],
        }
        manifest = {
            "music_drop_sec": music_drop,
            "scenes": [
                {"scene_id": "Scene01", "start_sec": 0.0, "end_sec": 10.0},
                {"scene_id": "Scene02", "start_sec": 10.0, "end_sec": 20.0},
                {"scene_id": "Scene03", "start_sec": 20.0, "end_sec": 30.0},
            ],
        }
        picks = dict(pick_art_director_timestamps(script, 30.0, manifest))
        # Tile 1: Hook after fade-in: max(1.2, min(music_drop * 0.55, 2.5))
        self.assertAlmostEqual(picks["1. HOOK"], max(1.2, min(music_drop * 0.55, 2.5)), places=2)
        self.assertGreaterEqual(picks["1. HOOK"], 1.2)
        # Tile 2: Music Drop strictly >= music_drop + 0.7s (0.85s)
        self.assertAlmostEqual(picks["2. MUSIC DROP"], music_drop + 0.85, places=2)
        self.assertGreaterEqual(picks["2. MUSIC DROP"], music_drop + 0.7)
        # Tiles 3, 4, 5: strictly at mid-beat plateau (beat_start + 0.55 * beat_duration)
        self.assertAlmostEqual(picks["3. MOTION GFX"], 0.0 + 0.55 * 6.0, places=2)
        self.assertAlmostEqual(picks["4. ARCHIVAL/BROLL"], 10.0 + 0.55 * 10.0, places=2)
        self.assertAlmostEqual(picks["5. CLIP-WORTHY"], 20.0 + 0.55 * 10.0, places=2)

        # Rubric explicitly communicates intentional dark-luxury aesthetic while keeping strict defect checks
        captured_rubrics: list[str] = []

        def spy_vision(_path: Path, rubric: str) -> dict:
            captured_rubrics.append(rubric)
            return {"score": 8.5, "passed": True, "critical_defects": [], "warnings": [], "verdict": "ok"}

        with tempfile.TemporaryDirectory() as tmpdir:
            sheet = Path(tmpdir) / "s.jpg"
            sheet.write_bytes(b"jpg")
            call_gemini_art_director(sheet, "tiktok_viral", vision_caller=spy_vision)
        self.assertEqual(len(captured_rubrics), 1)
        rubric_low = captured_rubrics[0].lower()
        self.assertIn("dark-luxury documentary", rubric_low)
        self.assertIn("intentional", rubric_low)
        self.assertIn("pitch-black empty voids", rubric_low)
        self.assertIn("clipped or broken arabic glyphs", rubric_low)

        # Workflow always uploads QA 3x2 contact sheet artifact right after QA Gate (even on failure)
        wf = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8"))
        steps = wf["jobs"]["render"]["steps"]
        qa_idx = next(i for i, s in enumerate(steps) if "qa_gate.py" in str(s.get("run") or ""))
        self.assertLess(qa_idx + 1, len(steps))
        art_step = steps[qa_idx + 1]
        self.assertEqual(art_step.get("uses"), "actions/upload-artifact@v4")
        self.assertEqual(str(art_step.get("if") or "").strip(), "always()")
        self.assertIn("*-qa-3x2.jpg", str((art_step.get("with") or {}).get("path") or ""))
        self.assertEqual((art_step.get("with") or {}).get("retention-days"), 7)

    def test_publish_release_and_save_draft_check_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            f = Path(tmpdir) / "cover_a.png"
            f.write_bytes(b"pngbytes")
            calls: list[tuple[str, str]] = []

            def fake_gh(method: str, url: str, _tok: str, **_kw):
                calls.append((method, url))
                if method == "GET":
                    return 404, {}
                if method == "POST" and url.endswith("/releases"):
                    return 201, {"id": 42, "html_url": "https://github.com/o/r/releases/tag/episode-1", "assets": []}
                return 201, {"id": 99, "browser_download_url": "https://github.com/o/r/releases/download/episode-1/cover_a.png"}

            with mock.patch.object(publish_release, "_gh_request", side_effect=fake_gh):
                manifest = publish_release.upload_release_assets(
                    repo="o/r",
                    tag="episode-1",
                    files=[f],
                    token="ghp_test",
                )
            self.assertEqual(manifest["tag"], "episode-1")
            self.assertEqual(manifest["assets"][0]["name"], "cover_a.png")
            self.assertIn("/api/download-asset?", manifest["assets"][0]["proxy_url"])

            # Verify save-draft falls back to script_ready if remote DB rejects awaiting_approval CHECK
            script_p = Path(tmpdir) / "script.json"
            rel_p = Path(tmpdir) / "rel.json"
            script_p.write_text(json.dumps({"title": "عنوان", "scenes": [{"displayText": "خطاف"}]}), encoding="utf-8")
            rel_p.write_text(json.dumps(manifest), encoding="utf-8")

            seen_statuses: list[str] = []

            def fake_patch(_url, _key, _eid, core, _opt):
                seen_statuses.append(core["status"])
                if core["status"] == "awaiting_approval":
                    raise RuntimeError("violates check constraint episodes_status_check")

            ns = mock.Mock(
                episode_id="11111111-1111-1111-1111-111111111111",
                slug="athar-yt-1",
                script=str(script_p),
                release_manifest=str(rel_p),
                word_timings="",
                timings="",
            )
            with (
                mock.patch.object(supabase_sync, "get_supabase_config", return_value=("https://x.supabase.co", "svc")),
                mock.patch.object(supabase_sync, "_patch_episode_with_optional", side_effect=fake_patch),
            ):
                supabase_sync.cmd_save_draft(ns)
            self.assertEqual(seen_statuses, ["awaiting_approval", "script_ready"])


if __name__ == "__main__":
    unittest.main()
