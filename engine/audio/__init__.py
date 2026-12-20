"""Athar Studio Audio Alignment & Manifest Engine (`engine.audio`)."""

from engine.audio.word_aligner import (
    WordTiming,
    align_audio_to_manifest,
    bind_motion_beat_triggers,
    compute_music_drop_sec,
    compute_spinoff_bounds,
    normalize_align_token,
    proportional_word_timings,
    transcribe_with_faster_whisper,
)

__all__ = [
    "WordTiming",
    "align_audio_to_manifest",
    "bind_motion_beat_triggers",
    "compute_music_drop_sec",
    "compute_spinoff_bounds",
    "normalize_align_token",
    "proportional_word_timings",
    "transcribe_with_faster_whisper",
]
