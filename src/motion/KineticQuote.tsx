import React, { useMemo } from "react";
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
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  renderMotionBidiText,
} from "./palette";

export interface KineticQuoteProps {
  quoteText: string;
  accentWord?: string;
  attribution?: string;
  accentTone?: "gold" | "red";
  triggerFrame?: number;
  durationFrames?: number;
  clipSafe?: boolean;
}

const normTok = (s: string): string =>
  s
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();

/**
 * Upgraded `KineticQuote`:
 * Giant bold punchline typography with rhythmic word reveals, ZERO boxed card borders,
 * subtle living push-in zoom, generous Arabic horizontal padding, and clean accent glow.
 */
export const KineticQuote: React.FC<KineticQuoteProps> = ({
  quoteText,
  accentWord,
  attribution,
  accentTone = "gold",
  triggerFrame = 0,
  durationFrames = 150,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const cleanQuote = cleanArabicMotionText(quoteText);
  const words = useMemo(() => cleanQuote.split(/\s+/).filter(Boolean), [cleanQuote]);
  const targetAccent = normTok(accentWord || "");

  const pushZoom = interpolate(frame, [0, Math.max(safeFps, durationFrames)], [0.985, 1.045], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const lineGrow = interpolate(frame, [triggerFrame, triggerFrame + Math.round(0.75 * safeFps)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const accentColor =
    accentTone === "red" ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight;
  const wordStagger = Math.max(2, Math.round(0.08 * safeFps));
  const baseFontSize = isLandscape
    ? words.length > 12
      ? 60
      : words.length > 7
        ? 72
        : 86
    : words.length > 12
      ? 54
      : words.length > 7
        ? 66
        : 78;
  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1360 : 920;

  return (
    <AbsoluteFill
      data-component="KineticQuote"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 64 : 48,
        paddingTop: isLandscape ? 72 : 165,
        paddingBottom: isLandscape ? 128 : 290,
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
          justifyContent: "center",
          textAlign: "center",
          gap: isLandscape ? 28 : 30,
          scale: `${pushZoom.toFixed(4)}`,
          overflow: "visible",
        }}
      >
        {/* Minimal Ornamental Rule (Zero Card Box) */}
        <div
          style={{
            width: `${(lineGrow * 116).toFixed(1)}px`,
            height: 3,
            borderRadius: 99,
            background: `linear-gradient(90deg, transparent, ${accentColor}, transparent)`,
          }}
        />

        {/* Giant Bold Word-by-Word Kinetic Reveal */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "baseline",
            gap: isLandscape ? "12px 22px" : "12px 18px",
            overflow: "visible",
            paddingInline: 14,
          }}
        >
          {words.map((word, idx) => {
            const startF = Math.max(0, triggerFrame + idx * wordStagger);
            const sp = spring({
              frame: Math.max(0, frame - startF),
              fps: safeFps,
              config: { damping: 14, stiffness: 215, mass: 0.7 },
            });
            const wn = normTok(word);
            const isAccent =
              Boolean(targetAccent && (wn === targetAccent || (targetAccent.length >= 3 && wn.includes(targetAccent)))) ||
              (!targetAccent && idx === words.length - 1);

            return (
              <span
                key={`${idx}-${word}`}
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  display: "inline-block",
                  fontFamily: ATHAR_MOTION_FONTS.display,
                  fontSize: isAccent ? Math.round(baseFontSize * 1.1) : baseFontSize,
                  fontWeight: isAccent ? 900 : 800,
                  lineHeight: 1.34,
                  color: isAccent ? accentColor : ATHAR_MOTION_PALETTE.ivory,
                  textShadow: isAccent
                    ? `0 10px 38px ${accentTone === "red" ? "rgba(224,79,51,0.48)" : "rgba(201,168,106,0.46)"}, 0 4px 18px rgba(10,11,13,0.95)`
                    : "0 8px 28px rgba(10, 11, 13, 0.95)",
                  opacity: Math.min(1, sp * 1.35),
                  translate: `0px ${((1 - sp) * 28).toFixed(1)}px`,
                  scale: `${(0.91 + sp * 0.09).toFixed(4)}`,
                }}
              >
                {renderMotionBidiText(word)}
              </span>
            );
          })}
        </div>

        {/* Attribution */}
        {attribution ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.body,
              fontSize: isLandscape ? 24 : 28,
              fontWeight: 700,
              color: ATHAR_MOTION_PALETTE.gold,
              opacity: lineGrow,
            }}
          >
            {`— ${cleanArabicMotionText(attribution)}`}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
