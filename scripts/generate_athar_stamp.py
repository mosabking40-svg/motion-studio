#!/usr/bin/env python3
"""
Zero-dependency synthesizer for `public/sfx/athar_stamp.wav` (0.40s Pavlovian Signature Stamp):
Combines a tight low-end rubber dossier stamp thud (88Hz->42Hz pitch drop)
with a crisp metallic paper snap transient (1.8kHz/3.2kHz damped chime + micro-grain).
"""

import math
import random
import struct
import wave
from pathlib import Path

SAMPLE_RATE = 44100
DURATION_SEC = 0.40


def generate_athar_stamp_wav(out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    n_samples = int(round(DURATION_SEC * SAMPLE_RATE))
    rng = random.Random(20261203)

    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)

        frames = bytearray()
        for i in range(n_samples):
            t = i / SAMPLE_RATE
            # Fast 4ms physical impact attack + clean decay to zero by 0.40s
            attack = min(1.0, t / 0.004)
            tail_fade = min(1.0, max(0.0, (DURATION_SEC - t) / 0.03))

            # Tight low-end dossier stamp thud (quick exponential pitch drop 96Hz -> 40Hz)
            thud_freq = 40.0 + 56.0 * math.exp(-t * 28.0)
            thud = math.sin(2.0 * math.pi * thud_freq * t) * math.exp(-t * 14.0) * 0.72

            # Crisp metallic seal & paper snap over the opening 70ms
            snap_env = math.exp(-t * 36.0)
            metallic = (
                math.sin(2.0 * math.pi * 1760.0 * t) * 0.22
                + math.sin(2.0 * math.pi * 2940.0 * t) * 0.14
            ) * snap_env
            paper_burst = (rng.uniform(-1.0, 1.0)) * math.exp(-t * 48.0) * 0.20

            sample = (thud + metallic + paper_burst) * attack * tail_fade * 0.92
            sample = max(-0.98, min(0.98, sample))
            frames.extend(struct.pack("<h", int(round(sample * 32767))))

        wf.writeframes(bytes(frames))


if __name__ == "__main__":
    dest = Path("public") / "sfx" / "athar_stamp.wav"
    generate_athar_stamp_wav(dest)
    print(f"[athar-stamp] Generated {dest} ({dest.stat().st_size} bytes)")
