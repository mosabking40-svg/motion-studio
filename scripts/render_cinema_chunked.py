#!/usr/bin/env python3
"""
Athar Studio OOM-Proof Cinema-CPU Chunked Renderer (`scripts/render_cinema_chunked.py`).

Designed for unlimited-minutes Public GitHub Actions runners (targeting 20-45 min per Short):
1. Pre-bundles the Remotion project ONCE (`/tmp/remotion-bundle`) for zero rebuild overhead.
2. Exports the full mixed `AudioRig` track ONCE to uncompressed WAV (`--codec=wav`) so
   FFmpeg muxing stays 100% click-free and frame-locked (automatic fallback to per-chunk
   PCM-16 `.mkv` audio if audio-only export fails in any environment).
3. Renders video sequentially in isolated fresh-process chunks of `150 frames` (5s @ 30fps)
   with `--concurrency=2 --crf=16 --pixel-format=yuv420p` (zero RAM creep / zero OOM) and
   automatic retry-once per chunk on transient Chromium crash.
4. Concatenates all chunks losslessly via FFmpeg concat demuxer (`-c copy`).
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

DEFAULT_COMPOSITION = "AtharFactoryVideo"
DEFAULT_CHUNK_FRAMES = 150
DEFAULT_MOTION_BLUR_SAMPLES = 6
DEFAULT_CONCURRENCY = 2
DEFAULT_CRF = 16
DEFAULT_FPS = 30
DEFAULT_BUNDLE_DIR = "/tmp/remotion-bundle"
DEFAULT_CHUNKS_DIR = "/tmp/chunks"
DEFAULT_AUDIO_OUT = "/tmp/cinema_audio.wav"
DEFAULT_RAW_VIDEO_OUT = "/tmp/cinema_raw_video.mp4"
DEFAULT_AUDIO_TIMEOUT_SEC = 600
DEFAULT_CHUNK_TIMEOUT_SEC = 1800

CommandRunnerFn = Callable[[Sequence[str], int], subprocess.CompletedProcess[str]]


def compute_chunk_ranges(
    total_frames: int,
    chunk_size: int = DEFAULT_CHUNK_FRAMES,
) -> List[Tuple[int, int, int]]:
    """
    Split `[0 .. total_frames - 1]` into contiguous, non-overlapping inclusive ranges.
    Returns `[(chunk_index, start_frame, end_frame), ...]`.

    Example: `compute_chunk_ranges(915, 150)` ->
        `[(0, 0, 149), (1, 150, 299), ..., (5, 750, 899), (6, 900, 914)]`
    """
    total = int(total_frames)
    size = int(chunk_size)
    if total < 1:
        raise ValueError(f"total_frames must be >= 1, got {total_frames}")
    if size < 1:
        raise ValueError(f"chunk_size must be >= 1, got {chunk_size}")

    ranges: List[Tuple[int, int, int]] = []
    start = 0
    idx = 0
    while start < total:
        end = min(total - 1, start + size - 1)
        ranges.append((idx, start, end))
        start = end + 1
        idx += 1
    return ranges


def _resolve_npx_bin() -> str:
    return shutil.which("npx.cmd" if os.name == "nt" else "npx") or shutil.which("npx") or "npx"


def _resolve_ffmpeg_bin() -> str:
    env_bin = os.environ.get("FFMPEG_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    w = shutil.which("ffmpeg")
    if w:
        return w
    static_cand = Path("node_modules") / "ffmpeg-static" / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    if static_cand.is_file():
        return str(static_cand)
    return "ffmpeg"


def _default_run_cmd(cmd: Sequence[str], timeout_sec: int = 900) -> subprocess.CompletedProcess[str]:
    eff_timeout = max(10, int(timeout_sec))
    cmd_list = list(cmd)
    try:
        return subprocess.run(
            cmd_list,
            capture_output=True,
            text=True,
            timeout=eff_timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        stdout = (
            exc.stdout.decode("utf-8", errors="replace")
            if isinstance(exc.stdout, (bytes, bytearray))
            else (exc.stdout or "")
        )
        stderr = (
            exc.stderr.decode("utf-8", errors="replace")
            if isinstance(exc.stderr, (bytes, bytearray))
            else (exc.stderr or "")
        )
        note = f"Command timed out after {eff_timeout}s"
        merged_stderr = f"{stderr.rstrip()}\n{note}".strip() if stderr else note
        return subprocess.CompletedProcess(
            args=cmd_list,
            returncode=124,
            stdout=stdout,
            stderr=merged_stderr,
        )


def compute_tail_hold_frames(fps: int) -> int:
    """Matches `UniversalVideo.tsx`: 6f (0.20s) @ 30fps, 15f @ 60fps."""
    return max(1, int(round(0.2 * fps))) if fps <= 35 else 15


def infer_total_frames_from_props(props: Dict[str, Any], default_fps: int = DEFAULT_FPS) -> Tuple[int, int]:
    """Compute `(total_frames, fps)` strictly from props metadata as fallback to CLI probing."""
    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    timings = props.get("timings") if isinstance(props.get("timings"), dict) else {}
    platform = str(props.get("platform") or script.get("platform") or "tiktok").strip().lower()
    is_youtube = platform == "youtube"

    raw_fps = props.get("fps") or script.get("fps") or timings.get("fps")
    try:
        fps = int(raw_fps) if int(raw_fps) in (30, 60) else (30 if is_youtube else default_fps)
    except Exception:
        fps = 30 if is_youtube else default_fps

    explicit_locked = props.get("lockedTotalFrames") or script.get("lockedTotalFrames")
    if isinstance(explicit_locked, (int, float)) and explicit_locked > 0:
        return int(math.ceil(float(explicit_locked))), fps

    raw_total = timings.get("totalFrames")
    src_fps = max(1.0, float(timings.get("fps") or fps))
    scaled_total = int(math.ceil((float(raw_total) / src_fps) * fps)) if isinstance(raw_total, (int, float)) and raw_total > 0 else 0

    audio_sec = props.get("probedAudioDurationSec") or script.get("probedAudioDurationSec")
    if not (isinstance(audio_sec, (int, float)) and audio_sec > 0):
        audio_ms = timings.get("audioDurationMs")
        if isinstance(audio_ms, (int, float)) and audio_ms > 0:
            audio_sec = float(audio_ms) / 1000.0

    tail_hold = compute_tail_hold_frames(fps)
    if isinstance(audio_sec, (int, float)) and audio_sec > 0:
        audio_frames = int(math.ceil(float(audio_sec) * fps))
        if is_youtube:
            return max(1, int(math.ceil((float(audio_sec) + 2.5) * fps))), fps
        return max(scaled_total + tail_hold if scaled_total else 0, audio_frames + tail_hold), fps

    if scaled_total > 0:
        return scaled_total if is_youtube else scaled_total + tail_hold, fps

    est_sec = sum(
        max(0.5, float(sc.get("estimatedDurationSec") or 4.0))
        for sc in (script.get("scenes") or [])
        if isinstance(sc, dict)
    )
    est_frames = max(fps * 2, int(math.ceil(max(2.0, est_sec) * fps)))
    return est_frames if is_youtube else est_frames + tail_hold, fps


def prepare_cinema_props(
    props_path: Path,
    out_props_path: Path,
    *,
    motion_blur_samples: int = DEFAULT_MOTION_BLUR_SAMPLES,
    force_fps: int = DEFAULT_FPS,
    audio_only_export: bool = False,
) -> Tuple[Dict[str, Any], int, int]:
    """
    Write effective cinema props JSON injecting `cinema_motion_blur_samples`,
    `audio_only_export`, and clean target FPS without mutating the caller's original
    draft props file.
    """
    props = json.loads(props_path.read_text(encoding="utf-8"))
    if not isinstance(props, dict):
        raise ValueError(f"Props file must contain a JSON object: {props_path}")

    script = props.get("script") if isinstance(props.get("script"), dict) else {}
    platform = str(props.get("platform") or script.get("platform") or "tiktok").strip().lower()
    is_youtube = platform == "youtube"
    safe_samples = 1 if (is_youtube or audio_only_export) else max(1, min(12, int(motion_blur_samples)))

    effective = json.loads(json.dumps(props))
    effective["cinema_motion_blur_samples"] = safe_samples
    effective["audio_only_export"] = bool(audio_only_export)
    if not is_youtube and force_fps in (30, 60):
        effective["fps"] = int(force_fps)
        if isinstance(effective.get("script"), dict):
            effective["script"]["fps"] = int(force_fps)

    out_props_path.parent.mkdir(parents=True, exist_ok=True)
    out_props_path.write_text(json.dumps(effective, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    total_frames, fps = infer_total_frames_from_props(effective, default_fps=force_fps)
    return effective, total_frames, fps


def probe_composition_frames(
    bundle_dir: Path,
    composition_id: str,
    effective_props_path: Path,
    *,
    npx_bin: str,
    runner: CommandRunnerFn,
    timeout_sec: int = 120,
) -> Optional[Tuple[int, int]]:
    """
    Query Remotion `compositions` against the single pre-bundle to obtain the EXACT
    `calculateMetadata` `(durationInFrames, fps)` before slicing chunks.
    """
    cmd = [
        npx_bin,
        "remotion",
        "compositions",
        str(bundle_dir),
        f"--props={effective_props_path}",
    ]
    try:
        res = runner(cmd, timeout_sec)
        if res.returncode != 0:
            return None
        output = f"{res.stdout}\n{res.stderr}"
        # Matches typical Remotion CLI line: "AtharFactoryVideo    30    1080x1920    906 (30.20 sec)"
        pattern = re.compile(
            rf"\b{re.escape(composition_id)}\b\s+(\d+(?:\.\d+)?)\s+\d+x\d+\s+(\d+)\s+\("
        )
        m = pattern.search(output)
        if m:
            fps = max(1, int(round(float(m.group(1)))))
            frames = max(1, int(m.group(2)))
            return frames, fps
    except Exception:
        return None
    return None


def write_concat_manifest(chunk_paths: Sequence[Path], manifest_path: Path) -> Path:
    """Write an FFmpeg concat demuxer manifest with safe absolute POSIX-escaped paths."""
    lines: List[str] = []
    for p in chunk_paths:
        posix = p.resolve().as_posix().replace("'", "'\\''")
        lines.append(f"file '{posix}'")
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return manifest_path


def run_chunked_cinema_render(
    *,
    props_path: Path,
    out_video: Path,
    composition_id: str = DEFAULT_COMPOSITION,
    bundle_dir: Path = Path(DEFAULT_BUNDLE_DIR),
    chunks_dir: Path = Path(DEFAULT_CHUNKS_DIR),
    audio_out: Path = Path(DEFAULT_AUDIO_OUT),
    chunk_frames: int = DEFAULT_CHUNK_FRAMES,
    motion_blur_samples: int = DEFAULT_MOTION_BLUR_SAMPLES,
    concurrency: int = DEFAULT_CONCURRENCY,
    crf: int = DEFAULT_CRF,
    target_fps: int = DEFAULT_FPS,
    total_frames_override: Optional[int] = None,
    keep_chunks: bool = False,
    skip_audio_export: bool = False,
    audio_timeout_sec: int = DEFAULT_AUDIO_TIMEOUT_SEC,
    chunk_timeout_sec: int = DEFAULT_CHUNK_TIMEOUT_SEC,
    runner: Optional[CommandRunnerFn] = None,
) -> Dict[str, Any]:
    """Execute the complete single-bundle, master-audio, OOM-proof chunked render pipeline."""
    exec_cmd = runner or _default_run_cmd
    npx_bin = _resolve_npx_bin()
    ffmpeg_bin = _resolve_ffmpeg_bin()
    t_all = time.monotonic()

    if chunks_dir.exists():
        shutil.rmtree(chunks_dir, ignore_errors=True)
    chunks_dir.mkdir(parents=True, exist_ok=True)
    bundle_dir.parent.mkdir(parents=True, exist_ok=True)
    out_video.parent.mkdir(parents=True, exist_ok=True)
    audio_out.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="athar-cinema-props-") as tmp_str:
        effective_props_path = Path(tmp_str) / "cinema-props.json"
        _effective, props_frames, props_fps = prepare_cinema_props(
            props_path,
            effective_props_path,
            motion_blur_samples=motion_blur_samples,
            force_fps=target_fps,
            audio_only_export=False,
        )

        # 1) Single Pre-Bundle (reused across audio export + every chunk)
        t_bundle = time.monotonic()
        print(f"[cinema-chunked] 1/4 Pre-bundling Remotion project ONCE -> {bundle_dir}", flush=True)
        bundle_cmd = [
            npx_bin,
            "remotion",
            "bundle",
            f"--out-dir={bundle_dir}",
        ]
        b_res = exec_cmd(bundle_cmd, 300)
        if b_res.returncode != 0:
            raise RuntimeError(
                f"Remotion bundle failed (exit={b_res.returncode}): {(b_res.stderr or b_res.stdout)[-500:]}"
            )
        print(f"[cinema-chunked] Pre-bundle ready in {time.monotonic() - t_bundle:.1f}s", flush=True)

        # Resolve exact total frames from Remotion calculateMetadata (fallback to props math)
        total_frames = int(total_frames_override) if (total_frames_override and total_frames_override > 0) else 0
        resolved_fps = props_fps
        if total_frames <= 0:
            probed = probe_composition_frames(
                bundle_dir,
                composition_id,
                effective_props_path,
                npx_bin=npx_bin,
                runner=exec_cmd,
            )
            if probed is not None:
                total_frames, resolved_fps = probed
                print(
                    f"[cinema-chunked] Probed composition metadata: {composition_id} "
                    f"frames={total_frames} fps={resolved_fps} ({total_frames / max(1, resolved_fps):.2f}s)",
                    flush=True,
                )
            else:
                total_frames = props_frames
                print(
                    f"[cinema-chunked] Using props-derived duration: frames={total_frames} fps={resolved_fps}",
                    flush=True,
                )

        # 2) Master Audio Export (separate click-free WAV via lightweight audio_only_export props,
        # fallback to embedded PCM-16 MKV if audio-only export fails or times out)
        audio_mode = "separate_wav"
        exported_audio_path: Optional[Path] = None
        if not skip_audio_export:
            audio_props_path = Path(tmp_str) / "audio-props.json"
            prepare_cinema_props(
                props_path,
                audio_props_path,
                motion_blur_samples=1,
                force_fps=target_fps,
                audio_only_export=True,
            )
            t_aud = time.monotonic()
            aud_start_ts = time.strftime("%H:%M:%S UTC", time.gmtime())
            print(
                f"[cinema-chunked] 2/4 Exporting master AudioRig mix -> {audio_out} "
                f"(--codec=wav, audio_only_export=true, samples=1, timeout={audio_timeout_sec}s) "
                f"START at {aud_start_ts}",
                flush=True,
            )
            audio_cmd = [
                npx_bin,
                "remotion",
                "render",
                str(bundle_dir),
                composition_id,
                str(audio_out),
                f"--props={audio_props_path}",
                "--codec=wav",
                "--gl=angle",
                "--disable-shared-memory",
            ]
            a_res = exec_cmd(audio_cmd, audio_timeout_sec)
            if a_res.returncode == 0 and audio_out.is_file() and audio_out.stat().st_size > 256:
                exported_audio_path = audio_out
                aud_end_ts = time.strftime("%H:%M:%S UTC", time.gmtime())
                print(
                    f"[cinema-chunked] Master WAV ready at {aud_end_ts} in {time.monotonic() - t_aud:.1f}s "
                    f"({audio_out.stat().st_size / (1024 * 1024):.2f} MB)",
                    flush=True,
                )
            else:
                audio_mode = "embedded_pcm_mkv"
                tail = ((a_res.stderr or "") + (a_res.stdout or "")).strip()[-300:]
                print(
                    f"[cinema-chunked] WARN: audio-only WAV export unavailable (exit={a_res.returncode}: {tail}); "
                    f"falling back to per-chunk PCM-16 MKV audio.",
                    flush=True,
                )
        else:
            audio_mode = "skipped"

        # 3) Fresh-Process Sequential Video Chunks (Zero RAM Creep / Zero OOM)
        ranges = compute_chunk_ranges(total_frames, chunk_size=chunk_frames)
        chunk_ext = ".mkv" if audio_mode == "embedded_pcm_mkv" else ".mp4"
        chunk_paths: List[Path] = []
        chunk_elapsed_list: List[float] = []

        print(
            f"[cinema-chunked] 3/4 Rendering {len(ranges)} chunks "
            f"(total_frames={total_frames}, chunk_size={chunk_frames}, "
            f"blur_samples={motion_blur_samples}, concurrency={concurrency}, crf={crf}, audio_mode={audio_mode})",
            flush=True,
        )

        for idx, start_f, end_f in ranges:
            chunk_path = chunks_dir / f"chunk_{idx:04d}{chunk_ext}"
            cmd = [
                npx_bin,
                "remotion",
                "render",
                str(bundle_dir),
                composition_id,
                str(chunk_path),
                f"--props={effective_props_path}",
                f"--frames={start_f}-{end_f}",
                f"--concurrency={concurrency}",
                f"--crf={crf}",
                "--codec=h264",
                "--pixel-format=yuv420p",
                "--gl=angle",
                "--disable-shared-memory",
            ]
            if audio_mode == "separate_wav":
                cmd.append("--muted")
            elif audio_mode == "embedded_pcm_mkv":
                cmd.append("--audio-codec=pcm-16")

            t_chunk = time.monotonic()
            chunk_start_ts = time.strftime("%H:%M:%S UTC", time.gmtime())
            print(
                f"[cinema-chunked] chunk {idx + 1}/{len(ranges)} frames={start_f}-{end_f} "
                f"({end_f - start_f + 1}f) START at {chunk_start_ts} (timeout={chunk_timeout_sec}s)",
                flush=True,
            )
            succeeded = False
            last_err = ""
            for attempt in (1, 2):
                if chunk_path.exists():
                    chunk_path.unlink()
                if attempt == 2:
                    retry_ts = time.strftime("%H:%M:%S UTC", time.gmtime())
                    print(
                        f"[cinema-chunked] chunk {idx + 1}/{len(ranges)} frames={start_f}-{end_f} "
                        f"RETRY (attempt 2) at {retry_ts}",
                        flush=True,
                    )
                c_res = exec_cmd(cmd, chunk_timeout_sec)
                if c_res.returncode == 0 and chunk_path.is_file() and chunk_path.stat().st_size > 256:
                    succeeded = True
                    break
                last_err = ((c_res.stderr or "") + (c_res.stdout or "")).strip()[-400:]
                if attempt == 1:
                    print(
                        f"[cinema-chunked] WARN: chunk {idx + 1}/{len(ranges)} ({start_f}-{end_f}) "
                        f"failed (attempt 1, exit={c_res.returncode}); retrying once... {last_err}",
                        flush=True,
                    )
            if not succeeded:
                raise RuntimeError(
                    f"Chunk {idx + 1}/{len(ranges)} ({start_f}-{end_f}) failed after retry: {last_err}"
                )

            dt = time.monotonic() - t_chunk
            chunk_end_ts = time.strftime("%H:%M:%S UTC", time.gmtime())
            chunk_elapsed_list.append(dt)
            avg_dt = sum(chunk_elapsed_list) / len(chunk_elapsed_list)
            remaining = len(ranges) - (idx + 1)
            eta = avg_dt * remaining
            chunk_paths.append(chunk_path)
            print(
                f"[cinema-chunked] chunk {idx + 1}/{len(ranges)} frames={start_f}-{end_f} "
                f"({end_f - start_f + 1}f) END at {chunk_end_ts} "
                f"size={chunk_path.stat().st_size / (1024 * 1024):.2f}MB "
                f"elapsed={dt:.1f}s eta={eta:.1f}s",
                flush=True,
            )

        # 4) Lossless FFmpeg Concat Demuxer (`-c copy`)
        t_concat = time.monotonic()
        manifest_path = chunks_dir / "concat_list.txt"
        write_concat_manifest(chunk_paths, manifest_path)
        print(f"[cinema-chunked] 4/4 Concatenating {len(chunk_paths)} chunks -> {out_video} (-c copy)", flush=True)
        concat_cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "warning",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(manifest_path),
            "-c",
            "copy",
            str(out_video),
        ]
        k_res = exec_cmd(concat_cmd, 300)
        if k_res.returncode != 0 or not out_video.is_file() or out_video.stat().st_size <= 256:
            raise RuntimeError(
                f"FFmpeg concat failed (exit={k_res.returncode}): {(k_res.stderr or k_res.stdout)[-400:]}"
            )
        print(f"[cinema-chunked] Concat finished in {time.monotonic() - t_concat:.1f}s", flush=True)

    if not keep_chunks and chunks_dir.exists():
        shutil.rmtree(chunks_dir, ignore_errors=True)

    total_elapsed = time.monotonic() - t_all
    report = {
        "composition": composition_id,
        "total_frames": total_frames,
        "fps": resolved_fps,
        "chunk_size": chunk_frames,
        "chunk_count": len(ranges),
        "motion_blur_samples": motion_blur_samples,
        "concurrency": concurrency,
        "crf": crf,
        "audio_mode": audio_mode,
        "audio_out": str(exported_audio_path) if exported_audio_path else "",
        "video_out": str(out_video),
        "total_elapsed_sec": round(total_elapsed, 2),
    }
    print(
        f"[cinema-chunked] DONE video={out_video} chunks={len(ranges)} "
        f"audio_mode={audio_mode} total_elapsed={total_elapsed:.1f}s",
        flush=True,
    )
    return report


def _parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="OOM-proof chunked Remotion Cinema-CPU renderer")
    p.add_argument("--props", required=True, help="Path to Remotion props JSON")
    p.add_argument("--composition", default=DEFAULT_COMPOSITION, help="Remotion composition ID")
    p.add_argument("--out-video", default=DEFAULT_RAW_VIDEO_OUT, help="Concatenated raw video output path")
    p.add_argument("--audio-out", default=DEFAULT_AUDIO_OUT, help="Master WAV audio export path")
    p.add_argument("--bundle-dir", default=DEFAULT_BUNDLE_DIR, help="Single pre-bundle directory")
    p.add_argument("--chunks-dir", default=DEFAULT_CHUNKS_DIR, help="Temporary sequential chunk directory")
    p.add_argument("--chunk-frames", type=int, default=DEFAULT_CHUNK_FRAMES, help="Frames per chunk (default 150 = 5s @ 30fps)")
    p.add_argument("--motion-blur-samples", type=int, default=DEFAULT_MOTION_BLUR_SAMPLES, help="180° shutter motion-blur samples (default 6)")
    p.add_argument("--concurrency", type=int, default=DEFAULT_CONCURRENCY, help="Per-chunk Chromium concurrency (default 2)")
    p.add_argument("--crf", type=int, default=DEFAULT_CRF, help="Intermediate chunk H.264 CRF (default 16)")
    p.add_argument("--fps", type=int, default=DEFAULT_FPS, help="Target Short FPS (default 30)")
    p.add_argument("--total-frames", type=int, default=0, help="Optional explicit total frames override")
    p.add_argument("--keep-chunks", action="store_true", help="Keep chunk files after concat")
    p.add_argument("--skip-audio-export", action="store_true", help="Skip master WAV export")
    p.add_argument("--report-json", default="", help="Optional JSON summary output path")
    return p.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> None:
    args = _parse_args(argv)
    report = run_chunked_cinema_render(
        props_path=Path(args.props),
        out_video=Path(args.out_video),
        composition_id=args.composition,
        bundle_dir=Path(args.bundle_dir),
        chunks_dir=Path(args.chunks_dir),
        audio_out=Path(args.audio_out),
        chunk_frames=args.chunk_frames,
        motion_blur_samples=args.motion_blur_samples,
        concurrency=args.concurrency,
        crf=args.crf,
        target_fps=args.fps,
        total_frames_override=args.total_frames if args.total_frames > 0 else None,
        keep_chunks=args.keep_chunks,
        skip_audio_export=args.skip_audio_export,
    )
    if args.report_json:
        rp = Path(args.report_json)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
