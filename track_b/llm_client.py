"""Deterministic multi-provider failover LLM client for Track-B (stdlib HTTP + Pydantic v2).

Implements automatic credential & model waterfall failover
(GH Gemini -> Vault Gemini #2 -> Vault Groq), mandatory per-credential pacing,
bounded exponential backoff, call/token circuit breakers, strict Pydantic v2
validation with bounded schema auto-repair, and secret-scrubbed error reporting.
"""

from __future__ import annotations

from collections.abc import Iterable as AbcIterable, Mapping, Sequence as AbcSequence
import http.client
import inspect
import json
import logging
import math
import os
import random
import re
import time
import types
from typing import Annotated, Any, Callable, Iterable, Literal, Sequence, TypeVar, Union, get_args, get_origin
import urllib.error
import urllib.request

from pydantic import AliasChoices, AliasPath, BaseModel, ValidationError

from track_b.vault_reader import ProviderCredential, scrub_text

_LOGGER = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash-lite",
)
GROQ_MODELS: tuple[str, ...] = (
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
)
GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions"

DEFAULT_LLM_TIMEOUT_SEC: float = 180.0
DEFAULT_BACKOFF_SCHEDULE: tuple[float, ...] = (2.0, 5.0)
DEFAULT_MAX_ATTEMPTS_PER_MODEL: int = 3
DEFAULT_MAX_BACKOFF_SEC: float = 30.0

_TRANSIENT_HTTP_CODES = frozenset({429, 500, 502, 503, 504})
_AUTH_HTTP_CODES = frozenset({401, 403})
_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)


class LLMClientError(Exception):
    """Base error for TrackBLLMClient with automatic secret/header scrubbing."""

    def __init__(self, message: str, *, secrets: Iterable[str] = ()) -> None:
        super().__init__(scrub_text(message, secrets))


class RateLimitExhaustedError(LLMClientError):
    """Raised when all provider credentials and model waterfalls are exhausted."""


class SchemaRepairExhaustedError(LLMClientError):
    """Raised when structured output fails validation past max_schema_repairs."""


class CircuitBreakerTrippedError(LLMClientError):
    """Raised immediately when per-run call count or token budget is exceeded."""


class _HTTPStatusError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _default_sleep(seconds: float) -> None:
    time.sleep(seconds)


def _default_clock() -> float:
    return time.monotonic()


def _default_jitter(base_delay_sec: float) -> float:
    if base_delay_sec <= 0.0:
        return 0.0
    return random.uniform(0.0, min(0.5, base_delay_sec * 0.2))


def _resolve_llm_timeout_sec(explicit_timeout: float | None = None) -> float:
    if explicit_timeout is not None:
        val = float(explicit_timeout)
        return val if (math.isfinite(val) and val > 0.0) else DEFAULT_LLM_TIMEOUT_SEC
    raw = os.getenv("TRACK_B_LLM_TIMEOUT_SEC", "").strip()
    if raw:
        try:
            env_val = float(raw)
            if math.isfinite(env_val) and env_val > 0.0:
                return env_val
        except ValueError:
            pass
        _LOGGER.warning(
            "Ignoring invalid TRACK_B_LLM_TIMEOUT_SEC=%r; using %.1fs",
            raw,
            DEFAULT_LLM_TIMEOUT_SEC,
        )
    return DEFAULT_LLM_TIMEOUT_SEC


def _models_for_provider(provider: str) -> tuple[str, ...]:
    if provider == "gemini":
        return GEMINI_MODELS
    if provider == "groq":
        return GROQ_MODELS
    raise ValueError(f"Unsupported LLM provider: {provider!r}")


def _strip_markdown_fences(raw_text: str) -> str:
    stripped = (raw_text or "").strip()
    if not stripped:
        return ""
    if stripped.startswith("```"):
        match = _FENCED_JSON_RE.search(stripped)
        if match:
            return match.group(1).strip()
        cleaned = re.sub(r"^```(?:json)?\s*", "", stripped, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
        return cleaned.strip()
    if not stripped.startswith("{"):
        match = _FENCED_JSON_RE.search(stripped)
        if match:
            return match.group(1).strip()
        fence_idx = stripped.find("```")
        if fence_idx != -1:
            after_fence = stripped[fence_idx:]
            cleaned = re.sub(r"^```(?:json)?\s*", "", after_fence, flags=re.IGNORECASE)
            cleaned = re.sub(r"\s*```$", "", cleaned)
            return cleaned.strip()
    return stripped


def _extract_json_object_with_decoder(candidate: str) -> dict[str, Any] | None:
    decoder = json.JSONDecoder()
    search_from = 0
    while True:
        idx = candidate.find("{", search_from)
        if idx == -1:
            return None
        try:
            obj, _end_idx = decoder.raw_decode(candidate, idx)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
        search_from = idx + 1


def _parse_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = _strip_markdown_fences(raw_text)
    if not cleaned:
        raise ValueError("LLM returned empty response instead of JSON object")

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        candidates: list[str] = []
        for match in _FENCED_JSON_RE.finditer(raw_text or ""):
            inner = match.group(1).strip()
            if inner:
                candidates.append(inner)
        candidates.append(cleaned)
        if raw_text and raw_text.strip() != cleaned:
            candidates.append(raw_text.strip())

        parsed = None
        for cand in candidates:
            extracted = _extract_json_object_with_decoder(cand)
            if extracted is not None:
                parsed = extracted
                break
        if parsed is None:
            raise

    if not isinstance(parsed, dict):
        raise ValueError(f"Expected JSON object, got {type(parsed).__name__}")
    return parsed


def _format_validation_errors(exc: ValidationError, max_items: int = 8) -> str:
    lines: list[str] = []
    for err in exc.errors()[:max_items]:
        loc = ".".join(str(part) for part in err.get("loc", ())) or "<root>"
        msg = str(err.get("msg") or "validation error")
        err_type = str(err.get("type") or "")
        suffix = f" [{err_type}]" if err_type else ""
        lines.append(f"- {loc}: {msg}{suffix}")
    total = len(exc.errors())
    if total > max_items:
        lines.append(f"- ... ({total - max_items} additional error(s) omitted)")
    summary = "\n".join(lines)
    literal_detail = str(exc).strip()
    if len(literal_detail) > 2000:
        literal_detail = literal_detail[:2000] + "\n...[truncated]"
    if literal_detail and literal_detail != summary:
        return f"{summary}\n\nLiteral Pydantic ValidationError:\n{literal_detail}" if summary else literal_detail
    return summary or literal_detail


def _unwrap_annotated(annotation: Any) -> Any:
    while get_origin(annotation) is Annotated:
        args = get_args(annotation)
        if not args:
            break
        annotation = args[0]
    return annotation


def _is_concrete_basemodel(tp: Any) -> bool:
    return isinstance(tp, type) and issubclass(tp, BaseModel)


def _collect_model_field_map(model_cls: type[BaseModel]) -> tuple[set[str], dict[str, Any]]:
    allowed: set[str] = set()
    key_to_field: dict[str, Any] = {}
    for field_name, field_info in model_cls.model_fields.items():
        allowed.add(field_name)
        key_to_field[field_name] = field_info
        if field_info.alias:
            allowed.add(field_info.alias)
            key_to_field[field_info.alias] = field_info
        val_alias = field_info.validation_alias
        if isinstance(val_alias, str):
            allowed.add(val_alias)
            key_to_field[val_alias] = field_info
        elif isinstance(val_alias, AliasPath) and val_alias.path:
            head = val_alias.path[0]
            if isinstance(head, str):
                allowed.add(head)
                key_to_field[head] = field_info
        elif isinstance(val_alias, AliasChoices):
            for choice in val_alias.choices:
                if isinstance(choice, str):
                    allowed.add(choice)
                    key_to_field[choice] = field_info
                elif isinstance(choice, AliasPath) and choice.path:
                    head = choice.path[0]
                    if isinstance(head, str):
                        allowed.add(head)
                        key_to_field[head] = field_info
    return allowed, key_to_field


def _discover_before_validator_aliases(
    payload: dict[str, Any],
    model_cls: type[BaseModel],
    allowed: set[str],
    key_to_field: dict[str, Any],
) -> tuple[set[str], dict[str, Any]]:
    """Detect keys consumed by @model_validator(mode='before') without stripping them."""
    extra_allowed = set(allowed)
    extra_field_map = dict(key_to_field)

    decorators = getattr(model_cls, "__pydantic_decorators__", None)
    model_validators = getattr(decorators, "model_validators", None) or {}
    for dec in model_validators.values():
        if getattr(getattr(dec, "info", None), "mode", None) != "before":
            continue
        func = getattr(dec, "func", None)
        if not callable(func):
            continue
        try:
            if len(inspect.signature(func).parameters) != 1:
                continue
            candidate = func(dict(payload))
        except Exception:
            continue
        if not isinstance(candidate, dict):
            continue
        consumed = set(payload.keys()) - set(candidate.keys())
        if not consumed:
            continue
        for alias_key in consumed:
            extra_allowed.add(alias_key)
            for field_name, field_info in model_cls.model_fields.items():
                if field_name in candidate and candidate.get(field_name) == payload.get(alias_key):
                    extra_field_map[alias_key] = field_info
                    break
    return extra_allowed, extra_field_map


def _pick_union_model_branch(
    value: dict[str, Any], branches: list[type[BaseModel]]
) -> type[BaseModel]:
    best_model = branches[0]
    best_score = (-1, -1, -10**6)
    for model_branch in branches:
        allowed, _ = _collect_model_field_map(model_branch)
        literal_matches = 0
        for field_name, field_info in model_branch.model_fields.items():
            ann = _unwrap_annotated(field_info.annotation)
            if get_origin(ann) is Literal and field_name in value:
                if value[field_name] in get_args(ann):
                    literal_matches += 1
        overlap = len(set(value.keys()) & allowed)
        unknown_count = len(set(value.keys()) - allowed)
        score = (literal_matches, overlap, -unknown_count)
        if score > best_score:
            best_score = score
            best_model = model_branch
    return best_model


def _annotation_contains_model(annotation: Any) -> bool:
    ann = _unwrap_annotated(annotation)
    if _is_concrete_basemodel(ann):
        return True
    origin = get_origin(ann)
    if origin is None:
        return False
    return any(_annotation_contains_model(arg) for arg in get_args(ann) if arg is not Ellipsis)


def _sanitize_value_for_type(
    value: Any,
    annotation: Any,
    stripped_paths: list[str],
    path: str,
) -> Any:
    ann = _unwrap_annotated(annotation)
    if ann is Any or ann is None or ann is type(None):
        return value

    if _is_concrete_basemodel(ann):
        if isinstance(value, dict):
            return _prune_model_dict(value, ann, stripped_paths, path)
        return value

    origin = get_origin(ann)
    args = get_args(ann)

    if origin in (Union, types.UnionType):
        if value is None:
            return None
        non_none = [_unwrap_annotated(arg) for arg in args if arg is not type(None)]
        if len(non_none) == 1:
            return _sanitize_value_for_type(value, non_none[0], stripped_paths, path)
        if isinstance(value, dict):
            model_branches = [b for b in non_none if _is_concrete_basemodel(b)]
            has_freeform_dict = any(
                b is dict or get_origin(b) in (dict, Mapping) or b is Any
                for b in non_none
            )
            if model_branches and not has_freeform_dict:
                chosen = _pick_union_model_branch(value, model_branches)
                return _prune_model_dict(value, chosen, stripped_paths, path)
            return value
        if isinstance(value, list):
            list_branches = [
                b for b in non_none if get_origin(b) in (list, tuple, set, frozenset, Sequence, AbcSequence, Iterable, AbcIterable)
            ]
            if len(list_branches) == 1:
                return _sanitize_value_for_type(value, list_branches[0], stripped_paths, path)
        return value

    if origin is tuple:
        if isinstance(value, (list, tuple)) and args:
            if len(args) == 2 and args[1] is Ellipsis:
                sanitized_items = [
                    _sanitize_value_for_type(item, args[0], stripped_paths, f"{path}[{idx}]")
                    for idx, item in enumerate(value)
                ]
                return tuple(sanitized_items) if isinstance(value, tuple) else sanitized_items
            sanitized_items = [
                _sanitize_value_for_type(
                    item,
                    args[idx] if idx < len(args) else Any,
                    stripped_paths,
                    f"{path}[{idx}]",
                )
                for idx, item in enumerate(value)
            ]
            return tuple(sanitized_items) if isinstance(value, tuple) else sanitized_items
        return value

    if origin in (list, set, frozenset, Sequence, AbcSequence, Iterable, AbcIterable):
        if isinstance(value, list) and args:
            elem_type = args[0]
            if not _annotation_contains_model(elem_type):
                return value
            return [
                _sanitize_value_for_type(item, elem_type, stripped_paths, f"{path}[{idx}]")
                for idx, item in enumerate(value)
            ]
        return value

    if origin in (dict, Mapping) or ann is dict:
        # CRITICAL SAFEGUARD: Never strip keys inside freeform dict / dict[str, Any] fields.
        if isinstance(value, dict) and len(args) >= 2 and _annotation_contains_model(args[1]):
            val_type = args[1]
            return {
                k: _sanitize_value_for_type(v, val_type, stripped_paths, f"{path}.{k}")
                for k, v in value.items()
            }
        return value

    return value


def _prune_model_dict(
    payload: dict[str, Any],
    model_cls: type[BaseModel],
    stripped_paths: list[str],
    path: str,
) -> dict[str, Any]:
    working = dict(payload)
    base_allowed, base_field_map = _collect_model_field_map(model_cls)
    allowed_keys, key_to_field = _discover_before_validator_aliases(
        working, model_cls, base_allowed, base_field_map
    )

    if model_cls.model_config.get("extra") == "forbid":
        for key in list(working.keys()):
            if key not in allowed_keys:
                working.pop(key)
                stripped_paths.append(f"{path}.{key}" if path else key)

    for key, val in list(working.items()):
        field_info = key_to_field.get(key)
        if field_info is not None:
            child_path = f"{path}.{key}" if path else key
            working[key] = _sanitize_value_for_type(
                val, field_info.annotation, stripped_paths, child_path
            )
    return working


def _prune_unknown_llm_keys_with_report(
    payload: Any, model_cls: type[BaseModel]
) -> tuple[Any, list[str]]:
    if not isinstance(payload, dict) or not _is_concrete_basemodel(model_cls):
        return payload, []
    stripped_paths: list[str] = []
    sanitized = _prune_model_dict(payload, model_cls, stripped_paths, "")
    return sanitized, stripped_paths


def _prune_unknown_llm_keys(payload: Any, model_cls: type[BaseModel]) -> Any:
    """Recursively prune unknown extra keys from LLM dicts for strict BaseModel validation."""
    sanitized, stripped = _prune_unknown_llm_keys_with_report(payload, model_cls)
    if stripped:
        _LOGGER.warning(
            "Pruned %d unknown LLM key(s) before %s validation: %s",
            len(stripped),
            model_cls.__name__,
            ", ".join(stripped),
        )
    return sanitized


class TrackBLLMClient:
    """Multi-provider JSON-structured LLM client with failover and strict Pydantic validation."""

    def __init__(
        self,
        credentials: Sequence[ProviderCredential],
        *,
        min_interval_sec: float = 6.0,
        backoff_schedule: tuple[float, ...] = DEFAULT_BACKOFF_SCHEDULE,
        max_attempts_per_model: int = DEFAULT_MAX_ATTEMPTS_PER_MODEL,
        max_backoff_sec: float = DEFAULT_MAX_BACKOFF_SEC,
        max_total_calls: int = 80,
        max_token_budget: int = 600_000,
        request_timeout_sec: float | None = None,
        sleep_fn: Callable[[float], None] | None = None,
        clock_fn: Callable[[], float] | None = None,
        jitter_fn: Callable[[float], float] | None = None,
        transport_fn: Callable[..., Any] | None = None,
    ) -> None:
        self.credentials: list[ProviderCredential] = list(credentials)
        self.min_interval_sec = float(min_interval_sec)
        self.backoff_schedule = tuple(float(s) for s in backoff_schedule)
        self.max_attempts_per_model = max(1, int(max_attempts_per_model))
        self.max_backoff_sec = max(0.0, float(max_backoff_sec))
        self.max_total_calls = int(max_total_calls)
        self.max_token_budget = int(max_token_budget)
        self.request_timeout_sec = _resolve_llm_timeout_sec(request_timeout_sec)
        self._sleep_fn = sleep_fn if sleep_fn is not None else _default_sleep
        self._clock_fn = clock_fn if clock_fn is not None else _default_clock
        self._jitter_fn = jitter_fn if jitter_fn is not None else _default_jitter
        self._transport_fn = transport_fn

        self.calls_made: int = 0
        self.failovers_triggered: int = 0
        self.repairs_used: int = 0
        self.estimated_tokens: int = 0
        self.last_provider: str | None = None
        self.last_model: str | None = None
        self.last_credential_label: str | None = None

        self._last_call_ts_by_cred: dict[int, float] = {}
        self._disabled_cred_indices: set[int] = set()
        self._secret_values: tuple[str, ...] = tuple(
            cred.api_key for cred in self.credentials if cred.api_key
        )

    def __repr__(self) -> str:
        return (
            f"TrackBLLMClient(credentials={len(self.credentials)}, "
            f"calls_made={self.calls_made}, estimated_tokens={self.estimated_tokens})"
        )

    def get_telemetry(self) -> dict[str, Any]:
        """Return secret-free execution counters for logging and manifests."""
        return {
            "calls_made": self.calls_made,
            "failovers_triggered": self.failovers_triggered,
            "repairs_used": self.repairs_used,
            "estimated_tokens": self.estimated_tokens,
            "last_provider": self.last_provider,
            "last_model": self.last_model,
            "last_credential_label": self.last_credential_label,
        }

    def _scrub(self, text: str) -> str:
        return scrub_text(text, self._secret_values)

    def _check_circuit_breakers(self, prompt_tokens_est: int) -> None:
        if self.calls_made >= self.max_total_calls:
            raise CircuitBreakerTrippedError(
                f"Circuit breaker tripped: total_calls ({self.calls_made}) "
                f"reached max_total_calls ({self.max_total_calls}).",
                secrets=self._secret_values,
            )
        if self.estimated_tokens >= self.max_token_budget or (
            self.estimated_tokens + prompt_tokens_est > self.max_token_budget
        ):
            raise CircuitBreakerTrippedError(
                f"Circuit breaker tripped: estimated_tokens ({self.estimated_tokens}, "
                f"upcoming ~{prompt_tokens_est}) exceeds max_token_budget ({self.max_token_budget}).",
                secrets=self._secret_values,
            )

    def _enforce_pacing(self, cred_idx: int, backoff_credited_sec: float = 0.0) -> None:
        if self.min_interval_sec <= 0.0 or cred_idx not in self._last_call_ts_by_cred:
            return
        elapsed = max(0.0, self._clock_fn() - self._last_call_ts_by_cred[cred_idx])
        effective_elapsed = max(elapsed, backoff_credited_sec)
        wait_sec = self.min_interval_sec - effective_elapsed
        if wait_sec > 0.0:
            self._sleep_fn(wait_sec)

    def _build_request(
        self,
        cred: ProviderCredential,
        model_name: str,
        system_prompt: str,
        user_prompt: str,
    ) -> urllib.request.Request:
        if cred.provider == "gemini":
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model_name}:generateContent"
            )
            payload = {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                "generationConfig": {
                    "temperature": 0.4,
                    "responseMimeType": "application/json",
                },
            }
            headers = {
                "Content-Type": "application/json; charset=utf-8",
                "User-Agent": "TrackB-MediaCompiler/1.2",
                "x-goog-api-key": cred.api_key,
            }
        elif cred.provider == "groq":
            url = GROQ_CHAT_COMPLETIONS_URL
            payload = {
                "model": model_name,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.4,
                "response_format": {"type": "json_object"},
            }
            headers = {
                "Content-Type": "application/json; charset=utf-8",
                "User-Agent": "TrackB-MediaCompiler/1.2",
                "Authorization": f"Bearer {cred.api_key}",
            }
        else:
            raise LLMClientError(
                f"Unsupported provider {cred.provider!r}",
                secrets=self._secret_values,
            )

        encoded_body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        return urllib.request.Request(
            url,
            data=encoded_body,
            headers=headers,
            method="POST",
        )

    def _invoke_transport(self, req: urllib.request.Request) -> tuple[int, str]:
        if self._transport_fn is None:
            try:
                with urllib.request.urlopen(req, timeout=self.request_timeout_sec) as resp:
                    status = int(getattr(resp, "status", None) or resp.getcode() or 200)
                    raw_bytes = resp.read()
                    body = (
                        raw_bytes.decode("utf-8", errors="replace")
                        if isinstance(raw_bytes, (bytes, bytearray))
                        else str(raw_bytes)
                    )
                    return status, body
            except urllib.error.HTTPError as exc:
                err_body = ""
                try:
                    raw_err = exc.read()
                    if isinstance(raw_err, (bytes, bytearray)):
                        err_body = raw_err.decode("utf-8", errors="replace")[:500]
                except Exception:
                    err_body = ""
                finally:
                    try:
                        exc.close()
                    except Exception:
                        pass
                raise _HTTPStatusError(
                    int(exc.code),
                    self._scrub(f"HTTP {exc.code}: {err_body or exc.reason}"),
                ) from exc

        try:
            sig = inspect.signature(self._transport_fn)
            params = sig.parameters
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

        try:
            if accepts_timeout or positional_count >= 2 or has_varargs:
                result = self._transport_fn(req, self.request_timeout_sec)
            else:
                result = self._transport_fn(req)
        except urllib.error.HTTPError as exc:
            err_body = ""
            try:
                raw_err = exc.read()
                if isinstance(raw_err, (bytes, bytearray)):
                    err_body = raw_err.decode("utf-8", errors="replace")[:500]
            except Exception:
                err_body = ""
            finally:
                try:
                    exc.close()
                except Exception:
                    pass
            raise _HTTPStatusError(
                int(exc.code),
                self._scrub(f"HTTP {exc.code}: {err_body or exc.reason}"),
            ) from exc

        if isinstance(result, tuple) and len(result) == 3:
            status_raw, _headers, body_raw = result
            status = int(status_raw)
            body = (
                body_raw.decode("utf-8", errors="replace")
                if isinstance(body_raw, (bytes, bytearray))
                else str(body_raw)
            )
            if status >= 400:
                raise _HTTPStatusError(
                    status, self._scrub(f"HTTP {status}: {body[:500]}")
                )
            return status, body

        if isinstance(result, (str, bytes, bytearray)):
            body = (
                result.decode("utf-8", errors="replace")
                if isinstance(result, (bytes, bytearray))
                else result
            )
            return 200, body

        if hasattr(result, "read") and callable(result.read):
            status = int(getattr(result, "status", None) or 200)
            raw_data = result.read()
            body = (
                raw_data.decode("utf-8", errors="replace")
                if isinstance(raw_data, (bytes, bytearray))
                else str(raw_data)
            )
            if status >= 400:
                raise _HTTPStatusError(
                    status, self._scrub(f"HTTP {status}: {body[:500]}")
                )
            return status, body

        raise LLMClientError(
            f"Unsupported transport return type: {type(result).__name__}",
            secrets=self._secret_values,
        )

    def _extract_provider_content(
        self,
        provider: str,
        raw_response_body: str,
        prompt_chars: int,
    ) -> tuple[str, int]:
        parsed = json.loads(raw_response_body)
        if not isinstance(parsed, dict):
            raise ValueError(
                f"Expected JSON object from {provider} API, got {type(parsed).__name__}"
            )

        if provider == "gemini":
            candidates = parsed.get("candidates") or []
            if not candidates or not isinstance(candidates, list):
                raise ValueError("Gemini API response contained no candidates")
            content = candidates[0].get("content") or {}
            parts = content.get("parts") or []
            non_thought = [
                str(part.get("text") or "")
                for part in parts
                if isinstance(part, dict) and not part.get("thought") and part.get("text")
            ]
            if non_thought:
                text = "\n".join(non_thought).strip()
            else:
                all_texts = [
                    str(part.get("text") or "")
                    for part in parts
                    if isinstance(part, dict) and part.get("text")
                ]
                text = "\n".join(all_texts).strip()
            usage = parsed.get("usageMetadata") or {}
            total_tokens = usage.get("totalTokenCount")
            if isinstance(total_tokens, int) and total_tokens > 0:
                tokens_used = total_tokens
            else:
                prompt_tok = int(usage.get("promptTokenCount") or 0)
                cand_tok = int(usage.get("candidatesTokenCount") or 0)
                tokens_used = (
                    prompt_tok + cand_tok
                    if (prompt_tok + cand_tok) > 0
                    else max(1, (prompt_chars + len(text)) // 4)
                )
            return text, tokens_used

        if provider == "groq":
            choices = parsed.get("choices") or []
            if not choices or not isinstance(choices, list):
                raise ValueError("Groq API response contained no choices")
            message = choices[0].get("message") or {}
            text = str(message.get("content") or "").strip()
            usage = parsed.get("usage") or {}
            total_tokens = usage.get("total_tokens")
            if isinstance(total_tokens, int) and total_tokens > 0:
                tokens_used = total_tokens
            else:
                tokens_used = max(1, (prompt_chars + len(text)) // 4)
            return text, tokens_used

        raise ValueError(f"Unsupported provider {provider!r}")

    def _compute_backoff_delay(self, retry_idx: int) -> float | None:
        if not self.backoff_schedule:
            return None
        if retry_idx < len(self.backoff_schedule):
            base = max(0.0, self.backoff_schedule[retry_idx])
        else:
            last = max(0.0, self.backoff_schedule[-1])
            step = retry_idx - len(self.backoff_schedule) + 1
            base = min(self.max_backoff_sec, last * (2.0 ** step)) if last > 0.0 else 0.0
        if base <= 0.0:
            return 0.0
        jitter = max(0.0, float(self._jitter_fn(base)))
        cap = max(self.max_backoff_sec, base)
        return min(cap, base + jitter)

    def _maybe_backoff_retry(self, attempts_on_model: int) -> float | None:
        if attempts_on_model >= self.max_attempts_per_model:
            return None
        delay = self._compute_backoff_delay(attempts_on_model - 1)
        if delay is None:
            return None
        if delay > 0.0:
            self._sleep_fn(delay)
        return delay

    def _call_with_failover(self, system_prompt: str, user_prompt: str) -> str:
        if not self.credentials:
            raise LLMClientError(
                "No LLM provider credentials configured for TrackBLLMClient.",
                secrets=self._secret_values,
            )

        prompt_chars = len(system_prompt) + len(user_prompt)
        prompt_tokens_est = max(1, prompt_chars // 4)
        errors: list[str] = []
        had_failure = False

        for cred_idx, cred in enumerate(self.credentials):
            if cred_idx in self._disabled_cred_indices:
                continue

            models = _models_for_provider(cred.provider)
            cred_auth_failed = False

            for model_name in models:
                if had_failure:
                    self.failovers_triggered += 1
                    had_failure = False

                attempts_on_model = 0
                backoff_credited = 0.0

                while True:
                    self._check_circuit_breakers(prompt_tokens_est)
                    self._enforce_pacing(cred_idx, backoff_credited_sec=backoff_credited)
                    backoff_credited = 0.0

                    req = self._build_request(
                        cred, model_name, system_prompt, user_prompt
                    )
                    self.calls_made += 1
                    attempts_on_model += 1
                    self._last_call_ts_by_cred[cred_idx] = self._clock_fn()

                    try:
                        _status, raw_body = self._invoke_transport(req)
                        text, tokens_used = self._extract_provider_content(
                            cred.provider, raw_body, prompt_chars
                        )
                        self.estimated_tokens += tokens_used
                        self.last_provider = cred.provider
                        self.last_model = model_name
                        self.last_credential_label = cred.label
                        return text
                    except _HTTPStatusError as exc:
                        self.estimated_tokens += prompt_tokens_est
                        safe_err = self._scrub(
                            f"{cred.label}/{model_name}: {exc.detail}"
                        )
                        errors.append(safe_err)
                        had_failure = True

                        if exc.status in _AUTH_HTTP_CODES or (
                            exc.status == 400 and "api_key_invalid" in exc.detail.lower()
                        ):
                            self._disabled_cred_indices.add(cred_idx)
                            cred_auth_failed = True
                            break

                        if exc.status in _TRANSIENT_HTTP_CODES:
                            slept = self._maybe_backoff_retry(attempts_on_model)
                            if slept is not None:
                                backoff_credited = slept
                                continue
                            break

                        # Non-retriable 400/404/etc.: fail over to next model.
                        break
                    except (
                        urllib.error.URLError,
                        TimeoutError,
                        ConnectionError,
                        OSError,
                        http.client.HTTPException,
                        json.JSONDecodeError,
                        ValueError,
                    ) as exc:
                        self.estimated_tokens += prompt_tokens_est
                        safe_err = self._scrub(
                            f"{cred.label}/{model_name} ({type(exc).__name__}): {exc}"
                        )
                        errors.append(safe_err)
                        had_failure = True

                        slept = self._maybe_backoff_retry(attempts_on_model)
                        if slept is not None:
                            backoff_credited = slept
                            continue
                        break

                if cred_auth_failed:
                    break

        summary = "; ".join(errors[-6:]) if errors else "no active credentials"
        raise RateLimitExhaustedError(
            f"All LLM credentials and model waterfalls exhausted: {summary}",
            secrets=self._secret_values,
        )

    @staticmethod
    def _validate_payload(parsed: dict[str, Any], response_model: type[T]) -> T:
        sanitized_outer, stripped_outer = _prune_unknown_llm_keys_with_report(
            parsed, response_model
        )
        try:
            validated = response_model.model_validate(sanitized_outer)
            if stripped_outer:
                _LOGGER.warning(
                    "Pruned %d unknown LLM key(s) before %s validation: %s",
                    len(stripped_outer),
                    response_model.__name__,
                    ", ".join(stripped_outer),
                )
            return validated
        except ValidationError as outer_exc:
            if isinstance(parsed, dict) and len(parsed) == 1:
                sole_value = next(iter(parsed.values()))
                if isinstance(sole_value, dict):
                    sanitized_inner, stripped_inner = _prune_unknown_llm_keys_with_report(
                        sole_value, response_model
                    )
                    try:
                        validated = response_model.model_validate(sanitized_inner)
                        if stripped_inner:
                            _LOGGER.warning(
                                "Pruned %d unknown LLM key(s) before %s validation: %s",
                                len(stripped_inner),
                                response_model.__name__,
                                ", ".join(stripped_inner),
                            )
                        return validated
                    except ValidationError as inner_exc:
                        raise inner_exc from outer_exc
            if stripped_outer:
                _LOGGER.warning(
                    "Pruned %d unknown LLM key(s) before %s validation: %s",
                    len(stripped_outer),
                    response_model.__name__,
                    ", ".join(stripped_outer),
                )
            raise

    @staticmethod
    def _build_repair_prompt(
        *,
        base_prompt: str,
        invalid_output: str,
        error_summary: str,
        attempt: int,
        max_repairs: int,
    ) -> str:
        snippet = (invalid_output or "").strip()
        if len(snippet) > 1200:
            snippet = snippet[:1200] + "...[truncated]"
        return (
            f"{base_prompt}\n\n"
            f"SCHEMA REPAIR PASS ({attempt}/{max_repairs}): Your previous JSON output "
            f"failed strict validation.\n"
            f"Validation error(s):\n{error_summary}\n\n"
            f"Previous invalid output snippet:\n{snippet}\n\n"
            "Return ONLY a single valid JSON object fixing every listed error. "
            "Do not include markdown code fences, commentary, or banned AI clichés."
        )

    def generate_structured(
        self,
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        max_schema_repairs: int = 2,
        validator_fn: Callable[[T], None] | None = None,
    ) -> T:
        """Generate and validate a Pydantic v2 model with bounded surgical repair."""
        repairs_limit = max(0, int(max_schema_repairs))
        total_attempts = 1 + repairs_limit
        active_user_prompt = user_prompt
        last_raw_output = ""
        last_error_text = ""

        for attempt in range(total_attempts):
            if attempt > 0:
                self.repairs_used += 1
                active_user_prompt = self._build_repair_prompt(
                    base_prompt=user_prompt,
                    invalid_output=last_raw_output,
                    error_summary=last_error_text,
                    attempt=attempt,
                    max_repairs=repairs_limit,
                )

            raw_output = self._call_with_failover(system_prompt, active_user_prompt)
            last_raw_output = self._scrub(raw_output)

            try:
                parsed = _parse_json_object(raw_output)
                validated = self._validate_payload(parsed, response_model)
                if validator_fn is not None:
                    validator_fn(validated)
                return validated
            except ValidationError as exc:
                last_error_text = self._scrub(_format_validation_errors(exc))
            except (ValueError, json.JSONDecodeError) as exc:
                last_error_text = self._scrub(str(exc))

            if attempt + 1 >= total_attempts:
                raise SchemaRepairExhaustedError(
                    f"Structured output for {response_model.__name__} failed validation "
                    f"after {total_attempts} attempt(s) (max_schema_repairs={repairs_limit}): "
                    f"{last_error_text}",
                    secrets=self._secret_values,
                )

        raise SchemaRepairExhaustedError(
            f"Structured output for {response_model.__name__} exhausted repair attempts.",
            secrets=self._secret_values,
        )


__all__ = [
    "CircuitBreakerTrippedError",
    "DEFAULT_BACKOFF_SCHEDULE",
    "DEFAULT_LLM_TIMEOUT_SEC",
    "DEFAULT_MAX_ATTEMPTS_PER_MODEL",
    "GEMINI_MODELS",
    "GROQ_CHAT_COMPLETIONS_URL",
    "GROQ_MODELS",
    "LLMClientError",
    "RateLimitExhaustedError",
    "SchemaRepairExhaustedError",
    "TrackBLLMClient",
]
