"""Unit and integration tests for unified Gemini ListModels discovery, ID normalization,
in-memory caching, automatic 404 waterfall recovery, and redacted HTTP diagnostics.
"""

from __future__ import annotations

import io
import json
import logging
import os
from pathlib import Path
import sys
import time
import unittest
import urllib.error
from unittest import mock

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.core.gemini_models import (  # noqa: E402
    DEFAULT_FALLBACK_GEMINI_MODELS,
    build_generate_content_url,
    call_gemini_generate_content,
    clear_model_cache,
    discover_gemini_models,
    get_dead_models,
    get_sticky_model,
    normalize_model_id,
    redact_api_key,
)
from engine.critics.common import call_free_gemini_json  # noqa: E402
from engine.editorial.pitch_court import _default_gemini_json_caller  # noqa: E402


class _FakeHTTPResponse:
    def __init__(self, payload: dict) -> None:
        self._bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def read(self) -> bytes:
        return self._bytes

    def __enter__(self) -> "_FakeHTTPResponse":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        return False


def _make_http_error(url: str, code: int, msg: str, body: dict | str) -> urllib.error.HTTPError:
    raw = json.dumps(body).encode("utf-8") if isinstance(body, dict) else str(body).encode("utf-8")
    return urllib.error.HTTPError(
        url=url,
        code=code,
        msg=msg,
        hdrs=None,  # type: ignore[arg-type]
        fp=io.BytesIO(raw),
    )


def _gemini_text_response(obj: dict) -> _FakeHTTPResponse:
    return _FakeHTTPResponse(
        {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"text": json.dumps(obj, ensure_ascii=False)},
                        ]
                    }
                }
            ]
        }
    )


class TestGeminiModelDiscovery(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()

    def tearDown(self) -> None:
        clear_model_cache()

    def test_1_normalize_model_id_and_url_builder_prevent_double_models_prefix(self) -> None:
        cases = {
            "gemini-2.5-flash": "gemini-2.5-flash",
            "models/gemini-2.5-flash": "gemini-2.5-flash",
            "models/models/gemini-2.5-flash": "gemini-2.5-flash",
            " /Models/models/models/gemini-2.0-flash/ ": "gemini-2.0-flash",
            "//models/gemini-2.5-pro//": "gemini-2.5-pro",
        }
        for raw, expected in cases.items():
            self.assertEqual(normalize_model_id(raw), expected)
            url = build_generate_content_url(raw, "SECRET_TEST_KEY_123")
            self.assertNotIn("models/models/", url)
            self.assertEqual(
                url,
                f"https://generativelanguage.googleapis.com/v1beta/models/{expected}:generateContent?key=SECRET_TEST_KEY_123",
            )

        with self.assertRaises(ValueError):
            build_generate_content_url("models/", "SECRET_TEST_KEY_123")

    def test_2_list_models_filtering_priority_ordering_pagination_and_caching(self) -> None:
        page_1 = {
            "models": [
                {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent", "generateContent"]},
                {"name": "models/imagen-3.0-generate-002", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-tts", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/aqa", "supportedGenerationMethods": ["generateContent", "generateAnswer"]},
                {"name": "models/veo-2.0-generate-001", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash-transcribe", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/nano-banana-pro-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/antigravity-preview-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-customtools", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-1.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-embed-only", "supportedGenerationMethods": ["embedContent"]},
            ],
            "nextPageToken": "page-2-token",
        }
        page_2 = {
            "models": [
                {"name": "models/models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemma-3-27b-it", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        seen_urls: list[str] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            seen_urls.append(url)
            if "pageToken=page-2-token" in url:
                return _FakeHTTPResponse(page_2)
            return _FakeHTTPResponse(page_1)

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            first = discover_gemini_models("AIzaTestKeyCache123")
            second = discover_gemini_models("AIzaTestKeyCache123")
            third = discover_gemini_models("AIzaTestKeyCache123")

        # Must fetch ListModels (2 pages) only ONCE across repeated calls
        self.assertEqual(len(seen_urls), 2)
        self.assertEqual(first, second)
        self.assertEqual(first, third)

        # Excluded specialized / non-text-JSON models must never appear
        for excluded_kw in ("transcribe", "nano-banana", "antigravity-preview", "customtools", "embedding", "imagen", "tts", "aqa", "veo"):
            self.assertFalse(any(excluded_kw in m for m in first), f"Unexpected {excluded_kw} in {first}")

        # Strictly filtered and deterministically ranked:
        # top flash + flash-lite -> pro -> deprioritized gemini-2.5-flash -> gemma
        self.assertEqual(
            first,
            [
                "gemini-3.5-flash",
                "gemini-3.5-flash-lite",
                "gemini-2.5-flash-lite",
                "gemini-2.0-flash",
                "gemini-2.5-pro",
                "gemini-1.5-pro",
                "gemini-2.5-flash",
                "gemma-3-27b-it",
            ],
        )

        # Clearing cache triggers a fresh fetch
        clear_model_cache()
        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            discover_gemini_models("AIzaTestKeyCache123")
        self.assertEqual(len(seen_urls), 4)

    def test_3_list_models_transient_failure_degrades_to_fallback_list(self) -> None:
        api_key = "AIzaSecretListFail999"

        def failing_list(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            raise _make_http_error(url, 503, "Service Unavailable", {"error": {"message": "backend down"}})

        with mock.patch("urllib.request.urlopen", side_effect=failing_list):
            models = discover_gemini_models(api_key)

        self.assertEqual(models, list(DEFAULT_FALLBACK_GEMINI_MODELS))

    def test_4_404_waterfall_recovery_across_shared_client_pitch_court_critics_and_cloud_director(self) -> None:
        secret_key = "AIzaSuperSecretKeyWaterfall404"
        list_payload = {
            "models": [
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        def make_waterfall_urlopen(expected_payload: dict):
            calls: list[str] = []

            def fake_urlopen(req, timeout=30):
                url = req.full_url if hasattr(req, "full_url") else str(req)
                calls.append(url)
                if "/v1beta/models?" in url:
                    return _FakeHTTPResponse(list_payload)
                self.assertNotIn("models/models/", url)
                if "gemini-3.5-flash:generateContent" in url:
                    raise _make_http_error(
                        url,
                        404,
                        "Not Found",
                        {"error": {"code": 404, "message": "models/gemini-3.5-flash is not found"}},
                    )
                if "gemini-3.5-flash-lite:generateContent" in url:
                    return _gemini_text_response(expected_payload)
                raise AssertionError(f"Unexpected URL called: {redact_api_key(url, secret_key)}")

            return fake_urlopen, calls

        # 4a. Shared client hits 404 ONCE on gemini-3.5-flash -> blacklists it -> promotes gemini-3.5-flash-lite
        fn_shared, calls_shared = make_waterfall_urlopen({"ok": True, "source": "shared"})
        with mock.patch("urllib.request.urlopen", side_effect=fn_shared):
            res_shared = call_gemini_generate_content(
                api_key=secret_key,
                parts=[{"text": "ping"}],
                system_prompt="sys",
            )
        self.assertEqual(res_shared, {"ok": True, "source": "shared"})
        self.assertEqual(len(calls_shared), 3)  # ListModels + 404 model (once!) + 200 model
        self.assertIn("gemini-3.5-flash", get_dead_models())
        self.assertEqual(get_sticky_model(secret_key), "gemini-3.5-flash-lite")

        # 4b. Pitch Court integration: dead model skipped, sticky working model succeeds on 1st call!
        fn_pitch, calls_pitch = make_waterfall_urlopen({"candidates": [], "winner_angle_id": "A1"})
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": secret_key}, clear=False):
            with mock.patch("urllib.request.urlopen", side_effect=fn_pitch):
                res_pitch = _default_gemini_json_caller("sys", "user")
        self.assertEqual(res_pitch["winner_angle_id"], "A1")
        self.assertEqual(len(calls_pitch), 1)

        # 4c. Critics integration (multimodal vision parts): succeeds on 1st call via sticky cache
        fn_critic, calls_critic = make_waterfall_urlopen({"overall_visual_score": 94, "defects": []})
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": secret_key}, clear=False):
            with mock.patch("urllib.request.urlopen", side_effect=fn_critic):
                res_critic = call_free_gemini_json(
                    [{"text": "inspect"}, {"inline_data": {"mime_type": "image/png", "data": "AAAA"}}],
                    system_prompt="vision",
                )
        self.assertEqual(res_critic["overall_visual_score"], 94)
        self.assertEqual(len(calls_critic), 1)

        # 4d. Cloud Director integration: succeeds on 1st call via sticky cache
        fn_dir, calls_dir = make_waterfall_urlopen({"scenes": [{"id": "Scene01", "narration": "نص"}]})
        with mock.patch("urllib.request.urlopen", side_effect=fn_dir):
            res_dir = cloud_director.call_gemini_json("generate", secret_key, require_script_keys=True)
        self.assertEqual(res_dir["scenes"][0]["id"], "Scene01")
        self.assertEqual(len(calls_dir), 1)

    def test_5_redacted_http_error_diagnostics_never_leak_api_key(self) -> None:
        raw_secret = "AIzaSyDO_NOT_LEAK_THIS_RAW_SECRET_987654"
        list_payload = {
            "models": [
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        def all_404_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "/v1beta/models?" in url:
                return _FakeHTTPResponse(list_payload)
            raise _make_http_error(
                url,
                404,
                "Not Found",
                f"Model not found for request {url} with key {raw_secret}",
            )

        with self.assertLogs("engine.core.gemini_models", level=logging.WARNING) as captured_logs:
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": raw_secret}, clear=False):
                with mock.patch("urllib.request.urlopen", side_effect=all_404_urlopen):
                    with self.assertRaises(RuntimeError) as ctx:
                        _default_gemini_json_caller("sys", "user")

        err_msg = str(ctx.exception)
        joined_logs = "\n".join(captured_logs.output)

        # Raw key MUST NEVER appear in exceptions or logs
        self.assertNotIn(raw_secret, err_msg)
        self.assertNotIn(raw_secret, joined_logs)

        # Redacted URL, model ID, status code, and body snippet MUST appear
        for text_blob in (err_msg, joined_logs):
            self.assertIn("key=***REDACTED***", text_blob)
            self.assertIn("model=gemini-2.0-flash", text_blob)
            self.assertIn("status=404", text_blob)
            self.assertIn("Model not found for request", text_blob)

    def test_6_404_called_only_once_and_blacklisted_across_subsequent_calls(self) -> None:
        api_key = "AIzaDeadModelBlacklistKey404"
        list_payload = {
            "models": [
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
            ]
        }
        attempt_counts: dict[str, int] = {}

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "/v1beta/models?" in url:
                return _FakeHTTPResponse(list_payload)
            if "gemini-3.5-flash:generateContent" in url:
                attempt_counts["gemini-3.5-flash"] = attempt_counts.get("gemini-3.5-flash", 0) + 1
                raise _make_http_error(url, 404, "Not Found", {"error": {"message": "404 dead"}})
            if "gemini-3.5-flash-lite:generateContent" in url:
                attempt_counts["gemini-3.5-flash-lite"] = attempt_counts.get("gemini-3.5-flash-lite", 0) + 1
                if attempt_counts["gemini-3.5-flash-lite"] == 1:
                    return _gemini_text_response({"step": 1})
                # Second call still fails with 503 later? No, return 200 to prove 404 model is skipped
                return _gemini_text_response({"step": 2})
            if "gemini-2.5-flash:generateContent" in url:
                attempt_counts["gemini-2.5-flash"] = attempt_counts.get("gemini-2.5-flash", 0) + 1
                raise _make_http_error(url, 404, "Not Found", {"error": {"message": "deprecated"}})
            raise AssertionError(f"Unexpected URL: {url}")

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            r1 = call_gemini_generate_content(api_key=api_key, parts=[{"text": "call 1"}])
            # Even if explicit models list includes the dead 404 model, it MUST be skipped!
            r2 = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "call 2"}],
                models=["gemini-3.5-flash", "gemini-3.5-flash-lite"],
            )

        self.assertEqual(r1, {"step": 1})
        self.assertEqual(r2, {"step": 2})
        self.assertEqual(attempt_counts.get("gemini-3.5-flash"), 1)
        self.assertIn("gemini-3.5-flash", get_dead_models())

    def test_7_four_consecutive_503_fail_fast_under_1s_to_35_flash_lite_and_sticky_first(self) -> None:
        api_key = "AIzaFailFast503StickyKey"
        list_payload = {
            "models": [
                {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.7-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.6-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
            ]
        }

        call_log: list[tuple[str, float]] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "/v1beta/models?" in url:
                return _FakeHTTPResponse(list_payload)
            model_part = url.split("/models/", 1)[1].split(":", 1)[0]
            call_log.append((model_part, float(timeout)))
            if model_part in {"gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"}:
                raise _make_http_error(
                    url,
                    503,
                    "Service Unavailable",
                    {"error": {"code": 503, "message": "high demand"}},
                )
            if model_part == "gemini-3.5-flash-lite":
                return _gemini_text_response({"ok": True, "model": "gemini-3.5-flash-lite"})
            raise AssertionError(f"Should not reach {model_part} when gemini-3.5-flash-lite succeeds")

        t0 = time.monotonic()
        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res1 = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "generate script"}],
                timeout_sec=150.0,
            )
            elapsed = time.monotonic() - t0
            first_pass_models = [m for m, _ in call_log]

            call_log.clear()
            res2 = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "critic audit"}],
                timeout_sec=90.0,
            )
            second_call_models = [m for m, _ in call_log]

        self.assertEqual(res1["model"], "gemini-3.5-flash-lite")
        self.assertEqual(res2["model"], "gemini-3.5-flash-lite")
        self.assertLess(elapsed, 1.0)
        # Strict per-request timeout on first sweep (<= 30s even when caller requests 150s)
        self.assertTrue(all(25.0 <= t <= 30.0 for _, t in call_log))
        # Exactly ONE attempt per 503 model on first sweep -> directly to gemini-3.5-flash-lite
        self.assertEqual(
            first_pass_models,
            [
                "gemini-3.8-flash",
                "gemini-3.7-flash",
                "gemini-3.6-flash",
                "gemini-3.5-flash",
                "gemini-3.5-flash-lite",
            ],
        )
        # Sticky working model cache promotes gemini-3.5-flash-lite to #1 on the next call
        self.assertEqual(second_call_models, ["gemini-3.5-flash-lite"])

    def test_8_403_and_non_compat_400_zero_retry_and_second_sweep_after_all_503(self) -> None:
        api_key = "AIzaSweep2And403Key"
        seen: list[str] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model_part = url.split("/models/", 1)[1].split(":", 1)[0]
            seen.append(model_part)
            if model_part == "gemini-404":
                raise _make_http_error(url, 404, "Not Found", {"error": {"message": "not found"}})
            if model_part == "gemini-403":
                raise _make_http_error(url, 403, "Forbidden", {"error": {"message": "forbidden"}})
            if model_part == "gemini-400":
                raise _make_http_error(url, 400, "Bad Request", {"error": {"message": "invalid payload"}})
            if model_part == "gemini-503-a":
                raise _make_http_error(url, 503, "Unavailable", {"error": {"message": "busy"}})
            if model_part == "gemini-503-b":
                if seen.count("gemini-503-b") == 1:
                    raise _make_http_error(url, 503, "Unavailable", {"error": {"message": "busy once"}})
                return _gemini_text_response({"ok": True, "sweep": 2})
            raise AssertionError(f"Unexpected model {model_part}")

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("engine.core.gemini_models.time.sleep") as mock_sleep,
        ):
            res = call_gemini_generate_content(
                api_key=api_key,
                parts=[{"text": "hi"}],
                system_prompt="sys",
                models=["gemini-404", "gemini-403", "gemini-400", "gemini-503-a", "gemini-503-b"],
            )

        self.assertEqual(res, {"ok": True, "sweep": 2})
        # Sweep 1 tried each once; Sweep 2 only retried transient 503 candidates after 2s backoff
        self.assertEqual(
            seen,
            ["gemini-404", "gemini-403", "gemini-400", "gemini-503-a", "gemini-503-b", "gemini-503-a", "gemini-503-b"],
        )
        mock_sleep.assert_called_once_with(2.0)
        self.assertIn("gemini-404", get_dead_models())
        self.assertIn("gemini-403", get_dead_models())

    def test_9_render_video_workflow_yaml_and_script_timeout_at_least_12_min(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        data = yaml.safe_load(wf_path.read_text(encoding="utf-8"))
        self.assertIsInstance(data, dict)
        gen_job = data["jobs"]["generate-script"]
        self.assertEqual(gen_job["name"], "Generate Episode Script (Fast)")
        self.assertGreaterEqual(int(gen_job["timeout-minutes"]), 12)


if __name__ == "__main__":
    unittest.main()
