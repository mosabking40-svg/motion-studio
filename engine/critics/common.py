"""Shared configuration, environment toggles, text extractors, and free-tier LLM helpers for `engine.critics`."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Callable, Sequence
import urllib.error
import urllib.request

from pydantic import BaseModel, ConfigDict

_LOGGER = logging.getLogger(__name__)

ENV_ENABLE_SCRIPT_CRITIC = "ENABLE_SCRIPT_CRITIC"
ENV_ENABLE_CODE_GUARD = "ENABLE_CODE_GUARD"
ENV_ENABLE_VISUAL_CRITIC = "ENABLE_VISUAL_CRITIC"

_FALSY_VALUES: frozenset[str] = frozenset({"false", "0", "no", "off", "disabled"})
_TRUTHY_VALUES: frozenset[str] = frozenset({"true", "1", "yes", "on", "enabled"})

_DEFAULT_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-2.5-flash-lite",
)
_FENCED_JSON_RE = re.compile(r"```(?:json)?\s*(.*?)\s*```", re.IGNORECASE | re.DOTALL)

MEDIA_REF_KEYS: tuple[str, ...] = (
    "mediaPath",
    "asset_ref",
    "assetRef",
    "localPath",
    "imageUrl",
    "mediaUrl",
    "backgroundAsset",
    "photoUrl",
    "backgroundImage",
)


def parse_env_bool(name: str, default: bool = True) -> bool:
    """Parse boolean environment flags (`true`/`false`/`0`/`1`/`no`/`off`) case-insensitively."""
    raw = os.environ.get(name)
    if raw is None:
        return default
    cleaned = raw.strip().lower()
    if not cleaned:
        return default
    if cleaned in _FALSY_VALUES:
        return False
    if cleaned in _TRUTHY_VALUES:
        return True
    _LOGGER.warning("Unrecognized boolean value %r for %s; defaulting to %s", raw, name, default)
    return default


def is_critic_enabled(env_var: str, explicit: bool | None = None) -> bool:
    """Resolve whether a critic tier is enabled, favoring explicit override over env var."""
    if explicit is not None:
        return bool(explicit)
    return parse_env_bool(env_var, default=True)


def get_scene_narration(scene: dict[str, Any]) -> str:
    """Return the primary spoken/caption narration text from any standard scene key."""
    for key in ("narration_text", "narration", "displayText", "spokenText", "narration_tashkeel", "subtext"):
        val = scene.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def set_scene_narration(scene: dict[str, Any], new_text: str, *, clean_spoken_fn: Callable[[str], str] | None = None) -> None:
    """Update narration text across all present narration keys consistently."""
    updated = re.sub(r"\s+", " ", str(new_text or "")).strip()
    if "narration_text" in scene:
        scene["narration_text"] = updated
    if "narration" in scene or ("narration_text" not in scene and "displayText" not in scene):
        scene["narration"] = updated
    if "displayText" in scene:
        scene["displayText"] = updated
    if clean_spoken_fn is not None:
        if "spokenText" in scene and isinstance(scene["spokenText"], str):
            scene["spokenText"] = clean_spoken_fn(scene["spokenText"])
        if "narration_tashkeel" in scene and isinstance(scene["narration_tashkeel"], str):
            scene["narration_tashkeel"] = clean_spoken_fn(scene["narration_tashkeel"])
    else:
        if "spokenText" in scene:
            scene["spokenText"] = updated
        if "narration_tashkeel" in scene:
            scene["narration_tashkeel"] = updated


def clear_scene_media_fields(scene: dict[str, Any]) -> list[str]:
    """Strip broken/rejected media references from a scene and enforce `clean_typography`."""
    cleared: list[str] = []
    for key in MEDIA_REF_KEYS:
        if scene.get(key) is not None:
            cleared.append(key)
            scene[key] = None
    if isinstance(scene.get("assets"), list):
        for asset in scene["assets"]:
            if isinstance(asset, dict):
                for ak in ("localPath", "filename", "imageUrl", "mediaUrl", "source_url", "url", "focalPoint"):
                    if ak in asset and asset[ak] is not None:
                        cleared.append(f"assets[].{ak}")
                        asset.pop(ak, None)
                asset["rejected_fallback"] = "clean_typography"
    for fp_key in ("focalPoint", "focal_point"):
        if fp_key in scene and scene[fp_key] is not None:
            cleared.append(fp_key)
            scene.pop(fp_key, None)
    if isinstance(scene.get("visual_payload"), dict):
        vp = scene["visual_payload"]
        for vk in ("mediaUrl", "focalPoint"):
            if vk in vp and vp[vk] is not None:
                cleared.append(f"visual_payload.{vk}")
                vp.pop(vk, None)
    scene["technique_id"] = "clean_typography"
    scene["asset_guard_passed"] = False
    return cleared


def extract_json_object_from_text(raw_text: str) -> dict[str, Any]:
    """Parse a JSON object from raw or markdown-fenced model output."""
    text = (raw_text or "").strip()
    m = _FENCED_JSON_RE.search(text)
    if m:
        text = m.group(1).strip()
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end <= start:
            raise
        obj = json.loads(text[start : end + 1])
    if not isinstance(obj, dict):
        raise ValueError(f"Expected JSON object, got {type(obj).__name__}")
    return obj


def call_free_gemini_json(
    parts: Sequence[dict[str, Any]],
    *,
    system_prompt: str = "",
    temperature: float = 0.2,
    timeout_sec: float = 60.0,
    models: Sequence[str] = _DEFAULT_GEMINI_MODELS,
) -> dict[str, Any]:
    """
    Invoke the repo's configured free-tier Gemini API (`GEMINI_API_KEY`) or Track-B
    failover credentials (for text-only calls) with zero new paid APIs.
    """
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        last_err: Exception | None = None
        for model in models:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model}:generateContent?key={api_key}"
            )
            payload: dict[str, Any] = {
                "contents": [{"role": "user", "parts": list(parts)}],
                "generationConfig": {
                    "temperature": temperature,
                    "responseMimeType": "application/json",
                },
            }
            if system_prompt:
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
                cands = parsed.get("candidates") or []
                resp_parts = (cands[0].get("content") or {}).get("parts") or []
                texts = [
                    str(p.get("text") or "")
                    for p in resp_parts
                    if isinstance(p, dict) and not p.get("thought") and p.get("text")
                ]
                raw_txt = "\n".join(texts).strip()
                return extract_json_object_from_text(raw_txt)
            except (
                urllib.error.HTTPError,
                urllib.error.URLError,
                TimeoutError,
                OSError,
                json.JSONDecodeError,
                IndexError,
                ValueError,
            ) as exc:
                last_err = exc
                continue
        raise RuntimeError(f"Gemini free-tier critic request failed across models: {last_err}")

    # Text-only calls can also fall back to Track-B's existing free credential waterfall
    has_images = any(isinstance(p, dict) and ("inline_data" in p or "inlineData" in p) for p in parts)
    if not has_images:
        from track_b.llm_client import TrackBLLMClient
        from track_b.vault_reader import load_failover_credentials

        creds = load_failover_credentials(allow_vault=True)
        if creds:
            client = TrackBLLMClient(creds, min_interval_sec=0.0, request_timeout_sec=timeout_sec)
            text_prompt = "\n".join(str(p.get("text") or "") for p in parts if isinstance(p, dict) and p.get("text"))

            class _FreeformDict(BaseModel):
                model_config = ConfigDict(extra="allow")

            res = client.generate_structured(
                system_prompt=system_prompt or "Output strictly valid JSON.",
                user_prompt=text_prompt,
                response_model=_FreeformDict,
            )
            return res.model_dump()

    raise RuntimeError("GEMINI_API_KEY is not configured for free-tier critic inspection.")
