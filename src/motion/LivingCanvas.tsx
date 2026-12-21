import React, { useMemo } from "react";
import {
  AbsoluteFill,
  OffthreadVideo,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { PAPER_GRAIN_PNG_DATA_URI } from "../shared/collage/paperGrain";
import { SafeImg, resolvePublicStaticFile } from "../shared/collage/SafeImg";
import { ATHAR_MOTION_PALETTE, clampFocal, seededUnitMotion } from "./palette";

export interface LivingCanvasProps {
  /** Optional full-bleed archival image or classical painting */
  imageSrc?: string | null;
  /** Optional full-bleed muted B-roll video clip auto-graded to Athar dark charcoal/gold LUT */
  videoSrc?: string | null;
  /** Optional focal point (0..100) for Ken Burns pan/zoom framing */
  focalPoint?: { x: number; y: number } | null;
  /** Override mood tint ("obsidian" | "gold" | "tension") */
  mood?: "obsidian" | "gold" | "tension";
  /** Scene or canvas duration in frames for smooth continuous Ken Burns 1.0 -> 1.08 */
  durationFrames?: number;
  /** Optional dust mote density multiplier (default 1.0) */
  dustStrength?: number;
  /** Optional grid opacity multiplier (default 1.0) */
  gridStrength?: number;
  /** Optional extra dark scrim opacity (0..0.95) for vector overlays over rich media */
  scrimOpacity?: number;
  /** Seed for deterministic floating dust particles */
  seedKey?: string;
  /** Extra scale push (e.g., music_drop_sec bloom) */
  zoomBoost?: number;
  /** Warm light bloom intensity (0..1) on music drop */
  bloomIntensity?: number;
  /** Grain strength multiplier */
  grainStrength?: number;
  /** Children rendered crisply over the living canvas */
  children?: React.ReactNode;
}

interface DustMote {
  id: number;
  xPct: number;
  yPct: number;
  size: number;
  speedX: number;
  speedY: number;
  phase: number;
  baseAlpha: number;
  isGold: boolean;
}

const ATHAR_BROLL_LUT_FILTER =
  "contrast(1.08) saturate(0.54) sepia(0.20) brightness(0.84)";
const ATHAR_PAINTING_LUT_FILTER =
  "contrast(1.06) saturate(0.68) sepia(0.16) brightness(0.86)";

/**
 * Always-active Living Documentary World Canvas (ZERO dead #000000 voids).
 * - Slow drifting archival coordinate dot-grid
 * - Deterministic floating dust motes
 * - Warm directional gold/charcoal ambient light drift
 * - Subtle 35mm procedural film grain & optical corner vignette
 * - Full-bleed classical art/archival images (Ken Burns 1.0 -> 1.08 + parallax)
 * - Full-bleed muted `<OffthreadVideo>` B-roll auto-graded to Athar dark charcoal/gold LUT
 */
export const LivingCanvas: React.FC<LivingCanvasProps> = ({
  imageSrc,
  videoSrc,
  focalPoint,
  mood = "obsidian",
  durationFrames,
  dustStrength = 1,
  gridStrength = 1,
  scrimOpacity = 0.44,
  seedKey = "athar-world",
  zoomBoost = 1,
  bloomIntensity = 0,
  grainStrength = 1,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const t = frame / safeFps;
  const spanFrames = Math.max(safeFps * 2, durationFrames ?? durationInFrames);

  // Continuous living Ken Burns (1.0 -> 1.08) + gentle parallax drift
  const kbProgress = interpolate(frame, [0, spanFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kbScale = (1.0 + kbProgress * 0.08 + Math.sin(t * 0.35) * 0.008) * zoomBoost;
  const kbPanX = Math.sin(t * 0.24) * 18 + (kbProgress - 0.5) * 22;
  const kbPanY = Math.cos(t * 0.2) * 10 - kbProgress * 12;

  // Ambient directional light drift (never stops moving)
  const lightAX = 28 + Math.sin(t * 0.36) * 16;
  const lightAY = 24 + Math.cos(t * 0.28) * 12;
  const lightBX = 74 + Math.cos(t * 0.31) * 14;
  const lightBY = 76 + Math.sin(t * 0.25) * 10;
  const breathe = 0.86 + Math.sin(t * 0.9) * 0.14;

  // Archival dot-grid continuous slow drift
  const gridSpacing = width > height ? 72 : 64;
  const gridShiftX = (t * 6.5) % gridSpacing;
  const gridShiftY = (t * 4.2) % gridSpacing;

  // Subtle 35mm film grain cadence (~15fps stepped deterministic offset)
  const grainStep = Math.max(1, Math.round(safeFps / 15));
  const grainTick = Math.floor(frame / grainStep);
  const grainX = ((grainTick * 43) % 128) - 64;
  const grainY = ((grainTick * 61) % 128) - 64;
  const grainAlpha = (0.048 + Math.sin(grainTick * 1.3) * 0.012) * grainStrength;

  const dustMotes = useMemo<DustMote[]>(() => {
    const count = 26;
    return Array.from({ length: count }, (_, i) => {
      const s = `${seedKey}-mote-${i}`;
      return {
        id: i,
        xPct: seededUnitMotion(`${s}-x`) * 100,
        yPct: seededUnitMotion(`${s}-y`) * 100,
        size: 1.6 + seededUnitMotion(`${s}-sz`) * 3.4,
        speedX: (seededUnitMotion(`${s}-vx`) - 0.5) * 2.2,
        speedY: -0.9 - seededUnitMotion(`${s}-vy`) * 1.9,
        phase: seededUnitMotion(`${s}-ph`) * Math.PI * 2,
        baseAlpha: 0.18 + seededUnitMotion(`${s}-al`) * 0.36,
        isGold: seededUnitMotion(`${s}-col`) > 0.3,
      };
    });
  }, [seedKey]);

  const resolvedVideoSrc = useMemo(
    () => (videoSrc ? resolvePublicStaticFile(videoSrc) : undefined),
    [videoSrc],
  );
  const hasImage = Boolean(imageSrc && resolvePublicStaticFile(imageSrc));
  const focal = clampFocal(focalPoint);

  const effectiveScrim = Math.min(0.52, Math.max(0.18, scrimOpacity));
  const primaryGlow =
    mood === "tension"
      ? `rgba(224, 96, 62, ${(0.28 * breathe).toFixed(3)})`
      : mood === "gold"
        ? `rgba(218, 184, 118, ${(0.34 * breathe).toFixed(3)})`
        : `rgba(209, 174, 108, ${(0.28 * breathe).toFixed(3)})`;
  const secondaryGlow =
    mood === "tension"
      ? `rgba(214, 178, 112, ${(0.20 * breathe).toFixed(3)})`
      : `rgba(196, 128, 86, ${(0.18 * breathe).toFixed(3)})`;

  return (
    <AbsoluteFill
      data-component="LivingCanvas"
      data-mood={mood}
      data-scrim-opacity={effectiveScrim.toFixed(2)}
      style={{
        backgroundColor: ATHAR_MOTION_PALETTE.obsidian,
        overflow: "hidden",
      }}
    >
      {/* 1. Living Charcoal-Obsidian Ambient Studio Base (warm key-light + rim light, zero pitch-black voids) */}
      <AbsoluteFill
        style={{
          backgroundImage: [
            `radial-gradient(circle 68% at ${lightAX.toFixed(1)}% ${lightAY.toFixed(1)}%, ${primaryGlow} 0%, rgba(27, 32, 41, 0.28) 44%, transparent 78%)`,
            `radial-gradient(circle 58% at ${lightBX.toFixed(1)}% ${lightBY.toFixed(1)}%, ${secondaryGlow} 0%, rgba(18, 21, 27, 0) 74%)`,
            `radial-gradient(ellipse 90% 80% at 50% 46%, rgba(56, 60, 72, 0.54) 0%, rgba(30, 34, 44, 0.34) 56%, rgba(18, 21, 27, 0) 100%)`,
            `linear-gradient(155deg, ${ATHAR_MOTION_PALETTE.charcoal} 0%, ${ATHAR_MOTION_PALETTE.obsidian} 52%, ${ATHAR_MOTION_PALETTE.charcoalDeep} 100%)`,
          ].join(", "),
        }}
      />

      {/* 2. Optional Full-Bleed Color-Graded Archival Image OR Muted B-Roll OffthreadVideo */}
      {resolvedVideoSrc ? (
        <AbsoluteFill
          data-layer="broll-video"
          style={{
            overflow: "hidden",
            transform: `scale(${kbScale.toFixed(4)}) translate3d(${kbPanX.toFixed(1)}px, ${kbPanY.toFixed(1)}px, 0px)`,
            transformOrigin: `${focal.x}% ${focal.y}%`,
          }}
        >
          <OffthreadVideo
            src={resolvedVideoSrc}
            muted
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: `${focal.x}% ${focal.y}%`,
              filter: ATHAR_BROLL_LUT_FILTER,
            }}
          />
        </AbsoluteFill>
      ) : hasImage && imageSrc ? (
        <AbsoluteFill
          data-layer="archival-image"
          style={{
            overflow: "hidden",
            transform: `scale(${kbScale.toFixed(4)}) translate3d(${kbPanX.toFixed(1)}px, ${kbPanY.toFixed(1)}px, 0px)`,
            transformOrigin: `${focal.x}% ${focal.y}%`,
          }}
        >
          <SafeImg
            src={imageSrc}
            alt="Archival documentary artwork"
            fallback={null}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: `${focal.x}% ${focal.y}%`,
              filter: ATHAR_PAINTING_LUT_FILTER,
            }}
          />
        </AbsoluteFill>
      ) : null}

      {/* 3. Balanced Atmospheric Scrim (concentrated behind text zones; keeps art/B-roll vivid) */}
      {resolvedVideoSrc || hasImage ? (
        <AbsoluteFill
          data-layer="media-scrim"
          style={{
            pointerEvents: "none",
            backgroundImage: [
              `radial-gradient(ellipse 84% 72% at 50% 48%, rgba(18, 21, 27, ${(effectiveScrim * 0.26).toFixed(3)}) 0%, rgba(18, 21, 27, ${(effectiveScrim * 0.72).toFixed(3)}) 100%)`,
              `linear-gradient(180deg, rgba(18, 21, 27, ${(effectiveScrim * 0.78).toFixed(3)}) 0%, rgba(18, 21, 27, ${(effectiveScrim * 0.22).toFixed(3)}) 28%, rgba(18, 21, 27, ${(effectiveScrim * 0.20).toFixed(3)}) 66%, rgba(18, 21, 27, ${Math.min(0.64, effectiveScrim * 1.18).toFixed(3)}) 100%)`,
            ].join(", "),
          }}
        />
      ) : null}

      {/* 4. Slow Drifting Archival Coordinate Dot-Grid */}
      {gridStrength > 0.01 ? (
        <AbsoluteFill
          data-layer="dot-grid"
          style={{
            pointerEvents: "none",
            opacity: Math.min(1, 0.58 * gridStrength),
            backgroundImage: [
              `radial-gradient(circle, rgba(218, 186, 122, 0.42) 1.3px, transparent 1.6px)`,
              `linear-gradient(to right, rgba(243, 240, 232, 0.055) 1px, transparent 1px)`,
              `linear-gradient(to bottom, rgba(243, 240, 232, 0.055) 1px, transparent 1px)`,
            ].join(", "),
            backgroundSize: `${gridSpacing}px ${gridSpacing}px, ${gridSpacing * 3}px ${gridSpacing * 3}px, ${gridSpacing * 3}px ${gridSpacing * 3}px`,
            backgroundPosition: `${gridShiftX.toFixed(1)}px ${gridShiftY.toFixed(1)}px, ${(gridShiftX * 0.5).toFixed(1)}px ${(gridShiftY * 0.5).toFixed(1)}px, ${(gridShiftX * 0.5).toFixed(1)}px ${(gridShiftY * 0.5).toFixed(1)}px`,
          }}
        />
      ) : null}

      {/* 5. Faint Floating Archival Dust Motes (SVG overlay for crisp sub-pixel motion) */}
      {dustStrength > 0.01 ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
            opacity: Math.min(1, dustStrength),
          }}
          aria-hidden
        >
          {dustMotes.map((m) => {
            const xMod = ((m.xPct + t * m.speedX) % 100 + 100) % 100;
            const yMod = ((m.yPct + t * m.speedY) % 100 + 100) % 100;
            const swayX = Math.sin(t * 0.7 + m.phase) * 14;
            const twinkle = 0.55 + 0.45 * Math.sin(t * 1.6 + m.phase);
            const alpha = m.baseAlpha * twinkle;
            return (
              <circle
                key={m.id}
                cx={((xMod / 100) * width + swayX).toFixed(1)}
                cy={((yMod / 100) * height).toFixed(1)}
                r={m.size.toFixed(2)}
                fill={
                  m.isGold
                    ? ATHAR_MOTION_PALETTE.goldLight
                    : ATHAR_MOTION_PALETTE.ivory
                }
                opacity={alpha.toFixed(3)}
              />
            );
          })}
        </svg>
      ) : null}

      {/* 6. Warm Gold Light Bloom (triggered at music_drop_sec reveal) */}
      {bloomIntensity > 0.005 ? (
        <AbsoluteFill
          data-layer="music-drop-bloom"
          style={{
            pointerEvents: "none",
            opacity: Math.min(1, bloomIntensity),
            mixBlendMode: "screen",
            backgroundImage: `radial-gradient(ellipse 68% 58% at 50% 46%, rgba(245, 230, 196, 0.56) 0%, rgba(201, 168, 106, 0.30) 36%, rgba(224, 79, 51, 0.12) 62%, transparent 84%)`,
          }}
        />
      ) : null}

      {/* 7. Foreground Scene Content */}
      {children ? (
        <AbsoluteFill style={{ zIndex: 2 }}>{children}</AbsoluteFill>
      ) : null}

      {/* 8. Subtle 35mm Procedural Film Grain */}
      {grainStrength > 0.01 ? (
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: -80,
            pointerEvents: "none",
            zIndex: 3,
            backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
            backgroundRepeat: "repeat",
            backgroundSize: "144px 144px",
            transform: `translate3d(${grainX}px, ${grainY}px, 0px)`,
            opacity: Math.min(0.14, grainAlpha),
          }}
        />
      ) : null}

      {/* 9. Refined Optical Corner Vignette (preserves rich midtone visibility) */}
      <AbsoluteFill
        aria-hidden
        style={{
          pointerEvents: "none",
          zIndex: 4,
          backgroundImage: [
            "radial-gradient(ellipse 90% 84% at 50% 48%, rgba(18, 21, 27, 0) 58%, rgba(18, 21, 27, 0.24) 86%, rgba(18, 21, 27, 0.42) 100%)",
            "linear-gradient(180deg, rgba(18, 21, 27, 0.14) 0%, rgba(18, 21, 27, 0) 16%, rgba(18, 21, 27, 0) 82%, rgba(18, 21, 27, 0.26) 100%)",
          ].join(", "),
        }}
      />
    </AbsoluteFill>
  );
};
