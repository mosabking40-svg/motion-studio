"""Regression & gate tests for mandatory pre-render asset verification, Flux cutout safety,
green-screen/off-topic face blocking, workflow handoff, and editorial title/card sanity."""

from __future__ import annotations

import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image, ImageDraw
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import cloud_director  # noqa: E402
from engine.media.asset_guard import (  # noqa: E402
    generate_cloudflare_flux_image,
    is_pixabay_hit_relevant,
    search_pixabay_broll_hd,
    source_episode_visual_assets,
)
from engine.media.cutout_processor import (  # noqa: E402
    CutoutSanityError,
    compute_chroma_key_ratios,
    extract_paper_cutout,
)
import verify_render_assets  # noqa: E402


def _save_png(path: Path, img: Image.Image) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format="PNG")
    return path


def _make_valid_cutout_source(size: int = 384) -> Image.Image:
    """Dark textured object on pure white #FFFFFF suitable for crisp paper cutout extraction."""
    img = Image.new("RGB", (size, size), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.ellipse((90, 90, size - 90, size - 90), fill=(36, 32, 30))
    draw.ellipse((125, 125, size - 125, size - 125), fill=(85, 76, 68))
    draw.ellipse((155, 155, size - 155, size - 155), fill=(215, 200, 175))
    return img


def _make_valid_scene_photo(size: int = 384) -> Image.Image:
    """Moody dark documentary image with rich contrast (passes black/white/std/chroma guards)."""
    arr = np.zeros((size, size, 3), dtype=np.uint8)
    yy, xx = np.mgrid[:size, :size]
    base = 35 + ((xx * 95) // size) + ((yy * 40) // size)
    arr[..., 0] = np.clip(base + 18, 0, 255)
    arr[..., 1] = np.clip(base + 8, 0, 255)
    arr[..., 2] = np.clip(base - 8, 0, 255)
    img = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(img)
    draw.rectangle((60, 80, size - 60, size - 100), fill=(165, 130, 82))
    draw.ellipse((120, 110, 260, 250), fill=(42, 36, 30))
    return img


def _make_noisy_solid_png(base_val: int, noise: int = 3, size: int = 320) -> Image.Image:
    """High-entropy-enough PNG to exceed 2KB file size while still failing blank luminance/std checks."""
    rng = np.random.default_rng(7)
    arr = np.clip(base_val + rng.integers(-noise, noise + 1, size=(size, size, 3)), 0, 255).astype(np.uint8)
    return Image.fromarray(arr, mode="RGB")


def _make_chroma_screen_img(color: tuple[int, int, int], size: int = 320) -> Image.Image:
    """Create a >2KB realistic chroma-key green/blue screen frame with a tiny centered dark object."""
    rng = np.random.default_rng(13)
    arr = np.empty((size, size, 3), dtype=np.uint8)
    for ch in range(3):
        arr[..., ch] = np.clip(color[ch] + rng.integers(-10, 11, size=(size, size)), 0, 255).astype(np.uint8)
    img = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(img)
    draw.rectangle((120, 120, 200, 200), fill=(35, 30, 28))
    return img


class TestPreRenderAssetGate(unittest.TestCase):
    def test_verify_render_assets_catches_all_corrupt_blank_and_chroma_cases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pub = Path(tmp) / "public"
            adir = pub / "assets" / "gate-demo"
            adir.mkdir(parents=True, exist_ok=True)

            # 1) Blank white square (mean > 235)
            white_p = _save_png(adir / "blank_white.png", _make_noisy_solid_png(250, noise=4))
            res_w = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/blank_white.png", scene_id="S1", field="media_url", public_dir=pub
            )
            self.assertFalse(res_w.passed)
            self.assertTrue("blank_white" in res_w.reason or "low_contrast" in res_w.reason, res_w.reason)
            self.assertGreater(res_w.mean_luminance, 235.0)

            # 2) Solid black square (mean < 24)
            black_p = _save_png(adir / "solid_black.png", _make_noisy_solid_png(8, noise=6))
            res_b = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/solid_black.png", scene_id="S2", field="media_url", public_dir=pub
            )
            self.assertFalse(res_b.passed)
            self.assertIn("solid_black", res_b.reason)
            self.assertLess(res_b.mean_luminance, 24.0)

            # 3) Empty transparent cutout (visible_ratio < 0.06)
            trans_arr = np.zeros((320, 320, 4), dtype=np.uint8)
            trans_arr[10:18, 10:18] = (200, 180, 150, 255)  # tiny specks, < 0.1% visible
            # Make file > 2KB by embedding random invisible RGB noise (alpha stays 0)
            rng = np.random.default_rng(21)
            trans_arr[..., :3] = np.where(trans_arr[..., 3:4] > 0, trans_arr[..., :3], rng.integers(0, 255, size=(320, 320, 3), dtype=np.uint8))
            _save_png(adir / "empty_cutout.png", Image.fromarray(trans_arr, mode="RGBA"))
            res_t = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/empty_cutout.png", scene_id="S3", field="cutout_url", public_dir=pub
            )
            self.assertFalse(res_t.passed)
            self.assertIn("transparent_blank", res_t.reason)
            self.assertLess(res_t.visible_ratio, 0.06)

            # 4) Unkeyed opaque cutout (visible_ratio > 0.94)
            _save_png(adir / "unkeyed_cutout.png", _make_valid_scene_photo(320))
            res_u = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/unkeyed_cutout.png", scene_id="S4", field="cutout_url", public_dir=pub
            )
            self.assertFalse(res_u.passed)
            self.assertIn("unkeyed_cutout", res_u.reason)

            # 5) Green-screen chroma frame (chroma_green_ratio > 0.12)
            _save_png(adir / "green_screen.png", _make_chroma_screen_img((18, 210, 42)))
            res_g = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/green_screen.png", scene_id="S5", field="media_url", public_dir=pub
            )
            self.assertFalse(res_g.passed)
            self.assertIn("chroma_key_screen", res_g.reason)
            self.assertGreater(res_g.chroma_green_ratio, 0.12)

            # 6) Blue-screen chroma frame (chroma_blue_ratio > 0.12)
            _save_png(adir / "blue_screen.png", _make_chroma_screen_img((18, 52, 220)))
            res_bl = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/blue_screen.png", scene_id="S6", field="media_url", public_dir=pub
            )
            self.assertFalse(res_bl.passed)
            self.assertIn("chroma_key_screen", res_bl.reason)
            self.assertGreater(res_bl.chroma_blue_ratio, 0.12)

            # 7) Missing file
            res_m = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/does_not_exist.png", scene_id="S7", field="cutout_url", public_dir=pub
            )
            self.assertFalse(res_m.passed)
            self.assertEqual(res_m.reason, "missing_file")

            # 8) Valid cutout & valid dark editorial photo PASS cleanly
            raw_prop = _save_png(adir / "raw_prop.png", _make_valid_cutout_source(384))
            cutout_p = extract_paper_cutout(raw_prop, adir / "valid_cutout.png", mode="high_contrast_noir")
            res_ok_c = verify_render_assets.inspect_asset_file(
                f"assets/gate-demo/{cutout_p.name}", scene_id="S8", field="cutout_url", public_dir=pub
            )
            self.assertTrue(res_ok_c.passed, res_ok_c.reason)

            _save_png(adir / "valid_scene.png", _make_valid_scene_photo(384))
            res_ok_s = verify_render_assets.inspect_asset_file(
                "assets/gate-demo/valid_scene.png", scene_id="S9", field="media_url", public_dir=pub
            )
            self.assertTrue(res_ok_s.passed, res_ok_s.reason)

            # 9) Full strict script verification fails on missing/blank and repairs cleanly when valid fallback exists
            script_repairable = {
                "slug": "gate-demo",
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "cutout_prop",
                        "cutout_url": "assets/gate-demo/blank_white.png",
                        "media_url": "assets/gate-demo/valid_scene.png",
                    }
                ],
            }
            ok_rep, _, errs_rep = verify_render_assets.verify_script_assets(
                script_repairable, public_dir=pub, auto_repair=True, strict=True
            )
            self.assertTrue(ok_rep, errs_rep)
            self.assertEqual(script_repairable["scenes"][0]["cutout_url"], "")
            self.assertEqual(script_repairable["scenes"][0]["media_url"], "assets/gate-demo/valid_scene.png")

            script_unrecoverable = {
                "slug": "gate-demo",
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "cutout_prop",
                        "cutout_url": "assets/gate-demo/missing_cutout.png",
                        "media_url": "assets/gate-demo/solid_black.png",
                    }
                ],
            }
            ok_bad, _, errs_bad = verify_render_assets.verify_script_assets(
                script_unrecoverable, public_dir=pub, auto_repair=True, strict=True
            )
            self.assertFalse(ok_bad)
            self.assertTrue(errs_bad)

    def test_cutout_processor_rejects_blank_white_and_unkeyed_solid_never_writing_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            # Solid white image -> subject erased -> raises CutoutSanityError and writes NO output
            white_src = _save_png(tdir / "white.png", Image.new("RGB", (320, 320), (255, 255, 255)))
            out_w = tdir / "white_cutout.png"
            with self.assertRaises(CutoutSanityError):
                extract_paper_cutout(white_src, out_w)
            self.assertFalse(out_w.exists())

            # Unkeyed opaque dark scene (no white border) -> fails visible_ratio > 0.94 -> raises
            solid_src = _save_png(tdir / "scene.png", _make_valid_scene_photo(320))
            out_s = tdir / "scene_cutout.png"
            with self.assertRaises(CutoutSanityError):
                extract_paper_cutout(solid_src, out_s)
            self.assertFalse(out_s.exists())

    def test_pixabay_blocks_green_screen_and_smiling_faces_in_tense_scenes(self) -> None:
        # Chroma-key tags blocked unconditionally
        for bad_tag in (
            "business man, green screen, office",
            "clock ticking, greenscreen, loop",
            "abstract, chroma key, effect",
            "particles, keying, background",
            "fire, alpha matte, overlay",
            "studio, blue screen, person",
        ):
            ok, reason = is_pixabay_hit_relevant(bad_tag, "office meeting")
            self.assertFalse(ok, f"Should block chroma tag {bad_tag!r}")
            self.assertIn("chroma_key_tag", reason)

        # Smiling close-up portrait blocked on tense meeting / conflict / finance context
        ok_face, reason_face = is_pixabay_hit_relevant(
            "woman smiling, portrait, face closeup, beauty",
            "tense office meeting conflict",
            topic_context="اجتماع حاد في العمل وضغط القرار",
        )
        self.assertFalse(ok_face)
        self.assertIn("off_topic_face_tag", reason_face)

        # Chroma pixel ratio checker flags green & blue screens cleanly
        g_ratios = compute_chroma_key_ratios(_make_chroma_screen_img((10, 215, 35)))
        self.assertGreater(g_ratios["chroma_green_ratio"], 0.12)
        b_ratios = compute_chroma_key_ratios(_make_chroma_screen_img((10, 40, 225)))
        self.assertGreater(b_ratios["chroma_blue_ratio"], 0.12)
        scene_ratios = compute_chroma_key_ratios(_make_valid_scene_photo(256))
        self.assertLessEqual(scene_ratios["chroma_green_ratio"], 0.12)
        self.assertLessEqual(scene_ratios["chroma_blue_ratio"], 0.12)

        # source_episode_visual_assets rejects a Pixabay clip with green-screen thumbnail pixels
        green_buf = io.BytesIO()
        _make_chroma_screen_img((15, 220, 40), size=256).save(green_buf, format="JPEG")
        green_bytes = green_buf.getvalue()

        def fake_get_json(url, headers, timeout):
            if "pixabay.com" in url:
                return {
                    "hits": [
                        {
                            "id": 901,
                            "duration": 8,
                            "tags": "office, meeting, dark",
                            "videos": {
                                "large": {
                                    "url": "https://cdn.pixabay.com/901.mp4",
                                    "width": 1920,
                                    "height": 1080,
                                    "size": 4_000_000,
                                    "thumbnail": "https://cdn.pixabay.com/901.jpg",
                                }
                            },
                        }
                    ]
                }
            return {}

        with tempfile.TemporaryDirectory() as tmp:
            sc = {
                "slug": "green-block",
                "platform": "tiktok",
                "scenes": [
                    {
                        "id": "Scene01",
                        "visual_mode": "broll_video",
                        "broll_query": "office meeting dark",
                        "display_text": "اجتماع حاد داخل المكتب",
                    }
                ],
            }
            audit = source_episode_visual_assets(
                sc,
                output_dir=Path(tmp) / "assets",
                pixabay_api_key="px-key",
                http_get_json=fake_get_json,
                http_get_bytes=lambda u, _t: green_bytes if u.endswith(".jpg") else b"mp4",
            )
            self.assertEqual(audit["pixabay_videos"], 0)
            self.assertGreaterEqual(audit["rejected_count"], 1)

        # Cloudflare Flux error path returns None cleanly without raising
        res_none = generate_cloudflare_flux_image(
            "brass compass",
            account_id="acct",
            api_token="tok",
            max_retries=0,
            http_post=lambda _u, _h, _b, _t: (500, {"content-type": "application/json"}, b'{"errors":[{"message":"boom"}]}'),
        )
        self.assertIsNone(res_none)

    def test_cloud_director_title_grammar_and_complete_evidence_headlines(self) -> None:
        fixed = cloud_director.repair_arabic_title_grammar(
            "الطيار الآلي: كيف تسرق قراراتك كل يوم؟",
            topic_context="الطيار الآلي في الدماغ",
        )
        self.assertIn("كيف يسرق قراراتك", fixed)
        self.assertNotIn("كيف تسرق قراراتك", fixed)

        ev = cloud_director.ensure_complete_evidence_headline("هذا الكتاب يكشف كيف يهرب دماغك من", max_words=5)
        self.assertFalse(ev.endswith(" من"))
        self.assertNotIn("هذا الكتاب يكشف", ev)
        self.assertTrue(2 <= len(ev.split()) <= 5)

    def test_github_workflow_yaml_valid_and_enforces_handoff_and_gate(self) -> None:
        wf_path = REPO_ROOT / ".github" / "workflows" / "render-video.yml"
        wf_text = wf_path.read_text(encoding="utf-8")
        wf = yaml.safe_load(wf_text)
        jobs = wf["jobs"]

        draft_run = "\n".join(str(s.get("run") or "") for s in jobs["draft"]["steps"])
        self.assertIn("assets-bundle.tar.gz", draft_run)
        self.assertIn("verify_render_assets.py", draft_run)
        self.assertTrue(any(s.get("uses") == "actions/upload-artifact@v4" and "draft-assets" in str((s.get("with") or {}).get("name") or "") for s in jobs["draft"]["steps"]))

        gen_steps = jobs["generate-script"]["steps"]
        self.assertTrue(any(s.get("uses") == "actions/upload-artifact@v4" and "generated-assets" in str((s.get("with") or {}).get("name") or "") for s in gen_steps))

        ext_run = "\n".join(str(s.get("run") or "") for s in jobs["extract-shorts"]["steps"])
        self.assertIn("assets-bundle.tar.gz", ext_run)
        self.assertIn("verify_render_assets.py", ext_run)

        ren_steps = jobs["render"]["steps"]
        ren_run = "\n".join(str(s.get("run") or "") for s in ren_steps)
        self.assertIn("assets-bundle.tar.gz", ren_run)
        self.assertIn("verify_render_assets.py", ren_run)
        self.assertIn("--strict", ren_run)
        self.assertTrue(any(s.get("uses") == "actions/download-artifact@v4" and "generated-assets" in str((s.get("with") or {}).get("name") or "") for s in ren_steps))
        # Ensure render verifies actual files exist on disk instead of trusting HAS_AUDIT alone
        self.assertIn("HAS_LOCAL_ASSETS", ren_run)


if __name__ == "__main__":
    unittest.main()
