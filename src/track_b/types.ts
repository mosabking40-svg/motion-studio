import { loadFont as loadInterFont } from "@remotion/google-fonts/Inter";
import { loadFont as loadJetBrainsMonoFont } from "@remotion/google-fonts/JetBrainsMono";
import { loadFont as loadPlayfairFont } from "@remotion/google-fonts/PlayfairDisplay";

export type VisualComponentType =
  | "ColdOpenHook"
  | "KineticQuoteReveal"
  | "AnimatedDataChart"
  | "SplitComparison"
  | "BookCitationCard"
  | "HorizontalTimeline"
  | "PsychExperimentCard"
  | "CausalFlowMap"
  | "RedactedDocument"
  | "StatCounterHighlight"
  | "ScenarioDialogueUI"
  | "PatternInterruptChapterCard"
  | "DocumentaryPhotoFrame"
  | "EvidenceMatrixGrid";

export type MvpComponentType =
  | "ColdOpenHook"
  | "KineticQuoteReveal"
  | "AnimatedDataChart"
  | "SplitComparison"
  | "BookCitationCard";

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
}

export interface VisualSceneNode {
  scene_id: string;
  chapter_index: number;
  component: VisualComponentType;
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

export type TrackBDocumentaryProps = {
  visualIr: VisualIR;
  chapterIndex: number | null;
  amplitudeEnvelope?: number[];
  assetBaseUrl?: string;
};

export type TrackBThumbnailProps = {
  blueprint: ThumbnailBlueprint;
  topic?: string;
  episodeSlug?: string;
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
  bg: "#0A0D14",
  bgGradient: "radial-gradient(circle at 50% 35%, #151D2E 0%, #0A0D14 75%)",
  card: "#131926",
  cardElevated: "#1A2233",
  border: "#243047",
  gridLine: "#1A2336",
  crimson: "#E63946",
  crimsonMuted: "rgba(230, 57, 70, 0.16)",
  gold: "#F4B942",
  goldMuted: "rgba(244, 185, 66, 0.16)",
  teal: "#38BDF8",
  textPrimary: "#F1F5F9",
  textSecondary: "#CBD5E1",
  textMuted: "#94A3B8",
} as const;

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
