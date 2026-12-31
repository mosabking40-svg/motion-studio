"""
Dual-track Arabic Editorial vs. TTS Voice Pre-Processor for Athar Studio.

Guarantees a strict architectural separation:
1. `display_text`: Sent ONLY to Subtitles & On-Screen Cards. Preserves clean numerals
   ("1995", "233 عاماً", "88888", "20,000 جنيه إسترليني", "1.3 مليار دولار") with
   correct Arabic hamza & spelling normalization ("الأسواق", "بالأعذار", "على").
2. `tts_text`: Sent ONLY to Gemini Native Audio TTS (NEVER rendered visually).
   - Vocalizes Arabic numbers, years, decimals, currencies & codes cleanly
   - Protects Taa Marbuta ("ة") before pauses/punctuation so it never clips into "ت"
   - Adds phonetic vocalization for foreign proper nouns & brand names
   - Infers expressive documentary performance tone hints per scene/beat
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple


ARABIC_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u06D6-\u06ED]")
TATWEEL_RE = re.compile(r"\u0640+")
SSML_TAG_RE = re.compile(r"<[^>]+>")

TONE_HINTS: Tuple[str, ...] = (
    "hook_intriguing",
    "narrative_steady",
    "tension_rising",
    "climax_urgent",
    "reflection_calm",
)

# DEPRECATED — DO NOT concatenate Arabic tone directives into Gemini TTS `contents`!
# Gemini TTS (`gemini-2.5-flash-preview-tts`) reads prepended Arabic style prompts aloud.
# Voice selection MUST be controlled exclusively via `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`.
GEMINI_TONE_DIRECTIVES: Dict[str, str] = {
    "hook_intriguing": "",
    "narrative_steady": "",
    "tension_rising": "",
    "climax_urgent": "",
    "reflection_calm": "",
}

# Exact foreign proper nouns / brand names -> vocalized Arabic phonetics for Gemini TTS
PHONETIC_PROPER_NOUN_MAP: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"(?:\bBarings\b|بارينجز|بارينغز|بارنجز)", re.IGNORECASE), "بارِينْجِز"),
    (re.compile(r"(?:\bNick\s+Leeson\b|نيك\s+ليسون|نِيك\s+لِيسُون)", re.IGNORECASE), "نِيك لِيسُون"),
    (re.compile(r"(?:\bOklahoma\b|أوكلاهوما|اوكلاهوما)", re.IGNORECASE), "أُوكْلَاهُومَا"),
    (re.compile(r"(?:\bCemex\b|سيمكس)", re.IGNORECASE), "سِيمِكس"),
    (re.compile(r"(?:\bKahneman\b|كانيمان|كانمان)", re.IGNORECASE), "كَانِيمَان"),
    (re.compile(r"(?:\bTversky\b|تفرسكي)", re.IGNORECASE), "تْفِرْسْكِي"),
    (re.compile(r"(?:\bWall\s+Street\b|وول\s+ستريت)", re.IGNORECASE), "وُول سْتْرِيت"),
    (re.compile(r"(?:\bSingapore\b|سنغافورة)", re.IGNORECASE), "سِنْغَافُورَة"),
    (re.compile(r"(?:\bAmsterdam\b|أمستردام|امستردام)", re.IGNORECASE), "أَمْسْتِرْدَام"),
    (re.compile(r"(?:\bHolland\b|هولندا)", re.IGNORECASE), "هُولَنْدَا"),
    (re.compile(r"(?:\bHaarlem\b|هارلم)", re.IGNORECASE), "هَارْلِم"),
    (re.compile(r"(?:\bSemper\s+Augustus\b|سيمبر\s+أوغسطس)", re.IGNORECASE), "سِيمْبِر أُوغُسْتُس"),
    (re.compile(r"\bTulip\b", re.IGNORECASE), "تُولِيب"),
    (re.compile(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)توليب(?![\u0621-\u064A])"), r"\1تُولِيب"),
    (re.compile(r"(?:\bLondon\b|لندن)", re.IGNORECASE), "لَنْدَن"),
    (re.compile(r"(?:\bKobe\b|كوبي)", re.IGNORECASE), "كُوبِي"),
    (re.compile(r"(?:\bTokyo\b|طوكيو)", re.IGNORECASE), "طُوكْيُو"),
    (re.compile(r"(?:\bMilgram\b|ميلغرام)", re.IGNORECASE), "مِيلْغْرَام"),
    (re.compile(r"(?:\bZimbardo\b|زيمباردو)", re.IGNORECASE), "زِيمْبَارْدُو"),
    (re.compile(r"(?:\bFestinger\b|فيستينجر)", re.IGNORECASE), "فِيسْتِينْجَر"),
    (re.compile(r"(?:\bThaler\b|ثالر)", re.IGNORECASE), "ثَالَر"),
    (re.compile(r"(?:\bShiller\b|شيلر)", re.IGNORECASE), "شِيلَر"),
    (re.compile(r"(?:\bBernays\b|بيرنايز)", re.IGNORECASE), "بِيرْنَايْز"),
    (re.compile(r"(?:\bPonzi\b|بونزي)", re.IGNORECASE), "بُونْزِي"),
    (re.compile(r"(?:\bLehman\b|ليمان)", re.IGNORECASE), "لِيمَان"),
    (re.compile(r"(?:\bMadoff\b|مادوف)", re.IGNORECASE), "مَادُوف"),
    (re.compile(r"(?:\bEnron\b|إنرون|انرون)", re.IGNORECASE), "إِنْرُون"),
    (re.compile(r"(?:\bSIMEX\b)", re.IGNORECASE), "سِيمِكس"),
    (re.compile(r"(?:\bNASDAQ\b|ناسداك)", re.IGNORECASE), "نَاسْدَاك"),
    (re.compile(r"(?:\bIMF\b)", re.IGNORECASE), "صُنْدُوق النَّقْدِ الدَّوْلِي"),
]

# Mandatory homograph diacritics preventing catastrophic TTS mispronunciations
HOMOGRAPH_REQUIRED_WORDS: Tuple[str, ...] = (
    "بصلة",
    "بوصلة",
    "دين",
    "عقد",
    "علم",
)

_DEBT_CONTEXT_RE = re.compile(
    r"(?:بنك|قرض|ديون|سداد|فائدة|فوائد|مبلغ|سوق|بورصة|خسارة|انهيار|إفلاس|افلاس|رهان|مليون|مليار|دولار|جنيه|مال|تمويل|دائنين|أقساط|اقساط)"
)
_RELIGION_CONTEXT_RE = re.compile(
    r"(?:عقيدة|عبادة|إسلام|اسلام|مسيحية|يهودية|شريعة|مؤمن|معبد|مذهب|إيمان|ايمان|الرب|الله)"
)
_NECKLACE_CONTEXT_RE = re.compile(
    r"(?:لؤلؤ|ذهب|عنق|رقبة|مجوهرات|فضة|قلادة|خيط|حبات)"
)
_FLAG_CONTEXT_RE = re.compile(
    r"(?:سارية|راية|يرفرف|علم\s+الدولة|علم\s+البلاد|ألوان)"
)

# Common documentary lexical vocalizations (sent ONLY to TTS — NEVER inject tanween or final case vowels!)
LEXICAL_VOCALIZATION_MAP: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bفي\s+السر\b"), "في السِّرّ"),
]


def strip_all_tanween_and_final_harakat(text: str) -> str:
    """Strip ALL Arabic tanween (ً ٌ ٍ) and ALL final-letter harakat (َ ُ ِ ْ) on EVERY word,
    preserving ONLY shadda (ّ) and internal vowel marks on non-final letters where needed.
    """
    if not text:
        return ""
    tokens = str(text).split()
    out: List[str] = []
    for tok in tokens:
        m = re.match(r"^(.*?)([،,.:؛!؟?…—–\"'«»()]*)$", tok)
        if not m:
            out.append(tok)
            continue
        core, trail = m.group(1), m.group(2)
        if core and re.search(r"[\u0621-\u064A]", core):
            core = re.sub(r"[\u064B\u064C\u064D]+", "", core)
            core = re.sub(r"[\u064E\u064F\u0650\u0652]*(\u0651)[\u064E\u064F\u0650\u0652]*$", r"\1", core)
            core = re.sub(r"[\u064E\u064F\u0650\u0652]+$", "", core)
            core = re.sub(r"([\u0621-\u064A])[\u064E\u064F\u0650](\u0647)$", r"\1\2", core)
        out.append(f"{core}{trail}")
    return " ".join(out)

# Detects spelled-out multi-word years or large Arabic numerals leaked into `display_text`
_SPELLED_OUT_BIG_NUMBER_RE = re.compile(
    r"(?:ألف|الف|ألفان|الفان|ألفين|الفين)\s+و\s*"
    r"(?:مئة|مائة|مئتان|مئتين|ثلاث\s*مئة|ثلاث\s*مائة|أربع\s*مئة|اربع\s*مئة|أربع\s*مائة|اربع\s*مائة|"
    r"خمس\s*مئة|خمس\s*مائة|ست\s*مئة|ست\s*مائة|سبع\s*مئة|سبع\s*مائة|ثمان\s*مئة|ثمان\s*مائة|تسع\s*مئة|تسع\s*مائة)"
    r"(?:\s+و\s*(?:واحد|اثنان|اثنين|ثلاثة?|أربعة?|اربعة?|خمسة?|ستة?|سبعة?|ثمانية?|تسعة?|عشرة?|أحد\s+عشر|اثنا\s+عشر|عشرون|عشرين|ثلاثون|ثلاثين|أربعون|أربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين))?"
    r"(?:\s+و\s*(?:عشرون|عشرين|ثلاثون|ثلاثين|أربعون|أربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين))?",
    re.UNICODE,
)

_HUNDREDS_TOKEN_VAL: Dict[str, int] = {
    "مئة": 100, "مائة": 100, "مئتان": 200, "مئتين": 200,
    "ثلاثمئة": 300, "ثلاثمائة": 300, "أربعمئة": 400, "اربعمئة": 400, "أربعمائة": 400, "اربعمائة": 400,
    "خمسمئة": 500, "خمسمائة": 500, "ستمئة": 600, "ستمائة": 600,
    "سبعمئة": 700, "سبعمائة": 700, "ثمانمئة": 800, "ثمانمائة": 800,
    "تسعمئة": 900, "تسعمائة": 900,
}
_ONES_TOKEN_VAL: Dict[str, int] = {
    "واحد": 1, "واحدة": 1, "إحدى": 1, "احدى": 1, "أحد": 1, "احد": 1,
    "اثنان": 2, "اثنين": 2, "اثنتان": 2, "اثنتين": 2, "اثنا": 2,
    "ثلاث": 3, "ثلاثة": 3, "أربع": 4, "اربع": 4, "أربعة": 4, "اربعة": 4,
    "خمس": 5, "خمسة": 5, "ست": 6, "ستة": 6, "سبع": 7, "سبعة": 7,
    "ثمان": 8, "ثماني": 8, "ثمانية": 8, "تسع": 9, "تسعة": 9,
    "عشر": 10, "عشرة": 10,
}
_TENS_TOKEN_VAL: Dict[str, int] = {
    "عشرون": 20, "عشرين": 20, "ثلاثون": 30, "ثلاثين": 30,
    "أربعون": 40, "أربعين": 40, "اربعون": 40, "اربعين": 40,
    "خمسون": 50, "خمسين": 50, "ستون": 60, "ستين": 60,
    "سبعون": 70, "سبعين": 70, "ثمانون": 80, "ثمانين": 80,
    "تسعون": 90, "تسعين": 90,
}


def restore_spelled_years_to_digits(text: str) -> str:
    """
    Convert unambiguous spelled-out 4-digit historical years (`1400..2039`) back to crisp
    Western numerals in `display_text` (e.g. `'ألف وستمائة وأربعة وثلاثين'` -> `'1634'`).
    """
    if not text:
        return ""

    def _parse_year_match(m: re.Match[str]) -> str:
        phrase = ARABIC_DIACRITICS_RE.sub("", m.group(0))
        phrase = re.sub(r"\s+", " ", phrase).strip()
        # Normalize spaced hundreds like "ست مئة" -> "ستمئة"
        phrase = re.sub(r"(ثلاث|أربع|اربع|خمس|ست|سبع|ثمان|تسع)\s+(مئة|مائة)", r"\1\2", phrase)
        parts = [re.sub(r"^و", "", p.strip()) for p in re.split(r"\s+و\s*|\s+", phrase) if p.strip() and p.strip() != "و"]
        if not parts:
            return m.group(0)
        if parts[0] in ("ألف", "الف"):
            total = 1000
        elif parts[0] in ("ألفان", "الفان", "ألفين", "الفين"):
            total = 2000
        else:
            return m.group(0)
        rem_parts = parts[1:]
        i = 0
        while i < len(rem_parts):
            tok = rem_parts[i]
            if tok in _HUNDREDS_TOKEN_VAL:
                total += _HUNDREDS_TOKEN_VAL[tok]
            elif tok in _ONES_TOKEN_VAL:
                val = _ONES_TOKEN_VAL[tok]
                if i + 1 < len(rem_parts) and rem_parts[i + 1] in ("عشر", "عشرة"):
                    total += 10 + val
                    i += 1
                else:
                    total += val
            elif tok in _TENS_TOKEN_VAL:
                total += _TENS_TOKEN_VAL[tok]
            else:
                return m.group(0)
            i += 1
        if 1400 <= total <= 2039:
            return str(total)
        return m.group(0)

    # First handle spaced/diacritized years safely
    unvoweled_for_match = ARABIC_DIACRITICS_RE.sub("", text)
    if not _SPELLED_OUT_BIG_NUMBER_RE.search(unvoweled_for_match):
        return text
    return _SPELLED_OUT_BIG_NUMBER_RE.sub(_parse_year_match, unvoweled_for_match)

_HAMZA_INITIAL_AL_RE = re.compile(
    r"(?<!\w)([وفبكل]?)(ال)(اسواق|اعذار|ارقام|اسباب|اصول|ازمة|ازمات|اخطاء|انهيار|ارباح|اموال|اسهم|استثمار|احتياط|ادارة|اعلام|اقتصاد|افلاس|انفجار)(?=\b|\s|[،.؟!؛:])"
)
_HAMZA_FIX_MAP = {
    "اسواق": "أسواق",
    "اعذار": "أعذار",
    "ارقام": "أرقام",
    "اسباب": "أسباب",
    "اصول": "أصول",
    "ازمة": "أزمة",
    "ازمات": "أزمات",
    "اخطاء": "أخطاء",
    "انهيار": "انهيار",
    "ارباح": "أرباح",
    "اموال": "أموال",
    "اسهم": "أسهم",
    "استثمار": "استثمار",
    "احتياط": "احتياط",
    "ادارة": "إدارة",
    "اعلام": "إعلام",
    "اقتصاد": "اقتصاد",
    "افلاس": "إفلاس",
    "انفجار": "انفجار",
}

_BI_AL_FIX_RE = re.compile(
    r"(?<!\w)(بال|لل|وال|كال|فال)(اسواق|اعذار|ارقام|اسباب|اصول|ازمة|اخطاء|ارباح|اموال|اسهم|ادارة)(?=\b|\s|[،.؟!؛:])"
)

_ALA_PREPOSITION_CONTEXT_RE = re.compile(
    r"(?<!\S)علي\s+(ال|هذا|هذه|أن|ان|الأقل|أرض|مدى|عكس|طول|حساب|رأس|يد|سبيل|حد|كل|وشك|نفسك|نفسه|الورق|الشاشة)"
)
_ILA_PREPOSITION_CONTEXT_RE = re.compile(
    r"(?<!\S)الي\s+(ال|هذا|هذه|أن|ان|جانب|حد|أين|متى|كل|أعلى|أسفل|الأبد|نهاية|حافة|السوق)"
)
_HATTA_RE = re.compile(r"(?<!\S)حتي(?=\s|$)")
_MATA_RE = re.compile(r"(?<!\S)متي(?=\s|$)")
_LADAY_RE = re.compile(r"(?<!\S)لدي(?=\s|$)")


def _arabic_ones_fem(n: int) -> str:
    return [
        "صفر",
        "واحد",
        "اثنان",
        "ثلاث",
        "أربع",
        "خمس",
        "ست",
        "سبع",
        "ثمان",
        "تسع",
    ][n]


def _arabic_ones_masc(n: int) -> str:
    return [
        "صفر",
        "واحد",
        "اثنان",
        "ثلاثة",
        "أربعة",
        "خمسة",
        "ستة",
        "سبعة",
        "ثمانية",
        "تسعة",
    ][n]


def int_to_arabic_words(n: int, *, feminine_unit: bool = False) -> str:
    """Deterministic integer -> vocalized standard Arabic words (0 .. 999,999,999)."""
    if n < 0:
        return f"سالب {int_to_arabic_words(-n, feminine_unit=feminine_unit)}"
    if n == 0:
        return "صفر"

    parts: List[str] = []

    millions = n // 1_000_000
    n %= 1_000_000
    thousands = n // 1_000
    rest = n % 1_000

    if millions > 0:
        if millions == 1:
            parts.append("مليون")
        elif millions == 2:
            parts.append("مليونان")
        elif 3 <= millions <= 10:
            parts.append(f"{int_to_arabic_words(millions)} ملايين")
        else:
            parts.append(f"{int_to_arabic_words(millions)} مليون")

    if thousands > 0:
        if thousands == 1:
            parts.append("ألف")
        elif thousands == 2:
            parts.append("ألفان")
        elif 3 <= thousands <= 10:
            parts.append(f"{_arabic_ones_masc(thousands)} آلاف")
        else:
            parts.append(f"{int_to_arabic_words(thousands)} ألف")

    if rest > 0:
        h = rest // 100
        rem = rest % 100
        under_parts: List[str] = []
        if h > 0:
            hundreds_map = {
                1: "مئة",
                2: "مئتان",
                3: "ثلاثمئة",
                4: "أربعمئة",
                5: "خمسمئة",
                6: "ستمئة",
                7: "سبعمئة",
                8: "ثمانمئة",
                9: "تسعمئة",
            }
            under_parts.append(hundreds_map[h])

        if rem > 0:
            if rem == 1:
                under_parts.append("واحدة" if feminine_unit and not h else "واحد")
            elif rem == 2:
                under_parts.append("اثنتان" if feminine_unit and not h else "اثنان")
            elif 3 <= rem <= 9:
                under_parts.append(_arabic_ones_fem(rem) if feminine_unit else _arabic_ones_masc(rem))
            elif rem == 10:
                under_parts.append("عشر" if feminine_unit else "عشرة")
            elif rem == 11:
                under_parts.append("إحدى عشرة" if feminine_unit else "أحد عشر")
            elif rem == 12:
                under_parts.append("اثنتا عشرة" if feminine_unit else "اثنا عشر")
            elif 13 <= rem <= 19:
                u = rem % 10
                under_parts.append(
                    f"{_arabic_ones_fem(u)} عشرة" if feminine_unit else f"{_arabic_ones_masc(u)} عشر"
                )
            else:
                u = rem % 10
                t = (rem // 10) * 10
                tens_map = {
                    20: "عشرون",
                    30: "ثلاثون",
                    40: "أربعون",
                    50: "خمسون",
                    60: "ستون",
                    70: "سبعون",
                    80: "ثمانون",
                    90: "تسعون",
                }
                if u == 0:
                    under_parts.append(tens_map[t])
                else:
                    u_word = (
                        "واحد"
                        if u == 1
                        else ("اثنان" if u == 2 else (_arabic_ones_fem(u) if feminine_unit else _arabic_ones_masc(u)))
                    )
                    under_parts.append(f"{u_word} و{tens_map[t]}")

        parts.append(" و".join(under_parts))

    return " و".join(parts)


_DIGIT_WORD_MAP = {
    "0": "صِفر",
    "1": "واحد",
    "2": "اثنان",
    "3": "ثلاثة",
    "4": "أربعة",
    "5": "خمسة",
    "6": "ستة",
    "7": "سبعة",
    "8": "ثمانية",
    "9": "تسعة",
}


def build_display_text(raw_text: str) -> str:
    """
    Normalizes display text for Subtitles & On-Screen Cards ONLY:
    - Strips SSML & excessive tashkeel clutter so letters render crisply without clipping
    - Preserves clean numeric digits ("1995", "233 عاماً", "88888", "20,000 جنيه إسترليني")
    - Enforces accurate Arabic hamza & alef-maqsura spelling ("الأسواق", "بالأعذار", "على")
    """
    s = SSML_TAG_RE.sub(" ", str(raw_text or ""))
    s = TATWEEL_RE.sub("", s)
    # Strip short vowel diacritics so subtitle glyph metrics remain clean & non-overlapping
    s = ARABIC_DIACRITICS_RE.sub("", s)
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        return ""

    # Normalize hamza on common Arabic nouns while preserving proper names
    s = _BI_AL_FIX_RE.sub(
        lambda m: f"{m.group(1)}{_HAMZA_FIX_MAP.get(m.group(2), m.group(2))}",
        s,
    )
    s = _HAMZA_INITIAL_AL_RE.sub(
        lambda m: f"{m.group(1)}{m.group(2)}{_HAMZA_FIX_MAP.get(m.group(3), m.group(3))}",
        s,
    )
    s = re.sub(r"(?<!\S)او(?=\s)", "أو", s)
    s = re.sub(r"(?<!\S)اذا(?=\s)", "إذا", s)
    s = re.sub(r"(?<!\S)ان(?=\s+(?:لم|كان|كانت|هذا|هذه))", "إن", s)
    # Normalize alif/hamza insertion typos (تاتخذه -> تتخذه, تأتخذه -> تتخذه, ياتخذ -> يتخذ)
    s = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ت[اأإآ]تخذ(ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        lambda m: f"{m.group(1)}{m.group(2)}تتخذ{m.group(3) or ''}",
        s,
    )
    s = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ي[اأإآ]تخذ(ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        lambda m: f"{m.group(1)}{m.group(2)}يتخذ{m.group(3) or ''}",
        s,
    )
    s = re.sub(
        r"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ن[اأإآ]تخذ(ه|ها|هم|هما|هن|ك|كم|نا)?(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        lambda m: f"{m.group(1)}{m.group(2)}نتخذ{m.group(3) or ''}",
        s,
    )

    # Preposition 'علي' -> 'على' ONLY in clear prepositional context (never mangling person 'علي')
    s = _ALA_PREPOSITION_CONTEXT_RE.sub(lambda m: f"على {m.group(1)}", s)
    s = _ILA_PREPOSITION_CONTEXT_RE.sub(lambda m: f"إلى {m.group(1)}", s)
    s = _HATTA_RE.sub("حتى", s)
    s = _MATA_RE.sub("متى", s)
    s = _LADAY_RE.sub("لدى", s)

    # Clean punctuation spacing + convert Arabic-Indic digits to clean Western numerals
    s = _normalize_western_digits(s)
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:…])", r"\1 \2", s)
    return re.sub(r"\s+", " ", s).strip()


def detect_spelled_out_numbers_in_display(text: str) -> List[str]:
    """Detect spelled-out multi-word numbers/years (e.g. 'ألف وست مئة وأربعة وثلاثين') inside `display_text`."""
    cleaned = ARABIC_DIACRITICS_RE.sub("", str(text or ""))
    return [m.group(0).strip() for m in _SPELLED_OUT_BIG_NUMBER_RE.finditer(cleaned)]


def enforce_homograph_diacritics(text: str, *, context_hint: str = "") -> str:
    """
    Inject mandatory Arabic diacritics on high-risk homographs ONLY inside `tts_text`
    so Gemini TTS never confuses:
      - `بَصَلَة` (bulb/onion) vs `بُوصَلَة` (compass)
      - `دَيْن` (debt) vs `دِين` (religion)
      - `عَقْد` (contract/decade) vs `عِقْد` (necklace)
      - `عِلْم` (science/knowledge) vs `عَلَم` (flag)
    """
    if not text:
        return ""
    ctx = ARABIC_DIACRITICS_RE.sub("", f"{text} {context_hint}")

    def _replace_word(pattern: str, repl: str, src: str) -> str:
        return re.sub(pattern, repl, src)

    out = text
    # 1. بصلة -> بَصَلَة (protect optional proclitics و/ف/ب/ك/ال)
    out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)بصلة(?![\u0621-\u064A])", r"\1بَصَلَة", out)
    out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)بوصلة(?![\u0621-\u064A])", r"\1بُوصَلَة", out)
    # 2. دين -> دَيْن (debt) or دِين (religion)
    if _RELIGION_CONTEXT_RE.search(ctx) and not _DEBT_CONTEXT_RE.search(ctx):
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)دين(?![\u0621-\u064A])", r"\1دِين", out)
    else:
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)دين(?![\u0621-\u064A])", r"\1دَيْن", out)
    # 3. عقد -> عِقْد (necklace) or عَقْد (contract/decade)
    if _NECKLACE_CONTEXT_RE.search(ctx):
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)عقد(?![\u0621-\u064A])", r"\1عِقْد", out)
    else:
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)عقد(?![\u0621-\u064A])", r"\1عَقْد", out)
    # 4. علم -> عَلَم (flag) or عِلْم (science)
    if _FLAG_CONTEXT_RE.search(ctx):
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)علم(?![\u0621-\u064A])", r"\1عَلَم", out)
    else:
        out = _replace_word(r"(?<![\u0621-\u064A])([وفبكل]?(?:ال)?)علم(?![\u0621-\u064A])", r"\1عِلْم", out)

    return out


def verify_tts_homograph_diacritics(tts_text: str, display_text: str = "") -> List[str]:
    """Verify every risky homograph present in `tts_text` carries explicit internal diacritics."""
    issues: List[str] = []
    raw_tts = str(tts_text or "")
    for bare_word in HOMOGRAPH_REQUIRED_WORDS:
        pat = re.compile(
            rf"(?<![\u0621-\u064A])(?:[وفبكل][\u064B-\u065F]*)?(?:ال[\u064B-\u065F]*)?{re.escape(bare_word)}(?![\u0621-\u064A])"
        )
        for m in pat.finditer(raw_tts):
            matched = m.group(0)
            # Focus strictly on the bare homograph core having diacritics (not just the proclitic)
            core = matched[-len(bare_word):]
            if not ARABIC_DIACRITICS_RE.search(core):
                issues.append(
                    f"Ambiguous homograph '{matched}' in tts_text lacks mandatory diacritics "
                    f"(e.g., بَصَلَة vs بُوصَلَة, دَيْن vs دِين, عَقْد vs عِقْد)."
                )
    _ = display_text
    return issues


def verify_dual_track_hygiene(display_text: str, tts_text: str) -> List[str]:
    """Audit strict `display_text` vs `tts_text` separation with zero leaks."""
    errors: List[str] = []
    disp = str(display_text or "").strip()
    tts = str(tts_text or "").strip()

    if ARABIC_DIACRITICS_RE.search(disp):
        errors.append("display_text leaked Arabic tashkeel diacritics (must stay crisp and unvoweled).")
    spelled_leaks = detect_spelled_out_numbers_in_display(disp)
    if spelled_leaks:
        errors.append(
            f"display_text contains spelled-out number(s) instead of clean digits: {spelled_leaks}"
        )
    if re.search(r"[\u0660-\u0669]", disp):
        errors.append("display_text contains Arabic-Indic digits; use clean Western numerals (e.g., 1634, 300).")
    if re.search(r"\d", tts):
        errors.append("tts_text leaked raw numeric digits; expand all numbers into spoken Arabic words.")
    if re.search(r"\u0629[\u064B-\u065F\u0670]+(?=\s*(?:[،,.:؛!؟?…—–\n]|$))", tts):
        errors.append("tts_text has vowelized Taa Marbuta ('ة') before pause (causes harsh 'ت' clipping).")
    errors.extend(verify_tts_homograph_diacritics(tts, disp))
    return errors


def _normalize_western_digits(text: str) -> str:
    trans = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
    return text.translate(trans)


_PERCENT_OBLIQUE_TRIGGER_RE = re.compile(
    r"(?:^|[\s،,.؛:!؟«»\"'(])("
    r"من|إلى|الى|على|عن|في|سوى|إلا|الا|بعد|قبل|نحو|حوالي|قرابة|فوق|تحت|دون|بين|حتى|"
    r"مقابل|بنسبة|بمقدار|بقيمة|نسبة|أكثر\s+من|أقل\s+من|"
    r"تكتشف|يكتشف|تكشف|يكشف|تجد|يجد|ترى|يرى|تصل|يصل|تخسر|يخسر|تكسب|يكسب|تربح|يربح|"
    r"تدفع|يدفع|تعرف|يعرف|تملك|يملك|تستهلك|يستهلك|تحتاج|يحتاج|تحقق|يحقق|"
    r"تهدر|يهدر|تضيع|يضيع|تنفق|ينفق|تحفظ|يحفظ|تحمي|يحمي|تمنح|يمنح|تسرق|يسرق|تعطي|يعطي|"
    r"تتجاوز|يتجاوز|تتخطى|يتخطى|تفوق|يفوق|تتوقف|يتوقف|تبلغ|يبلغ|تقطع|يقطع|"
    r"تختصر|يختصر|تتذكر|يتذكر|تصنع|يصنع|تضاعف|يضاعف"
    r")\s*$"
)
_NOM_TO_OBL_DECADE_TTS: Dict[str, str] = {
    "عشرون": "عشرين",
    "ثلاثون": "ثلاثين",
    "أربعون": "أربعين",
    "اربعون": "أربعين",
    "خمسون": "خمسين",
    "ستون": "ستين",
    "سبعون": "سبعين",
    "ثمانون": "ثمانين",
    "تسعون": "تسعين",
}


def convert_percentage_digits_for_tts(text: str) -> str:
    """Convert percentage digits in `tts_text` ONLY to natural spoken Arabic (`بالمئة`)
    with accurate oblique decade forms after prepositions/verbs:
      - `من 20%` -> `من عشرين بالمئة`
      - `سوى 40%` -> `سوى أربعين بالمئة`
      - `على 80%` -> `على ثمانين بالمئة`
      - `بنسبة 60%` -> `بنسبة ستين بالمئة`
    Leaves `display_text` strictly untouched (`20%`, `80%`).
    """
    s = _normalize_western_digits(str(text or ""))
    if "%" not in s and "٪" not in s:
        return s

    def _repl_pct(m: re.Match[str]) -> str:
        num_str = m.group(1)
        prefix = s[: m.start()]
        is_oblique = bool(_PERCENT_OBLIQUE_TRIGGER_RE.search(prefix))
        if "." in num_str:
            whole, frac = num_str.split(".", 1)
            w_words = int_to_arabic_words(int(whole))
            f_words = int_to_arabic_words(int(frac))
            return f"{w_words} فاصلة {f_words} بالمئة"
        words = int_to_arabic_words(int(num_str))
        if is_oblique:
            for nom, obl in _NOM_TO_OBL_DECADE_TTS.items():
                words = re.sub(rf"(^|\s|و){nom}(?=$|\s)", rf"\1{obl}", words)
        return f"{words} بالمئة"

    return re.sub(r"\b(\d+(?:\.\d+)?)\s*[%٪]", _repl_pct, s)


def _expand_numbers_for_tts(text: str) -> str:
    s = _normalize_western_digits(text)

    # 1. Currency symbols prefixed like $1.3B / £20K / £827M
    s = re.sub(
        r"\$\s*(\d+(?:\.\d+)?)\s*([BMK])\b",
        lambda m: f"{m.group(1)} {'مليار' if m.group(2).upper()=='B' else ('مليون' if m.group(2).upper()=='M' else 'ألف')} دولار",
        s,
    )
    s = re.sub(
        r"£\s*(\d+(?:\.\d+)?)\s*([BMK])\b",
        lambda m: f"{m.group(1)} {'مليار' if m.group(2).upper()=='B' else ('مليون' if m.group(2).upper()=='M' else 'ألف')} جنيه إسترليني",
        s,
    )

    # 2. Explicit account/code numbers like "حساب 88888" or 4+ identical repeated digits "88888"
    def _speak_code_digits(raw_digits: str) -> str:
        return "-".join(_DIGIT_WORD_MAP[d] for d in raw_digits if d in _DIGIT_WORD_MAP)

    s = re.sub(
        r"(حساب|الحساب|رقم|كود|رمز)\s*([0-9]{4,})\b",
        lambda m: f"{m.group(1)} {_speak_code_digits(m.group(2))}",
        s,
    )
    s = re.sub(
        r"\b([0-9])\1{3,}\b",
        lambda m: _speak_code_digits(m.group(0)),
        s,
    )

    # 3. Percentages with natural spoken Arabic oblique case (`من 20%` -> `من عشرين بالمئة`, etc.)
    s = convert_percentage_digits_for_tts(s)

    # 4. Decimal numbers e.g. 1.3 مليار -> واحدٌ وثلاثةٍ من عشرة مليار
    def _repl_decimal(m: re.Match[str]) -> str:
        whole = int(m.group(1))
        frac_str = m.group(2)
        frac = int(frac_str)
        whole_w = int_to_arabic_words(whole)
        frac_w = int_to_arabic_words(frac)
        scale = "من عشرة" if len(frac_str) == 1 else "من مئة"
        return f"{whole_w} و{frac_w} {scale}"

    s = re.sub(r"\b(\d+)\.(\d{1,2})\b", _repl_decimal, s)

    # 5. Formatted integers with commas e.g. 20,000 or plain cardinals 233, 1995
    def _repl_int(m: re.Match[str]) -> str:
        raw_token = m.group(0)
        digits = raw_token.replace(",", "")
        try:
            val = int(digits)
        except ValueError:
            return raw_token
        if val > 999_999_999:
            return _speak_code_digits(digits)
        return int_to_arabic_words(val)

    s = re.sub(r"\b\d{1,3}(?:,\d{3})+\b|\b\d{1,9}\b", _repl_int, s)
    return s


def protect_taa_marbuta_before_pauses(text: str) -> str:
    """
    Ensures Taa Marbuta ('ة') immediately preceding punctuation, line breaks,
    or utterance end never carries a short vowel diacritic that causes TTS engines
    to clip it into a harsh 'ت' sound (e.g., الغارقت / الحقيقت).
    """
    if not text:
        return ""
    # Strip short harakat on final 'ة' right before pause punctuation, dash, or end of string
    out = re.sub(
        r"\u0629[\u064B-\u065F\u0670]+(?=\s*(?:[،,.:؛!؟?…—–\n]|$))",
        "\u0629",
        text,
    )
    return out


def build_tts_text(raw_tts: str, *, tone_hint: str = "narrative_steady") -> str:
    """
    Prepares `tts_text` sent EXCLUSIVELY to Gemini TTS (NEVER rendered on screen):
    - Applies orthographic base cleanup without stripping intentional tashkeel
    - Expands numerals, currencies, decimals & grouped codes into natural Arabic words
    - Replaces foreign names/brands with phonetic vocalized Arabic
    - Applies documentary grammatical vocalization & Taa Marbuta pausal safety
    """
    s = SSML_TAG_RE.sub(" ", str(raw_tts or ""))
    s = TATWEEL_RE.sub("", s)
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        return ""

    # Normalize alif/hamza insertion typos before TTS synthesis
    _d = r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]*"
    s = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ت{_d}[اأإآ]{_d}ت{_d}خ{_d}ذ({_d}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2تتخذ\3",
        s,
    )
    s = re.sub(
        rf"(^|[\s،,.؛:!؟«»\"'(\-—–])([وفبكل]?)ي{_d}[اأإآ]{_d}ت{_d}خ{_d}ذ({_d}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)(?=[\s،,.؛:!؟«»\"')\-—–]|$)",
        r"\1\2يتخذ\3",
        s,
    )
    # Apply foreign proper noun phonetics first so Latin acronyms don't remain unpronounced
    for pat, repl in PHONETIC_PROPER_NOUN_MAP:
        s = pat.sub(repl, s)

    # Expand numbers & currencies to natural spoken Arabic
    s = _expand_numbers_for_tts(s)

    # Apply targeted lexical vocalizations
    for pat, repl in LEXICAL_VOCALIZATION_MAP:
        s = pat.sub(repl, s)

    # Enforce mandatory diacritics on risky homographs (بَصَلَة, دَيْن, عَقْد, عِلْم)
    s = enforce_homograph_diacritics(s)

    # Protect Taa Marbuta at pauses so it sounds breathy '-ah', never harsh '-t'
    s = protect_taa_marbuta_before_pauses(s)

    # Strip ALL Arabic tanween (ً ٌ ٍ) and ALL final-letter harakat (َ ُ ِ ْ), keeping shadda & internal marks
    s = strip_all_tanween_and_final_harakat(s)

    # Ensure oblique spoken Arabic decades after prepositions/verbs (`من عشرون` -> `من عشرين`)
    try:
        from engine.editorial.visual_director import fix_arabic_spoken_decade_cases
        s = fix_arabic_spoken_decade_cases(s)
    except Exception:
        pass

    # Clean punctuation & add gentle dash pauses around ellipsis/clauses
    s = re.sub(r"\s*[—–]{1,2}\s*", " — ", s)
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s،.؛!؟:…])", r"\1 \2", s)
    return re.sub(r"\s+", " ", s).strip()


def infer_scene_tone_hint(
    scene: Dict[str, Any],
    index: int = 0,
    total: int = 1,
) -> str:
    explicit = str(scene.get("tone_hint") or "").strip().lower()
    if explicit in TONE_HINTS:
        return explicit

    emotion = str(scene.get("emotion") or "").strip().lower()
    archetype = str(scene.get("archetype") or scene.get("type") or "").strip().lower()
    text_sample = str(scene.get("displayText") or scene.get("narration") or "")

    if index == 0 or emotion == "hook" or archetype in ("hook-card", "hook_impact"):
        return "hook_intriguing"
    if index >= max(1, total - 1) or emotion in ("takeaway", "loop", "resolution") or archetype in ("signature-outro", "peak_quote"):
        return "reflection_calm"
    if emotion in ("shock", "twist", "crisis") or any(w in text_sample for w in ("انهار", "فخ", "خسارة", "كارثة", "أفلس", "زلزال")):
        return "climax_urgent"
    if emotion in ("tension", "reveal", "revelation") or (total >= 4 and index >= total // 2):
        return "tension_rising"
    return "narrative_steady"


def get_gemini_tone_directive(tone_hint: str) -> str:
    return GEMINI_TONE_DIRECTIVES.get(tone_hint, GEMINI_TONE_DIRECTIVES["narrative_steady"])


def prepare_dual_track_scene_texts(
    scene: Dict[str, Any],
    index: int = 0,
    total: int = 1,
) -> Dict[str, str]:
    """
    Strictly splits a scene into:
      - `display_text`: clean readable text with Arabic numerals & proper hamza (subtitles/cards ONLY)
      - `tts_text`: vocalized phonetic text with Taa Marbuta protection (Gemini TTS ONLY)
      - `tone_hint`: expressive documentary voice-acting directive key
    """
    raw_display = str(
        scene.get("display_text")
        or scene.get("displayText")
        or scene.get("narration")
        or scene.get("tts_text")
        or scene.get("narration_tashkeel")
        or scene.get("spokenText")
        or ""
    ).strip()
    display_text = build_display_text(raw_display)

    raw_tts_source = str(
        scene.get("tts_text")
        or scene.get("narration_tashkeel")
        or scene.get("spokenText")
        or display_text
    ).strip()
    tone_hint = infer_scene_tone_hint(scene, index=index, total=total)
    tts_text = build_tts_text(raw_tts_source, tone_hint=tone_hint)

    return {
        "display_text": display_text,
        "tts_text": tts_text,
        "tone_hint": tone_hint,
    }


def preprocess_script_dual_track(script: Dict[str, Any]) -> Dict[str, Any]:
    """Mutates & returns script with strictly separated `display_text` and `tts_text` per scene."""
    scenes = script.get("scenes")
    if not isinstance(scenes, list):
        return script
    total = len(scenes)
    for idx, sc in enumerate(scenes):
        if not isinstance(sc, dict):
            continue
        split = prepare_dual_track_scene_texts(sc, index=idx, total=total)
        if split["display_text"]:
            sc["display_text"] = split["display_text"]
            sc["displayText"] = split["display_text"]
            sc["narration"] = split["display_text"]
        if split["tts_text"]:
            sc["tts_text"] = split["tts_text"]
            sc["narration_tashkeel"] = split["tts_text"]
            sc["spokenText"] = split["tts_text"]
        sc["tone_hint"] = split["tone_hint"]
    return script
