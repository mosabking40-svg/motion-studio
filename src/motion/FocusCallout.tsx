import React from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  clampFocal,
  isEnglishStyleMetadata,
  isStopWordOrFragment,
  renderMotionBidiText,
  sanitizeSemanticLabel,
} from "./palette";

export interface FocusCalloutProps {
  /** Crisp Arabic annotation badge label */
  label: string;
  /** Optional supporting explanation line */
  note?: string;
  /** Target point inside the media frame (0..100 coordinates) */
  targetCoords?: { x: number; y: number };
  /** Ring & arrow accent color */
  ringTone?: "gold" | "red";
  /** Local trigger frame when target ring locks & badge appears */
  triggerFrame?: number;
}

/**
 * Motion Primitive #8: `FocusCallout`
 * Renders directly over a full-bleed archival photo or moving B-roll video (LivingCanvas):
 * draws a glowing gold/red target ring + animated SVG leader arrow + crisp Arabic annotation badge.
 * (Pair with CameraRig `panMode="focus_zoom"` + `focusTarget={targetCoords}` for smooth zoom-in.)
 */
export const FocusCallout: React.FC<FocusCalloutProps> = ({
  label,
  note,
  targetCoords,
  ringTone = "gold",
  triggerFrame = 10,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const safeLabel = sanitizeSemanticLabel(label, "نقطة التحوّل", 5);
  const safeNote =
    note && !isEnglishStyleMetadata(note) && !isStopWordOrFragment(note)
      ? sanitizeSemanticLabel(note, "", 7)
      : "";

  const target = clampFocal(targetCoords ?? { x: 52, y: 42 });
  const tx = (target.x / 100) * width;
  const ty = (target.y / 100) * height;

  // Position badge on opposite side of frame so it never occludes the focal ring
  const placeBadgeLeft = target.x > 52;
  const placeBadgeAbove = target.y > 54;
  const bx = placeBadgeLeft
    ? Math.max(isLandscape ? 260 : 250, tx - (isLandscape ? 320 : 210))
    : Math.min(width - (isLandscape ? 260 : 250), tx + (isLandscape ? 320 : 210));
  const by = placeBadgeAbove
    ? Math.max(isLandscape ? 160 : 240, ty - (isLandscape ? 150 : 200))
    : Math.min(height - (isLandscape ? 240 : 420), ty + (isLandscape ? 150 : 200));

  const ringSp = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps: safeFps,
    config: { damping: 13, stiffness: 195, mass: 0.72 },
  });
  const arrowDraw = interpolate(
    frame,
    [triggerFrame + 6, triggerFrame + Math.round(0.5 * safeFps)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const badgeSp = spring({
    frame: Math.max(0, frame - (triggerFrame + 10)),
    fps: safeFps,
    config: { damping: 15, stiffness: 180, mass: 0.78 },
  });

  const pulse = 1 + Math.sin(((frame - triggerFrame) / safeFps) * 3.8) * 0.08;
  const accent = ringTone === "red" ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight;
  const ringRadius = isLandscape ? 72 : 84;

  // Curved leader path from badge anchor toward target ring perimeter
  const angle = Math.atan2(by - ty, bx - tx);
  const startX = tx + Math.cos(angle) * (ringRadius + 10);
  const startY = ty + Math.sin(angle) * (ringRadius + 10);
  const ctrlX = (startX + bx) / 2;
  const ctrlY = startY + (placeBadgeAbove ? -36 : 36);
  const leaderD = `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;

  return (
    <AbsoluteFill
      data-component="FocusCallout"
      data-target-x={target.x}
      data-target-y={target.y}
      style={{ pointerEvents: "none", overflow: "visible" }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          overflow: "visible",
        }}
      >
        {/* Subtle Dark Spotlight Vignette Ring centered on target */}
        <circle
          cx={tx}
          cy={ty}
          r={ringRadius * 1.38 * pulse}
          fill="none"
          stroke={accent}
          strokeWidth={1.6}
          opacity={(0.32 * ringSp).toFixed(3)}
        />

        {/* Soft layered halo + crisp target circle (replaces CPU feGaussianBlur) */}
        <circle
          cx={tx}
          cy={ty}
          r={ringRadius}
          pathLength={1}
          fill="none"
          stroke={accent}
          strokeWidth={12}
          strokeOpacity={0.2}
          strokeDasharray={ringSp >= 0.995 ? undefined : "1 1"}
          strokeDashoffset={ringSp >= 0.995 ? undefined : 1 - Math.min(1, ringSp)}
        />
        <circle
          cx={tx}
          cy={ty}
          r={ringRadius}
          pathLength={1}
          fill="none"
          stroke={accent}
          strokeWidth={4}
          strokeDasharray={ringSp >= 0.995 ? undefined : "1 1"}
          strokeDashoffset={ringSp >= 0.995 ? undefined : 1 - Math.min(1, ringSp)}
        />

        {/* Center Reticle Dot + Crosshairs */}
        <g opacity={ringSp}>
          <circle cx={tx} cy={ty} r={6} fill={accent} />
          <line x1={tx - ringRadius - 14} y1={ty} x2={tx - ringRadius + 10} y2={ty} stroke={accent} strokeWidth={2.5} />
          <line x1={tx + ringRadius - 10} y1={ty} x2={tx + ringRadius + 14} y2={ty} stroke={accent} strokeWidth={2.5} />
          <line x1={tx} y1={ty - ringRadius - 14} x2={tx} y2={ty - ringRadius + 10} stroke={accent} strokeWidth={2.5} />
          <line x1={tx} y1={ty + ringRadius - 10} x2={tx} y2={ty + ringRadius + 14} stroke={accent} strokeWidth={2.5} />
        </g>

        {/* Animated Curved Leader Arrow */}
        <path
          d={leaderD}
          pathLength={1}
          fill="none"
          stroke={accent}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={arrowDraw >= 0.995 ? undefined : "1 1"}
          strokeDashoffset={arrowDraw >= 0.995 ? undefined : 1 - arrowDraw}
        />
        {arrowDraw > 0.15 ? <circle cx={startX} cy={startY} r={5} fill={accent} /> : null}
      </svg>

      {/* Crisp Arabic Annotation Badge */}
      <div
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          left: bx,
          top: by,
          transform: `translate(-50%, -50%) scale(${(0.86 + badgeSp * 0.14).toFixed(4)})`,
          opacity: Math.min(1, badgeSp * 1.3),
          maxWidth: isLandscape ? 380 : 400,
          padding: "14px 24px",
          borderRadius: 12,
          backgroundColor: "rgba(18, 20, 23, 0.92)",
          border: `1.5px solid ${accent}`,
          borderRight: `5px solid ${accent}`,
          boxShadow: "0 20px 44px rgba(10, 11, 13, 0.85)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          overflow: "visible",
        }}
      >
        <span
          style={{
            ...ARABIC_SAFE_TEXT_STYLE,
            fontFamily: ATHAR_MOTION_FONTS.display,
            fontSize: isLandscape ? 28 : 30,
            fontWeight: 800,
            color: accent,
            lineHeight: 1.25,
          }}
        >
          {renderMotionBidiText(safeLabel)}
        </span>
        {safeNote ? (
          <span
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.body,
              fontSize: isLandscape ? 19 : 22,
              fontWeight: 600,
              color: ATHAR_MOTION_PALETTE.ivory,
              lineHeight: 1.4,
            }}
          >
            {renderMotionBidiText(safeNote)}
          </span>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
