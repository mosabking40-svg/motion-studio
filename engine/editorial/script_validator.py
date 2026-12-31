"""Strict `athar_tiktok_ar` Script Enforcement, Orthographic Audit & Logic Consistency Guard.

Enforces:
1. Strict Author-Name Ban in Audio (`metadata.author` allowed; `narration_text` rejected/stripped)
2. Provocative Closing Debate Question in Final 3 Seconds (`outro_question` ending with `؟`)
3. Arabic Word Budget (`55-105` accepted hard range for `athar_tiktok_ar`; `70-90` recommended prompt target)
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

_PROTECTED_NEGATION_WORDS_AR: frozenset[str] = frozenset(
    {"لا", "لم", "لن", "ليس", "ليست", "ما", "غير", "بلا", "دون", "بدون", "إلا", "الا"}
)
_NEGATION_MARKERS_AR: frozenset[str] = frozenset(
    {"لا", "لم", "لن", "ليس", "ليست", "ليسوا", "غير", "ممنوع", "ابدا", "أبداً", "مستحيل"}
)

_CONTRAST_MARKERS_AR: frozenset[str] = frozenset(
    {"لكن", "لكنه", "لكنها", "لكنهم", "لكنا", "ولكن", "ولكنه", "ولكنها", "ولكنهم", "بل"}
)

_CONTRAST_PHRASES_AR: tuple[str, ...] = (
    "الا ان",
    "غير ان",
    "على العكس",
    "رغم ذلك",
    "مع ذلك",
)

_QUALIFIED_NEGATION_MARKERS_AR: frozenset[str] = frozenset(
    {
        "بحذافيره", "بحذافيرها", "حرفيا", "تماما", "كليا", "بالكامل",
        "دائما", "مطلقا", "وحدها", "وحده", "وحدهما", "وحدهم", "فقط",
        "مجرد",
    }
)

_QUALIFIED_NEGATION_PHRASES_AR: tuple[str, ...] = (
    "ليس فقط",
    "ليست فقط",
    "ليس مجرد",
    "ليست مجرد",
    "ليس بالضروره",
    "ليست بالضروره",
    "لا يعني فقط",
    "ليس دائما",
    "ليست دائما",
)

_OPPOSITE_POLARITY_PAIRS: tuple[tuple[frozenset[str], frozenset[str]], ...] = (
    (frozenset({"يزيد", "تزيد", "يرفع", "ترفع", "يضاعف", "تضاعف"}), frozenset({"ينقص", "تنقص", "يقلل", "تقلل", "يخفض", "تخفض"})),
    (frozenset({"يربح", "تربح", "ينجح", "تنجح", "مكسب", "فوز"}), frozenset({"يخسر", "تخسر", "يفشل", "تفشل", "خسارة", "انهيار"})),
    (frozenset({"اقوى", "أقوى", "افضل", "أفضل", "اعلى", "أعلى"}), frozenset({"اضعف", "أضعف", "اسوأ", "أسوأ", "اقل", "أقل"})),
    (frozenset({"حقيقة", "صحيح", "مؤكد", "ثابت"}), frozenset({"وهم", "خرافة", "خطأ", "كذب", "مزيف"})),
)

_AR_NUMBER_WORDS: dict[str, int] = {
    "صفر": 0,
    "واحد": 1, "واحدة": 1, "واحده": 1, "احد": 1, "احدى": 1, "احدي": 1,
    "اثنان": 2, "اثنين": 2, "ثنتين": 2, "اثنا": 2, "اثني": 2,
    "ثلاث": 3, "ثلاثة": 3, "ثلاثه": 3,
    "اربع": 4, "أربع": 4, "اربعة": 4, "أربعة": 4, "اربعه": 4,
    "خمس": 5, "خمسة": 5, "خمسه": 5,
    "ست": 6, "ستة": 6, "سته": 6,
    "سبع": 7, "سبعة": 7, "سبعه": 7,
    "ثمان": 8, "ثماني": 8, "ثمانية": 8, "ثمانيه": 8,
    "تسع": 9, "تسعة": 9, "تسعه": 9,
    "عشر": 10, "عشرة": 10, "عشره": 10,
    "عشرين": 20, "عشرون": 20,
    "ثلاثين": 30, "ثلاثون": 30,
    "اربعين": 40, "أربعين": 40, "اربعون": 40, "أربعون": 40,
    "خمسين": 50, "خمسون": 50,
    "ستين": 60, "ستون": 60,
    "سبعين": 70, "سبعون": 70,
    "ثمانين": 80, "ثمانون": 80,
    "تسعين": 90, "تسعون": 90,
    "مئة": 100, "مئه": 100, "مائة": 100, "مائه": 100,
    "مئتين": 200, "مئتان": 200,
    "الف": 1000, "ألف": 1000,
}

# Unambiguous normalized Arabic dual-count nouns representing quantity 2 (المثنى)
_AR_DUAL_TWO_WORDS: frozenset[str] = frozenset(
    {
        "مجموعتين", "مجموعتان",
        "فريقين", "فريقان",
        "معسكرين", "معسكران",
        "قسمين", "قسمان",
        "مرحلتين", "مرحلتان",
        "خطوتين", "خطوتان",
        "جهتين", "جهتان",
        "جانبين", "جانبان",
        "طرفين", "طرفان",
        "شخصين", "شخصان",
        "نصفين", "نصفان",
        "ساعتين", "ساعتان",
        "يومين", "يومان",
        "عامين", "عامان",
        "سنتين", "سنتان",
        "شهرين", "شهران",
        "اسبوعين", "اسبوعان",
        "ثانيتين", "ثانيتان",
        "دقيقتين", "دقيقتان",
        "مرتين", "مرتان",
        "جزئين", "جزأين", "جزءان",
        "نقطتين", "نقطتان",
        "حالتين", "حالتان",
        "كلمتين", "كلمتان",
    }
)

_STRUCTURAL_INDEX_LABEL_RE = re.compile(
    r"(?:^|\s)(?:الخطوة|الخطوه|المرحلة|المرحله|الجزء|القسم|المستوى|الفصل|البند|النقطة|النقطه|القانون|القاعدة|القاعده|Step|Phase|Part|Law)\s+(?:رقم\s+)?\d{1,2}\b",
    re.IGNORECASE,
)
_LEADING_LIST_INDEX_RE = re.compile(r"^\s*(?:#\s*)?\d{1,2}\s*[\.\)\-:]\s*")
_CARD_TEXT_KEYS: tuple[str, ...] = (
    "hookHeadline",
    "secondaryText",
    "headline",
    "cardHeadline",
    "bookTitle",
    "bookSubtitle",
    "quoteText",
    "margin_note",
)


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


def _is_contextual_year(num: float) -> bool:
    """Return True when a number is a 4-digit historical/study year (e.g. 1634, 1995, 1999)."""
    return float(num).is_integer() and 1500 <= int(num) <= 2035


def _partition_numbers(nums: set[float]) -> tuple[set[float], set[float]]:
    """Split numeric values into (contextual_years, non_year_scalars)."""
    years = {n for n in nums if _is_contextual_year(n)}
    scalars = {n for n in nums if not _is_contextual_year(n)}
    return years, scalars


def _strip_arabic_guillemets_and_quotes(text: str | None) -> str:
    """Strip Arabic/Latin guillemets and decorative quotes before polarity matching."""
    return re.sub(r"[«»“”„‟‘’\"'`—–]", " ", str(text or ""))


def _strip_trailing_attribution_suffix(text: str, author_candidates: Sequence[str] = ()) -> str:
    """Remove known author attribution suffixes from card quotes (e.g. '... دانيال كانمان»')."""
    cleaned = _strip_arabic_guillemets_and_quotes(text).strip()
    if not cleaned:
        return ""
    for raw_author in author_candidates:
        av = strip_diacritics(str(raw_author or "")).strip()
        if len(normalize_arabic_for_match(av)) < 3:
            continue
        pat = _build_diacritic_insensitive_pattern(av)
        cleaned = pat.sub(" ", cleaned)
    # Strip trailing standalone em-dash/hyphen attribution markers like "— اسم الكاتب"
    cleaned = re.sub(r"\s*[—–\-]\s*$", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _normalize_polarity_content_token(tok: str) -> str:
    """Lightweight proclitic strip so e.g. 'لكسر' matches 'كسر' and 'واستعادة' matches 'استعادة'."""
    t = str(tok or "").strip()
    if len(t) >= 5 and t.startswith(("وال", "فال", "بال", "كال", "لل")):
        return t[3:] if not t.startswith("لل") else "ال" + t[2:]
    if len(t) >= 4 and t[0] in ("و", "ف", "ب", "ل", "ك") and t not in _NEGATION_MARKERS_AR:
        return t[1:]
    return t


def _has_contrast_or_qualification(text: str) -> tuple[bool, bool]:
    """Return `(has_contrast_clause, has_qualified_negation)` for normalized Arabic text.

    Recognizes contrast/nuance idioms such as `لا ... بحذافيره، لكنه ...`, `ليس فقط ... بل ...`,
    `حرفياً`, `إلا أن`, etc., so rhetorical qualification is not misclassified as a polarity conflict.
    """
    norm = normalize_arabic_for_match(_strip_arabic_guillemets_and_quotes(text))
    if not norm:
        return False, False
    tokens = set(norm.split())
    has_contrast = bool(tokens & _CONTRAST_MARKERS_AR) or any(
        ph in norm for ph in _CONTRAST_PHRASES_AR
    )
    has_qual = bool(tokens & _QUALIFIED_NEGATION_MARKERS_AR) or any(
        ph in norm for ph in _QUALIFIED_NEGATION_PHRASES_AR
    )
    return has_contrast, has_qual


def _extract_polarity_tokens(text: str, author_candidates: Sequence[str] = ()) -> tuple[set[str], set[str], bool]:
    """Return `(raw_tokens, content_tokens, has_negation)` normalized for polarity comparison."""
    cleaned = _strip_trailing_attribution_suffix(text, author_candidates)
    norm = normalize_arabic_for_match(cleaned)
    raw_tokens = set(norm.split())
    has_neg = bool(raw_tokens & _NEGATION_MARKERS_AR)
    content_tokens: set[str] = set()
    for t in raw_tokens:
        if len(t) < 3 or t in _STOP_WORDS_AR or t in _NEGATION_MARKERS_AR:
            continue
        content_tokens.add(_normalize_polarity_content_token(t))
    return raw_tokens, content_tokens, has_neg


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


_PROPER_NAME_BEFORE_ALA_RE = re.compile(
    r"(?:^|\s)(?:ابن|بن|أبو|ابو|أبي|ابي|الدكتور|د\.|الأستاذ|استاذ|الشيخ|الإمام|الامام|"
    r"الملك|الأمير|الامير|السلطان|القاضي|الكاتب|الباحث|السيد|يدعى|يُدعى|اسمه|"
    r"محمد|أحمد|احمد|حسين|حسن|طارق|عمر|خالد|سعيد|صلاح)\s+$"
)
_PROPER_NAME_AFTER_ALA_RE = re.compile(
    r"^\s+(?:بن|باشا|أفندي|افندي|عزت|كلاي|آل)(?=\s|[،.؟!:؛]|$)"
)


def normalize_arabic_ala_preposition(text: str) -> str:
    """
    Normalize common Egyptian/typo spelling `علي` (preposition) -> `على` cleanly,
    without altering proper names (e.g., `عليّ`, `علي بن`, `الإمام علي`, `محمد علي`).
    """
    if not text or "علي" not in text:
        return text

    def _replace(m: re.Match[str]) -> str:
        word = m.group(0)
        if "\u0651" in word:
            return word
        before = text[: m.start()]
        after = text[m.end() :]
        if _PROPER_NAME_BEFORE_ALA_RE.search(before) or _PROPER_NAME_AFTER_ALA_RE.search(after):
            return word
        diac_suffix = word[len("علي") :]
        return "على" + diac_suffix

    return re.sub(r"(?<![\u0621-\u064A])ع[\u064B-\u065F]*ل[\u064B-\u065F]*ي[\u064B-\u065F]*(?![\u0621-\u064A])", _replace, text)


def audit_arabic_orthography(text: str) -> list[dict[str, str]]:
    """Detect Arabic spelling & contextual word-confusion traps (e.g., `وجبة` vs `وجهة`, `علي` vs `على`)."""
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
    if normalize_arabic_ala_preposition(cleaned) != cleaned:
        findings.append(
            {
                "matched": "علي",
                "suggestion": "على",
                "reason": "Mistyped preposition 'علي' instead of 'على'",
            }
        )
    return findings


def normalize_arabic_question_punctuation(text: str) -> str:
    """Convert Latin `?` in Arabic copy/captions cleanly into Arabic question mark `؟`."""
    raw = str(text or "")
    if not raw or "?" not in raw:
        return raw
    if _ARABIC_LETTER_RE.search(raw):
        return re.sub(r"\?+", "؟", raw)
    return raw


_INTERROGATIVE_STARTS_AR: tuple[str, ...] = (
    "متى",
    "هل",
    "كيف",
    "لماذا",
    "اين",
    "ماذا",
    "كم",
    "اي",
    "من",
    "ما",
)

_CLAUSE_SPLIT_RE = re.compile(r"[.،؛!؟?\n—–]+")


def _split_arabic_clauses(text: str) -> list[str]:
    """Split Arabic narration into distinct grammatical clauses for scoped polarity audits."""
    return [part.strip() for part in _CLAUSE_SPLIT_RE.split(str(text or "")) if part.strip()]


def _is_arabic_question(text: str) -> bool:
    """Return True when card text is an interrogative prompt/question."""
    stripped = str(text or "").strip()
    if not stripped:
        return False
    if "؟" in stripped or "?" in stripped:
        return True
    norm = normalize_arabic_for_match(stripped)
    first_tok = norm.split()[0] if norm.split() else ""
    return first_tok in _INTERROGATIVE_STARTS_AR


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
    # Fix common hamza/alif insertion typos (e.g. تاتخذه -> تتخذه, تأتخذه -> تتخذه, ياتخذ -> يتخذ)
    repaired = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ت{diac_opt}[اأإآ]{diac_opt}ت{diac_opt}خ{diac_opt}ذ({diac_opt}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2تتخذ\3",
        repaired,
    )
    repaired = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ي{diac_opt}[اأإآ]{diac_opt}ت{diac_opt}خ{diac_opt}ذ({diac_opt}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2يتخذ\3",
        repaired,
    )
    repaired = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ن{diac_opt}[اأإآ]{diac_opt}ت{diac_opt}خ{diac_opt}ذ({diac_opt}(?:ه|ها|هم|هما|هن|ك|كم|نا)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2نتخذ\3",
        repaired,
    )
    repaired = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ا{diac_opt}[اأإآ]{diac_opt}ت{diac_opt}خ{diac_opt}ذ({diac_opt}(?:ه|ها|هم)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2أتخذ\3",
        repaired,
    )
    repaired = normalize_arabic_ala_preposition(repaired)
    return repaired


def _strip_ar_proclitic_for_dual(tok: str) -> str:
    """Strip common single/double Arabic prefixes (و/ف/ب/ك/ل/ال) for dual-noun matching."""
    for pref in ("وال", "فال", "بال", "كال", "لل", "ال", "و", "ف", "ب", "ك", "ل"):
        if tok.startswith(pref) and len(tok) - len(pref) >= 4:
            return tok[len(pref):]
    return tok


def _extract_numbers_from_text(text: str, *, include_dual: bool = True) -> set[float]:
    """Extract numeric values from digits (preserving decimals like `21.0%`), compound Arabic number words, and dual count nouns."""
    digit_src = strip_diacritics(text).translate(_ARABIC_INDIC_TRANS)
    nums: set[float] = set()
    for m in re.finditer(r"(?<![\w.])(\d+(?:\.\d+)?)\s*%?(?!\w)", digit_src):
        try:
            nums.add(float(m.group(1)))
        except ValueError:
            continue

    norm = normalize_arabic_for_match(text)
    tokens = norm.split()
    i = 0
    while i < len(tokens):
        raw_tok = tokens[i]
        tok = raw_tok.lstrip("و")
        val = _AR_NUMBER_WORDS.get(tok)
        if val is not None:
            # Handle compound like "خمسة وسبعين" -> 5 + 70 = 75, or "اثنا عشر" -> 12
            if i + 1 < len(tokens):
                nxt_raw = tokens[i + 1]
                nxt_val = _AR_NUMBER_WORDS.get(nxt_raw.lstrip("و"))
                if not nxt_raw.startswith("و") and 1 <= val <= 9 and nxt_val == 10:
                    nums.add(float(val + 10))
                    i += 2
                    continue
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
        elif include_dual:
            stem = _strip_ar_proclitic_for_dual(raw_tok)
            if raw_tok in _AR_DUAL_TWO_WORDS or stem in _AR_DUAL_TWO_WORDS:
                nums.add(2.0)
        i += 1
    return nums


def _strip_benign_structural_markers(text: str, *, is_list_item: bool = False) -> str:
    """Remove benign step/phase/list index markers before numeric consistency auditing."""
    cleaned = str(text or "").strip()
    if is_list_item:
        cleaned = _LEADING_LIST_INDEX_RE.sub("", cleaned)
    cleaned = _STRUCTURAL_INDEX_LABEL_RE.sub(" ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _collect_scene_card_texts(
    scene: dict[str, Any],
    *,
    strip_structural_indices: bool = False,
) -> tuple[list[str], list[float]]:
    texts: list[str] = []
    explicit_card_nums: list[float] = []
    for k in _CARD_TEXT_KEYS:
        val = scene.get(k)
        if isinstance(val, str) and val.strip():
            cleaned = _strip_benign_structural_markers(val) if strip_structural_indices else val.strip()
            if cleaned:
                texts.append(cleaned)
    for list_k in ("steps", "dossier_items"):
        items = scene.get(list_k)
        if isinstance(items, list):
            for it in items:
                raw_it = str(it or "").strip()
                if raw_it:
                    cleaned = _strip_benign_structural_markers(raw_it, is_list_item=True) if strip_structural_indices else raw_it
                    if cleaned:
                        texts.append(cleaned)
    comp = scene.get("comparisonData")
    if isinstance(comp, dict):
        for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
            if isinstance(comp.get(ck), str) and comp[ck].strip():
                val_str = comp[ck].strip()
                cleaned = _strip_benign_structural_markers(val_str) if strip_structural_indices else val_str
                if cleaned:
                    texts.append(cleaned)
    stat = scene.get("statData")
    if isinstance(stat, dict):
        if stat.get("value") is not None:
            try:
                explicit_card_nums.append(float(stat["value"]))
            except (TypeError, ValueError):
                explicit_card_nums = explicit_card_nums
        for sk in ("unitLabel", "subtitle"):
            if isinstance(stat.get(sk), str) and stat[sk].strip():
                val_str = stat[sk].strip()
                cleaned = _strip_benign_structural_markers(val_str) if strip_structural_indices else val_str
                if cleaned:
                    texts.append(cleaned)
    return texts, explicit_card_nums


def _format_replacement_number(
    raw_token: str,
    replacement: float,
) -> str:
    """Format `replacement` preserving Arabic-Indic digits, decimals, and `%` / wrappers."""
    tok = str(raw_token or "")
    use_arabic_indic = bool(re.search(r"[\u0660-\u0669]", tok))
    m = re.search(r"([\d\u0660-\u0669]+(?:[\.,][\d\u0660-\u0669]+)?)", tok)
    if not m:
        return tok
    matched_num = m.group(1)
    if "." in matched_num or "," in matched_num:
        sep = "," if "," in matched_num else "."
        dec_len = len(matched_num.split(sep, 1)[1])
        formatted = f"{replacement:.{dec_len}f}".replace(".", sep)
    else:
        formatted = str(int(replacement)) if float(replacement).is_integer() else str(replacement)
    if use_arabic_indic:
        latin_to_ar = str.maketrans("0123456789%", "٠١٢٣٤٥٦٧٨٩٪")
        formatted = formatted.translate(latin_to_ar)
    return tok[: m.start(1)] + formatted + tok[m.end(1) :]


def _strip_conflicting_numbers_from_card_text(
    text: str,
    allowed_nums: set[float],
    *,
    fallback_narration: str = "",
    replacement_num: float | None = None,
    prefer_replace: bool = False,
) -> str:
    """Replace a stray single conflicting card digit with `replacement_num` (preserving formatting)
    when `prefer_replace` is enabled, otherwise strip unverified conflicting numbers from card copy."""
    raw = str(text or "").strip()
    if not raw:
        return raw

    out_tokens: list[str] = []
    raw_tokens = raw.split()
    i = 0
    while i < len(raw_tokens):
        tok = raw_tokens[i]
        digit_tok = strip_diacritics(tok).translate(_ARABIC_INDIC_TRANS).strip()
        digit_match = re.fullmatch(r"[\(\[]?(\d+(?:\.\d+)?)%?[\)\]]?", digit_tok)
        if digit_match:
            try:
                num_val = float(digit_match.group(1))
            except ValueError:
                num_val = None
            if num_val is not None and num_val not in allowed_nums:
                if prefer_replace and replacement_num is not None:
                    out_tokens.append(_format_replacement_number(tok, replacement_num))
                i += 1
                continue

        # Also strip conflicting Arabic number words (single or compound like "اثنين وعشرين")
        tok_nums = _extract_numbers_from_text(tok, include_dual=False)
        if tok_nums and not (tok_nums & allowed_nums):
            i += 1
            continue
        if i + 1 < len(raw_tokens):
            pair_nums = _extract_numbers_from_text(f"{tok} {raw_tokens[i + 1]}", include_dual=False)
            if pair_nums and not (pair_nums & allowed_nums):
                i += 2
                continue

        # Replace or strip inline digits embedded with punctuation inside a token if unverified
        if re.search(r"[\d\u0660-\u0669]", tok):
            sub_nums = _extract_numbers_from_text(tok, include_dual=False)
            if sub_nums and not (sub_nums & allowed_nums):
                if prefer_replace and replacement_num is not None and len(sub_nums) == 1:
                    out_tokens.append(_format_replacement_number(tok, replacement_num))
                    i += 1
                    continue
                cleaned_tok = re.sub(r"[\d\u0660-\u0669]+%?", "", tok).strip("-—:،.")
                if cleaned_tok:
                    out_tokens.append(cleaned_tok)
                i += 1
                continue

        out_tokens.append(tok)
        i += 1

    rebuilt = re.sub(r"\s+", " ", " ".join(out_tokens)).strip(" :-—،.")
    word_tokens = [w for w in rebuilt.split() if _ARABIC_LETTER_RE.search(w) or re.search(r"[A-Za-z0-9]", w)]
    if len(word_tokens) >= 2:
        if len(word_tokens) > 6:
            return " ".join(word_tokens[:6])
        return rebuilt

    # Fallback: build concise 3-5 word card phrase directly from narration (never modifying narration)
    narr_clean = strip_diacritics(fallback_narration)
    narr_words = [
        re.sub(r"""[.,،؛:!؟"'«»()\-—–…]+$""", "", w).strip()
        for w in narr_clean.split()
    ]
    narr_words = [w for w in narr_words if w and (_ARABIC_LETTER_RE.search(w) or re.search(r"[A-Za-z0-9]", w))]
    if narr_words:
        return " ".join(narr_words[: min(5, len(narr_words))])
    return rebuilt


def _resolve_primary_narration_stat(
    explicit_narr_nums: set[float],
    all_narr_nums: set[float],
) -> float | None:
    """Return an unambiguous primary numeric value from narration when available."""
    if len(explicit_narr_nums) == 1:
        return next(iter(explicit_narr_nums))
    non_year = [n for n in sorted(explicit_narr_nums) if n < 1000]
    if len(non_year) == 1:
        return non_year[0]
    if len(all_narr_nums) == 1:
        return next(iter(all_narr_nums))
    return None


def repair_card_narration_numeric_mismatch(scene: dict[str, Any]) -> bool:
    """
    Deterministically reconcile card-vs-narration numeric mismatches on a single scene
    by replacing stray single conflicting numbers with the authoritative narration number
    (preserving formatting when narration contains explicit digits) or aligning `statData.value`
    / stripping unverified conflicting numeric tokens from card copy. NEVER alters `narration_text`
    or any narration track. Returns True if any card field was modified.
    """
    narration = str(scene.get("narration_text") or scene.get("narration") or scene.get("displayText") or "").strip()
    if not narration:
        return False

    card_texts, explicit_stat_nums = _collect_scene_card_texts(scene, strip_structural_indices=True)
    if not card_texts and not explicit_stat_nums:
        return False

    explicit_narr_nums = _extract_numbers_from_text(narration, include_dual=False)
    narr_nums = _extract_numbers_from_text(narration, include_dual=True)
    card_nums = set(explicit_stat_nums) | _extract_numbers_from_text(" ".join(card_texts), include_dual=False)
    card_years, card_scalars = _partition_numbers(card_nums)
    narr_years, narr_scalars = _partition_numbers(narr_nums)
    _, explicit_narr_scalars = _partition_numbers(explicit_narr_nums)

    has_year_conflict = bool(card_years and narr_years and not (card_years & narr_years))
    has_scalar_conflict = bool(card_scalars and narr_scalars and not (card_scalars & narr_scalars))
    if not (has_year_conflict or has_scalar_conflict):
        return False

    allowed_nums: set[float] = set()
    if has_year_conflict:
        allowed_nums |= narr_years
    else:
        allowed_nums |= card_years
    if has_scalar_conflict:
        allowed_nums |= narr_scalars
    else:
        allowed_nums |= card_scalars

    changed = False
    primary_num = _resolve_primary_narration_stat(explicit_narr_scalars, narr_scalars)
    narr_has_digits = bool(re.search(r"[\d\u0660-\u0669]", narration))
    replace_scalar_in_text = (
        has_scalar_conflict
        and len(card_scalars) == 1
        and primary_num is not None
        and narr_has_digits
    )
    replace_year_in_text = (
        has_year_conflict
        and len(card_years) == 1
        and len(narr_years) == 1
        and narr_has_digits
    )
    text_replacement_num: float | None = None
    if replace_scalar_in_text and not has_year_conflict:
        text_replacement_num = primary_num
    elif replace_year_in_text and not has_scalar_conflict:
        text_replacement_num = next(iter(narr_years))
    prefer_replace_text = text_replacement_num is not None

    stat = scene.get("statData")
    if isinstance(stat, dict):
        if stat.get("value") is not None:
            try:
                cur_val = float(stat["value"])
            except (TypeError, ValueError):
                cur_val = None
            val_conflicts = (
                cur_val is not None
                and cur_val not in allowed_nums
                and (
                    (_is_contextual_year(cur_val) and has_year_conflict)
                    or (not _is_contextual_year(cur_val) and has_scalar_conflict)
                )
            )
            if val_conflicts:
                if _is_contextual_year(cur_val) and narr_years:
                    y_val = sorted(narr_years)[0]
                    stat["value"] = int(y_val)
                elif primary_num is not None:
                    stat["value"] = int(primary_num) if primary_num.is_integer() else primary_num
                else:
                    stat.pop("value", None)
                changed = True
        for sk in ("unitLabel", "subtitle"):
            s_val = stat.get(sk)
            if isinstance(s_val, str) and s_val.strip():
                s_nums = _extract_numbers_from_text(_strip_benign_structural_markers(s_val), include_dual=False)
                if s_nums and not (s_nums & allowed_nums):
                    repaired_s = _strip_conflicting_numbers_from_card_text(
                        s_val,
                        allowed_nums,
                        fallback_narration=narration if sk == "subtitle" else "",
                        replacement_num=text_replacement_num,
                        prefer_replace=prefer_replace_text,
                    )
                    if repaired_s != s_val:
                        stat[sk] = repaired_s
                        changed = True

    for k in _CARD_TEXT_KEYS:
        val = scene.get(k)
        if not isinstance(val, str) or not val.strip():
            continue
        f_nums = _extract_numbers_from_text(_strip_benign_structural_markers(val), include_dual=False)
        if f_nums and not (f_nums & allowed_nums):
            repaired = _strip_conflicting_numbers_from_card_text(
                val,
                allowed_nums,
                fallback_narration=narration,
                replacement_num=text_replacement_num,
                prefer_replace=prefer_replace_text,
            )
            if repaired != val:
                scene[k] = repaired
                changed = True

    for list_k in ("steps", "dossier_items"):
        items = scene.get(list_k)
        if not isinstance(items, list):
            continue
        new_items: list[Any] = []
        list_changed = False
        for it in items:
            raw_it = str(it or "").strip()
            if not raw_it:
                new_items.append(it)
                continue
            it_nums = _extract_numbers_from_text(
                _strip_benign_structural_markers(raw_it, is_list_item=True),
                include_dual=False,
            )
            if it_nums and not (it_nums & allowed_nums):
                prefix_m = _LEADING_LIST_INDEX_RE.match(raw_it)
                prefix = prefix_m.group(0) if prefix_m else ""
                body = raw_it[len(prefix):] if prefix else raw_it
                repaired_body = _strip_conflicting_numbers_from_card_text(
                    body,
                    allowed_nums,
                    fallback_narration=narration,
                    replacement_num=text_replacement_num,
                    prefer_replace=prefer_replace_text,
                )
                repaired_it = f"{prefix}{repaired_body}".strip()
                new_items.append(repaired_it)
                if repaired_it != raw_it:
                    list_changed = True
            else:
                new_items.append(it)
        if list_changed:
            scene[list_k] = new_items
            changed = True

    comp = scene.get("comparisonData")
    if isinstance(comp, dict):
        for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
            c_val = comp.get(ck)
            if not isinstance(c_val, str) or not c_val.strip():
                continue
            c_nums = _extract_numbers_from_text(_strip_benign_structural_markers(c_val), include_dual=False)
            if c_nums and not (c_nums & allowed_nums):
                repaired_c = _strip_conflicting_numbers_from_card_text(
                    c_val,
                    allowed_nums,
                    fallback_narration=narration,
                    replacement_num=text_replacement_num,
                    prefer_replace=prefer_replace_text,
                )
                if repaired_c != c_val:
                    comp[ck] = repaired_c
                    changed = True

    return changed


def _restore_stripped_negation_from_narration(
    card_text: str,
    narration: str,
    *,
    author_candidates: Sequence[str] = (),
) -> str | None:
    """Restore negation particles dropped from a card snippet derived from narration.

    ONLY fires when the card text omits negation (`c_has_neg == False`) while its content
    tokens match a negated narration clause (`cl_has_neg == True`), e.g.:
      card:      'واشطب كل يصنع'
      narration: 'واشطب كل ما لا يصنع فرقا حقيقيا في حياتك.'
      restored:  'واشطب كل ما لا يصنع'
    Genuine opposite-polarity cards that *add* negation not present in narration are left
    untouched so higher-level repair/retry can handle them.
    """
    raw_card = str(card_text or "").strip()
    if not raw_card or _is_arabic_question(raw_card):
        return None
    prefix_match = _LEADING_LIST_INDEX_RE.match(raw_card)
    idx_prefix = prefix_match.group(0) if prefix_match else ""
    body_card = raw_card[len(idx_prefix):].strip() if idx_prefix else raw_card
    if not body_card:
        return None

    c_raw_tokens, c_content, c_has_neg = _extract_polarity_tokens(body_card, author_candidates)
    if c_has_neg or not c_content or (c_raw_tokens & _PROTECTED_NEGATION_WORDS_AR):
        return None
    card_norm_seq = [
        _normalize_polarity_content_token(t)
        for t in normalize_arabic_for_match(body_card).split()
        if t and t not in _STOP_WORDS_AR and t not in _PROTECTED_NEGATION_WORDS_AR and len(t) >= 3
    ]
    if len(card_norm_seq) < 2:
        return None

    clauses = _split_arabic_clauses(narration) or [narration]
    for cl in clauses:
        cl_raw_tokens, cl_content, cl_has_neg = _extract_polarity_tokens(cl, author_candidates)
        if not cl_has_neg or not cl_content:
            continue
        if not (c_content & cl_content):
            continue
        shared_ratio = len(c_content & cl_content) / float(max(1, len(c_content)))
        if shared_ratio < 0.85:
            continue

        raw_cl_tokens = [tok for tok in strip_diacritics(cl).split() if tok.strip()]
        norm_cl_tokens = [normalize_arabic_for_match(tok) for tok in raw_cl_tokens]
        content_cl_tokens = [_normalize_polarity_content_token(nt) for nt in norm_cl_tokens]
        matched_positions = [
            pos
            for pos, ct in enumerate(content_cl_tokens)
            if ct in c_content
        ]
        if len(matched_positions) < 2:
            continue
        start_pos = matched_positions[0]
        end_pos = matched_positions[-1]
        # Pull in a matching leading word (e.g. 'كل') or negation particle just before start_pos
        card_norm_tokens = set(normalize_arabic_for_match(body_card).split())
        while start_pos > 0 and (
            norm_cl_tokens[start_pos - 1] in card_norm_tokens
            or norm_cl_tokens[start_pos - 1] in _PROTECTED_NEGATION_WORDS_AR
        ):
            start_pos -= 1
        span_norms = set(norm_cl_tokens[start_pos : end_pos + 1])
        if not (span_norms & _NEGATION_MARKERS_AR):
            continue
        rebuilt = " ".join(raw_cl_tokens[start_pos : end_pos + 1]).strip(" ،.؛:!؟\"'«»()—–")
        if rebuilt and rebuilt != body_card:
            return f"{idx_prefix}{rebuilt}" if idx_prefix else rebuilt
    return None


def repair_card_narration_polarity_mismatch(
    scene: dict[str, Any],
    *,
    author_candidates: Sequence[str] = (),
) -> bool:
    """Deterministically re-sync card/list snippets that lost Arabic negation particles."""
    narration = str(scene.get("narration_text") or scene.get("narration") or scene.get("displayText") or "").strip()
    if not narration:
        return False
    initial_errs = audit_card_narration_consistency(scene, author_candidates=author_candidates)
    if not any("Polarity contradiction" in err for err in initial_errs):
        return False

    resolved_authors = list(author_candidates)
    for key in ("authorName", "author", "source_author"):
        v = str(scene.get(key) or "").strip()
        if v and v not in resolved_authors:
            resolved_authors.append(v)

    changed = False
    for k in _CARD_TEXT_KEYS:
        val = scene.get(k)
        if isinstance(val, str) and val.strip():
            restored = _restore_stripped_negation_from_narration(
                val,
                narration,
                author_candidates=resolved_authors,
            )
            if restored and restored != val:
                scene[k] = restored
                changed = True

    for list_k in ("steps", "dossier_items"):
        items = scene.get(list_k)
        if isinstance(items, list):
            new_items: list[Any] = []
            list_changed = False
            for it in items:
                if isinstance(it, str) and it.strip():
                    restored = _restore_stripped_negation_from_narration(
                        it,
                        narration,
                        author_candidates=resolved_authors,
                    )
                    if restored and restored != it:
                        new_items.append(restored)
                        list_changed = True
                        continue
                new_items.append(it)
            if list_changed:
                scene[list_k] = new_items
                changed = True

    comp = scene.get("comparisonData")
    if isinstance(comp, dict):
        for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
            val = comp.get(ck)
            if isinstance(val, str) and val.strip():
                restored = _restore_stripped_negation_from_narration(
                    val,
                    narration,
                    author_candidates=resolved_authors,
                )
                if restored and restored != val:
                    comp[ck] = restored
                    changed = True

    return changed


def audit_card_narration_consistency(
    scene: dict[str, Any],
    *,
    author_candidates: Sequence[str] = (),
) -> list[str]:
    """
    Detect logical/semantic contradictions between on-screen card text and the scene's
    spoken `narration_text` (numeric mismatches & clause-scoped opposite-polarity conflicts).
    Normalizes Arabic guillemets, attribution suffixes, diacritics, and stop-words (`هو/هي`).
    Cards with high lexical overlap (>= 0.55) and matching negation presence never trigger
    false-positive polarity contradictions.
    """
    narration = str(scene.get("narration_text") or scene.get("narration") or scene.get("displayText") or "").strip()
    if not narration:
        return []
    card_texts_for_nums, explicit_stat_nums = _collect_scene_card_texts(
        scene,
        strip_structural_indices=True,
    )
    card_texts, _ = _collect_scene_card_texts(scene, strip_structural_indices=False)
    if not card_texts and not explicit_stat_nums:
        return []

    sid = str(scene.get("id") or "Scene")
    errors: list[str] = []
    narr_nums = _extract_numbers_from_text(narration, include_dual=True)
    card_joined = " ".join(card_texts_for_nums)
    card_nums = set(explicit_stat_nums) | _extract_numbers_from_text(card_joined, include_dual=False)
    card_years, card_scalars = _partition_numbers(card_nums)
    narr_years, narr_scalars = _partition_numbers(narr_nums)

    # 1. Contextual-year aware numeric audit:
    # A 4-digit historical/study year on an archival card (e.g. 1995, 1999) does NOT contradict
    # non-year counts/scalars in narration (e.g. "3 days"); flag only comparable metric or year conflicts.
    if card_years and narr_years and not (card_years & narr_years):
        errors.append(
            f"{sid}: Card year(s) {sorted(card_years)} contradict narration year(s) {sorted(narr_years)}."
        )
    if card_scalars and narr_scalars and not (card_scalars & narr_scalars):
        errors.append(
            f"{sid}: Card numeric value(s) {sorted(card_scalars)} contradict narration numeric value(s) {sorted(narr_scalars)}."
        )

    # 2. Normalized & clause-scoped polarity / negation audit
    resolved_authors = list(author_candidates)
    for key in ("authorName", "author", "source_author"):
        v = str(scene.get(key) or "").strip()
        if v and v not in resolved_authors:
            resolved_authors.append(v)

    narr_tokens_all, narr_content_all, narr_has_neg = _extract_polarity_tokens(narration)
    narr_has_contrast, narr_has_qual = _has_contrast_or_qualification(narration)
    narr_norm = normalize_arabic_for_match(_strip_arabic_guillemets_and_quotes(narration))
    clauses = _split_arabic_clauses(narration) or [narration]
    clause_records: list[tuple[str, set[str], set[str], bool, bool, bool]] = []
    for cl in clauses:
        cl_norm = normalize_arabic_for_match(_strip_arabic_guillemets_and_quotes(cl))
        cl_tokens, cl_content, cl_has_neg = _extract_polarity_tokens(cl)
        cl_has_contrast, cl_has_qual = _has_contrast_or_qualification(cl)
        if cl_tokens:
            clause_records.append((cl_norm, cl_tokens, cl_content, cl_has_neg, cl_has_contrast, cl_has_qual))

    if not clause_records:
        return errors

    def _has_antonym_conflict(tokens_a: set[str], tokens_b: set[str]) -> bool:
        for pos_set, neg_set in _OPPOSITE_POLARITY_PAIRS:
            if (bool(tokens_a & pos_set) and bool(tokens_b & neg_set)) or (
                bool(tokens_a & neg_set) and bool(tokens_b & pos_set)
            ):
                return True
        return False

    for c_txt in card_texts:
        # Questions (e.g. Scene08 closing debate prompts) or verbatim/near-verbatim substrings of narration
        # are never contradictory statements against earlier separate clauses.
        if _is_arabic_question(c_txt):
            continue
        c_cleaned = _strip_trailing_attribution_suffix(c_txt, resolved_authors)
        c_norm = normalize_arabic_for_match(c_cleaned)
        if not c_norm:
            continue
        if c_norm in narr_norm:
            continue

        c_tokens, c_content, c_has_neg = _extract_polarity_tokens(c_txt, resolved_authors)
        c_has_contrast, c_has_qual = _has_contrast_or_qualification(c_cleaned)
        if not c_content:
            continue

        # Whole-card vs whole-narration alignment safeguard (fixes multi-clause quotes like Scene20):
        # If card and narration share high lexical overlap (>= 0.55) AND matching negation presence
        # (both contain negation or neither does), NEVER flag a polarity contradiction.
        shared_whole = c_content & narr_content_all
        whole_overlap = len(shared_whole) / float(max(1, min(len(c_content), len(narr_content_all))))
        if whole_overlap >= 0.55 and c_has_neg == narr_has_neg:
            if _has_antonym_conflict(c_tokens, narr_tokens_all):
                errors.append(
                    f"{sid}: Semantic antonym contradiction between card ({c_txt!r}) and narration ({narration!r})."
                )
            continue

        # Arabic qualified-negation + contrast idiom safeguard (fixes Scene18):
        # e.g. Narration: "التاريخ لا يعيد نفسه بحذافيره، لكنه يطبع نفس الطمع..."
        #      Card:      "التاريخ يعيد نفسه، لكن بطمع جديد ولباس مختلف."
        # When narration or card uses qualified negation (`بحذافيره`, `حرفياً`, `ليس فقط`, ...)
        # paired with a contrast clause (`لكن`/`لكنه`/`لكنها`/`بل`/`إلا أن`), treat it as
        # rhetorical nuance rather than a polarity contradiction.
        if (narr_has_contrast and narr_has_qual) or (c_has_contrast and c_has_qual):
            continue
        if (narr_has_contrast and c_has_contrast) and (narr_has_neg != c_has_neg):
            continue

        # If the card itself has multiple clauses, evaluate clause-by-clause rather than pitting
        # a multi-clause card (which contains negation from clause 1) against only clause 2.
        card_clauses = _split_arabic_clauses(c_cleaned)
        units_to_check = card_clauses if len(card_clauses) > 1 else [c_cleaned]

        for unit_txt in units_to_check:
            u_tokens, u_content, u_has_neg = _extract_polarity_tokens(unit_txt, resolved_authors)
            if not u_content:
                continue

            # Select the best-matching clause in narration for scoped polarity comparison
            best_clause = None
            best_score = -1.0
            best_shared_count = 0
            best_overlap = 0.0
            for _cl_norm, cl_tokens, cl_content, cl_has_neg, _cl_contrast, cl_qual in clause_records:
                if not cl_content:
                    continue
                shared = u_content & cl_content
                overlap_ratio = len(shared) / float(min(len(u_content), len(cl_content)))
                if overlap_ratio >= 0.55 and u_has_neg == cl_has_neg and (len(shared) >= 2 or len(u_content) <= 3):
                    if not _has_antonym_conflict(u_tokens, cl_tokens):
                        best_clause = None
                        best_score = 999.0
                        break
                if len(shared) >= 2 or overlap_ratio >= 0.5:
                    score = len(shared) + overlap_ratio
                    if score > best_score:
                        best_score = score
                        best_shared_count = len(shared)
                        best_overlap = overlap_ratio
                        best_clause = (cl_tokens, cl_has_neg, cl_qual)

            if best_score >= 999.0:
                continue

            # Fallback if a single-sentence claim spans across minor comma split
            if best_clause is None:
                shared_all = u_content & narr_content_all
                overlap_all = len(shared_all) / float(max(1, min(len(u_content), len(narr_content_all))))
                if len(shared_all) < 2 and overlap_all < 0.5:
                    continue
                if overlap_all >= 0.55 and u_has_neg == narr_has_neg and not _has_antonym_conflict(u_tokens, narr_tokens_all):
                    continue
                target_tokens = narr_tokens_all
                target_has_neg = None
                target_is_qualified = False
            else:
                target_tokens, target_has_neg, target_is_qualified = best_clause

            if target_has_neg is not None and u_has_neg != target_has_neg and best_shared_count >= 2:
                # Qualified negation clauses (`لا يعيد نفسه بحذافيره`, `ليس فقط`, `حرفياً`, ...)
                # express partial scope/nuance rather than direct logical contradiction.
                if target_is_qualified or c_has_qual or (narr_has_neg and narr_has_contrast):
                    continue
                # Only emit a hard polarity contradiction when lexical overlap is strong enough
                # to confirm the card is making the opposing claim about the SAME proposition.
                if best_overlap >= 0.55:
                    errors.append(
                        f"{sid}: Polarity contradiction between card ({c_txt!r}) and narration ({narration!r})."
                    )
                else:
                    errors.append(
                        f"{sid}: Possible polarity nuance between card ({c_txt!r}) and narration ({narration!r})."
                    )
                break

            if _has_antonym_conflict(u_tokens, target_tokens):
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
    3. Accepted Arabic word count between `bp.target_word_count_min` (55) and `bp.target_word_count_max` (105) words (70-90 recommended)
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

    # Rule 3: Arabic word budget (55-105 accepted hard range for athar_tiktok_ar)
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

        sc_logic = audit_card_narration_consistency(sc, author_candidates=author_variants)
        for msg in sc_logic:
            if "Possible polarity nuance" in msg:
                warnings.append(msg)
            else:
                logic_issues.append(msg)
                errors.append(msg)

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
    """Maintain clean caption displayText synced to finalized narration_text and Arabic punctuation."""
    raw_disp = normalize_arabic_question_punctuation(display_text)
    raw_spoken = normalize_arabic_question_punctuation(spoken_text)
    clean_disp = re.sub(r"\s+", " ", strip_diacritics(raw_disp)).strip()
    clean_spoken = re.sub(r"\s+", " ", str(raw_spoken or "")).strip()
    if not clean_disp and clean_spoken:
        clean_disp = re.sub(r"\s+", " ", strip_diacritics(clean_spoken)).strip()
    if not clean_spoken and clean_disp:
        clean_spoken = clean_disp
    return clean_disp, clean_spoken


_POSITIVE_VS_CUES: tuple[str, ...] = (
    "الخبير", "خبير", "المتقن", "الصحيح", "الحقيقة", "حقيقة", "الواقع", "الوعي", "وعي",
    "يعرف عيوب", "يعترف بحدود", "يعرف حدود", "يتحقق", "يتساءل", "يفحص", "يدقق",
    "الحكيم", "النضج", "نضج", "اتزان", "بصيرة", "موثق", "صائب", "دقيق", "العلم",
    "المعرفة", "الإدراك", "يدرك نقص", "يتواضع", "المحترف", "الاحتراف", "الحذر",
    "نجاح", "مكسب", "أرباح", "استقرار", "نمو", "انضباط", "وقاية", "حماية", "نجاة",
)
_NEGATIVE_VS_CUES: tuple[str, ...] = (
    "الجاهل", "جاهل", "المبتدئ", "مبتدئ", "الوهم", "وهم", "ثقة عمياء", "ثقه عمياء",
    "زائفة", "زائفه", "زائف", "الخطأ", "خطأ", "خرافة", "خرافه", "سذاجة", "غرور",
    "جهل", "اندفاع", "فخ", "تسرع", "مخدوع", "يظن أنه يعرف", "يدعي الكمال", "لا يدرك",
    "الثقة الكاذبة", "ثقة كاذبة", "تجاهل", "سطحي", "عمى", "خسارة",
    "انهيار", "انهار", "سقوط", "إفلاس", "افلاس", "تفليس", "فقاعة", "تصفير",
    "صفر", "قيمة صفرية", "خراب", "كارثة", "ديون", "خسائر", "احتيال", "خدعة", "تضليل",
    "مصيدة", "انفجار الفقاعة", "كارثة مالية", "فشل", "مخاطر", "ضرر",
)

_HARD_NEGATIVE_COLLAPSE_RE = re.compile(
    r"(?:انهيار|انهار|إفلاس|افلاس|تفليس|تصفير|قيمة\s*صفرية|فخ\b|فقاعة|كارثة|سقوط\s*مدو|خسارة\s*فادحة|صفر\s*دولار|صفر\s*جنيه|crash|collapse|bankrupt|zero[- ]value|trap|bubble\s+burst)",
    re.IGNORECASE,
)


def verify_comparison_item_polarity(item: dict[str, Any]) -> tuple[bool, str, str | None]:
    """
    Verify a comparison item explicitly carries `polarity: "positive" | "negative"` AND
    passes semantic sanity (e.g., crash, trap, bankruptcy, zero-value collapse MUST be `"negative"`).
    Returns `(is_valid, expected_polarity, error_message_or_none)`.
    """
    if not isinstance(item, dict):
        return False, "negative", "Comparison item must be a dict."
    raw_pol = str(item.get("polarity") or item.get("verdict") or "").strip().lower()
    text = " ".join(
        str(item.get(k) or "")
        for k in ("label", "title", "text", "detail", "value", "description")
    ).strip()
    score = _score_vs_side_polarity(text)
    hard_neg = bool(_HARD_NEGATIVE_COLLAPSE_RE.search(strip_diacritics(text)))
    inferred = "negative" if (hard_neg or score < 0) else ("positive" if score > 0 else (raw_pol if raw_pol in ("positive", "negative") else "negative"))

    if raw_pol not in ("positive", "negative"):
        return False, inferred, f"Comparison item {text[:40]!r} is missing explicit polarity ('positive' | 'negative')."
    if hard_neg and raw_pol != "negative":
        return False, "negative", (
            f"Semantic polarity violation: collapse/trap/zero-value item {text[:50]!r} "
            f"was tagged 'positive' but MUST be 'negative'."
        )
    if score <= -2 and raw_pol == "positive":
        return False, "negative", (
            f"Semantic polarity violation: strongly negative item {text[:50]!r} "
            f"was tagged 'positive' but MUST be 'negative'."
        )
    if score >= 2 and not hard_neg and raw_pol == "negative":
        return False, "positive", (
            f"Semantic polarity violation: strongly positive item {text[:50]!r} "
            f"was tagged 'negative' but MUST be 'positive'."
        )
    return True, raw_pol, None


def check_title_not_repeated_in_first_item(headline: str, items: Sequence[Any]) -> bool:
    """Return True if item #1 does NOT repeat the scene/card headline verbatim."""
    if not headline or not items:
        return True
    h_norm = normalize_arabic_for_match(headline)
    if not h_norm:
        return True
    first = items[0]
    first_text = first.get("label") or first.get("text") or first.get("title") or "" if isinstance(first, dict) else str(first or "")
    bare = _LEADING_LIST_INDEX_RE.sub("", str(first_text)).strip()
    f_norm = normalize_arabic_for_match(bare)
    return not (f_norm and f_norm == h_norm)


def _score_vs_side_polarity(text: str) -> int:
    norm = normalize_arabic_for_match(text)
    if not norm:
        return 0
    score = 0
    for cue in _POSITIVE_VS_CUES:
        if normalize_arabic_for_match(cue) in norm:
            score += 1
    for cue in _NEGATIVE_VS_CUES:
        if normalize_arabic_for_match(cue) in norm:
            score -= 1
    return score


def classify_comparison_polarity(comp: dict[str, Any]) -> dict[str, Any]:
    """
    Ensure `comparisonData` carries explicit `sideAVerdict`, `sideBVerdict`, `positiveSide`
    so the UI always renders gold `✓` on the expert/positive/truth side and red `✕` on the
    flawed/negative/illusion side dynamically regardless of card placement.
    """
    if not isinstance(comp, dict):
        return comp
    a_text = f"{comp.get('sideALabel') or ''} {comp.get('sideAText') or ''}".strip()
    b_text = f"{comp.get('sideBLabel') or ''} {comp.get('sideBText') or ''}".strip()
    score_a = _score_vs_side_polarity(a_text)
    score_b = _score_vs_side_polarity(b_text)

    raw_pos = str(comp.get("positiveSide") or comp.get("positive_side") or "").strip().upper()
    raw_a = str(comp.get("sideAVerdict") or comp.get("top_verdict") or comp.get("left_verdict") or "").strip().lower()
    raw_b = str(comp.get("sideBVerdict") or comp.get("bottom_verdict") or comp.get("right_verdict") or "").strip().lower()

    positive_side: str | None = None
    # Deterministic cues win when both sides show clear opposing behavioral polarity
    if score_a > score_b:
        positive_side = "A"
    elif score_b > score_a:
        positive_side = "B"
    elif raw_pos in ("A", "TOP", "LEFT"):
        positive_side = "A"
    elif raw_pos in ("B", "BOTTOM", "RIGHT"):
        positive_side = "B"
    elif raw_a == "positive" and raw_b != "positive":
        positive_side = "A"
    elif raw_b == "positive" and raw_a != "positive":
        positive_side = "B"
    else:
        positive_side = "B"

    comp["positiveSide"] = positive_side
    comp["sideAVerdict"] = "positive" if positive_side == "A" else "negative"
    comp["sideBVerdict"] = "positive" if positive_side == "B" else "negative"
    if isinstance(comp.get("items"), list):
        for item in comp["items"]:
            if isinstance(item, dict):
                ok, expected_pol, _ = verify_comparison_item_polarity(item)
                if not ok:
                    item["polarity"] = expected_pol
    return comp


def deduplicate_list_title_from_items(headline: str, items: Sequence[Any]) -> list[str]:
    """Remove list item #1 if it duplicates the scene heading verbatim/near-verbatim."""
    h_norm = normalize_arabic_for_match(headline)
    cleaned: list[str] = []
    for idx, raw in enumerate(items or []):
        txt = re.sub(r"\s+", " ", str(raw or "")).strip()
        if not txt:
            continue
        bare = _LEADING_LIST_INDEX_RE.sub("", txt).strip()
        b_norm = normalize_arabic_for_match(bare)
        if idx == 0 and h_norm and b_norm and b_norm == h_norm:
            continue
        cleaned.append(txt)
    return cleaned


def apply_athar_metadata_and_repairs(
    script_json: dict[str, Any],
    *,
    author_name: str = "",
    outro_question: str = "",
    platform: str | None = None,
    blueprint_id: str | None = None,
) -> dict[str, Any]:
    """
    Unified deterministic editorial repair pass across BOTH `athar_tiktok_ar` and
    `athar_youtube_ar`:
    - Stores author cleanly in `metadata.author` (strips spoken audio author ONLY when
      `blueprint.forbid_author_name_in_audio` is True).
    - Repairs Arabic typography traps (`وجبة/وجهة`, `علي -> على`, `? -> ؟`).
    - Reconciles numeric contradictions on cards cleanly (preserving historical years).
    - Classifies explicit VS comparison polarity (`sideAVerdict`/`sideBVerdict`/`positiveSide`).
    - Deduplicates repeated card headings from list item #1.
    """
    resolved_plat = str(platform or script_json.get("platform") or "tiktok").strip().lower()
    resolved_bp = str(
        blueprint_id
        or script_json.get("blueprint_id")
        or ("athar_youtube_ar" if resolved_plat == "youtube" else "athar_tiktok_ar")
    ).strip()
    try:
        bp = get_blueprint(resolved_bp)
    except KeyError:
        bp = get_blueprint("athar_youtube_ar" if resolved_plat == "youtube" else "athar_tiktok_ar")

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
        had_explicit_narration_text = (
            isinstance(sc.get("narration_text"), str) and bool(str(sc.get("narration_text") or "").strip())
        )
        d_raw = str(sc.get("narration_text") or sc.get("narration") or sc.get("displayText") or "")
        s_txt = str(sc.get("narration_tashkeel") or sc.get("spokenText") or d_raw)

        d_raw = normalize_arabic_question_punctuation(repair_arabic_orthography(d_raw))
        s_txt = normalize_arabic_question_punctuation(repair_arabic_orthography(s_txt))
        if bp.forbid_author_name_in_audio and author_variants:
            d_raw = strip_author_from_narration(d_raw, author_variants)
            s_txt = strip_author_from_narration(s_txt, author_variants)
        # Ensure final captions (`displayText`) always track the final post-critic narration text
        s_norm_len = len(strip_diacritics(s_txt).split())
        d_norm_len = len(strip_diacritics(d_raw).split())
        if d_norm_len and s_norm_len != d_norm_len:
            s_txt = d_raw
        d_clean, s_clean = _reconcile_narration_tracks(d_raw, s_txt)
        d_normalized = re.sub(r"\s+", " ", d_raw).strip()
        sc["narration_text"] = d_normalized if had_explicit_narration_text else d_clean
        sc["narration"] = d_clean
        sc["displayText"] = d_clean
        sc["narration_tashkeel"] = s_clean
        sc["spokenText"] = s_clean
        for card_k in _CARD_TEXT_KEYS:
            if isinstance(sc.get(card_k), str) and sc[card_k].strip():
                sc[card_k] = normalize_arabic_question_punctuation(repair_arabic_orthography(sc[card_k]))
        heading_ref = str(
            sc.get("hookHeadline") or sc.get("secondaryText") or sc.get("headline") or ""
        ).strip()
        for lk in ("steps", "dossier_items"):
            if isinstance(sc.get(lk), list):
                repaired_items = [
                    normalize_arabic_question_punctuation(repair_arabic_orthography(str(item)))
                    for item in sc[lk]
                    if str(item).strip()
                ]
                deduped = deduplicate_list_title_from_items(heading_ref, repaired_items)
                if len(deduped) >= 2 or len(repaired_items) < 2:
                    sc[lk] = deduped
                else:
                    sc[lk] = repaired_items
        if isinstance(sc.get("comparisonData"), dict):
            comp = sc["comparisonData"]
            for ck in ("sideALabel", "sideAText", "sideBLabel", "sideBText"):
                if isinstance(comp.get(ck), str) and comp[ck].strip():
                    comp[ck] = normalize_arabic_question_punctuation(repair_arabic_orthography(comp[ck]))
            classify_comparison_polarity(comp)
        repair_card_narration_numeric_mismatch(sc)
        repair_card_narration_polarity_mismatch(sc, author_candidates=author_variants)

    if outro_question.strip():
        q_clean = normalize_arabic_question_punctuation(repair_arabic_orthography(outro_question.strip()))
        if not q_clean.endswith("؟"):
            q_clean = q_clean.rstrip(".!") + "؟"
        script_json["outro_question"] = q_clean
    elif isinstance(script_json.get("outro_question"), str) and script_json["outro_question"].strip():
        script_json["outro_question"] = normalize_arabic_question_punctuation(
            repair_arabic_orthography(script_json["outro_question"].strip())
        )
    elif scenes and isinstance(scenes[-1], dict):
        last_d = str(scenes[-1].get("displayText") or "").strip()
        if last_d.endswith("؟"):
            script_json["outro_question"] = last_d

    if isinstance(script_json.get("publish_kit"), dict) and isinstance(
        script_json["publish_kit"].get("outro_question"), str
    ):
        pk_q = script_json["publish_kit"]["outro_question"].strip()
        if pk_q:
            script_json["publish_kit"]["outro_question"] = normalize_arabic_question_punctuation(
                repair_arabic_orthography(pk_q)
            )

    return script_json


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
    return apply_athar_metadata_and_repairs(
        script_json,
        author_name=author_name,
        outro_question=outro_question,
        platform="tiktok",
        blueprint_id="athar_tiktok_ar",
    )
