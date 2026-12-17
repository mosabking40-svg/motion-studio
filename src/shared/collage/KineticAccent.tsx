import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { useTheme } from "./ThemeContext";
import {
  containsArabicScript,
  formatCounterStatNumber,
  formatRtlStatText,
  tokenizeBidiStatSegments,
} from "../../visual_engine/tokens";
import type { KineticAccentSpec } from "./types";

export interface KineticAccentProps {
  spec: KineticAccentSpec;
  sceneDurationFrames: number;
  surface?: "dark" | "light";
}

/**
 * Animated editorial micro-visuals synced to speech:
 * - Rising counter/stat (e.g. 1% -> 37x rolling upward cleanly)
 * - Animated editorial timeline ticks
 * - Subtle pulsing editorial callout badge
 */
export const KineticAccent: React.FC<KineticAccentProps> = ({
  spec,
  sceneDurationFrames,
  surface = "dark",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();

  const atProgress = spec.atProgress ?? 0.28;
  const minStartF = Math.max(3, Math.round(0.13 * fps));
  const leadSpringF = Math.round(0.2 * fps);
  const startFrame = Math.max(minStartF, Math.round(atProgress * sceneDurationFrames));
  const enter = spring({
    frame: Math.max(0, frame - startFrame + leadSpringF),
    fps,
    config: { damping: 14, stiffness: 160, mass: 0.75 },
  });

  if (enter <= 0.01) return null;

  const isLight = surface === "light";
  const cardBg = isLight ? "rgba(15, 14, 13, 0.94)" : "rgba(15, 14, 13, 0.88)";
  const gold = palette.gold;
  const parchment = palette.parchment;

  if (spec.type === "counter") {
    const fromVal = spec.from ?? 1;
    const toVal = spec.to ?? 37;
    const rollFrames = Math.max(Math.round(0.6 * fps), Math.round((spec.durationSec ?? 1.8) * fps));
    const rollProgress = interpolate(
      frame,
      [startFrame, startFrame + rollFrames],
      [0, 1],
      {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.cubic),
      },
    );
    const currentValue = Math.round(fromVal + (toVal - fromVal) * rollProgress);
    const settlePulse =
      rollProgress >= 0.96
        ? 1 + Math.sin(Math.min(Math.PI, ((frame - (startFrame + rollFrames)) / Math.max(1, fps)) * 10.5)) * 0.045
        : 1;

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 18,
          padding: "12px 26px",
          backgroundColor: cardBg,
          border: `1.5px solid rgba(201, 154, 46, 0.55)`,
          borderBottom: `3px solid ${gold}`,
          borderRadius: 6,
          boxShadow: "0 14px 30px rgba(0,0,0,0.48)",
          opacity: enter,
          translate: `0px ${((1 - enter) * 14).toFixed(1)}px`,
          scale: `${Math.max(1, settlePulse).toFixed(4)}`,
        }}
      >
        {(() => {
          const formattedVal = formatCounterStatNumber(
            currentValue,
            fromVal,
            toVal,
            spec.label || "",
            spec.prefix ?? "",
          );
          const counterStr = formatRtlStatText(
            `${spec.prefix ?? ""}${formattedVal}${spec.suffix ?? ""}`,
            "rtl",
          );
          const counterHasArabic = containsArabicScript(counterStr);
          const segs = counterHasArabic ? tokenizeBidiStatSegments(counterStr) : null;
          return (
            <span
              dir={counterHasArabic ? "rtl" : "ltr"}
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 38,
                fontWeight: 700,
                color: gold,
                fontVariantNumeric: "tabular-nums",
                lineHeight: 1.1,
                unicodeBidi: "isolate",
              }}
            >
              {segs
                ? segs.map((seg, idx) =>
                    seg.isNumericLtr ? (
                      <span
                        key={`kac-${idx}`}
                        dir="ltr"
                        style={{ unicodeBidi: "isolate", display: "inline-block" }}
                      >
                        {seg.text}
                      </span>
                    ) : (
                      <React.Fragment key={`kat-${idx}`}>{seg.text}</React.Fragment>
                    ),
                  )
                : counterStr}
            </span>
          );
        })()}

        {spec.label ? (
          <>
            <span
              style={{
                width: 1.5,
                height: 28,
                backgroundColor: "rgba(243, 239, 230, 0.25)",
              }}
            />
            <span
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontSize: 28,
                fontWeight: 600,
                color: parchment,
              }}
            >
              {spec.label}
            </span>
          </>
        ) : null}
      </div>
    );
  }

  if (spec.type === "timeline") {
    const ticks =
      spec.ticks && spec.ticks.length > 0
        ? spec.ticks
        : ["يوم ١", "يوم ٣٠", "يوم ١٨٠", "يوم ٣٦٥"];
    const spanFrames = Math.max(24, Math.round((spec.durationSec ?? 2.4) * fps));
    const lineProgress = interpolate(
      frame,
      [startFrame, startFrame + spanFrames],
      [0, 1],
      {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
        easing: Easing.out(Easing.quad),
      },
    );

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          width: "100%",
          maxWidth: 740,
          padding: "14px 22px",
          backgroundColor: cardBg,
          border: "1px solid rgba(201, 154, 46, 0.42)",
          borderRadius: 6,
          boxShadow: "0 12px 26px rgba(0,0,0,0.45)",
          opacity: enter,
          translate: `0px ${((1 - enter) * 14).toFixed(1)}px`,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {spec.label ? (
          <div
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: 24,
              fontWeight: 600,
              color: gold,
              textAlign: "center",
            }}
          >
            {spec.label}
          </div>
        ) : null}

        <div style={{ position: "relative", width: "100%", paddingTop: 10 }}>
          {/* Track */}
          <div
            style={{
              position: "absolute",
              top: 16,
              left: 52,
              right: 52,
              height: 3,
              backgroundColor: "rgba(243, 239, 230, 0.16)",
              borderRadius: 2,
            }}
          >
            <div
              style={{
                width: `${(lineProgress * 100).toFixed(1)}%`,
                height: "100%",
                backgroundColor: gold,
                borderRadius: 2,
                marginLeft: "auto",
              }}
            />
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              position: "relative",
              padding: "0 12px",
            }}
          >
            {ticks.map((tick, idx) => {
              const threshold = ticks.length > 1 ? idx / (ticks.length - 1) : 0;
              const active = lineProgress >= threshold - 0.04;
              return (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 6,
                    minWidth: 72,
                  }}
                >
                  <div
                    style={{
                      width: active ? 15 : 11,
                      height: active ? 15 : 11,
                      borderRadius: "50%",
                      backgroundColor: active ? gold : "#262420",
                      border: `2px solid ${active ? parchment : "rgba(243,239,230,0.3)"}`,
                    }}
                  />
                  <span
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontSize: 24,
                      fontWeight: active ? 700 : 500,
                      color: active ? parchment : "rgba(243, 239, 230, 0.45)",
                    }}
                  >
                    {tick}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Subtle pulsing editorial callout badge
  const pulse = 0.72 + 0.28 * Math.sin((frame / Math.max(1, fps)) * 5.2);
  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 24px",
        backgroundColor: cardBg,
        border: `1.5px solid rgba(201, 154, 46, 0.5)`,
        borderRadius: 999,
        opacity: enter,
        translate: `0px ${((1 - enter) * 12).toFixed(1)}px`,
      }}
    >
      <span
        style={{
          width: 10,
          height: 10,
          borderRadius: "50%",
          backgroundColor: gold,
          opacity: pulse,
        }}
      />
      <span
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 28,
          fontWeight: 700,
          color: parchment,
        }}
      >
        {spec.label || `${spec.prefix ?? ""}${spec.to ?? ""}${spec.suffix ?? ""}`}
      </span>
    </div>
  );
};
