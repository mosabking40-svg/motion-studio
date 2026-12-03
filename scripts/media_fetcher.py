#!/usr/bin/env python3
"""
Athar Studio Zero-Cost Real Media & Book Cover Fetcher (Deduplicated, Local-Cached):
- Fetches real book covers via Google Books -> Open Library -> Wikimedia Commons
  using Arabic title first and English fallback (`book_title_en` + `author_en`).
- Fetches unique, non-repeating contextual photos/archival artworks per scene via
  Wikimedia Commons + Openverse (+ optional Pexels API boost when PEXELS_API_KEY is set).
- Validates HTTP 200, image integrity (Pillow / imghdr + header dimensions), and min width >= 220px.
- Enforces strict intra-episode URL + SHA-256 deduplication AND cross-episode history cache.
- Downloads & optimizes assets into `public/media/<episode_id>/` and records relative
  paths (ready for Remotion `staticFile(...)`) inside `script.json`.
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

try:
    from PIL import Image, ImageOps  # type: ignore
    HAS_PIL = True
except Exception:
    Image = None  # type: ignore
    ImageOps = None  # type: ignore
    HAS_PIL = False


USER_AGENT = "AtharDocumentaryStudio/2.0 (https://github.com/mosabking40-svg/motion-studio; media-fetcher)"
MIN_WIDTH_PX = 220
MIN_IMAGE_BYTES = 4 * 1024
MAX_IMAGE_BYTES = 18 * 1024 * 1024
DEFAULT_HISTORY_LIMIT = 250

WIKIMEDIA_BLOCKLIST_RE = re.compile(
    r"\b(car|minivan|sedona|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|"
    r"logo|flag|screenshot|map_of|blank_map|coat_of_arms|signature|autograph|"
    r"diagram|chart|stub|icon|button|arrow|qr_code|barcode)\b",
    re.IGNORECASE,
)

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


def validate_and_optimize_image(
    raw: bytes,
    min_width: int = MIN_WIDTH_PX,
    max_axis: int = 1280,
) -> Optional[Tuple[bytes, str, int, int]]:
    """
    Validates image bytes (Pillow primary + imghdr/header fallback), enforces min_width >= 220px,
    and optimizes/resizes cleanly into JPEG or PNG (preserving transparency when present).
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

                has_alpha = img.mode in ("RGBA", "LA") or (
                    img.mode == "P" and "transparency" in img.info
                )
                if max(w, h) > max_axis:
                    scale = max_axis / float(max(w, h))
                    new_w = max(min_width, int(round(w * scale)))
                    new_h = max(120, int(round(h * scale)))
                    img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
                    w, h = img.size

                out = io.BytesIO()
                if has_alpha:
                    img.convert("RGBA").save(out, format="PNG", optimize=True)
                    return out.getvalue(), "png", w, h

                img.convert("RGB").save(out, format="JPEG", quality=88, optimize=True)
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


def search_wikimedia_candidates(query: str, limit: int = 8, is_book: bool = False) -> List[str]:
    if not query.strip():
        return []
    search_variants = (
        [f"{query} book cover", f"{query} first edition cover", query]
        if is_book
        else [query]
    )
    urls: List[str] = []
    seen: Set[str] = set()

    for q in search_variants:
        api_url = (
            "https://commons.wikimedia.org/w/api.php?"
            f"action=query&generator=search&gsrnamespace=6&gsrsearch={urllib.parse.quote(q)}"
            f"&gsrlimit={limit}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1200&format=json"
        )
        data = http_get_json(api_url, timeout=12.0)
        if not isinstance(data, dict):
            continue
        pages = list(((data.get("query") or {}).get("pages") or {}).values())
        # Keep deterministic search rank order if available
        pages.sort(key=lambda p: int(p.get("index", 999)) if isinstance(p, dict) else 999)
        for page in pages:
            title = str(page.get("title") or "")
            if WIKIMEDIA_BLOCKLIST_RE.search(title):
                continue
            info = (page.get("imageinfo") or [{}])[0]
            mime = str(info.get("mime") or "").lower()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                continue
            orig_w = int(info.get("width") or 0)
            if orig_w and orig_w < MIN_WIDTH_PX:
                continue
            img_url = str(info.get("thumburl") or info.get("url") or "").strip()
            if img_url and img_url not in seen:
                seen.add(img_url)
                urls.append(img_url)
    return urls


def search_openverse_candidates(query: str, limit: int = 10) -> List[str]:
    if not query.strip():
        return []
    api_url = (
        "https://api.openverse.org/v1/images/?"
        f"q={urllib.parse.quote(query)}&page_size={limit}"
    )
    data = http_get_json(api_url, timeout=12.0)
    if not isinstance(data, dict):
        return []
    urls: List[str] = []
    seen: Set[str] = set()
    for item in data.get("results") or []:
        if not isinstance(item, dict):
            continue
        w = int(item.get("width") or 0)
        if w and w < MIN_WIDTH_PX:
            continue
        raw_url = str(item.get("url") or item.get("thumbnail") or "").strip()
        if not raw_url.startswith("http"):
            continue
        if raw_url not in seen:
            seen.add(raw_url)
            urls.append(raw_url)
    return urls


def search_pexels_candidates(query: str, api_key: str, limit: int = 8) -> List[str]:
    if not query.strip() or not api_key.strip():
        return []
    api_url = (
        "https://api.pexels.com/v1/search?"
        f"query={urllib.parse.quote(query)}&per_page={limit}"
    )
    data = http_get_json(api_url, headers={"Authorization": api_key.strip()}, timeout=12.0)
    if not isinstance(data, dict):
        return []
    urls: List[str] = []
    seen: Set[str] = set()
    for photo in data.get("photos") or []:
        src = (photo or {}).get("src") or {}
        cand = str(src.get("large2x") or src.get("large") or src.get("original") or "").strip()
        if cand and cand not in seen:
            seen.add(cand)
            urls.append(cand)
    return urls


def pick_and_download_distinct(
    candidate_urls: List[str],
    dest_dir: Path,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    history_hashes: Set[str],
    max_axis: int = 1280,
) -> Optional[Tuple[Path, str, str]]:
    """
    Downloads ranked candidate URLs, validates HTTP 200 & image >= 220px wide,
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

        validated = validate_and_optimize_image(raw_bytes, min_width=MIN_WIDTH_PX, max_axis=max_axis)
        if not validated:
            continue
        opt_bytes, ext, _w, _h = validated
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
        gb_urls, dest_dir, "book-cover", used_urls, used_hashes, history_hashes, max_axis=960
    )
    if res:
        return res[0], "google-books", res[1], res[2]

    # 2. Open Library Search + Covers API
    ol_urls = search_openlibrary_cover_candidates(title_ar, title_en, author_en)
    res = pick_and_download_distinct(
        ol_urls, dest_dir, "book-cover", used_urls, used_hashes, history_hashes, max_axis=960
    )
    if res:
        return res[0], "open-library", res[1], res[2]

    # 3. Wikimedia Commons book cover search
    wiki_q = f"{title_en} {author_en}".strip() or title_ar
    wm_urls = search_wikimedia_candidates(wiki_q, limit=8, is_book=True)
    res = pick_and_download_distinct(
        wm_urls, dest_dir, "book-cover", used_urls, used_hashes, history_hashes, max_axis=960
    )
    if res:
        return res[0], "wikimedia-commons", res[1], res[2]

    return None


def is_historical_or_author_query(query: str) -> bool:
    if HISTORICAL_AUTHOR_HINTS_RE.search(query):
        return True
    if MODERN_SCENE_HINTS_RE.search(query):
        return False
    return True


def fetch_contextual_image(
    query: str,
    dest_dir: Path,
    file_stem: str,
    used_urls: Set[str],
    used_hashes: Set[str],
    history_hashes: Set[str],
    pexels_api_key: str,
) -> Optional[Tuple[Path, str, str, str]]:
    clean_q = re.sub(r"\s+", " ", (query or "").strip())
    if not clean_q:
        return None

    historical = is_historical_or_author_query(clean_q)
    use_pexels_first = bool(pexels_api_key) and not historical

    providers: List[Tuple[str, List[str]]] = []
    if use_pexels_first:
        providers.append(("pexels", search_pexels_candidates(clean_q, pexels_api_key)))
        providers.append(("wikimedia", search_wikimedia_candidates(clean_q, limit=8)))
        providers.append(("openverse", search_openverse_candidates(clean_q, limit=10)))
    else:
        providers.append(("wikimedia", search_wikimedia_candidates(clean_q, limit=8)))
        providers.append(("openverse", search_openverse_candidates(clean_q, limit=10)))
        if pexels_api_key:
            providers.append(("pexels", search_pexels_candidates(clean_q, pexels_api_key)))

    for provider_name, urls in providers:
        if not urls:
            continue
        res = pick_and_download_distinct(
            urls, dest_dir, file_stem, used_urls, used_hashes, history_hashes, max_axis=1280
        )
        if res:
            return res[0], provider_name, res[1], res[2]

    return None


def derive_query_from_scene(scene: Dict[str, Any]) -> str:
    explicit = str(scene.get("visual_search_query_en") or "").strip()
    if explicit:
        return explicit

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


def fetch_media_for_script(
    script_path: Path,
    episode_id: str = "",
    force: bool = False,
) -> Dict[str, Any]:
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    slug = str(script.get("slug") or script_path.parent.name).strip()
    folder_id = re.sub(r"[^a-zA-Z0-9._-]+", "-", (episode_id or slug).strip()).strip("-") or slug

    media_dir = Path("public") / "media" / folder_id
    media_dir.mkdir(parents=True, exist_ok=True)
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

    report: Dict[str, Any] = {
        "slug": slug,
        "episodeId": folder_id,
        "bookSlug": book_slug,
        "bookCover": None,
        "coverAHero": None,
        "scenes": {},
    }

    # 1. Real Book Cover (user swap/upload override first -> Google Books -> Open Library -> Wikimedia)
    title_ar, title_en, author_en = extract_book_metadata(script)
    existing_book = str(script.get("bookCoverPath") or "").strip()
    user_book_override = str(script.get("customBookCoverUrl") or "").strip()
    if user_book_override:
        ov_res = save_user_override_image(
            user_book_override,
            media_dir,
            ws_media_dir,
            "book-cover",
            used_urls,
            used_hashes,
            max_axis=960,
        )
        if ov_res:
            saved_path, src_label, sha = ov_res
            rel_path = f"media/{folder_id}/{saved_path.name}"
            script["bookCoverPath"] = rel_path
            new_hashes.append(sha)
            report["bookCover"] = {"path": rel_path, "source": "user-swap", "url": src_label}
            print(f"[media-fetcher] User-selected book cover -> {rel_path}", flush=True)

    if not report["bookCover"]:
        if not force and existing_book and (Path("public") / existing_book).is_file():
            shutil.copy2(Path("public") / existing_book, ws_media_dir / Path(existing_book).name)
            report["bookCover"] = {"path": existing_book, "source": "cached"}
        elif title_ar or title_en:
            book_res = fetch_book_cover(
                title_ar, title_en, author_en, media_dir, used_urls, used_hashes, history_hashes
            )
            if book_res:
                saved_path, src_name, src_url, sha = book_res
                shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                rel_path = f"media/{folder_id}/{saved_path.name}"
                script["bookCoverPath"] = rel_path
                new_hashes.append(sha)
                report["bookCover"] = {"path": rel_path, "source": src_name, "url": src_url}
                print(f"[media-fetcher] Book cover ({src_name}) -> {rel_path}", flush=True)
            else:
                print("[media-fetcher] No valid book cover found; will use typographic book card fallback.", flush=True)

    # 2. Contextual Scene Images & Comparison Cutouts
    first_scene_hero_rel: Optional[str] = None
    for idx, sc in enumerate(script.get("scenes") or []):
        if not isinstance(sc, dict):
            continue
        scene_id = str(sc.get("id") or f"Scene{idx + 1:02d}")
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        tpl = str(sc.get("template") or "").lower()

        if arch in ("book-card", "bookcardscene") and script.get("bookCoverPath"):
            sc["bookCoverPath"] = script["bookCoverPath"]
            report["scenes"][scene_id] = {"bookCoverPath": script["bookCoverPath"]}
            continue

        # Honor explicit pre-render user photo upload / 1-click swap choice first
        scene_override = str(sc.get("customMediaDataUrl") or sc.get("selectedMediaUrl") or "").strip()
        if scene_override:
            ov_res = save_user_override_image(
                scene_override,
                media_dir,
                ws_media_dir,
                f"{scene_id.lower()}-media",
                used_urls,
                used_hashes,
                max_axis=1280,
            )
            if ov_res:
                saved_path, prov_url, sha = ov_res
                rel = f"media/{folder_id}/{saved_path.name}"
                sc["mediaPath"] = rel
                if isinstance(sc.get("assets"), list) and sc["assets"] and isinstance(sc["assets"][0], dict):
                    sc["assets"][0]["localPath"] = rel
                    sc["assets"][0]["isRealPhoto"] = True
                new_hashes.append(sha)
                if first_scene_hero_rel is None:
                    first_scene_hero_rel = rel
                report["scenes"].setdefault(scene_id, {})["mediaPath"] = rel
                print(f"[media-fetcher] {scene_id} (user-override) -> {rel}", flush=True)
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
                if not force and existing_side and (Path("public") / existing_side).is_file():
                    shutil.copy2(Path("public") / existing_side, ws_media_dir / Path(existing_side).name)
                    continue
                if q_side:
                    res = fetch_contextual_image(
                        q_side,
                        media_dir,
                        f"{scene_id.lower()}-{side_key.lower()}",
                        used_urls,
                        used_hashes,
                        history_hashes,
                        pexels_api_key,
                    )
                    if res:
                        saved_path, prov, src_url, sha = res
                        shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                        rel = f"media/{folder_id}/{saved_path.name}"
                        comp[path_key] = rel
                        new_hashes.append(sha)
                        report["scenes"].setdefault(scene_id, {})[path_key] = rel
                        print(f"[media-fetcher] {scene_id} {side_key} ({prov}) -> {rel}", flush=True)

        if arch in ("signature-outro", "signatureoutroscene") and not sc.get("visual_search_query_en"):
            continue

        existing_scene_media = str(sc.get("mediaPath") or "").strip()
        if not force and existing_scene_media and (Path("public") / existing_scene_media).is_file():
            shutil.copy2(Path("public") / existing_scene_media, ws_media_dir / Path(existing_scene_media).name)
            if first_scene_hero_rel is None:
                first_scene_hero_rel = existing_scene_media
            report["scenes"].setdefault(scene_id, {})["mediaPath"] = existing_scene_media
            continue

        query = derive_query_from_scene(sc)
        if not query:
            continue

        res = fetch_contextual_image(
            query,
            media_dir,
            f"{scene_id.lower()}-media",
            used_urls,
            used_hashes,
            history_hashes,
            pexels_api_key,
        )
        if res:
            saved_path, prov, src_url, sha = res
            shutil.copy2(saved_path, ws_media_dir / saved_path.name)
            rel = f"media/{folder_id}/{saved_path.name}"
            sc["mediaPath"] = rel
            if isinstance(sc.get("assets"), list) and sc["assets"]:
                if isinstance(sc["assets"][0], dict):
                    sc["assets"][0]["localPath"] = rel
                    sc["assets"][0]["isRealPhoto"] = True
            new_hashes.append(sha)
            if first_scene_hero_rel is None:
                first_scene_hero_rel = rel
            report["scenes"].setdefault(scene_id, {})["mediaPath"] = rel
            print(f"[media-fetcher] {scene_id} ({prov}) '{query}' -> {rel}", flush=True)
        else:
            print(f"[media-fetcher] {scene_id}: no remote match for '{query}'; fallback preserved.", flush=True)

    # 3. Cover A Hero Image (dramatic portrait/cutout)
    existing_cover_a = str(script.get("coverAHeroPath") or "").strip()
    if not force and existing_cover_a and (Path("public") / existing_cover_a).is_file():
        shutil.copy2(Path("public") / existing_cover_a, ws_media_dir / Path(existing_cover_a).name)
        report["coverAHero"] = {"path": existing_cover_a, "source": "cached"}
    else:
        cover_q = str(script.get("cover_search_query_en") or "").strip()
        if cover_q:
            res = fetch_contextual_image(
                cover_q,
                media_dir,
                "cover-a-hero",
                used_urls,
                used_hashes,
                history_hashes,
                pexels_api_key,
            )
            if res:
                saved_path, prov, src_url, sha = res
                shutil.copy2(saved_path, ws_media_dir / saved_path.name)
                rel = f"media/{folder_id}/{saved_path.name}"
                script["coverAHeroPath"] = rel
                new_hashes.append(sha)
                report["coverAHero"] = {"path": rel, "source": prov, "url": src_url}
                print(f"[media-fetcher] Cover A hero ({prov}) -> {rel}", flush=True)
        if not script.get("coverAHeroPath") and first_scene_hero_rel:
            script["coverAHeroPath"] = first_scene_hero_rel
            report["coverAHero"] = {"path": first_scene_hero_rel, "source": "scene01-reuse-cover"}

    if new_hashes:
        save_history_hashes(history_path, history_list + new_hashes)

    # Refresh isolated workspace manifest & timeline map with resolved media paths
    write_episode_workspace(script, episode_id=folder_id)

    script_path.write_text(
        json.dumps(script, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return report


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Fetch real book covers & deduplicated scene media for Athar Studio")
    p.add_argument("--script", required=True, help="Path to src/videos/<slug>/script.json")
    p.add_argument("--episode-id", default="", help="Episode ID or slug for public/media/<episode_id>/")
    p.add_argument("--force", action="store_true", help="Re-download even if local media files already exist")
    return p.parse_args()


def main() -> None:
    args = parse_args()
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
