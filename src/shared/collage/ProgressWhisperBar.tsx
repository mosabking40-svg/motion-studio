import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import type { SceneTiming } from "./types";

export interface ProgressWhisperBarProps {
  sceneTimings: SceneTiming[];
  totalScenes: number;
  outroTailFrames?: number;
}

/**
 * Subtle Sunk-Cost Progress Whisper Bar:
 * Ultra-thin 3px matte-gold progress bar + minimalist chapter indicator (e.g. 01 / 06)
 * anchored cleanly inside the top TikTok safe zone (top: 155px).
 */
export const ProgressWhisperBar: React.FC<ProgressWhisperBarProps> = ({
  sceneTimings,
  totalScenes,
  outroTailFrames = 36,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const { tiktokSafeZone } = BRAND_CONFIG;

  const activeEndFrame = Math.max(1, durationInFrames - Math.max(0, outroTailFrames));
  const progressPct = interpolate(frame, [0, activeEndFrame], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  let activeIdx = 0;
  for (let i = 0; i < sceneTimings.length; i++) {
    if (frame >= sceneTimings[i].startFrame) {
      activeIdx = i;
    }
  }
  const safeTotal = Math.max(1, totalScenes || sceneTimings.length);
  const currentLabel = String(Math.min(safeTotal, activeIdx + 1)).padStart(2, "0");
  const totalLabel = String(safeTotal).padStart(2, "0");

  return (
    <div
      style={{
        position: "absolute",
        top: Math.max(155, tiktokSafeZone.top + 5),
        left: tiktokSafeZone.left,
        right: tiktokSafeZone.right,
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: "7px 14px",
        borderRadius: 999,
        backgroundColor: "rgba(14, 13, 12, 0.54)",
        border: "1px solid rgba(201, 154, 46, 0.24)",
        pointerEvents: "none",
        zIndex: 450,
      }}
    >
      {/* Ultra-thin 3px matte-gold progress whisper bar */}
      <div
        style={{
          flex: 1,
          height: 3,
          borderRadius: 999,
          backgroundColor: "rgba(243, 239, 230, 0.2)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${progressPct.toFixed(2)}%`,
            height: "100%",
            borderRadius: 999,
            backgroundColor: "#C99A2E",
            opacity: 0.95,
          }}
        />
      </div>

      {/* Minimalist chapter indicator (01 / 06) */}
      <div
        dir="ltr"
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 19,
          fontWeight: 700,
          letterSpacing: "0.08em",
          color: "#C99A2E",
          opacity: 0.95,
          fontVariantNumeric: "tabular-nums",
          lineHeight: 1,
          flexShrink: 0,
        }}
      >
        {currentLabel} / {totalLabel}
      </div>
    </div>
  );
};
