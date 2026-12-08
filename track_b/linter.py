"""Stage 4 Fail-Fast Static Linter ([INV-07]) for Track-B VisualIR & Audio.

Validates VisualIR + QuantizedChapterTimelines + local 48kHz audio & visual
assets BEFORE any Remotion render starts:
- Frame continuity & zero-drift parity (0.0ms cumulative drift)
- MVP component scoping and anti-monotony (<= 2 identical consecutive scenes)
- Real word-wrapped LTR 16:9 text-overflow simulation (headline, subtext, payload)
- Banned AI cliché sweep across all visible visual copy & nested payloads
- Duration bounds (45..360 frames) and <= 60s (1800 frames) Pattern Interrupt cadence
- Component-specific structural data_payload contracts
- Local 48kHz PCM WAV sample-count parity & asset image integrity checks
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
import sys
from typing import Any, Iterable, Literal, Sequence

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.media_track_b import validate_image_bytes
from track_b.quantizer import SAMPLES_PER_FRAME, TARGET_SAMPLE_RATE, read_pcm16_mono_wav
from track_b.schemas import (
    MVP_VISUAL_COMPONENTS,
    QuantizedChapterTimeline,
    VisualIR,
    VisualSceneNode,
    find_banned_cliches,
)
from track_b.template_catalog import TEMPLATE_CATALOG

MIN_SCENE_FRAMES = 45    # 1.5s at 30fps
MAX_SCENE_FRAMES = 360   # 12.0s at 30fps
INTERRUPT_CHECK_MIN_TOTAL_FRAMES = 2250  # 75s at 30fps
MAX_PATTERN_INTERRUPT_GAP_FRAMES = 1800  # 60s at 30fps
MAX_CONSECUTIVE_IDENTICAL_COMPONENTS = 2

MAX_STATIC_NON_BREATHER_SEC = 7.0
MAX_CARD_WORDS = 18
MAX_LIST_ITEMS = 4
HOOK_WINDOW_SEC = 30.0
MAX_HOOK_SHOT_SEC = 3.5
ANTI_REPETITION_WINDOW = 10
MAX_RETENTION_INTERRUPT_GAP_SEC = 30.5

MILLERS_LAW_LIST_KEYS: tuple[str, ...] = (
    "items",
    "takeaways",
    "steps",
    "branches",
    "nodes",
    "left_points",
    "right_points",
    "events",
    "leftItems",
    "rightItems",
)

# (headline_chars_per_line, headline_max_lines, subtext_chars_per_line, subtext_max_lines, payload_item_max_chars)
DEFAULT_COMPONENT_TEXT_BUDGET: tuple[int, int, int, int, int] = (34, 2, 54, 2, 80)

COMPONENT_TEXT_BUDGETS: dict[str, tuple[int, int, int, int, int]] = {
    "KineticTitleCard": (34, 2, 56, 3, 80),
    "SplitComparison": (36, 2, 56, 2, 68),
    "AnimatedStatCounter": (36, 2, 58, 2, 65),
    "TimelineFlow": (38, 2, 58, 2, 70),
    "MindMapDiagram": (38, 2, 58, 2, 60),
    "QuoteSpotlight": (34, 2, 52, 2, 130),
    "DataBarChart": (38, 2, 60, 2, 42),
    "LineTrendGraph": (38, 2, 60, 2, 42),
    "HighlightedDocument": (34, 2, 54, 3, 120),
    "ProcessSteps": (38, 2, 58, 2, 70),
    "ContrastCallout": (36, 2, 56, 2, 90),
    "ChapterDivider": (32, 2, 52, 2, 75),
    "FocusChecklist": (38, 2, 58, 2, 75),
    "SummaryTakeawayCard": (36, 2, 56, 2, 90),
}

NON_DISPLAY_PAYLOAD_KEYS = frozenset(
    {
        "word_timings",
        "sha256",
        "audio_sha256",
        "asset_ref",
        "url",
        "source",
        "id",
        "scene_id",
        "unit",
        "axis_unit",
        "color",
        "accent_color",
        "hex",
        "fallback_motif",
        "prefix",
        "suffix",
        "checked",
    }
)
_NON_DISPLAY_PAYLOAD_KEYS = NON_DISPLAY_PAYLOAD_KEYS

SOFT_RETENTION_WARNING_CODES: frozenset[str] = frozenset(
    {
        "PATTERN_INTERRUPT_CADENCE_EXCEEDED",
        "STATIC_SHOT_TOO_LONG",
        "TEXT_CARD_TOO_DENSE",
        "MILLERS_LAW_ITEM_CAP_EXCEEDED",
        "SLOW_HOOK_PACING",
        "TEMPLATE_REPETITION_WINDOW",
        "CONSECUTIVE_TEMPLATE_FAMILY",
        "MISSING_CHAPTER_BREATHER",
    }
)


@dataclass(frozen=True)
class LintIssue:
    """Single structured validation issue emitted by the Track-B static linter."""

    severity: Literal["ERROR", "WARNING"]
    code: str
    scene_id: str | None
    message: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "severity": self.severity,
            "code": self.code,
            "scene_id": self.scene_id,
            "message": self.message,
        }


@dataclass(frozen=True)
class LintReport:
    """Aggregate static lint result returned before any Remotion render."""

    passed: bool
    errors: list[LintIssue]
    warnings: list[LintIssue]
    checked_scenes: int
    total_frames: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "checked_scenes": self.checked_scenes,
            "total_frames": self.total_frames,
            "error_count": len(self.errors),
            "warning_count": len(self.warnings),
            "errors": [e.to_dict() for e in self.errors],
            "warnings": [w.to_dict() for w in self.warnings],
        }


class StaticLintError(ValueError):
    """Fail-fast exception raised when VisualIR violates any [INV-07] lint rule."""

    def __init__(self, report: LintReport) -> None:
        self.report = report
        summary = "; ".join(
            f"[{err.code}] ({err.scene_id or 'global'}) {err.message}"
            for err in report.errors[:8]
        )
        if len(report.errors) > 8:
            summary += f"; ... (+{len(report.errors) - 8} more error(s))"
        super().__init__(f"Static lint failed with {len(report.errors)} error(s): {summary}")


def _char_visual_width(ch: str) -> float:
    if ch in "MWmw" or ch.isupper():
        return 1.18
    return 1.0


def _word_visual_width(word: str) -> float:
    return sum(_char_visual_width(ch) for ch in word)


def estimate_wrapped_lines(text: str, chars_per_line: int) -> int:
    """Simulate real word-wrapped LTR line count using wide-glyph visual weighting."""
    if not text or not text.strip():
        return 0
    limit = max(1, int(chars_per_line))
    total_lines = 0

    for raw_para in text.strip().splitlines():
        para = raw_para.strip()
        if not para:
            total_lines += 1
            continue

        line_width = 0.0
        lines_in_para = 1
        for word in para.split():
            w_width = _word_visual_width(word)
            if w_width > limit:
                if line_width > 0.0:
                    lines_in_para += 1
                    line_width = 0.0
                extra_lines = max(1, int(math.ceil(w_width / limit)))
                lines_in_para += extra_lines - 1
                rem = w_width % limit
                line_width = rem if rem > 0 else float(limit)
            elif line_width == 0.0:
                line_width = w_width
            elif line_width + 1.0 + w_width <= limit:
                line_width += 1.0 + w_width
            else:
                lines_in_para += 1
                line_width = w_width

        total_lines += lines_in_para

    return total_lines


def _iter_nested_strings(
    value: Any, *, key_path: str = "", skip_non_display: bool = False
) -> Iterable[tuple[str, str]]:
    if isinstance(value, str):
        yield key_path, value
        return
    if isinstance(value, dict):
        for k, v in value.items():
            k_str = str(k)
            if skip_non_display and k_str in _NON_DISPLAY_PAYLOAD_KEYS:
                continue
            next_path = f"{key_path}.{k_str}" if key_path else k_str
            yield from _iter_nested_strings(
                v, key_path=next_path, skip_non_display=skip_non_display
            )
        return
    if isinstance(value, (list, tuple)):
        for idx, item in enumerate(value):
            next_path = f"{key_path}[{idx}]"
            yield from _iter_nested_strings(
                item, key_path=next_path, skip_non_display=skip_non_display
            )


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val))


def _non_empty_str(val: Any) -> bool:
    return isinstance(val, str) and bool(val.strip())


def _count_numeric_series_points(series: Any) -> int:
    if not isinstance(series, list):
        return 0
    valid_pts = 0
    for item in series:
        if _is_number(item):
            valid_pts += 1
        elif isinstance(item, dict) and any(
            _is_number(item.get(k)) for k in ("value", "y", "val", "score")
        ):
            valid_pts += 1
    return valid_pts


def _count_named_entries(items: Any, keys: tuple[str, ...]) -> int:
    if not isinstance(items, list):
        return 0
    valid = 0
    for item in items:
        if _non_empty_str(item):
            valid += 1
        elif isinstance(item, dict) and any(_non_empty_str(item.get(k)) for k in keys):
            valid += 1
    return valid


def _validate_component_payload(scene: VisualSceneNode) -> list[str]:
    payload = scene.data_payload or {}
    comp = scene.component
    problems: list[str] = []

    if comp == "KineticTitleCard":
        if not _non_empty_str(payload.get("promise_label")):
            problems.append("KineticTitleCard requires non-empty 'promise_label'")

    elif comp == "SplitComparison":
        if not _non_empty_str(payload.get("left_title")):
            problems.append("SplitComparison requires non-empty 'left_title'")
        if not _non_empty_str(payload.get("right_title")):
            problems.append("SplitComparison requires non-empty 'right_title'")
        left_pts = payload.get("left_points")
        right_pts = payload.get("right_points")
        if not isinstance(left_pts, list) or not any(_non_empty_str(p) for p in left_pts):
            problems.append("SplitComparison requires non-empty 'left_points' list")
        if not isinstance(right_pts, list) or not any(_non_empty_str(p) for p in right_pts):
            problems.append("SplitComparison requires non-empty 'right_points' list")

    elif comp == "AnimatedStatCounter":
        raw_val = payload.get("value") if "value" in payload else payload.get("target_value")
        if not _is_number(raw_val):
            problems.append("AnimatedStatCounter requires numeric 'value' or 'target_value'")
        if not (_non_empty_str(payload.get("metric_label")) or _non_empty_str(payload.get("label"))):
            problems.append("AnimatedStatCounter requires non-empty 'metric_label'")

    elif comp == "TimelineFlow":
        events = payload.get("events")
        if not isinstance(events, list) or len(events) < 2:
            problems.append("TimelineFlow requires 'events' list with >= 2 items")
        else:
            valid_ev = 0
            for ev in events:
                if isinstance(ev, dict):
                    has_date = any(_non_empty_str(ev.get(k)) for k in ("date", "year", "time"))
                    has_title = any(_non_empty_str(ev.get(k)) for k in ("title", "label"))
                    if has_date and has_title:
                        valid_ev += 1
            if valid_ev < 2:
                problems.append(
                    "TimelineFlow 'events' must contain >= 2 objects with date/year and title/label"
                )

    elif comp == "MindMapDiagram":
        has_center = _non_empty_str(payload.get("center_label")) or _non_empty_str(
            payload.get("center_node")
        )
        if not has_center:
            problems.append("MindMapDiagram requires non-empty 'center_node' or 'center_label'")
        nodes = payload.get("nodes") if "nodes" in payload else payload.get("branches")
        if _count_named_entries(nodes, ("label", "title", "text")) < 2:
            problems.append("MindMapDiagram requires 'branches' (or 'nodes') with >= 2 items")

    elif comp == "QuoteSpotlight":
        has_quote = _non_empty_str(payload.get("quote_text"))
        emp = payload.get("emphasis_words")
        has_emphasis = isinstance(emp, list) and any(_non_empty_str(w) for w in emp)
        if not (has_quote or has_emphasis):
            problems.append("QuoteSpotlight requires 'quote_text' or non-empty 'emphasis_words'")

    elif comp == "DataBarChart":
        series = payload.get("series")
        if not isinstance(series, list) or len(series) < 2:
            problems.append("DataBarChart requires 'series' list with >= 2 points")
        elif _count_numeric_series_points(series) < 2:
            problems.append("DataBarChart 'series' must contain >= 2 numeric points")

    elif comp == "LineTrendGraph":
        pts = payload.get("points") if "points" in payload else payload.get("series")
        if not isinstance(pts, list) or len(pts) < 2:
            problems.append("LineTrendGraph requires 'points' (or 'series') list with >= 2 points")
        elif _count_numeric_series_points(pts) < 2:
            problems.append("LineTrendGraph 'points' must contain >= 2 numeric points")

    elif comp == "HighlightedDocument":
        has_title = (
            _non_empty_str(payload.get("document_title"))
            or _non_empty_str(payload.get("book_title"))
            or _non_empty_str(payload.get("source_title"))
        )
        has_source = any(
            _non_empty_str(payload.get(k))
            for k in ("source_author", "author", "excerpt", "citation_note")
        )
        if not has_title:
            problems.append(
                "HighlightedDocument requires non-empty 'source_title', 'document_title', or 'book_title'"
            )
        if not has_source:
            problems.append(
                "HighlightedDocument requires non-empty 'source_author', 'author', or 'excerpt'"
            )

    elif comp == "ProcessSteps":
        if _count_named_entries(payload.get("steps"), ("title", "label", "name")) < 2:
            problems.append("ProcessSteps requires 'steps' list with >= 2 items")

    elif comp == "ContrastCallout":
        has_exp = _non_empty_str(payload.get("expected_text")) or _non_empty_str(payload.get("myth"))
        has_act = _non_empty_str(payload.get("actual_text")) or _non_empty_str(
            payload.get("reality")
        )
        if not has_exp or not has_act:
            problems.append(
                "ContrastCallout requires non-empty 'expected_text'/'myth' and 'actual_text'/'reality'"
            )

    elif comp == "ChapterDivider":
        has_title = _non_empty_str(payload.get("chapter_title")) or _non_empty_str(
            payload.get("title")
        )
        ch_num = payload.get("chapter_number")
        has_num = (
            isinstance(ch_num, int) and not isinstance(ch_num, bool)
        ) or _non_empty_str(ch_num)
        if not has_title:
            problems.append("ChapterDivider requires non-empty 'chapter_title'")
        if not has_num:
            problems.append("ChapterDivider requires 'chapter_number'")

    elif comp == "FocusChecklist":
        if _count_named_entries(payload.get("items"), ("label", "title", "text")) < 2:
            problems.append("FocusChecklist requires 'items' list with >= 2 items")

    elif comp == "SummaryTakeawayCard":
        if _count_named_entries(payload.get("takeaways"), ("title", "label", "text")) < 2:
            problems.append("SummaryTakeawayCard requires 'takeaways' list with >= 2 items")

    return problems


def _resolve_asset_path(ref: str, assets_root: Path | None) -> Path | None:
    ref_path = Path(ref)
    if ref_path.is_absolute():
        return ref_path
    if assets_root is None:
        return None
    candidate = assets_root / ref_path
    if candidate.is_file():
        return candidate
    # Support paths stored relative to repo/cwd that already begin with assets_root path prefix
    root_norm = assets_root.as_posix().rstrip("/")
    ref_norm = ref_path.as_posix()
    if root_norm and ref_norm.startswith(root_norm + "/") and ref_path.is_file():
        return ref_path
    return candidate


def count_card_words(scene: VisualSceneNode) -> int:
    """Count visible text card words across headline, subtext, and primary body/quote."""
    parts: list[str] = []
    if scene.headline:
        parts.append(scene.headline.strip())
    if scene.subtext and scene.subtext.strip():
        parts.append(scene.subtext.strip())

    base_words = len(" ".join(parts).split())
    dp = scene.data_payload or {}
    vp = scene.visual_payload or {}

    extra_candidates: list[str] = []
    for raw in (vp.get("body"), vp.get("quote"), dp.get("quote_text"), dp.get("excerpt")):
        if isinstance(raw, str) and raw.strip():
            extra_candidates.append(raw.strip())

    if not (scene.subtext and scene.subtext.strip()) and extra_candidates:
        combined = " ".join(parts + [extra_candidates[0]]).split()
        return len(combined)

    max_extra = max((len(txt.split()) for txt in extra_candidates), default=0)
    return max(base_words, max_extra)


def _iter_millers_law_lists(scene: VisualSceneNode) -> Iterable[tuple[str, list[Any]]]:
    for container_name, container in (
        ("data_payload", scene.data_payload or {}),
        ("visual_payload", scene.visual_payload or {}),
    ):
        if not isinstance(container, dict):
            continue
        for key in MILLERS_LAW_LIST_KEYS:
            val = container.get(key)
            if isinstance(val, list):
                yield f"{container_name}.{key}", val
        comparison = container.get("comparison")
        if isinstance(comparison, dict):
            for comp_key in ("leftItems", "rightItems"):
                val = comparison.get(comp_key)
                if isinstance(val, list):
                    yield f"{container_name}.comparison.{comp_key}", val


def lint_visual_retention(
    scenes_or_ir: VisualIR | Sequence[VisualSceneNode | dict[str, Any]],
    *,
    fps: int = 30,
    require_templates: bool = True,
) -> LintReport:
    """Run Wave 4 psychology & retention QA checks (#21, #25, #72, #75, #91, #97, #100)."""
    errors: list[LintIssue] = []
    warnings: list[LintIssue] = []

    def add_error(code: str, scene_id: str | None, message: str) -> None:
        errors.append(LintIssue(severity="ERROR", code=code, scene_id=scene_id, message=message))

    if isinstance(scenes_or_ir, VisualIR):
        raw_scenes: Sequence[Any] = scenes_or_ir.scenes
        resolved_fps = max(1, int(scenes_or_ir.config.fps or fps))
    else:
        raw_scenes = list(scenes_or_ir or [])
        resolved_fps = max(1, int(fps))

    scenes: list[VisualSceneNode] = []
    for item in raw_scenes:
        if isinstance(item, VisualSceneNode):
            scenes.append(item)
        else:
            scenes.append(VisualSceneNode.model_validate(item))

    if not scenes:
        add_error("EMPTY_SCENES", None, "Retention linter received zero scenes")
        return LintReport(
            passed=False,
            errors=errors,
            warnings=warnings,
            checked_scenes=0,
            total_frames=0,
        )

    total_frames = sum(s.duration_frames for s in scenes)
    max_static_frames = int(round(MAX_STATIC_NON_BREATHER_SEC * resolved_fps))
    hook_window_frames = int(round(HOOK_WINDOW_SEC * resolved_fps))
    max_hook_frames = int(round(MAX_HOOK_SHOT_SEC * resolved_fps))

    recent_template_ids: list[str] = []
    prev_family: str | None = None

    chapter_order: list[int] = []
    scenes_by_chapter: dict[int, list[VisualSceneNode]] = {}

    last_psych_interrupt_frame = 0
    max_psych_gap_frames = int(round(MAX_RETENTION_INTERRUPT_GAP_SEC * resolved_fps))
    psych_gap_flagged = False

    for scene in scenes:
        if scene.chapter_index not in scenes_by_chapter:
            chapter_order.append(scene.chapter_index)
            scenes_by_chapter[scene.chapter_index] = []
        scenes_by_chapter[scene.chapter_index].append(scene)

        # 1. Any static non-breather shot longer than 7.0s
        if not scene.is_breather and scene.duration_frames > max_static_frames:
            add_error(
                "STATIC_SHOT_TOO_LONG",
                scene.scene_id,
                f"Static non-breather shot duration {scene.duration_frames / resolved_fps:.2f}s "
                f"({scene.duration_frames} frames) exceeds {MAX_STATIC_NON_BREATHER_SEC:.1f}s limit",
            )

        # 2a. Visual Density (#25): non-breather text card exceeding 18 words
        if not scene.is_breather:
            card_words = count_card_words(scene)
            if card_words > MAX_CARD_WORDS:
                add_error(
                    "TEXT_CARD_TOO_DENSE",
                    scene.scene_id,
                    f"Text card contains {card_words} words (max {MAX_CARD_WORDS} words, #25)",
                )

        # 2b. Miller's Law (#21): list/grid exceeding 4 items
        for field_path, lst in _iter_millers_law_lists(scene):
            if len(lst) > MAX_LIST_ITEMS:
                add_error(
                    "MILLERS_LAW_ITEM_CAP_EXCEEDED",
                    scene.scene_id,
                    f"{field_path} has {len(lst)} items (max {MAX_LIST_ITEMS}, #21)",
                )

        # 3. 30s Hook pacing (#91): any shot > 3.5s starting in 0-30s
        if scene.start_frame < hook_window_frames and scene.duration_frames > max_hook_frames:
            add_error(
                "SLOW_HOOK_PACING",
                scene.scene_id,
                f"Opening 30s hook shot duration {scene.duration_frames / resolved_fps:.2f}s "
                f"exceeds {MAX_HOOK_SHOT_SEC:.1f}s limit (#91)",
            )

        # 5. Template validity, 10-scene anti-repetition window & no consecutive family (#97)
        tpl = None
        if not scene.template_id or not str(scene.template_id).strip():
            if require_templates:
                add_error(
                    "MISSING_TEMPLATE_ID",
                    scene.scene_id,
                    "Scene missing template_id in retention mode",
                )
            prev_family = None
        else:
            tid_norm = scene.template_id.strip().upper()
            tpl = TEMPLATE_CATALOG.get(tid_norm)
            if tpl is None:
                add_error(
                    "INVALID_TEMPLATE_ID",
                    scene.scene_id,
                    f"Invalid template_id {scene.template_id!r}; expected T001..T200",
                )
                prev_family = None
            else:
                if tid_norm in recent_template_ids[-ANTI_REPETITION_WINDOW:]:
                    add_error(
                        "TEMPLATE_REPETITION_WINDOW",
                        scene.scene_id,
                        f"template_id {tid_norm!r} repeated within {ANTI_REPETITION_WINDOW}-scene window (#97)",
                    )
                if prev_family is not None and tpl.family == prev_family:
                    add_error(
                        "CONSECUTIVE_TEMPLATE_FAMILY",
                        scene.scene_id,
                        f"Consecutive scenes share identical visual family {tpl.family!r} (#97)",
                    )
                recent_template_ids.append(tid_norm)
                prev_family = tpl.family

        # Scheduled pattern interrupts (#75)
        if not psych_gap_flagged and total_frames > hook_window_frames:
            gap_frames = scene.start_frame - last_psych_interrupt_frame
            if gap_frames > max_psych_gap_frames:
                add_error(
                    "PATTERN_INTERRUPT_CADENCE_EXCEEDED",
                    scene.scene_id,
                    f"Gap without pattern-interrupt psychological template reached "
                    f"{gap_frames / resolved_fps:.1f}s (> 30s, #75)",
                )
                psych_gap_flagged = True
            is_psych_interrupt = bool(
                scene.pattern_interrupt and (tpl is None or tpl.group == "psychological")
            )
            if is_psych_interrupt:
                last_psych_interrupt_frame = scene.start_frame

    # 4. Missing chapter-end breather in multi-chapter episodes (#72)
    if len(chapter_order) >= 2:
        for ch_idx in chapter_order[:-1]:
            ch_scenes = scenes_by_chapter[ch_idx]
            if not ch_scenes[-1].is_breather:
                add_error(
                    "MISSING_CHAPTER_BREATHER",
                    ch_scenes[-1].scene_id,
                    f"Multi-chapter episode missing chapter-end breather (is_breather=True) at end of chapter {ch_idx} (#72)",
                )

    return LintReport(
        passed=(len(errors) == 0),
        errors=errors,
        warnings=warnings,
        checked_scenes=len(scenes),
        total_frames=total_frames,
    )


def lint_visual_ir(
    visual_ir: VisualIR,
    chapter_timelines: list[QuantizedChapterTimeline] | None = None,
    audio_dir: Path | str | None = None,
    assets_root: Path | str | None = None,
    mvp_only: bool = False,
    enforce_retention: bool | None = None,
) -> LintReport:
    """Run all [INV-07] static lint checks across VisualIR, timelines, audio, and assets."""
    errors: list[LintIssue] = []
    warnings: list[LintIssue] = []

    def add_error(code: str, scene_id: str | None, message: str) -> None:
        errors.append(LintIssue(severity="ERROR", code=code, scene_id=scene_id, message=message))

    def add_warning(code: str, scene_id: str | None, message: str) -> None:
        warnings.append(LintIssue(severity="WARNING", code=code, scene_id=scene_id, message=message))

    scenes = list(visual_ir.scenes or [])
    if not scenes:
        add_error("EMPTY_SCENES", None, "VisualIR contains no VisualSceneNode entries")
        return LintReport(
            passed=False,
            errors=errors,
            warnings=warnings,
            checked_scenes=0,
            total_frames=visual_ir.total_frames,
        )

    # 1. Frame continuity & total_frames parity
    if scenes[0].start_frame != 0:
        add_error(
            "FRAME_CONTINUITY_BROKEN",
            scenes[0].scene_id,
            f"First scene must start at frame 0, got {scenes[0].start_frame}",
        )

    expected_cursor = 0
    seen_ids: set[str] = set()
    consecutive_component: str | None = None
    consecutive_count = 0

    for idx, scene in enumerate(scenes):
        if scene.scene_id in seen_ids:
            add_error("DUPLICATE_SCENE_ID", scene.scene_id, f"Duplicate scene_id {scene.scene_id!r}")
        seen_ids.add(scene.scene_id)

        if scene.start_frame != expected_cursor:
            add_error(
                "FRAME_CONTINUITY_BROKEN",
                scene.scene_id,
                f"Scene start_frame ({scene.start_frame}) != expected contiguous frame ({expected_cursor})",
            )
        expected_cursor = scene.start_frame + scene.duration_frames

        # 2. Component scope & anti-monotony
        if mvp_only and scene.component not in MVP_VISUAL_COMPONENTS:
            add_error(
                "NON_MVP_COMPONENT",
                scene.scene_id,
                f"Component {scene.component!r} is outside MVP_VISUAL_COMPONENTS",
            )

        if scene.component == consecutive_component:
            consecutive_count += 1
            if consecutive_count > MAX_CONSECUTIVE_IDENTICAL_COMPONENTS:
                add_error(
                    "MONOTONOUS_COMPONENTS",
                    scene.scene_id,
                    f"Component {scene.component!r} repeated {consecutive_count} consecutive scenes "
                    f"(max {MAX_CONSECUTIVE_IDENTICAL_COMPONENTS})",
                )
        else:
            consecutive_component = scene.component
            consecutive_count = 1

        # 3. LTR text overflow (Layer 1 word-wrap simulator + char caps)
        budget = COMPONENT_TEXT_BUDGETS.get(scene.component, DEFAULT_COMPONENT_TEXT_BUDGET)
        h_cpl, h_max_lines, s_cpl, s_max_lines, payload_max_chars = budget

        if not isinstance(scene.headline, str) or not scene.headline.strip():
            add_error("EMPTY_HEADLINE", scene.scene_id, "Scene headline must be non-empty")
        else:
            if len(scene.headline) > scene.max_headline_chars:
                add_error(
                    "HEADLINE_CHAR_BUDGET_EXCEEDED",
                    scene.scene_id,
                    f"Headline length ({len(scene.headline)}) exceeds max_headline_chars ({scene.max_headline_chars})",
                )
            h_lines = estimate_wrapped_lines(scene.headline, h_cpl)
            if h_lines > h_max_lines:
                add_error(
                    "LTR_HEADLINE_OVERFLOW",
                    scene.scene_id,
                    f"Headline wraps to {h_lines} lines at {h_cpl} cpl (max {h_max_lines} lines for {scene.component})",
                )

        if len(scene.subtext) > scene.max_subtext_chars:
            add_error(
                "SUBTEXT_CHAR_BUDGET_EXCEEDED",
                scene.scene_id,
                f"Subtext length ({len(scene.subtext)}) exceeds max_subtext_chars ({scene.max_subtext_chars})",
            )
        if scene.subtext.strip():
            s_lines = estimate_wrapped_lines(scene.subtext, s_cpl)
            if s_lines > s_max_lines:
                add_error(
                    "LTR_SUBTEXT_OVERFLOW",
                    scene.scene_id,
                    f"Subtext wraps to {s_lines} lines at {s_cpl} cpl (max {s_max_lines} lines for {scene.component})",
                )

        for key_path, text_val in _iter_nested_strings(
            scene.data_payload, skip_non_display=True
        ):
            if len(text_val.strip()) > payload_max_chars:
                add_error(
                    "LTR_PAYLOAD_OVERFLOW",
                    scene.scene_id,
                    f"data_payload.{key_path} length ({len(text_val.strip())}) exceeds "
                    f"limit ({payload_max_chars} chars for {scene.component})",
                )

        # 4. Banned AI cliché sweep across headline, subtext, and all payload strings
        cliche_sources: list[tuple[str, str]] = [
            ("headline", scene.headline),
            ("subtext", scene.subtext),
        ]
        cliche_sources.extend(
            (f"data_payload.{kp}", val)
            for kp, val in _iter_nested_strings(scene.data_payload, skip_non_display=False)
        )
        for field_label, candidate_text in cliche_sources:
            cliches = find_banned_cliches(candidate_text)
            if cliches:
                add_error(
                    "BANNED_CLICHE_IN_VISUAL",
                    scene.scene_id,
                    f"{field_label} contains banned AI cliché(s): {', '.join(cliches)}",
                )

        # 5. Duration bounds
        if scene.duration_frames < MIN_SCENE_FRAMES:
            add_error(
                "SCENE_TOO_SHORT",
                scene.scene_id,
                f"duration_frames ({scene.duration_frames}) < minimum {MIN_SCENE_FRAMES} frames (1.5s)",
            )
        elif scene.duration_frames > MAX_SCENE_FRAMES:
            add_error(
                "SCENE_TOO_LONG",
                scene.scene_id,
                f"duration_frames ({scene.duration_frames}) > maximum {MAX_SCENE_FRAMES} frames (12.0s)",
            )

        # 6. Component data_payload structural contracts
        for problem in _validate_component_payload(scene):
            add_error("INVALID_COMPONENT_PAYLOAD", scene.scene_id, problem)

        # 7b. Asset integrity & fallback motif checks
        if not isinstance(scene.fallback_motif, str) or not scene.fallback_motif.strip():
            add_error(
                "MISSING_FALLBACK_MOTIF",
                scene.scene_id,
                "Scene fallback_motif must be non-empty",
            )

        if scene.asset_ref:
            assets_root_path = Path(assets_root) if assets_root is not None else None
            resolved_asset = _resolve_asset_path(scene.asset_ref, assets_root_path)
            if resolved_asset is not None:
                if not resolved_asset.is_file():
                    add_error(
                        "ASSET_MISSING_OR_CORRUPT",
                        scene.scene_id,
                        f"Referenced asset file does not exist: {resolved_asset}",
                    )
                else:
                    try:
                        raw_asset = resolved_asset.read_bytes()
                    except OSError as exc:
                        add_error(
                            "ASSET_MISSING_OR_CORRUPT",
                            scene.scene_id,
                            f"Cannot read asset file {resolved_asset}: {exc}",
                        )
                    else:
                        ok, reason, dims = validate_image_bytes(
                            raw_asset, min_width=240, min_height=240, allow_svg=True
                        )
                        if not ok:
                            add_error(
                                "ASSET_MISSING_OR_CORRUPT",
                                scene.scene_id,
                                f"Asset {resolved_asset} failed validation ({reason}, dims={dims})",
                            )
        elif scene.component == "HighlightedDocument":
            add_warning(
                "MISSING_PREFERRED_ASSET",
                scene.scene_id,
                f"{scene.component} has asset_ref=None; renderer will use fallback_motif={scene.fallback_motif!r}",
            )

    if expected_cursor != visual_ir.total_frames:
        add_error(
            "TOTAL_FRAMES_MISMATCH",
            None,
            f"Sum of contiguous scene frames ({expected_cursor}) != visual_ir.total_frames ({visual_ir.total_frames})",
        )

    # 5b. Pattern Interrupt spacing check for videos >= 75s (2250 frames)
    if visual_ir.total_frames >= INTERRUPT_CHECK_MIN_TOTAL_FRAMES:
        last_interrupt_frame = 0
        for scene in scenes:
            gap = scene.start_frame - last_interrupt_frame
            if gap > MAX_PATTERN_INTERRUPT_GAP_FRAMES:
                add_error(
                    "PATTERN_INTERRUPT_GAP",
                    scene.scene_id,
                    f"Gap without pattern_interrupt=True reached {gap} frames "
                    f"(> {MAX_PATTERN_INTERRUPT_GAP_FRAMES} frames / 60s)",
                )
                break
            if scene.pattern_interrupt:
                last_interrupt_frame = scene.start_frame
        else:
            tail_gap = visual_ir.total_frames - last_interrupt_frame
            if tail_gap > MAX_PATTERN_INTERRUPT_GAP_FRAMES:
                add_error(
                    "PATTERN_INTERRUPT_GAP",
                    scenes[-1].scene_id,
                    f"Trailing gap after last pattern_interrupt=True is {tail_gap} frames "
                    f"(> {MAX_PATTERN_INTERRUPT_GAP_FRAMES} frames / 60s)",
                )

    # 1b. QuantizedChapterTimeline zero-drift & frame parity checks
    chapter_frame_totals: dict[int, int] = {}
    for scene in scenes:
        chapter_frame_totals[scene.chapter_index] = (
            chapter_frame_totals.get(scene.chapter_index, 0) + scene.duration_frames
        )

    if chapter_timelines is not None:
        tl_total_frames = 0
        tl_scenes_by_id: dict[str, Any] = {}
        for tl in chapter_timelines:
            if tl.cumulative_drift_ms != 0.0:
                add_error(
                    "NONZERO_TIMELINE_DRIFT",
                    None,
                    f"Chapter {tl.chapter_index} timeline cumulative_drift_ms={tl.cumulative_drift_ms} != 0.0",
                )
            tl_total_frames += tl.total_frames
            if (
                tl.chapter_index in chapter_frame_totals
                and chapter_frame_totals[tl.chapter_index] != tl.total_frames
            ):
                add_error(
                    "TIMELINE_FRAME_PARITY_MISMATCH",
                    None,
                    f"Chapter {tl.chapter_index} visual frames ({chapter_frame_totals[tl.chapter_index]}) "
                    f"!= quantized timeline frames ({tl.total_frames})",
                )
            for tl_scene in tl.scenes:
                tl_scenes_by_id[tl_scene.scene_id] = tl_scene

        if tl_total_frames != visual_ir.total_frames:
            add_error(
                "TIMELINE_FRAME_PARITY_MISMATCH",
                None,
                f"Sum of chapter timelines ({tl_total_frames}) != visual_ir.total_frames ({visual_ir.total_frames})",
            )

        scenes_by_base_id: dict[str, list[VisualSceneNode]] = {}
        for scene in scenes:
            base_id = scene.scene_id.split("__p", 1)[0]
            scenes_by_base_id.setdefault(base_id, []).append(scene)

        for tl_id, tl_scene in tl_scenes_by_id.items():
            matched = scenes_by_base_id.get(tl_id, [])
            if not matched:
                continue
            if len(matched) == 1 and matched[0].scene_id == tl_id:
                if matched[0].duration_frames != tl_scene.duration_frames:
                    add_error(
                        "SCENE_TIMING_MISMATCH",
                        matched[0].scene_id,
                        f"Visual duration_frames ({matched[0].duration_frames}) != T3 quantized duration ({tl_scene.duration_frames})",
                    )
            else:
                sum_frames = sum(s.duration_frames for s in matched)
                if sum_frames != tl_scene.duration_frames:
                    add_error(
                        "SCENE_TIMING_MISMATCH",
                        matched[0].scene_id,
                        f"Split scenes total duration_frames ({sum_frames}) != T3 quantized duration ({tl_scene.duration_frames})",
                    )

    # 7a. Local 48kHz PCM WAV audio verification
    audio_dir_path = Path(audio_dir) if audio_dir is not None else None
    manifest_entries = list(visual_ir.chapters_manifest or [])
    if audio_dir_path is not None or any(
        isinstance(m, dict) and (m.get("chapter_wav") or m.get("audio_path"))
        for m in manifest_entries
    ):
        chapter_targets: list[tuple[int, int, Path]] = []
        if manifest_entries:
            for entry in manifest_entries:
                if not isinstance(entry, dict) or "chapter_index" not in entry:
                    continue
                ch_idx = int(entry["chapter_index"])
                expected_ch_frames = int(
                    entry.get("duration_frames") or chapter_frame_totals.get(ch_idx, 0)
                )
                explicit_wav = entry.get("chapter_wav") or entry.get("audio_path")
                if explicit_wav:
                    wav_path = Path(str(explicit_wav))
                elif audio_dir_path is not None:
                    wav_path = audio_dir_path / f"chapter_{ch_idx:02d}_voice.wav"
                else:
                    continue
                chapter_targets.append((ch_idx, expected_ch_frames, wav_path))
        elif audio_dir_path is not None:
            for ch_idx, expected_ch_frames in sorted(chapter_frame_totals.items()):
                chapter_targets.append(
                    (ch_idx, expected_ch_frames, audio_dir_path / f"chapter_{ch_idx:02d}_voice.wav")
                )

        for ch_idx, expected_ch_frames, wav_path in chapter_targets:
            if not wav_path.is_file():
                add_error(
                    "AUDIO_MISSING_OR_CORRUPT",
                    None,
                    f"Chapter {ch_idx} audio WAV missing: {wav_path}",
                )
                continue
            try:
                samples, sr = read_pcm16_mono_wav(wav_path)
            except ValueError as exc:
                add_error(
                    "AUDIO_MISSING_OR_CORRUPT",
                    None,
                    f"Chapter {ch_idx} audio WAV invalid ({wav_path}): {exc}",
                )
                continue
            if sr != TARGET_SAMPLE_RATE:
                add_error(
                    "AUDIO_MISSING_OR_CORRUPT",
                    None,
                    f"Chapter {ch_idx} WAV sample rate {sr} != {TARGET_SAMPLE_RATE}",
                )
                continue
            expected_samples = expected_ch_frames * SAMPLES_PER_FRAME
            if len(samples) != expected_samples:
                add_error(
                    "AUDIO_FRAME_MISMATCH",
                    None,
                    f"Chapter {ch_idx} WAV samples ({len(samples)}) != expected {expected_samples} "
                    f"({expected_ch_frames} frames * {SAMPLES_PER_FRAME})",
                )

    should_check_retention = (
        enforce_retention
        if enforce_retention is not None
        else any(scene.template_id is not None for scene in scenes)
    )
    if should_check_retention:
        ret_report = lint_visual_retention(
            visual_ir,
            fps=int(visual_ir.config.fps or 30),
            require_templates=True,
        )
        for ret_issue in ret_report.errors:
            if ret_issue.code in SOFT_RETENTION_WARNING_CODES:
                add_warning(ret_issue.code, ret_issue.scene_id, ret_issue.message)
            else:
                errors.append(ret_issue)
        warnings.extend(ret_report.warnings)

    return LintReport(
        passed=(len(errors) == 0),
        errors=errors,
        warnings=warnings,
        checked_scenes=len(scenes),
        total_frames=visual_ir.total_frames,
    )


def assert_visual_ir_valid(
    visual_ir: VisualIR,
    chapter_timelines: list[QuantizedChapterTimeline] | None = None,
    audio_dir: Path | str | None = None,
    assets_root: Path | str | None = None,
    mvp_only: bool = False,
    enforce_retention: bool | None = None,
) -> LintReport:
    """Run lint_visual_ir and raise StaticLintError immediately on any error."""
    report = lint_visual_ir(
        visual_ir,
        chapter_timelines=chapter_timelines,
        audio_dir=audio_dir,
        assets_root=assets_root,
        mvp_only=mvp_only,
        enforce_retention=enforce_retention,
    )
    if not report.passed:
        raise StaticLintError(report)
    return report


__all__ = [
    "ANTI_REPETITION_WINDOW",
    "COMPONENT_TEXT_BUDGETS",
    "DEFAULT_COMPONENT_TEXT_BUDGET",
    "HOOK_WINDOW_SEC",
    "INTERRUPT_CHECK_MIN_TOTAL_FRAMES",
    "MAX_CARD_WORDS",
    "MAX_CONSECUTIVE_IDENTICAL_COMPONENTS",
    "MAX_HOOK_SHOT_SEC",
    "MAX_LIST_ITEMS",
    "MAX_PATTERN_INTERRUPT_GAP_FRAMES",
    "MAX_RETENTION_INTERRUPT_GAP_SEC",
    "MAX_SCENE_FRAMES",
    "MAX_STATIC_NON_BREATHER_SEC",
    "MILLERS_LAW_LIST_KEYS",
    "MIN_SCENE_FRAMES",
    "NON_DISPLAY_PAYLOAD_KEYS",
    "SOFT_RETENTION_WARNING_CODES",
    "LintIssue",
    "LintReport",
    "StaticLintError",
    "assert_visual_ir_valid",
    "count_card_words",
    "estimate_wrapped_lines",
    "lint_visual_ir",
    "lint_visual_retention",
]
