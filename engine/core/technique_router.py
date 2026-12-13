"""Semantic technique registry, extensible plugin router, and clean_typography safety fallback."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import re
from typing import Any, Callable, Mapping, Protocol, runtime_checkable

CONFIDENCE_FALLBACK_THRESHOLD: float = 0.80

TECHNIQUE_IDS: tuple[str, ...] = (
    "depth_parallax_3d",
    "noir_broll",
    "concept_physics",
    "svg_morph",
    "offline_3d_map",
    "world_3d_camera",
    "prosody_kinematics",
    "match_cut_whip_pan",
    "portrait_gaze_life",
    "kinetic_arabic_type",
    "zero_template_synth",
    "custom_art_world",
    "isolated_sfx_layer",
    "film_halation_35mm",
    "auto_reframe_shorts",
    "clean_typography",
    "archival_document_zoom",
)

_IMAGE_CLEAR_KEYS: tuple[str, ...] = (
    "mediaPath",
    "asset_ref",
    "assetRef",
    "imageUrl",
    "mediaUrl",
    "localPath",
    "backgroundAsset",
)


@dataclass(frozen=True)
class TechniqueDefinition:
    technique_id: str
    title: str
    category: str
    description: str
    requires_image_asset: bool
    supported_blueprints: tuple[str, ...]
    keywords: tuple[str, ...]
    component_hints: tuple[str, ...]
    priority: int = 50
    implemented: bool = True

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


TECHNIQUE_REGISTRY: dict[str, TechniqueDefinition] = {
    "depth_parallax_3d": TechniqueDefinition(
        technique_id="depth_parallax_3d",
        title="2.5D Depth Parallax Stage",
        category="spatial_camera",
        description="Multi-plane parallax stage isolating foreground figure or cut-out against atmospheric depth.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "parallax", "depth", "stage", "foreground", "backdrop", "crowd", "hall", "street",
            "مدينة", "شارع", "قاعة", "مشهد", "عمق", "مسرح", "واقع",
        ),
        component_hints=("DocumentaryPhotoFrame", "SplitPhilosophyScene", "RealityTensionScene", "T026", "T055"),
        priority=74,
    ),
    "noir_broll": TechniqueDefinition(
        technique_id="noir_broll",
        title="Noir Chiaroscuro B-Roll",
        category="archival_media",
        description="High-contrast dark editorial imagery veiled with directional vignette scrim for psychological tension.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "noir", "shadow", "dark", "fear", "manipulation", "illusion", "deception", "conflict",
            "خداع", "ظل", "صراع", "خوف", "تلاعب", "حقيقة", "توتر", "ضغط", "صدمة", "زيف",
        ),
        component_hints=("RealityTensionScene", "HookImpactScene", "ColdOpenHook", "DocumentaryPhotoFrame"),
        priority=76,
    ),
    "concept_physics": TechniqueDefinition(
        technique_id="concept_physics",
        title="Concept Physics & Quantitative Balance",
        category="kinetic_concept",
        description="Spring-driven comparison scales, counters, and proportional contrast rigs.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "percent", "%", "ratio", "stat", "number", "compare", "versus", "vs", "weight", "scale",
            "experiment", "voltage", "study", "data", "proof", "نسبة", "رقم", "إحصاء", "تجربة", "مقارنة",
            "مقابل", "ضعف", "أضعاف", "ميزان", "قانون",
        ),
        component_hints=(
            "AnimatedDataChart", "MetricComparisonSplit", "ComparisonScene", "StatTimelineScene",
            "AnticipatoryOdometer", "ProportionalGapShock", "KeyStatMonolith",
        ),
        priority=84,
    ),
    "svg_morph": TechniqueDefinition(
        technique_id="svg_morph",
        title="Vector Ink & Concept Morph",
        category="kinetic_concept",
        description="Deterministic Bezier ink paths, red underlines, highlights, and conceptual diagram transitions.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "process", "diagram", "cycle", "loop", "morph", "step", "blueprint", "method",
            "آلية", "خطوات", "دائرة", "تحول", "رابط", "مسار", "خطة", "تغيير",
        ),
        component_hints=("PracticalBlueprintScene", "ProcessChain", "RuleCard", "MechanismExplainer"),
        priority=70,
    ),
    "offline_3d_map": TechniqueDefinition(
        technique_id="offline_3d_map",
        title="Offline Cartographic Terrain",
        category="spatial_camera",
        description="Local cartographic vector terrain & geolocation zoom without network map APIs.",
        requires_image_asset=False,
        supported_blueprints=("athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "map", "city", "country", "empire", "battle", "border", "london", "paris", "cairo", "yale",
            "خريطة", "مدينة", "دولة", "حدود", "رحلة", "مكان",
        ),
        component_hints=("GeoMapPin", "MapFocus"),
        priority=65,
        implemented=False,
    ),
    "world_3d_camera": TechniqueDefinition(
        technique_id="world_3d_camera",
        title="Infinite Desk 3D Camera Pan",
        category="spatial_camera",
        description="Continuous camera pan and push-in across archival evidence spreads.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "camera", "overview", "timeline", "history", "chronology", "desk", "spread",
            "تاريخ", "تسلسل", "كاميرا", "رحلة", "عبر",
        ),
        component_hints=("ChapterPlate", "TimelineTrack", "SplitPhilosophyScene"),
        priority=68,
    ),
    "prosody_kinematics": TechniqueDefinition(
        technique_id="prosody_kinematics",
        title="Speech-Prosody Word Kinematics",
        category="editorial_typography",
        description="Syllable/word timestamp locked typography pulsing to vocal cadence.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "whisper", "cadence", "voice", "rhythm", "emphasis", "pause", "spoken",
            "همس", "إيقاع", "كلمة", "تشديد", "سؤال",
        ),
        component_hints=("PeakQuoteScene", "PauseDossierScene"),
        priority=72,
    ),
    "match_cut_whip_pan": TechniqueDefinition(
        technique_id="match_cut_whip_pan",
        title="Directional Match-Cut & Whip Pan",
        category="spatial_camera",
        description="Zero-gap kinetic whip transition preserving focal axis continuity across scenes.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "switch", "flip", "reframe", "suddenly", "twist", "instead", "contrast",
            "فجأة", "لكن", "بينما", "العكس", "التحول", "انقلاب", "انتقال",
        ),
        component_hints=("TwistCardScene", "MythVsRealitySplitWipe"),
        priority=75,
    ),
    "portrait_gaze_life": TechniqueDefinition(
        technique_id="portrait_gaze_life",
        title="Smart Portrait & Gaze Framing",
        category="portrait_subject",
        description="Face/eye focal-point locked framing ensuring eyes & head remain unclipped under kinetic drift.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "person", "portrait", "face", "thinker", "psychologist", "philosopher", "author",
            "leader", "human", "franklin", "milgram", "kahneman", "seneca", "stoic", "aristotle",
            "رجل", "امرأة", "شخص", "وجه", "عالم", "فيلسوف", "كاتب", "مفكر", "إنسان", "طبيب",
            "بنجامين", "سيكولوجي", "نفس",
        ),
        component_hints=("AuthorQuoteScene", "HookImpactScene", "DocumentaryPhotoFrame", "PortraitCutout"),
        priority=92,
    ),
    "kinetic_arabic_type": TechniqueDefinition(
        technique_id="kinetic_arabic_type",
        title="Kinetic Arabic Editorial Typography",
        category="editorial_typography",
        description="High-impact RTL display headlines, Frame-0 red ink stamps, and BiDi isolated callouts.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar"),
        keywords=(
            "hook", "question", "debate", "secret", "warning", "truth", "why", "rule",
            "لماذا", "كيف", "سر", "تحذير", "السؤال", "برأيك", "حقيقة", "قاعدة", "انتبه", "لغز", "مكشوف",
        ),
        component_hints=("HookImpactScene", "HookCardScene", "QuestionCardScene", "LoopTakeawayScene"),
        priority=88,
    ),
    "zero_template_synth": TechniqueDefinition(
        technique_id="zero_template_synth",
        title="Bespoke Scene Composition Synthesis",
        category="kinetic_concept",
        description="Custom bespoke React layout synthesis when domain metaphors exceed stock cards.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=("metaphor", "simulation", "paradox", "abstract", "تشبيه", "مفارقة", "محاكاة"),
        component_hints=("BespokeScene",),
        priority=58,
        implemented=False,
    ),
    "custom_art_world": TechniqueDefinition(
        technique_id="custom_art_world",
        title="Custom Art World Stage",
        category="archival_media",
        description="Unified world lighting palette and tactile paper/ink art direction.",
        requires_image_asset=True,
        supported_blueprints=("athar_youtube_ar", "documentary_longform_en"),
        keywords=("oil painting", "classical", "fresco", "museum", "gallery", "لوحة", "متحف", "كلاسيكي"),
        component_hints=("ArchivalFrame", "DocumentaryPhotoFrame"),
        priority=62,
        implemented=False,
    ),
    "isolated_sfx_layer": TechniqueDefinition(
        technique_id="isolated_sfx_layer",
        title="Visual Beat Cue Marker",
        category="cinematic_finish",
        description="Frame-accurate visual beat alignment synchronized read-only with existing sound markers.",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=("beat", "impact", "thud", "slam", "stinger", "ضربة", "ختم", "صدمة"),
        component_hints=("RubberStampSlam",),
        priority=60,
    ),
    "film_halation_35mm": TechniqueDefinition(
        technique_id="film_halation_35mm",
        title="35mm Film Halation & Vignette Grade",
        category="cinematic_finish",
        description="Subtle warm film halation, optical edge falloff, and seamless 18-frame loop unification.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "cinema", "film", "halation", "vintage", "1950", "1960", "archive", "memory",
            "سينما", "ذاكرة", "قديم", "زمن", "أرشيف",
        ),
        component_hints=("FullBleedBreatherScene", "DocumentaryPhotoFrame"),
        priority=66,
    ),
    "auto_reframe_shorts": TechniqueDefinition(
        technique_id="auto_reframe_shorts",
        title="Smart 9:16 Auto-Reframe",
        category="portrait_subject",
        description="Vertical 9:16 subject-locked reframe driven by OpenCV focalPoint inside TikTok safe bounds.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar",),
        keywords=(
            "shorts", "vertical", "tiktok", "reframe", "crop", "focus", "عمودي", "تركيز", "إطار",
        ),
        component_hints=("DocumentaryPhotoFrame", "RealWorldCardScene"),
        priority=78,
    ),
    "clean_typography": TechniqueDefinition(
        technique_id="clean_typography",
        title="Clean Charcoal Typography Plate",
        category="editorial_typography",
        description="Zero-clutter editorial typography plate over Athar Charcoal & Gold accents (mandatory safe fallback).",
        requires_image_asset=False,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "quote", "thesis", "insight", "minimal", "clean", "typography", "conclusion",
            "نص", "فكرة", "مقولة", "خلاصة", "رسالة", "حكمة",
        ),
        component_hints=("ThesisCallout", "ChapterPlate", "HeadlineFocus", "PeakQuoteScene", "PauseDossierScene"),
        priority=80,
    ),
    "archival_document_zoom": TechniqueDefinition(
        technique_id="archival_document_zoom",
        title="Archival Book & Document Zoom",
        category="archival_media",
        description="Highlighted manuscript, book citation card, or primary-source document under optical zoom.",
        requires_image_asset=True,
        supported_blueprints=("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en"),
        keywords=(
            "book", "paper", "document", "letter", "manuscript", "archive", "evidence", "dossier",
            "research", "journal", "study", "page", "citation",
            "كتاب", "وثيقة", "ملف", "ورقة", "مخطوطة", "دراسة", "بحث", "دليل", "مصدر", "مرجع",
        ),
        component_hints=("HighlightedDocument", "BookCitationCard", "BookCardScene", "EvidenceFileFolder"),
        priority=89,
    ),
}

assert set(TECHNIQUE_REGISTRY.keys()) == set(TECHNIQUE_IDS), "TECHNIQUE_REGISTRY must match all 17 TECHNIQUE_IDS"


@dataclass(frozen=True)
class TechniqueRoutingResult:
    technique_id: str
    confidence_score: float
    selection_reason: str
    fallback_applied: bool = False
    cleared_image_ref: bool = False
    matched_signals: tuple[str, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@runtime_checkable
class TechniquePlugin(Protocol):
    """Extensible plugin contract for wave upgrades adding custom technique matchers."""

    plugin_id: str
    technique_id: str

    def score_scene(self, scene_context: Mapping[str, Any]) -> tuple[float, str] | None:
        """Return (confidence_score in 0..1, selection_reason) or None if not matched."""
        ...


_REGISTERED_PLUGINS: list[TechniquePlugin] = []


def register_technique_plugin(plugin: TechniquePlugin) -> None:
    """Register a semantic routing plugin for an official technique ID."""
    if plugin.technique_id not in TECHNIQUE_REGISTRY:
        raise KeyError(
            f"Plugin '{plugin.plugin_id}' references unknown technique_id '{plugin.technique_id}'."
        )
    unregister_technique_plugin(plugin.plugin_id)
    _REGISTERED_PLUGINS.append(plugin)


def unregister_technique_plugin(identifier: str) -> None:
    """Remove plugin(s) matching plugin_id or technique_id."""
    global _REGISTERED_PLUGINS
    _REGISTERED_PLUGINS = [
        p
        for p in _REGISTERED_PLUGINS
        if p.plugin_id != identifier and p.technique_id != identifier
    ]


def list_technique_plugins() -> list[TechniquePlugin]:
    """Return a copy of registered semantic routing plugins."""
    return list(_REGISTERED_PLUGINS)


def clear_technique_plugins() -> None:
    """Clear all custom registered plugins (primarily for isolated tests)."""
    _REGISTERED_PLUGINS.clear()


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", text or "")
    cleaned = cleaned.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    return re.sub(r"\s+", " ", cleaned).strip().lower()


def _keyword_matches(haystack_norm: str, keyword: str) -> bool:
    kw_norm = _normalize_text(keyword)
    if not kw_norm:
        return False
    if kw_norm == "%":
        return "%" in haystack_norm
    if re.search(r"[\u0600-\u06FF]", kw_norm):
        return kw_norm in haystack_norm
    return bool(re.search(rf"\b{re.escape(kw_norm)}\b", haystack_norm))


def _apply_safe_fallback(
    candidate_id: str,
    confidence_score: float,
    selection_reason: str,
    matched_signals: list[str],
    asset_guard_passed: bool | None,
    has_image_candidate: bool,
) -> TechniqueRoutingResult:
    """Enforce confidence < 0.80 OR asset_guard rejection -> clean_typography."""
    tech_def = TECHNIQUE_REGISTRY[candidate_id]
    clamped_conf = round(max(0.0, min(1.0, float(confidence_score))), 3)

    if asset_guard_passed is False:
        reason = (
            f"Safe fallback to clean_typography: asset_guard rejected image candidate "
            f"(prior candidate={candidate_id}, score={clamped_conf:.2f}; {selection_reason})."
        )
        fallback_conf = min(clamped_conf, 0.75)
        return TechniqueRoutingResult(
            technique_id="clean_typography",
            confidence_score=fallback_conf,
            selection_reason=reason,
            fallback_applied=True,
            cleared_image_ref=True,
            matched_signals=tuple(matched_signals + ["asset_guard_rejected"]),
        )

    if clamped_conf < CONFIDENCE_FALLBACK_THRESHOLD:
        reason = (
            f"Safe fallback to clean_typography: confidence {clamped_conf:.2f} < "
            f"{CONFIDENCE_FALLBACK_THRESHOLD:.2f} for '{candidate_id}' ({selection_reason})."
        )
        return TechniqueRoutingResult(
            technique_id="clean_typography",
            confidence_score=clamped_conf,
            selection_reason=reason,
            fallback_applied=True,
            cleared_image_ref=bool(has_image_candidate or tech_def.requires_image_asset),
            matched_signals=tuple(matched_signals + ["below_confidence_threshold"]),
        )

    if tech_def.requires_image_asset and not has_image_candidate and asset_guard_passed is not True:
        reason = (
            f"Safe fallback to clean_typography: '{candidate_id}' requires verified image asset "
            f"but none was present ({selection_reason})."
        )
        return TechniqueRoutingResult(
            technique_id="clean_typography",
            confidence_score=round(min(clamped_conf, 0.78), 3),
            selection_reason=reason,
            fallback_applied=True,
            cleared_image_ref=True,
            matched_signals=tuple(matched_signals + ["missing_required_asset"]),
        )

    return TechniqueRoutingResult(
        technique_id=candidate_id,
        confidence_score=clamped_conf,
        selection_reason=selection_reason,
        fallback_applied=False,
        cleared_image_ref=False,
        matched_signals=tuple(matched_signals),
    )


def route_scene_technique(
    *,
    scene_text: str = "",
    headline: str = "",
    visual_prompt: str = "",
    component: str = "",
    archetype: str = "",
    blueprint_id: str = "athar_tiktok_ar",
    scene_index: int = 0,
    is_frame_zero: bool | None = None,
    has_image_candidate: bool = False,
    asset_guard_passed: bool | None = None,
    has_face: bool = False,
    entity_name: str = "",
    book_title: str = "",
    has_numbers_or_stats: bool | None = None,
    is_closing: bool = False,
    preferred_technique_id: str | None = None,
    explicit_confidence: float | None = None,
) -> TechniqueRoutingResult:
    """
    Semantically route a scene to one of the 17 registered Athar techniques,
    invoking registered plugins first and enforcing `confidence < 0.80 -> clean_typography`.
    """
    bp_key = blueprint_id if blueprint_id in ("athar_tiktok_ar", "athar_youtube_ar", "documentary_longform_en") else "athar_tiktok_ar"
    frame_zero = is_frame_zero if is_frame_zero is not None else (scene_index == 0)
    combined_text = " ".join(
        p for p in (scene_text, headline, visual_prompt, entity_name, book_title) if p
    )
    haystack_norm = _normalize_text(combined_text)
    comp_norm = (component or archetype or "").strip()

    if has_numbers_or_stats is None:
        has_numbers_or_stats = bool(re.search(r"\d+(?:\.\d+)?\s*(?:%|x|X|فولت|ثوان|دقائق|عام|سنة)?", combined_text))

    # 0. Explicit caller override + confidence inspection (used for strict guardrail checks)
    if preferred_technique_id and preferred_technique_id in TECHNIQUE_REGISTRY:
        score = explicit_confidence if explicit_confidence is not None else 0.90
        return _apply_safe_fallback(
            candidate_id=preferred_technique_id,
            confidence_score=score,
            selection_reason=f"Explicit technique '{preferred_technique_id}' evaluated at confidence {score:.2f}.",
            matched_signals=[f"explicit:{preferred_technique_id}"],
            asset_guard_passed=asset_guard_passed,
            has_image_candidate=has_image_candidate,
        )

    plugin_context: dict[str, Any] = {
        "scene_text": scene_text,
        "headline": headline,
        "visual_prompt": visual_prompt,
        "component": comp_norm,
        "blueprint_id": bp_key,
        "scene_index": scene_index,
        "is_frame_zero": frame_zero,
        "has_image_candidate": has_image_candidate,
        "asset_guard_passed": asset_guard_passed,
        "has_face": has_face,
        "entity_name": entity_name,
        "book_title": book_title,
        "has_numbers_or_stats": has_numbers_or_stats,
        "is_closing": is_closing,
    }

    # 1. Check registered plugins (highest score wins)
    best_plugin_result: tuple[str, float, str, list[str]] | None = None
    for plugin in _REGISTERED_PLUGINS:
        tech_def = TECHNIQUE_REGISTRY.get(plugin.technique_id)
        if tech_def is None or bp_key not in tech_def.supported_blueprints:
            continue
        res = plugin.score_scene(plugin_context)
        if res is None:
            continue
        p_score, p_reason = float(res[0]), str(res[1])
        if best_plugin_result is None or p_score > best_plugin_result[1]:
            best_plugin_result = (
                plugin.technique_id,
                p_score,
                f"[plugin:{plugin.plugin_id}] {p_reason}",
                [f"plugin:{plugin.plugin_id}"],
            )
    if best_plugin_result is not None:
        p_id, p_score, p_reason, p_signals = best_plugin_result
        if explicit_confidence is not None:
            p_score = explicit_confidence
        return _apply_safe_fallback(
            candidate_id=p_id,
            confidence_score=p_score,
            selection_reason=p_reason,
            matched_signals=p_signals,
            asset_guard_passed=asset_guard_passed,
            has_image_candidate=has_image_candidate,
        )

    # 2. If asset guard already rejected the image, never select an image-dependent technique
    image_usable = bool(has_image_candidate and asset_guard_passed is not False)

    # 3. Deterministic semantic scoring across all implemented/supported techniques
    candidates: list[tuple[float, str, str, list[str]]] = []

    def add_candidate(tech_id: str, base_score: float, reason: str, signals: list[str]) -> None:
        td = TECHNIQUE_REGISTRY[tech_id]
        if bp_key not in td.supported_blueprints:
            return
        if not td.implemented:
            return
        score = base_score
        if explicit_confidence is not None:
            score = explicit_confidence
        candidates.append((round(min(0.99, max(0.0, score)), 3), tech_id, reason, signals))

    # A. Portrait / face subject detected or clear biographical thinker cue + usable image
    if has_face and image_usable:
        add_candidate(
            "portrait_gaze_life",
            0.94,
            "Face/eye subject verified by visual guard; locking gaze focal-point framing.",
            ["face_detected", "asset_guard_ok"],
        )

    # B. Archival document / book citation / primary evidence
    archival_hits = [kw for kw in TECHNIQUE_REGISTRY["archival_document_zoom"].keywords if _keyword_matches(haystack_norm, kw)]
    if image_usable and (
        comp_norm in ("HighlightedDocument", "BookCitationCard", "BookCardScene", "EvidenceFileFolder")
        or bool(book_title.strip())
        or len(archival_hits) >= 1
    ):
        add_candidate(
            "archival_document_zoom",
            0.90 if (comp_norm in ("HighlightedDocument", "BookCitationCard", "BookCardScene") or book_title.strip()) else 0.85,
            f"Primary book/document evidence matched ({', '.join(archival_hits[:3]) or comp_norm or book_title}).",
            ["archival_evidence"] + archival_hits[:3],
        )

    # C. Quantitative data / contrast / physics / comparison
    stat_hits = [kw for kw in TECHNIQUE_REGISTRY["concept_physics"].keywords if _keyword_matches(haystack_norm, kw)]
    if comp_norm in ("AnimatedDataChart", "MetricComparisonSplit", "ComparisonScene", "StatTimelineScene") or (
        has_numbers_or_stats and len(stat_hits) >= 1
    ):
        add_candidate(
            "concept_physics",
            0.91 if comp_norm else 0.87,
            f"Quantitative comparison / physical ratio scene ({comp_norm or ', '.join(stat_hits[:3])}).",
            ["quantitative_physics"] + stat_hits[:2],
        )

    # D. Practical step blueprint / process flow
    morph_hits = [kw for kw in TECHNIQUE_REGISTRY["svg_morph"].keywords if _keyword_matches(haystack_norm, kw)]
    if comp_norm in ("PracticalBlueprintScene", "ProcessChain") or len(morph_hits) >= 2:
        add_candidate(
            "svg_morph",
            0.86,
            f"Structured conceptual sequence/steps detected ({comp_norm or ', '.join(morph_hits[:2])}).",
            ["svg_sequence"] + morph_hits[:2],
        )

    # E. Frame-0 hook / provocative Arabic question / Track-A kinetic display
    ar_hits = [kw for kw in TECHNIQUE_REGISTRY["kinetic_arabic_type"].keywords if _keyword_matches(haystack_norm, kw)]
    if bp_key in ("athar_tiktok_ar", "athar_youtube_ar") and (
        frame_zero
        or is_closing
        or comp_norm in ("HookImpactScene", "HookCardScene", "QuestionCardScene", "LoopTakeawayScene")
        or len(ar_hits) >= 1
    ):
        score = 0.92 if (frame_zero or is_closing) else 0.87
        if has_face and image_usable and frame_zero:
            # Prefer portrait_gaze_life if Frame 0 has a verified portrait face, else kinetic_arabic_type
            score -= 0.03
        add_candidate(
            "kinetic_arabic_type",
            score,
            f"Arabic kinetic editorial typography selected (frame_zero={frame_zero}, closing={is_closing}).",
            ["arabic_kinetic"] + ar_hits[:2],
        )

    # F. Psychological twist / match-cut
    whip_hits = [kw for kw in TECHNIQUE_REGISTRY["match_cut_whip_pan"].keywords if _keyword_matches(haystack_norm, kw)]
    if comp_norm in ("TwistCardScene",) or len(whip_hits) >= 2:
        add_candidate(
            "match_cut_whip_pan",
            0.85,
            f"Narrative inversion/twist cue detected ({comp_norm or ', '.join(whip_hits[:2])}).",
            ["whip_inversion"] + whip_hits[:2],
        )

    # G. Noir B-roll & 2.5D depth parallax when verified photograph is present
    if image_usable:
        noir_hits = [kw for kw in TECHNIQUE_REGISTRY["noir_broll"].keywords if _keyword_matches(haystack_norm, kw)]
        depth_hits = [kw for kw in TECHNIQUE_REGISTRY["depth_parallax_3d"].keywords if _keyword_matches(haystack_norm, kw)]
        if noir_hits:
            add_candidate(
                "noir_broll",
                0.86 if len(noir_hits) >= 2 else 0.83,
                f"Psychological tension cues paired with verified dark editorial imagery ({', '.join(noir_hits[:3])}).",
                ["noir_tension"] + noir_hits[:2],
            )
        if bp_key == "athar_tiktok_ar":
            add_candidate(
                "auto_reframe_shorts",
                0.83,
                "Verified raster imagery reframed to 9:16 TikTok safe container.",
                ["vertical_reframe", "asset_guard_ok"],
            )
        if depth_hits or asset_guard_passed is True:
            add_candidate(
                "depth_parallax_3d",
                0.84 if asset_guard_passed else 0.81,
                "Verified photographic plate staged on 2.5D multi-plane parallax rig.",
                ["depth_stage"] + depth_hits[:2],
            )

    # H. Clean editorial typography plate (no-image thesis/quote/safe default)
    clean_hits = [kw for kw in TECHNIQUE_REGISTRY["clean_typography"].keywords if _keyword_matches(haystack_norm, kw)]
    clean_score = 0.86 if (
        comp_norm in ("ChapterPlate", "ThesisCallout", "PeakQuoteScene", "PauseDossierScene")
        or len(clean_hits) >= 1
        or not has_image_candidate
    ) else 0.81
    add_candidate(
        "clean_typography",
        clean_score,
        "High-contrast editorial typography plate on Athar Charcoal canvas.",
        ["clean_typography_plate"] + clean_hits[:2],
    )

    # Pick highest confidence (with deterministic tie-break via registry priority)
    candidates.sort(
        key=lambda item: (item[0], TECHNIQUE_REGISTRY[item[1]].priority),
        reverse=True,
    )
    best_score, best_id, best_reason, best_signals = candidates[0]

    return _apply_safe_fallback(
        candidate_id=best_id,
        confidence_score=best_score,
        selection_reason=best_reason,
        matched_signals=best_signals,
        asset_guard_passed=asset_guard_passed,
        has_image_candidate=has_image_candidate,
    )


def apply_technique_routing_to_scene(
    scene: dict[str, Any],
    *,
    blueprint_id: str = "athar_tiktok_ar",
    scene_index: int = 0,
    asset_guard_passed: bool | None = None,
    has_face: bool = False,
    book_title: str = "",
    is_closing: bool = False,
    explicit_confidence: float | None = None,
    preferred_technique_id: str | None = None,
) -> TechniqueRoutingResult:
    """Mutate a mutable scene dict with technique_id, confidence_score, selection_reason, clearing invalid image refs on fallback."""
    has_image = any(bool(scene.get(k)) for k in _IMAGE_CLEAR_KEYS)
    text = str(
        scene.get("narrationText")
        or scene.get("spoken_text")
        or scene.get("subtext")
        or scene.get("text")
        or ""
    )
    headline = str(
        scene.get("hookHeadline")
        or scene.get("headline")
        or scene.get("cardHeadline")
        or scene.get("title")
        or ""
    )
    prompt = str(scene.get("imagePrompt") or scene.get("mediaPrompt") or scene.get("visual_prompt") or "")
    component = str(scene.get("component") or scene.get("archetype") or scene.get("type") or "")
    entity_name = str(scene.get("entity_name") or scene.get("entityName") or "")

    # Preserve pre-annotated numeric confidence if caller didn't override
    raw_conf = explicit_confidence
    if raw_conf is None and isinstance(scene.get("confidence_score"), (int, float)):
        raw_conf = float(scene["confidence_score"])
    raw_pref = preferred_technique_id
    if raw_pref is None and isinstance(scene.get("technique_id"), str) and scene["technique_id"] in TECHNIQUE_REGISTRY:
        if raw_conf is not None:
            raw_pref = scene["technique_id"]

    result = route_scene_technique(
        scene_text=text,
        headline=headline,
        visual_prompt=prompt,
        component=component,
        blueprint_id=blueprint_id,
        scene_index=scene_index,
        is_frame_zero=(scene_index == 0),
        has_image_candidate=has_image,
        asset_guard_passed=asset_guard_passed,
        has_face=has_face,
        entity_name=entity_name,
        book_title=book_title,
        is_closing=is_closing,
        preferred_technique_id=raw_pref,
        explicit_confidence=raw_conf,
    )

    scene["technique_id"] = result.technique_id
    scene["confidence_score"] = result.confidence_score
    scene["selection_reason"] = result.selection_reason

    if result.cleared_image_ref:
        for key in _IMAGE_CLEAR_KEYS:
            if key in scene and scene[key] is not None:
                scene[key] = None
        if isinstance(scene.get("assets"), list):
            for asset in scene["assets"]:
                if isinstance(asset, dict):
                    asset.pop("localPath", None)
                    asset.pop("filename", None)
                    asset.pop("focalPoint", None)
                    asset["rejected_fallback"] = "clean_typography"

    return result
