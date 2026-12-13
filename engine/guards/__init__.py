"""Deterministic local computer-vision visual asset and face guard."""

from engine.guards.asset_guard import (
    BANNED_PLACEHOLDER_PATTERNS,
    DEFAULT_FRAME_ZERO_MIN_CONTRAST,
    DEFAULT_FRAME_ZERO_MIN_LUMINANCE,
    DEFAULT_MIN_IMAGE_WIDTH_PX,
    AssetGuardResult,
    contains_banned_placeholder,
    inspect_image_asset,
    validate_scene_asset,
)

__all__ = [
    "AssetGuardResult",
    "BANNED_PLACEHOLDER_PATTERNS",
    "DEFAULT_FRAME_ZERO_MIN_CONTRAST",
    "DEFAULT_FRAME_ZERO_MIN_LUMINANCE",
    "DEFAULT_MIN_IMAGE_WIDTH_PX",
    "contains_banned_placeholder",
    "inspect_image_asset",
    "validate_scene_asset",
]
