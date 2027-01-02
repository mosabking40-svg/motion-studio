#!/usr/bin/env python3
"""
Athar Studio Phase 2 — CPU-Only Depth-Anything-V2 + Guided-Filter Matting + Dilated LaMa Inpainting
(`engine/visual/depth_parallax_engine.py`).

Decomposes eligible Flux / editorial images into crisp multi-plane 3D documentary layers
100% on CPU (4 vCPU / 16GB RAM / $0 budget) with zero PyTorch / CUDA / WebGL dependencies:
  - `<scene_id>_fg.png`         : lossless RGBA foreground hero with Guided-Filter anti-aliased
                                  feathered alpha & boundary color decontamination.
  - `<scene_id>_bg_inpaint.jpg` : cleanly inpainted background (16px dilated mask via LaMa ONNX,
                                  with deterministic OpenCV Telea + ambient fill fallback).
  - `depth_3d` metadata         : focal centroid, foreground coverage ratio, 8px border-strip
                                  edge-contact anchors (`touches_bottom/top/left/right`), and
                                  non-repeating 3D camera choreography mode.

Memory safety:
  - Two-pass sequential execution guarantees Depth-Anything-V2 and LaMa are NEVER resident
    in RAM simultaneously (`del depth_session; gc.collect()` between Pass A and Pass B).
"""

from __future__ import annotations

import argparse
from collections import deque
import gc
import json
import os
from pathlib import Path
import sys
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple
import urllib.error
import urllib.request

import numpy as np
from PIL import Image, ImageFilter

try:
    import cv2  # type: ignore

    HAS_CV2 = True
except Exception:
    cv2 = None  # type: ignore
    HAS_CV2 = False

try:
    import onnxruntime as ort  # type: ignore

    HAS_ORT = True
except Exception:
    ort = None  # type: ignore
    HAS_ORT = False

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

# Model cache & verified public Hugging Face ONNX defaults
DEFAULT_CACHE_DIR = os.environ.get(
    "ATHAR_MODEL_CACHE_DIR",
    os.path.expanduser("~/.cache/athar-3d-models"),
)
DEFAULT_DEPTH_MODEL_URL = (
    "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx"
)
DEFAULT_LAMA_MODEL_URL = (
    "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
)
DEPTH_MODEL_FILENAME = "depth_anything_v2_small.onnx"
LAMA_MODEL_FILENAME = "lama_inpaint.onnx"
MIN_MODEL_FILE_BYTES = 5 * 1024 * 1024  # 5 MB integrity floor
DOWNLOAD_TIMEOUT_SEC = 180.0
DOWNLOAD_CHUNK_BYTES = 1024 * 256

# Depth-Anything-V2 ViT input parameters (multiples of 14)
DEPTH_INPUT_SIZE = 518
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

# Smart 3D Eligibility Gate thresholds
MIN_FG_COVERAGE = 0.08
MAX_FG_COVERAGE = 0.68
MIN_DEPTH_STD = 0.14
MIN_COMPONENT_AREA_RATIO = 0.025
FOREGROUND_CLUSTER_PERCENTILE = 58.0

# Anti-halo matting & dilated inpainting constants
GUIDED_FILTER_RADIUS = 6
GUIDED_FILTER_EPS = 1e-3
ALPHA_FEATHER_PX = 1.5
INPAINT_DILATE_RADIUS_PX = 16  # -> 33x33 circular kernel
INPAINT_BLEND_FEATHER_PX = 20.0
MIN_INPAINT_MEAN_LUMA = 18.0
DEFAULT_LAMA_SIZE = 512

# Edge-contact anchoring parameters
BORDER_STRIP_PX = 8
BORDER_TOUCH_RATIO = 0.04

# Camera choreography options (non-repeating consecutive selection)
CAMERA_MOVES: Tuple[str, ...] = (
    "dolly_in_orbit",
    "truck_right_reveal",
    "truck_left_reveal",
    "pedestal_rise",
    "rack_focus_push",
)

NON_ELIGIBLE_MODES = frozenset({"archival_doc", "broll_video"})
PROGRAMMATIC_STAGES = frozenset(
    {"hero_kinetic", "gauge_barrier", "vector_prism", "split_wipe", "evidence_highlighter"}
)

TEXT_BEHIND_MIN_FG_COV = 0.18
TEXT_BEHIND_MAX_FG_COV = 0.52
TEXT_BEHIND_MIN_FG_TOP_Y = 0.20
TEXT_BEHIND_MAX_UPPER_BAND_COV = 0.35

DepthRunnerFn = Callable[[np.ndarray], np.ndarray]
LamaRunnerFn = Callable[[np.ndarray, np.ndarray], np.ndarray]


def _normalize_public_rel(ref: str) -> str:
    cleaned = str(ref or "").strip().replace("\\", "/").lstrip("/")
    if cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if cleaned.startswith("public/"):
        cleaned = cleaned[len("public/"):]
    return cleaned


def _resolve_scene_image_path(scene: Dict[str, Any], public_dir: Path) -> Optional[Path]:
    for key in ("media_url", "mediaPath", "imageUrl", "mediaUrl", "photoUrl", "backgroundImage"):
        raw = str(scene.get(key) or "").strip()
        if not raw or raw.startswith(("http://", "https://", "data:", "blob:")):
            continue
        p = Path(raw)
        if p.is_absolute() and p.is_file():
            return p
        rel = _normalize_public_rel(raw)
        cand = public_dir / rel
        if cand.is_file():
            return cand
    return None


def _is_scene_depth_candidate(scene: Dict[str, Any], *, is_short: bool = True) -> bool:
    if not isinstance(scene, dict):
        return False
    vm = str(scene.get("visual_mode") or scene.get("collage_visual_mode") or "").strip().lower()
    if vm in NON_ELIGIBLE_MODES:
        return False
    # If scene has an active video B-roll, keep it on BrollCollageStage
    if vm == "broll_video" and str(scene.get("video_url") or scene.get("videoUrl") or scene.get("brollUrl") or "").strip():
        return False
    # Programmatic full-screen graphics do not use depth-parallax cutouts
    ms = scene.get("motion_spec") if isinstance(scene.get("motion_spec"), dict) else {}
    stage = str(ms.get("stage_type") or scene.get("stage_type") or "").strip().lower()
    if stage in PROGRAMMATIC_STAGES:
        return False
    if not is_short and vm not in ("editorial_scene_full", "editorial_scene"):
        return False
    return True


def _format_asset_rel_url(path: Path, slug: str, public_dir: Path) -> str:
    try:
        rel = path.resolve().relative_to(public_dir.resolve())
        return rel.as_posix()
    except Exception:
        return f"assets/{slug}/{path.name}"


def _looks_like_html_bytes(header: bytes) -> bool:
    stripped = header.lstrip().lower()
    return stripped.startswith(b"<html") or stripped.startswith(b"<!doctype") or stripped.startswith(b"<?xml")


def is_valid_model_file(path: Path, *, min_bytes: int = MIN_MODEL_FILE_BYTES) -> Tuple[bool, str]:
    """Validate ONNX model integrity: exists, >= 5 MB, and NOT an HTML/XML error stub."""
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
        return False, f"read_error({type(exc).__name__})"
    return True, "ok"


def download_model_with_integrity_guard(
    url: str,
    dest_path: Path,
    *,
    min_bytes: int = MIN_MODEL_FILE_BYTES,
    timeout_sec: float = DOWNLOAD_TIMEOUT_SEC,
    stream_opener: Optional[Callable[[str, float], Any]] = None,
) -> Tuple[Optional[Path], str]:
    """Stream-download an ONNX model atomically via `.part` file with HTML/size integrity guard."""
    dest_path = Path(dest_path)
    dest_path.parent.mkdir(parents=True, exist_ok=True)

    if dest_path.is_file():
        valid, reason = is_valid_model_file(dest_path, min_bytes=min_bytes)
        if valid:
            return dest_path, "cached"
        print(f"[depth-3d] Removing corrupt cached model {dest_path.name}: {reason}", flush=True)
        try:
            dest_path.unlink(missing_ok=True)
        except Exception:
            pass

    clean_url = str(url or "").strip()
    if not clean_url:
        return None, "empty_url"

    part_path = dest_path.with_suffix(dest_path.suffix + ".part")
    try:
        part_path.unlink(missing_ok=True)
    except Exception:
        pass

    def _default_opener(u: str, t: float) -> Any:
        req = urllib.request.Request(
            u,
            headers={"User-Agent": "AtharStudio-Depth3D/2.0"},
        )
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

        valid, reason = is_valid_model_file(part_path, min_bytes=min_bytes)
        if not valid:
            part_path.unlink(missing_ok=True)
            return None, f"integrity_failed({reason})"

        os.replace(part_path, dest_path)
        print(
            f"[depth-3d] Downloaded {dest_path.name} ({total / (1024 * 1024):.1f} MB) -> {dest_path}",
            flush=True,
        )
        return dest_path, "downloaded"
    except Exception as exc:
        try:
            part_path.unlink(missing_ok=True)
        except Exception:
            pass
        print(f"[depth-3d] Model download failed for {dest_path.name}: {exc}", flush=True)
        return None, f"download_error:{type(exc).__name__}:{exc}"


def resolve_depth_model_path(cache_dir: Optional[Path] = None) -> Tuple[Optional[Path], str]:
    override = os.environ.get("ATHAR_DEPTH_MODEL_PATH", "").strip()
    if override:
        p = Path(override)
        ok, reason = is_valid_model_file(p)
        return (p if ok else None), f"env_path:{reason}"
    cdir = Path(cache_dir or DEFAULT_CACHE_DIR)
    url = os.environ.get("ATHAR_DEPTH_MODEL_URL", DEFAULT_DEPTH_MODEL_URL).strip()
    return download_model_with_integrity_guard(url, cdir / DEPTH_MODEL_FILENAME)


def resolve_lama_model_path(cache_dir: Optional[Path] = None) -> Tuple[Optional[Path], str]:
    override = os.environ.get("ATHAR_LAMA_MODEL_PATH", "").strip()
    if override:
        p = Path(override)
        ok, reason = is_valid_model_file(p)
        return (p if ok else None), f"env_path:{reason}"
    cdir = Path(cache_dir or DEFAULT_CACHE_DIR)
    url = os.environ.get("ATHAR_LAMA_MODEL_URL", DEFAULT_LAMA_MODEL_URL).strip()
    return download_model_with_integrity_guard(url, cdir / LAMA_MODEL_FILENAME)


def _create_cpu_ort_session(model_path: Path, intra_threads: int = 4) -> Any:
    if not HAS_ORT or ort is None:
        raise RuntimeError("onnxruntime is not installed")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = int(max(1, intra_threads))
    opts.inter_op_num_threads = 1
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(
        str(model_path),
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )


def _resize_rgb(rgb: np.ndarray, width: int, height: int, *, cubic: bool = True) -> np.ndarray:
    h_in, w_in = rgb.shape[:2]
    if w_in == width and h_in == height:
        return rgb.copy()
    if HAS_CV2 and cv2 is not None:
        interp = cv2.INTER_CUBIC if cubic else cv2.INTER_LINEAR
        return cv2.resize(rgb, (int(width), int(height)), interpolation=interp)
    resample = Image.Resampling.BICUBIC if cubic else Image.Resampling.BILINEAR
    return np.asarray(Image.fromarray(rgb, mode="RGB").resize((int(width), int(height)), resample))


def _resize_gray_f32(gray: np.ndarray, width: int, height: int, *, cubic: bool = True) -> np.ndarray:
    h_in, w_in = gray.shape[:2]
    if w_in == width and h_in == height:
        return gray.astype(np.float32, copy=True)
    arr = gray.astype(np.float32)
    if HAS_CV2 and cv2 is not None:
        interp = cv2.INTER_CUBIC if cubic else cv2.INTER_LINEAR
        return cv2.resize(arr, (int(width), int(height)), interpolation=interp).astype(np.float32)
    resample = Image.Resampling.BICUBIC if cubic else Image.Resampling.BILINEAR
    return np.asarray(Image.fromarray(arr, mode="F").resize((int(width), int(height)), resample), dtype=np.float32)


def _box_filter_f32(img: np.ndarray, radius: int) -> np.ndarray:
    """Fast box mean filter using cv2.boxFilter or exact pure-NumPy integral-image sum."""
    r = max(1, int(radius))
    k = 2 * r + 1
    arr = img.astype(np.float32, copy=False)
    if HAS_CV2 and cv2 is not None:
        return cv2.boxFilter(arr, ddepth=cv2.CV_32F, ksize=(k, k), borderType=cv2.BORDER_REFLECT)
    # Pure-NumPy O(H*W) integral image box filter (reflect padding matches OpenCV)
    padded = np.pad(arr, ((r, r), (r, r)), mode="reflect")
    h, w = arr.shape
    sat = np.zeros((padded.shape[0] + 1, padded.shape[1] + 1), dtype=np.float64)
    sat[1:, 1:] = np.cumsum(np.cumsum(padded.astype(np.float64), axis=0), axis=1)
    box_sum = sat[k : k + h, k : k + w] - sat[:h, k : k + w] - sat[k : k + h, :w] + sat[:h, :w]
    return (box_sum / float(k * k)).astype(np.float32)


def _gaussian_blur_f32(arr: np.ndarray, sigma: float) -> np.ndarray:
    s = float(sigma)
    if s <= 0.05:
        return arr.astype(np.float32, copy=True)
    f32 = arr.astype(np.float32, copy=False)
    if HAS_CV2 and cv2 is not None:
        k = max(3, int(round(s * 6.0)) | 1)
        return cv2.GaussianBlur(f32, (k, k), sigmaX=s, sigmaY=s, borderType=cv2.BORDER_REFLECT).astype(np.float32)
    pil_im = Image.fromarray(np.clip(f32 * 255.0, 0.0, 255.0).astype(np.uint8), mode="L")
    blurred = pil_im.filter(ImageFilter.GaussianBlur(radius=s))
    return (np.asarray(blurred, dtype=np.float32) / 255.0).astype(np.float32)


def _gaussian_blur_rgb_u8(rgb: np.ndarray, sigma: float) -> np.ndarray:
    s = float(sigma)
    if s <= 0.05:
        return rgb.copy()
    if HAS_CV2 and cv2 is not None:
        k = max(3, int(round(s * 6.0)) | 1)
        return cv2.GaussianBlur(rgb, (k, k), sigmaX=s, sigmaY=s, borderType=cv2.BORDER_REFLECT)
    return np.asarray(Image.fromarray(rgb, mode="RGB").filter(ImageFilter.GaussianBlur(radius=s)), dtype=np.uint8)


def preprocess_depth_input(rgb: np.ndarray, input_size: int = DEPTH_INPUT_SIZE) -> np.ndarray:
    """Resize RGB image to `518x518`, ImageNet-normalize, and return NCHW float32 tensor."""
    resized = _resize_rgb(rgb, input_size, input_size, cubic=True)
    x = resized.astype(np.float32) / 255.0
    x = (x - IMAGENET_MEAN) / IMAGENET_STD
    return np.transpose(x, (2, 0, 1))[None, ...].astype(np.float32)


def normalize_depth_map(raw_depth: np.ndarray, target_w: int, target_h: int) -> np.ndarray:
    """Resize inverse-depth map to native `(target_h, target_w)` and normalize robustly via 2nd–98th percentiles."""
    d = np.asarray(raw_depth, dtype=np.float32)
    while d.ndim > 2:
        d = d[0]
    d = np.nan_to_num(d, nan=0.0, posinf=0.0, neginf=0.0)
    if d.shape != (target_h, target_w):
        d = _resize_gray_f32(d, target_w, target_h, cubic=True)
    p2, p98 = np.percentile(d, [2.0, 98.0])
    denom = float(p98 - p2)
    if denom < 1e-6:
        return np.zeros((target_h, target_w), dtype=np.float32)
    return np.clip((d - float(p2)) / denom, 0.0, 1.0).astype(np.float32)


def _run_depth_session(session: Any, rgb: np.ndarray) -> np.ndarray:
    inp = session.get_inputs()[0]
    inp_name = inp.name
    shape = inp.shape
    size = DEPTH_INPUT_SIZE
    if isinstance(shape, (list, tuple)) and len(shape) == 4 and isinstance(shape[2], int) and shape[2] > 0:
        size = int(shape[2])
    tensor = preprocess_depth_input(rgb, input_size=size)
    out = session.run(None, {inp_name: tensor})[0]
    h, w = rgb.shape[:2]
    return normalize_depth_map(out, target_w=w, target_h=h)


def _compute_otsu_threshold(norm_depth: np.ndarray) -> float:
    u8 = np.clip(norm_depth * 255.0, 0.0, 255.0).astype(np.uint8)
    if HAS_CV2 and cv2 is not None:
        thresh_u8, _ = cv2.threshold(u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        return float(thresh_u8) / 255.0
    hist, _ = np.histogram(u8.ravel(), bins=256, range=(0, 256))
    total = float(u8.size)
    if total <= 0:
        return 0.5
    sum_total = float(np.dot(np.arange(256, dtype=np.float64), hist))
    sum_b = 0.0
    w_b = 0.0
    max_var = -1.0
    best_t = 128
    for t in range(256):
        w_b += float(hist[t])
        if w_b <= 0.0:
            continue
        w_f = total - w_b
        if w_f <= 0.0:
            break
        sum_b += float(t) * float(hist[t])
        m_b = sum_b / w_b
        m_f = (sum_total - sum_b) / w_f
        var_between = w_b * w_f * (m_b - m_f) ** 2
        if var_between > max_var:
            max_var = var_between
            best_t = t
    return float(best_t) / 255.0


def _build_circular_kernel(radius: int) -> np.ndarray:
    r = max(1, int(radius))
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    return ((x * x + y * y) <= (r * r)).astype(np.uint8)


def dilate_mask_circular(mask: np.ndarray, radius_px: int = INPAINT_DILATE_RADIUS_PX) -> np.ndarray:
    """Dilate a binary mask `(H, W)` using a true circular disk kernel of radius `radius_px` (33x33 for 16px)."""
    r = max(1, int(radius_px))
    binary = (np.asarray(mask) > 0.5).astype(np.uint8)
    if not np.any(binary):
        return np.zeros_like(binary, dtype=np.uint8)
    if HAS_CV2 and cv2 is not None:
        kernel = _build_circular_kernel(r)
        return cv2.dilate(binary, kernel, iterations=1)
    # Exact Euclidean distance-free FFT / shifted-disk fallback for NumPy-only environments:
    # Fast separable morphological dilation approximation for disk via rotated square / octagon
    # OR exact boolean shift over circular offsets computed on downsampled grid when large.
    # For exact circular accuracy at radius=16 on 1080x1920 without scipy, use direct disk shifts
    # on a 2px stride? No — exact FFT convolution takes ~0.08s on 1080x1920? Even better,
    # run exact morphological disk check via row-wise run intervals (super fast pure NumPy)!
    h, w = binary.shape
    out = np.zeros((h, w), dtype=np.uint8)
    # Precompute horizontal half-width chord for each dy in [-r..r]
    # Perform exact horizontal dilation per unique chord width using prefix sums!
    chords: Dict[int, List[int]] = {}
    for dy in range(-r, r + 1):
        dx = int(np.floor(np.sqrt(max(0, r * r - dy * dy))))
        chords.setdefault(dx, []).append(dy)
    # Horizontal prefix-sum box for each chord dx, then combine vertically for dy offsets
    for dx, dy_list in chords.items():
        if dx == 0:
            hdil = binary
        else:
            pad = np.pad(binary, ((0, 0), (dx, dx)), mode="constant", constant_values=0)
            cs = np.cumsum(pad, axis=1, dtype=np.int32)
            # Window sum over [x, x + 2*dx]
            win_w = 2 * dx + 1
            cs0 = np.pad(cs, ((0, 0), (1, 0)), mode="constant", constant_values=0)
            hdil = ((cs0[:, win_w : win_w + w] - cs0[:, :w]) > 0).astype(np.uint8)
        for dy in dy_list:
            if dy == 0:
                out |= hdil
            elif dy > 0:
                out[dy:, :] |= hdil[:-dy, :]
            else:
                out[:dy, :] |= hdil[-dy:, :]
    return out


def _morph_close_binary(binary: np.ndarray, radius_px: int = 5) -> np.ndarray:
    u8 = (binary > 0).astype(np.uint8)
    r = max(1, int(radius_px))
    if HAS_CV2 and cv2 is not None:
        k = _build_circular_kernel(r)
        return cv2.morphologyEx(u8, cv2.MORPH_CLOSE, k)
    dil = dilate_mask_circular(u8, radius_px=r)
    # Pad with edge values before eroding (dilating complement) so frame borders never flip to foreground
    dil_pad = np.pad(dil, ((r, r), (r, r)), mode="edge")
    inv_dil_pad = dilate_mask_circular(1 - dil_pad, radius_px=r)
    inv_dil = inv_dil_pad[r:-r, r:-r]
    return (1 - inv_dil).astype(np.uint8)


def _fill_internal_holes(binary: np.ndarray) -> np.ndarray:
    """Fill enclosed background holes inside foreground connected components via border flood-fill."""
    u8 = (binary > 0).astype(np.uint8)
    h, w = u8.shape
    if h == 0 or w == 0:
        return u8
    if HAS_CV2 and cv2 is not None:
        work = (u8 * 255).copy()
        flood = np.pad(work, ((1, 1), (1, 1)), mode="constant", constant_values=0)
        ff_mask = np.zeros((flood.shape[0] + 2, flood.shape[1] + 2), dtype=np.uint8)
        cv2.floodFill(flood, ff_mask, (0, 0), 128)
        exterior = flood[1:-1, 1:-1] == 128
        return (~exterior).astype(np.uint8)

    # Pure-NumPy BFS on downsampled grid if huge, exact on small, preserving sharp outer contour
    if h * w > 260_000:
        scale = 4
        sh = max(2, h // scale)
        sw = max(2, w // scale)
        small = np.asarray(
            Image.fromarray(u8 * 255, mode="L").resize((sw, sh), Image.Resampling.NEAREST)
        ) > 127
        visited = np.zeros((sh, sw), dtype=bool)
        q: deque[Tuple[int, int]] = deque()
        for x in range(sw):
            if not small[0, x]:
                visited[0, x] = True
                q.append((0, x))
            if not small[sh - 1, x]:
                visited[sh - 1, x] = True
                q.append((sh - 1, x))
        for y in range(sh):
            if not small[y, 0] and not visited[y, 0]:
                visited[y, 0] = True
                q.append((y, 0))
            if not small[y, sw - 1] and not visited[y, sw - 1]:
                visited[y, sw - 1] = True
                q.append((y, sw - 1))
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < sh and 0 <= nx < sw and not visited[ny, nx] and not small[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        filled_small = (~visited).astype(np.uint8) * 255
        filled_full = np.asarray(
            Image.fromarray(filled_small, mode="L").resize((w, h), Image.Resampling.NEAREST)
        ) > 127
        return (u8 | filled_full.astype(np.uint8)).astype(np.uint8)

    visited = np.zeros((h, w), dtype=bool)
    q2: deque[Tuple[int, int]] = deque()
    for x in range(w):
        if u8[0, x] == 0:
            visited[0, x] = True
            q2.append((0, x))
        if u8[h - 1, x] == 0 and not visited[h - 1, x]:
            visited[h - 1, x] = True
            q2.append((h - 1, x))
    for y in range(h):
        if u8[y, 0] == 0 and not visited[y, 0]:
            visited[y, 0] = True
            q2.append((y, 0))
        if u8[y, w - 1] == 0 and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q2.append((y, w - 1))
    while q2:
        cy, cx = q2.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and u8[ny, nx] == 0:
                visited[ny, nx] = True
                q2.append((ny, nx))
    return (~visited).astype(np.uint8)


def _keep_significant_focal_components(
    binary: np.ndarray,
    depth_norm: np.ndarray,
    *,
    min_area_ratio: float = MIN_COMPONENT_AREA_RATIO,
) -> np.ndarray:
    """Keep connected foreground components with `area >= 2.5%` touching the foreground focal region."""
    u8 = (binary > 0).astype(np.uint8)
    h, w = u8.shape
    total_px = float(h * w)
    if total_px <= 0 or not np.any(u8):
        return np.zeros_like(u8)
    min_area = max(16.0, total_px * float(min_area_ratio))

    # Focal seed: pixels near maximum depth inside foreground mask (top 15% of foreground depth)
    fg_depths = depth_norm[u8 > 0]
    focal_thresh = float(np.percentile(fg_depths, 85.0)) if fg_depths.size > 0 else 0.75
    focal_seed = (u8 > 0) & (depth_norm >= focal_thresh)

    if HAS_CV2 and cv2 is not None:
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(u8, connectivity=8)
        kept = np.zeros_like(u8)
        best_label = 0
        best_score = -1.0
        for lbl in range(1, num_labels):
            area = float(stats[lbl, cv2.CC_STAT_AREA])
            if area < min_area:
                continue
            comp_mask = labels == lbl
            if np.any(comp_mask & focal_seed):
                kept[comp_mask] = 1
            mean_d = float(depth_norm[comp_mask].mean())
            if area * mean_d > best_score:
                best_score = area * mean_d
                best_label = lbl
        if not np.any(kept) and best_label > 0:
            kept[labels == best_label] = 1
        return kept

    # Pure-NumPy connected components on downsampled grid for fast CI-independent testing
    scale = 4 if h * w > 260_000 else 1
    sh = max(2, h // scale)
    sw = max(2, w // scale)
    small = (
        np.asarray(Image.fromarray(u8 * 255, mode="L").resize((sw, sh), Image.Resampling.NEAREST)) > 127
        if scale > 1
        else u8.astype(bool)
    )
    seed_small = (
        np.asarray(Image.fromarray(focal_seed.astype(np.uint8) * 255, mode="L").resize((sw, sh), Image.Resampling.NEAREST)) > 127
        if scale > 1
        else focal_seed
    )
    depth_small = _resize_gray_f32(depth_norm, sw, sh, cubic=False) if scale > 1 else depth_norm
    min_small_area = max(4.0, (sh * sw) * float(min_area_ratio))

    labels_s = np.zeros((sh, sw), dtype=np.int32)
    cur_lbl = 0
    kept_labels: List[int] = []
    best_lbl = 0
    best_score = -1.0
    for y in range(sh):
        for x in range(sw):
            if not small[y, x] or labels_s[y, x] != 0:
                continue
            cur_lbl += 1
            q: deque[Tuple[int, int]] = deque([(y, x)])
            labels_s[y, x] = cur_lbl
            area = 0
            touches_seed = False
            sum_d = 0.0
            while q:
                cy, cx = q.popleft()
                area += 1
                sum_d += float(depth_small[cy, cx])
                if seed_small[cy, cx]:
                    touches_seed = True
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < sh and 0 <= nx < sw and small[ny, nx] and labels_s[ny, nx] == 0:
                        labels_s[ny, nx] = cur_lbl
                        q.append((ny, nx))
            if float(area) >= min_small_area:
                if touches_seed:
                    kept_labels.append(cur_lbl)
                score = sum_d
                if score > best_score:
                    best_score = score
                    best_lbl = cur_lbl
    if not kept_labels and best_lbl > 0:
        kept_labels.append(best_lbl)
    if not kept_labels:
        return np.zeros_like(u8)
    kept_small = np.isin(labels_s, kept_labels).astype(np.uint8) * 255
    if scale > 1:
        kept_full = np.asarray(
            Image.fromarray(kept_small, mode="L").resize((w, h), Image.Resampling.NEAREST)
        ) > 127
        return (u8 & kept_full.astype(np.uint8)).astype(np.uint8)
    return np.isin(labels_s, kept_labels).astype(np.uint8)


def build_depth_foreground_mask(depth_norm: np.ndarray) -> Tuple[np.ndarray, Dict[str, Any]]:
    """Run Smart 3D Eligibility Gate and build clean hole-filled binary foreground mask."""
    d = np.clip(np.asarray(depth_norm, dtype=np.float32), 0.0, 1.0)
    depth_std = float(np.std(d))
    p5, p58, p95 = [float(v) for v in np.percentile(d, [5.0, FOREGROUND_CLUSTER_PERCENTILE, 95.0])]
    depth_range = p95 - p5
    otsu = _compute_otsu_threshold(d)
    thresh = max(otsu, p58)

    raw_bin = (d >= thresh).astype(np.uint8)
    comp_bin = _keep_significant_focal_components(raw_bin, d, min_area_ratio=MIN_COMPONENT_AREA_RATIO)
    closed_bin = _morph_close_binary(comp_bin, radius_px=4)
    filled_bin = _fill_internal_holes(closed_bin)

    fg_coverage = float(np.mean(filled_bin > 0))
    eligible = (MIN_FG_COVERAGE <= fg_coverage <= MAX_FG_COVERAGE) and (depth_std >= MIN_DEPTH_STD)
    reason = "ok"
    if depth_std < MIN_DEPTH_STD:
        reason = f"flat_depth(std={depth_std:.3f}<{MIN_DEPTH_STD:.2f})"
    elif fg_coverage < MIN_FG_COVERAGE:
        reason = f"fg_too_small(cov={fg_coverage:.3f}<{MIN_FG_COVERAGE:.2f})"
    elif fg_coverage > MAX_FG_COVERAGE:
        reason = f"fg_too_large(cov={fg_coverage:.3f}>{MAX_FG_COVERAGE:.2f})"

    return filled_bin, {
        "eligible": bool(eligible),
        "reason": reason,
        "fg_coverage": round(fg_coverage, 4),
        "depth_std": round(depth_std, 4),
        "depth_range": round(depth_range, 4),
        "otsu_thresh": round(otsu, 4),
        "fg_thresh": round(thresh, 4),
    }


def apply_guided_filter(
    guide_rgb: np.ndarray,
    src_mask: np.ndarray,
    *,
    radius: int = GUIDED_FILTER_RADIUS,
    eps: float = GUIDED_FILTER_EPS,
) -> np.ndarray:
    """Fast edge-aware Guided Filter (He et al.) in pure NumPy/OpenCV box filters."""
    rgb = np.asarray(guide_rgb, dtype=np.float32)
    if rgb.max() > 1.5:
        rgb = rgb / 255.0
    # Luminance guidance channel (BT.709)
    guide = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    p = np.clip(np.asarray(src_mask, dtype=np.float32), 0.0, 1.0)

    mean_i = _box_filter_f32(guide, radius)
    mean_p = _box_filter_f32(p, radius)
    corr_i = _box_filter_f32(guide * guide, radius)
    corr_ip = _box_filter_f32(guide * p, radius)

    var_i = np.maximum(0.0, corr_i - mean_i * mean_i)
    cov_ip = corr_ip - mean_i * mean_p

    a = cov_ip / (var_i + float(eps))
    b = mean_p - a * mean_i

    mean_a = _box_filter_f32(a, radius)
    mean_b = _box_filter_f32(b, radius)

    q = mean_a * guide + mean_b
    return np.clip(q, 0.0, 1.0).astype(np.float32)


def feather_mask(mask: np.ndarray, sigma_px: float = ALPHA_FEATHER_PX) -> np.ndarray:
    """Apply subtle Gaussian feathering to alpha mask edges."""
    return np.clip(_gaussian_blur_f32(np.clip(mask, 0.0, 1.0), sigma_px), 0.0, 1.0).astype(np.float32)


def decontaminate_edge_colors(
    rgb: np.ndarray,
    alpha: np.ndarray,
    *,
    pull_strength: float = 0.85,
    radius_px: int = 8,
) -> np.ndarray:
    """Pull solid interior foreground RGB outward into semi-transparent edge pixels (`0.05 < a < 0.95`)
    to eliminate dark/bright background fringe halos around hair and shoulders."""
    out = rgb.astype(np.float32).copy()
    a = np.clip(alpha.astype(np.float32), 0.0, 1.0)
    solid = (a >= 0.95).astype(np.float32)
    edge = (a > 0.05) & (a < 0.95)
    if not np.any(edge) or not np.any(solid > 0.5):
        return np.clip(out, 0.0, 255.0).astype(np.uint8)

    w_blur = _box_filter_f32(solid, radius_px)
    valid = w_blur > 1e-4
    est = np.zeros_like(out)
    for c in range(3):
        c_blur = _box_filter_f32(out[..., c] * solid, radius_px)
        est[..., c] = np.where(valid, c_blur / np.maximum(w_blur, 1e-4), out[..., c])

    blend = float(pull_strength)
    for c in range(3):
        out[..., c] = np.where(edge & valid, out[..., c] * (1.0 - blend) + est[..., c] * blend, out[..., c])
    return np.clip(out, 0.0, 255.0).astype(np.uint8)


def create_foreground_cutout_rgba(
    rgb: np.ndarray,
    binary_mask: np.ndarray,
    *,
    guided_radius: int = GUIDED_FILTER_RADIUS,
    guided_eps: float = GUIDED_FILTER_EPS,
    feather_px: float = ALPHA_FEATHER_PX,
) -> Tuple[np.ndarray, np.ndarray]:
    """Refine binary mask with Guided Filter + 1.5px feather + boundary color decontamination."""
    refined = apply_guided_filter(rgb, binary_mask.astype(np.float32), radius=guided_radius, eps=guided_eps)
    # Sharpen interior core while keeping anti-aliased edge transition intact
    core_boost = np.clip((refined - 0.12) / 0.76, 0.0, 1.0)
    alpha = feather_mask(core_boost, sigma_px=feather_px)
    clean_rgb = decontaminate_edge_colors(rgb, alpha)
    alpha_u8 = np.clip(np.round(alpha * 255.0), 0.0, 255.0).astype(np.uint8)
    rgba = np.dstack([clean_rgb, alpha_u8])
    return rgba, alpha


def _inpaint_push_pull_numpy(rgb: np.ndarray, mask_u8: np.ndarray) -> np.ndarray:
    """Deterministic multi-scale weighted diffusion fallback when OpenCV is unavailable."""
    img = rgb.astype(np.float32).copy()
    hole = (mask_u8 > 0).astype(np.float32)
    known = 1.0 - hole
    if not np.any(hole > 0.5) or not np.any(known > 0.5):
        return rgb.copy()

    # Build ambient weighted estimate across decreasing blur scales so distant holes fill smoothly
    filled = img.copy()
    global_mean = np.array(
        [float(img[..., c][known > 0.5].mean()) for c in range(3)],
        dtype=np.float32,
    )
    h, w = hole.shape
    scale = 4 if h * w > 260_000 else 1
    if scale > 1:
        sw, sh = max(16, w // scale), max(16, h // scale)
        img_s = _resize_rgb(rgb, sw, sh, cubic=False).astype(np.float32)
        known_s = (_resize_gray_f32(known, sw, sh, cubic=False) > 0.5).astype(np.float32)
    else:
        img_s = img.copy()
        known_s = known.copy()

    cur_img = img_s.copy()
    cur_w = known_s.copy()
    for rad in (24, 12, 6, 3, 1):
        w_b = _box_filter_f32(cur_w, rad)
        nxt = np.empty_like(cur_img)
        for c in range(3):
            c_b = _box_filter_f32(cur_img[..., c] * cur_w, rad)
            est = np.where(w_b > 1e-4, c_b / np.maximum(w_b, 1e-4), global_mean[c])
            nxt[..., c] = np.where(known_s > 0.5, img_s[..., c], est)
        cur_img = nxt
        cur_w = np.clip(np.maximum(known_s, (w_b > 1e-4).astype(np.float32)), 0.0, 1.0)

    if scale > 1:
        upscaled = _resize_rgb(np.clip(cur_img, 0.0, 255.0).astype(np.uint8), w, h, cubic=True).astype(np.float32)
        filled = np.where(hole[..., None] > 0.5, upscaled, img)
    else:
        filled = np.where(hole[..., None] > 0.5, cur_img, img)

    return np.clip(filled, 0.0, 255.0).astype(np.uint8)


def inpaint_background_opencv_fallback(
    rgb: np.ndarray,
    dilated_mask_u8: np.ndarray,
    *,
    inpaint_radius: int = 7,
) -> Tuple[np.ndarray, str]:
    """Deterministic OpenCV Telea inpainting blended with low-frequency ambient fill (plus NumPy fallback)."""
    mask = (np.asarray(dilated_mask_u8) > 0).astype(np.uint8)
    if not np.any(mask):
        return rgb.copy(), "opencv_telea"

    if HAS_CV2 and cv2 is not None:
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        telea_bgr = cv2.inpaint(bgr, mask * 255, inpaintRadius=int(inpaint_radius), flags=cv2.INPAINT_TELEA)
        telea_rgb = cv2.cvtColor(telea_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
        ambient = _gaussian_blur_rgb_u8(telea_rgb.astype(np.uint8), sigma=18.0).astype(np.float32)
        blended = np.clip(0.72 * telea_rgb + 0.28 * ambient, 0.0, 255.0).astype(np.uint8)
        return blended, "opencv_telea"

    # Pure-NumPy multi-scale diffusion fallback when OpenCV wheel isn't present in local test env
    diffused = _inpaint_push_pull_numpy(rgb, mask)
    ambient = _gaussian_blur_rgb_u8(diffused, sigma=14.0).astype(np.float32)
    blended = np.clip(0.74 * diffused.astype(np.float32) + 0.26 * ambient, 0.0, 255.0).astype(np.uint8)
    return blended, "opencv_telea"


def normalize_lama_output(
    out: Any,
    target_w: int,
    target_h: int,
) -> np.ndarray:
    """Safely normalize LaMa ONNX output supporting BOTH NCHW and NHWC layouts
    and auto-detecting `[0..1]` vs `[0..255]` scale so outputs NEVER white-wash or underflow."""
    arr = np.asarray(out, dtype=np.float32)
    while arr.ndim > 3:
        arr = arr[0]
    if arr.ndim != 3:
        raise ValueError(f"Unexpected LaMa output ndim={arr.ndim} shape={arr.shape}")
    # Support both CHW (3, H, W) and HWC (H, W, 3)
    if arr.shape[0] == 3 and arr.shape[-1] != 3:
        arr = np.transpose(arr, (1, 2, 0))
    elif arr.shape[-1] != 3:
        raise ValueError(f"Unexpected LaMa channel shape={arr.shape}")
    if not np.isfinite(arr).all():
        arr = np.nan_to_num(arr, nan=0.0, posinf=255.0, neginf=0.0)
    if float(np.nanmax(arr)) <= 1.5:
        arr = arr * 255.0
    patch_u8 = np.clip(arr, 0.0, 255.0).astype(np.uint8)
    if patch_u8.shape[0] != target_h or patch_u8.shape[1] != target_w:
        patch_u8 = _resize_rgb(patch_u8, target_w, target_h, cubic=True)
    return patch_u8


def _run_lama_session(session: Any, rgb: np.ndarray, dilated_mask_u8: np.ndarray) -> np.ndarray:
    inputs = session.get_inputs()
    target_h, target_w = DEFAULT_LAMA_SIZE, DEFAULT_LAMA_SIZE
    img_inp = None
    mask_inp = None
    for inp in inputs:
        low = inp.name.lower()
        ch = inp.shape[1] if len(inp.shape) == 4 and isinstance(inp.shape[1], int) else None
        if "mask" in low or "msk" in low or ch == 1:
            mask_inp = inp
        else:
            img_inp = inp
    if img_inp is None and inputs:
        img_inp = inputs[0]
    if mask_inp is None and len(inputs) > 1:
        mask_inp = inputs[1]
    if img_inp is None or mask_inp is None:
        raise RuntimeError(f"Unexpected LaMa ONNX inputs: {[i.name for i in inputs]}")

    if len(img_inp.shape) == 4:
        if isinstance(img_inp.shape[2], int) and img_inp.shape[2] > 0:
            target_h = int(img_inp.shape[2])
        if isinstance(img_inp.shape[3], int) and img_inp.shape[3] > 0:
            target_w = int(img_inp.shape[3])

    rgb_r = _resize_rgb(rgb, target_w, target_h, cubic=True).astype(np.float32) / 255.0
    m_f = _resize_gray_f32((dilated_mask_u8 > 0).astype(np.float32), target_w, target_h, cubic=False)
    m_bin = (m_f >= 0.5).astype(np.float32)

    img_t = np.transpose(rgb_r, (2, 0, 1))[None, ...].astype(np.float32)
    mask_t = m_bin[None, None, ...].astype(np.float32)
    out = session.run(None, {img_inp.name: img_t, mask_inp.name: mask_t})[0]
    h, w = rgb.shape[:2]
    return normalize_lama_output(out, target_w=w, target_h=h)


def composite_inpainted_background(
    original_rgb: np.ndarray,
    inpainted_rgb: np.ndarray,
    dilated_mask_u8: np.ndarray,
    *,
    feather_px: float = INPAINT_BLEND_FEATHER_PX,
) -> np.ndarray:
    """Blend inpainted patch cleanly onto full-resolution original background over the dilated zone
    using a smooth Gaussian feather so unmasked background areas stay 100% razor-sharp."""
    orig = original_rgb.astype(np.float32)
    inp = np.asarray(inpainted_rgb, dtype=np.float32)
    if inp.shape[:2] != orig.shape[:2]:
        inp = _resize_rgb(np.clip(inp, 0.0, 255.0).astype(np.uint8), orig.shape[1], orig.shape[0], cubic=True).astype(np.float32)
    # Feather outward smoothly so there is zero hard seam around the 16px dilated boundary
    blend = feather_mask((dilated_mask_u8 > 0).astype(np.float32), sigma_px=max(1.0, float(feather_px) * 0.45))
    blend = np.maximum(blend, (dilated_mask_u8 > 0).astype(np.float32) * 0.96)
    blend = np.clip(blend, 0.0, 1.0)[..., None]
    out = orig * (1.0 - blend) + inp * blend
    return np.clip(out, 0.0, 255.0).astype(np.uint8)


def _is_inpainted_output_valid(rgb: np.ndarray, min_mean_luma: float = MIN_INPAINT_MEAN_LUMA) -> Tuple[bool, float]:
    if rgb is None or rgb.size == 0 or not np.isfinite(rgb).all():
        return False, 0.0
    luma = 0.2126 * rgb[..., 0].astype(np.float32) + 0.7152 * rgb[..., 1].astype(np.float32) + 0.0722 * rgb[..., 2].astype(np.float32)
    mean_l = float(luma.mean())
    return (mean_l >= float(min_mean_luma)), round(mean_l, 2)


def is_text_behind_subject_eligible(depth_meta: Optional[Dict[str, Any]]) -> bool:
    """Return True strictly when ALL 3 geometric legibility gates pass for Text-Behind-Subject."""
    if not isinstance(depth_meta, dict) or depth_meta.get("ready") is not True:
        return False
    cov = float(depth_meta.get("fg_coverage") or 0.0)
    top_y = float(depth_meta.get("fg_top_y") if depth_meta.get("fg_top_y") is not None else 0.0)
    upper_cov = float(
        depth_meta.get("fg_upper_band_coverage")
        if depth_meta.get("fg_upper_band_coverage") is not None
        else 1.0
    )
    return (
        TEXT_BEHIND_MIN_FG_COV <= cov <= TEXT_BEHIND_MAX_FG_COV
        and top_y >= TEXT_BEHIND_MIN_FG_TOP_Y
        and upper_cov <= TEXT_BEHIND_MAX_UPPER_BAND_COV
    )


def compute_edge_contact_anchors(
    fg_mask: np.ndarray,
    *,
    strip_px: int = BORDER_STRIP_PX,
    touch_ratio: float = BORDER_TOUCH_RATIO,
) -> Dict[str, Any]:
    """Inspect 8px border strips of `fg_mask > 0.5` to detect frame-edge contact, centroid,
    1st-percentile topmost foreground `fg_top_y`, and upper display-title band coverage."""
    m = np.asarray(fg_mask) > 0.5
    h, w = m.shape
    s = max(1, min(int(strip_px), h // 2, w // 2))

    touches_top = bool(float(np.mean(m[:s, :])) > touch_ratio)
    touches_bottom = bool(float(np.mean(m[h - s :, :])) > touch_ratio)
    touches_left = bool(float(np.mean(m[:, :s])) > touch_ratio)
    touches_right = bool(float(np.mean(m[:, w - s :])) > touch_ratio)

    ys, xs = np.where(m)
    if xs.size > 0 and ys.size > 0:
        fg_cx = float(np.mean(xs)) / max(1.0, float(w - 1))
        fg_cy = float(np.mean(ys)) / max(1.0, float(h - 1))
        # 1st-percentile topmost foreground pixel (ignores stray 1px noise!)
        fg_top_y = float(np.percentile(ys, 1.0)) / max(1.0, float(h - 1))
    else:
        fg_cx, fg_cy, fg_top_y = 0.5, 0.5, 1.0

    # Fraction of pixels inside upper display-title zone: y in [0.16, 0.36], x in [0.12, 0.88]
    y0 = max(0, int(round(h * 0.16)))
    y1 = max(y0 + 1, min(h, int(round(h * 0.36))))
    x0 = max(0, int(round(w * 0.12)))
    x1 = max(x0 + 1, min(w, int(round(w * 0.88))))
    fg_upper_band_coverage = float(np.mean(m[y0:y1, x0:x1]))

    return {
        "touches_bottom": touches_bottom,
        "touches_top": touches_top,
        "touches_left": touches_left,
        "touches_right": touches_right,
        "fg_cx": round(float(np.clip(fg_cx, 0.0, 1.0)), 4),
        "fg_cy": round(float(np.clip(fg_cy, 0.0, 1.0)), 4),
        "fg_top_y": round(float(np.clip(fg_top_y, 0.0, 1.0)), 4),
        "fg_upper_band_coverage": round(float(np.clip(fg_upper_band_coverage, 0.0, 1.0)), 4),
    }


def select_camera_move(
    scene_index: int,
    anchors: Dict[str, Any],
    prev_move: Optional[str] = None,
) -> str:
    """Assign deterministic varied 3D camera move respecting edge contacts & never repeating consecutively."""
    touches_bottom = bool(anchors.get("touches_bottom"))
    touches_left = bool(anchors.get("touches_left"))
    touches_right = bool(anchors.get("touches_right"))

    candidates: List[str] = []
    for move in CAMERA_MOVES:
        # Skip pedestal_rise when subject touches bottom (prevents severing torso/hands)
        if move == "pedestal_rise" and touches_bottom:
            continue
        # Avoid pulling away from a locked horizontal side if the opposite edge is open
        if move == "truck_right_reveal" and touches_left and not touches_right:
            continue
        if move == "truck_left_reveal" and touches_right and not touches_left:
            continue
        candidates.append(move)

    if not candidates:
        candidates = ["dolly_in_orbit", "rack_focus_push"]

    non_repeat = [m for m in candidates if m != prev_move]
    pool = non_repeat if non_repeat else candidates
    return pool[int(scene_index) % len(pool)]


def _mark_scene_depth_disabled(scene: Dict[str, Any], *, mode: str = "depth_zoom_only", reason: str = "") -> Dict[str, Any]:
    meta: Dict[str, Any] = {
        "ready": False,
        "mode": mode,
        "fg_url": None,
        "bg_inpaint_url": None,
        "bg_inpaint_bokeh_url": None,
        "fg_coverage": 0.0,
        "fg_cx": 0.5,
        "fg_cy": 0.5,
        "fg_top_y": 1.0,
        "fg_upper_band_coverage": 0.0,
        "touches_bottom": False,
        "touches_top": False,
        "touches_left": False,
        "touches_right": False,
        "camera_move": "dolly_in_orbit",
    }
    if reason:
        meta["reason"] = reason
    scene["depth_3d"] = meta
    return meta


def ensure_bg_inpaint_bokeh(
    bg_path: Path,
    bokeh_path: Path,
    *,
    sigma: float = 4.0,
) -> Path:
    """Create optical bokeh pre-blurred sibling `SceneXX_bg_inpaint_bokeh.jpg` (~0.04s CPU)
    so Remotion avoids recomputing CSS `filter: blur(...)` 6x per frame under `CameraMotionBlur`."""
    with Image.open(bg_path) as im:
        rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)
    if HAS_CV2 and cv2 is not None:
        blurred = cv2.GaussianBlur(rgb, (0, 0), sigmaX=float(sigma), sigmaY=float(sigma))
    else:
        blurred = np.asarray(
            Image.fromarray(rgb, mode="RGB").filter(ImageFilter.GaussianBlur(radius=float(sigma))),
            dtype=np.uint8,
        )
    Image.fromarray(blurred, mode="RGB").save(bokeh_path, format="JPEG", quality=90, optimize=True)
    return bokeh_path


def process_episode_depth_parallax(
    scenes: Sequence[Dict[str, Any]],
    assets_dir: str | Path,
    slug: str,
    *,
    is_short: bool = True,
    public_dir: str | Path = "public",
    cache_dir: Optional[str | Path] = None,
    depth_runner: Optional[DepthRunnerFn] = None,
    lama_runner: Optional[LamaRunnerFn] = None,
    depth_session_factory: Optional[Callable[[], Any]] = None,
    lama_session_factory: Optional[Callable[[], Any]] = None,
    intra_op_threads: int = 4,
    dilate_radius_px: int = INPAINT_DILATE_RADIUS_PX,
) -> Dict[str, Any]:
    """Two-pass sequential CPU ONNX processor attaching `depth_3d` metadata to eligible scenes.

    Pass A: Load Depth-Anything-V2 ONCE, compute depth + Guided-Filter RGBA foreground cutouts,
            explicitly `del depth_session; gc.collect()`.
    Pass B: Load LaMa ONCE, inpaint 16px-dilated-mask backgrounds (OpenCV Telea fallback if needed),
            explicitly `del lama_session; gc.collect()`.
    """
    t0 = time.monotonic()
    out_dir = Path(assets_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    pub_dir = Path(public_dir)
    c_dir = Path(cache_dir) if cache_dir else Path(DEFAULT_CACHE_DIR)

    summary_rows: List[Dict[str, Any]] = []
    # Intermediate records passed from Pass A to Pass B (lightweight numpy arrays popped as saved)
    eligible_jobs: List[Dict[str, Any]] = []
    reused_count = 0

    candidates: List[Tuple[int, Dict[str, Any], Path]] = []
    for idx, sc in enumerate(scenes):
        if not _is_scene_depth_candidate(sc, is_short=is_short):
            continue
        existing_d3 = sc.get("depth_3d") if isinstance(sc.get("depth_3d"), dict) else None
        if existing_d3 and existing_d3.get("ready") is True:
            fg_ref = str(existing_d3.get("fg_url") or "").strip()
            bg_ref = str(existing_d3.get("bg_inpaint_url") or "").strip()
            fg_ok = bool(fg_ref) and (pub_dir / _normalize_public_rel(fg_ref)).is_file()
            bg_ok = bool(bg_ref) and (pub_dir / _normalize_public_rel(bg_ref)).is_file()
            if fg_ok and bg_ok and depth_runner is None and lama_runner is None:
                sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
                bg_disk_path = pub_dir / _normalize_public_rel(bg_ref)
                bokeh_ref = str(existing_d3.get("bg_inpaint_bokeh_url") or "").strip()
                bokeh_ok = bool(bokeh_ref) and (pub_dir / _normalize_public_rel(bokeh_ref)).is_file()
                if not bokeh_ok:
                    bokeh_disk_path = out_dir / f"{sid}_bg_inpaint_bokeh.jpg"
                    try:
                        ensure_bg_inpaint_bokeh(bg_disk_path, bokeh_disk_path, sigma=4.0)
                        existing_d3["bg_inpaint_bokeh_url"] = _format_asset_rel_url(bokeh_disk_path, slug, pub_dir)
                    except Exception as exc:
                        print(f"[depth-3d] Bokeh backfill skipped on {sid}: {exc}", flush=True)
                reused_count += 1
                touches_cached = "".join(
                    ch for flag, ch in (
                        (bool(existing_d3.get("touches_top")), "T"),
                        (bool(existing_d3.get("touches_bottom")), "B"),
                        (bool(existing_d3.get("touches_left")), "L"),
                        (bool(existing_d3.get("touches_right")), "R"),
                    )
                    if flag
                ) or "-"
                summary_rows.append(
                    {
                        "scene_id": sid,
                        "fg_coverage": float(existing_d3.get("fg_coverage") or 0.0),
                        "fg_top_y": float(existing_d3.get("fg_top_y") if existing_d3.get("fg_top_y") is not None else 1.0),
                        "fg_upper_band_coverage": float(existing_d3.get("fg_upper_band_coverage") or 0.0),
                        "depth_std": float(existing_d3.get("depth_std") or 0.0),
                        "mode": "multiplane_3d(cached)",
                        "inpaint_backend": str(existing_d3.get("inpaint_backend") or "cached"),
                        "touches": touches_cached,
                        "camera_move": str(existing_d3.get("camera_move") or "-"),
                    }
                )
                continue
        img_p = _resolve_scene_image_path(sc, pub_dir)
        if img_p is None:
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            _mark_scene_depth_disabled(sc, mode="depth_zoom_only", reason="no_local_image")
            summary_rows.append(
                {
                    "scene_id": sid,
                    "fg_coverage": 0.0,
                    "depth_std": 0.0,
                    "mode": "depth_zoom_only",
                    "inpaint_backend": "-",
                    "touches": "-",
                    "camera_move": "-",
                }
            )
            continue
        candidates.append((idx, sc, img_p))

    if not candidates:
        elapsed = round(time.monotonic() - t0, 2)
        _print_depth_summary_table(summary_rows, elapsed_sec=elapsed, reused_count=reused_count, newly_decomposed=0)
        lama_n = sum(1 for r in summary_rows if str(r.get("inpaint_backend") or "") == "lama_onnx")
        telea_n = sum(1 for r in summary_rows if str(r.get("inpaint_backend") or "") == "opencv_telea")
        zoom_n = sum(1 for r in summary_rows if str(r.get("mode") or "") == "depth_zoom_only")
        return {
            "slug": slug,
            "elapsed_sec": elapsed,
            "ready_count": reused_count,
            "reused_count": reused_count,
            "newly_decomposed": 0,
            "lama_onnx": lama_n,
            "opencv_telea": telea_n,
            "depth_zoom_only": zoom_n,
            "rows": summary_rows,
        }

    # ------------------------------------------------------------------
    # PASS A: Depth-Anything-V2 + Eligibility Gate + Guided-Filter Matting
    # ------------------------------------------------------------------
    depth_session: Any = None
    active_depth_fn: Optional[DepthRunnerFn] = depth_runner
    if active_depth_fn is None:
        try:
            if depth_session_factory is not None:
                depth_session = depth_session_factory()
            else:
                d_path, d_status = resolve_depth_model_path(c_dir)
                if d_path is None:
                    raise RuntimeError(f"depth model unavailable ({d_status})")
                depth_session = _create_cpu_ort_session(d_path, intra_threads=intra_op_threads)
            active_depth_fn = lambda rgb_arr: _run_depth_session(depth_session, rgb_arr)
        except Exception as exc:
            print(f"[depth-3d] Depth-Anything-V2 unavailable ({exc}); keeping full-bleed editorial shots.", flush=True)
            for idx, sc, _img_p in candidates:
                sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
                _mark_scene_depth_disabled(sc, mode="depth_zoom_only", reason=f"depth_unavailable:{type(exc).__name__}")
                summary_rows.append(
                    {
                        "scene_id": sid,
                        "fg_coverage": 0.0,
                        "depth_std": 0.0,
                        "mode": "depth_zoom_only",
                        "inpaint_backend": "-",
                        "touches": "-",
                        "camera_move": "-",
                    }
                )
            elapsed = round(time.monotonic() - t0, 2)
            return {"slug": slug, "elapsed_sec": elapsed, "ready_count": 0, "rows": summary_rows}

    prev_camera_move: Optional[str] = None
    try:
        for idx, sc, img_p in candidates:
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            try:
                with Image.open(img_p) as im:
                    rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)
                h, w = rgb.shape[:2]
                raw_depth = active_depth_fn(rgb)
                depth_norm = normalize_depth_map(raw_depth, target_w=w, target_h=h)
                binary_fg, gate = build_depth_foreground_mask(depth_norm)
                if not gate["eligible"]:
                    meta = _mark_scene_depth_disabled(sc, mode="depth_zoom_only", reason=gate["reason"])
                    meta["fg_coverage"] = gate["fg_coverage"]
                    meta["depth_std"] = gate["depth_std"]
                    summary_rows.append(
                        {
                            "scene_id": sid,
                            "fg_coverage": gate["fg_coverage"],
                            "depth_std": gate["depth_std"],
                            "mode": "depth_zoom_only",
                            "inpaint_backend": "-",
                            "touches": "-",
                            "camera_move": "-",
                        }
                    )
                    continue

                rgba_fg, alpha_fg = create_foreground_cutout_rgba(rgb, binary_fg)
                fg_path = out_dir / f"{sid}_fg.png"
                Image.fromarray(rgba_fg, mode="RGBA").save(fg_path, format="PNG")

                dilated_mask = dilate_mask_circular(binary_fg, radius_px=dilate_radius_px)
                anchors = compute_edge_contact_anchors(binary_fg)
                cam_move = select_camera_move(idx, anchors, prev_move=prev_camera_move)
                prev_camera_move = cam_move

                eligible_jobs.append(
                    {
                        "idx": idx,
                        "scene": sc,
                        "sid": sid,
                        "rgb": rgb,
                        "binary_fg": binary_fg,
                        "alpha_fg": alpha_fg,
                        "dilated_mask": dilated_mask,
                        "fg_path": fg_path,
                        "anchors": anchors,
                        "gate": gate,
                        "camera_move": cam_move,
                    }
                )
            except Exception as exc:
                print(f"[depth-3d] Pass A error on {sid}: {exc}", flush=True)
                _mark_scene_depth_disabled(sc, mode="depth_zoom_only", reason=f"pass_a_error:{type(exc).__name__}")
                summary_rows.append(
                    {
                        "scene_id": sid,
                        "fg_coverage": 0.0,
                        "depth_std": 0.0,
                        "mode": "depth_zoom_only",
                        "inpaint_backend": "-",
                        "touches": "-",
                        "camera_move": "-",
                    }
                )
    finally:
        # Strict 16GB CI memory safety: release Depth-Anything-V2 BEFORE loading LaMa!
        active_depth_fn = None
        if depth_session is not None:
            del depth_session
            depth_session = None
        gc.collect()

    # ------------------------------------------------------------------
    # PASS B: Dilated-Mask LaMa Inpainting (with OpenCV Telea fallback)
    # ------------------------------------------------------------------
    lama_session: Any = None
    active_lama_fn: Optional[LamaRunnerFn] = lama_runner
    if eligible_jobs and active_lama_fn is None:
        try:
            if lama_session_factory is not None:
                lama_session = lama_session_factory()
            else:
                l_path, l_status = resolve_lama_model_path(c_dir)
                if l_path is None:
                    raise RuntimeError(f"lama model unavailable ({l_status})")
                lama_session = _create_cpu_ort_session(l_path, intra_threads=intra_op_threads)
            active_lama_fn = lambda rgb_arr, m_arr: _run_lama_session(lama_session, rgb_arr, m_arr)
        except Exception as exc:
            print(f"[depth-3d] LaMa fallback -> opencv_telea ({exc})", flush=True)
            active_lama_fn = None

    ready_count = 0
    try:
        for job in eligible_jobs:
            sid = job["sid"]
            sc = job["scene"]
            rgb = job["rgb"]
            dilated_mask = job["dilated_mask"]
            anchors = job["anchors"]
            gate = job["gate"]
            fg_path: Path = job["fg_path"]
            cam_move = job["camera_move"]

            inpaint_backend = "lama_onnx"
            inpainted_raw: Optional[np.ndarray] = None
            if active_lama_fn is not None:
                try:
                    cand_inpaint = active_lama_fn(rgb, dilated_mask)
                    ok_luma, mean_l = _is_inpainted_output_valid(cand_inpaint)
                    if ok_luma:
                        inpainted_raw = cand_inpaint
                    else:
                        print(f"[depth-3d] LaMa fallback -> opencv_telea (low_luma={mean_l} on {sid})", flush=True)
                except Exception as exc:
                    print(f"[depth-3d] LaMa fallback -> opencv_telea ({sid}: {exc})", flush=True)

            if inpainted_raw is None:
                inpainted_raw, inpaint_backend = inpaint_background_opencv_fallback(rgb, dilated_mask)

            composited_bg = composite_inpainted_background(rgb, inpainted_raw, dilated_mask)
            ok_final, final_mean = _is_inpainted_output_valid(composited_bg)
            if not ok_final:
                # Last safety guard: lift ambient background slightly to satisfy mean >= 18 without black void
                print(f"[depth-3d] Bg luminance rescue ({final_mean}) on {sid}", flush=True)
                composited_bg = np.clip(composited_bg.astype(np.float32) + 18.0, 0.0, 255.0).astype(np.uint8)

            bg_path = out_dir / f"{sid}_bg_inpaint.jpg"
            Image.fromarray(composited_bg, mode="RGB").save(bg_path, format="JPEG", quality=94, optimize=True)

            bokeh_path = out_dir / f"{sid}_bg_inpaint_bokeh.jpg"
            ensure_bg_inpaint_bokeh(bg_path, bokeh_path, sigma=4.0)

            fg_url = _format_asset_rel_url(fg_path, slug, pub_dir)
            bg_url = _format_asset_rel_url(bg_path, slug, pub_dir)
            bg_bokeh_url = _format_asset_rel_url(bokeh_path, slug, pub_dir)

            depth_meta: Dict[str, Any] = {
                "ready": True,
                "mode": "multiplane_3d",
                "fg_url": fg_url,
                "bg_inpaint_url": bg_url,
                "bg_inpaint_bokeh_url": bg_bokeh_url,
                "fg_coverage": gate["fg_coverage"],
                "fg_cx": anchors["fg_cx"],
                "fg_cy": anchors["fg_cy"],
                "fg_top_y": anchors["fg_top_y"],
                "fg_upper_band_coverage": anchors["fg_upper_band_coverage"],
                "touches_bottom": anchors["touches_bottom"],
                "touches_top": anchors["touches_top"],
                "touches_left": anchors["touches_left"],
                "touches_right": anchors["touches_right"],
                "camera_move": cam_move,
                "depth_std": gate["depth_std"],
                "inpaint_backend": inpaint_backend,
                "inpaint_dilate_px": int(dilate_radius_px),
            }
            sc["depth_3d"] = depth_meta
            ready_count += 1

            touches_str = "".join(
                ch for flag, ch in (
                    (anchors["touches_top"], "T"),
                    (anchors["touches_bottom"], "B"),
                    (anchors["touches_left"], "L"),
                    (anchors["touches_right"], "R"),
                )
                if flag
            ) or "-"
            summary_rows.append(
                {
                    "scene_id": sid,
                    "fg_coverage": gate["fg_coverage"],
                    "fg_top_y": anchors["fg_top_y"],
                    "fg_upper_band_coverage": anchors["fg_upper_band_coverage"],
                    "depth_std": gate["depth_std"],
                    "mode": "multiplane_3d",
                    "inpaint_backend": inpaint_backend,
                    "touches": touches_str,
                    "camera_move": cam_move,
                }
            )
            # Release large per-scene buffers eagerly
            job.pop("rgb", None)
            job.pop("binary_fg", None)
            job.pop("alpha_fg", None)
            job.pop("dilated_mask", None)
    finally:
        active_lama_fn = None
        if lama_session is not None:
            del lama_session
            lama_session = None
        gc.collect()

    elapsed = round(time.monotonic() - t0, 2)
    counts = _print_depth_summary_table(
        summary_rows,
        elapsed_sec=elapsed,
        reused_count=reused_count,
        newly_decomposed=ready_count,
    )
    return {
        "slug": slug,
        "elapsed_sec": elapsed,
        "ready_count": ready_count + reused_count,
        "reused_count": reused_count,
        "newly_decomposed": ready_count,
        **counts,
        "rows": summary_rows,
    }


def _print_depth_summary_table(
    rows: Sequence[Dict[str, Any]],
    *,
    elapsed_sec: float,
    reused_count: int = 0,
    newly_decomposed: int = 0,
) -> Dict[str, int]:
    lama_onnx = sum(1 for r in rows if str(r.get("inpaint_backend") or "") == "lama_onnx")
    opencv_telea = sum(1 for r in rows if str(r.get("inpaint_backend") or "") == "opencv_telea")
    depth_zoom_only = sum(1 for r in rows if str(r.get("mode") or "") == "depth_zoom_only")
    print(
        f"[depth-3d] Summary: reused={reused_count} newly_decomposed={newly_decomposed} "
        f"lama_onnx={lama_onnx} opencv_telea={opencv_telea} "
        f"depth_zoom_only={depth_zoom_only} elapsed={elapsed_sec:.2f}s",
        flush=True,
    )
    if rows:
        header = (
            f"{'Scene':<10} | {'Cov%':>6} | {'TopY':>5} | {'UpBand':>6} | {'Std':>5} | {'Mode':<21} | "
            f"{'Backend':<12} | {'Touch':<5} | Camera Move"
        )
        print(header, flush=True)
        print("-" * len(header), flush=True)
        for r in rows:
            print(
                f"{str(r.get('scene_id', '')):<10} | "
                f"{float(r.get('fg_coverage', 0.0)) * 100:>5.1f}% | "
                f"{float(r.get('fg_top_y', 1.0)):>5.2f} | "
                f"{float(r.get('fg_upper_band_coverage', 0.0)) * 100:>5.1f}% | "
                f"{float(r.get('depth_std', 0.0)):>5.3f} | "
                f"{str(r.get('mode', '')):<21} | "
                f"{str(r.get('inpaint_backend', '-')):<12} | "
                f"{str(r.get('touches', '-')):<5} | "
                f"{str(r.get('camera_move', '-'))}",
                flush=True,
            )
        print("-" * len(header), flush=True)
    return {
        "lama_onnx": lama_onnx,
        "opencv_telea": opencv_telea,
        "depth_zoom_only": depth_zoom_only,
    }


def _sync_props_file(props_path: Path, script: Dict[str, Any]) -> None:
    if not props_path.is_file():
        return
    props = json.loads(props_path.read_text(encoding="utf-8"))
    if isinstance(props, dict):
        props["script"] = script
        tmp = props_path.with_suffix(props_path.suffix + ".tmp")
        tmp.write_text(json.dumps(props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, props_path)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="CPU-only Depth-Anything-V2 + LaMa 3D Parallax Engine")
    parser.add_argument("--script", default="", help="Path to script.json")
    parser.add_argument("--props", default="", help="Path to Remotion props JSON (draft-props.json / remotion-props.json)")
    parser.add_argument("--slug", default="", help="Episode slug")
    parser.add_argument("--public-dir", default="public", help="Remotion public/ directory root")
    parser.add_argument("--assets-dir", default="", help="Override output directory for *_fg.png & *_bg_inpaint.jpg")
    parser.add_argument("--cache-dir", default="", help="Override ONNX model cache directory")
    parser.add_argument("--threads", type=int, default=4, help="ONNX CPU intra_op_num_threads")
    parser.add_argument("--force-short", action="store_true", help="Treat episode as vertical Short")
    parser.add_argument("--report-json", default="", help="Optional summary JSON output path")
    args = parser.parse_args(argv)

    script_data: Optional[Dict[str, Any]] = None
    props_data: Optional[Dict[str, Any]] = None
    script_path = Path(args.script) if args.script else None
    props_path = Path(args.props) if args.props else None

    if props_path is not None and props_path.is_file():
        props_data = json.loads(props_path.read_text(encoding="utf-8"))
        if isinstance(props_data, dict) and isinstance(props_data.get("script"), dict):
            script_data = props_data["script"]
    if script_data is None and script_path is not None and script_path.is_file():
        script_data = json.loads(script_path.read_text(encoding="utf-8"))
    if script_data is None:
        parser.error("Must provide an existing --props or --script JSON file")

    slug = args.slug.strip() or str(
        (props_data or {}).get("slug") or script_data.get("slug") or "episode"
    ).strip()
    platform = str((props_data or {}).get("platform") or script_data.get("platform") or "tiktok").strip().lower()
    is_short = bool(args.force_short) or (platform != "youtube")
    public_dir = Path(args.public_dir)
    assets_dir = Path(args.assets_dir) if args.assets_dir else (public_dir / "assets" / slug)
    scenes = script_data.get("scenes") if isinstance(script_data.get("scenes"), list) else []

    report = process_episode_depth_parallax(
        scenes,
        assets_dir=assets_dir,
        slug=slug,
        is_short=is_short,
        public_dir=public_dir,
        cache_dir=(args.cache_dir or None),
        intra_op_threads=max(1, int(args.threads)),
    )

    if script_path is not None and script_path.is_file():
        tmp_s = script_path.with_suffix(script_path.suffix + ".tmp")
        tmp_s.write_text(json.dumps(script_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp_s, script_path)
    if props_path is not None and props_path.is_file():
        if props_data is not None:
            props_data["script"] = script_data
            tmp_p = props_path.with_suffix(props_path.suffix + ".tmp")
            tmp_p.write_text(json.dumps(props_data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(tmp_p, props_path)
        else:
            _sync_props_file(props_path, script_data)

    if args.report_json:
        rp = Path(args.report_json)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return 0


if __name__ == "__main__":
    sys.exit(main())
