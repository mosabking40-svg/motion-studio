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
  obsidian: "#12151B",
  charcoal: "#1B2029",
  charcoalDeep: "#141820",
  charcoalGlass: "rgba(24, 29, 38, 0.80)",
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
  icon?:
    | "brain"
    | "clock"
    | "compass"
    | "book"
    | "bolt"
    | "eye"
    | "scale"
    | "coin"
    | "document"
    | "crown"
    | "house"
    | "tulip"
    | "gold"
    | string;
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

const ARABIC_LETTER_RE = /[\u0621-\u064A]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;
const PURE_YEAR_OR_METRIC_RE = /^[#+$€£¥\d.,:/\s%×xX–—-]+$/;

const ENGLISH_STYLE_HINT_RE =
  /\b(?:dark|chiaroscuro|tension|moody|cinematic|editorial|dramatic|lighting|framing|push[- ]?in|pull[- ]?back|slow|pan|zoom|archival|classical|oil\s+painting|candlelit|noir|obsidian|atmosphere|atmospheric|subtitle|style\s+hint|prompt|visual\s+style|mood\s+hint|spotlight|medium\s+frame|wide\s+shot|close[- ]?up)\b/i;

/**
 * Returns true when text looks like leaked English style/mood/prompt metadata
 * (e.g. multi-word English mood descriptors or camera framing hints).
 * NEVER render such strings on screen in Arabic documentary videos.
 */
export function isEnglishStyleMetadata(text: string | undefined | null): boolean {
  const s = String(text ?? "").trim();
  if (!s) return false;
  if (ARABIC_LETTER_RE.test(s)) return false;
  if (PURE_YEAR_OR_METRIC_RE.test(s)) return false;
  if (ENGLISH_STYLE_HINT_RE.test(s)) return true;
  // Reject any multi-word Latin-only string leaking from prompt/style fields
  const latinWords = s.match(/[A-Za-z]{2,}/g) ?? [];
  return latinWords.length >= 2 && LATIN_WORD_RE.test(s);
}

/**
 * Arabic stop-words and stray number/connector fragments that must NEVER appear
 * as standalone titles, callout labels, chart titles, or flow-diagram node labels.
 */
export const ARABIC_STOP_WORDS: ReadonlySet<string> = new Set([
  "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "لكن", "ولكن", "لكنه", "لكنها",
  "ففي", "وفي", "ومن", "وعلى", "ثم", "أو", "او", "بل", "قد", "لقد", "ما", "لا", "لم", "لن",
  "و", "ف", "ب", "ك", "ل", "هو", "هي", "هم", "هن", "كان", "كانت", "هذا", "هذه", "ذلك", "تلك",
  "التي", "الذي", "الذين", "حيث", "بينما", "عندما", "إذا", "اذا", "كما", "حتى", "مع", "كل",
  "أي", "اي", "غير", "فقط", "لأن", "لان", "لذلك", "هنا", "هناك", "عام", "سنة", "الآن",
  // Stray chopped numeric-word fragments seen in Defect #4
  "ثلاثين", "وثلاثين", "أربعين", "واربعين", "عشرين", "وعشرين", "خمسين", "ستين", "سبعين", "ثمانين", "تسعين",
  "العشرات", "المئات", "الألوف", "المقارنة",
]);

const ARABIC_DANGLING_TAIL_WORDS: ReadonlySet<string> = new Set([
  "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "لكن", "ولكن", "ثم", "أو", "او",
  "بل", "و", "ف", "مع", "بين", "عند", "عندما", "بينما", "لأن", "لان", "كي", "لكي", "حتى",
  "عام", "سنة", "منذ", "لها", "له", "لهم", "إليها", "منها", "فيها", "عليها",
  "هل", "أنت", "انت", "أنا", "انا", "نحن", "الذي", "التي", "الذين", "يجب", "أنه", "انه",
  "أنها", "انها", "قد", "لم", "لن", "ما", "لا", "كل", "هذا", "هذه", "تلك", "ذلك",
  "لماذا", "كيف", "متى", "أين", "اين", "كم", "أي", "اي", "إذا", "اذا",
]);

function normalizeStopToken(tok: string): string {
  return cleanArabicMotionText(tok)
    .replace(/[.,،؛:!؟"'«»()—–…[\]{}]/g, "")
    .replace(/[أإآ]/g, "ا")
    .trim();
}

/**
 * True when text is empty, English style metadata, a single stop-word,
 * a lone numeric-word fragment (`وثلاثين` / `العشرات`), or a dangling chopped clause.
 */
export function isStopWordOrFragment(text: string | undefined | null): boolean {
  const cleaned = cleanArabicMotionText(text).replace(/[.,،؛:!؟"'«»()—–…]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return true;
  if (isEnglishStyleMetadata(cleaned)) return true;
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  if (tokens.length === 1) {
    const t = normalizeStopToken(tokens[0]);
    if (ARABIC_STOP_WORDS.has(t) || ARABIC_STOP_WORDS.has(tokens[0])) return true;
    // Also reject single stray Arabic conjunction/preposition letters
    if (ARABIC_LETTER_RE.test(t) && t.length <= 2) return true;
    return false;
  }
  const allStops = tokens.every((tok) => {
    const norm = normalizeStopToken(tok);
    return ARABIC_STOP_WORDS.has(norm) || ARABIC_STOP_WORDS.has(tok);
  });
  if (allStops) return true;
  const lastNorm = normalizeStopToken(tokens[tokens.length - 1]);
  if (ARABIC_DANGLING_TAIL_WORDS.has(lastNorm)) return true;
  return false;
}

/**
 * Truncates Arabic text strictly at complete word boundaries (NEVER mid-word).
 */
export function truncateArabicWords(
  text: string | undefined | null,
  maxChars = 90,
  maxWords = 16,
): string {
  const cleaned = cleanArabicMotionText(text);
  if (!cleaned) return "";
  const rawWords = cleaned.split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  let charCount = 0;
  for (const w of rawWords) {
    if (kept.length >= maxWords) break;
    const nextLen = charCount + (kept.length > 0 ? 1 : 0) + w.length;
    if (kept.length > 0 && nextLen > maxChars) break;
    kept.push(w);
    charCount = nextLen;
  }
  while (kept.length > 1 && ARABIC_DANGLING_TAIL_WORDS.has(normalizeStopToken(kept[kept.length - 1]))) {
    kept.pop();
  }
  return kept.join(" ").replace(/[،؛,\s]+$/, "").trim();
}

/**
 * Format a concise Arabic headline (default 6-8 complete words) strictly at clause/word boundaries.
 * NEVER cuts off mid-question or leaves dangling words like "هل أنت" / "الذي" / "في".
 */
export function formatCleanHeadline(
  text: string | undefined | null,
  maxWords = 8,
  maxChars = 64,
): string {
  const cleaned = cleanArabicMotionText(text);
  if (!cleaned) return "";
  // Prefer a complete opening clause/sentence before colon/question/period if concise
  const clauses = cleaned
    .split(/(?<=[.؟!])\s+|:\s+|\s+—\s+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const firstClause = clauses[0] ?? cleaned;
  const firstWords = firstClause.split(/\s+/).filter(Boolean);
  if (firstWords.length >= 2 && firstWords.length <= maxWords && firstClause.length <= maxChars) {
    return firstClause.replace(/[،؛,:\s]+$/, "").trim();
  }
  const allWords = cleaned.split(/\s+/).filter(Boolean);
  if (allWords.length <= maxWords && cleaned.length <= maxChars) {
    return cleaned.replace(/[،؛,:\s]+$/, "").trim();
  }
  const candidate = truncateArabicWords(firstClause, maxChars, maxWords);
  // If truncation stripped the colon-introduced question start, retry whole clause boundary cleanly
  const cleanedCand = candidate.replace(/[،؛,:\s]+$/, "").trim();
  return cleanedCand || truncateArabicWords(cleaned, maxChars, maxWords);
}

/**
 * Sanitizes a concise standalone semantic Arabic label for motion graphics:
 * rejects leaked English style hints, stop-words, and dangling chopped fragments.
 */
export function sanitizeSemanticLabel(
  text: string | undefined | null,
  fallback: string,
  maxWords = 5,
): string {
  const cleaned = cleanArabicMotionText(text);
  if (!cleaned || isEnglishStyleMetadata(cleaned) || isStopWordOrFragment(cleaned)) {
    return fallback;
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return cleaned;
  // Never slice mid-sentence leaving a dangling connector at the end
  const sliced = words.slice(0, maxWords);
  while (sliced.length > 1 && ARABIC_DANGLING_TAIL_WORDS.has(normalizeStopToken(sliced[sliced.length - 1]))) {
    sliced.pop();
  }
  const candidate = sliced.join(" ").replace(/[،؛,\s]+$/, "").trim();
  if (!candidate || isStopWordOrFragment(candidate)) {
    return fallback;
  }
  return candidate;
}
