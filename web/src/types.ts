export type Platform = "tiktok" | "youtube";
export type ThemeId = "power" | "mind" | "habits";
export type ThemeSelection = ThemeId | "auto";
export type ProductionMode = "standard_30s" | "loop_shock_15s" | "youtube_long";
export type ToneIntensity = "sharp" | "balanced";
export type ExploitMode = "remix" | "part2" | "promote_youtube";
export type VoiceEnginePreference = "auto" | "gemini";

export interface PublishKit {
  title: string;
  cover_text_a: string;
  cover_text_b: string;
  caption: string;
  pinned_comment: string;
}

export type EpisodeStatus =
  | "drafting"
  | "awaiting_approval"
  | "script_ready"
  | "rendering"
  | "completed"
  | "failed"
  | "cancelled";

export type WorkflowMode =
  | "generate_script_only"
  | "render_existing_script"
  | "full_auto"
  | "extract_shorts"
  | "analyze_analytics"
  | "run_forensic"
  | "clone_winner"
  | "exploit_winner";

export type PerformanceTier = "viral" | "strong" | "average" | "underperforming";

export interface EpisodeDna {
  book_slug: string;
  book_title_ar: string;
  platform: Platform;
  theme: ThemeId;
  hook_pattern: string;
  psychological_angle: string;
  ending_question_type: string;
  target_duration_sec: number;
  actual_duration_sec?: number | null;
  word_count: number;
  topic_summary: string;
  file_number?: number | null;
  production_mode?: ProductionMode;
  seamless_loop?: boolean;
  tone_intensity?: ToneIntensity;
  cliffhanger_ref_file?: number | null;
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

export interface AnalyticsMetrics {
  platform: Platform;
  snapshot_hours: number;
  views: number;
  avg_watch_sec: number | null;
  retention_pct: number | null;
  completion_pct: number | null;
  drop_off_sec: number | null;
  likes: number;
  saves: number;
  shares: number;
  comments: number;
  new_followers: number;
  ctr_pct: number | null;
  retention_curve_notes?: string | null;
}

export interface EpisodeAnalyticsSnapshot extends AnalyticsMetrics {
  id?: string;
  episode_id?: string;
  screenshot_urls?: string[];
  diagnosis_status?: string;
  created_at?: string;
}

export interface ForensicDiagnosis {
  performance_tier: PerformanceTier;
  composite_score: number;
  breakdown_scores: {
    attention_grab: number;
    video_completion: number;
    saves_and_shares: number;
    debate_and_comments: number;
  };
  drop_off_pinpoint: {
    scene_index: number;
    timestamp_label: string;
    start_sec: number;
    end_sec: number;
    visual_headline: string;
    narration_excerpt: string;
    diagnosis: string;
  };
  success_pinpoint: {
    scene_indices: number[];
    dominant_driver: string;
    highlight_quote: string;
    diagnosis: string;
  };
  actionable_rules: string[];
  scene_verdicts?: Array<{
    scene_index: number;
    status: "win" | "drop_off" | "neutral";
    reason: string;
  }>;
}

export interface ChannelPlaybook {
  winning_hooks?: string[];
  winning_templates?: string[];
  winning_angles?: string[];
  winning_debate_styles?: string[];
  optimal_duration_sec?: { tiktok?: number; youtube?: number };
  drop_off_traps_to_avoid?: string[];
  top_blueprints?: Array<{
    episode_id: string;
    title: string;
    composite_score: number;
    hook_pattern?: string;
    winning_formula?: string;
  }>;
  cautionary_examples?: Array<{
    episode_id: string;
    title: string;
    composite_score: number;
    drop_off_reason?: string;
  }>;
  covered_topics_memory?: Array<{
    episode_id?: string;
    book_slug?: string;
    book_title_ar?: string;
    title: string;
    psychological_angle?: string;
    hook_pattern?: string;
  }>;
  diagnosed_count?: number;
  updated_at?: string;
}

export interface ClonedWinnerIdea {
  title: string;
  hook_preview: string;
  angle: string;
  book_suggestion: string;
  theme: ThemeSelection;
  platform: Platform;
  target_duration_sec: number;
  prompt_payload: string;
}

export interface MediaCandidate {
  url: string;
  thumbUrl: string;
  source: string;
  title?: string;
}

export interface SceneFocalPoint {
  x: number;
  y: number;
}

export interface SceneAssetGuardInfo {
  passed?: boolean;
  reason?: string;
  fallback_technique_id?: string | null;
  focal_point?: SceneFocalPoint | null;
  has_face?: boolean;
  face_count?: number;
}

export interface SceneAsset {
  id: string;
  filename?: string;
  localPath?: string;
  url?: string;
  source_url?: string;
  focalPoint?: SceneFocalPoint | null;
  rejected_fallback?: string;
  prompt: string;
  type: "cutout" | "backdrop";
  motif?: string;
  tint?: string;
  bottomFeather?: boolean;
}

export interface SceneSpec {
  id: string;
  scene_id?: string;
  archetype?: string;
  template?: string;
  technique_id?: string;
  confidence_score?: number;
  selection_reason?: string;
  asset_guard_passed?: boolean;
  asset_guard?: SceneAssetGuardInfo | null;
  rejected_fallback?: string;
  fallback_applied?: boolean;
  focalPoint?: SceneFocalPoint | null;
  focal_point?: SceneFocalPoint | null;
  visual_search_query_en?: string;
  mediaPath?: string | null;
  mediaUrl?: string | null;
  imageUrl?: string | null;
  localPath?: string | null;
  asset_ref?: string | null;
  assetRef?: string | null;
  backgroundAsset?: string | null;
  photoUrl?: string | null;
  backgroundImage?: string | null;
  mediaRelevanceSkipped?: boolean;
  selectedMediaUrl?: string;
  customMediaDataUrl?: string;
  selectedMediaSource?: string;
  candidateMediaUrls?: MediaCandidate[];
  bookCoverPath?: string;
  book_title_en?: string;
  author_en?: string;
  narration?: string;
  narration_text?: string;
  narration_tashkeel?: string;
  displayText: string;
  spokenText: string;
  emotion?: string;
  sfxCue?: string;
  highlightWords?: string[];
  estimatedDurationSec?: number;
  startFrame?: number;
  durationFrames?: number;
  duration_frames?: number;
  chapterTitle?: string;
  chapterNumber?: number;
  isChapterStart?: boolean;
  hookHeadline?: string;
  headline?: string;
  cardHeadline?: string;
  hookKeyword?: string;
  stampText?: string;
  secondaryText?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  authorName?: string;
  authorRole?: string;
  dossierTag?: string;
  quoteText?: string;
  highlightPhrase?: string;
  strikeWord?: string;
  fieldNoteLabel?: string;
  fieldNoteAction?: string;
  card_text?: string | string[];
  steps?: string[];
  items?: string[];
  bullets?: string[];
  list_items?: string[];
  dossier_items?: string[];
  margin_note?: string;
  visual_payload?: {
    mediaUrl?: string | null;
    focalPoint?: SceneFocalPoint | null;
  } | null;
  // Step 2/3/5 Dark Paper-Collage fields
  cutout_url?: string | null;
  bg_blur_url?: string | null;
  video_url?: string | null;
  source_provider?: string | null;
  literal_prop_prompt?: string | null;
  broll_query?: string | null;
  collage_accent?: "gold" | "crimson";
  stamp_text?: string | null;
  highlight_words?: string[];
  station_label?: string | null;
  custom_override_url?: string | null;
  custom_override_type?: "image" | "video" | null;
  regenerate_requested?: boolean;
  assets?: SceneAsset[];
  annotations?: Array<Record<string, unknown>>;
  kineticAccent?: Record<string, unknown>;
}

export interface JuryDecision {
  winning_title: string;
  winning_cover_variant: "A" | "B";
  winning_cover_headline: string;
  winning_hook_headline: string;
  winning_hook_reason: string;
  confidence_score: number;
  scene_query_upgrades?: Array<{ id: string; visual_search_query_en: string }>;
  panel_notes_ar?: {
    algorithm_analyst?: string;
    behavior_analyst?: string;
    visual_director?: string;
  };
}

export interface StudioSettings {
  channel_handle: string;
  autopilot_auto_render: boolean;
  analytics_config: {
    youtube_channel_id?: string;
    preferred_tone?: ToneIntensity;
    custom_tone_notes?: string;
    voice_engine?: VoiceEnginePreference;
    gemini_tts_voice?: string;
  };
  updated_at?: string;
}

export interface CsvMatchedRow {
  rowIndex: number;
  videoTitle: string;
  episode: Episode;
  confidence: number;
  metrics: AnalyticsMetrics;
}

export interface StoryboardEntry {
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
  custom_override_type?: "image" | "video" | null;
  regenerate_requested?: boolean;
}

export interface SceneOverridePayload {
  scene_index: number;
  scene_id?: string;
  literal_prop_prompt?: string;
  broll_query?: string;
  regenerate_requested?: boolean;
  custom_override_url?: string;
  custom_override_type?: "image" | "video";
}

export interface ScriptJson {
  slug: string;
  platform?: Platform;
  theme?: ThemeId;
  fps?: number;
  totalFrames?: number;
  lockedTotalFrames?: number;
  audioDurationSec?: number;
  probedAudioDurationSec?: number;
  critic_council_summary?: Record<string, unknown>;
  critic_council_report?: Record<string, unknown>;
  themeMode?: "auto" | "manual" | "resolved";
  channel_handle?: string;
  auto_generated?: boolean;
  jury_decision?: JuryDecision | null;
  parentEpisodeId?: string;
  extractIndex?: number;
  targetDurationSec?: number;
  production_mode?: ProductionMode;
  seamless_loop?: boolean;
  tone_intensity?: ToneIntensity;
  file_number?: number | null;
  episode_number?: number | null;
  cliffhanger_ref_file?: number | null;
  cliffhangerEnabled?: boolean;
  source_episode_id?: string | null;
  title?: string;
  description?: string | null;
  thumbnail_url?: string | null;
  video_url?: string | null;
  hook_3s?: string | null;
  coverHeadline?: string;
  cover_a_headline?: string;
  cover_b_headline?: string;
  subtitle?: string;
  contact_sheet_url?: string | null;
  pitch_id?: string | null;
  blueprint_id?: string;
  pillar_tag?: string;
  outro_question?: string;
  thumbnail_concept?: string | null;
  pipeline_flags?: Record<string, unknown>;
  voice?: string;
  voice_config?: {
    voice_engine?: VoiceEnginePreference;
    gemini_tts_voice?: string;
    voice_locked?: boolean;
  };
  coverPrompt?: string;
  coverAsset?: string;
  bookCoverPath?: string;
  customBookCoverUrl?: string;
  bookCoverCandidateUrls?: MediaCandidate[];
  coverAHeroPath?: string;
  book_slug?: string;
  book_title_ar?: string;
  book_title_en?: string;
  author_ar?: string;
  author_en?: string;
  episode_dna?: EpisodeDna;
  timeline_map?: TimelineMapEntry[];
  forensic_diagnosis?: ForensicDiagnosis;
  analytics_snapshots?: EpisodeAnalyticsSnapshot[];
  cloned_ideas?: ClonedWinnerIdea[];
  pending_analytics_images?: string[];
  pending_snapshot_hours?: number;
  covers?: {
    coverAUrl?: string;
    coverBUrl?: string;
    coverCUrl?: string;
    coverUrl?: string;
  };
  workflow_stage?: string;
  fast_test_45s?: boolean;
  qa_score?: number | null;
  qa_report?: Record<string, unknown> | null;
  draft_manifest?: {
    release_tag?: string;
    slug?: string;
    fast_test_45s?: boolean;
    hook?: string;
    angle?: string;
    audio_preview?: { name?: string; tag?: string; download_url?: string; proxy_url?: string; size_bytes?: number } | null;
    covers?: {
      A?: { name?: string; tag?: string; download_url?: string; proxy_url?: string } | null;
      B?: { name?: string; tag?: string; download_url?: string; proxy_url?: string } | null;
      C?: { name?: string; tag?: string; download_url?: string; proxy_url?: string } | null;
    };
    scene_thumbnails?: Array<{ scene_id?: string; url?: string; tier?: string; video_url?: string }>;
    storyboard?: StoryboardEntry[];
  } | null;
  bundle_assets?: {
    release_tag?: string;
    main_video?: { name?: string; download_url?: string; proxy_url?: string; size_bytes?: number; size_mb?: number };
    covers?: {
      A?: { url?: string; asset_name?: string; tag?: string };
      B?: { url?: string; asset_name?: string; tag?: string };
      C?: { url?: string; asset_name?: string; tag?: string };
    };
    spinoffs?: Array<{
      spinoff_id?: string;
      slug?: string;
      title?: string;
      duration_sec?: number;
      asset_name?: string;
      download_url?: string;
      proxy_url?: string;
      size_bytes?: number;
      size_mb?: number;
    }>;
    qa_contact_sheet_url?: string;
    qa_contact_sheet_proxy_url?: string;
  } | null;
  scene_preview_thumbnails?: Array<{ scene_id?: string; url?: string; tier?: string; video_url?: string }>;
  hunter_brief?: { contrarian_hook_seed?: string; hidden_mechanism?: string; primary_anchor_title?: string };
  postKit?: {
    caption?: string;
    hashtags?: string[];
    pinnedComment?: string;
  };
  publish_kit?: PublishKit;
  scenes: SceneSpec[];
}

export interface Episode {
  id: string;
  slug: string;
  platform: Platform;
  blueprint_id?: string | null;
  theme?: ThemeId | null;
  target_duration_sec: number;
  production_mode?: ProductionMode | null;
  seamless_loop?: boolean | null;
  tone_intensity?: ToneIntensity | null;
  file_number?: number | null;
  episode_number?: number | null;
  cliffhanger_ref_file?: number | null;
  source_episode_id?: string | null;
  user_prompt: string;
  topic?: string | null;
  status: EpisodeStatus;
  raw_status?: string | null;
  title: string | null;
  description?: string | null;
  youtube_description?: string | null;
  summary?: string | null;
  hook?: string | null;
  caption: string | null;
  pinned_comment: string | null;
  cover_headline: string | null;
  publish_kit?: PublishKit | null;
  book_slug?: string | null;
  episode_dna?: EpisodeDna | null;
  timeline_map?: TimelineMapEntry[] | null;
  storyboard?: Array<SceneSpec | StoryboardEntry> | { scenes?: SceneSpec[] } | null;
  forensic_diagnosis?: ForensicDiagnosis | null;
  performance_tier?: PerformanceTier | null;
  composite_score?: number | null;
  jury_decision?: JuryDecision | null;
  auto_generated?: boolean | null;
  script_json: ScriptJson | null;
  video_url: string | null;
  render_url?: string | null;
  mp4_url?: string | null;
  thumbnail_url?: string | null;
  poster_url?: string | null;
  cover_url: string | null;
  cover_a_url?: string | null;
  cover_b_url?: string | null;
  cover_c_url?: string | null;
  qa_score?: number | null;
  qa_verdict?: Record<string, unknown> | null;
  bundle_assets?: ScriptJson["bundle_assets"];
  draft_manifest?: ScriptJson["draft_manifest"];
  contact_sheet_url?: string | null;
  actual_duration_sec: number | null;
  error_log: string | null;
  created_at: string;
}

export interface GitHubSettings {
  owner: string;
  repo: string;
  branch: string;
  pat: string;
}
