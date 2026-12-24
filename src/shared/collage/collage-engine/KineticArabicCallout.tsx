import React, { useMemo } from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import {
  ARABIC_FONT_FAMILIES,
  alignDisplayWordsToTimings,
  buildKineticBeats,
  normalizeArabicQuestionPunctuation,
  normalizeArabicToken,
  resolveSceneWordTimings,
} from "../ArabicKineticText";
import type { WordTiming, WordTimingEntry } from "../types";
import { COLLAGE_PALETTE, resolveAccentColor } from "./palette";

export interface KineticArabicCalloutProps {
  displayText: string;
  sceneWords?: WordTiming[];
  wordTimings?: WordTimingEntry[];
  sceneId?: string;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  highlightWords?: string[];
  accent?: "gold" | "crimson";
}

/**
 * Bold RTL Kinetic Arabic Callout Typography synced to narration phrases:
 * - Replaces static bottom subtitle rectangles with punchy, frameless kinetic phrases
 * - Sweeps an animated warm gold / archival crimson highlighter behind `highlight_words`
 * - Preserves full Arabic cursive shaping (`paddingInline: "0.24em"`, zero letter-spacing distortion)
 */
export const KineticArabicCallout: React.FC<KineticArabicCalloutProps> = ({
  displayText,
  sceneWords = [],
  wordTimings,
  sceneId = "Scene",
  sceneStartFrame,
  sceneDurationFrames,
  highlightWords = [],
  accent = "gold",
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const globalFrame = localFrame + sceneStartFrame;

  const effectiveSceneWords = useMemo(
    () => resolveSceneWordTimings(sceneWords, wordTimings, sceneId, sceneStartFrame, safeFps),
    [sceneWords, wordTimings, sceneId, sceneStartFrame, safeFps],
  );

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        normalizeArabicQuestionPunctuation(displayText),
        effectiveSceneWords,
        sceneStartFrame,
        sceneDurationFrames,
        safeFps,
      ),
    [displayText, effectiveSceneWords, sceneStartFrame, sceneDurationFrames, safeFps],
  );

  const beats = useMemo(
    () => buildKineticBeats(alignedWords, highlightWords, sceneStartFrame, sceneDurationFrames),
    [alignedWords, highlightWords, sceneStartFrame, sceneDurationFrames],
  );

  const highlightNormSet = useMemo(
    () => new Set(highlightWords.map(normalizeArabicToken).filter((w) => w.length >= 2)),
    [highlightWords],
  );

  let activeBeatIdx = 0;
  for (let i = 0; i < beats.length; i += 1) {
    if (globalFrame >= beats[i].switchStartFrame) activeBeatIdx = i;
  }
  const activeBeat = beats[activeBeatIdx];
  if (!activeBeat) return null;

  const beatLocal = Math.max(0, globalFrame - activeBeat.switchStartFrame);
  const enter = spring({
    frame: beatLocal,
    fps: safeFps,
    config: { damping: 14, stiffness: 260, mass: 0.55 },
  });
  const accentHex = resolveAccentColor(accent);
  const sweepTint =
    accent === "crimson" ? "rgba(198, 40, 40, 0.72)" : "rgba(212, 175, 55, 0.48)";

  return (
    <div
      data-component="KineticArabicCallout"
      data-accent={accent}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        bottom: isLandscape ? 42 : 168,
        left: "50%",
        transform: `translate(-50%, ${((1 - enter) * 16).toFixed(1)}px)`,
        maxWidth: isLandscape ? "82%" : "90%",
        width: "max-content",
        pointerEvents: "none",
        zIndex: 41,
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        gap: isLandscape ? "6px 14px" : "10px 18px",
        paddingInline: 18,
        paddingBlock: 8,
        overflow: "visible",
        textAlign: "center",
      }}
    >
      {activeBeat.words.map((item, idx) => {
        const norm = normalizeArabicToken(item.word);
        const isHighlighted =
          norm.length >= 2 &&
          (highlightNormSet.has(norm) ||
            Array.from(highlightNormSet).some((h) => norm.includes(h) || h.includes(norm)));
        const isSpokenNow = globalFrame >= item.startFrame && globalFrame <= item.endFrame + Math.round(0.08 * safeFps);
        const hasBeenSpoken = globalFrame > item.startFrame;
        const sweepProgress = isHighlighted
          ? interpolate(
              globalFrame,
              [item.startFrame - 2, item.startFrame + Math.max(7, Math.round(0.24 * safeFps))],
              [0, 1],
              {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: Easing.out(Easing.cubic),
              },
            )
          : 0;
        const popScale = isSpokenNow ? 1.08 : 1.0;

        return (
          <span
            key={`${activeBeatIdx}-${idx}-${item.word}`}
            data-highlight-word={isHighlighted ? "true" : "false"}
            style={{
              position: "relative",
              display: "inline-block",
              paddingInline: "0.24em",
              paddingBlock: "0.06em",
              overflow: "visible",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 42 : 52,
              fontWeight: 900,
              lineHeight: 1.4,
              color: hasBeenSpoken
                ? isHighlighted && accent === "gold" && sweepProgress > 0.55
                  ? "#FFF8DF"
                  : COLLAGE_PALETTE.textPrimary
                : "rgba(242, 239, 233, 0.58)",
              transform: `scale(${popScale.toFixed(3)})`,
              textShadow: "0 4px 18px rgba(0, 0, 0, 0.96), 0 1px 6px rgba(0, 0, 0, 0.92)",
              zIndex: 1,
            }}
          >
            {isHighlighted && sweepProgress > 0.01 ? (
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  right: 0,
                  top: "14%",
                  bottom: "10%",
                  width: `${(sweepProgress * 100).toFixed(1)}%`,
                  backgroundColor: sweepTint,
                  borderBottom: `3px solid ${accentHex}`,
                  borderRadius: 4,
                  zIndex: -1,
                }}
              />
            ) : null}
            <span
              dir={/\d/.test(item.word) && !/[\u0600-\u06FF]/.test(item.word) ? "ltr" : undefined}
              style={{ unicodeBidi: "isolate" }}
            >
              {item.word}
            </span>
          </span>
        );
      })}
    </div>
  );
};
