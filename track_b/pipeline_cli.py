"""Track-B Pipeline CLI Orchestrator (Stages 1-6 + Cache Cap + Supabase Hook).

Provides pure-stdlib + lazy-Pydantic orchestration subcommands:
- ``prepare``: Runs T2 (script_engine) -> T3 (voice_engine) -> T4 (visual_director +
  static linter) -> ``validate_ci_asset_refs`` -> ``build_dry_run_preview``, emits
  ``matrix_plan.json``, ``packaging_kit.json``, ``prepare_summary.json``, and
  ``GITHUB_OUTPUT`` entries, prunes local shard/stage caches, and patches Supabase
  status gracefully.
- ``master``: Deterministically gathers chapter WAVs and rendered Remotion shards,
  runs T6 audio/video mastering (stitch -> 3-layer mix -> 2-pass -14 LUFS ->
  concat -> faststart mux -> YouTube chapters), stitches optional ``ab_compare``
  audition WAVs, writes ``master_manifest.json``, and patches Supabase gracefully.
- ``status-patch``: Pure-stdlib lightweight Supabase ``public.track_b_episodes``
  PATCH hook (requires zero third-party packages; safe for bare cleanup runners).
- ``prune-local-cache``: Enforces local ``.cache/track_b`` shard/stage cap via
  ``ContentAddressedCache.prune_shards`` while protecting ``models/``.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import inspect
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
from typing import Any, Callable, Sequence, TextIO
import urllib.error
import urllib.parse
import urllib.request

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from track_b.cache import DEFAULT_CACHE_ROOT, ContentAddressedCache, sha256_file
from track_b.vault_reader import emit_ci_mask, load_failover_credentials, scrub_text

_SLUG_STRICT_RE = re.compile(r"\A[a-z0-9]+(?:-[a-z0-9]+)*\Z")
_CHAPTER_WAV_RE = re.compile(r"\Achapter_(\d+)_voice\.wav\Z")
_SHARD_MP4_RE = re.compile(r"\Ashard_(\d+)\.mp4\Z")
SUPABASE_PATCH_TIMEOUT_SEC: float = 15.0
DEFAULT_CACHE_PRUNE_MAX_BYTES: int = 1_500_000_000
DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS: int = 7


def validate_episode_slug(slug: str) -> str:
    """Validate an episode slug strictly against ``^[a-z0-9]+(?:-[a-z0-9]+)*$``."""
    if not isinstance(slug, str) or not _SLUG_STRICT_RE.fullmatch(slug):
        raise ValueError(
            f"Invalid episode slug {slug!r}: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$."
        )
    if len(slug) < 2 or len(slug) > 80:
        raise ValueError(
            f"Invalid episode slug {slug!r}: length must be between 2 and 80 characters."
        )
    return slug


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


def _atomic_write_json(dest: Path, data: Any) -> None:
    payload = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    _atomic_write_bytes(dest, payload)


def write_github_output(output_path: Path | str, outputs: dict[str, Any]) -> Path:
    """Append key=value entries to a GitHub Actions ``GITHUB_OUTPUT`` file."""
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    lines: list[str] = []
    for key, raw_val in outputs.items():
        if isinstance(raw_val, bool):
            val_str = "true" if raw_val else "false"
        elif isinstance(raw_val, (dict, list)):
            val_str = json.dumps(raw_val, separators=(",", ":"), ensure_ascii=False)
        else:
            val_str = str(raw_val)
        if "\n" in val_str or "\r" in val_str:
            raise ValueError(f"GITHUB_OUTPUT value for {key!r} must be single-line")
        lines.append(f"{key}={val_str}\n")

    with dest.open("a", encoding="utf-8") as handle:
        handle.writelines(lines)
        handle.flush()
    return dest


def _open_http_request(
    req: urllib.request.Request,
    http_opener: Any | None,
    timeout_sec: float = SUPABASE_PATCH_TIMEOUT_SEC,
) -> Any:
    if http_opener is None:
        return urllib.request.urlopen(req, timeout=timeout_sec)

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


def _read_response_text(resp: Any) -> tuple[int, str]:
    if hasattr(resp, "__enter__") and hasattr(resp, "__exit__"):
        with resp as ctx:
            status = int(getattr(ctx, "status", None) or getattr(ctx, "getcode", lambda: 200)() or 200)
            raw = ctx.read()
    else:
        status = int(getattr(resp, "status", None) or getattr(resp, "getcode", lambda: 200)() or 200)
        raw = resp.read()
    if isinstance(raw, (bytes, bytearray)):
        return status, raw.decode("utf-8", errors="replace")
    return status, str(raw)


def _emit_warning(message: str, secrets: Sequence[str], stream: TextIO | None) -> str:
    safe_msg = scrub_text(message, secrets)
    target = sys.stderr if stream is None else stream
    target.write(f"[track_b.pipeline_cli] WARNING: {safe_msg}\n")
    target.flush()
    return safe_msg


def patch_track_b_episode_status(
    episode_id: str | None,
    fields: dict[str, Any],
    *,
    supabase_url: str | None = None,
    service_role_key: str | None = None,
    http_opener: Any | None = None,
    timeout_sec: float = SUPABASE_PATCH_TIMEOUT_SEC,
    mask_stream: TextIO | None = None,
    warn_stream: TextIO | None = None,
) -> dict[str, Any]:
    """Gracefully PATCH ``public.track_b_episodes``; never raises before T8 exists."""
    clean_id = str(episode_id or "").strip()
    if not clean_id:
        return {"patched": False, "skipped": True, "reason": "empty_episode_id", "status_code": None}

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
        return {
            "patched": False,
            "skipped": True,
            "reason": "missing_supabase_credentials",
            "status_code": None,
        }

    if not fields:
        return {"patched": False, "skipped": True, "reason": "empty_payload", "status_code": None}

    secrets = (supa_key,)
    query = urllib.parse.urlencode({"id": f"eq.{clean_id}"})
    endpoint = f"{supa_url}/rest/v1/track_b_episodes?{query}"
    body_bytes = json.dumps(fields, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body_bytes,
        headers={
            "apikey": supa_key,
            "Authorization": f"Bearer {supa_key}",
            "Content-Type": "application/json; charset=utf-8",
            "Prefer": "return=minimal",
        },
        method="PATCH",
    )

    try:
        resp = _open_http_request(req, http_opener=http_opener, timeout_sec=timeout_sec)
        status_code, resp_text = _read_response_text(resp)
        if status_code >= 400:
            safe_warn = _emit_warning(
                f"track_b_episodes PATCH failed (HTTP {status_code}): {resp_text[:300]}",
                secrets,
                warn_stream,
            )
            return {
                "patched": False,
                "skipped": False,
                "status_code": status_code,
                "warning": safe_warn,
            }
        return {
            "patched": True,
            "skipped": False,
            "status_code": status_code,
            "fields": sorted(fields.keys()),
        }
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
        safe_warn = _emit_warning(
            f"track_b_episodes unavailable or rejected PATCH (HTTP {exc.code}): "
            f"{detail or exc.reason}",
            secrets,
            warn_stream,
        )
        return {
            "patched": False,
            "skipped": False,
            "status_code": int(exc.code),
            "warning": safe_warn,
        }
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, TypeError) as exc:
        safe_warn = _emit_warning(
            f"track_b_episodes PATCH failed ({type(exc).__name__}: {exc})",
            secrets,
            warn_stream,
        )
        return {
            "patched": False,
            "skipped": False,
            "status_code": None,
            "warning": safe_warn,
        }


def prune_local_cache(
    cache_dir: Path | str = DEFAULT_CACHE_ROOT,
    *,
    max_total_bytes: int = DEFAULT_CACHE_PRUNE_MAX_BYTES,
    max_age_days: int = DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS,
) -> dict[str, int]:
    """Enforce local Track-B shard/stage byte and age caps while protecting models/."""
    cache = ContentAddressedCache(root=cache_dir)
    return cache.prune_shards(
        max_total_bytes=max_total_bytes,
        max_age_days=max_age_days,
    )


def _discover_indexed_files(
    directory: Path, pattern: re.Pattern[str], label: str
) -> list[tuple[int, Path]]:
    if not directory.is_dir():
        raise FileNotFoundError(f"{label} directory does not exist: {directory}")
    matched: list[tuple[int, Path]] = []
    for entry in directory.iterdir():
        if not entry.is_file():
            continue
        m = pattern.fullmatch(entry.name)
        if m:
            matched.append((int(m.group(1)), entry))
    matched.sort(key=lambda item: (item[0], item[1].name))
    return matched


def _copy_if_different(src: Path, dest: Path) -> bool:
    if not src.is_file():
        return False
    if src.resolve() == dest.resolve():
        return True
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
        return True
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def prepare_episode(
    *,
    topic: str,
    episode_slug: str,
    target_duration_sec: int | None = None,
    voice_engine: str | None = None,
    whisper_model: str = "small.en",
    dry_run_only: bool = False,
    episode_id: str | None = None,
    channel_slug: str | None = None,
    channel_profile: Any | None = None,
    out_dir: Path | str,
    cache_dir: Path | str = DEFAULT_CACHE_ROOT,
    models_dir: Path | str | None = None,
    github_output_path: Path | str | None = None,
    allow_vault: bool = True,
    credentials: Sequence[Any] | None = None,
    llm_client: Any | None = None,
    voice_engine_instance: Any | None = None,
    kokoro_fn: Callable[..., Any] | None = None,
    edge_fn: Callable[..., Any] | None = None,
    align_fn: Callable[..., Any] | None = None,
    media_resolver: Any | None = None,
    ffmpeg_bin: str | None = None,
    http_opener: Any | None = None,
    mask_stream: TextIO | None = None,
    warn_stream: TextIO | None = None,
    renderer_version: str = "track-b-v2.0",
) -> dict[str, Any]:
    """Run Stages 2 -> 3 -> 4 -> Linter -> CI Ref Check -> Dry-Run Preview & Matrix Plan."""
    from track_b.audio_master import stitch_master_narrator_wav
    from track_b.channel_loader import resolve_channel_profile
    from track_b.dry_run_preview import (
        DryRunPreviewError,
        build_dry_run_preview,
        validate_ci_asset_refs,
    )
    from track_b.linter import assert_visual_ir_valid
    from track_b.llm_client import TrackBLLMClient
    from track_b.media_track_b import TrackBMediaResolver
    from track_b.schemas import QuantizedChapterTimeline, TrackBJobConfig
    from track_b.script_engine import run_script_pipeline
    from track_b.visual_director import build_visual_ir
    from track_b.voice_engine import TrackBVoiceEngine

    valid_slug = validate_episode_slug(episode_slug)
    clean_channel_slug = (channel_slug or "").strip() or None
    resolved_channel = (
        resolve_channel_profile(
            clean_channel_slug,
            explicit_profile=channel_profile,
            http_opener=http_opener,
            mask_stream=mask_stream,
            warn_stream=warn_stream,
        )
        if (clean_channel_slug or channel_profile is not None)
        else None
    )
    resolved_duration = (
        int(target_duration_sec)
        if target_duration_sec is not None
        else (resolved_channel.default_target_duration_sec if resolved_channel else 105)
    )
    resolved_voice = (
        str(voice_engine).strip()
        if (voice_engine is not None and str(voice_engine).strip())
        else (resolved_channel.default_voice_engine if resolved_channel else "kokoro")
    )
    config = TrackBJobConfig(
        episode_slug=valid_slug,
        topic=topic,
        target_duration_sec=resolved_duration,
        voice_engine=resolved_voice,  # type: ignore[arg-type]
        whisper_model=whisper_model,  # type: ignore[arg-type]
        dry_run_only=bool(dry_run_only),
        channel_slug=(resolved_channel.slug if resolved_channel else clean_channel_slug),
        channel_profile=resolved_channel,
    )

    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    cache = ContentAddressedCache(root=cache_dir)

    active_creds = (
        list(credentials)
        if credentials is not None
        else load_failover_credentials(
            allow_vault=allow_vault,
            http_opener=http_opener,
            mask_stream=mask_stream,
        )
    )
    secret_values = tuple(
        getattr(c, "api_key", "") for c in active_creds if getattr(c, "api_key", "")
    )

    if llm_client is None:
        if not active_creds:
            raise RuntimeError(
                "No LLM credentials available in environment or track_b_vault."
            )
        llm_calls = 80 if resolved_duration >= 480 else 60
        llm_tokens = 600_000 if resolved_duration >= 480 else 300_000
        llm = TrackBLLMClient(
            credentials=active_creds,
            max_total_calls=llm_calls,
            max_token_budget=llm_tokens,
        )
    else:
        llm = llm_client

    patch_track_b_episode_status(
        episode_id,
        {"status": "preparing", "stage": "preparing"},
        http_opener=http_opener,
        mask_stream=mask_stream,
        warn_stream=warn_stream,
    )

    try:
        # Stage 2: 4-Pass Script Engine (AST -> Chapters -> Critic -> PackagingKit)
        script_res = run_script_pipeline(config, llm, cache, out_dir=out_path)
        ast = script_res["ast"]
        chapters = sorted(script_res["chapters"], key=lambda ch: ch.chapter_index)
        packaging = script_res["packaging"]

        # Stage 3: Voice Synthesis, Alignment & 30fps Frame Quantization per chapter
        voice = voice_engine_instance or TrackBVoiceEngine(
            cache=cache,
            config=config,
            models_dir=models_dir,
            kokoro_fn=kokoro_fn,
            edge_fn=edge_fn,
            align_fn=align_fn,
        )

        cursor_frame = 0
        timelines: list[QuantizedChapterTimeline] = []
        chapter_wavs: list[Path] = []
        envelope_relpaths: dict[int, str] = {}

        for chapter in chapters:
            v_res = voice.compile_chapter_audio(
                chapter, out_dir=out_path, start_frame_offset=cursor_frame
            )
            timeline: QuantizedChapterTimeline = v_res["timeline"]
            cursor_frame += timeline.total_frames
            timelines.append(timeline)
            chapter_wavs.append(Path(v_res["chapter_wav"]))
            env_path = Path(v_res["envelope_path"]).resolve()
            try:
                env_rel = env_path.relative_to(out_path.resolve()).as_posix()
            except ValueError:
                env_rel = env_path.name
            envelope_relpaths[chapter.chapter_index] = env_rel

        # Stage 4 + Static Linter: Compile frozen VisualIR & storyboard
        resolver = media_resolver or TrackBMediaResolver(
            cache=cache,
            assets_dir=out_path / "assets",
            http_opener=http_opener,
            mask_stream=mask_stream,
        )
        resolved_mvp = False
        visual_res = build_visual_ir(
            config=config,
            ast=ast,
            chapters=chapters,
            timelines=timelines,
            llm=llm,
            cache=cache,
            out_dir=out_path,
            media_resolver=resolver,
            audio_dir=out_path,
            mvp_only=resolved_mvp,
            renderer_version=renderer_version,
        )
        visual_ir = visual_res["visual_ir"]
        lint_report = assert_visual_ir_valid(
            visual_ir,
            chapter_timelines=timelines,
            audio_dir=out_path,
            assets_root=out_path,
            mvp_only=resolved_mvp,
        )

        # CI Asset Reference Guard (fail fast before any CI render matrix starts)
        ci_violations = validate_ci_asset_refs(visual_ir)
        if ci_violations:
            raise DryRunPreviewError(
                "CI-readiness asset_ref guard failed: " + "; ".join(ci_violations[:5])
            )

        # Stitch narrator WAV temporarily for fast 640x360@10fps dry-run preview MP4
        preview_mp4_path = out_path / "dry_run_preview.mp4"
        fd_wav, tmp_wav_name = tempfile.mkstemp(
            prefix=".prepare_narrator_", suffix=".wav", dir=str(out_path)
        )
        os.close(fd_wav)
        tmp_narrator_wav = Path(tmp_wav_name)
        try:
            stitch_master_narrator_wav(chapter_wavs, tmp_narrator_wav)
            preview_info = build_dry_run_preview(
                visual_ir=visual_ir,
                master_audio_wav=tmp_narrator_wav,
                out_mp4=preview_mp4_path,
                assets_root=out_path,
                ffmpeg_bin=ffmpeg_bin,
                strict_ci_refs=True,
            )
        finally:
            tmp_narrator_wav.unlink(missing_ok=True)

        # Emit deterministic matrix_plan.json ordered by chapter_index
        shard_keys: dict[str, str] = visual_res["shard_keys"]
        manifest_by_ch = {
            int(entry["chapter_index"]): entry
            for entry in visual_ir.chapters_manifest
            if isinstance(entry, dict) and "chapter_index" in entry
        }
        matrix_plan: list[dict[str, Any]] = []
        for chapter in chapters:
            ch_idx = chapter.chapter_index
            m_entry = manifest_by_ch.get(ch_idx, {})
            matrix_plan.append(
                {
                    "chapter_index": ch_idx,
                    "shard_cache_key": str(
                        m_entry.get("shard_cache_key") or shard_keys[str(ch_idx)]
                    ),
                    "start_frame": int(m_entry.get("start_frame", 0)),
                    "duration_frames": int(m_entry.get("duration_frames", 0)),
                    "envelope_relpath": envelope_relpaths[ch_idx],
                }
            )
        matrix_plan.sort(key=lambda item: item["chapter_index"])

        matrix_plan_path = out_path / "matrix_plan.json"
        _atomic_write_json(matrix_plan_path, matrix_plan)

        packaging_path = out_path / "packaging_kit.json"
        if not packaging_path.is_file():
            _atomic_write_json(packaging_path, packaging.model_dump(mode="json"))

        prune_stats = cache.prune_shards(
            max_total_bytes=DEFAULT_CACHE_PRUNE_MAX_BYTES,
            max_age_days=DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS,
        )

        final_prep_status = "dry_run_ready" if config.dry_run_only else "rendering"
        supa_result = patch_track_b_episode_status(
            episode_id,
            {
                "status": final_prep_status,
                "stage": final_prep_status,
                "total_frames": visual_ir.total_frames,
                "chapter_count": len(chapters),
            },
            http_opener=http_opener,
            mask_stream=mask_stream,
            warn_stream=warn_stream,
        )

        summary = {
            "episode_slug": config.episode_slug,
            "channel_slug": config.channel_slug,
            "topic": config.topic,
            "target_duration_sec": config.target_duration_sec,
            "voice_engine": config.voice_engine,
            "whisper_model": config.whisper_model,
            "dry_run_only": config.dry_run_only,
            "total_frames": visual_ir.total_frames,
            "shard_count": len(matrix_plan),
            "matrix_plan": matrix_plan,
            "visual_ir_path": str(visual_res["visual_ir_path"]),
            "packaging_kit_path": str(packaging_path),
            "storyboard_html": str(visual_res["storyboard_html"]),
            "dry_run_preview_mp4": str(preview_mp4_path),
            "lint_passed": lint_report.passed,
            "lint_warning_count": len(lint_report.warnings),
            "cache_prune": prune_stats,
            "llm_stats": script_res["llm_stats"],
            "supabase_patch": supa_result,
        }
        summary_path = out_path / "prepare_summary.json"
        _atomic_write_json(summary_path, summary)

        if github_output_path is not None:
            matrix_json = json.dumps(
                matrix_plan, separators=(",", ":"), ensure_ascii=False
            )
            if "\n" in matrix_json or "\r" in matrix_json:
                raise ValueError("GITHUB_OUTPUT value for 'matrix_json' must be single-line")
            write_github_output(
                github_output_path,
                {
                    "matrix_json": matrix_json,
                    "episode_slug": config.episode_slug,
                    "dry_run_only": config.dry_run_only,
                    "total_frames": visual_ir.total_frames,
                    "shard_count": len(matrix_plan),
                },
            )

        return {
            **summary,
            "matrix_plan_path": str(matrix_plan_path),
            "prepare_summary_path": str(summary_path),
            "preview_info": preview_info,
        }
    except Exception as exc:
        patch_track_b_episode_status(
            episode_id,
            {
                "status": "failed",
                "stage": "failed",
                "error_log": scrub_text(f"prepare failed: {exc}", secret_values)[:4000],
            },
            http_opener=http_opener,
            mask_stream=mask_stream,
            warn_stream=warn_stream,
        )
        raise


def master_episode(
    *,
    workspace_dir: Path | str,
    shards_dir: Path | str | None = None,
    out_dir: Path | str,
    episode_id: str | None = None,
    release_url: str | None = None,
    release_video_url: str | None = None,
    dry_run_only: bool = False,
    music_bed: Path | str | None = None,
    strict_shard_parity: bool = False,
    ffmpeg_bin: str | None = None,
    ffprobe_bin: str | None = None,
    http_opener: Any | None = None,
    mask_stream: TextIO | None = None,
    warn_stream: TextIO | None = None,
) -> dict[str, Any]:
    """Run Stage 6 mastering, shard concat, faststart mux, chapters & ab_compare stitch."""
    from track_b.audio_master import (
        collect_sfx_events,
        concat_video_shards,
        generate_youtube_chapters,
        master_audio_two_pass_loudnorm,
        mix_three_layer_audio,
        mux_master_video,
        resolve_ffmpeg_bins,
        stitch_master_narrator_wav,
    )
    from track_b.schemas import ChapterScript, PackagingKit, VisualIR

    ws_path = Path(workspace_dir)
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    visual_ir_path = ws_path / "visual_ir.json"
    if not visual_ir_path.is_file():
        raise FileNotFoundError(f"Missing visual_ir.json in workspace: {visual_ir_path}")
    visual_ir = VisualIR.model_validate_json(visual_ir_path.read_text(encoding="utf-8"))
    validate_episode_slug(visual_ir.episode_slug)

    packaging: PackagingKit | None = None
    pkg_src = ws_path / "packaging_kit.json"
    if pkg_src.is_file():
        packaging = PackagingKit.model_validate_json(pkg_src.read_text(encoding="utf-8"))

    chapters_txt_path = out_path / "chapters.txt"
    marks, _, updated_pkg = generate_youtube_chapters(
        visual_ir, chapters_txt_path, packaging=packaging
    )
    if updated_pkg is not None:
        _atomic_write_bytes(
            out_path / "packaging_kit.json",
            (updated_pkg.model_dump_json(indent=2) + "\n").encode("utf-8"),
        )
    elif pkg_src.is_file():
        _copy_if_different(pkg_src, out_path / "packaging_kit.json")

    # Carry forward preview artifacts into out_dir if handoff lives elsewhere
    _copy_if_different(ws_path / "storyboard_preview.html", out_path / "storyboard_preview.html")
    _copy_if_different(ws_path / "dry_run_preview.mp4", out_path / "dry_run_preview.mp4")

    indexed_wavs = _discover_indexed_files(ws_path, _CHAPTER_WAV_RE, "workspace chapter WAV")
    ordered_wavs = [wav_path for _, wav_path in indexed_wavs]

    # Stitch side-by-side ab_compare audition WAVs whenever edge_andrew tracks exist
    ab_kokoro_path: Path | None = None
    ab_edge_path: Path | None = None
    edge_dir = ws_path / "ab_compare" / "edge_andrew"
    if edge_dir.is_dir():
        indexed_edge_wavs = _discover_indexed_files(
            edge_dir, _CHAPTER_WAV_RE, "ab_compare edge_andrew chapter WAV"
        )
        if indexed_edge_wavs:
            edge_wavs = [p for _, p in indexed_edge_wavs]
            if ordered_wavs:
                ab_kokoro_path = out_path / "ab_compare_kokoro.wav"
                stitch_master_narrator_wav(ordered_wavs, ab_kokoro_path)
            ab_edge_path = out_path / "ab_compare_edge_andrew.wav"
            stitch_master_narrator_wav(edge_wavs, ab_edge_path)

    final_mp4: Path | None = None
    final_size_bytes = 0
    final_sha256: str | None = None
    integrated_lufs: float | None = None
    true_peak_dbtp: float | None = None
    lra_val: float | None = None
    av_delta_ms: float | None = None
    concat_mode: str | None = None
    mux_info: dict[str, Any] | None = None
    loudness_info: dict[str, Any] | None = None

    if not dry_run_only:
        if not ordered_wavs:
            raise FileNotFoundError(
                f"No chapter_XX_voice.wav files found in workspace: {ws_path}"
            )
        if shards_dir is None:
            raise ValueError("--shards-dir is required unless --dry-run-only is set")

        shards_path = Path(shards_dir)
        indexed_shards = _discover_indexed_files(shards_path, _SHARD_MP4_RE, "shards")
        if not indexed_shards:
            raise FileNotFoundError(f"No shard_XX.mp4 files found in shards dir: {shards_path}")
        wav_indices = [idx for idx, _ in indexed_wavs]
        shard_indices = [idx for idx, _ in indexed_shards]
        if shard_indices != wav_indices:
            raise ValueError(
                f"Shard indices {shard_indices!r} do not match chapter WAV indices {wav_indices!r}"
            )
        ordered_shards = [p for _, p in indexed_shards]

        if ffmpeg_bin and ffprobe_bin:
            ff_bin, fp_bin = ffmpeg_bin, ffprobe_bin
        else:
            res_ff, res_fp = resolve_ffmpeg_bins()
            ff_bin = ffmpeg_bin or res_ff
            fp_bin = ffprobe_bin or res_fp

        narrator_wav = out_path / "master_narrator.wav"
        stitch_info = stitch_master_narrator_wav(ordered_wavs, narrator_wav)

        sfx_events: list[dict[str, Any]] = []
        chapters_json_path = ws_path / "chapters.json"
        if chapters_json_path.is_file():
            raw_ch = json.loads(chapters_json_path.read_text(encoding="utf-8"))
            ch_items = raw_ch["chapters"] if isinstance(raw_ch, dict) and "chapters" in raw_ch else raw_ch
            if isinstance(ch_items, dict):
                ch_items = [ch_items]
            chapters = [ChapterScript.model_validate(item) for item in ch_items]
            sfx_events = collect_sfx_events(visual_ir, chapters, out_path / "sfx_procedural")

        premaster_wav = out_path / "premaster_audio.wav"
        mix_three_layer_audio(
            narrator_wav,
            premaster_wav,
            ff_bin,
            music_bed_wav=music_bed,
            sfx_events=sfx_events,
            narrator_duration_sec=stitch_info["duration_sec"],
        )

        master_wav = out_path / "master_audio.wav"
        master_m4a = out_path / "master_audio.m4a"
        loudness_info = master_audio_two_pass_loudnorm(
            premaster_wav,
            master_wav,
            ff_bin,
            out_m4a=master_m4a,
        )
        integrated_lufs = float(loudness_info["integrated_lufs"])
        true_peak_dbtp = float(loudness_info["true_peak_dbtp"])
        lra_val = float(loudness_info["lra"])

        concat_video = out_path / "concat_video.mp4"
        concat_info = concat_video_shards(
            ordered_shards,
            concat_video,
            ff_bin,
            fp_bin,
            allow_normalize_fallback=not strict_shard_parity,
        )
        concat_mode = str(concat_info["mode"])

        final_mp4 = out_path / f"{visual_ir.episode_slug}.mp4"
        mux_info = mux_master_video(
            concat_video, master_wav, final_mp4, ff_bin, fp_bin
        )
        av_delta_ms = float(mux_info["av_delta_ms"])
        final_size_bytes = int(mux_info["size_bytes"])
        final_sha256 = sha256_file(final_mp4)

    status_value = "dry_run_ready" if dry_run_only else "ready"
    patch_fields: dict[str, Any] = {
        "status": status_value,
        "stage": status_value,
        "total_frames": visual_ir.total_frames,
        "chapter_count": len(marks),
    }
    if release_url:
        patch_fields["release_url"] = release_url
    if release_video_url:
        patch_fields["release_video_url"] = release_video_url

    supa_result = patch_track_b_episode_status(
        episode_id,
        patch_fields,
        http_opener=http_opener,
        mask_stream=mask_stream,
        warn_stream=warn_stream,
    )

    manifest = {
        "episode_slug": visual_ir.episode_slug,
        "dry_run_only": bool(dry_run_only),
        "chapter_count": len(marks),
        "total_frames": visual_ir.total_frames,
        "integrated_lufs": integrated_lufs,
        "true_peak_dbtp": true_peak_dbtp,
        "lra": lra_val,
        "av_delta_ms": av_delta_ms,
        "concat_mode": concat_mode,
        "file_size_bytes": final_size_bytes,
        "sha256": final_sha256,
        "final_mp4": str(final_mp4) if final_mp4 else None,
        "chapters_txt": str(chapters_txt_path),
        "ab_compare_kokoro_wav": str(ab_kokoro_path) if ab_kokoro_path else None,
        "ab_compare_edge_andrew_wav": str(ab_edge_path) if ab_edge_path else None,
        "release_url": release_url or None,
        "release_video_url": release_video_url or None,
        "supabase_patch": supa_result,
    }
    manifest_path = out_path / "master_manifest.json"
    _atomic_write_json(manifest_path, manifest)

    return {
        **manifest,
        "master_manifest_path": str(manifest_path),
        "loudness": loudness_info,
        "mux": mux_info,
    }


def _build_cli_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="track_b.pipeline_cli",
        description="Track-B Isolated 16:9 Documentary Pipeline Orchestrator CLI",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # Subcommand: prepare
    p_prep = subparsers.add_parser(
        "prepare",
        help="Run T2 script -> T3 voice -> T4 visual + linter -> CI asset guard -> dry-run preview & matrix plan.",
    )
    p_prep.add_argument("--topic", required=True, help="Documentary topic or thesis statement.")
    p_prep.add_argument(
        "--slug",
        required=True,
        help="Episode slug matching ^[a-z0-9]+(?:-[a-z0-9]+)*$.",
    )
    p_prep.add_argument(
        "--duration",
        type=int,
        default=None,
        help="Target duration in seconds (defaults to channel default or 105).",
    )
    p_prep.add_argument(
        "--voice-engine",
        choices=("kokoro", "edge_andrew", "ab_compare"),
        default=None,
        help="TTS voice engine mode (defaults to channel default or kokoro).",
    )
    p_prep.add_argument(
        "--channel-slug",
        default="",
        help="Optional Track-B channel profile slug to inject niche/tone/palette/learned rules.",
    )
    p_prep.add_argument(
        "--whisper-model",
        choices=("small.en", "base.en"),
        default="small.en",
        help="faster-whisper alignment model (default: small.en).",
    )
    p_prep.add_argument("--dry-run-only", action="store_true", help="Skip full Remotion render matrix.")
    p_prep.add_argument("--episode-id", default="", help="Optional Supabase track_b_episodes UUID.")
    p_prep.add_argument(
        "--out-dir",
        default=None,
        help="Handoff output workspace directory (default: out/track_b/<slug>).",
    )
    p_prep.add_argument(
        "--cache-dir",
        default=str(DEFAULT_CACHE_ROOT),
        help="Local ContentAddressedCache root (default: .cache/track_b).",
    )
    p_prep.add_argument("--models-dir", default=None, help="Optional TRACK_B_MODELS_DIR override.")
    p_prep.add_argument("--no-vault", action="store_true", help="Skip Supabase track_b_vault lookup.")
    p_prep.add_argument(
        "--github-output",
        default=None,
        help="Optional GITHUB_OUTPUT path for matrix_json, episode_slug, dry_run_only, total_frames, shard_count.",
    )

    # Subcommand: master
    p_master = subparsers.add_parser(
        "master",
        help="Run T6 stitch/mix/loudnorm/concat/mux/chapters + ab_compare stitch + master_manifest.json.",
    )
    p_master.add_argument("--workspace-dir", required=True, help="Handoff directory from prepare.")
    p_master.add_argument("--shards-dir", default=None, help="Directory containing rendered shard_XX.mp4 files.")
    p_master.add_argument("--out-dir", required=True, help="Output directory for final deliverables.")
    p_master.add_argument("--episode-id", default="", help="Optional Supabase track_b_episodes UUID.")
    p_master.add_argument("--release-url", default="", help="Optional GitHub Release URL.")
    p_master.add_argument("--release-video-url", default="", help="Optional direct MP4 download URL.")
    p_master.add_argument("--dry-run-only", action="store_true", help="Skip video shard concat/muxing.")
    p_master.add_argument("--music-bed", default=None, help="Optional custom ambient music bed WAV.")
    p_master.add_argument(
        "--strict-shard-parity",
        action="store_true",
        help="Fail if video shards differ instead of running normalized re-encode.",
    )

    # Subcommand: status-patch (pure stdlib; safe without pydantic)
    p_patch = subparsers.add_parser(
        "status-patch",
        help="Pure-stdlib graceful PATCH to public.track_b_episodes (no-op if episode-id empty or table absent).",
    )
    p_patch.add_argument("--episode-id", default="", help="Supabase track_b_episodes UUID.")
    p_patch.add_argument("--status", default=None, help="Episode status value to patch.")
    p_patch.add_argument("--stage", default=None, help="Episode stage value to patch.")
    p_patch.add_argument("--total-frames", type=int, default=None, help="Total rendered frames.")
    p_patch.add_argument("--chapter-count", type=int, default=None, help="Chapter count.")
    p_patch.add_argument("--video-url", default=None, help="Final video download URL.")
    p_patch.add_argument("--clear-video-url", action="store_true", help="Set video_url=null.")
    p_patch.add_argument("--release-url", default=None, help="GitHub Release URL.")
    p_patch.add_argument("--clear-release-url", action="store_true", help="Set release_url=null.")
    p_patch.add_argument("--release-video-url", default=None, help="Direct GitHub Release .mp4 download URL.")
    p_patch.add_argument("--clear-release-video-url", action="store_true", help="Set release_video_url=null.")
    p_patch.add_argument("--release-tag", default=None, help="GitHub Release tag name.")
    p_patch.add_argument("--clear-release-tag", action="store_true", help="Set release_tag=null.")
    p_patch.add_argument("--packaging-kit-file", default=None, help="Path to packaging_kit.json.")
    p_patch.add_argument("--chapters-file", default=None, help="Path to chapters.txt.")
    p_patch.add_argument("--master-manifest-file", default=None, help="Path to master_manifest.json.")
    p_patch.add_argument("--preview-url", default=None, help="Public dry_run_preview.mp4 URL.")
    p_patch.add_argument("--storyboard-url", default=None, help="Public storyboard_preview.html URL.")
    p_patch.add_argument("--thumb-url", default=None, help="Public thumb_0.png URL.")
    p_patch.add_argument(
        "--ab-compare-urls-json",
        default=None,
        help="JSON object mapping A/B voice audition URLs (e.g. kokoro, edge_andrew).",
    )
    p_patch.add_argument(
        "--storage-cleaned-at",
        default=None,
        help="UTC ISO timestamp (or 'now') for storage_cleaned_at.",
    )
    p_patch.add_argument("--error-log", default=None, help="Optional scrubbed error log message.")
    p_patch.add_argument("--clear-error", action="store_true", help="Set error_log=null.")

    # Subcommand: prune-local-cache (pure stdlib)
    p_prune = subparsers.add_parser(
        "prune-local-cache",
        help="Prune local .cache/track_b shard/stage entries while protecting models/.",
    )
    p_prune.add_argument(
        "--cache-dir",
        default=str(DEFAULT_CACHE_ROOT),
        help="Local ContentAddressedCache root (default: .cache/track_b).",
    )
    p_prune.add_argument(
        "--max-total-bytes",
        type=int,
        default=DEFAULT_CACHE_PRUNE_MAX_BYTES,
        help=f"Maximum retained shard/stage bytes (default: {DEFAULT_CACHE_PRUNE_MAX_BYTES}).",
    )
    p_prune.add_argument(
        "--max-age-days",
        type=int,
        default=DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS,
        help=f"Evict entries older than N days (default: {DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS}).",
    )

    return parser


def _read_optional_json_object(path_str: str | None, field_name: str) -> dict[str, Any] | None:
    if not path_str or not str(path_str).strip():
        return None
    path = Path(str(path_str).strip())
    if not path.is_file():
        return None
    try:
        raw = path.read_text(encoding="utf-8")
        if not raw.strip():
            return None
        parsed = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        _emit_warning(f"Skipping unreadable {field_name} ({path}): {exc}", (), None)
        return None
    if not isinstance(parsed, dict):
        _emit_warning(
            f"Skipping {field_name} ({path}): expected JSON object, got {type(parsed).__name__}",
            (),
            None,
        )
        return None
    return parsed


def _read_optional_text_file(path_str: str | None, field_name: str) -> str | None:
    if not path_str or not str(path_str).strip():
        return None
    path = Path(str(path_str).strip())
    if not path.is_file():
        return None
    try:
        content = path.read_text(encoding="utf-8").strip()
    except OSError as exc:
        _emit_warning(f"Skipping unreadable {field_name} ({path}): {exc}", (), None)
        return None
    return content or None


def _build_status_patch_fields(args: argparse.Namespace) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    if args.status is not None and args.status.strip():
        fields["status"] = args.status.strip()
    if getattr(args, "stage", None) is not None and args.stage.strip():
        fields["stage"] = args.stage.strip()
    if getattr(args, "total_frames", None) is not None:
        fields["total_frames"] = int(args.total_frames)
    if getattr(args, "chapter_count", None) is not None:
        fields["chapter_count"] = int(args.chapter_count)
    if args.clear_video_url:
        fields["video_url"] = None
    elif args.video_url is not None and args.video_url.strip():
        fields["video_url"] = args.video_url.strip()
    if args.clear_release_url:
        fields["release_url"] = None
    elif args.release_url is not None and args.release_url.strip():
        fields["release_url"] = args.release_url.strip()
    if getattr(args, "clear_release_video_url", False):
        fields["release_video_url"] = None
    elif getattr(args, "release_video_url", None) is not None and args.release_video_url.strip():
        fields["release_video_url"] = args.release_video_url.strip()
    if args.clear_release_tag:
        fields["release_tag"] = None
    elif args.release_tag is not None and args.release_tag.strip():
        fields["release_tag"] = args.release_tag.strip()

    for attr_name, col_name in (
        ("preview_url", "preview_url"),
        ("storyboard_url", "storyboard_url"),
        ("thumb_url", "thumb_url"),
    ):
        raw_url = getattr(args, attr_name, None)
        if raw_url is not None and str(raw_url).strip():
            fields[col_name] = str(raw_url).strip()

    pkg_data = _read_optional_json_object(
        getattr(args, "packaging_kit_file", None), "packaging_kit"
    )
    if pkg_data is not None:
        fields["packaging_kit"] = pkg_data

    chapters_text = _read_optional_text_file(
        getattr(args, "chapters_file", None), "chapters_txt"
    )
    if chapters_text is not None:
        fields["chapters_txt"] = chapters_text

    manifest_data = _read_optional_json_object(
        getattr(args, "master_manifest_file", None), "master_manifest"
    )
    if manifest_data is not None:
        fields["master_manifest"] = manifest_data
        if "total_frames" not in fields and isinstance(manifest_data.get("total_frames"), int):
            fields["total_frames"] = manifest_data["total_frames"]
        if "chapter_count" not in fields and isinstance(manifest_data.get("chapter_count"), int):
            fields["chapter_count"] = manifest_data["chapter_count"]

    raw_ab_json = getattr(args, "ab_compare_urls_json", None)
    if raw_ab_json is not None and str(raw_ab_json).strip():
        try:
            parsed_ab = json.loads(str(raw_ab_json).strip())
            if isinstance(parsed_ab, (dict, list)) and parsed_ab:
                fields["ab_compare_urls"] = parsed_ab
        except json.JSONDecodeError as exc:
            _emit_warning(f"Skipping invalid --ab-compare-urls-json: {exc}", (), None)

    if args.storage_cleaned_at is not None:
        raw_ts = args.storage_cleaned_at.strip()
        if raw_ts.lower() == "now":
            fields["storage_cleaned_at"] = datetime.now(timezone.utc).isoformat()
        elif raw_ts:
            fields["storage_cleaned_at"] = raw_ts
    if args.clear_error:
        fields["error_log"] = None
    elif args.error_log is not None:
        fields["error_log"] = args.error_log[:4000]
    return fields


def main(argv: list[str] | None = None) -> int:
    parser = _build_cli_parser()
    args = parser.parse_args(argv)

    if args.command == "prepare":
        valid_slug = validate_episode_slug(args.slug)
        out_dir = Path(args.out_dir) if args.out_dir else (Path("out") / "track_b" / valid_slug)
        result = prepare_episode(
            topic=args.topic,
            episode_slug=valid_slug,
            target_duration_sec=args.duration,
            voice_engine=args.voice_engine,
            whisper_model=args.whisper_model,
            dry_run_only=args.dry_run_only,
            episode_id=args.episode_id,
            channel_slug=(args.channel_slug or "").strip() or None,
            out_dir=out_dir,
            cache_dir=args.cache_dir,
            models_dir=args.models_dir,
            github_output_path=args.github_output,
            allow_vault=not args.no_vault,
        )
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 0

    if args.command == "master":
        result = master_episode(
            workspace_dir=args.workspace_dir,
            shards_dir=args.shards_dir,
            out_dir=args.out_dir,
            episode_id=args.episode_id,
            release_url=args.release_url or None,
            release_video_url=(getattr(args, "release_video_url", "") or None),
            dry_run_only=args.dry_run_only,
            music_bed=args.music_bed,
            strict_shard_parity=args.strict_shard_parity,
        )
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 0

    if args.command == "status-patch":
        fields = _build_status_patch_fields(args)
        result = patch_track_b_episode_status(args.episode_id, fields)
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 0

    if args.command == "prune-local-cache":
        result = prune_local_cache(
            cache_dir=args.cache_dir,
            max_total_bytes=args.max_total_bytes,
            max_age_days=args.max_age_days,
        )
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 0

    parser.error(f"Unknown command: {args.command}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "DEFAULT_CACHE_PRUNE_MAX_AGE_DAYS",
    "DEFAULT_CACHE_PRUNE_MAX_BYTES",
    "SUPABASE_PATCH_TIMEOUT_SEC",
    "main",
    "master_episode",
    "patch_track_b_episode_status",
    "prepare_episode",
    "prune_local_cache",
    "validate_episode_slug",
    "write_github_output",
]
