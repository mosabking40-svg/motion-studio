#!/usr/bin/env python3
"""
Athar Studio Cloud Director:
Uses Gemini (`GEMINI_API_KEY`) with dynamic `ListModels` auto-discovery and automatic
fallback across active Flash/Pro models to generate complete Arabic documentary scripts
for TikTok (9:16, 5-7 punchy scenes) or YouTube (16:9, 16-22 multi-chapter scenes),
strictly enforcing 1-to-1 word parity between clean `displayText` and lightly vocalized
`spokenText` (with natural Sukoon pauses / الوقف على السكون), plus viral metadata.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
SSML_RE = re.compile(r"<[^>]+>")
TRAILING_SHORT_VOWEL_BEFORE_PUNCT_RE = re.compile(r"([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+([،,.:؛!؟]+)$")
TRAILING_SHORT_VOWEL_AT_END_RE = re.compile(r"([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+$")

VALID_ARCHETYPES = {
    "hook-card",
    "twist-card",
    "book-card",
    "author-quote",
    "real-world-card",
    "signature-outro",
    "HookImpactScene",
    "SplitPhilosophyScene",
    "RealityTensionScene",
    "QuestionCardScene",
    "PracticalBlueprintScene",
    "LoopTakeawayScene",
}

VALID_EMOTIONS = {
    "hook",
    "tension",
    "philosophy",
    "revelation",
    "calm",
    "action",
    "takeaway",
    "loop",
}

VALID_SFX = {
    "paper-tear",
    "page-flip",
    "whip-pan",
    "pen-scratch",
    "clock-tick",
    "heartbeat",
    "bass-boom",
    "riser",
    "camera-click",
    "chime-gold",
    "whoosh-soft",
    "ambient-drone",
}

VALID_MOTIFS = {
    "bust",
    "watch",
    "hourglass",
    "compass",
    "scale",
    "book",
    "chess",
    "handshake",
    "pen",
    "brain",
    "pillar",
    "lantern",
    "key",
    "crown",
    "scroll",
    "ship",
    "mirror",
    "mountain",
    "eye",
    "heart",
}

VALID_THEMES = {"power", "mind", "habits"}
VALID_TEMPLATES = {"comparison", "stat_timeline", "peak_quote"}


ARABIC_CHAR_RE = re.compile(r"[\u0600-\u06FF]")
PROMPT_NOISE_RE = re.compile(
    r"\b(archival|engraving|vintage|19th[- ]century|hardcover|book cover|illustration|prompt|placeholder|fallback|monochrome|halftone|portrait)\b",
    re.IGNORECASE,
)
DUPLICATE_PARTICLE_SET = {
    "و", "ف", "ب", "ك", "ل", "ال", "في", "من", "على", "الى", "عن", "ان",
    "ما", "لا", "قد", "لم", "لن", "او", "ثم", "بل", "هذا", "هذه", "التي", "الذي",
}


def strip_diacritics(text: str) -> str:
    return DIACRITICS_RE.sub("", text or "")


def strip_ssml(text: str) -> str:
    return re.sub(r"\s+", " ", SSML_RE.sub(" ", text or "")).strip()


def sanitize_arabic_text(text: str, strip_tashkeel: bool = False) -> str:
    """
    Cleans Arabic narration & card copy before TTS/rendering:
    - Removes tatweel/detached article stubs causing stutters (e.g. 'الـ اللطف' -> 'اللطف')
    - Collapses consecutive duplicate particles (e.g. 'في في', 'من من')
    - Fixes common typos ('تطبيق العملي' -> 'التطبيق العملي') and messy punctuation
    """
    s = strip_ssml(text)
    if not s:
        return ""

    # Fix detached tatweel prefix stubs like 'الـ اللطف' or 'والـ لطف' before removing tatweel
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: f"{m.group(1) or ''}ال",
        s,
    )
    s = re.sub(
        r"(?<!\S)([وفبكل])\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1),
        s,
    )
    s = s.replace("\u0640", "")

    # Also catch detached 'ال اللطف' / 'وال اللطف' without tatweel
    s = re.sub(
        r"(?<!\S)([وفبك])?ال\s+(?=ال[\u0621-\u064A\u064B-\u065F])",
        lambda m: m.group(1) or "",
        s,
    )

    # Fix common Arabic editorial typo
    s = re.sub(r"(^|\s)تطبيق\s+العملي(?=\s|$)", r"\1التطبيق العملي", s)

    # Normalize punctuation & spacing
    s = re.sub(r"\.{3,}|…+", "، ", s)
    s = re.sub(r"[،,]{2,}", "،", s)
    s = re.sub(r"\.{2,}", ".", s)
    s = re.sub(r"[؟?]{2,}", "؟", s)
    s = re.sub(r"!{2,}", "!", s)
    s = re.sub(r"\s+([،.؛!؟:])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:])", r"\1 \2", s)

    # Collapse accidental consecutive duplicate particles
    tokens = s.split()
    deduped: List[str] = []
    for tok in tokens:
        norm = normalize_arabic(tok)
        if deduped:
            prev_norm = normalize_arabic(deduped[-1])
            if norm and norm == prev_norm and norm in DUPLICATE_PARTICLE_SET:
                # Prefer the token that carries punctuation if the previous lacked it
                if re.search(r"[،.؛!؟:]$", tok) and not re.search(r"[،.؛!؟:]$", deduped[-1]):
                    deduped[-1] = tok
                continue
        deduped.append(tok)

    result = re.sub(r"\s+", " ", " ".join(deduped)).strip()
    if strip_tashkeel:
        result = strip_diacritics(result)
    return result


def clean_label(text: Optional[str]) -> str:
    return sanitize_arabic_text(text or "", strip_tashkeel=True)


def ensure_arabic_field(text: Optional[str], fallback: str = "") -> str:
    cleaned = clean_label(text)
    if not cleaned:
        return fallback
    if PROMPT_NOISE_RE.search(cleaned):
        return fallback
    if ARABIC_CHAR_RE.search(cleaned):
        return cleaned
    return fallback


def normalize_arabic(token: str) -> str:
    t = strip_diacritics(token)
    t = re.sub(r"[أإآ]", "ا", t)
    t = t.replace("ة", "ه").replace("ى", "ي")
    t = re.sub(r"""[.,،؛:!؟"'«»()\-—–…]""", "", t)
    return t.strip()


def apply_sukoon_pause_rule(spoken_text: str) -> str:
    """
    Enforces الوقف على السكون: removes trailing short vowel haraka before punctuation or
    at the end of an utterance (while keeping tanween fath on alif like معروفاً / شيئاً intact).
    """
    tokens = sanitize_arabic_text(spoken_text, strip_tashkeel=False).split()
    out: List[str] = []
    for idx, tok in enumerate(tokens):
        is_last = idx == len(tokens) - 1
        if re.search(r"[،,.:؛!؟]+$", tok):
            tok = TRAILING_SHORT_VOWEL_BEFORE_PUNCT_RE.sub(r"\1\2", tok)
        elif is_last:
            tok = TRAILING_SHORT_VOWEL_AT_END_RE.sub(r"\1", tok)
        out.append(tok)
    return " ".join(out)


def enforce_word_parity(display_text: str, spoken_text: str) -> Tuple[str, str]:
    """
    Guarantees exact 1-to-1 word count and word order parity between clean displayText
    and lightly vocalized spokenText so faster-whisper & LiveWordHighlighter align 1:1.
    """
    clean_spoken = apply_sukoon_pause_rule(spoken_text)
    clean_display = sanitize_arabic_text(display_text, strip_tashkeel=True)

    if not clean_spoken and clean_display:
        clean_spoken = clean_display
    if not clean_display and clean_spoken:
        clean_display = strip_diacritics(clean_spoken)

    spoken_tokens = clean_spoken.split()
    display_tokens = clean_display.split()

    if len(spoken_tokens) == len(display_tokens) and len(spoken_tokens) > 0:
        # Ensure normalized tokens match 1:1; if any token diverged, sync from spoken token cleanly
        reconciled_display: List[str] = []
        for d_tok, s_tok in zip(display_tokens, spoken_tokens):
            if normalize_arabic(d_tok) == normalize_arabic(s_tok):
                reconciled_display.append(strip_diacritics(d_tok))
            else:
                reconciled_display.append(strip_diacritics(s_tok))
        return " ".join(reconciled_display), " ".join(spoken_tokens)

    # Reconstruct displayText directly from spoken_tokens preserving natural display punctuation
    reconciled = [strip_diacritics(tok) for tok in spoken_tokens]
    return " ".join(reconciled), " ".join(spoken_tokens)


def compute_scene_plan(platform: str, target_duration_sec: int) -> Tuple[int, int]:
    """Returns (target_scenes, target_total_words) scaled cleanly to platform and duration."""
    dur = max(15, min(600, int(target_duration_sec)))
    words_per_sec = 2.65
    target_words = max(32, int(round(dur * words_per_sec)))

    if platform == "youtube":
        if dur >= 150:
            scenes = max(16, min(22, int(round(dur / 16))))
        else:
            scenes = max(6, min(15, int(round(dur / 12))))
    else:
        if dur <= 35:
            scenes = 5
        elif dur <= 50:
            scenes = 6
        else:
            scenes = max(5, min(8, int(round(dur / 8))))

    return scenes, target_words


def build_prompt(
    user_prompt: str,
    platform: str,
    target_duration_sec: int,
    slug: str,
    preferred_theme: str = "",
) -> str:
    scene_count, total_words = compute_scene_plan(platform, target_duration_sec)
    words_per_scene = max(10, int(round(total_words / scene_count)))
    is_youtube = platform == "youtube"
    chapter_count = 4 if scene_count <= 18 else 5

    archetype_guide = (
        "Use a rich documentary mix of archetypes AND behavioral templates across scenes: "
        "'hook-card' (Scene01), 'book-card', 'author-quote', 'SplitPhilosophyScene', "
        "'RealityTensionScene', 'QuestionCardScene', 'twist-card', 'PracticalBlueprintScene', "
        "'real-world-card', and end the final scene with 'signature-outro'. "
        "Additionally, assign `template` on 2-3 middle scenes from: "
        "`\"comparison\"` (split-screen Side A vs Side B), "
        "`\"stat_timeline\"` (kinetic animated year/metric counter like 1513 or 75%), "
        "and `\"peak_quote\"` (full-screen dramatic spotlight quote)."
    )

    theme_hint = (
        f'Use `"theme": "{preferred_theme}"`.'
        if preferred_theme in VALID_THEMES
        else 'Choose `"theme"` from `"power"` (authority/psychology/Machiavelli/crimson+obsidian), '
        '`"mind"` (philosophy/cognition/neuroscience/steel-blue+gold), or '
        '`"habits"` (discipline/productivity/atomic habits/emerald+charcoal).'
    )

    chapter_instruction = (
        f"""
- Because platform='youtube', structure the {scene_count} scenes into {chapter_count} cohesive documentary chapters!
- Every scene MUST include `"chapterNumber"` (1..{chapter_count}) and `"chapterTitle"` (clean bold Arabic chapter name, 2-5 words, ZERO diacritics), and mark the first scene of each chapter with `"isChapterStart": true` (others `false`).
- Include at least 3 `"kineticAccent"` moments across the video (`counter`, `timeline`, or `badge`).
"""
        if is_youtube
        else """
- Include 1-2 `"kineticAccent"` moments (`counter`, `timeline`, or `badge`) where numbers or progression add impact.
"""
    )

    return f"""You are the Lead Director & Psychological Scriptwriter for "أَثَر" (@athar.doc), a cinematic Arabic editorial philosophy & psychology documentary studio.

TASK:
Create a complete production JSON script for the following topic/book/idea:
"{user_prompt}"

TARGET FORMAT:
- slug: "{slug}"
- platform: "{platform}" ({'16:9 YouTube deep-dive multi-chapter documentary' if is_youtube else '9:16 TikTok/Reels viral documentary'})
- target_duration_sec: {target_duration_sec} seconds
- exact scene count: {scene_count} scenes (Scene01 .. Scene{scene_count:02d})
- total Arabic narration words across all scenes: ~{total_words} words (~{words_per_scene} words per scene)
- {theme_hint}

NON-NEGOTIABLE ARABIC & ALIGNMENT RULES:
1. EXACT 1:1 WORD PARITY: In EVERY scene, `displayText` and `spokenText` MUST contain the EXACT SAME Arabic words in the EXACT SAME order! They must differ ONLY by Tashkeel/diacritics. NEVER put `<break/>` tags, never omit words, never summarize, never reorder words between `displayText` and `spokenText`.
2. CLEAN DISPLAY TEXT: `displayText`, `title`, `cover_headline`, `cover_a_headline`, `cover_b_headline`, `caption`, `pinned_comment`, and all card labels (`bookTitle`, `authorName`, `hookHeadline`, `quoteText`, `stampText`, `secondaryText`, `steps`, `chapterTitle`) MUST have ZERO cluttered diacritics/Tashkeel so Arabic typography renders razor-sharp.
3. LIGHT VOCALIZATION & SUKOON STOPS IN `spokenText`: Give `spokenText` light, accurate vocalization (Tashkeel on key verbs/ambiguous words) and strictly follow `الوقف على السكون` (never place a short vowel haraka on the final letter before a comma, period, question mark, or end of sentence; keep tanween fath on alif like `معروفاً`, `شيئاً` when grammatically natural).
4. PSYCHOLOGICAL HOOK & ZEIGARNIK LOOP:
   - Scene01 MUST open with an irresistible counter-intuitive psychological hook (`archetype: "hook-card"`, `emotion: "hook"`, `sfxCue: "bass-boom"`).
   - Final scene MUST deliver a complete, unforgettable closing insight (`archetype: "signature-outro"`, `emotion: "takeaway"`, `sfxCue: "chime-gold"` or `"bass-boom"`, `assets: []`) — NEVER end on a cut-off sentence.
   - Reserve `sfxCue: "bass-boom"` ONLY for Scene01 and optionally the final scene; other scenes use `"chime-gold"`, `"paper-tear"`, `"page-flip"`, `"clock-tick"`, `"heartbeat"`, or `"pen-scratch"`.
5. VISUALS, REAL BOOK COVERS, NON-REPEATING SEARCH QUERIES & TEMPLATES:
   - {archetype_guide}
   - Top-level book metadata (populate when topic relates to a book or thinker):
     * `book_title_ar`: Arabic book title (e.g. `الأمير`, `العادات الذرية`, `أمة الدوبامين`)
     * `book_title_en`: exact English book title (e.g. `The Prince`, `Atomic Habits`, `Dopamine Nation`)
     * `author_en`: exact English author name (e.g. `Niccolo Machiavelli`, `James Clear`, `Anna Lembke`)
     * `cover_search_query_en`: concrete English search query for Cover A dramatic portrait/object (e.g. `Niccolo Machiavelli renaissance portrait painting`)
   - Every non-outro scene MUST provide `"visual_search_query_en"`: a concrete, distinct English image search query for that scene (e.g. `"Niccolo Machiavelli portrait painting"`, `"chess pieces dark strategy"`, `"modern office tension silhouette"`). NEVER repeat the same query across scenes!
   - Each scene (except `signature-outro`) MUST also define 1-2 items in `assets` with:
     `id` (kebab-case ASCII), `filename` (`<id>.png`), `prompt` (concise English visual description), `type` (`"cutout"`), `motif` (choose strictly from: `bust`, `watch`, `hourglass`, `compass`, `scale`, `book`, `chess`, `handshake`, `pen`, `brain`, `pillar`, `lantern`, `key`, `crown`, `scroll`, `ship`, `mirror`, `mountain`, `eye`, `heart`).
   - Provide relevant archetype/template fields in CLEAN ARABIC ONLY:
     * `hook-card`: `hookHeadline` (3-6 Arabic words), `stampText`, and optionally `strikeWord` or `hookKeyword`
     * `book-card`: `bookTitle` (clean Arabic book title), `bookSubtitle` (Arabic author name & topic), `book_title_en`, `author_en`, `stampText`
     * `author-quote`: `authorName`, `authorRole`, `dossierTag`, `quoteText` (2-3 concise Arabic lines separated by `\n`), `line2CuePhrase`, `highlightPhrase`, `highlightCuePhrase`
     * `twist-card`: `stampText`, `dossierTag`, `quoteText` (prefix), `strikeWord`, `secondaryText`
     * `real-world-card`: `stampText` (e.g. `على أرض الواقع`), `fieldNoteLabel` (always spell `التطبيق العملي` with `ال`), `fieldNoteAction`
     * `PracticalBlueprintScene`: `steps` (array of 3 concise actionable Arabic bullets)
     * If `template === "comparison"`: include `comparisonData`: `{{"sideALabel": "...", "sideAText": "...", "sideAQueryEn": "...", "sideBLabel": "...", "sideBText": "...", "sideBQueryEn": "..."}}`
     * If `template === "stat_timeline"`: include `statData`: `{{"value": 1513, "from": 1450, "prefix": "", "suffix": "", "unitLabel": "...", "isYear": true, "timelineTicks": ["...", "..."]}}`
     * If `template === "peak_quote"`: include `quoteText` (one powerful pivotal Arabic sentence), `authorName`, `highlightWords`
   - `annotations`: keep empty `[]` on most scenes; use at most 2 intentional annotations total across the video (`circle` or `cross-out`).
   - `highlightWords`: array of 2-4 exact words copied verbatim from `displayText`.
{chapter_instruction}
6. PUBLISHING KIT & DUAL A/B THUMBNAILS:
   - `title`: crisp Arabic episode title (4-8 words, ZERO diacritics)
   - `cover_headline` & `cover_a_headline`: ultra-punchy 3-5 word loss-aversion Arabic cover headline for Thumbnail A (ZERO diacritics)
   - `cover_b_headline`: high-contrast curiosity 3-5 word Arabic headline for Thumbnail B alongside the real book cover (ZERO diacritics)
   - `subtitle`: 1 crisp Arabic subtitle sentence (ZERO diacritics)
   - `caption`: engaging Arabic post description + 5-7 relevant Arabic hashtags (`#أثر ...`)
   - `pinned_comment`: engaging Arabic discussion question for comments

OUTPUT STRICTLY VALID JSON MATCHING THIS SCHEMA (NO markdown fences, NO commentary):
{{
  "theme": "power",
  "title": "...",
  "cover_headline": "...",
  "cover_a_headline": "...",
  "cover_b_headline": "...",
  "subtitle": "...",
  "book_title_ar": "...",
  "book_title_en": "...",
  "author_en": "...",
  "cover_search_query_en": "...",
  "caption": "...",
  "pinned_comment": "...",
  "hashtags": ["#أثر", "..."],
  "coverPrompt": "concise English prompt for main archival engraving hero cutout",
  "scenes": [
    {{
      "id": "Scene01",
      "archetype": "hook-card",
      "template": "",
      "visual_search_query_en": "chess king dark dramatic lighting",
      "chapterNumber": 1,
      "chapterTitle": "...",
      "isChapterStart": true,
      "displayText": "...",
      "spokenText": "...",
      "hookHeadline": "...",
      "stampText": "...",
      "secondaryText": "...",
      "emotion": "hook",
      "sfxCue": "bass-boom",
      "highlightWords": ["...", "..."],
      "estimatedDurationSec": 5.0,
      "assets": [
        {{
          "id": "hero-object",
          "filename": "hero-object.png",
          "prompt": "archival 19th-century ink engraving of ...",
          "type": "cutout",
          "motif": "hourglass"
        }}
      ],
      "annotations": []
    }}
  ]
}}"""


NON_TEXT_MODEL_KEYWORDS = (
    "embedding",
    "imagen",
    "veo",
    "tts",
    "audio",
    "robotics",
    "computer-use",
    "aqa",
    "-image",
    "image-generation",
)


def _fetch_models_for_version(api_version: str, api_key: str) -> List[str]:
    models: List[str] = []
    page_token = ""
    for _ in range(5):
        qs = f"key={api_key}&pageSize=100"
        if page_token:
            qs += f"&pageToken={page_token}"
        url = f"https://generativelanguage.googleapis.com/{api_version}/models?{qs}"
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        for m in data.get("models") or []:
            methods = m.get("supportedGenerationMethods") or []
            if "generateContent" not in methods:
                continue
            raw_name = str(m.get("name") or "")
            short_name = re.sub(r"^models/", "", raw_name).strip()
            low = short_name.lower()
            if "gemini" not in low:
                continue
            if any(bad in low for bad in NON_TEXT_MODEL_KEYWORDS):
                continue
            models.append(short_name)
        page_token = str(data.get("nextPageToken") or "").strip()
        if not page_token:
            break
    return models


def _rank_model(api_version: str, name: str) -> Tuple[int, int, int, str]:
    low = name.lower()
    is_lite = 1 if ("lite" in low or "8b" in low) else 0
    ver_bonus = 0 if api_version == "v1beta" else 1

    # Priority 1: Latest gemini-3 Flash models
    if "gemini-3" in low and "flash" in low:
        tier = 1
    # Priority 2: gemini-flash-latest or gemini-2.5-flash variants
    elif low == "gemini-flash-latest" or "gemini-2.5-flash" in low:
        tier = 2
    # Priority 3: Any other gemini-*-flash* model
    elif "flash" in low:
        tier = 3
    # Priority 4: Any other gemini-3* or gemini-2.5* text model supporting generateContent
    elif "gemini-3" in low or "gemini-2.5" in low:
        tier = 4
    else:
        tier = 5

    # Prefer gemini-3.0 / gemini-3 / gemini-2.5-flash over flash-latest / older versions inside same tier
    sub_rank = 0
    if "gemini-3" in low:
        sub_rank = 0
    elif "gemini-2.5" in low:
        sub_rank = 1
    elif "flash-latest" in low:
        sub_rank = 2
    elif "gemini-2.0" in low:
        sub_rank = 3
    else:
        sub_rank = 4

    return (tier, is_lite, sub_rank + ver_bonus, name)


def discover_gemini_models(api_key: str) -> List[Tuple[str, str]]:
    """
    Dynamically queries Gemini ListModels on v1beta (and v1 fallback), filters to active
    text generateContent models, prints them for CI logs, and ranks them by priority.
    """
    discovered: List[Tuple[str, str]] = []
    seen_names = set()

    for api_version in ("v1beta", "v1"):
        try:
            names = _fetch_models_for_version(api_version, api_key)
            for name in names:
                if name not in seen_names:
                    seen_names.add(name)
                    discovered.append((api_version, name))
        except Exception as exc:
            print(f"[cloud-director] ListModels {api_version} warning: {exc}", flush=True)

    if not discovered:
        print(
            "[cloud-director] ListModels returned no candidates; using built-in fallback list.",
            flush=True,
        )
        return [
            ("v1beta", "gemini-3-flash-preview"),
            ("v1beta", "gemini-flash-latest"),
            ("v1beta", "gemini-2.5-flash"),
            ("v1", "gemini-2.5-flash"),
        ]

    ranked = sorted(discovered, key=lambda item: _rank_model(item[0], item[1]))
    print(
        f"[cloud-director] Discovered Gemini generateContent models ({len(ranked)}): "
        f"{[f'{v}/{m}' for v, m in ranked]}",
        flush=True,
    )
    return ranked


def _extract_json_from_response(parsed: Dict[str, Any]) -> Dict[str, Any]:
    candidates = parsed.get("candidates") or []
    if not candidates:
        raise ValueError(f"Empty Gemini candidates: {str(parsed)[:400]}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    non_thought_texts = [
        str(p.get("text") or "")
        for p in parts
        if isinstance(p, dict) and not p.get("thought") and p.get("text")
    ]
    text = (
        "\n".join(non_thought_texts)
        if non_thought_texts
        else str((parts[-1] if parts else {}).get("text") or "")
    ).strip()

    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()

    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            obj = json.loads(text[start : end + 1])
        else:
            raise

    if not isinstance(obj, dict) or not isinstance(obj.get("scenes"), list):
        raise ValueError("Parsed JSON is missing valid 'scenes' list")
    return obj


def _post_generate_content(
    api_version: str,
    model_name: str,
    api_key: str,
    prompt: str,
    use_json_mime: bool,
) -> Dict[str, Any]:
    url = (
        f"https://generativelanguage.googleapis.com/{api_version}/models/"
        f"{model_name}:generateContent?key={api_key}"
    )
    gen_cfg: Dict[str, Any] = {"temperature": 0.65}
    if use_json_mime:
        gen_cfg["responseMimeType"] = "application/json"

    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": gen_cfg,
    }
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=110) as resp:
        raw = resp.read().decode("utf-8")
    return _extract_json_from_response(json.loads(raw))


def call_gemini_flash(prompt: str, api_key: str) -> Dict[str, Any]:
    candidates = discover_gemini_models(api_key)
    errors: List[str] = []

    for api_version, model_name in candidates:
        print(f"[cloud-director] Trying {api_version}/{model_name}...", flush=True)
        use_json_mime = True

        for attempt in range(1, 4):
            try:
                result = _post_generate_content(
                    api_version, model_name, api_key, prompt, use_json_mime=use_json_mime
                )
                print(f"[cloud-director] Success with {api_version}/{model_name}", flush=True)
                return result
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")[:400]
                msg = f"{api_version}/{model_name} HTTP {exc.code}: {err_body}"
                print(f"[cloud-director] {msg}", flush=True)

                # If model rejects responseMimeType with HTTP 400, retry once without it
                if exc.code == 400 and use_json_mime:
                    print(
                        f"[cloud-director] Retrying {api_version}/{model_name} without responseMimeType...",
                        flush=True,
                    )
                    use_json_mime = False
                    continue

                # Transient server error: one quick retry before moving to next candidate
                if exc.code in (500, 502, 503, 504) and attempt == 1:
                    time.sleep(2.0)
                    continue

                errors.append(msg)
                break
            except Exception as exc:
                msg = f"{api_version}/{model_name} error: {exc}"
                print(f"[cloud-director] {msg}", flush=True)
                if attempt == 1:
                    time.sleep(1.5)
                    continue
                errors.append(msg)
                break

    raise RuntimeError("All discovered Gemini models failed:\n" + "\n".join(errors[-8:]))


def pick_highlight_words(display_text: str, candidate_words: Any) -> List[str]:
    tokens = display_text.split()
    if not tokens:
        return []

    picked: List[str] = []
    if isinstance(candidate_words, list):
        for cand in candidate_words:
            cand_norm = normalize_arabic(str(cand))
            if not cand_norm:
                continue
            for tok in tokens:
                if normalize_arabic(tok) == cand_norm and tok not in picked:
                    picked.append(tok)
                    break

    if len(picked) >= 2:
        return picked[:4]

    # Pick strong content tokens (> 3 chars) evenly across scene
    long_tokens = [t for t in tokens if len(normalize_arabic(t)) >= 4]
    source = long_tokens if len(long_tokens) >= 2 else tokens
    for idx in range(len(source)):
        if len(picked) >= 3:
            break
        if source[idx] not in picked:
            picked.append(source[idx])
    return picked[:4]


def sanitize_asset_id(raw_id: str, fallback: str) -> str:
    cleaned = re.sub(r"[^a-z0-9-]+", "-", (raw_id or "").lower()).strip("-")
    return cleaned or fallback


def postprocess_director_output(
    raw: Dict[str, Any],
    slug: str,
    platform: str,
    target_duration_sec: int,
    user_prompt: str,
    preferred_theme: str = "",
) -> Dict[str, Any]:
    raw_theme = str(preferred_theme or raw.get("theme") or "power").strip().lower()
    theme = raw_theme if raw_theme in VALID_THEMES else "power"

    title = clean_label(raw.get("title")) or clean_label(user_prompt)[:60] or "حلقة أثر"
    cover_headline = clean_label(raw.get("cover_headline")) or title
    cover_headline_words = cover_headline.split()
    if len(cover_headline_words) > 7:
        cover_headline = " ".join(cover_headline_words[:6])
    cover_a_headline = clean_label(raw.get("cover_a_headline")) or cover_headline
    cover_b_headline = clean_label(raw.get("cover_b_headline")) or clean_label(raw.get("subtitle")) or cover_headline
    book_title_ar = clean_label(raw.get("book_title_ar"))
    book_title_en = str(raw.get("book_title_en") or "").strip()
    author_en = str(raw.get("author_en") or "").strip()
    cover_search_query_en = str(raw.get("cover_search_query_en") or "").strip()

    subtitle = clean_label(raw.get("subtitle"))
    caption_raw = clean_label(raw.get("caption"))
    hashtags_raw = raw.get("hashtags") if isinstance(raw.get("hashtags"), list) else []
    hashtags = [
        clean_label(str(h)) if str(h).startswith("#") else f"#{clean_label(str(h)).replace(' ', '_')}"
        for h in hashtags_raw
        if clean_label(str(h))
    ]
    if "#أثر" not in hashtags:
        hashtags.insert(0, "#أثر")

    caption = caption_raw
    if hashtags:
        missing_tags = [t for t in hashtags if t not in caption]
        if missing_tags:
            caption = f"{caption}\n\n{' '.join(missing_tags)}".strip()

    pinned_comment = clean_label(raw.get("pinned_comment")) or "ما رأيك في هذه الفكرة؟ شاركنا في التعليقات."

    raw_scenes = raw.get("scenes")
    if not isinstance(raw_scenes, list) or len(raw_scenes) == 0:
        raise ValueError("Gemini output contained no valid 'scenes' array.")

    scenes: List[Dict[str, Any]] = []
    total_annotations = 0
    seen_filenames = set()
    first_cutout_filename: Optional[str] = None
    prev_chapter = ""

    raw_words_total = 0
    prelim_scenes: List[Dict[str, Any]] = []

    for idx, sc in enumerate(raw_scenes):
        if not isinstance(sc, dict):
            continue
        scene_id = f"Scene{idx + 1:02d}"
        display_raw = str(sc.get("displayText") or sc.get("spokenText") or "").strip()
        spoken_raw = str(sc.get("spokenText") or sc.get("displayText") or "").strip()
        display_text, spoken_text = enforce_word_parity(display_raw, spoken_raw)
        if not display_text:
            continue

        is_first = idx == 0
        is_last = idx == len(raw_scenes) - 1

        archetype = str(sc.get("archetype") or "").strip()
        if archetype not in VALID_ARCHETYPES:
            archetype = "hook-card" if is_first else ("signature-outro" if is_last else "SplitPhilosophyScene")
        if is_first and archetype == "signature-outro":
            archetype = "hook-card"
        if is_last and archetype not in ("signature-outro", "SignatureOutroScene", "LoopTakeawayScene"):
            archetype = "signature-outro"

        emotion = str(sc.get("emotion") or "").strip().lower()
        if emotion not in VALID_EMOTIONS:
            emotion = "hook" if is_first else ("takeaway" if is_last else "philosophy")

        sfx_cue = str(sc.get("sfxCue") or "").strip()
        if sfx_cue not in VALID_SFX:
            sfx_cue = "bass-boom" if is_first else ("chime-gold" if is_last else "page-flip")
        if sfx_cue == "bass-boom" and not is_first and not is_last:
            sfx_cue = "chime-gold"

        assets_out: List[Dict[str, Any]] = []
        if archetype not in ("signature-outro", "SignatureOutroScene"):
            raw_assets = sc.get("assets") if isinstance(sc.get("assets"), list) else []
            for a_idx, a in enumerate(raw_assets[:2]):
                if not isinstance(a, dict):
                    continue
                aid = sanitize_asset_id(str(a.get("id") or ""), f"scene{idx + 1:02d}-asset-{a_idx + 1}")
                fname = str(a.get("filename") or f"{aid}.png").strip()
                if not fname.endswith(".png"):
                    fname = f"{aid}.png"
                if fname in seen_filenames:
                    fname = f"{scene_id.lower()}-{fname}"
                seen_filenames.add(fname)
                motif = str(a.get("motif") or "bust").strip().lower()
                if motif not in VALID_MOTIFS:
                    motif = "bust"
                atype = "backdrop" if a.get("type") == "backdrop" else "cutout"
                if atype == "cutout" and first_cutout_filename is None:
                    first_cutout_filename = fname
                assets_out.append(
                    {
                        "id": aid,
                        "filename": fname,
                        "prompt": str(a.get("prompt") or f"archival 19th-century ink engraving of {motif}").strip(),
                        "type": atype,
                        "motif": motif,
                        **({"tint": a["tint"]} if a.get("tint") in ("obsidian", "gold", "crimson", "parchment", "monochrome") else {}),
                        **({"bottomFeather": True} if a.get("bottomFeather") or motif in ("bust", "pillar") else {}),
                    }
                )
            if not assets_out:
                default_motif = "watch" if is_first else ("book" if "book" in archetype.lower() else "bust")
                fname = f"{scene_id.lower()}-{default_motif}.png"
                seen_filenames.add(fname)
                if first_cutout_filename is None:
                    first_cutout_filename = fname
                assets_out.append(
                    {
                        "id": f"{scene_id.lower()}-{default_motif}",
                        "filename": fname,
                        "prompt": f"archival 19th-century ink engraving of {default_motif}",
                        "type": "cutout",
                        "motif": default_motif,
                    }
                )

        annotations_out: List[Dict[str, Any]] = []
        raw_anns = sc.get("annotations") if isinstance(sc.get("annotations"), list) else []
        for ann in raw_anns[:1]:
            if total_annotations >= 2 or not isinstance(ann, dict):
                break
            atype = str(ann.get("type") or "")
            if atype in ("circle", "underline", "cross-out", "bracket"):
                annotations_out.append(
                    {
                        "type": atype,
                        "color": ann.get("color") or "crimson",
                        "atProgress": float(ann.get("atProgress") or 0.28),
                        "strokeWidth": 7,
                        "insetPct": 11,
                    }
                )
                total_annotations += 1

        word_count = max(1, len(display_text.split()))
        raw_words_total += word_count

        scene_obj: Dict[str, Any] = {
            "id": scene_id,
            "archetype": archetype,
            "displayText": display_text,
            "spokenText": spoken_text,
            "emotion": emotion,
            "sfxCue": sfx_cue,
            "highlightWords": pick_highlight_words(display_text, sc.get("highlightWords")),
            "assets": assets_out,
            "annotations": annotations_out,
            "_wordCount": word_count,
        }

        # Clean optional card/editorial fields (strictly Arabic for editorial labels; never English/prompt leakage)
        arabic_strict_keys = {
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "quoteText",
            "highlightPhrase",
            "highlightCuePhrase",
            "line2CuePhrase",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
            "illustrationCuePhrase",
            "checkmarkCuePhrase",
        }
        for str_key in (
            "secondaryText",
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "quoteText",
            "highlightPhrase",
            "highlightCuePhrase",
            "line2CuePhrase",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
            "clockLabel",
            "illustrationCuePhrase",
            "checkmarkCuePhrase",
        ):
            val = sc.get(str_key)
            if isinstance(val, str) and val.strip():
                if str_key == "quoteText":
                    lines = [ensure_arabic_field(l) for l in val.splitlines()]
                    lines = [l for l in lines if l]
                    if lines:
                        scene_obj[str_key] = "\n".join(lines[:3])
                elif str_key == "clockLabel":
                    cleaned_clock = clean_label(val)
                    # Reject accidental 02:00 AM placeholder unless topic explicitly mentions 02:00/2 AM
                    if re.search(r"0?2:00", cleaned_clock) and not re.search(
                        r"0?2:00|2\s*am|الثانية", user_prompt, re.IGNORECASE
                    ):
                        continue
                    if cleaned_clock:
                        scene_obj[str_key] = cleaned_clock
                elif str_key in arabic_strict_keys:
                    cleaned_ar = ensure_arabic_field(val)
                    if cleaned_ar:
                        scene_obj[str_key] = cleaned_ar
                else:
                    cleaned_sec = clean_label(val)
                    if cleaned_sec and not PROMPT_NOISE_RE.search(cleaned_sec):
                        scene_obj[str_key] = cleaned_sec

        # Guarantee book-card always carries a valid Arabic bookTitle & clean Arabic bookSubtitle
        if archetype in ("book-card", "BookCardScene"):
            if not scene_obj.get("bookTitle"):
                m_book = re.search(
                    r"(?:في\s+)?كتاب\s+([^\s،.؛:!؟]+(?:\s+[^\s،.؛:!؟]+){0,3})",
                    display_text,
                )
                scene_obj["bookTitle"] = (
                    f"كتاب {m_book.group(1).strip()}"
                    if m_book and ARABIC_CHAR_RE.search(m_book.group(1))
                    else (title if ARABIC_CHAR_RE.search(title) else "ملخص الكتاب")
                )
            if not scene_obj.get("bookSubtitle"):
                scene_obj["bookSubtitle"] = "ملف الكتاب"

        # Guarantee author-quote highlightPhrase matches words in quoteText (preferring final line)
        if archetype in ("author-quote", "AuthorQuoteScene") and scene_obj.get("quoteText"):
            q_lines = [l.strip() for l in scene_obj["quoteText"].splitlines() if l.strip()]
            last_line = q_lines[-1] if q_lines else scene_obj["quoteText"]
            hp = scene_obj.get("highlightPhrase", "")
            hp_norms = [normalize_arabic(w) for w in hp.split() if normalize_arabic(w)]
            q_norm_text = " ".join(normalize_arabic(w) for w in scene_obj["quoteText"].split())
            if not hp_norms or not all(tok in q_norm_text for tok in hp_norms):
                last_tokens = last_line.split()
                tail_n = 3 if len(last_tokens) >= 4 else min(2, len(last_tokens))
                if tail_n > 0:
                    scene_obj["highlightPhrase"] = " ".join(last_tokens[-tail_n:])

        if sc.get("highlighterColor") in ("crimson", "gold"):
            scene_obj["highlighterColor"] = sc["highlighterColor"]

        if isinstance(sc.get("steps"), list) and sc["steps"]:
            cleaned_steps = [clean_label(str(s)) for s in sc["steps"] if clean_label(str(s))]
            if cleaned_steps:
                scene_obj["steps"] = cleaned_steps[:3]

        ka = sc.get("kineticAccent")
        if isinstance(ka, dict) and ka.get("type") in ("counter", "timeline", "badge"):
            ka_clean: Dict[str, Any] = {"type": ka["type"]}
            if ka.get("label"):
                ka_clean["label"] = clean_label(str(ka["label"]))
            if ka.get("from") is not None:
                ka_clean["from"] = int(ka["from"])
            if ka.get("to") is not None:
                ka_clean["to"] = int(ka["to"])
            if ka.get("prefix"):
                ka_clean["prefix"] = str(ka["prefix"])
            if ka.get("suffix"):
                ka_clean["suffix"] = str(ka["suffix"])
            if isinstance(ka.get("ticks"), list):
                ka_clean["ticks"] = [clean_label(str(t)) for t in ka["ticks"][:4]]
            ka_clean["atProgress"] = float(ka.get("atProgress") or 0.25)
            scene_obj["kineticAccent"] = ka_clean

        if platform == "youtube":
            ch_title = clean_label(sc.get("chapterTitle")) or prev_chapter or "مدخل الفكرة"
            ch_num = sc.get("chapterNumber")
            is_ch_start = bool(sc.get("isChapterStart")) or (ch_title != prev_chapter) or is_first
            if ch_title != prev_chapter or is_first:
                prev_chapter = ch_title
            scene_obj["chapterTitle"] = ch_title
            if isinstance(ch_num, int) and ch_num > 0:
                scene_obj["chapterNumber"] = ch_num
            scene_obj["isChapterStart"] = is_ch_start

        # Optional upgrade fields: behavioral template, contextual English search query, book info
        tpl = str(sc.get("template") or "").strip().lower()
        if tpl in VALID_TEMPLATES:
            scene_obj["template"] = tpl

        vis_query = str(sc.get("visual_search_query_en") or "").strip()
        if vis_query:
            scene_obj["visual_search_query_en"] = vis_query

        if isinstance(sc.get("book_title_en"), str) and sc["book_title_en"].strip():
            scene_obj["book_title_en"] = sc["book_title_en"].strip()
        elif book_title_en and archetype in ("book-card", "BookCardScene"):
            scene_obj["book_title_en"] = book_title_en
        if isinstance(sc.get("author_en"), str) and sc["author_en"].strip():
            scene_obj["author_en"] = sc["author_en"].strip()
        elif author_en and archetype in ("book-card", "BookCardScene"):
            scene_obj["author_en"] = author_en

        comp = sc.get("comparisonData")
        if isinstance(comp, dict):
            comp_clean: Dict[str, Any] = {}
            for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
                if isinstance(comp.get(ck), str) and comp[ck].strip():
                    comp_clean[ck] = clean_label(comp[ck])
            for ck in ("sideAQueryEn", "sideBQueryEn", "sideAMotif", "sideBMotif"):
                if isinstance(comp.get(ck), str) and comp[ck].strip():
                    comp_clean[ck] = comp[ck].strip()
            if comp_clean.get("sideALabel") or comp_clean.get("sideBLabel"):
                scene_obj["comparisonData"] = comp_clean

        stat = sc.get("statData")
        if isinstance(stat, dict):
            stat_clean: Dict[str, Any] = {}
            for nk in ("value", "from"):
                if stat.get(nk) is not None:
                    try:
                        stat_clean[nk] = float(stat[nk]) if "." in str(stat[nk]) else int(stat[nk])
                    except Exception:
                        pass
            for sk in ("prefix", "suffix"):
                if isinstance(stat.get(sk), str):
                    stat_clean[sk] = stat[sk]
            for ak in ("unitLabel", "subtitle"):
                if isinstance(stat.get(ak), str) and stat[ak].strip():
                    stat_clean[ak] = clean_label(stat[ak])
            if stat.get("isYear") is not None:
                stat_clean["isYear"] = bool(stat["isYear"])
            if isinstance(stat.get("timelineTicks"), list):
                stat_clean["timelineTicks"] = [
                    clean_label(str(t)) for t in stat["timelineTicks"][:4] if clean_label(str(t))
                ]
            if stat_clean:
                scene_obj["statData"] = stat_clean

        prelim_scenes.append(scene_obj)

    if not prelim_scenes:
        raise ValueError("No valid scenes remained after post-processing.")

    # Scale estimatedDurationSec proportionally to target_duration_sec
    for sc in prelim_scenes:
        wc = sc.pop("_wordCount", 10)
        sc["estimatedDurationSec"] = round(max(2.6, (wc / max(1, raw_words_total)) * target_duration_sec), 2)
        scenes.append(sc)

    cover_asset = "cover-hero.png" if raw.get("coverPrompt") else (first_cutout_filename or "cover-hero.png")
    cover_prompt = str(raw.get("coverPrompt") or "").strip() or (
        scenes[0]["assets"][0]["prompt"] if scenes[0].get("assets") else "archival 19th-century ink engraving bust of classical philosopher"
    )

    script_json: Dict[str, Any] = {
        "slug": slug,
        "platform": platform,
        "theme": theme,
        "targetDurationSec": int(target_duration_sec),
        "title": title,
        "coverHeadline": cover_headline,
        "cover_a_headline": cover_a_headline,
        "cover_b_headline": cover_b_headline,
        "subtitle": subtitle or clean_label(scenes[0]["displayText"]),
        "voice": "ar-JO-TaimNeural",
        "coverPrompt": cover_prompt,
        "coverAsset": cover_asset,
        **({"book_title_ar": book_title_ar} if book_title_ar else {}),
        **({"book_title_en": book_title_en} if book_title_en else {}),
        **({"author_en": author_en} if author_en else {}),
        **({"cover_search_query_en": cover_search_query_en} if cover_search_query_en else {}),
        "postKit": {
            "caption": caption_raw or caption,
            "hashtags": hashtags,
            "pinnedComment": pinned_comment,
        },
        "scenes": scenes,
    }

    return {
        "title": title,
        "cover_headline": cover_headline,
        "caption": caption,
        "pinned_comment": pinned_comment,
        "script_json": script_json,
    }


def write_post_kit(out_dir: Path, slug: str, meta: Dict[str, Any]) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    post_path = out_dir / f"{slug}-post.txt"
    content = (
        f"TITLE:\n{meta['title']}\n\n"
        f"COVER HEADLINE:\n{meta['cover_headline']}\n\n"
        f"CAPTION:\n{meta['caption']}\n\n"
        f"PINNED COMMENT:\n{meta['pinned_comment']}\n"
    )
    post_path.write_text(content, encoding="utf-8")


def sync_existing_episode(ep: Dict[str, Any], out_script_path: Path, out_meta_path: Optional[Path]) -> None:
    """
    Validates & writes `src/videos/<slug>/script.json` and `out/<slug>-post.txt` from
    an existing Supabase episode row (after mobile script review/editing).
    """
    slug = str(ep.get("slug") or out_script_path.parent.name).strip()
    platform = str(ep.get("platform") or "tiktok").strip().lower()
    if platform not in ("tiktok", "youtube"):
        platform = "tiktok"
    duration = int(ep.get("target_duration_sec") or 30)

    script_json = ep.get("script_json")
    if not isinstance(script_json, dict) or not isinstance(script_json.get("scenes"), list) or not script_json["scenes"]:
        raise ValueError("Episode has no valid script_json.scenes to render.")

    title = clean_label(ep.get("title") or script_json.get("title")) or "حلقة أثر"
    cover_headline = clean_label(ep.get("cover_headline") or script_json.get("coverHeadline")) or title
    caption = clean_label(ep.get("caption") or (script_json.get("postKit") or {}).get("caption"))
    pinned_comment = clean_label(ep.get("pinned_comment") or (script_json.get("postKit") or {}).get("pinnedComment"))

    script_json["slug"] = slug
    script_json["platform"] = platform
    script_json["targetDurationSec"] = duration
    script_json["title"] = title
    script_json["coverHeadline"] = cover_headline
    raw_theme = str(ep.get("theme") or script_json.get("theme") or "power").strip().lower()
    script_json["theme"] = raw_theme if raw_theme in VALID_THEMES else "power"

    post_kit = script_json.get("postKit")
    if not isinstance(post_kit, dict):
        post_kit = {}
    if caption:
        post_kit["caption"] = caption
    if pinned_comment:
        post_kit["pinnedComment"] = pinned_comment
    if not isinstance(post_kit.get("hashtags"), list) or not post_kit["hashtags"]:
        post_kit["hashtags"] = ["#أثر"]
    script_json["postKit"] = post_kit

    for sc in script_json["scenes"]:
        d_txt = str(sc.get("displayText") or sc.get("spokenText") or "")
        s_txt = str(sc.get("spokenText") or sc.get("displayText") or "")
        d_clean, s_clean = enforce_word_parity(d_txt, s_txt)
        sc["displayText"] = d_clean
        sc["spokenText"] = s_clean
        sc["highlightWords"] = pick_highlight_words(d_clean, sc.get("highlightWords"))
        for k in (
            "bookTitle",
            "bookSubtitle",
            "authorName",
            "authorRole",
            "hookHeadline",
            "hookKeyword",
            "stampText",
            "dossierTag",
            "fieldNoteLabel",
            "fieldNoteAction",
            "strikeWord",
        ):
            if isinstance(sc.get(k), str) and sc[k].strip():
                cleaned_val = ensure_arabic_field(sc[k])
                if cleaned_val:
                    sc[k] = cleaned_val
                else:
                    sc.pop(k, None)

    out_script_path.parent.mkdir(parents=True, exist_ok=True)
    out_script_path.write_text(
        json.dumps(script_json, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    meta = {
        "title": title,
        "cover_headline": cover_headline,
        "caption": caption or post_kit.get("caption", ""),
        "pinned_comment": pinned_comment or post_kit.get("pinnedComment", ""),
        "script_json": script_json,
    }
    write_post_kit(Path("out"), slug, meta)
    if out_meta_path:
        out_meta_path.parent.mkdir(parents=True, exist_ok=True)
        out_meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_remotion_props(slug: str, script_path: Path, timings_path: Path, out_props_path: Path) -> None:
    script = json.loads(script_path.read_text(encoding="utf-8"))
    timings = json.loads(timings_path.read_text(encoding="utf-8")) if timings_path.is_file() else {}
    theme = str(script.get("theme") or "power").strip().lower()
    if theme not in VALID_THEMES:
        theme = "power"
    props = {
        "slug": slug,
        "platform": script.get("platform", "tiktok"),
        "theme": theme,
        "targetDurationSec": script.get("targetDurationSec", 30),
        "coverHeadline": script.get("coverHeadline") or script.get("title") or "",
        "coverHeadlineA": script.get("cover_a_headline") or script.get("coverHeadline") or script.get("title") or "",
        "coverHeadlineB": script.get("cover_b_headline") or script.get("subtitle") or script.get("coverHeadline") or script.get("title") or "",
        "bookCoverPath": script.get("bookCoverPath") or "",
        "script": script,
        "timings": timings,
    }
    out_props_path.parent.mkdir(parents=True, exist_ok=True)
    out_props_path.write_text(json.dumps(props, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate Athar Studio script.json via Gemini ListModels auto-discovery")
    p.add_argument("--episode-file", default="", help="Optional JSON file fetched from Supabase episodes table")
    p.add_argument("--sync-existing", action="store_true", help="Sync existing script_json from --episode-file instead of calling Gemini")
    p.add_argument("--write-props", default="", help="Write combined Remotion input props JSON from script.json + timings.json")
    p.add_argument("--timings", default="", help="Path to timings.json when using --write-props")
    p.add_argument("--prompt", default="", help="Episode prompt / book / idea")
    p.add_argument("--platform", default="tiktok", choices=["tiktok", "youtube"])
    p.add_argument("--duration", type=int, default=30, help="Target duration in seconds")
    p.add_argument("--slug", default="", help="Episode slug")
    p.add_argument("--out-script", default="", help="Path to write script.json")
    p.add_argument("--out-meta", default="", help="Path to write full metadata + script_json JSON")
    return p.parse_args()


def main() -> None:
    args = parse_args()

    if args.write_props:
        slug = args.slug.strip()
        if not slug:
            raise ValueError("--slug is required with --write-props")
        script_p = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
        timings_p = Path(args.timings) if args.timings else Path("src") / "videos" / slug / "timings.json"
        write_remotion_props(slug, script_p, timings_p, Path(args.write_props))
        print(f"[cloud-director] Wrote Remotion props -> {args.write_props}", flush=True)
        return

    if args.sync_existing:
        if not args.episode_file:
            raise ValueError("--episode-file is required with --sync-existing")
        ep = json.loads(Path(args.episode_file).read_text(encoding="utf-8"))
        slug = str(ep.get("slug") or args.slug).strip()
        out_script_path = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
        out_meta_path = Path(args.out_meta) if args.out_meta else None
        sync_existing_episode(ep, out_script_path, out_meta_path)
        print(f"[cloud-director] Synced existing episode '{slug}' -> {out_script_path}", flush=True)
        return

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY environment variable.")

    prompt_text = args.prompt.strip()
    platform = args.platform
    duration = args.duration
    slug = args.slug.strip()
    preferred_theme = ""

    if args.episode_file:
        ep = json.loads(Path(args.episode_file).read_text(encoding="utf-8"))
        prompt_text = str(ep.get("user_prompt") or prompt_text).strip()
        platform = str(ep.get("platform") or platform).strip().lower()
        if platform not in ("tiktok", "youtube"):
            platform = "tiktok"
        duration = int(ep.get("target_duration_sec") or duration)
        slug = str(ep.get("slug") or slug).strip()
        sj = ep.get("script_json") if isinstance(ep.get("script_json"), dict) else {}
        cand_theme = str(ep.get("theme") or sj.get("theme") or "").strip().lower()
        if cand_theme in VALID_THEMES:
            preferred_theme = cand_theme

    if not prompt_text:
        raise ValueError("Episode prompt is empty.")
    if not slug:
        slug = f"athar-{int(time.time())}"

    director_prompt = build_prompt(prompt_text, platform, duration, slug, preferred_theme=preferred_theme)
    print(f"[cloud-director] Generating {platform} script ({duration}s, theme={preferred_theme or 'auto'}) for '{slug}'...", flush=True)
    raw = call_gemini_flash(director_prompt, api_key)
    meta = postprocess_director_output(
        raw, slug, platform, duration, prompt_text, preferred_theme=preferred_theme
    )

    out_script_path = Path(args.out_script) if args.out_script else Path("src") / "videos" / slug / "script.json"
    out_script_path.parent.mkdir(parents=True, exist_ok=True)
    out_script_path.write_text(
        json.dumps(meta["script_json"], ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    write_post_kit(Path("out"), slug, meta)

    if args.out_meta:
        meta_path = Path(args.out_meta)
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Sanity check 1:1 parity summary
    total_scenes = len(meta["script_json"]["scenes"])
    mismatches = [
        sc["id"]
        for sc in meta["script_json"]["scenes"]
        if len(sc["displayText"].split()) != len(sc["spokenText"].split())
    ]
    if mismatches:
        raise RuntimeError(f"Word parity check failed on scenes: {mismatches}")

    print(
        f"[cloud-director] Generated '{meta['title']}' ({total_scenes} scenes, 1:1 word parity verified) -> {out_script_path}",
        flush=True,
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[cloud-director] Error: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
