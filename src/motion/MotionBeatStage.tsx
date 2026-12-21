import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { AnimatedScale } from "./AnimatedScale";
import { CameraRig } from "./CameraRig";
import { CrashCurve } from "./CrashCurve";
import { DivergenceChart } from "./DivergenceChart";
import { FlyingDocuments } from "./FlyingDocuments";
import { FocusCallout } from "./FocusCallout";
import { FlowArrows } from "./FlowArrows";
import { KineticCounter, isValidNonZeroCounterValue } from "./KineticCounter";
import { KineticQuote } from "./KineticQuote";
import { LivingCanvas } from "./LivingCanvas";
import { MarkerHighlight } from "./MarkerHighlight";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  formatCleanHeadline,
  isEnglishStyleMetadata,
  isStopWordOrFragment,
  renderMotionBidiText,
  resolveBeatTriggerFrame,
  sanitizeSemanticLabel,
  type MotionBeatSpec,
  type MotionChartPoint,
  type MotionDocumentItem,
  type MotionFlowNode,
  type MotionScaleSide,
  type MotionSplitContrastItem,
} from "./palette";
import { SplitContrast } from "./SplitContrast";

export interface MotionBeatStageProps {
  beats: MotionBeatSpec[];
  sceneStartSec?: number;
  sceneDurationFrames: number;
  displayText?: string;
  imageSrc?: string | null;
  videoSrc?: string | null;
  focalPoint?: { x: number; y: number } | null;
  /** True when scene belongs to `viral_spinoffs` or `clip_worthy` — locks focal visuals in central 9:16 band in 16:9 */
  clipSafe?: boolean;
  /** Optional seed for camera & LivingCanvas particles */
  seedKey?: string;
  /** Is first scene (controls opaque entry transition) */
  isFirstScene?: boolean;
  /** Optional `music_drop_sec` relative to scene or timeline */
  musicDropFrame?: number | null;
}

const asStr = (val: unknown, fallback = ""): string =>
  typeof val === "string" ? val : typeof val === "number" ? String(val) : fallback;

const asFiniteNum = (val: unknown): number | null => {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[,٬\s%$€£¥+]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const asNum = (val: unknown, fallback = 0): number => asFiniteNum(val) ?? fallback;

const hasValidChartPoints = (raw: unknown): raw is MotionChartPoint[] =>
  Array.isArray(raw) &&
  raw.filter((p) => {
    if (typeof p === "number") return Number.isFinite(p);
    if (p && typeof p === "object") {
      const v = (p as { value?: unknown }).value;
      return typeof v === "number" && Number.isFinite(v);
    }
    return false;
  }).length >= 2;

const hasValidFlowNodes = (raw: unknown): raw is Array<string | MotionFlowNode> => {
  if (!Array.isArray(raw)) return false;
  const good = raw.filter((n) => {
    const lbl = typeof n === "string" ? n : (n as MotionFlowNode | null)?.label;
    return typeof lbl === "string" && !isEnglishStyleMetadata(lbl) && !isStopWordOrFragment(lbl);
  });
  return good.length >= 2;
};

/**
 * Validate whether a motion beat holds real, non-zero topic-bound payload data for its mode.
 * Prevents broken `0` counters, empty charts, or fabricated financial defaults from rendering.
 */
export function isRenderableBeatPayload(beat: MotionBeatSpec): boolean {
  const payload = (beat.visual_payload || {}) as Record<string, unknown>;
  switch (beat.visual_mode) {
    case "kinetic_counter": {
      const toNum = asFiniteNum(payload.to_value);
      const dispOverride = asStr(payload.display_override) || undefined;
      return isValidNonZeroCounterValue(toNum, dispOverride);
    }
    case "crash_curve":
      return hasValidChartPoints(payload.points);
    case "divergence_chart":
      return (
        hasValidChartPoints(payload.series_a) &&
        hasValidChartPoints(payload.series_b) &&
        Boolean(cleanArabicMotionText(asStr(payload.label_a)) && cleanArabicMotionText(asStr(payload.label_b)))
      );
    case "animated_scale": {
      const leftObj = payload.left_side as MotionScaleSide | undefined;
      const rightObj = payload.right_side as MotionScaleSide | undefined;
      const leftLbl = asStr(leftObj?.label || payload.left_label);
      const rightLbl = asStr(rightObj?.label || payload.right_label);
      return Boolean(
        leftLbl && rightLbl && !isStopWordOrFragment(leftLbl) && !isStopWordOrFragment(rightLbl),
      );
    }
    case "flow_arrows":
      return hasValidFlowNodes(payload.nodes);
    case "flying_documents": {
      const docs = Array.isArray(payload.documents) ? (payload.documents as MotionDocumentItem[]) : [];
      return docs.some((d) => d && typeof d.title === "string" && d.title.trim().length > 0);
    }
    case "split_contrast": {
      const items = Array.isArray(payload.items) ? (payload.items as MotionSplitContrastItem[]) : [];
      return items.length === 2 && Boolean(items[0]?.label?.trim() && items[1]?.label?.trim());
    }
    case "marker_highlight":
      return Boolean(cleanArabicMotionText(asStr(payload.excerpt)));
    case "focus_callout": {
      const lbl = asStr(payload.label);
      return Boolean(lbl && !isEnglishStyleMetadata(lbl) && !isStopWordOrFragment(lbl));
    }
    case "kinetic_quote":
      return Boolean(cleanArabicMotionText(asStr(payload.quote_text)));
    case "classical_broll":
    default:
      return Boolean(cleanArabicMotionText(asStr(payload.subject)) && !isEnglishStyleMetadata(asStr(payload.subject)));
  }
}

export interface ScheduledMotionBeat {
  beat: MotionBeatSpec;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  triggerFrame: number;
}

/**
 * Build a strictly sorted, gap-free contiguous beat schedule covering `[0, sceneDurationFrames)`.
 * Guarantees ZERO unmapped empty dust screens across 100% of every scene's duration.
 */
export function buildContiguousBeatSchedule(
  beats: MotionBeatSpec[],
  sceneStartSec: number,
  sceneDurationFrames: number,
  fps: number,
): ScheduledMotionBeat[] {
  const safeDur = Math.max(1, Math.round(sceneDurationFrames));
  if (!Array.isArray(beats) || beats.length === 0) return [];
  const safeFps = Math.max(1, fps);
  const perBeatFallback = Math.max(Math.round(1.6 * safeFps), Math.round(safeDur / beats.length));

  const entries = beats
    .map((beat, origIdx) => {
      const rawStart = resolveBeatTriggerFrame(beat, sceneStartSec, safeFps, origIdx * perBeatFallback);
      return {
        beat,
        origIdx,
        rawStart: Math.min(Math.max(0, safeDur - 1), rawStart),
      };
    })
    .sort((a, b) => a.rawStart - b.rawStart || a.origIdx - b.origIdx);

  // Enforce strict monotonic non-overlapping start frames, anchored at frame 0
  const starts: number[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (i === 0) {
      starts.push(0);
    } else {
      const prev = starts[i - 1];
      const maxAllowed = Math.max(prev, safeDur - (entries.length - i));
      const candidate = Math.max(prev + 1, entries[i].rawStart);
      starts.push(Math.min(candidate, maxAllowed));
    }
  }

  return entries.map((entry, idx) => {
    const startFrame = starts[idx];
    const endFrame = idx < entries.length - 1 ? Math.max(startFrame + 1, starts[idx + 1]) : safeDur;
    return {
      beat: entry.beat,
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
      triggerFrame: entry.rawStart,
    };
  });
}

/**
 * Extracts local frames where micro-camera-shake shock impacts should trigger
 * (e.g. `crash_curve`, `flying_documents` stamp slam, negative shock `kinetic_counter`).
 */
export function extractBeatShockFrames(
  beats: MotionBeatSpec[],
  sceneStartSec: number,
  fps: number,
): number[] {
  const frames: number[] = [];
  for (let i = 0; i < beats.length; i += 1) {
    const b = beats[i];
    if (
      b.visual_mode === "crash_curve" ||
      b.visual_mode === "flying_documents" ||
      (b.visual_mode === "kinetic_counter" && b.visual_payload?.polarity === "negative")
    ) {
      frames.push(resolveBeatTriggerFrame(b, sceneStartSec, fps, i * Math.round(fps * 2.2)));
    }
  }
  return frames;
}

/**
 * Orchestrates a scene's `motion_beats[]` array synced precisely to Prompt 1's millisecond `trigger_sec`.
 * Eliminates dead static frames across all 11 official `visual_mode`s on top of `LivingCanvas` + `CameraRig`.
 */
export const MotionBeatStage: React.FC<MotionBeatStageProps> = ({
  beats,
  sceneStartSec = 0,
  sceneDurationFrames,
  displayText = "",
  imageSrc,
  videoSrc,
  focalPoint,
  clipSafe = false,
  seedKey = "motion-stage",
  isFirstScene = false,
  musicDropFrame = null,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const schedule = useMemo(
    () => buildContiguousBeatSchedule(beats, sceneStartSec, sceneDurationFrames, safeFps),
    [beats, sceneStartSec, sceneDurationFrames, safeFps],
  );

  let activeIdx = 0;
  for (let i = 0; i < schedule.length; i += 1) {
    if (frame >= schedule[i].startFrame) {
      activeIdx = i;
    }
  }
  const active = schedule[activeIdx];
  const shockFrames = useMemo(
    () => extractBeatShockFrames(beats, sceneStartSec, safeFps),
    [beats, sceneStartSec, safeFps],
  );

  // If no motion beats exist, render an always-alive kinetic quote / classical B-roll stage
  if (!active) {
    return (
      <CameraRig
        durationFrames={sceneDurationFrames}
        seedKey={seedKey}
        isFirstScene={isFirstScene}
        musicDropFrame={musicDropFrame}
      >
        <LivingCanvas
          imageSrc={imageSrc}
          videoSrc={videoSrc}
          focalPoint={focalPoint}
          durationFrames={sceneDurationFrames}
          scrimOpacity={0.44}
          seedKey={seedKey}
        >
          {displayText ? (
            <KineticQuote quoteText={displayText} durationFrames={sceneDurationFrames} clipSafe={clipSafe} />
          ) : null}
        </LivingCanvas>
      </CameraRig>
    );
  }

  const { beat, triggerFrame } = active;
  const payload = (beat.visual_payload || {}) as Record<string, unknown>;
  const mode = beat.visual_mode;
  const beatImage =
    asStr(payload.media_url || payload.mediaUrl || payload.image_url || payload.imageUrl || "") ||
    imageSrc;
  const beatVideo =
    asStr(payload.video_url || payload.videoUrl || payload.broll_url || payload.brollUrl || "") ||
    videoSrc;
  const payloadFocalRaw = payload.focal_point as { x?: number; y?: number } | undefined;
  const beatFocal =
    payloadFocalRaw && typeof payloadFocalRaw.x === "number" && typeof payloadFocalRaw.y === "number"
      ? { x: payloadFocalRaw.x, y: payloadFocalRaw.y }
      : focalPoint;
  const localTriggerInBeat = Math.max(0, Math.min(Math.max(0, active.durationFrames - 12), triggerFrame - active.startFrame));
  const effectiveTrigger =
    localTriggerInBeat === 0
      ? Math.min(Math.round(0.28 * safeFps), Math.floor(active.durationFrames * 0.25))
      : Math.min(localTriggerInBeat, Math.max(0, Math.floor(active.durationFrames * 0.4)));
  const hasMediaAsset = Boolean(beatImage || beatVideo);

  const renderFallbackInsight = (): React.ReactNode => {
    const rawCandidate =
      asStr(payload.quote_text) ||
      asStr(payload.excerpt) ||
      asStr(payload.subject) ||
      asStr(payload.title) ||
      asStr(payload.label) ||
      displayText;
    const safeInsight = isEnglishStyleMetadata(rawCandidate)
      ? formatCleanHeadline(displayText, 12, 92)
      : formatCleanHeadline(rawCandidate, 12, 92) || formatCleanHeadline(displayText, 12, 92);
    if (safeInsight) {
      const highlightCandidates = [beat.trigger_word]
        .filter((w) => w && !isEnglishStyleMetadata(w) && !isStopWordOrFragment(w));
      if (activeIdx % 2 === 1 && safeInsight.split(/\s+/).length >= 4 && highlightCandidates.length > 0) {
        return (
          <MarkerHighlight
            excerpt={safeInsight}
            highlightWords={highlightCandidates}
            markerColor={payload.polarity === "negative" ? "red" : "gold"}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      }
      return (
        <KineticQuote
          quoteText={safeInsight}
          accentWord={highlightCandidates[0] || undefined}
          accentTone={payload.polarity === "negative" ? "red" : "gold"}
          triggerFrame={0}
          durationFrames={active.durationFrames}
          clipSafe={clipSafe}
        />
      );
    }
    return (
      <KineticQuote
        quoteText={displayText || "تأمل في ما وراء القرار"}
        triggerFrame={0}
        durationFrames={active.durationFrames}
        clipSafe={clipSafe}
      />
    );
  };

  const isFocusMode = mode === "focus_callout";
  const targetCoordsRaw = payload.target_coords as { x?: number; y?: number } | undefined;
  const focusTarget =
    isFocusMode && targetCoordsRaw && typeof targetCoordsRaw.x === "number" && typeof targetCoordsRaw.y === "number"
      ? { x: targetCoordsRaw.x, y: targetCoordsRaw.y }
      : null;

  const mood: "obsidian" | "gold" | "tension" =
    mode === "crash_curve" || mode === "divergence_chart" || payload.polarity === "negative"
      ? "tension"
      : mode === "kinetic_quote" || mode === "classical_broll" || mode === "focus_callout"
        ? "gold"
        : "obsidian";

  const renderPrimitive = (): React.ReactNode => {
    if (!isRenderableBeatPayload(beat)) {
      return renderFallbackInsight();
    }
    switch (mode) {
      case "crash_curve":
        return (
          <CrashCurve
            points={payload.points as MotionChartPoint[] | undefined}
            title={formatCleanHeadline(asStr(payload.title || payload.label), 7, 56)}
            accentLabel={asStr(payload.accent_label || payload.peak_label || payload.note)}
            peakLabel={asStr(payload.peak_label) || undefined}
            dropPercent={typeof payload.drop_percent === "number" ? payload.drop_percent : undefined}
            unit={asStr(payload.unit)}
            prefix={asStr(payload.prefix)}
            triggerFrame={Math.max(Math.round(0.45 * safeFps), effectiveTrigger)}
            durationFrames={active.durationFrames}
            clipSafe={clipSafe}
          />
        );
      case "divergence_chart":
        return (
          <DivergenceChart
            seriesA={payload.series_a as Array<MotionChartPoint | number> | undefined}
            seriesB={payload.series_b as Array<MotionChartPoint | number> | undefined}
            labelA={asStr(payload.label_a)}
            labelB={asStr(payload.label_b)}
            gapLabel={asStr(payload.gap_label)}
            ratioLabel={asStr(payload.ratio_label) || undefined}
            title={formatCleanHeadline(asStr(payload.title || payload.label), 7, 56) || undefined}
            triggerFrame={effectiveTrigger}
            durationFrames={active.durationFrames}
            clipSafe={clipSafe}
          />
        );
      case "animated_scale": {
        const leftLabelFlat = asStr(payload.left_label);
        const rightLabelFlat = asStr(payload.right_label);
        const leftSideObj =
          (payload.left_side as MotionScaleSide | undefined) ??
          { label: leftLabelFlat, weight: asNum(payload.left_weight, 70), polarity: "positive" };
        const rightSideObj =
          (payload.right_side as MotionScaleSide | undefined) ??
          { label: rightLabelFlat, weight: asNum(payload.right_weight, 30), polarity: "negative" };
        return (
          <AnimatedScale
            leftSide={leftSideObj}
            rightSide={rightSideObj}
            year={asStr(payload.counter_label || payload.year) || undefined}
            note={asStr(payload.note || payload.label) || undefined}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      }
      case "flow_arrows":
        return (
          <FlowArrows
            nodes={payload.nodes as Array<string | MotionFlowNode> | undefined}
            bidirectional={Boolean(payload.bidirectional)}
            title={formatCleanHeadline(asStr(payload.title || payload.label), 7, 56) || undefined}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      case "flying_documents": {
        const rawStamp = asStr(payload.stamp_label || payload.stampLabel || "وثيقة مرجعية");
        const safeStamp = sanitizeSemanticLabel(rawStamp, "وثيقة مرجعية", 3);
        const isNegativeStamp =
          payload.stamp_color === "red" ||
          payload.stamp_tone === "red" ||
          /انهيار|باطل|ملغى|مرفوض/.test(safeStamp);
        return (
          <FlyingDocuments
            documents={payload.documents as MotionDocumentItem[] | undefined}
            stampLabel={safeStamp}
            stampTone={payload.stamp_color === "gold" || payload.stamp_tone === "gold" ? "gold" : isNegativeStamp ? "red" : "gold"}
            triggerFrame={Math.max(Math.round(0.35 * safeFps), effectiveTrigger)}
            clipSafe={clipSafe}
          />
        );
      }
      case "kinetic_counter": {
        const toNum = asFiniteNum(payload.to_value);
        const dispOverride = asStr(payload.display_override) || undefined;
        if (!isValidNonZeroCounterValue(toNum, dispOverride)) {
          return renderFallbackInsight();
        }
        return (
          <KineticCounter
            fromValue={asNum(payload.from_value, 0)}
            toValue={toNum ?? 1}
            unit={asStr(payload.unit)}
            label={asStr(payload.label) || undefined}
            prefix={asStr(payload.prefix)}
            suffix={asStr(payload.suffix)}
            displayOverride={dispOverride}
            isYear={typeof payload.is_year === "boolean" ? payload.is_year : undefined}
            tone={payload.polarity === "negative" ? "red" : payload.polarity === "positive" ? "emerald" : "gold"}
            triggerFrame={effectiveTrigger}
            durationFrames={active.durationFrames}
            clipSafe={clipSafe}
          />
        );
      }
      case "marker_highlight":
        return (
          <MarkerHighlight
            excerpt={formatCleanHeadline(asStr(payload.excerpt, displayText), 14, 110)}
            highlightWords={Array.isArray(payload.highlight_words) ? (payload.highlight_words as string[]) : [beat.trigger_word]}
            sourceLabel={asStr(payload.source_label) || undefined}
            year={asStr(payload.year) || undefined}
            markerColor={payload.marker_color === "red" ? "red" : "gold"}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      case "focus_callout":
        return (
          <FocusCallout
            label={asStr(payload.label, beat.trigger_word)}
            note={asStr(payload.note) || undefined}
            targetCoords={focusTarget ?? { x: 52, y: 42 }}
            ringTone={payload.ring_color === "red" ? "red" : "gold"}
            triggerFrame={effectiveTrigger}
          />
        );
      case "split_contrast": {
        const rawItems = Array.isArray(payload.items) ? (payload.items as MotionSplitContrastItem[]) : [];
        if (rawItems.length !== 2) return renderFallbackInsight();
        const pair: [MotionSplitContrastItem, MotionSplitContrastItem] = [rawItems[0], rawItems[1]];
        return (
          <SplitContrast
            items={pair}
            title={formatCleanHeadline(asStr(payload.title), 7, 56) || undefined}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      }
      case "kinetic_quote":
        return (
          <KineticQuote
            quoteText={formatCleanHeadline(asStr(payload.quote_text, displayText), 14, 115)}
            accentWord={asStr(payload.accent_word || beat.trigger_word) || undefined}
            attribution={asStr(payload.attribution) || undefined}
            accentTone={payload.tone === "red" ? "red" : "gold"}
            triggerFrame={0}
            durationFrames={active.durationFrames}
            clipSafe={clipSafe}
          />
        );
      case "classical_broll":
      default: {
        const rawSubject = asStr(payload.subject, displayText);
        const subject = isEnglishStyleMetadata(rawSubject) ? displayText : rawSubject;
        const cleanHeadline = formatCleanHeadline(subject, 8, 68);
        // If no archival photo/video is attached, center the insight as a rich KineticQuote
        // instead of floating a lonely title at the bottom over an empty dust canvas!
        if (!hasMediaAsset) {
          return (
            <KineticQuote
              quoteText={cleanHeadline || formatCleanHeadline(displayText, 12, 92)}
              accentWord={!isStopWordOrFragment(beat.trigger_word) ? beat.trigger_word : undefined}
              triggerFrame={0}
              durationFrames={active.durationFrames}
              clipSafe={clipSafe}
            />
          );
        }
        // NEVER render English style/mood/prompt metadata or generic "أرشيف تاريخي" tags on non-historical scenes.
        const rawEra = asStr(payload.era);
        const isGenericArchiveTag = /^أرشيف تاريخي$/.test(cleanArabicMotionText(rawEra));
        const safeEra =
          rawEra && !isEnglishStyleMetadata(rawEra) && !isGenericArchiveTag
            ? cleanArabicMotionText(rawEra)
            : "";
        return (
          <AbsoluteFill
            data-component="ClassicalBroll"
            style={{
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              paddingBottom: isLandscape ? 164 : 330,
              paddingInline: isLandscape ? 72 : 48,
            }}
          >
            <div
              dir="rtl"
              lang="ar"
              style={{
                maxWidth: isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : 940,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                textAlign: "center",
                gap: 8,
              }}
            >
              <span
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  fontFamily: ATHAR_MOTION_FONTS.display,
                  fontSize: isLandscape ? 46 : 48,
                  fontWeight: 800,
                  color: ATHAR_MOTION_PALETTE.goldLight,
                  textShadow: "0 8px 30px rgba(10, 11, 13, 0.95)",
                }}
              >
                {renderMotionBidiText(cleanHeadline)}
              </span>
              {safeEra ? (
                <span
                  style={{
                    ...ARABIC_SAFE_TEXT_STYLE,
                    fontFamily: ATHAR_MOTION_FONTS.body,
                    fontSize: isLandscape ? 22 : 24,
                    fontWeight: 600,
                    color: ATHAR_MOTION_PALETTE.ivoryMuted,
                    textShadow: "0 4px 16px rgba(10, 11, 13, 0.95)",
                  }}
                >
                  {renderMotionBidiText(safeEra)}
                </span>
              ) : null}
            </div>
          </AbsoluteFill>
        );
      }
    }
  };

  const shouldApplyVerticalHierarchy = !isLandscape && !isFocusMode && mode !== "classical_broll";
  const stageScrimOpacity = isFocusMode || mode === "classical_broll" ? 0.32 : 0.44;
  const rawContextYear = asStr(payload.year || payload.counter_label);
  const rawContextEra = asStr(payload.era);
  const contextYearOrEra =
    rawContextYear && !isEnglishStyleMetadata(rawContextYear) && !isStopWordOrFragment(rawContextYear)
      ? cleanArabicMotionText(rawContextYear)
      : rawContextEra &&
          !isEnglishStyleMetadata(rawContextEra) &&
          !isStopWordOrFragment(rawContextEra) &&
          !/^أرشيف تاريخي$/.test(cleanArabicMotionText(rawContextEra))
        ? cleanArabicMotionText(rawContextEra)
        : "";

  return (
    <CameraRig
      durationFrames={sceneDurationFrames}
      seedKey={`${seedKey}-${beat.beat_id}`}
      panMode={isFocusMode ? "focus_zoom" : activeIdx % 2 === 0 ? "push_in" : "drift"}
      focusTarget={focusTarget}
      shockFrames={shockFrames}
      musicDropFrame={musicDropFrame}
      isFirstScene={isFirstScene}
    >
      <LivingCanvas
        imageSrc={beatImage}
        videoSrc={beatVideo}
        focalPoint={focusTarget ?? beatFocal}
        mood={mood}
        durationFrames={sceneDurationFrames}
        scrimOpacity={stageScrimOpacity}
        seedKey={`${seedKey}-${beat.beat_id}`}
      >
        {shouldApplyVerticalHierarchy ? (
          <AbsoluteFill data-vertical-layout="tiered-9x16">
            {/* 1. Top Contextual Header / Accent Band (clear of top AtharWatermark) */}
            <div
              data-layer="vertical-top-accent"
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                top: 178,
                left: "8%",
                right: "8%",
                minHeight: 48,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 18,
                pointerEvents: "none",
                zIndex: 3,
              }}
            >
              <span
                style={{
                  flex: 1,
                  height: 1.5,
                  background: `linear-gradient(90deg, ${ATHAR_MOTION_PALETTE.gold}, transparent)`,
                  opacity: 0.58,
                }}
              />
              {contextYearOrEra ? (
                <span
                  style={{
                    ...ARABIC_SAFE_TEXT_STYLE,
                    fontFamily: ATHAR_MOTION_FONTS.body,
                    fontSize: 22,
                    fontWeight: 700,
                    color: ATHAR_MOTION_PALETTE.goldLight,
                    whiteSpace: "nowrap",
                    textShadow: "0 2px 12px rgba(10, 11, 13, 0.72)",
                  }}
                >
                  {renderMotionBidiText(contextYearOrEra)}
                </span>
              ) : (
                <span
                  style={{
                    width: 10,
                    height: 10,
                    transform: "rotate(45deg)",
                    border: `1.5px solid ${ATHAR_MOTION_PALETTE.goldLight}`,
                    backgroundColor: "rgba(218, 184, 118, 0.28)",
                    flexShrink: 0,
                  }}
                />
              )}
              <span
                style={{
                  flex: 1,
                  height: 1.5,
                  background: `linear-gradient(270deg, ${ATHAR_MOTION_PALETTE.gold}, transparent)`,
                  opacity: 0.58,
                }}
              />
            </div>

            {/* 2. Ambient Backlit Vertical Stage Zone (~54% frame height) */}
            <div
              data-primitive-zone="vertical-center-54pct"
              aria-hidden
              style={{
                position: "absolute",
                left: "4%",
                right: "4%",
                top: "20%",
                height: "54%",
                pointerEvents: "none",
                borderRadius: 28,
                borderTop: `1px solid rgba(218, 184, 118, 0.16)`,
                borderBottom: `1px solid rgba(218, 184, 118, 0.16)`,
                backgroundImage:
                  mood === "tension"
                    ? "radial-gradient(ellipse 84% 72% at 50% 50%, rgba(224, 96, 62, 0.16) 0%, rgba(218, 184, 118, 0.10) 44%, rgba(18, 21, 27, 0) 78%)"
                    : "radial-gradient(ellipse 84% 72% at 50% 50%, rgba(218, 184, 118, 0.18) 0%, rgba(56, 60, 72, 0.14) 46%, rgba(18, 21, 27, 0) 78%)",
                zIndex: 1,
              }}
            />

            {/* Full-width Scaled Motion Primitive Layer (preserves internal subtitle/watermark padding) */}
            <AbsoluteFill
              style={{
                transform: "scale(1.04)",
                transformOrigin: "50% 47%",
                zIndex: 2,
              }}
            >
              {renderPrimitive()}
            </AbsoluteFill>

            {/* 3. Bottom Subtitle Breathing Zone Anchor */}
            <div
              data-layer="vertical-bottom-anchor"
              aria-hidden
              style={{
                position: "absolute",
                bottom: 274,
                left: "19%",
                right: "19%",
                height: 2,
                background: `linear-gradient(90deg, transparent, ${ATHAR_MOTION_PALETTE.gold}, transparent)`,
                opacity: 0.44,
                pointerEvents: "none",
                zIndex: 3,
              }}
            />
          </AbsoluteFill>
        ) : (
          renderPrimitive()
        )}
      </LivingCanvas>
    </CameraRig>
  );
};
