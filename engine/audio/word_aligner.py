"""Millisecond Word-Level Timestamp Alignment Engine (`faster-whisper` + logged fallback).

Produces `word_timings.json` binding:
- Exact millisecond `start` / `end` timestamps for every spoken Arabic word
- Exact `trigger_sec` / `trigger_ms` for every `motion_beat.trigger_word`
- Exact `music_drop_sec` landing cleanly at the END of the `silence_intro: true` sentence (never mid-word)
- Exact `start_sec` / `end_sec` bounds for all 3 `viral_spinoffs`
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import difflib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from typing import Any, Callable, Sequence

import numpy as np

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from engine.core.locks import probe_audio_duration_sec  # noqa: E402

_LOGGER = logging.getLogger(__name__)

_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_PUNCT_RE = re.compile(r"""[.,،؛:!؟?"'«»“”‘’()\-—–…\[\]{}_]""")
_ARABIC_INDIC_TRANS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
_SENTENCE_END_PUNCT = (".", "!", "؟", "?")

TTS_INSTRUCTION_LEAK_PHRASES: tuple[str, ...] = (
    "اقرأ بصوت",
    "وثائقي عربي",
    "الميكروفون",
    "طبقة صوتية",
    "نفس النبرة",
    "مخارج حروف",
    "راو وثائقي",
)

WhisperTranscriber = Callable[[str, str, str], list[dict[str, Any]]]


class TTSInstructionLeakError(RuntimeError):
    """Raised when post-TTS Whisper sanity check detects leaked style instructions spoken aloud."""

    def __init__(self, matched_phrases: Sequence[str], opening_excerpt: str) -> None:
        self.matched_phrases = list(matched_phrases)
        self.opening_excerpt = opening_excerpt
        super().__init__(
            f"TTS instruction leak detected in opening words ({self.matched_phrases}): {opening_excerpt!r}. "
            "Regenerate voice.mp3 using clean narration text ONLY inside Gemini TTS `contents`."
        )


def _normalize_leak_text(text: str) -> str:
    return (
        normalize_align_token(text)
        .replace("ئ", "ي")
        .replace("ؤ", "و")
        .replace("ء", "")
    )


def detect_tts_instruction_leak(
    transcribed_words: Sequence[dict[str, Any] | str],
    *,
    max_opening_words: int = 6,
) -> list[str]:
    """
    Inspect the opening transcribed words from `faster-whisper` (first 6 words by default)
    and return any leaked Arabic TTS instruction phrases detected.
    """
    opening_tokens: list[str] = []
    for item in list(transcribed_words)[: max(1, max_opening_words)]:
        raw_tok = item.get("word") if isinstance(item, dict) else str(item)
        norm_tok = _normalize_leak_text(str(raw_tok or ""))
        if norm_tok:
            opening_tokens.append(norm_tok)
    if not opening_tokens:
        return []
    joined = " ".join(opening_tokens)
    hits: list[str] = []
    for phrase in TTS_INSTRUCTION_LEAK_PHRASES:
        norm_phrase = " ".join(_normalize_leak_text(tok) for tok in phrase.split() if _normalize_leak_text(tok))
        if norm_phrase and norm_phrase in joined:
            hits.append(phrase)
    return hits


@dataclass
class WordTiming:
    """Single word aligned to the mastered voice stem at millisecond precision."""

    word: str
    normalized: str
    scene_id: str
    word_index: int
    start: float
    end: float
    start_ms: int
    end_ms: int
    probability: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def normalize_align_token(token: str | None) -> str:
    """Normalize Arabic/Latin/numeric token strictly inside the comparison key for Whisper-to-display matching.

    Preserves hamzas untouched in `display_text`; folds `أ/إ/آ/ٱ -> ا`, `ة -> ه`, `ى -> ي`, and strips
    tashkeel/tatweel/punctuation only while computing alignment equality.
    """
    s = str(token or "").translate(_ARABIC_INDIC_TRANS)
    s = _DIACRITICS_RE.sub("", s)
    s = re.sub(r"[أإآٱ]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    s = _PUNCT_RE.sub("", s).lower().strip()
    return s


ALLOWED_TRIGGER_EVENT_ACTIONS: frozenset[str] = frozenset(
    {
        "reveal_prop",
        "highlight_word",
        "draw_circle",
        "cross_out",
        "pop_number",
        "stamp",
        "music_dip",
    }
)

_NUM_ONES_NORM: dict[str, int] = {
    "صفر": 0, "واحد": 1, "واحده": 1, "اثنان": 2, "اثنين": 2,
    "ثلاث": 3, "ثلاثه": 3, "اربع": 4, "اربعه": 4,
    "خمس": 5, "خمسه": 5, "ست": 6, "سته": 6,
    "سبع": 7, "سبعه": 7, "ثمان": 8, "ثماني": 8, "ثمانيه": 8,
    "تسع": 9, "تسعه": 9,
}
_NUM_TEENS_NORM: dict[str, int] = {
    "عشر": 10, "عشره": 10,
    "احد عشر": 11, "احدي عشره": 11, "اثنا عشر": 12, "اثني عشر": 12,
    "ثلاثه عشر": 13, "اربعه عشر": 14, "خمسه عشر": 15,
    "سته عشر": 16, "سبعه عشر": 17, "ثمانيه عشر": 18, "تسعه عشر": 19,
}
_NUM_TENS_NORM: dict[str, int] = {
    "عشرون": 20, "عشرين": 20, "ثلاثون": 30, "ثلاثين": 30,
    "اربعون": 40, "اربعين": 40, "خمسون": 50, "خمسين": 50,
    "ستون": 60, "ستين": 60, "سبعون": 70, "سبعين": 70,
    "ثمانون": 80, "ثمانين": 80, "تسعون": 90, "تسعين": 90,
}
_NUM_HUNDREDS_NORM: dict[str, int] = {
    "ميه": 100, "مئه": 100, "مائه": 100,
    "ميتان": 200, "مئتان": 200, "مائتان": 200, "ميتين": 200, "مئتين": 200, "مائتين": 200,
    "ثلاثمئه": 300, "ثلاثمائه": 300, "ثلاثميه": 300,
    "اربعمئه": 400, "اربعمائه": 400, "خمسمئه": 500, "خمسمائه": 500,
    "ستمئه": 600, "ستمائه": 600, "سبعمئه": 700, "سبعمائه": 700,
    "ثمانمئه": 800, "ثمانمائه": 800, "تسعمئه": 900, "تسعمائه": 900,
    "الف": 1000, "الفان": 2000, "الفين": 2000,
}
_SINGLE_AR_NUM_WORD_MAP: dict[str, int] = {
    **_NUM_ONES_NORM,
    "عشر": 10,
    "عشره": 10,
    **_NUM_TENS_NORM,
    **_NUM_HUNDREDS_NORM,
}


def strip_arabic_trigger_prefixes(norm_token: str) -> str:
    """Strip common Arabic proclitics (`و`, `ف`, `ب`, `ل`, `ك`) and definite article (`ال`) safely."""
    s = norm_token
    # Strip single proclitic before `ال` (e.g., `والفخ` -> `الفخ` -> `فخ`, `بالقرار` -> `قرار`)
    if len(s) >= 5 and s[0] in ("و", "ف", "ب", "ل", "ك") and s[1:3] == "ال":
        s = s[3:]
    elif len(s) >= 4 and s.startswith("ال"):
        s = s[2:]
    elif len(s) >= 4 and s[0] in ("و", "ف", "ب", "ل") and not s.startswith(("لا", "لي", "لم", "لن")):
        # Strip proclitic `و` / `ف` / `ب` on non-trivial stems (preserve 2-letter roots & `لا`)
        if s[0] in ("و", "ف") or (s[0] == "ب" and len(s) >= 4):
            s = s[1:]
    # Also handle `لل` (e.g. `للقرار` -> `قرار`)
    if len(s) >= 4 and s.startswith("لل"):
        s = s[2:]
    return s


def _token_to_int_if_numeric(token: str) -> int | None:
    norm = normalize_align_token(token).replace("%", "").replace("٪", "").replace(",", "")
    if not norm:
        return None
    if re.fullmatch(r"\d+", norm):
        try:
            return int(norm)
        except ValueError:
            return None
    stripped = strip_arabic_trigger_prefixes(norm)
    for cand in (norm, stripped):
        if cand in _SINGLE_AR_NUM_WORD_MAP:
            return _SINGLE_AR_NUM_WORD_MAP[cand]
    # Also strip leading `و`/`ف`/`ب` on short number words like `ومئتين`, `بتسعين`
    if len(norm) >= 4 and norm[0] in ("و", "ف", "ب"):
        tail = norm[1:]
        if tail in _SINGLE_AR_NUM_WORD_MAP:
            return _SINGLE_AR_NUM_WORD_MAP[tail]
    return None


def trigger_tokens_match(query_word: str, spoken_word: str) -> bool:
    """Robust Arabic keyword matching: strips diacritics, `ال`, `و`/`ف`/`ب`, and matches digits <-> Arabic number words."""
    qn = normalize_align_token(query_word)
    sn = normalize_align_token(spoken_word)
    if not qn or not sn:
        return False
    if qn == sn:
        return True
    qs = strip_arabic_trigger_prefixes(qn)
    ss = strip_arabic_trigger_prefixes(sn)
    if qs and ss and qs == ss:
        return True
    # Digits <-> Arabic number words (e.g. "200" <-> "مئتين"/"مئتان", "90" <-> "تسعين"/"تسعون")
    q_num = _token_to_int_if_numeric(query_word)
    s_num = _token_to_int_if_numeric(spoken_word)
    if q_num is not None and s_num is not None and q_num == s_num:
        return True
    # Tolerate proclitic/suffix attachment for roots >= 3 chars (never match tiny 1-2 char particles loosely)
    if len(qs) >= 3 and len(ss) >= 3 and (qs in ss or ss in qs):
        return True
    return False


def resolve_trigger_word_events(
    scenes: Sequence[dict[str, Any]],
    word_timings: Sequence[WordTiming],
    *,
    fps: int = 30,
) -> int:
    """Resolve optional `events` arrays on scenes & motion_beats via `trigger_word` (NEVER `word_index`).

    Each event restricts `action` to `{ reveal_prop, highlight_word, draw_circle, cross_out, pop_number, stamp, music_dip }`,
    matches normalized Arabic words (diacritics, `ال`, `و`, digits <-> Arabic words), and sets:
        trigger_frame = max(0, round(matched_start_sec * fps) - lead_frames)
    Returns count of resolved events.
    """
    safe_fps = max(1, int(fps))
    words_by_scene: dict[str, list[WordTiming]] = {}
    for wt in word_timings:
        words_by_scene.setdefault(wt.scene_id, []).append(wt)

    resolved_count = 0

    def _resolve_event_list(
        raw_events: Any,
        sc_words: list[WordTiming],
        fallback_start_sec: float,
    ) -> list[dict[str, Any]]:
        nonlocal resolved_count
        if not isinstance(raw_events, list):
            return []
        out_events: list[dict[str, Any]] = []
        for ev in raw_events:
            if not isinstance(ev, dict):
                continue
            action = str(ev.get("action") or "").strip().lower()
            trig = str(ev.get("trigger_word") or "").strip()
            if not trig or action not in ALLOWED_TRIGGER_EVENT_ACTIONS:
                continue
            try:
                lead_frames = max(0, min(6, int(ev.get("lead_frames", 2))))
            except Exception:
                lead_frames = 2

            trig_tokens = [t for t in trig.split() if normalize_align_token(t)]
            matched_wt: WordTiming | None = None

            # 1) Multi-word or single-word scan inside current scene first
            pool = sc_words if sc_words else list(word_timings)
            if len(trig_tokens) == 1:
                for wt in pool:
                    if trigger_tokens_match(trig_tokens[0], wt.word):
                        matched_wt = wt
                        break
            elif len(trig_tokens) > 1:
                for i in range(len(pool) - len(trig_tokens) + 1):
                    if all(trigger_tokens_match(trig_tokens[k], pool[i + k].word) for k in range(len(trig_tokens))):
                        matched_wt = pool[i]
                        break
                if matched_wt is None:
                    for wt in pool:
                        if trigger_tokens_match(trig_tokens[0], wt.word):
                            matched_wt = wt
                            break

            if matched_wt is not None:
                trig_sec = round(matched_wt.start, 3)
                raw_frame = int(round(trig_sec * safe_fps))
                trig_frame = max(0, raw_frame - lead_frames)
                resolved_ev = {
                    **ev,
                    "trigger_word": trig,
                    "action": action,
                    "lead_frames": lead_frames,
                    "trigger_sec": trig_sec,
                    "trigger_ms": int(round(trig_sec * 1000)),
                    "trigger_frame": trig_frame,
                    "matched_word": matched_wt.word,
                    "matched_exactly": True,
                }
            else:
                raw_frame = int(round(max(0.0, fallback_start_sec) * safe_fps))
                trig_frame = max(0, raw_frame - lead_frames)
                resolved_ev = {
                    **ev,
                    "trigger_word": trig,
                    "action": action,
                    "lead_frames": lead_frames,
                    "trigger_sec": round(max(0.0, fallback_start_sec), 3),
                    "trigger_ms": int(round(max(0.0, fallback_start_sec) * 1000)),
                    "trigger_frame": trig_frame,
                    "matched_word": None,
                    "matched_exactly": False,
                }
            out_events.append(resolved_ev)
            resolved_count += 1
        return out_events

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        sc_words = words_by_scene.get(sid, [])
        sc_start = sc_words[0].start if sc_words else 0.0
        if isinstance(sc.get("events"), list):
            sc["events"] = _resolve_event_list(sc["events"], sc_words, sc_start)
        for beat in sc.get("motion_beats") or []:
            if isinstance(beat, dict) and isinstance(beat.get("events"), list):
                b_start = float(beat.get("trigger_sec") if isinstance(beat.get("trigger_sec"), (int, float)) else sc_start)
                beat["events"] = _resolve_event_list(beat["events"], sc_words, b_start)

    return resolved_count


def _token_sim(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if min(len(a), len(b)) >= 3 and (a in b or b in a):
        return 0.85
    return difflib.SequenceMatcher(None, a, b).ratio()


def _tokenize_display_text(text: str) -> list[str]:
    clean = _DIACRITICS_RE.sub("", str(text or "")).strip()
    return [tok for tok in clean.split() if normalize_align_token(tok)]


def _find_ffmpeg_bin() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and os.path.isfile(env_bin):
        return env_bin
    found = shutil.which("ffmpeg")
    if found:
        return found
    for cand in (
        _REPO_ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg.exe",
        _REPO_ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg",
    ):
        if cand.is_file():
            return str(cand)
    raise FileNotFoundError("FFmpeg binary not found (checked FFMPEG_BIN, PATH, node_modules/ffmpeg-static).")


def decode_audio_to_float32_pcm(
    audio_path: str | Path,
    *,
    sample_rate: int = 16000,
    ffmpeg_bin: str | None = None,
) -> np.ndarray:
    """Decode any audio file via FFmpeg subprocess into a 16kHz mono float32 NumPy waveform in [-1, 1].

    Completely bypasses PyAV (`av.open(..., metadata_errors="ignore")`) inside `faster-whisper`.
    """
    src = Path(audio_path)
    if not src.is_file():
        raise FileNotFoundError(f"Audio file not found for FFmpeg PCM decode: {src}")
    exe = ffmpeg_bin or _find_ffmpeg_bin()
    sr = max(8000, int(sample_rate))
    cmd = [
        exe,
        "-y",
        "-i",
        str(src),
        "-ar",
        str(sr),
        "-ac",
        "1",
        "-f",
        "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        err_tail = (proc.stderr or b"").decode("utf-8", errors="replace")[-600:]
        raise RuntimeError(f"FFmpeg PCM decode failed ({proc.returncode}) for {src}: {err_tail}")
    if not proc.stdout or len(proc.stdout) < 4:
        raise RuntimeError(f"FFmpeg PCM decode returned empty waveform for {src}.")
    # Ensure buffer length is an exact multiple of 4 bytes (float32)
    usable_len = (len(proc.stdout) // 4) * 4
    audio = np.frombuffer(proc.stdout[:usable_len], dtype=np.float32).copy()
    if audio.size == 0 or not np.all(np.isfinite(audio)):
        audio = np.nan_to_num(audio, nan=0.0, posinf=1.0, neginf=-1.0).astype(np.float32, copy=False)
    peak = float(np.max(np.abs(audio))) if audio.size > 0 else 0.0
    if peak > 1.0:
        audio = (audio / peak).astype(np.float32, copy=False)
    return np.clip(audio, -1.0, 1.0).astype(np.float32, copy=False)


_LAST_DECODED_AUDIO_SEC: float | None = None


def transcribe_with_faster_whisper(
    audio_path: str | Path,
    model_size: str = "small",
    initial_prompt: str = "",
) -> list[dict[str, Any]]:
    """
    Run free, open-source `faster-whisper` on CPU (`word_timestamps=True`, `language="ar"`).
    Decodes audio via FFmpeg to a 16kHz mono `float32` NumPy waveform so `PyAV` `av.open(metadata_errors=...)`
    is NEVER invoked. Also caches `len(audio_np) / 16000.0` so alignment timestamps clamp strictly to real audio EOF.
    """
    global _LAST_DECODED_AUDIO_SEC
    resolved_model = model_size if model_size in ("tiny", "base", "small", "medium") else "small"
    from faster_whisper import WhisperModel  # type: ignore[import-not-found]

    audio_np = decode_audio_to_float32_pcm(audio_path, sample_rate=16000)
    _LAST_DECODED_AUDIO_SEC = round(float(len(audio_np)) / 16000.0, 4) if len(audio_np) > 0 else None
    cpu_threads = os.cpu_count() or 2
    _LOGGER.info(
        "[word-aligner] Loading faster-whisper model=%s device=cpu compute_type=int8 cpu_threads=%d beam_size=1 language=ar samples=%d",
        resolved_model,
        cpu_threads,
        int(audio_np.size),
    )
    model = WhisperModel(resolved_model, device="cpu", compute_type="int8", cpu_threads=cpu_threads)
    segments, _info = model.transcribe(
        audio_np,
        language="ar",
        word_timestamps=True,
        vad_filter=True,
        beam_size=1,
        condition_on_previous_text=False,
        initial_prompt=initial_prompt or None,
    )

    words: list[dict[str, Any]] = []
    for seg in segments:
        for w in getattr(seg, "words", None) or []:
            tok = str(getattr(w, "word", "") or "").strip()
            if not tok or not normalize_align_token(tok):
                continue
            start_s = max(0.0, float(getattr(w, "start", 0.0)))
            end_s = max(start_s + 0.04, float(getattr(w, "end", start_s + 0.08)))
            prob = getattr(w, "probability", None)
            words.append(
                {
                    "word": tok,
                    "start": round(start_s, 3),
                    "end": round(end_s, 3),
                    "probability": round(float(prob), 3) if prob is not None else None,
                }
            )
    if not words:
        raise RuntimeError(f"faster-whisper returned zero word timestamps for {audio_path}.")
    return words


def proportional_word_timings(
    scenes: Sequence[dict[str, Any]],
    total_duration_sec: float,
) -> list[WordTiming]:
    """
    Deterministic proportional fallback mapper used ONLY when `faster-whisper` fails
    in a constrained environment. Distributes duration proportionally by bare Arabic character weight.
    """
    safe_total = max(0.5, float(total_duration_sec))
    tokens_with_scene: list[tuple[str, str, int]] = []
    weights: list[int] = []

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        toks = _tokenize_display_text(disp)
        for w_idx, tok in enumerate(toks):
            norm = normalize_align_token(tok)
            tokens_with_scene.append((sid, tok, w_idx))
            # Slight extra weight for sentence-ending punctuation pause
            punct_bonus = 2 if tok.endswith(_SENTENCE_END_PUNCT) else (1 if tok.endswith(("،", "؛", "—")) else 0)
            weights.append(max(2, len(norm)) + punct_bonus)

    if not tokens_with_scene:
        return []

    total_w = float(max(1, sum(weights)))
    cursor = 0.0
    out: list[WordTiming] = []
    for i, ((sid, tok, w_idx), w_val) in enumerate(zip(tokens_with_scene, weights)):
        span = (w_val / total_w) * safe_total
        start_s = cursor
        end_s = safe_total if i == len(tokens_with_scene) - 1 else min(safe_total, start_s + max(0.05, span))
        cursor = end_s
        out.append(
            WordTiming(
                word=tok,
                normalized=normalize_align_token(tok),
                scene_id=sid,
                word_index=w_idx,
                start=round(start_s, 3),
                end=round(end_s, 3),
                start_ms=int(round(start_s * 1000)),
                end_ms=int(round(end_s * 1000)),
                probability=None,
            )
        )
    return out


def _align_display_tokens_to_whisper_words(
    scenes: Sequence[dict[str, Any]],
    whisper_words: Sequence[dict[str, Any]],
    total_duration_sec: float,
) -> list[WordTiming]:
    """
    Monotonic alignment mapping every `display_text` token across all scenes onto
    exact `faster-whisper` word timestamps (interpolating unmatched spans like digits e.g. `1634`
    between neighboring matched anchors).
    """
    flat: list[tuple[str, str, int]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        disp = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        for w_idx, tok in enumerate(_tokenize_display_text(disp)):
            flat.append((sid, tok, w_idx))

    if not flat:
        return []

    m = len(flat)
    k = len(whisper_words)
    if k == 0:
        return proportional_word_timings(scenes, total_duration_sec)

    # Strict audio EOF clamp: NEVER allow Whisper timestamp drift past actual audio duration!
    safe_total = max(0.04, float(total_duration_sec))
    w_norms = [normalize_align_token(w.get("word")) for w in whisper_words]
    t_norms = [normalize_align_token(tok) for _, tok, _ in flat]

    clamped_whisper: list[tuple[float, float, float | None]] = []
    for w in whisper_words:
        ws = max(0.0, min(safe_total, float(w["start"])))
        we = max(ws, min(safe_total, float(w["end"])))
        clamped_whisper.append((ws, we, w.get("probability")))

    def _run_greedy() -> tuple[list[tuple[float, float, float | None] | None], int]:
        arr: list[tuple[float, float, float | None] | None] = [None] * m
        cur_j = 0
        hits = 0
        for i in range(m):
            tn = t_norms[i]
            if not tn:
                continue
            search_end = min(k, cur_j + 14)
            best_j = -1
            best_sim = 0.0
            for j in range(cur_j, search_end):
                sim = _token_sim(tn, w_norms[j])
                if sim > best_sim:
                    best_sim = sim
                    best_j = j
                    if sim == 1.0:
                        break
            if best_j >= 0 and best_sim >= 0.58:
                arr[i] = clamped_whisper[best_j]
                cur_j = best_j + 1
                hits += 1
        return arr, hits

    def _run_global_dp() -> tuple[list[tuple[float, float, float | None] | None], int]:
        dp = [[0.0] * (k + 1) for _ in range(m + 1)]
        bt = [[0] * (k + 1) for _ in range(m + 1)]
        for i in range(1, m + 1):
            tn = t_norms[i - 1]
            for j in range(1, k + 1):
                sim = _token_sim(tn, w_norms[j - 1])
                pos_pen = 0.16 * abs((i / m) - (j / k)) if (m > 3 and k > 3) else 0.0
                s_match = dp[i - 1][j - 1] + ((sim - pos_pen) if sim >= 0.52 else -0.5)
                s_skip_t = dp[i - 1][j] - 0.05
                s_skip_w = dp[i][j - 1] - 0.05
                if s_match >= s_skip_t and s_match >= s_skip_w:
                    dp[i][j] = s_match
                    bt[i][j] = 1
                elif s_skip_t >= s_skip_w:
                    dp[i][j] = s_skip_t
                    bt[i][j] = 2
                else:
                    dp[i][j] = s_skip_w
                    bt[i][j] = 3
        arr: list[tuple[float, float, float | None] | None] = [None] * m
        hits = 0
        i, j = m, k
        while i > 0 and j > 0:
            move = bt[i][j]
            if move == 1:
                if _token_sim(t_norms[i - 1], w_norms[j - 1]) >= 0.52:
                    arr[i - 1] = clamped_whisper[j - 1]
                    hits += 1
                i -= 1
                j -= 1
            elif move == 2:
                i -= 1
            else:
                j -= 1
        return arr, hits

    matched, matched_count = _run_greedy()
    if m > 0 and (matched_count / m) < 0.85:
        dp_matched, dp_count = _run_global_dp()
        if dp_count > matched_count:
            matched, matched_count = dp_matched, dp_count

    if matched_count == 0:
        _LOGGER.warning("[word-aligner] Zero token matches against Whisper output; falling back proportionally.")
        return proportional_word_timings(scenes, safe_total)

    _LOGGER.info(
        "[word-aligner] Aligned %d/%d display words (%.0f%%) clamped<=%.3fs.",
        matched_count,
        m,
        (matched_count / max(1, m)) * 100.0,
        safe_total,
    )

    resolved: list[tuple[float, float, float | None]] = [(0.0, 0.0, None)] * m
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
        left_s = resolved[gap_start - 1][1] if gap_start > 0 else 0.0
        right_s = matched[gap_end][0] if gap_end < m and matched[gap_end] is not None else safe_total
        left_s = max(0.0, min(safe_total, left_s))
        right_s = max(left_s, min(safe_total, right_s))
        span = max(0.0, right_s - left_s)
        weights = [max(2, len(t_norms[g])) for g in range(gap_start, gap_end)]
        total_w = float(max(1, sum(weights)))
        cur = left_s
        for offset, g in enumerate(range(gap_start, gap_end)):
            part = (weights[offset] / total_w) * span
            end_s = right_s if offset == (gap_end - gap_start - 1) else min(right_s, cur + part)
            resolved[g] = (cur, max(cur, end_s), None)
            cur = max(cur, end_s)

    # Enforce monotonic non-decreasing timestamps strictly clamped to [0.0, safe_total]
    out: list[WordTiming] = []
    prev_end = 0.0
    for (sid, tok, w_idx), (s, e, prob) in zip(flat, resolved):
        s_clamped = max(prev_end, min(safe_total, s))
        e_clamped = max(s_clamped, min(safe_total, e))
        prev_end = e_clamped
        out.append(
            WordTiming(
                word=tok,
                normalized=normalize_align_token(tok),
                scene_id=sid,
                word_index=w_idx,
                start=round(s_clamped, 3),
                end=round(e_clamped, 3),
                start_ms=int(round(s_clamped * 1000)),
                end_ms=int(round(e_clamped * 1000)),
                probability=prob,
            )
        )
    return out


def compute_music_drop_sec(
    scenes: Sequence[dict[str, Any]],
    word_timings: Sequence[WordTiming],
) -> float:
    """
    Compute the exact millisecond `music_drop_sec` landing cleanly at the END of the
    final word of the `silence_intro: true` sentence/segment (NEVER mid-word).
    """
    if not word_timings:
        return 0.0

    silence_scene_ids = [
        str(sc.get("id") or f"Scene{idx + 1:02d}")
        for idx, sc in enumerate(scenes)
        if isinstance(sc, dict) and sc.get("silence_intro") is True
    ]
    if not silence_scene_ids:
        # Fallback: end of first sentence in Scene01 (still strictly on a word end boundary)
        first_sid = str(scenes[0].get("id") or "Scene01") if scenes and isinstance(scenes[0], dict) else word_timings[0].scene_id
        first_words = [w for w in word_timings if w.scene_id == first_sid] or list(word_timings)
        for w in first_words:
            if w.word.endswith(_SENTENCE_END_PUNCT):
                return round(w.end, 3)
        return round(first_words[-1].end, 3)

    silence_words = [w for w in word_timings if w.scene_id in set(silence_scene_ids)]
    if not silence_words:
        return round(word_timings[0].end, 3)

    # Land cleanly at the end of the final word ending a sentence inside the silence_intro block,
    # or the very last word of the silence_intro block.
    sentence_ends = [w for w in silence_words if w.word.endswith(_SENTENCE_END_PUNCT)]
    anchor_word = sentence_ends[-1] if sentence_ends else silence_words[-1]
    return round(anchor_word.end, 3)


def bind_motion_beat_triggers(
    scenes: Sequence[dict[str, Any]],
    word_timings: Sequence[WordTiming],
) -> list[dict[str, Any]]:
    """
    Bind EVERY `motion_beat.trigger_word` in every scene to its exact aligned
    `trigger_sec` and `trigger_ms` timestamp inside `word_timings`.
    """
    words_by_scene: dict[str, list[WordTiming]] = {}
    for wt in word_timings:
        words_by_scene.setdefault(wt.scene_id, []).append(wt)

    scene_outputs: list[dict[str, Any]] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        sc_words = words_by_scene.get(sid, [])
        start_sec = round(sc_words[0].start, 3) if sc_words else 0.0
        end_sec = round(sc_words[-1].end, 3) if sc_words else start_sec

        bound_beats: list[dict[str, Any]] = []
        search_cursor = 0
        for b_idx, beat in enumerate(sc.get("motion_beats") or []):
            if not isinstance(beat, dict):
                continue
            trig = str(beat.get("trigger_word") or "").strip()
            trig_norm = normalize_align_token(trig)
            matched_word: WordTiming | None = None

            # Search forward first (respecting narrative order)
            for pos in range(search_cursor, len(sc_words)):
                wt = sc_words[pos]
                if trig_norm and (
                    wt.normalized == trig_norm
                    or (len(trig_norm) >= 2 and (trig_norm in wt.normalized or wt.normalized in trig_norm))
                ):
                    matched_word = wt
                    search_cursor = pos + 1
                    break

            # Fallback: scan full scene if cursor passed repeated anchor
            if matched_word is None and trig_norm:
                for wt in sc_words:
                    if wt.normalized == trig_norm or (len(trig_norm) >= 2 and trig_norm in wt.normalized):
                        matched_word = wt
                        break

            exact_match = matched_word is not None
            if matched_word is not None:
                trig_sec = round(matched_word.start, 3)
            else:
                offset = float(beat.get("offset_sec") or (b_idx * 2.5))
                trig_sec = round(min(end_sec, start_sec + max(0.0, offset)), 3)

            bound_entry = {
                **beat,
                "trigger_sec": trig_sec,
                "trigger_ms": int(round(trig_sec * 1000)),
                "matched_exactly": exact_match,
            }
            beat["trigger_sec"] = trig_sec
            beat["trigger_ms"] = int(round(trig_sec * 1000))
            bound_beats.append(bound_entry)

        scene_outputs.append(
            {
                "scene_id": sid,
                "start_sec": start_sec,
                "end_sec": end_sec,
                "start_ms": int(round(start_sec * 1000)),
                "end_ms": int(round(end_sec * 1000)),
                "silence_intro": bool(sc.get("silence_intro", False)),
                "re_hook": bool(sc.get("re_hook", False)),
                "word_count": len(sc_words),
                "motion_beats": bound_beats,
            }
        )
    return scene_outputs


def compute_spinoff_bounds(
    viral_spinoffs: Sequence[dict[str, Any]],
    scene_outputs: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Compute exact `start_sec` / `end_sec` bounds for each standalone `viral_spinoff`."""
    by_id = {str(s["scene_id"]): s for s in scene_outputs if s.get("scene_id")}
    resolved: list[dict[str, Any]] = []
    for idx, sp in enumerate(viral_spinoffs or []):
        if not isinstance(sp, dict):
            continue
        sids = [str(s) for s in (sp.get("scene_ids") or []) if str(s) in by_id]
        if sids:
            starts = [float(by_id[s]["start_sec"]) for s in sids]
            ends = [float(by_id[s]["end_sec"]) for s in sids]
            start_s = round(min(starts), 3)
            end_s = round(max(ends), 3)
        else:
            start_s = 0.0
            end_s = round(float(sp.get("duration_target_sec") or 30.0), 3)
        entry = {
            **sp,
            "spinoff_id": str(sp.get("spinoff_id") or f"spinoff-{idx + 1}"),
            "start_sec": start_s,
            "end_sec": end_s,
            "duration_sec": round(max(0.0, end_s - start_s), 3),
        }
        sp["start_sec"] = start_s
        sp["end_sec"] = end_s
        resolved.append(entry)
    return resolved


def align_audio_to_manifest(
    script: dict[str, Any],
    audio_path: str | Path | None = None,
    *,
    model_size: str = "small",
    duration_sec: float | None = None,
    whisper_transcriber: WhisperTranscriber | None = None,
    out_manifest_path: str | Path | None = None,
) -> dict[str, Any]:
    """
    Full word alignment pipeline producing `word_timings.json`:
    1. Attempts `faster-whisper` (`small`/`base`, CPU `int8`, `word_timestamps=True`, `language="ar"`).
    2. Falls back cleanly to logged proportional mapping ONLY if `faster-whisper` fails/unavailable.
    3. Binds every `motion_beat.trigger_word` -> `trigger_sec`, computes `music_drop_sec` at the exact
       end of the `silence_intro: true` sentence, and computes `start_sec`/`end_sec` for `viral_spinoffs`.
    """
    global _LAST_DECODED_AUDIO_SEC
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug = str(script.get("slug") or "episode").strip()
    resolved_audio_str = str(audio_path or "")

    # Prefer exact decoded PCM length (`len(audio_np) / 16000.0`) so stale durations never stretch past real audio!
    decoded_audio_sec: float | None = None
    _LAST_DECODED_AUDIO_SEC = None

    probed_dur = float(duration_sec) if (duration_sec is not None and duration_sec > 0) else None
    if audio_path and Path(audio_path).is_file():
        if whisper_transcriber is not None:
            try:
                _pcm = decode_audio_to_float32_pcm(audio_path, sample_rate=16000)
                if len(_pcm) > 0:
                    decoded_audio_sec = float(len(_pcm)) / 16000.0
            except Exception:
                decoded_audio_sec = None
        if probed_dur is None:
            probed_dur = probe_audio_duration_sec(audio_path)
    if probed_dur is None:
        probed_dur = max(
            1.0,
            sum(
                float(sc.get("estimatedDurationSec") or max(2.5, len(str(sc.get("display_text") or sc.get("displayText") or "").split()) / 2.35))
                for sc in scenes
                if isinstance(sc, dict)
            ),
        )
    if decoded_audio_sec is not None and decoded_audio_sec > 0:
        probed_dur = min(probed_dur, decoded_audio_sec) if probed_dur else decoded_audio_sec
        probed_dur = decoded_audio_sec

    initial_prompt = " ".join(
        str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        for sc in scenes
        if isinstance(sc, dict)
    ).strip()[:600]

    alignment_mode = "faster_whisper"
    used_model: str | None = model_size
    fallback_reason: str | None = None
    word_timings: list[WordTiming] = []

    try:
        if whisper_transcriber is not None:
            raw_words = whisper_transcriber(resolved_audio_str, model_size, initial_prompt)
        else:
            if not audio_path or not Path(audio_path).is_file():
                raise FileNotFoundError(f"Audio file not found for faster-whisper alignment: {audio_path!r}")
            raw_words = transcribe_with_faster_whisper(
                audio_path,
                model_size=model_size,
                initial_prompt=initial_prompt,
            )
            if _LAST_DECODED_AUDIO_SEC is not None and _LAST_DECODED_AUDIO_SEC > 0:
                decoded_audio_sec = _LAST_DECODED_AUDIO_SEC
                probed_dur = decoded_audio_sec
        leak_hits = detect_tts_instruction_leak(raw_words, max_opening_words=6)
        if not leak_hits and len(raw_words) > 6:
            # Also catch instruction tail words if Whisper merged a leading token
            leak_hits = detect_tts_instruction_leak(raw_words, max_opening_words=10)
        if leak_hits:
            opening_excerpt = " ".join(str(w.get("word") or "") for w in raw_words[:10]).strip()
            raise TTSInstructionLeakError(leak_hits, opening_excerpt)

        word_timings = _align_display_tokens_to_whisper_words(scenes, raw_words, probed_dur)
        _LOGGER.info(
            "[word-aligner] mode=faster_whisper model=%s words=%d duration=%.3fs",
            model_size,
            len(word_timings),
            probed_dur,
        )
    except TTSInstructionLeakError:
        # NEVER swallow spoken instruction leakage into proportional fallback!
        raise
    except Exception as exc:
        alignment_mode = "proportional_fallback"
        used_model = None
        fallback_reason = f"{type(exc).__name__}: {exc}"
        _LOGGER.warning(
            "[word-aligner] mode=proportional_fallback reason=%s (faster-whisper unavailable/failed)",
            fallback_reason,
        )
        word_timings = proportional_word_timings(scenes, probed_dur)

    # Hard clamp against real decoded audio duration so ZERO timestamps exceed actual audio EOF
    max_audio_sec = round(max(0.04, float(decoded_audio_sec if decoded_audio_sec is not None else probed_dur)), 3)
    max_audio_ms = int(round(max_audio_sec * 1000))
    for wt in word_timings:
        wt.start = round(max(0.0, min(max_audio_sec, wt.start)), 3)
        wt.end = round(max(wt.start, min(max_audio_sec, wt.end)), 3)
        wt.start_ms = min(max_audio_ms, int(round(wt.start * 1000)))
        wt.end_ms = min(max_audio_ms, max(wt.start_ms, int(round(wt.end * 1000))))

    music_drop_sec = min(max_audio_sec, compute_music_drop_sec(scenes, word_timings))
    scene_outputs = bind_motion_beat_triggers(scenes, word_timings)
    resolved_fps = int(script.get("fps") or 30)
    resolve_trigger_word_events(scenes, word_timings, fps=resolved_fps)
    # Mirror resolved scene events cleanly onto scene_outputs too
    for sc, so in zip(scenes, scene_outputs):
        if isinstance(sc, dict) and isinstance(sc.get("events"), list):
            so["events"] = sc["events"]
    spinoffs_out = compute_spinoff_bounds(script.get("viral_spinoffs") or [], scene_outputs)

    manifest: dict[str, Any] = {
        "slug": slug,
        "audio_path": resolved_audio_str,
        "duration_sec": max_audio_sec,
        "alignment_mode": alignment_mode,
        "whisper_model": used_model,
        "fallback_reason": fallback_reason,
        "music_drop_sec": music_drop_sec,
        "music_drop_ms": min(max_audio_ms, int(round(music_drop_sec * 1000))),
        "words": [wt.to_dict() for wt in word_timings],
        "scenes": scene_outputs,
        "viral_spinoffs": spinoffs_out,
    }

    if out_manifest_path is not None:
        out_p = Path(out_manifest_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return manifest


def _parse_cli_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Athar Studio millisecond Arabic word aligner (faster-whisper)")
    parser.add_argument("--script", required=True, help="Path to script.json")
    parser.add_argument("--audio", required=True, help="Path to mastered voice MP3/WAV/MP4")
    parser.add_argument("--out", required=True, help="Output word_timings.json path")
    parser.add_argument("--model", default="small", choices=["tiny", "base", "small", "medium"])
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    args = _parse_cli_args()
    script = json.loads(Path(args.script).read_text(encoding="utf-8"))
    try:
        manifest = align_audio_to_manifest(
            script,
            audio_path=args.audio,
            model_size=args.model,
            out_manifest_path=args.out,
        )
    except TTSInstructionLeakError as exc:
        print(f"[word-aligner] FATAL: {exc}", file=sys.stderr, flush=True)
        sys.exit(2)
    print(
        f"[word-aligner] Saved {args.out} "
        f"(mode={manifest['alignment_mode']}, words={len(manifest['words'])}, "
        f"music_drop_sec={manifest['music_drop_sec']}s)"
    )


if __name__ == "__main__":
    main()
