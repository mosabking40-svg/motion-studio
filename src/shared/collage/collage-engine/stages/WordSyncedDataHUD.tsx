import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES, normalizeArabicToken } from "../../ArabicKineticText";
import { SafeImg } from "../../SafeImg";
import type { ComparisonData, KineticAccentSpec, StatTimelineData, WordTiming } from "../../types";
import { DarkPaperCanvas } from "../DarkPaperCanvas";
import { HandCircle, HandCrossX } from "../HandDrawnMarks";
import {
  COLLAGE_PALETTE,
  extractArabicSpokenPercentage,
  isNumberGroundedInText,
  resolveAccentColor,
} from "../palette";
import { usePaperBoil } from "../paperBoil";

export interface ParsedMetricDisplay {
  value: number;
  startValue: number;
  prefix: string;
  suffix: string;
  unitLabel: string;
  isPercent: boolean;
}

const ARABIC_UNIT_REGEX =
  /(\d+(?:[.,]\d+)?)\s*(%|٪|بالمئة|في\s+المئة|دقائق|دقيقة|دقيقتين|ثوانٍ|ثواني|ثانية|ثانيتين|ساعات|ساعة|ساعتين|أيام|ايام|يومين|يوم|أسابيع|أسبوع|أشهر|شهور|شهر|سنوات|سنة|أعوام|عام|مرات|مرة|دولار|جنيه|يورو|مليار|مليون|ألف|خطوات|خطوة|حالات|حالة|أشخاص|شخص|نقاط|نقطة)?/;

/**
 * Parses numeric value & true Arabic unit cleanly.
 * STRICT RULES:
 * - NEVER invent a counter value (no hardcoded fallback like 100, +38, +48).
 * - Whenever spoken text (`fallbackText`) is provided, the numeric value MUST literally appear
 *   as digits or a matching Arabic number word inside that beat's spoken text.
 * - NEVER blindly appends `%` unless the script or explicit stat spec contains `%`, `٪`, `بالمئة`, or `في المئة`.
 */
export function parseMetricFromArabicText(
  fallbackText: string,
  statData?: StatTimelineData,
  kineticAccent?: KineticAccentSpec,
): ParsedMetricDisplay | null {
  const txt = String(fallbackText || "").trim();
  const rawExplicitTarget =
    statData?.value ?? statData?.to ?? statData?.target ?? kineticAccent?.to ?? null;
  const explicitTarget =
    rawExplicitTarget !== null &&
    rawExplicitTarget !== undefined &&
    String(rawExplicitTarget).trim() !== "" &&
    Number.isFinite(Number(rawExplicitTarget)) &&
    Number(rawExplicitTarget) !== 0
      ? Number(rawExplicitTarget)
      : null;

  const txtAscii = txt.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  const match = txtAscii.match(ARABIC_UNIT_REGEX);
  const spokenPct = extractArabicSpokenPercentage(txt);
  const parsedFromText = match ? Number(match[1].replace(",", ".")) : spokenPct?.value ?? null;
  const matchedRawUnit = match?.[2]?.trim() || (spokenPct ? "%" : "");
  const matchedIsPercent =
    matchedRawUnit === "%" ||
    matchedRawUnit === "٪" ||
    matchedRawUnit.includes("المئة") ||
    Boolean(spokenPct);

  // HARD GROUNDING GUARD: If spoken narration text exists, refuse ANY explicit stat number not spoken in it.
  let safeTarget: number | null = null;
  if (txt.length > 0) {
    if (explicitTarget !== null && isNumberGroundedInText(explicitTarget, txt)) {
      safeTarget = explicitTarget;
    } else if (parsedFromText !== null && Number.isFinite(parsedFromText) && parsedFromText !== 0) {
      safeTarget = parsedFromText;
    } else {
      return null;
    }
  } else if (explicitTarget !== null) {
    safeTarget = explicitTarget;
  } else {
    return null;
  }

  const startValue = Number(statData?.from ?? kineticAccent?.from ?? 0);
  const explicitSuffix = String(statData?.suffix ?? kineticAccent?.suffix ?? "").trim();
  const prefix = String(statData?.prefix ?? kineticAccent?.prefix ?? "").trim();

  const textHasPercentToken = /(?:[%٪]|بالم[ئا]ة|في\s+الم[ئا]ة)/.test(txtAscii) || Boolean(spokenPct);
  const matchedNonPercentUnit = matchedRawUnit && !matchedIsPercent ? matchedRawUnit : "";

  let isPercent = false;
  if (matchedIsPercent) {
    isPercent = true;
  } else if (explicitSuffix === "%" && !matchedNonPercentUnit && (txt.length === 0 || textHasPercentToken)) {
    isPercent = true;
  }

  const suffix = isPercent ? "%" : explicitSuffix === "%" ? "" : explicitSuffix;
  const explicitUnit = String(statData?.unitLabel ?? kineticAccent?.label ?? statData?.subtitle ?? "").trim();
  const unitLabel = explicitUnit || matchedNonPercentUnit || "";

  return {
    value: safeTarget,
    startValue: Number.isFinite(startValue) ? startValue : 0,
    prefix,
    suffix,
    unitLabel,
    isPercent,
  };
}

export interface WordSyncedDataHUDProps {
  statData?: StatTimelineData;
  kineticAccent?: KineticAccentSpec;
  comparisonData?: ComparisonData;
  fallbackText?: string;
  accent?: "gold" | "crimson";
  bgBlurUrl?: string | null;
  /** Optional live visual/cutout backdrop composited behind the HUD so it NEVER floats on an empty grid */
  fallbackMediaUrl?: string | null;
  cutoutUrl?: string | null;
  /** Optional wrapper around live visual canvas (true when rendered standalone as a collage stage) */
  withCanvasBackdrop?: boolean;
  durationFrames: number;
}

/**
 * Specialized Stage 5A: `WordSyncedDataHUD`
 * Circular animated counter rings & visual-anchored split comparison panels.
 * - NEVER hallucinates `%` on non-percentage metrics (e.g. `10 دقائق` renders `10` + `دقائق`)
 * - ALWAYS composited over a live dimmed visual/cutout/texture backdrop (never an empty grid)
 */
export const WordSyncedDataHUD: React.FC<WordSyncedDataHUDProps> = ({
  statData,
  kineticAccent,
  comparisonData,
  fallbackText = "",
  accent = "gold",
  bgBlurUrl,
  fallbackMediaUrl,
  cutoutUrl,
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

  const metric = parseMetricFromArabicText(fallbackText, statData, kineticAccent);
  const hasComparison = Boolean(comparisonData?.sideALabel && comparisonData?.sideBLabel);
  if (!hasComparison && !metric) {
    return null;
  }
  const currentVal = metric ? metric.startValue + (metric.value - metric.startValue) * rollProgress : 0;

  const radius = isLandscape ? 148 : 175;
  const circumference = 2 * Math.PI * radius;
  const fillFraction = metric && metric.isPercent ? Math.min(1, Math.max(0.08, metric.value / 100)) : 0.78;
  const dashOffset = circumference * (1 - fillFraction * rollProgress);
  const liveBackdropImg = fallbackMediaUrl || cutoutUrl || null;

  const hudBody = (
    <AbsoluteFill
      data-component="WordSyncedDataHUD"
      data-accent={accent}
      data-is-percent={metric?.isPercent ? "true" : "false"}
      data-has-live-backdrop={liveBackdropImg || bgBlurUrl ? "true" : "textured"}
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
      {/* Live dimmed visual/cutout backdrop layer so HUD NEVER floats on an empty void */}
      {liveBackdropImg ? (
        <div
          aria-hidden
          data-layer="hud-live-visual-backdrop"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            opacity: /_cutout\.png(?:[?#]|$)/i.test(liveBackdropImg) ? 0.24 : 0.28,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          <SafeImg
            src={liveBackdropImg}
            alt=""
            style={{
              width: /_cutout\.png(?:[?#]|$)/i.test(liveBackdropImg) ? "48%" : "100%",
              height: /_cutout\.png(?:[?#]|$)/i.test(liveBackdropImg) ? "68%" : "100%",
              objectFit: /_cutout\.png(?:[?#]|$)/i.test(liveBackdropImg) ? "contain" : "cover",
            }}
          />
        </div>
      ) : (
        <div
          aria-hidden
          data-layer="hud-live-visual-backdrop"
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: [
              `radial-gradient(circle at 50% 48%, ${accent === "crimson" ? "rgba(198,40,40,0.22)" : "rgba(212,175,55,0.20)"} 0%, transparent 56%)`,
              "repeating-linear-gradient(-45deg, rgba(242,239,233,0.03) 0px, rgba(242,239,233,0.03) 2px, transparent 2px, transparent 24px)",
            ].join(", "),
            pointerEvents: "none",
          }}
        />
      )}

      {comparisonData?.sideALabel && comparisonData?.sideBLabel ? (
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "relative",
            zIndex: 2,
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
              img: comparisonData.sideAMediaPath || cutoutUrl || null,
              isPositive: comparisonData.positiveSide === "A",
              color: comparisonData.positiveSide === "A" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson,
              pct: comparisonData.positiveSide === "A" ? 90 : 42,
            },
            {
              label: comparisonData.sideBLabel,
              text: comparisonData.sideBText || "",
              img: comparisonData.sideBMediaPath || fallbackMediaUrl || null,
              isPositive: comparisonData.positiveSide === "B",
              color: comparisonData.positiveSide === "B" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson,
              pct: comparisonData.positiveSide === "B" ? 90 : 42,
            },
          ].map((side, i) => (
            <div
              key={i}
              style={{
                position: "relative",
                padding: "28px 30px",
                backgroundColor: "rgba(20, 23, 29, 0.92)",
                backgroundImage:
                  "radial-gradient(circle, rgba(242,239,233,0.07) 1.2px, transparent 1.6px)",
                backgroundSize: "18px 18px",
                border: `2px solid ${side.color}`,
                borderRight: `8px solid ${side.color}`,
                boxShadow: "0 20px 48px rgba(0,0,0,0.72)",
                transform: `translate3d(0px, ${((1 - enter) * (i === 0 ? -24 : 24)).toFixed(1)}px, 0px)`,
                opacity: enter,
                overflow: "hidden",
              }}
            >
              {/* Visual cutout / icon anchor inside each comparison panel */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 14,
                  marginBottom: 14,
                }}
              >
                <div
                  style={{
                    width: 62,
                    height: 62,
                    borderRadius: 10,
                    backgroundColor: side.isPositive ? "rgba(212,175,55,0.16)" : "rgba(198,40,40,0.18)",
                    border: `1.5px solid ${side.color}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                    flexShrink: 0,
                  }}
                >
                  {side.img ? (
                    <SafeImg
                      src={side.img}
                      alt={side.label}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: /_cutout\.png(?:[?#]|$)/i.test(side.img) ? "contain" : "cover",
                      }}
                    />
                  ) : side.isPositive ? (
                    <svg width="32" height="32" viewBox="0 0 36 36" aria-hidden>
                      <path d="M7 18 L15 26 L29 10" fill="none" stroke={COLLAGE_PALETTE.gold} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg width="32" height="32" viewBox="0 0 36 36" aria-hidden>
                      <path d="M10 10 L26 26 M26 10 L10 26" fill="none" stroke={COLLAGE_PALETTE.crimsonBright} strokeWidth="4" strokeLinecap="round" />
                    </svg>
                  )}
                </div>
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 16,
                    fontWeight: 800,
                    color: side.color,
                    padding: "4px 12px",
                    border: `1px solid ${side.color}`,
                    backgroundColor: "rgba(14,16,20,0.68)",
                  }}
                >
                  {side.isPositive ? "المسار الصحيح" : "الفخ"}
                </span>
              </div>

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

              {!side.isPositive ? (
                <HandCrossX
                  color="crimson"
                  startFrame={Math.round(0.45 * safeFps)}
                  drawFrames={Math.round(0.32 * safeFps)}
                  strokeWidth={9}
                  width={90}
                  height={90}
                  style={{
                    position: "absolute",
                    left: 18,
                    bottom: 16,
                    opacity: 0.42,
                  }}
                />
              ) : null}
            </div>
          ))}
        </div>
      ) : metric ? (
        <div
          style={{
            position: "relative",
            zIndex: 2,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: isLandscape ? 24 : 28,
            width: "100%",
            maxWidth: isLandscape ? 1120 : 940,
            paddingInline: isLandscape ? 48 : 40,
            boxSizing: "border-box",
            overflow: "visible",
            transform: `scale(${(0.84 + enter * 0.16).toFixed(4)})`,
          }}
        >
          <div
            style={{
              position: "relative",
              width: radius * 2 + 56,
              height: radius * 2 + 56,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              overflow: "visible",
            }}
          >
            <svg
              width={radius * 2 + 56}
              height={radius * 2 + 56}
              viewBox={`0 0 ${radius * 2 + 56} ${radius * 2 + 56}`}
              style={{ position: "absolute", inset: 0, overflow: "visible" }}
            >
              <circle
                cx={radius + 28}
                cy={radius + 28}
                r={radius}
                fill="rgba(14, 16, 20, 0.80)"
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
            <HandCircle
              color={accent}
              startFrame={Math.round(0.28 * safeFps)}
              drawFrames={Math.round(0.55 * safeFps)}
              strokeWidth={4}
              style={{
                position: "absolute",
                inset: -16,
                width: "calc(100% + 32px)",
                height: "calc(100% + 32px)",
                opacity: 0.48,
              }}
            />
            <div
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                textAlign: "center",
                paddingInline: 24,
                overflow: "visible",
              }}
            >
              <span
                dir="ltr"
                data-metric-value="true"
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
                {`${metric.prefix}${Math.round(currentVal).toLocaleString("en-US")}${metric.suffix}`}
              </span>
            </div>
          </div>
          {metric.unitLabel ? (
            <div
              dir="rtl"
              lang="ar"
              data-metric-unit="true"
              style={{
                boxSizing: "border-box",
                maxWidth: "100%",
                paddingBlock: 10,
                paddingInline: 32,
                backgroundColor: "rgba(14, 16, 20, 0.86)",
                border: `1.5px solid ${accentHex}`,
                borderRight: `6px solid ${accentHex}`,
                overflow: "visible",
                textAlign: "center",
              }}
            >
              <span
                dir="rtl"
                lang="ar"
                style={{
                  display: "inline-block",
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: isLandscape ? 28 : 34,
                  fontWeight: 800,
                  color: accentHex,
                  lineHeight: 1.42,
                  whiteSpace: "normal",
                  overflowWrap: "break-word",
                  paddingInline: 8,
                }}
              >
                {metric.unitLabel}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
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

  const clean = String(stampText || "").replace(/\s+/g, " ").trim();
  // Hard editorial safety cap: stamps must be <= 2 words and <= 14 chars
  if (!clean || clean.split(/\s+/).length > 2 || clean.length > 14) return null;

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
  const stampBoil = usePaperBoil(localFrame, `stamp-${clean}`);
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
        transform: `translate3d(${stampBoil.offsetX.toFixed(2)}px, ${stampBoil.offsetY.toFixed(2)}px, 0px) rotate(${(-11 + stampBoil.rotateDeg).toFixed(2)}deg) scale(${scale.toFixed(4)})`,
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

export interface WordSyncedPercentBadgeProps {
  /** Spoken percentage value (e.g., 90 for "90%" / "تسعين بالمائة") */
  value: number;
  /** Exact spoken word/token triggering pop-in (e.g., "تسعين" or "90") */
  triggerPhrase?: string;
  /** Optional concise Arabic unit/context label */
  label?: string;
  sceneWords?: ReadonlyArray<WordTiming>;
  sceneStartFrame?: number;
  durationFrames: number;
  accent?: "gold" | "crimson";
}

/**
 * Resolves exact local frame where a spoken percentage HUD badge should pop in.
 */
export function resolvePercentTriggerFrame(
  triggerPhrase: string | undefined,
  sceneWords: ReadonlyArray<WordTiming>,
  sceneStartFrame: number,
  durationFrames: number,
  fps: number,
): number {
  const safeFps = Math.max(1, fps);
  const targetNorm = normalizeArabicToken(triggerPhrase || "");
  if (targetNorm.length >= 2 && sceneWords.length > 0) {
    for (const sw of sceneWords) {
      const wn = normalizeArabicToken(sw.word);
      if (wn && (wn === targetNorm || wn.includes(targetNorm) || targetNorm.includes(wn))) {
        return Math.max(0, sw.startFrame - sceneStartFrame);
      }
    }
    for (const sw of sceneWords) {
      const wn = normalizeArabicToken(sw.word);
      if (wn && (wn.includes("بالمئ") || wn.includes("بالمائ") || /\d+%/.test(sw.word))) {
        return Math.max(0, sw.startFrame - sceneStartFrame);
      }
    }
  }
  return Math.min(
    Math.max(4, Math.round(0.28 * safeFps)),
    Math.max(0, Math.floor(durationFrames * 0.18)),
  );
}

/**
 * Compact, non-obstructive word-synced gold counter badge composited OVER live collage stages
 * whenever narration speaks an explicit percentage (e.g. `90%`, `تسعين بالمائة`).
 */
export const WordSyncedPercentBadge: React.FC<WordSyncedPercentBadgeProps> = ({
  value,
  triggerPhrase,
  label = "",
  sceneWords = [],
  sceneStartFrame = 0,
  durationFrames,
  accent = "gold",
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const safeVal = Number.isFinite(value) && value > 0 ? Math.min(100, value) : 0;
  if (safeVal <= 0) return null;

  const triggerFrame = resolvePercentTriggerFrame(
    triggerPhrase,
    sceneWords,
    sceneStartFrame,
    durationFrames,
    safeFps,
  );
  if (localFrame < triggerFrame) return null;

  const dt = localFrame - triggerFrame;
  const enter = spring({
    frame: dt,
    fps: safeFps,
    config: { damping: 12, stiffness: 280, mass: 0.6 },
  });
  const countT = interpolate(dt, [0, Math.max(10, Math.round(0.55 * safeFps))], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const displayedVal = Math.round(safeVal * countT);
  const badgeColor = accent === "crimson" ? COLLAGE_PALETTE.goldBright : COLLAGE_PALETTE.gold;
  const radius = isLandscape ? 32 : 36;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ * (1 - (safeVal / 100) * countT);

  return (
    <div
      data-component="WordSyncedPercentBadge"
      data-metric-percent={`${Math.round(safeVal)}%`}
      dir="rtl"
      lang="ar"
      style={{
        position: "absolute",
        top: isLandscape ? 104 : 256,
        right: isLandscape ? 64 : 56,
        zIndex: 43,
        pointerEvents: "none",
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: isLandscape ? "12px 20px" : "14px 22px",
        backgroundColor: "rgba(14, 16, 20, 0.94)",
        border: `2px solid ${badgeColor}`,
        borderRight: `6px solid ${badgeColor}`,
        boxShadow: "0 16px 38px rgba(0, 0, 0, 0.78)",
        transform: `translate3d(0px, ${((1 - enter) * -18).toFixed(1)}px, 0px) scale(${(0.84 + enter * 0.16).toFixed(4)})`,
        opacity: Math.min(1, enter * 1.4),
      }}
    >
      <div
        style={{
          position: "relative",
          width: radius * 2 + 12,
          height: radius * 2 + 12,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <svg
          width={radius * 2 + 12}
          height={radius * 2 + 12}
          viewBox={`0 0 ${radius * 2 + 12} ${radius * 2 + 12}`}
          style={{ position: "absolute", inset: 0 }}
        >
          <circle
            cx={radius + 6}
            cy={radius + 6}
            r={radius}
            fill="none"
            stroke="rgba(242, 239, 233, 0.16)"
            strokeWidth="7"
          />
          <circle
            cx={radius + 6}
            cy={radius + 6}
            r={radius}
            fill="none"
            stroke={badgeColor}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${radius + 6} ${radius + 6})`}
          />
        </svg>
        <span
          dir="ltr"
          data-percent-value="true"
          style={{
            unicodeBidi: "isolate",
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: isLandscape ? 21 : 23,
            fontWeight: 900,
            color: badgeColor,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {`${displayedVal}%`}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: isLandscape ? 22 : 24,
            fontWeight: 800,
            color: COLLAGE_PALETTE.textPrimary,
            lineHeight: 1.2,
          }}
        >
          {label || "نسبة تلقائية"}
        </span>
        <span
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: isLandscape ? 15 : 17,
            fontWeight: 700,
            color: badgeColor,
            lineHeight: 1.2,
          }}
        >
          مؤشر موثق
        </span>
      </div>
    </div>
  );
};
