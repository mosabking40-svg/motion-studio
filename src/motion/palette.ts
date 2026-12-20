import React from "react";
import { loadFont as loadCairo } from "@remotion/google-fonts/Cairo";
import { loadFont as loadIbmPlexSansArabic } from "@remotion/google-fonts/IBMPlexSansArabic";

const cairo = loadCairo("normal", {
  weights: ["400", "600", "700", "800", "900"],
  subsets: ["arabic", "latin"],
  ignoreTooManyRequestsWarning: true,
});

const ibmPlexArabic = loadIbmPlexSansArabic("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["arabic", "latin"],
  ignoreTooManyRequestsWarning: true,
});

/**
 * Strict Athar Quiet-Luxury Motion Palette.
 * Zero dead #000000 voids, zero neon clutter.
 */
export const ATHAR_MOTION_PALETTE = {
  obsidian: "#0A0B0D",
  charcoal: "#121417",
  charcoalDeep: "#0D0F12",
  charcoalGlass: "rgba(18, 20, 23, 0.78)",
  gold: "#C9A86A",
  goldLight: "#F5E6C4",
  goldSoft: "rgba(201, 168, 106, 0.18)",
  goldBorder: "rgba(201, 168, 106, 0.36)",
  red: "#E04F33",
  redDeep: "#C83E37",
  redSoft: "rgba(224, 79, 51, 0.18)",
  redBorder: "rgba(224, 79, 51, 0.42)",
  ivory: "#F3F0E8",
  ivoryMuted: "rgba(243, 240, 232, 0.66)",
  ivorySubtle: "rgba(243, 240, 232, 0.18)",
  emerald: "#34C77B",
  emeraldSoft: "rgba(52, 199, 123, 0.16)",
  emeraldBorder: "rgba(52, 199, 123, 0.42)",
} as const;

export const ATHAR_MOTION_FONTS = {
  display: `"${cairo.fontFamily}", "Cairo", "IBM Plex Sans Arabic", "Noto Sans Arabic", sans-serif`,
  body: `"${ibmPlexArabic.fontFamily}", "IBM Plex Sans Arabic", "Cairo", "Noto Sans Arabic", sans-serif`,
  mono: `"JetBrains Mono", "IBM Plex Sans Arabic", ui-monospace, monospace`,
} as const;

/**
 * Prompt 1 Official Motion Visual Modes (11 modes).
 */
export type MotionVisualMode =
  | "crash_curve"
  | "divergence_chart"
  | "animated_scale"
  | "flow_arrows"
  | "flying_documents"
  | "kinetic_counter"
  | "marker_highlight"
  | "focus_callout"
  | "classical_broll"
  | "split_contrast"
  | "kinetic_quote";

export interface MotionChartPoint {
  label: string;
  value: number;
  displayValue?: string;
}

export interface MotionScaleSide {
  label: string;
  weight?: number;
  value?: number;
  polarity?: "positive" | "negative";
  icon?: "house" | "tulip" | "coin" | "gold" | "document" | "crown" | "scale" | "clock" | string;
  subtitle?: string;
  badge?: string;
}

export interface MotionFlowNode {
  label: string;
  sublabel?: string;
  accent?: "gold" | "red" | "emerald" | "ivory";
}

export interface MotionDocumentItem {
  title: string;
  year?: string;
  excerpt?: string;
  badge?: string;
}

export interface MotionSplitContrastItem {
  label: string;
  text?: string;
  polarity?: "positive" | "negative";
  side?: "left" | "right" | "A" | "B";
}

export interface MotionBeatSpec {
  beat_id: string;
  visual_mode: MotionVisualMode;
  trigger_word: string;
  visual_payload: Record<string, unknown>;
  visual_search_query?: string;
  offset_sec?: number;
  duration_sec?: number;
  trigger_sec?: number | null;
  trigger_ms?: number | null;
  matched_exactly?: boolean;
}

export interface WordTimingAlignedWord {
  word: string;
  normalized?: string;
  scene_id: string;
  word_index?: number;
  start: number;
  end: number;
  start_ms: number;
  end_ms: number;
  probability?: number | null;
}

export interface WordTimingAlignedScene {
  scene_id: string;
  start_sec: number;
  end_sec: number;
  start_ms: number;
  end_ms: number;
  silence_intro?: boolean;
  re_hook?: boolean;
  word_count?: number;
  motion_beats: MotionBeatSpec[];
}

export interface ViralSpinoffBound {
  spinoff_id: string;
  scene_ids?: string[];
  contrarian_truth?: string;
  vivid_proof?: string;
  knockout_line?: string;
  start_sec: number;
  end_sec: number;
  duration_sec: number;
}

export interface WordTimingsManifest {
  slug: string;
  audio_path?: string;
  duration_sec: number;
  alignment_mode?: string;
  whisper_model?: string | null;
  fallback_reason?: string | null;
  music_drop_sec: number;
  music_drop_ms?: number;
  words: WordTimingAlignedWord[];
  scenes: WordTimingAlignedScene[];
  viral_spinoffs?: ViralSpinoffBound[];
}

/**
 * Center 9:16 crop safe band inside a 16:9 canvas:
 * 1080 / 1920 = 56.25% full 9:16 slice; 36% keeps watermark safely inside cropped clips.
 */
export const CENTER_CROP_BAND_16X9 = {
  safeSliceWidthPct: 56.25,
  watermarkBandWidthPct: 36,
  contentMaxWidthPx: 980,
} as const;

export const ARABIC_SAFE_TEXT_STYLE: React.CSSProperties = {
  paddingInline: "0.24em",
  paddingBlock: "0.08em",
  overflow: "visible",
  letterSpacing: 0,
};

/**
 * Deterministic hash-based PRNG returning [0, 1). Strictly deterministic across render workers.
 */
export function seededUnitMotion(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Strips Arabic vowel harakat while preserving shadda (\u0651) and tatweel removal.
 */
export function cleanArabicMotionText(text: string | undefined | null): string {
  return String(text ?? "")
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\?+/g, (m) => (m.length > 0 ? "؟" : m))
    .replace(/\s+/g, " ")
    .trim();
}

export interface BidiRun {
  text: string;
  isLtr: boolean;
}

/**
 * Isolates LTR runs (`#26`, `$1.3B`, `1/1,000,000`, `1634`, `90%`, `⇄`, Latin IDs)
 * so RTL Arabic text never flips hash marks, currencies, fractions, or decimals.
 */
export function tokenizeMotionBidi(input: string): BidiRun[] {
  const clean = String(input ?? "");
  if (!clean) return [];
  const regex =
    /(#[0-9A-Za-z_-]+|[$€£¥][+-]?\d+(?:[.,]\d+)*(?:[KMBTkmbt])?(?:%|[xX×+])?|[+-]?\d+(?:[.,:/]\d+)*(?:\s*\/\s*\d+(?:,\d+)*)*(?:[KMBTkmbt])?%?(?:[xX×+])?|[A-Za-z]{2,}(?:[\s-][A-Za-z0-9]+)*)/g;
  const out: BidiRun[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(clean)) !== null) {
    if (match.index > lastIndex) {
      out.push({ text: clean.slice(lastIndex, match.index), isLtr: false });
    }
    out.push({ text: match[0], isLtr: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < clean.length) {
    out.push({ text: clean.slice(lastIndex), isLtr: false });
  }
  return out;
}

export const BidiIsolate: React.FC<{
  children: React.ReactNode;
  style?: React.CSSProperties;
}> = ({ children, style }) =>
  React.createElement(
    "span",
    {
      dir: "ltr",
      style: {
        unicodeBidi: "isolate",
        display: "inline-block",
        fontVariantNumeric: "tabular-nums",
        ...style,
      },
    },
    children,
  );

export const renderMotionBidiText = (text: string): React.ReactNode =>
  tokenizeMotionBidi(text).map((run, idx) =>
    run.isLtr
      ? React.createElement(BidiIsolate, { key: `ltr-${idx}`, children: run.text })
      : React.createElement(React.Fragment, { key: `rtl-${idx}` }, run.text),
  );

/**
 * Resolves a beat's local trigger frame relative to the current `<Sequence>`.
 * Works whether `trigger_sec` is global timeline seconds or scene-local offset seconds.
 */
export function resolveBeatTriggerFrame(
  beat: Pick<MotionBeatSpec, "trigger_sec" | "trigger_ms" | "offset_sec">,
  sceneStartSec: number,
  fps: number,
  fallbackFrame = 0,
): number {
  const safeFps = Math.max(1, fps);
  const rawSec =
    typeof beat.trigger_sec === "number" && Number.isFinite(beat.trigger_sec)
      ? beat.trigger_sec
      : typeof beat.trigger_ms === "number" && Number.isFinite(beat.trigger_ms)
        ? beat.trigger_ms / 1000
        : typeof beat.offset_sec === "number" && Number.isFinite(beat.offset_sec)
          ? sceneStartSec + beat.offset_sec
          : null;

  if (rawSec === null) return Math.max(0, Math.round(fallbackFrame));

  const localSec =
    sceneStartSec > 0.05 && rawSec >= sceneStartSec - 0.05
      ? rawSec - sceneStartSec
      : rawSec;
  return Math.max(0, Math.round(localSec * safeFps));
}

export function stripPolaritySymbols(label: string): string {
  return String(label ?? "")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/^\s*(?:[✓✔✕✖✗❌✅×]+\s*)+/g, "")
    .replace(/\s*(?:\(\s*[✓✔✕✖✗❌✅×]+\s*\)|\[\s*[✓✔✕✖✗❌✅×]+\s*\]|[✓✔✕✖✗❌✅×]+)\s*$/g, "")
    .replace(/\(\s*[✓✔✕✖✗❌✅×]+\s*\)/g, "")
    .replace(/[✓✔✕✖✗❌✅]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatMetricNumber(
  value: number,
  options?: {
    decimals?: number;
    isYear?: boolean;
    compactSuffix?: "" | "K" | "M" | "B";
  },
): string {
  if (!Number.isFinite(value)) return "0";
  if (options?.isYear) {
    return String(Math.round(value));
  }
  if (options?.compactSuffix) {
    const fixed = options.decimals ?? 1;
    return `${value.toFixed(fixed).replace(/\.0$/, "")}${options.compactSuffix}`;
  }
  if (typeof options?.decimals === "number" && options.decimals > 0) {
    return value.toLocaleString("en-US", {
      minimumFractionDigits: options.decimals,
      maximumFractionDigits: options.decimals,
    });
  }
  return Math.round(value).toLocaleString("en-US");
}

export function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Normalizes a focal coordinate (`0..100`) safely.
 */
export function clampFocal(
  focal?: { x?: number; y?: number } | null,
): { x: number; y: number } {
  const fx = typeof focal?.x === "number" && Number.isFinite(focal.x) ? focal.x : 50;
  const fy = typeof focal?.y === "number" && Number.isFinite(focal.y) ? focal.y : 38;
  return { x: clampNum(fx, 5, 95), y: clampNum(fy, 5, 95) };
}
