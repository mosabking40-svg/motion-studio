"""Automated Python regression tests covering all 5 video_1.mp4 Short master fixes."""

from __future__ import annotations

import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image
import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "scripts"))

import cloud_director
from engine.editorial.script_validator import repair_arabic_orthography
from engine.editorial.tts_preprocessor import build_display_text, build_tts_text
from engine.media.asset_guard import enforce_hook_cutout_prompt, enforce_no_consecutive_asset_reuse
from engine.media.cutout_processor import CutoutSanityError, extract_paper_cutout
import spinoff_slicer


def test_arabic_typo_tattakhidh_normalization() -> None:
    assert repair_arabic_orthography("في كل قرار تاتخذه اليوم") == "في كل قرار تتخذه اليوم"
    assert repair_arabic_orthography("تأتخذه بسرعة أو ياتخذ قراراً") == "تتخذه بسرعة أو يتخذ قراراً"
    assert cloud_director.pre_normalize_arabic_for_tts("كل قرار تاتخذه يغير حياتك") == "كل قرار تتخذه يغير حياتك"
    assert build_display_text("في كل قرار تاتخذه") == "في كل قرار تتخذه"
    assert "تاتخذه" not in build_tts_text("في كل قرار تاتخذه")
    assert "تتخذه" in build_tts_text("في كل قرار تاتخذه")


def test_hook_cutout_prompt_enforces_iconic_marionette_silhouette() -> None:
    upgraded = enforce_hook_cutout_prompt(
        "minimal glowing white button inside a dark glowing ring",
        "عقلك الخفي يقودك كالدمية دون أن تشعر",
    )
    assert "marionette puppet" in upgraded.lower()
    assert "golden strings" in upgraded.lower()
    assert "button" not in upgraded.lower()
    assert "glowing ring" not in upgraded.lower()


def test_cutout_processor_rejects_tiny_dot_and_tightly_autocrops_subject(tmp_path: Path) -> None:
    # 1) Tiny unrecognizable dot inside huge white canvas MUST be rejected
    tiny_arr = np.full((512, 512, 3), 255, dtype=np.uint8)
    tiny_arr[246:266, 246:266] = (40, 40, 40)  # 20x20 dot (0.15% of frame)
    tiny_raw = tmp_path / "tiny_dot.png"
    tiny_out = tmp_path / "tiny_out.png"
    Image.fromarray(tiny_arr, mode="RGB").save(tiny_raw)
    with pytest.raises(CutoutSanityError):
        extract_paper_cutout(tiny_raw, tiny_out, mode="high_contrast_noir")

    # 2) Valid puppet-like subject placed off-center with big margins MUST auto-crop tightly
    valid_arr = np.full((512, 512, 3), 255, dtype=np.uint8)
    valid_arr[20:280, 30:220] = (42, 36, 32)
    valid_arr[70:120, 80:160] = (210, 200, 185)
    valid_raw = tmp_path / "valid_offcenter.png"
    valid_out = tmp_path / "valid_out.png"
    Image.fromarray(valid_arr, mode="RGB").save(valid_raw)
    extract_paper_cutout(valid_raw, valid_out, mode="high_contrast_noir")
    with Image.open(valid_out) as im:
        w, h = im.size
    # Tightly cropped output should hug the ~190x260 subject (+ rim/shadow/padding), NOT keep 512x512 blank space
    assert w < 300 and h < 360, f"Expected tight auto-crop, got {w}x{h}"


def test_consecutive_asset_dedup_and_list_and_percent_and_station_reindex() -> None:
    scenes = [
        {"id": "Scene01", "station_label": "المحطة 2: الدليل", "video_url": "assets/demo/book.mp4", "media_url": "assets/demo/book.jpg"},
        {"id": "Scene02", "station_label": "المحطة 4: المثال", "video_url": "assets/demo/book.mp4", "cutout_url": "assets/demo/book.png"},
        {"id": "Scene03", "station_label": "", "video_url": "assets/demo/book.mp4", "media_url": "assets/demo/other.jpg"},
    ]
    cleared = enforce_no_consecutive_asset_reuse(scenes)
    assert cleared >= 2
    assert scenes[1]["video_url"] == ""
    assert scenes[1]["cutout_url"] == ""

    cloud_director.reindex_short_stations(scenes)
    assert scenes[0]["station_label"] == "المحطة 1: الدليل"
    assert scenes[1]["station_label"] == "المحطة 2: المثال"
    assert scenes[2]["station_label"] == "المحطة 2: المثال"  # carried forward, never blank!

    pct = cloud_director.extract_arabic_spoken_percentage("أكد تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية")
    assert pct == {"value": 90, "suffix": "%", "from": 0}
    assert cloud_director.extract_arabic_spoken_percentage("نسبة 43% في الدراسة") == {"value": 43, "suffix": "%", "from": 0}

    assert cloud_director.is_generic_placeholder_card_title("الدليل")
    assert cloud_director.is_generic_placeholder_card_title("مشهد")
    assert cloud_director.is_generic_placeholder_card_title("عنصر")
    assert not cloud_director.is_generic_placeholder_card_title("تيموثي ويلسون • 90%")

    items = cloud_director.detect_checklist_items_ar(
        "الشراء التلقائي دون حاجة، تكرار نفس الأخطاء المهنية، نسيان تفاصيل الطريق، والاعتقاد بأنك تملك كل الأجوبة"
    )
    assert len(items) == 4


def test_spinoff_slicer_rebases_final_30pct_words_and_reindexes_stations(tmp_path: Path) -> None:
    parent_audio = tmp_path / "voice.mp3"
    parent_audio.write_bytes(b"ID3dummy")
    script = {
        "slug": "parent-ep",
        "platform": "youtube",
        "title": "حلقة رئيسية",
        "viral_spinoffs": [
            {"spinoff_id": "sp1", "title": "اختبار", "scene_ids": ["S1", "S2", "S3"], "start_sec": 0.0, "end_sec": 30.0},
        ],
        "scenes": [
            {"id": "S1", "displayText": "عقلك يقودك كالدمية", "station_label": "المحطة 2: الدليل", "video_url": "assets/p/book.mp4"},
            {"id": "S2", "displayText": "تسعين بالمائة تلقائية", "station_label": "المحطة 4: المثال", "video_url": "assets/p/book.mp4"},
            {"id": "S3", "displayText": "أربع علامات واضحة", "station_label": "", "media_url": "assets/p/chess.jpg"},
        ],
    }
    manifest = {
        "duration_sec": 30.0,
        "scenes": [
            {"scene_id": "S1", "start_sec": 0.0, "end_sec": 10.0},
            {"scene_id": "S2", "start_sec": 10.0, "end_sec": 19.0},
            {"scene_id": "S3", "start_sec": 19.0, "end_sec": 30.0},
        ],
        "words": [
            {"word": "عقلك", "scene_id": "S1", "start": 0.2, "end": 0.8},
            {"word": "تلقائية", "scene_id": "S2", "start": 15.0, "end": 15.7},
            # Intentionally stale parent scene_id to prove timestamp-based rebasing rescues 19s-30s captions!
            {"word": "علامات", "scene_id": "PARENT_ORPHAN", "start": 22.0, "end": 22.6},
            {"word": "واضحة", "scene_id": "PARENT_ORPHAN", "start": 28.0, "end": 28.7},
        ],
    }

    def fake_slice(src: Path, dst: Path, s: float, e: float) -> None:
        dst.write_bytes(b"sliced")

    items = spinoff_slicer.slice_viral_spinoff_bundle(
        parent_slug="parent-ep",
        script=script,
        word_timings_manifest=manifest,
        parent_audio_path=parent_audio,
        out_dir=tmp_path / "out",
        public_assets_root=tmp_path / "public" / "assets",
        audio_slicer=fake_slice,
    )
    assert len(items) == 1
    props = json.loads(Path(items[0]["props_path"]).read_text(encoding="utf-8"))
    sc_out = props["script"]["scenes"]
    # Sequential station numbering & carry forward
    assert sc_out[0]["station_label"] == "المحطة 1: الدليل"
    assert sc_out[1]["station_label"] == "المحطة 2: المثال"
    assert sc_out[2]["station_label"] == "المحطة 2: المثال"
    # Consecutive duplicate video cleared
    assert sc_out[1]["video_url"] == ""
    # Final 30% words rescued onto S3!
    s3_words = [w for w in props["timings"]["words"] if w["sceneId"] == "S3" and w["startMs"] >= 19000]
    assert len(s3_words) == 2
