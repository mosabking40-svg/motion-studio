#!/usr/bin/env python3
"""
Athar Studio Phase 3 — Headless Blender 4.2 LTS Cycles CPU Hero Engine
(`engine/visual/blender_hero_engine.py`).

Manages:
  1. Portable Blender 4.2 LTS Linux x64 binary discovery, verified download
     (`.part` stream, `>= 120 MB` + HTML error stub rejection), safe tar extraction,
     immediate `.tar.xz` cleanup, and `--version` self-check.
  2. Executing up to `max_shots = 2` bespoke ray-traced 3D hero sequences per Short
     exclusively inside the CI `Render` job (ZERO impact on `<90s` `Stage Draft`!).
  3. Exact 2x Lanczos upscale (`540x960` -> `1080x1920 @ 30fps`) with crisp subtle
     unsharp masking via FFmpeg (`libx264 -crf 16 -preset medium -an`).
  4. Mandatory post-render luminance & contrast gate at 25%, 50%, 75% duration
     (`18.0 <= mean <= 145.0`, `std >= 12.0`).
  5. Fail-safe timeout / error / quality downgrade to `blender_3d.ready = False`
     so the episode seamlessly falls back to Phase 2 `DepthParallaxStage`!
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple
import urllib.request

import numpy as np

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

DEFAULT_BLENDER_CACHE_DIR = os.environ.get(
    "ATHAR_BLENDER_CACHE_DIR",
    os.path.expanduser("~/.cache/athar-blender-4.2"),
)
DEFAULT_BLENDER_URL = os.environ.get(
    "ATHAR_BLENDER_URL",
    "https://download.blender.org/release/Blender4.2/blender-4.2.0-linux-x64.tar.xz",
)
FALLBACK_BLENDER_URL = (
    "https://download.blender.org/release/Blender4.2/blender-4.2.3-linux-x64.tar.xz"
)
MIN_BLENDER_ARCHIVE_BYTES = 120 * 1024 * 1024  # 120 MB integrity floor
DOWNLOAD_TIMEOUT_SEC = 300.0
DOWNLOAD_CHUNK_BYTES = 1024 * 512

MIN_MEAN_LUMA = 18.0
MAX_MEAN_LUMA = 145.0
MIN_STD_LUMA = 12.0
SAMPLE_FRACTIONS: Tuple[float, ...] = (0.25, 0.50, 0.75)

MIN_DURATION_FRAMES = 44
MAX_DURATION_FRAMES = 78
HERO_RENDER_FPS = 24
HERO_FPS = 30
PARTIAL_RESCUE_MIN_RATIO = 0.70
PARTIAL_RESCUE_MIN_FRAMES = 36
DEFAULT_PER_SHOT_TIMEOUT_SEC = 420
DEFAULT_TOTAL_BUDGET_SEC = 840
HERO_UPSCALE_FILTER = "scale=1080:1920:flags=lanczos,unsharp=5:5:0.45:5:5:0.0"
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_PNG_IEND_TRAILER = b"IEND\xaeB`\x82"

RENDER_HERO_SCRIPT = _REPO_ROOT / "engine" / "visual" / "blender_scenes" / "render_hero.py"

BlenderRunnerFn = Callable[[str, Path, Path, float], Tuple[bool, Optional[str]]]
EncoderRunnerFn = Callable[[Path, Path, str, float], Tuple[bool, Optional[str]]]
QualityCheckerFn = Callable[[Path], Tuple[bool, Dict[str, float], Optional[str]]]


def _looks_like_html_bytes(header: bytes) -> bool:
    stripped = header.lstrip().lower()
    return (
        stripped.startswith(b"<html")
        or stripped.startswith(b"<!doctype")
        or stripped.startswith(b"<?xml")
    )


def parse_blender_version(version_output: str) -> Optional[Tuple[int, int]]:
    m = re.search(r"Blender\s+(\d+)\.(\d+)", str(version_output or ""))
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)))


def verify_blender_binary(binary_path: str | Path, *, min_version: Tuple[int, int] = (4, 0)) -> Tuple[bool, str]:
    bp = Path(binary_path)
    if not bp.is_file():
        return False, "missing"
    try:
        res = subprocess.run(
            [str(bp), "--version"],
            capture_output=True,
            text=True,
            timeout=20,
        )
    except Exception as exc:
        return False, f"exec_error:{type(exc).__name__}"
    if res.returncode != 0:
        return False, f"nonzero_exit:{res.returncode}"
    ver = parse_blender_version(res.stdout or res.stderr or "")
    if ver is None:
        return False, "unparseable_version"
    if ver < min_version:
        return False, f"version_too_old:{ver[0]}.{ver[1]}"
    return True, f"ok:{ver[0]}.{ver[1]}"


def is_valid_blender_archive(path: Path, *, min_bytes: int = MIN_BLENDER_ARCHIVE_BYTES) -> Tuple[bool, str]:
    """Validate downloaded Blender archive: exists, >= 120 MB, NOT an HTML/XML error stub."""
    if not path.is_file():
        return False, "missing"
    size = int(path.stat().st_size)
    if size < int(min_bytes):
        return False, f"too_small({size}B<{min_bytes}B)"
    try:
        with path.open("rb") as fh:
            head = fh.read(512)
        if _looks_like_html_bytes(head):
            return False, "html_stub"
    except Exception as exc:
        return False, f"read_error:{type(exc).__name__}"
    return True, "ok"


def _safe_extract_tar(archive_path: Path, dest_dir: Path) -> None:
    dest_resolved = dest_dir.resolve()
    with tarfile.open(archive_path, mode="r:*") as tf:
        for member in tf.getmembers():
            target = (dest_resolved / member.name).resolve()
            if not str(target).startswith(str(dest_resolved) + os.sep) and target != dest_resolved:
                raise ValueError(f"Unsafe tar member path rejected: {member.name}")
        tf.extractall(path=dest_resolved)


def _find_cached_blender_binary(cache_dir: Path) -> Optional[Path]:
    if not cache_dir.is_dir():
        return None
    for cand in sorted(cache_dir.glob("blender-*/blender"), reverse=True):
        if cand.is_file():
            return cand
    direct = cache_dir / "blender"
    if direct.is_file():
        return direct
    return None


def download_and_extract_blender(
    url: str,
    cache_dir: Path,
    *,
    min_bytes: int = MIN_BLENDER_ARCHIVE_BYTES,
    timeout_sec: float = DOWNLOAD_TIMEOUT_SEC,
    stream_opener: Optional[Callable[[str, float], Any]] = None,
) -> Tuple[Optional[Path], str]:
    """Stream-download Blender 4.2 LTS tarball to `.part`, verify integrity, extract, delete tarball."""
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    archive_path = cache_dir / "blender-4.2-download.tar.xz"
    part_path = cache_dir / "blender-4.2-download.tar.xz.part"
    for p in (part_path, archive_path):
        try:
            p.unlink(missing_ok=True)
        except Exception:
            pass

    clean_url = str(url or "").strip()
    if not clean_url:
        return None, "empty_url"

    def _default_opener(u: str, t: float) -> Any:
        req = urllib.request.Request(u, headers={"User-Agent": "AtharStudio-Blender3D/3.0"})
        return urllib.request.urlopen(req, timeout=t)

    opener = stream_opener or _default_opener
    try:
        resp = opener(clean_url, timeout_sec)
        total = 0
        first_checked = False
        with resp, part_path.open("wb") as out_fh:
            while True:
                chunk = resp.read(DOWNLOAD_CHUNK_BYTES)
                if not chunk:
                    break
                if not first_checked:
                    first_checked = True
                    if _looks_like_html_bytes(chunk[:512]):
                        raise ValueError("html_error_response")
                out_fh.write(chunk)
                total += len(chunk)

        if total < int(min_bytes):
            part_path.unlink(missing_ok=True)
            return None, f"download_too_small({total}B<{min_bytes}B)"

        valid, reason = is_valid_blender_archive(part_path, min_bytes=min_bytes)
        if not valid:
            part_path.unlink(missing_ok=True)
            return None, f"integrity_failed({reason})"

        os.replace(part_path, archive_path)
        _safe_extract_tar(archive_path, cache_dir)
        # Immediately remove ~330MB tarball to preserve CI disk & Actions cache space!
        archive_path.unlink(missing_ok=True)

        binary = _find_cached_blender_binary(cache_dir)
        if binary is None:
            return None, "binary_missing_after_extract"
        try:
            mode = binary.stat().st_mode
            binary.chmod(mode | stat.S_IXUSR | stat.S_IXGRP)
        except Exception:
            pass

        ok, ver_status = verify_blender_binary(binary)
        if not ok:
            return None, f"verify_failed({ver_status})"
        print(
            f"[blender-3d] Installed portable Blender ({ver_status}) -> {binary}",
            flush=True,
        )
        return binary, "downloaded"
    except Exception as exc:
        for p in (part_path, archive_path):
            try:
                p.unlink(missing_ok=True)
            except Exception:
                pass
        print(f"[blender-3d] Archive install failed from {clean_url}: {exc}", flush=True)
        return None, f"download_error:{type(exc).__name__}:{exc}"


def discover_blender_binary(
    cache_dir: Optional[str | Path] = None,
    *,
    auto_download: bool = True,
) -> Tuple[Optional[str], str]:
    """Strict 4-tier discovery: ATHAR_BLENDER_BIN -> cache -> system (>=4.0) -> download primary/fallback."""
    # 1) Explicit env override
    env_bin = os.environ.get("ATHAR_BLENDER_BIN", "").strip()
    if env_bin:
        ok, status = verify_blender_binary(env_bin)
        if ok:
            return env_bin, f"env_bin:{status}"
        print(f"[blender-3d] ATHAR_BLENDER_BIN invalid ({status}): {env_bin}", flush=True)

    # 2) Cached portable binary
    cdir = Path(cache_dir or DEFAULT_BLENDER_CACHE_DIR)
    cached = _find_cached_blender_binary(cdir)
    if cached is not None:
        ok, status = verify_blender_binary(cached)
        if ok:
            return str(cached), f"cached:{status}"
        print(f"[blender-3d] Cached blender invalid ({status}): {cached}", flush=True)

    # 3) System `blender` (>= 4.0)
    sys_bin = shutil.which("blender")
    if sys_bin:
        ok, status = verify_blender_binary(sys_bin)
        if ok:
            return sys_bin, f"system:{status}"
        print(f"[blender-3d] System blender skipped ({status}): {sys_bin}", flush=True)

    # 4) Verified Linux x64 portable download with fallback mirror
    if not auto_download:
        return None, "not_found_no_download"

    urls = [DEFAULT_BLENDER_URL]
    if FALLBACK_BLENDER_URL not in urls:
        urls.append(FALLBACK_BLENDER_URL)
    last_reason = "download_failed"
    for url in urls:
        installed, status = download_and_extract_blender(url, cdir)
        if installed is not None:
            return str(installed), status
        last_reason = status
    return None, last_reason


def find_ffmpeg_binary() -> str:
    env_ff = os.environ.get("FFMPEG_BIN", "").strip()
    if env_ff and Path(env_ff).is_file():
        return env_ff
    found = shutil.which("ffmpeg")
    if found:
        return found
    for rel in (
        "node_modules/ffmpeg-static/ffmpeg",
        "node_modules/ffmpeg-static/ffmpeg.exe",
    ):
        cand = _REPO_ROOT / rel
        if cand.is_file():
            return str(cand)
    return "ffmpeg"


def _is_intact_png(path: Path) -> bool:
    """Verify a rendered PNG is non-zero, carries valid PNG header + IEND trailer, and passes Pillow verify()."""
    try:
        if not path.is_file() or path.stat().st_size <= 64:
            return False
        with path.open("rb") as fh:
            head = fh.read(8)
            if head != _PNG_SIGNATURE:
                return False
            fh.seek(max(0, path.stat().st_size - 16))
            tail = fh.read(16)
            if _PNG_IEND_TRAILER not in tail:
                return False
        from PIL import Image

        with Image.open(path) as im:
            im.verify()
        return True
    except Exception:
        return False


def purge_corrupt_trailing_pngs(frames_dir: Path) -> List[Path]:
    """Delete any truncated/corrupt trailing PNGs written mid-kill and return contiguous intact frames."""
    pngs = sorted(frames_dir.glob("frame_*.png"))
    if not pngs:
        return []

    # Check backward from end and remove truncated/corrupt trailing frames
    idx = len(pngs) - 1
    while idx >= 0:
        cand = pngs[idx]
        if _is_intact_png(cand):
            break
        print(f"[blender-3d] Purged corrupt/truncated PNG frame: {cand.name}", flush=True)
        try:
            cand.unlink(missing_ok=True)
        except Exception:
            pass
        idx -= 1

    remaining = pngs[: idx + 1]
    # Guarantee contiguous frame_0001..frame_NNNN sequence for FFmpeg -start_number 1
    contiguous: List[Path] = []
    for expected_num, fp in enumerate(remaining, start=1):
        expected_name = f"frame_{expected_num:04d}.png"
        if fp.name != expected_name or not _is_intact_png(fp):
            if not _is_intact_png(fp):
                print(f"[blender-3d] Purged corrupt PNG frame: {fp.name}", flush=True)
                try:
                    fp.unlink(missing_ok=True)
                except Exception:
                    pass
            break
        contiguous.append(fp)
    return contiguous


def build_ffmpeg_encode_command(
    frames_dir: Path,
    output_mp4: Path,
    ffmpeg_bin: str,
    *,
    actual_frames: int,
    target_duration_sec: Optional[float] = None,
    render_fps: int = HERO_RENDER_FPS,
    output_fps: int = HERO_FPS,
) -> List[str]:
    """Build FFmpeg command mapping `actual_frames @ render_fps` cleanly to exact `target_duration_sec @ output_fps`."""
    pattern = str(frames_dir / "frame_%04d.png")
    vf_parts: List[str] = []
    if target_duration_sec is not None and float(target_duration_sec) > 0.0 and actual_frames > 0:
        src_dur = float(actual_frames) / float(max(1, render_fps))
        pts_scale = float(target_duration_sec) / max(1e-4, src_dur)
        vf_parts.append(f"setpts=({pts_scale:.6f})*PTS")
    vf_parts.append(f"fps={int(output_fps)}")
    vf_parts.append(HERO_UPSCALE_FILTER)
    vf_str = ",".join(vf_parts)

    cmd = [
        ffmpeg_bin,
        "-y",
        "-framerate",
        str(int(render_fps)),
        "-start_number",
        "1",
        "-i",
        pattern,
        "-vf",
        vf_str,
        "-r",
        str(int(output_fps)),
    ]
    if target_duration_sec is not None and float(target_duration_sec) > 0.0:
        cmd.extend(["-t", f"{float(target_duration_sec):.3f}"])
    cmd.extend([
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        "-crf",
        "16",
        "-preset",
        "medium",
        "-movflags",
        "+faststart",
        "-an",
        str(output_mp4),
    ])
    return cmd


def encode_png_sequence_to_mp4(
    frames_dir: Path,
    output_mp4: Path,
    ffmpeg_bin: str,
    timeout_sec: float = 120.0,
    *,
    target_duration_sec: Optional[float] = None,
    render_fps: int = HERO_RENDER_FPS,
) -> Tuple[bool, Optional[str]]:
    """Verify intact PNGs, purge corrupt trailing writes, and sync exact `beat_duration_sec` -> `1080x1920 @ 30fps`."""
    valid_pngs = purge_corrupt_trailing_pngs(frames_dir)
    if len(valid_pngs) < 2:
        return False, f"insufficient_valid_frames({len(valid_pngs)})"

    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    tmp_mp4 = output_mp4.with_suffix(".tmp.mp4")
    tmp_mp4.unlink(missing_ok=True)
    cmd = build_ffmpeg_encode_command(
        frames_dir,
        tmp_mp4,
        ffmpeg_bin,
        actual_frames=len(valid_pngs),
        target_duration_sec=target_duration_sec,
        render_fps=render_fps,
        output_fps=HERO_FPS,
    )
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=max(10.0, float(timeout_sec)))
    except subprocess.TimeoutExpired:
        tmp_mp4.unlink(missing_ok=True)
        return False, "ffmpeg_timeout"
    except Exception as exc:
        tmp_mp4.unlink(missing_ok=True)
        return False, f"ffmpeg_error:{type(exc).__name__}"

    if res.returncode != 0 or not tmp_mp4.is_file() or tmp_mp4.stat().st_size <= 2048:
        tail = (res.stderr or res.stdout or "").strip()[-260:]
        tmp_mp4.unlink(missing_ok=True)
        return False, f"ffmpeg_exit:{res.returncode}:{tail}"

    os.replace(tmp_mp4, output_mp4)
    return True, None


def evaluate_video_quality(mp4_path: Path) -> Tuple[bool, Dict[str, float], Optional[str]]:
    """Sample frames at 25%, 50%, 75% duration and verify dark-luxury luminance & contrast bounds."""
    if not mp4_path.is_file() or mp4_path.stat().st_size <= 2048:
        return False, {}, "missing_or_tiny_mp4"
    try:
        from engine.media.asset_guard import inspect_video_sampled_frames

        v_stats, v_err = inspect_video_sampled_frames(mp4_path, sample_fractions=SAMPLE_FRACTIONS)
        if v_stats is not None:
            mean_l = float(v_stats.get("mean_luminance") or 0.0)
            std_l = float(v_stats.get("std_dev") or 0.0)
            metrics = {"mean_luminance": round(mean_l, 2), "std_dev": round(std_l, 2)}
            if mean_l < MIN_MEAN_LUMA:
                return False, metrics, f"too_dark(mean={mean_l:.1f}<{MIN_MEAN_LUMA:.1f})"
            if mean_l > MAX_MEAN_LUMA:
                return False, metrics, f"overexposed(mean={mean_l:.1f}>{MAX_MEAN_LUMA:.1f})"
            if std_l < MIN_STD_LUMA:
                return False, metrics, f"low_contrast(std={std_l:.1f}<{MIN_STD_LUMA:.1f})"
            return True, metrics, None
        if v_err:
            return False, {}, f"video_inspect_error:{v_err}"
    except Exception:
        pass

    # Pure FFmpeg single-frame probe fallback when OpenCV is absent
    try:
        ffmpeg_bin = find_ffmpeg_binary()
        res = subprocess.run(
            [
                ffmpeg_bin,
                "-v",
                "error",
                "-i",
                str(mp4_path),
                "-vf",
                "fps=1,scale=160:284",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-",
            ],
            capture_output=True,
            timeout=20,
        )
        frame_bytes = 160 * 284 * 3
        if res.returncode != 0 or len(res.stdout) < frame_bytes:
            return False, {}, "ffmpeg_probe_failed"
        n_frames = len(res.stdout) // frame_bytes
        idxs = sorted({min(n_frames - 1, max(0, int(round(f * (n_frames - 1))))) for f in SAMPLE_FRACTIONS})
        means: List[float] = []
        stds: List[float] = []
        for fi in idxs:
            chunk = res.stdout[fi * frame_bytes : (fi + 1) * frame_bytes]
            arr = np.frombuffer(chunk, dtype=np.uint8).reshape((284, 160, 3)).astype(np.float32)
            luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
            means.append(float(luma.mean()))
            stds.append(float(luma.std()))
        mean_l = float(np.min(means)) if min(means) < MIN_MEAN_LUMA else float(np.mean(means))
        std_l = float(np.min(stds))
        metrics = {"mean_luminance": round(mean_l, 2), "std_dev": round(std_l, 2)}
        if mean_l < MIN_MEAN_LUMA:
            return False, metrics, f"too_dark(mean={mean_l:.1f}<{MIN_MEAN_LUMA:.1f})"
        if mean_l > MAX_MEAN_LUMA:
            return False, metrics, f"overexposed(mean={mean_l:.1f}>{MAX_MEAN_LUMA:.1f})"
        if std_l < MIN_STD_LUMA:
            return False, metrics, f"low_contrast(std={std_l:.1f}<{MIN_STD_LUMA:.1f})"
        return True, metrics, None
    except Exception as exc:
        return False, {}, f"probe_exc:{type(exc).__name__}"


def _default_blender_runner(
    blender_bin: str,
    spec_path: Path,
    _frames_dir: Path,
    timeout_sec: float,
) -> Tuple[bool, Optional[str]]:
    cmd = [
        blender_bin,
        "--background",
        "--factory-startup",
        "--python",
        str(RENDER_HERO_SCRIPT),
        "--",
        "--spec",
        str(spec_path),
    ]
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=max(5.0, float(timeout_sec)),
        )
    except subprocess.TimeoutExpired:
        return False, f"timeout({int(timeout_sec)}s)"
    except Exception as exc:
        return False, f"exec_error:{type(exc).__name__}:{exc}"

    if res.returncode != 0:
        tail = (res.stderr or res.stdout or "").strip()[-320:]
        return False, f"blender_exit:{res.returncode}:{tail}"
    return True, None


def _atomic_write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _normalize_public_rel(path: Path, public_dir: Path, slug: str) -> str:
    try:
        return path.resolve().relative_to(public_dir.resolve()).as_posix()
    except Exception:
        return f"assets/{slug}/{path.name}"


def process_episode_blender_heroes(
    remotion_props_path: str | Path,
    assets_dir: str | Path,
    slug: str,
    *,
    is_short: bool = True,
    max_shots: int = 2,
    per_shot_timeout_sec: int = DEFAULT_PER_SHOT_TIMEOUT_SEC,
    total_budget_sec: int = DEFAULT_TOTAL_BUDGET_SEC,
    cache_dir: Optional[str | Path] = None,
    auto_download: bool = True,
    blender_bin: Optional[str] = None,
    ffmpeg_bin: Optional[str] = None,
    blender_runner: Optional[BlenderRunnerFn] = None,
    encoder_runner: Optional[EncoderRunnerFn] = None,
    quality_checker: Optional[QualityCheckerFn] = None,
    script_path: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Render up to `max_shots` enabled `blender_3d` scenes into `1080x1920 @ 30fps` MP4 clips.

    Honest budget accounting: `total_budget_sec` timer starts AFTER `ensure_blender_binary()`
    so one-time portable Blender download/cache extraction NEVER steals time from rendering.
    Fail-safe guarantee: corrupt trailing PNGs are purged before encode, `>= 70%` intact frames
    (`>= 36` verified PNGs) are rescued via `setpts` to exact `beat_duration_sec`, and any
    failure falls back cleanly to Phase 2 `DepthParallaxStage`.
    """
    props_p = Path(remotion_props_path)
    pub_dir = Path(assets_dir)
    out_dir = pub_dir / "assets" / slug
    out_dir.mkdir(parents=True, exist_ok=True)

    rendered = 0
    reused = 0
    rescued = 0
    fallback = 0
    details: List[Dict[str, Any]] = []

    if not props_p.is_file():
        print(f"[blender-3d] WARN: props file missing ({props_p}); skipping.", flush=True)
        return {"rendered": 0, "reused": 0, "rescued": 0, "fallback": 0, "total_elapsed": 0.0, "details": details}

    props = json.loads(props_p.read_text(encoding="utf-8"))
    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []

    if not is_short or os.environ.get("ATHAR_ENABLE_BLENDER_3D", "1") == "0" or max_shots <= 0:
        print(
            "[blender-3d] Summary: rendered=0 reused=0 rescued=0 fallback=0 total_elapsed=0.00s (disabled/non-short)",
            flush=True,
        )
        return {"rendered": 0, "reused": 0, "rescued": 0, "fallback": 0, "total_elapsed": 0.0, "details": details}

    candidates = [
        sc
        for sc in scenes
        if isinstance(sc, dict)
        and isinstance(sc.get("blender_3d"), dict)
        and sc["blender_3d"].get("enabled") is True
    ][: max(0, int(max_shots))]

    if not candidates:
        print(
            "[blender-3d] Summary: rendered=0 reused=0 rescued=0 fallback=0 total_elapsed=0.00s (no enabled shots)",
            flush=True,
        )
        return {"rendered": 0, "reused": 0, "rescued": 0, "fallback": 0, "total_elapsed": 0.0, "details": details}

    active_blender_runner = blender_runner or _default_blender_runner
    active_encoder = encoder_runner or encode_png_sequence_to_mp4
    active_qc = quality_checker or evaluate_video_quality
    resolved_ffmpeg = ffmpeg_bin or find_ffmpeg_binary()
    resolved_blender: Optional[str] = blender_bin
    blender_discovery_reason = "injected" if blender_bin else ""

    # Discover/install portable Blender BEFORE starting the render budget clock!
    needs_render = any(not (out_dir / f"{str(c.get('id') or 'Scene')}_blender3d.mp4").is_file() for c in candidates)
    install_elapsed = 0.0
    if needs_render and resolved_blender is None:
        t_inst = time.monotonic()
        resolved_blender, blender_discovery_reason = discover_blender_binary(
            cache_dir=cache_dir,
            auto_download=auto_download,
        )
        install_elapsed = round(time.monotonic() - t_inst, 2)
        if install_elapsed >= 0.1:
            print(
                f"[blender-3d] Binary ready ({blender_discovery_reason}) in {install_elapsed:.2f}s (excluded from render budget={total_budget_sec}s)",
                flush=True,
            )

    # Start total_budget_sec strictly AFTER ensure_blender_binary() finishes!
    t0 = time.monotonic()

    timings_scenes = (props.get("timings") or {}).get("scenes") if isinstance(props.get("timings"), dict) else None
    timing_dur_by_id: Dict[str, float] = {}
    if isinstance(timings_scenes, list):
        fps_meta = float((props.get("timings") or {}).get("fps") or props.get("fps") or HERO_FPS)
        for ts in timings_scenes:
            if isinstance(ts, dict) and ts.get("sceneId") and isinstance(ts.get("durationFrames"), (int, float)):
                timing_dur_by_id[str(ts["sceneId"])] = round(float(ts["durationFrames"]) / max(1.0, fps_meta), 3)

    for sc in candidates:
        sid = str(sc.get("id") or "Scene")
        b3 = sc["blender_3d"]
        mp4_path = out_dir / f"{sid}_blender3d.mp4"
        rel_url = _normalize_public_rel(mp4_path, pub_dir, slug)

        # Reuse valid existing render cleanly
        if mp4_path.is_file():
            qc_ok, qc_metrics, qc_err = active_qc(mp4_path)
            if qc_ok:
                b3["ready"] = True
                b3["video_url"] = rel_url
                reused += 1
                details.append({"scene_id": sid, "status": "reused", "video_url": rel_url, "metrics": qc_metrics})
                continue
            print(f"[blender-3d] Removing invalid cached clip {mp4_path.name}: {qc_err}", flush=True)
            mp4_path.unlink(missing_ok=True)

        # Check remaining episode render budget (pure render time)
        elapsed_so_far = time.monotonic() - t0
        remaining = float(total_budget_sec) - elapsed_so_far
        if remaining < 20.0:
            b3["ready"] = False
            b3["video_url"] = None
            b3["fallback_reason"] = "total_budget_exhausted"
            fallback += 1
            print(f"[blender-3d] FALLBACK scene={sid} reason=total_budget_exhausted", flush=True)
            details.append({"scene_id": sid, "status": "fallback", "reason": "total_budget_exhausted"})
            continue

        # Fallback cleanly if binary unavailable (e.g. discovery failed or cached clip became invalid)
        if resolved_blender is None:
            resolved_blender, blender_discovery_reason = discover_blender_binary(
                cache_dir=cache_dir,
                auto_download=auto_download,
            )
            # Re-anchor budget clock so late binary install does not steal render time
            t0 = time.monotonic() - elapsed_so_far
        if not resolved_blender:
            b3["ready"] = False
            b3["video_url"] = None
            b3["fallback_reason"] = f"blender_unavailable:{blender_discovery_reason}"
            fallback += 1
            print(
                f"[blender-3d] FALLBACK scene={sid} reason=blender_unavailable:{blender_discovery_reason}",
                flush=True,
            )
            details.append({"scene_id": sid, "status": "fallback", "reason": b3["fallback_reason"]})
            continue

        raw_beat_dur = (
            float(b3["beat_duration_sec"])
            if isinstance(b3.get("beat_duration_sec"), (int, float)) and float(b3["beat_duration_sec"]) > 0.2
            else timing_dur_by_id.get(sid)
            or float(sc.get("estimatedDurationSec") or 2.5)
        )
        beat_duration_sec = round(max(1.0, raw_beat_dur), 3)
        dur_frames = max(MIN_DURATION_FRAMES, min(MAX_DURATION_FRAMES, int(round(beat_duration_sec * HERO_RENDER_FPS))))
        b3["beat_duration_sec"] = beat_duration_sec
        b3["duration_frames"] = dur_frames
        shot_timeout = min(float(per_shot_timeout_sec), remaining)
        arch_name = str(b3.get("archetype") or "obsidian_hourglass")

        with tempfile.TemporaryDirectory(prefix=f"athar-blender-{sid}-") as tmp_dir_str:
            tmp_dir = Path(tmp_dir_str)
            frames_dir = tmp_dir / "frames"
            frames_dir.mkdir(parents=True, exist_ok=True)
            spec_path = tmp_dir / "spec.json"
            spec_payload = {
                "scene_id": sid,
                "archetype": arch_name,
                "seed": int(b3.get("seed") or 42),
                "accent_palette": str(b3.get("accent_palette") or "obsidian_gold"),
                "hero_metric": b3.get("hero_metric"),
                "camera_style": str(b3.get("camera_style") or "crane_orbit"),
                "duration_frames": dur_frames,
                "beat_duration_sec": beat_duration_sec,
                "output_dir": str(frames_dir),
            }
            spec_path.write_text(json.dumps(spec_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

            t_shot = time.monotonic()
            try:
                ok_b, err_b = active_blender_runner(resolved_blender, spec_path, frames_dir, shot_timeout)
            except subprocess.TimeoutExpired:
                ok_b, err_b = False, f"timeout({int(shot_timeout)}s)"
            except Exception as exc:
                ok_b, err_b = False, f"exception:{type(exc).__name__}:{exc}"
            shot_elapsed = round(time.monotonic() - t_shot, 2)

            # Corrupt-PNG-safe validation & partial-write purge BEFORE encoding or fallback decision
            valid_pngs = purge_corrupt_trailing_pngs(frames_dir)
            n_valid = len(valid_pngs)
            spf = (shot_elapsed / n_valid) if n_valid > 0 else 0.0
            print(
                f"[blender-3d] scene={sid} archetype={arch_name} frames={n_valid}/{dur_frames} "
                f"elapsed={shot_elapsed:.2f}s ({spf:.2f}s/frame)",
                flush=True,
            )

            rescue_min = max(
                PARTIAL_RESCUE_MIN_FRAMES,
                int(math.ceil(dur_frames * PARTIAL_RESCUE_MIN_RATIO)),
            )
            was_rescued = False
            if not ok_b:
                if n_valid >= rescue_min:
                    was_rescued = True
                    print(
                        f"[blender-3d] RESCUE scene={sid} intact_frames={n_valid}/{dur_frames} "
                        f"(>={rescue_min}) after {err_b}; duration-syncing to {beat_duration_sec:.3f}s",
                        flush=True,
                    )
                else:
                    b3["ready"] = False
                    b3["video_url"] = None
                    b3["fallback_reason"] = str(err_b or "render_failed")
                    fallback += 1
                    print(f"[blender-3d] FALLBACK scene={sid} reason={b3['fallback_reason']}", flush=True)
                    details.append(
                        {
                            "scene_id": sid,
                            "status": "fallback",
                            "reason": b3["fallback_reason"],
                            "frames_rendered": n_valid,
                            "frames_target": dur_frames,
                            "elapsed_sec": shot_elapsed,
                        }
                    )
                    continue

            if n_valid < 2:
                b3["ready"] = False
                b3["video_url"] = None
                b3["fallback_reason"] = f"insufficient_frames({n_valid})"
                fallback += 1
                print(f"[blender-3d] FALLBACK scene={sid} reason={b3['fallback_reason']}", flush=True)
                details.append({"scene_id": sid, "status": "fallback", "reason": b3["fallback_reason"]})
                continue

            if active_encoder is encode_png_sequence_to_mp4:
                ok_enc, err_enc = encode_png_sequence_to_mp4(
                    frames_dir,
                    mp4_path,
                    resolved_ffmpeg,
                    120.0,
                    target_duration_sec=beat_duration_sec,
                    render_fps=HERO_RENDER_FPS,
                )
            else:
                ok_enc, err_enc = active_encoder(frames_dir, mp4_path, resolved_ffmpeg, 120.0)
            if not ok_enc:
                b3["ready"] = False
                b3["video_url"] = None
                b3["fallback_reason"] = str(err_enc or "encode_failed")
                fallback += 1
                mp4_path.unlink(missing_ok=True)
                print(f"[blender-3d] FALLBACK scene={sid} reason={b3['fallback_reason']}", flush=True)
                details.append({"scene_id": sid, "status": "fallback", "reason": b3["fallback_reason"]})
                continue

            qc_ok, qc_metrics, qc_err = active_qc(mp4_path)
            if not qc_ok:
                b3["ready"] = False
                b3["video_url"] = None
                b3["fallback_reason"] = str(qc_err or "quality_gate_failed")
                fallback += 1
                mp4_path.unlink(missing_ok=True)
                print(f"[blender-3d] FALLBACK scene={sid} reason={b3['fallback_reason']}", flush=True)
                details.append({"scene_id": sid, "status": "fallback", "reason": b3["fallback_reason"], "metrics": qc_metrics})
                continue

            b3["ready"] = True
            b3["video_url"] = rel_url
            b3["rendered_frames"] = n_valid
            b3["rescued"] = was_rescued
            b3.pop("fallback_reason", None)
            if was_rescued:
                rescued += 1
            rendered += 1
            details.append(
                {
                    "scene_id": sid,
                    "status": "rescued" if was_rescued else "rendered",
                    "video_url": rel_url,
                    "frames_rendered": n_valid,
                    "frames_target": dur_frames,
                    "elapsed_sec": shot_elapsed,
                    "sec_per_frame": round(spf, 3),
                    "metrics": qc_metrics,
                }
            )
            print(
                f"[blender-3d] PASS scene={sid} archetype={arch_name} "
                f"frames={n_valid}/{dur_frames} rescued={was_rescued} "
                f"beat_dur={beat_duration_sec:.3f}s metrics={qc_metrics} -> {rel_url}",
                flush=True,
            )

    # Persist updated props & optional script atomically
    props["script"] = script
    _atomic_write_json(props_p, props)
    if script_path is not None:
        sp = Path(script_path)
        if sp.is_file():
            _atomic_write_json(sp, script)

    total_elapsed = round(time.monotonic() - t0, 2)
    print(
        f"[blender-3d] Summary: rendered={rendered} reused={reused} rescued={rescued} "
        f"fallback={fallback} install_elapsed={install_elapsed:.2f}s render_elapsed={total_elapsed:.2f}s",
        flush=True,
    )
    return {
        "rendered": rendered,
        "reused": reused,
        "rescued": rescued,
        "fallback": fallback,
        "install_elapsed": install_elapsed,
        "total_elapsed": total_elapsed,
        "details": details,
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Athar Studio Phase 3 Blender 4.2 LTS Cycles CPU Hero Engine")
    parser.add_argument("--props", required=True, help="Path to Remotion props JSON")
    parser.add_argument("--assets-dir", default="public", help="Remotion public/ root directory")
    parser.add_argument("--slug", required=True, help="Episode slug")
    parser.add_argument("--script", default="", help="Optional script.json path to sync")
    parser.add_argument("--max-shots", type=int, default=2, help="Maximum hero 3D shots per Short")
    parser.add_argument("--per-shot-timeout", type=int, default=DEFAULT_PER_SHOT_TIMEOUT_SEC, help="Per-shot render timeout (seconds)")
    parser.add_argument("--total-budget", type=int, default=DEFAULT_TOTAL_BUDGET_SEC, help="Total episode 3D render budget (seconds)")
    parser.add_argument("--cache-dir", default="", help="Override portable Blender cache directory")
    parser.add_argument("--no-download", action="store_true", help="Do not download Blender if missing")
    parser.add_argument("--report-json", default="", help="Optional summary JSON report output path")
    args = parser.parse_args(argv)

    summary = process_episode_blender_heroes(
        args.props,
        args.assets_dir,
        args.slug,
        is_short=True,
        max_shots=args.max_shots,
        per_shot_timeout_sec=args.per_shot_timeout,
        total_budget_sec=args.total_budget,
        cache_dir=(args.cache_dir or None),
        auto_download=not args.no_download,
        script_path=(args.script or None),
    )
    if args.report_json:
        _atomic_write_json(Path(args.report_json), summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
