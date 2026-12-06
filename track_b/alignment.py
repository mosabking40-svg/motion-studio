"""Stage 3 word-level timestamp extraction and deterministic forced alignment.

Combines:
- Lazy ``faster_whisper`` word-level transcription (``small.en`` or ``base.en``,
  CPU int8, VAD filter) with zero import-time ML overhead.
- Pure-stdlib forced alignment matching Whisper tokens back onto canonical
  script words (preserving currency/numbers like ``$47,500``, proper nouns like
  ``Kahneman``, and hyphenations like ``loss-aversion``) with character-weighted
  interpolation when tokens are dropped/merged or Whisper output is empty.
- Strict monotonic non-decreasing 30fps ``WordTimestamp`` output.
"""

from __future__ import annotations

from dataclasses import dataclass
import difflib
import math
from pathlib import Path
import re
import sys
from typing import Literal

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.schemas import WordTimestamp

_ONES = (
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
)
_TENS = (
    "",
    "",
    "twenty",
    "thirty",
    "forty",
    "fifty",
    "sixty",
    "seventy",
    "eighty",
    "ninety",
)
_SCALES = (
    (1_000_000_000_000, "trillion"),
    (1_000_000_000, "billion"),
    (1_000_000, "million"),
    (1_000, "thousand"),
)

_EDGE_PUNCT = ".,!?;:\"'()[]{}<>`~“”‘’—–"
_SPLIT_HYPHEN_RE = re.compile(r"[-/–—]+")
_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_CURRENCY_RE = re.compile(r"^\$([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]+))?([kmbKMB])?$")
_PERCENT_RE = re.compile(r"^([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]+))?%$")
_PLAIN_NUMBER_RE = re.compile(r"^([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]+))?$")
_ALNUM_SPLIT_RE = re.compile(r"[0-9]+|[a-z]+")


@dataclass(frozen=True)
class WhisperToken:
    """Single word-level hypothesis returned by Whisper."""

    text: str
    start_ms: float
    end_ms: float


def _under_thousand_words(n: int) -> list[str]:
    words: list[str] = []
    if n >= 100:
        words.append(_ONES[n // 100])
        words.append("hundred")
        n %= 100
    if n >= 20:
        words.append(_TENS[n // 10])
        if n % 10:
            words.append(_ONES[n % 10])
    elif n > 0 or not words:
        words.append(_ONES[n])
    return words


def _int_to_words(n: int) -> list[str]:
    if n < 0:
        return ["minus"] + _int_to_words(-n)
    if n == 0:
        return ["zero"]
    if n > 999_999_999_999_999:
        return [str(n)]

    parts: list[str] = []
    rem = n
    for scale_val, scale_name in _SCALES:
        if rem >= scale_val:
            chunk = rem // scale_val
            rem %= scale_val
            parts.extend(_under_thousand_words(chunk))
            parts.append(scale_name)
    if rem > 0:
        parts.extend(_under_thousand_words(rem))
    return parts


def _year_or_int_words(raw_digits: str, *, allow_year: bool) -> list[str]:
    n = int(raw_digits)
    if allow_year and 1100 <= n <= 2099 and len(raw_digits) == 4:
        if 2000 <= n <= 2009:
            return _int_to_words(n)
        high, low = divmod(n, 100)
        if low == 0:
            return _int_to_words(high) + ["hundred"]
        if low < 10:
            return _int_to_words(high) + ["oh", _ONES[low]]
        return _int_to_words(high) + _under_thousand_words(low)
    return _int_to_words(n)


def _expand_decimal_words(int_str: str, frac_str: str | None, *, allow_year: bool = False) -> list[str]:
    digits = int_str.replace(",", "")
    words = _year_or_int_words(digits, allow_year=allow_year and "," not in int_str and frac_str is None)
    if frac_str:
        words.append("point")
        for ch in frac_str:
            words.append(_ONES[int(ch)])
    return words


def _expand_token_keys(raw_token: str) -> list[str]:
    """Expand a canonical or Whisper token into normalized lowercase alignment keys."""
    cleaned = raw_token.strip().strip(_EDGE_PUNCT)
    if not cleaned:
        return []

    curr_match = _CURRENCY_RE.match(cleaned)
    if curr_match:
        int_part, frac_part, suffix = curr_match.groups()
        words = _expand_decimal_words(int_part, frac_part)
        suffix_map = {"k": "thousand", "m": "million", "b": "billion"}
        if suffix:
            words.append(suffix_map[suffix.lower()])
        is_singular = int_part.replace(",", "") == "1" and not frac_part and not suffix
        words.append("dollar" if is_singular else "dollars")
        return words

    pct_match = _PERCENT_RE.match(cleaned)
    if pct_match:
        int_part, frac_part = pct_match.groups()
        return _expand_decimal_words(int_part, frac_part) + ["percent"]

    if _PLAIN_NUMBER_RE.match(cleaned):
        num_match = _PLAIN_NUMBER_RE.match(cleaned)
        assert num_match is not None
        int_part, frac_part = num_match.groups()
        return _expand_decimal_words(int_part, frac_part, allow_year=True)

    # Split hyphenated or slashed terms (e.g. "loss-aversion", "forty-seven")
    if _SPLIT_HYPHEN_RE.search(cleaned):
        keys: list[str] = []
        for part in _SPLIT_HYPHEN_RE.split(cleaned):
            if part:
                keys.extend(_expand_token_keys(part))
        return keys

    lowered = _ALNUM_RE.sub("", cleaned.lower())
    if not lowered:
        return []

    # Mixed alphanumeric like "450v" -> ["four", "hundred", "fifty", "v"]
    if any(ch.isdigit() for ch in lowered) and any(ch.isalpha() for ch in lowered):
        mixed_keys: list[str] = []
        for seg in _ALNUM_SPLIT_RE.findall(lowered):
            if seg.isdigit():
                mixed_keys.extend(_int_to_words(int(seg)))
            else:
                mixed_keys.append(seg)
        return mixed_keys

    return [lowered]


def _word_spoken_weight(raw_word: str) -> float:
    keys = _expand_token_keys(raw_word)
    if keys:
        return max(2.0, float(sum(len(k) for k in keys)) + 1.5 * len(keys))
    stripped = raw_word.strip()
    return max(2.0, float(len(stripped)))


def transcribe_words_faster_whisper(
    wav_path: Path | str,
    model_size: Literal["small.en", "base.en"] = "small.en",
    download_root: Path | str | None = None,
) -> list[WhisperToken]:
    """Lazily load faster-whisper on CPU (int8) and extract word-level timestamps."""
    if model_size not in ("small.en", "base.en"):
        raise ValueError(f"Unsupported Whisper model_size {model_size!r}; expected 'small.en' or 'base.en'")
    target_wav = Path(wav_path)
    if not target_wav.is_file():
        raise FileNotFoundError(f"Audio file for transcription does not exist: {target_wav}")

    from faster_whisper import WhisperModel  # Lazy ML import

    root_str = str(Path(download_root)) if download_root is not None else None
    model = WhisperModel(
        model_size,
        device="cpu",
        compute_type="int8",
        download_root=root_str,
    )
    segments, _info = model.transcribe(
        str(target_wav),
        language="en",
        word_timestamps=True,
        vad_filter=True,
        beam_size=1,
    )

    tokens: list[WhisperToken] = []
    for segment in segments:
        words = getattr(segment, "words", None) or []
        for word_obj in words:
            text = str(getattr(word_obj, "word", "")).strip()
            if not text:
                continue
            start_sec = float(getattr(word_obj, "start", 0.0))
            end_sec = float(getattr(word_obj, "end", start_sec))
            start_ms = max(0.0, start_sec * 1000.0)
            end_ms = max(start_ms, end_sec * 1000.0)
            tokens.append(WhisperToken(text=text, start_ms=start_ms, end_ms=end_ms))
    return tokens


def _distribute_window(
    word_indices: list[int],
    words: list[str],
    start_ms: float,
    end_ms: float,
) -> dict[int, tuple[float, float]]:
    """Assign proportional [start_ms, end_ms] spans across ordered word_indices."""
    if not word_indices:
        return {}
    span = max(0.0, end_ms - start_ms)
    weights = [_word_spoken_weight(words[idx]) for idx in word_indices]
    total_weight = sum(weights) or float(len(word_indices))

    assigned: dict[int, tuple[float, float]] = {}
    cursor = start_ms
    for pos, idx in enumerate(word_indices):
        if pos == len(word_indices) - 1:
            next_cursor = end_ms
        else:
            next_cursor = cursor + (span * (weights[pos] / total_weight))
        assigned[idx] = (cursor, max(cursor, next_cursor))
        cursor = next_cursor
    return assigned


def _record_span(
    spans: dict[int, list[tuple[float, float]]],
    word_idx: int,
    start_ms: float,
    end_ms: float,
) -> None:
    spans.setdefault(word_idx, []).append((start_ms, max(start_ms, end_ms)))


def align_words_to_script(
    script_text: str,
    whisper_tokens: list[WhisperToken],
    raw_audio_ms: float,
    fps: int = 30,
) -> list[WordTimestamp]:
    """Deterministically align Whisper tokens onto canonical script words with 30fps quantization."""
    if fps <= 0:
        raise ValueError(f"fps must be positive, got {fps}")
    duration_ms = max(0.0, float(raw_audio_ms))

    script_words = [tok for tok in (script_text or "").split() if tok]
    if not script_words:
        return []

    # Build expanded key streams mapping sub-tokens back to canonical word indices
    script_stream: list[tuple[int, str]] = []
    for idx, word in enumerate(script_words):
        keys = _expand_token_keys(word)
        if not keys:
            keys = [re.sub(r"\s+", "", word.lower()) or f"w{idx}"]
        for key in keys:
            script_stream.append((idx, key))

    whisper_stream: list[tuple[str, float, float]] = []
    for wt in whisper_tokens:
        w_start = max(0.0, min(float(wt.start_ms), duration_ms))
        w_end = max(w_start, min(float(wt.end_ms), duration_ms))
        sub_tokens = [tok for tok in wt.text.split() if tok]
        expanded_keys: list[str] = []
        for sub in sub_tokens:
            expanded_keys.extend(_expand_token_keys(sub))
        if not expanded_keys:
            continue
        if len(expanded_keys) == 1:
            whisper_stream.append((expanded_keys[0], w_start, w_end))
        else:
            total_chars = sum(len(k) for k in expanded_keys) or len(expanded_keys)
            span = max(0.0, w_end - w_start)
            cur = w_start
            for k_idx, key in enumerate(expanded_keys):
                nxt = w_end if k_idx == len(expanded_keys) - 1 else cur + span * (len(key) / total_chars)
                whisper_stream.append((key, cur, max(cur, nxt)))
                cur = nxt

    word_spans: dict[int, list[tuple[float, float]]] = {}

    if whisper_stream:
        s_keys = [item[1] for item in script_stream]
        w_keys = [item[0] for item in whisper_stream]
        matcher = difflib.SequenceMatcher(None, s_keys, w_keys, autojunk=False)
        opcodes = matcher.get_opcodes()

        # Pass 1: exact matches ("equal")
        for tag, i1, i2, j1, j2 in opcodes:
            if tag == "equal":
                for offset in range(i2 - i1):
                    word_idx = script_stream[i1 + offset][0]
                    _, t_start, t_end = whisper_stream[j1 + offset]
                    _record_span(word_spans, word_idx, t_start, t_end)

        # Pass 2: fuzzy/window alignment on "replace" blocks
        for tag, i1, i2, j1, j2 in opcodes:
            if tag != "replace":
                continue
            s_len = i2 - i1
            w_len = j2 - j1
            block_start = whisper_stream[j1][1]
            block_end = max(block_start, whisper_stream[j2 - 1][2])

            if s_len == w_len:
                for offset in range(s_len):
                    word_idx = script_stream[i1 + offset][0]
                    _, t_start, t_end = whisper_stream[j1 + offset]
                    _record_span(word_spans, word_idx, t_start, t_end)
            else:
                touched_words: list[int] = []
                for pos in range(i1, i2):
                    w_idx = script_stream[pos][0]
                    if not touched_words or touched_words[-1] != w_idx:
                        touched_words.append(w_idx)
                unmatched_words = [w_idx for w_idx in touched_words if w_idx not in word_spans]
                if unmatched_words:
                    dist = _distribute_window(unmatched_words, script_words, block_start, block_end)
                    for w_idx, (d_start, d_end) in dist.items():
                        _record_span(word_spans, w_idx, d_start, d_end)
                else:
                    # All touched words already had partial matches; expand boundary coverage
                    for w_idx in touched_words:
                        _record_span(word_spans, w_idx, block_start, block_end)

    # Collapse collected spans per matched script word
    matched_bounds: dict[int, tuple[float, float]] = {}
    for idx, spans_list in word_spans.items():
        s_min = min(pair[0] for pair in spans_list)
        e_max = max(pair[1] for pair in spans_list)
        matched_bounds[idx] = (s_min, max(s_min, e_max))

    # Pass 3: interpolate any remaining unmatched words between neighboring anchors
    n_words = len(script_words)
    cursor_idx = 0
    while cursor_idx < n_words:
        if cursor_idx in matched_bounds:
            cursor_idx += 1
            continue
        gap_start_idx = cursor_idx
        while cursor_idx < n_words and cursor_idx not in matched_bounds:
            cursor_idx += 1
        gap_end_idx = cursor_idx - 1

        left_ms = matched_bounds[gap_start_idx - 1][1] if gap_start_idx > 0 else 0.0
        right_ms = matched_bounds[gap_end_idx + 1][0] if gap_end_idx + 1 < n_words else duration_ms
        right_ms = max(left_ms, right_ms)

        gap_indices = list(range(gap_start_idx, gap_end_idx + 1))
        interpolated = _distribute_window(gap_indices, script_words, left_ms, right_ms)
        matched_bounds.update(interpolated)

    # Pass 4: enforce strict monotonic bounds and quantize to 30fps frames
    results: list[WordTimestamp] = []
    prev_start_ms = 0.0
    prev_end_ms = 0.0
    for idx, canonical_word in enumerate(script_words):
        raw_s, raw_e = matched_bounds[idx]
        clamped_s = max(prev_start_ms, min(float(raw_s), duration_ms))
        if clamped_s < prev_end_ms and prev_end_ms <= duration_ms:
            # Avoid overlapping previous word when room remains; keep within duration_ms
            clamped_s = min(duration_ms, max(clamped_s, prev_end_ms))
        clamped_e = max(clamped_s, min(float(raw_e), duration_ms))

        start_ms = min(duration_ms, round(clamped_s, 3))
        if idx > 0 and start_ms < results[-1].start_ms:
            start_ms = results[-1].start_ms
        end_ms = min(duration_ms, max(start_ms, round(clamped_e, 3)))

        start_frame = int(math.floor(start_ms * fps / 1000.0))
        end_frame = max(start_frame, int(math.ceil(end_ms * fps / 1000.0)))

        results.append(
            WordTimestamp(
                word=canonical_word,
                start_ms=start_ms,
                end_ms=end_ms,
                start_frame=start_frame,
                end_frame=end_frame,
            )
        )
        prev_start_ms = start_ms
        prev_end_ms = end_ms

    return results


__all__ = [
    "WhisperToken",
    "align_words_to_script",
    "transcribe_words_faster_whisper",
]
