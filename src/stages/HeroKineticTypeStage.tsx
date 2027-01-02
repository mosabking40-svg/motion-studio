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
  filterHighlightWords,
  normalizeArabicDisplayTypos,
  stripCaptionQuoteMarks,
} from "../shared/collage/collage-engine/palette";
import type { ActLayoutContract, WordTiming } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

const STAGE_BASE_BG = "#161B24";
const EDITORIAL_CARD_BG = "#1F2633";
const GOLD_PRIMARY = "#D4AF37";
const GOLD_BRIGHT = "#F2C94C";
const GOLD_BORDER = "#E5C158";
const IVORY_HIGH = "#FAF6EE";
const CRIMSON_BRIGHT = "#E53935";
const INK_DARK = "#0E1014";

const NEGATION_STRIKE_TOKENS = new Set(
  ["لا", "ليس", "ليست", "لن", "لم", "دون", "بلا", "وهم", "فخ", "خطا", "كذب", "خدعه", "مستحيل"].map(
    normalizeArabicToken,
  ),
);

export interface HeroKineticTypeStageProps {
  displayText: string;
  fallbackText?: string | null;
  sceneWords?: ReadonlyArray<WordTiming>;
  sceneStartFrame: number;
  durationFrames: number;
  highlightWords?: ReadonlyArray<string>;
  strikeWords?: ReadonlyArray<string>;
  mediaUrl?: string | null;
  bgBlurUrl?: string | null;
  accent?: "gold" | "crimson";
  isOpeningHook?: boolean;
  layoutContract?: ActLayoutContract | null;
}

/**
 * Full-Screen Word-Synced Kinetic Typography Stage (`hero_kinetic`).
 * - Vertical Shorts (`!isLandscape`): **Borderless Documentary Editorial Typography** floating
 *   directly over the live visual canvas with a soft edge-less radial spotlight scrim
 *   (ZERO opaque gray bordered rectangular box!), crisp layered `textShadow`, centered
 *   (`paddingInline >= 72px`), strictly inside safe lane `top: 14%..60%`.
 * - 0–3s Hook Retention (Beat 0): starts ALREADY in kinetic motion at `frame === 0`
 *   (opacity `1.0`, zero fade-in from black!) and applies a 4-frame eased `+7%` camera
 *   re-frame punch around `1.2s–1.6s` on the background visual layer ONLY.
 */
export const HeroKineticTypeStage: React.FC<HeroKineticTypeStageProps> = ({
  displayText,
  fallbackText = null,
  sceneWords = [],
  sceneStartFrame,
  durationFrames,
  highlightWords = [],
  strikeWords = [],
  mediaUrl = null,
  bgBlurUrl = null,
  accent = "gold",
  isOpeningHook = false,
  layoutContract,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);
  const globalFrame = localFrame + sceneStartFrame;

  const cleanedText = useMemo(() => {
    const candidate = String(displayText || fallbackText || "").trim() || "الحقيقة الأهم";
    const norm = stripCaptionQuoteMarks(
      normalizeArabicQuestionPunctuation(normalizeArabicDisplayTypos(candidate)),
    );
    return norm || "الحقيقة الأهم";
  }, [displayText, fallbackText]);

  const alignedWords = useMemo(() => {
    const words = alignDisplayWordsToTimings(
      cleanedText,
      sceneWords as WordTiming[],
      sceneStartFrame,
      durationFrames,
      safeFps,
    ).slice(0, 8);
    if (words.length > 0) return words;
    return [
      {
        word: "الحقيقة",
        startFrame: sceneStartFrame,
        endFrame: sceneStartFrame + Math.max(6, Math.round(durationFrames * 0.5)),
      },
      {
        word: "الأهم",
        startFrame: sceneStartFrame + Math.max(6, Math.round(durationFrames * 0.5)),
        endFrame: sceneStartFrame + Math.max(12, durationFrames),
      },
    ];
  }, [cleanedText, sceneWords, sceneStartFrame, durationFrames, safeFps]);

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

  const impactWordIdx = useMemo(() => {
    const hit = alignedWords.findIndex((w) => highlightSet.has(normalizeArabicToken(w.word)));
    if (hit >= 0) return hit;
    return alignedWords.length > 0 ? Math.floor(alignedWords.length * 0.6) : -1;
  }, [alignedWords, highlightSet]);

  const safeBounds = resolveActSafeBounds(width, height, layoutContract);
  const impactStart = impactWordIdx >= 0 ? alignedWords[impactWordIdx].startFrame : sceneStartFrame + 8;
  const sinceImpact = Math.max(0, globalFrame - impactStart);
  const impulseScale =
    globalFrame >= impactStart && sinceImpact < 12
      ? 1.0 +
        (1 - snapSettle(sinceImpact / 12)) * 0.022 +
        Math.sin(sinceImpact * 0.8) * 0.004 * (1 - sinceImpact / 12)
      : 1.0;

  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationFrames)));
  const isHookBeat = !isLandscape && (isOpeningHook || sceneStartFrame === 0);

  // 0–3s Hook Retention (Beat 0): align a 4-frame eased +7% background re-frame punch at 1.2s–1.6s
  const hookPunchFrame = useMemo(() => {
    const minF = Math.round(1.2 * safeFps);
    const maxF = Math.round(1.6 * safeFps);
    const fallbackF = Math.round(1.35 * safeFps);
    if (!sceneWords || sceneWords.length < 2) return fallbackF;
    const hit = sceneWords.find((w) => {
      const rel = w.startFrame - sceneStartFrame;
      return rel >= minF && rel <= maxF;
    });
    return hit ? hit.startFrame - sceneStartFrame : fallbackF;
  }, [sceneWords, sceneStartFrame, safeFps]);

  const hookReframeBoost = (() => {
    if (!isHookBeat) return 0;
    const d = localFrame - hookPunchFrame;
    if (d < 0) return 0;
    const easeT = Math.max(0, Math.min(1, d / 4));
    const eased = 1 - Math.pow(1 - easeT, 3);
    return eased * 0.07; // crisp +7% camera re-frame punch on BG ONLY!
  })();

  const bgScale = 1.06 + progress * 0.07 + hookReframeBoost;
  const bgDriftX = Math.sin(progress * Math.PI) * 18;
  const backdropSrc = mediaUrl || bgBlurUrl || null;
  const accentHex = accent === "crimson" ? CRIMSON_BRIGHT : GOLD_PRIMARY;
  const fontSize = isLandscape
    ? alignedWords.length <= 4
      ? 92
      : 76
    : alignedWords.length <= 4
      ? 94
      : 78;

  // Frame-0 readable kinetic motion: ZERO fade-in from black on Beat 0!
  const stageOpacity = isHookBeat ? 1 : Math.min(1, 0.90 + (Math.max(0, localFrame) / 3) * 0.10);
  const cardTop = isLandscape ? safeBounds.stageBox.y + 42 : Math.round(height * 0.14);
  const cardBottomLimit = isLandscape ? safeBounds.subtitleSafeTopY - 40 : Math.round(height * 0.60);
  const cardHeight = Math.max(360, cardBottomLimit - cardTop);
  const frameWidthCss: string | number = isLandscape ? safeBounds.stageBox.width : "92%";
  const frameMaxWidth: number = isLandscape ? safeBounds.stageBox.width : 940;
  const isBorderlessShort = !isLandscape;

  return (
    <AbsoluteFill
      data-component="HeroKineticTypeStage"
      data-accent={accent}
      data-borderless={isBorderlessShort ? "true" : "false"}
      data-hook-punch-frame={isHookBeat ? String(hookPunchFrame) : undefined}
      data-bg-scale={bgScale.toFixed(4)}
      data-word-count={String(alignedWords.length)}
      style={{
        backgroundColor: STAGE_BASE_BG,
        overflow: "hidden",
      }}
    >
      {/* Full-bleed atmospheric backdrop: pans/zooms/re-frames behind sharp centered headline */}
      {backdropSrc ? (
        <>
          <AbsoluteFill
            data-backdrop-src={backdropSrc}
            data-layer="hero-bg-visual"
            style={{
              opacity: isBorderlessShort ? 0.85 : 0.65,
              filter: "brightness(0.62) contrast(1.06)",
              transform: `translate3d(${bgDriftX.toFixed(1)}px, 0px, 0px) scale(${bgScale.toFixed(4)})`,
              transformOrigin: "50% 45%",
            }}
          >
            <SafeImg
              src={backdropSrc}
              alt=""
              fallback={null}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </AbsoluteFill>
          {/* Single soft edge-less radial spotlight scrim on Shorts (ZERO opaque box or hard borders!) */}
          <AbsoluteFill
            aria-hidden
            data-layer={isBorderlessShort ? "radial-spotlight-scrim" : "hero-tint"}
            style={{
              background: isBorderlessShort
                ? "radial-gradient(ellipse at center, rgba(6,8,12,0.68) 0%, rgba(6,8,12,0.34) 36%, rgba(6,8,12,0) 58%)"
                : "rgba(14, 18, 26, 0.42)",
              pointerEvents: "none",
            }}
          />
        </>
      ) : null}

      {/* Controlled warm golden studio rim light */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          background:
            accent === "crimson"
              ? "radial-gradient(ellipse 68% 48% at 50% 38%, rgba(229, 57, 53, 0.16) 0%, rgba(242, 201, 76, 0.10) 42%, rgba(22, 27, 36, 0) 76%)"
              : "radial-gradient(ellipse 68% 48% at 50% 38%, rgba(242, 201, 76, 0.18) 0%, rgba(212, 175, 55, 0.08) 44%, rgba(22, 27, 36, 0) 76%)",
        }}
      />

      {/* Landscape architectural framing lines ONLY (zero box borders on vertical Shorts!) */}
      {isLandscape ? (
        <>
          <div
            aria-hidden
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: cardTop - 30,
              width: frameWidthCss,
              maxWidth: frameMaxWidth,
              margin: "0 auto",
              height: 3,
              backgroundColor: GOLD_PRIMARY,
              opacity: 0.35,
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                position: "absolute",
                right: 0,
                top: 0,
                width: 72,
                height: 10,
                backgroundColor: accentHex,
                opacity: 0.9,
              }}
            />
          </div>
          <div
            aria-hidden
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: cardTop + cardHeight + 27,
              width: frameWidthCss,
              maxWidth: frameMaxWidth,
              margin: "0 auto",
              height: 3,
              backgroundColor: GOLD_PRIMARY,
              opacity: 0.35,
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: 0,
                top: -7,
                width: 72,
                height: 10,
                backgroundColor: GOLD_BRIGHT,
                opacity: 0.9,
              }}
            />
          </div>
        </>
      ) : null}

      {/* Borderless documentary editorial typography on Shorts (top: 14%..60%, paddingInline >= 72px);
          preserves framed editorial plate on 16:9 landscape master. */}
      <div
        data-act-zone="hero-text"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: cardTop,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: cardHeight,
          backgroundColor: isBorderlessShort ? "transparent" : EDITORIAL_CARD_BG,
          backgroundImage: isBorderlessShort
            ? undefined
            : "linear-gradient(160deg, rgba(250, 246, 238, 0.05) 0%, rgba(31, 38, 51, 0) 48%, rgba(212, 175, 55, 0.06) 100%)",
          border: isBorderlessShort ? "none" : `3px solid ${GOLD_BORDER}`,
          borderTop: isBorderlessShort ? "none" : `10px solid ${accentHex}`,
          borderRadius: isBorderlessShort ? 0 : 18,
          boxShadow: isBorderlessShort
            ? undefined
            : "0 28px 72px rgba(0, 0, 0, 0.64), 0 0 40px rgba(242, 201, 76, 0.12), inset 0 1px 0 rgba(250, 246, 238, 0.16)",
          padding: isLandscape ? "44px 72px" : "24px 72px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 36,
          opacity: stageOpacity,
          transform: `scale(${Math.max(MIN_ENTRANCE_SCALE, impulseScale).toFixed(4)})`,
          overflow: "visible",
          boxSizing: "border-box",
        }}
      >
        {/* Top luminous gold divider pill inside card */}
        <div
          aria-hidden
          style={{
            width: isLandscape ? 160 : 180,
            height: 8,
            borderRadius: 99,
            backgroundColor: accent === "crimson" ? CRIMSON_BRIGHT : GOLD_BRIGHT,
          }}
        />

        {/* Headline word grid */}
        <div
          style={{
            width: "100%",
            display: "flex",
            flexWrap: "wrap",
            alignContent: "center",
            justifyContent: "center",
            alignItems: "center",
            gap: isLandscape ? "20px 26px" : "24px 22px",
            textAlign: "center",
            overflow: "visible",
          }}
        >
          {alignedWords.map((item, idx) => {
            const revealDur = Math.max(5, Math.round(0.2 * safeFps));
            const rawT = (globalFrame - item.startFrame + 3) / revealDur;
            const clampedT = Math.max(0, Math.min(1, rawT));
            const eased = softLand(clampedT);
            const isPastOrActive = globalFrame >= item.startFrame - 2;
            const norm = normalizeArabicToken(item.word);
            const isImpact = idx === impactWordIdx;
            const isHighlightPill = isImpact || highlightSet.has(norm);
            const isStrike = strikeSet.has(norm) && norm.length >= 2;
            const slideY = isPastOrActive ? (1 - eased) * 18 : 10;
            const wordScale = Math.max(
              MIN_ENTRANCE_SCALE,
              isImpact && isPastOrActive ? 1.0 + (1 - Math.min(1, eased)) * 0.08 : 0.94 + eased * 0.06,
            );
            // Keep ALL words legible at frame 0 (>= 0.80) and >= 0.92 by frame 4
            const wordOpacity = isPastOrActive
              ? Math.min(1, 0.9 + eased * 0.1)
              : Math.min(0.96, Math.max(0.84, stageOpacity * 0.92));

            const strikeDraw =
              isStrike
                ? localFrame >= 4 && globalFrame >= item.startFrame
                  ? Math.max(
                      0.45,
                      Math.min(
                        1,
                        (globalFrame - item.startFrame + 3) / Math.max(6, Math.round(0.24 * safeFps)),
                      ),
                    )
                  : 0.45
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
                  paddingInline: isHighlightPill ? "0.34em" : "0.14em",
                  paddingBlock: isHighlightPill ? "0.10em" : "0.04em",
                  borderRadius: isHighlightPill ? 14 : 0,
                  backgroundColor: isHighlightPill ? GOLD_PRIMARY : "transparent",
                  border: isHighlightPill ? `2px solid ${GOLD_BRIGHT}` : "none",
                  boxShadow: isHighlightPill
                    ? "0 10px 28px rgba(0, 0, 0, 0.48), 0 0 22px rgba(242, 201, 76, 0.28)"
                    : undefined,
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize,
                  fontWeight: 900,
                  lineHeight: 1.24,
                  color: isHighlightPill ? INK_DARK : IVORY_HIGH,
                  textShadow: isHighlightPill
                    ? "0 1px 2px rgba(255, 248, 223, 0.35)"
                    : "0 4px 14px rgba(0, 0, 0, 0.86), 0 10px 30px rgba(0, 0, 0, 0.62)",
                  transform: `translate3d(0px, ${slideY.toFixed(1)}px, 0px) scale(${wordScale.toFixed(4)})`,
                  opacity: wordOpacity,
                  zIndex: 1,
                  overflow: "visible",
                }}
              >
                <span
                  dir={/\d/.test(item.word) && !/[\u0600-\u06FF]/.test(item.word) ? "ltr" : undefined}
                  style={{ unicodeBidi: "isolate" }}
                >
                  {item.word}
                </span>

                {/* Crisp #E53935 animated crimson strike-through bar on negated words */}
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
                      height: 24,
                      pointerEvents: "none",
                      overflow: "visible",
                    }}
                  >
                    <BoilingVectorPath
                      d="M 2 14 Q 60 6, 118 12"
                      drawProgress={strikeDraw}
                      stroke={CRIMSON_BRIGHT}
                      strokeWidth={10}
                      seedKey={`strike-${idx}-${item.word}`}
                    />
                  </svg>
                ) : null}
              </span>
            );
          })}
        </div>

        {/* Bottom luminous architectural bar inside card */}
        <div
          aria-hidden
          style={{
            width: isLandscape ? 260 : 320,
            height: 6,
            borderRadius: 99,
            backgroundColor: GOLD_BORDER,
            opacity: 0.9,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
