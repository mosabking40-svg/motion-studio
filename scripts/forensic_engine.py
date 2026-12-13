#!/usr/bin/env python3
"""
Athar Studio Forensic Analytics & Self-Learning Engine:
Uses the repository's existing Gemini API client (`GEMINI_API_KEY` + dynamic ListModels)
with multimodal vision + text synthesis and zero new paid subscriptions:
- `extract`: Reads uploaded TikTok Studio / YouTube Studio screenshots (10h / 24h) and extracts metrics JSON.
- `diagnose`: Cross-references verified metrics against `timeline_map` + `episode_dna` + `publish_kit`
              to pinpoint exact winning & drop-off scenes + timestamps, then recomputes `channel_playbook`.
- `clone-winner`: Generates 3 fresh non-repeating Arabic episode concepts replicating a winner's structure
                  while consulting `content_memory` so topics never repeat.
"""

import argparse
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from cloud_director import (
    DEFAULT_CHANNEL_HANDLE,
    build_prompt,
    call_gemini_flash,
    clean_label,
    discover_gemini_models,
    fetch_learning_context_from_supabase,
    fetch_studio_settings_from_supabase,
    postprocess_director_output,
)
from factory_paths import build_episode_dna, build_timeline_map, derive_book_slug, get_episode_workspace, write_episode_workspace

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))
from engine.critics import CriticCouncil  # noqa: E402
from engine.editorial.anti_cliche_memory import allocate_next_episode_number  # noqa: E402


def _extract_arbitrary_json(parsed: Dict[str, Any]) -> Dict[str, Any]:
    candidates = parsed.get("candidates") or []
    if not candidates:
        raise ValueError(f"Empty Gemini candidates: {str(parsed)[:400]}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    texts = [
        str(p.get("text") or "")
        for p in parts
        if isinstance(p, dict) and not p.get("thought") and p.get("text")
    ]
    raw_text = (
        "\n".join(texts) if texts else str((parts[-1] if parts else {}).get("text") or "")
    ).strip()
    if raw_text.startswith("```"):
        raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.DOTALL).strip()
    try:
        obj = json.loads(raw_text)
    except json.JSONDecodeError:
        s = raw_text.find("{")
        e = raw_text.rfind("}")
        if s != -1 and e > s:
            obj = json.loads(raw_text[s : e + 1])
        else:
            raise
    if not isinstance(obj, dict):
        raise ValueError("Gemini output was not a JSON object")
    return obj


def call_gemini_parts_json(parts: List[Dict[str, Any]], api_key: str, temperature: float = 0.35) -> Dict[str, Any]:
    models = discover_gemini_models(api_key)
    errors: List[str] = []
    for api_version, model_name in models:
        url = (
            f"https://generativelanguage.googleapis.com/{api_version}/models/"
            f"{model_name}:generateContent?key={api_key}"
        )
        use_mime = True
        for attempt in range(1, 3):
            gen_cfg: Dict[str, Any] = {"temperature": temperature}
            if use_mime:
                gen_cfg["responseMimeType"] = "application/json"
            body = {"contents": [{"parts": parts}], "generationConfig": gen_cfg}
            req = urllib.request.Request(
                url,
                data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json; charset=utf-8"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    return _extract_arbitrary_json(json.loads(resp.read().decode("utf-8")))
            except urllib.error.HTTPError as exc:
                err_txt = exc.read().decode("utf-8", errors="replace")[:300]
                if exc.code == 400 and use_mime:
                    use_mime = False
                    continue
                if exc.code in (500, 502, 503, 504) and attempt == 1:
                    time.sleep(1.5)
                    continue
                errors.append(f"{api_version}/{model_name} HTTP {exc.code}: {err_txt}")
                break
            except Exception as exc:
                if attempt == 1:
                    time.sleep(1.5)
                    continue
                errors.append(f"{api_version}/{model_name}: {exc}")
                break
    raise RuntimeError("All Gemini calls failed:\n" + "\n".join(errors[-6:]))


def _load_image_part(src: str) -> Optional[Dict[str, Any]]:
    s = str(src or "").strip()
    if not s:
        return None
    if s.startswith("data:image/"):
        m = re.match(r"^data:(image/[a-zA-Z0-9.+\-]+);base64,(.+)$", s, re.DOTALL)
        if not m:
            return None
        return {"inline_data": {"mime_type": m.group(1), "data": m.group(2).strip()}}
    if s.startswith("http://") or s.startswith("https://"):
        req = urllib.request.Request(s, headers={"User-Agent": "AtharStudioForensics/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            ctype = str(resp.headers.get("Content-Type") or "image/png").split(";")[0].strip()
            raw = resp.read(12 * 1024 * 1024)
            return {
                "inline_data": {
                    "mime_type": ctype if ctype.startswith("image/") else "image/png",
                    "data": base64.b64encode(raw).decode("ascii"),
                }
            }
    p = Path(s)
    if p.is_file():
        ext = p.suffix.lower().lstrip(".")
        mime = f"image/{'jpeg' if ext in ('jpg', 'jpeg') else (ext or 'png')}"
        return {"inline_data": {"mime_type": mime, "data": base64.b64encode(p.read_bytes()).decode("ascii")}}
    return None


def _supabase_headers(service_key: str) -> Dict[str, str]:
    return {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json; charset=utf-8",
        "Prefer": "return=representation",
    }


def _supa_req(method: str, url: str, key: str, body: Any = None) -> Any:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=_supabase_headers(key), method=method)
    with urllib.request.urlopen(req, timeout=45) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw.strip() else None


def extract_metrics_from_screenshots(
    screenshot_sources: List[str],
    platform: str,
    snapshot_hours: int,
    api_key: str,
) -> Dict[str, Any]:
    parts: List[Dict[str, Any]] = [
        {
            "text": (
                f"You are analyzing {platform.upper()} Studio analytics screenshot(s) captured at ~{snapshot_hours} hours.\n"
                "Extract exact numeric metrics visible across all provided screenshots cleanly into JSON.\n"
                "If a specific metric isn't visible, set it to null (never hallucinate).\n"
                "For drop_off_sec: inspect the audience retention curve and estimate the exact second where the sharpest viewer drop occurs.\n"
                "Output STRICT JSON:\n"
                "{\n"
                f'  "platform": "{platform}",\n'
                f'  "snapshot_hours": {int(snapshot_hours)},\n'
                '  "views": 0,\n'
                '  "avg_watch_sec": null,\n'
                '  "retention_pct": null,\n'
                '  "completion_pct": null,\n'
                '  "drop_off_sec": null,\n'
                '  "likes": 0,\n'
                '  "saves": 0,\n'
                '  "shares": 0,\n'
                '  "comments": 0,\n'
                '  "new_followers": 0,\n'
                '  "ctr_pct": null,\n'
                '  "retention_curve_notes": "وصف مختصر لشكل منحنى الاحتفاظ بالمشاهدين باللغة العربية"\n'
                "}"
            )
        }
    ]
    for src in screenshot_sources[:6]:
        img_part = _load_image_part(src)
        if img_part:
            parts.append(img_part)
    if len(parts) < 2:
        raise ValueError("No valid readable screenshot images supplied for Vision extraction.")
    return call_gemini_parts_json(parts, api_key, temperature=0.15)


def compute_channel_averages(supa_url: str, service_key: str) -> Dict[str, Any]:
    try:
        q = urllib.parse.urlencode(
            {"select": "id,title,platform,performance_tier,composite_score,script_json", "order": "created_at.desc", "limit": "40"}
        )
        rows = _supa_req("GET", f"{supa_url}/rest/v1/episodes?{q}", service_key) or []
    except Exception:
        return {"sample_size": 0}

    scores: List[float] = []
    for r in rows:
        sj = r.get("script_json") if isinstance(r.get("script_json"), dict) else {}
        sc = r.get("composite_score")
        if sc is None and isinstance(sj.get("forensic_diagnosis"), dict):
            sc = sj["forensic_diagnosis"].get("composite_score")
        if sc is not None:
            scores.append(float(sc))
    return {
        "sample_size": len(scores),
        "avg_composite_score": round(sum(scores) / len(scores), 1) if scores else None,
    }


def diagnose_episode(
    episode: Dict[str, Any],
    metrics: Dict[str, Any],
    api_key: str,
    channel_avg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    sj = episode.get("script_json") if isinstance(episode.get("script_json"), dict) else {}
    book_slug = derive_book_slug(episode)
    episode_dna = episode.get("episode_dna") or sj.get("episode_dna") or build_episode_dna(sj, book_slug=book_slug)
    timeline_map = episode.get("timeline_map") or sj.get("timeline_map") or build_timeline_map(sj)
    publish_kit = episode.get("publish_kit") or sj.get("publish_kit") or {}
    critic_summary = sj.get("critic_council_summary") or sj.get("critic_council_report") or {}
    critic_block = (
        f"\nPRE-RENDER CRITIC COUNCIL QA SUMMARY:\n{json.dumps(critic_summary, ensure_ascii=False)[:1200]}\n"
        if isinstance(critic_summary, dict) and critic_summary
        else ""
    )

    channel_handle = str(sj.get("channel_handle") or DEFAULT_CHANNEL_HANDLE).strip() or DEFAULT_CHANNEL_HANDLE
    prompt = f"""You are the Lead Behavioral Video Analyst for "أَثَر" ({channel_handle}).
Perform a timestamp-accurate **Scene-Level Forensic Diagnosis** of this video by cross-referencing the audience analytics directly against EVERY rendered scene in `timeline_map` and its `episode_dna`.

EPISODE DNA:
{json.dumps(episode_dna, ensure_ascii=False, indent=2)}

TIMELINE MAP (exact millisecond scenes):
{json.dumps(timeline_map, ensure_ascii=False, indent=2)}

PUBLISH KIT (Title / Covers / Pinned Debate):
{json.dumps(publish_kit, ensure_ascii=False, indent=2)}
{critic_block}
MEASURED ANALYTICS SNAPSHOT:
{json.dumps(metrics, ensure_ascii=False, indent=2)}

CHANNEL BENCHMARKS:
{json.dumps(channel_avg or {}, ensure_ascii=False)}

INSTRUCTIONS:
1. Map `drop_off_sec` and `avg_watch_sec` onto the EXACT scene (`scene_index`) and exact visual/spoken text shown at that second.
2. Identify what drove high saves/shares/comments/completion in `success_pinpoint` (exact `scene_indices`, quote/template/question).
3. Score cleanly 0-100 (`composite_score` + 4 Arabic breakdown pillars) and assign `performance_tier` strictly from: `"viral"`, `"strong"`, `"average"`, `"underperforming"`.
4. Output ALL text diagnoses cleanly in Arabic (zero heavy diacritics) with 2-3 sharp non-generic `actionable_rules`, PLUS `scene_verdicts` covering EVERY `scene_index` in `timeline_map`.

OUTPUT STRICT JSON:
{{
  "performance_tier": "strong",
  "composite_score": 78,
  "breakdown_scores": {{
    "attention_grab": 82,
    "video_completion": 74,
    "saves_and_shares": 80,
    "debate_and_comments": 76
  }},
  "drop_off_pinpoint": {{
    "scene_index": 2,
    "timestamp_label": "00:05 - 00:10",
    "start_sec": 5.0,
    "end_sec": 10.0,
    "visual_headline": "...",
    "narration_excerpt": "...",
    "diagnosis": "سبب التسرب الدقيق في هذا المشهد بالذات..."
  }},
  "success_pinpoint": {{
    "scene_indices": [1, 4],
    "dominant_driver": "...",
    "highlight_quote": "...",
    "diagnosis": "سبب نجاح الحفظ/المشاركة/النقاش في هذه المشاهد..."
  }},
  "actionable_rules": [
    "قاعدة عملية 1 مستخلصة من هذا الفيديو...",
    "قاعدة عملية 2..."
  ],
  "scene_verdicts": [
    {{ "scene_index": 1, "status": "win", "reason": "..." }}
  ]
}}"""

    diag = call_gemini_parts_json([{"text": prompt}], api_key, temperature=0.25)
    tier = str(diag.get("performance_tier") or "average").strip().lower()
    if tier not in ("viral", "strong", "average", "underperforming"):
        tier = "average"
    diag["performance_tier"] = tier
    diag["composite_score"] = int(max(0, min(100, round(float(diag.get("composite_score") or 60)))))
    return diag


def recompute_channel_playbook(supa_url: str, service_key: str, api_key: str) -> Dict[str, Any]:
    """
    Loads all diagnosed episodes, contrasts top 3 winners vs bottom 2 cautionary episodes,
    synthesizes updated `channel_playbook`, and upserts into Supabase `channel_playbook`.
    """
    rows: List[Dict[str, Any]] = []
    try:
        q = urllib.parse.urlencode(
            {
                "select": "id,slug,title,platform,theme,book_slug,episode_dna,forensic_diagnosis,performance_tier,composite_score,script_json",
                "order": "created_at.desc",
                "limit": "60",
            }
        )
        rows = _supa_req("GET", f"{supa_url}/rest/v1/episodes?{q}", service_key) or []
    except Exception:
        # Fallback query without optional columns if migration 003 hasn't run yet
        q = urllib.parse.urlencode(
            {"select": "id,slug,title,platform,script_json", "order": "created_at.desc", "limit": "60"}
        )
        rows = _supa_req("GET", f"{supa_url}/rest/v1/episodes?{q}", service_key) or []

    diagnosed: List[Dict[str, Any]] = []
    covered_memory: List[Dict[str, Any]] = []

    for r in rows:
        sj = r.get("script_json") if isinstance(r.get("script_json"), dict) else {}
        dna = r.get("episode_dna") or sj.get("episode_dna") or {}
        diag = r.get("forensic_diagnosis") or sj.get("forensic_diagnosis")
        ep_title = clean_label(r.get("title") or sj.get("title") or "")
        if ep_title:
            covered_memory.append(
                {
                    "episode_id": r["id"],
                    "book_slug": r.get("book_slug") or sj.get("book_slug") or derive_book_slug(r),
                    "book_title_ar": clean_label(dna.get("book_title_ar") or sj.get("book_title_ar") or ""),
                    "title": ep_title,
                    "psychological_angle": clean_label(dna.get("psychological_angle") or ""),
                    "hook_pattern": clean_label(dna.get("hook_pattern") or ""),
                }
            )
        if isinstance(diag, dict) and diag.get("composite_score") is not None:
            diagnosed.append(
                {
                    "episode_id": r["id"],
                    "title": ep_title,
                    "platform": r.get("platform") or "tiktok",
                    "score": float(r.get("composite_score") or diag.get("composite_score") or 50),
                    "tier": r.get("performance_tier") or diag.get("performance_tier") or "average",
                    "dna": dna,
                    "diagnosis": diag,
                }
            )

    diagnosed.sort(key=lambda x: x["score"], reverse=True)
    top_winners = diagnosed[:3]
    bottom_cautions = [d for d in reversed(diagnosed) if d not in top_winners][:2]

    ch_handle = fetch_studio_settings_from_supabase().get("channel_handle") or DEFAULT_CHANNEL_HANDLE
    prompt = f"""You are synthesizing the self-learning **Channel Playbook (`دستور القناة الحي`)** for Athar Studio ({ch_handle}).
Contrast TOP PERFORMING WINNERS against UNDERPERFORMING CAUTIONARY EPISODES:

TOP 3 WINNERS:
{json.dumps(top_winners, ensure_ascii=False, indent=2)}

BOTTOM CAUTIONARY EXAMPLES:
{json.dumps(bottom_cautions, ensure_ascii=False, indent=2)}

Extract crisp, actionable channel-specific Arabic rules in STRICT JSON:
{{
  "winning_hooks": ["أفضل أنماط الخطاف التي أثبتت نجاحها..."],
  "winning_templates": ["comparison", "stat_timeline", "peak_quote"],
  "winning_angles": ["الزوايا النفسية الأعلى حفظاً ومشاركة..."],
  "winning_debate_styles": ["أسئلة الجدل الأكثر تحفيزاً للتعليقات..."],
  "optimal_duration_sec": {{ "tiktok": 27, "youtube": 240 }},
  "drop_off_traps_to_avoid": ["أخطاء التسرب المرصودة التي يجب تجنبها..."]
}}"""

    synth = call_gemini_parts_json([{"text": prompt}], api_key, temperature=0.25)
    playbook = {
        **synth,
        "top_blueprints": [
            {
                "episode_id": w["episode_id"],
                "title": w["title"],
                "composite_score": w["score"],
                "hook_pattern": (w["dna"] or {}).get("hook_pattern", ""),
                "winning_formula": (w["diagnosis"].get("success_pinpoint") or {}).get("diagnosis", ""),
            }
            for w in top_winners
        ],
        "cautionary_examples": [
            {
                "episode_id": c["episode_id"],
                "title": c["title"],
                "composite_score": c["score"],
                "drop_off_reason": (c["diagnosis"].get("drop_off_pinpoint") or {}).get("diagnosis", ""),
            }
            for c in bottom_cautions
        ],
        "covered_topics_memory": covered_memory[:30],
        "diagnosed_count": len(diagnosed),
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    try:
        _supa_req(
            "POST",
            f"{supa_url}/rest/v1/channel_playbook?on_conflict=id",
            service_key,
            {
                "id": "global",
                "playbook": playbook,
                "diagnosed_count": len(diagnosed),
                "updated_at": playbook["updated_at"],
            },
        )
    except Exception as exc:
        print(f"[forensic-engine] Warning: could not upsert channel_playbook table ({exc})", flush=True)

    return playbook


def generate_clone_winner_ideas(
    winner_ep: Dict[str, Any],
    api_key: str,
    playbook: Optional[Dict[str, Any]] = None,
    content_memory: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    sj = winner_ep.get("script_json") if isinstance(winner_ep.get("script_json"), dict) else {}
    dna = winner_ep.get("episode_dna") or sj.get("episode_dna") or {}
    timeline = winner_ep.get("timeline_map") or sj.get("timeline_map") or []
    diag = winner_ep.get("forensic_diagnosis") or sj.get("forensic_diagnosis") or {}
    success_pin = diag.get("success_pinpoint") or {}

    mem_titles = [clean_label(m.get("title") or "") for m in (content_memory or []) if m.get("title")]

    ch_handle = str(sj.get("channel_handle") or DEFAULT_CHANNEL_HANDLE).strip() or DEFAULT_CHANNEL_HANDLE
    prompt = f"""You are replicating a PROVEN VIRAL FORMULA for "أَثَر" ({ch_handle}).
Analyze the winning video's structure and generate **3 fresh, non-repeated Arabic episode concepts** ("استنساخ وصفة النجاح") that clone the EXACT psychological hook pattern, template rhythm, pacing, and binary ending style — using completely NEW books/laws/angles NEVER covered in `COVERED_TOPICS`.

WINNING EPISODE DNA:
{json.dumps(dna, ensure_ascii=False, indent=2)}

WINNING TIMELINE STRUCTURE:
{json.dumps(timeline, ensure_ascii=False, indent=2)}

WINNING FORENSIC PINPOINT:
{json.dumps(success_pin, ensure_ascii=False, indent=2)}

CHANNEL PLAYBOOK:
{json.dumps(playbook or {}, ensure_ascii=False)}

ALREADY COVERED TOPICS (DO NOT REPEAT ANY):
{json.dumps(mem_titles[:25], ensure_ascii=False)}

OUTPUT STRICT JSON:
{{
  "ideas": [
    {{
      "title": "عنوان جذاب 4-7 كلمات بدون تشكيل",
      "hook_preview": "الخطاف النفسي للثواني الـ4 الأولى",
      "angle": "الزاوية السلوكية",
      "book_suggestion": "اسم الكتاب المقترح بالعربية والإنجليزية",
      "theme": "power",
      "platform": "{winner_ep.get('platform') or 'tiktok'}",
      "target_duration_sec": {int(winner_ep.get('target_duration_sec') or 30)},
      "prompt_payload": "برومبت جاهز للإنتاج يحاكي وصفة نجاح الفيديو الفائز مع الكتاب الجديد..."
    }}
  ]
}}"""
    res = call_gemini_parts_json([{"text": prompt}], api_key, temperature=0.7)
    ideas = res.get("ideas") or []
    return {"ideas": ideas[:3], "source_episode_id": str(winner_ep.get("id") or "")}


def exploit_winner_episode(
    winner_ep: Dict[str, Any],
    exploit_mode: str,
    api_key: str,
    supa_url: str = "",
    supa_key: str = "",
    target_id: str = "",
) -> Dict[str, Any]:
    """
    Executes one of the 3 Outlier Exploitation weapons on a high-performing episode:
    - `remix`: Re-packs the winning insight with a sharper hook, fresh micro-scenario & new visuals
    - `part2`: Generates a sequenced dark/counter sequel linking back to `ملف #<N>` via cliffhanger_ref_file
    - `promote_youtube`: Expands a winning 9:16 Short into a 5-minute (300s) multi-chapter 16:9 documentary
    """
    mode = exploit_mode if exploit_mode in ("remix", "part2", "promote_youtube") else "remix"
    sj = winner_ep.get("script_json") if isinstance(winner_ep.get("script_json"), dict) else {}
    dna = winner_ep.get("episode_dna") or sj.get("episode_dna") or {}
    diag = winner_ep.get("forensic_diagnosis") or sj.get("forensic_diagnosis") or {}
    winner_id = str(winner_ep.get("id") or "")
    winner_title = clean_label(winner_ep.get("title") or sj.get("title") or "حلقة فائزة")
    winner_book_ar = clean_label(sj.get("book_title_ar") or dna.get("book_title_ar") or "")
    winner_book_en = str(sj.get("book_title_en") or "").strip()
    winner_author_ar = clean_label(sj.get("author_ar") or "")
    winner_theme = str(winner_ep.get("theme") or sj.get("theme") or "power").strip().lower()
    winner_file_num = winner_ep.get("file_number") or sj.get("file_number") or dna.get("file_number")
    try:
        winner_file_int = int(winner_file_num) if winner_file_num is not None and int(winner_file_num) > 0 else None
    except Exception:
        winner_file_int = None

    scenes_preview = "\n".join(
        f"- {sc.get('id')}: [{sc.get('template')}] {clean_label(sc.get('displayText') or '')}"
        for sc in (sj.get("scenes") or [])[:8]
        if isinstance(sc, dict)
    )
    playbook, memory = fetch_learning_context_from_supabase()
    max_fn = max((int(m["file_number"]) for m in memory if m.get("file_number")), default=len(memory))
    next_file_num = allocate_next_episode_number(offline_baseline=max_fn)

    book_ctx = f"الكتاب: {winner_book_ar} ({winner_book_en}) للمؤلف {winner_author_ar}" if winner_book_ar else "فكرة/ظاهرة سلوكية مستقلة"

    if mode == "promote_youtube":
        target_platform = "youtube"
        target_duration = 300
        prod_mode = "youtube_long"
        is_seamless = False
        tone_val = "sharp"
        cliff_ref = winner_file_int
        new_slug = f"athar-yt-{hex(int(time.time()))[2:]}"
        weapon_prompt = (
            f"ترقية هذه الحلقة الفائزة إلى حلقة يوتيوب وثائقية متكاملة (5 دقائق / 6-7 فصول / ~700 كلمة عربية):\n"
            f"الحلقة الأصلية: {winner_title} | {book_ctx}\n"
            f"الزاوية النفسية الفائزة: {clean_label(dna.get('psychological_angle') or '')}\n"
            f"نقاط القوة المكتشفة: {json.dumps(diag.get('success_pinpoint') or {}, ensure_ascii=False)}\n"
            f"مشاهد الفيديو القصير الأصلي:\n{scenes_preview}\n\n"
            f"المطلوب: التوسع في الجذر التاريخي والنفسي، تشريح 3 سيناريوهات واقعية في العمل والعلاقات، بطاقة `pause_dossier` للأدلة الخفية، ومقارنة `comparison` حاسمة."
        )
    elif mode == "part2":
        target_platform = "tiktok"
        orig_pm = str(winner_ep.get("production_mode") or sj.get("production_mode") or "standard_30s")
        target_duration = 15 if orig_pm == "loop_shock_15s" else 28
        prod_mode = "loop_shock_15s" if target_duration <= 18 else "standard_30s"
        is_seamless = True
        tone_val = "sharp"
        cliff_ref = winner_file_int
        new_slug = f"athar-tt-{hex(int(time.time()))[2:]}"
        ref_txt = f"ملف رقم {winner_file_int}" if winner_file_int else f"الحلقة السابقة ({winner_title})"
        weapon_prompt = (
            f"الجزء الثاني / الوجه الآخر (Sequel & Counter-Angle) للحلقة الفائزة:\n"
            f"المرجع الأساسي: {ref_txt} بعنوان «{winner_title}» | {book_ctx}\n"
            f"ملخص ما طُرح في الجزء الأول:\n{scenes_preview}\n\n"
            f"المطلوب: كشف الوجه المظلم أو الاستثناء الخطير الذي لم يُقل في {ref_txt}، مع دعوة بصرية/سردية طبيعية للعودة إلى {ref_txt} على الحساب لاستكمال الملف الكامل."
        )
    else:  # remix
        target_platform = "tiktok"
        orig_pm = str(winner_ep.get("production_mode") or sj.get("production_mode") or "standard_30s")
        target_duration = 15 if orig_pm == "loop_shock_15s" else 28
        prod_mode = "loop_shock_15s" if target_duration <= 18 else "standard_30s"
        is_seamless = True
        tone_val = "sharp"
        cliff_ref = None
        new_slug = f"athar-tt-{hex(int(time.time()))[2:]}"
        weapon_prompt = (
            f"إعادة تدوير بزاوية أشرس (High-Retention Remix لنشرها بعد 14-21 يوماً) لفكرة الحلقة الفائزة:\n"
            f"الحلقة الفائزة: «{winner_title}» | {book_ctx}\n"
            f"النص الأصلي:\n{scenes_preview}\n\n"
            f"المطلوب: الحفاظ على جوهر القاعدة السلوكية الفائزة، لكن مع خطاف (Hook) أشرس بخسارة غير مرئية مختلفة كلياً، ومثال يومي جديد تماماً، ومشاهد بصرية جديدة كلياً (`visual_search_query_en` غير مكررة) مع بطاقة `pause_dossier` لرفع التوقّف والمشاهدة."
        )

    director_prompt = build_prompt(
        weapon_prompt,
        platform=target_platform,
        target_duration_sec=target_duration,
        slug=new_slug,
        preferred_theme=winner_theme,
        playbook_context=playbook,
        content_memory=memory,
        production_mode=prod_mode,
        seamless_loop=is_seamless,
        tone_intensity=tone_val,
        file_number=next_file_num,
        cliffhanger_ref_file=cliff_ref,
    )
    raw = call_gemini_flash(director_prompt, api_key)
    meta = postprocess_director_output(
        raw,
        slug=new_slug,
        platform=target_platform,
        target_duration_sec=target_duration,
        user_prompt=weapon_prompt,
        preferred_theme=winner_theme,
        production_mode=prod_mode,
        seamless_loop=is_seamless,
        tone_intensity=tone_val,
        file_number=next_file_num,
        cliffhanger_ref_file=cliff_ref,
        source_episode_id=winner_id,
    )
    sj_out = meta["script_json"]
    council_res, sj_out = CriticCouncil(use_script_llm=bool(api_key.strip())).run(
        sj_out,
        verify_disk_assets=False,
        enable_visual_critic=False,
        episode_number=next_file_num,
        persist_to_supabase=False,
    )
    sj_out["critic_council_report"] = council_res.to_dict()
    core_payload: Dict[str, Any] = {
        "slug": new_slug,
        "platform": target_platform,
        "target_duration_sec": target_duration,
        "user_prompt": weapon_prompt[:600],
        "status": "script_ready",
        "title": meta["title"],
        "cover_headline": meta["cover_headline"],
        "caption": meta["caption"],
        "pinned_comment": meta["pinned_comment"],
        "script_json": sj_out,
        "error_log": None,
    }
    optional_fields: Dict[str, Any] = {
        "theme": meta["theme"],
        "book_slug": meta["book_slug"],
        "publish_kit": meta["publish_kit"],
        "episode_dna": meta["episode_dna"],
        "timeline_map": meta["timeline_map"],
        "production_mode": prod_mode,
        "seamless_loop": is_seamless,
        "tone_intensity": tone_val,
        "file_number": next_file_num,
        **({"cliffhanger_ref_file": cliff_ref} if cliff_ref else {}),
        **({"source_episode_id": winner_id} if winner_id else {}),
    }

    created_ep_id = target_id.strip()
    if supa_url and supa_key:
        if created_ep_id:
            q = urllib.parse.urlencode({"id": f"eq.{created_ep_id}"})
            try:
                _supa_req("PATCH", f"{supa_url}/rest/v1/episodes?{q}", supa_key, {**core_payload, **optional_fields})
            except Exception:
                _supa_req("PATCH", f"{supa_url}/rest/v1/episodes?{q}", supa_key, core_payload)
        else:
            try:
                rows = _supa_req("POST", f"{supa_url}/rest/v1/episodes", supa_key, {**core_payload, **optional_fields})
            except Exception:
                rows = _supa_req("POST", f"{supa_url}/rest/v1/episodes", supa_key, core_payload)
            if isinstance(rows, list) and rows:
                created_ep_id = str(rows[0].get("id") or "")

    write_episode_workspace(sj_out, episode_id=created_ep_id or new_slug)
    return {
        "exploit_mode": mode,
        "source_episode_id": winner_id,
        "created_episode_id": created_ep_id,
        "slug": new_slug,
        "platform": target_platform,
        "production_mode": prod_mode,
        "file_number": next_file_num,
        "title": meta["title"],
    }


def _persist_diagnosis_to_supabase(
    supa_url: str,
    service_key: str,
    episode: Dict[str, Any],
    diag: Dict[str, Any],
    snapshot: Optional[Dict[str, Any]] = None,
) -> None:
    ep_id = str(episode.get("id") or "")
    if not ep_id:
        return
    sj = episode.get("script_json") if isinstance(episode.get("script_json"), dict) else {}
    book_slug = derive_book_slug(episode)
    dna = episode.get("episode_dna") or sj.get("episode_dna") or build_episode_dna(sj, book_slug=book_slug)
    timeline = episode.get("timeline_map") or sj.get("timeline_map") or build_timeline_map(sj)

    sj["book_slug"] = book_slug
    sj["episode_dna"] = dna
    sj["timeline_map"] = timeline
    sj["forensic_diagnosis"] = diag
    if snapshot:
        snaps = sj.get("analytics_snapshots") if isinstance(sj.get("analytics_snapshots"), list) else []
        snaps.append(snapshot)
        sj["analytics_snapshots"] = snaps

    core = {"script_json": sj}
    optional = {
        "book_slug": book_slug,
        "episode_dna": dna,
        "timeline_map": timeline,
        "forensic_diagnosis": diag,
        "performance_tier": diag["performance_tier"],
        "composite_score": diag["composite_score"],
    }
    q = urllib.parse.urlencode({"id": f"eq.{ep_id}"})
    try:
        _supa_req("PATCH", f"{supa_url}/rest/v1/episodes?{q}", service_key, {**core, **optional})
    except Exception:
        _supa_req("PATCH", f"{supa_url}/rest/v1/episodes?{q}", service_key, core)

    ws = get_episode_workspace(book_slug, ep_id, create=True)
    (ws["analytics_dir"] / "forensic_diagnosis.json").write_text(
        json.dumps(diag, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Athar Studio Forensic Analytics & Self-Learning Engine")
    p.add_argument("action", choices=["extract", "diagnose", "clone-winner", "exploit-winner", "recompute-playbook"])
    p.add_argument("--episode-file", required=True)
    p.add_argument("--exploit-mode", default="remix", choices=["remix", "part2", "promote_youtube"])
    p.add_argument("--target-id", default="")
    p.add_argument("--metrics-json", default="")
    p.add_argument("--images", default="")
    p.add_argument("--snapshot-hours", type=int, default=24)
    p.add_argument("--analytics-id", default="")
    p.add_argument("--out", default="")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY")

    supa_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    ep = json.loads(Path(args.episode_file).read_text(encoding="utf-8"))
    out_obj: Dict[str, Any] = {}

    if args.action == "extract":
        imgs = [x.strip() for x in args.images.split(",") if x.strip()]
        sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
        if not imgs and isinstance(sj.get("pending_analytics_images"), list):
            imgs = [str(u) for u in sj["pending_analytics_images"] if u]
        snap_hours = int(sj.get("pending_snapshot_hours") or args.snapshot_hours)
        metrics = extract_metrics_from_screenshots(
            imgs,
            platform=str(ep.get("platform") or "tiktok"),
            snapshot_hours=snap_hours,
            api_key=api_key,
        )
        ch_avg = compute_channel_averages(supa_url, supa_key) if supa_url and supa_key else {}
        diag = diagnose_episode(ep, metrics, api_key, channel_avg=ch_avg)
        if supa_url and supa_key:
            try:
                _supa_req(
                    "POST",
                    f"{supa_url}/rest/v1/episode_analytics",
                    supa_key,
                    {
                        "episode_id": ep["id"],
                        "platform": ep.get("platform") or "tiktok",
                        "snapshot_hours": int(metrics.get("snapshot_hours") or args.snapshot_hours),
                        "screenshot_urls": imgs,
                        "raw_metrics": metrics,
                        "views": int(metrics.get("views") or 0),
                        "avg_watch_sec": metrics.get("avg_watch_sec"),
                        "retention_pct": metrics.get("retention_pct"),
                        "completion_pct": metrics.get("completion_pct"),
                        "drop_off_sec": metrics.get("drop_off_sec"),
                        "likes": int(metrics.get("likes") or 0),
                        "saves": int(metrics.get("saves") or 0),
                        "shares": int(metrics.get("shares") or 0),
                        "comments": int(metrics.get("comments") or 0),
                        "new_followers": int(metrics.get("new_followers") or 0),
                        "ctr_pct": metrics.get("ctr_pct"),
                        "retention_curve_notes": metrics.get("retention_curve_notes"),
                        "diagnosis_status": "diagnosed",
                    },
                )
            except Exception as exc:
                print(f"[forensic-engine] episode_analytics insert skipped ({exc})", flush=True)
            _persist_diagnosis_to_supabase(supa_url, supa_key, ep, diag, snapshot={**metrics, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
            recompute_channel_playbook(supa_url, supa_key, api_key)
        out_obj = {"metrics": metrics, "diagnosis": diag}

    elif args.action == "diagnose":
        metrics = json.loads(Path(args.metrics_json).read_text(encoding="utf-8")) if args.metrics_json else (ep.get("latest_metrics") or {})
        ch_avg = compute_channel_averages(supa_url, supa_key) if supa_url and supa_key else {}
        diag = diagnose_episode(ep, metrics, api_key, channel_avg=ch_avg)
        if supa_url and supa_key:
            _persist_diagnosis_to_supabase(supa_url, supa_key, ep, diag, snapshot=metrics)
            recompute_channel_playbook(supa_url, supa_key, api_key)
        out_obj = {"diagnosis": diag}

    elif args.action == "clone-winner":
        playbook, memory = fetch_learning_context_from_supabase()
        cloned = generate_clone_winner_ideas(ep, api_key, playbook=playbook, content_memory=memory)
        sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
        sj["cloned_ideas"] = cloned["ideas"]
        if supa_url and supa_key and ep.get("id"):
            q = urllib.parse.urlencode({"id": f"eq.{ep['id']}"})
            _supa_req("PATCH", f"{supa_url}/rest/v1/episodes?{q}", supa_key, {"script_json": sj})
        out_obj = cloned

    elif args.action == "exploit-winner":
        out_obj = exploit_winner_episode(
            ep,
            exploit_mode=args.exploit_mode,
            api_key=api_key,
            supa_url=supa_url,
            supa_key=supa_key,
            target_id=args.target_id,
        )

    elif args.action == "recompute-playbook":
        if not (supa_url and supa_key):
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required")
        out_obj = recompute_channel_playbook(supa_url, supa_key, api_key)

    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(out_obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        print(json.dumps(out_obj, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[forensic-engine] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
