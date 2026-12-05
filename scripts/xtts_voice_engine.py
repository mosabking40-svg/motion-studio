#!/usr/bin/env python3
"""
100% Free CPU Arabic Voice Cloning (XTTS-v2) + Word-Level Alignment (faster-whisper).

CLI:
  python scripts/xtts_voice_engine.py \
    --script src/videos/<slug>/script.json \
    --ref public/voice/voice-ref.mp3 \
    --out-audio public/assets/<slug>/voice.mp3 \
    --out-timings src/videos/<slug>/timings.json \
    --fps 30

Optional alignment-only mode (used when mastering human-voice.mp3 override):
  python scripts/xtts_voice_engine.py \
    --script src/videos/<slug>/script.json \
    --align-only public/assets/<slug>/voice.mp3 \
    --out-audio public/assets/<slug>/voice.mp3 \
    --out-timings src/videos/<slug>/timings.json \
    --fps 30
"""

import os

# Must be set before importing torch or TTS
os.environ["COQUI_TOS_AGREED"] = "1"
os.environ["TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"] = "1"

import argparse
import difflib
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


TASHKEEL_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
PUNCT_STRIP_RE = re.compile(r"""[.,،؛:!؟"'«»()\-—–…]""")
SSML_TAG_RE = re.compile(r"<[^>]+>")


def find_binary(name: str, env_key: str) -> str:
    env_val = os.environ.get(env_key, "").strip()
    if env_val and os.path.isfile(env_val):
        return env_val

    which_val = shutil.which(name)
    if which_val:
        return which_val

    repo_root = Path(__file__).resolve().parent.parent
    if name == "ffmpeg":
        candidates = [
            repo_root / "node_modules" / "ffmpeg-static" / "ffmpeg.exe",
            repo_root / "node_modules" / "ffmpeg-static" / "ffmpeg",
        ]
    else:
        candidates = list((repo_root / "node_modules" / "ffprobe-static").rglob("ffprobe*"))

    for cand in candidates:
        if cand.is_file():
            return str(cand)

    raise FileNotFoundError(f"Required binary '{name}' not found (checked {env_key}, PATH, node_modules).")


def run_cmd(cmd: List[str]) -> subprocess.CompletedProcess:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDERR:\n{proc.stderr[-1800:]}"
        )
    return proc


def probe_duration_ms(ffprobe_bin: str, audio_path: str) -> int:
    proc = run_cmd(
        [
            ffprobe_bin,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            audio_path,
        ]
    )
    sec = float(proc.stdout.strip())
    if not math.isfinite(sec) or sec <= 0:
        raise ValueError(f"Invalid audio duration for {audio_path}: {proc.stdout!r}")
    return int(round(sec * 1000))


DUPLICATE_PARTICLE_SET = {
    "و", "ف", "ب", "ك", "ل", "ال", "في", "من", "على", "الى", "عن", "ان",
    "ما", "لا", "قد", "لم", "لن", "او", "ثم", "بل", "هذا", "هذه", "التي", "الذي",
}


def strip_ssml(text: str) -> str:
    return re.sub(r"\s+", " ", SSML_TAG_RE.sub(" ", text or "")).strip()


def normalize_arabic_token(token: str) -> str:
    t = TASHKEEL_RE.sub("", token or "")
    t = re.sub(r"[أإآ]", "ا", t)
    t = t.replace("ة", "ه").replace("ى", "ي")
    t = PUNCT_STRIP_RE.sub("", t)
    return t.strip()


def sanitize_arabic_for_tts(text: str) -> str:
    """
    Sanitizes Arabic script text prior to XTTS synthesis:
    - Removes stray tatweel/detached article stubs causing stutters (e.g. 'الـ اللطف' -> 'اللطف')
    - Collapses consecutive duplicate particles (e.g. 'في في', 'من من')
    - Normalizes messy punctuation & common editorial typos
    """
    s = strip_ssml(text)
    if not s:
        return ""

    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: f"{m.group(1) or ''}ال",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبكل])\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1),
        s,
    )
    s = s.replace("\u0640", "")
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )
    s = re.sub(r"(^|\s)تطبيق\s+العملي(?=\s|$)", r"\1التطبيق العملي", s)

    s = re.sub(r"\.{3,}|…+", "، ", s)
    s = re.sub(r"[،,]{2,}", "،", s)
    s = re.sub(r"\.{2,}", ".", s)
    s = re.sub(r"[؟?]{2,}", "؟", s)
    s = re.sub(r"!{2,}", "!", s)
    s = re.sub(r"""[«»"'()]""", "", s)
    s = re.sub(r"\s+([،.؛!؟:])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:])", r"\1 \2", s)

    tokens = s.split()
    deduped: List[str] = []
    for tok in tokens:
        norm = normalize_arabic_token(tok)
        if deduped:
            prev_norm = normalize_arabic_token(deduped[-1])
            if norm and norm == prev_norm and norm in DUPLICATE_PARTICLE_SET:
                if re.search(r"[،.؛!؟:]$", tok) and not re.search(r"[،.؛!؟:]$", deduped[-1]):
                    deduped[-1] = tok
                continue
        deduped.append(tok)

    return re.sub(r"\s+", " ", " ".join(deduped)).strip()


def bare_char_weight(token: str) -> int:
    bare = TASHKEEL_RE.sub("", token or "")
    bare = PUNCT_STRIP_RE.sub("", bare).strip()
    return max(2, len(bare))


def split_arabic_clauses(
    spoken_text: str,
    min_words: int = 6,
    max_words: int = 24,
    max_chars: int = 160,
) -> List[str]:
    """
    Keeps complete scenes intact (<= 24 words and <= 160 chars) so XTTS-v2
    maintains smooth natural Arabic cadence without choppy fragments or unnecessary commas.
    Only splits at natural sentence boundaries when a scene exceeds XTTS-v2's Arabic limit.
    """
    clean = strip_ssml(spoken_text)
    if not clean:
        return []

    total_words = clean.split()
    if len(total_words) <= max_words and len(clean) <= max_chars:
        return [clean]

    raw_parts = [p.strip() for p in re.findall(r"[^،.;:؛!؟,?]+[،.;:؛!؟,?]*", clean) if p.strip()]
    if not raw_parts:
        raw_parts = [clean]

    # Greedily merge consecutive parts into cohesive clauses up to max_words
    merged: List[str] = []
    for part in raw_parts:
        words = part.split()
        if not words:
            continue
        if merged:
            prev_words = merged[-1].split()
            comb_words = len(prev_words) + len(words)
            comb_chars = len(merged[-1]) + 1 + len(part)
            ends_sentence = bool(re.search(r"[.؟!]$", merged[-1]))
            can_merge = (
                comb_words <= max_words
                and comb_chars <= max_chars
                and (not ends_sentence or len(prev_words) < min_words or len(words) < min_words)
            )
            if can_merge:
                merged[-1] = f"{merged[-1]} {part}"
                continue
        merged.append(part)

    # Rebalance or absorb any remaining tiny trailing/leading fragment (< min_words)
    rebalanced: List[str] = []
    for clause in merged:
        words = clause.split()
        if (
            rebalanced
            and len(words) < min_words
            and len(rebalanced[-1].split()) + len(words) <= max_words + 1
            and len(rebalanced[-1]) + 1 + len(clause) <= max_chars + 10
        ):
            rebalanced[-1] = f"{rebalanced[-1]} {clause}"
        else:
            rebalanced.append(clause)

    # Enforce hard caps without ever splitting inside a word or leaving tiny tail shards
    final_clauses: List[str] = []
    for clause in rebalanced:
        words = clause.split()
        if len(words) <= max_words and len(clause) <= max_chars:
            final_clauses.append(clause)
            continue
        target_chunks = max(2, math.ceil(max(len(words) / max_words, len(clause) / max_chars)))
        chunk_target_words = max(min_words, math.ceil(len(words) / target_chunks))
        curr_words: List[str] = []
        for w in words:
            candidate = " ".join(curr_words + [w])
            if curr_words and (len(curr_words) >= chunk_target_words or len(candidate) > max_chars):
                final_clauses.append(" ".join(curr_words))
                curr_words = [w]
            else:
                curr_words.append(w)
        if curr_words:
            if (
                len(curr_words) < min_words
                and final_clauses
                and len(final_clauses[-1].split()) + len(curr_words) <= max_words + 1
                and len(final_clauses[-1]) + 1 + len(" ".join(curr_words)) <= max_chars + 10
            ):
                final_clauses[-1] = f"{final_clauses[-1]} {' '.join(curr_words)}"
            else:
                final_clauses.append(" ".join(curr_words))

    return final_clauses


def prepare_reference_wav(ffmpeg_bin: str, ffprobe_bin: str, ref_mp3: str, out_wav: str) -> str:
    """
    Step A: Preprocess reference audio cleanly to 24000Hz mono WAV with ONLY
    mild 65Hz highpass and gentle edge-silence trimming (no loudnorm/compression
    so XTTS-v2 speaker embedding fidelity remains completely intact).
    """
    trim_filter = (
        "highpass=f=65,"
        "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-48dB,"
        "areverse,"
        "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-48dB,"
        "areverse"
    )
    run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            ref_mp3,
            "-t",
            "30",
            "-af",
            trim_filter,
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "pcm_s16le",
            out_wav,
        ]
    )

    dur_ms = probe_duration_ms(ffprobe_bin, out_wav)
    if dur_ms < 1500:
        # Fallback without silence trim if reference audio is very quiet
        run_cmd(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                ref_mp3,
                "-t",
                "30",
                "-af",
                "highpass=f=65",
                "-ac",
                "1",
                "-ar",
                "24000",
                "-c:a",
                "pcm_s16le",
                out_wav,
            ]
        )
    return out_wav


def read_wav_float32(wav_path: str) -> Tuple[np.ndarray, int]:
    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())

    if sampwidth == 2:
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        audio = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width {sampwidth} in {wav_path}")

    if n_channels > 1:
        audio = audio.reshape(-1, n_channels).mean(axis=1)
    return audio, sr


def write_wav_float32(wav_path: str, audio: np.ndarray, sr: int) -> None:
    clipped = np.clip(audio, -0.99, 0.99)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def trim_and_pad_clause(audio: np.ndarray, sr: int, min_tail_ms: int = 140) -> np.ndarray:
    """
    Trims dead leading silence (keeping 35ms pre-roll) and guarantees at least 140ms
    trailing tail padding after detected speech end so final Arabic consonants never clip.
    """
    if len(audio) == 0:
        return np.zeros(int(sr * 0.2), dtype=np.float32)

    peak = float(np.max(np.abs(audio)))
    if peak < 1e-5:
        return audio

    win = max(1, int(sr * 0.01))
    thresh = max(peak * 0.012, 0.004)
    hop = max(1, win // 2)

    active_indices: List[int] = []
    for start in range(0, len(audio), hop):
        end = min(len(audio), start + win)
        rms = float(np.sqrt(np.mean(audio[start:end] ** 2)))
        if rms >= thresh:
            active_indices.append(start)

    if not active_indices:
        return audio

    pre_roll = int(sr * 0.035)
    tail_pad = int(sr * (min_tail_ms / 1000.0))

    speech_start = active_indices[0]
    speech_end = min(len(audio), active_indices[-1] + win)

    trim_start = max(0, speech_start - pre_roll)
    desired_end = speech_end + tail_pad

    if desired_end <= len(audio):
        out = audio[trim_start:desired_end].copy()
    else:
        pad_len = desired_end - len(audio)
        out = np.concatenate([audio[trim_start:], np.zeros(pad_len, dtype=np.float32)])

    # Gentle 10ms fade-in & 20ms tail fade-out to avoid click artifacts
    fade_in = min(len(out), int(sr * 0.010))
    if fade_in > 1:
        out[:fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
    fade_out = min(len(out), int(sr * 0.020))
    if fade_out > 1:
        out[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)

    return out


def clean_segment_with_ffmpeg(
    ffmpeg_bin: str,
    ffprobe_bin: str,
    in_wav: str,
    out_wav: str,
    sample_rate: int,
    lead_silence_sec: float = 0.030,
    tail_pad_sec: float = 0.110,
) -> None:
    """
    Compresses internal XTTS dead gaps (0.3s-0.7s -> <=0.13s) and trims leading/trailing
    silence cleanly, then applies smooth post-synthesis atempo=1.18 pacing with 12ms
    edge fades and configurable edge padding (preserving ~90-120ms natural decay at
    intermediate scene boundaries so trailing words are never clipped).
    """
    clean_filter = ",".join(
        [
            f"silenceremove=start_periods=1:start_threshold=-40dB:start_silence={lead_silence_sec:.3f}:stop_periods=-1:stop_duration=0.14:stop_threshold=-38dB",
            "areverse",
            f"silenceremove=start_periods=1:start_duration=0.025:start_threshold=-44dB:start_silence={tail_pad_sec:.3f}",
            "areverse",
            "atempo=1.18",
            f"apad=pad_dur={tail_pad_sec:.3f}",
            "afade=t=in:st=0:d=0.012",
            "areverse",
            "afade=t=in:st=0:d=0.012",
            "areverse",
        ]
    )
    run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            in_wav,
            "-af",
            clean_filter,
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-c:a",
            "pcm_s16le",
            out_wav,
        ]
    )

    raw_dur_ms = probe_duration_ms(ffprobe_bin, in_wav)
    clean_dur_ms = probe_duration_ms(ffprobe_bin, out_wav)
    if raw_dur_ms > 500 and clean_dur_ms < 220:
        fallback_filter = ",".join(
            [
                "silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.025:stop_periods=-1:stop_duration=0.13:stop_threshold=-45dB",
                "areverse",
                "silenceremove=start_periods=1:start_duration=0.02:start_threshold=-48dB:start_silence=0.035",
                "areverse",
                "atempo=1.18",
                "apad=pad_dur=0.035",
                "afade=t=in:st=0:d=0.012",
                "areverse",
                "afade=t=in:st=0:d=0.012",
                "areverse",
            ]
        )
        run_cmd(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                in_wav,
                "-af",
                fallback_filter,
                "-ac",
                "1",
                "-ar",
                str(sample_rate),
                "-c:a",
                "pcm_s16le",
                out_wav,
            ]
        )


def get_scene_gap_ms(emotion: str, is_last: bool) -> int:
    if is_last:
        return 0
    emo = (emotion or "").lower().strip()
    if emo in ("philosophy", "revelation", "calm"):
        return 105
    if emo in ("hook", "tension"):
        return 85
    return 95


def stitch_wavs_with_acrossfade(
    ffmpeg_bin: str,
    ffprobe_bin: str,
    wav_paths: List[str],
    out_wav: str,
    fade_ms: int = 30,
) -> int:
    """
    Stitches multiple WAV clips smoothly using FFmpeg acrossfade (25ms-35ms) so clause
    and scene boundaries have zero harsh splice clicks or unnatural dead gaps.
    Returns total resulting duration in milliseconds.
    """
    if not wav_paths:
        raise ValueError("No WAV inputs supplied to stitch_wavs_with_acrossfade")
    if len(wav_paths) == 1:
        shutil.copyfile(wav_paths[0], out_wav)
        return probe_duration_ms(ffprobe_bin, out_wav)

    durations_ms = [probe_duration_ms(ffprobe_bin, p) for p in wav_paths]
    clamped_fade_ms = max(25, min(35, fade_ms))
    safe_fade_ms = min(clamped_fade_ms, max(10, min(durations_ms) // 3))
    fade_sec = safe_fade_ms / 1000.0

    cmd: List[str] = [ffmpeg_bin, "-y"]
    for p in wav_paths:
        cmd.extend(["-i", p])

    filter_parts: List[str] = []
    prev_label = "[0:a]"
    for idx in range(1, len(wav_paths)):
        out_label = "[aout]" if idx == len(wav_paths) - 1 else f"[a{idx}]"
        filter_parts.append(
            f"{prev_label}[{idx}:a]acrossfade=d={fade_sec:.3f}:c1=tri:c2=tri{out_label}"
        )
        prev_label = out_label

    cmd.extend(
        [
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[aout]",
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            out_wav,
        ]
    )
    run_cmd(cmd)
    return probe_duration_ms(ffprobe_bin, out_wav)


def synthesize_xtts_scenes(
    script: Dict[str, Any],
    ref_wav_path: str,
    tmp_dir: Path,
    ffmpeg_bin: str,
    ffprobe_bin: str,
) -> Tuple[str, List[Dict[str, Any]]]:
    """
    Step B: Synthesize every scene's complete Arabic speech on CPU with XTTS-v2
    (speed=1.02, temperature=0.52, repetition_penalty=2.0), compress internal dead gaps
    + apply post-synthesis atempo=1.08 via FFmpeg, stitch with 30ms acrossfade,
    tighten inter-scene pauses to 90-110ms, and end with a crisp 200ms tail.
    """
    from TTS.api import TTS

    print("[xtts-voice] Loading XTTS-v2 model on CPU...", flush=True)
    tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", progress_bar=False, gpu=False)

    scenes = script.get("scenes", [])
    if not scenes:
        raise ValueError("No scenes found in script.json")

    sample_rate: Optional[int] = None
    scene_slot_wavs: List[str] = []
    scene_windows: List[Dict[str, Any]] = []
    cursor_ms = 0
    crossfade_ms = 30
    is_youtube = str(script.get("platform") or "").strip().lower() == "youtube"
    is_seamless_loop = bool(
        script.get("seamless_loop") or script.get("production_mode") == "loop_shock_15s"
    )
    prev_chapter_title = ""

    for idx, scene in enumerate(scenes):
        scene_id = scene["id"]
        raw_spoken_text = str(scene.get("spokenText") or scene.get("displayText") or "").strip()
        spoken_text = sanitize_arabic_for_tts(raw_spoken_text)
        if not spoken_text:
            raise ValueError(f"Scene {scene_id} is missing spokenText/displayText")

        ch_title = str(scene.get("chapterTitle") or "").strip()
        is_major_chapter_start = (
            is_youtube
            and idx > 0
            and (bool(scene.get("isChapterStart")) or (len(ch_title) > 0 and ch_title != prev_chapter_title))
        )
        if ch_title:
            prev_chapter_title = ch_title
        bumper_ms = 1050 if is_major_chapter_start else 0

        clauses = split_arabic_clauses(spoken_text, min_words=6, max_words=24, max_chars=160)
        if not clauses:
            raise ValueError(f"Scene {scene_id} produced no speakable clauses")

        print(
            f"[xtts-voice] Synthesizing {scene_id} ({len(clauses)} clause(s), emotion={scene.get('emotion', 'default')}{f', bumper={bumper_ms}ms' if bumper_ms else ''})...",
            flush=True,
        )

        clause_wavs: List[str] = []
        for c_idx, clause in enumerate(clauses):
            raw_clause_wav = str(tmp_dir / f"{scene_id}-c{c_idx}-raw.wav")
            clean_clause_wav = str(tmp_dir / f"{scene_id}-c{c_idx}-clean.wav")
            tts.tts_to_file(
                text=clause,
                speaker_wav=ref_wav_path,
                language="ar",
                file_path=raw_clause_wav,
                split_sentences=False,
                temperature=0.52,
                repetition_penalty=2.0,
                top_k=35,
                top_p=0.80,
                length_penalty=1.0,
                speed=1.07,
            )
            _, sr = read_wav_float32(raw_clause_wav)
            if sample_rate is None:
                sample_rate = sr
            elif sr != sample_rate:
                raise RuntimeError(f"Sample rate mismatch across clauses: {sr} vs {sample_rate}")

            clean_segment_with_ffmpeg(
                ffmpeg_bin,
                ffprobe_bin,
                raw_clause_wav,
                clean_clause_wav,
                sample_rate,
                # Tight zero-gap trim ONLY on Scene 1 opening start and Final Scene closing end; preserve ~110ms trailing decay buffer on intermediate boundaries
                lead_silence_sec=0.006 if (is_seamless_loop and idx == 0 and c_idx == 0) else 0.030,
                tail_pad_sec=0.015 if (is_seamless_loop and idx == len(scenes) - 1 and c_idx == len(clauses) - 1) else 0.110,
            )
            clause_wavs.append(clean_clause_wav)

        assert sample_rate is not None
        scene_speech_wav = str(tmp_dir / f"{scene_id}-speech.wav")
        speech_dur_ms = stitch_wavs_with_acrossfade(
            ffmpeg_bin, ffprobe_bin, clause_wavs, scene_speech_wav, fade_ms=crossfade_ms
        )

        is_last = idx == len(scenes) - 1
        gap_ms = get_scene_gap_ms(str(scene.get("emotion") or ""), is_last)
        scene_slot_wav = str(tmp_dir / f"{scene_id}-slot.wav")
        speech_audio, sr = read_wav_float32(scene_speech_wav)

        lead_bumper = np.zeros(int(round((bumper_ms / 1000.0) * sr)), dtype=np.float32) if bumper_ms > 0 else None
        if not is_last:
            # Pad crisp 85-105ms inter-scene pause plus crossfade overlap compensation
            pad_samples = int(round(((gap_ms + crossfade_ms) / 1000.0) * sr))
            parts = [lead_bumper, speech_audio, np.zeros(pad_samples, dtype=np.float32)] if lead_bumper is not None else [speech_audio, np.zeros(pad_samples, dtype=np.float32)]
            slot_audio = np.concatenate(parts)
        else:
            # Trim dead tail on seamless loop vs ~215ms broadcast settle tail
            settle_samples = int(round((0.018 if is_seamless_loop else 0.180) * sr))
            parts = [lead_bumper, speech_audio, np.zeros(settle_samples, dtype=np.float32)] if lead_bumper is not None else [speech_audio, np.zeros(settle_samples, dtype=np.float32)]
            slot_audio = np.concatenate(parts)

        write_wav_float32(scene_slot_wav, slot_audio, sr)
        slot_dur_ms = probe_duration_ms(ffprobe_bin, scene_slot_wav)
        scene_slot_wavs.append(scene_slot_wav)

        actual_lead_ms = int(round((len(lead_bumper) / float(sr)) * 1000)) if lead_bumper is not None else 0
        effective_slot_end_ms = (
            cursor_ms + slot_dur_ms - (crossfade_ms if not is_last else 0)
        )
        scene_windows.append(
            {
                "sceneId": scene_id,
                "startMs": cursor_ms,
                "speechStartMs": cursor_ms + actual_lead_ms,
                "speechEndMs": cursor_ms + actual_lead_ms + speech_dur_ms,
                "slotEndMs": effective_slot_end_ms,
                "bumperMs": actual_lead_ms,
            }
        )
        cursor_ms = effective_slot_end_ms

    stitched_wav = str(tmp_dir / "stitched_raw.wav")
    stitch_wavs_with_acrossfade(
        ffmpeg_bin, ffprobe_bin, scene_slot_wavs, stitched_wav, fade_ms=crossfade_ms
    )
    return stitched_wav, scene_windows


def master_broadcast_mp3(ffmpeg_bin: str, in_wav: str, out_mp3: str) -> None:
    """
    Step C: Warm documentary broadcast mastering chain tuned to smooth XTTS-v2
    vocoder harshness -> public/assets/<slug>/voice.mp3.
    """
    os.makedirs(os.path.dirname(os.path.abspath(out_mp3)), exist_ok=True)
    master_filter = ",".join(
        [
            "highpass=f=75",
            "equalizer=f=135:t=q:w=1.2:g=3.0",
            "equalizer=f=2800:t=q:w=1.5:g=-2.8",
            "equalizer=f=5200:t=q:w=2.0:g=-2.0",
            "equalizer=f=8500:t=q:w=1.0:g=1.5",
            "acompressor=threshold=-18dB:ratio=2.4:attack=15:release=130",
            "loudnorm=I=-14:TP=-1.5:LRA=8",
        ]
    )
    print(f"[xtts-voice] Mastering broadcast audio -> {out_mp3}...", flush=True)
    run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            in_wav,
            "-af",
            master_filter,
            "-ac",
            "1",
            "-ar",
            "44100",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            out_mp3,
        ]
    )


def transcribe_whisper_words(audio_path: str, initial_prompt: str) -> List[Dict[str, Any]]:
    """
    Step D: Word-level Arabic timestamps via faster-whisper (small, CPU int8).
    """
    from faster_whisper import WhisperModel

    print("[xtts-voice] Running faster-whisper (small, int8, ar) word alignment...", flush=True)
    model = WhisperModel("small", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(
        audio_path,
        language="ar",
        word_timestamps=True,
        vad_filter=False,
        initial_prompt=initial_prompt,
    )

    words: List[Dict[str, Any]] = []
    for seg in segments:
        if not getattr(seg, "words", None):
            continue
        for w in seg.words:
            text = (w.word or "").strip()
            if not text:
                continue
            start_ms = max(0, int(round(float(w.start) * 1000)))
            end_ms = max(start_ms + 50, int(round(float(w.end) * 1000)))
            words.append(
                {
                    "word": text,
                    "norm": normalize_arabic_token(text),
                    "startMs": start_ms,
                    "endMs": end_ms,
                }
            )
    return words


def token_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    min_len = min(len(a), len(b))
    max_len = max(len(a), len(b))
    # Only grant substring bonus for content words (>= 3 chars) with comparable length
    if min_len >= 3 and (min_len / max_len) >= 0.55 and (a in b or b in a):
        return 0.85
    return difflib.SequenceMatcher(None, a, b).ratio()


def align_words_dp(
    target_tokens: List[str],
    whisper_words: List[Dict[str, Any]],
    window_start_ms: int,
    window_end_ms: int,
) -> Tuple[List[Tuple[int, int]], int]:
    """
    Monotonic Needleman-Wunsch alignment mapping target display words onto Whisper timestamps,
    filling any unmatched spans via bare-character proportional duration interpolation.
    """
    m = len(target_tokens)
    if m == 0:
        return [], 0

    window_end_ms = max(window_start_ms + m * 60, window_end_ms)
    target_norms = [normalize_arabic_token(t) for t in target_tokens]

    k = len(whisper_words)
    matched: List[Optional[Tuple[int, int]]] = [None] * m
    matched_count = 0

    if k > 0:
        # DP table maximizing token similarity with gentle positional prior
        dp = np.zeros((m + 1, k + 1), dtype=np.float64)
        back = np.zeros((m + 1, k + 1), dtype=np.int8)  # 1: match, 2: skip target, 3: skip whisper

        for i in range(1, m + 1):
            for j in range(1, k + 1):
                sim = token_similarity(target_norms[i - 1], whisper_words[j - 1]["norm"])
                pos_penalty = (
                    0.18 * abs((i / m) - (j / k))
                    if (m > 3 and k > 3)
                    else 0.0
                )
                score_match = dp[i - 1, j - 1] + (
                    (sim - pos_penalty) if sim >= 0.46 else -0.55
                )
                score_skip_t = dp[i - 1, j] - 0.05
                score_skip_w = dp[i, j - 1] - 0.05

                if score_match >= score_skip_t and score_match >= score_skip_w:
                    dp[i, j] = score_match
                    back[i, j] = 1
                elif score_skip_t >= score_skip_w:
                    dp[i, j] = score_skip_t
                    back[i, j] = 2
                else:
                    dp[i, j] = score_skip_w
                    back[i, j] = 3

        i, j = m, k
        while i > 0 and j > 0:
            move = int(back[i, j])
            if move == 1:
                sim = token_similarity(target_norms[i - 1], whisper_words[j - 1]["norm"])
                if sim >= 0.46:
                    ws = max(window_start_ms, min(window_end_ms - 50, whisper_words[j - 1]["startMs"]))
                    we = max(ws + 50, min(window_end_ms, whisper_words[j - 1]["endMs"]))
                    matched[i - 1] = (ws, we)
                    matched_count += 1
                i -= 1
                j -= 1
            elif move == 2:
                i -= 1
            else:
                j -= 1

    # Enforce strict monotonic order across matched anchors
    prev_end = window_start_ms
    for idx in range(m):
        if matched[idx] is not None:
            s, e = matched[idx]  # type: ignore[misc]
            s = max(prev_end, s)
            e = max(s + 45, min(window_end_ms, e))
            matched[idx] = (s, e)
            prev_end = e

    # Guard against colliding leading anchors that would crush opening unmatched words
    first_matched = next((idx for idx in range(m) if matched[idx] is not None), m)
    if 0 < first_matched < m:
        anchor_start = matched[first_matched][0]  # type: ignore[index]
        if anchor_start - window_start_ms < first_matched * 75:
            # Drop colliding early anchor(s) until opening words have plausible speaking room
            idx = first_matched
            while idx < m:
                if matched[idx] is not None and matched[idx][0] - window_start_ms < idx * 75:  # type: ignore[index]
                    matched[idx] = None
                    matched_count = max(0, matched_count - 1)
                    idx += 1
                else:
                    break

    # Interpolate unmatched gaps proportionally by bare Arabic character length
    resolved: List[Tuple[int, int]] = [(0, 0)] * m
    idx = 0
    while idx < m:
        if matched[idx] is not None:
            resolved[idx] = matched[idx]  # type: ignore[assignment]
            idx += 1
            continue

        gap_start = idx
        while idx < m and matched[idx] is None:
            idx += 1
        gap_end = idx

        left_ms = resolved[gap_start - 1][1] if gap_start > 0 else window_start_ms
        right_ms = matched[gap_end][0] if gap_end < m and matched[gap_end] is not None else window_end_ms
        gap_count = gap_end - gap_start
        span_ms = max(gap_count * 25, right_ms - left_ms)

        weights = [bare_char_weight(target_tokens[g]) for g in range(gap_start, gap_end)]
        total_w = max(1, sum(weights))
        cursor = left_ms
        for offset, g in enumerate(range(gap_start, gap_end)):
            if offset == gap_count - 1:
                end_ms = max(cursor + 25, min(window_end_ms, max(right_ms, left_ms + span_ms)))
            else:
                part = int(round((weights[offset] / total_w) * span_ms))
                end_ms = max(cursor + 25, cursor + part)
            resolved[g] = (cursor, end_ms)
            cursor = end_ms

    # Final strict monotonicity pass across all tokens in the scene
    prev_end = window_start_ms
    for idx in range(m):
        s, e = resolved[idx]
        s = max(prev_end, min(window_end_ms - 25, s))
        e = max(s + 25, min(window_end_ms, e))
        resolved[idx] = (s, e)
        prev_end = e

    return resolved, matched_count


def infer_scene_windows_from_audio(
    ffmpeg_bin: str,
    audio_path: str,
    audio_duration_ms: int,
    scenes: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Infers scene boundaries for external human-voice.mp3 by combining proportional
    character weights with detected acoustic pauses via FFmpeg silencedetect.
    """
    proc = subprocess.run(
        [ffmpeg_bin, "-i", audio_path, "-af", "silencedetect=noise=-34dB:d=0.20", "-f", "null", "-"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    pauses: List[int] = []
    for line in (proc.stderr or "").splitlines():
        m = re.search(r"silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)", line)
        if m:
            end_sec = float(m.group(1))
            dur_sec = float(m.group(2))
            mid_ms = int(round((end_sec - dur_sec * 0.5) * 1000))
            if 500 < mid_ms < audio_duration_ms - 500:
                pauses.append(mid_ms)

    weights = []
    for sc in scenes:
        clean = strip_ssml(str(sc.get("displayText") or sc.get("spokenText") or ""))
        bare = TASHKEEL_RE.sub("", clean).replace(" ", "")
        weights.append(max(8, len(bare)))
    total_w = max(1, sum(weights))

    boundaries = [0]
    acc = 0
    for i in range(len(scenes) - 1):
        acc += weights[i]
        target_ms = int(round((acc / total_w) * audio_duration_ms))
        prev_b = boundaries[-1]
        cands = [p for p in pauses if p > prev_b + 700 and abs(p - target_ms) <= 1800]
        if cands:
            cands.sort(key=lambda p: abs(p - target_ms))
            boundaries.append(cands[0])
        else:
            boundaries.append(target_ms)
    boundaries.append(audio_duration_ms)

    windows: List[Dict[str, Any]] = []
    for i, sc in enumerate(scenes):
        windows.append(
            {
                "sceneId": sc["id"],
                "startMs": boundaries[i],
                "speechEndMs": boundaries[i + 1],
                "slotEndMs": boundaries[i + 1],
            }
        )
    return windows


def build_timings_json(
    slug: str,
    voice_label: str,
    fps: int,
    audio_duration_ms: int,
    has_embedded_settle_tail: bool,
    scenes: List[Dict[str, Any]],
    scene_windows: List[Dict[str, Any]],
    whisper_words: List[Dict[str, Any]],
    is_seamless_loop: bool = False,
) -> Dict[str, Any]:
    outro_settle_frames = 0 if is_seamless_loop else int(round(0.20 * fps))  # 6 frames (200ms)
    outro_fade_frames = 0 if is_seamless_loop else max(3, int(round(0.15 * fps)))  # 4-5 frames crisp fade inside tail
    # XTTS voice.mp3 already includes its end tail, so loopTailFrames adds 0 extra frames
    loop_tail_frames = 0 if (has_embedded_settle_tail or is_seamless_loop) else outro_settle_frames

    audio_frames = int(math.ceil((audio_duration_ms / 1000.0) * fps))
    total_frames = audio_frames + loop_tail_frames
    total_ms = int(round((total_frames / fps) * 1000))

    scene_timings: List[Dict[str, Any]] = []
    all_word_timings: List[Dict[str, Any]] = []
    total_words = 0
    total_matched = 0

    for idx, sc in enumerate(scenes):
        win = scene_windows[idx]
        s_start_ms = int(win["startMs"])
        s_speech_start_ms = int(win.get("speechStartMs", s_start_ms))
        s_speech_end_ms = int(win["speechEndMs"])
        s_slot_end_ms = int(win["slotEndMs"])
        s_bumper_ms = int(win.get("bumperMs", 0))

        display_text = strip_ssml(str(sc.get("displayText") or sc.get("spokenText") or ""))
        spoken_text = strip_ssml(str(sc.get("spokenText") or sc.get("displayText") or ""))
        display_tokens = [w for w in display_text.split() if w]
        spoken_tokens = [w for w in spoken_text.split() if w]
        if spoken_tokens and len(display_tokens) != len(spoken_tokens):
            print(
                f"[xtts-voice] WARNING {sc['id']}: displayText ({len(display_tokens)}w) != spokenText ({len(spoken_tokens)}w); 1:1 parity is required for exact subtitle sync.",
                file=sys.stderr,
                flush=True,
            )
        total_words += len(display_tokens)

        slice_words = [
            w
            for w in whisper_words
            if ((w["startMs"] + w["endMs"]) * 0.5) >= (s_speech_start_ms - 75)
            and ((w["startMs"] + w["endMs"]) * 0.5) <= (s_speech_end_ms + 75)
        ]

        aligned_spans, matched_count = align_words_dp(
            display_tokens, slice_words, s_speech_start_ms, s_speech_end_ms
        )
        total_matched += matched_count

        is_last = idx == len(scenes) - 1
        sc_start_frame = 0 if idx == 0 else scene_timings[-1]["endFrame"]
        sc_end_ms = total_ms if is_last else s_slot_end_ms
        # Compute durationFrames with ceil((actualDuration + trailingBuffer) / 1000 * fps) so trailing words never clip mid-syllable
        inter_buf_ms = 0 if is_last else 20
        sc_end_frame = (
            total_frames
            if is_last
            else max(sc_start_frame + 2, int(math.ceil(((s_slot_end_ms + inter_buf_ms) / 1000.0) * fps)))
        )
        sc_bumper_frames = int(round((s_bumper_ms / 1000.0) * fps)) if s_bumper_ms > 0 else 0

        scene_word_timings: List[Dict[str, Any]] = []
        min_word_frames = max(2, int(round(0.06 * fps)))
        prev_sf = int(round((s_speech_start_ms / 1000.0) * fps))
        for tok, (w_start_ms, w_end_ms) in zip(display_tokens, aligned_spans):
            sf = max(prev_sf, min(sc_end_frame - min_word_frames, int(round((w_start_ms / 1000.0) * fps))))
            ef = max(sf + min_word_frames, min(sc_end_frame, int(round((w_end_ms / 1000.0) * fps))))
            prev_sf = sf
            scene_word_timings.append(
                {
                    "text": tok,
                    "startMs": int(w_start_ms),
                    "endMs": int(w_end_ms),
                }
            )
            all_word_timings.append(
                {
                    "word": tok,
                    "sceneId": sc["id"],
                    "startMs": int(w_start_ms),
                    "endMs": int(w_end_ms),
                    "startFrame": sf,
                    "endFrame": ef,
                }
            )

        scene_entry: Dict[str, Any] = {
            "sceneId": sc["id"],
            "startMs": s_start_ms,
            "endMs": sc_end_ms,
            "startFrame": sc_start_frame,
            "endFrame": sc_end_frame,
            "durationFrames": max(1, sc_end_frame - sc_start_frame),
            "wordCount": len(display_tokens),
            "word_timings": scene_word_timings,
        }
        if s_bumper_ms > 0:
            scene_entry["bumperMs"] = s_bumper_ms
            scene_entry["bumperFrames"] = sc_bumper_frames
        scene_timings.append(scene_entry)

    match_ratio = total_matched / max(1, total_words)
    used_fallback = match_ratio < 0.35
    print(
        f"[xtts-voice] Aligned {total_matched}/{total_words} display words via faster-whisper ({match_ratio:.0%}).",
        flush=True,
    )

    return {
        "slug": slug,
        "voice": voice_label,
        "fps": fps,
        "totalMs": total_ms,
        "audioDurationMs": audio_duration_ms,
        "loopTailFrames": loop_tail_frames,
        "outroSettleFrames": outro_settle_frames,
        "outroFadeFrames": outro_fade_frames,
        "totalFrames": total_frames,
        "usedFallbackTimings": used_fallback,
        **({"seamlessLoop": True} if is_seamless_loop else {}),
        "scenes": scene_timings,
        "words": all_word_timings,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="XTTS-v2 Arabic Voice Cloning + faster-whisper Alignment")
    parser.add_argument("--script", required=True, help="Path to src/videos/<slug>/script.json")
    parser.add_argument("--ref", default="", help="Path to public/voice/voice-ref.mp3")
    parser.add_argument("--out-audio", required=True, help="Output mastered MP3 path")
    parser.add_argument("--out-timings", required=True, help="Output timings.json path")
    parser.add_argument("--fps", type=int, default=0, help="Composition FPS (0 = auto: 60 for 9:16 vertical, 30 for 16:9 youtube)")
    parser.add_argument("--align-only", default="", help="Existing audio file to align without XTTS synthesis")
    return parser.parse_args()


def resolve_target_fps(script: Dict[str, Any], cli_fps: int) -> int:
    if cli_fps in (30, 60):
        return cli_fps
    script_fps = script.get("fps")
    if script_fps in (30, 60):
        return int(script_fps)
    platform_val = str(script.get("platform") or "tiktok").strip().lower()
    return 30 if platform_val == "youtube" else 60


def main() -> None:
    args = parse_args()
    script_path = Path(args.script)
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    resolved_fps = resolve_target_fps(script, int(args.fps or 0))
    slug = str(script.get("slug") or script_path.parent.name)
    scenes = script.get("scenes") or []
    if not scenes:
        raise ValueError(f"No scenes found in {script_path}")

    ffmpeg_bin = find_binary("ffmpeg", "FFMPEG_BIN")
    ffprobe_bin = find_binary("ffprobe", "FFPROBE_BIN")

    with tempfile.TemporaryDirectory(prefix=f"xtts-{slug}-") as tmp:
        tmp_dir = Path(tmp)
        if args.align_only:
            align_audio = os.path.abspath(args.align_only)
            if not os.path.isfile(align_audio):
                raise FileNotFoundError(f"Audio file for --align-only not found: {align_audio}")
            if os.path.abspath(args.out_audio) != align_audio:
                master_broadcast_mp3(ffmpeg_bin, align_audio, args.out_audio)
            audio_duration_ms = probe_duration_ms(ffprobe_bin, args.out_audio)
            scene_windows = infer_scene_windows_from_audio(
                ffmpeg_bin, args.out_audio, audio_duration_ms, scenes
            )
            has_embedded_settle_tail = False
            voice_label = "human-voice-override"
        else:
            if not args.ref or not os.path.isfile(args.ref):
                raise FileNotFoundError(f"Reference audio not found: {args.ref}")
            ref_wav = str(tmp_dir / "ref_norm.wav")
            prepare_reference_wav(ffmpeg_bin, ffprobe_bin, args.ref, ref_wav)
            stitched_wav, scene_windows = synthesize_xtts_scenes(
                script, ref_wav, tmp_dir, ffmpeg_bin, ffprobe_bin
            )
            master_broadcast_mp3(ffmpeg_bin, stitched_wav, args.out_audio)
            audio_duration_ms = probe_duration_ms(ffprobe_bin, args.out_audio)
            has_embedded_settle_tail = True
            voice_label = "xtts-v2-haytham"

        full_display_prompt = " ".join(
            strip_ssml(str(s.get("displayText") or s.get("spokenText") or "")) for s in scenes
        ).strip()
        whisper_words = transcribe_whisper_words(args.out_audio, full_display_prompt)

        is_seamless_loop = bool(
            script.get("seamless_loop") or script.get("production_mode") == "loop_shock_15s"
        )
        timings = build_timings_json(
            slug=slug,
            voice_label=voice_label,
            fps=resolved_fps,
            audio_duration_ms=audio_duration_ms,
            has_embedded_settle_tail=has_embedded_settle_tail,
            scenes=scenes,
            scene_windows=scene_windows,
            whisper_words=whisper_words,
            is_seamless_loop=is_seamless_loop,
        )

    out_timings_path = Path(args.out_timings)
    out_timings_path.parent.mkdir(parents=True, exist_ok=True)
    out_timings_path.write_text(json.dumps(timings, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[xtts-voice] Done: {args.out_audio} ({audio_duration_ms}ms) & {args.out_timings} ({timings['totalFrames']} frames @ {resolved_fps}fps)",
        flush=True,
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[xtts-voice] Fatal error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
