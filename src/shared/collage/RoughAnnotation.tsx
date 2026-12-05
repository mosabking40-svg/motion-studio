import React, { useId, useMemo } from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import rough from "roughjs";
import { BRAND_CONFIG } from "../../config/brand";
import type { RoughAnnotationType } from "./types";

export interface RoughAnnotationProps {
  type: RoughAnnotationType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  strokeWidth?: number;
  startFrame?: number;
  durationFrames?: number;
  seed?: number;
  opacity?: number;
  /** SVG feDisplacementMap ink-on-paper edge scale (1.5-2.2 recommended) */
  inkDisplacementScale?: number;
  /** Keep pixel stroke width uniform inside proportional SVG overlays */
  nonScalingStroke?: boolean;
}

const EDITORIAL_CRIMSON_INK = "#B91C1C";
const EDITORIAL_CHALK_GOLD = "#C99A2E";

const resolveEditorialInk = (
  color?: string,
  explicitOpacity?: number,
): { strokeColor: string; inkOpacity: number } => {
  const key = (color || "crimson").toLowerCase();
  if (key === "crimson" || key === "#dc2626" || key === "#b91c1c") {
    return {
      strokeColor: EDITORIAL_CRIMSON_INK,
      inkOpacity: explicitOpacity ?? 0.85,
    };
  }
  if (key === "gold" || key === "#eab308" || key === "#c99a2e") {
    return {
      strokeColor: EDITORIAL_CHALK_GOLD,
      inkOpacity: explicitOpacity ?? 0.88,
    };
  }
  if (key === "parchment") {
    return {
      strokeColor: BRAND_CONFIG.palette.parchment,
      inkOpacity: explicitOpacity ?? 0.86,
    };
  }
  if (key === "ink") {
    return {
      strokeColor: BRAND_CONFIG.palette.ink,
      inkOpacity: explicitOpacity ?? 0.88,
    };
  }
  return {
    strokeColor: color || EDITORIAL_CRIMSON_INK,
    inkOpacity: explicitOpacity ?? 0.85,
  };
};

/**
 * Vox-style dry-ink / matte-chalk hand-drawn SVG annotation:
 * - Single confident stroke (disableMultiStroke: true), 6px-8px rounded brush
 * - Static-seed SVG ink-on-paper displacement filter (1.5-2.2)
 * - Editorial matte tones: crimson (#B91C1C @ 0.85) & chalk gold (#C99A2E @ 0.88)
 */
export const RoughAnnotation: React.FC<RoughAnnotationProps> = ({
  type,
  x,
  y,
  width,
  height,
  color,
  strokeWidth = 7,
  startFrame,
  durationFrames,
  seed = 42,
  opacity,
  inkDisplacementScale = 1.85,
  nonScalingStroke = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const filterId = useId().replace(/:/g, "");
  const { strokeColor, inkOpacity } = resolveEditorialInk(color, opacity);
  const brushWidth = Math.max(6, Math.min(8, strokeWidth));
  const clampedDisp = Math.max(1.5, Math.min(2.2, inkDisplacementScale));

  const pathInfos = useMemo(() => {
    const minDim = Math.max(12, Math.min(width, height));
    const roughness = 1.25;
    const bowing = 1.45;

    const gen = rough.generator({
      options: {
        seed,
        roughness,
        bowing,
        stroke: strokeColor,
        strokeWidth: brushWidth,
        disableMultiStroke: true,
        curveFitting: 0.96,
      },
    });

    const cx = x + width / 2;
    const cy = y + height / 2;
    const padX = width * 0.06;
    const padY = height * 0.06;

    if (type === "circle") {
      const drawable = gen.ellipse(cx, cy, width + padX * 1.1, height + padY * 1.1, {
        seed,
        roughness: 1.35,
        bowing: 1.5,
        stroke: strokeColor,
        strokeWidth: brushWidth,
        disableMultiStroke: true,
      });
      return gen.toPaths(drawable);
    }

    if (type === "underline") {
      const lineY = y + height + padY * 0.4;
      const line = gen.line(x + padX * 0.3, lineY, x + width - padX * 0.3, lineY - padY * 0.2, {
        seed,
        roughness: 1.15,
        bowing: 1.3,
        stroke: strokeColor,
        strokeWidth: brushWidth,
        disableMultiStroke: true,
      });
      return gen.toPaths(line);
    }

    if (type === "cross-out") {
      const s1 = gen.line(x + padX * 0.45, y + padY * 0.45, x + width - padX * 0.45, y + height - padY * 0.45, {
        seed,
        roughness: 1.15,
        stroke: strokeColor,
        strokeWidth: Math.min(8, brushWidth + 0.5),
        disableMultiStroke: true,
      });
      const s2 = gen.line(x + width - padX * 0.45, y + padY * 0.55, x + padX * 0.45, y + height - padY * 0.35, {
        seed: seed + 7,
        roughness: 1.15,
        stroke: strokeColor,
        strokeWidth: Math.min(8, brushWidth + 0.5),
        disableMultiStroke: true,
      });
      return [...gen.toPaths(s1), ...gen.toPaths(s2)];
    }

    if (type === "arrow") {
      const startX = x;
      const startY = y + height;
      const endX = x + width;
      const endY = y;
      const headLen = Math.max(10, minDim * 0.16);
      const angle = Math.atan2(endY - startY, endX - startX);

      const shaft = gen.curve(
        [
          [startX, startY],
          [startX + width * 0.42, startY + (endY - startY) * 0.65],
          [endX, endY],
        ],
        { seed, roughness, stroke: strokeColor, strokeWidth: brushWidth, disableMultiStroke: true },
      );
      const head1 = gen.line(
        endX - headLen * Math.cos(angle - 0.5),
        endY - headLen * Math.sin(angle - 0.5),
        endX,
        endY,
        { seed: seed + 2, stroke: strokeColor, strokeWidth: brushWidth, disableMultiStroke: true },
      );
      const head2 = gen.line(
        endX - headLen * Math.cos(angle + 0.5),
        endY - headLen * Math.sin(angle + 0.5),
        endX,
        endY,
        { seed: seed + 5, stroke: strokeColor, strokeWidth: brushWidth, disableMultiStroke: true },
      );
      return [...gen.toPaths(shaft), ...gen.toPaths(head1), ...gen.toPaths(head2)];
    }

    const bDepth = Math.max(12, width * 0.12);
    const leftBracket = gen.linearPath(
      [
        [x + bDepth, y],
        [x - padX * 0.3, y],
        [x - padX * 0.3, y + height],
        [x + bDepth, y + height],
      ],
      { seed, roughness, stroke: strokeColor, strokeWidth: brushWidth, disableMultiStroke: true },
    );
    const rightBracket = gen.linearPath(
      [
        [x + width - bDepth, y],
        [x + width + padX * 0.3, y],
        [x + width + padX * 0.3, y + height],
        [x + width - bDepth, y + height],
      ],
      { seed: seed + 9, roughness, stroke: strokeColor, strokeWidth: brushWidth, disableMultiStroke: true },
    );
    return [...gen.toPaths(leftBracket), ...gen.toPaths(rightBracket)];
  }, [type, x, y, width, height, strokeColor, brushWidth, seed]);

  const resolvedStart = startFrame ?? Math.round(0.32 * fps);
  const drawFrames = Math.max(4, durationFrames ?? Math.round(0.45 * fps));
  const springDraw = spring({
    frame: Math.max(0, frame - resolvedStart),
    fps,
    config: { damping: 15, stiffness: 190, mass: 0.7 },
  });
  const rawProgress = durationFrames !== undefined
    ? interpolate(
        frame,
        [resolvedStart, resolvedStart + drawFrames],
        [0, 1],
        {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.out(Easing.cubic),
        },
      )
    : springDraw;

  if (rawProgress <= 0.001) {
    return null;
  }

  return (
    <>
      <defs>
        <filter id={`ink-edge-${filterId}`} x="-12%" y="-12%" width="124%" height="124%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.065"
            numOctaves="2"
            seed={seed}
            result="paperNoise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="paperNoise"
            scale={clampedDisp}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
      <g opacity={inkOpacity} filter={`url(#ink-edge-${filterId})`}>
        {pathInfos.map((info, idx) => {
          const count = pathInfos.length;
          const segStart = idx / count;
          const segEnd = (idx + 1) / count;
          const localProgress = Math.max(
            0,
            Math.min(1, (rawProgress - segStart) / Math.max(0.01, segEnd - segStart)),
          );
          if (localProgress <= 0.001) return null;
          const isComplete = localProgress >= 0.995;

          return (
            <path
              key={`${type}-${seed}-${idx}`}
              d={info.d}
              pathLength={1}
              fill="none"
              stroke={info.stroke || strokeColor}
              strokeWidth={brushWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect={nonScalingStroke ? "non-scaling-stroke" : undefined}
              strokeDasharray={isComplete ? undefined : "1 1"}
              strokeDashoffset={isComplete ? undefined : 1 - localProgress}
            />
          );
        })}
      </g>
    </>
  );
};
