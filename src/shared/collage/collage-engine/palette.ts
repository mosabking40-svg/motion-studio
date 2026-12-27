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
  | "checklist_beat";

export interface DetectedSpokenPercent {
  value: number;
  triggerPhrase: string;
  unitLabel?: string;
}

export type CollageTransitionKind = "whip_pan" | "zoom_punch" | "zoom_out_grid";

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
  accent: "gold" | "crimson";
  stationLabel: string;
  highlightWords: string[];
  stampText: string | null;
  cutoutUrl: string | null;
  bgBlurUrl: string | null;
  videoUrl: string | null;
  mediaUrl: string | null;
  activeMotionBeat?: MotionBeatSpec;
  /** Optional text override when a long closing quote + rhetorical question is split into two distinct beats */
  overrideDisplayText?: string;
  /** True on the dedicated kinetic outro question beat split off from a closing quote card */
  isClosingQuestion?: boolean;
  /** Numbered archival checklist items when stageKind === "checklist_beat" */
  checklistItems?: string[];
  /** Concise header for checklist_beat (e.g., "ملف سري • 4 علامات") */
  checklistTitle?: string;
  /** Auto-detected spoken percentage/stat cue for non-obstructive word-synced HUD badge */
  detectedPercent?: DetectedSpokenPercent | null;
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

  // Match trailing Arabic/English question sentence starting with a question lead word or after a clause break
  const qMatch = txt.match(
    /^(.{10,}?)(?:[\s.!…—–]+)((?:هل|لماذا|ماذا|كيف|من|أين|متى|أتعتقد|أتظن|أليست|أليس)\s+[^؟?]{6,}[؟?])$/,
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
  "هو", "هي", "هم", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي", "الذين",
  "مع", "قد", "كان", "كانت", "لم", "لن", "أو", "او", "ثم", "كما", "كل",
  "عند", "دون", "بعد", "قبل", "بين", "حتى", "حتي", "بها", "فيه", "منه", "له", "لها",
  "به", "عنها", "عنه", "فيها", "عليها", "عليه", "إليها", "إليه", "منها", "لهم",
  "هنا", "هناك", "أي", "اي", "إذا", "اذا", "لو", "كي", "لكن", "ولكن",
]);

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
    return filtered.slice(0, 4);
  }
  const phrase = String(scene.highlightPhrase || scene.hookKeyword || "").trim();
  if (phrase) {
    return filterHighlightWords(phrase.split(/\s+/)).slice(0, 3);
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
      return { value: val, triggerPhrase: digitMatch[1], unitLabel: "من القرارات" };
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

/**
 * Extracts 3–4 discrete checklist items from explicit structured fields (`checklist_items`,
 * `dossier_items`, `steps`) OR from an enumerated Arabic comma/colon list in narration.
 */
export function extractChecklistItemsFromScene(scene: VideoSceneSpec): string[] {
  const cleanItem = (raw: string): string =>
    normalizeArabicDisplayTypos(String(raw || ""))
      .replace(/^[\s\-–—•*\d.):]+/, "")
      .replace(/^[وف](?=(?:ال|تكرار|نسيان|الشراء|الاعتقاد|تجاهل|عدم|فقدان|التفكير))/, "")
      .replace(/[.،؛:!؟]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

  if (Array.isArray(scene.checklist_items) && scene.checklist_items.length >= 3) {
    return scene.checklist_items.map(cleanItem).filter(Boolean).slice(0, 4);
  }
  const tpl = String(scene.template || "").trim().toLowerCase();
  if (Array.isArray(scene.dossier_items) && (scene.dossier_items.length >= 3 || (tpl === "pause_dossier" && scene.dossier_items.length >= 2))) {
    return scene.dossier_items.map(cleanItem).filter(Boolean).slice(0, 4);
  }
  if (Array.isArray(scene.steps) && scene.steps.length >= 3) {
    return scene.steps.map(cleanItem).filter(Boolean).slice(0, 4);
  }

  // Detect spoken 3–4 item Arabic enumeration (e.g., "الشراء التلقائي دون حاجة، تكرار نفس الأخطاء المهنية، نسيان تفاصيل الطريق، والاعتقاد بأنك تملك كل الأجوبة")
  const txt = normalizeArabicDisplayTypos(
    String(scene.display_text || scene.displayText || scene.narration || "").trim(),
  );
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
  const uniqueItems = expanded.filter((it, idx) => it.length >= 5 && expanded.indexOf(it) === idx);
  if (uniqueItems.length >= 3 && (hasIntroCue || uniqueItems.length >= 4 || bodyAfterColon !== txt)) {
    return uniqueItems.slice(0, 4);
  }
  return [];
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
  if (scene.statData && (scene.statData.value !== undefined || scene.statData.to !== undefined || scene.statData.target !== undefined)) {
    return true;
  }
  if (scene.kineticAccent?.type === "counter" && typeof scene.kineticAccent.to === "number" && scene.kineticAccent.to !== 0) {
    return true;
  }
  if (scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) {
    return true;
  }
  const txt = String(scene.display_text || scene.displayText || scene.narration || "");
  if (extractArabicSpokenPercentage(txt) !== null) {
    return true;
  }
  return /\b\d+(?:[.,]\d+)?\s*(?:%|٪|x|X|×|\$|€|سنة|عام|يوم|ساعة|مليون|ألف)?/.test(txt);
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
 * Strictly guarantees NO blank text-only dot-matrix dead screens.
 */
export function selectCollageStageKind(
  scene: VideoSceneSpec,
  sceneIndex: number,
  beatIndex = 0,
): CollageStageKind {
  const { cutoutUrl, videoUrl } = resolveSceneMediaUrls(scene);
  const rawMode = String(scene.collage_visual_mode || scene.visual_mode || "").trim().toLowerCase();
  const tpl = String(scene.template || "").trim().toLowerCase();

  // First honor explicit Step 2 media availability on alternating fast beats
  if (beatIndex === 0) {
    if ((rawMode === "broll_video" || videoUrl) && videoUrl) return "broll_video";
    if ((rawMode === "cutout_prop" || cutoutUrl) && cutoutUrl) return "cutout_prop";
    if (tpl === "stat_timeline" || tpl === "comparison" || tpl === "animated_data_visual") {
      return "data_hud";
    }
    if (tpl === "document_highlighter" || tpl === "peak_quote" || tpl === "book_reveal" || scene.quoteText) {
      return "archival_doc";
    }
    if (tpl === "pause_dossier" || tpl === "practical" || (scene.dossier_items && scene.dossier_items.length > 0)) {
      return "investigation_board";
    }
    if (sceneIndex % 4 === 1 && hasNumericStatCue(scene)) return "data_hud";
    if (sceneIndex % 3 === 1) return "archival_doc";
    if (sceneIndex % 3 === 2) return "investigation_board";
    return "cutout_prop";
  }

  // Subsequent 3.5s-4.5s sub-beats rotate cleanly across live collage stages
  const rotation: CollageStageKind[] = [];
  if (cutoutUrl) rotation.push("cutout_prop");
  if (videoUrl) rotation.push("broll_video");
  rotation.push("archival_doc", "investigation_board");
  if (hasNumericStatCue(scene)) rotation.push("data_hud");

  return rotation[(sceneIndex + beatIndex) % rotation.length] ?? "archival_doc";
}

export function resolveCollageTransition(
  scene: VideoSceneSpec | undefined,
  beatGlobalIdx: number,
  prev: CollageTransitionKind | null,
): CollageTransitionKind {
  if (beatGlobalIdx <= 0) return "zoom_punch";
  const raw = String(scene?.transition || "").trim().toLowerCase();
  let next: CollageTransitionKind;
  if (raw === "punch_zoom" || raw === "zoom_punch") {
    next = "zoom_punch";
  } else if (raw === "whip_pan") {
    next = "whip_pan";
  } else if (beatGlobalIdx % 3 === 2) {
    next = "zoom_out_grid";
  } else {
    next = beatGlobalIdx % 2 === 1 ? "whip_pan" : "zoom_punch";
  }
  if (next === prev) {
    const seq: CollageTransitionKind[] = ["whip_pan", "zoom_punch", "zoom_out_grid"];
    return seq[(seq.indexOf(next) + 1) % seq.length];
  }
  return next;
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
  let lastStation = "";
  const antiRepeatRotation: CollageStageKind[] = [
    "archival_doc",
    "investigation_board",
    "cutout_prop",
    "broll_video",
    "data_hud",
  ];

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
      scene.statData && (scene.statData.suffix === "%" || scene.statData.suffix === "٪") && Number(scene.statData.value ?? scene.statData.to) > 0
        ? { value: Number(scene.statData.value ?? scene.statData.to), triggerPhrase: String(scene.statData.value ?? scene.statData.to), unitLabel: scene.statData.unitLabel }
        : null
    );

    const urls = resolveSceneMediaUrls(scene);
    const accent = resolveAccentHex(scene, sceneIdx);
    const stationLabel = resolveStationLabel(scene, sceneIdx, scenes.length, lastStation || undefined);
    lastStation = stationLabel;
    const highlightWords = extractHighlightWords(scene);
    const stampRaw = scene.stamp_text ?? scene.stampText ?? null;
    const stampText = typeof stampRaw === "string" && stampRaw.trim().length > 0 ? stampRaw.trim() : null;

    // Dedicated cohesive ChecklistBeatStage for 3–4 item Arabic enumerations (prevents 3x recycled book loops!)
    if (isChecklistScene) {
      const transitionKind = resolveCollageTransition(scene, slices.length, lastTransition);
      lastTransition = transitionKind;
      const prevSlice = slices[slices.length - 1];
      const dupMedia = prevSlice && urls.mediaUrl && (urls.mediaUrl === prevSlice.mediaUrl || extractAssetDedupKey(urls.mediaUrl) === extractAssetDedupKey(prevSlice.mediaUrl));
      const dupVideo = prevSlice && urls.videoUrl && urls.videoUrl === prevSlice.videoUrl;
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
        accent,
        stationLabel,
        highlightWords,
        stampText,
        cutoutUrl: null,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: dupVideo ? null : urls.videoUrl,
        mediaUrl: dupMedia ? null : urls.mediaUrl,
        activeMotionBeat: scene.motion_beats?.[0],
        checklistItems,
        checklistTitle,
        detectedPercent,
      });
      return;
    }

    const combinedQuoteCandidate =
      scene.quoteText && displayFull && !displayFull.includes(scene.quoteText.replace(/[«»]/g, "").trim().slice(0, 12))
        ? `${scene.quoteText} ${displayFull}`
        : displayFull || scene.quoteText || "";
    const splitClosing = isLastScene || Boolean(scene.quoteText)
      ? splitQuoteAndClosingQuestion(combinedQuoteCandidate)
      : { quotePart: combinedQuoteCandidate, questionPart: null };
    const hasSplitClosingQuestion = Boolean(splitClosing.questionPart && sceneDurSec > 4.2);

    const isComparisonScene =
      Boolean(scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) ||
      String(scene.template || "").trim().toLowerCase() === "comparison";
    const isQuoteOrDocScene =
      Boolean(scene.quoteText) ||
      String(scene.template || "").trim().toLowerCase() === "peak_quote" ||
      String(scene.template || "").trim().toLowerCase() === "document_highlighter";

    // Strict beat pacing:
    // - Closing quote + rhetorical question ALWAYS splits so quote card never freezes 7s
    // - ArchivalDocStage & comparison beats strictly capped at <= 4.5s
    const subCount = hasSplitClosingQuestion
      ? Math.max(2, Math.ceil(sceneDurSec / 4.5))
      : isComparisonScene || isQuoteOrDocScene
        ? Math.max(1, Math.ceil(sceneDurSec / 4.5))
        : sceneDurSec > 4.8
          ? Math.max(2, Math.round(sceneDurSec / 3.9))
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

      const transitionKind = resolveCollageTransition(scene, slices.length, lastTransition);
      lastTransition = transitionKind;

      const isQuestionOutroBeat = hasSplitClosingQuestion && bi === subCount - 1;
      let stageKind = hasSplitClosingQuestion && bi === 0
        ? "archival_doc"
        : isQuestionOutroBeat
          ? (urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : "investigation_board")
          : selectCollageStageKind(scene, sceneIdx, bi);

      // Hard anti-freeze cap: never leave archival_doc running past 4.5s or repeating back-to-back on split closing beats
      if (bi > 0 && isQuoteOrDocScene && stageKind === "archival_doc") {
        stageKind = urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : "investigation_board";
      }

      // Hard consecutive asset deduplication: NEVER repeat the exact same videoUrl / mediaUrl / cutoutUrl in 2 consecutive slices!
      const prevSlice = slices.length > 0 ? slices[slices.length - 1] : null;
      let effVideoUrl = urls.videoUrl;
      let effMediaUrl = urls.mediaUrl;
      let effCutoutUrl = urls.cutoutUrl;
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

        if (stageKind === "broll_video" && !effVideoUrl) {
          stageKind = detectedPercent
            ? "data_hud"
            : effCutoutUrl
              ? "cutout_prop"
              : "investigation_board";
        } else if (stageKind === "cutout_prop" && !effCutoutUrl && !effMediaUrl) {
          stageKind = effVideoUrl
            ? "broll_video"
            : detectedPercent
              ? "data_hud"
              : "investigation_board";
        }
      }

      // Anti-repetition lock: same stage template NEVER repeats more than twice consecutively
      const len = slices.length;
      if (!isQuestionOutroBeat && len >= 2 && slices[len - 1].stageKind === stageKind && slices[len - 2].stageKind === stageKind) {
        const candidates = antiRepeatRotation.filter((cand) => {
          if (cand === stageKind) return false;
          if (cand === "broll_video" && !effVideoUrl) return false;
          if (cand === "cutout_prop" && !effCutoutUrl && !effMediaUrl) return false;
          if (cand === "data_hud" && !hasNumericStatCue(scene)) return false;
          return true;
        });
        stageKind = candidates[(sceneIdx + bi) % Math.max(1, candidates.length)] ?? "investigation_board";
      }

      // Final guard: cap any individual archival_doc beat strictly at <= 4.5s
      if (stageKind === "archival_doc" && bEnd - bStart > maxDocFrames) {
        const docEnd = bStart + maxDocFrames;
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
          accent,
          stationLabel,
          highlightWords,
          stampText: bi === 0 ? stampText : null,
          cutoutUrl: effCutoutUrl,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: effVideoUrl,
          mediaUrl: effMediaUrl,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: hasSplitClosingQuestion && bi === 0 ? splitClosing.quotePart : undefined,
          detectedPercent,
        });
        const altStage: CollageStageKind =
          effCutoutUrl || effMediaUrl ? "cutout_prop" : effVideoUrl ? "broll_video" : "investigation_board";
        slices.push({
          id: `${scene.id}-b${bi}-tail`,
          scene,
          sceneIndex: sceneIdx,
          beatIndex: bi,
          startFrame: docEnd,
          endFrame: bEnd,
          durationFrames: Math.max(1, bEnd - docEnd),
          stageKind: altStage,
          transitionKind: resolveCollageTransition(scene, slices.length, transitionKind),
          accent: accent === "gold" ? "crimson" : "gold",
          stationLabel,
          highlightWords,
          stampText: null,
          cutoutUrl: null,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: null,
          mediaUrl: null,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: splitClosing.questionPart ?? undefined,
          isClosingQuestion: Boolean(splitClosing.questionPart),
          detectedPercent,
        });
        continue;
      }

      slices.push({
        id: `${scene.id}-b${bi}`,
        scene,
        sceneIndex: sceneIdx,
        beatIndex: bi,
        startFrame: bStart,
        endFrame: Math.max(bStart + 1, bEnd),
        durationFrames: Math.max(1, bEnd - bStart),
        stageKind,
        transitionKind,
        accent: isQuestionOutroBeat ? (accent === "gold" ? "crimson" : "gold") : accent,
        stationLabel,
        highlightWords,
        stampText: bi === 0 ? stampText : null,
        cutoutUrl: effCutoutUrl,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: effVideoUrl,
        mediaUrl: effMediaUrl,
        activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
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
      });
    }
  });

  // Always re-index Short station labels sequentially (1, 2, 3...) and carry forward the last valid label
  if (options.isVertical) {
    return reindexShortStationLabels(slices);
  }
  let carryStation = "المحطة 1: الفخ";
  return slices.map((sl) => {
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
