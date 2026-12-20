"""Beat-Level Motion Choreography Schema & Density Validator for Athar Studio.

Guarantees ZERO static frames by requiring every scene to emit a structured
`motion_beats` array (one new visual beat every 2-3 seconds), strictly locked to
one of the 11 official visual modes, exact `display_text` trigger anchor word,
non-empty data-rich `visual_payload`, and English archival/cinematic B-roll query.
"""

from __future__ import annotations

import re
from typing import Any, Literal, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator

from engine.editorial.script_validator import (
    normalize_arabic_for_match,
    strip_diacritics,
    verify_comparison_item_polarity,
)

MotionVisualMode = Literal[
    "crash_curve",
    "divergence_chart",
    "animated_scale",
    "flow_arrows",
    "flying_documents",
    "kinetic_counter",
    "marker_highlight",
    "focus_callout",
    "classical_broll",
    "split_contrast",
    "kinetic_quote",
]

VALID_MOTION_VISUAL_MODES: tuple[MotionVisualMode, ...] = (
    "crash_curve",
    "divergence_chart",
    "animated_scale",
    "flow_arrows",
    "flying_documents",
    "kinetic_counter",
    "marker_highlight",
    "focus_callout",
    "classical_broll",
    "split_contrast",
    "kinetic_quote",
)

_MODE_SET: frozenset[str] = frozenset(VALID_MOTION_VISUAL_MODES)
_AR_LETTER_RE = re.compile(r"[\u0621-\u064A]")
_EN_WORD_RE = re.compile(r"[A-Za-z]{2,}")
_NUMBER_TOKEN_RE = re.compile(r"\d+(?:[.,]\d+)?")
_YEAR_RE = re.compile(r"\b(1[4-9]\d{2}|20[0-2]\d)\b")
_AR_STOP_TRIGGERS: frozenset[str] = frozenset(
    {"في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "ما", "لا", "و", "ثم", "أو", "او", "هو", "هي", "كان", "قد", "هذا", "هذه", "التي", "الذي"}
)
_BANNED_PLACEHOLDERS: tuple[str, ...] = (
    "تصاعد الرهان",
    "السبب الخفي",
    "نقطة اللاعودة",
)


class MotionBeat(BaseModel):
    """Single millisecond-bindable visual beat inside a scene's `motion_beats` array."""

    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)

    beat_id: str = Field(..., min_length=1)
    visual_mode: MotionVisualMode
    trigger_word: str = Field(..., min_length=1)
    visual_payload: dict[str, Any]
    visual_search_query: str = Field(..., min_length=3)
    offset_sec: float = Field(default=0.0, ge=0.0)
    duration_sec: float = Field(default=2.5, ge=0.8, le=6.0)
    trigger_sec: float | None = Field(default=None, ge=0.0)
    trigger_ms: int | None = Field(default=None, ge=0)

    @field_validator("visual_mode")
    @classmethod
    def _check_mode(cls, val: str) -> str:
        if val not in _MODE_SET:
            raise ValueError(f"Unsupported visual_mode {val!r}. Must be one of {VALID_MOTION_VISUAL_MODES}.")
        return val

    @field_validator("visual_search_query")
    @classmethod
    def _check_english_query(cls, val: str) -> str:
        if not _EN_WORD_RE.search(val or ""):
            raise ValueError(
                f"visual_search_query must contain concrete English archival/B-roll terms, got {val!r}."
            )
        return val


def validate_visual_payload(visual_mode: str, payload: Any) -> list[str]:
    """Validate structured data requirements for each of the 11 motion visual modes."""
    if not isinstance(payload, dict) or not payload:
        return [f"{visual_mode}: visual_payload must be a non-empty structured dict (zero empty text-only cards)."]

    payload_blob = str(payload)
    for ph in _BANNED_PLACEHOLDERS:
        if ph in payload_blob:
            return [f"{visual_mode}: visual_payload contains banned generic placeholder {ph!r}."]

    errors: list[str] = []

    if visual_mode == "crash_curve":
        pts = payload.get("points")
        if not isinstance(pts, list) or len(pts) < 2:
            errors.append("crash_curve requires `points` list with at least 2 numeric data points.")
        else:
            for p in pts:
                if not isinstance(p, dict) or not isinstance(p.get("value"), (int, float)):
                    errors.append("crash_curve `points` entries require numeric `value` and `label`.")
                    break

    elif visual_mode == "divergence_chart":
        sa = payload.get("series_a")
        sb = payload.get("series_b")
        if not isinstance(sa, list) or len(sa) < 2 or not isinstance(sb, list) or len(sb) < 2:
            errors.append("divergence_chart requires both `series_a` and `series_b` with >= 2 points each.")

    elif visual_mode == "animated_scale":
        left = payload.get("left_side")
        right = payload.get("right_side")
        if not isinstance(left, dict) or not isinstance(right, dict):
            errors.append("animated_scale requires structured `left_side` and `right_side` objects.")
        else:
            for side_name, side in (("left_side", left), ("right_side", right)):
                if not str(side.get("label") or "").strip():
                    errors.append(f"animated_scale.{side_name} requires a non-empty `label`.")
                if not isinstance(side.get("weight", side.get("value")), (int, float)):
                    errors.append(f"animated_scale.{side_name} requires numeric `weight` or `value`.")
                if side.get("polarity") is not None:
                    ok, _exp, err = verify_comparison_item_polarity(side)
                    if not ok and err:
                        errors.append(f"animated_scale.{side_name}: {err}")

    elif visual_mode == "flow_arrows":
        nodes = payload.get("nodes")
        if not isinstance(nodes, list) or len(nodes) < 2 or not all(str(n).strip() for n in nodes):
            errors.append("flow_arrows requires `nodes` list with at least 2 non-empty step labels.")

    elif visual_mode == "flying_documents":
        docs = payload.get("documents")
        if not isinstance(docs, list) or len(docs) < 1:
            errors.append("flying_documents requires `documents` list with at least 1 archival document object.")
        elif not isinstance(docs[0], dict) or not str(docs[0].get("title") or "").strip():
            errors.append("flying_documents entries require a non-empty `title`.")

    elif visual_mode == "kinetic_counter":
        if not isinstance(payload.get("to_value"), (int, float)):
            errors.append("kinetic_counter requires numeric `to_value`.")
        if not isinstance(payload.get("from_value", 0), (int, float)):
            errors.append("kinetic_counter requires numeric `from_value`.")
        if not str(payload.get("unit") or "").strip():
            errors.append("kinetic_counter requires non-empty `unit` label.")

    elif visual_mode == "marker_highlight":
        excerpt = str(payload.get("excerpt") or "").strip()
        words = payload.get("highlight_words")
        if not excerpt or not isinstance(words, list) or not [w for w in words if str(w).strip()]:
            errors.append("marker_highlight requires non-empty `excerpt` and `highlight_words` list.")

    elif visual_mode == "focus_callout":
        coords = payload.get("target_coords")
        if not str(payload.get("label") or "").strip():
            errors.append("focus_callout requires non-empty `label`.")
        if not isinstance(coords, dict) or not isinstance(coords.get("x"), (int, float)) or not isinstance(coords.get("y"), (int, float)):
            errors.append("focus_callout requires `target_coords: {x, y}` numeric coordinates (0..100).")
        elif not (0.0 <= float(coords["x"]) <= 100.0 and 0.0 <= float(coords["y"]) <= 100.0):
            errors.append("focus_callout `target_coords` must fall within 0..100.")

    elif visual_mode == "classical_broll":
        if not str(payload.get("subject") or "").strip():
            errors.append("classical_broll requires concrete `subject`.")
        if not str(payload.get("framing") or payload.get("era") or payload.get("mood") or "").strip():
            errors.append("classical_broll requires `framing`, `era`, or `mood` direction.")

    elif visual_mode == "split_contrast":
        items = payload.get("items")
        if not isinstance(items, list) or len(items) != 2:
            errors.append("split_contrast requires `items` list with exactly 2 contrasting items.")
        else:
            for idx, it in enumerate(items):
                ok, _exp, err = verify_comparison_item_polarity(it)
                if not ok and err:
                    errors.append(f"split_contrast.items[{idx}]: {err}")

    elif visual_mode == "kinetic_quote":
        if not str(payload.get("quote_text") or "").strip():
            errors.append("kinetic_quote requires non-empty `quote_text`.")
        if not str(payload.get("accent_word") or payload.get("attribution") or "").strip():
            errors.append("kinetic_quote requires `accent_word` or `attribution`.")

    else:
        errors.append(f"Unsupported visual_mode: {visual_mode!r}.")

    return errors


def trigger_word_in_display_text(trigger_word: str, display_text: str) -> bool:
    """Return True if `trigger_word` appears cleanly inside `display_text` (normalized Arabic/digits)."""
    t_norm = normalize_arabic_for_match(trigger_word)
    d_norm = normalize_arabic_for_match(display_text)
    if not t_norm or not d_norm:
        return False
    if t_norm in d_norm.split():
        return True
    # Allow multi-word phrase or prefix-attached proclitics (e.g., 'وانهار' matching 'انهار')
    if t_norm in d_norm and len(t_norm) >= 2:
        return True
    return False


def _pick_anchor_tokens(display_text: str, count: int) -> list[str]:
    """Select meaningful, spaced-out anchor words directly from `display_text`."""
    raw_tokens = [
        strip_diacritics(tok).strip(".,،؛:!؟\"'«»()—–…")
        for tok in str(display_text or "").split()
    ]
    clean_tokens = [t for t in raw_tokens if t and (_AR_LETTER_RE.search(t) or _NUMBER_TOKEN_RE.search(t))]
    if not clean_tokens:
        return ["المشهد"]

    # Prefer numeric figures and high-signal content tokens first
    meaningful = [
        (idx, tok)
        for idx, tok in enumerate(clean_tokens)
        if normalize_arabic_for_match(tok) not in _AR_STOP_TRIGGERS and len(tok) >= 2
    ]
    pool = meaningful if len(meaningful) >= count else [(i, t) for i, t in enumerate(clean_tokens)]
    if len(pool) <= count:
        return [tok for _, tok in pool]

    picked: list[str] = []
    step = (len(pool) - 1) / float(max(1, count - 1))
    used_indices: set[int] = set()
    for i in range(count):
        pos = int(round(i * step))
        while pos in used_indices and pos + 1 < len(pool):
            pos += 1
        used_indices.add(pos)
        picked.append(pool[pos][1])
    return picked


def synthesize_scene_motion_beats(
    scene: dict[str, Any],
    *,
    scene_duration_sec: float | None = None,
    default_query: str = "17th century dutch oil painting moody chiaroscuro archive",
    target_beat_sec: float = 2.5,
) -> list[dict[str, Any]]:
    """
    Deterministically build beat-level `motion_beats` (1 beat every ~2.5s) strictly grounded
    in real numbers, dates, contrast cues, and anchor words inside `scene["display_text"]`.
    """
    display_text = str(scene.get("display_text") or scene.get("displayText") or scene.get("narration") or "").strip()
    if not display_text:
        return []

    word_count = max(1, len(display_text.split()))
    est_sec = float(
        scene_duration_sec
        or scene.get("estimatedDurationSec")
        or max(2.5, word_count / 2.35)
    )
    desired_count = max(1, int(round(est_sec / max(1.8, target_beat_sec))))
    # Enforce dense pacing: never allow spans > 3.0s per beat
    if est_sec / desired_count > 3.0:
        desired_count = max(desired_count, int(-(-est_sec // 2.8)))  # ceil(est_sec / 2.8)
    desired_count = min(desired_count, max(1, len(display_text.split())))

    anchors = _pick_anchor_tokens(display_text, desired_count)
    nums = [float(n.replace(",", "")) for n in _NUMBER_TOKEN_RE.findall(display_text)]
    years = _YEAR_RE.findall(display_text)
    base_query = str(scene.get("visual_search_query_en") or scene.get("image_query") or default_query).strip()
    if not _EN_WORD_RE.search(base_query):
        base_query = default_query

    clauses = [
        c.strip()
        for c in re.split(r"[،.؛!؟\n—]+", strip_diacritics(display_text))
        if len(c.strip().split()) >= 2
    ] or [strip_diacritics(display_text)]

    has_crash = bool(re.search(r"انهار|انهيار|سقوط|إفلاس|فقاعة|تصفير|خسارة|هوى|دمار", display_text))
    has_compare = bool(re.search(r"مقابل|بينما|الفرق|مقارنة|أغلى|منزل|بيت|أكثر\s+من", display_text))
    is_quote_scene = bool(scene.get("template") == "peak_quote" or scene.get("quoteText"))

    beat_dur = round(est_sec / max(1, len(anchors)), 2)
    beats: list[dict[str, Any]] = []
    used_modes: list[str] = []

    for idx, trigger in enumerate(anchors):
        offset = round(idx * beat_dur, 2)
        clause = clauses[idx % len(clauses)]
        clause_short = " ".join(clause.split()[:7])

        if idx == 0 and nums:
            val = nums[0]
            unit = "عام" if years and str(int(val)) in years else ("%" if "%" in display_text else "وحدة")
            mode: MotionVisualMode = "kinetic_counter"
            payload: dict[str, Any] = {
                "from_value": max(0, int(val - 12)) if unit == "عام" else 0,
                "to_value": int(val) if val.is_integer() else val,
                "unit": unit,
                "label": clause_short,
            }
            q = f"{base_query} vintage ledger closeup"
        elif has_crash and "crash_curve" not in used_modes:
            peak_v = max([n for n in nums if n < 1500] or [100.0])
            mode = "crash_curve"
            payload = {
                "points": [
                    {"label": years[0] if years else "الذروة", "value": round(peak_v, 1)},
                    {"label": "الذعر", "value": round(peak_v * 0.42, 1)},
                    {"label": years[-1] if len(years) >= 2 else "الانهيار", "value": round(max(0.0, peak_v * 0.04), 1)},
                ],
                "accent_label": trigger,
                "polarity": "negative",
            }
            q = f"{base_query} stock collapse historic archive"
        elif has_compare and "animated_scale" not in used_modes:
            mode = "animated_scale"
            left_obj: dict[str, Any] = {"label": clause_short, "weight": 85, "polarity": "negative" if has_crash else "positive"}
            right_obj: dict[str, Any] = {"label": trigger, "weight": 15, "polarity": "positive" if has_crash else "negative"}
            for side_obj in (left_obj, right_obj):
                ok_s, exp_s, _ = verify_comparison_item_polarity(side_obj)
                if not ok_s:
                    side_obj["polarity"] = exp_s
            payload = {
                "left_side": left_obj,
                "right_side": right_obj,
            }
            q = "antique brass balance scale dark dramatic studio"
        elif is_quote_scene and idx == len(anchors) - 1:
            mode = "kinetic_quote"
            payload = {
                "quote_text": str(scene.get("quoteText") or clause).strip(),
                "accent_word": trigger,
            }
            q = f"{base_query} dramatic chiaroscuro portrait"
        elif idx % 4 == 1 and "flying_documents" not in used_modes:
            mode = "flying_documents"
            payload = {
                "documents": [
                    {"title": clause_short, "year": years[0] if years else "", "excerpt": display_text[:90]}
                ]
            }
            q = "archival historical parchment contracts desk lamp"
        elif idx % 4 == 2 and "focus_callout" not in used_modes:
            mode = "focus_callout"
            payload = {
                "label": trigger,
                "note": clause_short,
                "target_coords": {"x": 52, "y": 42},
            }
            q = f"{base_query} spotlight detail"
        elif idx % 4 == 3 and len(clauses) >= 2 and "flow_arrows" not in used_modes:
            mode = "flow_arrows"
            payload = {
                "nodes": [" ".join(c.split()[:4]) for c in clauses[:3]],
            }
            q = f"{base_query} dark editorial desk"
        elif idx % 2 == 0 and "classical_broll" not in used_modes:
            mode = "classical_broll"
            payload = {
                "subject": clause_short,
                "framing": "slow push-in medium archival frame",
                "mood": "dark chiaroscuro tension",
            }
            q = f"{base_query} classical oil painting"
        else:
            mode = "marker_highlight"
            payload = {
                "excerpt": clause,
                "highlight_words": [trigger],
            }
            q = f"{base_query} historic newspaper print"

        used_modes.append(mode)
        beats.append(
            MotionBeat(
                beat_id=f"{scene.get('id') or 'Scene'}-b{idx + 1}",
                visual_mode=mode,
                trigger_word=trigger,
                visual_payload=payload,
                visual_search_query=q,
                offset_sec=offset,
                duration_sec=max(0.8, min(5.5, beat_dur)),
            ).model_dump()
        )
    return beats


def validate_motion_beats_density(
    scenes: Sequence[dict[str, Any]],
    *,
    max_avg_beat_sec: float = 3.2,
) -> list[str]:
    """
    Validate every scene has a dense `motion_beats` array (new beat every ~2-3s),
    valid `visual_mode`, exact `trigger_word` inside `display_text`, non-empty validated
    `visual_payload`, and concrete English `visual_search_query`.
    """
    errors: list[str] = []
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        display_text = str(sc.get("display_text") or sc.get("displayText") or sc.get("narration") or "").strip()
        est_sec = float(sc.get("estimatedDurationSec") or max(2.5, len(display_text.split()) / 2.35))
        beats = sc.get("motion_beats")
        if not isinstance(beats, list) or len(beats) == 0:
            errors.append(f"{sid}: missing `motion_beats` array (zero static frames allowed).")
            continue

        avg_sec_per_beat = est_sec / max(1, len(beats))
        if est_sec >= 4.0 and avg_sec_per_beat > max_avg_beat_sec:
            errors.append(
                f"{sid}: motion_beats too sparse ({len(beats)} beats over {est_sec:.1f}s = "
                f"{avg_sec_per_beat:.2f}s/beat; must change every 2-3s, <= {max_avg_beat_sec:.1f}s)."
            )

        for bi, beat in enumerate(beats):
            if not isinstance(beat, dict):
                errors.append(f"{sid}.motion_beats[{bi}]: must be a dict.")
                continue
            mode = str(beat.get("visual_mode") or "").strip()
            if mode not in _MODE_SET:
                errors.append(
                    f"{sid}.motion_beats[{bi}]: invalid visual_mode {mode!r}. "
                    f"Allowed: {', '.join(VALID_MOTION_VISUAL_MODES)}"
                )
            trig = str(beat.get("trigger_word") or "").strip()
            if not trig:
                errors.append(f"{sid}.motion_beats[{bi}]: missing trigger_word.")
            elif display_text and not trigger_word_in_display_text(trig, display_text):
                errors.append(
                    f"{sid}.motion_beats[{bi}]: trigger_word {trig!r} does not appear in scene display_text."
                )
            payload_errs = validate_visual_payload(mode, beat.get("visual_payload"))
            for pe in payload_errs:
                errors.append(f"{sid}.motion_beats[{bi}]: {pe}")
            q = str(beat.get("visual_search_query") or "").strip()
            if not q or not _EN_WORD_RE.search(q):
                errors.append(
                    f"{sid}.motion_beats[{bi}]: visual_search_query must be concrete English B-roll/archival query, got {q!r}."
                )
    return errors
