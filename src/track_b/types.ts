import { ATHAR_PALETTE } from "../visual_engine/theme";
import { loadFont as loadInterFont } from "@remotion/google-fonts/Inter";
import { loadFont as loadJetBrainsMonoFont } from "@remotion/google-fonts/JetBrainsMono";
import { loadFont as loadPlayfairFont } from "@remotion/google-fonts/PlayfairDisplay";
import type { EmotionTone } from "../visual_engine/atmosphere";
import type { VisualScenePayload } from "../visual_engine/types";

export type VisualComponentType =
  | "KineticTitleCard"
  | "SplitComparison"
  | "AnimatedStatCounter"
  | "TimelineFlow"
  | "MindMapDiagram"
  | "QuoteSpotlight"
  | "DataBarChart"
  | "LineTrendGraph"
  | "HighlightedDocument"
  | "ProcessSteps"
  | "ContrastCallout"
  | "ChapterDivider"
  | "FocusChecklist"
  | "SummaryTakeawayCard";

export type MvpComponentType =
  | "KineticTitleCard"
  | "SplitComparison"
  | "QuoteSpotlight"
  | "DataBarChart"
  | "HighlightedDocument";

export const LEGACY_COMPONENT_ALIASES: Record<string, VisualComponentType> = {
  ColdOpenHook: "KineticTitleCard",
  KineticQuoteReveal: "QuoteSpotlight",
  AnimatedDataChart: "DataBarChart",
  BookCitationCard: "HighlightedDocument",
  HorizontalTimeline: "TimelineFlow",
  PsychExperimentCard: "ProcessSteps",
  CausalFlowMap: "MindMapDiagram",
  RedactedDocument: "HighlightedDocument",
  StatCounterHighlight: "AnimatedStatCounter",
  ScenarioDialogueUI: "ContrastCallout",
  PatternInterruptChapterCard: "ChapterDivider",
  DocumentaryPhotoFrame: "SummaryTakeawayCard",
  EvidenceMatrixGrid: "FocusChecklist",
};

export const normalizeVisualComponentName = (
  component: string
): VisualComponentType | string => {
  const clean = String(component || "").trim();
  if (Object.prototype.hasOwnProperty.call(LEGACY_COMPONENT_ALIASES, clean)) {
    return LEGACY_COMPONENT_ALIASES[clean];
  }
  return clean;
};

export interface ChannelColorPalette {
  bg: string;
  surface: string;
  primary: string;
  accent: string;
  text: string;
}

export interface ChannelProfileConfig {
  id?: string | null;
  slug: string;
  name: string;
  niche: string;
  tone_style: string;
  pacing_profile: string;
  color_palette: ChannelColorPalette;
  default_voice_engine: "kokoro" | "edge_andrew" | "ab_compare";
  default_target_duration_sec: number;
  learned_rules: string[];
  is_active: boolean;
}

export interface WordTimestamp {
  word: string;
  start_ms: number;
  end_ms: number;
  start_frame: number;
  end_frame: number;
}

export interface TrackBJobConfig {
  episode_slug: string;
  topic: string;
  target_duration_sec: number;
  fps: 30;
  width: 1920;
  height: 1080;
  crf: number;
  voice_engine: "kokoro" | "edge_andrew" | "ab_compare";
  whisper_model: "small.en" | "base.en";
  max_llm_retries: number;
  max_schema_repairs: number;
  dry_run_only: boolean;
  channel_slug?: string | null;
  channel_profile?: ChannelProfileConfig | null;
}

export interface VisualSceneNode {
  scene_id: string;
  chapter_index: number;
  component: VisualComponentType | string;
  start_frame: number;
  duration_frames: number;
  headline: string;
  subtext: string;
  data_payload: Record<string, unknown>;
  asset_ref: string | null;
  fallback_motif: string;
  pattern_interrupt: boolean;
  max_headline_chars: number;
  max_subtext_chars: number;
  template_id?: string;
  visual_payload?: Partial<VisualScenePayload>;
  emotion_tone?: EmotionTone;
  is_story_moment?: boolean;
  is_breather?: boolean;
  show_light_leak?: boolean;
  emphasis_keyword?: string;
  editorial_callout?: string;
  word_timestamps?: Array<{ word: string; startSec: number; endSec: number }>;
}

export interface ChapterManifestEntry {
  chapter_index: number;
  title?: string;
  start_frame?: number;
  end_frame?: number;
  duration_frames?: number;
  shard_cache_key?: string;
  audio_sha256?: string;
  chapter_wav?: string | null;
}

export interface VisualIR {
  schema_version: string;
  episode_slug: string;
  config: TrackBJobConfig;
  total_frames: number;
  chapter_hashes: Record<string, string>;
  scenes: VisualSceneNode[];
  chapters_manifest: ChapterManifestEntry[];
}

export interface ThumbnailBlueprint {
  concept_name: string;
  focal_subject: string;
  contrast_scheme: string;
  overlay_text: string;
}

export interface TrackBThumbnailEpisodeMeta {
  title: string;
  badge?: string;
  mediaUrl?: string;
  accentStat?: string;
}

export type TrackBDocumentaryProps = {
  visualIr: VisualIR;
  chapterIndex: number | null;
  amplitudeEnvelope?: number[];
  assetBaseUrl?: string;
  themePalette?: Partial<ChannelColorPalette>;
  thumbnail?: TrackBThumbnailEpisodeMeta;
};

export type TrackBThumbnailProps = {
  blueprint?: ThumbnailBlueprint;
  topic?: string;
  episodeSlug?: string;
  title?: string;
  badge?: string;
  hookBadge?: string;
  kicker?: string;
  accentColor?: string;
  mediaUrl?: string;
  accentStat?: string;
  thumbnail?: TrackBThumbnailEpisodeMeta;
};

export interface EditorialFonts {
  sans: string;
  serif: string;
  mono: string;
}

export const EDITORIAL_TOKENS = {
  width: 1920,
  height: 1080,
  fps: 30,
  bg: ATHAR_PALETTE.charcoal,
  bgGradient: `radial-gradient(circle at 50% 35%, ${ATHAR_PALETTE.charcoalElevated} 0%, ${ATHAR_PALETTE.charcoal} 75%)`,
  card: ATHAR_PALETTE.charcoalElevated,
  cardElevated: ATHAR_PALETTE.charcoalNested,
  border: "#26282E",
  gridLine: "#1A1D22",
  crimson: ATHAR_PALETTE.redInk,
  crimsonMuted: ATHAR_PALETTE.redInkSoft,
  gold: ATHAR_PALETTE.gold,
  goldMuted: ATHAR_PALETTE.goldSoft,
  teal: ATHAR_PALETTE.gold,
  textPrimary: ATHAR_PALETTE.editorialInk,
  textSecondary: "#D8D2C6",
  textMuted: ATHAR_PALETTE.mutedInk,
} as const;

export interface ResolvedTrackBTheme {
  bg: string;
  bgGradient: string;
  card: string;
  cardElevated: string;
  border: string;
  gridLine: string;
  crimson: string;
  crimsonMuted: string;
  gold: string;
  goldMuted: string;
  teal: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  channelName?: string;
}

export const resolveTrackBTheme = (
  profile?: ChannelProfileConfig | null,
  overridePalette?: Partial<ChannelColorPalette>
): ResolvedTrackBTheme => {
  const cp = profile?.color_palette;
  const bg = overridePalette?.bg || cp?.bg || EDITORIAL_TOKENS.bg;
  const card = overridePalette?.surface || cp?.surface || EDITORIAL_TOKENS.card;
  const primary = overridePalette?.primary || cp?.primary || EDITORIAL_TOKENS.gold;
  const accent = overridePalette?.accent || cp?.accent || EDITORIAL_TOKENS.gold;
  const textPrimary = overridePalette?.text || cp?.text || EDITORIAL_TOKENS.textPrimary;

  return {
    bg,
    bgGradient: `radial-gradient(circle at 50% 35%, ${card} 0%, ${bg} 78%)`,
    card,
    cardElevated: card,
    border: EDITORIAL_TOKENS.border,
    gridLine: EDITORIAL_TOKENS.gridLine,
    crimson: EDITORIAL_TOKENS.crimson,
    crimsonMuted: EDITORIAL_TOKENS.crimsonMuted,
    gold: primary,
    goldMuted: `${primary}29`,
    teal: accent,
    textPrimary,
    textSecondary: EDITORIAL_TOKENS.textSecondary,
    textMuted: EDITORIAL_TOKENS.textMuted,
    channelName: profile?.name,
  };
};

let cachedFonts: EditorialFonts | null = null;

/**
 * Safely loads Google Fonts with instant system fallbacks so offline renders
 * never throw if network font fetching is unavailable.
 */
export const loadEditorialFonts = (): EditorialFonts => {
  if (cachedFonts) {
    return cachedFonts;
  }

  let interFamily = "Inter";
  let playfairFamily = "Playfair Display";
  let monoFamily = "JetBrains Mono";

  try {
    const inter = loadInterFont("normal", {
      weights: ["400", "600", "700", "800"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    interFamily = inter.fontFamily;
  } catch {
    interFamily = "Inter";
  }

  try {
    const playfair = loadPlayfairFont("normal", {
      weights: ["600", "700", "800"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    playfairFamily = playfair.fontFamily;
  } catch {
    playfairFamily = "Playfair Display";
  }

  try {
    const mono = loadJetBrainsMonoFont("normal", {
      weights: ["400", "600", "700"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    monoFamily = mono.fontFamily;
  } catch {
    monoFamily = "JetBrains Mono";
  }

  cachedFonts = {
    sans: `"${interFamily}", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`,
    serif: `"${playfairFamily}", "Playfair Display", Georgia, serif`,
    mono: `"${monoFamily}", "JetBrains Mono", ui-monospace, SFMono-Regular, monospace`,
  };
  return cachedFonts;
};

export const clampNum = (v: number, min: number, max: number): number => {
  if (!Number.isFinite(v)) {
    return min;
  }
  if (min > max) {
    return min;
  }
  return Math.min(max, Math.max(min, v));
};

export const truncateSafe = (text: string, maxChars: number): string => {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  const limit = Math.max(1, Math.floor(maxChars));
  if (normalized.length <= limit) {
    return normalized;
  }
  if (limit <= 3) {
    return normalized.slice(0, limit);
  }
  const sliced = normalized.slice(0, limit - 3);
  const lastSpace = sliced.lastIndexOf(" ");
  const base = lastSpace > Math.floor(limit * 0.5) ? sliced.slice(0, lastSpace) : sliced;
  return `${base.trim()}...`;
};

const isUpperOrWideChar = (ch: string): boolean => {
  if (ch === "M" || ch === "W" || ch === "m" || ch === "w") {
    return true;
  }
  return ch >= "A" && ch <= "Z";
};

const measureWordUnits = (word: string): number => {
  let units = 0;
  for (let i = 0; i < word.length; i += 1) {
    units += isUpperOrWideChar(word.charAt(i)) ? 1.16 : 1.0;
  }
  return units;
};

const countWrappedLinesForUnits = (text: string, unitsPerLine: number): number => {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const limit = Math.max(2, unitsPerLine);
  const paragraphs = trimmed.split(/\r?\n/);
  let totalLines = 0;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const para = paragraphs[pIdx].trim();
    if (!para) {
      totalLines += 1;
      continue;
    }
    const words = para.split(/\s+/);
    let currentWidth = 0;
    let linesInPara = 1;

    for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
      const wordUnits = measureWordUnits(words[wIdx]);
      if (wordUnits > limit) {
        if (currentWidth > 0) {
          linesInPara += 1;
          currentWidth = 0;
        }
        const extra = Math.max(1, Math.ceil(wordUnits / limit));
        linesInPara += extra - 1;
        const remainder = wordUnits % limit;
        currentWidth = remainder > 0 ? remainder : limit;
      } else if (currentWidth === 0) {
        currentWidth = wordUnits;
      } else if (currentWidth + 1.0 + wordUnits <= limit) {
        currentWidth += 1.0 + wordUnits;
      } else {
        linesInPara += 1;
        currentWidth = wordUnits;
      }
    }
    totalLines += linesInPara;
  }

  return totalLines;
};

/**
 * Layer-2 LTR Text Overflow Defense (ADR-05):
 * Deterministically shrinks font size inside [minPx, maxPx] until wrapped
 * English copy fits inside boxWidthPx * maxLines.
 */
export const fitFontSize = (
  text: string,
  opts: {
    maxPx: number;
    minPx: number;
    boxWidthPx: number;
    maxLines: number;
    charWidthRatio?: number;
  }
): number => {
  const maxPx = Math.max(1, Math.round(opts.maxPx));
  const minPx = clampNum(Math.round(opts.minPx), 1, maxPx);
  const maxLines = Math.max(1, Math.floor(opts.maxLines));
  const charRatio = clampNum(opts.charWidthRatio ?? 0.56, 0.35, 0.9);
  const boxWidthPx = Math.max(60, opts.boxWidthPx);

  if (!text || !text.trim()) {
    return maxPx;
  }

  for (let size = maxPx; size >= minPx; size -= 1) {
    const unitsPerLine = boxWidthPx / (size * charRatio);
    const lines = countWrappedLinesForUnits(text, unitsPerLine);
    if (lines <= maxLines) {
      return size;
    }
  }
  return minPx;
};
