import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BoilingVectorPath } from "../motion/PaperElements";
import { MIN_ENTRANCE_SCALE, snapSettle, softLand, whipCurve } from "../motion/physics";
import { evolvePath, noise2D } from "../motion/vectorMath";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type { WordTiming } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

export interface AnimatedGaugeStageProps {
  /** Grounded initial percentage strictly from spoken narration (e.g., 40) */
  initialPct: number;
  /** Optional grounded final percentage after barrier shatters (e.g., 60 or 100) */
  finalPct?: number;
  /** Optional concise Arabic label pinned beside the crimson threshold barrier */
  barrierLabelAr?: string;
  /** Spoken Arabic word triggering the barrier shatter surge */
  breakOnWord?: string;
  sceneWords?: ReadonlyArray<WordTiming>;
  sceneStartFrame: number;
  durationFrames: number;
  bgBlurUrl?: string | null;
}

/**
 * Dynamic Threshold & Shattering Barrier Stage (`gauge_barrier`).
 * - Triggered ONLY when spoken narration contains grounded numeric ratios/limits.
 * - Animates architectural energy bar + dual arc with `snapSettle` up to `initialPct`.
 * - Drops a trembling crimson `#C62828` threshold line with pulsing tick marks.
 * - Physically splits/shatters the barrier into two diverging vectors (`clipPath` + `translate3d`)
 *   as the golden `#D4AF37` bar surges to `finalPct` synced to `breakOnWord`.
 * - ZERO `<svg><text>`, ZERO CSS blur/box-shadow/full-frame gradients.
 */
export const AnimatedGaugeStage: React.FC<AnimatedGaugeStageProps> = ({
  initialPct,
  finalPct,
  barrierLabelAr = "",
  breakOnWord,
  sceneWords = [],
  sceneStartFrame,
  durationFrames,
  bgBlurUrl,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  if (!Number.isFinite(initialPct) || initialPct <= 0) {
    return null;
  }

  const initClamped = Math.max(1, Math.min(100, initialPct));
  const targetFinal =
    typeof finalPct === "number" && Number.isFinite(finalPct) && finalPct > initClamped
      ? Math.max(initClamped, Math.min(100, finalPct))
      : initClamped;
  const hasBreakthrough = targetFinal > initClamped;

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
  const enterT = Math.max(0, Math.min(1, localFrame / 14));
  const enterScale = MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * softLand(enterT);

  const riseDur = Math.max(10, Math.min(breakLocalFrame - 4, Math.round(0.75 * safeFps)));
  const initProgress = snapSettle(Math.max(0, Math.min(1, localFrame / riseDur)));

  const breakActive = hasBreakthrough && localFrame >= breakLocalFrame;
  const breakT = breakActive
    ? Math.max(0, Math.min(1, (localFrame - breakLocalFrame) / Math.max(10, Math.round(0.36 * safeFps))))
    : 0;
  const surgeEased = whipCurve(breakT);

  const displayPct = initClamped * Math.min(1.03, initProgress) + (targetFinal - initClamped) * surgeEased;
  const clampedDisplayPct = Math.max(0, Math.min(100, displayPct));

  // Tremble crimson threshold line right before breaking
  const preBreakDist = breakLocalFrame - localFrame;
  const isTrembling = hasBreakthrough && preBreakDist <= 14 && localFrame < breakLocalFrame;
  const trembleX = isTrembling
    ? noise2D("gauge-tremble", localFrame * 1.9, 0.5) * 7.5
    : 0;

  // Dual arc SVG geometry (strictly strokes, zero <svg><text>)
  const arcSize = isLandscape ? 300 : 340;
  const arcR = Math.round(arcSize * 0.40);
  const arcCx = arcSize / 2;
  const arcCy = arcSize / 2;
  const arcPath = `M ${(arcCx - arcR).toFixed(1)} ${arcCy} A ${arcR} ${arcR} 0 1 1 ${(arcCx + arcR).toFixed(1)} ${arcCy}`;
  const arcDraw = evolvePath(Math.max(0.02, Math.min(1, clampedDisplayPct / 100)), arcPath);

  const barW = Math.min(isLandscape ? 1040 : 860, safeBounds.stageBox.width - 40);
  const barH = 44;
  const thresholdX = (initClamped / 100) * barW;

  // Shatter split displacement for the barrier
  const shardShiftY = surgeEased * 74;
  const shardShiftX = surgeEased * 44;
  const shardRot = surgeEased * 22;
  const shardOpacity = Math.max(0, 1 - surgeEased * 0.85);

  const activeColor = breakActive ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson;

  return (
    <AbsoluteFill
      data-component="AnimatedGaugeStage"
      data-initial-pct={String(Math.round(initClamped))}
      data-final-pct={String(Math.round(targetFinal))}
      data-barrier-broken={breakActive ? "true" : "false"}
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {bgBlurUrl ? (
        <AbsoluteFill style={{ opacity: 0.30 }}>
          <SafeImg src={bgBlurUrl} alt="" fallback={null} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </AbsoluteFill>
      ) : null}

      <div
        data-act-zone="gauge-diagram"
        style={{
          position: "absolute",
          left: safeBounds.stageBox.x,
          top: safeBounds.stageBox.y + 40,
          width: safeBounds.stageBox.width,
          height: Math.max(360, safeBounds.subtitleSafeTopY - safeBounds.stageBox.y - 110),
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: isLandscape ? 32 : 52,
          transform: `scale(${enterScale.toFixed(4)})`,
        }}
      >
        {/* Dual Arc Dial */}
        <div
          style={{
            position: "relative",
            width: arcSize,
            height: arcSize,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <svg width={arcSize} height={arcSize} viewBox={`0 0 ${arcSize} ${arcSize}`} style={{ overflow: "visible" }}>
            <path
              d={arcPath}
              fill="none"
              stroke="rgba(234, 228, 215, 0.16)"
              strokeWidth="16"
              strokeLinecap="round"
            />
            <path
              d={arcPath}
              fill="none"
              stroke={activeColor}
              strokeWidth="16"
              strokeLinecap="round"
              strokeDasharray={arcDraw.strokeDasharray}
              strokeDashoffset={arcDraw.strokeDashoffset}
            />
            <BoilingVectorPath
              d={`M ${(arcCx - arcR + 18).toFixed(1)} ${(arcCy - 6).toFixed(1)} A ${(arcR - 18).toFixed(1)} ${(arcR - 18).toFixed(1)} 0 1 1 ${(arcCx + arcR - 18).toFixed(1)} ${(arcCy - 6).toFixed(1)}`}
              drawProgress={Math.max(0.05, Math.min(1, initClamped / 100))}
              stroke={COLLAGE_PALETTE.gold}
              strokeWidth={3}
              opacity={0.52}
              seedKey="gauge-inner-arc"
            />
          </svg>

          {/* HTML isolated numeric readout (NEVER <svg><text>!) */}
          <div
            dir="ltr"
            style={{
              position: "absolute",
              top: "40%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: isLandscape ? 82 : 96,
              fontWeight: 900,
              color: breakActive ? COLLAGE_PALETTE.goldBright : COLLAGE_PALETTE.textPrimary,
              fontVariantNumeric: "tabular-nums",
              unicodeBidi: "isolate",
              lineHeight: 1.0,
            }}
          >
            {`${Math.round(clampedDisplayPct)}%`}
          </div>
        </div>

        {/* Architectural Energy Bar with Shattering Crimson Barrier */}
        <div
          style={{
            position: "relative",
            width: barW,
            height: barH + 100,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Optional concise grounded barrier label in crisp RTL HTML */}
          {barrierLabelAr ? (
            <div
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                top: 0,
                left: Math.max(0, Math.min(barW - 220, thresholdX - 110)),
                width: 220,
                textAlign: "center",
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: isLandscape ? 22 : 25,
                fontWeight: 800,
                color: breakActive ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimsonBright,
                opacity: shardOpacity > 0.25 ? 1 : 0.72,
              }}
            >
              {barrierLabelAr}
            </div>
          ) : null}

          {/* Bar Track */}
          <div
            style={{
              position: "relative",
              width: barW,
              height: barH,
              backgroundColor: "rgba(234, 228, 215, 0.12)",
              border: "1.5px solid rgba(234, 228, 215, 0.34)",
              overflow: "visible",
            }}
          >
            {/* Golden surging fill bar */}
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${clampedDisplayPct.toFixed(2)}%`,
                backgroundColor: breakActive ? COLLAGE_PALETTE.gold : "#B98F2A",
              }}
            />

            {/* Pulsing architectural tick marks */}
            {[20, 40, 60, 80].map((tick) => (
              <div
                key={tick}
                aria-hidden
                style={{
                  position: "absolute",
                  left: `${tick}%`,
                  top: -8,
                  bottom: -8,
                  width: 1.5,
                  backgroundColor: "rgba(234, 228, 215, 0.28)",
                }}
              />
            ))}

            {/* Shattering Crimson Threshold Barrier (two diverging clipPath halves!) */}
            <div
              data-layer="barrier-top-half"
              aria-hidden
              style={{
                position: "absolute",
                left: thresholdX - 6,
                top: -28,
                width: 12,
                height: barH + 56,
                backgroundColor: COLLAGE_PALETTE.crimson,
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
                left: thresholdX - 6,
                top: -28,
                width: 12,
                height: barH + 56,
                backgroundColor: COLLAGE_PALETTE.crimsonBright,
                clipPath: "polygon(0% 54%, 100% 48%, 100% 100%, 0% 100%)",
                transform: `translate3d(${(trembleX + shardShiftX).toFixed(1)}px, ${shardShiftY.toFixed(1)}px, 0px) rotate(${shardRot.toFixed(1)}deg)`,
                opacity: shardOpacity,
              }}
            />
          </div>

          {/* Grounded numeric tick anchors beneath bar (never duplicate `%` or emit `% - %` blanks) */}
          <div
            dir="ltr"
            style={{
              width: barW,
              display: "flex",
              justifyContent: "space-between",
              marginTop: 18,
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: 22,
              fontWeight: 700,
              color: "rgba(242, 239, 233, 0.78)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span>0%</span>
            <span style={{ color: COLLAGE_PALETTE.crimsonBright }}>{`${Math.round(initClamped)}%`}</span>
            <span style={{ color: COLLAGE_PALETTE.gold }}>{`${Math.round(hasBreakthrough ? targetFinal : 100)}%`}</span>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
