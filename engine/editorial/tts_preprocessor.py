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

GEMINI_TONE_DIRECTIVES: Dict[str, str] = {
    "hook_intriguing": (
        "اقرأ بصوت وثائقي رجالي عميق، دافئ ومشوّق، بنبرة فضول ذكية تكشف لغزاً حقيقياً "
        "من أول ثانية، بإيقاع متماسك وطبيعي بدون تصنّع أو تباطؤ ممل، مع نبرة إيقاف طبيعية عند الفواصل."
    ),
    "narrative_steady": (
        "اقرأ بصوت راوٍ وثائقي عربي رصين ومتمكّن (بأسلوب التحقيقات السينمائية الحديثة)، "
        "بطبقات صوتية طبيعية وحية، مع مخارج حروف واضحة، ووقفات تنفّس قصيرة عند الفواصل والنقاط دون قراءة آلية."
    ),
    "tension_rising": (
        "اقرأ بنبرة استقصائية متصاعدة التوتر تدريجياً، كأنك تكشف تفاصيل خفيّة تتسارع نحو أزمة وشيكة، "
        "مع إبراز الأرقام والتحوّلات المفصلية بوضوح وحسم إنساني طبيعي."
    ),
    "climax_urgent": (
        "اقرأ بنبرة حاسمة عالية التركيز والشدّة الدرامية المتزنة في لحظة الذروة والانهيار، "
        "بصوت عميق واضح الحروف دون صراخ ودون إسراع يبتلع الكلمات."
    ),
    "reflection_calm": (
        "اقرأ بصوت هادئ عميق وحكيم، بنبرة تأمّل واستخلاص درس عملي عميق يبقى في ذهن المشاهد، "
        "مع تباطؤ طفيف وواضح في الجملة الختامية."
    ),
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
    (re.compile(r"(?:\bLondon\b|لندن)", re.IGNORECASE), "لَنْدَن"),
    (re.compile(r"(?:\bKobe\b|كوبي)", re.IGNORECASE), "كُوبِي"),
    (re.compile(r"(?:\bTokyo\b|طوكيو)", re.IGNORECASE), "طُوكْيُو"),
    (re.compile(r"(?:\bSIMEX\b)", re.IGNORECASE), "سِيمِكس"),
    (re.compile(r"(?:\bNASDAQ\b|ناسداك)", re.IGNORECASE), "نَاسْدَاك"),
    (re.compile(r"(?:\bIMF\b)", re.IGNORECASE), "صُنْدُوق النَّقْدِ الدَّوْلِي"),
]

# Common documentary lexical vocalizations (sent ONLY to TTS)
LEXICAL_VOCALIZATION_MAP: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bبانهيار\s+كامل\b"), "بانهيارٍ كاملٍ"),
    (re.compile(r"\bقاعدة\s+المراقب\b"), "قاعدةَ المراقب"),
    (re.compile(r"\bضاعف\s+الرهان\b"), "ضاعفَ الرهان"),
    (re.compile(r"\bخلال\s+ساعات\b"), "خلالَ ساعاتٍ"),
    (re.compile(r"\bدون\s+علم\b"), "دونَ علمٍ"),
    (re.compile(r"\bفي\s+السر\b"), "في السِّرّ"),
]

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

    # Preposition 'علي' -> 'على' ONLY in clear prepositional context (never mangling person 'علي')
    s = _ALA_PREPOSITION_CONTEXT_RE.sub(lambda m: f"على {m.group(1)}", s)
    s = _ILA_PREPOSITION_CONTEXT_RE.sub(lambda m: f"إلى {m.group(1)}", s)
    s = _HATTA_RE.sub("حتى", s)
    s = _MATA_RE.sub("متى", s)
    s = _LADAY_RE.sub("لدى", s)

    # Clean punctuation spacing
    s = re.sub(r"\s+([،.؛!؟:…])", r"\1", s)
    s = re.sub(r"([،؛:])([^\s\d،.؛!؟:…])", r"\1 \2", s)
    return re.sub(r"\s+", " ", s).strip()


def _normalize_western_digits(text: str) -> str:
    trans = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
    return text.translate(trans)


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

    # 3. Percentages e.g. 85% or 12.5%
    def _repl_pct(m: re.Match[str]) -> str:
        num_str = m.group(1)
        if "." in num_str:
            whole, frac = num_str.split(".", 1)
            return f"{int_to_arabic_words(int(whole))} فاصلة {int_to_arabic_words(int(frac))} في المئة"
        return f"{int_to_arabic_words(int(num_str))} في المئة"

    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*[%٪]", _repl_pct, s)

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

    # Apply foreign proper noun phonetics first so Latin acronyms don't remain unpronounced
    for pat, repl in PHONETIC_PROPER_NOUN_MAP:
        s = pat.sub(repl, s)

    # Expand numbers & currencies to natural spoken Arabic
    s = _expand_numbers_for_tts(s)

    # Apply targeted lexical vocalizations
    for pat, repl in LEXICAL_VOCALIZATION_MAP:
        s = pat.sub(repl, s)

    # Protect Taa Marbuta at pauses so it sounds breathy '-ah', never harsh '-t'
    s = protect_taa_marbuta_before_pauses(s)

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
