#!/usr/bin/env python3
"""
Athar Studio FFmpeg Cinema Finishing Pass (`scripts/cinema_postgrade.py`).

Applies true optical film finishing to the concatenated Cinema-CPU raw video
RIGHT BEFORE `qa-gate` audits the true deliverable MP4:
1. **True Film Halation in Planar RGB (`gbrp` — Zero YUV Magenta/Purple Cast):**
   Extracts bright highlights (`lutyuv=y='if(gt(val,185),val,0)':u=128:v=128`),
   converts to planar RGB (`format=gbrp`) with strict RGB `(0, 0, 0)` floor on dark
   non-highlight pixels so `colorbalance` NEVER lifts dark shadows, applies warm
   gold/amber gain ONLY to highlights, blurs (`gblur=sigma=14`), and screens back
   (`blend=all_mode=screen:all_opacity=0.20`) strictly in `gbrp` before converting
   to `yuv420p` once at the final output stage.
2. **Dark-Luxury Documentary Color Grade + Organic 35mm Film Grain:**
   Neutral obsidian-charcoal shadows (`rs=0:gs=0:bs=0`) with subtle warm-gold
   highlights (`colorbalance` + RGB contrast/brightness/saturation) preserving
   elevated luminance (`mean >= 22`), paired with organic temporal film grain
   (`noise=alls=4:allf=t+u`) and final high-profile H.264 encode (`libx264 -preset medium
   -crf 18 -pix_fmt yuv420p -movflags +faststart`).
3. **Luminance Safety Guard:**
   Measures BT.709 average frame luminance before and after grading and automatically
   applies a brightness-protected lift retry if post-grade luminance ever risks crushing
   below `22` (preventing false `qa-gate` dark-void rejection).
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any, Dict, Optional, Sequence

import numpy as np

DEFAULT_HIGHLIGHT_THRESHOLD = 185
DEFAULT_HALATION_SIGMA = 14.0
DEFAULT_HALATION_OPACITY = 0.20
DEFAULT_GRAIN_STRENGTH = 4
DEFAULT_BASE_BRIGHTNESS = 0.012
DEFAULT_CRF = 18
DEFAULT_AUDIO_BITRATE = "192k"
AUDIO_LIMITER_FILTER = "alimiter=limit=0.95:attack=5:release=50"
MIN_SAFE_LUMA = 22.0


def resolve_ffmpeg_bin() -> str:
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


def resolve_ffprobe_bin() -> str:
    env_bin = os.environ.get("FFPROBE_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    w = shutil.which("ffprobe")
    if w:
        return w
    static_cand = (
        Path("node_modules")
        / "ffprobe-static"
        / "bin"
        / ("win32" if os.name == "nt" else "linux")
        / "x64"
        / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
    )
    if static_cand.is_file():
        return str(static_cand)
    return "ffprobe"


def build_cinema_filtergraph(
    *,
    highlight_threshold: int = DEFAULT_HIGHLIGHT_THRESHOLD,
    halation_sigma: float = DEFAULT_HALATION_SIGMA,
    halation_opacity: float = DEFAULT_HALATION_OPACITY,
    grain_strength: int = DEFAULT_GRAIN_STRENGTH,
    contrast: float = 1.05,
    brightness: float = DEFAULT_BASE_BRIGHTNESS,
    saturation: float = 0.92,
) -> str:
    """
    Build the exact FFmpeg complex filtergraph operating in planar RGB (`format=gbrp`):
      - Highlight extraction (`lutyuv`) -> `format=gbrp` with strict `(0, 0, 0)` floor
      - Warm-gold/amber highlight-only halation (`colorbalance` rh/gh/bh only, rs/gs/bs/rm/gm/bm=0)
        -> zero-floor clamp -> `gblur=sigma=14` -> `blend=all_mode=screen:all_opacity=0.20` in `gbrp`
      - Neutral obsidian-charcoal shadow grading (`colorbalance` + RGB contrast/brightness/saturation)
      - Organic temporal `35mm` film grain (`noise=alls=4:allf=t+u`)
      - Single final conversion to `format=yuv420p[vout]`
    """
    thr = max(120, min(245, int(highlight_threshold)))
    sigma = max(1.0, min(40.0, float(halation_sigma)))
    opacity = max(0.0, min(0.6, float(halation_opacity)))
    grain = max(0, min(16, int(grain_strength)))
    c_val = max(0.5, min(1.8, float(contrast)))
    b_val = max(-0.2, min(0.3, float(brightness)))
    s_val = max(0.0, min(2.0, float(saturation)))
    # Rec.709 RGB saturation matrix so grading stays strictly in gbrp (no implicit YUV bounce)
    rw, gw, bw = 0.2126, 0.7152, 0.0722
    rr = rw + (1.0 - rw) * s_val
    rg = gw * (1.0 - s_val)
    rb = bw * (1.0 - s_val)
    gr = rw * (1.0 - s_val)
    gg = gw + (1.0 - gw) * s_val
    gb = bw * (1.0 - s_val)
    br = rw * (1.0 - s_val)
    bg = gw * (1.0 - s_val)
    bb = bw + (1.0 - bw) * s_val
    cb_expr = f"clip(((val/255-0.5)*{c_val:.3f}+0.5+{b_val:.4f})*255,0,255)"

    return (
        f"[0:v]format=gbrp,split=2[base][hi_src];"
        f"[hi_src]format=yuv420p,"
        f"lutyuv=y='if(gt(val,{thr}),val,0)':u=128:v=128,"
        f"format=gbrp,"
        f"lutrgb=r='if(lt(val,16),0,val)':g='if(lt(val,16),0,val)':b='if(lt(val,16),0,val)',"
        f"colorbalance=rs=0:gs=0:bs=0:rm=0:gm=0:bm=0:rh=0.28:gh=0.10:bh=-0.20,"
        f"lutrgb=r='if(lt(val,16),0,val)':g='if(lt(val,16),0,val)':b='if(lt(val,16),0,val)',"
        f"gblur=sigma={sigma:.1f}[hal];"
        f"[base][hal]blend=all_mode=screen:all_opacity={opacity:.2f},"
        f"colorbalance=rs=0:gs=0:bs=0:rm=0.008:gm=0.004:bm=-0.006:rh=0.036:gh=0.018:bh=-0.022,"
        f"lutrgb=r='{cb_expr}':g='{cb_expr}':b='{cb_expr}',"
        f"colorchannelmixer=rr={rr:.4f}:rg={rg:.4f}:rb={rb:.4f}:"
        f"gr={gr:.4f}:gg={gg:.4f}:gb={gb:.4f}:"
        f"br={br:.4f}:bg={bg:.4f}:bb={bb:.4f},"
        f"noise=alls={grain}:allf=t+u,"
        f"format=yuv420p[vout]"
    )


def measure_mean_luma(video_path: Path, *, ffmpeg_bin: str) -> float:
    """
    Compute BT.709 average frame luminance (`0..255`) by streaming downscaled RGB24 frames
    through FFmpeg stdout (zero temporary image files, matches `qa_gate.py` formula).
    """
    sample_w, sample_h = 180, 320
    cmd = [
        ffmpeg_bin,
        "-v",
        "error",
        "-i",
        str(video_path),
        "-vf",
        f"fps=4,scale={sample_w}:{sample_h}:flags=area",
        "-frames:v",
        "40",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, timeout=60, check=False)
    frame_bytes = sample_w * sample_h * 3
    if res.returncode != 0 or len(res.stdout) < frame_bytes:
        # Fallback to single first frame for ultra-short clips
        single_cmd = [
            ffmpeg_bin,
            "-v",
            "error",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-vf",
            f"scale={sample_w}:{sample_h}:flags=area",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "pipe:1",
        ]
        res = subprocess.run(single_cmd, capture_output=True, timeout=30, check=False)
        if res.returncode != 0 or len(res.stdout) < frame_bytes:
            return 0.0

    usable = (len(res.stdout) // frame_bytes) * frame_bytes
    arr = np.frombuffer(res.stdout[:usable], dtype=np.uint8).reshape((-1, sample_h, sample_w, 3)).astype(np.float32)
    luma = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
    return round(float(luma.mean()), 2)


def _has_audio_stream(video_path: Path, *, ffprobe_bin: str) -> bool:
    try:
        res = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(video_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        return res.returncode == 0 and "audio" in (res.stdout or "").lower()
    except Exception:
        return False


def apply_cinema_postgrade(
    *,
    input_video: Path,
    output_video: Path,
    audio_path: Optional[Path] = None,
    crf: int = DEFAULT_CRF,
    audio_bitrate: str = DEFAULT_AUDIO_BITRATE,
    halation_sigma: float = DEFAULT_HALATION_SIGMA,
    halation_opacity: float = DEFAULT_HALATION_OPACITY,
    grain_strength: int = DEFAULT_GRAIN_STRENGTH,
    brightness: float = DEFAULT_BASE_BRIGHTNESS,
    report_json: Optional[Path] = None,
) -> Dict[str, Any]:
    """Run the FFmpeg Cinema Finishing Pass with pre/post luminance verification and lift guard."""
    if not input_video.is_file():
        raise FileNotFoundError(f"Input video not found: {input_video}")

    ffmpeg_bin = resolve_ffmpeg_bin()
    ffprobe_bin = resolve_ffprobe_bin()
    output_video.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = output_video.with_name(f"{output_video.stem}.grading.mp4")

    use_external_audio = audio_path is not None and audio_path.is_file() and audio_path.stat().st_size > 256
    use_source_audio = (not use_external_audio) and _has_audio_stream(input_video, ffprobe_bin=ffprobe_bin)

    pre_mean = measure_mean_luma(input_video, ffmpeg_bin=ffmpeg_bin)

    def _encode_with_brightness(b_val: float, filtergraph: str) -> None:
        if tmp_out.exists():
            tmp_out.unlink()
        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "warning",
            "-i",
            str(input_video),
        ]
        if use_external_audio:
            cmd.extend(["-i", str(audio_path)])
        cmd.extend(["-filter_complex", filtergraph, "-map", "[vout]"])
        if use_external_audio:
            cmd.extend(["-map", "1:a:0", "-af", AUDIO_LIMITER_FILTER, "-c:a", "aac", "-b:a", audio_bitrate])
        elif use_source_audio:
            cmd.extend(["-map", "0:a:0", "-af", AUDIO_LIMITER_FILTER, "-c:a", "aac", "-b:a", audio_bitrate])
        else:
            cmd.append("-an")
        cmd.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-profile:v",
                "high",
                "-crf",
                str(int(crf)),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(tmp_out),
            ]
        )
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=1800, check=False)
        if res.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size <= 256:
            tail = ((res.stderr or "") + (res.stdout or "")).strip()[-600:]
            raise RuntimeError(f"FFmpeg cinema postgrade failed (exit={res.returncode}, brightness={b_val}): {tail}")

    active_brightness = float(brightness)
    fg = build_cinema_filtergraph(
        halation_sigma=halation_sigma,
        halation_opacity=halation_opacity,
        grain_strength=grain_strength,
        brightness=active_brightness,
    )
    print(f"[cinema-postgrade] pre_mean={pre_mean:.2f} | encoding with brightness={active_brightness:.4f}", flush=True)
    _encode_with_brightness(active_brightness, fg)
    post_mean = measure_mean_luma(tmp_out, ffmpeg_bin=ffmpeg_bin)
    safety_lift_applied = False

    # Safety Guard: never let the finishing pass crush luminance into qa-gate dark-void territory
    if (pre_mean >= MIN_SAFE_LUMA and post_mean < MIN_SAFE_LUMA) or (
        pre_mean >= 12.0 and post_mean < pre_mean * 0.85 and post_mean < 28.0
    ):
        lifted_brightness = round(min(0.12, active_brightness + max(0.03, (max(MIN_SAFE_LUMA, pre_mean) - post_mean) / 255.0)), 4)
        print(
            f"[cinema-postgrade] SAFETY GUARD triggered: post_mean={post_mean:.2f} dropped vs pre_mean={pre_mean:.2f}; "
            f"retrying with lifted brightness={lifted_brightness:.4f}",
            flush=True,
        )
        active_brightness = lifted_brightness
        fg = build_cinema_filtergraph(
            halation_sigma=halation_sigma,
            halation_opacity=halation_opacity,
            grain_strength=grain_strength,
            brightness=active_brightness,
        )
        _encode_with_brightness(active_brightness, fg)
        post_mean = measure_mean_luma(tmp_out, ffmpeg_bin=ffmpeg_bin)
        safety_lift_applied = True

    os.replace(tmp_out, output_video)
    delta = round(post_mean - pre_mean, 2)
    size_mb = round(output_video.stat().st_size / (1024 * 1024), 2)
    print(
        f"[cinema-postgrade] luma pre_mean={pre_mean:.2f} post_mean={post_mean:.2f} "
        f"delta={delta:+.2f} safety_lift={safety_lift_applied} size={size_mb:.2f}MB out={output_video}",
        flush=True,
    )

    report = {
        "input_video": str(input_video),
        "output_video": str(output_video),
        "audio_muxed": "external_wav" if use_external_audio else ("source" if use_source_audio else "none"),
        "pre_mean_luma": pre_mean,
        "post_mean_luma": post_mean,
        "delta_luma": delta,
        "brightness_used": active_brightness,
        "safety_lift_applied": safety_lift_applied,
        "size_mb": size_mb,
        "filtergraph": fg,
    }
    if report_json is not None:
        report_json.parent.mkdir(parents=True, exist_ok=True)
        report_json.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def _parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="FFmpeg Cinema Finishing Pass (Halation + Grade + 35mm Grain)")
    p.add_argument("--video", required=True, help="Input raw video MP4/MKV")
    p.add_argument("--out", required=True, help="Output final graded MP4")
    p.add_argument("--audio", default="", help="Optional separate master WAV audio file to mux into AAC 192k")
    p.add_argument("--crf", type=int, default=DEFAULT_CRF, help="Final H.264 CRF (default 18)")
    p.add_argument("--audio-bitrate", default=DEFAULT_AUDIO_BITRATE, help="AAC audio bitrate (default 192k)")
    p.add_argument("--halation-sigma", type=float, default=DEFAULT_HALATION_SIGMA)
    p.add_argument("--halation-opacity", type=float, default=DEFAULT_HALATION_OPACITY)
    p.add_argument("--grain", type=int, default=DEFAULT_GRAIN_STRENGTH)
    p.add_argument("--brightness", type=float, default=DEFAULT_BASE_BRIGHTNESS)
    p.add_argument("--report-json", default="", help="Optional JSON report path")
    return p.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> None:
    args = _parse_args(argv)
    apply_cinema_postgrade(
        input_video=Path(args.video),
        output_video=Path(args.out),
        audio_path=Path(args.audio) if args.audio else None,
        crf=args.crf,
        audio_bitrate=args.audio_bitrate,
        halation_sigma=args.halation_sigma,
        halation_opacity=args.halation_opacity,
        grain_strength=args.grain,
        brightness=args.brightness,
        report_json=Path(args.report_json) if args.report_json else None,
    )


if __name__ == "__main__":
    main()
