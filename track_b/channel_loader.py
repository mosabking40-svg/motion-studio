"""Track-B multi-channel profile loader & prompt formatter (pure stdlib + schemas).

Loads channel niche, tone_style, pacing_profile, color_palette, and approved
learned_rules from Supabase ``public.track_b_channel_profiles`` with graceful
offline fallback for seeded channels and CI secret masking/scrubbing.
"""

from __future__ import annotations

import inspect
import json
import os
import re
import sys
from typing import Any, Callable, TextIO
import urllib.error
import urllib.parse
import urllib.request

from track_b.schemas import (
    ChannelColorPalette,
    ChannelProfileConfig,
    TrackBJobConfig,
)
from track_b.vault_reader import emit_ci_mask, scrub_text

CHANNEL_LOOKUP_TIMEOUT_SEC: float = 15.0
_HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$")

BUILTIN_CHANNEL_PROFILES: dict[str, dict[str, Any]] = {
    "deep-psychology-en": {
        "slug": "deep-psychology-en",
        "name": "Deep Psychology EN",
        "niche": (
            "Analytical behavioral psychology, cognitive biases, social experiments, "
            "and human decision-making documentaries"
        ),
        "tone_style": (
            "Analytical, investigative, dark-editorial documentary narration with crisp "
            "spoken cadence and empirical rigor"
        ),
        "pacing_profile": "documentary_8_12m",
        "color_palette": {
            "bg": "#0B0F19",
            "surface": "#141B2D",
            "primary": "#F59E0B",
            "accent": "#38BDF8",
            "text": "#F8FAFC",
        },
        "default_voice_engine": "kokoro",
        "default_target_duration_sec": 600,
        "learned_rules": [
            "Open inside a concrete behavioral paradox within the first 5 seconds",
            "Alternate abstract psychological mechanisms with named landmark studies and real numbers",
            "Insert a pattern-interrupt visual shift at least every 45 seconds",
        ],
        "is_active": True,
    },
    "curious-minds-en": {
        "slug": "curious-minds-en",
        "name": "Curious Minds EN",
        "niche": (
            "Engaging educational stories, science mysteries, everyday psychology, "
            "and history explainers for teens and youth"
        ),
        "tone_style": (
            "Energetic, accessible, story-first educational narration for teens and young "
            "adults with vivid analogies and fast curiosity hooks"
        ),
        "pacing_profile": "documentary_8_12m",
        "color_palette": {
            "bg": "#09101D",
            "surface": "#132038",
            "primary": "#10B981",
            "accent": "#F43F5E",
            "text": "#F8FAFC",
        },
        "default_voice_engine": "edge_andrew",
        "default_target_duration_sec": 480,
        "learned_rules": [
            "Lead with a relatable everyday question before introducing scientific terminology",
            "Use dynamic visual metaphors such as timelines, process steps, and stat counters",
            "Keep explanations punchy with natural spoken contractions and clear visual takeaways",
        ],
        "is_active": True,
    },
}


def extract_approved_learned_rules(raw_rules: Any) -> list[str]:
    """Filter and normalize approved learned_rules entries from JSONB payloads."""
    if not isinstance(raw_rules, list):
        return []
    approved_rules: list[str] = []
    seen: set[str] = set()
    for item in raw_rules:
        text = ""
        if isinstance(item, str):
            text = " ".join(item.split()).strip()
        elif isinstance(item, dict):
            approved_flag = item.get("approved")
            status = str(item.get("status") or "").strip().lower()
            if approved_flag is False or status in ("rejected", "pending", "archived", "disabled"):
                continue
            raw_text = (
                item.get("rule")
                or item.get("text")
                or item.get("description")
                or item.get("summary")
                or ""
            )
            text = " ".join(str(raw_text).split()).strip()
        if text and text not in seen:
            seen.add(text)
            approved_rules.append(text)
    return approved_rules


def normalize_color_palette(raw_palette: Any) -> ChannelColorPalette:
    """Safely normalize partial/arbitrary palette JSON into ChannelColorPalette."""
    defaults = ChannelColorPalette().model_dump(mode="python")
    if isinstance(raw_palette, dict):
        for key in ("bg", "surface", "primary", "accent", "text"):
            candidate = raw_palette.get(key)
            if isinstance(candidate, str) and _HEX_RE.match(candidate.strip()):
                defaults[key] = candidate.strip()
    return ChannelColorPalette.model_validate(defaults)


def _open_http(
    req: urllib.request.Request,
    http_opener: Any | None,
    timeout_sec: float = CHANNEL_LOOKUP_TIMEOUT_SEC,
) -> Any:
    if http_opener is None:
        return urllib.request.urlopen(req, timeout=timeout_sec)

    open_fn: Callable[..., Any]
    if hasattr(http_opener, "open") and callable(http_opener.open):
        open_fn = http_opener.open
    elif callable(http_opener):
        open_fn = http_opener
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


def _read_body(resp: Any) -> str:
    if hasattr(resp, "__enter__") and hasattr(resp, "__exit__"):
        with resp as ctx:
            raw = ctx.read()
    else:
        raw = resp.read()
    return raw.decode("utf-8", errors="replace") if isinstance(raw, (bytes, bytearray)) else str(raw)


def _emit_warning(msg: str, secrets: tuple[str, ...], stream: TextIO | None) -> None:
    target = sys.stderr if stream is None else stream
    target.write(f"[track_b.channel_loader] WARNING: {scrub_text(msg, secrets)}\n")
    target.flush()


def _row_to_channel_config(row: dict[str, Any]) -> ChannelProfileConfig:
    palette = normalize_color_palette(row.get("color_palette"))
    rules = extract_approved_learned_rules(row.get("learned_rules"))
    voice_raw = str(row.get("default_voice_engine") or "kokoro").strip()
    voice_lit = voice_raw if voice_raw in ("kokoro", "edge_andrew", "ab_compare") else "kokoro"
    raw_dur = row.get("default_target_duration_sec")
    try:
        dur_int = int(raw_dur) if raw_dur is not None else 600
    except (TypeError, ValueError):
        dur_int = 600
    dur_int = max(60, min(900, dur_int))

    raw_id = row.get("id")
    return ChannelProfileConfig(
        id=str(raw_id).strip() if raw_id else None,
        slug=str(row["slug"]).strip(),
        name=str(row["name"]).strip(),
        niche=str(row["niche"]).strip(),
        tone_style=str(row["tone_style"]).strip(),
        pacing_profile=str(row.get("pacing_profile") or "documentary_8_12m").strip(),
        color_palette=palette,
        default_voice_engine=voice_lit,  # type: ignore[arg-type]
        default_target_duration_sec=dur_int,
        learned_rules=rules,
        is_active=bool(row.get("is_active", True)),
    )


def load_channel_profile_from_supabase(
    channel_slug: str,
    *,
    supabase_url: str | None = None,
    service_role_key: str | None = None,
    http_opener: Any | None = None,
    mask_stream: TextIO | None = None,
    warn_stream: TextIO | None = None,
) -> ChannelProfileConfig | None:
    """Fetch a single Track-B channel profile by slug from Supabase REST API."""
    clean_slug = str(channel_slug or "").strip()
    if not clean_slug:
        return None

    supa_url = (
        supabase_url if supabase_url is not None else os.environ.get("SUPABASE_URL", "")
    ).strip().rstrip("/")
    supa_key = (
        service_role_key
        if service_role_key is not None
        else os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    ).strip()

    if supa_key:
        emit_ci_mask(supa_key, stream=mask_stream)

    if not supa_url or not supa_key:
        return None

    secrets = (supa_key,)
    query = urllib.parse.urlencode(
        {
            "select": (
                "id,slug,name,niche,tone_style,pacing_profile,color_palette,"
                "default_voice_engine,default_target_duration_sec,learned_rules,is_active"
            ),
            "slug": f"eq.{clean_slug}",
            "limit": "1",
        }
    )
    endpoint = f"{supa_url}/rest/v1/track_b_channel_profiles?{query}"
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
        resp = _open_http(req, http_opener=http_opener, timeout_sec=CHANNEL_LOOKUP_TIMEOUT_SEC)
        parsed = json.loads(_read_body(resp) or "[]")
        if not isinstance(parsed, list) or not parsed:
            return None
        row = parsed[0]
        if not isinstance(row, dict):
            return None
        return _row_to_channel_config(row)
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            raw_err = exc.read()
            if isinstance(raw_err, (bytes, bytearray)):
                detail = raw_err.decode("utf-8", errors="replace")[:250]
        except Exception:
            detail = ""
        finally:
            try:
                exc.close()
            except Exception:
                pass
        _emit_warning(
            f"track_b_channel_profiles lookup failed (HTTP {exc.code}): {detail or exc.reason}",
            secrets,
            warn_stream,
        )
        return None
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        ValueError,
        TypeError,
    ) as exc:
        _emit_warning(
            f"track_b_channel_profiles lookup failed ({type(exc).__name__}: {exc})",
            secrets,
            warn_stream,
        )
        return None


def resolve_channel_profile(
    channel_slug: str | None,
    *,
    explicit_profile: ChannelProfileConfig | dict[str, Any] | None = None,
    supabase_url: str | None = None,
    service_role_key: str | None = None,
    http_opener: Any | None = None,
    mask_stream: TextIO | None = None,
    warn_stream: TextIO | None = None,
    fallback_to_builtins: bool = True,
) -> ChannelProfileConfig | None:
    """Resolve channel profile from explicit arg -> Supabase -> seeded built-ins."""
    if explicit_profile is not None:
        if isinstance(explicit_profile, ChannelProfileConfig):
            return explicit_profile
        return _row_to_channel_config(explicit_profile)

    clean_slug = str(channel_slug or "").strip()
    if not clean_slug:
        return None

    loaded = load_channel_profile_from_supabase(
        clean_slug,
        supabase_url=supabase_url,
        service_role_key=service_role_key,
        http_opener=http_opener,
        mask_stream=mask_stream,
        warn_stream=warn_stream,
    )
    if loaded is not None:
        return loaded

    if fallback_to_builtins and clean_slug in BUILTIN_CHANNEL_PROFILES:
        return _row_to_channel_config(BUILTIN_CHANNEL_PROFILES[clean_slug])

    return None


def format_channel_prompt_block(config: TrackBJobConfig) -> str:
    """Build deterministic channel directive block for LLM script & visual prompts."""
    profile = config.channel_profile
    if profile is None and not config.channel_slug:
        return ""

    if profile is None:
        return (
            f"\nChannel Context:\n"
            f"- Channel slug: {config.channel_slug}\n"
        )

    rules_lines = (
        "\n".join(f"  * {rule}" for rule in profile.learned_rules)
        if profile.learned_rules
        else "  * (none)"
    )
    palette = profile.color_palette
    return (
        f"\nChannel Profile Context (MANDATORY alignment):\n"
        f"- Channel: {profile.name} ({profile.slug})\n"
        f"- Niche: {profile.niche}\n"
        f"- Tone & Style: {profile.tone_style}\n"
        f"- Pacing Profile: {profile.pacing_profile}\n"
        f"- Theme Palette: bg={palette.bg}, surface={palette.surface}, "
        f"primary={palette.primary}, accent={palette.accent}, text={palette.text}\n"
        f"- Approved Channel Learned Rules:\n{rules_lines}\n"
    )


def channel_cache_signature(config: TrackBJobConfig) -> dict[str, Any] | None:
    """Return deterministic hashable channel context for cache keys when channel is active."""
    if config.channel_profile is not None:
        return config.channel_profile.model_dump(mode="json")
    if config.channel_slug:
        return {"slug": config.channel_slug}
    return None


__all__ = [
    "BUILTIN_CHANNEL_PROFILES",
    "CHANNEL_LOOKUP_TIMEOUT_SEC",
    "channel_cache_signature",
    "extract_approved_learned_rules",
    "format_channel_prompt_block",
    "load_channel_profile_from_supabase",
    "normalize_color_palette",
    "resolve_channel_profile",
]
