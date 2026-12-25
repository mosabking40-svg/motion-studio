import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLLAGE_PALETTE, type CollageTransitionKind } from "./palette";

/**
 * Crisp 6–8 frame transition window (6 frames @ 30fps, 8 frames @ 60fps).
 */
export const getCollageTransitionFrames = (fps: number): number =>
  fps >= 50 ? 8 : 6;

export interface CameraChoreographyProps {
  beatIndex: number;
  transitionKind: CollageTransitionKind;
  durationFrames: number;
  accent?: "gold" | "crimson";
  /** Optional subtle impact micro-shake offset frame relative to beat start */
  shakeFrame?: number | null;
  children: React.ReactNode;
}

/**
 * Infinite-Canvas Camera Choreography:
 * - Crisp 6–8 frame `whip_pan`, `zoom_punch`, or `zoom_out_grid` cut between beats
 * - Continuous subtle camera drift so zero static frozen frames ever exist
 * - ZERO live CSS `filter: blur()` overhead (fast CPU-safe GPU/software compositing)
 */
export const CameraChoreography: React.FC<CameraChoreographyProps> = ({
  beatIndex,
  transitionKind,
  durationFrames,
  accent = "gold",
  shakeFrame = null,
  children,
}) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const transFrames = getCollageTransitionFrames(safeFps);
  const t = localFrame / safeFps;

  // Continuous living documentary drift throughout the entire beat
  const progress = interpolate(localFrame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const driftScale = 1.0 + progress * 0.045;
  const driftX = Math.sin(t * 0.9 + beatIndex * 1.4) * 7;
  const driftY = Math.cos(t * 0.72 + beatIndex * 0.9) * 5;
  const driftRot = Math.sin(t * 0.45 + beatIndex) * 0.35;

  // Optional brief impact micro-shake (e.g. synced to stamp slam)
  let shakeX = 0;
  let shakeY = 0;
  if (typeof shakeFrame === "number" && localFrame >= shakeFrame && localFrame < shakeFrame + Math.round(0.28 * safeFps)) {
    const dt = localFrame - shakeFrame;
    const decay = Math.exp(-dt * 0.42);
    shakeX = Math.sin(dt * 3.1) * 9 * decay;
    shakeY = Math.cos(dt * 2.6) * 6 * decay;
  }

  let transX = 0;
  let transY = 0;
  let transScale = 1;
  let showGridPullback = false;
  let streakOpacity = 0;

  if (beatIndex === 0 && localFrame < Math.max(8, transFrames)) {
    // 3-Second Power Hook Rule: instant elastic zoom_punch slam (frames 0..8), ZERO dark fade-in
    const hookSp = spring({
      frame: localFrame,
      fps: safeFps,
      durationInFrames: Math.max(8, transFrames + 2),
      config: { damping: 12, stiffness: 300, mass: 0.6 },
    });
    transScale = 1.22 - Math.min(1.04, hookSp) * 0.22;
    streakOpacity = interpolate(localFrame, [0, 3, 8], [0.34, 0.18, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
  } else if (beatIndex > 0 && localFrame < transFrames) {
    const rawT = interpolate(localFrame, [0, transFrames], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const sp = spring({
      frame: localFrame,
      fps: safeFps,
      durationInFrames: transFrames,
      config: { damping: 16, stiffness: 260, mass: 0.65 },
    });
    const ease = Math.max(0, Math.min(1.08, sp));
    const inv = Math.max(0, 1 - ease);

    if (transitionKind === "whip_pan") {
      const horiz = beatIndex % 2 === 1;
      const sign = beatIndex % 4 === 1 ? 1 : -1;
      transX = horiz ? inv * 240 * sign : 0;
      transY = !horiz ? inv * 165 * sign : 0;
      transScale = 1.04 - Math.min(1, ease) * 0.04;
      streakOpacity = interpolate(rawT, [0, 0.35, 1], [0.36, 0.22, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    } else if (transitionKind === "zoom_punch") {
      transScale = 0.84 + ease * 0.16;
      streakOpacity = interpolate(rawT, [0, 0.4, 1], [0.28, 0.16, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    } else {
      // zoom_out_grid
      transScale = 1.24 - Math.min(1, ease) * 0.24;
      showGridPullback = true;
      streakOpacity = interpolate(rawT, [0, 0.45, 1], [0.38, 0.18, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    }
  }

  const accentHex = accent === "crimson" ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;

  return (
    <AbsoluteFill
      data-component="CameraChoreography"
      data-transition={transitionKind}
      style={{ overflow: "hidden" }}
    >
      <AbsoluteFill
        style={{
          transform: `translate3d(${(driftX + transX + shakeX).toFixed(1)}px, ${(driftY + transY + shakeY).toFixed(1)}px, 0px) scale(${(driftScale * transScale).toFixed(4)}) rotate(${driftRot.toFixed(2)}deg)`,
          transformOrigin: "50% 48%",
          willChange: "transform",
        }}
      >
        {children}
      </AbsoluteFill>

      {/* Brief 2x2 archival grid flash for `zoom_out_grid` transitions */}
      {showGridPullback ? (
        <AbsoluteFill
          aria-hidden
          style={{
            pointerEvents: "none",
            opacity: streakOpacity,
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gridTemplateRows: "1fr 1fr",
            gap: 12,
            padding: 16,
          }}
        >
          {[0, 1, 2, 3].map((cell) => (
            <div
              key={cell}
              style={{
                border: `1.5px solid ${accentHex}`,
                borderRadius: 6,
                backgroundColor: "rgba(14, 16, 20, 0.18)",
              }}
            />
          ))}
        </AbsoluteFill>
      ) : null}

      {/* Brief directional light streak for `whip_pan` / `zoom_punch` */}
      {!showGridPullback && streakOpacity > 0.01 ? (
        <AbsoluteFill
          aria-hidden
          style={{
            pointerEvents: "none",
            opacity: streakOpacity,
            background:
              transitionKind === "zoom_punch"
                ? `radial-gradient(circle at 50% 48%, transparent 38%, ${accentHex}44 100%)`
                : `linear-gradient(90deg, transparent 0%, ${accentHex}38 50%, transparent 100%)`,
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
