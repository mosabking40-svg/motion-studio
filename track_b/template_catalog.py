"""Python mirror of the 200-template Track-B Visual Engine catalog (T001-T200).

Maintains 100% metadata parity with:
- ``src/visual_engine/registryPart1.ts`` (T001-T100)
- ``src/visual_engine/registryPart2.ts`` (T101-T200)
- ``src/visual_engine/registry.ts`` (unified registry)

Provides:
- ``TEMPLATE_CATALOG``: ordered dictionary mapping ``T001``..``T200`` -> ``TemplateSpec``
- ``CHANNEL_VISUAL_DNA_PRESETS`` (#98): ``deep_psychology``, ``curious_minds``, ``athar_dossier``
- ``resolve_channel_visual_dna`` (#98): channel slug -> DNA preset name
- ``select_semantic_psychology_template`` (#96, #97, #74): narrative-intent matching
  with strict 10-scene anti-repetition window, zero consecutive families, and spatial balance.
"""

from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any, Literal, Sequence

TemplateGroup = Literal["documentary", "psychological"]
TemplateLayoutSlot = Literal["left", "right", "center", "split", "full_bleed"]
AccentRole = Literal["gold", "red", "neutral"]
SpringMood = Literal["impact", "editorial", "contemplative"]
TransitionStyle = Literal[
    "whip_pan",
    "geometric_mask_wipe",
    "file_folder_slide",
    "clean_cut",
]
TactileAttachment = Literal[
    "masking_tape_top",
    "masking_tape_corners",
    "masking_tape_diagonal",
    "paperclip",
    "pushpin",
    "none",
]
ChannelVisualDNA = Literal["deep_psychology", "curious_minds", "athar_dossier"]

SPATIAL_BALANCE_ROTATION: tuple[TemplateLayoutSlot, ...] = (
    "right",
    "left",
    "center",
    "split",
    "full_bleed",
)

TEMPLATE_ID_RE = re.compile(r"^T(?:00[1-9]|0[1-9]\d|1\d\d|200)$")


@dataclass(frozen=True)
class TemplateSpec:
    """Immutable metadata entry mirroring TypeScript ``TemplateDefinition``."""

    id: str
    name: str
    group: TemplateGroup
    family: str
    archetype_id: str
    layout_slot: TemplateLayoutSlot
    accent_role: AccentRole
    default_spring: SpringMood
    default_transition: TransitionStyle
    default_attachment: TactileAttachment
    tilt_deg: float
    description: str

    def __getitem__(self, key: str) -> Any:
        try:
            return getattr(self, key)
        except AttributeError as exc:
            raise KeyError(key) from exc

    def get(self, key: str, default: Any = None) -> Any:
        return getattr(self, key, default)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "group": self.group,
            "family": self.family,
            "archetype_id": self.archetype_id,
            "layout_slot": self.layout_slot,
            "accent_role": self.accent_role,
            "default_spring": self.default_spring,
            "default_transition": self.default_transition,
            "default_attachment": self.default_attachment,
            "tilt_deg": self.tilt_deg,
            "description": self.description,
        }


@dataclass(frozen=True)
class _ArchetypeBlueprint:
    archetype_id: str
    family: str
    base_name: str
    group: TemplateGroup
    primary_slots: tuple[
        TemplateLayoutSlot,
        TemplateLayoutSlot,
        TemplateLayoutSlot,
        TemplateLayoutSlot,
    ]
    summary: str


@dataclass(frozen=True)
class _FlavorSpec:
    suffix: str
    spring: SpringMood
    attachment: TactileAttachment
    transition_style: TransitionStyle
    tilt_deg: float
    accent_role: AccentRole
    flavor_desc: str


_DOC_BLUEPRINTS: tuple[_ArchetypeBlueprint, ...] = (
    _ArchetypeBlueprint(
        "DossierHeroTitle",
        "Opening & Title Architecture",
        "Dossier Hero Title",
        "documentary",
        ("center", "left", "full_bleed", "right"),
        "Framed dossier cover plate with kinetic serif headline and hairline rule",
    ),
    _ArchetypeBlueprint(
        "EvidenceFileFolder",
        "Archival File Systems",
        "Evidence File Folder",
        "documentary",
        ("right", "left", "split", "center"),
        "Tabbed evidence folder pairing numbered findings with visual exhibit slot",
    ),
    _ArchetypeBlueprint(
        "NewspaperArchiveCutout",
        "Print & Press Exhibits",
        "Newspaper Archive Cutout",
        "documentary",
        ("right", "left", "split", "center"),
        "Torn archival newsprint clipping with highlighted excerpt and editorial analysis",
    ),
    _ArchetypeBlueprint(
        "BookReferenceStage",
        "Monograph & Citation",
        "Book Reference Stage",
        "documentary",
        ("left", "right", "split", "center"),
        "2.5D hardcover monograph mockup beside structured quote and commentary",
    ),
    _ArchetypeBlueprint(
        "SymmetricSplitDuel",
        "Contrast & Dialectics",
        "Symmetric Split Duel",
        "psychological",
        ("split", "center", "left", "right"),
        "Dual-column symmetrical comparison anchored by central VS divider badge",
    ),
    _ArchetypeBlueprint(
        "ThreeCardProximityGrid",
        "Structured Evidence Grids",
        "Three-Card Proximity Grid",
        "psychological",
        ("center", "split", "full_bleed", "left"),
        "Three proximity-grouped dossier cards revealing sequential analytical pillars",
    ),
    _ArchetypeBlueprint(
        "TimelineChronicleStrip",
        "Chronology & Causality",
        "Timeline Chronicle Strip",
        "documentary",
        ("center", "full_bleed", "left", "right"),
        "Animated chronological axis highlighting historical turning points in monospace badges",
    ),
    _ArchetypeBlueprint(
        "MapCoordinateDossier",
        "Spatial & Field Telemetry",
        "Map Coordinate Dossier",
        "documentary",
        ("left", "right", "split", "center"),
        "Topographic coordinate reticle pinned beside field intelligence narrative",
    ),
    _ArchetypeBlueprint(
        "ArchivalPhotoPinboard",
        "Visual Pinboard Exhibits",
        "Archival Photo Pinboard",
        "documentary",
        ("left", "right", "center", "split"),
        "Tactile pinned archival print with red-thread framing and gaze alignment",
    ),
    _ArchetypeBlueprint(
        "KeyStatMonolith",
        "Empirical Data Anchors",
        "Key Stat Monolith",
        "psychological",
        ("left", "center", "right", "full_bleed"),
        "Spring-animated monumental statistic enclosed in closure corner brackets",
    ),
    _ArchetypeBlueprint(
        "EditorialQuoteFrame",
        "Monograph & Citation",
        "Editorial Quote Frame",
        "psychological",
        ("center", "left", "right", "full_bleed"),
        "Oversized typographic quotation mark framing authoritative psychological thesis",
    ),
    _ArchetypeBlueprint(
        "SubjectBriefCard",
        "Profile & Case Studies",
        "Subject Brief Card",
        "documentary",
        ("left", "right", "split", "center"),
        "Gaze-aligned subject portrait alongside case classification and behavioral brief",
    ),
    _ArchetypeBlueprint(
        "ProcessFlowChain",
        "Chronology & Causality",
        "Process Flow Chain",
        "psychological",
        ("center", "split", "full_bleed", "left"),
        "Three-stage causal chain linked by animated continuity arc arrows",
    ),
    _ArchetypeBlueprint(
        "ChecklistEvidenceSheet",
        "Print & Press Exhibits",
        "Checklist Evidence Sheet",
        "documentary",
        ("center", "left", "right", "split"),
        "Torn archival inspection sheet with sequential spring-driven verification ticks",
    ),
    _ArchetypeBlueprint(
        "AnnotatedDocumentPage",
        "Print & Press Exhibits",
        "Annotated Document Page",
        "documentary",
        ("center", "left", "right", "full_bleed"),
        "Deckle-edged primary source page with exhibit stamp and highlighted margin block",
    ),
    _ArchetypeBlueprint(
        "CaseNumberIntroSlate",
        "Opening & Title Architecture",
        "Case Number Intro Slate",
        "documentary",
        ("center", "full_bleed", "left", "right"),
        "Cold-open classification stamp slate with high-impact kinetic title reveal",
    ),
    _ArchetypeBlueprint(
        "HeadlineCalloutBanner",
        "Editorial Emphasis",
        "Headline Callout Banner",
        "psychological",
        ("full_bleed", "left", "center", "right"),
        "Dominant horizontal callout band anchored by thick directional accent rail",
    ),
    _ArchetypeBlueprint(
        "TwoColumnEvidenceMatrix",
        "Contrast & Dialectics",
        "Two-Column Evidence Matrix",
        "psychological",
        ("split", "center", "left", "right"),
        "Structured comparative evidence table contrasting surface claims against reality",
    ),
    _ArchetypeBlueprint(
        "HistoricalDateMarker",
        "Chronology & Causality",
        "Historical Date Marker",
        "documentary",
        ("left", "right", "center", "split"),
        "Monumental archival year anchor paired with narrative turning-point brief",
    ),
    _ArchetypeBlueprint(
        "SourceCitationSlip",
        "Monograph & Citation",
        "Source Citation Slip",
        "documentary",
        ("center", "right", "left", "split"),
        "Paperclip-secured library reference card presenting primary source quotation",
    ),
    _ArchetypeBlueprint(
        "LayeredStackCards",
        "Visual Pinboard Exhibits",
        "Layered Stack Cards",
        "psychological",
        ("center", "left", "right", "full_bleed"),
        "Multi-layered staggered dossier stack conveying physical archival depth",
    ),
    _ArchetypeBlueprint(
        "MinimalBreatherCanvas",
        "Cognitive Reset & Pacing",
        "Minimal Breather Canvas",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "High-whitespace contemplative reset plate stripping away clutter before key turn",
    ),
    _ArchetypeBlueprint(
        "VerdictSummaryDossier",
        "Synthesis & Resolution",
        "Verdict Summary Dossier",
        "documentary",
        ("center", "left", "right", "split"),
        "Executive closing verdict plate stamped with crimson audit seal and takeaways",
    ),
    _ArchetypeBlueprint(
        "SideBySidePortraitPair",
        "Profile & Case Studies",
        "Side-by-Side Portrait Pair",
        "psychological",
        ("split", "center", "left", "right"),
        "Dual gaze-aligned subject frames facing inward across central comparison badge",
    ),
    _ArchetypeBlueprint(
        "ClosingThesisPlate",
        "Synthesis & Resolution",
        "Closing Thesis Plate",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Zeigarnik-resolving closing plate with contemplative spring settle and hairline rules",
    ),
)

_DOC_FLAVORS: tuple[_FlavorSpec, ...] = (
    _FlavorSpec(
        "Impact Gold",
        "impact",
        "masking_tape_top",
        "whip_pan",
        -0.9,
        "gold",
        "Sharp impact entrance with whip-pan sweep, top masking tape, and 5-frame impact shake",
    ),
    _FlavorSpec(
        "Crimson Exhibit",
        "editorial",
        "pushpin",
        "geometric_mask_wipe",
        1.2,
        "red",
        "Investigation crimson accent with angled geometric gold-edge wipe and overhead pushpin",
    ),
    _FlavorSpec(
        "Archival Desk",
        "editorial",
        "paperclip",
        "file_folder_slide",
        -1.3,
        "gold",
        "Tactile folder slide onto the desk secured by metallic corner paperclip",
    ),
    _FlavorSpec(
        "Contemplative Slate",
        "contemplative",
        "masking_tape_corners",
        "clean_cut",
        0.6,
        "neutral",
        "Soft contemplative spring settle with slow zoom-out drift and corner masking tape",
    ),
)

_PSYCH_BLUEPRINTS: tuple[_ArchetypeBlueprint, ...] = (
    _ArchetypeBlueprint(
        "OpenLoopUnsolvedHook",
        "Zeigarnik & Pattern Interrupts",
        "Open-Loop Unsolved Hook",
        "psychological",
        ("center", "left", "full_bleed", "right"),
        "Zeigarnik cognitive tension opener stamped with UNSOLVED audit badge",
    ),
    _ArchetypeBlueprint(
        "RedactedBarReveal",
        "Zeigarnik & Pattern Interrupts",
        "Redacted Bar Reveal",
        "psychological",
        ("center", "left", "right", "full_bleed"),
        "Black censorship bar sliding away to expose classified truth phrase",
    ),
    _ArchetypeBlueprint(
        "OdometerShockStat",
        "Behavioral Quantitative Shock",
        "Odometer Shock Stat",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Anticipatory rolling digit odometer snapping onto empirical figure",
    ),
    _ArchetypeBlueprint(
        "GoalGradientChapterTrack",
        "Retention & Progress Cues",
        "Goal-Gradient Chapter Track",
        "psychological",
        ("center", "left", "split", "full_bleed"),
        "Goal-proximity progress bar framing sequential psychological insights",
    ),
    _ArchetypeBlueprint(
        "TeaserNextChapterCard",
        "Retention & Progress Cues",
        "Teaser Next-Chapter Card",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Curiosity-bridge chapter teaser with closure brackets and diagonal sheen",
    ),
    _ArchetypeBlueprint(
        "IncompleteThreeSlotList",
        "Zeigarnik & Pattern Interrupts",
        "Incomplete Three-Slot List",
        "psychological",
        ("center", "left", "right", "split"),
        "Three numbered dossier slots filling sequentially to sustain tension",
    ),
    _ArchetypeBlueprint(
        "SilhouetteToRevealStage",
        "Perceptual Spotlight & Reveal",
        "Silhouette-to-Reveal Stage",
        "psychological",
        ("left", "right", "split", "center"),
        "Shadowed figure emerging into full selective-color documentary illumination",
    ),
    _ArchetypeBlueprint(
        "CliffhangerCrashGraph",
        "Behavioral Quantitative Shock",
        "Cliffhanger Crash Graph",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Ascending trend line pausing for suspense before plunging onto crimson node",
    ),
    _ArchetypeBlueprint(
        "RedStringEvidenceBoard",
        "Investigative Evidence Cinema",
        "Red-String Evidence Board",
        "psychological",
        ("full_bleed", "center", "split", "left"),
        "Pinned evidence wall linked by animated red string with camera zoom onto climax",
    ),
    _ArchetypeBlueprint(
        "MythVsRealitySplitWipe",
        "Cognitive Contrast & Reframing",
        "Myth-vs-Reality Split Wipe",
        "psychological",
        ("split", "center", "left", "right"),
        "Sliding split-wipe invalidating myth card and unveiling verified mechanism",
    ),
    _ArchetypeBlueprint(
        "SpotlightEvidenceFocus",
        "Perceptual Spotlight & Reveal",
        "Spotlight Evidence Focus",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "75% surround-dimmed radial spotlight with rack-focus sharp landing",
    ),
    _ArchetypeBlueprint(
        "MagnifierDocumentScan",
        "Perceptual Spotlight & Reveal",
        "Magnifier Document Scan",
        "psychological",
        ("right", "left", "center", "split"),
        "Gliding brass magnifier loupe inspecting highlighted archival line",
    ),
    _ArchetypeBlueprint(
        "RedInkVerdictSlam",
        "Investigative Evidence Cinema",
        "Red-Ink Verdict Slam",
        "psychological",
        ("center", "left", "right", "full_bleed"),
        "High-stiffness impact stamp slam paired with animated crimson ink stroke",
    ),
    _ArchetypeBlueprint(
        "SelectiveColorPopFrame",
        "Perceptual Spotlight & Reveal",
        "Selective Color-Pop Frame",
        "psychological",
        ("left", "right", "split", "center"),
        "Monochrome background opening a warm film-LUT color window on subject",
    ),
    _ArchetypeBlueprint(
        "VisualAnchorContrast",
        "Cognitive Contrast & Reframing",
        "Visual Anchor Contrast",
        "psychological",
        ("split", "center", "left", "right"),
        "Baseline anchor shrinking aside as shock statistic slams into foreground",
    ),
    _ArchetypeBlueprint(
        "LossAversionWarningPlate",
        "Cognitive Contrast & Reframing",
        "Loss-Aversion Warning Plate",
        "psychological",
        ("center", "left", "right", "full_bleed"),
        "Crimson loss-framing dossier anchored by downward animated risk vector",
    ),
    _ArchetypeBlueprint(
        "ProportionalGapShock",
        "Behavioral Quantitative Shock",
        "Proportional Gap Shock",
        "psychological",
        ("center", "split", "left", "right"),
        "Area-proportional SVG circles or bars exposing true magnitude disparity",
    ),
    _ArchetypeBlueprint(
        "LocalRoutePinDropMap",
        "Investigative Evidence Cinema",
        "Local Route Pin-Drop Map",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Local SVG topographic reticle tracing dotted path to spring pin-drop",
    ),
    _ArchetypeBlueprint(
        "HorizontalTimelineSweep",
        "Retention & Progress Cues",
        "Horizontal Timeline Sweep",
        "psychological",
        ("full_bleed", "center", "left", "right"),
        "Scrolling year ribbon gliding across desk and magnifying pivotal turning point",
    ),
    _ArchetypeBlueprint(
        "CauseEffectMechanismFlow",
        "Cognitive Contrast & Reframing",
        "Cause-Effect Mechanism Flow",
        "psychological",
        ("center", "split", "full_bleed", "left"),
        "Directional behavioral flowchart linked by progressively drawn SVG arrows",
    ),
    _ArchetypeBlueprint(
        "IcebergDepthReveal",
        "Perceptual Spotlight & Reveal",
        "Iceberg Depth Reveal",
        "psychological",
        ("center", "split", "left", "right"),
        "Surface-to-subsurface tiered diagram diving into hidden cognitive drivers",
    ),
    _ArchetypeBlueprint(
        "ProbabilityGaugeDial",
        "Behavioral Quantitative Shock",
        "Probability Gauge Dial",
        "psychological",
        ("left", "right", "center", "split"),
        "Circular radial probability dial sweeping to monospace percentage readout",
    ),
    _ArchetypeBlueprint(
        "RadarMatrixBreakdown",
        "Behavioral Quantitative Shock",
        "Radar Matrix Breakdown",
        "psychological",
        ("left", "right", "split", "center"),
        "Multi-axis psychological radar polygon paired with staggered insight chunks",
    ),
    _ArchetypeBlueprint(
        "IsotypeHumanStatGrid",
        "Behavioral Quantitative Shock",
        "Isotype Human Stat Grid",
        "psychological",
        ("center", "full_bleed", "left", "right"),
        "Ten minimalist SVG human silhouettes lighting up sequentially in crimson",
    ),
    _ArchetypeBlueprint(
        "AcademicAuthorityDossier",
        "Investigative Evidence Cinema",
        "Academic Authority Dossier",
        "psychological",
        ("split", "left", "right", "center"),
        "Full credibility stage uniting subject card, academic paper, typewriter stamp & watermark",
    ),
)

_PSYCH_FLAVORS: tuple[_FlavorSpec, ...] = (
    _FlavorSpec(
        "Pattern Interrupt",
        "impact",
        "pushpin",
        "whip_pan",
        -1.0,
        "red",
        "High-impact pattern interrupt with 5-frame shake, whip-pan, and crimson urgency",
    ),
    _FlavorSpec(
        "Gold Focus",
        "editorial",
        "masking_tape_top",
        "geometric_mask_wipe",
        0.9,
        "gold",
        "Editorial gold salience with angled mask wipe and top masking tape",
    ),
    _FlavorSpec(
        "Case Slide",
        "editorial",
        "paperclip",
        "file_folder_slide",
        -1.2,
        "gold",
        "Dossier slide onto desk secured by metallic corner paperclip",
    ),
    _FlavorSpec(
        "Deep Tension",
        "contemplative",
        "masking_tape_diagonal",
        "clean_cut",
        0.7,
        "neutral",
        "Deliberate zoom-out drift with soft contemplative spring and diagonal tape",
    ),
)


def _pad_template_id(num: int) -> str:
    return f"T{num:03d}"


def _build_catalog() -> dict[str, TemplateSpec]:
    catalog: dict[str, TemplateSpec] = {}
    seq = 1

    for a_idx, bp in enumerate(_DOC_BLUEPRINTS):
        for p_idx in range(len(_DOC_FLAVORS)):
            flavor = _DOC_FLAVORS[(a_idx + p_idx) % len(_DOC_FLAVORS)]
            attachment: TactileAttachment = flavor.attachment
            attachment_note = ""
            if a_idx % 3 == 1 and flavor.attachment == "masking_tape_top":
                attachment = "masking_tape_diagonal"
                attachment_note = " (diagonal masking tape anchors)"
            elif (
                bp.archetype_id == "MinimalBreatherCanvas"
                and flavor.spring == "contemplative"
            ):
                attachment = "none"
                attachment_note = " (clean borderless frame)"

            tilt_sign = 1 if (a_idx + p_idx) % 2 == 0 else -1
            tilt_mag = min(1.4, abs(flavor.tilt_deg))
            if bp.archetype_id in ("MinimalBreatherCanvas", "ClosingThesisPlate"):
                tilt_deg = round(tilt_sign * 0.4, 1)
            else:
                tilt_deg = round(tilt_sign * tilt_mag, 1)

            tid = _pad_template_id(seq)
            if p_idx == 1 and bp.group == "documentary":
                group: TemplateGroup = "psychological"
            elif p_idx == 3 and bp.group == "psychological":
                group = "documentary"
            else:
                group = bp.group

            catalog[tid] = TemplateSpec(
                id=tid,
                name=f"{bp.base_name} \u2014 {flavor.suffix}",
                group=group,
                family=bp.family,
                archetype_id=bp.archetype_id,
                layout_slot=bp.primary_slots[p_idx],
                accent_role=flavor.accent_role,
                default_spring=flavor.spring,
                default_transition=flavor.transition_style,
                default_attachment=attachment,
                tilt_deg=tilt_deg,
                description=f"{bp.summary}. {flavor.flavor_desc}{attachment_note}.",
            )
            seq += 1

    for a_idx, bp in enumerate(_PSYCH_BLUEPRINTS):
        for p_idx in range(len(_PSYCH_FLAVORS)):
            flavor = _PSYCH_FLAVORS[(a_idx + p_idx) % len(_PSYCH_FLAVORS)]
            tilt_sign = 1 if (a_idx + p_idx) % 2 == 0 else -1
            tilt_deg = round(tilt_sign * min(1.4, abs(flavor.tilt_deg)), 1)
            tid = f"T{seq}"
            attachment = (
                "masking_tape_corners"
                if (p_idx == 3 and a_idx % 2 == 0)
                else flavor.attachment
            )

            catalog[tid] = TemplateSpec(
                id=tid,
                name=f"{bp.base_name} \u2014 {flavor.suffix}",
                group="psychological",
                family=bp.family,
                archetype_id=bp.archetype_id,
                layout_slot=bp.primary_slots[p_idx],
                accent_role=flavor.accent_role,
                default_spring=flavor.spring,
                default_transition=flavor.transition_style,
                default_attachment=attachment,
                tilt_deg=tilt_deg,
                description=f"{bp.summary}. {flavor.flavor_desc}.",
            )
            seq += 1

    if len(catalog) != 200:
        raise RuntimeError(f"Expected 200 templates, built {len(catalog)}")
    return catalog


TEMPLATE_CATALOG: dict[str, TemplateSpec] = _build_catalog()
TEMPLATE_LIST: tuple[TemplateSpec, ...] = tuple(TEMPLATE_CATALOG.values())


def is_valid_template_id(template_id: str | None) -> bool:
    if not isinstance(template_id, str):
        return False
    return template_id.strip().upper() in TEMPLATE_CATALOG


def get_template_by_id(template_id: str | None) -> TemplateSpec | None:
    if not isinstance(template_id, str):
        return None
    return TEMPLATE_CATALOG.get(template_id.strip().upper())


# Enhancement #98: Channel Visual DNA Presets
CHANNEL_VISUAL_DNA_PRESETS: dict[ChannelVisualDNA, dict[str, Any]] = {
    "deep_psychology": {
        "dna": "deep_psychology",
        "cadence_multiplier": 1.1,
        "hook_shift_target_sec": 3.0,
        "pattern_interrupt_interval_sec": 28.0,
        "default_emotion_tone": "analytical",
        "lighting_profile": "subtle_tension",
        "group_weights": {"documentary": 1.15, "psychological": 1.0},
        "preferred_springs": ("editorial", "contemplative", "impact"),
        "preferred_accent_roles": ("gold", "neutral", "red"),
        "family_bias": {
            "Investigative Evidence Cinema": 2.2,
            "Monograph & Citation": 2.0,
            "Archival File Systems": 1.9,
            "Perceptual Spotlight & Reveal": 1.8,
            "Cognitive Reset & Pacing": 1.6,
            "Profile & Case Studies": 1.5,
        },
        "archetype_bias": {
            "RedStringEvidenceBoard": 2.4,
            "AcademicAuthorityDossier": 2.4,
            "EvidenceFileFolder": 2.0,
            "BookReferenceStage": 2.0,
            "SourceCitationSlip": 1.8,
            "AnnotatedDocumentPage": 1.8,
            "SpotlightEvidenceFocus": 1.8,
            "MinimalBreatherCanvas": 1.7,
        },
    },
    "curious_minds": {
        "dna": "curious_minds",
        "cadence_multiplier": 0.85,
        "hook_shift_target_sec": 2.6,
        "pattern_interrupt_interval_sec": 22.0,
        "default_emotion_tone": "story",
        "lighting_profile": "vibrant_curiosity",
        "group_weights": {"documentary": 0.95, "psychological": 1.25},
        "preferred_springs": ("impact", "editorial", "contemplative"),
        "preferred_accent_roles": ("gold", "red", "neutral"),
        "family_bias": {
            "Behavioral Quantitative Shock": 2.4,
            "Contrast & Dialectics": 2.1,
            "Cognitive Contrast & Reframing": 2.0,
            "Zeigarnik & Pattern Interrupts": 1.9,
            "Retention & Progress Cues": 1.7,
        },
        "archetype_bias": {
            "OdometerShockStat": 2.5,
            "IsotypeHumanStatGrid": 2.5,
            "SymmetricSplitDuel": 2.3,
            "MythVsRealitySplitWipe": 2.3,
            "CliffhangerCrashGraph": 2.1,
            "ProportionalGapShock": 2.0,
            "VisualAnchorContrast": 2.0,
        },
    },
    "athar_dossier": {
        "dna": "athar_dossier",
        "cadence_multiplier": 1.0,
        "hook_shift_target_sec": 2.9,
        "pattern_interrupt_interval_sec": 25.0,
        "default_emotion_tone": "analytical",
        "lighting_profile": "archival_amber",
        "group_weights": {"documentary": 1.08, "psychological": 1.08},
        "preferred_springs": ("editorial", "impact", "contemplative"),
        "preferred_accent_roles": ("gold", "red", "neutral"),
        "family_bias": {
            "Print & Press Exhibits": 2.1,
            "Archival File Systems": 2.0,
            "Investigative Evidence Cinema": 2.0,
            "Chronology & Causality": 1.9,
            "Spatial & Field Telemetry": 1.9,
            "Visual Pinboard Exhibits": 1.8,
        },
        "archetype_bias": {
            "EvidenceFileFolder": 2.2,
            "NewspaperArchiveCutout": 2.2,
            "ArchivalPhotoPinboard": 2.0,
            "TimelineChronicleStrip": 2.0,
            "LocalRoutePinDropMap": 2.0,
            "RedactedBarReveal": 1.9,
            "MagnifierDocumentScan": 1.9,
        },
    },
}


def resolve_channel_visual_dna(channel_slug: str | None) -> ChannelVisualDNA:
    """Resolve ChannelVisualDNA deterministically from channel slug (#98)."""
    clean = str(channel_slug or "").strip().lower()
    if "curious" in clean:
        return "curious_minds"
    if "athar" in clean:
        return "athar_dossier"
    return "deep_psychology"


_HUMAN_STAT_RATIO_RE = re.compile(
    r"\b\d+\s+(?:in|out\s+of)\s+10\b|\b(?:one|two|three|four|five|six|seven|eight|nine)\s+(?:in|out\s+of)\s+ten\b",
    re.IGNORECASE,
)
_HUMAN_NOUN_RE = re.compile(
    r"\b(?:people|subjects|participants|humans|adults|patients|buyers|sellers|students|workers|citizens|voters|volunteers)\b",
    re.IGNORECASE,
)
_PCT_OR_NUM_RE = re.compile(r"\d+(?:\.\d+)?\s*%|\$\s*\d+|\b\d+(?:\.\d+)?x\b", re.IGNORECASE)
_YEAR_RE = re.compile(r"\b(?:1[5-9]\d{2}|20\d{2})\b")


def _preferred_archetypes_for_intent(
    intent_text: str,
    *,
    component: str | None = None,
    is_hook_window: bool = False,
    is_climax: bool = False,
    is_closing: bool = False,
    is_breather: bool = False,
    scene_index: int = 0,
) -> tuple[str, ...]:
    """Map narrative intent & component cues onto ranked archetypes (#96)."""
    if is_breather:
        return (
            "MinimalBreatherCanvas",
            "ClosingThesisPlate",
            "EditorialQuoteFrame",
            "SourceCitationSlip",
        )

    if is_closing:
        return (
            "ClosingThesisPlate",
            "VerdictSummaryDossier",
            "RedInkVerdictSlam",
            "SpotlightEvidenceFocus",
            "HeadlineCalloutBanner",
        )

    if is_climax:
        return (
            "RedInkVerdictSlam",
            "RedStringEvidenceBoard",
            "SpotlightEvidenceFocus",
            "CliffhangerCrashGraph",
            "OdometerShockStat",
            "LossAversionWarningPlate",
        )

    text = f" {intent_text.lower()} "
    comp = str(component or "").strip()

    if is_hook_window and scene_index == 0:
        if any(k in text for k in ("%", "percent", "odds", "ratio", "2x", "$")):
            return (
                "OpenLoopUnsolvedHook",
                "OdometerShockStat",
                "RedactedBarReveal",
                "TeaserNextChapterCard",
                "LossAversionWarningPlate",
            )
        return (
            "OpenLoopUnsolvedHook",
            "RedactedBarReveal",
            "TeaserNextChapterCard",
            "IncompleteThreeSlotList",
            "OdometerShockStat",
        )

    # Human stat like "3 in 10" or "65% of participants"
    if _HUMAN_STAT_RATIO_RE.search(text) or (
        _HUMAN_NOUN_RE.search(text) and _PCT_OR_NUM_RE.search(text)
    ):
        return (
            "IsotypeHumanStatGrid",
            "OdometerShockStat",
            "ProportionalGapShock",
            "KeyStatMonolith",
        )

    # Crash / plunge / declining trend
    if any(
        k in text
        for k in (
            "crash",
            "plunge",
            "collapse",
            "drop",
            "cliffhanger",
            "cliff",
            "bubble",
            "decline",
            "surge",
            "spike",
            "trend",
            "curve",
        )
    ) or comp == "LineTrendGraph":
        return (
            "CliffhangerCrashGraph",
            "HorizontalTimelineSweep",
            "TimelineChronicleStrip",
            "ProportionalGapShock",
        )

    # Loss / risk / warning / pain / penalty
    if any(
        k in text
        for k in (
            "loss",
            "risk",
            "warning",
            "danger",
            "threat",
            "pain",
            "hurt",
            "fatal flaw",
            "penalty",
            "aversion",
            "fear",
        )
    ):
        return (
            "LossAversionWarningPlate",
            "RedInkVerdictSlam",
            "VisualAnchorContrast",
            "CliffhangerCrashGraph",
        )

    # Comparison / myth vs reality / vs duel / contrast
    if any(
        k in text
        for k in (
            "myth",
            "reality",
            " vs ",
            "versus",
            "compare",
            "comparison",
            "contrast",
            "opposite",
            "expected",
            "actual",
            "buyer",
            "seller",
            "illusion",
        )
    ) or comp in ("SplitComparison", "ContrastCallout"):
        return (
            "MythVsRealitySplitWipe",
            "SymmetricSplitDuel",
            "TwoColumnEvidenceMatrix",
            "VisualAnchorContrast",
            "ProportionalGapShock",
            "SideBySidePortraitPair",
        )

    # Mystery / open question / Zeigarnik open-loop / redacted secret
    if (
        "?" in text
        or any(
            k in text
            for k in (
                "mystery",
                "secret",
                "unsolved",
                "redacted",
                "hidden",
                "paradox",
                "classified",
                "why ",
                "unknown",
                "trap",
                "incomplete",
            )
        )
    ):
        return (
            "OpenLoopUnsolvedHook",
            "RedactedBarReveal",
            "IncompleteThreeSlotList",
            "TeaserNextChapterCard",
            "SilhouetteToRevealStage",
            "IcebergDepthReveal",
        )

    # Scientific study / experiment / academic citation / book
    if any(
        k in text
        for k in (
            "study",
            "experiment",
            "research",
            "university",
            "stanford",
            "yale",
            "harvard",
            "princeton",
            "cornell",
            "journal",
            "paper",
            "professor",
            "psychologist",
            "kahneman",
            "tversky",
            "milgram",
            "trial",
            "book",
            "monograph",
            "author",
            "econometrica",
        )
    ) or comp == "HighlightedDocument":
        return (
            "AcademicAuthorityDossier",
            "SubjectBriefCard",
            "BookReferenceStage",
            "AnnotatedDocumentPage",
            "SourceCitationSlip",
            "MagnifierDocumentScan",
            "NewspaperArchiveCutout",
        )

    # Cause-effect / mechanism / process / loop
    if any(
        k in text
        for k in (
            "cause",
            "effect",
            "mechanism",
            "process",
            "step",
            "chain",
            "trigger",
            "leads to",
            "results in",
            "cascade",
            "feedback",
            "anchor",
        )
    ) or comp in ("ProcessSteps", "MindMapDiagram"):
        return (
            "CauseEffectMechanismFlow",
            "ProcessFlowChain",
            "IcebergDepthReveal",
            "RedStringEvidenceBoard",
            "ThreeCardProximityGrid",
        )

    # Geographic / map / route / coordinates
    if any(
        k in text
        for k in (
            "map",
            "route",
            "location",
            "city",
            "country",
            "coordinate",
            "campus",
            "basement",
            "orbit",
            "altitude",
        )
    ):
        return (
            "LocalRoutePinDropMap",
            "MapCoordinateDossier",
            "ArchivalPhotoPinboard",
        )

    # Quantitative / odometer / probability / bar chart
    if _PCT_OR_NUM_RE.search(text) or any(
        k in text
        for k in ("percent", "probability", "odds", "chance", "ratio", "score", "rate", "metric")
    ) or comp in ("AnimatedStatCounter", "DataBarChart"):
        return (
            "OdometerShockStat",
            "ProbabilityGaugeDial",
            "KeyStatMonolith",
            "ProportionalGapShock",
            "RadarMatrixBreakdown",
        )

    # Chronology / timeline / historical year
    if _YEAR_RE.search(text) or any(
        k in text for k in ("timeline", "century", "decade", "history", "chronicle", "era")
    ) or comp == "TimelineFlow":
        return (
            "HorizontalTimelineSweep",
            "TimelineChronicleStrip",
            "HistoricalDateMarker",
        )

    # Component-specific fallbacks for all 14 legacy Track-B components
    comp_map: dict[str, tuple[str, ...]] = {
        "KineticTitleCard": ("DossierHeroTitle", "OpenLoopUnsolvedHook", "CaseNumberIntroSlate"),
        "ChapterDivider": ("GoalGradientChapterTrack", "TeaserNextChapterCard", "CaseNumberIntroSlate"),
        "QuoteSpotlight": ("EditorialQuoteFrame", "SpotlightEvidenceFocus", "SourceCitationSlip"),
        "FocusChecklist": ("ChecklistEvidenceSheet", "ThreeCardProximityGrid", "EvidenceFileFolder"),
        "SummaryTakeawayCard": ("VerdictSummaryDossier", "ClosingThesisPlate", "LayeredStackCards"),
    }
    if comp in comp_map:
        return comp_map[comp]

    return (
        "HeadlineCalloutBanner",
        "EvidenceFileFolder",
        "ThreeCardProximityGrid",
        "SpotlightEvidenceFocus",
        "EditorialQuoteFrame",
        "LayeredStackCards",
    )


def select_semantic_psychology_template(
    *,
    intent_text: str = "",
    component: str | None = None,
    channel_dna: ChannelVisualDNA | str = "deep_psychology",
    used_template_ids: Sequence[str] = (),
    last_family: str | None = None,
    last_layout_slot: str | None = None,
    prefer_group: TemplateGroup | None = None,
    prefer_red_accent: bool = False,
    is_hook_window: bool = False,
    is_climax: bool = False,
    is_closing: bool = False,
    is_breather: bool = False,
    is_pattern_interrupt: bool = False,
    scene_index: int = 0,
) -> TemplateSpec:
    """Select optimal template from T001-T200 obeying #96, #97, #74, and #98.

    Hard invariants:
    - #97: NEVER selects a ``template_id`` present in ``used_template_ids[-10:]``.
    - #97: NEVER selects the same ``family`` as ``last_family``.
    - #74: Rotates ``layout_slot`` away from ``last_layout_slot`` when feasible.
    - #96: Routes narrative intent to the highest-relevance psychological/documentary archetype.
    - #98: Applies Channel Visual DNA preset weighting.
    """
    dna_key: ChannelVisualDNA = (
        channel_dna  # type: ignore[assignment]
        if channel_dna in CHANNEL_VISUAL_DNA_PRESETS
        else "deep_psychology"
    )
    preset = CHANNEL_VISUAL_DNA_PRESETS[dna_key]
    recent_window = {tid.strip().upper() for tid in used_template_ids[-10:] if isinstance(tid, str)}

    ranked_archetypes = _preferred_archetypes_for_intent(
        intent_text,
        component=component,
        is_hook_window=is_hook_window,
        is_climax=is_climax,
        is_closing=is_closing,
        is_breather=is_breather,
        scene_index=scene_index,
    )
    arch_rank = {arch: (len(ranked_archetypes) - idx) for idx, arch in enumerate(ranked_archetypes)}

    required_group: TemplateGroup | None = prefer_group
    if is_pattern_interrupt and required_group is None:
        required_group = "psychological"

    preferred_slot_idx = 0
    if last_layout_slot in SPATIAL_BALANCE_ROTATION:
        preferred_slot_idx = (
            SPATIAL_BALANCE_ROTATION.index(last_layout_slot) + 1
        ) % len(SPATIAL_BALANCE_ROTATION)
    next_ideal_slot = SPATIAL_BALANCE_ROTATION[preferred_slot_idx]

    def _filter_candidates(*, enforce_group: bool, enforce_slot: bool) -> list[TemplateSpec]:
        out: list[TemplateSpec] = []
        for tpl in TEMPLATE_LIST:
            if tpl.id in recent_window:
                continue
            if last_family is not None and tpl.family == last_family:
                continue
            if enforce_group and required_group is not None and tpl.group != required_group:
                continue
            if enforce_slot and last_layout_slot is not None and tpl.layout_slot == last_layout_slot:
                continue
            out.append(tpl)
        return out

    # Strict #97 invariants (not in last 10 + never same consecutive family) are always enforced.
    # Spatial rotation (#74) and requested group are strictly preferred first, with graceful relaxation only if empty.
    candidates = _filter_candidates(enforce_group=True, enforce_slot=True)
    if not candidates:
        candidates = _filter_candidates(enforce_group=True, enforce_slot=False)
    if not candidates:
        candidates = _filter_candidates(enforce_group=False, enforce_slot=True)
    if not candidates:
        candidates = _filter_candidates(enforce_group=False, enforce_slot=False)

    group_weights: dict[str, float] = preset["group_weights"]
    family_bias: dict[str, float] = preset["family_bias"]
    archetype_bias: dict[str, float] = preset["archetype_bias"]
    preferred_springs: tuple[str, ...] = preset["preferred_springs"]
    preferred_accents: tuple[str, ...] = preset["preferred_accent_roles"]

    def _score(tpl: TemplateSpec) -> tuple[float, int]:
        score = 0.0
        # 1. Semantic intent rank (#96)
        if tpl.archetype_id in arch_rank:
            score += 40.0 + arch_rank[tpl.archetype_id] * 12.0

        # 2. 30s Hook / Investigation-Red priority (#91)
        if is_hook_window and scene_index == 0:
            t_num = int(tpl.id[1:])
            if 101 <= t_num <= 120:
                score += 18.0
            if tpl.accent_role == "red":
                score += 14.0
            if tpl.default_spring == "impact":
                score += 6.0
        elif prefer_red_accent and tpl.accent_role == "red":
            score += 10.0

        # 3. Peak-End cinematic salience (#92)
        if (is_climax or is_closing) and tpl.default_spring in ("impact", "contemplative"):
            score += 5.0

        # 4. Channel Visual DNA biases (#98)
        score *= group_weights.get(tpl.group, 1.0)
        score += family_bias.get(tpl.family, 0.0) * 3.0
        score += archetype_bias.get(tpl.archetype_id, 0.0) * 3.5

        if tpl.default_spring in preferred_springs:
            score += (3 - preferred_springs.index(tpl.default_spring)) * 1.8
        if tpl.accent_role in preferred_accents and not prefer_red_accent:
            score += (3 - preferred_accents.index(tpl.accent_role)) * 1.2

        # 5. Spatial balance rotation bonus (#74)
        if tpl.layout_slot == next_ideal_slot:
            score += 6.0
        elif last_layout_slot is not None and tpl.layout_slot != last_layout_slot:
            score += 3.0

        # 6. Deterministic tie-breaking rotation across scenes
        t_num = int(tpl.id[1:])
        deterministic_tie = -((t_num + scene_index * 7) % 13)
        return (round(score, 4), deterministic_tie)

    return max(candidates, key=_score)


__all__ = [
    "AccentRole",
    "CHANNEL_VISUAL_DNA_PRESETS",
    "ChannelVisualDNA",
    "SPATIAL_BALANCE_ROTATION",
    "SpringMood",
    "TEMPLATE_CATALOG",
    "TEMPLATE_ID_RE",
    "TEMPLATE_LIST",
    "TactileAttachment",
    "TemplateGroup",
    "TemplateLayoutSlot",
    "TemplateSpec",
    "TransitionStyle",
    "get_template_by_id",
    "is_valid_template_id",
    "resolve_channel_visual_dna",
    "select_semantic_psychology_template",
]
