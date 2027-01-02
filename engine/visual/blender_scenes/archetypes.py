"""
Athar Studio Phase 3 — 6 Bespoke Dark-Luxury Documentary 3D Hero Archetypes
(`engine/visual/blender_scenes/archetypes.py`).

Pure `bpy` + `mathutils` + stdlib (ZERO third-party deps inside Blender's embedded Python).
Every builder receives `(spec, studio)` and returns `(focus_target, hero_objects)`:
  1. `obsidian_hourglass`    — Time / procrastination / deadlines / 5-second rule
  2. `neural_synapse_core`   — Brain / habits / dopamine / focus / psychology
  3. `domino_chain_reaction` — Compound habits / momentum / cause & effect
  4. `golden_scale_balance`  — Decisions / biases / risk vs reward / money psychology
  5. `monolith_data_pillars` — Statistics / percentages / growth (with ASCII 3D gold stat)
  6. `labyrinth_vault_door`  — Comfort zone / mental trap / escape / breakthrough
"""

from __future__ import annotations

import math
import random
from typing import Any, Callable, Dict, List, Optional, Tuple

try:
    import bpy  # type: ignore
    from mathutils import Vector  # type: ignore

    HAS_BPY = True
except Exception:
    bpy = None  # type: ignore
    Vector = None  # type: ignore
    HAS_BPY = False

try:
    from . import studio_core as sc
except Exception:
    import studio_core as sc  # type: ignore


CANONICAL_ARCHETYPES: Tuple[str, ...] = (
    "obsidian_hourglass",
    "neural_synapse_core",
    "domino_chain_reaction",
    "golden_scale_balance",
    "monolith_data_pillars",
    "labyrinth_vault_door",
)


def _link_mesh(name: str, verts: List[Tuple[float, float, float]], faces: List[Tuple[int, ...]]) -> Any:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _add_cylinder(
    name: str,
    location: Tuple[float, float, float],
    radius: float,
    depth: float,
    *,
    vertices: int = 32,
    mat: Any = None,
    bevel: float = 0.018,
) -> Any:
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=location)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        sc.add_bevel_and_smooth(obj, width=bevel, segments=3)
    else:
        sc.set_smooth_shading(obj)
    if mat is not None:
        sc.assign_material(obj, mat)
    return obj


def _add_box(
    name: str,
    location: Tuple[float, float, float],
    scale: Tuple[float, float, float],
    *,
    mat: Any = None,
    bevel: float = 0.025,
) -> Any:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        sc.add_bevel_and_smooth(obj, width=bevel, segments=3)
    if mat is not None:
        sc.assign_material(obj, mat)
    return obj


def _lathe_profile_mesh(
    name: str,
    profile_rz: List[Tuple[float, float]],
    *,
    segments: int = 40,
    thickness_ratio: float = 0.0,
) -> Any:
    """Revolve an `(r, z)` silhouette curve around the Z axis for clean blown-glass bulbs."""
    verts: List[Tuple[float, float, float]] = []
    faces: List[Tuple[int, int, int, int]] = []
    n_rings = len(profile_rz)
    for r, z in profile_rz:
        rr = max(0.01, float(r))
        for si in range(segments):
            ang = (math.tau * si) / segments
            verts.append((rr * math.cos(ang), rr * math.sin(ang), float(z)))
    for ri in range(n_rings - 1):
        base0 = ri * segments
        base1 = (ri + 1) * segments
        for si in range(segments):
            sn = (si + 1) % segments
            faces.append((base0 + si, base0 + sn, base1 + sn, base1 + si))
    obj = _link_mesh(name, verts, faces)
    sc.set_smooth_shading(obj)
    if thickness_ratio > 0.0:
        sol = obj.modifiers.new("GlassWall", type="SOLIDIFY")
        sol.thickness = float(thickness_ratio)
        sol.offset = -1.0
    return obj


# ============================================================================
# 1. OBSIDIAN HOURGLASS (Time / Procrastination / Urgency / Deadlines)
# ============================================================================
def build_obsidian_hourglass(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    rng = random.Random(seed)
    m_obs = sc.mat_brushed_obsidian()
    m_gold = sc.mat_satin_gold()
    m_glass = sc.mat_smoked_glass()
    m_glow = sc.mat_warm_filament(strength=16.0, color_hex="#FFC857")
    hero: List[Any] = []

    # Tiered machined obsidian base & top architectural caps
    hero.append(_add_cylinder("HG_BaseLow", (0.0, 0.0, 0.14), 1.38, 0.28, vertices=48, mat=m_obs, bevel=0.032))
    hero.append(_add_cylinder("HG_BaseRim", (0.0, 0.0, 0.30), 1.24, 0.07, vertices=48, mat=m_gold, bevel=0.015))
    hero.append(_add_cylinder("HG_BaseDeck", (0.0, 0.0, 0.38), 1.12, 0.11, vertices=48, mat=m_obs, bevel=0.02))

    hero.append(_add_cylinder("HG_TopDeck", (0.0, 0.0, 3.16), 1.12, 0.11, vertices=48, mat=m_obs, bevel=0.02))
    hero.append(_add_cylinder("HG_TopRim", (0.0, 0.0, 3.24), 1.24, 0.07, vertices=48, mat=m_gold, bevel=0.015))
    hero.append(_add_cylinder("HG_TopCap", (0.0, 0.0, 3.40), 1.38, 0.28, vertices=48, mat=m_obs, bevel=0.032))

    # 4 chamfered satin-gold vertical pillars with collar rings
    for i in range(4):
        ang = math.radians(45.0 + i * 90.0)
        px = math.cos(ang) * 0.98
        py = math.sin(ang) * 0.98
        hero.append(_add_cylinder(f"HG_Pillar_{i}", (px, py, 1.77), 0.068, 2.74, vertices=24, mat=m_gold, bevel=0.012))
        for cz in (0.52, 1.77, 3.02):
            hero.append(_add_cylinder(f"HG_Collar_{i}_{int(cz*100)}", (px, py, cz), 0.105, 0.09, vertices=24, mat=m_obs, bevel=0.012))

    # Blown smoked-glass double-bulb silhouette
    glass_prof: List[Tuple[float, float]] = [
        (0.76, 0.44),
        (0.84, 0.68),
        (0.80, 1.02),
        (0.56, 1.38),
        (0.22, 1.62),
        (0.115, 1.77),
        (0.22, 1.92),
        (0.56, 2.16),
        (0.80, 2.52),
        (0.84, 2.86),
        (0.76, 3.10),
    ]
    bulb = _lathe_profile_mesh("HG_GlassBulb", glass_prof, segments=48, thickness_ratio=0.032)
    sc.assign_material(bulb, m_glass)
    hero.append(bulb)

    # Luminous waist ring framing the flowing sand neck
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.145, minor_radius=0.018, major_segments=40, minor_segments=14, location=(0.0, 0.0, 1.77)
    )
    waist_ring = bpy.context.active_object
    waist_ring.name = "HG_WaistGoldRing"
    sc.set_smooth_shading(waist_ring)
    sc.assign_material(waist_ring, m_gold)
    hero.append(waist_ring)

    # Receding upper golden sand cone
    bpy.ops.mesh.primitive_cone_add(vertices=36, radius1=0.66, radius2=0.09, depth=0.58, location=(0.0, 0.0, 2.22))
    upper_sand = bpy.context.active_object
    upper_sand.name = "HG_UpperSand"
    upper_sand.rotation_euler = (math.pi, 0.0, 0.0)
    sc.set_smooth_shading(upper_sand)
    sc.assign_material(upper_sand, m_gold)
    sc.set_keyframe_bezier(upper_sand, "scale", 1, (1.0, 1.0, 1.0))
    sc.set_keyframe_bezier(upper_sand, "scale", dur, (0.86, 0.86, 0.72))
    hero.append(upper_sand)

    # Accumulating lower golden sand mound rising cleanly
    bpy.ops.mesh.primitive_cone_add(vertices=36, radius1=0.70, radius2=0.06, depth=0.62, location=(0.0, 0.0, 0.74))
    lower_sand = bpy.context.active_object
    lower_sand.name = "HG_LowerSand"
    sc.set_smooth_shading(lower_sand)
    sc.assign_material(lower_sand, m_glow)
    sc.set_keyframe_bezier(lower_sand, "scale", 1, (0.82, 0.82, 0.64))
    sc.set_keyframe_bezier(lower_sand, "scale", dur, (1.0, 1.0, 1.06))
    hero.append(lower_sand)

    # Glowing central golden sand stream filament
    stream = _add_cylinder("HG_SandStream", (0.0, 0.0, 1.38), 0.018, 0.86, vertices=16, mat=m_glow, bevel=0.0)
    hero.append(stream)

    # 28 animated falling golden micro-spheres/grains
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.024, location=(0.0, 0.0, 1.75))
    seed_grain = bpy.context.active_object
    grain_mesh = seed_grain.data
    grain_mesh.name = "HG_GrainShared"
    bpy.data.objects.remove(seed_grain, do_unlink=True)
    grain_mesh.materials.append(m_glow)

    for gi in range(28):
        g_obj = bpy.data.objects.new(f"HG_Grain_{gi}", grain_mesh)
        bpy.context.scene.collection.objects.link(g_obj)
        phase = (gi / 28.0)
        rx = rng.uniform(-0.045, 0.045)
        ry = rng.uniform(-0.045, 0.045)
        s = rng.uniform(0.65, 1.28)
        g_obj.scale = (s, s, s)
        for fr in range(1, dur + 1, 5):
            u = ((fr - 1) / max(1, dur - 1) * 2.6 + phase) % 1.0
            gz = 1.76 - u * 0.88
            spread = 1.0 + u * 2.2
            g_obj.location = (rx * spread, ry * spread, gz)
            g_obj.keyframe_insert(data_path="location", frame=fr)
        hero.append(g_obj)

    focus = sc.create_empty("HG_FocusWaist", (0.0, 0.0, 1.68))
    sc.setup_cinema_camera(
        spec.get("camera_style", "crane_orbit"),
        focus,
        dur,
        seed=seed,
        start_pos=(2.2, -6.9, 1.15),
        end_pos=(-1.35, -5.5, 2.35),
        lens_mm=64.0,
        fstop=2.4,
    )
    return focus, hero


# ============================================================================
# 2. NEURAL SYNAPSE CORE (Brain / Habits / Dopamine / Focus / Psychology)
# ============================================================================
def build_neural_synapse_core(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    rng = random.Random(seed)
    m_obs = sc.mat_brushed_obsidian()
    m_gold = sc.mat_satin_gold()
    m_glow = sc.mat_warm_filament(strength=18.0, color_hex="#FFC857")
    hero: List[Any] = []

    # Minimalist plinth base grounding reflections on the floor
    hero.append(_add_cylinder("NS_Plinth", (0.0, 0.0, 0.09), 1.55, 0.18, vertices=48, mat=m_obs, bevel=0.028))
    hero.append(_add_cylinder("NS_PlinthRing", (0.0, 0.0, 0.19), 1.25, 0.035, vertices=48, mat=m_gold, bevel=0.01))

    center = Vector((0.0, 0.0, 1.88))

    # Central faceted dark-obsidian crystal core
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.68, location=tuple(center))
    core = bpy.context.active_object
    core.name = "NS_ObsidianCore"
    for v in core.data.vertices:
        n_disp = 1.0 + 0.16 * math.sin(v.co.x * 5.1 + seed) * math.cos(v.co.z * 4.3)
        v.co *= n_disp
    core.data.update()
    sc.add_bevel_and_smooth(core, width=0.012, segments=2, angle_limit_deg=24.0)
    sc.assign_material(core, m_obs)
    sc.set_keyframe_bezier(core, "rotation_euler", 1, (0.0, 0.0, 0.0))
    sc.set_keyframe_bezier(core, "rotation_euler", dur, (0.14, 0.22, math.radians(42.0)))
    hero.append(core)

    # Inner glowing tungsten heart visible in glints + halo rings
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.32, location=tuple(center))
    heart = bpy.context.active_object
    heart.name = "NS_TungstenHeart"
    sc.set_smooth_shading(heart)
    sc.assign_material(heart, m_glow)
    sc.set_keyframe_bezier(heart, "scale", 1, (0.94, 0.94, 0.94))
    sc.set_keyframe_bezier(heart, "scale", dur // 2, (1.12, 1.12, 1.12))
    sc.set_keyframe_bezier(heart, "scale", dur, (0.98, 0.98, 0.98))
    hero.append(heart)

    # Delicate angled golden gimbal rings around the crystal core
    for ri, (rad, tilt) in enumerate(((1.06, (0.48, 0.25, 0.0)), (1.28, (-0.36, 0.52, 0.4)))):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=rad, minor_radius=0.016, major_segments=56, minor_segments=12, location=tuple(center)
        )
        ring = bpy.context.active_object
        ring.name = f"NS_GimbalRing_{ri}"
        ring.rotation_euler = tilt
        sc.set_smooth_shading(ring)
        sc.assign_material(ring, m_gold)
        sc.set_keyframe_bezier(ring, "rotation_euler", 1, tilt)
        sc.set_keyframe_bezier(
            ring,
            "rotation_euler",
            dur,
            (tilt[0] + (0.28 if ri == 0 else -0.22), tilt[1], tilt[2] + (0.55 if ri == 0 else -0.48)),
        )
        hero.append(ring)

    # Shared pulse sphere mesh
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.045, location=(0.0, 0.0, -5.0))
    pulse_proto = bpy.context.active_object
    pulse_mesh = pulse_proto.data
    bpy.data.objects.remove(pulse_proto, do_unlink=True)
    pulse_mesh.materials.append(m_glow)

    def _eval_cubic_bezier(p0: Vector, p1: Vector, p2: Vector, p3: Vector, t: float) -> Vector:
        omt = 1.0 - t
        return (omt**3) * p0 + 3.0 * (omt**2) * t * p1 + 3.0 * omt * (t**2) * p2 + (t**3) * p3

    # 14 smooth curved 3D Bezier golden neural pathways with traveling luminous pulses
    for pi in range(14):
        az = (math.tau * pi) / 14.0 + rng.uniform(-0.14, 0.14)
        el = rng.uniform(-0.55, 0.72)
        dir_v = Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
        p0 = center + dir_v * 0.56
        p3 = center + dir_v * rng.uniform(1.65, 2.35)
        perp = Vector((-math.sin(az), math.cos(az), rng.uniform(-0.4, 0.4))).normalized()
        p1 = p0.lerp(p3, 0.35) + perp * rng.uniform(0.32, 0.65)
        p2 = p0.lerp(p3, 0.72) - perp * rng.uniform(0.24, 0.55)

        c_data = bpy.data.curves.new(f"NS_PathCurve_{pi}", type="CURVE")
        c_data.dimensions = "3D"
        c_data.bevel_depth = 0.015
        c_data.bevel_resolution = 4
        c_data.resolution_u = 16
        spline = c_data.splines.new("BEZIER")
        spline.bezier_points.add(1)
        bp0, bp1 = spline.bezier_points[0], spline.bezier_points[1]
        bp0.co = p0
        bp0.handle_left_type = "FREE"
        bp0.handle_right_type = "FREE"
        bp0.handle_left = p0 - (p1 - p0) * 0.5
        bp0.handle_right = p1

        bp1.co = p3
        bp1.handle_left_type = "FREE"
        bp1.handle_right_type = "FREE"
        bp1.handle_left = p2
        bp1.handle_right = p3 + (p3 - p2) * 0.5

        path_obj = bpy.data.objects.new(f"NS_Conduit_{pi}", c_data)
        bpy.context.scene.collection.objects.link(path_obj)
        sc.assign_material(path_obj, m_gold)
        hero.append(path_obj)

        # Terminal synapse bokeh node at tip
        tip = bpy.data.objects.new(f"NS_Tip_{pi}", pulse_mesh)
        bpy.context.scene.collection.objects.link(tip)
        tip.location = p3
        ts = rng.uniform(0.8, 1.35)
        tip.scale = (ts, ts, ts)
        hero.append(tip)

        # Traveling tungsten pulse racing smoothly along conduit
        pulse = bpy.data.objects.new(f"NS_Pulse_{pi}", pulse_mesh)
        bpy.context.scene.collection.objects.link(pulse)
        pulse.scale = (1.15, 1.15, 1.15)
        p_phase = rng.random()
        for fr in range(1, dur + 1, 5):
            u = ((fr - 1) / max(1, dur - 1) * 1.4 + p_phase) % 1.0
            pulse.location = _eval_cubic_bezier(p0, p1, p2, p3, u)
            pulse.keyframe_insert(data_path="location", frame=fr)
        hero.append(pulse)

    focus = sc.create_empty("NS_FocusCore", tuple(center))
    sc.setup_cinema_camera(
        spec.get("camera_style", "crane_orbit"),
        focus,
        dur,
        seed=seed,
        start_pos=(-2.1, -7.2, 1.45),
        end_pos=(1.55, -5.3, 2.25),
        lens_mm=60.0,
        fstop=2.4,
    )
    return focus, hero


# ============================================================================
# 3. DOMINO CHAIN REACTION (Compound Habits / Momentum / Cause & Effect)
# ============================================================================
def build_domino_chain_reaction(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    m_obs = sc.mat_brushed_obsidian()
    m_gold = sc.mat_satin_gold()
    m_glow = sc.mat_warm_filament(strength=13.0, color_hex="#FFC857")
    hero: List[Any] = []

    count = 9
    spacing_base = 0.62
    prev_x = -2.65
    domino_pivots: List[Tuple[Any, float, float]] = []

    for i in range(count):
        growth = 1.0 + (i / (count - 1)) * 0.85  # Progressive 1.0x -> 1.85x compounding!
        w_y = 0.72 * (1.0 + (i / (count - 1)) * 0.42)
        h_z = 1.38 * growth
        thick_x = 0.16 * (1.0 + (i / (count - 1)) * 0.35)
        curve_y = math.sin((i / (count - 1)) * math.pi * 0.9) * 0.52 - 0.18
        yaw = math.cos((i / (count - 1)) * math.pi * 0.9) * 0.16

        if i > 0:
            prev_x += spacing_base * (0.88 + 0.34 * (i / (count - 1)))

        # Pivot placed right at the bottom leading edge so slabs tip without sinking into floor!
        pivot = sc.create_empty(f"DOM_Pivot_{i}", (prev_x, curve_y, 0.0))
        pivot.rotation_euler = (0.0, 0.0, yaw)

        slab = _add_box(
            f"DOM_Slab_{i}",
            (-thick_x * 0.5, 0.0, h_z * 0.5),
            (thick_x, w_y, h_z),
            mat=m_obs,
            bevel=0.022,
        )
        slab.parent = pivot

        # Inlaid satin-gold edge strip catching cinema rim highlights
        inlay = _add_box(
            f"DOM_GoldEdge_{i}",
            (0.0, 0.0, h_z * 0.5),
            (thick_x + 0.012, w_y * 0.12, h_z * 0.88),
            mat=m_gold,
            bevel=0.006,
        )
        inlay.parent = pivot

        # Deterministic analytical kinematic cascade: contact-timed eased rotation 0° -> 74°
        start_f = 6 + int(round((i / count) * (dur - 26)))
        end_f = min(dur - 4, start_f + 16)
        max_angle = math.radians(74.0 if i < count - 1 else 78.0)

        pivot.rotation_euler = (0.0, 0.0, yaw)
        pivot.keyframe_insert(data_path="rotation_euler", frame=1)
        pivot.keyframe_insert(data_path="rotation_euler", frame=max(2, start_f))

        mid_f = start_f + int(round((end_f - start_f) * 0.62))
        pivot.rotation_euler = (0.0, max_angle * 0.56, yaw)
        pivot.keyframe_insert(data_path="rotation_euler", frame=min(dur - 2, mid_f))

        # Slight crisp overshoot settle ripple on impact
        pivot.rotation_euler = (0.0, max_angle * 1.03, yaw)
        pivot.keyframe_insert(data_path="rotation_euler", frame=min(dur - 1, end_f))
        pivot.rotation_euler = (0.0, max_angle, yaw)
        pivot.keyframe_insert(data_path="rotation_euler", frame=min(dur, end_f + 4))

        if pivot.animation_data and pivot.animation_data.action:
            for fc in pivot.animation_data.action.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = "BEZIER"
                    kp.handle_left_type = "AUTO_CLAMPED"
                    kp.handle_right_type = "AUTO_CLAMPED"

        # Subtle golden floor impact glow pulse at contact time
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=32, radius=0.45 * growth, depth=0.012, location=(prev_x + 0.14, curve_y, 0.006)
        )
        pulse_ring = bpy.context.active_object
        pulse_ring.name = f"DOM_GlowPulse_{i}"
        sc.assign_material(pulse_ring, m_glow)
        sc.set_keyframe_bezier(pulse_ring, "scale", 1, (0.01, 0.01, 1.0))
        sc.set_keyframe_bezier(pulse_ring, "scale", max(2, end_f - 2), (0.01, 0.01, 1.0))
        sc.set_keyframe_bezier(pulse_ring, "scale", min(dur, end_f + 2), (1.05, 1.05, 1.0))
        sc.set_keyframe_bezier(pulse_ring, "scale", min(dur, end_f + 12), (0.28, 0.28, 1.0))

        hero.extend([pivot, slab, inlay, pulse_ring])
        domino_pivots.append((pivot, prev_x, curve_y))

    # Focus empty smoothly glides along the cascading chain wave
    focus = sc.create_empty("DOM_FocusWave", (-1.5, 0.0, 1.25))
    sc.set_keyframe_bezier(focus, "location", 1, (-1.8, 0.0, 1.05))
    sc.set_keyframe_bezier(focus, "location", dur, (2.3, 0.25, 1.65))

    sc.setup_cinema_camera(
        spec.get("camera_style", "low_tracking"),
        focus,
        dur,
        seed=seed,
        start_pos=(-4.2, -5.8, 1.15),
        end_pos=(3.8, -6.2, 1.65),
        lens_mm=56.0,
        fstop=2.4,
    )
    return focus, hero


# ============================================================================
# 4. GOLDEN SCALE BALANCE (Decisions / Biases / Risk vs Reward / Money)
# ============================================================================
def build_golden_scale_balance(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    m_obs = sc.mat_brushed_obsidian()
    m_gold = sc.mat_satin_gold()
    m_crim = sc.mat_crimson_iron()
    m_glow = sc.mat_warm_filament(strength=12.0, color_hex="#FFC857")
    hero: List[Any] = []

    hero_tilt_dir = 1.0 if (seed % 2 == 0) else -1.0  # Tips decisively onto golden winner
    beam_half = 1.48
    pivot_z = 2.68

    # Monumental stepped obsidian base & fluted column
    hero.append(_add_cylinder("GS_Base1", (0.0, 0.0, 0.14), 1.18, 0.28, vertices=48, mat=m_obs, bevel=0.03))
    hero.append(_add_cylinder("GS_Base2", (0.0, 0.0, 0.34), 0.78, 0.16, vertices=32, mat=m_gold, bevel=0.018))
    hero.append(_add_cylinder("GS_Column", (0.0, 0.0, 1.52), 0.14, 2.28, vertices=24, mat=m_obs, bevel=0.016))
    hero.append(_add_cylinder("GS_YokeCollar", (0.0, 0.0, pivot_z), 0.20, 0.28, vertices=24, mat=m_gold, bevel=0.016))

    # Central pivot empty driving smooth damped pendulum tip
    pivot = sc.create_empty("GS_Pivot", (0.0, 0.0, pivot_z))
    beam = _add_box("GS_CrossBeam", (0.0, 0.0, 0.0), (beam_half * 2.0 + 0.32, 0.11, 0.13), mat=m_gold, bevel=0.016)
    beam.parent = pivot

    # Center decorative diamond finial
    finial = _add_cylinder("GS_Finial", (0.0, 0.0, 0.24), 0.12, 0.28, vertices=8, mat=m_obs, bevel=0.015)
    finial.parent = pivot

    # Two pan hangers counter-rotated so trays stay physically level throughout swing
    hangers: List[Any] = []
    for side_idx, sx in enumerate((-beam_half, beam_half)):
        h_empty = sc.create_empty(f"GS_Hanger_{side_idx}", (sx, 0.0, 0.0))
        h_empty.parent = pivot
        rod = _add_cylinder(f"GS_Rod_{side_idx}", (0.0, 0.0, -0.58), 0.022, 1.16, vertices=16, mat=m_gold, bevel=0.0)
        rod.parent = h_empty
        pan = _add_cylinder(f"GS_Pan_{side_idx}", (0.0, 0.0, -1.18), 0.62, 0.075, vertices=40, mat=m_obs, bevel=0.015)
        pan.parent = h_empty
        rim = _add_cylinder(f"GS_PanRim_{side_idx}", (0.0, 0.0, -1.13), 0.64, 0.028, vertices=40, mat=m_gold, bevel=0.008)
        rim.parent = h_empty
        hangers.append(h_empty)

        if (side_idx == 0 and hero_tilt_dir < 0) or (side_idx == 1 and hero_tilt_dir > 0):
            # Luminous beveled gold ingot stack (value / breakthrough)
            ing1 = _add_box("GS_GoldIngotBase", (0.0, 0.0, -0.98), (0.68, 0.42, 0.28), mat=m_gold, bevel=0.028)
            ing2 = _add_box("GS_GoldIngotTop", (0.0, 0.0, -0.74), (0.46, 0.30, 0.22), mat=m_glow, bevel=0.025)
            ing1.parent = h_empty
            ing2.parent = h_empty
            hero.extend([ing1, ing2])
        else:
            # Heavy dark-crimson iron cube (cost / bias / trap)
            cube = _add_box("GS_CrimsonCube", (0.0, 0.0, -0.86), (0.58, 0.58, 0.54), mat=m_crim, bevel=0.032)
            cube.parent = h_empty
            hero.append(cube)
        hero.extend([h_empty, rod, pan, rim])

    # Damped harmonic pendulum animation
    tilt_final = math.radians(15.5) * hero_tilt_dir
    keyframes = [
        (1, -math.radians(6.5) * hero_tilt_dir),
        (int(dur * 0.38), tilt_final * 1.24),
        (int(dur * 0.62), tilt_final * 0.90),
        (int(dur * 0.82), tilt_final * 1.05),
        (dur, tilt_final),
    ]
    for fr, ang in keyframes:
        sc.set_keyframe_bezier(pivot, "rotation_euler", max(1, fr), (0.0, ang, 0.0))
        for h_em in hangers:
            sc.set_keyframe_bezier(h_em, "rotation_euler", max(1, fr), (0.0, -ang, 0.0))

    # DoF focus pulls smoothly from crimson side toward gold winner!
    focus = sc.create_empty("GS_FocusPull", (-beam_half * 0.65 * hero_tilt_dir, 0.0, 1.55))
    sc.set_keyframe_bezier(focus, "location", 1, (-beam_half * 0.72 * hero_tilt_dir, 0.0, 1.62))
    sc.set_keyframe_bezier(focus, "location", dur, (beam_half * 0.70 * hero_tilt_dir, 0.0, 1.38))

    sc.setup_cinema_camera(
        spec.get("camera_style", "rack_focus_dolly"),
        focus,
        dur,
        seed=seed,
        start_pos=(-1.2 * hero_tilt_dir, -7.8, 1.78),
        end_pos=(0.95 * hero_tilt_dir, -5.8, 1.65),
        lens_mm=62.0,
        fstop=2.4,
    )
    hero.extend([pivot, beam, finial])
    return focus, hero


# ============================================================================
# 5. MONOLITH DATA PILLARS (Statistics / Percentages / Growth / Comparison)
# ============================================================================
def build_monolith_data_pillars(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    m_obs = sc.mat_brushed_obsidian()
    m_frost = sc.mat_frosted_obsidian()
    m_gold = sc.mat_satin_gold()
    m_glow = sc.mat_warm_filament(strength=15.0, color_hex="#FFC857")
    hero: List[Any] = []

    # Subtle satin-gold inlaid studio floor grid lines grounding scale
    for gx in (-1.8, -0.9, 0.0, 0.9, 1.8):
        hero.append(_add_box(f"MP_GridX_{int(gx*10)}", (gx, 0.0, 0.004), (0.016, 4.4, 0.008), mat=m_gold, bevel=0.0))
    for gy in (-1.5, -0.5, 0.5, 1.5):
        hero.append(_add_box(f"MP_GridY_{int(gy*10)}", (0.0, gy, 0.004), (4.6, 0.016, 0.008), mat=m_gold, bevel=0.0))

    heights = [1.05, 1.52, 2.08, 1.68, 3.05]
    xs = [-1.62, -0.82, 0.0, 0.82, 1.62]
    ys = [0.45, 0.12, -0.05, 0.18, -0.25]
    tallest_x, tallest_y, tallest_h = xs[-1], ys[-1], heights[-1]

    for i, (px, py, ph) in enumerate(zip(xs, ys, heights)):
        is_hero = i == len(heights) - 1
        pillar = _add_box(
            f"MP_Pillar_{i}",
            (px, py, 0.5),
            (0.56, 0.56, 1.0),
            mat=m_obs if is_hero else m_frost,
            bevel=0.025,
        )
        # Scale pillar smoothly upward from floor pivot (origin shifted cleanly via keyframed Z)
        start_f = 1 + i * 5
        end_f = min(dur - 12, start_f + 28)
        sc.set_keyframe_bezier(pillar, "scale", 1, (1.0, 1.0, 0.08))
        sc.set_keyframe_bezier(pillar, "location", 1, (px, py, 0.04))
        sc.set_keyframe_bezier(pillar, "scale", start_f, (1.0, 1.0, 0.12))
        sc.set_keyframe_bezier(pillar, "location", start_f, (px, py, 0.06))
        sc.set_keyframe_bezier(pillar, "scale", end_f, (1.0, 1.0, ph))
        sc.set_keyframe_bezier(pillar, "location", end_f, (px, py, ph * 0.5))

        cap = _add_box(
            f"MP_LightCap_{i}",
            (px, py, 0.12),
            (0.50, 0.50, 0.07),
            mat=m_glow if is_hero else m_gold,
            bevel=0.012,
        )
        sc.set_keyframe_bezier(cap, "location", 1, (px, py, 0.09))
        sc.set_keyframe_bezier(cap, "location", start_f, (px, py, 0.13))
        sc.set_keyframe_bezier(cap, "location", end_f, (px, py, ph + 0.035))

        # Subtle warm golden inner-edge rim emission strip along front chamfer
        rim_strip = _add_box(
            f"MP_RimStrip_{i}",
            (px, py - 0.285, 0.5),
            (0.036, 0.018, 0.96),
            mat=m_glow if is_hero else m_gold,
            bevel=0.0,
        )
        sc.set_keyframe_bezier(rim_strip, "scale", 1, (1.0, 1.0, 0.08))
        sc.set_keyframe_bezier(rim_strip, "location", 1, (px, py - 0.285, 0.04))
        sc.set_keyframe_bezier(rim_strip, "scale", start_f, (1.0, 1.0, 0.12))
        sc.set_keyframe_bezier(rim_strip, "location", start_f, (px, py - 0.285, 0.06))
        sc.set_keyframe_bezier(rim_strip, "scale", end_f, (1.0, 1.0, ph))
        sc.set_keyframe_bezier(rim_strip, "location", end_f, (px, py - 0.285, ph * 0.5))

        hero.extend([pillar, cap, rim_strip])

    # Optional strictly ASCII-only extruded 3D satin-gold monument standing in front of tallest pillar!
    raw_metric = spec.get("hero_metric")
    valid_metric = sc.validate_ascii_stat_text(raw_metric)
    if valid_metric:
        stat_obj = sc.create_3d_metallic_stat(
            valid_metric,
            (tallest_x * 0.25, -1.55, 0.0),
            scale=1.12,
        )
        if stat_obj is not None:
            sc.set_keyframe_bezier(stat_obj, "location", 1, (tallest_x * 0.25, -1.55, -0.05))
            sc.set_keyframe_bezier(stat_obj, "location", min(dur, 26), (tallest_x * 0.25, -1.55, 0.04))
            hero.append(stat_obj)

    focus = sc.create_empty("MP_FocusHero", (0.28, -0.25, tallest_h * 0.48))
    sc.setup_cinema_camera(
        spec.get("camera_style", "dolly_push"),
        focus,
        dur,
        seed=seed,
        start_pos=(-1.85, -7.8, 0.92),
        end_pos=(0.55, -5.85, 1.85),
        lens_mm=58.0,
        fstop=2.4,
    )
    return focus, hero


# ============================================================================
# 6. LABYRINTH VAULT DOOR (Comfort Zone / Mental Trap / Escape / Breakthrough)
# ============================================================================
def build_labyrinth_vault_door(spec: Dict[str, Any], studio: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    dur = sc.clamp_duration_frames(spec.get("duration_frames", 75))
    seed = int(spec.get("seed", 42))
    m_obs = sc.mat_brushed_obsidian()
    m_gold = sc.mat_satin_gold()
    m_glow = sc.mat_warm_filament(strength=26.0, color_hex="#FFC857")
    hero: List[Any] = []

    center_z = 2.05

    # Massive dark obsidian bulkhead frame wall housing the concentric iris portal
    wall = _add_box("LV_BulkheadWall", (0.0, 1.35, 2.35), (8.6, 0.48, 5.2), mat=m_obs, bevel=0.04)
    hero.append(wall)

    # Outer concentric architectural obsidian & satin-gold portal rings
    for ri, (maj, minor, ry, mat) in enumerate(
        (
            (2.08, 0.22, 1.02, m_obs),
            (1.78, 0.08, 0.92, m_gold),
            (1.56, 0.12, 0.86, m_obs),
        )
    ):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=maj, minor_radius=minor, major_segments=56, minor_segments=16, location=(0.0, ry, center_z)
        )
        ring = bpy.context.active_object
        ring.name = f"LV_Ring_{ri}"
        ring.rotation_euler = (math.pi * 0.5, 0.0, 0.0)
        sc.set_smooth_shading(ring)
        sc.assign_material(ring, mat)
        hero.append(ring)

    # Radiant warm golden breakthrough core chamber behind the iris blades
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=40, radius=1.55, depth=0.14, location=(0.0, 1.62, center_z)
    )
    core_disc = bpy.context.active_object
    core_disc.name = "LV_GoldenCoreDisc"
    core_disc.rotation_euler = (math.pi * 0.5, 0.0, 0.0)
    sc.assign_material(core_disc, m_glow)
    hero.append(core_disc)

    # Focused warm golden spotlight splashing light shaft across reflective wet-obsidian floor
    spot_data = bpy.data.lights.new(name="LV_BreakthroughSpot", type="SPOT")
    spot_data.energy = 1950.0
    spot_data.color = (1.0, 0.80, 0.44)
    spot_data.spot_size = math.radians(52.0)
    spot_data.spot_blend = 0.35
    spot_data.shadow_soft_size = 0.25
    spot_obj = bpy.data.objects.new(name="LV_BreakthroughSpot", object_data=spot_data)
    bpy.context.scene.collection.objects.link(spot_obj)
    spot_obj.location = (0.0, 1.48, center_z)
    spot_obj.rotation_euler = (Vector((0.0, -3.5, 0.0)) - Vector(spot_obj.location)).to_track_quat("-Z", "Y").to_euler()
    hero.append(spot_obj)

    # 8 interlocking beveled satin-gold mechanical iris blades rotating open cleanly
    n_blades = 8
    pivot_radius = 1.48
    for i in range(n_blades):
        ang = (math.tau * i) / n_blades
        px = math.cos(ang) * pivot_radius
        pz = center_z + math.sin(ang) * pivot_radius

        hinge = sc.create_empty(f"LV_BladeHinge_{i}", (px, 0.94 + (i % 2) * 0.03, pz))
        # Blade extends inward from hinge toward center when closed
        blade = _add_box(
            f"LV_Blade_{i}",
            (-0.84, 0.0, 0.14),
            (1.66, 0.085, 0.56),
            mat=m_gold if i % 2 == 0 else m_obs,
            bevel=0.018,
        )
        blade.parent = hinge

        closed_ry = -ang + math.radians(8.0)
        open_ry = -ang - math.radians(58.0)
        sc.set_keyframe_bezier(hinge, "rotation_euler", 1, (0.0, closed_ry, 0.0))
        sc.set_keyframe_bezier(hinge, "rotation_euler", min(dur, int(dur * 0.16)), (0.0, closed_ry, 0.0))
        sc.set_keyframe_bezier(hinge, "rotation_euler", dur, (0.0, open_ry, 0.0))
        hero.extend([hinge, blade])

    focus = sc.create_empty("LV_FocusPortal", (0.0, 1.0, center_z))
    sc.setup_cinema_camera(
        spec.get("camera_style", "portal_advance"),
        focus,
        dur,
        seed=seed,
        start_pos=(0.42, -8.1, 1.55),
        end_pos=(-0.12, -5.0, 1.88),
        lens_mm=56.0,
        fstop=2.4,
    )
    return focus, hero


ARCHETYPE_BUILDERS: Dict[str, Callable[[Dict[str, Any], Dict[str, Any]], Tuple[Any, List[Any]]]] = {
    "obsidian_hourglass": build_obsidian_hourglass,
    "neural_synapse_core": build_neural_synapse_core,
    "domino_chain_reaction": build_domino_chain_reaction,
    "golden_scale_balance": build_golden_scale_balance,
    "monolith_data_pillars": build_monolith_data_pillars,
    "labyrinth_vault_door": build_labyrinth_vault_door,
}


def build_archetype_scene(spec: Dict[str, Any]) -> Tuple[Any, List[Any]]:
    """Build studio + chosen documentary 3D archetype + Cycles CPU settings from JSON spec."""
    if not HAS_BPY or bpy is None:
        raise RuntimeError("bpy is only available inside Blender 4.2 runtime")

    arch_name = str(spec.get("archetype") or "obsidian_hourglass").strip().lower()
    builder = ARCHETYPE_BUILDERS.get(arch_name)
    if builder is None:
        raise ValueError(f"Unknown Blender hero archetype: {arch_name}")

    scene = sc.clear_scene()
    output_dir = str(spec.get("output_dir") or ".")
    dur_frames = sc.configure_cycles_cpu(
        scene,
        int(spec.get("duration_frames") or 60),
        output_dir,
        archetype=arch_name,
    )
    spec_norm = dict(spec)
    spec_norm["duration_frames"] = dur_frames

    studio = sc.setup_dark_luxury_studio(
        accent_palette=str(spec.get("accent_palette") or "obsidian_gold"),
        seed=int(spec.get("seed") or 42),
    )
    return builder(spec_norm, studio)
