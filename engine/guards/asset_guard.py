"""
Deterministic Visual Asset & Face Guard (100% local & zero paid APIs).
Enforces:
- Absolute ban on primitive clipart & placeholder tokens/paths
- Real pixel luminance (>= 45 on Frame 0) & contrast std-dev (>= 22 on Frame 0)
- Real width resolution guard (>= 480px)
- Real OpenCV (Haar/DNN) or MediaPipe face & eye detection:
  - Rejects edge-clipped faces
  - Computes normalized eye/upper-face focalPoint {x, y} in [0..100]
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import os
from pathlib import Path
import re
from typing import Any, Mapping, Sequence

try:
    from PIL import Image, ImageStat  # type: ignore
    HAS_PIL = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore
    ImageStat = None  # type: ignore
    HAS_PIL = False

try:
    import numpy as np  # type: ignore
    HAS_NUMPY = True
except Exception:  # pragma: no cover
    np = None  # type: ignore
    HAS_NUMPY = False

try:
    import cv2  # type: ignore
    HAS_CV2 = True
except Exception:  # pragma: no cover
    cv2 = None  # type: ignore
    HAS_CV2 = False

try:
    import mediapipe as mp  # type: ignore
    HAS_MEDIAPIPE = True
except Exception:
    mp = None  # type: ignore
    HAS_MEDIAPIPE = False


DEFAULT_FRAME_ZERO_MIN_LUMINANCE: float = 45.0
DEFAULT_FRAME_ZERO_MIN_CONTRAST: float = 22.0
DEFAULT_MIN_IMAGE_WIDTH_PX: int = 480

BANNED_PLACEHOLDER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile("👤"),
    re.compile(r"avatar[-_ ]?placeholder", re.IGNORECASE),
    re.compile(r"default[-_ ]?user", re.IGNORECASE),
    re.compile(r"\bfallback[-_ ]?motif(?:svg)?\b", re.IGNORECASE),
    re.compile(r"\bgreek[-_ ]?column[-_ ]?(?:svg|fallback|clipart)\b", re.IGNORECASE),
    re.compile(r"\b(?:atom[-_ ]?book|stopwatch)[-_ ]?(?:svg|fallback|clipart)\b", re.IGNORECASE),
    re.compile(r"\bwrite_minimal_fallback_png\b", re.IGNORECASE),
    re.compile(r"\bprocedural[-_ ]?(?:svg|fallback)\b", re.IGNORECASE),
)

_SVG_CLIPART_FINGERPRINTS: tuple[str, ...] = (
    "FallbackMotifSvg",
    "avatar-placeholder",
    "default-user",
    "👤",
    'stroke="#D4AF37"',
)

_IMAGE_REF_KEYS: tuple[str, ...] = (
    "mediaPath",
    "asset_ref",
    "assetRef",
    "localPath",
    "imageUrl",
    "mediaUrl",
    "backgroundAsset",
)


@dataclass(frozen=True)
class AssetGuardResult:
    passed: bool
    reason: str
    fallback_technique_id: str | None
    width: int = 0
    height: int = 0
    mean_luminance: float = 0.0
    contrast_std: float = 0.0
    has_face: bool = False
    face_count: int = 0
    clipped_face: bool = False
    focal_point: dict[str, float] | None = None
    detector_backend: str = "none"
    face_boxes: tuple[tuple[int, int, int, int], ...] = field(default_factory=tuple)

    def to_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["face_boxes"] = [list(box) for box in self.face_boxes]
        return payload


def contains_banned_placeholder(*candidates: Any) -> str | None:
    """Return matching banned placeholder token/pattern string if found, else None."""
    for raw in candidates:
        if raw is None:
            continue
        text = str(raw)
        if not text:
            continue
        for pat in BANNED_PLACEHOLDER_PATTERNS:
            m = pat.search(text)
            if m:
                return m.group(0)
    return None


def _resolve_candidate_path(image_ref: str | Path, base_dir: str | Path | None = None) -> Path | None:
    raw = str(image_ref).strip()
    if not raw or raw.startswith(("http://", "https://", "data:")):
        return None
    p = Path(raw)
    if p.is_file():
        return p
    if base_dir is not None:
        rel = Path(base_dir) / raw.lstrip("/\\")
        if rel.is_file():
            return rel
    repo_root = Path(__file__).resolve().parent.parent.parent
    for candidate in (
        repo_root / raw.lstrip("/\\"),
        repo_root / "public" / raw.lstrip("/\\"),
    ):
        if candidate.is_file():
            return candidate
    return None


def _compute_luminance_and_contrast(gray_array: Any) -> tuple[float, float]:
    """Compute exact grayscale mean luminance (0..255) and population std dev contrast (0..255)."""
    if HAS_NUMPY and np is not None and isinstance(gray_array, np.ndarray):
        arr = gray_array.astype(np.float64, copy=False)
        return float(np.mean(arr)), float(np.std(arr))
    if HAS_PIL and Image is not None and ImageStat is not None and isinstance(gray_array, Image.Image):
        stat = ImageStat.Stat(gray_array.convert("L"))
        return float(stat.mean[0]), float(stat.stddev[0])
    raise RuntimeError("Pillow or NumPy is required to inspect image luminance and contrast.")


def _detect_faces_and_eyes_cv2(
    gray_np: Any,
    bgr_np: Any | None = None,
) -> tuple[list[tuple[int, int, int, int]], list[tuple[int, int, int, int]], str]:
    """Run real local OpenCV Haar/DNN face & eye detection (with optional MediaPipe)."""
    if not HAS_CV2 or cv2 is None or not HAS_NUMPY or np is None:
        raise RuntimeError(
            "OpenCV (cv2) is required for deterministic local face & eye focal-point inspection."
        )

    h, w = gray_np.shape[:2]
    # Try MediaPipe first if installed in runtime, otherwise local OpenCV Haar cascades
    if HAS_MEDIAPIPE and mp is not None and bgr_np is not None:
        try:
            rgb = cv2.cvtColor(bgr_np, cv2.COLOR_BGR2RGB)
            with mp.solutions.face_detection.FaceDetection(
                model_selection=1, min_detection_confidence=0.5
            ) as fd:
                res = fd.process(rgb)
                mp_boxes: list[tuple[int, int, int, int]] = []
                for det in (res.detections or []):
                    rb = det.location_data.relative_bounding_box
                    x0 = max(0, int(round(rb.xmin * w)))
                    y0 = max(0, int(round(rb.ymin * h)))
                    bw = max(1, int(round(rb.width * w)))
                    bh = max(1, int(round(rb.height * h)))
                    mp_boxes.append((x0, y0, bw, bh))
                if mp_boxes:
                    return mp_boxes, [], "mediapipe"
        except Exception:
            pass

    cascades_dir = getattr(cv2.data, "haarcascades", "")
    frontal_xml = os.path.join(cascades_dir, "haarcascade_frontalface_default.xml")
    alt2_xml = os.path.join(cascades_dir, "haarcascade_frontalface_alt2.xml")
    profile_xml = os.path.join(cascades_dir, "haarcascade_profileface.xml")
    eye_xml = os.path.join(cascades_dir, "haarcascade_eye.xml")

    min_face = max(24, int(min(w, h) * 0.08))
    eq_gray = cv2.equalizeHist(gray_np)

    faces_raw: list[tuple[int, int, int, int]] = []
    for xml_path in (frontal_xml, alt2_xml, profile_xml):
        if not os.path.isfile(xml_path):
            continue
        cascade = cv2.CascadeClassifier(xml_path)
        if cascade.empty():
            continue
        detected = cascade.detectMultiScale(
            eq_gray,
            scaleFactor=1.1,
            minNeighbors=4,
            minSize=(min_face, min_face),
        )
        if len(detected) > 0:
            faces_raw = [(int(x), int(y), int(fw), int(fh)) for (x, y, fw, fh) in detected]
            break

    eye_boxes: list[tuple[int, int, int, int]] = []
    if faces_raw and os.path.isfile(eye_xml):
        eye_cascade = cv2.CascadeClassifier(eye_xml)
        if not eye_cascade.empty():
            primary = max(faces_raw, key=lambda b: b[2] * b[3])
            fx, fy, fw, fh = primary
            upper_h = max(1, int(round(fh * 0.65)))
            roi = eq_gray[max(0, fy) : min(h, fy + upper_h), max(0, fx) : min(w, fx + fw)]
            if roi.size > 0:
                min_eye = max(10, int(fw * 0.10))
                eyes = eye_cascade.detectMultiScale(
                    roi,
                    scaleFactor=1.08,
                    minNeighbors=3,
                    minSize=(min_eye, min_eye),
                )
                for ex, ey, ew, eh in eyes:
                    eye_boxes.append((fx + int(ex), fy + int(ey), int(ew), int(eh)))

    return faces_raw, eye_boxes, "opencv_haar"


def _is_face_clipped_at_edge(
    box: tuple[int, int, int, int],
    img_w: int,
    img_h: int,
) -> bool:
    """Return True if a detected face bounding box is clipped/truncated at any image edge."""
    fx, fy, fw, fh = box
    edge_x = max(4, int(round(img_w * 0.015)))
    edge_y = max(4, int(round(img_h * 0.015)))

    if fx <= edge_x or fy <= edge_y:
        return True
    if (fx + fw) >= (img_w - edge_x) or (fy + fh) >= (img_h - edge_y):
        return True
    return False


def _compute_focal_point(
    faces: Sequence[tuple[int, int, int, int]],
    eyes: Sequence[tuple[int, int, int, int]],
    img_w: int,
    img_h: int,
) -> dict[str, float]:
    """Anchor focalPoint on eye centroid or upper-face centroid so head/eyes stay uncropped."""
    primary = max(faces, key=lambda b: b[2] * b[3])
    fx, fy, fw, fh = primary

    if eyes:
        cx = sum(ex + ew * 0.5 for (ex, _ey, ew, _eh) in eyes) / len(eyes)
        cy = sum(ey + eh * 0.5 for (_ex, ey, _ew, eh) in eyes) / len(eyes)
    else:
        cx = fx + fw * 0.5
        # Anchor slightly above vertical face center (~eye-line height 38% from top of face bbox)
        cy = fy + fh * 0.38

    pct_x = max(0.0, min(100.0, round((cx / max(1, img_w)) * 100.0, 2)))
    pct_y = max(0.0, min(100.0, round((cy / max(1, img_h)) * 100.0, 2)))
    return {"x": pct_x, "y": pct_y}


def inspect_image_asset(
    image_path: str | Path,
    *,
    is_frame_zero: bool = False,
    scene_index: int | None = None,
    min_width: int = DEFAULT_MIN_IMAGE_WIDTH_PX,
    min_luminance_frame_zero: float = DEFAULT_FRAME_ZERO_MIN_LUMINANCE,
    min_contrast_frame_zero: float = DEFAULT_FRAME_ZERO_MIN_CONTRAST,
    check_faces: bool = True,
    alt_or_metadata_text: str = "",
) -> AssetGuardResult:
    """
    Execute all deterministic quality, resolution, placeholder, luminance/contrast,
    and OpenCV/MediaPipe face/eye guards on a candidate scene image.
    """
    frame_zero = bool(is_frame_zero or scene_index == 0)
    raw_ref = str(image_path).strip()

    banned = contains_banned_placeholder(raw_ref, alt_or_metadata_text)
    if banned is not None:
        return AssetGuardResult(
            passed=False,
            reason=f"Banned placeholder/clipart token detected: {banned!r}",
            fallback_technique_id="clean_typography",
        )

    target = Path(raw_ref)
    if not target.is_file():
        return AssetGuardResult(
            passed=False,
            reason=f"Image file not found on disk: {raw_ref}",
            fallback_technique_id="clean_typography",
        )

    # Reject banned SVG placeholder content immediately
    if target.suffix.lower() == ".svg":
        try:
            svg_text = target.read_text(encoding="utf-8", errors="ignore")
        except OSError as exc:
            return AssetGuardResult(
                passed=False,
                reason=f"Cannot read SVG asset: {exc}",
                fallback_technique_id="clean_typography",
            )
        svg_banned = contains_banned_placeholder(svg_text)
        if svg_banned is not None:
            return AssetGuardResult(
                passed=False,
                reason=f"Banned placeholder markup in SVG: {svg_banned!r}",
                fallback_technique_id="clean_typography",
            )
        return AssetGuardResult(
            passed=False,
            reason="SVG procedural/vector image rejected by bitmap AssetGuard; switch scene to clean_typography.",
            fallback_technique_id="clean_typography",
        )

    if not HAS_PIL or Image is None:
        raise RuntimeError("Pillow is required to inspect candidate image pixels.")

    try:
        with Image.open(target) as pil_img:
            pil_img.load()
            width, height = pil_img.size
            gray_pil = pil_img.convert("L")
            rgb_pil = pil_img.convert("RGB")
    except Exception as exc:
        return AssetGuardResult(
            passed=False,
            reason=f"Corrupt or unreadable image ({exc})",
            fallback_technique_id="clean_typography",
        )

    if width < int(min_width):
        return AssetGuardResult(
            passed=False,
            reason=f"Image width {width}px < minimum required {int(min_width)}px.",
            fallback_technique_id="clean_typography",
            width=width,
            height=height,
        )

    gray_np = np.asarray(gray_pil) if HAS_NUMPY and np is not None else gray_pil
    mean_lum, contrast_std = _compute_luminance_and_contrast(gray_np)

    if frame_zero:
        if mean_lum < float(min_luminance_frame_zero):
            return AssetGuardResult(
                passed=False,
                reason=(
                    f"Frame 0 luminance {mean_lum:.2f} < minimum {min_luminance_frame_zero:.1f}; "
                    "dark/black lead-in image rejected."
                ),
                fallback_technique_id="clean_typography",
                width=width,
                height=height,
                mean_luminance=round(mean_lum, 3),
                contrast_std=round(contrast_std, 3),
            )
        if contrast_std < float(min_contrast_frame_zero):
            return AssetGuardResult(
                passed=False,
                reason=(
                    f"Frame 0 contrast std-dev {contrast_std:.2f} < minimum {min_contrast_frame_zero:.1f}; "
                    "flat/low-contrast image rejected."
                ),
                fallback_technique_id="clean_typography",
                width=width,
                height=height,
                mean_luminance=round(mean_lum, 3),
                contrast_std=round(contrast_std, 3),
            )

    if not check_faces:
        return AssetGuardResult(
            passed=True,
            reason="Passed pixel resolution, luminance, and contrast checks.",
            fallback_technique_id=None,
            width=width,
            height=height,
            mean_luminance=round(mean_lum, 3),
            contrast_std=round(contrast_std, 3),
            detector_backend="skipped",
        )

    bgr_np = None
    if HAS_CV2 and cv2 is not None and HAS_NUMPY and np is not None:
        rgb_np = np.asarray(rgb_pil)
        bgr_np = rgb_np[:, :, ::-1].copy()

    faces, eyes, backend = _detect_faces_and_eyes_cv2(gray_np, bgr_np=bgr_np)
    if faces:
        clipped = any(_is_face_clipped_at_edge(box, width, height) for box in faces)
        if clipped:
            return AssetGuardResult(
                passed=False,
                reason="Detected face bounding box is clipped at frame border; request replacement or use clean_typography.",
                fallback_technique_id="clean_typography",
                width=width,
                height=height,
                mean_luminance=round(mean_lum, 3),
                contrast_std=round(contrast_std, 3),
                has_face=True,
                face_count=len(faces),
                clipped_face=True,
                detector_backend=backend,
                face_boxes=tuple(faces),
            )
        focal = _compute_focal_point(faces, eyes, width, height)
        return AssetGuardResult(
            passed=True,
            reason=f"Verified portrait image ({len(faces)} unclipped face(s)); focalPoint={focal}.",
            fallback_technique_id=None,
            width=width,
            height=height,
            mean_luminance=round(mean_lum, 3),
            contrast_std=round(contrast_std, 3),
            has_face=True,
            face_count=len(faces),
            clipped_face=False,
            focal_point=focal,
            detector_backend=backend,
            face_boxes=tuple(faces),
        )

    return AssetGuardResult(
        passed=True,
        reason="Verified image asset (no human faces detected; geometry/resolution/contrast valid).",
        fallback_technique_id=None,
        width=width,
        height=height,
        mean_luminance=round(mean_lum, 3),
        contrast_std=round(contrast_std, 3),
        has_face=False,
        face_count=0,
        clipped_face=False,
        focal_point=None,
        detector_backend=backend,
    )


def validate_scene_asset(
    scene: dict[str, Any],
    *,
    scene_index: int = 0,
    base_dir: str | Path | None = None,
    min_width: int = DEFAULT_MIN_IMAGE_WIDTH_PX,
) -> AssetGuardResult:
    """
    Inspect a scene's image candidate(s), persist verified `focalPoint` into scene JSON,
    or clear invalid image refs and force `technique_id = 'clean_typography'`.
    """
    is_frame_zero = bool(scene.get("is_frame_zero") or scene_index == 0)

    # Check text fields/assets for banned placeholder tokens before even reading files
    candidate_refs = [scene.get(k) for k in _IMAGE_REF_KEYS if scene.get(k)]
    banned = contains_banned_placeholder(
        *candidate_refs,
        scene.get("fallback_motif"),
        scene.get("motif"),
        scene.get("imageAlt"),
    )
    if banned is not None:
        for k in _IMAGE_REF_KEYS:
            if k in scene:
                scene[k] = None
        scene["technique_id"] = "clean_typography"
        scene["asset_guard_passed"] = False
        scene["asset_guard_reason"] = f"Banned placeholder detected: {banned!r}"
        return AssetGuardResult(
            passed=False,
            reason=scene["asset_guard_reason"],
            fallback_technique_id="clean_typography",
        )

    raw_ref = None
    for k in _IMAGE_REF_KEYS:
        val = scene.get(k)
        if isinstance(val, str) and val.strip():
            raw_ref = val.strip()
            break

    if raw_ref is None and isinstance(scene.get("assets"), list):
        for asset in scene["assets"]:
            if isinstance(asset, dict):
                a_ref = asset.get("localPath") or asset.get("filename")
                if isinstance(a_ref, str) and a_ref.strip():
                    raw_ref = a_ref.strip()
                    break

    if not raw_ref:
        scene["asset_guard_passed"] = None
        return AssetGuardResult(
            passed=True,
            reason="Scene has no image asset reference; text/typography layout permitted.",
            fallback_technique_id=None,
        )

    resolved = _resolve_candidate_path(raw_ref, base_dir=base_dir)
    if resolved is None:
        for k in _IMAGE_REF_KEYS:
            if scene.get(k) is not None:
                scene[k] = None
        scene["technique_id"] = "clean_typography"
        scene["asset_guard_passed"] = False
        scene["asset_guard_reason"] = f"Missing/unresolvable candidate image: {raw_ref}"
        return AssetGuardResult(
            passed=False,
            reason=scene["asset_guard_reason"],
            fallback_technique_id="clean_typography",
        )

    result = inspect_image_asset(
        resolved,
        is_frame_zero=is_frame_zero,
        scene_index=scene_index,
        min_width=min_width,
        alt_or_metadata_text=str(scene.get("imageAlt") or scene.get("imagePrompt") or ""),
    )

    if not result.passed:
        for k in _IMAGE_REF_KEYS:
            if scene.get(k) is not None:
                scene[k] = None
        if isinstance(scene.get("assets"), list):
            for asset in scene["assets"]:
                if isinstance(asset, dict):
                    asset.pop("localPath", None)
                    asset.pop("filename", None)
                    asset.pop("focalPoint", None)
        scene.pop("focalPoint", None)
        scene["technique_id"] = "clean_typography"
        scene["asset_guard_passed"] = False
        scene["asset_guard_reason"] = result.reason
    else:
        scene["asset_guard_passed"] = True
        scene["asset_guard_reason"] = result.reason
        if result.focal_point is not None:
            scene["focalPoint"] = result.focal_point
            if isinstance(scene.get("visual_payload"), dict):
                scene["visual_payload"]["focalPoint"] = result.focal_point
            if isinstance(scene.get("assets"), list):
                for asset in scene["assets"]:
                    if isinstance(asset, dict) and (asset.get("localPath") or asset.get("filename")):
                        asset["focalPoint"] = result.focal_point

    return result
