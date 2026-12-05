#!/usr/bin/env python3
"""
Athar Studio Content Factory Workspace & Timeline Helpers:
- Derives canonical `book_slug` folders (`episodes/<book_slug>/<episode_id>/`)
- Ensures isolated directory structure (`manifest.json`, `timeline_map.json`, `media/`, `renders/`, `analytics/`)
- Generates structured `episode_dna` and TTS-synced `timeline_map` for full video self-awareness.
"""

import hashlib
import json
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional


KNOWN_BOOK_SLUGS = {
    "الأمير": "the-prince",
    "الامير": "the-prince",
    "the prince": "the-prince",
    "48 قانونا للقوة": "48-laws-of-power",
    "48 قانوناً للقوة": "48-laws-of-power",
    "the 48 laws of power": "48-laws-of-power",
    "48 laws of power": "48-laws-of-power",
    "العادات الذرية": "atomic-habits",
    "atomic habits": "atomic-habits",
    "أمة الدوبامين": "dopamine-nation",
    "امة الدوبامين": "dopamine-nation",
    "dopamine nation": "dopamine-nation",
    "التأملات": "meditations",
    "meditations": "meditations",
    "فن الإغواء": "art-of-seduction",
    "art of seduction": "art-of-seduction",
    "قوانين الطبيعة البشرية": "laws-of-human-nature",
    "laws of human nature": "laws-of-human-nature",
}

DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")


def clean_ar(text: Any) -> str:
    return re.sub(r"\s+", " ", DIACRITICS_RE.sub("", str(text or ""))).strip()


def derive_book_slug(script_or_ep: Dict[str, Any]) -> str:
    """
    Resolves canonical ASCII folder slug for book/campaign grouping (`episodes/<book_slug>/<episode_id>/`).
    """
    if not isinstance(script_or_ep, dict):
        return "standalone"

    sj = script_or_ep.get("script_json") if isinstance(script_or_ep.get("script_json"), dict) else script_or_ep
    explicit = str(script_or_ep.get("book_slug") or sj.get("book_slug") or "").strip().lower()
    if explicit and re.match(r"^[a-z0-9][a-z0-9\-]{1,60}$", explicit):
        return explicit

    book_en = str(sj.get("book_title_en") or script_or_ep.get("book_title_en") or "").strip()
    book_ar = clean_ar(sj.get("book_title_ar") or script_or_ep.get("book_title_ar") or "")

    for cand in (book_en.lower(), book_ar):
        if cand in KNOWN_BOOK_SLUGS:
            return KNOWN_BOOK_SLUGS[cand]

    if book_en:
        ascii_slug = re.sub(r"[^a-z0-9]+", "-", book_en.lower()).strip("-")
        if len(ascii_slug) >= 2:
            return ascii_slug[:48]

    if book_ar:
        short_hash = hashlib.sha1(book_ar.encode("utf-8")).hexdigest()[:8]
        return f"book-{short_hash}"

    # Fallback: check book-card scene
    for sc in sj.get("scenes") or []:
        if not isinstance(sc, dict):
            continue
        ben = str(sc.get("book_title_en") or "").strip()
        if ben:
            ascii_slug = re.sub(r"[^a-z0-9]+", "-", ben.lower()).strip("-")
            if len(ascii_slug) >= 2:
                return ascii_slug[:48]
        bar = clean_ar(sc.get("bookTitle") or "")
        if bar:
            for k, v in KNOWN_BOOK_SLUGS.items():
                if k in bar:
                    return v
            return f"book-{hashlib.sha1(bar.encode('utf-8')).hexdigest()[:8]}"

    return "standalone"


def sanitize_folder_segment(value: str, fallback: str = "episode") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", str(value or "").strip()).strip("-")
    return cleaned or fallback


def get_episode_workspace(book_slug: str, episode_id: str, create: bool = True) -> Dict[str, Path]:
    safe_book = sanitize_folder_segment(book_slug.lower(), "standalone")
    safe_ep = sanitize_folder_segment(episode_id, "episode")
    root = Path("episodes") / safe_book / safe_ep
    paths = {
        "root": root,
        "manifest": root / "manifest.json",
        "timeline_map": root / "timeline_map.json",
        "media_dir": root / "media",
        "renders_dir": root / "renders",
        "analytics_dir": root / "analytics",
    }
    if create:
        for key in ("root", "media_dir", "renders_dir", "analytics_dir"):
            paths[key].mkdir(parents=True, exist_ok=True)
    return paths


def _infer_behavioral_role(scene: Dict[str, Any], idx: int, total: int) -> str:
    tpl = str(scene.get("template") or "").strip().lower()
    arch = str(scene.get("archetype") or "").strip().lower()
    if idx == 0 or tpl == "hook" or "hook" in arch:
        return "Zeigarnik information-gap hook & loss-aversion frame"
    if tpl == "book_reveal" or "book" in arch:
        return "Delayed authority & real book reveal"
    if tpl == "comparison":
        return "Dual-contrast comparison & cognitive reframing"
    if tpl == "stat_timeline":
        return "Concrete numerical/historical proof anchor"
    if tpl == "peak_quote":
        return "Peak-End Rule emotional spotlight statement"
    if tpl == "pause_dossier":
        return "Intentional visual friction Pause-Bait dossier card"
    if idx == total - 1 or "outro" in arch:
        return "Closing takeaway / binary cognitive dissonance debate question"
    if tpl == "practical" or "real-world" in arch or "practical" in arch:
        return "Self-reference workplace/life application blueprint"
    return "Documentary cutout storytelling & orienting reset"


def build_timeline_map(
    script: Dict[str, Any],
    timings: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, Any]]:
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    if not scenes:
        return []

    timing_by_id: Dict[str, Dict[str, Any]] = {}
    if isinstance(timings, dict) and isinstance(timings.get("scenes"), list):
        for st in timings["scenes"]:
            if isinstance(st, dict) and st.get("sceneId"):
                timing_by_id[str(st["sceneId"])] = st

    cursor_ms = 0
    out: List[Dict[str, Any]] = []
    total = len(scenes)

    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        scene_id = str(sc.get("id") or f"Scene{idx + 1:02d}")
        st = timing_by_id.get(scene_id)
        if st and st.get("startMs") is not None and st.get("endMs") is not None:
            start_ms = int(st["startMs"])
            end_ms = int(st["endMs"])
            cursor_ms = max(cursor_ms, end_ms)
        else:
            est_sec = float(sc.get("estimatedDurationSec") or 4.5)
            start_ms = cursor_ms
            end_ms = start_ms + max(1500, int(round(est_sec * 1000)))
            cursor_ms = end_ms

        visual_headline = clean_ar(
            sc.get("hookHeadline")
            or sc.get("bookTitle")
            or sc.get("quoteText")
            or sc.get("stampText")
            or sc.get("chapterTitle")
            or sc.get("secondaryText")
            or ""
        )[:120]
        if not visual_headline:
            visual_headline = " ".join(clean_ar(sc.get("displayText") or "").split()[:6])

        highlighted_phrase = clean_ar(
            sc.get("highlightPhrase")
            or " ".join(sc.get("highlightWords") or [])
            or sc.get("strikeWord")
            or ""
        )

        image_asset_path = str(
            sc.get("bookCoverPath")
            or sc.get("mediaPath")
            or ((sc.get("assets") or [{}])[0].get("localPath") if isinstance(sc.get("assets"), list) and sc.get("assets") else "")
            or script.get("bookCoverPath")
            or ""
        ).strip()

        out.append(
            {
                "scene_index": idx + 1,
                "scene_id": scene_id,
                "start_ms": start_ms,
                "end_ms": end_ms,
                "template": str(sc.get("template") or sc.get("archetype") or "cutout_story"),
                "visual_headline": visual_headline,
                "narration_text": clean_ar(sc.get("displayText") or sc.get("spokenText") or ""),
                "highlighted_phrase": highlighted_phrase,
                "visual_search_query_en": str(sc.get("visual_search_query_en") or "").strip(),
                "image_asset_path": image_asset_path,
                "behavioral_role": _infer_behavioral_role(sc, idx, total),
            }
        )

    return out


def build_episode_dna(
    script: Dict[str, Any],
    timings: Optional[Dict[str, Any]] = None,
    book_slug: str = "",
) -> Dict[str, Any]:
    raw_dna = script.get("episode_dna") if isinstance(script.get("episode_dna"), dict) else {}
    resolved_book_slug = book_slug or str(raw_dna.get("book_slug") or derive_book_slug(script))
    scenes = script.get("scenes") if isinstance(script.get("scenes"), list) else []
    total_words = sum(
        len(clean_ar(sc.get("displayText") or "").split())
        for sc in scenes
        if isinstance(sc, dict)
    )

    actual_sec: Optional[float] = None
    if isinstance(timings, dict):
        ms = timings.get("totalMs") or timings.get("audioDurationMs")
        if ms:
            actual_sec = round(float(ms) / 1000.0, 2)
    if actual_sec is None and raw_dna.get("actual_duration_sec") is not None:
        actual_sec = float(raw_dna["actual_duration_sec"])

    last_text = clean_ar(scenes[-1].get("displayText") or "") if scenes and isinstance(scenes[-1], dict) else ""
    ending_type = clean_ar(raw_dna.get("ending_question_type") or "")
    if not ending_type:
        if "أم" in last_text or "؟" in last_text:
            ending_type = "سؤال جدلي ثنائي الاختيار (أم)"
        else:
            ending_type = "خلاصة فكرية مفتوحة للنقاش"

    hook_text = clean_ar((scenes[0].get("hookHeadline") or scenes[0].get("displayText") or "") if scenes and isinstance(scenes[0], dict) else "")
    hook_pattern = clean_ar(raw_dna.get("hook_pattern") or "")
    if not hook_pattern:
        hook_pattern = "خطاف مفارقة وخسارة غير مرئية" if len(hook_text) > 0 else "مفارقة نفسية"

    resolved_fps = int(
        script.get("fps")
        or (timings.get("fps") if isinstance(timings, dict) and timings.get("fps") else 0)
        or (30 if str(script.get("platform") or "").strip().lower() == "youtube" else 60)
    )

    return {
        "book_slug": resolved_book_slug,
        "book_title_ar": clean_ar(raw_dna.get("book_title_ar") or script.get("book_title_ar") or "أفكار ومفاهيم مستقلة"),
        "platform": str(script.get("platform") or raw_dna.get("platform") or "tiktok"),
        "fps": resolved_fps,
        "theme": str(script.get("theme") or raw_dna.get("theme") or "power"),
        "hook_pattern": hook_pattern,
        "psychological_angle": clean_ar(raw_dna.get("psychological_angle") or script.get("subtitle") or script.get("title") or ""),
        "ending_question_type": ending_type,
        "target_duration_sec": int(script.get("targetDurationSec") or raw_dna.get("target_duration_sec") or 30),
        "actual_duration_sec": actual_sec,
        "word_count": int(total_words),
        "topic_summary": clean_ar(raw_dna.get("topic_summary") or script.get("title") or script.get("subtitle") or ""),
        **({"file_number": int(script["file_number"])} if script.get("file_number") else {}),
        **({"production_mode": str(script["production_mode"])} if script.get("production_mode") else {}),
        **({"seamless_loop": bool(script.get("seamless_loop"))} if script.get("seamless_loop") is not None else {}),
        **({"tone_intensity": str(script["tone_intensity"])} if script.get("tone_intensity") else {}),
        **({"cliffhanger_ref_file": int(script["cliffhanger_ref_file"])} if script.get("cliffhanger_ref_file") else {}),
    }


def write_episode_workspace(
    script: Dict[str, Any],
    episode_id: str,
    timings: Optional[Dict[str, Any]] = None,
    renders: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """
    Writes manifest.json and timeline_map.json inside `episodes/<book_slug>/<episode_id>/`,
    returning updated book_slug, episode_dna, and timeline_map.
    """
    book_slug = derive_book_slug(script)
    dna = build_episode_dna(script, timings=timings, book_slug=book_slug)
    timeline = build_timeline_map(script, timings=timings)

    script["book_slug"] = book_slug
    script["episode_dna"] = dna
    script["timeline_map"] = timeline

    paths = get_episode_workspace(book_slug, episode_id or str(script.get("slug") or "episode"), create=True)
    paths["timeline_map"].write_text(
        json.dumps(timeline, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    existing_manifest: Dict[str, Any] = {}
    if paths["manifest"].is_file():
        try:
            existing_manifest = json.loads(paths["manifest"].read_text(encoding="utf-8"))
        except Exception:
            existing_manifest = {}

    manifest = {
        **existing_manifest,
        "episode_id": episode_id or str(script.get("slug") or ""),
        "slug": str(script.get("slug") or ""),
        "book_slug": book_slug,
        "folder_path": f"episodes/{book_slug}/{paths['root'].name}",
        "platform": str(script.get("platform") or "tiktok"),
        "fps": dna.get("fps"),
        "theme": str(script.get("theme") or "power"),
        "title": str(script.get("title") or ""),
        **({"file_number": int(script["file_number"])} if script.get("file_number") else {}),
        **({"production_mode": str(script["production_mode"])} if script.get("production_mode") else {}),
        **({"seamless_loop": bool(script.get("seamless_loop"))} if script.get("seamless_loop") is not None else {}),
        "episode_dna": dna,
        "timeline_count": len(timeline),
        "updated_at": int(time.time()),
    }
    if renders:
        merged_renders = {**(existing_manifest.get("renders") or {}), **renders}
        manifest["renders"] = merged_renders

    paths["manifest"].write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    return {
        "book_slug": book_slug,
        "episode_dna": dna,
        "timeline_map": timeline,
        "workspace_dir": str(paths["root"]),
    }
