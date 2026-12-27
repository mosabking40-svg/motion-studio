"""Step 2 CI Test Suite: Dark Paper-Collage Literal Asset, Cutout & Storyboard Pipeline."""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from engine.media.asset_guard import (  # noqa: E402
    FLUX_CUTOUT_PROMPT_TEMPLATE,
    FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE,
    search_pixabay_broll_hd,
    source_episode_visual_assets,
)
from engine.media.cutout_processor import (  # noqa: E402
    create_25d_blurred_backdrop,
    extract_paper_cutout,
)
import cloud_director  # noqa: E402


def _make_synthetic_prop_png(seed_shade: int = 24, *, size: int = 240) -> bytes:
    """Create a white-background PNG with a dark shape and an enclosed white highlight."""
    img = Image.new("RGB", (size, size), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    # Dark outer circular object (centered, well inside margins)
    draw.ellipse((60, 60, size - 60, size - 60), fill=(seed_shade, seed_shade + 4, seed_shade + 8))
    # Enclosed bright white inner highlight that MUST stay opaque after flood-fill
    cx, cy = size // 2, size // 2
    draw.ellipse((cx - 18, cy - 18, cx + 18, cy + 18), fill=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_synthetic_scene_png(base_rgb: tuple[int, int, int] = (140, 110, 75), *, size: int = 320) -> bytes:
    img = Image.new("RGB", (size, size), base_rgb)
    draw = ImageDraw.Draw(img)
    draw.rectangle((40, 40, size - 40, size - 40), fill=(min(255, base_rgb[0] + 50), min(255, base_rgb[1] + 40), base_rgb[2]))
    draw.line((0, 0, size, size), fill=(245, 210, 130), width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class TestStep2CollageAssets(unittest.TestCase):
    def test_extract_paper_cutout_preserves_inner_highlight_and_trims(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "prop_raw.png"
            dst = Path(tmp) / "prop_cutout.png"
            src.write_bytes(_make_synthetic_prop_png(seed_shade=28, size=260))

            out_path = extract_paper_cutout(src, dst, mode="high_contrast_noir", padding=6)
            self.assertTrue(out_path.is_file())

            with Image.open(out_path) as out_img:
                self.assertEqual(out_img.mode, "RGBA")
                arr = np.array(out_img, dtype=np.uint8)
                h, w, _ = arr.shape
                # Margins should be trimmed tightly around the 140x140 circle (+ rim + padding)
                self.assertLess(w, 240)
                self.assertLess(h, 240)

                alpha = arr[..., 3]
                # Corners outside the circle must be fully transparent
                self.assertEqual(int(alpha[0, 0]), 0)
                self.assertEqual(int(alpha[0, w - 1]), 0)
                self.assertEqual(int(alpha[h - 1, 0]), 0)
                self.assertEqual(int(alpha[h - 1, w - 1]), 0)

                # Non-empty alpha bounding box
                ys, xs = np.where(alpha > 200)
                self.assertGreater(ys.size, 5000)

                # Center pixel (inside the enclosed white highlight) MUST remain opaque & bright
                cy, cx = h // 2, w // 2
                self.assertEqual(int(alpha[cy, cx]), 255)
                center_luma = float(arr[cy, cx, :3].mean())
                self.assertGreater(center_luma, 200.0)

    def test_create_25d_blurred_backdrop_darkens_and_blurs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "scene.png"
            dst = Path(tmp) / "scene_bg_blur.jpg"
            src.write_bytes(_make_synthetic_scene_png((200, 180, 140), size=400))

            out_path = create_25d_blurred_backdrop(src, dst, blur_radius=14)
            self.assertTrue(out_path.is_file())
            self.assertGreater(out_path.stat().st_size, 500)

            with Image.open(src) as orig_im, Image.open(out_path) as blur_im:
                self.assertEqual(blur_im.format, "JPEG")
                self.assertEqual(blur_im.mode, "RGB")
                orig_mean = float(np.array(orig_im, dtype=np.float32).mean())
                blur_mean = float(np.array(blur_im, dtype=np.float32).mean())
                self.assertLess(blur_mean, orig_mean * 0.55)

    def test_pixabay_hd_selector_filters_size_and_width(self) -> None:
        def fake_get(_url: str, _headers: dict[str, str], _timeout: float):
            return {
                "hits": [
                    {
                        "id": 11,
                        "duration": 12,
                        "tags": "too small video",
                        "videos": {
                            "medium": {"url": "https://cdn.pixabay.com/11_m.mp4", "width": 960, "height": 540, "size": 3_000_000},
                            "large": {"url": "https://cdn.pixabay.com/11_l.mp4", "width": 1920, "height": 1080, "size": 30_000_000},  # >25MB
                        },
                    },
                    {
                        "id": 22,
                        "duration": 10,
                        "tags": "ticking wall clock dark",
                        "videos": {
                            "medium": {"url": "https://cdn.pixabay.com/22_m.mp4", "width": 1280, "height": 720, "size": 6_000_000},
                            "large": {"url": "https://cdn.pixabay.com/22_l.mp4", "width": 1920, "height": 1080, "size": 14_000_000},
                        },
                    },
                ]
            }

        cands = search_pixabay_broll_hd("ticking wall clock", api_key="px-test", http_get_json=fake_get)
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0].asset_id, "pixabay-video:22")
        self.assertEqual(cands[0].video_url, "https://cdn.pixabay.com/22_l.mp4")

    def test_step2_sourcing_dedup_fallback_unsplash_and_storyboard(self) -> None:
        cf_calls: list[str] = []
        wikimedia_calls: list[str] = []
        cf_counter = {"n": 0}
        sleeps: list[float] = []

        def fake_http_post(url: str, headers: dict[str, str], body: bytes, _timeout: float):
            self.assertIn("flux-1-schnell", url)
            self.assertEqual(headers.get("Authorization"), "Bearer cf-tok")
            payload = json.loads(body.decode("utf-8"))
            prompt = payload["prompt"]
            cf_calls.append(prompt)
            cf_counter["n"] += 1
            # Simulate transient HTTP 429 on first call to verify bounded retry
            if cf_counter["n"] == 1:
                return 429, {"content-type": "application/json"}, b'{"errors":[{"message":"rate limit"}]}'
            # Simulate Flux quota failure specifically on Scene05 to trigger Unsplash fallback
            if "hourglass" in prompt.lower():
                return 429, {"content-type": "application/json"}, b'{"errors":[{"message":"quota exceeded"}]}'
            if "pure flat solid white background" in prompt:
                img_bytes = _make_synthetic_prop_png(seed_shade=20 + cf_counter["n"] * 3, size=420)
            else:
                img_bytes = _make_synthetic_scene_png((110 + cf_counter["n"] * 12, 95, 70))
            envelope = json.dumps({"result": {"image": base64.b64encode(img_bytes).decode("ascii")}}).encode("utf-8")
            return 200, {"content-type": "application/json"}, envelope

        def fake_http_get_json(url: str, headers: dict[str, str], _timeout: float):
            if "commons.wikimedia.org" in url:
                wikimedia_calls.append(url)
                return {"query": {"pages": {}}}
            if "pixabay.com/api/videos/" in url:
                if "empty" in url:
                    return {"hits": []}
                return {
                    "hits": [
                        {
                            "id": 501,
                            "duration": 9,
                            "tags": "driving car night",
                            "videos": {
                                "medium": {"url": "https://cdn.pixabay.com/501_m.mp4", "width": 1280, "height": 720, "size": 5_000_000, "thumbnail": "https://cdn.pixabay.com/501.jpg"},
                            },
                        },
                        {
                            "id": 502,
                            "duration": 8,
                            "tags": "city traffic night",
                            "videos": {
                                "large": {"url": "https://cdn.pixabay.com/502_l.mp4", "width": 1920, "height": 1080, "size": 12_000_000, "thumbnail": "https://cdn.pixabay.com/502.jpg"},
                            },
                        },
                    ]
                }
            if "api.unsplash.com/search/photos" in url:
                self.assertEqual(headers.get("Authorization"), "Client-ID un-key")
                return {
                    "results": [
                        {
                            "id": "un-77",
                            "width": 1600,
                            "height": 900,
                            "alt_description": "moody antique brass hourglass dark studio",
                            "urls": {"regular": "https://images.unsplash.com/photo-77.jpg"},
                        }
                    ]
                }
            return {}

        def fake_http_get_bytes(url: str, _timeout: float) -> bytes | None:
            if url.endswith(".mp4"):
                return b"\x00\x00\x00\x18ftypmp42" + url.encode("utf-8")
            if "unsplash.com" in url:
                return _make_synthetic_scene_png((90, 80, 70), size=320)
            return None

        script = {
            "slug": "step2-collage-demo",
            "platform": "youtube",
            "scenes": [
                {
                    "id": "Scene01",
                    "display_text": "هذا هو الفخ الذي تقع فيه كل يوم",
                    "visual_mode": "cutout_prop",
                    "literal_prop_prompt": "sleeping executive in leather armchair",
                    "broll_query": "empty dark hallway",
                    "collage_accent": "crimson",
                    "stamp_text": "فخ",
                    "highlight_words": ["الفخ"],
                    "station_label": "المحطة 1: الفخ",
                    "estimatedDurationSec": 4.0,
                },
                {
                    "id": "Scene02",
                    "display_text": "عقلك يقود السيارة في الليل تلقائياً",
                    "visual_mode": "broll_video",
                    "literal_prop_prompt": "vintage car steering wheel",
                    "broll_query": "driving car night",
                    "collage_accent": "gold",
                    "stamp_text": None,
                    "highlight_words": ["يقود", "السيارة"],
                    "station_label": "المحطة 1: الفخ",
                    "estimatedDurationSec": 4.0,
                },
                {
                    "id": "Scene03",
                    "display_text": "الزحام لا يتوقف أبداً في منتصف الليل",
                    "visual_mode": "broll_video",
                    "literal_prop_prompt": "glowing traffic signal",
                    "broll_query": "city traffic night",
                    "collage_accent": "gold",
                    "stamp_text": None,
                    "highlight_words": ["الزحام"],
                    "station_label": "المحطة 2: الدليل",
                    "estimatedDurationSec": 4.0,
                },
                {
                    "id": "Scene04",
                    "display_text": "لكن هناك لحظة تكشف الوهم فوراً",
                    "visual_mode": "broll_video",
                    "literal_prop_prompt": "antique brass balance scale",
                    "broll_query": "empty unmatched query",
                    "collage_accent": "crimson",
                    "stamp_text": "وهم",
                    "highlight_words": ["الوهم"],
                    "station_label": "المحطة 2: الدليل",
                    "estimatedDurationSec": 4.0,
                },
                {
                    "id": "Scene05",
                    "display_text": "الوقت يتسرب من بين يديك بصمت",
                    "visual_mode": "editorial_scene",
                    "literal_prop_prompt": "antique brass hourglass in shadow",
                    "broll_query": "sand falling clock",
                    "collage_accent": "gold",
                    "stamp_text": "حقيقة",
                    "highlight_words": ["الوقت"],
                    "station_label": "المحطة 3: الحسم",
                    "estimatedDurationSec": 4.0,
                },
            ],
        }

        with tempfile.TemporaryDirectory() as tmp:
            assets_dir = Path(tmp) / "assets"
            sb_path = Path(tmp) / "step2-collage-demo-storyboard.json"
            audit = source_episode_visual_assets(
                script,
                output_dir=assets_dir,
                cloudflare_account_id="cf-acc",
                cloudflare_api_token="cf-tok",
                pixabay_api_key="px-key",
                unsplash_access_key="un-key",
                storyboard_out_path=sb_path,
                http_get_json=fake_http_get_json,
                http_get_bytes=fake_http_get_bytes,
                http_post=fake_http_post,
                sleep_fn=sleeps.append,
            )

            # ZERO Wikimedia calls for Step 2 scenes
            self.assertEqual(wikimedia_calls, [])
            # HTTP 429 retry executed
            self.assertGreaterEqual(len(sleeps), 1)

            # Exact counts across providers
            self.assertEqual(audit["flux_cutouts"], 1)
            self.assertEqual(audit["flux_scenes"], 1)  # Scene04 fallback from empty Pixabay!
            self.assertEqual(audit["pixabay_videos"], 2)  # Scene02 & Scene03 deduplicated IDs
            self.assertEqual(audit["unsplash"], 1)  # Scene05 fallback when Flux quota hit
            self.assertEqual(audit["empty_scenes"], 0)

            # Scene01 cutout created as transparent PNG + locked prompt template used
            sc1 = script["scenes"][0]
            self.assertTrue(sc1["cutout_url"].endswith("_cutout.png"))
            self.assertTrue(Path(sc1["cutout_url"]).is_file())
            self.assertIn(FLUX_CUTOUT_PROMPT_TEMPLATE.split("{prompt}")[0].strip(), cf_calls[0])

            # Scene02 & Scene03 have unique Pixabay MP4 files
            sc2 = script["scenes"][1]
            sc3 = script["scenes"][2]
            self.assertNotEqual(sc2["video_url"], sc3["video_url"])
            self.assertIn("501", sc2["video_url"])
            self.assertIn("502", sc3["video_url"])

            # Scene04 fell back cleanly from empty Pixabay to Flux editorial scene + 2.5D blurred backdrop
            sc4 = script["scenes"][3]
            self.assertEqual(sc4["source_provider"], "cloudflare_flux_scene")
            self.assertTrue(sc4["bg_blur_url"].endswith("_bg_blur.jpg"))
            self.assertTrue(any(FLUX_EDITORIAL_SCENE_PROMPT_TEMPLATE.split("{prompt}")[0].strip() in p for p in cf_calls))

            # Scene05 fell back cleanly to Unsplash + 2.5D blurred backdrop
            sc5 = script["scenes"][4]
            self.assertEqual(sc5["source_provider"], "unsplash")
            self.assertTrue(sc5["bg_blur_url"].endswith("_bg_blur.jpg"))

            # Storyboard JSON verified with all required keys
            self.assertTrue(sb_path.is_file())
            sb_data = json.loads(sb_path.read_text(encoding="utf-8"))
            self.assertEqual(len(sb_data), 5)
            required_keys = {
                "scene_index",
                "start_sec",
                "end_sec",
                "spoken_text",
                "visual_mode",
                "source_provider",
                "literal_prop_prompt",
                "broll_query",
                "media_url",
                "cutout_url",
                "bg_blur_url",
                "video_url",
                "collage_accent",
                "stamp_text",
                "highlight_words",
                "station_label",
            }
            for entry in sb_data:
                self.assertTrue(required_keys.issubset(entry.keys()))
                self.assertTrue(entry["media_url"] or entry["cutout_url"] or entry["video_url"])

    def test_cloud_director_literal_direction_and_banned_abstract_words(self) -> None:
        cleaned = cloud_director.sanitize_broll_query("autopilot psychology control danger habit")
        for banned in ("autopilot", "psychology", "control", "danger", "habit"):
            self.assertNotIn(banned, cleaned.lower().split())
        self.assertTrue(2 <= len(cleaned.split()) <= 4)

        scene = {
            "id": "Scene01",
            "displayText": "هذا الفخ الصامت يسرق تركيزك في كل لحظة",
            "emotion": "hook",
            "visual_mode": "photo",
            "visual_search_query_en": "brain habit autopilot night",
        }
        cloud_director.enrich_scene_collage_direction(scene, 0, 5, used_broll_queries=set(), used_prop_prompts=set())
        self.assertIn(scene["visual_mode"], ("cutout_prop", "broll_video", "editorial_scene"))
        self.assertIn(scene["collage_accent"], ("gold", "crimson"))
        self.assertTrue(scene["literal_prop_prompt"])
        self.assertTrue(scene["broll_query"])
        self.assertTrue(scene["station_label"].startswith("المحطة"))
        self.assertTrue(1 <= len(scene["highlight_words"]) <= 3)

    def test_github_workflow_wires_all_four_new_secrets(self) -> None:
        wf_text = (REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8")
        required_secrets = (
            "PIXABAY_API_KEY: ${{ secrets.PIXABAY_API_KEY }}",
            "CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
            "CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
            "UNSPLASH_ACCESS_KEY: ${{ secrets.UNSPLASH_ACCESS_KEY }}",
        )
        for line in required_secrets:
            # Must appear in draft, generate-script, extract-shorts, and render jobs
            self.assertGreaterEqual(
                wf_text.count(line),
                4,
                f"Expected {line!r} wired into all 4 pipeline jobs (found {wf_text.count(line)})",
            )


if __name__ == "__main__":
    unittest.main()
