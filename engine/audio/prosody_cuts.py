"""Acoustic Breath-Pause Cut Snapping DSP Module (`engine/audio/prosody_cuts.py`).

Pure Python (`wave`, `numpy`, stdlib + optional FFmpeg decode for compressed inputs).
Zero torch / librosa / onnxruntime dependencies.

Features:
1. Computes vocal RMS energy envelope on 10ms hop frames.
2. Detects natural speech pauses / breaths (>= 160ms low-energy valleys).
3. Snaps every visual cut boundary to the nearest natural pause or word boundary
   within ±180ms (NEVER slicing mid-word) while guaranteeing strict contiguous
   timeline coverage (`scene[i].endFrame === scene[i+1].startFrame`, `0 .. durationInFrames`).
4. Locks `archival_doc` `startFrame` / `endFrame` strictly to the exact first and last
   aligned spoken words of its displayed sentence so the card never vanishes early.
5. Emits J-cut audio anticipation triggers (`whoosh.wav` 4-6 frames BEFORE `whip_pan`).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any, Sequence
import wave

import numpy as np


DEFAULT_HOP_MS = 10.0
DEFAULT_MIN_PAUSE_MS = 160.0
DEFAULT_SNAP_WINDOW_MS = 180.0
DEFAULT_SILENCE_PERCENTILE = 22.0
DEFAULT_JCUT_LEAD_FRAMES = 5  # strictly within 4-6 frames before whip_pan


@dataclass(frozen=True)
class SilenceValley:
    start_ms: float
    end_ms: float
    center_ms: float
    duration_ms: float
    mean_rms: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SnappedCut:
    scene_id: str
    cut_index: int
    original_ms: float
    snapped_ms: float
    delta_ms: float
    snap_source: str  # "silence_valley" | "word_boundary" | "archival_lock" | "unchanged"
    start_frame: int
    end_frame: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class JCutCue:
    scene_id: str
    cut_frame: int
    sfx_trigger_frame: int
    lead_frames: int
    sfx: str = "whoosh.wav"
    transition: str = "whip_pan"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ProsodyCutReport:
    hop_ms: float
    min_pause_ms: float
    snap_window_ms: float
    fps: int
    duration_in_frames: int
    valleys: list[SilenceValley] = field(default_factory=list)
    snapped_cuts: list[SnappedCut] = field(default_factory=list)
    j_cuts: list[JCutCue] = field(default_factory=list)
    contiguous: bool = True
    voice_rms_30fps: list[float] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "hop_ms": self.hop_ms,
            "min_pause_ms": self.min_pause_ms,
            "snap_window_ms": self.snap_window_ms,
            "fps": self.fps,
            "duration_in_frames": self.duration_in_frames,
            "valley_count": len(self.valleys),
            "valleys": [v.to_dict() for v in self.valleys],
            "snapped_cuts": [c.to_dict() for c in self.snapped_cuts],
            "j_cuts": [j.to_dict() for j in self.j_cuts],
            "contiguous": self.contiguous,
            "voice_rms_30fps": list(self.voice_rms_30fps),
        }


def _resolve_ffmpeg_bin() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    found = shutil.which("ffmpeg")
    if found:
        return found
    repo_static = (
        Path(__file__).resolve().parent.parent.parent
        / "node_modules"
        / "ffmpeg-static"
        / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    )
    if repo_static.is_file():
        return str(repo_static)
    return "ffmpeg"


def load_pcm_mono_wav(wav_path: str | Path) -> tuple[np.ndarray, int]:
    """Load uncompressed PCM WAV (8/16/24/32-bit, mono or multi-channel) as float32 [-1, 1]."""
    path = Path(wav_path)
    with wave.open(str(path), "rb") as wf:
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sample_rate = wf.getframerate()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if n_frames == 0 or not raw:
        return np.zeros(0, dtype=np.float32), int(sample_rate or 16000)

    if sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 3:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        signed = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        signed = np.where(signed >= 0x800000, signed - 0x1000000, signed)
        data = signed.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if n_channels > 1:
        data = data.reshape(-1, n_channels).mean(axis=1)

    return np.clip(data, -1.0, 1.0).astype(np.float32), int(sample_rate)


def load_audio_mono_samples(audio_path: str | Path, *, target_sr: int = 16000) -> tuple[np.ndarray, int]:
    """Load WAV directly or decode compressed audio (MP3/M4A/OGG) to temp PCM WAV via FFmpeg."""
    path = Path(audio_path)
    if path.suffix.lower() == ".wav":
        return load_pcm_mono_wav(path)

    ffmpeg_bin = _resolve_ffmpeg_bin()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp_wav = Path(tmp.name)
    try:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-ac",
            "1",
            "-ar",
            str(int(target_sr)),
            "-f",
            "wav",
            str(tmp_wav),
        ]
        subprocess.run(cmd, check=True)
        return load_pcm_mono_wav(tmp_wav)
    finally:
        tmp_wav.unlink(missing_ok=True)


def compute_rms_envelope(
    samples: np.ndarray,
    sample_rate: int,
    *,
    hop_ms: float = DEFAULT_HOP_MS,
) -> np.ndarray:
    """Compute vocal RMS energy envelope on fixed `hop_ms` (default 10ms) frames."""
    if samples.size == 0 or sample_rate <= 0:
        return np.zeros(0, dtype=np.float32)
    hop_samples = max(1, int(round(sample_rate * (hop_ms / 1000.0))))
    n_hops = int(np.ceil(samples.size / hop_samples))
    padded_len = n_hops * hop_samples
    if padded_len > samples.size:
        padded = np.pad(samples, (0, padded_len - samples.size), mode="constant")
    else:
        padded = samples
    frames = padded.reshape(n_hops, hop_samples).astype(np.float64)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    return rms.astype(np.float32)


def downsample_rms_envelope_30fps(
    rms_envelope: np.ndarray,
    *,
    hop_ms: float = DEFAULT_HOP_MS,
    target_fps: int = 30,
    duration_sec: float | None = None,
) -> list[float]:
    """Downsample and normalize a 10ms vocal RMS envelope to 30 samples/sec `[0.0..1.0]`.

    Rounded to 3 decimal places so Remotion's `VoiceOscilloscope` reacts smoothly
    to the narrator's genuine speech energy without bloating `timings.json`.
    """
    arr = np.asarray(rms_envelope, dtype=np.float32).reshape(-1)
    safe_target_fps = max(1, int(target_fps))
    safe_hop_ms = max(1.0, float(hop_ms))
    if arr.size == 0:
        return []

    raw_dur_sec = (arr.size * safe_hop_ms) / 1000.0
    eff_dur_sec = float(duration_sec) if (duration_sec is not None and duration_sec > 0.0) else raw_dur_sec
    n_out = max(1, int(round(eff_dur_sec * safe_target_fps)))

    # Bin 10ms RMS frames over each 1/30s window using RMS pooling for faithful energy tracking
    hop_per_out = (1000.0 / safe_target_fps) / safe_hop_ms
    pooled = np.zeros(n_out, dtype=np.float32)
    for i in range(n_out):
        s_idx = int(np.floor(i * hop_per_out))
        e_idx = int(np.ceil((i + 1) * hop_per_out))
        if s_idx >= arr.size:
            pooled[i] = 0.0
            continue
        seg = arr[s_idx : min(arr.size, max(s_idx + 1, e_idx))]
        pooled[i] = float(np.sqrt(np.mean(seg * seg)))

    peak = float(np.percentile(pooled, 98.0)) if pooled.size >= 10 else float(np.max(pooled))
    abs_max = float(np.max(pooled))
    norm_ref = peak if peak > 1e-6 else abs_max
    if norm_ref <= 1e-6:
        return [0.0] * n_out

    normalized = np.clip(pooled / norm_ref, 0.0, 1.0)
    return [round(float(v), 3) for v in normalized]


def detect_silence_valleys(
    rms_envelope: np.ndarray,
    *,
    hop_ms: float = DEFAULT_HOP_MS,
    min_pause_ms: float = DEFAULT_MIN_PAUSE_MS,
    percentile: float = DEFAULT_SILENCE_PERCENTILE,
    abs_floor: float = 0.015,
) -> list[SilenceValley]:
    """Detect natural speech pause / breath valleys lasting >= `min_pause_ms` (160ms)."""
    if rms_envelope.size == 0:
        return []
    peak = float(np.max(rms_envelope))
    if peak <= 1e-6:
        return []

    dyn_thresh = float(np.percentile(rms_envelope, percentile)) * 1.15
    rel_floor = peak * 0.08
    threshold = max(abs_floor * min(1.0, peak), min(peak * 0.22, max(dyn_thresh, rel_floor)))

    low_mask = rms_envelope <= threshold
    min_hops = max(1, int(np.ceil(min_pause_ms / max(1e-3, hop_ms))))

    valleys: list[SilenceValley] = []
    n = low_mask.size
    i = 0
    while i < n:
        if not bool(low_mask[i]):
            i += 1
            continue
        start_i = i
        while i < n and bool(low_mask[i]):
            i += 1
        end_i = i
        run_len = end_i - start_i
        if run_len >= min_hops:
            start_ms = start_i * hop_ms
            end_ms = end_i * hop_ms
            valleys.append(
                SilenceValley(
                    start_ms=round(start_ms, 2),
                    end_ms=round(end_ms, 2),
                    center_ms=round((start_ms + end_ms) * 0.5, 2),
                    duration_ms=round(end_ms - start_ms, 2),
                    mean_rms=round(float(np.mean(rms_envelope[start_i:end_i])), 6),
                )
            )
    return valleys


def _extract_word_bounds(word: dict[str, Any]) -> tuple[str, float, float]:
    sid = str(word.get("scene_id") or word.get("sceneId") or "").strip()
    if "start_ms" in word and word["start_ms"] is not None:
        s_ms = float(word["start_ms"])
    else:
        s_ms = float(word.get("start") or 0.0) * 1000.0
    if "end_ms" in word and word["end_ms"] is not None:
        e_ms = float(word["end_ms"])
    else:
        e_ms = float(word.get("end") or (s_ms / 1000.0) + 0.08) * 1000.0
    return sid, s_ms, max(s_ms + 20.0, e_ms)


def _is_inside_word(ms: float, word_spans: Sequence[tuple[float, float]]) -> bool:
    margin = 8.0
    for ws, we in word_spans:
        if (ws + margin) < ms < (we - margin):
            return True
    return False


def _nearest_safe_word_boundary(
    target_ms: float,
    word_spans: Sequence[tuple[float, float]],
    window_ms: float,
) -> float | None:
    best_ms: float | None = None
    best_dist = float("inf")
    for idx in range(len(word_spans)):
        ws, we = word_spans[idx]
        # Inter-word gap center or word end/start edge
        candidates = [ws, we]
        if idx + 1 < len(word_spans):
            nws = word_spans[idx + 1][0]
            if nws >= we:
                candidates.append((we + nws) * 0.5)
        for cand in candidates:
            dist = abs(cand - target_ms)
            if dist <= window_ms and dist < best_dist and not _is_inside_word(cand, word_spans):
                best_dist = dist
                best_ms = cand
    return best_ms


def _scene_is_archival_doc(scene: dict[str, Any]) -> bool:
    vm = str(scene.get("visual_mode") or scene.get("collage_visual_mode") or "").strip().lower()
    tpl = str(scene.get("template") or "").strip().lower()
    return vm == "archival_doc" or tpl in ("document_highlighter", "peak_quote")


def snap_cuts_to_prosody(
    scenes: Sequence[dict[str, Any]],
    word_timings: Sequence[dict[str, Any]] = (),
    *,
    fps: int = 60,
    duration_in_frames: int | None = None,
    audio_path: str | Path | None = None,
    samples: np.ndarray | None = None,
    sample_rate: int | None = None,
    rms_envelope: np.ndarray | None = None,
    hop_ms: float = DEFAULT_HOP_MS,
    min_pause_ms: float = DEFAULT_MIN_PAUSE_MS,
    snap_window_ms: float = DEFAULT_SNAP_WINDOW_MS,
    jcut_lead_frames: int = DEFAULT_JCUT_LEAD_FRAMES,
) -> tuple[list[dict[str, Any]], ProsodyCutReport]:
    """Snap every scene cut boundary to natural breath pauses/word boundaries (±180ms).

    Guarantees:
    - ZERO mid-word cuts.
    - Strict contiguous coverage: `out[0].startFrame == 0`,
      `out[i].endFrame == out[i+1].startFrame`, `out[-1].endFrame == duration_in_frames`.
    - `archival_doc` scenes stay strictly locked to their sentence's first & last aligned words.
    - J-cut cues fire `whoosh.wav` 4-6 frames BEFORE `whip_pan` transitions.
    """
    safe_fps = max(1, int(fps))
    safe_lead = max(4, min(6, int(jcut_lead_frames)))

    # 1) Build RMS envelope from provided samples/envelope/audio file
    env: np.ndarray
    if rms_envelope is not None:
        env = np.asarray(rms_envelope, dtype=np.float32)
    elif samples is not None and sample_rate:
        env = compute_rms_envelope(np.asarray(samples, dtype=np.float32), int(sample_rate), hop_ms=hop_ms)
    elif audio_path is not None and Path(audio_path).is_file():
        try:
            loaded_samples, loaded_sr = load_audio_mono_samples(audio_path)
            env = compute_rms_envelope(loaded_samples, loaded_sr, hop_ms=hop_ms)
        except Exception:
            env = np.zeros(0, dtype=np.float32)
    else:
        env = np.zeros(0, dtype=np.float32)

    valleys = detect_silence_valleys(env, hop_ms=hop_ms, min_pause_ms=min_pause_ms)

    # 2) Index aligned word spans per scene & globally
    words_by_scene: dict[str, list[tuple[float, float]]] = {}
    all_word_spans: list[tuple[float, float]] = []
    for raw_w in word_timings:
        if not isinstance(raw_w, dict):
            continue
        sid, ws, we = _extract_word_bounds(raw_w)
        all_word_spans.append((ws, we))
        if sid:
            words_by_scene.setdefault(sid, []).append((ws, we))
    all_word_spans.sort(key=lambda pair: pair[0])
    for spans in words_by_scene.values():
        spans.sort(key=lambda pair: pair[0])

    n_scenes = len(scenes)
    if n_scenes == 0:
        report = ProsodyCutReport(
            hop_ms=hop_ms,
            min_pause_ms=min_pause_ms,
            snap_window_ms=snap_window_ms,
            fps=safe_fps,
            duration_in_frames=max(0, int(duration_in_frames or 0)),
            valleys=valleys,
            contiguous=True,
        )
        return [], report

    # 3) Derive raw initial cut timestamps (ms) from existing timing / word timings / estimatedDurationSec
    raw_starts: list[float] = []
    raw_ends: list[float] = []
    cursor_ms = 0.0
    for idx, sc in enumerate(scenes):
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        sc_words = words_by_scene.get(sid) or []
        if "startMs" in sc and sc["startMs"] is not None:
            s_ms = float(sc["startMs"])
            e_ms = float(sc.get("endMs") or (s_ms + float(sc.get("estimatedDurationSec") or 3.2) * 1000.0))
        elif "start_ms" in sc and sc["start_ms"] is not None:
            s_ms = float(sc["start_ms"])
            e_ms = float(sc.get("end_ms") or (s_ms + float(sc.get("estimatedDurationSec") or 3.2) * 1000.0))
        elif "start_sec" in sc and sc["start_sec"] is not None:
            s_ms = float(sc["start_sec"]) * 1000.0
            e_ms = float(sc.get("end_sec") or (s_ms / 1000.0 + float(sc.get("estimatedDurationSec") or 3.2))) * 1000.0
        elif sc_words:
            s_ms = 0.0 if idx == 0 else sc_words[0][0]
            e_ms = sc_words[-1][1]
        else:
            dur_ms = max(500.0, float(sc.get("estimatedDurationSec") or 3.2) * 1000.0)
            s_ms = cursor_ms
            e_ms = s_ms + dur_ms
        raw_starts.append(s_ms)
        raw_ends.append(max(s_ms + 100.0, e_ms))
        cursor_ms = max(cursor_ms, e_ms)

    audio_env_ms = env.size * hop_ms if env.size > 0 else 0.0
    word_end_ms = all_word_spans[-1][1] if all_word_spans else 0.0
    raw_total_ms = max(raw_ends[-1], word_end_ms, audio_env_ms)
    total_frames = (
        max(n_scenes, int(duration_in_frames))
        if duration_in_frames is not None and duration_in_frames > 0
        else max(n_scenes, int(round((raw_total_ms / 1000.0) * safe_fps)))
    )
    total_ms = (total_frames / safe_fps) * 1000.0

    # 4) Snap every internal boundary (boundary i separates scene i-1 and scene i)
    cut_frames: list[int] = [0] * (n_scenes + 1)
    cut_frames[0] = 0
    cut_frames[n_scenes] = total_frames
    snapped_meta: list[SnappedCut] = []

    for i in range(1, n_scenes):
        prev_sc = scenes[i - 1]
        cur_sc = scenes[i]
        prev_sid = str(prev_sc.get("id") or f"Scene{i:02d}")
        cur_sid = str(cur_sc.get("id") or f"Scene{i + 1:02d}")
        orig_ms = raw_starts[i]
        snapped_ms = orig_ms
        snap_source = "unchanged"

        prev_is_doc = _scene_is_archival_doc(prev_sc)
        cur_is_doc = _scene_is_archival_doc(cur_sc)
        prev_words = words_by_scene.get(prev_sid) or []
        cur_words = words_by_scene.get(cur_sid) or []

        if prev_is_doc and prev_words:
            # NEVER vanish before narrator finishes final word of displayed ArchivalDoc sentence!
            doc_last_end = prev_words[-1][1]
            if cur_words and cur_words[0][0] >= doc_last_end:
                snapped_ms = max(doc_last_end, min(doc_last_end + 80.0, (doc_last_end + cur_words[0][0]) * 0.5))
            else:
                snapped_ms = doc_last_end
            snap_source = "archival_lock"
        elif cur_is_doc and cur_words:
            doc_first_start = cur_words[0][0]
            if prev_words and prev_words[-1][1] <= doc_first_start:
                snapped_ms = min(doc_first_start, max(doc_first_start - 40.0, (prev_words[-1][1] + doc_first_start) * 0.5))
            else:
                snapped_ms = doc_first_start
            snap_source = "archival_lock"
        else:
            # 1st priority: center of natural silence valley (>= 160ms) within ±180ms (and not mid-word)
            best_valley: SilenceValley | None = None
            best_v_dist = float("inf")
            for v in valleys:
                dist = abs(v.center_ms - orig_ms)
                if dist <= snap_window_ms and dist < best_v_dist:
                    if not _is_inside_word(v.center_ms, all_word_spans):
                        best_v_dist = dist
                        best_valley = v

            if best_valley is not None:
                snapped_ms = best_valley.center_ms
                snap_source = "silence_valley"
            else:
                # 2nd priority: nearest safe inter-word gap / word boundary within ±180ms
                wb = _nearest_safe_word_boundary(orig_ms, all_word_spans, snap_window_ms)
                if wb is not None:
                    snapped_ms = wb
                    snap_source = "word_boundary"
                elif _is_inside_word(orig_ms, all_word_spans):
                    # Emergency word-safe escape: push just outside the word being sliced
                    for ws, we in all_word_spans:
                        if ws < orig_ms < we:
                            snapped_ms = ws if abs(orig_ms - ws) <= abs(we - orig_ms) else we
                            snap_source = "word_boundary"
                            break

        # Enforce strict monotonic frame ordering with >= 1 frame per scene
        desired_frame = int(round((snapped_ms / 1000.0) * safe_fps))
        min_frame = cut_frames[i - 1] + 1
        max_frame = total_frames - (n_scenes - i)
        clamped_frame = max(min_frame, min(max_frame, desired_frame))
        cut_frames[i] = clamped_frame

        final_ms = (clamped_frame / safe_fps) * 1000.0
        snapped_meta.append(
            SnappedCut(
                scene_id=cur_sid,
                cut_index=i,
                original_ms=round(orig_ms, 2),
                snapped_ms=round(final_ms, 2),
                delta_ms=round(final_ms - orig_ms, 2),
                snap_source=snap_source,
                start_frame=clamped_frame,
                end_frame=total_frames,
            )
        )

    # 5) Emit contiguous snapped scene timing dicts & J-cut audio anticipation cues
    snapped_scenes: list[dict[str, Any]] = []
    j_cuts: list[JCutCue] = []
    for i, sc in enumerate(scenes):
        sid = str(sc.get("id") or f"Scene{i + 1:02d}")
        sf = cut_frames[i]
        ef = cut_frames[i + 1]
        s_ms = round((sf / safe_fps) * 1000.0, 2)
        e_ms = round((ef / safe_fps) * 1000.0, 2)
        updated = {
            **sc,
            "sceneId": sid,
            "startFrame": sf,
            "endFrame": ef,
            "durationFrames": max(1, ef - sf),
            "startMs": int(round(s_ms)),
            "endMs": int(round(e_ms)),
            "start_sec": round(s_ms / 1000.0, 3),
            "end_sec": round(e_ms / 1000.0, 3),
        }
        snapped_scenes.append(updated)

        if i > 0 and str(sc.get("transition") or "").strip().lower() == "whip_pan":
            j_cuts.append(
                JCutCue(
                    scene_id=sid,
                    cut_frame=sf,
                    sfx_trigger_frame=max(0, sf - safe_lead),
                    lead_frames=safe_lead,
                    sfx="whoosh.wav",
                    transition="whip_pan",
                )
            )

    # Update snapped_meta end frames accurately
    final_snapped_cuts = [
        SnappedCut(
            scene_id=m.scene_id,
            cut_index=m.cut_index,
            original_ms=m.original_ms,
            snapped_ms=m.snapped_ms,
            delta_ms=m.delta_ms,
            snap_source=m.snap_source,
            start_frame=cut_frames[m.cut_index],
            end_frame=cut_frames[m.cut_index + 1],
        )
        for m in snapped_meta
    ]

    contiguous = (
        cut_frames[0] == 0
        and cut_frames[-1] == total_frames
        and all(snapped_scenes[i]["endFrame"] == snapped_scenes[i + 1]["startFrame"] for i in range(n_scenes - 1))
    )

    voice_rms_30fps = downsample_rms_envelope_30fps(
        env,
        hop_ms=hop_ms,
        target_fps=30,
        duration_sec=(total_frames / safe_fps) if total_frames > 0 else None,
    )

    report = ProsodyCutReport(
        hop_ms=hop_ms,
        min_pause_ms=min_pause_ms,
        snap_window_ms=snap_window_ms,
        fps=safe_fps,
        duration_in_frames=total_frames,
        valleys=valleys,
        snapped_cuts=final_snapped_cuts,
        j_cuts=j_cuts,
        contiguous=contiguous,
        voice_rms_30fps=voice_rms_30fps,
    )
    return snapped_scenes, report


def apply_prosody_cuts_to_timings(
    script: dict[str, Any],
    timings: dict[str, Any],
    word_manifest: dict[str, Any] | None = None,
    *,
    audio_path: str | Path | None = None,
) -> ProsodyCutReport:
    """Apply prosody cut-snapping directly onto `timings.json` dict in-place (preserving audio stack)."""
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    fps = int(timings.get("fps") or script.get("fps") or 60)
    total_frames = int(timings.get("totalFrames") or 0) or None

    timing_by_id = {
        str(st.get("sceneId")): st
        for st in (timings.get("scenes") or [])
        if isinstance(st, dict) and st.get("sceneId")
    }
    combined_inputs: list[dict[str, Any]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        st = timing_by_id.get(sid) or {}
        combined_inputs.append({**sc, **st, "id": sid})

    raw_words: list[dict[str, Any]] = []
    if word_manifest and isinstance(word_manifest.get("words"), list):
        raw_words = [w for w in word_manifest["words"] if isinstance(w, dict)]
    elif isinstance(timings.get("words"), list):
        raw_words = [w for w in timings["words"] if isinstance(w, dict)]

    snapped, report = snap_cuts_to_prosody(
        combined_inputs,
        raw_words,
        fps=fps,
        duration_in_frames=total_frames,
        audio_path=audio_path,
    )
    if snapped:
        updated_timing_scenes: list[dict[str, Any]] = []
        for s in snapped:
            orig_st = timing_by_id.get(s["sceneId"]) or {}
            updated_timing_scenes.append(
                {
                    **orig_st,
                    "sceneId": s["sceneId"],
                    "startFrame": s["startFrame"],
                    "endFrame": s["endFrame"],
                    "durationFrames": s["durationFrames"],
                    "startMs": s["startMs"],
                    "endMs": s["endMs"],
                }
            )
        timings["scenes"] = updated_timing_scenes
        timings["prosody_cuts"] = report.to_dict()
        if report.voice_rms_30fps:
            timings["voice_rms_30fps"] = list(report.voice_rms_30fps)
        script["j_cuts"] = [j.to_dict() for j in report.j_cuts]
    return report


__all__ = [
    "DEFAULT_HOP_MS",
    "DEFAULT_JCUT_LEAD_FRAMES",
    "DEFAULT_MIN_PAUSE_MS",
    "DEFAULT_SILENCE_PERCENTILE",
    "DEFAULT_SNAP_WINDOW_MS",
    "JCutCue",
    "ProsodyCutReport",
    "SilenceValley",
    "SnappedCut",
    "apply_prosody_cuts_to_timings",
    "compute_rms_envelope",
    "detect_silence_valleys",
    "downsample_rms_envelope_30fps",
    "load_audio_mono_samples",
    "load_pcm_mono_wav",
    "snap_cuts_to_prosody",
]
