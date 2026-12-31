"""Perceptual CIE-LAB Color Harmonization, Pre-Baked Vignettes, Sobel Saliency & dHash
(`engine/media/color_harmonizer.py`).

100% pure Python (`numpy`, `Pillow`, stdlib). Zero torch / onnxruntime / rembg / GPU required.

Capabilities:
1. Fast vectorized `RGB <-> CIE-LAB` conversion (D65 sRGB <-> XYZ <-> LAB).
2. Partial **Reinhard Statistical Color Transfer** pulling shadow floor, tonal density,
   and warm tungsten highlight bias toward Athar Studio's locked Dark Paper-Collage profile
   (`#0E1014` charcoal shadows, `#D4AF37` gold highlights, `#C62828` controlled crimson accents):
   - `blend=0.55` for `editorial_scene_full`
   - `blend=0.45` for visible `integrated_cutout` pixels (alpha preserved untouched)
3. Pre-baked soft feathered `#0E1014` perimeter vignette + subtle film paper grain baked
   ONCE into Python pixels (eliminating heavy CSS `radial-gradient` / `box-shadow` per frame
   on CPU-only GitHub Actions runners!).
4. Reusable static transparent PNG vignette overlays (`static_vignette_overlay.png` for 9:16
   and `static_vignette_overlay_16x9.png` for 16:9) for B-roll clips.
5. Vectorized Sobel edge-magnitude + center-weighted saliency returning true `(focal_x, focal_y)`
   clamped strictly in `[0.25..0.75]` for intelligent camera drift.
6. 64-bit perceptual difference hash (`dHash`) + Hamming distance deduplication (`<= 10`).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Tuple

import numpy as np
from PIL import Image, ImageOps

CHARCOAL_BASE_RGB: Tuple[int, int, int] = (14, 16, 20)  # #0E1014
GOLD_ACCENT_RGB: Tuple[int, int, int] = (212, 175, 55)  # #D4AF37
CRIMSON_ACCENT_RGB: Tuple[int, int, int] = (198, 40, 40)  # #C62828

DEFAULT_EDITORIAL_LAB_BLEND = 0.55
DEFAULT_CUTOUT_LAB_BLEND = 0.45
DEFAULT_DHASH_MAX_HAMMING = 10


@dataclass(frozen=True)
class LabTargetProfile:
    """Target CIE-LAB statistical profile for Athar Studio's dark tungsten editorial world."""

    l_mean: float
    l_std: float
    a_mean: float
    a_std: float
    b_mean: float
    b_std: float


# Carefully calibrated for `#0E1014` shadow floor with warm `#D4AF37` tungsten bias:
# Moderate luminance (avoiding pitch-black collapse while killing bright harsh daylight),
# slightly neutral-warm a*, positive warm golden b*, restrained chroma variance.
ATHAR_MASTER_LAB_PROFILE = LabTargetProfile(
    l_mean=34.0,
    l_std=22.0,
    a_mean=2.2,
    a_std=9.5,
    b_mean=11.5,
    b_std=14.0,
)

# Slightly brighter profile for isolated foreground cutouts so subjects pop crisply off #0E1014
ATHAR_CUTOUT_LAB_PROFILE = LabTargetProfile(
    l_mean=48.0,
    l_std=24.0,
    a_mean=2.8,
    a_std=11.0,
    b_mean=12.0,
    b_std=15.0,
)


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, np.power(np.clip((c + 0.055) / 1.055, 0.0, 1.0), 2.4))


def _linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-12), 1.0 / 2.4) - 0.055)


def rgb_to_lab(rgb_u8: np.ndarray) -> np.ndarray:
    """Vectorized conversion from uint8 RGB (..., 3) to float32 CIE-LAB (D65)."""
    rgb = rgb_u8.astype(np.float32) / 255.0
    lin = _srgb_to_linear(rgb)

    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    # sRGB D65 -> XYZ (normalized to white point D65: Xn=0.95047, Yn=1.0, Zn=1.08883)
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    delta = 6.0 / 29.0
    delta3 = delta ** 3
    inv_3d2 = 1.0 / (3.0 * delta * delta)

    def _f(t: np.ndarray) -> np.ndarray:
        return np.where(t > delta3, np.cbrt(np.maximum(t, 0.0)), t * inv_3d2 + 4.0 / 29.0)

    fx, fy, fz = _f(x), _f(y), _f(z)
    l_ch = 116.0 * fy - 16.0
    a_ch = 500.0 * (fx - fy)
    b_ch = 200.0 * (fy - fz)
    return np.stack([l_ch, a_ch, b_ch], axis=-1).astype(np.float32)


def lab_to_rgb(lab_f32: np.ndarray) -> np.ndarray:
    """Vectorized conversion from float32 CIE-LAB (..., 3) to uint8 sRGB (D65)."""
    l_ch = lab_f32[..., 0]
    a_ch = lab_f32[..., 1]
    b_ch = lab_f32[..., 2]

    fy = (l_ch + 16.0) / 116.0
    fx = fy + a_ch / 500.0
    fz = fy - b_ch / 200.0

    delta = 6.0 / 29.0
    d2_3 = 3.0 * delta * delta

    def _finv(t: np.ndarray) -> np.ndarray:
        return np.where(t > delta, np.power(np.maximum(t, 0.0), 3.0), d2_3 * (t - 4.0 / 29.0))

    x = 0.95047 * _finv(fx)
    y = 1.00000 * _finv(fy)
    z = 1.08883 * _finv(fz)

    r_lin = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z
    g_lin = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z
    b_lin = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z

    lin = np.stack([r_lin, g_lin, b_lin], axis=-1)
    srgb = _linear_to_srgb(lin)
    return np.clip(srgb * 255.0, 0.0, 255.0).round().astype(np.uint8)


def reinhard_color_transfer_lab(
    rgb_u8: np.ndarray,
    *,
    target_profile: LabTargetProfile = ATHAR_MASTER_LAB_PROFILE,
    blend: float = DEFAULT_EDITORIAL_LAB_BLEND,
    mask: np.ndarray | None = None,
) -> np.ndarray:
    """Apply partial Reinhard statistical color transfer in CIE-LAB space.

    Moves the image's (L*, a*, b*) distribution smoothly toward `target_profile`
    weighted by `blend` (`0.55` for editorial scenes, `0.45` for cutouts).
    When `mask` (bool HxW) is provided, statistics and transfer apply ONLY to masked pixels.
    """
    eff_blend = float(np.clip(blend, 0.0, 1.0))
    if eff_blend <= 0.0:
        return rgb_u8.copy()

    lab = rgb_to_lab(rgb_u8)
    if mask is not None:
        m = np.asarray(mask, dtype=bool)
        if not bool(m.any()):
            return rgb_u8.copy()
        sample = lab[m]
    else:
        m = None
        sample = lab.reshape(-1, 3)

    t_means = np.array([target_profile.l_mean, target_profile.a_mean, target_profile.b_mean], dtype=np.float32)
    t_stds = np.array([target_profile.l_std, target_profile.a_std, target_profile.b_std], dtype=np.float32)

    s_means = sample.mean(axis=0)
    s_stds = sample.std(axis=0)
    # Prevent blowing out flat solid regions when source std is tiny
    scale = np.where(s_stds > 1.5, np.clip(t_stds / np.maximum(s_stds, 1.5), 0.35, 2.2), 1.0)

    if m is not None:
        out_lab = lab.copy()
        transferred = (lab[m] - s_means) * scale + t_means
        blended = lab[m] * (1.0 - eff_blend) + transferred * eff_blend
        blended[:, 0] = np.clip(blended[:, 0], 4.0, 96.0)
        blended[:, 1] = np.clip(blended[:, 1], -80.0, 80.0)
        blended[:, 2] = np.clip(blended[:, 2], -80.0, 80.0)
        out_lab[m] = blended
        return lab_to_rgb(out_lab)

    transferred = (lab - s_means) * scale + t_means
    blended = lab * (1.0 - eff_blend) + transferred * eff_blend
    blended[..., 0] = np.clip(blended[..., 0], 4.0, 96.0)
    blended[..., 1] = np.clip(blended[..., 1], -80.0, 80.0)
    blended[..., 2] = np.clip(blended[..., 2], -80.0, 80.0)
    return lab_to_rgb(blended)


def bake_vignette_and_grain(
    rgb_u8: np.ndarray,
    *,
    vignette_strength: float = 0.56,
    inner_radius: float = 0.38,
    grain_sigma: float = 2.6,
    border_color_rgb: Tuple[int, int, int] = CHARCOAL_BASE_RGB,
    seed: int = 0,
) -> np.ndarray:
    """Pre-bake feathered `#0E1014` perimeter vignette + subtle archival paper grain ONCE in Python."""
    h, w = rgb_u8.shape[:2]
    arr = rgb_u8.astype(np.float32)

    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
    dist = np.sqrt(xx * xx * 0.92 + yy * yy * 0.96)
    ramp = np.clip((dist - inner_radius) / max(0.05, 1.32 - inner_radius), 0.0, 1.0)
    # Smoothstep feathering toward charcoal border
    alpha = (ramp * ramp * (3.0 - 2.0 * ramp)) * float(np.clip(vignette_strength, 0.0, 1.0))
    border = np.array(border_color_rgb, dtype=np.float32).reshape((1, 1, 3))
    out = arr * (1.0 - alpha[..., None]) + border * alpha[..., None]

    if grain_sigma > 0.0:
        rng = np.random.default_rng(int(seed) & 0xFFFFFFFF)
        # Monochrome fine paper grain (keeps color balance pure)
        noise = rng.normal(0.0, float(grain_sigma), size=(h, w, 1)).astype(np.float32)
        out = out + noise

    return np.clip(out, 0.0, 255.0).round().astype(np.uint8)


def generate_static_vignette_overlay(
    output_path: str | Path,
    *,
    width: int = 1080,
    height: int = 1920,
    max_alpha: int = 196,
    inner_radius: float = 0.44,
    edge_color_rgb: Tuple[int, int, int] = CHARCOAL_BASE_RGB,
    grain_alpha: int = 10,
    seed: int = 42,
) -> Path:
    """Generate a single reusable static transparent RGBA PNG vignette overlay for B-roll clips.

    Eliminates per-frame CSS `radial-gradient` compositing on CPU-only GitHub Actions runners.
    """
    dst = Path(output_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    w = max(64, int(width))
    h = max(64, int(height))

    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
    dist = np.sqrt(xx * xx * 0.90 + yy * yy * 0.94)
    ramp = np.clip((dist - inner_radius) / max(0.05, 1.32 - inner_radius), 0.0, 1.0)
    vig_a = (ramp * ramp * (3.0 - 2.0 * ramp)) * float(np.clip(max_alpha, 0, 255))

    rgba = np.empty((h, w, 4), dtype=np.uint8)
    rgba[..., 0] = edge_color_rgb[0]
    rgba[..., 1] = edge_color_rgb[1]
    rgba[..., 2] = edge_color_rgb[2]

    if grain_alpha > 0:
        rng = np.random.default_rng(int(seed) & 0xFFFFFFFF)
        g_noise = rng.integers(0, grain_alpha + 1, size=(h, w), dtype=np.int16)
        alpha_final = np.clip(vig_a + g_noise.astype(np.float32) * 0.45, 0.0, 255.0)
    else:
        alpha_final = np.clip(vig_a, 0.0, 255.0)
    rgba[..., 3] = alpha_final.round().astype(np.uint8)

    Image.fromarray(rgba, mode="RGBA").save(dst, format="PNG", optimize=True)
    return dst


def generate_static_caption_scrim(
    output_path: str | Path,
    *,
    width: int = 1080,
    height: int = 420,
    top_alpha: int = 0,
    bottom_alpha: int = 219,  # rgba(14, 16, 20, 0.86)
    color_rgb: Tuple[int, int, int] = CHARCOAL_BASE_RGB,
) -> Path:
    """Pre-bake a smooth transparent vertical PNG caption scrim (`#0E1014` fade).

    Keeps bottom Arabic karaoke subtitles razor-sharp over bright footage with
    ZERO per-frame CSS `linear-gradient` compositing on CPU-only GitHub Actions runners.
    """
    dst = Path(output_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    w = max(32, int(width))
    h = max(32, int(height))

    t = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    # Smooth perceptual ramp: silky transparent top, confident dark footing at bottom
    eased = (t * t * (3.0 - 2.0 * t)) * 0.72 + np.power(t, 1.65) * 0.28
    a_lo = float(np.clip(top_alpha, 0, 255))
    a_hi = float(np.clip(bottom_alpha, 0, 255))
    alpha_col = np.clip(a_lo + eased * (a_hi - a_lo), 0.0, 255.0).round().astype(np.uint8)

    rgba = np.empty((h, w, 4), dtype=np.uint8)
    rgba[..., 0] = color_rgb[0]
    rgba[..., 1] = color_rgb[1]
    rgba[..., 2] = color_rgb[2]
    rgba[..., 3] = np.repeat(alpha_col, w, axis=1)

    Image.fromarray(rgba, mode="RGBA").save(dst, format="PNG", optimize=True)
    return dst


def compute_sobel_saliency_focal_point(
    img_or_path: Image.Image | np.ndarray | str | Path,
    *,
    analysis_max_dim: int = 160,
    clamp_min: float = 0.25,
    clamp_max: float = 0.75,
) -> Tuple[float, float]:
    """Compute true `(focal_x, focal_y)` in `[0.25..0.75]` via vectorized Sobel edge saliency."""
    if isinstance(img_or_path, np.ndarray):
        arr = img_or_path
        if arr.ndim == 3:
            rgb = arr[..., :3]
            im = Image.fromarray(rgb.astype(np.uint8), mode="RGB")
        else:
            im = Image.fromarray(arr.astype(np.uint8), mode="L").convert("RGB")
    elif isinstance(img_or_path, Image.Image):
        im = img_or_path.convert("RGB")
    else:
        with Image.open(Path(img_or_path)) as loaded:
            im = loaded.convert("RGB")

    w, h = im.size
    if w > analysis_max_dim or h > analysis_max_dim:
        scale = analysis_max_dim / float(max(w, h))
        im = im.resize((max(8, int(round(w * scale))), max(8, int(round(h * scale)))), Image.Resampling.BILINEAR)

    rgb_f = np.asarray(im, dtype=np.float32)
    luma = 0.299 * rgb_f[..., 0] + 0.587 * rgb_f[..., 1] + 0.114 * rgb_f[..., 2]
    # Include chroma salience lightly so warm focal subjects beat neutral background texture
    chroma = (rgb_f.max(axis=2) - rgb_f.min(axis=2)) * 0.22

    # Pad luma 1px edge for vectorized 3x3 Sobel convolution
    p = np.pad(luma, ((1, 1), (1, 1)), mode="edge")
    gx = (
        -p[:-2, :-2] + p[:-2, 2:]
        - 2.0 * p[1:-1, :-2] + 2.0 * p[1:-1, 2:]
        - p[2:, :-2] + p[2:, 2:]
    )
    gy = (
        -p[:-2, :-2] - 2.0 * p[:-2, 1:-1] - p[:-2, 2:]
        + p[2:, :-2] + 2.0 * p[2:, 1:-1] + p[2:, 2:]
    )
    grad_mag = np.sqrt(gx * gx + gy * gy)

    ah, aw = luma.shape
    ys = np.linspace(0.0, 1.0, ah, dtype=np.float32)[:, None]
    xs = np.linspace(0.0, 1.0, aw, dtype=np.float32)[None, :]
    # Gentle center-weighted Gaussian prior (sigma ~ 0.36) so corner framing noise never hijacks focus
    center_prior = np.exp(-(((xs - 0.5) ** 2 + (ys - 0.5) ** 2) / (2.0 * 0.36 * 0.36)))
    saliency = (grad_mag + chroma) * (0.42 + 0.58 * center_prior)

    total = float(saliency.sum())
    if total <= 1e-5:
        return 0.5, 0.45

    fx = float((saliency * xs).sum() / total)
    fy = float((saliency * ys).sum() / total)
    fx = float(np.clip(fx, clamp_min, clamp_max))
    fy = float(np.clip(fy, clamp_min, clamp_max))
    return round(fx, 4), round(fy, 4)


def compute_dhash(
    img_or_path: Image.Image | np.ndarray | str | Path,
    *,
    hash_size: int = 8,
) -> int:
    """Compute 64-bit perceptual difference hash (`dHash`) for episode-wide deduplication."""
    if isinstance(img_or_path, np.ndarray):
        if img_or_path.ndim == 3:
            im = Image.fromarray(img_or_path[..., :3].astype(np.uint8), mode="RGB")
        else:
            im = Image.fromarray(img_or_path.astype(np.uint8), mode="L")
    elif isinstance(img_or_path, Image.Image):
        im = img_or_path
    else:
        with Image.open(Path(img_or_path)) as loaded:
            im = loaded.convert("L")

    gray = im.convert("L").resize((hash_size + 1, hash_size), Image.Resampling.LANCZOS)
    arr = np.asarray(gray, dtype=np.int16)
    diff = arr[:, 1:] > arr[:, :-1]
    bits = diff.flatten()
    val = 0
    for b in bits:
        val = (val << 1) | (1 if bool(b) else 0)
    return int(val)


def dhash_hamming_distance(hash_a: int, hash_b: int) -> int:
    """Return Hamming bit distance between two 64-bit dHash integers."""
    return int((int(hash_a) ^ int(hash_b)).bit_count())


def is_dhash_duplicate(
    candidate_hash: int,
    accepted_hashes: Iterable[int],
    *,
    max_distance: int = DEFAULT_DHASH_MAX_HAMMING,
) -> bool:
    """Return True if `candidate_hash` is within Hamming distance `<= max_distance` (10) of any accepted hash."""
    for existing in accepted_hashes:
        if dhash_hamming_distance(candidate_hash, existing) <= int(max_distance):
            return True
    return False


def format_dhash_hex(h: int) -> str:
    return f"{int(h) & 0xFFFFFFFFFFFFFFFF:016x}"


def harmonize_editorial_scene(
    input_path: str | Path,
    output_path: str | Path | None = None,
    *,
    blend: float = DEFAULT_EDITORIAL_LAB_BLEND,
    target_profile: LabTargetProfile = ATHAR_MASTER_LAB_PROFILE,
    target_size: Tuple[int, int] | None = None,
    vignette_strength: float = 0.56,
    grain_sigma: float = 2.6,
    seed: int = 0,
    jpeg_quality: int = 92,
) -> dict[str, Any]:
    """Run full Module 3 harmonization on an `editorial_scene_full` image ONCE in Python:
    1) Partial CIE-LAB Reinhard color transfer (`blend=0.55`)
    2) Optional Lanczos cover-upscale to exact target frame dimensions (`1080x1920` / `1920x1080`)
    3) Pre-baked feathered `#0E1014` perimeter vignette + subtle archival grain
    4) Sobel saliency `(focal_x, focal_y)` in `[0.25..0.75]`
    5) 64-bit perceptual `dHash`
    """
    src = Path(input_path)
    dst = Path(output_path) if output_path is not None else src
    dst.parent.mkdir(parents=True, exist_ok=True)

    with Image.open(src) as im:
        rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)

    transferred = reinhard_color_transfer_lab(rgb, target_profile=target_profile, blend=blend)
    if target_size is not None:
        tw, th = int(target_size[0]), int(target_size[1])
        if tw >= 64 and th >= 64 and (transferred.shape[1] != tw or transferred.shape[0] != th):
            fitted = ImageOps.fit(
                Image.fromarray(transferred, mode="RGB"),
                (tw, th),
                method=Image.Resampling.LANCZOS,
            )
            transferred = np.asarray(fitted, dtype=np.uint8)

    harmonized = bake_vignette_and_grain(
        transferred,
        vignette_strength=vignette_strength,
        grain_sigma=grain_sigma,
        seed=seed,
    )
    out_im = Image.fromarray(harmonized, mode="RGB")
    if dst.suffix.lower() in (".jpg", ".jpeg"):
        out_im.save(dst, format="JPEG", quality=int(jpeg_quality), optimize=True)
    else:
        out_im.save(dst, format="PNG", optimize=True)

    fx, fy = compute_sobel_saliency_focal_point(harmonized)
    dh = compute_dhash(harmonized)
    return {
        "output_path": str(dst),
        "width": int(out_im.width),
        "height": int(out_im.height),
        "focal_x": fx,
        "focal_y": fy,
        "focalPoint": {"x": round(fx * 100.0, 2), "y": round(fy * 100.0, 2)},
        "dhash": dh,
        "dhash_hex": format_dhash_hex(dh),
    }


__all__ = [
    "ATHAR_CUTOUT_LAB_PROFILE",
    "ATHAR_MASTER_LAB_PROFILE",
    "CHARCOAL_BASE_RGB",
    "CRIMSON_ACCENT_RGB",
    "DEFAULT_CUTOUT_LAB_BLEND",
    "DEFAULT_DHASH_MAX_HAMMING",
    "DEFAULT_EDITORIAL_LAB_BLEND",
    "GOLD_ACCENT_RGB",
    "LabTargetProfile",
    "bake_vignette_and_grain",
    "compute_dhash",
    "compute_sobel_saliency_focal_point",
    "dhash_hamming_distance",
    "format_dhash_hex",
    "generate_static_caption_scrim",
    "generate_static_vignette_overlay",
    "harmonize_editorial_scene",
    "is_dhash_duplicate",
    "lab_to_rgb",
    "reinhard_color_transfer_lab",
    "rgb_to_lab",
]
