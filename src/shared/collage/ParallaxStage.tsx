import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";

export interface ParallaxStageProps {
  /** Background layer rendered behind the desk with optional depth-of-field blur */
  background?: React.ReactNode;
  /** Midground layer (textures, ruled paper, ink frames) */
  midground?: React.ReactNode;
  /** Foreground layer (hero AI cutouts, kinetic typography, roughjs ink overlays) */
  foreground: React.ReactNode;
  /** Camera velocity or drift offset X/Y for subtle 3D parallax separation */
  driftX?: number;
  driftY?: number;
  /** Depth-of-field blur applied to background layer in px */
  backgroundBlurPx?: number;
}

/**
 * 3-layer 3D parallax stage (Background DoF -> Midground Desk -> Foreground Cutouts).
 */
export const ParallaxStage: React.FC<ParallaxStageProps> = ({
  background,
  midground,
  foreground,
  driftX = 0,
  driftY = 0,
  backgroundBlurPx = 3.5,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedSec = (Math.floor(frame / step) * step) / Math.max(1, fps);
  const smoothSec = frame / Math.max(1, fps);

  // Continuous gentle parallax drift across all 3 depth planes (zero dead frames)
  const bgParallaxX = Math.sin(smoothSec * 0.55) * 8;
  const bgParallaxY = Math.cos(smoothSec * 0.42) * 6;
  const midParallaxX = Math.cos(smoothSec * 0.65) * 10;
  const midParallaxY = Math.sin(smoothSec * 0.5) * 7;
  const microBreathX = Math.sin(steppedSec * 2.1) * 5.5;
  const microBreathY = Math.cos(steppedSec * 1.65) * 5.5;

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {background ? (
        <AbsoluteFill
          style={{
            translate: `${(driftX * 0.35 + bgParallaxX).toFixed(1)}px ${(driftY * 0.35 + bgParallaxY).toFixed(1)}px`,
            scale: "1.07",
            filter: backgroundBlurPx > 0 ? `blur(${backgroundBlurPx}px)` : undefined,
            opacity: 0.8,
          }}
        >
          {background}
        </AbsoluteFill>
      ) : null}

      {midground ? (
        <AbsoluteFill
          style={{
            translate: `${(driftX * 0.75 + midParallaxX).toFixed(1)}px ${(driftY * 0.75 + midParallaxY).toFixed(1)}px`,
          }}
        >
          {midground}
        </AbsoluteFill>
      ) : null}

      <AbsoluteFill
        style={{
          translate: `${(driftX * 1.15 - microBreathX * 0.45).toFixed(1)}px ${(driftY * 1.15 - microBreathY * 0.45).toFixed(1)}px`,
        }}
      >
        {foreground}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
