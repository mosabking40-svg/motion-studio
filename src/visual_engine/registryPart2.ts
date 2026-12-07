import {
  PSYCH_ARCHETYPE_IDS,
  type AccentRole,
  type CameraMotionProfile,
  type KenBurnsDirection,
  type PsychArchetypeId,
  type SpringMood,
  type TactileAttachment,
  type TemplateDefinition,
  type TemplateLayoutSlot,
  type TransitionStyle,
} from "./types";

interface PsychBlueprint {
  archetypeId: PsychArchetypeId;
  family: string;
  baseName: string;
  primarySlots: readonly [
    TemplateLayoutSlot,
    TemplateLayoutSlot,
    TemplateLayoutSlot,
    TemplateLayoutSlot,
  ];
  summary: string;
}

interface PsychFlavor {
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

const PSYCH_BLUEPRINTS: readonly PsychBlueprint[] = [
  {
    archetypeId: "OpenLoopUnsolvedHook",
    family: "Zeigarnik & Pattern Interrupts",
    baseName: "Open-Loop Unsolved Hook",
    primarySlots: ["center", "left", "full_bleed", "right"],
    summary: "Zeigarnik cognitive tension opener stamped with UNSOLVED audit badge",
  },
  {
    archetypeId: "RedactedBarReveal",
    family: "Zeigarnik & Pattern Interrupts",
    baseName: "Redacted Bar Reveal",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "Black censorship bar sliding away to expose classified truth phrase",
  },
  {
    archetypeId: "OdometerShockStat",
    family: "Behavioral Quantitative Shock",
    baseName: "Odometer Shock Stat",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Anticipatory rolling digit odometer snapping onto empirical figure",
  },
  {
    archetypeId: "GoalGradientChapterTrack",
    family: "Retention & Progress Cues",
    baseName: "Goal-Gradient Chapter Track",
    primarySlots: ["center", "left", "split", "full_bleed"],
    summary: "Goal-proximity progress bar framing sequential psychological insights",
  },
  {
    archetypeId: "TeaserNextChapterCard",
    family: "Retention & Progress Cues",
    baseName: "Teaser Next-Chapter Card",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Curiosity-bridge chapter teaser with closure brackets and diagonal sheen",
  },
  {
    archetypeId: "IncompleteThreeSlotList",
    family: "Zeigarnik & Pattern Interrupts",
    baseName: "Incomplete Three-Slot List",
    primarySlots: ["center", "left", "right", "split"],
    summary: "Three numbered dossier slots filling sequentially to sustain tension",
  },
  {
    archetypeId: "SilhouetteToRevealStage",
    family: "Perceptual Spotlight & Reveal",
    baseName: "Silhouette-to-Reveal Stage",
    primarySlots: ["left", "right", "split", "center"],
    summary: "Shadowed figure emerging into full selective-color documentary illumination",
  },
  {
    archetypeId: "CliffhangerCrashGraph",
    family: "Behavioral Quantitative Shock",
    baseName: "Cliffhanger Crash Graph",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Ascending trend line pausing for suspense before plunging onto crimson node",
  },
  {
    archetypeId: "RedStringEvidenceBoard",
    family: "Investigative Evidence Cinema",
    baseName: "Red-String Evidence Board",
    primarySlots: ["full_bleed", "center", "split", "left"],
    summary: "Pinned evidence wall linked by animated red string with camera zoom onto climax",
  },
  {
    archetypeId: "MythVsRealitySplitWipe",
    family: "Cognitive Contrast & Reframing",
    baseName: "Myth-vs-Reality Split Wipe",
    primarySlots: ["split", "center", "left", "right"],
    summary: "Sliding split-wipe invalidating myth card and unveiling verified mechanism",
  },
  {
    archetypeId: "SpotlightEvidenceFocus",
    family: "Perceptual Spotlight & Reveal",
    baseName: "Spotlight Evidence Focus",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "75% surround-dimmed radial spotlight with rack-focus sharp landing",
  },
  {
    archetypeId: "MagnifierDocumentScan",
    family: "Perceptual Spotlight & Reveal",
    baseName: "Magnifier Document Scan",
    primarySlots: ["right", "left", "center", "split"],
    summary: "Gliding brass magnifier loupe inspecting highlighted archival line",
  },
  {
    archetypeId: "RedInkVerdictSlam",
    family: "Investigative Evidence Cinema",
    baseName: "Red-Ink Verdict Slam",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "High-stiffness impact stamp slam paired with animated crimson ink stroke",
  },
  {
    archetypeId: "SelectiveColorPopFrame",
    family: "Perceptual Spotlight & Reveal",
    baseName: "Selective Color-Pop Frame",
    primarySlots: ["left", "right", "split", "center"],
    summary: "Monochrome background opening a warm film-LUT color window on subject",
  },
  {
    archetypeId: "VisualAnchorContrast",
    family: "Cognitive Contrast & Reframing",
    baseName: "Visual Anchor Contrast",
    primarySlots: ["split", "center", "left", "right"],
    summary: "Baseline anchor shrinking aside as shock statistic slams into foreground",
  },
  {
    archetypeId: "LossAversionWarningPlate",
    family: "Cognitive Contrast & Reframing",
    baseName: "Loss-Aversion Warning Plate",
    primarySlots: ["center", "left", "right", "full_bleed"],
    summary: "Crimson loss-framing dossier anchored by downward animated risk vector",
  },
  {
    archetypeId: "ProportionalGapShock",
    family: "Behavioral Quantitative Shock",
    baseName: "Proportional Gap Shock",
    primarySlots: ["center", "split", "left", "right"],
    summary: "Area-proportional SVG circles or bars exposing true magnitude disparity",
  },
  {
    archetypeId: "LocalRoutePinDropMap",
    family: "Investigative Evidence Cinema",
    baseName: "Local Route Pin-Drop Map",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Local SVG topographic reticle tracing dotted path to spring pin-drop",
  },
  {
    archetypeId: "HorizontalTimelineSweep",
    family: "Retention & Progress Cues",
    baseName: "Horizontal Timeline Sweep",
    primarySlots: ["full_bleed", "center", "left", "right"],
    summary: "Scrolling year ribbon gliding across desk and magnifying pivotal turning point",
  },
  {
    archetypeId: "CauseEffectMechanismFlow",
    family: "Cognitive Contrast & Reframing",
    baseName: "Cause-Effect Mechanism Flow",
    primarySlots: ["center", "split", "full_bleed", "left"],
    summary: "Directional behavioral flowchart linked by progressively drawn SVG arrows",
  },
  {
    archetypeId: "IcebergDepthReveal",
    family: "Perceptual Spotlight & Reveal",
    baseName: "Iceberg Depth Reveal",
    primarySlots: ["center", "split", "left", "right"],
    summary: "Surface-to-subsurface tiered diagram diving into hidden cognitive drivers",
  },
  {
    archetypeId: "ProbabilityGaugeDial",
    family: "Behavioral Quantitative Shock",
    baseName: "Probability Gauge Dial",
    primarySlots: ["left", "right", "center", "split"],
    summary: "Circular radial probability dial sweeping to monospace percentage readout",
  },
  {
    archetypeId: "RadarMatrixBreakdown",
    family: "Behavioral Quantitative Shock",
    baseName: "Radar Matrix Breakdown",
    primarySlots: ["left", "right", "split", "center"],
    summary: "Multi-axis psychological radar polygon paired with staggered insight chunks",
  },
  {
    archetypeId: "IsotypeHumanStatGrid",
    family: "Behavioral Quantitative Shock",
    baseName: "Isotype Human Stat Grid",
    primarySlots: ["center", "full_bleed", "left", "right"],
    summary: "Ten minimalist SVG human silhouettes lighting up sequentially in crimson",
  },
  {
    archetypeId: "AcademicAuthorityDossier",
    family: "Investigative Evidence Cinema",
    baseName: "Academic Authority Dossier",
    primarySlots: ["split", "left", "right", "center"],
    summary: "Full credibility stage uniting subject card, academic paper, typewriter stamp & watermark",
  },
];

const PSYCH_FLAVORS: readonly PsychFlavor[] = [
  {
    suffix: "Pattern Interrupt",
    spring: "impact",
    attachment: "pushpin",
    transitionStyle: "whip_pan",
    kenBurns: "zoom_in",
    rotateXDeg: 1.2,
    rotateYDeg: -1.5,
    microShake: true,
    tiltDeg: -1.0,
    accentRole: "red",
    orientingPulseSec: 3.2,
    flavorDesc: "High-impact pattern interrupt with 5-frame shake, whip-pan, and crimson urgency",
  },
  {
    suffix: "Gold Focus",
    spring: "editorial",
    attachment: "masking_tape_top",
    transitionStyle: "geometric_mask_wipe",
    kenBurns: "pan_right",
    rotateXDeg: -0.7,
    rotateYDeg: 1.3,
    microShake: false,
    tiltDeg: 0.9,
    accentRole: "gold",
    orientingPulseSec: 4,
    flavorDesc: "Editorial gold salience with angled mask wipe and top masking tape",
  },
  {
    suffix: "Case Slide",
    spring: "editorial",
    attachment: "paperclip",
    transitionStyle: "file_folder_slide",
    kenBurns: "pan_left",
    rotateXDeg: 0.8,
    rotateYDeg: 1.0,
    microShake: false,
    tiltDeg: -1.2,
    accentRole: "gold",
    orientingPulseSec: 4.5,
    flavorDesc: "Dossier slide onto desk secured by metallic corner paperclip",
  },
  {
    suffix: "Deep Tension",
    spring: "contemplative",
    attachment: "masking_tape_diagonal",
    transitionStyle: "clean_cut",
    kenBurns: "zoom_out",
    rotateXDeg: -0.6,
    rotateYDeg: -1.0,
    microShake: false,
    tiltDeg: 0.7,
    accentRole: "neutral",
    orientingPulseSec: 5,
    flavorDesc: "Deliberate zoom-out drift with soft contemplative spring and diagonal tape",
  },
];

const buildPsychCamera = (
  flavor: PsychFlavor,
  variantIdx: number,
): CameraMotionProfile => {
  const kbOrder: readonly KenBurnsDirection[] = [
    flavor.kenBurns,
    "pan_left",
    "zoom_in",
    "zoom_out",
  ];
  return {
    perspective: 1200,
    rotateXDeg: flavor.rotateXDeg,
    rotateYDeg: flavor.rotateYDeg,
    kenBurns: kbOrder[variantIdx % kbOrder.length],
    kenBurnsIntensity: flavor.spring === "impact" ? 0.068 : 0.05,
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

const buildPsychTemplates100 = (): readonly TemplateDefinition[] => {
  const list: TemplateDefinition[] = [];
  let seq = 101;

  for (let aIdx = 0; aIdx < PSYCH_BLUEPRINTS.length; aIdx += 1) {
    const bp = PSYCH_BLUEPRINTS[aIdx];

    for (let pIdx = 0; pIdx < PSYCH_FLAVORS.length; pIdx += 1) {
      const flavor = PSYCH_FLAVORS[(aIdx + pIdx) % PSYCH_FLAVORS.length];
      const tiltSign = (aIdx + pIdx) % 2 === 0 ? 1 : -1;
      const tiltDeg = Number(
        (tiltSign * Math.min(1.4, Math.abs(flavor.tiltDeg))).toFixed(1),
      );
      const id = `T${seq}`;

      list.push({
        id,
        name: `${bp.baseName} — ${flavor.suffix}`,
        group: "psychological",
        archetypeId: bp.archetypeId,
        family: bp.family,
        layoutSlot: bp.primarySlots[pIdx],
        defaultCamera: buildPsychCamera(flavor, aIdx + pIdx),
        defaultSpring: flavor.spring,
        defaultAttachment:
          pIdx === 3 && aIdx % 2 === 0 ? "masking_tape_corners" : flavor.attachment,
        defaultTransition: flavor.transitionStyle,
        tiltDeg,
        accentRole: flavor.accentRole,
        supportsVertical9x16: true,
        supportsRtl: true,
        description: `${bp.summary}. ${flavor.flavorDesc}.`,
      });

      seq += 1;
    }
  }

  return list;
};

if (PSYCH_BLUEPRINTS.length !== PSYCH_ARCHETYPE_IDS.length) {
  throw new Error(
    `Expected ${PSYCH_ARCHETYPE_IDS.length} psychological archetypes, got ${PSYCH_BLUEPRINTS.length}`,
  );
}

/**
 * Second 100 templates (T101-T200): psychological & pattern-interrupt retention templates.
 */
export const PSYCH_TEMPLATES_100: readonly TemplateDefinition[] =
  buildPsychTemplates100();

const PSYCH_BY_ID: Record<string, TemplateDefinition> = {};
for (const tpl of PSYCH_TEMPLATES_100) {
  PSYCH_BY_ID[tpl.id] = tpl;
}

export const getPsychTemplate = (id: string): TemplateDefinition | undefined => {
  const normalized = String(id || "").trim().toUpperCase();
  return PSYCH_BY_ID[normalized];
};
