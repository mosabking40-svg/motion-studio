import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { noise2D } from "../motion/vectorMath";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";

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
  fg_coverage?: number;
  fg_cx?: number;
  fg_cy?: number;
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
  bgBlurPx: number;
  dxMid: number;
  dyMid: number;
  scaleMid: number;
  dxFg: number;
  dyFg: number;
  scaleFg: number;
  fgBlurPx: number;
  dxNear: number;
  dyNear: number;
  scaleNear: number;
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

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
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

/**
 * Pure deterministic 4-plane pinhole parallax solver with guaranteed overscan border-lock
 * and strict foreground edge-contact clamping (ZERO black voids, ZERO floating cut-off torsos!).
 * Exported directly for mathematical unit testing across `t ∈ [0, 1]`.
 */
export function computeParallaxCameraTrajectory(
  rawProgress: number,
  depthMeta: Partial<Depth3DMeta> | null | undefined,
  durationSec = 3.0,
  width = 1080,
  height = 1920,
): ParallaxCameraTrajectory {
  const t = clamp(Number.isFinite(rawProgress) ? rawProgress : 0, 0, 1);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const dur = Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 3.0);

  // Smooth cinema pacing blending cubic easing + constant Steadicam drift (never dead at start/end!)
  const eased = easeInOutCubic(t) * 0.65 + t * 0.35;
  const centered = eased * 2 - 1; // [-1 .. +1]

  const rawMove = String(depthMeta?.camera_move || "dolly_in_orbit");
  const move: ParallaxCameraMove = VALID_MOVES.has(rawMove)
    ? (rawMove as ParallaxCameraMove)
    : "dolly_in_orbit";

  const touchesBottom = Boolean(depthMeta?.touches_bottom);
  const touchesTop = Boolean(depthMeta?.touches_top);
  const touchesLeft = Boolean(depthMeta?.touches_left);
  const touchesRight = Boolean(depthMeta?.touches_right);

  // Long-beat dynamic momentum push (`> 3.8s`): subtle midpoint cut-in zoom (+4%) + rack-focus re-lock
  const isLongBeat = dur > 3.8;
  const momentumBoost = isLongBeat ? smoothstep(0.46, 0.72, t) * 0.04 : 0;
  const relockFocusWave = isLongBeat
    ? Math.sin(clamp((t - 0.44) / 0.28, 0, 1) * Math.PI) * 0.85
    : 0;

  // Base foreground/background parallax envelopes (z_bg=0.35, z_mid=0.70, z_fg=1.00, z_near=1.45)
  let dxFg = 0;
  let dyFg = 0;
  let dxBg = 0;
  let dyBg = 0;
  let baseScaleFg = 1.08;
  let baseScaleBg = 1.15;
  let maxAbsDxBg = 22;
  let maxAbsDyBg = 18;
  let bgBlurPx = 2.2;
  let fgBlurPx = 0;

  switch (move) {
    case "truck_right_reveal": {
      dxFg = centered * 26;
      dyFg = Math.sin(t * Math.PI) * -4;
      dxBg = -centered * 16;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.07 + eased * 0.07;
      baseScaleBg = 1.14 - eased * 0.03;
      maxAbsDxBg = 18;
      maxAbsDyBg = 8;
      bgBlurPx = 2.1 + eased * 0.7;
      break;
    }
    case "truck_left_reveal": {
      dxFg = -centered * 26;
      dyFg = Math.sin(t * Math.PI) * -4;
      dxBg = centered * 16;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.07 + eased * 0.07;
      baseScaleBg = 1.14 - eased * 0.03;
      maxAbsDxBg = 18;
      maxAbsDyBg = 8;
      bgBlurPx = 2.1 + eased * 0.7;
      break;
    }
    case "pedestal_rise": {
      dxFg = centered * 20;
      dyFg = touchesBottom ? 0 : 18 - eased * 32;
      dxBg = -centered * 13;
      dyBg = -12 + eased * 24;
      baseScaleFg = 1.08 + eased * 0.08;
      baseScaleBg = 1.15 - eased * 0.035;
      maxAbsDxBg = 15;
      maxAbsDyBg = 15;
      bgBlurPx = 2.0 + eased * 0.8;
      break;
    }
    case "rack_focus_push": {
      dxFg = centered * 22;
      dyFg = Math.sin(t * Math.PI) * -3;
      dxBg = -centered * 14;
      dyBg = Math.sin(t * Math.PI) * 3;
      baseScaleFg = 1.06 + eased * 0.09;
      baseScaleBg = 1.15 - eased * 0.05;
      maxAbsDxBg = 16;
      maxAbsDyBg = 8;
      // Authentic optical rack focus: foreground sharpens 2.4 -> 0px while background softens 0.6 -> 3.0px
      const focusT = smoothstep(0.0, 0.34, t);
      fgBlurPx = (1 - focusT) * 2.4;
      bgBlurPx = 0.6 + focusT * 2.4;
      break;
    }
    case "dolly_in_orbit":
    default: {
      // Dolly-zoom / telephoto compression paired with bold horizontal orbit shift
      dxFg = centered * 24;
      dyFg = Math.sin(t * Math.PI) * -5;
      dxBg = -centered * 15;
      dyBg = Math.sin(t * Math.PI) * 4;
      baseScaleFg = 1.06 + eased * 0.09;
      baseScaleBg = 1.14 - eased * 0.04;
      maxAbsDxBg = 17;
      maxAbsDyBg = 8;
      bgBlurPx = 2.0 + eased * 0.8;
      break;
    }
  }

  // Opening gentle reveal pull on non-rack moves (first 0.45s)
  if (move !== "rack_focus_push") {
    const revealSec = Math.min(0.45, dur * 0.3);
    const curSec = t * dur;
    if (curSec < revealSec) {
      const rt = smoothstep(0, revealSec, curSec);
      fgBlurPx = (1 - rt) * 1.4;
      bgBlurPx = 1.2 + rt * (bgBlurPx - 1.2);
    }
  }

  // Apply long-beat midpoint momentum boost & rack-focus re-lock wave
  const scaleFgRaw = baseScaleFg + momentumBoost;
  let scaleBgRaw = baseScaleBg + momentumBoost * 0.5;
  if (isLongBeat) {
    bgBlurPx += relockFocusWave * 0.55;
    fgBlurPx = Math.max(fgBlurPx, relockFocusWave * 0.75);
  }
  if (fgBlurPx < 0.05) fgBlurPx = 0;

  // Guaranteed Background Overscan Formula (ZERO black border exposure across all frames!)
  const minScaleBg =
    Math.max(
      1 + (2 * Math.max(maxAbsDxBg, Math.abs(dxBg))) / w,
      1 + (2 * Math.max(maxAbsDyBg, Math.abs(dyBg))) / h,
    ) + 0.05;
  scaleBgRaw = Math.max(scaleBgRaw, minScaleBg);

  // Foreground Edge-Contact Clamping & Overscan Protection (ZERO floating cut-off torsos/hands!)
  const minScaleFgForX =
    touchesLeft || touchesRight ? 1 + (2 * (Math.abs(dxFg) + 6)) / w + 0.02 : 1.04;
  const minScaleFgForY =
    touchesTop || touchesBottom ? 1 + (2 * (Math.abs(dyFg) + 6)) / h + 0.02 : 1.04;
  const scaleFg = Math.max(scaleFgRaw, minScaleFgForX, minScaleFgForY);

  const halfSlackX = ((scaleFg - 1) * w) / 2;
  const halfSlackY = ((scaleFg - 1) * h) / 2;

  // Prevent foreground from ever drifting away from a physically touched frame border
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

  // Final hard clamp guaranteeing zero severed border leak when edge flags are set
  if (touchesBottom) dyFg = Math.max(-halfSlackY, dyFg);
  if (touchesTop) dyFg = Math.min(halfSlackY, dyFg);
  if (touchesLeft) dxFg = Math.min(halfSlackX, dxFg);
  if (touchesRight) dxFg = Math.max(-halfSlackX, dxFg);

  // Mid-plane atmosphere (z_mid = 0.70) & Near-foreground bokeh dust (z_near = 1.45)
  const dxMid = dxFg * 0.35 + dxBg * 0.65;
  const dyMid = dyFg * 0.35 + dyBg * 0.65;
  const scaleMid = 1.0 + (scaleFg - 1.0) * 0.70;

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
    bgBlurPx,
    dxMid,
    dyMid,
    scaleMid,
    dxFg,
    dyFg,
    scaleFg,
    fgBlurPx,
    dxNear,
    dyNear,
    scaleNear,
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

const MID_MOTES: ReadonlyArray<DustMoteSpec> = Array.from({ length: 10 }, (_, i) => ({
  id: i,
  baseX: 10 + ((i * 29 + 13) % 80),
  baseY: 12 + ((i * 37 + 19) % 76),
  size: 5 + (i % 4) * 3,
  opacity: 0.24 + (i % 3) * 0.12,
  speedX: 0.35 + (i % 5) * 0.08,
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
  accent?: "gold" | "crimson";
  seedKey?: string;
}

/**
 * Phase 2 4-Plane Remotion Documentary Parallax Compositor (`src/stages/DepthParallaxStage.tsx`).
 * Pure CSS 3D transforms + layered compositing — 100% compatible with
 * `<CameraMotionBlur shutterAngle={180} samples={6}>` and zero WebGL / Three.js crashes.
 *
 * Layer stack (back -> front):
 *   0. Far Background  (`bg_inpaint_url`, LaMa inpainted + shallow DOF bokeh blur + overscan lock)
 *   1. Mid-Atmosphere  (golden volumetric glow aligned behind hero + 10 noise2D drifting dust motes)
 *   2. Hero Foreground (`fg_url` RGBA PNG, edge-contact clamped + optical rack focus + drop-shadow rim)
 *   3. Near Atmosphere (4 soft out-of-focus foreground bokeh motes at z_near=1.45 parallax speed)
 */
export const DepthParallaxStage: React.FC<DepthParallaxStageProps> = ({
  depthMeta,
  fallbackMediaUrl,
  durationFrames,
  accent = "gold",
  seedKey = "depth-parallax",
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const safeDurFrames = Math.max(1, durationFrames);
  const durationSec = safeDurFrames / safeFps;
  const progress = clamp(frame / safeDurFrames, 0, 1);
  const tSec = frame / safeFps;

  const traj = computeParallaxCameraTrajectory(progress, depthMeta, durationSec, width, height);
  const bgSrc = depthMeta.bg_inpaint_url || fallbackMediaUrl || null;
  const fgSrc = depthMeta.fg_url || null;
  const cxPct = `${(clamp(Number(depthMeta.fg_cx ?? 0.5), 0.15, 0.85) * 100).toFixed(1)}%`;
  const cyPct = `${(clamp(Number(depthMeta.fg_cy ?? 0.45), 0.15, 0.85) * 100).toFixed(1)}%`;

  const glowPulse = 0.18 + Math.sin(tSec * 0.9) * 0.04;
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
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {/* LAYER 0 (Far): LaMa Inpainted Background with optical bokeh DOF & guaranteed overscan */}
      <AbsoluteFill
        data-depth-layer="far-bg"
        style={{
          zIndex: 0,
          overflow: "hidden",
          transform: `translate3d(${traj.dxBg.toFixed(2)}px, ${traj.dyBg.toFixed(2)}px, 0px) scale(${traj.scaleBg.toFixed(4)})`,
          transformOrigin: "50% 50%",
          filter: `blur(${traj.bgBlurPx.toFixed(2)}px)`,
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
          Warm golden volumetric rim wash + 10 noise2D drifting dust motes passing behind the hero */}
      <AbsoluteFill
        data-depth-layer="mid-atmosphere"
        aria-hidden
        style={{
          zIndex: 1,
          pointerEvents: "none",
          overflow: "hidden",
          transform: `translate3d(${traj.dxMid.toFixed(2)}px, ${traj.dyMid.toFixed(2)}px, 0px) scale(${traj.scaleMid.toFixed(4)})`,
          transformOrigin: "50% 50%",
        }}
      >
        <div
          data-layer="mid-volumetric-glow"
          style={{
            position: "absolute",
            inset: 0,
            background:
              accent === "crimson"
                ? `radial-gradient(ellipse 68% 52% at ${cxPct} ${cyPct}, rgba(242, 201, 76, ${glowPulse.toFixed(3)}) 0%, rgba(198, 40, 40, ${(glowPulse * 0.45).toFixed(3)}) 42%, rgba(14, 16, 20, 0) 76%)`
                : `radial-gradient(ellipse 68% 52% at ${cxPct} ${cyPct}, rgba(242, 201, 76, ${glowPulse.toFixed(3)}) 0%, rgba(212, 175, 55, ${(glowPulse * 0.35).toFixed(3)}) 44%, rgba(14, 16, 20, 0) 76%)`,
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

      {/* LAYER 2 (Hero): Edge-Refined Foreground Cutout PNG with rack focus & edge-contact clamping */}
      <AbsoluteFill
        data-depth-layer="hero-fg"
        style={{
          zIndex: 2,
          overflow: "hidden",
          transform: `translate3d(${traj.dxFg.toFixed(2)}px, ${traj.dyFg.toFixed(2)}px, 0px) scale(${traj.scaleFg.toFixed(4)})`,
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
