"""T9 Verification Suite: 14 Remotion components, 8-12m scale, channel rules & fallback."""

from __future__ import annotations

import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
import wave

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import ContentAddressedCache
from track_b.channel_loader import (
    BUILTIN_CHANNEL_PROFILES,
    extract_approved_learned_rules,
    format_channel_prompt_block,
    load_channel_profile_from_supabase,
    resolve_channel_profile,
)
from track_b.linter import COMPONENT_TEXT_BUDGETS, assert_visual_ir_valid, lint_visual_ir
from track_b.llm_client import ProviderCredential, TrackBLLMClient
from track_b.media_track_b import TrackBMediaResolver
from track_b.pipeline_cli import _build_cli_parser, _build_status_patch_fields, prepare_episode
from track_b.schemas import (
    ALL_VISUAL_COMPONENTS,
    DOCUMENTARY_8_12M_MAX_SEC,
    DOCUMENTARY_8_12M_MIN_SEC,
    EXPANSION_VISUAL_COMPONENTS,
    MVP_VISUAL_COMPONENTS,
    ChannelProfileConfig,
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    SceneBeat,
    TrackBJobConfig,
    VisualIR,
    VisualSceneNode,
    validate_documentary_duration_sec,
)

FPS = 30
from track_b.script_engine import recommended_chapter_bounds, run_script_pipeline
from track_b.visual_director import build_visual_ir
from track_b.voice_engine import TrackBVoiceEngine

REPO_ROOT = Path(__file__).resolve().parent.parent

EXPECTED_14_COMPONENTS = (
    "KineticTitleCard",
    "SplitComparison",
    "AnimatedStatCounter",
    "TimelineFlow",
    "MindMapDiagram",
    "QuoteSpotlight",
    "DataBarChart",
    "LineTrendGraph",
    "HighlightedDocument",
    "ProcessSteps",
    "ContrastCallout",
    "ChapterDivider",
    "FocusChecklist",
    "SummaryTakeawayCard",
)


def _sample_payload_for_component(comp: str) -> dict:
    samples = {
        "KineticTitleCard": {"promise_label": "CORE THESIS"},
        "SplitComparison": {
            "left_title": "Fast Habit",
            "right_title": "Deliberate Focus",
            "left_points": ["Low effort", "Automatic loop"],
            "right_points": ["High friction", "Sustained retention"],
        },
        "AnimatedStatCounter": {
            "value": 84.5,
            "unit": "%",
            "prefix": "",
            "label": "Participants changed choice framing",
            "context": "Controlled decision experiment across 1,200 trials.",
        },
        "TimelineFlow": {
            "events": [
                {"year": "1974", "label": "Heuristics Study", "detail": "Bias baseline mapped."},
                {"year": "1979", "label": "Prospect Theory", "detail": "2:1 loss curve published."},
                {"year": "2002", "label": "Nobel Prize", "detail": "Behavioral economics validated."},
            ]
        },
        "MindMapDiagram": {
            "center_node": "Loss Aversion",
            "center_label": "Loss Aversion",
            "branches": [
                {"label": "Status Quo Bias", "detail": "Clinging to default choices"},
                {"label": "Sunk Cost Trap", "detail": "Escalating losing commitments"},
                {"label": "Risk Seeking", "detail": "Gambling to avoid sure losses"},
            ],
        },
        "QuoteSpotlight": {
            "quote_text": "Losses loom larger than equivalent gains.",
            "attribution": "Kahneman & Tversky, 1979",
            "emphasis_words": ["Losses", "larger"],
        },
        "DataBarChart": {
            "series": [
                {"label": "Loss Frame", "value": 72},
                {"label": "Gain Frame", "value": 28},
            ],
            "unit": "%",
        },
        "LineTrendGraph": {
            "points": [
                {"label": "Yr 1", "value": 18},
                {"label": "Yr 3", "value": 44},
                {"label": "Yr 5", "value": 79},
            ],
            "unit": "%",
        },
        "HighlightedDocument": {
            "excerpt": "Subjects rejected symmetrical fifty-fifty gambles unless gains doubled losses.",
            "highlight_phrases": ["rejected symmetrical", "gains doubled losses"],
            "source_title": "Econometrica Prospect Study",
            "book_title": "Thinking, Fast and Slow",
            "author": "Daniel Kahneman",
        },
        "ProcessSteps": {
            "steps": [
                {"title": "Cue", "detail": "External trigger fires attention."},
                {"title": "Appraisal", "detail": "Reference point weighs loss risk."},
                {"title": "Choice", "detail": "Default option shields comfort."},
            ]
        },
        "ContrastCallout": {
            "myth": "People optimize expected dollar value objectively.",
            "reality": "Brains weight potential losses roughly twice as heavily.",
            "takeaway": "Reframing baseline zero changes decisions instantly.",
        },
        "ChapterDivider": {
            "chapter_number": 2,
            "chapter_title": "The Reference Point Illusion",
            "open_loop": "Why does raising stakes flip risk tolerance upside down?",
        },
        "FocusChecklist": {
            "items": [
                {"text": "Anchor zero reference explicitly", "checked": True},
                {"text": "Separate sunk cost from future EV", "checked": True},
                {"text": "Audit default opt-in framing", "checked": False},
            ]
        },
        "SummaryTakeawayCard": {
            "takeaways": [
                "Reference points steer perceived value more than totals.",
                "Separating narrow frames lowers knee-jerk risk aversion.",
            ],
            "action_prompt": "Pause before choosing when loss framing spikes urgency.",
        },
    }
    return dict(samples[comp])


def _make_pcm48k_wav(path: Path, frames: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    num_samples = int(round((frames / float(FPS)) * 48000))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(48000)
        wf.writeframes(b"\x00\x00" * num_samples)


class _FakeHTTPResponse:
    def __init__(self, status: int, payload: object) -> None:
        self.status = status
        self._body = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "_FakeHTTPResponse":
        return self

    def __exit__(self, *args: object) -> None:
        return None


class TestTrackBT9Expansion(unittest.TestCase):
    def test_1_all_14_components_schema_linter_and_remotion_router_parity(self) -> None:
        self.assertEqual(len(ALL_VISUAL_COMPONENTS), 14)
        self.assertEqual(set(ALL_VISUAL_COMPONENTS), set(EXPECTED_14_COMPONENTS))
        self.assertEqual(len(MVP_VISUAL_COMPONENTS) + len(EXPANSION_VISUAL_COMPONENTS), 14)

        for comp in EXPECTED_14_COMPONENTS:
            self.assertIn(comp, COMPONENT_TEXT_BUDGETS)
            node = VisualSceneNode(
                scene_id=f"sc_{comp.lower()}",
                chapter_index=1,
                component=comp,  # type: ignore[arg-type]
                start_frame=0,
                duration_frames=180,
                headline=f"{comp} Headline Verification",
                subtext="Empirical framing benchmark scene.",
                data_payload=_sample_payload_for_component(comp),
                fallback_motif="grid_radar",
            )
            self.assertEqual(node.component, comp)

        # Verify legacy alias normalization preserves backward compatibility
        legacy_node = VisualSceneNode(
            scene_id="legacy_sc",
            chapter_index=1,
            component="ColdOpenHook",  # type: ignore[arg-type]
            start_frame=0,
            duration_frames=150,
            headline="Legacy Hook Headline",
            data_payload={"promise_label": "PROMISE"},
            fallback_motif="grid_radar",
        )
        self.assertEqual(legacy_node.component, "KineticTitleCard")

        # Verify Remotion TrackBComposition.tsx + BroadcastScenes.tsx implement all 14 routes
        comp_tsx = (REPO_ROOT / "src" / "track_b" / "TrackBComposition.tsx").read_text(
            encoding="utf-8"
        )
        broadcast_tsx = (
            REPO_ROOT / "src" / "track_b" / "components" / "BroadcastScenes.tsx"
        ).read_text(encoding="utf-8")
        mvp_tsx = (
            REPO_ROOT / "src" / "track_b" / "components" / "MvpScenes.tsx"
        ).read_text(encoding="utf-8")
        routed_cases = set(re.findall(r'case\s+"([A-Za-z0-9_]+)"\s*:', comp_tsx))
        self.assertEqual(routed_cases, set(EXPECTED_14_COMPONENTS))
        for comp in EXPECTED_14_COMPONENTS:
            self.assertTrue(
                f"export const {comp}" in broadcast_tsx or f"export const {comp}" in mvp_tsx,
                f"Remotion component {comp} must be exported",
            )

    def test_2_linter_validates_full_14_component_600s_documentary(self) -> None:
        self.assertEqual(DOCUMENTARY_8_12M_MIN_SEC, 480)
        self.assertEqual(DOCUMENTARY_8_12M_MAX_SEC, 720)
        self.assertEqual(
            validate_documentary_duration_sec(600, pacing_profile="documentary_8_12m"),
            600,
        )
        with self.assertRaises(ValueError):
            validate_documentary_duration_sec(300, pacing_profile="documentary_8_12m")

        self.assertEqual(recommended_chapter_bounds(480), (6, 8))
        self.assertEqual(recommended_chapter_bounds(600), (6, 8))
        self.assertEqual(recommended_chapter_bounds(720), (7, 10))

        # Build a realistic 10-minute (600s = 18,000 frames) 7-chapter x 10-scene VisualIR
        cfg = TrackBJobConfig(
            episode_slug="ten-minute-psych-doc",
            topic="How cognitive anchors hijack everyday judgment over ten minutes",
            target_duration_sec=600,
            channel_slug="deep-psychology-en",
            channel_profile=ChannelProfileConfig.model_validate(
                BUILTIN_CHANNEL_PROFILES["deep-psychology-en"]
            ),
        )
        scenes: list[VisualSceneNode] = []
        timelines: list[QuantizedChapterTimeline] = []
        chapters_manifest: list[dict] = []
        chapter_hashes: dict[str, str] = {}
        cursor = 0
        # 7 chapters * 10 scenes = 70 scenes, ~257 frames average (~18,000 frames total = 600s)
        comp_cycle = list(EXPECTED_14_COMPONENTS)
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            for ch_idx in range(1, 8):
                ch_start = cursor
                ch_scenes_t: list[QuantizedSceneTiming] = []
                for sc_i in range(10):
                    if ch_idx == 1 and sc_i == 0:
                        comp = "KineticTitleCard"
                    elif sc_i == 0:
                        comp = "ChapterDivider"
                    else:
                        idx_pick = (ch_idx * 10 + sc_i) % len(comp_cycle)
                        comp = comp_cycle[idx_pick]
                    dur = 270 if (ch_idx == 7 and sc_i < 4) else 256
                    sc_id = f"ch{ch_idx:02d}_sc{sc_i + 1:02d}"
                    scenes.append(
                        VisualSceneNode(
                            scene_id=sc_id,
                            chapter_index=ch_idx,
                            component=comp,  # type: ignore[arg-type]
                            start_frame=cursor,
                            duration_frames=dur,
                            headline=f"Chapter {ch_idx} Scene {sc_i + 1} Signal",
                            subtext="Empirical cognitive mechanism insight.",
                            data_payload=_sample_payload_for_component(comp),
                            fallback_motif="grid_radar",
                            pattern_interrupt=(sc_i in (4, 9)),
                        )
                    )
                    pause_ms = 300 if sc_i % 2 == 0 else 550
                    ch_scenes_t.append(
                        QuantizedSceneTiming(
                            scene_id=sc_id,
                            chapter_index=ch_idx,
                            start_frame=cursor,
                            duration_frames=dur,
                            end_frame=cursor + dur,
                            raw_audio_ms=float((dur / FPS) * 1000.0 - pause_ms - 160.0),
                            tail_buffer_ms=160.0,
                            pause_after_ms=pause_ms,
                            absorbed_fraction_ms=0.0,
                            audio_sha256="a" * 64,
                            word_timings=[],
                        )
                    )
                    cursor += dur
                ch_frames = cursor - ch_start
                timelines.append(
                    QuantizedChapterTimeline(
                        chapter_index=ch_idx,
                        scenes=ch_scenes_t,
                    )
                )
                chapter_hashes[str(ch_idx)] = "c" * 64
                chapters_manifest.append(
                    {
                        "chapter_index": ch_idx,
                        "title": f"Act {ch_idx}",
                        "start_frame": ch_start,
                        "end_frame": cursor,
                        "duration_frames": ch_frames,
                        "shard_cache_key": f"track-b-shard-{ch_idx}",
                    }
                )
                _make_pcm48k_wav(root / f"chapter_{ch_idx:02d}_voice.wav", ch_frames)

            self.assertGreaterEqual(cursor, 480 * FPS)
            self.assertLessEqual(cursor, 720 * FPS)

            ir = VisualIR(
                episode_slug=cfg.episode_slug,
                config=cfg,
                total_frames=cursor,
                chapter_hashes=chapter_hashes,
                scenes=scenes,
                chapters_manifest=chapters_manifest,
            )
            report = assert_visual_ir_valid(
                ir,
                chapter_timelines=timelines,
                audio_dir=root,
                assets_root=root,
                mvp_only=False,
            )
            self.assertTrue(report.passed)

            # Verify missing payload keys trigger hard failure cleanly on new components
            bad_ir = ir.model_copy(
                update={
                    "scenes": [
                        ir.scenes[0],
                        ir.scenes[1].model_copy(
                            update={"component": "ContrastCallout", "data_payload": {}}
                        ),
                        *ir.scenes[2:],
                    ]
                }
            )
            bad_rep = lint_visual_ir(bad_ir, assets_root=root, mvp_only=False)
            self.assertFalse(bad_rep.passed)
            self.assertIn("INVALID_COMPONENT_PAYLOAD", [e.code for e in bad_rep.errors])

    def test_3_channel_loader_rule_injection_and_prepare_integration(self) -> None:
        raw_rules = [
            "Open with a sharp everyday contradiction",
            {"rule": "Anchor stats to human analogies", "approved": True},
            {"rule": "Ignored pending rule", "status": "pending"},
            {"rule": "Rejected clickbait", "approved": False},
            {"text": "Always cite landmark studies cleanly", "status": "approved"},
        ]
        approved = extract_approved_learned_rules(raw_rules)
        self.assertEqual(
            approved,
            [
                "Open with a sharp everyday contradiction",
                "Anchor stats to human analogies",
                "Always cite landmark studies cleanly",
            ],
        )

        # Supabase HTTP loader with secret masking
        seen_urls: list[str] = []
        supa_secret = "eyJ.mock-service-role-secret-xyz"
        fake_row = {
            "id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            "slug": "science-frontier-en",
            "name": "Science Frontier EN",
            "niche": "Frontier physics & biology documentaries",
            "tone_style": "Crisp, inquisitive documentary narration",
            "pacing_profile": "documentary_8_12m",
            "color_palette": {
                "bg": "#070B12",
                "surface": "#111A2B",
                "primary": "#22D3EE",
                "accent": "#F472B6",
                "text": "#F8FAFC",
            },
            "default_voice_engine": "edge_andrew",
            "default_target_duration_sec": 540,
            "learned_rules": raw_rules,
            "is_active": True,
        }

        def fake_open(req: object, timeout: float = 15.0) -> _FakeHTTPResponse:
            seen_urls.append(getattr(req, "full_url", ""))
            return _FakeHTTPResponse(200, [fake_row])

        mask_buf = io.StringIO()
        loaded = load_channel_profile_from_supabase(
            "science-frontier-en",
            supabase_url="https://mock.supabase.co",
            service_role_key=supa_secret,
            http_opener=fake_open,
            mask_stream=mask_buf,
        )
        self.assertIsNotNone(loaded)
        assert loaded is not None
        self.assertEqual(loaded.slug, "science-frontier-en")
        self.assertEqual(loaded.default_voice_engine, "edge_andrew")
        self.assertEqual(loaded.default_target_duration_sec, 540)
        self.assertEqual(loaded.learned_rules, approved)
        self.assertIn(f"::add-mask::{supa_secret}", mask_buf.getvalue())
        self.assertIn("track_b_channel_profiles", seen_urls[0])

        # Verify built-in defaults & prompt injection in script_engine + visual_director
        curious = resolve_channel_profile("curious-minds-en", supabase_url="", service_role_key="")
        self.assertIsNotNone(curious)
        assert curious is not None
        self.assertEqual(curious.default_voice_engine, "edge_andrew")
        self.assertEqual(curious.default_target_duration_sec, 480)

        captured_prompts: list[str] = []

        def mock_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            payload = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            user_text = payload["contents"][0]["parts"][0]["text"]
            captured_prompts.append(user_text)
            if "NarrativeAST JSON" in user_text:
                data = NarrativeAST(
                    first_5s_promise_hook="Why everyday intuition breaks under hidden gravity bends.",
                    hook_0_to_30s="Most people picture time ticking evenly, yet altitude changes clock speed.",
                    target_wpm=155,
                    chapters=[
                        ChapterOutline(
                            chapter_index=ch_i,
                            title=f"Gravity Chapter {ch_i}",
                            re_hook_open_loop=f"Wait until you see step {ch_i + 1} in orbit.",
                            estimated_words=110,
                            key_claims=[f"Clocks drift measurably in layer {ch_i}"],
                        )
                        for ch_i in range(1, 7)
                    ],
                ).model_dump(mode="json")
            elif "Pass 2 ChapterScript" in user_text or "Pass 3 Critic" in user_text:
                m_ch = re.search(r"chapter_index=(\d+)", user_text)
                ch_i = int(m_ch.group(1)) if m_ch else 1
                data = ChapterScript(
                    chapter_index=ch_i,
                    title=f"Gravity Chapter {ch_i}",
                    beats=[
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc01",
                            chapter_index=ch_i,
                            narration_text=f"Atomic clocks in zone {ch_i} tick faster than identical sea-level clocks.",
                            pause_after_ms=250,
                            claims_grounded=[f"Mountain clocks tick faster in zone {ch_i}"],
                        ),
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc02",
                            chapter_index=ch_i,
                            narration_text="Thirty-eight microseconds of daily satellite offset creates huge navigation error.",
                            pause_after_ms=450,
                            claims_grounded=["38 microseconds daily GPS offset"],
                        ),
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc03",
                            chapter_index=ch_i,
                            narration_text="Engineers baked general relativity directly inside every orbit timing circuit.",
                            pause_after_ms=650,
                            claims_grounded=["GPS corrects relativity continuously"],
                        ),
                    ],
                ).model_dump(mode="json")
            elif "PackagingKit JSON" in user_text:
                data = {
                    "titles": [
                        "Why Your Phone Uses Einstein Math Every Morning",
                        "How Mountain Clocks Tick Faster Than Ocean Clocks",
                        "The 38 Microsecond Bug That Breaks GPS Navigation",
                        "Gravity Bends Time Right Inside Your Pocket Map",
                        "Why Space Clocks Outrun Earth Clocks Every Single Day",
                    ],
                    "thumbnail_blueprints": [
                        {
                            "concept_name": f"Concept {i}",
                            "focal_subject": "Glowing orbit atomic clock",
                            "contrast_scheme": "Navy & amber",
                            "overlay_text": "TIME BENDS HERE",
                        }
                        for i in range(1, 4)
                    ],
                    "first_5s_alignment_verdict": True,
                    "youtube_description": "Relativity runs inside daily navigation.",
                    "youtube_chapters": [
                        {
                            "timestamp_mmss": f"{((i - 1) * 15) // 60:02d}:{((i - 1) * 15) % 60:02d}",
                            "start_sec": (i - 1) * 15,
                            "title": f"Gravity Chapter {i}",
                        }
                        for i in range(1, 7)
                    ],
                }
            else:
                m_vis = re.search(r"Chapter\s+(\d+):", user_text)
                ch_i = int(m_vis.group(1)) if m_vis else 1
                pool = list(EXPECTED_14_COMPONENTS)
                comps = [
                    "KineticTitleCard" if ch_i == 1 else "ChapterDivider",
                    pool[(ch_i * 2 + 1) % len(pool)],
                    pool[(ch_i * 2 + 4) % len(pool)],
                ]
                data = {
                    "chapter_index": ch_i,
                    "scenes": [
                        {
                            "scene_id": f"ch{ch_i:02d}_sc0{k + 1}",
                            "component": comps[k],
                            "headline": f"Science Ch {ch_i} Scene {k + 1}",
                            "subtext": "Crisp relatable insight.",
                            "data_payload": _sample_payload_for_component(comps[k]),
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": k == 2,
                        }
                        for k in range(3)
                    ],
                }
            return (
                200,
                {"Content-Type": "application/json"},
                json.dumps({"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}),
            )

        def fake_tts(text: str, out_wav: Path, **kwargs: object) -> None:
            _make_pcm48k_wav(out_wav, 90)

        def fake_align(wav_path: object, text: object, model: object) -> list:
            return []

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            creds = [ProviderCredential("gemini", "env_gemini_1", "AIza-t9-test-123", 10)]
            llm = TrackBLLMClient(
                creds, min_interval_sec=0.0, sleep_fn=lambda _: None, transport_fn=mock_transport
            )
            cfg = TrackBJobConfig(
                episode_slug="gravity-clocks-test",
                topic="How Gravity Bends Everyday Time",
                target_duration_sec=loaded.default_target_duration_sec,
                voice_engine=loaded.default_voice_engine,
                channel_slug=loaded.slug,
                channel_profile=loaded,
            )
            script_res = run_script_pipeline(cfg, llm, cache, out_dir=root / "script")
            self.assertEqual(len(script_res["chapters"]), 6)
            # Every prompt saw channel rule injection (and excluded pending/rejected rules!)
            joined_prompts = "\n".join(captured_prompts)
            self.assertIn("Science Frontier EN", joined_prompts)
            self.assertIn("Open with a sharp everyday contradiction", joined_prompts)
            self.assertNotIn("Ignored pending rule", joined_prompts)
            self.assertNotIn("Rejected clickbait", joined_prompts)

            # Verify prepare_episode inherits channel profile settings when omitted + emits channel_profile in visual_ir.json
            prep = prepare_episode(
                topic="How Gravity Bends Everyday Time",
                episode_slug="gravity-clocks-test",
                channel_profile=loaded,
                dry_run_only=True,
                out_dir=root / "prep_out",
                cache_dir=root / "prep_cache",
                credentials=creds,
                llm_client=llm,
                kokoro_fn=fake_tts,
                edge_fn=fake_tts,
                align_fn=fake_align,
                http_opener=fake_open,
            )
            self.assertEqual(prep["voice_engine"], "edge_andrew")
            self.assertEqual(prep["target_duration_sec"], 540)
            self.assertEqual(prep["channel_slug"], "science-frontier-en")
            ir_loaded = json.loads((root / "prep_out" / "visual_ir.json").read_text(encoding="utf-8"))
            self.assertEqual(
                ir_loaded["config"]["channel_profile"]["color_palette"]["primary"],
                "#22D3EE",
            )

    def test_4_kokoro_default_and_edge_andrew_runtime_fallback(self) -> None:
        default_cfg = TrackBJobConfig(
            episode_slug="default-voice-check",
            topic="Default Voice Behavior Test",
        )
        self.assertEqual(default_cfg.voice_engine, "kokoro")

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            calls = {"kokoro": 0, "edge": 0}

            def broken_kokoro(text: str, out_wav: Path, **kwargs: object) -> None:
                calls["kokoro"] += 1
                raise RuntimeError("kokoro ONNX model load error")

            def working_edge(text: str, out_wav: Path, **kwargs: object) -> None:
                calls["edge"] += 1
                _make_pcm48k_wav(out_wav, 90)

            ve = TrackBVoiceEngine(
                cache=cache,
                config=default_cfg,
                kokoro_fn=broken_kokoro,
                edge_fn=working_edge,
                align_fn=lambda wav_path, text, model: [],
            )
            chapter = ChapterScript(
                chapter_index=1,
                title="Fallback Verification",
                beats=[
                    SceneBeat(
                        scene_id="ch01_sc01",
                        chapter_index=1,
                        narration_text="Kokoro should cleanly fail over to Edge Andrew.",
                        pause_after_ms=300,
                    )
                ],
            )
            with self.assertLogs("track_b.voice_engine", level="WARNING"):
                res = ve.compile_chapter_audio(chapter, out_dir=root / "out")
            self.assertEqual(calls["kokoro"], 1)
            self.assertEqual(calls["edge"], 1)
            self.assertEqual(res["engines_used"], ["edge_andrew_fallback"])

    def test_5_status_patch_release_video_url_flag(self) -> None:
        parser = _build_cli_parser()
        args = parser.parse_args(
            [
                "status-patch",
                "--episode-id",
                "11111111-2222-4333-8444-555555555555",
                "--release-video-url",
                "https://github.com/org/repo/releases/download/track-b-demo/demo.mp4",
            ]
        )
        fields = _build_status_patch_fields(args)
        self.assertEqual(
            fields["release_video_url"],
            "https://github.com/org/repo/releases/download/track-b-demo/demo.mp4",
        )

        clear_args = parser.parse_args(
            [
                "status-patch",
                "--episode-id",
                "11111111-2222-4333-8444-555555555555",
                "--clear-release-video-url",
            ]
        )
        clear_fields = _build_status_patch_fields(clear_args)
        self.assertIsNone(clear_fields["release_video_url"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
