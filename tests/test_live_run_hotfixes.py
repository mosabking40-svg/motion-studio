"""Regression tests covering the 4 live GitHub Actions runtime fixes:
1. Dual-track word parity check tolerates digits/currencies in display_text vs vowelled/spelled-out Arabic in tts_text.
2. Gemini API read timeout >= 120s (150s), TimeoutError capped to 1 attempt/model, maxOutputTokens >= 16384 (32768 YT), and truncated JSON repair.
3. asset_guard.py sends compliant Wikimedia User-Agent header, synthesizes English queries, and recovers via broad Tier 2 fallbacks.
4. 3-pillar documentary filter reframes generic self-help topics into concrete case studies.
"""

from __future__ import annotations

import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.core.gemini_models import (  # noqa: E402
    DEFAULT_JSON_MAX_OUTPUT_TOKENS,
    FIRST_SWEEP_MAX_TIMEOUT_SEC,
    YOUTUBE_LONG_MAX_OUTPUT_TOKENS,
    call_gemini_generate_content,
    clear_model_cache,
    extract_json_object_from_gemini_response,
)
from engine.editorial.content_constitution import (  # noqa: E402
    is_generic_self_help_topic,
    reframe_youtube_topic_to_documentary,
)
from engine.media.asset_guard import (  # noqa: E402
    USER_AGENT,
    fetch_tier2_wikimedia_archival,
    source_episode_visual_assets,
    synthesize_english_visual_query,
)


class _FakeResp:
    def __init__(self, payload: dict) -> None:
        self._raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def read(self) -> bytes:
        return self._raw

    def __enter__(self) -> "_FakeResp":
        return self

    def __exit__(self, *_args) -> bool:
        return False


class TestLiveRunHotfixes(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()

    def tearDown(self) -> None:
        clear_model_cache()

    def test_1_word_parity_handles_digits_currencies_and_vowelled_arabic(self) -> None:
        display_text = "في عام 1634 بيعت 300 بصلة مقابل $1.3B دون أن يلاحظ أحد."
        tts_text = (
            "فِي عَامِ أَلْفٍ وَسِتِّمِئَةٍ وَأَرْبَعَةٍ وَثَلَاثِينَ بَاعُوا "
            "ثَلَاثَمِئَةِ بَصَلَةٍ مُقَابِلَ وَاحِدٍ وَثَلَاثَةٍ مِنْ عَشْرَةِ "
            "مِلْيَارِ دُولَارٍ دُونَ أَنْ يُلَاحِظَ أَحَدْ."
        )
        ok, d_cnt, s_cnt, note = cloud_director.check_dual_track_word_parity(display_text, tts_text)
        self.assertTrue(ok, f"Expected parity pass for digits/currency vs Arabic words, got {note} (d={d_cnt}, s={s_cnt})")

        # Even if extreme variance occurs, helper reports cleanly without raising RuntimeError
        ok_var, _, _, note_var = cloud_director.check_dual_track_word_parity(
            "كلمة",
            "واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة عشرة",
        )
        self.assertFalse(ok_var)
        self.assertIn("variance_exceeds_tolerance", note_var)

    def test_2_gemini_timeout_150s_single_attempt_and_max_output_tokens_and_json_repair(self) -> None:
        self.assertGreaterEqual(FIRST_SWEEP_MAX_TIMEOUT_SEC, 120.0)
        self.assertGreaterEqual(DEFAULT_JSON_MAX_OUTPUT_TOKENS, 16384)
        self.assertGreaterEqual(YOUTUBE_LONG_MAX_OUTPUT_TOKENS, 32768)

        seen_calls: list[tuple[str, float, dict]] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            body = json.loads(req.data.decode("utf-8"))
            model_part = url.split("/models/", 1)[1].split(":", 1)[0]
            seen_calls.append((model_part, float(timeout), body))
            if model_part == "gemini-timeout-model":
                raise TimeoutError("The read operation timed out")
            return _FakeResp(
                {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": json.dumps(
                                            {"scenes": [{"id": "Scene01", "narration": "نص"}]},
                                            ensure_ascii=False,
                                        )
                                    }
                                ]
                            }
                        }
                    ]
                }
            )

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini_generate_content(
                api_key="AIzaTestTimeoutKey",
                parts=[{"text": "generate youtube script"}],
                timeout_sec=150.0,
                max_output_tokens=YOUTUBE_LONG_MAX_OUTPUT_TOKENS,
                models=["gemini-timeout-model", "gemini-ok-model"],
            )

        self.assertEqual(res["scenes"][0]["id"], "Scene01")
        # TimeoutError model MUST be attempted strictly once (no Pass 2 retry!)
        self.assertEqual([c[0] for c in seen_calls], ["gemini-timeout-model", "gemini-ok-model"])
        for _, t_val, payload in seen_calls:
            self.assertGreaterEqual(t_val, 120.0)
            self.assertEqual(payload["generationConfig"]["responseMimeType"], "application/json")
            self.assertGreaterEqual(payload["generationConfig"]["maxOutputTokens"], 16384)

        # Verify truncated JSON repair (char-16129 style mid-scene truncation)
        truncated_payload = {
            "candidates": [
                {
                    "finishReason": "MAX_TOKENS",
                    "content": {
                        "parts": [
                            {
                                "text": (
                                    '{"title": "فقاعة التوليب", "scenes": ['
                                    '{"id": "Scene01", "narration": "في عام 1634"}, '
                                    '{"id": "Scene02", "narration": "نص مقطوع'
                                )
                            }
                        ]
                    },
                }
            ]
        }
        repaired = extract_json_object_from_gemini_response(truncated_payload)
        self.assertEqual(repaired["title"], "فقاعة التوليب")
        self.assertEqual(len(repaired["scenes"]), 1)
        self.assertEqual(repaired["scenes"][0]["id"], "Scene01")

    def test_3_asset_guard_sends_compliant_user_agent_and_recovers_via_fallback(self) -> None:
        self.assertIn("AtharStudioBot", USER_AGENT)
        self.assertIn("https://github.com/", USER_AGENT)

        seen_headers: list[dict[str, str]] = []
        seen_urls: list[str] = []

        def fake_http(url: str, headers: dict[str, str], _timeout: float):
            seen_urls.append(url)
            seen_headers.append(dict(headers))
            # Simulate primary specific query returning 0 hits; broad Rembrandt fallback returns 2 valid paintings
            if "Rembrandt" in url or "Caravaggio" in url or "classical" in url:
                return {
                    "query": {
                        "pages": {
                            "9001": {
                                "title": "File:Rembrandt_Dark_Portrait_1660.jpg",
                                "imageinfo": [
                                    {
                                        "mime": "image/jpeg",
                                        "width": 1600,
                                        "height": 1200,
                                        "url": "https://upload.wikimedia.org/rembrandt_dark.jpg",
                                        "extmetadata": {"ImageDescription": {"value": "chiaroscuro oil painting"}},
                                    }
                                ],
                            },
                            "9002": {
                                "title": "File:Caravaggio_Archival_1605.jpg",
                                "imageinfo": [
                                    {
                                        "mime": "image/jpeg",
                                        "width": 1800,
                                        "height": 1200,
                                        "url": "https://upload.wikimedia.org/caravaggio_dark.jpg",
                                        "extmetadata": {"ImageDescription": {"value": "17th century chiaroscuro painting"}},
                                    }
                                ],
                            },
                        }
                    }
                }
            return {"query": {"pages": {}}}

        # Direct Tier 2 call always passes descriptive User-Agent header
        _ = fetch_tier2_wikimedia_archival("very obscure unmatched query", http_get_json=fake_http)
        self.assertTrue(seen_headers)
        self.assertEqual(seen_headers[0].get("User-Agent"), USER_AGENT)

        # Arabic/empty query synthesizes concrete English query
        synth = synthesize_english_visual_query("لماذا يهرب عقلك", pillar_tag="money_psychology", scene_index=0)
        self.assertRegex(synth, r"^[A-Za-z0-9\s\-]+$")

        # End-to-end recovery yields non-zero unique Tier 2 assets even when primary misses
        script = {
            "slug": "recovery-test",
            "platform": "youtube",
            "pillar_tag": "money_psychology",
            "scenes": [
                {
                    "id": "Scene01",
                    "display_text": "مشهد افتتاحي",
                    "visual_search_query_en": "extremely obscure unmatched query xyz",
                }
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            audit = source_episode_visual_assets(
                script,
                output_dir=tmp,
                http_get_json=fake_http,
                http_get_bytes=lambda u, _t: b"\xff\xd8\xff" + u.encode("utf-8"),
                vision_caller=lambda _b, _q, _s, _h: {"relevant": True, "quality_score": 8.5, "reason": "ok"},
            )
        self.assertGreater(audit["unique_count"], 0)
        self.assertGreater(audit["tier2_archival_count"], 0)
        self.assertGreater(audit["tier2_fallback_hits"], 0)

    def test_4_three_pillar_documentary_filter_reframes_generic_self_help(self) -> None:
        bad_topic = "فخ الثلاث ساعات لماذا يهرب عقلك من الإنجاز"
        self.assertTrue(is_generic_self_help_topic(bad_topic))
        reframed, pillar, was_reframed = reframe_youtube_topic_to_documentary(bad_topic)
        self.assertTrue(was_reframed)
        self.assertNotEqual(reframed, bad_topic)
        self.assertIn(pillar, {"brain_habits", "decision_biases", "rare_cases", "money_psychology"})

        # Concrete historical/financial documentary topic stays untouched
        good_topic = "فقاعة التوليب عام 1637: كيف بيعت بصلة مقابل منزل؟"
        self.assertFalse(is_generic_self_help_topic(good_topic))
        kept, _, was_kept_reframed = reframe_youtube_topic_to_documentary(good_topic)
        self.assertFalse(was_kept_reframed)
        self.assertEqual(kept, good_topic)


if __name__ == "__main__":
    unittest.main()
