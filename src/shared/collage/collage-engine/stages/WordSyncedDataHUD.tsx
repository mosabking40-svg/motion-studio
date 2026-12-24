import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../../ArabicKineticText";
import type { ComparisonData, KineticAccentSpec, StatTimelineData, WordTiming } from "../../types";
import { DarkPaperCanvas } from "../DarkPaperCanvas";
import { COLLAGE_PALETTE, resolveAccentColor } from "../palette";

export interface WordSyncedDataHUDProps {
  statData?: StatTimelineData;
  kineticAccent?: KineticAccentSpec;
  comparisonData?: ComparisonData;
  fallbackText?: string;
  accent?: "gold" | "crimson";
  bgBlurUrl?: string | null;
  /** Optional wrapper around live visual canvas (true when rendered standalone as a collage stage) */
  withCanvasBackdrop?: boolean;
  durationFrames: number;
}

/**
 * Specialized Stage 5A: `WordSyncedDataHUD`
 * Circular animated counter rings & split comparison bars.
 * Always composited over live dark paper-collage visuals (never over an empty black void).
 */
export const WordSyncedDataHUD: React.FC<WordSyncedDataHUDProps> = ({
  statData,
  kineticAccent,
  comparisonData,
  fallbackText = "",
  accent = "gold",
  bgBlurUrl,
  withCanvasBackdrop = true,
  durationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const enter = spring({
    frame,
    fps: safeFps,
    config: { damping: 14, stiffness: 180, mass: 0.78 },
  });
  const rollProgress = interpolate(
    frame,
    [Math.round(0.08 * safeFps), Math.max(18, Math.round(0.95 * safeFps))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const accentHex = resolveAccentColor(accent);

  const rawTarget =
    statData?.value ?? statData?.to ?? statData?.target ?? kineticAccent?.to ?? null;
  const extractedNum =
    rawTarget === null
      ? (() => {
          const m = String(fallbackText).match(/(\d+(?:[.,]\d+)?)\s*(%|٪|x|X|×)?/);
          return m ? Number(m[1].replace(",", ".")) : null;
        })()
      : Number(rawTarget);
  const safeTarget = extractedNum !== null && Number.isFinite(extractedNum) && extractedNum !== 0 ? extractedNum : 100;
  const startVal = Number(statData?.from ?? kineticAccent?.from ?? 0);
  const currentVal = startVal + (safeTarget - startVal) * rollProgress;
  const isPercent =
    statData?.suffix === "%" ||
    kineticAccent?.suffix === "%" ||
    /[%٪]/.test(fallbackText) ||
    (extractedNum !== null && safeTarget <= 100 && safeTarget > 0);
  const displaySuffix = statData?.suffix ?? kineticAccent?.suffix ?? (isPercent ? "%" : "");
  const displayPrefix = statData?.prefix ?? kineticAccent?.prefix ?? "";
  const unitLabel = statData?.unitLabel ?? kineticAccent?.label ?? statData?.subtitle ?? "";

  const radius = isLandscape ? 148 : 175;
  const circumference = 2 * Math.PI * radius;
  const fillFraction = isPercent ? Math.min(1, Math.max(0.08, safeTarget / 100)) : 0.78;
  const dashOffset = circumference * (1 - fillFraction * rollProgress);

  const hudBody = (
    <AbsoluteFill
      data-component="WordSyncedDataHUD"
      data-accent={accent}
      style={{
        display: "flex",
        flexDirection: isLandscape && comparisonData ? "row" : "column",
        alignItems: "center",
        justifyContent: "center",
        gap: isLandscape ? 54 : 42,
        paddingBottom: isLandscape ? 118 : 220,
        paddingTop: isLandscape ? 70 : 120,
        paddingInline: isLandscape ? 72 : 48,
      }}
    >
      {comparisonData?.sideALabel && comparisonData?.sideBLabel ? (
        <div
          dir="rtl"
          lang="ar"
          style={{
            display: "grid",
            gridTemplateColumns: isLandscape ? "1fr 1fr" : "1fr",
            gap: 28,
            width: isLandscape ? 1180 : 880,
            maxWidth: "92%",
          }}
        >
          {[
            {
              label: comparisonData.sideALabel,
              text: comparisonData.sideAText || "",
              color: comparisonData.positiveSide === "A" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson,
              pct: comparisonData.positiveSide === "A" ? 86 : 38,
            },
            {
              label: comparisonData.sideBLabel,
              text: comparisonData.sideBText || "",
              color: comparisonData.positiveSide === "B" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson,
              pct: comparisonData.positiveSide === "B" ? 86 : 38,
            },
          ].map((side, i) => (
            <div
              key={i}
              style={{
                padding: "28px 30px",
                backgroundColor: "rgba(20, 23, 29, 0.92)",
                border: `2px solid ${side.color}`,
                borderRight: `8px solid ${side.color}`,
                boxShadow: "0 20px 48px rgba(0,0,0,0.72)",
                transform: `translate3d(0px, ${((1 - enter) * (i === 0 ? -24 : 24)).toFixed(1)}px, 0px)`,
                opacity: enter,
              }}
            >
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 34 : 38,
                  fontWeight: 900,
                  color: COLLAGE_PALETTE.textPrimary,
                  marginBottom: 10,
                }}
              >
                {side.label}
              </div>
              {side.text ? (
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: isLandscape ? 23 : 26,
                    color: COLLAGE_PALETTE.textMuted,
                    marginBottom: 18,
                  }}
                >
                  {side.text}
                </div>
              ) : null}
              <div
                style={{
                  width: "100%",
                  height: 14,
                  backgroundColor: "rgba(242,239,233,0.12)",
                  borderRadius: 99,
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${(side.pct * rollProgress).toFixed(1)}%`,
                    backgroundColor: side.color,
                    borderRadius: 99,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          style={{
            position: "relative",
            width: radius * 2 + 56,
            height: radius * 2 + 56,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `scale(${(0.84 + enter * 0.16).toFixed(4)})`,
          }}
        >
          <svg
            width={radius * 2 + 56}
            height={radius * 2 + 56}
            viewBox={`0 0 ${radius * 2 + 56} ${radius * 2 + 56}`}
            style={{ position: "absolute", inset: 0 }}
          >
            <circle
              cx={radius + 28}
              cy={radius + 28}
              r={radius}
              fill="rgba(14, 16, 20, 0.78)"
              stroke="rgba(242, 239, 233, 0.16)"
              strokeWidth="14"
            />
            <circle
              cx={radius + 28}
              cy={radius + 28}
              r={radius}
              fill="none"
              stroke={accentHex}
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              transform={`rotate(-90 ${radius + 28} ${radius + 28})`}
            />
          </svg>
          <div
            style={{
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              gap: 8,
              paddingInline: 20,
            }}
          >
            <span
              dir="ltr"
              style={{
                unicodeBidi: "isolate",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 78 : 88,
                fontWeight: 900,
                color: COLLAGE_PALETTE.textPrimary,
                lineHeight: 1.05,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {`${displayPrefix}${Math.round(currentVal).toLocaleString("en-US")}${displaySuffix}`}
            </span>
            {unitLabel ? (
              <span
                dir="rtl"
                lang="ar"
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 24 : 28,
                  fontWeight: 700,
                  color: accentHex,
                }}
              >
                {unitLabel}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </AbsoluteFill>
  );

  if (!withCanvasBackdrop) {
    return hudBody;
  }

  return (
    <DarkPaperCanvas
      bgBlurUrl={bgBlurUrl}
      accent={accent}
      backdropScale={1.06 + (frame / Math.max(1, durationFrames)) * 0.04}
    >
      {hudBody}
    </DarkPaperCanvas>
  );
};

export interface StampOverlayProps {
  /** Short Arabic stamp word (e.g., "فخ", "وهم", "حقيقة", "مؤكد") */
  stampText?: string | null;
  accent?: "gold" | "crimson";
  /** Optional scene words to slam the stamp exactly when spoken */
  sceneWords?: WordTiming[];
  sceneStartFrame?: number;
  /** Default local trigger frame if word isn't found verbatim */
  fallbackLocalFrame?: number;
}

/**
 * Resolves exact local frame when `stampText` should slam onto the collage visual.
 */
export function resolveStampSlamFrame(
  stampText: string | null | undefined,
  sceneWords: ReadonlyArray<WordTiming>,
  sceneStartFrame: number,
  fps: number,
  fallbackLocalFrame?: number,
): number {
  const defaultFrame = fallbackLocalFrame ?? Math.round(0.55 * Math.max(1, fps));
  if (!stampText) return defaultFrame;
  const targetNorm = normalizeArabicToken(stampText);
  if (targetNorm.length >= 2 && sceneWords.length > 0) {
    for (const sw of sceneWords) {
      const wn = normalizeArabicToken(sw.word);
      if (wn && (wn === targetNorm || wn.includes(targetNorm) || targetNorm.includes(wn))) {
        return Math.max(0, sw.startFrame - sceneStartFrame);
      }
    }
  }
  return defaultFrame;
}

/**
 * Specialized Stage 5B: `StampOverlay`
 * Bold Arabic archival ink stamp that slams elastically OVER live collage visuals
 * synced strictly to exact spoken word timestamps.
 */
export const StampOverlay: React.FC<StampOverlayProps> = ({
  stampText,
  accent = "crimson",
  sceneWords = [],
  sceneStartFrame = 0,
  fallbackLocalFrame,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const clean = String(stampText || "").trim();
  if (!clean) return null;

  const slamFrame = resolveStampSlamFrame(clean, sceneWords, sceneStartFrame, safeFps, fallbackLocalFrame);
  if (localFrame < slamFrame) return null;

  const dt = localFrame - slamFrame;
  const sp = spring({
    frame: dt,
    fps: safeFps,
    config: { damping: 9, stiffness: 320, mass: 0.65 },
  });
  const scale = interpolate(sp, [0, 1], [2.15, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = interpolate(dt, [0, 4], [0, 0.94], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const color = accent === "gold" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimsonBright;

  return (
    <div
      data-component="StampOverlay"
      data-stamp-text={clean}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        top: isLandscape ? 116 : 258,
        left: isLandscape ? 88 : 56,
        zIndex: 42,
        pointerEvents: "none",
        opacity,
        transform: `rotate(-11deg) scale(${scale.toFixed(4)})`,
      }}
    >
      <div
        style={{
          padding: isLandscape ? "10px 30px" : "12px 34px",
          border: `5px solid ${color}`,
          outline: `2px solid ${color}`,
          outlineOffset: 5,
          backgroundColor: "rgba(14, 16, 20, 0.78)",
          color,
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: isLandscape ? 58 : 66,
          fontWeight: 900,
          letterSpacing: 0,
          lineHeight: 1.15,
          textShadow: `0 4px 18px rgba(0, 0, 0, 0.85)`,
          boxShadow: `0 10px 32px rgba(0, 0, 0, 0.72), inset 0 0 18px rgba(0, 0, 0, 0.45)`,
        }}
      >
        {clean}
      </div>
    </div>
  );
};
