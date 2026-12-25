import React from "react";
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { COLLAGE_PALETTE } from "./palette";

export type HandDrawnMarkKind =
  | "hand_circle"
  | "hand_underline"
  | "hand_cross_x"
  | "hand_arrow";

export interface HandDrawnMarkProps {
  kind: HandDrawnMarkKind;
  /** Stroke color: warm gold (#D4AF37) or archival crimson (#C62828) */
  color?: "gold" | "crimson" | string;
  /** Frame index (local to active Sequence) when drawing starts */
  startFrame?: number;
  /** Drawing animation duration in frames */
  drawFrames?: number;
  /** Stroke width in SVG units */
  strokeWidth?: number;
  width?: number | string;
  height?: number | string;
  style?: React.CSSProperties;
}

const resolveMarkStroke = (color: HandDrawnMarkProps["color"]): string => {
  if (!color || color === "gold") return COLLAGE_PALETTE.gold;
  if (color === "crimson") return COLLAGE_PALETTE.crimson;
  return color;
};

/**
 * Lightweight animated hand-drawn SVG marks (`strokeDashoffset`, ZERO CSS blur):
 * - `hand_circle`: rough organic loop circling a key cutout or metric
 * - `hand_underline`: sweeping archival marker underline
 * - `hand_cross_x`: bold crimson X slashing across myths/traps
 * - `hand_arrow`: curved ink arrow connecting evidence to a stamp
 */
export const HandDrawnMark: React.FC<HandDrawnMarkProps> = ({
  kind,
  color = "gold",
  startFrame = 6,
  drawFrames,
  strokeWidth = 6,
  width = "100%",
  height = "100%",
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const dur = Math.max(6, drawFrames ?? Math.round(0.45 * safeFps));
  const stroke = resolveMarkStroke(color);

  const progress = interpolate(frame, [startFrame, startFrame + dur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  if (progress <= 0.01) return null;

  const dashProps = (segProgress: number) => ({
    pathLength: 1,
    fill: "none",
    stroke,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeDasharray: segProgress >= 0.999 ? undefined : "1 1",
    strokeDashoffset: segProgress >= 0.999 ? undefined : 1 - segProgress,
  });

  if (kind === "hand_circle") {
    return (
      <svg
        data-component="HandDrawnMark"
        data-mark-kind="hand_circle"
        viewBox="0 0 220 220"
        width={width}
        height={height}
        aria-hidden
        style={{ overflow: "visible", pointerEvents: "none", ...style }}
      >
        <path
          d="M 118 22 C 176 18, 206 62, 198 118 C 190 176, 144 206, 92 198 C 36 189, 14 142, 24 88 C 32 42, 76 16, 134 26"
          {...dashProps(progress)}
        />
      </svg>
    );
  }

  if (kind === "hand_underline") {
    return (
      <svg
        data-component="HandDrawnMark"
        data-mark-kind="hand_underline"
        viewBox="0 0 240 28"
        preserveAspectRatio="none"
        width={width}
        height={height}
        aria-hidden
        style={{ overflow: "visible", pointerEvents: "none", ...style }}
      >
        <path
          d="M 6 18 Q 62 8, 122 16 T 234 12"
          {...dashProps(progress)}
        />
      </svg>
    );
  }

  if (kind === "hand_cross_x") {
    const leg1 = Math.min(1, progress * 2);
    const leg2 = Math.max(0, Math.min(1, (progress - 0.5) * 2));
    return (
      <svg
        data-component="HandDrawnMark"
        data-mark-kind="hand_cross_x"
        viewBox="0 0 180 180"
        width={width}
        height={height}
        aria-hidden
        style={{ overflow: "visible", pointerEvents: "none", ...style }}
      >
        <path d="M 24 28 Q 88 92, 156 154" {...dashProps(leg1)} stroke={color === "gold" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson} />
        {leg2 > 0.01 ? (
          <path d="M 154 24 Q 90 92, 26 158" {...dashProps(leg2)} stroke={color === "gold" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson} />
        ) : null}
      </svg>
    );
  }

  // hand_arrow
  const shaft = Math.min(1, progress / 0.72);
  const head = Math.max(0, Math.min(1, (progress - 0.72) / 0.28));
  return (
    <svg
      data-component="HandDrawnMark"
      data-mark-kind="hand_arrow"
      viewBox="0 0 220 120"
      width={width}
      height={height}
      aria-hidden
      style={{ overflow: "visible", pointerEvents: "none", ...style }}
    >
      <path d="M 14 96 Q 92 14, 198 34" {...dashProps(shaft)} />
      {head > 0.01 ? (
        <path d="M 172 18 L 200 34 L 176 56" {...dashProps(head)} />
      ) : null}
    </svg>
  );
};

export const HandCircle: React.FC<Omit<HandDrawnMarkProps, "kind">> = (props) => (
  <HandDrawnMark kind="hand_circle" {...props} />
);
export const HandUnderline: React.FC<Omit<HandDrawnMarkProps, "kind">> = (props) => (
  <HandDrawnMark kind="hand_underline" {...props} />
);
export const HandCrossX: React.FC<Omit<HandDrawnMarkProps, "kind">> = (props) => (
  <HandDrawnMark kind="hand_cross_x" {...props} />
);
export const HandArrow: React.FC<Omit<HandDrawnMarkProps, "kind">> = (props) => (
  <HandDrawnMark kind="hand_arrow" {...props} />
);
