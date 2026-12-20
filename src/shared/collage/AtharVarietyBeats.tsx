import React from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";
import { KineticQuote } from "../../motion/KineticQuote";
import { LivingCanvas } from "../../motion/LivingCanvas";
import { MarkerHighlight } from "../../motion/MarkerHighlight";
import { ATHAR_MOTION_PALETTE } from "../../motion/palette";
import { SplitContrast } from "../../motion/SplitContrast";
import { KineticCounter } from "../../motion/KineticCounter";
import { CrashCurve } from "../../motion/CrashCurve";
import type { SceneTemplateProps } from "./SceneArchetypes";

export const ATHAR_BEAT_PALETTE = {
  obsidian: ATHAR_MOTION_PALETTE.obsidian,
  gold: ATHAR_MOTION_PALETTE.gold,
  warmCream: ATHAR_MOTION_PALETTE.goldLight,
  crimson: ATHAR_MOTION_PALETTE.red,
  ivory: ATHAR_MOTION_PALETTE.ivory,
} as const;

/**
 * 1) FullBleedKineticTextBeat — powered directly by upgraded `KineticQuote` over `LivingCanvas`.
 */
export const FullBleedKineticTextBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
}) => {
  const headline = scene.hookHeadline || scene.secondaryText || scene.display_text || scene.displayText || "";
  return (
    <AbsoluteFill>
      <LivingCanvas
        imageSrc={resolvedAssets.backdrop}
        videoSrc={scene.video_url || scene.videoUrl || scene.backgroundVideo || scene.brollUrl}
        focalPoint={scene.focalPoint ?? scene.focal_point}
        mood="gold"
        durationFrames={sceneDurationFrames}
        seedKey={scene.id}
      >
        <KineticQuote
          quoteText={headline}
          accentWord={scene.highlightWords?.[0] || scene.hookKeyword}
          attribution={scene.authorName || scene.stampText}
          durationFrames={sceneDurationFrames}
        />
      </LivingCanvas>
    </AbsoluteFill>
  );
};

/**
 * 2) AnimatedDataVisualBeat — powered by `KineticCounter` or `CrashCurve` over `LivingCanvas`.
 */
export const AnimatedDataVisualBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
}) => {
  const { fps } = useVideoConfig();
  const stat = scene.statData;
  const ka = scene.kineticAccent;
  const rawValue = Number(stat?.value ?? stat?.to ?? ka?.to ?? 0);
  const ticks = stat?.timelineTicks?.length ? stat.timelineTicks : ka?.ticks;

  return (
    <AbsoluteFill>
      <LivingCanvas
        imageSrc={resolvedAssets.backdrop}
        videoSrc={scene.video_url || scene.videoUrl || scene.backgroundVideo || scene.brollUrl}
        mood="tension"
        durationFrames={sceneDurationFrames}
        seedKey={scene.id}
      >
        {ticks && ticks.length >= 2 ? (
          <CrashCurve
            title={scene.hookHeadline || stat?.unitLabel || ka?.label || ""}
            points={ticks.map((lbl, idx) => ({
              label: lbl,
              value:
                idx === ticks.length - 2
                  ? Math.max(20, rawValue)
                  : idx === ticks.length - 1
                    ? Math.max(4, Math.round(rawValue * 0.14))
                    : Math.round(((idx + 1) / ticks.length) * Math.max(20, rawValue)),
            }))}
            triggerFrame={Math.round(sceneDurationFrames * 0.45)}
            durationFrames={sceneDurationFrames}
          />
        ) : (
          <KineticCounter
            fromValue={Number(stat?.from ?? ka?.from ?? 0)}
            toValue={Number.isFinite(rawValue) ? rawValue : 0}
            prefix={stat?.prefix ?? ka?.prefix ?? ""}
            suffix={stat?.suffix ?? ka?.suffix ?? "%"}
            unit={stat?.unitLabel || ka?.label || ""}
            label={scene.hookHeadline || scene.secondaryText}
            isYear={stat?.isYear}
            triggerFrame={Math.round(0.15 * fps)}
            durationFrames={sceneDurationFrames}
          />
        )}
      </LivingCanvas>
    </AbsoluteFill>
  );
};

/**
 * 3) DocumentHighlighterBeat — powered directly by `MarkerHighlight` over `LivingCanvas`.
 */
export const DocumentHighlighterBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
}) => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      <LivingCanvas
        imageSrc={resolvedAssets.backdrop}
        videoSrc={scene.video_url || scene.videoUrl || scene.backgroundVideo || scene.brollUrl}
        mood="obsidian"
        durationFrames={sceneDurationFrames}
        seedKey={scene.id}
      >
        <MarkerHighlight
          excerpt={scene.quoteText || scene.display_text || scene.displayText || scene.secondaryText || ""}
          highlightWords={scene.highlightWords || (scene.highlightPhrase ? scene.highlightPhrase.split(/\s+/) : [])}
          sourceLabel={scene.authorName || scene.bookTitle || scene.stampText}
          markerColor={scene.highlighterColor === "crimson" ? "red" : "gold"}
          triggerFrame={Math.round(0.28 * fps)}
        />
      </LivingCanvas>
    </AbsoluteFill>
  );
};

/**
 * 4) SplitContrastBeat — powered directly by upgraded `SplitContrast` over `LivingCanvas`.
 */
export const SplitContrastBeat: React.FC<SceneTemplateProps> = ({
  scene,
  sceneDurationFrames,
  resolvedAssets,
}) => {
  const { fps } = useVideoConfig();
  const comp = scene.comparisonData;
  const polA =
    comp?.sideAVerdict === "positive" || comp?.positiveSide === "A"
      ? "positive"
      : "negative";
  const polB =
    comp?.sideBVerdict === "negative" || comp?.positiveSide === "A"
      ? "negative"
      : "positive";

  return (
    <AbsoluteFill>
      <LivingCanvas
        imageSrc={resolvedAssets.backdrop}
        videoSrc={scene.video_url || scene.videoUrl || scene.backgroundVideo || scene.brollUrl}
        mood="obsidian"
        durationFrames={sceneDurationFrames}
        seedKey={scene.id}
      >
        <SplitContrast
          title={scene.hookHeadline}
          items={[
            {
              label: comp?.sideALabel || scene.strikeWord || "الوهم",
              text: comp?.sideAText || scene.steps?.[0] || scene.display_text || scene.displayText || "",
              polarity: polA,
            },
            {
              label: comp?.sideBLabel || scene.secondaryText || "الحقيقة",
              text: comp?.sideBText || scene.steps?.[1] || "",
              polarity: polB,
            },
          ]}
          triggerFrame={Math.round(0.2 * fps)}
        />
      </LivingCanvas>
    </AbsoluteFill>
  );
};
