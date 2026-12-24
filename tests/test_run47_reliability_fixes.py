"""Regression tests for Run #47 (`athar-yt-1797781811-aowm`) blockers:
1. Scene18 Arabic qualified-negation + contrast idiom (`لا ... بحذافيره، لكنه ...`) passes
   `audit_card_narration_consistency` and `CriticCouncil` with ZERO fatal rejection.
2. Any heuristic `card_vs_narration` polarity finding with `suggestion=None` is auto-repaired
   or downgraded to non-blocking `severity='warning'` (NEVER hard-aborts with exit code 1).
3. `503` on `gemini-3.8-flash` followed by success on `gemini-3.5-flash-lite` calls
   `gemini-3.8-flash` strictly ONCE and emits its diagnostic warning strictly ONCE (no
   duplicate stdout + stderr output). Emergency Pass 2 runs over `503` models only if EVERY
   candidate model in the discovered list failed first.
"""

from __future__ import annotations

import io
import json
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

from engine.core.gemini_models import (  # noqa: E402
    call_gemini_generate_content,
    clear_model_cache,
)
from engine.critics.council import CriticCouncil  # noqa: E402
from engine.critics.story_script_critic import StoryScriptCritic  # noqa: E402
from engine.editorial.script_validator import (  # noqa: E402
    audit_card_narration_consistency,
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


class TestRun47ReliabilityFixes(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()

    def tearDown(self) -> None:
        clear_model_cache()

    def test_scene18_arabic_qualified_negation_contrast_passes_council(self) -> None:
        card = "التاريخ يعيد نفسه، لكن بطمع جديد ولباس مختلف."
        narration = "التاريخ لا يعيد نفسه بحذافيره، لكنه يطبع نفس الطمع في عقول أجيال جديدة بلباس مختلف."

        for card_field in ("quoteText", "secondaryText", "hookHeadline"):
            scene18 = {
                "id": "Scene18",
                "template": "quote" if card_field == "quoteText" else "stat",
                "technique_id": "clean_typography",
                card_field: card,
                "narration_text": narration,
                "narration": narration,
                "displayText": narration,
            }
            errs = audit_card_narration_consistency(scene18)
            self.assertEqual(errs, [], f"Unexpected Scene18 error for {card_field}: {errs}")

            storyboard = {
                "blueprint_id": "athar_youtube_ar",
                "platform": "youtube",
                "metadata": {"author": "مؤلف تجريبي"},
                "scenes": [scene18],
            }
            council = CriticCouncil(use_script_llm=False)
            report, _ = council.run(
                storyboard,
                verify_disk_assets=False,
                enable_visual_critic=False,
                persist_to_supabase=False,
            )
            self.assertTrue(report.passed, f"CriticCouncil rejected Scene18 ({card_field}): {report.script_critic}")
            high_issues = [
                i for i in (report.script_critic.get("issues") or [])
                if i.get("severity") in ("high", "medium")
            ]
            self.assertEqual(high_issues, [])

        # Additional Arabic contrast/qualification idioms
        extra_pairs = [
            (
                "المال أداة حرية وليس غاية",
                "المال ليس فقط أداة حرية، بل هو اختبار حقيقي للوعي.",
            ),
            (
                "النموذج ينجح في السوق المحلي",
                "النموذج لا ينجح حرفياً في كل سوق، إلا أنه يتكرر في البيئات المشابهة.",
            ),
        ]
        for c_txt, n_txt in extra_pairs:
            sc = {
                "id": "SceneExtra",
                "secondaryText": c_txt,
                "narration_text": n_txt,
            }
            self.assertEqual(audit_card_narration_consistency(sc), [], f"False positive on {c_txt!r} vs {n_txt!r}")

    def test_heuristic_polarity_flag_with_no_suggestion_is_non_blocking_warning(self) -> None:
        # Force a raw heuristic polarity finding on quoteText where no summary repair applies
        opposing_scene = {
            "id": "Scene05",
            "template": "quote",
            "technique_id": "clean_typography",
            "quoteText": "الدماغ لا يصنع العدو أبداً",
            "narration_text": "الدماغ يصنع العدو في لحظات الخوف.",
            "narration": "الدماغ يصنع العدو في لحظات الخوف.",
            "displayText": "الدماغ يصنع العدو في لحظات الخوف.",
        }
        # Validator itself still detects genuine direct opposing polarity
        raw_errs = audit_card_narration_consistency(opposing_scene)
        self.assertTrue(any("Polarity contradiction" in e for e in raw_errs), raw_errs)

        # Tier-1 StoryScriptCritic & CriticCouncil downgrade unrepairable heuristic polarity
        # findings to non-blocking `severity='warning'` and NEVER fail the episode.
        storyboard = {
            "blueprint_id": "athar_youtube_ar",
            "platform": "youtube",
            "metadata": {"author": "مؤلف تجريبي"},
            "scenes": [opposing_scene],
        }
        critic = StoryScriptCritic(use_llm=False)
        s_report, _ = critic.evaluate_and_repair(storyboard)
        polarity_issues = [
            i for i in s_report.issues
            if i.get("rule_id") == "card_to_voice_alignment" and i.get("field") == "card_vs_narration"
        ]
        self.assertTrue(polarity_issues)
        for iss in polarity_issues:
            self.assertEqual(iss["severity"], "warning")
            self.assertIsNone(iss["suggestion"])
        self.assertTrue(s_report.passed, f"Heuristic polarity should be non-blocking: {s_report.issues}")

        council = CriticCouncil(use_script_llm=False)
        c_report, _ = council.run(
            storyboard,
            verify_disk_assets=False,
            enable_visual_critic=False,
            persist_to_supabase=False,
        )
        self.assertTrue(c_report.passed)

    def test_503_on_38_flash_called_and_logged_strictly_once_before_35_flash_lite(self) -> None:
        api_key = "AIzaRun47SingleAttemptKey"
        seen_models: list[str] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model = url.split("/models/", 1)[1].split(":", 1)[0]
            seen_models.append(model)
            if model == "gemini-3.8-flash":
                raise _http_err(url, 503, "Service Unavailable", {"error": {"code": 503, "message": "high demand"}})
            if model == "gemini-3.5-flash-lite":
                return _gemini_ok({"ok": True, "model": "gemini-3.5-flash-lite"})
            raise AssertionError(f"Unexpected model: {model}")

        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("sys.stdout", stdout_buf),
            mock.patch("sys.stderr", stderr_buf),
        ):
            res = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "draft"}],
                models=["gemini-3.8-flash", "gemini-3.5-flash-lite"],
                log_prefix="[cloud-director]",
            )

        self.assertEqual(res["model"], "gemini-3.5-flash-lite")
        self.assertEqual(seen_models, ["gemini-3.8-flash", "gemini-3.5-flash-lite"])
        combined_out = stdout_buf.getvalue() + stderr_buf.getvalue()
        self.assertEqual(combined_out.count("model=gemini-3.8-flash"), 1, f"Duplicate log detected:\n{combined_out}")
        self.assertEqual(stderr_buf.getvalue(), "", f"Unexpected duplicate stderr output:\n{stderr_buf.getvalue()}")

    def test_503_model_cooled_down_and_skipped_within_same_run_window(self) -> None:
        api_key = "AIzaRun47Cooldown503Key"
        calls: list[str] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model = url.split("/models/", 1)[1].split(":", 1)[0]
            calls.append(model)
            if model == "gemini-3.8-flash":
                raise _http_err(url, 503, "Service Unavailable", {"error": {"code": 503, "message": "temporary"}})
            if model == "gemini-3.5-flash-lite":
                return _gemini_ok({"ok": True, "skipped_cooled_503": True})
            raise AssertionError(f"Unexpected model: {model}")

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            with self.assertRaises(RuntimeError):
                call_gemini_generate_content(
                    api_key=api_key,
                    parts=[{"text": "draft 1"}],
                    models=["gemini-3.8-flash"],
                    log_prefix="[cloud-director]",
                )
            res = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "draft 2"}],
                models=["gemini-3.8-flash", "gemini-3.5-flash-lite"],
                log_prefix="[cloud-director]",
            )

        self.assertTrue(res["skipped_cooled_503"])
        self.assertEqual(calls, ["gemini-3.8-flash", "gemini-3.5-flash-lite"])


if __name__ == "__main__":
    unittest.main()
