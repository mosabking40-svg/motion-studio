"""Deterministic SHA-256 Content-Addressed Cache for Track-B (stdlib only).

Provides canonical JSON serialization, chunked SHA-256 file hashing, strict
namespace separation between static ML models and per-episode stage/shard
outputs, atomic filesystem writes, secret-key rejection guards, and LRU/age
shard pruning.
"""

from __future__ import annotations

import base64
import datetime as _dt
import enum
import hashlib
import json
import os
from pathlib import Path, PurePath
import re
import tempfile
import time
from typing import Any, Literal

CacheNamespace = Literal["models", "shard", "stage"]

CHUNK_SIZE_BYTES = 65_536
DEFAULT_CACHE_ROOT = Path(".cache") / "track_b"
_KEY_SAFE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$")
_CAMEL_BOUNDARY_RE = re.compile(r"([a-z0-9])([A-Z])")
_TOKEN_SPLIT_RE = re.compile(r"[^a-zA-Z0-9]+")
_FORBIDDEN_KEY_TOKENS = frozenset({"secret", "token", "password", "pin", "apikey"})


def _contains_forbidden_secret_key(name: str) -> bool:
    """Return True when a key or identifier name resembles a credential or secret."""
    normalized_snake = _CAMEL_BOUNDARY_RE.sub(r"\1_\2", str(name)).lower()
    if "api_key" in normalized_snake or "apikey" in normalized_snake:
        return True
    if "secret" in normalized_snake or "password" in normalized_snake:
        return True
    tokens = [tok for tok in _TOKEN_SPLIT_RE.split(normalized_snake) if tok]
    if any(tok in _FORBIDDEN_KEY_TOKENS for tok in tokens):
        return True
    for i in range(len(tokens) - 1):
        if tokens[i] == "api" and tokens[i + 1] == "key":
            return True
    return False


def _validate_no_secret_keys(obj: Any, *, context: str = "payload") -> None:
    """Reject top-level mapping/model keys whose names match secret patterns."""
    if isinstance(obj, dict):
        keys = [str(k) for k in obj.keys()]
    elif hasattr(obj, "model_dump") and callable(obj.model_dump):
        dumped = obj.model_dump(mode="python")
        keys = [str(k) for k in dumped.keys()] if isinstance(dumped, dict) else []
    else:
        return

    offending = [key for key in keys if _contains_forbidden_secret_key(key)]
    if offending:
        raise ValueError(
            f"Refusing to cache {context} containing forbidden secret-like key(s): "
            + ", ".join(sorted(offending))
        )


def _validate_cache_key(key: str) -> str:
    if not isinstance(key, str) or not _KEY_SAFE_RE.match(key) or ".." in key:
        raise ValueError(
            f"Invalid cache key {key!r}: must match ^[A-Za-z0-9][A-Za-z0-9._-]{{0,200}}$ without '..'."
        )
    if _contains_forbidden_secret_key(key):
        raise ValueError(f"Refusing cache key with forbidden secret-like name: {key!r}")
    return key


def _to_json_compatible(value: Any) -> Any:
    """Recursively normalize Python/Pydantic objects for deterministic JSON encoding."""
    if hasattr(value, "model_dump") and callable(value.model_dump):
        return _to_json_compatible(value.model_dump(mode="json"))
    if isinstance(value, dict):
        return {str(k): _to_json_compatible(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_json_compatible(item) for item in value]
    if isinstance(value, (set, frozenset)):
        normalized_items = [_to_json_compatible(item) for item in value]
        return sorted(
            normalized_items,
            key=lambda item: json.dumps(
                item, sort_keys=True, separators=(",", ":"), ensure_ascii=False
            ),
        )
    if isinstance(value, PurePath):
        return value.as_posix()
    if isinstance(value, (bytes, bytearray)):
        return {"__bytes_b64__": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, (_dt.datetime, _dt.date, _dt.time)):
        return value.isoformat()
    if isinstance(value, enum.Enum):
        return _to_json_compatible(value.value)
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    raise TypeError(f"Object of type {type(value).__name__} is not JSON-serializable for caching")


def canonical_json_bytes(obj: Any) -> bytes:
    """Serialize any JSON-compatible object or Pydantic v2 model to canonical UTF-8 bytes."""
    normalized = _to_json_compatible(obj)
    text = json.dumps(
        normalized,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )
    return text.encode("utf-8")


def sha256_data(obj: Any) -> str:
    """Return lowercase hex SHA-256 digest of the canonical JSON representation of obj."""
    return hashlib.sha256(canonical_json_bytes(obj)).hexdigest()


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file streamed in 65,536-byte chunks."""
    target = Path(path)
    if not target.is_file():
        raise FileNotFoundError(f"Cannot hash non-existent file: {target}")
    digest = hashlib.sha256()
    with target.open("rb") as handle:
        while True:
            chunk = handle.read(CHUNK_SIZE_BYTES)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def _sanitize_key_segment(value: str, label: str) -> str:
    cleaned = str(value).strip()
    if not cleaned or not re.match(r"^[A-Za-z0-9._-]+$", cleaned) or ".." in cleaned:
        raise ValueError(f"Invalid {label} segment for cache key: {value!r}")
    return cleaned


def build_model_cache_key(
    os_name: str, python_ver: str, model_bundle_version: str
) -> str:
    """Build deterministic v1.2 static ML model namespace key."""
    safe_os = _sanitize_key_segment(os_name, "os_name")
    safe_py = _sanitize_key_segment(python_ver, "python_ver")
    safe_ver = _sanitize_key_segment(model_bundle_version, "model_bundle_version")
    return _validate_cache_key(f"track-b-models-{safe_os}-py{safe_py}-{safe_ver}")


def build_stage_cache_key(
    stage: str, payload: Any, file_paths: list[Path] | None = None
) -> str:
    """Build deterministic v1.2 stage cache key from stage name, payload, and input files."""
    safe_stage = _sanitize_key_segment(stage, "stage").lower()
    if safe_stage in {"models", "shard"}:
        raise ValueError(f"Stage name {safe_stage!r} is reserved for another cache namespace")
    _validate_no_secret_keys(payload, context=f"stage {safe_stage} payload")

    file_digests: list[dict[str, str]] = []
    if file_paths:
        for file_path in file_paths:
            path_obj = Path(file_path)
            file_digests.append(
                {
                    "name": path_obj.name,
                    "sha256": sha256_file(path_obj),
                }
            )

    digest = sha256_data(
        {
            "stage": safe_stage,
            "payload": payload,
            "files": file_digests,
        }
    )
    return _validate_cache_key(f"track-b-{safe_stage}-{digest[:20]}")


def build_shard_cache_key(
    episode_slug: str,
    chapter_index: int,
    visual_ir_slice: Any,
    audio_sha256: str,
    renderer_version: str,
) -> str:
    """Build deterministic v1.2 chapter render shard cache key."""
    if chapter_index < 0:
        raise ValueError("chapter_index must be >= 0")
    if not re.match(r"^[a-f0-9]{64}$", audio_sha256):
        raise ValueError("audio_sha256 must be a lowercase 64-character SHA-256 hex digest")
    _validate_no_secret_keys(visual_ir_slice, context="visual_ir_slice")

    digest = sha256_data(
        {
            "episode_slug": episode_slug,
            "chapter_index": chapter_index,
            "visual_ir_slice": visual_ir_slice,
            "audio_sha256": audio_sha256,
            "renderer_version": renderer_version,
        }
    )
    return _validate_cache_key(f"track-b-shard-{digest[:20]}")


def infer_namespace(key: str) -> CacheNamespace:
    """Infer strict cache namespace from a v1.2 cache key."""
    if key.startswith("track-b-models-"):
        return "models"
    if key.startswith("track-b-shard-"):
        return "shard"
    return "stage"


def _atomic_write_bytes(dest: Path, data: bytes) -> None:
    """Write bytes atomically via a same-directory temporary file and os.replace()."""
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


def _atomic_copy_file(src: Path, dest: Path) -> int:
    """Stream-copy src into dest atomically using 65,536-byte chunks and os.replace()."""
    if not src.is_file():
        raise FileNotFoundError(f"Source file does not exist: {src}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    bytes_written = 0
    try:
        with src.open("rb") as src_handle, os.fdopen(fd, "wb") as dst_handle:
            while True:
                chunk = src_handle.read(CHUNK_SIZE_BYTES)
                if not chunk:
                    break
                dst_handle.write(chunk)
                bytes_written += len(chunk)
            dst_handle.flush()
            os.fsync(dst_handle.fileno())
        os.replace(tmp_path, dest)
        return bytes_written
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


class ContentAddressedCache:
    """Local content-addressed artifact store with namespace isolation and LRU pruning."""

    def __init__(self, root: Path | str = DEFAULT_CACHE_ROOT) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def _namespace_dir(self, namespace: CacheNamespace) -> Path:
        return self.root / namespace

    def _meta_path(self, key: str, namespace: CacheNamespace) -> Path:
        return self._namespace_dir(namespace) / f"{key}.meta.json"

    def _resolve_namespace(
        self, key: str, namespace: CacheNamespace | None
    ) -> CacheNamespace:
        inferred = infer_namespace(key)
        if namespace is None:
            return inferred
        if inferred == "models" and namespace != "models":
            raise ValueError(
                f"Key {key!r} belongs to 'models' namespace and cannot be stored in {namespace!r}"
            )
        if namespace == "models" and inferred != "models":
            raise ValueError(
                f"Models namespace requires a 'track-b-models-*' key, got {key!r}"
            )
        return namespace

    def _write_meta(
        self,
        *,
        key: str,
        namespace: CacheNamespace,
        artifact_filename: str,
        size_bytes: int,
        kind: Literal["json", "file"],
        metadata: dict[str, Any] | None = None,
        created_at: float | None = None,
        last_accessed_at: float | None = None,
    ) -> dict[str, Any]:
        now = time.time()
        meta: dict[str, Any] = {
            "key": key,
            "namespace": namespace,
            "kind": kind,
            "artifact_filename": artifact_filename,
            "created_at": now if created_at is None else float(created_at),
            "last_accessed_at": now if last_accessed_at is None else float(last_accessed_at),
            "size_bytes": int(size_bytes),
        }
        if metadata is not None:
            _validate_no_secret_keys(metadata, context="cache metadata")
            meta["metadata"] = _to_json_compatible(metadata)
        meta_bytes = canonical_json_bytes(meta)
        _atomic_write_bytes(self._meta_path(key, namespace), meta_bytes)
        return meta

    def _read_meta(self, key: str, namespace: CacheNamespace) -> dict[str, Any] | None:
        meta_path = self._meta_path(key, namespace)
        if not meta_path.is_file():
            return None
        try:
            loaded = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        return loaded if isinstance(loaded, dict) else None

    def _touch_meta(self, key: str, namespace: CacheNamespace, meta: dict[str, Any]) -> None:
        updated = dict(meta)
        updated["last_accessed_at"] = time.time()
        _atomic_write_bytes(self._meta_path(key, namespace), canonical_json_bytes(updated))

    def put_json(
        self,
        key: str,
        data: Any,
        *,
        namespace: CacheNamespace | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> Path:
        """Atomically persist JSON-serializable data and its sidecar metadata."""
        valid_key = _validate_cache_key(key)
        _validate_no_secret_keys(data, context="json payload")
        if metadata is not None:
            _validate_no_secret_keys(metadata, context="cache metadata")

        resolved_ns = self._resolve_namespace(valid_key, namespace)
        artifact_filename = f"{valid_key}.json"
        dest = self._namespace_dir(resolved_ns) / artifact_filename
        payload_bytes = canonical_json_bytes(data)
        _atomic_write_bytes(dest, payload_bytes)
        self._write_meta(
            key=valid_key,
            namespace=resolved_ns,
            artifact_filename=artifact_filename,
            size_bytes=len(payload_bytes),
            kind="json",
            metadata=metadata,
        )
        return dest

    def get_json(
        self, key: str, *, namespace: CacheNamespace | None = None
    ) -> Any | None:
        """Load JSON entry if present and update last_accessed_at, else return None."""
        valid_key = _validate_cache_key(key)
        resolved_ns = self._resolve_namespace(valid_key, namespace)
        meta = self._read_meta(valid_key, resolved_ns)
        artifact_name = (
            str(meta.get("artifact_filename"))
            if meta and meta.get("artifact_filename")
            else f"{valid_key}.json"
        )
        artifact_path = self._namespace_dir(resolved_ns) / artifact_name
        if not artifact_path.is_file():
            return None
        data = json.loads(artifact_path.read_text(encoding="utf-8"))
        if meta is not None:
            self._touch_meta(valid_key, resolved_ns, meta)
        return data

    def put_file(
        self,
        key: str,
        src_path: Path | str,
        *,
        namespace: CacheNamespace | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> Path:
        """Atomically copy a binary artifact into the cache and record metadata."""
        valid_key = _validate_cache_key(key)
        if metadata is not None:
            _validate_no_secret_keys(metadata, context="cache metadata")

        src = Path(src_path)
        resolved_ns = self._resolve_namespace(valid_key, namespace)
        raw_suffix = src.suffix
        safe_suffix = (
            raw_suffix
            if raw_suffix and re.match(r"^\.[A-Za-z0-9]{1,12}$", raw_suffix)
            else ".bin"
        )
        artifact_filename = f"{valid_key}{safe_suffix}"
        dest = self._namespace_dir(resolved_ns) / artifact_filename
        size_bytes = _atomic_copy_file(src, dest)
        self._write_meta(
            key=valid_key,
            namespace=resolved_ns,
            artifact_filename=artifact_filename,
            size_bytes=size_bytes,
            kind="file",
            metadata=metadata,
        )
        return dest

    def get_file(
        self, key: str, *, namespace: CacheNamespace | None = None
    ) -> Path | None:
        """Return cached binary artifact path and update last_accessed_at, else None."""
        valid_key = _validate_cache_key(key)
        resolved_ns = self._resolve_namespace(valid_key, namespace)
        meta = self._read_meta(valid_key, resolved_ns)
        if meta is None or not meta.get("artifact_filename"):
            return None
        artifact_path = self._namespace_dir(resolved_ns) / str(meta["artifact_filename"])
        if not artifact_path.is_file():
            return None
        self._touch_meta(valid_key, resolved_ns, meta)
        return artifact_path

    def get_meta(
        self, key: str, *, namespace: CacheNamespace | None = None
    ) -> dict[str, Any] | None:
        """Read sidecar metadata for a cached entry without mutating access time."""
        valid_key = _validate_cache_key(key)
        resolved_ns = self._resolve_namespace(valid_key, namespace)
        return self._read_meta(valid_key, resolved_ns)

    def prune_shards(
        self, max_total_bytes: int, max_age_days: int = 7
    ) -> dict[str, int]:
        """Evict oldest shard/stage entries to satisfy age and byte budgets.

        Entries in the ``models`` namespace are strictly protected and never evicted.
        """
        if max_total_bytes < 0:
            raise ValueError("max_total_bytes must be >= 0")
        if max_age_days < 0:
            raise ValueError("max_age_days must be >= 0")

        now = time.time()
        age_cutoff = now - (max_age_days * 86_400.0)
        entries: list[dict[str, Any]] = []

        for ns in ("shard", "stage"):
            ns_dir = self._namespace_dir(ns)
            if not ns_dir.is_dir():
                continue
            for meta_path in ns_dir.glob("*.meta.json"):
                try:
                    meta = json.loads(meta_path.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    continue
                if not isinstance(meta, dict):
                    continue
                artifact_name = str(meta.get("artifact_filename") or "")
                artifact_path = ns_dir / artifact_name if artifact_name else None
                actual_size = (
                    artifact_path.stat().st_size
                    if artifact_path is not None and artifact_path.is_file()
                    else int(meta.get("size_bytes") or 0)
                )
                last_accessed = float(
                    meta.get("last_accessed_at")
                    or meta.get("created_at")
                    or meta_path.stat().st_mtime
                )
                entries.append(
                    {
                        "meta_path": meta_path,
                        "artifact_path": artifact_path,
                        "size_bytes": actual_size,
                        "last_accessed_at": last_accessed,
                    }
                )

        # Oldest-first ordering for deterministic LRU + age eviction
        entries.sort(key=lambda item: item["last_accessed_at"])

        evicted_count = 0
        freed_bytes = 0
        kept: list[dict[str, Any]] = []

        for entry in entries:
            if entry["last_accessed_at"] < age_cutoff:
                freed_bytes += self._delete_entry(entry)
                evicted_count += 1
            else:
                kept.append(entry)

        remaining_bytes = sum(int(entry["size_bytes"]) for entry in kept)
        for entry in kept:
            if remaining_bytes <= max_total_bytes:
                break
            freed = self._delete_entry(entry)
            remaining_bytes -= int(entry["size_bytes"])
            freed_bytes += freed
            evicted_count += 1

        return {
            "evicted_count": evicted_count,
            "freed_bytes": freed_bytes,
            "remaining_bytes": max(0, remaining_bytes),
        }

    @staticmethod
    def _delete_entry(entry: dict[str, Any]) -> int:
        freed = 0
        artifact_path: Path | None = entry.get("artifact_path")
        meta_path: Path = entry["meta_path"]
        if artifact_path is not None and artifact_path.is_file():
            freed += artifact_path.stat().st_size
            artifact_path.unlink(missing_ok=True)
        meta_path.unlink(missing_ok=True)
        return freed


__all__ = [
    "CHUNK_SIZE_BYTES",
    "DEFAULT_CACHE_ROOT",
    "CacheNamespace",
    "ContentAddressedCache",
    "build_model_cache_key",
    "build_shard_cache_key",
    "build_stage_cache_key",
    "canonical_json_bytes",
    "infer_namespace",
    "sha256_data",
    "sha256_file",
]
