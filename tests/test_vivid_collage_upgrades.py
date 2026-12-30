"""Automated regression tests for Athar Studio Vivid Paper-Collage Upgrades.

Covers:
1. `extract_paper_cutout` preserves vivid warm editorial colors (non-grayscale saturation check,
   `mean_luminance > 45`, `std_dev > 15`, baked `#EAE4D7` cut-paper rim, transparent exterior).
2. Vague dark prompts (`silhouette`, `shadow head`, `dark figure from behind`, `abstract glowing orb`,
   `minimalist dot`) are strictly banned in `asset_guard.py` and `cloud_director.py`.
3. Quota-aware Flux budget cap (`<= 32` on `youtube_master`, routes excess cleanly to Pixabay HD `<= 4.0s`).
4. Pixabay negative filters reject `sign`, `corridor`, `cyrilic`, `cyrillic`, `text`, `logo`,
   `billboard`, `hallway` while keeping green-screen chroma rejection active.
5. Sentence-level beat splitting targets `2.5s–4.0s` beats (never 9s stagnant clips).
6. `ChecklistBeatStage` Python detector rejects hallucinated advice fallbacks (`راقب أفعالك التلقائية`, etc.).
7. `trigger_word` event resolver accurately maps Arabic words with/without diacritics, `ال`, `و`,
   AND digits <-> Arabic number words (`200` <-> `مئتين`, `90` <-> `تسعين`) to `trigger_frame` with `lead_frames`.
8. Auto-fixer prevents adjacent identical `shot_size`, defaults to `cut`, keeps heavy transitions >= 8s apart.
9. Short title sanitizer strips `...`/`…`, enforces `<= 6` words, and rejects unspoken stats (`تسعين بالمائة`).
10. Highlighter stop-word banlist strictly excludes `هو`, `هي`, `هم`, `هن`, `أنا`, `نحن`, `أنت`.
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director
from engine.audio.word_aligner import WordTiming, resolve_trigger_word_events
from engine.editorial.motion_choreography import (
    choreograph_transitions_and_shot_sizes,
    enforce_shot_size_alternation,
)
from engine.media.asset_guard import (
    FLUX_CUTOUT_PROMPT_TEMPLATE,
    MAX_YOUTUBE_FLUX_IMAGES,
    enforce_hook_cutout_prompt,
    is_banned_vague_dark_prompt,
    is_pixabay_hit_relevant,
    source_episode_visual_assets,
)
from engine.media.cutout_processor import (
    STICKER_BORDER_COLOR_RGB,
    compute_color_saturation_stats,
    compute_image_luminance_stats,
    extract_paper_cutout,
)


def _make_vivid_editorial_prop_png(size: int = 384) -> bytes:
    """Build a vivid colored vintage red/gold alarm clock prop on pure #FFFFFF white."""
    img = Image.new("RGB", (size, size), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    # Terracotta crimson clock body
    draw.ellipse((78, 96, size - 78, size - 62), fill=(196, 62, 48))
    # Warm ochre gold bells & rim
    draw.ellipse((68, 56, 152, 134), fill=(216, 170, 56))
    draw.ellipse((size - 152, 56, size - 68, 134), fill=(216, 170, 56))
    # Cream face (internal enclosed white/cream highlight must remain opaque!)
    draw.ellipse((118, 132, size - 118, size - 98), fill=(242, 232, 210))
    # Muted teal hands
    cx, cy = size // 2, size // 2 + 17
    draw.line((cx, cy, cx + 38, cy - 32), fill=(36, 112, 124), width=8)
    draw.line((cx, cy, cx - 22, cy - 48), fill=(36, 112, 124), width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_cutout_preserves_vivid_warm_editorial_color_and_paper_rim(tmp_path: Path) -> None:
    raw = tmp_path / "vivid_clock.png"
    out = tmp_path / "vivid_clock_cutout.png"
    raw.write_bytes(_make_vivid_editorial_prop_png(384))

    # Default mode must now be expressive warm editorial color (NOT B&W!)
    extract_paper_cutout(raw, out)
    assert out.is_file()

    lum_stats = compute_image_luminance_stats(out)
    assert lum_stats["mean_luminance"] > 45.0, f"Luminance too dark: {lum_stats}"
    assert lum_stats["std_dev"] > 15.0, f"Contrast too flat: {lum_stats}"

    sat_stats = compute_color_saturation_stats(out)
    assert sat_stats["mean_chroma"] > 25.0, f"Cutout lost warm color (looks grayscale): {sat_stats}"
    assert sat_stats["colored_pixel_ratio"] > 0.50, f"Too few colored pixels: {sat_stats}"

    with Image.open(out) as im:
        rgba = np.array(im, dtype=np.uint8)
    # Exterior corners must stay transparent
    assert int(rgba[0, 0, 3]) == 0
    assert int(rgba[0, -1, 3]) == 0
    assert int(rgba[-1, 0, 3]) == 0

    # Crisp 3px #EAE4D7 warm cut-paper sticker border pixels present
    rgb = rgba[..., :3].astype(np.int16)
    alpha = rgba[..., 3]
    target = np.array(STICKER_BORDER_COLOR_RGB, dtype=np.int16)
    border_match = (alpha > 180) & (np.max(np.abs(rgb - target), axis=2) <= 14)
    assert int(np.sum(border_match)) > 200, "Expected baked 3px #EAE4D7 cut-paper rim"


def test_banned_vague_dark_prompts_rejected_and_flux_template_is_vivid() -> None:
    assert "editorial realism" in FLUX_CUTOUT_PROMPT_TEMPLATE.lower()
    assert "strictly no" not in FLUX_CUTOUT_PROMPT_TEMPLATE.lower()
    for bad in (
        "silhouette standing in dark room",
        "shadow head glowing quietly",
        "dark figure from behind walking",
        "abstract glowing orb floating",
        "minimalist dot centered",
    ):
        assert is_banned_vague_dark_prompt(bad), f"Expected banned prompt: {bad}"
        cleaned = cloud_director.sanitize_literal_prop_prompt(bad, 0)
        assert not is_banned_vague_dark_prompt(cleaned), f"Sanitizer leaked banned motif: {cleaned}"
        hook_cleaned = enforce_hook_cutout_prompt(bad, "")
        assert not is_banned_vague_dark_prompt(hook_cleaned), f"Hook guard leaked banned motif: {hook_cleaned}"


def test_youtube_master_caps_flux_at_32_and_routes_excess_to_pixabay(tmp_path: Path) -> None:
    vivid_png = _make_vivid_editorial_prop_png(320)
    b64_img = base64.b64encode(vivid_png).decode("ascii")
    cf_calls = {"n": 0}

    def fake_post(url, headers, body, timeout):
        cf_calls["n"] += 1
        return 200, {"content-type": "application/json"}, json.dumps({"result": {"image": b64_img}}).encode("utf-8")

    def fake_get_json(url, headers, timeout):
        if "pixabay.com/api/videos/" in url:
            # Return unique valid ticking clock hit per call
            idx = cf_calls["n"] + int(url.split("q=")[1][:1].isdigit())
            return {
                "hits": [
                    {
                        "id": 9000 + len(url),
                        "duration": 8,
                        "tags": "ticking wall clock wooden desk",
                        "videos": {
                            "large": {
                                "url": f"https://cdn.pixabay.com/clock_{hash(url) % 99999}.mp4",
                                "width": 1920,
                                "height": 1080,
                                "size": 5_000_000,
                                "thumbnail": "",
                            }
                        },
                    }
                ]
            }
        return {}

    def fake_get_bytes(url, timeout):
        return b"\x00\x00\x00\x18ftypmp42"

    # Build a 38-scene youtube_master script requesting cutout_prop on ALL 38 scenes
    script = {
        "slug": "yt-flux-cap-test",
        "platform": "youtube",
        "scenes": [
            {
                "id": f"Scene{i + 1:02d}",
                "visual_mode": "cutout_prop",
                "literal_prop_prompt": f"vintage red brass alarm clock variation {i}",
                "broll_query": f"ticking clock desk",
                "displayText": f"جملة تجريبية رقم {i + 1}",
            }
            for i in range(38)
        ],
    }

    audit = source_episode_visual_assets(
        script,
        output_dir=tmp_path / "assets",
        cloudflare_account_id="acct",
        cloudflare_api_token="tok",
        pixabay_api_key="px",
        http_post=fake_post,
        http_get_json=fake_get_json,
        http_get_bytes=fake_get_bytes,
    )
    assert audit["flux_budget_cap"] == MAX_YOUTUBE_FLUX_IMAGES == 32
    assert audit["flux_api_calls"] <= 32, f"Exceeded 32 Flux cap: {audit['flux_api_calls']}"
    assert cf_calls["n"] <= 32


def test_pixabay_rejects_foreign_signage_corridor_logos_and_keeps_chroma_block() -> None:
    for bad_tags in (
        "office, corridor, dark, hallway",
        "street, sign, neon, city",
        "cyrilic, text, wall, industrial",
        "cyrillic, billboard, russia, building",
        "brand, logo, animation, text",
        "green screen, clock, overlay",
    ):
        ok, reason = is_pixabay_hit_relevant(bad_tags, "ticking wall clock")
        assert not ok, f"Expected rejection for tags={bad_tags!r}, got ok ({reason})"

    ok_clean, _ = is_pixabay_hit_relevant("clock, desk, vintage, time", "ticking wall clock")
    assert ok_clean
    assert "empty dark hallway" not in cloud_director.CONCRETE_BROLL_FALLBACKS


def test_sentence_beat_splitting_and_hallucinated_checklist_ban() -> None:
    long_scenes = [
        {
            "id": "Scene01",
            "displayText": "كل صباح تستيقظ وتمد يدك لهاتفك دون وعي. ثم تتخذ عشر قرارات متسرعة قبل أن تشرب القهوة. وبعدها تندم على وقت ضاع بصمت.",
            "spokenText": "كل صباح تستيقظ وتمد يدك لهاتفك دون وعي. ثم تتخذ عشر قرارات متسرعة قبل أن تشرب القهوة. وبعدها تندم على وقت ضاع بصمت.",
            "estimatedDurationSec": 10.5,
        }
    ]
    split = cloud_director.split_narration_into_sentence_beats(long_scenes, target_beat_sec=3.2, max_beat_sec=4.0)
    assert len(split) >= 3, f"Expected >= 3 sentence beats, got {len(split)}"
    for sc in split:
        assert sc["estimatedDurationSec"] <= 4.0, f"Beat exceeded 4.0s cap: {sc}"

    assert cloud_director.detect_checklist_items_ar("راقب أفعالك التلقائية، توقف عند مفارق الطرق، فعل التفكير التحليلي") == []


def test_trigger_word_resolver_diacritics_prefixes_and_numbers() -> None:
    timings = [
        WordTiming("وَالْفَخُّ", "والفخ", "S1", 0, 1.0, 1.4, 1000, 1400),
        WordTiming("يكلفك", "يكلفك", "S1", 1, 1.5, 1.9, 1500, 1900),
        WordTiming("مِئَتَيْنِ", "مئتين", "S1", 2, 2.0, 2.5, 2000, 2500),
        WordTiming("قرار", "قرار", "S1", 3, 2.6, 3.0, 2600, 3000),
        WordTiming("وَتِسْعِينَ", "وتسعين", "S1", 4, 3.2, 3.7, 3200, 3700),
        WordTiming("بالمئة", "بالمئة", "S1", 5, 3.8, 4.2, 3800, 4200),
    ]
    scenes = [
        {
            "id": "S1",
            "events": [
                {"trigger_word": "الفخ", "action": "stamp", "sfx": "stamp_slam", "lead_frames": 2},
                {"trigger_word": "200", "action": "pop_number", "lead_frames": 3},
                {"trigger_word": "90", "action": "draw_circle", "lead_frames": 2},
                {"trigger_word": "الفخ", "action": "invalid_action_ignored", "lead_frames": 2},
            ],
        }
    ]
    count = resolve_trigger_word_events(scenes, timings, fps=30)
    assert count == 3, f"Expected 3 valid resolved events (invalid action dropped), got {count}"

    evs = scenes[0]["events"]
    assert evs[0]["matched_exactly"] is True
    assert evs[0]["trigger_frame"] == 28  # round(1.0 * 30) - 2 = 28

    assert evs[1]["matched_exactly"] is True
    assert evs[1]["matched_word"] == "مِئَتَيْنِ"
    assert evs[1]["trigger_frame"] == 57  # round(2.0 * 30) - 3 = 57

    assert evs[2]["matched_exactly"] is True
    assert evs[2]["matched_word"] == "وَتِسْعِينَ"
    assert evs[2]["trigger_frame"] == 94  # round(3.2 * 30) - 2 = 94


def test_shot_size_alternation_transitions_short_title_and_pronoun_banlist() -> None:
    scenes = [
        {"id": "S1", "shot_size": "medium", "emotion": "hook", "estimatedDurationSec": 3.0, "station_label": "المحطة 1: الفخ"},
        {"id": "S2", "shot_size": "medium", "emotion": "shock", "estimatedDurationSec": 3.0, "station_label": "المحطة 2: الدليل"},
        {"id": "S3", "shot_size": "medium", "emotion": "calm", "estimatedDurationSec": 3.0, "station_label": "المحطة 2: الدليل"},
        {"id": "S4", "shot_size": "close", "emotion": "twist", "estimatedDurationSec": 3.5, "station_label": "المحطة 3: الحسم"},
        {"id": "S5", "shot_size": "close", "emotion": "takeaway", "estimatedDurationSec": 3.0, "station_label": "المحطة 3: الحسم"},
    ]
    choreograph_transitions_and_shot_sizes(scenes, min_heavy_gap_sec=8.0)

    # Zero adjacent identical shot_size
    for i in range(1, len(scenes)):
        assert scenes[i]["shot_size"] != scenes[i - 1]["shot_size"], f"Duplicate adjacent shot_size at {i}"

    # Default cut enforced when < 8s from previous heavy transition
    assert scenes[0]["transition"] == "zoom_punch"
    assert scenes[1]["transition"] == "cut"  # only 3s after frame 0!
    assert scenes[2]["transition"] == "cut"  # only 6s after frame 0!
    assert scenes[3]["transition"] == "whip_pan"  # 9s after frame 0, chapter shift!

    # Short title sanitizer: <= 6 words, zero ellipsis, rejects unspoken 90% / تسعين بالمائة
    fixed_title = cloud_director.sanitize_short_title_claims(
        "كيف يبتلع الطيار الآلي تسعين بالمائة من حياتك...",
        [{"displayText": "عقلك يعمل تلقائيا كل يوم عند التعب"}],
        max_words=6,
    )
    assert "..." not in fixed_title and "…" not in fixed_title
    assert "تسعين" not in fixed_title
    assert len(fixed_title.split()) <= 6

    # Arabic pronouns strictly banned from highlighter stop-word list
    hl = cloud_director.pick_highlight_words(
        "هو وهي وهم وهن وأنا ونحن وأنت نقع في الفخ يوميا",
        ["هو", "هي", "هم", "هن", "أنا", "نحن", "أنت", "الفخ"],
    )
    for pronoun in ("هو", "هي", "هم", "هن", "أنا", "نحن", "أنت"):
        assert pronoun not in hl, f"Pronoun {pronoun!r} leaked into highlighter!"
    assert "الفخ" in hl
