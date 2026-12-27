import React from "react";
import { AbsoluteFill } from "remotion";
import type { WordTiming } from "../types";
import { CameraChoreography } from "./CameraChoreography";
import {
  extractAssetDedupKey,
  hasLocationOrHistoricalCue,
  isGenericPlaceholderCardTitle,
  normalizeArabicDisplayTypos,
  type CollageBeatSlice,
} from "./palette";
import { ArchivalDocStage } from "./stages/ArchivalDocStage";
import { BrollCollageStage } from "./stages/BrollCollageStage";
import { ChecklistBeatStage } from "./stages/ChecklistBeatStage";
import { CutoutPropStage } from "./stages/CutoutPropStage";
import { InvestigationBoardStage, type BoardEvidenceCard } from "./stages/InvestigationBoardStage";
import {
  StampOverlay,
  WordSyncedDataHUD,
  WordSyncedPercentBadge,
  resolveStampSlamFrame,
} from "./stages/WordSyncedDataHUD";

export interface CollageBeatRendererProps {
  slice: CollageBeatSlice;
  beatGlobalIndex: number;
  sceneWords: WordTiming[];
  fps: number;
  fallbackMediaUrl?: string | null;
  /** Asset dedup keys from the immediately preceding collage slice so consecutive beats never repeat visuals */
  prevAssetKeys?: ReadonlyArray<string>;
}

const DANGLING_EVIDENCE_TAIL_WORDS = new Set([
  "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "بأن", "كيف", "لماذا",
  "هل", "ما", "ماذا", "متى", "أين", "عندما", "بينما", "التي", "الذي", "الذين",
  "هذا", "هذه", "ذلك", "تلك", "مع", "قد", "كان", "كانت", "لم", "لن", "أو", "او", "أم", "ام",
  "ثم", "بل", "كما", "كل", "دون", "بعد", "قبل", "بين", "حتى", "عند", "إلا", "الا", "حين",
  "غير", "مثل", "نحو", "حول", "ضد", "لأن", "لان", "إذا", "اذا", "لو", "يسرق",
  "تسرق", "يهرب", "يكشف", "يجعل", "تجعلك", "يمنع", "يبدأ", "تبدأ", "و", "ف",
]);

/**
 * Produces a complete, grammatically intact 2–5 word Arabic evidence headline.
 * NEVER hard-slices mid-sentence onto dangling prepositions/verbs (e.g. `... يهرب دماغك من`).
 */
export function buildCompleteEvidenceHeadline(
  rawText: string,
  maxWords = 5,
  fallback = "نقطة التحول",
): string {
  const cleaned = String(rawText || "")
    .replace(/[«»"'`()\[\]{}]/g, " ")
    .replace(/^المحطة\s*\d+\s*[:\-—–]?\s*/i, "")
    .replace(/^(?:هذا الكتاب يكشف|في الحقيقة|تخيل أن|تخيل ان|دعنا نرى)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;

  const clauses = cleaned
    .split(/[،,.؛:!؟—–…]+/)
    .map((c) => c.trim())
    .filter((c) => c.split(/\s+/).filter(Boolean).length >= 2);

  const pickFromWords = (words: string[]): string => {
    const trimmed = words.slice();
    if (trimmed.length > maxWords) {
      // Only take up to maxWords if the trailing word isn't a dangling connector/preposition.
      // Otherwise prefer dropping trailing dangling words down to >= 2 complete words.
      const sliced = trimmed.slice(0, maxWords);
      while (sliced.length > 0 && DANGLING_EVIDENCE_TAIL_WORDS.has(sliced[sliced.length - 1])) {
        sliced.pop();
      }
      if (sliced.length >= 2) return sliced.join(" ");
      // Keep the full short clause cleanly if it's still readable (<= 8 words) so wrapping handles it intact
      if (trimmed.length <= 8) return trimmed.join(" ");
      return fallback;
    }
    while (trimmed.length > 0 && DANGLING_EVIDENCE_TAIL_WORDS.has(trimmed[trimmed.length - 1])) {
      trimmed.pop();
    }
    return trimmed.length >= 2 ? trimmed.join(" ") : "";
  };

  for (const cl of clauses) {
    const words = cl.split(/\s+/).filter(Boolean);
    const candidate = pickFromWords(words);
    if (candidate && candidate !== fallback) return candidate;
  }
  const allWords = cleaned.split(/\s+/).filter(Boolean);
  return pickFromWords(allWords) || (cleaned.split(/\s+/).length === 1 && cleaned.length >= 3 ? cleaned : fallback);
}

/**
 * Synthesizes a concrete 2–4 word concept/author/stat evidence title (e.g. `تيموثي ويلسون • 90%`).
 * Strictly rejects banned generic placeholders (`الدليل`, `دليل`, `مشهد`, `نص`, `عنصر`).
 */
export function buildConcreteEvidenceCardTitle(slice: CollageBeatSlice): string {
  const { scene } = slice;
  const rawText = normalizeArabicDisplayTypos(
    String(slice.overrideDisplayText || scene.display_text || scene.displayText || scene.narration || "").trim(),
  );
  const pctBadge = slice.detectedPercent ? `${Math.round(slice.detectedPercent.value)}%` : "";

  const candidates = [
    scene.hookHeadline,
    scene.secondaryText,
    scene.authorName,
    scene.bookTitle,
    scene.station_label,
  ];
  for (const cand of candidates) {
    const clean = normalizeArabicDisplayTypos(String(cand || "").trim())
      .replace(/^المحطة\s*\d+\s*[:\-—–]?\s*/i, "")
      .trim();
    if (clean && !isGenericPlaceholderCardTitle(clean)) {
      const built = buildCompleteEvidenceHeadline(clean, 4, "");
      if (built && !isGenericPlaceholderCardTitle(built)) {
        return pctBadge && !built.includes(pctBadge) ? `${built} • ${pctBadge}` : built;
      }
    }
  }

  // Extract explicit author/researcher name mentioned in narration (e.g. "تيموثي ويلسون")
  const namedMatch = rawText.match(/(?:دراسة|تجربة|كتاب|العالم|الباحث|الدكتور)\s+([\u0600-\u06FF]{3,}(?:\s+[\u0600-\u06FF]{3,}){0,1})/);
  if (namedMatch) {
    const who = namedMatch[1].trim();
    if (!isGenericPlaceholderCardTitle(who)) {
      return pctBadge ? `${who} • ${pctBadge}` : who;
    }
  }

  const fromText = buildCompleteEvidenceHeadline(rawText, 4, "");
  if (fromText && !isGenericPlaceholderCardTitle(fromText)) {
    return pctBadge && !fromText.includes(pctBadge) ? `${fromText} • ${pctBadge}` : fromText;
  }
  return pctBadge ? `مؤشر حاسم • ${pctBadge}` : "الفرضية المركزية";
}

function buildEvidenceCardsFromScene(
  slice: CollageBeatSlice,
  fallbackMediaUrl?: string | null,
  prevAssetKeys: ReadonlyArray<string> = [],
): BoardEvidenceCard[] {
  const { scene } = slice;
  const cards: BoardEvidenceCard[] = [];
  const prevSet = new Set(prevAssetKeys.filter(Boolean));
  const pickDistinctImg = (...cands: Array<string | null | undefined>): string | null => {
    for (const c of cands) {
      const clean = String(c || "").trim();
      if (!clean) continue;
      if (prevSet.has(extractAssetDedupKey(clean))) continue;
      return clean;
    }
    return null;
  };
  const mainImg = pickDistinctImg(slice.cutoutUrl, slice.mediaUrl, fallbackMediaUrl);

  if (scene.dossier_items && scene.dossier_items.length > 0) {
    scene.dossier_items.slice(0, 3).forEach((item, idx) => {
      const h = buildCompleteEvidenceHeadline(item, 5, "محور أساسي");
      cards.push({
        id: `${scene.id}-d-${idx}`,
        label: isGenericPlaceholderCardTitle(h) ? `محور 0${idx + 1}` : h,
        imageUrl: idx === 0 ? mainImg : null,
      });
    });
    return cards;
  }

  if (scene.steps && scene.steps.length > 0) {
    scene.steps.slice(0, 3).forEach((step, idx) => {
      const h = buildCompleteEvidenceHeadline(step, 5, "خطوة عملية");
      cards.push({
        id: `${scene.id}-st-${idx}`,
        label: isGenericPlaceholderCardTitle(h) ? `خطوة 0${idx + 1}` : h,
        imageUrl: idx === 0 ? mainImg : null,
      });
    });
    return cards;
  }

  if (scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) {
    return [
      { id: `${scene.id}-a`, label: buildCompleteEvidenceHeadline(scene.comparisonData.sideALabel, 5), subtitle: scene.comparisonData.sideAText, imageUrl: mainImg },
      { id: `${scene.id}-b`, label: buildCompleteEvidenceHeadline(scene.comparisonData.sideBLabel, 5), subtitle: scene.comparisonData.sideBText },
    ];
  }

  const concreteTitle = buildConcreteEvidenceCardTitle(slice);
  const excerpt = normalizeArabicDisplayTypos(
    String(slice.overrideDisplayText || scene.display_text || scene.displayText || scene.narration || "").trim(),
  );
  const parts = excerpt
    .split(/[،,.؛:!؟—–]/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 6 && !isGenericPlaceholderCardTitle(p));

  cards.push({
    id: `${scene.id}-ev-0`,
    label: concreteTitle,
    imageUrl: mainImg,
  });
  const p1 = buildCompleteEvidenceHeadline(parts[0] || excerpt, 5, "القراءة الخفية");
  cards.push({
    id: `${scene.id}-ev-1`,
    label: isGenericPlaceholderCardTitle(p1) ? "القراءة الخفية" : p1,
  });
  if (parts[1]) {
    const p2 = buildCompleteEvidenceHeadline(parts[1], 5, "الخلاصة العملية");
    cards.push({
      id: `${scene.id}-ev-2`,
      label: isGenericPlaceholderCardTitle(p2) ? "الخلاصة العملية" : p2,
    });
  }
  return cards;
}

/**
 * Renders a single 3.5s–4.5s beat slice on Athar Studio's Dark Paper-Collage Engine.
 * Dispatches cleanly across all 6 specialized collage stages + overlays `StampOverlay`
 * and non-obstructive word-synced `WordSyncedPercentBadge` over live visuals.
 */
export const CollageBeatRenderer: React.FC<CollageBeatRendererProps> = ({
  slice,
  beatGlobalIndex,
  sceneWords,
  fps,
  fallbackMediaUrl,
  prevAssetKeys = [],
}) => {
  const { scene } = slice;
  const displayText = normalizeArabicDisplayTypos(
    String(slice.overrideDisplayText || scene.display_text || scene.displayText || scene.narration || "").trim(),
  );
  const shortPropLabel = slice.isClosingQuestion
    ? "السؤال الحاسم"
    : normalizeArabicDisplayTypos(String(scene.hookHeadline || scene.secondaryText || scene.bookTitle || "").trim()) || null;
  const slamLocalFrame = slice.stampText
    ? resolveStampSlamFrame(slice.stampText, sceneWords, slice.startFrame, fps)
    : null;
  const prevSet = new Set(prevAssetKeys.filter(Boolean));
  const rawEffectiveMedia = slice.mediaUrl || fallbackMediaUrl || null;
  const effectiveMedia =
    rawEffectiveMedia && prevSet.has(extractAssetDedupKey(rawEffectiveMedia)) ? null : rawEffectiveMedia;

  const renderStage = () => {
    switch (slice.stageKind) {
      case "checklist_beat":
        return (
          <ChecklistBeatStage
            items={slice.checklistItems ?? []}
            title={slice.checklistTitle}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            durationFrames={slice.durationFrames}
          />
        );
      case "cutout_prop":
        return (
          <CutoutPropStage
            cutoutUrl={slice.cutoutUrl}
            fallbackMediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
            propLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            seedIndex={beatGlobalIndex}
            isPowerHook={beatGlobalIndex === 0 || Boolean(slice.isClosingQuestion)}
          />
        );
      case "broll_video":
        return (
          <BrollCollageStage
            videoUrl={slice.videoUrl}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            accent={slice.accent}
            plateLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            framed={beatGlobalIndex % 2 === 1}
          />
        );
      case "archival_doc":
        return (
          <ArchivalDocStage
            docTitle={scene.bookTitle || scene.dossierTag || "ملف أثر الأرشيفي"}
            excerpt={slice.overrideDisplayText || scene.quoteText || displayText}
            authorName={scene.authorName || null}
            highlightWords={slice.highlightWords}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            sourceStamp={slice.stationLabel}
            durationFrames={slice.durationFrames}
          />
        );
      case "investigation_board":
        return (
          <InvestigationBoardStage
            cards={buildEvidenceCardsFromScene(slice, effectiveMedia, prevAssetKeys)}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            showMapPlate={hasLocationOrHistoricalCue(scene)}
            mapLabel={scene.chapterTitle || slice.stationLabel}
            durationFrames={slice.durationFrames}
          />
        );
      case "data_hud":
        return (
          <WordSyncedDataHUD
            statData={scene.statData}
            kineticAccent={scene.kineticAccent}
            comparisonData={scene.comparisonData}
            fallbackText={displayText}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            cutoutUrl={slice.cutoutUrl}
            withCanvasBackdrop
            durationFrames={slice.durationFrames}
          />
        );
      default:
        return (
          <ArchivalDocStage
            docTitle="ملف أثر الأرشيفي"
            excerpt={displayText}
            highlightWords={slice.highlightWords}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            durationFrames={slice.durationFrames}
          />
        );
    }
  };

  return (
    <AbsoluteFill data-collage-beat-id={slice.id} data-stage-kind={slice.stageKind}>
      <CameraChoreography
        beatIndex={beatGlobalIndex}
        transitionKind={slice.transitionKind}
        durationFrames={slice.durationFrames}
        accent={slice.accent}
        shakeFrame={slamLocalFrame}
      >
        {renderStage()}
      </CameraChoreography>

      {/* Auto-triggered word-synced spoken percentage HUD badge (e.g. `90%` / `تسعين بالمائة`) */}
      {slice.detectedPercent && slice.stageKind !== "data_hud" ? (
        <WordSyncedPercentBadge
          value={slice.detectedPercent.value}
          triggerPhrase={slice.detectedPercent.triggerPhrase}
          label={slice.detectedPercent.unitLabel}
          sceneWords={sceneWords}
          sceneStartFrame={slice.startFrame}
          durationFrames={slice.durationFrames}
          accent={slice.accent}
        />
      ) : null}

      {/* Bold Arabic Archival Stamp slammed OVER active collage visuals */}
      {slice.stampText ? (
        <StampOverlay
          stampText={slice.stampText}
          accent={slice.stampText === "حقيقة" || slice.stampText === "مؤكد" || slice.stampText === "دليل" ? "gold" : "crimson"}
          sceneWords={sceneWords}
          sceneStartFrame={slice.startFrame}
        />
      ) : null}
    </AbsoluteFill>
  );
};
