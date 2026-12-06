"""Unit and real-FFmpeg end-to-end tests for Track-B T6 audio mastering & preview."""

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
from unittest.mock import patch
import wave

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.audio_master import (
    PROCEDURAL_SFX_CUES,
    MasteringError,
    build_mix_filter_complex,
    concat_video_shards,
    generate_ambient_bed_wav,
    generate_micro_sfx_wav,
    generate_youtube_chapters,
    master_audio_two_pass_loudnorm,
    mix_three_layer_audio,
    mux_master_video,
    parse_loudnorm_json,
    probe_video_stream,
    resolve_ffmpeg_bins,
    stitch_master_narrator_wav,
    verify_loudness_metrics,
)
from track_b.dry_run_preview import (
    DryRunPreviewError,
    build_dry_run_preview,
    validate_ci_asset_refs,
)
from track_b.quantizer import (
    SAMPLES_PER_FRAME,
    TARGET_FPS,
    TARGET_SAMPLE_RATE,
    read_pcm16_mono_wav,
    write_pcm16_mono_wav,
)
from track_b.schemas import (
    SCHEMA_VERSION,
    PackagingKit,
    ThumbnailBlueprint,
    TrackBJobConfig,
    VisualIR,
    VisualSceneNode,
    YouTubeChapterMark,
)


def _make_speech_like_quantized_wav(
    path: Path,
    duration_frames: int,
    *,
    base_freq_hz: float = 175.0,
) -> Path:
    """Synthesize a speech-cadence modulated 48kHz mono PCM WAV aligned to 30fps frames."""
    total_samples = duration_frames * SAMPLES_PER_FRAME
    pcm = array.array("h")
    for i in range(total_samples):
        t = i / float(TARGET_SAMPLE_RATE)
        # Syllabic envelope with short breath pause near end so sidechain ducking exercises cleanly
        if t > (duration_frames / float(TARGET_FPS)) - 0.25:
            env = 0.0
        else:
            env = 0.55 + 0.45 * math.sin(2.0 * math.pi * 3.2 * t)
        wave_val = (
            0.60 * math.sin(2.0 * math.pi * base_freq_hz * t)
            + 0.28 * math.sin(2.0 * math.pi * (base_freq_hz * 2.0) * t + 0.3)
            + 0.12 * math.sin(2.0 * math.pi * (base_freq_hz * 3.0) * t + 0.7)
        )
        sample = int(round(14000.0 * env * wave_val))
        pcm.append(max(-32768, min(32767, sample)))
    write_pcm16_mono_wav(path, pcm, TARGET_SAMPLE_RATE)
    return path


def _make_packaging_kit() -> PackagingKit:
    bp = ThumbnailBlueprint(
        concept_name="High Contrast Evidence",
        focal_subject="Redacted ledger page",
        contrast_scheme="Obsidian and Crimson",
        overlay_text="THE HIDDEN COST",
    )
    return PackagingKit(
        titles=[
            "Why Compound Decisions Quietly Rule Your Life",
            "The Hidden Math Behind Daily Habits",
            "How Small Thresholds Trigger Massive Shifts",
            "What Nobody Tells You About Slow Leverage",
            "The Quiet Mechanism Driving Long-Term Outcomes",
        ],
        thumbnail_blueprints=[bp, bp, bp],
        first_5s_alignment_verdict=True,
        youtube_description=(
            "A sharp documentary breakdown of threshold effects.\n\n"
            "Chapters:\n"
            "00:00 Placeholder Old\n"
            "00:10 Placeholder Two"
        ),
        youtube_chapters=[
            YouTubeChapterMark(timestamp_mmss="00:00", start_sec=0, title="Placeholder Old"),
            YouTubeChapterMark(timestamp_mmss="00:10", start_sec=10, title="Placeholder Two"),
        ],
    )


def _make_sample_visual_ir(
    *,
    asset_refs: tuple[str | None, str | None] = ("assets/ch01_sc01.svg", "https://example.com/chart.png"),
    ch2_start_frame: int = 45,
) -> VisualIR:
    cfg = TrackBJobConfig(
        episode_slug="t6-broadcast-smoke",
        topic="How small thresholds reshape complex systems",
        target_duration_sec=90,
    )
    sc1_dur = ch2_start_frame
    sc2_dur = 45
    scenes = [
        VisualSceneNode(
            scene_id="ch01_sc01",
            chapter_index=1,
            component="ColdOpenHook",
            start_frame=0,
            duration_frames=sc1_dur,
            headline="Every threshold hides a tipping point",
            subtext="Small delays compound faster than intuition predicts.",
            data_payload={"promise_label": "30-DAY COMPOUND TRACE"},
            asset_ref=asset_refs[0],
            fallback_motif="grid_radar",
            pattern_interrupt=False,
        ),
        VisualSceneNode(
            scene_id="ch02_sc01",
            chapter_index=2,
            component="AnimatedDataChart",
            start_frame=ch2_start_frame,
            duration_frames=sc2_dur,
            headline="Nonlinear inflection curve after frame 45",
            subtext="Measured output jumps once feedback crosses threshold.",
            data_payload={
                "series": [
                    {"label": "T0", "value": 10},
                    {"label": "T1", "value": 42},
                ]
            },
            asset_ref=asset_refs[1],
            fallback_motif="compound_curve",
            pattern_interrupt=True,
        ),
    ]
    manifest = [
        {
            "chapter_index": 1,
            "title": "The Hidden Threshold",
            "start_frame": 0,
            "end_frame": ch2_start_frame,
            "duration_frames": sc1_dur,
        },
        {
            "chapter_index": 2,
            "title": "Feedback Acceleration",
            "start_frame": ch2_start_frame,
            "end_frame": ch2_start_frame + sc2_dur,
            "duration_frames": sc2_dur,
        },
    ]
    return VisualIR(
        schema_version=SCHEMA_VERSION,
        episode_slug=cfg.episode_slug,
        config=cfg,
        total_frames=ch2_start_frame + sc2_dur,
        chapter_hashes={"1": "a" * 64, "2": "b" * 64},
        scenes=scenes,
        chapters_manifest=manifest,
    )


class TestTrackBT6AudioMaster(unittest.TestCase):
    """Tests for Track-B T6 mastering, shard concat, chapters, and dry-run preview."""

    def test_1_mix_filter_graph_enforces_48k_stereo_aformat_and_sidechain(self) -> None:
        flt = build_mix_filter_complex([0, 1500, 4233])
        self.assertIn(
            "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[vox_main][vox_sc]",
            flt,
        )
        self.assertIn(
            "[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.14[mus_fmt]",
            flt,
        )
        self.assertIn(
            "[mus_fmt][vox_sc]sidechaincompress=threshold=0.025:ratio=6:attack=35:release=550:makeup=1[mus_ducked]",
            flt,
        )
        self.assertIn(
            "[2:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=0|0,volume=0.22[sfx_0]",
            flt,
        )
        self.assertIn(
            "[3:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=1500|1500,volume=0.22[sfx_1]",
            flt,
        )
        self.assertIn(
            "[4:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay=4233|4233,volume=0.22[sfx_2]",
            flt,
        )
        self.assertIn(
            "[vox_main][mus_ducked][sfx_0][sfx_1][sfx_2]"
            "amix=inputs=5:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.95[out_a]",
            flt,
        )

        # Ensure every single input stream has aformat BEFORE sidechaincompress / amix
        sc_pos = flt.index("sidechaincompress")
        amix_pos = flt.index("amix=")
        self.assertLess(flt.index("[0:a]aformat=sample_rates=48000:channel_layouts=stereo"), sc_pos)
        self.assertLess(flt.index("[1:a]aformat=sample_rates=48000:channel_layouts=stereo"), sc_pos)
        for input_idx in (2, 3, 4):
            self.assertLess(
                flt.index(f"[{input_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo"),
                amix_pos,
            )

    def test_2_two_pass_loudnorm_parser_linear_cmd_and_gate(self) -> None:
        pass1_stderr = """
[Parsed_loudnorm_0 @ 000001]
{
\t"input_i" : "-20.12",
\t"input_tp" : "-3.45",
\t"input_lra" : "6.80",
\t"input_thresh" : "-30.50",
\t"output_i" : "-14.02",
\t"output_tp" : "-1.20",
\t"output_lra" : "6.50",
\t"output_thresh" : "-24.20",
\t"normalization_type" : "linear",
\t"target_offset" : "0.10"
}
"""
        parsed = parse_loudnorm_json(pass1_stderr)
        self.assertAlmostEqual(parsed["input_i"], -20.12, places=2)
        self.assertAlmostEqual(parsed["target_offset"], 0.10, places=2)
        self.assertEqual(parsed["normalization_type"], "linear")

        # Out-of-spec loudness must be rejected by verification gate
        with self.assertRaises(MasteringError):
            verify_loudness_metrics(-11.0, -1.5)
        with self.assertRaises(MasteringError):
            verify_loudness_metrics(-14.0, -0.2)
        with self.assertRaises(MasteringError):
            verify_loudness_metrics(-14.6, -1.2)
        verify_loudness_metrics(-14.0, -1.0)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            premaster = root / "premaster.wav"
            out_wav = root / "master_audio.wav"
            _make_speech_like_quantized_wav(premaster, 30)

            pass2_stderr = """
[Parsed_loudnorm_0 @ 000002]
{
\t"input_i" : "-20.12",
\t"input_tp" : "-3.45",
\t"input_lra" : "6.80",
\t"input_thresh" : "-30.50",
\t"output_i" : "-14.01",
\t"output_tp" : "-1.12",
\t"output_lra" : "6.40",
\t"output_thresh" : "-24.10",
\t"normalization_type" : "linear",
\t"target_offset" : "0.10"
}
"""
            captured_cmds: list[list[str]] = []

            def fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
                captured_cmds.append(list(cmd))
                if len(captured_cmds) == 1:
                    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr=pass1_stderr)
                # Simulate FFmpeg writing output tmp WAV file
                Path(cmd[-1]).write_bytes(premaster.read_bytes())
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr=pass2_stderr)

            with patch("track_b.audio_master.subprocess.run", side_effect=fake_run):
                telemetry = master_audio_two_pass_loudnorm(
                    premaster, out_wav, ffmpeg_bin="ffmpeg"
                )

            self.assertEqual(len(captured_cmds), 2)
            self.assertIn("loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json", " ".join(captured_cmds[0]))
            p2_str = " ".join(captured_cmds[1])
            self.assertIn("measured_I=-20.12", p2_str)
            self.assertIn("measured_TP=-3.45", p2_str)
            self.assertIn("measured_LRA=6.80", p2_str)
            self.assertIn("measured_thresh=-30.50", p2_str)
            self.assertIn("offset=0.10", p2_str)
            self.assertIn("linear=true", p2_str)
            self.assertAlmostEqual(telemetry["integrated_lufs"], -14.01, places=2)
            self.assertAlmostEqual(telemetry["true_peak_dbtp"], -1.12, places=2)
            self.assertTrue(out_wav.is_file())

            # Mock out-of-spec Pass 2 output -> must raise MasteringError
            bad_pass2_stderr = pass2_stderr.replace('"-14.01"', '"-11.00"').replace('"-1.12"', '"-0.20"')
            captured_cmds.clear()

            def fake_bad_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
                captured_cmds.append(list(cmd))
                if len(captured_cmds) == 1:
                    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr=pass1_stderr)
                Path(cmd[-1]).write_bytes(premaster.read_bytes())
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr=bad_pass2_stderr)

            bad_out = root / "bad_master.wav"
            with patch("track_b.audio_master.subprocess.run", side_effect=fake_bad_run):
                with self.assertRaises(MasteringError):
                    master_audio_two_pass_loudnorm(premaster, bad_out, ffmpeg_bin="ffmpeg")
            self.assertFalse(bad_out.exists())

    def test_3_concat_video_shards_parity_and_normalized_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            s1 = root / "shard1.mp4"
            s2 = root / "shard2.mp4"
            s1.write_bytes(b"fake-mp4-1")
            s2.write_bytes(b"fake-mp4-2")

            matching_probe = {
                "codec_name": "h264",
                "pix_fmt": "yuv420p",
                "width": 1920,
                "height": 1080,
                "avg_frame_rate": "30/1",
                "r_frame_rate": "30/1",
                "time_base": "1/30000",
                "duration": 1.5,
                "nb_frames": 45,
            }
            mismatched_probe = dict(matching_probe, time_base="1/15360")

            executed_cmds: list[list[str]] = []

            def fake_ffmpeg(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
                executed_cmds.append(list(cmd))
                Path(cmd[-1]).write_bytes(b"concat-output")
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

            # Case A: identical shards -> fast lossless stream copy
            out_copy = root / "out_copy.mp4"
            with patch(
                "track_b.audio_master.probe_video_stream",
                side_effect=[dict(matching_probe, path=str(s1)), dict(matching_probe, path=str(s2))],
            ), patch("track_b.audio_master.subprocess.run", side_effect=fake_ffmpeg):
                res_copy = concat_video_shards(
                    [s1, s2], out_copy, ffmpeg_bin="ffmpeg", ffprobe_bin="ffprobe"
                )
            self.assertEqual(res_copy["mode"], "stream_copy")
            copy_cmd = " ".join(executed_cmds[-1])
            self.assertIn("-f concat", copy_cmd)
            self.assertIn("-c:v copy", copy_cmd)
            self.assertIn("-an", copy_cmd)

            # Case B: mismatched time_base + fallback disabled -> MasteringError
            with patch(
                "track_b.audio_master.probe_video_stream",
                side_effect=[dict(matching_probe, path=str(s1)), dict(mismatched_probe, path=str(s2))],
            ):
                with self.assertRaises(MasteringError):
                    concat_video_shards(
                        [s1, s2],
                        root / "strict_fail.mp4",
                        ffmpeg_bin="ffmpeg",
                        ffprobe_bin="ffprobe",
                        allow_normalize_fallback=False,
                    )

            # Case C: mismatched time_base + fallback enabled -> deterministic normalized re-encode
            executed_cmds.clear()
            out_norm = root / "out_norm.mp4"
            with patch(
                "track_b.audio_master.probe_video_stream",
                side_effect=[dict(matching_probe, path=str(s1)), dict(mismatched_probe, path=str(s2))],
            ), patch("track_b.audio_master.subprocess.run", side_effect=fake_ffmpeg):
                res_norm = concat_video_shards(
                    [s1, s2],
                    out_norm,
                    ffmpeg_bin="ffmpeg",
                    ffprobe_bin="ffprobe",
                    allow_normalize_fallback=True,
                )
            self.assertEqual(res_norm["mode"], "normalized_reencode")
            norm_cmd = " ".join(executed_cmds[-1])
            self.assertIn("-c:v libx264", norm_cmd)
            self.assertIn("-crf 20", norm_cmd)
            self.assertIn("-r 30", norm_cmd)
            self.assertIn("-video_track_timescale 30000", norm_cmd)
            self.assertIn("-pix_fmt yuv420p", norm_cmd)
            self.assertIn("-an", norm_cmd)

    def test_4_generate_youtube_chapters_and_packaging_update(self) -> None:
        visual_ir = _make_sample_visual_ir(ch2_start_frame=2400)  # 2400 / 30 = 80s -> 01:20
        packaging = _make_packaging_kit()

        with tempfile.TemporaryDirectory() as tmpdir:
            chapters_txt = Path(tmpdir) / "chapters.txt"
            marks, text, updated_pkg = generate_youtube_chapters(
                visual_ir, chapters_txt, packaging=packaging
            )
            self.assertEqual(len(marks), 2)
            self.assertEqual(marks[0].timestamp_mmss, "00:00")
            self.assertEqual(marks[0].start_sec, 0)
            self.assertEqual(marks[0].title, "The Hidden Threshold")
            self.assertEqual(marks[1].timestamp_mmss, "01:20")
            self.assertEqual(marks[1].start_sec, 80)
            self.assertEqual(marks[1].title, "Feedback Acceleration")

            disk_text = chapters_txt.read_text(encoding="utf-8")
            self.assertEqual(disk_text, text)
            self.assertEqual(
                disk_text.strip().splitlines(),
                ["00:00 The Hidden Threshold", "01:20 Feedback Acceleration"],
            )
            self.assertIsNotNone(updated_pkg)
            assert updated_pkg is not None
            self.assertEqual(updated_pkg.youtube_chapters, marks)
            self.assertIn("00:00 The Hidden Threshold", updated_pkg.youtube_description)
            self.assertIn("01:20 Feedback Acceleration", updated_pkg.youtube_description)
            self.assertNotIn("Placeholder Old", updated_pkg.youtube_description)

        # Verify >= 3600s formats H:MM:SS in chapters.txt while remaining valid YouTubeChapterMark
        long_ir = _make_sample_visual_ir(ch2_start_frame=109950)  # 3665s -> 1:01:05
        with tempfile.TemporaryDirectory() as tmpdir:
            long_txt = Path(tmpdir) / "long_chapters.txt"
            long_marks, long_text, long_pkg = generate_youtube_chapters(
                long_ir, long_txt, packaging=packaging
            )
            self.assertEqual(long_marks[1].start_sec, 3665)
            self.assertEqual(long_marks[1].timestamp_mmss, "61:05")
            self.assertIn("1:01:05 Feedback Acceleration", long_text)
            self.assertIsNotNone(long_pkg)

    def test_5_validate_ci_asset_refs_guard(self) -> None:
        bad_win = _make_sample_visual_ir(asset_refs=("C:/foo/bar.png", "assets/ch01_sc01.svg"))
        errs_win = validate_ci_asset_refs(bad_win)
        self.assertEqual(len(errs_win), 1)
        self.assertIn("C:/foo/bar.png", errs_win[0])

        bad_posix = _make_sample_visual_ir(asset_refs=("/home/runner/a.svg", "https://cdn.test/img.png"))
        errs_posix = validate_ci_asset_refs(bad_posix)
        self.assertEqual(len(errs_posix), 1)
        self.assertIn("/home/runner/a.svg", errs_posix[0])

        bad_uri = _make_sample_visual_ir(asset_refs=("file:///tmp/x.png", r"D:\assets\y.jpg"))
        self.assertEqual(len(validate_ci_asset_refs(bad_uri)), 2)

        good_ir = _make_sample_visual_ir(
            asset_refs=("assets/ch01_sc01.svg", "https://images.unsplash.com/photo-123")
        )
        self.assertEqual(validate_ci_asset_refs(good_ir), [])

        data_ir = _make_sample_visual_ir(asset_refs=("data:image/svg+xml;base64,AAAA", None))
        self.assertEqual(validate_ci_asset_refs(data_ir), [])

        with tempfile.TemporaryDirectory() as tmpdir:
            wav = Path(tmpdir) / "audio.wav"
            _make_speech_like_quantized_wav(wav, 30)
            with self.assertRaises(DryRunPreviewError):
                build_dry_run_preview(bad_win, wav, Path(tmpdir) / "preview.mp4", ffmpeg_bin="ffmpeg")

    def test_procedural_audio_and_quantized_stitch_helpers(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            for cue in PROCEDURAL_SFX_CUES:
                sfx_path = generate_micro_sfx_wav(cue, root / f"{cue}.wav")
                samples, sr = read_pcm16_mono_wav(sfx_path)
                self.assertEqual(sr, TARGET_SAMPLE_RATE)
                dur_ms = len(samples) * 1000.0 / sr
                self.assertGreaterEqual(dur_ms, 120.0)
                self.assertLessEqual(dur_ms, 350.0)
                peak = max(abs(s) for s in samples)
                # -14 dBFS ~= 6538; strictly non-clipping
                self.assertLessEqual(peak, 6600)

            bed_path = generate_ambient_bed_wav(root / "bed.wav", duration_sec=2.0, channels=2)
            with wave.open(str(bed_path), "rb") as wf:
                self.assertEqual(wf.getframerate(), TARGET_SAMPLE_RATE)
                self.assertEqual(wf.getnchannels(), 2)
                self.assertEqual(wf.getsampwidth(), 2)

            bad_wav = root / "unquantized.wav"
            write_pcm16_mono_wav(bad_wav, array.array("h", [100] * 1700), TARGET_SAMPLE_RATE)
            with self.assertRaises(MasteringError):
                stitch_master_narrator_wav([bad_wav], root / "out.wav")

            # Verify binary resolver checks env override and fails cleanly when absent
            with patch.dict(os.environ, {"FFMPEG_BIN": "", "FFPROBE_BIN": ""}, clear=False):
                with patch("track_b.audio_master.shutil.which", return_value=None):
                    with self.assertRaises(MasteringError):
                        resolve_ffmpeg_bins(repo_root=root)

    def test_6_real_ffmpeg_end_to_end_mastering_concat_mux_preview(self) -> None:
        try:
            ffmpeg_bin, ffprobe_bin = resolve_ffmpeg_bins()
        except MasteringError as exc:
            self.skipTest(f"FFmpeg/FFprobe unavailable for real integration test: {exc}")
            return

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # 1. Create 2 silent 1.5s (45 frames @ 30fps) 1920x1080 H.264 shards with identical timescale
            shard1 = root / "shard_01.mp4"
            shard2 = root / "shard_02.mp4"
            for shard_path, color in ((shard1, "0x0B0F17"), (shard2, "0x151D2E")):
                cmd = [
                    ffmpeg_bin,
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    f"color=c={color}:s=1920x1080:r=30:d=1.5",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-crf",
                    "23",
                    "-pix_fmt",
                    "yuv420p",
                    "-r",
                    "30",
                    "-video_track_timescale",
                    "30000",
                    "-an",
                    str(shard_path),
                ]
                proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
                self.assertEqual(proc.returncode, 0, msg=proc.stderr)

            # 2. Synthesize 2 quantized 48kHz mono narrator WAVs (each 45 frames = 1.5s, total 3.0s = 90 frames)
            ch1_wav = _make_speech_like_quantized_wav(root / "ch01_voice.wav", 45, base_freq_hz=165.0)
            ch2_wav = _make_speech_like_quantized_wav(root / "ch02_voice.wav", 45, base_freq_hz=210.0)
            narrator_wav = root / "master_narrator.wav"
            stitch_info = stitch_master_narrator_wav([ch1_wav, ch2_wav], narrator_wav)
            self.assertEqual(stitch_info["total_samples"], 90 * SAMPLES_PER_FRAME)
            self.assertEqual(stitch_info["cumulative_drift_ms"], 0.0)

            # 3. Synthesize 1 procedural SFX + 1 ambient bed, then run 3-layer mix + 2-pass loudnorm
            sfx_wav = generate_micro_sfx_wav("data_ping", root / "sfx_ping.wav")
            bed_wav = generate_ambient_bed_wav(root / "ambient_bed.wav", duration_sec=2.5)
            premaster_wav = root / "premaster.wav"
            mix_info = mix_three_layer_audio(
                narrator_wav,
                premaster_wav,
                ffmpeg_bin,
                music_bed_wav=bed_wav,
                sfx_events=[(sfx_wav, 1500)],
                narrator_duration_sec=stitch_info["duration_sec"],
            )
            self.assertTrue(Path(mix_info["premaster_wav"]).is_file())

            master_wav = root / "master_audio.wav"
            master_m4a = root / "master_audio.m4a"
            loudness = master_audio_two_pass_loudnorm(
                premaster_wav,
                master_wav,
                ffmpeg_bin,
                out_m4a=master_m4a,
            )
            lufs = float(loudness["integrated_lufs"])
            tp_db = float(loudness["true_peak_dbtp"])
            self.assertGreaterEqual(lufs, -14.5)
            self.assertLessEqual(lufs, -13.5)
            self.assertLessEqual(tp_db, -1.0)
            self.assertTrue(master_wav.is_file())
            self.assertTrue(master_m4a.is_file())

            # 4. Concat shards (verifying fast lossless stream_copy) + final MP4 mux
            concat_mp4 = root / "concat_silent.mp4"
            concat_res = concat_video_shards(
                [shard1, shard2], concat_mp4, ffmpeg_bin, ffprobe_bin
            )
            self.assertEqual(concat_res["mode"], "stream_copy")

            final_mp4 = root / "final_master.mp4"
            mux_res = mux_master_video(
                concat_mp4, master_wav, final_mp4, ffmpeg_bin, ffprobe_bin
            )
            self.assertGreater(mux_res["size_bytes"], 0)
            self.assertLessEqual(mux_res["av_delta_ms"], 60.0)
            final_probe = probe_video_stream(final_mp4, ffprobe_bin)
            self.assertEqual(final_probe["width"], 1920)
            self.assertEqual(final_probe["height"], 1080)

            # 5. Chapters + low-res 640x360@10fps dry-run preview
            visual_ir = _make_sample_visual_ir(
                asset_refs=("assets/ch01_sc01.svg", None),
                ch2_start_frame=45,
            )
            marks, _, updated_pkg = generate_youtube_chapters(
                visual_ir, root / "chapters.txt", packaging=_make_packaging_kit()
            )
            self.assertEqual([m.start_sec for m in marks], [0, 2])
            self.assertIsNotNone(updated_pkg)

            preview_mp4 = root / "dry_run_preview.mp4"
            preview_res = build_dry_run_preview(
                visual_ir,
                master_wav,
                preview_mp4,
                ffmpeg_bin=ffmpeg_bin,
            )
            self.assertGreater(preview_res["size_bytes"], 0)
            preview_probe = probe_video_stream(preview_mp4, ffprobe_bin)
            self.assertEqual(preview_probe["width"], 640)
            self.assertEqual(preview_probe["height"], 360)
            self.assertAlmostEqual(float(preview_probe["fps"]), 10.0, places=2)

            print(
                f"\n[T6 REAL FFMPEG E2E] LUFS={lufs:.2f} | TruePeak={tp_db:.2f} dBTP | "
                f"AVDelta={mux_res['av_delta_ms']:.2f}ms | Concat={concat_res['mode']} | "
                f"Preview={preview_probe['width']}x{preview_probe['height']}@{preview_probe['fps']}fps",
                flush=True,
            )

            # 6. Also verify normalized_reencode fallback against real FFmpeg when time_base differs
            shard_mismatch = root / "shard_mismatch.mp4"
            mismatch_cmd = [
                ffmpeg_bin,
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=0x111827:s=1280x720:r=24:d=0.5",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-video_track_timescale",
                "12288",
                "-an",
                str(shard_mismatch),
            ]
            m_proc = subprocess.run(mismatch_cmd, capture_output=True, text=True, check=False)
            self.assertEqual(m_proc.returncode, 0, msg=m_proc.stderr)
            norm_out = root / "concat_normalized.mp4"
            norm_res = concat_video_shards(
                [shard1, shard_mismatch],
                norm_out,
                ffmpeg_bin,
                ffprobe_bin,
                allow_normalize_fallback=True,
            )
            self.assertEqual(norm_res["mode"], "normalized_reencode")
            norm_probe = probe_video_stream(norm_out, ffprobe_bin)
            self.assertEqual(norm_probe["width"], 1920)
            self.assertEqual(norm_probe["height"], 1080)
            self.assertAlmostEqual(float(norm_probe["fps"]), 30.0, places=2)
            self.assertEqual(norm_probe["time_base"], "1/30000")

    def test_7_cli_help_exit_zero(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        env = dict(os.environ)
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        for module in ("track_b.audio_master", "track_b.dry_run_preview"):
            with self.subTest(module=module):
                proc = subprocess.run(
                    [sys.executable, "-B", "-m", module, "--help"],
                    cwd=str(repo_root),
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(proc.returncode, 0, msg=proc.stderr)
                self.assertIn("usage:", proc.stdout.lower())


if __name__ == "__main__":
    unittest.main(verbosity=2)
