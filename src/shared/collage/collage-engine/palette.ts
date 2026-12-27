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
  | "data_hud";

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
  const txt = String(scene.display_text || scene.displayText || "");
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

/**
 * Splits episode scenes into crisp 3.0s–4.5s visual collage beats on the infinite canvas.
 * - Caps comparison beats strictly at <= 4.5s
 * - Enforces anti-repetition: the exact same `stageKind` NEVER repeats more than twice consecutively
 * - Alternates camera moves (`whip_pan`, `zoom_punch`, `zoom_out_grid`)
 */
export function buildCollageBeatTimeline(
  scenes: ReadonlyArray<VideoSceneSpec>,
  timings: Pick<VideoTimings, "scenes">,
  fps: number,
  durationInFrames: number,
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
    const displayFull = String(scene.display_text || scene.displayText || scene.narration || "").trim();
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
    const urls = resolveSceneMediaUrls(scene);
    const accent = resolveAccentHex(scene, sceneIdx);
    const stationLabel = resolveStationLabel(scene, sceneIdx, scenes.length, lastStation || undefined);
    lastStation = stationLabel;
    const highlightWords = extractHighlightWords(scene);
    const stampRaw = scene.stamp_text ?? scene.stampText ?? null;
    const stampText = typeof stampRaw === "string" && stampRaw.trim().length > 0 ? stampRaw.trim() : null;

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

      // Anti-repetition lock: same stage template NEVER repeats more than twice consecutively
      const len = slices.length;
      if (!isQuestionOutroBeat && len >= 2 && slices[len - 1].stageKind === stageKind && slices[len - 2].stageKind === stageKind) {
        const candidates = antiRepeatRotation.filter((cand) => {
          if (cand === stageKind) return false;
          if (cand === "broll_video" && !urls.videoUrl) return false;
          if (cand === "cutout_prop" && !urls.cutoutUrl && !urls.mediaUrl) return false;
          if (cand === "data_hud" && !hasNumericStatCue(scene)) return false;
          return true;
        });
        stageKind = candidates[(sceneIdx + bi) % Math.max(1, candidates.length)] ?? "archival_doc";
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
          cutoutUrl: urls.cutoutUrl,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: urls.videoUrl,
          mediaUrl: urls.mediaUrl,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: hasSplitClosingQuestion && bi === 0 ? splitClosing.quotePart : undefined,
        });
        const altStage: CollageStageKind =
          urls.cutoutUrl || urls.mediaUrl ? "cutout_prop" : urls.videoUrl ? "broll_video" : "investigation_board";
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
          cutoutUrl: urls.cutoutUrl,
          bgBlurUrl: urls.bgBlurUrl,
          videoUrl: urls.videoUrl,
          mediaUrl: urls.mediaUrl,
          activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
          overrideDisplayText: splitClosing.questionPart ?? undefined,
          isClosingQuestion: Boolean(splitClosing.questionPart),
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
        cutoutUrl: urls.cutoutUrl,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: urls.videoUrl,
        mediaUrl: urls.mediaUrl,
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
      });
    }
  });

  return slices;
}

export function shouldUseDarkPaperCollage(scenes: ReadonlyArray<VideoSceneSpec>): boolean {
  if (!Array.isArray(scenes) || scenes.length === 0) return false;
  return true;
}
