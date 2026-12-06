"""Stdlib-only credential vault reader and CI secret masking utilities for Track-B.

Loads failover API credentials from CI environment variables and optional
Supabase ``public.track_b_vault`` REST rows, enforces mandatory ``::add-mask::``
stdout masking with immediate flush before any secret is used or returned, and
provides header/URL/secret scrubbing helpers for safe logging and exceptions.
"""

from __future__ import annotations

from dataclasses import dataclass
import inspect
import json
import os
import re
import sys
from typing import Any, Callable, Iterable, Literal, TextIO
import urllib.error
import urllib.parse
import urllib.request

VAULT_TIMEOUT_SEC = 15.0

_QUERY_KEY_RE = re.compile(r"([?&]key=)[^&\s\"']+", re.IGNORECASE)
_AUTH_BEARER_HEADER_RE = re.compile(
    r"(Authorization\s*:\s*Bearer\s+)[^\s\"',}]+", re.IGNORECASE
)
_AUTH_BEARER_QUOTED_RE = re.compile(
    r"(['\"]Authorization['\"]\s*:\s*['\"]Bearer\s+)[^'\"]+(['\"])", re.IGNORECASE
)
_GOOG_KEY_HEADER_RE = re.compile(
    r"(x-goog-api-key\s*:\s*)[^\s\"',}]+", re.IGNORECASE
)
_GOOG_KEY_QUOTED_RE = re.compile(
    r"(['\"]x-goog-api-key['\"]\s*:\s*['\"])[^'\"]+(['\"])", re.IGNORECASE
)
_SUPABASE_APIKEY_HEADER_RE = re.compile(
    r"(apikey\s*:\s*)[^\s\"',}]+", re.IGNORECASE
)
_SUPABASE_APIKEY_QUOTED_RE = re.compile(
    r"(['\"]apikey['\"]\s*:\s*['\"])[^'\"]+(['\"])", re.IGNORECASE
)


@dataclass(frozen=True)
class ProviderCredential:
    """Credential record for a Track-B LLM provider with redacted representation."""

    provider: Literal["gemini", "groq"]
    label: str
    api_key: str
    priority: int

    def __repr__(self) -> str:
        return (
            f"ProviderCredential(provider={self.provider!r}, "
            f"label={self.label!r}, api_key='<REDACTED>', "
            f"priority={self.priority!r})"
        )

    def __str__(self) -> str:
        return self.__repr__()


def emit_ci_mask(secret_value: str, stream: TextIO | None = None) -> None:
    """Write ``::add-mask::<secret>`` (raw and URL-encoded) and flush immediately."""
    if not isinstance(secret_value, str) or not secret_value or not secret_value.strip():
        return

    target = sys.stdout if stream is None else stream
    clean_secret = secret_value.replace("\r", "").replace("\n", "")
    if not clean_secret:
        return

    target.write(f"::add-mask::{clean_secret}\n")
    target.flush()

    encoded = urllib.parse.quote(clean_secret, safe="")
    if encoded and encoded != clean_secret:
        target.write(f"::add-mask::{encoded}\n")
        target.flush()


def scrub_text(text: str, secrets: Iterable[str] = ()) -> str:
    """Redact known raw/URL-encoded secrets, query ``?key=``, and auth headers."""
    if text is None:
        return ""
    scrubbed = text if isinstance(text, str) else str(text)

    variants: set[str] = set()
    for secret in secrets:
        if not isinstance(secret, str) or not secret or not secret.strip():
            continue
        variants.add(secret)
        quoted = urllib.parse.quote(secret, safe="")
        if quoted:
            variants.add(quoted)
        quoted_plus = urllib.parse.quote_plus(secret)
        if quoted_plus:
            variants.add(quoted_plus)

    # Replace longest variants first so partial substrings cannot leave fragments.
    for variant in sorted(variants, key=len, reverse=True):
        if variant in scrubbed:
            scrubbed = scrubbed.replace(variant, "[REDACTED]")

    scrubbed = _QUERY_KEY_RE.sub(r"\1[REDACTED]", scrubbed)
    scrubbed = _AUTH_BEARER_QUOTED_RE.sub(r"\1[REDACTED]\2", scrubbed)
    scrubbed = _AUTH_BEARER_HEADER_RE.sub(r"\1[REDACTED]", scrubbed)
    scrubbed = _GOOG_KEY_QUOTED_RE.sub(r"\1[REDACTED]\2", scrubbed)
    scrubbed = _GOOG_KEY_HEADER_RE.sub(r"\1[REDACTED]", scrubbed)
    scrubbed = _SUPABASE_APIKEY_QUOTED_RE.sub(r"\1[REDACTED]\2", scrubbed)
    scrubbed = _SUPABASE_APIKEY_HEADER_RE.sub(r"\1[REDACTED]", scrubbed)
    return scrubbed


def _mask_secret_once(
    secret: str, stream: TextIO | None, masked_secrets: set[str]
) -> None:
    if secret and secret not in masked_secrets:
        emit_ci_mask(secret, stream=stream)
        masked_secrets.add(secret)


def _open_vault_request(
    req: urllib.request.Request,
    http_opener: Any | None,
    timeout_sec: float = VAULT_TIMEOUT_SEC,
) -> Any:
    if http_opener is None:
        return urllib.request.urlopen(req, timeout=timeout_sec)

    open_fn: Callable[..., Any]
    if hasattr(http_opener, "open") and callable(http_opener.open):
        open_fn = http_opener.open
    elif callable(http_opener):
        open_fn = http_opener
    else:
        raise TypeError("http_opener must be a callable or expose .open(req, timeout=...)")

    try:
        params = inspect.signature(open_fn).parameters
        accepts_timeout = "timeout" in params or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        )
        positional_count = sum(
            1
            for p in params.values()
            if p.kind
            in (
                inspect.Parameter.POSITIONAL_ONLY,
                inspect.Parameter.POSITIONAL_OR_KEYWORD,
            )
        )
        has_varargs = any(
            p.kind == inspect.Parameter.VAR_POSITIONAL for p in params.values()
        )
    except (TypeError, ValueError):
        accepts_timeout = True
        positional_count = 2
        has_varargs = False

    if accepts_timeout:
        return open_fn(req, timeout=timeout_sec)
    if positional_count >= 2 or has_varargs:
        return open_fn(req, timeout_sec)
    return open_fn(req)


def _read_http_body(resp: Any) -> str:
    if hasattr(resp, "__enter__") and hasattr(resp, "__exit__"):
        with resp as ctx:
            raw = ctx.read()
    else:
        raw = resp.read()
    if isinstance(raw, (bytes, bytearray)):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


def _warn_vault_failure(message: str, secrets: Iterable[str]) -> None:
    safe_msg = scrub_text(message, secrets)
    sys.stderr.write(f"[track_b.vault_reader] WARNING: {safe_msg}\n")
    sys.stderr.flush()


def _fetch_vault_rows(
    supa_url: str,
    supa_key: str,
    *,
    http_opener: Any | None,
    known_secrets: set[str],
) -> list[dict[str, Any]]:
    endpoint = (
        f"{supa_url.rstrip('/')}/rest/v1/track_b_vault"
        "?select=provider,key_name,secret_value,priority,is_active"
        "&is_active=eq.true&order=priority.asc"
    )
    req = urllib.request.Request(
        endpoint,
        headers={
            "apikey": supa_key,
            "Authorization": f"Bearer {supa_key}",
            "Accept": "application/json",
        },
        method="GET",
    )
    try:
        resp = _open_vault_request(req, http_opener=http_opener, timeout_sec=VAULT_TIMEOUT_SEC)
        body = _read_http_body(resp)
        parsed = json.loads(body)
        if not isinstance(parsed, list):
            _warn_vault_failure(
                f"Unexpected vault REST response type {type(parsed).__name__}; ignoring vault rows.",
                known_secrets,
            )
            return []
        return [row for row in parsed if isinstance(row, dict)]
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            raw_err = exc.read()
            if isinstance(raw_err, (bytes, bytearray)):
                detail = raw_err.decode("utf-8", errors="replace")[:300]
        except Exception:
            detail = ""
        finally:
            try:
                exc.close()
            except Exception:
                pass
        if exc.code in (400, 404):
            _warn_vault_failure(
                f"track_b_vault unavailable (HTTP {exc.code}); falling back to env credentials.",
                known_secrets,
            )
        else:
            _warn_vault_failure(
                f"track_b_vault HTTP {exc.code}: {detail or exc.reason}",
                known_secrets,
            )
        return []
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, TypeError) as exc:
        _warn_vault_failure(
            f"track_b_vault query failed ({type(exc).__name__}: {exc}); continuing with env credentials.",
            known_secrets,
        )
        return []


def load_failover_credentials(
    allow_vault: bool = True,
    http_opener: Any | None = None,
    mask_stream: TextIO | None = None,
) -> list[ProviderCredential]:
    """Load, mask, deduplicate, and priority-order failover LLM credentials.

    Priority order guarantees Gemini primary -> Gemini secondary -> Groq backup.
    """
    masked_secrets: set[str] = set()
    known_secrets: set[str] = set()
    candidates: list[tuple[int, int, ProviderCredential]] = []

    env_specs: tuple[tuple[str, Literal["gemini", "groq"], str, int], ...] = (
        ("GEMINI_API_KEY", "gemini", "env_gemini_primary", 10),
        ("GEMINI_API_KEY_2", "gemini", "env_gemini_secondary", 20),
        ("GROQ_API_KEY", "groq", "env_groq_backup", 30),
    )

    for order_idx, (env_var, provider, label, priority) in enumerate(env_specs):
        raw_val = os.environ.get(env_var, "").strip()
        if not raw_val:
            continue
        known_secrets.add(raw_val)
        _mask_secret_once(raw_val, mask_stream, masked_secrets)
        cred = ProviderCredential(
            provider=provider,
            label=label,
            api_key=raw_val,
            priority=priority,
        )
        candidates.append((0, order_idx, cred))

    if allow_vault:
        supa_url = os.environ.get("SUPABASE_URL", "").strip()
        supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        if supa_url and supa_key:
            known_secrets.add(supa_key)
            _mask_secret_once(supa_key, mask_stream, masked_secrets)
            rows = _fetch_vault_rows(
                supa_url,
                supa_key,
                http_opener=http_opener,
                known_secrets=known_secrets,
            )
            for row_idx, row in enumerate(rows):
                if row.get("is_active") is False:
                    continue
                raw_provider = str(row.get("provider") or "").strip().lower()
                if raw_provider not in ("gemini", "groq"):
                    continue
                provider_lit: Literal["gemini", "groq"] = (
                    "gemini" if raw_provider == "gemini" else "groq"
                )
                secret_val = str(row.get("secret_value") or "").strip()
                if not secret_val:
                    continue
                known_secrets.add(secret_val)
                _mask_secret_once(secret_val, mask_stream, masked_secrets)

                raw_priority = row.get("priority")
                try:
                    priority_val = int(raw_priority) if raw_priority is not None else (
                        20 if provider_lit == "gemini" else 30
                    )
                except (TypeError, ValueError):
                    priority_val = 20 if provider_lit == "gemini" else 30

                key_name = str(row.get("key_name") or "").strip()
                label = key_name or f"vault_{provider_lit}_{row_idx + 1}"
                cred = ProviderCredential(
                    provider=provider_lit,
                    label=label,
                    api_key=secret_val,
                    priority=priority_val,
                )
                candidates.append((1, row_idx, cred))

    # Order: Gemini before Groq, then priority ascending, then env before vault.
    candidates.sort(
        key=lambda item: (
            0 if item[2].provider == "gemini" else 1,
            item[2].priority,
            item[0],
            item[1],
        )
    )

    ordered: list[ProviderCredential] = []
    seen_keys: set[str] = set()
    for _, _, cred in candidates:
        if cred.api_key in seen_keys:
            continue
        seen_keys.add(cred.api_key)
        ordered.append(cred)

    return ordered


__all__ = [
    "ProviderCredential",
    "VAULT_TIMEOUT_SEC",
    "emit_ci_mask",
    "load_failover_credentials",
    "scrub_text",
]
