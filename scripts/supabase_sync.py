#!/usr/bin/env python3
"""
Athar Studio Supabase REST & Storage Sync Helper:
- `fetch`: fetches an episode row by UUID from `public.episodes`
- `update`: updates status, script_json, titles, or error_log on `public.episodes`
- `upload`: uploads lightweight cover.png to Storage bucket `athar-outputs`,
            accepts external GitHub Release `--video-url` (or uploads MP4 if `--video` is passed),
            and saves URLs + actual_duration_sec back to `public.episodes`.

Uses Python 3.11 stdlib only (`urllib`, `http.client`) with zero extra pip dependencies.
"""

import argparse
import http.client
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

from factory_paths import derive_book_slug, get_episode_workspace


BUCKET_NAME = "athar-outputs"


def get_supabase_config() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required.")
    return url, key


def supabase_rest_request(
    method: str,
    full_url: str,
    service_key: str,
    body_dict: Optional[Dict[str, Any]] = None,
) -> Any:
    data = json.dumps(body_dict, ensure_ascii=False).encode("utf-8") if body_dict is not None else None
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json; charset=utf-8",
        "Prefer": "return=representation",
    }
    req = urllib.request.Request(full_url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Supabase REST {method} {full_url} failed ({exc.code}): {err_body}")


def upload_storage_file(
    supabase_url: str,
    service_key: str,
    object_path: str,
    local_file: Path,
    content_type: str,
) -> str:
    if not local_file.is_file():
        raise FileNotFoundError(f"File to upload not found: {local_file}")

    parsed = urllib.parse.urlparse(supabase_url)
    host = parsed.netloc
    base_path = parsed.path.rstrip("/")
    target_path = f"{base_path}/storage/v1/object/{BUCKET_NAME}/{urllib.parse.quote(object_path, safe='/')}"
    file_size = local_file.stat().st_size

    last_err: Optional[Exception] = None
    for attempt in range(1, 4):
        conn = (
            http.client.HTTPSConnection(host, timeout=300)
            if parsed.scheme == "https"
            else http.client.HTTPConnection(host, timeout=300)
        )
        try:
            conn.putrequest("POST", target_path)
            conn.putheader("apikey", service_key)
            conn.putheader("Authorization", f"Bearer {service_key}")
            conn.putheader("Content-Type", content_type)
            conn.putheader("Content-Length", str(file_size))
            conn.putheader("x-upsert", "true")
            conn.putheader("cache-control", "60")
            conn.endheaders()

            with local_file.open("rb") as fh:
                while True:
                    chunk = fh.read(1024 * 1024)
                    if not chunk:
                        break
                    conn.send(chunk)

            resp = conn.getresponse()
            resp_body = resp.read().decode("utf-8", errors="replace")
            if 200 <= resp.status < 300:
                ts = int(time.time())
                return f"{supabase_url}/storage/v1/object/public/{BUCKET_NAME}/{object_path}?v={ts}"
            last_err = RuntimeError(
                f"Storage upload HTTP {resp.status} for {object_path}: {resp_body[:500]}"
            )
            if resp.status >= 500 and attempt < 3:
                time.sleep(2 * attempt)
                continue
            raise last_err
        except Exception as exc:
            last_err = exc
            if attempt < 3:
                time.sleep(2 * attempt)
                continue
            raise
        finally:
            conn.close()

    raise last_err or RuntimeError(f"Upload failed for {object_path}")


def cmd_fetch(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    q = urllib.parse.urlencode({"id": f"eq.{args.episode_id}", "select": "*"})
    rows = supabase_rest_request("GET", f"{supabase_url}/rest/v1/episodes?{q}", service_key)
    if not rows or not isinstance(rows, list):
        raise RuntimeError(f"Episode not found for id={args.episode_id}")

    episode = rows[0]
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(episode, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        print(json.dumps(episode, ensure_ascii=False, indent=2))


def _extract_unknown_column_name(err_text: str) -> Optional[str]:
    for pat in (
        r"Could not find the '([A-Za-z0-9_]+)' column",
        r'column "([A-Za-z0-9_]+)" of relation',
        r"column (?:[A-Za-z0-9_]+\.)?([A-Za-z0-9_]+) does not exist",
    ):
        m = re.search(pat, err_text)
        if m:
            return m.group(1)
    return None


def _derive_description_from_script(script_obj: Optional[Dict[str, Any]]) -> str:
    if not isinstance(script_obj, dict):
        return ""
    pk = script_obj.get("publish_kit") if isinstance(script_obj.get("publish_kit"), dict) else {}
    post_kit = script_obj.get("postKit") if isinstance(script_obj.get("postKit"), dict) else {}
    for cand in (
        script_obj.get("description"),
        pk.get("caption"),
        post_kit.get("caption"),
        script_obj.get("caption"),
        script_obj.get("youtube_description"),
        script_obj.get("summary"),
    ):
        s = str(cand or "").strip()
        if s:
            return s

    title = str(script_obj.get("title") or "").strip()
    subtitle = str(script_obj.get("subtitle") or "").strip()
    scenes = script_obj.get("scenes") if isinstance(script_obj.get("scenes"), list) else []
    snippets: list[str] = []
    for sc in scenes[:2]:
        if isinstance(sc, dict):
            txt = str(sc.get("displayText") or sc.get("narration") or sc.get("spokenText") or "").strip()
            if txt:
                snippets.append(txt)
    body = subtitle if len(subtitle.split()) >= 4 else " ".join(snippets).strip()
    parts = [p for p in (title, body) if p and (p == title or p not in title)]
    if not parts:
        return ""
    tags = post_kit.get("hashtags") if isinstance(post_kit.get("hashtags"), list) and post_kit.get("hashtags") else ["#أثر", "#علم_النفس", "#ملخص_كتاب"]
    tag_line = " ".join(str(t).strip() for t in tags[:5] if str(t).strip())
    joined = "\n\n".join(parts)
    return f"{joined}\n\n{tag_line}".strip() if tag_line else joined


def _extract_scene_image_fallback(script_obj: Optional[Dict[str, Any]]) -> str:
    if not isinstance(script_obj, dict):
        return ""
    covers = script_obj.get("covers") if isinstance(script_obj.get("covers"), dict) else {}
    for cand in (
        script_obj.get("thumbnail_url"),
        covers.get("coverAUrl"),
        covers.get("coverBUrl"),
        script_obj.get("customBookCoverUrl"),
    ):
        s = str(cand or "").strip()
        if s.startswith(("http://", "https://")):
            return s
    scenes = script_obj.get("scenes") if isinstance(script_obj.get("scenes"), list) else []
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        for key in ("selectedMediaUrl", "mediaUrl", "imageUrl", "photoUrl", "backgroundImage"):
            s = str(sc.get(key) or "").strip()
            if s.startswith(("http://", "https://")):
                return s
        for asset in sc.get("assets") or []:
            if isinstance(asset, dict):
                for akey in ("url", "source_url"):
                    s = str(asset.get(akey) or "").strip()
                    if s.startswith(("http://", "https://")):
                        return s
    return str(script_obj.get("contact_sheet_url") or "").strip()


def _patch_episode_with_optional(
    supabase_url: str,
    service_key: str,
    episode_id: str,
    core_payload: Dict[str, Any],
    optional_fields: Dict[str, Any],
) -> None:
    q = urllib.parse.urlencode({"id": f"eq.{episode_id}"})
    remaining_opt = dict(optional_fields) if optional_fields else {}
    while True:
        merged = {**core_payload, **remaining_opt} if remaining_opt else core_payload
        try:
            supabase_rest_request("PATCH", f"{supabase_url}/rest/v1/episodes?{q}", service_key, merged)
            return
        except RuntimeError as exc:
            err_s = str(exc)
            if remaining_opt and ("column" in err_s.lower() or "400" in err_s or "pgrst" in err_s.lower()):
                bad_col = _extract_unknown_column_name(err_s)
                if bad_col and bad_col in remaining_opt:
                    print(
                        f"[supabase-sync] Column '{bad_col}' unavailable on remote table; stripping and retrying PATCH.",
                        flush=True,
                    )
                    remaining_opt.pop(bad_col, None)
                    continue
                print(
                    f"[supabase-sync] Optional columns unavailable on remote table; retrying core payload ({exc})",
                    flush=True,
                )
                supabase_rest_request("PATCH", f"{supabase_url}/rest/v1/episodes?{q}", service_key, core_payload)
                return
            raise


def _insert_episode_with_optional(
    supabase_url: str,
    service_key: str,
    core_payload: Dict[str, Any],
    optional_fields: Dict[str, Any],
) -> Dict[str, Any]:
    remaining_opt = dict(optional_fields) if optional_fields else {}
    res = None
    while True:
        merged = {**core_payload, **remaining_opt} if remaining_opt else core_payload
        try:
            res = supabase_rest_request("POST", f"{supabase_url}/rest/v1/episodes", service_key, merged)
            break
        except RuntimeError as exc:
            err_s = str(exc)
            if remaining_opt and ("column" in err_s.lower() or "400" in err_s or "pgrst" in err_s.lower()):
                bad_col = _extract_unknown_column_name(err_s)
                if bad_col and bad_col in remaining_opt:
                    print(
                        f"[supabase-sync] Column '{bad_col}' unavailable on remote insert; stripping and retrying POST.",
                        flush=True,
                    )
                    remaining_opt.pop(bad_col, None)
                    continue
                print(
                    f"[supabase-sync] Optional columns unavailable on remote insert; retrying core payload ({exc})",
                    flush=True,
                )
                res = supabase_rest_request("POST", f"{supabase_url}/rest/v1/episodes", service_key, core_payload)
                break
            raise
    if isinstance(res, list) and res and isinstance(res[0], dict):
        return res[0]
    if isinstance(res, dict):
        return res
    raise RuntimeError(f"Unexpected response inserting episode row: {res!r}")


def cmd_update(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    payload: Dict[str, Any] = {}
    optional_fields: Dict[str, Any] = {}

    if args.status:
        payload["status"] = args.status
    if args.title is not None:
        payload["title"] = args.title
    if args.caption is not None:
        payload["caption"] = args.caption
    if args.pinned_comment is not None:
        payload["pinned_comment"] = args.pinned_comment
    if args.cover_headline is not None:
        payload["cover_headline"] = args.cover_headline
    if args.video_url is not None:
        payload["video_url"] = args.video_url
    if args.cover_url is not None:
        payload["cover_url"] = args.cover_url
    if args.actual_duration_sec is not None:
        payload["actual_duration_sec"] = args.actual_duration_sec
    if args.error_log is not None:
        cleaned_err = re.sub(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])", "", args.error_log).replace("\r", "")
        payload["error_log"] = cleaned_err[:8000]
    if args.error_log_file and Path(args.error_log_file).is_file():
        raw_err = Path(args.error_log_file).read_text(encoding="utf-8", errors="replace")
        cleaned_err = re.sub(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])", "", raw_err).replace("\r", "")
        payload["error_log"] = cleaned_err[-8000:]
    if args.clear_error:
        payload["error_log"] = None
    if args.script_json_file and Path(args.script_json_file).is_file():
        payload["script_json"] = json.loads(Path(args.script_json_file).read_text(encoding="utf-8"))
    if args.meta_file and Path(args.meta_file).is_file():
        meta = json.loads(Path(args.meta_file).read_text(encoding="utf-8"))
        for key in ("title", "cover_headline", "caption", "pinned_comment", "script_json"):
            if key in meta and meta[key] is not None:
                payload[key] = meta[key]
        if not payload.get("caption") and meta.get("description"):
            payload["caption"] = meta["description"]
        elif not payload.get("caption") and isinstance(meta.get("script_json"), dict):
            derived_desc = _derive_description_from_script(meta["script_json"])
            if derived_desc:
                payload["caption"] = derived_desc

        if meta.get("description") or payload.get("caption"):
            optional_fields["description"] = meta.get("description") or payload.get("caption")
        if meta.get("thumbnail_url"):
            optional_fields["thumbnail_url"] = meta["thumbnail_url"]
        if isinstance(meta.get("storyboard"), list) and meta["storyboard"]:
            optional_fields["storyboard"] = meta["storyboard"]
        elif isinstance(meta.get("script_json"), dict) and isinstance(meta["script_json"].get("scenes"), list) and meta["script_json"]["scenes"]:
            optional_fields["storyboard"] = meta["script_json"]["scenes"]

        for key in (
            "theme",
            "publish_kit",
            "book_slug",
            "episode_dna",
            "timeline_map",
            "forensic_diagnosis",
            "performance_tier",
            "composite_score",
            "file_number",
            "production_mode",
            "seamless_loop",
            "tone_intensity",
            "cliffhanger_ref_file",
            "source_episode_id",
            "jury_decision",
            "auto_generated",
            "user_prompt",
            "platform",
            "target_duration_sec",
            "contact_sheet_url",
            "blueprint_id",
            "episode_number",
            "pipeline_stage",
            "pipeline_telemetry",
            "github_run_id",
        ):
            if meta.get(key) is not None:
                optional_fields[key] = meta[key]
        raw_gh_run = os.environ.get("GITHUB_RUN_ID", "").strip()
        if raw_gh_run.isdigit():
            optional_fields.setdefault("github_run_id", int(raw_gh_run))
        sj_m = meta.get("script_json") if isinstance(meta.get("script_json"), dict) else {}
        if sj_m.get("pipeline_telemetry") is not None:
            optional_fields.setdefault("pipeline_telemetry", sj_m["pipeline_telemetry"])
        if sj_m.get("pipeline_stage"):
            optional_fields.setdefault("pipeline_stage", sj_m["pipeline_stage"])

    if not payload and not optional_fields:
        raise ValueError("No fields supplied to update.")

    target_ids = [eid.strip() for eid in str(args.episode_id or "").split(",") if eid.strip()]
    if not target_ids:
        raise ValueError("No valid episode IDs supplied to update.")

    for eid in target_ids:
        _patch_episode_with_optional(supabase_url, service_key, eid, payload, optional_fields)
        print(f"[supabase-sync] Updated episode {eid}: keys={list(payload.keys())}", flush=True)


def cmd_save_shorts(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    bundle = json.loads(Path(args.shorts_file).read_text(encoding="utf-8"))
    shorts = bundle.get("shorts") or []
    if not isinstance(shorts, list) or not shorts:
        raise ValueError("Shorts bundle JSON contains no valid 'shorts' list.")

    target_ids = [tid.strip() for tid in str(args.target_ids or "").split(",") if tid.strip()]
    saved_ids: list[str] = []

    for idx, short in enumerate(shorts):
        if not isinstance(short, dict):
            continue
        sj = short.get("script_json") if isinstance(short.get("script_json"), dict) else {}
        if args.parent_id:
            sj["parentEpisodeId"] = args.parent_id
        sj["extractIndex"] = idx + 1

        core_payload: Dict[str, Any] = {
            "platform": "tiktok",
            "target_duration_sec": int(short.get("target_duration_sec") or 28),
            "user_prompt": str(short.get("user_prompt") or short.get("title") or "مقطع قصير"),
            "status": "script_ready",
            "title": short.get("title"),
            "cover_headline": short.get("cover_headline"),
            "caption": short.get("caption"),
            "pinned_comment": short.get("pinned_comment"),
            "script_json": sj,
            "error_log": None,
        }
        optional_fields: Dict[str, Any] = {}
        for opt_k in (
            "theme",
            "publish_kit",
            "book_slug",
            "episode_dna",
            "timeline_map",
            "file_number",
            "production_mode",
            "seamless_loop",
            "tone_intensity",
            "cliffhanger_ref_file",
            "source_episode_id",
            "jury_decision",
            "auto_generated",
        ):
            if short.get(opt_k) is not None:
                optional_fields[opt_k] = short[opt_k]

        if idx < len(target_ids):
            tid = target_ids[idx]
            resolved_slug = f"{str(short.get('slug') or f'athar-tt-{int(time.time())}-{idx + 1}')}-{tid[:4]}"
            sj["slug"] = resolved_slug
            core_payload["slug"] = resolved_slug
            _patch_episode_with_optional(supabase_url, service_key, tid, core_payload, optional_fields)
            saved_ids.append(tid)
            print(f"[supabase-sync] Saved extracted Short #{idx + 1} -> existing episode {tid}", flush=True)
        else:
            insert_core = {**core_payload, "slug": str(short.get("slug") or f"athar-tt-{int(time.time())}-{idx + 1}")}
            try:
                rows = supabase_rest_request(
                    "POST",
                    f"{supabase_url}/rest/v1/episodes",
                    service_key,
                    {**insert_core, **optional_fields},
                )
            except RuntimeError as exc:
                if optional_fields and ("column" in str(exc).lower() or "400" in str(exc) or "pgrst" in str(exc).lower()):
                    rows = supabase_rest_request(
                        "POST",
                        f"{supabase_url}/rest/v1/episodes",
                        service_key,
                        insert_core,
                    )
                else:
                    raise
            if isinstance(rows, list) and rows:
                new_id = str(rows[0].get("id") or "")
                saved_ids.append(new_id)
                print(f"[supabase-sync] Inserted extracted Short #{idx + 1} -> {new_id}", flush=True)

    print(f"[supabase-sync] Saved {len(saved_ids)} extracted Shorts.", flush=True)


def cmd_upload(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    slug = args.slug.strip()
    if not slug:
        raise ValueError("--slug is required for upload")

    patch_payload: Dict[str, Any] = {
        "status": "completed",
        "error_log": None,
    }

    script_obj: Optional[Dict[str, Any]] = None
    if args.script and Path(args.script).is_file():
        script_obj = json.loads(Path(args.script).read_text(encoding="utf-8"))

    if args.video_url:
        patch_payload["video_url"] = args.video_url.strip()
    elif args.video:
        video_path = Path(args.video)
        ctype = mimetypes.guess_type(str(video_path))[0] or "video/mp4"
        print(f"[supabase-sync] Uploading {video_path} ({video_path.stat().st_size} bytes)...", flush=True)
        patch_payload["video_url"] = upload_storage_file(
            supabase_url, service_key, f"{slug}/video.mp4", video_path, ctype
        )

    book_slug = derive_book_slug(script_obj or {"slug": slug})
    folder_prefix = f"episodes/{book_slug}/{args.episode_id}"

    cover_a_url = ""
    cover_b_url = ""
    cover_c_url = ""
    cover_main_url = ""
    fallback_cover_url = str(getattr(args, "fallback_cover_url", "") or "").strip()

    def _safe_upload_cover(obj_path: str, local_path: Path, label: str) -> str:
        ctype = mimetypes.guess_type(str(local_path))[0] or "image/png"
        print(f"[supabase-sync] Uploading {label} {local_path} ({local_path.stat().st_size} bytes)...", flush=True)
        try:
            return upload_storage_file(supabase_url, service_key, obj_path, local_path, ctype)
        except Exception as exc:
            if fallback_cover_url:
                print(f"[supabase-sync] Warning: Storage upload failed for {label} ({exc}); falling back to release cover URL.", flush=True)
                return ""
            raise

    if args.cover_url:
        cover_a_url = args.cover_url.strip()
        cover_main_url = cover_a_url
    if args.cover_a and Path(args.cover_a).is_file():
        cover_a_url = _safe_upload_cover(
            f"{folder_prefix}/renders/cover_a.png",
            Path(args.cover_a),
            "Cover A",
        ) or cover_a_url
    if args.cover_b and Path(args.cover_b).is_file():
        cover_b_url = _safe_upload_cover(
            f"{folder_prefix}/renders/cover_b.png",
            Path(args.cover_b),
            "Cover B",
        ) or cover_b_url
    if getattr(args, "cover_c", "") and Path(args.cover_c).is_file():
        cover_c_url = _safe_upload_cover(
            f"{folder_prefix}/renders/cover_c.png",
            Path(args.cover_c),
            "Cover C",
        ) or cover_c_url

    release_manifest: Dict[str, Any] = {}
    rm_path = str(getattr(args, "release_manifest", "") or "").strip()
    if rm_path and Path(rm_path).is_file():
        try:
            loaded_rm = json.loads(Path(rm_path).read_text(encoding="utf-8"))
            if isinstance(loaded_rm, dict):
                release_manifest = loaded_rm
        except Exception as exc:
            print(f"[supabase-sync] Non-fatal: invalid release manifest ({exc})", flush=True)

    qa_report: Dict[str, Any] = {}
    qa_path = str(getattr(args, "qa_report", "") or "").strip()
    if qa_path and Path(qa_path).is_file():
        try:
            loaded_qa = json.loads(Path(qa_path).read_text(encoding="utf-8"))
            if isinstance(loaded_qa, dict):
                qa_report = loaded_qa
        except Exception as exc:
            print(f"[supabase-sync] Non-fatal: invalid QA report ({exc})", flush=True)

    spinoffs_list: list[Dict[str, Any]] = []
    sp_path = str(getattr(args, "spinoffs_manifest", "") or "").strip()
    if sp_path and Path(sp_path).is_file():
        try:
            loaded_sp = json.loads(Path(sp_path).read_text(encoding="utf-8"))
            if isinstance(loaded_sp, list):
                spinoffs_list = [x for x in loaded_sp if isinstance(x, dict)]
        except Exception as exc:
            print(f"[supabase-sync] Non-fatal: invalid spinoffs manifest ({exc})", flush=True)

    rel_tag = str(release_manifest.get("tag") or "").strip()
    rel_assets = [a for a in (release_manifest.get("assets") or []) if isinstance(a, dict)]
    rel_by_name = {str(a.get("name")): a for a in rel_assets if a.get("name")}
    if not cover_a_url and "cover_a.png" in rel_by_name:
        cover_a_url = str(rel_by_name["cover_a.png"].get("download_url") or "")
    if not cover_b_url and "cover_b.png" in rel_by_name:
        cover_b_url = str(rel_by_name["cover_b.png"].get("download_url") or "")
    if not cover_c_url and "cover_c.png" in rel_by_name:
        cover_c_url = str(rel_by_name["cover_c.png"].get("download_url") or "")

    main_asset = rel_by_name.get(f"{slug}.mp4")
    main_size_bytes = int(main_asset.get("size_bytes") or 0) if main_asset else 0
    bundle_spinoffs: list[Dict[str, Any]] = []
    for sp in spinoffs_list:
        sp_mp4_name = Path(str(sp.get("output_mp4") or "")).name
        sp_asset = rel_by_name.get(sp_mp4_name) or {}
        if sp_asset or sp_mp4_name:
            bundle_spinoffs.append(
                {
                    "spinoff_id": sp.get("spinoff_id"),
                    "slug": sp.get("slug"),
                    "title": sp.get("title"),
                    "duration_sec": sp.get("total_duration_sec") or sp.get("duration_sec"),
                    "asset_name": sp_mp4_name,
                    "download_url": sp_asset.get("download_url") or "",
                    "proxy_url": sp_asset.get("proxy_url") or (
                        f"/api/download-asset?tag={urllib.parse.quote(rel_tag, safe='')}&asset={urllib.parse.quote(sp_mp4_name, safe='')}"
                        if rel_tag and sp_mp4_name
                        else ""
                    ),
                    "size_bytes": sp_asset.get("size_bytes") or sp.get("size_bytes") or 0,
                    "size_mb": sp_asset.get("size_mb") or sp.get("size_mb") or 0,
                }
            )
    qa_sheet_asset = rel_by_name.get(f"{slug}-qa-3x2.jpg") or {}
    bundle_assets: Dict[str, Any] = {
        "release_tag": rel_tag,
        "main_video": {
            "name": f"{slug}.mp4",
            "download_url": patch_payload.get("video_url") or (main_asset or {}).get("download_url") or "",
            "proxy_url": (main_asset or {}).get("proxy_url") or (
                f"/api/download-asset?tag={urllib.parse.quote(rel_tag, safe='')}&asset={urllib.parse.quote(f'{slug}.mp4', safe='')}"
                if rel_tag
                else ""
            ),
            "size_bytes": main_size_bytes,
            "size_mb": round(main_size_bytes / (1024 * 1024), 2) if main_size_bytes else 0,
        },
        "covers": {
            "A": {"url": cover_a_url, "asset_name": "cover_a.png", "tag": rel_tag},
            **({"B": {"url": cover_b_url, "asset_name": "cover_b.png", "tag": rel_tag}} if cover_b_url else {}),
            **({"C": {"url": cover_c_url, "asset_name": "cover_c.png", "tag": rel_tag}} if cover_c_url else {}),
        },
        "spinoffs": bundle_spinoffs,
        "qa_contact_sheet_url": qa_sheet_asset.get("download_url") or "",
        "qa_contact_sheet_proxy_url": qa_sheet_asset.get("proxy_url") or "",
    }
    if args.cover and Path(args.cover).is_file() and not cover_main_url:
        # Upload canonical cover only when not already identical to Cover A/B upload, or when A/B absent
        if not (cover_a_url or cover_b_url):
            cover_main_url = _safe_upload_cover(
                f"{folder_prefix}/renders/cover.png",
                Path(args.cover),
                "Cover",
            )

    winning_cover_url = cover_main_url or cover_a_url or cover_b_url
    if isinstance(script_obj, dict):
        jury = script_obj.get("jury_decision")
        if isinstance(jury, dict) and str(jury.get("winning_cover_variant") or "").upper() == "B" and cover_b_url:
            winning_cover_url = cover_b_url
        elif cover_a_url:
            winning_cover_url = cover_a_url

    if not winning_cover_url and fallback_cover_url:
        winning_cover_url = fallback_cover_url
    if not winning_cover_url:
        winning_cover_url = _extract_scene_image_fallback(script_obj)
    if winning_cover_url:
        patch_payload["cover_url"] = winning_cover_url

    if args.actual_duration_sec is not None:
        patch_payload["actual_duration_sec"] = args.actual_duration_sec

    ws_paths = get_episode_workspace(book_slug, args.episode_id, create=True)
    for meta_name in ("manifest.json", "timeline_map.json"):
        local_meta = ws_paths["root"] / meta_name
        if local_meta.is_file():
            try:
                upload_storage_file(
                    supabase_url,
                    service_key,
                    f"{folder_prefix}/{meta_name}",
                    local_meta,
                    "application/json",
                )
            except Exception as exc:
                print(f"[supabase-sync] Non-fatal: skipped uploading {meta_name} ({exc})", flush=True)

    resolved_description = ""
    if isinstance(script_obj, dict):
        if script_obj.get("title") and str(script_obj["title"]).strip():
            patch_payload["title"] = str(script_obj["title"]).strip()
        if script_obj.get("coverHeadline") and str(script_obj["coverHeadline"]).strip():
            patch_payload["cover_headline"] = str(script_obj["coverHeadline"]).strip()
        resolved_description = _derive_description_from_script(script_obj)
        if resolved_description:
            patch_payload["caption"] = resolved_description
            script_obj["description"] = resolved_description
        pk_obj = script_obj.get("publish_kit") if isinstance(script_obj.get("publish_kit"), dict) else {}
        post_obj = script_obj.get("postKit") if isinstance(script_obj.get("postKit"), dict) else {}
        pinned = str(pk_obj.get("pinned_comment") or post_obj.get("pinnedComment") or "").strip()
        if pinned:
            patch_payload["pinned_comment"] = pinned

        resolved_bp = str(
            script_obj.get("blueprint_id")
            or script_obj.get("blueprint")
            or ("athar_youtube_ar" if str(script_obj.get("platform") or "").strip().lower() == "youtube" else "athar_tiktok_ar")
        ).strip()
        resolved_plat = "youtube" if (str(script_obj.get("platform") or "").strip().lower() == "youtube" or resolved_bp == "athar_youtube_ar") else "tiktok"
        patch_payload["platform"] = resolved_plat
        script_obj["platform"] = resolved_plat
        script_obj["blueprint_id"] = resolved_bp
        if cover_a_url or cover_b_url or cover_c_url or winning_cover_url:
            covers_meta = script_obj.get("covers") if isinstance(script_obj.get("covers"), dict) else {}
            if cover_a_url:
                covers_meta["coverAUrl"] = cover_a_url
            if cover_b_url:
                covers_meta["coverBUrl"] = cover_b_url
            if cover_c_url:
                covers_meta["coverCUrl"] = cover_c_url
            script_obj["covers"] = covers_meta
            if winning_cover_url:
                script_obj["thumbnail_url"] = winning_cover_url
        script_obj["workflow_stage"] = "completed"
        script_obj["bundle_assets"] = bundle_assets
        if qa_report:
            script_obj["qa_report"] = qa_report
            if qa_report.get("art_director_score") is not None:
                script_obj["qa_score"] = qa_report["art_director_score"]
        if qa_sheet_asset.get("download_url"):
            script_obj["contact_sheet_url"] = qa_sheet_asset["download_url"]
        script_obj["book_slug"] = book_slug
        patch_payload["script_json"] = script_obj

    optional_fields: Dict[str, Any] = {
        "book_slug": book_slug,
        "bundle_assets": bundle_assets,
    }
    if cover_c_url:
        optional_fields["cover_c_url"] = cover_c_url
    if qa_report:
        optional_fields["qa_verdict"] = qa_report
        if qa_report.get("art_director_score") is not None:
            optional_fields["qa_score"] = qa_report["art_director_score"]
    if winning_cover_url:
        optional_fields["thumbnail_url"] = winning_cover_url
    if resolved_description:
        optional_fields["description"] = resolved_description
    if cover_a_url:
        optional_fields["cover_a_url"] = cover_a_url
    if cover_b_url:
        optional_fields["cover_b_url"] = cover_b_url
    if args.theme:
        optional_fields["theme"] = args.theme.strip()
    elif isinstance(script_obj, dict) and script_obj.get("theme"):
        optional_fields["theme"] = str(script_obj["theme"]).strip()
    if isinstance(script_obj, dict):
        if script_obj.get("blueprint_id"):
            optional_fields["blueprint_id"] = str(script_obj["blueprint_id"]).strip()
        if isinstance(script_obj.get("scenes"), list) and script_obj["scenes"]:
            optional_fields["storyboard"] = script_obj["scenes"]
        ep_num_raw = script_obj.get("file_number") if script_obj.get("file_number") is not None else script_obj.get("episode_number")
        try:
            if ep_num_raw is not None and int(ep_num_raw) > 0:
                ep_num_int = int(ep_num_raw)
                script_obj["file_number"] = ep_num_int
                script_obj["episode_number"] = ep_num_int
                optional_fields["file_number"] = ep_num_int
                optional_fields["episode_number"] = ep_num_int
        except Exception:
            pass
        for opt_k in (
            "publish_kit",
            "episode_dna",
            "timeline_map",
            "file_number",
            "production_mode",
            "seamless_loop",
            "tone_intensity",
            "cliffhanger_ref_file",
            "source_episode_id",
            "jury_decision",
            "auto_generated",
            "contact_sheet_url",
            "pipeline_stage",
            "pipeline_telemetry",
            "github_run_id",
        ):
            if script_obj.get(opt_k) is not None:
                optional_fields[opt_k] = script_obj[opt_k]
        raw_gh_run = os.environ.get("GITHUB_RUN_ID", "").strip()
        if raw_gh_run.isdigit():
            optional_fields.setdefault("github_run_id", int(raw_gh_run))
        if "contact_sheet_url" not in optional_fields:
            cc = script_obj.get("critic_council_report") if isinstance(script_obj.get("critic_council_report"), dict) else {}
            vc = cc.get("visual_critic") if isinstance(cc.get("visual_critic"), dict) else {}
            if vc.get("contact_sheet_url"):
                optional_fields["contact_sheet_url"] = vc["contact_sheet_url"]
                script_obj["contact_sheet_url"] = vc["contact_sheet_url"]
        if not patch_payload.get("cover_url") and optional_fields.get("contact_sheet_url"):
            patch_payload["cover_url"] = optional_fields["contact_sheet_url"]
            optional_fields["thumbnail_url"] = optional_fields["contact_sheet_url"]

    _patch_episode_with_optional(supabase_url, service_key, args.episode_id, patch_payload, optional_fields)
    print(f"[supabase-sync] Completed upload & synced episode {args.episode_id}", flush=True)


def cmd_create_from_meta(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    meta_file = Path(args.meta_file)
    if not meta_file.is_file():
        raise FileNotFoundError(f"Meta file not found: {meta_file}")
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    if meta.get("halted"):
        raise RuntimeError("Refusing to create episode row from a halted approval-gate metadata payload.")

    slug = str(meta.get("slug") or f"athar-{int(time.time())}").strip()
    core_payload: Dict[str, Any] = {
        "slug": slug,
        "user_prompt": str(meta.get("user_prompt") or meta.get("title") or slug).strip(),
        "platform": str(meta.get("platform") or "tiktok").strip(),
        "target_duration_sec": int(meta.get("target_duration_sec") or 30),
        "status": str(args.status or "script_ready").strip(),
    }
    for key in ("title", "cover_headline", "caption", "pinned_comment", "script_json"):
        if meta.get(key) is not None:
            core_payload[key] = meta[key]
    if not core_payload.get("caption") and meta.get("description"):
        core_payload["caption"] = meta["description"]
    elif not core_payload.get("caption") and isinstance(meta.get("script_json"), dict):
        derived_desc = _derive_description_from_script(meta["script_json"])
        if derived_desc:
            core_payload["caption"] = derived_desc

    optional_fields: Dict[str, Any] = {}
    if meta.get("description") or core_payload.get("caption"):
        optional_fields["description"] = meta.get("description") or core_payload.get("caption")
    if meta.get("thumbnail_url"):
        optional_fields["thumbnail_url"] = meta["thumbnail_url"]
    if isinstance(meta.get("storyboard"), list) and meta["storyboard"]:
        optional_fields["storyboard"] = meta["storyboard"]
    elif isinstance(meta.get("script_json"), dict) and isinstance(meta["script_json"].get("scenes"), list) and meta["script_json"]["scenes"]:
        optional_fields["storyboard"] = meta["script_json"]["scenes"]
    for key in (
        "theme",
        "publish_kit",
        "book_slug",
        "episode_dna",
        "timeline_map",
        "forensic_diagnosis",
        "performance_tier",
        "composite_score",
        "file_number",
        "production_mode",
        "seamless_loop",
        "tone_intensity",
        "cliffhanger_ref_file",
        "source_episode_id",
        "jury_decision",
        "auto_generated",
        "contact_sheet_url",
        "blueprint_id",
        "episode_number",
        "pipeline_stage",
        "pipeline_telemetry",
        "github_run_id",
    ):
        if meta.get(key) is not None:
            optional_fields[key] = meta[key]
    raw_gh_run = os.environ.get("GITHUB_RUN_ID", "").strip()
    if raw_gh_run.isdigit():
        optional_fields.setdefault("github_run_id", int(raw_gh_run))

    row = _insert_episode_with_optional(supabase_url, service_key, core_payload, optional_fields)
    result = {"id": str(row.get("id") or ""), "slug": str(row.get("slug") or slug)}
    if args.out_json:
        out_p = Path(args.out_json)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[supabase-sync] Created episode id={result['id']} slug={result['slug']}", flush=True)


def cmd_cleanup_hunt(args: argparse.Namespace) -> None:
    eid = str(args.episode_id or "").strip()
    if not eid:
        print("[supabase-sync] cleanup-hunt: empty episode_id, nothing to remove.", flush=True)
        return
    supabase_url, service_key = get_supabase_config()
    q = urllib.parse.urlencode({"id": f"eq.{eid}", "select": "id,status,script_json"})
    rows = supabase_rest_request("GET", f"{supabase_url}/rest/v1/episodes?{q}", service_key)
    if not isinstance(rows, list) or not rows:
        print(f"[supabase-sync] cleanup-hunt: episode {eid} not found.", flush=True)
        return
    row = rows[0] if isinstance(rows[0], dict) else {}
    sj = row.get("script_json") if isinstance(row.get("script_json"), dict) else {}
    scenes = sj.get("scenes") if isinstance(sj.get("scenes"), list) else []
    status_val = str(row.get("status") or "").strip()
    if scenes or status_val not in ("drafting", "pending", ""):
        print(
            f"[supabase-sync] cleanup-hunt: preserving episode {eid} (status={status_val}, scenes={len(scenes)}).",
            flush=True,
        )
        return
    del_q = urllib.parse.urlencode({"id": f"eq.{eid}"})
    supabase_rest_request("DELETE", f"{supabase_url}/rest/v1/episodes?{del_q}", service_key)
    print(f"[supabase-sync] cleanup-hunt: removed temporary hunt placeholder {eid}.", flush=True)


def cmd_save_draft(args: argparse.Namespace) -> None:
    """
    Save Stage 1 draft manifest, Gemini TTS preview audio, 3 Test & Compare covers (A/B/C),
    and B-roll/archival thumbnail strip to Supabase. Sets `status='awaiting_approval'` and
    gracefully falls back to `status='script_ready'` if the remote CHECK constraint lacks it.
    """
    supabase_url, service_key = get_supabase_config()
    ep_id = args.episode_id.strip()
    slug = args.slug.strip()
    script_obj = json.loads(Path(args.script).read_text(encoding="utf-8"))
    rel_manifest = json.loads(Path(args.release_manifest).read_text(encoding="utf-8")) if (args.release_manifest and Path(args.release_manifest).is_file()) else {}
    rel_tag = str(rel_manifest.get("tag") or f"draft-{ep_id}")
    rel_assets = [a for a in (rel_manifest.get("assets") or []) if isinstance(a, dict)]
    by_name = {str(a.get("name")): a for a in rel_assets if a.get("name")}

    def _asset_info(name: str) -> Dict[str, Any]:
        hit = by_name.get(name) or {}
        return {
            "name": name,
            "tag": rel_tag,
            "download_url": hit.get("download_url") or "",
            "proxy_url": hit.get("proxy_url") or (
                f"/api/download-asset?tag={urllib.parse.quote(rel_tag, safe='')}&asset={urllib.parse.quote(name, safe='')}"
            ),
            "size_bytes": hit.get("size_bytes") or 0,
        }

    cover_a = _asset_info("cover_a.png") if "cover_a.png" in by_name else None
    cover_b = _asset_info("cover_b.png") if "cover_b.png" in by_name else None
    cover_c = _asset_info("cover_c.png") if "cover_c.png" in by_name else None
    audio_info = _asset_info("voice.mp3") if "voice.mp3" in by_name else None
    wt_info = _asset_info("word_timings.json") if "word_timings.json" in by_name else None

    storyboard_entries: list[Dict[str, Any]] = []
    sb_candidates = [
        Path("out") / f"{slug}-storyboard.json",
        Path(args.script).parent / "storyboard.json",
    ]
    for sb_cand in sb_candidates:
        if sb_cand.is_file():
            try:
                loaded_sb = json.loads(sb_cand.read_text(encoding="utf-8"))
                if isinstance(loaded_sb, list) and loaded_sb:
                    storyboard_entries = [x for x in loaded_sb if isinstance(x, dict)]
                    break
            except Exception:
                pass
    if not storyboard_entries:
        running_s = 0.0
        for s_idx, sc in enumerate(script_obj.get("scenes") or []):
            if not isinstance(sc, dict):
                continue
            s_dur = float(sc.get("estimatedDurationSec") or 4.0)
            storyboard_entries.append(
                {
                    "scene_index": s_idx,
                    "scene_id": sc.get("id") or f"Scene{s_idx + 1:02d}",
                    "start_sec": round(running_s, 3),
                    "end_sec": round(running_s + s_dur, 3),
                    "spoken_text": str(sc.get("displayText") or sc.get("display_text") or sc.get("narration") or ""),
                    "visual_mode": str(sc.get("visual_mode") or "editorial_scene"),
                    "source_provider": str(sc.get("source_provider") or ""),
                    "literal_prop_prompt": str(sc.get("literal_prop_prompt") or ""),
                    "broll_query": str(sc.get("broll_query") or sc.get("visual_search_query_en") or ""),
                    "media_url": str(sc.get("media_url") or sc.get("mediaPath") or sc.get("imageUrl") or ""),
                    "cutout_url": str(sc.get("cutout_url") or ""),
                    "bg_blur_url": str(sc.get("bg_blur_url") or ""),
                    "video_url": str(sc.get("video_url") or ""),
                    "collage_accent": str(sc.get("collage_accent") or "gold"),
                    "stamp_text": sc.get("stamp_text"),
                    "highlight_words": list(sc.get("highlight_words") or sc.get("highlightWords") or []),
                    "station_label": str(sc.get("station_label") or ""),
                }
            )
            running_s += s_dur

    draft_manifest: Dict[str, Any] = {
        "release_tag": rel_tag,
        "slug": slug,
        "fast_test_45s": bool(script_obj.get("fast_test_45s")),
        "hook": str(
            (script_obj.get("hunter_brief") or {}).get("contrarian_hook_seed")
            or (script_obj.get("scenes") or [{}])[0].get("displayText")
            or script_obj.get("title")
            or ""
        ),
        "angle": str((script_obj.get("hunter_brief") or {}).get("hidden_mechanism") or script_obj.get("subtitle") or ""),
        "audio_preview": audio_info,
        "word_timings_asset": wt_info,
        "covers": {
            **({"A": cover_a} if cover_a else {}),
            **({"B": cover_b} if cover_b else {}),
            **({"C": cover_c} if cover_c else {}),
        },
        "scene_thumbnails": list(script_obj.get("scene_preview_thumbnails") or [])[:12],
        "storyboard": storyboard_entries,
        "saved_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    script_obj["workflow_stage"] = "awaiting_approval"
    script_obj["draft_manifest"] = draft_manifest
    if storyboard_entries:
        script_obj["storyboard"] = storyboard_entries
    covers_meta = script_obj.get("covers") if isinstance(script_obj.get("covers"), dict) else {}
    if cover_a and cover_a["download_url"]:
        covers_meta["coverAUrl"] = cover_a["download_url"]
    if cover_b and cover_b["download_url"]:
        covers_meta["coverBUrl"] = cover_b["download_url"]
    if cover_c and cover_c["download_url"]:
        covers_meta["coverCUrl"] = cover_c["download_url"]
    script_obj["covers"] = covers_meta

    core_payload: Dict[str, Any] = {
        "status": "awaiting_approval",
        "title": str(script_obj.get("title") or slug),
        "cover_headline": str(script_obj.get("cover_a_headline") or script_obj.get("coverHeadline") or script_obj.get("title") or slug),
        "script_json": script_obj,
        "error_log": None,
    }
    if cover_a and cover_a["download_url"]:
        core_payload["cover_url"] = cover_a["download_url"]

    optional_fields: Dict[str, Any] = {
        "draft_manifest": draft_manifest,
        **({"cover_a_url": cover_a["download_url"]} if cover_a and cover_a["download_url"] else {}),
        **({"cover_b_url": cover_b["download_url"]} if cover_b and cover_b["download_url"] else {}),
        **({"cover_c_url": cover_c["download_url"]} if cover_c and cover_c["download_url"] else {}),
    }

    try:
        _patch_episode_with_optional(supabase_url, service_key, ep_id, core_payload, optional_fields)
    except RuntimeError as exc:
        if "status" in str(exc).lower() or "check" in str(exc).lower():
            print("[supabase-sync] status='awaiting_approval' rejected by CHECK constraint; falling back to 'script_ready'.", flush=True)
            core_payload["status"] = "script_ready"
            _patch_episode_with_optional(supabase_url, service_key, ep_id, core_payload, optional_fields)
        else:
            raise
    print(f"[supabase-sync] Saved draft awaiting_approval for episode {ep_id} (tag={rel_tag})", flush=True)


def cmd_backfill_meta(args: argparse.Namespace) -> None:
    ep_file = Path(args.episode_file)
    if not ep_file.is_file():
        raise FileNotFoundError(f"Episode file not found: {ep_file}")
    ep = json.loads(ep_file.read_text(encoding="utf-8"))
    sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
    plat = str(ep.get("platform") or sj.get("platform") or "tiktok").strip().lower()
    if plat not in ("tiktok", "youtube"):
        plat = "tiktok"
    bp = str(
        ep.get("blueprint_id")
        or sj.get("blueprint_id")
        or ("athar_youtube_ar" if plat == "youtube" else "athar_tiktok_ar")
    ).strip()
    title = str(
        ep.get("title")
        or sj.get("title")
        or (ep.get("publish_kit") or {}).get("title")
        or ep.get("user_prompt")
        or ep.get("slug")
        or "حلقة أثر"
    ).strip()
    sj_copy = dict(sj)
    sj_copy["title"] = title
    sj_copy["platform"] = plat
    sj_copy["blueprint_id"] = bp
    raw_desc = str(
        ep.get("description")
        or ep.get("caption")
        or (sj_copy.get("publish_kit") or {}).get("caption")
        or (sj_copy.get("postKit") or {}).get("caption")
        or sj_copy.get("description")
        or ""
    ).strip()
    desc = raw_desc or _derive_description_from_script(sj_copy)
    if desc:
        sj_copy["description"] = desc
    fn = ep.get("file_number") or ep.get("episode_number") or sj_copy.get("file_number") or sj_copy.get("episode_number")
    meta: Dict[str, Any] = {
        "title": title,
        "caption": desc,
        "description": desc,
        "blueprint_id": bp,
        "storyboard": sj_copy.get("scenes") if isinstance(sj_copy.get("scenes"), list) else [],
        "script_json": sj_copy,
    }
    try:
        if fn is not None and int(fn) > 0:
            meta["episode_number"] = int(fn)
            meta["file_number"] = int(fn)
    except Exception:
        pass
    out_p = Path(args.out_meta)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def cmd_resolve_latest_ready(args: argparse.Namespace) -> None:
    supabase_url, service_key = get_supabase_config()
    q = urllib.parse.urlencode(
        {
            "status": "eq.script_ready",
            "select": "id,slug,script_json,created_at",
            "order": "created_at.desc",
            "limit": "5",
        }
    )
    rows = supabase_rest_request("GET", f"{supabase_url}/rest/v1/episodes?{q}", service_key)
    candidates = [r for r in (rows or []) if isinstance(r, dict) and r.get("id")]
    chosen: Optional[Dict[str, Any]] = None
    for row in candidates:
        sj = row.get("script_json") if isinstance(row.get("script_json"), dict) else {}
        scenes = sj.get("scenes") if isinstance(sj.get("scenes"), list) else []
        if scenes:
            chosen = row
            break
    if chosen is None and candidates:
        chosen = candidates[0]
    if not chosen:
        raise RuntimeError("No episode with status='script_ready' found in Supabase.")

    result = {
        "id": str(chosen.get("id") or "").strip(),
        "slug": str(chosen.get("slug") or "").strip(),
    }
    if args.out_json:
        out_p = Path(args.out_json)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[supabase-sync] Resolved latest script_ready id={result['id']} slug={result['slug']}", flush=True)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Supabase REST & Storage sync for Athar Studio")
    sub = parser.add_subparsers(dest="command", required=True)

    p_fetch = sub.add_parser("fetch", help="Fetch episode row by UUID")
    p_fetch.add_argument("--episode-id", required=True)
    p_fetch.add_argument("--out", default="")

    p_update = sub.add_parser("update", help="Patch episode row fields")
    p_update.add_argument("--episode-id", required=True)
    p_update.add_argument("--status", default="")
    p_update.add_argument("--title", default=None)
    p_update.add_argument("--caption", default=None)
    p_update.add_argument("--pinned-comment", default=None)
    p_update.add_argument("--cover-headline", default=None)
    p_update.add_argument("--video-url", default=None)
    p_update.add_argument("--cover-url", default=None)
    p_update.add_argument("--actual-duration-sec", type=float, default=None)
    p_update.add_argument("--error-log", default=None)
    p_update.add_argument("--error-log-file", default="")
    p_update.add_argument("--clear-error", action="store_true")
    p_update.add_argument("--script-json-file", default="")
    p_update.add_argument("--meta-file", default="")

    p_upload = sub.add_parser("upload", help="Sync Release video URL + upload cover PNGs and mark completed")
    p_upload.add_argument("--episode-id", required=True)
    p_upload.add_argument("--slug", required=True)
    p_upload.add_argument("--video", default="")
    p_upload.add_argument("--video-url", default="")
    p_upload.add_argument("--cover", default="")
    p_upload.add_argument("--cover-a", default="")
    p_upload.add_argument("--cover-b", default="")
    p_upload.add_argument("--cover-c", default="")
    p_upload.add_argument("--qa-report", default="")
    p_upload.add_argument("--release-manifest", default="")
    p_upload.add_argument("--spinoffs-manifest", default="")
    p_upload.add_argument("--cover-url", default="")
    p_upload.add_argument("--fallback-cover-url", default="")
    p_upload.add_argument("--script", default="")
    p_upload.add_argument("--theme", default="")
    p_upload.add_argument("--actual-duration-sec", type=float, default=None)

    p_shorts = sub.add_parser("save-shorts", help="Save extracted 3 Shorts into Supabase episodes")
    p_shorts.add_argument("--parent-id", default="")
    p_shorts.add_argument("--target-ids", default="")
    p_shorts.add_argument("--shorts-file", required=True)

    p_create = sub.add_parser("create-from-meta", help="Create episode row from generated director meta JSON")
    p_create.add_argument("--meta-file", required=True)
    p_create.add_argument("--status", default="script_ready")
    p_create.add_argument("--out-json", default="")

    p_cleanup = sub.add_parser("cleanup-hunt", help="Remove empty hunt placeholder when manual approval halts")
    p_cleanup.add_argument("--episode-id", default="")

    p_resolve = sub.add_parser("resolve-latest-ready", help="Resolve newest script_ready episode ID and slug")
    p_resolve.add_argument("--out-json", default="")

    p_backfill = sub.add_parser("backfill-meta", help="Build normalized director meta JSON from existing episode row")
    p_backfill.add_argument("--episode-file", required=True)
    p_backfill.add_argument("--out-meta", required=True)

    p_draft = sub.add_parser("save-draft", help="Persist Stage 1 draft manifest & preview assets awaiting_approval")
    p_draft.add_argument("--episode-id", required=True)
    p_draft.add_argument("--slug", required=True)
    p_draft.add_argument("--script", required=True)
    p_draft.add_argument("--release-manifest", default="")
    p_draft.add_argument("--word-timings", default="")
    p_draft.add_argument("--timings", default="")

    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.command == "fetch":
        cmd_fetch(args)
    elif args.command == "update":
        cmd_update(args)
    elif args.command == "upload":
        cmd_upload(args)
    elif args.command == "save-shorts":
        cmd_save_shorts(args)
    elif args.command == "create-from-meta":
        cmd_create_from_meta(args)
    elif args.command == "cleanup-hunt":
        cmd_cleanup_hunt(args)
    elif args.command == "resolve-latest-ready":
        cmd_resolve_latest_ready(args)
    elif args.command == "backfill-meta":
        cmd_backfill_meta(args)
    elif args.command == "save-draft":
        cmd_save_draft(args)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[supabase-sync] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
