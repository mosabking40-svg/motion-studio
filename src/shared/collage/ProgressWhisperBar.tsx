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
  outroTailFrames = 27,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const { tiktokSafeZone } = BRAND_CONFIG;

  const activeEndFrame = Math.max(1, durationInFrames - Math.max(0, outroTailFrames));
  const progressPct = interpolate(frame, [0, activeEndFrame], [0, 100], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const safeTotal = Math.max(1, totalScenes || sceneTimings.length);
  const panLeadMid = Math.max(0, Math.round(0.09 * fps));

  let activeIdx = 0;
  if (sceneTimings && sceneTimings.length >= safeTotal) {
    // Ensure monotonic scene index resolution 0..(safeTotal-1), locking last scene through outro settle/fade
    for (let i = 0; i < safeTotal; i++) {
      const triggerFrame =
        i === 0 ? 0 : Math.max(0, sceneTimings[i].startFrame - panLeadMid);
      if (frame >= triggerFrame) {
        activeIdx = i;
      }
    }
    if (frame >= activeEndFrame) {
      activeIdx = safeTotal - 1;
    }
  } else if (sceneTimings && sceneTimings.length > 0) {
    for (let i = 0; i < sceneTimings.length; i++) {
      const triggerFrame =
        i === 0 ? 0 : Math.max(0, sceneTimings[i].startFrame - panLeadMid);
      if (frame >= triggerFrame) {
        activeIdx = i;
      }
    }
    if (frame >= activeEndFrame) {
      activeIdx = safeTotal - 1;
    }
  } else {
    activeIdx = Math.min(
      safeTotal - 1,
      Math.max(0, Math.floor((frame / activeEndFrame) * safeTotal)),
    );
  }

  const sceneNumber = Math.max(1, Math.min(safeTotal, activeIdx + 1));
  const currentLabel = String(sceneNumber).padStart(2, "0");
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
          fontSize: 22,
          fontWeight: 700,
          letterSpacing: "0.08em",
          color: "#C99A2E",
          opacity: 0.96,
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
