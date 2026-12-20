import { loadFont as loadAmiri } from "@remotion/google-fonts/Amiri";
import { loadFont as loadIbmPlexSansArabic } from "@remotion/google-fonts/IBMPlexSansArabic";
import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import { loadFont as loadJetBrainsMono } from "@remotion/google-fonts/JetBrainsMono";
import { loadFont as loadPlayfairDisplay } from "@remotion/google-fonts/PlayfairDisplay";
import type {
  AccentRole,
  ChannelVisualDNA,
  ResolvedVisualScenePayload,
  SpringMood,
  TextDirection,
  ViewportMode,
  VisualScenePayload,
} from "./types";
import {
  ATHAR_CONTRAST_RATIOS,
  ATHAR_LOCKS,
  ATHAR_PALETTE,
  ATHAR_SAFE_ZONES,
  ATHAR_TYPOGRAPHY,
  ATHAR_Z_INDEX,
  STYLE_DNA,
} from "./theme";

export {
  ATHAR_CONTRAST_RATIOS,
  ATHAR_LOCKS,
  ATHAR_PALETTE,
  ATHAR_SAFE_ZONES,
  ATHAR_TYPOGRAPHY,
  ATHAR_Z_INDEX,
  STYLE_DNA,
};

/**
 * Dark Tactile Dossier Cinema Palette anchored in unified Design DNA (`style_dna.json`).
 */
export const DOSSIER_PALETTE = {
  canvas: ATHAR_PALETTE.charcoal,
  canvasWarmEdge: ATHAR_PALETTE.charcoalElevated,
  elevatedSurface: "rgba(17, 17, 20, 0.92)",
  elevatedSurfaceSolid: ATHAR_PALETTE.charcoalElevated,
  nestedSurface: "rgba(24, 24, 28, 0.94)",
  archivalPaper: ATHAR_PALETTE.archivalPaper,
  archivalPaperEdge: ATHAR_PALETTE.archivalPaperEdge,
  archivalInk: ATHAR_PALETTE.archivalInk,
  warmIvory: ATHAR_PALETTE.editorialInk,
  mutedInk: ATHAR_PALETTE.mutedInk,
  editorialGold: ATHAR_PALETTE.gold,
  editorialGoldSoft: ATHAR_PALETTE.goldSoft,
  editorialGoldHairline: ATHAR_PALETTE.goldHairline,
  investigationRed: ATHAR_PALETTE.redInk,
  investigationRedSoft: ATHAR_PALETTE.redInkSoft,
  maskingTape: ATHAR_PALETTE.maskingTape,
  maskingTapeOpacity: 0.72,
  subtleBorder: ATHAR_PALETTE.subtleBorder,
  deskGrid: ATHAR_PALETTE.deskGrid,
} as const;

export interface ChannelPaletteTokens {
  dna: ChannelVisualDNA;
  canvas: string;
  ambientGlowPrimary: string;
  ambientGlowSecondary: string;
  surface: string;
  ivory: string;
  muted: string;
  gold: string;
  red: string;
  accent: string;
  accentSoft: string;
  hairline: string;
}

export const getChannelVisualTokens = (
  dna: ChannelVisualDNA = "deep_psychology",
  accentRole: AccentRole = "gold",
): ChannelPaletteTokens => {
  const dnaProfile =
    dna === "curious_minds"
      ? {
          ambientGlowPrimary: "rgba(212, 164, 76, 0.16)",
          ambientGlowSecondary: "rgba(168, 159, 145, 0.10)",
          surface: "rgba(23, 19, 15, 0.92)",
        }
      : dna === "athar_dossier"
        ? {
            ambientGlowPrimary: "rgba(200, 50, 40, 0.14)",
            ambientGlowSecondary: "rgba(212, 164, 76, 0.15)",
            surface: "rgba(20, 16, 14, 0.92)",
          }
        : {
            ambientGlowPrimary: "rgba(212, 164, 76, 0.13)",
            ambientGlowSecondary: "rgba(200, 50, 40, 0.13)",
            surface: DOSSIER_PALETTE.elevatedSurface,
          };

  const accent =
    accentRole === "red"
      ? DOSSIER_PALETTE.investigationRed
      : accentRole === "neutral"
        ? DOSSIER_PALETTE.warmIvory
        : DOSSIER_PALETTE.editorialGold;

  const accentSoft =
    accentRole === "red"
      ? DOSSIER_PALETTE.investigationRedSoft
      : accentRole === "neutral"
        ? "rgba(244, 239, 230, 0.12)"
        : DOSSIER_PALETTE.editorialGoldSoft;

  return {
    dna,
    canvas: DOSSIER_PALETTE.canvas,
    ambientGlowPrimary: dnaProfile.ambientGlowPrimary,
    ambientGlowSecondary: dnaProfile.ambientGlowSecondary,
    surface: dnaProfile.surface,
    ivory: DOSSIER_PALETTE.warmIvory,
    muted: DOSSIER_PALETTE.mutedInk,
    gold: DOSSIER_PALETTE.editorialGold,
    red: DOSSIER_PALETTE.investigationRed,
    accent,
    accentSoft,
    hairline:
      accentRole === "red"
        ? "rgba(200, 50, 40, 0.34)"
        : DOSSIER_PALETTE.editorialGoldHairline,
  };
};

/**
 * Adaptive Spring Physics Profiles (#55) — never linear robotic entrances.
 */
export const SPRING_MOOD_CONFIGS: Record<
  SpringMood,
  { stiffness: number; damping: number; mass: number }
> = {
  impact: { stiffness: 180, damping: 14, mass: 0.85 },
  editorial: { stiffness: 120, damping: 18, mass: 1 },
  contemplative: { stiffness: 85, damping: 20, mass: 1.15 },
};

export interface TypographicHierarchy {
  displaySerif: string;
  bodySans: string;
  dataMono: string;
}

let cachedTypographicLtr: TypographicHierarchy | null = null;
let cachedTypographicRtl: TypographicHierarchy | null = null;

/**
 * 3-Level Typographic Hierarchy (#28): Display Serif, calm Sans-Serif, Monospace data.
 * Loads Google Fonts lazily with safe offline fallbacks.
 */
export const getTypographicHierarchy = (
  direction: TextDirection,
): TypographicHierarchy => {
  if (direction === "rtl" && cachedTypographicRtl) {
    return cachedTypographicRtl;
  }
  if (direction === "ltr" && cachedTypographicLtr) {
    return cachedTypographicLtr;
  }

  let monoFamily = "JetBrains Mono";
  try {
    const mono = loadJetBrainsMono("normal", {
      weights: ["400", "500", "700"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    monoFamily = mono.fontFamily;
  } catch {
    monoFamily = "JetBrains Mono";
  }

  if (direction === "rtl") {
    let amiriFamily = "Amiri";
    let plexArabicFamily = "IBM Plex Sans Arabic";

    try {
      const amiri = loadAmiri("normal", {
        weights: ["400", "700"],
        subsets: ["arabic", "latin"],
        ignoreTooManyRequestsWarning: true,
      });
      amiriFamily = amiri.fontFamily;
    } catch {
      amiriFamily = "Amiri";
    }

    try {
      const plex = loadIbmPlexSansArabic("normal", {
        weights: ["400", "500", "600", "700"],
        subsets: ["arabic", "latin"],
        ignoreTooManyRequestsWarning: true,
      });
      plexArabicFamily = plex.fontFamily;
    } catch {
      plexArabicFamily = "IBM Plex Sans Arabic";
    }

    cachedTypographicRtl = {
      displaySerif: `"${amiriFamily}", Amiri, "Noto Naskh Arabic", Georgia, serif`,
      bodySans: `"${plexArabicFamily}", "IBM Plex Sans Arabic", "Noto Sans Arabic", sans-serif`,
      dataMono: `"${monoFamily}", "JetBrains Mono", ui-monospace, monospace`,
    };
    return cachedTypographicRtl;
  }

  let playfairFamily = "Playfair Display";
  let interFamily = "Inter";

  try {
    const playfair = loadPlayfairDisplay("normal", {
      weights: ["600", "700", "800"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    playfairFamily = playfair.fontFamily;
  } catch {
    playfairFamily = "Playfair Display";
  }

  try {
    const inter = loadInter("normal", {
      weights: ["400", "500", "600", "700"],
      subsets: ["latin"],
      ignoreTooManyRequestsWarning: true,
    });
    interFamily = inter.fontFamily;
  } catch {
    interFamily = "Inter";
  }

  cachedTypographicLtr = {
    displaySerif: `"${playfairFamily}", "Playfair Display", Georgia, serif`,
    bodySans: `"${interFamily}", Inter, -apple-system, BlinkMacSystemFont, sans-serif`,
    dataMono: `"${monoFamily}", "JetBrains Mono", ui-monospace, monospace`,
  };
  return cachedTypographicLtr;
};

export interface EyeFixationAnchor {
  xPct: number;
  yPct: number;
}

export interface ViewportSafeZone {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface ViewportTypographyScale {
  displayPx: number;
  heroPx: number;
  subheadlinePx: number;
  bodyPx: number;
  monoPx: number;
  statPx: number;
  lineHeightDisplay: number;
  lineHeightBody: number;
}

export interface ViewportLayoutSpec {
  mode: ViewportMode;
  direction: TextDirection;
  isVertical: boolean;
  isRtl: boolean;
  width: number;
  height: number;
  safeZone: ViewportSafeZone;
  contentBounds: {
    width: number;
    height: number;
  };
  /** Enforces >= 30% cognitive breathing whitespace around primary surfaces (#30) */
  minWhitespaceRatio: number;
  maxCardWidth: number;
  maxCardHeight: number;
  /** Mirrored layout semantics */
  startEdge: "left" | "right";
  endEdge: "left" | "right";
  textAlign: "left" | "right";
  rowDirection: "row" | "row-reverse";
  /** F-Pattern & Z-Pattern fixation coordinates + Hick's Law focal anchor (#2, #29) */
  eyeAnchors: {
    fTopOrigin: EyeFixationAnchor;
    fTopHorizon: EyeFixationAnchor;
    fMidScan: EyeFixationAnchor;
    zTopStart: EyeFixationAnchor;
    zTopEnd: EyeFixationAnchor;
    zBottomStart: EyeFixationAnchor;
    zBottomEnd: EyeFixationAnchor;
    focalAnchor: EyeFixationAnchor;
  };
  typography: ViewportTypographyScale;
}

/**
 * Dual-Viewport Layout Engine (#2, #28, #29, #30).
 * Mirrors F-Pattern / Z-Pattern anchors cleanly between 16:9 LTR and 9:16 RTL,
 * protects vertical TikTok/Shorts overlays, and maintains >= 30% cognitive whitespace.
 */
export const getViewportLayout = (
  mode: ViewportMode,
  dir: TextDirection,
): ViewportLayoutSpec => {
  const isVertical = mode === "9:16";
  const isRtl = dir === "rtl";
  const width = isVertical ? 1080 : 1920;
  const height = isVertical ? 1920 : 1080;

  const safeZone: ViewportSafeZone = isVertical
    ? {
        top: 168,
        bottom: 336,
        left: 64,
        right: 144,
      }
    : {
        top: 92,
        bottom: 92,
        left: 116,
        right: 116,
      };

  const innerW = width - safeZone.left - safeZone.right;
  const innerH = height - safeZone.top - safeZone.bottom;

  // Enlarged vertical card footprint (~12% boost while preserving TikTok safe bounds & breathing space)
  const maxCardWidth = Math.round(innerW * (isVertical ? 0.98 : 0.88));
  const maxCardHeight = Math.round(innerH * (isVertical ? 0.85 : 0.82));

  const startX = isRtl ? 0.86 : 0.14;
  const endX = isRtl ? 0.14 : 0.86;

  return {
    mode,
    direction: dir,
    isVertical,
    isRtl,
    width,
    height,
    safeZone,
    contentBounds: {
      width: innerW,
      height: innerH,
    },
    minWhitespaceRatio: 0.32,
    maxCardWidth,
    maxCardHeight,
    startEdge: isRtl ? "right" : "left",
    endEdge: isRtl ? "left" : "right",
    textAlign: isRtl ? "right" : "left",
    rowDirection: isRtl ? "row-reverse" : "row",
    eyeAnchors: {
      fTopOrigin: { xPct: startX, yPct: isVertical ? 0.14 : 0.16 },
      fTopHorizon: { xPct: endX, yPct: isVertical ? 0.14 : 0.16 },
      fMidScan: { xPct: startX, yPct: isVertical ? 0.44 : 0.46 },
      zTopStart: { xPct: startX, yPct: isVertical ? 0.16 : 0.18 },
      zTopEnd: { xPct: endX, yPct: isVertical ? 0.16 : 0.18 },
      zBottomStart: { xPct: startX, yPct: isVertical ? 0.72 : 0.8 },
      zBottomEnd: { xPct: endX, yPct: isVertical ? 0.72 : 0.8 },
      focalAnchor: { xPct: 0.5, yPct: isVertical ? 0.46 : 0.5 },
    },
    typography: isVertical
      ? {
          displayPx: isRtl ? 64 : 58,
          heroPx: isRtl ? 78 : 72,
          subheadlinePx: isRtl ? 48 : 46,
          bodyPx: isRtl ? 46 : 46,
          monoPx: 22,
          statPx: 108,
          lineHeightDisplay: isRtl ? 1.32 : 1.12,
          lineHeightBody: isRtl ? 1.48 : 1.44,
        }
      : {
          displayPx: isRtl ? 58 : 56,
          heroPx: isRtl ? 74 : 72,
          subheadlinePx: isRtl ? 30 : 28,
          bodyPx: isRtl ? 25 : 23,
          monoPx: 18,
          statPx: 122,
          lineHeightDisplay: isRtl ? 1.28 : 1.08,
          lineHeightBody: isRtl ? 1.52 : 1.42,
        },
  };
};

/**
 * Deterministic PRNG helper returning [0, 1) from any string seed.
 * Guarantees shard-consistent motion across Remotion render workers.
 */
export const seededUnit = (seedStr: string): number => {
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
};

export const seededSigned = (seedStr: string): number =>
  seededUnit(seedStr) * 2 - 1;

export const seededRange = (
  seedStr: string,
  min: number,
  max: number,
): number => min + seededUnit(seedStr) * (max - min);

export const clampMicroTilt = (deg: number): number =>
  Math.max(-1.4, Math.min(1.4, deg));

export const containsArabicScript = (text: string): boolean =>
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);

export interface BidiStatSegment {
  text: string;
  isNumericLtr: boolean;
}

const ARABIC_REVERSED_STAT_UNIT_RE =
  /^(?:ثانية|ثوان|ثواني|دقيقة|دقائق|ساعة|ساعات|يوم|أيام|ايام|أسبوع|أسابيع|اسبوع|اسابيع|شهر|أشهر|اشهر|سنة|سنوات|عام|أعوام|مرات|مرة|نقطة|نقاط|خطوات|خطوة|علامات|علامة|أخطاء|اخطاء|بالمئة|في المئة)$/;

/**
 * Normalizes number + unit strings for Arabic RTL layouts so combined stat tokens
 * (e.g. "3 ثوان", "10 دقائق", "94%") preserve natural Arabic reading order without
 * reversing units into "ثوان 3".
 */
export const formatRtlStatText = (
  rawValue: string,
  direction: TextDirection = "rtl",
): string => {
  const cleaned = String(rawValue || "")
    .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, "")
    .replace(/٪/g, "%")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (direction !== "rtl" || !containsArabicScript(cleaned)) {
    return cleaned;
  }
  const revMatch = cleaned.match(/^([\u0600-\u06FF\s]+?)\s+([+-]?\d+(?:[.,:/]\d+)?%?)$/);
  if (revMatch) {
    const unitPart = revMatch[1].trim();
    const numPart = revMatch[2].trim();
    if (ARABIC_REVERSED_STAT_UNIT_RE.test(unitPart)) {
      return `${numPart} ${unitPart}`;
    }
  }
  return cleaned
    .replace(/([+-]?\d+(?:[.,:/]\d+)?%?)(?=[\u0600-\u06FF])/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();
};

/**
 * Splits mixed stat text into LTR-isolated numeric clusters and intact Arabic/prose spans
 * so digits never flip while cursive Arabic letters stay unsplit and connected.
 */
export const tokenizeBidiStatSegments = (text: string): BidiStatSegment[] => {
  const clean = String(text || "");
  if (!clean) return [];
  const regex =
    /(#[0-9A-Za-z_-]+|[$€£¥][+-]?\d+(?:[.,]\d+)*(?:[KMBTkmbt])?(?:%|[xX×+])?|[+-]?\d+(?:[.,:/]\d+)*(?:\s*\/\s*\d+(?:,\d+)*)*(?:[KMBTkmbt])?%?(?:[xX×+])?)/g;
  const out: BidiStatSegment[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(clean)) !== null) {
    if (match.index > lastIdx) {
      out.push({ text: clean.slice(lastIdx, match.index), isNumericLtr: false });
    }
    out.push({ text: match[0], isNumericLtr: true });
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < clean.length) {
    out.push({ text: clean.slice(lastIdx), isNumericLtr: false });
  }
  return out;
};

/**
 * Strip vowel harakat & tatweel for clean modern display while preserving Arabic SHADDA (\u0651),
 * preventing verbs like `حوّل` / `تحوّل` from collapsing to `حول` / `تحول`.
 */
export const stripArabicVowelHarakat = (text: string): string =>
  (text || "")
    .replace(/[\u064B-\u0650\u0652-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Strip redundant comparison verdict symbols like `(✕)`, `(✓)`, leading `✕`/`✓` before formatting once.
 */
export const stripComparisonMarkerSymbols = (label: string): string =>
  String(label || "")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/^\s*(?:[✓✔✕✖✗❌✅×]+\s*)+/g, "")
    .replace(/\s*(?:\(\s*[✓✔✕✖✗❌✅×]+\s*\)|\[\s*[✓✔✕✖✗❌✅×]+\s*\]|[✓✔✕✖✗❌✅×]+)\s*$/g, "")
    .replace(/\(\s*[✓✔✕✖✗❌✅×]+\s*\)/g, "")
    .replace(/[✓✔✕✖✗❌✅]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Remove list items that duplicate any card title/heading verbatim or near-verbatim, plus duplicate items.
 */
export const filterDuplicateListItems = (
  items: readonly string[],
  ...headings: Array<string | undefined | null>
): string[] => {
  const normalizeKey = (raw: string): string =>
    String(raw || "")
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
      .replace(/^\s*\d+[.\):\-]\s*/, "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

  const headingKeys = headings.map((h) => normalizeKey(h || "")).filter(Boolean);
  const seenItems = new Set<string>();
  const out: string[] = [];

  for (const raw of items) {
    const clean = stripArabicVowelHarakat(String(raw || ""));
    if (!clean) continue;
    const itemKey = normalizeKey(clean);
    if (!itemKey) continue;
    const matchesHeading = headingKeys.some((hk) => itemKey === hk);
    if (matchesHeading || seenItems.has(itemKey)) continue;
    seenItems.add(itemKey);
    out.push(clean);
  }
  return out;
};

/**
 * Format counter integers with comma grouping (e.g. 1/1,000,000) while keeping 4-digit historical years intact.
 */
export const formatCounterStatNumber = (
  value: number,
  fromVal: number,
  toVal: number,
  unitLabel = "",
  prefix = "",
): string => {
  const rounded = Math.round(value);
  const isFourDigitYearRange =
    Math.min(fromVal, toVal) >= 1000 &&
    Math.max(fromVal, toVal) <= 2150 &&
    Math.abs(toVal - fromVal) <= 300 &&
    !prefix.includes("/") &&
    /(?:عام|سنة|تاريخ|year|since)/i.test(unitLabel || "");
  if (isFourDigitYearRange) {
    return String(rounded);
  }
  if (Math.abs(toVal) >= 10000 || prefix.includes("/") || (Math.abs(rounded) >= 1000 && !isFourDigitYearRange)) {
    return rounded.toLocaleString("en-US");
  }
  return String(rounded);
};

export const ARABIC_STAMP_TRANSLATIONS: Readonly<Record<string, string>> = {
  "KEY EVIDENCE": "دليل محوري",
  UNSOLVED: "لغز مفتوح",
  VERIFIED: "موثّق",
  MYTH: "خرافة",
  "FATAL FLAW": "خلل قاتل",
  EXPOSED: "مكشوف",
  CLASSIFIED: "سري للغاية",
  "CASE DOSSIER": "ملف سري",
  "EXHIBIT A": "مستند أ",
  "GOAL PROXIMITY": "الاقتراب من الهدف",
  VS: "مقابل",
  "COMING NEXT": "في المشهد القادم",
  "BASELINE EXPECTATION": "التقدير المتوقع",
  "ACTUAL REALITY": "الواقع الفعلي",
};

/**
 * Translates English archival stamp/badge defaults cleanly into editorial Arabic
 * when rendering in RTL mode, leaving custom Arabic or LTR labels unchanged.
 */
export const localizeEditorialStamp = (
  label: string,
  direction: TextDirection = "rtl",
): string => {
  const clean = String(label || "").trim();
  if (!clean || direction !== "rtl" || containsArabicScript(clean)) {
    return clean;
  }
  const upper = clean.toUpperCase();
  return ARABIC_STAMP_TRANSLATIONS[upper] ?? clean;
};

export const resolveScenePayload = (
  payload: VisualScenePayload | undefined,
  direction: TextDirection,
): ResolvedVisualScenePayload => {
  const isRtl = direction === "rtl";
  const raw = payload ?? {};

  const baseHeadline =
    raw.headline?.trim() ||
    (isRtl ? "القانون الخفي وراء القرار" : "The Hidden Architecture of Choice");

  const derivedClause = raw.subheadline?.trim() || raw.body?.trim() || baseHeadline;

  const fallbackItems = isRtl
    ? [
        raw.subheadline?.trim() || baseHeadline,
        raw.body?.trim() || baseHeadline,
        raw.quote?.trim() || derivedClause,
      ]
    : [
        raw.subheadline?.trim() || baseHeadline,
        raw.body?.trim() || baseHeadline,
        raw.quote?.trim() || derivedClause,
      ];

  const fallbackTimeline = isRtl
    ? [
        { date: "01", label: baseHeadline, detail: raw.subheadline?.trim() || "" },
        { date: "02", label: raw.body?.trim() || baseHeadline, detail: raw.quote?.trim() || "", highlighted: true },
      ]
    : [
        { date: "01", label: baseHeadline, detail: raw.subheadline?.trim() || "" },
        { date: "02", label: raw.body?.trim() || baseHeadline, detail: raw.quote?.trim() || "", highlighted: true },
      ];

  const compLeftTitle = raw.subheadline?.trim() || baseHeadline;
  const candidateRightTitle = raw.body?.trim() || raw.quote?.trim() || "";
  const compRightTitle =
    candidateRightTitle && candidateRightTitle !== compLeftTitle
      ? candidateRightTitle
      : "";
  const fallbackComparison = isRtl
    ? {
        leftTitle: compLeftTitle,
        leftItems:
          raw.subheadline?.trim() && raw.subheadline.trim() !== compLeftTitle
            ? [raw.subheadline.trim()]
            : [],
        rightTitle: compRightTitle,
        rightItems:
          raw.quote?.trim() && raw.quote.trim() !== compLeftTitle
            ? [raw.quote.trim()]
            : [],
        badge: "مقابل",
      }
    : {
        leftTitle: compLeftTitle,
        leftItems:
          raw.subheadline?.trim() && raw.subheadline.trim() !== compLeftTitle
            ? [raw.subheadline.trim()]
            : [],
        rightTitle: compRightTitle,
        rightItems:
          raw.quote?.trim() && raw.quote.trim() !== compLeftTitle
            ? [raw.quote.trim()]
            : [],
        badge: "VS",
      };

  const headline = baseHeadline;

  return {
    headline,
    subheadline:
      raw.subheadline?.trim() || headline,
    body:
      raw.body?.trim() ||
      raw.subheadline?.trim() ||
      headline,
    eyebrow:
      raw.eyebrow?.trim() ||
      raw.chapterLabel?.trim() ||
      (isRtl ? "السجل الوثائقي" : "BEHAVIORAL DOSSIER"),
    statValue: raw.statValue?.trim() || "",
    statLabel:
      raw.statLabel?.trim() ||
      raw.subheadline?.trim() ||
      headline,
    items:
      Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items.filter((entry) => entry.trim().length > 0)
        : fallbackItems,
    quote:
      raw.quote?.trim() ||
      raw.body?.trim() ||
      headline,
    author:
      raw.author?.trim() ||
      raw.sourceLabel?.trim() ||
      (isRtl ? "مصدر موثق" : "Verified Source"),
    sourceLabel:
      raw.sourceLabel?.trim() ||
      raw.bookTitle?.trim() ||
      (isRtl ? "سجل موثق" : "ARCHIVAL RECORD"),
    mediaUrl: raw.mediaUrl?.trim() ? raw.mediaUrl.trim() : undefined,
    focalPoint:
      raw.focalPoint &&
      typeof raw.focalPoint.x === "number" &&
      typeof raw.focalPoint.y === "number"
        ? { x: raw.focalPoint.x, y: raw.focalPoint.y }
        : undefined,
    comparison: raw.comparison ?? fallbackComparison,
    timeline:
      Array.isArray(raw.timeline) && raw.timeline.length >= 2
        ? raw.timeline
        : fallbackTimeline,
    emphasisWord: raw.emphasisWord?.trim() || "",
    chapterLabel:
      raw.chapterLabel?.trim() ||
      (isRtl ? "الفصل الأول" : "CHAPTER 01"),
    caseNumber: raw.caseNumber?.trim() || "CASE-104B",
    coordinates: raw.coordinates?.trim() || "51.5074° N / 0.1278° W",
    locationLabel:
      raw.locationLabel?.trim() ||
      (isRtl ? "الأرشيف المركزي" : "CENTRAL ARCHIVE"),
    bookTitle:
      raw.bookTitle?.trim() ||
      (isRtl ? "تشريح الإدراك الصامت" : "THE QUIET ARCHITECTURE"),
    bookSubtitle:
      raw.bookSubtitle?.trim() ||
      (isRtl ? "دراسات في السلوك البشري" : "Field Notes on Human Judgment"),
    seed: raw.seed?.trim() || headline,
  };
};
