import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { PaperCutout } from "./PaperCutout";
import { useTheme } from "./ThemeContext";

/**
 * Rich tactile editorial backdrop driven by the active mood theme:
 * warm charcoal/slate/obsidian base, subtle living radial spotlight,
 * faint architectural drafting grid + editorial paper texture.
 */
export const EditorialBackdrop: React.FC<{
  src?: string;
  spotlightColor?: string;
  spotlightY?: string;
  gridOpacity?: number;
}> = ({
  src,
  spotlightColor,
  spotlightY = "34%",
  gridOpacity = 0.065,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = useTheme();
  const timeSec = frame / Math.max(1, fps);
  const lightPulse = 0.06 + Math.sin(timeSec * 2.75) * 0.02;
  const effectiveSpotlight = spotlightColor ?? theme.spotlightSecondary;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: theme.surface,
        backgroundImage: [
          `radial-gradient(ellipse 72% 48% at 50% ${spotlightY}, ${effectiveSpotlight} 0%, rgba(243, 239, 230, ${lightPulse.toFixed(3)}) 38%, rgba(20, 19, 17, 0) 76%)`,
          `linear-gradient(rgba(243,239,230,${gridOpacity}) 1px, transparent 1px)`,
          `linear-gradient(90deg, rgba(243,239,230,${gridOpacity}) 1px, transparent 1px)`,
          `linear-gradient(90deg, transparent 78px, rgba(201,154,46,0.055) 78px, rgba(201,154,46,0.055) 79px, transparent 79px)`,
          "repeating-linear-gradient(0deg, rgba(243,239,230,0.032) 0px, rgba(243,239,230,0.032) 1px, transparent 1px, transparent 44px)",
        ].join(", "),
        backgroundSize: "100% 100%, 120px 120px, 120px 120px, 100% 100%, 100% 100%",
      }}
    >
      {src ? (
        <PaperCutout
          src={src}
          delayFrames={0}
          shadowDepth="low"
          style={{ width: "100%", height: "100%", opacity: 0.34 }}
          imgStyle={{ objectFit: "cover" }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * Reusable layered torn-parchment archival accent card in midground parallax space.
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
  opacity = 0.14,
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
        rotate,
        translate: `0px ${translateY.toFixed(1)}px`,
        backgroundColor: theme.parchment,
        backgroundImage:
          "repeating-linear-gradient(0deg, rgba(20,20,20,0.08) 0px, rgba(20,20,20,0.08) 1px, transparent 1px, transparent 34px)",
        opacity,
        clipPath:
          "polygon(0% 5%, 16% 1%, 38% 4%, 64% 0%, 86% 4%, 100% 2%, 99% 94%, 79% 99%, 55% 95%, 28% 99%, 1% 94%)",
        borderTop: `3px solid ${borderAccent}`,
        borderBottom: `2px solid ${borderAccent}`,
        boxShadow: "0 20px 50px rgba(0,0,0,0.55)",
        pointerEvents: "none",
      }}
    />
  );
};
