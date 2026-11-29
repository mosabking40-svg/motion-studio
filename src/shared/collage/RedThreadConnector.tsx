import React, { useMemo } from "react";
import { evolvePath } from "@remotion/paths";
import rough from "roughjs";
import { BRAND_CONFIG } from "../../config/brand";
import type { DeskPosition } from "./types";

export interface RedThreadConnectorProps {
  nodes: DeskPosition[];
  /** Normalized progress across the desk journey (0..1) */
  progress: number;
  /** Optional loop-back thread progress (0..1) during final return sweep */
  loopBackProgress?: number;
  width: number;
  height: number;
  viewBox?: string;
}

/**
 * Draws a continuous hand-drawn crimson editorial thread connecting all scene nodes on the Infinite Desk.
 */
export const RedThreadConnector: React.FC<RedThreadConnectorProps> = ({
  nodes,
  progress,
  loopBackProgress = 0,
  width,
  height,
  viewBox,
}) => {
  const { palette } = BRAND_CONFIG;

  const { threadPaths, pinCircles, loopPaths } = useMemo(() => {
    if (nodes.length < 2) {
      return { threadPaths: [], pinCircles: [], loopPaths: [] };
    }

    const gen = rough.generator({
      options: {
        seed: 1984,
        roughness: 1.5,
        bowing: 2.5,
        stroke: palette.crimson,
        strokeWidth: 6,
      },
    });

    const points: [number, number][] = nodes.map((n) => [n.x, n.y]);
    const mainCurve = gen.curve(points, {
      seed: 1984,
      roughness: 1.4,
      bowing: 2.8,
      stroke: palette.crimson,
      strokeWidth: 6,
    });

    const pins = nodes.flatMap((node, idx) => {
      const c = gen.circle(node.x, node.y, 34, {
        seed: 300 + idx,
        roughness: 1.6,
        stroke: idx === 0 ? palette.gold : palette.crimson,
        strokeWidth: 4,
      });
      return gen.toPaths(c);
    });

    const last = nodes[nodes.length - 1];
    const first = nodes[0];
    const midX = (last.x + first.x) / 2 - 220;
    const midY = (last.y + first.y) / 2;
    const loopCurve = gen.curve(
      [
        [last.x, last.y],
        [midX, midY],
        [first.x, first.y],
      ],
      {
        seed: 777,
        roughness: 1.6,
        stroke: palette.gold,
        strokeWidth: 5,
      },
    );

    return {
      threadPaths: gen.toPaths(mainCurve),
      pinCircles: pins,
      loopPaths: gen.toPaths(loopCurve),
    };
  }, [nodes, palette.crimson, palette.gold]);

  if (nodes.length < 2) return null;

  const clampedProgress = Math.max(0.02, Math.min(1, progress));

  return (
    <svg
      width={width}
      height={height}
      viewBox={viewBox ?? `0 0 ${width} ${height}`}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <g>
        {threadPaths.map((pathInfo, idx) => {
          const evolved = evolvePath(clampedProgress, pathInfo.d);
          return (
            <React.Fragment key={`thread-${idx}`}>
              <path
                d={pathInfo.d}
                fill="none"
                stroke={palette.crimson}
                strokeWidth={14}
                strokeLinecap="round"
                strokeDasharray={evolved.strokeDasharray}
                strokeDashoffset={evolved.strokeDashoffset}
                opacity={0.24}
              />
              <path
                d={pathInfo.d}
                fill="none"
                stroke={palette.crimson}
                strokeWidth={6}
                strokeLinecap="round"
                strokeDasharray={evolved.strokeDasharray}
                strokeDashoffset={evolved.strokeDashoffset}
                opacity={0.92}
              />
            </React.Fragment>
          );
        })}
      </g>

      {pinCircles.map((pin, idx) => {
        const nodeThreshold = idx / Math.max(1, pinCircles.length - 1);
        const visible = clampedProgress >= nodeThreshold * 0.92;
        if (!visible) return null;
        return (
          <path
            key={`pin-${idx}`}
            d={pin.d}
            fill="none"
            stroke={pin.stroke || palette.gold}
            strokeWidth={3.5}
            opacity={0.7}
          />
        );
      })}

      {loopBackProgress > 0.01 &&
        loopPaths.map((lp, idx) => {
          const evolved = evolvePath(Math.min(1, loopBackProgress), lp.d);
          return (
            <path
              key={`loop-${idx}`}
              d={lp.d}
              fill="none"
              stroke={palette.gold}
              strokeWidth={5}
              strokeLinecap="round"
              strokeDasharray={evolved.strokeDasharray}
              strokeDashoffset={evolved.strokeDashoffset}
              opacity={0.85}
            />
          );
        })}
    </svg>
  );
};
