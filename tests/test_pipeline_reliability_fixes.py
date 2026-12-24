"""Unit tests for the 4 stage_draft pipeline reliability fixes:
1. `stage_draft` job timeout raised to 35 minutes & `fast_test_45s` propagated cleanly.
2. `scripts/xtts_voice_engine.py` no longer throws `re.error: bad escape \\u at position 2`
   on Arabic words with trailing short vowels, backslashes, or literal `\\uXXXX` escapes.
3. `engine/audio/word_aligner.py` runs `faster-whisper` with `beam_size=1`,
   `condition_on_previous_text=False`, and `cpu_threads=os.cpu_count() or 2`,
   preserving the output JSON schema.
4. Gemini per-attempt HTTP read timeout capped at 45s with immediate 503 cooldown skip,
   and `cloud_director.py` parses `--fast-test-45s` for both flag and string `"true"`/`"false"`.
"""

from __future__ import annotations

import io
import os
from pathlib import Path
import sys
import types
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
import xtts_voice_engine  # noqa: E402
from engine.audio import word_aligner  # noqa: E402
from engine.core.gemini_models import (  # noqa: E402
    DEFAULT_503_COOLDOWN_SEC,
    DEFAULT_READ_TIMEOUT_SEC,
    FIRST_SWEEP_MAX_TIMEOUT_SEC,
    call_gemini_generate_content,
    clear_model_cache,
    get_cooldown_models,
)


def _http_err(url: str, code: int, msg: str, body: str = "") -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url=url,
        code=code,
        msg=msg,
        hdrs=None,  # type: ignore[arg-type]
        fp=io.BytesIO(body.encode("utf-8")),
    )


class TestPipelineReliabilityFixes(unittest.TestCase):
    def setUp(self) -> None:
        clear_model_cache()

    def tearDown(self) -> None:
        clear_model_cache()

    def test_1_draft_workflow_timeout_35m_and_fast_test_flag(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        wf_text = wf_path.read_text(encoding="utf-8")
        wf_data = yaml.safe_load(wf_text)

        self.assertEqual(int(wf_data["jobs"]["draft"]["timeout-minutes"]), 35)
        wf_on = wf_data.get("on") or wf_data.get(True)
        self.assertIn("fast_test_45s", wf_on["workflow_dispatch"]["inputs"])
        self.assertIn("FAST_TEST_45S", wf_data["jobs"]["draft"]["env"])
        self.assertIn("--fast-test-45s", wf_data["jobs"]["draft"]["steps"][-2]["run"])
        self.assertIn("$FAST_FLAG", wf_data["jobs"]["generate-script"]["steps"][-2]["run"])

    def test_2_xtts_pausal_sukoon_handles_arabic_vowels_backslashes_and_unicode_escapes(self) -> None:
        # Previously crashed with: re.error: bad escape \u at position 2
        self.assertEqual(xtts_voice_engine._apply_pausal_sukoon_to_word("كِتَابُ"), "كِتَابْ")
        self.assertEqual(xtts_voice_engine._apply_pausal_sukoon_to_word("العَقْلِ"), "العَقْلْ")
        self.assertEqual(xtts_voice_engine.enforce_pausal_sukoon("هَذَا كِتَابُ، وَتِلْكَ الحَقِيقَةُ."), "هَذَا كِتَابْ، وَتِلْكَ الحَقِيقَةْ.")

        # Literal backslashes and \uXXXX escape text must never trigger re.error
        tricky_samples = [
            r"كِتَابُ \u0652 وَالعَقْلِ \1",
            r"نَصٌّ فِيهِ \u064E حَقِيقَةَ\nمُخْتَلِفَةُ",
            r"\\u0652 كَلِمَةُ، التَّجْرِبَةُ.",
        ]
        for sample in tricky_samples:
            cleaned = xtts_voice_engine.sanitize_arabic_for_tts(sample)
            out = xtts_voice_engine.enforce_pausal_sukoon(cleaned)
            self.assertIsInstance(out, str)
            self.assertTrue(len(out) > 0)

    def test_3_word_aligner_uses_fast_cpu_whisper_options_without_schema_change(self) -> None:
        init_kwargs: dict = {}
        transcribe_kwargs: dict = {}

        class _FakeWord:
            word = "الحقيقة"
            start = 0.0
            end = 0.45
            probability = 0.96

        class _FakeSeg:
            words = [_FakeWord()]

        class _FakeWhisperModel:
            def __init__(self, model_size: str, **kwargs) -> None:
                init_kwargs["model_size"] = model_size
                init_kwargs.update(kwargs)

            def transcribe(self, audio_path: str, **kwargs):
                transcribe_kwargs["audio_path"] = audio_path
                transcribe_kwargs.update(kwargs)
                return [_FakeSeg()], object()

        fake_mod = types.SimpleNamespace(WhisperModel=_FakeWhisperModel)
        with mock.patch.dict(sys.modules, {"faster_whisper": fake_mod}):
            with mock.patch("os.cpu_count", return_value=4):
                words = word_aligner.transcribe_with_faster_whisper("dummy.mp3", model_size="small")

        self.assertEqual(init_kwargs["device"], "cpu")
        self.assertEqual(init_kwargs["compute_type"], "int8")
        self.assertEqual(init_kwargs["cpu_threads"], 4)
        self.assertEqual(transcribe_kwargs["language"], "ar")
        self.assertEqual(transcribe_kwargs["word_timestamps"], True)
        self.assertEqual(transcribe_kwargs["beam_size"], 1)
        self.assertEqual(transcribe_kwargs["condition_on_previous_text"], False)
        self.assertEqual(words[0], {"word": "الحقيقة", "start": 0.0, "end": 0.45, "probability": 0.96})

    def test_4_gemini_timeout_capped_45s_and_503_cooldown_skip(self) -> None:
        self.assertEqual(DEFAULT_READ_TIMEOUT_SEC, 45.0)
        self.assertEqual(FIRST_SWEEP_MAX_TIMEOUT_SEC, 45.0)
        self.assertGreater(DEFAULT_503_COOLDOWN_SEC, 0.0)

        seen: list[tuple[str, float]] = []

        def fake_urlopen(req, timeout=30):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            model = url.split("/models/", 1)[1].split(":", 1)[0]
            seen.append((model, float(timeout)))
            if model == "gemini-503-model":
                raise _http_err(url, 503, "Service Unavailable", '{"error":{"code":503,"message":"unavailable"}}')
            raise AssertionError(f"Unexpected model: {model}")

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            with self.assertRaises(RuntimeError):
                call_gemini_generate_content(
                    api_key="AIzaTest45sKey",
                    parts=[{"text": "hi"}],
                    timeout_sec=180.0,
                    models=["gemini-503-model"],
                )
            # Second call MUST skip gemini-503-model immediately during cooldown window
            with self.assertRaises(RuntimeError):
                call_gemini_generate_content(
                    api_key="AIzaTest45sKey",
                    parts=[{"text": "hi again"}],
                    timeout_sec=180.0,
                    models=["gemini-503-model"],
                )

        self.assertEqual(seen, [("gemini-503-model", 45.0)])
        self.assertIn("gemini-503-model", get_cooldown_models())

    def test_5_cloud_director_fast_test_45s_bool_parsing(self) -> None:
        with mock.patch.object(sys, "argv", ["cloud_director.py", "--fast-test-45s"]):
            self.assertIs(cloud_director.parse_args().fast_test_45s, True)
        with mock.patch.object(sys, "argv", ["cloud_director.py", "--fast-test-45s", "true"]):
            self.assertIs(cloud_director.parse_args().fast_test_45s, True)
        with mock.patch.object(sys, "argv", ["cloud_director.py", "--fast-test-45s=true"]):
            self.assertIs(cloud_director.parse_args().fast_test_45s, True)
        with mock.patch.object(sys, "argv", ["cloud_director.py", "--fast-test-45s", "false"]):
            self.assertIs(cloud_director.parse_args().fast_test_45s, False)
        with mock.patch.object(sys, "argv", ["cloud_director.py", "--fast-test-45s=false"]):
            self.assertIs(cloud_director.parse_args().fast_test_45s, False)
        with mock.patch.object(sys, "argv", ["cloud_director.py"]):
            self.assertIsNone(cloud_director.parse_args().fast_test_45s)

        self.assertTrue(cloud_director._parse_bool_flag(True))
        self.assertTrue(cloud_director._parse_bool_flag("true"))
        self.assertTrue(cloud_director._parse_bool_flag("TRUE"))
        self.assertFalse(cloud_director._parse_bool_flag("false"))
        self.assertFalse(cloud_director._parse_bool_flag(False))
        self.assertFalse(cloud_director._parse_bool_flag(""))


if __name__ == "__main__":
    unittest.main()
