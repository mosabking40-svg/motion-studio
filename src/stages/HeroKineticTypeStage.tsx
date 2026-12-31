import React, { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BoilingVectorPath } from "../motion/PaperElements";
import { MIN_ENTRANCE_SCALE, softLand, snapSettle } from "../motion/physics";
import {
  ARABIC_FONT_FAMILIES,
  alignDisplayWordsToTimings,
  normalizeArabicQuestionPunctuation,
  normalizeArabicToken,
} from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import {
  COLLAGE_PALETTE,
  filterHighlightWords,
  normalizeArabicDisplayTypos,
  stripCaptionQuoteMarks,
} from "../shared/collage/collage-engine/palette";
import type { ActLayoutContract, WordTiming } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

const NEGATION_STRIKE_TOKENS = new Set([
  "لا", "ليس", "ليست", "لن", "لم", "دون", "بلا", "وهم", "فخ", "خطا", "كذب", "خدعه", "مستحيل",
].map(normalizeArabicToken));

export interface HeroKineticTypeStageProps {
  displayText: string;
  sceneWords?: ReadonlyArray<WordTiming>;
  sceneStartFrame: number;
  durationFrames: number;
  highlightWords?: ReadonlyArray<string>;
  strikeWords?: ReadonlyArray<string>;
  bgBlurUrl?: string | null;
  accent?: "gold" | "crimson";
  layoutContract?: ActLayoutContract | null;
}

/**
 * Full-Screen Word-Synced Kinetic Typography Stage (`hero_kinetic`).
 * - Triggered on punch/climax Arabic sentences (`<= 7` words).
 * - Reveals each word on its exact `word_timings` frame via directional RTL `clipPath` mask slide-up (`softLand`).
 * - Draws an animated SVG crimson `Strike Through` (`BoilingVectorPath` via `evolvePath`) on negated words.
 * - Sweeps a gold highlight marker bar behind the key impact word + micro camera impulse.
 * - ZERO `<svg><text>`, ZERO CSS blur/box-shadow/full-frame gradients.
 * - Bottom karaoke captions are suppressed ONLY during active frames of this stage (zero duplication!).
 */
export const HeroKineticTypeStage: React.FC<HeroKineticTypeStageProps> = ({
  displayText,
  sceneWords = [],
  sceneStartFrame,
  durationFrames,
  highlightWords = [],
  strikeWords = [],
  bgBlurUrl,
  accent = "gold",
  layoutContract,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const globalFrame = localFrame + sceneStartFrame;

  const cleanedText = useMemo(
    () => stripCaptionQuoteMarks(normalizeArabicQuestionPunctuation(normalizeArabicDisplayTypos(displayText))),
    [displayText],
  );

  const alignedWords = useMemo(
    () =>
      alignDisplayWordsToTimings(
        cleanedText,
        sceneWords as WordTiming[],
        sceneStartFrame,
        durationFrames,
        safeFps,
      ).slice(0, 8),
    [cleanedText, sceneWords, sceneStartFrame, durationFrames, safeFps],
  );

  const highlightSet = useMemo(
    () =>
      new Set(
        filterHighlightWords(highlightWords as string[])
          .map(normalizeArabicToken)
          .filter((w) => w.length >= 2),
      ),
    [highlightWords],
  );

  const strikeSet = useMemo(() => {
    const out = new Set<string>(NEGATION_STRIKE_TOKENS);
    for (const w of strikeWords) {
      const n = normalizeArabicToken(w);
      if (n.length >= 2) out.add(n);
    }
    return out;
  }, [strikeWords]);

  // Identify single impact word for micro camera impulse
  const impactWordIdx = useMemo(() => {
    const hit = alignedWords.findIndex((w) => highlightSet.has(normalizeArabicToken(w.word)));
    if (hit >= 0) return hit;
    return alignedWords.length > 0 ? Math.floor(alignedWords.length * 0.6) : -1;
  }, [alignedWords, highlightSet]);

  const safeBounds = resolveActSafeBounds(width, height, layoutContract);
  const impactStart = impactWordIdx >= 0 ? alignedWords[impactWordIdx].startFrame : sceneStartFrame + 10;
  const sinceImpact = Math.max(0, globalFrame - impactStart);
  const impulseScale =
    globalFrame >= impactStart && sinceImpact < 12
      ? 1.0 + (1 - snapSettle(sinceImpact / 12)) * 0.045 + Math.sin(sinceImpact * 0.8) * 0.008 * (1 - sinceImpact / 12)
      : 1.0;

  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationFrames)));
  const bgScale = 1.04 + progress * 0.06;
  const accentHex = accent === "crimson" ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;
  const fontSize = isLandscape
    ? alignedWords.length <= 4
      ? 92
      : 74
    : alignedWords.length <= 4
      ? 96
      : 76;

  return (
    <AbsoluteFill
      data-component="HeroKineticTypeStage"
      data-accent={accent}
      data-word-count={String(alignedWords.length)}
      style={{
        backgroundColor: "#141820",
        overflow: "hidden",
      }}
    >
      {/* Pre-baked darkened atmosphere backdrop (ZERO live CSS blur or double-darkening scrim!) */}
      {bgBlurUrl ? (
        <AbsoluteFill
          style={{
            opacity: 0.56,
            transform: `scale(${bgScale.toFixed(4)})`,
            transformOrigin: "50% 45%",
          }}
        >
          <SafeImg
            src={bgBlurUrl}
            alt=""
            fallback={null}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        </AbsoluteFill>
      ) : null}

      {/* Light controlled charcoal veil so already-dark bg_blur_url never crushes to pitch black */}
      <AbsoluteFill
        aria-hidden
        style={{ backgroundColor: "rgba(20, 24, 32, 0.24)", pointerEvents: "none" }}
      />

      {/* Crisp geometric gold framing hairlines inside ACT safe zone */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: safeBounds.stageBox.x,
          top: safeBounds.stageBox.y + 84,
          width: safeBounds.stageBox.width,
          height: 2,
          backgroundColor: accentHex,
          opacity: 0.42,
          transform: `scaleX(${Math.max(0.15, softLand(Math.min(1, localFrame / 14))).toFixed(3)})`,
          transformOrigin: "100% 50%",
        }}
      />
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: safeBounds.stageBox.x,
          top: safeBounds.subtitleSafeTopY - 120,
          width: safeBounds.stageBox.width,
          height: 2,
          backgroundColor: "rgba(234, 228, 215, 0.24)",
        }}
      />

      {/* Center Safe Kinetic Arabic Typography Container */}
      <div
        data-act-zone="hero-text"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          left: safeBounds.stageBox.x,
          top: safeBounds.stageBox.y + 110,
          width: safeBounds.stageBox.width,
          height: Math.max(220, safeBounds.subtitleSafeTopY - safeBounds.stageBox.y - 250),
          display: "flex",
          flexWrap: "wrap",
          alignContent: "center",
          justifyContent: "center",
          alignItems: "baseline",
          gap: isLandscape ? "18px 26px" : "22px 24px",
          textAlign: "center",
          transform: `scale(${Math.max(MIN_ENTRANCE_SCALE, impulseScale).toFixed(4)})`,
          overflow: "visible",
        }}
      >
        {alignedWords.map((item, idx) => {
          const revealDur = Math.max(7, Math.round(0.24 * safeFps));
          const rawT = (globalFrame - item.startFrame + 2) / revealDur;
          const clampedT = Math.max(0, Math.min(1, rawT));
          const eased = softLand(clampedT);
          const norm = normalizeArabicToken(item.word);
          const isImpact = idx === impactWordIdx;
          const isHighlight = highlightSet.has(norm) || isImpact;
          const isStrike = strikeSet.has(norm) && norm.length >= 2;
          const clipTopPct = (1 - eased) * 100;
          const slideY = (1 - eased) * 34;
          const wordScale = Math.max(MIN_ENTRANCE_SCALE, MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * eased);

          const strikeDraw =
            isStrike && globalFrame >= item.startFrame + 4
              ? Math.max(0, Math.min(1, (globalFrame - (item.startFrame + 4)) / Math.max(8, Math.round(0.28 * safeFps))))
              : 0;
          const sweepW =
            isHighlight && clampedT > 0.1
              ? Math.max(0, Math.min(100, softLand(Math.min(1, (globalFrame - item.startFrame) / Math.max(9, Math.round(0.30 * safeFps)))) * 100))
              : 0;

          return (
            <span
              key={`${idx}-${item.word}`}
              data-kinetic-word="true"
              data-strike={isStrike ? "true" : "false"}
              data-impact={isImpact ? "true" : "false"}
              style={{
                position: "relative",
                display: "inline-block",
                paddingInline: "0.24em",
                paddingBlock: "0.08em",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize,
                fontWeight: 900,
                lineHeight: 1.35,
                color: isImpact
                  ? COLLAGE_PALETTE.goldBright
                  : isStrike
                    ? COLLAGE_PALETTE.paperLight
                    : COLLAGE_PALETTE.textPrimary,
                clipPath: clampedT >= 0.995 ? undefined : `inset(${clipTopPct.toFixed(1)}% 0% 0% 0%)`,
                transform: `translate3d(0px, ${slideY.toFixed(1)}px, 0px) scale(${wordScale.toFixed(4)})`,
                opacity: clampedT <= 0.01 ? 0 : Math.min(1, 0.35 + eased * 0.65),
                zIndex: 1,
                overflow: "visible",
              }}
            >
              {/* Sweeping gold highlight marker bar */}
              {isHighlight && sweepW > 1 ? (
                <span
                  aria-hidden
                  style={{
                    position: "absolute",
                    right: 0,
                    bottom: 8,
                    height: "28%",
                    width: `${sweepW.toFixed(1)}%`,
                    backgroundColor: "rgba(212, 175, 55, 0.36)",
                    borderBottom: `4px solid ${COLLAGE_PALETTE.gold}`,
                    zIndex: -1,
                  }}
                />
              ) : null}

              <span
                dir={/\d/.test(item.word) && !/[\u0600-\u06FF]/.test(item.word) ? "ltr" : undefined}
                style={{ unicodeBidi: "isolate" }}
              >
                {item.word}
              </span>

              {/* Animated crimson SVG strike-through on negated words */}
              {isStrike && strikeDraw > 0.01 ? (
                <svg
                  aria-hidden
                  viewBox="0 0 120 24"
                  preserveAspectRatio="none"
                  style={{
                    position: "absolute",
                    left: "-4%",
                    right: "-4%",
                    top: "44%",
                    width: "108%",
                    height: 22,
                    pointerEvents: "none",
                    overflow: "visible",
                  }}
                >
                  <BoilingVectorPath
                    d="M 4 15 Q 58 7, 116 11"
                    drawProgress={strikeDraw}
                    stroke={COLLAGE_PALETTE.crimsonBright}
                    strokeWidth={8}
                    seedKey={`strike-${idx}-${item.word}`}
                  />
                </svg>
              ) : null}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
