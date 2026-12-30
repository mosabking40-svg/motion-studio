"""Unit tests for the 4 surgical Athar Studio Shorts QA fixes:
(a) Zero hardcoded example prompts (shopping cart, chess king, alarm clock smashing, wallet leaking)
    and Flux style guardrails banning cartoon/anime/pirate/treasure chest/chibi/2d comic characters.
(b) Strict rejection of close-up face/red-light Pixabay tags unless explicit human interview/action.
(c) Episode-wide zero asset reuse across an entire Short (including non-adjacent scenes) + fresh fallback generation.
(d) Stamp max length <= 2 words (<= 14 chars) and rejection of unspoken book titles (e.g. التفكير، بسرعة وببطء).
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director  # noqa: E402
from engine.media import asset_guard  # noqa: E402
import spinoff_slicer  # noqa: E402
import verify_render_assets  # noqa: E402


def _make_vivid_cutout_png(seed_color: tuple[int, int, int] = (186, 128, 48), size: int = 320) -> bytes:
    im = Image.new("RGB", (size, size), (255, 255, 255))
    d = ImageDraw.Draw(im)
    d.ellipse((70, 70, size - 70, size - 70), fill=seed_color, outline=(40, 28, 18), width=6)
    d.rectangle((120, 120, 200, 200), fill=(235, 215, 175))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


class TestShortsQaFourFixes(unittest.TestCase):
    def test_a_zero_hardcoded_example_prompts_and_flux_cartoon_guardrail(self) -> None:
        banned_examples = (
            "shopping cart",
            "chess king",
            "alarm clock smashing",
            "wallet leaking",
        )
        for rel in ("scripts/cloud_director.py", "engine/media/asset_guard.py"):
            src = (REPO_ROOT / rel).read_text(encoding="utf-8").lower()
            for phrase in banned_examples:
                self.assertNotIn(
                    phrase,
                    src,
                    f"Hardcoded example prompt {phrase!r} must be purged from {rel}",
                )

        # Verify Flux prompt templates are strictly POSITIVE (zero negated nouns — flux-1-schnell draws what you negate!)
        for tpl in (asset_guard.FLUX_CUTOUT_PROMPT_TEMPLATE, asset_guard.FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE):
            low = tpl.lower()
            self.assertIn("editorial realism", low)
            for forbidden in (
                "cartoon",
                "anime",
                "pirate",
                "treasure chest",
                "chibi",
                "2d comic characters",
                "no pocket",
                "no fountain",
                "no magnifying",
                "no euro",
                "without ",
                "avoid ",
                "strictly no",
            ):
                self.assertNotIn(forbidden, low, f"Negated/banned noun {forbidden!r} must NEVER appear in Flux template")

        # Verify sanitizers reject/strip cartoon, anime, pirate, treasure chest, chibi, 2d comic characters
        for bad_prompt in (
            "cartoon treasure chest overflowing with coins",
            "anime pirate holding compass",
            "chibi 2d comic characters smiling in office",
            "pirate treasure chest glowing gold",
        ):
            self.assertTrue(asset_guard.is_banned_cartoon_style_prompt(bad_prompt), bad_prompt)
            cleaned_flux = asset_guard.sanitize_flux_style_prompt(bad_prompt, 0)
            self.assertFalse(asset_guard.is_banned_cartoon_style_prompt(cleaned_flux), cleaned_flux)
            cleaned_hook = asset_guard.enforce_hook_cutout_prompt(bad_prompt, "عقلك يعمل كآلة مبرمجة")
            self.assertFalse(asset_guard.is_banned_cartoon_style_prompt(cleaned_hook), cleaned_hook)
            self.assertIn("gear", cleaned_hook.lower())
            cleaned_dir = cloud_director.sanitize_literal_prop_prompt(bad_prompt, 1)
            self.assertFalse(asset_guard.is_banned_cartoon_style_prompt(cleaned_dir), cleaned_dir)

        # Verify generate_cloudflare_flux_image sanitizes cartoon prompts before POSTing
        captured_prompts: list[str] = []
        valid_b64 = base64.b64encode(_make_vivid_cutout_png()).decode("ascii")

        def fake_post(url: str, headers: dict, body: bytes, timeout: float):
            payload = json.loads(body.decode("utf-8"))
            captured_prompts.append(payload["prompt"])
            return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": valid_b64}}).encode("utf-8")

        out_bytes = asset_guard.generate_cloudflare_flux_image(
            "cartoon treasure chest pirate chibi",
            visual_mode="cutout_prop",
            account_id="acct",
            api_token="tok",
            http_post=fake_post,
        )
        self.assertIsNotNone(out_bytes)
        self.assertEqual(len(captured_prompts), 1)
        user_subject = captured_prompts[0].split("centered on pure flat", 1)[0].lower()
        for forbidden in ("cartoon", "pirate", "treasure chest", "chibi"):
            self.assertNotIn(forbidden, user_subject)

    def test_b_pixabay_strictly_rejects_closeup_faces_and_red_light_tags(self) -> None:
        bad_cases = [
            ("woman, face, eyes, closing eyes, red light", "breaking routine gears"),
            ("girl, staring, neon face, portrait", "freedom path morning"),
            ("model, beauty, portrait, glamour", "calm desk morning"),
            ("closeup face, eyes, lips, red light", "moving road"),
            ("man closeup, portrait, staring", "city street"),
            ("woman, red light, dark, moody", "light bulb switch"),
            ("face, eyes, closeup, dark", "clockwork wheel"),
        ]
        for tags, query in bad_cases:
            ok, reason = asset_guard.is_pixabay_hit_relevant(tags, query)
            self.assertFalse(ok, f"Expected Pixabay rejection for tags={tags!r}, query={query!r}")
            self.assertIn("off_topic_face_tag", reason, f"Unexpected reason={reason!r} for tags={tags!r}")

        # Explicit human interview query allowed
        ok_interview, _ = asset_guard.is_pixabay_hit_relevant(
            "woman, speaking, interview, studio",
            "podcast interview studio",
        )
        self.assertTrue(ok_interview)

        # Clean concrete object/scene clips still allowed
        ok_clock, _ = asset_guard.is_pixabay_hit_relevant(
            "clock, desk, vintage, time",
            "ticking wall clock",
        )
        self.assertTrue(ok_clock)

        ok_typing, _ = asset_guard.is_pixabay_hit_relevant(
            "business, man, typing, laptop, desk",
            "hands typing laptop",
        )
        self.assertTrue(ok_typing)

    def test_c_episode_wide_zero_asset_reuse_across_short(self) -> None:
        # Non-adjacent duplicates (Scene01 == Scene03 video, Scene02 == Scene04 cutout) must be cleared
        scenes = [
            {"id": "Scene01", "video_url": "assets/s/traffic.mp4", "media_url": "assets/s/t1.jpg"},
            {"id": "Scene02", "cutout_url": "assets/s/scale_cutout.png", "media_url": "assets/s/scale_raw.png"},
            {"id": "Scene03", "video_url": "assets/s/traffic.mp4", "media_url": "assets/s/t3.jpg"},
            {"id": "Scene04", "cutout_url": "assets/s/scale_cutout.png", "media_url": "assets/s/scale_raw.png"},
        ]
        cleared = asset_guard.enforce_episode_wide_asset_uniqueness(scenes)
        self.assertGreaterEqual(cleared, 3)
        self.assertEqual(scenes[2]["video_url"], "")
        self.assertEqual(scenes[3]["cutout_url"], "")
        self.assertEqual(scenes[3]["media_url"], "")

        # spinoff_slicer episode-wide dedup catches non-adjacent reuse too
        sp_scenes = [
            {"id": "S1", "video_url": "assets/ep/traffic.mp4"},
            {"id": "S2", "cutout_url": "assets/ep/scale.png"},
            {"id": "S3", "video_url": "assets/ep/traffic.mp4"},
            {"id": "S4", "cutout_url": "assets/ep/scale.png"},
        ]
        spinoff_slicer._dedupe_consecutive_scene_assets(sp_scenes)
        self.assertEqual(sp_scenes[2]["video_url"], "")
        self.assertEqual(sp_scenes[3]["cutout_url"], "")

        # verify_render_assets flags non-adjacent reuse in a Short (platform='tiktok')
        short_script = {
            "slug": "qa-short",
            "platform": "tiktok",
            "scenes": [
                {"id": "S1", "video_url": "https://cdn.example/traffic.mp4"},
                {"id": "S2", "cutout_url": "https://cdn.example/scale.png"},
                {"id": "S3", "video_url": "https://cdn.example/traffic.mp4"},
            ],
        }
        ok, _res, errs = verify_render_assets.verify_script_assets(short_script, strict=True)
        self.assertFalse(ok)
        self.assertTrue(any("episode_wide_asset_reuse" in e for e in errs), errs)

        # source_episode_visual_assets regenerates a fresh unique Flux asset instead of keeping a stale Short duplicate
        with tempfile.TemporaryDirectory() as tmp:
            colors = [(190, 60, 48), (60, 140, 185), (180, 150, 45)]
            call_idx = {"n": 0}

            def fake_post(url: str, headers: dict, body: bytes, timeout: float):
                png = _make_vivid_cutout_png(colors[call_idx["n"] % len(colors)])
                call_idx["n"] += 1
                return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": base64.b64encode(png).decode("ascii")}}).encode("utf-8")

            sc_list = [
                {
                    "id": "Scene01",
                    "visual_mode": "cutout_prop",
                    "literal_prop_prompt": "antique brass compass on dark desk",
                    "displayText": "البداية",
                },
                {
                    "id": "Scene02",
                    "visual_mode": "cutout_prop",
                    "literal_prop_prompt": "vintage mechanical metronome walnut case",
                    "displayText": "المنتصف",
                },
                {
                    "id": "Scene03",
                    "visual_mode": "cutout_prop",
                    "literal_prop_prompt": "aged fountain pen and brass inkwell",
                    "displayText": "النهاية",
                    # Simulate stale duplicate from Scene01 entering sourcing
                    "cutout_url": "",
                },
            ]
            script_doc = {"slug": "short-uniq", "platform": "tiktok", "scenes": sc_list}
            asset_guard.source_episode_visual_assets(
                script_doc,
                output_dir=Path(tmp) / "assets",
                cloudflare_account_id="acct",
                cloudflare_api_token="tok",
                http_post=fake_post,
            )
            cutouts = [s.get("cutout_url") for s in script_doc["scenes"] if s.get("cutout_url")]
            self.assertEqual(len(cutouts), 3, script_doc["scenes"])
            self.assertEqual(len(set(cutouts)), 3, cutouts)

    def test_d_stamp_max_two_words_14_chars_and_blocks_unspoken_book_title(self) -> None:
        book_title = "التفكير، بسرعة وببطء"
        unspoken_beat = "هذا الجزء من عقلك يتخذ القرار دون أي مجهود"

        self.assertIsNone(
            cloud_director.sanitize_stamp_text(book_title, unspoken_beat, book_title_ar=book_title)
        )
        self.assertIsNone(
            cloud_director.sanitize_stamp_text("التفكير بسرعة", unspoken_beat, book_title_ar=book_title)
        )
        # > 14 chars even with 2 words rejected
        self.assertIsNone(
            cloud_director.sanitize_stamp_text("القرارات التلقائية", unspoken_beat)
        )
        # Valid concise <= 2 word / <= 14 char dramatic stamps allowed
        self.assertEqual(cloud_director.sanitize_stamp_text("فخ", unspoken_beat), "فخ")
        self.assertEqual(cloud_director.sanitize_stamp_text("حقيقة مرة", unspoken_beat), "حقيقة مرة")
        self.assertLessEqual(len("حقيقة مرة".split()), 2)
        self.assertLessEqual(len("حقيقة مرة"), 14)

        sc = {
            "id": "Scene03",
            "display_text": unspoken_beat,
            "stamp_text": book_title,
            "stampText": book_title,
            "emotion": "narrative",
        }
        enriched = cloud_director.enrich_scene_collage_direction(
            sc, 2, 6, used_broll_queries=set(), book_title_ar=book_title
        )
        self.assertIsNone(enriched.get("stamp_text"))
        self.assertNotIn("stampText", enriched)


if __name__ == "__main__":
    unittest.main()
