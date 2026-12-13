"""Unified dynamic Gemini `ListModels` discovery, model-ID normalization, and 404-resilient caller.

Reused across all Python Gemini callers (`pitch_court`, `cloud_director`, `engine.critics`)
so hardcoded stale model IDs, `models/models/...` URL duplication, and unredacted key leaks
cannot happen.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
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
)

DEFAULT_FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-flash-latest",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
)

RETRYABLE_WATERFALL_HTTP_CODES: frozenset[int] = frozenset({404, 429, 500, 502, 503, 504})

_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)
_KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s\"'<>]+", re.IGNORECASE)
_VERSION_TOKEN_RE = re.compile(r"(?:^|[-_])(\d+)(?:\.(\d+))?(?=$|[-_])")

_CACHE_LOCK = threading.Lock()
_DISCOVERED_MODELS_CACHE: dict[str, tuple[str, ...]] = {}


def clear_model_cache() -> None:
    """Clear the process-lifetime in-memory `ListModels` cache (intended for unit tests)."""
    with _CACHE_LOCK:
        _DISCOVERED_MODELS_CACHE.clear()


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
        return (1, 9)
    return (0, 0)


def _rank_model_key(clean_id: str) -> tuple[int, int, int, int, int, int, str]:
    low = clean_id.lower()
    is_flash = "flash" in low
    is_lite = ("lite" in low) or ("8b" in low)
    is_pro = "pro" in low

    if is_flash and not is_lite:
        family_tier = 0
    elif is_flash and is_lite:
        family_tier = 1
    elif is_pro:
        family_tier = 2
    else:
        family_tier = 3

    major, minor = _extract_version_tuple(clean_id)

    if "exp" in low or "experimental" in low:
        stability_rank = 2
    elif "preview" in low:
        stability_rank = 1
    else:
        stability_rank = 0

    non_gemini = 0 if "gemini" in low else 1
    return (non_gemini, family_tier, stability_rank, -major, -minor, len(clean_id), low)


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
        if not clean_id or _is_excluded_model(clean_id):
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
        return [normalize_model_id(m) for m in DEFAULT_FALLBACK_GEMINI_MODELS]

    fp = _fingerprint_api_key(clean_key)
    if not force_refresh:
        with _CACHE_LOCK:
            cached = _DISCOVERED_MODELS_CACHE.get(fp)
            if cached:
                return list(cached)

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
        _LOGGER.info("Discovered %d Gemini generateContent model(s): %s", len(ranked), ranked)
        return ranked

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
    return [normalize_model_id(m) for m in DEFAULT_FALLBACK_GEMINI_MODELS]


def extract_json_object_from_gemini_response(parsed: dict[str, Any]) -> dict[str, Any]:
    """Extract and parse a JSON object from a Gemini `:generateContent` response payload."""
    candidates = parsed.get("candidates") or []
    if not candidates:
        raise ValueError(f"Empty Gemini candidates: {str(parsed)[:300]}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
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

    m = _FENCED_JSON_RE.search(raw_txt)
    if m:
        raw_txt = m.group(1).strip()

    try:
        obj = json.loads(raw_txt)
    except json.JSONDecodeError:
        start = raw_txt.find("{")
        end = raw_txt.rfind("}")
        if start == -1 or end <= start:
            raise
        obj = json.loads(raw_txt[start : end + 1])

    if not isinstance(obj, dict):
        raise ValueError(f"Expected JSON object from Gemini, got {type(obj).__name__}")
    return obj


def call_gemini_generate_content(
    *,
    api_key: str,
    parts: Sequence[dict[str, Any]],
    system_prompt: str = "",
    temperature: float = 0.2,
    timeout_sec: float = 90.0,
    models: Sequence[str] | None = None,
    response_mime_type: str | None = "application/json",
    response_validator: Callable[[dict[str, Any]], None] | None = None,
    log_prefix: str = "[gemini]",
) -> dict[str, Any]:
    """Execute a Gemini `:generateContent` JSON request with `ListModels` waterfall recovery."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        raise ValueError("GEMINI_API_KEY is required.")

    raw_candidates = (
        list(models)
        if models is not None
        else discover_gemini_models(clean_key, timeout_sec=min(30.0, float(timeout_sec)))
    )
    candidate_ids: list[str] = []
    seen: set[str] = set()
    for raw_m in raw_candidates:
        clean_id = normalize_model_id(raw_m)
        if clean_id and clean_id not in seen:
            seen.add(clean_id)
            candidate_ids.append(clean_id)

    if not candidate_ids:
        candidate_ids = list(DEFAULT_FALLBACK_GEMINI_MODELS)

    errors: list[str] = []
    diag_tag = log_prefix if "[gemini]" in log_prefix.lower() else f"[gemini] {log_prefix}".strip()
    for model_id in candidate_ids:
        url = build_generate_content_url(model_id, clean_key)
        redacted_url = redact_api_key(url, clean_key)
        use_json_mime = bool(response_mime_type)
        use_system_instruction = bool(system_prompt)

        for _attempt in range(3):
            gen_cfg: dict[str, Any] = {"temperature": temperature}
            if use_json_mime and response_mime_type:
                gen_cfg["responseMimeType"] = response_mime_type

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
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    parsed = json.loads(resp.read().decode("utf-8"))
                obj = extract_json_object_from_gemini_response(parsed)
                if response_validator is not None:
                    response_validator(obj)
                return obj
            except urllib.error.HTTPError as exc:
                diag = format_http_error_diagnostic(
                    model_id=model_id,
                    url=url,
                    exc=exc,
                    api_key=clean_key,
                )
                _LOGGER.warning("%s HTTP error: %s", diag_tag, diag)
                print(f"{diag_tag} HTTP error: {diag}", flush=True)

                if exc.code == 400:
                    if use_system_instruction and ("instruction" in diag.lower() or "developer" in diag.lower()):
                        use_system_instruction = False
                        continue
                    if use_json_mime:
                        use_json_mime = False
                        continue
                    if use_system_instruction:
                        use_system_instruction = False
                        continue

                errors.append(diag)
                break
            except (
                urllib.error.URLError,
                TimeoutError,
                OSError,
                json.JSONDecodeError,
                IndexError,
                ValueError,
            ) as exc:
                err_text = redact_api_key(str(exc), clean_key)
                diag = f"model={model_id} url={redacted_url} error={err_text}"
                _LOGGER.warning("%s Call error: %s", log_prefix, diag)
                print(f"{log_prefix} Call error: {diag}", flush=True)
                errors.append(diag)
                break

    summary = redact_api_key(" | ".join(errors[-6:]), clean_key)
    raise RuntimeError(
        f"{log_prefix} Gemini call failed across {len(candidate_ids)} model(s): {summary}"
    )
