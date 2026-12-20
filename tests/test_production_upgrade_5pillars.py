import io
import math
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.core.locks import compute_locked_total_frames
from engine.editorial.pitch_court import (
    build_curiosity_gap_thumbnail_hook,
    build_thumbnail_concept_blueprint,
)
from engine.editorial.tts_preprocessor import (
    build_display_text,
    build_tts_text,
    preprocess_script_dual_track,
    protect_taa_marbuta_before_pauses,
)
from engine.guards.asset_guard import (
    validate_remote_image_url,
    validate_scene_asset,
)
import cloud_director


class TestPillar2VoiceAndAudio(unittest.TestCase):
    def test_zero_edge_tts_across_active_runtime_files(self) -> None:
        files_to_audit = [
            REPO_ROOT / "package.json",
            REPO_ROOT / ".github" / "workflows" / "render-video.yml",
            REPO_ROOT / "track_b" / "requirements.txt",
            REPO_ROOT / "track_b" / "voice_engine.py",
            REPO_ROOT / "scripts" / "generate-voice.mjs",
            REPO_ROOT / "scripts" / "xtts_voice_engine.py",
            REPO_ROOT / "scripts" / "cloud_director.py",
        ]
        for path in files_to_audit:
            self.assertTrue(path.is_file(), f"Missing audited file: {path}")
            txt = path.read_text(encoding="utf-8", errors="ignore")
            self.assertIsNone(
                re.search(r"edge[-_ ]tts(?!_andrew)|DEFAULT_EDGE_VOICE|VALID_EDGE_VOICES|synthesizeWithEdge", txt, re.I),
                f"Active Edge-TTS reference still present in {path}",
            )

        voice_js = (REPO_ROOT / "scripts" / "generate-voice.mjs").read_text(encoding="utf-8")
        self.assertIn("Gemini TTS", voice_js)
        self.assertRegex(voice_js, r"ATEMPO_MIN\s*=\s*0\.95")
        self.assertRegex(voice_js, r"ATEMPO_MAX\s*=\s*1\.15")
        self.assertRegex(voice_js, r"YOUTUBE_ATEMPO\s*=\s*1\.06")
        self.assertRegex(voice_js, r"TIKTOK_ATEMPO\s*=\s*1\.10")
        self.assertIn("loudnorm=I=-14", voice_js)

        audio_rig = (REPO_ROOT / "src" / "shared" / "collage" / "AudioRig.tsx").read_text(encoding="utf-8")
        self.assertIn("MUSIC_BED_DUCKED_MIN", audio_rig)
        self.assertIn("MUSIC_BED_PAUSE_SWELL", audio_rig)
        self.assertIn('"camera-click": "dossier_flip"', audio_rig)
        self.assertIn("VARIED_PULSE_CUES", audio_rig)

    def test_strict_dual_track_tts_vs_display_text_and_taa_marbuta_protection(self) -> None:
        raw = "عام 1995 خسر بنك بارينجز 827 مليون جنيه في الحساب السري 88888، بسبب هذه الحيلة."
        disp = build_display_text(raw)
        tts = build_tts_text(raw)

        # Display text retains crisp scannable digits cleanly
        self.assertIn("1995", disp)
        self.assertIn("827", disp)
        self.assertIn("88888", disp)
        self.assertNotIn("ثمانية-ثمانية", disp)

        # TTS track vocalizes digits & codes AND removes sukoon before pause on Taa Marbuta (ة)
        self.assertNotIn("1995", tts)
        self.assertIn("ثمانية", tts)
        self.assertNotIn("ةْ", tts)
        self.assertEqual(protect_taa_marbuta_before_pauses("الحيلةْ."), "الحيلة.")

        # Dual-track script preprocessor populates distinct display_text & tts_text + tone_hint
        mock_script = {
            "platform": "youtube",
            "scenes": [
                {"id": "Scene01", "narration": raw, "displayText": raw},
            ],
        }
        preprocess_script_dual_track(mock_script)
        sc = mock_script["scenes"][0]
        self.assertIn("1995", sc["display_text"])
        self.assertNotIn("1995", sc["tts_text"])
        self.assertIn(
            sc["tone_hint"],
            {"hook_intriguing", "narrative_steady", "tension_rising", "climax_urgent", "reflection_calm"},
        )


class TestPillar3Pillar4YoutubeAndAssets(unittest.TestCase):
    def test_hard_duration_lock_eliminates_dead_trailing_minutes(self) -> None:
        # Even if inflated calc frames say 600s (18000 frames), hard_lock_to_audio locks strictly to audio + 2.5s!
        fps = 30
        probed_audio_sec = 92.4
        locked = compute_locked_total_frames(
            calculated_frames=18000,
            audio_duration_sec=probed_audio_sec,
            fps=fps,
            tail_frames=round(2.5 * fps),
            hard_lock_to_audio=True,
        )
        expected = math.ceil(92.4 * 30) + 75
        self.assertEqual(locked, expected)

    def test_asset_validation_gate_rejects_broken_and_offtopic_and_substitutes_beats(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            # 1. Undersized photo (< 200px height) -> rejected + visual_beats synthesized
            tiny_path = root / "tiny.jpg"
            Image.new("RGB", (600, 150), color=(140, 130, 120)).save(tiny_path)
            sc_tiny = {
                "id": "Scene02",
                "mediaPath": str(tiny_path),
                "displayText": "في عام 1995 تضاعفت الخسائر إلى 208 ملايين جنيه.",
                "statData": {"from": 20, "value": 208, "unitLabel": "مليون جنيه"},
            }
            res_tiny = validate_scene_asset(sc_tiny, scene_index=1, base_dir=root)
            self.assertFalse(res_tiny.passed)
            self.assertIsNone(sc_tiny["mediaPath"])
            self.assertTrue(sc_tiny.get("visual_beats"), "Failed image must synthesize programmatic visual_beats")
            self.assertEqual(sc_tiny["visual_beats"][0]["module"], "animated_chart")

            # 2. Off-topic lifestyle photo (coffee cup on bank collapse crisis) -> rejected
            cafe_path = root / "coffee_cup_cafe.jpg"
            Image.new("RGB", (800, 600), color=(150, 120, 100)).save(cafe_path)
            sc_offtopic = {
                "id": "Scene03",
                "mediaPath": str(cafe_path),
                "imageAlt": "espresso latte coffee cup on cafe table",
                "displayText": "انهيار بنك بارينجز في بورصة سنغافورة بسبب مضاربات العقود.",
            }
            res_off = validate_scene_asset(sc_offtopic, scene_index=2, base_dir=root)
            self.assertFalse(res_off.passed)
            self.assertIn("Off-topic", res_off.reason)
            self.assertTrue(sc_offtopic.get("visual_beats"))

        # 3. Remote URL check rejects HTTP 404 or small decoded images and accepts valid 200 images
        buf = io.BytesIO()
        Image.new("RGB", (400, 300), color=(160, 150, 140)).save(buf, format="PNG")
        valid_bytes = buf.getvalue()

        class _FakeResp:
            def __init__(self, status: int, data: bytes, ctype: str = "image/png"):
                self.status = status
                self._data = data
                self.headers = {"Content-Type": ctype}

            def read(self, _n: int = -1) -> bytes:
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        with mock.patch("urllib.request.urlopen", return_value=_FakeResp(200, valid_bytes)):
            ok_remote = validate_remote_image_url("https://cdn.example.com/bank.png", min_width=300, min_height=200)
            self.assertTrue(ok_remote.passed)
            self.assertEqual(ok_remote.width, 400)
            self.assertEqual(ok_remote.height, 300)

        with mock.patch("urllib.request.urlopen", return_value=_FakeResp(404, b"")):
            bad_remote = validate_remote_image_url("https://cdn.example.com/missing.png", min_width=300, min_height=200)
            self.assertFalse(bad_remote.passed)

    def test_youtube_rtl_chrome_subtitles_transitions_and_kinetic_beats(self) -> None:
        # Check Remotion components enforce Arabic RTL chrome, fixed documentary subtitles, VS polarity, 1.2s chapter transitions
        chapters_bar = (REPO_ROOT / "src" / "shared" / "collage" / "YoutubeChaptersBar.tsx").read_text(encoding="utf-8")
        self.assertIn("الفصل", chapters_bar)
        self.assertNotIn("CHAPTER", chapters_bar)
        self.assertIn("ChapterTransitionCard", chapters_bar)

        whisper = (REPO_ROOT / "src" / "shared" / "collage" / "ProgressWhisperBar.tsx").read_text(encoding="utf-8")
        self.assertNotIn('"CH ', whisper)
        self.assertIn("<span>ف </span>", whisper)

        kinetic = (REPO_ROOT / "src" / "shared" / "collage" / "ArabicKineticText.tsx").read_text(encoding="utf-8")
        self.assertIn("documentary", kinetic)
        self.assertIn('overflow: "visible"', kinetic)

        templates = (REPO_ROOT / "src" / "shared" / "collage" / "BehavioralSceneTemplates.tsx").read_text(encoding="utf-8")
        self.assertIn("مقابل", templates)
        self.assertIn("الاعتراف بالخسارة", templates)
        self.assertIn("مضاعفة الخسارة", templates)
        self.assertIn("suppressInSceneCaptions", templates)

        univ = (REPO_ROOT / "src" / "shared" / "collage" / "UniversalVideo.tsx").read_text(encoding="utf-8")
        self.assertIn('unicodeBidi: "isolate"', univ)
        self.assertIn("Youtube-End-Sting-Outro", univ)

        # Verify cloud_director postprocess produces 2.5-5s visual_beats & +2.5s YouTube lock
        raw_yt = {
            "theme": "power",
            "title": "كيف أسقط موظف واحد بنك بارينجز بعد 233 عاماً؟",
            "thumbnail_hook": "فخ الـ 88888",
            "subtitle": "قصة الانهيار السري",
            "probedAudioDurationSec": 90.0,
            "scenes": [
                {
                    "id": "Scene01",
                    "archetype": "hook-card",
                    "template": "hook",
                    "chapterNumber": 1,
                    "chapterTitle": "بداية الانهيار في",
                    "isChapterStart": True,
                    "narration": "عام 1995 خسر نيك ليسون 20 ألف جنيه، ثم أخفاها في الحساب 88888 وتضاعفت إلى 827 مليون جنيه في سنغافورة.",
                    "narration_tashkeel": "عَامَ 1995 خَسِرَ نِيكْ لِيسُون 20 أَلْفَ جُنَيْهٍ، ثُمَّ أَخْفَاهَا فِي الْحِسَابِ 88888 وَتَضَاعَفَتْ إِلَى 827 مِلْيُونَ جُنَيْهٍ فِي سَنْغَافُورَة.",
                    "visual_search_query_en": "historic London bank facade dramatic shadow",
                },
                {
                    "id": "Scene02",
                    "archetype": "signature-outro",
                    "template": "peak_quote",
                    "chapterNumber": 2,
                    "chapterTitle": "قاعدة الصفر الحاسمة",
                    "isChapterStart": True,
                    "narration": "الاعتراف بالخسارة مبكراً ينقذك قبل فوات الأوان.",
                    "narration_tashkeel": "الِاعْتِرَافُ بِالْخَسَارَةِ مُبَكِّراً يُنْقِذُكَ قَبْلَ فَوَاتِ الْأَوَانْ.",
                },
            ],
        }
        out = cloud_director.postprocess_director_output(
            raw_yt,
            slug="barings-test-yt",
            platform="youtube",
            target_duration_sec=300,
            user_prompt="انهيار بنك بارينجز 1995",
        )
        sj = out["script_json"]
        self.assertEqual(sj["lockedTotalFrames"], math.ceil(90.0 * 30) + round(2.5 * 30))
        self.assertGreaterEqual(len(sj["scenes"][0].get("visual_beats") or []), 2)
        self.assertFalse(sj["scenes"][0]["chapterTitle"].endswith("في"))
        self.assertIn("tts_text", sj["scenes"][0])
        self.assertIn("display_text", sj["scenes"][0])


class TestPillar5HighCtrThumbnailsAndHygiene(unittest.TestCase):
    def test_curiosity_gap_thumbnail_hook_and_safe_zone(self) -> None:
        title = "كيف دمّر رجل واحد أقدم بنك في بريطانيا؟"
        hook = build_curiosity_gap_thumbnail_hook(
            title,
            subtitle="خسارة 827 مليون جنيه في الحساب 88888",
            raw_hook="",
        )
        words = hook.split()
        self.assertGreaterEqual(len(words), 2)
        self.assertLessEqual(len(words), 4)
        self.assertNotEqual(hook, title)

        bp = build_thumbnail_concept_blueprint(hook, title=title, topic="bank crash 1.3B")
        self.assertEqual(bp["safe_zone_reserved"], "bottom_right")
        self.assertEqual(bp["thumbnail_hook"], hook)

        cover_tsx = (REPO_ROOT / "src" / "shared" / "collage" / "CoverPoster.tsx").read_text(encoding="utf-8")
        self.assertIn('data-safe-zone-bottom-right="clear"', cover_tsx)
        self.assertNotIn("AtharBrandStamp", cover_tsx)

    def test_zero_node_only_imports_in_web_functions(self) -> None:
        fn_dir = REPO_ROOT / "web" / "functions"
        node_import_re = re.compile(r"""from\s+["'](?:node:)?(?:fs|path|child_process|crypto)(?:/[^"']*)?["']""")
        for js_file in fn_dir.rglob("*.js"):
            txt = js_file.read_text(encoding="utf-8", errors="ignore")
            self.assertIsNone(
                node_import_re.search(txt),
                f"Forbidden Node-only import found inside edge function {js_file}",
            )


if __name__ == "__main__":
    unittest.main()
