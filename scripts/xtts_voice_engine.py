#!/usr/bin/env python3
"""
Athar Studio Human Documentary Voice Engine:
- Reads dual-track Arabic script (`narration_tashkeel` / `spokenText` for TTS, `narration` / `displayText` for captions)
- Enforces modern documentary pausal sukoon (`الوقوف على سكون`) before pauses and scene endings
- Tiered Human-Grade TTS with automatic best-available fallback:
    Tier 1: ElevenLabs (`ELEVENLABS_API_KEY`, `eleven_multilingual_v2`, high-tension documentary urgency)
    Tier 2: Gemini Native Audio TTS (`GEMINI_API_KEY`, `gemini-2.5-flash-preview-tts`, voice `Charon`, high-tension Arabic directive)
    Tier 3: Tuned Documentary Edge TTS (`ar-SA-HamedNeural`, `rate="+14%"`, `pitch="-2Hz"`, snappy micro-pauses)
- Automatic WPM Guardrail (`< 138 WPM` -> FFmpeg pitch-preserving `atempo` clamped to `1.08..1.24` targeting ~152 WPM)
- Broadcast FFmpeg Studio Mastering Chain with `silenceremove` leading cut + `65ms` safety decay tail in 9:16
- Word-level alignment via faster-whisper (with tempo-adjusted Edge WordBoundary / bare-Arabic proportional fallback)
"""

import os

os.environ.setdefault("COQUI_TOS_AGREED", "1")
os.environ.setdefault("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1")

import argparse
import asyncio
import base64
import difflib
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np


TASHKEEL_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
PUNCT_STRIP_RE = re.compile(r"""[.,،؛:!؟"'«»()\-—–…]""")
SSML_TAG_RE = re.compile(r"<[^>]+>")

DEFAULT_ELEVENLABS_VOICE_ID = "pNInz6obpgDQGcFmaJgB"  # Adam — deep documentary male (locked Track-A Tier 1)
FLAT_FALLBACK_VOICES_BLOCKLIST = {
    "onwK4e9ZLuTAKqWW03F9",  # Daniel — calmer/flatter fallback (forbidden for Track-A auto-lock)
    "ar-JO-TaimNeural",
    "ar-EG-ShakirNeural",
    "ar-AE-HamdanNeural",
    "ar-KW-FahedNeural",
    "ar-QA-MoazNeural",
    "Orus",
    "Fenrir",
}
DEFAULT_GEMINI_TTS_VOICE = "Charon"
DEFAULT_EDGE_VOICE = "ar-SA-HamedNeural"
DEFAULT_EDGE_RATE = "+14%"
DEFAULT_EDGE_PITCH = "-2Hz"

GEMINI_DOC_PERFORMANCE_PROMPT = (
    "اقرأ بصوت وثائقي رجالي عميق، حاد، سريع الإيقاع، مشوّق وواثق كأنك تكشف سراً نفسياً خطيراً للمشاهد في وقت ضيق. "
    "لا تبطئ أبداً، لا تتصنّع نبرة نشرة أخبار قديمة، وركّز الضغط الصوتي على الكلمات الصادمة."
)

VERTICAL_SAFETY_TAIL_MS = 65  # 65ms safety decay tail & tight 50-70ms inter-scene pacing for 9:16
VERTICAL_INTER_CLAUSE_TAIL_MS = 35
VERTICAL_PAUSE_COMMA_MS = 45
VERTICAL_PAUSE_ELLIPSIS_MS = 60
MIN_VERTICAL_WPM = 138.0
TARGET_VERTICAL_WPM = 152.0
ATEMPO_MIN = 1.08
ATEMPO_MAX = 1.24

INTERMEDIATE_TAIL_BUFFER_MS = 180  # Natural tail buffer for 16:9 YouTube
FINAL_TAIL_BUFFER_MS = 200
FINAL_FADE_OUT_MS = 120
COMPOSITION_TAIL_BUFFER_MS = 180
CHAPTER_BUMPER_MS = 1050

STUDIO_MASTERING_CHAIN = ",".join(
    [
        "highpass=f=75",
        "equalizer=f=145:t=q:w=1.2:g=3.2",
        "equalizer=f=3200:t=q:w=1.6:g=-2.8",
        "equalizer=f=7500:t=q:w=1.2:g=1.5",
        "acompressor=threshold=-18dB:ratio=2.8:attack=12:release=140:makeup=2",
        "aecho=0.8:0.88:18:0.06",
        "loudnorm=I=-15:TP=-1.5:LRA=9",
    ]
)

DUPLICATE_PARTICLE_SET = {
    "و", "ف", "ب", "ك", "ل", "ال", "في", "من", "على", "الى", "عن", "ان",
    "ما", "لا", "قد", "لم", "لن", "او", "ثم", "بل", "هذا", "هذه", "التي", "الذي",
}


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
        throw_msg = f"Invalid audio duration for {audio_path}: {proc.stdout!r}"
        raise ValueError(throw_msg)
    return int(round(sec * 1000))


def strip_ssml(text: str) -> str:
    return re.sub(r"\s+", " ", SSML_TAG_RE.sub(" ", text or "")).strip()


def normalize_arabic_token(token: str) -> str:
    t = TASHKEEL_RE.sub("", token or "")
    t = re.sub(r"[أإآ]", "ا", t)
    t = t.replace("ة", "ه").replace("ى", "ي")
    t = PUNCT_STRIP_RE.sub("", t)
    return t.strip()


def is_word_token(token: str) -> bool:
    return bool(normalize_arabic_token(token))


def sanitize_arabic_for_tts(text: str, preserve_ssml_breaks: bool = False) -> str:
    """
    Sanitizes Arabic text for TTS while preserving complete diacritics (`التشكيل الكامل`)
    and natural breathing punctuation (`،` `—` `…`).
    """
    s = (text or "").strip()
    if not preserve_ssml_breaks:
        s = strip_ssml(s)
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

    s = re.sub(r"\.{3,}|…+", "…", s)
    s = re.sub(r"\s*[—–]{1,2}\s*", " — ", s)
    s = re.sub(r"[،,]{2,}", "،", s)
    s = re.sub(r"(?<!\.)\.\.(?!\.)", ".", s)
    s = re.sub(r"[؟?]{2,}", "؟", s)
    s = re.sub(r"!{2,}", "!", s)
    s = re.sub(r"""[«»"'()]""", "", s)
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:…])", r"\1 \2", s)

    tokens = s.split()
    deduped: List[str] = []
    for tok in tokens:
        norm = normalize_arabic_token(tok)
        if deduped:
            prev_norm = normalize_arabic_token(deduped[-1])
            if norm and norm == prev_norm and norm in DUPLICATE_PARTICLE_SET:
                if re.search(r"[،.؛!؟:…]$", tok) and not re.search(r"[،.؛!؟:…]$", deduped[-1]):
                    deduped[-1] = tok
                continue
        deduped.append(tok)

    return re.sub(r"\s+", " ", " ".join(deduped)).strip()


PAUSE_PUNCT_RE = re.compile(r"[،,.:؛!؟?…—–]+$")
PAUSE_MARKER_START_RE = re.compile(r"^[—–…،,.:؛!؟?]+$")


def _apply_pausal_sukoon_to_word(word_core: str) -> str:
    if not word_core:
        return word_core
    if re.search(r"\u0629\u064B$", word_core):
        return re.sub(r"\u064B$", "\u0652", word_core)
    if re.search(r"(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$", word_core):
        return re.sub(r"(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$", "\u0651", word_core)
    if re.search(r"([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$", word_core):
        return re.sub(r"([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$", r"\1", word_core)
    return re.sub(r"([^\u0627\u0649\u0648\u064A\s])[\u064E\u064F\u0650\u064C\u064D]+$", r"\1\u0652", word_core)


def enforce_pausal_sukoon(text: str) -> str:
    """
    Modern Arabic documentary delivery (الوقوف على سكون):
    Keeps internal vocalization crisp while applying Sukoon (`ْ`) or dropping
    trailing grammatical case vowels on words before pauses or at scene end.
    """
    tokens = (text or "").split()
    if not tokens:
        return ""
    word_indices = [i for i, t in enumerate(tokens) if is_word_token(t)]
    if not word_indices:
        return text
    last_word_idx = word_indices[-1]
    out: List[str] = []
    for i, tok in enumerate(tokens):
        if not is_word_token(tok):
            out.append(tok)
            continue
        next_tok = tokens[i + 1] if i + 1 < len(tokens) else ""
        has_pause_punct = bool(PAUSE_PUNCT_RE.search(tok))
        followed_by_pause_marker = bool(next_tok and PAUSE_MARKER_START_RE.match(next_tok))
        if i == last_word_idx or has_pause_punct or followed_by_pause_marker:
            m = re.match(r"^(.*?)([،,.:؛!؟?…—–\"'«»()]*)$", tok)
            if m:
                core, trail = m.group(1), m.group(2)
                tok = f"{_apply_pausal_sukoon_to_word(core)}{trail}"
        out.append(tok)
    return " ".join(out)


def bare_char_weight(token: str) -> int:
    bare = TASHKEEL_RE.sub("", token or "")
    bare = PUNCT_STRIP_RE.sub("", bare).strip()
    return max(2, len(bare))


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


def write_wav_float32(wav_path: str, audio: np.ndarray, sr: int = 44100) -> None:
    clipped = np.clip(audio, -0.99, 0.99)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def write_silence_wav(wav_path: str, duration_ms: int, sr: int = 44100) -> None:
    n_samples = max(1, int(round((duration_ms / 1000.0) * sr)))
    write_wav_float32(wav_path, np.zeros(n_samples, dtype=np.float32), sr)


def wrap_pcm16_to_wav(pcm_bytes: bytes, wav_path: str, sample_rate: int = 24000, channels: int = 1) -> None:
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)


def convert_audio_to_pcm_wav(ffmpeg_bin: str, src_path: str, out_wav: str, sample_rate: int = 44100) -> None:
    run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            src_path,
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-c:a",
            "pcm_s16le",
            out_wav,
        ]
    )


def measure_speech_bounds_samples(audio: np.ndarray, sr: int) -> Tuple[int, int]:
    """
    Measures active speech onset and offset (excluding leading & trailing dead silence)
    using a -42dB RMS energy gate while protecting soft trailing Arabic consonants.
    """
    n = len(audio)
    if n == 0:
        return 0, 0
    peak = float(np.max(np.abs(audio)))
    if peak < 1e-5:
        return 0, n

    win = max(1, int(sr * 0.010))
    hop = max(1, win // 2)
    thresh = max(peak * 0.0065, 0.0020)

    active_starts: List[int] = []
    for start in range(0, n, hop):
        end = min(n, start + win)
        rms = float(np.sqrt(np.mean(audio[start:end] ** 2)))
        if rms >= thresh:
            active_starts.append(start)

    if not active_starts:
        return 0, n
    return active_starts[0], min(n, active_starts[-1] + win)


def trim_and_pad_scene_audio(
    audio: np.ndarray,
    sr: int,
    lead_keep_ms: int = 25,
    tail_buffer_ms: int = VERTICAL_SAFETY_TAIL_MS,
) -> np.ndarray:
    """
    Precision edge trimming preserving soft trailing Arabic consonants while capping dead air:
    - Detects speech onset/offset via -42dB RMS gate.
    - Guarantees `tail_buffer_ms` (65ms safety decay tail on 9:16; 180-200ms on 16:9 YouTube).
    """
    if len(audio) == 0:
        return np.zeros(max(1, int(sr * (tail_buffer_ms / 1000.0))), dtype=np.float32)

    peak = float(np.max(np.abs(audio)))
    if peak < 1e-5:
        return audio

    speech_start, speech_end = measure_speech_bounds_samples(audio, sr)
    pre_roll = int(round(sr * (max(6, lead_keep_ms) / 1000.0)))
    tail_pad = int(round(sr * (max(20, tail_buffer_ms) / 1000.0)))

    trim_start = max(0, speech_start - pre_roll)
    desired_end = speech_end + tail_pad

    if desired_end <= len(audio):
        out = audio[trim_start:desired_end].copy()
    else:
        pad_len = desired_end - len(audio)
        out = np.concatenate([audio[trim_start:], np.zeros(pad_len, dtype=np.float32)])

    # Ultra-gentle 5ms fade-in & 10ms splice safety fade-out at edge of trailing decay tail
    fade_in = min(len(out), int(sr * 0.005))
    if fade_in > 1:
        out[:fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
    fade_out = min(len(out), int(sr * 0.010))
    if fade_out > 1:
        out[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)

    return out


def master_scene_with_ffmpeg(
    ffmpeg_bin: str,
    ffprobe_bin: str,
    raw_scene_wav: str,
    mastered_scene_wav: str,
    is_first: bool,
    is_last: bool,
    is_seamless_loop: bool,
    is_youtube: bool = False,
    word_count: int = 0,
    scene_id: str = "",
) -> Tuple[int, int, float]:
    """
    1. Measures raw active speech duration (excluding leading/trailing silence) and WPM.
    2. For vertical 9:16 scenes slower than 138 WPM, applies FFmpeg pitch-preserving
       `atempo` (clamped 1.08..1.24) targeting ~152 WPM.
    3. Trims leading silence via `silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02`
       and trims trailing dead silence while strictly preserving a `65ms` safety decay tail in 9:16.
    4. Applies Broadcast Documentary Studio Mastering Chain (`STUDIO_MASTERING_CHAIN`).
    Returns `(mastered_duration_ms, trimmed_lead_ms, atempo_factor)`.
    """
    audio, sr = read_wav_float32(raw_scene_wav)
    if sr != 44100:
        resampled_tmp = raw_scene_wav + ".44k.wav"
        convert_audio_to_pcm_wav(ffmpeg_bin, raw_scene_wav, resampled_tmp, sample_rate=44100)
        audio, sr = read_wav_float32(resampled_tmp)

    speech_start_smp, speech_end_smp = measure_speech_bounds_samples(audio, sr)
    speech_sec = max(0.20, (speech_end_smp - speech_start_smp) / float(sr))
    raw_wpm = (word_count / speech_sec) * 60.0 if word_count > 0 else TARGET_VERTICAL_WPM

    atempo_factor = 1.0
    if not is_youtube and word_count >= 2 and speech_sec >= 0.30 and raw_wpm < MIN_VERTICAL_WPM:
        raw_factor = TARGET_VERTICAL_WPM / max(1.0, raw_wpm)
        atempo_factor = round(max(ATEMPO_MIN, min(ATEMPO_MAX, raw_factor)), 3)

    target_tail_ms = (
        VERTICAL_SAFETY_TAIL_MS
        if not is_youtube
        else (FINAL_TAIL_BUFFER_MS if is_last else INTERMEDIATE_TAIL_BUFFER_MS)
    )
    pre_atempo_tail_ms = int(round(target_tail_ms * atempo_factor))
    lead_keep = 35 if is_youtube else 24

    speech_start_ms = int(round((speech_start_smp / float(sr)) * 1000))
    trim_lead_ms = max(0, speech_start_ms - 20)

    prepared = trim_and_pad_scene_audio(audio, sr, lead_keep_ms=lead_keep, tail_buffer_ms=pre_atempo_tail_ms)
    prepared_wav = raw_scene_wav + ".prep.wav"
    write_wav_float32(prepared_wav, prepared, sr)
    prep_dur_sec = max(0.15, len(prepared) / float(sr))
    expected_post_sec = max(0.15, prep_dur_sec / atempo_factor)

    chain_parts = ["silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02"]
    if atempo_factor > 1.0:
        chain_parts.append(f"atempo={atempo_factor:.3f}")
    chain_parts.append(STUDIO_MASTERING_CHAIN)
    if is_last and not is_seamless_loop:
        fade_sec = FINAL_FADE_OUT_MS / 1000.0
        fade_start = max(0.05, expected_post_sec - fade_sec)
        chain_parts.append(f"afade=t=out:st={fade_start:.3f}:d={fade_sec:.3f}")
    af_chain = ",".join(chain_parts)

    def _run_master(af_str: str) -> int:
        run_cmd(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                prepared_wav,
                "-af",
                af_str,
                "-ac",
                "1",
                "-ar",
                "44100",
                "-c:a",
                "pcm_s16le",
                mastered_scene_wav,
            ]
        )
        return probe_duration_ms(ffprobe_bin, mastered_scene_wav)

    try:
        mastered_dur_ms = _run_master(af_chain)
        if mastered_dur_ms < 150 and prep_dur_sec > 0.35:
            raise RuntimeError(f"silenceremove collapsed duration to {mastered_dur_ms}ms")
    except Exception as exc:
        print(
            f"[voice-master] Warning ({scene_id}): FFmpeg chain fallback without silenceremove ({exc})",
            flush=True,
        )
        try:
            fallback_parts = ([f"atempo={atempo_factor:.3f}"] if atempo_factor > 1.0 else []) + [STUDIO_MASTERING_CHAIN]
            mastered_dur_ms = _run_master(",".join(fallback_parts))
        except Exception:
            shutil.copyfile(prepared_wav, mastered_scene_wav)
            mastered_dur_ms = probe_duration_ms(ffprobe_bin, mastered_scene_wav)
            atempo_factor = 1.0

    final_speech_sec = max(0.20, (mastered_dur_ms - target_tail_ms) / 1000.0)
    final_wpm = (word_count / final_speech_sec) * 60.0 if word_count > 0 else TARGET_VERTICAL_WPM
    if scene_id:
        print(
            f"[voice-pace] {scene_id}: {word_count}w | raw={raw_wpm:.1f} WPM ({speech_sec:.2f}s) | atempo={atempo_factor:.3f} -> final={final_wpm:.1f} WPM ({mastered_dur_ms}ms)",
            flush=True,
        )
    return mastered_dur_ms, trim_lead_ms, atempo_factor


def fetch_studio_voice_settings_from_supabase() -> Dict[str, Any]:
    supa_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supa_url or not supa_key:
        return {}
    try:
        headers = {
            "apikey": supa_key,
            "Authorization": f"Bearer {supa_key}",
            "Accept": "application/json",
        }
        req = urllib.request.Request(
            f"{supa_url}/rest/v1/studio_settings?id=eq.default&select=analytics_config",
            headers=headers,
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            cfg = rows[0].get("analytics_config")
            if isinstance(cfg, dict):
                return cfg
    except Exception:
        pass
    return {}


def resolve_voice_runtime_config(script: Dict[str, Any], args: argparse.Namespace) -> Dict[str, Any]:
    script_cfg = script.get("voice_config") if isinstance(script.get("voice_config"), dict) else {}
    supa_cfg = fetch_studio_voice_settings_from_supabase()
    merged = {**script_cfg, **supa_cfg}

    is_youtube = str(script.get("platform") or "").strip().lower() == "youtube"
    voice_locked = (
        False
        if (script.get("voice_locked") is False or script_cfg.get("voice_locked") is False or is_youtube)
        else True
    )

    pref = str(args.engine or merged.get("voice_engine") or "auto").strip().lower()
    if pref not in ("auto", "elevenlabs", "gemini", "edge"):
        pref = "auto"

    raw_el_voice = (
        str(args.elevenlabs_voice_id or "").strip()
        or str(merged.get("elevenlabs_voice_id") or "").strip()
        or os.environ.get("ELEVENLABS_VOICE_ID", "").strip()
    )
    if voice_locked and not args.elevenlabs_voice_id and (not raw_el_voice or raw_el_voice in FLAT_FALLBACK_VOICES_BLOCKLIST):
        el_voice = DEFAULT_ELEVENLABS_VOICE_ID
    else:
        el_voice = raw_el_voice or DEFAULT_ELEVENLABS_VOICE_ID

    raw_gem_voice = (
        str(args.gemini_voice or "").strip()
        or str(merged.get("gemini_tts_voice") or "").strip()
        or os.environ.get("GEMINI_TTS_VOICE", "").strip()
    )
    if voice_locked and not args.gemini_voice and (not raw_gem_voice or raw_gem_voice in FLAT_FALLBACK_VOICES_BLOCKLIST):
        gem_voice = DEFAULT_GEMINI_TTS_VOICE
    else:
        gem_voice = raw_gem_voice or DEFAULT_GEMINI_TTS_VOICE

    raw_script_voice = str(script.get("voice") or "").strip()
    if raw_script_voice in FLAT_FALLBACK_VOICES_BLOCKLIST and not merged.get("edge_tts_voice") and not args.voice:
        raw_script_voice = ""
    raw_edge_voice = (
        str(args.voice or "").strip()
        or str(merged.get("edge_tts_voice") or "").strip()
        or raw_script_voice
        or os.environ.get("EDGE_TTS_VOICE", "").strip()
    )
    if voice_locked and not args.voice and (not raw_edge_voice or raw_edge_voice in FLAT_FALLBACK_VOICES_BLOCKLIST):
        edge_voice = DEFAULT_EDGE_VOICE
    else:
        edge_voice = raw_edge_voice or DEFAULT_EDGE_VOICE

    raw_script_rate = str(script.get("voiceRate") or "").strip()
    if not is_youtube and raw_script_rate in ("-7%", "-5%", "+0%", "0%"):
        raw_script_rate = ""
    raw_script_pitch = str(script.get("voicePitch") or "").strip()
    if not is_youtube and raw_script_pitch == "-4Hz":
        raw_script_pitch = ""
    return {
        "preferred_engine": pref,
        "voice_locked": voice_locked,
        "elevenlabs_api_key": os.environ.get("ELEVENLABS_API_KEY", "").strip(),
        "elevenlabs_voice_id": el_voice,
        "gemini_api_key": os.environ.get("GEMINI_API_KEY", "").strip(),
        "gemini_tts_voice": gem_voice,
        "edge_tts_voice": edge_voice,
        "edge_rate": str(args.rate or raw_script_rate or DEFAULT_EDGE_RATE).strip(),
        "edge_pitch": str(args.pitch or raw_script_pitch or DEFAULT_EDGE_PITCH).strip(),
    }


def synthesize_elevenlabs_scene(
    text: str,
    out_wav: str,
    ffmpeg_bin: str,
    api_key: str,
    voice_id: str,
    prev_text: str = "",
    next_text: str = "",
) -> Tuple[str, List[Dict[str, Any]]]:
    """
    Tier 1: ElevenLabs (`eleven_multilingual_v2`) locked to a single documentary voice ID.
    Never silently swaps to flatter secondary voices or random `/v1/voices` entries.
    """
    if not api_key:
        raise RuntimeError("Missing ELEVENLABS_API_KEY")

    vid = (voice_id or DEFAULT_ELEVENLABS_VOICE_ID).strip() or DEFAULT_ELEVENLABS_VOICE_ID
    last_err: Optional[Exception] = None
    mp3_path = out_wav + ".el.mp3"

    url = f"https://api.elevenlabs.io/v1/text-to-speech/{urllib.parse.quote(vid)}?output_format=mp3_44100_128"
    body: Dict[str, Any] = {
        "text": text,
        "model_id": "eleven_multilingual_v2",
        "voice_settings": {
            "stability": 0.36,
            "similarity_boost": 0.80,
            "style": 0.45,
            "use_speaker_boost": True,
        },
    }
    if prev_text:
        body["previous_text"] = prev_text[:450]
    if next_text:
        body["next_text"] = next_text[:450]

    for attempt in range(1, 4):
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={
                "xi-api-key": api_key,
                "Content-Type": "application/json; charset=utf-8",
                "Accept": "audio/mpeg",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                audio_bytes = resp.read()
            if len(audio_bytes) < 512:
                raise RuntimeError("ElevenLabs returned empty audio bytes")
            Path(mp3_path).write_bytes(audio_bytes)
            convert_audio_to_pcm_wav(ffmpeg_bin, mp3_path, out_wav, sample_rate=44100)
            return f"elevenlabs:{vid}", []
        except urllib.error.HTTPError as exc:
            err_txt = exc.read().decode("utf-8", errors="replace")[:350]
            last_err = RuntimeError(f"ElevenLabs HTTP {exc.code} (voice={vid}): {err_txt}")
            if exc.code == 400 and ("previous_text" in body or "next_text" in body):
                body.pop("previous_text", None)
                body.pop("next_text", None)
                continue
            if exc.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(1.2 * attempt)
                continue
            raise last_err
        except Exception as exc:
            last_err = exc
            if attempt < 3:
                time.sleep(1.0 * attempt)
                continue
            break

    raise last_err or RuntimeError("ElevenLabs synthesis failed")


def _discover_gemini_tts_models(api_key: str) -> List[str]:
    defaults = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"]
    try:
        url = f"https://generativelanguage.googleapis.com/v1beta/models?key={urllib.parse.quote(api_key)}&pageSize=100"
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        discovered = [
            re.sub(r"^models/", "", str(m.get("name") or "")).strip()
            for m in (data.get("models") or [])
            if "generateContent" in (m.get("supportedGenerationMethods") or [])
            and "tts" in str(m.get("name") or "").lower()
        ]
        ordered = [m for m in defaults if m in discovered] + [m for m in discovered if m not in defaults]
        if ordered:
            return ordered
    except Exception:
        pass
    return defaults


def synthesize_gemini_scene(
    text: str,
    out_wav: str,
    ffmpeg_bin: str,
    api_key: str,
    voice_name: str = DEFAULT_GEMINI_TTS_VOICE,
) -> Tuple[str, List[Dict[str, Any]]]:
    """
    Tier 2: Gemini Native Audio TTS (`gemini-2.5-flash-preview-tts`) guided by
    Arabic documentary performance instructions. Raises cleanly on quota/model errors
    so caller falls back seamlessly to Tier 3.
    """
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY")

    retry_delays = (2, 5, 10)
    max_attempts = 4
    retryable_codes = {429, 500, 502, 503, 504}
    models = _discover_gemini_tts_models(api_key)
    prompt_text = f"{GEMINI_DOC_PERFORMANCE_PROMPT}:\n\n{text}"
    last_err: Optional[Exception] = None

    for model_name in models:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        body = {
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {
                            "voiceName": voice_name,
                        }
                    }
                },
            },
        }
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        for attempt in range(1, max_attempts + 1):
            req = urllib.request.Request(
                url,
                data=payload,
                headers={"Content-Type": "application/json; charset=utf-8"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    parsed = json.loads(resp.read().decode("utf-8"))
                candidates = parsed.get("candidates") or []
                parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
                inline = next((p.get("inlineData") for p in parts if isinstance(p, dict) and p.get("inlineData")), None)
                if not inline or not inline.get("data"):
                    raise RuntimeError(f"Gemini TTS ({model_name}) returned no audio inlineData")

                raw_bytes = base64.b64decode(inline["data"])
                if len(raw_bytes) < 512:
                    raise RuntimeError(f"Gemini TTS ({model_name}) returned tiny audio ({len(raw_bytes)}B)")

                mime = str(inline.get("mimeType") or "audio/L16;rate=24000").lower()
                raw_tmp = out_wav + ".gem.raw"
                if raw_bytes[:4] == b"RIFF" or "wav" in mime:
                    Path(raw_tmp).write_bytes(raw_bytes)
                elif raw_bytes[:3] == b"ID3" or raw_bytes[:2] == b"\xff\xfb" or "mpeg" in mime or "mp3" in mime:
                    raw_tmp = out_wav + ".gem.mp3"
                    Path(raw_tmp).write_bytes(raw_bytes)
                elif raw_bytes[:4] == b"OggS" or "ogg" in mime:
                    raw_tmp = out_wav + ".gem.ogg"
                    Path(raw_tmp).write_bytes(raw_bytes)
                else:
                    rate_m = re.search(r"rate=(\d+)", mime)
                    pcm_rate = int(rate_m.group(1)) if rate_m else 24000
                    raw_tmp = out_wav + ".gem24.wav"
                    wrap_pcm16_to_wav(raw_bytes, raw_tmp, sample_rate=pcm_rate, channels=1)

                convert_audio_to_pcm_wav(ffmpeg_bin, raw_tmp, out_wav, sample_rate=44100)
                return f"gemini-tts:{model_name}:{voice_name}", []
            except urllib.error.HTTPError as exc:
                err_txt = exc.read().decode("utf-8", errors="replace")[:350]
                last_err = RuntimeError(f"Gemini TTS {model_name} HTTP {exc.code}: {err_txt}")
                if exc.code in retryable_codes and attempt < max_attempts:
                    delay_s = retry_delays[min(attempt - 1, len(retry_delays) - 1)]
                    print(
                        f"[TTS] Retry {attempt}/{max_attempts} provider=gemini-tts voice={voice_name} model={model_name} status={exc.code} wait={delay_s}s",
                        flush=True,
                    )
                    time.sleep(delay_s)
                    continue
                break
            except Exception as exc:
                last_err = exc
                if attempt < max_attempts:
                    delay_s = retry_delays[min(attempt - 1, len(retry_delays) - 1)]
                    print(
                        f"[TTS] Retry {attempt}/{max_attempts} provider=gemini-tts voice={voice_name} model={model_name} err={type(exc).__name__} wait={delay_s}s",
                        flush=True,
                    )
                    time.sleep(delay_s)
                    continue
                break

    raise last_err or RuntimeError("Gemini Native Audio TTS synthesis failed")


def _prepare_edge_clauses(
    tashkeel_text: str,
    is_seamless_tail_clause: bool = False,
    is_youtube: bool = False,
) -> List[Dict[str, Any]]:
    """
    Splits `narration_tashkeel` at breathing markers (`—`, `…`, `<break/>`) into Edge-TTS
    clauses with snappy viral documentary pauses on 9:16 (45-60ms) or measured pauses on 16:9.
    """
    raw = sanitize_arabic_for_tts(tashkeel_text, preserve_ssml_breaks=True)
    raw = re.sub(r"<break\s+[^>]*\/?>", " — ", raw, flags=re.IGNORECASE)
    parts = [p.strip() for p in re.split(r"\s*[—–]+\s*|(?<=…)\s+", raw) if p.strip()]
    if not parts:
        parts = [strip_ssml(raw)]

    clauses: List[Dict[str, Any]] = []
    for idx, part in enumerate(parts):
        clean_part = strip_ssml(part).replace("—", "").replace("–", "").strip()
        if not clean_part:
            continue
        is_last_part = idx == len(parts) - 1
        has_ellipsis = clean_part.endswith("…")
        clean_part = clean_part.rstrip("…").strip()
        if not clean_part:
            continue
        # Ground declarative pitch downward unless it's a question or seamless-loop bridge
        if not re.search(r"[.؟!؛:]$", clean_part):
            if is_last_part and is_seamless_tail_clause:
                pass
            else:
                clean_part = clean_part.rstrip("،,") + "."
        if is_last_part:
            pause_after_ms = 0
        elif is_youtube:
            pause_after_ms = 140 if has_ellipsis else 115
        else:
            pause_after_ms = VERTICAL_PAUSE_ELLIPSIS_MS if has_ellipsis else VERTICAL_PAUSE_COMMA_MS
        clauses.append({"text": clean_part, "pause_after_ms": pause_after_ms})

    return clauses


async def _edge_stream_clause(text: str, voice: str, rate: str, pitch: str) -> Tuple[bytes, List[Dict[str, Any]]]:
    import edge_tts

    try:
        comm = edge_tts.Communicate(
            text=text,
            voice=voice,
            rate=rate,
            pitch=pitch,
            boundary="WordBoundary",
        )
    except TypeError:
        comm = edge_tts.Communicate(text=text, voice=voice, rate=rate, pitch=pitch)

    audio_chunks = bytearray()
    words: List[Dict[str, Any]] = []
    async for chunk in comm.stream():
        ctype = chunk.get("type")
        if ctype == "audio" and chunk.get("data"):
            audio_chunks.extend(chunk["data"])
        elif ctype == "WordBoundary" and chunk.get("text"):
            start_ms = int(round(float(chunk.get("offset") or 0) / 10000.0))
            dur_ms = int(round(float(chunk.get("duration") or 0) / 10000.0))
            words.append(
                {
                    "word": str(chunk["text"]).strip(),
                    "startMs": start_ms,
                    "endMs": max(start_ms + 70, start_ms + dur_ms),
                }
            )
    if len(audio_chunks) < 256:
        raise RuntimeError("edge-tts returned empty audio stream")
    return bytes(audio_chunks), words


def synthesize_edge_scene(
    text: str,
    out_wav: str,
    ffmpeg_bin: str,
    ffprobe_bin: str,
    voice: str = DEFAULT_EDGE_VOICE,
    rate: str = DEFAULT_EDGE_RATE,
    pitch: str = DEFAULT_EDGE_PITCH,
    is_seamless_tail: bool = False,
    is_youtube: bool = False,
) -> Tuple[str, List[Dict[str, Any]]]:
    """
    Tier 3: Tuned Viral Documentary Edge TTS (`ar-SA-HamedNeural`, `rate="+14%"`, `pitch="-2Hz"`)
    fed with vocalized `narration_tashkeel` (pausal sukoon) and tight inter-clause timing.
    """
    clauses = _prepare_edge_clauses(
        text,
        is_seamless_tail_clause=is_seamless_tail,
        is_youtube=is_youtube,
    )
    if not clauses:
        raise ValueError("No speakable Arabic text for Edge TTS")

    seg_wavs: List[str] = []
    word_events: List[Dict[str, Any]] = []
    cursor_ms = 0

    for c_idx, clause in enumerate(clauses):
        audio_bytes: Optional[bytes] = None
        c_words: List[Dict[str, Any]] = []
        last_exc: Optional[Exception] = None

        for attempt in range(1, 4):
            try:
                audio_bytes, c_words = asyncio.run(
                    _edge_stream_clause(clause["text"], voice, rate, pitch)
                )
                break
            except Exception as exc:
                last_exc = exc
                if attempt < 3:
                    time.sleep(0.5 * attempt)

        if audio_bytes is None:
            raise last_exc or RuntimeError(f"Edge TTS failed on clause {c_idx}")

        seg_mp3 = f"{out_wav}.c{c_idx}.mp3"
        seg_wav = f"{out_wav}.c{c_idx}.wav"
        Path(seg_mp3).write_bytes(audio_bytes)
        convert_audio_to_pcm_wav(ffmpeg_bin, seg_mp3, seg_wav, sample_rate=44100)

        seg_audio, seg_sr = read_wav_float32(seg_wav)
        seg_tail = (
            (90 if clause["pause_after_ms"] > 0 else 160)
            if is_youtube
            else (VERTICAL_INTER_CLAUSE_TAIL_MS if clause["pause_after_ms"] > 0 else VERTICAL_SAFETY_TAIL_MS)
        )
        trimmed = trim_and_pad_scene_audio(
            seg_audio,
            seg_sr,
            lead_keep_ms=30 if is_youtube else 20,
            tail_buffer_ms=seg_tail,
        )
        write_wav_float32(seg_wav, trimmed, seg_sr)
        seg_dur_ms = probe_duration_ms(ffprobe_bin, seg_wav)

        for w in c_words:
            ws = cursor_ms + max(0, min(seg_dur_ms - 50, w["startMs"]))
            we = cursor_ms + max(ws - cursor_ms + 50, min(seg_dur_ms, w["endMs"]))
            word_events.append({"word": w["word"], "startMs": ws, "endMs": we})

        seg_wavs.append(seg_wav)
        cursor_ms += seg_dur_ms

        if clause["pause_after_ms"] > 0:
            gap_wav = f"{out_wav}.gap{c_idx}.wav"
            write_silence_wav(gap_wav, clause["pause_after_ms"], sr=44100)
            seg_wavs.append(gap_wav)
            cursor_ms += clause["pause_after_ms"]

    if len(seg_wavs) == 1:
        shutil.copyfile(seg_wavs[0], out_wav)
    else:
        concat_txt = out_wav + ".list.txt"
        Path(concat_txt).write_text(
            "\n".join(f"file '{Path(p).as_posix()}'" for p in seg_wavs),
            encoding="utf-8",
        )
        run_cmd(
            [
                ffmpeg_bin,
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                concat_txt,
                "-c",
                "copy",
                out_wav,
            ]
        )

    return f"edge-tts:{voice}", word_events


def synthesize_tiered_scenes(
    script: Dict[str, Any],
    runtime_cfg: Dict[str, Any],
    tmp_dir: Path,
    ffmpeg_bin: str,
    ffprobe_bin: str,
) -> Tuple[str, List[Dict[str, Any]], str, str, List[Dict[str, Any]]]:
    """
    Runs the highest-realism available TTS tier across the full episode so voice timbre
    remains 100% consistent across all scenes, with automatic fallback if a tier fails.
    Returns `(stitched_wav_path, scene_windows, resolved_engine, resolved_voice_label, raw_word_events)`.
    """
    scenes = script.get("scenes") or []
    if not scenes:
        raise ValueError("No scenes found in script.json")

    is_youtube = str(script.get("platform") or "").strip().lower() == "youtube"
    is_seamless_loop = (
        False
        if is_youtube
        else (True if script.get("seamless_loop") is None else bool(script.get("seamless_loop")))
    )

    pref = runtime_cfg["preferred_engine"]
    voice_locked = bool(runtime_cfg.get("voice_locked", True))
    allow_tier_fallback = os.environ.get("TRACK_A_ALLOW_VOICE_FALLBACK", "").strip() == "1"
    has_el = bool(runtime_cfg["elevenlabs_api_key"])
    has_gem = bool(runtime_cfg["gemini_api_key"])

    tier_order: List[str] = []
    if pref == "elevenlabs":
        if not has_el:
            raise RuntimeError("voice_engine='elevenlabs' locked but ELEVENLABS_API_KEY is missing")
        tier_order = ["elevenlabs"]
    elif pref == "gemini":
        if not has_gem:
            raise RuntimeError("voice_engine='gemini' locked but GEMINI_API_KEY is missing")
        tier_order = ["gemini"]
    elif pref == "edge":
        tier_order = ["edge"]
    else:
        if has_el and voice_locked and not allow_tier_fallback:
            tier_order = ["elevenlabs"]
        else:
            for cand in (["elevenlabs"] if has_el else []) + (["gemini"] if has_gem else []) + ["edge"]:
                if cand not in tier_order:
                    tier_order.append(cand)

    # Auto-enrich missing/sparse diacritization via Gemini when available
    if has_gem:
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from cloud_director import auto_tashkeel_scenes  # type: ignore

            auto_tashkeel_scenes(scenes, runtime_cfg["gemini_api_key"])
        except Exception as exc:
            print(f"[voice-engine] Auto-tashkeel check note: {exc}", flush=True)

    scene_texts: List[str] = []
    scene_word_counts: List[int] = []
    for sc in scenes:
        raw_tashkeel = str(
            sc.get("narration_tashkeel")
            or sc.get("spokenText")
            or sc.get("narration")
            or sc.get("displayText")
            or ""
        ).strip()
        cleaned = enforce_pausal_sukoon(sanitize_arabic_for_tts(raw_tashkeel, preserve_ssml_breaks=True))
        if not cleaned:
            raise ValueError(f"Scene {sc.get('id')} is missing narration text")
        scene_texts.append(cleaned)
        display_src = str(sc.get("narration") or sc.get("displayText") or cleaned).strip()
        wc = len([w for w in strip_ssml(display_src).split() if is_word_token(w)])
        scene_word_counts.append(max(1, wc))

    last_tier_err: Optional[Exception] = None

    for tier_name in tier_order:
        tier_dir = tmp_dir / f"tier-{tier_name}"
        tier_dir.mkdir(parents=True, exist_ok=True)
        print(f"[voice-engine] Selecting TTS tier: {tier_name}...", flush=True)

        try:
            slot_wavs: List[str] = []
            scene_windows: List[Dict[str, Any]] = []
            all_raw_words: List[Dict[str, Any]] = []
            cursor_ms = 0
            prev_chapter_title = ""
            resolved_label = tier_name

            for idx, sc in enumerate(scenes):
                scene_id = str(sc.get("id") or f"Scene{idx + 1:02d}")
                is_first = idx == 0
                is_last = idx == len(scenes) - 1
                ch_title = str(sc.get("chapterTitle") or "").strip()
                is_major_chapter_start = (
                    is_youtube
                    and idx > 0
                    and (bool(sc.get("isChapterStart")) or (len(ch_title) > 0 and ch_title != prev_chapter_title))
                )
                if ch_title:
                    prev_chapter_title = ch_title
                bumper_ms = CHAPTER_BUMPER_MS if is_major_chapter_start else 0

                raw_wav = str(tier_dir / f"{scene_id}-raw.wav")
                mastered_wav = str(tier_dir / f"{scene_id}-mastered.wav")
                tashkeel_txt = scene_texts[idx]

                if tier_name == "elevenlabs":
                    resolved_label, seg_words = synthesize_elevenlabs_scene(
                        strip_ssml(tashkeel_txt),
                        raw_wav,
                        ffmpeg_bin,
                        api_key=runtime_cfg["elevenlabs_api_key"],
                        voice_id=runtime_cfg["elevenlabs_voice_id"],
                        prev_text=strip_ssml(scene_texts[idx - 1]) if idx > 0 else "",
                        next_text=strip_ssml(scene_texts[idx + 1]) if not is_last else "",
                    )
                elif tier_name == "gemini":
                    resolved_label, seg_words = synthesize_gemini_scene(
                        strip_ssml(tashkeel_txt),
                        raw_wav,
                        ffmpeg_bin,
                        api_key=runtime_cfg["gemini_api_key"],
                        voice_name=runtime_cfg["gemini_tts_voice"],
                    )
                else:
                    resolved_label, seg_words = synthesize_edge_scene(
                        tashkeel_txt,
                        raw_wav,
                        ffmpeg_bin,
                        ffprobe_bin,
                        voice=runtime_cfg["edge_tts_voice"],
                        rate=runtime_cfg["edge_rate"],
                        pitch=runtime_cfg["edge_pitch"],
                        is_seamless_tail=(is_seamless_loop and is_last),
                        is_youtube=is_youtube,
                    )

                mastered_dur_ms, trim_lead_ms, atempo_factor = master_scene_with_ffmpeg(
                    ffmpeg_bin,
                    ffprobe_bin,
                    raw_wav,
                    mastered_wav,
                    is_first=is_first,
                    is_last=is_last,
                    is_seamless_loop=is_seamless_loop,
                    is_youtube=is_youtube,
                    word_count=scene_word_counts[idx],
                    scene_id=scene_id,
                )

                if bumper_ms > 0:
                    bumper_wav = str(tier_dir / f"{scene_id}-bumper.wav")
                    write_silence_wav(bumper_wav, bumper_ms, sr=44100)
                    slot_wavs.append(bumper_wav)

                slot_wavs.append(mastered_wav)
                speech_start_ms = cursor_ms + bumper_ms
                # Exclude trailing safety decay tail from active speechEndMs so Word-Pop stays locked to syllables
                tail_used_ms = (
                    VERTICAL_SAFETY_TAIL_MS
                    if not is_youtube
                    else (FINAL_TAIL_BUFFER_MS if is_last else INTERMEDIATE_TAIL_BUFFER_MS)
                )
                tail_trim_offset = max(0, tail_used_ms - (15 if not is_youtube else 40))
                speech_end_ms = speech_start_ms + max(180, mastered_dur_ms - tail_trim_offset)
                slot_end_ms = speech_start_ms + mastered_dur_ms

                for w in seg_words:
                    adj_s = max(0, int(round((w["startMs"] - trim_lead_ms) / max(1.0, atempo_factor))))
                    adj_e = max(adj_s + 35, int(round((w["endMs"] - trim_lead_ms) / max(1.0, atempo_factor))))
                    ws = speech_start_ms + min(max(0, mastered_dur_ms - 45), adj_s)
                    we = speech_start_ms + min(mastered_dur_ms, max(adj_s + 40, adj_e))
                    all_raw_words.append(
                        {
                            "word": w["word"],
                            "norm": normalize_arabic_token(w["word"]),
                            "startMs": ws,
                            "endMs": we,
                        }
                    )

                scene_windows.append(
                    {
                        "sceneId": scene_id,
                        "startMs": cursor_ms,
                        "speechStartMs": speech_start_ms,
                        "speechEndMs": speech_end_ms,
                        "slotEndMs": slot_end_ms,
                        "bumperMs": bumper_ms,
                    }
                )
                cursor_ms = slot_end_ms

                if tier_name == "edge" and not is_last:
                    time.sleep(0.20)

            stitched_wav = str(tmp_dir / "stitched_mastered.wav")
            if len(slot_wavs) == 1:
                shutil.copyfile(slot_wavs[0], stitched_wav)
            else:
                list_path = str(tmp_dir / "concat-mastered.txt")
                Path(list_path).write_text(
                    "\n".join(f"file '{Path(p).as_posix()}'" for p in slot_wavs),
                    encoding="utf-8",
                )
                run_cmd(
                    [
                        ffmpeg_bin,
                        "-y",
                        "-f",
                        "concat",
                        "-safe",
                        "0",
                        "-i",
                        list_path,
                        "-c",
                        "copy",
                        stitched_wav,
                    ]
                )

            tts_parts = resolved_label.split(":")
            tts_provider = tts_parts[0] if tts_parts else tier_name
            tts_voice = tts_parts[-1] if len(tts_parts) >= 2 else tier_name
            print(
                f"[TTS] Active provider={tts_provider} voice={tts_voice} label={resolved_label}",
                flush=True,
            )
            print(
                f"[voice-engine] Synthesized {len(scenes)} scenes cleanly via {resolved_label} ({cursor_ms}ms).",
                flush=True,
            )
            return stitched_wav, scene_windows, tier_name, resolved_label, all_raw_words

        except Exception as exc:
            last_tier_err = exc
            print(
                f"[TTS] Tier '{tier_name}' failed ({exc}); falling back to next tier...",
                flush=True,
            )

    raise last_tier_err or RuntimeError("All TTS tiers failed")


def encode_final_mp3(ffmpeg_bin: str, in_wav: str, out_mp3: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(out_mp3)), exist_ok=True)
    run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            in_wav,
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


def master_external_voice_to_mp3(ffmpeg_bin: str, in_audio: str, out_mp3: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(out_mp3)), exist_ok=True)
    try:
        run_cmd(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                in_audio,
                "-af",
                STUDIO_MASTERING_CHAIN,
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
    except Exception as exc:
        print(
            f"[voice-master] Warning: FFmpeg mastering failed on {in_audio} ({exc}); copying raw audio safely.",
            flush=True,
        )
        encode_final_mp3(ffmpeg_bin, in_audio, out_mp3)


def transcribe_whisper_words(audio_path: str, initial_prompt: str) -> Optional[List[Dict[str, Any]]]:
    try:
        from faster_whisper import WhisperModel
    except Exception:
        return None

    print("[voice-align] Running faster-whisper (small, int8, ar) word alignment...", flush=True)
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
    if min_len >= 3 and (min_len / max_len) >= 0.55 and (a in b or b in a):
        return 0.85
    return difflib.SequenceMatcher(None, a, b).ratio()


def align_words_dp(
    target_tokens: List[str],
    aligned_source_words: List[Dict[str, Any]],
    window_start_ms: int,
    window_end_ms: int,
) -> Tuple[List[Tuple[int, int]], int]:
    """
    Monotonic Needleman-Wunsch alignment mapping clean display words onto Whisper or Edge
    WordBoundary timestamps, interpolating unmatched spans proportionally by bare Arabic chars.
    """
    m = len(target_tokens)
    if m == 0:
        return [], 0

    window_end_ms = max(window_start_ms + m * 60, window_end_ms)
    target_norms = [normalize_arabic_token(t) for t in target_tokens]

    k = len(aligned_source_words)
    matched: List[Optional[Tuple[int, int]]] = [None] * m
    matched_count = 0

    if k > 0:
        dp = np.zeros((m + 1, k + 1), dtype=np.float64)
        back = np.zeros((m + 1, k + 1), dtype=np.int8)

        for i in range(1, m + 1):
            for j in range(1, k + 1):
                sim = token_similarity(target_norms[i - 1], aligned_source_words[j - 1]["norm"])
                pos_penalty = 0.18 * abs((i / m) - (j / k)) if (m > 3 and k > 3) else 0.0
                score_match = dp[i - 1, j - 1] + ((sim - pos_penalty) if sim >= 0.46 else -0.55)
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
                sim = token_similarity(target_norms[i - 1], aligned_source_words[j - 1]["norm"])
                if sim >= 0.46:
                    ws = max(window_start_ms, min(window_end_ms - 50, aligned_source_words[j - 1]["startMs"]))
                    we = max(ws + 50, min(window_end_ms, aligned_source_words[j - 1]["endMs"]))
                    matched[i - 1] = (ws, we)
                    matched_count += 1
                i -= 1
                j -= 1
            elif move == 2:
                i -= 1
            else:
                j -= 1

    prev_end = window_start_ms
    for idx in range(m):
        if matched[idx] is not None:
            s, e = matched[idx]  # type: ignore[misc]
            s = max(prev_end, s)
            e = max(s + 45, min(window_end_ms, e))
            matched[idx] = (s, e)
            prev_end = e

    first_matched = next((idx for idx in range(m) if matched[idx] is not None), m)
    if 0 < first_matched < m:
        anchor_start = matched[first_matched][0]  # type: ignore[index]
        if anchor_start - window_start_ms < first_matched * 75:
            idx = first_matched
            while idx < m:
                if matched[idx] is not None and matched[idx][0] - window_start_ms < idx * 75:  # type: ignore[index]
                    matched[idx] = None
                    matched_count = max(0, matched_count - 1)
                    idx += 1
                else:
                    break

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
    proc = subprocess.run(
        [ffmpeg_bin, "-i", audio_path, "-af", "silencedetect=noise=-42dB:d=0.20", "-f", "null", "-"],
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
        clean = strip_ssml(str(sc.get("narration") or sc.get("displayText") or sc.get("spokenText") or ""))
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
                "speechStartMs": boundaries[i],
                "speechEndMs": boundaries[i + 1],
                "slotEndMs": boundaries[i + 1],
            }
        )
    return windows


def build_timings_json(
    slug: str,
    voice_label: str,
    voice_engine: str,
    fps: int,
    audio_duration_ms: int,
    scenes: List[Dict[str, Any]],
    scene_windows: List[Dict[str, Any]],
    aligned_source_words: List[Dict[str, Any]],
    is_seamless_loop: bool = False,
    is_youtube: bool = False,
) -> Dict[str, Any]:
    outro_settle_frames = 0 if is_seamless_loop else int(round(0.18 * fps))
    outro_fade_frames = 0 if is_seamless_loop else max(3, int(round((FINAL_FADE_OUT_MS / 1000.0) * fps)))
    comp_tail_ms = 0 if is_seamless_loop else (COMPOSITION_TAIL_BUFFER_MS if is_youtube else VERTICAL_SAFETY_TAIL_MS)

    # Strict formula: durationInFrames = Math.ceil((actualMasteredAudioMs + comp_tail_ms) / 1000 * fps)
    total_frames = int(math.ceil(((audio_duration_ms + comp_tail_ms) / 1000.0) * fps))
    base_audio_frames = int(math.ceil((audio_duration_ms / 1000.0) * fps))
    loop_tail_frames = 0 if is_seamless_loop else max(1, total_frames - base_audio_frames)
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

        display_text = strip_ssml(str(sc.get("narration") or sc.get("displayText") or sc.get("spokenText") or ""))
        tashkeel_text = strip_ssml(str(sc.get("narration_tashkeel") or sc.get("spokenText") or display_text))
        display_tokens = [w for w in display_text.split() if is_word_token(w)]
        tashkeel_tokens = [w for w in tashkeel_text.split() if is_word_token(w)]
        if tashkeel_tokens and len(display_tokens) != len(tashkeel_tokens):
            print(
                f"[voice-align] WARNING {sc['id']}: narration ({len(display_tokens)}w) != narration_tashkeel ({len(tashkeel_tokens)}w).",
                file=sys.stderr,
                flush=True,
            )
        total_words += len(display_tokens)

        slice_words = [
            w
            for w in aligned_source_words
            if ((w["startMs"] + w["endMs"]) * 0.5) >= max(s_start_ms, s_speech_start_ms - 15)
            and ((w["startMs"] + w["endMs"]) * 0.5) <= min(s_slot_end_ms, s_speech_end_ms + 30)
        ]

        aligned_spans, matched_count = align_words_dp(
            display_tokens, slice_words, s_speech_start_ms, s_speech_end_ms
        )
        total_matched += matched_count

        is_last = idx == len(scenes) - 1
        sc_start_frame = 0 if idx == 0 else scene_timings[-1]["endFrame"]
        sc_end_ms = total_ms if is_last else s_slot_end_ms
        # Each intermediate scene slot already carries 200ms natural tail buffer; ceil keeps final syllable intact
        sc_end_frame = (
            total_frames
            if is_last
            else max(sc_start_frame + 2, int(math.ceil((s_slot_end_ms / 1000.0) * fps)))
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
        f"[voice-align] Aligned {total_matched}/{total_words} display words ({match_ratio:.0%}).",
        flush=True,
    )

    return {
        "slug": slug,
        "voice": voice_label,
        "voiceEngine": voice_engine,
        "fps": fps,
        "totalMs": total_ms,
        "audioDurationMs": audio_duration_ms,
        "tailBufferMs": comp_tail_ms,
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
    parser = argparse.ArgumentParser(description="Athar Studio Tiered Human Documentary TTS + Mastering Engine")
    parser.add_argument("--script", required=True, help="Path to src/videos/<slug>/script.json")
    parser.add_argument("--ref", default="", help="Legacy optional voice-ref path (unused by Tier 1-3)")
    parser.add_argument("--out-audio", required=True, help="Output mastered MP3 path")
    parser.add_argument("--out-timings", required=True, help="Output timings.json path")
    parser.add_argument("--fps", type=int, default=0, help="Composition FPS (0 = auto: 60 for 9:16 vertical, 30 for 16:9 youtube)")
    parser.add_argument("--align-only", default="", help="Existing audio file to master & align without TTS synthesis")
    parser.add_argument("--engine", default="", help="Optional engine override: auto|elevenlabs|gemini|edge")
    parser.add_argument("--voice", default="", help="Optional Edge TTS voice override")
    parser.add_argument("--rate", default="", help="Optional Edge TTS rate override")
    parser.add_argument("--pitch", default="", help="Optional Edge TTS pitch override")
    parser.add_argument("--elevenlabs-voice-id", default="", help="Optional ElevenLabs Voice ID override")
    parser.add_argument("--gemini-voice", default="", help="Optional Gemini TTS Voice name override")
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
    runtime_cfg = resolve_voice_runtime_config(script, args)

    with tempfile.TemporaryDirectory(prefix=f"athar-voice-{slug}-") as tmp:
        tmp_dir = Path(tmp)
        raw_word_events: List[Dict[str, Any]] = []

        if args.align_only:
            align_audio = os.path.abspath(args.align_only)
            if not os.path.isfile(align_audio):
                raise FileNotFoundError(f"Audio file for --align-only not found: {align_audio}")
            if os.path.abspath(args.out_audio) != align_audio:
                master_external_voice_to_mp3(ffmpeg_bin, align_audio, args.out_audio)
            audio_duration_ms = probe_duration_ms(ffprobe_bin, args.out_audio)
            scene_windows = infer_scene_windows_from_audio(
                ffmpeg_bin, args.out_audio, audio_duration_ms, scenes
            )
            voice_engine = "human-voice-override"
            voice_label = "human-voice-override"
        else:
            stitched_wav, scene_windows, voice_engine, voice_label, raw_word_events = synthesize_tiered_scenes(
                script, runtime_cfg, tmp_dir, ffmpeg_bin, ffprobe_bin
            )
            encode_final_mp3(ffmpeg_bin, stitched_wav, args.out_audio)
            audio_duration_ms = probe_duration_ms(ffprobe_bin, args.out_audio)

        full_display_prompt = " ".join(
            strip_ssml(str(s.get("narration") or s.get("displayText") or s.get("spokenText") or ""))
            for s in scenes
        ).strip()
        whisper_words = transcribe_whisper_words(args.out_audio, full_display_prompt)
        aligned_source_words = whisper_words if whisper_words is not None else raw_word_events

        is_youtube = str(script.get("platform") or "").strip().lower() == "youtube"
        is_seamless_loop = (
            False
            if is_youtube
            else (True if script.get("seamless_loop") is None else bool(script.get("seamless_loop")))
        )
        timings = build_timings_json(
            slug=slug,
            voice_label=voice_label,
            voice_engine=voice_engine,
            fps=resolved_fps,
            audio_duration_ms=audio_duration_ms,
            scenes=scenes,
            scene_windows=scene_windows,
            aligned_source_words=aligned_source_words,
            is_seamless_loop=is_seamless_loop,
            is_youtube=is_youtube,
        )

    out_timings_path = Path(args.out_timings)
    out_timings_path.parent.mkdir(parents=True, exist_ok=True)
    out_timings_path.write_text(json.dumps(timings, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[voice-engine] Done ({voice_label}): {args.out_audio} ({audio_duration_ms}ms) & {args.out_timings} ({timings['totalFrames']} frames @ {resolved_fps}fps)",
        flush=True,
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[voice-engine] Fatal error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
