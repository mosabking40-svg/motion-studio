import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { COLLAGE_PALETTE, type CollageBeatSlice } from "./palette";

export interface CutTransitionOverlayProps {
  slices: ReadonlyArray<CollageBeatSlice>;
}

/**
 * Zero-Shift Cut-Point Overlay Layer.
 *
 * NOTE: `@remotion/transitions` is not installed in `package.json`, so to avoid
 * mutating `package-lock.json` we render crisp 6-8 frame paper-flash / film-burn
 * accents right across major `whip_pan` and `zoom_punch` cut boundaries with
 * ZERO timeline shortening and ZERO audio/caption drift.
 *
 * Uses strictly transform/opacity (zero CSS blur/gradient/shadow CPU overhead).
 */
export const CutTransitionOverlay: React.FC<CutTransitionOverlayProps> = ({ slices }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const halfWin = fps >= 50 ? 4 : 3;

  let activeSlice: CollageBeatSlice | null = null;
  let dist = Infinity;
  for (let i = 1; i < slices.length; i += 1) {
    const sl = slices[i];
    if (sl.transitionKind === "cut") continue;
    const d = Math.abs(frame - sl.startFrame);
    if (d <= halfWin && d < dist) {
      dist = d;
      activeSlice = sl;
    }
  }

  if (!activeSlice) return null;

  const opacity = interpolate(dist, [0, halfWin], [0.42, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const isCrimson = activeSlice.accent === "crimson";
  const flashColor = isCrimson ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;

  return (
    <AbsoluteFill
      data-component="CutTransitionOverlay"
      data-transition-kind={activeSlice.transitionKind}
      aria-hidden
      style={{
        pointerEvents: "none",
        zIndex: 43,
        backgroundColor: activeSlice.transitionKind === "zoom_punch" ? flashColor : COLLAGE_PALETTE.paperLight,
        opacity,
      }}
    />
  );
};
