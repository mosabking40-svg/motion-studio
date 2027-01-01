import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { CollageBeatSlice } from "../shared/collage/collage-engine/palette";

export const WHIP_ENTRY_FRAMES = 5;
export const WHIP_EXIT_FRAMES = 4;
export const LIGHT_LEAK_TOTAL_FRAMES = 7;
export const LIGHT_LEAK_HALF_WIN = 3;
export const LIGHT_LEAK_PEAK_OPACITY = 0.34;

const PROGRAMMATIC_CARD_STAGES: ReadonlySet<string> = new Set([
  "hero_kinetic",
  "gauge_barrier",
  "vector_prism",
  "split_wipe",
]);

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function easeInCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x;
}

export interface WhipZoomTransformState {
  active: boolean;
  phase: "entry" | "exit" | "none";
  scale: number;
  translateX: number;
  transformCss: string;
}

/**
 * Computes a motion-blur-native whip-zoom / punch-in transform strictly for living visual/3D beats.
 * - First 5 frames (`0.17s` @ 30fps): `scale 1.07 -> 1.0` + directional `translate3d(±24px -> 0)`.
 * - Last 4 frames (`0.13s` @ 30fps): `scale 1.0 -> 1.07` + directional `translate3d(0 -> ∓24px)`.
 * - Returns neutral identity transform whenever `enabled === false` so centered programmatic
 *   text cards (`hero_kinetic`, `split_wipe`, `gauge_barrier`, `vector_prism`) NEVER shift off-center.
 */
export function computeWhipZoomTransform(params: {
  localFrame: number;
  durationFrames: number;
  beatIndex: number;
  enabled: boolean;
  entryMomentum?: string;
}): WhipZoomTransformState {
  const { localFrame, durationFrames, beatIndex, enabled, entryMomentum } = params;
  if (!enabled || durationFrames < 6) {
    return {
      active: false,
      phase: "none",
      scale: 1,
      translateX: 0,
      transformCss: "none",
    };
  }

  const dir =
    entryMomentum === "pan_left"
      ? -1
      : entryMomentum === "pan_right"
        ? 1
        : beatIndex % 2 === 0
          ? 1
          : -1;
  const f = Math.max(0, localFrame);
  const safeDur = Math.max(1, durationFrames);

  // Entry micro-whip (frames 0..4) — skipped on beat 0 so hook frame 0 is NEVER obscured!
  if (beatIndex > 0 && f < WHIP_ENTRY_FRAMES) {
    const t = easeOutCubic(f / Math.max(1, WHIP_ENTRY_FRAMES - 1));
    const scale = 1.07 - 0.07 * t;
    const tx = dir * 24 * (1 - t);
    const active = Math.abs(scale - 1) > 0.001 || Math.abs(tx) > 0.1;
    return {
      active,
      phase: active ? "entry" : "none",
      scale,
      translateX: tx,
      transformCss: active
        ? `translate3d(${tx.toFixed(2)}px, 0px, 0px) scale(${scale.toFixed(4)})`
        : "none",
    };
  }

  // Exit micro-whip (final 4 frames)
  const exitStart = Math.max(WHIP_ENTRY_FRAMES, safeDur - WHIP_EXIT_FRAMES);
  if (f >= exitStart) {
    const t = easeInCubic((f - exitStart) / Math.max(1, safeDur - 1 - exitStart));
    const scale = 1.0 + 0.07 * t;
    const tx = -dir * 24 * t;
    const active = Math.abs(scale - 1) > 0.001 || Math.abs(tx) > 0.1;
    return {
      active,
      phase: active ? "exit" : "none",
      scale,
      translateX: tx,
      transformCss: active
        ? `translate3d(${tx.toFixed(2)}px, 0px, 0px) scale(${scale.toFixed(4)})`
        : "none",
    };
  }

  return {
    active: false,
    phase: "none",
    scale: 1,
    translateX: 0,
    transformCss: "none",
  };
}

export interface WhipZoomTransitionProps {
  durationFrames: number;
  beatIndex: number;
  /** Strictly `true` ONLY on visual/3D beats; `false` on programmatic centered text cards. */
  enabled: boolean;
  entryMomentum?: string;
  children: React.ReactNode;
}

/**
 * Wraps visual/3D stage layers INSIDE `<WorldCamera3D>` (`<CameraMotionBlur shutterAngle={180} samples={6}>`)
 * so rapid entry/exit whip-zoom snaps generate genuine optical motion blur automatically.
 */
export const WhipZoomTransition: React.FC<WhipZoomTransitionProps> = ({
  durationFrames,
  beatIndex,
  enabled,
  entryMomentum,
  children,
}) => {
  const localFrame = useCurrentFrame();
  const whip = computeWhipZoomTransform({
    localFrame,
    durationFrames,
    beatIndex,
    enabled,
    entryMomentum,
  });

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <AbsoluteFill
      data-component="WhipZoomTransition"
      data-whip-active={whip.active ? "true" : "false"}
      data-whip-phase={whip.phase}
      data-whip-tx={whip.translateX.toFixed(2)}
      data-whip-scale={whip.scale.toFixed(4)}
      style={{
        overflow: "hidden",
        transform: whip.active ? whip.transformCss : undefined,
        transformOrigin: "50% 50%",
        willChange: "transform",
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/**
 * Returns true on major cut boundaries: every 2nd cut, or whenever switching between
 * a programmatic text card and a living 3D/visual cinema shot.
 */
export function shouldTriggerAnamorphicLightLeak(
  slices: ReadonlyArray<Pick<CollageBeatSlice, "stageKind" | "transitionKind">>,
  cutIndex: number,
): boolean {
  if (cutIndex <= 0 || cutIndex >= slices.length) return false;
  const prev = slices[cutIndex - 1];
  const cur = slices[cutIndex];
  const prevIsCard = PROGRAMMATIC_CARD_STAGES.has(String(prev.stageKind || ""));
  const curIsCard = PROGRAMMATIC_CARD_STAGES.has(String(cur.stageKind || ""));
  if (prevIsCard !== curIsCard) return true;
  if (cutIndex % 2 === 0) return true;
  return false;
}

export interface LightLeakState {
  active: boolean;
  cutIndex: number;
  signedOffsetFrames: number;
  opacity: number;
  sweepXPercent: number;
}

/**
 * Deterministic 7-frame (`[-3 .. +3]`) warm-gold/amber anamorphic light-leak state.
 * Peak opacity strictly capped at `0.34` with screen blending (zero flat white flash!).
 */
export function computeAnamorphicLightLeakState(
  frame: number,
  slices: ReadonlyArray<Pick<CollageBeatSlice, "startFrame" | "stageKind" | "transitionKind">>,
): LightLeakState {
  let bestIdx = -1;
  let bestSigned = 0;
  let bestAbs = Infinity;

  for (let i = 1; i < slices.length; i += 1) {
    if (!shouldTriggerAnamorphicLightLeak(slices, i)) continue;
    const signed = frame - slices[i].startFrame;
    const absD = Math.abs(signed);
    if (absD <= LIGHT_LEAK_HALF_WIN && absD < bestAbs) {
      bestAbs = absD;
      bestSigned = signed;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) {
    return {
      active: false,
      cutIndex: -1,
      signedOffsetFrames: 0,
      opacity: 0,
      sweepXPercent: 50,
    };
  }

  const opacity = interpolate(
    bestAbs,
    [0, 1, 2, LIGHT_LEAK_HALF_WIN],
    [LIGHT_LEAK_PEAK_OPACITY, 0.27, 0.16, 0.04],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const sweepT = (bestSigned + LIGHT_LEAK_HALF_WIN) / Math.max(1, LIGHT_LEAK_TOTAL_FRAMES - 1);
  const sweepXPercent = bestIdx % 2 === 0 ? -15 + sweepT * 130 : 115 - sweepT * 130;

  return {
    active: true,
    cutIndex: bestIdx,
    signedOffsetFrames: bestSigned,
    opacity,
    sweepXPercent,
  };
}

export interface AnamorphicLightLeakOverlayProps {
  slices: ReadonlyArray<Pick<CollageBeatSlice, "startFrame" | "stageKind" | "transitionKind">>;
}

/**
 * Warm-gold/amber anamorphic light-leak / film burn overlay spanning 7 frames across major cuts.
 * Uses `mixBlendMode: "screen"`, peak opacity `0.34` (`#F2C94C -> #E67E22 -> transparent`),
 * zero flat white flash so `qa-gate` luminance stays clean.
 */
export const AnamorphicLightLeakOverlay: React.FC<AnamorphicLightLeakOverlayProps> = ({ slices }) => {
  const frame = useCurrentFrame();
  useVideoConfig();
  const state = computeAnamorphicLightLeakState(frame, slices);

  if (!state.active || state.opacity <= 0.005) return null;

  const sweepPct = state.sweepXPercent.toFixed(1);

  return (
    <AbsoluteFill
      data-component="AnamorphicLightLeakOverlay"
      data-light-leak-cut={String(state.cutIndex)}
      data-light-leak-opacity={state.opacity.toFixed(3)}
      aria-hidden
      style={{
        pointerEvents: "none",
        zIndex: 43,
        mixBlendMode: "screen",
        opacity: state.opacity,
        overflow: "hidden",
      }}
    >
      {/* Warm-gold/amber sweeping radial bloom */}
      <div
        style={{
          position: "absolute",
          inset: "-10%",
          background: `radial-gradient(ellipse 64% 48% at ${sweepPct}% 44%, #F2C94C 0%, rgba(230, 126, 34, 0.72) 34%, rgba(230, 126, 34, 0) 72%)`,
        }}
      />
      {/* Subtle horizontal anamorphic lens flare streak */}
      <div
        style={{
          position: "absolute",
          left: "-12%",
          right: "-12%",
          top: "38%",
          height: "14%",
          background: `linear-gradient(90deg, rgba(242, 201, 76, 0) 0%, rgba(230, 126, 34, 0.42) ${Math.max(10, state.sweepXPercent - 18).toFixed(1)}%, #F2C94C ${sweepPct}%, rgba(230, 126, 34, 0.36) ${Math.min(90, state.sweepXPercent + 18).toFixed(1)}%, rgba(230, 126, 34, 0) 100%)`,
          transform: "rotate(-6deg)",
        }}
      />
    </AbsoluteFill>
  );
};
