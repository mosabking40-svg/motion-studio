import React from "react";
import {
  AbsoluteFill,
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
  isEnglishStyleMetadata,
  isStopWordOrFragment,
  renderMotionBidiText,
  sanitizeSemanticLabel,
  stripPolaritySymbols,
  type MotionScaleSide,
} from "./palette";

export interface AnimatedScaleProps {
  leftSide: MotionScaleSide;
  rightSide: MotionScaleSide;
  year?: string | number;
  note?: string;
  triggerFrame?: number;
  clipSafe?: boolean;
}

const TokenGlyph: React.FC<{ icon?: string; color: string; size?: number }> = ({
  icon = "coin",
  color,
  size = 54,
}) => {
  const key = (icon || "coin").toLowerCase();
  if (key.includes("house") || key.includes("home") || key.includes("منزل") || key.includes("بيت")) {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none">
        <path d="M10 30 L32 12 L54 30" stroke={color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M18 28 V52 H46 V28" stroke={color} strokeWidth={4} strokeLinejoin="round" fill="rgba(201,168,106,0.12)" />
        <rect x="27" y="38" width="10" height="14" stroke={color} strokeWidth={3} />
      </svg>
    );
  }
  if (key.includes("tulip") || key.includes("bulb") || key.includes("بصلة") || key.includes("توليب")) {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none">
        <path
          d="M32 54 V32 M32 42 C22 42 16 34 18 26 C24 28 28 33 32 42 Z M32 42 C42 42 48 34 46 26 C40 28 36 33 32 42 Z"
          stroke={ATHAR_MOTION_PALETTE.emerald}
          strokeWidth={3.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20 24 C20 14 26 10 32 10 C38 10 44 14 44 24 C44 31 38 35 32 35 C26 35 20 31 20 24 Z"
          fill="rgba(224,79,51,0.22)"
          stroke={color}
          strokeWidth={3.6}
        />
        <path d="M32 10 V24 M25 14 L32 22 L39 14" stroke={color} strokeWidth={2.5} strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <circle cx={32} cy={32} r={20} stroke={color} strokeWidth={3.8} fill="rgba(201,168,106,0.14)" />
      <circle cx={32} cy={32} r={12} stroke={color} strokeWidth={2} strokeDasharray="4 4" />
    </svg>
  );
};

const inferIconFromLabel = (side: MotionScaleSide, fallback: string): string => {
  if (side.icon) return side.icon;
  const lbl = `${side.label} ${side.subtitle || ""}`;
  if (/منزل|بيت|قصر|house|home/i.test(lbl)) return "house";
  if (/بصلة|توليب|زهرة|tulip|bulb/i.test(lbl)) return "tulip";
  return fallback;
};

/**
 * Motion Primitive #3: `AnimatedScale`
 * Clean geometric two-pan balance beam that physically tilts with realistic spring bounce
 * as visual tokens/labels drop onto each pan (e.g., house icon vs tulip bulb with `1634` counter).
 */
export const AnimatedScale: React.FC<AnimatedScaleProps> = ({
  leftSide,
  rightSide,
  year,
  note,
  triggerFrame = 12,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const leftLabel = sanitizeSemanticLabel(
    stripPolaritySymbols(cleanArabicMotionText(leftSide.label)),
    "القيمة الحقيقية",
    4,
  );
  const rightLabel = sanitizeSemanticLabel(
    stripPolaritySymbols(cleanArabicMotionText(rightSide.label)),
    "السعر الوهمي",
    4,
  );
  const safeNote =
    note && !isEnglishStyleMetadata(note) && !isStopWordOrFragment(note)
      ? cleanArabicMotionText(note)
      : "";
  const safeYear =
    year !== undefined && String(year).trim() && !isEnglishStyleMetadata(String(year))
      ? String(year).trim()
      : "";

  const leftWeight = Math.max(0, Number(leftSide.weight ?? leftSide.value ?? 50));
  const rightWeight = Math.max(0, Number(rightSide.weight ?? rightSide.value ?? 50));
  const totalW = Math.max(1, leftWeight + rightWeight);
  // Negative tilt lowers left pan; positive tilt lowers right pan
  const targetTiltDeg = ((rightWeight - leftWeight) / totalW) * 16;

  // Token drop impacts stagger on triggerFrame
  const dropLeftSp = spring({
    frame: Math.max(0, frame - Math.max(0, triggerFrame - 8)),
    fps: safeFps,
    config: { damping: 12, stiffness: 210, mass: 0.72 },
  });
  const dropRightSp = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps: safeFps,
    config: { damping: 11, stiffness: 220, mass: 0.7 },
  });

  // Realistic spring bounce on balance beam when second weight lands
  const beamSpring = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps: safeFps,
    config: { damping: 9, stiffness: 120, mass: 1.05 },
  });
  const subtleBreathingTilt = Math.sin((frame / safeFps) * 1.15) * 0.65;
  const beamAngleDeg = targetTiltDeg * beamSpring + subtleBreathingTilt;

  const svgW = isLandscape ? (clipSafe ? 920 : 1180) : 920;
  const svgH = isLandscape ? 500 : 600;
  const pivotX = svgW / 2;
  const pivotY = isLandscape ? 185 : 225;
  const armHalf = isLandscape ? (clipSafe ? 280 : 350) : 290;
  const rad = (beamAngleDeg * Math.PI) / 180;

  const leftHookX = pivotX - Math.cos(rad) * armHalf;
  const leftHookY = pivotY - Math.sin(rad) * armHalf;
  const rightHookX = pivotX + Math.cos(rad) * armHalf;
  const rightHookY = pivotY + Math.sin(rad) * armHalf;
  const chainLen = isLandscape ? 150 : 175;
  const panW = isLandscape ? 230 : 250;

  const leftColor =
    leftSide.polarity === "positive"
      ? ATHAR_MOTION_PALETTE.emerald
      : leftSide.polarity === "negative"
        ? ATHAR_MOTION_PALETTE.red
        : ATHAR_MOTION_PALETTE.gold;
  const rightColor =
    rightSide.polarity === "positive"
      ? ATHAR_MOTION_PALETTE.emerald
      : rightSide.polarity === "negative"
        ? ATHAR_MOTION_PALETTE.red
        : ATHAR_MOTION_PALETTE.goldLight;

  const dropOffsetLeft = interpolate(dropLeftSp, [0, 1], [-120, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const dropOffsetRight = interpolate(dropRightSp, [0, 1], [-135, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1320 : 960;

  return (
    <AbsoluteFill
      data-component="AnimatedScale"
      data-tilt-deg={beamAngleDeg.toFixed(2)}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 56 : 44,
        paddingTop: isLandscape ? 72 : 165,
        paddingBottom: isLandscape ? 128 : 295,
      }}
    >
      <div
        dir="rtl"
        lang="ar"
        style={{
          width: "100%",
          maxWidth: maxContainerW,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
        }}
      >
        {/* Optional Year Counter Badge */}
        {safeYear ? (
          <div
            style={{
              padding: "6px 26px",
              borderRadius: 999,
              border: `1.5px solid ${ATHAR_MOTION_PALETTE.goldBorder}`,
              backgroundColor: "rgba(18, 20, 23, 0.86)",
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            <BidiIsolate
              style={{
                fontFamily: ATHAR_MOTION_FONTS.display,
                fontSize: isLandscape ? 34 : 38,
                fontWeight: 900,
                color: ATHAR_MOTION_PALETTE.goldLight,
              }}
            >
              {safeYear}
            </BidiIsolate>
          </div>
        ) : null}

        {/* Geometric Architectural Two-Pan Balance SVG */}
        <svg viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
          {/* Base Pedestal */}
          <path
            d={`M ${pivotX - 110} ${svgH - 42} L ${pivotX + 110} ${svgH - 42} L ${pivotX + 76} ${svgH - 64} L ${pivotX - 76} ${svgH - 64} Z`}
            fill={ATHAR_MOTION_PALETTE.charcoal}
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={2.5}
          />
          {/* Central Pillar */}
          <line
            x1={pivotX}
            y1={svgH - 64}
            x2={pivotX}
            y2={pivotY - 22}
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={7}
            strokeLinecap="round"
          />

          {/* Tilting Crossbar Beam */}
          <line
            x1={leftHookX}
            y1={leftHookY}
            x2={rightHookX}
            y2={rightHookY}
            stroke={ATHAR_MOTION_PALETTE.goldLight}
            strokeWidth={7.5}
            strokeLinecap="round"
          />

          {/* Pivot Jewel */}
          <circle
            cx={pivotX}
            cy={pivotY}
            r={16}
            fill={ATHAR_MOTION_PALETTE.obsidian}
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={4}
          />
          <circle cx={pivotX} cy={pivotY} r={5} fill={ATHAR_MOTION_PALETTE.red} />

          {/* Left Pan Chains & Dish */}
          <g>
            <line x1={leftHookX} y1={leftHookY} x2={leftHookX - panW * 0.42} y2={leftHookY + chainLen} stroke="rgba(201,168,106,0.65)" strokeWidth={2.2} />
            <line x1={leftHookX} y1={leftHookY} x2={leftHookX + panW * 0.42} y2={leftHookY + chainLen} stroke="rgba(201,168,106,0.65)" strokeWidth={2.2} />
            <circle cx={leftHookX} cy={leftHookY} r={7} fill={leftColor} />
            <path
              d={`M ${leftHookX - panW * 0.48} ${leftHookY + chainLen} Q ${leftHookX} ${leftHookY + chainLen + 36} ${leftHookX + panW * 0.48} ${leftHookY + chainLen} Z`}
              fill="rgba(18, 20, 23, 0.9)"
              stroke={leftColor}
              strokeWidth={3.2}
            />
            {/* Dropping Token inside Left Pan */}
            <g
              transform={`translate(${(leftHookX - 30).toFixed(1)}, ${(leftHookY + chainLen - 64 + dropOffsetLeft).toFixed(1)})`}
              opacity={Math.min(1, dropLeftSp * 1.3)}
            >
              <foreignObject width={60} height={60}>
                <TokenGlyph icon={inferIconFromLabel(leftSide, "house")} color={leftColor} size={56} />
              </foreignObject>
            </g>
            <foreignObject x={leftHookX - 150} y={leftHookY + chainLen + 36} width={300} height={68}>
              <div
                dir="rtl"
                lang="ar"
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  width: "100%",
                  textAlign: "center",
                  fontFamily: ATHAR_MOTION_FONTS.display,
                  fontSize: isLandscape ? 25 : 27,
                  fontWeight: 800,
                  lineHeight: 1.25,
                  color: ATHAR_MOTION_PALETTE.ivory,
                  wordBreak: "normal",
                }}
              >
                {renderMotionBidiText(leftLabel)}
              </div>
            </foreignObject>
          </g>

          {/* Right Pan Chains & Dish */}
          <g>
            <line x1={rightHookX} y1={rightHookY} x2={rightHookX - panW * 0.42} y2={rightHookY + chainLen} stroke="rgba(201,168,106,0.65)" strokeWidth={2.2} />
            <line x1={rightHookX} y1={rightHookY} x2={rightHookX + panW * 0.42} y2={rightHookY + chainLen} stroke="rgba(201,168,106,0.65)" strokeWidth={2.2} />
            <circle cx={rightHookX} cy={rightHookY} r={7} fill={rightColor} />
            <path
              d={`M ${rightHookX - panW * 0.48} ${rightHookY + chainLen} Q ${rightHookX} ${rightHookY + chainLen + 36} ${rightHookX + panW * 0.48} ${rightHookY + chainLen} Z`}
              fill="rgba(18, 20, 23, 0.9)"
              stroke={rightColor}
              strokeWidth={3.2}
            />
            {/* Dropping Token inside Right Pan */}
            <g
              transform={`translate(${(rightHookX - 30).toFixed(1)}, ${(rightHookY + chainLen - 64 + dropOffsetRight).toFixed(1)})`}
              opacity={Math.min(1, dropRightSp * 1.3)}
            >
              <foreignObject width={60} height={60}>
                <TokenGlyph icon={inferIconFromLabel(rightSide, "tulip")} color={rightColor} size={56} />
              </foreignObject>
            </g>
            <foreignObject x={rightHookX - 150} y={rightHookY + chainLen + 36} width={300} height={68}>
              <div
                dir="rtl"
                lang="ar"
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  width: "100%",
                  textAlign: "center",
                  fontFamily: ATHAR_MOTION_FONTS.display,
                  fontSize: isLandscape ? 25 : 27,
                  fontWeight: 800,
                  lineHeight: 1.25,
                  color: ATHAR_MOTION_PALETTE.ivory,
                  wordBreak: "normal",
                }}
              >
                {renderMotionBidiText(rightLabel)}
              </div>
            </foreignObject>
          </g>
        </svg>

        {safeNote ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.body,
              fontSize: isLandscape ? 24 : 26,
              fontWeight: 700,
              color: ATHAR_MOTION_PALETTE.goldLight,
              textAlign: "center",
            }}
          >
            {renderMotionBidiText(safeNote)}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
