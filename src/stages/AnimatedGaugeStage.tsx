import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BoilingVectorPath } from "../motion/PaperElements";
import { MIN_ENTRANCE_SCALE, snapSettle, softLand, whipCurve } from "../motion/physics";
import { evolvePath, noise2D } from "../motion/vectorMath";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { extractArabicSpokenPercentage } from "../shared/collage/collage-engine/palette";
import type { WordTiming } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

const STAGE_BASE_BG = "#161B24";
const PANEL_BG = "#1F2633";
const TRACK_BASE_BG = "#283040";
const GOLD_PRIMARY = "#D4AF37";
const GOLD_BRIGHT = "#F2C94C";
const GOLD_FILL = "#E5C158";
const IVORY_HIGH = "#FAF6EE";
const CRIMSON_BARRIER = "#E53935";
const CRIMSON_BADGE = "#FF5C5C";
const INK_DARK = "#0E1014";

export interface AnimatedGaugeStageProps {
  /** Grounded initial percentage strictly from spoken narration (e.g., 40) */
  initialPct?: number;
  /** Optional grounded final percentage after barrier shatters (e.g., 60 or 100) */
  finalPct?: number;
  /** Optional concise Arabic label pinned beside the crimson threshold barrier */
  barrierLabelAr?: string;
  /** Optional scene narration fallback for Arabic context header & pct extraction */
  fallbackText?: string | null;
  /** Spoken Arabic word triggering the barrier shatter surge */
  breakOnWord?: string;
  sceneWords?: ReadonlyArray<WordTiming>;
  sceneStartFrame: number;
  durationFrames: number;
  mediaUrl?: string | null;
  bgBlurUrl?: string | null;
}

/**
 * Dynamic Threshold & Shattering Barrier Stage (`gauge_barrier`).
 * - Fills `y: 200..1180` generously on vertical 9:16 with:
 *   crisp `#FAF6EE` Arabic context header, oversized luminous `#F2C94C`/`#FAF6EE` numeral (`136px+`),
 *   bold dual-arc gauge, and thick `56px` high-contrast progress track (`#283040` base, `#E5C158` fill,
 *   `#E53935` shattering barrier).
 * - Elevated `#161B24` base + `mediaUrl`/`bgBlurUrl` at clear atmospheric visibility (single tint).
 * - Guaranteed non-empty fallback text & percentage; NEVER returns `null` and hits `opacity >= 0.9` by frame 4.
 * - Cinema-CPU studio lighting: warm golden radial rim glow, elevated panel shadow, and glowing arc bloom
 *   (ZERO `<svg><text>` or WebGL).
 */
export const AnimatedGaugeStage: React.FC<AnimatedGaugeStageProps> = ({
  initialPct = 0,
  finalPct,
  barrierLabelAr = "",
  fallbackText = null,
  breakOnWord,
  sceneWords = [],
  sceneStartFrame,
  durationFrames,
  mediaUrl = null,
  bgBlurUrl = null,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const fallbackPctHit = extractArabicSpokenPercentage(fallbackText || barrierLabelAr || "");
  const resolvedInitPct =
    Number.isFinite(initialPct) && Number(initialPct) > 0
      ? Number(initialPct)
      : fallbackPctHit && fallbackPctHit.value > 0
        ? fallbackPctHit.value
        : 50;

  const initClamped = Math.max(1, Math.min(100, resolvedInitPct));
  const targetFinal =
    typeof finalPct === "number" && Number.isFinite(finalPct) && finalPct > initClamped
      ? Math.max(initClamped, Math.min(100, finalPct))
      : initClamped;
  const hasBreakthrough = targetFinal > initClamped;

  // Derive crisp non-empty Arabic context header above the bar/dial
  const contextHeader = (() => {
    const cleanFallback = String(fallbackText || "")
      .replace(/[«»"'()[\]{}]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleanFallback) {
      return cleanFallback.split(/\s+/).slice(0, 7).join(" ");
    }
    const cleanBarrier = String(barrierLabelAr || "").trim();
    if (cleanBarrier) return cleanBarrier;
    return `نسبة ${Math.round(initClamped)}%`;
  })();
  const barrierTagText = String(barrierLabelAr || "").trim();

  // Resolve break trigger frame strictly from `breakOnWord` when present in `sceneWords`
  let breakLocalFrame = Math.round(durationFrames * 0.44);
  if (breakOnWord && sceneWords.length > 0) {
    const targetNorm = normalizeArabicToken(breakOnWord);
    const hit = sceneWords.find((w) => {
      const wn = normalizeArabicToken(w.word);
      return wn && (wn === targetNorm || wn.includes(targetNorm) || targetNorm.includes(wn));
    });
    if (hit) {
      breakLocalFrame = Math.max(12, Math.min(durationFrames - 10, hit.startFrame - sceneStartFrame));
    }
  }

  const safeBounds = resolveActSafeBounds(width, height);
  const stageOpacity = Math.min(1, 0.86 + (Math.max(0, localFrame) / 4) * 0.14);
  const enterT = Math.max(0, Math.min(1, (localFrame + 2) / 10));
  const enterScale = MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * softLand(enterT);

  // Give the gauge visual mass right from frame 0 (never blank 0% void)
  const riseDur = Math.max(10, Math.min(breakLocalFrame - 4, Math.round(0.62 * safeFps)));
  const rawRise = Math.max(0.45, Math.min(1, (localFrame + 3) / riseDur));
  const initProgress = snapSettle(rawRise);

  const breakActive = hasBreakthrough && localFrame >= breakLocalFrame;
  const breakT = breakActive
    ? Math.max(0, Math.min(1, (localFrame - breakLocalFrame) / Math.max(10, Math.round(0.36 * safeFps))))
    : 0;
  const surgeEased = whipCurve(breakT);

  const displayPct = initClamped * Math.min(1.03, initProgress) + (targetFinal - initClamped) * surgeEased;
  const clampedDisplayPct = Math.max(1, Math.min(100, displayPct));

  const preBreakDist = breakLocalFrame - localFrame;
  const isTrembling = hasBreakthrough && preBreakDist <= 14 && localFrame < breakLocalFrame;
  const trembleX = isTrembling ? noise2D("gauge-tremble", localFrame * 1.9, 0.5) * 7.5 : 0;

  // Dual arc SVG geometry (strictly strokes, ZERO <svg><text>)
  const arcSize = isLandscape ? 300 : 440;
  const arcR = Math.round(arcSize * 0.42);
  const arcCx = arcSize / 2;
  const arcCy = arcSize / 2;
  const arcPath = `M ${(arcCx - arcR).toFixed(1)} ${arcCy} A ${arcR} ${arcR} 0 1 1 ${(arcCx + arcR).toFixed(1)} ${arcCy}`;
  const arcDraw = evolvePath(Math.max(0.08, Math.min(1, clampedDisplayPct / 100)), arcPath);

  const cardTop = isLandscape ? safeBounds.stageBox.y + 18 : 200;
  const cardHeight = isLandscape ? Math.max(420, safeBounds.subtitleSafeTopY - cardTop - 28) : 980;
  const frameWidthCss: string | number = isLandscape ? safeBounds.stageBox.width : "92%";
  const frameMaxWidth: number = isLandscape ? safeBounds.stageBox.width : 940;
  const cardWidth = isLandscape ? safeBounds.stageBox.width : 940;
  const barW = Math.min(isLandscape ? 1040 : 810, cardWidth - 96);
  const barH = 56;
  const thresholdX = (initClamped / 100) * barW;

  const shardShiftY = surgeEased * 74;
  const shardShiftX = surgeEased * 44;
  const shardRot = surgeEased * 22;
  const shardOpacity = Math.max(0, 1 - surgeEased * 0.85);

  const activeArcColor = breakActive ? GOLD_BRIGHT : GOLD_FILL;
  const backdropSrc = mediaUrl || bgBlurUrl || null;
  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationFrames)));
  const bgScale = 1.04 + progress * 0.06;
  const bgDriftX = Math.sin(progress * Math.PI) * -14;
  const roundedPct = Math.round(clampedDisplayPct);
  const numeralSize = isLandscape ? 104 : roundedPct >= 100 ? 136 : 148;

  return (
    <AbsoluteFill
      data-component="AnimatedGaugeStage"
      data-initial-pct={String(Math.round(initClamped))}
      data-final-pct={String(Math.round(targetFinal))}
      data-barrier-broken={breakActive ? "true" : "false"}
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

      {/* Controlled warm golden studio rim light behind gauge */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          background:
            "radial-gradient(ellipse 66% 52% at 50% 40%, rgba(242, 201, 76, 0.17) 0%, rgba(212, 175, 55, 0.08) 46%, rgba(22, 27, 36, 0) 78%)",
        }}
      />

      {/* Architectural bright-gold outer frame accents centered symmetrically */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: cardTop - 16,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_PRIMARY,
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
          top: cardTop + cardHeight + 13,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_PRIMARY,
          opacity: 0.35,
          boxSizing: "border-box",
        }}
      />

      {/* Elevated High-Contrast Gauge Panel strictly centered horizontally (y: 200..1180) */}
      <div
        data-act-zone="gauge-diagram"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: cardTop,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: cardHeight,
          backgroundColor: PANEL_BG,
          backgroundImage:
            "linear-gradient(165deg, rgba(250, 246, 238, 0.05) 0%, rgba(31, 38, 51, 0) 46%, rgba(242, 201, 76, 0.06) 100%)",
          border: `3px solid ${GOLD_FILL}`,
          borderTop: `10px solid ${breakActive ? GOLD_BRIGHT : CRIMSON_BARRIER}`,
          borderRadius: 20,
          boxShadow:
            "0 28px 74px rgba(0, 0, 0, 0.66), 0 0 42px rgba(242, 201, 76, 0.11), inset 0 1px 0 rgba(250, 246, 238, 0.16)",
          padding: isLandscape ? "28px 48px" : "56px 44px 48px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          opacity: stageOpacity,
          transform: `scale(${enterScale.toFixed(4)})`,
          boxSizing: "border-box",
        }}
      >
        {/* Crisp #FAF6EE Arabic Context Header above gauge & bar */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            width: "100%",
            textAlign: "center",
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: isLandscape ? 38 : 48,
            fontWeight: 900,
            color: IVORY_HIGH,
            textShadow: "0 3px 14px rgba(0, 0, 0, 0.80)",
            lineHeight: 1.28,
            paddingBottom: 14,
            borderBottom: "2px solid rgba(229, 193, 88, 0.35)",
          }}
        >
          {contextHeader}
        </div>

        {/* Bold Semi-Arc Dial + Oversized Luminous Numeral (136px+ on 9:16) */}
        <div
          style={{
            position: "relative",
            width: arcSize,
            height: Math.round(arcSize * 0.62),
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <svg
            width={arcSize}
            height={arcSize}
            viewBox={`0 0 ${arcSize} ${arcSize}`}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              overflow: "visible",
              filter: "drop-shadow(0 0 12px rgba(242, 201, 76, 0.34))",
            }}
          >
            <path
              d={arcPath}
              fill="none"
              stroke={TRACK_BASE_BG}
              strokeWidth="26"
              strokeLinecap="round"
            />
            <path
              d={arcPath}
              fill="none"
              stroke={activeArcColor}
              strokeWidth="26"
              strokeLinecap="round"
              strokeDasharray={arcDraw.strokeDasharray}
              strokeDashoffset={arcDraw.strokeDashoffset}
            />
            <BoilingVectorPath
              d={`M ${(arcCx - arcR + 28).toFixed(1)} ${(arcCy - 6).toFixed(1)} A ${(arcR - 28).toFixed(1)} ${(arcR - 28).toFixed(1)} 0 1 1 ${(arcCx + arcR - 28).toFixed(1)} ${(arcCy - 6).toFixed(1)}`}
              drawProgress={Math.max(0.18, Math.min(1, initClamped / 100))}
              stroke={CRIMSON_BADGE}
              strokeWidth={5}
              opacity={0.78}
              seedKey="gauge-inner-arc"
            />
          </svg>

          <div
            dir="ltr"
            style={{
              position: "absolute",
              top: isLandscape ? 88 : 114,
              left: "50%",
              transform: "translateX(-50%)",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: numeralSize,
              fontWeight: 900,
              color: breakActive ? GOLD_BRIGHT : IVORY_HIGH,
              textShadow: breakActive
                ? "0 4px 18px rgba(0, 0, 0, 0.86), 0 0 28px rgba(242, 201, 76, 0.42)"
                : "0 4px 18px rgba(0, 0, 0, 0.86), 0 0 22px rgba(250, 246, 238, 0.18)",
              fontVariantNumeric: "tabular-nums",
              unicodeBidi: "isolate",
              lineHeight: 1.0,
              whiteSpace: "nowrap",
            }}
          >
            {`${roundedPct}%`}
          </div>
        </div>

        {/* Thick High-Contrast Progress Track (height: 56px, #283040 base, #E5C158 fill, #E53935 barrier) */}
        <div
          style={{
            position: "relative",
            width: barW,
            paddingTop: barrierTagText ? 58 : 12,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
          }}
        >
          {barrierTagText ? (
            <div
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                top: 0,
                left: Math.max(0, Math.min(barW - 230, thresholdX - 115)),
                minWidth: 180,
                maxWidth: 260,
                padding: "8px 18px",
                borderRadius: 99,
                backgroundColor: breakActive ? GOLD_BRIGHT : CRIMSON_BARRIER,
                color: breakActive ? INK_DARK : IVORY_HIGH,
                textAlign: "center",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 24 : 28,
                fontWeight: 900,
                lineHeight: 1.2,
                boxSizing: "border-box",
              }}
            >
              {barrierTagText}
            </div>
          ) : null}

          <div
            style={{
              position: "relative",
              width: barW,
              height: barH,
              backgroundColor: TRACK_BASE_BG,
              border: `3px solid ${GOLD_FILL}`,
              borderRadius: 10,
              overflow: "visible",
            }}
          >
            {/* Surging Gold Progress Fill */}
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                borderRadius: 6,
                width: `${clampedDisplayPct.toFixed(2)}%`,
                backgroundColor: breakActive ? GOLD_BRIGHT : GOLD_FILL,
                backgroundImage:
                  "linear-gradient(90deg, #D4AF37 0%, #F2C94C 65%, #FFF2B8 100%)",
                boxShadow: "0 0 20px rgba(242, 201, 76, 0.35)",
              }}
            />

            {/* High-Contrast Tick Marks */}
            {[20, 40, 60, 80].map((tick) => (
              <div
                key={tick}
                aria-hidden
                style={{
                  position: "absolute",
                  left: `${tick}%`,
                  top: -8,
                  bottom: -8,
                  width: 3,
                  backgroundColor: "rgba(250, 246, 238, 0.48)",
                }}
              />
            ))}

            {/* Shattering #E53935 Crimson Threshold Barrier */}
            <div
              data-layer="barrier-top-half"
              aria-hidden
              style={{
                position: "absolute",
                left: thresholdX - 8,
                top: -28,
                width: 16,
                height: barH + 56,
                backgroundColor: CRIMSON_BARRIER,
                borderRadius: 3,
                clipPath: "polygon(0% 0%, 100% 0%, 100% 48%, 0% 54%)",
                transform: `translate3d(${(trembleX - shardShiftX).toFixed(1)}px, ${(-shardShiftY).toFixed(1)}px, 0px) rotate(${(-shardRot).toFixed(1)}deg)`,
                opacity: shardOpacity,
              }}
            />
            <div
              data-layer="barrier-bottom-half"
              aria-hidden
              style={{
                position: "absolute",
                left: thresholdX - 8,
                top: -28,
                width: 16,
                height: barH + 56,
                backgroundColor: CRIMSON_BADGE,
                borderRadius: 3,
                clipPath: "polygon(0% 54%, 100% 48%, 100% 100%, 0% 100%)",
                transform: `translate3d(${(trembleX + shardShiftX).toFixed(1)}px, ${shardShiftY.toFixed(1)}px, 0px) rotate(${shardRot.toFixed(1)}deg)`,
                opacity: shardOpacity,
              }}
            />
          </div>

          {/* Crisp Numeric Anchors */}
          <div
            dir="ltr"
            style={{
              width: barW,
              display: "flex",
              justifyContent: "space-between",
              marginTop: 22,
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 26 : 32,
              fontWeight: 900,
              color: IVORY_HIGH,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span>0%</span>
            <span style={{ color: CRIMSON_BADGE }}>{`${Math.round(initClamped)}%`}</span>
            <span style={{ color: GOLD_BRIGHT }}>{`${Math.round(hasBreakthrough ? targetFinal : 100)}%`}</span>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
