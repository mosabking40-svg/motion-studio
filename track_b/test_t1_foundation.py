"""Self-contained unit test suite for Track-B T1 isolated foundation."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys
import tempfile
import time
import typing
import unittest

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pydantic import ValidationError

import track_b
from track_b.cache import (
    CHUNK_SIZE_BYTES,
    ContentAddressedCache,
    build_model_cache_key,
    build_shard_cache_key,
    build_stage_cache_key,
    canonical_json_bytes,
    sha256_data,
    sha256_file,
)
from track_b.schemas import (
    BANNED_AI_CLICHES,
    EXPANSION_VISUAL_COMPONENTS,
    MVP_VISUAL_COMPONENTS,
    SCHEMA_VERSION,
    VAULT_PASSPHRASE_MIN_LENGTH,
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    PackagingKit,
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    SceneBeat,
    ThumbnailBlueprint,
    TrackBJobConfig,
    VisualComponentType,
    VisualIR,
    VisualSceneNode,
    WordTimestamp,
    YouTubeChapterMark,
    find_banned_cliches,
)


def _sample_sha256(seed: str) -> str:
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


class TestTrackBSchemas(unittest.TestCase):
    """Verify Pydantic v2 IR contracts, cliché guardrails, and zero-drift invariants."""

    def test_package_constants_and_components(self) -> None:
        self.assertEqual(SCHEMA_VERSION, "1.2.0")
        self.assertEqual(track_b.SCHEMA_VERSION, SCHEMA_VERSION)
        self.assertEqual(VAULT_PASSPHRASE_MIN_LENGTH, 16)
        self.assertEqual(len(MVP_VISUAL_COMPONENTS), 5)
        self.assertEqual(len(EXPANSION_VISUAL_COMPONENTS), 9)
        union_args = typing.get_args(VisualComponentType)
        self.assertEqual(len(union_args), 14)
        self.assertEqual(
            set(union_args),
            set(MVP_VISUAL_COMPONENTS) | set(EXPANSION_VISUAL_COMPONENTS),
        )
        self.assertGreaterEqual(len(BANNED_AI_CLICHES), 12)

    def test_valid_schema_construction_and_json_roundtrip(self) -> None:
        config = TrackBJobConfig(
            episode_slug="milgram-obedience-study",
            topic="Why ordinary people obey authority against their conscience",
            target_duration_sec=120,
            voice_engine="kokoro",
            whisper_model="small.en",
        )
        self.assertEqual(config.fps, 30)
        self.assertEqual(config.width, 1920)
        self.assertEqual(config.height, 1080)
        self.assertEqual(
            TrackBJobConfig.model_validate_json(config.model_dump_json()), config
        )

        ast = NarrativeAST(
            first_5s_promise_hook="Sixty-five percent administered lethal voltage because a clipboard told them to.",
            hook_0_to_30s="In 1961, Yale volunteers walked into a basement room expecting a memory test.",
            target_wpm=155,
            chapters=[
                ChapterOutline(
                    chapter_index=1,
                    title="The Basement Dial",
                    re_hook_open_loop="What broke when the voice behind the wall went silent?",
                    estimated_words=180,
                    key_claims=["26 of 40 participants reached 450 volts."],
                )
            ],
        )
        self.assertEqual(NarrativeAST.model_validate_json(ast.model_dump_json()), ast)

        script = ChapterScript(
            chapter_index=1,
            title="The Basement Dial",
            beats=[
                SceneBeat(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    narration_text="A lab coat and a calm clipboard turned doubt into compliance.",
                    pause_after_ms=250,
                    sfx_cue="subtle_riser",
                    claims_grounded=["Milgram 1963 Yale Obedience Experiment"],
                    unverified_claims=[],
                ),
                SceneBeat(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    narration_text="When the protests stopped, almost everyone kept pressing the switch.",
                    pause_after_ms=650,
                    sfx_cue="low_boom",
                    claims_grounded=["65% reached maximum 450V mark"],
                    unverified_claims=[],
                ),
            ],
        )
        self.assertEqual(
            ChapterScript.model_validate_json(script.model_dump_json()), script
        )

        timeline = QuantizedChapterTimeline(
            chapter_index=1,
            fps=30,
            cumulative_drift_ms=0.0,
            scenes=[
                QuantizedSceneTiming(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    audio_sha256=_sample_sha256("sc01"),
                    raw_audio_ms=3412.5,
                    tail_buffer_ms=80.0,
                    pause_after_ms=250,
                    absorbed_fraction_ms=-9.17,
                    start_frame=0,
                    duration_frames=112,
                    end_frame=112,
                    word_timings=[
                        WordTimestamp(
                            word="clipboard",
                            start_ms=420.0,
                            end_ms=890.0,
                            start_frame=12,
                            end_frame=27,
                        )
                    ],
                ),
                QuantizedSceneTiming(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    audio_sha256=_sample_sha256("sc02"),
                    raw_audio_ms=3100.0,
                    tail_buffer_ms=50.0,
                    pause_after_ms=650,
                    absorbed_fraction_ms=0.0,
                    start_frame=112,
                    duration_frames=114,
                    end_frame=226,
                    word_timings=[],
                ),
            ],
        )
        self.assertEqual(timeline.total_frames, 226)
        self.assertEqual(
            QuantizedChapterTimeline.model_validate_json(timeline.model_dump_json()),
            timeline,
        )

        visual_ir = VisualIR(
            schema_version="1.2.0",
            episode_slug="milgram-obedience-study",
            config=config,
            total_frames=226,
            chapter_hashes={"1": _sample_sha256("chapter1")},
            scenes=[
                VisualSceneNode(
                    scene_id="ch01_sc01",
                    chapter_index=1,
                    component="ColdOpenHook",
                    start_frame=0,
                    duration_frames=112,
                    headline="65% Obeyed to 450 Volts",
                    subtext="Yale Basement Trial, 1961",
                    data_payload={"metric": 65, "unit": "%"},
                    asset_ref=None,
                    fallback_motif="voltage-dial-grid",
                    pattern_interrupt=False,
                    max_headline_chars=60,
                    max_subtext_chars=120,
                ),
                VisualSceneNode(
                    scene_id="ch01_sc02",
                    chapter_index=1,
                    component="PsychExperimentCard",
                    start_frame=112,
                    duration_frames=114,
                    headline="Authority Overrides Conscience",
                    subtext="Silent room compliance rate remained 65%.",
                    data_payload={"sample_size": 40},
                    asset_ref="assets/milgram-dial.png",
                    fallback_motif="dossier-card",
                    pattern_interrupt=True,
                    max_headline_chars=60,
                    max_subtext_chars=120,
                ),
            ],
            chapters_manifest=[{"chapter_index": 1, "start_frame": 0, "end_frame": 226}],
        )
        self.assertEqual(
            VisualIR.model_validate_json(visual_ir.model_dump_json()), visual_ir
        )

        packaging = PackagingKit(
            titles=[
                "Why 65% Obeyed a Deadly Order",
                "The Basement Experiment That Exposed Obedience",
                "How One Clipboard Breaks Moral Judgment",
                "The Shocking Truth Behind Milgram's 450V Test",
                "Why Normal People Follow Unjust Commands",
            ],
            thumbnail_blueprints=[
                ThumbnailBlueprint(
                    concept_name="Voltage Dial Stark Contrast",
                    focal_subject="Close-up of 450V metal switch dial",
                    contrast_scheme="Amber warning glow on obsidian slate",
                    overlay_text="65% OBEYED",
                ),
                ThumbnailBlueprint(
                    concept_name="Silent Researcher Shadow",
                    focal_subject="Silhouette holding clipboard behind glass",
                    contrast_scheme="Cold tungsten white vs deep crimson",
                    overlay_text="WOULD YOU STOP?",
                ),
                ThumbnailBlueprint(
                    concept_name="Split Authority Paradox",
                    focal_subject="Split portrait of calm clerk and shocked dial",
                    contrast_scheme="Ivory paper vs charcoal black",
                    overlay_text="THE 450V LIE",
                ),
            ],
            first_5s_alignment_verdict=True,
            youtube_description="An archival breakdown of Stanley Milgram's 1961 Yale obedience study.",
            youtube_chapters=[
                YouTubeChapterMark(
                    timestamp_mmss="00:00", start_sec=0, title="The 450-Volt Premise"
                ),
                YouTubeChapterMark(
                    timestamp_mmss="01:15", start_sec=75, title="The Lab Coat Effect"
                ),
            ],
        )
        self.assertEqual(
            PackagingKit.model_validate_json(packaging.model_dump_json()), packaging
        )

    def test_extra_fields_forbidden_on_ir_models(self) -> None:
        with self.assertRaises(ValidationError):
            TrackBJobConfig(
                episode_slug="valid-slug",
                topic="Valid documentary topic",
                unexpected_field="should-fail",  # type: ignore[call-arg]
            )
        with self.assertRaises(ValidationError):
            SceneBeat(
                scene_id="sc01",
                chapter_index=1,
                narration_text="Clean documentary prose.",
                extra_prop=123,  # type: ignore[call-arg]
            )

    def test_banned_ai_cliches_rejected_with_clear_error(self) -> None:
        for cliché_text, expected in [
            ("Let us delve into the archive.", "delve"),
            ("This study was a true game-changer for sociology.", "game-changer"),
            (
                "In today's fast-paced world, authority shapes behavior.",
                "in today's fast-paced world",
            ),
            ("It\u2019s important to note that silence persisted.", "it's important to note"),
        ]:
            with self.subTest(expected=expected):
                detected = find_banned_cliches(cliché_text)
                self.assertIn(expected, detected)
                with self.assertRaises(ValidationError) as ctx:
                    SceneBeat(
                        scene_id="sc01",
                        chapter_index=1,
                        narration_text=cliché_text,
                    )
                self.assertIn(expected, str(ctx.exception).lower())

        clean_text = (
            "Psychologists examined opinion mapping and subtle shifts in compliance."
        )
        self.assertEqual(find_banned_cliches(clean_text), [])
        beat = SceneBeat(scene_id="sc02", chapter_index=1, narration_text=clean_text)
        self.assertEqual(beat.narration_text, clean_text)

    def test_timeline_rejects_nonzero_drift_and_broken_continuity(self) -> None:
        s0 = QuantizedSceneTiming(
            scene_id="sc01",
            chapter_index=1,
            audio_sha256=_sample_sha256("s0"),
            raw_audio_ms=1000.0,
            start_frame=0,
            duration_frames=30,
            end_frame=30,
        )
        s1_valid = QuantizedSceneTiming(
            scene_id="sc02",
            chapter_index=1,
            audio_sha256=_sample_sha256("s1"),
            raw_audio_ms=1000.0,
            start_frame=30,
            duration_frames=30,
            end_frame=60,
        )

        # Reject cumulative_drift_ms != 0.0 (zero tolerance)
        with self.assertRaises(ValidationError):
            QuantizedChapterTimeline(
                chapter_index=1,
                fps=30,
                cumulative_drift_ms=0.0001,
                scenes=[s0, s1_valid],
            )

        # Reject broken continuity: scene[1].start_frame != scene[0].end_frame
        s1_gap = QuantizedSceneTiming(
            scene_id="sc02",
            chapter_index=1,
            audio_sha256=_sample_sha256("s1_gap"),
            raw_audio_ms=1000.0,
            start_frame=31,
            duration_frames=30,
            end_frame=61,
        )
        with self.assertRaises(ValidationError):
            QuantizedChapterTimeline(
                chapter_index=1,
                fps=30,
                cumulative_drift_ms=0.0,
                scenes=[s0, s1_gap],
            )

        # Reject invalid end_frame != start_frame + duration_frames
        with self.assertRaises(ValidationError):
            QuantizedSceneTiming(
                scene_id="sc_bad_math",
                chapter_index=1,
                audio_sha256=_sample_sha256("bad_math"),
                raw_audio_ms=1000.0,
                start_frame=0,
                duration_frames=30,
                end_frame=31,
            )

        # Reject invalid WordTimestamp ordering
        with self.assertRaises(ValidationError):
            WordTimestamp(
                word="inverted",
                start_ms=500.0,
                end_ms=400.0,
                start_frame=15,
                end_frame=15,
            )

    def test_packaging_rejects_oversized_thumbnail_overlay_and_bad_title_count(self) -> None:
        with self.assertRaises(ValidationError):
            ThumbnailBlueprint(
                concept_name="Too Many Words",
                focal_subject="Lab dial",
                contrast_scheme="High contrast",
                overlay_text="ONE TWO THREE FOUR FIVE",
            )

        valid_bp = ThumbnailBlueprint(
            concept_name="Exact Four Words",
            focal_subject="Lab dial",
            contrast_scheme="High contrast",
            overlay_text="THIS BROKE THE TEST",
        )
        self.assertEqual(len(valid_bp.overlay_text.split()), 4)

        with self.assertRaises(ValidationError):
            PackagingKit(
                titles=["Only One", "Only Two", "Only Three", "Only Four"],
                thumbnail_blueprints=[valid_bp, valid_bp, valid_bp],
                first_5s_alignment_verdict=True,
                youtube_description="Short description",
                youtube_chapters=[
                    YouTubeChapterMark(timestamp_mmss="00:00", start_sec=0, title="Intro")
                ],
            )


class TestTrackBCache(unittest.TestCase):
    """Verify SHA-256 determinism, namespace isolation, atomic store, and pruning."""

    def test_canonical_hashing_determinism_across_key_permutations(self) -> None:
        payload_a = {
            "z": [1, 2, {"b": True, "a": "hello"}],
            "a": "world",
            "m": {"y": 10, "x": 20},
        }
        payload_b = {
            "m": {"x": 20, "y": 10},
            "a": "world",
            "z": [1, 2, {"a": "hello", "b": True}],
        }
        self.assertEqual(canonical_json_bytes(payload_a), canonical_json_bytes(payload_b))
        self.assertEqual(sha256_data(payload_a), sha256_data(payload_b))

        cfg = TrackBJobConfig(episode_slug="determinism-check", topic="Determinism check")
        self.assertEqual(sha256_data(cfg), sha256_data(cfg.model_dump(mode="json")))

    def test_chunked_sha256_file_matches_full_digest(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            large_file = Path(tmpdir) / "large_audio.wav"
            raw_bytes = (b"TRACKB_WAVE_FRAME_" * 10_000) + b"\x00\xff\x13"
            self.assertGreater(len(raw_bytes), CHUNK_SIZE_BYTES * 2)
            large_file.write_bytes(raw_bytes)
            self.assertEqual(
                sha256_file(large_file),
                hashlib.sha256(raw_bytes).hexdigest(),
            )

    def test_namespace_key_builders(self) -> None:
        model_key = build_model_cache_key("ubuntu-latest", "3.11", "kokoro-v1")
        self.assertEqual(model_key, "track-b-models-ubuntu-latest-py3.11-kokoro-v1")

        stage_key_1 = build_stage_cache_key("script", {"b": 2, "a": 1})
        stage_key_2 = build_stage_cache_key("script", {"a": 1, "b": 2})
        self.assertEqual(stage_key_1, stage_key_2)
        self.assertRegex(stage_key_1, r"^track-b-script-[a-f0-9]{20}$")

        audio_digest = _sample_sha256("chapter-audio")
        shard_key_1 = build_shard_cache_key(
            "ep-one", 1, {"component": "ColdOpenHook", "frames": 90}, audio_digest, "r1"
        )
        shard_key_2 = build_shard_cache_key(
            "ep-one", 1, {"frames": 90, "component": "ColdOpenHook"}, audio_digest, "r1"
        )
        self.assertEqual(shard_key_1, shard_key_2)
        self.assertRegex(shard_key_1, r"^track-b-shard-[a-f0-9]{20}$")

    def test_atomic_put_get_and_prune_protects_models_namespace(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            cache = ContentAddressedCache(root=Path(tmpdir) / "cache_root")

            # Store static ML model artifact
            model_key = build_model_cache_key("linux", "3.11", "bundle-v1")
            src_model = Path(tmpdir) / "kokoro.onnx"
            src_model.write_bytes(b"MODEL_WEIGHTS" * 100)
            model_cached_path = cache.put_file(model_key, src_model)
            self.assertTrue(model_cached_path.is_file())
            self.assertEqual(cache.get_file(model_key), model_cached_path)

            # Force model's sidecar timestamp far into the past (30 days old)
            model_meta_path = cache.root / "models" / f"{model_key}.meta.json"
            model_meta = json.loads(model_meta_path.read_text(encoding="utf-8"))
            model_meta["created_at"] = time.time() - (30 * 86_400)
            model_meta["last_accessed_at"] = time.time() - (30 * 86_400)
            model_meta_path.write_text(json.dumps(model_meta), encoding="utf-8")

            # Store 3 shard/stage entries
            audio_digest = _sample_sha256("audio")
            shard_old_key = build_shard_cache_key(
                "ep", 1, {"idx": 1}, audio_digest, "r1"
            )
            shard_mid_key = build_shard_cache_key(
                "ep", 2, {"idx": 2}, audio_digest, "r1"
            )
            stage_new_key = build_stage_cache_key("tts", {"idx": 3})

            p_old = cache.put_json(shard_old_key, {"data": "A" * 400})
            p_mid = cache.put_json(shard_mid_key, {"data": "B" * 400})
            p_new = cache.put_json(stage_new_key, {"data": "C" * 400})

            now = time.time()
            # Age shard_old past 7 days; make shard_mid older than stage_new
            for key, ns, age_sec in [
                (shard_old_key, "shard", 9 * 86_400),
                (shard_mid_key, "shard", 3600),
                (stage_new_key, "stage", 10),
            ]:
                mpath = cache.root / ns / f"{key}.meta.json"
                meta = json.loads(mpath.read_text(encoding="utf-8"))
                meta["last_accessed_at"] = now - age_sec
                mpath.write_text(json.dumps(meta), encoding="utf-8")

            # Check no stray temp files remain
            leftover_tmps = list(cache.root.rglob("*.tmp"))
            self.assertEqual(leftover_tmps, [])

            # Prune to max_total_bytes allowing only 1 of the 400-byte JSON entries
            one_entry_size = p_new.stat().st_size
            result = cache.prune_shards(max_total_bytes=one_entry_size, max_age_days=7)

            self.assertEqual(result["evicted_count"], 2)
            self.assertEqual(result["remaining_bytes"], one_entry_size)
            self.assertGreaterEqual(result["freed_bytes"], one_entry_size * 2)

            # Oldest shards evicted, newest stage kept, and static model NEVER evicted
            self.assertIsNone(cache.get_json(shard_old_key))
            self.assertIsNone(cache.get_json(shard_mid_key))
            self.assertEqual(cache.get_json(stage_new_key), {"data": "C" * 400})
            self.assertTrue(p_new.is_file())
            self.assertFalse(p_old.exists())
            self.assertFalse(p_mid.exists())
            self.assertIsNotNone(cache.get_file(model_key))
            self.assertTrue(model_cached_path.is_file())

    def test_secret_key_rejection_guard_and_benign_words(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            cache = ContentAddressedCache(root=Path(tmpdir) / "cache_root")

            for bad_payload in [
                {"api_key": "never-store"},
                {"GEMINI_API_KEY": "never-store"},
                {"client_secret": "never-store"},
                {"authToken": "never-store"},
                {"db_password": "never-store"},
                {"vault_pin": "123456"},
            ]:
                with self.subTest(bad_payload=bad_payload):
                    with self.assertRaises(ValueError):
                        cache.put_json("track-b-test-0123456789abcdef0123", bad_payload)
                    with self.assertRaises(ValueError):
                        build_stage_cache_key("script", bad_payload)

            with self.assertRaises(ValueError):
                cache.put_json("my_secret_entry", {"ok": True})

            # Ensure benign words containing 'pin' substring ('opinion', 'mapping') pass
            benign = {"opinion": "neutral", "chapter_mapping": {"1": "ch01"}}
            key = build_stage_cache_key("ast", benign)
            cache.put_json(key, benign)
            self.assertEqual(cache.get_json(key), benign)


if __name__ == "__main__":
    unittest.main(verbosity=2)
