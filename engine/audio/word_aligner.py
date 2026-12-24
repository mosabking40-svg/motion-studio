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
import sys
from typing import Any, Callable, Sequence

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from engine.core.locks import probe_audio_duration_sec  # noqa: E402

_LOGGER = logging.getLogger(__name__)

_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_PUNCT_RE = re.compile(r"""[.,،؛:!؟?"'«»()\-—–…\[\]{}]""")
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
    """Normalize Arabic/Latin/numeric token for robust Whisper-to-display matching."""
    s = str(token or "").translate(_ARABIC_INDIC_TRANS)
    s = _DIACRITICS_RE.sub("", s)
    s = re.sub(r"[أإآ]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    s = _PUNCT_RE.sub("", s).lower().strip()
    return s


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


def transcribe_with_faster_whisper(
    audio_path: str | Path,
    model_size: str = "small",
    initial_prompt: str = "",
) -> list[dict[str, Any]]:
    """
    Run free, open-source `faster-whisper` on CPU (`word_timestamps=True`, `language="ar"`).
    Raises cleanly if `faster-whisper` is unavailable or fails so caller can log fallback mode.
    """
    resolved_model = model_size if model_size in ("tiny", "base", "small", "medium") else "small"
    from faster_whisper import WhisperModel  # type: ignore[import-not-found]

    cpu_threads = os.cpu_count() or 2
    _LOGGER.info(
        "[word-aligner] Loading faster-whisper model=%s device=cpu compute_type=int8 cpu_threads=%d beam_size=1 language=ar",
        resolved_model,
        cpu_threads,
    )
    model = WhisperModel(resolved_model, device="cpu", compute_type="int8", cpu_threads=cpu_threads)
    segments, _info = model.transcribe(
        str(audio_path),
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

    w_norms = [normalize_align_token(w.get("word")) for w in whisper_words]
    t_norms = [normalize_align_token(tok) for _, tok, _ in flat]

    matched: list[tuple[float, float, float | None] | None] = [None] * m
    cursor = 0
    matched_count = 0

    for i in range(m):
        tn = t_norms[i]
        if not tn:
            continue
        search_end = min(k, cursor + 10)
        best_j = -1
        best_sim = 0.0
        for j in range(cursor, search_end):
            sim = _token_sim(tn, w_norms[j])
            if sim > best_sim:
                best_sim = sim
                best_j = j
                if sim == 1.0:
                    break
        if best_j >= 0 and best_sim >= 0.58:
            ww = whisper_words[best_j]
            ws = max(0.0, float(ww["start"]))
            we = max(ws + 0.04, float(ww["end"]))
            matched[i] = (ws, we, ww.get("probability"))
            cursor = best_j + 1
            matched_count += 1

    if matched_count == 0:
        _LOGGER.warning("[word-aligner] Zero token matches against Whisper output; falling back proportionally.")
        return proportional_word_timings(scenes, total_duration_sec)

    resolved: list[tuple[float, float, float | None]] = [(0.0, 0.0, None)] * m
    safe_total = max(total_duration_sec, max(float(w["end"]) for w in whisper_words))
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
        span = max((gap_end - gap_start) * 0.05, right_s - left_s)
        weights = [max(2, len(t_norms[g])) for g in range(gap_start, gap_end)]
        total_w = float(max(1, sum(weights)))
        cur = left_s
        for offset, g in enumerate(range(gap_start, gap_end)):
            part = (weights[offset] / total_w) * span
            end_s = right_s if offset == (gap_end - gap_start - 1) and right_s > cur else cur + max(0.04, part)
            resolved[g] = (cur, max(cur + 0.04, end_s), None)
            cur = max(cur + 0.04, end_s)

    # Enforce monotonic non-decreasing timestamps
    out: list[WordTiming] = []
    prev_end = 0.0
    for (sid, tok, w_idx), (s, e, prob) in zip(flat, resolved):
        s_clamped = max(prev_end, min(safe_total - 0.04, s))
        e_clamped = max(s_clamped + 0.04, min(safe_total, e))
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
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    slug = str(script.get("slug") or "episode").strip()
    resolved_audio_str = str(audio_path or "")

    probed_dur = float(duration_sec) if (duration_sec is not None and duration_sec > 0) else None
    if probed_dur is None and audio_path and Path(audio_path).is_file():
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

    music_drop_sec = compute_music_drop_sec(scenes, word_timings)
    scene_outputs = bind_motion_beat_triggers(scenes, word_timings)
    spinoffs_out = compute_spinoff_bounds(script.get("viral_spinoffs") or [], scene_outputs)

    manifest: dict[str, Any] = {
        "slug": slug,
        "audio_path": resolved_audio_str,
        "duration_sec": round(probed_dur, 3),
        "alignment_mode": alignment_mode,
        "whisper_model": used_model,
        "fallback_reason": fallback_reason,
        "music_drop_sec": music_drop_sec,
        "music_drop_ms": int(round(music_drop_sec * 1000)),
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
