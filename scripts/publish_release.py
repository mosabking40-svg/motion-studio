#!/usr/bin/env python3
"""
Athar Studio GitHub Releases Bundle Publisher (`scripts/publish_release.py`).

Uploads complete episode bundles (up to 2GB per asset, 100% free, zero card) or
lightweight `draft-<id>` previews to GitHub Releases using `GITHUB_TOKEN`, returning
a JSON manifest with exact asset names, byte sizes, release tag, and download URLs.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List


def _gh_request(
    method: str,
    url: str,
    token: str,
    *,
    body: bytes | None = None,
    content_type: str = "application/json",
    timeout: int = 300,
) -> tuple[int, Any]:
    headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Athar-Release-Publisher/4.0",
    }
    if body is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as exc:
        err_txt = exc.read().decode("utf-8", errors="replace")
        if exc.code == 404:
            return 404, {"message": err_txt}
        raise RuntimeError(f"GitHub API {method} {url} failed ({exc.code}): {err_txt[:400]}")


def ensure_release(repo: str, tag: str, token: str, title: str, notes: str, target_commitish: str = "main") -> Dict[str, Any]:
    api_base = f"https://api.github.com/repos/{repo}/releases"
    status, existing = _gh_request("GET", f"{api_base}/tags/{urllib.parse.quote(tag, safe='')}", token, timeout=60)
    if status == 200 and isinstance(existing, dict) and existing.get("id"):
        return existing

    payload = json.dumps(
        {
            "tag_name": tag,
            "target_commitish": target_commitish,
            "name": title,
            "body": notes,
            "draft": False,
            "prerelease": tag.startswith("draft-"),
        }
    ).encode("utf-8")
    _, created = _gh_request("POST", api_base, token, body=payload, timeout=60)
    return created


def upload_release_assets(
    *,
    repo: str,
    tag: str,
    files: List[Path],
    token: str,
    title: str = "",
    notes: str = "",
    target_commitish: str = "main",
) -> Dict[str, Any]:
    release = ensure_release(
        repo=repo,
        tag=tag,
        token=token,
        title=title or f"Athar Release: {tag}",
        notes=notes or f"Automated Athar Studio bundle for {tag}",
        target_commitish=target_commitish,
    )
    release_id = release["id"]
    upload_base = f"https://uploads.github.com/repos/{repo}/releases/{release_id}/assets"
    existing_assets = {
        str(a.get("name")): a.get("id")
        for a in (release.get("assets") or [])
        if isinstance(a, dict) and a.get("name")
    }

    uploaded: List[Dict[str, Any]] = []
    for fpath in files:
        if not fpath.is_file() or fpath.stat().st_size == 0:
            print(f"[publish-release] Skipping missing/empty file: {fpath}", flush=True)
            continue
        asset_name = fpath.name
        # Clobber existing asset with the same filename
        if asset_name in existing_assets:
            del_url = f"https://api.github.com/repos/{repo}/releases/assets/{existing_assets[asset_name]}"
            try:
                _gh_request("DELETE", del_url, token, timeout=60)
            except Exception as exc:
                print(f"[publish-release] Non-fatal warning removing old {asset_name}: {exc}", flush=True)

        ctype = mimetypes.guess_type(str(fpath))[0] or "application/octet-stream"
        data = fpath.read_bytes()
        up_url = f"{upload_base}?name={urllib.parse.quote(asset_name, safe='')}"
        _, resp_asset = _gh_request("POST", up_url, token, body=data, content_type=ctype, timeout=600)
        size_bytes = fpath.stat().st_size
        dl_url = str(
            resp_asset.get("browser_download_url")
            or f"https://github.com/{repo}/releases/download/{tag}/{asset_name}"
        )
        uploaded.append(
            {
                "name": asset_name,
                "size_bytes": size_bytes,
                "size_mb": round(size_bytes / (1024 * 1024), 2),
                "content_type": ctype,
                "download_url": dl_url,
                "asset_id": resp_asset.get("id"),
                "proxy_url": f"/api/download-asset?tag={urllib.parse.quote(tag, safe='')}&asset={urllib.parse.quote(asset_name, safe='')}",
            }
        )
        print(f"[publish-release] Uploaded {asset_name} ({size_bytes} bytes) -> {tag}", flush=True)

    return {
        "repo": repo,
        "tag": tag,
        "release_id": release_id,
        "html_url": release.get("html_url"),
        "assets": uploaded,
    }


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Upload episode or draft bundle assets to GitHub Releases")
    p.add_argument("--tag", required=True, help="Release tag (e.g. episode-<id> or draft-<id>)")
    p.add_argument("--repo", default="", help="owner/repo (defaults to GITHUB_REPOSITORY env)")
    p.add_argument("--title", default="")
    p.add_argument("--notes", default="")
    p.add_argument("--target", default="main")
    p.add_argument("--out-json", default="", help="Optional path to write uploaded asset manifest JSON")
    p.add_argument("files", nargs="+", help="Local file paths to upload")
    return p.parse_args()


def main() -> None:
    args = _parse_args()
    token = (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
    if not token:
        raise RuntimeError("Missing GITHUB_TOKEN / GH_TOKEN environment variable.")
    repo = (args.repo or os.environ.get("GITHUB_REPOSITORY") or "").strip()
    if not repo or "/" not in repo:
        raise RuntimeError("Missing valid owner/repo (--repo or GITHUB_REPOSITORY).")
    file_paths = [Path(f) for f in args.files]
    manifest = upload_release_assets(
        repo=repo,
        tag=args.tag.strip(),
        files=file_paths,
        token=token,
        title=args.title,
        notes=args.notes,
        target_commitish=args.target,
    )
    if args.out_json:
        out_p = Path(args.out_json)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[publish-release] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
