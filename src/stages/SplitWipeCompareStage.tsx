import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { MIN_ENTRANCE_SCALE, softLand, whipCurve } from "../motion/physics";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type { ComparisonData } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

export interface SplitWipeCompareStageProps {
  comparisonData: ComparisonData;
  durationFrames: number;
  bgBlurUrl?: string | null;
}

/**
 * Dynamic Angled Split-Screen Comparison Stage (`split_wipe`).
 * - Fast angled `clipPath` wipe splitting the screen (`#C62828` illusion/trap vs `#D4AF37` truth/action).
 * - Crisp `#EAE4D7` angled divider seam sweeping along the split plane.
 * - Staggered entrances kept strictly above bottom subtitle band (`y < 1460` on 9:16) so
 *   `GlobalKaraokeCaptions` continues seamlessly underneath!
 * - ZERO duplicate floating corner stickers (`فخ` / `وهم`), ZERO CSS blur/box-shadow/full-frame gradients.
 */
export const SplitWipeCompareStage: React.FC<SplitWipeCompareStageProps> = ({
  comparisonData,
  durationFrames,
  bgBlurUrl,
}) => {
  void durationFrames;
  const localFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeBounds = resolveActSafeBounds(width, height);

  const wipeT = whipCurve(Math.max(0, Math.min(1, localFrame / 11)));
  const panelAT = softLand(Math.max(0, Math.min(1, (localFrame - 4) / 12)));
  const panelBT = softLand(Math.max(0, Math.min(1, (localFrame - 9) / 12)));

  const positiveIsB = comparisonData.positiveSide !== "A";
  const trapSide = positiveIsB
    ? { label: comparisonData.sideALabel, text: comparisonData.sideAText || "", img: comparisonData.sideAMediaPath || null }
    : { label: comparisonData.sideBLabel, text: comparisonData.sideBText || "", img: comparisonData.sideBMediaPath || null };
  const truthSide = positiveIsB
    ? { label: comparisonData.sideBLabel, text: comparisonData.sideBText || "", img: comparisonData.sideBMediaPath || null }
    : { label: comparisonData.sideALabel, text: comparisonData.sideAText || "", img: comparisonData.sideAMediaPath || null };

  // Keep split-wipe container strictly above the bottom caption safe band (`y < 1460` on 9:16)
  const containerTop = safeBounds.stageBox.y + 18;
  const containerH = Math.max(360, safeBounds.subtitleSafeTopY - containerTop - 52);

  // Angled split seam sweeping cleanly across the comparison plane
  const seamMidX = isLandscape ? 50 : 50;
  const topSplitPct = seamMidX + 7;
  const botSplitPct = seamMidX - 7;
  const revealClipRight = `polygon(${(topSplitPct + (1 - wipeT) * 52).toFixed(2)}% 0%, 100% 0%, 100% 100%, ${(botSplitPct + (1 - wipeT) * 52).toFixed(2)}% 100%)`;

  return (
    <AbsoluteFill
      data-component="SplitWipeCompareStage"
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {bgBlurUrl ? (
        <AbsoluteFill style={{ opacity: 0.25 }}>
          <SafeImg src={bgBlurUrl} alt="" fallback={null} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </AbsoluteFill>
      ) : null}

      <div
        data-act-zone="split-wipe-cards"
        style={{
          position: "absolute",
          left: safeBounds.stageBox.x,
          top: containerTop,
          width: safeBounds.stageBox.width,
          height: containerH,
          overflow: "hidden",
          border: "2px solid rgba(234, 228, 215, 0.24)",
        }}
      >
        {/* Left/First Half — Crimson Trap/Illusion */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: "rgba(38, 14, 16, 0.94)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: isLandscape ? "flex-start" : "center",
            padding: isLandscape ? "48px 52px 48px 54%" : "44px 42px 52% 42px",
            gap: 16,
            textAlign: isLandscape ? "right" : "center",
          }}
        >
          <div
            style={{
              width: 58,
              height: 6,
              backgroundColor: COLLAGE_PALETTE.crimsonBright,
            }}
          />
          <div
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 46 : 48,
              fontWeight: 900,
              color: COLLAGE_PALETTE.crimsonBright,
              lineHeight: 1.25,
              transform: `translate3d(${((1 - panelAT) * -32).toFixed(1)}px, 0px, 0px) scale(${(MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * panelAT).toFixed(4)})`,
              opacity: Math.max(0.25, panelAT),
            }}
          >
            {trapSide.label}
          </div>
          {trapSide.text ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: isLandscape ? 26 : 30,
                fontWeight: 600,
                color: COLLAGE_PALETTE.textPrimary,
                lineHeight: 1.45,
                maxWidth: isLandscape ? 420 : 680,
                opacity: Math.max(0.2, panelAT),
              }}
            >
              {trapSide.text}
            </div>
          ) : null}
        </div>

        {/* Right/Second Half — Gold Truth/Action revealed by angled clipPath wipe */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: "rgba(22, 24, 28, 0.96)",
            clipPath: isLandscape
              ? revealClipRight
              : `polygon(0% ${(46 + (1 - wipeT) * 56).toFixed(2)}%, 100% ${(39 + (1 - wipeT) * 56).toFixed(2)}%, 100% 100%, 0% 100%)`,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: isLandscape ? "flex-end" : "center",
            padding: isLandscape ? "48px 54% 48px 52px" : "52% 42px 44px 42px",
            gap: 16,
            textAlign: isLandscape ? "right" : "center",
          }}
        >
          <div
            style={{
              width: 58,
              height: 6,
              backgroundColor: COLLAGE_PALETTE.gold,
            }}
          />
          <div
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 46 : 48,
              fontWeight: 900,
              color: COLLAGE_PALETTE.goldBright,
              lineHeight: 1.25,
              transform: `translate3d(${((1 - panelBT) * 32).toFixed(1)}px, 0px, 0px) scale(${(MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * panelBT).toFixed(4)})`,
              opacity: Math.max(0.25, panelBT),
            }}
          >
            {truthSide.label}
          </div>
          {truthSide.text ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: isLandscape ? 26 : 30,
                fontWeight: 600,
                color: COLLAGE_PALETTE.textPrimary,
                lineHeight: 1.45,
                maxWidth: isLandscape ? 420 : 680,
                opacity: Math.max(0.2, panelBT),
              }}
            >
              {truthSide.text}
            </div>
          ) : null}
        </div>

        {/* Crisp #EAE4D7 Torn-Paper Divider Seam */}
        <div
          aria-hidden
          style={
            isLandscape
              ? {
                  position: "absolute",
                  top: "-8%",
                  bottom: "-8%",
                  left: `${(seamMidX + (1 - wipeT) * 52).toFixed(2)}%`,
                  width: 8,
                  backgroundColor: COLLAGE_PALETTE.paperLight,
                  transform: "translate3d(-50%, 0px, 0px) rotate(12deg)",
                  pointerEvents: "none",
                }
              : {
                  position: "absolute",
                  left: "-8%",
                  right: "-8%",
                  top: `${(42.5 + (1 - wipeT) * 56).toFixed(2)}%`,
                  height: 8,
                  backgroundColor: COLLAGE_PALETTE.paperLight,
                  transform: "translate3d(0px, -50%, 0px) rotate(-4deg)",
                  pointerEvents: "none",
                }
          }
        />
      </div>
    </AbsoluteFill>
  );
};
