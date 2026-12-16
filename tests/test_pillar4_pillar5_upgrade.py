"""Targeted regression & upgrade tests for Pillars 1, 4, and 5 of Athar Studio.

Covers:
1. Pillar 4 (YouTube Run #104 fix): `athar_youtube_ar` Scene04 with contextual historical year `1995`
   on card and scalar count `3` in narration passes `audit_card_narration_consistency` AND `CriticCouncil`,
   while genuine contradicting scalars/years are caught and repaired without mutating `narration_text`.
2. Pillar 5 (VS Polarity): `classify_comparison_polarity` assigns gold `positive` to Expert/Truth side
   even when placed on Top/Side A and red `negative` to Ignorant/Blind Confidence side on Bottom/Side B.
3. Pillar 5 (Arabic Card Sanitizer & Spelling): `enforce_card_copy_constraints` and
   `cloud_director._condense_card_label` NEVER strip Arabic negation/function words (`لا`, `ما`, `في`, `هذا`)
   or slice mid-clause; `repair_arabic_orthography` & `sanitize_arabic_text` normalize `علي` -> `على`
   while preserving proper names (`محمد علي`, `علي بن`) and `عليّ`.
4. Pillar 5 (List Dedup & Scene 01 Hook Framing): `deduplicate_list_title_from_items` strips duplicate heading
   from item #1; `asset_guard._is_oversized_closeup_face_or_mouth` rejects extreme frame-0 close-ups.
5. Pillar 1 (Real-Time Pipeline Telemetry): `PipelineTelemetryTracker` records real stage transitions and
   falls back cleanly when optional Supabase telemetry columns are absent (`PGRST204`).
"""

from __future__ import annotations

import copy
from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.core.locks import enforce_card_copy_constraints  # noqa: E402
from engine.critics import CriticCouncil  # noqa: E402
from engine.editorial import (  # noqa: E402
    PIPELINE_STAGE_LABELS,
    PipelineTelemetryTracker,
    apply_athar_metadata_and_repairs,
    audit_card_narration_consistency,
    classify_comparison_polarity,
    deduplicate_list_title_from_items,
    normalize_arabic_ala_preposition,
    repair_arabic_orthography,
)
from engine.guards.asset_guard import _is_oversized_closeup_face_or_mouth  # noqa: E402
import cloud_director  # noqa: E402


def _make_youtube_run104_storyboard() -> dict:
    """Minimal realistic `athar_youtube_ar` script modeling Run #104 Scene04 contextual year 1995 vs scalar 3."""
    long_filler = (
        "تكشف التجربة الميدانية كيف يبني الإنسان تصوراً خاطئاً عن مهارته الحقيقية عندما يغيب المعيار الموضوعي "
        "وتغيب التغذية الراجعة الصادقة من المحيطين به عبر الزمن."
    )
    scenes = []
    for idx in range(1, 13):
        sid = f"Scene{idx:02d}"
        if idx == 4:
            scenes.append(
                {
                    "id": sid,
                    "template": "book_card",
                    "archetype": "BookReferenceStage",
                    "technique_id": "archival_dossier",
                    "confidence_score": 0.92,
                    "hookHeadline": "تجربة السطو الغريب",
                    "bookTitle": "تجربة السطو الغريب",
                    "bookSubtitle": "دراسة نفسية عام 1995",
                    "secondaryText": "تجربة عام 1995",
                    "narration_text": "في تجربة شهيرة امتدت ثلاثة أيام متتالية طلب الباحثون من المشاركين تقدير كفاءتهم بدقة.",
                    "narration": "في تجربة شهيرة امتدت ثلاثة أيام متتالية طلب الباحثون من المشاركين تقدير كفاءتهم بدقة.",
                    "displayText": "في تجربة شهيرة امتدت ثلاثة أيام متتالية طلب الباحثون من المشاركين تقدير كفاءتهم بدقة.",
                    "estimatedDurationSec": 35.0,
                }
            )
        elif idx == 5:
            scenes.append(
                {
                    "id": sid,
                    "template": "comparison",
                    "archetype": "SymmetricSplitDuel",
                    "technique_id": "clean_typography",
                    "confidence_score": 0.92,
                    "comparisonData": {
                        "sideALabel": "الخبير",
                        "sideAText": "الخبير — يعرف عيوب عمله بوضوح",
                        "sideBLabel": "الجاهل",
                        "sideBText": "الجاهل — ثقة عمياء زائفة",
                    },
                    "narration_text": "بينما يشك الخبير في قدراته ويدقق في أخطائه يمتلئ الجاهل بثقة عمياء زائفة.",
                    "narration": "بينما يشك الخبير في قدراته ويدقق في أخطائه يمتلئ الجاهل بثقة عمياء زائفة.",
                    "displayText": "بينما يشك الخبير في قدراته ويدقق في أخطائه يمتلئ الجاهل بثقة عمياء زائفة.",
                    "estimatedDurationSec": 36.0,
                }
            )
        else:
            body_text = " ".join([long_filler] * 4)
            scenes.append(
                {
                    "id": sid,
                    "template": "dossier" if idx == 1 else "cutout_story",
                    "archetype": "DossierHeroTitle" if idx == 1 else "EvidenceFileFolder",
                    "technique_id": "clean_typography",
                    "confidence_score": 0.92,
                    "hookHeadline": "لماذا نثق بأنفسنا أكثر مما نستحق؟",
                    "secondaryText": "وهم الكفاءة الذاتية",
                    "narration_text": body_text,
                    "narration": body_text,
                    "displayText": body_text,
                    "estimatedDurationSec": 36.0,
                }
            )
    return {
        "slug": "athar-yt-1a27ac9be23-74b4",
        "blueprint_id": "athar_youtube_ar",
        "platform": "youtube",
        "title": "لماذا يظن الأقل خبرة أنهم الأذكى؟",
        "metadata": {"author": "ديفيد دانينغ وجاستن كروغر"},
        "outro_question": "وهنا يظل التساؤل قائماً: كيف تختبر معرفتك قبل أن يخدعك وهم الثقة؟",
        "scenes": scenes,
    }


class TestPillar4YouTubeFix(unittest.TestCase):
    def test_youtube_contextual_year_1995_vs_scalar_3_passes_council(self) -> None:
        sb = _make_youtube_run104_storyboard()
        # Run unified deterministic repairs directly on `athar_youtube_ar`
        apply_athar_metadata_and_repairs(
            sb,
            author_name="ديفيد دانينغ وجاستن كروغر",
            platform="youtube",
            blueprint_id="athar_youtube_ar",
        )
        scene04_errs = audit_card_narration_consistency(sb["scenes"][3])
        self.assertEqual(
            scene04_errs,
            [],
            msg=f"Contextual year 1995 vs scalar 3 must NOT falsely fail: {scene04_errs}",
        )

        # Tier 1 + Tier 2 CriticCouncil must pass cleanly without LLM calls needed
        council = CriticCouncil(use_script_llm=False)
        report, reviewed = council.run(
            sb,
            verify_disk_assets=False,
            enable_script_critic=True,
            enable_code_guard=True,
            enable_visual_critic=False,
            persist_to_supabase=False,
        )
        self.assertTrue(report.passed, msg=f"YouTube CriticCouncil failed unexpectedly: {report.script_critic}")
        # Expert side A in Scene05 must carry explicit positive polarity
        comp5 = reviewed["scenes"][4]["comparisonData"]
        self.assertEqual(comp5["sideAVerdict"], "positive")
        self.assertEqual(comp5["sideBVerdict"], "negative")
        self.assertEqual(comp5["positiveSide"], "A")

    def test_genuine_contradicting_year_and_scalar_are_repaired_without_touching_narration(self) -> None:
        scene = {
            "id": "Scene04",
            "statData": {"value": 99, "unitLabel": "في المئة"},
            "bookSubtitle": "دراسة سنة 1981",
            "secondaryText": "99 مشاركاً في التجربة",
            "narration_text": "في تجربة عام 1999 شارك ثلاثة متطوعين فقط في الاختبار.",
            "narration": "في تجربة عام 1999 شارك ثلاثة متطوعين فقط في الاختبار.",
            "displayText": "في تجربة عام 1999 شارك ثلاثة متطوعين فقط في الاختبار.",
        }
        orig_narr = copy.deepcopy(scene["narration_text"])
        errs_before = audit_card_narration_consistency(scene)
        self.assertGreaterEqual(len(errs_before), 1)

        sb = {
            "slug": "athar-yt-repair-test",
            "blueprint_id": "athar_youtube_ar",
            "platform": "youtube",
            "scenes": [scene],
        }
        apply_athar_metadata_and_repairs(sb, platform="youtube", blueprint_id="athar_youtube_ar")
        # Narration track is sacred and untouched
        self.assertEqual(scene["narration_text"], orig_narr)
        self.assertEqual(audit_card_narration_consistency(scene), [])


class TestPillar5VideoTemplateAndArabicFixes(unittest.TestCase):
    def test_vs_comparison_polarity_not_inverted(self) -> None:
        # Case 1: Expert on Side A (Top), Blind Ignorance on Side B (Bottom)
        res_a = classify_comparison_polarity(
            {
                "sideALabel": "الخبير",
                "sideAText": "الخبير — يعرف عيوب عمله بوضوح",
                "sideBLabel": "الجاهل",
                "sideBText": "الجاهل — ثقة عمياء زائفة",
            }
        )
        self.assertEqual(res_a["sideAVerdict"], "positive")
        self.assertEqual(res_a["sideBVerdict"], "negative")
        self.assertEqual(res_a["positiveSide"], "A")

        # Case 2: Illusion on Side A (Top), Reality/Consciousness on Side B (Bottom)
        res_b = classify_comparison_polarity(
            {
                "sideALabel": "الوهم",
                "sideAText": "ثقة عمياء زائفة بالقدرات",
                "sideBLabel": "الوعي",
                "sideBText": "الخبير يدرك حدود معرفته بدقة",
            }
        )
        self.assertEqual(res_b["sideAVerdict"], "negative")
        self.assertEqual(res_b["sideBVerdict"], "positive")
        self.assertEqual(res_b["positiveSide"], "B")

    def test_arabic_card_sanitizer_never_strips_negation_or_prepositions(self) -> None:
        phrase = "هل ترى ما لا أراه في هذا العمل الآن؟"
        res_locks = enforce_card_copy_constraints(
            phrase,
            subtitle_text="نسخة مختلفة للترجمة السفلية لا تطابق البطاقة.",
            min_words=3,
            max_words=6,
        )
        # Must NEVER strip internal negation/function words (`ما`, `لا`, `في`, `هذا`) to produce broken Arabic
        condensed = cloud_director._condense_card_label(
            phrase,
            "هذا نص آخر للترجمة الصوتية في المشهد.",
            max_words=6,
        )
        for text_out in (res_locks["headline"], condensed):
            self.assertNotIn("ترى أراه", text_out)
            if "ترى" in text_out and "أراه" in text_out:
                self.assertIn("ما", text_out)
                self.assertIn("لا", text_out)

        clause_phrase = "قل لزميلك بصدق: هذا العمل يحتاج مراجعة شاملة"
        clean_clause = cloud_director._condense_card_label(
            clause_phrase,
            "حوار مختلف في الصوت المسموع",
            max_words=5,
        )
        # Must split at ':' clause boundary cleanly, never dangling 'قل لزميلك بصدق: يبدو'
        self.assertIn(
            clean_clause,
            {"قل لزميلك بصدق", "هذا العمل يحتاج مراجعة شاملة"},
        )

    def test_arabic_ala_orthography_preserves_proper_names(self) -> None:
        self.assertEqual(
            normalize_arabic_ala_preposition("التركيز علي المشكلة الحقيقية"),
            "التركيز على المشكلة الحقيقية",
        )
        # Proper names & `عليّ` must stay intact!
        self.assertEqual(
            normalize_arabic_ala_preposition("أثبت الباحث محمد علي الفكرة بدقة"),
            "أثبت الباحث محمد علي الفكرة بدقة",
        )
        self.assertEqual(
            normalize_arabic_ala_preposition("روى علي بن أبي طالب حكمة بليغة"),
            "روى علي بن أبي طالب حكمة بليغة",
        )
        self.assertIn(
            "على المشكلة",
            cloud_director.sanitize_arabic_text("التعرف علي المشكلة خطوة أساسية"),
        )
        self.assertIn(
            "على الحل",
            repair_arabic_orthography("اعتمد علي الحل العلمي"),
        )

    def test_list_heading_dedup_and_scene1_closeup_face_guard(self) -> None:
        deduped = deduplicate_list_title_from_items(
            "كيف تحمي قرارك من الخداع",
            [
                "١. كيف تحمي قرارك من الخداع",
                "٢. اطلب رأياً ناقداً قبل النشر",
                "٣. دوّن افتراضاتك قبل التنفيذ",
            ],
        )
        self.assertEqual(len(deduped), 2)
        self.assertNotIn("كيف تحمي قرارك من الخداع", deduped[0])

        # Oversized face close-up dominating > 40% height at Frame 0 MUST be rejected
        rejected, reason = _is_oversized_closeup_face_or_mouth(
            [(200, 150, 620, 760)],
            img_w=1080,
            img_h=1920,
            is_frame_zero=True,
        )
        self.assertTrue(rejected, msg="Extreme nose/eye close-up at Frame 0 must be rejected")
        self.assertIn("close-up", reason.lower())

        # Balanced medium editorial portrait at Frame 0 passes cleanly
        ok_rejected, _ = _is_oversized_closeup_face_or_mouth(
            [(380, 260, 240, 320)],
            img_w=1080,
            img_h=1920,
            is_frame_zero=True,
        )
        self.assertFalse(ok_rejected)


class TestPillar1PipelineTelemetryTracker(unittest.TestCase):
    def test_telemetry_records_stages_and_handles_missing_columns_gracefully(self) -> None:
        calls: list[tuple[str, dict]] = []

        def fake_patch(url: str, key: str, payload: dict) -> tuple[bool, int, str]:
            calls.append((url, copy.deepcopy(payload)))
            # Simulate pre-migration DB rejecting `pipeline_telemetry` column on first PATCH
            if "pipeline_telemetry" in payload:
                return False, 400, "Could not find the 'pipeline_telemetry' column of 'episodes' in PGRST204"
            return True, 200, ""

        sj: dict = {"slug": "athar-tt-tel"}
        tracker = PipelineTelemetryTracker(
            episode_id="11111111-1111-4111-8111-111111111111",
            script_json=sj,
            github_run_id=987654,
            supabase_url="https://mock.supabase.co",
            supabase_key="service-role-key",
            patch_fn=fake_patch,
        )
        tracker.start_stage("fact_hunting")
        tracker.start_stage("jury_selection")
        tracker.complete_stage("jury_selection")
        tracker.start_stage("critic_audit")
        tracker.complete_stage("critic_audit")

        self.assertEqual(sj["pipeline_stage"], "critic_audit")
        self.assertEqual(sj["github_run_id"], 987654)
        events = sj["pipeline_telemetry"]["events"]
        self.assertEqual([e["key"] for e in events], ["fact_hunting", "jury_selection", "critic_audit"])
        self.assertEqual(events[0]["status"], "done")
        self.assertEqual(events[0]["label_ar"], PIPELINE_STAGE_LABELS["fact_hunting"])
        self.assertEqual(events[2]["status"], "done")
        # Fallback stripped the missing column cleanly and succeeded on retry + remembered stripping
        self.assertTrue(len(calls) >= 4)
        self.assertNotIn("pipeline_telemetry", calls[-1][1])


if __name__ == "__main__":
    unittest.main()
