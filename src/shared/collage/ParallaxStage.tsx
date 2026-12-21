import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { getStopMotionStep } from "../../config/brand";

export interface ParallaxStageProps {
  /** Background layer rendered behind the desk with optional depth-of-field blur */
  background?: React.ReactNode;
  /** Midground layer (textures, ruled paper, ink frames) */
  midground?: React.ReactNode;
  /** Foreground layer (hero AI cutouts, kinetic typography, roughjs ink overlays) */
  foreground: React.ReactNode;
  /** Camera velocity or drift offset X/Y for subtle 3D parallax separation */
  driftX?: number;
  driftY?: number;
  /** Depth-of-field blur applied to background layer in px */
  backgroundBlurPx?: number;
  /** Optional scene duration for smooth 1.0 -> 1.07 slow archival camera drift */
  sceneDurationFrames?: number;
}

const DUST_MOTES = Array.from({ length: 24 }, (_, i) => ({
  id: i,
  baseX: ((i * 197 + 83) % 980) + 50,
  baseY: ((i * 313 + 127) % 1680) + 120,
  size: 2.2 + (i % 4) * 1.15,
  speedX: (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 4),
  speedY: -(16 + (i % 6) * 5.5),
  phase: i * 0.73,
  isGold: i % 3 !== 2,
  isForeground: i >= 16,
}));

/**
 * Subtle moving archival depth plane (opacity 0.08-0.14):
 * aged parchment notebook grid, faint manuscript/book-page textures, and drifting dust motes.
 */
const ArchivalDepthLayer: React.FC<{
  driftX: number;
  driftY: number;
  slowScale: number;
}> = ({ driftX, driftY, slowScale }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const sec = frame / Math.max(1, fps);
  const panX = Math.sin(sec * 0.38) * 18 + driftX * 0.55;
  const panY = -sec * 12 + driftY * 0.55;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: "none",
        overflow: "hidden",
        transform: `translate3d(${(panX * 0.4).toFixed(1)}px, ${(Math.cos(sec * 0.31) * 14).toFixed(1)}px, 0px) scale(${slowScale.toFixed(4)})`,
      }}
    >
      {/* Subtle dark architectural drafting grid & obsidian manuscript lines */}
      <div
        style={{
          position: "absolute",
          inset: -120,
          opacity: 0.085,
          transform: `translate3d(${(panX * 0.35).toFixed(1)}px, ${(panY * 0.25).toFixed(1)}px, 0px) rotate(-1.6deg)`,
          backgroundImage: [
            "repeating-linear-gradient(0deg, rgba(243,239,230,0.38) 0px, rgba(243,239,230,0.38) 1px, transparent 1px, transparent 42px)",
            "repeating-linear-gradient(90deg, rgba(212,175,55,0.22) 0px, rgba(212,175,55,0.22) 1px, transparent 1px, transparent 84px)",
            "linear-gradient(90deg, transparent 178px, rgba(220,38,38,0.55) 178px, rgba(220,38,38,0.55) 180px, transparent 180px, transparent 186px, rgba(220,38,38,0.38) 186px, rgba(220,38,38,0.38) 187px, transparent 187px)",
          ].join(", "),
        }}
      />

      {/* Faint archival manuscript guide texture */}
      <svg
        viewBox="0 0 1080 1920"
        preserveAspectRatio="xMidYMid slice"
        width="100%"
        height="100%"
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.095,
          transform: `translate3d(${(-panX * 0.28).toFixed(1)}px, ${(Math.sin(sec * 0.42) * 12).toFixed(1)}px, 0px)`,
        }}
      >
        <g stroke="#F3EFE6" strokeWidth="1.2" fill="none" opacity="0.5">
          <rect x="92" y="130" width="896" height="1660" strokeDasharray="10 8" />
          <line x1="540" y1="180" x2="540" y2="1740" strokeDasharray="4 10" opacity="0.45" />
          {/* Manuscript column & marginalia guide ticks */}
          {Array.from({ length: 18 }, (_, i) => {
            const y = 260 + i * 76;
            const w = 240 + ((i * 67) % 120);
            return (
              <React.Fragment key={i}>
                <line x1="150" y1={y} x2={150 + w} y2={y} opacity={i % 3 === 0 ? 0.55 : 0.3} />
                <line x1="585" y1={y + 18} x2={585 + w * 0.9} y2={y + 18} opacity={0.28} />
              </React.Fragment>
            );
          })}
          {/* Archival corner registration crosshairs */}
          <path d="M120 210 H155 M137 192 V228" stroke="#C99A2E" strokeWidth="1.6" />
          <path d="M925 1690 H960 M942 1672 V1708" stroke="#C99A2E" strokeWidth="1.6" />
        </g>
      </svg>

      {/* Deterministic lightweight background gold dust particles (CSS translate3d only) */}
      {DUST_MOTES.filter((m) => !m.isForeground).map((m) => {
        const mx = (((m.baseX / 1080) * width + sec * m.speedX + Math.sin(sec * 1.1 + m.phase) * 16) % width + width) % width;
        const my = (((m.baseY / 1920) * height + sec * m.speedY) % height + height) % height;
        const alpha = 0.16 + 0.18 * (0.5 + 0.5 * Math.sin(sec * 2.2 + m.phase));
        return (
          <div
            key={m.id}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: m.size * 2,
              height: m.size * 2,
              borderRadius: "50%",
              transform: `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0px)`,
              background: m.isGold
                ? `radial-gradient(circle, rgba(212,175,55,${(alpha * 1.45).toFixed(2)}) 0%, rgba(212,175,55,0) 70%)`
                : `radial-gradient(circle, rgba(243,239,230,${alpha.toFixed(2)}) 0%, rgba(243,239,230,0) 70%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const ForegroundGoldMotes: React.FC<{
  driftX: number;
  driftY: number;
}> = ({ driftX, driftY }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const sec = frame / Math.max(1, fps);

  return (
    <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>
      {DUST_MOTES.filter((m) => m.isForeground).map((m) => {
        const mx = (((m.baseX / 1080) * width + sec * m.speedX * 1.55 + driftX * 1.35 + Math.sin(sec * 1.4 + m.phase) * 24) % width + width) % width;
        const my = (((m.baseY / 1920) * height + sec * m.speedY * 1.45 + driftY * 1.35) % height + height) % height;
        const alpha = 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(sec * 2.6 + m.phase));
        return (
          <div
            key={m.id}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: m.size * 2.5,
              height: m.size * 2.5,
              borderRadius: "50%",
              transform: `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0px)`,
              background: `radial-gradient(circle, rgba(212,175,55,${alpha.toFixed(2)}) 0%, rgba(245,158,11,${(alpha * 0.4).toFixed(2)}) 45%, rgba(212,175,55,0) 74%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/**
 * 3-layer 3D parallax stage (perspective(1200px) with breathing rotateY ±1.6deg,
 * Back Grid/DoF -> Mid Photo/Cutout -> Front Typography + Gold Motes).
 */
export const ParallaxStage: React.FC<ParallaxStageProps> = ({
  background,
  midground,
  foreground,
  driftX = 0,
  driftY = 0,
  backgroundBlurPx = 0,
  sceneDurationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const step = getStopMotionStep(fps);
  const steppedSec = (Math.floor(frame / step) * step) / Math.max(1, fps);
  const smoothSec = frame / Math.max(1, fps);
  const spanFrames = Math.max(Math.round(fps), sceneDurationFrames ?? Math.min(durationInFrames, fps * 6));

  // Subtle slow camera drift (scale 1.0 -> 1.06 + breathing 3D tilt)
  const slowCameraDriftScale = interpolate(frame, [0, spanFrames], [1.0, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const camRotateY = Math.sin(smoothSec * 0.48) * 1.55;
  const camRotateX = Math.cos(smoothSec * 0.36) * 0.65;
  const bgParallaxX = Math.sin(smoothSec * 0.55) * 10;
  const bgParallaxY = Math.cos(smoothSec * 0.42) * 8;
  const midParallaxX = Math.cos(smoothSec * 0.65) * 12;
  const midParallaxY = Math.sin(smoothSec * 0.5) * 9;
  const microBreathX = Math.sin(steppedSec * 2.1) * 5.0;
  const microBreathY = Math.cos(steppedSec * 1.65) * 5.0;

  return (
    <AbsoluteFill style={{ overflow: "hidden", perspective: "1200px" }}>
      <AbsoluteFill
        style={{
          transformStyle: "preserve-3d",
          transform: `rotateY(${camRotateY.toFixed(3)}deg) rotateX(${camRotateX.toFixed(3)}deg)`,
        }}
      >
        {background ? (
          <AbsoluteFill
            style={{
              transform: `translate3d(${(driftX * 0.35 + bgParallaxX).toFixed(1)}px, ${(driftY * 0.35 + bgParallaxY).toFixed(1)}px, -28px) scale(${(slowCameraDriftScale * 1.03).toFixed(4)})`,
              // Fast lighting attenuation replaces CPU-heavy full-screen CSS blur() while preserving lifted luminance
              filter: backgroundBlurPx > 0 ? "brightness(0.84) contrast(1.06)" : undefined,
              opacity: backgroundBlurPx > 0 ? 0.78 : 0.85,
            }}
          >
            {background}
          </AbsoluteFill>
        ) : null}

        <ArchivalDepthLayer
          driftX={driftX}
          driftY={driftY}
          slowScale={slowCameraDriftScale}
        />

        {midground ? (
          <AbsoluteFill
            style={{
              transform: `translate3d(${(driftX * 0.78 + midParallaxX).toFixed(1)}px, ${(driftY * 0.78 + midParallaxY).toFixed(1)}px, 0px) scale(${(1 + (slowCameraDriftScale - 1) * 0.42).toFixed(4)})`,
            }}
          >
            {midground}
          </AbsoluteFill>
        ) : null}

        <AbsoluteFill
          style={{
            transform: `translate3d(${(driftX * 1.18 - microBreathX * 0.45).toFixed(1)}px, ${(driftY * 1.18 - microBreathY * 0.45).toFixed(1)}px, 16px)`,
          }}
        >
          {foreground}
        </AbsoluteFill>

        <ForegroundGoldMotes driftX={driftX} driftY={driftY} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
