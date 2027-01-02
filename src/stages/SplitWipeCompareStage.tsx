import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { MIN_ENTRANCE_SCALE, softLand, whipCurve } from "../motion/physics";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { deriveComparisonDataFromArabicText } from "../shared/collage/collage-engine/palette";
import type { ComparisonData } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

const STAGE_BASE_BG = "#161B24";
const CRIMSON_PANEL_BG = "#3D1419";
const CRIMSON_BADGE_BG = "#FF5C5C";
const GOLD_PANEL_BG = "#332810";
const GOLD_BADGE_BG = "#F2C94C";
const GOLD_ACCENT = "#D4AF37";
const GOLD_BORDER = "#E5C158";
const IVORY_HIGH = "#FAF6EE";
const DIVIDER_IVORY = "#EAE4D7";
const INK_DARK = "#0E1014";

export interface SplitWipeCompareStageProps {
  comparisonData?: Partial<ComparisonData> | null;
  fallbackText?: string | null;
  durationFrames: number;
  mediaUrl?: string | null;
  bgBlurUrl?: string | null;
}

/**
 * Dynamic Angled Split-Screen Comparison Stage (`split_wipe`).
 * - Two bold unmistakable contrasting halves filling `y: 160..1200` on 9:16:
 *   deep crimson (`#3D1419`, `#FF5C5C` header badge) vs deep gold-bronze (`#332810`, `#F2C94C` badge),
 *   high-contrast `#FAF6EE` bold `52px–60px` Arabic text, thick `6px` `#EAE4D7` diagonal wipe bar.
 * - Elevated `#161B24` base + `mediaUrl`/`bgBlurUrl` at clear atmospheric visibility (single tint).
 * - Guaranteed non-empty Arabic fallback text & `opacity >= 0.9` by frame 4.
 * - Cinema-CPU studio lighting: directional crimson/gold radial rim glows, elevated container
 *   shadow, and crisp editorial `textShadow` (ZERO `<svg><text>` or WebGL).
 */
const BADGE_PLACEHOLDERS = new Set([
  "الفخ",
  "فخ",
  "الوهم",
  "وهم",
  "الحقيقة",
  "حقيقة",
  "المسار المكلف",
  "الخيار الأذكى",
]);

function normalizeCompareText(raw: string): string {
  return String(raw || "")
    .replace(/[\u064B-\u065F\u0670\u0640.,،؛:!؟"'«»()\-—–…✗✓✔✕✘×]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripPolaritySymbols(raw: string): string {
  return String(raw || "")
    .replace(/\s*\(\s*[✓✔☑×✗✕✘]*\s*\)\s*/g, " ")
    .replace(/[✓✔☑×✗✕✘]/g, " ")
    .replace(/\s*\(\s*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectExplicitPolarityHint(raw: string): "positive" | "negative" | null {
  const s = String(raw || "");
  const hasPos = /[✓✔☑]/.test(s);
  const hasNeg = /[×✗✕✘]/.test(s);
  if (hasPos && !hasNeg) return "positive";
  if (hasNeg && !hasPos) return "negative";
  return null;
}

export const SplitWipeCompareStage: React.FC<SplitWipeCompareStageProps> = ({
  comparisonData,
  fallbackText = null,
  durationFrames,
  mediaUrl = null,
  bgBlurUrl = null,
}) => {
  const localFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeBounds = resolveActSafeBounds(width, height);
  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationFrames)));
  const bgScale = 1.04 + progress * 0.06;
  const bgDriftX = Math.sin(progress * Math.PI) * -14;

  // Start split visibly alive from frame 0 so early frames NEVER collapse into a single dark box
  const wipeT = 0.72 + 0.28 * whipCurve(Math.max(0, Math.min(1, localFrame / 9)));
  const enterT = softLand(Math.max(0, Math.min(1, (localFrame + 1) / 8)));
  const panelOpacity = Math.min(1, 0.86 + (Math.max(0, localFrame) / 4) * 0.14);

  const derived = deriveComparisonDataFromArabicText(String(fallbackText || ""));
  const cleanFallback = String(fallbackText || "").replace(/\s+/g, " ").trim();
  const fallbackWords = cleanFallback.split(/\s+/).filter(Boolean);
  const midWordIdx = Math.max(1, Math.ceil(fallbackWords.length / 2));

  const rawSideALabel = String(comparisonData?.sideALabel || "").trim();
  const rawSideBLabel = String(comparisonData?.sideBLabel || "").trim();
  const rawSideAText = String(comparisonData?.sideAText || "").trim();
  const rawSideBText = String(comparisonData?.sideBText || "").trim();
  const rawLeftSub = String(comparisonData?.left_sub || "").trim();
  const rawRightSub = String(comparisonData?.right_sub || "").trim();

  const pickDistinctHeadline = (
    labelVal: string,
    textVal: string,
    derivedVal: string | undefined,
    fbSlice: string,
  ): { badge: string; headline: string } => {
    const cleanText = stripPolaritySymbols(textVal);
    const cleanLbl = stripPolaritySymbols(labelVal);
    const lblIsPlaceholder = !cleanLbl || BADGE_PLACEHOLDERS.has(normalizeCompareText(cleanLbl));
    if (cleanText && normalizeCompareText(cleanText) !== normalizeCompareText(cleanLbl)) {
      return { badge: cleanLbl || fbSlice, headline: cleanText };
    }
    if (!lblIsPlaceholder) {
      return { badge: "", headline: cleanLbl };
    }
    if (derivedVal && !BADGE_PLACEHOLDERS.has(normalizeCompareText(derivedVal))) {
      return { badge: "", headline: stripPolaritySymbols(derivedVal) };
    }
    return { badge: "", headline: stripPolaritySymbols(fbSlice || cleanLbl) };
  };

  // Unbreakable polarity resolver: embedded ✓/× marks win if mismatched, otherwise follow positiveSide
  const hintA = detectExplicitPolarityHint(`${rawSideALabel} ${rawSideAText}`);
  const hintB = detectExplicitPolarityHint(`${rawSideBLabel} ${rawSideBText}`);
  const positiveIsB =
    hintA === "positive" && hintB === "negative"
      ? false
      : hintB === "positive" && hintA === "negative"
        ? true
        : comparisonData?.positiveSide !== "A";

  const sideAObj = pickDistinctHeadline(
    rawSideALabel,
    rawSideAText,
    derived?.sideALabel,
    fallbackWords.slice(0, midWordIdx).join(" "),
  );
  const sideBObj = pickDistinctHeadline(
    rawSideBLabel,
    rawSideBText,
    derived?.sideBLabel,
    fallbackWords.slice(midWordIdx).join(" "),
  );

  const trapResolved = positiveIsB ? sideAObj : sideBObj;
  const truthResolved = positiveIsB ? sideBObj : sideAObj;

  // STRICT INVARIANT: RED panel ALWAYS renders `✕`, GOLD panel ALWAYS renders `✓`!
  const cleanedTrapBadge = stripPolaritySymbols(trapResolved.badge);
  const cleanedTruthBadge = stripPolaritySymbols(truthResolved.badge);
  const trapBadgeLabel = cleanedTrapBadge ? `✕ ${cleanedTrapBadge}` : "✕ الفخ";
  const rawTrapHeadline = stripPolaritySymbols(trapResolved.headline);
  const trapHeadline =
    normalizeCompareText(rawTrapHeadline) === normalizeCompareText(trapBadgeLabel)
      ? ""
      : rawTrapHeadline;
  const truthBadgeLabel = cleanedTruthBadge ? `✓ ${cleanedTruthBadge}` : "✓ الحقيقة";
  const rawTruthHeadline = stripPolaritySymbols(truthResolved.headline);
  const truthHeadline =
    normalizeCompareText(rawTruthHeadline) === normalizeCompareText(truthBadgeLabel)
      ? ""
      : rawTruthHeadline;

  // Render subtitle ONLY when explicitly supplied from script and non-placeholder (ZERO generic filler!)
  const cleanedTrapSub = stripPolaritySymbols(rawLeftSub);
  const cleanedTruthSub = stripPolaritySymbols(rawRightSub);
  const trapSub =
    cleanedTrapSub && !BADGE_PLACEHOLDERS.has(normalizeCompareText(cleanedTrapSub)) ? cleanedTrapSub : "";
  const truthSub =
    cleanedTruthSub && !BADGE_PLACEHOLDERS.has(normalizeCompareText(cleanedTruthSub)) ? cleanedTruthSub : "";

  // Strictly inside top: 12%..64% on 9:16 (230..1200 <= 1228px, generous caption clearance!)
  const containerTop = isLandscape ? safeBounds.stageBox.y + 16 : 230;
  const containerH = isLandscape
    ? Math.max(420, safeBounds.subtitleSafeTopY - containerTop - 28)
    : 970;
  const frameWidthCss: string | number = isLandscape ? safeBounds.stageBox.width : "92%";
  const frameMaxWidth: number = isLandscape ? safeBounds.stageBox.width : 940;
  const backdropSrc = mediaUrl || bgBlurUrl || null;

  // Angled diagonal split planes
  const seamMidPct = 50;
  const topSplitPct = seamMidPct + 7;
  const botSplitPct = seamMidPct - 7;
  const landscapeClipShift = (1 - wipeT) * 32;
  const revealClipRight = `polygon(${(topSplitPct + landscapeClipShift).toFixed(2)}% 0%, 100% 0%, 100% 100%, ${(botSplitPct + landscapeClipShift).toFixed(2)}% 100%)`;

  const vertShift = (1 - wipeT) * 20;
  const vertTopY = 52 + vertShift;
  const vertBotY = 44 + vertShift;
  const vertMidY = (vertTopY + vertBotY) * 0.5;
  const verticalClipBottom = `polygon(0% ${vertTopY.toFixed(2)}%, 100% ${vertBotY.toFixed(2)}%, 100% 100%, 0% 100%)`;

  const headlineSize = isLandscape ? 54 : 58;
  const secondarySize = isLandscape ? 30 : 34;

  return (
    <AbsoluteFill
      data-component="SplitWipeCompareStage"
      style={{
        backgroundColor: STAGE_BASE_BG,
        overflow: "hidden",
      }}
    >
      {backdropSrc ? (
        <>
          <AbsoluteFill
            data-backdrop-src={backdropSrc}
            style={{
              opacity: 0.48,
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
          <AbsoluteFill
            aria-hidden
            style={{ backgroundColor: "rgba(14, 18, 26, 0.42)", pointerEvents: "none" }}
          />
        </>
      ) : null}

      {/* Controlled warm golden studio rim light framing the angled split panel */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          background:
            "radial-gradient(ellipse 68% 54% at 50% 42%, rgba(242, 201, 76, 0.16) 0%, rgba(229, 57, 53, 0.08) 46%, rgba(22, 27, 36, 0) 78%)",
        }}
      />

      {/* Architectural bright-gold outer frame accents centered symmetrically */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: containerTop - 16,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_ACCENT,
          opacity: 0.35,
          boxSizing: "border-box",
        }}
      />
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: containerTop + containerH + 13,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_ACCENT,
          opacity: 0.35,
          boxSizing: "border-box",
        }}
      />

      {/* Main Split Comparison Container strictly centered horizontally (y: 160..1200 on 9:16) */}
      <div
        data-act-zone="split-wipe-cards"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: containerTop,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: containerH,
          overflow: "hidden",
          border: `3px solid ${GOLD_BORDER}`,
          borderRadius: 18,
          boxShadow:
            "0 30px 76px rgba(0, 0, 0, 0.68), 0 0 38px rgba(242, 201, 76, 0.11), inset 0 1px 0 rgba(250, 246, 238, 0.14)",
          opacity: panelOpacity,
          boxSizing: "border-box",
        }}
      >
        {/* First Half — Deep Crimson Panel (#3D1419) */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: CRIMSON_PANEL_BG,
            backgroundImage:
              "radial-gradient(ellipse 75% 60% at 50% 24%, rgba(255, 92, 92, 0.18) 0%, rgba(61, 20, 25, 0) 72%)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: isLandscape ? "flex-start" : "center",
            padding: isLandscape ? "48px 56px 48px 54%" : "44px 52px 540px 52px",
            gap: 24,
            textAlign: isLandscape ? "right" : "center",
            boxSizing: "border-box",
          }}
        >
          {/* Solid #FF5C5C Header Badge */}
          <div
            style={{
              padding: isLandscape ? "10px 28px" : "12px 34px",
              borderRadius: 99,
              backgroundColor: CRIMSON_BADGE_BG,
              color: INK_DARK,
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 28 : 34,
              fontWeight: 900,
              lineHeight: 1.2,
            }}
          >
            {trapBadgeLabel}
          </div>

          {trapHeadline ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: headlineSize,
                fontWeight: 900,
                color: IVORY_HIGH,
                textShadow: "0 4px 16px rgba(0, 0, 0, 0.84), 0 10px 28px rgba(0, 0, 0, 0.56)",
                lineHeight: 1.26,
                maxWidth: isLandscape ? 620 : 820,
                transform: `translate3d(${((1 - enterT) * -18).toFixed(1)}px, 0px, 0px) scale(${(MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * Math.max(0.6, enterT)).toFixed(4)})`,
              }}
            >
              {trapHeadline}
            </div>
          ) : null}

          {trapSub ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: secondarySize,
                fontWeight: 700,
                color: CRIMSON_BADGE_BG,
                lineHeight: 1.25,
              }}
            >
              {trapSub}
            </div>
          ) : (
            <div
              style={{
                width: 96,
                height: 6,
                borderRadius: 99,
                backgroundColor: CRIMSON_BADGE_BG,
                opacity: 0.85,
              }}
            />
          )}
        </div>

        {/* Second Half — Deep Gold-Bronze Panel (#332810) */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: GOLD_PANEL_BG,
            backgroundImage:
              "radial-gradient(ellipse 75% 60% at 50% 78%, rgba(242, 201, 76, 0.20) 0%, rgba(51, 40, 16, 0) 72%)",
            clipPath: isLandscape ? revealClipRight : verticalClipBottom,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: isLandscape ? "flex-end" : "center",
            padding: isLandscape ? "48px 54% 48px 56px" : "540px 52px 44px 52px",
            gap: 24,
            textAlign: isLandscape ? "right" : "center",
            boxSizing: "border-box",
          }}
        >
          {/* Solid #F2C94C Header Badge */}
          <div
            style={{
              padding: isLandscape ? "10px 28px" : "12px 34px",
              borderRadius: 99,
              backgroundColor: GOLD_BADGE_BG,
              color: INK_DARK,
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 28 : 34,
              fontWeight: 900,
              lineHeight: 1.2,
            }}
          >
            {truthBadgeLabel}
          </div>

          {truthHeadline ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: headlineSize,
                fontWeight: 900,
                color: IVORY_HIGH,
                textShadow: "0 4px 16px rgba(0, 0, 0, 0.84), 0 10px 28px rgba(0, 0, 0, 0.56)",
                lineHeight: 1.26,
                maxWidth: isLandscape ? 620 : 820,
                transform: `translate3d(${((1 - enterT) * 18).toFixed(1)}px, 0px, 0px) scale(${(MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * Math.max(0.6, enterT)).toFixed(4)})`,
              }}
            >
              {truthHeadline}
            </div>
          ) : null}

          {truthSub ? (
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: secondarySize,
                fontWeight: 700,
                color: GOLD_BADGE_BG,
                lineHeight: 1.25,
              }}
            >
              {truthSub}
            </div>
          ) : (
            <div
              style={{
                width: 96,
                height: 6,
                borderRadius: 99,
                backgroundColor: GOLD_BADGE_BG,
                opacity: 0.9,
              }}
            />
          )}
        </div>

        {/* Thick 6px #EAE4D7 Diagonal Wipe Divider Bar */}
        <div
          aria-hidden
          style={
            isLandscape
              ? {
                  position: "absolute",
                  top: "-10%",
                  bottom: "-10%",
                  left: `${(seamMidPct + landscapeClipShift).toFixed(2)}%`,
                  width: 6,
                  backgroundColor: DIVIDER_IVORY,
                  boxShadow: "0 0 18px rgba(242, 201, 76, 0.42)",
                  transform: "translate3d(-50%, 0px, 0px) rotate(12.8deg)",
                  pointerEvents: "none",
                }
              : {
                  position: "absolute",
                  left: "-8%",
                  right: "-8%",
                  top: `${vertMidY.toFixed(2)}%`,
                  height: 6,
                  backgroundColor: DIVIDER_IVORY,
                  boxShadow: "0 0 18px rgba(242, 201, 76, 0.42)",
                  transform: "translate3d(0px, -50%, 0px) rotate(-5.0deg)",
                  pointerEvents: "none",
                }
          }
        />
      </div>
    </AbsoluteFill>
  );
};
