import type { ThemeId } from "../../config/themes";
import type {
  MotionBeatSpec,
  ViralSpinoffBound,
  WordTimingsManifest,
} from "../../motion/palette";
import type { BlueprintId, FocalPoint } from "../../types/studio";
import type { EmotionTone } from "../../visual_engine/atmosphere";
import type { VisualScenePayload } from "../../visual_engine/types";

export type { MotionBeatSpec, ViralSpinoffBound, WordTimingsManifest };

export type PlatformType = "tiktok" | "youtube";
export type ProductionMode = "standard_30s" | "loop_shock_15s" | "youtube_long";
export type ToneIntensity = "sharp" | "balanced";
export type { ThemeId };

export type SceneTemplateName =
  | "hook"
  | "comparison"
  | "stat_timeline"
  | "cutout_story"
  | "book_reveal"
  | "peak_quote"
  | "practical"
  | "pause_dossier"
  | "full_bleed_kinetic"
  | "animated_data_visual"
  | "document_highlighter"
  | "split_contrast";

export type SceneEmotion =
  | "hook"
  | "tension"
  | "philosophy"
  | "revelation"
  | "calm"
  | "action"
  | "takeaway"
  | "loop";

export type SfxCueName =
  | "paper-tear"
  | "page-flip"
  | "whip-pan"
  | "pen-scratch"
  | "clock-tick"
  | "heartbeat"
  | "bass-boom"
  | "riser"
  | "camera-click"
  | "chime-gold"
  | "whoosh-soft"
  | "ambient-drone"
  | "paper-slide"
  | "marker-swipe"
  | "stat-tick"
  | "athar_stamp"
  | "bass_impact"
  | "brush_slash"
  | "whip_whoosh"
  | "light_flare"
  | "paper_rip"
  | "punch_thud"
  | "ink_scratch"
  | "highlighter_sweep"
  | "stat_tick"
  | "dossier_flip"
  | "chime_revelation"
  | "riser_tension"
  | "dark_ambient_bed"
  | "cinema_sub_boom"
  | "cinema_whoosh"
  | "cinema_riser"
  | "cinema_pen_highlight"
  | "sfx_sub_hit"
  | "sfx_paper"
  | "sfx_marker"
  | "sfx_stamp"
  | "sfx_whoosh"
  | "mood_mystery"
  | "mood_tension"
  | "mood_resolution"
  | "whoosh"
  | "stamp_slam"
  | "sub_impact"
  | "paper_rustle"
  | "highlighter"
  | "ping";

export type TransitionKind = "whip_pan" | "light_leak" | "paper_rip" | "punch_zoom" | "cut" | "zoom_punch";

export type SceneArchetypeName =
  | "HookImpactScene"
  | "SplitPhilosophyScene"
  | "RealityTensionScene"
  | "QuestionCardScene"
  | "PracticalBlueprintScene"
  | "LoopTakeawayScene"
  | "book-card"
  | "author-quote"
  | "real-world-card"
  | "hook-card"
  | "twist-card"
  | "signature-outro"
  | "BookCardScene"
  | "AuthorQuoteScene"
  | "RealWorldCardScene"
  | "HookCardScene"
  | "TwistCardScene"
  | "SignatureOutroScene"
  | SceneTemplateName;

export type MicroBeatKind =
  | "stamp"
  | "ink-draw"
  | "highlighter"
  | "zoom-punch"
  | "card-slide"
  | "pin-pop";

export interface MicroBeatSpec {
  type: MicroBeatKind;
  atProgress?: number;
  atSec?: number;
  sfx?: SfxCueName;
  volume?: number;
}

export type RoughAnnotationType =
  | "circle"
  | "underline"
  | "cross-out"
  | "arrow"
  | "bracket";

export interface SceneAnnotationSpec {
  type: RoughAnnotationType;
  color?: string;
  targetWord?: string;
  atProgress?: number;
  strokeWidth?: number;
  insetPct?: number;
  anchor?: "hero" | "secondary";
}

export interface SceneAssetSpec {
  id: string;
  prompt: string;
  type: "cutout" | "backdrop";
  filename?: string | null;
  localPath?: string | null;
  isRealPhoto?: boolean;
  isBookCover?: boolean;
  motif?: string;
  tint?: "obsidian" | "gold" | "crimson" | "parchment" | "monochrome";
  bottomFeather?: boolean;
}

export type ComparisonSideVerdict = "positive" | "negative";

export interface ComparisonData {
  sideALabel: string;
  sideAText?: string;
  sideAMotif?: string;
  sideAQueryEn?: string;
  sideAMediaPath?: string | null;
  sideAVerdict?: ComparisonSideVerdict;
  top_verdict?: ComparisonSideVerdict;
  left_verdict?: ComparisonSideVerdict;
  sideBLabel: string;
  sideBText?: string;
  sideBMotif?: string;
  sideBQueryEn?: string;
  sideBMediaPath?: string | null;
  sideBVerdict?: ComparisonSideVerdict;
  bottom_verdict?: ComparisonSideVerdict;
  right_verdict?: ComparisonSideVerdict;
  left_sub?: string;
  right_sub?: string;
  positiveSide?: "A" | "B";
  positive_side?: "top" | "bottom" | "left" | "right" | "A" | "B";
}

export interface StatTimelineData {
  value?: number;
  to?: number;
  target?: number;
  from?: number;
  prefix?: string;
  suffix?: string;
  unitLabel?: string;
  isYear?: boolean;
  timelineTicks?: string[];
  subtitle?: string;
}

export interface WordTimingEntry {
  text: string;
  startMs: number;
  endMs: number;
}

export interface DeskPosition {
  x: number;
  y: number;
  rotation?: number;
  scale?: number;
}

export interface KineticAccentSpec {
  type: "counter" | "timeline" | "badge";
  /** Counter start & target numbers (e.g. 1 -> 37) */
  from?: number;
  to?: number;
  prefix?: string;
  suffix?: string;
  /** Optional Arabic subtitle/label shown beside or beneath the accent */
  label?: string;
  /** Timeline tick labels (e.g. ["يوم ١", "يوم ٣٠", "يوم ١٨٠", "يوم ٣٦٥"]) */
  ticks?: string[];
  /** Normalized progress (0..1) inside the scene when the accent activates */
  atProgress?: number;
  /** Duration in seconds for counter roll / tick reveal */
  durationSec?: number;
}

export type VisualBeatModule =
  | "archival_photo"
  | "animated_chart"
  | "map_route"
  | "rapid_counter"
  | "decision_flow"
  | "vs_comparison"
  | "newspaper_highlight"
  | "clean_typography";

export interface VisualBeatChartPoint {
  label: string;
  value: number;
  displayValue?: string;
  highlight?: boolean;
  note?: string;
}

export interface VisualBeatSpec {
  id?: string;
  startSec?: number;
  endSec?: number;
  startFraction?: number;
  endFraction?: number;
  at_progress?: number;
  triggerPhrase?: string;
  cue_phrase?: string;
  triggerKeywords?: string[];
  keyword?: string;
  module: VisualBeatModule;
  headline?: string;
  title?: string;
  sublabel?: string;
  subtitle?: string;
  accentColor?: "gold" | "crimson" | "red" | "ink";
  highlight_color?: "gold" | "crimson";
  chartPoints?: VisualBeatChartPoint[];
  chart_points?: VisualBeatChartPoint[];
  counterFrom?: number;
  from_value?: number;
  counterTo?: number;
  to_value?: number;
  counterPrefix?: string;
  counterSuffix?: string;
  value_label?: string;
  currency_note?: string;
  routeFrom?: string;
  from_location?: string;
  routeTo?: string;
  to_location?: string;
  routeDate?: string;
  date_stamp?: string;
  flowNodes?: string[];
  steps?: string[];
  calloutQuote?: string;
  badgeText?: string;
  callout_badge?: string;
}

export type ThumbnailContrastCue =
  | "shock"
  | "paradox"
  | "collapse"
  | "secret_file";

export interface ThumbnailConceptBlueprint {
  thumbnail_hook: string;
  highlight_word?: string;
  numeric_badge?: string;
  dominant_focal_visual: string;
  emotional_contrast_cue: ThumbnailContrastCue;
  directional_trigger?: "arrow_red" | "arrow_gold" | "marker_circle" | "value_contrast";
  safe_zone_reserved?: "bottom_right";
}

export interface TestAndCompareConcept {
  angle_type?:
    | "paradox_number_shock"
    | "personal_social_provocation"
    | "hidden_mechanism_mystery"
    | string;
  title?: string;
  thumbnail_hook: string;
  thumbnail_visual_brief?: string;
  highlight_word?: string;
  numeric_cue?: string;
  accent_tone?: "gold" | "red";
  hero_image_path?: string;
  secondary_image_path?: string;
  variant?: "A" | "B" | "C";
}

export type MotionStageType =
  | "hero_kinetic"
  | "gauge_barrier"
  | "vector_prism"
  | "split_wipe"
  | "evidence_highlighter"
  | "parallax_25d"
  | "editorial_scene_full"
  | "broll_video"
  | "archival_doc";

export type MomentumDirection = "push_in" | "pan_right" | "pan_left" | "rise";

export interface WordImpulseCue {
  frame: number;
  strength: number;
}

export interface TextBehindSubjectSpec {
  text: string;
  accent_gold?: boolean;
}

export interface SilenceDropWindowSpec {
  start_frame: number;
  end_frame: number;
  riser_start_frame: number;
}

export interface EvidenceHighlighterSpec {
  lines: string[];
  source_label?: string;
}

export type VectorPrismIconShape =
  | "circle"
  | "shield"
  | "barrier"
  | "arrow"
  | "clock"
  | "brain"
  | "chain"
  | "target"
  | "bars";

export interface ActLayoutContract {
  subject_zone: "center" | "top" | "left" | "right";
  text_zone: "top" | "center" | "bottom_safe";
}

export interface VectorPrismNodeSpec {
  id: string;
  label_ar: string;
  icon_shape: VectorPrismIconShape;
  x: number;
  y: number;
}

export interface VectorPrismEdgeSpec {
  from: string;
  to: string;
  curve?: number;
}

export interface MotionSpec {
  stage_type: MotionStageType;
  layout_contract?: ActLayoutContract;
  carry_transition?:
    | "whip_rtl"
    | "dive_push"
    | "paper_peel"
    | "tear_apart"
    | "match_expand"
    | "cut_on_motion";
  pacing_class?: "punch" | "standard" | "breathe";
  // VectorPrismStage structured semantic choreography
  nodes?: VectorPrismNodeSpec[];
  edges?: VectorPrismEdgeSpec[];
  morph_from?: VectorPrismIconShape;
  morph_to?: VectorPrismIconShape;
  /** Progressive reveal spotlight index across consecutive vector_prism beats (`0, 1, 2`) */
  active_index?: number;
  /** Optional ending spotlight index so the final vector_prism beat sweeps through any remaining cards */
  active_index_end?: number;
  // AnimatedGaugeStage grounded numeric threshold barrier
  initial_pct?: number;
  barrier_label_ar?: string;
  final_pct?: number;
  break_on_word?: string;
  // EvidenceHighlighterStage archival lines
  lines?: string[];
  source_label?: string;
}

export interface VideoSceneSpec {
  id: string;
  archetype?: SceneArchetypeName;
  type?: SceneArchetypeName;
  narration_text?: string;
  narration?: string;
  narration_tashkeel?: string;
  displayText: string;
  display_text?: string;
  spokenText: string;
  tts_text?: string;
  tone_hint?:
    | "hook_intriguing"
    | "narrative_steady"
    | "tension_rising"
    | "climax_urgent"
    | "reflection_calm";
  emotion: SceneEmotion;
  sfxCue?: SfxCueName;
  voiceRate?: string;
  voicePitch?: string;
  assets?: SceneAssetSpec[];
  visualPrompt?: string;
  assetType?: "cutout" | "backdrop";
  secondaryText?: string;
  steps?: string[];
  highlightWords?: string[];
  annotations?: SceneAnnotationSpec[];
  kineticAccent?: KineticAccentSpec;
  deskPosition?: DeskPosition;
  estimatedDurationSec?: number;
  bookTitle?: string;
  bookSubtitle?: string;
  authorName?: string;
  authorRole?: string;
  quoteText?: string;
  highlightPhrase?: string;
  highlightCuePhrase?: string;
  line2CuePhrase?: string;
  highlighterColor?: "crimson" | "gold";
  hookHeadline?: string;
  hookKeyword?: string;
  stampText?: string;
  dossierTag?: string;
  fieldNoteLabel?: string;
  fieldNoteAction?: string;
  strikeWord?: string;
  clockLabel?: string;
  illustrationCuePhrase?: string;
  checkmarkCuePhrase?: string;
  microBeats?: MicroBeatSpec[];
  chapterTitle?: string;
  chapterNumber?: number;
  isChapterStart?: boolean;
  template?: SceneTemplateName | string;
  visual_mode?: "photo" | "archival_person" | "graphic_only" | "integrated_cutout" | "editorial_scene_full" | "broll_video" | "archival_doc" | "cutout_prop" | "editorial_scene";
  camera_framing?: "wide" | "medium" | "close";
  focal_x?: number;
  focal_y?: number;
  allow_hand_circle?: boolean;
  dhash_hex?: string;
  motion_spec?: MotionSpec;
  image_query?: string;
  entity_name?: string;
  visual_search_query_en?: string;
  mediaPath?: string | null;
  imageUrl?: string | null;
  mediaUrl?: string | null;
  backgroundImage?: string | null;
  photoUrl?: string | null;
  video_url?: string | null;
  videoUrl?: string | null;
  backgroundVideo?: string | null;
  brollUrl?: string | null;
  bookCoverPath?: string | null;
  focalPoint?: FocalPoint | null;
  focal_point?: FocalPoint | null;
  book_title_en?: string;
  author_en?: string;
  comparisonData?: ComparisonData;
  statData?: StatTimelineData;
  dossier_items?: string[];
  margin_note?: string;
  transition?: TransitionKind;
  word_timings?: WordTimingEntry[];
  mediaRelevanceSkipped?: boolean;
  template_id?: string;
  visual_payload?: Partial<VisualScenePayload>;
  emotion_tone?: EmotionTone;
  is_story_moment?: boolean;
  visual_beats?: VisualBeatSpec[];
  motion_beats?: MotionBeatSpec[];
  silence_intro?: boolean;
  re_hook?: boolean;
  clip_worthy?: boolean;
  is_breather?: boolean;
  show_light_leak?: boolean;
  emphasis_keyword?: string;
  editorial_callout?: string;
  use_retention_engine?: boolean;
  technique_id?: string;
  confidence_score?: number;
  selection_reason?: string;
  asset_guard_passed?: boolean | null;
  asset_guard_reason?: string;
  // Step 2 & 3 Dark Paper-Collage Documentary Engine fields
  cutout_url?: string | null;
  bg_blur_url?: string | null;
  /** Phase 2 CPU-only ONNX Depth-Anything-V2 + dilated LaMa 3D multi-plane parallax metadata */
  depth_3d?: {
    ready: boolean;
    mode: "multiplane_3d" | "depth_zoom_only" | string;
    fg_url?: string | null;
    bg_inpaint_url?: string | null;
    bg_inpaint_bokeh_url?: string | null;
    fg_coverage?: number;
    fg_cx?: number;
    fg_cy?: number;
    fg_top_y?: number;
    fg_upper_band_coverage?: number;
    touches_bottom?: boolean;
    touches_top?: boolean;
    touches_left?: boolean;
    touches_right?: boolean;
    camera_move?:
      | "dolly_in_orbit"
      | "truck_right_reveal"
      | "truck_left_reveal"
      | "pedestal_rise"
      | "rack_focus_push"
      | string;
    depth_std?: number;
    inpaint_backend?: string;
    inpaint_dilate_px?: number;
  };
  /** Phase 3 headless Blender 4.2 LTS Cycles CPU bespoke ray-traced 3D hero scene metadata */
  blender_3d?: {
    enabled: boolean;
    ready: boolean;
    archetype:
      | "obsidian_hourglass"
      | "neural_synapse_core"
      | "domino_chain_reaction"
      | "golden_scale_balance"
      | "monolith_data_pillars"
      | "labyrinth_vault_door"
      | string;
    seed: number;
    accent_palette: string;
    hero_metric?: string | null;
    camera_style: string;
    duration_frames: number;
    video_url?: string | null;
    fallback_reason?: string;
  };
  source_provider?: string | null;
  entry_momentum?: MomentumDirection;
  exit_momentum?: MomentumDirection;
  word_impulses?: WordImpulseCue[];
  text_behind_subject?: TextBehindSubjectSpec;
  evidence_highlighter?: EvidenceHighlighterSpec;
  literal_prop_prompt?: string | null;
  broll_query?: string | null;
  collage_accent?: "gold" | "crimson";
  stamp_text?: string | null;
  highlight_words?: string[];
  station_label?: string | null;
  checklist_items?: string[];
  checklist_title?: string | null;
  target_beat_sec?: number;
  collage_visual_mode?: "integrated_cutout" | "editorial_scene_full" | "cutout_prop" | "broll_video" | "editorial_scene" | "archival_doc" | string;
  legacy_visual_mode?: string;
  custom_override_url?: string | null;
  custom_override_type?: "image" | "video" | null;
  shot_size?: "wide" | "medium" | "close";
  clip_max_sec?: number;
  trim_end_sec?: number;
  events?: Array<{
    trigger_word: string;
    action: "reveal_prop" | "highlight_word" | "draw_circle" | "cross_out" | "pop_number" | "stamp" | "music_dip";
    sfx?: string;
    lead_frames?: number;
    trigger_frame?: number;
    trigger_sec?: number;
    trigger_ms?: number;
    matched_word?: string | null;
    matched_exactly?: boolean;
  }>;
  evidence_cards?: Array<{
    id?: string;
    label: string;
    subtitle?: string;
    imageUrl?: string | null;
    image_url?: string | null;
  }>;
}

export interface AnalystJuryDecision {
  winning_title: string;
  winning_cover_variant: "A" | "B";
  winning_cover_headline?: string;
  winning_hook_headline?: string;
  winning_hook_reason: string;
  confidence_score: number;
  panel_notes_ar: {
    algorithm_analyst: string;
    behavioral_analyst: string;
    visual_director: string;
  };
  scores?: {
    retention: number;
    behavior: number;
    visual: number;
  };
  applied_automatically?: boolean;
}

export interface ViralPostKit {
  caption: string;
  hashtags: string[];
  pinnedComment: string;
}

export interface EpisodeDnaSpec {
  book_slug: string;
  book_title_ar: string;
  platform: PlatformType;
  theme: ThemeId;
  hook_pattern: string;
  psychological_angle: string;
  ending_question_type: string;
  target_duration_sec: number;
  actual_duration_sec?: number;
  word_count: number;
  topic_summary: string;
}

export interface TimelineMapEntry {
  scene_index: number;
  scene_id?: string;
  start_ms: number;
  end_ms: number;
  template: string;
  visual_headline: string;
  narration_text: string;
  highlighted_phrase: string;
  visual_search_query_en: string;
  image_asset_path: string;
  behavioral_role: string;
}

export interface PublishKitSpec {
  title: string;
  cover_text_a: string;
  cover_text_b: string;
  caption: string;
  pinned_comment: string;
}

export interface VideoChapterSpec {
  index: number;
  title: string;
  startSceneId?: string;
}

export interface VideoScriptSpec {
  slug: string;
  platform?: PlatformType;
  fps?: number;
  theme?: ThemeId;
  themeMode?: "auto" | "manual" | "resolved";
  targetDurationSec?: number;
  title: string;
  coverHeadline?: string;
  cover_a_headline?: string;
  cover_b_headline?: string;
  thumbnail_hook?: string;
  thumbnail_concept?: ThumbnailConceptBlueprint;
  thumbnail_blueprint?: ThumbnailConceptBlueprint;
  subtitle?: string;
  voice?: string;
  voiceRate?: string;
  voicePitch?: string;
  voice_config?: {
    voice_engine?: "auto" | "gemini";
    gemini_tts_voice?: string;
    voice_locked?: boolean;
  };
  coverPrompt?: string;
  coverAsset?: string | null;
  coverAHeroPath?: string | null;
  cover_search_query_en?: string;
  episode_visual_world?: {
    setting: string;
    concrete_motifs: string[];
    forbidden_motifs: string[];
  };
  book_title_ar?: string;
  book_title_en?: string;
  author_ar?: string;
  author_en?: string;
  book_slug?: string;
  bookCoverPath?: string | null;
  customBookCoverUrl?: string;
  file_number?: number;
  production_mode?: ProductionMode;
  seamless_loop?: boolean;
  tone_intensity?: ToneIntensity;
  cliffhanger_ref_file?: number;
  source_episode_id?: string;
  channel_handle?: string;
  auto_generated?: boolean;
  jury_decision?: AnalystJuryDecision;
  chapters?: VideoChapterSpec[];
  postKit?: ViralPostKit;
  publish_kit?: PublishKitSpec;
  episode_dna?: EpisodeDnaSpec;
  timeline_map?: TimelineMapEntry[];
  covers?: {
    coverAUrl?: string;
    coverBUrl?: string;
  };
  use_retention_engine?: boolean;
  blueprint_id?: BlueprintId;
  lockedTotalFrames?: number;
  probedAudioDurationSec?: number;
  music_drop_sec?: number;
  music_drop_ms?: number;
  cinema_motion_blur_samples?: number;
  silence_drop_window?: SilenceDropWindowSpec;
  viral_spinoffs?: ViralSpinoffBound[];
  test_and_compare_concepts?: TestAndCompareConcept[];
  wordTimingsManifest?: WordTimingsManifest;
  fast_test_45s?: boolean;
  collage_engine?: boolean;
  storyboard?: StoryboardSceneEntry[];
  scenes: VideoSceneSpec[];
}

export interface StoryboardSceneEntry {
  scene_index: number;
  scene_id?: string;
  start_sec: number;
  end_sec: number;
  spoken_text: string;
  visual_mode: string;
  source_provider?: string;
  literal_prop_prompt?: string;
  broll_query?: string;
  media_url?: string;
  cutout_url?: string;
  bg_blur_url?: string;
  video_url?: string;
  collage_accent?: "gold" | "crimson";
  stamp_text?: string | null;
  highlight_words?: string[];
  station_label?: string;
  custom_override_url?: string | null;
  regenerate_requested?: boolean;
}

export interface WordTiming {
  word: string;
  sceneId: string;
  startMs: number;
  endMs: number;
  startFrame: number;
  endFrame: number;
}

export interface SceneTiming {
  sceneId: string;
  startMs: number;
  endMs: number;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  wordCount: number;
  word_timings?: WordTimingEntry[];
  bumperMs?: number;
  bumperFrames?: number;
}

export interface VideoTimings {
  slug: string;
  voice: string;
  voiceEngine?: string;
  fps: number;
  totalMs: number;
  audioDurationMs: number;
  tailBufferMs?: number;
  loopTailFrames: number;
  outroSettleFrames?: number;
  outroFadeFrames?: number;
  totalFrames: number;
  usedFallbackTimings: boolean;
  seamlessLoop?: boolean;
  voice_rms_30fps?: number[];
  scenes: SceneTiming[];
  words: WordTiming[];
}

export type UniversalVideoProps = {
  slug: string;
  platform?: PlatformType;
  fps?: number;
  theme?: ThemeId;
  channel_handle?: string;
  file_number?: number;
  seamless_loop?: boolean;
  production_mode?: ProductionMode;
  targetDurationSec?: number;
  use_retention_engine?: boolean;
  blueprint_id?: BlueprintId;
  lockedTotalFrames?: number;
  probedAudioDurationSec?: number;
  music_drop_sec?: number;
  cinema_motion_blur_samples?: number;
  audio_only_export?: boolean;
  silence_drop_window?: SilenceDropWindowSpec;
  wordTimingsManifest?: WordTimingsManifest;
  script: VideoScriptSpec;
  timings: VideoTimings;
};

export type CoverPosterProps = {
  slug: string;
  platform?: PlatformType;
  theme?: ThemeId;
  channel_handle?: string;
  variant?: "A" | "B" | "C";
  file_number?: number;
  coverHeadline?: string;
  coverHeadlineA?: string;
  coverHeadlineB?: string;
  coverHeadlineC?: string;
  thumbnail_hook?: string;
  thumbnail_concept?: ThumbnailConceptBlueprint;
  numericCue?: string;
  secondaryImagePath?: string;
  bookCoverPath?: string;
  script: VideoScriptSpec;
  heroImagePath?: string;
};
