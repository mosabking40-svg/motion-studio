"""Zero-Regression Visual Media Matcher (Python Mirror for Track-A & Track-B).

Uses strictly Python standard library modules (`urllib`, `json`, `re`, `math`,
`concurrent.futures`, `base64`) — ZERO new pip packages, ZERO `PIL`/`cv2`/`ONNX`.
Mirrors `scripts/visual-media-matcher.mjs` identically:
1. 4-second capped Wikimedia Commons archival lookup (`archival_person`) with
   fail-open fallback to Unsplash on timeout, 403, 429, or empty result.
2. Unsplash 8-candidate search (`per_page=8`) + orientation (`landscape`/`portrait`).
3. 0ms pixel-free hex luminance/saturation mood gate + global/episode blocklist +
   episode deduplication.
4. Single-call batched Gemini Vision reranker (<= 12 thumbs per batch, 3s per thumb)
   extracting `focal_point` `{x, y}`, rejecting `has_distracting_text=True`, and
   falling back deterministically on 503/timeout.
5. `>= 50%` Photo Floor retention safeguard before downgrading scenes to `graphic_only`.
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
import json
import math
import re
from typing import Any, Callable
import urllib.error
import urllib.parse
import urllib.request

GLOBAL_BLOCKLIST_TERMS: tuple[str, ...] = (
    "flower",
    "petal",
    "rose",
    "bouquet",
    "plant",
    "selfie",
    "smiling",
    "laughing",
    "wedding",
    "bride",
    "dog",
    "cat",
    "food",
    "pizza",
    "beach",
    "cartoon",
    "illustration",
    "neon sign",
    "typography",
    "text overlay",
    "meme",
    "surreal",
    "wallpaper",
)

ABSTRACT_PSYCH_PHRASES: tuple[str, ...] = (
    "silent danger",
    "mental trap",
    "unspoken decision",
    "dark psychology",
    "psychological manipulation",
    "cognitive bias",
    "inner turmoil",
    "hidden truth",
    "emotional barrier",
    "invisible chain",
    "social anxiety",
    "hidden danger",
)

WIKIMEDIA_TIMEOUT_SEC = 4.0
THUMB_FETCH_TIMEOUT_SEC = 3.0
VISION_REQUEST_TIMEOUT_SEC = 18.0
MAX_VISION_THUMBS_PER_BATCH = 12
UNSPLASH_PER_PAGE = 8
SHORT_PHOTO_FLOOR_RATIO = 0.5
DEFAULT_GEMINI_VISION_MODEL = "gemini-3.5-flash-lite"
DEFAULT_WIKIMEDIA_USER_AGENT = (
    "AtharMotionStudio/1.0 (https://github.com/mosabking40-svg/motion-studio)"
)

_WIKIMEDIA_ARCHIVE_NOISE = (
    ".svg",
    "logo",
    "icon",
    "flag_of",
    "coat_of_arms",
    "locator_map",
    "diagram",
)

_PORTRAIT_HINTS = (
    "person",
    "man",
    "woman",
    "face",
    "portrait",
    "professor",
    "researcher",
    "speaker",
    "executive",
    "psychologist",
    "scientist",
    "author",
    "human",
)

_GRAPHIC_ONLY_HINTS = frozenset(
    {
        "comparison_split",
        "duel_vs",
        "vs_duel",
        "steps_list",
        "numbered_steps",
        "practical_blueprint",
        "book_card",
        "book_quote",
        "book_authority",
        "isotype_grid",
        "crowd_isotype",
        "closing_maxim",
        "verdict_stamp",
        "cta_closer",
        "comparison",
        "book_citation",
        "kinetic_statement",
        "stat_callout",
    }
)


def clamp_number(value: Any, min_val: float, max_val: float, fallback: float) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(num):
        return fallback
    return min(max_val, max(min_val, num))


def mask_secret(value: str | None) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if len(text) <= 8:
        return "***"
    return f"{text[:4]}***{text[-4:]}"


def scrub_secrets(text: str, secrets: list[str] | tuple[str, ...]) -> str:
    out = str(text or "")
    for secret in secrets:
        tok = str(secret or "").strip()
        if len(tok) >= 6:
            out = out.replace(tok, mask_secret(tok))
    return out


def parse_hex_rgb(color_hex: str | None) -> tuple[int, int, int] | None:
    if not isinstance(color_hex, str):
        return None
    clean = color_hex.strip().lstrip("#")
    if re.fullmatch(r"[0-9a-fA-F]{6}", clean):
        return (int(clean[0:2], 16), int(clean[2:4], 16), int(clean[4:6], 16))
    if re.fullmatch(r"[0-9a-fA-F]{3}", clean):
        return (
            int(clean[0] * 2, 16),
            int(clean[1] * 2, 16),
            int(clean[2] * 2, 16),
        )
    return None


def compute_relative_luminance(rgb: tuple[int, int, int]) -> float:
    def _lin(ch: int) -> float:
        s = clamp_number(ch, 0, 255, 0.0) / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)


def compute_hsl_saturation(rgb: tuple[int, int, int]) -> float:
    r = clamp_number(rgb[0], 0, 255, 0.0) / 255.0
    g = clamp_number(rgb[1], 0, 255, 0.0) / 255.0
    b = clamp_number(rgb[2], 0, 255, 0.0) / 255.0
    mx = max(r, g, b)
    mn = min(r, g, b)
    delta = mx - mn
    if delta <= 1e-9:
        return 0.0
    lightness = (mx + mn) / 2.0
    denom = 1.0 - abs(2.0 * lightness - 1.0)
    if denom <= 1e-9:
        return 0.0
    return clamp_number(delta / denom, 0.0, 1.0, 0.0)


def analyze_hex_mood(color_hex: str | None) -> dict[str, Any]:
    """Zero-CPU mood filter using only Unsplash's returned `#RRGGBB` color string."""
    rgb = parse_hex_rgb(color_hex)
    if rgb is None:
        return {
            "valid": False,
            "hex": None,
            "luminance": None,
            "saturation": None,
            "is_bright_white": False,
            "is_loud_neon": False,
            "rejected": False,
            "reason": None,
            "dark_mood_bonus": 0.25,
        }

    luminance = compute_relative_luminance(rgb)
    saturation = compute_hsl_saturation(rgb)
    is_bright_white = luminance > 0.86
    is_loud_neon = saturation > 0.85 and luminance > 0.55
    rejected = is_bright_white or is_loud_neon
    reason = None
    if is_bright_white:
        reason = "mood_bright_white"
    elif is_loud_neon:
        reason = "mood_loud_neon"

    dark_mood_bonus = 0.0
    if not rejected:
        if luminance <= 0.35 and saturation <= 0.65:
            dark_mood_bonus = 1.5
        elif luminance <= 0.62 and saturation <= 0.72:
            dark_mood_bonus = 0.75
        else:
            dark_mood_bonus = 0.2

    return {
        "valid": True,
        "hex": str(color_hex).strip(),
        "luminance": luminance,
        "saturation": saturation,
        "is_bright_white": is_bright_white,
        "is_loud_neon": is_loud_neon,
        "rejected": rejected,
        "reason": reason,
        "dark_mood_bonus": dark_mood_bonus,
    }


def _build_term_regex(term: str) -> re.Pattern[str] | None:
    normalized = str(term or "").strip().lower()
    if not normalized:
        return None
    tokens = [tok for tok in re.split(r"[\s_-]+", normalized) if tok]
    if not tokens:
        return None
    parts: list[str] = []
    for idx, tok in enumerate(tokens):
        esc = re.escape(tok)
        if idx == len(tokens) - 1 and re.fullmatch(r"[a-z]+", tok) and not tok.endswith("s"):
            parts.append(f"{esc}s?")
        else:
            parts.append(esc)
    pattern = r"[\s\-_]+".join(parts)
    if re.fullmatch(r"[a-z0-9\s_-]+", normalized, re.IGNORECASE):
        return re.compile(rf"\b{pattern}\b", re.IGNORECASE)
    return re.compile(pattern, re.IGNORECASE)


def extract_candidate_metadata_text(candidate: dict[str, Any] | None) -> str:
    if not isinstance(candidate, dict):
        return ""
    tag_texts: list[str] = []
    tags = candidate.get("tags")
    if isinstance(tags, list):
        for tag in tags:
            if isinstance(tag, str):
                tag_texts.append(tag)
            elif isinstance(tag, dict):
                title = tag.get("title") or tag.get("name") or ""
                if title:
                    tag_texts.append(str(title))
    slug = str(candidate.get("slug") or "").replace("-", " ").replace("_", " ")
    chunks = [
        candidate.get("alt_description"),
        candidate.get("description"),
        slug,
        candidate.get("altText"),
        candidate.get("title"),
        *tag_texts,
    ]
    return " ".join(str(c).strip() for c in chunks if c and str(c).strip())


def find_blocked_term(
    text: str,
    forbidden_motifs: list[str] | tuple[str, ...] | None = None,
) -> str | None:
    haystack = str(text or "").strip()
    if not haystack:
        return None
    all_terms = list(GLOBAL_BLOCKLIST_TERMS) + list(forbidden_motifs or [])
    for term in all_terms:
        clean_term = str(term or "").strip()
        if not clean_term:
            continue
        pattern = _build_term_regex(clean_term)
        if pattern and pattern.search(haystack):
            return clean_term
    return None


def filter_and_deduplicate_candidates(
    candidates: list[dict[str, Any]] | None,
    *,
    used_ids: set[str] | None = None,
    forbidden_motifs: list[str] | tuple[str, ...] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen_local: set[str] = set()
    used = used_ids if used_ids is not None else set()

    for cand in candidates or []:
        if not isinstance(cand, dict):
            continue
        urls_dict = cand.get("urls") if isinstance(cand.get("urls"), dict) else {}
        cand_id = str(
            cand.get("id")
            or cand.get("url")
            or cand.get("fullUrl")
            or urls_dict.get("regular")
            or urls_dict.get("raw")
            or urls_dict.get("full")
            or ""
        ).strip()
        url = str(
            cand.get("fullUrl")
            or cand.get("thumbUrl")
            or urls_dict.get("regular")
            or urls_dict.get("raw")
            or urls_dict.get("full")
            or urls_dict.get("small")
            or cand.get("url")
            or ""
        ).strip()
        if not cand_id or not url:
            rejected.append({"candidate": cand, "reason": "missing_id_or_url"})
            continue
        if cand_id in used or cand_id in seen_local:
            rejected.append({"candidate": cand, "reason": "duplicate_episode_id"})
            continue

        meta_text = extract_candidate_metadata_text(cand)
        blocked_term = find_blocked_term(meta_text, forbidden_motifs)
        if blocked_term:
            rejected.append(
                {
                    "candidate": cand,
                    "reason": "blocklisted_term",
                    "matched_term": blocked_term,
                }
            )
            continue

        mood = analyze_hex_mood(cand.get("color") or cand.get("dominantColor"))
        if mood["rejected"]:
            rejected.append(
                {
                    "candidate": cand,
                    "reason": mood["reason"],
                    "luminance": mood["luminance"],
                    "saturation": mood["saturation"],
                }
            )
            continue

        seen_local.add(cand_id)
        enriched = dict(cand)
        enriched["id"] = cand_id
        enriched["_mood"] = mood
        enriched["_meta_text"] = meta_text
        accepted.append(enriched)

    return {"accepted": accepted, "rejected": rejected}


def classify_scene_visual_mode(scene: dict[str, Any] | None) -> str:
    if not isinstance(scene, dict):
        return "photo"
    raw = str(scene.get("visual_mode") or scene.get("visualMode") or "").strip().lower()
    if raw in {"photo", "archival_person", "graphic_only"}:
        return raw

    tpl_hint = str(
        scene.get("template_id")
        or scene.get("templateId")
        or scene.get("component")
        or scene.get("scene_type")
        or scene.get("type")
        or ""
    ).strip().lower()
    entity_name = str(scene.get("entity_name") or scene.get("entityName") or "").strip()
    if tpl_hint in _GRAPHIC_ONLY_HINTS:
        return "graphic_only"
    if (
        scene.get("comparisonData")
        or scene.get("comparison")
        or (isinstance(scene.get("steps"), list) and len(scene["steps"]) >= 2)
        or scene.get("bookData")
        or scene.get("book_title")
    ):
        return "graphic_only"
    if entity_name:
        return "archival_person"
    return "photo"


def sanitize_concrete_image_query(
    raw_query: str | None,
    episode_visual_world: dict[str, Any] | None = None,
) -> str:
    query = re.sub(r"[\"'`]+", " ", str(raw_query or ""))
    query = re.sub(r"\s+", " ", query).strip()
    for phrase in ABSTRACT_PSYCH_PHRASES:
        query = re.sub(rf"\b{re.escape(phrase)}\b", " ", query, flags=re.IGNORECASE)
    query = re.sub(r"\s+", " ", query).strip()

    words = [w for w in query.split(" ") if len(w) > 1]
    world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
    motifs = world.get("concrete_motifs") if isinstance(world.get("concrete_motifs"), list) else []

    fallback_words: list[str] = []
    for item in [world.get("setting"), *motifs]:
        clean = re.sub(r"[^\w\s-]", " ", str(item or "")).strip()
        for tok in clean.split():
            if len(tok) > 2:
                fallback_words.append(tok)

    combined = list(words)
    lower_set = {w.lower() for w in combined}
    for fw in fallback_words:
        if len(combined) >= 4:
            break
        if fw.lower() not in lower_set:
            combined.append(fw)
            lower_set.add(fw.lower())

    if not combined:
        return "dark executive office desk"
    return " ".join(combined[:5])


def _default_urllib_opener(
    req: urllib.request.Request,
    timeout: float,
) -> tuple[int, dict[str, str], bytes]:
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = int(getattr(resp, "status", 200))
        headers = {k.lower(): v for k, v in resp.headers.items()}
        body = resp.read()
        return status, headers, body


HttpOpenFn = Callable[[urllib.request.Request, float], Any]


def _invoke_http(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body_bytes: bytes | None = None,
    timeout_sec: float = 4.0,
    http_opener: HttpOpenFn | None = None,
) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(
        url,
        data=body_bytes,
        headers=headers or {},
        method=method.upper(),
    )

    def _call() -> tuple[int, dict[str, str], bytes]:
        if http_opener is not None:
            raw_resp = http_opener(req, timeout=timeout_sec)
            if isinstance(raw_resp, tuple) and len(raw_resp) == 3:
                return int(raw_resp[0]), {k.lower(): v for k, v in raw_resp[1].items()}, raw_resp[2]
            status = int(getattr(raw_resp, "status", 200))
            hdrs_obj = getattr(raw_resp, "headers", {}) or {}
            hdrs = {str(k).lower(): str(v) for k, v in dict(hdrs_obj).items()}
            if hasattr(raw_resp, "__enter__"):
                with raw_resp as ctx:
                    return status, hdrs, ctx.read()
            return status, hdrs, raw_resp.read()
        return _default_urllib_opener(req, timeout_sec)

    # Guard against custom blocking test openers ignoring socket timeout.
    pool = ThreadPoolExecutor(max_workers=1)
    future = pool.submit(_call)
    try:
        return future.result(timeout=timeout_sec)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def lookup_wikimedia_archival_person(
    entity_or_query: str | None,
    *,
    timeout_sec: float = WIKIMEDIA_TIMEOUT_SEC,
    used_ids: set[str] | None = None,
    forbidden_motifs: list[str] | tuple[str, ...] | None = None,
    user_agent: str = DEFAULT_WIKIMEDIA_USER_AGENT,
    http_opener: HttpOpenFn | None = None,
) -> dict[str, Any]:
    """4s-capped Wikimedia Commons real-entity search; fails open cleanly."""
    clean_query = str(entity_or_query or "").strip()
    if not clean_query:
        return {"ok": False, "reason": "missing_query", "candidates": []}

    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrsearch": clean_query,
            "gsrlimit": "8",
            "prop": "imageinfo",
            "iiprop": "url|size|mime",
            "iiurlwidth": "1200",
        }
    )
    api_url = f"https://commons.wikimedia.org/w/api.php?{params}"

    try:
        status, _hdrs, raw_bytes = _invoke_http(
            api_url,
            method="GET",
            headers={"User-Agent": user_agent, "Accept": "application/json"},
            timeout_sec=timeout_sec,
            http_opener=http_opener,
        )
        if status < 200 or status >= 300:
            return {"ok": False, "reason": f"http_{status}", "candidates": []}

        payload = json.loads(raw_bytes.decode("utf-8"))
        pages = list((payload.get("query") or {}).get("pages", {}).values())
        if not pages:
            return {"ok": False, "reason": "empty_results", "candidates": []}

        raw_candidates: list[dict[str, Any]] = []
        for page in pages:
            infos = page.get("imageinfo")
            info = infos[0] if isinstance(infos, list) and infos else None
            if not isinstance(info, dict):
                continue
            mime = str(info.get("mime") or "").lower()
            if mime not in {"image/jpeg", "image/png"}:
                continue
            width = int(info.get("width") or 0)
            height = int(info.get("height") or 0)
            if width < 600:
                continue
            full_url = str(info.get("thumburl") or info.get("url") or "").strip()
            orig_url = str(info.get("url") or full_url).strip()
            if not full_url:
                continue
            title_lower = str(page.get("title") or "").lower()
            if any(marker in title_lower for marker in _WIKIMEDIA_ARCHIVE_NOISE):
                continue

            page_id = page.get("pageid") or full_url
            clean_title = re.sub(r"^File:", "", str(page.get("title") or ""), flags=re.IGNORECASE)
            clean_title = re.sub(r"[_-]+", " ", clean_title)
            raw_candidates.append(
                {
                    "id": f"wikimedia:{page_id}",
                    "source": "wikimedia",
                    "title": str(page.get("title") or ""),
                    "alt_description": f"{clean_query} {clean_title}".strip(),
                    "thumbUrl": full_url,
                    "fullUrl": full_url,
                    "origUrl": orig_url,
                    "width": width,
                    "height": height,
                    "mime": mime,
                    "color": "",
                }
            )

        filtered = filter_and_deduplicate_candidates(
            raw_candidates,
            used_ids=used_ids,
            forbidden_motifs=forbidden_motifs,
        )
        accepted = filtered["accepted"]
        if not accepted:
            return {"ok": False, "reason": "no_valid_jpeg_png_ge_600px", "candidates": []}
        return {"ok": True, "reason": None, "candidates": accepted}
    except (FuturesTimeoutError, TimeoutError):
        return {"ok": False, "reason": "wikimedia_timeout_fail_open", "candidates": []}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "reason": f"http_{exc.code}", "candidates": []}
    except Exception:
        return {"ok": False, "reason": "wikimedia_error_fail_open", "candidates": []}


def build_unsplash_thumbnail_url(item: dict[str, Any]) -> str:
    urls = item.get("urls") if isinstance(item.get("urls"), dict) else {}
    raw = str(urls.get("raw") or "").strip()
    if raw:
        sep = "&" if "?" in raw else "?"
        return f"{raw}{sep}w=320&fit=max&q=70&auto=format"
    return str(urls.get("thumb") or urls.get("small") or urls.get("regular") or "").strip()


def fetch_unsplash_candidates(
    query: str | None,
    access_key: str | None,
    *,
    orientation: str = "landscape",
    per_page: int = UNSPLASH_PER_PAGE,
    timeout_sec: float = 6.0,
    http_opener: HttpOpenFn | None = None,
) -> dict[str, Any]:
    clean_query = str(query or "").strip()
    key = str(access_key or "").strip()
    if not clean_query or not key:
        return {"ok": False, "status": 0, "candidates": [], "error": "missing_query_or_key"}

    safe_orientation = "portrait" if orientation == "portrait" else "landscape"
    params = urllib.parse.urlencode(
        {
            "query": clean_query,
            "per_page": str(int(clamp_number(per_page, 1, 30, UNSPLASH_PER_PAGE))),
            "orientation": safe_orientation,
            "content_filter": "high",
        }
    )
    url = f"https://api.unsplash.com/search/photos?{params}"

    try:
        status, _hdrs, raw_bytes = _invoke_http(
            url,
            method="GET",
            headers={"Authorization": f"Client-ID {key}", "Accept-Version": "v1"},
            timeout_sec=timeout_sec,
            http_opener=http_opener,
        )
        if status < 200 or status >= 300:
            return {
                "ok": False,
                "status": status,
                "candidates": [],
                "error": scrub_secrets(f"Unsplash HTTP {status}", [key]),
            }
        data = json.loads(raw_bytes.decode("utf-8"))
        results = data.get("results") if isinstance(data.get("results"), list) else []
        candidates: list[dict[str, Any]] = []
        for item in results:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            urls = item.get("urls") if isinstance(item.get("urls"), dict) else {}
            full_url = str(urls.get("regular") or urls.get("full") or urls.get("small") or "").strip()
            if not full_url:
                continue
            thumb_url = build_unsplash_thumbnail_url(item) or full_url
            user = item.get("user") if isinstance(item.get("user"), dict) else {}
            links = item.get("links") if isinstance(item.get("links"), dict) else {}
            candidates.append(
                {
                    "id": f"unsplash:{item['id']}",
                    "unsplashId": str(item["id"]),
                    "source": "unsplash",
                    "thumbUrl": thumb_url,
                    "fullUrl": full_url,
                    "width": int(item.get("width") or 0),
                    "height": int(item.get("height") or 0),
                    "color": str(item.get("color") or ""),
                    "alt_description": str(item.get("alt_description") or ""),
                    "description": str(item.get("description") or ""),
                    "slug": str(item.get("slug") or ""),
                    "tags": item.get("tags") if isinstance(item.get("tags"), list) else [],
                    "authorName": str(user.get("name") or ""),
                    "downloadLocation": str(links.get("download_location") or ""),
                }
            )
        return {"ok": True, "status": status, "candidates": candidates, "error": None}
    except urllib.error.HTTPError as exc:
        return {
            "ok": False,
            "status": int(exc.code),
            "candidates": [],
            "error": scrub_secrets(f"Unsplash HTTP {exc.code}", [key]),
        }
    except Exception as exc:
        return {
            "ok": False,
            "status": 0,
            "candidates": [],
            "error": scrub_secrets(str(exc), [key]),
        }


def _tokenize_keywords(text: str | None) -> set[str]:
    return {
        tok
        for tok in re.split(r"[^a-z0-9]+", str(text or "").lower())
        if len(tok) >= 3
    }


def infer_deterministic_focal_point(
    candidate: dict[str, Any],
    scene: dict[str, Any] | None = None,
) -> dict[str, int]:
    sc = scene or {}
    mode = str(sc.get("visual_mode") or sc.get("visualMode") or "").lower()
    if mode == "archival_person":
        return {"x": 50, "y": 22}
    haystack = f"{extract_candidate_metadata_text(candidate)} {sc.get('image_query') or ''}".lower()
    for hint in _PORTRAIT_HINTS:
        if re.search(rf"\b{hint}s?\b", haystack):
            return {"x": 50, "y": 22}
    return {"x": 50, "y": 50}


def score_candidate_deterministic(
    candidate: dict[str, Any],
    scene: dict[str, Any] | None = None,
    episode_visual_world: dict[str, Any] | None = None,
    orientation: str = "landscape",
) -> dict[str, Any]:
    sc = scene or {}
    world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
    meta_tokens = _tokenize_keywords(extract_candidate_metadata_text(candidate))
    query_tokens = _tokenize_keywords(sc.get("image_query") or sc.get("visual_search_query_en") or "")
    entity_tokens = _tokenize_keywords(sc.get("entity_name") or "")
    motifs = world.get("concrete_motifs") if isinstance(world.get("concrete_motifs"), list) else []
    motif_tokens = _tokenize_keywords(
        " ".join(str(x) for x in [world.get("setting"), *motifs] if x)
    )

    query_matches = len(query_tokens & meta_tokens)
    entity_matches = len(entity_tokens & meta_tokens)
    motif_matches = len(motif_tokens & meta_tokens)

    mood = candidate.get("_mood") or analyze_hex_mood(candidate.get("color"))
    width = int(candidate.get("width") or 0)
    height = int(candidate.get("height") or 0)
    orientation_bonus = 0.0
    if width > 0 and height > 0:
        if orientation == "portrait" and height >= width:
            orientation_bonus = 0.6
        elif orientation == "landscape" and width >= height:
            orientation_bonus = 0.6

    query_coverage = (query_matches / len(query_tokens)) * 3.5 if query_tokens else 1.0
    motif_bonus = min(1.5, motif_matches * 0.5)
    entity_bonus = 1.5 if (entity_tokens and entity_matches > 0) else 0.0
    raw_score = (
        3.8
        + query_coverage
        + motif_bonus
        + entity_bonus
        + float(mood.get("dark_mood_bonus") or 0.0)
        + orientation_bonus
    )

    return {
        "score": round(clamp_number(raw_score, 0.0, 10.0, 5.0), 2),
        "focal_point": infer_deterministic_focal_point(candidate, sc),
    }


def fetch_thumbnail_inline_part(
    thumb_url: str | None,
    *,
    timeout_sec: float = THUMB_FETCH_TIMEOUT_SEC,
    http_opener: HttpOpenFn | None = None,
) -> dict[str, str] | None:
    url = str(thumb_url or "").strip()
    if not url:
        return None
    try:
        status, hdrs, data = _invoke_http(
            url,
            method="GET",
            headers={"Accept": "image/*"},
            timeout_sec=timeout_sec,
            http_opener=http_opener,
        )
        if status < 200 or status >= 300 or not data or len(data) > 2 * 1024 * 1024:
            return None
        ctype = str(hdrs.get("content-type") or "image/jpeg").lower()
        mime_type = (
            "image/png"
            if "png" in ctype
            else ("image/webp" if "webp" in ctype else "image/jpeg")
        )
        return {
            "mime_type": mime_type,
            "data": base64.b64encode(data).decode("ascii"),
        }
    except Exception:
        return None


def _build_fallback_scene_result(
    entry: dict[str, Any],
    episode_visual_world: dict[str, Any] | None,
    orientation: str,
    reason: str,
) -> dict[str, Any]:
    scene_index = int(entry["scene_index"])
    scene = entry.get("scene") or {}
    candidates = entry.get("candidates") or []
    if not candidates:
        return {
            "scene_index": scene_index,
            "best_candidate_index": -1,
            "candidate": None,
            "relevance_score": 0.0,
            "has_distracting_text": False,
            "focal_point": {"x": 50, "y": 22},
            "source": "deterministic_fallback",
            "fallback_reason": reason,
        }

    best_idx = 0
    best_eval = score_candidate_deterministic(
        candidates[0], scene, episode_visual_world, orientation
    )
    for idx in range(1, len(candidates)):
        cur = score_candidate_deterministic(
            candidates[idx], scene, episode_visual_world, orientation
        )
        if cur["score"] > best_eval["score"]:
            best_eval = cur
            best_idx = idx

    return {
        "scene_index": scene_index,
        "best_candidate_index": best_idx,
        "candidate": candidates[best_idx],
        "relevance_score": best_eval["score"],
        "has_distracting_text": False,
        "focal_point": best_eval["focal_point"],
        "source": "deterministic_fallback",
        "fallback_reason": reason,
    }


def _pack_vision_batches(
    entries: list[dict[str, Any]],
    max_batch_images: int = MAX_VISION_THUMBS_PER_BATCH,
) -> list[list[dict[str, Any]]]:
    cap = int(clamp_number(max_batch_images, 1, 24, MAX_VISION_THUMBS_PER_BATCH))
    batches: list[list[dict[str, Any]]] = []
    cur_batch: list[dict[str, Any]] = []
    cur_count = 0

    for entry in entries:
        cands = list(entry.get("candidates") or [])[:cap]
        if not cands:
            continue
        if cur_batch and cur_count + len(cands) > cap:
            batches.append(cur_batch)
            cur_batch = []
            cur_count = 0
        cur_batch.append(
            {
                "scene_index": int(entry["scene_index"]),
                "scene": entry.get("scene") or {},
                "candidates": cands,
            }
        )
        cur_count += len(cands)

    if cur_batch:
        batches.append(cur_batch)
    return batches


def _parse_json_lenient(raw_text: str) -> Any:
    text = str(raw_text or "").strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        obj_idx = text.find("{")
        arr_idx = text.find("[")
        first = obj_idx if (obj_idx != -1 and (arr_idx == -1 or obj_idx < arr_idx)) else arr_idx
        if first == -1:
            return None
        end_char = "]" if text[first] == "[" else "}"
        last = text.rfind(end_char)
        if last <= first:
            return None
        try:
            return json.loads(text[first : last + 1])
        except json.JSONDecodeError:
            return None


def batch_rerank_scenes_with_gemini_vision(
    scene_entries: list[dict[str, Any]],
    gemini_key: str | None,
    *,
    episode_visual_world: dict[str, Any] | None = None,
    model: str = DEFAULT_GEMINI_VISION_MODEL,
    thumb_timeout_sec: float = THUMB_FETCH_TIMEOUT_SEC,
    vision_timeout_sec: float = VISION_REQUEST_TIMEOUT_SEC,
    max_batch_images: int = MAX_VISION_THUMBS_PER_BATCH,
    orientation: str = "landscape",
    http_opener: HttpOpenFn | None = None,
) -> dict[str, Any]:
    """Single-call batched Gemini Vision reranker (`<= 12` thumbs per request)."""
    normalized: list[dict[str, Any]] = [
        {
            "scene_index": int(
                entry.get("scene_index") if entry.get("scene_index") is not None else idx
            ),
            "scene": entry.get("scene") or {},
            "candidates": list(entry.get("candidates") or []),
        }
        for idx, entry in enumerate(scene_entries or [])
    ]

    results_by_scene: dict[int, dict[str, Any]] = {}
    vision_calls = 0
    fallback_batches = 0

    for entry in normalized:
        if not entry["candidates"]:
            results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                entry, episode_visual_world, orientation, "no_candidates"
            )

    key = str(gemini_key or "").strip()
    world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
    batches = _pack_vision_batches(normalized, max_batch_images)

    for batch in batches:
        if not key:
            fallback_batches += 1
            for entry in batch:
                results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                    entry, world, orientation, "missing_gemini_key"
                )
            continue

        thumb_jobs: list[tuple[int, int, dict[str, Any]]] = []
        for entry in batch:
            for c_idx, cand in enumerate(entry["candidates"]):
                thumb_jobs.append((entry["scene_index"], c_idx, cand))

        thumb_parts: list[dict[str, str] | None] = []
        if thumb_jobs:
            with ThreadPoolExecutor(max_workers=min(6, len(thumb_jobs))) as pool:
                futures = [
                    pool.submit(
                        fetch_thumbnail_inline_part,
                        cand.get("thumbUrl") or cand.get("fullUrl"),
                        timeout_sec=thumb_timeout_sec,
                        http_opener=http_opener,
                    )
                    for _, _, cand in thumb_jobs
                ]
                thumb_parts = [fut.result() for fut in futures]

        scene_briefs = []
        for entry in batch:
            sc = entry["scene"]
            q = sanitize_concrete_image_query(
                sc.get("image_query") or sc.get("visual_search_query_en") or "",
                world,
            )
            nar = re.sub(
                r"\s+",
                " ",
                str(sc.get("narration") or sc.get("voiceover") or sc.get("headline") or ""),
            ).strip()[:140]
            scene_briefs.append(
                f'- scene_index={entry["scene_index"]}: query="{q}", '
                f'visual_mode="{sc.get("visual_mode") or "photo"}", narration="{nar}"'
            )

        parts: list[dict[str, Any]] = [
            {
                "text": "\n".join(
                    [
                        "You are a Documentary Film Visual Director reranking stock photo thumbnails.",
                        f'Episode visual world: setting="{world.get("setting") or "dark investigative dossier room"}", '
                        f'concrete_motifs={json.dumps(world.get("concrete_motifs") or [])}, '
                        f'forbidden_motifs={json.dumps(world.get("forbidden_motifs") or [])}.',
                        "Evaluate thumbnails [S<scene_index>_C<candidate_index>] per scene:",
                        *scene_briefs,
                        "RULES:",
                        "1. Pick best_candidate_index matching the concrete visual query and Dark Tactile Dossier Cinema mood.",
                        "2. Set has_distracting_text=true if the image shows dense book pages, large English typography, watermarks, signs, or UI text overlays.",
                        "3. Score relevance_score 0..10 (8-10 strong fit; 5-6 plausible fallback; 0-4 wrong/off-topic/text-cluttered).",
                        "4. Provide focal_point {x: 0..100, y: 0..100} marking the main subject center.",
                        'Return STRICT JSON: {"results":[{"scene_index":0,"best_candidate_index":0,"relevance_score":8,"has_distracting_text":false,"focal_point":{"x":50,"y":28}}]}',
                    ]
                )
            }
        ]

        loaded_count = 0
        for (s_idx, c_idx, cand), inline_part in zip(thumb_jobs, thumb_parts):
            if inline_part is None:
                continue
            loaded_count += 1
            alt_preview = str(cand.get("alt_description") or cand.get("title") or "")[:90]
            parts.append({"text": f'[S{s_idx}_C{c_idx}] alt="{alt_preview}"'})
            parts.append({"inline_data": inline_part})

        if loaded_count == 0:
            fallback_batches += 1
            for entry in batch:
                results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                    entry, world, orientation, "all_thumbnails_failed_timeout"
                )
            continue

        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(key)}"
        )
        req_body = json.dumps(
            {
                "contents": [{"role": "user", "parts": parts}],
                "generationConfig": {
                    "temperature": 0.1,
                    "response_mime_type": "application/json",
                },
            }
        ).encode("utf-8")

        try:
            vision_calls += 1
            status, _hdrs, raw_bytes = _invoke_http(
                endpoint,
                method="POST",
                headers={"Content-Type": "application/json"},
                body_bytes=req_body,
                timeout_sec=vision_timeout_sec,
                http_opener=http_opener,
            )
            if status < 200 or status >= 300:
                fallback_batches += 1
                reason = f"gemini_http_{status}"
                for entry in batch:
                    results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                        entry, world, orientation, reason
                    )
                continue

            payload = json.loads(raw_bytes.decode("utf-8"))
            cand_parts = (((payload.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
            raw_text = "\n".join(str(p.get("text") or "") for p in cand_parts if isinstance(p, dict))
            parsed = _parse_json_lenient(raw_text)
            rows = (
                parsed
                if isinstance(parsed, list)
                else (
                    parsed.get("results")
                    if isinstance(parsed, dict) and isinstance(parsed.get("results"), list)
                    else (
                        parsed.get("scenes")
                        if isinstance(parsed, dict) and isinstance(parsed.get("scenes"), list)
                        else []
                    )
                )
            )

            if not rows:
                fallback_batches += 1
                for entry in batch:
                    results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                        entry, world, orientation, "empty_vision_json"
                    )
                continue

            row_by_scene = {
                int(r["scene_index"]): r
                for r in rows
                if isinstance(r, dict) and r.get("scene_index") is not None
            }

            for entry in batch:
                row = row_by_scene.get(entry["scene_index"])
                if not isinstance(row, dict):
                    results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                        entry, world, orientation, "scene_missing_from_vision"
                    )
                    continue

                cand_idx = int(row.get("best_candidate_index", -1))
                has_text = bool(row.get("has_distracting_text", False))
                score = clamp_number(row.get("relevance_score"), 0.0, 10.0, 0.0)
                fp = row.get("focal_point") if isinstance(row.get("focal_point"), dict) else {}
                fp_x = round(clamp_number(fp.get("x", 50), 0.0, 100.0, 50.0))
                fp_y = round(clamp_number(fp.get("y", 22), 0.0, 100.0, 22.0))
                valid_idx = 0 <= cand_idx < len(entry["candidates"])

                if has_text or not valid_idx:
                    results_by_scene[entry["scene_index"]] = {
                        "scene_index": entry["scene_index"],
                        "best_candidate_index": cand_idx if valid_idx else -1,
                        "candidate": None,
                        "rejected_candidate_index": cand_idx if valid_idx else -1,
                        "relevance_score": 0.0,
                        "has_distracting_text": has_text,
                        "focal_point": {"x": fp_x, "y": fp_y},
                        "source": "gemini_vision",
                        "rejected_reason": (
                            "has_distracting_text" if has_text else "invalid_candidate_index"
                        ),
                    }
                    continue

                results_by_scene[entry["scene_index"]] = {
                    "scene_index": entry["scene_index"],
                    "best_candidate_index": cand_idx,
                    "candidate": entry["candidates"][cand_idx],
                    "relevance_score": score,
                    "has_distracting_text": False,
                    "focal_point": {"x": fp_x, "y": fp_y},
                    "source": "gemini_vision",
                    "rejected_reason": None,
                }
        except urllib.error.HTTPError as exc:
            fallback_batches += 1
            for entry in batch:
                results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                    entry, world, orientation, f"gemini_http_{exc.code}"
                )
        except Exception as exc:
            fallback_batches += 1
            reason = scrub_secrets(str(exc) or "gemini_vision_exception", [key])
            for entry in batch:
                results_by_scene[entry["scene_index"]] = _build_fallback_scene_result(
                    entry, world, orientation, reason
                )

    return {
        "results": [results_by_scene[entry["scene_index"]] for entry in normalized],
        "stats": {
            "batches_count": len(batches),
            "vision_calls": vision_calls,
            "fallback_batches": fallback_batches,
            "max_batch_images": int(
                clamp_number(max_batch_images, 1, 24, MAX_VISION_THUMBS_PER_BATCH)
            ),
        },
    }


def resolve_episode_visual_media(
    *,
    scenes: list[dict[str, Any]],
    episode_visual_world: dict[str, Any] | None = None,
    unsplash_key: str | None = None,
    gemini_key: str | None = None,
    orientation: str = "landscape",
    is_short: bool = False,
    photo_floor_ratio: float = SHORT_PHOTO_FLOOR_RATIO,
    prefer_score: float = 7.0,
    floor_min_score: float = 5.0,
    model: str = DEFAULT_GEMINI_VISION_MODEL,
    wikimedia_timeout_sec: float = WIKIMEDIA_TIMEOUT_SEC,
    thumb_timeout_sec: float = THUMB_FETCH_TIMEOUT_SEC,
    max_batch_images: int = MAX_VISION_THUMBS_PER_BATCH,
    http_opener: HttpOpenFn | None = None,
) -> dict[str, Any]:
    """End-to-end episode visual matcher shared by Track-A Python & Track-B."""
    world = episode_visual_world if isinstance(episode_visual_world, dict) else {}
    used_ids: set[str] = set()
    forbidden_motifs = (
        world.get("forbidden_motifs") if isinstance(world.get("forbidden_motifs"), list) else []
    )

    staged: list[dict[str, Any]] = []
    for idx, scene in enumerate(scenes or []):
        visual_mode = classify_scene_visual_mode(scene)
        image_query = (
            ""
            if visual_mode == "graphic_only"
            else sanitize_concrete_image_query(
                scene.get("image_query")
                or scene.get("visual_search_query_en")
                or scene.get("entity_name")
                or "",
                world,
            )
        )
        staged.append(
            {
                "scene_index": idx,
                "scene": scene,
                "visual_mode": visual_mode,
                "image_query": image_query,
                "entity_name": str(scene.get("entity_name") or scene.get("entityName") or "").strip(),
                "candidates": [],
                "wikimedia_fallback_to_unsplash": False,
                "wikimedia_reason": None,
            }
        )

    for item in staged:
        if item["visual_mode"] == "graphic_only":
            continue
        if item["visual_mode"] == "archival_person":
            entity_q = item["entity_name"] or item["image_query"]
            wiki_res = lookup_wikimedia_archival_person(
                entity_q,
                timeout_sec=wikimedia_timeout_sec,
                used_ids=used_ids,
                forbidden_motifs=forbidden_motifs,
                http_opener=http_opener,
            )
            if wiki_res["ok"] and wiki_res["candidates"]:
                item["candidates"] = wiki_res["candidates"]
                continue
            item["wikimedia_fallback_to_unsplash"] = True
            item["wikimedia_reason"] = wiki_res["reason"]

        uns_res = fetch_unsplash_candidates(
            item["image_query"],
            unsplash_key,
            orientation=orientation,
            per_page=UNSPLASH_PER_PAGE,
            http_opener=http_opener,
        )
        filtered = filter_and_deduplicate_candidates(
            uns_res["candidates"],
            used_ids=used_ids,
            forbidden_motifs=forbidden_motifs,
        )
        item["candidates"] = sorted(
            filtered["accepted"],
            key=lambda c: score_candidate_deterministic(
                c, item["scene"], world, orientation
            )["score"],
            reverse=True,
        )

    vision_targets = [item for item in staged if item["visual_mode"] != "graphic_only"]
    cap_per_scene = (
        max(2, min(4, max_batch_images // max(1, len(vision_targets))))
        if vision_targets
        else 2
    )
    batch_inputs = [
        {
            "scene_index": item["scene_index"],
            "scene": {
                **item["scene"],
                "visual_mode": item["visual_mode"],
                "image_query": item["image_query"],
            },
            "candidates": item["candidates"][:cap_per_scene],
        }
        for item in vision_targets
    ]
    vision_out = batch_rerank_scenes_with_gemini_vision(
        batch_inputs,
        gemini_key,
        episode_visual_world=world,
        model=model,
        thumb_timeout_sec=thumb_timeout_sec,
        max_batch_images=max_batch_images,
        orientation=orientation,
        http_opener=http_opener,
    )
    by_scene = {row["scene_index"]: row for row in vision_out["results"]}

    decisions: list[dict[str, Any]] = []
    for item in staged:
        if item["visual_mode"] == "graphic_only":
            decisions.append(
                {
                    "scene_index": item["scene_index"],
                    "initial_visual_mode": "graphic_only",
                    "effective_visual_mode": "graphic_only",
                    "image_query": "",
                    "media_url": None,
                    "focal_point": None,
                    "candidate": None,
                    "alternate_candidates": [],
                    "relevance_score": None,
                    "has_distracting_text": False,
                    "floor_promoted": False,
                    "wikimedia_fallback_to_unsplash": False,
                    "downgrade_reason": None,
                }
            )
            continue

        vr = by_scene.get(item["scene_index"]) or {}
        rejected_idx = vr.get("rejected_candidate_index", -1)
        decisions.append(
            {
                "scene_index": item["scene_index"],
                "initial_visual_mode": item["visual_mode"],
                "effective_visual_mode": item["visual_mode"],
                "image_query": item["image_query"],
                "media_url": None,
                "focal_point": vr.get("focal_point") or {"x": 50, "y": 22},
                "candidate": vr.get("candidate"),
                "alternate_candidates": [
                    c for i, c in enumerate(item["candidates"]) if i != rejected_idx
                ],
                "relevance_score": float(vr.get("relevance_score") or 0.0),
                "has_distracting_text": bool(vr.get("has_distracting_text")),
                "floor_promoted": False,
                "wikimedia_fallback_to_unsplash": item["wikimedia_fallback_to_unsplash"],
                "wikimedia_reason": item["wikimedia_reason"],
                "downgrade_reason": None,
                "vision_source": vr.get("source") or "none",
            }
        )

    accepted_photos = 0
    for dec in decisions:
        if dec["initial_visual_mode"] == "graphic_only":
            continue
        cand = dec["candidate"]
        effective_prefer = (
            min(prefer_score, 5.5)
            if dec.get("vision_source") == "deterministic_fallback"
            else prefer_score
        )
        if cand and not dec["has_distracting_text"] and dec["relevance_score"] >= effective_prefer:
            if cand["id"] not in used_ids:
                used_ids.add(cand["id"])
                dec["media_url"] = cand["fullUrl"]
                accepted_photos += 1
            else:
                alt = next(
                    (c for c in dec["alternate_candidates"] if c["id"] not in used_ids),
                    None,
                )
                if alt is not None:
                    used_ids.add(alt["id"])
                    dec["candidate"] = alt
                    dec["media_url"] = alt["fullUrl"]
                    accepted_photos += 1

    target_floor = (
        math.ceil(len(scenes) * clamp_number(photo_floor_ratio, 0.0, 1.0, SHORT_PHOTO_FLOOR_RATIO))
        if is_short and scenes
        else 0
    )

    if accepted_photos < target_floor:
        reserve = sorted(
            [
                dec
                for dec in decisions
                if dec["initial_visual_mode"] != "graphic_only"
                and not dec["media_url"]
                and dec["candidate"]
                and not dec["has_distracting_text"]
                and dec["relevance_score"] >= floor_min_score
            ],
            key=lambda d: d["relevance_score"],
            reverse=True,
        )
        for dec in reserve:
            if accepted_photos >= target_floor:
                break
            cand = dec["candidate"]
            if cand["id"] in used_ids:
                alt = next(
                    (c for c in dec["alternate_candidates"] if c["id"] not in used_ids),
                    None,
                )
                if alt is None:
                    continue
                cand = alt
                dec["candidate"] = alt
            used_ids.add(cand["id"])
            dec["media_url"] = cand["fullUrl"]
            dec["floor_promoted"] = True
            accepted_photos += 1

    for dec in decisions:
        if dec["initial_visual_mode"] != "graphic_only" and not dec["media_url"]:
            dec["effective_visual_mode"] = "graphic_only"
            dec["focal_point"] = None
            dec["downgrade_reason"] = (
                "rejected_distracting_text"
                if dec["has_distracting_text"]
                else (
                    "below_relevance_threshold" if dec["candidate"] else "no_clean_candidates"
                )
            )

    return {
        "decisions": decisions,
        "stats": {
            "total_scenes": len(scenes),
            "accepted_photos": accepted_photos,
            "photo_coverage_ratio": accepted_photos / len(scenes) if scenes else 0.0,
            "target_floor_count": target_floor,
            "vision": vision_out["stats"],
        },
    }
