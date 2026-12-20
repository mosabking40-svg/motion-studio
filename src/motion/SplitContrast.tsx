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
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  renderMotionBidiText,
  stripPolaritySymbols,
  type MotionSplitContrastItem,
} from "./palette";

export interface SplitContrastProps {
  items: [MotionSplitContrastItem, MotionSplitContrastItem];
  title?: string;
  triggerFrame?: number;
  clipSafe?: boolean;
}

const PositiveCheckIcon: React.FC<{ color: string; progress: number; size?: number }> = ({
  color,
  progress,
  size = 42,
}) => (
  <svg width={size} height={size} viewBox="0 0 44 44" fill="none" style={{ flexShrink: 0 }}>
    <circle cx={22} cy={22} r={19} stroke={color} strokeWidth={2.8} fill="rgba(52, 199, 123, 0.14)" />
    <path
      d="M12.5 22.5 L19 29 L31.5 15.5"
      pathLength={1}
      stroke={color}
      strokeWidth={3.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={progress >= 0.995 ? undefined : "1 1"}
      strokeDashoffset={progress >= 0.995 ? undefined : 1 - progress}
    />
  </svg>
);

const NegativeCrossIcon: React.FC<{ color: string; progress: number; size?: number }> = ({
  color,
  progress,
  size = 42,
}) => (
  <svg width={size} height={size} viewBox="0 0 44 44" fill="none" style={{ flexShrink: 0 }}>
    <circle cx={22} cy={22} r={19} stroke={color} strokeWidth={2.8} fill="rgba(224, 79, 51, 0.14)" />
    <path
      d="M14.5 14.5 L29.5 29.5"
      pathLength={1}
      stroke={color}
      strokeWidth={3.8}
      strokeLinecap="round"
      strokeDasharray={progress >= 0.995 ? undefined : "1 1"}
      strokeDashoffset={progress >= 0.995 ? undefined : 1 - Math.min(1, progress * 1.4)}
    />
    <path
      d="M29.5 14.5 L14.5 29.5"
      pathLength={1}
      stroke={color}
      strokeWidth={3.8}
      strokeLinecap="round"
      strokeDasharray={progress >= 0.995 ? undefined : "1 1"}
      strokeDashoffset={progress >= 0.995 ? undefined : 1 - Math.max(0, (progress - 0.3) / 0.7)}
    />
  </svg>
);

const inferPolarity = (item: MotionSplitContrastItem, idx: number): "positive" | "negative" => {
  if (item.polarity === "positive" || item.polarity === "negative") {
    return item.polarity;
  }
  const combined = `${item.label} ${item.text || ""}`;
  if (/وهم|خسارة|خطأ|انهيار|فشل|باطل|خرافة|سقوط|فقاعة|مضاعفة|تهور/.test(combined)) {
    return "negative";
  }
  if (/حقيقة|واقع|نجاة|وعي|انضباط|صحيح|موثق|أرباح|حماية|اتزان|قيمة/.test(combined)) {
    return "positive";
  }
  return idx === 0 ? "negative" : "positive";
};

/**
 * Upgraded `SplitContrast`:
 * Full-frame split comparison with animated vertical (`16:9`) or horizontal (`9:16`) divider,
 * strict semantic polarity: emerald/gold checkmark icon for `positive`, red cross icon + animated
 * strikethrough for `negative`, ZERO duplicate symbols, ZERO boxed card borders.
 */
export const SplitContrast: React.FC<SplitContrastProps> = ({
  items,
  title,
  triggerFrame = 12,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const [rawA, rawB] = items;
  let polA = inferPolarity(rawA, 0);
  let polB = inferPolarity(rawB, 1);
  // Guarantee contrasting visual clarity when neither item declared polarity explicitly
  if (polA === polB && !rawA.polarity && !rawB.polarity) {
    polA = "negative";
    polB = "positive";
  }

  const labelA = stripPolaritySymbols(cleanArabicMotionText(rawA.label));
  const textA = stripPolaritySymbols(cleanArabicMotionText(rawA.text || ""));
  const labelB = stripPolaritySymbols(cleanArabicMotionText(rawB.label));
  const textB = stripPolaritySymbols(cleanArabicMotionText(rawB.text || ""));

  const sideASp = spring({ frame, fps: safeFps, config: { damping: 16, stiffness: 170 } });
  const sideBSp = spring({
    frame: Math.max(0, frame - Math.max(4, triggerFrame)),
    fps: safeFps,
    config: { damping: 16, stiffness: 170 },
  });
  const dividerProg = spring({
    frame: Math.max(0, frame - 4),
    fps: safeFps,
    config: { damping: 18, stiffness: 195 },
  });
  const strikeProg = interpolate(
    frame,
    [triggerFrame + 6, triggerFrame + Math.round(0.45 * safeFps)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const iconProg = interpolate(
    frame,
    [Math.max(2, triggerFrame - 4), triggerFrame + Math.round(0.36 * safeFps)],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  const renderHalf = (
    label: string,
    bodyText: string,
    polarity: "positive" | "negative",
    sp: number,
    slideDir: number,
  ) => {
    const isPos = polarity === "positive";
    const accent = isPos ? ATHAR_MOTION_PALETTE.emerald : ATHAR_MOTION_PALETTE.red;
    const secondaryGlow = isPos
      ? "radial-gradient(circle at 50% 50%, rgba(52, 199, 123, 0.14) 0%, rgba(201, 168, 106, 0.08) 42%, transparent 74%)"
      : "radial-gradient(circle at 50% 50%, rgba(224, 79, 51, 0.16) 0%, rgba(200, 62, 55, 0.05) 45%, transparent 74%)";

    return (
      <div
        data-contrast-polarity={polarity}
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          gap: isLandscape ? 22 : 20,
          paddingInline: isLandscape ? 38 : 34,
          paddingBlock: 28,
          backgroundImage: secondaryGlow,
          opacity: Math.min(1, sp * 1.25),
          translate: isLandscape
            ? `${((1 - sp) * 42 * slideDir).toFixed(1)}px 0px`
            : `0px ${((1 - sp) * 32 * slideDir).toFixed(1)}px`,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
          }}
        >
          {isPos ? (
            <PositiveCheckIcon color={accent} progress={iconProg} size={isLandscape ? 44 : 48} />
          ) : (
            <NegativeCrossIcon color={accent} progress={iconProg} size={isLandscape ? 44 : 48} />
          )}
          <span
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.body,
              fontSize: isLandscape ? 28 : 32,
              fontWeight: 800,
              color: isPos ? ATHAR_MOTION_PALETTE.goldLight : ATHAR_MOTION_PALETTE.red,
            }}
          >
            {renderMotionBidiText(label)}
          </span>
        </div>

        {bodyText ? (
          <div
            style={{
              position: "relative",
              display: "inline-block",
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize: isLandscape ? (clipSafe ? 40 : 46) : 44,
              fontWeight: 800,
              lineHeight: 1.4,
              color: isPos ? ATHAR_MOTION_PALETTE.goldLight : ATHAR_MOTION_PALETTE.ivoryMuted,
              maxWidth: isLandscape ? 520 : 780,
            }}
          >
            {renderMotionBidiText(bodyText)}
            {/* Animated Signal Red Strikethrough for Negative side ONLY */}
            {!isPos && strikeProg > 0.02 ? (
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  left: -6,
                  right: -6,
                  top: "52%",
                  height: 5,
                  borderRadius: 99,
                  backgroundColor: ATHAR_MOTION_PALETTE.red,
                  boxShadow: "0 0 12px rgba(224, 79, 51, 0.55)",
                  transformOrigin: "right center",
                  transform: `scaleX(${strikeProg.toFixed(3)}) rotate(-2deg)`,
                  pointerEvents: "none",
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : undefined;

  return (
    <AbsoluteFill
      data-component="SplitContrast"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 64 : 44,
        paddingTop: isLandscape ? 72 : 160,
        paddingBottom: isLandscape ? 128 : 285,
      }}
    >
      <div
        dir="rtl"
        lang="ar"
        style={{
          width: "100%",
          height: "100%",
          maxWidth: maxContainerW,
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          justifyContent: "center",
          gap: 18,
        }}
      >
        {title ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize: isLandscape ? 38 : 42,
              fontWeight: 800,
              color: ATHAR_MOTION_PALETTE.ivory,
              textAlign: "center",
            }}
          >
            {renderMotionBidiText(cleanArabicMotionText(title))}
          </div>
        ) : null}

        <div
          style={{
            flex: 1,
            width: "100%",
            display: "flex",
            flexDirection: isLandscape ? "row" : "column",
            alignItems: "stretch",
            justifyContent: "center",
            position: "relative",
          }}
        >
          {renderHalf(labelA, textA, polA, sideASp, 1)}

          {/* Animated Gradient Divider Line */}
          <div
            style={{
              alignSelf: "center",
              width: isLandscape ? 3 : `${(dividerProg * 86).toFixed(1)}%`,
              height: isLandscape ? `${(dividerProg * 76).toFixed(1)}%` : 3,
              borderRadius: 99,
              background: `linear-gradient(${isLandscape ? "180deg" : "90deg"}, ${ATHAR_MOTION_PALETTE.red}, ${ATHAR_MOTION_PALETTE.gold}, ${ATHAR_MOTION_PALETTE.emerald})`,
              boxShadow: "0 0 18px rgba(201, 168, 106, 0.42)",
              flexShrink: 0,
            }}
          />

          {renderHalf(labelB, textB, polB, sideBSp, -1)}
        </div>
      </div>
    </AbsoluteFill>
  );
};
