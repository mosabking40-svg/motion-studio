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

    def test_4_flux_final_prompt_contains_zero_negative_item_lists_and_tts_sukun_sentence(self) -> None:
        import base64
        import io
        import json
        from PIL import Image, ImageDraw

        buf = io.BytesIO()
        im = Image.new("RGB", (320, 320), (255, 255, 255))
        d = ImageDraw.Draw(im)
        d.ellipse((60, 60, 260, 260), fill=(180, 90, 50))
        im.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")

        captured_prompts: list[str] = []

        def fake_post(url: str, headers: dict, body: bytes, timeout: float):
            payload = json.loads(body.decode("utf-8"))
            captured_prompts.append(payload["prompt"])
            return (
                200,
                {"content-type": "application/json"},
                json.dumps({"result": {"image": b64}}).encode("utf-8"),
            )

        dirty_inputs = [
            "firm raised hand forming stop gesture, no pocket watch, no fountain pen, no magnifying glass, no euro bills, without clocks, avoid antique items, vintage desk, detective desk, surrounded by floating objects",
            "strictly no cartoon, no anime, no wall clock, no typewriter, cracked clear glass shield standing upright",
            "antique pocket watch on walnut desk, no magnifying glass, without inkwell",
        ]
        forbidden_substrings = (
            "no pocket",
            "no fountain",
            "no magnifying",
            "no euro",
            "no wall clock",
            "no typewriter",
            "without ",
            "avoid ",
            "strictly no",
            "zero text",
            "no letters",
            "no watermark",
            "vintage desk",
            "detective",
            "surrounded by",
        )
        for dirty in dirty_inputs:
            res = asset_guard.generate_cloudflare_flux_image(
                dirty,
                visual_mode="cutout_prop",
                spoken_text="تعلم أن تضع حدودا واضحة اليوم",
                account_id="acct",
                api_token="tok",
                http_post=fake_post,
            )
            self.assertIsNotNone(res)
            res_ed = asset_guard.generate_cloudflare_flux_image(
                dirty,
                visual_mode="editorial_scene",
                spoken_text="تعلم أن تضع حدودا واضحة اليوم",
                account_id="acct",
                api_token="tok",
                http_post=fake_post,
            )
            self.assertIsNotNone(res_ed)

        self.assertEqual(len(captured_prompts), len(dirty_inputs) * 2)
        for sent in captured_prompts:
            low = sent.lower()
            for bad in forbidden_substrings:
                self.assertNotIn(bad, low, f"Found forbidden negative/clutter phrase {bad!r} in Flux prompt: {sent!r}")

        # Verify split closing question clears stale inherited media & prompts so it sources its own asset
        split_out = cloud_director.split_closing_question_from_doc_scene([
            {
                "id": "Scene05",
                "template": "peak_quote",
                "archetype": "peak_quote",
                "displayText": "الاحترام يبدأ حين تضع حدودا واضحة. فهل تحمي مساحتك اليوم؟",
                "narration_tashkeel": "الاحترام يبدأ حين تضع حدودا واضحة. فهل تحمي مساحتك اليوم؟",
                "cutout_url": "assets/demo/s5_cutout.png",
                "media_url": "assets/demo/s5_raw.png",
                "literal_prop_prompt": "heavy wooden door",
            }
        ])
        self.assertEqual(len(split_out), 2)
        self.assertNotIn("cutout_url", split_out[1])
        self.assertNotIn("media_url", split_out[1])
        self.assertNotIn("literal_prop_prompt", split_out[1])

        # Verify TTS natural contemporary Arabic i'rab directive in Python engine
        expected_tts_clause = (
            "Read in natural contemporary Arabic YouTube narration: soften and drop classical case endings "
            "(i'rab) and unnecessary tanween at natural pauses using light sukun, never sounding like a "
            "classical grammar textbook."
        )
        self.assertIn(expected_tts_clause, xtts_voice_engine.GEMINI_DOC_PERFORMANCE_PROMPT)


if __name__ == "__main__":
    unittest.main()
