#!/usr/bin/env python3
"""
Athar Studio Zero-Cost Real Media & Book Cover Fetcher (Deduplicated, Local-Cached):
- Fetches real book covers via Google Books -> Open Library -> Wikimedia Commons
  using Arabic title first and English fallback (`book_title_en` + `author_en`).
- Fetches unique, non-repeating contextual photos/archival artworks per scene via
  Wikimedia Commons + Openverse (+ optional Pexels API boost when PEXELS_API_KEY is set).
- Validates HTTP 200, image integrity (Pillow / imghdr + header dimensions), and min width >= 220px.
- Enforces strict intra-episode URL + SHA-256 deduplication AND cross-episode history cache.
- Downloads & optimizes assets into unified `public/assets/<slug>/` (plus `episodes/<book_slug>/<episode_id>/media/`)
  and overwrites LLM-invented filenames with exact verified paths inside `script.json`.
- Provides strict pre-render disk verification (`verify_and_sanitize_script_assets` / `--verify-only`) so
  missing or corrupted paths fall back cleanly to `null` before Remotion ever runs.
"""

import argparse
import base64
import hashlib
import io
import json
import os
import re
import shutil
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from factory_paths import derive_book_slug, get_episode_workspace, write_episode_workspace

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))
from track_b.visual_media_matcher import (  # noqa: E402
    classify_scene_visual_mode,
    resolve_episode_visual_media,
    sanitize_concrete_image_query,
)
from engine.core.gemini_models import call_gemini_generate_content, discover_gemini_models  # noqa: E402
from engine.core.technique_router import apply_technique_routing_to_scene  # noqa: E402
from engine.editorial.telemetry import PipelineTelemetryTracker  # noqa: E402
from engine.guards.asset_guard import (  # noqa: E402
    BANNED_OFF_TOPIC_LIFESTYLE_RE,
    build_programmatic_visual_beat_fallback,
    contains_banned_placeholder,
    validate_scene_asset,
)

try:
    from PIL import Image, ImageEnhance, ImageFilter, ImageOps  # type: ignore
    HAS_PIL = True
except Exception:
    Image = None  # type: ignore
    ImageEnhance = None  # type: ignore
    ImageFilter = None  # type: ignore
    ImageOps = None  # type: ignore
    HAS_PIL = False


USER_AGENT = "AtharDocumentaryStudio/2.0 (https://github.com/mosabking40-svg/motion-studio; media-fetcher)"
HD_MIN_WIDTH_PX = 1080
FALLBACK_MIN_WIDTH_PX = 1080
MIN_WIDTH_PX = FALLBACK_MIN_WIDTH_PX
BOOK_MIN_WIDTH_PX = 480
MAX_SCENE_AXIS_PX = 1600
MIN_IMAGE_BYTES = 4 * 1024
MAX_IMAGE_BYTES = 18 * 1024 * 1024
DEFAULT_HISTORY_LIMIT = 250

WIKIMEDIA_BLOCKLIST_RE = re.compile(
    r"\b(car|minivan|sedona|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|"
    r"logo|flag|screenshot|map_of|blank_map|coat_of_arms|signature|autograph|"
    r"diagram|chart|stub|icon|button|arrow|qr_code|barcode|cartoon|clipart|smiley|"
    r"emoji|mascot|stick_figure|comic|puppet|doll|vector_icon|avatar|"
    r"cannon|cannons|artillery|warship|battleship|frigate|destroyer|tank|missile|"
    r"weapon|weapons|rifle|gunshot|ammunition|cannonball|naval|ordnance|"
    r"microscope|microscopic|bacteria|virus|cell|cells|cellular|histology|"
    r"chromosome|mitosis|amoeba|specimen|petri|pathology|insect|spider|beetle|"
    r"mushroom|fungus|pollen)\b",
    re.IGNORECASE,
)

GENERIC_ARCHITECTURE_NOISE_RE = re.compile(
    r"\b(brick|bricks|fence|fencing|concrete|asphalt|pavement|sidewalk|signage|"
    r"street_sign|traffic_sign|billboard|parking|dumpster|construction|scaffolding|"
    r"rooftop|barn|shed|warehouse|highway|stone_wall|brick_wall|wooden_fence|"
    r"wire_fence|empty_street|empty_room|facade|cabin|shack|cottage|hut|ruins|"
    r"cemetery|log_cabin|abandoned_house)\b",
    re.IGNORECASE,
)

DISTANT_LANDSCAPE_NOISE_RE = re.compile(
    r"\b(tiny\s+figure|distant\s+figure|distant\s+person|hiking|trail|mountain\s+peak|"
    r"mountain\s+range|valley|aerial|drone|panorama|horizon\s+landscape|cliff\s+landscape|"
    r"wilderness|snowy\s+peak|mountain\s+ridge)\b",
    re.IGNORECASE,
)

COVER_PSYCH_BLOCKLIST_RE = re.compile(
    r"\b(skull|skulls|skeleton|mannequin|mannequins|dummy|dummies|statue|statues|"
    r"bust|busts|sculpture|sculptures|gargoyle|marble\s+head|wax\s+figure)\b",
    re.IGNORECASE,
)

HUMAN_SUBJECT_HINT_RE = re.compile(
    r"\b(portrait|face|person|people|man|woman|human|silhouette|statue|bust|"
    r"sculpture|eye|iris|worker|businessman|executive|thinker|philosopher|"
    r"crowd|meeting|hand|hands|actor|leader)\b",
    re.IGNORECASE,
)

SCENE1_HOOK_FALLBACK_QUERIES = [
    "classical marble philosopher bust dark studio",
    "person standing office window silhouette",
    "chess pieces dark wooden board shadow",
    "man in suit dark library medium portrait",
    "brass balance scale dark moody studio",
]

SCENE_DOCUMENTARY_FALLBACK_QUERIES = [
    "dark silhouette office window dramatic",
    "chess pieces dark wooden board shadow",
    "classical marble statue dark museum",
    "antique pocket watch wooden desk",
    "solitary figure misty bridge night",
    "ancient library dark bookshelf",
    "human eye portrait closeup monochrome",
    "brass balance scale dark studio",
]

HISTORICAL_AUTHOR_HINTS_RE = re.compile(
    r"\b(portrait|painting|bust|statue|sculpture|philosopher|ancient|greek|roman|"
    r"medieval|renaissance|18th|19th|century|antique|vintage|engraving|etching|"
    r"manuscript|parchment|machiavelli|aristotle|plato|socrates|seneca|marcus|"
    r"aurelius|franklin|nietzsche|kant|descartes|ibn|khaldun|ghazali|historical|classical)\b",
    re.IGNORECASE,
)

MODERN_SCENE_HINTS_RE = re.compile(
    r"\b(modern|office|smartphone|phone|desk|city|street|coffee|laptop|workspace|"
    r"crowd|commute|subway|meeting|person|people|silhouette|clock|alarm|bed|morning|"
    r"notebook|study|student|gym|runner|night|streetlights|neon|window|rain)\b",
    re.IGNORECASE,
)


def default_history_path() -> Path:
    env_path = os.environ.get("ATHAR_MEDIA_HISTORY", "").strip()
    if env_path:
        return Path(env_path)
    return Path.home() / ".cache" / "athar-media" / "used_history.json"


def load_history_hashes(history_path: Path) -> List[str]:
    try:
        if history_path.is_file():
            data = json.loads(history_path.read_text(encoding="utf-8"))
            hashes = data.get("hashes") if isinstance(data, dict) else data
            if isinstance(hashes, list):
                return [str(h) for h in hashes if isinstance(h, str) and len(h) >= 16]
    except Exception:
        pass
    return []


def save_history_hashes(history_path: Path, hashes: List[str]) -> None:
    try:
        history_path.parent.mkdir(parents=True, exist_ok=True)
        deduped: List[str] = []
        seen: Set[str] = set()
        for h in reversed(hashes):
            if h not in seen:
                seen.add(h)
                deduped.append(h)
            if len(deduped) >= DEFAULT_HISTORY_LIMIT:
                break
        deduped.reverse()
        payload = {
            "updatedAt": int(time.time()),
            "hashes": deduped,
        }
        history_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    except Exception as exc:
        print(f"[media-fetcher] Warning: could not persist media history: {exc}", flush=True)


def http_get_json(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    timeout: float = 12.0,
) -> Optional[Any]:
    req_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)
    except Exception:
        return None


def http_get_image_bytes(
    url: str,
    headers: Optional[Dict[str, str]] = None,
    timeout: float = 15.0,
) -> Optional[Tuple[bytes, str]]:
    req_headers = {"User-Agent": USER_AGENT, "Accept": "image/*,*/*;q=0.8"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            ctype = str(resp.headers.get("Content-Type") or "").lower()
            raw = resp.read(MAX_IMAGE_BYTES + 1)
            if len(raw) < MIN_IMAGE_BYTES or len(raw) > MAX_IMAGE_BYTES:
                return None
            return raw, ctype
    except Exception:
        return None


def _decode_data_url_image(data_url: str) -> Optional[bytes]:
    if not isinstance(data_url, str) or not data_url.startswith("data:image/"):
        return None
    parts = data_url.split(",", 1)
    if len(parts) != 2:
        return None
    try:
        raw = base64.b64decode(parts[1], validate=True)
        if MIN_IMAGE_BYTES <= len(raw) <= MAX_IMAGE_BYTES:
            return raw
    except Exception:
        return None
    return None


def save_user_override_image(
    source_value: str,
    dest_dir: Path,
    workspace_media_dir: Path,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    max_axis: int = 1280,
) -> Optional[Tuple[Path, str, str]]:
    """
    Saves either a base64 `data:image/...` custom upload or an explicit HTTPS URL chosen in
    the pre-render Media Swap Studio UI, optimizing & placing it in both `public/media/` and
    `episodes/<book_slug>/<episode_id>/media/`.
    """
    raw_bytes = _decode_data_url_image(source_value)
    src_label = "user-upload"
    if raw_bytes is None and source_value.startswith("http"):
        fetched = http_get_image_bytes(source_value)
        if not fetched:
            return None
        raw_bytes, _ctype = fetched
        src_label = source_value

    if raw_bytes is None:
        return None

    validated = validate_and_optimize_image(raw_bytes, min_width=MIN_WIDTH_PX, max_axis=max_axis)
    if not validated:
        return None
    opt_bytes, ext, _w, _h = validated
    opt_hash = hashlib.sha256(opt_bytes).hexdigest()

    out_path = dest_dir / f"{file_stem}.{ext}"
    out_path.write_bytes(opt_bytes)
    workspace_copy = workspace_media_dir / out_path.name
    shutil.copy2(out_path, workspace_copy)
    if source_value.startswith("http"):
        used_urls.add(source_value)
    used_hashes.add(opt_hash)
    return out_path, src_label, opt_hash


def _parse_image_dimensions_stdlib(raw: bytes) -> Tuple[Optional[str], int, int]:
    kind: Optional[str] = None
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        kind = "png"
    elif raw.startswith(b"\xff\xd8"):
        kind = "jpeg"
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        kind = "webp"
    elif raw[:6] in (b"GIF87a", b"GIF89a"):
        kind = "gif"

    if not kind:
        return None, 0, 0

    try:
        if kind == "png" and len(raw) >= 24:
            w, h = struct.unpack(">II", raw[16:24])
            return "png", int(w), int(h)

        if kind == "gif" and len(raw) >= 10:
            w, h = struct.unpack("<HH", raw[6:10])
            return "gif", int(w), int(h)

        if kind == "jpeg":
            idx = 2
            n = len(raw)
            while idx + 4 < n:
                if raw[idx] != 0xFF:
                    idx += 1
                    continue
                while idx < n and raw[idx] == 0xFF:
                    idx += 1
                if idx >= n:
                    break
                marker = raw[idx]
                idx += 1
                if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                    continue
                if idx + 2 > n:
                    break
                seg_len = struct.unpack(">H", raw[idx : idx + 2])[0]
                if seg_len < 2 or idx + seg_len > n:
                    break
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    if idx + 7 <= n:
                        h, w = struct.unpack(">HH", raw[idx + 3 : idx + 7])
                        return "jpeg", int(w), int(h)
                    break
                idx += seg_len

        if kind == "webp" and len(raw) >= 30:
            chunk = raw[12:16]
            if chunk == b"VP8 " and len(raw) >= 30:
                w = struct.unpack("<H", raw[26:28])[0] & 0x3FFF
                h = struct.unpack("<H", raw[28:30])[0] & 0x3FFF
                return "webp", int(w), int(h)
            if chunk == b"VP8L" and len(raw) >= 25:
                b0, b1, b2, b3 = raw[21:25]
                w = 1 + (((b1 & 0x3F) << 8) | b0)
                h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
                return "webp", int(w), int(h)
            if chunk == b"VP8X" and len(raw) >= 30:
                w = 1 + int.from_bytes(raw[24:27], "little")
                h = 1 + int.from_bytes(raw[27:30], "little")
                return "webp", int(w), int(h)
    except Exception:
        pass

    return kind, 0, 0


_DOCUMENTARY_CURVE_LUT = [
    max(0, min(255, int(round(255.0 * ((x / 255.0) ** 1.08)))))
    for x in range(256)
]


def _apply_documentary_grade_rgb(rgb_img: Any) -> Any:
    """
    Applies clean Pillow documentary pre-processing on downloaded scene cutouts:
    auto-contrast, subtle unsharp mask sharpening, and a moody dark documentary tone curve.
    Never called on real book covers (which stay vibrant and full-color).
    """
    if not HAS_PIL or ImageOps is None or ImageEnhance is None or ImageFilter is None:
        return rgb_img
    graded = ImageOps.autocontrast(rgb_img, cutoff=1)
    graded = graded.filter(ImageFilter.UnsharpMask(radius=1.4, percent=135, threshold=3))
    graded = ImageEnhance.Color(graded).enhance(0.76)
    graded = ImageEnhance.Contrast(graded).enhance(1.12)
    graded = graded.point(_DOCUMENTARY_CURVE_LUT * 3)
    return graded


def validate_and_optimize_image(
    raw: bytes,
    min_width: int = HD_MIN_WIDTH_PX,
    max_axis: int = MAX_SCENE_AXIS_PX,
    documentary_grade: bool = False,
    target_aspect_ratio: Optional[float] = None,
    vertical_crop_bias: float = 0.18,
    skip_aspect_crop: bool = False,
) -> Optional[Tuple[bytes, str, int, int]]:
    """
    Validates image bytes (Pillow primary + header fallback), enforces `min_width`,
    optionally crops non-Unsplash scene images with upper-third bias (`top ~15-20%`) so
    human heads/eyes stay centered without headless torso cuts (keeping book covers uncropped),
    optionally applies moody documentary Pillow grading on scene cutouts, and optimizes cleanly.
    Returns (optimized_bytes, ext, width, height) or None if invalid.
    """
    if HAS_PIL and Image is not None:
        try:
            with Image.open(io.BytesIO(raw)) as probe_img:
                probe_img.verify()
            with Image.open(io.BytesIO(raw)) as img:
                img = ImageOps.exif_transpose(img)
                w, h = img.size
                if w < min_width or h < 120:
                    return None
                # Reject ultra-tiny or extreme banner strips
                aspect = w / max(1, h)
                if aspect > 4.5 or aspect < 0.2:
                    return None

                if (
                    target_aspect_ratio is not None
                    and not skip_aspect_crop
                    and target_aspect_ratio > 0
                    and abs(aspect - target_aspect_ratio) > 0.06
                ):
                    if aspect > target_aspect_ratio:
                        crop_h = h
                        crop_w = max(320, int(round(h * target_aspect_ratio)))
                    else:
                        crop_w = w
                        crop_h = max(320, int(round(w / target_aspect_ratio)))
                    y_bias = max(0.05, min(0.5, float(vertical_crop_bias)))
                    img = ImageOps.fit(
                        img,
                        (crop_w, crop_h),
                        method=Image.Resampling.LANCZOS,
                        centering=(0.5, y_bias),
                    )
                    w, h = img.size

                has_alpha = img.mode in ("RGBA", "LA") or (
                    img.mode == "P" and "transparency" in img.info
                )
                if max(w, h) > max_axis:
                    scale = max_axis / float(max(w, h))
                    new_w = max(320, int(round(w * scale)))
                    new_h = max(120, int(round(h * scale)))
                    img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
                    w, h = img.size

                out = io.BytesIO()
                if has_alpha:
                    rgba = img.convert("RGBA")
                    if documentary_grade:
                        alpha_ch = rgba.getchannel("A")
                        graded_rgb = _apply_documentary_grade_rgb(rgba.convert("RGB"))
                        rgba = graded_rgb.convert("RGBA")
                        rgba.putalpha(alpha_ch)
                    rgba.save(out, format="PNG", optimize=True)
                    return out.getvalue(), "png", w, h

                rgb = img.convert("RGB")
                if documentary_grade:
                    rgb = _apply_documentary_grade_rgb(rgb)
                elif ImageFilter is not None and w < 850:
                    rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.8, percent=65, threshold=4))
                rgb.save(out, format="JPEG", quality=90, optimize=True)
                return out.getvalue(), "jpg", w, h
        except Exception:
            return None

    kind, w, h = _parse_image_dimensions_stdlib(raw)
    if not kind or kind not in ("jpeg", "png", "webp"):
        return None
    if w < min_width or h < 120:
        return None
    ext = "jpg" if kind == "jpeg" else kind
    return raw, ext, w, h


def upgrade_google_books_url(url: str) -> str:
    upgraded = re.sub(r"^http://", "https://", url.strip())
    upgraded = re.sub(r"([?&])edge=curl(&|$)", lambda m: m.group(1) if m.group(2) == "&" else "", upgraded)
    upgraded = upgraded.rstrip("?&")
    if "zoom=" in upgraded:
        upgraded = re.sub(r"zoom=\d+", "zoom=2", upgraded)
    elif "books.google" in upgraded:
        sep = "&" if "?" in upgraded else "?"
        upgraded = f"{upgraded}{sep}zoom=2"
    return upgraded


def search_google_books_candidates(queries: List[str]) -> List[str]:
    urls: List[str] = []
    seen: Set[str] = set()
    for q in queries:
        if not q.strip():
            continue
        api_url = (
            "https://www.googleapis.com/books/v1/volumes?"
            f"q={urllib.parse.quote(q)}&maxResults=6&printType=books"
        )
        data = http_get_json(api_url, timeout=10.0)
        if not isinstance(data, dict):
            continue
        for item in data.get("items") or []:
            info = (item or {}).get("volumeInfo") or {}
            links = info.get("imageLinks") or {}
            for key in ("extraLarge", "large", "medium", "thumbnail", "smallThumbnail"):
                raw_url = links.get(key)
                if not isinstance(raw_url, str) or not raw_url.strip():
                    continue
                upgraded = upgrade_google_books_url(raw_url)
                if upgraded not in seen:
                    seen.add(upgraded)
                    urls.append(upgraded)
                # Also keep direct HTTPS without zoom=2 override as fallback in case zoom=2 is smaller/rejected
                direct = re.sub(r"^http://", "https://", raw_url.strip())
                if direct not in seen:
                    seen.add(direct)
                    urls.append(direct)
    return urls


def search_openlibrary_cover_candidates(
    title_ar: str,
    title_en: str,
    author_en: str,
) -> List[str]:
    urls: List[str] = []
    seen: Set[str] = set()

    queries: List[Dict[str, str]] = []
    if title_en and author_en:
        queries.append({"title": title_en, "author": author_en, "limit": "6"})
    if title_en:
        queries.append({"title": title_en, "limit": "6"})
    if title_ar:
        queries.append({"q": title_ar, "limit": "6"})
    if title_en and author_en:
        queries.append({"q": f"{title_en} {author_en}", "limit": "6"})

    for params in queries:
        qs = urllib.parse.urlencode(params)
        api_url = f"https://openlibrary.org/search.json?{qs}"
        data = http_get_json(api_url, timeout=10.0)
        if not isinstance(data, dict):
            continue
        for doc in data.get("docs") or []:
            cover_i = doc.get("cover_i")
            if cover_i:
                cover_url = f"https://covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false"
                if cover_url not in seen:
                    seen.add(cover_url)
                    urls.append(cover_url)
            for isbn in (doc.get("isbn") or [])[:2]:
                isbn_clean = re.sub(r"[^0-9Xx]", "", str(isbn))
                if isbn_clean:
                    isbn_url = f"https://covers.openlibrary.org/b/isbn/{isbn_clean}-L.jpg?default=false"
                    if isbn_url not in seen:
                        seen.add(isbn_url)
                        urls.append(isbn_url)
    return urls


def score_candidate_relevance(
    meta_text: str,
    query: str,
    is_hook_scene: bool = False,
) -> float:
    """
    Scores candidate image metadata/URL against the scene's search intent (0.0..1.0).
    Strictly rejects military hardware (cannons/warships), microscopic biology/cells,
    cabins/fences/buildings, and tiny distant figures on Hook scenes.
    """
    text = re.sub(r"[_/\-.]+", " ", (meta_text or "").lower()).strip()
    if not text:
        return 0.0
    if WIKIMEDIA_BLOCKLIST_RE.search(text) or GENERIC_ARCHITECTURE_NOISE_RE.search(text):
        return 0.0
    if BANNED_OFF_TOPIC_LIFESTYLE_RE.search(text) and not BANNED_OFF_TOPIC_LIFESTYLE_RE.search(query or ""):
        return 0.0
    if is_hook_scene and DISTANT_LANDSCAPE_NOISE_RE.search(text):
        return 0.0

    stopwords = {
        "the", "and", "or", "with", "in", "on", "of", "a", "an", "to", "for", "at",
        "dark", "shadow", "shadows", "dramatic", "moody", "cinematic", "photo",
        "photography", "documentary", "scene", "closeup", "monochrome", "editorial",
    }
    q_tokens = [
        t for t in re.findall(r"[a-z]{3,}", (query or "").lower())
        if t not in stopwords
    ]

    score = 0.25
    if q_tokens:
        hits = sum(1 for t in q_tokens if t in text)
        if hits > 0:
            score += min(0.50, 0.28 + 0.16 * (hits - 1))
        else:
            score -= 0.10

    if HUMAN_SUBJECT_HINT_RE.search(text):
        score += 0.30 if is_hook_scene else 0.16

    if re.search(
        r"\b(psychology|mirror|reflection|chess|office|suit|meeting|negotiation|watch|scale|book|library|philosophy|thinking|eyes|"
        r"bank|banking|finance|financial|stock|exchange|ledger|archive|newspaper|document|crisis|earthquake|architecture|building|"
        r"singapore|london|gold|coin|market|trader|trading)\b",
        text,
    ):
        score += 0.14

    if is_hook_scene and re.search(r"\b(macro|extreme closeup|extreme close up|close-up face|eyeball|pupil|iris|nostril|lips closeup|mouth closeup|skin pore|nose closeup)\b", text):
        score -= 0.45

    if is_hook_scene and not HUMAN_SUBJECT_HINT_RE.search(text):
        score -= 0.14

    return max(0.0, min(1.0, score))


_CACHED_VISION_MODEL: Optional[str] = None


def _resolve_gemini_vision_model(api_key: str) -> str:
    global _CACHED_VISION_MODEL
    if _CACHED_VISION_MODEL:
        return _CACHED_VISION_MODEL
    models = discover_gemini_models(api_key, timeout_sec=8.0)
    for model_id in models:
        if "flash" in model_id.lower():
            _CACHED_VISION_MODEL = model_id
            return model_id
    _CACHED_VISION_MODEL = models[0] if models else ""
    return _CACHED_VISION_MODEL


def verify_image_relevance_with_gemini(
    raw_bytes: bytes,
    query: str,
    scene_text: str,
    is_hook_scene: bool,
    gemini_api_key: str,
) -> Tuple[bool, str]:
    """
    Uses zero-cost existing GEMINI_API_KEY multimodal flash vision check on downloaded image
    thumbnails to block random cannons, microscopic cells, empty cabins, or tiny distant figures.
    """
    key = (gemini_api_key or "").strip()
    if not key or not raw_bytes:
        return True, "no-gemini-key"

    thumb_bytes = raw_bytes
    mime = "image/jpeg"
    if HAS_PIL and Image is not None:
        try:
            with Image.open(io.BytesIO(raw_bytes)) as im:
                im = im.convert("RGB")
                im.thumbnail((512, 512), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                im.save(buf, format="JPEG", quality=72)
                thumb_bytes = buf.getvalue()
        except Exception:
            pass
    elif raw_bytes.startswith(b"\x89PNG"):
        mime = "image/png"

    b64 = base64.b64encode(thumb_bytes).decode("ascii")

    hook_rule = (
        "- THIS IS SCENE 1 (HOOK): the image MUST show a balanced medium editorial portrait, person silhouette, classical statue/bust, or symbolic historical/editorial object. REJECT extreme cropped macro face shots (giant eyes, noses, mouths filling the frame), tiny distant figures in landscapes, warships, cannons, or cells."
        if is_hook_scene
        else "- INNER SCENE: reject unrelated random images such as military cannons, warships, artillery, microscopic biology/cells/petri dishes, empty log cabins, wooden fences, or unrelated nature/buildings unless explicitly requested."
    )

    prompt_txt = (
        "You are the Visual Quality Director for an Arabic documentary channel on human psychology, power, and communication.\n"
        f"Search query: {query or 'psychology scene'}\n"
        f"Arabic scene line: {scene_text[:180] if scene_text else 'N/A'}\n"
        "Inspect this candidate image and reply ONLY with strict JSON:\n"
        '{"relevant": true|false, "has_human_or_statue": true|false, "reason": "short 6-word reason"}\n'
        "Rules:\n"
        f"{hook_rule}\n"
        "- Mark relevant=false if the photo is cliché/absurd for psychology/negotiation (cannons, artillery, warships, microscopic cells, abandoned cabins, blank brick walls, random animals)."
    )

    try:
        discovered = discover_gemini_models(key, timeout_sec=8.0)
        vision_models = [m for m in discovered if "flash" in m.lower()] + [
            m for m in discovered if "flash" not in m.lower()
        ]
        parsed = call_gemini_generate_content(
            api_key=key,
            parts=[
                {"text": prompt_txt},
                {"inline_data": {"mime_type": mime, "data": b64}},
            ],
            temperature=0.1,
            timeout_sec=12.0,
            models=vision_models[:6] or None,
            response_mime_type="application/json",
            log_prefix="[media-vision]",
        )
        relevant = bool(parsed.get("relevant", True))
        has_human = bool(parsed.get("has_human_or_statue", True))
        reason = str(parsed.get("reason") or "")
        if not relevant:
            return False, reason or "irrelevant-subject"
        if is_hook_scene and not has_human:
            return False, f"hook-needs-human ({reason})"
        return True, reason or "approved"
    except Exception:
        return True, "vision-fallback"


def search_wikimedia_candidates(
    query: str,
    limit: int = 10,
    is_book: bool = False,
    min_width: int = HD_MIN_WIDTH_PX,
    require_human_or_subject: bool = False,
    meta_out: Optional[Dict[str, str]] = None,
) -> List[str]:
    if not query.strip():
        return []
    search_variants = (
        [f"{query} book cover", f"{query} first edition cover", query]
        if is_book
        else [query]
    )
    scored: List[Tuple[float, int, str]] = []
    seen: Set[str] = set()

    for q in search_variants:
        api_url = (
            "https://commons.wikimedia.org/w/api.php?"
            f"action=query&generator=search&gsrnamespace=6&gsrsearch={urllib.parse.quote(q)}"
            f"&gsrlimit={limit}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1600&format=json"
        )
        data = http_get_json(api_url, timeout=12.0)
        if not isinstance(data, dict):
            continue
        pages = list(((data.get("query") or {}).get("pages") or {}).values())
        pages.sort(key=lambda p: int(p.get("index", 999)) if isinstance(p, dict) else 999)
        for page in pages:
            title = str(page.get("title") or "")
            if WIKIMEDIA_BLOCKLIST_RE.search(title) or GENERIC_ARCHITECTURE_NOISE_RE.search(title):
                continue
            rel_score = 1.0 if is_book else score_candidate_relevance(title, query, is_hook_scene=require_human_or_subject)
            if not is_book and rel_score < 0.35:
                continue
            info = (page.get("imageinfo") or [{}])[0]
            mime = str(info.get("mime") or "").lower()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                continue
            orig_w = int(info.get("width") or 0)
            if orig_w and orig_w < min_width:
                continue
            img_url = str(info.get("thumburl") or info.get("url") or "").strip()
            if img_url and img_url not in seen:
                seen.add(img_url)
                if meta_out is not None:
                    meta_out[img_url] = title
                hd_bonus = 1 if orig_w >= HD_MIN_WIDTH_PX else 0
                scored.append((-rel_score, -hd_bonus, img_url))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]


def search_openverse_candidates(
    query: str,
    limit: int = 12,
    min_width: int = HD_MIN_WIDTH_PX,
    require_human_or_subject: bool = False,
    meta_out: Optional[Dict[str, str]] = None,
) -> List[str]:
    if not query.strip():
        return []
    api_url = (
        "https://api.openverse.org/v1/images/?"
        f"q={urllib.parse.quote(query)}&category=photograph&page_size={limit}"
    )
    data = http_get_json(api_url, timeout=12.0)
    if not isinstance(data, dict):
        return []
    scored: List[Tuple[float, int, str]] = []
    seen: Set[str] = set()
    for item in data.get("results") or []:
        if not isinstance(item, dict):
            continue
        w = int(item.get("width") or 0)
        if w and w < min_width:
            continue
        raw_url = str(item.get("url") or item.get("thumbnail") or "").strip()
        title_str = str(item.get("title") or "")
        tags_list = item.get("tags") if isinstance(item.get("tags"), list) else []
        tag_str = " ".join(str((t or {}).get("name") if isinstance(t, dict) else t) for t in tags_list)
        combined_meta = f"{title_str} {tag_str} {raw_url}"
        if not raw_url.startswith("http"):
            continue
        rel_score = score_candidate_relevance(combined_meta, query, is_hook_scene=require_human_or_subject)
        if rel_score < 0.35:
            continue
        if raw_url not in seen:
            seen.add(raw_url)
            if meta_out is not None:
                meta_out[raw_url] = combined_meta
            hd_bonus = 1 if w >= HD_MIN_WIDTH_PX else 0
            scored.append((-rel_score, -hd_bonus, raw_url))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]


def search_pexels_candidates(
    query: str,
    api_key: str,
    limit: int = 10,
    min_width: int = HD_MIN_WIDTH_PX,
    require_human_or_subject: bool = False,
    meta_out: Optional[Dict[str, str]] = None,
) -> List[str]:
    if not query.strip() or not api_key.strip():
        return []
    api_url = (
        "https://api.pexels.com/v1/search?"
        f"query={urllib.parse.quote(query)}&per_page={limit}"
    )
    data = http_get_json(api_url, headers={"Authorization": api_key.strip()}, timeout=12.0)
    if not isinstance(data, dict):
        return []
    scored: List[Tuple[float, int, str]] = []
    seen: Set[str] = set()
    for photo in data.get("photos") or []:
        if not isinstance(photo, dict):
            continue
        pw = int(photo.get("width") or 0)
        if pw and pw < min_width:
            continue
        alt_txt = str(photo.get("alt") or "")
        rel_score = score_candidate_relevance(alt_txt or query, query, is_hook_scene=require_human_or_subject)
        if alt_txt and rel_score < 0.32:
            continue
        src = photo.get("src") or {}
        cand = str(src.get("large2x") or src.get("original") or src.get("large") or "").strip()
        if cand and cand not in seen:
            seen.add(cand)
            if meta_out is not None:
                meta_out[cand] = alt_txt or query
            hd_bonus = 1 if pw >= HD_MIN_WIDTH_PX else 0
            scored.append((-rel_score, -hd_bonus, cand))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]


def search_unsplash_candidates(
    query: str,
    access_key: str,
    limit: int = 8,
    min_width: int = 1080,
    orientation: str = "portrait",
    require_human_or_subject: bool = False,
    meta_out: Optional[Dict[str, str]] = None,
) -> List[str]:
    if not query.strip() or not access_key.strip():
        return []
    orient_q = f"&orientation={urllib.parse.quote(orientation)}" if orientation in ("portrait", "landscape", "squarish") else ""
    api_url = (
        "https://api.unsplash.com/search/photos?"
        f"query={urllib.parse.quote(query)}&per_page={limit}&content_filter=high{orient_q}"
        f"&client_id={urllib.parse.quote(access_key.strip())}"
    )
    data = http_get_json(api_url, timeout=12.0)
    if not isinstance(data, dict):
        return []
    eff_min_w = max(1080, min_width) if min_width >= HD_MIN_WIDTH_PX else min_width
    scored: List[Tuple[float, int, str]] = []
    seen: Set[str] = set()
    for item in data.get("results") or []:
        if not isinstance(item, dict):
            continue
        pw = int(item.get("width") or 0)
        if pw and pw < eff_min_w:
            continue
        desc = f"{item.get('alt_description') or ''} {item.get('description') or ''}".strip()
        rel_score = score_candidate_relevance(desc or query, query, is_hook_scene=require_human_or_subject)
        if desc and rel_score < 0.32:
            continue
        urls_obj = item.get("urls") or {}
        raw_url = str(urls_obj.get("raw") or "").strip()
        if raw_url:
            tw, th = (1920, 1080) if orientation == "landscape" else (1080, 1350)
            sep = "&" if "?" in raw_url else "?"
            cand = (
                f"{raw_url}{sep}w={tw}&h={th}"
                "&fit=crop&crop=faces,focalpoint,entropy&auto=format&q=85"
            )
        else:
            cand = str(urls_obj.get("regular") or urls_obj.get("full") or "").strip()
        if cand and cand not in seen:
            seen.add(cand)
            if meta_out is not None:
                meta_out[cand] = desc or query
            hd_bonus = 1 if pw >= 1080 else 0
            scored.append((-rel_score, -hd_bonus, cand))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]


def search_pixabay_candidates(
    query: str,
    api_key: str,
    limit: int = 8,
    min_width: int = HD_MIN_WIDTH_PX,
    orientation: str = "vertical",
    require_human_or_subject: bool = False,
    meta_out: Optional[Dict[str, str]] = None,
) -> List[str]:
    if not query.strip() or not api_key.strip():
        return []
    eff_min_w = max(HD_MIN_WIDTH_PX, min_width)
    orient_q = f"&orientation={urllib.parse.quote(orientation)}" if orientation in ("vertical", "horizontal") else ""
    api_url = (
        "https://pixabay.com/api/?"
        f"key={urllib.parse.quote(api_key.strip())}&q={urllib.parse.quote(query)}"
        f"&image_type=photo&safesearch=true&min_width={eff_min_w}{orient_q}&per_page={limit}"
    )
    data = http_get_json(api_url, timeout=12.0)
    if not isinstance(data, dict):
        return []
    scored: List[Tuple[float, int, str]] = []
    seen: Set[str] = set()
    for hit in data.get("hits") or []:
        if not isinstance(hit, dict):
            continue
        pw = int(hit.get("imageWidth") or 0)
        if pw and pw < eff_min_w:
            continue
        tags_txt = str(hit.get("tags") or "")
        meta_txt = f"{tags_txt} {hit.get('pageURL') or ''}".strip()
        rel_score = score_candidate_relevance(meta_txt or query, query, is_hook_scene=require_human_or_subject)
        if tags_txt and rel_score < 0.32:
            continue
        cand = str(hit.get("largeImageURL") or hit.get("fullHDURL") or "").strip()
        if cand and cand not in seen:
            seen.add(cand)
            if meta_out is not None:
                meta_out[cand] = meta_txt or query
            hd_bonus = 1 if pw >= 1080 else 0
            scored.append((-rel_score, -hd_bonus, cand))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [item[2] for item in scored]


def pick_and_download_distinct(
    candidate_urls: List[str],
    dest_dir: Path,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    history_hashes: Set[str],
    max_axis: int = MAX_SCENE_AXIS_PX,
    min_width: int = HD_MIN_WIDTH_PX,
    documentary_grade: bool = False,
    vision_validator: Any = None,
    target_aspect_ratio: Optional[float] = None,
    vertical_crop_bias: float = 0.18,
) -> Optional[Tuple[Path, str, str]]:
    """
    Downloads ranked candidate URLs, validates HTTP 200 & pixel width >= `min_width`,
    rejects duplicates in `used_urls` / `used_hashes`, and skips `history_hashes`
    on first pass (only falling back to a historically seen image if every valid
    result across providers was already in history, still never repeating in session).
    Returns (saved_path, source_url, sha256) or None.
    """
    deferred: Optional[Tuple[bytes, str, str, str]] = None

    for url in candidate_urls:
        if not url or url in used_urls:
            continue
        fetched = http_get_image_bytes(url)
        if not fetched:
            continue
        raw_bytes, _ctype = fetched
        raw_hash = hashlib.sha256(raw_bytes).hexdigest()
        if raw_hash in used_hashes:
            continue

        is_imgix_face_cropped = ("fit=crop" in url) and ("crop=faces" in url)
        validated = validate_and_optimize_image(
            raw_bytes,
            min_width=min_width,
            max_axis=max_axis,
            documentary_grade=documentary_grade,
            target_aspect_ratio=target_aspect_ratio,
            vertical_crop_bias=vertical_crop_bias,
            skip_aspect_crop=is_imgix_face_cropped,
        )
        if not validated:
            continue
        opt_bytes, ext, _w, _h = validated
        if callable(vision_validator):
            ok_vis, vis_reason = vision_validator(opt_bytes)
            if not ok_vis:
                print(f"[media-fetcher] Vision gate rejected candidate: {vis_reason}", flush=True)
                continue
        opt_hash = hashlib.sha256(opt_bytes).hexdigest()
        if opt_hash in used_hashes:
            continue

        if raw_hash in history_hashes or opt_hash in history_hashes:
            if deferred is None:
                deferred = (opt_bytes, ext, url, opt_hash)
            continue

        out_path = dest_dir / f"{file_stem}.{ext}"
        out_path.write_bytes(opt_bytes)
        used_urls.add(url)
        used_hashes.add(raw_hash)
        used_hashes.add(opt_hash)
        return out_path, url, opt_hash

    if deferred is not None:
        opt_bytes, ext, url, opt_hash = deferred
        out_path = dest_dir / f"{file_stem}.{ext}"
        out_path.write_bytes(opt_bytes)
        used_urls.add(url)
        used_hashes.add(opt_hash)
        return out_path, url, opt_hash

    return None


def extract_book_metadata(script: Dict[str, Any]) -> Tuple[str, str, str]:
    title_ar = str(script.get("book_title_ar") or "").strip()
    title_en = str(script.get("book_title_en") or "").strip()
    author_en = str(script.get("author_en") or "").strip()

    for sc in script.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        is_book = "book" in arch or bool(sc.get("bookTitle") or sc.get("book_title_en"))
        if not is_book:
            continue
        if not title_ar and sc.get("bookTitle"):
            title_ar = str(sc["bookTitle"]).strip()
        if not title_en and sc.get("book_title_en"):
            title_en = str(sc["book_title_en"]).strip()
        if not author_en and sc.get("author_en"):
            author_en = str(sc["author_en"]).strip()
        if not title_en:
            # Extract English book title from asset prompt if present (e.g. "... cover for The Prince")
            for a in sc.get("assets") or []:
                prompt = str((a or {}).get("prompt") or "")
                m = re.search(r"(?:cover|book)\s+(?:for|of)\s+([A-Za-z0-9'\-:,.\s]{3,60})", prompt, re.IGNORECASE)
                if m:
                    title_en = m.group(1).strip(" .,:;")
                    break

    return title_ar, title_en, author_en


def fetch_book_cover(
    title_ar: str,
    title_en: str,
    author_en: str,
    dest_dir: Path,
    used_urls: Set[str],
    used_hashes: Set[str],
    history_hashes: Set[str],
) -> Optional[Tuple[Path, str, str, str]]:
    if not title_ar and not title_en:
        return None

    # 1. Google Books API (Arabic title first, then English fallback)
    gb_queries: List[str] = []
    if title_ar:
        gb_queries.append(f'intitle:"{title_ar}"')
        gb_queries.append(title_ar)
    if title_en and author_en:
        gb_queries.append(f'intitle:"{title_en}" inauthor:"{author_en}"')
        gb_queries.append(f"{title_en} {author_en}")
    elif title_en:
        gb_queries.append(f'intitle:"{title_en}"')
        gb_queries.append(title_en)

    gb_urls = search_google_books_candidates(gb_queries)
    res = pick_and_download_distinct(
        gb_urls,
        dest_dir,
        "book-cover",
        used_urls,
        used_hashes,
        history_hashes,
        max_axis=1100,
        min_width=BOOK_MIN_WIDTH_PX,
        documentary_grade=False,
    )
    if res:
        return res[0], "google-books", res[1], res[2]

    # 2. Open Library Search + Covers API
    ol_urls = search_openlibrary_cover_candidates(title_ar, title_en, author_en)
    res = pick_and_download_distinct(
        ol_urls,
        dest_dir,
        "book-cover",
        used_urls,
        used_hashes,
        history_hashes,
        max_axis=1100,
        min_width=BOOK_MIN_WIDTH_PX,
        documentary_grade=False,
    )
    if res:
        return res[0], "open-library", res[1], res[2]

    # 3. Wikimedia Commons book cover search
    wiki_q = f"{title_en} {author_en}".strip() or title_ar
    wm_urls = search_wikimedia_candidates(
        wiki_q, limit=8, is_book=True, min_width=BOOK_MIN_WIDTH_PX, require_human_or_subject=False
    )
    res = pick_and_download_distinct(
        wm_urls,
        dest_dir,
        "book-cover",
        used_urls,
        used_hashes,
        history_hashes,
        max_axis=1100,
        min_width=BOOK_MIN_WIDTH_PX,
        documentary_grade=False,
    )
    if res:
        return res[0], "wikimedia-commons", res[1], res[2]

    return None


def is_historical_or_author_query(query: str) -> bool:
    if MODERN_SCENE_HINTS_RE.search(query):
        return False
    return bool(HISTORICAL_AUTHOR_HINTS_RE.search(query))


def fetch_contextual_image(
    query: str,
    dest_dir: Path,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    history_hashes: Set[str],
    pexels_api_key: str,
    guarantee_documentary_photo: bool = False,
    is_hook_scene: bool = False,
    unsplash_access_key: str = "",
    pixabay_api_key: str = "",
    platform: str = "tiktok",
    gemini_api_key: str = "",
    scene_text: str = "",
) -> Optional[Tuple[Path, str, str, str]]:
    clean_q = re.sub(r"\s+", " ", (query or "").strip())
    require_human = is_hook_scene or bool(HUMAN_SUBJECT_HINT_RE.search(clean_q))

    candidate_queries: List[str] = []
    if clean_q and not (
        WIKIMEDIA_BLOCKLIST_RE.search(clean_q)
        or GENERIC_ARCHITECTURE_NOISE_RE.search(clean_q)
        or (is_hook_scene and DISTANT_LANDSCAPE_NOISE_RE.search(clean_q))
    ):
        candidate_queries.append(clean_q)
        tokens = clean_q.split()
        if len(tokens) > 3:
            candidate_queries.append(" ".join(tokens[:3]))

    # Scene 1 ALWAYS receives curated portrait/statue/human fallbacks if initial query misses;
    # Inner scenes NEVER fall back to random generic stock unless explicitly guaranteed.
    if is_hook_scene or (guarantee_documentary_photo and not clean_q):
        fallback_pool = SCENE1_HOOK_FALLBACK_QUERIES if is_hook_scene else SCENE_DOCUMENTARY_FALLBACK_QUERIES
        for fb_q in fallback_pool:
            if fb_q not in candidate_queries:
                candidate_queries.append(fb_q)

    if not candidate_queries:
        return None

    vision_fn = (
        (lambda img_bytes: verify_image_relevance_with_gemini(
            img_bytes,
            clean_q or candidate_queries[0],
            scene_text,
            is_hook_scene,
            gemini_api_key,
        ))
        if gemini_api_key.strip()
        else None
    )

    # Pass 1: Strict HD >= 900px width (1080px for Unsplash); Pass 2: >= 500px fallback
    is_landscape = str(platform or "").strip().lower() == "youtube"
    unsplash_orient = "landscape" if is_landscape else "portrait"
    pixabay_orient = "horizontal" if is_landscape else "vertical"

    for min_w in (HD_MIN_WIDTH_PX, FALLBACK_MIN_WIDTH_PX):
        for q_idx, q_text in enumerate(candidate_queries):
            historical = is_historical_or_author_query(q_text)
            providers: List[Tuple[str, List[str]]] = []

            if unsplash_access_key:
                providers.append(
                    ("unsplash", search_unsplash_candidates(
                        q_text,
                        unsplash_access_key,
                        limit=8,
                        min_width=min_w,
                        orientation=unsplash_orient,
                        require_human_or_subject=require_human,
                    ))
                )
            if pixabay_api_key:
                providers.append(
                    ("pixabay", search_pixabay_candidates(
                        q_text,
                        pixabay_api_key,
                        limit=8,
                        min_width=min_w,
                        orientation=pixabay_orient,
                        require_human_or_subject=require_human,
                    ))
                )
            if pexels_api_key:
                providers.append(
                    ("pexels", search_pexels_candidates(q_text, pexels_api_key, limit=8, min_width=min_w, require_human_or_subject=require_human))
                )
            providers.append(
                ("openverse", search_openverse_candidates(q_text, limit=10, min_width=min_w, require_human_or_subject=require_human))
            )
            if historical or is_hook_scene:
                providers.append(
                    ("wikimedia", search_wikimedia_candidates(q_text, limit=8, min_width=min_w, require_human_or_subject=require_human))
                )

            for provider_name, urls in providers:
                if not urls:
                    continue
                res = pick_and_download_distinct(
                    urls[:5],
                    dest_dir,
                    file_stem,
                    used_urls,
                    used_hashes,
                    history_hashes,
                    max_axis=MAX_SCENE_AXIS_PX,
                    min_width=min_w,
                    documentary_grade=True,
                    vision_validator=vision_fn,
                    target_aspect_ratio=(16.0 / 9.0) if is_landscape else (1080.0 / 1350.0),
                    vertical_crop_bias=0.18,
                )
                if res:
                    suffix = "-fallback" if q_idx > 0 else ("-500px" if min_w < HD_MIN_WIDTH_PX else "")
                    return res[0], f"{provider_name}{suffix}", res[1], res[2]

    return None


def derive_query_from_scene(scene: Dict[str, Any]) -> str:
    explicit = str(scene.get("image_query") or scene.get("visual_search_query_en") or "").strip()
    if explicit:
        return sanitize_concrete_image_query(explicit)

    for asset in scene.get("assets") or []:
        if not isinstance(asset, dict):
            continue
        prompt = str(asset.get("prompt") or "").strip()
        if prompt:
            cleaned = re.sub(
                r"\b(archival|19th[- ]century|ink|engraving|etching|monochrome|halftone|illustration|of|dark|gold-embossed|editorial|hardcover)\b",
                " ",
                prompt,
                flags=re.IGNORECASE,
            )
            cleaned = re.sub(r"\s+", " ", cleaned).strip()
            if len(cleaned) >= 4:
                return cleaned
        motif = str(asset.get("motif") or "").strip()
        if motif:
            return f"{motif} historical"

    return ""


def _has_valid_magic_bytes(raw: bytes, expected_kind: str = "image") -> bool:
    if not raw or len(raw) < 64:
        return False
    if expected_kind == "audio":
        return (
            (raw.startswith(b"RIFF") and raw[8:12] == b"WAVE")
            or raw.startswith(b"ID3")
            or (len(raw) >= 2 and raw[0] == 0xFF and (raw[1] & 0xE0) == 0xE0)
            or raw.startswith(b"OggS")
            or raw[4:8] == b"ftyp"
        )
    if (
        raw.startswith(b"\x89PNG\r\n\x1a\n")
        or raw.startswith(b"\xff\xd8")
        or (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP")
        or raw[:6] in (b"GIF87a", b"GIF89a")
    ):
        return True
    head = raw[:512].lstrip().lower()
    return head.startswith(b"<svg") or (b"<svg" in head and b"xmlns" in head)


def is_valid_public_file(rel_path: Any, expected_kind: str = "image") -> Optional[str]:
    """
    Validates that `rel_path` points to a real, non-empty, uncorrupted file inside `public/`.
    Returns normalized relative path string (e.g. `assets/<slug>/foo.jpg`) or None.
    """
    if not isinstance(rel_path, str):
        return None
    cleaned = rel_path.strip().replace("\\", "/").lstrip("/")
    if not cleaned or ".." in Path(cleaned).parts:
        return None
    if cleaned.startswith(("http://", "https://", "data:")):
        return None

    disk_path = Path("public") / cleaned
    if not disk_path.is_file():
        return None
    try:
        if disk_path.stat().st_size <= 128:
            return None
        raw = disk_path.read_bytes()
    except Exception:
        return None

    if expected_kind == "image" and disk_path.suffix.lower() != ".svg":
        if HAS_PIL and Image is not None:
            try:
                with Image.open(io.BytesIO(raw)) as probe:
                    probe.load()
                    pw, ph = probe.size
                if pw < 300 or ph < 200:
                    return None
                return cleaned
            except Exception:
                return None
        _kind, pw, ph = _parse_image_dimensions_stdlib(raw)
        if not _kind or pw < 300 or ph < 200:
            return None
        return cleaned

    return cleaned if _has_valid_magic_bytes(raw, expected_kind=expected_kind) else None


def _adopt_existing_or_remote_image(
    source_val: Any,
    asset_dir: Path,
    ws_media_dir: Path,
    slug: str,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    max_axis: int = 1280,
) -> Optional[str]:
    """
    Resolves either an HTTPS/data URL (downloading & optimizing it locally) OR an existing
    verified file inside `public/` (copying legacy `media/` assets cleanly into `public/assets/<slug>/`),
    returning normalized `assets/<slug>/<filename>` or None.
    """
    if not isinstance(source_val, str) or not source_val.strip():
        return None
    val = source_val.strip()

    if val.startswith(("http://", "https://", "data:image/")):
        ov_res = save_user_override_image(
            val,
            asset_dir,
            ws_media_dir,
            file_stem,
            used_urls,
            used_hashes,
            max_axis=max_axis,
        )
        if ov_res:
            saved_path, _lbl, _sha = ov_res
            return f"assets/{slug}/{saved_path.name}"
        return None

    verified = is_valid_public_file(val, expected_kind="image")
    if not verified:
        # Also allow bare filename inside asset_dir
        if "/" not in val:
            verified = is_valid_public_file(f"assets/{slug}/{val}", expected_kind="image")
    if not verified:
        return None

    src_disk = Path("public") / verified
    target_prefix = f"assets/{slug}/"
    if verified.startswith(target_prefix):
        try:
            shutil.copy2(src_disk, ws_media_dir / src_disk.name)
        except Exception:
            pass
        return verified

    # Migrate legacy `media/<folder_id>/...` into unified `public/assets/<slug>/`
    dest_path = asset_dir / src_disk.name
    try:
        shutil.copy2(src_disk, dest_path)
        shutil.copy2(dest_path, ws_media_dir / dest_path.name)
        return f"assets/{slug}/{dest_path.name}"
    except Exception:
        return None


def _sync_scene_image_fields(sc: Dict[str, Any], rel_path: Optional[str], is_real_photo: bool = True, motif: str = "bust") -> None:
    """
    Explicitly writes the exact verified disk-relative path across ALL scene image fields,
    overwriting any LLM-hallucinated filenames (`assets[].filename`, `image`, `cutout`, etc.).
    If `rel_path` is None, sets missing references cleanly to None so Remotion uses fallbacks.
    """
    sc["mediaPath"] = rel_path
    for alias_key in ("image", "cutout", "image_asset_path", "asset"):
        if alias_key in sc:
            if isinstance(sc[alias_key], dict):
                sc[alias_key]["localPath"] = rel_path
                sc[alias_key]["filename"] = Path(rel_path).name if rel_path else None
            else:
                sc[alias_key] = rel_path

    raw_assets = sc.get("assets")
    if not rel_path:
        if isinstance(raw_assets, list):
            for asset in raw_assets:
                if isinstance(asset, dict):
                    asset["localPath"] = None
                    asset["filename"] = None
        return

    fname = Path(rel_path).name
    if isinstance(raw_assets, list) and raw_assets and isinstance(raw_assets[0], dict):
        primary = dict(raw_assets[0])
        primary["localPath"] = rel_path
        primary["filename"] = fname
        if is_real_photo:
            primary["isRealPhoto"] = True
        kept: List[Dict[str, Any]] = [primary]
        # Keep secondary cutout/backdrop assets ONLY if they already point to verified local files
        for extra in raw_assets[1:]:
            if not isinstance(extra, dict):
                continue
            ex_local = extra.get("localPath") or (
                f"assets/{Path(rel_path).parts[1]}/{extra.get('filename')}"
                if len(Path(rel_path).parts) >= 2 and extra.get("filename")
                else ""
            )
            verified_ex = is_valid_public_file(ex_local, expected_kind="image")
            if verified_ex:
                ex_copy = dict(extra)
                ex_copy["localPath"] = verified_ex
                ex_copy["filename"] = Path(verified_ex).name
                kept.append(ex_copy)
        sc["assets"] = kept
    else:
        sc["assets"] = [
            {
                "id": f"{str(sc.get('id') or 'scene').lower()}-media",
                "filename": fname,
                "localPath": rel_path,
                "type": "cutout",
                "motif": motif,
                **({"isRealPhoto": True} if is_real_photo else {}),
            }
        ]


def fetch_media_for_script(
    script_path: Path,
    episode_id: str = "",
    force: bool = False,
) -> Dict[str, Any]:
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    telemetry = PipelineTelemetryTracker(
        episode_id=episode_id,
        script_json=script,
    )
    telemetry.start_stage("asset_collection")
    slug = str(script.get("slug") or script_path.parent.name).strip()
    platform = str(script.get("platform") or "tiktok").strip().lower()
    folder_id = re.sub(r"[^a-zA-Z0-9._-]+", "-", (episode_id or slug).strip()).strip("-") or slug

    # Unified public asset directory under `public/assets/<slug>/`
    asset_dir = Path("public") / "assets" / slug
    asset_dir.mkdir(parents=True, exist_ok=True)
    book_slug = derive_book_slug(script)
    ws_paths = get_episode_workspace(book_slug, folder_id, create=True)
    ws_media_dir = ws_paths["media_dir"]

    history_path = default_history_path()
    history_list = load_history_hashes(history_path)
    history_hashes: Set[str] = set(history_list)

    used_urls: Set[str] = set()
    used_hashes: Set[str] = set()
    new_hashes: List[str] = []
    pexels_api_key = os.environ.get("PEXELS_API_KEY", "").strip()
    unsplash_access_key = os.environ.get("UNSPLASH_ACCESS_KEY", "").strip()
    pixabay_api_key = os.environ.get("PIXABAY_API_KEY", "").strip()
    gemini_api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    report: Dict[str, Any] = {
        "slug": slug,
        "episodeId": folder_id,
        "bookSlug": book_slug,
        "assetDir": f"assets/{slug}",
        "bookCover": None,
        "coverAHero": None,
        "scenes": {},
    }

    # 1. Real Book Cover (user swap/upload override first -> cached local -> Google Books -> Open Library -> Wikimedia)
    title_ar, title_en, author_en = extract_book_metadata(script)
    existing_book = script.get("bookCoverPath") or script.get("book_cover")
    user_book_override = str(script.get("customBookCoverUrl") or "").strip()

    resolved_book_rel: Optional[str] = None
    if user_book_override:
        resolved_book_rel = _adopt_existing_or_remote_image(
            user_book_override,
            asset_dir,
            ws_media_dir,
            slug,
            "book-cover",
            used_urls,
            used_hashes,
            max_axis=960,
        )
        if resolved_book_rel:
            report["bookCover"] = {"path": resolved_book_rel, "source": "user-swap", "url": user_book_override[:120]}
            print(f"[media-fetcher] User-selected book cover -> {resolved_book_rel}", flush=True)

    if not resolved_book_rel and not force and existing_book:
        resolved_book_rel = _adopt_existing_or_remote_image(
            existing_book,
            asset_dir,
            ws_media_dir,
            slug,
            "book-cover",
            used_urls,
            used_hashes,
            max_axis=960,
        )
        if resolved_book_rel:
            report["bookCover"] = {"path": resolved_book_rel, "source": "cached-or-url"}

    if not resolved_book_rel and (title_ar or title_en):
        book_res = fetch_book_cover(
            title_ar, title_en, author_en, asset_dir, used_urls, used_hashes, history_hashes
        )
        if book_res:
            saved_path, src_name, src_url, sha = book_res
            shutil.copy2(saved_path, ws_media_dir / saved_path.name)
            resolved_book_rel = f"assets/{slug}/{saved_path.name}"
            new_hashes.append(sha)
            report["bookCover"] = {"path": resolved_book_rel, "source": src_name, "url": src_url}
            print(f"[media-fetcher] Book cover ({src_name}) -> {resolved_book_rel}", flush=True)
        else:
            print("[media-fetcher] No valid book cover found; will use styled typographic book card fallback.", flush=True)

    script["bookCoverPath"] = resolved_book_rel
    if "book_cover" in script:
        script["book_cover"] = resolved_book_rel

    # 2. Batched Visual Relevance Resolution (Wikimedia 4s + Unsplash 8-candidate mood/blocklist + <=12 Gemini Vision + >=50% Photo Floor)
    episode_visual_world = (
        script.get("episode_visual_world")
        if isinstance(script.get("episode_visual_world"), dict)
        else {}
    )
    batch_decisions_by_idx: Dict[int, Dict[str, Any]] = {}
    all_scenes = script.get("scenes") or []
    if all_scenes and (unsplash_access_key or any(classify_scene_visual_mode(s) == "archival_person" for s in all_scenes if isinstance(s, dict))):
        batch_input_scenes: List[Dict[str, Any]] = []
        idx_map: List[int] = []
        for idx, sc in enumerate(all_scenes):
            if not isinstance(sc, dict):
                continue
            arch = str(sc.get("archetype") or sc.get("type") or "").lower()
            tpl = str(sc.get("template") or "").lower()
            is_book_scene = arch in ("book-card", "bookcardscene") or tpl == "book_reveal"
            has_override = bool(str(sc.get("customMediaDataUrl") or sc.get("selectedMediaUrl") or "").strip())
            if is_book_scene or has_override:
                continue
            v_mode = classify_scene_visual_mode(sc)
            sc_copy = dict(sc)
            sc_copy["visual_mode"] = v_mode
            if v_mode != "graphic_only" and not (sc_copy.get("image_query") or sc_copy.get("visual_search_query_en")):
                derived_q = derive_query_from_scene(sc)
                if derived_q:
                    sc_copy["image_query"] = derived_q
            idx_map.append(idx)
            batch_input_scenes.append(sc_copy)

        if batch_input_scenes:
            batch_res = resolve_episode_visual_media(
                scenes=batch_input_scenes,
                episode_visual_world=episode_visual_world,
                unsplash_key=unsplash_access_key,
                gemini_key=gemini_api_key,
                orientation=("landscape" if platform == "youtube" else "portrait"),
                is_short=(platform != "youtube"),
            )
            for local_i, orig_i in enumerate(idx_map):
                if local_i < len(batch_res["decisions"]):
                    batch_decisions_by_idx[orig_i] = batch_res["decisions"][local_i]

    # 2b. Contextual Scene Images & Comparison Cutouts
    first_scene_hero_rel: Optional[str] = None
    for idx, sc in enumerate(script.get("scenes") or []):
        if not isinstance(sc, dict):
            continue
        scene_id = str(sc.get("id") or f"Scene{idx + 1:02d}")
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        tpl = str(sc.get("template") or "").lower()
        is_book_scene = arch in ("book-card", "bookcardscene") or tpl == "book_reveal"

        # Honor explicit pre-render user photo upload / 1-click swap choice (even on book-card)
        scene_override = str(sc.get("customMediaDataUrl") or sc.get("selectedMediaUrl") or "").strip()
        if scene_override:
            ov_rel = _adopt_existing_or_remote_image(
                scene_override,
                asset_dir,
                ws_media_dir,
                slug,
                f"{scene_id.lower()}-media",
                used_urls,
                used_hashes,
                max_axis=1280,
            )
            if ov_rel:
                if is_book_scene:
                    sc["bookCoverPath"] = ov_rel
                    if not script.get("bookCoverPath"):
                        script["bookCoverPath"] = ov_rel
                _sync_scene_image_fields(sc, ov_rel, is_real_photo=True)
                if first_scene_hero_rel is None and not is_book_scene:
                    first_scene_hero_rel = ov_rel
                report["scenes"].setdefault(scene_id, {})["mediaPath"] = ov_rel
                print(f"[media-fetcher] {scene_id} (user-override) -> {ov_rel}", flush=True)
                continue

        if is_book_scene:
            if resolved_book_rel:
                sc["bookCoverPath"] = resolved_book_rel
                if "book_cover" in sc:
                    sc["book_cover"] = resolved_book_rel
                _sync_scene_image_fields(sc, resolved_book_rel, is_real_photo=True, motif="book")
                report["scenes"][scene_id] = {"bookCoverPath": resolved_book_rel}
            else:
                # Overwrite any hallucinated LLM filename so BookCardScene cleanly shows the 3D Arabic book card
                sc["bookCoverPath"] = None
                if "book_cover" in sc:
                    sc["book_cover"] = None
                _sync_scene_image_fields(sc, None)
                sc["assets"] = []
                report["scenes"][scene_id] = {"bookCoverPath": None, "fallback": "typographic-book-card"}
            continue

        # Comparison split-screen dual queries (sideA / sideB)
        comp = sc.get("comparisonData")
        if tpl == "comparison" and isinstance(comp, dict):
            for side_key, query_key, path_key in (
                ("sideA", "sideAQueryEn", "sideAMediaPath"),
                ("sideB", "sideBQueryEn", "sideBMediaPath"),
            ):
                q_side = str(comp.get(query_key) or "").strip()
                existing_side = str(comp.get(path_key) or "").strip()
                adopted_side = None if force else _adopt_existing_or_remote_image(
                    existing_side,
                    asset_dir,
                    ws_media_dir,
                    slug,
                    f"{scene_id.lower()}-{side_key.lower()}",
                    used_urls,
                    used_hashes,
                    max_axis=1280,
                )
                if adopted_side:
                    comp[path_key] = adopted_side
                    report["scenes"].setdefault(scene_id, {})[path_key] = adopted_side
                    continue
                if q_side:
                    res = fetch_contextual_image(
                        q_side,
                        asset_dir,
                        f"{scene_id.lower()}-{side_key.lower()}",
                        used_urls,
                        used_hashes,
                        history_hashes,
                        pexels_api_key,
                        unsplash_access_key=unsplash_access_key,
                        pixabay_api_key=pixabay_api_key,
                        platform=platform,
                        gemini_api_key=gemini_api_key,
                        scene_text=str(sc.get("displayText") or ""),
                    )
                    if res:
                        saved_path, prov, src_url, sha = res
                        shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                        rel = f"assets/{slug}/{saved_path.name}"
                        comp[path_key] = rel
                        new_hashes.append(sha)
                        report["scenes"].setdefault(scene_id, {})[path_key] = rel
                        print(f"[media-fetcher] {scene_id} {side_key} ({prov}) -> {rel}", flush=True)
                    else:
                        comp[path_key] = None
                else:
                    comp[path_key] = None

        if platform == "youtube" and arch in ("signature-outro", "signatureoutroscene") and not sc.get("visual_search_query_en"):
            _sync_scene_image_fields(sc, None)
            sc["assets"] = []
            continue

        existing_scene_media = (
            sc.get("mediaPath")
            or sc.get("image_asset_path")
            or sc.get("image")
            or sc.get("cutout")
            or ""
        )
        if not force and existing_scene_media:
            adopted_scene = _adopt_existing_or_remote_image(
                existing_scene_media,
                asset_dir,
                ws_media_dir,
                slug,
                f"{scene_id.lower()}-media",
                used_urls,
                used_hashes,
                max_axis=1280,
            )
            if adopted_scene:
                _sync_scene_image_fields(sc, adopted_scene, is_real_photo=True)
                if first_scene_hero_rel is None:
                    first_scene_hero_rel = adopted_scene
                report["scenes"].setdefault(scene_id, {})["mediaPath"] = adopted_scene
                continue

        query = derive_query_from_scene(sc)
        is_hook_scene = idx == 0 or tpl == "hook"
        must_have_real_photo = is_hook_scene
        batch_dec = batch_decisions_by_idx.get(idx)
        if isinstance(batch_dec, dict):
            eff_mode = batch_dec.get("effective_visual_mode") or "photo"
            sc["visual_mode"] = eff_mode
            if eff_mode == "graphic_only" and not is_hook_scene:
                sc["assets"] = []
                sc["mediaRelevanceSkipped"] = False
                sc.pop("focalPoint", None)
                _sync_scene_image_fields(sc, None)
                report["scenes"].setdefault(scene_id, {})["visual_mode"] = "graphic_only"
                continue

            batched_url = str(batch_dec.get("media_url") or "").strip()
            if batched_url:
                adopted_batched = _adopt_existing_or_remote_image(
                    batched_url,
                    asset_dir,
                    ws_media_dir,
                    slug,
                    f"{scene_id.lower()}-media",
                    used_urls,
                    used_hashes,
                    max_axis=1280,
                )
                if adopted_batched:
                    sc["mediaRelevanceSkipped"] = False
                    if isinstance(batch_dec.get("focal_point"), dict):
                        sc["focalPoint"] = batch_dec["focal_point"]
                    _sync_scene_image_fields(sc, adopted_batched, is_real_photo=True)
                    if first_scene_hero_rel is None:
                        first_scene_hero_rel = adopted_batched
                    report["scenes"].setdefault(scene_id, {}).update(
                        {
                            "mediaPath": adopted_batched,
                            "source": (batch_dec.get("candidate") or {}).get("source", "batched_matcher"),
                            "relevanceScore": batch_dec.get("relevance_score"),
                            "focalPoint": batch_dec.get("focal_point"),
                            "floorPromoted": bool(batch_dec.get("floor_promoted")),
                        }
                    )
                    print(
                        f"[media-fetcher] {scene_id} (batched:{eff_mode} score={batch_dec.get('relevance_score')}) -> {adopted_batched}",
                        flush=True,
                    )
                    continue

        if query or must_have_real_photo:
            res = fetch_contextual_image(
                query,
                asset_dir,
                f"{scene_id.lower()}-media",
                used_urls,
                used_hashes,
                history_hashes,
                pexels_api_key,
                guarantee_documentary_photo=must_have_real_photo,
                is_hook_scene=is_hook_scene,
                unsplash_access_key=unsplash_access_key,
                pixabay_api_key=pixabay_api_key,
                platform=platform,
                gemini_api_key=gemini_api_key,
                scene_text=str(sc.get("displayText") or ""),
            )
            if res:
                saved_path, prov, src_url, sha = res
                shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                rel = f"assets/{slug}/{saved_path.name}"
                sc["mediaRelevanceSkipped"] = False
                _sync_scene_image_fields(sc, rel, is_real_photo=True)
                new_hashes.append(sha)
                if first_scene_hero_rel is None:
                    first_scene_hero_rel = rel
                report["scenes"].setdefault(scene_id, {})["mediaPath"] = rel
                print(f"[media-fetcher] {scene_id} ({prov}) '{query}' -> {rel}", flush=True)
                continue

        print(f"[media-fetcher] {scene_id}: no relevant match for '{query}'; using editorial crimson ink graphic fallback.", flush=True)
        sc["mediaRelevanceSkipped"] = True
        _sync_scene_image_fields(sc, None)

    # 3. Cover A Hero Image (dramatic portrait/cutout)
    existing_cover_a = script.get("coverAHeroPath") or ""
    adopted_cover_a = None if force else _adopt_existing_or_remote_image(
        existing_cover_a,
        asset_dir,
        ws_media_dir,
        slug,
        "cover-a-hero",
        used_urls,
        used_hashes,
        max_axis=1280,
    )
    if adopted_cover_a:
        script["coverAHeroPath"] = adopted_cover_a
        script["coverAsset"] = Path(adopted_cover_a).name
        report["coverAHero"] = {"path": adopted_cover_a, "source": "cached-or-url"}
    else:
        resolved_cover_a: Optional[str] = None
        cover_q = str(script.get("cover_search_query_en") or "").strip()
        if cover_q:
            # Guard cover query against unrelated dark skulls, statues, or mannequins on psychology/habit topics
            if COVER_PSYCH_BLOCKLIST_RE.search(cover_q):
                cover_q = COVER_PSYCH_BLOCKLIST_RE.sub("focused person moody lighting", cover_q).strip()
            res = fetch_contextual_image(
                cover_q,
                asset_dir,
                "cover-a-hero",
                used_urls,
                used_hashes,
                history_hashes,
                pexels_api_key,
                is_hook_scene=True,
                unsplash_access_key=unsplash_access_key,
                pixabay_api_key=pixabay_api_key,
                platform=platform,
                gemini_api_key=gemini_api_key,
                scene_text=f"{script.get('topic') or script.get('title') or ''} (COVER: reject skulls, skeletons, statues, busts, and mannequins)",
            )
            if res and COVER_PSYCH_BLOCKLIST_RE.search(str(res[2] or "")):
                res = None
            if res:
                saved_path, prov, src_url, sha = res
                shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                resolved_cover_a = f"assets/{slug}/{saved_path.name}"
                new_hashes.append(sha)
                report["coverAHero"] = {"path": resolved_cover_a, "source": prov, "url": src_url}
                print(f"[media-fetcher] Cover A hero ({prov}) -> {resolved_cover_a}", flush=True)
        if not resolved_cover_a and first_scene_hero_rel:
            resolved_cover_a = first_scene_hero_rel
            report["coverAHero"] = {"path": first_scene_hero_rel, "source": "scene01-reuse-cover"}
        script["coverAHeroPath"] = resolved_cover_a
        script["coverAsset"] = Path(resolved_cover_a).name if resolved_cover_a else None

    if new_hashes:
        save_history_hashes(history_path, history_list + new_hashes)

    telemetry.bind_script_json(script)
    telemetry.complete_stage("asset_collection")

    script_path.write_text(
        json.dumps(script, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    verify_rep = verify_and_sanitize_script_assets(script_path, episode_id=folder_id)
    report["verification"] = verify_rep
    return report


def verify_and_sanitize_script_assets(
    script_path: Path,
    episode_id: str = "",
) -> Dict[str, Any]:
    """
    Strict pre-render disk verifier:
    - Scans `public/assets/<slug>/` (and any legacy `public/media/<id>/` folder).
    - Validates every image/cover/cutout/sfx path in `script.json` with `os.path.isfile` + Pillow/magic bytes.
    - Matches existing local files when possible, or resets missing/corrupted image fields cleanly to `null`
      with a clear warning so Remotion renders fallbacks cleanly instead of crashing with HTTP 404.
    """
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    telemetry = PipelineTelemetryTracker(
        episode_id=episode_id,
        script_json=script,
    )
    telemetry.start_stage("asset_collection")
    slug = str(script.get("slug") or script_path.parent.name).strip()
    platform = str(script.get("platform") or "tiktok").strip().lower()
    folder_id = re.sub(r"[^a-zA-Z0-9._-]+", "-", (episode_id or slug).strip()).strip("-") or slug

    asset_dir = Path("public") / "assets" / slug
    disk_images: List[str] = []
    for base_dir in (asset_dir, Path("public") / "media" / folder_id, Path("public") / "media" / slug):
        if base_dir.is_dir():
            for fp in sorted(base_dir.iterdir()):
                if fp.is_file():
                    rel = fp.relative_to(Path("public")).as_posix()
                    if is_valid_public_file(rel, expected_kind="image"):
                        if rel not in disk_images:
                            disk_images.append(rel)

    warnings: List[str] = []
    verified_count = 0

    def _find_disk_match(*prefixes: str) -> Optional[str]:
        low_prefixes = [p.lower() for p in prefixes if p]
        for pref in low_prefixes:
            for rel in disk_images:
                if Path(rel).name.lower().startswith(pref):
                    return rel
        return None

    def _check_img_field(raw_val: Any, label: str, fallback_prefixes: Tuple[str, ...] = ()) -> Optional[str]:
        nonlocal verified_count
        if not raw_val:
            return None
        if contains_banned_placeholder(raw_val) is not None:
            warnings.append(f"{label}: banned placeholder '{raw_val}' rejected -> clean_typography")
            return None
        v = is_valid_public_file(raw_val, expected_kind="image")
        if v and contains_banned_placeholder(v) is None:
            verified_count += 1
            return v
        # Allow matching bare cover filename in asset_dir
        if isinstance(raw_val, str) and "/" not in raw_val.strip():
            v2 = is_valid_public_file(f"assets/{slug}/{raw_val.strip()}", expected_kind="image")
            if v2 and contains_banned_placeholder(v2) is None:
                verified_count += 1
                return v2
        matched = _find_disk_match(*fallback_prefixes)
        if matched and contains_banned_placeholder(matched) is None:
            warnings.append(f"{label}: replaced missing '{raw_val}' with verified '{matched}'")
            verified_count += 1
            return matched
        warnings.append(f"{label}: missing/invalid '{raw_val}' -> set to null")
        return None

    # Top-level cover & hero checks
    verified_book = _check_img_field(
        script.get("bookCoverPath") or script.get("book_cover"),
        "script.bookCoverPath",
        ("book-cover",),
    )
    script["bookCoverPath"] = verified_book
    if "book_cover" in script:
        script["book_cover"] = verified_book

    verified_cover_hero = _check_img_field(
        script.get("coverAHeroPath"),
        "script.coverAHeroPath",
        ("cover-a-hero", "scene01-media", "scene01"),
    )
    script["coverAHeroPath"] = verified_cover_hero

    cover_asset_raw = script.get("coverAsset")
    if isinstance(cover_asset_raw, str) and cover_asset_raw.strip():
        candidate_ca = cover_asset_raw if "/" in cover_asset_raw else f"assets/{slug}/{cover_asset_raw.strip()}"
        verified_ca = is_valid_public_file(candidate_ca, expected_kind="image")
        if verified_ca and verified_ca.startswith(f"assets/{slug}/"):
            script["coverAsset"] = Path(verified_ca).name
            verified_count += 1
        elif verified_cover_hero and verified_cover_hero.startswith(f"assets/{slug}/"):
            script["coverAsset"] = Path(verified_cover_hero).name
        else:
            warnings.append(f"script.coverAsset: missing '{cover_asset_raw}' -> set to null")
            script["coverAsset"] = None
    elif verified_cover_hero and verified_cover_hero.startswith(f"assets/{slug}/"):
        script["coverAsset"] = Path(verified_cover_hero).name

    # Per-scene image / cutout / comparison / book checks
    for idx, sc in enumerate(script.get("scenes") or []):
        if not isinstance(sc, dict):
            continue
        scene_id = str(sc.get("id") or f"Scene{idx + 1:02d}")
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        tpl = str(sc.get("template") or "").lower()
        is_book_scene = arch in ("book-card", "bookcardscene") or tpl == "book_reveal"

        if "bookCoverPath" in sc or "book_cover" in sc or is_book_scene:
            sc_book = _check_img_field(
                sc.get("bookCoverPath") or sc.get("book_cover") or verified_book,
                f"{scene_id}.bookCoverPath",
                ("book-cover",),
            )
            sc["bookCoverPath"] = sc_book
            if "book_cover" in sc:
                sc["book_cover"] = sc_book

        sc_media = _check_img_field(
            sc.get("mediaPath") or sc.get("image") or sc.get("cutout") or sc.get("image_asset_path"),
            f"{scene_id}.mediaPath",
            (f"{scene_id.lower()}-media", f"{scene_id.lower()}-", "book-cover" if is_book_scene else ""),
        )
        if not sc_media and is_book_scene and verified_book:
            sc_media = verified_book

        # Inspect individual assets[] list for unbacked/hallucinated entries
        if isinstance(sc.get("assets"), list):
            clean_assets: List[Dict[str, Any]] = []
            for a_idx, asset in enumerate(sc["assets"]):
                if not isinstance(asset, dict):
                    continue
                cand_rel = asset.get("localPath") or (
                    f"assets/{slug}/{asset.get('filename')}"
                    if isinstance(asset.get("filename"), str) and asset.get("filename").strip()
                    else None
                )
                valid_a = is_valid_public_file(cand_rel, expected_kind="image")
                if not valid_a and a_idx == 0 and sc_media:
                    valid_a = sc_media
                if valid_a:
                    a_copy = dict(asset)
                    a_copy["localPath"] = valid_a
                    a_copy["filename"] = Path(valid_a).name
                    clean_assets.append(a_copy)
                    if not sc_media and a_idx == 0:
                        sc_media = valid_a
                    verified_count += 1
                else:
                    if cand_rel:
                        warnings.append(f"{scene_id}.assets[{a_idx}]: missing/invalid '{cand_rel}' -> cleared")
            sc["assets"] = clean_assets

        sc["mediaPath"] = sc_media
        for alias_key in ("image", "cutout", "image_asset_path", "asset"):
            if alias_key in sc:
                if isinstance(sc[alias_key], dict):
                    sc[alias_key]["localPath"] = sc_media
                    sc[alias_key]["filename"] = Path(sc_media).name if sc_media else None
                else:
                    sc[alias_key] = sc_media

        comp = sc.get("comparisonData")
        if isinstance(comp, dict):
            for path_key, side_tag in (("sideAMediaPath", "sidea"), ("sideBMediaPath", "sideb")):
                if comp.get(path_key):
                    comp[path_key] = _check_img_field(
                        comp.get(path_key),
                        f"{scene_id}.comparisonData.{path_key}",
                        (f"{scene_id.lower()}-{side_tag}",),
                    )

        guard_res = validate_scene_asset(
            sc,
            scene_index=idx,
            base_dir=Path("public"),
        )
        if not guard_res.passed:
            warnings.append(f"{scene_id}: AssetGuard rejected image ({guard_res.reason}) -> programmatic visual beat")
            if not sc.get("visual_beats"):
                sc["visual_beats"] = build_programmatic_visual_beat_fallback(sc)
        elif not sc.get("mediaPath") and arch not in ("signature-outro", "signatureoutroscene") and not sc.get("visual_beats"):
            sc["visual_beats"] = build_programmatic_visual_beat_fallback(sc)
        apply_technique_routing_to_scene(
            sc,
            blueprint_id="athar_youtube_ar" if platform == "youtube" else "athar_tiktok_ar",
            scene_index=idx,
            asset_guard_passed=guard_res.passed if (sc.get("mediaPath") or not guard_res.passed) else None,
            has_face=guard_res.has_face,
            book_title=str(sc.get("bookTitle") or script.get("book_title_ar") or ""),
            is_closing=(idx == len(script.get("scenes") or []) - 1),
        )

    # Verify voice + core SFX presence
    audio_warnings: List[str] = []
    voice_rel = f"assets/{slug}/voice.mp3"
    if not is_valid_public_file(voice_rel, expected_kind="audio"):
        audio_warnings.append(f"voice: missing or empty '{voice_rel}'")
    for req_sfx in (
        "sfx/athar_stamp.wav",
        "sfx/bass_impact.wav",
        "sfx/brush_slash.wav",
        "sfx/whip_whoosh.wav",
        "sfx/light_flare.wav",
        "sfx/paper_rip.wav",
        "sfx/punch_thud.wav",
        "sfx/music-bed.mp3",
        "sfx/ambient-drone.mp3",
    ):
        if not is_valid_public_file(req_sfx, expected_kind="audio"):
            audio_warnings.append(f"sfx: missing or empty '{req_sfx}'")

    write_episode_workspace(script, episode_id=folder_id)
    script_path.write_text(
        json.dumps(script, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    for w in warnings:
        print(f"[media-verify] WARNING: {w}", flush=True)
    for aw in audio_warnings:
        print(f"[media-verify] AUDIO WARNING: {aw}", flush=True)
    print(
        f"[media-verify] Verified {verified_count} image refs on disk for '{slug}' (cleared={len(warnings)}, audio_warnings={len(audio_warnings)})",
        flush=True,
    )
    return {
        "slug": slug,
        "verifiedImages": verified_count,
        "clearedOrReplaced": len(warnings),
        "warnings": warnings,
        "audioWarnings": audio_warnings,
    }


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Fetch real book covers & deduplicated scene media for Athar Studio")
    p.add_argument("--script", required=True, help="Path to src/videos/<slug>/script.json")
    p.add_argument("--episode-id", default="", help="Episode ID or slug for factory workspace archival")
    p.add_argument("--force", action="store_true", help="Re-download even if local media files already exist")
    p.add_argument("--verify-only", action="store_true", help="Only verify/sanitize all local public/ media refs on disk without remote fetching")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    if args.verify_only:
        report = verify_and_sanitize_script_assets(Path(args.script), episode_id=args.episode_id)
        print(f"[media-verify] Summary: {json.dumps(report, ensure_ascii=False)}", flush=True)
        return
    report = fetch_media_for_script(
        Path(args.script),
        episode_id=args.episode_id,
        force=args.force,
    )
    print(f"[media-fetcher] Summary: {json.dumps(report, ensure_ascii=False)}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[media-fetcher] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
