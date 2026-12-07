"""100% offline stdlib unittest suite for Track-B T4 (media resolver, linter, visual director)."""

from __future__ import annotations

import array
import io
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pydantic import ValidationError

from track_b.cache import ContentAddressedCache, sha256_file
from track_b.linter import (
    StaticLintError,
    assert_visual_ir_valid,
    estimate_wrapped_lines,
    lint_visual_ir,
)
from track_b.llm_client import TrackBLLMClient
from track_b.media_track_b import (
    TrackBMediaResolver,
    generate_procedural_svg_fallback,
    validate_image_bytes,
)
from track_b.quantizer import SAMPLES_PER_FRAME, TARGET_SAMPLE_RATE, write_pcm16_mono_wav
from track_b.schemas import (
    SCHEMA_VERSION,
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    SceneBeat,
    TrackBJobConfig,
    VisualIR,
    VisualSceneNode,
    WordTimestamp,
)
from track_b.vault_reader import ProviderCredential
from track_b.visual_director import (
    _VISUAL_SYSTEM_PROMPT,
    ChapterVisualPlanDraft,
    SceneVisualPlanItem,
    _build_visual_prompt,
    build_visual_ir,
)


def _make_png_bytes(width: int, height: int) -> bytes:
    """Create a valid minimal RGB PNG byte buffer readable by stdlib & Pillow."""
    def _chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    row = b"\x00" + (b"\x14\x22\x38" * width)
    idat = zlib.compress(row * height, level=1)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", idat)
        + _chunk(b"IEND", b"")
    )


def _make_pcm48k_wav(path: Path, duration_frames: int) -> Path:
    total_samples = duration_frames * SAMPLES_PER_FRAME
    cycle = array.array("h", [0, 3000, 6000, 3000, 0, -3000, -6000, -3000])
    reps, rem = divmod(total_samples, len(cycle))
    pcm = array.array("h")
    if reps:
        pcm.extend(cycle * reps)
    if rem:
        pcm.extend(cycle[:rem])
    write_pcm16_mono_wav(path, pcm, TARGET_SAMPLE_RATE)
    return path


def _sample_sha(seed: str) -> str:
    import hashlib

    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def _gemini_json_response(payload: dict[str, object]) -> tuple[int, dict[str, str], str]:
    body = json.dumps(
        {
            "candidates": [
                {
                    "content": {
                        "parts": [{"text": json.dumps(payload, ensure_ascii=False)}]
                    }
                }
            ],
            "usageMetadata": {"totalTokenCount": 410},
        }
    )
    return (200, {}, body)


class _MockHTTPResponse:
    def __init__(self, body: bytes, status: int = 200) -> None:
        self._body = body
        self.status = status

    def read(self, amt: int = -1) -> bytes:
        return self._body if amt is None or amt < 0 else self._body[:amt]

    def __enter__(self) -> _MockHTTPResponse:
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


class TestTrackBT4VisualLinter(unittest.TestCase):
    """Offline tests for media resolver, static linter, visual director, and storyboard."""

    def test_media_resolver_fallback_validation_and_cache(self) -> None:
        valid_landscape_png = _make_png_bytes(1280, 720)
        tiny_png = _make_png_bytes(320, 180)
        corrupt_html = b"<html><body>502 Bad Gateway</body></html>"

        # 1. Direct validation checks
        ok_good, fmt_good, dims_good = validate_image_bytes(valid_landscape_png)
        self.assertTrue(ok_good)
        self.assertEqual(fmt_good, "png")
        self.assertEqual(dims_good, (1280, 720))

        ok_tiny, _, _ = validate_image_bytes(tiny_png, min_width=960, min_height=540)
        self.assertFalse(ok_tiny)

        ok_html, _, _ = validate_image_bytes(corrupt_html, allow_svg=True)
        self.assertFalse(ok_html)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            assets_dir = root / "assets"
            mask_buf = io.StringIO()

            # 2. Unsplash returns corrupt/tiny image -> Pixabay returns valid 1280x720 PNG
            seen_urls: list[str] = []

            def waterfall_opener(req: object, timeout: float = 15.0) -> _MockHTTPResponse:
                url = getattr(req, "full_url", str(req))
                seen_urls.append(url)
                if "api.unsplash.com/search/photos" in url:
                    return _MockHTTPResponse(
                        json.dumps(
                            {
                                "results": [
                                    {"urls": {"raw": "https://images.unsplash.com/photo-bad-tiny"}}
                                ]
                            }
                        ).encode("utf-8")
                    )
                if "images.unsplash.com/photo-bad-tiny" in url:
                    return _MockHTTPResponse(tiny_png)
                if "pixabay.com/api/" in url:
                    return _MockHTTPResponse(
                        json.dumps(
                            {
                                "hits": [
                                    {"fullHDURL": "https://cdn.pixabay.com/photo-good.png"}
                                ]
                            }
                        ).encode("utf-8")
                    )
                if "cdn.pixabay.com/photo-good.png" in url:
                    return _MockHTTPResponse(valid_landscape_png)
                return _MockHTTPResponse(corrupt_html, status=404)

            secret_env = {
                "UNSPLASH_ACCESS_KEY": "unsplash-secret-xyz-999",
                "PIXABAY_API_KEY": "pixabay-secret-abc-888",
                "PEXELS_API_KEY": "",
            }
            with patch.dict(os.environ, secret_env, clear=False):
                resolver = TrackBMediaResolver(
                    cache=cache,
                    assets_dir=assets_dir,
                    http_opener=waterfall_opener,
                    mask_stream=mask_buf,
                )

                # Confirm ::add-mask:: emitted for media secrets
                masked_output = mask_buf.getvalue()
                self.assertIn("::add-mask::unsplash-secret-xyz-999", masked_output)
                self.assertIn("::add-mask::pixabay-secret-abc-888", masked_output)

                res1 = resolver.resolve_scene_asset(
                    scene_id="ch01_sc01",
                    query="vintage university lecture hall",
                    component="DocumentaryPhotoFrame",
                    fallback_motif="dossier_frame",
                )
                self.assertEqual(res1["source"], "pixabay")
                self.assertFalse(res1["is_fallback"])
                self.assertFalse(res1["cache_hit"])
                self.assertEqual(res1["width"], 1280)
                self.assertEqual(res1["height"], 720)
                self.assertTrue(Path(res1["asset_ref"]).is_file())

                # Verify scrub_text masks Pixabay URL key
                scrubbed = resolver._scrub(
                    "https://pixabay.com/api/?key=pixabay-secret-abc-888&q=test"
                )
                self.assertNotIn("pixabay-secret-abc-888", scrubbed)
                self.assertIn("[REDACTED]", scrubbed)

                # 3. 2nd call hits SHA-256 cache with zero additional HTTP calls
                call_count_before = len(seen_urls)
                res2 = resolver.resolve_scene_asset(
                    scene_id="ch01_sc01_copy",
                    query="vintage university lecture hall",
                    component="DocumentaryPhotoFrame",
                    fallback_motif="dossier_frame",
                )
                self.assertTrue(res2["cache_hit"])
                self.assertEqual(len(seen_urls), call_count_before)
                self.assertEqual(res2["sha256"], res1["sha256"])

            # 4. All sources offline/broken -> deterministic procedural 16:9 SVG fallback
            def offline_opener(req: object, timeout: float = 15.0) -> _MockHTTPResponse:
                raise OSError("network disabled")

            with patch.dict(os.environ, {"UNSPLASH_ACCESS_KEY": "k1"}, clear=False):
                offline_resolver = TrackBMediaResolver(
                    cache=cache,
                    assets_dir=assets_dir,
                    http_opener=offline_opener,
                    mask_stream=io.StringIO(),
                )
                fb_res = offline_resolver.resolve_scene_asset(
                    scene_id="ch01_sc02",
                    query="behavioral finance risk chart",
                    component="AnimatedDataChart",
                    fallback_motif="compound_curve",
                )
                self.assertEqual(fb_res["source"], "procedural_fallback")
                self.assertTrue(fb_res["is_fallback"])
                self.assertEqual((fb_res["width"], fb_res["height"]), (1920, 1080))
                svg_bytes = Path(fb_res["asset_ref"]).read_bytes()
                ok_svg, fmt_svg, dims_svg = validate_image_bytes(
                    svg_bytes, allow_svg=True
                )
                self.assertTrue(ok_svg)
                self.assertEqual(fmt_svg, "svg")
                self.assertEqual(dims_svg, (1920, 1080))

    def test_static_linter_fail_fast_checks(self) -> None:
        config = TrackBJobConfig(
            episode_slug="linter-checks",
            topic="Testing all Track-B fail-fast static lint invariants",
            target_duration_sec=105,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            assets_dir = root / "assets"
            svg1 = generate_procedural_svg_fallback(
                "grid_radar", "Hook", assets_dir / "sc01.svg"
            )
            svg2 = generate_procedural_svg_fallback(
                "compound_curve", "Chart", assets_dir / "sc02.svg"
            )
            wav_path = _make_pcm48k_wav(root / "chapter_01_voice.wav", 300)

            base_scenes = [
                VisualSceneNode(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    component="ColdOpenHook",
                    start_frame=0,
                    duration_frames=150,
                    headline="65% Obeyed to 450 Volts",
                    subtext="Yale Basement Trial, 1961",
                    data_payload={"promise_label": "Authority Compliance"},
                    asset_ref="assets/sc01.svg",
                    fallback_motif="grid_radar",
                    pattern_interrupt=False,
                    max_headline_chars=80,
                    max_subtext_chars=120,
                ),
                VisualSceneNode(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    component="AnimatedDataChart",
                    start_frame=150,
                    duration_frames=150,
                    headline="Obedience by Voltage Tier",
                    subtext="Share of participants continuing past threshold",
                    data_payload={
                        "series": [
                            {"label": "150V", "value": 100},
                            {"label": "450V", "value": 65},
                        ]
                    },
                    asset_ref="assets/sc02.svg",
                    fallback_motif="compound_curve",
                    pattern_interrupt=True,
                    max_headline_chars=80,
                    max_subtext_chars=120,
                ),
            ]
            tl = QuantizedChapterTimeline(
                chapter_index=1,
                fps=30,
                cumulative_drift_ms=0.0,
                scenes=[
                    QuantizedSceneTiming(
                        scene_id="ch01_sc01",
                        chapter_index=1,
                        audio_sha256=_sample_sha("a1"),
                        raw_audio_ms=4400.0,
                        tail_buffer_ms=160.0,
                        pause_after_ms=440,
                        absorbed_fraction_ms=0.0,
                        start_frame=0,
                        duration_frames=150,
                        end_frame=150,
                    ),
                    QuantizedSceneTiming(
                        scene_id="ch01_sc02",
                        chapter_index=1,
                        audio_sha256=_sample_sha("a2"),
                        raw_audio_ms=4400.0,
                        tail_buffer_ms=160.0,
                        pause_after_ms=440,
                        absorbed_fraction_ms=0.0,
                        start_frame=150,
                        duration_frames=150,
                        end_frame=300,
                    ),
                ],
            )
            valid_ir = VisualIR(
                schema_version=SCHEMA_VERSION,
                episode_slug=config.episode_slug,
                config=config,
                total_frames=300,
                chapter_hashes={"1": _sample_sha("ch1")},
                scenes=base_scenes,
                chapters_manifest=[
                    {"chapter_index": 1, "duration_frames": 300, "chapter_wav": str(wav_path)}
                ],
            )
            ok_report = lint_visual_ir(
                valid_ir,
                chapter_timelines=[tl],
                audio_dir=root,
                assets_root=root,
                mvp_only=True,
            )
            self.assertTrue(ok_report.passed, msg=ok_report.to_dict())

            # (a) LTR wrapped-line overflow (even when len <= max_headline_chars=80)
            caps_overflow = "WHY ORDINARY SUBJECTS FOLLOW EXTREME AUTHORITY ORDERS WITHOUT QUESTIONING"
            self.assertLessEqual(len(caps_overflow), 80)
            self.assertGreater(estimate_wrapped_lines(caps_overflow, 34), 2)
            bad_ltr = valid_ir.model_copy(
                update={"scenes": [base_scenes[0].model_copy(update={"headline": caps_overflow}), base_scenes[1]]}
            )
            rep_ltr = lint_visual_ir(bad_ltr, assets_root=root, mvp_only=True)
            self.assertFalse(rep_ltr.passed)
            self.assertIn("LTR_HEADLINE_OVERFLOW", {e.code for e in rep_ltr.errors})

            # (b) Banned AI cliché in headline AND data_payload
            bad_cliche = valid_ir.model_copy(
                update={
                    "scenes": [
                        base_scenes[0].model_copy(update={"headline": "We delve into truth"}),
                        base_scenes[1].model_copy(
                            update={"data_payload": {"series": [{"label": "game-changer", "value": 1}, {"label": "end", "value": 2}]}}
                        ),
                    ]
                }
            )
            rep_cliche = lint_visual_ir(bad_cliche, assets_root=root, mvp_only=True)
            self.assertFalse(rep_cliche.passed)
            self.assertGreaterEqual(
                sum(1 for e in rep_cliche.errors if e.code == "BANNED_CLICHE_IN_VISUAL"), 2
            )

            # (c) Frame discontinuity / total frame mismatch (via model_construct)
            broken_scene1 = base_scenes[1].model_copy(update={"start_frame": 160})
            bad_frames_ir = VisualIR.model_construct(
                schema_version=SCHEMA_VERSION,
                episode_slug=config.episode_slug,
                config=config,
                total_frames=300,
                chapter_hashes={"1": _sample_sha("ch1")},
                scenes=[base_scenes[0], broken_scene1],
                chapters_manifest=[],
            )
            rep_frames = lint_visual_ir(bad_frames_ir, chapter_timelines=[tl])
            self.assertFalse(rep_frames.passed)
            self.assertIn("FRAME_CONTINUITY_BROKEN", {e.code for e in rep_frames.errors})

            # (d) Corrupt / mismatched audio WAV
            bad_wav = _make_pcm48k_wav(root / "bad_ch1.wav", 290)  # 290 != 300 frames
            bad_audio_ir = valid_ir.model_copy(
                update={"chapters_manifest": [{"chapter_index": 1, "duration_frames": 300, "chapter_wav": str(bad_wav)}]}
            )
            rep_audio = lint_visual_ir(bad_audio_ir, assets_root=root)
            self.assertFalse(rep_audio.passed)
            self.assertIn("AUDIO_FRAME_MISMATCH", {e.code for e in rep_audio.errors})

            corrupt_wav_path = root / "corrupt_ch1.wav"
            corrupt_wav_path.write_bytes(b"NOT_A_WAV")
            corrupt_audio_ir = valid_ir.model_copy(
                update={"chapters_manifest": [{"chapter_index": 1, "duration_frames": 300, "chapter_wav": str(corrupt_wav_path)}]}
            )
            rep_corrupt_audio = lint_visual_ir(corrupt_audio_ir, assets_root=root)
            self.assertFalse(rep_corrupt_audio.passed)
            self.assertIn("AUDIO_MISSING_OR_CORRUPT", {e.code for e in rep_corrupt_audio.errors})

            # (e) Missing / corrupt asset_ref
            bad_asset_file = assets_dir / "broken.png"
            bad_asset_file.write_bytes(b"<html>404</html>")
            bad_asset_ir = valid_ir.model_copy(
                update={
                    "scenes": [
                        base_scenes[0].model_copy(update={"asset_ref": "assets/missing_file.png"}),
                        base_scenes[1].model_copy(update={"asset_ref": "assets/broken.png"}),
                    ]
                }
            )
            rep_asset = lint_visual_ir(bad_asset_ir, assets_root=root)
            self.assertFalse(rep_asset.passed)
            self.assertEqual(
                sum(1 for e in rep_asset.errors if e.code == "ASSET_MISSING_OR_CORRUPT"), 2
            )

            # (f) Missing Pattern Interrupt > 60s (> 1800 frames) AND > 2 identical consecutive components
            long_scenes = []
            cursor = 0
            for idx in range(9):  # 9 * 300 = 2700 frames (90s)
                comp = "ColdOpenHook" if idx == 0 else "KineticQuoteReveal"
                payload = (
                    {"promise_label": "Hook"}
                    if comp == "ColdOpenHook"
                    else {"quote_text": f"Quote line {idx}"}
                )
                long_scenes.append(
                    VisualSceneNode(
                        scene_id=f"ch01_sc{idx + 1:02d}",
                        chapter_index=1,
                        component=comp,
                        start_frame=cursor,
                        duration_frames=300,
                        headline=f"Observation {idx + 1}",
                        subtext="Short subtext",
                        data_payload=payload,
                        asset_ref=None,
                        fallback_motif="grid_radar",
                        pattern_interrupt=False,
                    )
                )
                cursor += 300
            long_ir = VisualIR(
                schema_version=SCHEMA_VERSION,
                episode_slug=config.episode_slug,
                config=config,
                total_frames=cursor,
                chapter_hashes={"1": _sample_sha("long")},
                scenes=long_scenes,
                chapters_manifest=[],
            )
            rep_long = lint_visual_ir(long_ir, mvp_only=True)
            self.assertFalse(rep_long.passed)
            long_codes = {e.code for e in rep_long.errors}
            self.assertIn("PATTERN_INTERRUPT_GAP", long_codes)
            self.assertIn("MONOTONOUS_COMPONENTS", long_codes)
            with self.assertRaises(StaticLintError):
                assert_visual_ir_valid(long_ir, mvp_only=True)

    def test_visual_director_end_to_end_mvp_locks_frames_and_caches(self) -> None:
        config = TrackBJobConfig(
            episode_slug="loss-aversion-mvp",
            topic="Why losses hurt twice as much as equivalent gains",
            target_duration_sec=105,
        )
        ast = NarrativeAST(
            first_5s_promise_hook="Losing $100 hurts twice as much as winning $100 feels good.",
            hook_0_to_30s="In 1979, Kahneman and Tversky exposed why human risk math bends around zero.",
            target_wpm=155,
            chapters=[
                ChapterOutline(
                    chapter_index=1,
                    title="The Asymmetric Pain Curve",
                    re_hook_open_loop="Why do coin flips paralyze rational investors?",
                    estimated_words=130,
                    key_claims=["Loss aversion ratio sits near 2:1 in prospect theory."],
                ),
                ChapterOutline(
                    chapter_index=2,
                    title="The Endowment Trap",
                    re_hook_open_loop="How ownership flips price valuation overnight?",
                    estimated_words=130,
                    key_claims=["Coffee mug owners demanded double what buyers offered."],
                ),
            ],
        )

        def make_chapter(ch_idx: int, ch2_variant: str = "original") -> ChapterScript:
            return ChapterScript(
                chapter_index=ch_idx,
                title=f"Chapter {ch_idx}",
                beats=[
                    SceneBeat(
                        scene_id=f"ch{ch_idx:02d}_sc01",
                        chapter_index=ch_idx,
                        narration_text=(
                            f"Chapter {ch_idx} opening beat ({ch2_variant}): "
                            "Losing one hundred dollars stings twice as hard."
                        ),
                        pause_after_ms=250,
                    ),
                    SceneBeat(
                        scene_id=f"ch{ch_idx:02d}_sc02",
                        chapter_index=ch_idx,
                        narration_text="Prospect theory plotted steep subjective pain below zero.",
                        pause_after_ms=450,
                    ),
                    SceneBeat(
                        scene_id=f"ch{ch_idx:02d}_sc03",
                        chapter_index=ch_idx,
                        narration_text="Kahneman and Tversky published their landmark 1979 paper.",
                        pause_after_ms=650,
                    ),
                ],
            )

        ch1 = make_chapter(1)
        ch2_v1 = make_chapter(2, "original")
        ch2_v2 = make_chapter(2, "revised")

        # Total = 3150 frames (105s MVP): 525*3 = 1575 per chapter? Let's keep <= 360 per scene!
        # Wait: 3 scenes * 350 frames = 1050 per chapter; let's use 5 scenes or 350 frames*3=1050?
        # Wait: 3 scenes * 350 = 1050 frames per chapter (2100 total, 70s), or 5 scenes * 315 = 1575 per chapter!
        # Let's make 5 beats per chapter at 315 frames each -> 1575 * 2 = 3150 frames (105s) cleanly within [45, 360]!
        def make_5beat_chapter(ch_idx: int, variant: str = "v1") -> ChapterScript:
            pauses = (250, 450, 650, 300, 500)
            return ChapterScript(
                chapter_index=ch_idx,
                title=f"Chapter {ch_idx}",
                beats=[
                    SceneBeat(
                        scene_id=f"ch{ch_idx:02d}_sc{b_idx + 1:02d}",
                        chapter_index=ch_idx,
                        narration_text=f"Ch{ch_idx} beat {b_idx + 1} ({variant}): concrete economic record.",
                        pause_after_ms=pauses[b_idx],
                    )
                    for b_idx in range(5)
                ],
            )

        ch1 = make_5beat_chapter(1, "v1")
        ch2_v1 = make_5beat_chapter(2, "v1")
        ch2_v2 = make_5beat_chapter(2, "v2")

        tl1 = QuantizedChapterTimeline(
            chapter_index=1,
            fps=30,
            cumulative_drift_ms=0.0,
            scenes=[
                QuantizedSceneTiming(
                    scene_id=f"ch01_sc{i + 1:02d}",
                    chapter_index=1,
                    audio_sha256=_sample_sha(f"1_{i}"),
                    raw_audio_ms=9800.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=350,
                    absorbed_fraction_ms=0.0,
                    start_frame=i * 315,
                    duration_frames=315,
                    end_frame=(i + 1) * 315,
                    word_timings=[
                        WordTimestamp(
                            word="Kahneman",
                            start_ms=100.0,
                            end_ms=600.0,
                            start_frame=3,
                            end_frame=18,
                        )
                    ],
                )
                for i in range(5)
            ],
        )
        tl2 = QuantizedChapterTimeline(
            chapter_index=2,
            fps=30,
            cumulative_drift_ms=0.0,
            scenes=[
                QuantizedSceneTiming(
                    scene_id=f"ch02_sc{i + 1:02d}",
                    chapter_index=2,
                    audio_sha256=_sample_sha(f"2_{i}"),
                    raw_audio_ms=9800.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=350,
                    absorbed_fraction_ms=0.0,
                    start_frame=1575 + i * 315,
                    duration_frames=315,
                    end_frame=1575 + (i + 1) * 315,
                )
                for i in range(5)
            ],
        )

        # Ensure SceneVisualPlanItem strictly forbids start_frame / duration_frames
        with self.assertRaises(Exception):
            SceneVisualPlanItem.model_validate(
                {
                    "scene_id": "ch01_sc01",
                    "component": "ColdOpenHook",
                    "headline": "Test",
                    "start_frame": 0,
                }
            )

        llm_calls: list[int] = []

        def director_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            body = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            prompt = body["contents"][0]["parts"][0]["text"]
            ch_idx = 1 if "Chapter 1:" in prompt else 2
            llm_calls.append(ch_idx)

            if ch_idx == 1:
                plan = {
                    "chapter_index": 1,
                    "scenes": [
                        {
                            "scene_id": "ch01_sc01",
                            "component": "ColdOpenHook",
                            "headline": "Why $100 Losses Sting Twice",
                            "subtext": "Asymmetric risk curves around zero",
                            "data_payload": {"promise_label": "2:1 Pain Ratio"},
                            "media_query": "behavioral economics study",
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch01_sc02",
                            "component": "AnimatedDataChart",
                            "headline": "Subjective Utility Curve",
                            "subtext": "Losses drop twice as steeply as gains",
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
                            "subtext": "Daniel Kahneman on prospect theory",
                            "data_payload": {
                                "book_title": "Thinking, Fast and Slow",
                                "author": "Daniel Kahneman",
                            },
                            "book_title": "Thinking, Fast and Slow",
                            "book_author": "Daniel Kahneman",
                            "fallback_motif": "book_emblem",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch01_sc04",
                            "component": "SplitComparison",
                            "headline": "Coin Flip Dilemma",
                            "subtext": "Expected value vs emotional pain",
                            "data_payload": {
                                "left_title": "Gain Framing",
                                "right_title": "Loss Framing",
                                "left_points": ["+$150 upside"],
                                "right_points": ["-$100 downside hurts 2x"],
                            },
                            "fallback_motif": "balance_scale",
                            "pattern_interrupt": True,
                        },
                        {
                            "scene_id": "ch01_sc05",
                            "component": "KineticQuoteReveal",
                            "headline": "Losses Loom Larger",
                            "subtext": "Kahneman & Tversky, 1979",
                            "data_payload": {
                                "quote_text": "Losses loom larger than gains.",
                                "emphasis_words": ["Losses", "larger"],
                            },
                            "fallback_motif": "dossier_frame",
                            "pattern_interrupt": False,
                        },
                    ],
                }
            else:
                plan = {
                    "chapter_index": 2,
                    "scenes": [
                        {
                            "scene_id": "ch02_sc01",
                            "component": "KineticQuoteReveal",
                            "headline": "The Mug Valuation Gap",
                            "subtext": "Ownership doubles perceived value",
                            "data_payload": {
                                "quote_text": "Sellers demanded double buyers' offers.",
                                "emphasis_words": ["double"],
                            },
                            "fallback_motif": "dossier_frame",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch02_sc02",
                            "component": "AnimatedDataChart",
                            "headline": "Mug Experiment Prices",
                            "subtext": "Cornell laboratory trial medians",
                            "data_payload": {
                                "series": [
                                    {"label": "Buyers", "value": 2.87},
                                    {"label": "Sellers", "value": 7.12},
                                ]
                            },
                            "fallback_motif": "compound_curve",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch02_sc03",
                            "component": "SplitComparison",
                            "headline": "Buyer vs Seller Mind",
                            "subtext": "Same ceramic mug, opposite anchors",
                            "data_payload": {
                                "left_title": "Choosers",
                                "right_title": "Owners",
                                "left_points": ["Valued around $3"],
                                "right_points": ["Demanded over $7"],
                            },
                            "fallback_motif": "balance_scale",
                            "pattern_interrupt": True,
                        },
                        {
                            "scene_id": "ch02_sc04",
                            "component": "BookCitationCard",
                            "headline": "Misbehaving",
                            "subtext": "Richard Thaler on endowment effect",
                            "data_payload": {
                                "book_title": "Misbehaving",
                                "author": "Richard Thaler",
                            },
                            "book_title": "Misbehaving",
                            "book_author": "Richard Thaler",
                            "fallback_motif": "book_emblem",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch02_sc05",
                            "component": "KineticQuoteReveal",
                            "headline": "Reference Point Matters",
                            "subtext": "Change the anchor to reset fear",
                            "data_payload": {
                                "quote_text": "Value lives in the change from zero.",
                                "emphasis_words": ["change"],
                            },
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": False,
                        },
                    ],
                }
            return _gemini_json_response(plan)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            audio_dir = root / "audio"
            _make_pcm48k_wav(audio_dir / "chapter_01_voice.wav", 1575)
            _make_pcm48k_wav(audio_dir / "chapter_02_voice.wav", 1575)

            creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-test-dir-111", 10)]
            llm = TrackBLLMClient(
                creds, min_interval_sec=0.0, sleep_fn=lambda _: None, transport_fn=director_transport
            )

            def no_net(req: object, timeout: float = 15.0) -> _MockHTTPResponse:
                raise OSError("offline test")

            out_dir = root / "out1"
            resolver = TrackBMediaResolver(
                cache=cache, assets_dir=out_dir / "assets", http_opener=no_net
            )
            res1 = build_visual_ir(
                config=config,
                ast=ast,
                chapters=[ch1, ch2_v1],
                timelines=[tl1, tl2],
                llm=llm,
                cache=cache,
                out_dir=out_dir,
                media_resolver=resolver,
                audio_dir=audio_dir,
            )

            ir1: VisualIR = res1["visual_ir"]
            self.assertTrue(res1["lint_report"].passed)
            self.assertEqual(ir1.total_frames, 3150)
            self.assertEqual(ir1.scenes[0].component, "KineticTitleCard")
            self.assertIn("word_timings", ir1.scenes[0].data_payload)
            self.assertEqual(res1["cache_hits"], 0)
            self.assertEqual(res1["cache_misses"], 2)
            self.assertEqual(llm_calls, [1, 2])
            self.assertTrue(res1["visual_ir_path"].is_file())
            self.assertTrue(res1["storyboard_html"].is_file())
            self.assertTrue(res1["storyboard_manifest"].is_file())
            self.assertIn("KineticTitleCard", res1["storyboard_html"].read_text(encoding="utf-8"))
            self.assertEqual(
                [s.start_frame for s in ir1.scenes],
                [i * 315 for i in range(10)],
            )
            self.assertTrue(all(s.duration_frames == 315 for s in ir1.scenes))

            # Re-run after editing ONLY Chapter 2 -> Chapter 1 hits cache, Chapter 2 misses!
            llm_calls.clear()
            out_dir2 = root / "out2"
            resolver2 = TrackBMediaResolver(
                cache=cache, assets_dir=out_dir2 / "assets", http_opener=no_net
            )
            res2 = build_visual_ir(
                config=config,
                ast=ast,
                chapters=[ch1, ch2_v2],
                timelines=[tl1, tl2],
                llm=llm,
                cache=cache,
                out_dir=out_dir2,
                media_resolver=resolver2,
                audio_dir=audio_dir,
            )
            self.assertEqual(res2["cache_hits"], 1)
            self.assertEqual(res2["cache_misses"], 1)
            self.assertEqual(llm_calls, [2])
            self.assertTrue(res2["lint_report"].passed)

    def test_bounded_lint_repair_and_fail_fast_static_lint_error(self) -> None:
        config = TrackBJobConfig(
            episode_slug="repair-flow",
            topic="Testing bounded 1-pass static lint auto-repair",
            target_duration_sec=105,
        )
        ast = NarrativeAST(
            first_5s_promise_hook="Why one visual flaw triggers surgical repair.",
            hook_0_to_30s="Linter inspects visual scenes before any render runs.",
            target_wpm=155,
            chapters=[
                ChapterOutline(
                    chapter_index=1,
                    title="Linter Gate",
                    re_hook_open_loop="Will the repair pass fix the cliché?",
                    estimated_words=60,
                    key_claims=["Static lint catches clichés before render."],
                )
            ],
        )
        ch1 = ChapterScript(
            chapter_index=1,
            title="Linter Gate",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="First beat verifies ColdOpenHook.",
                    pause_after_ms=250,
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="Second beat verifies chart payload.",
                    pause_after_ms=450,
                ),
            ],
        )
        tl1 = QuantizedChapterTimeline(
            chapter_index=1,
            fps=30,
            cumulative_drift_ms=0.0,
            scenes=[
                QuantizedSceneTiming(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    audio_sha256=_sample_sha("r1"),
                    raw_audio_ms=4000.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=250,
                    start_frame=0,
                    duration_frames=150,
                    end_frame=150,
                ),
                QuantizedSceneTiming(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    audio_sha256=_sample_sha("r2"),
                    raw_audio_ms=4000.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=450,
                    start_frame=150,
                    duration_frames=150,
                    end_frame=300,
                ),
            ],
        )

        # 1. Pass 1 emits banned cliché -> bounded 1 repair pass cleans it cleanly
        attempts = {"count": 0}

        def repair_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            attempts["count"] += 1
            headline = (
                "We delve into risk math" if attempts["count"] == 1 else "Risk Math Exposed"
            )
            return _gemini_json_response(
                {
                    "chapter_index": 1,
                    "scenes": [
                        {
                            "scene_id": "ch01_sc01",
                            "component": "ColdOpenHook",
                            "headline": headline,
                            "subtext": "Clean editorial subtext",
                            "data_payload": {"promise_label": "Risk Ratio"},
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": "ch01_sc02",
                            "component": "AnimatedDataChart",
                            "headline": "Measured Pain Curve",
                            "subtext": "Empirical results",
                            "data_payload": {
                                "series": [
                                    {"label": "A", "value": 10},
                                    {"label": "B", "value": 25},
                                ]
                            },
                            "fallback_motif": "compound_curve",
                            "pattern_interrupt": True,
                        },
                    ],
                }
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-repair-222", 10)]
            llm = TrackBLLMClient(
                creds, min_interval_sec=0.0, sleep_fn=lambda _: None, transport_fn=repair_transport
            )
            res = build_visual_ir(
                config=config,
                ast=ast,
                chapters=[ch1],
                timelines=[tl1],
                llm=llm,
                cache=ContentAddressedCache(root=root / "cache_ok"),
                out_dir=root / "out_ok",
                media_resolver=TrackBMediaResolver(
                    cache=ContentAddressedCache(root=root / "cache_ok"),
                    assets_dir=root / "out_ok" / "assets",
                    http_opener=lambda req, timeout=15.0: (_ for _ in ()).throw(OSError("offline")),
                ),
            )
            self.assertEqual(attempts["count"], 2)
            self.assertEqual(res["repairs_attempted"], 1)
            self.assertTrue(res["lint_report"].passed)

            # 2. Persistent violation raises StaticLintError after max 1 repair pass
            def always_bad_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
                return _gemini_json_response(
                    {
                        "chapter_index": 1,
                        "scenes": [
                            {
                                "scene_id": "ch01_sc01",
                                "component": "ColdOpenHook",
                                "headline": "Unlock this game-changer",
                                "subtext": "Persistent cliché",
                                "data_payload": {"promise_label": "Hook"},
                                "fallback_motif": "grid_radar",
                            },
                            {
                                "scene_id": "ch01_sc02",
                                "component": "AnimatedDataChart",
                                "headline": "Valid Headline",
                                "subtext": "Short",
                                "data_payload": {"series": [1]},  # Invalid < 2 points
                                "fallback_motif": "compound_curve",
                            },
                        ],
                    }
                )

            bad_llm = TrackBLLMClient(
                creds, min_interval_sec=0.0, sleep_fn=lambda _: None, transport_fn=always_bad_transport
            )
            with self.assertRaises(StaticLintError) as exc_ctx:
                build_visual_ir(
                    config=config,
                    ast=ast,
                    chapters=[ch1],
                    timelines=[tl1],
                    llm=bad_llm,
                    cache=ContentAddressedCache(root=root / "cache_fail"),
                    out_dir=root / "out_fail",
                    media_resolver=TrackBMediaResolver(
                        cache=ContentAddressedCache(root=root / "cache_fail"),
                        assets_dir=root / "out_fail" / "assets",
                        http_opener=lambda req, timeout=15.0: (_ for _ in ()).throw(OSError("offline")),
                    ),
                )
            self.assertFalse(exc_ctx.exception.report.passed)
            self.assertEqual(bad_llm.calls_made, 2)  # initial + max 1 repair pass

    def test_cli_help_and_book_cover_lookup(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        proc = subprocess.run(
            [sys.executable, "-B", "-m", "track_b.visual_director", "--help"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        self.assertIn("--config-json", proc.stdout)
        self.assertIn("--ast-json", proc.stdout)
        self.assertIn("--chapters-json", proc.stdout)
        self.assertIn("--timelines-json", proc.stdout)
        self.assertIn("--out-dir", proc.stdout)
        self.assertIn("--mvp-only", proc.stdout)

        # Verify Google Books -> Open Library book cover resolution
        cover_png = _make_png_bytes(320, 480)

        def book_opener(req: object, timeout: float = 15.0) -> _MockHTTPResponse:
            url = getattr(req, "full_url", str(req))
            if "googleapis.com/books/v1/volumes" in url:
                return _MockHTTPResponse(
                    json.dumps({"items": []}).encode("utf-8")
                )
            if "openlibrary.org/search.json" in url:
                return _MockHTTPResponse(
                    json.dumps({"docs": [{"cover_i": 823456}]}).encode("utf-8")
                )
            if "covers.openlibrary.org/b/id/823456-L.jpg" in url:
                return _MockHTTPResponse(cover_png)
            return _MockHTTPResponse(b"", status=404)

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            resolver = TrackBMediaResolver(
                cache=cache,
                assets_dir=root / "assets",
                http_opener=book_opener,
            )
            book_res = resolver.resolve_scene_asset(
                scene_id="ch01_sc03",
                query=None,
                component="BookCitationCard",
                fallback_motif="book_emblem",
                book_title="Thinking, Fast and Slow",
                book_author="Daniel Kahneman",
            )
            self.assertEqual(book_res["source"], "open_library")
            self.assertFalse(book_res["is_fallback"])
            self.assertEqual((book_res["width"], book_res["height"]), (320, 480))
            self.assertEqual(
                sha256_file(Path(book_res["asset_ref"])),
                book_res["sha256"],
            )

    def test_chapter_visual_plan_draft_normalizes_llm_key_aliases(self) -> None:
        # 1. Canonical scene_id + component payload validates cleanly
        canonical_payload = {
            "chapter_index": 1,
            "scenes": [
                {
                    "scene_id": "ch01_sc01",
                    "component": "KineticTitleCard",
                    "headline": "Why $100 Losses Sting Twice",
                    "subtext": "Asymmetric risk curves around zero",
                    "data_payload": {"promise_label": "2:1 Pain Ratio"},
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": "ch01_sc02",
                    "component": "SplitComparison",
                    "headline": "Gain vs Loss Framing",
                    "subtext": "Identical stakes trigger opposite choices",
                    "data_payload": {
                        "left_title": "Gain",
                        "right_title": "Loss",
                        "left_points": ["+$100 joy"],
                        "right_points": ["-$100 pain"],
                    },
                    "fallback_motif": "balance_scale",
                    "pattern_interrupt": True,
                },
            ],
        }
        canonical = ChapterVisualPlanDraft.model_validate(canonical_payload)
        self.assertEqual([s.scene_id for s in canonical.scenes], ["ch01_sc01", "ch01_sc02"])
        self.assertEqual(
            [s.component for s in canonical.scenes],
            ["KineticTitleCard", "SplitComparison"],
        )

        # 2. LLM alias payload (id / sceneId + visual_component / component_name / component_type / type)
        alias_payload = {
            "chapter_index": 1,
            "scenes": [
                {
                    "id": "ch01_sc01",
                    "visual_component": "KineticTitleCard",
                    "headline": "Why $100 Losses Sting Twice",
                    "subtext": "Asymmetric risk curves around zero",
                    "data_payload": {"promise_label": "2:1 Pain Ratio"},
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                },
                {
                    "sceneId": "ch01_sc02",
                    "component_name": "SplitComparison",
                    "headline": "Gain vs Loss Framing",
                    "subtext": "Identical stakes trigger opposite choices",
                    "data_payload": {
                        "left_title": "Gain",
                        "right_title": "Loss",
                        "left_points": ["+$100 joy"],
                        "right_points": ["-$100 pain"],
                    },
                    "fallback_motif": "balance_scale",
                    "pattern_interrupt": True,
                },
                {
                    "sceneId": "ch01_sc03",
                    "type": "QuoteSpotlight",
                    "headline": "Losses Loom Larger",
                    "subtext": "Kahneman & Tversky, 1979",
                    "data_payload": {
                        "quote_text": "Losses loom larger than gains.",
                        "attribution": "Kahneman & Tversky",
                        "emphasis_words": ["Losses"],
                    },
                    "fallback_motif": "dossier_frame",
                    "pattern_interrupt": False,
                },
                {
                    "id": "ch01_sc04",
                    "component_type": "DataBarChart",
                    "headline": "Pain vs Gain Magnitude",
                    "subtext": "Empirical 2:1 asymmetry ratio",
                    "data_payload": {
                        "series": [
                            {"label": "Gain", "value": 10},
                            {"label": "Loss", "value": 20},
                        ],
                        "unit": "pts",
                    },
                    "fallback_motif": "compound_curve",
                    "pattern_interrupt": False,
                },
                {
                    "scene_id": None,
                    "id": "ch01_sc05",
                    "component": None,
                    "visual_component": "ColdOpenHook",
                    "headline": "Legacy Alias Coerced",
                    "subtext": "Coerces cleanly after key normalization",
                    "data_payload": {"promise_label": "Legacy Coercion"},
                    "fallback_motif": "grid_radar",
                    "pattern_interrupt": False,
                },
            ],
        }
        snapshot_before = json.loads(json.dumps(alias_payload))
        aliased = ChapterVisualPlanDraft.model_validate(alias_payload)
        self.assertEqual(alias_payload, snapshot_before)
        self.assertEqual(
            [s.scene_id for s in aliased.scenes],
            ["ch01_sc01", "ch01_sc02", "ch01_sc03", "ch01_sc04", "ch01_sc05"],
        )
        self.assertEqual(
            [s.component for s in aliased.scenes],
            [
                "KineticTitleCard",
                "SplitComparison",
                "QuoteSpotlight",
                "DataBarChart",
                "KineticTitleCard",
            ],
        )

        # JSON string validation also normalizes cleanly
        aliased_from_json = ChapterVisualPlanDraft.model_validate_json(json.dumps(alias_payload))
        self.assertEqual(
            [s.scene_id for s in aliased_from_json.scenes],
            ["ch01_sc01", "ch01_sc02", "ch01_sc03", "ch01_sc04", "ch01_sc05"],
        )

        # 3. extra="forbid" remains intact for truly unknown fields & forbidden timing fields
        with self.assertRaises(ValidationError) as extra_ctx:
            ChapterVisualPlanDraft.model_validate(
                {
                    "chapter_index": 1,
                    "scenes": [
                        {
                            "id": "ch01_sc01",
                            "visual_component": "KineticTitleCard",
                            "headline": "Extra Field Must Fail",
                            "unexpected_llm_key": "should_fail",
                        }
                    ],
                }
            )
        self.assertTrue(
            any(err["type"] == "extra_forbidden" for err in extra_ctx.exception.errors())
        )
        with self.assertRaises(ValidationError) as timing_ctx:
            ChapterVisualPlanDraft.model_validate(
                {
                    "chapter_index": 1,
                    "scenes": [
                        {
                            "sceneId": "ch01_sc01",
                            "type": "KineticTitleCard",
                            "headline": "Timing Math Must Fail",
                            "start_frame": 0,
                        }
                    ],
                }
            )
        self.assertTrue(
            any(err["type"] == "extra_forbidden" for err in timing_ctx.exception.errors())
        )

        # 4. End-to-end compile via TrackBLLMClient requires zero schema repair retries
        cfg = TrackBJobConfig(
            episode_slug="alias-normalization-e2e",
            topic="Testing LLM scene alias normalization in Pass-4 visual director",
            target_duration_sec=105,
        )
        ast = NarrativeAST(
            first_5s_promise_hook="Why losses feel twice as sharp as equivalent gains.",
            hook_0_to_30s="Behavioral economics proved risk asymmetry in controlled lab trials.",
            target_wpm=155,
            chapters=[
                ChapterOutline(
                    chapter_index=1,
                    title="Asymmetry",
                    re_hook_open_loop="Why do coin flips stall rational bets?",
                    estimated_words=60,
                    key_claims=["Loss aversion sits near 2:1."],
                )
            ],
        )
        ch = ChapterScript(
            chapter_index=1,
            title="Asymmetry",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="Losing one hundred dollars hurts twice as much as winning one hundred.",
                    pause_after_ms=250,
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="Experimental choices flip sharply between gain framing and loss framing.",
                    pause_after_ms=450,
                ),
            ],
        )
        tl = QuantizedChapterTimeline(
            chapter_index=1,
            fps=30,
            cumulative_drift_ms=0.0,
            scenes=[
                QuantizedSceneTiming(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    audio_sha256=_sample_sha("alias_1"),
                    raw_audio_ms=4000.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=250,
                    start_frame=0,
                    duration_frames=150,
                    end_frame=150,
                ),
                QuantizedSceneTiming(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    audio_sha256=_sample_sha("alias_2"),
                    raw_audio_ms=4000.0,
                    tail_buffer_ms=160.0,
                    pause_after_ms=450,
                    start_frame=150,
                    duration_frames=150,
                    end_frame=300,
                ),
            ],
        )

        # Verify visual director prompt explicitly requires exact keys scene_id & component
        built_prompt = _build_visual_prompt(
            cfg, ast, ch, tl, mvp_only=False, is_first_chapter=True
        )
        self.assertIn("scene_id", _VISUAL_SYSTEM_PROMPT)
        self.assertIn("component", _VISUAL_SYSTEM_PROMPT)
        self.assertNotIn("visual_component", _VISUAL_SYSTEM_PROMPT)
        self.assertIsNone(re.search(r"\bid\b", _VISUAL_SYSTEM_PROMPT))

        self.assertIn('"scene_id":', built_prompt)
        self.assertIn('"component":', built_prompt)
        self.assertIn(
            'Use EXACT keys "scene_id" and "component" for every scene. '
            'NEVER use "id", "sceneId", "visual_component", "component_name", or "type".',
            built_prompt,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            creds = [ProviderCredential("gemini", "env_gemini_primary", "AIza-alias-test-333", 10)]
            llm = TrackBLLMClient(
                creds,
                min_interval_sec=0.0,
                sleep_fn=lambda _: None,
                transport_fn=lambda _req, _timeout: _gemini_json_response(
                    {
                        "chapter_index": 1,
                        "scenes": [
                            {
                                "id": "ch01_sc01",
                                "visual_component": "KineticTitleCard",
                                "headline": "Why $100 Losses Sting Twice",
                                "subtext": "Asymmetric risk curves around zero",
                                "data_payload": {"promise_label": "2:1 Pain Ratio"},
                                "fallback_motif": "grid_radar",
                                "pattern_interrupt": False,
                            },
                            {
                                "id": "ch01_sc02",
                                "visual_component": "SplitComparison",
                                "headline": "Gain vs Loss Framing",
                                "subtext": "Opposite choices from identical math",
                                "data_payload": {
                                    "left_title": "Gain Frame",
                                    "right_title": "Loss Frame",
                                    "left_points": ["Risk-averse"],
                                    "right_points": ["Risk-seeking"],
                                },
                                "fallback_motif": "balance_scale",
                                "pattern_interrupt": True,
                            },
                        ],
                    }
                ),
            )
            res = build_visual_ir(
                config=cfg,
                ast=ast,
                chapters=[ch],
                timelines=[tl],
                llm=llm,
                cache=ContentAddressedCache(root=root / "cache"),
                out_dir=root / "out",
                media_resolver=TrackBMediaResolver(
                    cache=ContentAddressedCache(root=root / "cache"),
                    assets_dir=root / "out" / "assets",
                    http_opener=lambda req, timeout=15.0: (_ for _ in ()).throw(OSError("offline")),
                ),
            )
            self.assertTrue(res["lint_report"].passed)
            self.assertEqual(llm.calls_made, 1)
            self.assertEqual(llm.repairs_used, 0)
            self.assertEqual(
                [s.scene_id for s in res["visual_ir"].scenes],
                ["ch01_sc01", "ch01_sc02"],
            )
            self.assertEqual(
                [s.component for s in res["visual_ir"].scenes],
                ["KineticTitleCard", "SplitComparison"],
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
