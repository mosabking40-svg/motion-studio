import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { noise2D } from "../motion/vectorMath";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type {
  MomentumDirection,
  TextBehindSubjectSpec,
  WordImpulseCue,
} from "../shared/collage/types";

export type ParallaxCameraMove =
  | "dolly_in_orbit"
  | "truck_right_reveal"
  | "truck_left_reveal"
  | "pedestal_rise"
  | "rack_focus_push";

export interface Depth3DMeta {
  ready: boolean;
  mode: "multiplane_3d" | "depth_zoom_only" | string;
  fg_url?: string | null;
  bg_inpaint_url?: string | null;
  bg_inpaint_bokeh_url?: string | null;
  fg_coverage?: number;
  fg_cx?: number;
  fg_cy?: number;
  fg_top_y?: number;
  fg_upper_band_coverage?: number;
  touches_bottom?: boolean;
  touches_top?: boolean;
  touches_left?: boolean;
  touches_right?: boolean;
  camera_move?: ParallaxCameraMove | string;
  depth_std?: number;
  inpaint_backend?: string;
}

export interface ParallaxEdgeBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ParallaxCameraTrajectory {
  move: ParallaxCameraMove;
  progress: number;
  dxBg: number;
  dyBg: number;
  scaleBg: number;
  rotateXBg: number;
  rotateYBg: number;
  bgBlurPx: number;
  dxMid: number;
  dyMid: number;
  scaleMid: number;
  rotateXMid: number;
  rotateYMid: number;
  dxFg: number;
  dyFg: number;
  scaleFg: number;
  rotateXFg: number;
  rotateYFg: number;
  fgBlurPx: number;
  dxNear: number;
  dyNear: number;
  scaleNear: number;
  perspectivePx: number;
  momentumBoost: number;
  bgBounds: ParallaxEdgeBounds;
  fgBounds: ParallaxEdgeBounds;
}

const VALID_MOVES: ReadonlySet<string> = new Set([
  "dolly_in_orbit",
  "truck_right_reveal",
  "truck_left_reveal",
  "pedestal_rise",
  "rack_focus_push",
]);

const PERSPECTIVE_PX = 1400;
const PERSPECTIVE_OVERSCAN_SAFETY = 0.06;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function computeLayerBounds(
  dx: number,
  dy: number,
  scale: number,
  width: number,
  height: number,
): ParallaxEdgeBounds {
  return {
    left: dx + ((1 - scale) * width) / 2,
    right: dx + ((1 + scale) * width) / 2,
    top: dy + ((1 - scale) * height) / 2,
    bottom: dy + ((1 + scale) * height) / 2,
  };
}

export interface ParallaxTrajectoryOptions {
  entryMomentum?: MomentumDirection | string;
  wordImpulses?: ReadonlyArray<WordImpulseCue>;
  globalFrame?: number;
}

/**
 * Unbreakable 3-gate geometric legibility check for Layer 1.5 `Text-Behind-Subject`:
 *   1. `0.18 <= fg_coverage <= 0.52`
 *   2. `fg_top_y >= 0.20` (head/top edge sits cleanly below top title band)
 *   3. `fg_upper_band_coverage <= 0.35` (upper display zone stays visually legible)
 */
export function passesTextBehindSubjectGates(
  depthMeta: Partial<Depth3DMeta> | null | undefined,
): boolean {
  if (!depthMeta || depthMeta.ready !== true) return false;
  const cov = Number(depthMeta.fg_coverage ?? 0);
  const topY = Number(depthMeta.fg_top_y ?? 0);
  const upperCov = Number(depthMeta.fg_upper_band_coverage ?? 1);
  if (!Number.isFinite(cov) || !Number.isFinite(topY) || !Number.isFinite(upperCov)) {
    return false;
  }
  return cov >= 0.18 && cov <= 0.52 && topY >= 0.20 && upperCov <= 0.35;
}

/**
 * Smooth 4-frame eased push-in + 8-frame settle (`+4.5%..+6.0%` outward scale ONLY,
 * damped `<= 2px` vertical settle; ZERO 1-frame snap ghosting under `CameraMotionBlur`!).
 */
export function computeMicroImpulsePush(
  globalFrame: number,
  impulses?: ReadonlyArray<WordImpulseCue> | null,
): { scaleDelta: number; offsetY: number } {
  if (!Array.isArray(impulses) || impulses.length === 0) {
    return { scaleDelta: 0, offsetY: 0 };
  }
  let bestScale = 0;
  let bestOffsetY = 0;
  for (const cue of impulses) {
    if (!cue || !Number.isFinite(cue.frame)) continue;
    const d = globalFrame - cue.frame;
    if (d < 0 || d > 12) continue;
    const strength = clamp(Number.isFinite(cue.strength) ? cue.strength : 1.0, 0.5, 1.0);
    const peakScale = 0.045 + strength * 0.015; // strictly +4.5%..+6.0% outward ONLY
    let env = 0;
    if (d <= 4) {
      env = easeOutCubic(d / 4);
    } else {
      const st = (d - 4) / 8;
      env = Math.pow(1 - clamp(st, 0, 1), 2);
    }
    const sc = peakScale * env;
    const oy = Math.sin(clamp(d / 12, 0, 1) * Math.PI) * -2.0 * env * strength;
    if (sc > bestScale) {
      bestScale = sc;
      bestOffsetY = oy;
    }
  }
  return {
    scaleDelta: bestScale,
    offsetY: clamp(bestOffsetY, -2.0, 2.0),
  };
}

/**
 * Pure deterministic 4.5-plane pinhole parallax solver with perspective micro-orbit (`1400px`),
 * true Z-axis dolly-zoom telephoto compression, momentum-matched entry bias, smooth 4-frame
 * `Micro-Impulse` push-in, guaranteed overscan border-lock (+0.06 safety),
 * and strict foreground edge-contact clamping (ZERO black voids, ZERO floating cut-off torsos!).
 * Exported directly for mathematical unit testing across `t ∈ [0, 1]`.
 */
export function computeParallaxCameraTrajectory(
  rawProgress: number,
  depthMeta: Partial<Depth3DMeta> | null | undefined,
  durationSec = 3.0,
  width = 1080,
  height = 1920,
  options?: ParallaxTrajectoryOptions,
): ParallaxCameraTrajectory {
  const t = clamp(Number.isFinite(rawProgress) ? rawProgress : 0, 0, 1);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const dur = Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 3.0);

  // Immediate continuous Steadicam momentum: unmistakable 3D depth from frame 0 to final frame!
  const eased = 0.40 * t + 0.60 * easeOutCubic(t);
  const centered = eased * 2 - 1; // [-1 .. +1]

  const rawMove = String(depthMeta?.camera_move || "dolly_in_orbit");
  const move: ParallaxCameraMove = VALID_MOVES.has(rawMove)
    ? (rawMove as ParallaxCameraMove)
    : "dolly_in_orbit";

  const momentumSign =
    options?.entryMomentum === "pan_left"
      ? -1
      : options?.entryMomentum === "pan_right"
        ? 1
        : 0;
  const impulse =
    typeof options?.globalFrame === "number"
      ? computeMicroImpulsePush(options.globalFrame, options?.wordImpulses)
      : { scaleDelta: 0, offsetY: 0 };

  const touchesBottom = Boolean(depthMeta?.touches_bottom);
  const touchesTop = Boolean(depthMeta?.touches_top);
  const touchesLeft = Boolean(depthMeta?.touches_left);
  const touchesRight = Boolean(depthMeta?.touches_right);

  // Long-beat dynamic momentum push (`> 3.8s`): subtle midpoint cut-in zoom (+3%) + rack-focus wave
  const isLongBeat = dur > 3.8;
  const momentumBoost = isLongBeat ? smoothstep(0.46, 0.72, t) * 0.03 : 0;
  const relockFocusWave = isLongBeat
    ? Math.sin(clamp((t - 0.44) / 0.28, 0, 1) * Math.PI) * 0.45
    : 0;

  // Bold LaMa-safe lateral parallax (48px–56px relative FG-vs-BG shift) + true Z-axis dolly-zoom
  // (FG pushes 1.05 -> 1.19 while BG counter-scales 1.26 -> 1.13, strictly >= minScaleBg!)
  let dxFg = 0;
  let dyFg = 0;
  let dxBg = 0;
  let dyBg = 0;
  let baseScaleFg = 1.05 + eased * 0.14;
  let baseScaleBg = 1.26 - eased * 0.13;
  let maxAbsDxBg = 18;
  let maxAbsDyBg = 14;
  let rotateXFg = 0;
  let rotateYFg = 0;
  let bgBlurPx = 3.4;
  let fgBlurPx = 0;

  switch (move) {
    case "truck_right_reveal": {
      dxFg = centered * 38;
      dyFg = Math.sin(t * Math.PI) * -4;
      dxBg = -centered * 18;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.05 + eased * 0.14;
      baseScaleBg = 1.26 - eased * 0.13;
      maxAbsDxBg = 18;
      maxAbsDyBg = 8;
      rotateYFg = clamp(centered * 2.0, -2.0, 2.0);
      rotateXFg = clamp(Math.sin(t * Math.PI) * -0.9, -1.2, 1.2);
      bgBlurPx = 3.3 + eased * 1.1;
      break;
    }
    case "truck_left_reveal": {
      dxFg = -centered * 38;
      dyFg = Math.sin(t * Math.PI) * -4;
      dxBg = centered * 18;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.05 + eased * 0.14;
      baseScaleBg = 1.26 - eased * 0.13;
      maxAbsDxBg = 18;
      maxAbsDyBg = 8;
      rotateYFg = clamp(-centered * 2.0, -2.0, 2.0);
      rotateXFg = clamp(Math.sin(t * Math.PI) * -0.9, -1.2, 1.2);
      bgBlurPx = 3.3 + eased * 1.1;
      break;
    }
    case "pedestal_rise": {
      dxFg = centered * 32;
      dyFg = touchesBottom ? 0 : 18 - eased * 32;
      dxBg = -centered * 16;
      dyBg = -12 + eased * 24;
      baseScaleFg = 1.05 + eased * 0.14;
      baseScaleBg = 1.26 - eased * 0.13;
      maxAbsDxBg = 16;
      maxAbsDyBg = 14;
      rotateYFg = clamp(centered * 1.4, -2.0, 2.0);
      rotateXFg = clamp(1.15 - eased * 2.3, -1.2, 1.2);
      bgBlurPx = 3.2 + eased * 1.2;
      break;
    }
    case "rack_focus_push": {
      dxFg = centered * 34;
      dyFg = Math.sin(t * Math.PI) * -3;
      dxBg = -centered * 17;
      dyBg = Math.sin(t * Math.PI) * 3;
      baseScaleFg = 1.05 + eased * 0.14;
      baseScaleBg = 1.26 - eased * 0.13;
      maxAbsDxBg = 17;
      maxAbsDyBg = 8;
      rotateYFg = clamp(centered * 1.8, -2.0, 2.0);
      rotateXFg = clamp(centered * -1.0, -1.2, 1.2);
      // Authentic optical rack focus: FG snaps 2.8 -> 0px while BG melts 0.8 -> 4.8px
      const focusT = smoothstep(0.0, 0.36, t);
      fgBlurPx = (1 - focusT) * 2.8;
      bgBlurPx = 0.8 + focusT * 4.0;
      break;
    }
    case "dolly_in_orbit":
    default: {
      dxFg = centered * 36;
      dyFg = Math.sin(t * Math.PI) * -5;
      dxBg = -centered * 18;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.05 + eased * 0.14;
      baseScaleBg = 1.26 - eased * 0.13;
      maxAbsDxBg = 18;
      maxAbsDyBg = 8;
      rotateYFg = clamp(centered * 2.0, -2.0, 2.0);
      rotateXFg = clamp(-centered * 1.1, -1.2, 1.2);
      bgBlurPx = 3.1 + eased * 1.3;
      break;
    }
  }

  const rotateYBg = clamp(-rotateYFg * 0.55, -1.2, 1.2);
  const rotateXBg = clamp(-rotateXFg * 0.45, -0.8, 0.8);
  const rotateYMid = clamp(rotateYFg * 0.25, -0.6, 0.6);
  const rotateXMid = clamp(rotateXFg * 0.25, -0.4, 0.4);

  if (momentumSign !== 0) {
    dxFg = Math.abs(dxFg) * (centered >= 0 ? momentumSign : -momentumSign);
    dxBg = -dxFg * 0.48;
  }

  // Subtle opening focus pull on non-rack moves while keeping background bokeh >= 3.0px
  if (move !== "rack_focus_push") {
    const revealSec = Math.min(0.42, dur * 0.28);
    const curSec = t * dur;
    if (curSec < revealSec) {
      const rt = smoothstep(0, revealSec, curSec);
      fgBlurPx = (1 - rt) * 1.3;
      bgBlurPx = 3.0 + rt * (bgBlurPx - 3.0);
    }
  }

  // Apply long-beat midpoint momentum boost + 4-frame outward-only word impulse push
  const scaleFgRaw = baseScaleFg + momentumBoost + impulse.scaleDelta;
  let scaleBgRaw = baseScaleBg + momentumBoost * 0.5 + impulse.scaleDelta * 0.45;
  dyFg += impulse.offsetY;
  if (isLongBeat) {
    bgBlurPx += relockFocusWave * 0.35;
    fgBlurPx = Math.max(fgBlurPx, relockFocusWave * 0.55);
  }
  bgBlurPx = move === "rack_focus_push" ? clamp(bgBlurPx, 0.8, 4.8) : clamp(bgBlurPx, 3.0, 4.8);
  fgBlurPx = fgBlurPx < 0.05 ? 0 : clamp(fgBlurPx, 0, 2.8);

  // Guaranteed Background Overscan Formula (+0.06 perspective foreshortening safety margin!)
  const minScaleBg =
    Math.max(
      1 + (2 * Math.max(maxAbsDxBg, Math.abs(dxBg))) / w,
      1 + (2 * Math.max(maxAbsDyBg, Math.abs(dyBg))) / h,
    ) + PERSPECTIVE_OVERSCAN_SAFETY;
  scaleBgRaw = Math.max(scaleBgRaw, minScaleBg);

  // Foreground Edge-Contact Clamping & Perspective Overscan Protection
  const minScaleFgForX =
    touchesLeft || touchesRight ? 1 + (2 * (Math.abs(dxFg) + 6)) / w + PERSPECTIVE_OVERSCAN_SAFETY : 1.04;
  const minScaleFgForY =
    touchesTop || touchesBottom ? 1 + (2 * (Math.abs(dyFg) + 6)) / h + PERSPECTIVE_OVERSCAN_SAFETY : 1.04;
  const scaleFg = Math.max(scaleFgRaw, minScaleFgForX, minScaleFgForY);

  const halfSlackX = ((scaleFg - 1) * w) / 2;
  const halfSlackY = ((scaleFg - 1) * h) / 2;

  if (touchesBottom) {
    dyFg = Math.max(0, dyFg);
    if (dyFg + ((1 + scaleFg) * h) / 2 < h) {
      dyFg = -halfSlackY;
    }
  }
  if (touchesTop) {
    dyFg = Math.min(0, dyFg);
    if (dyFg + ((1 - scaleFg) * h) / 2 > 0) {
      dyFg = halfSlackY;
    }
  }
  if (touchesLeft && dxFg + ((1 - scaleFg) * w) / 2 > 0) {
    dxFg = halfSlackX;
  }
  if (touchesRight && dxFg + ((1 + scaleFg) * w) / 2 < w) {
    dxFg = -halfSlackX;
  }

  if (touchesBottom) dyFg = Math.max(-halfSlackY, dyFg);
  if (touchesTop) dyFg = Math.min(halfSlackY, dyFg);
  if (touchesLeft) dxFg = Math.min(halfSlackX, dxFg);
  if (touchesRight) dxFg = Math.max(-halfSlackX, dxFg);

  // Volumetric mid-plane (z_mid = 0.72) & near-foreground bokeh dust (z_near = 1.45)
  const dxMid = dxFg * 0.35 + dxBg * 0.65;
  const dyMid = dyFg * 0.35 + dyBg * 0.65;
  const scaleMid = 1.0 + (scaleFg - 1.0) * 0.72;

  const dxNear = dxFg * 1.45;
  const dyNear = dyFg * 1.45;
  const scaleNear = 1.0 + (scaleFg - 1.0) * 1.25;

  const bgBounds = computeLayerBounds(dxBg, dyBg, scaleBgRaw, w, h);
  const fgBounds = computeLayerBounds(dxFg, dyFg, scaleFg, w, h);

  return {
    move,
    progress: t,
    dxBg,
    dyBg,
    scaleBg: scaleBgRaw,
    rotateXBg,
    rotateYBg,
    bgBlurPx,
    dxMid,
    dyMid,
    scaleMid,
    rotateXMid,
    rotateYMid,
    dxFg,
    dyFg,
    scaleFg,
    rotateXFg,
    rotateYFg,
    fgBlurPx,
    dxNear,
    dyNear,
    scaleNear,
    perspectivePx: PERSPECTIVE_PX,
    momentumBoost,
    bgBounds,
    fgBounds,
  };
}

interface DustMoteSpec {
  id: number;
  baseX: number;
  baseY: number;
  size: number;
  opacity: number;
  speedX: number;
  speedY: number;
  color: string;
}

const MID_MOTES: ReadonlyArray<DustMoteSpec> = Array.from({ length: 12 }, (_, i) => ({
  id: i,
  baseX: 8 + ((i * 29 + 11) % 84),
  baseY: 10 + ((i * 37 + 15) % 80),
  size: 5 + (i % 4) * 3,
  opacity: 0.25 + (i % 3) * 0.11,
  speedX: 0.36 + (i % 5) * 0.08,
  speedY: 0.28 + (i % 4) * 0.09,
  color: i % 3 === 0 ? "#FFF4D2" : "#D4AF37",
}));

const NEAR_MOTES: ReadonlyArray<DustMoteSpec> = Array.from({ length: 4 }, (_, i) => ({
  id: i,
  baseX: 14 + ((i * 23 + 11) % 72),
  baseY: 18 + ((i * 27 + 9) % 62),
  size: 24 + i * 7,
  opacity: 0.14 + (i % 3) * 0.05,
  speedX: 0.42 + i * 0.07,
  speedY: 0.31 + i * 0.06,
  color: i % 2 === 0 ? "#F2D578" : "#FFF3CE",
}));

export interface DepthParallaxStageProps {
  depthMeta: Depth3DMeta;
  /** Original full-bleed editorial media URL used as safe fallback if any layer fails to load */
  fallbackMediaUrl?: string | null;
  durationFrames: number;
  sceneStartFrame?: number;
  accent?: "gold" | "crimson";
  seedKey?: string;
  entryMomentum?: MomentumDirection | string;
  wordImpulses?: ReadonlyArray<WordImpulseCue>;
  textBehindSubject?: TextBehindSubjectSpec | null;
}

/**
 * Phase 2 / 2.5 4.5-Plane Remotion Documentary Parallax Compositor (`src/stages/DepthParallaxStage.tsx`).
 * Pure CSS 3D transforms + layered compositing — 100% compatible with
 * `<CameraMotionBlur shutterAngle={180} samples={6}>` and zero WebGL / Three.js crashes.
 *
 * Layer stack (back -> front):
 *   0. Far Background      (`bg_inpaint_url`, LaMa inpainted + shallow DOF bokeh blur + overscan lock)
 *   1. Mid-Atmosphere      (golden volumetric glow aligned behind hero + 12 noise2D drifting dust motes)
 *   1.5 Text-Behind-Hero   (conditional display stat/title at z_mid=0.78 ONLY if all 3 legibility gates pass)
 *   2. Hero Foreground     (`fg_url` RGBA PNG, edge-contact clamped + optical rack focus + drop-shadow rim)
 *   3. Near Atmosphere     (4 soft out-of-focus foreground bokeh motes at z_near=1.45 parallax speed)
 */
export const DepthParallaxStage: React.FC<DepthParallaxStageProps> = ({
  depthMeta,
  fallbackMediaUrl,
  durationFrames,
  sceneStartFrame = 0,
  accent = "gold",
  seedKey = "depth-parallax",
  entryMomentum,
  wordImpulses,
  textBehindSubject = null,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const safeDurFrames = Math.max(1, durationFrames);
  const durationSec = safeDurFrames / safeFps;
  const progress = clamp(frame / safeDurFrames, 0, 1);
  const tSec = frame / safeFps;

  const traj = computeParallaxCameraTrajectory(progress, depthMeta, durationSec, width, height, {
    entryMomentum,
    wordImpulses,
    globalFrame: sceneStartFrame + frame,
  });
  const showTextBehind =
    Boolean(textBehindSubject && String(textBehindSubject.text || "").trim()) &&
    passesTextBehindSubjectGates(depthMeta);
  const textBehindScale = 1.0 + (traj.scaleFg - 1.0) * 0.78;
  const textBehindDx = traj.dxFg * 0.44 + traj.dxBg * 0.56;
  const textBehindDy = traj.dyFg * 0.44 + traj.dyBg * 0.56;
  const isGoldBehind = Boolean(textBehindSubject?.accent_gold);
  const behindTextStr = String(textBehindSubject?.text || "").trim();
  const behindCharLen = behindTextStr.length;
  const behindIsStat = /^[+\-\d.%٪\s]+$/.test(behindTextStr);
  const rawFgTopY = clamp(Number(depthMeta.fg_top_y ?? 0.45), 0.15, 0.85);
  // True documentary silhouette-anchored formula: top 80-85% of giant letters stay unobstructed
  // above `fg_top_y` while bottom ~15-20% tuck behind the top silhouette edge.
  const textBehindTopPct = Math.round(clamp(rawFgTopY * 100 - 9, 14, 44));
  const behindFontSize = behindCharLen <= 4 ? 148 : behindCharLen <= 10 ? 106 : 82;

  // Zero-visual-loss CPU speedup: use pre-blurred `bg_inpaint_bokeh_url` with ZERO runtime CSS blur
  // on all static-bokeh camera moves; reserve animated CSS blur strictly for `rack_focus_push`.
  const hasPreblurredBokeh = Boolean(depthMeta.bg_inpaint_bokeh_url);
  const useStaticPreblurredBg = hasPreblurredBokeh && traj.move !== "rack_focus_push";
  const bgSrc =
    (useStaticPreblurredBg ? depthMeta.bg_inpaint_bokeh_url : depthMeta.bg_inpaint_url) ||
    depthMeta.bg_inpaint_url ||
    fallbackMediaUrl ||
    null;
  const fgSrc = depthMeta.fg_url || null;
  const cxPct = `${(clamp(Number(depthMeta.fg_cx ?? 0.5), 0.15, 0.85) * 100).toFixed(1)}%`;
  const cyPct = `${(clamp(Number(depthMeta.fg_cy ?? 0.45), 0.15, 0.85) * 100).toFixed(1)}%`;

  const glowPulse = 0.29 + Math.sin(tSec * 1.1) * 0.05; // strictly 0.24..0.34
  const fgFilter =
    traj.fgBlurPx > 0.05
      ? `blur(${traj.fgBlurPx.toFixed(2)}px)`
      : "drop-shadow(0 12px 24px rgba(0, 0, 0, 0.45))";

  return (
    <AbsoluteFill
      data-component="DepthParallaxStage"
      data-camera-move={traj.move}
      data-full-bleed="true"
      data-plane-count="4"
      data-touches-bottom={depthMeta.touches_bottom ? "true" : "false"}
      data-bg-overscan={traj.scaleBg.toFixed(4)}
      data-fg-overscan={traj.scaleFg.toFixed(4)}
      data-perspective={String(traj.perspectivePx)}
      data-rotate-y-fg={traj.rotateYFg.toFixed(2)}
      data-rotate-x-fg={traj.rotateXFg.toFixed(2)}
      data-text-behind={showTextBehind ? "true" : "false"}
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {/* LAYER 0 (Far): LaMa Inpainted Background with optical bokeh DOF, micro-orbit & guaranteed overscan */}
      <AbsoluteFill
        data-depth-layer="far-bg"
        data-bg-preblurred={useStaticPreblurredBg ? "true" : "false"}
        data-bg-src={bgSrc || ""}
        style={{
          zIndex: 0,
          overflow: "hidden",
          transform: `perspective(${traj.perspectivePx}px) translate3d(${traj.dxBg.toFixed(2)}px, ${traj.dyBg.toFixed(2)}px, 0px) rotateX(${traj.rotateXBg.toFixed(3)}deg) rotateY(${traj.rotateYBg.toFixed(3)}deg) scale(${traj.scaleBg.toFixed(4)})`,
          transformOrigin: "50% 50%",
          filter: useStaticPreblurredBg ? undefined : `blur(${traj.bgBlurPx.toFixed(2)}px)`,
          willChange: "transform",
        }}
      >
        {bgSrc ? (
          <SafeImg
            src={bgSrc}
            alt="depth background"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        ) : null}
      </AbsoluteFill>

      {/* LAYER 1 (Mid-Plane — STRICTLY BETWEEN background and foreground!):
          Warm golden volumetric rim backlight (0.24..0.34) + 12 noise2D drifting dust motes at z_mid=0.72 */}
      <AbsoluteFill
        data-depth-layer="mid-atmosphere"
        aria-hidden
        style={{
          zIndex: 1,
          pointerEvents: "none",
          overflow: "hidden",
          transform: `perspective(${traj.perspectivePx}px) translate3d(${traj.dxMid.toFixed(2)}px, ${traj.dyMid.toFixed(2)}px, 0px) rotateX(${traj.rotateXMid.toFixed(3)}deg) rotateY(${traj.rotateYMid.toFixed(3)}deg) scale(${traj.scaleMid.toFixed(4)})`,
          transformOrigin: "50% 50%",
        }}
      >
        <div
          data-layer="mid-volumetric-glow"
          data-glow-opacity={glowPulse.toFixed(3)}
          style={{
            position: "absolute",
            inset: 0,
            background:
              accent === "crimson"
                ? `radial-gradient(ellipse 70% 54% at ${cxPct} ${cyPct}, rgba(242, 201, 76, ${glowPulse.toFixed(3)}) 0%, rgba(198, 40, 40, ${(glowPulse * 0.48).toFixed(3)}) 44%, rgba(14, 16, 20, 0) 78%)`
                : `radial-gradient(ellipse 70% 54% at ${cxPct} ${cyPct}, rgba(242, 201, 76, ${glowPulse.toFixed(3)}) 0%, rgba(212, 175, 55, ${(glowPulse * 0.42).toFixed(3)}) 46%, rgba(14, 16, 20, 0) 78%)`,
          }}
        />
        {MID_MOTES.map((mote) => {
          const driftX = noise2D(`${seedKey}-mid-x-${mote.id}`, tSec * mote.speedX, mote.id * 1.3) * 34;
          const driftY = noise2D(`${seedKey}-mid-y-${mote.id}`, tSec * mote.speedY, mote.id * 2.1) * 42;
          return (
            <div
              key={`mid-mote-${mote.id}`}
              data-mote-plane="mid"
              style={{
                position: "absolute",
                left: `${mote.baseX}%`,
                top: `${mote.baseY}%`,
                width: mote.size,
                height: mote.size,
                borderRadius: "50%",
                backgroundColor: mote.color,
                opacity: mote.opacity,
                filter: "blur(1.5px)",
                transform: `translate3d(${driftX.toFixed(1)}px, ${driftY.toFixed(1)}px, 0px)`,
              }}
            />
          );
        })}
      </AbsoluteFill>

      {/* LAYER 1.5 (Conditional Text-Behind-Subject at z_mid = 0.78, STRICTLY behind hero-fg!):
          Silhouette-anchored so 80-85% of giant letters stay unobstructed above `fg_top_y`
          with strict 72px horizontal margins and dynamic character-based font scaling. */}
      {showTextBehind ? (
        <div
          data-depth-layer="text-behind-subject"
          data-anchor-top-pct={String(textBehindTopPct)}
          data-font-size={String(behindFontSize)}
          aria-hidden
          style={{
            position: "absolute",
            top: `${textBehindTopPct}%`,
            left: 0,
            right: 0,
            padding: "0 72px",
            boxSizing: "border-box",
            zIndex: 1,
            pointerEvents: "none",
            display: "flex",
            justifyContent: "center",
            alignItems: "flex-start",
            transform: `perspective(${traj.perspectivePx}px) translate3d(${textBehindDx.toFixed(2)}px, ${textBehindDy.toFixed(2)}px, 0px) scale(${textBehindScale.toFixed(4)})`,
            transformOrigin: "50% 35%",
          }}
        >
          <div
            dir={behindIsStat ? "ltr" : "rtl"}
            lang={behindIsStat ? undefined : "ar"}
            style={{
              width: "100%",
              maxWidth: "100%",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: behindFontSize,
              fontWeight: 900,
              lineHeight: 1.04,
              letterSpacing: behindIsStat ? "-0.03em" : "0",
              color: isGoldBehind ? "#F2C94C" : "#F5F1E8",
              opacity: 0.94,
              textAlign: "center",
              overflowWrap: "break-word",
              textShadow: isGoldBehind
                ? "0 8px 34px rgba(0, 0, 0, 0.72), 0 0 42px rgba(242, 201, 76, 0.28)"
                : "0 8px 34px rgba(0, 0, 0, 0.74)",
              unicodeBidi: "plaintext",
            }}
          >
            {behindTextStr}
          </div>
        </div>
      ) : null}

      {/* LAYER 2 (Hero): Edge-Refined Foreground Cutout PNG with perspective micro-orbit, rack focus & edge-contact clamping */}
      <AbsoluteFill
        data-depth-layer="hero-fg"
        style={{
          zIndex: 2,
          overflow: "hidden",
          transform: `perspective(${traj.perspectivePx}px) translate3d(${traj.dxFg.toFixed(2)}px, ${traj.dyFg.toFixed(2)}px, 0px) rotateX(${traj.rotateXFg.toFixed(3)}deg) rotateY(${traj.rotateYFg.toFixed(3)}deg) scale(${traj.scaleFg.toFixed(4)})`,
          transformOrigin: "50% 50%",
          filter: fgFilter,
          willChange: "transform",
        }}
      >
        {fgSrc ? (
          <SafeImg
            src={fgSrc}
            alt="depth foreground hero"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        ) : null}
      </AbsoluteFill>

      {/* LAYER 3 (Near-Foreground Atmosphere): 4 soft out-of-focus bokeh motes passing in front of hero */}
      <AbsoluteFill
        data-depth-layer="near-atmosphere"
        aria-hidden
        style={{
          zIndex: 3,
          pointerEvents: "none",
          overflow: "hidden",
          transform: `translate3d(${traj.dxNear.toFixed(2)}px, ${traj.dyNear.toFixed(2)}px, 0px) scale(${traj.scaleNear.toFixed(4)})`,
          transformOrigin: "50% 50%",
        }}
      >
        {NEAR_MOTES.map((mote) => {
          const driftX = noise2D(`${seedKey}-near-x-${mote.id}`, tSec * mote.speedX, mote.id * 3.1) * 52;
          const driftY = noise2D(`${seedKey}-near-y-${mote.id}`, tSec * mote.speedY, mote.id * 1.9) * 38;
          return (
            <div
              key={`near-mote-${mote.id}`}
              data-mote-plane="near"
              style={{
                position: "absolute",
                left: `${mote.baseX}%`,
                top: `${mote.baseY}%`,
                width: mote.size,
                height: mote.size,
                borderRadius: "50%",
                backgroundColor: mote.color,
                opacity: mote.opacity,
                filter: "blur(4px)",
                transform: `translate3d(${driftX.toFixed(1)}px, ${driftY.toFixed(1)}px, 0px)`,
              }}
            />
          );
        })}
      </AbsoluteFill>

      {/* Pre-baked static vignette framing edges cleanly without dimming center hero */}
      <SafeImg
        src="assets/static_vignette_overlay.png"
        alt=""
        fallback={null}
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          pointerEvents: "none",
          zIndex: 4,
        }}
      />
    </AbsoluteFill>
  );
};
