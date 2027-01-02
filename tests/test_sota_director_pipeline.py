"""Comprehensive Unit & Integration Tests for Athar Studio SOTA Architectural Rebuild
(`tests/test_sota_director_pipeline.py`).

Verifies every invariant from Modules 0-4 in pure Python (`numpy`, `Pillow`, `wave`, stdlib):
1. Module 0: Zero hardcoded fallback prop/metaphor arrays remain in `asset_guard` or `cloud_director`.
2. Module 0: Gemini client prefers `gemini-helium`, excludes paid-only `nano-banana` / `gemini-4-carbon`,
   NEVER sends `top_k`, omits ignored sampling params (`temperature`/`topP`) on `gemini-helium` / 3.8+,
   and sends `thinkingConfig.thinkingLevel`.
3. Module 1: Two-Pass Visual Director separates `display_text` (intact Arabic hamzas) from `tts_text`,
   catches inverted title `"فن الهزيمة قبل البدء"`, enforces `integrated_cutout` vs `editorial_scene_full`
   geometry, alternates `camera_framing`, caps `hand_circle <= 2` (min 10s apart), `stamp <= 2`,
   `archival_doc <= 1`, strips negative noun lists, and emits `director-trace.json`.
4. Module 2: `prosody_cuts.py` detects synthetic silence valleys (>=160ms), snaps cuts within ±180ms
   without slicing mid-word, enforces contiguous frame coverage `0..durationInFrames`, locks
   `archival_doc` to spoken word bounds, and emits 4-6f J-cut cues before `whip_pan`.
5. Module 3: FLUX.2 tiered ladder attempts `flux-2-klein-4b` and transparently fails over to
   `flux-1-schnell` on HTTP 402/429/schema error; decodes raw binary, JSON base64, and multipart.
6. Module 3: Multi-candidate Pixabay B-roll reranker rejects off-topic forest/unrelated clips and
   falls back to `editorial_scene_full` when none clear the minimum score.
7. Module 3: `color_harmonizer.py` moves harsh cyan pixels measurably closer to Athar's LAB profile,
   pre-bakes vignette/grain and static transparent overlay PNG, tracks off-center Sobel `(focal_x, focal_y)`,
   and flags perceptual `dHash` near-duplicates (`hamming <= 10`).
8. Module 3: `cutout_processor.py` rejects white-box rectangular border fill (`opaque_ratio > 0.78`)
   and fragmented debris, switching cleanly to `editorial_scene_full`.
9. Module 4: `scene_vision_critic.py` composites `#0E1014` contact sheet, parses Global+Local JSON,
   runs targeted repair loop up to 2 passes, writes traceable JSON, and fails safe on timeout.
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest import mock
import wave

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.audio.prosody_cuts import (  # noqa: E402
    compute_rms_envelope,
    detect_silence_valleys,
    load_pcm_mono_wav,
    snap_cuts_to_prosody,
)
from engine.core.gemini_models import (  # noqa: E402
    DEFAULT_FALLBACK_GEMINI_MODELS,
    build_generation_config,
    call_gemini_generate_content,
    clear_model_cache,
    filter_and_rank_models,
    is_gemini_helium_or_38_plus,
)
from engine.editorial.visual_director import (  # noqa: E402
    build_clean_tts_text,
    enforce_geometry_visual_mode,
    restore_arabic_hamzas,
    run_two_pass_visual_director,
    sanitize_positive_prompt,
    semantic_title_audit,
)
from engine.media import asset_guard  # noqa: E402
from engine.media.color_harmonizer import (  # noqa: E402
    ATHAR_MASTER_LAB_PROFILE,
    compute_dhash,
    compute_sobel_saliency_focal_point,
    dhash_hamming_distance,
    generate_static_vignette_overlay,
    harmonize_editorial_scene,
    is_dhash_duplicate,
    reinhard_color_transfer_lab,
    rgb_to_lab,
)
from engine.media.cutout_processor import (  # noqa: E402
    CutoutSanityError,
    extract_paper_cutout,
)
from engine.media.scene_vision_critic import (  # noqa: E402
    parse_vision_critic_payload,
    render_vision_audit_contact_sheet,
    run_global_local_vision_critic,
)


def _extract_prompt_from_flux_request(headers: dict[str, str], body: bytes) -> str:
    ctype = str(headers.get("Content-Type") or headers.get("content-type") or "").lower()
    if "multipart/form-data" in ctype:
        m = re.search(rb'name="prompt"\r\n\r\n(.*?)\r\n--', body, re.DOTALL)
        if m:
            return m.group(1).decode("utf-8", errors="replace")
        return ""
    payload = json.loads(body.decode("utf-8"))
    return str(payload.get("prompt") or "")


def _make_png_bytes(width: int = 256, height: int = 256, rgb: tuple[int, int, int] = (180, 120, 60)) -> bytes:
    im = Image.new("RGB", (width, height), rgb)
    draw = ImageDraw.Draw(im)
    draw.ellipse((48, 48, width - 48, height - 48), fill=(212, 175, 55))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


class TestSotaDirectorPipeline(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()
        asset_guard.reset_cf_quota_circuit_breaker()

    def tearDown(self) -> None:
        clear_model_cache()
        asset_guard.reset_cf_quota_circuit_breaker()

    def test_module0_zero_hardcoded_fallback_prop_arrays(self) -> None:
        forbidden_names_ag = (
            "VIVID_PROP_FALLBACKS",
            "HOOK_CUTOUT_METAPHOR_RULES",
            "PSYCHOLOGY_FALLBACK_QUERIES",
            "FINANCE_FALLBACK_QUERIES",
            "TIER2_FALLBACK_QUERIES",
            "SHORT_RECOVERY_BROLL_QUERIES",
        )
        for name in forbidden_names_ag:
            self.assertFalse(hasattr(asset_guard, name), f"Legacy fallback pool {name} still exists in asset_guard!")

        forbidden_names_cd = (
            "SCENE1_HUMAN_HOOK_QUERIES",
            "CONCRETE_BROLL_FALLBACKS",
            "LITERAL_PROP_FALLBACKS",
            "CONCRETE_QUERY_FALLBACKS",
            "MOTIF_CONCRETE_QUERIES",
        )
        for name in forbidden_names_cd:
            self.assertFalse(hasattr(cloud_director, name), f"Legacy fallback pool {name} still exists in cloud_director!")

    def test_module0_gemini_helium_omits_top_k_and_supports_failover(self) -> None:
        self.assertEqual(DEFAULT_FALLBACK_GEMINI_MODELS[0], "gemini-helium")
        self.assertTrue(is_gemini_helium_or_38_plus("gemini-helium"))
        self.assertTrue(is_gemini_helium_or_38_plus("gemini-3.8-flash"))
        self.assertFalse(is_gemini_helium_or_38_plus("gemini-2.5-flash"))

        ranked = filter_and_rank_models(
            [
                {"name": "models/gemini-4-carbon", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-nano-banana-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.6-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-helium", "supportedGenerationMethods": ["generateContent"]},
            ]
        )
        self.assertEqual(ranked[:3], ["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash"])
        self.assertNotIn("gemini-2.5-flash", ranked)
        self.assertNotIn("gemini-4-carbon", ranked)
        self.assertNotIn("gemini-nano-banana-pro", ranked)

        cfg_h = build_generation_config(
            model_id="gemini-helium",
            temperature=0.7,
            top_p=0.9,
            response_mime_type="application/json",
            max_output_tokens=16384,
            thinking_level="medium",
        )
        self.assertNotIn("top_k", cfg_h)
        self.assertNotIn("topK", cfg_h)
        self.assertNotIn("temperature", cfg_h)
        self.assertNotIn("topP", cfg_h)
        self.assertEqual(cfg_h["thinkingConfig"], {"thinkingLevel": "medium"})
        self.assertEqual(cfg_h["maxOutputTokens"], 16384)

        seen_payloads: list[tuple[str, dict]] = []

        class _FakeResp:
            def __init__(self, body: dict) -> None:
                self._b = json.dumps(body).encode("utf-8")

            def read(self) -> bytes:
                return self._b

            def __enter__(self):
                return self

            def __exit__(self, *_a):
                return False

        import urllib.error

        def fake_urlopen(req, timeout=30):
            url = req.full_url
            payload = json.loads(req.data.decode("utf-8"))
            seen_payloads.append((url, payload))
            if "gemini-helium" in url:
                raise urllib.error.HTTPError(url, 429, "quota", None, io.BytesIO(b'{"error":"quota"}'))
            return _FakeResp({"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini_generate_content(
                api_key="test-key",
                parts=[{"text": "hi"}],
                thinking_level="low",
                models=["gemini-helium", "gemini-3.8-flash"],
            )
        self.assertEqual(res, {"ok": True})
        self.assertEqual(len(seen_payloads), 2)
        self.assertNotIn("top_k", seen_payloads[0][1]["generationConfig"])
        self.assertNotIn("temperature", seen_payloads[0][1]["generationConfig"])

    def test_module1_two_pass_visual_director_and_trace_artifact(self) -> None:
        audit = semantic_title_audit("فن الهزيمة قبل البدء", thesis="احذر فخ الهزيمة قبل أن تبدأ")
        self.assertFalse(audit["passed"])
        self.assertEqual(audit["corrected_title"], "فخ الهزيمة قبل البدء")

        hamza_fixed = restore_arabic_hamzas("ان الى لانهم الاخرين اوراقك انك")
        for expected_tok in ("أن", "إلى", "لأنهم", "الآخرين", "أوراقك", "إنك"):
            self.assertIn(expected_tok, hamza_fixed)

        tts_clean = build_clean_tts_text("تقدم ثغرة مجانية", "تُقدِّم ثغرةً مجانيةً واضحةً")
        self.assertNotIn("ً", tts_clean)
        self.assertNotIn("ٌ", tts_clean)
        self.assertNotIn("ٍ", tts_clean)

        # Geometry check: room/door MUST route to editorial_scene_full, never integrated_cutout!
        m_room, r_room = enforce_geometry_visual_mode("integrated_cutout", prompt="dark wooden door inside narrow office room", is_short=False)
        self.assertEqual(m_room, "editorial_scene_full")
        self.assertEqual(r_room, "geometry_too_complex_for_cutout")

        # On 16:9 YouTube, single isolated object may use integrated_cutout; on Shorts, ALL cutouts are banned (full-bleed!).
        m_obj_yt, _ = enforce_geometry_visual_mode("integrated_cutout", prompt="single cracked brass hourglass", is_short=False)
        self.assertEqual(m_obj_yt, "integrated_cutout")
        m_obj_sh, r_obj_sh = enforce_geometry_visual_mode("integrated_cutout", prompt="single cracked brass hourglass", is_short=True)
        self.assertEqual(m_obj_sh, "editorial_scene_full")
        self.assertEqual(r_obj_sh, "cutout_banned_in_shorts_full_bleed")

        cleaned_pos = sanitize_positive_prompt("broken hourglass, no pocket watch, without compass (avoid text)")
        self.assertNotIn("pocket watch", cleaned_pos.lower())
        self.assertNotIn("compass", cleaned_pos.lower())

        pass1 = {
            "title": "فن الهزيمة قبل البدء",
            "thesis": "احذر فخ الهزيمة قبل أن تبدأ",
            "beats": [
                {"beat_id": f"Scene{i+1:02d}", "display_text": "ان الآخرين يراقبون أوراقك لأنهم يريدون الخطأ", "tts_text": "إن الآخرين يراقبون أوراقك لأنهم يريدون الخطأ", "estimated_duration_sec": 3.5, "narrative_role": ("hook" if i == 0 else ("twist" if i in (2, 4) else "setup")), "stamp_text": ("فخ" if i in (0, 2, 4) else None)}
                for i in range(6)
            ],
        }
        pass2 = {
            "visual_bible": {
                "world_title": "قاعة التفاوض المظلمة",
                "world_setting": "modern executive negotiation room",
                "illustration_texture": "grainy editorial ink wash",
                "lighting_mood": "warm tungsten side key",
                "motif_family": ["hourglass", "chess"],
            },
            "directed_beats": [
                {
                    "beat_id": f"Scene{i+1:02d}",
                    "visual_mode": "integrated_cutout" if i in (0, 2, 4) else ("archival_doc" if i in (1, 5) else "integrated_cutout"),
                    "camera_framing": "wide",  # intentionally monotonous -> director must alternate!
                    "transition": "whip_pan",
                    "scene_setting": "" if i in (0, 2, 4) else "crowded conference room",
                    "core_action": "" if i in (0, 2, 4) else "argument across table",
                    "visual_style": "grainy editorial ink wash",
                    "narrative_role": "hook" if i == 0 else ("twist" if i in (2, 4) else "setup"),
                    "shot_evidence": f"evidence_{i}",
                    "visual_bridge": "opening" if i == 0 else "contrast",
                    "positive_prompt": f"single brass key variant {i}" if i in (0, 2, 4) else f"crowded conference room scene {i}, no pocket watch",
                    "allow_hand_circle": True,
                }
                for i in range(6)
            ],
        }

        with tempfile.TemporaryDirectory() as td:
            trace_file = Path(td) / "ep-director-trace.json"
            trace = run_two_pass_visual_director(
                "كيف تتجنب الهزيمة",
                slug="ep",
                platform="tiktok",
                pass1_override=pass1,
                pass2_override=pass2,
                trace_out_path=trace_file,
            )
            self.assertTrue(trace_file.is_file())
            self.assertEqual(trace.locked_title, "فخ الهزيمة قبل البدء")
            self.assertLessEqual(trace.budget_usage["archival_docs_used"], 1)
            self.assertLessEqual(trace.budget_usage["hand_circles_used"], 2)
            self.assertLessEqual(trace.budget_usage["stamps_used"], 2)
            self.assertNotEqual(trace.beats[-1].visual_mode, "archival_doc")
            # Alternating framing
            for i in range(1, len(trace.beats)):
                self.assertNotEqual(trace.beats[i - 1].camera_framing, trace.beats[i].camera_framing)
            # Negative noun stripped
            for b in trace.beats:
                self.assertNotIn("pocket watch", b.positive_prompt.lower())

    def test_module2_prosody_cuts_silence_snapping_and_contiguous_timeline(self) -> None:
        sr = 8000
        # 4.0s synthetic waveform: tone [0..1.90s], silence [1.90..2.22s] (320ms!), tone [2.22..4.0s]
        t = np.arange(int(sr * 4.0), dtype=np.float32) / sr
        sig = 0.45 * np.sin(2.0 * np.pi * 220.0 * t)
        sig[int(sr * 1.90) : int(sr * 2.22)] = 0.001
        pcm16 = (np.clip(sig, -1.0, 1.0) * 32767.0).astype(np.int16)

        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "synth.wav"
            with wave.open(str(wav_p), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(pcm16.tobytes())

            loaded, loaded_sr = load_pcm_mono_wav(wav_p)
            self.assertEqual(loaded_sr, sr)
            env = compute_rms_envelope(loaded, loaded_sr, hop_ms=10.0)
            valleys = detect_silence_valleys(env, hop_ms=10.0, min_pause_ms=160.0)
            self.assertGreaterEqual(len(valleys), 1)
            self.assertAlmostEqual(valleys[0].center_ms, 2060.0, delta=30.0)

            scenes = [
                {"id": "Scene01", "startMs": 0, "endMs": 1950, "transition": "cut"},
                {"id": "Scene02", "startMs": 1950, "endMs": 4000, "transition": "whip_pan"},
            ]
            words = [
                {"scene_id": "Scene01", "word": "كلمة", "start_ms": 100, "end_ms": 1850},
                {"scene_id": "Scene02", "word": "أخرى", "start_ms": 2250, "end_ms": 3850},
            ]
            snapped, report = snap_cuts_to_prosody(
                scenes, words, fps=60, duration_in_frames=240, audio_path=wav_p
            )
            self.assertTrue(report.contiguous)
            self.assertEqual(snapped[0]["startFrame"], 0)
            self.assertEqual(snapped[0]["endFrame"], snapped[1]["startFrame"])
            self.assertEqual(snapped[1]["endFrame"], 240)
            self.assertEqual(report.snapped_cuts[0].snap_source, "silence_valley")
            # J-cut anticipation: 4-6 frames before whip_pan cut
            self.assertEqual(len(report.j_cuts), 1)
            jc = report.j_cuts[0]
            self.assertTrue(4 <= jc.cut_frame - jc.sfx_trigger_frame <= 6)

    def test_module3_flux2_ladder_failover_and_broll_reranker(self) -> None:
        png = _make_png_bytes()
        calls: list[str] = []

        def fake_post_429(url, _hdrs, _body, _timeout):
            calls.append(url)
            if "flux-2-klein-4b" in url:
                return 429, {"content-type": "application/json"}, b'{"error":"quota"}'
            b64 = base64.b64encode(png).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        data, used_model = asset_guard.generate_cloudflare_flux_with_ladder(
            "brass balance scale on table",
            visual_mode="editorial_scene_full",
            account_id="acct",
            api_token="tok",
            http_post=fake_post_429,
            sleep_fn=lambda _s: None,
        )
        self.assertIsNotNone(data)
        self.assertEqual(used_model, asset_guard.CLOUDFLARE_FLUX_FALLBACK_MODEL)
        self.assertTrue(any("flux-2-klein-4b" in u for u in calls))
        self.assertTrue(any("flux-1-schnell" in u for u in calls))

        # Multipart decode check
        multipart_body = b"--abc\r\nContent-Type: image/png\r\n\r\n" + png + b"\r\n--abc--\r\n"
        decoded_mp = asset_guard._decode_cloudflare_flux_image_bytes(
            {"content-type": "multipart/form-data; boundary=abc"}, multipart_body
        )
        self.assertEqual(decoded_mp, png)

        # Multi-candidate B-roll reranker rejects forest on workplace beat and falls back cleanly
        def fake_pixabay_json(_url, _hdrs, _timeout):
            return {
                "hits": [
                    {
                        "id": 101,
                        "tags": "forest trees woodland green nature",
                        "duration": 10,
                        "videos": {"large": {"url": "https://cdn.example/forest.mp4", "width": 1920, "height": 1080, "size": 5_000_000, "thumbnail": ""}},
                    }
                ]
            }

        winner, diag = asset_guard.fetch_and_rerank_pixabay_broll(
            "office meeting confrontation",
            tags_5d={"scene_setting": "modern office desk", "core_action": "signing contract", "shot_evidence": "hands pen paper"},
            api_key="px-key",
            http_get_json=fake_pixabay_json,
        )
        self.assertIsNone(winner)
        self.assertEqual(diag["fallback"], "editorial_scene_full")

    def test_module3_lab_harmonizer_vignette_saliency_dhash_and_cutout_reject(self) -> None:
        # Harsh bright cyan image should shift measurably closer to Athar's warm dark LAB profile
        harsh_cyan = np.full((256, 256, 3), (30, 235, 245), dtype=np.uint8)
        harsh_cyan[80:180, 80:180] = (10, 190, 235)
        harmonized = reinhard_color_transfer_lab(harsh_cyan, target_profile=ATHAR_MASTER_LAB_PROFILE, blend=0.55)
        lab_before = rgb_to_lab(harsh_cyan).mean(axis=(0, 1))
        lab_after = rgb_to_lab(harmonized).mean(axis=(0, 1))
        target_vec = np.array([ATHAR_MASTER_LAB_PROFILE.l_mean, ATHAR_MASTER_LAB_PROFILE.a_mean, ATHAR_MASTER_LAB_PROFILE.b_mean])
        self.assertLess(np.linalg.norm(lab_after - target_vec), np.linalg.norm(lab_before - target_vec))

        # Off-center salient bright high-edge object -> focal_x pushed right of 0.5!
        offcenter = np.full((256, 256, 3), (14, 16, 20), dtype=np.uint8)
        im_off = Image.fromarray(offcenter, mode="RGB")
        draw_off = ImageDraw.Draw(im_off)
        draw_off.rectangle((165, 90, 235, 165), fill=(240, 200, 90), outline=(255, 255, 255), width=4)
        fx, fy = compute_sobel_saliency_focal_point(im_off)
        self.assertGreater(fx, 0.56)
        self.assertTrue(0.25 <= fx <= 0.75 and 0.25 <= fy <= 0.75)

        # dHash near-duplicate detection (hamming <= 10)
        h1 = compute_dhash(im_off)
        im_off_near = Image.fromarray(np.clip(np.asarray(im_off, dtype=np.int16) + 2, 0, 255).astype(np.uint8), mode="RGB")
        h2 = compute_dhash(im_off_near)
        self.assertLessEqual(dhash_hamming_distance(h1, h2), 10)
        self.assertTrue(is_dhash_duplicate(h2, [h1], max_distance=10))

        with tempfile.TemporaryDirectory() as td:
            src_ed = Path(td) / "ed.png"
            im_off.save(src_ed)
            info = harmonize_editorial_scene(src_ed, src_ed, seed=1)
            self.assertIn("dhash_hex", info)

            vig_p = generate_static_vignette_overlay(Path(td) / "vig.png", width=240, height=420)
            self.assertTrue(vig_p.is_file())
            with Image.open(vig_p) as vim:
                self.assertEqual(vim.mode, "RGBA")

            # White-box rectangular image MUST be rejected by cutout_processor!
            white_box = np.full((256, 256, 3), (200, 140, 90), dtype=np.uint8)
            white_box_p = Path(td) / "white_box.png"
            Image.fromarray(white_box, mode="RGB").save(white_box_p)
            with self.assertRaises(CutoutSanityError):
                extract_paper_cutout(white_box_p, Path(td) / "out_cut.png")

    def test_module4_global_local_vision_critic_repair_and_timeout_failsafe(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            out = Path(td) / "out"
            img_dir = pub / "assets" / "demo"
            img_dir.mkdir(parents=True)
            p1 = img_dir / "s1.png"
            p2 = img_dir / "s2.png"
            p1.write_bytes(_make_png_bytes(rgb=(40, 45, 55)))
            p2.write_bytes(_make_png_bytes(rgb=(100, 60, 40)))

            scenes = [
                {"id": "Scene01", "visual_mode": "editorial_scene_full", "camera_framing": "wide", "display_text": "أول جملة", "media_url": "assets/demo/s1.png"},
                {"id": "Scene02", "visual_mode": "broll_video", "camera_framing": "close", "display_text": "ثاني جملة", "media_url": "assets/demo/s2.png"},
            ]
            sheet = render_vision_audit_contact_sheet(scenes, public_dir=pub, out_path=out / "sheet.jpg")
            self.assertTrue(sheet.is_file())

            call_count = 0

            def fake_vision(_bytes, _prompt):
                nonlocal call_count
                call_count += 1
                if call_count == 1:
                    return {
                        "global_audit": {"global_cohesion_score": 6.5, "hook_impact_score": 8.0, "style_harmony_note": "beat 2 off-topic", "monotonous_runs": [], "flagged_beats": [2]},
                        "beats": [
                            {"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 9, "aesthetic_integration": 9, "artifact_free": 9, "is_duplicate": False, "repair_action": "keep"},
                            {"beat_index": 2, "beat_id": "Scene02", "semantic_alignment": 3, "aesthetic_integration": 5, "artifact_free": 8, "is_duplicate": False, "repair_action": "replace_broll_with_editorial_scene", "rewritten_prompt": "tense negotiation table tungsten lamp"},
                        ],
                    }
                return {
                    "global_audit": {"global_cohesion_score": 9.0, "hook_impact_score": 9.0, "style_harmony_note": "cohesive", "monotonous_runs": [], "flagged_beats": []},
                    "beats": [
                        {"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 9, "aesthetic_integration": 9, "artifact_free": 9, "is_duplicate": False, "repair_action": "keep"},
                        {"beat_index": 2, "beat_id": "Scene02", "semantic_alignment": 9, "aesthetic_integration": 9, "artifact_free": 9, "is_duplicate": False, "repair_action": "keep"},
                    ],
                }

            def fake_regen(sc, action, prompt):
                self.assertEqual(action, "replace_broll_with_editorial_scene")
                new_p = img_dir / "s2_repaired.png"
                new_p.write_bytes(_make_png_bytes(rgb=(30, 32, 38)))
                return {**sc, "visual_mode": "editorial_scene_full", "media_url": "assets/demo/s2_repaired.png", "literal_prop_prompt": prompt}

            trace_p = out / "demo-director-trace.json"
            res = run_global_local_vision_critic(
                scenes,
                slug="demo",
                public_dir=pub,
                out_dir=out,
                trace_path=trace_p,
                max_repair_passes=2,
                vision_caller=fake_vision,
                regenerate_fn=fake_regen,
            )
            self.assertTrue(res.passed)
            self.assertEqual(res.repair_passes_used, 1)
            self.assertEqual(scenes[1]["visual_mode"], "editorial_scene_full")
            self.assertTrue(trace_p.is_file())
            trace_json = json.loads(trace_p.read_text(encoding="utf-8"))
            self.assertEqual(trace_json["global_cohesion_score"], 9.0)

            # Fail-safe on timeout
            def timeout_vision(_b, _p):
                raise TimeoutError("simulated 35s timeout")

            res_to = run_global_local_vision_critic(
                scenes,
                slug="demo-timeout",
                public_dir=pub,
                out_dir=out,
                vision_caller=timeout_vision,
            )
            self.assertTrue(res_to.passed)
            self.assertTrue(res_to.fallback_used)

    def test_fix1_resolve_scene_flux_prompt_from_5d_tags_only(self) -> None:
        scene_5d_only = {
            "id": "Scene02",
            "visual_mode": "editorial_scene_full",
            "literal_prop_prompt": "",
            "tags_5d": {
                "literal_subject": "folded linen contract with wax seal",
                "scene_setting": "dimly lit oak boardroom table",
                "core_action": "two executives pausing before signing",
                "shot_evidence": "overhead tungsten beam across folded paper",
            },
        }
        resolved = asset_guard.resolve_scene_flux_prompt(scene_5d_only)
        self.assertGreater(len(resolved), 20)
        self.assertIn("contract", resolved.lower())
        self.assertIn("boardroom", resolved.lower())
        self.assertIn("signing", resolved.lower())

        # Also verify trace_to_script_scenes populates BOTH literal_prop_prompt & flux_prompt + broll_query
        pass1 = {
            "title": "فخ التفاوض الصامت",
            "thesis": "لا تكشف أوراقك مبكراً",
            "beats": [
                {"beat_id": "Scene01", "display_text": "الصمت يربك خصمك قبل توقيع العقد", "tts_text": "الصمت يربك خصمك قبل توقيع العقد", "estimated_duration_sec": 3.0, "narrative_role": "hook"}
            ],
        }
        pass2 = {
            "visual_bible": {
                "world_title": "غرفة التفاوض",
                "world_setting": "quiet executive negotiation table",
                "illustration_texture": "dark editorial ink realism",
                "lighting_mood": "warm tungsten key light",
                "motif_family": ["contract"],
            },
            "directed_beats": [
                {
                    "beat_id": "Scene01",
                    "visual_mode": "editorial_scene_full",
                    "scene_setting": "quiet negotiation table",
                    "core_action": "executive holding unsigned paper",
                    "shot_evidence": "close hands resting beside contract",
                    "positive_prompt": "",
                    "broll_query": "",
                }
            ],
        }
        from engine.editorial.visual_director import trace_to_script_scenes

        trace = run_two_pass_visual_director(
            "فخ التفاوض",
            slug="tx-test",
            platform="tiktok",
            pass1_override=pass1,
            pass2_override=pass2,
        )
        emitted_scenes = trace_to_script_scenes(trace)
        self.assertGreater(len(emitted_scenes[0]["literal_prop_prompt"]), 20)
        self.assertEqual(emitted_scenes[0]["flux_prompt"], emitted_scenes[0]["literal_prop_prompt"])
        self.assertTrue(len(emitted_scenes[0]["broll_query"].split()) >= 2)

    def test_fix2_arabic_only_split_short_beat_synthesizes_prompt_via_gemini(self) -> None:
        png = _make_png_bytes(width=320, height=320, rgb=(45, 52, 64))
        captured_flux_prompts: list[str] = []
        synth_calls: list[dict] = []

        def fake_gemini(**kwargs):
            synth_calls.append(kwargs)
            self.assertEqual(kwargs.get("models"), asset_guard.SYNTH_PROMPT_MODELS)
            self.assertEqual(kwargs.get("timeout_sec"), 15.0)
            return {
                "editorial_scene_prompt": "tense executive sliding unsigned folded contract across dimly lit walnut conference table"
            }

        def fake_flux_post(_url, hdrs, body, _timeout):
            captured_flux_prompts.append(_extract_prompt_from_flux_request(hdrs, body))
            b64 = base64.b64encode(png).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        arabic_only_scene = {
            "id": "Scene03",
            "visual_mode": "cutout_prop",
            "display_text": "في اللحظة التي تبتسم فيها وتوافق، تخسر قوة التفاوض فوراً.",
            "literal_prop_prompt": "",
            "flux_prompt": "",
            "broll_query": "",
        }
        script = {
            "slug": "athar-tt-synth",
            "platform": "tiktok",
            "visual_bible": {
                "world_setting": "modern executive boardroom",
                "illustration_texture": "dark archival editorial realism",
                "lighting_mood": "warm tungsten side light",
            },
            "scenes": [arabic_only_scene],
        }
        with tempfile.TemporaryDirectory() as td:
            audit = asset_guard.source_episode_visual_assets(
                script,
                output_dir=Path(td) / "assets",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                gemini_api_key="gem-key",
                http_post=fake_flux_post,
                prompt_synthesizer=fake_gemini,
                sleep_fn=lambda _s: None,
            )
            self.assertEqual(len(synth_calls), 1)
            self.assertEqual(len(captured_flux_prompts), 1)
            self.assertIn("contract", captured_flux_prompts[0].lower())
            self.assertEqual(audit["flux_scenes"], 1)
            self.assertEqual(audit["empty_scenes"], 0)
            self.assertEqual(arabic_only_scene["visual_mode"], "editorial_scene_full")
            self.assertTrue(arabic_only_scene.get("visual_prompt_synthesized"))
            self.assertTrue(arabic_only_scene.get("media_url"))

    def test_fix3_broll_zero_pixabay_hits_converts_to_editorial_scene_full_with_prompt(self) -> None:
        png = _make_png_bytes(width=320, height=320, rgb=(50, 42, 36))
        captured_flux_prompts: list[str] = []

        def fake_pixabay_empty(_url, _hdrs, _timeout):
            return {"hits": []}

        def fake_flux_post(_url, hdrs, body, _timeout):
            captured_flux_prompts.append(_extract_prompt_from_flux_request(hdrs, body))
            b64 = base64.b64encode(png).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        broll_scene = {
            "id": "Scene07",
            "visual_mode": "broll_video",
            "display_text": "المشاهدون ينسحبون بصمت عندما يتأخر القرار.",
            "literal_prop_prompt": "",
            "broll_query": "empty wooden negotiation room dusk",
        }
        script = {
            "slug": "athar-tt-broll-fb",
            "platform": "tiktok",
            "scenes": [broll_scene],
        }
        with tempfile.TemporaryDirectory() as td:
            audit = asset_guard.source_episode_visual_assets(
                script,
                output_dir=Path(td) / "assets",
                pixabay_api_key="px-key",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                http_get_json=fake_pixabay_empty,
                http_post=fake_flux_post,
                sleep_fn=lambda _s: None,
            )
            self.assertEqual(audit["pixabay_videos"], 0)
            self.assertEqual(audit["flux_scenes"], 1)
            self.assertEqual(audit["empty_scenes"], 0)
            self.assertEqual(broll_scene["visual_mode"], "editorial_scene_full")
            self.assertEqual(len(captured_flux_prompts), 1)
            self.assertIn("negotiation room", captured_flux_prompts[0].lower())
            self.assertTrue(broll_scene.get("media_url"))

        # Also verify archival_doc scene is handled in STEP2_COLLAGE_MODES without overwriting archival_doc mode
        self.assertIn("archival_doc", asset_guard.STEP2_COLLAGE_MODES)
        doc_scene = {
            "id": "Scene04",
            "visual_mode": "archival_doc",
            "display_text": "هذه القاعدة تحكم كل قرار يومي.",
            "literal_prop_prompt": "",
            "tags_5d": {
                "scene_setting": "archive reading room oak table",
                "core_action": "open ledger document under warm lamp",
                "shot_evidence": "creased cream paper page detail",
            },
        }
        with tempfile.TemporaryDirectory() as td:
            audit_doc = asset_guard.source_episode_visual_assets(
                {"slug": "athar-tt-doc", "platform": "tiktok", "scenes": [doc_scene]},
                output_dir=Path(td) / "assets",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                http_post=fake_flux_post,
                sleep_fn=lambda _s: None,
            )
            self.assertEqual(audit_doc["empty_scenes"], 0)
            self.assertEqual(doc_scene["visual_mode"], "archival_doc")
            self.assertTrue(doc_scene.get("media_url"))
            self.assertTrue(doc_scene.get("bg_blur_url"))

    def test_ci_live_fix1_scene01_hallucinated_assets_and_non_empty_prompt(self) -> None:
        scene01 = {
            "id": "Scene01",
            "visual_mode": "cutout_prop",
            "display_text": "يقف الناس في طابور طويل أمام المبنى دون أن يسأل أحد لماذا.",
            "literal_prop_prompt": "",
            "flux_prompt": "",
            "assets": ["street-queue-scene.png", {"filename": "joining-queue.png", "prompt": ""}],
            "tags_5d": {
                "literal_subject": "long morning queue outside concrete office entrance",
                "scene_setting": "overcast city sidewalk beside glass doors",
                "core_action": "commuters waiting patiently in single file",
                "shot_evidence": "overhead street shadows along waiting line",
            },
        }
        removed = cloud_director._strip_hallucinated_local_asset_refs(
            scene01, "athar-tt-live", Path("public")
        )
        self.assertEqual(removed, 2)
        self.assertEqual(scene01["assets"], [])

        # Resolves strictly from 5D tags (NEVER prompt_len=0!)
        resolved = asset_guard.resolve_scene_flux_prompt(scene01)
        self.assertGreater(len(resolved), 20)
        self.assertIn("queue", resolved.lower())

        # Scene01 with ZERO English fields still synthesizes via Gemini (no canned props!)
        scene01_ar_only = {
            "id": "Scene01",
            "visual_mode": "cutout_prop",
            "display_text": "لماذا يقف الجميع في نفس الطابور دون تفكير؟",
            "literal_prop_prompt": "",
            "assets": ["street-queue-scene.png"],
        }
        cloud_director._strip_hallucinated_local_asset_refs(scene01_ar_only, "athar-tt-live", Path("public"))
        synth_p, was_synth = asset_guard.ensure_non_empty_scene_flux_prompt(
            scene01_ar_only,
            gemini_api_key="gem-key",
            prompt_synthesizer=lambda **_kw: {
                "editorial_scene_prompt": "long row of commuters standing silently outside glass entrance under tungsten streetlamp"
            },
        )
        self.assertTrue(was_synth)
        self.assertGreater(len(synth_p), 20)
        self.assertEqual(scene01_ar_only["flux_prompt"], synth_p)

        # verify_render_assets also resolves Scene01 prompt cleanly before re-sourcing
        seen_prompts: list[str] = []
        call_colors = [(58, 72, 92), (165, 118, 52), (48, 88, 70)]

        def fake_post(_url, hdrs, body, _timeout):
            seen_prompts.append(_extract_prompt_from_flux_request(hdrs, body))
            idx_c = len(seen_prompts) - 1
            col = call_colors[idx_c % len(call_colors)]
            # First call returns cutout-friendly white-bg shape; subsequent calls return distinct editorial scenes
            if idx_c == 0:
                im_c = Image.new("RGB", (512, 512), (255, 255, 255))
                dr_c = ImageDraw.Draw(im_c)
                dr_c.ellipse((110, 110, 402, 402), fill=col, outline=(30, 26, 20), width=8)
                dr_c.rectangle((210, 210, 302, 302), fill=(235, 212, 165))
                buf_c = io.BytesIO()
                im_c.save(buf_c, format="PNG")
                img_b = buf_c.getvalue()
            else:
                img_b = _make_png_bytes(width=512, height=512, rgb=col)
            b64 = base64.b64encode(img_b).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        import verify_render_assets

        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            script = {
                "slug": "athar-tt-repair",
                "platform": "tiktok",
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "cutout_prop",
                        "display_text": "الجميع يقلد الشخص الأول في الطابور.",
                        "literal_prop_prompt": "",
                        "tags_5d": {
                            "scene_setting": "dim city sidewalk beside glass doors",
                            "core_action": "people forming a straight waiting line",
                        },
                    }
                ],
            }
            with mock.patch("engine.media.asset_guard._default_http_post_raw", side_effect=fake_post), mock.patch.dict(
                "os.environ", {"CLOUDFLARE_ACCOUNT_ID": "acct", "CLOUDFLARE_API_TOKEN": "tok"}, clear=False
            ):
                ok, _res, errs = verify_render_assets.verify_script_assets(
                    script,
                    public_dir=pub,
                    auto_repair=True,
                    allow_network_repair=True,
                    strict=True,
                )
            self.assertTrue(ok, f"Unexpected errors: {errs}")
            self.assertTrue(seen_prompts and len(seen_prompts[0]) > 20)

    def test_ci_live_fix2_media_verify_accepts_1024_flux_and_cutouts_and_upscales_hd(self) -> None:
        from engine.guards import asset_guard as guards_ag
        from engine.guards.asset_guard import validate_scene_asset

        face_patch = (
            mock.patch.object(guards_ag, "_detect_faces_and_eyes_cv2", return_value=([], [], "mock_no_cv2"))
            if not guards_ag.HAS_CV2
            else mock.MagicMock()
        )
        with tempfile.TemporaryDirectory() as td, (face_patch if not guards_ag.HAS_CV2 else mock.patch.dict("os.environ", {})):
            root = Path(td)
            # 1) 1024x1024 valid Flux editorial scene MUST pass validate_scene_asset (never downgraded!)
            arr = np.full((1024, 1024, 3), 50, dtype=np.uint8)
            arr[:, 512:] = 195
            flux_p = root / "Scene02_scene.png"
            Image.fromarray(arr, mode="RGB").save(flux_p)
            sc_flux = {
                "id": "Scene02",
                "visual_mode": "editorial_scene_full",
                "source_provider": "cloudflare_flux_scene",
                "mediaPath": str(flux_p),
                "displayText": "مشهد تجريبي واضح",
            }
            res_flux = validate_scene_asset(sc_flux, scene_index=1, base_dir=root)
            self.assertTrue(res_flux.passed, res_flux.reason)
            self.assertEqual(sc_flux["mediaPath"], str(flux_p))
            self.assertNotEqual(sc_flux.get("technique_id"), "clean_typography")

            # 2) Tightly cropped 320x320 transparent cutout MUST pass validate_scene_asset!
            cut_im = Image.new("RGBA", (320, 320), (0, 0, 0, 0))
            cut_draw = ImageDraw.Draw(cut_im)
            cut_draw.ellipse((48, 48, 272, 272), fill=(210, 165, 65, 255))
            cut_p = root / "Scene03_prop_cutout.png"
            cut_im.save(cut_p, format="PNG")
            sc_cut = {
                "id": "Scene03",
                "visual_mode": "integrated_cutout",
                "cutout_url": str(cut_p),
                "mediaPath": str(cut_p),
                "displayText": "مجسم مقصوص شفاف",
            }
            res_cut = validate_scene_asset(sc_cut, scene_index=2, base_dir=root)
            self.assertTrue(res_cut.passed, res_cut.reason)
            self.assertEqual(sc_cut["mediaPath"], str(cut_p))

            # 3) harmonize_editorial_scene cleanly Lanczos-upscales 1024x1024 -> exact 1080x1920 vertical FHD
            info_v = harmonize_editorial_scene(flux_p, root / "ed_v.png", target_size=(1080, 1920), seed=3)
            with Image.open(info_v["output_path"]) as im_v:
                self.assertEqual(im_v.size, (1080, 1920))
            self.assertGreaterEqual(info_v["width"], 1080)

            info_h = harmonize_editorial_scene(flux_p, root / "ed_h.png", target_size=(1920, 1080), seed=4)
            with Image.open(info_h["output_path"]) as im_h:
                self.assertEqual(im_h.size, (1920, 1080))

    def test_ci_live_fix3_flux2_multipart_form_data_body_logging_and_schnell_failover(self) -> None:
        png = _make_png_bytes(width=512, height=512)
        requests_seen: list[tuple[str, dict[str, str], bytes]] = []

        def fake_post(url, hdrs, body, _timeout):
            requests_seen.append((url, dict(hdrs), body))
            if "flux-2-klein-4b" in url:
                return (
                    400,
                    {"content-type": "application/json"},
                    b'{"errors":[{"code":5006,"message":"simulated multipart schema detail"}]}',
                )
            b64 = base64.b64encode(png).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        with self.assertLogs(asset_guard._LOGGER, level="WARNING") as cm:
            out_bytes, used_model = asset_guard.generate_cloudflare_flux_with_ladder(
                "row of commuters waiting outside concrete entrance\x07\x00",
                visual_mode="editorial_scene_full",
                orientation="portrait",
                steps=99,  # must clamp to 8 on flux-1-schnell!
                account_id="acct",
                api_token="tok",
                http_post=fake_post,
                sleep_fn=lambda _s: None,
            )

        self.assertIsNotNone(out_bytes)
        self.assertEqual(used_model, asset_guard.CLOUDFLARE_FLUX_FALLBACK_MODEL)
        self.assertEqual(len(requests_seen), 2)

        # Verify FLUX.2 request used multipart/form-data (NOT application/json, NO num_steps, NO steps)
        f2_url, f2_hdrs, f2_body = requests_seen[0]
        self.assertIn("flux-2-klein-4b", f2_url)
        self.assertTrue(f2_hdrs["Content-Type"].startswith("multipart/form-data; boundary="))
        self.assertIn(b'name="prompt"', f2_body)
        self.assertIn(b'name="width"\r\n\r\n768', f2_body)
        self.assertIn(b'name="height"\r\n\r\n1344', f2_body)
        self.assertNotIn(b'name="num_steps"', f2_body)
        self.assertNotIn(b'name="steps"', f2_body)

        # Verify HTTP 400 body snippet was logged transparently
        joined_logs = "\n".join(cm.output)
        self.assertIn("body=", joined_logs)
        self.assertIn("simulated multipart schema detail", joined_logs)

        # Verify FLUX.1 Schnell failover uses application/json, num_steps=8 (NOT steps),
        # STRICTLY omits width/height (code 5006 fix), and center-crops square 1024x1024 -> 576x1024 -> 1080x1920!
        f1_url, f1_hdrs, f1_body = requests_seen[1]
        self.assertIn("flux-1-schnell", f1_url)
        self.assertEqual(f1_hdrs["Content-Type"], "application/json")
        f1_payload = json.loads(f1_body.decode("utf-8"))
        self.assertNotIn("width", f1_payload)
        self.assertNotIn("height", f1_payload)
        self.assertEqual(f1_payload["num_steps"], 8)
        self.assertNotIn("steps", f1_payload)
        self.assertNotIn("\x07", f1_payload["prompt"])
        self.assertNotIn("\x00", f1_payload["prompt"])
        self.assertLessEqual(len(f1_payload["prompt"]), 1800)

    def test_ci_live_fix4_vision_critic_runs_in_tiktok_viral_draft_mode(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            script_p = root / "script.json"
            timings_p = root / "timings.json"
            props_p = root / "props.json"
            script_data = {
                "slug": "athar-tt-vc-draft",
                "platform": "tiktok",
                "production_mode": "tiktok_viral",
                "fast_test_45s": True,
                "title": "فخ الطابور الصامت",
                "scenes": [
                    {
                        "id": "Scene01",
                        "display_text": "لماذا ينتظر الجميع دون سؤال؟",
                        "displayText": "لماذا ينتظر الجميع دون سؤال؟",
                        "visual_mode": "editorial_scene_full",
                        "camera_framing": "wide",
                        "estimatedDurationSec": 3.0,
                    }
                ],
            }
            script_p.write_text(json.dumps(script_data, ensure_ascii=False), encoding="utf-8")
            timings_p.write_text(
                json.dumps({"totalDurationSec": 3.0, "scenes": [{"sceneId": "Scene01", "startMs": 0, "endMs": 3000}]}),
                encoding="utf-8",
            )
            fake_vc_res = mock.Mock()
            fake_vc_res.to_dict.return_value = {"passed": True, "fallback_used": False, "beat_verdicts": []}

            with mock.patch("cloud_director.run_global_local_vision_critic", return_value=fake_vc_res) as vc_mock, mock.patch(
                "cloud_director.write_episode_workspace"
            ), mock.patch(
                "cloud_director.fetch_studio_settings_from_supabase", return_value={}
            ), mock.patch(
                "cloud_director.write_director_trace"
            ), mock.patch(
                "media_fetcher.verify_and_sanitize_script_assets"
            ):
                cloud_director.write_remotion_props(
                    "athar-tt-vc-draft",
                    script_p,
                    timings_p,
                    props_p,
                    skip_asset_sourcing=True,
                    skip_critic_council=True,  # exactly how draft_tiktok_viral invokes it!
                )
            vc_mock.assert_called_once()
            saved_script = json.loads(script_p.read_text(encoding="utf-8"))
            self.assertIn("vision_critic_report", saved_script)

    def test_ci_resilience_1_no_deprecated_25_flash_and_full_ladder_failover(self) -> None:
        from engine.core.gemini_models import (
            DEFAULT_FALLBACK_GEMINI_MODELS,
            FAST_HIGH_QUOTA_MODELS,
            UTILITY_GEMINI_MODELS,
            VISION_GEMINI_MODELS,
            _DISCOVERED_MODELS_CACHE,
            _RAW_LIST_MODELS_CACHE,
            discover_gemini_models,
        )
        from engine.media.scene_vision_critic import _default_multimodal_caller
        from track_b.llm_client import GEMINI_MODELS as TRACK_B_MODELS
        from track_b.visual_media_matcher import DEFAULT_GEMINI_VISION_MODEL

        for label, ladder in (
            ("DEFAULT_FALLBACK_GEMINI_MODELS", DEFAULT_FALLBACK_GEMINI_MODELS),
            ("FAST_HIGH_QUOTA_MODELS", FAST_HIGH_QUOTA_MODELS),
            ("UTILITY_GEMINI_MODELS", UTILITY_GEMINI_MODELS),
            ("VISION_GEMINI_MODELS", VISION_GEMINI_MODELS),
            ("SYNTH_PROMPT_MODELS", asset_guard.SYNTH_PROMPT_MODELS),
            ("TRACK_B_GEMINI_MODELS", TRACK_B_MODELS),
        ):
            self.assertNotIn("gemini-2.5-flash", ladder, f"Deprecated gemini-2.5-flash still present in {label}")
        self.assertNotEqual(DEFAULT_GEMINI_VISION_MODEL, "gemini-2.5-flash")
        self.assertIn("gemini-3.5-flash-lite", DEFAULT_FALLBACK_GEMINI_MODELS)
        self.assertIn("gemma-4-31b-it", DEFAULT_FALLBACK_GEMINI_MODELS)
        self.assertIn("gemini-2.5-flash-lite", DEFAULT_FALLBACK_GEMINI_MODELS)

        list_calls = 0
        list_payload = {
            "models": [
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-helium", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-4-helium", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.7-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.6-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.1-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-flash-latest", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-flash-lite-latest", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemma-4-31b-it", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        class _FakeResp:
            def __init__(self, obj: dict) -> None:
                self._b = json.dumps(obj).encode("utf-8")

            def read(self) -> bytes:
                return self._b

            def __enter__(self):
                return self

            def __exit__(self, *_a):
                return False

        import urllib.error

        seen_synth: list[str] = []
        seen_vision: list[str] = []

        def fake_urlopen(req, timeout=30):
            nonlocal list_calls
            url = req.full_url
            if "/v1beta/models?" in url:
                list_calls += 1
                return _FakeResp(list_payload)
            model_id = url.split("/models/", 1)[1].split(":", 1)[0]
            if model_id in {"gemini-helium", "gemini-4-helium", "gemini-3.8-flash"}:
                raise urllib.error.HTTPError(url, 429, "Too Many Requests", None, io.BytesIO(b'{"error":"burst"}'))
            if model_id == "gemini-3.7-flash":
                raise urllib.error.HTTPError(url, 503, "Unavailable", None, io.BytesIO(b'{"error":"busy"}'))
            req_body = req.data.decode("utf-8")
            if "inline_data" in req_body:
                seen_vision.append(model_id)
                if model_id == "gemini-3.6-flash":
                    return _FakeResp(
                        {
                            "candidates": [
                                {
                                    "content": {
                                        "parts": [{"text": '{"global_audit": {"global_cohesion_score": 8.5, "hook_impact_score": 8.5}, "beats": []}'}]
                                    }
                                }
                            ]
                        }
                    )
            else:
                seen_synth.append(model_id)
                if model_id == "gemini-3.5-flash-lite":
                    return _FakeResp(
                        {
                            "candidates": [
                                {
                                    "content": {
                                        "parts": [{"text": '{"editorial_scene_prompt": "hands resting over unsigned contract on dark oak table"}'}]
                                    }
                                }
                            ]
                        }
                    )
            raise urllib.error.HTTPError(url, 503, "Unavailable", None, io.BytesIO(b'{"error":"busy"}'))

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen), mock.patch("engine.core.gemini_models.time.sleep"):
            # Discover ONCE and verify disk cache avoids redundant ListModels even if in-process cache clears
            disc1 = discover_gemini_models("ci-resilience-key")
            _DISCOVERED_MODELS_CACHE.clear()
            _RAW_LIST_MODELS_CACHE.clear()
            disc2 = discover_gemini_models("ci-resilience-key")
            self.assertEqual(list_calls, 1)
            self.assertNotIn("gemini-2.5-flash", disc1)
            self.assertEqual(disc1, disc2)

            # prompt-synth hits utility tier directly -> succeeds on gemini-3.5-flash-lite!
            synthed = asset_guard.synthesize_flux_prompt_from_arabic_beat(
                {"id": "Scene09", "display_text": "في اللحظة التي تتردد فيها يتخذ غيرك القرار."},
                gemini_api_key="ci-resilience-key",
            )
            self.assertIn("contract", synthed.lower())
            self.assertEqual(seen_synth[0], "gemini-3.5-flash-lite")

            # vision-critic rotates past 429/503 helium/3.8/3.7 -> succeeds seamlessly on gemini-3.6-flash!
            vc_payload = _default_multimodal_caller(b"fake-jpg", "audit sheet", "ci-resilience-key")
            self.assertEqual(vc_payload["global_audit"]["global_cohesion_score"], 8.5)
            self.assertEqual(seen_vision[0], "gemini-3.6-flash")
            # Still only ONE ListModels call across the entire flow!
            self.assertEqual(list_calls, 1)

    def test_ci_resilience_2_batched_prompt_synth_and_zero_api_safety_net(self) -> None:
        png = _make_png_bytes(width=320, height=320, rgb=(56, 62, 74))
        batch_calls: list[dict] = []
        flux_prompts: list[str] = []

        def fake_batch_gemini(**kwargs):
            batch_calls.append(kwargs)
            return {
                "prompts": [
                    {"id": "Scene02", "editorial_scene_prompt": "quiet executive office corridor under warm amber light"},
                    {"id": "Scene07", "editorial_scene_prompt": "commuters standing in straight queue outside glass lobby"},
                    {"id": "Scene09", "editorial_scene_prompt": "hands folding unsigned contract paper beside tungsten lamp"},
                    {"id": "Scene12", "editorial_scene_prompt": "single retail price tag resting beneath gallery spotlight"},
                ]
            }

        def fake_flux_post(_url, hdrs, body, _timeout):
            flux_prompts.append(_extract_prompt_from_flux_request(hdrs, body))
            idx = len(flux_prompts)
            # Generate visually distinct non-chroma editorial mock images so dHash & luminance guards pass cleanly
            im = Image.new("RGB", (320, 320), (42 + (idx * 17) % 40, 38 + (idx * 11) % 35, 34 + (idx * 9) % 28))
            dr = ImageDraw.Draw(im)
            if idx % 4 == 1:
                for x in range(0, 320, 32):
                    dr.rectangle((x, 20, x + 16, 300), fill=(195, 152, 62))
            elif idx % 4 == 2:
                for y in range(0, 320, 40):
                    dr.rectangle((20, y, 300, y + 18), fill=(182, 58, 44))
            elif idx % 4 == 3:
                dr.polygon([(0, 320), (160, 20), (320, 320)], fill=(210, 170, 74))
                dr.rectangle((110, 180, 210, 290), fill=(26, 22, 18))
            else:
                for r in range(30, 150, 32):
                    dr.ellipse((160 - r, 160 - r, 160 + r, 160 + r), outline=(218, 180, 88), width=8)
                dr.line((0, 0, 320, 320), fill=(196, 52, 42), width=14)
            buf = io.BytesIO()
            im.save(buf, format="PNG")
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        scenes_batch = [
            {"id": sid, "visual_mode": "editorial_scene_full", "display_text": txt, "literal_prop_prompt": "", "flux_prompt": ""}
            for sid, txt in (
                ("Scene02", "عندما يلتزم الجميع الصمت في الاجتماع."),
                ("Scene07", "يقف الناس في طابور طويل دون سؤال."),
                ("Scene09", "في اللحظة التي تتردد فيها يتغير القرار."),
                ("Scene12", "انظر إلى السعر المكتوب أمامك أولاً."),
            )
        ]
        with tempfile.TemporaryDirectory() as td:
            audit = asset_guard.source_episode_visual_assets(
                {"slug": "athar-batch", "platform": "tiktok", "scenes": scenes_batch},
                output_dir=Path(td) / "assets",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                gemini_api_key="gem-key",
                http_post=fake_flux_post,
                prompt_synthesizer=fake_batch_gemini,
                sleep_fn=lambda _s: None,
            )
            self.assertEqual(len(batch_calls), 1, "Expected 1 single batched Gemini call, not 4 per-beat calls!")
            self.assertEqual(audit["empty_scenes"], 0)
            self.assertEqual(len(flux_prompts), 4)

        # 100% mocked Gemini outage -> deterministic zero-API safety net prevents prompt_len=0 and canned antique props!
        flux_prompts.clear()

        def failing_gemini(**_kwargs):
            raise RuntimeError("No live Gemini candidate models remain (all 12+ models down)")

        scenes_outage = [
            {"id": "Scene09", "visual_mode": "editorial_scene_full", "narrative_role": "twist", "display_text": "قرارك يُسرق في لحظة صمت داخل الاجتماع."},
            {"id": "Scene12", "visual_mode": "editorial_scene_full", "narrative_role": "resolution", "display_text": "السعر الأول يصنع مرجعاً خفياً في ذهنك."},
        ]
        with tempfile.TemporaryDirectory() as td:
            audit_outage = asset_guard.source_episode_visual_assets(
                {
                    "slug": "athar-outage",
                    "platform": "tiktok",
                    "visual_bible": {
                        "world_setting": "modern minimalist negotiation hall",
                        "illustration_texture": "dark editorial ink realism",
                        "lighting_mood": "warm tungsten key light",
                    },
                    "scenes": scenes_outage,
                },
                output_dir=Path(td) / "assets",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                gemini_api_key="gem-key",
                http_post=fake_flux_post,
                prompt_synthesizer=failing_gemini,
                sleep_fn=lambda _s: None,
            )
            self.assertEqual(audit_outage["empty_scenes"], 0)
            self.assertEqual(len(flux_prompts), 2)
            for p_sent in flux_prompts:
                self.assertGreater(len(p_sent), 30)
                for antique in ("compass", "pocket watch", "fountain pen", "inkwell", "magnifying glass", "typewriter"):
                    self.assertNotIn(antique, p_sent.lower())

    def test_ci_resilience_3_vision_critic_repairs_pass1_and_caps_per_pass(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            out = Path(td) / "out"
            img_dir = pub / "assets" / "capdemo"
            img_dir.mkdir(parents=True)
            scenes = []
            for i in range(6):
                p = img_dir / f"s{i+1}.png"
                p.write_bytes(_make_png_bytes(rgb=(40 + i * 10, 45, 55)))
                scenes.append(
                    {
                        "id": f"Scene{i+1:02d}",
                        "visual_mode": "editorial_scene_full",
                        "camera_framing": "wide",
                        "display_text": f"جملة {i+1}",
                        "media_url": f"assets/capdemo/s{i+1}.png",
                    }
                )

            scores = [6.5, 2.0, 5.0, 3.0, 6.0, 4.0]  # worst 4: beats 2, 4, 6, 3
            vision_calls = 0

            def fake_vision(_b, _p):
                nonlocal vision_calls
                vision_calls += 1
                if vision_calls == 1:
                    return {
                        "global_audit": {"global_cohesion_score": 4.2, "hook_impact_score": 5.0, "flagged_beats": [1, 2, 3, 4, 5, 6]},
                        "beats": [
                            {
                                "beat_index": idx + 1,
                                "beat_id": f"Scene{idx+1:02d}",
                                "semantic_alignment": sc_val,
                                "aesthetic_integration": sc_val,
                                "artifact_free": 8.0,
                                "is_duplicate": False,
                                "repair_action": "regenerate_editorial_scene",
                                "rewritten_prompt": f"clean documentary frame {idx+1}",
                            }
                            for idx, sc_val in enumerate(scores)
                        ],
                    }
                return {
                    "global_audit": {"global_cohesion_score": 8.8, "hook_impact_score": 8.5, "flagged_beats": []},
                    "beats": [
                        {
                            "beat_index": idx + 1,
                            "beat_id": f"Scene{idx+1:02d}",
                            "semantic_alignment": 9.0,
                            "aesthetic_integration": 9.0,
                            "artifact_free": 9.0,
                            "is_duplicate": False,
                            "repair_action": "keep",
                        }
                        for idx in range(6)
                    ],
                }

            repaired_ids: list[str] = []

            def fake_regen(sc, _action, prompt):
                repaired_ids.append(str(sc["id"]))
                dst = img_dir / f"{sc['id']}_rep.png"
                dst.write_bytes(_make_png_bytes(rgb=(32, 34, 42)))
                return {**sc, "media_url": f"assets/capdemo/{dst.name}", "literal_prop_prompt": prompt}

            res = run_global_local_vision_critic(
                scenes,
                slug="capdemo",
                public_dir=pub,
                out_dir=out,
                max_repair_passes=2,
                max_repairs_per_pass=4,
                vision_caller=fake_vision,
                regenerate_fn=fake_regen,
            )
            self.assertTrue(res.passed)
            self.assertEqual(res.repair_passes_used, 1)
            # Repaired strictly top 4 worst beats on Pass 1 (2, 4, 6, 3)!
            self.assertEqual(repaired_ids, ["Scene02", "Scene04", "Scene06", "Scene03"])

            # Without regenerate_fn, log MUST NOT falsely claim `(repair pass cap reached)`!
            buf_out = io.StringIO()
            with mock.patch("sys.stdout", buf_out):
                run_global_local_vision_critic(
                    scenes,
                    slug="capdemo-noreg",
                    public_dir=pub,
                    out_dir=out,
                    max_repair_passes=2,
                    vision_caller=lambda _b, _p: {
                        "global_audit": {"global_cohesion_score": 4.0, "hook_impact_score": 4.0, "flagged_beats": [1]},
                        "beats": [{"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 3, "aesthetic_integration": 3, "artifact_free": 3, "is_duplicate": False, "repair_action": "regenerate_editorial_scene"}],
                    },
                    regenerate_fn=None,
                )
            out_txt = buf_out.getvalue()
            self.assertNotIn("repair pass cap reached", out_txt)
            self.assertIn("no regenerate_fn provided", out_txt)

    def test_ci_resilience_4_arabic_hamza_alignment_and_eof_clamp(self) -> None:
        from engine.audio.word_aligner import align_audio_to_manifest
        import xtts_voice_engine

        display = "إنه يسرق قرارك الآن"
        whisper_tokens = [
            {"word": "انه", "start": 0.12, "end": 0.65, "probability": 0.98},
            {"word": "يسرق", "start": 0.70, "end": 1.35, "probability": 0.97},
            {"word": "قرارك", "start": 1.40, "end": 2.15, "probability": 0.99},
            # Simulate Whisper drifting past 35.677s audio EOF to 39.010s!
            {"word": "الان", "start": 35.10, "end": 39.010, "probability": 0.95},
        ]
        script = {
            "slug": "hamza-align",
            "platform": "tiktok",
            "fps": 60,
            "scenes": [
                {"id": "Scene01", "display_text": display, "displayText": display, "narration": display}
            ],
        }
        manifest = align_audio_to_manifest(
            script,
            duration_sec=35.677,
            whisper_transcriber=lambda _p, _m, _pr: whisper_tokens,
        )
        self.assertEqual(manifest["duration_sec"], 35.677)
        self.assertEqual(len(manifest["words"]), 4)
        # Hamzas preserved untouched in emitted display words AND every timestamp clamped <= 35.677s!
        self.assertEqual([w["word"] for w in manifest["words"]], ["إنه", "يسرق", "قرارك", "الآن"])
        self.assertTrue(all(w["probability"] is not None for w in manifest["words"]), "All 4 hamza/plain words must match 100%!")
        self.assertTrue(all(w["end"] <= 35.677 for w in manifest["words"]))
        self.assertEqual(manifest["words"][-1]["end"], 35.677)

        # Also verify xtts_voice_engine.build_timings_json matches 4/4 (100%) and clamps <= 35677ms
        source_words = [
            {"word": w["word"], "norm": xtts_voice_engine.normalize_arabic_token(w["word"]), "startMs": int(w["start"] * 1000), "endMs": int(w["end"] * 1000)}
            for w in whisper_tokens
        ]
        # Force drifted scene_windows to confirm global DP rescue kicks in cleanly too!
        timings = xtts_voice_engine.build_timings_json(
            slug="hamza-align",
            voice_label="Orus",
            voice_engine="gemini",
            fps=60,
            audio_duration_ms=35677,
            scenes=[
                {"id": "Scene01", "display_text": "إنه يسرق", "narration": "إنه يسرق"},
                {"id": "Scene02", "display_text": "قرارك الآن", "narration": "قرارك الآن"},
            ],
            scene_windows=[
                {"sceneId": "Scene01", "startMs": 0, "speechStartMs": 0, "speechEndMs": 300, "slotEndMs": 300},
                {"sceneId": "Scene02", "startMs": 300, "speechStartMs": 300, "speechEndMs": 35677, "slotEndMs": 35677},
            ],
            aligned_source_words=source_words,
        )
        self.assertFalse(timings["usedFallbackTimings"])
        self.assertTrue(all(w["endMs"] <= 35677 for w in timings["words"]))
        self.assertEqual([w["word"] for w in timings["words"]], ["إنه", "يسرق", "قرارك", "الآن"])

    def test_ci_resilience_5_flux2_code_3030_sanitizes_triggers_before_failover(self) -> None:
        png = _make_png_bytes(width=512, height=512)
        seen: list[tuple[str, str]] = []

        def fake_post(url, hdrs, body, _timeout):
            prompt_sent = _extract_prompt_from_flux_request(hdrs, body)
            model = "flux-2-klein-4b" if "flux-2-klein-4b" in url else "flux-1-schnell"
            seen.append((model, prompt_sent))
            if model == "flux-2-klein-4b":
                return (
                    400,
                    {"content-type": "application/json"},
                    b'{"errors":[{"code":3030,"message":"Your output has been flagged"}]}',
                )
            b64 = base64.b64encode(png).decode("ascii")
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64}}).encode("utf-8")

        raw_trigger_prompt = "dramatic steal theft trap weapon victim kill blood exploit dark scene"
        img_b, used_m = asset_guard.generate_cloudflare_flux_with_ladder(
            raw_trigger_prompt,
            visual_mode="editorial_scene_full",
            account_id="acct",
            api_token="tok",
            http_post=fake_post,
            sleep_fn=lambda _s: None,
        )
        self.assertIsNotNone(img_b)
        self.assertEqual(used_m, asset_guard.CLOUDFLARE_FLUX_FALLBACK_MODEL)
        # 1st attempt flux-2-klein-4b (3030) -> 2nd attempt flux-2-klein-4b sanitized (3030) -> 3rd flux-1-schnell sanitized (200)
        self.assertEqual([m for m, _ in seen], ["flux-2-klein-4b", "flux-2-klein-4b", "flux-1-schnell"])
        for _model, sanitized_p in seen[1:]:
            for bad_word in ("steal", "theft", "trap", "weapon", "victim", "kill", "blood", "exploit"):
                self.assertNotRegex(sanitized_p.lower(), rf"\b{bad_word}\b")

    def test_motion_engine_voice_rms_30fps_export(self) -> None:
        from engine.audio.prosody_cuts import apply_prosody_cuts_to_timings, downsample_rms_envelope_30fps

        sr = 8000
        dur_sec = 2.0
        t = np.arange(int(sr * dur_sec), dtype=np.float32) / sr
        # Quiet first 0.5s, loud speech middle 1.0s, quiet final 0.5s
        amp = np.where((t >= 0.5) & (t < 1.5), 0.6, 0.01).astype(np.float32)
        sig = amp * np.sin(2.0 * np.pi * 240.0 * t)
        pcm16 = (np.clip(sig, -1.0, 1.0) * 32767.0).astype(np.int16)

        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / "rms_test.wav"
            with wave.open(str(wav_p), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes(pcm16.tobytes())

            env = compute_rms_envelope(sig, sr, hop_ms=10.0)
            rms30 = downsample_rms_envelope_30fps(env, hop_ms=10.0, target_fps=30, duration_sec=dur_sec)
            self.assertEqual(len(rms30), 60)
            self.assertTrue(all(0.0 <= v <= 1.0 for v in rms30))
            self.assertLess(max(rms30[:10]), 0.1)
            self.assertGreater(min(rms30[18:42]), 0.85)

            script = {
                "scenes": [
                    {"id": "Scene01", "estimatedDurationSec": 1.0},
                    {"id": "Scene02", "estimatedDurationSec": 1.0},
                ]
            }
            timings = {
                "fps": 30,
                "totalFrames": 60,
                "scenes": [
                    {"sceneId": "Scene01", "startMs": 0, "endMs": 1000, "startFrame": 0, "endFrame": 30, "durationFrames": 30},
                    {"sceneId": "Scene02", "startMs": 1000, "endMs": 2000, "startFrame": 30, "endFrame": 60, "durationFrames": 30},
                ],
            }
            report = apply_prosody_cuts_to_timings(script, timings, audio_path=wav_p)
            self.assertEqual(len(report.voice_rms_30fps), 60)
            self.assertEqual(timings["voice_rms_30fps"], report.voice_rms_30fps)

    def test_motion_engine_static_caption_scrim_generation(self) -> None:
        from engine.media.color_harmonizer import generate_static_caption_scrim

        with tempfile.TemporaryDirectory() as td:
            sc916 = Path(td) / "static_caption_scrim.png"
            sc169 = Path(td) / "static_caption_scrim_16x9.png"
            generate_static_caption_scrim(sc916, width=1080, height=420)
            generate_static_caption_scrim(sc169, width=1920, height=300)
            self.assertTrue(sc916.is_file() and sc169.is_file())
            with Image.open(sc916) as im:
                self.assertEqual(im.size, (1080, 420))
                self.assertEqual(im.mode, "RGBA")
                arr = np.asarray(im)
                self.assertEqual(int(arr[0, 540, 3]), 0)
                self.assertAlmostEqual(int(arr[-1, 540, 3]), 219, delta=2)
                self.assertEqual(tuple(int(x) for x in arr[-1, 540, :3]), (14, 16, 20))

    def test_motion_engine_director_anti_slideshow_motion_spec_dedup_and_arabic_cases(self) -> None:
        from engine.editorial.visual_director import (
            enforce_anti_slideshow_cap,
            enforce_episode_asset_uniqueness,
            fix_arabic_spoken_decade_cases,
            trace_to_script_scenes,
            validate_and_normalize_motion_spec,
        )

        # 1) Arabic accusative/genitive decade hygiene (`tts_text` ONLY)
        self.assertEqual(fix_arabic_spoken_decade_cases("لا تملك سوى أربعون بالمئة"), "لا تملك سوى أربعين بالمئة")
        self.assertEqual(fix_arabic_spoken_decade_cases("تكتشف ستون من طاقتك"), "تكتشف ستين من طاقتك")
        self.assertEqual(fix_arabic_spoken_decade_cases("من أربعون وخمسون وستون"), "من أربعين وخمسين وستين")
        self.assertEqual(fix_arabic_spoken_decade_cases("أكثر من خمسون"), "أكثر من خمسين")

        # 2) Validated motion_spec: gauge_barrier rejects ungrounded numbers & vector_prism caps at 4 nodes
        ungrounded_gauge = validate_and_normalize_motion_spec(
            {"stage_type": "gauge_barrier", "initial_pct": 40, "final_pct": 60},
            display_text="لا يوجد أي رقم في هذه الجملة",
            visual_mode="editorial_scene_full",
        )
        self.assertNotEqual(ungrounded_gauge["stage_type"], "gauge_barrier")

        grounded_gauge = validate_and_normalize_motion_spec(
            {"stage_type": "gauge_barrier", "initial_pct": 40, "final_pct": 60, "barrier_label_ar": "وهم التعب"},
            display_text="حاجز 40% يختفي لتصل إلى 60%.",
            visual_mode="editorial_scene_full",
        )
        self.assertEqual(grounded_gauge["stage_type"], "gauge_barrier")
        self.assertEqual(grounded_gauge["initial_pct"], 40.0)
        self.assertEqual(grounded_gauge["final_pct"], 60.0)

        prism_spec = validate_and_normalize_motion_spec(
            {
                "stage_type": "vector_prism",
                "nodes": [
                    {"id": f"n{i}", "label_ar": f"عقدة {i}", "icon_shape": "brain", "x": 0.2 + i * 0.15, "y": 0.45}
                    for i in range(6)
                ],
                "edges": [{"from": "n0", "to": "n1", "curve": 0.2}],
                "morph_from": "chain",
                "morph_to": "shield",
            },
            display_text="ثلاث حلقات متصلة",
            visual_mode="editorial_scene_full",
            focal_x=0.72,
            focal_y=0.45,
        )
        self.assertEqual(prism_spec["stage_type"], "vector_prism")
        self.assertLessEqual(len(prism_spec["nodes"]), 4)
        self.assertEqual(prism_spec["layout_contract"]["subject_zone"], "right")

        # 3) Anti-slideshow cap + episode-wide asset uniqueness + display_text untouched
        pass1 = {
            "title": "قاعدة الأربعين بالمئة",
            "thesis": "عقلك يوقفك مبكراً",
            "beats": [
                {
                    "beat_id": f"Scene{i+1:02d}",
                    "display_text": "لا تملك سوى أربعون بالمئة" if i == 0 else ("تكتشف ستون بالمئة من قوتك" if i == 3 else f"مشهد سردي رقم {i+1} يوضح الفكرة بتسلسل واضح"),
                    "tts_text": "لا تملك سوى أربعون بالمئة" if i == 0 else ("تكتشف ستون بالمئة من قوتك" if i == 3 else f"مشهد سردي رقم {i+1} يوضح الفكرة بتسلسل واضح"),
                    "estimated_duration_sec": 2.8,
                    "narrative_role": "setup",
                }
                for i in range(6)
            ],
        }
        pass2 = {
            "visual_bible": {
                "world_title": "مضمار الليل",
                "world_setting": "dark running track",
                "illustration_texture": "dark editorial ink",
                "lighting_mood": "tungsten rim light",
                "motif_family": ["track"],
            },
            "directed_beats": [
                {
                    "beat_id": f"Scene{i+1:02d}",
                    "visual_mode": "editorial_scene_full",
                    "camera_framing": "wide",
                    "transition": "cut",
                    "scene_setting": f"setting {i}",
                    "core_action": f"action {i}",
                    "shot_evidence": f"ev {i}",
                    "positive_prompt": f"dark track athlete moment {i}",
                    # Reuse same asset path & dHash on Scene02 and Scene05 (non-adjacent!)
                    "asset_path": "assets/ep/hands_bar.png" if i in (1, 4) else f"assets/ep/s{i}.png",
                    "dhash_hex": "aaaaaaaaaaaaaaaa" if i in (1, 4) else f"{i+1:016x}",
                    "motion_spec": {"stage_type": "editorial_scene_full"},
                }
                for i in range(6)
            ],
        }
        trace = run_two_pass_visual_director(
            "قاعدة الأربعين بالمئة",
            slug="ep-40",
            platform="tiktok",
            pass1_override=pass1,
            pass2_override=pass2,
        )
        # Verify display_text untouched while tts_text fixed
        self.assertIn("سوى أربعون", trace.beats[0].display_text)
        self.assertIn("سوى أربعين", trace.beats[0].tts_text)
        self.assertIn("تكتشف ستون", trace.beats[3].display_text)
        self.assertIn("تكتشف ستين", trace.beats[3].tts_text)

        # Verify anti-slideshow cap (never > 2 consecutive static editorial_scene_full beats)
        run = 0
        for b in trace.beats:
            if b.motion_spec.get("stage_type") == "editorial_scene_full":
                run += 1
                self.assertLessEqual(run, 2, "Anti-slideshow cap violated (>2 consecutive static editorial_scene_full)")
            else:
                run = 0

        # Verify zero duplicate assets across non-adjacent beats
        seen_paths = [b.asset_path for b in trace.beats if b.asset_path]
        self.assertEqual(len(seen_paths), len(set(seen_paths)))
        emitted = trace_to_script_scenes(trace)
        self.assertIn("motion_spec", emitted[0])

    def test_ci_live_fix_negation_preserved_in_cards_and_polarity(self) -> None:
        from engine.critics.story_script_critic import _derive_unique_scene_bullets
        from engine.editorial.script_validator import (
            apply_athar_tiktok_metadata_and_repairs,
            audit_card_narration_consistency,
        )

        narr = "واشطب كل ما لا يصنع فرقا حقيقيا في حياتك."
        bullets = _derive_unique_scene_bullets(narr, [])
        self.assertTrue(bullets, "Expected derived bullets from narration")
        self.assertIn("لا", bullets[0])
        self.assertIn("ما", bullets[0])
        self.assertNotEqual(bullets[0], "واشطب كل يصنع")

        # Highlight stop-word check MUST never strip Arabic negation particles
        for neg_tok in ("لا", "لم", "لن", "ليس", "ليست", "ما", "غير", "بلا", "دون", "بدون", "إلا"):
            self.assertFalse(
                cloud_director._is_highlight_stop_word(neg_tok),
                f"Negation particle {neg_tok!r} was wrongly treated as a stop word!",
            )

        # Derived card bullets pass polarity validation with ZERO contradiction
        derived_scene = {
            "id": "Scene12",
            "narration": narr,
            "displayText": narr,
            "steps": bullets,
        }
        self.assertEqual(audit_card_narration_consistency(derived_scene), [])

        # Deterministic repair also restores stripped negation (`واشطب كل يصنع` -> keeps `ما لا`)
        broken_scene = {
            "id": "Scene12",
            "narration": narr,
            "displayText": narr,
            "secondaryText": "واشطب كل يصنع",
        }
        self.assertTrue(
            any("Polarity contradiction" in e for e in audit_card_narration_consistency(broken_scene))
        )
        script_broken = {"platform": "tiktok", "scenes": [broken_scene]}
        apply_athar_tiktok_metadata_and_repairs(script_broken)
        self.assertIn("لا", broken_scene["secondaryText"])
        self.assertIn("ما", broken_scene["secondaryText"])
        self.assertEqual(audit_card_narration_consistency(broken_scene), [])

    def test_ci_live_fix_targeted_repair_locks_closing_question(self) -> None:
        # Build a valid >=55 word TikTok script with Scene12 polarity contradiction & valid Scene13 closing question
        orig_question = "وأنت، ما الشيء الذي ستشطبه من يومك اليوم؟"
        filler_scenes = [
            {"id": f"Scene{i:02d}", "narration": "في كل يوم يمر تتكرر قراراتك الصغيرة دون وعي حقيقي بتكلفتها.", "displayText": "في كل يوم يمر تتكرر قراراتك الصغيرة دون وعي حقيقي بتكلفتها."}
            for i in range(1, 12)
        ]
        # Scene12 has genuine added-negation polarity contradiction so targeted Gemini repair runs
        scene12 = {
            "id": "Scene12",
            "narration": "العقل يتمسك بالعادة القديمة خوفا من الخسارة الفورية.",
            "displayText": "العقل يتمسك بالعادة القديمة خوفا من الخسارة الفورية.",
            "secondaryText": "العقل لا يتمسك بالعادة القديمة أبدا",
        }
        scene13 = {
            "id": "Scene13",
            "narration": orig_question,
            "displayText": orig_question,
        }
        script = {
            "platform": "tiktok",
            "outro_question": orig_question,
            "metadata": {"author": "باحث تجريبي"},
            "scenes": [*filler_scenes, scene12, scene13],
        }

        # Truncate total words cleanly into 55..105 accepted range (keep 7 scenes ending in Scene12/Scene13 IDs)
        script["scenes"] = [
            {"id": "Scene01", "narration": "كل قرار صغير يسرق منك طاقتك الذهنية دون أن تنتبه للتكلفة الخفية.", "displayText": "كل قرار صغير يسرق منك طاقتك الذهنية دون أن تنتبه للتكلفة الخفية."},
            {"id": "Scene02", "narration": "التشتت المستمر يجعل يومك مزدحما بالأفعال لكنه فارغ من الأثر الحقيقي.", "displayText": "التشتت المستمر يجعل يومك مزدحما بالأفعال لكنه فارغ من الأثر الحقيقي."},
            {"id": "Scene03", "narration": "الدماغ يميل تلقائيا لإبقاء كل الخيارات مفتوحة خوفا من الندم المفاجئ.", "displayText": "الدماغ يميل تلقائيا لإبقاء كل الخيارات مفتوحة خوفا من الندم المفاجئ."},
            {"id": "Scene04", "narration": "حين تتراكم التفاصيل غير المهمة يضعف تركيزك عند اللحظة الحاسمة فعلا.", "displayText": "حين تتراكم التفاصيل غير المهمة يضعف تركيزك عند اللحظة الحاسمة فعلا."},
            {"id": "Scene05", "narration": "القاعدة العملية بسيطة وتبدأ بحذف ما يستهلك انتباهك بلا عائد واضح.", "displayText": "القاعدة العملية بسيطة وتبدأ بحذف ما يستهلك انتباهك بلا عائد واضح."},
            scene12,
            scene13,
        ]

        # Mock Gemini repair fixing Scene12 BUT maliciously rewriting Scene13 into a non-question statement!
        def fake_gemini_repair(_prompt: str, _api_key: str) -> dict:
            repaired_scenes = []
            for sc in script["scenes"]:
                copy_sc = dict(sc)
                if sc["id"] == "Scene12":
                    copy_sc["secondaryText"] = "العقل يتمسك بالعادة خوفا"
                elif sc["id"] == "Scene13":
                    copy_sc["narration"] = "تذكر أن الوضوح يبدأ بالتبسيط كل يوم."
                    copy_sc["displayText"] = "تذكر أن الوضوح يبدأ بالتبسيط كل يوم."
                repaired_scenes.append(copy_sc)
            return {
                "outro_question": "تذكر أن الوضوح يبدأ بالتبسيط كل يوم.",
                "scenes": repaired_scenes,
            }

        with mock.patch("cloud_director.call_gemini_flash", side_effect=fake_gemini_repair) as repair_mock:
            rep = cloud_director.validate_and_repair_athar_tiktok_script(
                script,
                api_key="test-key",
                author_name="باحث تجريبي",
                outro_question=orig_question,
            )
        self.assertTrue(rep.passed, rep.errors)
        repair_mock.assert_called_once()
        self.assertEqual(script["scenes"][-2]["secondaryText"], "العقل يتمسك بالعادة خوفا")
        self.assertEqual(script["scenes"][-1]["narration"], orig_question)
        self.assertTrue(script["scenes"][-1]["narration"].endswith("؟"))
        self.assertTrue(script["outro_question"].endswith("؟"))

        # Also verify deterministic post-repair normalizes trailing ASCII '?' -> '؟' and adds closing '؟'
        ascii_q_script = {
            "platform": "tiktok",
            "outro_question": "هل توافق على هذه القاعدة?",
            "scenes": [
                {"id": "Scene01", "narration": "كل قرار صغير?", "displayText": "كل قرار صغير?"},
            ],
        }
        cloud_director._ensure_final_scene_closing_question(ascii_q_script)
        self.assertEqual(ascii_q_script["scenes"][0]["narration"], "كل قرار صغير؟")
        self.assertEqual(ascii_q_script["outro_question"], "هل توافق على هذه القاعدة؟")

        statement_script = {
            "platform": "tiktok",
            "outro_question": "",
            "scenes": [
                {"id": "Scene01", "narration": "التبسيط يعيد لك تركيزك.", "displayText": "التبسيط يعيد لك تركيزك."},
            ],
        }
        cloud_director._ensure_final_scene_closing_question(statement_script)
        self.assertTrue(statement_script["scenes"][0]["narration"].endswith("؟"))
        self.assertTrue(statement_script["outro_question"].endswith("؟"))

    def test_ci_live_fix_gemini_json_parser_unwraps_single_dict_list(self) -> None:
        from engine.core.gemini_models import extract_json_object_from_gemini_response

        payload = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"text": '[{"title": "test", "scenes": []}]'},
                        ]
                    }
                }
            ]
        }
        result = extract_json_object_from_gemini_response(payload)
        self.assertIsInstance(result, dict)
        self.assertEqual(result, {"title": "test", "scenes": []})

        # Empty list must still fail loudly instead of silently returning bad data
        empty_list_payload = {
            "candidates": [{"content": {"parts": [{"text": "[]"}]}}]
        }
        with self.assertRaises(ValueError):
            extract_json_object_from_gemini_response(empty_list_payload)

    def test_shorts_cleanup_live_pipeline_wiring_and_trust_guards(self) -> None:
        from engine.editorial.tts_preprocessor import convert_percentage_digits_for_tts, build_tts_text
        from engine.editorial.visual_director import (
            DirectedBeat,
            Scene5DTags,
            enforce_episode_asset_uniqueness,
            sanitize_positive_prompt,
        )

        # 1) Spoken Arabic prepositional percentages (`tts_text` ONLY, display digits stay untouched!)
        self.assertEqual(convert_percentage_digits_for_tts("أقل من 20% فقط"), "أقل من عشرين بالمئة فقط")
        self.assertEqual(convert_percentage_digits_for_tts("لا تملك سوى 40%"), "لا تملك سوى أربعين بالمئة")
        self.assertEqual(convert_percentage_digits_for_tts("تعتمد على 80% من وقتك"), "تعتمد على ثمانين بالمئة من وقتك")
        self.assertEqual(convert_percentage_digits_for_tts("ترتفع بنسبة 60%"), "ترتفع بنسبة ستين بالمئة")
        self.assertIn("عشرين بالمئة", build_tts_text("من 20% من طاقتك"))

        # 2) Ban garbled UI / phone screens / readable text / signage in Flux prompts
        p_clean = sanitize_positive_prompt("close-up of smartphone screen showing app interface and neon sign")
        self.assertNotIn("smartphone screen", p_clean.lower())
        self.assertNotIn("app interface", p_clean.lower())
        self.assertNotIn("neon sign", p_clean.lower())
        p_ag = asset_guard.strip_negative_phrases_for_flux("person staring at phone screen notifications and billboard")
        self.assertNotIn("phone screen", p_ag.lower())
        self.assertNotIn("billboard", p_ag.lower())

        # 3) Courtroom/gavel B-roll clip rejected cleanly on productivity beat
        gavel_cand = asset_guard.BrollVideoCandidate(
            asset_id="px:gavel",
            provider="pixabay",
            video_url="https://cdn.example/gavel.mp4",
            thumbnail_url="",
            width=1920,
            height=1080,
            duration_sec=8.0,
            title="judge gavel courtroom hammer justice",
            description="court verdict",
        )
        gavel_score = asset_guard.score_broll_candidate_against_5d(
            gavel_cand,
            {"scene_setting": "quiet desk office", "core_action": "focused planning", "shot_evidence": "hands paper"},
            query="focused productivity routine",
        )
        self.assertLess(gavel_score, asset_guard.BROLL_RERANK_MIN_SCORE)

        # 4) dHash near-duplicate (hamming <= 10) cleared across Short beats
        dummy_tags = Scene5DTags("desk", "pause", "ink", "setup", "hand", "cause_effect")
        b1 = DirectedBeat("S1", 0, "جملة أولى", "جملة أولى", "editorial_scene_full", "wide", "cut", dummy_tags, "clean room", asset_path="assets/ep/a.png", dhash_hex="ffffffffffffffff")
        b2 = DirectedBeat("S2", 1, "جملة ثانية", "جملة ثانية", "editorial_scene_full", "close", "cut", dummy_tags, "clean lamp", asset_path="assets/ep/b.png", dhash_hex="fffffffffffffffe")
        cleared = enforce_episode_asset_uniqueness([b1, b2], max_dhash_distance=10)
        self.assertEqual(cleared, 1)
        self.assertEqual(b2.asset_path, "")

        # 5) Live-shape tiktok_viral end-to-end: cloud_director.postprocess -> write_remotion_props -> draft-props.json
        raw_short = {
            "title": "لماذا يضيع 80% من تعبك بلا قيمة",
            "subtitle": "أغلب جهدك يضيع في التشتت",
            "scenes": [
                {"id": "Scene01", "displayText": "تعبك يضيع بلا قيمة", "spokenText": "تعبك يضيع بلا قيمة", "emotion": "hook", "visual_mode": "integrated_cutout", "stamp_text": "فخ"},
                {"id": "Scene02", "displayText": "أنت تهدر 80% من وقتك وتكسب 20% فقط.", "spokenText": "أنت تهدر 80% من وقتك وتكسب 20% فقط.", "emotion": "revelation", "visual_mode": "cutout_prop", "template": "stat_timeline"},
                {"id": "Scene03", "displayText": "ثلاثة لصوص يسرقون تركيزك: التنبيهات، التشتت، والتأجيل.", "spokenText": "ثلاثة لصوص يسرقون تركيزك: التنبيهات، التشتت، والتأجيل.", "emotion": "tension", "template": "pause_dossier"},
                {"id": "Scene04", "displayText": "الأغلب يركض بينما القلة تبني النظام الحقيقي.", "spokenText": "الأغلب يركض بينما القلة تبني النظام الحقيقي.", "emotion": "tension", "visual_mode": "cutout_prop"},
                {"id": "Scene05", "displayText": "ابدأ اليوم بخطوة صامتة تحمي وقتك.", "spokenText": "ابدأ اليوم بخطوة صامتة تحمي وقتك.", "emotion": "calm", "visual_mode": "cutout_prop"},
                {"id": "Scene06", "displayText": "أين يضيع يومك فعلاً؟", "spokenText": "أين يضيع يومك فعلاً؟", "emotion": "loop", "visual_mode": "editorial_scene_full"},
            ],
        }
        meta = cloud_director.postprocess_director_output(
            raw_short,
            slug="tt-cleanup-live",
            platform="tiktok",
            target_duration_sec=35,
            user_prompt="لماذا يضيع 80% من تعبك بلا قيمة",
        )
        with tempfile.TemporaryDirectory() as td:
            sp = Path(td) / "script.json"
            tp = Path(td) / "timings.json"
            pp = Path(td) / "draft-props.json"
            sp.write_text(json.dumps(meta["script_json"], ensure_ascii=False), encoding="utf-8")
            tp.write_text(json.dumps({"fps": 60, "totalFrames": 1800, "scenes": [], "words": []}), encoding="utf-8")
            with mock.patch("cloud_director.fetch_studio_settings_from_supabase", return_value={}):
                props = cloud_director.write_remotion_props(
                    "tt-cleanup-live",
                    sp,
                    tp,
                    pp,
                    skip_asset_sourcing=True,
                    skip_critic_council=True,
                    skip_vision_critic=True,
                )
            loaded_props = json.loads(pp.read_text(encoding="utf-8"))
            out_scenes = loaded_props["script"]["scenes"]
            self.assertEqual(props["platform"], "tiktok")
            stages = [str((sc.get("motion_spec") or {}).get("stage_type") or "") for sc in out_scenes]
            prog_stages = [st for st in stages if st in ("hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism")]
            self.assertGreaterEqual(len(prog_stages), 3, f"Expected >=3 programmatic stages in {stages}")
            self.assertIn("hero_kinetic", stages)
            self.assertIn("gauge_barrier", stages)
            self.assertTrue("vector_prism" in stages or "split_wipe" in stages, f"Expected vector_prism or split_wipe in {stages}")
            for sc in out_scenes:
                self.assertNotIn(sc.get("visual_mode"), ("integrated_cutout", "cutout_prop"))
                self.assertIsNone(sc.get("stamp_text"))
            # Verify spoken Arabic percentage conversion strictly in tts_text (display_text stays 80% / 20%!)
            pct_scene = next(sc for sc in out_scenes if "80%" in str(sc.get("display_text") or ""))
            self.assertIn("80%", pct_scene["display_text"])
            self.assertIn("ثمانين بالمئة", pct_scene["tts_text"])
            self.assertNotIn("%", pct_scene["tts_text"])

    def test_resilience_cf4006_circuit_breaker_and_stock_fallback_repair(self) -> None:
        """First Cloudflare 429 code 4006 trips circuit breaker so 5 subsequent scenes make 0 CF calls,
        vision-critic skips Flux regen, and stock fallback (Pixabay video -> Unsplash -> Pixabay photo
        with progressive broadening) fills all 6 scenes + verify_render_assets repair with empty_scenes == 0."""
        cf_calls: list[str] = []
        unsplash_queries: list[str] = []
        pixabay_photo_queries: list[str] = []
        pixabay_video_queries: list[str] = []

        def _make_distinct_photo(idx: int) -> bytes:
            # Distinct warm-charcoal editorial patterns with zero blue/green chroma dominance and distinct dHashes
            bg_palette = (
                (48, 44, 40), (72, 58, 44), (56, 48, 46), (86, 68, 48),
                (62, 52, 42), (44, 40, 38), (94, 72, 52), (52, 48, 44),
                (76, 60, 48), (68, 56, 46), (84, 64, 44), (58, 50, 44),
            )
            im = Image.new("RGB", (320, 480), bg_palette[idx % len(bg_palette)])
            dr = ImageDraw.Draw(im)
            fg_gold = (212, 175, 78)
            fg_cream = (228, 218, 198)
            fg_crimson = (184, 64, 48)
            mode_i = idx % 8
            if mode_i == 0:
                dr.rectangle((20, 30, 300, 170), fill=fg_gold)
                dr.ellipse((80, 260, 240, 420), fill=(26, 22, 20))
            elif mode_i == 1:
                for x in range(10, 310, 44):
                    dr.rectangle((x, 25, x + 18, 455), fill=fg_gold)
            elif mode_i == 2:
                dr.polygon([(20, 440), (160, 30), (300, 440)], fill=fg_crimson)
                dr.rectangle((110, 280, 210, 430), fill=(22, 20, 18))
            elif mode_i == 3:
                for y in range(20, 460, 56):
                    dr.rectangle((16, y, 304, y + 22), fill=fg_cream)
            elif mode_i == 4:
                dr.rectangle((0, 0, 155, 240), fill=fg_cream)
                dr.rectangle((165, 240, 320, 480), fill=fg_gold)
            elif mode_i == 5:
                dr.rectangle((165, 0, 320, 240), fill=fg_crimson)
                dr.rectangle((0, 240, 155, 480), fill=fg_cream)
            elif mode_i == 6:
                dr.ellipse((20, 20, 210, 210), fill=fg_gold)
                dr.rectangle((130, 260, 305, 455), fill=fg_cream)
            else:
                dr.polygon([(0, 0), (320, 0), (0, 480)], fill=fg_gold)
                dr.ellipse((180, 260, 305, 410), fill=(22, 18, 16))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=92)
            return buf.getvalue()

        photo_pool = {f"https://stock.example/img_{i}.jpg": _make_distinct_photo(i) for i in range(12)}

        def fake_cf_post(url: str, _hdrs: dict[str, str], _body: bytes, _timeout: float):
            cf_calls.append(url)
            err_payload = {
                "errors": [
                    {
                        "code": 4006,
                        "message": "AiError: daily free allocation of 10,000 neurons exhausted",
                    }
                ],
                "success": False,
            }
            return 429, {"content-type": "application/json"}, json.dumps(err_payload).encode("utf-8")

        import urllib.parse

        def fake_stock_json(url: str, _hdrs: dict[str, str], _timeout: float):
            parsed = urllib.parse.urlparse(url)
            qs = urllib.parse.parse_qs(parsed.query)
            q_val = (qs.get("q") or qs.get("query") or [""])[0]
            if "pixabay.com/api/videos" in url:
                pixabay_video_queries.append(q_val)
                return {"hits": []}
            if "api.unsplash.com/search/photos" in url:
                unsplash_queries.append(q_val)
                # Simulate verbose/specific queries returning 0 hits; only concise 2-word / dark moody succeed
                if len(q_val.split()) <= 5 and ("dark" in q_val.lower() or "moody" in q_val.lower()):
                    return {
                        "results": [
                            {
                                "id": "u1",
                                "urls": {"regular": "https://stock.example/img_0.jpg"},
                                "width": 1200,
                                "height": 1600,
                                "alt_description": "dark moody office hallway",
                            },
                            {
                                "id": "u2",
                                "urls": {"regular": "https://stock.example/img_1.jpg"},
                                "width": 1200,
                                "height": 1600,
                                "alt_description": "dark moody city shadow",
                            },
                            {
                                "id": "u3",
                                "urls": {"regular": "https://stock.example/img_2.jpg"},
                                "width": 1200,
                                "height": 1600,
                                "alt_description": "dark moody desk lamp",
                            },
                        ]
                    }
                return {"results": []}
            if "pixabay.com/api/" in url and "image_type=photo" in url:
                pixabay_photo_queries.append(q_val)
                return {
                    "hits": [
                        {
                            "id": 500 + idx,
                            "largeImageURL": f"https://stock.example/img_{3 + idx}.jpg",
                            "imageWidth": 1280,
                            "imageHeight": 1920,
                            "tags": "dark shadow architecture editorial",
                        }
                        for idx in range(6)
                    ]
                }
            return {}

        def fake_get_bytes(url: str, _timeout: float) -> bytes | None:
            return photo_pool.get(url)

        scenes = [
            {
                "id": f"Scene{i+1:02d}",
                "visual_mode": "editorial_scene_full",
                "display_text": f"مشهد تجريبي رقم {i+1} عن اتخاذ القرار في اللحظة الحاسمة.",
                "literal_prop_prompt": (
                    f"very detailed executive figure pausing beside long corridor window "
                    f"with dramatic golden tungsten beam variant {i+1}"
                ),
                "tags_5d": {
                    "scene_setting": f"modern corridor angle {i+1}",
                    "core_action": "pausing before decision",
                },
            }
            for i in range(6)
        ]
        script = {
            "slug": "athar-cf4006-test",
            "platform": "tiktok",
            "title": "decision corridor architecture",
            "visual_bible": {
                "world_setting": "modern executive corridor",
                "lighting_mood": "warm tungsten shadow",
            },
            "scenes": scenes,
        }

        buf_log = io.StringIO()
        with tempfile.TemporaryDirectory() as td:
            with mock.patch("sys.stdout", new=buf_log):
                audit = asset_guard.source_episode_visual_assets(
                    script,
                    output_dir=Path(td) / "public" / "assets" / "athar-cf4006-test",
                    cloudflare_account_id="acct",
                    cloudflare_api_token="tok",
                    pixabay_api_key="px-key",
                    unsplash_access_key="un-key",
                    http_post=fake_cf_post,
                    http_get_json=fake_stock_json,
                    http_get_bytes=fake_get_bytes,
                    sleep_fn=lambda _s: None,
                )

            # Exactly 1 Cloudflare HTTP call total across all 6 scenes (no retry, no flux-1-schnell, 0 calls on scenes 2..6!)
            self.assertEqual(len(cf_calls), 1, f"Expected exactly 1 CF call before tripping, got {len(cf_calls)}: {cf_calls}")
            self.assertTrue(asset_guard.cf_quota_exhausted)
            self.assertTrue(audit["cf_quota_exhausted"])
            # Single clear warning emitted ONCE
            self.assertEqual(buf_log.getvalue().count(asset_guard.CF_QUOTA_EXHAUSTED_WARNING), 1)
            # All 6 scenes filled cleanly from Unsplash + Pixabay photo fallback -> empty_scenes == 0!
            self.assertEqual(audit["empty_scenes"], 0)
            self.assertGreaterEqual(audit["unsplash"], 1)
            self.assertGreaterEqual(audit["pixabay_photos"], 1)
            self.assertTrue(all(sc.get("media_url") for sc in scenes))
            # Never sent raw verbose 14-word Flux art prompt to Unsplash (allow <= 4 concrete keywords + 5-word dark-mood qualifier)
            for uq in unsplash_queries:
                self.assertLessEqual(len(uq.split()), 9, f"Unsplash received verbose Flux prompt: {uq!r}")

            # scene_vision_critic MUST skip Flux regeneration immediately when cf_quota_exhausted is tripped
            regen_spy = mock.Mock(return_value=None)
            vc_res = run_global_local_vision_critic(
                scenes[:2],
                slug="cf4006-vc",
                public_dir=Path(td) / "public",
                out_dir=Path(td) / "out",
                vision_caller=lambda _b, _p: {
                    "global_audit": {"global_cohesion_score": 5.0, "hook_impact_score": 5.0, "flagged_beats": [1]},
                    "beats": [
                        {"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 3, "aesthetic_integration": 5, "artifact_free": 8, "is_duplicate": False, "repair_action": "regenerate_editorial_scene", "rewritten_prompt": "new scene"},
                        {"beat_index": 2, "beat_id": "Scene02", "semantic_alignment": 9, "aesthetic_integration": 9, "artifact_free": 9, "is_duplicate": False, "repair_action": "keep"},
                    ],
                },
                regenerate_fn=regen_spy,
            )
            regen_spy.assert_not_called()
            self.assertTrue(any(entry.get("status") == "skipped_cf_quota_exhausted" for entry in vc_res.repair_log))

            # verify_render_assets auto-repair MUST fill an empty scene from stock fallback with 0 CF calls when tripped
            import verify_render_assets

            repair_script = {
                "slug": "athar-cf4006-repair",
                "platform": "tiktok",
                "title": "decision corridor architecture",
                "visual_bible": {"world_setting": "modern executive corridor"},
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "editorial_scene_full",
                        "display_text": "قرار مفصلي يغير المسار بالكامل.",
                        "literal_prop_prompt": "executive corridor window shadow",
                    }
                ],
            }
            with (
                mock.patch("engine.media.asset_guard._default_http_post_raw", side_effect=fake_cf_post),
                mock.patch("engine.media.asset_guard._default_http_get_json", side_effect=fake_stock_json),
                mock.patch("engine.media.asset_guard._default_http_get_bytes", side_effect=fake_get_bytes),
                mock.patch.dict(
                    "os.environ",
                    {
                        "CLOUDFLARE_ACCOUNT_ID": "acct",
                        "CLOUDFLARE_API_TOKEN": "tok",
                        "PIXABAY_API_KEY": "px-key",
                        "UNSPLASH_ACCESS_KEY": "un-key",
                    },
                    clear=False,
                ),
            ):
                ok_rep, _res_rep, errs_rep = verify_render_assets.verify_script_assets(
                    repair_script,
                    public_dir=Path(td) / "public",
                    auto_repair=True,
                    allow_network_repair=True,
                    strict=True,
                )
            self.assertTrue(ok_rep, f"verify_render_assets failed to repair empty scene via stock fallback: {errs_rep}")
            self.assertEqual(len(cf_calls), 1, "Repair loop must make 0 additional Cloudflare calls after breaker tripped!")
            self.assertTrue(repair_script["scenes"][0].get("media_url"))

    def test_resilience_workflow_qa_gate_script_tile_stats_and_thresholds(self) -> None:
        """Verify the exact QA-gate script invoked by .github/workflows/render-video.yml emits tile_stats
        and passes a dark motion frame (mean=6.5, std=18, bright_pixel_ratio=0.04) while blocking a
        truly blank black frame (mean=1.2, std=0.5, bright_pixel_ratio=0.0)."""
        import importlib.util
        import yaml

        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        wf = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
        qa_steps = [
            step for step in wf["jobs"]["render"]["steps"]
            if "qa gate" in str(step.get("name") or "").lower() and "python " in str(step.get("run") or "")
        ]
        self.assertEqual(len(qa_steps), 1, "Expected exactly 1 QA-gate Python step in render-video.yml")
        run_cmd = str(qa_steps[0]["run"])
        m = re.search(r"python\s+([^\s\\]+\.py)", run_cmd)
        self.assertIsNotNone(m, f"Could not extract QA-gate script path from:\n{run_cmd}")
        qa_script_rel = m.group(1)
        qa_script_path = REPO_ROOT / qa_script_rel
        self.assertTrue(qa_script_path.is_file(), f"QA-gate script not found: {qa_script_path}")

        # Dynamically load the exact script invoked by render-video.yml (no hardcoded alternate helper!)
        spec = importlib.util.spec_from_file_location("workflow_qa_gate_mod", qa_script_path)
        assert spec is not None and spec.loader is not None
        qa_mod = importlib.util.module_from_spec(spec)
        sys.modules["workflow_qa_gate_mod"] = qa_mod
        spec.loader.exec_module(qa_mod)

        # Direct threshold check on exact requested metrics
        self.assertFalse(
            qa_mod.is_tile_black_frame_collapsed({"mean": 6.5, "std": 18.0, "bright_pixel_ratio": 0.04})
        )
        self.assertTrue(
            qa_mod.is_tile_black_frame_collapsed({"mean": 1.2, "std": 0.5, "bright_pixel_ratio": 0.0})
        )

        # End-to-end run_qa_gate check verifying tile_stats emitted in JSON report
        # Construct 360x640 dark motion frame with mean≈6.5, std≈18.0, bright_pixel_ratio≈0.04
        dark_frame = np.full((640, 360, 3), 3, dtype=np.uint8)
        dark_frame[:26, :354] = (95, 95, 95)  # 9,204 / 230,400 ~= 0.03995 bright pixels
        dark_stats = qa_mod.compute_tile_luma_stats(dark_frame)
        self.assertAlmostEqual(dark_stats["mean"], 6.68, delta=0.5)
        self.assertAlmostEqual(dark_stats["std"], 18.0, delta=1.5)
        self.assertAlmostEqual(dark_stats["bright_pixel_ratio"], 0.04, delta=0.005)

        # Construct truly blank black frame with mean≈1.2, std≈0.5, bright_pixel_ratio==0.0
        blank_frame = np.full((640, 360, 3), 1, dtype=np.uint8)
        blank_frame[:128, :] = 2
        blank_stats = qa_mod.compute_tile_luma_stats(blank_frame)
        self.assertAlmostEqual(blank_stats["mean"], 1.2, delta=0.2)
        self.assertAlmostEqual(blank_stats["std"], 0.4, delta=0.2)
        self.assertEqual(blank_stats["bright_pixel_ratio"], 0.0)

        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            vid_p = tmp / "master.mp4"
            vid_p.write_bytes(b"mp4bytes" * 64)
            thumb_p = tmp / "thumb.png"
            Image.fromarray(np.full((640, 360, 3), 24, dtype=np.uint8)).save(thumb_p)

            def _probe(_p: Path) -> dict:
                return {
                    "streams": [
                        {"codec_type": "video", "width": 1080, "height": 1920, "r_frame_rate": "30/1", "duration": "30.0"},
                        {"codec_type": "audio", "codec_name": "aac", "duration": "30.0"},
                    ],
                    "format": {"duration": "30.0", "size": str(vid_p.stat().st_size)},
                }

            clean_script = {"scenes": [{"id": "Scene01", "display_text": "فكرة واضحة", "motion_beats": []}]}

            rep_dark = qa_mod.run_qa_gate(
                video_path=vid_p,
                script=clean_script,
                mode="tiktok_viral",
                audio_duration_sec=30.0,
                outro_sec=0.0,
                thumbnail_path=thumb_p,
                ffprobe_fn=_probe,
                frame_extract_fn=lambda _v, _s, out_jpg: (Image.fromarray(dark_frame).save(out_jpg, format="JPEG", quality=95) or True),
                skip_vision=True,
            )
            self.assertTrue(rep_dark.passed, f"Dark motion frame blocked unexpectedly: {rep_dark.defects}")
            self.assertFalse(rep_dark.checks["black_frame_collapse"])
            self.assertIn("tile_stats", rep_dark.checks)
            self.assertEqual(len(rep_dark.checks["tile_stats"]), 6)
            for ts in rep_dark.checks["tile_stats"][:5]:
                self.assertIn("mean", ts)
                self.assertIn("std", ts)
                self.assertIn("bright_pct", ts)

            rep_blank = qa_mod.run_qa_gate(
                video_path=vid_p,
                script=clean_script,
                mode="tiktok_viral",
                audio_duration_sec=30.0,
                outro_sec=0.0,
                thumbnail_path=thumb_p,
                ffprobe_fn=_probe,
                frame_extract_fn=lambda _v, _s, out_jpg: (Image.fromarray(blank_frame).save(out_jpg, format="JPEG", quality=95) or True),
                skip_vision=True,
            )
            self.assertFalse(rep_blank.passed)
            self.assertTrue(rep_blank.checks["black_frame_collapse"])
            self.assertIn("black_frame_collapse", {d.code for d in rep_blank.defects})
            self.assertIn("tile_stats", rep_blank.checks)

    def test_prerender_visual_heal_gate_and_workflow_wiring(self) -> None:
        """Test zero-AI scripts/prerender_visual_heal.py with synthetic Pillow PNGs (NO local Chromium):
        a) Healthy high-contrast dark-luxury frame (mean~26, std~34, bright_pct=10%) stays PASS untouched.
        b) Underexposed dark-void frame (mean~9.9, std~17.6, bright_pct=1.2%) is healed to editorial_scene_full.
        c) Two identical blank low-content beats (mean~18.1, std~15.1, bright_pct=4.0%) are both caught & healed.
        d) Capture failure fails open safely; render-video.yml wires prerender_visual_heal.py before full render.
        """
        import prerender_visual_heal as pvh
        import yaml

        # Zero-AI import guarantee
        src_text = (REPO_ROOT / "scripts" / "prerender_visual_heal.py").read_text(encoding="utf-8")
        self.assertNotIn("gemini_models", src_text)
        self.assertNotIn("asset_guard", src_text)
        self.assertEqual(pvh.MAX_PASSES, 1)

        def _make_luma_png(bg: int, fg: int, bright_pixels: int, size: int = 100) -> Image.Image:
            arr = np.full((size, size, 3), bg, dtype=np.uint8)
            flat = arr.reshape(-1, 3)
            flat[:bright_pixels] = fg
            return Image.fromarray(arr, mode="RGB")

        img_healthy = _make_luma_png(15, 128, 1000)      # mean=26.3, std=33.9, bright_pct=10.0%
        img_dark_void = _make_luma_png(8, 170, 120)      # mean=9.94, std=17.64, bright_pct=1.2%
        img_dup_low = _make_luma_png(15, 92, 400)        # mean=18.08, std=15.09, bright_pct=4.0% (duplicate only!)

        m_h = pvh.compute_still_metrics(img_healthy)
        m_d = pvh.compute_still_metrics(img_dark_void)
        m_dup = pvh.compute_still_metrics(img_dup_low)
        self.assertAlmostEqual(m_h["mean"], 26.3, delta=0.5)
        self.assertAlmostEqual(m_h["std"], 33.9, delta=0.5)
        self.assertAlmostEqual(m_h["bright_pct"], 10.0, delta=0.1)
        self.assertAlmostEqual(m_d["mean"], 9.94, delta=0.5)
        self.assertAlmostEqual(m_d["std"], 17.64, delta=0.5)
        self.assertAlmostEqual(m_d["bright_pct"], 1.2, delta=0.1)
        self.assertAlmostEqual(m_dup["mean"], 18.08, delta=0.5)
        self.assertAlmostEqual(m_dup["std"], 15.09, delta=0.5)
        self.assertAlmostEqual(m_dup["bright_pct"], 4.0, delta=0.1)

        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            pub = tmp / "public"
            ep_dir = pub / "assets" / "athar-heal-test"
            ep_dir.mkdir(parents=True)
            for fname, col in (("s1.png", (42, 48, 60)), ("s2.png", (62, 50, 38)), ("s5.png", (52, 44, 48))):
                (ep_dir / fname).write_bytes(_make_png_bytes(width=320, height=480, rgb=col))

            props_path = tmp / "draft-props.json"
            props_payload = {
                "slug": "athar-heal-test",
                "platform": "tiktok",
                "fps": 60,
                "script": {
                    "slug": "athar-heal-test",
                    "platform": "tiktok",
                    "scenes": [
                        {
                            "id": "Scene01",
                            "display_text": "حقيقة سريعة واضحة",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/athar-heal-test/s1.png",
                            "motion_spec": {"stage_type": "hero_kinetic", "carry_transition": "whip_rtl"},
                        },
                        {
                            "id": "Scene02",
                            "display_text": "أنت تهدر 80% من وقتك",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/athar-heal-test/s2.png",
                            "motion_spec": {"stage_type": "gauge_barrier", "initial_pct": 80, "final_pct": 80},
                        },
                        {
                            "id": "Scene03",
                            "display_text": "نقطة أولى ثم نقطة ثانية",
                            "visual_mode": "editorial_scene_full",
                            "template": "pause_dossier",
                            "checklist_items": ["نقطة أولى", "نقطة ثانية"],
                            "motion_spec": {
                                "stage_type": "vector_prism",
                                "nodes": [
                                    {"id": "n1", "label_ar": "نقطة أولى", "icon_shape": "brain", "x": 0.3, "y": 0.3},
                                    {"id": "n2", "label_ar": "نقطة ثانية", "icon_shape": "shield", "x": 0.7, "y": 0.6},
                                ],
                            },
                        },
                        {
                            "id": "Scene04",
                            "display_text": "الأغلب يتردد لكن القلة تقرر",
                            "visual_mode": "editorial_scene_full",
                            "template": "split_contrast",
                            "comparisonData": {"sideALabel": "التردد", "sideBLabel": "القرار", "positiveSide": "B"},
                            "motion_spec": {"stage_type": "split_wipe"},
                        },
                        {
                            "id": "Scene05",
                            "display_text": "خاتمة تحفيزية قصيرة",
                            "visual_mode": "editorial_scene_full",
                            "media_url": "assets/athar-heal-test/s5.png",
                            "motion_spec": {"stage_type": "hero_kinetic"},
                        },
                    ],
                },
                "timings": {
                    "fps": 60,
                    "totalFrames": 900,
                    "scenes": [
                        {"sceneId": f"Scene0{i + 1}", "startFrame": i * 180, "endFrame": (i + 1) * 180, "durationFrames": 180}
                        for i in range(5)
                    ],
                },
            }
            props_path.write_text(json.dumps(props_payload, ensure_ascii=False, indent=2), encoding="utf-8")

            # Midpoint frames: Scene01=90 (healthy), Scene02=270 (dark void),
            # Scene03=450 (dup low), Scene04=630 (dup low), Scene05=810 (capture error -> fail open)
            frame_map = {
                90: img_healthy,
                270: img_dark_void,
                450: img_dup_low,
                630: img_dup_low,
            }

            def _mock_capture(_pp: Path, fr: int, out_p: Path):
                if fr == 810:
                    return False, "simulated transient chromium timeout"
                frame_map[fr].save(out_p, format="PNG")
                return True, None

            report_p = tmp / "heal-report.json"
            rep = pvh.run_prerender_visual_heal(
                props_path,
                public_dir=pub,
                report_json=report_p,
                capture_fn=_mock_capture,
            )
            self.assertEqual(rep["passes"], 1)
            self.assertEqual(rep["inspected"], 4)
            self.assertEqual(rep["capture_errors"], 1)
            self.assertEqual(rep["healed"], 3)
            self.assertTrue(report_p.is_file())

            patched = json.loads(props_path.read_text(encoding="utf-8"))
            sc_by_id = {sc["id"]: sc for sc in patched["script"]["scenes"]}

            # (a) Healthy beat untouched
            self.assertEqual(sc_by_id["Scene01"]["motion_spec"]["stage_type"], "hero_kinetic")
            self.assertNotIn("prerender_healed", sc_by_id["Scene01"])

            # (b) Underexposed dark-void beat deterministically healed, keeping its own verified asset
            self.assertEqual(sc_by_id["Scene02"]["stage_type"], "editorial_scene_full")
            self.assertEqual(sc_by_id["Scene02"]["visual_mode"], "editorial_scene_full")
            self.assertEqual(sc_by_id["Scene02"]["motion_spec"]["stage_type"], "editorial_scene_full")
            self.assertNotIn("initial_pct", sc_by_id["Scene02"]["motion_spec"])
            self.assertEqual(sc_by_id["Scene02"]["media_url"], "assets/athar-heal-test/s2.png")
            self.assertIn("underexposed_void", sc_by_id["Scene02"]["prerender_heal_reason"])

            # (c) Both identical low-content beats caught & healed + borrowed non-empty pool assets
            for dup_id in ("Scene03", "Scene04"):
                sc_dup = sc_by_id[dup_id]
                self.assertEqual(sc_dup["stage_type"], "editorial_scene_full")
                self.assertEqual(sc_dup["visual_mode"], "editorial_scene_full")
                self.assertEqual(sc_dup["motion_spec"]["stage_type"], "editorial_scene_full")
                self.assertEqual(sc_dup["template"], "editorial_scene_full")
                self.assertNotIn("nodes", sc_dup["motion_spec"])
                self.assertNotIn("checklist_items", sc_dup)
                self.assertTrue(sc_dup.get("media_url"))
                self.assertIn("duplicate_low_content_frame", sc_dup["prerender_heal_reason"])

            # (d) Capture error failed open without mutating Scene05
            self.assertEqual(sc_by_id["Scene05"]["motion_spec"]["stage_type"], "hero_kinetic")
            self.assertNotIn("prerender_healed", sc_by_id["Scene05"])

        # Verify render-video.yml invokes prerender_visual_heal.py after verify_render_assets.py
        # and BEFORE the tiktok_viral full remotion render command
        wf = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8"))
        render_steps = wf["jobs"]["render"]["steps"]
        render_step = next(s for s in render_steps if "Render OOM-safe video" in str(s.get("name") or ""))
        run_block = str(render_step["run"])
        idx_verify = run_block.index("scripts/verify_render_assets.py")
        idx_heal = run_block.index("scripts/prerender_visual_heal.py")
        idx_tt_chunked = run_block.index("scripts/render_cinema_chunked.py")
        idx_postgrade = run_block.index("scripts/cinema_postgrade.py")
        self.assertLess(idx_verify, idx_heal)
        self.assertLess(idx_heal, idx_tt_chunked)
        self.assertLess(idx_tt_chunked, idx_postgrade)

    def test_cinema_chunked_boundary_math_and_pipeline_flow(self) -> None:
        import subprocess
        import render_cinema_chunked as rcc

        # 1) Exact non-overlapping contiguous chunk coverage for 915 frames @ 150/chunk
        ranges = rcc.compute_chunk_ranges(915, 150)
        self.assertEqual(
            ranges,
            [
                (0, 0, 149),
                (1, 150, 299),
                (2, 300, 449),
                (3, 450, 599),
                (4, 600, 749),
                (5, 750, 899),
                (6, 900, 914),
            ],
        )
        self.assertEqual(sum(e - s + 1 for _, s, e in ranges), 915)
        for (_, _s1, e1), (_, s2, _e2) in zip(ranges, ranges[1:]):
            self.assertEqual(e1 + 1, s2, "Chunks must have zero gaps and zero overlaps")

        # Edge cases
        self.assertEqual(rcc.compute_chunk_ranges(1, 150), [(0, 0, 0)])
        self.assertEqual(rcc.compute_chunk_ranges(150, 150), [(0, 0, 149)])
        self.assertEqual(rcc.compute_chunk_ranges(151, 150), [(0, 0, 149), (1, 150, 150)])
        self.assertEqual(rcc.compute_chunk_ranges(300, 150), [(0, 0, 149), (1, 150, 299)])

        # 2) Mocked full run: single pre-bundle, master WAV export, --muted chunks, retry-once, concat -c copy
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            props_p = tmp / "props.json"
            props_p.write_text(
                json.dumps(
                    {
                        "slug": "chunk-test",
                        "platform": "tiktok",
                        "fps": 60,  # legacy value must normalize to 30fps
                        "probedAudioDurationSec": 10.0,
                        "script": {"slug": "chunk-test", "platform": "tiktok", "scenes": []},
                        "timings": {"fps": 60, "totalFrames": 600, "scenes": [], "words": []},
                    }
                ),
                encoding="utf-8",
            )
            calls: list[list[str]] = []
            chunk1_attempts = 0

            def _mock_runner(cmd, _timeout):
                nonlocal chunk1_attempts
                c = [str(x) for x in cmd]
                calls.append(c)
                if "bundle" in c:
                    return subprocess.CompletedProcess(c, 0, "bundled ok", "")
                if "compositions" in c:
                    return subprocess.CompletedProcess(c, 0, "AtharFactoryVideo    30    1080x1920    306 (10.20 sec)\n", "")
                if "--codec=wav" in c:
                    wav_out = Path(c[c.index("AtharFactoryVideo") + 1])
                    wav_out.write_bytes(b"RIFF" + b"\x00" * 512)
                    return subprocess.CompletedProcess(c, 0, "wav ok", "")
                if any(a.startswith("--frames=") for a in c):
                    out_chunk = Path(c[c.index("AtharFactoryVideo") + 1])
                    if "--frames=150-299" in c and chunk1_attempts == 0:
                        chunk1_attempts += 1
                        return subprocess.CompletedProcess(c, 1, "", "simulated transient chromium crash")
                    out_chunk.write_bytes(b"mp4chunk" * 80)
                    return subprocess.CompletedProcess(c, 0, "chunk ok", "")
                if "concat" in c:
                    out_v = Path(c[-1])
                    out_v.write_bytes(b"concatmp4" * 120)
                    return subprocess.CompletedProcess(c, 0, "concat ok", "")
                return subprocess.CompletedProcess(c, 0, "", "")

            out_raw = tmp / "cinema_raw.mp4"
            out_wav = tmp / "cinema_audio.wav"
            rep = rcc.run_chunked_cinema_render(
                props_path=props_p,
                out_video=out_raw,
                bundle_dir=tmp / "bundle",
                chunks_dir=tmp / "chunks",
                audio_out=out_wav,
                chunk_frames=150,
                motion_blur_samples=6,
                concurrency=2,
                crf=16,
                target_fps=30,
                runner=_mock_runner,
            )
            self.assertEqual(rep["total_frames"], 306)
            self.assertEqual(rep["chunk_count"], 3)
            self.assertEqual(rep["audio_mode"], "separate_wav")
            self.assertEqual(chunk1_attempts, 1, "Transient chunk crash must retry once and succeed")
            self.assertEqual(sum(1 for c in calls if "bundle" in c), 1, "Project must be bundled ONCE")
            frame_flags = [next(a for a in c if a.startswith("--frames=")) for c in calls if any(a.startswith("--frames=") for a in c)]
            self.assertEqual(frame_flags, ["--frames=0-149", "--frames=150-299", "--frames=150-299", "--frames=300-305"])
            for c in calls:
                if any(a.startswith("--frames=") for a in c):
                    self.assertIn("--muted", c)
                    self.assertIn("--concurrency=2", c)
                    self.assertIn("--crf=16", c)
            self.assertTrue(out_raw.is_file())
            self.assertTrue(out_wav.is_file())

    def test_cinema_chunked_audio_only_props_and_timeout_handling(self) -> None:
        import contextlib
        import subprocess
        import render_cinema_chunked as rcc

        # 1) _default_run_cmd catches subprocess.TimeoutExpired cleanly (bytes & str outputs)
        with mock.patch(
            "render_cinema_chunked.subprocess.run",
            side_effect=subprocess.TimeoutExpired(
                cmd=["npx", "remotion", "render"],
                timeout=600,
                output=b"partial stdout",
                stderr=b"partial stderr",
            ),
        ):
            res = rcc._default_run_cmd(["npx", "remotion", "render"], timeout_sec=600)
        self.assertEqual(res.returncode, 124)
        self.assertIn("partial stdout", res.stdout)
        self.assertIn("partial stderr", res.stderr)
        self.assertIn("timed out after 600s", res.stderr)

        # 2) Verify audio-props.json vs cinema-props.json isolation, timeouts (600s / 1800s), and live logs
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            props_p = tmp / "props.json"
            props_p.write_text(
                json.dumps(
                    {
                        "slug": "timeout-test",
                        "platform": "tiktok",
                        "fps": 30,
                        "probedAudioDurationSec": 6.0,
                        "script": {"slug": "timeout-test", "platform": "tiktok", "scenes": []},
                        "timings": {"fps": 30, "totalFrames": 180, "scenes": [], "words": []},
                    }
                ),
                encoding="utf-8",
            )
            recorded: list[tuple[list[str], int, Optional[str], Optional[dict]]] = []

            def _inspecting_runner(cmd, timeout_sec):
                c = [str(x) for x in cmd]
                props_name = None
                props_data = None
                for arg in c:
                    if arg.startswith("--props="):
                        pp = Path(arg.split("=", 1)[1])
                        props_name = pp.name
                        props_data = json.loads(pp.read_text(encoding="utf-8"))
                        break
                recorded.append((c, int(timeout_sec), props_name, props_data))
                if "bundle" in c:
                    return subprocess.CompletedProcess(c, 0, "ok", "")
                if "compositions" in c:
                    return subprocess.CompletedProcess(c, 0, "AtharFactoryVideo    30    1080x1920    186 (6.20 sec)\n", "")
                if "--codec=wav" in c:
                    wav_out = Path(c[c.index("AtharFactoryVideo") + 1])
                    wav_out.write_bytes(b"RIFF" + b"\x00" * 512)
                    return subprocess.CompletedProcess(c, 0, "wav ok", "")
                if any(a.startswith("--frames=") for a in c):
                    out_chunk = Path(c[c.index("AtharFactoryVideo") + 1])
                    out_chunk.write_bytes(b"mp4chunk" * 80)
                    return subprocess.CompletedProcess(c, 0, "chunk ok", "")
                if "concat" in c:
                    out_v = Path(c[-1])
                    out_v.write_bytes(b"concatmp4" * 120)
                    return subprocess.CompletedProcess(c, 0, "concat ok", "")
                return subprocess.CompletedProcess(c, 0, "", "")

            stdout_buf = io.StringIO()
            with contextlib.redirect_stdout(stdout_buf):
                rep_ok = rcc.run_chunked_cinema_render(
                    props_path=props_p,
                    out_video=tmp / "raw_ok.mp4",
                    bundle_dir=tmp / "bundle_ok",
                    chunks_dir=tmp / "chunks_ok",
                    audio_out=tmp / "audio_ok.wav",
                    chunk_frames=150,
                    motion_blur_samples=6,
                    runner=_inspecting_runner,
                )
            self.assertEqual(rep_ok["audio_mode"], "separate_wav")
            audio_calls = [r for r in recorded if "--codec=wav" in r[0]]
            chunk_calls = [r for r in recorded if any(a.startswith("--frames=") for a in r[0])]
            self.assertEqual(len(audio_calls), 1)
            self.assertEqual(audio_calls[0][1], 600)
            self.assertEqual(audio_calls[0][2], "audio-props.json")
            self.assertIs(audio_calls[0][3]["audio_only_export"], True)
            self.assertEqual(audio_calls[0][3]["cinema_motion_blur_samples"], 1)

            self.assertEqual(len(chunk_calls), 2)
            for _, t_out, p_name, p_data in chunk_calls:
                self.assertEqual(t_out, 1800)
                self.assertEqual(p_name, "cinema-props.json")
                self.assertIs(p_data["audio_only_export"], False)
                self.assertEqual(p_data["cinema_motion_blur_samples"], 6)

            logs = stdout_buf.getvalue()
            self.assertIn("START at", logs)
            self.assertIn("END at", logs)

            # 3) Timeout in Step 2/4 triggers clean fallback to embedded PCM-16 MKV chunks
            fb_recorded: list[tuple[list[str], Optional[dict]]] = []

            def _timeout_wav_runner(cmd, _timeout_sec):
                c = [str(x) for x in cmd]
                props_data = None
                for arg in c:
                    if arg.startswith("--props="):
                        props_data = json.loads(Path(arg.split("=", 1)[1]).read_text(encoding="utf-8"))
                        break
                fb_recorded.append((c, props_data))
                if "bundle" in c:
                    return subprocess.CompletedProcess(c, 0, "ok", "")
                if "compositions" in c:
                    return subprocess.CompletedProcess(c, 0, "AtharFactoryVideo    30    1080x1920    186 (6.20 sec)\n", "")
                if "--codec=wav" in c:
                    return subprocess.CompletedProcess(c, 124, "", "Command timed out after 600s")
                if any(a.startswith("--frames=") for a in c):
                    out_chunk = Path(c[c.index("AtharFactoryVideo") + 1])
                    out_chunk.write_bytes(b"mkvchunk" * 80)
                    return subprocess.CompletedProcess(c, 0, "chunk ok", "")
                if "concat" in c:
                    out_v = Path(c[-1])
                    out_v.write_bytes(b"concatmkv" * 120)
                    return subprocess.CompletedProcess(c, 0, "concat ok", "")
                return subprocess.CompletedProcess(c, 0, "", "")

            rep_fb = rcc.run_chunked_cinema_render(
                props_path=props_p,
                out_video=tmp / "raw_fb.mkv",
                bundle_dir=tmp / "bundle_fb",
                chunks_dir=tmp / "chunks_fb",
                audio_out=tmp / "audio_fb.wav",
                chunk_frames=150,
                motion_blur_samples=6,
                runner=_timeout_wav_runner,
            )
            self.assertEqual(rep_fb["audio_mode"], "embedded_pcm_mkv")
            fb_chunks = [r for r in fb_recorded if any(a.startswith("--frames=") for a in r[0])]
            self.assertEqual(len(fb_chunks), 2)
            for c, p_data in fb_chunks:
                self.assertIn("--audio-codec=pcm-16", c)
                self.assertNotIn("--muted", c)
                self.assertIs(p_data["audio_only_export"], False)
                self.assertEqual(p_data["cinema_motion_blur_samples"], 6)

    def test_cinema_postgrade_synthetic_clip_halation_grade_grain_and_luma(self) -> None:
        import subprocess
        import numpy as np
        import cinema_postgrade as cpg

        ffmpeg_bin = cpg.resolve_ffmpeg_bin()
        ffprobe_bin = cpg.resolve_ffprobe_bin()
        fg = cpg.build_cinema_filtergraph()
        for token in (
            "format=gbrp",
            "lutyuv",
            "lutrgb",
            "gblur=sigma=14.0",
            "blend=all_mode=screen:all_opacity=0.20",
            "colorbalance",
            "noise=alls=4:allf=t+u",
            "format=yuv420p[vout]",
        ):
            self.assertIn(token, fg)

        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            src_mp4 = tmp / "synthetic_src.mp4"
            src_wav = tmp / "synthetic_audio.wav"
            out_mp4 = tmp / "synthetic_graded.mp4"
            rep_json = tmp / "postgrade_report.json"

            # Create tiny 1-second 360x640 @ 30fps exact dark-charcoal (#161B24 = RGB 22,27,36) clip with gold highlight patch
            gen_v = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=#161B24:s=360x640:r=30:d=1",
                    "-vf",
                    "drawbox=x=80:y=180:w=200:h=160:color=#F2C94C:t=fill,drawbox=x=120:y=380:w=120:h=40:color=#FAF6EE:t=fill",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    str(src_mp4),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(gen_v.returncode, 0, f"Synthetic clip generation failed: {gen_v.stderr}")

            # 1-second synthetic audio tone (simulates master cinema_audio.wav)
            gen_a = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:duration=1",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    str(src_wav),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(gen_a.returncode, 0, f"Synthetic WAV generation failed: {gen_a.stderr}")

            rep = cpg.apply_cinema_postgrade(
                input_video=src_mp4,
                output_video=out_mp4,
                audio_path=src_wav,
                report_json=rep_json,
            )
            self.assertTrue(out_mp4.is_file() and out_mp4.stat().st_size > 1000)
            self.assertEqual(rep["audio_muxed"], "external_wav")
            self.assertGreaterEqual(rep["post_mean_luma"], 22.0, f"Postgrade crushed luminance: {rep}")
            self.assertTrue(rep_json.is_file())

            # Measure dark shadow region RGB directly to verify ZERO purple/magenta cast
            raw_res = subprocess.run(
                [
                    ffmpeg_bin,
                    "-v",
                    "error",
                    "-i",
                    str(out_mp4),
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ],
                capture_output=True,
                check=True,
            )
            frame_rgb = np.frombuffer(raw_res.stdout, dtype=np.uint8).reshape((640, 360, 3)).astype(np.float32)
            shadow_crop = frame_rgb[10:70, 10:70]
            mean_r, mean_g, mean_b = [float(v) for v in shadow_crop.mean(axis=(0, 1))]
            self.assertLess(
                mean_r - mean_g,
                6.0,
                f"Red/magenta lift detected in dark charcoal shadows: RGB=({mean_r:.2f}, {mean_g:.2f}, {mean_b:.2f})",
            )
            self.assertLess(
                ((mean_r + mean_b) / 2.0) - mean_g,
                10.0,
                f"Purple/magenta cast detected in dark charcoal shadows: RGB=({mean_r:.2f}, {mean_g:.2f}, {mean_b:.2f})",
            )
            self.assertGreaterEqual(rep["post_mean_luma"], 18.0)

            probe_res = subprocess.run(
                [
                    ffprobe_bin,
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate",
                    "-of",
                    "json",
                    str(out_mp4),
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            probe_data = json.loads(probe_res.stdout)
            v_stream = next(s for s in probe_data["streams"] if s["codec_type"] == "video")
            a_stream = next(s for s in probe_data["streams"] if s["codec_type"] == "audio")
            self.assertEqual(v_stream["codec_name"], "h264")
            self.assertEqual(v_stream["pix_fmt"], "yuv420p")
            self.assertEqual((v_stream["width"], v_stream["height"]), (360, 640))
            self.assertEqual(v_stream["r_frame_rate"], "30/1")
            self.assertEqual(a_stream["codec_name"], "aac")

    def test_cinema_p1_polish_split_wipe_vector_prism_pacing_and_broll_preserve(self) -> None:
        # 1) SplitWipe must NEVER emit "الفخ" placeholder headline or "المسار المكلف" filler
        scenes_split = [
            {
                "id": "Scene01",
                "display_text": "لكن الحقيقة مخفية عنك",
                "displayText": "لكن الحقيقة مخفية عنك",
                "emotion": "tension",
                "visual_mode": "editorial_scene_full",
                "estimatedDurationSec": 2.4,
                "comparisonData": {"sideALabel": "الفخ", "sideBLabel": "الحقيقة", "positiveSide": "B"},
                "motion_spec": {"stage_type": "split_wipe"},
            },
            {
                "id": "Scene02",
                "display_text": "الأغلب يتبع العادة القديمة بينما القلة تصنع النظام الجديد",
                "displayText": "الأغلب يتبع العادة القديمة بينما القلة تصنع النظام الجديد",
                "emotion": "revelation",
                "visual_mode": "editorial_scene_full",
                "estimatedDurationSec": 2.8,
            },
            {
                "id": "Scene03",
                "display_text": "الحقيقة تظهر عند التوقف.",
                "displayText": "الحقيقة تظهر عند التوقف.",
                "emotion": "calm",
                "visual_mode": "editorial_scene_full",
                "estimatedDurationSec": 2.2,
            },
        ]
        cloud_director.assign_shorts_motion_specs(scenes_split, is_short_or_fast_test=True)
        # Scene01 lacked two real contrast clauses -> MUST NOT stay split_wipe or carry "الفخ" placeholder
        self.assertNotEqual(scenes_split[0]["motion_spec"]["stage_type"], "split_wipe")
        self.assertIsNone(scenes_split[0].get("comparisonData"))
        # Scene02 has two genuine contrast clauses -> keeps real Arabic contrast copy
        self.assertEqual(scenes_split[1]["motion_spec"]["stage_type"], "split_wipe")
        comp2 = scenes_split[1]["comparisonData"]
        self.assertNotEqual(comp2["sideALabel"], "الفخ")
        self.assertNotIn("المسار المكلف", json.dumps(comp2, ensure_ascii=False))
        self.assertGreaterEqual(len(comp2["sideALabel"].split()), 2)
        self.assertGreaterEqual(len(comp2["sideBLabel"].split()), 2)

        # 2) Consecutive vector_prism beats capped <= 2 (Cinema-First budget!) with progressive active_index (0, 1)
        shared_nodes = [
            {"id": "n1", "label_ar": "الإشارة الأولى", "icon_shape": "brain", "x": 0.24, "y": 0.34},
            {"id": "n2", "label_ar": "الحاجز النفسي", "icon_shape": "barrier", "x": 0.52, "y": 0.50},
            {"id": "n3", "label_ar": "القرار الواعي", "icon_shape": "shield", "x": 0.78, "y": 0.32},
        ]
        vp_scenes = [
            {
                "id": f"Scene0{i+1}",
                "display_text": f"النقطة {i+1} تكشف سلوكاً متكرراً",
                "displayText": f"النقطة {i+1} تكشف سلوكاً متكرراً",
                "visual_mode": "editorial_scene_full",
                "estimatedDurationSec": 2.4,
                "motion_spec": {"stage_type": "vector_prism", "nodes": shared_nodes},
            }
            for i in range(4)
        ]
        cloud_director.assign_shorts_motion_specs(vp_scenes, is_short_or_fast_test=True)
        vp_stages = [s["motion_spec"]["stage_type"] for s in vp_scenes]
        self.assertEqual(vp_stages.count("vector_prism"), 2)
        self.assertEqual([vp_scenes[i]["motion_spec"]["active_index"] for i in range(2)], [0, 1])
        self.assertNotEqual(vp_scenes[2]["motion_spec"]["stage_type"], "vector_prism")
        self.assertNotEqual(vp_scenes[3]["motion_spec"]["stage_type"], "vector_prism")

        # 3) Static image beats > 3.5s are split both pre-prosody and post-prosody
        long_pre = [
            {
                "id": "Scene01",
                "display_text": "هذه جملة طويلة تشرح سبب تكرار أخطاء الأجداد دون وعي في حياتنا اليومية",
                "displayText": "هذه جملة طويلة تشرح سبب تكرار أخطاء الأجداد دون وعي في حياتنا اليومية",
                "visual_mode": "editorial_scene_full",
                "media_url": "assets/demo/long.png",
                "estimatedDurationSec": 8.0,
            }
        ]
        cloud_director.assign_shorts_motion_specs(long_pre, is_short_or_fast_test=True)
        self.assertGreaterEqual(len(long_pre), 3)
        for s in long_pre:
            self.assertLessEqual(float(s["estimatedDurationSec"]), 3.5)

        script_post = {
            "fps": 30,
            "scenes": [
                {
                    "id": "Scene01",
                    "display_text": "نحن نعيد نفس الاختيارات القديمة كل يوم بلا توقف تقريباً",
                    "displayText": "نحن نعيد نفس الاختيارات القديمة كل يوم بلا توقف تقريباً",
                    "visual_mode": "editorial_scene_full",
                    "media_url": "assets/demo/static100.png",
                    "motion_spec": {"stage_type": "editorial_scene_full"},
                }
            ],
        }
        timings_post = {
            "fps": 30,
            "totalFrames": 240,
            "scenes": [{"sceneId": "Scene01", "startFrame": 0, "endFrame": 240, "durationFrames": 240, "startMs": 0, "endMs": 8000}],
            "words": [
                {"word": w, "sceneId": "Scene01", "startFrame": i * 24, "endFrame": (i + 1) * 24}
                for i, w in enumerate("نحن نعيد نفس الاختيارات القديمة كل يوم بلا توقف تقريباً".split())
            ],
        }
        inserted = cloud_director.enforce_max_static_hold_pacing(script_post, timings_post, max_hold_sec=3.5)
        self.assertGreaterEqual(inserted, 2)
        self.assertEqual(timings_post["scenes"][0]["startFrame"], 0)
        self.assertEqual(timings_post["scenes"][-1]["endFrame"], 240)
        for ts in timings_post["scenes"]:
            self.assertLessEqual(ts["durationFrames"] / 30.0, 3.5)

        # 4) Vision critic preserves valid Pixabay broll_video when semantic > 4 and artifact > 4
        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            out = Path(td) / "out"
            (pub / "assets" / "demo").mkdir(parents=True)
            (pub / "assets" / "demo" / "s1.png").write_bytes(_make_png_bytes(rgb=(36, 40, 48)))
            broll_scenes = [
                {"id": "Scene01", "visual_mode": "broll_video", "display_text": "حركة المدينة في الليل", "media_url": "assets/demo/s1.png"},
            ]
            regen_called = False

            def fake_vision_mild(_b, _p):
                return {
                    "global_audit": {"global_cohesion_score": 7.5, "hook_impact_score": 8.0, "style_harmony_note": "ok", "monotonous_runs": [], "flagged_beats": []},
                    "beats": [
                        {
                            "beat_index": 1,
                            "beat_id": "Scene01",
                            "semantic_alignment": 6,
                            "aesthetic_integration": 6,
                            "artifact_free": 8,
                            "is_duplicate": False,
                            "repair_action": "replace_broll_with_editorial_scene",
                            "rewritten_prompt": "night street lamp",
                        }
                    ],
                }

            def fake_regen_never(_sc, _act, _pr):
                nonlocal regen_called
                regen_called = True
                return None

            res_broll = run_global_local_vision_critic(
                broll_scenes,
                slug="keep-broll",
                public_dir=pub,
                out_dir=out,
                vision_caller=fake_vision_mild,
                regenerate_fn=fake_regen_never,
            )
            self.assertTrue(res_broll.passed)
            self.assertFalse(regen_called, "Valid broll_video (semantic=6, artifact=8) must NOT be replaced!")
            self.assertEqual(broll_scenes[0]["visual_mode"], "broll_video")
            self.assertEqual(res_broll.beat_verdicts[0].repair_action, "keep")

    def test_p2_resilience_black_video_rejection_4006_photo_fallback_duration_lock_and_prism(self) -> None:
        import verify_render_assets
        import prerender_visual_heal
        from engine.visual.depth_parallax_engine import _is_scene_depth_candidate

        # 1) verify_render_assets HARD-REJECTS a pitch-black video (mean=0.5, std=0.4)
        #    and auto-repair replaces it cleanly with a verified local dark-editorial photo!
        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            ep_dir = pub / "assets" / "dark-vid-ep"
            ep_dir.mkdir(parents=True)
            black_mp4 = ep_dir / "Scene10_fb_pix_t2_pixabay_88492.mp4"
            black_mp4.write_bytes(b"\x00" * 4096)
            good_photo = ep_dir / "Scene10_editorial_backup.png"
            im = Image.new("RGB", (320, 480), (42, 46, 56))
            ImageDraw.Draw(im).ellipse((60, 120, 260, 360), fill=(212, 175, 55))
            im.save(good_photo, format="PNG")

            dark_stats = {
                "mean_luminance": 0.5,
                "min_mean_luminance": 0.1,
                "std_dev": 0.4,
                "min_std_dev": 0.3,
                "chroma_green_ratio": 0.0,
                "chroma_blue_ratio": 0.0,
                "samples_checked": 3.0,
                "dark_sample_count": 3.0,
            }
            with mock.patch("engine.media.asset_guard.inspect_video_sampled_frames", return_value=(dark_stats, None)):
                res_strict = verify_render_assets.inspect_asset_file(
                    "assets/dark-vid-ep/Scene10_fb_pix_t2_pixabay_88492.mp4",
                    scene_id="Scene10",
                    field="video_url",
                    public_dir=pub,
                )
                self.assertFalse(res_strict.passed)
                self.assertIn("dark_black_video", res_strict.reason)

                script_fix = {
                    "slug": "dark-vid-ep",
                    "platform": "tiktok",
                    "scenes": [
                        {
                            "id": "Scene10",
                            "visual_mode": "broll_video",
                            "video_url": "assets/dark-vid-ep/Scene10_fb_pix_t2_pixabay_88492.mp4",
                            "display_text": "مشهد اختباري",
                        }
                    ],
                }
                ok_repaired, _checks, errs_repaired = verify_render_assets.verify_script_assets(
                    script_fix,
                    public_dir=pub,
                    auto_repair=True,
                    strict=True,
                )
                self.assertTrue(ok_repaired, f"Expected clean photo replacement, got errors: {errs_repaired}")
                self.assertEqual(script_fix["scenes"][0].get("video_url", ""), "")
                self.assertEqual(script_fix["scenes"][0]["media_url"], "assets/dark-vid-ep/Scene10_editorial_backup.png")
                self.assertEqual(script_fix["scenes"][0]["visual_mode"], "editorial_scene_full")

        # 2) Cloudflare 4006 fallback on Shorts downloads local photos (NOT 15 Pixabay MP4s)
        #    so Phase 2 depth_parallax_engine.py receives eligible local editorial images!
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "public" / "assets" / "ep4006"
            photo_bytes = _make_png_bytes(width=512, height=768, rgb=(48, 52, 64))
            # Make each fake photo visually distinct so dHash uniqueness accepts all 4
            def _distinct_photo(idx: int) -> bytes:
                img = Image.new("RGB", (512, 768), (38 + idx * 18, 42 + idx * 12, 54 + idx * 8))
                dr = ImageDraw.Draw(img)
                dr.rectangle((40 + idx * 40, 80, 220 + idx * 40, 320 + idx * 60), fill=(212, 175, 55))
                dr.ellipse((60, 420 - idx * 35, 320, 680 - idx * 35), fill=(198, 48, 48))
                b = io.BytesIO()
                img.save(b, format="JPEG")
                return b.getvalue()

            photo_map = {f"https://images.unsplash.test/p{i}.jpg": _distinct_photo(i) for i in range(4)}
            calls_seen: list[str] = []

            def fake_json(url: str, _headers: dict, _timeout: float) -> dict:
                calls_seen.append(url)
                if "api.unsplash.com" in url:
                    return {
                        "results": [
                            {
                                "id": f"u{i}",
                                "width": 1080,
                                "height": 1920,
                                "alt_description": f"dark office psychology architecture {i}",
                                "urls": {"regular": f"https://images.unsplash.test/p{i}.jpg"},
                            }
                            for i in range(4)
                        ]
                    }
                if "pixabay.com/api/videos" in url:
                    return {
                        "hits": [
                            {
                                "id": 999,
                                "tags": "dark room shadow night city",
                                "duration": 8,
                                "videos": {"large": {"url": "https://pixabay.test/v999.mp4", "width": 1920, "height": 1080, "size": 1_000_000}},
                            }
                        ]
                    }
                return {"hits": []}

            def fake_post(*_args, **_kwargs):
                return 429, {"content-type": "application/json"}, b'{"errors":[{"code":4006,"message":"Daily free limit of 10,000 neurons exceeded"}]}'

            ep4006 = {
                "slug": "ep4006",
                "platform": "tiktok",
                "title": "لماذا يعشق عقلك الألم الذي يعرفه",
                "scenes": [
                    {
                        "id": f"Scene0{i + 1}",
                        "visual_mode": "editorial_scene_full",
                        "display_text": f"مشهد رقم {i + 1} عن العقل البشري",
                        "literal_prop_prompt": f"dark quiet hallway shadow architecture angle {i + 1}",
                        "estimatedDurationSec": 3.0,
                    }
                    for i in range(4)
                ],
            }
            audit = asset_guard.source_episode_visual_assets(
                ep4006,
                output_dir=out_dir,
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                pixabay_api_key="pix-key",
                unsplash_access_key="un-key",
                http_post=fake_post,
                http_get_json=fake_json,
                http_get_bytes=lambda u, _t: photo_map.get(u, photo_bytes),
            )
            self.assertTrue(audit["cf_quota_exhausted"])
            self.assertEqual(audit["pixabay_videos"], 0, "4006 fallback on Shorts MUST prefer local photos over Pixabay MP4s!")
            self.assertGreaterEqual(audit["unsplash"], 3)
            for sc in ep4006["scenes"]:
                self.assertEqual(sc["visual_mode"], "editorial_scene_full")
                self.assertFalse(sc.get("video_url"))
                self.assertTrue(str(sc.get("media_url") or "").endswith(".jpg"))
                self.assertTrue(_is_scene_depth_candidate(sc, is_short=True))

        # 3) Hard audio-video duration lock: stale 1066f (35.53s) clamped strictly to 31.425s + 6f = 949f (<=0.3s drift)
        stale_timings = {
            "fps": 30,
            "totalFrames": 1066,
            "totalMs": 35533,
            "audioDurationMs": 35533,
            "scenes": [
                {"sceneId": "Scene01", "startFrame": 0, "endFrame": 533, "durationFrames": 533, "startMs": 0, "endMs": 17767},
                {"sceneId": "Scene02", "startFrame": 533, "endFrame": 1066, "durationFrames": 533, "startMs": 17767, "endMs": 35533},
            ],
            "words": [
                {"word": "آخر", "sceneId": "Scene02", "startMs": 34000, "endMs": 35200, "startFrame": 1020, "endFrame": 1056},
            ],
        }
        locked_frames, changed = cloud_director.lock_timings_to_audio_duration(
            stale_timings,
            31.425,
            30,
            tail_hold_frames=6,
        )
        self.assertTrue(changed)
        self.assertEqual(locked_frames, 949)
        self.assertEqual(stale_timings["totalFrames"], 949)
        self.assertEqual(stale_timings["scenes"][-1]["endFrame"], 949)
        self.assertLessEqual(stale_timings["words"][0]["endMs"], 31425)
        self.assertLessEqual(abs((locked_frames / 30.0) - 31.425), 0.3)

        # 4) Short Vision Critic neuron cap: max 1 pass x 2 worst beats, ONLY severe (semantic<=4 or artifact<=4)
        asset_guard.reset_cf_quota_circuit_breaker()
        with tempfile.TemporaryDirectory() as td:
            pub = Path(td) / "public"
            out = Path(td) / "out"
            img_dir = pub / "assets" / "capshort"
            img_dir.mkdir(parents=True)
            s_scenes = []
            for idx in range(5):
                p = img_dir / f"s{idx + 1}.png"
                p.write_bytes(_make_png_bytes(rgb=(36 + idx * 8, 38, 46)))
                s_scenes.append({"id": f"Scene0{idx + 1}", "visual_mode": "editorial_scene_full", "media_url": f"assets/capshort/{p.name}", "display_text": "اختبار"})
            rep_short: list[str] = []

            def fake_vision_short(_b, _p):
                return {
                    "global_audit": {"global_cohesion_score": 5.0, "hook_impact_score": 5.0, "flagged_beats": []},
                    "beats": [
                        {"beat_index": 1, "beat_id": "Scene01", "semantic_alignment": 6, "aesthetic_integration": 5, "artifact_free": 7, "is_duplicate": False, "repair_action": "regenerate_editorial_scene"},
                        {"beat_index": 2, "beat_id": "Scene02", "semantic_alignment": 2, "aesthetic_integration": 5, "artifact_free": 8, "is_duplicate": False, "repair_action": "regenerate_editorial_scene"},
                        {"beat_index": 3, "beat_id": "Scene03", "semantic_alignment": 5, "aesthetic_integration": 5, "artifact_free": 3, "is_duplicate": False, "repair_action": "regenerate_editorial_scene"},
                        {"beat_index": 4, "beat_id": "Scene04", "semantic_alignment": 4, "aesthetic_integration": 4, "artifact_free": 4, "is_duplicate": False, "repair_action": "regenerate_editorial_scene"},
                        {"beat_index": 5, "beat_id": "Scene05", "semantic_alignment": 9, "aesthetic_integration": 9, "artifact_free": 9, "is_duplicate": False, "repair_action": "keep"},
                    ],
                }

            vc_short = run_global_local_vision_critic(
                s_scenes,
                slug="capshort",
                public_dir=pub,
                out_dir=out,
                max_repair_passes=2,
                max_repairs_per_pass=4,
                strict_short_broll=True,
                vision_caller=fake_vision_short,
                regenerate_fn=lambda sc, _a, _pr: (rep_short.append(str(sc["id"])), {**sc})[1],
            )
            self.assertEqual(vc_short.repair_passes_used, 1)
            self.assertEqual(rep_short, ["Scene02", "Scene03"])

        # 5) assign_shorts_motion_specs matches vector_prism nodes strictly to consecutive beat count (2 beats -> 2 cards!)
        vp_scenes = [
            {
                "id": "Scene04",
                "display_text": "أولاً العقل يألف الألم القديم",
                "estimatedDurationSec": 2.4,
                "motion_spec": {
                    "stage_type": "vector_prism",
                    "nodes": [
                        {"id": "n1", "label_ar": "ألفة الألم", "icon_shape": "brain", "x": 0.3, "y": 0.25},
                        {"id": "n2", "label_ar": "الخوف المجهول", "icon_shape": "barrier", "x": 0.7, "y": 0.50},
                        {"id": "n3", "label_ar": "تكسير الحلقة", "icon_shape": "shield", "x": 0.3, "y": 0.75},
                    ],
                },
            },
            {
                "id": "Scene05",
                "display_text": "ثانياً يرفض التغيير المجهول",
                "estimatedDurationSec": 2.4,
                "motion_spec": {
                    "stage_type": "vector_prism",
                    "nodes": [
                        {"id": "n1", "label_ar": "ألفة الألم", "icon_shape": "brain", "x": 0.3, "y": 0.25},
                        {"id": "n2", "label_ar": "الخوف المجهول", "icon_shape": "barrier", "x": 0.7, "y": 0.50},
                    ],
                },
            },
        ]
        cloud_director.assign_shorts_motion_specs(vp_scenes, is_short_or_fast_test=True)
        vp_run = [s for s in vp_scenes if (s.get("motion_spec") or {}).get("stage_type") == "vector_prism"]
        self.assertEqual(len(vp_run), 2)
        self.assertEqual(len(vp_run[0]["motion_spec"]["nodes"]), 2)
        self.assertEqual(len(vp_run[1]["motion_spec"]["nodes"]), 2)
        self.assertEqual([s["motion_spec"]["active_index"] for s in vp_run], [0, 1])

        # 6) prerender_visual_heal inspects split `_cut1` video beats for `border_letterbox_leak`
        cut_targets = prerender_visual_heal.find_programmatic_beats(
            {
                "platform": "tiktok",
                "fps": 30,
                "script": {
                    "scenes": [
                        {"id": "Scene02_cut1", "visual_mode": "broll_video", "video_url": "assets/demo/c1.mp4", "estimatedDurationSec": 3.0},
                    ]
                },
            }
        )
        self.assertTrue(any(t["scene_id"] == "Scene02_cut1" and t["stage_type"] == "split_video" for t in cut_targets))

    def test_phase2_max_cinema_budget_flux_2x_nvidia_dark_grade_arabic_and_moody_heal(self) -> None:
        import time
        import yaml
        import prerender_visual_heal

        # 1) Cinema-First Stage Budget on a 14-beat Short (previously 9/14 cards -> now <= 5, >= 60% visual 3D!)
        scenes_14 = [
            {"id": "Scene01", "display_text": "لماذا يسرق هاتفك تركيزك؟", "emotion": "hook", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "hero_kinetic"}, "literal_prop_prompt": "hand reaching matte dark smartphone on desk"},
            {"id": "Scene02", "display_text": "تظن أنك تسيطر بينما العادة تقودك.", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "split_wipe"}, "comparisonData": {"sideALabel": "العادة التلقائية", "sideBLabel": "الوعي البطيء", "positiveSide": "B"}},
            {"id": "Scene03", "display_text": "حقيقة صادمة تبدأ في الصباح", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "hero_kinetic"}},
            {"id": "Scene04", "display_text": "تهدر 80% من طاقتك الذهنية.", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "gauge_barrier", "initial_pct": 80, "final_pct": 80}},
            {"id": "Scene05", "display_text": "خطأ يتكرر كل دقيقة", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "hero_kinetic"}},
            {"id": "Scene06", "display_text": "الخطوة الأولى اقطع الإشارة قبل فتح الهاتف صباحاً", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "vector_prism", "nodes": [{"id": "n1", "label_ar": "اقطع الإشارة قبل فتح", "icon_shape": "brain", "x": 0.3, "y": 0.3}, {"id": "n2", "label_ar": "احم تركيزك الصباحي", "icon_shape": "shield", "x": 0.7, "y": 0.6}]}},
            {"id": "Scene07", "display_text": "الخطوة الثانية أبعد الشاشة عن السرير", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "vector_prism", "nodes": [{"id": "n1", "label_ar": "اقطع الإشارة قبل فتح", "icon_shape": "brain", "x": 0.3, "y": 0.3}, {"id": "n2", "label_ar": "احم تركيزك الصباحي", "icon_shape": "shield", "x": 0.7, "y": 0.6}]}},
            {"id": "Scene08", "display_text": "الخطوة الثالثة راقب قرارك", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "vector_prism", "nodes": [{"id": "n1", "label_ar": "خطوة", "icon_shape": "target", "x": 0.5, "y": 0.5}, {"id": "n2", "label_ar": "قرار", "icon_shape": "shield", "x": 0.5, "y": 0.7}]}},
            {"id": "Scene09", "display_text": "مقارنة ثانية زائدة عن الحد", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "split_wipe"}, "comparisonData": {"sideALabel": "التسرع اليومي", "sideBLabel": "الهدوء الواعي", "positiveSide": "B"}},
            {"id": "Scene10", "display_text": "الصمت يمنحك مساحة للتفكير العميق.", "visual_mode": "editorial_scene_full", "literal_prop_prompt": "quiet corridor under amber shaft of light"},
            {"id": "Scene11", "display_text": "الضوضاء تضعف ذاكرتك دون أن تشعر.", "visual_mode": "editorial_scene_full", "literal_prop_prompt": "commuter looking at dim glass window"},
            {"id": "Scene12", "display_text": "دماغك يتوق للمكافأة السريعة.", "visual_mode": "editorial_scene_full", "literal_prop_prompt": "person seated alone beside tungsten lamp"},
            {"id": "Scene13", "display_text": "راقب أول عشر دقائق من يومك.", "visual_mode": "editorial_scene_full", "literal_prop_prompt": "morning shadow across clean wooden table"},
            {"id": "Scene14", "display_text": "قرارك الصغير يصنع يومك.", "emotion": "loop", "visual_mode": "editorial_scene_full", "motion_spec": {"stage_type": "hero_kinetic"}},
        ]
        ms_stats = cloud_director.assign_shorts_motion_specs(scenes_14, is_short_or_fast_test=True)
        prog_total = sum(ms_stats[k] for k in ("hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism"))
        distinct_types = sum(1 for k in ("hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism") if ms_stats[k] > 0)
        self.assertLessEqual(prog_total, 5, f"Expected <= 5 programmatic card beats on 14-beat Short, got {ms_stats}")
        self.assertGreaterEqual(distinct_types, 3, f"Expected >= 3 distinct stage types, got {ms_stats}")
        self.assertLessEqual(ms_stats["hero_kinetic"], 2)
        self.assertLessEqual(ms_stats["split_wipe"], 1)
        self.assertLessEqual(ms_stats["gauge_barrier"], 1)
        self.assertLessEqual(ms_stats["vector_prism"], 2)
        # Visual 3D editorial beats >= 60% (at least 9 of 14!)
        ed_full_count = sum(1 for s in scenes_14 if (s.get("motion_spec") or {}).get("stage_type") == "editorial_scene_full")
        self.assertGreaterEqual(ed_full_count, 9)

        # Depth-engineered Flux art direction enriched cleanly
        enriched = cloud_director.enrich_scene_collage_direction(
            {"id": "Scene10", "display_text": "الصمت يمنحك مساحة للتفكير", "visual_mode": "editorial_scene_full", "literal_prop_prompt": "quiet corridor under amber lamp"},
            9, 14, used_broll_queries=set(), is_short_or_fast_test=True,
        )
        self.assertIn("35mm anamorphic dark-luxury documentary still", enriched["flux_prompt"])
        self.assertIn("natural depth separation", enriched["flux_prompt"])
        self.assertIn("zero text, zero watermarks", enriched["flux_prompt"])

        # 2) Arabic card phrase sanitizer fixes dangling "قبل فتح"
        san1 = cloud_director.sanitize_arabic_card_phrase("اقطع الإشارة قبل فتح الهاتف صباحاً", max_words=4)
        self.assertEqual(san1, "اقطع الإشارة قبل فتح الهاتف")
        san2 = cloud_director.sanitize_arabic_card_phrase("اقطع الإشارة قبل فتح", max_words=5)
        self.assertFalse(san2.endswith(("فتح", "قبل")))
        self.assertEqual(san2, "اقطع الإشارة")

        # 3) Flux 768x1344 + Lanczos upscale to 1080x1920 + HTTP 400 dim retry (576x1024, NO 4006 trip!)
        asset_guard.reset_cf_quota_circuit_breaker()
        seen_dims: list[tuple[str, bytes]] = []
        raw_576 = _make_png_bytes(width=576, height=1024, rgb=(70, 58, 42))

        def _fake_dim_retry_post(url, _hdrs, body, _timeout):
            seen_dims.append((url, body))
            if len(seen_dims) == 1:
                return 400, {"content-type": "application/json"}, b'{"errors":[{"message":"height exceeds max dimension 1024"}]}'
            return 200, {"content-type": "image/png"}, raw_576

        out_img, used_m = asset_guard.generate_cloudflare_flux_with_ladder(
            "solitary hand resting on dark wooden table",
            visual_mode="editorial_scene_full",
            orientation="portrait",
            account_id="acct",
            api_token="tok",
            http_post=_fake_dim_retry_post,
            sleep_fn=lambda _s: None,
        )
        self.assertIsNotNone(out_img)
        self.assertEqual(used_m, asset_guard.CLOUDFLARE_FLUX_PRIMARY_MODEL)
        self.assertFalse(asset_guard.is_cf_quota_exhausted(), "HTTP 400 dim error MUST NOT trip cf_quota_exhausted")
        self.assertIn(b"768", seen_dims[0][1])
        self.assertIn(b"1344", seen_dims[0][1])
        self.assertIn(b"576", seen_dims[1][1])
        self.assertIn(b"1024", seen_dims[1][1])
        with Image.open(io.BytesIO(out_img or b"")) as up_im:
            self.assertEqual(up_im.size, (1080, 1920))

        # 4) NVIDIA NIM Flux fallback: 0ms skip when unset, parses artifacts[0].base64 when set, + workflow secret wiring
        t0_nv = time.monotonic()
        nv_skip, nv_lbl = asset_guard.generate_nvidia_nim_flux_image("dark corridor lamp", api_key="")
        self.assertIsNone(nv_skip)
        self.assertEqual(nv_lbl, "")
        self.assertLess(time.monotonic() - t0_nv, 0.05)

        nv_b64 = base64.b64encode(raw_576).decode("ascii")
        nv_bytes, nv_used = asset_guard.generate_nvidia_nim_flux_image(
            "dark corridor lamp",
            orientation="portrait",
            api_key="nv-test-key",
            http_post=lambda _u, _h, _b, _t: (200, {"content-type": "application/json"}, json.dumps({"artifacts": [{"base64": nv_b64}]}).encode("utf-8")),
        )
        self.assertIsNotNone(nv_bytes)
        self.assertEqual(nv_used, "nvidia_nim_flux")
        with Image.open(io.BytesIO(nv_bytes or b"")) as nv_im:
            self.assertEqual(nv_im.size, (1080, 1920))

        wf_data = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8"))
        self.assertEqual(wf_data["jobs"]["draft"]["env"].get("NVIDIA_API_KEY"), "${{ secrets.NVIDIA_API_KEY }}")
        self.assertEqual(wf_data["jobs"]["render"]["env"].get("NVIDIA_API_KEY"), "${{ secrets.NVIDIA_API_KEY }}")

        # 5) Bright fallback photo (mean=149) deterministically dark-graded <= 105
        bright_bytes = _make_png_bytes(width=400, height=600, rgb=(149, 149, 149))
        graded_bytes = asset_guard.apply_dark_luxury_grade_bytes(bright_bytes, max_final_mean=105.0)
        graded_stats = asset_guard.compute_image_luminance_stats(Image.open(io.BytesIO(graded_bytes)))
        self.assertLessEqual(float(graded_stats["mean_luminance"]), 105.0)

        # 6) prerender_visual_heal passes moody dark-luxury depth_3d (mean=28.27, std=16.73, bright_pct=2.69)
        moody_res = prerender_visual_heal.evaluate_beat_health(
            [(
                {"scene_index": 1, "scene_id": "Scene02", "stage_type": "depth_3d", "mid_frame": 60},
                {"mean": 28.27, "std": 16.73, "bright_pct": 2.69, "border_min_mean": 18.0, "center_mean": 34.0, "frame_hash": "abcd1234"},
            )]
        )
        self.assertTrue(moody_res[0]["healthy"], f"Moody dark-luxury depth_3d must PASS: {moody_res}")

        # Even timeline distribution across 6 ready depth_3d scenes (start, middle, end)
        d3_props = {
            "platform": "tiktok",
            "fps": 30,
            "script": {
                "scenes": [
                    {
                        "id": f"Scene{i + 1:02d}",
                        "visual_mode": "editorial_scene_full",
                        "estimatedDurationSec": 2.5,
                        "depth_3d": {"ready": True, "fg_url": f"assets/ep/S{i}_fg.png", "bg_inpaint_url": f"assets/ep/S{i}_bg.jpg"},
                    }
                    for i in range(6)
                ]
            },
            "timings": {"fps": 30, "totalFrames": 450, "scenes": []},
        }
        dist_targets = prerender_visual_heal.find_programmatic_beats(d3_props, max_stills=8)
        dist_indices = [t["scene_index"] for t in dist_targets]
        self.assertEqual(len(dist_indices), 4)
        self.assertEqual(dist_indices[0], 0)
        self.assertEqual(dist_indices[-1], 5)

    def test_phase2_5_master_edit_evidence_momentum_text_behind_impulses_silence_drop_and_sfx(self) -> None:
        import wave
        import prerender_visual_heal
        from scripts import ensure_sfx_library

        # 1) evidence_highlighter capped <= 1 strictly INSIDE <= 40% card budget
        scenes_ev = [
            {"id": "Scene01", "display_text": "لماذا تفشل معظم قراراتنا؟", "emotion": "hook", "visual_mode": "editorial_scene_full"},
            {"id": "Scene02", "display_text": "أثبتت دراسة علمية أن التركيز ينخفض بعد عشر دقائق.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene03", "display_text": "المعيار هو الهدوء قبل التصرف في كل موقف.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene04", "display_text": "تهدر 40% من وقتك في التردد.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene05", "display_text": "تظن أن السرعة تفيد بينما التأني ينتصر.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene06", "display_text": "الممر الهادئ يمنحك وضوحاً.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene07", "display_text": "الضوء الدافئ يكشف التفاصيل.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene08", "display_text": "الخطأ يتضاعف بصمت.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene09", "display_text": "التجربة الأولى تبدأ من هنا.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene10", "display_text": "الصبر يعيد توازنك اليوم.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene11", "display_text": "لا تتعجل القرار أبداً.", "visual_mode": "editorial_scene_full"},
            {"id": "Scene12", "display_text": "ابدأ بالصمت أولاً.", "emotion": "loop", "visual_mode": "editorial_scene_full"},
        ]
        stats_ev = cloud_director.assign_shorts_motion_specs(scenes_ev, is_short_or_fast_test=True)
        prog_ev = sum(stats_ev[k] for k in ("hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism", "evidence_highlighter"))
        self.assertLessEqual(prog_ev, 5)
        self.assertLessEqual(stats_ev["evidence_highlighter"], 1)
        # Momentum continuity populated on every Short beat
        for i, sc in enumerate(scenes_ev):
            self.assertIn(sc.get("entry_momentum"), ("push_in", "pan_right", "pan_left", "rise"))
            self.assertIn(sc.get("exit_momentum"), ("push_in", "pan_right", "pan_left", "rise"))
            if i > 0 and not (scenes_ev[i].get("depth_3d") or {}).get("touches_bottom"):
                self.assertEqual(sc["entry_momentum"], scenes_ev[i - 1]["exit_momentum"])

        # 2) text_behind_subject capped at 2 & strictly gated by 3 geometry checks
        t_scenes = [
            {"id": "S1", "display_text": "40% من وقتك يضيع", "depth_3d": {"ready": True, "fg_coverage": 0.30, "fg_top_y": 0.32, "fg_upper_band_coverage": 0.12}},
            {"id": "S2", "display_text": "عقل هادئ", "depth_3d": {"ready": True, "fg_coverage": 0.35, "fg_top_y": 0.28, "fg_upper_band_coverage": 0.20}},
            {"id": "S3", "display_text": "تركيز عميق", "depth_3d": {"ready": True, "fg_coverage": 0.32, "fg_top_y": 0.30, "fg_upper_band_coverage": 0.15}},
            {"id": "S4", "display_text": "مرفوض الرأس", "depth_3d": {"ready": True, "fg_coverage": 0.35, "fg_top_y": 0.08, "fg_upper_band_coverage": 0.55}},
        ]
        n_behind = cloud_director.assign_text_behind_subject(t_scenes, max_beats=2)
        self.assertEqual(n_behind, 2)
        self.assertEqual(t_scenes[0]["text_behind_subject"]["text"], "40%")
        self.assertTrue(t_scenes[0]["text_behind_subject"]["accent_gold"])
        self.assertNotIn("text_behind_subject", t_scenes[2])
        self.assertNotIn("text_behind_subject", t_scenes[3])

        # 3) word_impulses capped <= 3 & silence_drop_window locked to word boundary > 90f
        wm = {
            "words": [
                {"scene_id": "S1", "word": "تهدر", "start": 0.5, "end": 0.9},
                {"scene_id": "S1", "word": "40%", "start": 1.0, "end": 1.4},
                {"scene_id": "S2", "word": "خدعة", "start": 2.6, "end": 3.0},
                {"scene_id": "S2", "word": "صادمة", "start": 4.2, "end": 4.6},
                {"scene_id": "S3", "word": "تخسر", "start": 5.8, "end": 6.2},
                {"scene_id": "S3", "word": "كل", "start": 6.3, "end": 6.5},
                {"scene_id": "S3", "word": "شيء.", "start": 6.6, "end": 7.0},
                {"scene_id": "S4", "word": "ابدأ", "start": 7.3, "end": 7.6},
                {"scene_id": "S4", "word": "الآن", "start": 7.65, "end": 8.0},
                {"scene_id": "S4", "word": "بهدوء", "start": 8.05, "end": 8.5},
            ]
        }
        imp_n = cloud_director.assign_word_impulses(t_scenes, wm, fps=30, max_impulses=3)
        self.assertEqual(imp_n, 3)
        drop_win = cloud_director.compute_silence_drop_window(wm, fps=30, total_frames=265)
        self.assertIsNotNone(drop_win)
        self.assertEqual(drop_win["start_frame"], 210)  # exact end of "شيء." (7.0s * 30)
        self.assertEqual(drop_win["end_frame"] - drop_win["start_frame"], 8)
        self.assertGreater(drop_win["start_frame"], 90)

        # 4) prerender_visual_heal includes evidence_highlighter
        self.assertIn("evidence_highlighter", prerender_visual_heal.PROGRAMMATIC_STAGES)

        # 5) ensure_sfx_library generates all 4 valid 48kHz stereo WAVs with max_abs <= 0.80
        with tempfile.TemporaryDirectory() as td:
            out_sfx = Path(td) / "sfx"
            sizes = ensure_sfx_library.ensure_cinema_sfx_library(out_sfx, force=True)
            expected_files = (
                "cinema_sub_boom.wav",
                "cinema_whoosh.wav",
                "cinema_riser.wav",
                "cinema_pen_highlight.wav",
            )
            self.assertEqual(set(sizes.keys()), set(expected_files))
            for fn in expected_files:
                fp = out_sfx / fn
                self.assertTrue(fp.is_file())
                with wave.open(str(fp), "rb") as wf:
                    self.assertEqual(wf.getnchannels(), 2)
                    self.assertEqual(wf.getframerate(), 48000)
                    raw = wf.readframes(wf.getnframes())
                    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
                    self.assertLessEqual(float(np.max(np.abs(samples))), 0.80)

    def test_final_surgical_hardening_flux_5006_antitext_critic_clamp_and_copy_guards(self) -> None:
        from engine.critics import visual_director_critic as vdc

        # 1) flux-1-schnell: omits width/height, sends num_steps (NOT steps),
        #    center-crops square 1024x1024 -> 576x1024 -> Lanczos 1080x1920,
        #    and retries HTTP 400 code 5006 automatically stripping rejected properties!
        sq_png = _make_png_bytes(width=1024, height=1024, rgb=(64, 52, 38))
        b64_sq = base64.b64encode(sq_png).decode("ascii")
        seen_reqs: list[dict] = []

        def fake_5006_then_ok(_url, _hdrs, body, _timeout):
            payload = json.loads(body.decode("utf-8"))
            seen_reqs.append(payload)
            if len(seen_reqs) == 1:
                return (
                    400,
                    {"content-type": "application/json"},
                    b'{"errors":[{"message":"AiError: Bad input: Error: Additional or unevaluated properties \'/num_steps\' at \'/\' not allowed","code":5006}]}',
                )
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64_sq}}).encode("utf-8")

        out_b, used_m = asset_guard.generate_cloudflare_flux_with_ladder(
            "classified movie poster and stamp on book cover beside newspaper",
            visual_mode="editorial_scene_full",
            orientation="portrait",
            steps=4,
            prefer_fast_model=True,
            account_id="acct",
            api_token="tok",
            http_post=fake_5006_then_ok,
            sleep_fn=lambda _s: None,
        )
        self.assertIsNotNone(out_b)
        self.assertEqual(used_m, asset_guard.CLOUDFLARE_FLUX_FALLBACK_MODEL)
        self.assertEqual(len(seen_reqs), 2)
        self.assertNotIn("width", seen_reqs[0])
        self.assertNotIn("height", seen_reqs[0])
        self.assertEqual(seen_reqs[0]["num_steps"], 4)
        self.assertNotIn("steps", seen_reqs[0])
        # Retry stripped rejected property cleanly
        self.assertNotIn("num_steps", seen_reqs[1])
        # Decoded output must be exact 1080x1920 after center-crop + Lanczos!
        with Image.open(io.BytesIO(out_b)) as final_im:
            self.assertEqual(final_im.size, (1080, 1920))

        # 2) Anti-text prop sanitization strips classified/stamp/poster/book cover
        p_sent = seen_reqs[0]["prompt"].lower()
        for bad_prop in ("classified", "movie poster", "book cover", "newspaper"):
            self.assertNotIn(bad_prop, p_sent)
        self.assertIn("completely blank unprinted surfaces", p_sent)

        # 3) visual_director_critic strictly clamps ALL frames <= safe_total - 2 (<= 1050 on 1052f props!)
        sb_1052 = {
            "slug": "clamp-test",
            "platform": "tiktok",
            "fps": 30,
            "lockedTotalFrames": 1052,
            "scenes": [
                {"id": f"Scene{i+1:02d}", "displayText": "نص مشهد", "startFrame": i * 105, "durationFrames": 105}
                for i in range(10)
            ],
        }
        # Deliberately pass a bigger timings total (1080) to prove min(props, timings) - 2 wins!
        kfs = vdc.select_contact_sheet_keyframes(sb_1052, timings={"fps": 30, "totalFrames": 1080, "scenes": []}, count=9)
        self.assertTrue(all(0 <= kf.frame_number <= 1050 for kf in kfs), f"Found unclamped frame in {kfs}")

        emitted_frames: list[int] = []
        valid_cell_png = _make_png_bytes(width=128, height=128)

        def _fake_still_runner(cmd, _timeout):
            out_file = Path(cmd[5])
            frame_arg = next(a for a in cmd if a.startswith("--frame="))
            emitted_frames.append(int(frame_arg.split("=", 1)[1]))
            out_file.write_bytes(valid_cell_png)
            return mock.MagicMock(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as td:
            overshoot_kfs = [
                vdc.KeyframeDescriptor(scene_index=0, scene_number=1, frame_number=0, technique_id="hero", scene_id="S1"),
                vdc.KeyframeDescriptor(scene_index=9, scene_number=10, frame_number=1052, technique_id="end", scene_id="S10"),
            ]
            vdc.capture_keyframes(
                sb_1052,
                overshoot_kfs,
                work_dir=td,
                props_payload={
                    "slug": "clamp-test",
                    "platform": "tiktok",
                    "fps": 30,
                    "lockedTotalFrames": 1052,
                    "timings": {"totalFrames": 1052, "scenes": [{"sceneId": f"S{i}", "durationFrames": 105} for i in range(10)]},
                    "script": sb_1052,
                },
                still_runner=_fake_still_runner,
            )
            # min(1052, 1050_scene_sum) - 2 = 1048 <= 1050, NEVER 1052!
            self.assertTrue(all(f <= 1048 for f in emitted_frames), f"Frames exceeded safe max: {emitted_frames}")
            self.assertNotIn(1052, emitted_frames)

        # 4) hero_kinetic headline extractor never drops opening words; gauge_barrier sanitized;
        #    text_behind_subject <= 2 words / <= 14 chars!
        hk = cloud_director.extract_complete_hero_kinetic_headline("اضرب نقطة الضعف، تجنب الصدام المباشر")
        self.assertTrue(hk.startswith("اضرب نقطة"), f"Opening words dropped in {hk!r}")

        gb_scenes = [
            {
                "id": "Scene01",
                "display_text": "نسبة 40% من وقتك تضيع دون فائدة",
                "visual_mode": "editorial_scene_full",
                "hookHeadline": "تضيع 40% من وقتك دون",
                "motion_spec": {"stage_type": "gauge_barrier", "initial_pct": 40, "barrier_label_ar": "فخ التردد في"},
            }
        ]
        cloud_director.assign_shorts_motion_specs(gb_scenes, is_short_or_fast_test=True)
        self.assertEqual(gb_scenes[0]["motion_spec"]["barrier_label_ar"], "فخ التردد")
        self.assertFalse(gb_scenes[0]["hookHeadline"].endswith("دون"))

        tb_scenes = [
            {"id": "S1", "display_text": "قبل أن تطلق حكمك السريع", "depth_3d": {"ready": True, "fg_coverage": 0.30, "fg_top_y": 0.49, "fg_upper_band_coverage": 0.10}},
            {"id": "S2", "display_text": "40% من التركيز", "depth_3d": {"ready": True, "fg_coverage": 0.30, "fg_top_y": 0.49, "fg_upper_band_coverage": 0.10}},
        ]
        cloud_director.assign_text_behind_subject(tb_scenes, max_beats=2)
        for s_obj in tb_scenes:
            tb = s_obj.get("text_behind_subject")
            if tb:
                self.assertLessEqual(len(tb["text"].split()), 2)
                self.assertLessEqual(len(tb["text"]), 14)


if __name__ == "__main__":
    unittest.main()
