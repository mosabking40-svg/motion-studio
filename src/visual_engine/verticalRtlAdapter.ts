import {
  SPATIAL_BALANCE_ROTATION,
  enforceSpatialBalanceSlot,
} from "./choreography";
import type { EmotionTone } from "./atmosphere";
import { TEMPLATE_BY_ID, TEMPLATE_REGISTRY, isValidTemplateId } from "./registry";
import {
  ARABIC_STAMP_TRANSLATIONS,
  containsArabicScript,
  formatRtlStatText,
  localizeEditorialStamp,
  seededUnit,
} from "./tokens";
import type {
  AllArchetypeId,
  ChannelVisualDNA,
  TemplateDefinition,
  TemplateLayoutSlot,
  TextDirection,
  ViewportMode,
  VisualSceneComparison,
  VisualScenePayload,
  VisualTimelineEntry,
} from "./types";

/**
 * Safe-area insets tailored for 9:16 vertical Shorts / TikTok / Reels (1080x1920),
 * clearing top channel/progress headers, bottom captions & descriptions, and the
 * left-hand vertical action rail while maintaining >= 30% breathing whitespace (#30).
 */
export const VERTICAL_SAFE_ZONES_9X16 = {
  width: 1080,
  height: 1920,
  top: 150,
  bottom: 290,
  left: 110,
  right: 56,
  contentWidth: 1080 - 110 - 56,
  contentHeight: 1920 - 150 - 290,
  minWhitespaceRatio: 0.32,
  maxCardWidth: Math.round((1080 - 110 - 56) * 0.92),
  maxCardHeight: Math.round((1920 - 150 - 290) * 0.72),
  captionReserveBottom: 490,
} as const;

export interface RtlAnchorPoint {
  xPct: number;
  yPct: number;
  xPx: number;
  yPx: number;
}

export interface RtlVisualAnchors {
  direction: "rtl";
  readingFlow: "right-to-left";
  textAlign: "right";
  startEdge: "right";
  endEdge: "left";
  rowDirection: "row-reverse";
  safeZone: typeof VERTICAL_SAFE_ZONES_9X16;
  fPattern: {
    topOrigin: RtlAnchorPoint;
    topHorizon: RtlAnchorPoint;
    midScan: RtlAnchorPoint;
    lowerSpine: RtlAnchorPoint;
  };
  zPattern: {
    topStart: RtlAnchorPoint;
    topEnd: RtlAnchorPoint;
    bottomStart: RtlAnchorPoint;
    bottomEnd: RtlAnchorPoint;
  };
  focalAnchor: RtlAnchorPoint;
  gazeCueing: {
    direction: "right-to-left";
    copyColumnSide: "right";
    mediaColumnSide: "left";
    mirrorPortraitTowardCopy: true;
  };
  peripheralMotionPriming: {
    entryEdge: "right";
    exitEdge: "left";
    slideSign: 1;
  };
  verticalSlotRotation: readonly TemplateLayoutSlot[];
}

const toRtlPoint = (xPct: number, yPct: number): RtlAnchorPoint => {
  const { left, top, contentWidth, contentHeight } = VERTICAL_SAFE_ZONES_9X16;
  return {
    xPct,
    yPct,
    xPx: Math.round(left + xPct * contentWidth),
    yPx: Math.round(top + yPct * contentHeight),
  };
};

/**
 * Returns mirrored RTL F-Pattern & Z-Pattern fixation coordinates (#2),
 * Gaze Cueing direction (#3), and Peripheral Motion Priming entry edge (#4)
 * calibrated for natural Arabic right-to-left reading on a 1080x1920 vertical canvas.
 */
export const getRtlVisualAnchors = (): RtlVisualAnchors => ({
  direction: "rtl",
  readingFlow: "right-to-left",
  textAlign: "right",
  startEdge: "right",
  endEdge: "left",
  rowDirection: "row-reverse",
  safeZone: VERTICAL_SAFE_ZONES_9X16,
  fPattern: {
    topOrigin: toRtlPoint(0.86, 0.14),
    topHorizon: toRtlPoint(0.14, 0.14),
    midScan: toRtlPoint(0.86, 0.44),
    lowerSpine: toRtlPoint(0.86, 0.68),
  },
  zPattern: {
    topStart: toRtlPoint(0.86, 0.16),
    topEnd: toRtlPoint(0.14, 0.16),
    bottomStart: toRtlPoint(0.86, 0.72),
    bottomEnd: toRtlPoint(0.14, 0.72),
  },
  focalAnchor: toRtlPoint(0.5, 0.45),
  gazeCueing: {
    direction: "right-to-left",
    copyColumnSide: "right",
    mediaColumnSide: "left",
    mirrorPortraitTowardCopy: true,
  },
  peripheralMotionPriming: {
    entryEdge: "right",
    exitEdge: "left",
    slideSign: 1,
  },
  verticalSlotRotation: SPATIAL_BALANCE_ROTATION,
});

export { ARABIC_STAMP_TRANSLATIONS };

/**
 * Translates English archival stamp/badge defaults cleanly into editorial Arabic
 * when `direction === "rtl"`.
 */
export const translateStampToArabic = (
  label: string,
  direction: TextDirection = "rtl",
): string => localizeEditorialStamp(label, direction);

export interface TrackAEnrichableScene {
  id: string;
  archetype?: string;
  type?: string;
  template?: string;
  displayText: string;
  spokenText?: string;
  emotion?: string;
  secondaryText?: string;
  steps?: string[];
  highlightWords?: string[];
  estimatedDurationSec?: number;
  bookTitle?: string;
  bookSubtitle?: string;
  authorName?: string;
  authorRole?: string;
  quoteText?: string;
  highlightPhrase?: string;
  hookHeadline?: string;
  hookKeyword?: string;
  stampText?: string;
  dossierTag?: string;
  fieldNoteLabel?: string;
  fieldNoteAction?: string;
  strikeWord?: string;
  mediaPath?: string | null;
  bookCoverPath?: string | null;
  focalPoint?: { x: number; y: number } | null;
  focal_point?: { x: number; y: number } | null;
  comparisonData?: {
    sideALabel: string;
    sideAText?: string;
    sideBLabel: string;
    sideBText?: string;
    sideAVerdict?: "positive" | "negative";
    sideBVerdict?: "positive" | "negative";
    positiveSide?: "A" | "B" | "top" | "bottom" | "left" | "right";
    top_verdict?: "positive" | "negative";
    bottom_verdict?: "positive" | "negative";
    left_verdict?: "positive" | "negative";
    right_verdict?: "positive" | "negative";
    positive_side?: "A" | "B" | "top" | "bottom" | "left" | "right";
  };
  statData?: {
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
  };
  kineticAccent?: {
    type: "counter" | "timeline" | "badge";
    from?: number;
    to?: number;
    prefix?: string;
    suffix?: string;
    label?: string;
    ticks?: string[];
  };
  dossier_items?: string[];
  margin_note?: string;
  chapterTitle?: string;
  chapterNumber?: number;
  isChapterStart?: boolean;
  template_id?: string;
  visual_payload?: Partial<VisualScenePayload>;
  emotion_tone?: EmotionTone;
  is_story_moment?: boolean;
  is_breather?: boolean;
  show_light_leak?: boolean;
  emphasis_keyword?: string;
  editorial_callout?: string;
  use_retention_engine?: boolean;
}

export interface SceneTimingHint {
  sceneId: string;
  startMs?: number;
  endMs?: number;
  startFrame?: number;
  endFrame?: number;
  durationFrames?: number;
}

export interface ArabicRetentionConfig {
  direction?: TextDirection;
  viewportMode?: ViewportMode;
  dna?: ChannelVisualDNA;
  fps?: number;
  hookWindowSec?: number;
  maxHookBeatSec?: number;
  maxListItems?: number;
  maxCardWords?: number;
  antiRepeatWindow?: number;
  patternInterruptCadence?: number;
  breatherCadence?: number;
  allowSceneSplits?: boolean;
  preserveSceneCount?: boolean;
  forceReassignTemplates?: boolean;
  slug?: string;
  bookTitle?: string;
  authorName?: string;
  sceneTimings?: readonly SceneTimingHint[];
}

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

const stripArabicDiacritics = (text: string): string =>
  String(text || "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/\s+/g, " ")
    .trim();

const ARABIC_STOP_WORDS = new Set(
  [
    "في",
    "من",
    "على",
    "إلى",
    "الى",
    "عن",
    "أن",
    "ان",
    "إن",
    "ما",
    "لا",
    "لم",
    "لن",
    "أو",
    "او",
    "ثم",
    "لكن",
    "و",
    "هذا",
    "هذه",
    "التي",
    "الذي",
    "عندما",
    "لماذا",
    "كيف",
    "هو",
    "هي",
    "مع",
    "بين",
    "كل",
  ].map(stripArabicDiacritics),
);

const countWords = (text: string | undefined): number => {
  const clean = stripArabicDiacritics(text || "");
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
};

/**
 * Validates strict Track-A numbered card list item count: ONLY 2 or 3 items allowed.
 */
export const validateTrackAListCount = (
  items: readonly string[] | undefined | null,
): boolean => {
  if (!Array.isArray(items)) return false;
  const nonEmpty = items.map((s) => String(s || "").trim()).filter(Boolean);
  return nonEmpty.length === 2 || nonEmpty.length === 3;
};

/**
 * Deterministic Arabic sentence-boundary slicer:
 * Splits ONLY on complete sentence/semantic punctuation boundaries (.,!؟؛—،)
 * and prevents stranding a single orphaned/truncated word (< 2 words) across scenes.
 */
export const sliceArabicSentencesSafe = (
  text: string,
  maxWordsPerChunk = 12,
  maxChunks = 4,
): string[] => {
  const clean = stripArabicDiacritics(text);
  if (!clean) return [];
  const clauses = clean
    .split(/(?<=[.,!؟؛—،\n])/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const chunks: string[] = [];
  for (const clause of clauses) {
    const cWords = clause.split(/\s+/).filter(Boolean);
    if (cWords.length === 0) continue;
    if (chunks.length === 0) {
      chunks.push(clause);
      continue;
    }
    const prevWords = chunks[chunks.length - 1].split(/\s+/).filter(Boolean);
    if (cWords.length < 3 || prevWords.length < 3) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${clause}`.trim();
    } else if (
      prevWords.length + cWords.length <= maxWordsPerChunk &&
      !/[.!؟]$/.test(chunks[chunks.length - 1])
    ) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${clause}`.trim();
    } else if (chunks.length < maxChunks) {
      chunks.push(clause);
    } else {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${clause}`.trim();
    }
  }

  return chunks.slice(0, maxChunks);
};

/**
 * Splits dense Arabic copy along complete punctuation/sentence boundaries into compact
 * chunks satisfying #25 Visual Density Guard, sentence boundary locks, and list caps.
 */
export const splitDenseArabicText = (
  text: string,
  maxWordsPerChunk = 12,
  maxChunks = 4,
): string[] => {
  const safeChunks = sliceArabicSentencesSafe(text, maxWordsPerChunk, maxChunks);
  if (safeChunks.length > 0) return safeChunks;
  const clean = stripArabicDiacritics(text);
  return clean ? [clean] : [];
};

const POSITIVE_COMPARISON_CUES = [
  "الخبير", "خبير", "الصحيح", "الحقيقة", "حقيقة", "الواقع", "الوعي", "يعرف عيوب",
  "يعترف بحدود", "يعرف حدود", "موثق", "صائب", "دقيق", "النضج", "اتزان", "بصيرة",
];
const NEGATIVE_COMPARISON_CUES = [
  "الجاهل", "جاهل", "المبتدئ", "الوهم", "وهم", "ثقة عمياء", "ثقه عمياء", "زائفة",
  "الخطأ", "خطأ", "خرافة", "خرافه", "سذاجة", "غرور", "جهل", "اندفاع", "فخ",
];

const scoreComparisonSideText = (text: string): number => {
  const norm = stripArabicDiacritics(text).replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  let s = 0;
  for (const c of POSITIVE_COMPARISON_CUES) {
    if (norm.includes(c.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي"))) s += 1;
  }
  for (const c of NEGATIVE_COMPARISON_CUES) {
    if (norm.includes(c.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي"))) s -= 1;
  }
  return s;
};

const toConciseArabicHeadline = (
  primary: string | undefined,
  fallback: string | undefined,
  maxWords = 7,
): string => {
  const cleanPrimary = stripArabicDiacritics(primary || "");
  const cleanFallback = stripArabicDiacritics(fallback || "");
  const source = cleanPrimary || cleanFallback;
  if (!source) return "";

  const firstLine = source.split(/\r?\n/)[0]?.trim() || source;
  const words = firstLine.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return firstLine;
  }

  const clauses = firstLine
    .split(/[:—–،؛.!؟]+|\s+(?=(?:فإن|فان|لأن|لان|حيث|لكن|بينما|عندما)\s+)/)
    .map((c) => c.replace(/^[\s:—–،؛.]+|[\s:—–،؛.]+$/g, "").trim())
    .filter(Boolean);
  for (const cl of clauses) {
    const cw = cl.split(/\s+/).filter(Boolean);
    if (cw.length >= 2 && cw.length <= maxWords) {
      return cl;
    }
  }

  const trailingDangling = new Set(["في", "من", "على", "الى", "عن", "لا", "ما", "لم", "لن", "هذا", "هذه", "يبدو"]);
  const trimmed = words.slice(0, maxWords);
  while (trimmed.length > 2 && trailingDangling.has((trimmed[trimmed.length - 1] || "").replace(/[.,،؛:!؟]/g, ""))) {
    trimmed.pop();
  }
  return trimmed.join(" ");
};

const extractArabicEmphasisKeyword = (scene: TrackAEnrichableScene): string => {
  if (scene.emphasis_keyword && scene.emphasis_keyword.trim()) {
    return stripArabicDiacritics(scene.emphasis_keyword);
  }
  if (scene.hookKeyword && scene.hookKeyword.trim()) {
    return stripArabicDiacritics(scene.hookKeyword);
  }
  if (scene.highlightPhrase && scene.highlightPhrase.trim()) {
    const words = stripArabicDiacritics(scene.highlightPhrase).split(/\s+/);
    return words.slice(0, 2).join(" ");
  }
  if (scene.strikeWord && scene.strikeWord.trim()) {
    return stripArabicDiacritics(scene.strikeWord);
  }
  if (Array.isArray(scene.highlightWords) && scene.highlightWords.length > 0) {
    const firstClean = stripArabicDiacritics(scene.highlightWords[0]).replace(
      /[.,،؛:!؟]/g,
      "",
    );
    if (firstClean) return firstClean;
  }
  const headlineWords = stripArabicDiacritics(
    scene.hookHeadline || scene.secondaryText || scene.displayText,
  )
    .replace(/[.,،؛:!؟]/g, "")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ARABIC_STOP_WORDS.has(w));
  return headlineWords[headlineWords.length - 1] || headlineWords[0] || "الأثر";
};

const extractNumericStatValue = (
  scene: TrackAEnrichableScene,
  combinedText: string,
  direction: TextDirection = "rtl",
): string | undefined => {
  if (scene.visual_payload?.statValue) {
    return formatRtlStatText(scene.visual_payload.statValue, direction);
  }
  const statTo = (scene.statData as { to?: number | string; target?: number | string } | undefined)?.to ??
    (scene.statData as { to?: number | string; target?: number | string } | undefined)?.target;
  if (scene.statData?.value !== undefined || statTo !== undefined) {
    const resolvedNum = scene.statData?.value ?? statTo;
    const prefix = scene.statData?.prefix || "";
    const suffix = scene.statData?.suffix || "";
    return formatRtlStatText(`${prefix}${resolvedNum}${suffix}`, direction);
  }
  if (Array.isArray(scene.statData?.timelineTicks) && scene.statData.timelineTicks.length > 0) {
    const tickNums = scene.statData.timelineTicks.join(" ").match(/\b\d{1,5}(?:\.\d+)?\b/g);
    if (tickNums && tickNums.length > 0) {
      return formatRtlStatText(tickNums[tickNums.length - 1], direction);
    }
  }
  if (scene.kineticAccent?.type === "counter" && scene.kineticAccent.to !== undefined) {
    const prefix = scene.kineticAccent.prefix || "";
    const suffix = scene.kineticAccent.suffix || "";
    return formatRtlStatText(`${prefix}${scene.kineticAccent.to}${suffix}`, direction);
  }
  const pctMatch = combinedText.match(/(\d+(?:\.\d+)?)\s*(?:%|٪|بالمئة|في المئة)/);
  if (pctMatch) {
    return `${pctMatch[1]}%`;
  }
  const arUnitMatch = combinedText.match(
    /(\d+(?:\.\d+)?)\s*(ثانية|ثوان|ثواني|دقيقة|دقائق|ساعة|ساعات|يوم|أيام|ايام|أسبوع|أسابيع|شهر|أشهر|سنة|سنوات|عام|مرات|مرة|أخطاء|علامات|خطوات)/,
  );
  if (arUnitMatch) {
    return formatRtlStatText(`${arUnitMatch[1]} ${arUnitMatch[2]}`, direction);
  }
  const ratioMatch = combinedText.match(/(\d+)\s*(?:من كل|من أصل)\s*(\d+)/);
  if (ratioMatch) {
    return `${ratioMatch[1]}/${ratioMatch[2]}`;
  }
  const allNums = combinedText.match(/\b(\d{1,4})\b/g);
  if (allNums && allNums.length > 0) {
    const isChronoStat =
      scene.template === "stat_timeline" ||
      scene.archetype === "stat_timeline" ||
      Boolean(scene.statData?.isYear) ||
      /سنة|عام|تاريخ/.test(combinedText);
    if (isChronoStat) {
      return allNums[allNums.length - 1];
    }
    const nonYear = allNums.find((n) => !/^(?:1[5-9]|20)\d{2}$/.test(n));
    if (nonYear) return nonYear;
  }
  return undefined;
};

const normalizeComparisonKey = (val?: string | null): string =>
  stripArabicDiacritics(val || "")
    .replace(/[\u060C\u061B\u061F.,!?;:()[\]"'«»—–-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const STAT_NUMERIC_ONLY_ARCHETYPES = new Set<AllArchetypeId>([
  "OdometerShockStat",
  "KeyStatMonolith",
  "ProbabilityGaugeDial",
  "IsotypeHumanStatGrid",
  "ProportionalGapShock",
  "VisualAnchorContrast",
]);

const hasRealNumericStat = (scene: TrackAEnrichableScene): boolean => {
  const combinedText = `${scene.displayText || ""} ${scene.secondaryText || ""} ${scene.quoteText || ""}`;
  return Boolean(
    scene.visual_payload?.statValue?.trim() ||
      scene.statData?.value !== undefined ||
      (scene.kineticAccent?.type === "counter" && scene.kineticAccent.to !== undefined) ||
      extractNumericStatValue(scene, combinedText, "rtl"),
  );
};

const extractDistinctComparisonParts = (
  scene: TrackAEnrichableScene,
  maxItems = 4,
  direction: TextDirection = "rtl",
): VisualSceneComparison | null => {
  const badge = direction === "rtl" ? "مقابل" : "VS";
  const existing = scene.visual_payload?.comparison;
  if (existing) {
    const leftTitle = stripArabicDiacritics(existing.leftTitle || "");
    const rightTitle = stripArabicDiacritics(existing.rightTitle || "");
    const leftKey = normalizeComparisonKey(leftTitle);
    const rightKey = normalizeComparisonKey(rightTitle);
    if (leftKey && rightKey && leftKey !== rightKey) {
      return {
        ...existing,
        leftTitle,
        rightTitle,
        leftItems: (existing.leftItems || []).map((x) => stripArabicDiacritics(x)).filter(Boolean).slice(0, maxItems),
        rightItems: (existing.rightItems || []).map((x) => stripArabicDiacritics(x)).filter(Boolean).slice(0, maxItems),
        badge: existing.badge ? translateStampToArabic(existing.badge, direction) : badge,
      };
    }
    return null;
  }

  if (scene.comparisonData) {
    const cd = scene.comparisonData;
    const rawSideA = stripArabicDiacritics(cd.sideAText || cd.sideALabel || "");
    const rawSideB = stripArabicDiacritics(cd.sideBText || cd.sideBLabel || "");
    const keyA = normalizeComparisonKey(rawSideA);
    const keyB = normalizeComparisonKey(rawSideB);
    if (!keyA || !keyB || keyA === keyB) {
      return null;
    }
    const leftTitle = stripArabicDiacritics(cd.sideALabel || "") || toConciseArabicHeadline(rawSideA, rawSideA, 4);
    const rightTitle = stripArabicDiacritics(cd.sideBLabel || "") || toConciseArabicHeadline(rawSideB, rawSideB, 4);
    if (!leftTitle || !rightTitle || normalizeComparisonKey(leftTitle) === normalizeComparisonKey(rightTitle)) {
      return null;
    }
    const leftItems = splitDenseArabicText(cd.sideAText || cd.sideALabel || "", 8, maxItems);
    const rightItems = splitDenseArabicText(cd.sideBText || cd.sideBLabel || "", 8, maxItems);
    if (
      leftItems.length > 0 &&
      rightItems.length > 0 &&
      normalizeComparisonKey(leftItems[0]) === normalizeComparisonKey(rightItems[0])
    ) {
      return null;
    }
    const scoreA = scoreComparisonSideText(`${cd.sideALabel || ""} ${cd.sideAText || ""}`);
    const scoreB = scoreComparisonSideText(`${cd.sideBLabel || ""} ${cd.sideBText || ""}`);
    let leftVerdict: "positive" | "negative" = cd.sideAVerdict || cd.top_verdict || cd.left_verdict || "negative";
    let rightVerdict: "positive" | "negative" = cd.sideBVerdict || cd.bottom_verdict || cd.right_verdict || "positive";
    if (scoreA > scoreB) {
      leftVerdict = "positive";
      rightVerdict = "negative";
    } else if (scoreB > scoreA) {
      leftVerdict = "negative";
      rightVerdict = "positive";
    } else if (cd.positiveSide === "A" || cd.positive_side === "A" || cd.positive_side === "top" || cd.positive_side === "left") {
      leftVerdict = "positive";
      rightVerdict = "negative";
    } else if (cd.positiveSide === "B" || cd.positive_side === "B" || cd.positive_side === "bottom" || cd.positive_side === "right") {
      leftVerdict = "negative";
      rightVerdict = "positive";
    }
    return {
      leftTitle,
      leftItems: leftItems.length > 0 ? leftItems : [rawSideA],
      rightTitle,
      rightItems: rightItems.length > 0 ? rightItems : [rawSideB],
      badge,
      leftVerdict,
      rightVerdict,
    };
  }

  const contrastRaw = stripArabicDiacritics(
    scene.secondaryText || scene.displayText || "",
  );
  const contrastMatch = contrastRaw.match(
    /^(.{8,}?)\s+(?:بينما|بعكس|على عكس|عكس|بدلا? من|مقابل|أما)\s+(.{8,})$/,
  );
  if (contrastMatch) {
    const rawLeft = contrastMatch[1].trim();
    const rawRight = contrastMatch[2].trim();
    const leftKey = normalizeComparisonKey(rawLeft);
    const rightKey = normalizeComparisonKey(rawRight);
    const leftTitle = toConciseArabicHeadline(rawLeft, rawLeft, 4);
    const rightTitle = toConciseArabicHeadline(rawRight, rawRight, 4);
    if (
      leftKey &&
      rightKey &&
      leftKey !== rightKey &&
      normalizeComparisonKey(leftTitle) !== normalizeComparisonKey(rightTitle) &&
      countWords(rawLeft) >= 2 &&
      countWords(rawRight) >= 2
    ) {
      return {
        leftTitle,
        leftItems: [rawLeft],
        rightTitle,
        rightItems: [rawRight],
        badge,
      };
    }
  }

  return null;
};

const containsAny = (haystack: string, needles: readonly string[]): boolean => {
  for (let i = 0; i < needles.length; i += 1) {
    if (haystack.indexOf(needles[i]) !== -1) {
      return true;
    }
  }
  return false;
};

type StructuralBeatRole = "list" | "vs" | "stat" | "steps";

interface BeatIntentContext {
  sceneIndex: number;
  totalScenes: number;
  inHookWindow: boolean;
  isBreather: boolean;
  isClimax: boolean;
  isClosing: boolean;
  beatHint?: StructuralBeatRole;
}

const rankArabicArchetypes = (
  scene: TrackAEnrichableScene,
  ctx: BeatIntentContext,
): readonly AllArchetypeId[] => {
  if (ctx.isBreather) {
    return ["MinimalBreatherCanvas", "EditorialQuoteFrame", "ClosingThesisPlate"];
  }

  const rawJoined = [
    scene.hookHeadline,
    scene.secondaryText,
    scene.displayText,
    scene.quoteText,
    scene.bookTitle,
    scene.authorName,
    scene.stampText,
    scene.dossierTag,
    scene.fieldNoteLabel,
    scene.fieldNoteAction,
    scene.template,
    scene.archetype,
    scene.type,
  ]
    .filter(Boolean)
    .join(" ");
  const text = stripArabicDiacritics(rawJoined).toLowerCase();
  const tpl = String(scene.template || "").trim().toLowerCase();
  const arch = String(scene.archetype || scene.type || "").trim().toLowerCase();

  // 1. Opening hook or Mystery / Question / Shock -> Zeigarnik T101-T108
  const isMysteryOrQuestion =
    text.indexOf("؟") !== -1 ||
    text.indexOf("?") !== -1 ||
    containsAny(text, [
      "لغز",
      "سؤال",
      "صدمة",
      "خدعة",
      "حيلة",
      "سر",
      "مخفي",
      "خفي",
      "مجهول",
      "تجهل",
      "وهم",
      "فخ",
      "لماذا",
      "لا تساعد",
      "hook",
    ]) ||
    tpl === "hook" ||
    arch.indexOf("hook") !== -1;

  const hasExplicitStructure =
    Boolean(ctx.beatHint) ||
    tpl === "pause_dossier" ||
    tpl === "comparison" ||
    tpl === "stat_timeline" ||
    tpl === "practical" ||
    tpl === "book_reveal" ||
    Boolean(scene.dossier_items?.length) ||
    Boolean(scene.comparisonData) ||
    Boolean(scene.statData) ||
    Boolean(scene.steps?.length);

  if (
    ctx.sceneIndex === 0 ||
    (ctx.inHookWindow && isMysteryOrQuestion && !hasExplicitStructure)
  ) {
    return [
      "OpenLoopUnsolvedHook",
      "RedactedBarReveal",
      "IncompleteThreeSlotList",
      "LossAversionWarningPlate",
      "SilhouetteToRevealStage",
      "DossierHeroTitle",
      "CaseNumberIntroSlate",
    ];
  }

  // 2. Comparison / Myth vs Reality / Contrast -> ONLY when two distinct contrasting sides exist
  const hasDistinctComp = Boolean(extractDistinctComparisonParts(scene, 4, "rtl"));
  if (hasDistinctComp) {
    return [
      "MythVsRealitySplitWipe",
      "SymmetricSplitDuel",
      "TwoColumnEvidenceMatrix",
      "VisualAnchorContrast",
      "SideBySidePortraitPair",
      "ProportionalGapShock",
    ];
  }

  // 3. Human Statistics / Percentage / Ratio -> ONLY when a genuine numeric stat exists
  const extractedStat = extractNumericStatValue(scene, rawJoined, "rtl");
  const hasHumanStatCue = containsAny(text, [
    "مشارك",
    "متطوع",
    "من كل",
    "من اصل",
  ]);
  const hasQuantCue =
    tpl === "stat_timeline" ||
    arch === "stat_timeline" ||
    Boolean(scene.statData) ||
    scene.kineticAccent?.type === "counter" ||
    Boolean(extractedStat);

  if (hasQuantCue) {
    return hasHumanStatCue
      ? [
          "IsotypeHumanStatGrid",
          "OdometerShockStat",
          "ProbabilityGaugeDial",
          "KeyStatMonolith",
          "ProportionalGapShock",
        ]
      : [
          "OdometerShockStat",
          "IsotypeHumanStatGrid",
          "ProbabilityGaugeDial",
          "KeyStatMonolith",
          "ProportionalGapShock",
          "RadarMatrixBreakdown",
        ];
  }

  // 3b. Dossier / Context / Mistakes List (Miller's Law <= 4 items) or explicit beatHint override
  if (
    tpl === "pause_dossier" ||
    arch === "pause_dossier" ||
    (Array.isArray(scene.dossier_items) && scene.dossier_items.length > 0) ||
    ctx.beatHint === "list"
  ) {
    return [
      "ChecklistEvidenceSheet",
      "IncompleteThreeSlotList",
      "ThreeCardProximityGrid",
      "EvidenceFileFolder",
      "LayeredStackCards",
    ];
  }

  if (ctx.beatHint === "vs" && hasDistinctComp) {
    return [
      "MythVsRealitySplitWipe",
      "SymmetricSplitDuel",
      "TwoColumnEvidenceMatrix",
      "VisualAnchorContrast",
    ];
  }
  if (ctx.beatHint === "stat") {
    return hasQuantCue
      ? [
          "OdometerShockStat",
          "KeyStatMonolith",
          "ProbabilityGaugeDial",
          "CauseEffectMechanismFlow",
        ]
      : [
          "CauseEffectMechanismFlow",
          "EvidenceFileFolder",
          "ThreeCardProximityGrid",
          "ChecklistEvidenceSheet",
        ];
  }
  if (ctx.beatHint === "steps") {
    return [
      "ProcessFlowChain",
      "IncompleteThreeSlotList",
      "ChecklistEvidenceSheet",
      "CauseEffectMechanismFlow",
    ];
  }

  // 4. Loss / Danger / Warning / Risk -> Loss Aversion
  if (
    containsAny(text, [
      "خسارة",
      "تخسر",
      "يخسر",
      "فقدان",
      "تفقد",
      "خطر",
      "أخطر",
      "اخطر",
      "تحذير",
      "تهديد",
      "ضرر",
      "خلل",
      "فشل",
      "كارثة",
      "ألم",
      "الم",
      "ندم",
      "يكرهك",
      "عدو",
      "تدمير",
      "loss",
      "risk",
    ])
  ) {
    return [
      "LossAversionWarningPlate",
      "RedInkVerdictSlam",
      "CliffhangerCrashGraph",
      "VisualAnchorContrast",
    ];
  }

  // 5. Experiment / Study / Science / Book / Author -> Academic Paper / Subject Profile
  if (
    tpl === "book_reveal" ||
    arch === "book-card" ||
    arch === "bookcardscene" ||
    arch === "author-quote" ||
    arch === "authorquotescene" ||
    Boolean(scene.bookTitle) ||
    Boolean(scene.authorName) ||
    containsAny(text, [
      "تجربة",
      "دراسة",
      "علم",
      "علمي",
      "علمية",
      "بحث",
      "جامعة",
      "كتاب",
      "مؤلف",
      "عالم",
      "دكتور",
      "بروفيسور",
      "دليل",
      "وثيقة",
      "تقرير",
      "مختبر",
      "تاريخيا",
      "study",
      "experiment",
    ])
  ) {
    return [
      "AcademicAuthorityDossier",
      "SubjectBriefCard",
      "BookReferenceStage",
      "AnnotatedDocumentPage",
      "SourceCitationSlip",
      "MagnifierDocumentScan",
      "NewspaperArchiveCutout",
    ];
  }

  // 6. Climax & Closing Beat -> Peak-End Rule (#92)
  if (
    ctx.isClosing ||
    ctx.isClimax ||
    tpl === "peak_quote" ||
    arch === "signature-outro" ||
    arch === "signatureoutroscene" ||
    containsAny(text, [
      "ذروة",
      "خاتمة",
      "خلاصة",
      "نهاية",
      "النتيجة",
      "القاعدة",
      "الحكم",
      "الدرس",
      "الأثر",
      "الاثر",
    ])
  ) {
    return [
      "ClosingThesisPlate",
      "VerdictSummaryDossier",
      "EditorialQuoteFrame",
      "SpotlightEvidenceFocus",
      "RedInkVerdictSlam",
    ];
  }

  // 7. Mystery / Open Loop outside opening scene
  if (isMysteryOrQuestion) {
    return [
      "OpenLoopUnsolvedHook",
      "RedactedBarReveal",
      "IncompleteThreeSlotList",
      "TeaserNextChapterCard",
      "IcebergDepthReveal",
    ];
  }

  // 8. Chronology / Process / Practical Real-World Steps
  if (
    tpl === "practical" ||
    arch === "real-world-card" ||
    arch === "realworldcardscene" ||
    arch === "practicalblueprintscene" ||
    (Array.isArray(scene.steps) && scene.steps.length > 0) ||
    containsAny(text, [
      "تاريخ",
      "سنة",
      "عام",
      "قرن",
      "تسلسل",
      "مراحل",
      "خطوات",
      "خطوة",
      "أرض الواقع",
      "ارض الواقع",
      "تطبيق",
      "غدا",
      "آلية",
      "الية",
      "سبب",
      "نتيجة",
    ])
  ) {
    return [
      "CauseEffectMechanismFlow",
      "ProcessFlowChain",
      "HorizontalTimelineSweep",
      "TimelineChronicleStrip",
      "ChecklistEvidenceSheet",
      "EvidenceFileFolder",
    ];
  }

  // 9. Geography / Route / Location
  if (
    containsAny(text, ["خريطة", "موقع", "مدينة", "دولة", "مكان", "إحداثيات", "طريق"])
  ) {
    return ["LocalRoutePinDropMap", "MapCoordinateDossier", "ArchivalPhotoPinboard"];
  }

  // 10. Depth / Network / Analytical General
  if (containsAny(text, ["طبقات", "تحت السطح", "خيوط", "شبكة", "علاقة", "رابط"])) {
    return [
      "IcebergDepthReveal",
      "RedStringEvidenceBoard",
      "RadarMatrixBreakdown",
      "LayeredStackCards",
    ];
  }

  return [
    "HeadlineCalloutBanner",
    "ThreeCardProximityGrid",
    "EvidenceFileFolder",
    "SpotlightEvidenceFocus",
    "LayeredStackCards",
    "EditorialQuoteFrame",
  ];
};

const LIST_BEAT_ARCHETYPES = new Set<AllArchetypeId>([
  "ChecklistEvidenceSheet",
  "IncompleteThreeSlotList",
  "ThreeCardProximityGrid",
  "EvidenceFileFolder",
  "LayeredStackCards",
]);
const VS_BEAT_ARCHETYPES = new Set<AllArchetypeId>([
  "MythVsRealitySplitWipe",
  "SymmetricSplitDuel",
  "TwoColumnEvidenceMatrix",
  "VisualAnchorContrast",
  "SideBySidePortraitPair",
]);
const STAT_BEAT_ARCHETYPES = new Set<AllArchetypeId>([
  "OdometerShockStat",
  "KeyStatMonolith",
  "ProbabilityGaugeDial",
  "IsotypeHumanStatGrid",
  "ProportionalGapShock",
  "CauseEffectMechanismFlow",
]);
const STEPS_BEAT_ARCHETYPES = new Set<AllArchetypeId>([
  "ProcessFlowChain",
  "IncompleteThreeSlotList",
  "ChecklistEvidenceSheet",
  "CauseEffectMechanismFlow",
]);

const BEAT_HINT_ARCHETYPES: Record<StructuralBeatRole, Set<AllArchetypeId>> = {
  list: LIST_BEAT_ARCHETYPES,
  vs: VS_BEAT_ARCHETYPES,
  stat: STAT_BEAT_ARCHETYPES,
  steps: STEPS_BEAT_ARCHETYPES,
};

const selectArabicTemplate = (params: {
  scene: TrackAEnrichableScene;
  ctx: BeatIntentContext;
  dna: ChannelVisualDNA;
  usedTemplateIds: readonly string[];
  lastFamily: string | null;
  lastSlot: TemplateLayoutSlot | undefined;
  requirePsychGroup: boolean;
  preferRedAccent: boolean;
  antiRepeatWindow: number;
  forceReassign: boolean;
}): TemplateDefinition => {
  const {
    scene,
    ctx,
    dna,
    usedTemplateIds,
    lastFamily,
    lastSlot,
    requirePsychGroup,
    preferRedAccent,
    antiRepeatWindow,
    forceReassign,
  } = params;

  const recentSet = new Set(
    usedTemplateIds
      .slice(-antiRepeatWindow)
      .map((id) => id.trim().toUpperCase()),
  );

  // Honor explicit valid template_id when it does not violate #97
  if (!forceReassign && scene.template_id && isValidTemplateId(scene.template_id)) {
    const explicit = TEMPLATE_BY_ID[scene.template_id.trim().toUpperCase()];
    if (
      explicit &&
      !recentSet.has(explicit.id) &&
      (lastFamily === null || explicit.family !== lastFamily)
    ) {
      return explicit;
    }
  }

  const ranked = rankArabicArchetypes(scene, ctx);
  const allowVsTemplates = Boolean(extractDistinctComparisonParts(scene, 4, "rtl"));
  const allowNumericStatTemplates = hasRealNumericStat(scene);
  const archScore = new Map<AllArchetypeId, number>();
  for (let i = 0; i < ranked.length; i += 1) {
    archScore.set(ranked[i], (ranked.length - i) * 14);
  }

  const idealNextSlot = enforceSpatialBalanceSlot(
    lastSlot ? [lastSlot] : [],
    undefined,
  );

  const filterCandidates = (
    enforcePsych: boolean,
    enforceSlotRotation: boolean,
  ): TemplateDefinition[] => {
    const out: TemplateDefinition[] = [];
    for (let i = 0; i < TEMPLATE_REGISTRY.length; i += 1) {
      const tpl = TEMPLATE_REGISTRY[i];
      if (!tpl.supportsVertical9x16 || !tpl.supportsRtl) continue;
      if (!allowVsTemplates && VS_BEAT_ARCHETYPES.has(tpl.archetypeId)) continue;
      if (!allowNumericStatTemplates && STAT_NUMERIC_ONLY_ARCHETYPES.has(tpl.archetypeId)) {
        continue;
      }
      if (recentSet.has(tpl.id)) continue;
      if (lastFamily !== null && tpl.family === lastFamily) continue;
      if (enforcePsych && requirePsychGroup && tpl.group !== "psychological") {
        continue;
      }
      if (enforceSlotRotation && lastSlot !== undefined && tpl.layoutSlot === lastSlot) {
        continue;
      }
      out.push(tpl);
    }
    return out;
  };

  let candidates = filterCandidates(true, true);
  if (candidates.length === 0) candidates = filterCandidates(true, false);
  if (candidates.length === 0) candidates = filterCandidates(false, true);
  if (candidates.length === 0) candidates = filterCandidates(false, false);
  if (candidates.length === 0) {
    candidates = [...TEMPLATE_REGISTRY];
  }

  let bestTpl = candidates[0];
  let bestScore = -Infinity;

  for (let i = 0; i < candidates.length; i += 1) {
    const tpl = candidates[i];
    let score = archScore.get(tpl.archetypeId) ?? 0;

    // #91 Ultra-Fast Shorts Dopamine Hook: T101-T108 + red salience at opening
    const tplNum = Number(tpl.id.slice(1)) || 1;
    if (ctx.inHookWindow && ctx.sceneIndex === 0) {
      if (tplNum >= 101 && tplNum <= 108) score += 28;
      if (tpl.accentRole === "red") score += 16;
      if (tpl.defaultSpring === "impact") score += 6;
    } else if (preferRedAccent && tpl.accentRole === "red") {
      score += 12;
    }

    // #98 Athar Dossier DNA weighting: high-impact Arabic editorial cinema
    if (dna === "athar_dossier") {
      if (tpl.group === "psychological") score += 4;
      if (tpl.accentRole === "red" || tpl.accentRole === "gold") score += 2.5;
      if (tpl.defaultSpring === "impact" || tpl.defaultSpring === "editorial") {
        score += 2;
      }
    }

    // #92 Kahneman Peak-End salience
    if (
      (ctx.isClimax || ctx.isClosing) &&
      (tpl.defaultSpring === "impact" || tpl.defaultSpring === "contemplative")
    ) {
      score += 5;
    }

    // Structural beat variety guarantee (List, VS Duel, Stat/Flow, 1-2-3 Steps)
    if (ctx.beatHint && BEAT_HINT_ARCHETYPES[ctx.beatHint].has(tpl.archetypeId)) {
      score += 48;
    }

    // #74 Spatial balance rotation bonus
    if (tpl.layoutSlot === idealNextSlot) {
      score += 8;
    } else if (lastSlot !== undefined && tpl.layoutSlot !== lastSlot) {
      score += 4;
    }

    // Deterministic seeded tie-breaker (zero Math random usage)
    const tie = seededUnit(`${scene.id}-${tpl.id}-${ctx.sceneIndex}`) * 0.5;
    score += tie;

    if (score > bestScore) {
      bestScore = score;
      bestTpl = tpl;
    }
  }

  return bestTpl;
};

/**
 * Hydrates a crisp Arabic RTL `VisualScenePayload` from any Track-A `VideoSceneSpec`,
 * preserving custom `visual_payload` overrides and enforcing Miller's Law <= 4 items (#21)
 * and Arabic Visual Density Guard (#25).
 */
export const buildTrackAVisualPayload = (
  scene: TrackAEnrichableScene,
  opts?: {
    mediaUrl?: string;
    direction?: TextDirection;
    maxListItems?: number;
    maxCardWords?: number;
    sceneIndex?: number;
    bookTitle?: string;
    authorName?: string;
  },
): VisualScenePayload => {
  const direction = opts?.direction ?? "rtl";
  const maxItems = Math.min(3, Math.max(2, opts?.maxListItems ?? 3));
  const maxCardWords = Math.min(6, Math.max(3, opts?.maxCardWords ?? 6));
  const override = scene.visual_payload ?? {};

  const rawHeadline =
    override.headline ||
    scene.hookHeadline ||
    scene.bookTitle ||
    scene.secondaryText ||
    scene.displayText;
  const headline = toConciseArabicHeadline(rawHeadline, scene.displayText, maxCardWords);

  const rawSub =
    override.subheadline ||
    scene.fieldNoteAction ||
    scene.dossierTag ||
    scene.bookSubtitle ||
    scene.secondaryText ||
    scene.displayText;
  const subChunks = splitDenseArabicText(rawSub || "", maxCardWords, 2);
  const subheadline = override.subheadline
    ? toConciseArabicHeadline(override.subheadline, scene.displayText, maxCardWords) || undefined
    : subChunks[0] && stripArabicDiacritics(subChunks[0]) !== stripArabicDiacritics(headline)
      ? toConciseArabicHeadline(subChunks[0], scene.displayText, maxCardWords)
      : toConciseArabicHeadline(scene.margin_note || scene.authorRole || "", scene.displayText, maxCardWords) || undefined;

  const rawBodySource = override.body || scene.quoteText || scene.displayText || "";
  const bodyMaxWords = Math.min(12, Math.max(6, maxCardWords * 2));
  const bodyChunks = splitDenseArabicText(rawBodySource, bodyMaxWords, 2);
  let body = bodyChunks[0] || headline;
  if (countWords(body) > bodyMaxWords) {
    body = toConciseArabicHeadline(body, headline, bodyMaxWords);
  }
  if (
    !override.body &&
    !scene.quoteText &&
    stripArabicDiacritics(body) === stripArabicDiacritics(scene.displayText || "") &&
    countWords(body) > maxCardWords
  ) {
    body = toConciseArabicHeadline(body, headline, maxCardWords);
  }

  const rawListSource: string[] =
    (Array.isArray(override.items) && override.items.length > 0
      ? override.items
      : undefined) ||
    (Array.isArray(scene.steps) && scene.steps.length > 0
      ? scene.steps
      : undefined) ||
    (Array.isArray(scene.dossier_items) && scene.dossier_items.length > 0
      ? scene.dossier_items
      : undefined) ||
    splitDenseArabicText(scene.displayText || "", maxCardWords, maxItems);
  const items = rawListSource
    .map((entry) => toConciseArabicHeadline(stripArabicDiacritics(entry), scene.displayText, maxCardWords))
    .filter(Boolean)
    .slice(0, maxItems);

  const comparison =
    extractDistinctComparisonParts(scene, maxItems, direction) ?? undefined;

  let timeline: VisualTimelineEntry[] | undefined = override.timeline;
  if (!timeline && Array.isArray(scene.statData?.timelineTicks) && scene.statData!.timelineTicks!.length >= 2) {
    timeline = scene.statData!.timelineTicks!.slice(0, maxItems).map((tick, tIdx, arr) => ({
      date: stripArabicDiacritics(tick),
      label: items[tIdx] || `المرحلة ${tIdx + 1}`,
      highlighted: tIdx === arr.length - 1,
    }));
  } else if (!timeline && Array.isArray(scene.kineticAccent?.ticks) && scene.kineticAccent!.ticks!.length >= 2) {
    timeline = scene.kineticAccent!.ticks!.slice(0, maxItems).map((tick, tIdx, arr) => ({
      date: stripArabicDiacritics(tick),
      label: items[tIdx] || `المرحلة ${tIdx + 1}`,
      highlighted: tIdx === arr.length - 1,
    }));
  } else if (timeline) {
    timeline = timeline.slice(0, maxItems);
  }

  const combinedForStat = `${scene.displayText || ""} ${scene.secondaryText || ""} ${scene.quoteText || ""}`;
  const statValue = extractNumericStatValue(scene, combinedForStat, direction);
  const statLabel = statValue
    ? override.statLabel ||
      stripArabicDiacritics(scene.statData?.unitLabel || scene.statData?.subtitle || scene.kineticAccent?.label || "") ||
      toConciseArabicHeadline(scene.secondaryText, scene.displayText, 4) ||
      undefined
    : override.statLabel || undefined;

  const rawStamp = override.stampLabel || scene.stampText;
  const stampLabel = rawStamp
    ? translateStampToArabic(rawStamp, direction)
    : undefined;

  const rawEyebrow =
    override.eyebrow ||
    scene.fieldNoteLabel ||
    scene.dossierTag ||
    scene.chapterTitle;
  const eyebrow = rawEyebrow
    ? translateStampToArabic(stripArabicDiacritics(rawEyebrow), direction)
    : undefined;

  const emphasisWord =
    override.emphasisWord || extractArabicEmphasisKeyword(scene);

  const rawQuote = override.quote || scene.quoteText;
  const quote = rawQuote
    ? splitDenseArabicText(rawQuote, maxCardWords, 1)[0]
    : undefined;

  const chapterIdx =
    scene.chapterNumber ?? (opts?.sceneIndex !== undefined ? opts.sceneIndex + 1 : 1);

  return {
    ...override,
    headline,
    subheadline,
    body,
    eyebrow,
    statValue,
    statLabel,
    items,
    quote,
    author:
      override.author ||
      stripArabicDiacritics(scene.authorName || opts?.authorName || "") ||
      undefined,
    sourceLabel:
      override.sourceLabel ||
      stripArabicDiacritics(scene.bookSubtitle || scene.dossierTag || "") ||
      undefined,
    mediaUrl: override.mediaUrl || opts?.mediaUrl || undefined,
    focalPoint:
      override.focalPoint ||
      scene.focalPoint ||
      scene.focal_point ||
      scene.visual_payload?.focalPoint ||
      undefined,
    comparison,
    timeline,
    emphasisWord,
    chapterLabel:
      override.chapterLabel ||
      (direction === "rtl"
        ? `المشهد ${String(chapterIdx).padStart(2, "0")}`
        : `SCENE ${String(chapterIdx).padStart(2, "0")}`),
    caseNumber: override.caseNumber || scene.id.toUpperCase(),
    bookTitle:
      override.bookTitle ||
      stripArabicDiacritics(scene.bookTitle || opts?.bookTitle || "") ||
      undefined,
    bookSubtitle:
      override.bookSubtitle ||
      stripArabicDiacritics(scene.bookSubtitle || "") ||
      undefined,
    stampLabel,
    redactedText:
      override.redactedText ||
      (scene.strikeWord ? stripArabicDiacritics(scene.strikeWord) : emphasisWord),
    seed: override.seed || scene.id,
  };
};

const splitSceneIfDenseOrSlowHook = (
  scene: TrackAEnrichableScene,
  durSec: number,
  inHookWindow: boolean,
  maxHookBeatSec: number,
  maxCardWords: number,
  maxListItems: number,
  seenIds: Set<string>,
): TrackAEnrichableScene[] => {
  const cardSource = stripArabicDiacritics(
    scene.hookHeadline || scene.secondaryText || scene.displayText || "",
  );
  const wordsCount = countWords(cardSource);
  const needHookSplit = inHookWindow && durSec > maxHookBeatSec;
  const needDensitySplit = wordsCount > maxCardWords && durSec >= 2.6;

  if (!needHookSplit && !needDensitySplit) {
    seenIds.add(scene.id);
    return [
      {
        ...scene,
        steps: Array.isArray(scene.steps)
          ? scene.steps.slice(0, maxListItems)
          : scene.steps,
        dossier_items: Array.isArray(scene.dossier_items)
          ? scene.dossier_items.slice(0, maxListItems)
          : scene.dossier_items,
      },
    ];
  }

  const kDur = needHookSplit ? Math.ceil(durSec / maxHookBeatSec) : 1;
  const kWords = needDensitySplit ? Math.ceil(wordsCount / maxCardWords) : 1;
  const maxFeasible = Math.max(1, Math.floor(durSec / 1.4));
  const numParts = Math.min(maxFeasible, Math.max(2, kDur, kWords));

  if (numParts <= 1) {
    seenIds.add(scene.id);
    return [scene];
  }

  let textChunks = sliceArabicSentencesSafe(
    scene.displayText || cardSource,
    maxCardWords,
    numParts,
  );
  if (textChunks.length < numParts) {
    textChunks = splitDenseArabicText(
      scene.displayText || cardSource,
      Math.max(3, maxCardWords),
      numParts,
    );
  }
  const effectiveParts = Math.max(1, Math.min(numParts, textChunks.length || 1));
  if (effectiveParts <= 1) {
    seenIds.add(scene.id);
    return [
      {
        ...scene,
        steps: Array.isArray(scene.steps)
          ? scene.steps.slice(0, maxListItems)
          : scene.steps,
        dossier_items: Array.isArray(scene.dossier_items)
          ? scene.dossier_items.slice(0, maxListItems)
          : scene.dossier_items,
      },
    ];
  }
  const partDuration = Number((durSec / effectiveParts).toFixed(2));
  const parts: TrackAEnrichableScene[] = [];

  for (let p = 0; p < effectiveParts; p += 1) {
    let partId = p === 0 ? scene.id : `${scene.id}__p${p + 1}`;
    let bump = p + 1;
    while (seenIds.has(partId)) {
      bump += 1;
      partId = `${scene.id}__p${bump}`;
    }
    seenIds.add(partId);

    const chunkText =
      textChunks[p] ||
      toConciseArabicHeadline(scene.secondaryText, scene.displayText, 6);

    parts.push({
      ...scene,
      id: partId,
      estimatedDurationSec: partDuration,
      hookHeadline:
        p === 0
          ? toConciseArabicHeadline(
              scene.hookHeadline || chunkText,
              chunkText,
              4,
            )
          : toConciseArabicHeadline(chunkText, scene.displayText, 6),
      secondaryText: toConciseArabicHeadline(chunkText, scene.displayText, 6),
      steps: Array.isArray(scene.steps)
        ? scene.steps.slice(0, maxListItems)
        : scene.steps,
      dossier_items: Array.isArray(scene.dossier_items)
        ? scene.dossier_items.slice(0, maxListItems)
        : scene.dossier_items,
      // Clear pre-assigned template_id on synthetic split parts so each sub-beat picks its own unique template
      template_id: p === 0 ? scene.template_id : undefined,
    });
  }

  return parts;
};

/**
 * Deterministic Track-A Arabic 9:16 Visual Retention Director (#1–#100):
 * Pure TypeScript (zero audio edits, zero external APIs) that enriches Track-A
 * scenes with T001–T200 template assignments, Arabic visual payloads, Miller's Law
 * list clamping (#21), density guarding (#25), fast Shorts opening hooks (#91),
 * pattern-interrupt cadence (#75), spatial balance rotation (#74), strict 10-scene
 * anti-repetition (#97), breather beats (#72), and Kahneman Peak-End tags (#92).
 */
export const enrichTrackAVisualScenes = <T extends TrackAEnrichableScene>(
  scenes: readonly T[],
  options?: ArabicRetentionConfig,
): T[] => {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return [];
  }

  const direction: TextDirection = options?.direction ?? "rtl";
  const dna: ChannelVisualDNA = options?.dna ?? "athar_dossier";
  const fps = Math.max(1, options?.fps ?? (options?.viewportMode === "16:9" ? 30 : 60));
  const hookWindowSec = options?.hookWindowSec ?? 12;
  const maxHookBeatSec = Math.min(3.0, Math.max(1.2, options?.maxHookBeatSec ?? 3.0));
  const maxListItems = Math.min(3, Math.max(2, options?.maxListItems ?? 3));
  const maxCardWords = Math.min(6, Math.max(3, options?.maxCardWords ?? 6));
  const antiRepeatWindow = Math.max(1, options?.antiRepeatWindow ?? 10);
  const patternInterruptCadence = Math.max(
    2,
    options?.patternInterruptCadence ?? 3,
  );
  const breatherCadence = Math.max(4, options?.breatherCadence ?? 5);
  const hasTimingLock =
    Array.isArray(options?.sceneTimings) && options!.sceneTimings!.length > 0;
  const allowSceneSplits =
    options?.preserveSceneCount === true
      ? false
      : options?.allowSceneSplits ?? !hasTimingLock;
  const forceReassign = Boolean(options?.forceReassignTemplates);

  const timingMap = new Map<string, SceneTimingHint>();
  if (Array.isArray(options?.sceneTimings)) {
    for (const st of options!.sceneTimings!) {
      if (st && st.sceneId) timingMap.set(st.sceneId, st);
    }
  }

  const resolveDurationSec = (sc: TrackAEnrichableScene): number => {
    const st = timingMap.get(sc.id);
    if (st && st.startMs !== undefined && st.endMs !== undefined && st.endMs > st.startMs) {
      return (st.endMs - st.startMs) / 1000;
    }
    if (st && st.durationFrames && st.durationFrames > 0) {
      return st.durationFrames / fps;
    }
    return typeof sc.estimatedDurationSec === "number" && sc.estimatedDurationSec > 0
      ? sc.estimatedDurationSec
      : 4.0;
  };

  // Step 1: Density Guard (#25), Miller's Law (#21), and Hook Fast-Beat Splitting (#91)
  const seenIds = new Set<string>();
  const expanded: TrackAEnrichableScene[] = [];
  let runningSec = 0;

  for (let i = 0; i < scenes.length; i += 1) {
    const orig = scenes[i];
    const durSec = resolveDurationSec(orig);
    const inHook = runningSec < hookWindowSec;

    if (allowSceneSplits) {
      const parts = splitSceneIfDenseOrSlowHook(
        orig,
        durSec,
        inHook,
        maxHookBeatSec,
        maxCardWords,
        maxListItems,
        seenIds,
      );
      for (const part of parts) {
        expanded.push(part);
        runningSec += resolveDurationSec(part);
      }
    } else {
      seenIds.add(orig.id);
      expanded.push({
        ...orig,
        steps: Array.isArray(orig.steps)
          ? orig.steps.slice(0, maxListItems)
          : orig.steps,
        dossier_items: Array.isArray(orig.dossier_items)
          ? orig.dossier_items.slice(0, maxListItems)
          : orig.dossier_items,
      });
      runningSec += durSec;
    }
  }

  // Step 2: Determine Breather Beats (#72), Peak-End (#92), and Pattern Interrupts (#75)
  const total = expanded.length;
  const closingIdx = total - 1;
  let climaxIdx = -1;
  if (total >= 3) {
    climaxIdx = Math.max(1, Math.min(closingIdx - 1, Math.round((total - 1) * 0.72)));
  } else if (total === 2) {
    climaxIdx = 0;
  }

  const breatherFlags = expanded.map((sc, idx) => {
    if (idx === 0 || idx === closingIdx || idx === climaxIdx) {
      return false;
    }
    if (sc.is_breather === true) return true;
    // Keep tight 7-9 scene Shorts free of sparse black breathers unless explicitly tagged
    if (total >= 10) {
      const nextScene = expanded[idx + 1];
      if (nextScene?.isChapterStart) return true;
      if (idx >= 3 && idx % breatherCadence === breatherCadence - 1) {
        return true;
      }
    }
    return false;
  });

  // Prevent adjacent breathers
  for (let i = 1; i < total; i += 1) {
    if (breatherFlags[i] && breatherFlags[i - 1]) {
      breatherFlags[i] = false;
    }
  }

  // Step 2b: Guarantee 7-9 scene structural diversity (List, VS Duel, Stat/Mechanism, 1-2-3 Steps)
  const beatHintByIndex = new Map<number, StructuralBeatRole>();
  if (total >= 6) {
    const fulfilled = new Set<StructuralBeatRole>();
    for (let i = 1; i < total - 1; i += 1) {
      if (breatherFlags[i]) continue;
      const rankedNatural = rankArabicArchetypes(expanded[i], {
        sceneIndex: i,
        totalScenes: total,
        inHookWindow: false,
        isBreather: false,
        isClimax: i === climaxIdx,
        isClosing: false,
      });
      const topArch = rankedNatural[0];
      if (LIST_BEAT_ARCHETYPES.has(topArch)) fulfilled.add("list");
      else if (VS_BEAT_ARCHETYPES.has(topArch)) fulfilled.add("vs");
      else if (STAT_BEAT_ARCHETYPES.has(topArch)) fulfilled.add("stat");
      else if (STEPS_BEAT_ARCHETYPES.has(topArch)) fulfilled.add("steps");
    }
    const desiredOrder: Array<{ role: StructuralBeatRole; idealFrac: number }> = [
      { role: "list", idealFrac: 0.25 },
      { role: "vs", idealFrac: 0.44 },
      { role: "stat", idealFrac: 0.6 },
      { role: "steps", idealFrac: 0.78 },
    ];
    for (const item of desiredOrder) {
      if (fulfilled.has(item.role)) continue;
      const isCandidateEligible = (cIdx: number): boolean => {
        if (
          cIdx < 1 ||
          cIdx > total - 2 ||
          breatherFlags[cIdx] ||
          beatHintByIndex.has(cIdx)
        ) {
          return false;
        }
        const cand = expanded[cIdx];
        if (item.role === "vs") {
          return Boolean(extractDistinctComparisonParts(cand, maxListItems, direction));
        }
        if (item.role === "stat") {
          return hasRealNumericStat(cand);
        }
        return true;
      };

      const targetIdx = Math.max(
        1,
        Math.min(total - 2, Math.round((total - 1) * item.idealFrac)),
      );
      let chosenIdx = -1;
      for (let offset = 0; offset <= total - 2; offset += 1) {
        const cands = [targetIdx + offset, targetIdx - offset];
        for (const cIdx of cands) {
          if (isCandidateEligible(cIdx) && cIdx !== climaxIdx) {
            chosenIdx = cIdx;
            break;
          }
        }
        if (chosenIdx !== -1) break;
      }
      if (chosenIdx === -1) {
        for (let cIdx = 1; cIdx <= total - 2; cIdx += 1) {
          if (isCandidateEligible(cIdx)) {
            chosenIdx = cIdx;
            break;
          }
        }
      }
      if (chosenIdx !== -1) {
        beatHintByIndex.set(chosenIdx, item.role);
        fulfilled.add(item.role);
      }
    }
  }

  // Step 3: Select T001-T200 templates honoring #96, #97, #74, #75, #91, #92, #98
  const usedTemplateIds: string[] = [];
  const slotHistory: TemplateLayoutSlot[] = [];
  let lastFamily: string | null = null;
  let scenesSincePsych = 0;
  let cursorSec = 0;

  return expanded.map((scene, idx) => {
    const durSec = resolveDurationSec(scene);
    const inHookWindow = cursorSec < hookWindowSec;
    cursorSec += durSec;

    const isBreather = breatherFlags[idx];
    const isClimax = idx === climaxIdx && !isBreather;
    const isClosing = idx === closingIdx && !isBreather;
    const needPatternInterrupt =
      !isBreather &&
      (idx === 0 || isClimax || scenesSincePsych >= patternInterruptCadence - 1);
    const preferRed = (inHookWindow && idx <= 1) || isClimax;

    const tpl = selectArabicTemplate({
      scene,
      ctx: {
        sceneIndex: idx,
        totalScenes: total,
        inHookWindow,
        isBreather,
        isClimax,
        isClosing,
        beatHint: beatHintByIndex.get(idx),
      },
      dna,
      usedTemplateIds,
      lastFamily,
      lastSlot:
        slotHistory.length > 0 ? slotHistory[slotHistory.length - 1] : undefined,
      requirePsychGroup: needPatternInterrupt,
      preferRedAccent: preferRed,
      antiRepeatWindow,
      forceReassign,
    });

    usedTemplateIds.push(tpl.id);
    lastFamily = tpl.family;
    const rotatedSlot = enforceSpatialBalanceSlot(slotHistory, tpl.layoutSlot);
    slotHistory.push(rotatedSlot);

    if (tpl.group === "psychological") {
      scenesSincePsych = 0;
    } else {
      scenesSincePsych += 1;
    }

    const isStoryMoment = Boolean(scene.is_story_moment || isClimax || isClosing);
    const showLightLeak = Boolean(scene.show_light_leak || isClimax || isClosing);

    let emotionTone: EmotionTone = scene.emotion_tone ?? "analytical";
    if (!scene.emotion_tone) {
      if (isBreather || isClosing) {
        emotionTone = "story";
      } else if (
        isClimax ||
        (inHookWindow && idx === 0) ||
        tpl.accentRole === "red"
      ) {
        emotionTone = "tension";
      } else if (
        tpl.family === "Empirical Data Anchors" ||
        tpl.family === "Behavioral Quantitative Shock" ||
        tpl.family === "Contrast & Dialectics" ||
        tpl.family === "Cognitive Contrast & Reframing"
      ) {
        emotionTone = "stark_fact";
      } else {
        emotionTone = "analytical";
      }
    }

    const basePayload = buildTrackAVisualPayload(scene, {
      direction,
      maxListItems,
      maxCardWords,
      sceneIndex: idx,
      bookTitle: options?.bookTitle,
      authorName: options?.authorName,
    });
    let resolvedTpl = tpl;
    const distinctComparison =
      basePayload.comparison ??
      extractDistinctComparisonParts(scene, maxListItems, direction) ??
      undefined;
    if (VS_BEAT_ARCHETYPES.has(resolvedTpl.archetypeId) && !distinctComparison) {
      const prevFam = idx > 0 ? TEMPLATE_BY_ID[usedTemplateIds[usedTemplateIds.length - 1]]?.family : null;
      resolvedTpl =
        TEMPLATE_REGISTRY.find(
          (candidate) =>
            candidate.supportsVertical9x16 &&
            candidate.supportsRtl &&
            !VS_BEAT_ARCHETYPES.has(candidate.archetypeId) &&
            !STAT_NUMERIC_ONLY_ARCHETYPES.has(candidate.archetypeId) &&
            candidate.family !== prevFam &&
            (candidate.archetypeId === "ThreeCardProximityGrid" ||
              candidate.archetypeId === "EvidenceFileFolder"),
        ) ?? resolvedTpl;
      if (usedTemplateIds.length > 0) {
        usedTemplateIds[usedTemplateIds.length - 1] = resolvedTpl.id;
        lastFamily = resolvedTpl.family;
      }
    }

    const payload = distinctComparison
      ? { ...basePayload, comparison: distinctComparison }
      : basePayload;

    // Attach clean Arabic editorial callout when salient
    let callout = scene.editorial_callout;
    if (!callout && !isBreather) {
      if (inHookWindow && idx === 0) {
        callout = payload.stampLabel || "لغز مفتوح";
      } else if (isClimax) {
        callout = "نقطة التحول";
      } else if (isClosing) {
        callout = "الخلاصة";
      } else if (resolvedTpl.group === "psychological" && scene.stampText) {
        callout = translateStampToArabic(scene.stampText, direction);
      }
    } else if (callout && !containsArabicScript(callout) && direction === "rtl") {
      callout = translateStampToArabic(callout, direction);
    }

    return {
      ...scene,
      template_id: resolvedTpl.id,
      visual_payload: payload,
      emotion_tone: emotionTone,
      is_story_moment: isStoryMoment,
      is_breather: isBreather,
      show_light_leak: showLightLeak,
      emphasis_keyword: scene.emphasis_keyword || payload.emphasisWord,
      editorial_callout: callout,
      use_retention_engine: true,
    } as T;
  });
};
