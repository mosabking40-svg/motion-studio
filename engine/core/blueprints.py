"""Official Athar production blueprints and Style DNA loader."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from functools import lru_cache
import json
from pathlib import Path
from typing import Any, Literal

BlueprintId = Literal["athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"]
TrackId = Literal["track_a", "track_b"]
TextDirection = Literal["rtl", "ltr"]
AspectRatio = Literal["9:16", "16:9"]
ClosingStyle = Literal["provocative_question", "narrative_synthesis", "documentary_epilogue"]

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
STYLE_DNA_PATH = _REPO_ROOT / "style_dna.json"


@lru_cache(maxsize=1)
def load_style_dna(path: Path | None = None) -> dict[str, Any]:
    """Load the single-source-of-truth Design DNA JSON from repository root."""
    target = path or STYLE_DNA_PATH
    with target.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError(f"Expected JSON object in {target}")
    return data


@dataclass(frozen=True)
class SafeZoneMargins:
    top: int
    bottom: int
    inline: int
    left: int
    right: int

    def to_dict(self) -> dict[str, int]:
        return asdict(self)


@dataclass(frozen=True)
class ZIndexStack:
    background_asset: int = 10
    scrim: int = 20
    cards_and_data: int = 30
    unified_subtitles: int = 40
    brand_badge: int = 50

    def to_dict(self) -> dict[str, int]:
        return asdict(self)


DEFAULT_Z_INDEX_STACK = ZIndexStack()


@dataclass(frozen=True)
class ProductionBlueprint:
    """Canonical specification for an Athar studio video production format."""

    blueprint_id: BlueprintId
    track: TrackId
    aspect_ratio: AspectRatio
    width: int
    height: int
    fps: int
    language: Literal["ar", "en"]
    direction: TextDirection
    target_duration_min_sec: int
    target_duration_max_sec: int
    target_word_count_min: int
    target_word_count_max: int
    safe_margins: SafeZoneMargins
    frame_zero_hook_enabled: bool
    closing_style: ClosingStyle
    forbid_author_name_in_audio: bool
    supports_chapters: bool
    loop_bridge_frames: int
    audio_tail_hold_frames: int
    min_card_items: int
    max_card_items: int
    min_card_words: int
    max_card_words: int
    z_index_stack: ZIndexStack = DEFAULT_Z_INDEX_STACK

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["safe_margins"] = self.safe_margins.to_dict()
        payload["z_index_stack"] = self.z_index_stack.to_dict()
        return payload


def _build_blueprints() -> dict[str, ProductionBlueprint]:
    dna = load_style_dna()
    safe_zones = dna["safeZones"]
    locks = dna["locks"]
    z_stack_raw = dna["zIndexStack"]
    z_stack = ZIndexStack(
        background_asset=int(z_stack_raw["backgroundAsset"]),
        scrim=int(z_stack_raw["scrim"]),
        cards_and_data=int(z_stack_raw["cardsAndData"]),
        unified_subtitles=int(z_stack_raw["unifiedSubtitles"]),
        brand_badge=int(z_stack_raw["brandBadge"]),
    )

    tz = safe_zones["trackA9x16"]
    yz = safe_zones["youtube16x9"]

    track_a_margins = SafeZoneMargins(
        top=int(tz["top"]),
        bottom=int(tz["bottom"]),
        inline=int(tz["inline"]),
        left=int(tz["left"]),
        right=int(tz["right"]),
    )
    track_b_margins = SafeZoneMargins(
        top=int(yz["top"]),
        bottom=int(yz["bottom"]),
        inline=int(yz["inline"]),
        left=int(yz["left"]),
        right=int(yz["right"]),
    )

    return {
        "athar_tiktok_ar": ProductionBlueprint(
            blueprint_id="athar_tiktok_ar",
            track="track_a",
            aspect_ratio="9:16",
            width=int(tz["width"]),
            height=int(tz["height"]),
            fps=60,
            language="ar",
            direction="rtl",
            target_duration_min_sec=26,
            target_duration_max_sec=33,
            # Accepted hard validation range 55-105 Arabic words (70-90 recommended in prompts)
            target_word_count_min=55,
            target_word_count_max=105,
            safe_margins=track_a_margins,
            frame_zero_hook_enabled=True,
            closing_style="provocative_question",
            forbid_author_name_in_audio=True,
            supports_chapters=False,
            loop_bridge_frames=int(locks["loopBridgeFrames"]),
            audio_tail_hold_frames=int(locks["audioTailHoldFrames"]),
            min_card_items=int(locks["cardListMinItems"]),
            max_card_items=int(locks["cardListMaxItems"]),
            min_card_words=int(locks["cardHeadlineMinWords"]),
            max_card_words=int(locks["cardHeadlineMaxWords"]),
            z_index_stack=z_stack,
        ),
        "athar_youtube_ar": ProductionBlueprint(
            blueprint_id="athar_youtube_ar",
            track="track_b",
            aspect_ratio="16:9",
            width=int(yz["width"]),
            height=int(yz["height"]),
            fps=30,
            language="ar",
            direction="rtl",
            target_duration_min_sec=420,
            target_duration_max_sec=600,
            target_word_count_min=1050,
            target_word_count_max=1650,
            safe_margins=track_b_margins,
            frame_zero_hook_enabled=True,
            closing_style="narrative_synthesis",
            forbid_author_name_in_audio=False,
            supports_chapters=True,
            loop_bridge_frames=0,
            audio_tail_hold_frames=0,
            min_card_items=int(locks["cardListMinItems"]),
            max_card_items=int(locks["cardListMaxItems"]),
            min_card_words=int(locks["cardHeadlineMinWords"]),
            max_card_words=int(locks["cardHeadlineMaxWords"]),
            z_index_stack=z_stack,
        ),
        "documentary_longform_en": ProductionBlueprint(
            blueprint_id="documentary_longform_en",
            track="track_b",
            aspect_ratio="16:9",
            width=int(yz["width"]),
            height=int(yz["height"]),
            fps=30,
            language="en",
            direction="ltr",
            target_duration_min_sec=60,
            target_duration_max_sec=900,
            target_word_count_min=150,
            target_word_count_max=2400,
            safe_margins=track_b_margins,
            frame_zero_hook_enabled=True,
            closing_style="documentary_epilogue",
            forbid_author_name_in_audio=False,
            supports_chapters=True,
            loop_bridge_frames=0,
            audio_tail_hold_frames=0,
            min_card_items=2,
            max_card_items=4,
            min_card_words=3,
            max_card_words=18,
            z_index_stack=z_stack,
        ),
    }


BLUEPRINTS: dict[str, ProductionBlueprint] = _build_blueprints()


def get_blueprint(blueprint_id: str | None) -> ProductionBlueprint:
    """Resolve a ProductionBlueprint by ID (defaulting to Track-A `athar_tiktok_ar` if unset)."""
    key = (blueprint_id or "athar_tiktok_ar").strip()
    if key not in BLUEPRINTS:
        valid = ", ".join(sorted(BLUEPRINTS.keys()))
        raise KeyError(f"Unknown production blueprint '{key}'. Expected one of: {valid}")
    return BLUEPRINTS[key]


def list_blueprints() -> list[ProductionBlueprint]:
    """Return all registered official blueprints in canonical order."""
    return [
        BLUEPRINTS["athar_tiktok_ar"],
        BLUEPRINTS["athar_youtube_ar"],
        BLUEPRINTS["documentary_longform_en"],
    ]
