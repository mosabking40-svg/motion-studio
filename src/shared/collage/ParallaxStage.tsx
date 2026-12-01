import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";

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

const DUST_MOTES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  baseX: ((i * 197 + 83) % 980) + 50,
  baseY: ((i * 313 + 127) % 1680) + 120,
  size: 2.5 + (i % 4) * 1.1,
  speedX: (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 4),
  speedY: -(18 + (i % 6) * 6),
  phase: i * 0.73,
  isGold: i % 3 === 0,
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
        scale: `${slowScale.toFixed(4)}`,
        translate: `${(panX * 0.4).toFixed(1)}px ${(Math.cos(sec * 0.31) * 14).toFixed(1)}px`,
      }}
    >
      {/* Aged parchment notebook ruled sheet & double margin line */}
      <div
        style={{
          position: "absolute",
          inset: -120,
          opacity: 0.11,
          rotate: "-1.6deg",
          translate: `${(panX * 0.35).toFixed(1)}px ${(panY * 0.25).toFixed(1)}px`,
          backgroundImage: [
            "repeating-linear-gradient(0deg, rgba(243,239,230,0.42) 0px, rgba(243,239,230,0.42) 1px, transparent 1px, transparent 42px)",
            "repeating-linear-gradient(90deg, rgba(201,154,46,0.22) 0px, rgba(201,154,46,0.22) 1px, transparent 1px, transparent 84px)",
            "linear-gradient(90deg, transparent 178px, rgba(185,28,28,0.65) 178px, rgba(185,28,28,0.65) 180px, transparent 180px, transparent 186px, rgba(185,28,28,0.45) 186px, rgba(185,28,28,0.45) 187px, transparent 187px)",
          ].join(", "),
        }}
      />

      {/* Faint archival book-page / manuscript column texture */}
      <svg
        viewBox="0 0 1080 1920"
        preserveAspectRatio="xMidYMid slice"
        width="100%"
        height="100%"
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.12,
          translate: `${(-panX * 0.28).toFixed(1)}px ${(Math.sin(sec * 0.42) * 12).toFixed(1)}px`,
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

      {/* Drifting light-catching dust motes */}
      {DUST_MOTES.map((m) => {
        const mx = (((m.baseX / 1080) * width + sec * m.speedX + Math.sin(sec * 1.1 + m.phase) * 16) % width + width) % width;
        const my = (((m.baseY / 1920) * height + sec * m.speedY) % height + height) % height;
        const alpha = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(sec * 2.2 + m.phase));
        return (
          <div
            key={m.id}
            style={{
              position: "absolute",
              left: mx,
              top: my,
              width: m.size * 2,
              height: m.size * 2,
              borderRadius: "50%",
              background: m.isGold
                ? `radial-gradient(circle, rgba(201,154,46,${(alpha * 1.4).toFixed(2)}) 0%, rgba(201,154,46,0) 70%)`
                : `radial-gradient(circle, rgba(243,239,230,${alpha.toFixed(2)}) 0%, rgba(243,239,230,0) 70%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/**
 * 3-layer 3D parallax stage (Background DoF + Archival Depth -> Midground Desk -> Foreground Cutouts).
 */
export const ParallaxStage: React.FC<ParallaxStageProps> = ({
  background,
  midground,
  foreground,
  driftX = 0,
  driftY = 0,
  backgroundBlurPx = 3.5,
  sceneDurationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedSec = (Math.floor(frame / step) * step) / Math.max(1, fps);
  const smoothSec = frame / Math.max(1, fps);
  const spanFrames = Math.max(30, sceneDurationFrames ?? Math.min(durationInFrames, fps * 6));

  // Subtle slow camera drift (scale 1.0 -> 1.07 + gentle pan)
  const slowCameraDriftScale = interpolate(frame, [0, spanFrames], [1.0, 1.07], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const bgParallaxX = Math.sin(smoothSec * 0.55) * 10;
  const bgParallaxY = Math.cos(smoothSec * 0.42) * 8;
  const midParallaxX = Math.cos(smoothSec * 0.65) * 11;
  const midParallaxY = Math.sin(smoothSec * 0.5) * 8;
  const microBreathX = Math.sin(steppedSec * 2.1) * 5.0;
  const microBreathY = Math.cos(steppedSec * 1.65) * 5.0;

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {background ? (
        <AbsoluteFill
          style={{
            translate: `${(driftX * 0.35 + bgParallaxX).toFixed(1)}px ${(driftY * 0.35 + bgParallaxY).toFixed(1)}px`,
            scale: `${(slowCameraDriftScale * 1.02).toFixed(4)}`,
            filter: backgroundBlurPx > 0 ? `blur(${backgroundBlurPx}px)` : undefined,
            opacity: 0.85,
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
            translate: `${(driftX * 0.75 + midParallaxX).toFixed(1)}px ${(driftY * 0.75 + midParallaxY).toFixed(1)}px`,
            scale: `${(1 + (slowCameraDriftScale - 1) * 0.38).toFixed(4)}`,
          }}
        >
          {midground}
        </AbsoluteFill>
      ) : null}

      <AbsoluteFill
        style={{
          translate: `${(driftX * 1.1 - microBreathX * 0.42).toFixed(1)}px ${(driftY * 1.1 - microBreathY * 0.42).toFixed(1)}px`,
        }}
      >
        {foreground}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
