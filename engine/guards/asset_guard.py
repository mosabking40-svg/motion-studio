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
DEFAULT_MIN_IMAGE_WIDTH_PX: int = 1080
DEFAULT_MIN_IMAGE_HEIGHT_PX: int = 200

BANNED_OFF_TOPIC_LIFESTYLE_RE = re.compile(
    r"\b(coffee|cafe|cappuccino|espresso|latte|barista|cafe[-_ ]?chair|coffee[-_ ]?shop|"
    r"sleeping[-_ ]?office|napping|beach|bikini|vacation|resort|selfie|yoga|"
    r"smoothie|salad|cupcake|cocktail|nightclub)\b",
    re.IGNORECASE,
)

_BANNED_TEXT_POSTER_RE = re.compile(
    r"\b(do\s+more|never\s+give\s+up|work\s+hard|hustle|grind|believe\s+in\s+yourself|"
    r"stay\s+positive|motivational\s+quote|inspirational\s+quote|quote\s+poster|"
    r"neon\s+sign|typography\s+poster|lettering|word\s+art|chalkboard\s+quote)\b",
    re.IGNORECASE,
)


def _is_text_heavy_motivational_stock(
    alt_or_metadata_text: str,
    gray_np: Any | None = None,
) -> tuple[bool, str]:
    """Reject text-heavy motivational stock photos (e.g. 'DO MORE.') via metadata & edge-banner density."""
    if alt_or_metadata_text and _BANNED_TEXT_POSTER_RE.search(alt_or_metadata_text):
        return (
            True,
            f"Text-heavy motivational stock image rejected by metadata: {alt_or_metadata_text[:80]!r}",
        )
    if HAS_CV2 and cv2 is not None and HAS_NUMPY and np is not None and gray_np is not None:
        try:
            h, w = gray_np.shape[:2]
            if h >= 120 and w >= 120:
                # Focus on center 60% where motivational poster text overlays sit
                cy0, cy1 = int(h * 0.2), int(h * 0.8)
                cx0, cx1 = int(w * 0.15), int(w * 0.85)
                roi = gray_np[cy0:cy1, cx0:cx1]
                # High-contrast binary edges typical of crisp overlaid typography
                edges = cv2.Canny(roi, 140, 260)
                kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 3))
                closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)
                num_labels, _, stats, _ = cv2.connectedComponentsWithStats(closed)
                text_like_bands = 0
                roi_area = float(max(1, roi.shape[0] * roi.shape[1]))
                for idx in range(1, num_labels):
                    bw = int(stats[idx, cv2.CC_STAT_WIDTH])
                    bh = int(stats[idx, cv2.CC_STAT_HEIGHT])
                    area = int(stats[idx, cv2.CC_STAT_AREA])
                    if bw >= roi.shape[1] * 0.18 and 10 <= bh <= roi.shape[0] * 0.28 and (area / roi_area) >= 0.015:
                        # Verify sharp bimodal intensity (text vs solid background)
                        patch = roi[
                            int(stats[idx, cv2.CC_STAT_TOP]) : int(stats[idx, cv2.CC_STAT_TOP] + bh),
                            int(stats[idx, cv2.CC_STAT_LEFT]) : int(stats[idx, cv2.CC_STAT_LEFT] + bw),
                        ]
                        if patch.size > 0 and float(np.std(patch)) >= 58.0:
                            text_like_bands += 1
                if text_like_bands >= 3:
                    return (
                        True,
                        f"Text-heavy stock photo rejected (detected {text_like_bands} high-contrast text bands).",
                    )
        except Exception:
            pass
    return False, ""

_DOCUMENTARY_SERIOUS_TOPIC_RE = re.compile(
    r"\b(bank|banking|finance|financial|crisis|crash|market|trading|trader|stock|economy|"
    r"economic|history|historical|earthquake|collapse|empire|ledger|archive|newspaper|law|"
    r"psychology|decision|risk|loss)\b|"
    r"(?:بنك|مصرف|مال|أزمة|انهيار|سوق|بورصة|تداول|اقتصاد|تاريخ|زلزال|خسارة|إفلاس|وثيقة|أرشيف)",
    re.IGNORECASE,
)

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

_PORTRAIT_INTENT_RE = re.compile(
    r"\b(?:portrait|headshot|face|person|man|woman|boy|girl|psychologist|philosopher|author|"
    r"scientist|king|emperor|ruler|thinker|speaker|human|close[- ]up\s+face)\b|"
    r"(?:بورتريه|وجه|شخص|رجل|امرأة|عالم|فيلسوف|مؤلف|ملك|حاكم|مفكر|قائد)",
    re.IGNORECASE,
)

_HISTORICAL_OR_OBJECT_TOPIC_RE = re.compile(
    r"\b(?:tulip|bulb|flower|gold|coin|currency|market|crash|bubble|bank|ledger|chart|clock|"
    r"hourglass|book|library|archive|document|scroll|manuscript|map|compass|chess|mirror|scale|"
    r"balance|architecture|building|column|museum|history|historical|ancient|medieval|century|"
    r"artifact|watch|key|lock|door|crown|throne|ship|bridge|mountain|economy|economic|trade)\b|"
    r"(?:توليب|زهرة|بصلة|ذهب|عملة|سوق|فقاعة|انهيار|سقوط|أزمة|بنك|سجل|ساعة|كتاب|مكتبة|أرشيف|"
    r"وثيقة|مخطوطة|خريطة|بوصلة|شطرنج|مرآة|ميزان|تاريخ|تاريخي|أثر|عصر|قرن|اقتصاد|تجارة)",
    re.IGNORECASE,
)


def _is_non_portrait_historical_or_object_context(
    topic_text: str,
    visual_mode: str = "",
) -> bool:
    """Return True when scene/topic metadata indicates an object/historical subject without portrait intent."""
    combined = f"{topic_text or ''} {visual_mode or ''}".strip()
    if not combined:
        return False
    if _PORTRAIT_INTENT_RE.search(combined) or str(visual_mode or "").strip().lower() == "portrait":
        return False
    return bool(_HISTORICAL_OR_OBJECT_TOPIC_RE.search(combined))


def _is_oversized_closeup_face_or_mouth(
    faces: Sequence[tuple[int, int, int, int]],
    img_w: int,
    img_h: int,
    gray_np: Any | None = None,
    bgr_np: Any | None = None,
    *,
    is_frame_zero: bool = False,
) -> tuple[bool, str]:
    """
    Detect close-up face or mouth/lower-face stock crops that visually dominate the frame
    and do not belong in non-portrait historical/object scenes (especially Scene 01 Hook).
    """
    frame_area = float(max(1, img_w * img_h))
    if faces:
        max_face = max(faces, key=lambda b: b[2] * b[3])
        area_ratio = (max_face[2] * max_face[3]) / frame_area
        height_ratio = max_face[3] / float(max(1, img_h))
        area_limit = 0.14 if is_frame_zero else 0.24
        height_limit = 0.36 if is_frame_zero else 0.48
        if area_ratio >= area_limit or height_ratio >= height_limit:
            return (
                True,
                f"Oversized close-up face crop (area={area_ratio:.2f}, height={height_ratio:.2f}) rejected for non-portrait historical/object topic.",
            )

    if HAS_CV2 and cv2 is not None and HAS_NUMPY and np is not None and gray_np is not None:
        cascades_dir = getattr(cv2.data, "haarcascades", "")
        smile_xml = os.path.join(cascades_dir, "haarcascade_smile.xml")
        if os.path.isfile(smile_xml):
            try:
                cascade = cv2.CascadeClassifier(smile_xml)
                if not cascade.empty():
                    eq_gray = cv2.equalizeHist(gray_np)
                    min_mouth = (max(24, int(img_w * 0.28)), max(16, int(img_h * 0.14)))
                    mouths = cascade.detectMultiScale(
                        eq_gray,
                        scaleFactor=1.15,
                        minNeighbors=22,
                        minSize=min_mouth,
                    )
                    if len(mouths) > 0:
                        skin_ratio = 0.35
                        if bgr_np is not None:
                            ycrcb = cv2.cvtColor(bgr_np, cv2.COLOR_BGR2YCrCb)
                            skin_mask = (
                                (ycrcb[:, :, 1] >= 133)
                                & (ycrcb[:, :, 1] <= 173)
                                & (ycrcb[:, :, 2] >= 77)
                                & (ycrcb[:, :, 2] <= 127)
                            )
                            skin_ratio = float(np.mean(skin_mask))
                        if skin_ratio >= 0.30:
                            largest_m = max(mouths, key=lambda b: b[2] * b[3])
                            m_area = (largest_m[2] * largest_m[3]) / frame_area
                            if m_area >= (0.06 if is_frame_zero else 0.10):
                                return (
                                    True,
                                    f"Close-up mouth/skin crop (mouth_area={m_area:.2f}, skin={skin_ratio:.2f}) rejected for non-portrait historical/object topic.",
                                )
            except Exception:
                pass
    return False, ""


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
    min_height: int = DEFAULT_MIN_IMAGE_HEIGHT_PX,
    min_luminance_frame_zero: float = DEFAULT_FRAME_ZERO_MIN_LUMINANCE,
    min_contrast_frame_zero: float = DEFAULT_FRAME_ZERO_MIN_CONTRAST,
    check_faces: bool = True,
    alt_or_metadata_text: str = "",
    scene_topic_text: str = "",
    visual_mode: str = "",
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

    if scene_topic_text and _DOCUMENTARY_SERIOUS_TOPIC_RE.search(scene_topic_text):
        cleaned_meta = re.sub(r"[_/\-]+", " ", f"{raw_ref} {alt_or_metadata_text}")
        off_topic = BANNED_OFF_TOPIC_LIFESTYLE_RE.search(cleaned_meta)
        if off_topic and not BANNED_OFF_TOPIC_LIFESTYLE_RE.search(scene_topic_text):
            return AssetGuardResult(
                passed=False,
                reason=f"Off-topic stock imagery ({off_topic.group(0)!r}) rejected for documentary subject.",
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
    if height < int(min_height):
        return AssetGuardResult(
            passed=False,
            reason=f"Image height {height}px < minimum required {int(min_height)}px.",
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
    text_heavy, text_reason = _is_text_heavy_motivational_stock(
        alt_or_metadata_text,
        gray_np=gray_np if isinstance(gray_np, np.ndarray) else None,
    )
    if text_heavy:
        return AssetGuardResult(
            passed=False,
            reason=text_reason,
            fallback_technique_id="clean_typography",
            width=width,
            height=height,
            mean_luminance=round(mean_lum, 3),
            contrast_std=round(contrast_std, 3),
            detector_backend=backend,
            face_boxes=tuple(faces),
        )

    non_portrait_topic = _is_non_portrait_historical_or_object_context(
        f"{alt_or_metadata_text} {scene_topic_text}".strip(),
        visual_mode=visual_mode,
    )
    is_explicit_portrait = str(visual_mode or "").strip().lower() == "portrait"
    closeup_rejected, closeup_reason = _is_oversized_closeup_face_or_mouth(
        faces,
        width,
        height,
        gray_np=gray_np,
        bgr_np=bgr_np,
        is_frame_zero=frame_zero,
    )
    if closeup_rejected and (non_portrait_topic or (not is_explicit_portrait and not eyes)):
        return AssetGuardResult(
            passed=False,
            reason=closeup_reason,
            fallback_technique_id="clean_typography",
            width=width,
            height=height,
            mean_luminance=round(mean_lum, 3),
            contrast_std=round(contrast_std, 3),
            has_face=bool(faces),
            face_count=len(faces),
            clipped_face=False,
            detector_backend=backend,
            face_boxes=tuple(faces),
        )
    if non_portrait_topic or frame_zero:
        if frame_zero and faces:
            max_face = max(faces, key=lambda b: b[2] * b[3])
            f_area = (max_face[2] * max_face[3]) / float(max(1, width * height))
            f_height = max_face[3] / float(max(1, height))
            is_explicit_portrait = str(visual_mode or "").strip().lower() == "portrait"
            if (not is_explicit_portrait and (f_area >= 0.36 or f_height >= 0.58)) or (
                f_area >= 0.62 or f_height >= 0.84
            ):
                return AssetGuardResult(
                    passed=False,
                    reason=(
                        f"Extreme macro nose/eye/face crop at Frame 0 (area={f_area:.2f}, height={f_height:.2f}); "
                        "prefer balanced medium editorial portrait or symbolic imagery."
                    ),
                    fallback_technique_id="clean_typography",
                    width=width,
                    height=height,
                    mean_luminance=round(mean_lum, 3),
                    contrast_std=round(contrast_std, 3),
                    has_face=True,
                    face_count=len(faces),
                    clipped_face=False,
                    detector_backend=backend,
                    face_boxes=tuple(faces),
                )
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


def validate_remote_image_url(
    url: str,
    *,
    min_width: int = 300,
    min_height: int = 200,
    timeout: float = 8.0,
) -> AssetGuardResult:
    """
    Verify an HTTP/HTTPS scene asset returns HTTP 200, decodes as non-corrupt bitmap
    pixels via Pillow, and satisfies decoded width >= 300px & height >= 200px.
    """
    import urllib.request
    import io

    clean = str(url or "").strip()
    if not (clean.startswith("https://") or clean.startswith("http://")):
        return AssetGuardResult(
            passed=False,
            reason=f"Invalid remote URL scheme: {clean!r}",
            fallback_technique_id="clean_typography",
        )
    try:
        req = urllib.request.Request(
            clean,
            headers={"User-Agent": "AtharStudioBot/1.0 (https://github.com/mosabking40-svg/motion-studio)", "Accept": "image/*,*/*;q=0.8"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200) or 200)
            if status != 200:
                return AssetGuardResult(
                    passed=False,
                    reason=f"Remote image HTTP status {status} != 200 for {clean}",
                    fallback_technique_id="clean_typography",
                )
            ctype = str(resp.headers.get("Content-Type") or "").lower()
            if ctype and not ("image/" in ctype or "octet-stream" in ctype):
                return AssetGuardResult(
                    passed=False,
                    reason=f"Remote image invalid Content-Type {ctype!r}",
                    fallback_technique_id="clean_typography",
                )
            raw = resp.read(16 * 1024 * 1024)
    except Exception as exc:
        return AssetGuardResult(
            passed=False,
            reason=f"Remote image fetch failed ({exc}) for {clean}",
            fallback_technique_id="clean_typography",
        )

    if not HAS_PIL or Image is None:
        if len(raw) < 1024:
            return AssetGuardResult(
                passed=False,
                reason="Remote image payload too small or empty.",
                fallback_technique_id="clean_typography",
            )
        return AssetGuardResult(
            passed=True,
            reason="Remote image HTTP 200 (Pillow unavailable for pixel check).",
            fallback_technique_id=None,
        )

    try:
        with Image.open(io.BytesIO(raw)) as pil_img:
            pil_img.load()
            w, h = pil_img.size
    except Exception as exc:
        return AssetGuardResult(
            passed=False,
            reason=f"Corrupt remote image payload ({exc})",
            fallback_technique_id="clean_typography",
        )

    if w < int(min_width) or h < int(min_height):
        return AssetGuardResult(
            passed=False,
            reason=f"Remote image {w}x{h} below minimum {min_width}x{min_height}.",
            fallback_technique_id="clean_typography",
            width=w,
            height=h,
        )
    return AssetGuardResult(
        passed=True,
        reason=f"Remote image HTTP 200 verified ({w}x{h}).",
        fallback_technique_id=None,
        width=w,
        height=h,
    )


def build_programmatic_visual_beat_fallback(scene: Mapping[str, Any]) -> list[dict[str, Any]]:
    """
    Guarantee ZERO black frames when a scene lacks a verified photo/asset:
    synthesize a crisp programmatic motion-graphic beat matching scene context.
    """
    stat = scene.get("statData")
    comp = scene.get("comparisonData")
    headline = str(
        scene.get("hookHeadline")
        or scene.get("chapterTitle")
        or scene.get("secondaryText")
        or scene.get("displayText")
        or ""
    ).strip()
    short_title = " ".join(headline.split()[:7]) or "ملف تحليلي"
    if isinstance(stat, dict) and (stat.get("value") is not None or stat.get("timelineTicks")):
        val = stat.get("value")
        start_v = stat.get("from", 0)
        try:
            num_val = float(val) if val is not None else 100.0
            num_start = float(start_v) if start_v is not None else 0.0
        except Exception:
            num_val, num_start = 100.0, 0.0
        return [
            {
                "id": "fallback-chart",
                "startFraction": 0.0,
                "endFraction": 1.0,
                "module": "animated_chart",
                "headline": short_title,
                "sublabel": str(stat.get("unitLabel") or ""),
                "accentColor": "red" if num_val > num_start * 2 else "gold",
                "chartPoints": [
                    {"label": "البداية", "value": max(1.0, num_start or num_val * 0.15)},
                    {"label": "التصاعد", "value": max(2.0, (num_start + num_val) * 0.5)},
                    {"label": "الذروة", "value": max(3.0, num_val), "highlight": True},
                ],
            }
        ]
    if isinstance(comp, dict) and (comp.get("sideAText") or comp.get("sideBText")):
        return [
            {
                "id": "fallback-flow",
                "startFraction": 0.0,
                "endFraction": 1.0,
                "module": "decision_flow",
                "headline": short_title,
                "flowNodes": [
                    str(comp.get("sideAText") or "الخيار المندفع")[:48],
                    "نقطة التحول",
                    str(comp.get("sideBText") or "القرار المنضبط")[:48],
                ],
            }
        ]
    return [
        {
            "id": "fallback-flow",
            "startFraction": 0.0,
            "endFraction": 1.0,
            "module": "decision_flow",
            "headline": short_title,
            "accentColor": "gold",
            "flowNodes": ["المعطى", "التحليل", "الأثر"],
        }
    ]


_STEP2_EDITORIAL_AND_FLUX_MODES: frozenset[str] = frozenset(
    {
        "integrated_cutout",
        "editorial_scene_full",
        "cutout_prop",
        "broll_video",
        "editorial_scene",
        "archival_doc",
    }
)


def _resolve_scene_min_dims(
    scene: Mapping[str, Any],
    raw_ref: str,
    resolved: Path,
    default_min_width: int,
    default_min_height: int,
) -> tuple[int, int]:
    """Compute context-aware minimum dimensions so valid Flux scenes (`1024px`) and
    tightly cropped transparent cutouts (`>=256px`) are NEVER falsely downgraded.
    """
    ref_low = str(raw_ref or "").strip().lower()
    cutout_ref = str(scene.get("cutout_url") or "").strip().lower()
    vis_mode = str(scene.get("visual_mode") or scene.get("collage_visual_mode") or "").strip().lower()
    provider = str(scene.get("source_provider") or "").strip().lower()

    is_named_cutout = (
        ref_low.endswith("_cutout.png")
        or (bool(cutout_ref) and ref_low == cutout_ref)
    )
    if is_named_cutout:
        return min(int(default_min_width), 256), min(int(default_min_height), 256)

    if not HAS_PIL or Image is None or not resolved.is_file():
        return int(default_min_width), int(default_min_height)

    try:
        with Image.open(resolved) as im:
            w, h = im.size
            has_transparency = False
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                alpha_ext = im.convert("RGBA").getchannel("A").getextrema()
                if alpha_ext and int(alpha_ext[0]) < 240:
                    has_transparency = True
    except Exception:
        return int(default_min_width), int(default_min_height)

    # Tightly cropped transparent cutouts (>= 256x256)
    if has_transparency and vis_mode in ("cutout_prop", "integrated_cutout") and w >= 256 and h >= 256:
        return min(int(default_min_width), 256), min(int(default_min_height), 256)

    # Valid native Flux editorial scenes / raw Flux outputs (e.g. 1024x1024, 768x1024, 1024x768)
    is_flux_like = (
        provider.startswith("cloudflare_flux")
        or vis_mode in _STEP2_EDITORIAL_AND_FLUX_MODES
        or any(tag in resolved.name.lower() for tag in ("_scene.", "_raw.", "_cf_", "_edfb_", "_doc_bg_"))
    )
    if (is_flux_like or w >= 1024 or h >= 1024) and (w >= 1024 or h >= 1024) and min(w, h) >= 512:
        return min(int(default_min_width), w), min(int(default_min_height), h)

    return int(default_min_width), int(default_min_height)


def validate_scene_asset(
    scene: dict[str, Any],
    *,
    scene_index: int = 0,
    base_dir: str | Path | None = None,
    min_width: int = DEFAULT_MIN_IMAGE_WIDTH_PX,
    min_height: int = DEFAULT_MIN_IMAGE_HEIGHT_PX,
    check_remote_urls: bool = False,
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

    if str(raw_ref).startswith(("http://", "https://")):
        if check_remote_urls:
            remote_res = validate_remote_image_url(
                str(raw_ref),
                min_width=min(300, int(min_width)),
                min_height=int(min_height),
            )
            if not remote_res.passed:
                for k in _IMAGE_REF_KEYS:
                    if scene.get(k) is not None:
                        scene[k] = None
                scene["technique_id"] = "clean_typography"
                scene["asset_guard_passed"] = False
                scene["asset_guard_reason"] = remote_res.reason
                if not scene.get("visual_beats"):
                    scene["visual_beats"] = build_programmatic_visual_beat_fallback(scene)
                return remote_res
            scene["asset_guard_passed"] = True
            scene["asset_guard_reason"] = remote_res.reason
            return remote_res
        scene["asset_guard_passed"] = True
        return AssetGuardResult(
            passed=True,
            reason="Remote image reference permitted (offline check skipped).",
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
        if not scene.get("visual_beats"):
            scene["visual_beats"] = build_programmatic_visual_beat_fallback(scene)
        return AssetGuardResult(
            passed=False,
            reason=scene["asset_guard_reason"],
            fallback_technique_id="clean_typography",
        )

    topic_context = " ".join(
        str(scene.get(k) or "").strip()
        for k in (
            "hookHeadline",
            "secondaryText",
            "displayText",
            "narration",
            "chapterTitle",
        )
        if scene.get(k)
    )
    eff_min_w, eff_min_h = _resolve_scene_min_dims(
        scene,
        str(raw_ref),
        resolved,
        min_width,
        min_height,
    )
    result = inspect_image_asset(
        resolved,
        is_frame_zero=is_frame_zero,
        scene_index=scene_index,
        min_width=eff_min_w,
        min_height=eff_min_h,
        alt_or_metadata_text=str(scene.get("imageAlt") or scene.get("imagePrompt") or ""),
        scene_topic_text=topic_context,
        visual_mode=str(scene.get("visualMode") or scene.get("visual_mode") or ""),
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
        if not scene.get("visual_beats"):
            scene["visual_beats"] = build_programmatic_visual_beat_fallback(scene)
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
