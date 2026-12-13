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
    """Locate a local ffprobe executable without relying on paid APIs."""
    static_win = _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "win32" / "x64" / "ffprobe.exe"
    if static_win.is_file():
        return str(static_win)
    static_linux = _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "linux" / "x64" / "ffprobe"
    if static_linux.is_file():
        return str(static_linux)
    static_darwin = _REPO_ROOT / "node_modules" / "ffprobe-static" / "bin" / "darwin" / "arm64" / "ffprobe"
    if static_darwin.is_file():
        return str(static_darwin)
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
) -> int:
    """
    Enforce the Zero-Cutoff Duration Lock:
        totalFrames = max(calculatedFrames, ceil(audioDurationSec * fps) + 15)
    """
    safe_fps = max(1, int(fps))
    safe_calc = max(1, int(calculated_frames))
    if audio_duration_sec is None or not math.isfinite(audio_duration_sec) or audio_duration_sec <= 0:
        return safe_calc
    audio_frames = math.ceil(float(audio_duration_sec) * safe_fps)
    return max(safe_calc, audio_frames + max(0, int(tail_frames)))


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
    duplication of the subtitle line inside the card, and reject invalid numbered lists (<2 or >3 items).
    """
    raw_head = re.sub(r"\s+", " ", (card_headline or "")).strip()
    raw_sub = re.sub(r"\s+", " ", (subtitle_text or "")).strip()

    head_norm = " ".join(_normalize_ar_token(w) for w in raw_head.split() if _normalize_ar_token(w))
    sub_norm = " ".join(_normalize_ar_token(w) for w in raw_sub.split() if _normalize_ar_token(w))

    verbatim_duplicate = bool(head_norm and sub_norm and head_norm == sub_norm)
    words = raw_head.split()

    if verbatim_duplicate or len(words) > max_words:
        # Extract condensed distinct keywords (3..max_words) rather than duplicating full subtitle
        content_words = [
            w for w in words
            if _normalize_ar_token(w) and _normalize_ar_token(w) not in _DEFAULT_STOP_WORDS_AR
        ]
        target_cap = min(max_words, max(min_words, len(content_words)))
        if len(content_words) >= min_words and verbatim_duplicate:
            selected = content_words[: min(4, max_words)]
        elif len(content_words) >= min_words and len(words) > max_words:
            selected = content_words[:target_cap]
        else:
            selected = words[:max_words]
        condensed = " ".join(selected).strip()
    else:
        condensed = raw_head

    condensed_words = condensed.split()
    if len(condensed_words) > max_words:
        condensed = " ".join(condensed_words[:max_words])

    clean_items = [re.sub(r"\s+", " ", str(it)).strip() for it in (items or []) if str(it).strip()]
    bounded_items: list[str] = []
    for it in clean_items:
        iw = it.split()
        if len(iw) > max_words:
            kw_iw = [w for w in iw if _normalize_ar_token(w) not in _DEFAULT_STOP_WORDS_AR]
            picked = kw_iw[:max_words] if len(kw_iw) >= min_words else iw[:max_words]
            bounded_items.append(" ".join(picked))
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
