/**
 * Calibrated Speed-Graph Motion Physics Engine (`src/motion/physics.ts`).
 *
 * Implements `motionmaxxing` deterministic speed-graph principles:
 * - Zero lazy linear ramps or generic default springs.
 * - `Nothing Scales from Zero`: entrances always start from `scale >= 0.84` + directional offset or clipPath reveal.
 * - `Cut-on-Motion`: beats enter with active residual velocity and accelerate smoothly into cuts 6-8 frames early.
 * - `4x Pacing Contrast`: strict duration bands across `punch` (0.8-1.5s), `standard` (1.8-3.2s), `breathe` (3.5-4.8s).
 */

export type PacingClass = "punch" | "standard" | "breathe";
export type CarryTransitionKind =
  | "whip_rtl"
  | "dive_push"
  | "paper_peel"
  | "tear_apart"
  | "match_expand"
  | "cut_on_motion";

export const MIN_ENTRANCE_SCALE = 0.84;

export const PACING_BOUNDS_SEC: Record<PacingClass, readonly [number, number]> = {
  punch: [0.8, 1.5],
  standard: [1.8, 3.2],
  breathe: [3.5, 4.8],
};

function clamp01(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/**
 * Exact deterministic cubic-bezier(x1, y1, x2, y2) solver via Newton-Raphson with bisection fallback.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3.0 * x1;
  const bx = 3.0 * (x2 - x1) - cx;
  const ax = 1.0 - cx - bx;

  const cy = 3.0 * y1;
  const by = 3.0 * (y2 - y1) - cy;
  const ay = 1.0 - cy - by;

  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  const sampleDX = (u: number) => (3.0 * ax * u + 2.0 * bx) * u + cx;

  return (rawT: number): number => {
    const x = clamp01(rawT);
    if (x === 0 || x === 1) return x;
    let u = x;
    for (let i = 0; i < 6; i += 1) {
      const dx = sampleDX(u);
      if (Math.abs(dx) < 1e-6) break;
      const err = sampleX(u) - x;
      if (Math.abs(err) < 1e-7) return sampleY(u);
      u = clamp01(u - err / dx);
    }
    let lo = 0;
    let hi = 1;
    u = x;
    for (let i = 0; i < 16; i += 1) {
      const val = sampleX(u);
      if (Math.abs(val - x) < 1e-7) break;
      if (val < x) lo = u;
      else hi = u;
      u = 0.5 * (lo + hi);
    }
    return sampleY(u);
  };
}

const SOFT_LAND_BEZIER = cubicBezier(0.16, 1.0, 0.3, 1.0);
const ACCEL_EXIT_BEZIER = cubicBezier(0.68, 0.0, 0.88, 0.14);
const WHIP_BEZIER = cubicBezier(0.84, 0.0, 0.16, 1.0);
const DIVE_BEZIER = cubicBezier(0.22, 1.0, 0.36, 1.0);

/** Fast-in, long graceful documentary settle (`cubic-bezier(0.16, 1, 0.3, 1)`). */
export function softLand(t: number): number {
  return SOFT_LAND_BEZIER(t);
}

/** Crisp micro-anticipation + controlled micro-overshoot (~1.032 peak) settling cleanly to `1.0`. */
export function snapSettle(t: number): number {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  // Smooth damped analytical overshoot without erratic ringing
  const base = 1 - Math.exp(-6.8 * x) * Math.cos(4.1 * x);
  const normEnd = 1 - Math.exp(-6.8) * Math.cos(4.1);
  return base / normEnd;
}

/** Smooth acceleration curve into cuts — NEVER stops dead before a cut boundary (`v(1) > 0`). */
export function accelExit(t: number): number {
  return ACCEL_EXIT_BEZIER(t);
}

/** Aggressive S-curve for 8–10 frame directional camera whips (`RTL`-aware). */
export function whipCurve(t: number): number {
  return WHIP_BEZIER(t);
}

/** Dramatic Z-axis push-in curve delivering strong momentum with graceful deceleration. */
export function diveCurve(t: number): number {
  const x = clamp01(t);
  return 0.72 * DIVE_BEZIER(x) + 0.28 * Math.pow(x, 0.65);
}

/** Numerical speed derivative (used by `verify_motion_matrix.mjs`). */
export function computeSpeedDerivative(fn: (t: number) => number, t: number, eps = 0.002): number {
  const t0 = clamp01(t - eps);
  const t1 = clamp01(t + eps);
  if (t1 <= t0) return 0;
  return (fn(t1) - fn(t0)) / (t1 - t0);
}

export interface EntranceTransformSpec {
  frame: number;
  durationFrames: number;
  /** Starting scale — strictly clamped `>= 0.84` (NEVER scales from zero!) */
  startScale?: number;
  direction?: "rtl" | "ltr" | "up" | "down" | "none";
  distancePx?: number;
  curve?: "softLand" | "snapSettle" | "whip";
}

export interface EntranceTransformResult {
  progress: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
  transform: string;
}

/**
 * Guaranteed non-zero-scale entrance generator (`scale >= 0.84`).
 * Pairs subtle directional momentum with smooth opacity settle.
 */
export function computeEntranceTransform({
  frame,
  durationFrames,
  startScale = MIN_ENTRANCE_SCALE,
  direction = "rtl",
  distancePx = 42,
  curve = "softLand",
}: EntranceTransformSpec): EntranceTransformResult {
  const raw = clamp01(frame / Math.max(1, durationFrames));
  const eased =
    curve === "snapSettle"
      ? snapSettle(raw)
      : curve === "whip"
        ? whipCurve(raw)
        : softLand(raw);

  const safeStartScale = Math.max(MIN_ENTRANCE_SCALE, Math.min(1.18, startScale));
  const scale = safeStartScale + (1.0 - safeStartScale) * eased;
  const inv = 1.0 - eased;

  let offsetX = 0;
  let offsetY = 0;
  if (direction === "rtl") offsetX = inv * distancePx;
  else if (direction === "ltr") offsetX = -inv * distancePx;
  else if (direction === "up") offsetY = inv * distancePx;
  else if (direction === "down") offsetY = -inv * distancePx;

  const opacity = clamp01(0.32 + raw * 1.9);
  return {
    progress: eased,
    scale,
    offsetX,
    offsetY,
    opacity,
    transform: `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0px) scale(${scale.toFixed(4)})`,
  };
}

export interface CutOnMotionSpec {
  localFrame: number;
  durationFrames: number;
  /** Number of incoming residual-velocity frames (default 8) */
  entryFrames?: number;
  /** Number of outgoing accel-exit frames before cut boundary (default 7, strictly 6-8) */
  exitFrames?: number;
  /** Active directional carry polarity (`+1` RTL leftward exit, `-1` rightward) */
  rtlPolarity?: number;
  carryDistancePx?: number;
}

export interface CutOnMotionResult {
  /** Combined continuous horizontal carry displacement (px) */
  carryX: number;
  /** Combined continuous scale delta (multiplier around 1.0) */
  carryScale: number;
  /** Active phase label */
  phase: "entry" | "cruise" | "exit";
  /** True if outgoing exit acceleration has engaged before cut boundary */
  exiting: boolean;
  /** Normalized exit curve progress [0..1] */
  exitT: number;
  /** Normalized entry curve progress [0..1] */
  entryT: number;
}

/**
 * Cut-on-Motion Envelope:
 * - Enters with active residual velocity (uses mid-to-end slope of `softLand`, never flat 0)
 * - Cruises smoothly across the middle of the beat with continuous velocity
 * - Engages `accelExit` 6–8 frames BEFORE the cut boundary so motion carries seamlessly into Beat N+1
 */
export function computeCutOnMotionEnvelope({
  localFrame,
  durationFrames,
  entryFrames = 8,
  exitFrames = 7,
  rtlPolarity = -1,
  carryDistancePx = 56,
}: CutOnMotionSpec): CutOnMotionResult {
  const safeDur = Math.max(4, durationFrames);
  const clampedFrame = Math.max(0, Math.min(safeDur, localFrame));
  const safeEntry = Math.max(3, Math.min(Math.floor(safeDur * 0.45), entryFrames));
  const safeExit = Math.max(6, Math.min(8, Math.min(Math.floor(safeDur * 0.45), exitFrames)));

  const entryRaw = clamp01(clampedFrame / safeEntry);
  // Offset sample into `[0.08 .. 1.0]` so frame 0 carries tangible incoming velocity!
  const entryEased = softLand(0.08 + entryRaw * 0.92);
  const entryCarry = (1.0 - entryEased) * carryDistancePx * (-rtlPolarity);

  const exitStart = safeDur - safeExit;
  const exiting = clampedFrame >= exitStart;
  const exitRaw = exiting ? clamp01((clampedFrame - exitStart) / safeExit) : 0;
  const exitEased = accelExit(exitRaw);
  const exitCarry = exitEased * carryDistancePx * rtlPolarity;

  const cruiseT = clamp01(clampedFrame / safeDur);
  const cruiseDrift = (cruiseT - 0.5) * 14 * rtlPolarity;

  const carryX = entryCarry + cruiseDrift + exitCarry;
  const carryScale =
    1.0 +
    (1.0 - entryEased) * 0.032 +
    cruiseT * 0.025 +
    exitEased * 0.038;

  return {
    carryX,
    carryScale,
    phase: clampedFrame < safeEntry ? "entry" : exiting ? "exit" : "cruise",
    exiting,
    exitT: exitEased,
    entryT: entryEased,
  };
}

/** Clamps a beat duration into its `motionmaxxing` pacing contrast band. */
export function clampPacingDuration(pacing: PacingClass, rawSec: number): number {
  const [lo, hi] = PACING_BOUNDS_SEC[pacing] ?? PACING_BOUNDS_SEC.standard;
  return Math.max(lo, Math.min(hi, rawSec));
}
