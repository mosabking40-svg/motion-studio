import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SafeImg } from "./SafeImg";
import { useTheme } from "./ThemeContext";

/**
 * Living dark obsidian Athar backdrop driven by the active mood theme:
 * multi-stop obsidian/charcoal radial core, slowly drifting subtle focal spotlight,
 * and faint dark architectural grid lines.
 */
export const EditorialBackdrop: React.FC<{
  src?: string;
  focalPoint?: { x: number; y: number } | null;
  spotlightColor?: string;
  spotlightY?: string;
  gridOpacity?: number;
}> = ({
  src,
  focalPoint,
  spotlightColor,
  spotlightY = "36%",
  gridOpacity = 0.048,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = useTheme();
  const timeSec = frame / Math.max(1, fps);
  const spotDriftX = 50 + Math.sin(timeSec * 0.42) * 8;
  const spotDriftYOffset = Math.cos(timeSec * 0.34) * 3.5;
  const lightPulse = 0.08 + Math.sin(timeSec * 2.1) * 0.025;
  const effectiveSpotlight = spotlightColor ?? theme.spotlightSecondary;

  const baseSpotYNum = Number.parseFloat(spotlightY);
  const resolvedSpotY = Number.isFinite(baseSpotYNum)
    ? `${(baseSpotYNum + spotDriftYOffset).toFixed(1)}%`
    : spotlightY;
  const photoScale = interpolate(timeSec, [0, 6], [1.0, 1.07], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: theme.obsidian,
        backgroundImage: [
          `radial-gradient(circle 48% at ${spotDriftX.toFixed(1)}% ${resolvedSpotY}, ${theme.spotlightPrimary} 0%, ${effectiveSpotlight} 34%, rgba(20, 19, 17, 0) 74%)`,
          `radial-gradient(ellipse 84% 64% at 50% ${resolvedSpotY}, rgba(212, 175, 55, ${lightPulse.toFixed(3)}) 0%, ${theme.surface} 52%, ${theme.obsidian} 100%)`,
          `linear-gradient(rgba(243,239,230,${gridOpacity}) 1px, transparent 1px)`,
          `linear-gradient(90deg, rgba(243,239,230,${gridOpacity}) 1px, transparent 1px)`,
          `linear-gradient(90deg, transparent 78px, rgba(212,175,55,0.045) 78px, rgba(212,175,55,0.045) 79px, transparent 79px)`,
        ].join(", "),
        backgroundSize: "100% 100%, 100% 100%, 120px 120px, 120px 120px, 100% 100%",
        overflow: "hidden",
      }}
    >
      {src ? (
        <>
          <SafeImg
            src={src}
            alt="Archival documentary backdrop"
            fallback={null}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition:
                focalPoint && Number.isFinite(focalPoint.x) && Number.isFinite(focalPoint.y)
                  ? `${Math.min(95, Math.max(5, focalPoint.x))}% ${Math.min(95, Math.max(5, focalPoint.y))}%`
                  : "50% 24%",
              opacity: 0.42,
              transform: `scale(${photoScale.toFixed(4)})`,
              filter: "contrast(1.08) saturate(0.68) brightness(0.76)",
            }}
          />
          <div
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              background: [
                "linear-gradient(180deg, rgba(11, 9, 7, 0.56) 0%, rgba(11, 9, 7, 0.34) 44%, rgba(11, 9, 7, 0.78) 100%)",
                "radial-gradient(ellipse at 50% 42%, transparent 32%, rgba(11, 9, 7, 0.64) 100%)",
              ].join(", "),
              pointerEvents: "none",
            }}
          />
        </>
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * Reusable dark smoked-obsidian archival accent band in midground parallax space
 * (replaces legacy flat beige stripes with deep crimson/gold rimmed layers).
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
  rotate = "-3deg",
  opacity = 0.22,
  accentColor,
  left = -60,
  right = -60,
  translateY = 0,
}) => {
  const theme = useTheme();
  const borderAccent = accentColor ?? theme.gold;

  return (
    <div
      style={{
        position: "absolute",
        top,
        left,
        right,
        height,
        transform: `translate3d(0px, ${translateY.toFixed(1)}px, 0px) rotate(${rotate})`,
        backgroundColor: "rgba(22, 20, 18, 0.92)",
        backgroundImage: [
          `linear-gradient(135deg, rgba(220, 38, 38, 0.09) 0%, rgba(12, 11, 10, 0) 48%, rgba(212, 175, 55, 0.08) 100%)`,
          "repeating-linear-gradient(0deg, rgba(243,239,230,0.05) 0px, rgba(243,239,230,0.05) 1px, transparent 1px, transparent 34px)",
        ].join(", "),
        opacity,
        clipPath:
          "polygon(0% 5%, 16% 1%, 38% 4%, 64% 0%, 86% 4%, 100% 2%, 99% 94%, 79% 99%, 55% 95%, 28% 99%, 1% 94%)",
        borderTop: `2px solid ${borderAccent}`,
        borderBottom: `1px solid ${theme.crimson}`,
        boxShadow: "0 22px 54px rgba(0, 0, 0, 0.72)",
        pointerEvents: "none",
      }}
    />
  );
};
