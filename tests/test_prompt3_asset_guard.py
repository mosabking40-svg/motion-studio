"""Prompt 3 CI Test Suite: 3-Tier Asset Sourcing, B-Roll, Zero Reuse & Gemini Vision Gate."""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from engine.media.asset_guard import (  # noqa: E402
    ATHAR_CHIAROSCURO_STYLE_PROMPT,
    EpisodeAssetRegistry,
    build_athar_chiaroscuro_prompt,
    check_metadata_rejection,
    fetch_tier1_broll_candidates,
    fetch_tier2_wikimedia_archival,
    gemini_vision_quality_gate,
    is_broll_target_beat,
    source_episode_visual_assets,
)


def _mock_pexels_and_wikimedia_http(url: str, _headers: dict[str, str], _timeout: float):
    if "api.pexels.com/videos/search" in url:
        return {
            "videos": [
                {
                    "id": 101,
                    "duration": 9,
                    "url": "https://www.pexels.com/video/dark-candle-101/",
                    "image": "https://images.pexels.com/videos/101/preview.jpg",
                    "video_files": [
                        {"file_type": "video/mp4", "width": 1920, "height": 1080, "link": "https://cdn.pexels.com/101.mp4"},
                    ],
                },
                {
                    "id": 102,
                    "duration": 4,  # Too short (<5s) -> rejected
                    "url": "https://www.pexels.com/video/too-short-102/",
                    "image": "https://images.pexels.com/videos/102/preview.jpg",
                    "video_files": [
                        {"file_type": "video/mp4", "width": 1920, "height": 1080, "link": "https://cdn.pexels.com/102.mp4"},
                    ],
                },
                {
                    "id": 103,
                    "duration": 10,
                    "url": "https://www.pexels.com/video/old-archive-103/",
                    "image": "https://images.pexels.com/videos/103/preview.jpg",
                    "video_files": [
                        {"file_type": "video/mp4", "width": 1920, "height": 1080, "link": "https://cdn.pexels.com/103.mp4"},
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
                    "201": {
                        "title": "File:DO MORE motivational quote poster.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 1600,
                                "height": 1200,
                                "url": "https://upload.wikimedia.org/do_more.jpg",
                                "extmetadata": {"ImageDescription": {"value": "DO MORE motivational poster"}},
                            }
                        ],
                    },
                    "202": {
                        "title": "File:Lowres painting.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 800,
                                "height": 600,
                                "url": "https://upload.wikimedia.org/lowres.jpg",
                                "extmetadata": {},
                            }
                        ],
                    },
                    "203": {
                        "title": "File:Rembrandt_Syndics_1662.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 1920,
                                "height": 1280,
                                "url": "https://upload.wikimedia.org/rembrandt_1662.jpg",
                                "extmetadata": {
                                    "ImageDescription": {"value": "17th century Dutch oil on canvas chiaroscuro painting"}
                                },
                            }
                        ],
                    },
                    "204": {
                        "title": "File:Amsterdam_Exchange_1670.jpg",
                        "imageinfo": [
                            {
                                "mime": "image/jpeg",
                                "width": 1600,
                                "height": 1100,
                                "url": "https://upload.wikimedia.org/amsterdam_exchange.jpg",
                                "extmetadata": {
                                    "ImageDescription": {"value": "Historical engraving of Amsterdam stock exchange"}
                                },
                            }
                        ],
                    },
                }
            }
        }
    return {}


class TestPrompt3AssetGuard(unittest.TestCase):
    def test_episode_asset_registry_prevents_reuse(self) -> None:
        reg = EpisodeAssetRegistry()
        self.assertTrue(reg.register("wikimedia:203", url="https://upload.wikimedia.org/a.jpg", content_hash="abc123"))
        self.assertFalse(reg.register("wikimedia:203", url="https://upload.wikimedia.org/other.jpg"))
        self.assertFalse(reg.register("wikimedia:999", url="https://upload.wikimedia.org/a.jpg"))
        self.assertFalse(reg.register("wikimedia:999", url="https://upload.wikimedia.org/b.jpg", content_hash="abc123"))
        self.assertEqual(len(reg.snapshot_ids()), 1)

    def test_metadata_and_vision_rejection_rules(self) -> None:
        for bad_title, expected_code in [
            ("DO MORE. motivational quote poster", "text_overlay"),
            ("Shutterstock watermarked business preview", "watermark_or_logo"),
            ("Random skull on desk", "unrelated_cliche"),
            ("Smiling corporate handshake meeting", "unrelated_cliche"),
            ("Broken statue aesthetic", "unrelated_cliche"),
            ("Extreme close-up mouth crop", "awkward_tight_crop"),
        ]:
            rejected, codes, _ = check_metadata_rejection(title=bad_title, width=1600, height=900)
            self.assertTrue(rejected, f"Expected rejection for {bad_title!r}")
            self.assertIn(expected_code, codes)

        # Low-resolution image (< 1280px) rejected
        low_rej, low_codes, _ = check_metadata_rejection(title="Clean oil painting", width=960, height=720)
        self.assertTrue(low_rej)
        self.assertIn("low_resolution", low_codes)

        # Gemini Vision JSON rejection rules
        def reject_text_vision(_b: bytes, _q: str, _s: str, _h: bool):
            return {
                "relevant": False,
                "has_text_overlay": True,
                "has_watermark_or_logo": False,
                "is_blurry_or_lowres": False,
                "is_unrelated_cliche": False,
                "has_awkward_tight_crop": False,
                "quality_score": 2,
                "reason": "contains English DO MORE overlay",
            }

        decision = gemini_vision_quality_gate(
            b"",
            query="tulip mania 1637 ledger",
            title="clean_filename.jpg",
            width=1600,
            height=900,
            vision_caller=reject_text_vision,
        )
        self.assertFalse(decision.accepted)
        self.assertIn("text_overlay", decision.rejection_codes)

    def test_graceful_missing_optional_keys_and_3tier_sourcing(self) -> None:
        # Missing optional Pexels/Pixabay keys must never crash
        no_key_res = fetch_tier1_broll_candidates(
            "dutch tavern candle",
            pexels_api_key="",
            pixabay_api_key="",
            http_get_json=_mock_pexels_and_wikimedia_http,
        )
        self.assertEqual(no_key_res, [])

        # Tier 2 filters out DO MORE poster and <1280px painting
        archival = fetch_tier2_wikimedia_archival(
            "dutch oil painting",
            min_width=1280,
            http_get_json=_mock_pexels_and_wikimedia_http,
        )
        ids = [a.asset_id for a in archival]
        self.assertIn("wikimedia:203", ids)
        self.assertIn("wikimedia:204", ids)
        self.assertNotIn("wikimedia:201", ids)
        self.assertNotIn("wikimedia:202", ids)

        # B-roll targeting: first 15-20s post drop + peak tension
        self.assertTrue(
            is_broll_target_beat({"emotion": "calm"}, {"visual_mode": "marker_highlight"}, scene_start_sec=6.0, music_drop_sec=2.4)
        )
        self.assertFalse(
            is_broll_target_beat({"emotion": "calm", "display_text": "شرح هادئ"}, {"visual_mode": "marker_highlight"}, scene_start_sec=45.0, music_drop_sec=2.4)
        )

        # End-to-end episode wiring with zero duplicates across beats
        script = {
            "slug": "tulip-1637",
            "platform": "youtube",
            "music_drop_sec": 2.4,
            "scenes": [
                {
                    "id": "Scene01",
                    "emotion": "tension",
                    "display_text": "في عام 1634 انهار المزاد الصامت",
                    "motion_beats": [
                        {"beat_id": "b1", "visual_mode": "classical_broll", "trigger_sec": 3.0, "visual_search_query": "dark candle tavern 17th century", "visual_payload": {}},
                        {"beat_id": "b2", "visual_mode": "crash_curve", "trigger_sec": 6.0, "visual_search_query": "stock collapse archive ledger", "visual_payload": {}},
                    ],
                },
                {
                    "id": "Scene02",
                    "emotion": "calm",
                    "display_text": "مقارنة هادئة بين السعر والقيمة",
                    "motion_beats": [
                        {"beat_id": "b3", "visual_mode": "marker_highlight", "trigger_sec": 35.0, "visual_search_query": "dutch oil painting archive", "visual_payload": {}},
                        {"beat_id": "b4", "visual_mode": "kinetic_quote", "trigger_sec": 40.0, "visual_search_query": "amsterdam stock exchange engraving", "visual_payload": {}},
                        {"beat_id": "b5", "visual_mode": "kinetic_quote", "trigger_sec": 45.0, "visual_search_query": "abstract psychological trap", "visual_payload": {}},
                    ],
                },
            ],
        }

        def _fake_style_gen(prompt: str, dest: Path) -> str:
            self.assertIn("dark chiaroscuro oil painting", prompt)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"png")
            return str(dest)

        with tempfile.TemporaryDirectory() as tmp:
            audit = source_episode_visual_assets(
                script,
                output_dir=tmp,
                pexels_api_key="test-key",
                http_get_json=_mock_pexels_and_wikimedia_http,
                http_get_bytes=lambda u, _t: b"\xff\xd8\xff" + u.encode("utf-8"),
                vision_caller=lambda _b, _q, _s, _h: {"relevant": True, "quality_score": 9, "reason": "authentic dark artwork"},
                style_image_generator=_fake_style_gen,
            )
            self.assertEqual(audit["tier1_broll_count"], 2)
            self.assertEqual(audit["tier2_archival_count"], 2)
            self.assertEqual(audit["tier3_generated_count"], 1)
            self.assertEqual(audit["unique_count"], len(audit["used_asset_ids"]))
            self.assertEqual(audit["unique_count"], 5)

            # Verify direct Prompt 2 LivingCanvas/MotionBeatStage payload wiring
            b1_payload = script["scenes"][0]["motion_beats"][0]["visual_payload"]
            b2_payload = script["scenes"][0]["motion_beats"][1]["visual_payload"]
            self.assertNotEqual(b1_payload["video_url"], b2_payload["video_url"])
            self.assertTrue(script["scenes"][0]["video_url"].endswith(".mp4"))
            b3_payload = script["scenes"][1]["motion_beats"][0]["visual_payload"]
            b4_payload = script["scenes"][1]["motion_beats"][1]["visual_payload"]
            self.assertNotEqual(b3_payload["media_url"], b4_payload["media_url"])

    def test_tier3_style_prompt_locked(self) -> None:
        prompt = build_athar_chiaroscuro_prompt("merchant weighing tulip bulb")
        self.assertIn("NO watermarks", prompt)
        self.assertIn("merchant weighing tulip bulb", prompt)
        self.assertIn("#0A0B0D", ATHAR_CHIAROSCURO_STYLE_PROMPT)


if __name__ == "__main__":
    unittest.main()
