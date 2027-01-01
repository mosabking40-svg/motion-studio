import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import type { WordTiming } from "../types";
import { WhipZoomTransition } from "../../../motion/CinemaTransitions";
import { WorldCamera3D } from "../../../motion/WorldCamera3D";
import { PaperPeelTransition, TearApartTransition } from "../../../motion/PaperElements";
import {
  AnimatedGaugeStage,
  BlenderHeroStage,
  DepthParallaxStage,
  EditorialSceneStage,
  EvidenceHighlighterStage,
  HeroKineticTypeStage,
  SplitWipeCompareStage,
  VectorPrismStage,
} from "../../../stages";
import { CameraChoreography } from "./CameraChoreography";
import {
  extractAssetDedupKey,
  hasLocationOrHistoricalCue,
  hasNumericStatCue,
  isBannedHallucinatedChecklistPhrase,
  isCitationOrBookGrounded,
  isGenericPlaceholderCardTitle,
  normalizeArabicDisplayTypos,
  type CollageBeatSlice,
} from "./palette";
import { ArchivalDocStage } from "./stages/ArchivalDocStage";
import { BrollCollageStage } from "./stages/BrollCollageStage";
import { ChecklistBeatStage } from "./stages/ChecklistBeatStage";
import { CutoutPropStage } from "./stages/CutoutPropStage";
import {
  InvestigationBoardStage,
  filterValidBoardEvidenceCards,
  type BoardEvidenceCard,
} from "./stages/InvestigationBoardStage";
import {
  StampOverlay,
  WordSyncedDataHUD,
  WordSyncedPercentBadge,
  parseMetricFromArabicText,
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
  /** Carry transition of the previous beat for continuous 3D camera handoff */
  prevCarryTransition?: NonNullable<CollageBeatSlice["carryTransition"]>;
  /** Pre-computed 30fps vocal RMS envelope exported from prosody_cuts.py */
  voiceRms30fps?: ReadonlyArray<number> | null;
  /** Number of 180° shutter motion-blur samples passed to WorldCamera3D (`6` default for vertical Shorts). */
  motionBlurSamples?: number;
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

/**
 * Builds verified InvestigationBoard evidence cards ONLY from explicit structured evidence
 * objects carrying REAL distinct `imageUrl`s + complete 2–4 word concept labels.
 * PERMANENTLY BANS slicing normal sentences into empty text-only fragments (`بسرعة وببطء`, etc.)!
 */
function buildEvidenceCardsFromScene(
  slice: CollageBeatSlice,
  prevAssetKeys: ReadonlyArray<string> = [],
): BoardEvidenceCard[] {
  const { scene } = slice;
  const prevSet = new Set(prevAssetKeys.filter(Boolean));
  const rawList = Array.isArray(scene.evidence_cards) ? scene.evidence_cards : [];
  if (rawList.length < 2) return [];

  const mapped: BoardEvidenceCard[] = rawList
    .map((item, idx) => ({
      id: String(item.id || `${scene.id}-ev-${idx}`),
      label: buildCompleteEvidenceHeadline(item.label || "", 4, ""),
      subtitle: item.subtitle,
      imageUrl: String(item.imageUrl || item.image_url || "").trim() || null,
    }))
    .filter((c) => Boolean(c.imageUrl && !prevSet.has(extractAssetDedupKey(c.imageUrl))));

  return filterValidBoardEvidenceCards(mapped);
}

export type ActiveMicroAccent = "none" | "stamp" | "pop_number" | "cross_out" | "draw_circle";

/**
 * Enforces max 1 micro-accent (`stamp` OR `pop_number` OR `cross_out` OR `draw_circle`)
 * on screen at any instant using strict priority arbitration.
 */
export function resolveActiveMicroAccent(
  slice: CollageBeatSlice,
  hasVisibleCutoutAsset: boolean,
): { kind: ActiveMicroAccent; triggerLocalFrame?: number } {
  const events = Array.isArray(slice.events) ? slice.events : [];
  const findEventFrame = (action: string): number | undefined => {
    const ev = events.find((e) => e.action === action);
    if (!ev || typeof ev.trigger_frame !== "number") return undefined;
    return Math.max(0, ev.trigger_frame - slice.startFrame);
  };

  if (slice.stampText) {
    return { kind: "stamp", triggerLocalFrame: findEventFrame("stamp") };
  }
  if (slice.detectedPercent && slice.stageKind !== "data_hud") {
    return { kind: "pop_number", triggerLocalFrame: findEventFrame("pop_number") };
  }
  const crossFrame = findEventFrame("cross_out");
  if (crossFrame !== undefined) {
    return { kind: "cross_out", triggerLocalFrame: crossFrame };
  }
  const circleFrame = findEventFrame("draw_circle");
  if (circleFrame !== undefined && hasVisibleCutoutAsset && slice.stageKind === "cutout_prop" && slice.allowHandCircle !== false) {
    return { kind: "draw_circle", triggerLocalFrame: circleFrame };
  }
  if (hasVisibleCutoutAsset && slice.stageKind === "cutout_prop" && slice.allowHandCircle === true) {
    return { kind: "draw_circle" };
  }
  return { kind: "none" };
}

/**
 * Renders a single 2.5s–4.0s sentence-level beat slice on Athar Studio's Dark Paper-Collage Engine.
 * - Routes empty/invalid `checklist_beat` or `investigation_board` slices straight to `CutoutPropStage` / `BrollCollageStage`
 * - Enforces max 1 micro-accent (`stamp` OR `pop_number` OR `cross_out` OR `draw_circle`) per beat
 * - Never renders mid-screen frozen spoken phrases
 */
export const CollageBeatRenderer: React.FC<CollageBeatRendererProps> = ({
  slice,
  beatGlobalIndex,
  sceneWords,
  fps,
  fallbackMediaUrl,
  prevAssetKeys = [],
  prevCarryTransition = "cut_on_motion",
  voiceRms30fps = null,
  motionBlurSamples,
}) => {
  void voiceRms30fps;
  const beatLocalFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const effectiveMotionBlurSamples = isLandscape
    ? 1
    : Math.max(1, Math.min(12, Math.round(motionBlurSamples ?? 6)));
  const { scene } = slice;
  const rawTextCandidate = String(
    slice.overrideDisplayText ||
      scene.display_text ||
      scene.displayText ||
      scene.narration ||
      scene.narration_text ||
      (scene as { text?: string }).text ||
      "",
  ).trim();
  const displayText = normalizeArabicDisplayTypos(rawTextCandidate);
  // Keep prop tag grounded: never freeze an unmentioned book title or scientific-source label on screen!
  const groundedBookTitle =
    scene.bookTitle && isCitationOrBookGrounded(scene.bookTitle, displayText)
      ? normalizeArabicDisplayTypos(String(scene.bookTitle).trim())
      : null;
  const shortPropLabel = !isLandscape || slice.isClosingQuestion ? null : groundedBookTitle;
  const slamLocalFrame = slice.stampText
    ? resolveStampSlamFrame(slice.stampText, sceneWords, slice.startFrame, fps)
    : null;
  const prevSet = new Set(prevAssetKeys.filter(Boolean));
  const rawEffectiveMedia = slice.mediaUrl || fallbackMediaUrl || null;
  const dedupedEffectiveMedia =
    rawEffectiveMedia && prevSet.has(extractAssetDedupKey(rawEffectiveMedia))
      ? slice.mediaUrl || null
      : rawEffectiveMedia;
  const inheritedFallbackUrl =
    !slice.cutoutUrl && !dedupedEffectiveMedia && !slice.videoUrl
      ? slice.fallbackAssetUrl || rawEffectiveMedia || null
      : null;
  const effectiveMedia = dedupedEffectiveMedia || inheritedFallbackUrl;
  const effectiveFallbackFraming =
    !slice.cutoutUrl && !dedupedEffectiveMedia && Boolean(inheritedFallbackUrl)
      ? slice.fallbackFraming || "zoom_crop"
      : undefined;

  const validBoardCards = buildEvidenceCardsFromScene(slice, prevAssetKeys);
  const validChecklistItems = (Array.isArray(slice.checklistItems) ? slice.checklistItems : []).filter(
    (item) => String(item || "").trim().length >= 4 && !isBannedHallucinatedChecklistPhrase(item),
  );
  const hasVisibleCutoutAsset = Boolean(slice.cutoutUrl || effectiveMedia);
  const isComparisonBeat = Boolean(scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel);
  const hasGroundedDataHud =
    isComparisonBeat ||
    (hasNumericStatCue({
      ...scene,
      display_text: displayText,
      displayText,
    }) &&
      Boolean(parseMetricFromArabicText(displayText, scene.statData, scene.kineticAccent)));
  const effectiveStageKind =
    slice.stageKind === "checklist_beat" && validChecklistItems.length < 2
      ? slice.videoUrl
        ? "broll_video"
        : "cutout_prop"
      : slice.stageKind === "investigation_board" && validBoardCards.length < 2
        ? slice.videoUrl
          ? "broll_video"
          : "cutout_prop"
        : slice.stageKind === "data_hud" && !hasGroundedDataHud
          ? slice.videoUrl
            ? "broll_video"
            : "cutout_prop"
          : slice.stageKind;
  const isBlender3DReady = Boolean(
    !isLandscape &&
      slice.blender3d?.ready === true &&
      slice.blender3d.video_url,
  );
  const isDepth3DReady = Boolean(
    !isLandscape &&
      !isBlender3DReady &&
      effectiveStageKind === "cutout_prop" &&
      slice.isEditorialSceneFull &&
      slice.depth3d?.ready === true &&
      slice.depth3d.fg_url &&
      slice.depth3d.bg_inpaint_url,
  );
  const isFullBleedShortMedia =
    !isLandscape && (isBlender3DReady || isDepth3DReady || effectiveStageKind === "broll_video" || (effectiveStageKind === "cutout_prop" && slice.isEditorialSceneFull));
  const isProgrammaticCleanStage =
    effectiveStageKind === "hero_kinetic" ||
    effectiveStageKind === "gauge_barrier" ||
    effectiveStageKind === "vector_prism" ||
    effectiveStageKind === "split_wipe" ||
    effectiveStageKind === "evidence_highlighter";
  // Zero floating corner stamps & zero duplicate percent badges on vertical Shorts!
  const effectiveSliceForAccent =
    !isLandscape || isProgrammaticCleanStage || (isComparisonBeat && effectiveStageKind === "data_hud")
      ? {
          ...slice,
          stageKind: effectiveStageKind,
          stampText: !isLandscape || isProgrammaticCleanStage || (isComparisonBeat && effectiveStageKind === "data_hud") ? null : slice.stampText,
          detectedPercent: !isLandscape ? null : slice.detectedPercent,
        }
      : { ...slice, stageKind: effectiveStageKind };
  const microAccent = resolveActiveMicroAccent(effectiveSliceForAccent, hasVisibleCutoutAsset);

  // Enforce exact verbatim alignment between ArchivalDocStage excerpt and actual spoken narration!
  const docExcerptText = (() => {
    if (slice.overrideDisplayText) return slice.overrideDisplayText;
    const rawQ = normalizeArabicDisplayTypos(String(scene.quoteText || "").trim());
    if (!rawQ) return displayText;
    const normForEq = (t: string) =>
      t
        .replace(/[\u064B-\u065F\u0670\u0640«»"'.,،؛:!؟—–…]/g, "")
        .replace(/[أإآ]/g, "ا")
        .replace(/ة/g, "ه")
        .replace(/\s+/g, " ")
        .trim();
    const qN = normForEq(rawQ);
    const dN = normForEq(displayText);
    if (!dN) return rawQ;
    return qN === dN || dN.includes(qN) ? rawQ : displayText;
  })();
  const docTitleGrounded =
    groundedBookTitle ||
    (scene.dossierTag && isCitationOrBookGrounded(scene.dossierTag, displayText) ? scene.dossierTag : null) ||
    "ملف أثر الأرشيفي";

  const renderStage = () => {
    switch (effectiveStageKind) {
      case "blender_hero":
        return (
          <BlenderHeroStage
            blenderMeta={slice.blender3d}
            depthMeta={slice.depth3d}
            fallbackMediaUrl={effectiveMedia}
            durationFrames={slice.durationFrames}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            seedKey={`${slice.id}-${beatGlobalIndex}`}
            focalX={slice.focalX}
            focalY={slice.focalY}
            entryMomentum={slice.entryMomentum}
            wordImpulses={slice.wordImpulses}
            textBehindSubject={slice.textBehindSubject}
          />
        );
      case "hero_kinetic":
        return (
          <HeroKineticTypeStage
            displayText={displayText}
            fallbackText={displayText}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            durationFrames={slice.durationFrames}
            highlightWords={slice.highlightWords}
            mediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
            isOpeningHook={beatGlobalIndex === 0}
            layoutContract={slice.motionSpec?.layout_contract}
          />
        );
      case "evidence_highlighter":
        return (
          <EvidenceHighlighterStage
            lines={slice.evidenceHighlighter?.lines ?? slice.motionSpec?.lines}
            sourceLabel={slice.evidenceHighlighter?.source_label ?? slice.motionSpec?.source_label}
            fallbackText={displayText}
            durationFrames={slice.durationFrames}
            mediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
          />
        );
      case "gauge_barrier":
        return (
          <AnimatedGaugeStage
            initialPct={Number(slice.motionSpec?.initial_pct ?? slice.detectedPercent?.value ?? 0)}
            finalPct={slice.motionSpec?.final_pct}
            barrierLabelAr={slice.motionSpec?.barrier_label_ar}
            fallbackText={displayText}
            breakOnWord={slice.motionSpec?.break_on_word}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            durationFrames={slice.durationFrames}
            mediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
          />
        );
      case "vector_prism":
        return (
          <VectorPrismStage
            nodes={slice.motionSpec?.nodes ?? []}
            edges={slice.motionSpec?.edges}
            morphFrom={slice.motionSpec?.morph_from}
            morphTo={slice.motionSpec?.morph_to}
            activeIndex={slice.motionSpec?.active_index}
            activeIndexEnd={slice.motionSpec?.active_index_end}
            durationFrames={slice.durationFrames}
            fallbackText={displayText}
            mediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
          />
        );
      case "split_wipe":
        if (scene.comparisonData?.sideALabel || scene.comparisonData?.sideBLabel || !isLandscape) {
          return (
            <SplitWipeCompareStage
              comparisonData={scene.comparisonData}
              fallbackText={displayText}
              durationFrames={slice.durationFrames}
              mediaUrl={effectiveMedia}
              bgBlurUrl={slice.bgBlurUrl}
            />
          );
        }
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
      case "checklist_beat":
        return (
          <ChecklistBeatStage
            items={validChecklistItems}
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
        if (isBlender3DReady && slice.blender3d) {
          return (
            <BlenderHeroStage
              blenderMeta={slice.blender3d}
              depthMeta={slice.depth3d}
              fallbackMediaUrl={effectiveMedia}
              durationFrames={slice.durationFrames}
              sceneStartFrame={slice.startFrame}
              accent={slice.accent}
              seedKey={`${slice.id}-${beatGlobalIndex}`}
              focalX={slice.focalX}
              focalY={slice.focalY}
              entryMomentum={slice.entryMomentum}
              wordImpulses={slice.wordImpulses}
              textBehindSubject={slice.textBehindSubject}
            />
          );
        }
        if (isDepth3DReady && slice.depth3d) {
          return (
            <DepthParallaxStage
              depthMeta={slice.depth3d}
              fallbackMediaUrl={effectiveMedia}
              durationFrames={slice.durationFrames}
              sceneStartFrame={slice.startFrame}
              accent={slice.accent}
              seedKey={`${slice.id}-${beatGlobalIndex}`}
              entryMomentum={slice.entryMomentum}
              wordImpulses={slice.wordImpulses}
              textBehindSubject={slice.textBehindSubject}
            />
          );
        }
        if (!isLandscape && effectiveMedia && !slice.cutoutUrl) {
          return (
            <EditorialSceneStage
              mediaUrl={effectiveMedia}
              alt={shortPropLabel || "editorial scene"}
              durationFrames={slice.durationFrames}
              sceneStartFrame={slice.startFrame}
              seedKey={`${slice.id}-${beatGlobalIndex}`}
              accent={slice.accent}
              focalX={slice.focalX}
              focalY={slice.focalY}
              entryMomentum={slice.entryMomentum}
              wordImpulses={slice.wordImpulses}
            />
          );
        }
        return (
          <CutoutPropStage
            cutoutUrl={slice.cutoutUrl}
            fallbackMediaUrl={effectiveMedia}
            fallbackFraming={effectiveFallbackFraming}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
            propLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            seedIndex={beatGlobalIndex}
            isPowerHook={beatGlobalIndex === 0 || Boolean(slice.isClosingQuestion)}
            shotSize={slice.shotSize}
            showHandCircle={isLandscape && microAccent.kind === "draw_circle"}
            showHandCrossX={isLandscape && microAccent.kind === "cross_out"}
            accentStartFrame={microAccent.triggerLocalFrame}
            isEditorialSceneFull={slice.isEditorialSceneFull || !isLandscape}
            focalX={slice.focalX}
            focalY={slice.focalY}
            voiceRms30fps={voiceRms30fps}
          />
        );
      case "broll_video":
        return (
          <BrollCollageStage
            videoUrl={slice.videoUrl}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            accent={slice.accent}
            plateLabel={isLandscape ? shortPropLabel : null}
            durationFrames={slice.durationFrames}
            clipMaxSec={slice.clipMaxSec}
            framed={isLandscape && beatGlobalIndex % 2 === 1}
            focalX={slice.focalX}
            focalY={slice.focalY}
          />
        );
      case "archival_doc":
        return (
          <ArchivalDocStage
            docTitle={docTitleGrounded}
            excerpt={docExcerptText}
            authorName={
              scene.authorName && isCitationOrBookGrounded(scene.authorName, displayText)
                ? scene.authorName
                : null
            }
            highlightWords={slice.highlightWords}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            sourceStamp=""
            durationFrames={slice.durationFrames}
          />
        );
      case "investigation_board":
        return (
          <InvestigationBoardStage
            cards={validBoardCards}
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
          <CutoutPropStage
            cutoutUrl={slice.cutoutUrl}
            fallbackMediaUrl={effectiveMedia}
            fallbackFraming={effectiveFallbackFraming}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
            propLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            seedIndex={beatGlobalIndex}
            shotSize={slice.shotSize}
            showHandCircle={isLandscape && microAccent.kind === "draw_circle"}
            showHandCrossX={isLandscape && microAccent.kind === "cross_out"}
            accentStartFrame={microAccent.triggerLocalFrame}
            isEditorialSceneFull={slice.isEditorialSceneFull || !isLandscape}
            focalX={slice.focalX}
            focalY={slice.focalY}
            voiceRms30fps={voiceRms30fps}
          />
        );
    }
  };

  const carryTransition = slice.carryTransition ?? "cut_on_motion";
  const enableWhipZoom = !isLandscape && !isProgrammaticCleanStage && beatGlobalIndex > 0;
  const stageContent =
    carryTransition === "paper_peel" && beatGlobalIndex > 0 && !enableWhipZoom ? (
      <PaperPeelTransition localFrame={beatLocalFrame} durationFrames={12} direction="rtl">
        {renderStage()}
      </PaperPeelTransition>
    ) : (
      <WhipZoomTransition
        durationFrames={slice.durationFrames}
        beatIndex={beatGlobalIndex}
        enabled={enableWhipZoom}
        entryMomentum={slice.entryMomentum}
      >
        {renderStage()}
      </WhipZoomTransition>
    );

  return (
    <AbsoluteFill
      data-collage-beat-id={slice.id}
      data-stage-kind={isBlender3DReady ? "blender_hero" : effectiveStageKind}
      data-blender-3d={isBlender3DReady ? "true" : "false"}
      data-depth-3d={isDepth3DReady ? "true" : "false"}
      data-active-micro-accent={microAccent.kind}
      data-shot-size={slice.shotSize}
      data-transition={slice.transitionKind}
      data-carry-transition={carryTransition}
    >
      <WorldCamera3D
        beatIndex={beatGlobalIndex}
        beatStartFrame={slice.startFrame}
        beatDurationFrames={slice.durationFrames}
        carryTransition={carryTransition}
        prevCarryTransition={prevCarryTransition}
        focalX={slice.focalX}
        focalY={slice.focalY}
        lockHorizontalCenter={isProgrammaticCleanStage}
        lockFullBleedOverscan={isFullBleedShortMedia}
        motionBlurSamples={effectiveMotionBlurSamples}
        shutterAngle={180}
      >
        <CameraChoreography
          beatIndex={beatGlobalIndex}
          transitionKind={isFullBleedShortMedia ? "cut" : slice.transitionKind}
          shotSize={slice.shotSize}
          durationFrames={slice.durationFrames}
          accent={slice.accent}
          shakeFrame={slamLocalFrame}
          focalX={slice.focalX}
          focalY={slice.focalY}
          lockHorizontalCenter={isProgrammaticCleanStage}
          lockFullBleed={isFullBleedShortMedia}
          lockNeutralForDepth3D={isDepth3DReady || isBlender3DReady}
        >
          {stageContent}
        </CameraChoreography>
      </WorldCamera3D>

      {carryTransition === "tear_apart" && beatGlobalIndex > 0 ? (
        <TearApartTransition localFrame={beatLocalFrame} durationFrames={11} />
      ) : null}

      {/* Auto-triggered word-synced spoken percentage HUD badge (landscape only — Shorts use full-screen AnimatedGaugeStage!) */}
      {isLandscape && microAccent.kind === "pop_number" && slice.detectedPercent ? (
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

      {/* Bold Arabic Archival Stamp (landscape master only — ZERO tilted corner stamps on vertical Shorts!) */}
      {isLandscape && microAccent.kind === "stamp" && slice.stampText ? (
        <StampOverlay
          stampText={slice.stampText}
          accent={slice.stampText === "حقيقة" || slice.stampText === "مؤكد" || slice.stampText === "دليل" ? "gold" : "crimson"}
          sceneWords={sceneWords}
          sceneStartFrame={slice.startFrame}
          fallbackLocalFrame={microAccent.triggerLocalFrame}
        />
      ) : null}
    </AbsoluteFill>
  );
};
