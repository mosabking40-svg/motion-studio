"""Deterministic render, audio-duration, Arabic sentence-boundary, and card density locks."""

from __future__ import annotations

import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import wave
from typing import Any

SENTENCE_BOUNDARY_CHARS: tuple[str, ...] = (".", ",", "!", "?", "؟", "؛", "—", "،")
_SENTENCE_DELIM_RE = re.compile(r"([.!؟؛—,\?]+(?:\s+|$))")
_INTERNAL_CLAUSE_DELIM_RE = re.compile(r"([،:,—؛]+(?:\s+|$))")
_CLAUSE_CONJUNCTION_RE = re.compile(
    r"\s+(?=(?:لكن|ولكن|بينما|إلا\s+أن|إلا\s+ان|حيث|لأن|لان|عندما|بل|ثم|بين|أما|اما)\s+)"
)
_REPO_ROOT = Path(__file__).resolve().parent.parent.parent

_DEFAULT_STOP_WORDS_AR: set[str] = {
    "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "ما", "لا", "لم", "لن",
    "أو", "او", "ثم", "لكن", "و", "هذا", "هذه", "التي", "الذي", "عندما", "لماذا", "كيف",
    "كل", "بين", "مع", "هو", "هي", "كان", "قد",
}


def find_ffprobe_binary() -> str | None:
    """Locate a local ffprobe binary in node_modules/ffprobe-static, falling back to system PATH."""
    static_candidates = (
        _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "win32" / "x64" / "ffprobe.exe",
        _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "linux" / "x64" / "ffprobe",
        _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "linux" / "arm64" / "ffprobe",
        _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "darwin" / "arm64" / "ffprobe",
        _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "darwin" / "x64" / "ffprobe",
    )
    for candidate in static_candidates:
        if candidate.is_file():
            return str(candidate)
    return shutil.which("ffprobe")


def probe_audio_duration_sec(audio_path: str | Path, ffprobe_bin: str | None = None) -> float | None:
    """
    Strictly READ-ONLY inspection of an audio file's exact duration in seconds.
    Uses local ffprobe first, and stdlib `wave` fallback for PCM WAV files.
    """
    target = Path(audio_path)
    if not target.is_file():
        return None

    probe_exe = ffprobe_bin or find_ffprobe_binary()
    if probe_exe:
        try:
            proc = subprocess.run(
                [
                    probe_exe,
                    "-v",
                    "error",
                    "-show_entries",
                    "format=duration",
                    "-of",
                    "json",
                    str(target),
                ],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                payload = json.loads(proc.stdout)
                raw_dur = (payload.get("format") or {}).get("duration")
                if raw_dur is not None:
                    sec = float(raw_dur)
                    if math.isfinite(sec) and sec > 0.0:
                        return sec
        except Exception:
            pass

    if target.suffix.lower() == ".wav":
        try:
            with wave.open(str(target), "rb") as wav:
                rate = wav.getframerate()
                frames = wav.getnframes()
                if rate > 0 and frames > 0:
                    return frames / float(rate)
        except Exception:
            pass

    return None


def compute_locked_total_frames(
    calculated_frames: int,
    audio_duration_sec: float | None,
    fps: int = 60,
    tail_frames: int = 15,
    *,
    hard_lock_to_audio: bool = False,
) -> int:
    """
    Enforce the Zero-Cutoff / Hard Audio Duration Lock:
        - Default (TikTok / general): totalFrames = max(calculatedFrames, ceil(audioDurationSec * fps) + tail_frames)
        - hard_lock_to_audio=True (YouTube 16:9): totalFrames = ceil(audioDurationSec * fps) + tail_frames
          so inflated script timing estimates NEVER leave dead trailing minutes after narration ends.
    """
    safe_fps = max(1, int(fps))
    safe_calc = max(1, int(calculated_frames))
    if audio_duration_sec is None or not math.isfinite(audio_duration_sec) or audio_duration_sec <= 0:
        return safe_calc
    audio_frames = math.ceil(float(audio_duration_sec) * safe_fps)
    locked = audio_frames + max(0, int(tail_frames))
    if hard_lock_to_audio:
        return max(1, locked)
    return max(safe_calc, locked)


def _ends_with_boundary_punct(text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return False
    return stripped[-1] in ".!?,؟؛—،:»)\""


def _split_atomic_sentences(text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", (text or "")).strip()
    if not cleaned:
        return []

    parts = _SENTENCE_DELIM_RE.split(cleaned)
    sentences: list[str] = []
    i = 0
    while i < len(parts):
        chunk = parts[i].strip()
        delim = parts[i + 1].strip() if i + 1 < len(parts) else ""
        combined = f"{chunk}{delim}".strip()
        if combined:
            sentences.append(combined)
        i += 2

    return sentences or [cleaned]


def _subsplit_long_sentence(sentence: str, max_words: int, min_words: int) -> list[str]:
    words = sentence.split()
    if len(words) <= max_words:
        return [sentence]

    # Step 1: Try splitting at internal punctuation (، ، ؛ — :)
    parts = _INTERNAL_CLAUSE_DELIM_RE.split(sentence)
    clauses: list[str] = []
    i = 0
    while i < len(parts):
        body = parts[i].strip()
        delim = parts[i + 1].strip() if i + 1 < len(parts) else ""
        piece = f"{body}{delim}".strip()
        if piece:
            clauses.append(piece)
        i += 2

    if len(clauses) <= 1:
        # Step 2: Split at strong Arabic discourse conjunction boundaries, never leaving orphaned short tails
        clauses = [c.strip() for c in _CLAUSE_CONJUNCTION_RE.split(sentence) if c.strip()]
        if len(clauses) > 1:
            # Ensure non-terminal split carries an explicit semantic dash delimiter if unpunctuated
            punctuated: list[str] = []
            for idx, clause in enumerate(clauses):
                if idx < len(clauses) - 1 and not _ends_with_boundary_punct(clause):
                    punctuated.append(f"{clause}،")
                else:
                    punctuated.append(clause)
            clauses = punctuated

    # Re-pack clauses greedily while preventing any fragment under min_words (especially 1-word orphans)
    merged: list[str] = []
    for clause in clauses:
        if not merged:
            merged.append(clause)
            continue
        prev_words = len(merged[-1].split())
        cur_words = len(clause.split())
        if prev_words < min_words or cur_words < min_words:
            merged[-1] = f"{merged[-1]} {clause}".strip()
        elif prev_words + cur_words <= max_words:
            merged[-1] = f"{merged[-1]} {clause}".strip()
        else:
            merged.append(clause)

    return merged


def slice_arabic_sentences(
    text: str,
    max_words_per_slice: int = 16,
    min_words_per_slice: int = 3,
) -> list[str]:
    """
    Deterministic Arabic sentence-boundary slicer.
    Prevents mid-clause truncation or single orphaned words stranded across scene boundaries,
    ensuring slices open cleanly on complete phrases and terminate on full sentence/semantic delimiters.
    """
    cleaned = re.sub(r"\s+", " ", (text or "")).strip()
    if not cleaned:
        return []

    atomic = _split_atomic_sentences(cleaned)
    expanded: list[str] = []
    for sent in atomic:
        expanded.extend(_subsplit_long_sentence(sent, max_words_per_slice, min_words_per_slice))

    # Merge tiny trailing/leading slices below min_words so no orphaned single word can leak across scenes
    packed: list[str] = []
    for unit in expanded:
        u_words = unit.split()
        if not u_words:
            continue
        if not packed:
            packed.append(unit)
            continue
        if len(u_words) < max(2, min_words_per_slice) or len(packed[-1].split()) < max(2, min_words_per_slice):
            packed[-1] = f"{packed[-1]} {unit}".strip()
        elif len(packed[-1].split()) + len(u_words) <= max_words_per_slice and not packed[-1].endswith((".", "!", "؟")):
            packed[-1] = f"{packed[-1]} {unit}".strip()
        else:
            packed.append(unit)

    if len(packed) > 1 and len(packed[-1].split()) < max(2, min_words_per_slice):
        tail = packed.pop()
        packed[-1] = f"{packed[-1]} {tail}".strip()

    return packed


def has_orphaned_word_split(slices: list[str]) -> bool:
    """Detect whether any multi-scene split leaves a single orphaned word (< 2 words) or non-terminated mid-clause cut."""
    if len(slices) <= 1:
        return False
    for idx, sl in enumerate(slices):
        trimmed = (sl or "").strip()
        words = trimmed.split()
        if len(words) < 2:
            return True
        if idx < len(slices) - 1 and not _ends_with_boundary_punct(trimmed):
            return True
    return False


def validate_card_list_count(items: list[str] | tuple[str, ...] | None) -> bool:
    """Enforce Track-A strict card list rule: ONLY 2 or 3 items are allowed (< 2 or > 3 are forbidden)."""
    if not items:
        return False
    non_empty = [str(item).strip() for item in items if str(item).strip()]
    return 2 <= len(non_empty) <= 3


def _normalize_ar_token(token: str) -> str:
    no_diac = re.sub(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", token or "")
    cleaned = re.sub(r"[^\w\u0600-\u06FF%]", "", no_diac).lower()
    return cleaned.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")


_DANGLING_TAIL_AR: frozenset[str] = frozenset(
    {
        "في", "من", "على", "الى", "عن", "مع", "بين", "بـ", "لا", "ما", "لم", "لن",
        "ليس", "ليست", "ان", "انها", "انه", "فان", "هذا", "هذه", "التي", "الذي",
        "الذين", "هو", "هي", "كان", "قد", "او", "ثم", "لكن", "و", "يبدو", "تبدو",
        "حتى", "عند", "بعد", "قبل", "بصدق",
    }
)
_CLAUSE_CONJUNCTION_SPLIT_RE = re.compile(
    r"\s+(?=(?:فإن|فان|لأن|لان|حيث|لكن|بينما|عندما|ثم|وهنا|لذلك)\s+)"
)


def _condense_arabic_clause_cleanly(
    text: str,
    *,
    min_words: int = 3,
    max_words: int = 6,
    avoid_norm: str = "",
) -> str:
    """
    Condense an Arabic phrase to `<= max_words` WITHOUT ever deleting internal function/negation
    words (`لا`, `ما`, `لم`, `لن`, `في`, `على`, `هذا`, `هذه`) or cutting mid-clause on a dangling
    preposition/verb/particle. Picks a complete grammatical sub-clause whenever possible.
    """
    raw = re.sub(r"\s+", " ", (text or "")).strip()
    if not raw:
        return ""

    def _norm(s: str) -> str:
        return " ".join(_normalize_ar_token(w) for w in s.split() if _normalize_ar_token(w))

    raw_words = raw.split()
    if len(raw_words) <= max_words and _norm(raw) != avoid_norm:
        return raw

    # 1. Try splitting at explicit punctuation clause boundaries first (`:`, `—`, `،`, `؛`, `.`, `؟`, `!`)
    punct_clauses = [
        re.sub(r"\s+", " ", p).strip(" :-—،؛.")
        for p in re.split(r"[:—–،؛.!؟\n]+", raw)
        if p.strip()
    ]
    # Also add conjunction-split clauses (`فإن`, `لأن`, `حيث`, ...) preserving intact words
    expanded_clauses: list[str] = []
    for cl in punct_clauses or [raw]:
        parts = [p.strip() for p in _CLAUSE_CONJUNCTION_SPLIT_RE.split(cl) if p.strip()]
        expanded_clauses.extend(parts)

    # Prefer a complete clause that strictly fits [min_words..max_words] and is not avoid_norm
    for cl in expanded_clauses:
        cl_words = cl.split()
        if min_words <= len(cl_words) <= max_words and _norm(cl) != avoid_norm:
            tail_norm = _normalize_ar_token(cl_words[-1])
            if tail_norm not in _DANGLING_TAIL_AR:
                return cl
    # Also check stripping leading conjunction word (`فإن`, `لأن`) on clauses like `فإن عقله يبرر مساعدتك تلقائياً`
    for cl in expanded_clauses:
        cl_words = cl.split()
        if cl_words and _normalize_ar_token(cl_words[0]) in {"فان", "لان", "وان", "ان", "ثم", "لكن"} and len(cl_words) > min_words:
            trimmed = " ".join(cl_words[1:])
            if min_words <= len(trimmed.split()) <= max_words and _norm(trimmed) != avoid_norm:
                return trimmed

    # Any complete clause <= max_words even if slightly shorter than min_words (better complete 2 words than mid-clause cut)
    for cl in expanded_clauses:
        cl_words = cl.split()
        if 2 <= len(cl_words) <= max_words and _norm(cl) != avoid_norm:
            tail_norm = _normalize_ar_token(cl_words[-1])
            if tail_norm not in _DANGLING_TAIL_AR:
                return cl

    # 2. If single continuous clause > max_words, prefer a clean contiguous predicate window (end or start)
    # without stripping interior stopwords or stopping on a dangling particle
    candidates: list[list[str]] = []
    if len(raw_words) > max_words:
        candidates.append(raw_words[:max_words])
        candidates.append(raw_words[-max_words:])
    else:
        candidates.append(raw_words)

    for cand in candidates:
        trimmed = list(cand)
        while len(trimmed) > min_words and _normalize_ar_token(trimmed[-1]) in _DANGLING_TAIL_AR:
            trimmed.pop()
        if _norm(" ".join(trimmed)) != avoid_norm and _normalize_ar_token(trimmed[-1]) not in _DANGLING_TAIL_AR:
            return " ".join(trimmed).strip(" :-—،.")

    fallback = raw_words[:max_words]
    if _norm(" ".join(fallback)) == avoid_norm and len(fallback) > min_words:
        fallback = fallback[:-1]
    return " ".join(fallback).strip(" :-—،.")


def enforce_card_copy_constraints(
    card_headline: str,
    subtitle_text: str = "",
    *,
    items: list[str] | None = None,
    min_words: int = 3,
    max_words: int = 6,
) -> dict[str, Any]:
    """
    Enforce condensed card copy (`3-6` words max per headline/item), prevent verbatim
    duplication of the subtitle line inside the card, and reject invalid numbered lists (<2 or >3 items),
    while NEVER stripping Arabic negation/function words (`لا`, `ما`, `لم`, `في`, `على`, `هذا`, `التي`).
    """
    raw_head = re.sub(r"\s+", " ", (card_headline or "")).strip()
    raw_sub = re.sub(r"\s+", " ", (subtitle_text or "")).strip()

    head_norm = " ".join(_normalize_ar_token(w) for w in raw_head.split() if _normalize_ar_token(w))
    sub_norm = " ".join(_normalize_ar_token(w) for w in raw_sub.split() if _normalize_ar_token(w))

    verbatim_duplicate = bool(head_norm and sub_norm and head_norm == sub_norm)
    words = raw_head.split()

    if verbatim_duplicate or len(words) > max_words:
        condensed = _condense_arabic_clause_cleanly(
            raw_head,
            min_words=min_words,
            max_words=max_words,
            avoid_norm=sub_norm,
        )
    else:
        condensed = raw_head

    clean_items = [re.sub(r"\s+", " ", str(it)).strip() for it in (items or []) if str(it).strip()]
    bounded_items: list[str] = []
    for it in clean_items:
        if len(it.split()) > max_words:
            bounded_items.append(
                _condense_arabic_clause_cleanly(
                    it,
                    min_words=min_words,
                    max_words=max_words,
                    avoid_norm=sub_norm,
                )
            )
        else:
            bounded_items.append(it)

    list_allowed = validate_card_list_count(bounded_items)
    list_rejection_reason: str | None = None
    if items is not None and not list_allowed:
        list_rejection_reason = (
            f"List template forbidden: got {len(bounded_items)} item(s); only 2-3 items are permitted."
        )

    return {
        "headline": condensed,
        "verbatim_prevented": verbatim_duplicate,
        "list_allowed": list_allowed,
        "list_rejection_reason": list_rejection_reason,
        "items": bounded_items if list_allowed else [],
    }
