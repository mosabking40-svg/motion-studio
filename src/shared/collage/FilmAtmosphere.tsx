import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG, getStopMotionStep } from "../../config/brand";
import { ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { PAPER_GRAIN_PNG_DATA_URI } from "./paperGrain";
import { SafeImg } from "./SafeImg";
import { YOUTUBE_SAFE_ZONE } from "./SafeZoneBox";
import { useTheme } from "./ThemeContext";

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
  const { width, height, fps } = useVideoConfig();
  const isLandscape = width > height;

  const step = getStopMotionStep(fps);
  const steppedTick = Math.floor(frame / step);

  // Deterministic pseudo-random offsets at 12fps
  const grainOffsetX = ((steppedTick * 37) % 140) - 70;
  const grainOffsetY = ((steppedTick * 53) % 140) - 70;
  const grainOpacity = (0.065 + Math.sin(steppedTick * 1.9) * 0.015) * grainStrength;

  // Periodic subtle vertical celluloid scratch lines
  const scratchMargin = Math.round(width * 0.12);
  const scratchSpan = Math.max(200, Math.round(width * 0.76));
  const showScratchA = steppedTick % 7 === 0 || steppedTick % 11 === 0;
  const scratchAX = scratchMargin + ((steppedTick * 173) % scratchSpan);
  const showScratchB = steppedTick % 13 === 0;
  const scratchBX = scratchMargin + ((steppedTick * 241) % scratchSpan);

  // Voice-reactive ambient desk lamp flicker & warm halation bloom
  const lampPulse = 0.07 + voiceEnergy * 0.12 + Math.sin(steppedTick * 0.7) * 0.015;
  const halationOpacity = 0.08 + voiceEnergy * 0.14;

  const { showWatermark, channelName, channelHandle, logoPath, tiktokSafeZone } =
    BRAND_CONFIG;
  const palette = useTheme();
  const shouldRenderWatermark =
    showWatermark &&
    (channelName.trim().length > 0 ||
      channelHandle.trim().length > 0 ||
      logoPath.trim().length > 0);

  return (
    <>
      <AbsoluteFill style={{ pointerEvents: "none", zIndex: ATHAR_Z_INDEX.scrim }}>
        {/* Combined warm desk lamp halation + subtle editorial vignette at Scrim layer (zIndex: 20) */}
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
          transform: `translate3d(${grainOffsetX}px, ${grainOffsetY}px, 0px)`,
          opacity: grainOpacity,
        }}
      />
      </AbsoluteFill>

      {/* Optional corner archival watermark slot rendered at brand badge layer (zIndex: 50) */}
      {shouldRenderWatermark ? (
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            top: isLandscape ? YOUTUBE_SAFE_ZONE.top : 140,
            left: isLandscape ? YOUTUBE_SAFE_ZONE.left : tiktokSafeZone.left,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "4px 12px",
            borderRadius: 6,
            backgroundColor: "rgba(18, 17, 15, 0.42)",
            border: "1px solid rgba(201, 154, 46, 0.36)",
            color: palette.parchment,
            opacity: 0.35,
            boxShadow: "0 2px 10px rgba(0,0,0,0.35)",
            pointerEvents: "none",
            zIndex: ATHAR_Z_INDEX.brandBadge,
          }}
        >
          {logoPath.trim() ? (
            <SafeImg
              src={logoPath}
              style={{ width: 22, height: 22, borderRadius: "50%", objectFit: "cover" }}
            />
          ) : null}
          {channelName.trim() ? (
            <span
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.accent,
                fontSize: 24,
                fontWeight: 700,
                lineHeight: 1.15,
              }}
            >
              {channelName}
            </span>
          ) : null}
          {channelHandle.trim() ? (
            <span
              dir="ltr"
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                color: palette.gold,
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: "0.04em",
              }}
            >
              {channelHandle}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
};
