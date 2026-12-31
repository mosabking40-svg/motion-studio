import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { softLand, whipCurve } from "./physics";
import { computeLineBoilOffset, evolvePath, morphSvgPaths, noise2D, type VectorIconShape } from "./vectorMath";

const PAPER_SEAM = "#EAE4D7";
const GOLD = "#D4AF37";
const CHARCOAL = "#0E1014";

export interface PaperPeelTransitionProps {
  /** Local frame within the active beat (or distance from cut boundary) */
  localFrame: number;
  /** Transition window length in frames (default 12) */
  durationFrames?: number;
  /** Reverse direction for RTL exit/entry symmetry */
  direction?: "rtl" | "ltr";
  children?: React.ReactNode;
}

/**
 * Tactile diagonal `clipPath` paper-peel wipe with `#EAE4D7` torn paper seam strip.
 * Zero timeline shortening, zero audio drift, pure GPU-free `clipPath` + `transform`.
 */
export const PaperPeelTransition: React.FC<PaperPeelTransitionProps> = ({
  localFrame,
  durationFrames = 12,
  direction = "rtl",
  children,
}) => {
  const safeDur = Math.max(4, durationFrames);
  const t = Math.max(0, Math.min(1, localFrame / safeDur));
  const e = softLand(t);
  const seamPos = direction === "rtl" ? 100 - e * 116 : e * 116 - 16;
  const tilt = 12;

  const topEdge = Math.max(0, Math.min(100, seamPos + tilt));
  const botEdge = Math.max(0, Math.min(100, seamPos - tilt));

  const clipPoly =
    direction === "rtl"
      ? `polygon(${topEdge.toFixed(2)}% 0%, 100% 0%, 100% 100%, ${botEdge.toFixed(2)}% 100%)`
      : `polygon(0% 0%, ${topEdge.toFixed(2)}% 0%, ${botEdge.toFixed(2)}% 100%, 0% 100%)`;

  return (
    <AbsoluteFill data-component="PaperPeelTransition" style={{ overflow: "hidden" }}>
      <AbsoluteFill style={{ clipPath: t >= 0.995 ? undefined : clipPoly }}>{children}</AbsoluteFill>
      {t > 0.01 && t < 0.985 ? (
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: "-12%",
            bottom: "-12%",
            left: `${seamPos.toFixed(2)}%`,
            width: 24,
            backgroundColor: PAPER_SEAM,
            borderRight: `3px solid ${GOLD}`,
            transform: `translate3d(-50%, 0px, 0px) rotate(${(direction === "rtl" ? 10 : -10).toFixed(1)}deg)`,
            opacity: Math.max(0, Math.min(1, (1 - t) * 1.45)),
            pointerEvents: "none",
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

export interface TearApartTransitionProps {
  /** Local frame relative to cut boundary */
  localFrame: number;
  durationFrames?: number;
  /** Optional accent strip color on the torn seam */
  seamColor?: string;
}

/**
 * Dual-half torn-paper split overlay revealing the incoming stage right across a cut boundary.
 * Uses strictly `clipPath` + `translate3d` with `#EAE4D7` jagged paper seam edges.
 */
export const TearApartTransition: React.FC<TearApartTransitionProps> = ({
  localFrame,
  durationFrames = 11,
  seamColor = PAPER_SEAM,
}) => {
  const safeDur = Math.max(4, durationFrames);
  if (localFrame < 0 || localFrame >= safeDur) return null;
  const e = whipCurve(localFrame / safeDur);
  const spreadPct = e * 56;
  const opacity = Math.max(0, Math.min(1, 1 - e * 0.92));

  const jaggedLeft =
    "polygon(0% 0%, 51% 0%, 48% 12%, 52% 24%, 47% 37%, 52% 49%, 48% 62%, 52% 76%, 47% 88%, 51% 100%, 0% 100%)";
  const jaggedRight =
    "polygon(51% 0%, 100% 0%, 100% 100%, 51% 100%, 47% 88%, 52% 76%, 48% 62%, 52% 49%, 47% 37%, 52% 24%, 48% 12%)";

  return (
    <AbsoluteFill
      data-component="TearApartTransition"
      aria-hidden
      style={{ pointerEvents: "none", overflow: "hidden", opacity }}
    >
      <AbsoluteFill
        style={{
          backgroundColor: CHARCOAL,
          clipPath: jaggedLeft,
          borderRight: `6px solid ${seamColor}`,
          transform: `translate3d(${(-spreadPct).toFixed(2)}%, 0px, 0px)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundColor: CHARCOAL,
          clipPath: jaggedRight,
          borderLeft: `6px solid ${seamColor}`,
          transform: `translate3d(${spreadPct.toFixed(2)}%, 0px, 0px)`,
        }}
      />
    </AbsoluteFill>
  );
};

export interface VoiceOscilloscopeProps {
  /** Pre-computed 30fps vocal RMS array (`[0..1]`) exported from `prosody_cuts.py` */
  voiceRms30fps?: ReadonlyArray<number> | null;
  /** Optional active-word energy pulse fallback (`true` while a word is being spoken) */
  isWordActive?: boolean;
  /** Accent stroke color (default Athar gold `#D4AF37`) */
  color?: string;
  /** Optional width/height override */
  widthPx?: number;
  heightPx?: number;
  style?: React.CSSProperties;
}

/**
 * Samples the real 30fps vocal RMS amplitude at any composition frame (linearly interpolated).
 */
export function sampleVoiceRmsAtFrame(
  voiceRms30fps: ReadonlyArray<number> | null | undefined,
  globalFrame: number,
  fps: number,
  isWordActive = false,
): number {
  const safeFps = Math.max(1, fps);
  const tSec = Math.max(0, globalFrame / safeFps);
  if (Array.isArray(voiceRms30fps) && voiceRms30fps.length > 0) {
    const pos = tSec * 30;
    const i0 = Math.min(voiceRms30fps.length - 1, Math.floor(pos));
    const i1 = Math.min(voiceRms30fps.length - 1, i0 + 1);
    const frac = pos - i0;
    const v = Number(voiceRms30fps[i0] ?? 0) * (1 - frac) + Number(voiceRms30fps[i1] ?? 0) * frac;
    return Math.max(0.04, Math.min(1.0, Number.isFinite(v) ? v : 0.08));
  }
  // Smooth organic `noise2D` fallback modulated by word-timing speech activity
  const n = Math.abs(noise2D("athar-osc-fb", tSec * 6.5, 0.7));
  return isWordActive ? 0.28 + n * 0.62 : 0.08 + n * 0.14;
}

/**
 * Minimalist golden (`#D4AF37`) voice-reactive vector oscilloscope ribbon.
 * Reacts genuinely frame-by-frame to `voice_rms_30fps` exported by `engine/audio/prosody_cuts.py`.
 */
export const VoiceOscilloscope: React.FC<VoiceOscilloscopeProps> = ({
  voiceRms30fps,
  isWordActive = false,
  color = GOLD,
  widthPx = 300,
  heightPx = 34,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const barCount = 28;
  const midY = heightPx / 2;

  const dParts: string[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const lagFrames = (barCount - 1 - i) * (safeFps / 30);
    const sampleFrame = Math.max(0, frame - lagFrames * 0.55);
    const env = sampleVoiceRmsAtFrame(voiceRms30fps, sampleFrame, safeFps, isWordActive);
    const windowWeight = Math.sin((i / (barCount - 1)) * Math.PI);
    const wobble = noise2D("athar-wave", frame * 0.19 + i * 0.45, 2.3);
    const amp = Math.max(1.4, env * windowWeight * (heightPx * 0.42) * (0.65 + 0.35 * Math.abs(wobble)));
    const x = (i / (barCount - 1)) * widthPx;
    dParts.push(`M ${x.toFixed(1)} ${(midY - amp).toFixed(1)} L ${x.toFixed(1)} ${(midY + amp).toFixed(1)}`);
  }

  return (
    <div
      data-component="VoiceOscilloscope"
      data-has-rms={Array.isArray(voiceRms30fps) && voiceRms30fps.length > 0 ? "true" : "false"}
      aria-hidden
      style={{
        pointerEvents: "none",
        width: widthPx,
        height: heightPx,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        ...style,
      }}
    >
      <svg width={widthPx} height={heightPx} viewBox={`0 0 ${widthPx} ${heightPx}`} style={{ overflow: "visible" }}>
        <line x1="0" y1={midY} x2={widthPx} y2={midY} stroke={color} strokeOpacity="0.24" strokeWidth="1.2" />
        <path
          d={dParts.join(" ")}
          fill="none"
          stroke={color}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};

export interface BoilingVectorPathProps {
  /** Base SVG path string `d` */
  d: string;
  /** Optional target shape/path for `@remotion/paths` `interpolatePath` morphing */
  morphTo?: VectorIconShape | string;
  /** Normalized morph progress [0..1] */
  morphProgress?: number;
  /** Normalized draw-on progress [0..1] driven via `@remotion/paths` `evolvePath` */
  drawProgress?: number;
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
  strokeLinecap?: "round" | "butt" | "square";
  strokeLinejoin?: "round" | "bevel" | "miter";
  seedKey?: string;
  boilStepFrames?: number;
  boilAmplitudePx?: number;
  opacity?: number;
}

/**
 * Renders SVG paths using `@remotion/paths` (`evolvePath`, `interpolatePath`)
 * with subtle quantized **Line Boil** (updates every 3 frames via `noise2D`).
 */
export const BoilingVectorPath: React.FC<BoilingVectorPathProps> = ({
  d,
  morphTo,
  morphProgress = 0,
  drawProgress = 1,
  stroke = GOLD,
  fill = "none",
  strokeWidth = 3.2,
  strokeLinecap = "round",
  strokeLinejoin = "round",
  seedKey = "boil",
  boilStepFrames = 3,
  boilAmplitudePx = 1.4,
  opacity = 1,
}) => {
  const frame = useCurrentFrame();
  const boil = computeLineBoilOffset(frame, seedKey, {
    stepFrames: boilStepFrames,
    amplitudePx: boilAmplitudePx,
  });

  const activeD = morphTo ? morphSvgPaths(morphProgress, d, morphTo) : d;
  const clampedDraw = Math.max(0.001, Math.min(1, drawProgress));
  let dashArray: string | undefined;
  let dashOffset: number | undefined;

  if (clampedDraw < 0.999) {
    try {
      const evo = evolvePath(clampedDraw, activeD);
      dashArray = evo.strokeDasharray;
      dashOffset = evo.strokeDashoffset;
    } catch {
      dashArray = "1 1";
      dashOffset = 1 - clampedDraw;
    }
  }

  return (
    <path
      d={activeD}
      fill={fill}
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeLinecap={strokeLinecap}
      strokeLinejoin={strokeLinejoin}
      strokeDasharray={dashArray}
      strokeDashoffset={dashOffset}
      opacity={opacity}
      transform={`translate(${boil.dx.toFixed(2)} ${boil.dy.toFixed(2)}) rotate(${boil.rotDeg.toFixed(2)})`}
    />
  );
};
