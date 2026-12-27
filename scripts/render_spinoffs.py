#!/usr/bin/env python3
"""
Athar Studio Batch Vertical Spinoff Renderer (`scripts/render_spinoffs.py`).

Takes `out/spinoffs/spinoffs_manifest.json` produced by `scripts/spinoff_slicer.py`,
renders each 25-45s vertical clip natively via Remotion at `1080x1920 @ 60fps` (`JPEG 92`, `--concurrency=3`),
masters via FFmpeg (`-preset medium`, `CRF 18`, anti-banding grain, strictly `<45MB` per clip), and writes
updated file sizes back into `spinoffs_manifest.json`.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import time
from pathlib import Path


def _resolve_ffmpeg() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    w = shutil.which("ffmpeg")
    if w:
        return w
    static_cand = Path("node_modules") / "ffmpeg-static" / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    return str(static_cand) if static_cand.is_file() else "ffmpeg"


def render_spinoffs_manifest(manifest_path: Path, max_mb: float = 42.0) -> list[dict]:
    items = json.loads(manifest_path.read_text(encoding="utf-8"))
    ffmpeg_bin = _resolve_ffmpeg()
    npx_bin = "npx.cmd" if os.name == "nt" else "npx"

    total_items = sum(1 for it in items if isinstance(it, dict))
    idx = 0
    for item in items:
        if not isinstance(item, dict):
            continue
        idx += 1
        final_mp4 = Path(str(item["output_mp4"]))
        raw_mp4 = final_mp4.with_name(f"{final_mp4.stem}-raw.mp4")
        props_path = str(item["props_path"])

        # Mandatory pre-render asset verification gate right before each vertical spinoff render
        verify_script = Path(__file__).resolve().parent / "verify_render_assets.py"
        if verify_script.is_file():
            subprocess.run(
                [
                    os.environ.get("PYTHON_BIN", "python3" if os.name != "nt" else "python"),
                    str(verify_script),
                    "--props",
                    props_path,
                    "--public-dir",
                    "public",
                    "--auto-repair",
                    "--strict",
                ],
                check=True,
            )

        t_clip = time.monotonic()
        print(f"[timing] START spinoff {idx}/{total_items} {final_mp4.name} (1080x1920@60fps jpeg=92 concurrency=3)", flush=True)
        t_remotion = time.monotonic()
        subprocess.run(
            [
                npx_bin,
                "remotion",
                "render",
                "AtharFactoryVideo",
                str(raw_mp4),
                f"--props={props_path}",
                "--image-format=jpeg",
                "--jpeg-quality=92",
                "--codec=h264",
                "--pixel-format=yuv420p",
                "--concurrency=3",
                "--gl=angle",
                "--disable-shared-memory",
            ],
            check=True,
        )
        remotion_sec = time.monotonic() - t_remotion

        dur_sec = max(1.0, float(item.get("total_duration_sec") or item.get("duration_sec") or 30.0))
        max_kbps = max(800, min(6500, int((max_mb * 8 * 1000) / dur_sec) - 192))
        t_ffmpeg = time.monotonic()
        subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-hide_banner",
                "-loglevel",
                "warning",
                "-i",
                str(raw_mp4),
                "-vf",
                "noise=alls=2:allf=t",
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-crf",
                "18",
                "-profile:v",
                "high",
                "-pix_fmt",
                "yuv420p",
                "-maxrate",
                f"{max_kbps}k",
                "-bufsize",
                f"{max_kbps * 2}k",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                str(final_mp4),
            ],
            check=True,
        )
        ffmpeg_sec = time.monotonic() - t_ffmpeg
        if raw_mp4.is_file():
            raw_mp4.unlink()

        size_bytes = final_mp4.stat().st_size
        item["size_bytes"] = size_bytes
        item["size_mb"] = round(size_bytes / (1024 * 1024), 2)
        total_sec = time.monotonic() - t_clip
        print(
            f"[timing] END spinoff {idx}/{total_items} {final_mp4.name} "
            f"remotion={remotion_sec:.1f}s ffmpeg={ffmpeg_sec:.1f}s total={total_sec:.1f}s",
            flush=True,
        )
        print(
            f"[render-spinoffs] Rendered {final_mp4.name} ({item['size_mb']} MB, {dur_sec:.1f}s @ 60fps)",
            flush=True,
        )

    manifest_path.write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return items


def main() -> None:
    p = argparse.ArgumentParser(description="Render 9:16 60fps spinoff clips from spinoffs_manifest.json")
    p.add_argument("--manifest", default="out/spinoffs/spinoffs_manifest.json")
    p.add_argument("--max-mb", type=float, default=42.0)
    args = p.parse_args()
    render_spinoffs_manifest(Path(args.manifest), max_mb=args.max_mb)


if __name__ == "__main__":
    main()
