#!/usr/bin/env python3
"""
Athar Studio Phase 3 — Headless Blender 4.2 LTS Cycles CPU Render Entrypoint
(`engine/visual/blender_scenes/render_hero.py`).

Invoked strictly as:
    blender --background --factory-startup --python render_hero.py -- --spec <spec.json>
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence


def _parse_blender_cli_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    raw: List[str] = list(sys.argv[1:] if argv is None else argv)
    if "--" in raw:
        raw = raw[raw.index("--") + 1 :]
    parser = argparse.ArgumentParser(description="Render a single Athar Phase 3 Cycles CPU hero shot")
    parser.add_argument("--spec", required=True, help="Path to hero shot JSON spec")
    return parser.parse_args(raw)


def _ensure_local_imports() -> None:
    this_dir = str(Path(__file__).resolve().parent)
    if this_dir not in sys.path:
        sys.path.insert(0, this_dir)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = _parse_blender_cli_args(argv)
    spec_path = Path(args.spec)
    if not spec_path.is_file():
        print(f"[blender-hero] ERROR: spec file missing: {spec_path}", file=sys.stderr, flush=True)
        return 2

    spec: Dict[str, Any] = json.loads(spec_path.read_text(encoding="utf-8"))
    out_dir = Path(str(spec.get("output_dir") or ".")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    spec["output_dir"] = str(out_dir)

    _ensure_local_imports()
    import bpy  # type: ignore
    import archetypes  # type: ignore

    archetypes.build_archetype_scene(spec)
    scene = bpy.context.scene
    print(
        f"[blender-hero] Rendering archetype={spec.get('archetype')} "
        f"frames={scene.frame_start}..{scene.frame_end} fps={scene.render.fps} "
        f"res={scene.render.resolution_x}x{scene.render.resolution_y} "
        f"samples={scene.cycles.samples} persistent={getattr(scene.render, 'use_persistent_data', False)} "
        f"motion_blur={getattr(scene.render, 'use_motion_blur', False)} "
        f"device={scene.cycles.device} view={scene.view_settings.view_transform}",
        flush=True,
    )
    bpy.ops.render.render(animation=True)
    print(f"[blender-hero] DONE -> {out_dir}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
