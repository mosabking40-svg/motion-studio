import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { AnimatedScale } from "./AnimatedScale";
import { CameraRig } from "./CameraRig";
import { CrashCurve } from "./CrashCurve";
import { DivergenceChart } from "./DivergenceChart";
import { FlyingDocuments } from "./FlyingDocuments";
import { FocusCallout } from "./FocusCallout";
import { FlowArrows } from "./FlowArrows";
import { KineticCounter } from "./KineticCounter";
import { KineticQuote } from "./KineticQuote";
import { LivingCanvas } from "./LivingCanvas";
import { MarkerHighlight } from "./MarkerHighlight";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  isEnglishStyleMetadata,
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

const asNum = (val: unknown, fallback = 0): number =>
  typeof val === "number" && Number.isFinite(val)
    ? val
    : typeof val === "string" && Number.isFinite(Number(val.replace(/[,٬]/g, "")))
      ? Number(val.replace(/[,٬]/g, ""))
      : fallback;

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

  const schedule = useMemo(() => {
    if (!beats || beats.length === 0) return [];
    const perBeatFallback = Math.max(Math.round(1.8 * safeFps), Math.round(sceneDurationFrames / beats.length));
    const starts = beats.map((b, i) =>
      Math.min(
        Math.max(0, sceneDurationFrames - 1),
        resolveBeatTriggerFrame(b, sceneStartSec, safeFps, i * perBeatFallback),
      ),
    );
    // Guarantee beat 0 activates at frame 0 so frame 0 is never an empty void
    starts[0] = 0;
    return beats.map((beat, idx) => {
      const startFrame = starts[idx];
      const explicitDurFrames =
        typeof beat.duration_sec === "number" && beat.duration_sec > 0
          ? Math.round(beat.duration_sec * safeFps)
          : perBeatFallback;
      const nextStart = idx < beats.length - 1 ? Math.max(startFrame + 1, starts[idx + 1]) : sceneDurationFrames;
      const endFrame = Math.min(sceneDurationFrames, Math.max(nextStart, startFrame + Math.min(explicitDurFrames, nextStart - startFrame)));
      return {
        beat,
        startFrame,
        endFrame,
        durationFrames: Math.max(1, endFrame - startFrame),
        triggerFrame: resolveBeatTriggerFrame(beat, sceneStartSec, safeFps, startFrame),
      };
    });
  }, [beats, sceneStartSec, sceneDurationFrames, safeFps]);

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
  const localTriggerInBeat = Math.max(0, Math.min(active.durationFrames - 12, triggerFrame - active.startFrame));
  const effectiveTrigger = activeIdx === 0 && localTriggerInBeat === 0 ? Math.min(Math.round(0.35 * safeFps), Math.floor(active.durationFrames * 0.3)) : localTriggerInBeat;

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
    switch (mode) {
      case "crash_curve":
        return (
          <CrashCurve
            points={payload.points as MotionChartPoint[] | undefined}
            title={asStr(payload.title || payload.label)}
            accentLabel={asStr(payload.accent_label || payload.peak_label || payload.note)}
            peakLabel={asStr(payload.peak_label) || undefined}
            dropPercent={typeof payload.drop_percent === "number" ? payload.drop_percent : undefined}
            unit={asStr(payload.unit)}
            prefix={asStr(payload.prefix)}
            triggerFrame={Math.max(Math.round(0.55 * safeFps), effectiveTrigger)}
            durationFrames={sceneDurationFrames}
            clipSafe={clipSafe}
          />
        );
      case "divergence_chart":
        return (
          <DivergenceChart
            seriesA={payload.series_a as Array<MotionChartPoint | number> | undefined}
            seriesB={payload.series_b as Array<MotionChartPoint | number> | undefined}
            labelA={asStr(payload.label_a, "القيمة الحقيقية")}
            labelB={asStr(payload.label_b, "السعر الوهمي")}
            gapLabel={asStr(payload.gap_label, "فجوة الوهم")}
            ratioLabel={asStr(payload.ratio_label) || undefined}
            title={asStr(payload.title || payload.label) || undefined}
            triggerFrame={effectiveTrigger}
            durationFrames={sceneDurationFrames}
            clipSafe={clipSafe}
          />
        );
      case "animated_scale": {
        const leftLabelFlat = asStr(payload.left_label);
        const rightLabelFlat = asStr(payload.right_label);
        const leftSideObj =
          (payload.left_side as MotionScaleSide | undefined) ??
          (leftLabelFlat ? { label: leftLabelFlat, weight: asNum(payload.left_weight, 70), polarity: "positive" } : { label: "الطرف الأول", weight: 70 });
        const rightSideObj =
          (payload.right_side as MotionScaleSide | undefined) ??
          (rightLabelFlat ? { label: rightLabelFlat, weight: asNum(payload.right_weight, 30), polarity: "negative" } : { label: "الطرف الثاني", weight: 30 });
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
            title={asStr(payload.title || payload.label) || undefined}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      case "flying_documents": {
        const rawStamp = asStr(payload.stamp_label || payload.stampLabel || "وثيقة تاريخية");
        const safeStamp = sanitizeSemanticLabel(rawStamp, "وثيقة تاريخية", 3);
        const isNegativeStamp =
          payload.stamp_color === "red" ||
          payload.stamp_tone === "red" ||
          /انهيار|باطل|ملغى|مرفوض/.test(safeStamp);
        return (
          <FlyingDocuments
            documents={payload.documents as MotionDocumentItem[] | undefined}
            stampLabel={safeStamp}
            stampTone={payload.stamp_color === "gold" || payload.stamp_tone === "gold" ? "gold" : isNegativeStamp ? "red" : "gold"}
            triggerFrame={Math.max(Math.round(0.4 * safeFps), effectiveTrigger)}
            clipSafe={clipSafe}
          />
        );
      }
      case "kinetic_counter":
        return (
          <KineticCounter
            fromValue={asNum(payload.from_value, 0)}
            toValue={asNum(payload.to_value, 0)}
            unit={asStr(payload.unit)}
            label={asStr(payload.label) || undefined}
            prefix={asStr(payload.prefix)}
            suffix={asStr(payload.suffix)}
            displayOverride={asStr(payload.display_override) || undefined}
            isYear={typeof payload.is_year === "boolean" ? payload.is_year : undefined}
            tone={payload.polarity === "negative" ? "red" : payload.polarity === "positive" ? "emerald" : "gold"}
            triggerFrame={effectiveTrigger}
            durationFrames={sceneDurationFrames}
            clipSafe={clipSafe}
          />
        );
      case "marker_highlight":
        return (
          <MarkerHighlight
            excerpt={asStr(payload.excerpt, displayText)}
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
        const pair: [MotionSplitContrastItem, MotionSplitContrastItem] = [
          rawItems[0] ?? { label: "الوهم", polarity: "negative" },
          rawItems[1] ?? { label: "الحقيقة", polarity: "positive" },
        ];
        return (
          <SplitContrast
            items={pair}
            title={asStr(payload.title) || undefined}
            triggerFrame={effectiveTrigger}
            clipSafe={clipSafe}
          />
        );
      }
      case "kinetic_quote":
        return (
          <KineticQuote
            quoteText={asStr(payload.quote_text, displayText)}
            accentWord={asStr(payload.accent_word || beat.trigger_word) || undefined}
            attribution={asStr(payload.attribution) || undefined}
            accentTone={payload.tone === "red" ? "red" : "gold"}
            triggerFrame={effectiveTrigger}
            durationFrames={sceneDurationFrames}
            clipSafe={clipSafe}
          />
        );
      case "classical_broll":
      default: {
        const rawSubject = asStr(payload.subject, displayText);
        const subject = isEnglishStyleMetadata(rawSubject) ? displayText : rawSubject;
        // NEVER render English style/mood/prompt metadata on screen.
        const rawEra = asStr(payload.era);
        const safeEra = rawEra && !isEnglishStyleMetadata(rawEra) ? cleanArabicMotionText(rawEra) : "";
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
                {renderMotionBidiText(cleanArabicMotionText(subject))}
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
        scrimOpacity={isFocusMode || mode === "classical_broll" ? 0.34 : 0.68}
        seedKey={`${seedKey}-${beat.beat_id}`}
      >
        {renderPrimitive()}
      </LivingCanvas>
    </CameraRig>
  );
};
