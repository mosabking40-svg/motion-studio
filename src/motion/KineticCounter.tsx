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
  BidiIsolate,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  formatMetricNumber,
  renderMotionBidiText,
} from "./palette";

export interface KineticCounterProps {
  fromValue?: number;
  toValue: number;
  unit?: string;
  label?: string;
  prefix?: string;
  suffix?: string;
  /** Optional formatted final override like `"1/1,000,000"` or `"$1.3B"` */
  displayOverride?: string;
  isYear?: boolean;
  triggerFrame?: number;
  durationFrames?: number;
  tone?: "gold" | "red" | "emerald";
  clipSafe?: boolean;
}

/**
 * Return true strictly when a counter target value is a finite non-zero number.
 * Blocks broken `0` or `NaN` counters from ever appearing on screen.
 */
export function isValidNonZeroCounterValue(value: unknown, displayOverride?: string): value is number {
  if (typeof displayOverride === "string") {
    const cleaned = displayOverride.replace(/[,٬\s%$€£¥+×xX]/g, "");
    const overrideNums = cleaned.match(/\d+(?:\.\d+)?/g);
    if (overrideNums && overrideNums.some((n) => Number.parseFloat(n) !== 0)) {
      return typeof value === "number" ? Number.isFinite(value) : true;
    }
  }
  return typeof value === "number" && Number.isFinite(value) && value !== 0;
}

/**
 * Motion Primitive #6: `KineticCounter`
 * High-impact rolling numbers & jumping years (`11,000,000`, `93%`, `1/1,000,000`)
 * with automatic comma formatting, generous SVG ring/underline bounds (NEVER clipping digits),
 * strict LTR bidi isolation, and dynamic Arabic unit labels.
 * Refuses `0` or `NaN` targets cleanly (returns `null` so stage routes to quote/highlight).
 */
export const KineticCounter: React.FC<KineticCounterProps> = ({
  fromValue = 0,
  toValue,
  unit = "",
  label,
  prefix = "",
  suffix = "",
  displayOverride,
  isYear,
  triggerFrame = 0,
  durationFrames = 120,
  tone = "gold",
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  if (!isValidNonZeroCounterValue(toValue, displayOverride)) {
    return null;
  }
  const safeFromValue = Number.isFinite(fromValue) ? fromValue : 0;

  const detectedYear =
    isYear ??
    (Math.min(safeFromValue, toValue) >= 1200 &&
      Math.max(safeFromValue, toValue) <= 2150 &&
      /سنة|عام|تاريخ|year/i.test(unit));

  const startF = Math.max(0, triggerFrame);
  const rollDur = Math.max(
    Math.round(0.65 * safeFps),
    Math.min(Math.round(1.5 * safeFps), Math.max(20, durationFrames - startF - 14)),
  );
  const rollProg = interpolate(frame, [startF, startF + rollDur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  const settleSp = spring({
    frame: Math.max(0, frame - (startF + Math.round(rollDur * 0.85))),
    fps: safeFps,
    config: { damping: 12, stiffness: 200, mass: 0.72 },
  });
  const enterSp = spring({
    frame: Math.max(0, frame - Math.max(0, startF - 4)),
    fps: safeFps,
    config: { damping: 15, stiffness: 175 },
  });

  const currentVal = safeFromValue + (toValue - safeFromValue) * rollProg;
  const formattedRaw = formatMetricNumber(currentVal, { isYear: detectedYear });

  const displayText =
    displayOverride && rollProg > 0.96
      ? displayOverride
      : displayOverride && displayOverride.includes("/")
        ? `1/${formatMetricNumber(Math.max(1, Math.round(currentVal)))}`
        : `${prefix}${formattedRaw}${suffix}`;

  const accentColor =
    tone === "red"
      ? ATHAR_MOTION_PALETTE.red
      : tone === "emerald"
        ? ATHAR_MOTION_PALETTE.emerald
        : ATHAR_MOTION_PALETTE.goldLight;
  const ringAccent =
    tone === "red"
      ? ATHAR_MOTION_PALETTE.red
      : tone === "emerald"
        ? ATHAR_MOTION_PALETTE.emerald
        : ATHAR_MOTION_PALETTE.gold;

  // Dynamic font size so long strings like `1/1,000,000` NEVER clip inside ring bounds
  const len = displayText.length;
  const fontSize = isLandscape
    ? len > 10
      ? 84
      : len > 7
        ? 106
        : 138
    : len > 10
      ? 72
      : len > 7
        ? 92
        : 122;

  const underlineDraw = interpolate(frame, [startF + 6, startF + rollDur + 6], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const ringProgress = interpolate(frame, [startF, startF + rollDur + 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1280 : 940;

  return (
    <AbsoluteFill
      data-component="KineticCounter"
      data-value={displayText}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 56 : 44,
        paddingTop: isLandscape ? 64 : 155,
        paddingBottom: isLandscape ? 120 : 285,
      }}
    >
      <div
        dir="rtl"
        lang="ar"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: maxContainerW,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 20,
          opacity: Math.max(0.15, enterSp),
          scale: `${(0.92 + enterSp * 0.08 + (rollProg >= 0.96 ? (1 - settleSp) * 0.05 : 0)).toFixed(4)}`,
        }}
      >
        {/* Optional Context Eyebrow Label */}
        {label ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.body,
              fontSize: isLandscape ? 30 : 34,
              fontWeight: 700,
              color: ATHAR_MOTION_PALETTE.ivoryMuted,
              textAlign: "center",
            }}
          >
            {renderMotionBidiText(cleanArabicMotionText(label))}
          </div>
        ) : null}

        {/* Generous SVG Elliptical Ring & Underline Frame (Zero Digit Clipping) */}
        <div
          style={{
            position: "relative",
            display: "inline-flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: isLandscape ? "42px 86px" : "36px 64px",
            minWidth: isLandscape ? 420 : 380,
            overflow: "visible",
          }}
        >
          <svg
            viewBox="0 0 600 220"
            preserveAspectRatio="none"
            style={{
              position: "absolute",
              inset: -14,
              width: "calc(100% + 28px)",
              height: "calc(100% + 28px)",
              pointerEvents: "none",
              overflow: "visible",
            }}
          >
            <ellipse
              cx={300}
              cy={110}
              rx={282}
              ry={92}
              fill="none"
              stroke="rgba(201, 168, 106, 0.14)"
              strokeWidth={2}
            />
            <ellipse
              cx={300}
              cy={110}
              rx={282}
              ry={92}
              pathLength={1}
              fill="none"
              stroke={ringAccent}
              strokeWidth={3.5}
              strokeLinecap="round"
              opacity={0.78}
              strokeDasharray={ringProgress >= 0.995 ? undefined : "1 1"}
              strokeDashoffset={ringProgress >= 0.995 ? undefined : 1 - ringProgress}
            />
          </svg>

          <BidiIsolate
            style={{
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize,
              fontWeight: 900,
              color: accentColor,
              lineHeight: 1.08,
              whiteSpace: "nowrap",
              paddingInline: 12,
              textShadow: `0 10px 44px ${ringAccent}55, 0 4px 20px rgba(10, 11, 13, 0.95)`,
            }}
          >
            {displayText}
          </BidiIsolate>

          {/* Animated Underline */}
          <svg
            viewBox="0 0 400 16"
            preserveAspectRatio="none"
            style={{
              width: "86%",
              height: 12,
              marginTop: 10,
              overflow: "visible",
            }}
          >
            <path
              d="M 8 8 Q 200 14 392 8"
              pathLength={1}
              fill="none"
              stroke={ringAccent}
              strokeWidth={4.5}
              strokeLinecap="round"
              strokeDasharray={underlineDraw >= 0.995 ? undefined : "1 1"}
              strokeDashoffset={underlineDraw >= 0.995 ? undefined : 1 - underlineDraw}
            />
          </svg>
        </div>

        {/* Unit Label */}
        {unit ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize: isLandscape ? 36 : 40,
              fontWeight: 800,
              color: ATHAR_MOTION_PALETTE.ivory,
              textAlign: "center",
            }}
          >
            {renderMotionBidiText(cleanArabicMotionText(unit))}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
