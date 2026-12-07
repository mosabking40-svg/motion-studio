import {
  DOCUMENTARY_ARCHETYPE_IDS,
  type AccentRole,
  type CameraMotionProfile,
  type DocumentaryArchetypeId,
  type KenBurnsDirection,
  type SpringMood,
  type TactileAttachment,
  type TemplateDefinition,
  type TemplateGroup,
  type TemplateLayoutSlot,
  type TransitionStyle,
} from "./types";

interface ArchetypeBlueprint {
  archetypeId: DocumentaryArchetypeId;
  family: string;
  baseName: string;
  group: TemplateGroup;
  primarySlots: readonly [
    TemplateLayoutSlot,
    TemplateLayoutSlot,
    TemplateLayoutSlot,
    TemplateLayoutSlot,
  ];
  summary: string;
}

interface PresetFlavor {
  suffix: string;
  spring: SpringMood;
  attachment: TactileAttachment;
  transitionStyle: TransitionStyle;
  kenBurns: KenBurnsDirection;
  rotateXDeg: number;
  rotateYDeg: number;
  microShake: boolean;
  tiltDeg: number;
  accentRole: AccentRole;
  orientingPulseSec: number;
  flavorDesc: string;
}

const ARCHETYPE_BLUEPRINTS: readonly ArchetypeBlueprint[] = [
  {
    archetypeId: "DossierHeroTitle",
    family: "Opening & Title Architecture",
    baseName: "Dossier Hero Title",
    group: "documentary",
    primarySlots: ["center", "left", "full_bleed", "right"],
    summary: "Framed dossier cover plate with kinetic serif headline and hairline rule",
  },
  {
    archetypeId: "EvidenceFileFolder",
    family: "Archival File Systems",
    baseName: "Evidence File Folder",
    group: "documentary",
    primarySlots: ["right", "left", "split", "center"],
    summary: "Tabbed evidence folder pairing numbered findings with visual exhibit slot",
  },
  {
    archetypeId: "NewspaperArchiveCutout",
    family: "Print & Press Exhibits",
    baseName: "Newspaper Archive Cutout",
    group: "documentary",
    primarySlots: ["right", "left", "split", "center"],
    summary: "Torn archival newsprint clipping with highlighted excerpt and editorial analysis",
  },
  {
    archetypeId: "BookReferenceStage",
    family: "Monograph & Citation",
    baseName: "Book Reference Stage",
    group: "documentary",
    primarySlots: ["left", "right", "split", "center"],
    summary: "2.5D hardcover monograph mockup beside structured quote and commentary",
  },
  {
    archetypeId: "SymmetricSplitDuel",
    family: "Contrast & Dialectics",
    baseName: "Symmetric Split Duel",
    group: "psychological",
    primarySlots: ["split", "center", "left", "right"],
    summary: "Dual-column symmetrical comparison anchored by central VS divider badge",
  },
  {
    archetypeId: "ThreeCardProximityGrid",
    family: "Structured Evidence Grids",
    baseName: "Three-Card Proximity Grid",
    group: "psychological",
    primarySlots: ["center", "split", "full_bleed", "left"],
    summary: "Three proximity-grouped dossier cards revealing sequential analytical pillars",
  },
  {
    archetypeId: "TimelineChronicleStrip",
    family: "Chronology & Causality",
    baseName: "Timeline Chronicle Strip",
    group: "documentary",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Animated chronological axis highlighting historical turning points in monospace badges",
  },
  {
    archetypeId: "MapCoordinateDossier",
    family: "Spatial & Field Telemetry",
    baseName: "Map Coordinate Dossier",
    group: "documentary",
    primarySlots: ["left", "right", "split", "center"],
    summary: "Topographic coordinate reticle pinned beside field intelligence narrative",
  },
  {
    archetypeId: "ArchivalPhotoPinboard",
    family: "Visual Pinboard Exhibits",
    baseName: "Archival Photo Pinboard",
    group: "documentary",
    primarySlots: ["left", "right", "center", "split"],
    summary: "Tactile pinned archival print with red-thread framing and gaze alignment",
  },
  {
    archetypeId: "KeyStatMonolith",
    family: "Empirical Data Anchors",
    baseName: "Key Stat Monolith",
    group: "psychological",
    primarySlots: ["left", "center", "right", "full_bleed"],
    summary: "Spring-animated monumental statistic enclosed in closure corner brackets",
  },
  {
    archetypeId: "EditorialQuoteFrame",
    family: "Monograph & Citation",
    baseName: "Editorial Quote Frame",
    group: "psychological",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "Oversized typographic quotation mark framing authoritative psychological thesis",
  },
  {
    archetypeId: "SubjectBriefCard",
    family: "Profile & Case Studies",
    baseName: "Subject Brief Card",
    group: "documentary",
    primarySlots: ["left", "right", "split", "center"],
    summary: "Gaze-aligned subject portrait alongside case classification and behavioral brief",
  },
  {
    archetypeId: "ProcessFlowChain",
    family: "Chronology & Causality",
    baseName: "Process Flow Chain",
    group: "psychological",
    primarySlots: ["center", "split", "full_bleed", "left"],
    summary: "Three-stage causal chain linked by animated continuity arc arrows",
  },
  {
    archetypeId: "ChecklistEvidenceSheet",
    family: "Print & Press Exhibits",
    baseName: "Checklist Evidence Sheet",
    group: "documentary",
    primarySlots: ["center", "left", "right", "split"],
    summary: "Torn archival inspection sheet with sequential spring-driven verification ticks",
  },
  {
    archetypeId: "AnnotatedDocumentPage",
    family: "Print & Press Exhibits",
    baseName: "Annotated Document Page",
    group: "documentary",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "Deckle-edged primary source page with exhibit stamp and highlighted margin block",
  },
  {
    archetypeId: "CaseNumberIntroSlate",
    family: "Opening & Title Architecture",
    baseName: "Case Number Intro Slate",
    group: "documentary",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Cold-open classification stamp slate with high-impact kinetic title reveal",
  },
  {
    archetypeId: "HeadlineCalloutBanner",
    family: "Editorial Emphasis",
    baseName: "Headline Callout Banner",
    group: "psychological",
    primarySlots: ["full_bleed", "left", "center", "right"],
    summary: "Dominant horizontal callout band anchored by thick directional accent rail",
  },
  {
    archetypeId: "TwoColumnEvidenceMatrix",
    family: "Contrast & Dialectics",
    baseName: "Two-Column Evidence Matrix",
    group: "psychological",
    primarySlots: ["split", "center", "left", "right"],
    summary: "Structured comparative evidence table contrasting surface claims against reality",
  },
  {
    archetypeId: "HistoricalDateMarker",
    family: "Chronology & Causality",
    baseName: "Historical Date Marker",
    group: "documentary",
    primarySlots: ["left", "right", "center", "split"],
    summary: "Monumental archival year anchor paired with narrative turning-point brief",
  },
  {
    archetypeId: "SourceCitationSlip",
    family: "Monograph & Citation",
    baseName: "Source Citation Slip",
    group: "documentary",
    primarySlots: ["center", "right", "left", "split"],
    summary: "Paperclip-secured library reference card presenting primary source quotation",
  },
  {
    archetypeId: "LayeredStackCards",
    family: "Visual Pinboard Exhibits",
    baseName: "Layered Stack Cards",
    group: "psychological",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "Multi-layered staggered dossier stack conveying physical archival depth",
  },
  {
    archetypeId: "MinimalBreatherCanvas",
    family: "Cognitive Reset & Pacing",
    baseName: "Minimal Breather Canvas",
    group: "psychological",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "High-whitespace contemplative reset plate stripping away clutter before key turn",
  },
  {
    archetypeId: "VerdictSummaryDossier",
    family: "Synthesis & Resolution",
    baseName: "Verdict Summary Dossier",
    group: "documentary",
    primarySlots: ["center", "left", "right", "split"],
    summary: "Executive closing verdict plate stamped with crimson audit seal and takeaways",
  },
  {
    archetypeId: "SideBySidePortraitPair",
    family: "Profile & Case Studies",
    baseName: "Side-by-Side Portrait Pair",
    group: "psychological",
    primarySlots: ["split", "center", "left", "right"],
    summary: "Dual gaze-aligned subject frames facing inward across central comparison badge",
  },
  {
    archetypeId: "ClosingThesisPlate",
    family: "Synthesis & Resolution",
    baseName: "Closing Thesis Plate",
    group: "psychological",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Zeigarnik-resolving closing plate with contemplative spring settle and hairline rules",
  },
];

const PRESET_FLAVORS: readonly PresetFlavor[] = [
  {
    suffix: "Impact Gold",
    spring: "impact",
    attachment: "masking_tape_top",
    transitionStyle: "whip_pan",
    kenBurns: "zoom_in",
    rotateXDeg: 1.1,
    rotateYDeg: -1.4,
    microShake: true,
    tiltDeg: -0.9,
    accentRole: "gold",
    orientingPulseSec: 3.5,
    flavorDesc: "Sharp impact entrance with whip-pan sweep, top masking tape, and 5-frame impact shake",
  },
  {
    suffix: "Crimson Exhibit",
    spring: "editorial",
    attachment: "pushpin",
    transitionStyle: "geometric_mask_wipe",
    kenBurns: "pan_right",
    rotateXDeg: -0.8,
    rotateYDeg: 1.5,
    microShake: false,
    tiltDeg: 1.2,
    accentRole: "red",
    orientingPulseSec: 4,
    flavorDesc: "Investigation crimson accent with angled geometric gold-edge wipe and overhead pushpin",
  },
  {
    suffix: "Archival Desk",
    spring: "editorial",
    attachment: "paperclip",
    transitionStyle: "file_folder_slide",
    kenBurns: "pan_left",
    rotateXDeg: 0.9,
    rotateYDeg: 1.1,
    microShake: false,
    tiltDeg: -1.3,
    accentRole: "gold",
    orientingPulseSec: 4.5,
    flavorDesc: "Tactile folder slide onto the desk secured by metallic corner paperclip",
  },
  {
    suffix: "Contemplative Slate",
    spring: "contemplative",
    attachment: "masking_tape_corners",
    transitionStyle: "clean_cut",
    kenBurns: "zoom_out",
    rotateXDeg: -0.5,
    rotateYDeg: -0.9,
    microShake: false,
    tiltDeg: 0.6,
    accentRole: "neutral",
    orientingPulseSec: 5,
    flavorDesc: "Soft contemplative spring settle with slow zoom-out drift and corner masking tape",
  },
];

const padTemplateNumber = (num: number): string => {
  if (num < 10) {
    return `T00${num}`;
  }
  if (num < 100) {
    return `T0${num}`;
  }
  return `T${num}`;
};

const buildCameraProfile = (
  flavor: PresetFlavor,
  variantIdx: number,
): CameraMotionProfile => {
  const kbCycle: readonly KenBurnsDirection[] = [
    flavor.kenBurns,
    "zoom_out",
    "pan_right",
    "pan_left",
  ];
  const kenBurns = kbCycle[(variantIdx + (flavor.microShake ? 0 : 1)) % kbCycle.length];

  return {
    perspective: 1200,
    rotateXDeg: flavor.rotateXDeg,
    rotateYDeg: flavor.rotateYDeg,
    kenBurns,
    kenBurnsIntensity: flavor.spring === "impact" ? 0.065 : 0.048,
    microShake: flavor.microShake,
    microShakeFrame: flavor.microShake ? 2 : undefined,
    orientingPulseIntervalSec: flavor.orientingPulseSec,
    parallaxDepths: {
      background: 0.3,
      subject: 1.0,
      foreground: 1.4,
    },
  };
};

const buildTemplates100 = (): readonly TemplateDefinition[] => {
  const templates: TemplateDefinition[] = [];
  let sequence = 1;

  for (let aIdx = 0; aIdx < ARCHETYPE_BLUEPRINTS.length; aIdx += 1) {
    const bp = ARCHETYPE_BLUEPRINTS[aIdx];

    for (let pIdx = 0; pIdx < PRESET_FLAVORS.length; pIdx += 1) {
      const flavor = PRESET_FLAVORS[(aIdx + pIdx) % PRESET_FLAVORS.length];
      let resolvedAttachment: TactileAttachment = flavor.attachment;
      let attachmentNote = "";
      if (aIdx % 3 === 1 && flavor.attachment === "masking_tape_top") {
        resolvedAttachment = "masking_tape_diagonal";
        attachmentNote = " (diagonal masking tape anchors)";
      } else if (
        bp.archetypeId === "MinimalBreatherCanvas" &&
        flavor.spring === "contemplative"
      ) {
        resolvedAttachment = "none";
        attachmentNote = " (clean borderless frame)";
      }

      const tiltSign = (aIdx + pIdx) % 2 === 0 ? 1 : -1;
      const tiltMagnitude = Math.min(1.4, Math.abs(flavor.tiltDeg));
      const tiltDeg =
        bp.archetypeId === "MinimalBreatherCanvas" ||
        bp.archetypeId === "ClosingThesisPlate"
          ? Number((tiltSign * 0.4).toFixed(1))
          : Number((tiltSign * tiltMagnitude).toFixed(1));

      const id = padTemplateNumber(sequence);
      const group: TemplateGroup =
        pIdx === 1 && bp.group === "documentary"
          ? "psychological"
          : pIdx === 3 && bp.group === "psychological"
            ? "documentary"
            : bp.group;

      templates.push({
        id,
        name: `${bp.baseName} — ${flavor.suffix}`,
        group,
        archetypeId: bp.archetypeId,
        family: bp.family,
        layoutSlot: bp.primarySlots[pIdx],
        defaultCamera: buildCameraProfile(flavor, aIdx + pIdx),
        defaultSpring: flavor.spring,
        defaultAttachment: resolvedAttachment,
        defaultTransition: flavor.transitionStyle,
        tiltDeg,
        accentRole: flavor.accentRole,
        supportsVertical9x16: true,
        supportsRtl: true,
        description: `${bp.summary}. ${flavor.flavorDesc}${attachmentNote}.`,
      });

      sequence += 1;
    }
  }

  return templates;
};

// Sanity assertion at module initialization that blueprints match the 25 canonical archetypes
if (ARCHETYPE_BLUEPRINTS.length !== DOCUMENTARY_ARCHETYPE_IDS.length) {
  throw new Error(
    `Expected ${DOCUMENTARY_ARCHETYPE_IDS.length} documentary archetypes, got ${ARCHETYPE_BLUEPRINTS.length}`,
  );
}

/**
 * First 100 documentary & psychological retention templates (T001-T100),
 * systematically derived from 25 distinct documentary archetypes (4 presets each).
 */
export const DOCUMENTARY_TEMPLATES_100: readonly TemplateDefinition[] =
  buildTemplates100();

const TEMPLATE_BY_ID: Record<string, TemplateDefinition> = {};
for (const tpl of DOCUMENTARY_TEMPLATES_100) {
  TEMPLATE_BY_ID[tpl.id] = tpl;
}

export const getDocumentaryTemplate = (
  id: string,
): TemplateDefinition | undefined => {
  const normalized = String(id || "").trim().toUpperCase();
  return TEMPLATE_BY_ID[normalized];
};
