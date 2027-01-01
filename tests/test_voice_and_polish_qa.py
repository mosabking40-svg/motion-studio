#!/usr/bin/env python3
"""
Targeted QA unit tests covering Athar Studio final polish & natural Gemini TTS upgrades:
1. Scene 0 literal hook guard (bans greek statue / marble bust on retail/pricing topics)
2. Ungrounded `المصدر العلمي` stamp & unmentioned book title stripping
3. Mood-filler B-roll rejection (rain/clouds/fog) on retail/pricing/money beats
4. Pan-Arab currency hygiene (ريال/درهم/جنيه -> دولار unless country-specific)
5. Hallucinated counter stripping (+38/+48 when spoken narration has zero numbers)
6. Closing rhetorical question splitting (`فهل وقعت في هذا الفخ مؤخراً؟`) out of ArchivalDocStage
7. Selective tashkeel post-filter (`ريالٍ مشطوبٍ،` -> `ريال مشطوب،`, preserving `يُشطَب`)
8. Voice fallback chain (`Orus` -> `Achird` -> `Fenrir` -> raw `Charon`) on simulated API errors
9. FFmpeg warm podcast vocal mastering filter execution on a synthetic WAV
10. Mandatory asset expectation (`_scene_expects_visual`) banning blank "أثر" scenes
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import urllib.error
import wave

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.media import asset_guard  # noqa: E402
import verify_render_assets  # noqa: E402
import xtts_voice_engine  # noqa: E402


def _make_sine_wav(path: Path, *, duration_sec: float = 0.6, sr: int = 24000) -> None:
    n = int(duration_sec * sr)
    samples = [int(12000 * math.sin(2.0 * math.pi * 220.0 * i / sr)) for i in range(n)]
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(struct.pack(f"<{n}h", *samples))


class _FakeHttpResp:
    def __init__(self, payload: dict) -> None:
        self._raw = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._raw

    def __enter__(self) -> "_FakeHttpResp":
        return self

    def __exit__(self, *args: object) -> None:
        return None


class TestVoiceAndPolishQA(unittest.TestCase):
    def test_1_scene0_hook_guard_rejects_greek_statue_for_retail_topic(self) -> None:
        spoken_retail = "ترى قميصاً بسعر 200 مشطوب وتحته 80 فقط"
        self.assertTrue(
            cloud_director.is_classical_statue_mismatch("greek statue marble bust dark studio", spoken_retail)
        )
        self.assertTrue(
            asset_guard.is_scene0_statue_mismatch("roman sculpture dark", spoken_retail, "خدعة السعر المشطوب")
        )
        # Allowed when narration genuinely discusses ancient history / philosophy
        self.assertFalse(
            cloud_director.is_classical_statue_mismatch("greek statue marble bust", "أفلاطون في أثينا علمنا معنى الفلسفة")
        )

        # enrich_scene_collage_direction replaces statue prompt with literal shirt + price tag
        sc = {
            "id": "Scene01",
            "visual_mode": "cutout_prop",
            "display_text": spoken_retail,
            "literal_prop_prompt": "classical marble bust dark studio",
            "image_query": "greek statue dark",
            "emotion": "hook",
        }
        enriched = cloud_director.enrich_scene_collage_direction(sc, 0, 6, used_broll_queries=set())
        # Module 0: mismatched Greek statue is strictly cleared (ZERO canned shirt/prop replacement arrays!)
        self.assertNotIn("marble bust", enriched["literal_prop_prompt"].lower())
        self.assertNotIn("greek statue", enriched["literal_prop_prompt"].lower())

        q = cloud_director.sanitize_visual_query(
            "greek statue marble bust",
            0,
            set(),
            is_hook_scene=True,
            spoken_text=spoken_retail,
        )
        self.assertNotIn("statue", q.lower())
        self.assertNotIn("marble", q.lower())

    def test_2_ungrounded_source_stamp_and_book_title_stripped(self) -> None:
        no_study_text = "هذا السعر الأول يصنع مرجعاً خفياً في عقلك دون أن تشعر"
        self.assertFalse(cloud_director.is_citation_or_book_grounded("المصدر العلمي", no_study_text))
        self.assertFalse(cloud_director.is_citation_or_book_grounded("المتوقع غير العقلاني", no_study_text))

        # Stamp sanitizer strips ungrounded "المصدر العلمي"
        self.assertIsNone(cloud_director.pick_dramatic_stamp(no_study_text, "المصدر العلمي"))

        sc = {
            "id": "Scene02",
            "display_text": no_study_text,
            "bookTitle": "المتوقع غير العقلاني",
            "stamp_text": "المصدر العلمي",
            "emotion": "narrative",
        }
        enriched = cloud_director.enrich_scene_collage_direction(sc, 1, 6, used_broll_queries=set())
        self.assertNotIn("bookTitle", enriched)
        self.assertNotEqual(enriched.get("stamp_text"), "المصدر العلمي")

        # Allowed when spoken beat explicitly cites a study or book
        study_text = "أثبتت دراسة علمية حديثة في كتاب الاقتصاد السلوكي هذا التأثير"
        self.assertTrue(cloud_director.is_citation_or_book_grounded("المصدر العلمي", study_text))
        self.assertTrue(cloud_director.is_citation_or_book_grounded("المتوقع غير العقلاني", study_text))

    def test_3_mood_filler_weather_broll_rejected_for_retail_money(self) -> None:
        for bad_tags in ("rain, window rain, moody", "raindrops, glass, dark", "clouds, fog, sky"):
            ok, reason = asset_guard.is_pixabay_hit_relevant(
                bad_tags,
                "store price decision",
                topic_context="خدعة السعر المشطوب في المتاجر وزيادة المبيعات",
            )
            self.assertFalse(ok, f"Expected weather filler {bad_tags!r} to be rejected")
            self.assertIn("mood_filler_weather", reason)

        # Allowed when narration genuinely talks about rain/weather
        ok_rain, _ = asset_guard.is_pixabay_hit_relevant(
            "rain, window rain, raindrops",
            "rain window night",
            topic_context="عندما يهطل المطر الغزير في الليل",
        )
        self.assertTrue(ok_rain)

        # Module 0: Legacy CONCRETE_BROLL_FALLBACKS pool permanently deleted
        self.assertFalse(hasattr(cloud_director, "CONCRETE_BROLL_FALLBACKS"))

    def test_4_pan_arab_currency_hygiene(self) -> None:
        general = "قميص بسعر 200 ريال مشطوب وتحته 80 ريالاً أو 50 درهم و100 جنيه"
        norm = cloud_director.normalize_regional_currency(general, topic_context="خدعة السعر المشطوب")
        for regional in ("ريال", "درهم", "جنيه"):
            self.assertNotIn(regional, norm)
        self.assertIn("دولار", norm)

        # Preserves regional currency when topic is explicitly country-specific
        barings = "خسر بنك بارينجز 827 مليون جنيه إسترليني في لندن"
        self.assertEqual(
            cloud_director.normalize_regional_currency(barings, topic_context="انهيار بنك بارينجز البريطاني"),
            barings,
        )

    def test_5_hallucinated_counters_stripped_when_no_number_spoken(self) -> None:
        no_num_text = "هذا الأسلوب يرفع المبيعات بنسبة ضخمة جداً"
        self.assertFalse(cloud_director.is_number_grounded_in_text(38, no_num_text))
        self.assertFalse(cloud_director.is_number_grounded_in_text(48, no_num_text))
        self.assertTrue(cloud_director.is_number_grounded_in_text(200, "السعر الأصلي 200 مشطوب"))
        self.assertTrue(cloud_director.is_number_grounded_in_text(80, "السعر الجديد ثمانين دولار"))
        self.assertTrue(cloud_director.is_number_grounded_in_text(90, "تسعين بالمائة من القرارات"))

        sc = {
            "id": "Scene04",
            "template": "stat_timeline",
            "display_text": no_num_text,
            "statData": {"value": 38, "prefix": "+", "suffix": "%", "unitLabel": "زيادة في القرارات المتسرعة"},
            "kineticAccent": {"type": "counter", "to": 48, "prefix": "+"},
            "emotion": "revelation",
        }
        enriched = cloud_director.enrich_scene_collage_direction(sc, 3, 6, used_broll_queries=set())
        self.assertNotIn("statData", enriched)
        self.assertNotIn("kineticAccent", enriched)
        self.assertNotEqual(enriched.get("template"), "stat_timeline")

    def test_6_closing_rhetorical_question_split_from_doc_scene(self) -> None:
        scenes = [
            {
                "id": "Scene01",
                "template": "hook",
                "archetype": "hook-card",
                "display_text": "قميص بسعر 200 مشطوب",
                "narration_tashkeel": "قميص بسعر مئتين مشطوب",
            },
            {
                "id": "Scene02",
                "template": "peak_quote",
                "archetype": "peak_quote",
                "display_text": "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
                "narration_tashkeel": "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
                "quoteText": "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
                "estimatedDurationSec": 5.0,
            },
        ]
        split_out = cloud_director.split_closing_question_from_doc_scene(scenes)
        self.assertEqual(len(split_out), 3)
        self.assertEqual(split_out[1]["quoteText"], "المعيار ليس السعر الحقيقي بل ما تدفع")
        self.assertEqual(split_out[2]["display_text"], "فهل وقعت في هذا الفخ مؤخراً؟")
        self.assertEqual(split_out[2]["stamp_text"], "فخ")
        self.assertTrue(split_out[2]["is_closing_question"])
        self.assertLessEqual(split_out[2]["estimatedDurationSec"], 2.5)
        self.assertNotEqual(split_out[2]["template"], "peak_quote")

    def test_7_selective_tashkeel_strips_final_case_endings_preserves_internal(self) -> None:
        self.assertEqual(
            cloud_director.strip_final_case_endings("ريالٍ مشطوبٍ،"),
            "ريال مشطوب،",
        )
        self.assertEqual(
            xtts_voice_engine.strip_final_case_endings("ريالٍ مشطوبٍ،"),
            "ريال مشطوب،",
        )
        self.assertEqual(
            cloud_director.strip_final_case_endings("تحتَهُ ثمانينَ"),
            "تحته ثمانين",
        )
        # Preserve internal disambiguation marks while stripping final nominative vowel
        self.assertEqual(
            cloud_director.strip_final_case_endings("يُشطَبُ السِّعرُ"),
            "يُشطَب السِّعر",
        )
        self.assertEqual(
            cloud_director.strip_final_case_endings("يُشطَب"),
            "يُشطَب",
        )

    def test_8_voice_fallback_chain_resolves_to_raw_charon_on_primary_errors(self) -> None:
        order = xtts_voice_engine.resolve_voice_preference_order("", env_voice="")
        self.assertEqual(order, ["Orus", "Achird", "Fenrir", "Charon"])
        custom_order = xtts_voice_engine.resolve_voice_preference_order("", env_voice="Achird")
        self.assertEqual(custom_order[0], "Achird")
        self.assertEqual(custom_order[-1], "Charon")

        # Simulate primary voices failing with HTTP 400 and Charon (with style) failing with HTTP 400,
        # succeeding ONLY on the final raw Charon fallback (no style prompt)!
        seen_calls: list[tuple[str, bool]] = []
        with tempfile.TemporaryDirectory() as tmp:
            wav_src = Path(tmp) / "fake_ok.wav"
            wav_out = Path(tmp) / "out.wav"
            _make_sine_wav(wav_src, duration_sec=0.4, sr=24000)
            ok_b64 = base64.b64encode(wav_src.read_bytes()).decode("ascii")

            def _fake_urlopen(req: object, timeout: float = 60.0) -> _FakeHttpResp:
                body = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
                vname = body["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"]
                txt = body["contents"][0]["parts"][0]["text"]
                has_style = "storyteller" in txt
                seen_calls.append((vname, has_style))
                if vname == "Charon" and not has_style:
                    return _FakeHttpResp(
                        {"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "audio/wav", "data": ok_b64}}]}}]}
                    )
                raise urllib.error.HTTPError(
                    req.full_url, 400, "Bad Request", {}, io.BytesIO(b'{"error":"voice/style rejected"}')  # type: ignore[attr-defined]
                )

            ffmpeg_bin = xtts_voice_engine.find_binary("ffmpeg", "FFMPEG_BIN")
            label, _ = xtts_voice_engine.synthesize_gemini_scene(
                "ريالٍ مشطوبٍ، لكن السعر يُشطَبُ هنا",
                str(wav_out),
                ffmpeg_bin,
                api_key="test-key",
                voice_name="Orus",
                urlopen_fn=_fake_urlopen,
                models_override=["gemini-2.5-flash-preview-tts"],
            )
            self.assertEqual(label, "gemini-tts:gemini-2.5-flash-preview-tts:Charon:raw")
            self.assertEqual(seen_calls[0], ("Orus", True))
            self.assertEqual(seen_calls[-1], ("Charon", False))
            self.assertTrue(wav_out.is_file() and wav_out.stat().st_size > 1000)

    def test_9_ffmpeg_warm_podcast_mastering_chain_runs_cleanly(self) -> None:
        expected_tokens = (
            "highpass=f=75",
            "equalizer=f=180:t=q:w=1.2:g=2.0",
            "equalizer=f=3500:t=q:w=1.8:g=-2.5",
            "equalizer=f=8500:t=q:w=1.0:g=1.2",
            "acompressor=threshold=-20dB:ratio=2.5:attack=12:release=140:makeup=2",
            "loudnorm=I=-16:TP=-1.5:LRA=9",
        )
        for tok in expected_tokens:
            self.assertIn(tok, xtts_voice_engine.STUDIO_MASTERING_CHAIN)

        with tempfile.TemporaryDirectory() as tmp:
            src_wav = Path(tmp) / "raw.wav"
            out_wav = Path(tmp) / "mastered.wav"
            _make_sine_wav(src_wav, duration_sec=0.8, sr=44100)
            ffmpeg_bin = xtts_voice_engine.find_binary("ffmpeg", "FFMPEG_BIN")
            ok = xtts_voice_engine.apply_warm_podcast_mastering(ffmpeg_bin, str(src_wav), str(out_wav))
            self.assertTrue(ok, "FFmpeg warm podcast mastering chain must execute cleanly")
            self.assertTrue(out_wav.is_file() and out_wav.stat().st_size > 4000)

    def test_10_every_content_scene_requires_real_asset_on_disk(self) -> None:
        self.assertTrue(verify_render_assets._scene_expects_visual({"id": "Scene01", "display_text": "مشهد بلا صورة"}))
        self.assertFalse(verify_render_assets._scene_expects_visual({"id": "Outro", "archetype": "signature-outro"}))

        ok, _res, errs = verify_render_assets.verify_script_assets(
            {"slug": "empty-check", "scenes": [{"id": "Scene01", "display_text": "مشهد بلا صورة"}]},
            public_dir=REPO_ROOT / "public",
            strict=True,
        )
        self.assertFalse(ok)
        self.assertTrue(any("no valid visible hero asset" in e for e in errs))

    def test_11_word_aligner_and_voice_engine_bypass_pyav_with_ffmpeg_numpy(self) -> None:
        from types import ModuleType, SimpleNamespace
        from unittest import mock
        import numpy as np
        from engine.audio import word_aligner

        received_inputs: list[object] = []

        class _FakeWhisperModel:
            def __init__(self, *_args: object, **_kwargs: object) -> None:
                pass

            def transcribe(self, audio_input: object, **_kwargs: object) -> tuple[list[object], object]:
                received_inputs.append(audio_input)
                if isinstance(audio_input, (str, Path)):
                    raise TypeError("open() got an unexpected keyword argument 'metadata_errors'")
                seg = SimpleNamespace(
                    words=[
                        SimpleNamespace(word="لماذا", start=0.0, end=0.28, probability=0.98),
                        SimpleNamespace(word="يعشق", start=0.30, end=0.58, probability=0.97),
                    ]
                )
                return [seg], SimpleNamespace(language="ar")

        fake_fw = ModuleType("faster_whisper")
        fake_fw.WhisperModel = _FakeWhisperModel  # type: ignore[attr-defined]

        with tempfile.TemporaryDirectory() as tmp:
            wav_p = Path(tmp) / "voice.wav"
            _make_sine_wav(wav_p, duration_sec=0.65, sr=24000)

            with mock.patch.dict(sys.modules, {"faster_whisper": fake_fw}):
                # 1) word_aligner decodes via FFmpeg to float32 ndarray in [-1, 1] and passes ndarray
                wa_words = word_aligner.transcribe_with_faster_whisper(wav_p, model_size="small")
                self.assertEqual(len(wa_words), 2)
                self.assertIsInstance(received_inputs[0], np.ndarray)
                self.assertEqual(received_inputs[0].dtype, np.float32)
                self.assertLessEqual(float(np.max(np.abs(received_inputs[0]))), 1.0)

                # 2) xtts_voice_engine also passes float32 ndarray (never file path triggering PyAV crash)
                xe_words = xtts_voice_engine.transcribe_whisper_words(str(wav_p), "لماذا يعشق")
                self.assertIsNotNone(xe_words)
                self.assertEqual(len(xe_words or []), 2)
                self.assertIsInstance(received_inputs[1], np.ndarray)
                self.assertEqual(received_inputs[1].dtype, np.float32)

            # 3) When alignment crashes unexpectedly, xtts_voice_engine preserves audio & returns None (never aborts!)
            class _CrashingWhisperModel:
                def __init__(self, *_args: object, **_kwargs: object) -> None:
                    pass

                def transcribe(self, *_args: object, **_kwargs: object) -> tuple[list[object], object]:
                    raise RuntimeError("simulated aligner crash")

            fake_fw_crash = ModuleType("faster_whisper")
            fake_fw_crash.WhisperModel = _CrashingWhisperModel  # type: ignore[attr-defined]
            with mock.patch.dict(sys.modules, {"faster_whisper": fake_fw_crash}):
                res_crash = xtts_voice_engine.transcribe_whisper_words(str(wav_p), "لماذا يعشق")
                self.assertIsNone(res_crash)
                self.assertTrue(wav_p.is_file() and wav_p.stat().st_size > 1000)

    def test_12_word_aligner_audio_eof_clamp_and_visual_critic_frame_clamp(self) -> None:
        from types import SimpleNamespace
        from engine.audio import word_aligner
        from engine.critics import visual_director_critic as vdc

        # 1) Stale duration_sec=34.34 MUST be clamped down to real decoded audio duration (0.65s!)
        with tempfile.TemporaryDirectory() as tmp:
            wav_p = Path(tmp) / "short_voice.wav"
            _make_sine_wav(wav_p, duration_sec=0.65, sr=24000)
            script = {
                "slug": "clamp-test",
                "fps": 30,
                "scenes": [
                    {
                        "id": "Scene01",
                        "display_text": "كلمة أولى أخيرة",
                        "silence_intro": True,
                    }
                ],
            }
            manifest = word_aligner.align_audio_to_manifest(
                script,
                audio_path=wav_p,
                duration_sec=34.34,  # stale inflated duration!
                whisper_transcriber=lambda *_a: [
                    {"word": "كلمة", "start": 0.0, "end": 0.30, "probability": 0.99},
                    {"word": "أولى", "start": 0.30, "end": 18.00, "probability": 0.95},
                    {"word": "أخيرة", "start": 25.00, "end": 34.34, "probability": 0.95},
                ],
            )
            self.assertAlmostEqual(manifest["duration_sec"], 0.65, delta=0.05)
            self.assertLessEqual(manifest["music_drop_sec"], 0.70)
            for w in manifest["words"]:
                self.assertLessEqual(w["end"], 0.70)
                self.assertLessEqual(w["end_ms"], 700)

        # 2) VisualDirectorCritic.capture_keyframes clamps out-of-bounds frame 1028 on a 993-frame video -> 992
        seen_frames: list[int] = []

        def _fake_still_runner(cmd: list[str], _timeout: int):
            for part in cmd:
                if part.startswith("--frame="):
                    seen_frames.append(int(part.split("=", 1)[1]))
                if part.endswith(".png"):
                    Path(part).write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64)
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as tmp:
            sb = {
                "slug": "frame-clamp",
                "platform": "tiktok",
                "fps": 30,
                "lockedTotalFrames": 993,
                "scenes": [
                    {"id": "Scene01", "display_text": "أول", "estimatedDurationSec": 33.1},
                ],
            }
            bad_kfs = [
                vdc.KeyframeDescriptor(scene_index=0, scene_number=1, frame_number=0, technique_id="t", scene_id="Scene01"),
                vdc.KeyframeDescriptor(scene_index=0, scene_number=1, frame_number=1028, technique_id="t", scene_id="Scene01"),
            ]
            vdc.capture_keyframes(
                sb,
                bad_kfs,
                work_dir=tmp,
                still_runner=_fake_still_runner,
            )
            self.assertEqual(seen_frames, [0, 992])


if __name__ == "__main__":
    unittest.main()
