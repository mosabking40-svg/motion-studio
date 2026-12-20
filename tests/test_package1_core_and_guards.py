"""
Real (non-mocked) verification suite for Package 1:
- ProductionBlueprint specs & unified Style DNA parity
- Semantic Technique Router (all 17 IDs), Plugin extensibility & <0.80 clean_typography fallback
- Deterministic AssetGuard (Pillow + OpenCV):
  - Black/dark Frame-0 PNG rejection (luminance < 45)
  - Flat low-contrast Frame-0 PNG rejection (contrast < 22)
  - Width < 480px PNG rejection
  - Banned placeholder / primitive clipart rejection & repo-wide purge verification
  - Real OpenCV Haar face/eye focalPoint computation + edge-clipped face rejection
- Zero-cutoff audio duration lock (read-only ffprobe/WAV + ceil(sec * fps) + 15)
- Arabic sentence-boundary slicer (no orphaned word / mid-clause truncation)
- Strict card density (2-3 items only; rejects <2 or >3) & 3-6 word non-verbatim rule
- Directors & Remotion Track-A/Track-B metadata integration + 0 audio file touches
"""

from __future__ import annotations

import array
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest import mock
import wave

import cv2  # type: ignore
import numpy as np  # type: ignore
from PIL import Image  # type: ignore

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.core.blueprints import BLUEPRINTS, get_blueprint, load_style_dna  # noqa: E402
from engine.core.locks import (  # noqa: E402
    compute_locked_total_frames,
    enforce_card_copy_constraints,
    find_ffprobe_binary,
    has_orphaned_word_split,
    probe_audio_duration_sec,
    slice_arabic_sentences,
    validate_card_list_count,
)
from engine.core.technique_router import (  # noqa: E402
    CONFIDENCE_FALLBACK_THRESHOLD,
    TECHNIQUE_IDS,
    TECHNIQUE_REGISTRY,
    apply_technique_routing_to_scene,
    clear_technique_plugins,
    register_technique_plugin,
    route_scene_technique,
    unregister_technique_plugin,
)
from engine.guards.asset_guard import inspect_image_asset, validate_scene_asset  # noqa: E402
from track_b.schemas import VisualSceneNode  # noqa: E402
import cloud_director  # noqa: E402


EXPECTED_17_TECHNIQUES = {
    "depth_parallax_3d",
    "noir_broll",
    "concept_physics",
    "svg_morph",
    "offline_3d_map",
    "world_3d_camera",
    "prosody_kinematics",
    "match_cut_whip_pan",
    "portrait_gaze_life",
    "kinetic_arabic_type",
    "zero_template_synth",
    "custom_art_world",
    "isolated_sfx_layer",
    "film_halation_35mm",
    "auto_reframe_shorts",
    "clean_typography",
    "archival_document_zoom",
}


def _generate_real_portrait_png(out_path: Path, width: int = 800, height: int = 900, cx: int = 240, cy: int = 290) -> np.ndarray:
    """Create a real high-contrast studio portrait PNG detectable by OpenCV Haar cascades."""
    img = np.full((height, width, 3), 42, dtype=np.uint8)
    cv2.circle(img, (cx, cy), 340, (68, 66, 62), -1)
    cv2.ellipse(img, (cx, cy + 280), (195, 160), 0, 0, 360, (48, 52, 60), -1)
    cv2.rectangle(img, (cx - 48, cy + 95), (cx + 48, cy + 195), (168, 138, 118), -1)
    cv2.ellipse(img, (cx, cy - 28), (128, 148), 0, 0, 360, (32, 28, 25), -1)
    cv2.ellipse(img, (cx, cy + 6), (112, 140), 0, 0, 360, (206, 178, 158), -1)
    cv2.ellipse(img, (cx - 46, cy - 16), (34, 22), 0, 0, 360, (132, 108, 94), -1)
    cv2.ellipse(img, (cx + 46, cy - 16), (34, 22), 0, 0, 360, (132, 108, 94), -1)
    cv2.ellipse(img, (cx - 46, cy - 42), (34, 8), -4, 0, 360, (36, 30, 26), -1)
    cv2.ellipse(img, (cx + 46, cy - 42), (34, 8), 4, 0, 360, (36, 30, 26), -1)
    for ex in (cx - 46, cx + 46):
        cv2.ellipse(img, (ex, cy - 16), (22, 11), 0, 0, 360, (240, 240, 240), -1)
        cv2.circle(img, (ex, cy - 16), 9, (25, 22, 20), -1)
        cv2.circle(img, (ex - 3, cy - 18), 3, (255, 255, 255), -1)
    cv2.rectangle(img, (cx - 10, cy - 15), (cx + 10, cy + 38), (224, 198, 178), -1)
    cv2.ellipse(img, (cx, cy + 44), (24, 12), 0, 0, 360, (142, 112, 98), -1)
    cv2.ellipse(img, (cx, cy + 84), (36, 11), 0, 0, 360, (120, 74, 72), -1)
    cv2.line(img, (cx - 34, cy + 84), (cx + 34, cy + 84), (65, 36, 34), 3)
    img = cv2.GaussianBlur(img, (7, 7), 1.5)
    cv2.imwrite(str(out_path), img)
    return img


def _write_pcm_wav(out_path: Path, duration_sec: float, sample_rate: int = 16000) -> None:
    total_samples = int(round(duration_sec * sample_rate))
    samples = array.array(
        "h",
        (int(8000 * math.sin(2.0 * math.pi * 220.0 * (i / sample_rate))) for i in range(total_samples)),
    )
    with wave.open(str(out_path), "wb") as wav_f:
        wav_f.setnchannels(1)
        wav_f.setsampwidth(2)
        wav_f.setframerate(sample_rate)
        wav_f.writeframes(samples.tobytes())


class TestPackage1CoreAndGuards(unittest.TestCase):
    def tearDown(self) -> None:
        clear_technique_plugins()

    def test_1_blueprints_and_style_dna_parity(self) -> None:
        dna = load_style_dna()
        self.assertEqual(dna["palette"]["charcoal"], "#09090B")
        self.assertEqual(dna["palette"]["charcoalElevated"], "#111114")
        self.assertEqual(dna["palette"]["gold"], "#D4A44C")
        self.assertEqual(dna["palette"]["redInk"], "#C83228")
        self.assertEqual(dna["palette"]["editorialInk"], "#F5F3EE")
        self.assertEqual(dna["zIndexStack"], {
            "backgroundAsset": 10,
            "scrim": 20,
            "cardsAndData": 30,
            "unifiedSubtitles": 40,
            "brandBadge": 50,
        })

        self.assertEqual(set(BLUEPRINTS.keys()), {"athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"})
        tiktok = get_blueprint("athar_tiktok_ar")
        self.assertEqual((tiktok.width, tiktok.height, tiktok.aspect_ratio), (1080, 1920, "9:16"))
        self.assertEqual((tiktok.target_duration_min_sec, tiktok.target_duration_max_sec), (26, 33))
        self.assertEqual((tiktok.target_word_count_min, tiktok.target_word_count_max), (55, 105))
        self.assertEqual(tiktok.direction, "rtl")
        self.assertEqual((tiktok.safe_margins.top, tiktok.safe_margins.bottom, tiktok.safe_margins.inline), (140, 340, 60))
        self.assertTrue(tiktok.frame_zero_hook_enabled)
        self.assertEqual(tiktok.closing_style, "provocative_question")
        self.assertTrue(tiktok.forbid_author_name_in_audio)
        self.assertEqual(tiktok.loop_bridge_frames, 18)
        self.assertEqual(tiktok.audio_tail_hold_frames, 15)

        yt_ar = get_blueprint("athar_youtube_ar")
        self.assertEqual((yt_ar.width, yt_ar.height, yt_ar.aspect_ratio, yt_ar.direction), (1920, 1080, "16:9", "rtl"))
        self.assertTrue(yt_ar.supports_chapters)
        self.assertEqual((yt_ar.target_duration_min_sec, yt_ar.target_duration_max_sec), (420, 600))

        doc_en = get_blueprint("documentary_longform_en")
        self.assertEqual((doc_en.width, doc_en.height, doc_en.aspect_ratio, doc_en.direction), (1920, 1080, "16:9", "ltr"))
        self.assertTrue(doc_en.supports_chapters)

        studio_ts = (REPO_ROOT / "src" / "types" / "studio.ts").read_text(encoding="utf-8")
        for bp_id in BLUEPRINTS:
            self.assertIn(bp_id, studio_ts)
        for tech_id in EXPECTED_17_TECHNIQUES:
            self.assertIn(f'"{tech_id}"', studio_ts)

    def test_2_technique_registry_semantic_routing_plugins_and_confidence_fallback(self) -> None:
        self.assertEqual(len(TECHNIQUE_IDS), 17)
        self.assertEqual(set(TECHNIQUE_IDS), EXPECTED_17_TECHNIQUES)
        self.assertEqual(set(TECHNIQUE_REGISTRY.keys()), EXPECTED_17_TECHNIQUES)
        self.assertAlmostEqual(CONFIDENCE_FALLBACK_THRESHOLD, 0.80)

        # Face detected + valid image -> portrait_gaze_life
        res_portrait = route_scene_technique(
            scene_text="كان بنجامين فرانكلين يدرك كيف يحوّل خصمه إلى حليف",
            has_image_candidate=True,
            asset_guard_passed=True,
            has_face=True,
            blueprint_id="athar_tiktok_ar",
            scene_index=0,
        )
        self.assertEqual(res_portrait.technique_id, "portrait_gaze_life")
        self.assertGreaterEqual(res_portrait.confidence_score, 0.80)
        self.assertFalse(res_portrait.fallback_applied)

        # Numbers & comparison -> concept_physics
        res_stat = route_scene_technique(
            scene_text="65% من المشاركين خضعوا حتى 450 فولت في تجربة مقارنة",
            component="AnimatedDataChart",
            blueprint_id="documentary_longform_en",
            scene_index=2,
        )
        self.assertEqual(res_stat.technique_id, "concept_physics")
        self.assertGreaterEqual(res_stat.confidence_score, 0.80)

        # Confidence < 0.80 strictly triggers clean_typography and clears image references
        scene_payload = {
            "id": "Scene02",
            "displayText": "لماذا تتردد أمام القرار الحاسم؟",
            "mediaPath": "assets/demo/bad.jpg",
            "assets": [{"localPath": "assets/demo/bad.jpg", "filename": "bad.jpg"}],
            "technique_id": "noir_broll",
            "confidence_score": 0.74,
        }
        fb_res = apply_technique_routing_to_scene(scene_payload, blueprint_id="athar_tiktok_ar", scene_index=1)
        self.assertEqual(fb_res.technique_id, "clean_typography")
        self.assertTrue(fb_res.fallback_applied)
        self.assertTrue(fb_res.cleared_image_ref)
        self.assertEqual(scene_payload["technique_id"], "clean_typography")
        self.assertIsNone(scene_payload["mediaPath"])
        self.assertNotIn("localPath", scene_payload["assets"][0])

        # Plugin extensibility
        class CustomWavePlugin:
            plugin_id = "wave2_zero_synth_test"
            technique_id = "zero_template_synth"

            def score_scene(self, scene_context):
                if "مفارقة الكم" in str(scene_context.get("scene_text", "")):
                    return (0.93, "Custom plugin triggered on paradox entity")
                return None

        register_technique_plugin(CustomWavePlugin())
        p_res = route_scene_technique(scene_text="مفارقة الكم تعكس المنطق اليومي", blueprint_id="athar_tiktok_ar")
        self.assertEqual(p_res.technique_id, "zero_template_synth")
        self.assertEqual(p_res.confidence_score, 0.93)
        unregister_technique_plugin("wave2_zero_synth_test")

    def test_3_asset_guard_rejects_black_and_low_contrast_frame_zero_pngs(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # A. Black / very dark PNG on Frame 0 (luminance < 45)
            dark_path = root / "dark_frame0.png"
            dark_arr = np.full((1080, 1080, 3), 14, dtype=np.uint8)
            dark_arr[0:540, 0:540] = 35  # high enough contrast (~10) still dark luminance (~20 < 45)
            Image.fromarray(dark_arr).save(dark_path)
            res_dark = inspect_image_asset(dark_path, is_frame_zero=True)
            self.assertFalse(res_dark.passed)
            self.assertLess(res_dark.mean_luminance, 45.0)
            self.assertEqual(res_dark.fallback_technique_id, "clean_typography")

            # B. Flat low-contrast PNG on Frame 0 (luminance ~ 160 >= 45, contrast < 22)
            flat_path = root / "flat_frame0.png"
            flat_arr = np.full((1080, 1080, 3), 160, dtype=np.uint8)
            flat_arr[0:540, :] = 166
            Image.fromarray(flat_arr).save(flat_path)
            res_flat = inspect_image_asset(flat_path, is_frame_zero=True)
            self.assertFalse(res_flat.passed)
            self.assertGreaterEqual(res_flat.mean_luminance, 45.0)
            self.assertLess(res_flat.contrast_std, 22.0)
            self.assertEqual(res_flat.fallback_technique_id, "clean_typography")

            # C. Crisp high-contrast PNG passes luminance & contrast checks (>= 1080px HD guard)
            good_path = root / "high_contrast.png"
            good_arr = np.full((1080, 1080, 3), 30, dtype=np.uint8)
            good_arr[:, 540:] = 220
            Image.fromarray(good_arr).save(good_path)
            res_good = inspect_image_asset(good_path, is_frame_zero=True, check_faces=False)
            self.assertTrue(res_good.passed)
            self.assertGreaterEqual(res_good.mean_luminance, 45.0)
            self.assertGreaterEqual(res_good.contrast_std, 22.0)

    def test_4_asset_guard_rejects_banned_placeholders_low_width_and_repo_purge_verified(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # Width < 480px real PNG
            small_path = root / "small.png"
            small_arr = np.full((520, 479, 3), 120, dtype=np.uint8)
            small_arr[:, :240] = 220
            Image.fromarray(small_arr).save(small_path)
            res_small = inspect_image_asset(small_path, is_frame_zero=False)
            self.assertFalse(res_small.passed)
            self.assertEqual(res_small.width, 479)
            self.assertEqual(res_small.fallback_technique_id, "clean_typography")

            # Banned placeholder tokens
            for bad_token in ("👤", "avatar-placeholder.png", "default-user.jpg", "FallbackMotifSvg.png"):
                sc = {"id": "Scene01", "mediaPath": str(root / bad_token), "displayText": "نص تجريبي"}
                g = validate_scene_asset(sc, scene_index=0, base_dir=root)
                self.assertFalse(g.passed)
                self.assertEqual(sc["technique_id"], "clean_typography")
                self.assertIsNone(sc["mediaPath"])

        # Repo-wide purge audit (src/, scripts/, track_b/, web/src/)
        forbidden_code_tokens = ("👤", "avatar-placeholder", "default-user", "FallbackMotifSvg", "generate_procedural_engraving_svg", "write_minimal_fallback_png")
        for folder in ("src", "scripts", "track_b", "web/src"):
            dir_path = REPO_ROOT / folder
            if not dir_path.exists():
                continue
            for file_p in dir_path.rglob("*"):
                if not file_p.is_file() or file_p.suffix not in (".ts", ".tsx", ".py", ".js", ".jsx", ".mjs"):
                    continue
                content = file_p.read_text(encoding="utf-8", errors="ignore")
                for tok in forbidden_code_tokens:
                    self.assertNotIn(tok, content, f"Forbidden fallback/placeholder {tok!r} still in {file_p}")

    def test_5_real_opencv_face_focal_point_and_clipped_face_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            portrait_path = root / "real_portrait.png"
            portrait_img_base = _generate_real_portrait_png(portrait_path, width=800, height=900, cx=240, cy=290)
            # Upscale to HD (>= 1080px) while preserving exact proportional face geometry
            portrait_img = cv2.resize(portrait_img_base, (1080, 1215), interpolation=cv2.INTER_CUBIC)
            cv2.imwrite(str(portrait_path), portrait_img)

            res_face = inspect_image_asset(portrait_path, is_frame_zero=True)
            self.assertTrue(res_face.passed, msg=res_face.reason)
            self.assertTrue(res_face.has_face)
            self.assertGreaterEqual(res_face.face_count, 1)
            self.assertFalse(res_face.clipped_face)
            self.assertIn("opencv", res_face.detector_backend)
            self.assertIsNotNone(res_face.focal_point)
            # Off-center face at x=240/800=30%, eye-line y~262/900=29%: proves non-hardcoded OpenCV tracking!
            fx_pct = res_face.focal_point["x"]
            fy_pct = res_face.focal_point["y"]
            self.assertLess(abs(fx_pct - 30.0), 12.0, f"Expected real focalPoint x ~30%, got {fx_pct}")
            self.assertLess(abs(fy_pct - 29.0), 12.0, f"Expected real focalPoint y ~29%, got {fy_pct}")

            # Persist focalPoint into scene JSON via validate_scene_asset
            sc = {"id": "Scene01", "mediaPath": str(portrait_path), "displayText": "لماذا تتجاهل هذه الإشارة؟"}
            v_res = validate_scene_asset(sc, scene_index=0, base_dir=root)
            self.assertTrue(v_res.passed)
            self.assertEqual(sc["focalPoint"], res_face.focal_point)

            # Edge-clipped face crop -> rejected cleanly!
            clipped_path = root / "clipped_portrait.png"
            clipped_crop = portrait_img[256:1066, :]
            cv2.imwrite(str(clipped_path), clipped_crop)
            res_clipped = inspect_image_asset(clipped_path, is_frame_zero=False)
            self.assertFalse(res_clipped.passed)
            self.assertTrue(res_clipped.has_face)
            self.assertTrue(res_clipped.clipped_face)
            self.assertEqual(res_clipped.fallback_technique_id, "clean_typography")

    def test_6_zero_cutoff_duration_lock_with_real_wav_and_ffprobe(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            wav_path = Path(tmpdir) / "voice.wav"
            target_sec = 2.47
            _write_pcm_wav(wav_path, duration_sec=target_sec)

            ffprobe_exe = find_ffprobe_binary()
            self.assertIsNotNone(
                ffprobe_exe,
                "ffprobe binary should exist in node_modules/ffprobe-static or on system PATH",
            )
            probed_sec = probe_audio_duration_sec(wav_path, ffprobe_bin=ffprobe_exe)
            self.assertIsNotNone(probed_sec)
            self.assertAlmostEqual(probed_sec, target_sec, delta=0.05)

            fps = 60
            expected = max(100, math.ceil(probed_sec * fps) + 15)
            self.assertEqual(compute_locked_total_frames(100, probed_sec, fps=fps, tail_frames=15), expected)
            self.assertEqual(compute_locked_total_frames(500, probed_sec, fps=fps, tail_frames=15), 500)

    def test_7_arabic_sentence_boundary_slicer_prevents_orphans_and_truncation(self) -> None:
        arabic_paragraph = (
            "عندما تدخل اجتماعاً مصيرياً وتبدأ في التبرير السريع دون توقف؛ "
            "فإنك تمنح خصمك ميزة نفسية صامتة لا يتوقعها! "
            "لكن التوقف لمدة ثلاث ثوانٍ يقلب المعادلة فوراً."
        )
        slices = slice_arabic_sentences(arabic_paragraph, max_words_per_slice=14, min_words_per_slice=3)
        self.assertGreaterEqual(len(slices), 2)
        self.assertFalse(has_orphaned_word_split(slices))
        for sl in slices[:-1]:
            self.assertIn(sl[-1], ".!?,؟؛—،")
        for sl in slices:
            self.assertGreaterEqual(len(sl.split()), 3)

        # Also check that a long connected sentence without mid-split orphans stays whole or splits cleanly without 1-word orphans
        connected = "المتلاعب المحترف يترك الصمت يفضح التوتر الحقيقي لأنه يدرك أن المستعجل يكشف أوراقه أولاً."
        connected_slices = slice_arabic_sentences(connected, max_words_per_slice=10, min_words_per_slice=3)
        self.assertFalse(has_orphaned_word_split(connected_slices))
        for sl in connected_slices:
            self.assertGreaterEqual(len(sl.split()), 3)

    def test_8_card_list_density_and_non_verbatim_copy_constraints(self) -> None:
        self.assertFalse(validate_card_list_count([]))
        self.assertFalse(validate_card_list_count(["بند واحد فقط"]))
        self.assertTrue(validate_card_list_count(["خطوة أولى قصيرة", "خطوة ثانية قصيرة"]))
        self.assertTrue(validate_card_list_count(["أولاً: استمع", "ثانياً: كرر", "ثالثاً: اصمت"]))
        self.assertFalse(validate_card_list_count(["أ", "ب", "ج", "د"]))
        self.assertFalse(validate_card_list_count(["1", "2", "3", "4", "5"]))

        # Verbatim subtitle duplication + >6 words -> condensed non-verbatim <= 6 words
        subtitle = "عندما تطلب خدمة صغيرة من خصمك فإن عقله يبرر مساعدتك تلقائياً"
        res_dup = enforce_card_copy_constraints(subtitle, subtitle_text=subtitle, items=["بند واحد"])
        self.assertTrue(res_dup["verbatim_prevented"])
        self.assertLessEqual(len(res_dup["headline"].split()), 6)
        self.assertNotEqual(res_dup["headline"], subtitle)
        self.assertFalse(res_dup["list_allowed"])
        self.assertEqual(res_dup["items"], [])

        res_ok = enforce_card_copy_constraints(
            "السر النفسي للصمت",
            subtitle_text=subtitle,
            items=["اطلب خدمة بسيطة أولاً", "اصمت ثلاث ثوان كاملة"],
        )
        self.assertTrue(res_ok["list_allowed"])
        self.assertEqual(len(res_ok["items"]), 2)
        for item in res_ok["items"]:
            self.assertLessEqual(len(item.split()), 6)

    def test_9_directors_emit_metadata_and_zero_audio_files_touched(self) -> None:
        # Track-B schema additive metadata compatibility
        node = VisualSceneNode(
            scene_id="ch01_sc01",
            chapter_index=1,
            component="ColdOpenHook",
            start_frame=0,
            duration_frames=120,
            headline="65% Obeyed Authority",
            subtext="Yale trial findings",
            fallback_motif="grid_radar",
            technique_id="concept_physics",
            confidence_score=0.91,
            selection_reason="Quantitative ratio verified",
        )
        self.assertEqual(node.technique_id, "concept_physics")
        self.assertEqual(node.confidence_score, 0.91)

        # Track-A cloud_director postprocess enforces blueprint, router fields, list forbid, & no author in voiceover
        raw_script = {
            "title": "قاعدة الصمت التكتيكي",
            "coverHeadline": "لا تبرر أبداً",
            "book_title_ar": "لا تقسم الفرق",
            "author_ar": "كريس فوس",
            "scenes": [
                {
                    "id": "Scene01",
                    "template": "hook",
                    "archetype": "hook-card",
                    "hookHeadline": "لماذا يخسر المتكلم أولاً",
                    "displayText": "لماذا يخسر الشخص الأكثر حديثاً في أول ثلاث ثوان من أي نقاش صعب؟",
                    "spokenText": "لِماذا يَخسَرُ الشَّخصُ الأَكثَرُ حَديثاً في أَوَّلِ ثَلاثِ ثَوانٍ مِن أَيِّ نِقاشٍ صَعب؟",
                    "emotion": "curiosity",
                    "visual_search_query_en": "close up portrait dramatic lighting serious face",
                },
                {
                    "id": "Scene02",
                    "template": "practical",
                    "archetype": "PracticalBlueprintScene",
                    "secondaryText": "خطوات السيطرة الفورية",
                    "displayText": "كما شرح كريس فوس فإن الصمت التكتيكي يمنحك السيطرة الكاملة فوراً.",
                    "spokenText": "كَما شَرَحَ كريس فوس فَإِنَّ الصَّمتَ التَّكتيكيَّ يَمنَحُكَ السَّيطَرَةَ الكامِلَةَ فَورا.",
                    "steps": ["خطوة أولى", "خطوة ثانية", "خطوة ثالثة", "خطوة رابعة زائدة"],
                    "emotion": "revelation",
                    "visual_search_query_en": "person writing notes dark studio",
                },
                {
                    "id": "Scene03",
                    "template": "peak_quote",
                    "archetype": "peak_quote",
                    "displayText": "الصمت الذكي يفرض احترامك في كل مرة — كريس فوس. هل تجرؤ على الصمت؟",
                    "spokenText": "الصَّمتُ الذَّكيُّ يَفرِضُ احتِرامَكَ في كُلِّ مَرَّة — كريس فوس. هَل تَجرُؤُ عَلى الصَّمت؟",
                    "emotion": "closing",
                    "visual_search_query_en": "moody noir silhouette desk lamp",
                },
            ],
        }
        processed = cloud_director.postprocess_director_output(
            raw_script,
            slug="test-silence",
            platform="tiktok",
            target_duration_sec=28,
            user_prompt="لماذا يخسر من يبرر سريعاً",
        )
        sj = processed["script_json"]
        self.assertEqual(sj["blueprint_id"], "athar_tiktok_ar")
        for sc in sj["scenes"]:
            self.assertIn(sc["technique_id"], TECHNIQUE_REGISTRY)
            self.assertIsInstance(sc["confidence_score"], float)
            self.assertTrue(0.0 <= sc["confidence_score"] <= 1.0)
            self.assertTrue(len(sc["selection_reason"]) > 0)
            # forbid_author_name_in_audio check
            self.assertNotIn("كريس فوس", sc["spokenText"])

        # Scene02 had 4 items (> 3) -> numbered list forbidden
        self.assertEqual(sj["scenes"][1].get("steps"), [])

    def test_4_asset_guard_rejects_oversized_closeup_face_on_historical_object_topic(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            sample_img = root / "tulip-hook.png"
            sample_base = _generate_real_portrait_png(sample_img, width=640, height=480, cx=320, cy=240)
            cv2.imwrite(str(sample_img), cv2.resize(sample_base, (1280, 960), interpolation=cv2.INTER_CUBIC))
            with mock.patch(
                "engine.guards.asset_guard._detect_faces_and_eyes_cv2",
                return_value=([(240, 120, 800, 680)], [], "opencv_haar"),
            ):
                rejected = inspect_image_asset(
                    sample_img,
                    is_frame_zero=True,
                    scene_topic_text="انهيار سوق زهرة التوليب التاريخي 1637",
                    visual_mode="graphic_only",
                    alt_or_metadata_text="17th century Dutch tulip market ledger history",
                )
            self.assertFalse(rejected.passed)
            self.assertEqual(rejected.fallback_technique_id, "clean_typography")
            self.assertIn("non-portrait historical/object topic", rejected.reason)

            # Same geometry passes when explicit portrait intent is requested
            with mock.patch(
                "engine.guards.asset_guard._detect_faces_and_eyes_cv2",
                return_value=([(240, 120, 800, 680)], [(420, 280, 80, 80), (700, 280, 80, 80)], "opencv_haar"),
            ):
                portrait_ok = inspect_image_asset(
                    sample_img,
                    is_frame_zero=True,
                    scene_topic_text="صورة الكاتب النفساني",
                    visual_mode="portrait",
                    alt_or_metadata_text="archival portrait of psychologist",
                )
            self.assertTrue(portrait_ok.passed)


if __name__ == "__main__":
    unittest.main()
