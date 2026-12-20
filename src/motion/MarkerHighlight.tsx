import React, { useMemo } from "react";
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
  renderMotionBidiText,
} from "./palette";

export interface MarkerHighlightProps {
  excerpt: string;
  highlightWords?: string[];
  sourceLabel?: string;
  year?: string | number;
  markerColor?: "gold" | "red";
  triggerFrame?: number;
  clipSafe?: boolean;
}

const normWord = (s: string): string =>
  s
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();

/**
 * Motion Primitive #7: `MarkerHighlight`
 * Tilted archival text/quote excerpt where a realistic semi-transparent gold or signal-red
 * brush highlighter sweeps smoothly across the key phrase synced precisely to `triggerFrame`.
 */
export const MarkerHighlight: React.FC<MarkerHighlightProps> = ({
  excerpt,
  highlightWords = [],
  sourceLabel,
  year,
  markerColor = "gold",
  triggerFrame = 16,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const enterSp = spring({
    frame,
    fps: safeFps,
    config: { damping: 16, stiffness: 165, mass: 0.85 },
  });

  const sweepDur = Math.max(14, Math.round(0.62 * safeFps));
  const sweepProg = interpolate(frame, [triggerFrame, triggerFrame + sweepDur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });

  const cleanExcerpt = cleanArabicMotionText(excerpt);
  const targetNorms = useMemo(
    () => highlightWords.map(normWord).filter((w) => w.length >= 2),
    [highlightWords],
  );

  // Split excerpt into segments marking exact matching highlight words (keeps Arabic joined)
  const wordTokens = useMemo(() => cleanExcerpt.split(/\s+/).filter(Boolean), [cleanExcerpt]);
  const highlightFlags = useMemo(() => {
    if (targetNorms.length === 0) {
      return wordTokens.map((_, idx) => idx >= Math.max(0, wordTokens.length - 3));
    }
    return wordTokens.map((w) => {
      const wn = normWord(w);
      return targetNorms.some((tn) => wn === tn || (tn.length >= 3 && (wn.includes(tn) || tn.includes(wn))));
    });
  }, [wordTokens, targetNorms]);

  const brushBg =
    markerColor === "red"
      ? "linear-gradient(270deg, rgba(224, 79, 51, 0.56) 0%, rgba(200, 62, 55, 0.36) 100%)"
      : "linear-gradient(270deg, rgba(201, 168, 106, 0.56) 0%, rgba(245, 230, 196, 0.34) 100%)";
  const borderAccent =
    markerColor === "red" ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.gold;

  const tiltDeg = -1.6 + Math.sin((frame / safeFps) * 0.65) * 0.4;
  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1180 : 920;

  return (
    <AbsoluteFill
      data-component="MarkerHighlight"
      data-marker-color={markerColor}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 64 : 46,
        paddingTop: isLandscape ? 64 : 160,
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
          padding: isLandscape ? "46px 56px" : "40px 38px",
          borderRadius: 14,
          backgroundColor: "rgba(18, 20, 23, 0.88)",
          backgroundImage: [
            "linear-gradient(155deg, rgba(201, 168, 106, 0.08) 0%, rgba(18, 20, 23, 0.92) 55%)",
            "repeating-linear-gradient(0deg, rgba(243,240,232,0.032) 0px, rgba(243,240,232,0.032) 1px, transparent 1px, transparent 42px)",
          ].join(", "),
          border: `1px solid ${ATHAR_MOTION_PALETTE.goldBorder}`,
          borderRight: `6px solid ${borderAccent}`,
          boxShadow: "0 30px 72px rgba(10, 11, 13, 0.85)",
          transform: `rotate(${tiltDeg.toFixed(2)}deg) translate3d(0px, ${((1 - enterSp) * 28).toFixed(1)}px, 0px) scale(${(0.94 + enterSp * 0.06).toFixed(4)})`,
          opacity: Math.min(1, enterSp * 1.3),
          display: "flex",
          flexDirection: "column",
          gap: 24,
        }}
      >
        {/* Source Header */}
        {sourceLabel || year ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span
              style={{
                ...ARABIC_SAFE_TEXT_STYLE,
                fontFamily: ATHAR_MOTION_FONTS.body,
                fontSize: isLandscape ? 22 : 24,
                fontWeight: 700,
                color: ATHAR_MOTION_PALETTE.gold,
              }}
            >
              {renderMotionBidiText(cleanArabicMotionText(sourceLabel || "مقتطف أرشيفي"))}
            </span>
            {year ? (
              <BidiIsolate
                style={{
                  fontFamily: ATHAR_MOTION_FONTS.mono,
                  fontSize: 20,
                  fontWeight: 700,
                  color: ATHAR_MOTION_PALETTE.goldLight,
                }}
              >
                {String(year)}
              </BidiIsolate>
            ) : null}
          </div>
        ) : null}

        {/* Archival Excerpt with Live RTL Brush Sweep */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            gap: "8px 10px",
            fontFamily: ATHAR_MOTION_FONTS.display,
            fontSize: isLandscape ? (wordTokens.length > 14 ? 38 : 46) : (wordTokens.length > 14 ? 36 : 42),
            fontWeight: 700,
            lineHeight: 1.62,
            color: ATHAR_MOTION_PALETTE.ivory,
            overflow: "visible",
          }}
        >
          {wordTokens.map((word, idx) => {
            const isMarked = highlightFlags[idx];
            return (
              <span
                key={`${idx}-${word}`}
                style={{
                  position: "relative",
                  display: "inline-block",
                  paddingInline: isMarked ? 10 : 4,
                  paddingBlock: 2,
                  overflow: "visible",
                }}
              >
                {isMarked ? (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      inset: "12% -2px 10% -2px",
                      borderRadius: "6px 10px 4px 8px",
                      backgroundImage: brushBg,
                      clipPath: `inset(0 0 0 ${((1 - sweepProg) * 100).toFixed(1)}%)`,
                      transform: "skewX(-6deg)",
                      pointerEvents: "none",
                    }}
                  />
                ) : null}
                <span
                  style={{
                    position: "relative",
                    color:
                      isMarked && sweepProg > 0.35
                        ? markerColor === "red"
                          ? ATHAR_MOTION_PALETTE.ivory
                          : ATHAR_MOTION_PALETTE.goldLight
                        : ATHAR_MOTION_PALETTE.ivory,
                  }}
                >
                  {renderMotionBidiText(word)}
                </span>
              </span>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
