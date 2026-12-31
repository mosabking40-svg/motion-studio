"""Unified dynamic Gemini `ListModels` discovery, model-ID normalization, and fail-fast waterfall caller.

Reused across all Python Gemini callers (`pitch_court`, `cloud_director`, `engine.critics`)
so hardcoded stale model IDs, `models/models/...` URL duplication, slow 404/503 retries,
and unredacted key leaks cannot happen.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from pathlib import Path
import random
import re
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Sequence

_LOGGER = logging.getLogger(__name__)

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"

EXCLUDED_MODEL_KEYWORDS: tuple[str, ...] = (
    "embedding",
    "imagen",
    "tts",
    "aqa",
    "veo",
    "audio",
    "native-audio",
    "lyria",
    "deep-research",
    "robotics",
    "computer-use",
    "-image",
    "image-generation",
    "transcribe",
    "nano-banana",
    "gemini-4-carbon",
    "carbon",
    "antigravity-preview",
    "customtools",
)

DEFAULT_FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-helium",
    "gemini-4-helium",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash-lite",
    "gemma-4-31b-it",
)

FAST_HIGH_QUOTA_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-flash-latest",
    "gemini-2.5-flash-lite",
    "gemma-4-31b-it",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-4-helium",
    "gemini-helium",
)

UTILITY_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-2.5-flash-lite",
    "gemma-4-31b-it",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-4-helium",
    "gemini-helium",
)

VISION_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-helium",
    "gemini-4-helium",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash-lite",
    "gemma-4-31b-it",
)

VALID_THINKING_LEVELS: frozenset[str] = frozenset({"minimal", "low", "medium", "high"})

_DEPRECATED_404_MODELS: frozenset[str] = frozenset({"gemini-2.5-flash"})
_DEPRIORITIZED_MODELS: frozenset[str] = frozenset({"gemini-2.0-flash"})
LIST_MODELS_DISK_CACHE_TTL_SEC = 900.0
BURST_429_BACKOFF_MIN_SEC = 0.12
BURST_429_BACKOFF_MAX_SEC = 0.38

TRANSIENT_WATERFALL_HTTP_CODES: frozenset[int] = frozenset({429, 500, 502, 503, 504})
NO_RETRY_WATERFALL_HTTP_CODES: frozenset[int] = frozenset({429, 503})
PERMANENT_SKIP_HTTP_CODES: frozenset[int] = frozenset({403, 404})
RETRYABLE_WATERFALL_HTTP_CODES: frozenset[int] = PERMANENT_SKIP_HTTP_CODES | TRANSIENT_WATERFALL_HTTP_CODES

FIRST_SWEEP_MAX_TIMEOUT_SEC = 45.0
SECOND_SWEEP_MAX_TIMEOUT_SEC = 45.0
DEFAULT_CONNECT_TIMEOUT_SEC = 15.0
DEFAULT_READ_TIMEOUT_SEC = 45.0
CRITIC_MAX_READ_TIMEOUT_SEC = 45.0
DEFAULT_503_COOLDOWN_SEC = 300.0
FAST_PROMOTION_FAILURE_THRESHOLD = 2
DEFAULT_JSON_MAX_OUTPUT_TOKENS = 16384
YOUTUBE_LONG_MAX_OUTPUT_TOKENS = 32768
SECOND_SWEEP_BACKOFF_SEC = 0.0

_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)
_KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s\"'<>]+", re.IGNORECASE)
_VERSION_TOKEN_RE = re.compile(r"(?:^|[-_])(\d+)(?:\.(\d+))?(?=$|[-_])")

_CACHE_LOCK = threading.RLock()
_DISCOVERED_MODELS_CACHE: dict[str, tuple[str, ...]] = {}
_RAW_LIST_MODELS_CACHE: dict[str, list[dict[str, Any]]] = {}
_DEAD_MODELS: set[str] = set()
_COOLDOWN_MODELS: set[str] = set()
_COOLDOWN_UNTIL: dict[str, float] = {}
_STICKY_WORKING_MODELS: dict[str, str] = {}
_DISK_CACHE_PREFIX = "athar_gemini_list_models_"


def _list_models_cache_path(fp: str) -> Path:
    return Path(tempfile.gettempdir()) / f"{_DISK_CACHE_PREFIX}{fp}.json"


def _read_list_models_disk_cache(fp: str) -> tuple[list[dict[str, Any]], list[str]] | None:
    if os.environ.get("ATHAR_DISABLE_GEMINI_DISK_CACHE", "").strip() == "1":
        return None
    cache_p = _list_models_cache_path(fp)
    if not cache_p.is_file():
        return None
    try:
        payload = json.loads(cache_p.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            return None
        cached_at = float(payload.get("ts") or 0.0)
        if cached_at <= 0.0 or (time.time() - cached_at) > LIST_MODELS_DISK_CACHE_TTL_SEC:
            return None
        raw_entries = payload.get("raw_models")
        ranked = payload.get("ranked_models")
        if isinstance(ranked, list) and ranked:
            clean_ranked = [
                normalize_model_id(str(m))
                for m in ranked
                if normalize_model_id(str(m)) and normalize_model_id(str(m)).lower() not in _DEPRECATED_404_MODELS
            ]
            clean_raw = [e for e in (raw_entries or []) if isinstance(e, dict)] if isinstance(raw_entries, list) else []
            if clean_ranked:
                return clean_raw, clean_ranked
    except Exception:
        return None
    return None


def _write_list_models_disk_cache(
    fp: str,
    raw_entries: Sequence[dict[str, Any]],
    ranked_models: Sequence[str],
) -> None:
    if os.environ.get("ATHAR_DISABLE_GEMINI_DISK_CACHE", "").strip() == "1":
        return
    cache_p = _list_models_cache_path(fp)
    try:
        tmp_p = cache_p.with_suffix(f".{os.getpid()}.tmp")
        tmp_p.write_text(
            json.dumps(
                {
                    "ts": time.time(),
                    "ranked_models": list(ranked_models),
                    "raw_models": [
                        {
                            "name": e.get("name"),
                            "supportedGenerationMethods": e.get("supportedGenerationMethods"),
                        }
                        for e in raw_entries
                        if isinstance(e, dict)
                    ],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        tmp_p.replace(cache_p)
    except Exception:
        pass


def load_cached_raw_list_models(api_key: str) -> list[dict[str, Any]] | None:
    """Return cached raw `v1beta/models` entries (in-process or short-lived `/tmp` cache) without HTTP calls."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return None
    fp = _fingerprint_api_key(clean_key)
    with _CACHE_LOCK:
        cached_raw = _RAW_LIST_MODELS_CACHE.get(fp)
        if cached_raw:
            return list(cached_raw)
    disk = _read_list_models_disk_cache(fp)
    if disk is not None and disk[0]:
        with _CACHE_LOCK:
            _RAW_LIST_MODELS_CACHE[fp] = list(disk[0])
            _DISCOVERED_MODELS_CACHE.setdefault(fp, tuple(disk[1]))
        return list(disk[0])
    return None


def _prune_expired_cooldowns_locked(now: float | None = None) -> None:
    cur = time.monotonic() if now is None else now
    expired = [m for m, until in _COOLDOWN_UNTIL.items() if until <= cur]
    for m in expired:
        _COOLDOWN_UNTIL.pop(m, None)
        _COOLDOWN_MODELS.discard(m)


def clear_model_cache() -> None:
    """Clear process-lifetime & temp-disk model discovery, dead-model, cooldown, and sticky-model caches."""
    with _CACHE_LOCK:
        fps = set(_DISCOVERED_MODELS_CACHE.keys()) | set(_RAW_LIST_MODELS_CACHE.keys())
        _DISCOVERED_MODELS_CACHE.clear()
        _RAW_LIST_MODELS_CACHE.clear()
        _DEAD_MODELS.clear()
        _COOLDOWN_MODELS.clear()
        _COOLDOWN_UNTIL.clear()
        _STICKY_WORKING_MODELS.clear()
    try:
        tmp_root = Path(tempfile.gettempdir())
        for fp in fps:
            _list_models_cache_path(fp).unlink(missing_ok=True)
        for cache_file in tmp_root.glob(f"{_DISK_CACHE_PREFIX}*.json"):
            cache_file.unlink(missing_ok=True)
    except Exception:
        pass


def get_dead_models() -> set[str]:
    """Return a snapshot of process-wide blacklisted (404/403) model IDs."""
    with _CACHE_LOCK:
        return set(_DEAD_MODELS)


def get_cooldown_models() -> set[str]:
    """Return a snapshot of active run-scoped cooldown (429/503/TimeoutError) model IDs."""
    with _CACHE_LOCK:
        _prune_expired_cooldowns_locked()
        return set(_COOLDOWN_MODELS)


def mark_model_cooldown(
    model_id: str,
    api_key: str | None = None,
    *,
    duration_sec: float | None = None,
) -> None:
    """Blacklist a model within the current run after 429/503/TimeoutError.

    When `duration_sec` is None (429/TimeoutError), the cooldown lasts for the full run;
    when provided (e.g. 503 UNAVAILABLE), it lasts until `monotonic() + duration_sec`.
    """
    clean_id = normalize_model_id(model_id)
    if not clean_id:
        return
    fp = _fingerprint_api_key(api_key) if api_key else None
    until = float("inf") if duration_sec is None else (time.monotonic() + max(0.0, float(duration_sec)))
    with _CACHE_LOCK:
        _COOLDOWN_MODELS.add(clean_id)
        prev_until = _COOLDOWN_UNTIL.get(clean_id, 0.0)
        _COOLDOWN_UNTIL[clean_id] = max(prev_until, until)
        if fp and _STICKY_WORKING_MODELS.get(fp) == clean_id:
            _STICKY_WORKING_MODELS.pop(fp, None)


def get_sticky_model(api_key: str) -> str | None:
    """Return the currently promoted sticky working model for the given API key, if any."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return None
    fp = _fingerprint_api_key(clean_key)
    with _CACHE_LOCK:
        _prune_expired_cooldowns_locked()
        sticky = _STICKY_WORKING_MODELS.get(fp)
        if sticky and sticky not in _DEAD_MODELS and sticky not in _COOLDOWN_MODELS:
            return sticky
    return None


def _mark_model_dead(model_id: str, api_key: str | None = None) -> None:
    clean_id = normalize_model_id(model_id)
    if not clean_id:
        return
    fp = _fingerprint_api_key(api_key) if api_key else None
    with _CACHE_LOCK:
        _DEAD_MODELS.add(clean_id)
        if fp and _STICKY_WORKING_MODELS.get(fp) == clean_id:
            _STICKY_WORKING_MODELS.pop(fp, None)


def _record_sticky_model(api_key: str, model_id: str) -> None:
    clean_key = str(api_key or "").strip()
    clean_id = normalize_model_id(model_id)
    if not clean_key or not clean_id:
        return
    fp = _fingerprint_api_key(clean_key)
    with _CACHE_LOCK:
        _prune_expired_cooldowns_locked()
        if clean_id not in _DEAD_MODELS and clean_id not in _COOLDOWN_MODELS:
            _STICKY_WORKING_MODELS[fp] = clean_id


def _apply_process_model_preferences(
    models: Sequence[str],
    api_key: str,
    *,
    prefer_sticky: bool = True,
) -> list[str]:
    """Exclude deprecated-404, process-dead, and run-scoped cooldown models, optionally promoting sticky working model."""
    clean_key = str(api_key or "").strip()
    fp = _fingerprint_api_key(clean_key) if clean_key else ""
    with _CACHE_LOCK:
        _prune_expired_cooldowns_locked()
        blocked = set(_DEAD_MODELS) | set(_COOLDOWN_MODELS) | set(_DEPRECATED_404_MODELS)
        sticky = _STICKY_WORKING_MODELS.get(fp) if (fp and prefer_sticky) else None

    filtered: list[str] = []
    seen: set[str] = set()
    for m in models:
        clean_id = normalize_model_id(m)
        if clean_id and clean_id not in blocked and clean_id.lower() not in blocked and clean_id not in seen:
            seen.add(clean_id)
            filtered.append(clean_id)

    if sticky and sticky not in blocked and sticky in filtered:
        filtered.remove(sticky)
        filtered.insert(0, sticky)

    return filtered


def _order_models_by_priority_ladder(
    models: Sequence[str],
    priority_ladder: Sequence[str],
) -> list[str]:
    """Order `models` so entries from `priority_ladder` appear in exact priority order, followed by remaining models."""
    by_low: dict[str, str] = {}
    for m in models:
        cid = normalize_model_id(m)
        if cid and cid.lower() not in by_low:
            by_low[cid.lower()] = cid
    ordered: list[str] = []
    seen_low: set[str] = set()
    for pm in priority_ladder:
        pl = normalize_model_id(pm).lower()
        if pl in by_low and pl not in seen_low:
            ordered.append(by_low[pl])
            seen_low.add(pl)
    for m in models:
        cid = normalize_model_id(m)
        if cid and cid.lower() not in seen_low:
            ordered.append(cid)
            seen_low.add(cid.lower())
    return ordered


def _promote_fast_high_quota_models(remaining: list[str]) -> list[str]:
    """Move fast high-quota models (`3.5-flash-lite`, `3.1-flash-lite`, `flash-lite-latest`, `3.6-flash`, ...) to the front."""
    return _order_models_by_priority_ladder(remaining, FAST_HIGH_QUOTA_MODELS)


def _fingerprint_api_key(api_key: str) -> str:
    return hashlib.sha256(api_key.strip().encode("utf-8")).hexdigest()[:24]


def normalize_model_id(model_id: str) -> str:
    """Strip whitespace, slashes, and any repeated leading `models/` prefixes."""
    cleaned = str(model_id or "").strip().lstrip("/")
    cleaned = cleaned.removeprefix("models/").lstrip("/")
    while cleaned.lower().startswith("models/"):
        cleaned = cleaned[len("models/") :].lstrip("/")
    if cleaned.lower() == "models":
        return ""
    return cleaned.strip("/")


def redact_api_key(text: str, api_key: str | None = None) -> str:
    """Strictly redact `key=...` query parameters and raw API key occurrences."""
    sanitized = _KEY_PARAM_RE.sub(r"\1***REDACTED***", str(text or ""))
    if api_key:
        raw_key = str(api_key).strip()
        if raw_key:
            sanitized = sanitized.replace(raw_key, "***REDACTED***")
    return sanitized


def build_generate_content_url(model_id: str, api_key: str) -> str:
    """Build canonical `v1beta/models/{clean_id}:generateContent?key=...` endpoint URL."""
    clean_id = normalize_model_id(model_id)
    if not clean_id:
        raise ValueError("Gemini model_id must not be empty.")
    clean_key = str(api_key or "").strip()
    if not clean_key:
        raise ValueError("GEMINI_API_KEY must not be empty.")
    return f"{GEMINI_API_BASE}/models/{clean_id}:generateContent?key={clean_key}"


def _is_excluded_model(clean_id: str) -> bool:
    low = clean_id.lower()
    return any(kw in low for kw in EXCLUDED_MODEL_KEYWORDS)


def _extract_version_tuple(clean_id: str) -> tuple[int, int]:
    low = clean_id.lower()
    matches = _VERSION_TOKEN_RE.findall(low)
    if matches:
        major_s, minor_s = matches[0]
        return (int(major_s), int(minor_s) if minor_s else 0)
    if "latest" in low:
        return (3, 0)
    return (0, 0)


def is_gemini_helium_or_38_plus(model_id: str) -> bool:
    """Return True for `gemini-helium` or Gemini >= 3.8 models where `top_k` & ignored sampling params must be omitted."""
    low = normalize_model_id(model_id).lower()
    if "helium" in low:
        return True
    major, minor = _extract_version_tuple(low)
    return (major > 3) or (major == 3 and minor >= 8)


def _rank_model_key(clean_id: str) -> tuple[int, int, int, int, int, int, int, int, int, str]:
    low = clean_id.lower()
    is_helium = "helium" in low
    is_flash = "flash" in low
    is_lite = 1 if (("lite" in low) or ("8b" in low)) else 0
    is_pro = "pro" in low

    major, minor = _extract_version_tuple(clean_id)
    if is_helium:
        preferred_tier = 0
    elif (major > 3 or (major == 3 and minor >= 8)) and is_flash:
        preferred_tier = 1
    else:
        preferred_tier = 2

    if is_helium or is_flash:
        family_tier = 0
    elif is_pro:
        family_tier = 1
    else:
        family_tier = 2

    if "exp" in low or "experimental" in low:
        stability_rank = 2
    elif "preview" in low:
        stability_rank = 1
    else:
        stability_rank = 0

    deprecated_rank = 1 if low in _DEPRIORITIZED_MODELS else 0
    non_gemini = 0 if "gemini" in low else 1
    return (
        non_gemini,
        preferred_tier,
        deprecated_rank,
        family_tier,
        stability_rank,
        -major,
        -minor,
        is_lite,
        len(clean_id),
        low,
    )


def filter_and_rank_models(raw_models: Sequence[dict[str, Any]]) -> list[str]:
    """Filter `ListModels` entries for `generateContent`, exclude non-text families, and rank."""
    candidates: list[str] = []
    seen: set[str] = set()

    for entry in raw_models:
        if not isinstance(entry, dict):
            continue
        methods = entry.get("supportedGenerationMethods") or []
        if not isinstance(methods, (list, tuple, set)) or "generateContent" not in methods:
            continue
        clean_id = normalize_model_id(str(entry.get("name") or ""))
        if not clean_id or _is_excluded_model(clean_id) or clean_id.lower() in _DEPRECATED_404_MODELS:
            continue
        if clean_id not in seen:
            seen.add(clean_id)
            candidates.append(clean_id)

    return sorted(candidates, key=_rank_model_key)


def _read_http_error_snippet(exc: urllib.error.HTTPError, api_key: str, max_chars: int = 300) -> str:
    body = ""
    try:
        if getattr(exc, "fp", None) is not None:
            raw = exc.read()
            if isinstance(raw, bytes):
                body = raw.decode("utf-8", errors="replace")
            elif isinstance(raw, str):
                body = raw
    except Exception:
        body = ""
    if not body:
        body = str(getattr(exc, "reason", "") or getattr(exc, "msg", "") or "")
    compact = re.sub(r"\s+", " ", body).strip()[:max_chars]
    return redact_api_key(compact, api_key)


def format_http_error_diagnostic(
    *,
    model_id: str,
    url: str,
    exc: urllib.error.HTTPError,
    api_key: str,
    max_body_chars: int = 300,
) -> str:
    """Format a safe, key-redacted HTTP diagnostic string for logs and raised exceptions."""
    clean_id = normalize_model_id(model_id)
    redacted_url = redact_api_key(url, api_key)
    snippet = _read_http_error_snippet(exc, api_key, max_chars=max_body_chars)
    return f"model={clean_id} status={exc.code} url={redacted_url} body={snippet!r}"


def discover_gemini_models(
    api_key: str,
    *,
    timeout_sec: float = 30.0,
    force_refresh: bool = False,
) -> list[str]:
    """Discover, filter, rank, and cache `generateContent` Gemini models via `v1beta/models`."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return _apply_process_model_preferences(
            [normalize_model_id(m) for m in DEFAULT_FALLBACK_GEMINI_MODELS],
            clean_key,
        )

    fp = _fingerprint_api_key(clean_key)
    if not force_refresh:
        with _CACHE_LOCK:
            cached = _DISCOVERED_MODELS_CACHE.get(fp)
        if cached:
            return _apply_process_model_preferences(cached, clean_key)
        disk_cached = _read_list_models_disk_cache(fp)
        if disk_cached is not None:
            raw_disk, ranked_disk = disk_cached
            with _CACHE_LOCK:
                _DISCOVERED_MODELS_CACHE[fp] = tuple(ranked_disk)
                if raw_disk:
                    _RAW_LIST_MODELS_CACHE[fp] = list(raw_disk)
            return _apply_process_model_preferences(ranked_disk, clean_key)

    raw_entries: list[dict[str, Any]] = []
    page_token = ""
    fetch_error: str | None = None

    for _ in range(10):
        list_url = f"{GEMINI_API_BASE}/models?key={clean_key}&pageSize=100"
        if page_token:
            list_url += f"&pageToken={urllib.parse.quote(page_token, safe='')}"
        req = urllib.request.Request(list_url, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            fetch_error = format_http_error_diagnostic(
                model_id="ListModels",
                url=list_url,
                exc=exc,
                api_key=clean_key,
            )
            break
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as exc:
            fetch_error = f"url={redact_api_key(list_url, clean_key)} error={redact_api_key(str(exc), clean_key)}"
            break

        page_models = payload.get("models") if isinstance(payload, dict) else None
        if isinstance(page_models, list):
            raw_entries.extend(m for m in page_models if isinstance(m, dict))
        page_token = str(payload.get("nextPageToken") or "").strip() if isinstance(payload, dict) else ""
        if not page_token:
            break

    ranked = filter_and_rank_models(raw_entries)
    if ranked:
        with _CACHE_LOCK:
            _DISCOVERED_MODELS_CACHE[fp] = tuple(ranked)
            _RAW_LIST_MODELS_CACHE[fp] = list(raw_entries)
        _write_list_models_disk_cache(fp, raw_entries, ranked)
        _LOGGER.info("Discovered %d Gemini generateContent model(s): %s", len(ranked), ranked)
        return _apply_process_model_preferences(ranked, clean_key)

    reason = fetch_error or "ListModels returned 0 eligible generateContent models"
    _LOGGER.warning(
        "[gemini-discovery] ListModels degraded to fallback list (%s)",
        redact_api_key(reason, clean_key),
    )
    print(
        f"[gemini-discovery] ListModels warning ({redact_api_key(reason, clean_key)}); "
        f"falling back to {list(DEFAULT_FALLBACK_GEMINI_MODELS)}",
        flush=True,
    )
    return _apply_process_model_preferences(
        [normalize_model_id(m) for m in DEFAULT_FALLBACK_GEMINI_MODELS],
        clean_key,
    )


_TRAILING_COMMA_RE = re.compile(r",\s*([}\]])")


def _strip_json_fences_and_trailing_commas(text: str) -> str:
    cleaned = str(text or "").strip()
    m = _FENCED_JSON_RE.search(cleaned)
    if m:
        cleaned = m.group(1).strip()
    cleaned = _TRAILING_COMMA_RE.sub(r"\1", cleaned)
    return cleaned


def _close_truncated_json(raw_txt: str) -> dict[str, Any] | None:
    """Best-effort repair for Gemini JSON truncated mid-stream (e.g. near maxOutputTokens).

    Walks the string tracking quote/escape state and open brace/bracket stack, trims back
    to the last complete top-level scene/element boundary when truncated inside a string or
    key/value pair, strips trailing commas, and closes open containers.
    """
    start = raw_txt.find("{")
    if start == -1:
        return None
    snippet = raw_txt[start:]

    # Try progressive trimming back to safe structural boundaries (`}`, `]`, `,`)
    def _try_balance(fragment: str) -> dict[str, Any] | None:
        frag = fragment.rstrip()
        if not frag:
            return None
        in_str = False
        esc = False
        stack: list[str] = []
        for ch in frag:
            if esc:
                esc = False
                continue
            if ch == "\\" and in_str:
                esc = True
                continue
            if ch == '"':
                in_str = not in_str
                continue
            if in_str:
                continue
            if ch == "{":
                stack.append("}")
            elif ch == "[":
                stack.append("]")
            elif ch in ("}", "]"):
                if stack and stack[-1] == ch:
                    stack.pop()
        if in_str:
            return None
        frag = frag.rstrip().rstrip(",").rstrip(":")
        frag = _TRAILING_COMMA_RE.sub(r"\1", frag)
        # Drop dangling empty key/comma patterns after trimming
        frag = re.sub(r",\s*$", "", frag)
        candidate = frag + "".join(reversed(stack))
        candidate = _TRAILING_COMMA_RE.sub(r"\1", candidate)
        try:
            parsed = json.loads(candidate)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None

    direct = _try_balance(snippet)
    if direct is not None:
        return direct

    # First pass: trim ONLY to complete closing braces/brackets (`}`, `]`) so we never emit half-populated objects
    checked = 0
    for idx in range(len(snippet) - 1, 0, -1):
        ch = snippet[idx]
        if ch in ("}", "]"):
            checked += 1
            if checked > 400:
                break
            repaired = _try_balance(snippet[: idx + 1])
            if repaired is not None:
                return repaired

    # Second pass: fallback to comma boundaries for top-level metadata truncation
    checked = 0
    for idx in range(len(snippet) - 1, 0, -1):
        if snippet[idx] == ",":
            checked += 1
            if checked > 400:
                break
            repaired = _try_balance(snippet[:idx])
            if repaired is not None:
                return repaired
    return None


def extract_json_object_from_gemini_response(parsed: dict[str, Any]) -> dict[str, Any]:
    """Extract and parse a JSON object from a Gemini `:generateContent` response payload."""
    candidates = parsed.get("candidates") or []
    if not candidates:
        raise ValueError(f"Empty Gemini candidates: {str(parsed)[:300]}")
    first_cand = candidates[0] if isinstance(candidates[0], dict) else {}
    finish_reason = str(first_cand.get("finishReason") or "").upper()
    if finish_reason == "MAX_TOKENS":
        _LOGGER.warning("[gemini] Response hit MAX_TOKENS; attempting safe JSON extraction/repair.")
        print("[gemini] Warning: Response hit MAX_TOKENS; attempting safe JSON repair.", flush=True)

    parts = (first_cand.get("content") or {}).get("parts") or []
    non_thought = [
        str(p.get("text") or "")
        for p in parts
        if isinstance(p, dict) and not p.get("thought") and p.get("text")
    ]
    raw_txt = (
        "\n".join(non_thought)
        if non_thought
        else str((parts[-1] if parts else {}).get("text") or "")
    ).strip()

    raw_txt = _strip_json_fences_and_trailing_commas(raw_txt)

    obj: Any = None
    try:
        obj = json.loads(raw_txt)
    except json.JSONDecodeError as orig_exc:
        start = raw_txt.find("{")
        end = raw_txt.rfind("}")
        if start != -1 and end > start:
            try:
                sub = _TRAILING_COMMA_RE.sub(r"\1", raw_txt[start : end + 1])
                obj = json.loads(sub)
            except json.JSONDecodeError:
                obj = _close_truncated_json(raw_txt)
        else:
            obj = _close_truncated_json(raw_txt)
        if obj is None:
            raise orig_exc

    if isinstance(obj, list) and len(obj) >= 1 and isinstance(obj[0], dict):
        if len(obj) > 1:
            _LOGGER.warning(
                "[gemini] Expected JSON object, got %d-element list; unwrapping first dict element.",
                len(obj),
            )
        obj = obj[0]
    if not isinstance(obj, dict):
        raise ValueError(f"Expected JSON object from Gemini, got {type(obj).__name__}")
    return obj


def _is_400_compat_fallback(diag_lower: str) -> tuple[bool, bool, bool, bool]:
    """Return `(strip_system_instruction, strip_json_mime, adjust_max_tokens, strip_thinking)` for 400 errors."""
    strip_sys = "instruction" in diag_lower or "developer" in diag_lower
    strip_mime = (
        "mime" in diag_lower
        or "json" in diag_lower
        or "responsemimetype" in diag_lower
        or "response_mime_type" in diag_lower
    )
    adjust_tokens = (
        "maxoutputtokens" in diag_lower
        or "max_output_tokens" in diag_lower
        or "output token" in diag_lower
    )
    strip_thinking = "thinking" in diag_lower or "thinkinglevel" in diag_lower or "thinkingconfig" in diag_lower
    return strip_sys, strip_mime, adjust_tokens, strip_thinking


def _is_timeout_error(exc: BaseException) -> bool:
    if isinstance(exc, TimeoutError):
        return True
    reason = getattr(exc, "reason", None)
    if isinstance(reason, TimeoutError):
        return True
    msg = f"{exc} {reason or ''}".lower()
    return "timed out" in msg or "timeout" in msg


def _emit_diag_warning(msg: str) -> None:
    """Emit a diagnostic warning once without duplicating across stderr lastResort and stdout."""
    if _LOGGER.hasHandlers():
        _LOGGER.warning("%s", msg)
    else:
        print(msg, flush=True)


def build_generation_config(
    *,
    model_id: str,
    temperature: float | None = None,
    top_p: float | None = None,
    response_mime_type: str | None = None,
    max_output_tokens: int | None = None,
    thinking_level: str | None = None,
) -> dict[str, Any]:
    """Build API-safe `generationConfig` for Gemini requests.

    CRITICAL COMPATIBILITY RULE for `gemini-helium` / Gemini 3.8+:
    - NEVER emit `top_k` / `topK` (causes HTTP 400).
    - OMIT ignored sampling params (`temperature`, `topP`) on `gemini-helium` / Gemini 3.8+.
    - Emit `thinkingConfig: {"thinkingLevel": ...}` when `thinking_level` is specified.
    """
    gen_cfg: dict[str, Any] = {}
    modern = is_gemini_helium_or_38_plus(model_id)
    if not modern:
        if temperature is not None:
            gen_cfg["temperature"] = float(temperature)
        if top_p is not None:
            gen_cfg["topP"] = float(top_p)
    if response_mime_type:
        gen_cfg["responseMimeType"] = response_mime_type
    if max_output_tokens is not None and int(max_output_tokens) > 0:
        gen_cfg["maxOutputTokens"] = int(max_output_tokens)
    if thinking_level:
        tl = str(thinking_level).strip().lower()
        if tl in VALID_THINKING_LEVELS:
            gen_cfg["thinkingConfig"] = {"thinkingLevel": tl}
    # Defensive hard ban: never allow top_k or topK in payload
    gen_cfg.pop("top_k", None)
    gen_cfg.pop("topK", None)
    return gen_cfg


def _execute_single_model_attempt(
    *,
    model_id: str,
    clean_key: str,
    parts: Sequence[dict[str, Any]],
    system_prompt: str,
    temperature: float | None,
    thinking_level: str | None,
    attempt_timeout_sec: float,
    response_mime_type: str | None,
    max_output_tokens: int | None,
    response_validator: Callable[[dict[str, Any]], None] | None,
    log_prefix: str,
    diag_tag: str,
) -> tuple[dict[str, Any] | None, str | None, str | None]:
    """Execute strictly ONE logical attempt on `model_id`.

    Returns `(result_obj, error_diag, failure_kind)` where `failure_kind` is one of:
    - `"cooldown"` (`HTTP 429` or `TimeoutError` — zero retries, skipped for rest of run)
    - `"no_retry"` (`HTTP 503`, `403`, `404`, `400`, parse/validation errors — zero retries)
    - `None` (success)
    Only adjusts incompatible `systemInstruction`, `responseMimeType`, `thinkingConfig`,
    or `maxOutputTokens` if a 400 explicitly indicates those parameters are unsupported.
    """
    url = build_generate_content_url(model_id, clean_key)
    redacted_url = redact_api_key(url, clean_key)
    use_json_mime = bool(response_mime_type)
    use_system_instruction = bool(system_prompt)
    active_max_tokens = int(max_output_tokens) if max_output_tokens and max_output_tokens > 0 else None
    active_thinking = str(thinking_level).strip().lower() if thinking_level else None

    for _compat_step in range(6):
        gen_cfg = build_generation_config(
            model_id=model_id,
            temperature=temperature,
            response_mime_type=(response_mime_type if use_json_mime else None),
            max_output_tokens=active_max_tokens,
            thinking_level=active_thinking,
        )

        active_parts = list(parts)
        if system_prompt and not use_system_instruction:
            active_parts = [{"text": f"{system_prompt}\n\n"}] + active_parts

        payload: dict[str, Any] = {
            "contents": [{"role": "user", "parts": active_parts}],
            "generationConfig": gen_cfg,
        }
        if system_prompt and use_system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}

        req = urllib.request.Request(
            url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=attempt_timeout_sec) as resp:
                parsed = json.loads(resp.read().decode("utf-8"))
            obj = extract_json_object_from_gemini_response(parsed)
            if response_validator is not None:
                response_validator(obj)
            return obj, None, None
        except urllib.error.HTTPError as exc:
            diag = format_http_error_diagnostic(
                model_id=model_id,
                url=url,
                exc=exc,
                api_key=clean_key,
            )
            _emit_diag_warning(f"{diag_tag} HTTP error: {diag}")

            if exc.code in PERMANENT_SKIP_HTTP_CODES:
                _mark_model_dead(model_id, clean_key)
                return None, diag, "no_retry"

            if exc.code == 429:
                mark_model_cooldown(model_id, clean_key)
                return None, diag, "cooldown"

            if exc.code == 503:
                mark_model_cooldown(model_id, clean_key, duration_sec=DEFAULT_503_COOLDOWN_SEC)
                return None, diag, "cooldown_503"

            if exc.code in NO_RETRY_WATERFALL_HTTP_CODES:
                return None, diag, "no_retry"

            if exc.code == 400:
                strip_sys, strip_mime, adjust_tokens, strip_thinking = _is_400_compat_fallback(diag.lower())
                if active_thinking and strip_thinking:
                    active_thinking = None
                    continue
                if use_system_instruction and strip_sys:
                    use_system_instruction = False
                    continue
                if use_json_mime and strip_mime:
                    use_json_mime = False
                    continue
                if active_max_tokens is not None and adjust_tokens:
                    if active_max_tokens > 16384:
                        active_max_tokens = 16384
                    elif active_max_tokens > 8192:
                        active_max_tokens = 8192
                    else:
                        active_max_tokens = None
                    continue
                return None, diag, "no_retry"

            return None, diag, "no_retry"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            err_text = redact_api_key(str(exc), clean_key)
            diag = f"model={model_id} url={redacted_url} error={err_text}"
            _emit_diag_warning(f"{log_prefix} Call error: {diag}")
            if _is_timeout_error(exc):
                mark_model_cooldown(model_id, clean_key)
                return None, diag, "cooldown"
            return None, diag, "no_retry"
        except (json.JSONDecodeError, IndexError, ValueError) as exc:
            err_text = redact_api_key(str(exc), clean_key)
            diag = f"model={model_id} url={redacted_url} error={err_text}"
            _emit_diag_warning(f"{log_prefix} Call error: {diag}")
            return None, diag, "no_retry"

    return None, f"model={model_id} url={redacted_url} error=exhausted 400 compatibility options", "no_retry"


def build_tiered_candidate_models(
    api_key: str,
    *,
    tier: str = "primary",
    timeout_sec: float = 30.0,
) -> list[str]:
    """Build full live failover candidate list across ALL discovered free models ordered by tier.

    - `"utility"`: reserves `gemini-helium` by putting `gemini-3.5-flash-lite`/`gemini-3.6-flash` first.
    - `"vision"`: prefers `gemini-helium -> gemini-4-helium -> gemini-3.8-flash -> gemini-3.7-flash -> ...`.
    - `"primary"` (default): prefers `gemini-helium -> gemini-4-helium -> gemini-3.8-flash -> ...`.
    Never stops after 3 models — always includes every healthy discovered free model + fallback ladder.
    """
    tier_low = str(tier or "primary").strip().lower()
    if tier_low == "utility":
        ladder = UTILITY_GEMINI_MODELS
    elif tier_low == "vision":
        ladder = VISION_GEMINI_MODELS
    else:
        ladder = DEFAULT_FALLBACK_GEMINI_MODELS

    discovered = discover_gemini_models(api_key, timeout_sec=min(30.0, float(timeout_sec)))
    # Merge discovered models with the static ladder so no healthy model is ever omitted
    merged: list[str] = []
    seen_low: set[str] = set()
    for m in list(discovered) + list(ladder):
        cid = normalize_model_id(m)
        if cid and cid.lower() not in _DEPRECATED_404_MODELS and cid.lower() not in seen_low:
            merged.append(cid)
            seen_low.add(cid.lower())
    ordered = _order_models_by_priority_ladder(merged, ladder)
    return _apply_process_model_preferences(ordered, api_key, prefer_sticky=(tier_low != "utility"))


def call_gemini_generate_content(
    *,
    api_key: str,
    parts: Sequence[dict[str, Any]],
    system_prompt: str = "",
    temperature: float | None = 0.2,
    thinking_level: str | None = None,
    timeout_sec: float = DEFAULT_READ_TIMEOUT_SEC,
    connect_timeout_sec: float = DEFAULT_CONNECT_TIMEOUT_SEC,
    max_output_tokens: int | None = None,
    models: Sequence[str] | None = None,
    model_tier: str | None = None,
    response_mime_type: str | None = "application/json",
    response_validator: Callable[[dict[str, Any]], None] | None = None,
    log_prefix: str = "[gemini]",
    second_sweep_backoff_sec: float = SECOND_SWEEP_BACKOFF_SEC,
) -> dict[str, Any]:
    """Execute a Gemini `:generateContent` JSON request across the full healthy failover ladder.

    - Strictly 0 retries (1 attempt max) per model on `TimeoutError`, `HTTP 429`, and `HTTP 503`.
    - Adds short jittered backoff on `HTTP 429` bursts before rotating immediately to the next tier.
    - Omits `top_k` everywhere and omits ignored sampling params (`temperature`/`topP`) on
      `gemini-helium` / Gemini 3.8+, forwarding `thinkingConfig.thinkingLevel` when requested.
    - Cleanly traverses ALL healthy discovered free models (never stopping after 3 models!).
    """
    _ = connect_timeout_sec
    _ = second_sweep_backoff_sec
    clean_key = str(api_key or "").strip()
    if not clean_key:
        raise ValueError("GEMINI_API_KEY is required.")

    eff_tier = str(model_tier or "").strip().lower()
    if models is not None:
        raw_candidates = list(models)
        if eff_tier == "utility":
            raw_candidates = _order_models_by_priority_ladder(raw_candidates, UTILITY_GEMINI_MODELS)
        elif eff_tier == "vision":
            raw_candidates = _order_models_by_priority_ladder(raw_candidates, VISION_GEMINI_MODELS)
        candidate_ids = _apply_process_model_preferences(
            raw_candidates,
            clean_key,
            prefer_sticky=(eff_tier != "utility"),
        )
    elif eff_tier in ("utility", "vision", "primary"):
        candidate_ids = build_tiered_candidate_models(
            clean_key,
            tier=eff_tier,
            timeout_sec=min(30.0, float(timeout_sec)),
        )
    else:
        raw_candidates = discover_gemini_models(clean_key, timeout_sec=min(30.0, float(timeout_sec)))
        candidate_ids = _apply_process_model_preferences(raw_candidates, clean_key)

    if not candidate_ids:
        with _CACHE_LOCK:
            dead_snapshot = sorted(_DEAD_MODELS)
            cooldown_snapshot = sorted(_COOLDOWN_MODELS)
        raise RuntimeError(
            f"{log_prefix} No live Gemini candidate models remain "
            f"(dead={dead_snapshot}, cooldown={cooldown_snapshot})."
        )

    effective_max_tokens = (
        int(max_output_tokens)
        if max_output_tokens is not None
        else (DEFAULT_JSON_MAX_OUTPUT_TOKENS if response_mime_type == "application/json" else None)
    )

    errors: list[str] = []
    diag_tag = log_prefix if "[gemini]" in log_prefix.lower() else f"[gemini] {log_prefix}".strip()
    first_sweep_timeout = max(1.0, min(float(timeout_sec), FIRST_SWEEP_MAX_TIMEOUT_SEC))

    queue = list(candidate_ids)
    cooldown_hits = 0
    promoted_fast = False

    while queue:
        model_id = queue.pop(0)
        obj, diag, failure_kind = _execute_single_model_attempt(
            model_id=model_id,
            clean_key=clean_key,
            parts=parts,
            system_prompt=system_prompt,
            temperature=temperature,
            thinking_level=thinking_level,
            attempt_timeout_sec=first_sweep_timeout,
            response_mime_type=response_mime_type,
            max_output_tokens=effective_max_tokens,
            response_validator=response_validator,
            log_prefix=log_prefix,
            diag_tag=diag_tag,
        )
        if obj is not None:
            if eff_tier != "utility":
                _record_sticky_model(clean_key, model_id)
            return obj
        if diag:
            errors.append(diag)
        if failure_kind in ("cooldown", "cooldown_503"):
            cooldown_hits += 1
            if failure_kind == "cooldown" and queue and "status=429" in (diag or ""):
                # Short jittered 429 burst guard before rotating immediately to next model tier
                jitter_sec = random.uniform(BURST_429_BACKOFF_MIN_SEC, BURST_429_BACKOFF_MAX_SEC)
                time.sleep(jitter_sec)
            if not promoted_fast and eff_tier != "vision" and cooldown_hits >= FAST_PROMOTION_FAILURE_THRESHOLD:
                reordered = _promote_fast_high_quota_models(queue)
                if reordered != queue:
                    _LOGGER.info(
                        "%s Promoting fast high-quota Gemini models after %d 429/503/timeout hit(s): %s",
                        diag_tag,
                        cooldown_hits,
                        reordered[:3],
                    )
                    queue = reordered
                promoted_fast = True

    summary = redact_api_key(" | ".join(errors[-6:]), clean_key)
    raise RuntimeError(
        f"{log_prefix} Gemini call failed across {len(candidate_ids)} model(s): {summary}"
    )
