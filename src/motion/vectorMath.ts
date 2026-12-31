/**
 * Vector Prism Geometry & Noise Wrapper (`src/motion/vectorMath.ts`).
 *
 * Uses official `@remotion/paths` (`evolvePath`, `interpolatePath`, `getLength`,
 * `getPointAtLength`, `getTangentAtLength`) and `@remotion/noise` (`noise2D`),
 * both pinned strictly to Remotion `4.0.546`.
 *
 * Also supplies crisp normalized SVG geometry primitives (`0..100` viewBox) for
 * the 9 semantic `VectorPrismStage` icon shapes:
 * `circle | shield | barrier | arrow | clock | brain | chain | target | bars`.
 */

import { noise2D } from "@remotion/noise";
import {
  evolvePath,
  getLength,
  getPointAtLength,
  getTangentAtLength,
  interpolatePath,
} from "@remotion/paths";

export { evolvePath, getLength, getPointAtLength, getTangentAtLength, interpolatePath, noise2D };

export type VectorIconShape =
  | "circle"
  | "shield"
  | "barrier"
  | "arrow"
  | "clock"
  | "brain"
  | "chain"
  | "target"
  | "bars";

/**
 * Single closed/primary morphable SVG path per semantic icon shape inside a `0..100` square viewBox.
 * All Arabic labels are rendered separately in HTML `dir="rtl"` layers (NEVER `<svg><text>`).
 */
export const SEMANTIC_ICON_PATHS: Record<VectorIconShape, string> = {
  circle: "M 50 14 C 70 14, 86 30, 86 50 C 86 70, 70 86, 50 86 C 30 86, 14 70, 14 50 C 14 30, 30 14, 50 14 Z",
  shield: "M 50 10 L 82 22 L 78 56 C 75 72, 63 83, 50 90 C 37 83, 25 72, 22 56 L 18 22 Z",
  barrier: "M 18 28 L 82 28 L 82 48 L 18 48 Z",
  arrow: "M 14 54 L 64 54 L 64 36 L 88 50 L 64 64 L 64 46 L 14 46 Z",
  clock: "M 50 14 C 70 14, 86 30, 86 50 C 86 70, 70 86, 50 86 C 30 86, 14 70, 14 50 C 14 30, 30 14, 50 14 Z",
  brain: "M 50 18 C 36 14, 20 24, 20 40 C 14 48, 16 62, 26 68 C 30 80, 44 84, 50 76 C 56 84, 70 80, 74 68 C 84 62, 86 48, 80 40 C 80 24, 64 14, 50 18 Z",
  chain: "M 28 38 L 46 38 C 56 38, 60 62, 46 62 L 28 62 C 16 62, 16 38, 28 38 Z",
  target: "M 50 16 C 69 16, 84 31, 84 50 C 84 69, 69 84, 50 84 C 31 84, 16 69, 16 50 C 16 31, 31 16, 50 16 Z",
  bars: "M 20 82 L 20 52 L 34 52 L 34 82 L 43 82 L 43 32 L 57 32 L 57 82 L 66 82 L 66 18 L 80 18 L 80 82 Z",
};

/** Secondary interior detail strokes rendered after shape evolution (strictly `<path>` / `<circle>` / `<line>`). */
export const SEMANTIC_ICON_DETAILS: Partial<Record<VectorIconShape, ReadonlyArray<string>>> = {
  barrier: ["M 26 28 L 40 48", "M 48 28 L 62 48", "M 28 48 L 28 82", "M 72 48 L 72 82"],
  clock: ["M 50 28 L 50 50 L 66 60"],
  brain: ["M 50 18 L 50 76", "M 34 38 C 40 42, 42 52, 34 58", "M 66 38 C 60 42, 58 52, 66 58"],
  chain: ["M 72 62 L 54 62 C 44 62, 40 38, 54 38 L 72 38 C 84 38, 84 62, 72 62 Z"],
  target: ["M 50 32 C 60 32, 68 40, 68 50 C 68 60, 60 68, 50 68 C 40 68, 32 60, 32 50 C 32 40, 40 32, 50 32 Z", "M 50 45 L 50 55", "M 45 50 L 55 50"],
  shield: ["M 50 24 L 50 74", "M 33 44 L 67 44"],
};

/**
 * Generates quantized **Line Boil** offsets (updates every `stepFrames`, default 3)
 * using `@remotion/noise` `noise2D` for tactile hand-crafted documentary SVG motion.
 */
export function computeLineBoilOffset(
  frame: number,
  seedKey: string,
  options: { stepFrames?: number; amplitudePx?: number } = {},
): { dx: number; dy: number; rotDeg: number; bucket: number } {
  const stepFrames = Math.max(1, Math.round(options.stepFrames ?? 3));
  const amp = Math.max(0, options.amplitudePx ?? 1.45);
  const bucket = Math.floor(Math.max(0, frame) / stepFrames);
  const dx = noise2D(`${seedKey}-bx`, bucket * 0.71, 1.3) * amp;
  const dy = noise2D(`${seedKey}-by`, bucket * 0.83, 4.7) * amp;
  const rotDeg = noise2D(`${seedKey}-br`, bucket * 0.59, 9.1) * 0.55;
  return { dx, dy, rotDeg, bucket };
}

/**
 * Safely morphs between two semantic SVG paths using `@remotion/paths`'s `interpolatePath`.
 */
export function morphSvgPaths(progress: number, fromShape: VectorIconShape | string, toShape: VectorIconShape | string): string {
  const p = Math.max(0, Math.min(1, progress));
  const dFrom = (SEMANTIC_ICON_PATHS as Record<string, string>)[fromShape] ?? fromShape;
  const dTo = (SEMANTIC_ICON_PATHS as Record<string, string>)[toShape] ?? toShape;
  if (p <= 0.001) return dFrom;
  if (p >= 0.999) return dTo;
  try {
    return interpolatePath(p, dFrom, dTo);
  } catch {
    return p < 0.5 ? dFrom : dTo;
  }
}

/**
 * Builds a quadratic bezier path between two screen-space nodes with perpendicular curvature.
 */
export function buildCurvedEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curve = 0.2,
): string {
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  const offset = len * curve * 0.45;
  const cx = mx + nx * offset;
  const cy = my + ny * offset;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/**
 * Safely samples a tracer pulse `(x, y, angleDeg)` along an SVG path `d` at normalized progress `[0..1]`.
 */
export function samplePathTracer(
  d: string,
  progress: number,
): { x: number; y: number; angleDeg: number } | null {
  const p = Math.max(0, Math.min(1, progress));
  try {
    const totalLen = getLength(d);
    if (!Number.isFinite(totalLen) || totalLen <= 1) return null;
    const dist = p * totalLen;
    const pt = getPointAtLength(d, dist);
    const tan = getTangentAtLength(d, dist);
    if (!pt || !tan) return null;
    const angleDeg = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
    return { x: pt.x, y: pt.y, angleDeg };
  } catch {
    return null;
  }
}
