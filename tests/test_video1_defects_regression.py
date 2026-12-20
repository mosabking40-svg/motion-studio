"""Targeted regression tests for all 7 defects observed in video_1.mp4 (Tulip Mania 1634/1637)."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import cloud_director  # noqa: E402
from engine.editorial.adversarial_loop import VIRAL_MODE_PROFILES  # noqa: E402
from engine.editorial.motion_choreography import (  # noqa: E402
    MAX_FLYING_DOCUMENTS_PER_EPISODE,
    choreograph_episode_motion_beats,
    is_leaked_english_style_string,
    synthesize_scene_motion_beats,
    validate_motion_beats_density,
    validate_visual_payload,
)
from engine.editorial.tts_preprocessor import (  # noqa: E402
    detect_spelled_out_numbers_in_display,
    restore_spelled_years_to_digits,
    verify_dual_track_hygiene,
)
from engine.media.asset_guard import (  # noqa: E402
    check_metadata_rejection,
    derive_topic_anchor_queries,
    gemini_vision_quality_gate,
    source_episode_visual_assets,
    synthesize_english_visual_query,
)


class TestVideo1DefectsRegression(unittest.TestCase):
    def test_1_zero_english_prompt_string_leakage_in_motion_choreography(self) -> None:
        scene = {
            "id": "Scene01",
            "estimatedDurationSec": 9.0,
            "display_text": "في 1634 باع تاجر منزله مقابل بصلة توليب في أمستردام.",
            "visual_search_query_en": "Dutch Golden Age tulip still life painting",
        }
        beats = synthesize_scene_motion_beats(scene, scene_index=0)
        for b in beats:
            payload = b["visual_payload"]
            self.assertNotIn("dark chiaroscuro tension", str(payload).lower())
            self.assertNotIn("mood", payload)
        self.assertTrue(is_leaked_english_style_string("dark chiaroscuro tension"))
        errs = validate_visual_payload("classical_broll", {"subject": "مزاد التوليب", "mood": "dark chiaroscuro tension", "era": "1637"})
        self.assertTrue(errs)

    def test_2_display_text_preserves_western_digits_1634_and_1637(self) -> None:
        disp_in = "في عام 1634 ارتفع السعر، ثم انهار في عام 1637 بنسبة 96% بقيمة $1.3B."
        sp_in = "فِي عَامِ ألفٍ وَسِتِّمِئَةٍ وَأَرْبَعَةٍ وَثَلَاثِينَ ارْتَفَعَ السِّعْرُ، ثُمَّ انْهَارَ فِي عَامِ ألفٍ وَسِتِّمِئَةٍ وَسَبْعَةٍ وَثَلَاثِينَ."
        disp_out, sp_out = cloud_director.enforce_word_parity(disp_in, sp_in)
        self.assertIn("1634", disp_out)
        self.assertIn("1637", disp_out)
        self.assertIn("96%", disp_out)
        self.assertIn("$1.3B", disp_out)
        self.assertNotIn("ألف وستمائة", disp_out)
        self.assertNotIn("1634", sp_out)
        self.assertNotIn("1637", sp_out)

        # Unambiguous leaked spelled-out years restore cleanly to digits
        restored = restore_spelled_years_to_digits("في العام ألف وستمائة وأربعة وثلاثين ثم ألف وستمائة وسبعة وثلاثين")
        self.assertIn("1634", restored)
        self.assertIn("1637", restored)
        self.assertTrue(detect_spelled_out_numbers_in_display("في العام ألف وستمائة وأربعة وثلاثين"))
        self.assertEqual(verify_dual_track_hygiene("في عام 1634 انهار السوق 96%", "في عام ألف وستمئة وأربعة وثلاثين انهار السوق ستة وتسعين في المئة"), [])

    def test_3_flying_documents_capped_at_2_and_contextual_stamps(self) -> None:
        scenes = []
        for i in range(10):
            scenes.append(
                {
                    "id": f"Scene{i + 1:02d}",
                    "estimatedDurationSec": 9.0,
                    "display_text": f"في 1634 وقع تاجر عقد ورق رسمي رقم {i + 1} ثم سجل مزاد هارلم في 1637 وانهار السعر.",
                }
            )
        choreograph_episode_motion_beats(scenes)
        doc_beats = [
            b
            for sc in scenes
            for b in sc["motion_beats"]
            if b["visual_mode"] == "flying_documents"
        ]
        self.assertLessEqual(len(doc_beats), MAX_FLYING_DOCUMENTS_PER_EPISODE)
        self.assertEqual(MAX_FLYING_DOCUMENTS_PER_EPISODE, 2)
        for db in doc_beats:
            stamp = db["visual_payload"].get("stamp_label")
            self.assertTrue(stamp)
            self.assertNotEqual(stamp, "باطل", "Must assign contextual stamp label, never blindly hardcode باطل")
        # Adjacent scenes must NOT share the exact same leading 2-beat sequence
        for i in range(1, len(scenes)):
            prev_seq = tuple(b["visual_mode"] for b in scenes[i - 1]["motion_beats"][:2])
            cur_seq = tuple(b["visual_mode"] for b in scenes[i]["motion_beats"][:2])
            self.assertNotEqual(prev_seq, cur_seq, f"Scenes {i} and {i + 1} repeated identical leading sequence {cur_seq}")
        # Validator itself rejects episodes with > 2 flying_documents
        bad_scenes = [
            {
                "id": f"S{i}",
                "estimatedDurationSec": 3.0,
                "display_text": "عقد ورق رسمي",
                "motion_beats": [
                    {
                        "beat_id": f"b{i}",
                        "visual_mode": "flying_documents",
                        "trigger_word": "عقد",
                        "visual_payload": {"documents": [{"title": "عقد بيع آجل", "excerpt": "وثيقة قديمة"}], "stamp_label": "عقد ورق"},
                        "visual_search_query": "historical parchment contract desk",
                    }
                ],
            }
            for i in range(3)
        ]
        errs = validate_motion_beats_density(bad_scenes)
        self.assertTrue(any("flying_documents cap" in e for e in errs))

    def test_4_semantic_payload_validation_rejects_stop_words_and_fragments(self) -> None:
        self.assertTrue(validate_visual_payload("crash_curve", {"title": "لكن", "points": [{"label": "1634", "value": 10}, {"label": "1637", "value": 2}]}))
        self.assertTrue(validate_visual_payload("focus_callout", {"label": "وثلاثين", "target_coords": {"x": 50, "y": 40}}))
        self.assertTrue(validate_visual_payload("flow_arrows", {"nodes": ["لكن الألعاب الوهمية لها", "ففي فبراير من عام"]}))
        self.assertTrue(validate_visual_payload("animated_scale", {"left_side": {"label": "المقارنة", "weight": 40}, "right_side": {"label": "لكن", "weight": 80}}))
        # Valid semantic payloads pass cleanly
        self.assertEqual(validate_visual_payload("animated_scale", {"left_label": "منزل كامل", "right_label": "بصلة زهرة واحدة", "counter_label": "1634"}), [])
        self.assertEqual(validate_visual_payload("crash_curve", {"title": "انهيار سوق التوليب", "accent_label": "ذروة 1637", "drop_percent": 95, "points": [{"label": "1634", "value": 20}, {"label": "1637", "value": 1}]}), [])
        self.assertEqual(validate_visual_payload("flow_arrows", {"nodes": ["شراء الورق", "تضخم الوهم", "انهيار فوري"]}), [])
        self.assertEqual(validate_visual_payload("focus_callout", {"label": "توقف المزايدة", "note": "بداية الذعر في السوق", "target_coords": {"x": 52, "y": 42}}), [])

    def test_5_asset_guard_rejects_inappropriate_and_enforces_topic_relevance(self) -> None:
        tulip_ctx = "جنون التوليب في أمستردام 1634 1637 Tulip Mania Dutch Golden Age"
        for bad_title, expected_code in [
            ("Semi-nude male statue bare torso sculpture", "nudity_or_myth_nude"),
            ("Ancient Hebrew Torah manuscript parchment", "unrelated_religion_or_script"),
            ("Ethiopian Orthodox icon Virgin Mary painting", "unrelated_religion_or_script"),
            ("Modern graffiti storefront street art", "unrelated_modern_storefront"),
            ("Exploding WWII battleship naval explosion 1941", "unrelated_war_or_explosion"),
        ]:
            rejected, codes, _ = check_metadata_rejection(
                title=bad_title, width=1600, height=1000, topic_context=tulip_ctx
            )
            self.assertTrue(rejected, f"Expected rejection for {bad_title!r}")
            self.assertIn(expected_code, codes)

        # Vague single-word queries enrich into concrete topic-anchored Dutch Tulip queries
        q = synthesize_english_visual_query("greed", topic_context=tulip_ctx)
        self.assertNotEqual(q.lower().strip(), "greed")
        self.assertTrue(any(k in q.lower() for k in ("dutch", "amsterdam", "tulip", "coins", "stock")))
        anchors = derive_topic_anchor_queries(tulip_ctx)
        self.assertTrue(any("tulip" in a.lower() for a in anchors))

        # Vision relevance_score < 7 must be rejected
        low_rel = gemini_vision_quality_gate(
            b"",
            query="Dutch Golden Age tulip still life painting",
            title="clean_archive_photo.jpg",
            width=1600,
            height=1000,
            topic_context=tulip_ctx,
            vision_caller=lambda _b, _q, _s, _h: {"relevant": True, "relevance_score": 5, "quality_score": 9, "reason": "tangential"},
        )
        self.assertFalse(low_rel.accepted)
        self.assertIn("low_relevance_score", low_rel.rejection_codes)

        # When all candidates fail relevance, fallback cleanly to abstract LivingCanvas stage (NO off-topic image wired)
        script = {
            "slug": "tulip-fallback-test",
            "title": "جنون التوليب 1634",
            "platform": "youtube",
            "scenes": [
                {
                    "id": "Scene01",
                    "display_text": "في 1634 ارتفع سعر التوليب",
                    "motion_beats": [
                        {"beat_id": "b1", "visual_mode": "marker_highlight", "trigger_word": "1634", "visual_search_query": "Dutch tulip painting", "visual_payload": {}},
                    ],
                }
            ],
        }
        fake_http = lambda _u, _h, _t: {
            "query": {
                "pages": {
                    "901": {
                        "title": "File:WWII_Battleship_Exploding.jpg",
                        "imageinfo": [{"mime": "image/jpeg", "width": 1600, "height": 1000, "url": "https://upload.wikimedia.org/ship.jpg", "extmetadata": {}}],
                    }
                }
            }
        }
        audit = source_episode_visual_assets(script, http_get_json=fake_http, http_get_bytes=lambda _u, _t: b"")
        self.assertEqual(audit["unique_count"], 0)
        self.assertEqual(audit["abstract_stage_fallback_count"], 1)
        self.assertNotIn("media_url", script["scenes"][0]["motion_beats"][0]["visual_payload"])

    def test_7_youtube_master_enforces_4_to_6_min_650_to_900_words(self) -> None:
        profile = VIRAL_MODE_PROFILES["youtube_master"]
        self.assertEqual(profile.duration_min_sec, 240)
        self.assertEqual(profile.duration_max_sec, 360)
        self.assertEqual(profile.word_min, 650)
        self.assertEqual(profile.word_max, 900)

        # Even if caller passes a low duration (e.g. 120s), youtube_master clamps to 650-900 words
        sc_low, wc_low = cloud_director.compute_scene_plan("youtube", 120, production_mode="youtube_master")
        self.assertTrue(650 <= wc_low <= 900, f"Expected 650-900 words, got {wc_low}")
        self.assertGreaterEqual(sc_low, 16)

        sc_hi, wc_hi = cloud_director.compute_scene_plan("youtube", 420, production_mode="youtube_master")
        self.assertTrue(650 <= wc_hi <= 900, f"Expected 650-900 words, got {wc_hi}")
        self.assertLessEqual(sc_hi, 24)

        # tiktok_viral stays tight at 45-60s (115-155 words)
        sc_tt, wc_tt = cloud_director.compute_scene_plan("tiktok", 50, production_mode="tiktok_viral")
        self.assertTrue(115 <= wc_tt <= 155, f"Expected 115-155 words for tiktok_viral, got {wc_tt}")
        self.assertTrue(5 <= sc_tt <= 6)


if __name__ == "__main__":
    unittest.main()
