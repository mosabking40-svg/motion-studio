import type { MotionBeatSpec, VideoSceneSpec, VideoTimings } from "../types";

/**
 * Locked Athar Studio Dark Paper-Collage Documentary Palette.
 * High-contrast archival editorial canvas with warm gold & crimson accents.
 */
export const COLLAGE_PALETTE = {
  canvasBase: "#0E1014",
  canvasSurface: "#14171D",
  canvasElevated: "#1A1E26",
  paperLight: "#E8E1D3",
  paperWarm: "#DDD4C2",
  paperInk: "#171A20",
  gold: "#D4AF37",
  goldBright: "#F2D578",
  goldSoft: "rgba(212, 175, 55, 0.20)",
  goldBorder: "rgba(212, 175, 55, 0.48)",
  crimson: "#C62828",
  crimsonBright: "#E54848",
  crimsonSoft: "rgba(198, 40, 40, 0.22)",
  crimsonBorder: "rgba(198, 40, 40, 0.56)",
  textPrimary: "#F2EFE9",
  textMuted: "rgba(242, 239, 233, 0.72)",
  tapeTint: "rgba(232, 225, 211, 0.34)",
  gridLine: "rgba(242, 239, 233, 0.045)",
  gridDot: "rgba(212, 175, 55, 0.26)",
} as const;

export type CollageStageKind =
  | "cutout_prop"
  | "broll_video"
  | "archival_doc"
  | "investigation_board"
  | "data_hud"
  | "checklist_beat"
  | "hero_kinetic"
  | "gauge_barrier"
  | "vector_prism"
  | "split_wipe"
  | "evidence_highlighter"
  | "blender_hero";

export interface DetectedSpokenPercent {
  value: number;
  triggerPhrase: string;
  unitLabel?: string;
}

export type CollageTransitionKind = "cut" | "whip_pan" | "zoom_punch" | "zoom_out_grid";
export type CollageShotSize = "wide" | "medium" | "close";
export type TriggerWordEventSpec = NonNullable<VideoSceneSpec["events"]>[number];

export const HEAVY_TRANSITION_MIN_GAP_SEC = 8.0;
export const MAX_BROLL_CLIP_SEC = 4.0;
export const SENTENCE_BEAT_MAX_SEC = 4.0;
export const SHORT_BEAT_MAX_SEC = 2.8;
export const MAX_STATIC_VISUAL_HOLD_SEC = 3.5;
export const SENTENCE_BEAT_TARGET_SEC = 3.2;
export const MAX_HAND_CIRCLES_PER_SHORT = 2;
export const MIN_HAND_CIRCLE_GAP_SEC = 10.0;
export const DHASH_MAX_HAMMING = 10;

/**
 * Computes Hamming distance between two 16-char hexadecimal 64-bit dHashes.
 * Returns `Infinity` when either input is missing/invalid.
 */
export function dhashHexHammingDistance(a: string | null | undefined, b: string | null | undefined): number {
  const ha = String(a || "").trim().toLowerCase().replace(/^0x/, "");
  const hb = String(b || "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{16}$/.test(ha) || !/^[0-9a-f]{16}$/.test(hb)) return Infinity;
  let dist = 0;
  for (let i = 0; i < 16; i += 1) {
    let x = parseInt(ha[i], 16) ^ parseInt(hb[i], 16);
    while (x !== 0) {
      dist += x & 1;
      x >>>= 1;
    }
  }
  return dist;
}

/**
 * Pure helper converting 2–4 Arabic checklist/step items into structured `VectorPrismStage`
 * nodes & curved edges (replacing legacy static 6s dark list cards on Shorts!).
 */
export function buildVectorPrismSpecFromItems(
  items: ReadonlyArray<string>,
  accent?: "gold" | "crimson",
): NonNullable<VideoSceneSpec["motion_spec"]> {
  const shapeCycle = ["brain", "barrier", "target", "shield"] as const;
  const clean = items
    .map((it) => String(it || "").replace(/\s+/g, " ").trim())
    .filter((it) => it.length >= 2)
    .slice(0, 4);
  const count = Math.max(2, clean.length);
  const coordsByCount: Record<number, ReadonlyArray<{ x: number; y: number }>> = {
    2: [{ x: 0.28, y: 0.42 }, { x: 0.72, y: 0.42 }],
    3: [{ x: 0.24, y: 0.34 }, { x: 0.52, y: 0.50 }, { x: 0.78, y: 0.32 }],
    4: [{ x: 0.22, y: 0.28 }, { x: 0.76, y: 0.28 }, { x: 0.26, y: 0.54 }, { x: 0.74, y: 0.54 }],
  };
  const coords = coordsByCount[count] ?? coordsByCount[3];
  const nodes = clean.map((label, idx) => ({
    id: `n${idx + 1}`,
    label_ar: label.split(/\s+/).slice(0, 4).join(" "),
    icon_shape: shapeCycle[idx % shapeCycle.length],
    x: coords[idx].x,
    y: coords[idx].y,
  }));
  const edges = nodes.slice(0, -1).map((n, idx) => ({
    from: n.id,
    to: nodes[idx + 1].id,
    curve: idx % 2 === 0 ? 0.22 : -0.22,
  }));
  return {
    stage_type: "vector_prism",
    carry_transition: "paper_peel",
    pacing_class: "standard",
    morph_from: "chain",
    morph_to: accent === "crimson" ? "target" : "shield",
    nodes,
    edges,
    layout_contract: { subject_zone: "center", text_zone: "top" },
  };
}

const SPLIT_BADGE_PLACEHOLDERS: ReadonlySet<string> = new Set([
  "الفخ",
  "فخ",
  "الوهم",
  "وهم",
  "الحقيقه",
  "حقيقه",
  "الخطا",
  "خطا",
  "المسار المكلف",
  "الخيار الاذكى",
  "الجانب الاول",
  "الجانب الثاني",
]);

function normalizeComparePhrase(raw: string): string {
  return String(raw || "")
    .replace(/[\u064B-\u065F\u0670\u0640.,،؛:!؟"'«»()\-—–…✗✓×]/g, " ")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

export function isValidComparisonData(
  comp: VideoSceneSpec["comparisonData"] | null | undefined,
): boolean {
  if (!comp) return false;
  const aLbl = String(comp.sideALabel || "").trim();
  const bLbl = String(comp.sideBLabel || "").trim();
  const aTxt = String(comp.sideAText || "").trim();
  const bTxt = String(comp.sideBText || "").trim();
  const aPrimary = aTxt || aLbl;
  const bPrimary = bTxt || bLbl;
  const aNorm = normalizeComparePhrase(aPrimary);
  const bNorm = normalizeComparePhrase(bPrimary);
  if (!aNorm || !bNorm || aNorm === bNorm) return false;
  if (SPLIT_BADGE_PLACEHOLDERS.has(aNorm) || SPLIT_BADGE_PLACEHOLDERS.has(bNorm)) return false;
  if (aPrimary.split(/\s+/).filter(Boolean).length < 2 || bPrimary.split(/\s+/).filter(Boolean).length < 2) {
    // Allow explicit distinct short badge+text pairs only when labels themselves aren't placeholders
    if (
      !aTxt &&
      !bTxt &&
      (aLbl.split(/\s+/).filter(Boolean).length < 1 ||
        bLbl.split(/\s+/).filter(Boolean).length < 1 ||
        SPLIT_BADGE_PLACEHOLDERS.has(normalizeComparePhrase(aLbl)) ||
        SPLIT_BADGE_PLACEHOLDERS.has(normalizeComparePhrase(bLbl)))
    ) {
      return false;
    }
    if (aLbl.split(/\s+/).filter(Boolean).length < 2 || bLbl.split(/\s+/).filter(Boolean).length < 2) {
      return false;
    }
  }
  return true;
}

/**
 * Pure helper deriving `SplitWipeCompareStage` `comparisonData` from a genuine two-clause
 * contrast Arabic beat (`>= 2` distinct real words per side; NEVER emits `"الفخ"`/`"الوهم"` placeholders).
 */
export function deriveComparisonDataFromArabicText(
  displayText: string,
): NonNullable<VideoSceneSpec["comparisonData"]> | null {
  const txt = String(displayText || "").replace(/\s+/g, " ").trim();
  if (!txt) return null;
  // Support "تظن ... والحقيقة ..." as well as standard Arabic contrast connectors
  const thinkMatch = txt.match(/(?:تظن|نعتقد|يعتقد\s+البعض|يبدو)\s+(.{6,}?)\s+(?:و?الحقيقة|لكن\s+الحقيقة|بل\s+الحقيقة)\s+(?:أن\s+|ان\s+)?(.{6,})/);
  const parts = thinkMatch
    ? [thinkMatch[1], thinkMatch[2]]
    : txt.split(/\s+(?:ولكن|لكن|بل|بينما|مقابل|بدلاً\s+من|بدلا\s+من|وليس|وليست|عكس)\s+/);
  if (parts.length < 2) return null;
  const cleanSide = (s: string): string => {
    const cleaned = s
      .replace(/[.,،؛:!؟«»"'()\-—–…]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const toks = cleaned.split(/\s+/).filter(Boolean).slice(0, 5);
    return toks.join(" ");
  };
  const a = cleanSide(parts[0]);
  const b = cleanSide(parts[1]);
  const aWords = a.split(/\s+/).filter(Boolean);
  const bWords = b.split(/\s+/).filter(Boolean);
  if (aWords.length < 2 || bWords.length < 2) return null;
  const aNorm = normalizeComparePhrase(a);
  const bNorm = normalizeComparePhrase(b);
  if (!aNorm || !bNorm || aNorm === bNorm) return null;
  if (SPLIT_BADGE_PLACEHOLDERS.has(aNorm) || SPLIT_BADGE_PLACEHOLDERS.has(bNorm)) return null;
  return {
    sideALabel: a,
    sideBLabel: b,
    positiveSide: "B",
  };
}

export const BANNED_HALLUCINATED_CHECKLIST_PHRASES: ReadonlyArray<string> = [
  "راقب أفعالك التلقائية",
  "توقف عند مفارق الطرق",
  "فعل التفكير التحليلي",
  "فعّل التفكير التحليلي",
];

export interface CollageBeatSlice {
  id: string;
  scene: VideoSceneSpec;
  sceneIndex: number;
  beatIndex: number;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  stageKind: CollageStageKind;
  transitionKind: CollageTransitionKind;
  shotSize: CollageShotSize;
  accent: "gold" | "crimson";
  stationLabel: string;
  highlightWords: string[];
  stampText: string | null;
  cutoutUrl: string | null;
  bgBlurUrl: string | null;
  videoUrl: string | null;
  mediaUrl: string | null;
  /** Inherited real verified image used ONLY when a split/closing slice lacks its own distinct asset (prevents red icon fallback!) */
  fallbackAssetUrl?: string | null;
  /** Deterministic cinematic crop/zoom framing when rendering an inherited fallbackAssetUrl */
  fallbackFraming?: "zoom_crop" | "pan_left" | "pan_right";
  activeMotionBeat?: MotionBeatSpec;
  /** Optional text override when a long closing quote + rhetorical question is split into two distinct beats */
  overrideDisplayText?: string;
  /** True on the dedicated kinetic outro question beat split off from a closing quote card */
  isClosingQuestion?: boolean;
  /** Numbered archival checklist items when stageKind === "checklist_beat" (strictly verbatim spoken!) */
  checklistItems?: string[];
  /** Concise header for checklist_beat (e.g., "ملف سري • 4 علامات") */
  checklistTitle?: string;
  /** Auto-detected spoken percentage/stat cue for non-obstructive word-synced HUD badge */
  detectedPercent?: DetectedSpokenPercent | null;
  /** Trigger-word micro-events bound to this slice (never fragile word_index) */
  events?: TriggerWordEventSpec[];
  /** Hard playback cap for Pixabay B-roll clips (<= 4.0s) */
  clipMaxSec?: number;
  /** Saliency focal point in normalized [0.25..0.75] coordinates from Module 3 */
  focalX?: number;
  focalY?: number;
  /** Hard Remotion guard enforcing MAX_HAND_CIRCLES_PER_SHORT = 2 (min 10s apart) */
  allowHandCircle?: boolean;
  /** True when Python Visual Director locked `editorial_scene_full` (zero white-background keying) */
  isEditorialSceneFull?: boolean;
  /** Optional Phase 2 3D multi-plane parallax metadata from `depth_parallax_engine.py` */
  depth3d?: VideoSceneSpec["depth_3d"];
  /** Optional Phase 3 headless Blender 4.2 LTS Cycles CPU hero 3D metadata */
  blender3d?: VideoSceneSpec["blender_3d"];
  /** Optional semantic MotionSpec emitted by Pass 2 Visual Director */
  motionSpec?: VideoSceneSpec["motion_spec"];
  /** Continuous 3D world carry transition handoff for this beat */
  carryTransition?: NonNullable<VideoSceneSpec["motion_spec"]>["carry_transition"];
  /** Optional Phase 2.5 editorial continuity, micro-impulse & depth-behind-subject props */
  entryMomentum?: VideoSceneSpec["entry_momentum"];
  exitMomentum?: VideoSceneSpec["exit_momentum"];
  wordImpulses?: VideoSceneSpec["word_impulses"];
  textBehindSubject?: VideoSceneSpec["text_behind_subject"];
  evidenceHighlighter?: VideoSceneSpec["evidence_highlighter"];
}

/**
 * Splits a closing quote/statement from a trailing rhetorical question (e.g.,
 * `"«...» هل أنت سيد قرارك أم عبد لراحتك؟"`) so the quote card never freezes past 4.5s.
 */
export function splitQuoteAndClosingQuestion(rawText: string): {
  quotePart: string;
  questionPart: string | null;
} {
  const txt = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!txt) return { quotePart: "", questionPart: null };

  // Match trailing Arabic/English question sentence (including conjunction-prefixed فهل/وهل/فلماذا/فكيف!)
  const qMatch = txt.match(
    /^(.{10,}?)(?:[\s.!…—–،؛]+)((?:[وف]?(?:هل|لماذا|ماذا|كيف|من|أين|متى)|أتعتقد|أتظن|أليست|أليس|أترى|ترى)\s+[^؟?]{5,}[؟?])$/,
  );
  if (qMatch) {
    return {
      quotePart: qMatch[1].trim(),
      questionPart: qMatch[2].trim(),
    };
  }
  const guillemetMatch = txt.match(/^(«[^»]{6,}»(?:\s*[—–\-]\s*[\u0600-\u06FFA-Za-z\s]{2,40})?)\s+([^«»]{6,}[؟?])$/);
  if (guillemetMatch) {
    return {
      quotePart: guillemetMatch[1].trim(),
      questionPart: guillemetMatch[2].trim(),
    };
  }
  return { quotePart: txt, questionPart: null };
}

/**
 * Deterministic hash returning [0, 1). Strictly avoids non-deterministic randomness.
 */
export function collageHashUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function resolveAccentColor(accent: "gold" | "crimson" | undefined): string {
  return accent === "crimson" ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;
}

export function resolveAccentSoft(accent: "gold" | "crimson" | undefined): string {
  return accent === "crimson" ? COLLAGE_PALETTE.crimsonSoft : COLLAGE_PALETTE.goldSoft;
}

export function resolveAccentHex(scene: VideoSceneSpec, index = 0): "gold" | "crimson" {
  if (scene.collage_accent === "crimson" || scene.collage_accent === "gold") {
    return scene.collage_accent;
  }
  if (scene.highlighterColor === "crimson" || scene.emotion === "tension" || scene.emotion === "hook") {
    return "crimson";
  }
  return index % 2 === 1 ? "crimson" : "gold";
}

export const ARABIC_HIGHLIGHT_STOP_WORDS: ReadonlySet<string> = new Set([
  "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "بل", "لا", "ما",
  "هو", "هي", "هم", "هن", "هما", "أنا", "انا", "نحن", "أنت", "انت", "أنتِ", "أنتم", "انتم", "أنتن", "انتن",
  "إياه", "إياك", "إياها", "إياهم", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "الذين", "اللذان", "اللتان", "اللائي", "اللاتي",
  "مع", "قد", "كان", "كانت", "كانوا", "لم", "لن", "أو", "او", "أم", "ام", "ثم", "كما", "كل",
  "عند", "دون", "بعد", "قبل", "بين", "حتى", "حتي", "بها", "فيه", "منه", "له", "لها",
  "به", "عنها", "عنه", "فيها", "عليها", "عليه", "إليها", "إليه", "منها", "لهم", "لهن",
  "منهم", "منهن", "عنهم", "عنهن", "بهم", "بهن", "فيهم", "فيهن", "عليهم", "عليهن", "إليهم", "إليهن",
  "لنا", "لك", "لكم", "منا", "منك", "منكم", "فينا", "فيك", "فيكم", "بنا", "بك", "بكم",
  "عنا", "عنك", "عنكم", "علينا", "عليك", "عليكم", "إلينا", "إليك", "إليكم", "معنا", "معك", "معهم",
  "هنا", "هناك", "أي", "اي", "إذا", "اذا", "لو", "كي", "لكي", "لكن", "ولكن",
  "فقط", "مثل", "نحو", "حول", "ضد", "لأن", "لان", "أنه", "انه", "أنها", "انها", "أنهم", "انهم",
]);

/**
 * Strips stray quote marks (`«`, `»`, `"`, `'`, `“`, `”`) from bottom karaoke captions
 * so orphan marks like `لا تريد»` never appear on screen.
 */
export function stripCaptionQuoteMarks(rawText: string | null | undefined): string {
  return String(rawText || "")
    .replace(/[«»""''“”„‟‹›]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Generates a crisp Short title strip (`<= 6` complete words):
 * - NEVER truncates with `...` or `…`
 * - NEVER claims a statistic/percentage (e.g., `تسعين بالمائة`, `90%`) not spoken in that Short.
 */
export function sanitizeShortTitleStrip(
  rawTitle: string | null | undefined,
  narrationContext?: string | null,
  maxWords = 6,
): string {
  const cleanPunct = (s: string) =>
    String(s || "")
      .replace(/[…]+|\.{2,}|[«»""''“”]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  let title = cleanPunct(rawTitle || "");
  const ctx = String(narrationContext || "").trim();

  if (ctx) {
    const titlePct = extractArabicSpokenPercentage(title);
    if (titlePct !== null) {
      const ctxPct = extractArabicSpokenPercentage(ctx);
      if (ctxPct === null || Math.abs(ctxPct.value - titlePct.value) > 0.01) {
        title = "";
      }
    }
    if (title) {
      const tAscii = title
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/[\u064B-\u065F\u0670\u0640]/g, "");
      const cAscii = ctx
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/[\u064B-\u065F\u0670\u0640]/g, "");
      for (const m of tAscii.matchAll(/\b\d{1,4}\b/g)) {
        if (!cAscii.includes(m[0])) {
          title = "";
          break;
        }
      }
    }
  }

  if (!title && ctx) {
    title = cleanPunct(ctx.split(/[،,.؛:!؟—–]+/)[0] || ctx);
  }
  const words = title.split(/\s+/).filter(Boolean);
  const dangling = new Set(["في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "و", "ثم", "أو", "او", "مع", "بين", "هل", "كيف", "لماذا"]);
  const trimmed = words.slice(0, Math.max(1, maxWords));
  while (trimmed.length > 2 && dangling.has(normalizeStopWordToken(trimmed[trimmed.length - 1]))) {
    trimmed.pop();
  }
  return trimmed.join(" ").replace(/[….]+$/g, "").trim() || "ملف أثر";
}

function normalizeStopWordToken(raw: string): string {
  return String(raw || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…\[\]{}]/g, "")
    .trim();
}

const ARABIC_STOP_WORD_NORMS: ReadonlySet<string> = new Set(
  Array.from(ARABIC_HIGHLIGHT_STOP_WORDS, normalizeStopWordToken),
);

export function isArabicHighlightStopWord(token: string): boolean {
  const clean = String(token || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[.,،؛:!؟"'«»()\-—–…\[\]{}]/g, "")
    .trim();
  if (!clean) return true;
  if (/\d/.test(clean)) return false;
  const norm = normalizeStopWordToken(clean);
  if (!norm || norm.length < 2) return true;
  return ARABIC_HIGHLIGHT_STOP_WORDS.has(clean) || ARABIC_STOP_WORD_NORMS.has(norm);
}

export function filterHighlightWords(words: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const clean = String(raw || "")
      .replace(/[.,،؛:!؟"'«»()\-—–…\[\]{}]/g, "")
      .trim();
    if (!clean || isArabicHighlightStopWord(clean)) continue;
    const key = normalizeStopWordToken(clean);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

export function extractHighlightWords(scene: VideoSceneSpec): string[] {
  const fromStep2 = Array.isArray(scene.highlight_words) ? scene.highlight_words : [];
  const fromLegacy = Array.isArray(scene.highlightWords) ? scene.highlightWords : [];
  const filtered = filterHighlightWords([...fromStep2, ...fromLegacy]);
  if (filtered.length > 0) {
    // Keep ALL valid non-stop-word highlight words so ArchivalDocStage never stalls after word #3
    return filtered.slice(0, 12);
  }
  const phrase = String(scene.highlightPhrase || scene.hookKeyword || "").trim();
  if (phrase) {
    return filterHighlightWords(phrase.split(/\s+/)).slice(0, 8);
  }
  return [];
}

const DANGLING_STATION_END_WORDS = new Set([
  "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "كيف", "لماذا", "هل",
  "ما", "ماذا", "متى", "أين", "عندما", "بينما", "التي", "الذي", "الذين", "هذا", "هذه",
  "ذلك", "تلك", "مع", "قد", "لم", "لن", "أو", "او", "ثم", "بل", "كما", "كل", "دون",
  "بعد", "قبل", "بين", "حتى", "يسرق", "يجعل", "تجعلك", "بيئة",
]);

export function resolveStationLabel(
  scene: VideoSceneSpec,
  index: number,
  totalScenes: number,
  fallbackStation?: string,
): string {
  const chNum =
    scene.chapterNumber ??
    Math.min(5, Math.max(1, Math.floor((index * 5) / Math.max(1, totalScenes)) + 1));
  const defaults = ["الفخ", "الدليل", "الآلية", "المثال", "الحسم"];
  const fallback = fallbackStation || `المحطة ${chNum}: ${defaults[(chNum - 1) % defaults.length]}`;

  const cleanCompleteBody = (raw: string): string => {
    let body = String(raw || "")
      .trim()
      .replace(/^المحطة\s*\d+\s*[:\-—–]?\s*/, "")
      .replace(/^(?:كيف|لماذا|ماذا|هل|متى)\s+/, "")
      .trim();
    const toks = body.split(/\s+/).filter(Boolean);
    if (toks.length === 0 || toks.length > 4) return "";
    while (toks.length > 0 && (DANGLING_STATION_END_WORDS.has(toks[toks.length - 1]) || isArabicHighlightStopWord(toks[toks.length - 1]))) {
      toks.pop();
    }
    return toks.join(" ");
  };

  const explicit = String(scene.station_label || "").trim();
  if (explicit) {
    const body = cleanCompleteBody(explicit);
    if (body) return `المحطة ${chNum}: ${body}`;
  }
  const chTitle = String(scene.chapterTitle || "").trim();
  if (chTitle) {
    const body = cleanCompleteBody(chTitle);
    if (body) return `المحطة ${chNum}: ${body}`;
  }
  return fallback;
}

/**
 * Normalizes known Arabic editorial typos (e.g. `تاتخذه` -> `تتخذه`, `تاتخذ` -> `تتخذ`,
 * `ياتخذ` -> `يتخذ`) across both display captions and archival document cards.
 */
export function normalizeArabicDisplayTypos(rawText: string): string {
  if (!rawText) return "";
  const diac = "[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u0640]*";
  const makeRe = (stem: string) =>
    new RegExp(`(^|[\\s،,.؛:!؟«»"'(\\-—–])([وفبكل]?)` + stem + `(?=[\\s،,.؛:!؟«»"')\\-—–]|$)`, "g");
  return String(rawText)
    .replace(makeRe(`ت${diac}[اأإآ]${diac}ت${diac}خ${diac}ذ(${diac}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)`), (_m, pre, proc, tail) => `${pre}${proc}تتخذ${tail || ""}`)
    .replace(makeRe(`ي${diac}[اأإآ]${diac}ت${diac}خ${diac}ذ(${diac}(?:ه|ها|هم|هما|هن|ك|كم|نا|ون|ين|ان)?)`), (_m, pre, proc, tail) => `${pre}${proc}يتخذ${tail || ""}`)
    .replace(makeRe(`ن${diac}[اأإآ]${diac}ت${diac}خ${diac}ذ(${diac}(?:ه|ها|هم|هما|هن|ك|كم|نا)?)`), (_m, pre, proc, tail) => `${pre}${proc}نتخذ${tail || ""}`)
    .replace(makeRe(`ا${diac}[اأإآ]${diac}ت${diac}خ${diac}ذ(${diac}(?:ه|ها|هم)?)`), (_m, pre, proc, tail) => `${pre}${proc}أتخذ${tail || ""}`);
}

export const BANNED_GENERIC_CARD_TITLES: ReadonlySet<string> = new Set([
  "الدليل",
  "دليل",
  "مشهد",
  "المشهد",
  "نص",
  "النص",
  "عنصر",
  "العنصر",
  "بطاقه",
  "البطاقه",
  "نقطه",
  "النقطه",
  "ملاحظه",
  "الملاحظه",
]);

export function isGenericPlaceholderCardTitle(rawLabel: string | null | undefined): boolean {
  const cleaned = String(rawLabel || "")
    .replace(/^المحطة\s*\d+\s*[:\-—–]?\s*/i, "")
    .replace(/^دليل\s*\d+\s*[:\-—–]?\s*/i, "")
    .trim();
  const norm = normalizeStopWordToken(cleaned);
  if (!norm || norm.length < 2) return true;
  return BANNED_GENERIC_CARD_TITLES.has(norm);
}

const AR_SPOKEN_ONES: Readonly<Record<string, number>> = {
  واحد: 1, واحده: 1, اثنان: 2, اثنين: 2, ثلاثه: 3, ثلاث: 3,
  اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6,
  سبعه: 7, سبع: 7, ثمانيه: 8, ثماني: 8, تسعه: 9, تسع: 9,
};

const AR_SPOKEN_TEENS: Readonly<Record<string, number>> = {
  عشره: 10, عشر: 10,
  "احد عشر": 11, "احدى عشره": 11, "اثنا عشر": 12, "اثنتا عشره": 12,
  "ثلاثه عشر": 13, "اربعه عشر": 14, "خمسه عشر": 15,
  "سته عشر": 16, "سبعه عشر": 17, "ثمانيه عشر": 18, "تسعه عشر": 19,
};

const AR_SPOKEN_TENS: Readonly<Record<string, number>> = {
  عشرون: 20, عشرين: 20,
  ثلاثون: 30, ثلاثين: 30,
  اربعون: 40, اربعين: 40,
  خمسون: 50, خمسين: 50,
  ستون: 60, ستين: 60,
  سبعون: 70, سبعين: 70,
  ثمانون: 80, ثمانين: 80,
  تسعون: 90, تسعين: 90,
};

const AR_SPOKEN_HUNDREDS: Readonly<Record<string, number>> = {
  مئه: 100, مائه: 100,
  مئتان: 200, مئتين: 200, مائتان: 200, مائتين: 200,
  ثلاثمئه: 300, ثلاثمائه: 300,
  اربعمئه: 400, اربعمائه: 400,
  خمسمئه: 500, خمسمائه: 500,
  ستمئه: 600, ستمائه: 600,
  سبعمئه: 700, سبعمائه: 700,
  ثمانمئه: 800, ثمانمائه: 800,
  تسعمئه: 900, تسعمائه: 900,
};

const SCIENTIFIC_STUDY_OR_BOOK_RE =
  /(?:دراس[ةه]|بحث|ابحاث|تجرب[ةه]|جامع[ةه]|باحث|عالم|دكتور|كتاب|مؤلف|تاليف|بحسب|وفقا\s+ل|اثبتت|كشفت\s+دراس|في\s+كتاب)/;

const UNGROUNDED_SOURCE_STAMP_RE =
  /(?:المصدر\s+العلمي|مرجع\s+علمي|دراس[ةه]\s+علمي[ةه]|بحث\s+علمي|مصدر\s+موثق)/;

/**
 * Checks whether a numeric value is literally present in a beat's spoken text
 * (either as Western/Arabic-Indic digits or as a matching Arabic number word/compound).
 * Used to strictly BAN invented counter HUDs like +38 / +48 when zero numbers are spoken.
 */
export function isNumberGroundedInText(value: number, spokenText: string | null | undefined): boolean {
  if (!Number.isFinite(value) || value === 0) return false;
  const raw = String(spokenText || "").trim();
  if (!raw) return false;

  const ascii = raw
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/٪/g, "%")
    .replace(/,/g, "");

  const absVal = Math.abs(value);
  const numStr = Number.isInteger(absVal) ? String(absVal) : String(absVal);
  const escaped = numStr.replace(".", "\\.");
  const digitRe = new RegExp(`(?:^|[^0-9])${escaped}(?:[^0-9]|$)`);
  if (digitRe.test(ascii)) return true;

  const pctHit = extractArabicSpokenPercentage(raw);
  if (pctHit && Math.abs(pctHit.value - absVal) < 0.01) return true;

  if (!Number.isInteger(absVal)) return false;

  const norm = raw
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const toks = norm
    .split(/\s+/)
    .map((t) => t.replace(/^(?:ب|ل|ك|و|ف)(?=(?:مئ|مائ|ثلاث|اربع|خمس|ست|سبع|ثمان|تسع|عشر|واحد|اثن))/, ""));

  if (absVal === 1000 && toks.some((t) => t === "الف")) return true;
  if (absVal === 1000000 && toks.some((t) => t === "مليون")) return true;
  if (absVal === 1000000000 && toks.some((t) => t === "مليار")) return true;

  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (AR_SPOKEN_HUNDREDS[t] === absVal) return true;
    if (AR_SPOKEN_TENS[t] === absVal) return true;
    if (AR_SPOKEN_ONES[t] === absVal) return true;
    if (AR_SPOKEN_TEENS[t] === absVal) return true;
    if (i + 1 < toks.length) {
      const pair = `${t} ${toks[i + 1]}`;
      if (AR_SPOKEN_TEENS[pair] === absVal) return true;
      const p1 = AR_SPOKEN_ONES[t];
      const p2 = AR_SPOKEN_TENS[toks[i + 1]];
      if (p1 !== undefined && p2 !== undefined && p1 + p2 === absVal) return true;
    }
  }
  return false;
}

export const STAMP_MAX_WORDS = 2;
export const STAMP_MAX_CHARS = 14;

export const BANNED_META_FILLER_RE =
  /(?:يعلمنا\s+الملف\s+الصارم(?:\s+هنا)?|القاعدة\s+الميدانية|سجل\s+التحقيق(?:\s+الوثائقي)?|ملف\s*#?\s*\d{1,4})/;

export const MAX_ARCHIVAL_DOCS_PER_SHORT = 1;

export function isClosingQuestionText(rawText: string | null | undefined): boolean {
  const s = String(rawText || "").trim();
  return s.length >= 6 && /[؟?]\s*$/.test(s);
}

/**
 * Enforces hard contiguous timeline invariant across every frame `[0, durationInFrames)`:
 * - `slices[0].startFrame === 0`
 * - `slices[i].endFrame === slices[i + 1].startFrame`
 * - `slices[slices.length - 1].endFrame === durationInFrames`
 * - `durationFrames === endFrame - startFrame >= 1`
 */
export function normalizeContiguousCollageTimeline(
  rawSlices: ReadonlyArray<CollageBeatSlice>,
  durationInFrames: number,
): CollageBeatSlice[] {
  if (rawSlices.length === 0) return [];
  const total = Math.max(rawSlices.length, Math.round(durationInFrames));
  const n = rawSlices.length;
  const starts: number[] = new Array(n).fill(0);
  starts[0] = 0;
  for (let i = 1; i < n; i += 1) {
    const minStart = starts[i - 1] + 1;
    const maxStart = total - (n - i);
    const desired = Math.round(rawSlices[i].startFrame);
    starts[i] = Math.max(minStart, Math.min(maxStart, desired));
  }
  return rawSlices.map((sl, i) => {
    const startFrame = starts[i];
    const endFrame = i === n - 1 ? total : starts[i + 1];
    return {
      ...sl,
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
    };
  });
}

/**
 * Enforces strict editorial stamp hygiene:
 * - Hard length cap: `<= 2` words AND `<= 14` chars
 * - Never stamps meta-filler (`ملف 64`, `سجل التحقيق`, `يعلمنا الملف الصارم هنا`, `القاعدة الميدانية`)
 * - Never stamps ungrounded `"المصدر العلمي"` citations
 * - Never stamps a book title (exact or partial overlap) not explicitly spoken in that beat
 */
export function sanitizeStampText(
  rawStamp: string | null | undefined,
  spokenText: string | null | undefined,
  bookTitle?: string | null,
): string | null {
  const cleaned = String(rawStamp || "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;

  if (BANNED_META_FILLER_RE.test(cleaned)) {
    return null;
  }
  if (UNGROUNDED_SOURCE_STAMP_RE.test(cleaned) && !isCitationOrBookGrounded(cleaned, spokenText)) {
    return null;
  }

  const normText = (s: string) =>
    String(s || "")
      .replace(/[\u064B-\u065F\u0670\u0640،,.؛:!؟"'«»()\-—–…]/g, " ")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ")
      .trim();

  if (bookTitle) {
    const btNorm = normText(bookTitle);
    const stNorm = normText(cleaned);
    const spNorm = normText(spokenText || "");
    const btToks = btNorm.split(" ").filter((t) => t.length >= 3);
    const stToks = stNorm.split(" ").filter((t) => t.length >= 3);
    const spToks = new Set(spNorm.split(" ").filter(Boolean));
    const looksLikeBook =
      Boolean(stNorm && btNorm) &&
      (stNorm === btNorm ||
        stNorm.includes(btNorm) ||
        btNorm.includes(stNorm) ||
        (stToks.length > 0 && stToks.every((t) => btToks.includes(t))));
    if (looksLikeBook) {
      const explicitlySpoken =
        Boolean(spNorm) && (spNorm.includes(stNorm) || (stToks.length > 0 && stToks.every((t) => spToks.has(t))));
      if (!explicitlySpoken) return null;
    }
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > STAMP_MAX_WORDS || cleaned.length > STAMP_MAX_CHARS) {
    return null;
  }
  return cleaned;
}

/**
 * Returns false if a stamp/label cites `"المصدر العلمي"` or an unmentioned book title
 * when the beat's spoken narration never cites any scientific study or book.
 */
export function isCitationOrBookGrounded(
  label: string | null | undefined,
  spokenText: string | null | undefined,
): boolean {
  const cleanLabel = String(label || "").trim();
  if (!cleanLabel) return false;
  const normSpoken = String(spokenText || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه");

  // Always allow neutral default archive header
  if (/^(?:ملف\s+أثر(?:\s+الأرشيفي)?|وثيقة\s+ملف\s+أثر|أرشيف\s+موثق)$/.test(cleanLabel)) {
    return true;
  }
  // If stamp claims scientific source, require explicit study/book cue in spoken narration
  if (UNGROUNDED_SOURCE_STAMP_RE.test(cleanLabel)) {
    return SCIENTIFIC_STUDY_OR_BOOK_RE.test(normSpoken);
  }
  // Otherwise, if caller passes a book/source title, require either study/book cue OR title word overlap
  if (/^(?:المحطة\s*\d+|أرشيف|سجل)/.test(cleanLabel)) {
    return true;
  }
  return SCIENTIFIC_STUDY_OR_BOOK_RE.test(normSpoken);
}

/**
 * Extracts explicit numeric OR spelled-out Arabic percentages (e.g. `90%`, `43٪`,
 * `90 بالمئة`, `تسعين بالمائة`, `ثلاثة وأربعين في المئة`).
 */
export function extractArabicSpokenPercentage(rawText: string | null | undefined): DetectedSpokenPercent | null {
  const txt = String(rawText || "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/٪/g, "%")
    .trim();
  if (!txt) return null;

  // 1) Explicit digit percentage (e.g. "90%", "43.5%", "90 بالمئة", "90 في المئة", "90 بالمائة")
  const digitMatch = txt.match(/(\d+(?:[.,]\d+)?)\s*(?:%|بالم[ئا]ة|في\s+الم[ئا]ة)/);
  if (digitMatch) {
    const val = Number(digitMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val > 0 && val <= 100) {
      return { value: val, triggerPhrase: digitMatch[1], unitLabel: "" };
    }
  }

  // 2) Spelled-out Arabic percentage phrases (e.g. "تسعين بالمائة", "ثلاثة وأربعين بالمئة", "مئة بالمئة")
  const norm = txt
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const pctIdxRe = /(?:^|\s)((?:(?:[وفب]?(?:مئه|مائه))|(?:[وفب]?[ا-ي]+\s+و[ا-ي]+)|(?:[وفب]?[ا-ي]+)))\s+(?:بالم[ئا]ه|بالمائه|بالميه|في\s+الم[ئا]ه|في\s+المائه|في\s+الميه)(?=\s|$)/g;
  for (const m of norm.matchAll(pctIdxRe)) {
    const rawPhrase = m[1].trim().replace(/^[وفب](?=(?:تسع|ثمان|سبع|ست|خمس|اربع|ثلاث|عشر|مئ|مائ))/, "");
    const parts = rawPhrase.split(/\s+/);
    let parsed: number | null = null;
    if (rawPhrase === "مئه" || rawPhrase === "مائه") {
      parsed = 100;
    } else if (parts.length === 1) {
      parsed = AR_SPOKEN_TENS[parts[0]] ?? AR_SPOKEN_TEENS[parts[0]] ?? AR_SPOKEN_ONES[parts[0]] ?? null;
    } else if (parts.length === 2) {
      const twoWord = `${parts[0]} ${parts[1]}`;
      if (AR_SPOKEN_TEENS[twoWord] !== undefined) {
        parsed = AR_SPOKEN_TEENS[twoWord];
      } else {
        const p1 = AR_SPOKEN_ONES[parts[0]];
        const p2Clean = parts[1].replace(/^و/, "");
        const p2 = AR_SPOKEN_TENS[p2Clean];
        if (p1 !== undefined && p2 !== undefined && parts[1].startsWith("و")) {
          parsed = p1 + p2;
        }
      }
    }
    if (parsed !== null && parsed > 0 && parsed <= 100) {
      return { value: parsed, triggerPhrase: parts[0], unitLabel: "" };
    }
  }

  // Also check bare standalone Arabic percentage token right before `المئة` split by spaces
  const simpleMatch = norm.match(/(تسعون|تسعين|ثمانون|ثمانين|سبعون|سبعين|ستون|ستين|خمسون|خمسين|اربعون|اربعين|ثلاثون|ثلاثين|عشرون|عشرين)\s+(?:ب|في)\s*(?:ال)?م[ئا]ه/);
  if (simpleMatch) {
    const val = AR_SPOKEN_TENS[simpleMatch[1]];
    if (val) {
      return { value: val, triggerPhrase: simpleMatch[1], unitLabel: "" };
    }
  }

  return null;
}

const AR_LIST_INTRO_RE =
  /(?:أربع|اربعة|أربعة|4|ثلاث|ثلاثة|3|خمس|5)\s*(?:علامات|أسباب|اسباب|أخطاء|اخطاء|خطوات|إشارات|اشارات|قواعد|أسرار|اسرار|طرق|مراحل|دلائل|أمثلة|امثلة)|(?:أولاً|اولا).+(?:ثانياً|ثانيا)/i;

export function isBannedHallucinatedChecklistPhrase(raw: string | null | undefined): boolean {
  const norm = normalizeStopWordToken(raw || "");
  if (!norm) return true;
  return BANNED_HALLUCINATED_CHECKLIST_PHRASES.some((p) => {
    const pNorm = normalizeStopWordToken(p);
    return norm === pNorm || norm.includes(pNorm);
  });
}

/**
 * Extracts 3–4 discrete checklist items ONLY when explicitly verbatim spoken in this exact beat.
 * Strictly rejects banned hallucinated fallback advice strings (`راقب أفعالك التلقائية`, etc.).
 */
export function extractChecklistItemsFromScene(scene: VideoSceneSpec): string[] {
  const cleanItem = (raw: string): string =>
    normalizeArabicDisplayTypos(String(raw || ""))
      .replace(/^[\s\-–—•*\d.):]+/, "")
      .replace(/^[وف](?=(?:ال|تكرار|نسيان|الشراء|الاعتقاد|تجاهل|عدم|فقدان|التفكير))/, "")
      .replace(/[.،؛:!؟]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const txt = normalizeArabicDisplayTypos(
    String(scene.display_text || scene.displayText || scene.narration || "").trim(),
  );
  const narrNorm = normalizeStopWordToken(txt);
  const isVerbatimAndAllowed = (item: string): boolean => {
    if (!item || item.length < 4) return false;
    if (isBannedHallucinatedChecklistPhrase(item)) return false;
    const iNorm = normalizeStopWordToken(item);
    if (!iNorm) return false;
    // Require exact beat narration match when narration text exists (ban injected fake advice!)
    if (narrNorm.length >= 6) {
      return narrNorm.includes(iNorm);
    }
    return true;
  };

  if (Array.isArray(scene.checklist_items) && scene.checklist_items.length >= 2) {
    const verified = scene.checklist_items.map(cleanItem).filter(isVerbatimAndAllowed);
    if (verified.length >= 3) return verified.slice(0, 4);
  }
  const tpl = String(scene.template || "").trim().toLowerCase();
  if (
    Array.isArray(scene.dossier_items) &&
    (scene.dossier_items.length >= 3 || (tpl === "pause_dossier" && scene.dossier_items.length >= 2))
  ) {
    const verified = scene.dossier_items.map(cleanItem).filter(isVerbatimAndAllowed);
    if (verified.length >= 3 || (tpl === "pause_dossier" && verified.length >= 2)) {
      return verified.slice(0, 4);
    }
  }
  if (Array.isArray(scene.steps) && scene.steps.length >= 3) {
    const verified = scene.steps.map(cleanItem).filter(isVerbatimAndAllowed);
    if (verified.length >= 3) return verified.slice(0, 4);
  }

  // Detect spoken 3–4 item Arabic enumeration verbatim inside narration
  if (!txt) return [];
  const hasIntroCue = AR_LIST_INTRO_RE.test(txt) || /(?:علامات|أسباب|اسباب|خطوات|أخطاء|اخطاء)/.test(String(scene.hookHeadline || scene.dossierTag || scene.secondaryText || ""));
  const bodyAfterColon = txt.includes(":") ? txt.split(":").slice(1).join(":") : txt;
  const rawParts = bodyAfterColon
    .split(/[،؛]+/)
    .map((p) => p.trim())
    .filter((p) => p.split(/\s+/).filter(Boolean).length >= 2 && p.split(/\s+/).filter(Boolean).length <= 12);

  const expanded: string[] = [];
  for (const part of rawParts) {
    expanded.push(cleanItem(part));
  }
  if (expanded.length === 3) {
    const last = expanded[2];
    const mAnd = last.match(/^(.{8,}?)\s+و(ال[ا-ي]+(?:\s+[ا-ي]+){1,6})$/);
    if (mAnd) {
      expanded[2] = cleanItem(mAnd[1]);
      expanded.push(cleanItem(mAnd[2]));
    }
  }
  const uniqueItems = expanded.filter(
    (it, idx) => it.length >= 5 && isVerbatimAndAllowed(it) && expanded.indexOf(it) === idx,
  );
  if (uniqueItems.length >= 3 && (hasIntroCue || uniqueItems.length >= 4 || bodyAfterColon !== txt)) {
    return uniqueItems.slice(0, 4);
  }
  return [];
}

/**
 * Validates whether a scene supplies genuine InvestigationBoard cards:
 * >= 2 cards where EACH card has a REAL distinct visual asset (`imageUrl`)
 * AND a complete 2–4 word concept label (NEVER sliced sentence fragments or empty cards).
 */
export function hasValidInvestigationBoardCards(scene: VideoSceneSpec): boolean {
  const raw = Array.isArray(scene.evidence_cards) ? scene.evidence_cards : [];
  if (raw.length < 2) return false;
  const seenImgs = new Set<string>();
  let validCount = 0;
  for (const card of raw) {
    const label = String(card?.label || "").trim();
    const img = String(card?.imageUrl || card?.image_url || "").trim();
    if (!img || !label || isGenericPlaceholderCardTitle(label)) continue;
    const wc = label.split(/\s+/).filter(Boolean).length;
    if (wc < 2 || wc > 4) continue;
    const key = extractAssetDedupKey(img);
    if (!key || seenImgs.has(key)) continue;
    seenImgs.add(key);
    validCount += 1;
  }
  return validCount >= 2;
}

/**
 * Extracts canonical asset stem so thumbnails/stills derived from the same video/image
 * (e.g. `Scene04_book.mp4` vs `Scene04_book_thumb.jpg`) are caught by consecutive anti-reuse.
 */
export function extractAssetDedupKey(url: string | null | undefined): string {
  const clean = String(url || "").trim().split("?")[0].split("#")[0].toLowerCase();
  if (!clean) return "";
  return clean.replace(/\.(?:mp4|webm|mov|png|jpg|jpeg|webp)$/i, "");
}

/**
 * Re-indexes `stationLabel` strictly sequentially (`المحطة 1: ...`, `المحطة 2: ...`, `المحطة 3: ...`)
 * across the distinct station bodies actually included in a Short, preventing jumps (`2 -> 4`)
 * and carrying forward the last valid station label so the pill NEVER vanishes on the final beat.
 */
export function reindexShortStationLabels(slices: ReadonlyArray<CollageBeatSlice>): CollageBeatSlice[] {
  if (slices.length === 0) return [];
  let seqIdx = 0;
  let lastBody = "";
  let lastLabel = "";

  return slices.map((sl) => {
    const raw = String(sl.stationLabel || "").trim();
    const body = raw
      .replace(/^المحطة\s*\d+\s*[:\-—–]?\s*/i, "")
      .trim();

    if (!body) {
      const carried = lastLabel || "المحطة 1: الفخ";
      return { ...sl, stationLabel: carried };
    }

    const bodyKey = normalizeStopWordToken(body);
    const lastKey = normalizeStopWordToken(lastBody);
    if (!lastBody || bodyKey !== lastKey) {
      seqIdx += 1;
      lastBody = body;
      lastLabel = `المحطة ${seqIdx}: ${body}`;
    }
    return { ...sl, stationLabel: lastLabel };
  });
}

export function hasNumericStatCue(scene: VideoSceneSpec): boolean {
  if (scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) {
    return true;
  }
  const txt = String(scene.display_text || scene.displayText || scene.narration || "").trim();
  if (extractArabicSpokenPercentage(txt) !== null) {
    return true;
  }
  const txtAscii = txt.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (/\b\d+(?:[.,]\d+)?\s*(?:%|٪|x|X|×|\$|€|سنة|عام|يوم|ساعة|مليون|ألف)?/.test(txtAscii)) {
    return true;
  }
  // Structured statData / kineticAccent only qualify when their numeric value is literally spoken in this beat!
  const explicitVal =
    scene.statData?.value ?? scene.statData?.to ?? scene.statData?.target ?? (scene.kineticAccent?.type === "counter" ? scene.kineticAccent.to : undefined);
  if (explicitVal !== undefined && explicitVal !== null && Number.isFinite(Number(explicitVal)) && Number(explicitVal) !== 0) {
    return txt.length === 0 || isNumberGroundedInText(Number(explicitVal), txt);
  }
  return false;
}

export function hasLocationOrHistoricalCue(scene: VideoSceneSpec): boolean {
  const txt = [
    scene.display_text || scene.displayText || "",
    scene.literal_prop_prompt || "",
    scene.broll_query || "",
    scene.chapterTitle || "",
  ].join(" ");
  return /(?:1[5-9]\d{2}|20[0-2]\d|أمستردام|هارلم|لندن|باريس|نيويورك|طوكيو|القاهرة|روما|أثينا|بغداد|أوروبا|أمريكا|خريطة|موقع|رحلة|مقر|amsterdam|london|paris|rome|athens|harlem|map|city|harbor)/i.test(
    txt,
  );
}

export function resolveSceneMediaUrls(scene: VideoSceneSpec): {
  cutoutUrl: string | null;
  bgBlurUrl: string | null;
  videoUrl: string | null;
  mediaUrl: string | null;
} {
  const customUrl = String(scene.custom_override_url || "").trim() || null;
  const isCustomVideo =
    customUrl !== null &&
    (scene.custom_override_type === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(customUrl));

  const payloadMedia = (scene.visual_payload || {}) as Record<string, unknown>;
  const beatPayload = (scene.motion_beats?.[0]?.visual_payload || {}) as Record<string, unknown>;

  const pick = (...vals: unknown[]): string | null => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim().length > 0) return v.trim();
    }
    return null;
  };

  const cutoutUrl =
    !isCustomVideo && customUrl && /\.png(?:[?#]|$)/i.test(customUrl)
      ? customUrl
      : pick(scene.cutout_url, payloadMedia.cutout_url, beatPayload.cutout_url);

  const bgBlurUrl = pick(scene.bg_blur_url, payloadMedia.bg_blur_url, beatPayload.bg_blur_url);

  const videoUrl = isCustomVideo
    ? customUrl
    : pick(
        scene.video_url,
        scene.videoUrl,
        scene.backgroundVideo,
        scene.brollUrl,
        payloadMedia.video_url,
        payloadMedia.videoUrl,
        beatPayload.video_url,
        beatPayload.videoUrl,
      );

  const mediaUrl =
    !isCustomVideo && customUrl
      ? customUrl
      : pick(
          scene.mediaPath,
          scene.imageUrl,
          scene.mediaUrl,
          scene.photoUrl,
          scene.backgroundImage,
          payloadMedia.media_url,
          payloadMedia.mediaUrl,
          beatPayload.media_url,
          beatPayload.mediaUrl,
        );

  return { cutoutUrl, bgBlurUrl, videoUrl, mediaUrl };
}

/**
 * Selects the specialized Dark Paper-Collage stage component for a scene beat.
 * Module 0/5 SINGLE SOURCE OF TRUTH: executes Python Visual Director's explicit
 * `visual_mode` / `collage_visual_mode` faithfully WITHOUT arbitrary modulo overrides.
 */
export function selectCollageStageKind(
  scene: VideoSceneSpec,
  _sceneIndex: number,
  beatIndex = 0,
): CollageStageKind {
  const { cutoutUrl, videoUrl, mediaUrl } = resolveSceneMediaUrls(scene);
  const rawMotionStage = String(scene.motion_spec?.stage_type || "").trim().toLowerCase();
  const rawMode = String(scene.collage_visual_mode || scene.visual_mode || "").trim().toLowerCase();
  const tpl = String(scene.template || "").trim().toLowerCase();
  const boardValid = hasValidInvestigationBoardCards(scene);

  // 0a) Priority route for ready Phase 3 bespoke Blender 4.2 LTS Cycles CPU hero 3D shots
  if (scene.blender_3d?.ready === true && scene.blender_3d.video_url) {
    return "blender_hero";
  }

  // 0) Honor explicit semantic `motion_spec.stage_type` from Pass 2 Visual Director first
  if (beatIndex === 0 && rawMotionStage) {
    if (rawMotionStage === "hero_kinetic") {
      const disp = String(scene.display_text || scene.displayText || scene.narration || "").trim();
      if (disp.split(/\s+/).filter(Boolean).length <= 8) return "hero_kinetic";
    }
    if (rawMotionStage === "gauge_barrier") {
      const pctFallback = extractArabicSpokenPercentage(
        String(scene.display_text || scene.displayText || scene.narration || ""),
      );
      if (Number(scene.motion_spec?.initial_pct) > 0 || (pctFallback && pctFallback.value > 0)) {
        return "gauge_barrier";
      }
    }
    if (
      rawMotionStage === "vector_prism" &&
      Array.isArray(scene.motion_spec?.nodes) &&
      scene.motion_spec.nodes.length >= 2
    ) {
      return "vector_prism";
    }
    if (rawMotionStage === "split_wipe") {
      if (isValidComparisonData(scene.comparisonData)) return "split_wipe";
      const disp = String(scene.display_text || scene.displayText || scene.narration || "").trim();
      if (deriveComparisonDataFromArabicText(disp)) return "split_wipe";
      return disp.split(/\s+/).filter(Boolean).length <= 7 ? "hero_kinetic" : "cutout_prop";
    }
    if (rawMotionStage === "evidence_highlighter") {
      return "evidence_highlighter";
    }
    if (rawMotionStage === "archival_doc") return "archival_doc";
    if (rawMotionStage === "broll_video" && videoUrl) return "broll_video";
    if (rawMotionStage === "editorial_scene_full" || rawMotionStage === "parallax_25d") return "cutout_prop";
  }

  // Route explicit `split_contrast` template directly to dynamic `SplitWipeCompareStage`
  if (beatIndex === 0 && tpl === "split_contrast" && isValidComparisonData(scene.comparisonData)) {
    return "split_wipe";
  }

  // 1) Honor explicit Visual Director mode directly (ZERO modulo heuristic overrides!)
  if (rawMode === "archival_doc" && beatIndex === 0) return "archival_doc";
  if (rawMode === "broll_video" && videoUrl) return "broll_video";
  if (rawMode === "editorial_scene_full" || rawMode === "editorial_scene") return "cutout_prop";
  if (rawMode === "integrated_cutout" || rawMode === "cutout_prop") {
    return cutoutUrl || mediaUrl ? "cutout_prop" : videoUrl ? "broll_video" : "cutout_prop";
  }

  // 2) Honor explicit semantic template fields emitted by Python
  if (beatIndex === 0) {
    if (tpl === "stat_timeline" || tpl === "comparison" || tpl === "animated_data_visual") {
      return "data_hud";
    }
    if (tpl === "document_highlighter" || tpl === "peak_quote" || tpl === "book_reveal" || scene.quoteText) {
      return "archival_doc";
    }
    if (boardValid && (tpl === "pause_dossier" || tpl === "practical")) {
      return "investigation_board";
    }
  }

  if (cutoutUrl || mediaUrl) return "cutout_prop";
  if (videoUrl) return "broll_video";
  if (boardValid) return "investigation_board";
  if (hasNumericStatCue(scene)) return "data_hud";
  return "cutout_prop";
}

export function resolveNextShotSize(
  requested: string | undefined,
  prevSize: CollageShotSize | null,
  beatGlobalIdx: number,
): CollageShotSize {
  const cycle: CollageShotSize[] = ["wide", "medium", "close"];
  const req = String(requested || "").trim().toLowerCase() as CollageShotSize;
  let next: CollageShotSize = cycle.includes(req) ? req : cycle[beatGlobalIdx % cycle.length];
  if (next === prevSize) {
    next = cycle[(cycle.indexOf(next) + 1) % cycle.length];
  }
  return next;
}

export function resolveCollageTransition(
  scene: VideoSceneSpec | undefined,
  beatGlobalIdx: number,
  prev: CollageTransitionKind | null,
  options: {
    fps?: number;
    currentFrame?: number;
    lastHeavyFrame?: number;
    isStationShift?: boolean;
  } = {},
): CollageTransitionKind {
  const safeFps = Math.max(1, options.fps ?? 30);
  const curFrame = options.currentFrame ?? beatGlobalIdx * Math.round(3.2 * safeFps);
  const lastHeavyFrame = options.lastHeavyFrame ?? -99999;
  const minGapFrames = Math.round(HEAVY_TRANSITION_MIN_GAP_SEC * safeFps);
  const raw = String(scene?.transition || "").trim().toLowerCase();
  const emotion = String(scene?.emotion || scene?.emotion_tone || "").trim().toLowerCase();
  const hasStamp = Boolean(String(scene?.stamp_text || scene?.stampText || "").trim());

  if (beatGlobalIdx <= 0) {
    return raw === "zoom_punch" || emotion === "hook" || emotion === "shock" ? "zoom_punch" : "cut";
  }

  let candidate: CollageTransitionKind = "cut";
  if (options.isStationShift || (raw === "whip_pan" && scene?.isChapterStart === true)) {
    candidate = "whip_pan";
  } else if (
    raw === "punch_zoom" ||
    raw === "zoom_punch" ||
    emotion === "shock" ||
    emotion === "twist" ||
    hasStamp
  ) {
    candidate = "zoom_punch";
  } else {
    candidate = "cut";
  }

  // Strictly ban two heavy transitions within 8 seconds (downgrade cleanly to crisp `cut`!)
  if (candidate !== "cut") {
    if (curFrame - lastHeavyFrame < minGapFrames || candidate === prev) {
      return "cut";
    }
  }
  return candidate;
}

export interface BuildCollageBeatTimelineOptions {
  /** When true (9:16 Shorts), strictly re-indexes station labels sequentially (1, 2, 3...) and carries forward the final pill */
  isVertical?: boolean;
}

/**
 * Splits episode scenes into crisp 3.0s–4.5s visual collage beats on the infinite canvas.
 * - Detects 3–4 item Arabic enumerations and emits a cohesive `checklist_beat` stage instead of looping B-roll
 * - Strictly bans recycling the exact same `video_url` / `media_url` / `cutout_url` in 2 consecutive slices
 * - Caps comparison & `archival_doc` beats strictly at <= 4.5s
 * - Auto-detects spoken Arabic percentages (`90%`, `تسعين بالمائة`) for word-synced `WordSyncedPercentBadge`
 * - Re-indexes Short station labels sequentially (`المحطة 1`, `المحطة 2`, `المحطة 3`) with zero gaps
 */
export function buildCollageBeatTimeline(
  scenes: ReadonlyArray<VideoSceneSpec>,
  timings: Pick<VideoTimings, "scenes">,
  fps: number,
  durationInFrames: number,
  options: BuildCollageBeatTimelineOptions = {},
): CollageBeatSlice[] {
  const safeFps = Math.max(1, fps);
  const timingMap = new Map(timings.scenes.map((s) => [s.sceneId, s]));
  const totalEstimated = Math.max(
    1,
    scenes.reduce((sum, s) => sum + (s.estimatedDurationSec ?? 4.0), 0),
  );

  const slices: CollageBeatSlice[] = [];
  let cursorFrame = 0;
  let lastTransition: CollageTransitionKind | null = null;
  let lastHeavyFrame = -99999;
  let lastShotSize: CollageShotSize | null = null;
  let lastStation = "";
  let archivalDocCount = 0;
  const antiRepeatRotation: CollageStageKind[] = [
    "cutout_prop",
    "broll_video",
    "data_hud",
  ];

  // Track episode-wide used asset keys & perceptual dHashes for Shorts (`isVertical === true`)
  // so NO TWO DIFFERENT SCENES share any videoUrl / cutoutUrl / mediaUrl / near-duplicate dHash!
  const usedShortAssetOwner = new Map<string, string>();
  const usedShortAssetKeys = {
    has: (k: string) => usedShortAssetOwner.has(k),
    hasCrossScene: (k: string, sceneId: string) => {
      const owner = usedShortAssetOwner.get(k);
      return Boolean(owner && owner !== sceneId);
    },
    add: (k: string, sceneId: string) => {
      if (k && !usedShortAssetOwner.has(k)) usedShortAssetOwner.set(k, sceneId);
    },
  };
  const usedShortDhashOwners: Array<{ hex: string; sceneId: string }> = [];
  const isStrictZeroReuse = Boolean(options.isVertical);
  const effectiveBeatMaxSec = isStrictZeroReuse ? SHORT_BEAT_MAX_SEC : SENTENCE_BEAT_MAX_SEC;
  const isDuplicateShortDhash = (dh: string | null | undefined, sceneId = ""): boolean => {
    const clean = String(dh || "").trim().toLowerCase();
    if (!clean) return false;
    return usedShortDhashOwners.some(
      (prev) => prev.sceneId !== sceneId && dhashHexHammingDistance(clean, prev.hex) <= DHASH_MAX_HAMMING,
    );
  };

  // Collect verified episode-wide visual pool for ALL episodes so NO visual split/closing beat
  // ever collapses to a bare red icon card. Used for primary fields ONLY on non-vertical long-form,
  // and strictly as cropped/zoomed `fallbackAssetUrl` on Shorts (`isStrictZeroReuse === true`).
  const verifiedSceneMediaPool: Array<{
    url: string;
    bgBlurUrl: string | null;
    dedupKey: string;
  }> = [];
  const seenVerifiedPoolKey = new Set<string>();
  for (const s of scenes) {
    const u = resolveSceneMediaUrls(s);
    const primary = u.mediaUrl || u.cutoutUrl || u.bgBlurUrl;
    if (!primary) continue;
    const dk = extractAssetDedupKey(primary);
    if (!dk || seenVerifiedPoolKey.has(dk)) continue;
    seenVerifiedPoolKey.add(dk);
    verifiedSceneMediaPool.push({
      url: primary,
      bgBlurUrl: u.bgBlurUrl,
      dedupKey: dk,
    });
  }

  const episodeMediaPool: Array<{
    cutoutUrl: string | null;
    mediaUrl: string | null;
    bgBlurUrl: string | null;
    dedupKeys: string[];
  }> = [];
  const seenPoolKey = new Set<string>();
  if (!isStrictZeroReuse) {
    for (const s of scenes) {
      const u = resolveSceneMediaUrls(s);
      const primary = u.cutoutUrl || u.mediaUrl;
      if (!primary) continue;
      const dk = extractAssetDedupKey(primary);
      if (!dk || seenPoolKey.has(dk)) continue;
      seenPoolKey.add(dk);
      episodeMediaPool.push({
        cutoutUrl: u.cutoutUrl,
        mediaUrl: u.mediaUrl,
        bgBlurUrl: u.bgBlurUrl,
        dedupKeys: [extractAssetDedupKey(u.cutoutUrl), extractAssetDedupKey(u.mediaUrl), extractAssetDedupKey(u.videoUrl)].filter(Boolean),
      });
    }
  }
  const pickNonAdjacentFallbackAsset = (
    prev: CollageBeatSlice | null,
    seedIdx: number,
  ): { cutoutUrl: string | null; mediaUrl: string | null; bgBlurUrl: string | null } | null => {
    if (isStrictZeroReuse || episodeMediaPool.length === 0) return null;
    const prevKeys = new Set(
      prev
        ? [extractAssetDedupKey(prev.cutoutUrl), extractAssetDedupKey(prev.mediaUrl), extractAssetDedupKey(prev.videoUrl)].filter(Boolean)
        : [],
    );
    for (let offset = 0; offset < episodeMediaPool.length; offset += 1) {
      const cand = episodeMediaPool[(seedIdx + offset) % episodeMediaPool.length];
      if (!cand.dedupKeys.some((k) => prevKeys.has(k))) {
        return cand;
      }
    }
    return null;
  };
  const registerUsedShortSliceKeys = (
    sl: {
      videoUrl: string | null;
      cutoutUrl: string | null;
      mediaUrl: string | null;
    },
    sceneId: string,
  ) => {
    if (!isStrictZeroReuse) return;
    for (const u of [sl.videoUrl, sl.cutoutUrl, sl.mediaUrl]) {
      const dk = extractAssetDedupKey(u);
      if (dk) usedShortAssetKeys.add(dk, sceneId);
    }
  };

  scenes.forEach((scene, sceneIdx) => {
    const found = timingMap.get(scene.id);
    const isLastScene = sceneIdx === scenes.length - 1;
    const startFrame = found ? found.startFrame : cursorFrame;
    const nextFound = scenes[sceneIdx + 1] ? timingMap.get(scenes[sceneIdx + 1].id) : undefined;
    const endFrame = isLastScene
      ? Math.max(startFrame + 1, durationInFrames)
      : nextFound
        ? Math.max(startFrame + 1, nextFound.startFrame)
        : found
          ? Math.max(startFrame + 1, found.endFrame)
          : Math.min(
              durationInFrames,
              Math.max(
                startFrame + Math.round(safeFps * 2),
                Math.round(startFrame + ((scene.estimatedDurationSec ?? 4.0) / totalEstimated) * durationInFrames),
              ),
            );
    cursorFrame = endFrame;

    const totalDurFrames = Math.max(1, endFrame - startFrame);
    const sceneDurSec = totalDurFrames / safeFps;
    const maxDocFrames = Math.max(1, Math.round(4.5 * safeFps));
    const displayFull = normalizeArabicDisplayTypos(
      String(scene.display_text || scene.displayText || scene.narration || "").trim(),
    );
    const checklistItems = extractChecklistItemsFromScene(scene);
    const isChecklistScene = checklistItems.length >= 3 || (checklistItems.length >= 2 && String(scene.template || "").toLowerCase() === "pause_dossier");
    const checklistTitle =
      String(scene.checklist_title || scene.hookHeadline || scene.dossierTag || "").trim() ||
      `ملف سري • ${checklistItems.length} علامات`;
    const detectedPercent = extractArabicSpokenPercentage(displayFull) ?? (
      scene.statData &&
      (scene.statData.suffix === "%" || scene.statData.suffix === "٪") &&
      Number(scene.statData.value ?? scene.statData.to) > 0 &&
      isNumberGroundedInText(Number(scene.statData.value ?? scene.statData.to), displayFull)
        ? { value: Number(scene.statData.value ?? scene.statData.to), triggerPhrase: String(scene.statData.value ?? scene.statData.to), unitLabel: scene.statData.unitLabel }
        : null
    );

    const urls = resolveSceneMediaUrls(scene);
    const accent = resolveAccentHex(scene, sceneIdx);
    const stationLabel = resolveStationLabel(scene, sceneIdx, scenes.length, lastStation || undefined);
    const isStationShift = Boolean(lastStation && stationLabel && stationLabel !== lastStation);
    lastStation = stationLabel;
    const highlightWords = extractHighlightWords(scene);
    const stampRaw = scene.stamp_text ?? scene.stampText ?? null;
    const stampCand = typeof stampRaw === "string" && stampRaw.trim().length > 0 ? stampRaw.trim() : null;
    const stampText = sanitizeStampText(stampCand, displayFull, scene.bookTitle || null);

    // Vertical Shorts KILL legacy static `ChecklistBeatStage` dark list cards and upgrade them
    // straight into dynamic `VectorPrismStage` (`vector_prism`) with structured nodes & edges!
    if (isChecklistScene) {
      const transitionKind = resolveCollageTransition(scene, slices.length, lastTransition, {
        fps: safeFps,
        currentFrame: startFrame,
        lastHeavyFrame,
        isStationShift,
      });
      if (transitionKind !== "cut") lastHeavyFrame = startFrame;
      lastTransition = transitionKind;
      const shotSize = resolveNextShotSize(scene.shot_size, lastShotSize, slices.length);
      lastShotSize = shotSize;
      const prevSlice = slices[slices.length - 1];
      const dupMedia =
        (isStrictZeroReuse && urls.mediaUrl && usedShortAssetKeys.hasCrossScene(extractAssetDedupKey(urls.mediaUrl), scene.id)) ||
        (isStrictZeroReuse && isDuplicateShortDhash(scene.dhash_hex, scene.id)) ||
        (prevSlice && urls.mediaUrl && (urls.mediaUrl === prevSlice.mediaUrl || extractAssetDedupKey(urls.mediaUrl) === extractAssetDedupKey(prevSlice.mediaUrl)));
      const dupVideo =
        (isStrictZeroReuse && urls.videoUrl && usedShortAssetKeys.hasCrossScene(extractAssetDedupKey(urls.videoUrl), scene.id)) ||
        (prevSlice && urls.videoUrl && extractAssetDedupKey(urls.videoUrl) === extractAssetDedupKey(prevSlice.videoUrl));
      const clVideoUrl = dupVideo ? null : urls.videoUrl;
      const clMediaUrl = dupMedia ? null : urls.mediaUrl;
      if (isStrictZeroReuse && !dupMedia && scene.dhash_hex) {
        usedShortDhashOwners.push({ hex: scene.dhash_hex, sceneId: scene.id });
      }
      registerUsedShortSliceKeys({ videoUrl: clVideoUrl, cutoutUrl: null, mediaUrl: clMediaUrl }, scene.id);

      if (isStrictZeroReuse) {
        const prismSpec =
          scene.motion_spec?.stage_type === "vector_prism" &&
          Array.isArray(scene.motion_spec.nodes) &&
          scene.motion_spec.nodes.length >= 2
            ? scene.motion_spec
            : buildVectorPrismSpecFromItems(checklistItems, accent);
        slices.push({
          id: `${scene.id}-vp0`,
          scene: { ...scene, motion_spec: prismSpec },
          sceneIndex: sceneIdx,
          beatIndex: 0,
          startFrame,
          endFrame: Math.max(startFrame + 1, endFrame),
          durationFrames: totalDurFrames,
          stageKind: "vector_prism",
          transitionKind,
          shotSize,
          accent,
          stationLabel,
          highlightWords,
          stampText: null,
          cutoutUrl: null,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: null,
          mediaUrl: clMediaUrl,
          activeMotionBeat: scene.motion_beats?.[0],
          motionSpec: prismSpec,
          detectedPercent,
          events: scene.events,
        });
        return;
      }

      slices.push({
        id: `${scene.id}-cl0`,
        scene,
        sceneIndex: sceneIdx,
        beatIndex: 0,
        startFrame,
        endFrame: Math.max(startFrame + 1, endFrame),
        durationFrames: totalDurFrames,
        stageKind: "checklist_beat",
        transitionKind,
        shotSize,
        accent,
        stationLabel,
        highlightWords,
        stampText,
        cutoutUrl: null,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: clVideoUrl,
        mediaUrl: clMediaUrl,
        activeMotionBeat: scene.motion_beats?.[0],
        checklistItems,
        checklistTitle,
        detectedPercent,
        events: scene.events,
      });
      return;
    }

    const isComparisonScene =
      Boolean(scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) ||
      String(scene.template || "").trim().toLowerCase() === "comparison";
    const isQuoteOrDocScene =
      Boolean(scene.quoteText) ||
      String(scene.template || "").trim().toLowerCase() === "peak_quote" ||
      String(scene.template || "").trim().toLowerCase() === "document_highlighter";

    // Strict verbatim alignment: prefer displayFull when quoteText drifts beyond spoken narration!
    const normTokensForCompare = (t: string) =>
      String(t || "")
        .replace(/[\u064B-\u065F\u0670\u0640«»"'.,،؛:!؟—–…]/g, "")
        .replace(/[أإآ]/g, "ا")
        .replace(/ة/g, "ه")
        .replace(/\s+/g, " ")
        .trim();
    const qCleanNorm = normTokensForCompare(scene.quoteText || "");
    const dCleanNorm = normTokensForCompare(displayFull);
    const useExactSpokenDocText =
      !scene.quoteText || (Boolean(dCleanNorm) && qCleanNorm !== dCleanNorm && !dCleanNorm.includes(qCleanNorm));
    const combinedQuoteCandidate = useExactSpokenDocText
      ? displayFull || scene.quoteText || ""
      : displayFull && !displayFull.includes(scene.quoteText!.replace(/[«»]/g, "").trim().slice(0, 12))
        ? `${scene.quoteText} ${displayFull}`
        : displayFull || scene.quoteText || "";
    const splitClosing = isLastScene || isQuoteOrDocScene
      ? splitQuoteAndClosingQuestion(combinedQuoteCandidate)
      : { quotePart: combinedQuoteCandidate, questionPart: null };
    const hasSplitClosingQuestion = Boolean(splitClosing.questionPart && sceneDurSec >= 2.6);

    // Fast retention pacing on vertical Shorts: `1.6s–2.8s` max per visual beat
    // (split long 5–6s narration beats into 2+ distinct visual beats so no frame stalls!)
    // Preserve intact programmatic full-screen stages (`hero_kinetic`, `gauge_barrier`, `vector_prism`, `split_wipe`)
    // when duration <= 4.5s so their choreographed animation completes cleanly.
    const explicitStageType = String(scene.motion_spec?.stage_type || "").trim().toLowerCase();
    const isChoreographedStage =
      explicitStageType === "hero_kinetic" ||
      explicitStageType === "gauge_barrier" ||
      explicitStageType === "vector_prism" ||
      explicitStageType === "split_wipe" ||
      explicitStageType === "evidence_highlighter";
    // On vertical Shorts, enforce strict max static hold <= 3.5s (SHORT_BEAT_MAX_SEC=2.8 <= 3.5s)
    // and cap intact choreographed stage holds so no single screen stagnates past 4.5s (3.5s for hero_kinetic).
    const maxChoreographedHold = isStrictZeroReuse
      ? explicitStageType === "hero_kinetic"
        ? MAX_STATIC_VISUAL_HOLD_SEC
        : 4.5
      : 6.2;
    const subCount = hasSplitClosingQuestion
      ? Math.max(2, Math.ceil(sceneDurSec / effectiveBeatMaxSec))
      : isChoreographedStage && sceneDurSec <= maxChoreographedHold
        ? 1
        : isComparisonScene || isQuoteOrDocScene
          ? Math.max(1, Math.ceil(sceneDurSec / effectiveBeatMaxSec))
          : sceneDurSec > effectiveBeatMaxSec
            ? Math.max(2, Math.ceil(sceneDurSec / effectiveBeatMaxSec))
            : 1;

    // For a split quote + closing question beat, ensure Beat 0 (quote card) is <= 4.5s
    // and Beat 1+ transitions immediately to the closing rhetorical question!
    const splitFrames = hasSplitClosingQuestion
      ? (() => {
          const totalWords = Math.max(
            2,
            splitClosing.quotePart.split(/\s+/).filter(Boolean).length +
              (splitClosing.questionPart || "").split(/\s+/).filter(Boolean).length,
          );
          const qWords = splitClosing.quotePart.split(/\s+/).filter(Boolean).length;
          const propQuoteFrames = Math.round((qWords / totalWords) * totalDurFrames);
          const quoteEnd = Math.min(
            endFrame - Math.max(18, Math.round(1.4 * safeFps)),
            startFrame + Math.min(maxDocFrames, Math.max(Math.round(1.8 * safeFps), propQuoteFrames)),
          );
          return Math.max(startFrame + 1, quoteEnd);
        })()
      : null;

    for (let bi = 0; bi < subCount; bi += 1) {
      let bStart: number;
      let bEnd: number;
      if (hasSplitClosingQuestion && subCount === 2 && splitFrames !== null) {
        bStart = bi === 0 ? startFrame : splitFrames;
        bEnd = bi === 0 ? splitFrames : endFrame;
      } else {
        bStart = startFrame + Math.round((bi / subCount) * totalDurFrames);
        bEnd = bi === subCount - 1 ? endFrame : startFrame + Math.round(((bi + 1) / subCount) * totalDurFrames);
      }

      const transitionKind = resolveCollageTransition(scene, slices.length, lastTransition, {
        fps: safeFps,
        currentFrame: bStart,
        lastHeavyFrame,
        isStationShift: bi === 0 && isStationShift,
      });
      if (transitionKind !== "cut") lastHeavyFrame = bStart;
      lastTransition = transitionKind;
      const shotSize = resolveNextShotSize(
        bi === 0 ? scene.shot_size : undefined,
        lastShotSize,
        slices.length,
      );
      lastShotSize = shotSize;

      const boardValid = hasValidInvestigationBoardCards(scene);
      const isFinalBeatOfShort = isLastScene && bi === subCount - 1;
      const isPureClosingQuestion =
        isFinalBeatOfShort && !hasSplitClosingQuestion && isClosingQuestionText(displayFull);
      const isQuestionOutroBeat = (hasSplitClosingQuestion && bi === subCount - 1) || isPureClosingQuestion;
      const prevSliceForDocCheck = slices.length > 0 ? slices[slices.length - 1] : null;
      const archivalDocBlocked =
        isStrictZeroReuse &&
        (archivalDocCount >= MAX_ARCHIVAL_DOCS_PER_SHORT ||
          prevSliceForDocCheck?.stageKind === "archival_doc" ||
          isQuestionOutroBeat ||
          isFinalBeatOfShort ||
          isClosingQuestionText(hasSplitClosingQuestion && bi === 0 ? splitClosing.quotePart : displayFull));

      let stageKind = hasSplitClosingQuestion && bi === 0 && !archivalDocBlocked
        ? "archival_doc"
        : isQuestionOutroBeat
          ? (urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : "cutout_prop")
          : selectCollageStageKind(scene, sceneIdx, bi);

      // KILL LEGACY DEAD TEMPLATES on vertical Shorts (`data_hud` notebook circle stat card,
      // broken `% - %` chart overlay, and `checklist_beat` static dark list card)!
      let derivedMotionSpec: VideoSceneSpec["motion_spec"] = scene.motion_spec;
      let derivedComparisonData: VideoSceneSpec["comparisonData"] = scene.comparisonData;
      if (isStrictZeroReuse) {
        if (stageKind === "data_hud") {
          const hasComp = isValidComparisonData(scene.comparisonData);
          if (hasComp) {
            stageKind = "split_wipe";
            derivedMotionSpec = derivedMotionSpec?.stage_type === "split_wipe"
              ? derivedMotionSpec
              : {
                  stage_type: "split_wipe",
                  carry_transition: "tear_apart",
                  pacing_class: "standard",
                  layout_contract: { subject_zone: "center", text_zone: "center" },
                };
          } else if (detectedPercent && detectedPercent.value > 0) {
            stageKind = "gauge_barrier";
            derivedMotionSpec = derivedMotionSpec?.stage_type === "gauge_barrier"
              ? derivedMotionSpec
              : {
                  stage_type: "gauge_barrier",
                  initial_pct: detectedPercent.value,
                  final_pct: detectedPercent.value,
                  carry_transition: "dive_push",
                  pacing_class: "standard",
                  layout_contract: { subject_zone: "center", text_zone: "top" },
                };
          } else {
            const autoComp = deriveComparisonDataFromArabicText(displayFull);
            if (autoComp) {
              derivedComparisonData = autoComp;
              stageKind = "split_wipe";
              derivedMotionSpec = {
                stage_type: "split_wipe",
                carry_transition: "tear_apart",
                pacing_class: "standard",
                layout_contract: { subject_zone: "center", text_zone: "center" },
              };
            } else {
              stageKind = urls.videoUrl ? "broll_video" : "cutout_prop";
            }
          }
        } else if (stageKind === "gauge_barrier" && (!derivedMotionSpec?.initial_pct || derivedMotionSpec.initial_pct <= 0) && detectedPercent) {
          derivedMotionSpec = {
            ...(derivedMotionSpec || { stage_type: "gauge_barrier" }),
            stage_type: "gauge_barrier",
            initial_pct: detectedPercent.value,
            final_pct: derivedMotionSpec?.final_pct ?? detectedPercent.value,
          };
        } else if (stageKind === "checklist_beat") {
          const items = extractChecklistItemsFromScene(scene);
          if (items.length >= 2) {
            stageKind = "vector_prism";
            derivedMotionSpec = buildVectorPrismSpecFromItems(items, accent);
          } else {
            stageKind = urls.videoUrl ? "broll_video" : "cutout_prop";
          }
        }
      }

      // Hard cap on ArchivalDocStage: MAX 1 per Short, NEVER back-to-back, NEVER on closing question/final beat!
      if (stageKind === "archival_doc" && archivalDocBlocked) {
        stageKind = urls.videoUrl
          ? "broll_video"
          : urls.cutoutUrl || urls.mediaUrl
            ? "cutout_prop"
            : !isStrictZeroReuse && hasNumericStatCue(scene)
              ? "data_hud"
              : boardValid
                ? "investigation_board"
                : "cutout_prop";
      }

      // Never route to empty InvestigationBoardStage lacking distinct image-backed evidence cards
      if (stageKind === "investigation_board" && !boardValid) {
        stageKind = urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : "cutout_prop";
      }

      // Hard anti-freeze cap: never leave archival_doc running past 4.5s or repeating back-to-back on split closing beats
      if (bi > 0 && isQuoteOrDocScene && stageKind === "archival_doc") {
        stageKind = urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : (boardValid ? "investigation_board" : "cutout_prop");
      }

      // Hard asset deduplication:
      // - Shorts (`isStrictZeroReuse`): NO videoUrl / mediaUrl / cutoutUrl may appear twice ANYWHERE in the Short!
      // - Long-form YouTube: NEVER repeat in 2 consecutive slices
      const prevSlice = slices.length > 0 ? slices[slices.length - 1] : null;
      let effVideoUrl = urls.videoUrl;
      let effMediaUrl = urls.mediaUrl;
      let effCutoutUrl = urls.cutoutUrl;
      if (isStrictZeroReuse) {
        // Permanently ban floating void cutouts on Shorts; promote legacy cutout-only fixtures to full-bleed mediaUrl
        if (effCutoutUrl && !effMediaUrl) {
          effMediaUrl = effCutoutUrl;
        }
        effCutoutUrl = null;
        if (effVideoUrl && usedShortAssetKeys.hasCrossScene(extractAssetDedupKey(effVideoUrl), scene.id)) effVideoUrl = null;
        if (effMediaUrl && usedShortAssetKeys.hasCrossScene(extractAssetDedupKey(effMediaUrl), scene.id)) effMediaUrl = null;
        if (effMediaUrl && isDuplicateShortDhash(scene.dhash_hex, scene.id)) effMediaUrl = null;
      }
      if (prevSlice) {
        const sameVideo = Boolean(
          effVideoUrl && prevSlice.videoUrl && extractAssetDedupKey(effVideoUrl) === extractAssetDedupKey(prevSlice.videoUrl),
        );
        const sameMedia = Boolean(
          effMediaUrl && prevSlice.mediaUrl && extractAssetDedupKey(effMediaUrl) === extractAssetDedupKey(prevSlice.mediaUrl),
        );
        const sameCutout = Boolean(
          effCutoutUrl && prevSlice.cutoutUrl && extractAssetDedupKey(effCutoutUrl) === extractAssetDedupKey(prevSlice.cutoutUrl),
        );
        const cutoutMatchesPrevMedia = Boolean(
          effCutoutUrl && (prevSlice.mediaUrl || prevSlice.videoUrl) &&
            (extractAssetDedupKey(effCutoutUrl) === extractAssetDedupKey(prevSlice.mediaUrl) ||
              extractAssetDedupKey(effCutoutUrl) === extractAssetDedupKey(prevSlice.videoUrl)),
        );
        if (sameVideo) effVideoUrl = null;
        if (sameMedia) effMediaUrl = null;
        if (sameCutout || cutoutMatchesPrevMedia) effCutoutUrl = null;

        // Only allow non-adjacent episode pool fallback on long-form YouTube (NEVER on Shorts!)
        if (!isStrictZeroReuse && !effCutoutUrl && !effMediaUrl && !effVideoUrl) {
          const pooled = pickNonAdjacentFallbackAsset(prevSlice, sceneIdx + bi + 1);
          if (pooled) {
            effCutoutUrl = pooled.cutoutUrl;
            effMediaUrl = pooled.mediaUrl;
          }
        }
      }

      if (stageKind === "broll_video" && !effVideoUrl) {
        stageKind = isStrictZeroReuse
          ? (detectedPercent ? "gauge_barrier" : effMediaUrl ? "cutout_prop" : boardValid ? "investigation_board" : "cutout_prop")
          : (detectedPercent ? "data_hud" : effCutoutUrl || effMediaUrl ? "cutout_prop" : boardValid ? "investigation_board" : "cutout_prop");
        if (isStrictZeroReuse && stageKind === "gauge_barrier" && detectedPercent && (!derivedMotionSpec || derivedMotionSpec.stage_type !== "gauge_barrier")) {
          derivedMotionSpec = {
            stage_type: "gauge_barrier",
            initial_pct: detectedPercent.value,
            final_pct: detectedPercent.value,
            carry_transition: "dive_push",
            pacing_class: "standard",
          };
        }
      } else if (stageKind === "cutout_prop" && !effCutoutUrl && !effMediaUrl) {
        stageKind = effVideoUrl
          ? "broll_video"
          : isStrictZeroReuse
            ? (detectedPercent ? "gauge_barrier" : boardValid ? "investigation_board" : "cutout_prop")
            : (detectedPercent ? "data_hud" : boardValid ? "investigation_board" : "cutout_prop");
        if (isStrictZeroReuse && stageKind === "gauge_barrier" && detectedPercent && (!derivedMotionSpec || derivedMotionSpec.stage_type !== "gauge_barrier")) {
          derivedMotionSpec = {
            stage_type: "gauge_barrier",
            initial_pct: detectedPercent.value,
            final_pct: detectedPercent.value,
            carry_transition: "dive_push",
            pacing_class: "standard",
          };
        }
      }

      // Never leave a numberless beat routed to data_hud
      if (stageKind === "data_hud" && !hasNumericStatCue(scene)) {
        stageKind = effCutoutUrl || effMediaUrl ? "cutout_prop" : effVideoUrl ? "broll_video" : "cutout_prop";
      }

      // Anti-repetition lock: same stage template NEVER repeats more than twice consecutively
      const len = slices.length;
      if (!isQuestionOutroBeat && len >= 2 && slices[len - 1].stageKind === stageKind && slices[len - 2].stageKind === stageKind) {
        const rotationPool: CollageStageKind[] = isStrictZeroReuse
          ? ["cutout_prop", "broll_video", "gauge_barrier", "hero_kinetic"]
          : antiRepeatRotation;
        const candidates = rotationPool.filter((cand) => {
          if (cand === stageKind) return false;
          if (cand === "broll_video" && !effVideoUrl) return false;
          if (cand === "cutout_prop" && !effCutoutUrl && !effMediaUrl) return false;
          if (cand === "data_hud" && (isStrictZeroReuse || !hasNumericStatCue(scene))) return false;
          if (cand === "gauge_barrier" && !detectedPercent) return false;
          if (cand === "hero_kinetic" && displayFull.split(/\s+/).filter(Boolean).length > 8) return false;
          return true;
        });
        stageKind = candidates[(sceneIdx + bi) % Math.max(1, candidates.length)] ?? (boardValid ? "investigation_board" : "cutout_prop");
        if (isStrictZeroReuse && stageKind === "gauge_barrier" && detectedPercent && (!derivedMotionSpec || derivedMotionSpec.stage_type !== "gauge_barrier")) {
          derivedMotionSpec = {
            stage_type: "gauge_barrier",
            initial_pct: detectedPercent.value,
            final_pct: detectedPercent.value,
            carry_transition: "dive_push",
            pacing_class: "standard",
          };
        }
      }

      // Final guard: cap any individual archival_doc beat strictly at <= 4.5s
      if (stageKind === "archival_doc" && bEnd - bStart > maxDocFrames) {
        const docEnd = bStart + maxDocFrames;
        // ArchivalDocStage only renders its paper card + bgBlurUrl — DO NOT burn unused scene visuals
        // so the following visual beat (-tail) keeps its real image/cutout/video instead of going blank!
        archivalDocCount += 1;
        slices.push({
          id: `${scene.id}-b${bi}`,
          scene,
          sceneIndex: sceneIdx,
          beatIndex: bi,
          startFrame: bStart,
          endFrame: docEnd,
          durationFrames: Math.max(1, docEnd - bStart),
          stageKind: "archival_doc",
          transitionKind,
          shotSize,
          accent,
          stationLabel,
          highlightWords,
          stampText: bi === 0 ? stampText : null,
          cutoutUrl: null,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: null,
          mediaUrl: null,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: hasSplitClosingQuestion && bi === 0 ? splitClosing.quotePart : undefined,
          detectedPercent,
          events: bi === 0 ? scene.events : undefined,
        });
        const altStage: CollageStageKind =
          effVideoUrl && !effCutoutUrl && !effMediaUrl
            ? "broll_video"
            : effCutoutUrl || effMediaUrl
              ? "cutout_prop"
              : effVideoUrl
                ? "broll_video"
                : "cutout_prop";
        const tailShot = resolveNextShotSize(undefined, shotSize, slices.length);
        const tailTrans = resolveCollageTransition(scene, slices.length, transitionKind, {
          fps: safeFps,
          currentFrame: docEnd,
          lastHeavyFrame,
        });
        if (tailTrans !== "cut") lastHeavyFrame = docEnd;
        lastShotSize = tailShot;
        lastTransition = tailTrans;
        const tailFallback = pickNonAdjacentFallbackAsset(slices[slices.length - 1], sceneIdx + bi + 2);
        const tailCutout = effCutoutUrl ?? (isStrictZeroReuse ? null : (tailFallback?.cutoutUrl ?? null));
        const tailMedia = effMediaUrl ?? (isStrictZeroReuse ? null : (tailFallback?.mediaUrl ?? null));
        const tailVideo = altStage === "broll_video" ? effVideoUrl : null;
        registerUsedShortSliceKeys({ videoUrl: tailVideo, cutoutUrl: tailCutout, mediaUrl: tailMedia }, scene.id);
        slices.push({
          id: `${scene.id}-b${bi}-tail`,
          scene,
          sceneIndex: sceneIdx,
          beatIndex: bi,
          startFrame: docEnd,
          endFrame: bEnd,
          durationFrames: Math.max(1, bEnd - docEnd),
          stageKind: altStage,
          transitionKind: tailTrans,
          shotSize: tailShot,
          accent: accent === "gold" ? "crimson" : "gold",
          stationLabel,
          highlightWords,
          stampText: splitClosing.questionPart ? (stampText || "فخ") : null,
          cutoutUrl: tailCutout,
          bgBlurUrl: tailFallback?.bgBlurUrl ?? urls.bgBlurUrl,
          videoUrl: tailVideo,
          mediaUrl: tailMedia,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: splitClosing.questionPart ?? undefined,
          isClosingQuestion: Boolean(splitClosing.questionPart),
          detectedPercent,
        });
        continue;
      }

      if (stageKind === "archival_doc") {
        archivalDocCount += 1;
      }
      // Don't burn unused scene visuals on archival_doc slices so subsequent beats (e.g. closing question) keep real media!
      const emittedVideoUrl = stageKind === "archival_doc" ? null : effVideoUrl;
      const emittedCutoutUrl = isStrictZeroReuse || stageKind === "archival_doc" ? null : effCutoutUrl;
      const emittedMediaUrl = stageKind === "archival_doc" ? null : effMediaUrl;
      if (isStrictZeroReuse && emittedMediaUrl && scene.dhash_hex) {
        usedShortDhashOwners.push({ hex: scene.dhash_hex, sceneId: scene.id });
      }
      registerUsedShortSliceKeys({ videoUrl: emittedVideoUrl, cutoutUrl: emittedCutoutUrl, mediaUrl: emittedMediaUrl }, scene.id);
      const effectiveSliceScene =
        derivedComparisonData !== scene.comparisonData || derivedMotionSpec !== scene.motion_spec
          ? {
              ...scene,
              ...(derivedComparisonData ? { comparisonData: derivedComparisonData } : {}),
              ...(derivedMotionSpec ? { motion_spec: derivedMotionSpec } : {}),
            }
          : scene;
      slices.push({
        id: `${scene.id}-b${bi}`,
        scene: effectiveSliceScene,
        sceneIndex: sceneIdx,
        beatIndex: bi,
        startFrame: bStart,
        endFrame: Math.max(bStart + 1, bEnd),
        durationFrames: Math.max(1, bEnd - bStart),
        stageKind,
        transitionKind,
        shotSize,
        accent: isQuestionOutroBeat ? (accent === "gold" ? "crimson" : "gold") : accent,
        stationLabel,
        highlightWords,
        // ZERO corner stamps (`فخ`, `حقيقة`, `تحذير`, `طبقها اليوم`, `سؤال لك`, `وهم`) on vertical Shorts!
        stampText: isStrictZeroReuse ? null : (isQuestionOutroBeat ? (stampText || "فخ") : bi === 0 ? stampText : null),
        cutoutUrl: emittedCutoutUrl,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: emittedVideoUrl,
        mediaUrl: emittedMediaUrl,
        activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
        motionSpec: derivedMotionSpec,
        overrideDisplayText:
          hasSplitClosingQuestion
            ? bi === 0
              ? splitClosing.quotePart
              : isQuestionOutroBeat
                ? splitClosing.questionPart ?? undefined
                : undefined
            : undefined,
        isClosingQuestion: isQuestionOutroBeat,
        detectedPercent,
        events: bi === 0 ? scene.events : undefined,
        clipMaxSec: stageKind === "broll_video" ? MAX_BROLL_CLIP_SEC : undefined,
      });
    }
  });

  // Enforce strict contiguous coverage from frame 0 to durationInFrames with ZERO uncovered gaps!
  const contiguous = normalizeContiguousCollageTimeline(slices, durationInFrames);

  // Guarantee ZERO visual slices (including split `-tail`, `bi > 0`, and closing question beats)
  // ever fall back to a bare red target/`!` icon card when verified scene media exists!
  const framingCycle: ReadonlyArray<"zoom_crop" | "pan_left" | "pan_right"> = [
    "zoom_crop",
    "pan_left",
    "pan_right",
  ];
  const withRealVisualFallback = contiguous.map((sl, idx) => {
    if (sl.stageKind === "archival_doc" || sl.stageKind === "checklist_beat" || sl.stageKind === "blender_hero") {
      return sl;
    }
    if (sl.cutoutUrl || sl.mediaUrl || sl.videoUrl) {
      return sl;
    }
    const ownUrls = resolveSceneMediaUrls(sl.scene);
    const prevSlice = idx > 0 ? contiguous[idx - 1] : null;
    const prevActiveKeys = new Set(
      prevSlice
        ? [
            extractAssetDedupKey(prevSlice.cutoutUrl),
            extractAssetDedupKey(prevSlice.mediaUrl),
            extractAssetDedupKey(prevSlice.videoUrl),
            extractAssetDedupKey(prevSlice.fallbackAssetUrl),
          ].filter(Boolean)
        : [],
    );
    let chosenUrl: string | null = null;
    let chosenBlur: string | null = sl.bgBlurUrl;
    const ownCandidate = ownUrls.mediaUrl || ownUrls.cutoutUrl || ownUrls.bgBlurUrl;
    if (ownCandidate && !prevActiveKeys.has(extractAssetDedupKey(ownCandidate))) {
      chosenUrl = ownCandidate;
      chosenBlur = chosenBlur || ownUrls.bgBlurUrl;
    }
    if (!chosenUrl && verifiedSceneMediaPool.length > 0 && !isStrictZeroReuse) {
      for (let off = 0; off < verifiedSceneMediaPool.length; off += 1) {
        const cand = verifiedSceneMediaPool[(idx + off) % verifiedSceneMediaPool.length];
        if (!prevActiveKeys.has(cand.dedupKey)) {
          chosenUrl = cand.url;
          chosenBlur = chosenBlur || cand.bgBlurUrl;
          break;
        }
      }
      if (!chosenUrl) {
        const fallback = ownCandidate
          ? { url: ownCandidate, bgBlurUrl: ownUrls.bgBlurUrl }
          : verifiedSceneMediaPool[idx % verifiedSceneMediaPool.length];
        chosenUrl = fallback.url;
        chosenBlur = chosenBlur || fallback.bgBlurUrl;
      }
    } else if (
      !chosenUrl &&
      ownCandidate &&
      !(isStrictZeroReuse && usedShortAssetKeys.hasCrossScene(extractAssetDedupKey(ownCandidate), sl.scene.id)) &&
      !(isStrictZeroReuse && isDuplicateShortDhash(sl.scene.dhash_hex, sl.scene.id))
    ) {
      chosenUrl = ownCandidate;
      chosenBlur = chosenBlur || ownUrls.bgBlurUrl;
    }
    if (!chosenUrl) {
      return sl;
    }
    return {
      ...sl,
      fallbackAssetUrl: chosenUrl,
      fallbackFraming: framingCycle[idx % framingCycle.length],
      bgBlurUrl: chosenBlur,
    };
  });

  // Attach normalized saliency focal point (focalX, focalY) in [0.25..0.75],
  // editorial_scene_full flag, and enforce MAX_HAND_CIRCLES_PER_SHORT = 2 (min 10s apart).
  let handCirclesUsed = 0;
  let lastHandCircleFrame = -999999;
  const usedBadgePercents = new Set<number>();
  const minCircleGapFrames = Math.round(MIN_HAND_CIRCLE_GAP_SEC * safeFps);
  const clampFocal = (val: unknown, fallback: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    const norm = n > 1.0 ? n / 100.0 : n;
    return Math.max(0.25, Math.min(0.75, norm));
  };
  const enrichedWithGuards = withRealVisualFallback.map((sl, idx) => {
    const sc = sl.scene;
    const vm = String(sc.collage_visual_mode || sc.visual_mode || "").trim().toLowerCase();
    // On vertical Shorts, EVERY image beat renders full-bleed `editorial_scene_full` (ZERO void cutouts!)
    const isEdFull =
      isStrictZeroReuse ||
      vm === "editorial_scene_full" ||
      (vm === "editorial_scene" && !sl.cutoutUrl);
    const fx = clampFocal(sc.focal_x ?? sc.focalPoint?.x ?? sc.focal_point?.x, 0.5);
    const fy = clampFocal(sc.focal_y ?? sc.focalPoint?.y ?? sc.focal_point?.y, 0.45);
    const wantsCircle =
      !isStrictZeroReuse &&
      sl.stageKind === "cutout_prop" &&
      Boolean(sl.cutoutUrl || sl.mediaUrl || sl.fallbackAssetUrl) &&
      (sc.allow_hand_circle === true ||
        (sc.allow_hand_circle !== false &&
          (idx === 0 || String(sc.emotion || "").toLowerCase() === "twist" || Boolean(sl.stampText))));
    const gapOk = sl.startFrame - lastHandCircleFrame >= minCircleGapFrames;
    const capOk = !isStrictZeroReuse || handCirclesUsed < MAX_HAND_CIRCLES_PER_SHORT;
    const allowHandCircle = Boolean(wantsCircle && gapOk && capOk);
    if (allowHandCircle) {
      handCirclesUsed += 1;
      lastHandCircleFrame = sl.startFrame;
    }

    // Deduplicate numeric percentage badges across scenes so the SAME stat NEVER repeats!
    let dedupedPct = sl.detectedPercent ?? null;
    if (dedupedPct && isStrictZeroReuse) {
      const roundedPct = Math.round(dedupedPct.value);
      if (usedBadgePercents.has(roundedPct) || sl.stageKind === "gauge_barrier") {
        dedupedPct = null;
      } else {
        usedBadgePercents.add(roundedPct);
      }
    }

    const carryTransition =
      sc.motion_spec?.carry_transition ??
      (sl.transitionKind === "whip_pan"
        ? "whip_rtl"
        : sl.transitionKind === "zoom_punch"
          ? "dive_push"
          : sl.stageKind === "split_wipe"
            ? "tear_apart"
            : sl.stageKind === "archival_doc"
              ? "paper_peel"
              : "cut_on_motion");

    return {
      ...sl,
      stampText: isStrictZeroReuse ? null : sl.stampText,
      cutoutUrl: isStrictZeroReuse ? null : sl.cutoutUrl,
      detectedPercent: dedupedPct,
      focalX: fx,
      focalY: fy,
      allowHandCircle,
      isEditorialSceneFull: isEdFull,
      depth3d:
        sc.depth_3d &&
        sc.depth_3d.ready === true &&
        sc.depth_3d.fg_url &&
        sc.depth_3d.bg_inpaint_url
          ? sc.depth_3d
          : undefined,
      blender3d:
        sc.blender_3d &&
        sc.blender_3d.ready === true &&
        sc.blender_3d.video_url
          ? sc.blender_3d
          : undefined,
      motionSpec: sl.motionSpec ?? sc.motion_spec,
      carryTransition,
      entryMomentum: sc.entry_momentum,
      exitMomentum: sc.exit_momentum,
      wordImpulses: sc.word_impulses,
      textBehindSubject: sc.text_behind_subject,
      evidenceHighlighter: sc.evidence_highlighter,
    };
  });

  // Ensure consecutive `vector_prism` runs NEVER exit before spotlighting the final displayed card (e.g. `03` of 3!)
  const sweepAligned = (() => {
    const out = enrichedWithGuards.slice();
    let ri = 0;
    while (ri < out.length) {
      if (out[ri].stageKind !== "vector_prism") {
        ri += 1;
        continue;
      }
      let rj = ri;
      while (rj < out.length && out[rj].stageKind === "vector_prism") {
        rj += 1;
      }
      const lastSlice = out[rj - 1];
      const nodesLen = Array.isArray(lastSlice.motionSpec?.nodes)
        ? Math.min(4, lastSlice.motionSpec!.nodes!.length)
        : 0;
      const lastAct = lastSlice.motionSpec?.active_index;
      if (nodesLen >= 2 && typeof lastAct === "number" && lastAct < nodesLen - 1) {
        out[rj - 1] = {
          ...lastSlice,
          motionSpec: {
            ...lastSlice.motionSpec!,
            active_index_end: nodesLen - 1,
          },
        };
      }
      ri = rj;
    }
    return out;
  })();

  // Always re-index Short station labels sequentially (1, 2, 3...) and carry forward the last valid label
  if (options.isVertical) {
    return reindexShortStationLabels(sweepAligned);
  }
  let carryStation = "المحطة 1: الفخ";
  return sweepAligned.map((sl) => {
    const clean = String(sl.stationLabel || "").trim();
    if (clean) {
      carryStation = clean;
      return sl;
    }
    return { ...sl, stationLabel: carryStation };
  });
}

export function shouldUseDarkPaperCollage(scenes: ReadonlyArray<VideoSceneSpec>): boolean {
  if (!Array.isArray(scenes) || scenes.length === 0) return false;
  return true;
}
