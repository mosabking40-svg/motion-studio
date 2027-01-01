import React, { useState } from "react";
import { noise2D } from "@remotion/noise";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { softLand } from "../motion/physics";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type { MomentumDirection, WordImpulseCue } from "../shared/collage/types";
import { computeMicroImpulsePush } from "./DepthParallaxStage";

export interface SteadicamDriftState {
  dx: number;
  dy: number;
  rollDeg: number;
  scale: number;
  impulseScaleDelta: number;
}

export const STEADICAM_MIN_OVERSCAN_SCALE = 1.09;
export const STEADICAM_MAX_DX_PX = 9.0;
export const STEADICAM_MAX_DY_PX = 7.0;
export const STEADICAM_MAX_ROLL_DEG = 0.42;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Pure deterministic `@remotion/noise` Steadicam handheld camera drift for non-3D visual beats.
 * Strictly guarantees:
 *   - `dx ∈ [-9px, +9px]`
 *   - `dy ∈ [-7px, +7px]`
 *   - `rollDeg ∈ [-0.42deg, +0.42deg]`
 *   - `scale >= 1.09` (zero black edge leaks under translation + rotation!)
 */
export function computeSteadicamDrift(params: {
  localFrame: number;
  durationFrames: number;
  fps?: number;
  seedKey?: string;
  focalX?: number;
  focalY?: number;
  entryMomentum?: MomentumDirection | string;
  wordImpulses?: ReadonlyArray<WordImpulseCue>;
  globalFrame?: number;
}): SteadicamDriftState {
  const {
    localFrame,
    durationFrames,
    fps = 30,
    seedKey = "editorial-steadicam",
    entryMomentum,
    wordImpulses,
    globalFrame,
  } = params;
  const safeFps = Math.max(1, fps);
  const safeDur = Math.max(1, durationFrames);
  const progress = clamp(localFrame / safeDur, 0, 1);
  const tSec = Math.max(0, localFrame) / safeFps;

  // Deterministic handheld Steadicam noise drift
  const rawDx = noise2D(`${seedKey}-dx`, tSec * 0.62, 0.37) * STEADICAM_MAX_DX_PX;
  const rawDy = noise2D(`${seedKey}-dy`, tSec * 0.54, 1.91) * STEADICAM_MAX_DY_PX;
  const rawRoll = noise2D(`${seedKey}-roll`, tSec * 0.48, 3.13) * STEADICAM_MAX_ROLL_DEG;

  const dx = clamp(rawDx, -STEADICAM_MAX_DX_PX, STEADICAM_MAX_DX_PX);
  const dy = clamp(rawDy, -STEADICAM_MAX_DY_PX, STEADICAM_MAX_DY_PX);
  const rollDeg = clamp(rawRoll, -STEADICAM_MAX_ROLL_DEG, STEADICAM_MAX_ROLL_DEG);

  // Continuous gentle push-in (or slight breathing ease) strictly >= 1.09 overscan
  const eased = 0.4 * progress + 0.6 * softLand(progress);
  const baseScale =
    entryMomentum === "pan_left" || entryMomentum === "pan_right"
      ? 1.10 + eased * 0.06
      : STEADICAM_MIN_OVERSCAN_SCALE + eased * 0.075;

  const impulse =
    typeof globalFrame === "number" && Array.isArray(wordImpulses) && wordImpulses.length > 0
      ? computeMicroImpulsePush(globalFrame, wordImpulses)
      : { scaleDelta: 0, offsetY: 0 };

  const scale = Math.max(STEADICAM_MIN_OVERSCAN_SCALE, baseScale + impulse.scaleDelta);

  return {
    dx,
    dy: clamp(dy + impulse.offsetY, -STEADICAM_MAX_DY_PX, STEADICAM_MAX_DY_PX),
    rollDeg,
    scale,
    impulseScaleDelta: impulse.scaleDelta,
  };
}

export interface EditorialSceneStageProps {
  mediaUrl: string;
  alt?: string;
  durationFrames: number;
  sceneStartFrame?: number;
  seedKey?: string;
  accent?: "gold" | "crimson";
  focalX?: number;
  focalY?: number;
  entryMomentum?: MomentumDirection | string;
  wordImpulses?: ReadonlyArray<WordImpulseCue>;
  onImageFail?: () => void;
}

/**
 * Full-bleed non-3D vertical Short documentary visual stage replacing linear Ken Burns
 * with organic `@remotion/noise` Steadicam handheld drift (`scale >= 1.09`, zero black edges).
 */
export const EditorialSceneStage: React.FC<EditorialSceneStageProps> = ({
  mediaUrl,
  alt = "editorial scene",
  durationFrames,
  sceneStartFrame = 0,
  seedKey = "editorial-scene",
  accent = "gold",
  focalX = 0.5,
  focalY = 0.45,
  entryMomentum,
  wordImpulses,
  onImageFail,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const [imgFailed, setImgFailed] = useState(false);

  const drift = computeSteadicamDrift({
    localFrame,
    durationFrames,
    fps,
    seedKey,
    focalX,
    focalY,
    entryMomentum,
    wordImpulses,
    globalFrame: sceneStartFrame + localFrame,
  });

  const clampedFx = clamp(focalX, 0.25, 0.75);
  const clampedFy = clamp(focalY, 0.25, 0.75);
  const focalOrigin = `${(clampedFx * 100).toFixed(1)}% ${(clampedFy * 100).toFixed(1)}%`;
  const staticVignetteAsset = isLandscape
    ? "assets/static_vignette_overlay_16x9.png"
    : "assets/static_vignette_overlay.png";

  return (
    <AbsoluteFill
      data-component="EditorialSceneStage"
      data-mode="steadicam_drift"
      data-full-bleed="true"
      data-has-visible-asset={mediaUrl && !imgFailed ? "true" : "false"}
      data-accent={accent}
      data-steadicam-scale={drift.scale.toFixed(4)}
      data-steadicam-dx={drift.dx.toFixed(2)}
      data-steadicam-dy={drift.dy.toFixed(2)}
      data-steadicam-roll={drift.rollDeg.toFixed(3)}
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {!imgFailed && mediaUrl ? (
        <SafeImg
          src={mediaUrl}
          alt={alt}
          onImageFail={() => {
            setImgFailed(true);
            onImageFail?.();
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: focalOrigin,
            transform: `translate3d(${drift.dx.toFixed(2)}px, ${drift.dy.toFixed(2)}px, 0px) rotate(${drift.rollDeg.toFixed(3)}deg) scale(${drift.scale.toFixed(4)})`,
            transformOrigin: "50% 50%",
            willChange: "transform",
          }}
        />
      ) : null}

      <SafeImg
        src={staticVignetteAsset}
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
          zIndex: 2,
        }}
      />

      {/* Subtle warm golden studio rim glow unifying non-3D beats with 3D parallax shots */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          zIndex: 3,
          background:
            accent === "crimson"
              ? "radial-gradient(ellipse 72% 48% at 50% 24%, rgba(242, 201, 76, 0.11) 0%, rgba(229, 57, 53, 0.06) 44%, rgba(14, 16, 20, 0) 76%)"
              : "radial-gradient(ellipse 72% 48% at 50% 24%, rgba(242, 201, 76, 0.12) 0%, rgba(212, 175, 55, 0.05) 46%, rgba(14, 16, 20, 0) 76%)",
        }}
      />
    </AbsoluteFill>
  );
};
