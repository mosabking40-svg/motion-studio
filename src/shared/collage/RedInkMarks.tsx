import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { useTheme } from "./ThemeContext";

export interface InkMarkProps {
  /** Manual 0..1 reveal progress; when omitted, animates automatically via spring() */
  progress?: number;
  /** Local frame when the stroke begins (defaults to ~0.18s in current sequence) */
  triggerFrame?: number;
  /** Timing trigger in seconds (overridden if triggerFrame is passed) */
  triggerSeconds?: number;
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  style?: React.CSSProperties;
}

const useResolvedInkProgress = (
  explicitProgress: number | undefined,
  triggerFrame: number | undefined,
  triggerSeconds: number,
  springConfig = { damping: 14, stiffness: 210, mass: 0.7 },
): number => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (typeof explicitProgress === "number") {
    return Math.max(0, Math.min(1, explicitProgress));
  }
  const startF =
    typeof triggerFrame === "number"
      ? triggerFrame
      : Math.max(0, Math.round(triggerSeconds * fps));
  return spring({
    frame: Math.max(0, frame - startF),
    fps,
    config: springConfig,
  });
};

/**
 * Hand-drawn crimson/gold SVG stroke-dashoffset underline sweeping smoothly beneath key phrases.
 */
export const InkUnderline: React.FC<
  InkMarkProps & {
    variant?: "single" | "double" | "arc";
  }
> = ({
  progress,
  triggerFrame,
  triggerSeconds = 0.22,
  color,
  strokeWidth = 5,
  opacity = 0.94,
  variant = "double",
  style,
}) => {
  const theme = useTheme();
  const strokeColor = color ?? theme.crimson;
  const p1 = useResolvedInkProgress(progress, triggerFrame, triggerSeconds);
  const p2 = interpolate(p1, [0.22, 1], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (p1 <= 0.01) return null;

  return (
    <svg
      viewBox="0 0 320 26"
      preserveAspectRatio="none"
      style={{
        width: "100%",
        height: 22,
        overflow: "visible",
        pointerEvents: "none",
        ...style,
      }}
    >
      <path
        d={
          variant === "arc"
            ? "M 8 16 Q 160 3 312 15"
            : "M 6 11 Q 84 6 164 11 T 314 9"
        }
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p1}
        opacity={opacity}
      />
      {variant === "double" ? (
        <path
          d="M 22 20 Q 152 14 298 19"
          fill="none"
          stroke={theme.gold}
          strokeWidth={Math.max(2, strokeWidth * 0.55)}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - p2}
          opacity={opacity * 0.82}
        />
      ) : null}
    </svg>
  );
};

/**
 * Organic hand-drawn SVG red ink circle enclosing a focal stat, phrase, or word.
 */
export const InkCircle: React.FC<InkMarkProps> = ({
  progress,
  triggerFrame,
  triggerSeconds = 0.35,
  color,
  strokeWidth = 4.5,
  opacity = 0.94,
  style,
}) => {
  const theme = useTheme();
  const strokeColor = color ?? theme.crimson;
  const p = useResolvedInkProgress(progress, triggerFrame, triggerSeconds, {
    damping: 15,
    stiffness: 175,
    mass: 0.78,
  });

  if (p <= 0.01) return null;

  return (
    <svg
      viewBox="0 0 260 130"
      preserveAspectRatio="none"
      style={{
        position: "absolute",
        inset: "-22px -36px",
        width: "calc(100% + 72px)",
        height: "calc(100% + 44px)",
        overflow: "visible",
        pointerEvents: "none",
        ...style,
      }}
    >
      <path
        d="M 228 24 C 254 54, 238 110, 134 118 C 30 124, 6 92, 12 56 C 18 20, 104 6, 206 16 C 232 18, 246 34, 234 50"
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        opacity={opacity}
      />
    </svg>
  );
};

/**
 * Sharp crimson ink strikethrough crossing out a myth or flawed belief.
 */
export const InkStrike: React.FC<
  InkMarkProps & {
    doubleStroke?: boolean;
  }
> = ({
  progress,
  triggerFrame,
  triggerSeconds = 0.45,
  color,
  strokeWidth = 6,
  opacity = 0.96,
  doubleStroke = true,
  style,
}) => {
  const theme = useTheme();
  const strokeColor = color ?? theme.crimson;
  const p = useResolvedInkProgress(progress, triggerFrame, triggerSeconds, {
    damping: 13,
    stiffness: 260,
    mass: 0.58,
  });
  const p2 = interpolate(p, [0.35, 1], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (p <= 0.01) return null;

  return (
    <svg
      viewBox="0 0 300 48"
      preserveAspectRatio="none"
      style={{
        position: "absolute",
        left: -6,
        right: -6,
        top: "50%",
        transform: "translate3d(0, -50%, 0)",
        width: "calc(100% + 12px)",
        height: 44,
        overflow: "visible",
        pointerEvents: "none",
        ...style,
      }}
    >
      <path
        d="M 6 32 Q 145 14 294 22"
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        opacity={opacity}
      />
      {doubleStroke ? (
        <path
          d="M 18 19 Q 155 29 282 14"
          fill="none"
          stroke={strokeColor}
          strokeWidth={Math.max(3, strokeWidth * 0.6)}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - p2}
          opacity={opacity * 0.78}
        />
      ) : null}
    </svg>
  );
};

/**
 * Iconic Athar crimson paintbrush smear sweeping across/behind the hook's power keyword
 * inside frames 4–16 (completing within 0.45s for zero-latency scroll stopping).
 */
export const BrushStrokeHighlight: React.FC<
  InkMarkProps & {
    triggerSeconds?: number;
  }
> = ({
  progress,
  triggerFrame,
  triggerSeconds = 0.07,
  color,
  opacity = 0.92,
  style,
}) => {
  const theme = useTheme();
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const defaultFrameTrigger = Math.max(2, Math.round(triggerSeconds * fps));
  const startF = typeof triggerFrame === "number" ? triggerFrame : defaultFrameTrigger;
  const springP = spring({
    frame: Math.max(0, frame - startF),
    fps,
    config: { damping: 14, stiffness: 300, mass: 0.52 },
  });
  const p = typeof progress === "number" ? Math.max(0, Math.min(1, progress)) : springP;
  const fillColor = color ?? theme.crimson;

  if (p <= 0.01) return null;

  return (
    <svg
      viewBox="0 0 420 76"
      preserveAspectRatio="none"
      style={{
        position: "absolute",
        inset: "-6px -14px",
        width: "calc(100% + 28px)",
        height: "calc(100% + 12px)",
        overflow: "visible",
        pointerEvents: "none",
        ...style,
      }}
    >
      {/* Main sweeping brush body */}
      <path
        d="M 14 42 Q 120 26 225 38 T 408 32"
        fill="none"
        stroke={fillColor}
        strokeWidth={38}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        opacity={opacity * 0.86}
      />
      {/* Painterly bristled edge accent */}
      <path
        d="M 28 24 Q 160 15 386 22"
        fill="none"
        stroke={fillColor}
        strokeWidth={12}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        opacity={opacity * 0.54}
      />
      {/* Warm gold/ember gleam along top of brush slash */}
      <path
        d="M 42 54 Q 200 48 394 50"
        fill="none"
        stroke={theme.gold}
        strokeWidth={4}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        opacity={opacity * 0.42}
      />
    </svg>
  );
};
