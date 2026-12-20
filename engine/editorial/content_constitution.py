"""Unified Editorial Constitution for Athar Studio («أثر»).

Defines the fixed editorial lens, mandatory narrative formula, 4 interconnected
content pillars (`brain_habits`, `decision_biases`, `rare_cases`,
`money_psychology`), anti-lecture validators, and prompt-injection builders
consumed by fact hunting, pitch court, and script generation.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import re
from typing import Any, Literal

PillarTag = Literal[
    "brain_habits",
    "decision_biases",
    "rare_cases",
    "money_psychology",
]

PILLAR_TAGS: tuple[PillarTag, ...] = (
    "brain_habits",
    "decision_biases",
    "rare_cases",
    "money_psychology",
)

FIXED_EDITORIAL_LENS: str = (
    "تشريح الآلية الخفية التي تحرّك البشر وتصنع الفارق بين النجاح والانهيار"
)

MANDATORY_NARRATIVE_FORMULA: str = (
    "لغز أو واقعة حقيقية موثّقة ⬅ تفسير علمي/نفسي ⬅ أداة عملية ترفع وعي المشاهد"
)

FORBIDDEN_LECTURE_POLICY: str = (
    "حظر أسلوب المحاضرات والتنمية البشرية التحفيزية المباشرة وتلقين قواعد الكتب"
)

_LECTURE_PHRASE_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"(?:^|\s)(?:يجب\s+عليك\s+أن|عليك\s+أن\s+تفعل|لازم\s+تكون|كن\s+ناجح[اًا])(?:\s|$)", "Direct prescriptive self-help lecturing"),
    (r"(?:^|\s)(?:تطوير\s+الذات\s+يبدأ|طوّر\s+نفسك|ثق\s+بنفسك\s+دائم[اًا]|لا\s+تستسلم\s+أبد[اًا])(?:\s|$)", "Motivational self-help cliché"),
    (r"(?:^|\s)(?:أهم\s+\d+\s+قواعد|خمس\s+نصائح\s+للنجاح|القانون\s+الأول\s+من\s+كتاب)(?:\s|$)", "Textbook rule lecturing"),
    (r"(?:^|\s)(?:believe\s+in\s+yourself|never\s+give\s+up|5\s+tips\s+for\s+success|self[- ]help\s+rule)(?:\s|$)", "Motivational self-help cliché (EN)"),
)


@dataclass(frozen=True)
class PillarDefinition:
    """Structured definition & live-query specification for an Athar content pillar."""

    tag: PillarTag
    title_ar: str
    title_en: str
    description_ar: str
    focus_areas_ar: tuple[str, ...]
    wikipedia_search_queries: tuple[str, ...]
    arxiv_search_queries: tuple[str, ...]
    psycarxiv_search_queries: tuple[str, ...]
    forbidden_angles_ar: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


CONTENT_PILLARS: dict[PillarTag, PillarDefinition] = {
    "brain_habits": PillarDefinition(
        tag="brain_habits",
        title_ar="الدماغ والعادات والتركيز",
        title_en="Brain, Habits & Focus",
        description_ar="الدماغ والعادات والتركيز (التسويف، الدوبامين، الانتباه، التعلّم).",
        focus_areas_ar=("التسويف", "الدوبامين", "الانتباه", "التعلّم", "تشكيل العادات"),
        wikipedia_search_queries=(
            "dopamine reward prediction error neuroscience",
            "procrastination temporal discounting psychology",
            "attentional blink cognitive psychology experiment",
            "habit loop basal ganglia neuroscience",
        ),
        arxiv_search_queries=(
            '(cat:q-bio.NC OR cat:cs.CY) AND (all:dopamine OR all:procrastination OR all:"attentional control" OR all:"habit formation")',
            'cat:q-bio.NC AND (all:"working memory" OR all:"cognitive load" OR all:"reward prediction")',
        ),
        psycarxiv_search_queries=(
            "procrastination dopamine",
            "habit formation attention",
            "cognitive fatigue focus",
        ),
        forbidden_angles_ar=(
            "نصائح تحفيزية عامة مثل استيقظ باكراً أو ثق بنفسك",
            "قوائم نصائح دراسية مدرسية دون آلية عصبية موثّقة",
        ),
    ),
    "decision_biases": PillarDefinition(
        tag="decision_biases",
        title_ar="هندسة القرار والانحيازات العقلية",
        title_en="Decision Architecture & Cognitive Biases",
        description_ar="هندسة القرار والانحيازات العقلية (القرار تحت الضغط، فخاخ العقل، التلاعب الذكي).",
        focus_areas_ar=("القرار تحت الضغط", "فخاخ العقل", "التلاعب الذكي", "الانحيازات المعرفية"),
        wikipedia_search_queries=(
            "framing effect cognitive bias experiment",
            "anchoring cognitive bias decision making",
            "sunk cost fallacy behavioral experiment",
            "choice blindness experiment Petter Johansson",
        ),
        arxiv_search_queries=(
            '(cat:econ.TH OR cat:cs.GT OR cat:stat.AP) AND (all:"cognitive bias" OR all:"decision making" OR all:"prospect theory" OR all:"heuristics")',
            'cat:cs.SI AND (all:persuasion OR all:manipulation OR all:"social influence")',
        ),
        psycarxiv_search_queries=(
            "cognitive bias decision making",
            "anchoring framing heuristics",
            "judgment under uncertainty",
        ),
        forbidden_angles_ar=(
            "سرد قواعد كتب القوة والتلاعب المحفوظة مثل قوانين القوة الـ 48",
            "نصائح تفاوض معلبة دون واقعة أو تجربة موثّقة",
        ),
    ),
    "rare_cases": PillarDefinition(
        tag="rare_cases",
        title_ar="التجارب النفسية والقضايا التاريخية/الواقعية النادرة",
        title_en="Rare Psychological Experiments & Historical Cases",
        description_ar="التجارب النفسية والقضايا التاريخية/الواقعية النادرة.",
        focus_areas_ar=("التجارب النفسية الميدانية", "القضايا التاريخية النادرة", "السلوك الجمعي المفاجئ"),
        wikipedia_search_queries=(
            "Robbers Cave experiment Muzafer Sherif",
            "Hawthorne effect psychological study",
            "Rosenhan experiment psychiatric hospitals",
            "Bystander effect Kitty Genovese psychology",
        ),
        arxiv_search_queries=(
            '(cat:physics.soc-ph OR cat:cs.SI) AND (all:"conformity" OR all:"collective behavior" OR all:"social dilemma" OR all:"obedience")',
            'cat:q-bio.NC AND (all:"split brain" OR all:"memory distortion" OR all:"placebo")',
        ),
        psycarxiv_search_queries=(
            "classic psychology experiment replication",
            "conformity obedience social psychology",
            "false memory behavioral case",
        ),
        forbidden_angles_ar=(
            "قصص خيالية غير موثّقة أو حكايات تنمية بشرية مكررة",
            "تكرار التجارب المستهلكة إذا وردت في آخر 15 حلقة",
        ),
    ),
    "money_psychology": PillarDefinition(
        tag="money_psychology",
        title_ar="سيكولوجية المال والاقتصاد والنجاح/الانهيار",
        title_en="Psychology of Money, Economics & Collapse",
        description_ar="سيكولوجية المال والاقتصاد والنجاح/الانهيار (بزاوية نفسية وسلوكية، لا نصائح استثمار تقليدية).",
        focus_areas_ar=("سيكولوجية المال", "الفقاعات والانهيارات", "سلوك الثروة والخسارة", "وهم الندرة والمكانة"),
        wikipedia_search_queries=(
            "South Sea Bubble behavioral economics",
            "tulip mania speculative bubble history",
            "ultimatum game behavioral economics",
            "Veblen good conspicuous consumption economics",
        ),
        arxiv_search_queries=(
            '(cat:econ.GN OR cat:econ.TH OR cat:q-fin.EC) AND (all:"behavioral economics" OR all:"loss aversion" OR all:"financial bubble" OR all:"herding")',
            'cat:physics.soc-ph AND (all:"wealth inequality" OR all:"market panic" OR all:"risk aversion")',
        ),
        psycarxiv_search_queries=(
            "behavioral economics money psychology",
            "scarcity mindset financial decision",
            "loss aversion economic behavior",
        ),
        forbidden_angles_ar=(
            "نصائح استثمار تقليدية مثل اشترِ أسهماً أو ادخر 20% من راتبك",
            "خطاب الثراء السريع والتحفيز المالي المباشر",
        ),
    ),
}


def validate_pillar_tag(pillar_tag: str) -> PillarTag:
    """Validate and return one of the 4 official Athar content pillar tags."""
    cleaned = (pillar_tag or "").strip().lower()
    if cleaned not in CONTENT_PILLARS:
        valid = ", ".join(PILLAR_TAGS)
        raise ValueError(f"Invalid pillar_tag '{pillar_tag}'. Expected one of: {valid}")
    return cleaned  # type: ignore[return-value]


def get_pillar_definition(pillar_tag: str) -> PillarDefinition:
    """Resolve the PillarDefinition for a valid pillar_tag."""
    validated = validate_pillar_tag(pillar_tag)
    return CONTENT_PILLARS[validated]


def list_pillars() -> list[PillarDefinition]:
    """Return all 4 Athar content pillars in canonical order."""
    return [CONTENT_PILLARS[tag] for tag in PILLAR_TAGS]


def validate_editorial_angle(text: str) -> tuple[bool, list[str]]:
    """
    Verify an editorial pitch/angle avoids banned motivational lecturing & textbook-rule phrasing.
    Returns (is_valid, violation_reasons).
    """
    cleaned = re.sub(r"\s+", " ", (text or "")).strip()
    if not cleaned:
        return False, ["Editorial angle text is empty."]
    violations: list[str] = []
    for pattern, reason in _LECTURE_PHRASE_PATTERNS:
        if re.search(pattern, cleaned, flags=re.IGNORECASE):
            violations.append(reason)
    return (len(violations) == 0), violations


def build_constitution_prompt_block(
    pillar_tag: str,
    blueprint_id: str | None = None,
) -> str:
    """
    Build the structured editorial constitution prompt block injected into
    fact hunting, pitch court, and script generation.
    """
    pillar = get_pillar_definition(pillar_tag)
    bp_line = f"- Active Blueprint: `{blueprint_id}`\n" if blueprint_id else ""
    focus = "، ".join(pillar.focus_areas_ar)
    forbidden = " | ".join(pillar.forbidden_angles_ar)
    return (
        "ATHAR EDITORIAL CONSTITUTION (MANDATORY FOR ALL EPISODES):\n"
        f"- Fixed Editorial Lens: \"{FIXED_EDITORIAL_LENS}\"\n"
        f"- Mandatory Narrative Formula: {MANDATORY_NARRATIVE_FORMULA}\n"
        f"- Strict Anti-Lecture Policy: {FORBIDDEN_LECTURE_POLICY}\n"
        f"{bp_line}"
        f"- Content Pillar (`{pillar.tag}`): {pillar.title_ar} — {pillar.description_ar}\n"
        f"- Pillar Focus Areas: {focus}\n"
        f"- Pillar-Specific Prohibitions: {forbidden}\n"
    )


_GENERIC_SELF_HELP_TOPIC_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"لماذا\s+يهرب\s+عقلك\s+من\s+الإنجاز", re.IGNORECASE),
    re.compile(r"فخ\s+الثلاث\s+ساعات", re.IGNORECASE),
    re.compile(r"كيف\s+(?:ترفع|تزيد|تضاعف)\s+(?:إنتاجيتك|تركيزك|ثقتك)", re.IGNORECASE),
    re.compile(r"كيف\s+تنجح\s+في\s+حياتك", re.IGNORECASE),
    re.compile(r"كيف\s+تتخلص\s+من\s+(?:التسويف|الكسل)", re.IGNORECASE),
    re.compile(r"(?:^|\s)(?:نصائح|خطوات|عادات)\s+(?:للنجاح|للإنجاز|للتركيز|للإنتاجية)", re.IGNORECASE),
    re.compile(r"تطوير\s+الذات\s+(?:والنجاح|السريع|اليومي)", re.IGNORECASE),
    re.compile(r"استيقظ\s+باكر[اًا]|اصحَ?\s+الفجر|قوة\s+الإرادة\s+لتحقيق", re.IGNORECASE),
    re.compile(r"\b(?:how\s+to\s+be\s+productive|stop\s+procrastinating|self[- ]help\s+tips|morning\s+routine)\b", re.IGNORECASE),
)

_DOCUMENTARY_ANCHOR_MARKER_RE = re.compile(
    r"(?:\b1[5-9]\d{2}\b|\b20[0-3]\d\b|تجربة|دراسة|جامعة|انهيار|فقاعة|بنك|قضية|أرشيف|وثائقي|مليون|مليار|توليب|بارينجز|أوكلاهوما|سوق)",
    re.IGNORECASE,
)


def is_generic_self_help_topic(topic: str) -> bool:
    """Return True when a topic reads like generic productivity/self-help advice without a concrete case study."""
    cleaned = re.sub(r"\s+", " ", str(topic or "")).strip()
    if not cleaned:
        return False
    has_doc_anchor = bool(_DOCUMENTARY_ANCHOR_MARKER_RE.search(cleaned))
    if any(pat.search(cleaned) for pat in _GENERIC_SELF_HELP_TOPIC_PATTERNS):
        return not has_doc_anchor
    return False


def reframe_youtube_topic_to_documentary(
    topic: str,
    pillar_tag: str = "rare_cases",
) -> tuple[str, str, bool]:
    """Enforce the 3-pillar documentary filter on YouTube topics.

    If a topic is generic productivity/self-help advice (e.g. 'فخ الثلاث ساعات لماذا يهرب عقلك من الإنجاز'),
    reframes it into a concrete historical, financial, or psychological case study anchored in a real event/study.
    Returns `(final_topic, resolved_pillar_tag, was_reframed)`.
    """
    cleaned = re.sub(r"\s+", " ", str(topic or "")).strip()
    if not is_generic_self_help_topic(cleaned):
        return cleaned, (pillar_tag if pillar_tag in CONTENT_PILLARS else "rare_cases"), False

    if re.search(r"مال|فلوس|ثروة|راتب|استثمار|ادخار|ديون|money|wealth", cleaned, re.IGNORECASE):
        reframed = (
            "قضية انهيار بنك بارينجز عام 1995: كيف أخفى متداول واحد خسارة 1.3 مليار دولار "
            "عبر الحساب السري 88888 بسبب فخ الهروب من الخسارة؟"
        )
        return reframed, "money_psychology", True
    if re.search(r"قرار|تفاوض|اجتماع|قوة|خداع|تلاعب|decision|bias", cleaned, re.IGNORECASE):
        reframed = (
            "دراسة كانيمان وتفرسكي حول انحياز التأطير عام 1981: كيف يغيّر صياغة الرقم الواحد "
            "قرار البشر العقلانيين تحت الضغط؟"
        )
        return reframed, "decision_biases", True
    # Default for procrastination/productivity/achievement traps -> documented psychology/neuroscience case study
    reframed = (
        "تجربة ستانفورد للتأجيل الزمني ونظام التنبؤ بالمكافأة في الدماغ: لماذا يختار الإنسان العاقل "
        "المكسب الفوري الأصغر حتى عندما يعرف تكلفة الانهيار لاحقاً؟"
    )
    return reframed, "brain_habits", True
