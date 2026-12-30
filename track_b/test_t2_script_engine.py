"""Offline stdlib unittest suite for Track-B T2 (vault reader, LLM client, 4-pass engine)."""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any, Literal
import unittest
from unittest.mock import patch
import urllib.error
import urllib.parse

from pydantic import ValidationError

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import ContentAddressedCache
from track_b.llm_client import (
    CircuitBreakerTrippedError,
    DEFAULT_BACKOFF_SCHEDULE,
    DEFAULT_LLM_TIMEOUT_SEC,
    GEMINI_MODELS,
    GROQ_MODELS,
    RateLimitExhaustedError,
    SchemaRepairExhaustedError,
    TrackBLLMClient,
    _prune_unknown_llm_keys,
)
from track_b.schemas import (
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    PackagingKit,
    SceneBeat,
    TrackBBaseModel,
    TrackBJobConfig,
)
from track_b.script_engine import (
    ROLLING_STATE_MAX_WORDS,
    _build_critic_prompt,
    _build_draft_prompt,
    generate_grounded_chapters,
    run_script_pipeline,
    update_rolling_narrative_state,
    validate_anti_metronomic_pauses,
)
from track_b.visual_director import ChapterVisualPlanDraft
from track_b.vault_reader import (
    ProviderCredential,
    emit_ci_mask,
    load_failover_credentials,
    scrub_text,
)


class _TrackingBuffer(io.StringIO):
    """In-memory text stream tracking flush() calls for CI mask assertions."""

    def __init__(self) -> None:
        super().__init__()
        self.flush_count: int = 0

    def flush(self) -> None:
        super().flush()
        self.flush_count += 1


class _FakeHTTPResponse:
    def __init__(self, body: str, status: int = 200) -> None:
        self._body = body.encode("utf-8")
        self.status = status

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> _FakeHTTPResponse:
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


def _gemini_envelope(payload: dict[str, object]) -> str:
    return json.dumps(
        {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"text": json.dumps(payload, ensure_ascii=False)}
                        ]
                    }
                }
            ],
            "usageMetadata": {"totalTokenCount": 320},
        }
    )


def _groq_envelope(text_content: str, tokens: int = 280) -> str:
    return json.dumps(
        {
            "choices": [{"message": {"content": text_content}}],
            "usage": {"total_tokens": tokens},
        }
    )


def _sample_ast_dict(num_chapters: int = 2) -> dict[str, object]:
    chapters = []
    for idx in range(1, num_chapters + 1):
        chapters.append(
            {
                "chapter_index": idx,
                "title": f"Chapter {idx}: The Authority Switch",
                "re_hook_open_loop": f"What failed after phase {idx} escalated?",
                "estimated_words": 140,
                "key_claims": [
                    f"Documented finding {idx} from archival compliance records."
                ],
            }
        )
    return {
        "first_5s_promise_hook": "Sixty-five percent pressed the final switch because an authority stood nearby.",
        "hook_0_to_30s": "In 1961, ordinary volunteers walked into a basement expecting a simple memory test.",
        "target_wpm": 155,
        "chapters": chapters,
    }


def _sample_chapter_dict(
    chapter_index: int,
    *,
    pauses: tuple[int, int, int] = (250, 450, 650),
    narration_override: str | None = None,
) -> dict[str, object]:
    lead_narration = (
        narration_override
        or f"Archival tapes from session {chapter_index} reveal calm instruction outlasted moral doubt."
    )
    return {
        "chapter_index": chapter_index,
        "title": f"Chapter {chapter_index}: The Authority Switch",
        "beats": [
            {
                "scene_id": f"ch{chapter_index:02d}_sc01",
                "chapter_index": chapter_index,
                "narration_text": lead_narration,
                "pause_after_ms": pauses[0],
                "sfx_cue": "subtle_riser",
                "claims_grounded": [f"Session {chapter_index} archival transcript"],
                "unverified_claims": [],
            },
            {
                "scene_id": f"ch{chapter_index:02d}_sc02",
                "chapter_index": chapter_index,
                "narration_text": f"A clerk in a gray coat gave four measured prompts during trial {chapter_index}.",
                "pause_after_ms": pauses[1],
                "sfx_cue": "click",
                "claims_grounded": [f"Four standardized verbal prods in trial {chapter_index}"],
                "unverified_claims": [],
            },
            {
                "scene_id": f"ch{chapter_index:02d}_sc03",
                "chapter_index": chapter_index,
                "narration_text": f"Once distance increased in test {chapter_index}, compliance dropped sharply.",
                "pause_after_ms": pauses[2],
                "sfx_cue": "low_boom",
                "claims_grounded": [f"Proximity variance effect in test {chapter_index}"],
                "unverified_claims": [],
            },
        ],
    }


def _sample_packaging_dict() -> dict[str, object]:
    return {
        "titles": [
            "Why 65% Obeyed a Deadly Basement Order",
            "The Clipboard Effect That Breaks Moral Judgment",
            "What Yale's 1961 Archive Exposed About Authority",
            "How Calm Instructions Override Human Conscience",
            "The Silent Room Experiment Nobody Expected",
        ],
        "thumbnail_blueprints": [
            {
                "concept_name": "450V Switch Contrast",
                "focal_subject": "Close-up of metallic 450-volt dial switch",
                "contrast_scheme": "Amber warning glow against obsidian black",
                "overlay_text": "65% OBEYED",
            },
            {
                "concept_name": "Clipboard Silhouette",
                "focal_subject": "Lab-coat observer silhouette behind frosted glass",
                "contrast_scheme": "Tungsten white against deep crimson",
                "overlay_text": "WOULD YOU STOP?",
            },
            {
                "concept_name": "Split Dial Paradox",
                "focal_subject": "Split frame of calm clerk and warning lamp",
                "contrast_scheme": "Ivory paper against charcoal slate",
                "overlay_text": "THE 450V LIE",
            },
        ],
        "first_5s_alignment_verdict": True,
        "youtube_description": "An archival examination of Stanley Milgram's 1961 Yale obedience trials.",
        "youtube_chapters": [
            {"timestamp_mmss": "00:00", "start_sec": 0, "title": "The Authority Switch"},
            {"timestamp_mmss": "00:52", "start_sec": 52, "title": "Proximity and Refusal"},
        ],
    }


def _extract_prompt_text(req: object) -> str:
    body_bytes = getattr(req, "data", b"") or b""
    parsed = json.loads(body_bytes.decode("utf-8"))
    if "contents" in parsed:
        return str(parsed["contents"][0]["parts"][0]["text"])
    if "messages" in parsed:
        return str(parsed["messages"][1]["content"])
    return ""


class TestTrackBT2ScriptEngine(unittest.TestCase):
    """Comprehensive offline verification for vault_reader, llm_client, and script_engine."""

    def test_vault_reader_masks_before_return_and_scrubs_headers(self) -> None:
        env_gemini_1 = "gem-primary+slash/eq=="
        supa_service_key = "supa-service-role+key=="
        vault_gemini_2 = "gem-vault-secondary+key/2=="
        vault_groq_backup = "gsk-vault-groq+backup=="

        mask_stream = _TrackingBuffer()
        vault_request_saw_prior_masks = False

        def fake_vault_opener(req: object, timeout: float = 15.0) -> _FakeHTTPResponse:
            nonlocal vault_request_saw_prior_masks
            self.assertEqual(timeout, 15.0)
            # Confirm primary key & Supabase service key were already masked before HTTP call.
            pre_output = mask_stream.getvalue()
            vault_request_saw_prior_masks = (
                f"::add-mask::{env_gemini_1}\n" in pre_output
                and f"::add-mask::{supa_service_key}\n" in pre_output
            )
            headers = {k.lower(): v for k, v in req.header_items()}  # type: ignore[attr-defined]
            self.assertEqual(headers.get("apikey"), supa_service_key)
            self.assertEqual(headers.get("authorization"), f"Bearer {supa_service_key}")
            rows = [
                {
                    "provider": "gemini",
                    "key_name": "vault_gemini_duplicate",
                    "secret_value": env_gemini_1,
                    "priority": 15,
                    "is_active": True,
                },
                {
                    "provider": "gemini",
                    "key_name": "vault_gemini_secondary",
                    "secret_value": vault_gemini_2,
                    "priority": 20,
                    "is_active": True,
                },
                {
                    "provider": "groq",
                    "key_name": "vault_groq_backup",
                    "secret_value": vault_groq_backup,
                    "priority": 30,
                    "is_active": True,
                },
                {
                    "provider": "groq",
                    "key_name": "inactive_groq",
                    "secret_value": "gsk-should-be-ignored",
                    "priority": 5,
                    "is_active": False,
                },
            ]
            return _FakeHTTPResponse(json.dumps(rows))

        fake_env = {
            "GEMINI_API_KEY": env_gemini_1,
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": supa_service_key,
        }
        with patch.dict(os.environ, fake_env, clear=True):
            creds = load_failover_credentials(
                allow_vault=True,
                http_opener=fake_vault_opener,
                mask_stream=mask_stream,
            )

        self.assertTrue(vault_request_saw_prior_masks)
        self.assertEqual(
            [c.label for c in creds],
            ["env_gemini_primary", "vault_gemini_secondary", "vault_groq_backup"],
        )
        self.assertEqual(
            [c.api_key for c in creds],
            [env_gemini_1, vault_gemini_2, vault_groq_backup],
        )

        # Every loaded secret (raw AND URL-encoded) must be masked & flushed.
        masked_text = mask_stream.getvalue()
        self.assertGreaterEqual(mask_stream.flush_count, 4)
        for secret in (env_gemini_1, supa_service_key, vault_gemini_2, vault_groq_backup):
            self.assertIn(f"::add-mask::{secret}\n", masked_text)
            encoded = urllib.parse.quote(secret, safe="")
            self.assertIn(f"::add-mask::{encoded}\n", masked_text)
        self.assertNotIn("gsk-should-be-ignored", masked_text)

        # repr() and str() must never leak raw secrets.
        for cred in creds:
            self.assertNotIn(cred.api_key, repr(cred))
            self.assertNotIn(cred.api_key, str(cred))
            self.assertIn("<REDACTED>", repr(cred))

        # Verify empty emit_ci_mask is a safe no-op.
        noop_stream = _TrackingBuffer()
        emit_ci_mask("", stream=noop_stream)
        self.assertEqual(noop_stream.getvalue(), "")
        self.assertEqual(noop_stream.flush_count, 0)

        # Verify scrub_text strips raw, URL-encoded, ?key=, Bearer, and x-goog-api-key.
        raw_log = (
            f"POST https://generativelanguage.googleapis.com/v1beta/models?key={env_gemini_1}&alt=json "
            f"encoded={urllib.parse.quote(vault_gemini_2, safe='')} "
            f"raw={vault_groq_backup} "
            f"Authorization: Bearer unknown-bearer-xyz "
            f"x-goog-api-key: unknown-goog-key-999"
        )
        scrubbed = scrub_text(raw_log, [env_gemini_1, vault_gemini_2, vault_groq_backup])
        for secret in (
            env_gemini_1,
            vault_gemini_2,
            vault_groq_backup,
            urllib.parse.quote(vault_gemini_2, safe=""),
            "unknown-bearer-xyz",
            "unknown-goog-key-999",
        ):
            self.assertNotIn(secret, scrubbed)
        self.assertIn("?key=[REDACTED]", scrubbed)
        self.assertIn("Authorization: Bearer [REDACTED]", scrubbed)
        self.assertIn("x-goog-api-key: [REDACTED]", scrubbed)

        # Verify graceful degradation if track_b_vault table returns HTTP 404 (pre-migration 006).
        def missing_table_opener(req: object, timeout: float = 15.0) -> None:
            raise urllib.error.HTTPError(
                "https://example.supabase.co/rest/v1/track_b_vault",
                404,
                "Not Found",
                {},  # type: ignore[arg-type]
                io.BytesIO(f"missing table with {supa_service_key}".encode("utf-8")),
            )

        err_capture = io.StringIO()
        with patch.dict(os.environ, fake_env, clear=True), patch.object(
            sys, "stderr", err_capture
        ):
            fallback_creds = load_failover_credentials(
                allow_vault=True,
                http_opener=missing_table_opener,
                mask_stream=_TrackingBuffer(),
            )
        self.assertEqual(len(fallback_creds), 1)
        self.assertEqual(fallback_creds[0].label, "env_gemini_primary")
        self.assertNotIn(supa_service_key, err_capture.getvalue())

    def test_llm_failover_gemini1_to_gemini2_to_groq(self) -> None:
        creds = [
            ProviderCredential("gemini", "env_gemini_primary", "AIza-primary-secret-111", 10),
            ProviderCredential("gemini", "vault_gemini_secondary", "AIza-secondary-secret-222", 20),
            ProviderCredential("groq", "vault_groq_backup", "gsk-groq-secret-333", 30),
        ]
        sleeps: list[float] = []
        virtual_clock = [1000.0]

        def fake_sleep(sec: float) -> None:
            sleeps.append(sec)
            virtual_clock[0] += sec

        observed_calls: list[tuple[str, str, str]] = []

        def fake_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            url = str(req.full_url)  # type: ignore[attr-defined]
            headers = {k.lower(): v for k, v in req.header_items()}  # type: ignore[attr-defined]
            if "generativelanguage.googleapis.com" in url:
                self.assertNotIn("?key=", url)
                api_key = headers.get("x-goog-api-key", "")
                self.assertIn(api_key, {"AIza-primary-secret-111", "AIza-secondary-secret-222"})
                model_match = re.search(r"/models/([^:]+):generateContent", url)
                model_name = model_match.group(1) if model_match else "unknown"
                observed_calls.append(("gemini", api_key, model_name))
                return (
                    429,
                    {"Retry-After": "15"},
                    json.dumps({"error": {"code": 429, "message": f"Quota hit for {api_key}"}}),
                )

            # Groq endpoint succeeds with markdown-fenced single-key wrapper dict.
            self.assertIn("api.groq.com", url)
            self.assertEqual(headers.get("authorization"), "Bearer gsk-groq-secret-333")
            body = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            self.assertEqual(body["response_format"], {"type": "json_object"})
            observed_calls.append(("groq", "gsk-groq-secret-333", body["model"]))
            wrapped = json.dumps({"narrative_ast": _sample_ast_dict(2)})
            return (200, {}, _groq_envelope(f"```json\n{wrapped}\n```"))

        client = TrackBLLMClient(
            creds,
            min_interval_sec=6.0,
            backoff_schedule=(15.0, 30.0, 60.0),
            max_total_calls=40,
            sleep_fn=fake_sleep,
            clock_fn=lambda: virtual_clock[0],
            jitter_fn=lambda _: 0.0,
            transport_fn=fake_transport,
        )
        ast = client.generate_structured("sys", "usr", NarrativeAST, max_schema_repairs=2)

        self.assertEqual(len(ast.chapters), 2)
        self.assertEqual(client.repairs_used, 0)  # Single-key unwrap happens before repair count.
        self.assertEqual(client.last_provider, "groq")
        self.assertEqual(client.last_model, GROQ_MODELS[0])

        # Verify Gemini #1 waterfall (no deprecated 2.5-flash) -> Gemini #2 waterfall -> Groq order.
        self.assertEqual(
            GEMINI_MODELS,
            (
                "gemini-3.5-flash-lite",
                "gemini-3.6-flash",
                "gemini-3.5-flash",
                "gemini-3.1-flash-lite",
                "gemini-flash-lite-latest",
                "gemini-2.5-flash-lite",
            ),
        )
        gemini1_models = [m for p, k, m in observed_calls if p == "gemini" and k == "AIza-primary-secret-111"]
        gemini2_models = [m for p, k, m in observed_calls if p == "gemini" and k == "AIza-secondary-secret-222"]
        groq_models = [m for p, _, m in observed_calls if p == "groq"]
        expected_gemini_seq = [m for m in GEMINI_MODELS for _ in range(3)]
        self.assertEqual(gemini1_models, expected_gemini_seq)
        self.assertEqual(gemini2_models, expected_gemini_seq)
        self.assertEqual(groq_models, [GROQ_MODELS[0]])

        # Verify per-model backoff (15 -> 30 across 3 attempts) and 6s per-credential pacing.
        expected_cred_sleeps = [15.0, 30.0, 6.0, 15.0, 30.0, 6.0, 15.0, 30.0, 6.0, 15.0, 30.0, 6.0, 15.0, 30.0]
        self.assertEqual(sleeps, expected_cred_sleeps * 2)

        telemetry = client.get_telemetry()
        self.assertEqual(telemetry["calls_made"], 31)
        self.assertGreaterEqual(telemetry["failovers_triggered"], 10)
        telemetry_json = json.dumps(telemetry)
        for cred in creds:
            self.assertNotIn(cred.api_key, telemetry_json)
            self.assertNotIn(cred.api_key, repr(client))

        # Verify RateLimitExhaustedError scrubs secrets and ?key= / headers if all fail.
        def all_fail_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            return (
                429,
                {},
                "Failed at https://generativelanguage.googleapis.com/v1beta/models?key=AIza-primary-secret-111 "
                "Authorization: Bearer gsk-groq-secret-333",
            )

        exhaust_client = TrackBLLMClient(
            creds,
            backoff_schedule=(),
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=all_fail_transport,
        )
        with self.assertRaises(RateLimitExhaustedError) as ctx:
            exhaust_client.generate_structured("sys", "usr", NarrativeAST)
        err_text = str(ctx.exception)
        for cred in creds:
            self.assertNotIn(cred.api_key, err_text)
        self.assertNotIn("?key=AIza", err_text)

    def test_gemini_404_waterfall_fallback(self) -> None:
        creds = [
            ProviderCredential("gemini", "env_gemini_primary", "AIza-primary-404-111", 10),
        ]
        observed_models: list[str] = []
        sleeps: list[float] = []
        virtual_clock = [1000.0]

        def fake_sleep(sec: float) -> None:
            sleeps.append(sec)
            virtual_clock[0] += sec

        def fake_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            url = str(req.full_url)  # type: ignore[attr-defined]
            model_match = re.search(r"/models/([^:]+):generateContent", url)
            model_name = model_match.group(1) if model_match else "unknown"
            observed_models.append(model_name)
            if model_name in ("gemini-3.5-flash-lite", "gemini-3.5-flash"):
                return (
                    404,
                    {},
                    json.dumps(
                        {
                            "error": {
                                "code": 404,
                                "status": "NOT_FOUND",
                                "message": f"{model_name} not found",
                            }
                        }
                    ),
                )
            return (200, {}, _gemini_envelope(_sample_ast_dict(2)))

        client = TrackBLLMClient(
            creds,
            min_interval_sec=6.0,
            backoff_schedule=(15.0, 30.0, 60.0),
            sleep_fn=fake_sleep,
            clock_fn=lambda: virtual_clock[0],
            transport_fn=fake_transport,
        )
        ast = client.generate_structured("sys", "usr", NarrativeAST)
        self.assertEqual(len(ast.chapters), 2)
        self.assertEqual(
            observed_models,
            [
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash",
                "gemini-3-flash-preview",
            ],
        )
        self.assertEqual(client.last_model, "gemini-3-flash-preview")
        self.assertEqual(client.failovers_triggered, 2)
        self.assertEqual(sleeps, [6.0, 6.0])

    def test_transient_503_timeout_and_reset_backoff_recovery(self) -> None:
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-transient-key-111", 10)]

        # 1. Default timeout >= 120s and TRACK_B_LLM_TIMEOUT_SEC env override works.
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TRACK_B_LLM_TIMEOUT_SEC", None)
            default_client = TrackBLLMClient(creds)
            self.assertGreaterEqual(default_client.request_timeout_sec, 120.0)
            self.assertEqual(default_client.request_timeout_sec, DEFAULT_LLM_TIMEOUT_SEC)
            self.assertEqual(default_client.backoff_schedule, DEFAULT_BACKOFF_SCHEDULE)

        observed_timeouts: list[float] = []
        attempts = {"count": 0}

        def recovering_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            observed_timeouts.append(timeout)
            attempts["count"] += 1
            if attempts["count"] == 1:
                return (
                    503,
                    {},
                    json.dumps({"error": {"code": 503, "status": "UNAVAILABLE", "message": "high demand"}}),
                )
            if attempts["count"] == 2:
                raise TimeoutError("The read operation timed out")
            return (200, {}, _gemini_envelope(_sample_ast_dict(2)))

        # Use patched time.sleep (no explicit sleep_fn) to verify instantaneous patchability & jitter.
        with patch.dict(os.environ, {"TRACK_B_LLM_TIMEOUT_SEC": "240"}, clear=False), patch(
            "track_b.llm_client.time.sleep"
        ) as mock_sleep:
            client = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                transport_fn=recovering_transport,
            )
            ast = client.generate_structured("sys", "usr", NarrativeAST)

        self.assertEqual(len(ast.chapters), 2)
        self.assertEqual(observed_timeouts, [240.0, 240.0, 240.0])
        self.assertEqual(client.calls_made, 3)
        self.assertEqual(client.failovers_triggered, 0)
        self.assertEqual(client.last_model, "gemini-3.5-flash-lite")

        sleep_durations = [float(call.args[0]) for call in mock_sleep.call_args_list]
        self.assertEqual(len(sleep_durations), 2)
        self.assertGreaterEqual(sleep_durations[0], 2.0)
        self.assertLessEqual(sleep_durations[0], 2.5)
        self.assertGreaterEqual(sleep_durations[1], 5.0)
        self.assertLessEqual(sleep_durations[1], 5.5)

        # 2. ConnectionResetError also retries cleanly with backoff and succeeds.
        reset_attempts = {"count": 0}

        def reset_then_ok_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            reset_attempts["count"] += 1
            if reset_attempts["count"] == 1:
                raise ConnectionResetError("Connection reset by peer")
            return (200, {}, _gemini_envelope(_sample_ast_dict(2)))

        reset_sleeps: list[float] = []
        reset_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=reset_sleeps.append,
            jitter_fn=lambda _: 0.1,
            transport_fn=reset_then_ok_transport,
        )
        reset_ast = reset_client.generate_structured("sys", "usr", NarrativeAST)
        self.assertEqual(len(reset_ast.chapters), 2)
        self.assertEqual(reset_client.calls_made, 2)
        self.assertEqual(reset_sleeps, [2.1])

    def test_all_3x_503_falls_back_to_gemini_25_flash(self) -> None:
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-fallback-25-key", 10)]
        observed_models: list[str] = []
        sleeps: list[float] = []
        virtual_clock = [1000.0]

        def fake_sleep(sec: float) -> None:
            sleeps.append(sec)
            virtual_clock[0] += sec

        def waterfall_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            self.assertGreaterEqual(timeout, 120.0)
            url = str(req.full_url)  # type: ignore[attr-defined]
            model_match = re.search(r"/models/([^:]+):generateContent", url)
            model_name = model_match.group(1) if model_match else "unknown"
            observed_models.append(model_name)
            if model_name in (
                "gemini-3.5-flash-lite",
                "gemini-3.6-flash",
                "gemini-3.5-flash",
            ):
                return (
                    503,
                    {},
                    json.dumps(
                        {
                            "error": {
                                "code": 503,
                                "status": "UNAVAILABLE",
                                "message": f"{model_name} experiencing high demand",
                            }
                        }
                    ),
                )
            if model_name == "gemini-3.1-flash-lite":
                return (200, {}, _gemini_envelope(_sample_ast_dict(2)))
            raise AssertionError(f"Unexpected fallback model after 3.1-flash-lite: {model_name}")

        client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=fake_sleep,
            clock_fn=lambda: virtual_clock[0],
            jitter_fn=lambda _: 0.0,
            transport_fn=waterfall_transport,
        )
        ast = client.generate_structured("sys", "usr", NarrativeAST)

        self.assertEqual(len(ast.chapters), 2)
        self.assertEqual(
            observed_models,
            [
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash-lite",
                "gemini-3.5-flash-lite",
                "gemini-3.6-flash",
                "gemini-3.6-flash",
                "gemini-3.6-flash",
                "gemini-3.5-flash",
                "gemini-3.5-flash",
                "gemini-3.5-flash",
                "gemini-3.1-flash-lite",
            ],
        )
        self.assertEqual(client.last_model, "gemini-3.1-flash-lite")
        self.assertEqual(client.calls_made, 10)
        self.assertEqual(client.failovers_triggered, 3)
        self.assertEqual(sleeps, [2.0, 5.0, 2.0, 5.0, 2.0, 5.0])

    def test_circuit_breaker_and_schema_repair_cliche_recovery(self) -> None:
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-repair-key-777", 10)]

        # 1. Banned AI cliché triggers surgical repair and succeeds on attempt 2.
        cliche_attempts = {"count": 0}

        def cliche_then_clean_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            cliche_attempts["count"] += 1
            prompt_text = _extract_prompt_text(req)
            if cliche_attempts["count"] == 1:
                bad_ch = _sample_chapter_dict(
                    1,
                    narration_override="Let us delve into a true game-changer for obedience research.",
                )
                return (200, {}, _gemini_envelope(bad_ch))
            self.assertIn("SCHEMA REPAIR PASS (1/2)", prompt_text)
            self.assertIn("delve", prompt_text.lower())
            return (200, {}, _gemini_envelope(_sample_chapter_dict(1)))

        repair_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=cliche_then_clean_transport,
        )
        chapter = repair_client.generate_structured(
            "sys", "Write chapter 1", ChapterScript, max_schema_repairs=2
        )
        self.assertEqual(chapter.chapter_index, 1)
        self.assertEqual(repair_client.calls_made, 2)
        self.assertEqual(repair_client.repairs_used, 1)

        # 2. Persistent invalid JSON trips SchemaRepairExhaustedError after max_schema_repairs=2 (3 attempts).
        def bad_json_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            return (
                200,
                {},
                json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {"text": "{not valid json AIza-repair-key-777"}
                                    ]
                                }
                            }
                        ]
                    }
                ),
            )

        bad_json_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=bad_json_transport,
        )
        with self.assertRaises(SchemaRepairExhaustedError) as repair_ctx:
            bad_json_client.generate_structured(
                "sys", "Write AST", NarrativeAST, max_schema_repairs=2
            )
        self.assertEqual(bad_json_client.calls_made, 3)
        self.assertEqual(bad_json_client.repairs_used, 2)
        self.assertNotIn("AIza-repair-key-777", str(repair_ctx.exception))

        # 3. Call count circuit breaker trips immediately without extra transport call.
        dispatched = {"count": 0}

        def counting_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            dispatched["count"] += 1
            return (200, {}, _gemini_envelope(_sample_ast_dict(2)))

        call_cap_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            max_total_calls=1,
            sleep_fn=lambda _: None,
            transport_fn=counting_transport,
        )
        call_cap_client.generate_structured("sys", "Call 1", NarrativeAST)
        with self.assertRaises(CircuitBreakerTrippedError):
            call_cap_client.generate_structured("sys", "Call 2", NarrativeAST)
        self.assertEqual(dispatched["count"], 1)

        # 4. Token budget circuit breaker trips immediately when budget is exhausted.
        token_cap_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            max_total_calls=10,
            max_token_budget=300,
            sleep_fn=lambda _: None,
            transport_fn=counting_transport,
        )
        token_cap_client.generate_structured("sys", "Call 1", NarrativeAST)
        self.assertGreaterEqual(token_cap_client.estimated_tokens, 300)
        with self.assertRaises(CircuitBreakerTrippedError):
            token_cap_client.generate_structured("sys", "Call 2", NarrativeAST)

    def test_4pass_pipeline_and_midrun_cache_resume(self) -> None:
        config = TrackBJobConfig(
            episode_slug="milgram-mvp-resume",
            topic="Why 65 percent obeyed an unethical instruction in 1961",
            target_duration_sec=105,
        )
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-cache-test-999", 10)]

        with tempfile.TemporaryDirectory() as tmpdir:
            cache = ContentAddressedCache(root=Path(tmpdir) / "cache")
            out_dir = Path(tmpdir) / "workspace"

            # Run 1: AST + Ch1 Draft + Ch1 Grounded succeed; Ch2 intentionally fails with 429s.
            def run1_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
                prompt = _extract_prompt_text(req)
                if "Create a NarrativeAST JSON plan" in prompt:
                    return (200, {}, _gemini_envelope(_sample_ast_dict(2)))
                if "Write Pass 2 ChapterScript draft for chapter_index=1" in prompt:
                    return (200, {}, _gemini_envelope(_sample_chapter_dict(1)))
                if "Run Pass 3 Critic & Grounding Pass on ChapterScript chapter_index=1" in prompt:
                    return (200, {}, _gemini_envelope(_sample_chapter_dict(1)))
                if "chapter_index=2" in prompt:
                    return (429, {}, '{"error": "Simulated mid-run Chapter 2 failure"}')
                raise AssertionError(f"Unexpected Run 1 prompt: {prompt[:200]}")

            llm_run1 = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                backoff_schedule=(),
                sleep_fn=lambda _: None,
                transport_fn=run1_transport,
            )
            with self.assertRaises(RateLimitExhaustedError):
                run_script_pipeline(config, llm_run1, cache, out_dir=out_dir)

            # Run 2: New LLM client against same cache; fail immediately if AST or Ch1 is requested!
            run2_stages: list[str] = []

            def run2_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
                prompt = _extract_prompt_text(req)
                if "Create a NarrativeAST JSON plan" in prompt:
                    raise AssertionError("Pass 1 AST should have hit SHA-256 cache!")
                if "chapter_index=1" in prompt:
                    raise AssertionError("Chapter 1 (Pass 2 & 3) should have hit SHA-256 cache!")
                if "Write Pass 2 ChapterScript draft for chapter_index=2" in prompt:
                    run2_stages.append("ch2_draft")
                    return (200, {}, _gemini_envelope(_sample_chapter_dict(2)))
                if "Run Pass 3 Critic & Grounding Pass on ChapterScript chapter_index=2" in prompt:
                    run2_stages.append("ch2_grounded")
                    return (200, {}, _gemini_envelope(_sample_chapter_dict(2)))
                if "Generate CTR PackagingKit JSON" in prompt:
                    run2_stages.append("packaging")
                    return (200, {}, _gemini_envelope(_sample_packaging_dict()))
                raise AssertionError(f"Unexpected Run 2 prompt: {prompt[:200]}")

            llm_run2 = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                backoff_schedule=(),
                sleep_fn=lambda _: None,
                transport_fn=run2_transport,
            )
            result = run_script_pipeline(config, llm_run2, cache, out_dir=out_dir)

            self.assertEqual(run2_stages, ["ch2_draft", "ch2_grounded", "packaging"])
            self.assertEqual(llm_run2.calls_made, 3)
            self.assertIsInstance(result["ast"], NarrativeAST)
            self.assertEqual(len(result["chapters"]), 2)
            self.assertIsInstance(result["packaging"], PackagingKit)
            self.assertTrue(result["cache_stats"]["ast_hit"])
            self.assertEqual(result["cache_stats"]["chapter_draft_hits"], 1)
            self.assertEqual(result["cache_stats"]["chapter_grounded_hits"], 1)
            self.assertEqual(result["cache_stats"]["hits"], 3)
            self.assertEqual(result["cache_stats"]["misses"], 3)

            # Verify canonical output files written cleanly.
            for fname in (
                "narrative_ast.json",
                "chapters.json",
                "packaging_kit.json",
                "script_pipeline_manifest.json",
            ):
                self.assertTrue((out_dir / fname).is_file(), f"Missing output {fname}")

            # Run 3: Full cache hit -> 0 LLM calls made!
            def run3_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
                raise AssertionError("Run 3 should be 100% cached with 0 LLM calls!")

            llm_run3 = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                sleep_fn=lambda _: None,
                transport_fn=run3_transport,
            )
            result_run3 = run_script_pipeline(config, llm_run3, cache)
            self.assertEqual(llm_run3.calls_made, 0)
            self.assertEqual(result_run3["cache_stats"]["misses"], 0)
            self.assertEqual(result_run3["cache_stats"]["hits"], 6)
            self.assertTrue(result_run3["cache_stats"]["packaging_hit"])

    def test_anti_metronomic_pause_guard_and_rolling_state_cap(self) -> None:
        # 1. Direct anti-metronomic pause guard check.
        uniform_chapter = ChapterScript.model_validate(
            _sample_chapter_dict(1, pauses=(450, 450, 450))
        )
        with self.assertRaises(ValueError):
            validate_anti_metronomic_pauses(uniform_chapter)

        # 2. Pass 3 auto-repairs uniform pauses across >= 3 scenes.
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-pause-key-555", 10)]
        config = TrackBJobConfig(
            episode_slug="pause-variance-check",
            topic="Testing anti-metronomic pause enforcement across scenes",
            target_duration_sec=105,
            max_schema_repairs=2,
        )
        ast = NarrativeAST.model_validate(_sample_ast_dict(1))
        critic_calls = {"ch1": 0}

        def pause_repair_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            prompt = _extract_prompt_text(req)
            if "Write Pass 2 ChapterScript draft" in prompt:
                return (200, {}, _gemini_envelope(_sample_chapter_dict(1, pauses=(450, 450, 450))))
            if "Run Pass 3 Critic & Grounding Pass" in prompt:
                critic_calls["ch1"] += 1
                if critic_calls["ch1"] == 1:
                    # Uniform pauses on Pass 3 attempt 1 must trigger repair!
                    return (200, {}, _gemini_envelope(_sample_chapter_dict(1, pauses=(450, 450, 450))))
                return (200, {}, _gemini_envelope(_sample_chapter_dict(1, pauses=(250, 450, 650))))
            raise AssertionError(f"Unexpected prompt: {prompt[:160]}")

        with tempfile.TemporaryDirectory() as tmpdir:
            cache = ContentAddressedCache(root=Path(tmpdir) / "cache")
            llm = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                sleep_fn=lambda _: None,
                transport_fn=pause_repair_transport,
            )
            chapters = generate_grounded_chapters(config, ast, llm, cache)
            self.assertEqual(len(chapters), 1)
            self.assertEqual(
                [b.pause_after_ms for b in chapters[0].beats],
                [250, 450, 650],
            )
            self.assertEqual(llm.repairs_used, 1)

            # 3. Persistent uniform pauses fail with SchemaRepairExhaustedError.
            def always_uniform_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
                return (200, {}, _gemini_envelope(_sample_chapter_dict(1, pauses=(500, 500, 500))))

            strict_llm = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                sleep_fn=lambda _: None,
                transport_fn=always_uniform_transport,
            )
            with self.assertRaises(SchemaRepairExhaustedError):
                generate_grounded_chapters(
                    config,
                    ast,
                    strict_llm,
                    ContentAddressedCache(root=Path(tmpdir) / "cache_strict"),
                )

        # 4. Rolling Narrative State must stay <= 250 words across 6 verbose chapters.
        multi_config = TrackBJobConfig(
            episode_slug="rolling-state-cap",
            topic="Long-form cognitive biases documentary across six chapters",
            target_duration_sec=540,
        )
        multi_ast = NarrativeAST.model_validate(_sample_ast_dict(6))
        observed_states: list[str] = []

        def verbose_chapters_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            prompt = _extract_prompt_text(req)
            m = re.search(r"chapter_index=(\d+)", prompt)
            idx = int(m.group(1)) if m else 1
            if "Write Pass 2 ChapterScript draft" in prompt:
                state_match = re.search(
                    r"Rolling Narrative State \(<= 250 words;[^\n]*\):\n(.*?)\n\nChapterOutline:",
                    prompt,
                    flags=re.DOTALL,
                )
                if state_match:
                    observed_states.append(state_match.group(1).strip())

            verbose_words = " ".join(f"evidence{idx}_{n}" for n in range(1, 90))
            ch_dict = _sample_chapter_dict(
                idx,
                pauses=(250, 450, 650),
                narration_override=f"Chapter {idx} concrete archival record: {verbose_words}.",
            )
            ch_dict["beats"][0]["claims_grounded"] = [  # type: ignore[index]
                f"Detailed primary source claim {idx} " + " ".join(f"fact{k}" for k in range(40)),
                f"Secondary archive corroboration {idx} " + " ".join(f"note{k}" for k in range(35)),
            ]
            return (200, {}, _gemini_envelope(ch_dict))

        with tempfile.TemporaryDirectory() as tmpdir:
            multi_llm = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                sleep_fn=lambda _: None,
                transport_fn=verbose_chapters_transport,
            )
            multi_chapters = generate_grounded_chapters(
                multi_config,
                multi_ast,
                multi_llm,
                ContentAddressedCache(root=Path(tmpdir) / "cache_multi"),
            )
            self.assertEqual(len(multi_chapters), 6)
            self.assertEqual(len(observed_states), 6)
            for idx, state in enumerate(observed_states):
                word_count = len(state.split())
                self.assertLessEqual(
                    word_count,
                    ROLLING_STATE_MAX_WORDS,
                    f"Rolling state before chapter {idx + 1} exceeded 250 words: {word_count}",
                )

        # Also directly test update_rolling_narrative_state with oversized inputs.
        huge_outline = ChapterOutline(
            chapter_index=9,
            title="Oversized Chapter " + ("word " * 25),
            re_hook_open_loop="Open loop " + ("detail " * 45),
            estimated_words=200,
            key_claims=["Claim " + ("token " * 120)],
        )
        huge_chapter = ChapterScript(
            chapter_index=9,
            title="Oversized Chapter",
            beats=[
                SceneBeat(
                    scene_id="ch09_sc01",
                    chapter_index=9,
                    narration_text="Evidence " + ("archive " * 120),
                    pause_after_ms=450,
                    claims_grounded=["Grounded " + ("point " * 100)],
                )
            ],
        )
        rolling = ""
        for _ in range(5):
            rolling = update_rolling_narrative_state(
                rolling, huge_outline, huge_chapter, max_words=ROLLING_STATE_MAX_WORDS
            )
            self.assertLessEqual(len(rolling.split()), ROLLING_STATE_MAX_WORDS)

    def test_llm_client_prunes_unknown_extra_keys_and_preserves_aliases_and_freeform_dicts(
        self,
    ) -> None:
        creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-sanitize-test-123", 10)]

        # 1. ChapterScript live parse succeeds when Gemini returns re_hook_open_loop & arbitrary extras.
        dirty_chapter = _sample_chapter_dict(1)
        dirty_chapter["re_hook_open_loop"] = "What happened when the power grid failed next?"
        dirty_chapter["llm_notes"] = "Draft commentary that must be stripped"
        dirty_beats = list(dirty_chapter["beats"])  # type: ignore[arg-type]
        dirty_beats[0] = {**dirty_beats[0], "director_hint": "zoom in"}  # type: ignore[dict-item]
        dirty_chapter["beats"] = dirty_beats

        client_ch = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=lambda _r, _t: (200, {}, _gemini_envelope(dirty_chapter)),
        )
        with self.assertLogs("track_b.llm_client", level="WARNING") as log_ctx:
            parsed_chapter = client_ch.generate_structured(
                "sys", "Write chapter 1", ChapterScript, max_schema_repairs=2
            )
        self.assertEqual(parsed_chapter.chapter_index, 1)
        self.assertEqual(client_ch.calls_made, 1)
        self.assertEqual(client_ch.repairs_used, 0)
        joined_logs = "\n".join(log_ctx.output)
        self.assertIn("re_hook_open_loop", joined_logs)
        self.assertIn("llm_notes", joined_logs)
        self.assertIn("beats[0].director_hint", joined_logs)

        # Single-key wrapper {"chapter_script": {...}} also unwraps & prunes extras cleanly.
        wrapped_client = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=lambda _r, _t: (
                200,
                {},
                _gemini_envelope({"chapter_script": dirty_chapter}),
            ),
        )
        wrapped_chapter = wrapped_client.generate_structured(
            "sys", "Write chapter 1", ChapterScript, max_schema_repairs=2
        )
        self.assertEqual(wrapped_chapter.chapter_index, 1)
        self.assertEqual(wrapped_client.repairs_used, 0)

        # 2. Aliased keys (id/sceneId + visual_component/component_name/type) in ChapterVisualPlanDraft
        # are preserved and normalized cleanly while freeform data_payload dict keeps all keys.
        dirty_visual_draft = {
            "chapter_index": 1,
            "extra_top_note": "drop_me",
            "scenes": [
                {
                    "id": "ch01_sc01",
                    "visual_component": "KineticTitleCard",
                    "headline": "Why Losses Hurt More",
                    "subtext": "Asymmetric response curve",
                    "data_payload": {
                        "promise_label": "2:1 Pain Ratio",
                        "arbitrary_prop": {"keep": True},
                    },
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                    "unexpected_scene_note": "drop_me_too",
                },
                {
                    "sceneId": "ch01_sc02",
                    "type": "QuoteSpotlight",
                    "headline": "Losses Loom Larger",
                    "subtext": "Kahneman & Tversky",
                    "data_payload": {
                        "quote_text": "Losses loom larger than gains.",
                        "attribution": "Kahneman",
                        "emphasis_words": ["Losses"],
                    },
                    "fallback_motif": "dossier_frame",
                    "pattern_interrupt": True,
                },
            ],
        }
        client_vis = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=lambda _r, _t: (200, {}, _gemini_envelope(dirty_visual_draft)),
        )
        visual_draft = client_vis.generate_structured(
            "sys", "Compile chapter 1 visuals", ChapterVisualPlanDraft, max_schema_repairs=2
        )
        self.assertEqual(client_vis.repairs_used, 0)
        self.assertEqual([s.scene_id for s in visual_draft.scenes], ["ch01_sc01", "ch01_sc02"])
        self.assertEqual(
            [s.component for s in visual_draft.scenes],
            ["KineticTitleCard", "QuoteSpotlight"],
        )
        self.assertEqual(
            visual_draft.scenes[0].data_payload,
            {"promise_label": "2:1 Pain Ratio", "arbitrary_prop": {"keep": True}},
        )

        # 3. Recursive sanitizer handles nested/Optional/Union BaseModels while NEVER pruning dict[str, Any].
        class _UnionA(TrackBBaseModel):
            kind: Literal["a"]
            title: str

        class _UnionB(TrackBBaseModel):
            kind: Literal["b"]
            count: int

        class _NestedBox(TrackBBaseModel):
            label: str
            props: dict[str, Any]

        class _OuterEnvelope(TrackBBaseModel):
            nested: _NestedBox
            optional_nested: _NestedBox | None = None
            union_choice: _UnionA | _UnionB

        raw_complex = {
            "outer_unknown": "prune",
            "nested": {
                "label": "Main",
                "nested_unknown": "prune",
                "props": {"custom_color": "#FFF", "extra_nested": {"x": 1}},
            },
            "optional_nested": {
                "label": "Opt",
                "opt_unknown": "prune",
                "props": {"keep_me": 42},
            },
            "union_choice": {
                "kind": "b",
                "count": 7,
                "union_unknown": "prune",
            },
        }
        pruned_complex = _prune_unknown_llm_keys(raw_complex, _OuterEnvelope)
        validated_complex = _OuterEnvelope.model_validate(pruned_complex)
        self.assertEqual(
            validated_complex.nested.props,
            {"custom_color": "#FFF", "extra_nested": {"x": 1}},
        )
        self.assertEqual(validated_complex.optional_nested.props, {"keep_me": 42})  # type: ignore[union-attr]
        self.assertEqual(validated_complex.union_choice.count, 7)  # type: ignore[union-attr]

        # 4. Direct Model.model_validate(...) calls still enforce ConfigDict(extra="forbid").
        with self.assertRaises(ValidationError) as direct_ch_ctx:
            ChapterScript.model_validate(dirty_chapter)
        self.assertTrue(
            any(err["type"] == "extra_forbidden" for err in direct_ch_ctx.exception.errors())
        )
        with self.assertRaises(ValidationError) as direct_vis_ctx:
            ChapterVisualPlanDraft.model_validate(dirty_visual_draft)
        self.assertTrue(
            any(err["type"] == "extra_forbidden" for err in direct_vis_ctx.exception.errors())
        )

        # 5. ChapterScript Pass 2 & Pass 3 prompts literally list ChapterScript.model_fields & forbid extras.
        cfg = TrackBJobConfig(
            episode_slug="prompt-keys-check",
            topic="Why people obey unexpected orders",
            target_duration_sec=600,
        )
        ast = NarrativeAST.model_validate(_sample_ast_dict(1))
        draft_prompt = _build_draft_prompt(cfg, ast, ast.chapters[0], "")
        critic_prompt = _build_critic_prompt(
            cfg, ast, ast.chapters[0], ChapterScript.model_validate(_sample_chapter_dict(1))
        )
        for prompt_text in (draft_prompt, critic_prompt):
            for field_name in ChapterScript.model_fields:
                self.assertIn(f'"{field_name}"', prompt_text)
            self.assertIn("Do NOT add extra keys", prompt_text)

    def test_cli_help_runs_cleanly_without_api_keys(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        proc = subprocess.run(
            [sys.executable, "-B", "-m", "track_b.script_engine", "--help"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0)
        self.assertIn("--topic", proc.stdout)
        self.assertIn("--duration", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
