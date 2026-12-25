"""Comprehensive QA test suite for Athar Studio Dark Paper-Collage Master Pass.

Verifies:
1) `extract_paper_cutout` outputs a visible high-contrast silver-gelatin RGBA PNG with
   `mean_luminance > 45`, `std_dev > 15`, transparent exterior, AND baked warm-paper
   sticker border (`#EAE4D7`).
2) `asset_guard.py` decodes BOTH raw PNG bytes and JSON base64 payloads from Cloudflare Flux,
   strictly rejects solid-black images (`mean < 24`), rejects off-topic Pixabay hits
   (e.g. `moon` for `office work`), strips leading `public/` from local Remotion asset paths,
   and falls back cleanly from broken cutout -> raw Flux -> Unsplash.
3) `cloud_director.py` strips Arabic stop-words from `highlight_words`, preserves complete
   station labels without mid-phrase slicing, sanitizes `%` metric hallucination (`10 دقائق`),
   and fixes Arabic TTS agreement slips (`أربعة حالات` -> `أربع حالات`, `الطيار الآلية` -> `الطيار الآلي`,
   `طاقة العصبية` -> `الطاقة العصبية`).
4) `motion_choreography.py` enforces anti-repetition (same `visual_mode` never > 2x consecutively).
5) Pipeline reliability checks (`render-video.yml` timeout >= 35, 4 media secrets, `xtts_voice_engine.py`,
   `word_aligner.py`).
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

from engine.editorial.motion_choreography import enforce_anti_repetition_choreography
from engine.media.asset_guard import (
    _decode_cloudflare_flux_image_bytes,
    _to_asset_rel_or_str,
    is_pixabay_hit_relevant,
    search_pixabay_broll_hd,
    source_episode_visual_assets,
    validate_visual_bytes_or_path,
)
from engine.media.cutout_processor import (
    STICKER_BORDER_COLOR_RGB,
    compute_image_luminance_stats,
    extract_paper_cutout,
)
import cloud_director


def _make_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_dark_object_on_white(size: int = 384) -> Image.Image:
    """Create a realistic dark object (like a vintage pocket watch) on pure #FFFFFF white."""
    arr = np.full((size, size, 3), 255, dtype=np.uint8)
    yy, xx = np.ogrid[:size, :size]
    cx, cy = size // 2, size // 2
    dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
    outer = dist <= size * 0.30
    inner = dist <= size * 0.22
    highlight = ((xx - cx + 28) ** 2 + (yy - cy + 28) ** 2) <= (size * 0.08) ** 2
    # Deliberately dark shadows (20..65) to verify silver-gelatin curve lifts shadows instead of crushing
    arr[outer] = (32, 28, 26)
    arr[inner] = (58, 52, 46)
    arr[highlight] = (230, 224, 212)
    return Image.fromarray(arr, mode="RGB")


def test_cutout_silver_gelatin_visible_and_baked_sticker_border(tmp_path: Path) -> None:
    raw = tmp_path / "raw_watch.png"
    out = tmp_path / "cutout_watch.png"
    _make_dark_object_on_white(384).save(raw)

    extract_paper_cutout(raw, out, mode="high_contrast_noir")
    assert out.is_file()

    with Image.open(out) as im:
        assert im.mode == "RGBA"
        rgba = np.array(im, dtype=np.uint8)

    stats = compute_image_luminance_stats(out)
    assert stats["mean_luminance"] > 45.0, f"Expected lifted silver-gelatin luminance > 45, got {stats}"
    assert stats["std_dev"] > 15.0, f"Expected crisp contrast std_dev > 15, got {stats}"

    # Exterior corners must be transparent
    assert int(rgba[0, 0, 3]) == 0
    assert int(rgba[0, -1, 3]) == 0
    assert int(rgba[-1, 0, 3]) == 0

    # Verify baked warm-paper sticker border pixels (#EAE4D7 ± 12) exist around silhouette
    rgb = rgba[..., :3].astype(np.int16)
    alpha = rgba[..., 3]
    target = np.array(STICKER_BORDER_COLOR_RGB, dtype=np.int16)
    border_match = (alpha > 180) & (np.max(np.abs(rgb - target), axis=2) <= 14)
    assert int(np.sum(border_match)) > 200, "Expected visible 3px #EAE4D7 cut-paper sticker border pixels"


def test_flux_decoder_raw_png_and_json_base64() -> None:
    sample_png = _make_png_bytes(_make_dark_object_on_white(280))
    # 1) Raw PNG bytes
    decoded_raw = _decode_cloudflare_flux_image_bytes({"content-type": "image/png"}, sample_png)
    assert decoded_raw == sample_png

    # 2) Raw PNG even with generic octet-stream content type (magic bytes)
    decoded_magic = _decode_cloudflare_flux_image_bytes({"content-type": "application/octet-stream"}, sample_png)
    assert decoded_magic == sample_png

    # 3) JSON base64 envelope
    b64 = base64.b64encode(sample_png).decode("ascii")
    # Insert newlines to verify resilient stripping
    b64_wrapped = b64[:60] + "\n" + b64[60:]
    json_payload = json.dumps({"success": True, "result": {"image": b64_wrapped}}).encode("utf-8")
    decoded_json = _decode_cloudflare_flux_image_bytes({"content-type": "application/json"}, json_payload)
    assert decoded_json == sample_png

    # 4) Reject JPEG bytes missing JSON check? Test magic bytes \xff\xd8
    jpeg_buf = io.BytesIO()
    _make_dark_object_on_white(280).save(jpeg_buf, format="JPEG")
    jpg_bytes = jpeg_buf.getvalue()
    assert jpg_bytes.startswith(b"\xff\xd8")
    assert _decode_cloudflare_flux_image_bytes({}, jpg_bytes) == jpg_bytes


def test_luminance_guard_rejects_solid_black_and_undersized() -> None:
    black_img = Image.fromarray(np.zeros((320, 320, 3), dtype=np.uint8), mode="RGB")
    ok_b, stats_b, reason_b = validate_visual_bytes_or_path(_make_png_bytes(black_img), label="black_test")
    assert not ok_b
    assert stats_b["mean_luminance"] < 24.0
    assert "solid-black" in reason_b

    tiny_img = _make_dark_object_on_white(128)
    ok_t, _stats_t, reason_t = validate_visual_bytes_or_path(_make_png_bytes(tiny_img), label="tiny_test")
    assert not ok_t
    assert "dimensions" in reason_t

    blank_rgba = Image.fromarray(np.zeros((320, 320, 4), dtype=np.uint8), mode="RGBA")
    ok_a, _stats_a, reason_a = validate_visual_bytes_or_path(_make_png_bytes(blank_rgba), label="blank_test")
    assert not ok_a
    assert "blank" in reason_a


def test_asset_guard_strips_public_prefix_and_rejects_black_flux_to_unsplash(tmp_path: Path) -> None:
    assert _to_asset_rel_or_str(Path("public/assets/demo-ep/Scene01_prop_cutout.png")) == "assets/demo-ep/Scene01_prop_cutout.png"
    assert _to_asset_rel_or_str(Path("/repo/public/assets/demo-ep/bg.jpg")) == "assets/demo-ep/bg.jpg"

    black_png = _make_png_bytes(Image.fromarray(np.zeros((320, 320, 3), dtype=np.uint8), mode="RGB"))
    good_unsplash_jpg = io.BytesIO()
    _make_dark_object_on_white(384).save(good_unsplash_jpg, format="JPEG")
    good_bytes = good_unsplash_jpg.getvalue()

    def fake_post(url, headers, body, timeout):
        return 200, {"content-type": "image/png"}, black_png

    def fake_get_json(url, headers, timeout):
        return {
            "results": [
                {
                    "id": "u123",
                    "width": 1280,
                    "height": 720,
                    "alt_description": "moody desk pocket watch",
                    "urls": {"regular": "https://images.unsplash.com/photo-u123"},
                }
            ]
        }

    def fake_get_bytes(url, timeout):
        return good_bytes

    script = {
        "slug": "qa-black-fallback",
        "platform": "youtube",
        "scenes": [
            {
                "id": "Scene01",
                "visual_mode": "cutout_prop",
                "literal_prop_prompt": "antique brass pocket watch",
                "displayText": "ساعة جيب قديمة",
            }
        ],
    }
    audit = source_episode_visual_assets(
        script,
        output_dir=tmp_path / "public" / "assets" / "qa-black-fallback",
        cloudflare_account_id="acct",
        cloudflare_api_token="tok",
        unsplash_access_key="ukey",
        http_post=fake_post,
        http_get_json=fake_get_json,
        http_get_bytes=fake_get_bytes,
    )
    assert audit["rejected_count"] >= 1
    assert audit["unsplash"] == 1
    assert script["scenes"][0]["source_provider"] == "unsplash"
    assert script["scenes"][0]["media_url"].startswith("assets/qa-black-fallback/")
    assert not script["scenes"][0]["media_url"].startswith("public/")


def test_pixabay_strict_relevance_rejects_moon_for_office_work() -> None:
    ok_moon, reason_moon = is_pixabay_hit_relevant("full moon, night, astronomy, sky", "office work desk")
    assert not ok_moon
    assert "off_topic_tag" in reason_moon

    ok_flower, _ = is_pixabay_hit_relevant("pink rose, flowers, garden, bloom", "psychology decision making")
    assert not ok_flower

    ok_valid, _ = is_pixabay_hit_relevant("business, laptop, desk, typing", "office work")
    assert ok_valid

    def fake_pixabay(url, headers, timeout):
        return {
            "hits": [
                {
                    "id": 1,
                    "tags": "moon, lunar, astronomy, night",
                    "duration": 8,
                    "videos": {"large": {"url": "https://cdn.pixabay.com/moon.mp4", "width": 1920, "height": 1080, "size": 5000000}},
                },
                {
                    "id": 2,
                    "tags": "office, desk, laptop, work",
                    "duration": 10,
                    "videos": {"large": {"url": "https://cdn.pixabay.com/office.mp4", "width": 1920, "height": 1080, "size": 5000000}},
                },
            ]
        }

    hits = search_pixabay_broll_hd("office work", api_key="test-key", http_get_json=fake_pixabay)
    assert len(hits) == 1
    assert hits[0].asset_id == "pixabay-video:2"


def test_director_stopwords_station_labels_units_and_tts_hygiene() -> None:
    # Stop-word ban
    hl = cloud_director.pick_highlight_words(
        "في ذلك اليوم من العادة أن يقرر العقل دون وعي",
        ["في", "من", "إلى", "ذلك", "العادة", "العقل", "أن", "دون"],
    )
    for banned in ("في", "من", "إلى", "ذلك", "أن", "دون"):
        assert banned not in hl
    assert "العادة" in hl and "العقل" in hl

    # Station labels never truncated mid-phrase
    st3 = cloud_director.format_complete_station_label(3, "كيف يسرق عقلك وقتك")
    assert "كيف يسرق" not in st3
    assert st3 == "المحطة 3: يسرق عقلك وقتك"
    st4 = cloud_director.format_complete_station_label(4, "هندسة بيئة العمل")
    assert st4 == "المحطة 4: هندسة بيئة العمل"
    assert "هندسة بيئة" != st4.replace("المحطة 4: ", "")

    # Metric unit sanitization (never hallucinate %)
    m_min = cloud_director.sanitize_metric_unit({"value": 10, "suffix": "%"}, "انتظر 10 دقائق قبل الرد")
    assert m_min["suffix"] == ""
    assert m_min["unitLabel"] == "دقائق"

    m_pct = cloud_director.sanitize_metric_unit({"value": 93, "suffix": "%"}, "بنسبة 93% من المشاركين")
    assert m_pct["suffix"] == "%"

    # Pre-TTS Arabic agreement hygiene
    assert cloud_director.pre_normalize_arabic_for_tts("هناك أربعة حالات شائعة") == "هناك أربع حالات شائعة"
    assert cloud_director.pre_normalize_arabic_for_tts("وضع الطيار الآلية خطير") == "وضع الطيار الآلي خطير"
    assert cloud_director.pre_normalize_arabic_for_tts("تستهلك طاقة العصبية بسرعة") == "تستهلك الطاقة العصبية بسرعة"


def test_anti_repetition_and_pipeline_reliability_contracts() -> None:
    scenes = [
        {
            "id": "S1",
            "displayText": "العقل يتخذ قرارات تلقائية بسرعة",
            "motion_beats": [
                {"beat_id": "b1", "visual_mode": "kinetic_quote", "trigger_word": "العقل", "visual_payload": {}},
                {"beat_id": "b2", "visual_mode": "kinetic_quote", "trigger_word": "قرارات", "visual_payload": {}},
                {"beat_id": "b3", "visual_mode": "kinetic_quote", "trigger_word": "تلقائية", "visual_payload": {}},
            ],
        }
    ]
    enforce_anti_repetition_choreography(scenes, max_consecutive=2)
    modes = [b["visual_mode"] for b in scenes[0]["motion_beats"]]
    assert modes[2] != "kinetic_quote", f"Expected 3rd consecutive repeat to break, got {modes}"

    wf_text = (REPO_ROOT / ".github" / "workflows" / "render-video.yml").read_text(encoding="utf-8")
    assert "timeout-minutes: 35" in wf_text
    for secret in ("PIXABAY_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "UNSPLASH_ACCESS_KEY"):
        assert f"secrets.{secret}" in wf_text

    xtts_text = (REPO_ROOT / "scripts" / "xtts_voice_engine.py").read_text(encoding="utf-8")
    assert 'lambda m: f"{m.group(1)}\\u0652"' in xtts_text

    aligner_text = (REPO_ROOT / "engine" / "audio" / "word_aligner.py").read_text(encoding="utf-8")
    assert "beam_size=1" in aligner_text
    assert "condition_on_previous_text=False" in aligner_text
    assert "cpu_threads=cpu_threads" in aligner_text
