#!/usr/bin/env python3
"""
Athar Studio Zero-Dependency Procedural Sound Design Suite (44.1kHz 16-bit Mono WAV):
Generates studio-tuned documentary SFX in `public/sfx/` using Python stdlib only
(`wave`, `struct`, `math`, `random`), automatically skipping healthy existing files
unless `--force` is passed.
"""

import argparse
import math
import random
import struct
import wave
from pathlib import Path
from typing import Callable, Dict, List


SAMPLE_RATE = 44100


class WarmNoiseFilter:
    """Two-stage lowpass / bandpass smoother to turn raw noise into warm organic air/paper texture."""

    def __init__(self, seed: int = 20261205, lp_alpha: float = 0.14, hp_alpha: float = 0.96):
        self.rng = random.Random(seed)
        self.lp_alpha = lp_alpha
        self.hp_alpha = hp_alpha
        self.lp1 = 0.0
        self.lp2 = 0.0
        self.hp_prev_in = 0.0
        self.hp_prev_out = 0.0

    def next_lowpass(self) -> float:
        white = self.rng.uniform(-1.0, 1.0)
        self.lp1 += self.lp_alpha * (white - self.lp1)
        self.lp2 += self.lp_alpha * (self.lp1 - self.lp2)
        return self.lp2 * 2.4

    def next_bandpass(self) -> float:
        lp = self.next_lowpass()
        out = self.hp_alpha * (self.hp_prev_out + lp - self.hp_prev_in)
        self.hp_prev_in = lp
        self.hp_prev_out = out
        return out


def _cosine_edge(t: float, duration: float, attack_sec: float = 0.006, release_sec: float = 0.03) -> float:
    env = 1.0
    if attack_sec > 0.0 and t < attack_sec:
        env *= 0.5 - 0.5 * math.cos(math.pi * (t / attack_sec))
    rem = duration - t
    if release_sec > 0.0 and rem < release_sec:
        env *= 0.5 - 0.5 * math.cos(math.pi * (max(0.0, rem) / release_sec))
    return max(0.0, min(1.0, env))


def _write_normalized_wav(out_path: Path, duration_sec: float, sample_fn: Callable[[float], float], target_peak: float = 0.88) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    n_samples = max(1, int(round(duration_sec * SAMPLE_RATE)))
    raw_samples: List[float] = []
    peak = 0.0

    for i in range(n_samples):
        t = i / SAMPLE_RATE
        val = sample_fn(t) * _cosine_edge(t, duration_sec)
        raw_samples.append(val)
        aval = abs(val)
        if aval > peak:
            peak = aval

    gain = (target_peak / peak) if peak > 1e-6 else 1.0
    gain = min(gain, 4.0)

    pcm = bytearray()
    for val in raw_samples:
        clamped = max(-0.96, min(0.96, val * gain))
        pcm.extend(struct.pack("<h", int(round(clamped * 32767.0))))

    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))

    return out_path.stat().st_size


def gen_athar_stamp(out_path: Path) -> int:
    rng = random.Random(20261203)

    def sample(t: float) -> float:
        thud_freq = 40.0 + 56.0 * math.exp(-t * 28.0)
        thud = math.sin(2.0 * math.pi * thud_freq * t) * math.exp(-t * 14.0) * 0.72
        snap_env = math.exp(-t * 36.0)
        metallic = (
            math.sin(2.0 * math.pi * 1760.0 * t) * 0.22
            + math.sin(2.0 * math.pi * 2940.0 * t) * 0.14
        ) * snap_env
        paper_burst = rng.uniform(-1.0, 1.0) * math.exp(-t * 48.0) * 0.20
        return thud + metallic + paper_burst

    return _write_normalized_wav(out_path, 0.40, sample, target_peak=0.88)


def gen_bass_impact(out_path: Path) -> int:
    # Phase-integrated pitch drop (78Hz -> 31Hz) + warm 2nd harmonic body
    def sample(t: float) -> float:
        phase = 2.0 * math.pi * (31.0 * t + (47.0 / 11.5) * (1.0 - math.exp(-t * 11.5)))
        sub = math.sin(phase) * math.exp(-t * 2.85)
        body = math.sin(phase * 2.0 + 0.35) * 0.22 * math.exp(-t * 6.2)
        click = math.sin(2.0 * math.pi * 115.0 * t) * math.exp(-t * 55.0) * 0.18
        return sub + body + click

    return _write_normalized_wav(out_path, 0.95, sample, target_peak=0.88)


def gen_brush_slash(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41101, lp_alpha=0.22, hp_alpha=0.92)

    def sample(t: float) -> float:
        dur = 0.34
        norm = t / dur
        sweep_env = (math.sin(math.pi * min(1.0, norm)) ** 1.4) * math.exp(-t * 4.2)
        bristle = flt.next_bandpass() * 0.95
        velvet_tone = math.sin(2.0 * math.pi * (320.0 + 260.0 * norm) * t) * 0.16
        return (bristle + velvet_tone) * sweep_env

    return _write_normalized_wav(out_path, 0.34, sample, target_peak=0.80)


def gen_whip_whoosh(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41102, lp_alpha=0.11, hp_alpha=0.95)

    def sample(t: float) -> float:
        dur = 0.28
        norm = min(1.0, t / dur)
        bell = math.sin(math.pi * norm) ** 1.8
        air = flt.next_bandpass()
        sub_air = math.sin(2.0 * math.pi * (95.0 + 85.0 * math.sin(math.pi * norm)) * t) * 0.18
        return (air * 0.9 + sub_air) * bell

    return _write_normalized_wav(out_path, 0.28, sample, target_peak=0.78)


def gen_light_flare(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41103, lp_alpha=0.09, hp_alpha=0.97)

    def sample(t: float) -> float:
        dur = 0.48
        norm = min(1.0, t / dur)
        swell = (math.sin(math.pi * norm) ** 1.5) * math.exp(-t * 1.4)
        shimmer = (
            0.48 * math.sin(2.0 * math.pi * 293.66 * t)
            + 0.34 * math.sin(2.0 * math.pi * 440.00 * t + 0.4)
            + 0.22 * math.sin(2.0 * math.pi * 587.33 * t + 0.9)
        )
        warm_air = flt.next_lowpass() * 0.28
        return (shimmer + warm_air) * swell

    return _write_normalized_wav(out_path, 0.48, sample, target_peak=0.74)


def gen_paper_rip(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41104, lp_alpha=0.28, hp_alpha=0.88)

    def sample(t: float) -> float:
        # Three rapid fiber micro-bursts mimicking crisp torn paper
        env = (
            math.exp(-t * 9.5) * (0.45 + 0.55 * abs(math.sin(t * 72.0)))
            + 0.35 * math.exp(-((t - 0.11) / 0.045) ** 2)
        )
        return flt.next_bandpass() * env

    return _write_normalized_wav(out_path, 0.36, sample, target_peak=0.82)


def gen_punch_thud(out_path: Path) -> int:
    def sample(t: float) -> float:
        phase = 2.0 * math.pi * (46.0 * t + (74.0 / 26.0) * (1.0 - math.exp(-t * 26.0)))
        low = math.sin(phase) * math.exp(-t * 15.0) * 0.85
        punch = math.sin(2.0 * math.pi * 140.0 * t) * math.exp(-t * 38.0) * 0.30
        return low + punch

    return _write_normalized_wav(out_path, 0.24, sample, target_peak=0.84)


def gen_ink_scratch(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41105, lp_alpha=0.24, hp_alpha=0.86)

    def sample(t: float) -> float:
        tap1 = math.exp(-max(0.0, t - 0.008) * 85.0) * (
            0.55 * math.sin(2.0 * math.pi * 1050.0 * t) + 0.45 * flt.next_bandpass()
        ) if t >= 0.008 else 0.0
        tap2 = math.exp(-max(0.0, t - 0.078) * 95.0) * (
            0.45 * math.sin(2.0 * math.pi * 1280.0 * t) + 0.55 * flt.next_bandpass()
        ) * 0.7 if t >= 0.078 else 0.0
        return tap1 + tap2

    return _write_normalized_wav(out_path, 0.20, sample, target_peak=0.76)


def gen_highlighter_sweep(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41106, lp_alpha=0.18, hp_alpha=0.91)

    def sample(t: float) -> float:
        dur = 0.28
        env = math.sin(math.pi * min(1.0, t / dur)) * math.exp(-t * 3.4)
        felt = flt.next_bandpass() * 0.72 + math.sin(2.0 * math.pi * 540.0 * t) * 0.14
        return felt * env

    return _write_normalized_wav(out_path, 0.28, sample, target_peak=0.74)


def gen_stat_tick(out_path: Path) -> int:
    def sample(t: float) -> float:
        if t < 0.004:
            return 0.0
        dt = t - 0.004
        return math.exp(-dt * 88.0) * (
            0.65 * math.sin(2.0 * math.pi * 1380.0 * dt)
            + 0.35 * math.sin(2.0 * math.pi * 2120.0 * dt)
        )

    return _write_normalized_wav(out_path, 0.12, sample, target_peak=0.76)


def gen_dossier_flip(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41107, lp_alpha=0.15, hp_alpha=0.93)

    def sample(t: float) -> float:
        p1 = math.exp(-((t - 0.07) / 0.04) ** 2)
        p2 = math.exp(-((t - 0.18) / 0.055) ** 2) * 0.75
        return flt.next_bandpass() * (p1 + p2)

    return _write_normalized_wav(out_path, 0.32, sample, target_peak=0.78)


def gen_chime_revelation(out_path: Path) -> int:
    def sample(t: float) -> float:
        attack = min(1.0, t / 0.018)
        f1 = math.sin(2.0 * math.pi * 293.66 * t) * 0.50 * math.exp(-t * 1.9)
        f2 = math.sin(2.0 * math.pi * 440.00 * t + 0.2) * 0.32 * math.exp(-t * 2.5)
        f3 = math.sin(2.0 * math.pi * 587.33 * t + 0.5) * 0.16 * math.exp(-t * 3.4)
        return (f1 + f2 + f3) * attack

    return _write_normalized_wav(out_path, 1.40, sample, target_peak=0.76)


def gen_riser_tension(out_path: Path) -> int:
    flt = WarmNoiseFilter(seed=41108, lp_alpha=0.13, hp_alpha=0.94)

    def sample(t: float) -> float:
        dur = 1.20
        norm = min(1.0, t / dur)
        swell = norm ** 2.4
        air = flt.next_bandpass() * 0.75
        tone = math.sin(2.0 * math.pi * (110.0 + 130.0 * norm) * t) * 0.22
        return (air + tone) * swell

    return _write_normalized_wav(out_path, 1.20, sample, target_peak=0.75)


def gen_dark_ambient_bed(out_path: Path) -> int:
    """
    Seamless 24.0s ultra-dark hypnotic documentary ambient drone (`public/sfx/dark_ambient_bed.wav`):
    Warm filtered low fifth/sub-pad around 65Hz / 98Hz / 130Hz with exact integer-cycle
    slow breathing modulation and circularly wrapped warm room air — zero melody, zero loop click.
    """
    duration_sec = 24.0
    n_samples = int(round(duration_sec * SAMPLE_RATE))

    # Circularly wrapped ultra-warm lowpassed room air (< 170Hz)
    rng = random.Random(20261205)
    white = [rng.uniform(-1.0, 1.0) for _ in range(n_samples)]
    lp1 = 0.0
    lp2 = 0.0
    alpha = 0.022
    air_buf = [0.0] * n_samples
    for _pass in range(2):
        for i in range(n_samples):
            lp1 += alpha * (white[i] - lp1)
            lp2 += alpha * (lp1 - lp2)
            air_buf[i] = lp2

    # Exact integer cycles over 24.0s -> phase-continuous loop at t=0 and t=24.0s
    # 1570/24=65.42Hz (C2), 2352/24=98.00Hz (G2 fifth), 3140/24=130.83Hz (C3 octave)
    voices = [
        (1570, 0.38, 1, 0.2),   # ~65.4 Hz sub foundation
        (1571, 0.16, 2, 1.1),   # ~65.5 Hz slow beating warmth
        (2352, 0.28, 3, 0.7),   # 98.0 Hz dark fifth
        (2353, 0.12, 2, 2.3),   # ~98.04 Hz slow beating fifth
        (3140, 0.19, 4, 1.4),   # ~130.8 Hz low octave pad
        (3139, 0.09, 3, 2.9),   # ~130.79 Hz gentle halo
        (4704, 0.04, 5, 0.5),   # ~196.0 Hz faint warm upper-fifth breath
    ]

    raw_samples = [0.0] * n_samples
    peak = 0.0
    two_pi = 2.0 * math.pi
    for i in range(n_samples):
        prog = i / float(n_samples)
        macro = 0.88 + 0.12 * math.sin(two_pi * 2.0 * prog + 0.3)
        val = air_buf[i] * 0.24
        for cycles, gain, lfo_cycles, ph in voices:
            lfo = 0.78 + 0.22 * math.sin(two_pi * lfo_cycles * prog + ph)
            osc = math.sin(two_pi * cycles * prog + ph)
            val += osc * gain * lfo
        val *= macro
        raw_samples[i] = val
        aval = abs(val)
        if aval > peak:
            peak = aval

    target_peak = 0.42
    gain = min(2.0, target_peak / peak) if peak > 1e-6 else 1.0
    pcm = bytearray()
    for val in raw_samples:
        clamped = max(-0.96, min(0.96, val * gain))
        pcm.extend(struct.pack("<h", int(round(clamped * 32767.0))))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(bytes(pcm))

    return out_path.stat().st_size


SFX_GENERATORS: Dict[str, Callable[[Path], int]] = {
    "athar_stamp.wav": gen_athar_stamp,
    "bass_impact.wav": gen_bass_impact,
    "brush_slash.wav": gen_brush_slash,
    "whip_whoosh.wav": gen_whip_whoosh,
    "light_flare.wav": gen_light_flare,
    "paper_rip.wav": gen_paper_rip,
    "punch_thud.wav": gen_punch_thud,
    "ink_scratch.wav": gen_ink_scratch,
    "highlighter_sweep.wav": gen_highlighter_sweep,
    "stat_tick.wav": gen_stat_tick,
    "dossier_flip.wav": gen_dossier_flip,
    "chime_revelation.wav": gen_chime_revelation,
    "riser_tension.wav": gen_riser_tension,
    "dark_ambient_bed.wav": gen_dark_ambient_bed,
}


def ensure_sfx_suite(sfx_dir: Path, force: bool = False) -> Dict[str, int]:
    sfx_dir.mkdir(parents=True, exist_ok=True)
    sizes: Dict[str, int] = {}
    for filename, fn in SFX_GENERATORS.items():
        out_path = sfx_dir / filename
        if force or not out_path.is_file() or out_path.stat().st_size < 512:
            size = fn(out_path)
            print(f"[sfx-suite] Synthesized {filename} ({size} bytes, 44.1kHz WAV)", flush=True)
        else:
            size = out_path.stat().st_size
        sizes[filename] = size
    return sizes


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Athar Studio 44.1kHz WAV sound design suite")
    parser.add_argument("--out-dir", default="public/sfx", help="Output SFX directory (default: public/sfx)")
    parser.add_argument("--force", action="store_true", help="Regenerate all WAV files even if present")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    sizes = ensure_sfx_suite(out_dir, force=args.force)
    print(f"[sfx-suite] All {len(sizes)} studio WAV SFX files ready in {out_dir}", flush=True)


if __name__ == "__main__":
    main()
