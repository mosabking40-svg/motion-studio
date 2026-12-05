#!/usr/bin/env python3
"""
Zero-dependency synthesizer for `public/sfx/athar_stamp.wav` (0.40s Pavlovian Signature Stamp).
Delegates to `generate_sfx_suite.py` when present so all studio WAV cues share one source of truth.
"""

from pathlib import Path

from generate_sfx_suite import gen_athar_stamp


def generate_athar_stamp_wav(out_path: Path) -> None:
    gen_athar_stamp(out_path)


if __name__ == "__main__":
    dest = Path("public") / "sfx" / "athar_stamp.wav"
    generate_athar_stamp_wav(dest)
    print(f"[athar-stamp] Generated {dest} ({dest.stat().st_size} bytes)")
