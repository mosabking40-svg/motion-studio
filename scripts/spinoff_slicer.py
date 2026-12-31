#!/usr/bin/env python3
"""
Athar Studio Auto `1 -> 4` Viral Spinoff Slicer (`scripts/spinoff_slicer.py`).

Slices a mastered `youtube_master` episode into up to 3 standalone native `9:16`
(`1080x1920`, `30fps` Cinema-CPU) vertical viral clips (`25-45s` each):
- Slices mastered narration audio with FFmpeg (`-ss start -to end`) cleanly
- Rebases `word_timings` manifest timestamps (`0.0s`-based) and computes a tight
  `music_drop_sec` cold-open silence-to-music reveal for each clip
- Rebases `motion_beats` (`trigger_sec`, `trigger_ms`) and scene timings
- Appends a locked `1.5s` Athar brand outro tail
- Emits standalone Remotion `props.json` ready for `athar_tiktok_ar` (`AtharFactoryVideo`)
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

_STATION_PREFIX_RE = re.compile(r"^المحطة\s*\d+\s*[:\-—–]?\s*")


def _reindex_spinoff_stations(scenes: List[Dict[str, Any]]) -> None:
    """Re-index station_label sequentially (المحطة 1, 2, 3...) and carry forward across Short scenes."""
    seq = 0
    last_body = ""
    last_label = ""
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        raw = str(sc.get("station_label") or sc.get("chapterTitle") or "").strip()
        body = _STATION_PREFIX_RE.sub("", raw).strip()
        if not body:
            sc["station_label"] = last_label or "المحطة 1: الفخ"
            continue
        if body != last_body:
            seq += 1
            last_body = body
            last_label = f"المحطة {seq}: {body}"
        sc["station_label"] = last_label


def _dedupe_consecutive_scene_assets(scenes: List[Dict[str, Any]]) -> None:
    """Enforce episode-wide zero asset reuse across ALL scenes of a sliced Short
    (no video_url, cutout_url, or media_url may appear twice anywhere in the same Short)."""
    def _stem(u: Any) -> str:
        s = str(u or "").strip().split("?", 1)[0].split("#", 1)[0].lower()
        return re.sub(r"\.(?:mp4|webm|mov|png|jpg|jpeg|webp)$", "", s) if s else ""

    seen_keys: set[str] = set()
    for cur_sc in scenes:
        if not isinstance(cur_sc, dict):
            continue
        sc_keys: set[str] = set()
        for k_group in (
            ("video_url", "videoUrl", "brollUrl"),
            ("cutout_url",),
            ("media_url", "mediaPath", "imageUrl", "mediaUrl"),
        ):
            for k in k_group:
                val = cur_sc.get(k)
                dk = _stem(val)
                if not dk:
                    continue
                if dk in seen_keys:
                    cur_sc[k] = ""
                else:
                    sc_keys.add(dk)
        for beat in cur_sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("visual_payload"), dict):
                pl = beat["visual_payload"]
                for k in ("video_url", "videoUrl", "cutout_url", "media_url", "mediaUrl"):
                    val = pl.get(k)
                    dk = _stem(val)
                    if not dk:
                        continue
                    if dk in seen_keys:
                        pl[k] = ""
                    else:
                        sc_keys.add(dk)
        seen_keys.update(sc_keys)


def _sanitize_spinoff_title(raw_title: str, scenes: Sequence[dict[str, Any]], max_words: int = 6) -> str:
    """Build a crisp Short title (<= 6 words), ZERO ellipsis truncation, and strip unspoken stats."""
    cleaned = re.sub(r"[…\.]{2,}|\.{3}|[«»\"']", " ", str(raw_title or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    corpus = " ".join(
        str(s.get("displayText") or s.get("display_text") or s.get("narration") or "")
        for s in scenes
        if isinstance(s, dict)
    )
    corpus_low = re.sub(r"[\u064B-\u065F\u0670\u0640]", "", corpus)
    # Check spelled-out or digit percentage in title vs spoken corpus
    pct_pat = re.compile(
        r"(?:\d+(?:[.,]\d+)?\s*(?:%|٪|بالم[ئا]ة|في\s+الم[ئا]ة)|"
        r"(?:تسع(?:ين|ون)|ثمان(?:ين|ون)|سبع(?:ين|ون)|ست(?:ين|ون)|خمس(?:ين|ون)|"
        r"أربع(?:ين|ون)|ثلاث(?:ين|ون)|عشر(?:ين|ون)|مئ[ةه]|مائ[ةه])\s+(?:بالم[ئا]ة|بالمائة|في\s+الم[ئا]ة))"
    )
    title_no_diac = re.sub(r"[\u064B-\u065F\u0670\u0640]", "", cleaned)
    for m in pct_pat.finditer(title_no_diac):
        tok = m.group(0).strip()
        if tok not in corpus_low:
            # Drop unverified stat claim from Short title!
            cleaned = ""
            break
    if not cleaned:
        first_txt = str(scenes[0].get("displayText") or scenes[0].get("display_text") or "") if scenes else ""
        cleaned = re.sub(r"[،,.؛:!؟«»\"'…]+", " ", first_txt).strip()
        cleaned = re.sub(r"\s+", " ", cleaned)
    words = [w for w in cleaned.split() if w]
    dangling = {"في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "و", "ثم", "أو", "او", "مع", "بين"}
    if len(words) > max_words:
        words = words[:max_words]
    while len(words) > 2 and words[-1] in dangling:
        words.pop()
    return " ".join(words) or "ملف أثر"


def _apply_shot_size_and_transition_rhythm(scenes: List[Dict[str, Any]]) -> None:
    """Enforce `cut` default, >= 8s gap between heavy transitions, and alternating shot_size."""
    cycle = ("wide", "medium", "close")
    prev_size = ""
    prev_station = ""
    elapsed = 0.0
    last_heavy = -999.0
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        dur = float(sc.get("estimatedDurationSec") or 3.2)
        station = str(sc.get("station_label") or "").strip()
        is_shift = idx > 0 and bool(station and prev_station and station != prev_station)
        is_twist = bool(str(sc.get("stamp_text") or sc.get("stampText") or "").strip()) or str(sc.get("emotion") or "").lower() in ("shock", "twist", "revelation")
        chosen_t = "zoom_punch" if (idx == 0 and str(sc.get("emotion") or "").lower() in ("hook", "shock")) else ("whip_pan" if is_shift else ("zoom_punch" if is_twist else "cut"))
        if idx > 0 and chosen_t in ("whip_pan", "zoom_punch"):
            if (elapsed - last_heavy) < 8.0:
                chosen_t = "cut"
            else:
                last_heavy = elapsed
        elif idx == 0 and chosen_t in ("whip_pan", "zoom_punch"):
            last_heavy = 0.0
        sc["transition"] = chosen_t
        if sc.get("video_url"):
            sc["clip_max_sec"] = 4.0
            sc["trim_end_sec"] = 4.0
        # Alternating shot_size
        raw_s = str(sc.get("shot_size") or "").lower()
        size = raw_s if (raw_s in cycle and raw_s != prev_size) else cycle[idx % 3]
        if size == prev_size:
            size = cycle[(cycle.index(size) + 1) % 3]
        sc["shot_size"] = size
        prev_size = size
        prev_station = station or prev_station
        elapsed += max(0.5, dur)

SPINOFF_MIN_SEC = 25.0
SPINOFF_MAX_SEC = 45.0
SPINOFF_OUTRO_SEC = 1.5
SPINOFF_FPS = 30
SPINOFF_WIDTH = 1080
SPINOFF_HEIGHT = 1920

AudioSliceFn = Callable[[Path, Path, float, float], None]


def _resolve_ffmpeg_bin() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    which_bin = shutil.which("ffmpeg")
    if which_bin:
        return which_bin
    static_cand = Path("node_modules") / "ffmpeg-static" / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    if static_cand.is_file():
        return str(static_cand)
    return "ffmpeg"


def _default_slice_audio(src_audio: Path, dst_audio: Path, start_sec: float, end_sec: float) -> None:
    dst_audio.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin = _resolve_ffmpeg_bin()
    dur = max(1.0, end_sec - start_sec)
    cmd = [
        ffmpeg_bin,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{max(0.0, start_sec):.3f}",
        "-t",
        f"{dur:.3f}",
        "-i",
        str(src_audio),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        "-ar",
        "44100",
        "-ac",
        "1",
        str(dst_audio),
    ]
    subprocess.run(cmd, check=True)


def _clamp_spinoff_bounds(
    start_sec: float,
    end_sec: float,
    total_duration_sec: float,
    min_sec: float = SPINOFF_MIN_SEC,
    max_sec: float = SPINOFF_MAX_SEC,
) -> tuple[float, float]:
    s = max(0.0, float(start_sec))
    e = min(float(total_duration_sec) if total_duration_sec > 0 else float(end_sec), float(end_sec))
    if e <= s:
        e = min(float(total_duration_sec) if total_duration_sec > 0 else s + min_sec, s + min_sec)
    dur = e - s
    if dur > max_sec:
        e = s + max_sec
    elif dur < min_sec and total_duration_sec >= min_sec:
        # Gently expand end (then start) within the parent audio so clips hit 25-45s
        e = min(total_duration_sec, s + min_sec)
        if e - s < min_sec:
            s = max(0.0, e - min_sec)
    return round(s, 3), round(e, 3)


def _derive_fallback_spinoffs(
    scenes: Sequence[dict[str, Any]],
    scene_map: Dict[str, dict[str, Any]],
    total_duration_sec: float,
) -> List[dict[str, Any]]:
    """Deterministically select up to 3 punchy 25-45s segments when viral_spinoffs bounds are absent."""
    valid_ids = [str(sc.get("id")) for sc in scenes if isinstance(sc, dict) and sc.get("id") in scene_map]
    if not valid_ids:
        return []
    out: List[dict[str, Any]] = []
    safe_total = max(30.0, total_duration_sec)
    target_dur = min(35.0, max(SPINOFF_MIN_SEC, safe_total / 3.0))
    anchors = [0.0, max(0.0, (safe_total - target_dur) * 0.5), max(0.0, safe_total - target_dur)]
    if safe_total < 40.0:
        anchors = [0.0]
    for idx, anchor in enumerate(anchors[:3]):
        s_val, e_val = _clamp_spinoff_bounds(anchor, anchor + target_dur, safe_total)
        covered = [
            sid
            for sid in valid_ids
            if float(scene_map[sid].get("end_sec") or 0.0) > s_val
            and float(scene_map[sid].get("start_sec") or 0.0) < e_val
        ]
        if not covered:
            covered = [valid_ids[min(idx, len(valid_ids) - 1)]]
        first_sc = next((sc for sc in scenes if str(sc.get("id")) == covered[0]), {})
        last_sc = next((sc for sc in scenes if str(sc.get("id")) == covered[-1]), first_sc)
        out.append(
            {
                "spinoff_id": f"spinoff-{idx + 1}",
                "title": str(first_sc.get("hookHeadline") or first_sc.get("display_text") or f"مقطع {idx + 1}")[:60],
                "scene_ids": covered,
                "start_sec": s_val,
                "end_sec": e_val,
                "duration_target_sec": round(e_val - s_val, 2),
                "contrarian_truth": str(first_sc.get("display_text") or first_sc.get("displayText") or "")[:120],
                "vivid_proof": str(last_sc.get("display_text") or last_sc.get("displayText") or "")[:120],
                "knockout_line": str(last_sc.get("display_text") or last_sc.get("displayText") or "")[:120],
            }
        )
    return out


def slice_viral_spinoff_bundle(
    *,
    parent_slug: str,
    script: dict[str, Any],
    word_timings_manifest: dict[str, Any],
    parent_audio_path: Path,
    out_dir: Path,
    public_assets_root: Path = Path("public") / "assets",
    max_spinoffs: int = 3,
    audio_slicer: Optional[AudioSliceFn] = None,
) -> List[dict[str, Any]]:
    """
    Slice parent YouTube episode into up to 3 standalone 9:16 30fps viral clips.
    Returns a list of descriptor dicts containing `spinoff_id`, `slug`, `audio_path`,
    `script_path`, `timings_path`, `props_path`, `start_sec`, `end_sec`, `duration_sec`,
    `outro_sec`, and `title`.
    """
    slicer = audio_slicer or _default_slice_audio
    scenes = [s for s in (script.get("scenes") or []) if isinstance(s, dict)]
    manifest_scenes = [s for s in (word_timings_manifest.get("scenes") or []) if isinstance(s, dict)]
    manifest_words = [w for w in (word_timings_manifest.get("words") or []) if isinstance(w, dict)]

    total_dur = float(
        word_timings_manifest.get("duration_sec")
        or script.get("probedAudioDurationSec")
        or max((float(w.get("end") or 0.0) for w in manifest_words), default=0.0)
        or max((float(s.get("end_sec") or 0.0) for s in manifest_scenes), default=30.0)
    )

    scene_map: Dict[str, dict[str, Any]] = {
        str(ms["scene_id"]): ms for ms in manifest_scenes if ms.get("scene_id")
    }

    raw_spinoffs = list(script.get("viral_spinoffs") or word_timings_manifest.get("viral_spinoffs") or [])
    if not raw_spinoffs:
        raw_spinoffs = _derive_fallback_spinoffs(scenes, scene_map, total_dur)

    out_dir.mkdir(parents=True, exist_ok=True)
    results: List[dict[str, Any]] = []

    for idx, sp in enumerate(raw_spinoffs[:max_spinoffs]):
        if not isinstance(sp, dict):
            continue
        sp_id = str(sp.get("spinoff_id") or f"spinoff-{idx + 1}").strip()
        sp_slug = f"{parent_slug}-{sp_id}"
        sp_scene_ids = [str(x) for x in (sp.get("scene_ids") or []) if x]

        raw_start = sp.get("start_sec")
        raw_end = sp.get("end_sec")
        if (raw_start is None or raw_end is None) and sp_scene_ids:
            matched_ms = [scene_map[sid] for sid in sp_scene_ids if sid in scene_map]
            if matched_ms:
                raw_start = min(float(m.get("start_sec") or 0.0) for m in matched_ms)
                raw_end = max(float(m.get("end_sec") or 0.0) for m in matched_ms)
        start_sec, end_sec = _clamp_spinoff_bounds(
            float(raw_start or 0.0),
            float(raw_end if raw_end is not None else float(raw_start or 0.0) + 30.0),
            total_dur,
        )
        clip_audio_dur = round(max(1.0, end_sec - start_sec), 3)
        clip_total_dur = round(clip_audio_dur + SPINOFF_OUTRO_SEC, 3)
        clip_total_frames = int(round(clip_total_dur * SPINOFF_FPS))

        # 1. Slice narration audio into public/assets/<sp_slug>/voice.mp3 for Remotion staticFile()
        sp_asset_dir = public_assets_root / sp_slug
        sp_asset_dir.mkdir(parents=True, exist_ok=True)
        sliced_audio_path = sp_asset_dir / "voice.mp3"
        if parent_audio_path.is_file():
            slicer(parent_audio_path, sliced_audio_path, start_sec, end_sec)

        # 2. Slice & rebase words to 0.0s (first gather scene bounds so unmapped words assign by timestamp!)
        selected_scenes: List[dict[str, Any]] = []
        if sp_scene_ids:
            selected_scenes = [copy.deepcopy(sc) for sc in scenes if str(sc.get("id")) in set(sp_scene_ids)]
        if not selected_scenes:
            for sc in scenes:
                sid = str(sc.get("id") or "")
                ms = scene_map.get(sid)
                if ms and float(ms.get("end_sec") or 0.0) > start_sec and float(ms.get("start_sec") or 0.0) < end_sec:
                    selected_scenes.append(copy.deepcopy(sc))
        if not selected_scenes and scenes:
            selected_scenes = [copy.deepcopy(scenes[0])]

        # Pre-compute rebased scene ranges before slicing words so every word lands on a valid sceneId
        selected_ids_set = {str(sc.get("id") or f"Scene{i + 1:02d}") for i, sc in enumerate(selected_scenes)}
        num_sc = max(1, len(selected_scenes))
        rebased_scene_bounds: List[tuple[str, float, float]] = []
        for s_idx, sc in enumerate(selected_scenes):
            sid = str(sc.get("id") or f"Scene{s_idx + 1:02d}")
            ms = scene_map.get(sid)
            if ms:
                s_raw = max(start_sec, float(ms.get("start_sec") or start_sec)) - start_sec
                e_raw = min(end_sec, float(ms.get("end_sec") or end_sec)) - start_sec
                if e_raw <= s_raw:
                    s_raw = (s_idx / num_sc) * clip_audio_dur
                    e_raw = ((s_idx + 1) / num_sc) * clip_audio_dur
            else:
                s_raw = (s_idx / num_sc) * clip_audio_dur
                e_raw = ((s_idx + 1) / num_sc) * clip_audio_dur
            s_sec = round(max(0.0, s_raw), 3)
            e_sec = round(clip_total_dur if s_idx == num_sc - 1 else min(clip_audio_dur, max(s_sec + 0.4, e_raw)), 3)
            rebased_scene_bounds.append((sid, s_sec, e_sec))

        def _resolve_rebased_scene_id(raw_sid: str, rel_start_sec: float) -> str:
            if raw_sid and raw_sid in selected_ids_set:
                return raw_sid
            for b_sid, bs, be in rebased_scene_bounds:
                if bs <= rel_start_sec < be:
                    return b_sid
            return rebased_scene_bounds[-1][0] if rebased_scene_bounds else raw_sid

        rebased_words: List[dict[str, Any]] = []
        timings_words: List[dict[str, Any]] = []
        for w in manifest_words:
            ws = float(w.get("start") or 0.0)
            we = float(w.get("end") or ws + 0.08)
            if we <= start_sec or ws >= end_sec:
                continue
            ns = round(max(0.0, ws - start_sec), 3)
            ne = round(min(clip_audio_dur, max(ns + 0.04, we - start_sec)), 3)
            ns_ms = int(round(ns * 1000))
            ne_ms = int(round(ne * 1000))
            sid = _resolve_rebased_scene_id(str(w.get("scene_id") or ""), ns)
            rebased_words.append(
                {
                    **w,
                    "scene_id": sid,
                    "start": ns,
                    "end": ne,
                    "start_ms": ns_ms,
                    "end_ms": ne_ms,
                }
            )
            timings_words.append(
                {
                    "word": str(w.get("word") or ""),
                    "sceneId": sid,
                    "startMs": ns_ms,
                    "endMs": ne_ms,
                    "startFrame": int(round(ns * SPINOFF_FPS)),
                    "endFrame": max(int(round(ns * SPINOFF_FPS)) + 2, int(round(ne * SPINOFF_FPS))),
                }
            )

        # 3. Rebase scenes + motion_beats + sequential Short stations + anti-reuse + shot_size/cut rhythm
        _reindex_spinoff_stations(selected_scenes)
        _dedupe_consecutive_scene_assets(selected_scenes)
        _apply_shot_size_and_transition_rhythm(selected_scenes)

        rebased_manifest_scenes: List[dict[str, Any]] = []
        rebased_timing_scenes: List[dict[str, Any]] = []
        for s_idx, sc in enumerate(selected_scenes):
            sid, s_sec, e_sec = rebased_scene_bounds[s_idx]
            s_frame = int(round(s_sec * SPINOFF_FPS))
            e_frame = clip_total_frames if s_idx == num_sc - 1 else max(s_frame + 6, int(round(e_sec * SPINOFF_FPS)))

            sc["silence_intro"] = s_idx == 0
            sc["clip_worthy"] = True
            sc["estimatedDurationSec"] = round(max(0.5, e_sec - s_sec), 2)

            sc_beats: List[dict[str, Any]] = []
            for b_idx, beat in enumerate(sc.get("motion_beats") or []):
                if not isinstance(beat, dict):
                    continue
                b_copy = copy.deepcopy(beat)
                orig_trig = b_copy.get("trigger_sec")
                if isinstance(orig_trig, (int, float)):
                    rebased_trig = max(s_sec, min(e_sec - 0.1, float(orig_trig) - start_sec))
                else:
                    rebased_trig = min(e_sec - 0.1, s_sec + b_idx * 2.2)
                b_copy["trigger_sec"] = round(max(0.0, rebased_trig), 3)
                b_copy["trigger_ms"] = int(round(b_copy["trigger_sec"] * 1000))
                sc_beats.append(b_copy)
            sc["motion_beats"] = sc_beats

            sc_words = [
                {"text": w["word"], "startMs": w["start_ms"], "endMs": w["end_ms"]}
                for w in rebased_words
                if w.get("scene_id") == sid
            ]
            sc["word_timings"] = sc_words

            rebased_manifest_scenes.append(
                {
                    "scene_id": sid,
                    "start_sec": s_sec,
                    "end_sec": e_sec,
                    "start_ms": int(round(s_sec * 1000)),
                    "end_ms": int(round(e_sec * 1000)),
                    "silence_intro": s_idx == 0,
                    "re_hook": bool(sc.get("re_hook", False)),
                    "word_count": len(sc_words),
                    "motion_beats": sc_beats,
                }
            )
            rebased_timing_scenes.append(
                {
                    "sceneId": sid,
                    "startMs": int(round(s_sec * 1000)),
                    "endMs": int(round(e_sec * 1000)),
                    "startFrame": s_frame,
                    "endFrame": e_frame,
                    "durationFrames": max(1, e_frame - s_frame),
                    "wordCount": len(sc_words),
                    "word_timings": sc_words,
                }
            )

        # Compute crisp cold-open silence-to-music drop (end of first sentence or ~2.2-3.5s)
        music_drop_sec = 0.0
        if rebased_words:
            first_sid = str(selected_scenes[0].get("id") or "")
            first_words = [w for w in rebased_words if w.get("scene_id") == first_sid] or rebased_words
            punct_hit = next(
                (
                    w
                    for w in first_words
                    if str(w.get("word") or "").endswith((".", "!", "؟", "?"))
                    and 1.2 <= float(w.get("end") or 0.0) <= 6.5
                ),
                None,
            )
            if punct_hit:
                music_drop_sec = round(float(punct_hit["end"]), 3)
            else:
                # Pick first word ending near ~2.8s without cutting mid-word
                near = min(first_words, key=lambda w: abs(float(w.get("end") or 0.0) - 2.8))
                music_drop_sec = round(min(clip_audio_dur * 0.25, float(near.get("end") or 2.4)), 3)

        sp_manifest = {
            "slug": sp_slug,
            "audio_path": str(sliced_audio_path),
            "duration_sec": clip_audio_dur,
            "alignment_mode": word_timings_manifest.get("alignment_mode") or "sliced_from_master",
            "whisper_model": word_timings_manifest.get("whisper_model"),
            "fallback_reason": word_timings_manifest.get("fallback_reason"),
            "music_drop_sec": music_drop_sec,
            "music_drop_ms": int(round(music_drop_sec * 1000)),
            "words": rebased_words,
            "scenes": rebased_manifest_scenes,
            "viral_spinoffs": [],
        }

        raw_sp_title = str(sp.get("title") or script.get("title") or sp_slug)
        clean_sp_title = _sanitize_spinoff_title(raw_sp_title, selected_scenes, max_words=6)
        sp_script = {
            **{k: v for k, v in script.items() if k not in ("scenes", "viral_spinoffs", "lockedTotalFrames", "probedAudioDurationSec")},
            "slug": sp_slug,
            "platform": "tiktok",
            "blueprint_id": "athar_tiktok_ar",
            "production_mode": "standard_30s",
            "fps": SPINOFF_FPS,
            "seamless_loop": False,
            "title": clean_sp_title,
            "coverHeadline": _sanitize_spinoff_title(str(sp.get("contrarian_truth") or clean_sp_title), selected_scenes, max_words=6),
            "targetDurationSec": int(round(clip_total_dur)),
            "probedAudioDurationSec": clip_audio_dur,
            "lockedTotalFrames": clip_total_frames,
            "music_drop_sec": music_drop_sec,
            "music_drop_ms": int(round(music_drop_sec * 1000)),
            "wordTimingsManifest": sp_manifest,
            "viral_spinoffs": [],
            "parent_slug": parent_slug,
            "spinoff_id": sp_id,
            "scenes": selected_scenes,
        }

        sp_timings = {
            "slug": sp_slug,
            "voice": str(script.get("voice") or "Charon"),
            "voiceEngine": "gemini",
            "fps": SPINOFF_FPS,
            "totalMs": int(round(clip_total_dur * 1000)),
            "audioDurationMs": int(round(clip_audio_dur * 1000)),
            "tailBufferMs": int(round(SPINOFF_OUTRO_SEC * 1000)),
            "loopTailFrames": int(round(SPINOFF_OUTRO_SEC * SPINOFF_FPS)),
            "outroSettleFrames": int(round(SPINOFF_OUTRO_SEC * SPINOFF_FPS)),
            "outroFadeFrames": 12,
            "totalFrames": clip_total_frames,
            "usedFallbackTimings": False,
            "seamlessLoop": False,
            "scenes": rebased_timing_scenes,
            "words": timings_words,
        }

        sp_props = {
            "slug": sp_slug,
            "platform": "tiktok",
            "fps": SPINOFF_FPS,
            "lockedTotalFrames": clip_total_frames,
            "probedAudioDurationSec": clip_audio_dur,
            "music_drop_sec": music_drop_sec,
            "wordTimingsManifest": sp_manifest,
            "theme": str(script.get("theme") or "power"),
            "channel_handle": str(script.get("channel_handle") or "@.athar953"),
            "production_mode": "standard_30s",
            "seamless_loop": False,
            "targetDurationSec": int(round(clip_total_dur)),
            "coverHeadline": sp_script["coverHeadline"],
            "script": sp_script,
            "timings": sp_timings,
        }

        sp_dir = out_dir / sp_id
        sp_dir.mkdir(parents=True, exist_ok=True)
        script_path = sp_dir / "script.json"
        timings_path = sp_dir / "timings.json"
        manifest_path = sp_dir / "word_timings.json"
        props_path = sp_dir / "props.json"

        script_path.write_text(json.dumps(sp_script, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        timings_path.write_text(json.dumps(sp_timings, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        manifest_path.write_text(json.dumps(sp_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        props_path.write_text(json.dumps(sp_props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        results.append(
            {
                "spinoff_id": sp_id,
                "slug": sp_slug,
                "title": sp_script["title"],
                "start_sec": start_sec,
                "end_sec": end_sec,
                "duration_sec": clip_audio_dur,
                "total_duration_sec": clip_total_dur,
                "outro_sec": SPINOFF_OUTRO_SEC,
                "music_drop_sec": music_drop_sec,
                "audio_path": str(sliced_audio_path),
                "script_path": str(script_path),
                "timings_path": str(timings_path),
                "manifest_path": str(manifest_path),
                "props_path": str(props_path),
                "output_mp4": str(out_dir / f"{sp_slug}.mp4"),
                "width": SPINOFF_WIDTH,
                "height": SPINOFF_HEIGHT,
                "fps": SPINOFF_FPS,
            }
        )

    summary_path = out_dir / "spinoffs_manifest.json"
    summary_path.write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return results


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Slice YouTube master into 3 standalone 9:16 30fps viral clips")
    p.add_argument("--slug", required=True)
    p.add_argument("--script", required=True)
    p.add_argument("--word-timings", required=True)
    p.add_argument("--audio", required=True)
    p.add_argument("--out-dir", default="out/spinoffs")
    p.add_argument("--public-assets-root", default="public/assets")
    return p.parse_args()


def main() -> None:
    args = _parse_args()
    script = json.loads(Path(args.script).read_text(encoding="utf-8"))
    manifest = json.loads(Path(args.word_timings).read_text(encoding="utf-8"))
    items = slice_viral_spinoff_bundle(
        parent_slug=args.slug,
        script=script,
        word_timings_manifest=manifest,
        parent_audio_path=Path(args.audio),
        out_dir=Path(args.out_dir),
        public_assets_root=Path(args.public_assets_root),
    )
    print(f"[spinoff-slicer] Prepared {len(items)} vertical 9:16 spinoff(s) -> {args.out_dir}", flush=True)


if __name__ == "__main__":
    main()
