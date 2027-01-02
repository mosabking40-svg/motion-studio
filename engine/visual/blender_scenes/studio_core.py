"""
Athar Studio Phase 3 — Shared Dark-Luxury Studio LookDev, Cycles CPU Render Profile
& Blender 4.2 LTS API Shield (`engine/visual/blender_scenes/studio_core.py`).

Pure Python stdlib + `bpy` / `mathutils` (ZERO third-party pip deps inside Blender!).
Strictly Cycles CPU path-tracing with OpenImageDenoise (`RGB_ALBEDO_NORMAL`) and `AgX`
color management — compatible with headless Linux GitHub Actions CPU runners.

Pure validation helpers (`validate_ascii_stat_text`, `set_bsdf_input`,
`clamp_duration_frames`, `CYCLES_CPU_PROFILE`) import cleanly outside Blender for
deterministic unit testing.
"""

from __future__ import annotations

import math
import os
import random
import re
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

try:
    import bpy  # type: ignore
    from mathutils import Euler, Vector  # type: ignore

    HAS_BPY = True
except Exception:
    bpy = None  # type: ignore
    Euler = None  # type: ignore
    Vector = None  # type: ignore
    HAS_BPY = False

# Strict ASCII-only guard for extruded 3D metallic typography inside Blender.
# ALL Arabic text MUST stay in Remotion HTML `dir="rtl"` because Blender breaks ligatures.
ASCII_STAT_PATTERN = re.compile(r"^[0-9%xX+.,\-]{1,6}$")

# Blender 4.2 Principled BSDF v2 socket mapping (legacy -> canonical v4.2 candidates)
BSDF_SOCKET_ALIASES: Dict[str, Tuple[str, ...]] = {
    "Base Color": ("Base Color",),
    "Metallic": ("Metallic",),
    "Roughness": ("Roughness",),
    "IOR": ("IOR",),
    "Alpha": ("Alpha",),
    "Normal": ("Normal",),
    "Specular IOR Level": ("Specular IOR Level", "Specular"),
    "Specular": ("Specular IOR Level", "Specular"),
    "Transmission Weight": ("Transmission Weight", "Transmission"),
    "Transmission": ("Transmission Weight", "Transmission"),
    "Coat Weight": ("Coat Weight", "Clearcoat", "Coat"),
    "Coat": ("Coat Weight", "Clearcoat", "Coat"),
    "Coat Roughness": ("Coat Roughness", "Clearcoat Roughness"),
    "Subsurface Weight": ("Subsurface Weight", "Subsurface"),
    "Subsurface": ("Subsurface Weight", "Subsurface"),
    "Emission Color": ("Emission Color", "Emission"),
    "Emission": ("Emission Color", "Emission"),
    "Emission Strength": ("Emission Strength",),
}

# Locked Cycles CPU 5x dark-luxury profile (432x768 exact 9:16 -> 1080x1920 via Lanczos)
CYCLES_CPU_PROFILE: Dict[str, Any] = {
    "engine": "CYCLES",
    "device": "CPU",
    "resolution_x": 432,
    "resolution_y": 768,
    "resolution_percentage": 100,
    "fps": 24,
    "min_frames": 44,
    "max_frames": 78,
    "samples": 12,
    "use_adaptive_sampling": True,
    "adaptive_threshold": 0.09,
    "max_bounces": 3,
    "diffuse_bounces": 1,
    "glossy_bounces": 1,
    "transmission_bounces": 1,
    "transparent_max_bounces": 2,
    "volume_bounces": 0,
    "sample_clamp_indirect": 6.0,
    "caustics_reflective": False,
    "caustics_refractive": False,
    "blur_glossy": 1.0,
    "use_fast_gi": True,
    "ao_bounces_render": 1,
    "use_denoising": True,
    "denoiser": "OPENIMAGEDENOISE",
    "denoising_input_passes": "RGB_ALBEDO_NORMAL",
    "denoising_prefilter": "FAST",
    "denoising_use_gpu": False,
    "use_persistent_data": True,
    "use_motion_blur": False,
    "default_fstop": 2.4,
    "motion_blur_shutter": 0.45,
    "view_transform": "AgX",
    "look_preferences": ("AgX - Punchy", "AgX - Medium High Contrast", "None"),
    "exposure": -0.15,
    "world_strength": 0.03,
    "key_color_rgb": (1.0, 0.84, 0.60),       # Warm 3200K golden softbox
    "rim_color_rgb": (0.60, 0.76, 1.0),       # Cool 7500K slate-blue kicker
    "overhead_color_rgb": (0.94, 0.90, 0.82), # Subtle top chamfer strip
}

# Verified bold sans-serif Linux/cross-platform fonts for ASCII 3D metallic stats
BOLD_STAT_FONT_CANDIDATES: Tuple[str, ...] = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
)

# Dark-luxury accent palette presets (always obsidian base + gold/crimson/amber accents)
PALETTE_PRESETS: Dict[str, Dict[str, Tuple[float, float, float]]] = {
    "obsidian_gold": {
        "key": (1.0, 0.82, 0.56),
        "rim": (0.56, 0.74, 1.0),
        "filament": (1.0, 0.784, 0.341),   # #FFC857
        "accent": (0.831, 0.659, 0.263),   # #D4A843
    },
    "obsidian_crimson": {
        "key": (1.0, 0.76, 0.52),
        "rim": (0.58, 0.72, 0.98),
        "filament": (1.0, 0.64, 0.32),
        "accent": (0.557, 0.106, 0.133),   # #8E1B22
    },
    "obsidian_amber": {
        "key": (1.0, 0.86, 0.62),
        "rim": (0.52, 0.78, 1.0),
        "filament": (1.0, 0.80, 0.36),
        "accent": (0.88, 0.68, 0.24),
    },
}


def clamp_duration_frames(duration_frames: int) -> int:
    """Clamp animation length strictly to `[44, 78]` frames (`1.83s–3.25s @ 24fps`)."""
    try:
        val = int(round(float(duration_frames)))
    except Exception:
        val = 60
    return max(CYCLES_CPU_PROFILE["min_frames"], min(CYCLES_CPU_PROFILE["max_frames"], val))


def validate_ascii_stat_text(text: Optional[str]) -> Optional[str]:
    """Validate strictly ASCII numeric/stat token matching `^[0-9%xX+.,\\-]{1,6}$`.

    Rejects ANY Arabic, Cyrillic, CJK, emoji, whitespace-padded phrase, or long word so
    Blender's text engine NEVER corrupts RTL ligatures.
    """
    if text is None:
        return None
    cleaned = str(text).strip()
    if not cleaned:
        return None
    if not ASCII_STAT_PATTERN.fullmatch(cleaned):
        return None
    return cleaned


def set_bsdf_input(
    bsdf: Any,
    candidate_names: str | Sequence[str],
    value: Any,
) -> Optional[str]:
    """Blender 4.2 Principled BSDF v2 safe socket setter.

    Accepts a canonical socket name or ordered tuple of candidate names, expands known
    Blender 4.2 -> 3.x aliases cleanly, coerces 3-tuple RGB into 4-tuple RGBA when the
    target socket expects 4 floats, and safely skips absent sockets without raising.
    """
    inputs = getattr(bsdf, "inputs", None)
    if inputs is None:
        return None

    ordered: List[str] = []
    raw_list: Sequence[str] = [candidate_names] if isinstance(candidate_names, str) else list(candidate_names)
    for name in raw_list:
        if name not in ordered:
            ordered.append(name)
        for alias in BSDF_SOCKET_ALIASES.get(name, ()):
            if alias not in ordered:
                ordered.append(alias)

    for sock_name in ordered:
        if sock_name not in inputs:
            continue
        sock = inputs[sock_name]
        final_val = value
        try:
            default_val = getattr(sock, "default_value", None)
            if (
                isinstance(value, (tuple, list))
                and default_val is not None
                and hasattr(default_val, "__len__")
                and len(default_val) == 4
                and len(value) == 3
            ):
                final_val = (float(value[0]), float(value[1]), float(value[2]), 1.0)
            sock.default_value = final_val
            return sock_name
        except Exception:
            continue
    return None


def _require_bpy() -> None:
    if not HAS_BPY or bpy is None:
        raise RuntimeError("bpy is only available inside Blender 4.2 runtime")


def clear_scene() -> Any:
    """Reset the current Blender scene completely without touching startup prefs."""
    _require_bpy()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def _set_enum_safe(target: Any, attr: str, candidates: Sequence[str]) -> Optional[str]:
    for cand in candidates:
        try:
            setattr(target, attr, cand)
            return cand
        except Exception:
            continue
    return None


def configure_cycles_cpu(
    scene: Any,
    duration_frames: int,
    output_dir: str,
    *,
    resolution_x: int = 432,
    resolution_y: int = 768,
    samples: int = 12,
    archetype: str = "",
) -> int:
    """Configure strict headless Cycles CPU 5x speed profile + OIDN FAST + AgX."""
    _require_bpy()
    os.makedirs(output_dir, exist_ok=True)
    clamped_frames = clamp_duration_frames(duration_frames)
    is_hourglass = str(archetype or "").strip().lower() == "obsidian_hourglass"

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"

    # Resolution & 24fps cinema cadence
    scene.render.resolution_x = int(resolution_x)
    scene.render.resolution_y = int(resolution_y)
    scene.render.resolution_percentage = int(CYCLES_CPU_PROFILE["resolution_percentage"])
    scene.render.fps = int(CYCLES_CPU_PROFILE["fps"])
    scene.render.fps_base = 1.0
    scene.frame_start = 1
    scene.frame_end = clamped_frames
    scene.frame_step = 1
    scene.frame_set(1)

    # Persistent BVH/shader cache across frames (Blender 4.2 lives on scene.render)
    if hasattr(scene.render, "use_persistent_data"):
        scene.render.use_persistent_data = True
    if hasattr(scene.cycles, "use_persistent_data"):
        scene.cycles.use_persistent_data = True

    # Cycles CPU sampling, aggressive bounce caps, Fast GI & zero caustics
    scene.cycles.samples = int(samples)
    scene.cycles.use_adaptive_sampling = bool(CYCLES_CPU_PROFILE["use_adaptive_sampling"])
    scene.cycles.adaptive_threshold = float(CYCLES_CPU_PROFILE["adaptive_threshold"])
    scene.cycles.max_bounces = int(CYCLES_CPU_PROFILE["max_bounces"])
    scene.cycles.diffuse_bounces = int(CYCLES_CPU_PROFILE["diffuse_bounces"])
    scene.cycles.glossy_bounces = 2 if is_hourglass else int(CYCLES_CPU_PROFILE["glossy_bounces"])
    scene.cycles.transmission_bounces = 2 if is_hourglass else int(CYCLES_CPU_PROFILE["transmission_bounces"])
    scene.cycles.transparent_max_bounces = int(CYCLES_CPU_PROFILE["transparent_max_bounces"])
    scene.cycles.volume_bounces = int(CYCLES_CPU_PROFILE["volume_bounces"])
    scene.cycles.sample_clamp_indirect = float(CYCLES_CPU_PROFILE["sample_clamp_indirect"])

    for attr_name, attr_val in (
        ("caustics_reflective", False),
        ("caustics_refractive", False),
        ("blur_glossy", 1.0),
        ("use_fast_gi", True),
        ("ao_bounces_render", 1),
    ):
        if hasattr(scene.cycles, attr_name):
            try:
                setattr(scene.cycles, attr_name, attr_val)
            except Exception:
                pass

    # Fast OpenImageDenoise CPU denoising
    scene.cycles.use_denoising = bool(CYCLES_CPU_PROFILE["use_denoising"])
    _set_enum_safe(scene.cycles, "denoiser", ("OPENIMAGEDENOISE",))
    _set_enum_safe(scene.cycles, "denoising_input_passes", ("RGB_ALBEDO_NORMAL", "RGB_ALBEDO", "RGB"))
    _set_enum_safe(scene.cycles, "denoising_prefilter", ("FAST", "NONE"))
    if hasattr(scene.cycles, "denoising_use_gpu"):
        try:
            scene.cycles.denoising_use_gpu = False
        except Exception:
            pass

    # Thread pinning for 4-vCPU GitHub Actions runners
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(4, max(1, int(os.cpu_count() or 4)))

    # Disable Cycles deformation motion blur (saves ~35-45% CPU ray time)
    scene.render.use_motion_blur = False
    scene.render.motion_blur_shutter = float(CYCLES_CPU_PROFILE["motion_blur_shutter"])

    # AgX dark-luxury color management (safe fallback chain)
    vs = scene.view_settings
    _set_enum_safe(vs, "view_transform", ("AgX", "Filmic", "Standard"))
    _set_enum_safe(vs, "look", ("AgX - Punchy", "AgX - Medium High Contrast", "None"))
    vs.exposure = float(CYCLES_CPU_PROFILE["exposure"])
    vs.gamma = 1.0

    # Clean PNG RGB 8-bit sequence output
    img = scene.render.image_settings
    img.file_format = "PNG"
    img.color_mode = "RGB"
    img.color_depth = "8"
    scene.render.filepath = os.path.join(output_dir, "frame_")
    scene.render.use_file_extension = True
    scene.render.use_overwrite = True
    scene.render.use_placeholder = False

    return clamped_frames


def _new_material_nodes(name: str) -> Tuple[Any, Any, Any]:
    _require_bpy()
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing, None, None
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (220, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf


def _hex_to_linear_rgb(hex_color: str) -> Tuple[float, float, float]:
    h = hex_color.lstrip("#")
    srgb = [int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (lin[0], lin[1], lin[2])


def mat_brushed_obsidian() -> Any:
    """Deep charcoal brushed obsidian `#0B0D12` with micro-noise roughness & subtle bump."""
    mat, nt, bsdf = _new_material_nodes("Athar_BrushedObsidian")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", _hex_to_linear_rgb("#0B0D12"))
    set_bsdf_input(bsdf, "Metallic", 0.88)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.25)
    set_bsdf_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.14)
    set_bsdf_input(bsdf, ("Specular IOR Level", "Specular"), 0.58)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-780, -80)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-520, -80)
    noise.inputs["Scale"].default_value = 65.0
    noise.inputs["Detail"].default_value = 3.0
    if "Roughness" in noise.inputs:
        noise.inputs["Roughness"].default_value = 0.5

    map_r = nt.nodes.new("ShaderNodeMapRange")
    map_r.location = (-220, 20)
    map_r.inputs["To Min"].default_value = 0.18
    map_r.inputs["To Max"].default_value = 0.34

    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-180, -200)
    bump.inputs["Strength"].default_value = 0.06
    bump.inputs["Distance"].default_value = 0.008

    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
    nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def mat_satin_gold() -> Any:
    """Warm champagne satin gold `#D4A843` with anisotropic-like brushed micro-grain."""
    mat, nt, bsdf = _new_material_nodes("Athar_SatinGold")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", _hex_to_linear_rgb("#D4A843"))
    set_bsdf_input(bsdf, "Metallic", 0.96)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.12)
    set_bsdf_input(bsdf, ("Specular IOR Level", "Specular"), 0.72)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-920, -80)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-720, -80)
    mapping.inputs["Scale"].default_value = (92.0, 9.0, 9.0)

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-480, -80)
    noise.inputs["Scale"].default_value = 3.2
    noise.inputs["Detail"].default_value = 3.0
    if "Roughness" in noise.inputs:
        noise.inputs["Roughness"].default_value = 0.5

    map_r = nt.nodes.new("ShaderNodeMapRange")
    map_r.location = (-200, 40)
    map_r.inputs["To Min"].default_value = 0.16
    map_r.inputs["To Max"].default_value = 0.28

    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-180, -180)
    bump.inputs["Strength"].default_value = 0.035
    bump.inputs["Distance"].default_value = 0.004

    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
    nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def mat_smoked_glass() -> Any:
    """Architectural dark smoked glass with crisp reflections & warm tint."""
    mat, nt, bsdf = _new_material_nodes("Athar_SmokedGlass")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", (0.72, 0.66, 0.58))
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Roughness", 0.04)
    set_bsdf_input(bsdf, "IOR", 1.52)
    set_bsdf_input(bsdf, ("Transmission Weight", "Transmission"), 0.92)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.35)
    set_bsdf_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.02)
    return mat


def mat_crimson_iron() -> Any:
    """Dark crimson anodized steel `#8E1B22` for conflict / trap hero accents."""
    mat, nt, bsdf = _new_material_nodes("Athar_CrimsonIron")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", _hex_to_linear_rgb("#8E1B22"))
    set_bsdf_input(bsdf, "Metallic", 0.78)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.18)
    set_bsdf_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.18)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-720, -80)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-480, -80)
    noise.inputs["Scale"].default_value = 54.0
    noise.inputs["Detail"].default_value = 3.0
    if "Roughness" in noise.inputs:
        noise.inputs["Roughness"].default_value = 0.5

    map_r = nt.nodes.new("ShaderNodeMapRange")
    map_r.location = (-220, 20)
    map_r.inputs["To Min"].default_value = 0.21
    map_r.inputs["To Max"].default_value = 0.31

    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-180, -180)
    bump.inputs["Strength"].default_value = 0.05
    bump.inputs["Distance"].default_value = 0.006

    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
    nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def mat_warm_filament(strength: float = 14.0, color_hex: str = "#FFC857") -> Any:
    """Radiant tungsten gold `#FFC857` emission (drives Phase 1 RGB Halation gorgeously)."""
    name = f"Athar_WarmFilament_{color_hex.lstrip('#')}_{int(round(strength * 10))}"
    mat, nt, bsdf = _new_material_nodes(name)
    if nt is None:
        return mat
    lin_rgb = _hex_to_linear_rgb(color_hex)
    set_bsdf_input(bsdf, "Base Color", lin_rgb)
    set_bsdf_input(bsdf, "Roughness", 0.22)
    set_bsdf_input(bsdf, ("Emission Color", "Emission"), lin_rgb)
    set_bsdf_input(bsdf, "Emission Strength", float(strength))
    return mat


def mat_frosted_obsidian() -> Any:
    """Sleek anodized dark obsidian metal for high-speed luxury bar monolith pillars (zero slow transmission)."""
    mat, nt, bsdf = _new_material_nodes("Athar_FrostedObsidian")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", _hex_to_linear_rgb("#11151E"))
    set_bsdf_input(bsdf, "Metallic", 0.72)
    set_bsdf_input(bsdf, "Roughness", 0.14)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.6)
    set_bsdf_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.08)
    set_bsdf_input(bsdf, ("Specular IOR Level", "Specular"), 0.68)
    return mat


def mat_reflective_floor() -> Any:
    """Seamless wet-obsidian studio floor `#07090D` catching crisp hero reflections."""
    mat, nt, bsdf = _new_material_nodes("Athar_ReflectiveFloor")
    if nt is None:
        return mat
    set_bsdf_input(bsdf, "Base Color", _hex_to_linear_rgb("#07090D"))
    set_bsdf_input(bsdf, "Metallic", 0.35)
    set_bsdf_input(bsdf, ("Coat Weight", "Clearcoat"), 0.22)
    set_bsdf_input(bsdf, ("Coat Roughness", "Clearcoat Roughness"), 0.14)
    set_bsdf_input(bsdf, ("Specular IOR Level", "Specular"), 0.62)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-780, -80)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-520, -80)
    noise.inputs["Scale"].default_value = 3.8
    noise.inputs["Detail"].default_value = 3.0
    if "Roughness" in noise.inputs:
        noise.inputs["Roughness"].default_value = 0.5

    map_r = nt.nodes.new("ShaderNodeMapRange")
    map_r.location = (-220, 20)
    map_r.inputs["To Min"].default_value = 0.16
    map_r.inputs["To Max"].default_value = 0.36

    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-180, -180)
    bump.inputs["Strength"].default_value = 0.02
    bump.inputs["Distance"].default_value = 0.01

    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], map_r.inputs["Value"])
    nt.links.new(map_r.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def assign_material(obj: Any, mat: Any) -> Any:
    if obj is None or getattr(obj, "data", None) is None:
        return obj
    if hasattr(obj.data, "materials"):
        if len(obj.data.materials) == 0:
            obj.data.materials.append(mat)
        else:
            obj.data.materials[0] = mat
    return obj


def set_smooth_shading(obj: Any) -> None:
    """Blender 4.2-safe polygon smooth shading."""
    mesh = getattr(obj, "data", None)
    if mesh is None or not hasattr(mesh, "polygons"):
        return
    count = len(mesh.polygons)
    if count > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * count)
        if hasattr(mesh, "update"):
            mesh.update()


def add_bevel_and_smooth(
    obj: Any,
    width: float = 0.025,
    segments: int = 3,
    angle_limit_deg: float = 32.0,
) -> Any:
    """Apply real beveled chamfers + smooth shading so studio rim lights glint cleanly."""
    _require_bpy()
    if obj is None or obj.type != "MESH":
        return obj
    mod = obj.modifiers.new(name="AtharBevel", type="BEVEL")
    mod.width = float(width)
    mod.segments = int(max(1, segments))
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(float(angle_limit_deg))
    if hasattr(mod, "use_clamp_overlap"):
        mod.use_clamp_overlap = True
    set_smooth_shading(obj)
    return obj


def _add_area_light(
    name: str,
    location: Tuple[float, float, float],
    target_pt: Tuple[float, float, float],
    *,
    energy: float,
    color: Tuple[float, float, float],
    size: float,
    size_y: Optional[float] = None,
    spread_deg: float = 95.0,
) -> Any:
    light_data = bpy.data.lights.new(name=name, type="AREA")
    light_data.energy = float(energy)
    light_data.color = color
    if size_y is not None:
        light_data.shape = "RECTANGLE"
        light_data.size = float(size)
        light_data.size_y = float(size_y)
    else:
        light_data.shape = "SQUARE"
        light_data.size = float(size)
    if hasattr(light_data, "spread"):
        light_data.spread = math.radians(float(spread_deg))

    light_obj = bpy.data.objects.new(name=name, object_data=light_data)
    bpy.context.scene.collection.objects.link(light_obj)
    light_obj.location = location
    direction = Vector(target_pt) - Vector(location)
    light_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return light_obj


def _build_cyclorama_sweep() -> Any:
    """Build a smooth curved dark-obsidian studio cyclorama floor + sweeping backdrop wall."""
    verts: List[Tuple[float, float, float]] = []
    faces: List[Tuple[int, int, int, int]] = []
    half_w = 20.0
    xs = (-half_w, half_w)

    # Flat studio floor from y = -18..6, sweeping smoothly upward into curved backdrop wall
    profile: List[Tuple[float, float]] = [(-18.0, 0.0), (0.0, 0.0), (5.5, 0.0)]
    radius = 5.5
    steps = 12
    for i in range(1, steps + 1):
        ang = (math.pi * 0.5) * (i / steps)
        py = 5.5 + math.sin(ang) * radius
        pz = radius - math.cos(ang) * radius
        profile.append((py, pz))
    profile.append((11.0, 16.0))

    for py, pz in profile:
        for px in xs:
            verts.append((px, py, pz))
    for i in range(len(profile) - 1):
        a = i * 2
        b = a + 1
        c = a + 3
        d = a + 2
        faces.append((a, b, c, d))

    mesh = bpy.data.meshes.new("Athar_CycloramaMesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Athar_StudioCyclorama", mesh)
    bpy.context.scene.collection.objects.link(obj)
    set_smooth_shading(obj)
    assign_material(obj, mat_reflective_floor())
    return obj


def setup_dark_luxury_studio(
    accent_palette: str = "obsidian_gold",
    seed: int = 42,
) -> Dict[str, Any]:
    """Build dark obsidian cyclorama + 3-point cinema lighting + subtle dark world (`0.03`)."""
    _require_bpy()
    scene = bpy.context.scene
    rng = random.Random(int(seed))
    preset = PALETTE_PRESETS.get(accent_palette, PALETTE_PRESETS["obsidian_gold"])

    # Deep dark world — zero washed-out gray ambient
    world = bpy.data.worlds.new("Athar_DarkStudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    if bg is not None:
        bg.inputs[0].default_value = (0.012, 0.016, 0.024, 1.0)
        bg.inputs[1].default_value = float(CYCLES_CPU_PROFILE["world_strength"])

    cyc = _build_cyclorama_sweep()

    # Subtle seeded side variation so sibling shots never feel identically lit
    key_side = -1.0 if rng.random() < 0.5 else 1.0
    key_light = _add_area_light(
        "Athar_KeySoftbox_3200K",
        (key_side * 5.2, -3.4, 4.8),
        (0.0, 0.0, 1.5),
        energy=460.0,
        color=preset["key"],
        size=4.0,
        size_y=5.4,
        spread_deg=78.0,
    )
    rim_light = _add_area_light(
        "Athar_RimKicker_7500K",
        (-key_side * 4.8, 3.8, 3.9),
        (0.0, 0.0, 1.6),
        energy=360.0,
        color=preset["rim"],
        size=2.2,
        size_y=4.8,
        spread_deg=65.0,
    )
    top_strip = _add_area_light(
        "Athar_OverheadStrip",
        (0.0, -0.4, 6.8),
        (0.0, 0.0, 1.4),
        energy=220.0,
        color=CYCLES_CPU_PROFILE["overhead_color_rgb"],
        size=5.6,
        size_y=1.1,
        spread_deg=70.0,
    )
    # Soft dark-luxury fill prevents obsidian silhouettes from crushing to flat 0
    fill_bounce = _add_area_light(
        "Athar_ShadowBounce",
        (-key_side * 5.4, -4.6, 2.2),
        (0.0, 0.0, 1.4),
        energy=115.0,
        color=(0.76, 0.80, 0.90),
        size=5.5,
        size_y=4.0,
        spread_deg=110.0,
    )

    return {
        "cyclorama": cyc,
        "key_light": key_light,
        "rim_light": rim_light,
        "top_strip": top_strip,
        "fill_bounce": fill_bounce,
        "preset": preset,
        "key_side": key_side,
    }


def set_keyframe_bezier(
    target: Any,
    data_path: str,
    frame: int,
    value: Any,
    *,
    index: int = -1,
) -> None:
    """Insert keyframe and force smooth AUTO_CLAMPED Bezier interpolation."""
    _require_bpy()
    if index >= 0:
        attr = getattr(target, data_path)
        attr[index] = value
        target.keyframe_insert(data_path=data_path, frame=int(frame), index=index)
    else:
        setattr(target, data_path, value)
        target.keyframe_insert(data_path=data_path, frame=int(frame))

    anim = getattr(target, "animation_data", None)
    act = getattr(anim, "action", None)
    if act is None:
        return
    for fc in act.fcurves:
        if fc.data_path != data_path:
            continue
        if index >= 0 and fc.array_index != index:
            continue
        for kp in fc.keyframe_points:
            kp.interpolation = "BEZIER"
            kp.handle_left_type = "AUTO_CLAMPED"
            kp.handle_right_type = "AUTO_CLAMPED"


def create_empty(name: str, location: Tuple[float, float, float]) -> Any:
    _require_bpy()
    empty = bpy.data.objects.new(name, None)
    empty.location = location
    bpy.context.scene.collection.objects.link(empty)
    return empty


def setup_cinema_camera(
    camera_style: str,
    focus_target: Any,
    duration_frames: int,
    seed: int = 42,
    *,
    start_pos: Optional[Tuple[float, float, float]] = None,
    end_pos: Optional[Tuple[float, float, float]] = None,
    lens_mm: float = 62.0,
    fstop: float = 2.4,
) -> Any:
    """Create telephoto cinema camera (50–85mm) with physical f/2.4 DoF,
    Bezier-eased 3D crane/orbit/dolly path & subtle handheld micro-drift (`<= 0.015m`)."""
    _require_bpy()
    dur = clamp_duration_frames(duration_frames)
    rng = random.Random(int(seed) + 101)

    cam_data = bpy.data.cameras.new("Athar_CinemaCam")
    cam_data.lens = max(50.0, min(85.0, float(lens_mm)))
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.05
    cam_data.clip_end = 120.0
    cam_data.dof.use_dof = True
    cam_data.dof.focus_object = focus_target
    cam_data.dof.aperture_fstop = float(fstop)

    cam_obj = bpy.data.objects.new("Athar_CinemaCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj

    track = cam_obj.constraints.new(type="TRACK_TO")
    track.target = focus_target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    side = -1.0 if rng.random() < 0.5 else 1.0
    if start_pos is None or end_pos is None:
        if camera_style == "crane_orbit":
            start_pos = (side * 2.4, -7.2, 1.3)
            end_pos = (-side * 1.4, -5.8, 2.5)
        elif camera_style == "low_tracking":
            start_pos = (-3.6, -5.6, 1.2)
            end_pos = (2.8, -5.0, 1.55)
        elif camera_style == "portal_advance":
            start_pos = (side * 0.6, -8.2, 1.65)
            end_pos = (-side * 0.15, -5.2, 1.8)
        elif camera_style == "rack_focus_dolly":
            start_pos = (side * 1.5, -7.6, 1.75)
            end_pos = (side * 0.35, -5.7, 1.85)
        else:  # dolly_push default
            start_pos = (side * 1.8, -7.8, 1.6)
            end_pos = (side * 0.5, -5.6, 2.0)

    # Smooth eased sample trajectory + subtle multi-frequency handheld drift (<= 0.015m)
    sample_frames = sorted(set([1] + list(range(1, dur + 1, 6)) + [dur]))
    ph1 = rng.uniform(0.0, math.tau)
    ph2 = rng.uniform(0.0, math.tau)
    ph3 = rng.uniform(0.0, math.tau)
    s_vec = Vector(start_pos)
    e_vec = Vector(end_pos)

    for fr in sample_frames:
        u = (fr - 1) / max(1, dur - 1)
        # Smooth cubic ease-in-out
        ease = u * u * (3.0 - 2.0 * u)
        pos = s_vec.lerp(e_vec, ease)
        drift_x = math.sin(u * math.tau * 1.7 + ph1) * 0.011 + math.cos(u * math.tau * 3.1 + ph2) * 0.004
        drift_y = math.cos(u * math.tau * 1.3 + ph2) * 0.008
        drift_z = math.sin(u * math.tau * 2.3 + ph3) * 0.010
        cam_obj.location = (pos.x + drift_x, pos.y + drift_y, pos.z + drift_z)
        cam_obj.keyframe_insert(data_path="location", frame=int(fr))

    if cam_obj.animation_data and cam_obj.animation_data.action:
        for fc in cam_obj.animation_data.action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"
                kp.handle_left_type = "AUTO_CLAMPED"
                kp.handle_right_type = "AUTO_CLAMPED"

    return cam_obj


def create_3d_metallic_stat(
    text: str,
    location: Tuple[float, float, float],
    scale: float = 1.0,
) -> Optional[Any]:
    """Create monumental extruded satin-gold 3D typography STRICTLY for ASCII numeric stats.

    Rejects ANY Arabic / non-ASCII string immediately (`^[0-9%xX+.,\\-]{1,6}$`).
    """
    valid = validate_ascii_stat_text(text)
    if valid is None:
        return None
    _require_bpy()

    curve = bpy.data.curves.new(name="Athar_Stat3DCurve", type="FONT")
    curve.body = valid
    curve.align_x = "CENTER"
    curve.align_y = "BOTTOM"
    curve.size = 1.15 * float(scale)
    curve.extrude = 0.14 * float(scale)
    curve.bevel_depth = 0.018 * float(scale)
    curve.bevel_resolution = 3
    curve.resolution_u = 12

    for font_path in BOLD_STAT_FONT_CANDIDATES:
        if os.path.isfile(font_path):
            try:
                curve.font = bpy.data.fonts.load(font_path, check_existing=True)
                break
            except Exception:
                continue

    obj = bpy.data.objects.new(name="Athar_HeroMetallicStat", object_data=curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (math.pi * 0.5, 0.0, 0.0)
    assign_material(obj, mat_satin_gold())
    return obj
