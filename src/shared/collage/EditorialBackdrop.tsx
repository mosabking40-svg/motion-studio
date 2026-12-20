import React from "react";
import { AbsoluteFill } from "remotion";
import { LivingCanvas } from "../../motion/LivingCanvas";
import { ATHAR_MOTION_PALETTE } from "../../motion/palette";

/**
 * Living dark obsidian Athar backdrop backed directly by `LivingCanvas`
 * (zero dead black voids, drifting coordinate dot-grid, floating dust motes,
 * warm ambient light drift, 35mm film grain & optional color-graded media/B-roll).
 */
export const EditorialBackdrop: React.FC<{
  src?: string;
  videoSrc?: string;
  focalPoint?: { x: number; y: number } | null;
  spotlightColor?: string;
  spotlightY?: string;
  gridOpacity?: number;
}> = ({
  src,
  videoSrc,
  focalPoint,
  spotlightColor,
  gridOpacity = 0.048,
}) => {
  const isTension = Boolean(
    spotlightColor && /224|200|185|220|e04f33|c83e37/i.test(spotlightColor),
  );
  const gridStrength = Math.max(0.3, Math.min(1.4, gridOpacity / 0.055));

  return (
    <LivingCanvas
      imageSrc={src}
      videoSrc={videoSrc}
      focalPoint={focalPoint}
      mood={isTension ? "tension" : "obsidian"}
      gridStrength={gridStrength}
      scrimOpacity={0.62}
      seedKey={src || videoSrc || "editorial-living-canvas"}
    />
  );
};

/**
 * Legacy-compatible subtle translucent gradient band (ZERO opaque taped paper slabs).
 */
export const TornParchmentLayer: React.FC<{
  top: number | string;
  height: number | string;
  rotate?: string;
  opacity?: number;
  accentColor?: string;
  left?: number;
  right?: number;
  translateY?: number;
}> = ({
  top,
  height,
  rotate = "-2deg",
  opacity = 0.08,
  accentColor = ATHAR_MOTION_PALETTE.gold,
  left = -60,
  right = -60,
  translateY = 0,
}) => {
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          top,
          left,
          right,
          height,
          transform: `translate3d(0px, ${translateY.toFixed(1)}px, 0px) rotate(${rotate})`,
          backgroundImage: `linear-gradient(135deg, ${accentColor}14 0%, transparent 56%)`,
          opacity: Math.min(0.14, opacity),
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};
