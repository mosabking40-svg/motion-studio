import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { ATHAR_MOTION_FONTS, ATHAR_MOTION_PALETTE } from "./palette";

export interface AtharWatermarkProps {
  /** Brand wordmark (default `"أثر"`) */
  text?: string;
  /** Low-opacity refined presence (default 0.28) */
  opacity?: number;
  /** Optional subtle handle caption beneath or beside mark */
  handle?: string;
}

/**
 * Center-Safe Discreet Watermark (`"أثر"`):
 * - In `16:9`: placed strictly inside the central vertical `36%` safe band so any
 *   viewer-cropped `9:16` clip automatically carries Athar brand recognition.
 * - In `9:16`: placed cleanly in the top-safe margin, never colliding with UI chrome.
 */
export const AtharWatermark: React.FC<AtharWatermarkProps> = ({
  text = "أثر",
  opacity = 0.28,
  handle,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const breathe = opacity + Math.sin((frame / Math.max(1, fps)) * 0.7) * 0.03;

  return (
    <div
      data-component="AtharWatermark"
      data-placement={isLandscape ? "center-36pct" : "top-safe"}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        top: isLandscape ? 30 : 108,
        left: "50%",
        translate: "-50% 0px",
        maxWidth: isLandscape ? "36%" : "50%",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        paddingInline: 18,
        paddingBlock: 4,
        opacity: Math.max(0.14, Math.min(0.45, breathe)),
        pointerEvents: "none",
        zIndex: 48,
        overflow: "visible",
      }}
    >
      <span
        style={{
          width: isLandscape ? 16 : 14,
          height: 1.5,
          borderRadius: 2,
          backgroundColor: ATHAR_MOTION_PALETTE.gold,
          opacity: 0.7,
          flexShrink: 0,
        }}
      />
      <span
        style={{
          fontFamily: ATHAR_MOTION_FONTS.display,
          fontSize: isLandscape ? 24 : 26,
          fontWeight: 800,
          lineHeight: 1.2,
          color: ATHAR_MOTION_PALETTE.goldLight,
          paddingInline: 6,
          overflow: "visible",
          whiteSpace: "nowrap",
          textShadow: "0 2px 12px rgba(10, 11, 13, 0.85)",
        }}
      >
        {text}
      </span>
      {handle ? (
        <span
          dir="ltr"
          style={{
            unicodeBidi: "isolate",
            fontFamily: ATHAR_MOTION_FONTS.body,
            fontSize: isLandscape ? 14 : 16,
            fontWeight: 600,
            color: ATHAR_MOTION_PALETTE.gold,
            opacity: 0.78,
            whiteSpace: "nowrap",
          }}
        >
          {handle}
        </span>
      ) : null}
      <span
        style={{
          width: isLandscape ? 16 : 14,
          height: 1.5,
          borderRadius: 2,
          backgroundColor: ATHAR_MOTION_PALETTE.gold,
          opacity: 0.7,
          flexShrink: 0,
        }}
      />
    </div>
  );
};
