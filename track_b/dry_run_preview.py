"""Stage 6 Fast Low-Res (640x360 @ 10fps) Dry-Run Preview & CI Asset Ref Guard.

Provides:
- validate_ci_asset_refs(visual_ir): [INV-07] CI-readiness guard rejecting raw
  absolute OS filesystem paths (Windows drives, POSIX roots, UNC, file://, or
  parent traversal) so CI Chromium never hits asset 404 drift.
- build_dry_run_preview(visual_ir, master_audio_wav, out_mp4, ...): Fast
  640x360@10fps (-preset ultrafast -crf 28) audio-synced storyboard preview MP4
  using FFmpeg dark slate scene cards with automatic safe fallback if drawtext
  or system fonts are unavailable.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.audio_master import (
    MasteringError,
    resolve_ffmpeg_bins,
)
from track_b.quantizer import TARGET_FPS, TARGET_SAMPLE_RATE
from track_b.schemas import VisualIR, VisualSceneNode

PREVIEW_WIDTH: int = 640
PREVIEW_HEIGHT: int = 360
PREVIEW_FPS: int = 10
PREVIEW_CRF: int = 28
PREVIEW_PRESET: str = "ultrafast"

_WIN_DRIVE_RE = re.compile(r"^[A-Za-z]:(?:[/\\]|$)")
_ALLOWED_URI_PREFIXES: tuple[str, ...] = ("http://", "https://", "data:")


class DryRunPreviewError(RuntimeError):
    """Raised when dry-run CI asset validation or preview MP4 encoding fails."""


def validate_ci_asset_refs(visual_ir: VisualIR) -> list[str]:
    """Return CI-readiness violation messages for any non-portable asset_ref paths."""
    violations: list[str] = []
    for scene in visual_ir.scenes:
        raw_ref = scene.asset_ref
        if raw_ref is None:
            continue
        ref = str(raw_ref).strip()
        if not ref:
            continue

        lowered = ref.lower()
        if lowered.startswith(_ALLOWED_URI_PREFIXES):
            continue

        if lowered.startswith("file://"):
            violations.append(
                f"Scene {scene.scene_id!r} uses local file:// URI {ref!r}; "
                "must be a relative path or http(s):// / data: URL for CI."
            )
            continue

        if ref.startswith("/") or ref.startswith("\\"):
            violations.append(
                f"Scene {scene.scene_id!r} uses raw absolute OS path {ref!r}; "
                "must be relative (e.g. 'assets/...') for CI."
            )
            continue

        if _WIN_DRIVE_RE.match(ref):
            violations.append(
                f"Scene {scene.scene_id!r} uses Windows drive-qualified path {ref!r}; "
                "must be relative (e.g. 'assets/...') for CI."
            )
            continue

        norm_parts = PurePosixPath(ref.replace("\\", "/")).parts
        if ".." in norm_parts:
            violations.append(
                f"Scene {scene.scene_id!r} uses parent traversal '..' in asset_ref {ref!r}; "
                "must stay inside workspace assets root."
            )

    return violations


def _resolve_ffmpeg_only(repo_root: Path | None = None) -> str:
    try:
        ffmpeg_bin, _ = resolve_ffmpeg_bins(repo_root=repo_root)
        return ffmpeg_bin
    except MasteringError:
        env_val = os.environ.get("FFMPEG_BIN", "").strip()
        if env_val:
            if Path(env_val).is_file():
                return str(Path(env_val).resolve())
            found_env = shutil.which(env_val)
            if found_env:
                return found_env
        found = shutil.which("ffmpeg")
        if found:
            return found
        root = Path(repo_root) if repo_root is not None else Path(__file__).resolve().parent.parent
        for exe in ("ffmpeg.exe", "ffmpeg"):
            cand = root / "node_modules" / "ffmpeg-static" / exe
            if cand.is_file():
                return str(cand.resolve())
        raise DryRunPreviewError("Unable to locate ffmpeg binary for dry-run preview.")


def _format_tc(frame_idx: int, fps: int = TARGET_FPS) -> str:
    safe_fps = max(1, int(fps))
    total_sec, rem_frames = divmod(max(0, int(frame_idx)), safe_fps)
    mins, secs = divmod(total_sec, 60)
    return f"{mins:02d}:{secs:02d}.{rem_frames:02d}"


def _truncate_text(text: str, max_chars: int) -> str:
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max(1, max_chars - 3)].rstrip() + "..."


def _sanitize_drawtext(text: str) -> str:
    """Sanitize and escape text safely for FFmpeg drawtext filter arguments."""
    ascii_safe = (
        str(text or "")
        .replace("\u2014", "-")
        .replace("\u2013", "-")
        .replace("\u2018", "")
        .replace("\u2019", "")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("'", "")
    )
    ascii_safe = "".join(ch if 32 <= ord(ch) <= 126 else " " for ch in ascii_safe)
    ascii_safe = " ".join(ascii_safe.split())
    for ch in ("\\", ":", ";", ",", "[", "]", "%", "{", "}"):
        ascii_safe = ascii_safe.replace(ch, f"\\{ch}")
    return ascii_safe


def _compute_preview_durations(visual_ir: VisualIR) -> list[float]:
    source_fps = float(visual_ir.config.fps or TARGET_FPS)
    durations: list[float] = []
    for scene in visual_ir.scenes:
        p_start = int(round(scene.start_frame * PREVIEW_FPS / source_fps))
        p_end = int(round((scene.start_frame + scene.duration_frames) * PREVIEW_FPS / source_fps))
        p_frames = max(1, p_end - p_start)
        durations.append(p_frames / float(PREVIEW_FPS))
    return durations


def _build_preview_filter_complex(
    visual_ir: VisualIR,
    durations: list[float],
    *,
    use_drawtext: bool,
) -> str:
    source_fps = int(visual_ir.config.fps or TARGET_FPS)
    total_scenes = len(visual_ir.scenes)
    parts: list[str] = []
    concat_inputs: list[str] = []

    for idx, (scene, dur_sec) in enumerate(zip(visual_ir.scenes, durations)):
        accent_hex = "0xF4B942" if scene.pattern_interrupt else "0xE63946"
        bg_hex = "0x111827" if (idx % 2 == 0) else "0x0B0F17"
        chain = [
            f"color=c={bg_hex}:s={PREVIEW_WIDTH}x{PREVIEW_HEIGHT}:r={PREVIEW_FPS}:d={dur_sec:.3f}",
            f"drawbox=x=0:y=0:w={PREVIEW_WIDTH}:h=6:color={accent_hex}:t=fill",
            f"drawbox=x=20:y=20:w={PREVIEW_WIDTH - 40}:h={PREVIEW_HEIGHT - 40}:color=0x243047:t=2",
        ]
        if use_drawtext:
            tc_start = _format_tc(scene.start_frame, source_fps)
            tc_end = _format_tc(scene.start_frame + scene.duration_frames, source_fps)
            header = _sanitize_drawtext(
                f"#{idx + 1}/{total_scenes} | {scene.component} | {tc_start}-{tc_end}"
            )
            sub_meta = _sanitize_drawtext(
                f"{scene.scene_id} | Ch {scene.chapter_index} | Motif: {scene.fallback_motif}"
            )
            headline_raw = _truncate_text(scene.headline, 44)
            headline_txt = _sanitize_drawtext(headline_raw)
            asset_label = _sanitize_drawtext(
                f"Asset: {_truncate_text(scene.asset_ref or 'motif_only', 48)}"
            )
            chain.extend(
                [
                    f"drawtext=text='{header}':fontcolor=0x38BDF8:fontsize=16:x=36:y=38",
                    f"drawtext=text='{sub_meta}':fontcolor=0x94A3B8:fontsize=14:x=36:y=66",
                    f"drawtext=text='{headline_txt}':fontcolor=0xF8FAFC:fontsize=22:x=36:y=155",
                    f"drawtext=text='{asset_label}':fontcolor=0xCBD5E1:fontsize=13:x=36:y=302",
                ]
            )

        out_lbl = f"s{idx}"
        parts.append(f"{','.join(chain)}[{out_lbl}]")
        concat_inputs.append(f"[{out_lbl}]")

    parts.append(
        f"{''.join(concat_inputs)}concat=n={total_scenes}:v=1:a=0,format=yuv420p[vout]"
    )
    return ";".join(parts)


def _run_preview_encode(
    ffmpeg_bin: str,
    filter_complex: str,
    master_audio_wav: Path,
    tmp_out: Path,
) -> subprocess.CompletedProcess[str]:
    script_path: Path | None = None
    try:
        cmd: list[str] = [ffmpeg_bin, "-y", "-i", str(master_audio_wav)]
        if len(filter_complex) > 4000:
            fd_flt, tmp_flt_name = tempfile.mkstemp(
                prefix=".preview_filter.", suffix=".txt", dir=str(tmp_out.parent)
            )
            with os.fdopen(fd_flt, "w", encoding="utf-8") as handle:
                handle.write(filter_complex)
            script_path = Path(tmp_flt_name)
            cmd.extend(["-filter_complex_script", str(script_path)])
        else:
            cmd.extend(["-filter_complex", filter_complex])

        cmd.extend(
            [
                "-map",
                "[vout]",
                "-map",
                "0:a:0",
                "-c:v",
                "libx264",
                "-preset",
                PREVIEW_PRESET,
                "-crf",
                str(PREVIEW_CRF),
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(PREVIEW_FPS),
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-ar",
                str(TARGET_SAMPLE_RATE),
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                "-shortest",
                str(tmp_out),
            ]
        )
        return subprocess.run(cmd, capture_output=True, text=True, check=False)
    finally:
        if script_path is not None:
            script_path.unlink(missing_ok=True)


def _check_missing_local_assets(
    scenes: list[VisualSceneNode], assets_root: Path | None
) -> list[str]:
    if assets_root is None:
        return []
    root = Path(assets_root)
    missing: list[str] = []
    for scene in scenes:
        ref = (scene.asset_ref or "").strip()
        if not ref or ref.lower().startswith(_ALLOWED_URI_PREFIXES):
            continue
        candidate = root / Path(ref)
        if not candidate.is_file():
            missing.append(f"{scene.scene_id}: {candidate}")
    return missing


def build_dry_run_preview(
    visual_ir: VisualIR,
    master_audio_wav: Path | str,
    out_mp4: Path | str,
    assets_root: Path | None = None,
    ffmpeg_bin: str | None = None,
    *,
    strict_ci_refs: bool = True,
) -> dict[str, Any]:
    """Render fast 640x360@10fps audio-synced dry-run storyboard MP4 with CI asset guard."""
    if not visual_ir.scenes:
        raise DryRunPreviewError("VisualIR contains no scenes for dry-run preview")

    audio_path = Path(master_audio_wav)
    if not audio_path.is_file():
        raise DryRunPreviewError(f"Master audio WAV not found: {audio_path}")

    ci_violations = validate_ci_asset_refs(visual_ir)
    if strict_ci_refs and ci_violations:
        raise DryRunPreviewError(
            "CI-readiness asset_ref check failed ([INV-07]): "
            + "; ".join(ci_violations[:5])
        )

    missing_local_assets = _check_missing_local_assets(visual_ir.scenes, assets_root)
    ff_bin = ffmpeg_bin or _resolve_ffmpeg_only()
    durations = _compute_preview_durations(visual_ir)

    dest = Path(out_mp4)
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd_out, tmp_out_name = tempfile.mkstemp(
        prefix=f".{dest.stem}.", suffix=".mp4", dir=str(dest.parent)
    )
    os.close(fd_out)
    tmp_out = Path(tmp_out_name)

    drawtext_used = True
    try:
        flt_drawtext = _build_preview_filter_complex(
            visual_ir, durations, use_drawtext=True
        )
        proc = _run_preview_encode(ff_bin, flt_drawtext, audio_path, tmp_out)
        if proc.returncode != 0:
            drawtext_used = False
            flt_fallback = _build_preview_filter_complex(
                visual_ir, durations, use_drawtext=False
            )
            proc_fb = _run_preview_encode(ff_bin, flt_fallback, audio_path, tmp_out)
            if proc_fb.returncode != 0:
                tail = (proc_fb.stderr or proc_fb.stdout or "").strip()[-1200:]
                raise DryRunPreviewError(
                    f"FFmpeg dry-run preview failed (code {proc_fb.returncode}): {tail}"
                )
        os.replace(tmp_out, dest)
    except BaseException:
        tmp_out.unlink(missing_ok=True)
        raise

    return {
        "preview_mp4": str(dest),
        "width": PREVIEW_WIDTH,
        "height": PREVIEW_HEIGHT,
        "fps": PREVIEW_FPS,
        "scene_count": len(visual_ir.scenes),
        "expected_duration_sec": round(
            visual_ir.total_frames / float(visual_ir.config.fps or TARGET_FPS), 3
        ),
        "size_bytes": dest.stat().st_size,
        "drawtext_used": drawtext_used,
        "ci_asset_ref_violations": ci_violations,
        "missing_local_assets": missing_local_assets,
    }


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Track-B Stage 6 Low-Res (640x360 @ 10fps) Dry-Run Storyboard Preview MP4 Builder "
            "and CI Asset Ref Guard ([INV-07])"
        )
    )
    parser.add_argument(
        "--visual-ir",
        required=True,
        help="Path to VisualIR JSON (visual_ir.json).",
    )
    parser.add_argument(
        "--master-audio",
        required=True,
        help="Path to mastered 48kHz WAV (or audio track) to sync preview against.",
    )
    parser.add_argument(
        "--out-mp4",
        required=True,
        help="Output path for the 640x360@10fps preview MP4.",
    )
    parser.add_argument(
        "--assets-root",
        default=None,
        help="Optional workspace root directory to check local relative asset_ref files.",
    )
    parser.add_argument(
        "--allow-non-ci-refs",
        action="store_true",
        help="Allow non-portable asset_ref paths during local debugging instead of failing fast.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    visual_ir = VisualIR.model_validate_json(
        Path(args.visual_ir).read_text(encoding="utf-8")
    )
    assets_root = Path(args.assets_root) if args.assets_root else None
    result = build_dry_run_preview(
        visual_ir=visual_ir,
        master_audio_wav=Path(args.master_audio),
        out_mp4=Path(args.out_mp4),
        assets_root=assets_root,
        strict_ci_refs=not args.allow_non_ci_refs,
    )
    sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "DryRunPreviewError",
    "PREVIEW_CRF",
    "PREVIEW_FPS",
    "PREVIEW_HEIGHT",
    "PREVIEW_PRESET",
    "PREVIEW_WIDTH",
    "build_dry_run_preview",
    "main",
    "validate_ci_asset_refs",
]
