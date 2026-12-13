"""Strict `athar_tiktok_ar` Script Enforcement, Orthographic Audit & Logic Consistency Guard.

Enforces:
1. Strict Author-Name Ban in Audio (`metadata.author` allowed; `narration_text` rejected/stripped)
2. Provocative Closing Debate Question in Final 3 Seconds (`outro_question` ending with `؟`)
3. Strict Arabic Word Budget (`65-85` words for `athar_tiktok_ar`)
4. Orthographic Typo Audit (`وجبة`/`وجهة` contextual trap + common Arabic typos) AND
   Card-vs-Narration Semantic Consistency Audit (numeric mismatch & polarity contradiction)
"""

from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Any, Sequence

from engine.core.blueprints import get_blueprint

_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_ARABIC_LETTER_RE = re.compile(r"[\u0621-\u064A]")
_ARABIC_INDIC_TRANS = str.maketrans("٠١٢٣٤٥٦٧٨٩٪", "0123456789%")

# Contextual typo patterns: (regex, suggested_correction, human_description)
_TYPO_TRAPS: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (
        re.compile(
            r"(?:^|\s)(من\s+وجبة\s+نظر|وجبة\s+نظرك?|وجبة\s+أخرى|وجبة\s+مختلفة|"
            r"وجبة\s+الخطر|وجبة\s+الاتجاه|تغيير\s+وجبة|تحديد\s+وجبة|في\s+وجبة\s+(?:نظر|القرار|العقل))(?=\s|[،.؟!]|$)"
        ),
        "وجهة",
        "Confused 'وجبة' (meal) instead of 'وجهة' (perspective/direction)",
    ),
    (
        re.compile(r"(?:^|\s)لاكن(?=\s|[،.؟!]|$)"),
        "لكن",
        "Misspelling 'لاكن' instead of 'لكن'",
    ),
    (
        re.compile(r"(?:^|\s)ذالك(?=\s|[،.؟!]|$)"),
        "ذلك",
        "Misspelling 'ذالك' instead of 'ذلك'",
    ),
    (
        re.compile(r"(?:^|\s)هاذا(?=\s|[،.؟!]|$)"),
        "هذا",
        "Misspelling 'هاذا' instead of 'هذا'",
    ),
    (
        re.compile(r"(?:^|\s)هاذه(?=\s|[،.؟!]|$)"),
        "هذه",
        "Misspelling 'هاذه' instead of 'هذه'",
    ),
    (
        re.compile(r"(?:^|\s)إنشاء\s+الله(?=\s|[،.؟!]|$)"),
        "إن شاء الله",
        "Confused 'إنشاء الله' instead of 'إن شاء الله'",
    ),
    (
        re.compile(r"(?:^|\s)تطبيق\s+العملي(?=\s|[،.؟!]|$)"),
        "التطبيق العملي",
        "Missing definite article in 'تطبيق العملي' -> 'التطبيق العملي'",
    ),
    (
        re.compile(r"(?:^|\s)مسؤلية(?=\s|[،.؟!]|$)"),
        "مسؤولية",
        "Misspelling 'مسؤلية' instead of 'مسؤولية'",
    ),
    (
        re.compile(r"(?:^|\s)شئ(?=\s|[،.؟!]|$)"),
        "شيء",
        "Misspelling 'شئ' instead of 'شيء'",
    ),
    (
        re.compile(r"(?:^|\s)(?:من\s+)?الازم(?=\s|[،.؟!]|$)"),
        "اللازم",
        "Missing lam in 'الازم' -> 'اللازم'",
    ),
)

_STOP_WORDS_AR: frozenset[str] = frozenset(
    {
        "في", "من", "على", "الى", "إلى", "عن", "ان", "أن", "إن", "ما", "لا", "لم", "لن",
        "او", "أو", "ثم", "لكن", "و", "هذا", "هذه", "التي", "الذي", "عندما", "لماذا", "كيف",
        "كل", "بين", "مع", "هو", "هي", "كان", "قد", "انه", "انها", "بأن", "التي", "الذين",
    }
)

_NEGATION_MARKERS_AR: frozenset[str] = frozenset(
    {"لا", "لم", "لن", "ليس", "ليست", "ليسوا", "غير", "ممنوع", "ابدا", "أبداً", "مستحيل"}
)

_OPPOSITE_POLARITY_PAIRS: tuple[tuple[frozenset[str], frozenset[str]], ...] = (
    (frozenset({"يزيد", "تزيد", "يرفع", "ترفع", "يضاعف", "تضاعف"}), frozenset({"ينقص", "تنقص", "يقلل", "تقلل", "يخفض", "تخفض"})),
    (frozenset({"يربح", "تربح", "ينجح", "تنجح", "مكسب", "فوز"}), frozenset({"يخسر", "تخسر", "يفشل", "تفشل", "خسارة", "انهيار"})),
    (frozenset({"اقوى", "أقوى", "افضل", "أفضل", "اعلى", "أعلى"}), frozenset({"اضعف", "أضعف", "اسوأ", "أسوأ", "اقل", "أقل"})),
    (frozenset({"حقيقة", "صحيح", "مؤكد", "ثابت"}), frozenset({"وهم", "خرافة", "خطأ", "كذب", "مزيف"})),
)

_AR_NUMBER_WORDS: dict[str, int] = {
    "صفر": 0,
    "واحد": 1, "واحدة": 1,
    "اثنان": 2, "اثنين": 2, "ثنتين": 2,
    "ثلاث": 3, "ثلاثة": 3,
    "اربع": 4, "أربع": 4, "اربعة": 4, "أربعة": 4,
    "خمس": 5, "خمسة": 5,
    "ست": 6, "ستة": 6,
    "سبع": 7, "سبعة": 7,
    "ثمان": 8, "ثماني": 8, "ثمانية": 8,
    "تسع": 9, "تسعة": 9,
    "عشر": 10, "عشرة": 10,
    "عشرين": 20, "عشرون": 20,
    "ثلاثين": 30, "ثلاثون": 30,
    "اربعين": 40, "أربعين": 40, "اربعون": 40, "أربعون": 40,
    "خمسين": 50, "خمسون": 50,
    "ستين": 60, "ستون": 60,
    "سبعين": 70, "سبعون": 70,
    "ثمانين": 80, "ثمانون": 80,
    "تسعين": 90, "تسعون": 90,
    "مئة": 100, "مئه": 100, "مائة": 100,
    "مئتين": 200, "مئتان": 200,
    "الف": 1000, "ألف": 1000,
}


def strip_diacritics(text: str | None) -> str:
    return _DIACRITICS_RE.sub("", str(text or ""))


def normalize_arabic_for_match(text: str | None) -> str:
    s = strip_diacritics(text).translate(_ARABIC_INDIC_TRANS)
    s = re.sub(r"[أإآ]", "ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    s = re.sub(r"[^\w\u0600-\u06FF\s%]", " ", s).lower()
    return re.sub(r"\s+", " ", s).strip()


def count_arabic_narration_words(text: str | None) -> int:
    """Count spoken words in Arabic narration, ignoring standalone punctuation tokens."""
    cleaned = strip_diacritics(text)
    if not cleaned:
        return 0
    count = 0
    for tok in cleaned.split():
        bare = re.sub(r"""[.,،؛:!؟"'«»()\-—–…]+""", "", tok).strip()
        if bare and (_ARABIC_LETTER_RE.search(bare) or re.search(r"[A-Za-z0-9]", bare)):
            count += 1
    return count


def count_script_narration_words(script_json: dict[str, Any]) -> int:
    """Total Arabic narration words across all scenes in a script."""
    scenes = script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else []
    total = 0
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        text = str(sc.get("narration") or sc.get("displayText") or sc.get("spokenText") or "").strip()
        total += count_arabic_narration_words(text)
    return total


def _extract_author_candidates(script_json: dict[str, Any]) -> list[str]:
    meta = script_json.get("metadata") if isinstance(script_json.get("metadata"), dict) else {}
    raw_candidates = [
        meta.get("author"),
        meta.get("author_ar"),
        meta.get("author_en"),
        script_json.get("author_ar"),
        script_json.get("author_en"),
    ]
    out: list[str] = []
    seen: set[str] = set()
    for val in raw_candidates:
        cleaned = strip_diacritics(str(val or "")).strip()
        norm = normalize_arabic_for_match(cleaned)
        if len(norm) >= 3 and norm not in seen:
            seen.add(norm)
            out.append(cleaned)
    return out


def _contains_author_normalized(text: str, author_name: str) -> bool:
    norm_text = f" {normalize_arabic_for_match(text)} "
    norm_author = normalize_arabic_for_match(author_name)
    if len(norm_author) < 3:
        return False
    return f" {norm_author} " in norm_text


def _build_diacritic_insensitive_pattern(phrase: str) -> re.Pattern[str]:
    """Build regex matching `phrase` regardless of Arabic harakat/alef/taa-marbuta forms."""
    diac_opt = r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*"
    tokens = strip_diacritics(phrase).strip().split()
    tok_patterns: list[str] = []
    for tok in tokens:
        char_parts: list[str] = []
        for ch in tok:
            if ch in "اأإآ":
                char_parts.append(f"[اأإآ]{diac_opt}")
            elif ch in "ةه":
                char_parts.append(f"[ةه]{diac_opt}")
            elif ch in "يى":
                char_parts.append(f"[يى]{diac_opt}")
            else:
                char_parts.append(f"{re.escape(ch)}{diac_opt}")
        tok_patterns.append("".join(char_parts))
    joined = r"\s+".join(tok_patterns)
    return re.compile(rf"(?:^|\s|[—\-–:,«\"'(])({joined})(?=\s|[،.؛:!؟—\-–»\"')]|$)", re.IGNORECASE)


def strip_author_from_narration(
    text: str,
    author_variants: Sequence[str],
) -> str:
    """Remove any occurrence of author/source names from narration (both vocalized and clean)."""
    cleaned = str(text or "")
    for av in author_variants:
        if not av or len(normalize_arabic_for_match(av)) < 3:
            continue
        pat = _build_diacritic_insensitive_pattern(av)
        cleaned = pat.sub(" ", cleaned)
    cleaned = re.sub(r"\s*[—\-–:,]+\s*(?=[.؟!]|$)", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def audit_arabic_orthography(text: str) -> list[dict[str, str]]:
    """Detect Arabic spelling & contextual word-confusion traps (e.g., `وجبة` vs `وجهة`)."""
    cleaned = strip_diacritics(text)
    if not cleaned:
        return []
    findings: list[dict[str, str]] = []
    for pattern, suggestion, reason in _TYPO_TRAPS:
        for match in pattern.finditer(cleaned):
            findings.append(
                {
                    "matched": match.group(0).strip(),
                    "suggestion": suggestion,
                    "reason": reason,
                }
            )
    return findings


def repair_arabic_orthography(text: str) -> str:
    """Deterministically repair known contextual Arabic typo traps while preserving words."""
    if not text:
        return text
    repaired = text
    # Context-aware وجبة -> وجهة replacement (works with or without diacritics)
    diac_opt = r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*"
    wajba_ctx = re.compile(
        rf"(و{diac_opt}ج{diac_opt})ب({diac_opt}ة{diac_opt})"
        rf"(?=\s+(?:ن{diac_opt}ظ{diac_opt}ر|أ{diac_opt}خ{diac_opt}ر|م{diac_opt}خ{diac_opt}ت|ال{diac_opt}خ{diac_opt}ط|ال{diac_opt}ا{diac_opt}ت))",
    )
    repaired = wajba_ctx.sub(r"\1ه\2", repaired)
    repaired = re.sub(r"(^|\s)لاكن(?=\s|[،.؟!]|$)", r"\1لكن", repaired)
    repaired = re.sub(r"(^|\s)ذالك(?=\s|[،.؟!]|$)", r"\1ذلك", repaired)
    repaired = re.sub(r"(^|\s)هاذا(?=\s|[،.؟!]|$)", r"\1هذا", repaired)
    repaired = re.sub(r"(^|\s)هاذه(?=\s|[،.؟!]|$)", r"\1هذه", repaired)
    repaired = re.sub(r"(^|\s)إنشاء\s+الله(?=\s|[،.؟!]|$)", r"\1إن شاء الله", repaired)
    repaired = re.sub(r"(^|\s)تطبيق\s+العملي(?=\s|[،.؟!]|$)", r"\1التطبيق العملي", repaired)
    repaired = re.sub(r"(^|\s)مسؤلية(?=\s|[،.؟!]|$)", r"\1مسؤولية", repaired)
    repaired = re.sub(r"(^|\s)شئ(?=\s|[،.؟!]|$)", r"\1شيء", repaired)
    return repaired


def _extract_numbers_from_text(text: str) -> set[float]:
    """Extract numeric values from both digits and compound Arabic number words."""
    norm = normalize_arabic_for_match(text)
    nums: set[float] = set()
    for m in re.finditer(r"\b(\d+(?:\.\d+)?)\s*%?", norm):
        try:
            nums.add(float(m.group(1)))
        except ValueError:
            continue

    tokens = norm.split()
    i = 0
    while i < len(tokens):
        tok = tokens[i].lstrip("و")
        val = _AR_NUMBER_WORDS.get(tok)
        if val is not None:
            # Handle compound like "خمسة وسبعين" -> 5 + 70 = 75
            if i + 1 < len(tokens):
                nxt_raw = tokens[i + 1]
                nxt_val = _AR_NUMBER_WORDS.get(nxt_raw.lstrip("و"))
                if nxt_raw.startswith("و") and nxt_val is not None:
                    if val < 10 and 20 <= nxt_val <= 90:
                        nums.add(float(val + nxt_val))
                        i += 2
                        continue
                    if val == 100 and nxt_val < 100:
                        nums.add(float(val + nxt_val))
                        i += 2
                        continue
                if val in (3, 4, 5, 6, 7, 8, 9) and nxt_val == 100:
                    nums.add(float(val * 100))
                    i += 2
                    continue
            nums.add(float(val))
        i += 1
    return nums


def _collect_scene_card_texts(scene: dict[str, Any]) -> tuple[list[str], list[float]]:
    texts: list[str] = []
    explicit_card_nums: list[float] = []
    for k in ("hookHeadline", "secondaryText", "headline", "cardHeadline", "quoteText", "margin_note"):
        val = scene.get(k)
        if isinstance(val, str) and val.strip():
            texts.append(val.strip())
    for list_k in ("steps", "dossier_items"):
        items = scene.get(list_k)
        if isinstance(items, list):
            for it in items:
                if str(it or "").strip():
                    texts.append(str(it).strip())
    comp = scene.get("comparisonData")
    if isinstance(comp, dict):
        for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
            if isinstance(comp.get(ck), str) and comp[ck].strip():
                texts.append(comp[ck].strip())
    stat = scene.get("statData")
    if isinstance(stat, dict):
        if stat.get("value") is not None:
            try:
                explicit_card_nums.append(float(stat["value"]))
            except (TypeError, ValueError):
                explicit_card_nums = explicit_card_nums
        for sk in ("unitLabel", "subtitle"):
            if isinstance(stat.get(sk), str) and stat[sk].strip():
                texts.append(stat[sk].strip())
    return texts, explicit_card_nums


def audit_card_narration_consistency(scene: dict[str, Any]) -> list[str]:
    """
    Detect logical/semantic contradictions between on-screen card text and the scene's
    spoken `narration_text` (numeric mismatches & opposite-polarity / negation conflicts).
    """
    narration = str(scene.get("narration") or scene.get("displayText") or "").strip()
    if not narration:
        return []
    card_texts, explicit_stat_nums = _collect_scene_card_texts(scene)
    if not card_texts and not explicit_stat_nums:
        return []

    sid = str(scene.get("id") or "Scene")
    errors: list[str] = []
    narr_nums = _extract_numbers_from_text(narration)
    card_joined = " ".join(card_texts)
    card_nums = set(explicit_stat_nums) | _extract_numbers_from_text(card_joined)

    # 1. Numeric mismatch: when both card and narration cite numbers in the same scene and do not intersect
    if card_nums and narr_nums and not (card_nums & narr_nums):
        errors.append(
            f"{sid}: Card numeric value(s) {sorted(card_nums)} contradict narration numeric value(s) {sorted(narr_nums)}."
        )

    # 2. Polarity / negation mismatch on shared topic tokens
    narr_norm = normalize_arabic_for_match(narration)
    narr_tokens = set(narr_norm.split())
    narr_content = {t for t in narr_tokens if len(t) >= 3 and t not in _STOP_WORDS_AR and t not in _NEGATION_MARKERS_AR}
    narr_has_neg = bool(narr_tokens & _NEGATION_MARKERS_AR)

    for c_txt in card_texts:
        c_norm = normalize_arabic_for_match(c_txt)
        c_tokens = set(c_norm.split())
        c_content = {t for t in c_tokens if len(t) >= 3 and t not in _STOP_WORDS_AR and t not in _NEGATION_MARKERS_AR}
        if not c_content or not narr_content:
            continue
        shared = c_content & narr_content
        overlap_ratio = len(shared) / float(min(len(c_content), len(narr_content)))
        c_has_neg = bool(c_tokens & _NEGATION_MARKERS_AR)

        if len(shared) >= 2 or overlap_ratio >= 0.5:
            # Explicit negation flip on identical core claim
            if c_has_neg != narr_has_neg:
                errors.append(
                    f"{sid}: Polarity contradiction between card ({c_txt!r}) and narration ({narration!r})."
                )
                continue

            # Opposite antonym pairs on the same claim
            for pos_set, neg_set in _OPPOSITE_POLARITY_PAIRS:
                c_pos = bool(c_tokens & pos_set)
                c_neg = bool(c_tokens & neg_set)
                n_pos = bool(narr_tokens & pos_set)
                n_neg = bool(narr_tokens & neg_set)
                if (c_pos and n_neg) or (c_neg and n_pos):
                    errors.append(
                        f"{sid}: Semantic antonym contradiction between card ({c_txt!r}) and narration ({narration!r})."
                    )
                    break

    return errors


@dataclass
class ScriptValidationReport:
    """Structured result of `athar_tiktok_ar` script validation."""

    passed: bool
    blueprint_id: str
    word_count: int
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    orthography_issues: list[dict[str, str]] = field(default_factory=list)
    consistency_issues: list[str] = field(default_factory=list)


def validate_athar_tiktok_script(
    script_json: dict[str, Any],
    *,
    strict: bool = True,
) -> ScriptValidationReport:
    """
    Validate a complete `athar_tiktok_ar` script against all Package 2 rules:
    1. Author/source name MUST NOT appear in `narration_text` (only in `metadata.author`)
    2. Provocative closing debate question (`outro_question` ending with `؟`) in final beat
    3. Strict Arabic word count between 65 and 85 words
    4. Orthographic typo audit (`وجبة`/`وجهة`, etc.) & card-vs-narration consistency
    """
    bp = get_blueprint("athar_tiktok_ar")
    scenes = script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else []
    errors: list[str] = []
    warnings: list[str] = []
    typo_issues: list[dict[str, str]] = []
    logic_issues: list[str] = []

    if not scenes:
        errors.append("Script contains no scenes.")

    # Rule 1: Author name banned in audio narration (allowed only in metadata.author)
    author_variants = _extract_author_candidates(script_json)
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        narr_clean = str(sc.get("narration") or sc.get("displayText") or "")
        narr_tashkeel = str(sc.get("narration_tashkeel") or sc.get("spokenText") or "")
        for av in author_variants:
            if _contains_author_normalized(narr_clean, av) or _contains_author_normalized(narr_tashkeel, av):
                errors.append(
                    f"{sid}: Author/source name {av!r} is strictly forbidden in audio narration_text (store only in metadata.author)."
                )

    # Rule 2: Provocative closing question ending with '؟'
    outro_q = str(
        script_json.get("outro_question")
        or (script_json.get("publish_kit") or {}).get("outro_question")
        or ""
    ).strip()
    last_narr = ""
    if scenes and isinstance(scenes[-1], dict):
        last_narr = str(scenes[-1].get("narration") or scenes[-1].get("displayText") or "").strip()

    if not outro_q:
        if last_narr.endswith("؟"):
            outro_q = last_narr
        else:
            errors.append("Missing provocative closing debate question (`outro_question`) ending with '؟'.")
    elif not outro_q.endswith("؟"):
        errors.append(f"Closing `outro_question` must end with Arabic question mark '؟', got {outro_q!r}.")
    if last_narr and not last_narr.endswith("؟"):
        errors.append("Final scene narration must end with the provocative closing debate question ('؟').")

    # Rule 3: Strict Arabic word budget (65-85 words)
    word_count = count_script_narration_words(script_json)
    if word_count < bp.target_word_count_min or word_count > bp.target_word_count_max:
        errors.append(
            f"athar_tiktok_ar Arabic word count must be {bp.target_word_count_min}-{bp.target_word_count_max} words, got {word_count}."
        )

    # Rule 4: Orthographic & Logical Consistency Audit
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        sid = str(sc.get("id") or f"Scene{idx + 1:02d}")
        fields_to_audit = [
            str(sc.get("narration") or sc.get("displayText") or ""),
            str(sc.get("hookHeadline") or ""),
            str(sc.get("secondaryText") or ""),
            str(sc.get("quoteText") or ""),
        ]
        for txt in fields_to_audit:
            found = audit_arabic_orthography(txt)
            for item in found:
                typo_issues.append({"scene_id": sid, **item})
                errors.append(f"{sid}: Orthography error ({item['matched']!r} -> {item['suggestion']!r}): {item['reason']}")

        sc_logic = audit_card_narration_consistency(sc)
        logic_issues.extend(sc_logic)
        errors.extend(sc_logic)

    report = ScriptValidationReport(
        passed=(len(errors) == 0),
        blueprint_id="athar_tiktok_ar",
        word_count=word_count,
        errors=errors,
        warnings=warnings,
        orthography_issues=typo_issues,
        consistency_issues=logic_issues,
    )
    if strict and not report.passed:
        raise ValueError("athar_tiktok_ar script validation failed:\n- " + "\n- ".join(errors))
    return report


def _reconcile_narration_tracks(display_text: str, spoken_text: str) -> tuple[str, str]:
    """Maintain clean caption displayText and diacritized spokenText without circular imports."""
    clean_disp = re.sub(r"\s+", " ", strip_diacritics(display_text)).strip()
    clean_spoken = re.sub(r"\s+", " ", str(spoken_text or "")).strip()
    if not clean_disp and clean_spoken:
        clean_disp = re.sub(r"\s+", " ", strip_diacritics(clean_spoken)).strip()
    if not clean_spoken and clean_disp:
        clean_spoken = clean_disp
    return clean_disp, clean_spoken


def apply_athar_tiktok_metadata_and_repairs(
    script_json: dict[str, Any],
    *,
    author_name: str = "",
    outro_question: str = "",
) -> dict[str, Any]:
    """
    Store author strictly inside `metadata.author`, strip any author mentions from
    narration tracks, repair known Arabic typo traps, and sync `outro_question`.
    """
    meta_block = script_json.get("metadata") if isinstance(script_json.get("metadata"), dict) else {}
    resolved_author = (
        author_name.strip()
        or str(meta_block.get("author") or "").strip()
        or str(script_json.get("author_ar") or "").strip()
        or str(script_json.get("author_en") or "").strip()
    )
    if resolved_author:
        meta_block["author"] = resolved_author
        script_json["metadata"] = meta_block

    author_variants = _extract_author_candidates(script_json)
    if resolved_author and resolved_author not in author_variants:
        author_variants.append(resolved_author)

    scenes = script_json.get("scenes") if isinstance(script_json.get("scenes"), list) else []
    for sc in scenes:
        if not isinstance(sc, dict):
            continue
        d_txt = str(sc.get("narration") or sc.get("displayText") or "")
        s_txt = str(sc.get("narration_tashkeel") or sc.get("spokenText") or d_txt)

        d_txt = repair_arabic_orthography(d_txt)
        s_txt = repair_arabic_orthography(s_txt)
        if author_variants:
            d_txt = strip_author_from_narration(d_txt, author_variants)
            s_txt = strip_author_from_narration(s_txt, author_variants)
        d_clean, s_clean = _reconcile_narration_tracks(d_txt, s_txt)
        sc["narration"] = d_clean
        sc["displayText"] = d_clean
        sc["narration_tashkeel"] = s_clean
        sc["spokenText"] = s_clean

    if outro_question.strip():
        q_clean = outro_question.strip()
        if not q_clean.endswith("؟"):
            q_clean = q_clean.rstrip("?.!") + "؟"
        script_json["outro_question"] = q_clean
    elif not script_json.get("outro_question") and scenes and isinstance(scenes[-1], dict):
        last_d = str(scenes[-1].get("displayText") or "").strip()
        if last_d.endswith("؟"):
            script_json["outro_question"] = last_d

    return script_json
