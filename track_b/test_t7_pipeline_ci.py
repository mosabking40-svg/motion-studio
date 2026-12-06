"""100% offline stdlib unittest suite for Track-B T7 pipeline CLI and CI workflows."""

from __future__ import annotations

import array
import io
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request
import yaml

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.audio_master import MasteringError, resolve_ffmpeg_bins
from track_b.cache import ContentAddressedCache
from track_b.dry_run_preview import validate_ci_asset_refs
from track_b.llm_client import TrackBLLMClient
from track_b.pipeline_cli import (
    main as cli_main,
    master_episode,
    patch_track_b_episode_status,
    prepare_episode,
    prune_local_cache,
    validate_episode_slug,
)
from track_b.quantizer import SAMPLES_PER_FRAME, TARGET_FPS, TARGET_SAMPLE_RATE, write_pcm16_mono_wav
from track_b.schemas import ChapterScript, NarrativeAST, SceneBeat, TrackBJobConfig, VisualIR
from track_b.script_engine import (
    _CRITIC_SYSTEM_PROMPT,
    _DRAFT_SYSTEM_PROMPT,
    _build_critic_prompt,
    _build_draft_prompt,
)
from track_b.vault_reader import ProviderCredential
from track_b.voice_engine import TrackBVoiceEngine, VoiceSynthesisError

REPO_ROOT = Path(__file__).resolve().parent.parent
RENDER_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "track-b-render.yml"
CLEANUP_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "track-b-cleanup.yml"


def _make_speech_wav(path: Path, duration_frames: int, *, freq_hz: float = 180.0) -> Path:
    total_samples = duration_frames * SAMPLES_PER_FRAME
    pcm = array.array("h")
    for i in range(total_samples):
        t = i / float(TARGET_SAMPLE_RATE)
        env = 0.55 + 0.40 * math.sin(2.0 * math.pi * 3.1 * t)
        val = 0.65 * math.sin(2.0 * math.pi * freq_hz * t) + 0.25 * math.sin(
            2.0 * math.pi * (freq_hz * 2.0) * t
        )
        pcm.append(max(-32768, min(32767, int(round(13500.0 * env * val)))))
    write_pcm16_mono_wav(path, pcm, TARGET_SAMPLE_RATE)
    return path


def _gemini_response(payload: dict[str, object]) -> tuple[int, dict[str, str], str]:
    body = json.dumps(
        {
            "candidates": [
                {
                    "content": {
                        "parts": [{"text": json.dumps(payload, ensure_ascii=False)}]
                    }
                }
            ],
            "usageMetadata": {"totalTokenCount": 350},
        }
    )
    return (200, {}, body)


def _extract_job_blocks(workflow_text: str) -> dict[str, str]:
    lines = workflow_text.splitlines()
    jobs_start: int | None = None
    for idx, line in enumerate(lines):
        if re.match(r"^jobs:\s*(?:#.*)?$", line):
            jobs_start = idx + 1
            break
    if jobs_start is None:
        return {}

    job_headers: list[tuple[int, str]] = []
    for idx in range(jobs_start, len(lines)):
        line = lines[idx]
        if line and not line.startswith(" ") and not line.lstrip().startswith("#"):
            break
        m = re.match(r"^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$", line)
        if m:
            job_headers.append((idx, m.group(1)))

    blocks: dict[str, str] = {}
    for pos, (start_idx, name) in enumerate(job_headers):
        end_idx = job_headers[pos + 1][0] if pos + 1 < len(job_headers) else len(lines)
        blocks[name] = "\n".join(lines[start_idx:end_idx])
    return blocks


def _extract_run_blocks(yaml_text: str) -> list[str]:
    """Collect every shell line inside YAML `run:` steps without external YAML parsers."""
    lines = yaml_text.splitlines()
    collected: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        m = re.match(r"^(\s*)(?:-\s+)?run:\s*(.*)$", line)
        if not m:
            i += 1
            continue
        base_indent = len(m.group(1))
        inline_val = m.group(2).strip()
        if inline_val and not inline_val.startswith(("|", ">")):
            collected.append(inline_val)
            i += 1
            continue
        i += 1
        while i < len(lines):
            cur = lines[i]
            if not cur.strip():
                i += 1
                continue
            cur_indent = len(cur) - len(cur.lstrip(" "))
            if cur_indent <= base_indent:
                break
            collected.append(cur)
            i += 1
    return collected


class _FakeMediaResolver:
    """Offline deterministic SVG media resolver for T7 end-to-end orchestration tests."""

    def __init__(self, assets_dir: Path) -> None:
        self.assets_dir = assets_dir
        self.assets_dir.mkdir(parents=True, exist_ok=True)

    def resolve_scene_asset(
        self,
        *,
        scene_id: str,
        query: str | None,
        component: str,
        fallback_motif: str,
        book_title: str | None = None,
        book_author: str | None = None,
    ) -> dict[str, object]:
        svg_path = self.assets_dir / f"{scene_id}.svg"
        svg_path.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" '
            'viewBox="0 0 1920 1080"><rect width="1920" height="1080" fill="#0B0F17"/></svg>\n',
            encoding="utf-8",
        )
        return {"asset_ref": str(svg_path), "source": "procedural_fallback"}


class TestTrackBT7PipelineCI(unittest.TestCase):
    """Offline tests covering pipeline_cli orchestration, security, and CI workflows."""

    def test_prepare_to_master_end_to_end_offline(self) -> None:
        slug = "loss-aversion-ci-smoke"
        topic = "Why losing $100 hurts twice as much as winning $100"

        ast_payload = {
            "first_5s_promise_hook": "Losing one hundred dollars triggers twice the sting of gaining it.",
            "hook_0_to_30s": "In 1979, two psychologists overturned classical economics with a coin-flip test.",
            "target_wpm": 155,
            "chapters": [
                {
                    "chapter_index": 1,
                    "title": "The Reference Trap",
                    "re_hook_open_loop": "Why do identical odds flip human choices?",
                    "estimated_words": 80,
                    "key_claims": ["Losses feel roughly twice as painful as equal gains."],
                },
                {
                    "chapter_index": 2,
                    "title": "Prospect Curve Proof",
                    "re_hook_open_loop": "How can framing invert risk appetite?",
                    "estimated_words": 80,
                    "key_claims": ["Kahneman and Tversky mapped the asymmetric value curve in 1979."],
                },
            ],
        }
        ch1_script = {
            "chapter_index": 1,
            "title": "The Reference Trap",
            "beats": [
                {
                    "scene_id": "ch01_sc01",
                    "chapter_index": 1,
                    "narration_text": "Offer someone a fair coin flip for one hundred dollars and most refuse.",
                    "pause_after_ms": 250,
                    "sfx_cue": "subtle_riser",
                    "claims_grounded": ["Most people reject symmetric 50-50 coin bets"],
                    "unverified_claims": [],
                },
                {
                    "scene_id": "ch01_sc02",
                    "chapter_index": 1,
                    "narration_text": "Pain drops twice as steeply below zero as pleasure rises above it.",
                    "pause_after_ms": 450,
                    "sfx_cue": "click",
                    "claims_grounded": ["Value curve slope is ~2x steeper for losses"],
                    "unverified_claims": [],
                },
                {
                    "scene_id": "ch01_sc03",
                    "chapter_index": 1,
                    "narration_text": "Kahneman and Tversky documented this asymmetry in Thinking, Fast and Slow.",
                    "pause_after_ms": 650,
                    "sfx_cue": "impact",
                    "claims_grounded": ["Kahneman 2011 Thinking, Fast and Slow"],
                    "unverified_claims": [],
                },
            ],
        }
        ch2_script = {
            "chapter_index": 2,
            "title": "Prospect Curve Proof",
            "beats": [
                {
                    "scene_id": "ch02_sc01",
                    "chapter_index": 2,
                    "narration_text": "Switch the same odds from gain frame to loss frame and risk appetite flips.",
                    "pause_after_ms": 300,
                    "sfx_cue": "whoosh",
                    "claims_grounded": ["Framing reverses risk-seeking vs risk-averse choices"],
                    "unverified_claims": [],
                },
                {
                    "scene_id": "ch02_sc02",
                    "chapter_index": 2,
                    "narration_text": "Losses loom larger than equivalent gains across lab and market data.",
                    "pause_after_ms": 500,
                    "sfx_cue": "chime",
                    "claims_grounded": ["Econometrica 1979 Prospect Theory"],
                    "unverified_claims": [],
                },
                {
                    "scene_id": "ch02_sc03",
                    "chapter_index": 2,
                    "narration_text": "Always measure total wealth rather than isolated daily swings.",
                    "pause_after_ms": 650,
                    "sfx_cue": "ambient_swell",
                    "claims_grounded": ["Broad framing mitigates myopic loss aversion"],
                    "unverified_claims": [],
                },
            ],
        }
        pkg_payload = {
            "titles": [
                "Why Losing $100 Hurts Twice as Much",
                "The Hidden Brain Bug Behind Risk",
                "How Framing Flips Every Decision You Make",
                "What Kahneman Proved With One Coin Flip",
                "The 2-to-1 Asymmetry Controlling Markets",
            ],
            "thumbnail_blueprints": [
                {
                    "concept_name": "Asymmetric Loss Curve",
                    "focal_subject": "Steep crimson curve below zero reference line",
                    "contrast_scheme": "Obsidian slate with crimson and gold",
                    "overlay_text": "2X LOSS PAIN",
                },
                {
                    "concept_name": "Coin Flip Paradox",
                    "focal_subject": "Metallic coin balanced on threshold line",
                    "contrast_scheme": "Midnight blue with amber highlight",
                    "overlay_text": "WHY YOU REFUSE",
                },
                {
                    "concept_name": "Zero Reference Line",
                    "focal_subject": "Split bar comparison +$100 vs -$100",
                    "contrast_scheme": "Charcoal and high-contrast ivory",
                    "overlay_text": "THE $100 TRAP",
                },
            ],
            "first_5s_alignment_verdict": True,
            "youtube_description": "Prospect theory explains why losses sting twice as hard as gains.",
            "youtube_chapters": [
                {"timestamp_mmss": "00:00", "start_sec": 0, "title": "The Reference Trap"},
                {"timestamp_mmss": "00:05", "start_sec": 5, "title": "Prospect Curve Proof"},
            ],
        }
        vis_ch1 = {
            "chapter_index": 1,
            "scenes": [
                {
                    "scene_id": "ch01_sc01",
                    "component": "ColdOpenHook",
                    "headline": "Why $100 Losses Sting Twice",
                    "subtext": "Most reject an even coin flip.",
                    "data_payload": {"promise_label": "2:1 Loss Asymmetry"},
                    "media_query": "coin flip studio",
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": "ch01_sc02",
                    "component": "AnimatedDataChart",
                    "headline": "Value Drops Twice Below Zero",
                    "subtext": "Utility curve bends sharply on loss.",
                    "data_payload": {
                        "series": [
                            {"label": "-$100", "value": -200},
                            {"label": "$0", "value": 0},
                            {"label": "+$100", "value": 100},
                        ]
                    },
                    "fallback_motif": "compound_curve",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": "ch01_sc03",
                    "component": "BookCitationCard",
                    "headline": "Thinking, Fast and Slow",
                    "subtext": "Kahneman mapped decision weights.",
                    "data_payload": {
                        "book_title": "Thinking, Fast and Slow",
                        "author": "Daniel Kahneman",
                    },
                    "book_title": "Thinking, Fast and Slow",
                    "book_author": "Daniel Kahneman",
                    "fallback_motif": "book_emblem",
                    "pattern_interrupt": True,
                },
            ],
        }
        vis_ch2 = {
            "chapter_index": 2,
            "scenes": [
                {
                    "scene_id": "ch02_sc01",
                    "component": "SplitComparison",
                    "headline": "Gain Frame vs Loss Frame",
                    "subtext": "Identical odds flip choices.",
                    "data_payload": {
                        "left_title": "Gain Frame",
                        "right_title": "Loss Frame",
                        "left_points": ["+$100 sure", "Risk averse"],
                        "right_points": ["-$100 sure", "Risk seeking"],
                    },
                    "fallback_motif": "balance_scale",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": "ch02_sc02",
                    "component": "KineticQuoteReveal",
                    "headline": "Losses Loom Larger",
                    "subtext": "Prospect Theory, Econometrica 1979",
                    "data_payload": {
                        "quote_text": "Losses loom larger than gains.",
                        "emphasis_words": ["Losses", "larger"],
                    },
                    "fallback_motif": "dossier_frame",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": "ch02_sc03",
                    "component": "ColdOpenHook",
                    "headline": "Broaden the Reference Frame",
                    "subtext": "Evaluate portfolios, not flips.",
                    "data_payload": {"promise_label": "Broad Framing"},
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                },
            ],
        }

        # Ordered LLM responses: AST, ch1 draft, ch1 critic, ch2 draft, ch2 critic, packaging, vis ch1, vis ch2
        responses = [
            _gemini_response(ast_payload),
            _gemini_response(ch1_script),
            _gemini_response(ch1_script),
            _gemini_response(ch2_script),
            _gemini_response(ch2_script),
            _gemini_response(pkg_payload),
            _gemini_response(vis_ch1),
            _gemini_response(vis_ch2),
        ]
        call_iter = iter(responses)

        fake_creds = [
            ProviderCredential(
                provider="gemini",
                label="test_gemini",
                api_key="test-fake-gemini-key-xyz",
                priority=10,
            )
        ]
        llm = TrackBLLMClient(
            credentials=fake_creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _s: None,
            transport_fn=lambda _req, _timeout=None: next(call_iter),
        )

        def fake_tts_kokoro(text: str, out_wav: Path) -> Path:
            # 45 frames (1.5s) speech -> with pause+tail lands cleanly inside 45..360 frames
            return _make_speech_wav(out_wav, 45, freq_hz=170.0)

        def fake_tts_edge(text: str, out_wav: Path) -> Path:
            return _make_speech_wav(out_wav, 45, freq_hz=210.0)

        def fake_align(wav_path: Path, text: str, raw_ms: float) -> list[dict[str, object]]:
            words = [w for w in text.split() if w]
            step_ms = raw_ms / max(1, len(words))
            out: list[dict[str, object]] = []
            for idx, w in enumerate(words):
                s_ms = idx * step_ms
                e_ms = (idx + 1) * step_ms
                s_f = int(s_ms * 30.0 / 1000.0)
                e_f = max(s_f, int(e_ms * 30.0 / 1000.0))
                out.append(
                    {
                        "word": w,
                        "start_ms": round(s_ms, 2),
                        "end_ms": round(e_ms, 2),
                        "start_frame": s_f,
                        "end_frame": e_f,
                    }
                )
            return out

        has_real_ffmpeg = True
        try:
            ffmpeg_bin, ffprobe_bin = resolve_ffmpeg_bins()
        except MasteringError:
            has_real_ffmpeg = False
            ffmpeg_bin = "ffmpeg"
            ffprobe_bin = "ffprobe"

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            prep_dir = root / "handoff"
            cache_dir = root / "cache"
            shards_dir = root / "shards"
            master_dir = root / "master_out"
            gh_output = root / "github_output.txt"
            shards_dir.mkdir(parents=True, exist_ok=True)

            # Seed protected model entry to verify prune_shards preserves models/
            cache = ContentAddressedCache(root=cache_dir)
            model_marker = root / "model_weights.bin"
            model_marker.write_bytes(b"kokoro-model-data")
            cache.put_file("track-b-models-linux-py3.11-v1", model_marker, namespace="models")

            resolver = _FakeMediaResolver(prep_dir / "assets")
            mask_stream = io.StringIO()

            if has_real_ffmpeg:
                prep_res = prepare_episode(
                    topic=topic,
                    episode_slug=slug,
                    target_duration_sec=105,
                    voice_engine="ab_compare",
                    whisper_model="small.en",
                    dry_run_only=False,
                    episode_id="",
                    out_dir=prep_dir,
                    cache_dir=cache_dir,
                    github_output_path=gh_output,
                    credentials=fake_creds,
                    llm_client=llm,
                    kokoro_fn=fake_tts_kokoro,
                    edge_fn=fake_tts_edge,
                    align_fn=fake_align,
                    media_resolver=resolver,
                    ffmpeg_bin=ffmpeg_bin,
                    mask_stream=mask_stream,
                )
            else:
                def fake_preview_run(cmd: list[str], **_kw: object) -> subprocess.CompletedProcess[str]:
                    Path(cmd[-1]).write_bytes(b"fake-preview-mp4")
                    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

                with patch("track_b.dry_run_preview.subprocess.run", side_effect=fake_preview_run):
                    prep_res = prepare_episode(
                        topic=topic,
                        episode_slug=slug,
                        target_duration_sec=105,
                        voice_engine="ab_compare",
                        whisper_model="small.en",
                        dry_run_only=False,
                        episode_id="",
                        out_dir=prep_dir,
                        cache_dir=cache_dir,
                        github_output_path=gh_output,
                        credentials=fake_creds,
                        llm_client=llm,
                        kokoro_fn=fake_tts_kokoro,
                        edge_fn=fake_tts_edge,
                        align_fn=fake_align,
                        media_resolver=resolver,
                        ffmpeg_bin=ffmpeg_bin,
                        mask_stream=mask_stream,
                    )

            # Verify prepare artifacts
            matrix_path = prep_dir / "matrix_plan.json"
            visual_ir_path = prep_dir / "visual_ir.json"
            pkg_path = prep_dir / "packaging_kit.json"
            summary_path = prep_dir / "prepare_summary.json"
            preview_path = prep_dir / "dry_run_preview.mp4"

            for required_path in (matrix_path, visual_ir_path, pkg_path, summary_path, preview_path, gh_output):
                self.assertTrue(required_path.is_file(), f"Missing {required_path}")
                self.assertGreater(required_path.stat().st_size, 0)

            visual_ir = VisualIR.model_validate_json(visual_ir_path.read_text(encoding="utf-8"))
            self.assertEqual(validate_ci_asset_refs(visual_ir), [])
            for scene in visual_ir.scenes:
                if scene.asset_ref:
                    self.assertTrue(scene.asset_ref.startswith("assets/"), scene.asset_ref)

            matrix_plan = json.loads(matrix_path.read_text(encoding="utf-8"))
            self.assertEqual(len(matrix_plan), 2)
            self.assertEqual([m["chapter_index"] for m in matrix_plan], [1, 2])
            for item in matrix_plan:
                self.assertEqual(
                    set(item.keys()),
                    {
                        "chapter_index",
                        "shard_cache_key",
                        "start_frame",
                        "duration_frames",
                        "envelope_relpath",
                    },
                )
                self.assertTrue(item["shard_cache_key"].startswith("track-b-shard-"))
                self.assertTrue((prep_dir / item["envelope_relpath"]).is_file())

            gh_lines = dict(
                line.split("=", 1)
                for line in gh_output.read_text(encoding="utf-8").splitlines()
                if "=" in line
            )
            self.assertEqual(gh_lines["episode_slug"], slug)
            self.assertEqual(gh_lines["dry_run_only"], "false")
            self.assertEqual(gh_lines["shard_count"], "2")
            self.assertEqual(int(gh_lines["total_frames"]), visual_ir.total_frames)
            raw_matrix_line = gh_lines["matrix_json"]
            self.assertNotIn("\n", raw_matrix_line)
            self.assertNotIn("\r", raw_matrix_line)
            self.assertEqual(
                raw_matrix_line,
                json.dumps(matrix_plan, separators=(",", ":"), ensure_ascii=False),
            )
            self.assertEqual(json.loads(raw_matrix_line), matrix_plan)

            # Verify ab_compare WAVs exist from prepare
            self.assertTrue((prep_dir / "ab_compare" / "edge_andrew" / "chapter_01_voice.wav").is_file())
            self.assertTrue((prep_dir / "ab_compare" / "edge_andrew" / "chapter_02_voice.wav").is_file())

            # Protected models namespace must survive prune
            self.assertIsNotNone(cache.get_file("track-b-models-linux-py3.11-v1", namespace="models"))
            prune_res = prune_local_cache(cache_dir=cache_dir, max_total_bytes=1_500_000_000, max_age_days=7)
            self.assertIn("remaining_bytes", prune_res)
            self.assertIsNotNone(cache.get_file("track-b-models-linux-py3.11-v1", namespace="models"))

            # Synthesize 2 tiny shards matching exact chapter frame durations
            if has_real_ffmpeg:
                for entry in matrix_plan:
                    ch_idx = int(entry["chapter_index"])
                    dur_sec = int(entry["duration_frames"]) / 30.0
                    shard_mp4 = shards_dir / f"shard_{ch_idx:02d}.mp4"
                    color = "0x0B0F17" if ch_idx == 1 else "0x151D2E"
                    proc = subprocess.run(
                        [
                            ffmpeg_bin,
                            "-y",
                            "-f",
                            "lavfi",
                            "-i",
                            f"color=c={color}:s=1920x1080:r=30:d={dur_sec:.6f}",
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
                            str(shard_mp4),
                        ],
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    self.assertEqual(proc.returncode, 0, msg=proc.stderr)

                master_res = master_episode(
                    workspace_dir=prep_dir,
                    shards_dir=shards_dir,
                    out_dir=master_dir,
                    dry_run_only=False,
                    ffmpeg_bin=ffmpeg_bin,
                    ffprobe_bin=ffprobe_bin,
                )
            else:
                for entry in matrix_plan:
                    ch_idx = int(entry["chapter_index"])
                    (shards_dir / f"shard_{ch_idx:02d}.mp4").write_bytes(b"fake-shard-mp4")

                total_dur = visual_ir.total_frames / 30.0
                mock_probe = {
                    "streams": [
                        {
                            "codec_type": "video",
                            "codec_name": "h264",
                            "pix_fmt": "yuv420p",
                            "width": 1920,
                            "height": 1080,
                            "avg_frame_rate": "30/1",
                            "r_frame_rate": "30/1",
                            "time_base": "1/30000",
                            "duration": f"{total_dur:.6f}",
                            "nb_frames": str(visual_ir.total_frames),
                        },
                        {
                            "codec_type": "audio",
                            "codec_name": "aac",
                            "duration": f"{total_dur:.6f}",
                        },
                    ],
                    "format": {"duration": f"{total_dur:.6f}", "size": "4096"},
                }
                loudnorm_stderr = json.dumps(
                    {
                        "input_i": "-21.00",
                        "input_tp": "-3.50",
                        "input_lra": "6.00",
                        "input_thresh": "-31.00",
                        "output_i": "-14.00",
                        "output_tp": "-1.20",
                        "output_lra": "6.00",
                        "output_thresh": "-24.00",
                        "normalization_type": "linear",
                        "target_offset": "0.10",
                    }
                )

                def fake_master_subproc(cmd: list[str], **_kw: object) -> subprocess.CompletedProcess[str]:
                    exe = Path(cmd[0]).name.lower()
                    if "ffprobe" in exe:
                        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(mock_probe), stderr="")
                    if cmd[-1] != "-":
                        Path(cmd[-1]).write_bytes(b"mock-ffmpeg-output")
                    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr=loudnorm_stderr)

                with patch("track_b.audio_master.subprocess.run", side_effect=fake_master_subproc):
                    master_res = master_episode(
                        workspace_dir=prep_dir,
                        shards_dir=shards_dir,
                        out_dir=master_dir,
                        dry_run_only=False,
                        ffmpeg_bin="ffmpeg",
                        ffprobe_bin="ffprobe",
                    )

            final_mp4 = master_dir / f"{slug}.mp4"
            chapters_txt = master_dir / "chapters.txt"
            manifest_path = master_dir / "master_manifest.json"
            ab_kokoro = master_dir / "ab_compare_kokoro.wav"
            ab_edge = master_dir / "ab_compare_edge_andrew.wav"

            for artifact in (final_mp4, chapters_txt, manifest_path, ab_kokoro, ab_edge):
                self.assertTrue(artifact.is_file(), f"Missing master output: {artifact}")
                self.assertGreater(artifact.stat().st_size, 0)

            self.assertTrue(chapters_txt.read_text(encoding="utf-8").startswith("00:00 "))
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["episode_slug"], slug)
            self.assertEqual(manifest["chapter_count"], 2)
            self.assertGreater(manifest["file_size_bytes"], 0)
            self.assertRegex(manifest["sha256"], r"^[a-f0-9]{64}$")
            self.assertGreaterEqual(manifest["integrated_lufs"], -14.5)
            self.assertLessEqual(manifest["integrated_lufs"], -13.5)
            self.assertLessEqual(manifest["true_peak_dbtp"], -1.0)
            self.assertLessEqual(manifest["av_delta_ms"], 60.0)
            self.assertEqual(master_res["episode_slug"], slug)
            self.assertEqual(prep_res["episode_slug"], slug)

    def test_slug_validation_and_graceful_supabase_patch(self) -> None:
        invalid_slugs = [
            "foo; rm -rf",
            "../bad",
            "UPPER",
            "-leading",
            "trailing-",
            "double--dash",
            "",
            "a",
            "good-slug\nwhoami",
        ]
        for bad in invalid_slugs:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    validate_episode_slug(bad)

        self.assertEqual(validate_episode_slug("valid-slug-01"), "valid-slug-01")

        with tempfile.TemporaryDirectory() as tmpdir:
            with self.assertRaises(ValueError):
                prepare_episode(
                    topic="Valid topic",
                    episode_slug="../bad",
                    out_dir=Path(tmpdir) / "out",
                )

        # Graceful HTTP 404 + 400 + URLError handling with secret scrubbing
        fake_service_key = "sb_secret_token_should_never_leak_98765"
        fake_url = "https://example.supabase.co"

        def raise_404(req: urllib.request.Request, timeout: float = 15.0) -> object:
            self.assertEqual(timeout, 15.0)
            self.assertEqual(req.get_method(), "PATCH")
            raise urllib.error.HTTPError(
                url=req.full_url,
                code=404,
                msg=f"Not Found apikey={fake_service_key}",
                hdrs=None,  # type: ignore[arg-type]
                fp=io.BytesIO(
                    f'{{"message":"relation public.track_b_episodes does not exist","token":"{fake_service_key}"}}'.encode(
                        "utf-8"
                    )
                ),
            )

        mask_buf = io.StringIO()
        warn_buf = io.StringIO()
        res_404 = patch_track_b_episode_status(
            "11111111-2222-3333-4444-555555555555",
            {"status": "ready"},
            supabase_url=fake_url,
            service_role_key=fake_service_key,
            http_opener=raise_404,
            mask_stream=mask_buf,
            warn_stream=warn_buf,
        )
        self.assertFalse(res_404["patched"])
        self.assertEqual(res_404["status_code"], 404)
        self.assertIn(f"::add-mask::{fake_service_key}", mask_buf.getvalue())
        self.assertIn("404", warn_buf.getvalue())
        self.assertNotIn(fake_service_key, warn_buf.getvalue())
        self.assertNotIn(fake_service_key, res_404.get("warning", ""))

        # Graceful no-op when episode_id is empty
        res_empty = patch_track_b_episode_status(
            "",
            {"status": "ready"},
            supabase_url=fake_url,
            service_role_key=fake_service_key,
            http_opener=raise_404,
        )
        self.assertTrue(res_empty["skipped"])
        self.assertEqual(res_empty["reason"], "empty_episode_id")

        # Verify pure-stdlib status-patch path works without pydantic installed
        with patch.dict(sys.modules, {"pydantic": None}):
            warn_buf2 = io.StringIO()
            res_net = patch_track_b_episode_status(
                "11111111-2222-3333-4444-555555555555",
                {"video_url": None, "release_tag": None, "storage_cleaned_at": "2026-12-06T00:00:00Z"},
                supabase_url=fake_url,
                service_role_key=fake_service_key,
                http_opener=lambda _r, timeout=15.0: (_ for _ in ()).throw(
                    urllib.error.URLError("offline")
                ),
                mask_stream=io.StringIO(),
                warn_stream=warn_buf2,
            )
            self.assertFalse(res_net["patched"])
            self.assertNotIn(fake_service_key, warn_buf2.getvalue())

        # Subprocess verification that status-patch & prune-local-cache work with pydantic absent
        env = dict(os.environ)
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                "-c",
                (
                    "import sys; sys.modules['pydantic'] = None; "
                    "from track_b.pipeline_cli import main; "
                    "raise SystemExit(main(['status-patch', '--episode-id', '', '--clear-video-url']))"
                ),
            ],
            cwd=str(REPO_ROOT),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        self.assertTrue(json.loads(proc.stdout)["skipped"])

    def test_render_workflow_architecture_and_security_invariants(self) -> None:
        self.assertTrue(RENDER_WORKFLOW_PATH.is_file(), f"Missing {RENDER_WORKFLOW_PATH}")
        text = RENDER_WORKFLOW_PATH.read_text(encoding="utf-8")

        # 1. Trigger strictly workflow_dispatch (zero push trigger)
        self.assertIn("workflow_dispatch:", text)
        self.assertNotRegex(text, r"(?m)^\s*push:")

        # 2. Required 3 jobs & dependency DAG
        jobs = _extract_job_blocks(text)
        self.assertEqual(set(jobs.keys()), {"prepare", "render-matrix", "master"})
        self.assertRegex(jobs["render-matrix"], r"needs:\s*prepare")
        self.assertRegex(jobs["master"], r"needs:\s*\[\s*prepare\s*,\s*render-matrix\s*\]")

        # 3. render-matrix Node-only isolation, Remotion flags, local HTTP server & caching
        rm = jobs["render-matrix"]
        for expected in (
            "src/track_b/index.ts",
            "--muted",
            "--crf=20",
            "--concurrency=2",
            "127.0.0.1",
            "assetBaseUrl",
            "visualIr",
            "chapterIndex",
            "amplitudeEnvelope",
            "actions/cache/restore@v4",
            "actions/cache/save@v4",
            "if: always()",
            "TrackBThumbnail",
            "npm ci --onnxruntime-node-install-cuda=skip",
        ):
            self.assertIn(expected, rm, f"render-matrix missing {expected!r}")
        self.assertNotIn("pip install -r track_b/requirements.txt", rm)
        self.assertNotIn("pip install", rm)

        # 4. Separated cache namespaces & 10GB cap governance protecting models/pip/athar-
        for cache_token in ("track-b-models-v1-", "track-b-stage-", "shard_cache_key"):
            self.assertIn(cache_token, text)
        master_job = jobs["master"]
        self.assertIn("7_500_000_000", master_job)
        self.assertIn("6_500_000_000", master_job)
        self.assertIn("track-b-models-", master_job)
        self.assertIn("athar-", master_job)
        self.assertIn("track-b-pip-", master_job)
        self.assertIn("track-b-shard-", master_job)
        self.assertIn("track-b-stage-", master_job)
        self.assertNotIn("pip install -r track_b/requirements.txt", master_job)

        # 5. Injection shield: ZERO direct ${{ inputs.* }} inside any run: script
        run_lines = _extract_run_blocks(text)
        self.assertGreater(len(run_lines), 0)
        for line in run_lines:
            self.assertNotIn(
                "${{ inputs.",
                line,
                f"Unsafe direct input interpolation inside run block: {line!r}",
            )

    def test_cleanup_workflow_security_invariants(self) -> None:
        self.assertTrue(CLEANUP_WORKFLOW_PATH.is_file(), f"Missing {CLEANUP_WORKFLOW_PATH}")
        text = CLEANUP_WORKFLOW_PATH.read_text(encoding="utf-8")

        self.assertIn("workflow_dispatch:", text)
        self.assertNotRegex(text, r"(?m)^\s*push:")
        self.assertIn("^[a-z0-9]+(-[a-z0-9]+)*$", text)
        self.assertIn("gh release delete", text)
        self.assertIn("track-b-stage-", text)
        self.assertIn("track-b-models-", text)
        self.assertIn("athar-", text)
        self.assertIn("status-patch", text)
        self.assertNotIn("pip install", text)

        run_lines = _extract_run_blocks(text)
        self.assertGreater(len(run_lines), 0)
        for line in run_lines:
            self.assertNotIn(
                "${{ inputs.",
                line,
                f"Unsafe direct input interpolation inside cleanup run block: {line!r}",
            )

    def test_t8c2_pyyaml_ci_contracts_and_requirements(self) -> None:
        render_doc = yaml.safe_load(RENDER_WORKFLOW_PATH.read_text(encoding="utf-8"))
        cleanup_doc = yaml.safe_load(CLEANUP_WORKFLOW_PATH.read_text(encoding="utf-8"))

        self.assertIsInstance(render_doc, dict)
        self.assertIsInstance(cleanup_doc, dict)
        self.assertEqual(
            set(render_doc["jobs"].keys()),
            {"prepare", "render-matrix", "master"},
        )
        self.assertEqual(set(cleanup_doc["jobs"].keys()), {"cleanup"})

        # Explicit contents: write on master & cleanup
        self.assertEqual(
            render_doc["jobs"]["master"]["permissions"]["contents"],
            "write",
        )
        self.assertEqual(cleanup_doc["permissions"]["contents"], "write")
        self.assertEqual(cleanup_doc["jobs"]["cleanup"]["permissions"]["contents"], "write")

        # All artifact & cache actions must be pinned to @v4; zero inputs.* in run blocks
        pinned_prefixes = (
            "actions/upload-artifact",
            "actions/download-artifact",
            "actions/cache/restore",
            "actions/cache/save",
            "actions/cache",
        )
        for doc_name, doc in (("render", render_doc), ("cleanup", cleanup_doc)):
            for job_name, job in doc["jobs"].items():
                for step in job.get("steps", []):
                    uses = str(step.get("uses") or "")
                    for prefix in pinned_prefixes:
                        if uses == prefix or uses.startswith(f"{prefix}@"):
                            self.assertTrue(
                                uses.endswith("@v4"),
                                f"{doc_name}.{job_name} action {uses!r} must be pinned to @v4",
                            )
                    run_script = str(step.get("run") or "")
                    self.assertNotIn(
                        "${{ inputs.",
                        run_script,
                        f"Direct inputs interpolation found in {doc_name}.{job_name}",
                    )

        # prepare apt deps + handoff artifact hygiene
        prep_steps = render_doc["jobs"]["prepare"]["steps"]
        prep_runs = "\n".join(str(s.get("run") or "") for s in prep_steps)
        self.assertIn(
            "sudo apt-get update && sudo apt-get install -y espeak-ng libsndfile1 ffmpeg",
            prep_runs,
        )
        self.assertLess(
            prep_runs.index("espeak-ng libsndfile1 ffmpeg"),
            prep_runs.index("track_b.pipeline_cli prepare"),
        )

        upload_steps = [
            s
            for s in prep_steps
            if str(s.get("uses") or "").startswith("actions/upload-artifact@v4")
        ]
        self.assertEqual(len(upload_steps), 1)
        handoff_paths = str(upload_steps[0]["with"]["path"])
        self.assertNotIn("out/track_b_handoff/**", handoff_paths)
        for req_entry in (
            "visual_ir.json",
            "packaging_kit.json",
            "matrix_plan.json",
            "prepare_summary.json",
            "dry_run_preview.mp4",
            "storyboard_preview.html",
            "chapter_*_voice.wav",
            "chapter_*_envelope.json",
            "assets/**",
            "ab_compare/**",
        ):
            self.assertIn(req_entry, handoff_paths)

        # render-matrix CORS server, readiness poll, trap, and browser ensure
        rm_steps = render_doc["jobs"]["render-matrix"]["steps"]
        rm_runs = "\n".join(str(s.get("run") or "") for s in rm_steps)
        self.assertIn("npx remotion browser ensure", rm_runs)
        self.assertIn("SimpleHTTPRequestHandler", rm_runs)
        self.assertIn("Access-Control-Allow-Origin", rm_runs)
        self.assertIn("Cache-Control", rm_runs)
        self.assertIn("127.0.0.1", rm_runs)
        self.assertIn("trap 'kill $HTTP_PID 2>/dev/null || true' EXIT", rm_runs)

        # master metadata sync flags
        master_runs = "\n".join(
            str(s.get("run") or "") for s in render_doc["jobs"]["master"]["steps"]
        )
        for flag in (
            "--packaging-kit-file",
            "--chapters-file",
            "--master-manifest-file",
            "--preview-url",
            "--storyboard-url",
            "--thumb-url",
            "--ab-compare-urls-json",
            "--stage",
        ):
            self.assertIn(flag, master_runs)

        # requirements.txt pins edge-tts>=7.0.0,<8 and excludes PyYAML
        req_text = (REPO_ROOT / "track_b" / "requirements.txt").read_text(encoding="utf-8")
        self.assertIn("edge-tts>=7.0.0,<8", req_text)
        self.assertNotIn("pyyaml", req_text.lower())

    def test_t8c2_status_patch_full_metadata_without_pydantic(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            pkg_path = root / "packaging_kit.json"
            chapters_path = root / "chapters.txt"
            manifest_path = root / "master_manifest.json"
            capture_path = root / "captured_patch.json"

            pkg_payload = {
                "titles": ["Title 1", "Title 2", "Title 3", "Title 4", "Title 5"],
                "first_5s_alignment_verdict": True,
                "youtube_description": "Doc summary",
                "youtube_chapters": [{"timestamp_mmss": "00:00", "start_sec": 0, "title": "Intro"}],
            }
            manifest_payload = {
                "episode_slug": "sync-test",
                "dry_run_only": False,
                "chapter_count": 2,
                "total_frames": 3150,
                "integrated_lufs": -14.0,
                "true_peak_dbtp": -1.5,
                "av_delta_ms": 0.0,
                "file_size_bytes": 123456,
            }
            pkg_path.write_text(json.dumps(pkg_payload), encoding="utf-8")
            chapters_path.write_text("00:00 Intro\n00:50 Proof\n", encoding="utf-8")
            manifest_path.write_text(json.dumps(manifest_payload), encoding="utf-8")

            ab_urls = {
                "kokoro": "https://github.com/o/r/releases/download/track-b-sync-test/ab_compare_kokoro.wav",
                "edge_andrew": "https://github.com/o/r/releases/download/track-b-sync-test/ab_compare_edge_andrew.wav",
            }
            runner = (
                "import json, sys, urllib.request\n"
                "from pathlib import Path\n"
                "sys.modules['pydantic'] = None\n"
                "captured = {}\n"
                "class _FakeResp:\n"
                "    status = 204\n"
                "    def read(self): return b''\n"
                "    def __enter__(self): return self\n"
                "    def __exit__(self, *a): return None\n"
                "def _fake_urlopen(req, timeout=15.0):\n"
                "    captured['url'] = req.full_url\n"
                "    captured['method'] = req.get_method()\n"
                "    captured['body'] = json.loads(req.data.decode('utf-8'))\n"
                "    captured['pydantic_loaded'] = sys.modules.get('pydantic') is not None\n"
                f"    Path({str(capture_path)!r}).write_text(json.dumps(captured), encoding='utf-8')\n"
                "    return _FakeResp()\n"
                "urllib.request.urlopen = _fake_urlopen\n"
                "from track_b.pipeline_cli import main\n"
                "rc = main([\n"
                "    'status-patch',\n"
                "    '--episode-id', '11111111-2222-3333-4444-555555555555',\n"
                "    '--status', 'ready',\n"
                "    '--stage', 'ready',\n"
                "    '--video-url', 'https://github.com/o/r/releases/download/track-b-sync-test/sync-test.mp4',\n"
                "    '--release-url', 'https://github.com/o/r/releases/tag/track-b-sync-test',\n"
                "    '--release-tag', 'track-b-sync-test',\n"
                "    '--preview-url', 'https://github.com/o/r/releases/download/track-b-sync-test/dry_run_preview.mp4',\n"
                "    '--storyboard-url', 'https://github.com/o/r/releases/download/track-b-sync-test/storyboard_preview.html',\n"
                "    '--thumb-url', 'https://github.com/o/r/releases/download/track-b-sync-test/thumb_0.png',\n"
                f"    '--packaging-kit-file', {str(pkg_path)!r},\n"
                f"    '--chapters-file', {str(chapters_path)!r},\n"
                f"    '--master-manifest-file', {str(manifest_path)!r},\n"
                f"    '--ab-compare-urls-json', {json.dumps(ab_urls)!r},\n"
                "    '--clear-error',\n"
                "])\n"
                "raise SystemExit(rc)\n"
            )
            env = dict(os.environ)
            env["PYTHONDONTWRITEBYTECODE"] = "1"
            env["SUPABASE_URL"] = "https://example.supabase.co"
            env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_test_service_role_secret_123"
            proc = subprocess.run(
                [sys.executable, "-B", "-c", runner],
                cwd=str(REPO_ROOT),
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            captured = json.loads(capture_path.read_text(encoding="utf-8"))
            self.assertFalse(captured["pydantic_loaded"])
            self.assertEqual(captured["method"], "PATCH")
            body = captured["body"]
            self.assertEqual(body["status"], "ready")
            self.assertEqual(body["stage"], "ready")
            self.assertEqual(body["total_frames"], 3150)
            self.assertEqual(body["chapter_count"], 2)
            self.assertEqual(body["packaging_kit"], pkg_payload)
            self.assertEqual(body["chapters_txt"], "00:00 Intro\n00:50 Proof")
            self.assertEqual(body["master_manifest"], manifest_payload)
            self.assertEqual(body["ab_compare_urls"], ab_urls)
            self.assertIn("dry_run_preview.mp4", body["preview_url"])
            self.assertIn("storyboard_preview.html", body["storyboard_url"])
            self.assertIn("thumb_0.png", body["thumb_url"])
            self.assertIn("sync-test.mp4", body["video_url"])
            self.assertEqual(body["release_tag"], "track-b-sync-test")
            self.assertIsNone(body["error_log"])

            # Verify partial status-patch never emits unspecified columns as null
            captured_partial: dict[str, object] = {}

            def _partial_opener(req: urllib.request.Request, timeout: float = 15.0) -> object:
                captured_partial["body"] = json.loads(req.data.decode("utf-8"))  # type: ignore[union-attr]
                resp = io.BytesIO(b"")
                resp.status = 204  # type: ignore[attr-defined]
                return resp

            with patch.dict(os.environ, env, clear=False), patch(
                "urllib.request.urlopen", side_effect=_partial_opener
            ), patch.object(sys, "stdout", io.StringIO()):
                rc = cli_main(
                    [
                        "status-patch",
                        "--episode-id",
                        "11111111-2222-3333-4444-555555555555",
                        "--status",
                        "preparing",
                    ]
                )
                self.assertEqual(rc, 0)
            self.assertEqual(captured_partial["body"], {"status": "preparing"})

    def test_t8c2_ab_compare_fault_isolation_both_directions(self) -> None:
        chapter = ChapterScript(
            chapter_index=1,
            title="Isolation Test",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="First short line. It's clear and fast.",
                    pause_after_ms=250,
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="Second line proves the fallback holds up.",
                    pause_after_ms=650,
                ),
            ],
        )
        config = TrackBJobConfig(
            episode_slug="ab-fault-isolation",
            topic="Testing isolated A/B voice failure recovery",
            voice_engine="ab_compare",
        )

        def ok_kokoro(_text: str, out_wav: Path) -> Path:
            return _make_speech_wav(out_wav, 45, freq_hz=190.0)

        def ok_edge(_text: str, out_wav: Path) -> Path:
            return _make_speech_wav(out_wav, 48, freq_hz=230.0)

        def failing_edge(_text: str, _out_wav: Path) -> Path:
            raise RuntimeError("Edge TTS failed ?key=secret-edge-token-999")

        def failing_kokoro(_text: str, _out_wav: Path) -> Path:
            raise RuntimeError("Kokoro failed Authorization: Bearer secret-kokoro-token-888")

        def fake_align(wav_path: Path, text: str, raw_ms: float) -> list[dict[str, object]]:
            _ = wav_path
            words = [w for w in text.split() if w]
            step_ms = raw_ms / max(1, len(words))
            return [
                {
                    "word": w,
                    "start_ms": round(i * step_ms, 2),
                    "end_ms": round((i + 1) * step_ms, 2),
                    "start_frame": int(i * step_ms * 30.0 / 1000.0),
                    "end_frame": max(
                        int(i * step_ms * 30.0 / 1000.0),
                        int((i + 1) * step_ms * 30.0 / 1000.0),
                    ),
                }
                for i, w in enumerate(words)
            ]

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            # 1. Edge fails -> Kokoro succeeds cleanly & writes failure report + scrubbed traceback
            err_buf1 = io.StringIO()
            engine1 = TrackBVoiceEngine(
                cache=ContentAddressedCache(root=root / "c1"),
                config=config,
                models_dir=root / "m1",
                kokoro_fn=ok_kokoro,
                edge_fn=failing_edge,
                align_fn=fake_align,
            )
            with patch.object(sys, "stderr", err_buf1):
                res1 = engine1.compile_chapter_audio(chapter, out_dir=root / "out1")

            self.assertTrue(Path(res1["chapter_wav"]).is_file())
            self.assertTrue(Path(res1["envelope_path"]).is_file())
            self.assertEqual(res1["engines_used"], ["kokoro"])
            self.assertIn("Traceback", err_buf1.getvalue())
            self.assertNotIn("secret-edge-token-999", err_buf1.getvalue())
            self.assertIn("?key=[REDACTED]", err_buf1.getvalue())

            rep1 = json.loads(Path(res1["ab_compare_report_path"]).read_text(encoding="utf-8"))
            self.assertEqual(rep1["kokoro_status"], "ok")
            self.assertEqual(rep1["edge_andrew_status"], "failed")
            self.assertNotIn("secret-edge-token-999", rep1["edge_andrew_error"])
            self.assertFalse((root / "out1" / "ab_compare" / "edge_andrew").exists())

            # 2. Kokoro fails -> Edge succeeds cleanly as chapter output & writes failure report
            err_buf2 = io.StringIO()
            engine2 = TrackBVoiceEngine(
                cache=ContentAddressedCache(root=root / "c2"),
                config=config,
                models_dir=root / "m2",
                kokoro_fn=failing_kokoro,
                edge_fn=ok_edge,
                align_fn=fake_align,
            )
            with patch.object(sys, "stderr", err_buf2):
                res2 = engine2.compile_chapter_audio(chapter, out_dir=root / "out2")

            self.assertTrue(Path(res2["chapter_wav"]).is_file())
            self.assertTrue(Path(res2["envelope_path"]).is_file())
            self.assertEqual(res2["engines_used"], ["edge_andrew"])
            self.assertIn("Traceback", err_buf2.getvalue())
            self.assertNotIn("secret-kokoro-token-888", err_buf2.getvalue())
            self.assertIn("Authorization: Bearer [REDACTED]", err_buf2.getvalue())

            rep2 = json.loads(Path(res2["ab_compare_report_path"]).read_text(encoding="utf-8"))
            self.assertEqual(rep2["kokoro_status"], "failed")
            self.assertEqual(rep2["edge_andrew_status"], "ok")
            self.assertNotIn("secret-kokoro-token-888", rep2["kokoro_error"])

            # 3. Both engines fail -> VoiceSynthesisError raised
            engine3 = TrackBVoiceEngine(
                cache=ContentAddressedCache(root=root / "c3"),
                config=config,
                models_dir=root / "m3",
                kokoro_fn=failing_kokoro,
                edge_fn=failing_edge,
                align_fn=fake_align,
            )
            with patch.object(sys, "stderr", io.StringIO()), self.assertRaises(VoiceSynthesisError):
                engine3.compile_chapter_audio(chapter, out_dir=root / "out3")

    def test_t8c2_llm_fence_stripping_literal_validation_and_cadence_prompts(self) -> None:
        creds = [
            ProviderCredential(
                provider="gemini",
                label="test_gemini",
                api_key="AIza-t8c2-secret-key-000",
                priority=10,
            )
        ]
        valid_ast = {
            "first_5s_promise_hook": "Sixty-five percent obeyed the final order. It's shocking.",
            "hook_0_to_30s": "In 1961, ordinary people didn't walk away. That's the puzzle.",
            "target_wpm": 155,
            "chapters": [
                {
                    "chapter_index": 1,
                    "title": "The Basement Switch",
                    "re_hook_open_loop": "Why didn't they stop?",
                    "estimated_words": 120,
                    "key_claims": ["65 percent continued to 450 volts."],
                }
            ],
        }

        # 1. Prose + braces wrapping markdown JSON fence
        fenced_body = json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": (
                                        "Here is your plan {draft note}:\n```json\n"
                                        + json.dumps(valid_ast)
                                        + "\n```\nLet me know {if anything else}!"
                                    )
                                }
                            ]
                        }
                    }
                ]
            }
        )
        client1 = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=lambda _r, _t=None: (200, {}, fenced_body),
        )
        ast1 = client1.generate_structured("sys", "usr", NarrativeAST)
        self.assertEqual(ast1.target_wpm, 155)
        self.assertEqual(client1.repairs_used, 0)

        # 2. ValidationError passes literal Pydantic ValidationError text into Auto-Repair (scrubbed)
        prompts_seen: list[str] = []
        attempts = {"n": 0}

        def repair_transport(req: object, _t: float = 15.0) -> tuple[int, dict[str, str], str]:
            attempts["n"] += 1
            body = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            prompts_seen.append(str(body["contents"][0]["parts"][0]["text"]))
            if attempts["n"] == 1:
                bad_ast = dict(valid_ast)
                bad_ast["target_wpm"] = 250
                bad_ast["first_5s_promise_hook"] = "Bad hook AIza-t8c2-secret-key-000"
                return _gemini_response(bad_ast)
            return _gemini_response(valid_ast)

        client2 = TrackBLLMClient(
            creds,
            min_interval_sec=0.0,
            sleep_fn=lambda _: None,
            transport_fn=repair_transport,
        )
        ast2 = client2.generate_structured("sys", "usr", NarrativeAST, max_schema_repairs=2)
        self.assertEqual(ast2.target_wpm, 155)
        self.assertEqual(client2.repairs_used, 1)
        repair_prompt = prompts_seen[1]
        self.assertIn("Literal Pydantic ValidationError:", repair_prompt)
        self.assertIn("validation error for NarrativeAST", repair_prompt)
        self.assertIn("less_than_equal", repair_prompt)
        self.assertNotIn("AIza-t8c2-secret-key-000", repair_prompt)

        # 3. Spoken documentary cadence cues in Pass 2 & Pass 3 prompts
        cfg = TrackBJobConfig(
            episode_slug="cadence-check",
            topic="Why ships sink faster than people expect",
            target_duration_sec=105,
        )
        draft_prompt = _build_draft_prompt(cfg, ast1, ast1.chapters[0], "")
        critic_prompt = _build_critic_prompt(
            cfg,
            ast1,
            ast1.chapters[0],
            ChapterScript(
                chapter_index=1,
                title="The Basement Switch",
                beats=[
                    SceneBeat(
                        scene_id="ch01_sc01",
                        chapter_index=1,
                        narration_text="It's a simple test. Don't blink.",
                        pause_after_ms=250,
                    )
                ],
            ),
        )
        for text_block in (_DRAFT_SYSTEM_PROMPT, _CRITIC_SYSTEM_PROMPT, draft_prompt, critic_prompt):
            self.assertIn("don't", text_block)
            self.assertIn("10-16 words", text_block)
            self.assertIn("spoken", text_block.lower())

    def test_cli_help(self) -> None:
        env = dict(os.environ)
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        subcommands: tuple[list[str], ...] = (
            ["--help"],
            ["prepare", "--help"],
            ["master", "--help"],
            ["status-patch", "--help"],
            ["prune-local-cache", "--help"],
        )
        for args in subcommands:
            with self.subTest(args=args):
                proc = subprocess.run(
                    [sys.executable, "-B", "-m", "track_b.pipeline_cli", *args],
                    cwd=str(REPO_ROOT),
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(proc.returncode, 0, msg=proc.stderr)
                self.assertIn("usage:", proc.stdout.lower())


if __name__ == "__main__":
    unittest.main(verbosity=2)
