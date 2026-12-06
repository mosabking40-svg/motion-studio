"""Stage 6 Broadcast Audio Mastering (-14 LUFS / -1 dBTP), Shard Concat, Mux & Chapters.

Pure Python stdlib + Pydantic + FFmpeg/FFprobe implementation for Track-B:
- Cross-platform FFmpeg/FFprobe binary discovery (env -> PATH -> repo node_modules)
- Procedural 48kHz 16-bit PCM micro-SFX and dark ambient drone bed generators
  with zero dependency on Track-A assets
- Sample-exact 48kHz narrator WAV concatenation (0.0ms drift parity)
- Mandatory 48kHz stereo channel/rate unification across all mix inputs before
  sidechain ducking (release=550ms) and alimiter
- Strict 2-pass EBU R128 loudnorm (-14 LUFS / -1.0 dBTP / LRA 11) with
  verification gate and ebur128 measurement fallback
- ffprobe-verified shard video concat (lossless stream copy on strict parity or
  deterministic libx264 30fps timescale=30000 normalized fallback)
- Final -movflags +faststart MP4 muxing with <= 60ms A/V duration delta gate
- Deterministic YouTube chapters.txt generator and PackagingKit updater
"""

from __future__ import annotations

import argparse
import array
from fractions import Fraction
import json
import math
import os
from pathlib import Path
import platform
import random
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Sequence
import wave

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.quantizer import (
    SAMPLES_PER_FRAME,
    TARGET_FPS,
    TARGET_SAMPLE_RATE,
    TARGET_SAMPLE_WIDTH,
    read_pcm16_mono_wav,
    write_pcm16_mono_wav,
)
from track_b.schemas import (
    ChapterScript,
    PackagingKit,
    VisualIR,
    YouTubeChapterMark,
)

TARGET_LUFS: float = -14.0
TARGET_TP_DB: float = -1.0
TARGET_LRA: float = 11.0
LOUDNESS_MIN_LUFS: float = -14.5
LOUDNESS_MAX_LUFS: float = -13.5
MAX_TRUE_PEAK_DBTP: float = -1.0
MAX_AV_SYNC_DELTA_MS: float = 60.0
DEFAULT_AMBIENT_VOLUME: float = 0.14
DEFAULT_SFX_VOLUME: float = 0.22
DEFAULT_SFX_PEAK_DBFS: float = -14.0
DEFAULT_AMBIENT_PEAK_DBFS: float = -18.0
NORMALIZED_VIDEO_TIMESCALE: int = 30000

PROCEDURAL_SFX_CUES: tuple[str, ...] = (
    "whoosh",
    "impact",
    "data_ping",
    "chapter_swell",
    "subtle_click",
)

_SFX_ALIAS_MAP: dict[str, tuple[str, int, float]] = {
    "whoosh": ("whoosh", 240, 1.0),
    "whoosh_soft": ("whoosh", 220, 0.78),
    "page_turn": ("whoosh", 180, 0.72),
    "riser": ("whoosh", 340, 0.92),
    "subtle_riser": ("whoosh", 320, 0.72),
    "impact": ("impact", 260, 1.0),
    "low_boom": ("impact", 340, 0.96),
    "stamp_thud": ("impact", 200, 0.9),
    "data_ping": ("data_ping", 220, 1.0),
    "chime": ("data_ping", 260, 0.88),
    "chime_accent": ("data_ping", 280, 0.95),
    "sting": ("data_ping", 300, 0.92),
    "tension_sting": ("data_ping", 340, 0.95),
    "chapter_swell": ("chapter_swell", 350, 1.0),
    "ambient_swell": ("chapter_swell", 350, 0.85),
    "subtle_click": ("subtle_click", 120, 1.0),
    "click": ("subtle_click", 120, 0.92),
    "typewriter_tick": ("subtle_click", 120, 0.78),
}

_CHAPTER_LINE_RE = re.compile(r"^\s*(?:\d+:)?\d{2}:\d{2}\s+\S.*$")


class MasteringError(RuntimeError):
    """Raised when Track-B audio mastering, concat, muxing, or gating fails."""


def _default_repo_root() -> Path:
    return Path(__file__).resolve().parent.parent


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_pcm16_wav(
    dest: Path,
    samples: array.array,
    sample_rate: int = TARGET_SAMPLE_RATE,
    channels: int = 2,
) -> None:
    if channels == 1:
        write_pcm16_mono_wav(dest, samples, sample_rate)
        return
    if channels != 2:
        raise ValueError(f"Unsupported channel count {channels}; expected 1 or 2")
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")
    if len(samples) == 0 or len(samples) % 2 != 0:
        raise ValueError("Stereo PCM buffer must be non-empty with even sample count")

    dest.parent.mkdir(parents=True, exist_ok=True)
    pcm = (
        samples
        if isinstance(samples, array.array) and samples.typecode == "h"
        else array.array("h", samples)
    )
    if sys.byteorder != "little":
        pcm = array.array("h", pcm)
        pcm.byteswap()
    raw_bytes = pcm.tobytes()

    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            with wave.open(handle, "wb") as wf:
                wf.setnchannels(2)
                wf.setsampwidth(TARGET_SAMPLE_WIDTH)
                wf.setframerate(int(sample_rate))
                wf.writeframes(raw_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _platform_arch() -> tuple[str, str]:
    if sys.platform.startswith("win"):
        plat = "win32"
    elif sys.platform == "darwin":
        plat = "darwin"
    else:
        plat = "linux"

    machine = platform.machine().lower()
    if machine in ("amd64", "x86_64", "x64"):
        arch = "x64"
    elif machine in ("arm64", "aarch64"):
        arch = "arm64"
    elif machine in ("x86", "i386", "i686", "ia32"):
        arch = "ia32"
    else:
        arch = machine
    return plat, arch


def _resolve_single_binary(
    *,
    label: str,
    env_var: str,
    which_name: str,
    static_candidates: Sequence[Path],
) -> str:
    env_val = os.environ.get(env_var, "").strip()
    if env_val:
        env_path = Path(env_val)
        if env_path.is_file():
            return str(env_path.resolve())
        found_env = shutil.which(env_val)
        if found_env:
            return found_env

    found_path = shutil.which(which_name)
    if found_path:
        return found_path

    for candidate in static_candidates:
        if candidate.is_file():
            return str(candidate.resolve())

    searched = ", ".join(str(p) for p in static_candidates)
    raise MasteringError(
        f"Unable to locate {label} binary via {env_var}, PATH ({which_name}), "
        f"or node_modules static candidates ({searched})."
    )


def resolve_ffmpeg_bins(repo_root: Path | None = None) -> tuple[str, str]:
    """Discover (ffmpeg_bin, ffprobe_bin) from env -> PATH -> repo node_modules."""
    root = Path(repo_root) if repo_root is not None else _default_repo_root()
    plat, arch = _platform_arch()
    is_win = plat == "win32"
    ffmpeg_exe = "ffmpeg.exe" if is_win else "ffmpeg"
    ffprobe_exe = "ffprobe.exe" if is_win else "ffprobe"

    ffmpeg_candidates = [
        root / "node_modules" / "ffmpeg-static" / ffmpeg_exe,
        root / "node_modules" / "ffmpeg-static" / "ffmpeg",
    ]

    ffprobe_bin_root = root / "node_modules" / "ffprobe-static" / "bin" / plat
    ffprobe_candidates = [
        ffprobe_bin_root / arch / ffprobe_exe,
        ffprobe_bin_root / arch / "ffprobe",
    ]
    if ffprobe_bin_root.is_dir():
        for arch_dir in sorted(ffprobe_bin_root.iterdir()):
            if arch_dir.is_dir():
                for name in (ffprobe_exe, "ffprobe"):
                    cand = arch_dir / name
                    if cand not in ffprobe_candidates:
                        ffprobe_candidates.append(cand)

    ffmpeg_bin = _resolve_single_binary(
        label="ffmpeg",
        env_var="FFMPEG_BIN",
        which_name="ffmpeg",
        static_candidates=ffmpeg_candidates,
    )
    ffprobe_bin = _resolve_single_binary(
        label="ffprobe",
        env_var="FFPROBE_BIN",
        which_name="ffprobe",
        static_candidates=ffprobe_candidates,
    )
    return ffmpeg_bin, ffprobe_bin


def _normalize_float_samples_to_pcm16(
    floats: list[float],
    *,
    peak_dbfs: float,
) -> array.array:
    """Scale float waveform [-inf, +inf] cleanly so peak stays at or below peak_dbfs."""
    if not floats:
        raise ValueError("Cannot normalize empty waveform buffer")
    max_abs = max(abs(x) for x in floats)
    target_linear = min(0.98, 10.0 ** (peak_dbfs / 20.0))
    scale = (target_linear * 32767.0 / max_abs) if max_abs > 1e-9 else 0.0
    pcm = array.array("h")
    for sample in floats:
        val = int(round(sample * scale))
        if val > 32767:
            val = 32767
        elif val < -32768:
            val = -32768
        pcm.append(val)
    return pcm


def _synthesize_whoosh(n_samples: int, sample_rate: int, gain_scale: float) -> list[float]:
    rng = random.Random(4201)
    lp = 0.0
    out: list[float] = []
    attack_end = int(0.45 * n_samples)
    for i in range(n_samples):
        t = i / float(sample_rate)
        frac = i / float(max(1, n_samples - 1))
        # Band-limited filtered air sweep with gentle resonant core
        alpha = 0.04 + 0.22 * math.sin(math.pi * frac)
        white = rng.uniform(-1.0, 1.0)
        lp = lp + alpha * (white - lp)
        sweep_freq = 160.0 + 480.0 * frac
        core = 0.22 * math.sin(2.0 * math.pi * sweep_freq * t)
        if i < attack_end:
            env = math.sin(0.5 * math.pi * (i / float(max(1, attack_end)))) ** 1.4
        else:
            rem = (n_samples - 1 - i) / float(max(1, n_samples - attack_end))
            env = math.sin(0.5 * math.pi * max(0.0, rem)) ** 1.6
        out.append((lp + core) * env * gain_scale)
    return out


def _synthesize_impact(n_samples: int, sample_rate: int, gain_scale: float) -> list[float]:
    out: list[float] = []
    phase = 0.0
    attack_samples = max(1, int(0.006 * sample_rate))
    for i in range(n_samples):
        t = i / float(sample_rate)
        freq = 44.0 + 95.0 * math.exp(-t * 24.0)
        phase += 2.0 * math.pi * freq / float(sample_rate)
        attack = min(1.0, i / float(attack_samples))
        decay = math.exp(-t * 14.0)
        tail_fade = 1.0 if i < n_samples - 480 else (n_samples - i) / 480.0
        body = math.sin(phase) + 0.35 * math.sin(2.0 * phase) * math.exp(-t * 30.0)
        out.append(body * attack * decay * max(0.0, tail_fade) * gain_scale)
    return out


def _synthesize_data_ping(n_samples: int, sample_rate: int, gain_scale: float) -> list[float]:
    out: list[float] = []
    attack_samples = max(1, int(0.004 * sample_rate))
    for i in range(n_samples):
        t = i / float(sample_rate)
        attack = min(1.0, i / float(attack_samples))
        decay = math.exp(-t * 17.0)
        tail_fade = 1.0 if i < n_samples - 320 else (n_samples - i) / 320.0
        tone = 0.72 * math.sin(2.0 * math.pi * 880.0 * t) + 0.28 * math.sin(
            2.0 * math.pi * 1320.0 * t
        )
        out.append(tone * attack * decay * max(0.0, tail_fade) * gain_scale)
    return out


def _synthesize_chapter_swell(n_samples: int, sample_rate: int, gain_scale: float) -> list[float]:
    out: list[float] = []
    for i in range(n_samples):
        t = i / float(sample_rate)
        frac = i / float(max(1, n_samples - 1))
        env = math.sin(math.pi * frac) ** 2
        chord = (
            0.55 * math.sin(2.0 * math.pi * 110.0 * t)
            + 0.30 * math.sin(2.0 * math.pi * 165.0 * t)
            + 0.15 * math.sin(2.0 * math.pi * 220.0 * t)
        )
        out.append(chord * env * gain_scale)
    return out


def _synthesize_subtle_click(n_samples: int, sample_rate: int, gain_scale: float) -> list[float]:
    out: list[float] = []
    attack_samples = max(1, int(0.0015 * sample_rate))
    for i in range(n_samples):
        t = i / float(sample_rate)
        attack = min(1.0, i / float(attack_samples))
        decay = math.exp(-t * 140.0)
        tail_fade = 1.0 if i < n_samples - 240 else (n_samples - i) / 240.0
        tick = 0.65 * math.sin(2.0 * math.pi * 1250.0 * t) + 0.35 * math.sin(
            2.0 * math.pi * 2500.0 * t
        )
        out.append(tick * attack * decay * max(0.0, tail_fade) * gain_scale)
    return out


_SFX_SYNTH_DISPATCH = {
    "whoosh": _synthesize_whoosh,
    "impact": _synthesize_impact,
    "data_ping": _synthesize_data_ping,
    "chapter_swell": _synthesize_chapter_swell,
    "subtle_click": _synthesize_subtle_click,
}


def generate_micro_sfx_wav(
    cue: str,
    out_wav: Path | str,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
    peak_dbfs: float = DEFAULT_SFX_PEAK_DBFS,
) -> Path:
    """Synthesize a clean 120-350ms 48kHz 16-bit micro-SFX WAV at restrained peak."""
    cue_norm = str(cue or "").strip().lower()
    if not cue_norm or cue_norm == "none":
        raise ValueError(f"Cannot synthesize procedural SFX for cue={cue!r}")
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")

    profile, duration_ms, gain_scale = _SFX_ALIAS_MAP.get(
        cue_norm, ("subtle_click", 140, 0.85)
    )
    clamped_ms = max(120, min(350, duration_ms))
    n_samples = max(1, int(round(sample_rate * (clamped_ms / 1000.0))))
    synth_fn = _SFX_SYNTH_DISPATCH[profile]
    raw_floats = synth_fn(n_samples, sample_rate, gain_scale)

    # Restrained peak (default -14 dBFS) with gain_scale preserved dynamically below ceiling
    effective_peak_db = peak_dbfs + (20.0 * math.log10(max(0.2, min(1.0, gain_scale))))
    pcm = _normalize_float_samples_to_pcm16(raw_floats, peak_dbfs=effective_peak_db)
    dest = Path(out_wav)
    write_pcm16_mono_wav(dest, pcm, sample_rate)
    return dest


def generate_ambient_bed_wav(
    out_wav: Path | str,
    duration_sec: float = 8.0,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
    channels: int = 2,
    peak_dbfs: float = DEFAULT_AMBIENT_PEAK_DBFS,
) -> Path:
    """Synthesize a subtle dark documentary ambient drone bed (48kHz 16-bit PCM WAV)."""
    if duration_sec <= 0.0:
        raise ValueError(f"duration_sec must be > 0, got {duration_sec}")
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")
    if channels not in (1, 2):
        raise ValueError(f"channels must be 1 or 2, got {channels}")

    n_frames = max(sample_rate // 2, int(round(duration_sec * sample_rate)))
    fade_samples = min(n_frames // 8, int(round(0.2 * sample_rate)))
    left_floats: list[float] = []
    right_floats: list[float] = []

    for i in range(n_frames):
        t = i / float(sample_rate)
        lfo = 0.86 + 0.14 * math.sin(2.0 * math.pi * 0.25 * t)
        fade = 1.0
        if fade_samples > 0:
            if i < fade_samples:
                fade = i / float(fade_samples)
            elif i >= n_frames - fade_samples:
                fade = (n_frames - 1 - i) / float(fade_samples)

        base_l = (
            0.55 * math.sin(2.0 * math.pi * 55.0 * t)
            + 0.28 * math.sin(2.0 * math.pi * 82.5 * t + 0.15)
            + 0.17 * math.sin(2.0 * math.pi * 110.0 * t + 0.4)
        )
        base_r = (
            0.55 * math.sin(2.0 * math.pi * 55.0 * t + 0.08)
            + 0.28 * math.sin(2.0 * math.pi * 82.5 * t + 0.55)
            + 0.17 * math.sin(2.0 * math.pi * 110.0 * t + 0.9)
        )
        left_floats.append(base_l * lfo * fade)
        right_floats.append(base_r * lfo * fade)

    dest = Path(out_wav)
    if channels == 1:
        mono_floats = [(l + r) * 0.5 for l, r in zip(left_floats, right_floats)]
        pcm = _normalize_float_samples_to_pcm16(mono_floats, peak_dbfs=peak_dbfs)
        write_pcm16_mono_wav(dest, pcm, sample_rate)
        return dest

    interleaved: list[float] = []
    for l_val, r_val in zip(left_floats, right_floats):
        interleaved.append(l_val)
        interleaved.append(r_val)
    pcm_stereo = _normalize_float_samples_to_pcm16(interleaved, peak_dbfs=peak_dbfs)
    _atomic_write_pcm16_wav(dest, pcm_stereo, sample_rate=sample_rate, channels=2)
    return dest


def stitch_master_narrator_wav(
    chapter_wavs: Sequence[Path | str],
    out_wav: Path | str,
) -> dict[str, Any]:
    """Sample-exact 48kHz PCM concatenation of quantized chapter WAVs (0.000ms drift)."""
    if not chapter_wavs:
        raise MasteringError("chapter_wavs must be non-empty")

    stitched = array.array("h")
    for raw_path in chapter_wavs:
        wav_path = Path(raw_path)
        try:
            samples, sample_rate = read_pcm16_mono_wav(wav_path)
        except ValueError as exc:
            raise MasteringError(f"Failed reading quantized chapter WAV {wav_path}: {exc}") from exc

        if sample_rate != TARGET_SAMPLE_RATE:
            raise MasteringError(
                f"Expected {TARGET_SAMPLE_RATE}Hz chapter WAV, got {sample_rate}Hz in {wav_path}"
            )
        if len(samples) % SAMPLES_PER_FRAME != 0:
            raise MasteringError(
                f"Unquantized chapter WAV {wav_path}: {len(samples)} samples is not a multiple "
                f"of {SAMPLES_PER_FRAME} samples/frame"
            )
        stitched.extend(samples)

    total_samples = len(stitched)
    if total_samples % SAMPLES_PER_FRAME != 0:
        raise MasteringError(
            f"Master narrator sample count {total_samples} is not divisible by {SAMPLES_PER_FRAME}"
        )

    out_path = Path(out_wav)
    write_pcm16_mono_wav(out_path, stitched, TARGET_SAMPLE_RATE)

    total_frames = total_samples // SAMPLES_PER_FRAME
    drift_ms = float(
        abs(
            Fraction(total_samples, TARGET_SAMPLE_RATE)
            - Fraction(total_frames, TARGET_FPS)
        )
        * 1000
    )
    if drift_ms != 0.0:
        raise MasteringError(f"Non-zero master narrator drift detected: {drift_ms}ms")

    duration_sec = round(total_samples / float(TARGET_SAMPLE_RATE), 6)
    return {
        "master_narrator_wav": str(out_path),
        "chapter_count": len(chapter_wavs),
        "sample_rate": TARGET_SAMPLE_RATE,
        "channels": 1,
        "total_samples": total_samples,
        "total_frames": total_frames,
        "duration_sec": duration_sec,
        "cumulative_drift_ms": drift_ms,
    }


def collect_sfx_events(
    visual_ir: VisualIR,
    chapters: Sequence[ChapterScript],
    sfx_dir: Path | str,
) -> list[dict[str, Any]]:
    """Collect quantized micro-SFX placement events from ChapterScripts + VisualIR."""
    scene_map = {scene.scene_id: scene for scene in visual_ir.scenes}
    fps = float(visual_ir.config.fps or TARGET_FPS)
    target_dir = Path(sfx_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    events: list[dict[str, Any]] = []
    cue_cache: dict[str, Path] = {}
    for ch in chapters:
        for beat in ch.beats:
            cue = beat.sfx_cue
            if not cue or cue == "none":
                continue
            scene = scene_map.get(beat.scene_id)
            if scene is None:
                continue
            if cue not in cue_cache:
                cue_path = target_dir / f"sfx_{cue}.wav"
                cue_cache[cue] = generate_micro_sfx_wav(cue, cue_path)
            delay_ms = max(0, round(scene.start_frame * 1000.0 / fps))
            events.append(
                {
                    "scene_id": beat.scene_id,
                    "cue": cue,
                    "start_frame": scene.start_frame,
                    "delay_ms": delay_ms,
                    "wav_path": cue_cache[cue],
                }
            )
    return events


def build_mix_filter_complex(
    sfx_delays_ms: Sequence[int] | None = None,
    *,
    music_volume: float = DEFAULT_AMBIENT_VOLUME,
    sfx_volume: float = DEFAULT_SFX_VOLUME,
    output_label: str = "out_a",
) -> str:
    """Build deterministic 3-layer mix filter_complex with mandatory 48kHz stereo unification."""
    delays = [int(d) for d in (sfx_delays_ms or [])]
    for idx, d_ms in enumerate(delays):
        if d_ms < 0:
            raise ValueError(f"SFX delay at index {idx} must be >= 0ms, got {d_ms}")

    parts = [
        "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[vox_main][vox_sc]",
        f"[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume={music_volume:g}[mus_fmt]",
        "[mus_fmt][vox_sc]sidechaincompress=threshold=0.025:ratio=6:attack=35:release=550:makeup=1[mus_ducked]",
    ]

    mix_labels = ["[vox_main]", "[mus_ducked]"]
    for idx, delay_ms in enumerate(delays):
        in_idx = 2 + idx
        label = f"sfx_{idx}"
        parts.append(
            f"[{in_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            f"adelay={delay_ms}|{delay_ms},volume={sfx_volume:g}[{label}]"
        )
        mix_labels.append(f"[{label}]")

    total_inputs = 2 + len(delays)
    mix_prefix = "".join(mix_labels)
    parts.append(
        f"{mix_prefix}amix=inputs={total_inputs}:duration=first:normalize=0:dropout_transition=0,"
        f"alimiter=limit=0.95[{output_label}]"
    )
    return ";".join(parts)


def _run_subprocess(cmd: list[str], *, context: str) -> subprocess.CompletedProcess[str]:
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    except OSError as exc:
        raise MasteringError(f"Failed executing {context} ({cmd[0]}): {exc}") from exc
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-1500:]
        raise MasteringError(
            f"{context} failed with exit code {proc.returncode}: {tail}"
        )
    return proc


def mix_three_layer_audio(
    narrator_wav: Path | str,
    out_premaster_wav: Path | str,
    ffmpeg_bin: str,
    *,
    music_bed_wav: Path | str | None = None,
    sfx_events: Sequence[tuple[Path | str, int] | dict[str, Any]] | None = None,
    narrator_duration_sec: float | None = None,
) -> dict[str, Any]:
    """Mix 48kHz narrator + sidechain-ducked ambient bed + quantized micro-SFX to premaster WAV."""
    narrator_path = Path(narrator_wav)
    if not narrator_path.is_file():
        raise MasteringError(f"Narrator WAV not found: {narrator_path}")

    if narrator_duration_sec is None:
        samples, sr = read_pcm16_mono_wav(narrator_path)
        narrator_duration_sec = len(samples) / float(sr)

    normalized_sfx: list[tuple[Path, int]] = []
    for item in (sfx_events or []):
        if isinstance(item, dict):
            s_path = Path(item["wav_path"])
            s_delay = int(item["delay_ms"])
        else:
            s_path = Path(item[0])
            s_delay = int(item[1])
        if not s_path.is_file():
            raise MasteringError(f"SFX WAV not found: {s_path}")
        normalized_sfx.append((s_path, s_delay))

    out_path = Path(out_premaster_wav)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    temp_bed_path: Path | None = None
    temp_filter_path: Path | None = None
    fd_out, tmp_out_name = tempfile.mkstemp(
        prefix=f".{out_path.stem}.", suffix=".wav", dir=str(out_path.parent)
    )
    os.close(fd_out)
    tmp_out = Path(tmp_out_name)

    try:
        if music_bed_wav is None:
            fd_bed, tmp_bed_name = tempfile.mkstemp(
                prefix=".ambient_bed.", suffix=".wav", dir=str(out_path.parent)
            )
            os.close(fd_bed)
            temp_bed_path = Path(tmp_bed_name)
            bed_dur = min(16.0, max(2.0, float(narrator_duration_sec)))
            generate_ambient_bed_wav(temp_bed_path, duration_sec=bed_dur)
            bed_path = temp_bed_path
        else:
            bed_path = Path(music_bed_wav)
            if not bed_path.is_file():
                raise MasteringError(f"Music bed WAV not found: {bed_path}")

        delays = [d for _, d in normalized_sfx]
        filter_complex = build_mix_filter_complex(delays, output_label="out_a")

        cmd: list[str] = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(narrator_path),
            "-stream_loop",
            "-1",
            "-t",
            f"{narrator_duration_sec:.6f}",
            "-i",
            str(bed_path),
        ]
        for s_path, _ in normalized_sfx:
            cmd.extend(["-i", str(s_path)])

        if len(filter_complex) > 6000:
            fd_flt, tmp_flt_name = tempfile.mkstemp(
                prefix=".mix_filter.", suffix=".txt", dir=str(out_path.parent)
            )
            with os.fdopen(fd_flt, "w", encoding="utf-8") as handle:
                handle.write(filter_complex)
            temp_filter_path = Path(tmp_flt_name)
            cmd.extend(["-filter_complex_script", str(temp_filter_path)])
        else:
            cmd.extend(["-filter_complex", filter_complex])

        cmd.extend(
            [
                "-map",
                "[out_a]",
                "-ar",
                str(TARGET_SAMPLE_RATE),
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                str(tmp_out),
            ]
        )
        _run_subprocess(cmd, context="ffmpeg 3-layer audio mix")
        os.replace(tmp_out, out_path)
    except BaseException:
        tmp_out.unlink(missing_ok=True)
        raise
    finally:
        if temp_bed_path is not None:
            temp_bed_path.unlink(missing_ok=True)
        if temp_filter_path is not None:
            temp_filter_path.unlink(missing_ok=True)

    return {
        "premaster_wav": str(out_path),
        "duration_sec": round(narrator_duration_sec, 6),
        "sfx_count": len(normalized_sfx),
        "filter_complex": filter_complex,
    }


def parse_loudnorm_json(stderr_text: str) -> dict[str, Any]:
    """Extract and validate the FFmpeg loudnorm print_format=json block from stderr."""
    if not stderr_text or not stderr_text.strip():
        raise MasteringError("FFmpeg loudnorm produced empty stderr; no JSON stats found")

    candidates = re.findall(r"\{[^{}]*\}", stderr_text, flags=re.DOTALL)
    parsed: dict[str, Any] | None = None
    for block in reversed(candidates):
        if '"input_i"' not in block or '"output_i"' not in block:
            continue
        try:
            obj = json.loads(block)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and "input_i" in obj and "output_i" in obj:
            parsed = obj
            break

    if parsed is None:
        raise MasteringError(
            "Unable to locate valid loudnorm JSON block in FFmpeg stderr"
        )

    numeric_keys = (
        "input_i",
        "input_tp",
        "input_lra",
        "input_thresh",
        "output_i",
        "output_tp",
        "output_lra",
        "output_thresh",
        "target_offset",
    )
    result: dict[str, Any] = {}
    for key in numeric_keys:
        if key not in parsed:
            raise MasteringError(f"loudnorm JSON missing required key {key!r}")
        try:
            val = float(parsed[key])
        except (TypeError, ValueError) as exc:
            raise MasteringError(
                f"loudnorm JSON key {key!r} has non-numeric value {parsed[key]!r}"
            ) from exc
        if not math.isfinite(val):
            raise MasteringError(
                f"loudnorm JSON key {key!r} is non-finite ({parsed[key]!r}); input may be silent"
            )
        result[key] = val

    result["normalization_type"] = str(parsed.get("normalization_type") or "unknown")
    return result


def verify_loudness_metrics(integrated_lufs: float, true_peak_dbtp: float) -> None:
    """Enforce broadcast loudness bounds: -14.5 <= LUFS <= -13.5 and TP <= -1.0 dBTP."""
    if not (math.isfinite(integrated_lufs) and math.isfinite(true_peak_dbtp)):
        raise MasteringError(
            f"Non-finite loudness telemetry: LUFS={integrated_lufs}, TP={true_peak_dbtp}"
        )
    if not (LOUDNESS_MIN_LUFS <= integrated_lufs <= LOUDNESS_MAX_LUFS):
        raise MasteringError(
            f"Master integrated loudness {integrated_lufs:.2f} LUFS out of broadcast spec "
            f"[{LOUDNESS_MIN_LUFS}, {LOUDNESS_MAX_LUFS}] LUFS"
        )
    if true_peak_dbtp > MAX_TRUE_PEAK_DBTP:
        raise MasteringError(
            f"Master true peak {true_peak_dbtp:.2f} dBTP exceeds max {MAX_TRUE_PEAK_DBTP:.2f} dBTP"
        )


def measure_ebur128_wav(audio_path: Path | str, ffmpeg_bin: str) -> dict[str, float]:
    """Fallback EBU R128 scan via FFmpeg ebur128=peak=true filter."""
    target = Path(audio_path)
    if not target.is_file():
        raise MasteringError(f"Cannot scan missing audio file: {target}")
    proc = _run_subprocess(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(target),
            "-af",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ],
        context="ffmpeg ebur128 measurement",
    )
    stderr = proc.stderr or ""
    summary_idx = stderr.rfind("Summary:")
    tail = stderr[summary_idx:] if summary_idx != -1 else stderr

    i_match = re.search(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", tail)
    tp_match = re.search(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", tail)
    lra_match = re.search(r"LRA:\s*(-?\d+(?:\.\d+)?)\s*LU", tail)
    if not i_match or not tp_match:
        raise MasteringError("Failed to parse Integrated LUFS / True Peak from ebur128 output")

    return {
        "integrated_lufs": float(i_match.group(1)),
        "true_peak_dbtp": float(tp_match.group(1)),
        "lra": float(lra_match.group(1)) if lra_match else 0.0,
    }


def master_audio_two_pass_loudnorm(
    premaster_wav: Path | str,
    out_wav: Path | str,
    ffmpeg_bin: str,
    *,
    out_m4a: Path | str | None = None,
) -> dict[str, Any]:
    """Run strict 2-pass loudnorm (-14 LUFS / -1.0 dBTP / LRA 11) and verify broadcast spec."""
    src = Path(premaster_wav)
    if not src.is_file():
        raise MasteringError(f"Premaster WAV not found: {src}")

    # Pass 1: measure loudness stats
    p1_cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(src),
        "-af",
        f"loudnorm=I={TARGET_LUFS:g}:TP={TARGET_TP_DB:.1f}:LRA={TARGET_LRA:g}:print_format=json",
        "-f",
        "null",
        "-",
    ]
    p1_proc = _run_subprocess(p1_cmd, context="ffmpeg loudnorm pass 1")
    p1 = parse_loudnorm_json(p1_proc.stderr or "")

    # Pass 2: apply linear=true normalization
    dest_wav = Path(out_wav)
    dest_wav.parent.mkdir(parents=True, exist_ok=True)
    fd_wav, tmp_wav_name = tempfile.mkstemp(
        prefix=f".{dest_wav.stem}.", suffix=".wav", dir=str(dest_wav.parent)
    )
    os.close(fd_wav)
    tmp_wav = Path(tmp_wav_name)

    p2_filter = (
        f"loudnorm=I={TARGET_LUFS:g}:TP={TARGET_TP_DB:.1f}:LRA={TARGET_LRA:g}:"
        f"measured_I={p1['input_i']:.2f}:measured_TP={p1['input_tp']:.2f}:"
        f"measured_LRA={p1['input_lra']:.2f}:measured_thresh={p1['input_thresh']:.2f}:"
        f"offset={p1['target_offset']:.2f}:linear=true:print_format=json"
    )
    p2_cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(src),
        "-af",
        p2_filter,
        "-ar",
        str(TARGET_SAMPLE_RATE),
        "-ac",
        "2",
        "-c:a",
        "pcm_s16le",
        str(tmp_wav),
    ]

    try:
        p2_proc = _run_subprocess(p2_cmd, context="ffmpeg loudnorm pass 2")
        try:
            p2 = parse_loudnorm_json(p2_proc.stderr or "")
            integrated_lufs = float(p2["output_i"])
            true_peak_dbtp = float(p2["output_tp"])
            lra = float(p2["output_lra"])
            norm_type = str(p2["normalization_type"])
        except MasteringError:
            measured = measure_ebur128_wav(tmp_wav, ffmpeg_bin)
            integrated_lufs = measured["integrated_lufs"]
            true_peak_dbtp = measured["true_peak_dbtp"]
            lra = measured["lra"]
            norm_type = "ebur128_fallback"

        verify_loudness_metrics(integrated_lufs, true_peak_dbtp)
        os.replace(tmp_wav, dest_wav)
    except BaseException:
        tmp_wav.unlink(missing_ok=True)
        raise

    m4a_out_str: str | None = None
    if out_m4a is not None:
        dest_m4a = Path(out_m4a)
        dest_m4a.parent.mkdir(parents=True, exist_ok=True)
        fd_m4a, tmp_m4a_name = tempfile.mkstemp(
            prefix=f".{dest_m4a.stem}.", suffix=".m4a", dir=str(dest_m4a.parent)
        )
        os.close(fd_m4a)
        tmp_m4a = Path(tmp_m4a_name)
        try:
            m4a_cmd = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(dest_wav),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                str(TARGET_SAMPLE_RATE),
                "-ac",
                "2",
                str(tmp_m4a),
            ]
            _run_subprocess(m4a_cmd, context="ffmpeg AAC 192k encode")
            os.replace(tmp_m4a, dest_m4a)
            m4a_out_str = str(dest_m4a)
        except BaseException:
            tmp_m4a.unlink(missing_ok=True)
            raise

    return {
        "integrated_lufs": round(integrated_lufs, 3),
        "true_peak_dbtp": round(true_peak_dbtp, 3),
        "lra": round(lra, 3),
        "normalization_type": norm_type,
        "master_audio_wav": str(dest_wav),
        "master_audio_m4a": m4a_out_str,
    }


def _parse_optional_float(val: Any) -> float | None:
    if val is None or val == "N/A":
        return None
    try:
        num = float(val)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _parse_optional_int(val: Any) -> int | None:
    if val is None or val == "N/A":
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def _parse_fps_fraction(rate_str: Any) -> Fraction | None:
    text = str(rate_str or "").strip()
    if not text or text == "0/0":
        return None
    try:
        frac = Fraction(text)
    except (ValueError, ZeroDivisionError):
        return None
    return frac if frac > 0 else None


def _run_ffprobe_json(path: Path, ffprobe_bin: str, *, entries: str) -> dict[str, Any]:
    if not path.is_file():
        raise MasteringError(f"Media file does not exist for ffprobe: {path}")
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        entries,
        "-show_entries",
        "format=duration,size",
        "-of",
        "json",
        str(path),
    ]
    proc = _run_subprocess(cmd, context="ffprobe stream inspection")
    try:
        data = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError as exc:
        raise MasteringError(f"ffprobe returned invalid JSON for {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise MasteringError(f"ffprobe returned unexpected JSON type for {path}")
    return data


def probe_video_stream(path: Path | str, ffprobe_bin: str) -> dict[str, Any]:
    """Inspect primary video stream metadata via ffprobe."""
    target = Path(path)
    data = _run_ffprobe_json(
        target,
        ffprobe_bin,
        entries="stream=codec_type,codec_name,pix_fmt,width,height,avg_frame_rate,r_frame_rate,time_base,duration,nb_frames",
    )
    streams = data.get("streams") or []
    video = next(
        (s for s in streams if isinstance(s, dict) and s.get("codec_type", "video") == "video"),
        None,
    )
    if video is None:
        raise MasteringError(f"No video stream found in {target}")

    fmt = data.get("format") or {}
    duration = _parse_optional_float(video.get("duration"))
    if duration is None:
        duration = _parse_optional_float(fmt.get("duration"))

    avg_rate = str(video.get("avg_frame_rate") or "")
    r_rate = str(video.get("r_frame_rate") or "")
    fps_frac = _parse_fps_fraction(avg_rate) or _parse_fps_fraction(r_rate)
    fps_float = round(float(fps_frac), 4) if fps_frac is not None else None

    return {
        "path": str(target),
        "codec_name": str(video.get("codec_name") or ""),
        "pix_fmt": str(video.get("pix_fmt") or ""),
        "width": _parse_optional_int(video.get("width")),
        "height": _parse_optional_int(video.get("height")),
        "avg_frame_rate": avg_rate,
        "r_frame_rate": r_rate,
        "fps": fps_float,
        "time_base": str(video.get("time_base") or ""),
        "duration": duration,
        "nb_frames": _parse_optional_int(video.get("nb_frames")),
    }


def _check_shard_parity(probes: Sequence[dict[str, Any]]) -> list[str]:
    reasons: list[str] = []
    time_bases: set[str] = set()
    for idx, probe in enumerate(probes):
        label = f"shard[{idx}] ({Path(str(probe.get('path', idx))).name})"
        if probe.get("codec_name") != "h264":
            reasons.append(f"{label} codec_name={probe.get('codec_name')!r} != 'h264'")
        if probe.get("pix_fmt") != "yuv420p":
            reasons.append(f"{label} pix_fmt={probe.get('pix_fmt')!r} != 'yuv420p'")
        if probe.get("width") != 1920 or probe.get("height") != 1080:
            reasons.append(
                f"{label} resolution={probe.get('width')}x{probe.get('height')} != 1920x1080"
            )
        fps_frac = _parse_fps_fraction(probe.get("avg_frame_rate")) or _parse_fps_fraction(
            probe.get("r_frame_rate")
        )
        if fps_frac is None or fps_frac != Fraction(TARGET_FPS, 1):
            reasons.append(
                f"{label} fps={probe.get('avg_frame_rate') or probe.get('r_frame_rate')!r} != 30"
            )
        tb = str(probe.get("time_base") or "").strip()
        if not tb:
            reasons.append(f"{label} missing time_base")
        else:
            time_bases.add(tb)

    if len(time_bases) > 1:
        reasons.append(f"mismatched time_base values across shards: {sorted(time_bases)}")
    return reasons


def _escape_concat_path(path: Path) -> str:
    resolved = path.resolve().as_posix()
    escaped = resolved.replace("'", "'\\''")
    return f"file '{escaped}'"


def concat_video_shards(
    shard_paths: Sequence[Path | str],
    out_video_path: Path | str,
    ffmpeg_bin: str,
    ffprobe_bin: str,
    allow_normalize_fallback: bool = True,
) -> dict[str, Any]:
    """Concatenate shard MP4s with strict ffprobe parity verification or normalized re-encode."""
    if not shard_paths:
        raise MasteringError("shard_paths must be non-empty")

    paths = [Path(p) for p in shard_paths]
    probes = [probe_video_stream(p, ffprobe_bin) for p in paths]
    mismatches = _check_shard_parity(probes)

    if mismatches and not allow_normalize_fallback:
        raise MasteringError(
            "Shard video parity check failed with allow_normalize_fallback=False: "
            + "; ".join(mismatches)
        )

    dest = Path(out_video_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd_out, tmp_out_name = tempfile.mkstemp(
        prefix=f".{dest.stem}.", suffix=".mp4", dir=str(dest.parent)
    )
    os.close(fd_out)
    tmp_out = Path(tmp_out_name)
    concat_list_path: Path | None = None

    try:
        if not mismatches:
            mode = "stream_copy"
            fd_list, tmp_list_name = tempfile.mkstemp(
                prefix=".concat_list.", suffix=".txt", dir=str(dest.parent)
            )
            concat_list_path = Path(tmp_list_name)
            list_body = "\n".join(_escape_concat_path(p) for p in paths) + "\n"
            with os.fdopen(fd_list, "w", encoding="utf-8") as handle:
                handle.write(list_body)
            cmd = [
                ffmpeg_bin,
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(concat_list_path),
                "-c:v",
                "copy",
                "-an",
                str(tmp_out),
            ]
        else:
            mode = "normalized_reencode"
            cmd = [ffmpeg_bin, "-y"]
            filter_parts: list[str] = []
            concat_inputs: list[str] = []
            for idx, p in enumerate(paths):
                cmd.extend(["-i", str(p)])
                filter_parts.append(
                    f"[{idx}:v]fps={TARGET_FPS},"
                    "scale=1920:1080:force_original_aspect_ratio=decrease,"
                    "pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,"
                    f"format=yuv420p,settb=expr=1/{NORMALIZED_VIDEO_TIMESCALE}[v{idx}]"
                )
                concat_inputs.append(f"[v{idx}]")
            filter_parts.append(
                f"{''.join(concat_inputs)}concat=n={len(paths)}:v=1:a=0[vout]"
            )
            cmd.extend(
                [
                    "-filter_complex",
                    ";".join(filter_parts),
                    "-map",
                    "[vout]",
                    "-c:v",
                    "libx264",
                    "-crf",
                    "20",
                    "-r",
                    str(TARGET_FPS),
                    "-video_track_timescale",
                    str(NORMALIZED_VIDEO_TIMESCALE),
                    "-pix_fmt",
                    "yuv420p",
                    "-an",
                    str(tmp_out),
                ]
            )

        _run_subprocess(cmd, context=f"ffmpeg shard concat ({mode})")
        os.replace(tmp_out, dest)
    except BaseException:
        tmp_out.unlink(missing_ok=True)
        raise
    finally:
        if concat_list_path is not None:
            concat_list_path.unlink(missing_ok=True)

    return {
        "mode": mode,
        "output_video": str(dest),
        "shard_count": len(paths),
        "parity_mismatches": mismatches,
        "time_base": probes[0]["time_base"] if not mismatches else f"1/{NORMALIZED_VIDEO_TIMESCALE}",
        "shard_probes": probes,
    }


def mux_master_video(
    video_path: Path | str,
    master_audio_wav: Path | str,
    out_mp4: Path | str,
    ffmpeg_bin: str,
    ffprobe_bin: str,
) -> dict[str, Any]:
    """Mux silent video stream with mastered 48kHz audio into faststart MP4 and check A/V sync."""
    v_path = Path(video_path)
    a_path = Path(master_audio_wav)
    if not v_path.is_file():
        raise MasteringError(f"Video input for muxing not found: {v_path}")
    if not a_path.is_file():
        raise MasteringError(f"Master audio WAV for muxing not found: {a_path}")

    dest = Path(out_mp4)
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd_out, tmp_out_name = tempfile.mkstemp(
        prefix=f".{dest.stem}.", suffix=".mp4", dir=str(dest.parent)
    )
    os.close(fd_out)
    tmp_out = Path(tmp_out_name)

    try:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(v_path),
            "-i",
            str(a_path),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            str(TARGET_SAMPLE_RATE),
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            str(tmp_out),
        ]
        _run_subprocess(cmd, context="ffmpeg final MP4 mux")
        os.replace(tmp_out, dest)
    except BaseException:
        tmp_out.unlink(missing_ok=True)
        raise

    probe = _run_ffprobe_json(
        dest,
        ffprobe_bin,
        entries="stream=codec_type,codec_name,duration,nb_frames,avg_frame_rate,r_frame_rate",
    )
    streams = probe.get("streams") or []
    v_stream = next(
        (s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"),
        None,
    )
    a_stream = next(
        (s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"),
        None,
    )
    if v_stream is None or a_stream is None:
        raise MasteringError(
            f"Final muxed MP4 {dest} is missing required video/audio streams"
        )

    fmt_duration = _parse_optional_float((probe.get("format") or {}).get("duration"))
    v_dur = _parse_optional_float(v_stream.get("duration")) or fmt_duration
    a_dur = _parse_optional_float(a_stream.get("duration")) or fmt_duration
    if v_dur is None or a_dur is None:
        raise MasteringError(f"Unable to read video/audio stream durations from {dest}")

    av_delta_ms = round(abs(v_dur - a_dur) * 1000.0, 3)
    if av_delta_ms > MAX_AV_SYNC_DELTA_MS:
        raise MasteringError(
            f"Final MP4 A/V sync delta {av_delta_ms:.3f}ms exceeds {MAX_AV_SYNC_DELTA_MS:.1f}ms "
            f"(video={v_dur:.4f}s, audio={a_dur:.4f}s)"
        )

    return {
        "output_mp4": str(dest),
        "size_bytes": dest.stat().st_size,
        "video_duration_sec": round(v_dur, 6),
        "audio_duration_sec": round(a_dur, 6),
        "av_delta_ms": av_delta_ms,
    }


def _format_youtube_timestamp(total_sec: int) -> str:
    sec = max(0, int(total_sec))
    if sec >= 3600:
        hours, rem = divmod(sec, 3600)
        minutes, seconds = divmod(rem, 60)
        return f"{hours}:{minutes:02d}:{seconds:02d}"
    minutes, seconds = divmod(sec, 60)
    return f"{minutes:02d}:{seconds:02d}"


def _format_schema_mmss(total_sec: int) -> str:
    sec = max(0, int(total_sec))
    minutes, seconds = divmod(sec, 60)
    return f"{minutes:02d}:{seconds:02d}"


def _derive_chapter_entries(visual_ir: VisualIR) -> list[dict[str, Any]]:
    if visual_ir.chapters_manifest:
        entries = sorted(
            visual_ir.chapters_manifest,
            key=lambda item: (int(item.get("start_frame", 0)), int(item.get("chapter_index", 0))),
        )
        return entries

    grouped: dict[int, int] = {}
    for scene in visual_ir.scenes:
        if scene.chapter_index not in grouped:
            grouped[scene.chapter_index] = scene.start_frame
    return [
        {"chapter_index": ch_idx, "title": f"Chapter {ch_idx}", "start_frame": start_f}
        for ch_idx, start_f in sorted(grouped.items(), key=lambda kv: (kv[1], kv[0]))
    ]


def _sync_description_chapters(description: str, chapters_block: str) -> str:
    lines = description.rstrip().splitlines()
    cleaned_lines: list[str] = []
    skipping_chapter_block = False
    for line in lines:
        stripped = line.strip()
        if stripped.lower() in ("chapters:", "chapters"):
            skipping_chapter_block = True
            continue
        if skipping_chapter_block:
            if not stripped or _CHAPTER_LINE_RE.match(stripped):
                continue
            skipping_chapter_block = False
        if _CHAPTER_LINE_RE.match(stripped):
            continue
        cleaned_lines.append(line)

    base = "\n".join(cleaned_lines).strip()
    if not base:
        return f"Chapters:\n{chapters_block.strip()}"
    return f"{base}\n\nChapters:\n{chapters_block.strip()}"


def generate_youtube_chapters(
    visual_ir: VisualIR,
    out_txt_path: Path | str,
    packaging: PackagingKit | None = None,
) -> tuple[list[YouTubeChapterMark], str, PackagingKit | None]:
    """Generate quantized YouTube chapters.txt and optionally update PackagingKit."""
    entries = _derive_chapter_entries(visual_ir)
    if not entries:
        raise MasteringError("Cannot generate YouTube chapters from empty VisualIR")

    fps = float(visual_ir.config.fps or TARGET_FPS)
    marks: list[YouTubeChapterMark] = []
    txt_lines: list[str] = []
    prev_sec = -1

    for idx, entry in enumerate(entries):
        raw_title = str(entry.get("title") or f"Chapter {entry.get('chapter_index', idx + 1)}").strip()
        title = (raw_title or f"Chapter {idx + 1}")[:100]
        if idx == 0:
            start_sec = 0
        else:
            start_sec = max(prev_sec + 1, int(round(int(entry.get("start_frame", 0)) / fps)))
        prev_sec = start_sec

        display_ts = _format_youtube_timestamp(start_sec)
        txt_lines.append(f"{display_ts} {title}")
        marks.append(
            YouTubeChapterMark(
                timestamp_mmss=_format_schema_mmss(start_sec),
                start_sec=start_sec,
                title=title,
            )
        )

    chapters_text = "\n".join(txt_lines) + "\n"
    dest_txt = Path(out_txt_path)
    _atomic_write_bytes(dest_txt, chapters_text.encode("utf-8"))

    updated_packaging: PackagingKit | None = None
    if packaging is not None:
        synced_desc = _sync_description_chapters(packaging.youtube_description, chapters_text)
        payload = packaging.model_dump(mode="python")
        payload["youtube_chapters"] = [m.model_dump(mode="python") for m in marks]
        payload["youtube_description"] = synced_desc
        updated_packaging = PackagingKit.model_validate(payload)

    return marks, chapters_text, updated_packaging


def _load_chapters_file(path: Path) -> list[ChapterScript]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw["chapters"] if isinstance(raw, dict) and "chapters" in raw else raw
    if isinstance(items, dict):
        items = [items]
    return [ChapterScript.model_validate(item) for item in items]


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Track-B Stage 6 Broadcast Audio Mastering (-14 LUFS / -1 dBTP), "
            "Shard Concat, Faststart MP4 Muxing & YouTube Chapters"
        )
    )
    parser.add_argument(
        "--visual-ir",
        required=True,
        help="Path to frozen VisualIR JSON (visual_ir.json).",
    )
    parser.add_argument(
        "--chapters-json",
        default=None,
        help="Optional ChapterScript list JSON for sfx_cue placement.",
    )
    parser.add_argument(
        "--chapter-wavs",
        nargs="+",
        default=None,
        help="Ordered quantized 48kHz chapter WAVs (overrides chapters_manifest chapter_wav).",
    )
    parser.add_argument(
        "--music-bed",
        default=None,
        help="Optional custom music bed audio path (procedural dark drone used if omitted).",
    )
    parser.add_argument(
        "--shard-videos",
        nargs="+",
        default=None,
        help="Optional ordered rendered Remotion chapter shard MP4s to concat & mux.",
    )
    parser.add_argument(
        "--packaging-json",
        default=None,
        help="Optional PackagingKit JSON to update with exact quantized YouTube chapters.",
    )
    parser.add_argument(
        "--out-dir",
        required=True,
        help="Output directory for mastered audio, chapters.txt, and final MP4.",
    )
    parser.add_argument(
        "--strict-shard-parity",
        action="store_true",
        help="Disable normalized re-encode fallback if video shards differ in timebase/fps/codec.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    visual_ir = VisualIR.model_validate_json(
        Path(args.visual_ir).read_text(encoding="utf-8")
    )

    chapter_wavs: list[Path]
    if args.chapter_wavs:
        chapter_wavs = [Path(p) for p in args.chapter_wavs]
    else:
        chapter_wavs = [
            Path(str(entry["chapter_wav"]))
            for entry in visual_ir.chapters_manifest
            if isinstance(entry, dict) and entry.get("chapter_wav")
        ]
    if not chapter_wavs:
        sys.stderr.write(
            "[track_b.audio_master] ERROR: No chapter WAVs provided or present in visual_ir.chapters_manifest.\n"
        )
        return 2

    ffmpeg_bin, ffprobe_bin = resolve_ffmpeg_bins()

    narrator_wav = out_dir / "master_narrator.wav"
    stitch_info = stitch_master_narrator_wav(chapter_wavs, narrator_wav)

    sfx_events: list[dict[str, Any]] = []
    if args.chapters_json:
        chapters = _load_chapters_file(Path(args.chapters_json))
        sfx_events = collect_sfx_events(visual_ir, chapters, out_dir / "sfx_procedural")

    premaster_wav = out_dir / "premaster_audio.wav"
    mix_info = mix_three_layer_audio(
        narrator_wav,
        premaster_wav,
        ffmpeg_bin,
        music_bed_wav=args.music_bed,
        sfx_events=sfx_events,
        narrator_duration_sec=stitch_info["duration_sec"],
    )

    master_wav = out_dir / "master_audio.wav"
    master_m4a = out_dir / "master_audio.m4a"
    loudness_info = master_audio_two_pass_loudnorm(
        premaster_wav,
        master_wav,
        ffmpeg_bin,
        out_m4a=master_m4a,
    )

    packaging: PackagingKit | None = None
    if args.packaging_json:
        packaging = PackagingKit.model_validate_json(
            Path(args.packaging_json).read_text(encoding="utf-8")
        )
    chapters_txt = out_dir / "chapters.txt"
    marks, _, updated_pkg = generate_youtube_chapters(
        visual_ir, chapters_txt, packaging=packaging
    )
    if updated_pkg is not None:
        _atomic_write_bytes(
            out_dir / "packaging_kit.json",
            (updated_pkg.model_dump_json(indent=2) + "\n").encode("utf-8"),
        )

    mux_info: dict[str, Any] | None = None
    if args.shard_videos:
        concat_video = out_dir / "concat_video.mp4"
        concat_info = concat_video_shards(
            args.shard_videos,
            concat_video,
            ffmpeg_bin,
            ffprobe_bin,
            allow_normalize_fallback=not args.strict_shard_parity,
        )
        final_mp4 = out_dir / f"{visual_ir.episode_slug}.mp4"
        mux_info = mux_master_video(
            concat_video, master_wav, final_mp4, ffmpeg_bin, ffprobe_bin
        )
        mux_info["concat_mode"] = concat_info["mode"]

    summary = {
        "episode_slug": visual_ir.episode_slug,
        "stitch": stitch_info,
        "sfx_events": len(sfx_events),
        "mix_premaster": mix_info["premaster_wav"],
        "loudness": loudness_info,
        "chapters_txt": str(chapters_txt),
        "chapter_count": len(marks),
        "final_mux": mux_info,
    }
    sys.stdout.write(json.dumps(summary, indent=2, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "DEFAULT_AMBIENT_PEAK_DBFS",
    "DEFAULT_AMBIENT_VOLUME",
    "DEFAULT_SFX_PEAK_DBFS",
    "DEFAULT_SFX_VOLUME",
    "LOUDNESS_MAX_LUFS",
    "LOUDNESS_MIN_LUFS",
    "MAX_AV_SYNC_DELTA_MS",
    "MAX_TRUE_PEAK_DBTP",
    "MasteringError",
    "NORMALIZED_VIDEO_TIMESCALE",
    "PROCEDURAL_SFX_CUES",
    "TARGET_LRA",
    "TARGET_LUFS",
    "TARGET_TP_DB",
    "build_mix_filter_complex",
    "collect_sfx_events",
    "concat_video_shards",
    "generate_ambient_bed_wav",
    "generate_micro_sfx_wav",
    "generate_youtube_chapters",
    "main",
    "master_audio_two_pass_loudnorm",
    "measure_ebur128_wav",
    "mix_three_layer_audio",
    "mux_master_video",
    "parse_loudnorm_json",
    "probe_video_stream",
    "resolve_ffmpeg_bins",
    "stitch_master_narrator_wav",
    "verify_loudness_metrics",
]
