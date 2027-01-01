#!/usr/bin/env python3
"""
Athar Studio Broadcast Cinema SFX Generator (`scripts/ensure_sfx_library.py`).

Deterministically synthesizes 4 zero-clipping 48kHz stereo 16-bit PCM WAV stems in
`public/assets/sfx/` using pure Python `numpy` + stdlib `wave` (< 1s execution,
peak normalized <= 0.72 / ~-3 dBFS):
  - `cinema_sub_boom.wav`      (~1.20s, warm 48Hz -> 32Hz sub-bass drop + soft transient)
  - `cinema_whoosh.wav`        (~0.38s, smooth stereo bandpass-swept pink-noise air whoosh)
  - `cinema_riser.wav`         (~1.80s, smooth upward-filtering dark harmonic swell)
  - `cinema_pen_highlight.wav` (~0.45s, subtle realistic marker/paper stroke texture)
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Callable, Dict
import wave

import numpy as np

SAMPLE_RATE = 48000
MAX_PEAK_LINEAR = 0.72  # ~ -2.85 dBFS broadcast-clean headroom


def _pink_noise(rng: np.random.Generator, n_samples: int) -> np.ndarray:
    """Fast FFT-shaped 1/f pink noise normalized to unit std."""
    white = rng.standard_normal(n_samples).astype(np.float64)
    spec = np.fft.rfft(white)
    freqs = np.fft.rfftfreq(n_samples, d=1.0 / SAMPLE_RATE)
    scale = 1.0 / np.sqrt(np.maximum(freqs, 24.0))
    scale[0] = 0.0
    pink = np.fft.irfft(spec * scale, n=n_samples)
    std = float(np.std(pink))
    return (pink / std) if std > 1e-9 else pink


def _time_varying_bandpass_stereo(
    sig_l: np.ndarray,
    sig_r: np.ndarray,
    fc_start: float,
    fc_end: float,
    q: float = 1.6,
) -> np.ndarray:
    """Two-pole Chamberlin-style state-variable bandpass sweep (pure NumPy, smooth zero-zipper)."""
    n = len(sig_l)
    out = np.zeros((n, 2), dtype=np.float64)
    freqs = np.geomspace(max(40.0, fc_start), max(40.0, fc_end), n)
    f_arr = np.clip(2.0 * np.sin(np.pi * freqs / SAMPLE_RATE), 0.002, 0.95)
    damp = 1.0 / max(0.5, float(q))

    for ch, src in ((0, sig_l), (1, sig_r)):
        low = 0.0
        band = 0.0
        dst = out[:, ch]
        for i in range(n):
            f = float(f_arr[i])
            low += f * band
            high = float(src[i]) - low - damp * band
            band += f * high
            dst[i] = band
    return out


def _normalize_and_write_stereo_wav(
    out_path: Path,
    stereo: np.ndarray,
    *,
    target_peak: float = 0.68,
    fade_in_sec: float = 0.005,
    fade_out_sec: float = 0.018,
) -> int:
    arr = np.nan_to_num(np.asarray(stereo, dtype=np.float64), nan=0.0, posinf=0.0, neginf=0.0)
    if arr.ndim == 1:
        arr = np.column_stack([arr, arr])
    n = arr.shape[0]
    fi = min(n // 2, max(1, int(round(fade_in_sec * SAMPLE_RATE))))
    fo = min(n // 2, max(1, int(round(fade_out_sec * SAMPLE_RATE))))
    if fi > 1:
        arr[:fi] *= (0.5 - 0.5 * np.cos(np.linspace(0.0, np.pi, fi)))[:, None]
    if fo > 1:
        arr[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]

    peak = float(np.max(np.abs(arr)))
    safe_target = min(MAX_PEAK_LINEAR, float(target_peak))
    if peak > 1e-9:
        arr = arr * (safe_target / peak)
    arr = np.clip(arr, -MAX_PEAK_LINEAR, MAX_PEAK_LINEAR)

    pcm = np.round(arr * 32767.0).astype("<i2")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm.tobytes())
    return out_path.stat().st_size


def gen_cinema_sub_boom(out_path: Path) -> int:
    """~1.20s warm 48Hz -> 32Hz sub-bass drop with soft analog transient & subtle stereo width."""
    dur = 1.20
    n = int(round(dur * SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    # Instantaneous frequency sweeping exponentially 48Hz -> 32Hz
    k = 3.6
    phase = 2.0 * np.pi * (32.0 * t + (16.0 / k) * (1.0 - np.exp(-k * t)))
    sub_env = (1.0 - np.exp(-t * 90.0)) * np.exp(-t * 2.55)
    sub = np.sin(phase) * sub_env
    # Warm 2nd harmonic body for phone speaker audibility
    warm = np.sin(phase * 2.0 + 0.2) * 0.22 * np.exp(-t * 5.2)
    # Soft felt-hammer transient
    transient = np.sin(2.0 * np.pi * 88.0 * t) * np.exp(-t * 36.0) * 0.28
    mono = sub + warm + transient
    # Gentle stereo shimmer on upper warmth only (keep sub 100% mono-phase-safe!)
    rng = np.random.default_rng(20270101)
    air_l = _pink_noise(rng, n) * np.exp(-t * 9.0) * 0.04
    air_r = _pink_noise(rng, n) * np.exp(-t * 9.0) * 0.04
    stereo = np.column_stack([mono + air_l, mono + air_r])
    return _normalize_and_write_stereo_wav(out_path, stereo, target_peak=0.70, fade_in_sec=0.004, fade_out_sec=0.06)


def gen_cinema_whoosh(out_path: Path) -> int:
    """~0.38s smooth stereo bandpass-swept pink-noise air whoosh."""
    dur = 0.38
    n = int(round(dur * SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    norm = t / dur
    rng = np.random.default_rng(20270102)
    pink_l = _pink_noise(rng, n)
    pink_r = _pink_noise(rng, n)
    swept = _time_varying_bandpass_stereo(pink_l, pink_r, fc_start=180.0, fc_end=2100.0, q=1.35)
    env = (np.sin(np.pi * np.clip(norm, 0.0, 1.0)) ** 1.65)
    # Subtle left-to-right stereo motion
    pan_l = np.sqrt(1.0 - 0.55 * norm)
    pan_r = np.sqrt(0.45 + 0.55 * norm)
    body = np.sin(2.0 * np.pi * (82.0 + 70.0 * norm) * t) * 0.14 * env
    stereo = np.column_stack([
        (swept[:, 0] * 0.95 + body) * env * pan_l,
        (swept[:, 1] * 0.95 + body) * env * pan_r,
    ])
    return _normalize_and_write_stereo_wav(out_path, stereo, target_peak=0.66, fade_in_sec=0.012, fade_out_sec=0.025)


def gen_cinema_riser(out_path: Path) -> int:
    """~1.80s smooth upward-filtering dark harmonic swell ending crisply before Silence Drop."""
    dur = 1.80
    n = int(round(dur * SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    norm = t / dur
    rng = np.random.default_rng(20270103)
    pink_l = _pink_noise(rng, n)
    pink_r = _pink_noise(rng, n)
    air = _time_varying_bandpass_stereo(pink_l, pink_r, fc_start=140.0, fc_end=2800.0, q=2.1)
    # Dark detuned fifth harmonic glide
    freq_root = 72.0 + 118.0 * (norm ** 1.7)
    phase_l = 2.0 * np.pi * np.cumsum(freq_root) / SAMPLE_RATE
    phase_r = 2.0 * np.pi * np.cumsum(freq_root * 1.006) / SAMPLE_RATE
    phase_5 = 2.0 * np.pi * np.cumsum(freq_root * 1.498) / SAMPLE_RATE
    harm_l = 0.36 * np.sin(phase_l) + 0.22 * np.sin(phase_5 + 0.3)
    harm_r = 0.36 * np.sin(phase_r) + 0.22 * np.sin(phase_5 - 0.3)
    swell = (norm ** 2.1)
    stereo = np.column_stack([
        (air[:, 0] * 0.52 + harm_l) * swell,
        (air[:, 1] * 0.52 + harm_r) * swell,
    ])
    return _normalize_and_write_stereo_wav(out_path, stereo, target_peak=0.68, fade_in_sec=0.04, fade_out_sec=0.022)


def gen_cinema_pen_highlight(out_path: Path) -> int:
    """~0.45s subtle realistic felt-tip marker / paper stroke texture."""
    dur = 0.45
    n = int(round(dur * SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / SAMPLE_RATE
    norm = t / dur
    rng = np.random.default_rng(20270104)
    pink_l = _pink_noise(rng, n)
    pink_r = _pink_noise(rng, n)
    felt = _time_varying_bandpass_stereo(pink_l, pink_r, fc_start=1150.0, fc_end=2450.0, q=1.8)
    # Organic hand-stroke pressure modulation across paper grain
    stroke_env = (
        np.sin(np.pi * np.clip(norm, 0.0, 1.0)) ** 0.72
        * (0.76 + 0.24 * np.sin(2.0 * np.pi * 13.0 * t + 0.4))
    )
    paper_body = _time_varying_bandpass_stereo(
        rng.standard_normal(n), rng.standard_normal(n), fc_start=480.0, fc_end=820.0, q=1.1
    ) * 0.25
    stereo = (felt * 0.85 + paper_body) * stroke_env[:, None]
    # Gentle RTL -> LTR stereo image width
    pan_l = np.sqrt(0.38 + 0.55 * norm)
    pan_r = np.sqrt(0.93 - 0.55 * norm)
    stereo[:, 0] *= pan_l
    stereo[:, 1] *= pan_r
    return _normalize_and_write_stereo_wav(out_path, stereo, target_peak=0.62, fade_in_sec=0.012, fade_out_sec=0.032)


CINEMA_SFX_GENERATORS: Dict[str, Callable[[Path], int]] = {
    "cinema_sub_boom.wav": gen_cinema_sub_boom,
    "cinema_whoosh.wav": gen_cinema_whoosh,
    "cinema_riser.wav": gen_cinema_riser,
    "cinema_pen_highlight.wav": gen_cinema_pen_highlight,
}


def ensure_cinema_sfx_library(out_dir: Path | str = "public/assets/sfx", *, force: bool = False) -> Dict[str, int]:
    target = Path(out_dir)
    target.mkdir(parents=True, exist_ok=True)
    sizes: Dict[str, int] = {}
    for name, fn in CINEMA_SFX_GENERATORS.items():
        wav_path = target / name
        if force or not wav_path.is_file() or wav_path.stat().st_size < 1024:
            sizes[name] = fn(wav_path)
            print(f"[cinema-sfx] Generated {wav_path} ({sizes[name]} bytes, 48kHz stereo)", flush=True)
        else:
            sizes[name] = wav_path.stat().st_size
    return sizes


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate broadcast-clean 48kHz stereo cinema SFX stems")
    parser.add_argument("--out-dir", default="public/assets/sfx", help="Output directory (default: public/assets/sfx)")
    parser.add_argument("--force", action="store_true", help="Regenerate even if files exist")
    args = parser.parse_args()
    sizes = ensure_cinema_sfx_library(Path(args.out_dir), force=bool(args.force))
    print(f"[cinema-sfx] Ready: {len(sizes)} stems in {args.out_dir}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
