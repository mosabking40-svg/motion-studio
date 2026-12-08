"""Wave 4 verification tests for the Track-B 200-template Psychology & Retention Engine."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from pydantic import ValidationError

from track_b.linter import (
    count_card_words,
    lint_visual_ir,
    lint_visual_retention,
)
from track_b.llm_client import _prune_unknown_llm_keys
from track_b.schemas import (
    ALL_VISUAL_COMPONENTS,
    TrackBJobConfig,
    VisualIR,
    VisualSceneNode,
)
from track_b.template_catalog import (
    CHANNEL_VISUAL_DNA_PRESETS,
    TEMPLATE_CATALOG,
    TEMPLATE_LIST,
    is_valid_template_id,
    resolve_channel_visual_dna,
    select_semantic_psychology_template,
)
from track_b.visual_director import (
    ChapterVisualPlanDraft,
    enrich_visual_retention_plan,
    export_dry_run_storyboard,
)


def _make_scene(
    idx: int,
    *,
    chapter_index: int = 1,
    start_frame: int = 0,
    duration_frames: int = 120,
    component: str = "KineticTitleCard",
    headline: str = "Hidden Cognitive Bias",
    subtext: str = "Subtle framing shifts judgment fast",
    data_payload: dict | None = None,
    pattern_interrupt: bool = False,
    template_id: str | None = None,
    is_breather: bool = False,
    emotion_tone: str | None = None,
) -> VisualSceneNode:
    payload = (
        dict(data_payload)
        if data_payload is not None
        else {"emphasis": "judgment", "kicker": "EVIDENCE"}
    )
    return VisualSceneNode(
        scene_id=f"ch{chapter_index:02d}_sc{idx:03d}",
        chapter_index=chapter_index,
        start_frame=start_frame,
        duration_frames=duration_frames,
        component=component,
        headline=headline,
        subtext=subtext,
        data_payload=payload,
        fallback_motif="archival_paper",
        pattern_interrupt=pattern_interrupt,
        template_id=template_id,
        is_breather=is_breather,
        emotion_tone=emotion_tone,
    )


def _valid_component_payload(component: str) -> dict:
    if component == "KineticTitleCard":
        return {"promise_label": "Behavioral Case Study", "kicker": "EVIDENCE"}
    if component == "FocusChecklist":
        return {"items": ["First point", "Second point", "Third point"], "checked": True}
    if component == "ProcessSteps":
        return {"steps": ["Trigger", "Perception", "Reaction"]}
    if component == "DataBarChart":
        return {
            "series": [
                {"label": "Control", "value": 34},
                {"label": "Biased", "value": 78},
            ],
            "unit": "%",
        }
    if component == "LineTrendGraph":
        return {
            "points": [
                {"label": "2020", "value": 82},
                {"label": "2021", "value": 64},
                {"label": "2022", "value": 29},
            ],
            "unit": "%",
        }
    if component == "SplitComparison":
        return {
            "left_title": "Intuition",
            "left_points": ["Fast", "Emotional"],
            "right_title": "Analysis",
            "right_points": ["Slow", "Measured"],
        }
    if component == "ContrastCallout":
        return {"myth": "All crowds act wisely", "reality": "Social proof overrides evidence"}
    if component == "QuoteSpotlight":
        return {"quote_text": "We rarely notice the frame steering our choice.", "attribution": "Kahneman"}
    if component == "AnimatedStatCounter":
        return {"value": 65, "metric_suffix": "%", "metric_label": "Compliance Rate"}
    if component == "TimelineFlow":
        return {
            "events": [
                {"year": "1963", "title": "Milgram Trial"},
                {"year": "1974", "title": "Tversky Heuristics"},
                {"year": "2011", "title": "System 1 Model"},
            ]
        }
    if component == "ChapterDivider":
        return {"chapter_number": 2, "chapter_title": "The Blind Spot"}
    if component == "SummaryTakeawayCard":
        return {"takeaways": ["Pause before reacting", "Check baseline odds"]}
    if component == "MindMapDiagram":
        return {"center_node": "Bias", "branches": ["Framing", "Anchoring", "Recall"]}
    if component == "HighlightedDocument":
        return {
            "source_title": "Stanford Trial",
            "excerpt": "Subjects altered their estimate after reading the random number.",
        }
    return {"promise_label": "CASE BRIEF"}


class TestTrackBWave4RetentionEngine(unittest.TestCase):
    def test_template_catalog_200_contiguous_ids_and_metadata(self) -> None:
        self.assertEqual(len(TEMPLATE_CATALOG), 200)
        self.assertEqual(len(TEMPLATE_LIST), 200)
        expected_ids = [f"T{i:03d}" for i in range(1, 201)]
        self.assertEqual(list(TEMPLATE_CATALOG.keys()), expected_ids)

        valid_groups = {"documentary", "psychological"}
        valid_slots = {"left", "right", "center", "split", "full_bleed"}
        valid_accents = {"red", "gold", "neutral"}
        for idx, tid in enumerate(expected_ids, start=1):
            spec = TEMPLATE_CATALOG[tid]
            self.assertEqual(spec.id, tid)
            self.assertIn(spec.group, valid_groups)
            if idx > 100:
                self.assertEqual(spec.group, "psychological")
            self.assertTrue(spec.family.strip())
            self.assertTrue(spec.archetype_id.strip())
            self.assertIn(spec.layout_slot, valid_slots)
            self.assertIn(spec.accent_role, valid_accents)
            self.assertEqual(spec["group"], spec.group)
            self.assertEqual(spec.get("archetype_id"), spec.archetype_id)

        part1_groups = {TEMPLATE_CATALOG[f"T{i:03d}"].group for i in range(1, 101)}
        self.assertEqual(part1_groups, valid_groups)

        self.assertTrue(is_valid_template_id("T001"))
        self.assertTrue(is_valid_template_id("t200"))
        self.assertFalse(is_valid_template_id("T000"))
        self.assertFalse(is_valid_template_id("T201"))
        self.assertFalse(is_valid_template_id(""))
        self.assertFalse(is_valid_template_id(None))

    def test_schema_backwards_compatibility_aliases_and_optional_wave4_fields(self) -> None:
        # Legacy 14-component node validates without any Wave 4 fields
        for comp_idx, comp in enumerate(ALL_VISUAL_COMPONENTS):
            legacy = VisualSceneNode(
                scene_id=f"ch01_legacy_{comp_idx:02d}",
                chapter_index=1,
                start_frame=comp_idx * 120,
                duration_frames=120,
                component=comp,
                headline=f"Component {comp}",
                subtext="Legacy schema safety check",
                data_payload=_valid_component_payload(comp),
                fallback_motif="archival_paper",
            )
            self.assertIsNone(legacy.template_id)
            self.assertFalse(legacy.is_breather)
            self.assertFalse(legacy.is_story_moment)
            self.assertFalse(legacy.show_light_leak)

        # Alias normalizers & _prune_unknown_llm_keys preserved
        raw_draft = {
            "chapter_index": 1,
            "unknown_top_key": "pruned",
            "scenes": [
                {
                    "id": "ch01_sc001",
                    "visual_component": "QuoteSpotlight",
                    "headline": "Silent Bias",
                    "subtext": "Fast intuition fools careful judgment.",
                    "data_payload": _valid_component_payload("QuoteSpotlight"),
                    "fallback_motif": "ink_paper",
                    "stray_llm_hint": "drop_me",
                }
            ],
        }
        pruned = _prune_unknown_llm_keys(raw_draft, ChapterVisualPlanDraft)
        self.assertNotIn("unknown_top_key", pruned)
        self.assertNotIn("stray_llm_hint", pruned["scenes"][0])
        draft = ChapterVisualPlanDraft.model_validate(pruned)
        self.assertEqual(draft.scenes[0].scene_id, "ch01_sc001")
        self.assertEqual(draft.scenes[0].component, "QuoteSpotlight")

        # VisualSceneNode accepts optional Wave 4 fields & normalizes template_id
        wave4_node = VisualSceneNode.model_validate(
            {
                "scene_id": "ch01_sc001",
                "chapter_index": 1,
                "start_frame": 0,
                "duration_frames": 90,
                "component": "QuoteSpotlight",
                "headline": "Silent Bias",
                "subtext": "Fast intuition fools careful judgment.",
                "data_payload": _valid_component_payload("QuoteSpotlight"),
                "fallback_motif": "ink_paper",
                "template_id": "t105",
                "emotion_tone": "tension",
                "is_story_moment": True,
                "show_light_leak": True,
                "emphasis_keyword": "intuition",
                "editorial_callout": "CASE 105",
                "channel_visual_dna": "deep_psychology",
            }
        )
        self.assertEqual(wave4_node.scene_id, "ch01_sc001")
        self.assertEqual(wave4_node.component, "QuoteSpotlight")
        self.assertEqual(wave4_node.template_id, "T105")
        self.assertTrue(wave4_node.is_story_moment)

        # Invalid template_id rejected
        with self.assertRaises(ValidationError):
            VisualSceneNode(
                scene_id="ch01_bad_tpl",
                chapter_index=1,
                start_frame=0,
                duration_frames=90,
                component="KineticTitleCard",
                headline="Bad Template",
                subtext="Should fail",
                data_payload={},
                fallback_motif="paper",
                template_id="T201",
            )

        with self.assertRaises(ValidationError):
            VisualSceneNode(
                scene_id="ch01_bad_tpl_zero",
                chapter_index=1,
                start_frame=0,
                duration_frames=90,
                component="KineticTitleCard",
                headline="Bad Zero",
                subtext="Should fail",
                data_payload={},
                fallback_motif="paper",
                template_id="T000",
            )

        # extra='forbid' remains intact
        with self.assertRaises(ValidationError):
            VisualSceneNode.model_validate(
                {
                    "scene_id": "ch01_extra",
                    "chapter_index": 1,
                    "start_frame": 0,
                    "duration_frames": 90,
                    "component": "KineticTitleCard",
                    "headline": "Extra Field",
                    "subtext": "Rejected",
                    "data_payload": {},
                    "fallback_motif": "paper",
                    "nonexistent_wave4_field": 123,
                }
            )

        # Legacy VisualIR passes lint_visual_ir without Wave 4 retention errors
        legacy_ir = VisualIR(
            episode_slug="legacy-doc",
            config=TrackBJobConfig(topic="Legacy Documentary", episode_slug="legacy-doc"),
            total_frames=240,
            scenes=[
                _make_scene(1, start_frame=0, duration_frames=120, component="KineticTitleCard", data_payload=_valid_component_payload("KineticTitleCard")),
                _make_scene(2, start_frame=120, duration_frames=120, component="SummaryTakeawayCard", data_payload=_valid_component_payload("SummaryTakeawayCard")),
            ],
        )
        legacy_report = lint_visual_ir(legacy_ir)
        self.assertTrue(legacy_report.passed, legacy_report.errors)

    def test_21_millers_law_caps_lists_at_four_items(self) -> None:
        raw_scenes = [
            _make_scene(
                1,
                start_frame=0,
                duration_frames=90,
                component="FocusChecklist",
                headline="Cognitive Traps",
                subtext="Too many bullets",
                data_payload={
                    "items": [
                        "Anchoring bias",
                        "Confirmation trap",
                        "Loss aversion",
                        "Halo effect",
                        "Sunk cost",
                        "Survivorship bias",
                        "Framing drift",
                    ]
                },
            ),
            _make_scene(
                2,
                start_frame=90,
                duration_frames=90,
                component="ProcessSteps",
                headline="Decision Chain",
                subtext="Sequence cut to four",
                data_payload={
                    "steps": ["Cue", "Craving", "Scan", "Bias", "Choice", "Rationalize"]
                },
            ),
        ]
        # Before enrichment, linter catches 7-item and 6-item lists
        pre_report = lint_visual_retention(raw_scenes, require_templates=False)
        self.assertFalse(pre_report.passed)
        codes = {e.code for e in pre_report.errors}
        self.assertIn("MILLERS_LAW_ITEM_CAP_EXCEEDED", codes)

        enriched = enrich_visual_retention_plan(raw_scenes, channel_slug="deep-psychology-en")
        for sc in enriched:
            dp_items = (sc.data_payload or {}).get("items") or (sc.data_payload or {}).get("steps")
            if isinstance(dp_items, list):
                self.assertLessEqual(len(dp_items), 4)
            vp_items = (sc.visual_payload or {}).get("items") or (sc.visual_payload or {}).get("steps")
            if isinstance(vp_items, list):
                self.assertLessEqual(len(vp_items), 4)

        post_report = lint_visual_retention(enriched)
        self.assertTrue(post_report.passed, post_report.errors)

    def test_25_density_controller_splits_over_18_word_cards(self) -> None:
        verbose_scene = _make_scene(
            1,
            chapter_index=1,
            start_frame=0,
            duration_frames=180,  # 6.0s total -> allows 2x 90f scenes cleanly
            component="QuoteSpotlight",
            headline="Invisible Mental Anchors Quietly Rewire Every Everyday Financial Judgment",
            subtext="Experiments repeatedly demonstrate people rely heavily on arbitrary initial numbers before making careful comparisons later.",
            data_payload={
                "quote_text": "Arbitrary numbers planted early distort later economic estimates dramatically.",
                "attribution": "Tversky & Kahneman",
            },
        )
        self.assertGreater(count_card_words(verbose_scene), 18)

        enriched = enrich_visual_retention_plan([verbose_scene], channel_slug="curious-minds-en")
        self.assertGreaterEqual(len(enriched), 2)
        self.assertEqual(sum(s.duration_frames for s in enriched), 180)

        # Frame continuity & unique split IDs starting from base_id
        cursor = 0
        seen_tpls: set[str] = set()
        for sc in enriched:
            self.assertEqual(sc.start_frame, cursor)
            cursor += sc.duration_frames
            self.assertLessEqual(count_card_words(sc), 18)
            self.assertIsNotNone(sc.template_id)
            seen_tpls.add(sc.template_id or "")
        self.assertGreaterEqual(len(seen_tpls), 2)
        self.assertEqual(enriched[0].scene_id, verbose_scene.scene_id)
        self.assertTrue(enriched[1].scene_id.startswith(f"{verbose_scene.scene_id}__p"))

        report = lint_visual_retention(enriched)
        self.assertTrue(report.passed, report.errors)

    def test_91_30s_dopamine_hook_enforces_fast_cuts_and_zeigarnik_salience(self) -> None:
        # Opening 30s with slow 6.0s and 5.0s scenes
        scenes = [
            _make_scene(
                1,
                start_frame=0,
                duration_frames=180,  # 6.0s
                component="KineticTitleCard",
                headline="Why Did Subjects Obey?",
                subtext="The hidden open loop nobody solved",
                data_payload={"open_loop": "Unanswered motive inside the lab?"},
            ),
            _make_scene(
                2,
                start_frame=180,
                duration_frames=150,  # 5.0s
                component="AnimatedStatCounter",
                headline="Sixty Five Percent",
                subtext="Participants continued under pressure",
                data_payload=_valid_component_payload("AnimatedStatCounter"),
            ),
            _make_scene(
                3,
                start_frame=330,
                duration_frames=570,  # 19.0s still inside 0-30s
                component="ContrastCallout",
                headline="Shocking Lab Record",
                subtext="Every escalation followed identical cues",
                data_payload=_valid_component_payload("ContrastCallout"),
            ),
            _make_scene(
                4,
                start_frame=900,  # 30.0s
                duration_frames=150,
                component="SummaryTakeawayCard",
                headline="Final Insight",
                subtext="Context silently dictates obedience",
                data_payload=_valid_component_payload("SummaryTakeawayCard"),
            ),
        ]

        pre_report = lint_visual_retention(scenes, require_templates=False)
        self.assertIn("SLOW_HOOK_PACING", {e.code for e in pre_report.errors})

        enriched = enrich_visual_retention_plan(scenes, channel_slug="curious-minds-en")
        self.assertEqual(sum(s.duration_frames for s in enriched), 1050)

        hook_scenes = [s for s in enriched if s.start_frame < 900]
        self.assertGreaterEqual(len(hook_scenes), 9)
        for hs in hook_scenes:
            self.assertLessEqual(hs.duration_frames, 105, f"{hs.scene_id} exceeded 3.5s in hook window")

        first_tpl = TEMPLATE_CATALOG[enriched[0].template_id or ""]
        first_num = int(first_tpl.id[1:])
        self.assertTrue(
            (101 <= first_num <= 120) or first_tpl.accent_role == "red" or first_tpl.group == "psychological",
            f"Expected salient Zeigarnik/Investigation-Red opening template, got {first_tpl}",
        )
        self.assertTrue(enriched[0].pattern_interrupt)

        post_report = lint_visual_retention(enriched)
        self.assertTrue(post_report.passed, post_report.errors)

    def test_92_peak_end_rule_climax_and_closing_choreography(self) -> None:
        scenes = []
        cursor = 0
        for i in range(16):
            comp = "SummaryTakeawayCard" if i == 15 else ("ContrastCallout" if i == 12 else "KineticTitleCard")
            headline = (
                "The Real Takeaway" if i == 15 else ("The Irreversible Verdict" if i == 12 else f"Evidence Beat {i + 1}")
            )
            scenes.append(
                _make_scene(
                    i + 1,
                    chapter_index=1,
                    start_frame=cursor,
                    duration_frames=90,
                    component=comp,
                    headline=headline,
                    subtext="Measured behavioral pattern shift",
                    data_payload=_valid_component_payload(comp),
                    is_breather=(i == 15),  # verify closing is rescued from breather for Peak-End
                )
            )
            cursor += 90

        enriched = enrich_visual_retention_plan(scenes, channel_slug="deep-psychology-en")
        closing = enriched[-1]
        self.assertFalse(closing.is_breather)
        self.assertTrue(closing.is_story_moment)
        self.assertTrue(closing.show_light_leak)
        self.assertIsNotNone(closing.emotion_tone)

        # At least one non-closing climax beat before the end also tagged for Peak-End
        climax_candidates = [s for s in enriched[:-1] if s.is_story_moment and s.show_light_leak]
        self.assertGreaterEqual(len(climax_candidates), 1)

        report = lint_visual_retention(enriched)
        self.assertTrue(report.passed, report.errors)

    def test_96_semantic_psychology_matcher_routes_narrative_beats(self) -> None:
        mystery = select_semantic_psychology_template(
            intent_text="Why did the redacted classified file hide an unsolved mystery?",
            is_hook_window=True,
            scene_index=0,
        )
        self.assertIn(
            mystery.archetype_id,
            {"OpenLoopUnsolvedHook", "RedactedBarReveal", "TeaserNextChapterCard", "IncompleteThreeSlotList"},
        )

        comparison = select_semantic_psychology_template(
            intent_text="Common myth vs reality: expected versus actual behavior",
            component="SplitComparison",
        )
        self.assertIn(
            comparison.archetype_id,
            {"MythVsRealitySplitWipe", "SymmetricSplitDuel", "TwoColumnEvidenceMatrix", "VisualAnchorContrast"},
        )

        human_stat = select_semantic_psychology_template(
            intent_text="3 in 10 participants abandoned the rational baseline",
            component="AnimatedStatCounter",
        )
        self.assertEqual(human_stat.archetype_id, "IsotypeHumanStatGrid")

        crash = select_semantic_psychology_template(
            intent_text="The sudden 1929 market crash and rapid confidence plunge",
            component="LineTrendGraph",
        )
        self.assertEqual(crash.archetype_id, "CliffhangerCrashGraph")

        study = select_semantic_psychology_template(
            intent_text="A Stanford university experiment by Kahneman published in a psychology journal",
            component="HighlightedDocument",
        )
        self.assertIn(
            study.archetype_id,
            {"AcademicAuthorityDossier", "SubjectBriefCard", "BookReferenceStage", "AnnotatedDocumentPage"},
        )

        loss = select_semantic_psychology_template(
            intent_text="Loss aversion triggers fear of penalty and acute risk warning",
        )
        self.assertEqual(loss.archetype_id, "LossAversionWarningPlate")

        mechanism = select_semantic_psychology_template(
            intent_text="This cognitive trigger causes a cascade mechanism that leads to bias",
            component="ProcessSteps",
        )
        self.assertIn(mechanism.archetype_id, {"CauseEffectMechanismFlow", "ProcessFlowChain"})

        closing = select_semantic_psychology_template(
            intent_text="Final verdict takeaway conclusion",
            is_closing=True,
        )
        self.assertIn(closing.archetype_id, {"ClosingThesisPlate", "VerdictSummaryDossier", "EditorialQuoteFrame"})

    def test_97_74_75_72_70_scene_10_minute_episode_guarantees(self) -> None:
        components = [
            "KineticTitleCard",
            "DataBarChart",
            "QuoteSpotlight",
            "AnimatedStatCounter",
            "SplitComparison",
            "FocusChecklist",
            "ProcessSteps",
            "LineTrendGraph",
            "ContrastCallout",
            "HighlightedDocument",
        ]
        raw_scenes: list[VisualSceneNode] = []
        cursor = 0
        # 70 scenes totaling 18,000 frames (600.0s / 10 minutes) across 3 chapters
        for i in range(70):
            dur = 90 if i < 10 else 285
            ch = 1 if i < 23 else (2 if i < 47 else 3)
            comp = components[i % len(components)]
            raw_scenes.append(
                _make_scene(
                    i + 1,
                    chapter_index=ch,
                    start_frame=cursor,
                    duration_frames=dur,
                    component=comp,
                    headline=f"Signal {i + 1}: Hidden Pattern",
                    subtext=f"Behavioral shift {i + 1} observed across trials.",
                    data_payload=_valid_component_payload(comp),
                )
            )
            cursor += dur
        self.assertEqual(cursor, 18000)

        enriched = enrich_visual_retention_plan(
            raw_scenes,
            channel_slug="curious-minds-en",
            fps=30,
        )
        self.assertEqual(sum(s.duration_frames for s in enriched), 18000)

        # #97 Strict 10-scene anti-repetition window & no consecutive identical family
        tids = [s.template_id for s in enriched]
        self.assertTrue(all(tid is not None for tid in tids))
        for i, tid in enumerate(tids):
            window = tids[max(0, i - 10) : i]
            self.assertNotIn(tid, window, f"Template {tid} repeated within 10 scenes at index {i}")
            if i > 0:
                prev_fam = TEMPLATE_CATALOG[tids[i - 1] or ""].family
                cur_fam = TEMPLATE_CATALOG[tid or ""].family
                self.assertNotEqual(prev_fam, cur_fam, f"Consecutive family {cur_fam} at index {i}")

        # #74 Spatial Balance Lock across consecutive scenes
        same_slot_pairs = 0
        for i in range(1, len(enriched)):
            prev_slot = TEMPLATE_CATALOG[enriched[i - 1].template_id or ""].layout_slot
            cur_slot = TEMPLATE_CATALOG[enriched[i].template_id or ""].layout_slot
            if prev_slot == cur_slot:
                same_slot_pairs += 1
        self.assertEqual(same_slot_pairs, 0, "Spatial balance rotation should avoid consecutive identical layout slots")

        # #72 Chapter-end breathers on non-final chapters (chapters 1 and 2)
        ch1_scenes = [s for s in enriched if s.chapter_index == 1]
        ch2_scenes = [s for s in enriched if s.chapter_index == 2]
        self.assertTrue(ch1_scenes[-1].is_breather)
        self.assertTrue(ch2_scenes[-1].is_breather)

        # #75 & #100 Full retention linter passes cleanly on 600s episode
        report = lint_visual_retention(enriched, fps=30)
        self.assertTrue(report.passed, report.errors)

    def test_98_channel_visual_dna_presets_and_adaptation(self) -> None:
        self.assertEqual(resolve_channel_visual_dna("deep-psychology-en"), "deep_psychology")
        self.assertEqual(resolve_channel_visual_dna("curious-minds-en"), "curious_minds")
        self.assertEqual(resolve_channel_visual_dna("athar-dossier"), "athar_dossier")
        self.assertEqual(resolve_channel_visual_dna("unknown-slug"), "deep_psychology")
        self.assertEqual(resolve_channel_visual_dna(None), "deep_psychology")
        self.assertIn("deep_psychology", CHANNEL_VISUAL_DNA_PRESETS)
        self.assertIn("curious_minds", CHANNEL_VISUAL_DNA_PRESETS)
        self.assertIn("athar_dossier", CHANNEL_VISUAL_DNA_PRESETS)

        base_scenes = [
            _make_scene(
                i + 1,
                chapter_index=1,
                start_frame=i * 150 if i >= 6 else i * 90,
                duration_frames=90 if i < 6 else 150,
                component="AnimatedStatCounter" if i % 3 == 0 else "HighlightedDocument",
                headline=f"Finding {i + 1}",
                subtext="Measured behavioral contrast at 68% probability.",
                data_payload=_valid_component_payload("AnimatedStatCounter" if i % 3 == 0 else "HighlightedDocument"),
            )
            for i in range(18)
        ]

        deep_out = enrich_visual_retention_plan(base_scenes, channel_slug="deep-psychology-en")
        curious_out = enrich_visual_retention_plan(base_scenes, channel_slug="curious-minds-en")

        self.assertTrue(all(s.channel_visual_dna == "deep_psychology" for s in deep_out))
        self.assertTrue(all(s.channel_visual_dna == "curious_minds" for s in curious_out))
        self.assertNotEqual(
            [s.template_id for s in deep_out],
            [s.template_id for s in curious_out],
        )

    def test_100_retention_linter_flags_all_required_failure_modes(self) -> None:
        # 1) Static non-breather > 7.0s (240 frames = 8.0s at 30s mark)
        long_shot = [
            _make_scene(1, start_frame=0, duration_frames=90, template_id="T101", pattern_interrupt=True),
            _make_scene(2, start_frame=90, duration_frames=900, template_id="T005", is_breather=True),
            _make_scene(3, start_frame=990, duration_frames=240, template_id="T010", is_breather=False),
        ]
        # Force frame 990 after 30s without tripping 30s hook or psych cadence on shot 3 directly:
        r_long = lint_visual_retention(long_shot)
        self.assertIn("STATIC_SHOT_TOO_LONG", {e.code for e in r_long.errors})

        # 2) Card > 18 words & list > 4 items
        dense_shot = [
            _make_scene(
                1,
                start_frame=0,
                duration_frames=90,
                headline="One Two Three Four Five Six Seven Eight Nine Ten",
                subtext="Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen Twenty",
                data_payload={"items": ["A", "B", "C", "D", "E"]},
                template_id="T101",
                pattern_interrupt=True,
            )
        ]
        r_dense = lint_visual_retention(dense_shot)
        dense_codes = {e.code for e in r_dense.errors}
        self.assertIn("TEXT_CARD_TOO_DENSE", dense_codes)
        self.assertIn("MILLERS_LAW_ITEM_CAP_EXCEEDED", dense_codes)

        # 3) Slow hook in first 30s (> 3.5s)
        slow_hook = [
            _make_scene(1, start_frame=0, duration_frames=120, template_id="T101", pattern_interrupt=True)
        ]
        r_hook = lint_visual_retention(slow_hook)
        self.assertIn("SLOW_HOOK_PACING", {e.code for e in r_hook.errors})

        # 4) Missing chapter-end breather in multi-chapter episode
        no_breather = [
            _make_scene(1, chapter_index=1, start_frame=0, duration_frames=90, template_id="T101", is_breather=False, pattern_interrupt=True),
            _make_scene(2, chapter_index=2, start_frame=90, duration_frames=90, template_id="T005", is_breather=False),
        ]
        r_breather = lint_visual_retention(no_breather)
        self.assertIn("MISSING_CHAPTER_BREATHER", {e.code for e in r_breather.errors})

        # 5) Repeat template_id within 10 scenes & consecutive identical family
        t001_fam = TEMPLATE_CATALOG["T001"].family
        same_family_tpl = next(
            t.id for t in TEMPLATE_LIST if t.id != "T001" and t.family == t001_fam
        )
        repeat_and_family = [
            _make_scene(1, start_frame=0, duration_frames=90, template_id="T001", pattern_interrupt=True),
            _make_scene(2, start_frame=90, duration_frames=90, template_id=same_family_tpl),
            _make_scene(3, start_frame=180, duration_frames=90, template_id="T001"),
        ]
        r_rep = lint_visual_retention(repeat_and_family)
        rep_codes = {e.code for e in r_rep.errors}
        self.assertIn("CONSECUTIVE_TEMPLATE_FAMILY", rep_codes)
        self.assertIn("TEMPLATE_REPETITION_WINDOW", rep_codes)

        # Invalid & missing template ID checks via schemas/linter
        missing_tpl = [_make_scene(1, start_frame=0, duration_frames=90, template_id=None)]
        self.assertIn("MISSING_TEMPLATE_ID", {e.code for e in lint_visual_retention(missing_tpl).errors})

        bad_node = _make_scene(1, start_frame=0, duration_frames=90, template_id="T001")
        bad_node_mutated = bad_node.model_copy(update={"template_id": "T999"})
        self.assertIn(
            "INVALID_TEMPLATE_ID",
            {e.code for e in lint_visual_retention([bad_node_mutated]).errors},
        )

    def test_lint_visual_ir_retention_mode_integration_roundtrip(self) -> None:
        raw = [
            _make_scene(
                1,
                chapter_index=1,
                start_frame=0,
                duration_frames=180,
                component="KineticTitleCard",
                headline="Why Do Crowds Misread Simple Evidence Under Stress?",
                subtext="Twenty-five years of lab experiments expose the blind spot.",
                data_payload=_valid_component_payload("KineticTitleCard"),
            ),
            _make_scene(
                2,
                chapter_index=1,
                start_frame=180,
                duration_frames=120,
                component="FocusChecklist",
                headline="Four Cognitive Triggers",
                subtext="Each cue shifts judgment quietly.",
                data_payload={"items": ["Cue One", "Cue Two", "Cue Three", "Cue Four", "Cue Five"]},
            ),
            _make_scene(
                3,
                chapter_index=2,
                start_frame=300,
                duration_frames=150,
                component="SummaryTakeawayCard",
                headline="Check Base Rates First",
                subtext="Slow reflection beats automatic intuition.",
                data_payload=_valid_component_payload("SummaryTakeawayCard"),
            ),
        ]
        enriched = enrich_visual_retention_plan(raw, channel_slug="deep-psychology-en", fps=30)
        ir = VisualIR(
            episode_slug="retention-verified-doc",
            config=TrackBJobConfig(
                topic="Retention Verified Documentary",
                episode_slug="retention-verified-doc",
                channel_slug="deep-psychology-en",
            ),
            channel_visual_dna="deep_psychology",
            total_frames=sum(s.duration_frames for s in enriched),
            scenes=enriched,
        )
        # Validate JSON roundtrip & full linter pass (including retention checks)
        reloaded = VisualIR.model_validate(json.loads(ir.model_dump_json()))
        report = lint_visual_ir(reloaded, enforce_retention=True)
        self.assertTrue(report.passed, report.errors)
        # Every scene carries hydrated visual_payload ready for TrackBComposition / TemplateRenderer
        for sc in reloaded.scenes:
            self.assertIsNotNone(sc.template_id)
            self.assertIsNotNone(sc.visual_payload)

        with tempfile.TemporaryDirectory() as tmp_dir:
            html_path, manifest_path = export_dry_run_storyboard(reloaded, Path(tmp_dir))
            self.assertTrue(html_path.is_file())
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest.get("channel_visual_dna"), "deep_psychology")
            self.assertTrue(all(item.get("template_id") for item in manifest.get("scenes", [])))


if __name__ == "__main__":
    unittest.main()
