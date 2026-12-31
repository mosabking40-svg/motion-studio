import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { noise2D } from "./vectorMath";

export interface CinemaAtmosphereProps {
  /** Number of deterministic warm-gold / ivory bokeh dust motes (14-18 recommended). */
  moteCount?: number;
  /** Optional opacity multiplier (default 1.0). */
  intensity?: number;
  /** Deterministic seed prefix isolating variation per episode/stage. */
  seedKey?: string;
}

interface BokehMoteSpec {
  id: number;
  baseX: number; // % [0..100]
  baseY: number; // % [0..100]
  radiusPx: number;
  blurPx: number;
  baseOpacity: number; // [0.15..0.38]
  depthSpeed: number;
  isWarmGold: boolean;
  driftAmpX: number;
  driftAmpY: number;
  phase: number;
}

function hashUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function buildBokehMotes(count: number, seedKey: string): BokehMoteSpec[] {
  const safeCount = Math.max(14, Math.min(18, Math.round(count)));
  const motes: BokehMoteSpec[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const r0 = hashUnit(`${seedKey}-x-${i}`);
    const r1 = hashUnit(`${seedKey}-y-${i}`);
    const r2 = hashUnit(`${seedKey}-sz-${i}`);
    const r3 = hashUnit(`${seedKey}-op-${i}`);
    const r4 = hashUnit(`${seedKey}-dp-${i}`);
    const r5 = hashUnit(`${seedKey}-col-${i}`);

    // Bias motes gently away from the raised TikTok caption safe band (y ~ 66%..78%)
    // and center headline focus while keeping natural full-frame atmospheric parallax.
    const bandChoice = i % 3;
    const baseX =
      bandChoice === 0
        ? 4 + r0 * 24
        : bandChoice === 1
          ? 72 + r0 * 24
          : 12 + r0 * 76;
    const baseY =
      bandChoice === 2
        ? r1 < 0.58
          ? 6 + r1 * 34
          : 80 + (r1 - 0.58) * 38
        : 8 + r1 * 84;

    // Three depth planes: crisp near-mid (1px), soft mid (2.2px), dreamy background bokeh (3.4-4px)
    const plane = i % 3;
    const blurPx = plane === 0 ? 1.0 + r4 * 0.5 : plane === 1 ? 2.0 + r4 * 0.8 : 3.2 + r4 * 0.8;
    const radiusPx = plane === 0 ? 3 + r2 * 2.5 : plane === 1 ? 5 + r2 * 4 : 8 + r2 * 6;
    const depthSpeed = plane === 0 ? 0.52 : plane === 1 ? 0.34 : 0.19;
    const baseOpacity = 0.15 + r3 * 0.23; // Strictly within [0.15 .. 0.38]

    motes.push({
      id: i,
      baseX,
      baseY,
      radiusPx: Number(radiusPx.toFixed(1)),
      blurPx: Number(blurPx.toFixed(2)),
      baseOpacity: Number(baseOpacity.toFixed(3)),
      depthSpeed,
      isWarmGold: r5 >= 0.28,
      driftAmpX: 18 + r4 * 26,
      driftAmpY: 14 + r2 * 24,
      phase: r0 * 10.0,
    });
  }
  return motes;
}

/**
 * Deterministic Atmospheric Bokeh Dust Layer (`src/motion/CinemaAtmosphere.tsx`).
 *
 * Renders 14-18 softly blurred warm-gold (`#F2C94C`) and ivory (`#FAF6EE`) dust motes
 * drifting organically via `noise2D` across 3 parallax depth planes (`blur(1px..4px)`,
 * low opacity `0.15..0.38`) without obscuring Arabic typography or ACT/TikTok safe zones.
 */
export const CinemaAtmosphere: React.FC<CinemaAtmosphereProps> = ({
  moteCount = 16,
  intensity = 1.0,
  seedKey = "athar-cinema",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const tSec = frame / safeFps;
  const clampedIntensity = Math.max(0, Math.min(1.2, intensity));
  const motes = React.useMemo(() => buildBokehMotes(moteCount, seedKey), [moteCount, seedKey]);

  return (
    <AbsoluteFill
      data-component="CinemaAtmosphere"
      data-mote-count={String(motes.length)}
      aria-hidden
      style={{
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      {motes.map((mote) => {
        const nx = noise2D(`${seedKey}-bx-${mote.id}`, tSec * mote.depthSpeed, mote.phase);
        const ny = noise2D(`${seedKey}-by-${mote.id}`, tSec * mote.depthSpeed * 0.85, mote.phase + 3.7);
        const breathe = 0.82 + 0.18 * Math.sin(tSec * (0.7 + mote.depthSpeed) + mote.phase);
        const dx = nx * mote.driftAmpX;
        const dy = ny * mote.driftAmpY - ((tSec * 4.5 * mote.depthSpeed) % 36);
        const opacity = Math.max(0.15, Math.min(0.38, mote.baseOpacity * breathe * clampedIntensity));
        const diameter = Math.round(mote.radiusPx * 2);
        const coreColor = mote.isWarmGold ? "rgba(242, 201, 76, 0.92)" : "rgba(250, 246, 238, 0.86)";
        const haloColor = mote.isWarmGold ? "rgba(242, 201, 76, 0.18)" : "rgba(250, 246, 238, 0.14)";

        return (
          <div
            key={mote.id}
            data-bokeh-mote={String(mote.id)}
            style={{
              position: "absolute",
              left: `${mote.baseX.toFixed(2)}%`,
              top: `${mote.baseY.toFixed(2)}%`,
              width: diameter,
              height: diameter,
              borderRadius: "50%",
              background: `radial-gradient(circle, ${coreColor} 0%, ${haloColor} 60%, rgba(242, 201, 76, 0) 100%)`,
              filter: `blur(${mote.blurPx.toFixed(2)}px)`,
              opacity: Number(opacity.toFixed(3)),
              transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px)`,
              willChange: "transform, opacity",
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};
