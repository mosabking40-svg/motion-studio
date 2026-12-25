/**
 * Deterministic 8fps stop-motion "paper boil" helper for Athar Studio Dark Paper-Collage Engine.
 *
 * Steps every 4 frames at 30fps (~7.5-8fps) giving cutouts, pushpins, tape strips, and stamps
 * an authentic hand-animated After Effects paper-collage energy with ZERO CPU overhead.
 */

export interface PaperBoilTransform {
  /** Quantized frame bucket (`Math.floor(frame / stepFrames)`) */
  boilStep: number;
  /** Subtle organic rotation strictly within `[-0.65, +0.65]` deg */
  rotateDeg: number;
  /** Subtle X jitter strictly within `[-1.5, +1.5]` px */
  offsetX: number;
  /** Subtle Y jitter strictly within `[-1.5, +1.5]` px */
  offsetY: number;
  /** Ready-to-compose CSS transform snippet */
  transform: string;
}

export interface PaperBoilOptions {
  /** Frame step interval (default `4` -> ~7.5fps @ 30fps) */
  stepFrames?: number;
  /** Max absolute rotation in degrees (default `0.65`) */
  maxRotateDeg?: number;
  /** Max absolute X/Y offset in pixels (default `1.5`) */
  maxOffsetPx?: number;
}

function hashSignedUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/**
 * Pure deterministic stop-motion paper boil function.
 * Safe in Remotion render frames, React SSR, and Node unit tests.
 */
export function usePaperBoil(
  frame: number,
  seed: number | string = 1,
  options: PaperBoilOptions = {},
): PaperBoilTransform {
  const stepFrames = Math.max(1, Math.round(options.stepFrames ?? 4));
  const maxRot = Math.max(0, options.maxRotateDeg ?? 0.65);
  const maxOff = Math.max(0, options.maxOffsetPx ?? 1.5);
  const boilStep = Math.floor(Math.max(0, frame) / stepFrames);
  const s = String(seed);

  const rotateDeg = Number((hashSignedUnit(`${s}:r:${boilStep}`) * maxRot).toFixed(3));
  const offsetX = Number((hashSignedUnit(`${s}:x:${boilStep}`) * maxOff).toFixed(2));
  const offsetY = Number((hashSignedUnit(`${s}:y:${boilStep}`) * maxOff).toFixed(2));

  return {
    boilStep,
    rotateDeg,
    offsetX,
    offsetY,
    transform: `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0px) rotate(${rotateDeg.toFixed(3)}deg)`,
  };
}
