import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { PAPER_GRAIN_PNG_DATA_URI } from "./paperGrain";

export interface FilmAtmosphereProps {
  /** Normalized 0..1 voice energy driving subtle ambient desk lamp flicker & halation */
  voiceEnergy?: number;
  /** Grain intensity multiplier */
  grainStrength?: number;
}

/**
 * 16mm film grain (12fps jitter), vertical scratches, warm film halation,
 * voice-reactive desk lamp glow, and optional BRAND_CONFIG watermark slot.
 */
export const FilmAtmosphere: React.FC<FilmAtmosphereProps> = ({
  voiceEnergy = 0,
  grainStrength = 1,
}) => {
  const frame = useCurrentFrame();

  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedTick = Math.floor(frame / step);

  // Deterministic pseudo-random offsets at 12fps
  const grainOffsetX = ((steppedTick * 37) % 140) - 70;
  const grainOffsetY = ((steppedTick * 53) % 140) - 70;
  const grainOpacity = (0.065 + Math.sin(steppedTick * 1.9) * 0.015) * grainStrength;

  // Periodic subtle vertical celluloid scratch lines
  const showScratchA = steppedTick % 7 === 0 || steppedTick % 11 === 0;
  const scratchAX = 160 + ((steppedTick * 173) % 760);
  const showScratchB = steppedTick % 13 === 0;
  const scratchBX = 120 + ((steppedTick * 241) % 840);

  // Voice-reactive ambient desk lamp flicker & warm halation bloom
  const lampPulse = 0.07 + voiceEnergy * 0.12 + Math.sin(steppedTick * 0.7) * 0.015;
  const halationOpacity = 0.08 + voiceEnergy * 0.14;

  const { showWatermark, channelName, channelHandle, logoPath, palette, tiktokSafeZone } =
    BRAND_CONFIG;
  const shouldRenderWatermark =
    showWatermark &&
    (channelName.trim().length > 0 ||
      channelHandle.trim().length > 0 ||
      logoPath.trim().length > 0);

  return (
    <AbsoluteFill style={{ pointerEvents: "none", zIndex: 500 }}>
      {/* Combined warm desk lamp halation + subtle editorial vignette in one compositing layer */}
      <AbsoluteFill
        style={{
          backgroundImage: [
            `radial-gradient(circle at 50% 42%, rgba(234, 179, 8, ${lampPulse.toFixed(3)}) 0%, rgba(220, 38, 38, ${(halationOpacity * 0.35).toFixed(3)}) 34%, rgba(10, 10, 10, 0) 70%)`,
            "radial-gradient(ellipse at 50% 48%, rgba(20,19,17,0) 48%, rgba(12,11,10,0.48) 86%, rgba(8,7,6,0.72) 100%)",
          ].join(", "),
        }}
      />

      {/* Subtle 16mm vertical scratches */}
      {showScratchA ? (
        <div
          style={{
            position: "absolute",
            left: scratchAX,
            top: 0,
            width: 1.5,
            height: "100%",
            background:
              "linear-gradient(to bottom, transparent 10%, rgba(243,239,230,0.16) 45%, transparent 90%)",
          }}
        />
      ) : null}
      {showScratchB ? (
        <div
          style={{
            position: "absolute",
            left: scratchBX,
            top: 0,
            width: 1,
            height: "100%",
            background:
              "linear-gradient(to bottom, transparent 20%, rgba(234,179,8,0.15) 60%, transparent 95%)",
          }}
        />
      ) : null}

      {/* 12fps jittered 16mm organic grain (pre-baked static PNG tile for fast CPU renders) */}
      <div
        style={{
          position: "absolute",
          inset: -80,
          backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
          backgroundRepeat: "repeat",
          backgroundSize: "128px 128px",
          translate: `${grainOffsetX}px ${grainOffsetY}px`,
          opacity: grainOpacity,
        }}
      />

      {/* Optional brand watermark slot (strictly disabled when BRAND_CONFIG fields are empty/false) */}
      {shouldRenderWatermark ? (
        <div
          dir="rtl"
          style={{
            position: "absolute",
            top: tiktokSafeZone.top + 8,
            left: tiktokSafeZone.left + 8,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "6px 14px",
            borderRadius: 999,
            backgroundColor: "rgba(20, 20, 20, 0.65)",
            border: `1px solid rgba(234, 179, 8, 0.35)`,
            color: palette.parchment,
            fontSize: 22,
            fontWeight: 600,
          }}
        >
          {logoPath.trim() ? (
            <Img
              src={logoPath.startsWith("/") ? logoPath : staticFile(logoPath)}
              style={{ width: 28, height: 28, borderRadius: "50%", objectFit: "cover" }}
            />
          ) : null}
          {channelName.trim() ? <span>{channelName}</span> : null}
          {channelHandle.trim() ? (
            <span style={{ color: palette.gold, fontSize: 18 }}>{channelHandle}</span>
          ) : null}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
