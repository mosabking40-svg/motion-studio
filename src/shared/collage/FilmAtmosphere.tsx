import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { getStopMotionStep } from "../../config/brand";
import { ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { PAPER_GRAIN_PNG_DATA_URI } from "./paperGrain";

export interface FilmAtmosphereProps {
  /** Normalized 0..1 voice energy driving subtle ambient warm halation */
  voiceEnergy?: number;
  /** Grain intensity multiplier (default 0: FFmpeg applies anti-banding cinema grain at near-zero cost) */
  grainStrength?: number;
}

/**
 * Refined ambient warm halation bloom, optical vignette, and optional static film grain.
 * Brand watermark lives in the center-safe `AtharWatermark` component (ZERO corner box clutter).
 */
export const FilmAtmosphere: React.FC<FilmAtmosphereProps> = ({
  voiceEnergy = 0,
  grainStrength = 0,
}) => {
  const frame = useCurrentFrame();
  const { width, fps } = useVideoConfig();

  const step = getStopMotionStep(fps);
  const steppedTick = Math.floor(frame / step);
  const grainOpacity = 0.042 * grainStrength;

  // Periodic subtle vertical celluloid glint
  const scratchMargin = Math.round(width * 0.14);
  const scratchSpan = Math.max(200, Math.round(width * 0.72));
  const showScratch = steppedTick % 17 === 0;
  const scratchX = scratchMargin + ((steppedTick * 173) % scratchSpan);

  // Voice-reactive warm gold halation pulse
  const lampPulse = 0.045 + voiceEnergy * 0.08 + Math.sin(steppedTick * 0.7) * 0.01;
  const halationOpacity = 0.05 + voiceEnergy * 0.09;

  return (
    <AbsoluteFill style={{ pointerEvents: "none", zIndex: ATHAR_Z_INDEX.scrim }}>
      <AbsoluteFill
        style={{
          backgroundImage: [
            `radial-gradient(circle at 50% 44%, rgba(201, 168, 106, ${lampPulse.toFixed(3)}) 0%, rgba(224, 79, 51, ${(halationOpacity * 0.28).toFixed(3)}) 36%, rgba(10, 11, 13, 0) 70%)`,
            "radial-gradient(ellipse at 50% 48%, rgba(10,11,13,0) 50%, rgba(10,11,13,0.42) 86%, rgba(10,11,13,0.68) 100%)",
          ].join(", "),
        }}
      />

      {showScratch ? (
        <div
          style={{
            position: "absolute",
            left: scratchX,
            top: 0,
            width: 1,
            height: "100%",
            background:
              "linear-gradient(to bottom, transparent 15%, rgba(245,230,196,0.12) 48%, transparent 88%)",
          }}
        />
      ) : null}

      {grainStrength > 0.01 ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
            backgroundRepeat: "repeat",
            backgroundSize: "128px 128px",
            opacity: grainOpacity,
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
