"""100% offline stdlib unittest suite for Track-B T3 (quantizer, alignment, voice engine)."""

from __future__ import annotations

import array
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import wave

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.alignment import WhisperToken, align_words_to_script
from track_b.cache import ContentAddressedCache
from track_b.quantizer import (
    SAMPLES_PER_FRAME,
    TARGET_FPS,
    TARGET_SAMPLE_RATE,
    convert_audio_to_pcm48k_wav,
    extract_frame_amplitude_envelope,
    quantize_scene_audio,
    read_pcm16_mono_wav,
    stitch_quantized_chapter,
    trim_leading_silence_safe,
    write_pcm16_mono_wav,
)
from track_b.schemas import (
    ChapterScript,
    QuantizedChapterTimeline,
    SceneBeat,
    TrackBJobConfig,
    WordTimestamp,
)
from track_b.voice_engine import TrackBVoiceEngine


def _generate_sine_wav(
    path: Path,
    duration_ms: float,
    *,
    freq_hz: float = 400.0,
    sample_rate: int = TARGET_SAMPLE_RATE,
    amplitude: int = 12000,
    channels: int = 1,
) -> Path:
    """Generate a deterministic 16-bit PCM sine-wave WAV of arbitrary millisecond duration."""
    total_samples = max(1, int(round((duration_ms / 1000.0) * sample_rate)))

    if sample_rate % int(freq_hz) == 0 and freq_hz == int(freq_hz):
        period = sample_rate // int(freq_hz)
        cycle = array.array(
            "h",
            (
                int(round(amplitude * math.sin(2.0 * math.pi * i / period)))
                for i in range(period)
            ),
        )
        reps, rem = divmod(total_samples, period)
        mono = array.array("h")
        if reps:
            mono.extend(cycle * reps)
        if rem:
            mono.extend(cycle[:rem])
    else:
        mono = array.array(
            "h",
            (
                int(round(amplitude * math.sin(2.0 * math.pi * freq_hz * i / sample_rate)))
                for i in range(total_samples)
            ),
        )

    if channels == 1:
        write_pcm16_mono_wav(path, mono, sample_rate)
        return path

    if channels == 2:
        stereo = array.array("h")
        for sample in mono:
            stereo.append(sample)
            stereo.append(sample)
        path.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes(stereo.tobytes())
        return path

    raise ValueError(f"Unsupported channel count {channels}")


class TestTrackBT3VoiceQuantizer(unittest.TestCase):
    """Offline deterministic tests for Stage 3 voice synthesis, alignment, and 48kHz quantization."""

    def test_zero_drift_60_scene_10min_quantization(self) -> None:
        awkward_durations_ms = (
            9417.3,
            10129.8,
            9881.1,
            9237.7,
            10453.4,
            9571.9,
        )
        pauses_ms = (250, 450, 650)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            raw_dir = root / "raw"
            q_dir = root / "quantized"
            raw_dir.mkdir(parents=True, exist_ok=True)
            q_dir.mkdir(parents=True, exist_ok=True)

            scene_timings = []
            scene_wav_paths = []
            cursor_frame = 0

            for idx in range(60):
                scene_id = f"ch01_sc{idx + 1:02d}"
                raw_ms = awkward_durations_ms[idx % len(awkward_durations_ms)]
                pause_ms = pauses_ms[idx % len(pauses_ms)]
                raw_wav = _generate_sine_wav(raw_dir / f"{scene_id}.wav", raw_ms)
                q_wav = q_dir / f"{scene_id}_q.wav"

                words = align_words_to_script(
                    f"Scene {idx + 1} empirical signal verification",
                    [],
                    raw_ms,
                    fps=TARGET_FPS,
                )
                timing = quantize_scene_audio(
                    scene_id=scene_id,
                    chapter_index=1,
                    raw_wav_path=raw_wav,
                    quantized_wav_path=q_wav,
                    start_frame=cursor_frame,
                    pause_after_ms=pause_ms,
                    word_timings=words,
                )
                self.assertEqual(timing.start_frame, cursor_frame)
                self.assertEqual(timing.end_frame, cursor_frame + timing.duration_frames)
                self.assertGreaterEqual(timing.tail_buffer_ms, 120.0)
                self.assertGreaterEqual(timing.absorbed_fraction_ms, 0.0)
                self.assertLess(timing.absorbed_fraction_ms, 1000.0 / TARGET_FPS)

                scene_timings.append(timing)
                scene_wav_paths.append(q_wav)
                cursor_frame = timing.end_frame

            chapter_wav = root / "chapter_01_voice.wav"
            timeline = stitch_quantized_chapter(
                chapter_index=1,
                scene_timings=scene_timings,
                scene_wav_paths=scene_wav_paths,
                out_chapter_wav=chapter_wav,
            )

            self.assertIsInstance(timeline, QuantizedChapterTimeline)
            self.assertEqual(timeline.cumulative_drift_ms, 0.0)
            self.assertEqual(len(timeline.scenes), 60)
            self.assertEqual(timeline.total_frames, cursor_frame)
            # ~10 minutes across 60 scenes -> ~18,000+ frames
            self.assertGreaterEqual(timeline.total_frames, 17500)
            self.assertLessEqual(timeline.total_frames, 20000)

            for i in range(1, len(timeline.scenes)):
                self.assertEqual(
                    timeline.scenes[i].start_frame,
                    timeline.scenes[i - 1].end_frame,
                )

            stitched_samples, stitched_sr = read_pcm16_mono_wav(chapter_wav)
            self.assertEqual(stitched_sr, TARGET_SAMPLE_RATE)
            self.assertEqual(
                len(stitched_samples), timeline.total_frames * SAMPLES_PER_FRAME
            )

            envelope = extract_frame_amplitude_envelope(chapter_wav, fps=TARGET_FPS)
            self.assertEqual(len(envelope), timeline.total_frames)
            self.assertTrue(all(0.0 <= val <= 1.0 for val in envelope))
            self.assertGreater(envelope[0], 0.1)
            # Last frame of the last scene is pure injected silence
            self.assertEqual(envelope[-1], 0.0)

            # Verify pure-Python 24kHz->48kHz & stereo->mono resampling + safe lead trim
            wav_24k = _generate_sine_wav(
                root / "src_24k.wav", 512.5, sample_rate=24000, channels=1
            )
            conv_48k = convert_audio_to_pcm48k_wav(
                wav_24k, root / "conv_48k.wav", ffmpeg_bin=""
            )
            conv_samples, conv_sr = read_pcm16_mono_wav(conv_48k)
            self.assertEqual(conv_sr, TARGET_SAMPLE_RATE)
            self.assertGreater(len(conv_samples), 24000)

            wav_stereo = _generate_sine_wav(
                root / "stereo.wav", 200.0, sample_rate=48000, channels=2
            )
            mono_samples, mono_sr = read_pcm16_mono_wav(wav_stereo)
            self.assertEqual(mono_sr, 48000)
            self.assertEqual(len(mono_samples), 9600)

            padded = array.array("h", [0] * 4800)
            padded.extend([8000] * 2400)
            trimmed = trim_leading_silence_safe(padded, keep_lead_ms=20)
            # 20ms breath lead (960 samples) + 2400 trailing samples preserved untouched
            self.assertEqual(len(trimmed), 960 + 2400)
            self.assertEqual(list(trimmed[-2400:]), [8000] * 2400)

    def test_forced_alignment_currency_names_and_fallback(self) -> None:
        script = "In 1979, Daniel Kahneman bet $47,500 on loss-aversion stakes."
        canonical_words = script.split()
        raw_audio_ms = 4600.0

        # Scenario 1: Whisper expands currency/year, misspells Kahneman, drops "five" & "hundred" & "aversion"
        whisper_tokens = [
            WhisperToken("in", 50.0, 180.0),
            WhisperToken("nineteen", 190.0, 420.0),
            WhisperToken("seventy", 430.0, 680.0),
            WhisperToken("nine", 690.0, 910.0),
            WhisperToken("daniel", 950.0, 1280.0),
            WhisperToken("connerman", 1300.0, 1740.0),
            WhisperToken("bet", 1780.0, 1980.0),
            WhisperToken("forty", 2020.0, 2280.0),
            WhisperToken("seven", 2290.0, 2520.0),
            WhisperToken("thousand", 2530.0, 2860.0),
            WhisperToken("dollars", 2900.0, 3320.0),
            WhisperToken("on", 3360.0, 3510.0),
            WhisperToken("loss", 3550.0, 3890.0),
            WhisperToken("stakes", 4120.0, 4520.0),
        ]

        aligned = align_words_to_script(
            script, whisper_tokens, raw_audio_ms, fps=TARGET_FPS
        )
        self.assertEqual(len(aligned), len(canonical_words))
        self.assertEqual([w.word for w in aligned], canonical_words)

        for idx, wt in enumerate(aligned):
            self.assertIsInstance(wt, WordTimestamp)
            self.assertGreaterEqual(wt.start_ms, 0.0)
            self.assertLessEqual(wt.start_ms, wt.end_ms)
            self.assertLessEqual(wt.end_ms, raw_audio_ms)
            self.assertEqual(wt.start_frame, int(math.floor(wt.start_ms * 30 / 1000.0)))
            self.assertEqual(
                wt.end_frame,
                max(wt.start_frame, int(math.ceil(wt.end_ms * 30 / 1000.0))),
            )
            if idx > 0:
                self.assertGreaterEqual(wt.start_ms, aligned[idx - 1].start_ms)

        # Verify proper noun and currency bounds matched tightly
        kahneman = aligned[3]
        self.assertEqual(kahneman.word, "Kahneman")
        self.assertAlmostEqual(kahneman.start_ms, 1300.0, delta=5.0)
        self.assertAlmostEqual(kahneman.end_ms, 1740.0, delta=5.0)

        currency = aligned[5]
        self.assertEqual(currency.word, "$47,500")
        self.assertAlmostEqual(currency.start_ms, 2020.0, delta=5.0)
        self.assertAlmostEqual(currency.end_ms, 3320.0, delta=5.0)

        hyphenated = aligned[7]
        self.assertEqual(hyphenated.word, "loss-aversion")
        self.assertGreaterEqual(hyphenated.start_ms, 3550.0)
        self.assertLessEqual(hyphenated.end_ms, 4120.0)

        # Scenario 2: Empty Whisper output falls back to character-weighted linear interpolation
        fallback = align_words_to_script(script, [], raw_audio_ms, fps=TARGET_FPS)
        self.assertEqual(len(fallback), len(canonical_words))
        self.assertEqual([w.word for w in fallback], canonical_words)
        for idx, wt in enumerate(fallback):
            self.assertGreaterEqual(wt.start_ms, 0.0)
            self.assertLessEqual(wt.start_ms, wt.end_ms)
            self.assertLessEqual(wt.end_ms, raw_audio_ms)
            if idx > 0:
                self.assertGreaterEqual(wt.start_ms, fallback[idx - 1].start_ms)
        # "$47,500" must receive longer interpolated window than "In"
        self.assertGreater(
            fallback[5].end_ms - fallback[5].start_ms,
            fallback[0].end_ms - fallback[0].start_ms,
        )

        # Scenario 3: Blank script returns empty list
        self.assertEqual(align_words_to_script("   ", whisper_tokens, 1000.0), [])

    def test_per_scene_sha256_cache_resume(self) -> None:
        config = TrackBJobConfig(
            episode_slug="cache-resume-test",
            topic="Testing deterministic SHA-256 voice cache resume",
            voice_engine="kokoro",
            whisper_model="small.en",
        )
        chapter_v1 = ChapterScript(
            chapter_index=1,
            title="Behavioral Anchors",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="Anchoring biases judgment before conscious analysis begins.",
                    pause_after_ms=250,
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="Subjects spun a rigged wheel stopping at sixty-five.",
                    pause_after_ms=450,
                ),
                SceneBeat(
                    scene_id="ch01_sc03",
                    chapter_index=1,
                    narration_text="Later estimates stayed tethered to that arbitrary number.",
                    pause_after_ms=650,
                ),
            ],
        )

        tts_invocations: list[str] = []

        def mock_kokoro(text: str, out_wav: Path) -> Path:
            tts_invocations.append(text)
            return _generate_sine_wav(out_wav, 2881.1, freq_hz=400.0)

        def mock_align(text: str, wav_path: Path, raw_ms: float) -> list[WhisperToken]:
            words = text.split()
            step = raw_ms / max(1, len(words))
            return [
                WhisperToken(w, i * step, (i + 0.85) * step)
                for i, w in enumerate(words)
            ]

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            engine = TrackBVoiceEngine(
                cache=cache,
                config=config,
                models_dir=root / "models",
                kokoro_fn=mock_kokoro,
                align_fn=mock_align,
            )

            # Run 1: cold cache -> synthesizes all 3 scenes
            res1 = engine.compile_chapter_audio(chapter_v1, out_dir=root / "run1")
            self.assertEqual(res1["cache_hits"], 0)
            self.assertEqual(res1["cache_misses"], 3)
            self.assertEqual(len(tts_invocations), 3)
            self.assertEqual(res1["timeline"].cumulative_drift_ms, 0.0)

            # Edit ONLY Scene 2 narration text
            tts_invocations.clear()
            chapter_v2 = ChapterScript(
                chapter_index=1,
                title="Behavioral Anchors",
                beats=[
                    chapter_v1.beats[0],
                    SceneBeat(
                        scene_id="ch01_sc02",
                        chapter_index=1,
                        narration_text="Participants watched a calibrated wheel stop at ten.",
                        pause_after_ms=450,
                    ),
                    chapter_v1.beats[2],
                ],
            )

            res2 = engine.compile_chapter_audio(chapter_v2, out_dir=root / "run2")
            self.assertEqual(res2["cache_hits"], 2)
            self.assertEqual(res2["cache_misses"], 1)
            self.assertEqual(
                tts_invocations,
                ["Participants watched a calibrated wheel stop at ten."],
            )
            self.assertEqual(res2["timeline"].cumulative_drift_ms, 0.0)

            # Run 3: identical chapter_v2 -> 100% cache hit
            tts_invocations.clear()
            res3 = engine.compile_chapter_audio(chapter_v2, out_dir=root / "run3")
            self.assertEqual(res3["cache_hits"], 3)
            self.assertEqual(res3["cache_misses"], 0)
            self.assertEqual(tts_invocations, [])

    def test_ab_compare_mode_and_kokoro_to_edge_failover(self) -> None:
        chapter = ChapterScript(
            chapter_index=1,
            title="Authority Mechanics",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="Forty volunteers entered the Yale basement room in 1961.",
                    pause_after_ms=250,
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="Sixty-five percent administered the final 450 volt switch.",
                    pause_after_ms=650,
                ),
            ],
        )

        def mock_align(text: str, wav_path: Path, raw_ms: float) -> list[WordTimestamp]:
            return align_words_to_script(text, [], raw_ms, fps=TARGET_FPS)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # 1. Mandatory v1.2 ab_compare dual synthesis
            ab_calls: dict[str, int] = {"kokoro": 0, "edge": 0}

            def mock_kokoro(text: str, out_wav: Path) -> Path:
                ab_calls["kokoro"] += 1
                return _generate_sine_wav(out_wav, 3417.3, freq_hz=400.0)

            def mock_edge(text: str, out_wav: Path) -> Path:
                ab_calls["edge"] += 1
                return _generate_sine_wav(out_wav, 3711.9, freq_hz=480.0)

            ab_config = TrackBJobConfig(
                episode_slug="ab-compare-mvp",
                topic="Comparing Kokoro-82M vs Edge-Andrew cadence",
                voice_engine="ab_compare",
            )
            ab_engine = TrackBVoiceEngine(
                cache=ContentAddressedCache(root=root / "ab_cache"),
                config=ab_config,
                models_dir=root / "models",
                kokoro_fn=mock_kokoro,
                edge_fn=mock_edge,
                align_fn=mock_align,
            )
            ab_res = ab_engine.compile_chapter_audio(chapter, out_dir=root / "ab_out")

            self.assertEqual(ab_calls["kokoro"], 2)
            self.assertEqual(ab_calls["edge"], 2)
            self.assertTrue(ab_res["chapter_wav"].is_file())
            self.assertTrue(ab_res["envelope_path"].is_file())
            self.assertEqual(ab_res["timeline"].cumulative_drift_ms, 0.0)

            ab_dir = ab_res["ab_compare_dir"]
            self.assertIsNotNone(ab_dir)
            assert ab_dir is not None
            edge_wav = ab_dir / "edge_andrew" / "chapter_01_voice.wav"
            edge_timeline = ab_dir / "edge_andrew" / "chapter_01_timeline.json"
            report_path = ab_dir / "ab_compare_report.json"

            self.assertTrue(edge_wav.is_file())
            self.assertTrue(edge_timeline.is_file())
            self.assertTrue(report_path.is_file())

            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertEqual(report["primary"]["engine"], "kokoro")
            self.assertEqual(report["secondary"]["engine"], "edge_andrew")
            self.assertNotEqual(
                report["primary"]["duration_frames"],
                report["secondary"]["duration_frames"],
            )
            self.assertEqual(set(ab_res["engines_used"]), {"kokoro", "edge_andrew"})

            # 2. Kokoro -> Edge-Andrew transparent failover
            failover_calls: dict[str, int] = {"kokoro": 0, "edge": 0}

            def failing_kokoro(text: str, out_wav: Path) -> Path:
                failover_calls["kokoro"] += 1
                raise RuntimeError("model load failed")

            def backup_edge(text: str, out_wav: Path) -> Path:
                failover_calls["edge"] += 1
                return _generate_sine_wav(out_wav, 3155.4, freq_hz=480.0)

            ko_config = TrackBJobConfig(
                episode_slug="failover-test",
                topic="Testing transparent Kokoro to Edge-Andrew failover",
                voice_engine="kokoro",
            )
            failover_engine = TrackBVoiceEngine(
                cache=ContentAddressedCache(root=root / "failover_cache"),
                config=ko_config,
                models_dir=root / "models",
                kokoro_fn=failing_kokoro,
                edge_fn=backup_edge,
                align_fn=mock_align,
            )
            with self.assertLogs("track_b.voice_engine", level="WARNING"):
                fo_res = failover_engine.compile_chapter_audio(
                    chapter, out_dir=root / "failover_out"
                )

            self.assertEqual(failover_calls["kokoro"], 2)
            self.assertEqual(failover_calls["edge"], 2)
            self.assertEqual(fo_res["engines_used"], ["edge_andrew_fallback"])
            self.assertEqual(fo_res["timeline"].cumulative_drift_ms, 0.0)
            env_data = json.loads(fo_res["envelope_path"].read_text(encoding="utf-8"))
            self.assertEqual(len(env_data["envelope"]), fo_res["timeline"].total_frames)

    def test_cli_help_and_corrupt_wav_rejection(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        proc = subprocess.run(
            [sys.executable, "-B", "-m", "track_b.voice_engine", "--help"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        self.assertIn("--chapters-json", proc.stdout)
        self.assertIn("--out-dir", proc.stdout)
        self.assertIn("--cache-dir", proc.stdout)
        self.assertIn("--engine", proc.stdout)
        self.assertIn("--whisper-model", proc.stdout)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # 1. Missing file
            with self.assertRaises(ValueError):
                read_pcm16_mono_wav(root / "does_not_exist.wav")

            # 2. Empty 0-byte file
            empty_wav = root / "empty.wav"
            empty_wav.write_bytes(b"")
            with self.assertRaises(ValueError):
                read_pcm16_mono_wav(empty_wav)

            # 3. Corrupt garbage bytes
            corrupt_wav = root / "corrupt.wav"
            corrupt_wav.write_bytes(b"NOT_A_RIFF_WAV_HEADER_1234567890")
            with self.assertRaises(ValueError):
                read_pcm16_mono_wav(corrupt_wav)

            # 4. Valid WAV header with 0 audio frames
            zero_frames_wav = root / "zero_frames.wav"
            with wave.open(str(zero_frames_wav), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(TARGET_SAMPLE_RATE)
                wf.writeframes(b"")
            with self.assertRaises(ValueError):
                read_pcm16_mono_wav(zero_frames_wav)

            # 5. Guardrails on tail_buffer_ms and pause_after_ms
            valid_wav = _generate_sine_wav(root / "valid.wav", 500.0)
            with self.assertRaises(ValueError):
                quantize_scene_audio(
                    "sc01",
                    1,
                    valid_wav,
                    root / "q1.wav",
                    start_frame=0,
                    pause_after_ms=300,
                    word_timings=[],
                    tail_buffer_ms=119,
                )
            with self.assertRaises(ValueError):
                quantize_scene_audio(
                    "sc01",
                    1,
                    valid_wav,
                    root / "q2.wav",
                    start_frame=0,
                    pause_after_ms=150,
                    word_timings=[],
                    tail_buffer_ms=160,
                )


if __name__ == "__main__":
    unittest.main(verbosity=2)
