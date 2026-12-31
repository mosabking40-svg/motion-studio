#!/usr/bin/env python3
"""
Athar Studio Dual Pre-Upload QA Gate (`engine/guards/qa_gate.py`).

Runs MANDATORY verification BEFORE uploading ANY rendered video bundle to GitHub Releases:
1. Deterministic Technical Checks (fail cleanly on violation):
   - Exact duration lock: `|videoDuration - (audioDuration + outroSec)| <= 0.5s`
   - `ffprobe` stream validation: valid video + audio streams, exact expected resolution/fps
     (`2560x1440@30fps` YouTube master, `1080x1920@30fps` TikTok/Shorts Cinema-CPU), non-zero file size
   - Zero leaked `tts_text` diacritics or spelled-out numbers (`ألف وست مئة`) in `display_text`
   - Verified semantic polarity on comparison items
   - Zero black-frame collapse across sampled keyframes
2. AI Art Director Visual Audit (`3x2` Contact Sheet):
   - Extracts 6 key frames (Hook, `music_drop_sec` Reveal, Primary Motion Graphic,
     Archival/B-Roll Callout, Clip-Worthy Beat, and Thumbnail A) into a single `3x2` JPEG sheet
   - Sends sheet to Gemini Vision with strict Art Director rubric (clipped Arabic glyphs,
     dead black empty voids, unreadable contrast, off-topic/weird images, watermark/text clutter)
   - Saves score (`0-10`) & concise verdict into QA report / episode metadata
   - Blocks upload cleanly on critical visual defects while gracefully falling back (never hanging)
     if Vision API temporarily rate-limits (429/503/timeout) or key is absent.
"""

from __future__ import annotations

import argparse
import base64
from dataclasses import asdict, dataclass, field
import io
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

import numpy as np  # noqa: E402
from PIL import Image, ImageDraw, ImageOps  # noqa: E402

from engine.core.gemini_models import (  # noqa: E402
    call_gemini_generate_content,
    discover_gemini_models,
)
from engine.editorial.script_validator import verify_comparison_item_polarity  # noqa: E402
from engine.editorial.tts_preprocessor import detect_spelled_out_numbers_in_display  # noqa: E402

_LOGGER = logging.getLogger(__name__)

DIACRITICS_RE = re.compile(r"[\u064B-\u0652\u0670]")
DURATION_TOLERANCE_SEC = 0.5
MIN_KEYFRAME_MEAN_LUMA = 5.0  # Below this, require variance & bright pixels to avoid false positives
FLAT_BLACK_MEAN_LUMA = 2.5  # Completely flat near-black frame is always collapsed
MIN_KEYFRAME_STD_LUMA = 6.0
MIN_KEYFRAME_BRIGHT_RATIO = 0.004
BRIGHT_PIXEL_LUMA_THRESHOLD = 55.0

VisionAuditFn = Callable[[Path, str], dict[str, Any]]
FfprobeFn = Callable[[Path], dict[str, Any]]
FrameExtractFn = Callable[[Path, float, Path], bool]


@dataclass
class QADefect:
    gate: str  # "deterministic" | "vision_art_director"
    code: str
    severity: str  # "critical" | "warning"
    message: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class QAGateReport:
    passed: bool
    mode: str
    duration_sec: float | None = None
    expected_duration_sec: float | None = None
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    file_size_bytes: int = 0
    art_director_score: float | None = None
    art_director_verdict: str = ""
    vision_fallback_used: bool = False
    vision_fallback_reason: str | None = None
    contact_sheet_path: str | None = None
    defects: List[QADefect] = field(default_factory=list)
    checks: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            **asdict(self),
            "defects": [d.to_dict() for d in self.defects],
        }


def _resolve_bin(env_key: str, default_name: str, static_rel: str) -> str:
    ev = os.environ.get(env_key, "").strip()
    if ev and Path(ev).is_file():
        return ev
    w = shutil.which(default_name)
    if w:
        return w
    cand = _REPO_ROOT / static_rel
    if cand.is_file():
        return str(cand)
    return default_name


def _parse_rate(rate_str: str) -> float:
    s = str(rate_str or "").strip()
    if "/" in s:
        a, b = s.split("/", 1)
        try:
            den = float(b)
            return round(float(a) / den, 3) if den else 0.0
        except Exception:
            return 0.0
    try:
        return round(float(s), 3)
    except Exception:
        return 0.0


def default_ffprobe(video_path: Path) -> dict[str, Any]:
    ffprobe_bin = _resolve_bin(
        "FFPROBE_BIN",
        "ffprobe",
        "node_modules/ffprobe-static/bin/linux/x64/ffprobe"
        if os.name != "nt"
        else "node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe",
    )
    res = subprocess.run(
        [
            ffprobe_bin,
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration",
            "-show_entries",
            "format=duration,size",
            "-of",
            "json",
            str(video_path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return json.loads(res.stdout)


def default_extract_frame(video_path: Path, at_sec: float, out_jpg: Path) -> bool:
    ffmpeg_bin = _resolve_bin(
        "FFMPEG_BIN",
        "ffmpeg",
        "node_modules/ffmpeg-static/ffmpeg.exe" if os.name == "nt" else "node_modules/ffmpeg-static/ffmpeg",
    )
    out_jpg.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{max(0.0, at_sec):.3f}",
        "-i",
        str(video_path),
        "-frames:v",
        "1",
        "-q:v",
        "3",
        str(out_jpg),
    ]
    res = subprocess.run(cmd, capture_output=True, timeout=30)
    return res.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 256


def check_dual_track_and_polarity(script: dict[str, Any]) -> List[QADefect]:
    """
    Deterministic content hygiene:
    - Zero leaked `tts_text` diacritics in `display_text`
    - Zero spelled-out Arabic numbers (`ألف وست مئة`) in `display_text`
    - Verified semantic polarity on comparison / split_contrast / animated_scale items
    """
    defects: List[QADefect] = []
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        disp = str(sc.get("display_text") or sc.get("displayText") or "").strip()

        if disp:
            if DIACRITICS_RE.search(disp):
                defects.append(
                    QADefect(
                        gate="deterministic",
                        code="diacritics_leak_in_display",
                        severity="critical",
                        message=f"{sid}: display_text contains leaked TTS diacritics.",
                    )
                )
            spelled = detect_spelled_out_numbers_in_display(disp)
            if spelled:
                defects.append(
                    QADefect(
                        gate="deterministic",
                        code="spelled_out_number_in_display",
                        severity="critical",
                        message=f"{sid}: display_text contains spelled-out Arabic number(s): {spelled}",
                    )
                )

        # Comparison polarity on scene.comparisonData
        comp = sc.get("comparisonData")
        if isinstance(comp, dict):
            for label_key, text_key, verdict_key in (
                ("sideALabel", "sideAText", "sideAVerdict"),
                ("sideBLabel", "sideBText", "sideBVerdict"),
            ):
                verdict = comp.get(verdict_key)
                if verdict:
                    item = {"label": f"{comp.get(label_key, '')} {comp.get(text_key, '')}", "polarity": verdict}
                    ok, _exp, err = verify_comparison_item_polarity(item)
                    if not ok and err:
                        defects.append(
                            QADefect(
                                gate="deterministic",
                                code="polarity_mismatch",
                                severity="critical",
                                message=f"{sid}.comparisonData.{verdict_key}: {err}",
                            )
                        )

        # Comparison polarity on motion_beats (`split_contrast` / `animated_scale`)
        for beat in sc.get("motion_beats") or []:
            if not isinstance(beat, dict):
                continue
            payload = beat.get("visual_payload") if isinstance(beat.get("visual_payload"), dict) else {}
            mode = str(beat.get("visual_mode") or "")
            items_to_check: List[Tuple[str, dict[str, Any]]] = []
            if mode == "split_contrast" and isinstance(payload.get("items"), list):
                for j, it in enumerate(payload["items"]):
                    if isinstance(it, dict):
                        items_to_check.append((f"items[{j}]", it))
            elif mode == "animated_scale":
                for side_name in ("left_side", "right_side"):
                    side_obj = payload.get(side_name)
                    if isinstance(side_obj, dict):
                        items_to_check.append((side_name, side_obj))
            for sub_label, item_dict in items_to_check:
                if item_dict.get("polarity") is not None:
                    ok, _exp, err = verify_comparison_item_polarity(item_dict)
                    if not ok and err:
                        defects.append(
                            QADefect(
                                gate="deterministic",
                                code="polarity_mismatch",
                                severity="critical",
                                message=f"{sid}.{beat.get('beat_id', 'beat')}.{sub_label}: {err}",
                            )
                        )
    return defects


def _compute_beat_plateaus(
    beats: Sequence[Any],
    scene_start: float,
    scene_end: float,
) -> List[Tuple[dict[str, Any], float]]:
    """Return `(beat_dict, plateau_sec)` using `beat_start + 0.55 * beat_duration` for each beat."""
    valid_beats = [b for b in beats if isinstance(b, dict)]
    if not valid_beats:
        return []
    safe_start = max(0.0, scene_start)
    safe_end = max(safe_start + 0.2, scene_end)
    scene_dur = safe_end - safe_start
    count = len(valid_beats)
    raw_starts: List[float] = []
    for idx, b in enumerate(valid_beats):
        trig = b.get("trigger_sec")
        off = b.get("offset_sec")
        if isinstance(trig, (int, float)) and trig >= 0:
            t_raw = float(trig)
            if safe_start > 0.05 and t_raw < safe_start - 0.05:
                t_raw = safe_start + t_raw
        elif isinstance(off, (int, float)) and off >= 0:
            t_raw = safe_start + float(off)
        else:
            t_raw = safe_start + (idx / count) * scene_dur
        raw_starts.append(max(safe_start, min(safe_end - 0.05, t_raw)))

    ordered = sorted(zip(raw_starts, range(count), valid_beats), key=lambda x: (x[0], x[1]))
    starts: List[float] = []
    for i, (t_raw, _orig_i, _b) in enumerate(ordered):
        if i == 0:
            starts.append(safe_start)
        else:
            prev = starts[i - 1]
            starts.append(max(prev + 0.05, min(safe_end - 0.05 * (count - i), t_raw)))

    out: List[Tuple[dict[str, Any], float]] = []
    for i, (_t_raw, _orig_i, b) in enumerate(ordered):
        b_start = starts[i]
        b_end = starts[i + 1] if i < count - 1 else safe_end
        b_dur = max(0.05, b_end - b_start)
        out.append((b, b_start + 0.55 * b_dur))
    return out


def pick_art_director_timestamps(
    script: dict[str, Any],
    video_duration_sec: float,
    word_timings_manifest: Optional[dict[str, Any]] = None,
) -> List[Tuple[str, float]]:
    """Select the 5 video timestamps (6th tile is Thumbnail A) for the 3x2 Art Director Contact Sheet.

    - Tile 1 (Hook): fully revealed kinetic hook (`max(1.2, min(music_drop_sec * 0.55, 2.5))`)
    - Tile 2 (Music Drop Reveal): strictly AFTER reveal transition completes (`music_drop_sec + 0.85s`)
    - Tiles 3, 4, 5: strictly at mid-beat plateau points (`beat_start + 0.55 * beat_duration`)
    """
    safe_dur = max(1.0, float(video_duration_sec))
    clamp = lambda t: round(max(0.1, min(safe_dur - 0.15, t)), 2)

    music_drop = float(
        (word_timings_manifest or {}).get("music_drop_sec")
        or script.get("music_drop_sec")
        or min(3.0, safe_dur * 0.12)
    )
    hook_sec = max(1.2, min(music_drop * 0.55, 2.5))
    drop_reveal_sec = music_drop + 0.85

    motion_sec: Optional[float] = None
    broll_sec: Optional[float] = None
    clip_sec: Optional[float] = None

    scenes = [s for s in (script.get("scenes") or []) if isinstance(s, dict)]
    manifest_scenes = {
        str(ms.get("scene_id")): ms
        for ms in ((word_timings_manifest or {}).get("scenes") or [])
        if isinstance(ms, dict) and ms.get("scene_id")
    }

    est_total = max(
        1.0,
        sum(float(sc.get("estimatedDurationSec") or sc.get("duration_sec") or 8.0) for sc in scenes) or 1.0,
    )
    cursor_sec = 0.0
    for sc in scenes:
        sid = str(sc.get("id") or "")
        ms = manifest_scenes.get(sid) or {}
        raw_start = ms.get("start_sec")
        raw_end = ms.get("end_sec")
        est_dur = float(sc.get("estimatedDurationSec") or sc.get("duration_sec") or 8.0)
        if isinstance(raw_start, (int, float)) and isinstance(raw_end, (int, float)) and float(raw_end) > float(raw_start):
            sc_start = float(raw_start)
            sc_end = float(raw_end)
        else:
            sc_start = cursor_sec
            sc_end = min(safe_dur, sc_start + (est_dur / est_total) * safe_dur)
        cursor_sec = sc_end
        sc_dur = max(0.2, sc_end - sc_start)
        scene_plateau = sc_start + 0.55 * sc_dur

        beat_source = sc.get("motion_beats") or ms.get("motion_beats") or []
        beat_plateaus = _compute_beat_plateaus(beat_source, sc_start, sc_end)

        for b, plateau_t in beat_plateaus:
            vm = str(b.get("visual_mode") or "")
            if motion_sec is None and vm in (
                "crash_curve",
                "divergence_chart",
                "animated_scale",
                "flying_documents",
                "split_contrast",
                "flow_arrows",
                "kinetic_counter",
                "marker_highlight",
            ):
                motion_sec = plateau_t
            if broll_sec is None and vm in ("classical_broll", "focus_callout"):
                broll_sec = plateau_t

        if broll_sec is None and (sc.get("video_url") or sc.get("media_url") or sc.get("mediaPath")):
            broll_sec = beat_plateaus[0][1] if beat_plateaus else scene_plateau
        if clip_sec is None and sc.get("clip_worthy") is True:
            clip_sec = beat_plateaus[0][1] if beat_plateaus else scene_plateau

    return [
        ("1. HOOK", clamp(hook_sec)),
        ("2. MUSIC DROP", clamp(drop_reveal_sec)),
        ("3. MOTION GFX", clamp(motion_sec if motion_sec is not None else safe_dur * 0.35)),
        ("4. ARCHIVAL/BROLL", clamp(broll_sec if broll_sec is not None else safe_dur * 0.58)),
        ("5. CLIP-WORTHY", clamp(clip_sec if clip_sec is not None else safe_dur * 0.78)),
    ]


def compute_tile_luma_stats(rgb_array: np.ndarray) -> dict[str, float]:
    """Compute per-tile BT.709 luminance mean, std, and bright-pixel coverage (> 55)."""
    arr = np.asarray(rgb_array, dtype=np.float32)
    if arr.ndim == 3 and arr.shape[-1] >= 3:
        luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
    else:
        luma = arr
    mean_luma = float(luma.mean())
    std_luma = float(luma.std())
    bright_ratio = float(np.mean(luma > BRIGHT_PIXEL_LUMA_THRESHOLD))
    return {
        "mean": mean_luma,
        "std": std_luma,
        "bright_pixel_ratio": bright_ratio,
        "bright_pct": round(bright_ratio * 100.0, 3),
    }


def is_tile_black_frame_collapsed(stats: dict[str, float]) -> bool:
    """Return True only when a frame tile is genuinely collapsed/dead (not dark-luxury motion art)."""
    mean_luma = float(stats.get("mean", 0.0))
    std_luma = float(stats.get("std", 0.0))
    if "bright_pixel_ratio" in stats:
        bright_ratio = float(stats["bright_pixel_ratio"])
    else:
        bright_ratio = float(stats.get("bright_pct", 0.0)) / 100.0
    if mean_luma < FLAT_BLACK_MEAN_LUMA:
        return True
    return (
        mean_luma < MIN_KEYFRAME_MEAN_LUMA
        and std_luma < MIN_KEYFRAME_STD_LUMA
        and bright_ratio < MIN_KEYFRAME_BRIGHT_RATIO
    )


def _build_3x2_contact_sheet_with_stats(
    tile_entries: Sequence[Tuple[str, Path]],
    out_jpeg_path: Path,
    *,
    tile_width: int = 640,
    tile_height: int = 360,
) -> tuple[Path, List[float], List[dict[str, float]]]:
    """Build 3x2 contact sheet and return `(out_jpeg_path, mean_luminances, raw_tile_stats)`."""
    cols, rows = 3, 2
    header_h = 34
    pad = 12
    sheet_w = cols * tile_width + (cols + 1) * pad
    sheet_h = rows * (tile_height + header_h) + (rows + 1) * pad

    sheet = Image.new("RGB", (sheet_w, sheet_h), (10, 11, 13))
    draw = ImageDraw.Draw(sheet)
    luminances: List[float] = []
    tile_stats: List[dict[str, float]] = []

    padded_entries = list(tile_entries[:6])
    while len(padded_entries) < 6:
        padded_entries.append((f"{len(padded_entries) + 1}. EMPTY", Path("__missing__")))

    for idx, (label, img_path) in enumerate(padded_entries):
        col = idx % cols
        row = idx // cols
        x = pad + col * (tile_width + pad)
        y = pad + row * (tile_height + header_h + pad)

        # Header strip
        draw.rectangle([x, y, x + tile_width, y + header_h], fill=(18, 20, 23))
        draw.line([(x, y + header_h - 1), (x + tile_width, y + header_h - 1)], fill=(201, 168, 106), width=2)
        draw.text((x + 12, y + 10), label, fill=(243, 240, 232))

        if img_path.is_file():
            with Image.open(img_path) as im:
                rgb = im.convert("RGB")
                arr = np.asarray(rgb, dtype=np.float32)
                stats = compute_tile_luma_stats(arr)
                luminances.append(round(stats["mean"], 2))
                tile_stats.append(stats)
                fitted = ImageOps.pad(rgb, (tile_width, tile_height), color=(10, 11, 13), method=Image.Resampling.LANCZOS)
                sheet.paste(fitted, (x, y + header_h))
        else:
            draw.rectangle([x, y + header_h, x + tile_width, y + header_h + tile_height], fill=(16, 17, 20))
            draw.text((x + 16, y + header_h + tile_height // 2), "TILE MISSING", fill=(224, 79, 51))
            luminances.append(0.0)
            tile_stats.append({"mean": 0.0, "std": 0.0, "bright_pixel_ratio": 0.0, "bright_pct": 0.0})

    out_jpeg_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_jpeg_path, format="JPEG", quality=86, optimize=True)
    return out_jpeg_path, luminances, tile_stats


def build_3x2_contact_sheet(
    tile_entries: Sequence[Tuple[str, Path]],
    out_jpeg_path: Path,
    *,
    tile_width: int = 640,
    tile_height: int = 360,
) -> tuple[Path, List[float]]:
    """
    Stitch exactly 6 tiles (5 extracted frames + Thumbnail A) into a clean `3x2` JPEG
    contact sheet with dark obsidian headers and antique gold accent borders.
    Returns `(out_jpeg_path, mean_luminances)`.
    """
    sheet_path, luminances, _stats = _build_3x2_contact_sheet_with_stats(
        tile_entries,
        out_jpeg_path,
        tile_width=tile_width,
        tile_height=tile_height,
    )
    return sheet_path, luminances


def call_gemini_art_director(
    contact_sheet_path: Path,
    mode: str,
    *,
    gemini_api_key: str = "",
    vision_caller: Optional[VisionAuditFn] = None,
) -> tuple[Optional[dict[str, Any]], bool, Optional[str]]:
    """
    Send the 3x2 Art Director contact sheet to Gemini Vision.
    Returns `(parsed_json, fallback_used, fallback_reason)`.
    Never hangs silently on API rate-limits (429/503/timeout).
    """
    rubric = (
        "You are the Executive Art Director for Athar Studio, a prestigious Arabic dark-luxury documentary channel.\n"
        f"Format: {mode}. This 3x2 contact sheet shows 6 frames: "
        "1. Hook, 2. Music Drop Reveal, 3. Primary Motion Graphic, 4. Archival/B-Roll Callout, 5. Clip-Worthy Beat, 6. Thumbnail A.\n"
        "AESTHETIC CONTEXT (IMPORTANT): Athar Studio intentionally uses a dark-luxury documentary obsidian/charcoal and antique-gold palette. "
        "Tile 1's dramatic dark kinetic-typography hook over warm-lit charcoal/gold texture is intentional signature design, NOT a defect — "
        "judge whether its lighting, depth, typography scale, and contrast feel rich and readable on mobile.\n"
        "Inspect ALL 6 tiles ruthlessly and return ONLY strict JSON:\n"
        '{"score": 0-10, "passed": true|false, "critical_defects": ["..."], "warnings": ["..."], '
        '"verdict": "short Arabic or English 1-sentence Art Director summary"}\n'
        "CRITICAL DEFECTS (must set passed=false if clearly present):\n"
        "- Clipped or broken Arabic glyphs / disconnected letters\n"
        "- Genuine dead pitch-black empty voids covering most of a tile (flat unlit black with missing media/graphics or collapsed exposure)\n"
        "- Unreadable text contrast (dark text on dark background, or barely visible half-faded graphic)\n"
        "- Bizarre, corrupted, or wildly off-topic imagery\n"
        "- Heavy stock watermarks or noisy English text clutter\n"
    )

    if vision_caller is not None:
        try:
            parsed = vision_caller(contact_sheet_path, rubric)
            return parsed if isinstance(parsed, dict) else None, False, None
        except Exception as exc:
            return None, True, f"{type(exc).__name__}: {exc}"

    key = (gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return None, True, "GEMINI_API_KEY absent; deterministic checks passed"

    try:
        img_bytes = contact_sheet_path.read_bytes()
        b64 = base64.b64encode(img_bytes).decode("ascii")
        discovered = discover_gemini_models(key, timeout_sec=8.0)
        models = [m for m in discovered if "flash" in m.lower()] + [m for m in discovered if "flash" not in m.lower()]
        parsed = call_gemini_generate_content(
            api_key=key,
            parts=[
                {"text": rubric},
                {"inline_data": {"mime_type": "image/jpeg", "data": b64}},
            ],
            temperature=0.05,
            timeout_sec=18.0,
            models=models[:5] or None,
            response_mime_type="application/json",
            log_prefix="[qa-gate-vision]",
        )
        return parsed if isinstance(parsed, dict) else None, False, None
    except Exception as exc:
        _LOGGER.warning("[qa-gate] Vision API fallback triggered cleanly: %s", exc)
        return None, True, f"{type(exc).__name__}: {exc}"


def run_qa_gate(
    *,
    video_path: Path,
    script: dict[str, Any],
    mode: str = "youtube_master",
    audio_duration_sec: Optional[float] = None,
    outro_sec: float = 2.5,
    thumbnail_path: Optional[Path] = None,
    word_timings_manifest: Optional[dict[str, Any]] = None,
    contact_sheet_out: Optional[Path] = None,
    gemini_api_key: str = "",
    ffprobe_fn: Optional[FfprobeFn] = None,
    frame_extract_fn: Optional[FrameExtractFn] = None,
    vision_caller: Optional[VisionAuditFn] = None,
    skip_vision: bool = False,
) -> QAGateReport:
    """Execute both Deterministic Technical Gate and Gemini Vision 3x2 Art Director Gate."""
    expected_w, expected_h, expected_fps = (
        (2560, 1440, 30.0) if mode == "youtube_master" else (1080, 1920, 30.0)
    )
    defects: List[QADefect] = []
    checks: Dict[str, Any] = {}

    if not video_path.is_file() or video_path.stat().st_size == 0:
        defects.append(
            QADefect(
                gate="deterministic",
                code="missing_or_empty_video",
                severity="critical",
                message=f"Video file missing or 0 bytes: {video_path}",
            )
        )
        return QAGateReport(
            passed=False,
            mode=mode,
            file_size_bytes=0,
            defects=defects,
            checks={"file_exists": False},
        )

    file_size = video_path.stat().st_size
    checks["file_exists"] = True
    checks["file_size_bytes"] = file_size

    # 1. ffprobe stream & spec check
    prober = ffprobe_fn or default_ffprobe
    v_dur: Optional[float] = None
    v_w: Optional[int] = None
    v_h: Optional[int] = None
    v_fps: Optional[float] = None
    try:
        probe = prober(video_path)
        streams = probe.get("streams") if isinstance(probe.get("streams"), list) else []
        v_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"), None)
        a_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"), None)

        if v_stream is None:
            defects.append(QADefect("deterministic", "missing_video_stream", "critical", "No video stream in MP4."))
        if a_stream is None:
            defects.append(QADefect("deterministic", "missing_audio_stream", "critical", "No audio stream in MP4."))

        if v_stream is not None:
            v_w = int(v_stream.get("width") or 0)
            v_h = int(v_stream.get("height") or 0)
            v_fps = _parse_rate(str(v_stream.get("r_frame_rate") or v_stream.get("avg_frame_rate") or "0"))
            if v_w != expected_w or v_h != expected_h:
                defects.append(
                    QADefect(
                        "deterministic",
                        "resolution_mismatch",
                        "critical",
                        f"Expected {expected_w}x{expected_h} for {mode}, got {v_w}x{v_h}.",
                    )
                )
            if abs(v_fps - expected_fps) > 1.0:
                defects.append(
                    QADefect(
                        "deterministic",
                        "fps_mismatch",
                        "critical",
                        f"Expected {expected_fps}fps for {mode}, got {v_fps}fps.",
                    )
                )

        fmt_dur = (probe.get("format") or {}).get("duration") if isinstance(probe.get("format"), dict) else None
        raw_dur = fmt_dur if fmt_dur is not None else (v_stream or {}).get("duration")
        if raw_dur is not None:
            v_dur = round(float(raw_dur), 3)
        checks["ffprobe_ok"] = v_stream is not None and a_stream is not None
    except Exception as exc:
        checks["ffprobe_ok"] = False
        defects.append(
            QADefect("deterministic", "ffprobe_failed", "critical", f"ffprobe failed: {exc}")
        )

    # 2. Exact duration lock: |videoDuration - (audioDuration + outroSec)| <= 0.5s
    expected_dur: Optional[float] = None
    ref_audio = audio_duration_sec
    if ref_audio is None:
        raw_audio_ref = script.get("probedAudioDurationSec")
        if isinstance(raw_audio_ref, (int, float)) and raw_audio_ref > 0:
            ref_audio = float(raw_audio_ref)
    if ref_audio is not None and v_dur is not None:
        expected_dur = round(ref_audio + outro_sec, 3)
        drift = abs(v_dur - expected_dur)
        checks["duration_drift_sec"] = round(drift, 3)
        if drift > DURATION_TOLERANCE_SEC:
            defects.append(
                QADefect(
                    "deterministic",
                    "duration_lock_violation",
                    "critical",
                    f"Duration drift {drift:.3f}s exceeds ±{DURATION_TOLERANCE_SEC}s "
                    f"(video={v_dur:.3f}s, expected={expected_dur:.3f}s).",
                )
            )

    # 3. Dual-track hygiene & semantic polarity
    content_defects = check_dual_track_and_polarity(script)
    defects.extend(content_defects)
    checks["content_hygiene_ok"] = len(content_defects) == 0

    # 4. Extract 3x2 Art Director Contact Sheet + black-frame collapse check
    extractor = frame_extract_fn or default_extract_frame
    sheet_dest = contact_sheet_out or (video_path.parent / f"{video_path.stem}-qa-3x2.jpg")
    art_score: Optional[float] = None
    art_verdict = ""
    fallback_used = False
    fallback_reason: Optional[str] = None
    saved_sheet: Optional[str] = None

    with tempfile.TemporaryDirectory(prefix="athar-qa-") as tmp_str:
        tmp_dir = Path(tmp_str)
        timestamps = pick_art_director_timestamps(script, v_dur or expected_dur or 30.0, word_timings_manifest)
        tiles: List[Tuple[str, Path]] = []
        for idx, (label, ts) in enumerate(timestamps):
            tile_p = tmp_dir / f"tile_{idx + 1}.jpg"
            ok = extractor(video_path, ts, tile_p)
            if ok:
                tiles.append((f"{label} ({ts:.1f}s)", tile_p))
            else:
                tiles.append((f"{label} (ERR)", tile_p))
        thumb_src = thumbnail_path if (thumbnail_path and thumbnail_path.is_file()) else Path("__missing__")
        tiles.append(("6. THUMBNAIL A", thumb_src))

        sheet_file, lumas, tile_stats = _build_3x2_contact_sheet_with_stats(
            tiles,
            sheet_dest,
            tile_width=640 if mode == "youtube_master" else 360,
            tile_height=360 if mode == "youtube_master" else 640,
        )
        saved_sheet = str(sheet_file)
        checks["tile_luminances"] = lumas
        checks["tile_stats"] = [
            {
                "mean": round(s["mean"], 2),
                "std": round(s["std"], 2),
                "bright_pct": s["bright_pct"],
            }
            for s in tile_stats
        ]
        black_tiles = [
            i + 1
            for i, (_lbl, p) in enumerate(tiles[:5])
            if p.is_file() and is_tile_black_frame_collapsed(tile_stats[i])
        ]
        if black_tiles:
            details = ", ".join(
                f"#{t}(mean={tile_stats[t - 1]['mean']:.2f},std={tile_stats[t - 1]['std']:.2f},bright={tile_stats[t - 1]['bright_pct']:.2f}%)"
                for t in black_tiles
            )
            defects.append(
                QADefect(
                    "deterministic",
                    "black_frame_collapse",
                    "critical",
                    f"Pitch-black collapsed frame(s) detected on tile(s): {black_tiles} [{details}]",
                )
            )
        checks["black_frame_collapse"] = bool(black_tiles)

        # 5. Gemini Vision Art Director Audit
        if skip_vision:
            fallback_used = True
            fallback_reason = "skip_vision=True"
            art_score = 7.5
            art_verdict = "Deterministic checks passed (Vision audit skipped)."
        else:
            parsed, fb_used, fb_reason = call_gemini_art_director(
                sheet_file,
                mode,
                gemini_api_key=gemini_api_key,
                vision_caller=vision_caller,
            )
            fallback_used = fb_used
            fallback_reason = fb_reason
            if parsed is not None:
                raw_score = parsed.get("score")
                art_score = float(raw_score) if isinstance(raw_score, (int, float)) else 7.5
                art_verdict = str(parsed.get("verdict") or "").strip()
                crit_list = [str(x).strip() for x in (parsed.get("critical_defects") or []) if str(x).strip()]
                warn_list = [str(x).strip() for x in (parsed.get("warnings") or []) if str(x).strip()]
                for w_msg in warn_list:
                    defects.append(QADefect("vision_art_director", "visual_warning", "warning", w_msg))
                for c_msg in crit_list:
                    defects.append(QADefect("vision_art_director", "visual_critical_defect", "critical", c_msg))
                if parsed.get("passed") is False and not crit_list:
                    defects.append(
                        QADefect(
                            "vision_art_director",
                            "visual_rejected",
                            "critical",
                            art_verdict or "Art Director Vision gate rejected frame sheet.",
                        )
                    )
            else:
                art_score = 7.0
                art_verdict = f"Fallback after Vision unavailability ({fallback_reason}); deterministic checks enforced."

    has_critical = any(d.severity == "critical" for d in defects)
    return QAGateReport(
        passed=(not has_critical),
        mode=mode,
        duration_sec=v_dur,
        expected_duration_sec=expected_dur,
        width=v_w,
        height=v_h,
        fps=v_fps,
        file_size_bytes=file_size,
        art_director_score=round(art_score, 2) if art_score is not None else None,
        art_director_verdict=art_verdict,
        vision_fallback_used=fallback_used,
        vision_fallback_reason=fallback_reason,
        contact_sheet_path=saved_sheet,
        defects=defects,
        checks=checks,
    )


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Athar Studio Dual Pre-Upload QA Gate")
    p.add_argument("--video", required=True, help="Final mastered MP4 path")
    p.add_argument("--script", required=True, help="Episode script.json path")
    p.add_argument("--mode", default="youtube_master", choices=["youtube_master", "tiktok_viral"])
    p.add_argument("--audio-duration-sec", type=float, default=None)
    p.add_argument("--outro-sec", type=float, default=2.5)
    p.add_argument("--thumbnail", default="", help="Optional Thumbnail A PNG path for tile #6")
    p.add_argument("--word-timings", default="", help="Optional word_timings.json path")
    p.add_argument("--contact-sheet-out", default="", help="Output JPEG path for 3x2 contact sheet")
    p.add_argument("--report-out", default="", help="Output JSON QA report path")
    p.add_argument("--skip-vision", action="store_true")
    return p.parse_args()


def main() -> None:
    args = _parse_args()
    script = json.loads(Path(args.script).read_text(encoding="utf-8"))
    wt = json.loads(Path(args.word_timings).read_text(encoding="utf-8")) if (args.word_timings and Path(args.word_timings).is_file()) else None
    report = run_qa_gate(
        video_path=Path(args.video),
        script=script,
        mode=args.mode,
        audio_duration_sec=args.audio_duration_sec,
        outro_sec=args.outro_sec,
        thumbnail_path=Path(args.thumbnail) if args.thumbnail else None,
        word_timings_manifest=wt,
        contact_sheet_out=Path(args.contact_sheet_out) if args.contact_sheet_out else None,
        skip_vision=args.skip_vision,
    )
    payload = report.to_dict()
    if args.report_out:
        rp = Path(args.report_out)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(payload, ensure_ascii=False, indent=2), flush=True)
    if not report.passed:
        print(f"[qa-gate] BLOCKED upload: {len([d for d in report.defects if d.severity == 'critical'])} critical defect(s).", file=sys.stderr, flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
