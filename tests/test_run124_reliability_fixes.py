"""Regression tests for Run #124 (`youtube_master`) reliability fixes:
1. Scene20 Arabic false-positive polarity rejection (`card_to_voice_alignment`).
2. Scene15 numeric mismatch `[21.0]` vs `[20.0]` deterministic auto-repair (no fatal crash).
3. Zero-waste Gemini failover: 0 retries on 429/503/TimeoutError, run-scoped cooldown blacklist,
   fast promotion to high-quota models (`gemini-3.5-flash-lite`, `gemini-flash-latest`, `gemini-2.5-flash`),
   and timeout caps (`critic` <= 60s, `cloud_director` <= 120s).
"""

from __future__ import annotations

import copy
import io
import json
import os
from pathlib import Path
import sys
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
    DEFAULT_READ_TIMEOUT_SEC,
    call_gemini_generate_content,
    clear_model_cache,
    get_cooldown_models,
)
from engine.critics.common import call_free_gemini_json  # noqa: E402
from engine.critics.council import CriticCouncil  # noqa: E402
from engine.critics.story_script_critic import StoryScriptCritic  # noqa: E402
from engine.editorial.script_validator import (  # noqa: E402
    audit_card_narration_consistency,
    repair_card_narration_numeric_mismatch,
)


class _FakeHTTPResponse:
    def __init__(self, payload: dict) -> None:
        self._bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def read(self) -> bytes:
        return self._bytes

    def __enter__(self) -> "_FakeHTTPResponse":
        return self

    def __exit__(self, *_args) -> bool:
        return False


def _http_err(url: str, code: int, msg: str, body: dict | str) -> urllib.error.HTTPError:
    raw = json.dumps(body).encode("utf-8") if isinstance(body, dict) else str(body).encode("utf-8")
    return urllib.error.HTTPError(url=url, code=code, msg=msg, hdrs=None, fp=io.BytesIO(raw))  # type: ignore[arg-type]


def _gemini_ok(obj: dict) -> _FakeHTTPResponse:
    return _FakeHTTPResponse(
        {"candidates": [{"content": {"parts": [{"text": json.dumps(obj, ensure_ascii=False)}]}}]}
    )


class TestRun124ReliabilityFixes(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()

    def tearDown(self) -> None:
        clear_model_cache()

    def test_1_scene20_arabic_polarity_false_positive_fixed(self) -> None:
        card = "«الوعي ليس حالة دائمة، بل اختيار تتخذه في كل لحظة لكسر السهو دانيال كانمان»"
        narration = "الوعي ليس حالة دائمة، بل هو اختيار متجدد تتخذه في كل لحظة تقرر فيها كسر السهو واستعادة المقود."

        scene20 = {
            "id": "Scene20",
            "template": "quote",
            "technique_id": "clean_typography",
            "quoteText": card,
            "narration_text": narration,
            "narration": narration,
            "displayText": narration,
        }

        # Direct validator check: ZERO polarity contradiction
        errs = audit_card_narration_consistency(scene20, author_candidates=["دانيال كانمان"])
        self.assertEqual(errs, [], f"Unexpected Scene20 consistency errors: {errs}")

        # Even WITHOUT author_candidates passed, high lexical overlap + matching negation prevents false positive
        errs_no_author = audit_card_narration_consistency(scene20)
        self.assertEqual(errs_no_author, [], f"Unexpected Scene20 errors without author list: {errs_no_author}")

        # StoryScriptCritic passes Scene20 with zero high/medium card_to_voice_alignment issues
        storyboard = {
            "blueprint_id": "athar_youtube_ar",
            "platform": "youtube",
            "metadata": {"author": "دانيال كانمان"},
            "scenes": [scene20],
        }
        critic = StoryScriptCritic(use_llm=False)
        report, _ = critic.evaluate_and_repair(storyboard)
        polarity_issues = [
            i for i in report.issues
            if i.get("rule_id") == "card_to_voice_alignment" and i.get("severity") in ("high", "medium")
        ]
        self.assertEqual(polarity_issues, [], f"Unexpected Scene20 critic issues: {polarity_issues}")

        # Genuine opposing polarity MUST still be caught
        opposing = {
            "id": "Scene05",
            "secondaryText": "الدماغ لا يصنع العدو أبداً",
            "narration_text": "الدماغ يصنع العدو في لحظات الخوف.",
        }
        opp_errs = audit_card_narration_consistency(opposing)
        self.assertTrue(any("Polarity contradiction" in e for e in opp_errs), opp_errs)

    def test_2_scene15_numeric_mismatch_21_vs_20_auto_repairs_without_abort(self) -> None:
        # Case A: statData.value = 21 vs narration 20
        narr_15 = "في التجربة الشهيرة طلب الباحثون من المشاركين مراجعة 20 خياراً قبل اتخاذ القرار."
        scene15_stat = {
            "id": "Scene15",
            "template": "stat",
            "technique_id": "concept_physics",
            "statData": {"value": 21, "unitLabel": "خياراً"},
            "hookHeadline": "21 خياراً أمام المشارك",
            "secondaryText": "21.0% خطأ تقدير أولي",
            "narration_text": narr_15,
            "narration": narr_15,
            "displayText": narr_15,
        }

        repaired_direct = copy.deepcopy(scene15_stat)
        changed = repair_card_narration_numeric_mismatch(repaired_direct)
        self.assertTrue(changed)
        self.assertEqual(repaired_direct["statData"]["value"], 20)
        self.assertIn("20", repaired_direct["hookHeadline"])
        self.assertNotIn("21", repaired_direct["hookHeadline"])
        self.assertIn("20.0%", repaired_direct["secondaryText"])
        self.assertEqual(audit_card_narration_consistency(repaired_direct), [])

        # Arabic-Indic digit formatting preservation (٢١ -> ٢٠)
        scene_ar_digits = {
            "id": "Scene15b",
            "hookHeadline": "٢١ خياراً أمام المشارك",
            "narration_text": "اختبر الباحثون 20 خياراً فقط.",
        }
        self.assertTrue(repair_card_narration_numeric_mismatch(scene_ar_digits))
        self.assertIn("٢٠", scene_ar_digits["hookHeadline"])
        self.assertEqual(audit_card_narration_consistency(scene_ar_digits), [])

        # End-to-end StoryScriptCritic & CriticCouncil auto-repair Scene15 cleanly and pass!
        storyboard = {
            "blueprint_id": "athar_youtube_ar",
            "platform": "youtube",
            "metadata": {"author": "دانيال كانمان"},
            "scenes": [scene15_stat],
        }
        council = CriticCouncil(use_script_llm=False)
        council_report, repaired_sb = council.run(
            storyboard,
            verify_disk_assets=False,
            enable_visual_critic=False,
            persist_to_supabase=False,
        )
        self.assertTrue(council_report.passed, f"Expected council pass after numeric repair: {council_report.script_critic}")
        self.assertEqual(repaired_sb["scenes"][0]["statData"]["value"], 20)
        self.assertNotIn("21", repaired_sb["scenes"][0]["hookHeadline"])

    def test_3_gemini_zero_retry_cooldown_fast_promotion_and_timeout_caps(self) -> None:
        self.assertLessEqual(DEFAULT_READ_TIMEOUT_SEC, 120.0)

        api_key = "AIzaRun124ZeroRetryKey"
        seen_calls: list[tuple[str, float]] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model = url.split("/models/", 1)[1].split(":", 1)[0]
            seen_calls.append((model, float(timeout)))
            if model == "gemini-3.8-flash":
                raise TimeoutError("Read timed out")
            if model == "gemini-3.7-flash":
                raise _http_err(url, 429, "Too Many Requests", {"error": {"code": 429, "message": "quota exhausted"}})
            if model == "gemini-3.6-flash":
                raise AssertionError("Should skip 3.6-flash and jump straight to fast high-quota models after 2 timeout/429 hits!")
            if model == "gemini-3.5-flash":
                raise AssertionError("Should skip 3.5-flash and jump straight to fast high-quota models after 2 timeout/429 hits!")
            if model == "gemini-3.5-flash-lite":
                raise _http_err(url, 503, "Service Unavailable", {"error": {"code": 503, "message": "busy"}})
            if model == "gemini-flash-latest":
                return _gemini_ok({"ok": True, "model": "gemini-flash-latest"})
            raise AssertionError(f"Unexpected model called: {model}")

        models_waterfall = [
            "gemini-3.8-flash",
            "gemini-3.7-flash",
            "gemini-3.6-flash",
            "gemini-3.5-flash",
            "gemini-2.5-pro",
            "gemini-3.5-flash-lite",
            "gemini-flash-latest",
            "gemini-2.5-flash",
        ]

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res1 = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "draft"}],
                timeout_sec=150.0,
                models=models_waterfall,
                log_prefix="[cloud-director]",
            )

        self.assertEqual(res1["model"], "gemini-flash-latest")
        # Strictly 1 attempt per model (0 retries on TimeoutError, 429, 503) and fast promotion after 2 hits
        self.assertEqual(
            [m for m, _ in seen_calls],
            [
                "gemini-3.8-flash",
                "gemini-3.7-flash",
                "gemini-3.5-flash-lite",
                "gemini-flash-latest",
            ],
        )
        # cloud_director timeout capped at 120s
        self.assertTrue(all(t <= 120.0 for _, t in seen_calls))
        # Exhausted/timed-out models recorded in run-scoped cooldown set
        self.assertIn("gemini-3.8-flash", get_cooldown_models())
        self.assertIn("gemini-3.7-flash", get_cooldown_models())

        # Subsequent [critic] call in SAME run MUST skip cooldown models and cap read timeout at 60s
        critic_calls: list[tuple[str, float]] = []

        def fake_critic_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model = url.split("/models/", 1)[1].split(":", 1)[0]
            critic_calls.append((model, float(timeout)))
            if model in {"gemini-3.8-flash", "gemini-3.7-flash"}:
                raise AssertionError(f"Critic re-hit cooldown model {model}!")
            return _gemini_ok({"issues": [], "patches": []})

        with (
            mock.patch.dict(os.environ, {"GEMINI_API_KEY": api_key}, clear=False),
            mock.patch("urllib.request.urlopen", side_effect=fake_critic_urlopen),
        ):
            call_free_gemini_json(
                [{"text": "audit"}],
                timeout_sec=150.0,
                models=["gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-latest", "gemini-2.5-flash"],
            )

        self.assertEqual(len(critic_calls), 1)
        self.assertEqual(critic_calls[0][0], "gemini-flash-latest")
        self.assertLessEqual(critic_calls[0][1], 60.0)


if __name__ == "__main__":
    unittest.main()
