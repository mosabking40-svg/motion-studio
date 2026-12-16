import type React from "react";

export type ViewportMode = "16:9" | "9:16";

export type TextDirection = "ltr" | "rtl";

export type ChannelVisualDNA =
  | "deep_psychology"
  | "curious_minds"
  | "athar_dossier";

export type KenBurnsDirection =
  | "zoom_in"
  | "zoom_out"
  | "pan_left"
  | "pan_right";

export interface ParallaxDepths {
  background: number;
  subject: number;
  foreground: number;
}

export interface CameraMotionProfile {
  perspective: number;
  rotateXDeg: number;
  rotateYDeg: number;
  kenBurns: KenBurnsDirection;
  kenBurnsIntensity?: number;
  microShake: boolean;
  microShakeFrame?: number;
  orientingPulseIntervalSec?: number;
  parallaxDepths: ParallaxDepths;
}

export type SpringMood = "impact" | "editorial" | "contemplative";

export type TransitionStyle =
  | "whip_pan"
  | "geometric_mask_wipe"
  | "file_folder_slide"
  | "clean_cut";

export type TactileAttachment =
  | "masking_tape_top"
  | "masking_tape_corners"
  | "masking_tape_diagonal"
  | "paperclip"
  | "pushpin"
  | "none";

export type TemplateGroup = "documentary" | "psychological";

export type TemplateLayoutSlot =
  | "left"
  | "right"
  | "center"
  | "split"
  | "full_bleed";

export type AccentRole = "gold" | "red" | "neutral";

export const DOCUMENTARY_ARCHETYPE_IDS = [
  "DossierHeroTitle",
  "EvidenceFileFolder",
  "NewspaperArchiveCutout",
  "BookReferenceStage",
  "SymmetricSplitDuel",
  "ThreeCardProximityGrid",
  "TimelineChronicleStrip",
  "MapCoordinateDossier",
  "ArchivalPhotoPinboard",
  "KeyStatMonolith",
  "EditorialQuoteFrame",
  "SubjectBriefCard",
  "ProcessFlowChain",
  "ChecklistEvidenceSheet",
  "AnnotatedDocumentPage",
  "CaseNumberIntroSlate",
  "HeadlineCalloutBanner",
  "TwoColumnEvidenceMatrix",
  "HistoricalDateMarker",
  "SourceCitationSlip",
  "LayeredStackCards",
  "MinimalBreatherCanvas",
  "VerdictSummaryDossier",
  "SideBySidePortraitPair",
  "ClosingThesisPlate",
] as const;

export type DocumentaryArchetypeId =
  (typeof DOCUMENTARY_ARCHETYPE_IDS)[number];

export const PSYCH_ARCHETYPE_IDS = [
  "OpenLoopUnsolvedHook",
  "RedactedBarReveal",
  "OdometerShockStat",
  "GoalGradientChapterTrack",
  "TeaserNextChapterCard",
  "IncompleteThreeSlotList",
  "SilhouetteToRevealStage",
  "CliffhangerCrashGraph",
  "RedStringEvidenceBoard",
  "MythVsRealitySplitWipe",
  "SpotlightEvidenceFocus",
  "MagnifierDocumentScan",
  "RedInkVerdictSlam",
  "SelectiveColorPopFrame",
  "VisualAnchorContrast",
  "LossAversionWarningPlate",
  "ProportionalGapShock",
  "LocalRoutePinDropMap",
  "HorizontalTimelineSweep",
  "CauseEffectMechanismFlow",
  "IcebergDepthReveal",
  "ProbabilityGaugeDial",
  "RadarMatrixBreakdown",
  "IsotypeHumanStatGrid",
  "AcademicAuthorityDossier",
] as const;

export type PsychArchetypeId = (typeof PSYCH_ARCHETYPE_IDS)[number];

export type AllArchetypeId = DocumentaryArchetypeId | PsychArchetypeId;

export interface TemplateDefinition {
  id: string;
  name: string;
  group: TemplateGroup;
  archetypeId: AllArchetypeId;
  family: string;
  layoutSlot: TemplateLayoutSlot;
  defaultCamera: CameraMotionProfile;
  defaultSpring: SpringMood;
  defaultAttachment: TactileAttachment;
  defaultTransition: TransitionStyle;
  tiltDeg: number;
  accentRole: AccentRole;
  supportsVertical9x16: boolean;
  supportsRtl: boolean;
  description: string;
}

export interface VisualSceneComparison {
  leftTitle: string;
  leftItems: string[];
  rightTitle: string;
  rightItems: string[];
  badge?: string;
  leftVerdict?: "positive" | "negative";
  rightVerdict?: "positive" | "negative";
}

export interface VisualTimelineEntry {
  date: string;
  label: string;
  detail?: string;
  highlighted?: boolean;
}

export interface VisualScenePayload {
  headline?: string;
  subheadline?: string;
  body?: string;
  eyebrow?: string;
  statValue?: string;
  statLabel?: string;
  items?: string[];
  quote?: string;
  author?: string;
  sourceLabel?: string;
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  comparison?: VisualSceneComparison;
  timeline?: VisualTimelineEntry[];
  emphasisWord?: string;
  chapterLabel?: string;
  caseNumber?: string;
  coordinates?: string;
  locationLabel?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  seed?: string;
  anchorValue?: string;
  anchorLabel?: string;
  series?: Array<{ label: string; value: number; alert?: boolean }>;
  radarAxes?: Array<{ axis: string; value: number }>;
  institution?: string;
  publicationYear?: string;
  subjectRole?: string;
  watermarkWord?: string;
  nextChapterTeaser?: string;
  stampLabel?: string;
  redactedText?: string;
}

export interface ResolvedVisualScenePayload {
  headline: string;
  subheadline: string;
  body: string;
  eyebrow: string;
  statValue: string;
  statLabel: string;
  items: string[];
  quote: string;
  author: string;
  sourceLabel: string;
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  comparison: VisualSceneComparison;
  timeline: VisualTimelineEntry[];
  emphasisWord: string;
  chapterLabel: string;
  caseNumber: string;
  coordinates: string;
  locationLabel: string;
  bookTitle: string;
  bookSubtitle: string;
  seed: string;
}

export interface ArchetypeRenderProps {
  template: TemplateDefinition;
  payload: VisualScenePayload;
  viewportMode: ViewportMode;
  direction: TextDirection;
  channelDna?: ChannelVisualDNA;
  accentColorOverride?: string;
  durationInFrames?: number;
  embeddedInRenderer?: boolean;
}

export type DocumentaryArchetypeComponent = React.FC<ArchetypeRenderProps>;
export type PsychArchetypeComponent = React.FC<ArchetypeRenderProps>;
export type VisualArchetypeComponent = React.FC<ArchetypeRenderProps>;
