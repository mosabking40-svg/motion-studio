"""Unit tests for Track-B 48h analytics learning rule extraction and prompt injection."""

from __future__ import annotations

import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import ContentAddressedCache
from track_b.channel_loader import (
    channel_cache_signature,
    extract_approved_learned_rules,
    format_channel_prompt_block,
    group_learned_rules_by_category,
    load_channel_profile_from_supabase,
    resolve_channel_profile,
)
from track_b.llm_client import ProviderCredential, TrackBLLMClient
from track_b.schemas import (
    ChapterOutline,
    ChapterScript,
    NarrativeAST,
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    SceneBeat,
    TrackBJobConfig,
)
from track_b.script_engine import run_script_pipeline
from track_b.visual_director import build_visual_ir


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


class _MockMediaResolver:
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


class TestTrackBAnalyticsLearning(unittest.TestCase):
    def test_extract_and_group_structured_rule_en_with_string_backwards_compat(self) -> None:
        raw_rules = [
            "Open with a sharp everyday contradiction",
            {
                "rule_en": "State the core behavioral paradox within the first 5 seconds",
                "title_ar": "ابدأ بالمفارقة في أول 5 ثوانٍ",
                "category": "hook",
                "source_episode_id": "11111111-2222-4333-8444-555555555555",
                "approved_at": "2026-12-06T12:00:00.000Z",
            },
            {
                "rule_en": "  state the core behavioral paradox within the first 5 seconds ",
                "title_ar": "مكرر",
                "category": "hook",
            },
            {
                "rule_en": "Insert a visual pattern-interrupt card before 00:45",
                "title_ar": "أضف كارت بصري",
                "category": "visuals",
                "source_episode_id": "11111111-2222-4333-8444-555555555555",
                "approved_at": "2026-12-06T12:00:00.000Z",
            },
            {"rule": "Keep chapter transitions crisp", "category": "pacing", "approved": True},
            {"rule_en": "Ignored rejected rule", "category": "hook", "status": "rejected"},
            {"rule_en": "Ignored pending rule", "category": "pacing", "approved": False},
        ]

        extracted = extract_approved_learned_rules(raw_rules)
        self.assertEqual(
            extracted,
            [
                "Open with a sharp everyday contradiction",
                "State the core behavioral paradox within the first 5 seconds",
                "Insert a visual pattern-interrupt card before 00:45",
                "Keep chapter transitions crisp",
            ],
        )

        grouped = group_learned_rules_by_category(raw_rules)
        self.assertEqual(
            grouped,
            {
                "hook": ["State the core behavioral paradox within the first 5 seconds"],
                "pacing": ["Keep chapter transitions crisp"],
                "visuals": ["Insert a visual pattern-interrupt card before 00:45"],
                "general": ["Open with a sharp everyday contradiction"],
            },
        )

    def test_format_channel_prompt_block_groups_by_category_and_preserves_flat_fallback(self) -> None:
        # 1. Categorized rules -> grouped by [category]
        profile_with_cats = resolve_channel_profile(
            "deep-psychology-en",
            explicit_profile={
                "id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                "slug": "deep-psychology-en",
                "name": "Deep Psychology EN",
                "niche": "Behavioral psychology",
                "tone_style": "Analytical documentary",
                "learned_rules": [
                    "Plain fallback pacing rule",
                    {
                        "rule_en": "Show concrete stakes inside the first 5 seconds",
                        "title_ar": "اعرض الرهان في 5 ثوانٍ",
                        "category": "hook",
                        "source_episode_id": "11111111-2222-4333-8444-555555555555",
                        "approved_at": "2026-12-06T12:00:00.000Z",
                    },
                    {
                        "rule_en": "Limit thumbnail text to 3 bold words",
                        "title_ar": "اختصر نص الصورة المصغرة",
                        "category": "packaging",
                        "source_episode_id": "11111111-2222-4333-8444-555555555555",
                        "approved_at": "2026-12-06T12:00:00.000Z",
                    },
                ],
            },
        )
        assert profile_with_cats is not None
        cfg_cats = TrackBJobConfig(
            episode_slug="cat-rules-test",
            topic="How cognitive framing shifts decisions",
            channel_slug=profile_with_cats.slug,
            channel_profile=profile_with_cats,
        )
        block = format_channel_prompt_block(cfg_cats)
        self.assertIn("[hook]", block)
        self.assertIn("Show concrete stakes inside the first 5 seconds", block)
        self.assertIn("[packaging]", block)
        self.assertIn("Limit thumbnail text to 3 bold words", block)
        self.assertIn("[general]", block)
        self.assertIn("Plain fallback pacing rule", block)

        sig = channel_cache_signature(cfg_cats)
        assert sig is not None
        self.assertIn("learned_rule_groups", sig)
        self.assertEqual(
            sig["learned_rule_groups"]["hook"],
            ["Show concrete stakes inside the first 5 seconds"],
        )

        # 2. Plain string rules only -> flat format without [general] wrapper
        profile_plain = resolve_channel_profile(
            "plain-only-ch",
            explicit_profile={
                "slug": "plain-only-ch",
                "name": "Plain Only",
                "niche": "History",
                "tone_style": "Crisp",
                "learned_rules": ["Plain rule one", "Plain rule two"],
            },
        )
        assert profile_plain is not None
        cfg_plain = TrackBJobConfig(
            episode_slug="plain-rules-test",
            topic="How Roman harbors resisted seawater",
            channel_slug=profile_plain.slug,
            channel_profile=profile_plain,
        )
        plain_block = format_channel_prompt_block(cfg_plain)
        self.assertIn("* Plain rule one", plain_block)
        self.assertNotIn("[general]", plain_block)

    def test_supabase_structured_rules_injected_into_script_engine_and_visual_director(self) -> None:
        fake_row = {
            "id": "aaaaaaaa-1111-4111-8111-111111111111",
            "slug": "psych-lab-en",
            "name": "Psych Lab EN",
            "niche": "Behavioral economics & experiments",
            "tone_style": "Investigative dark-editorial narration",
            "pacing_profile": "documentary_8_12m",
            "default_voice_engine": "kokoro",
            "default_target_duration_sec": 480,
            "learned_rules": [
                "Always pair abstract theory with a concrete experiment",
                {
                    "rule_en": "Deliver title payoff before second 5",
                    "title_ar": "وفّر وعد العنوان قبل الثانية 5",
                    "category": "hook",
                    "source_episode_id": "bbbbbbbb-2222-4222-8222-222222222222",
                    "approved_at": "2026-12-06T12:00:00.000Z",
                },
                {
                    "rule_en": "Swap visual component at least every 40 seconds",
                    "title_ar": "غيّر المشهد البصري كل 40 ثانية",
                    "category": "visuals",
                    "source_episode_id": "bbbbbbbb-2222-4222-8222-222222222222",
                    "approved_at": "2026-12-06T12:00:00.000Z",
                },
                {
                    "rule_en": "Do not inject rejected rule",
                    "category": "hook",
                    "status": "rejected",
                },
            ],
            "is_active": True,
        }

        loaded = load_channel_profile_from_supabase(
            "psych-lab-en",
            supabase_url="https://mock.supabase.co",
            service_role_key="sb-secret-mask-me-1234",
            http_opener=lambda _req, timeout=15.0: _FakeHTTPResponse(200, [fake_row]),
            mask_stream=io.StringIO(),
        )
        self.assertIsNotNone(loaded)
        assert loaded is not None
        self.assertEqual(
            loaded.learned_rules,
            [
                "Always pair abstract theory with a concrete experiment",
                "Deliver title payoff before second 5",
                "Swap visual component at least every 40 seconds",
            ],
        )

        captured_prompts: list[str] = []

        def mock_transport(req: object, timeout: float) -> tuple[int, dict[str, str], str]:
            payload = json.loads(req.data.decode("utf-8"))  # type: ignore[attr-defined]
            user_text = payload["contents"][0]["parts"][0]["text"]
            captured_prompts.append(user_text)
            if "NarrativeAST JSON" in user_text:
                data = NarrativeAST(
                    first_5s_promise_hook="Why a single random number shifts your salary ask.",
                    hook_0_to_30s="Two researchers spun a rigged wheel and watched smart estimators follow it.",
                    target_wpm=155,
                    chapters=[
                        ChapterOutline(
                            chapter_index=ch_i,
                            title=f"Anchor Chapter {ch_i}",
                            re_hook_open_loop=f"Why did group {ch_i} ignore clear odds?",
                            estimated_words=100,
                            key_claims=[f"Anchoring shifted estimates in trial {ch_i}"],
                        )
                        for ch_i in range(1, 7)
                    ],
                ).model_dump(mode="json")
            elif "Pass 2 ChapterScript" in user_text or "Pass 3 Critic" in user_text:
                m_ch = re.search(r"chapter_index=(\d+)", user_text)
                ch_i = int(m_ch.group(1)) if m_ch else 1
                data = ChapterScript(
                    chapter_index=ch_i,
                    title=f"Anchor Chapter {ch_i}",
                    beats=[
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc01",
                            chapter_index=ch_i,
                            narration_text=f"Participants watched the rigged wheel land on number {ch_i * 10}.",
                            pause_after_ms=250,
                            claims_grounded=[f"Wheel landed on {ch_i * 10}"],
                        ),
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc02",
                            chapter_index=ch_i,
                            narration_text="Then their guesses drifted right toward that meaningless baseline.",
                            pause_after_ms=450,
                            claims_grounded=["Estimates anchored toward random baseline"],
                        ),
                        SceneBeat(
                            scene_id=f"ch{ch_i:02d}_sc03",
                            chapter_index=ch_i,
                            narration_text="Even real-estate agents showed the same anchor pull in field tests.",
                            pause_after_ms=650,
                            claims_grounded=["Northcraft and Neale real-estate anchoring study"],
                        ),
                    ],
                ).model_dump(mode="json")
            elif "PackagingKit JSON" in user_text:
                data = {
                    "titles": [
                        "Why Random Numbers Control Your Price",
                        "The Wheel Trick Behind Negotiation",
                        "How First Numbers Anchor Your Brain",
                        "Why Experts Still Fall for Anchoring",
                        "The Hidden Baseline Effect Explained",
                    ],
                    "thumbnail_blueprints": [
                        {
                            "concept_name": f"Concept {i}",
                            "focal_subject": "Spinning numbered wheel",
                            "contrast_scheme": "Dark navy and amber",
                            "overlay_text": "ANCHOR TRAP",
                        }
                        for i in range(1, 4)
                    ],
                    "first_5s_alignment_verdict": True,
                    "youtube_description": "Anchoring bias in judgment.",
                    "youtube_chapters": [
                        {
                            "timestamp_mmss": f"00:{(i - 1) * 5:02d}",
                            "start_sec": (i - 1) * 5,
                            "title": f"Anchor Chapter {i}",
                        }
                        for i in range(1, 7)
                    ],
                }
            else:
                m_vis = re.search(r"Chapter\s+(\d+):", user_text)
                ch_i = int(m_vis.group(1)) if m_vis else 1
                data = {
                    "chapter_index": ch_i,
                    "scenes": [
                        {
                            "scene_id": f"ch{ch_i:02d}_sc01",
                            "component": "KineticTitleCard" if ch_i == 1 else "ChapterDivider",
                            "headline": f"Anchor Act {ch_i}",
                            "subtext": "Baseline bias.",
                            "data_payload": (
                                {"promise_label": "ANCHOR"}
                                if ch_i == 1
                                else {
                                    "chapter_number": ch_i,
                                    "chapter_title": f"Anchor Act {ch_i}",
                                    "open_loop": "Why do experts fall for it?",
                                }
                            ),
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": f"ch{ch_i:02d}_sc02",
                            "component": "ContrastCallout",
                            "headline": "Expected vs Actual",
                            "subtext": "Anchors pull estimates.",
                            "data_payload": {
                                "myth": "People ignore irrelevant numbers.",
                                "reality": "Random anchors shift estimates.",
                                "takeaway": "Reset your reference point.",
                            },
                            "fallback_motif": "balance_scale",
                            "pattern_interrupt": False,
                        },
                        {
                            "scene_id": f"ch{ch_i:02d}_sc03",
                            "component": "SummaryTakeawayCard",
                            "headline": "Key Anchor Lesson",
                            "subtext": "Check the first number.",
                            "data_payload": {
                                "takeaways": ["Notice opening anchors", "Re-calculate from scratch"],
                                "action_prompt": "Pause before responding to opening offers.",
                            },
                            "fallback_motif": "grid_radar",
                            "pattern_interrupt": True,
                        },
                    ],
                }
            return (
                200,
                {"Content-Type": "application/json"},
                json.dumps({"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}),
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            cache = ContentAddressedCache(root=root / "cache")
            creds = [ProviderCredential("gemini", "test_gem", "AIza-test-analytics-1234", 10)]
            llm = TrackBLLMClient(
                creds, min_interval_sec=0.0, sleep_fn=lambda _: None, transport_fn=mock_transport
            )
            cfg = TrackBJobConfig(
                episode_slug="anchoring-wheel-test",
                topic="How Anchoring Distorts Negotiation",
                target_duration_sec=loaded.default_target_duration_sec,
                voice_engine=loaded.default_voice_engine,
                channel_slug=loaded.slug,
                channel_profile=loaded,
            )

            script_res = run_script_pipeline(cfg, llm, cache, out_dir=root / "script")
            script_prompts_count = len(captured_prompts)
            self.assertGreaterEqual(script_prompts_count, 10)

            timelines = [
                QuantizedChapterTimeline(
                    chapter_index=ch.chapter_index,
                    scenes=[
                        QuantizedSceneTiming(
                            scene_id=b.scene_id,
                            chapter_index=ch.chapter_index,
                            start_frame=idx * 90,
                            duration_frames=90,
                            end_frame=(idx + 1) * 90,
                            raw_audio_ms=2500.0,
                            tail_buffer_ms=150.0,
                            pause_after_ms=350,
                            absorbed_fraction_ms=0.0,
                            audio_sha256="a" * 64,
                            word_timings=[],
                        )
                        for idx, b in enumerate(ch.beats)
                    ],
                )
                for ch in script_res["chapters"]
            ]

            build_visual_ir(
                config=cfg,
                ast=script_res["ast"],
                chapters=script_res["chapters"],
                timelines=timelines,
                llm=llm,
                cache=cache,
                out_dir=root / "visual",
                media_resolver=_MockMediaResolver(root / "visual" / "assets"),
                mvp_only=False,
            )

            visual_prompts = captured_prompts[script_prompts_count:]
            self.assertEqual(len(visual_prompts), 6)

            for prompt in captured_prompts:
                self.assertIn("[hook]", prompt)
                self.assertIn("Deliver title payoff before second 5", prompt)
                self.assertIn("[visuals]", prompt)
                self.assertIn("Swap visual component at least every 40 seconds", prompt)
                self.assertIn("[general]", prompt)
                self.assertIn("Always pair abstract theory with a concrete experiment", prompt)
                self.assertNotIn("Do not inject rejected rule", prompt)


if __name__ == "__main__":
    unittest.main(verbosity=2)
