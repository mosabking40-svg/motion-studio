import React from "react";
import { CameraMotionBlur } from "@remotion/motion-blur";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import {
  computeCutOnMotionEnvelope,
  diveCurve,
  softLand,
  whipCurve,
  type CarryTransitionKind,
} from "./physics";
import { noise2D } from "./vectorMath";

export interface WorldCameraState {
  camX: number;
  camY: number;
  camZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
  smearActive: boolean;
  smearOpacity: number;
  smearDirX: number;
  smearKind: "none" | "whip_rtl" | "dive_push";
  transformCss: string;
}

export interface WorldCameraComputeInput {
  globalFrame: number;
  fps: number;
  beatIndex: number;
  beatStartFrame: number;
  beatDurationFrames: number;
  carryTransition?: CarryTransitionKind;
  prevCarryTransition?: CarryTransitionKind;
  focalX?: number;
  focalY?: number;
  /** When true, locks lateral X pan / Y-axis skew / scale so centered UI cards never clip past viewport edges. */
  lockHorizontalCenter?: boolean;
  /** When true (vertical Shorts full-bleed photos/videos/3D parallax), disables 3D tilt & backward Z pull so zero black borders appear. */
  lockFullBleedOverscan?: boolean;
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

/**
 * Pure deterministic 3D World Camera solver (`onetake` Continuous 3D World + Carry Continuity).
 * Exported directly so `scripts/verify_motion_matrix.mjs` verifies frame-by-frame motion delta (`Gate G2`).
 */
export function computeWorldCameraState({
  globalFrame,
  fps,
  beatIndex,
  beatStartFrame,
  beatDurationFrames,
  carryTransition = "cut_on_motion",
  prevCarryTransition = "cut_on_motion",
  focalX = 0.5,
  focalY = 0.45,
  lockHorizontalCenter = false,
  lockFullBleedOverscan = false,
}: WorldCameraComputeInput): WorldCameraState {
  const safeFps = Math.max(1, fps);
  const tSec = globalFrame / safeFps;
  const localFrame = Math.max(0, globalFrame - beatStartFrame);
  const safeDur = Math.max(6, beatDurationFrames);
  const progress = clamp(localFrame / safeDur, 0, 1);

  // 1) Continuous organic Handheld Micro-Drift via `noise2D` (amplitude 2-5px, <=0.25deg roll)
  // Guarantees ZERO dead plateau frames across the entire timeline (Gate G2).
  const driftX = noise2D("athar-cam-x", tSec * 0.62, 0.37) * 4.2 + Math.sin(tSec * 1.15) * 1.1;
  const driftY = noise2D("athar-cam-y", tSec * 0.54, 2.91) * 3.4 + Math.cos(tSec * 0.93) * 0.9;
  const driftRoll = noise2D("athar-cam-r", tSec * 0.41, 7.13) * 0.24;

  // 2) Focal-targeted gentle 3D gaze drift (capped within tasteful documentary angles +-4 deg)
  const fx = clamp(focalX, 0.25, 0.75);
  const fy = clamp(focalY, 0.25, 0.75);
  const gazeX = (fx - 0.5) * -44 * softLand(progress);
  const gazeY = (fy - 0.45) * -32 * softLand(progress);
  const baseRotY = clamp((fx - 0.5) * 5.2 + Math.sin(tSec * 0.45 + beatIndex) * 0.48, -3.5, 3.5);
  const baseRotX = clamp((0.45 - fy) * 4.6 + Math.cos(tSec * 0.38 + beatIndex) * 0.36, -3.2, 3.2);

  // 3) Cut-on-Motion Carry Continuity handoff between Beat N and Beat N+1
  const rtlPolarity = beatIndex % 2 === 0 ? -1 : 1;
  const cutEnv = computeCutOnMotionEnvelope({
    localFrame,
    durationFrames: safeDur,
    entryFrames: 9,
    exitFrames: 7,
    rtlPolarity,
    carryDistancePx: carryTransition === "whip_rtl" ? 78 : 44,
  });

  // 4) Entry directional momentum handoff for `whip_rtl` / `dive_push`
  const transWin = Math.min(safeDur, 9);
  const inTrans = beatIndex > 0 && localFrame < transWin;
  const inT = inTrans ? clamp(localFrame / Math.max(1, transWin), 0, 1) : 1;

  let carryX = cutEnv.carryX;
  let carryZ = (progress - 0.15) * 48;
  let carryRotY = 0;

  if (inTrans && prevCarryTransition === "whip_rtl") {
    const w = whipCurve(inT);
    carryX += (1 - w) * 145;
    carryRotY += (1 - w) * 2.2;
  } else if (inTrans && prevCarryTransition === "dive_push") {
    const d = diveCurve(inT);
    carryZ += (1 - d) * -96;
  } else if (carryTransition === "dive_push" && cutEnv.exiting) {
    carryZ += cutEnv.exitT * 84;
  }

  // Subtle Z push capped comfortably inside perspective: 1400px
  // When lockHorizontalCenter is active (programmatic UI stages), zero out lateral camX & rotY
  // and clamp Z/scale so centered 92% / 940px cards NEVER clip past x < 50 or x > 1030.
  const camX = lockHorizontalCenter
    ? 0
    : lockFullBleedOverscan
      ? clamp(driftX * 0.7, -8, 8)
      : driftX + gazeX + carryX * 0.62;
  const camY = lockHorizontalCenter
    ? clamp(driftY * 0.6, -4, 4)
    : lockFullBleedOverscan
      ? 0
      : driftY + gazeY;
  const camZ = lockHorizontalCenter
    ? clamp((progress - 0.5) * 16, -10, 10)
    : lockFullBleedOverscan
      ? clamp(progress * 24, 0, 24)
      : clamp(carryZ, -120, 120);
  const rotX = lockFullBleedOverscan
    ? 0
    : lockHorizontalCenter
      ? clamp(Math.cos(tSec * 0.38 + beatIndex) * 0.25, -0.5, 0.5)
      : clamp(baseRotX + driftRoll * 0.4, -4, 4);
  const rotY = lockHorizontalCenter || lockFullBleedOverscan ? 0 : clamp(baseRotY + carryRotY, -4, 4);
  const rotZ = lockFullBleedOverscan
    ? 0
    : lockHorizontalCenter
      ? clamp(driftRoll * 0.35 + Math.sin(tSec * 0.31 + beatIndex * 0.7) * 0.08, -0.25, 0.25)
      : clamp(driftRoll + Math.sin(tSec * 0.31 + beatIndex * 0.7) * 0.18, -1.2, 1.2);
  const scale = lockHorizontalCenter
    ? clamp(0.996 + progress * 0.012, 0.992, 1.008)
    : lockFullBleedOverscan
      ? clamp(1.04 + progress * 0.02, 1.04, 1.08)
      : clamp(1.015 + (cutEnv.carryScale - 1.0) * 0.6 + progress * 0.022, 0.98, 1.12);

  // 5) 6-frame Directional Motion Smear ONLY during `whip_rtl` / `dive_push` transitions
  const smearWin = 6;
  let smearActive = false;
  let smearOpacity = 0;
  let smearDirX = -1;
  let smearKind: WorldCameraState["smearKind"] = "none";

  const activeSmearTransition =
    carryTransition === "whip_rtl" || carryTransition === "dive_push"
      ? carryTransition
      : prevCarryTransition === "whip_rtl" || prevCarryTransition === "dive_push"
        ? prevCarryTransition
        : null;

  if (activeSmearTransition) {
    if (localFrame >= safeDur - 3 && (carryTransition === "whip_rtl" || carryTransition === "dive_push")) {
      smearActive = true;
      smearKind = carryTransition;
      const distToEnd = safeDur - localFrame;
      smearOpacity = clamp((1 - distToEnd / 3) * 0.32, 0, 0.32);
      smearDirX = -1;
    } else if (beatIndex > 0 && localFrame < smearWin && (prevCarryTransition === "whip_rtl" || prevCarryTransition === "dive_push")) {
      smearActive = true;
      smearKind = prevCarryTransition;
      smearOpacity = clamp((1 - localFrame / smearWin) * 0.34, 0, 0.34);
      smearDirX = prevCarryTransition === "whip_rtl" ? 1 : 0;
    }
  }

  const transformCss =
    `translate3d(${camX.toFixed(2)}px, ${camY.toFixed(2)}px, ${camZ.toFixed(1)}px) ` +
    `rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg) rotateZ(${rotZ.toFixed(3)}deg) ` +
    `scale(${scale.toFixed(4)})`;

  return {
    camX,
    camY,
    camZ,
    rotX,
    rotY,
    rotZ,
    scale,
    smearActive,
    smearOpacity,
    smearDirX,
    smearKind,
    transformCss,
  };
}

export interface WorldCamera3DProps {
  beatIndex: number;
  beatStartFrame: number;
  beatDurationFrames: number;
  carryTransition?: CarryTransitionKind;
  prevCarryTransition?: CarryTransitionKind;
  focalX?: number;
  focalY?: number;
  /** Number of 180° shutter motion-blur samples (`> 1` enables `@remotion/motion-blur`, `1` disables for fast single-frame checks). */
  motionBlurSamples?: number;
  /** Shutter angle in degrees (default `180` cinema standard). */
  shutterAngle?: number;
  /** Lock horizontal camera translation & Y-skew for centered programmatic graphic stage cards. */
  lockHorizontalCenter?: boolean;
  /** Disable 3D tilt & backward Z pull on full-bleed vertical Shorts media/parallax beats. */
  lockFullBleedOverscan?: boolean;
  children: React.ReactNode;
}

const WorldCamera3DRig: React.FC<{
  beatIndex: number;
  beatStartFrame: number;
  beatDurationFrames: number;
  carryTransition: CarryTransitionKind;
  prevCarryTransition: CarryTransitionKind;
  focalX: number;
  focalY: number;
  lockHorizontalCenter: boolean;
  lockFullBleedOverscan: boolean;
  useRealMotionBlur: boolean;
  shutterAngle: number;
  motionBlurSamples: number;
  children: React.ReactNode;
}> = ({
  beatIndex,
  beatStartFrame,
  beatDurationFrames,
  carryTransition,
  prevCarryTransition,
  focalX,
  focalY,
  lockHorizontalCenter,
  lockFullBleedOverscan,
  useRealMotionBlur,
  shutterAngle,
  motionBlurSamples,
  children,
}) => {
  const globalFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cam = computeWorldCameraState({
    globalFrame,
    fps,
    beatIndex,
    beatStartFrame,
    beatDurationFrames,
    carryTransition,
    prevCarryTransition,
    focalX,
    focalY,
    lockHorizontalCenter,
    lockFullBleedOverscan,
  });

  // Remove the old synthetic 6-frame smear hack whenever real CameraMotionBlur is active (samples > 1)
  const showLegacySmear = !useRealMotionBlur && cam.smearActive && cam.smearOpacity > 0.01;

  return (
    <AbsoluteFill
      data-component="WorldCamera3D"
      data-carry-transition={carryTransition}
      data-smear-active={showLegacySmear ? "true" : "false"}
      data-horizontal-lock={lockHorizontalCenter ? "true" : "false"}
      data-motion-blur-active={useRealMotionBlur ? "true" : "false"}
      data-motion-blur-samples={String(motionBlurSamples)}
      data-shutter-angle={String(shutterAngle)}
      style={{
        perspective: 1400,
        perspectiveOrigin: "50% 45%",
        overflow: "hidden",
      }}
    >
      <AbsoluteFill
        style={{
          transformStyle: "preserve-3d",
          transform: cam.transformCss,
          transformOrigin: lockHorizontalCenter
            ? "50% 45%"
            : `${(clamp(focalX, 0.25, 0.75) * 100).toFixed(1)}% ${(clamp(focalY, 0.25, 0.75) * 100).toFixed(1)}%`,
          willChange: "transform",
        }}
      >
        {children}
      </AbsoluteFill>

      {/* Legacy fallback streak only when real CameraMotionBlur is disabled (samples <= 1) */}
      {showLegacySmear ? (
        <AbsoluteFill
          data-layer="directional-motion-smear"
          aria-hidden
          style={{
            pointerEvents: "none",
            opacity: cam.smearOpacity,
            transform:
              cam.smearKind === "dive_push"
                ? `scale(${(1.06 + cam.smearOpacity * 0.28).toFixed(3)})`
                : `translate3d(${(cam.smearDirX * 52 * cam.smearOpacity).toFixed(1)}px, 0px, 0px)`,
          }}
        >
          {[0.18, 0.42, 0.68, 0.86].map((band, i) => (
            <div
              key={i}
              style={{
                position: "absolute",
                top: `${Math.round(band * 100)}%`,
                left: cam.smearKind === "whip_rtl" ? "-8%" : "6%",
                right: cam.smearKind === "whip_rtl" ? "-8%" : "6%",
                height: cam.smearKind === "whip_rtl" ? (i % 2 === 0 ? 18 : 8) : 6,
                backgroundColor: i % 2 === 0 ? "#EAE4D7" : "#D4AF37",
                opacity: 0.28 + (i % 2) * 0.14,
              }}
            />
          ))}
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

/**
 * Continuous 3D World Camera wrapper (`perspective: 1400px`, `preserve-3d`).
 * When `motionBlurSamples > 1`, wraps the stage camera tree in real 180° shutter
 * `<CameraMotionBlur shutterAngle={180} samples={motionBlurSamples}>` from `@remotion/motion-blur`
 * and disables the legacy synthetic 6-frame smear overlay.
 */
export const WorldCamera3D: React.FC<WorldCamera3DProps> = ({
  beatIndex,
  beatStartFrame,
  beatDurationFrames,
  carryTransition = "cut_on_motion",
  prevCarryTransition = "cut_on_motion",
  focalX = 0.5,
  focalY = 0.45,
  motionBlurSamples = 1,
  shutterAngle = 180,
  lockHorizontalCenter = false,
  lockFullBleedOverscan = false,
  children,
}) => {
  const resolvedSamples = Math.max(1, Math.min(12, Math.round(motionBlurSamples || 1)));
  const resolvedShutter = Math.max(0, Math.min(360, Number.isFinite(shutterAngle) ? shutterAngle : 180));
  const useRealMotionBlur = resolvedSamples > 1;

  const rig = (
    <WorldCamera3DRig
      beatIndex={beatIndex}
      beatStartFrame={beatStartFrame}
      beatDurationFrames={beatDurationFrames}
      carryTransition={carryTransition}
      prevCarryTransition={prevCarryTransition}
      focalX={focalX}
      focalY={focalY}
      lockHorizontalCenter={lockHorizontalCenter}
      lockFullBleedOverscan={lockFullBleedOverscan}
      useRealMotionBlur={useRealMotionBlur}
      shutterAngle={resolvedShutter}
      motionBlurSamples={resolvedSamples}
    >
      {children}
    </WorldCamera3DRig>
  );

  if (useRealMotionBlur) {
    return (
      <CameraMotionBlur shutterAngle={resolvedShutter} samples={resolvedSamples}>
        {rig}
      </CameraMotionBlur>
    );
  }

  return rig;
};
