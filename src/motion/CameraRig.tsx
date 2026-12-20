import React from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ATHAR_MOTION_PALETTE, seededUnitMotion } from "./palette";

export interface CameraRigProps {
  /** Scene or shot duration in frames for smooth continuous motion */
  durationFrames?: number;
  /** Seed for deterministic organic camera drift & shake */
  seedKey?: string;
  /** Continuous virtual pan preset */
  panMode?: "drift" | "push_in" | "pull_out" | "pan_right" | "pan_left" | "focus_zoom";
  /** Zoom multiplier amplitude (default 0.045) */
  zoomAmplitude?: number;
  /** Focal target (0..100) when panMode === "focus_zoom" */
  focusTarget?: { x: number; y: number } | null;
  /** Local frames (relative to Sequence) where crisp micro-camera-shake impacts fire */
  shockFrames?: number[];
  /** Shake amplitude in pixels (default 11) */
  shakeIntensity?: number;
  /** Optional local frame where `music_drop_sec` push-in + subtle tilt impulse fires */
  musicDropFrame?: number | null;
  /** Enable clean opaque cross-transition on scene entry (`0.7-0.9s`, zero ghost bleed) */
  enableEntryTransition?: boolean;
  /** Duration of opaque cross-transition in seconds (clamped 0.7..0.9s) */
  transitionSec?: number;
  /** Whether this is the first scene (disables entry transition fade-from-obsidian) */
  isFirstScene?: boolean;
  children: React.ReactNode;
}

/**
 * Spring-physics Virtual Documentary Camera Rig:
 * - Smooth continuous pan, zoom & subtle tilt (ZERO static frames > 2.0s)
 * - Crisp damped micro-camera-shake synced precisely to shock/crash `trigger_sec` moments
 * - Clean opaque cross-transitions (0.7-0.9s, ZERO transparent ghost bleed between scenes)
 * - Optional music-drop push-in impact impulse
 */
export const CameraRig: React.FC<CameraRigProps> = ({
  durationFrames,
  seedKey = "athar-cam",
  panMode = "drift",
  zoomAmplitude = 0.048,
  focusTarget,
  shockFrames = [],
  shakeIntensity = 11,
  musicDropFrame = null,
  enableEntryTransition = true,
  transitionSec = 0.78,
  isFirstScene = false,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const safeDur = Math.max(safeFps, durationFrames ?? durationInFrames);
  const t = frame / safeFps;

  const progress = interpolate(frame, [0, safeDur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.sin),
  });

  // 1. Continuous virtual camera motion (always alive)
  let baseScale = 1.015 + Math.sin(t * 0.55) * 0.012;
  let panX = Math.sin(t * 0.42 + seededUnitMotion(`${seedKey}-px`) * 6) * 14;
  let panY = Math.cos(t * 0.36 + seededUnitMotion(`${seedKey}-py`) * 6) * 9;
  let tiltDeg = Math.sin(t * 0.33 + seededUnitMotion(`${seedKey}-rot`) * 6) * 0.42;

  if (panMode === "push_in") {
    baseScale = 1.0 + progress * zoomAmplitude + Math.sin(t * 0.5) * 0.006;
    panY -= progress * 12;
  } else if (panMode === "pull_out") {
    baseScale = 1.0 + zoomAmplitude - progress * zoomAmplitude + Math.sin(t * 0.5) * 0.006;
    panY += (1 - progress) * 8;
  } else if (panMode === "pan_right") {
    baseScale = 1.04;
    panX = (0.5 - progress) * 48 + Math.sin(t * 0.6) * 6;
  } else if (panMode === "pan_left") {
    baseScale = 1.04;
    panX = (progress - 0.5) * 48 + Math.sin(t * 0.6) * 6;
  } else if (panMode === "focus_zoom" && focusTarget) {
    const zoomSp = spring({
      frame,
      fps: safeFps,
      config: { damping: 18, stiffness: 95, mass: 1.05 },
    });
    baseScale = 1.0 + zoomSp * 0.14 + Math.sin(t * 0.55) * 0.006;
    const fx = (50 - focusTarget.x) / 100;
    const fy = (50 - focusTarget.y) / 100;
    panX = fx * width * 0.14 * zoomSp;
    panY = fy * height * 0.14 * zoomSp;
    tiltDeg *= 0.4;
  }

  // 2. Smooth spring push-in on music_drop_sec
  let dropScaleBoost = 0;
  if (typeof musicDropFrame === "number" && Number.isFinite(musicDropFrame) && frame >= musicDropFrame) {
    const dropSp = spring({
      frame: Math.max(0, frame - musicDropFrame),
      fps: safeFps,
      config: { damping: 14, stiffness: 165, mass: 0.78 },
    });
    dropScaleBoost = dropSp * 0.042;
  }

  // 3. Crisp deterministic micro-camera-shake on shock/crash `trigger_sec` moments
  let shakeX = 0;
  let shakeY = 0;
  let shakeRot = 0;
  const shakeDur = Math.max(8, Math.round(0.32 * safeFps));

  for (let i = 0; i < shockFrames.length; i += 1) {
    const sf = shockFrames[i];
    const dt = frame - sf;
    if (dt >= 0 && dt < shakeDur) {
      const env = Math.pow(1 - dt / shakeDur, 2.1);
      const oscA = Math.sin(dt * 2.15 + i * 1.7);
      const oscB = Math.cos(dt * 2.75 + i * 2.3);
      shakeX += oscA * shakeIntensity * env;
      shakeY += oscB * (shakeIntensity * 0.72) * env;
      shakeRot += oscA * 0.72 * env;
    }
  }

  // 4. Clean opaque cross-transition (0.7-0.9s):
  //    Obsidian matte curtain fades out swiftly while inner content springs into place
  //    so outgoing and incoming graphics NEVER create transparent ghost double-exposure.
  const clampedTransSec = Math.max(0.7, Math.min(0.9, transitionSec));
  const transFrames = Math.max(14, Math.round(clampedTransSec * safeFps));
  const showCurtain = enableEntryTransition && !isFirstScene && frame < transFrames;
  const entrySpring =
    enableEntryTransition && !isFirstScene
      ? spring({
          frame: Math.max(0, frame - Math.round(transFrames * 0.14)),
          fps: safeFps,
          config: { damping: 18, stiffness: 180, mass: 0.82 },
        })
      : 1;
  const curtainOpacity = showCurtain
    ? interpolate(frame, [0, transFrames * 0.22, transFrames], [1, 0.92, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      })
    : 0;
  const sweepProgress = showCurtain
    ? interpolate(frame, [0, transFrames], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.inOut(Easing.cubic),
      })
    : 0;

  const entryScaleLift = enableEntryTransition && !isFirstScene ? 1 + (1 - entrySpring) * 0.038 : 1;
  const finalScale = (baseScale + dropScaleBoost) * entryScaleLift;
  const finalX = panX + shakeX;
  const finalY = panY + shakeY;
  const finalRot = tiltDeg + shakeRot;

  return (
    <AbsoluteFill
      data-component="CameraRig"
      data-pan-mode={panMode}
      data-transition-sec={clampedTransSec.toFixed(2)}
      style={{
        overflow: "hidden",
        backgroundColor: ATHAR_MOTION_PALETTE.obsidian,
      }}
    >
      <AbsoluteFill
        style={{
          transformOrigin: "50% 50%",
          scale: `${finalScale.toFixed(4)}`,
          translate: `${finalX.toFixed(2)}px ${finalY.toFixed(2)}px`,
          rotate: `${finalRot.toFixed(3)}deg`,
        }}
      >
        {children}
      </AbsoluteFill>

      {/* Opaque cross-transition curtain + warm gold sweep accent (zero ghost bleed) */}
      {showCurtain && curtainOpacity > 0.005 ? (
        <AbsoluteFill
          data-layer="opaque-cross-transition"
          style={{
            pointerEvents: "none",
            backgroundColor: ATHAR_MOTION_PALETTE.obsidian,
            opacity: curtainOpacity,
            backgroundImage: `radial-gradient(ellipse 46% 78% at ${(sweepProgress * 118 - 9).toFixed(1)}% 50%, rgba(201, 168, 106, 0.22) 0%, rgba(18, 20, 23, 0.94) 55%, ${ATHAR_MOTION_PALETTE.obsidian} 100%)`,
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
