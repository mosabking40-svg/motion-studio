export type Platform = "tiktok" | "youtube";
export type ThemeId = "power" | "mind" | "habits";
export type ThemeSelection = ThemeId | "auto";

export interface PublishKit {
  title: string;
  cover_text_a: string;
  cover_text_b: string;
  caption: string;
  pinned_comment: string;
}

export type EpisodeStatus =
  | "drafting"
  | "script_ready"
  | "rendering"
  | "completed"
  | "failed";

export type WorkflowMode =
  | "generate_script_only"
  | "render_existing_script"
  | "full_auto"
  | "extract_shorts";

export interface SceneAsset {
  id: string;
  filename?: string;
  localPath?: string;
  prompt: string;
  type: "cutout" | "backdrop";
  motif?: string;
  tint?: string;
  bottomFeather?: boolean;
}

export interface SceneSpec {
  id: string;
  archetype?: string;
  template?: string;
  visual_search_query_en?: string;
  mediaPath?: string;
  bookCoverPath?: string;
  book_title_en?: string;
  author_en?: string;
  displayText: string;
  spokenText: string;
  emotion?: string;
  sfxCue?: string;
  highlightWords?: string[];
  estimatedDurationSec?: number;
  chapterTitle?: string;
  chapterNumber?: number;
  isChapterStart?: boolean;
  hookHeadline?: string;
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
  steps?: string[];
  assets?: SceneAsset[];
  annotations?: Array<Record<string, unknown>>;
  kineticAccent?: Record<string, unknown>;
}

export interface ScriptJson {
  slug: string;
  platform?: Platform;
  theme?: ThemeId;
  themeMode?: "auto" | "manual" | "resolved";
  parentEpisodeId?: string;
  extractIndex?: number;
  targetDurationSec?: number;
  title?: string;
  coverHeadline?: string;
  cover_a_headline?: string;
  cover_b_headline?: string;
  subtitle?: string;
  voice?: string;
  coverPrompt?: string;
  coverAsset?: string;
  bookCoverPath?: string;
  coverAHeroPath?: string;
  book_title_ar?: string;
  book_title_en?: string;
  author_ar?: string;
  author_en?: string;
  covers?: {
    coverAUrl?: string;
    coverBUrl?: string;
  };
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
  theme?: ThemeId | null;
  target_duration_sec: number;
  user_prompt: string;
  status: EpisodeStatus;
  title: string | null;
  caption: string | null;
  pinned_comment: string | null;
  cover_headline: string | null;
  publish_kit?: PublishKit | null;
  script_json: ScriptJson | null;
  video_url: string | null;
  cover_url: string | null;
  cover_a_url?: string | null;
  cover_b_url?: string | null;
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
