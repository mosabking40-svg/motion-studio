"""Tier 1: Story & Script Critic (`engine/critics/story_script_critic.py`).

Runs pre-render on the script and `storyboard.json`, building directly on
`engine/editorial/script_validator.py` and `engine/core/technique_router.py`.

Enforces ALL 5 checks + structured JSON repair patch loop (`max_retries = 2`):
1. Arabic Orthography (`وجبة`/`وجهة` traps, etc.) & Card-to-Voice Alignment
2. Strict Spoken Author Ban (author/source banned in narration; preserved in `metadata.author`)
3. Closing Debate Question (`؟`) & Word Budget (`55-105` accepted, `70-90` recommended Arabic words for `athar_tiktok_ar`)
4. Anti-Duplicate Lists Across Scenes
5. Semantic Technique Alignment against `TECHNIQUE_REGISTRY`
"""

from __future__ import annotations

import copy
from dataclasses import asdict, dataclass, field
import json
import logging
import re
from typing import Any, Callable, Iterable, Sequence

from engine.core.blueprints import get_blueprint
from engine.core.locks import enforce_card_copy_constraints
from engine.core.technique_router import (
    TECHNIQUE_REGISTRY,
    apply_technique_routing_to_scene,
    route_scene_technique,
)
from engine.critics.common import (
    ENV_ENABLE_SCRIPT_CRITIC,
    call_free_gemini_json,
    get_scene_narration,
    is_critic_enabled,
    set_scene_narration,
)
from engine.editorial.script_validator import (
    _build_diacritic_insensitive_pattern,
    _contains_author_normalized,
    _extract_author_candidates,
    audit_arabic_orthography,
    audit_card_narration_consistency,
    count_arabic_narration_words,
    normalize_arabic_for_match,
    repair_arabic_orthography,
    repair_card_narration_numeric_mismatch,
    strip_author_from_narration,
    strip_diacritics,
)

_LOGGER = logging.getLogger(__name__)

ScriptCriticLLMCaller = Callable[[str, str], dict[str, Any]]

_DEFAULT_OUTRO_QUESTION = "لو وضعت مكانهم في اللحظة الحاسمة فماذا كنت ستختار؟"
_LIST_FIELD_KEYS: tuple[str, ...] = ("steps", "dossier_items", "items", "bullets", "list_items")
_CARD_TEXT_KEYS: tuple[str, ...] = ("hookHeadline", "secondaryText", "headline", "cardHeadline", "quoteText", "margin_note")
_EXTRA_WAJBA_TRAP_RE = re.compile(
    r"(?:^|\s)((?:من|في|إلى|الى|على|عن|تغيير|تحديد|توجيه|تحول)\s+وجبة(?:\s+(?:نظر\w*|أخرى|اخرى|مختلفة|الخطر|الاتجاه|القرار|العقل|جديدة))?|"
    r"وجبة\s+(?:نظر\w*|أخرى|اخرى|مختلفة|الخطر|الاتجاه|القرار|العقل|جديدة))(?=\s|[،.؟!:]|$)"
)
_FOOD_CONTEXT_RE = re.compile(r"وجبة\s+(?:طعام|غداء|عشاء|فطور|إفطار|افطار|سريعة|خفيفة|لذيذة|ساخنة)")
_WAJBA_REPLACE_RE = re.compile(
    r"(و[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*ج[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*)ب([\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*ة[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*)"
    r"(?=\s+(?:ن|أ|ا|م|ال(?:خ|ا|ق|ع)|ج))",
)
_ATTR_PREFIX_RE = re.compile(
    r"(?:^|\s)(?:كما\s+(?:قال|ذكر|أوضح|أشار|شرح|كتب)|حسب(?:\s+قول)?|وفقاً?\s+لـ?|بقلم|يرى|يقول|أكد)\s*$"
)
_ARABIC_NEGATION_WORDS: frozenset[str] = frozenset(
    {"لا", "لم", "لن", "ليس", "ليست", "ما", "غير", "بلا", "دون", "بدون", "إلا"}
)
_ARABIC_NEGATION_NORMS: frozenset[str] = frozenset(
    normalize_arabic_for_match(w) for w in _ARABIC_NEGATION_WORDS
)
_LIST_ITEM_STOP_WORDS: frozenset[str] = frozenset(
    {"في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "و", "ثم", "لكن", "أو", "او", "هذا", "هذه", "الذي", "التي"}
)


@dataclass
class ScriptCriticIssue:
    rule_id: str
    severity: str
    scene_index: int | None
    scene_id: str | None
    field: str
    message: str
    suggestion: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class JsonPatchOperation:
    op: str
    path: str
    value: Any
    reason: str
    scene_index: int | None = None
    scene_id: str | None = None
    before: Any = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ScriptCriticReport:
    status: str
    passed: bool
    score: float
    issues: list[dict[str, Any]] = field(default_factory=list)
    patches_applied: list[dict[str, Any]] = field(default_factory=list)
    retries_used: int = 0
    word_count: int = 0
    llm_used: bool = False
    llm_fallback_reason: str | None = None
    skipped: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _normalize_list_item(item: str) -> str:
    return normalize_arabic_for_match(item)


def _extract_scene_lists(scene: dict[str, Any]) -> list[tuple[str, list[str]]]:
    found: list[tuple[str, list[str]]] = []
    for key in _LIST_FIELD_KEYS:
        val = scene.get(key)
        if isinstance(val, list):
            cleaned = [str(x).strip() for x in val if str(x or "").strip()]
            if cleaned:
                found.append((key, cleaned))
    return found


def _list_similarity(items_a: Sequence[str], items_b: Sequence[str]) -> float:
    norm_a = [_normalize_list_item(x) for x in items_a if _normalize_list_item(x)]
    norm_b = [_normalize_list_item(x) for x in items_b if _normalize_list_item(x)]
    if not norm_a or not norm_b:
        return 0.0
    if norm_a == norm_b:
        return 1.0
    set_a = set(norm_a)
    set_b = set(norm_b)
    item_jaccard = len(set_a & set_b) / float(len(set_a | set_b))

    toks_a = {t for item in norm_a for t in item.split() if len(t) >= 2}
    toks_b = {t for item in norm_b for t in item.split() if len(t) >= 2}
    if not toks_a or not toks_b:
        return item_jaccard
    tok_jaccard = len(toks_a & toks_b) / float(len(toks_a | toks_b))
    return max(item_jaccard, tok_jaccard)


def _repair_orthography_extended(text: str) -> str:
    if not text:
        return text
    repaired = repair_arabic_orthography(text)
    if not _FOOD_CONTEXT_RE.search(strip_diacritics(repaired)):
        repaired = _WAJBA_REPLACE_RE.sub(r"\1ه\2", repaired)
        repaired = re.sub(
            r"(من|في|إلى|الى|على|عن|تغيير|تحديد|توجيه|تحول)(\s+)وجبة(?=\s|[،.؟!:]|$)",
            r"\1\2وجهة",
            repaired,
        )
    repaired = re.sub(r"(^|\s)الازم(?=\s|[،.؟!]|$)", r"\1اللازم", repaired)
    return repaired


def _audit_text_orthography_extended(text: str) -> list[dict[str, str]]:
    findings = audit_arabic_orthography(text)
    cleaned = strip_diacritics(text)
    if cleaned and not _FOOD_CONTEXT_RE.search(cleaned):
        seen = {f["matched"] for f in findings}
        for match in _EXTRA_WAJBA_TRAP_RE.finditer(cleaned):
            tok = match.group(1).strip()
            if tok not in seen:
                findings.append(
                    {
                        "matched": tok,
                        "suggestion": tok.replace("وجبة", "وجهة"),
                        "reason": "Confused 'وجبة' (meal) instead of 'وجهة' (perspective/direction)",
                    }
                )
                seen.add(tok)
    return findings


def _extract_all_author_candidates(storyboard: dict[str, Any]) -> list[str]:
    candidates = list(_extract_author_candidates(storyboard))
    meta = storyboard.get("metadata") if isinstance(storyboard.get("metadata"), dict) else {}
    for extra in (meta.get("source_author"), storyboard.get("author")):
        cleaned = strip_diacritics(str(extra or "")).strip()
        if len(normalize_arabic_for_match(cleaned)) >= 3 and cleaned not in candidates:
            candidates.append(cleaned)
    return candidates


def _strip_author_cleanly(text: str, author_variants: Sequence[str]) -> str:
    if not text or not author_variants:
        return text
    working = str(text)
    for av in author_variants:
        if len(normalize_arabic_for_match(av)) < 3:
            continue
        pat = _build_diacritic_insensitive_pattern(av)
        while True:
            match = pat.search(working)
            if not match:
                break
            prefix = working[: match.start(1)]
            suffix = working[match.end(1) :]
            prefix = _ATTR_PREFIX_RE.sub("", prefix).rstrip()
            working = f"{prefix} {suffix.lstrip(' ،:-—')}"
    cleaned = strip_author_from_narration(working, author_variants)
    cleaned = re.sub(r"\s+([،.؟!؛:])", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _semantic_technique_aligned(
    scene: dict[str, Any],
    *,
    blueprint_id: str,
    scene_index: int,
    total_scenes: int,
    book_title: str,
) -> tuple[bool, str | None, str | None]:
    tech_id = str(scene.get("technique_id") or "").strip()
    if not tech_id:
        return False, None, "Scene is missing required `technique_id`."
    tech_def = TECHNIQUE_REGISTRY.get(tech_id)
    if tech_def is None:
        return False, None, f"Unknown `technique_id` {tech_id!r} not in TECHNIQUE_REGISTRY."
    if blueprint_id not in tech_def.supported_blueprints:
        return False, None, f"`technique_id={tech_id}` does not support blueprint {blueprint_id!r}."
    if not tech_def.implemented:
        return False, None, f"`technique_id={tech_id}` is marked unimplemented in TECHNIQUE_REGISTRY."

    narration = get_scene_narration(scene)
    card_joined = " ".join(str(scene.get(k) or "") for k in _CARD_TEXT_KEYS)
    combined = normalize_arabic_for_match(f"{narration} {card_joined}")
    has_image = any(
        bool(scene.get(k))
        for k in ("mediaPath", "asset_ref", "assetRef", "localPath", "imageUrl", "mediaUrl", "backgroundAsset")
    ) or bool(
        isinstance(scene.get("assets"), list)
        and any(isinstance(a, dict) and (a.get("localPath") or a.get("filename")) for a in scene["assets"])
    )
    visual_mode = str(scene.get("visual_mode") or "").strip().lower()
    if tech_def.requires_image_asset and (visual_mode == "graphic_only" or (not has_image and scene.get("asset_guard_passed") is False)):
        return False, None, f"`technique_id={tech_id}` requires an image asset, but scene is graphic_only or missing media."

    # Domain-specific semantic checks against scene sentence meaning
    has_numbers = bool(
        re.search(r"\d+(?:\.\d+)?\s*%?", combined)
        or scene.get("statData")
        or scene.get("comparisonData")
        or scene.get("kineticAccent", {}).get("type") in ("counter", "timeline")
        or any(
            kw in combined
            for kw in ("نسبة", "رقم", "مقارنة", "مقابل", "ضعف", "اضعاف", "ميزان", "بالمئة", "ثلاثين", "عشرين", "اربعين", "خمسين", "ستين", "سبعين", "ثمانين", "تسعين")
        )
    )
    if tech_id == "concept_physics" and not has_numbers:
        return False, "clean_typography", "Scene uses `concept_physics` without any quantitative figure, ratio, or comparison cues."

    has_person = bool(
        scene.get("entity_name")
        or scene.get("authorName")
        or visual_mode == "archival_person"
        or any(
            kw in combined
            for kw in (
                "شخص", "رجل", "امراة", "وجه", "عالم", "فيلسوف", "باحث", "كاتب", "قائد", "انسان", "بشر",
                "فتي", "اطفال", "مشارك", "متطوع", "فرانكلين", "ميلغرام", "كانيمان", "person", "portrait", "face",
            )
        )
    )
    if tech_id == "portrait_gaze_life" and (visual_mode == "graphic_only" or not has_person):
        return False, None, "Scene uses `portrait_gaze_life` without a person/portrait subject or usable portrait media."

    has_doc_cue = bool(
        book_title
        or scene.get("bookTitle")
        or scene.get("dossier_items")
        or scene.get("template") in ("book_reveal", "pause_dossier")
        or any(kw in combined for kw in ("كتاب", "وثيقة", "ملف", "ورقة", "دراسة", "تجربة", "بحث", "دليل", "مصدر", "مرجع"))
    )
    if tech_id == "archival_document_zoom" and not has_doc_cue:
        return False, None, "Scene uses `archival_document_zoom` without book, study, dossier, or archival cues."

    has_steps_cue = bool(
        scene.get("steps")
        or scene.get("template") == "practical"
        or any(kw in combined for kw in ("خطوة", "خطوات", "تطبيق", "الية", "طريقة", "مسار", "خطة", "عملية", "دائرة"))
    )
    if tech_id == "svg_morph" and not has_steps_cue and not has_numbers:
        return False, None, "Scene uses `svg_morph` without procedural steps or process diagram intent."

    return True, None, None


def _derive_unique_scene_bullets(narration: str, forbidden_norm_lists: Sequence[set[str]]) -> list[str]:
    clean = strip_diacritics(narration)
    clauses = [c.strip() for c in re.split(r"[،؛.!؟\n]+", clean) if len(c.strip().split()) >= 2]
    candidates: list[str] = []
    for clause in clauses:
        raw_words = [w.strip("،.؟!") for w in clause.split() if w.strip("،.؟!")]
        # Prefer intact clause tokens (keeps negations AND prepositions verbatim for polarity accuracy)
        if 3 <= len(raw_words) <= 7:
            words = raw_words
        else:
            words = [
                w
                for w in raw_words
                if (norm_w := normalize_arabic_for_match(w)) in _ARABIC_NEGATION_NORMS
                or norm_w not in _LIST_ITEM_STOP_WORDS
            ]
        if len(words) < 3:
            words = raw_words
        end = min(5, len(words))
        while end < len(words) and normalize_arabic_for_match(words[end - 1]) in _ARABIC_NEGATION_NORMS and end < 7:
            end += 1
        concise = " ".join(words[:end]).strip(" ،.؟!")
        if len(concise.split()) >= 3:
            candidates.append(concise)

    if len(candidates) < 2:
        raw_tokens = [w.strip("،.؟!") for w in clean.split() if w.strip("،.؟!")]
        # Split directly on intact tokens so every derived bullet remains a verbatim substring
        # of narration — preserving negations (`ما`, `لا`) AND prepositions (`في`).
        if len(raw_tokens) >= 6:
            cut = 3
            while cut < len(raw_tokens) and normalize_arabic_for_match(raw_tokens[cut - 1]) in _ARABIC_NEGATION_NORMS:
                cut += 1
            second_end = min(len(raw_tokens), max(cut + 3, len(raw_tokens) if len(raw_tokens) - cut <= 4 else cut + 3))
            while (
                second_end < len(raw_tokens)
                and normalize_arabic_for_match(raw_tokens[second_end - 1]) in _ARABIC_NEGATION_NORMS
            ):
                second_end += 1
            if len(raw_tokens) - cut >= 2:
                candidates = [
                    " ".join(raw_tokens[:cut]),
                    " ".join(raw_tokens[cut:second_end]),
                ]
    if len(candidates) >= 2:
        picked = candidates[:3]
        norm_picked = {_normalize_list_item(x) for x in picked}
        if not any(norm_picked & prev for prev in forbidden_norm_lists):
            return picked
    return []


def _apply_json_patches(
    storyboard: dict[str, Any],
    patches: Sequence[JsonPatchOperation],
) -> list[dict[str, Any]]:
    applied: list[dict[str, Any]] = []
    scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []

    for patch in patches:
        path = patch.path.strip()
        m_scene = re.match(r"^scenes\[(\d+)\]\.(.+)$", path)
        if m_scene:
            idx = int(m_scene.group(1))
            field_name = m_scene.group(2)
            if not (0 <= idx < len(scenes)) or not isinstance(scenes[idx], dict):
                continue
            sc = scenes[idx]
            before = copy.deepcopy(sc.get(field_name))
            if patch.op == "remove":
                sc.pop(field_name, None)
            elif field_name in ("narration_text", "narration", "displayText"):
                author_vars = _extract_all_author_candidates(storyboard)
                set_scene_narration(
                    sc,
                    str(patch.value),
                    clean_spoken_fn=lambda s: _strip_author_cleanly(_repair_orthography_extended(s), author_vars),
                )
            else:
                sc[field_name] = copy.deepcopy(patch.value)
            applied.append(
                {
                    "tier": "script_critic",
                    "op": patch.op,
                    "path": path,
                    "scene_index": idx,
                    "scene_id": str(sc.get("id") or f"Scene{idx + 1:02d}"),
                    "before": before,
                    "after": copy.deepcopy(sc.get(field_name)),
                    "reason": patch.reason,
                }
            )
            continue

        if path == "metadata.author":
            meta = storyboard.get("metadata") if isinstance(storyboard.get("metadata"), dict) else {}
            before = meta.get("author")
            meta["author"] = patch.value
            storyboard["metadata"] = meta
            applied.append(
                {
                    "tier": "script_critic",
                    "op": patch.op,
                    "path": path,
                    "scene_index": None,
                    "scene_id": None,
                    "before": before,
                    "after": patch.value,
                    "reason": patch.reason,
                }
            )
            continue

        if "." not in path:
            before = copy.deepcopy(storyboard.get(path))
            if patch.op == "remove":
                storyboard.pop(path, None)
            else:
                storyboard[path] = copy.deepcopy(patch.value)
            applied.append(
                {
                    "tier": "script_critic",
                    "op": patch.op,
                    "path": path,
                    "scene_index": None,
                    "scene_id": None,
                    "before": before,
                    "after": copy.deepcopy(storyboard.get(path)),
                    "reason": patch.reason,
                }
            )
    return applied


class StoryScriptCritic:
    """Tier 1 Pre-Render Story & Script Critic with structured JSON repair patches."""

    def __init__(
        self,
        *,
        max_retries: int = 2,
        llm_caller: ScriptCriticLLMCaller | None = None,
        use_llm: bool = True,
    ) -> None:
        self.max_retries = max(0, min(2, int(max_retries)))
        self.llm_caller = llm_caller
        self.use_llm = bool(use_llm)

    def _audit_deterministic(self, storyboard: dict[str, Any]) -> tuple[list[ScriptCriticIssue], list[JsonPatchOperation], int]:
        blueprint_id = str(storyboard.get("blueprint_id") or ("athar_youtube_ar" if storyboard.get("platform") == "youtube" else "athar_tiktok_ar")).strip()
        bp = get_blueprint(blueprint_id)
        scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []

        issues: list[ScriptCriticIssue] = []
        patches: list[JsonPatchOperation] = []
        planned_patches_by_key: set[tuple[str, str]] = set()

        def add_patch(op: JsonPatchOperation) -> None:
            key = (op.path, op.op)
            if key not in planned_patches_by_key:
                planned_patches_by_key.add(key)
                patches.append(op)

        if not scenes:
            issues.append(
                ScriptCriticIssue(
                    rule_id="empty_scenes",
                    severity="high",
                    scene_index=None,
                    scene_id=None,
                    field="scenes",
                    message="Storyboard contains no scenes.",
                )
            )
            return issues, patches, 0

        author_variants = _extract_all_author_candidates(storyboard)
        book_title = str(storyboard.get("book_title_ar") or storyboard.get("book_title_en") or "").strip()
        meta_block = storyboard.get("metadata") if isinstance(storyboard.get("metadata"), dict) else {}

        # Preserve author inside metadata.author if present only at top-level
        if author_variants and not str(meta_block.get("author") or "").strip():
            add_patch(
                JsonPatchOperation(
                    op="set",
                    path="metadata.author",
                    value=author_variants[0],
                    reason="Preserve author exclusively inside metadata.author.",
                )
            )

        seen_lists: list[tuple[int, str, list[str]]] = []
        total_word_count = 0

        for idx, sc in enumerate(scenes):
            if not isinstance(sc, dict):
                continue
            sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
            narr = get_scene_narration(sc)
            total_word_count += count_arabic_narration_words(narr)

            # 1a. Arabic Orthography Check across narration & visual copy
            text_fields: list[tuple[str, str]] = []
            for nk in ("narration_text", "narration", "displayText"):
                if isinstance(sc.get(nk), str) and sc[nk].strip():
                    text_fields.append((nk, sc[nk]))
                    break
            for ck in _CARD_TEXT_KEYS:
                if isinstance(sc.get(ck), str) and sc[ck].strip():
                    text_fields.append((ck, sc[ck]))

            for field_name, field_val in text_fields:
                typos = _audit_text_orthography_extended(field_val)
                if typos:
                    repaired_val = _repair_orthography_extended(field_val)
                    for typo in typos:
                        issues.append(
                            ScriptCriticIssue(
                                rule_id="arabic_orthography",
                                severity="high",
                                scene_index=idx,
                                scene_id=sid,
                                field=field_name,
                                message=f"{sid}.{field_name}: {typo['reason']} ({typo['matched']!r})",
                                suggestion=typo["suggestion"],
                            )
                        )
                    if repaired_val != field_val:
                        add_patch(
                            JsonPatchOperation(
                                op="replace",
                                path=f"scenes[{idx}].{field_name}",
                                value=repaired_val,
                                reason="Repair Arabic orthographic trap (e.g. وجبة -> وجهة).",
                                scene_index=idx,
                                scene_id=sid,
                                before=field_val,
                            )
                        )

            # 1b. Card-to-Voice Alignment (numeric / polarity contradiction)
            scene_for_audit = {**sc, "narration": narr, "displayText": narr}
            consistency_errs = audit_card_narration_consistency(
                scene_for_audit,
                author_candidates=author_variants,
            )
            has_numeric_mismatch = any(
                ("contradict narration numeric" in err) or ("contradict narration year" in err)
                for err in consistency_errs
            )
            numeric_repaired_copy: dict[str, Any] | None = None
            if has_numeric_mismatch:
                candidate_copy = copy.deepcopy(scene_for_audit)
                if repair_card_narration_numeric_mismatch(candidate_copy):
                    numeric_repaired_copy = candidate_copy
                    for field_k in (
                        "statData",
                        "comparisonData",
                        "steps",
                        "dossier_items",
                        *_CARD_TEXT_KEYS,
                    ):
                        if candidate_copy.get(field_k) != scene_for_audit.get(field_k):
                            add_patch(
                                JsonPatchOperation(
                                    op="replace",
                                    path=f"scenes[{idx}].{field_k}",
                                    value=copy.deepcopy(candidate_copy.get(field_k)),
                                    reason="Deterministically repair card numeric value to match authoritative narration.",
                                    scene_index=idx,
                                    scene_id=sid,
                                    before=copy.deepcopy(sc.get(field_k)),
                                )
                            )

            for err in consistency_errs:
                is_numeric_err = ("contradict narration numeric" in err) or ("contradict narration year" in err)
                is_ambiguous_polarity = "Possible polarity nuance" in err
                suggestion_txt: str | None = None
                if is_numeric_err:
                    issue_severity = "high"
                    if numeric_repaired_copy is not None:
                        suggestion_txt = "Auto-repair card number to match authoritative narration value"
                elif is_ambiguous_polarity:
                    issue_severity = "low"
                else:
                    # Heuristic Arabic polarity/antonym finding: attempt concise card repair
                    # first, and ALWAYS mark non-blocking (`warning`) so stylistic phrasing
                    # differences or unrepairable heuristic flags (suggestion=None) never abort.
                    issue_severity = "warning"
                    for card_k in ("secondaryText", "hookHeadline", "cardHeadline", "headline"):
                        raw_card_val = sc.get(card_k)
                        if isinstance(raw_card_val, str) and raw_card_val.strip():
                            condensed = enforce_card_copy_constraints(
                                raw_card_val,
                                subtitle_text=narr,
                                min_words=3,
                                max_words=6,
                            )
                            replacement_val = condensed["headline"] or " ".join(strip_diacritics(narr).split()[:4])
                            if replacement_val and replacement_val != raw_card_val:
                                add_patch(
                                    JsonPatchOperation(
                                        op="replace",
                                        path=f"scenes[{idx}].{card_k}",
                                        value=replacement_val,
                                        reason="Align card summary with spoken narration.",
                                        scene_index=idx,
                                        scene_id=sid,
                                        before=raw_card_val,
                                    )
                                )
                                suggestion_txt = f"Auto-align {card_k} to concise clause from narration"
                                break

                issues.append(
                    ScriptCriticIssue(
                        rule_id="card_to_voice_alignment",
                        severity=issue_severity,
                        scene_index=idx,
                        scene_id=sid,
                        field="card_vs_narration",
                        message=err,
                        suggestion=suggestion_txt,
                    )
                )

            # 2. Strict Spoken Author Ban (forbid author in narration_text; metadata.author only)
            if bp.forbid_author_name_in_audio and author_variants:
                narr_keys_to_check = [k for k in ("narration_text", "narration", "displayText", "spokenText", "narration_tashkeel") if isinstance(sc.get(k), str) and sc[k].strip()]
                author_hit = False
                for nk in narr_keys_to_check:
                    for av in author_variants:
                        if _contains_author_normalized(sc[nk], av):
                            author_hit = True
                            issues.append(
                                ScriptCriticIssue(
                                    rule_id="spoken_author_ban",
                                    severity="high",
                                    scene_index=idx,
                                    scene_id=sid,
                                    field=nk,
                                    message=f"{sid}: Author/source name {av!r} is forbidden in spoken narration (keep only in metadata.author).",
                                    suggestion="Strip author from narration and retain in metadata.author",
                                )
                            )
                            break
                    if author_hit:
                        break
                if author_hit:
                    primary_key = "narration_text" if "narration_text" in sc else ("narration" if "narration" in sc else "displayText")
                    base_val = str(sc.get(primary_key) or narr)
                    stripped = _strip_author_cleanly(base_val, author_variants)
                    if stripped != base_val and stripped:
                        add_patch(
                            JsonPatchOperation(
                                op="replace",
                                path=f"scenes[{idx}].{primary_key}",
                                value=stripped,
                                reason="Remove author name from spoken narration (retained in metadata.author).",
                                scene_index=idx,
                                scene_id=sid,
                                before=base_val,
                            )
                        )

            # 4. Anti-Duplicate Lists Across Scenes
            scene_lists = _extract_scene_lists(sc)
            for list_key, items in scene_lists:
                dup_match: tuple[int, str, float] | None = None
                for prev_idx, _prev_key, prev_items in seen_lists:
                    if prev_idx == idx:
                        continue
                    sim = _list_similarity(items, prev_items)
                    if sim >= 0.65:
                        dup_match = (prev_idx, _prev_key, sim)
                        break
                if dup_match is not None:
                    prev_idx, _prev_key, sim = dup_match
                    issues.append(
                        ScriptCriticIssue(
                            rule_id="anti_duplicate_lists",
                            severity="high",
                            scene_index=idx,
                            scene_id=sid,
                            field=list_key,
                            message=(
                                f"{sid}.{list_key} repeats list items from Scene {prev_idx + 1} "
                                f"(similarity={sim:.2f})."
                            ),
                        )
                    )
                    forbidden_sets = [{_normalize_list_item(x) for x in p_items} for _, _, p_items in seen_lists]
                    unique_bullets = _derive_unique_scene_bullets(narr, forbidden_sets)
                    if len(unique_bullets) >= 2:
                        add_patch(
                            JsonPatchOperation(
                                op="replace",
                                path=f"scenes[{idx}].{list_key}",
                                value=unique_bullets,
                                reason=f"Replace duplicate list items with unique scene-specific concepts for {sid}.",
                                scene_index=idx,
                                scene_id=sid,
                                before=items,
                            )
                        )
                    else:
                        add_patch(
                            JsonPatchOperation(
                                op="remove",
                                path=f"scenes[{idx}].{list_key}",
                                value=None,
                                reason=f"Remove duplicate list block from {sid} and convert to non-list presentation.",
                                scene_index=idx,
                                scene_id=sid,
                                before=items,
                            )
                        )
                        if str(sc.get("template") or "") in ("practical", "pause_dossier"):
                            add_patch(
                                JsonPatchOperation(
                                    op="replace",
                                    path=f"scenes[{idx}].template",
                                    value="cutout_story",
                                    reason="Switch duplicate list scene to cutout_story.",
                                    scene_index=idx,
                                    scene_id=sid,
                                    before=sc.get("template"),
                                )
                            )
                else:
                    seen_lists.append((idx, list_key, items))

            # 5. Semantic Technique Alignment
            tech_ok, suggested_override, tech_reason = _semantic_technique_aligned(
                sc,
                blueprint_id=bp.blueprint_id,
                scene_index=idx,
                total_scenes=len(scenes),
                book_title=book_title,
            )
            if not tech_ok:
                has_img = any(bool(sc.get(k)) for k in ("mediaPath", "asset_ref", "localPath", "imageUrl", "mediaUrl"))
                routed = route_scene_technique(
                    scene_text=narr,
                    headline=str(sc.get("hookHeadline") or sc.get("secondaryText") or ""),
                    visual_prompt=str(sc.get("visual_search_query_en") or sc.get("image_query") or ""),
                    component=str(sc.get("component") or sc.get("archetype") or ""),
                    blueprint_id=bp.blueprint_id,
                    scene_index=idx,
                    has_image_candidate=has_img,
                    asset_guard_passed=sc.get("asset_guard_passed"),
                    book_title=book_title,
                    is_closing=(idx == len(scenes) - 1),
                    preferred_technique_id=suggested_override,
                )
                issues.append(
                    ScriptCriticIssue(
                        rule_id="semantic_technique_alignment",
                        severity="medium",
                        scene_index=idx,
                        scene_id=sid,
                        field="technique_id",
                        message=f"{sid}: {tech_reason}",
                        suggestion=routed.technique_id,
                    )
                )
                add_patch(
                    JsonPatchOperation(
                        op="replace",
                        path=f"scenes[{idx}].technique_id",
                        value=routed.technique_id,
                        reason=f"Align technique_id semantically with scene meaning ({routed.selection_reason}).",
                        scene_index=idx,
                        scene_id=sid,
                        before=sc.get("technique_id"),
                    )
                )

        # 3a. Closing Debate Question (`؟`)
        if bp.closing_style == "provocative_question":
            outro_q = str(
                storyboard.get("outro_question")
                or (storyboard.get("publish_kit") or {}).get("outro_question")
                or ""
            ).strip()
            last_idx = len(scenes) - 1
            last_sc = scenes[last_idx] if isinstance(scenes[last_idx], dict) else {}
            last_sid = str(last_sc.get("id") or f"Scene{last_idx + 1:02d}")
            last_narr = get_scene_narration(last_sc)

            if not outro_q and not last_narr.endswith("؟"):
                issues.append(
                    ScriptCriticIssue(
                        rule_id="closing_question",
                        severity="high",
                        scene_index=last_idx,
                        scene_id=last_sid,
                        field="outro_question",
                        message="Missing interactive closing debate question ending with '؟'.",
                        suggestion=_DEFAULT_OUTRO_QUESTION,
                    )
                )
                add_patch(
                    JsonPatchOperation(
                        op="set",
                        path="outro_question",
                        value=_DEFAULT_OUTRO_QUESTION,
                        reason="Add provocative closing debate question ending with '؟'.",
                    )
                )
                primary_last_k = "narration_text" if "narration_text" in last_sc else ("narration" if "narration" in last_sc else "displayText")
                new_last_narr = f"{last_narr.rstrip(' .!،')} — {_DEFAULT_OUTRO_QUESTION}".strip(" —")
                add_patch(
                    JsonPatchOperation(
                        op="replace",
                        path=f"scenes[{last_idx}].{primary_last_k}",
                        value=new_last_narr,
                        reason="Ensure closing scene narration finishes with interactive debate question ('؟').",
                        scene_index=last_idx,
                        scene_id=last_sid,
                        before=last_narr,
                    )
                )
            elif outro_q and not outro_q.endswith("؟"):
                fixed_q = outro_q.rstrip("?.! ") + "؟"
                issues.append(
                    ScriptCriticIssue(
                        rule_id="closing_question",
                        severity="high",
                        scene_index=last_idx,
                        scene_id=last_sid,
                        field="outro_question",
                        message=f"Closing `outro_question` must end with Arabic question mark '؟', got {outro_q!r}.",
                        suggestion=fixed_q,
                    )
                )
                add_patch(
                    JsonPatchOperation(
                        op="replace",
                        path="outro_question",
                        value=fixed_q,
                        reason="Normalize closing debate question to end with '؟'.",
                        before=outro_q,
                    )
                )
            elif not outro_q and last_narr.endswith("؟"):
                add_patch(
                    JsonPatchOperation(
                        op="set",
                        path="outro_question",
                        value=last_narr,
                        reason="Sync top-level `outro_question` from closing scene question.",
                    )
                )

            if last_narr and not last_narr.endswith("؟"):
                target_q = outro_q if (outro_q and outro_q.endswith("؟")) else _DEFAULT_OUTRO_QUESTION
                issues.append(
                    ScriptCriticIssue(
                        rule_id="closing_question",
                        severity="high",
                        scene_index=last_idx,
                        scene_id=last_sid,
                        field="narration",
                        message="Final scene narration must end with the closing debate question ('؟').",
                        suggestion=target_q,
                    )
                )
                primary_last_k = "narration_text" if "narration_text" in last_sc else ("narration" if "narration" in last_sc else "displayText")
                combined_q = f"{last_narr.rstrip(' .!،')} {target_q}".strip() if target_q not in last_narr else last_narr.rstrip(" .!") + "؟"
                add_patch(
                    JsonPatchOperation(
                        op="replace",
                        path=f"scenes[{last_idx}].{primary_last_k}",
                        value=combined_q,
                        reason="Append closing debate question ('؟') to final scene.",
                        scene_index=last_idx,
                        scene_id=last_sid,
                        before=last_narr,
                    )
                )

        # 3b. Word Budget Check (`55-105` accepted hard range for `athar_tiktok_ar`; 70-90 recommended)
        if bp.blueprint_id == "athar_tiktok_ar":
            if total_word_count < bp.target_word_count_min or total_word_count > bp.target_word_count_max:
                issues.append(
                    ScriptCriticIssue(
                        rule_id="word_budget",
                        severity="high",
                        scene_index=None,
                        scene_id=None,
                        field="word_count",
                        message=(
                            f"athar_tiktok_ar Arabic word count must be {bp.target_word_count_min}-"
                            f"{bp.target_word_count_max} words, got {total_word_count}."
                        ),
                    )
                )
                if total_word_count > bp.target_word_count_max:
                    excess = total_word_count - bp.target_word_count_max
                    for idx_t in range(len(scenes) - 2, 0, -1):
                        if excess <= 0:
                            break
                        sc_t = scenes[idx_t]
                        if not isinstance(sc_t, dict):
                            continue
                        narr_t = get_scene_narration(sc_t)
                        words_t = narr_t.split()
                        if len(words_t) > 8:
                            cut = min(excess, len(words_t) - 6)
                            trimmed = " ".join(words_t[:-cut]).rstrip("،, ") + "."
                            primary_k = "narration_text" if "narration_text" in sc_t else ("narration" if "narration" in sc_t else "displayText")
                            add_patch(
                                JsonPatchOperation(
                                    op="replace",
                                    path=f"scenes[{idx_t}].{primary_k}",
                                    value=trimmed,
                                    reason=f"Trim {cut} excess words to fit {bp.target_word_count_min}-{bp.target_word_count_max} word Athar TikTok budget.",
                                    scene_index=idx_t,
                                    scene_id=str(sc_t.get("id") or f"Scene{idx_t + 1:02d}"),
                                    before=narr_t,
                                )
                            )
                            excess -= cut

        return issues, patches, total_word_count

    def _run_llm_audit_and_patch(
        self,
        storyboard: dict[str, Any],
        deterministic_issues: Sequence[ScriptCriticIssue],
    ) -> tuple[list[ScriptCriticIssue], list[JsonPatchOperation], bool, str | None]:
        """Run optional free-tier LLM script review, degrading gracefully on network/quota/missing key."""
        if not self.use_llm:
            return [], [], False, "llm_disabled"

        scenes = storyboard.get("scenes") if isinstance(storyboard.get("scenes"), list) else []
        compact_scenes = [
            {
                "index": idx,
                "id": sc.get("id") or f"Scene{idx + 1:02d}",
                "technique_id": sc.get("technique_id"),
                "template": sc.get("template"),
                "narration_text": get_scene_narration(sc),
                "hookHeadline": sc.get("hookHeadline"),
                "secondaryText": sc.get("secondaryText"),
                "steps": sc.get("steps"),
                "dossier_items": sc.get("dossier_items"),
            }
            for idx, sc in enumerate(scenes)
            if isinstance(sc, dict)
        ]

        sys_prompt = (
            "You are Tier-1 Story & Script Critic for Athar Arabic documentary studio. "
            "Audit Arabic spelling (e.g. وجبة vs وجهة), card-vs-narration alignment, "
            "spoken author ban (author ONLY in metadata.author), closing question ('؟'), "
            "word budget (recommended 70-90, accepted 55-105 words for athar_tiktok_ar), duplicate lists across scenes, "
            "and semantic technique_id alignment. Return strictly JSON."
        )
        user_prompt = json.dumps(
            {
                "blueprint_id": storyboard.get("blueprint_id") or "athar_tiktok_ar",
                "metadata": storyboard.get("metadata") or {},
                "outro_question": storyboard.get("outro_question"),
                "valid_techniques": sorted(TECHNIQUE_REGISTRY.keys()),
                "deterministic_issues": [i.to_dict() for i in deterministic_issues],
                "scenes": compact_scenes,
                "expected_schema": {
                    "issues": [
                        {
                            "rule_id": "string",
                            "severity": "high|medium|low",
                            "scene_index": 0,
                            "field": "string",
                            "message": "string",
                        }
                    ],
                    "patches": [
                        {
                            "op": "replace|set|remove",
                            "path": "scenes[0].narration_text | scenes[0].technique_id | outro_question",
                            "value": "any",
                            "reason": "string",
                        }
                    ],
                },
            },
            ensure_ascii=False,
        )

        try:
            if self.llm_caller is not None:
                raw = self.llm_caller(sys_prompt, user_prompt)
            else:
                raw = call_free_gemini_json([{"text": user_prompt}], system_prompt=sys_prompt, temperature=0.15)
        except Exception as exc:
            _LOGGER.warning("[story-script-critic] LLM audit unavailable; degrading cleanly to deterministic audit (%s)", exc)
            return [], [], False, str(exc)

        if not isinstance(raw, dict):
            return [], [], False, "non_dict_llm_response"

        llm_issues: list[ScriptCriticIssue] = []
        for item in raw.get("issues") or []:
            if not isinstance(item, dict) or not item.get("message"):
                continue
            s_idx = item.get("scene_index")
            s_idx_int = int(s_idx) if isinstance(s_idx, int) and 0 <= s_idx < len(scenes) else None
            llm_issues.append(
                ScriptCriticIssue(
                    rule_id=str(item.get("rule_id") or "llm_script_review"),
                    severity=str(item.get("severity") or "medium"),
                    scene_index=s_idx_int,
                    scene_id=str(scenes[s_idx_int].get("id")) if s_idx_int is not None and isinstance(scenes[s_idx_int], dict) else None,
                    field=str(item.get("field") or "script"),
                    message=str(item["message"]),
                )
            )

        llm_patches: list[JsonPatchOperation] = []
        for p in raw.get("patches") or []:
            if not isinstance(p, dict) or not p.get("path"):
                continue
            op = str(p.get("op") or "replace").lower()
            if op not in ("replace", "set", "remove"):
                continue
            path = str(p["path"]).strip()
            # Guard: never allow LLM patch to inject an invalid technique_id
            if path.endswith(".technique_id") and str(p.get("value") or "") not in TECHNIQUE_REGISTRY:
                continue
            llm_patches.append(
                JsonPatchOperation(
                    op=op,
                    path=path,
                    value=p.get("value"),
                    reason=str(p.get("reason") or "LLM script critic repair patch"),
                )
            )

        return llm_issues, llm_patches, True, None

    def evaluate_and_repair(
        self,
        storyboard: dict[str, Any],
        *,
        enabled: bool | None = None,
    ) -> tuple[ScriptCriticReport, dict[str, Any]]:
        """Audit script/storyboard and apply bounded structured repair patches (`max_retries = 2`)."""
        working = copy.deepcopy(storyboard)
        if not is_critic_enabled(ENV_ENABLE_SCRIPT_CRITIC, enabled):
            _LOGGER.info("[story-script-critic] Skipped because %s is disabled.", ENV_ENABLE_SCRIPT_CRITIC)
            wc = sum(
                count_arabic_narration_words(get_scene_narration(sc))
                for sc in (working.get("scenes") or [])
                if isinstance(sc, dict)
            )
            return (
                ScriptCriticReport(
                    status="skipped",
                    passed=True,
                    score=100.0,
                    word_count=wc,
                    skipped=True,
                ),
                working,
            )

        all_applied: list[dict[str, Any]] = []
        llm_used_any = False
        llm_fallback_reason: str | None = None
        retries_used = 0

        issues, patches, word_count = self._audit_deterministic(working)
        llm_issues, llm_patches, llm_ok, llm_err = self._run_llm_audit_and_patch(working, issues)
        llm_used_any = llm_used_any or llm_ok
        if llm_err and not llm_fallback_reason:
            llm_fallback_reason = llm_err

        combined_issues = list(issues) + [li for li in llm_issues if li.severity == "high"]

        for retry_idx in range(self.max_retries):
            if not combined_issues and not patches and not llm_patches:
                break
            candidate_patches = list(llm_patches) + list(patches)
            if not candidate_patches:
                break
            retries_used = retry_idx + 1
            applied_now = _apply_json_patches(working, candidate_patches)
            all_applied.extend(applied_now)
            # Re-sync technique routing fields if any scene changed narration or template
            bp_id = str(working.get("blueprint_id") or ("athar_youtube_ar" if working.get("platform") == "youtube" else "athar_tiktok_ar"))
            book_title = str(working.get("book_title_ar") or working.get("book_title_en") or "")
            scenes_now = working.get("scenes") if isinstance(working.get("scenes"), list) else []
            for idx_s, sc in enumerate(scenes_now):
                if isinstance(sc, dict) and not sc.get("technique_id"):
                    apply_technique_routing_to_scene(
                        sc,
                        blueprint_id=bp_id,
                        scene_index=idx_s,
                        book_title=book_title,
                        is_closing=(idx_s == len(scenes_now) - 1),
                    )

            issues, patches, word_count = self._audit_deterministic(working)
            llm_patches = []
            combined_issues = list(issues)
            if not combined_issues:
                break

        high_or_med = [i for i in combined_issues if i.severity in ("high", "medium")]
        passed = len(high_or_med) == 0
        score = 100.0 if passed else max(0.0, round(100.0 - len(high_or_med) * 18.0, 2))
        status = "repaired" if (passed and all_applied) else ("passed" if passed else "failed")

        return (
            ScriptCriticReport(
                status=status,
                passed=passed,
                score=score,
                issues=[i.to_dict() for i in combined_issues],
                patches_applied=all_applied,
                retries_used=retries_used,
                word_count=word_count,
                llm_used=llm_used_any,
                llm_fallback_reason=llm_fallback_reason,
                skipped=False,
            ),
            working,
        )


def run_story_script_critic(
    storyboard: dict[str, Any],
    *,
    max_retries: int = 2,
    llm_caller: ScriptCriticLLMCaller | None = None,
    use_llm: bool = True,
    enabled: bool | None = None,
) -> tuple[ScriptCriticReport, dict[str, Any]]:
    """Convenience entry point for Tier 1 Story & Script Critic."""
    critic = StoryScriptCritic(max_retries=max_retries, llm_caller=llm_caller, use_llm=use_llm)
    return critic.evaluate_and_repair(storyboard, enabled=enabled)
