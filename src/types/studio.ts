/**
 * 1:1 TypeScript mirror of `engine/core/blueprints.py`, `engine/core/technique_router.py`,
 * `engine/guards/asset_guard.py`, and `style_dna.json`.
 */

export type BlueprintId =
  | "athar_tiktok_ar"
  | "athar_youtube_ar"
  | "documentary_longform_en";

export type TrackId = "track_a" | "track_b";
export type StudioTextDirection = "rtl" | "ltr";
export type StudioAspectRatio = "9:16" | "16:9";
export type ClosingStyle =
  | "provocative_question"
  | "narrative_synthesis"
  | "documentary_epilogue";

export const TECHNIQUE_IDS = [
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
] as const;

export type TechniqueId = (typeof TECHNIQUE_IDS)[number];

export interface SafeZoneMargins {
  top: number;
  bottom: number;
  inline: number;
  left: number;
  right: number;
}

export interface ZIndexStack {
  backgroundAsset: number;
  scrim: number;
  cardsAndData: number;
  unifiedSubtitles: number;
  brandBadge: number;
}

export interface ProductionBlueprint {
  blueprint_id: BlueprintId;
  track: TrackId;
  aspect_ratio: StudioAspectRatio;
  width: number;
  height: number;
  fps: number;
  language: "ar" | "en";
  direction: StudioTextDirection;
  target_duration_min_sec: number;
  target_duration_max_sec: number;
  target_word_count_min: number;
  target_word_count_max: number;
  safe_margins: SafeZoneMargins;
  frame_zero_hook_enabled: boolean;
  closing_style: ClosingStyle;
  forbid_author_name_in_audio: boolean;
  supports_chapters: boolean;
  loop_bridge_frames: number;
  audio_tail_hold_frames: number;
  min_card_items: number;
  max_card_items: number;
  min_card_words: number;
  max_card_words: number;
  z_index_stack: ZIndexStack;
}

export interface TechniqueDefinition {
  technique_id: TechniqueId;
  title: string;
  category: string;
  description: string;
  requires_image_asset: boolean;
  supported_blueprints: readonly BlueprintId[];
  keywords: readonly string[];
  component_hints: readonly string[];
  priority: number;
  implemented: boolean;
}

export interface TechniqueRoutingResult {
  technique_id: TechniqueId;
  confidence_score: number;
  selection_reason: string;
  fallback_applied: boolean;
  cleared_image_ref: boolean;
  matched_signals: readonly string[];
}

export interface FocalPoint {
  x: number;
  y: number;
}

export interface AssetGuardResult {
  passed: boolean;
  reason: string;
  fallback_technique_id: TechniqueId | null;
  width: number;
  height: number;
  mean_luminance: number;
  contrast_std: number;
  has_face: boolean;
  face_count: number;
  clipped_face: boolean;
  focal_point: FocalPoint | null;
  detector_backend: string;
  face_boxes: readonly [number, number, number, number][];
}

export interface SceneRoutingMetadata {
  technique_id?: TechniqueId | string;
  confidence_score?: number;
  selection_reason?: string;
  focalPoint?: FocalPoint | null;
  asset_guard_passed?: boolean | null;
  asset_guard_reason?: string;
}

export interface StyleDna {
  version: string;
  brand: {
    nameAr: string;
    handle: string;
    badgePrefixAr: string;
  };
  palette: {
    charcoal: string;
    charcoalElevated: string;
    charcoalNested: string;
    archivalPaper: string;
    archivalPaperEdge: string;
    archivalInk: string;
    editorialInk: string;
    mutedInk: string;
    gold: string;
    goldSoft: string;
    goldHairline: string;
    redInk: string;
    redInkSoft: string;
    maskingTape: string;
    subtleBorder: string;
    deskGrid: string;
  };
  contrastRatios: {
    editorialInkOnCharcoal: number;
    goldOnCharcoal: number;
    redInkHighlightMinimum: number;
    archivalInkOnPaper: number;
  };
  typography: {
    arabicDisplayFont: string;
    arabicSerifFont: string;
    arabicAccentFont: string;
    englishDisplayFont: string;
    englishSansFont: string;
    mobileMinimums: {
      cardFontPx: number;
      subtitleFontPx: number;
      hookHeadlineFontPx: number;
    };
    scale1080p: {
      displayPx: number;
      headlinePx: number;
      cardPx: number;
      subtitlePx: number;
      microPx: number;
    };
    scaleVertical9x16: {
      displayPx: number;
      headlinePx: number;
      cardPx: number;
      subtitlePx: number;
      microPx: number;
    };
  };
  safeZones: {
    trackA9x16: SafeZoneMargins & { width: number; height: number };
    youtube16x9: SafeZoneMargins & { width: number; height: number };
  };
  zIndexStack: ZIndexStack;
  locks: {
    confidenceFallbackThreshold: number;
    frameZeroMinLuminance: number;
    frameZeroMinContrast: number;
    minImageWidthPx: number;
    audioTailHoldFrames: number;
    loopBridgeFrames: number;
    cardListMinItems: number;
    cardListMaxItems: number;
    cardHeadlineMinWords: number;
    cardHeadlineMaxWords: number;
    frameZeroHookMaxWords: number;
    frameZeroStampStiffness: number;
    frameZeroStampScaleStart: number;
    frameZeroStampScaleEnd: number;
  };
}

export const CONFIDENCE_FALLBACK_THRESHOLD = 0.8;

export const Z_INDEX_STACK: ZIndexStack = {
  backgroundAsset: 10,
  scrim: 20,
  cardsAndData: 30,
  unifiedSubtitles: 40,
  brandBadge: 50,
} as const;

export const TRACK_A_SAFE_ZONE: SafeZoneMargins = {
  top: 140,
  bottom: 340,
  inline: 60,
  left: 60,
  right: 60,
} as const;

export const TRACK_B_SAFE_ZONE: SafeZoneMargins = {
  top: 92,
  bottom: 92,
  inline: 116,
  left: 116,
  right: 116,
} as const;

export const PRODUCTION_BLUEPRINTS: Record<BlueprintId, ProductionBlueprint> = {
  athar_tiktok_ar: {
    blueprint_id: "athar_tiktok_ar",
    track: "track_a",
    aspect_ratio: "9:16",
    width: 1080,
    height: 1920,
    fps: 60,
    language: "ar",
    direction: "rtl",
    target_duration_min_sec: 26,
    target_duration_max_sec: 33,
    target_word_count_min: 65,
    target_word_count_max: 85,
    safe_margins: TRACK_A_SAFE_ZONE,
    frame_zero_hook_enabled: true,
    closing_style: "provocative_question",
    forbid_author_name_in_audio: true,
    supports_chapters: false,
    loop_bridge_frames: 18,
    audio_tail_hold_frames: 15,
    min_card_items: 2,
    max_card_items: 3,
    min_card_words: 3,
    max_card_words: 6,
    z_index_stack: Z_INDEX_STACK,
  },
  athar_youtube_ar: {
    blueprint_id: "athar_youtube_ar",
    track: "track_b",
    aspect_ratio: "16:9",
    width: 1920,
    height: 1080,
    fps: 30,
    language: "ar",
    direction: "rtl",
    target_duration_min_sec: 420,
    target_duration_max_sec: 600,
    target_word_count_min: 1050,
    target_word_count_max: 1650,
    safe_margins: TRACK_B_SAFE_ZONE,
    frame_zero_hook_enabled: true,
    closing_style: "narrative_synthesis",
    forbid_author_name_in_audio: false,
    supports_chapters: true,
    loop_bridge_frames: 0,
    audio_tail_hold_frames: 0,
    min_card_items: 2,
    max_card_items: 3,
    min_card_words: 3,
    max_card_words: 6,
    z_index_stack: Z_INDEX_STACK,
  },
  documentary_longform_en: {
    blueprint_id: "documentary_longform_en",
    track: "track_b",
    aspect_ratio: "16:9",
    width: 1920,
    height: 1080,
    fps: 30,
    language: "en",
    direction: "ltr",
    target_duration_min_sec: 60,
    target_duration_max_sec: 900,
    target_word_count_min: 150,
    target_word_count_max: 2400,
    safe_margins: TRACK_B_SAFE_ZONE,
    frame_zero_hook_enabled: true,
    closing_style: "documentary_epilogue",
    forbid_author_name_in_audio: false,
    supports_chapters: true,
    loop_bridge_frames: 0,
    audio_tail_hold_frames: 0,
    min_card_items: 2,
    max_card_items: 4,
    min_card_words: 3,
    max_card_words: 18,
    z_index_stack: Z_INDEX_STACK,
  },
};
