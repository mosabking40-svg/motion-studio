#!/usr/bin/env python3
"""
Athar Studio Scene Asset Generator:
Generates crisp local 19th-century archival/engraving PNG illustrations in
`public/assets/<slug>/` for every scene & cover in `script.json`.
Uses optional fast Wikimedia Commons archival engraving lookup + Node sharp
vintage print grading, with a rich 20-motif procedural SVG->PNG fallback so
zero scenes ever fail on missing images.
"""

import argparse
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import zlib
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))
from engine.core.technique_router import apply_technique_routing_to_scene  # noqa: E402
from engine.guards.asset_guard import inspect_image_asset  # noqa: E402


MIN_VALID_BYTES = 10 * 1024
USER_AGENT = "AtharStudioBot/1.0 (https://github.com/mosabking40-svg/motion-studio)"
WIKIMEDIA_BLOCKLIST = re.compile(
    r"\b(car|minivan|sedona|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|logo|flag|screenshot)\b",
    re.IGNORECASE,
)


def build_wikimedia_queries(prompt: str, motif: str) -> List[str]:
    stop = {
        "archival",
        "vintage",
        "19th",
        "19th-century",
        "century",
        "classical",
        "ink",
        "engraving",
        "etching",
        "illustration",
        "monochrome",
        "halftone",
        "portrait",
        "editorial",
        "collage",
        "of",
        "the",
        "and",
        "with",
        "on",
        "in",
        "a",
        "an",
        "for",
        "style",
        "dark",
        "gold",
        "crimson",
        "cutout",
    }
    words = [
        w
        for w in re.sub(r"[^a-z0-9\s]", " ", (prompt or "").lower()).split()
        if len(w) > 2 and w not in stop
    ]
    core = " ".join(words[:3]) if words else (motif or "classical bust")
    return [f"{core} engraving", f"{core} antique", core]


def try_fetch_wikimedia_image(prompt: str, motif: str, timeout_sec: float = 8.0) -> Optional[bytes]:
    for query in build_wikimedia_queries(prompt, motif):
        api_url = (
            "https://commons.wikimedia.org/w/api.php?"
            f"action=query&generator=search&gsrnamespace=6&gsrsearch={urllib.parse.quote(query)}"
            "&gsrlimit=4&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json"
        )
        req = urllib.request.Request(api_url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue

        pages = list((data.get("query") or {}).get("pages", {}).values())
        for page in pages:
            title = str(page.get("title") or "")
            if WIKIMEDIA_BLOCKLIST.search(title):
                continue
            info = (page.get("imageinfo") or [{}])[0]
            mime = str(info.get("mime") or "").lower()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                continue
            img_url = info.get("thumburl") or info.get("url")
            if not img_url:
                continue
            try:
                img_req = urllib.request.Request(img_url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(img_req, timeout=timeout_sec) as img_resp:
                    raw = img_resp.read()
                if len(raw) > MIN_VALID_BYTES:
                    return raw
            except Exception:
                continue
    return None


def render_with_node_sharp(
    input_bytes: bytes,
    out_path: Path,
    is_cutout: bool,
    is_svg: bool,
    tint: str = "parchment",
) -> bool:
    """
    Uses already-installed Node `sharp` (and bg-remove-worker.mjs for remote photos)
    to output crisp 1024x1024 vintage-graded editorial PNGs.
    """
    node_bin = shutil.which("node")
    if not node_bin:
        return False

    repo_root = Path(__file__).resolve().parent.parent
    if not (repo_root / "node_modules" / "sharp").exists():
        return False

    with tempfile.TemporaryDirectory(prefix="athar-asset-") as tmp:
        tmp_dir = Path(tmp)
        in_file = tmp_dir / ("in.svg" if is_svg else "in.bin")
        in_file.write_bytes(input_bytes)

        # If remote bitmap cutout, run @imgly/background-removal-node worker first
        source_file = in_file
        if not is_svg and is_cutout:
            worker = repo_root / "scripts" / "bg-remove-worker.mjs"
            cut_file = tmp_dir / "cut.png"
            if worker.exists():
                proc = subprocess.run(
                    [node_bin, str(worker), str(in_file), str(cut_file)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=60,
                )
                if proc.returncode == 0 and cut_file.exists() and cut_file.stat().st_size > 2048:
                    source_file = cut_file

        js_helper = r"""
const fs = require("fs");
const sharp = require("sharp");
(async () => {
  const [srcPath, outPath, cutoutFlag, tint] = process.argv.slice(1);
  const isCutout = cutoutFlag === "1";
  const raw = fs.readFileSync(srcPath);
  const base = await sharp(raw, { density: 180 })
    .resize(1024, 1024, {
      fit: isCutout ? "contain" : "cover",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .png()
    .toBuffer();

  if (!isCutout) {
    await sharp(base).png().toFile(outPath);
    return;
  }

  // Trim transparent margins tightly so RoughAnnotation hugs the illustration
  try {
    const trimmed = await sharp(base).trim({ threshold: 12 }).png().toBuffer();
    const meta = await sharp(trimmed).metadata();
    const scale = 960 / Math.max(1, meta.width || 960, meta.height || 960);
    const w = Math.max(64, Math.round((meta.width || 960) * scale));
    const h = Math.max(64, Math.round((meta.height || 960) * scale));
    await sharp(trimmed)
      .resize(w, h, { fit: "fill" })
      .extend({ top: 18, bottom: 18, left: 18, right: 18, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(outPath);
  } catch {
    await sharp(base).png().toFile(outPath);
  }
})().catch((e) => { console.error(e); process.exit(1); });
"""
        proc = subprocess.run(
            [
                node_bin,
                "-e",
                js_helper,
                str(source_file),
                str(out_path),
                "1" if is_cutout else "0",
                tint,
            ],
            cwd=str(repo_root),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=45,
        )
        return proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 1024


def _public_asset_exists(rel_path: Optional[str]) -> bool:
    if not rel_path or not isinstance(rel_path, str):
        return False
    cleaned = rel_path.strip().lstrip("/")
    if not cleaned:
        return False
    p = Path("public") / cleaned
    return p.is_file() and p.stat().st_size > 1024


def collect_asset_jobs(script: Dict[str, Any]) -> List[Dict[str, Any]]:
    jobs: List[Dict[str, Any]] = []
    seen = set()

    if script.get("coverPrompt") and not _public_asset_exists(script.get("coverAHeroPath")):
        cover_file = str(script.get("coverAsset") or "cover-hero.png")
        seen.add(cover_file)
        jobs.append(
            {
                "id": "cover-hero",
                "filename": cover_file,
                "prompt": str(script["coverPrompt"]),
                "type": "cutout",
                "motif": "bust",
                "tint": "parchment",
                "is_cover_hero": True,
            }
        )

    for sc_idx, sc in enumerate(script.get("scenes") or []):
        arch = str(sc.get("archetype") or sc.get("type") or "").lower()
        tpl = str(sc.get("template") or "").lower()
        if sc.get("mediaRelevanceSkipped"):
            continue
        if arch in ("book-card", "bookcardscene") or tpl == "book_reveal":
            continue
        if _public_asset_exists(sc.get("bookCoverPath")) or _public_asset_exists(sc.get("mediaPath")):
            continue
        assets = sc.get("assets") or []
        if assets:
            for a_idx, a in enumerate(assets):
                if not isinstance(a, dict) or _public_asset_exists(a.get("localPath")):
                    continue
                fname = str(a.get("filename") or f"{a.get('id', 'asset')}.png")
                if fname in seen:
                    continue
                seen.add(fname)
                jobs.append(
                    {
                        "id": str(a.get("id") or fname),
                        "filename": fname,
                        "prompt": str(a.get("prompt") or ""),
                        "type": str(a.get("type") or "cutout"),
                        "motif": str(a.get("motif") or "bust"),
                        "tint": str(a.get("tint") or "parchment"),
                        "scene_idx": sc_idx,
                        "asset_idx": a_idx,
                    }
                )
        elif sc.get("visualPrompt"):
            atype = "backdrop" if sc.get("assetType") == "backdrop" else "cutout"
            suffix = "bg" if atype == "backdrop" else "hero"
            fname = f"{sc['id']}-{suffix}.png"
            if fname not in seen:
                seen.add(fname)
                jobs.append(
                    {
                        "id": f"{sc['id']}-{suffix}",
                        "filename": fname,
                        "prompt": str(sc["visualPrompt"]),
                        "type": atype,
                        "motif": "bust",
                        "tint": "parchment",
                        "scene_idx": sc_idx,
                    }
                )
    return jobs


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate local archival PNG scene assets for Athar Studio")
    p.add_argument("--slug", required=True, help="Episode slug")
    p.add_argument("--script", default="", help="Path to script.json (defaults to src/videos/<slug>/script.json)")
    p.add_argument("--force", action="store_true", help="Regenerate even if PNG already exists")
    p.add_argument("--remote", action="store_true", help="Attempt fast Wikimedia Commons engraving fetch before procedural SVG->PNG fallback")
    p.add_argument("--max-remote", type=int, default=4, help="Maximum remote Wikimedia lookups per episode")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    slug = args.slug
    script_path = Path(args.script) if args.script else Path("src") / "videos" / slug / "script.json"
    if not script_path.is_file():
        raise FileNotFoundError(f"Script not found: {script_path}")

    script = json.loads(script_path.read_text(encoding="utf-8"))
    out_dir = Path("public") / "assets" / slug
    out_dir.mkdir(parents=True, exist_ok=True)

    jobs = collect_asset_jobs(script)
    if not jobs:
        print(f"[scene-assets] No visual assets needed for '{slug}'.", flush=True)
        return

    remote_used = 0
    script_modified = False
    for job in jobs:
        out_path = out_dir / job["filename"]
        if args.force or not (out_path.exists() and out_path.stat().st_size > MIN_VALID_BYTES):
            is_cutout = job["type"] == "cutout"
            rendered = False
            source_label = "procedural-svg"

            # Skip Wikimedia random scraping for book covers so foreign/English cover scans never leak into Scene 2
            if args.remote and remote_used < args.max_remote and is_cutout and job.get("motif") != "book":
                remote_used += 1
                remote_bytes = try_fetch_wikimedia_image(job["prompt"], job["motif"])
                if remote_bytes:
                    rendered = render_with_node_sharp(
                        remote_bytes, out_path, is_cutout=True, is_svg=False, tint=job["tint"]
                    )
                    if rendered:
                        source_label = "wikimedia-archival"

            if not rendered and out_path.exists():
                out_path.unlink(missing_ok=True)

            if rendered:
                sc_idx_for_guard = job.get("scene_idx", 0 if job.get("is_cover_hero") else 1)
                guard = inspect_image_asset(
                    out_path,
                    is_frame_zero=(sc_idx_for_guard == 0),
                    scene_index=sc_idx_for_guard,
                    alt_or_metadata_text=job.get("prompt", ""),
                )
                if not guard.passed:
                    print(
                        f"[scene-assets] AssetGuard rejected {out_path.name}: {guard.reason}; switching to clean_typography.",
                        flush=True,
                    )
                    out_path.unlink(missing_ok=True)
                    rendered = False
                elif guard.focal_point is not None and "scene_idx" in job:
                    script["scenes"][job["scene_idx"]]["focalPoint"] = guard.focal_point
                    script_modified = True

            if rendered:
                print(
                    f"[scene-assets] Saved {out_path} ({out_path.stat().st_size} bytes, {source_label})",
                    flush=True,
                )
            elif "scene_idx" in job:
                sc = script["scenes"][job["scene_idx"]]
                sc["mediaPath"] = None
                apply_technique_routing_to_scene(
                    sc,
                    blueprint_id="athar_youtube_ar" if str(script.get("platform") or "").lower() == "youtube" else "athar_tiktok_ar",
                    scene_index=job["scene_idx"],
                    asset_guard_passed=False,
                    is_closing=(job["scene_idx"] == len(script.get("scenes") or []) - 1),
                )
                script_modified = True
        else:
            print(f"[scene-assets] Skipping existing {job['filename']}", flush=True)

        if out_path.is_file() and out_path.stat().st_size > 128:
            rel = f"assets/{slug}/{out_path.name}"
            if job.get("is_cover_hero"):
                script["coverAHeroPath"] = rel
                script["coverAsset"] = out_path.name
                script_modified = True
            elif "scene_idx" in job:
                sc = script["scenes"][job["scene_idx"]]
                if job["type"] == "cutout" and not sc.get("mediaPath"):
                    sc["mediaPath"] = rel
                    script_modified = True
                if "asset_idx" in job and isinstance(sc.get("assets"), list) and job["asset_idx"] < len(sc["assets"]):
                    sc["assets"][job["asset_idx"]]["localPath"] = rel
                    sc["assets"][job["asset_idx"]]["filename"] = out_path.name
                    script_modified = True

    if script_modified:
        script_path.write_text(
            json.dumps(script, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[scene-assets] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
