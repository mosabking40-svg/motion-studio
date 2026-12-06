"""Stage 3 PCM WAV utilities and Zero-Cumulative-Drift 30fps frame quantizer.

Pure Python stdlib implementation (+ track_b.schemas and track_b.cache) guaranteeing:
- Exact 48kHz 16-bit signed mono PCM WAV formatting (1,600 samples per 30fps frame)
- Tail-buffer preservation (>= 120ms, default 160ms) to avoid final-consonant clipping
- Anti-metronomic PCM silence injection quantized upward to exact frame boundaries
- Exact chapter stitching with 0.0ms cumulative drift
- 30Hz per-frame normalized RMS amplitude envelope extraction
"""

from __future__ import annotations

import array
from fractions import Fraction
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import wave

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import sha256_file
from track_b.schemas import (
    QuantizedChapterTimeline,
    QuantizedSceneTiming,
    WordTimestamp,
)

TARGET_SAMPLE_RATE: int = 48000
TARGET_CHANNELS: int = 1
TARGET_SAMPLE_WIDTH: int = 2
TARGET_FPS: int = 30
SAMPLES_PER_FRAME: int = 1600
DEFAULT_TAIL_BUFFER_MS: int = 160
MIN_TAIL_BUFFER_MS: int = 120
MIN_PAUSE_AFTER_MS: int = 200
_CLICK_FADE_SAMPLES: int = 240  # 5ms at 48kHz

assert TARGET_SAMPLE_RATE // TARGET_FPS == SAMPLES_PER_FRAME
assert TARGET_SAMPLE_RATE % TARGET_FPS == 0


def read_pcm16_mono_wav(path: Path | str) -> tuple[array.array, int]:
    """Read a 16-bit signed PCM WAV (mono or stereo averaged) and return (samples, sample_rate)."""
    wav_path = Path(path)
    if not wav_path.is_file():
        raise ValueError(f"WAV file does not exist: {wav_path}")
    if wav_path.stat().st_size == 0:
        raise ValueError(f"WAV file is empty (0 bytes): {wav_path}")

    try:
        with wave.open(str(wav_path), "rb") as wf:
            nchannels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            framerate = wf.getframerate()
            nframes = wf.getnframes()
            comptype = wf.getcomptype()
            raw_bytes = wf.readframes(nframes)
    except (wave.Error, EOFError, OSError) as exc:
        raise ValueError(f"Corrupted or unreadable WAV file {wav_path}: {exc}") from exc

    if comptype != "NONE":
        raise ValueError(f"Unsupported compressed WAV codec {comptype!r} in {wav_path}")
    if sampwidth != TARGET_SAMPLE_WIDTH:
        raise ValueError(
            f"Expected 16-bit PCM WAV (sampwidth=2), got {sampwidth * 8}-bit in {wav_path}"
        )
    if nchannels not in (1, 2):
        raise ValueError(f"Expected mono or stereo WAV, got {nchannels} channels in {wav_path}")
    if framerate <= 0:
        raise ValueError(f"Invalid WAV sample rate {framerate} in {wav_path}")
    if nframes <= 0:
        raise ValueError(f"WAV file contains 0 audio frames: {wav_path}")

    expected_bytes = nframes * nchannels * TARGET_SAMPLE_WIDTH
    if len(raw_bytes) != expected_bytes:
        raise ValueError(
            f"Truncated WAV data in {wav_path}: expected {expected_bytes} bytes, got {len(raw_bytes)}"
        )

    samples = array.array("h")
    samples.frombytes(raw_bytes)
    if sys.byteorder != "little":
        samples.byteswap()

    if nchannels == 2:
        mono = array.array(
            "h",
            ((left + right) // 2 for left, right in zip(samples[0::2], samples[1::2])),
        )
        return mono, framerate

    return samples, framerate


def write_pcm16_mono_wav(
    path: Path | str,
    samples: array.array,
    sample_rate: int = TARGET_SAMPLE_RATE,
) -> None:
    """Write 16-bit signed mono PCM WAV atomically via temp file + os.replace()."""
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")
    if len(samples) == 0:
        raise ValueError("Cannot write an empty PCM sample buffer to WAV")

    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)

    pcm = samples if isinstance(samples, array.array) and samples.typecode == "h" else array.array("h", samples)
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
                wf.setnchannels(TARGET_CHANNELS)
                wf.setsampwidth(TARGET_SAMPLE_WIDTH)
                wf.setframerate(int(sample_rate))
                wf.writeframes(raw_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _resample_linear_pcm16(
    samples: array.array, src_rate: int, dst_rate: int = TARGET_SAMPLE_RATE
) -> array.array:
    """Resample 16-bit mono PCM samples using exact ratio linear interpolation."""
    if src_rate == dst_rate:
        return array.array("h", samples)
    n_in = len(samples)
    if n_in == 0:
        raise ValueError("Cannot resample empty PCM buffer")
    n_out = max(1, int(round(n_in * dst_rate / float(src_rate))))
    if n_in == 1:
        return array.array("h", [samples[0]] * n_out)

    ratio = src_rate / float(dst_rate)
    out = array.array("h")
    max_idx = n_in - 1
    for out_idx in range(n_out):
        pos = out_idx * ratio
        if pos >= max_idx:
            out.append(samples[max_idx])
            continue
        idx0 = int(pos)
        frac = pos - idx0
        if frac == 0.0:
            out.append(samples[idx0])
        else:
            val = samples[idx0] + (samples[idx0 + 1] - samples[idx0]) * frac
            clamped = max(-32768, min(32767, int(round(val))))
            out.append(clamped)
    return out


def convert_audio_to_pcm48k_wav(
    src_path: Path | str,
    dst_path: Path | str,
    ffmpeg_bin: str | None = None,
) -> Path:
    """Convert arbitrary WAV/MP3 audio into 48kHz 16-bit mono PCM WAV."""
    src = Path(src_path)
    dst = Path(dst_path)
    if not src.is_file() or src.stat().st_size == 0:
        raise ValueError(f"Source audio file missing or empty: {src}")

    dst.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_exec = ffmpeg_bin if ffmpeg_bin is not None else shutil.which("ffmpeg")

    if ffmpeg_exec:
        fd, tmp_name = tempfile.mkstemp(
            prefix=f".{dst.name}.", suffix=".wav", dir=str(dst.parent)
        )
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            cmd = [
                ffmpeg_exec,
                "-y",
                "-v",
                "error",
                "-i",
                str(src),
                "-ar",
                str(TARGET_SAMPLE_RATE),
                "-ac",
                str(TARGET_CHANNELS),
                "-c:a",
                "pcm_s16le",
                str(tmp_path),
            ]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                stderr = (proc.stderr or "").strip()
                raise RuntimeError(
                    f"ffmpeg failed converting {src} -> 48kHz PCM WAV (code {proc.returncode}): {stderr}"
                )
            # Validate output format before replacing destination
            _, out_rate = read_pcm16_mono_wav(tmp_path)
            if out_rate != TARGET_SAMPLE_RATE:
                raise RuntimeError(
                    f"ffmpeg output had sample rate {out_rate}, expected {TARGET_SAMPLE_RATE}"
                )
            os.replace(tmp_path, dst)
            return dst
        except BaseException:
            tmp_path.unlink(missing_ok=True)
            raise

    # Pure-Python fallback when FFmpeg is absent (supports 16-bit PCM WAV directly)
    try:
        samples, src_rate = read_pcm16_mono_wav(src)
    except ValueError as exc:
        raise RuntimeError(
            f"ffmpeg is not available on PATH and pure-Python fallback only supports "
            f"16-bit PCM WAV files ({src}): {exc}"
        ) from exc

    resampled = _resample_linear_pcm16(samples, src_rate, TARGET_SAMPLE_RATE)
    write_pcm16_mono_wav(dst, resampled, TARGET_SAMPLE_RATE)
    return dst


def trim_leading_silence_safe(
    samples: array.array,
    sample_rate: int = TARGET_SAMPLE_RATE,
    threshold: int = 350,
    keep_lead_ms: int = 20,
) -> array.array:
    """Trim excessive leading dead air while keeping breath lead and never touching trailing speech."""
    if len(samples) == 0:
        return array.array("h")
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}")
    if threshold < 0:
        raise ValueError(f"threshold must be >= 0, got {threshold}")

    first_speech_idx: int | None = None
    for idx, sample in enumerate(samples):
        if abs(sample) > threshold:
            first_speech_idx = idx
            break

    if first_speech_idx is None:
        return array.array("h", samples)

    keep_samples = max(0, int(round(keep_lead_ms * sample_rate / 1000.0)))
    trim_idx = max(0, first_speech_idx - keep_samples)
    if trim_idx == 0:
        return array.array("h", samples)
    return array.array("h", samples[trim_idx:])


def _apply_gentle_tail_fade(samples: array.array) -> array.array:
    """Apply a 5ms linear fade-out on trailing raw samples only if end is non-zero."""
    out = array.array("h", samples)
    n = len(out)
    if n == 0 or abs(out[-1]) <= 32:
        return out
    fade_len = min(_CLICK_FADE_SAMPLES, n)
    start_idx = n - fade_len
    for offset in range(fade_len):
        factor = (fade_len - 1 - offset) / float(fade_len)
        idx = start_idx + offset
        out[idx] = int(round(out[idx] * factor))
    return out


def _clamp_scene_word_timings(
    word_timings: list[WordTimestamp],
    duration_frames: int,
    max_scene_ms: float,
) -> list[WordTimestamp]:
    """Clamp and verify scene-relative word timings within [0, duration_frames]."""
    clamped: list[WordTimestamp] = []
    prev_start_ms = 0.0
    prev_start_frame = 0
    for item in word_timings:
        s_ms = max(prev_start_ms, min(float(item.start_ms), max_scene_ms))
        e_ms = max(s_ms, min(float(item.end_ms), max_scene_ms))
        s_frame = max(prev_start_frame, min(int(item.start_frame), duration_frames))
        e_frame = max(s_frame, min(int(item.end_frame), duration_frames))
        clamped.append(
            WordTimestamp(
                word=item.word,
                start_ms=round(s_ms, 3),
                end_ms=round(e_ms, 3),
                start_frame=s_frame,
                end_frame=e_frame,
            )
        )
        prev_start_ms = s_ms
        prev_start_frame = s_frame
    return clamped


def quantize_scene_audio(
    scene_id: str,
    chapter_index: int,
    raw_wav_path: Path | str,
    quantized_wav_path: Path | str,
    start_frame: int,
    pause_after_ms: int,
    word_timings: list[WordTimestamp],
    tail_buffer_ms: int = DEFAULT_TAIL_BUFFER_MS,
) -> QuantizedSceneTiming:
    """Pad raw 48kHz scene WAV with tail buffer + pause silence to exact 1,600-sample frame boundaries."""
    if tail_buffer_ms < MIN_TAIL_BUFFER_MS:
        raise ValueError(
            f"tail_buffer_ms must be >= {MIN_TAIL_BUFFER_MS}ms to prevent consonant clipping, "
            f"got {tail_buffer_ms}"
        )
    if pause_after_ms < MIN_PAUSE_AFTER_MS:
        raise ValueError(
            f"pause_after_ms must be >= {MIN_PAUSE_AFTER_MS}ms, got {pause_after_ms}"
        )
    if start_frame < 0:
        raise ValueError(f"start_frame must be >= 0, got {start_frame}")
    if chapter_index < 0:
        raise ValueError(f"chapter_index must be >= 0, got {chapter_index}")

    raw_samples_arr, sample_rate = read_pcm16_mono_wav(raw_wav_path)
    if sample_rate != TARGET_SAMPLE_RATE:
        raise ValueError(
            f"quantize_scene_audio requires {TARGET_SAMPLE_RATE}Hz PCM WAV, "
            f"got {sample_rate}Hz in {raw_wav_path}"
        )

    raw_samples = len(raw_samples_arr)
    raw_audio_ms = round((raw_samples / float(TARGET_SAMPLE_RATE)) * 1000.0, 3)

    min_samples = raw_samples + round((tail_buffer_ms + pause_after_ms) * 48.0)
    duration_frames = math.ceil(min_samples / SAMPLES_PER_FRAME)
    quantized_samples = duration_frames * SAMPLES_PER_FRAME
    absorbed_samples = quantized_samples - min_samples
    absorbed_fraction_ms = round((absorbed_samples / float(TARGET_SAMPLE_RATE)) * 1000.0, 3)

    out_samples = _apply_gentle_tail_fade(raw_samples_arr)
    silence_samples = quantized_samples - raw_samples
    if silence_samples > 0:
        silence_buf = array.array("h")
        silence_buf.frombytes(b"\x00" * (silence_samples * TARGET_SAMPLE_WIDTH))
        out_samples.extend(silence_buf)

    q_path = Path(quantized_wav_path)
    write_pcm16_mono_wav(q_path, out_samples, TARGET_SAMPLE_RATE)
    audio_sha256 = sha256_file(q_path)

    quantized_ms = (quantized_samples / float(TARGET_SAMPLE_RATE)) * 1000.0
    clamped_words = _clamp_scene_word_timings(word_timings, duration_frames, quantized_ms)

    return QuantizedSceneTiming(
        scene_id=scene_id,
        chapter_index=chapter_index,
        audio_sha256=audio_sha256,
        raw_audio_ms=raw_audio_ms,
        tail_buffer_ms=float(tail_buffer_ms),
        pause_after_ms=int(pause_after_ms),
        absorbed_fraction_ms=absorbed_fraction_ms,
        start_frame=int(start_frame),
        duration_frames=int(duration_frames),
        end_frame=int(start_frame) + int(duration_frames),
        word_timings=clamped_words,
    )


def stitch_quantized_chapter(
    chapter_index: int,
    scene_timings: list[QuantizedSceneTiming],
    scene_wav_paths: list[Path | str],
    out_chapter_wav: Path | str,
) -> QuantizedChapterTimeline:
    """Sample-accurately concatenate quantized scene WAVs and prove 0.0ms cumulative drift."""
    if not scene_timings:
        raise ValueError("Cannot stitch chapter with zero scenes")
    if len(scene_timings) != len(scene_wav_paths):
        raise ValueError(
            f"scene_timings ({len(scene_timings)}) and scene_wav_paths ({len(scene_wav_paths)}) "
            "must have equal length"
        )

    stitched = array.array("h")
    expected_total_frames = 0

    for timing, wav_path_raw in zip(scene_timings, scene_wav_paths):
        wav_path = Path(wav_path_raw)
        actual_sha = sha256_file(wav_path)
        if actual_sha != timing.audio_sha256:
            raise ValueError(
                f"Quantized WAV SHA-256 mismatch for scene {timing.scene_id!r}: "
                f"expected {timing.audio_sha256}, got {actual_sha}"
            )
        samples, sample_rate = read_pcm16_mono_wav(wav_path)
        if sample_rate != TARGET_SAMPLE_RATE:
            raise ValueError(
                f"Chapter stitch expected {TARGET_SAMPLE_RATE}Hz WAV, got {sample_rate}Hz in {wav_path}"
            )
        expected_samples = timing.duration_frames * SAMPLES_PER_FRAME
        if len(samples) != expected_samples:
            raise ValueError(
                f"Scene {timing.scene_id!r} sample count ({len(samples)}) != "
                f"duration_frames * {SAMPLES_PER_FRAME} ({expected_samples})"
            )
        stitched.extend(samples)
        expected_total_frames += timing.duration_frames

    total_stitched_samples = len(stitched)
    if total_stitched_samples != expected_total_frames * SAMPLES_PER_FRAME:
        raise AssertionError(
            f"Stitched sample count mismatch: {total_stitched_samples} != "
            f"{expected_total_frames * SAMPLES_PER_FRAME}"
        )

    out_wav = Path(out_chapter_wav)
    write_pcm16_mono_wav(out_wav, stitched, TARGET_SAMPLE_RATE)

    # Exact rational drift calculation guarantees 0.0 without IEEE-754 rounding artifacts
    drift_fraction = (
        Fraction(total_stitched_samples, TARGET_SAMPLE_RATE)
        - Fraction(expected_total_frames, TARGET_FPS)
    ) * 1000
    cumulative_drift_ms = float(abs(drift_fraction))

    return QuantizedChapterTimeline(
        chapter_index=chapter_index,
        fps=TARGET_FPS,
        cumulative_drift_ms=cumulative_drift_ms,
        scenes=scene_timings,
    )


def extract_frame_amplitude_envelope(
    wav_path: Path | str,
    fps: int = TARGET_FPS,
) -> list[float]:
    """Compute per-frame normalized RMS amplitude [0.0, 1.0] aligned to 30fps video frames."""
    if fps <= 0 or TARGET_SAMPLE_RATE % fps != 0:
        raise ValueError(
            f"fps ({fps}) must evenly divide TARGET_SAMPLE_RATE ({TARGET_SAMPLE_RATE})"
        )

    samples, sample_rate = read_pcm16_mono_wav(wav_path)
    if sample_rate != TARGET_SAMPLE_RATE:
        raise ValueError(
            f"extract_frame_amplitude_envelope expects {TARGET_SAMPLE_RATE}Hz WAV, got {sample_rate}Hz"
        )

    samples_per_frame = TARGET_SAMPLE_RATE // fps
    total_frames = len(samples) // samples_per_frame
    norm_factor = 32768.0
    envelope: list[float] = []

    for frame_idx in range(total_frames):
        start = frame_idx * samples_per_frame
        end = start + samples_per_frame
        chunk = samples[start:end]
        energy = sum(sample * sample for sample in chunk)
        rms = math.sqrt(energy / float(samples_per_frame))
        normalized = round(rms / norm_factor, 4)
        envelope.append(min(1.0, max(0.0, normalized)))

    return envelope


__all__ = [
    "DEFAULT_TAIL_BUFFER_MS",
    "MIN_PAUSE_AFTER_MS",
    "MIN_TAIL_BUFFER_MS",
    "SAMPLES_PER_FRAME",
    "TARGET_CHANNELS",
    "TARGET_FPS",
    "TARGET_SAMPLE_RATE",
    "TARGET_SAMPLE_WIDTH",
    "convert_audio_to_pcm48k_wav",
    "extract_frame_amplitude_envelope",
    "quantize_scene_audio",
    "read_pcm16_mono_wav",
    "stitch_quantized_chapter",
    "trim_leading_silence_safe",
    "write_pcm16_mono_wav",
]
