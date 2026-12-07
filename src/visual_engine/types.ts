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

export interface TemplateDefinition {
  id: string;
  name: string;
  group: TemplateGroup;
  archetypeId: DocumentaryArchetypeId;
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
}

export type DocumentaryArchetypeComponent = React.FC<ArchetypeRenderProps>;
