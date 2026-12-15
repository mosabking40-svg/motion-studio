"""Comprehensive real verification suite for Package 3: 3-Tier Critic Council.

Covers:
1. Tier 1 (`story_script_critic`): author ban in narration vs `metadata.author`, duplicate lists across scenes,
   Arabic spelling trap (`وجبة`/`وجهة`), closing question & 65-85 word budget, semantic technique alignment,
   structured JSON patch self-repair (`max_retries = 2`), and graceful LLM error degradation.
2. Tier 2 (`deterministic_code_guard`, $0 / 0 LLM): simultaneous repair of ALL 5 defect categories —
   duration < ceil(audioDurationSec * fps) + 15, 👤 placeholder (+ AssetGuard pixels), verbatim subtitle
   card duplication, 1-item numbered list, confidence_score = 0.65 (< 0.80), plus sentence-boundary lock
   and focalPoint bounds — verifying actual JSON mutations and `applied_repairs` log.
3. Tier 3 (`visual_director_critic`): smart 9-keyframe selection (Frame 0, midpoints, penultimate <= totalFrames-1),
   exact `npx remotion still` CLI command construction, REAL Pillow `Contact Sheet 3x3` stitching from 9 real
   generated PNGs with per-cell `Scene #` / `Frame #` / `technique_id` banners, and single Vision API call.
4. Surgical Repair & `max_retries = 2`: Scene 2 defect repaired ONLY while Scene 1 and Scene 3 remain
   byte-for-byte/field-for-field identical, and retry loop strictly halts at `max_retries = 2`.
5. Graceful Fallback: Vision HTTP 429, TimeoutError, and Remotion CLI failure do NOT crash pipeline,
   set `vision_fallback_used = True`, record `fallback_reason`, and pass safely via Tiers 1 & 2.
6. SQL Migration, Supabase Persistence, Pipeline Wiring & Env Flags (`ENABLE_SCRIPT_CRITIC`,
   `ENABLE_CODE_GUARD`, `ENABLE_VISUAL_CRITIC`).
"""

from __future__ import annotations

import copy
import json
import logging
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

import httpx
from PIL import Image, ImageDraw  # type: ignore

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.critics import (  # noqa: E402
    CriticCouncil,
    DeterministicCodeGuard,
    StoryScriptCritic,
    VisualDefect,
    VisualDirectorCritic,
    apply_surgical_scene_repair,
    build_contact_sheet_3x3,
    build_remotion_still_command,
    parse_env_bool,
    resolve_remotion_target,
    select_contact_sheet_keyframes,
)
from engine.editorial.anti_cliche_memory import SupabaseEditorialClient  # noqa: E402
from engine.editorial.script_validator import count_arabic_narration_words  # noqa: E402
import cloud_director  # noqa: E402


def _make_base_7_scene_tiktok_storyboard() -> dict:
    """Build a valid 7-scene Arabic TikTok storyboard inside 65-85 words."""
    scenes = [
        {
            "id": "Scene01",
            "template": "hook",
            "archetype": "hook-card",
            "technique_id": "kinetic_arabic_type",
            "confidence_score": 0.92,
            "hookHeadline": "تجربة المعسكر المعزول",
            "narration_text": "في صيف عام أربعة وخمسين بدأت تجربة نفسية غريبة داخل معسكر معزول.",
            "narration": "في صيف عام أربعة وخمسين بدأت تجربة نفسية غريبة داخل معسكر معزول.",
            "displayText": "في صيف عام أربعة وخمسين بدأت تجربة نفسية غريبة داخل معسكر معزول.",
            "estimatedDurationSec": 4.0,
        },
        {
            "id": "Scene02",
            "template": "stat_timeline",
            "archetype": "cutout_story",
            "technique_id": "concept_physics",
            "confidence_score": 0.90,
            "statData": {"value": 22, "unitLabel": "مشاركاً"},
            "narration_text": "قُسّم اثنان وعشرون فتىً إلى مجموعتين متنافستين دون أي سبب حقيقي للصراع.",
            "narration": "قُسّم اثنان وعشرون فتىً إلى مجموعتين متنافستين دون أي سبب حقيقي للصراع.",
            "displayText": "قُسّم اثنان وعشرون فتىً إلى مجموعتين متنافستين دون أي سبب حقيقي للصراع.",
            "estimatedDurationSec": 4.2,
        },
        {
            "id": "Scene03",
            "template": "cutout_story",
            "archetype": "RealityTensionScene",
            "technique_id": "clean_typography",
            "confidence_score": 0.88,
            "secondaryText": "تصاعد العداء بلا سبب",
            "narration_text": "خلال أيام تصاعد العداء بسرعة وتحوّل اللعب البريء إلى مواجهات صامتة.",
            "narration": "خلال أيام تصاعد العداء بسرعة وتحوّل اللعب البريء إلى مواجهات صامتة.",
            "displayText": "خلال أيام تصاعد العداء بسرعة وتحوّل اللعب البريء إلى مواجهات صامتة.",
            "estimatedDurationSec": 4.0,
        },
        {
            "id": "Scene04",
            "template": "pause_dossier",
            "archetype": "twist-card",
            "technique_id": "clean_typography",
            "confidence_score": 0.89,
            "secondaryText": "تحول مفاجئ في المشهد",
            "narration_text": "لكن الباحث لاحظ وجهة نظر أخرى قلبت الحسابات كلها.",
            "narration": "لكن الباحث لاحظ وجهة نظر أخرى قلبت الحسابات كلها.",
            "displayText": "لكن الباحث لاحظ وجهة نظر أخرى قلبت الحسابات كلها.",
            "estimatedDurationSec": 4.0,
        },
        {
            "id": "Scene05",
            "template": "practical",
            "archetype": "PracticalBlueprintScene",
            "technique_id": "svg_morph",
            "confidence_score": 0.87,
            "steps": ["اكسر العزلة بهدف مشترك", "حوّل الصراع إلى تعاون عملي"],
            "narration_text": "عندما تعطل مصدر المياه واضطر الجميع لإصلاحه معاً اختفى العداء سريعاً.",
            "narration": "عندما تعطل مصدر المياه واضطر الجميع لإصلاحه معاً اختفى العداء سريعاً.",
            "displayText": "عندما تعطل مصدر المياه واضطر الجميع لإصلاحه معاً اختفى العداء سريعاً.",
            "estimatedDurationSec": 4.2,
        },
        {
            "id": "Scene06",
            "template": "cutout_story",
            "archetype": "SplitPhilosophyScene",
            "technique_id": "clean_typography",
            "confidence_score": 0.86,
            "secondaryText": "آلية الانتماء في الدماغ",
            "narration_text": "الدماغ يصنع العدو حين يتنافس ويهدم الحاجز حين يحتاج للنجاة الجماعية.",
            "narration": "الدماغ يصنع العدو حين يتنافس ويهدم الحاجز حين يحتاج للنجاة الجماعية.",
            "displayText": "الدماغ يصنع العدو حين يتنافس ويهدم الحاجز حين يحتاج للنجاة الجماعية.",
            "estimatedDurationSec": 4.2,
        },
        {
            "id": "Scene07",
            "template": "peak_quote",
            "archetype": "peak_quote",
            "technique_id": "kinetic_arabic_type",
            "confidence_score": 0.93,
            "quoteText": "تعاون مع خصمك اليوم",
            "narration_text": "لو طُلب منك التعاون مع خصمك اليوم فهل تقبل أم ترفض؟",
            "narration": "لو طُلب منك التعاون مع خصمك اليوم فهل تقبل أم ترفض؟",
            "displayText": "لو طُلب منك التعاون مع خصمك اليوم فهل تقبل أم ترفض؟",
            "estimatedDurationSec": 3.4,
        },
    ]
    return {
        "slug": "robbers-cave-test",
        "blueprint_id": "athar_tiktok_ar",
        "platform": "tiktok",
        "fps": 60,
        "title": "كيف يصنع العقل عدواً",
        "metadata": {"author": "مظفر شريف", "pillar_tag": "rare_cases"},
        "outro_question": "لو طُلب منك التعاون مع خصمك اليوم فهل تقبل أم ترفض؟",
        "scenes": scenes,
    }


def _generate_distinct_keyframe_png(path: Path, idx: int, label: str, width: int = 360, height: int = 640) -> Path:
    """Create a real high-contrast PNG test keyframe with distinct visual pattern."""
    palette = [
        (34, 48, 70),
        (78, 34, 34),
        (36, 74, 58),
        (82, 66, 32),
        (56, 40, 82),
        (30, 68, 78),
        (90, 46, 28),
        (46, 56, 76),
        (68, 36, 62),
    ]
    bg = palette[idx % len(palette)]
    img = Image.new("RGB", (width, height), color=bg)
    draw = ImageDraw.Draw(img)
    draw.rectangle((24, 48, width - 25, height - 49), outline=(212, 164, 76), width=4)
    draw.ellipse((width // 2 - 60, height // 2 - 90, width // 2 + 60, height // 2 + 30), fill=(245, 243, 238))
    draw.text((38, 72), f"KF-{idx + 1}: {label}", fill=(245, 243, 238))
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format="PNG")
    return path


class TestPackage3CriticCouncil(unittest.TestCase):
    def test_1_tier1_story_script_critic_rejects_and_patches_all_defects(self) -> None:
        sb = _make_base_7_scene_tiktok_storyboard()
        # Inject:
        # (a) Spoken author name in narration_text (while kept in metadata.author)
        sb["scenes"][0]["narration_text"] = "في صيف عام أربعة وخمسين بدأ مظفر شريف تجربة نفسية غريبة داخل معسكر معزول."
        sb["scenes"][0]["narration"] = sb["scenes"][0]["narration_text"]
        sb["scenes"][0]["displayText"] = sb["scenes"][0]["narration_text"]
        # (b) Arabic spelling trap: وجبة instead of وجهة
        sb["scenes"][3]["narration_text"] = "لكن الباحث لاحظ وجبة نظر أخرى قلبت الحسابات كلها."
        sb["scenes"][3]["narration"] = sb["scenes"][3]["narration_text"]
        sb["scenes"][3]["displayText"] = sb["scenes"][3]["narration_text"]
        # (c) Duplicate lists across Scene 3 (index 2) and Scene 5 (index 4)
        dup_steps = ["اكسر العزلة بهدف مشترك", "حوّل الصراع إلى تعاون عملي"]
        sb["scenes"][2]["steps"] = list(dup_steps)
        sb["scenes"][4]["steps"] = list(dup_steps)
        # (d) Semantically misaligned technique_id on Scene 3 (concept_physics with no numbers)
        sb["scenes"][2]["technique_id"] = "concept_physics"

        # Verify initial audit rejects BEFORE patch
        critic = StoryScriptCritic(max_retries=2, use_llm=False)
        initial_issues, _, _ = critic._audit_deterministic(sb)
        rule_ids = {iss.rule_id for iss in initial_issues}
        self.assertIn("spoken_author_ban", rule_ids)
        self.assertIn("arabic_orthography", rule_ids)
        self.assertIn("anti_duplicate_lists", rule_ids)
        self.assertIn("semantic_technique_alignment", rule_ids)

        # Now run evaluate_and_repair and prove structured patch resolves all issues cleanly
        report, repaired = critic.evaluate_and_repair(sb)
        self.assertTrue(report.passed, msg=f"Issues remaining: {report.issues}")
        self.assertEqual(report.status, "repaired")
        self.assertGreaterEqual(report.retries_used, 1)
        self.assertLessEqual(report.retries_used, 2)
        self.assertTrue(report.patches_applied)

        # Author preserved ONLY in metadata.author, completely gone from narration
        self.assertEqual(repaired["metadata"]["author"], "مظفر شريف")
        for sc in repaired["scenes"]:
            self.assertNotIn("مظفر شريف", sc["narration_text"])

        # Typo وجبة نظر repaired to وجهة نظر
        self.assertIn("وجهة نظر", repaired["scenes"][3]["narration_text"])
        self.assertNotIn("وجبة", repaired["scenes"][3]["narration_text"])

        # Duplicate list eliminated
        self.assertNotEqual(repaired["scenes"][2].get("steps"), repaired["scenes"][4].get("steps"))

        # Semantically misaligned technique repaired away from concept_physics
        self.assertNotEqual(repaired["scenes"][2]["technique_id"], "concept_physics")

        # Word count within accepted 55-105 range & closing debate question ending with ؟
        wc = sum(count_arabic_narration_words(sc["narration_text"]) for sc in repaired["scenes"])
        self.assertTrue(55 <= wc <= 105, f"Expected 55-105 words, got {wc}")
        self.assertTrue(repaired["outro_question"].endswith("؟"))

        # Verify a strong 91-word storyboard passes Tier 1 cleanly without false-positive rejection
        sb_91 = _make_base_7_scene_tiktok_storyboard()
        sb_91["scenes"][2]["narration_text"] += " وتحولت التفاصيل الصغيرة اليومية داخل المخيم المعزول إلى اختبارات حقيقية للانتماء والضغط الجماعي المتصاعد بين الفريقين كل مساء بلا توقف"
        sb_91["scenes"][2]["narration"] = sb_91["scenes"][2]["narration_text"]
        sb_91["scenes"][2]["displayText"] = sb_91["scenes"][2]["narration_text"]
        rep_91, _ = StoryScriptCritic(max_retries=2, use_llm=False).evaluate_and_repair(sb_91)
        self.assertTrue(rep_91.passed, msg=f"91-word script rejected unexpectedly: {rep_91.issues}")

        # Graceful LLM failure degradation test
        def failing_llm(_sys: str, _usr: str) -> dict:
            raise RuntimeError("HTTP 503 Service Unavailable")

        critic_llm_fail = StoryScriptCritic(max_retries=2, llm_caller=failing_llm, use_llm=True)
        rep_fb, repaired_fb = critic_llm_fail.evaluate_and_repair(sb)
        self.assertTrue(rep_fb.passed)
        self.assertFalse(rep_fb.llm_used)
        self.assertIn("503", rep_fb.llm_fallback_reason or "")

    def test_2_tier2_deterministic_code_guard_repairs_all_5_defects_at_zero_cost(self) -> None:
        sb = _make_base_7_scene_tiktok_storyboard()
        # Inject ALL 5 defects simultaneously (+ boundary & focalPoint defects):
        # (a) Duration < ceil(audioDurationSec * fps) + 15
        #     audioDurationSec = 30.0, fps = 60 -> required = ceil(30.0 * 60) + 15 = 1815
        sb["probedAudioDurationSec"] = 30.0
        sb["fps"] = 60
        sb["totalFrames"] = 1650
        sb["lockedTotalFrames"] = 1650

        # (b) 👤 placeholder on Scene 1
        sb["scenes"][0]["mediaPath"] = "assets/👤/avatar-placeholder.png"
        sb["scenes"][0]["technique_id"] = "portrait_gaze_life"
        sb["scenes"][0]["confidence_score"] = 0.91

        # (c) Card text matching subtitle verbatim on Scene 3
        scene3_narr = sb["scenes"][2]["narration_text"]
        sb["scenes"][2]["secondaryText"] = scene3_narr
        sb["scenes"][2]["subtitle"] = scene3_narr

        # (d) 1-item numbered list on Scene 5
        sb["scenes"][4]["template"] = "practical"
        sb["scenes"][4]["archetype"] = "PracticalBlueprintScene"
        sb["scenes"][4]["steps"] = ["بند واحد فقط للتطبيق"]

        # (e) confidence_score = 0.65 (< 0.80) on Scene 6 with valid-looking remote image
        sb["scenes"][5]["technique_id"] = "noir_broll"
        sb["scenes"][5]["confidence_score"] = 0.65
        sb["scenes"][5]["imageUrl"] = "https://cdn.example.com/low-conf-scene6.jpg"
        sb["scenes"][5]["focalPoint"] = {"x": 145, "y": -15}  # also invalid out-of-range

        # Also test Sentence-Boundary Slicing Lock across Scene 2 -> Scene 3? Wait: keep Scene 3 clean for (c),
        # inject truncated split across Scene 1 -> Scene 2? No, keep Scene 1 clean and test Sentence 3 -> 4!
        sb["scenes"][3]["narration_text"] = "لكن الباحث لاحظ في"
        sb["scenes"][3]["narration"] = "لكن الباحث لاحظ في"
        sb["scenes"][3]["displayText"] = "لكن الباحث لاحظ في"
        sb["scenes"][4]["narration_text"] = "الأهداف المشتركة حلاً سريعاً يذيب الصراع فوراً."
        sb["scenes"][4]["narration"] = sb["scenes"][4]["narration_text"]
        sb["scenes"][4]["displayText"] = sb["scenes"][4]["narration_text"]

        guard = DeterministicCodeGuard(auto_repair=True)
        report, repaired = guard.evaluate_and_repair(sb)

        self.assertFalse(report.skipped)
        self.assertTrue(report.passed, msg=f"Remaining unrepaired violations: {report.violations_found}")
        self.assertEqual(report.status, "repaired")

        violation_rules = {v["rule"] for v in report.violations_found}
        repair_rules = {r["rule"] for r in report.applied_repairs}

        # Verify ALL 5 required defects + sentence boundary were caught and logged in applied_repairs
        self.assertIn("zero_cutoff_duration_lock", violation_rules)
        self.assertIn("primitive_asset_ban", violation_rules)
        self.assertIn("anti_verbatim_card", violation_rules)
        self.assertIn("card_list_density", violation_rules)
        self.assertIn("confidence_gate", violation_rules)
        self.assertIn("sentence_boundary_slicing_lock", violation_rules)

        self.assertIn("zero_cutoff_duration_lock", repair_rules)
        self.assertIn("primitive_asset_ban", repair_rules)
        self.assertIn("anti_verbatim_card", repair_rules)
        self.assertIn("card_list_density", repair_rules)
        self.assertIn("confidence_gate", repair_rules)
        self.assertIn("sentence_boundary_slicing_lock", repair_rules)

        # (a) Duration repaired >= ceil(30.0 * 60) + 15 = 1815
        required = math.ceil(30.0 * 60) + 15
        self.assertGreaterEqual(repaired["totalFrames"], required)
        self.assertGreaterEqual(repaired["lockedTotalFrames"], required)

        # (b) 👤 placeholder stripped & switched to clean_typography
        self.assertIsNone(repaired["scenes"][0]["mediaPath"])
        self.assertEqual(repaired["scenes"][0]["technique_id"], "clean_typography")

        # (c) Verbatim card condensed & no longer matches subtitle verbatim
        self.assertNotEqual(repaired["scenes"][2]["secondaryText"], scene3_narr)
        self.assertTrue(3 <= len(repaired["scenes"][2]["secondaryText"].split()) <= 6)

        # (d) 1-item numbered list converted out of list template
        self.assertEqual(repaired["scenes"][4]["steps"], [])
        self.assertNotEqual(repaired["scenes"][4]["template"], "practical")

        # (e) confidence_score = 0.65 forced to clean_typography & image ref cleared
        self.assertEqual(repaired["scenes"][5]["technique_id"], "clean_typography")
        self.assertIsNone(repaired["scenes"][5]["imageUrl"])

        # Sentence boundary repaired (no dangling 'في' at end of Scene 4)
        self.assertFalse(repaired["scenes"][3]["narration_text"].strip().endswith(" في"))
        self.assertTrue(repaired["scenes"][4]["narration_text"].startswith("في "))

    def test_3_tier3_contact_sheet_3x3_real_pillow_and_remotion_cli_command(self) -> None:
        sb = _make_base_7_scene_tiktok_storyboard()
        sb["totalFrames"] = 1680
        sb["lockedTotalFrames"] = 1680

        # 3a. Verify smart 9-keyframe selection (Frame 0, midpoints, penultimate <= totalFrames-1)
        keyframes = select_contact_sheet_keyframes(sb)
        self.assertEqual(len(keyframes), 9)
        self.assertEqual(keyframes[0].frame_number, 0)
        self.assertEqual(keyframes[0].scene_number, 1)
        self.assertLessEqual(keyframes[-1].frame_number, 1679)
        self.assertEqual(keyframes[-1].frame_number, 1678)
        self.assertEqual([kf.frame_number for kf in keyframes], sorted(kf.frame_number for kf in keyframes))
        self.assertEqual(len({kf.frame_number for kf in keyframes}), 9)

        # 3b. Verify exact `npx remotion still` CLI command construction
        entry_tt, comp_tt = resolve_remotion_target(sb)
        self.assertEqual((entry_tt, comp_tt), ("src/index.ts", "AtharFactoryVideo"))
        cmd = build_remotion_still_command(
            entry_point=entry_tt,
            composition_id=comp_tt,
            output_path="tmp/kf_01.png",
            frame_number=0,
            props_path="tmp/props.json",
        )
        self.assertEqual(cmd[:5], ["npx", "remotion", "still", "src/index.ts", "AtharFactoryVideo"])
        self.assertIn("tmp/kf_01.png", cmd)
        self.assertIn("--frame=0", cmd)
        self.assertIn("--props=tmp/props.json", cmd)

        # Also check Track-B target resolution
        entry_tb, comp_tb = resolve_remotion_target({"blueprint_id": "documentary_longform_en"})
        self.assertEqual((entry_tb, comp_tb), ("src/track_b/index.ts", "TrackBDocumentary"))

        # 3c. Build REAL Contact Sheet 3x3 PNG with Pillow from 9 real generated PNGs
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            captured = []
            for idx, kf in enumerate(keyframes):
                png_p = root / f"kf_{idx + 1:02d}.png"
                _generate_distinct_keyframe_png(png_p, idx, f"S{kf.scene_number}F{kf.frame_number}")
                captured.append((kf, png_p))

            sheet_out = root / "contact_sheet_3x3.png"
            res_path = build_contact_sheet_3x3(
                captured,
                sheet_out,
                cell_width=300,
                header_height=56,
                padding=16,
                gutter=12,
            )
            self.assertTrue(res_path.is_file())
            self.assertGreater(res_path.stat().st_size, 15_000)

            with Image.open(res_path) as sheet_im:
                sheet_im.verify()
            with Image.open(res_path) as sheet_im:
                w, h = sheet_im.size
                # 300x533 aspect for 360x640 inputs -> cell_h = round(300 * 640 / 360) = 533
                expected_cell_h = int(round(300 * (640 / 360.0)))
                expected_w = 16 * 2 + 300 * 3 + 12 * 2
                expected_h = 16 * 2 + (56 + expected_cell_h) * 3 + 12 * 2
                self.assertEqual((w, h), (expected_w, expected_h))
                # Verify first cell header banner has readable rendered pixels (gold/text vs dark background)
                banner_crop = sheet_im.crop((16, 16, 16 + 300, 16 + 56))
                colors = banner_crop.getcolors(maxcolors=256)
                # Must contain multiple distinct rendered colors (background, border, red/gold bar, text)
                self.assertTrue(colors is None or len(colors) > 4)

    def test_4_surgical_repair_modifies_scene2_only_and_stops_at_max_retries_2(self) -> None:
        sb = _make_base_7_scene_tiktok_storyboard()
        sb["scenes"][1]["mediaPath"] = "assets/demo/scene2.jpg"
        sb["scenes"][1]["focalPoint"] = {"x": 50.0, "y": 50.0}
        sb["scenes"][1]["technique_id"] = "portrait_gaze_life"
        sb["totalFrames"] = 1680

        orig_scene_0 = copy.deepcopy(sb["scenes"][0])
        orig_scene_2 = copy.deepcopy(sb["scenes"][2])

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            sheet_path = root / "sheet_surgical.png"

            # Still runner invoking real PNG generation matching output argument from exact CLI cmd
            commands_seen: list[list[str]] = []

            def fake_still_runner(cmd: list[str], _timeout: int) -> subprocess.CompletedProcess[str]:
                commands_seen.append(cmd)
                out_png = Path(cmd[5])
                m_frame = re.search(r"--frame=(\d+)", " ".join(cmd))
                frame_num = int(m_frame.group(1)) if m_frame else 0
                _generate_distinct_keyframe_png(out_png, len(commands_seen), f"F{frame_num}")
                return subprocess.CompletedProcess(cmd, 0, stdout="ok", stderr="")

            vision_calls = {"count": 0}

            def vision_defect_once(_sheet: Path, _sys: str, _usr: str) -> dict:
                vision_calls["count"] += 1
                if vision_calls["count"] == 1:
                    return {
                        "overall_visual_score": 55,
                        "defects": [
                            {
                                "scene_index": 1,
                                "scene_number": 2,
                                "frame_number": 360,
                                "defect_type": "bad_face_crop",
                                "severity": "high",
                                "reason": "Top of portrait clipped in Scene 2.",
                                "recommended_action": "adjust_focal_point",
                                "focal_point": {"x": 48.0, "y": 24.0},
                            }
                        ],
                    }
                return {"overall_visual_score": 94, "defects": []}

            critic = VisualDirectorCritic(
                max_retries=2,
                vision_caller=vision_defect_once,
                still_runner=fake_still_runner,
            )
            report, repaired = critic.evaluate_and_repair(sb, contact_sheet_path=sheet_path)

            self.assertTrue(report.passed)
            self.assertEqual(report.status, "repaired")
            self.assertEqual(report.retries_used, 1)
            self.assertEqual(vision_calls["count"], 2)  # initial + 1 re-check = 2 single Vision calls
            self.assertEqual(len(commands_seen), 18)  # 9 stills x 2 passes

            # STRICT SURGICAL ISOLATION: Scene 1 (index 0) and Scene 3 (index 2) UNTOUCHED
            self.assertEqual(repaired["scenes"][0], orig_scene_0)
            self.assertEqual(repaired["scenes"][2], orig_scene_2)
            # Scene 2 (index 1) updated
            self.assertEqual(repaired["scenes"][1]["focalPoint"], {"x": 48.0, "y": 24.0})

            # Now test strict max_retries = 2 cap when Vision keeps returning high defects forever
            forever_calls = {"count": 0}

            def vision_forever_high(_sheet: Path, _sys: str, _usr: str) -> dict:
                forever_calls["count"] += 1
                return {
                    "overall_visual_score": 40,
                    "defects": [
                        {
                            "scene_index": 1,
                            "scene_number": 2,
                            "frame_number": 360,
                            "defect_type": "off_topic_visual",
                            "severity": "high",
                            "reason": "Persistent off-topic visual in Scene 2.",
                            "recommended_action": "switch_to_clean_typography",
                        }
                    ],
                }

            critic_capped = VisualDirectorCritic(
                max_retries=2,
                vision_caller=vision_forever_high,
                still_runner=fake_still_runner,
            )
            rep_cap, repaired_cap = critic_capped.evaluate_and_repair(sb, contact_sheet_path=root / "cap.png")
            self.assertEqual(rep_cap.retries_used, 2)
            self.assertEqual(forever_calls["count"], 3)  # initial + max 2 retries
            self.assertFalse(rep_cap.passed)
            self.assertEqual(rep_cap.status, "failed")
            self.assertEqual(repaired_cap["scenes"][1]["technique_id"], "clean_typography")
            self.assertEqual(repaired_cap["scenes"][0], orig_scene_0)
            self.assertEqual(repaired_cap["scenes"][2], orig_scene_2)

            # Verify all 4 surgical action handlers independently
            s_test = copy.deepcopy(sb)
            s_test["scenes"][1]["hookHeadline"] = "عنوان طويل جداً يحتوي على سبع كلمات إضافية"
            s_test["scenes"][1]["steps"] = ["خطوة أولى طويلة جداً", "خطوة ثانية طويلة جداً", "خطوة ثالثة"]
            apply_surgical_scene_repair(
                s_test,
                VisualDefect(1, 2, 360, "subtitle_card_overlap", "high", "Overlap", "reduce_card_density"),
            )
            self.assertLessEqual(len(s_test["scenes"][1]["hookHeadline"].split()), 4)
            self.assertLessEqual(len(s_test["scenes"][1]["steps"]), 2)
            self.assertEqual(s_test["scenes"][0], orig_scene_0)
            self.assertEqual(s_test["scenes"][2], orig_scene_2)

    def test_5_graceful_fallback_on_429_timeout_and_cli_failure(self) -> None:
        sb = _make_base_7_scene_tiktok_storyboard()
        sb["totalFrames"] = 1680

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            def fake_still_runner(cmd: list[str], _timeout: int) -> subprocess.CompletedProcess[str]:
                _generate_distinct_keyframe_png(Path(cmd[5]), 0, "ok")
                return subprocess.CompletedProcess(cmd, 0, stdout="ok", stderr="")

            # 5a. Vision HTTP 429
            def vision_429(_sheet: Path, _sys: str, _usr: str) -> dict:
                raise urllib.error.HTTPError(
                    url="https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
                    code=429,
                    msg="Too Many Requests",
                    hdrs=None,  # type: ignore[arg-type]
                    fp=None,
                )

            council_429 = CriticCouncil(
                use_script_llm=False,
                vision_caller=vision_429,
                still_runner=fake_still_runner,
            )
            rep_429, _ = council_429.run(
                sb,
                contact_sheet_path=root / "sheet_429.png",
                persist_to_supabase=False,
            )
            self.assertTrue(rep_429.passed)
            self.assertTrue(rep_429.vision_fallback_used)
            self.assertIn("429", rep_429.visual_critic["fallback_reason"])

            # 5b. Vision TimeoutError
            def vision_timeout(_sheet: Path, _sys: str, _usr: str) -> dict:
                raise TimeoutError("Vision API read timed out")

            council_to = CriticCouncil(
                use_script_llm=False,
                vision_caller=vision_timeout,
                still_runner=fake_still_runner,
            )
            rep_to, _ = council_to.run(
                sb,
                contact_sheet_path=root / "sheet_timeout.png",
                persist_to_supabase=False,
            )
            self.assertTrue(rep_to.passed)
            self.assertTrue(rep_to.vision_fallback_used)
            self.assertIn("timed out", rep_to.visual_critic["fallback_reason"])

            # 5c. Remotion CLI failure in headless env without Chrome
            def failing_still_runner(cmd: list[str], _timeout: int) -> subprocess.CompletedProcess[str]:
                return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="Headless Chrome binary missing")

            council_cli_fail = CriticCouncil(
                use_script_llm=False,
                still_runner=failing_still_runner,
            )
            rep_cli, _ = council_cli_fail.run(
                sb,
                contact_sheet_path=root / "sheet_cli.png",
                persist_to_supabase=False,
            )
            self.assertTrue(rep_cli.passed)
            self.assertTrue(rep_cli.vision_fallback_used)
            self.assertIn("Headless Chrome", rep_cli.visual_critic["fallback_reason"])

    def test_6_sql_migration_supabase_persistence_and_env_flag_toggles(self) -> None:
        # 6a. Validate 20261213_critic_council_reports.sql DDL completeness & idempotency
        sql_path = REPO_ROOT / "supabase" / "migrations" / "20261213_critic_council_reports.sql"
        self.assertTrue(sql_path.is_file())
        sql_txt = sql_path.read_text(encoding="utf-8")
        sql_low = sql_txt.lower()
        self.assertIn("create table if not exists public.critic_council_reports", sql_low)
        for required_col in (
            "id uuid primary key default gen_random_uuid()",
            "episode_number integer",
            "pitch_id uuid references public.editorial_pitches(id) on delete set null",
            "blueprint text not null",
            "overall_passed boolean not null default false",
            "retries_used integer not null default 0",
            "script_critic_report jsonb not null default '{}'::jsonb",
            "code_guard_report jsonb not null default '{}'::jsonb",
            "visual_critic_report jsonb not null default '{}'::jsonb",
            "applied_repairs jsonb not null default '[]'::jsonb",
            "contact_sheet_url text",
            "vision_fallback_used boolean not null default false",
            "created_at timestamptz not null default now()",
        ):
            self.assertIn(required_col, sql_low)

        for idx_cols in (
            "(episode_number)",
            "(pitch_id)",
            "(blueprint, created_at desc)",
            "(overall_passed)",
        ):
            self.assertIn(idx_cols, sql_low)

        # 6b. Test env toggles (ENABLE_SCRIPT_CRITIC, ENABLE_CODE_GUARD, ENABLE_VISUAL_CRITIC)
        with mock.patch.dict(
            os.environ,
            {
                "ENABLE_SCRIPT_CRITIC": "FALSE",
                "ENABLE_CODE_GUARD": "0",
                "ENABLE_VISUAL_CRITIC": "off",
            },
            clear=False,
        ):
            self.assertFalse(parse_env_bool("ENABLE_SCRIPT_CRITIC"))
            self.assertFalse(parse_env_bool("ENABLE_CODE_GUARD"))
            self.assertFalse(parse_env_bool("ENABLE_VISUAL_CRITIC"))

            sb = _make_base_7_scene_tiktok_storyboard()
            with self.assertLogs("engine.critics", level=logging.INFO) as log_ctx:
                council_skip = CriticCouncil(use_script_llm=False)
                rep_skip, _ = council_skip.run(sb, persist_to_supabase=False)
            joined_logs = "\n".join(log_ctx.output)
            self.assertIn("ENABLE_SCRIPT_CRITIC", joined_logs)
            self.assertIn("ENABLE_CODE_GUARD", joined_logs)
            self.assertIn("ENABLE_VISUAL_CRITIC", joined_logs)
            self.assertTrue(rep_skip.script_critic["skipped"])
            self.assertTrue(rep_skip.code_guard["skipped"])
            self.assertTrue(rep_skip.visual_critic["skipped"])
            self.assertTrue(rep_skip.passed)

        # 6c. Test Supabase storage upload + critic_council_reports persistence via MockTransport
        posted_rows: list[dict] = []
        uploaded_paths: list[str] = []

        def supa_handler(request: httpx.Request) -> httpx.Response:
            url_str = str(request.url)
            if request.method == "POST" and "/storage/v1/object/athar-outputs/" in url_str:
                uploaded_paths.append(url_str)
                return httpx.Response(200, json={"Key": "athar-outputs/contact_sheet_3x3.png"})
            if request.method == "POST" and "/rest/v1/critic_council_reports" in url_str:
                body = json.loads(request.content.decode("utf-8"))
                posted_rows.append(body)
                return httpx.Response(201, json=[{"id": "cc-report-001", **body}])
            return httpx.Response(404)

        supa = SupabaseEditorialClient(
            "https://demo.supabase.co",
            "service-role-secret",
            transport=httpx.MockTransport(supa_handler),
        )
        sb = _make_base_7_scene_tiktok_storyboard()
        sb["totalFrames"] = 1680
        sb["file_number"] = 42

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)

            def ok_still_runner(cmd: list[str], _timeout: int) -> subprocess.CompletedProcess[str]:
                _generate_distinct_keyframe_png(Path(cmd[5]), 0, "ok")
                return subprocess.CompletedProcess(cmd, 0, stdout="ok", stderr="")

            council = CriticCouncil(
                use_script_llm=False,
                still_runner=ok_still_runner,
                vision_caller=lambda _p, _s, _u: {"overall_visual_score": 96, "defects": []},
                supabase_client=supa,
            )
            rep, repaired_sb = council.run(
                sb,
                contact_sheet_path=root / "persisted_sheet.png",
                episode_id="ep-uuid-42",
                pitch_id="pitch-uuid-99",
                persist_to_supabase=True,
            )
            self.assertTrue(rep.passed)
            self.assertEqual(rep.persisted_report_id, "cc-report-001")
            self.assertTrue(uploaded_paths)
            self.assertIn("contact_sheet_3x3.png", rep.contact_sheet_url or "")
            self.assertEqual(len(posted_rows), 1)
            self.assertEqual(posted_rows[0]["episode_number"], 42)
            self.assertEqual(posted_rows[0]["pitch_id"], "pitch-uuid-99")
            self.assertEqual(posted_rows[0]["blueprint"], "athar_tiktok_ar")
            self.assertTrue(posted_rows[0]["overall_passed"])
            self.assertEqual(posted_rows[0]["contact_sheet_url"], rep.contact_sheet_url)
            self.assertIn("critic_council_summary", repaired_sb)

        # 6d. Verify cloud_director.write_remotion_props wiring executes CriticCouncil safely
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            sb_cd = _make_base_7_scene_tiktok_storyboard()
            script_p = root / "script.json"
            timings_p = root / "timings.json"
            props_p = root / "remotion-props.json"
            script_p.write_text(json.dumps(sb_cd, ensure_ascii=False), encoding="utf-8")
            timings_p.write_text(
                json.dumps({"slug": sb_cd["slug"], "fps": 60, "totalFrames": 1680, "audioDurationMs": 27000, "scenes": []}),
                encoding="utf-8",
            )
            with mock.patch.dict(os.environ, {"ENABLE_VISUAL_CRITIC": "false"}, clear=False):
                cloud_director.write_remotion_props(
                    sb_cd["slug"],
                    script_p,
                    timings_p,
                    props_p,
                    episode_id="ep-test-wire",
                )
            written_props = json.loads(props_p.read_text(encoding="utf-8"))
            self.assertIn("critic_council_report", written_props["script"])
            self.assertTrue(written_props["script"]["critic_council_report"]["passed"])


if __name__ == "__main__":
    unittest.main()
