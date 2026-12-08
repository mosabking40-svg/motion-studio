"""Stage 4 Copyright-Safe 16:9 Media & Book Cover Resolver for Track-B.

Implements:
- Allowlisted source waterfall: Unsplash -> Pixabay -> Pexels (16:9 landscape),
  plus Google Books -> Open Library for BookCitationCard covers.
- Pure-stdlib image magic-byte, integrity, and dimension validation (PNG, JPEG,
  WebP, and sanitized UTF-8 SVG), with optional lazy PIL.Image verification.
- Deterministic dark editorial 16:9 procedural SVG fallback generator so offline
  or missing assets never produce broken frames.
- ContentAddressedCache SHA-256 artifact caching and CI secret masking/scrubbing.
"""

from __future__ import annotations

import hashlib
import html
import inspect
import io
import json
import os
from pathlib import Path
import re
import shutil
import struct
import sys
import tempfile
from typing import Any, Callable, Iterable, TextIO
import urllib.error
import urllib.parse
import urllib.request

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import (
    ContentAddressedCache,
    build_stage_cache_key,
    sha256_file,
)
from track_b.vault_reader import emit_ci_mask, scrub_text
from track_b.visual_media_matcher import (
    classify_scene_visual_mode,
    filter_and_deduplicate_candidates,
    lookup_wikimedia_archival_person,
    resolve_episode_visual_media,
    sanitize_concrete_image_query,
    score_candidate_deterministic,
)

ALLOWED_MEDIA_SOURCES: tuple[str, ...] = (
    "unsplash",
    "pixabay",
    "pexels",
    "google_books",
    "open_library",
    "wikimedia",
    "procedural_fallback",
)

CANONICAL_MOTIFS: tuple[str, ...] = (
    "grid_radar",
    "balance_scale",
    "compound_curve",
    "dossier_frame",
    "book_emblem",
)

_MEDIA_TIMEOUT_SEC = 15.0
_MAX_IMAGE_BYTES = 18 * 1024 * 1024
_USER_AGENT = "TrackB-MediaCompiler/1.2 (16:9 editorial documentary resolver)"
_SVG_UNSAFE_RE = re.compile(r"<script\b|javascript:|on[a-z]+\s*=", re.IGNORECASE)
_SVG_DIM_NUM_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)")


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_copy_file(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        with src.open("rb") as src_h, os.fdopen(fd, "wb") as dst_h:
            shutil.copyfileobj(src_h, dst_h, length=65_536)
            dst_h.flush()
            os.fsync(dst_h.fileno())
        os.replace(tmp_path, dest)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _parse_svg_dimensions(svg_text: str) -> tuple[int, int]:
    vb_match = re.search(
        r'viewBox\s*=\s*["\']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["\']',
        svg_text,
        re.IGNORECASE,
    )
    if vb_match:
        return int(float(vb_match.group(1))), int(float(vb_match.group(2)))

    w_match = re.search(r'<svg\b[^>]*\bwidth\s*=\s*["\']([^"\']+)["\']', svg_text, re.IGNORECASE)
    h_match = re.search(r'<svg\b[^>]*\bheight\s*=\s*["\']([^"\']+)["\']', svg_text, re.IGNORECASE)
    if w_match and h_match:
        wn = _SVG_DIM_NUM_RE.search(w_match.group(1))
        hn = _SVG_DIM_NUM_RE.search(h_match.group(1))
        if wn and hn:
            return int(float(wn.group(1))), int(float(hn.group(1)))
    return 0, 0


def _parse_raster_dimensions_stdlib(raw: bytes) -> tuple[str, int, int]:
    """Inspect PNG, JPEG, or WebP headers cleanly in pure Python stdlib."""
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        if len(raw) < 33 or raw[12:16] != b"IHDR":
            return "png", 0, 0
        ihdr_len = struct.unpack(">I", raw[8:12])[0]
        if ihdr_len != 13 or b"IDAT" not in raw:
            return "png", 0, 0
        w, h = struct.unpack(">II", raw[16:24])
        return "png", int(w), int(h)

    if raw.startswith(b"\xff\xd8"):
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
            if marker in (
                0xC0,
                0xC1,
                0xC2,
                0xC3,
                0xC5,
                0xC6,
                0xC7,
                0xC9,
                0xCA,
                0xCB,
                0xCD,
                0xCE,
                0xCF,
            ):
                if idx + 7 <= n:
                    h, w = struct.unpack(">HH", raw[idx + 3 : idx + 7])
                    return "jpeg", int(w), int(h)
                break
            idx += seg_len
        return "jpeg", 0, 0

    if len(raw) >= 30 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        riff_size = struct.unpack("<I", raw[4:8])[0]
        if len(raw) < riff_size + 8 and len(raw) < 64:
            return "webp", 0, 0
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
        return "webp", 0, 0

    return "", 0, 0


def validate_image_bytes(
    data: bytes,
    min_width: int = 960,
    min_height: int = 540,
    allow_svg: bool = False,
) -> tuple[bool, str, tuple[int, int]]:
    """Validate image magic bytes, structural integrity, and minimum pixel dimensions."""
    if not isinstance(data, (bytes, bytearray)) or len(data) < 24:
        return False, "empty_or_too_small", (0, 0)

    raw = bytes(data)
    if len(raw) > _MAX_IMAGE_BYTES:
        return False, "oversized", (0, 0)

    head_lower = raw[:256].lstrip().lower()
    if head_lower.startswith((b"<!doctype", b"<html", b"{", b"[")):
        return False, "non_image_payload", (0, 0)

    # Controlled SVG validation
    if b"<svg" in raw[:512].lower():
        if not allow_svg:
            return False, "svg_disallowed", (0, 0)
        try:
            svg_text = raw.decode("utf-8")
        except UnicodeDecodeError:
            return False, "svg_invalid_utf8", (0, 0)
        lower_svg = svg_text.lower()
        if "<svg" not in lower_svg or "</svg>" not in lower_svg:
            return False, "svg_truncated", (0, 0)
        if _SVG_UNSAFE_RE.search(svg_text):
            return False, "svg_unsafe_content", (0, 0)
        w, h = _parse_svg_dimensions(svg_text)
        if w < min_width or h < min_height:
            return False, "svg_below_min_dimensions", (w, h)
        return True, "svg", (w, h)

    fmt, w, h = _parse_raster_dimensions_stdlib(raw)
    if not fmt or w <= 0 or h <= 0:
        return False, fmt or "unknown_format", (0, 0)

    # Optional lazy Pillow structural integrity check when installed
    try:
        from PIL import Image  # Lazy optional dependency

        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(raw)) as img:
            pw, ph = img.size
            if pw > 0 and ph > 0:
                w, h = int(pw), int(ph)
    except ImportError:
        pass
    except Exception:
        return False, f"{fmt}_corrupt", (0, 0)

    if w < min_width or h < min_height:
        return False, fmt, (w, h)
    return True, fmt, (w, h)


def _select_canonical_motif(motif: str) -> str:
    cleaned = re.sub(r"[^a-z0-9_]+", "_", (motif or "").strip().lower()).strip("_")
    for canonical in CANONICAL_MOTIFS:
        if canonical in cleaned:
            return canonical
    if any(k in cleaned for k in ("chart", "curve", "growth", "graph", "trend")):
        return "compound_curve"
    if any(k in cleaned for k in ("scale", "split", "balance", "compare", "versus")):
        return "balance_scale"
    if any(k in cleaned for k in ("book", "citation", "library", "page")):
        return "book_emblem"
    if any(k in cleaned for k in ("dossier", "redact", "doc", "card", "archive", "dial")):
        return "dossier_frame"
    digest = int(hashlib.sha256((cleaned or "default").encode("utf-8")).hexdigest()[:8], 16)
    return CANONICAL_MOTIFS[digest % len(CANONICAL_MOTIFS)]


def generate_procedural_svg_fallback(
    motif: str,
    title: str,
    out_path: Path | str,
    width: int = 1920,
    height: int = 1080,
) -> Path:
    """Generate a deterministic dark-mode 16:9 editorial geometric SVG fallback."""
    if width <= 0 or height <= 0:
        raise ValueError(f"SVG dimensions must be positive, got {width}x{height}")

    dest = Path(out_path)
    canonical = _select_canonical_motif(motif)
    seed_hex = hashlib.sha256(f"{motif}|{title}".encode("utf-8")).hexdigest()
    accent_palette = ("#38BDF8", "#F59E0B", "#10B981", "#A78BFA", "#F43F5E")
    accent = accent_palette[int(seed_hex[:4], 16) % len(accent_palette)]

    safe_motif = html.escape(motif or "editorial_grid")
    safe_title = html.escape((title or "Documentary Frame")[:64])

    grid_lines: list[str] = []
    for x in range(120, width, 120):
        grid_lines.append(
            f'<line x1="{x}" y1="0" x2="{x}" y2="{height}" stroke="#1E293B" stroke-width="1" opacity="0.45"/>'
        )
    for y in range(120, height, 120):
        grid_lines.append(
            f'<line x1="0" y1="{y}" x2="{width}" y2="{y}" stroke="#1E293B" stroke-width="1" opacity="0.45"/>'
        )

    cx = width // 2
    cy = height // 2

    if canonical == "grid_radar":
        motif_svg = (
            f'<circle cx="{cx}" cy="{cy}" r="360" fill="none" stroke="{accent}" stroke-width="2" opacity="0.32"/>'
            f'<circle cx="{cx}" cy="{cy}" r="240" fill="none" stroke="{accent}" stroke-width="2" stroke-dasharray="10 8" opacity="0.48"/>'
            f'<circle cx="{cx}" cy="{cy}" r="120" fill="none" stroke="#E2E8F0" stroke-width="2" opacity="0.4"/>'
            f'<line x1="{cx - 420}" y1="{cy}" x2="{cx + 420}" y2="{cy}" stroke="{accent}" stroke-width="1.5" opacity="0.35"/>'
            f'<line x1="{cx}" y1="{cy - 420}" x2="{cx}" y2="{cy + 420}" stroke="{accent}" stroke-width="1.5" opacity="0.35"/>'
            f'<circle cx="{cx + 150}" cy="{cy - 110}" r="12" fill="{accent}" opacity="0.85"/>'
        )
    elif canonical == "balance_scale":
        motif_svg = (
            f'<line x1="{cx}" y1="260" x2="{cx}" y2="790" stroke="#94A3B8" stroke-width="3" opacity="0.45"/>'
            f'<line x1="{cx - 340}" y1="380" x2="{cx + 340}" y2="340" stroke="{accent}" stroke-width="4" opacity="0.65"/>'
            f'<rect x="{cx - 420}" y="460" width="160" height="190" rx="12" fill="#111827" stroke="{accent}" stroke-width="2" opacity="0.7"/>'
            f'<rect x="{cx + 260}" y="410" width="160" height="190" rx="12" fill="#111827" stroke="#E2E8F0" stroke-width="2" opacity="0.55"/>'
        )
    elif canonical == "compound_curve":
        motif_svg = (
            f'<polyline points="280,820 560,790 840,730 1120,610 1380,410 1640,220" '
            f'fill="none" stroke="{accent}" stroke-width="5" stroke-linecap="round" opacity="0.75"/>'
            f'<line x1="280" y1="820" x2="1640" y2="820" stroke="#475569" stroke-width="2" opacity="0.6"/>'
            f'<line x1="280" y1="220" x2="280" y2="820" stroke="#475569" stroke-width="2" opacity="0.6"/>'
            f'<circle cx="1380" cy="410" r="10" fill="{accent}"/>'
            f'<circle cx="1640" cy="220" r="12" fill="#F8FAFC"/>'
        )
    elif canonical == "book_emblem":
        motif_svg = (
            f'<rect x="{cx - 210}" y="{cy - 280}" width="420" height="560" rx="14" fill="#111827" stroke="{accent}" stroke-width="3" opacity="0.7"/>'
            f'<line x1="{cx - 160}" y1="{cy - 280}" x2="{cx - 160}" y2="{cy + 280}" stroke="{accent}" stroke-width="2" opacity="0.45"/>'
            f'<rect x="{cx - 110}" y="{cy - 180}" width="260" height="24" rx="4" fill="#E2E8F0" opacity="0.35"/>'
            f'<rect x="{cx - 110}" y="{cy - 125}" width="190" height="16" rx="4" fill="#94A3B8" opacity="0.3"/>'
        )
    else:  # dossier_frame
        motif_svg = (
            f'<rect x="260" y="180" width="1400" height="720" rx="18" fill="#0F172A" stroke="#334155" stroke-width="2.5" opacity="0.78"/>'
            f'<rect x="320" y="250" width="280" height="14" rx="4" fill="{accent}" opacity="0.6"/>'
            f'<rect x="320" y="300" width="840" height="10" rx="4" fill="#475569" opacity="0.45"/>'
            f'<rect x="320" y="330" width="660" height="10" rx="4" fill="#475569" opacity="0.35"/>'
            f'<rect x="1360" y="240" width="220" height="56" rx="8" fill="none" stroke="{accent}" stroke-width="2" opacity="0.5"/>'
        )

    svg_doc = (
        f'<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}" role="img" aria-label="{safe_title}">\n'
        f'  <defs>\n'
        f'    <radialGradient id="bgGlow" cx="50%" cy="45%" r="65%">\n'
        f'      <stop offset="0%" stop-color="#162033"/>\n'
        f'      <stop offset="100%" stop-color="#0B0F17"/>\n'
        f'    </radialGradient>\n'
        f'  </defs>\n'
        f'  <rect width="{width}" height="{height}" fill="url(#bgGlow)"/>\n'
        f'  {"".join(grid_lines)}\n'
        f'  {motif_svg}\n'
        f'  <text x="96" y="{height - 64}" fill="#64748B" font-family="system-ui, sans-serif" '
        f'font-size="20" letter-spacing="2">{safe_motif.upper()} // {safe_title}</text>\n'
        f'</svg>\n'
    )
    _atomic_write_bytes(dest, svg_doc.encode("utf-8"))
    return dest


class TrackBMediaResolver:
    """Copyright-safe 16:9 documentary asset resolver with SHA-256 caching and SVG fallback."""

    def __init__(
        self,
        cache: ContentAddressedCache,
        assets_dir: Path | str,
        *,
        http_opener: Any | None = None,
        mask_stream: TextIO | None = None,
    ) -> None:
        self.cache = cache
        self.assets_dir = Path(assets_dir)
        self.assets_dir.mkdir(parents=True, exist_ok=True)
        self.http_opener = http_opener
        self.mask_stream = mask_stream
        self._masked_keys: set[str] = set()

        self.unsplash_key = self._read_and_mask_env("UNSPLASH_ACCESS_KEY")
        self.pixabay_key = self._read_and_mask_env("PIXABAY_API_KEY")
        self.pexels_key = self._read_and_mask_env("PEXELS_API_KEY")

    @property
    def _secrets(self) -> tuple[str, ...]:
        vals = [self.unsplash_key, self.pixabay_key, self.pexels_key]
        return tuple(v for v in vals if v)

    def _read_and_mask_env(self, env_name: str) -> str:
        val = os.environ.get(env_name, "").strip()
        if val and val not in self._masked_keys:
            emit_ci_mask(val, stream=self.mask_stream)
            self._masked_keys.add(val)
        return val

    def _scrub(self, text: str) -> str:
        return scrub_text(text, self._secrets)

    def _open_request(self, req: urllib.request.Request, timeout_sec: float = _MEDIA_TIMEOUT_SEC) -> Any:
        if self.http_opener is None:
            return urllib.request.urlopen(req, timeout=timeout_sec)

        open_fn: Callable[..., Any]
        if hasattr(self.http_opener, "open") and callable(self.http_opener.open):
            open_fn = self.http_opener.open
        elif callable(self.http_opener):
            open_fn = self.http_opener
        else:
            raise TypeError("http_opener must be callable or expose .open(req, timeout=...)")

        try:
            params = inspect.signature(open_fn).parameters
            accepts_timeout = "timeout" in params or any(
                p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
            )
            pos_count = sum(
                1
                for p in params.values()
                if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
            )
            has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in params.values())
        except (TypeError, ValueError):
            accepts_timeout = True
            pos_count = 2
            has_varargs = False

        if accepts_timeout:
            return open_fn(req, timeout=timeout_sec)
        if pos_count >= 2 or has_varargs:
            return open_fn(req, timeout_sec)
        return open_fn(req)

    def _http_get_bytes(
        self, url: str, headers: dict[str, str] | None = None
    ) -> bytes | None:
        req_headers = {"User-Agent": _USER_AGENT}
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(url, headers=req_headers, method="GET")
        try:
            resp = self._open_request(req, timeout_sec=_MEDIA_TIMEOUT_SEC)
            if hasattr(resp, "__enter__") and hasattr(resp, "__exit__"):
                with resp as ctx:
                    status = int(getattr(ctx, "status", 200) or 200)
                    if status != 200:
                        return None
                    return bytes(ctx.read(_MAX_IMAGE_BYTES + 1))
            status = int(getattr(resp, "status", 200) or 200)
            if status != 200:
                return None
            return bytes(resp.read(_MAX_IMAGE_BYTES + 1))
        except Exception as exc:
            _ = self._scrub(f"HTTP fetch error for {url}: {exc}")
            return None

    def _http_get_json(
        self, url: str, headers: dict[str, str] | None = None
    ) -> dict[str, Any] | None:
        raw = self._http_get_bytes(
            url, headers={"Accept": "application/json", **(headers or {})}
        )
        if not raw:
            return None
        try:
            parsed = json.loads(raw.decode("utf-8", errors="replace"))
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    def _try_download_valid_image(
        self,
        url: str,
        *,
        min_width: int,
        min_height: int,
        headers: dict[str, str] | None = None,
    ) -> tuple[bytes, str, int, int] | None:
        raw = self._http_get_bytes(url, headers=headers)
        if not raw:
            return None
        ok, fmt, (w, h) = validate_image_bytes(
            raw, min_width=min_width, min_height=min_height, allow_svg=False
        )
        if not ok:
            return None
        ext = "jpg" if fmt == "jpeg" else fmt
        return raw, ext, w, h

    def _fetch_book_cover(
        self, book_title: str, book_author: str | None
    ) -> tuple[bytes, str, int, int, str] | None:
        # 1. Google Books
        query_terms = f"{book_title} {book_author}".strip() if book_author else book_title.strip()
        if query_terms:
            gb_url = (
                "https://www.googleapis.com/books/v1/volumes?"
                f"q={urllib.parse.quote(query_terms)}&maxResults=5&printType=books"
            )
            gb_data = self._http_get_json(gb_url)
            if gb_data:
                for item in gb_data.get("items") or []:
                    links = ((item or {}).get("volumeInfo") or {}).get("imageLinks") or {}
                    for size_key in ("extraLarge", "large", "medium", "thumbnail"):
                        raw_link = links.get(size_key)
                        if not isinstance(raw_link, str) or not raw_link.strip():
                            continue
                        upgraded = re.sub(r"^http://", "https://", raw_link.strip())
                        if "zoom=" in upgraded:
                            upgraded = re.sub(r"zoom=\d+", "zoom=2", upgraded)
                        else:
                            sep = "&" if "?" in upgraded else "?"
                            upgraded = f"{upgraded}{sep}zoom=2"
                        res = self._try_download_valid_image(
                            upgraded, min_width=240, min_height=340
                        )
                        if res:
                            return (*res, "google_books")

        # 2. Open Library
        params: dict[str, str] = {"title": book_title.strip(), "limit": "5"}
        if book_author and book_author.strip():
            params["author"] = book_author.strip()
        ol_url = f"https://openlibrary.org/search.json?{urllib.parse.urlencode(params)}"
        ol_data = self._http_get_json(ol_url)
        if ol_data:
            for doc in ol_data.get("docs") or []:
                cover_i = (doc or {}).get("cover_i")
                if cover_i:
                    cover_url = f"https://covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false"
                    res = self._try_download_valid_image(
                        cover_url, min_width=240, min_height=340
                    )
                    if res:
                        return (*res, "open_library")
        return None

    def _fetch_landscape_stock(
        self,
        query: str,
        *,
        visual_mode: str = "photo",
        entity_name: str | None = None,
        episode_visual_world: dict[str, Any] | None = None,
        used_ids: set[str] | None = None,
    ) -> tuple[bytes, str, int, int, str] | None:
        clean_q = sanitize_concrete_image_query(query, episode_visual_world)
        if not clean_q:
            return None

        world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
        forbidden_motifs = (
            world.get("forbidden_motifs")
            if isinstance(world.get("forbidden_motifs"), list)
            else []
        )
        seen_ids = used_ids if used_ids is not None else set()

        # 0. 4-second capped Wikimedia Commons archival lookup for named persons / experiments
        if visual_mode == "archival_person":
            wiki_res = lookup_wikimedia_archival_person(
                (entity_name or "").strip() or clean_q,
                used_ids=seen_ids,
                forbidden_motifs=forbidden_motifs,
                http_opener=self.http_opener,
            )
            if wiki_res.get("ok"):
                for cand in wiki_res.get("candidates") or []:
                    cand_url = str(cand.get("fullUrl") or "").strip()
                    if not cand_url:
                        continue
                    dl = self._try_download_valid_image(
                        cand_url, min_width=600, min_height=400
                    )
                    if dl:
                        seen_ids.add(str(cand.get("id") or cand_url))
                        return (*dl, "wikimedia")

        # 1. Unsplash (16:9 crop with focal-point preservation, per_page=8 + 0ms hex mood & blocklist gate)
        if self.unsplash_key:
            u_url = (
                "https://api.unsplash.com/search/photos?"
                f"query={urllib.parse.quote(clean_q)}&orientation=landscape"
                "&content_filter=high&per_page=8"
            )
            u_data = self._http_get_json(
                u_url,
                headers={
                    "Authorization": f"Client-ID {self.unsplash_key}",
                    "Accept-Version": "v1",
                },
            )
            if u_data:
                filtered = filter_and_deduplicate_candidates(
                    u_data.get("results") or [],
                    used_ids=seen_ids,
                    forbidden_motifs=forbidden_motifs,
                )
                ranked_items = sorted(
                    filtered["accepted"],
                    key=lambda item: score_candidate_deterministic(
                        item, {"image_query": clean_q, "visual_mode": visual_mode}, world, "landscape"
                    )["score"],
                    reverse=True,
                )
                for item in ranked_items:
                    urls = (item or {}).get("urls") or {}
                    raw_u = urls.get("raw")
                    candidate = (
                        f"{raw_u}{'&' if '?' in str(raw_u) else '?'}w=1920&h=1080"
                        "&fit=crop&crop=faces,focalpoint,entropy&auto=format&q=85"
                        if raw_u
                        else (urls.get("full") or urls.get("regular"))
                    )
                    if isinstance(candidate, str) and candidate.strip():
                        res = self._try_download_valid_image(
                            candidate, min_width=960, min_height=540
                        )
                        if res:
                            seen_ids.add(str(item.get("id") or candidate))
                            return (*res, "unsplash")

        # 2. Pixabay
        if self.pixabay_key:
            px_url = (
                "https://pixabay.com/api/?"
                f"key={urllib.parse.quote(self.pixabay_key)}&q={urllib.parse.quote(clean_q)}"
                "&orientation=horizontal&image_type=photo&safesearch=true&per_page=8"
            )
            px_data = self._http_get_json(px_url)
            if px_data:
                for hit in px_data.get("hits") or []:
                    for key in ("fullHDURL", "largeImageURL", "webformatURL"):
                        cand = (hit or {}).get(key)
                        if isinstance(cand, str) and cand.strip():
                            res = self._try_download_valid_image(
                                cand, min_width=960, min_height=540
                            )
                            if res:
                                return (*res, "pixabay")

        # 3. Pexels
        if self.pexels_key:
            pe_url = (
                "https://api.pexels.com/v1/search?"
                f"query={urllib.parse.quote(clean_q)}&orientation=landscape&per_page=8"
            )
            pe_data = self._http_get_json(
                pe_url, headers={"Authorization": self.pexels_key}
            )
            if pe_data:
                for photo in pe_data.get("photos") or []:
                    src = (photo or {}).get("src") or {}
                    for key in ("large2x", "landscape", "original"):
                        cand = src.get(key)
                        if isinstance(cand, str) and cand.strip():
                            res = self._try_download_valid_image(
                                cand, min_width=960, min_height=540
                            )
                            if res:
                                return (*res, "pexels")

        return None

    def resolve_episode_assets(
        self,
        *,
        scenes: list[dict[str, Any]],
        episode_visual_world: dict[str, Any] | None = None,
        gemini_key: str = "",
    ) -> dict[str, dict[str, Any]]:
        """Batch-resolve an entire chapter/episode with Wikimedia 4s, mood/blocklist & Vision rerank."""
        resolved: dict[str, dict[str, Any]] = {}
        world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
        stock_scenes: list[dict[str, Any]] = []
        stock_indices: list[int] = []

        for idx, sc in enumerate(scenes):
            scene_id = str(sc.get("scene_id") or f"scene_{idx}")
            component = str(sc.get("component") or "")
            v_mode = classify_scene_visual_mode(sc)
            query = str(sc.get("image_query") or sc.get("media_query") or "").strip()
            fallback_motif = str(sc.get("fallback_motif") or "grid_radar")
            book_title = sc.get("book_title")
            book_author = sc.get("book_author")

            # Book citations or explicit graphic-only diagrams resolve directly without awkward stock fetches.
            if component in ("HighlightedDocument", "BookCitationCard") and book_title:
                resolved[scene_id] = self.resolve_scene_asset(
                    scene_id=scene_id,
                    query=query,
                    component=component,
                    fallback_motif=fallback_motif,
                    book_title=str(book_title),
                    book_author=str(book_author) if book_author else None,
                    visual_mode=v_mode,
                    entity_name=sc.get("entity_name"),
                    episode_visual_world=world,
                )
                continue

            if v_mode == "graphic_only":
                resolved[scene_id] = self.resolve_scene_asset(
                    scene_id=scene_id,
                    query=None,
                    component=component,
                    fallback_motif=fallback_motif,
                    book_title=None,
                    book_author=None,
                    visual_mode="graphic_only",
                    episode_visual_world=world,
                )
                continue

            stock_indices.append(idx)
            stock_scenes.append(dict(sc, visual_mode=v_mode, image_query=query))

        if not stock_scenes:
            return resolved

        batch_out = resolve_episode_visual_media(
            scenes=stock_scenes,
            episode_visual_world=world,
            unsplash_key=self.unsplash_key,
            gemini_key=gemini_key,
            orientation="landscape",
            is_short=False,
            http_opener=self.http_opener,
        )

        used_ids: set[str] = set()
        for local_i, dec in enumerate(batch_out["decisions"]):
            orig_sc = stock_scenes[local_i]
            scene_id = str(orig_sc.get("scene_id") or f"scene_{local_i}")
            component = str(orig_sc.get("component") or "")
            fallback_motif = str(orig_sc.get("fallback_motif") or "grid_radar")
            eff_mode = dec.get("effective_visual_mode") or "photo"
            media_url = str(dec.get("media_url") or "").strip()
            cand = dec.get("candidate") if isinstance(dec.get("candidate"), dict) else {}

            if eff_mode != "graphic_only" and media_url:
                min_w = 600 if cand.get("source") == "wikimedia" else 960
                min_h = 400 if cand.get("source") == "wikimedia" else 540
                dl = self._try_download_valid_image(media_url, min_width=min_w, min_height=min_h)
                if dl:
                    raw_bytes, ext, w, h = dl
                    src_name = "wikimedia" if cand.get("source") == "wikimedia" else "unsplash"
                    payload = {
                        "component": component,
                        "query": dec.get("image_query") or media_url,
                        "visual_mode": eff_mode,
                        "fallback_motif": fallback_motif.strip(),
                    }
                    meta_key = build_stage_cache_key("media_asset", payload)
                    bin_key = build_stage_cache_key("media_asset_bin", payload)
                    safe_scene = re.sub(r"[^A-Za-z0-9_-]+", "_", scene_id.strip() or "scene")
                    dest_path = self.assets_dir / f"{safe_scene}_{meta_key[-10:]}.{ext}"
                    _atomic_write_bytes(dest_path, raw_bytes)
                    file_sha = sha256_file(dest_path)
                    self.cache.put_file(
                        bin_key,
                        dest_path,
                        metadata={"stage": "media_asset_bin", "source": src_name},
                    )
                    self.cache.put_json(
                        meta_key,
                        {
                            "source": src_name,
                            "width": w,
                            "height": h,
                            "is_fallback": False,
                            "focal_point": dec.get("focal_point"),
                        },
                        metadata={"stage": "media_asset", "source": src_name},
                    )
                    used_ids.add(str(cand.get("id") or media_url))
                    resolved[scene_id] = {
                        "asset_ref": str(dest_path),
                        "source": src_name,
                        "sha256": file_sha,
                        "width": w,
                        "height": h,
                        "is_fallback": False,
                        "cache_hit": False,
                        "focal_point": dec.get("focal_point"),
                        "visual_mode": eff_mode,
                    }
                    continue

            resolved[scene_id] = self.resolve_scene_asset(
                scene_id=scene_id,
                query=orig_sc.get("image_query") if eff_mode != "graphic_only" else None,
                component=component,
                fallback_motif=fallback_motif,
                book_title=orig_sc.get("book_title"),
                book_author=orig_sc.get("book_author"),
                visual_mode=eff_mode,
                entity_name=orig_sc.get("entity_name"),
                episode_visual_world=world,
                used_ids=used_ids,
            )
            if isinstance(dec.get("focal_point"), dict):
                resolved[scene_id]["focal_point"] = dec["focal_point"]

        return resolved

    def resolve_scene_asset(
        self,
        scene_id: str,
        query: str | None,
        component: str,
        fallback_motif: str,
        book_title: str | None = None,
        book_author: str | None = None,
        *,
        visual_mode: str = "photo",
        entity_name: str | None = None,
        episode_visual_world: dict[str, Any] | None = None,
        used_ids: set[str] | None = None,
    ) -> dict[str, Any]:
        """Resolve, validate, and SHA-256 cache a scene visual asset with SVG fallback."""
        safe_scene = re.sub(r"[^A-Za-z0-9_-]+", "_", scene_id.strip() or "scene")
        effective_query = "" if visual_mode == "graphic_only" else (query or "").strip()
        payload = {
            "component": component,
            "query": effective_query,
            "book_title": (book_title or "").strip(),
            "book_author": (book_author or "").strip(),
            "fallback_motif": fallback_motif.strip(),
            **({"visual_mode": visual_mode} if visual_mode != "photo" else {}),
            **({"entity_name": entity_name.strip()} if entity_name and entity_name.strip() else {}),
        }
        meta_key = build_stage_cache_key("media_asset", payload)
        bin_key = build_stage_cache_key("media_asset_bin", payload)

        cached_meta = self.cache.get_json(meta_key)
        cached_bin = self.cache.get_file(bin_key)
        if cached_meta is not None and cached_bin is not None and cached_bin.is_file():
            ext = cached_bin.suffix.lstrip(".") or "svg"
            dest_path = self.assets_dir / f"{safe_scene}_{meta_key[-10:]}.{ext}"
            _atomic_copy_file(cached_bin, dest_path)
            return {
                "asset_ref": str(dest_path),
                "source": cached_meta["source"],
                "sha256": sha256_file(dest_path),
                "width": int(cached_meta["width"]),
                "height": int(cached_meta["height"]),
                "is_fallback": bool(cached_meta["is_fallback"]),
                "cache_hit": True,
                **({"focal_point": cached_meta["focal_point"]} if cached_meta.get("focal_point") else {}),
            }

        fetched: tuple[bytes, str, int, int, str] | None = None
        if component in ("HighlightedDocument", "BookCitationCard") and book_title and book_title.strip():
            fetched = self._fetch_book_cover(book_title, book_author)
        if fetched is None and visual_mode != "graphic_only" and effective_query:
            fetched = self._fetch_landscape_stock(
                effective_query,
                visual_mode=visual_mode,
                entity_name=entity_name,
                episode_visual_world=episode_visual_world,
                used_ids=used_ids,
            )

        if fetched is not None:
            raw_bytes, ext, w, h, source_name = fetched
            is_fallback = False
            dest_path = self.assets_dir / f"{safe_scene}_{meta_key[-10:]}.{ext}"
            _atomic_write_bytes(dest_path, raw_bytes)
        else:
            source_name = "procedural_fallback"
            is_fallback = True
            w, h = 1920, 1080
            dest_path = self.assets_dir / f"{safe_scene}_{meta_key[-10:]}.svg"
            generate_procedural_svg_fallback(
                motif=fallback_motif or "grid_radar",
                title=(book_title or query or scene_id),
                out_path=dest_path,
                width=w,
                height=h,
            )

        file_sha = sha256_file(dest_path)
        self.cache.put_file(
            bin_key,
            dest_path,
            metadata={"stage": "media_asset_bin", "source": source_name},
        )
        self.cache.put_json(
            meta_key,
            {
                "source": source_name,
                "width": w,
                "height": h,
                "is_fallback": is_fallback,
                "sha256": file_sha,
            },
            metadata={"stage": "media_asset", "source": source_name},
        )
        return {
            "asset_ref": str(dest_path),
            "source": source_name,
            "sha256": file_sha,
            "width": w,
            "height": h,
            "is_fallback": is_fallback,
            "cache_hit": False,
        }


__all__ = [
    "ALLOWED_MEDIA_SOURCES",
    "CANONICAL_MOTIFS",
    "TrackBMediaResolver",
    "generate_procedural_svg_fallback",
    "validate_image_bytes",
]
