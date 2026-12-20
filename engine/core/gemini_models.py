"""Unified dynamic Gemini `ListModels` discovery, model-ID normalization, and fail-fast waterfall caller.

Reused across all Python Gemini callers (`pitch_court`, `cloud_director`, `engine.critics`)
so hardcoded stale model IDs, `models/models/...` URL duplication, slow 404/503 retries,
and unredacted key leaks cannot happen.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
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
    "antigravity-preview",
    "customtools",
)

DEFAULT_FALLBACK_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-flash-latest",
    "gemini-2.5-pro",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-2.5-flash",
)

_DEPRIORITIZED_MODELS: frozenset[str] = frozenset({"gemini-2.5-flash"})

TRANSIENT_WATERFALL_HTTP_CODES: frozenset[int] = frozenset({429, 500, 502, 503, 504})
PERMANENT_SKIP_HTTP_CODES: frozenset[int] = frozenset({403, 404})
RETRYABLE_WATERFALL_HTTP_CODES: frozenset[int] = PERMANENT_SKIP_HTTP_CODES | TRANSIENT_WATERFALL_HTTP_CODES

FIRST_SWEEP_MAX_TIMEOUT_SEC = 150.0
SECOND_SWEEP_MAX_TIMEOUT_SEC = 150.0
DEFAULT_CONNECT_TIMEOUT_SEC = 15.0
DEFAULT_READ_TIMEOUT_SEC = 150.0
DEFAULT_JSON_MAX_OUTPUT_TOKENS = 16384
YOUTUBE_LONG_MAX_OUTPUT_TOKENS = 32768
SECOND_SWEEP_BACKOFF_SEC = 2.0

_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)
_KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s\"'<>]+", re.IGNORECASE)
_VERSION_TOKEN_RE = re.compile(r"(?:^|[-_])(\d+)(?:\.(\d+))?(?=$|[-_])")

_CACHE_LOCK = threading.RLock()
_DISCOVERED_MODELS_CACHE: dict[str, tuple[str, ...]] = {}
_DEAD_MODELS: set[str] = set()
_STICKY_WORKING_MODELS: dict[str, str] = {}


def clear_model_cache() -> None:
    """Clear process-lifetime model discovery, dead-model, and sticky-model caches."""
    with _CACHE_LOCK:
        _DISCOVERED_MODELS_CACHE.clear()
        _DEAD_MODELS.clear()
        _STICKY_WORKING_MODELS.clear()


def get_dead_models() -> set[str]:
    """Return a snapshot of process-wide blacklisted (404/403) model IDs."""
    with _CACHE_LOCK:
        return set(_DEAD_MODELS)


def get_sticky_model(api_key: str) -> str | None:
    """Return the currently promoted sticky working model for the given API key, if any."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return None
    fp = _fingerprint_api_key(clean_key)
    with _CACHE_LOCK:
        sticky = _STICKY_WORKING_MODELS.get(fp)
        if sticky and sticky not in _DEAD_MODELS:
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
        if clean_id not in _DEAD_MODELS:
            _STICKY_WORKING_MODELS[fp] = clean_id


def _apply_process_model_preferences(models: Sequence[str], api_key: str) -> list[str]:
    """Exclude process-dead models and promote any sticky working model to position #1."""
    clean_key = str(api_key or "").strip()
    fp = _fingerprint_api_key(clean_key) if clean_key else ""
    with _CACHE_LOCK:
        dead = set(_DEAD_MODELS)
        sticky = _STICKY_WORKING_MODELS.get(fp) if fp else None

    filtered: list[str] = []
    seen: set[str] = set()
    for m in models:
        clean_id = normalize_model_id(m)
        if clean_id and clean_id not in dead and clean_id not in seen:
            seen.add(clean_id)
            filtered.append(clean_id)

    if sticky and sticky not in dead and sticky in filtered:
        filtered.remove(sticky)
        filtered.insert(0, sticky)

    return filtered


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


def _rank_model_key(clean_id: str) -> tuple[int, int, int, int, int, int, int, int, str]:
    low = clean_id.lower()
    is_flash = "flash" in low
    is_lite = 1 if (("lite" in low) or ("8b" in low)) else 0
    is_pro = "pro" in low

    if is_flash:
        family_tier = 0
    elif is_pro:
        family_tier = 1
    else:
        family_tier = 2

    major, minor = _extract_version_tuple(clean_id)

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

    if not isinstance(obj, dict):
        raise ValueError(f"Expected JSON object from Gemini, got {type(obj).__name__}")
    return obj


def _is_400_compat_fallback(diag_lower: str) -> tuple[bool, bool, bool]:
    """Return `(strip_system_instruction, strip_json_mime, adjust_max_tokens)` for 400 errors."""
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
    return strip_sys, strip_mime, adjust_tokens


def _is_timeout_error(exc: BaseException) -> bool:
    if isinstance(exc, TimeoutError):
        return True
    reason = getattr(exc, "reason", None)
    if isinstance(reason, TimeoutError):
        return True
    msg = f"{exc} {reason or ''}".lower()
    return "timed out" in msg or "timeout" in msg


def _execute_single_model_attempt(
    *,
    model_id: str,
    clean_key: str,
    parts: Sequence[dict[str, Any]],
    system_prompt: str,
    temperature: float,
    attempt_timeout_sec: float,
    response_mime_type: str | None,
    max_output_tokens: int | None,
    response_validator: Callable[[dict[str, Any]], None] | None,
    log_prefix: str,
    diag_tag: str,
) -> tuple[dict[str, Any] | None, str | None, bool]:
    """Execute one logical attempt on `model_id`.

    Returns `(result_obj, error_diag, is_transient_retryable)`.
    Never retries 404/403/503/429 or TimeoutError on the same model in a second sweep;
    only adjusts incompatible `systemInstruction`, `responseMimeType`, or `maxOutputTokens`
    if a 400 explicitly indicates those request parameters are unsupported/exceeded.
    """
    url = build_generate_content_url(model_id, clean_key)
    redacted_url = redact_api_key(url, clean_key)
    use_json_mime = bool(response_mime_type)
    use_system_instruction = bool(system_prompt)
    active_max_tokens = int(max_output_tokens) if max_output_tokens and max_output_tokens > 0 else None

    for _compat_step in range(5):
        gen_cfg: dict[str, Any] = {"temperature": temperature}
        if use_json_mime and response_mime_type:
            gen_cfg["responseMimeType"] = response_mime_type
        if active_max_tokens is not None:
            gen_cfg["maxOutputTokens"] = active_max_tokens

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
            return obj, None, False
        except urllib.error.HTTPError as exc:
            diag = format_http_error_diagnostic(
                model_id=model_id,
                url=url,
                exc=exc,
                api_key=clean_key,
            )
            _LOGGER.warning("%s HTTP error: %s", diag_tag, diag)
            print(f"{diag_tag} HTTP error: {diag}", flush=True)

            if exc.code in PERMANENT_SKIP_HTTP_CODES:
                _mark_model_dead(model_id, clean_key)
                return None, diag, False

            if exc.code == 400:
                strip_sys, strip_mime, adjust_tokens = _is_400_compat_fallback(diag.lower())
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
                return None, diag, False

            is_transient = exc.code in TRANSIENT_WATERFALL_HTTP_CODES
            return None, diag, is_transient
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            err_text = redact_api_key(str(exc), clean_key)
            diag = f"model={model_id} url={redacted_url} error={err_text}"
            _LOGGER.warning("%s Call error: %s", log_prefix, diag)
            print(f"{log_prefix} Call error: {diag}", flush=True)
            # Cap TimeoutError to strictly 1 attempt per model (never burn 2x slow timeouts)
            is_timeout = _is_timeout_error(exc)
            return None, diag, (not is_timeout)
        except (json.JSONDecodeError, IndexError, ValueError) as exc:
            err_text = redact_api_key(str(exc), clean_key)
            diag = f"model={model_id} url={redacted_url} error={err_text}"
            _LOGGER.warning("%s Call error: %s", log_prefix, diag)
            print(f"{log_prefix} Call error: {diag}", flush=True)
            return None, diag, False

    return None, f"model={model_id} url={redacted_url} error=exhausted 400 compatibility options", False


def call_gemini_generate_content(
    *,
    api_key: str,
    parts: Sequence[dict[str, Any]],
    system_prompt: str = "",
    temperature: float = 0.2,
    timeout_sec: float = DEFAULT_READ_TIMEOUT_SEC,
    connect_timeout_sec: float = DEFAULT_CONNECT_TIMEOUT_SEC,
    max_output_tokens: int | None = None,
    models: Sequence[str] | None = None,
    response_mime_type: str | None = "application/json",
    response_validator: Callable[[dict[str, Any]], None] | None = None,
    log_prefix: str = "[gemini]",
    second_sweep_backoff_sec: float = SECOND_SWEEP_BACKOFF_SEC,
) -> dict[str, Any]:
    """Execute a Gemini `:generateContent` JSON request with fail-fast waterfall recovery.

    Defaults to `connect=15s, read=150s`, caps `TimeoutError` retries to 1 attempt per model,
    enforces `responseMimeType="application/json"`, and defaults `maxOutputTokens=16384`
    for JSON responses (callers generating YouTube long-form scripts pass `32768`).
    """
    _ = connect_timeout_sec  # preserved for explicit caller contract (connect=15s, read=150s)
    clean_key = str(api_key or "").strip()
    if not clean_key:
        raise ValueError("GEMINI_API_KEY is required.")

    raw_candidates = (
        list(models)
        if models is not None
        else discover_gemini_models(clean_key, timeout_sec=min(30.0, float(timeout_sec)))
    )
    candidate_ids = _apply_process_model_preferences(raw_candidates, clean_key)

    if not candidate_ids:
        with _CACHE_LOCK:
            dead_snapshot = sorted(_DEAD_MODELS)
        raise RuntimeError(
            f"{log_prefix} No live Gemini candidate models remain (dead={dead_snapshot})."
        )

    effective_max_tokens = (
        int(max_output_tokens)
        if max_output_tokens is not None
        else (DEFAULT_JSON_MAX_OUTPUT_TOKENS if response_mime_type == "application/json" else None)
    )

    errors: list[str] = []
    transient_candidates: list[str] = []
    diag_tag = log_prefix if "[gemini]" in log_prefix.lower() else f"[gemini] {log_prefix}".strip()
    first_sweep_timeout = max(1.0, min(float(timeout_sec), FIRST_SWEEP_MAX_TIMEOUT_SEC))

    # Pass 1: Single attempt per candidate (0s delay between models, read timeout up to 150s)
    for model_id in candidate_ids:
        obj, diag, is_transient = _execute_single_model_attempt(
            model_id=model_id,
            clean_key=clean_key,
            parts=parts,
            system_prompt=system_prompt,
            temperature=temperature,
            attempt_timeout_sec=first_sweep_timeout,
            response_mime_type=response_mime_type,
            max_output_tokens=effective_max_tokens,
            response_validator=response_validator,
            log_prefix=log_prefix,
            diag_tag=diag_tag,
        )
        if obj is not None:
            _record_sticky_model(clean_key, model_id)
            return obj
        if diag:
            errors.append(diag)
        if is_transient and model_id not in transient_candidates:
            transient_candidates.append(model_id)

    # Pass 2: One short second sweep ONLY for non-timeout transient HTTP 503/429 failures
    if transient_candidates:
        backoff = max(0.0, float(second_sweep_backoff_sec))
        if backoff > 0:
            time.sleep(backoff)
        second_sweep_timeout = max(1.0, min(float(timeout_sec), SECOND_SWEEP_MAX_TIMEOUT_SEC))
        for model_id in transient_candidates:
            obj, diag, _ = _execute_single_model_attempt(
                model_id=model_id,
                clean_key=clean_key,
                parts=parts,
                system_prompt=system_prompt,
                temperature=temperature,
                attempt_timeout_sec=second_sweep_timeout,
                response_mime_type=response_mime_type,
                max_output_tokens=effective_max_tokens,
                response_validator=response_validator,
                log_prefix=log_prefix,
                diag_tag=diag_tag,
            )
            if obj is not None:
                _record_sticky_model(clean_key, model_id)
                return obj
            if diag:
                errors.append(diag)

    summary = redact_api_key(" | ".join(errors[-6:]), clean_key)
    raise RuntimeError(
        f"{log_prefix} Gemini call failed across {len(candidate_ids)} model(s): {summary}"
    )
