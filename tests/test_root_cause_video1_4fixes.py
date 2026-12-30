"""Regression tests verifying all 4 root-cause fixes proven in video_1.mp4."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.editorial import motion_choreography, tts_preprocessor  # noqa: E402
from engine.media import asset_guard  # noqa: E402
import xtts_voice_engine  # noqa: E402


BANNED_CLICHES = (
    "compass",
    "fountain pen",
    "magnifying glass",
    "pocket watch",
    "typewriter",
    "wall clock",
    "inkwell",
    "euro bills",
)


class TestRootCauseVideo1FourFixes(unittest.TestCase):
    def test_1_zero_antique_cliches_on_boundaries_script(self) -> None:
        raw_scenes = [
            ("طيبتك الزائدة تجعلك هدفا سهلا للاستغلال", "antique brass compass on wooden desk"),
            ("لا تقول لا خوفا من زعل الآخرين", "aged fountain pen and brass inkwell"),
            ("تعلم أن تضع حدودا واضحة من اليوم", "antique brass magnifying glass over paper"),
            ("التنازل المستمر يستنزف وقتك وكرامتك", "antique pocket watch on walnut desk"),
            ("كل مرة تسكت فيها تكبر المشكلة", "vintage mechanical typewriter ribbon"),
            ("احمِ مساحتك الشخصية قبل فوات الأوان", "ticking wall clock vintage office"),
            ("الاحترام يبدأ عندما يعرف الناس حدودك", "euro bills on archival desk"),
        ]
        for idx, (spoken, bad_prompt) in enumerate(raw_scenes):
            self.assertTrue(
                asset_guard.is_banned_antique_cliche_prompt(bad_prompt, spoken),
                f"Expected antique cliché detection for {bad_prompt!r}",
            )
            cleaned_flux = asset_guard.sanitize_flux_style_prompt(bad_prompt, idx, spoken_text=spoken)
            cleaned_dir = cloud_director.sanitize_literal_prop_prompt(bad_prompt, idx, spoken_text=spoken)
            for cliché in BANNED_CLICHES:
                self.assertNotIn(cliché, cleaned_flux.lower(), cleaned_flux)
                self.assertNotIn(cliché, cleaned_dir.lower(), cleaned_dir)

        # Fallback pools themselves must be 100% free of antique desk clichés
        all_fallbacks = (
            list(asset_guard.VIVID_PROP_FALLBACKS)
            + list(asset_guard.PSYCHOLOGY_FALLBACK_QUERIES)
            + list(asset_guard.TIER2_FALLBACK_QUERIES)
            + list(cloud_director.LITERAL_PROP_FALLBACKS)
            + list(cloud_director.CONCRETE_BROLL_FALLBACKS)
            + list(cloud_director.CONCRETE_QUERY_FALLBACKS)
            + [motion_choreography.DEFAULT_NEUTRAL_VISUAL_QUERY, motion_choreography.DEFAULT_PSYCHOLOGY_VISUAL_QUERY]
        )
        for item in all_fallbacks:
            low = item.lower()
            for cliché in BANNED_CLICHES:
                self.assertNotIn(cliché, low, f"Antique cliché {cliché!r} leaked into fallback {item!r}")

        # Literal Arabic mention MUST still be allowed
        self.assertFalse(asset_guard.is_banned_antique_cliche_prompt("brass compass", "أمسك القبطان بوصلة مكسورة"))
        self.assertFalse(asset_guard.is_banned_antique_cliche_prompt("fountain pen", "وقّع العقد باستخدام قلم حبر"))
        self.assertFalse(asset_guard.is_banned_antique_cliche_prompt("pocket watch", "أخرج ساعة جيب من معطفه"))

    def test_2_strip_all_tanween_and_final_harakat(self) -> None:
        s1 = "تقدم ثغرةً مجانيةً وخسارةً فادحةً"
        expected1 = "تقدم ثغرة مجانية وخسارة فادحة"
        self.assertEqual(cloud_director.strip_final_case_endings(s1), expected1)
        self.assertEqual(xtts_voice_engine.strip_final_case_endings(s1), expected1)
        self.assertEqual(tts_preprocessor.strip_all_tanween_and_final_harakat(s1), expected1)

        s2 = "مستعدٌّ لقطعِ العلاقاتِ بحجةِ الظروفِ"
        expected2 = "مستعدّ لقطع العلاقات بحجة الظروف"
        self.assertEqual(cloud_director.strip_final_case_endings(s2), expected2)
        self.assertEqual(xtts_voice_engine.strip_final_case_endings(s2), expected2)
        self.assertEqual(tts_preprocessor.strip_all_tanween_and_final_harakat(s2), expected2)

        # Ensure build_tts_text never re-injects tanween or final vowels via LEXICAL_VOCALIZATION_MAP
        built = tts_preprocessor.build_tts_text("بانهيار كامل خلال ساعات دون علم تقدم ثغرةً مجانيةً")
        for mark in ("\u064b", "\u064c", "\u064d"):
            self.assertNotIn(mark, built, f"Tanween leaked from build_tts_text: {built!r}")
        self.assertIn("خلال ساعات", built)
        self.assertIn("دون علم", built)
        self.assertIn("ثغرة مجانية", built)

        # Internal disambiguation & shadda preserved
        self.assertEqual(cloud_director.strip_final_case_endings("يُشطَبُ السِّعرُ"), "يُشطَب السِّعر")

    def test_3_postprocess_caps_doc_cards_scrubs_filler_and_frees_closing_question(self) -> None:
        raw = {
            "theme": "power",
            "title": "فخ الطيبة الزائدة",
            "scenes": [
                {
                    "id": "Scene01",
                    "archetype": "hook-card",
                    "template": "hook",
                    "displayText": "يعلمنا الملف الصارم هنا أن الطيبة بلا حدود خسارة.",
                    "narration_tashkeel": "يعلمنا الملف الصارم هنا أن الطيبةً بلا حدودٍ خسارةٌ.",
                    "visual_search_query_en": "antique brass compass wooden desk",
                },
                {
                    "id": "Scene02",
                    "archetype": "author-quote",
                    "template": "peak_quote",
                    "displayText": "من لا يقول لا يفتح ثغرة مجانية للاستغلال.",
                    "narration_tashkeel": "من لا يقول لا يفتح ثغرةً مجانيةً للاستغلالِ.",
                    "stampText": "ملف 64",
                },
                {
                    "id": "Scene03",
                    "archetype": "author-quote",
                    "template": "pause_dossier",
                    "displayText": "القاعدة الميدانية تقول إن التنازل الأول يكلفك كثيرا.",
                    "narration_tashkeel": "القاعدة الميدانية تقول إن التنازل الأول يكلفك كثيراً.",
                },
                {
                    "id": "Scene04",
                    "archetype": "peak_quote",
                    "template": "peak_quote",
                    "displayText": "فهل طيبتك تحميك فعلا أم تضعفك؟",
                    "narration_tashkeel": "فهل طيبتك تحميك فعلاً أم تضعفك؟",
                },
            ],
        }
        processed = cloud_director.postprocess_director_output(
            raw,
            slug="boundaries-test",
            platform="tiktok",
            target_duration_sec=35,
            user_prompt="الطيبة الزائدة ووضع الحدود في العلاقات",
        )
        sj = processed["script_json"]
        scenes = sj["scenes"]
        self.assertGreaterEqual(len(scenes), 4)

        # Zero meta-filler phrases survived in narration or stamps
        for sc in scenes:
            disp = sc.get("displayText") or ""
            spok = sc.get("spokenText") or ""
            for banned_ar in ("يعلمنا الملف الصارم", "القاعدة الميدانية", "سجل التحقيق", "ملف 64"):
                self.assertNotIn(banned_ar, disp)
                self.assertNotIn(banned_ar, spok)
                self.assertNotIn(banned_ar, str(sc.get("stamp_text") or ""))
            for mark in ("\u064b", "\u064c", "\u064d"):
                self.assertNotIn(mark, spok, f"Tanween survived in {sc['id']}: {spok!r}")

        # MAX 1 doc-card template per Short, NEVER on the closing question!
        doc_templates = {"peak_quote", "pause_dossier", "document_highlighter", "archival_doc", "book_reveal"}
        doc_count = sum(1 for sc in scenes if str(sc.get("template") or "").lower() in doc_templates)
        self.assertLessEqual(doc_count, 1, f"Expected <= 1 doc card per Short, got {doc_count}")
        last_sc = scenes[-1]
        self.assertNotIn(str(last_sc.get("template") or "").lower(), doc_templates)
        self.assertTrue(last_sc.get("is_closing_question"))
        self.assertNotIn("quoteText", last_sc)

        # Closing question prompt never falls back to antique desk cliché
        for sc in scenes:
            prop_p = str(sc.get("literal_prop_prompt") or "").lower()
            for cliché in BANNED_CLICHES:
                self.assertNotIn(cliché, prop_p, f"Antique cliché {cliché!r} survived in {sc['id']}: {prop_p!r}")


if __name__ == "__main__":
    unittest.main()
