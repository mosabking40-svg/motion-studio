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
    DEFAULT_FALLBACK_GEMINI_MODELS,
    build_generate_content_url,
    call_gemini_generate_content,
    clear_model_cache,
    discover_gemini_models,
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
                {"name": "models/gemini-1.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-embed-only", "supportedGenerationMethods": ["embedContent"]},
            ],
            "nextPageToken": "page-2-token",
        }
        page_2 = {
            "models": [
                {"name": "models/models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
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

        # Strictly filtered and deterministically ranked:
        # 1) flash -> flash-lite -> 2) pro -> 3) other valid generateContent models
        self.assertEqual(
            first,
            [
                "gemini-2.5-flash",
                "gemini-2.0-flash",
                "gemini-2.5-flash-lite",
                "gemini-2.5-pro",
                "gemini-1.5-pro",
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
                {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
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
                if "gemini-2.5-flash:generateContent" in url:
                    raise _make_http_error(
                        url,
                        404,
                        "Not Found",
                        {"error": {"code": 404, "message": "models/gemini-2.5-flash is not found"}},
                    )
                if "gemini-2.0-flash:generateContent" in url:
                    return _gemini_text_response(expected_payload)
                raise AssertionError(f"Unexpected URL called: {redact_api_key(url, secret_key)}")

            return fake_urlopen, calls

        # 4a. Shared client
        fn_shared, calls_shared = make_waterfall_urlopen({"ok": True, "source": "shared"})
        with mock.patch("urllib.request.urlopen", side_effect=fn_shared):
            res_shared = call_gemini_generate_content(
                api_key=secret_key,
                parts=[{"text": "ping"}],
                system_prompt="sys",
            )
        self.assertEqual(res_shared, {"ok": True, "source": "shared"})
        self.assertEqual(len(calls_shared), 3)  # ListModels + 404 model + 200 model

        # 4b. Pitch Court integration (ListModels cached from 4a!)
        fn_pitch, calls_pitch = make_waterfall_urlopen({"candidates": [], "winner_angle_id": "A1"})
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": secret_key}, clear=False):
            with mock.patch("urllib.request.urlopen", side_effect=fn_pitch):
                res_pitch = _default_gemini_json_caller("sys", "user")
        self.assertEqual(res_pitch["winner_angle_id"], "A1")
        self.assertEqual(len(calls_pitch), 2)  # Cached ListModels -> direct 404 model -> 200 model

        # 4c. Critics integration (multimodal vision parts)
        fn_critic, calls_critic = make_waterfall_urlopen({"overall_visual_score": 94, "defects": []})
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": secret_key}, clear=False):
            with mock.patch("urllib.request.urlopen", side_effect=fn_critic):
                res_critic = call_free_gemini_json(
                    [{"text": "inspect"}, {"inline_data": {"mime_type": "image/png", "data": "AAAA"}}],
                    system_prompt="vision",
                )
        self.assertEqual(res_critic["overall_visual_score"], 94)
        self.assertEqual(len(calls_critic), 2)

        # 4d. Cloud Director integration
        fn_dir, calls_dir = make_waterfall_urlopen({"scenes": [{"id": "Scene01", "narration": "نص"}]})
        with mock.patch("urllib.request.urlopen", side_effect=fn_dir):
            res_dir = cloud_director.call_gemini_json("generate", secret_key, require_script_keys=True)
        self.assertEqual(res_dir["scenes"][0]["id"], "Scene01")
        self.assertEqual(len(calls_dir), 2)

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
            self.assertIn("model=gemini-2.5-flash", text_blob)
            self.assertIn("status=404", text_blob)
            self.assertIn("Model not found for request", text_blob)


if __name__ == "__main__":
    unittest.main()
