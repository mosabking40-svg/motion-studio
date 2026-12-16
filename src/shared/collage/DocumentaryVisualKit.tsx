import React, { useMemo } from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ATHAR_PALETTE } from "../../visual_engine/theme";
import { ARABIC_FONT_FAMILIES, findPhraseFrameSpan } from "./ArabicKineticText";
import { formatRtlStatText, tokenizeBidiStatSegments } from "../../visual_engine/tokens";
import type { VisualBeatChartPoint, VisualBeatSpec, VideoSceneSpec, WordTiming } from "./types";

const formatBidiText = (raw: string): React.ReactNode =>
  tokenizeBidiStatSegments(raw).map((seg, idx) =>
    seg.isNumericLtr ? (
      <span
        key={`num-${idx}`}
        dir="ltr"
        style={{ unicodeBidi: "isolate", display: "inline-block" }}
      >
        {seg.text}
      </span>
    ) : (
      <React.Fragment key={`txt-${idx}`}>{seg.text}</React.Fragment>
    ),
  );

/**
 * Animated SVG Escalating Line & Peak Curve (`AnimatedChartBeat`).
 * Uses strict Athar Quiet Luxury tokens (#0A0B0D, #121417, #C9A86A, #F5E6C4, #E04F33).
 */
export const AnimatedChartBeat: React.FC<{
  title?: string;
  subtitle?: string;
  points?: VisualBeatChartPoint[];
  accentColor?: "gold" | "crimson";
  localFrame: number;
  durationFrames: number;
}> = ({
  title = "مسار التصاعد الرقمي",
  subtitle,
  points,
  accentColor = "crimson",
  localFrame,
  durationFrames,
}) => {
  const { fps } = useVideoConfig();
  const safePoints: VisualBeatChartPoint[] = useMemo(() => {
    if (points && points.length >= 2) return points.slice(0, 6);
    return [
      { label: "البداية", value: 12, displayValue: "20K£" },
      { label: "المرحلة الثانية", value: 44, displayValue: "208M£" },
      { label: "نقطة الكسر", value: 96, displayValue: "827M£", highlight: true },
    ];
  }, [points]);

  const strokeDraw = interpolate(
    localFrame,
    [0, Math.max(18, Math.round(durationFrames * 0.55))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const cardEnter = spring({
    frame: Math.max(0, localFrame),
    fps,
    config: { damping: 16, stiffness: 165 },
  });

  const W = 560;
  const H = 260;
  const padX = 56;
  const padY = 38;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;

  const maxVal = Math.max(1, ...safePoints.map((p) => p.value));
  const minVal = Math.min(0, ...safePoints.map((p) => p.value));
  const range = Math.max(1, maxVal - minVal);

  const coords = safePoints.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, safePoints.length - 1)) * plotW;
    const y = padY + plotH - ((pt.value - minVal) / range) * plotH;
    return { x, y, ...pt };
  });

  const pathD = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaD = `${pathD} L ${coords[coords.length - 1].x.toFixed(1)} ${(padY + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padY + plotH).toFixed(1)} Z`;

  const mainStroke = accentColor === "gold" ? ATHAR_PALETTE.gold : ATHAR_PALETTE.redInk;
  const highlightInk = "#F5E6C4";
  const lastPt = coords[coords.length - 1];

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        width: "100%",
        padding: "24px 26px",
        borderRadius: 12,
        backgroundColor: "#121417",
        border: `1.5px solid rgba(201, 168, 106, 0.36)`,
        borderTop: `3px solid ${mainStroke}`,
        boxShadow: "0 24px 52px rgba(0, 0, 0, 0.85)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        opacity: cardEnter,
        transform: `translate3d(0px, ${((1 - cardEnter) * 18).toFixed(1)}px, 0px)`,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: 28,
            fontWeight: 700,
            color: ATHAR_PALETTE.editorialInk,
          }}
        >
          {formatBidiText(title)}
        </div>
        {subtitle ? (
          <div
            style={{
              padding: "4px 12px",
              borderRadius: 6,
              backgroundColor: "rgba(224, 79, 51, 0.16)",
              border: `1px solid ${ATHAR_PALETTE.redInk}`,
              color: "#F5E6C4",
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: 16,
              fontWeight: 700,
            }}
          >
            {formatBidiText(subtitle)}
          </div>
        ) : null}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
        <defs>
          <linearGradient id="chartAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={mainStroke} stopOpacity={0.34} />
            <stop offset="100%" stopColor={mainStroke} stopOpacity={0.02} />
          </linearGradient>
        </defs>

        {[0, 0.33, 0.66, 1].map((frac, idx) => {
          const gy = padY + plotH * frac;
          return (
            <line
              key={idx}
              x1={padX}
              y1={gy}
              x2={padX + plotW}
              y2={gy}
              stroke="rgba(243, 240, 232, 0.1)"
              strokeDasharray="5 6"
              strokeWidth={1.2}
            />
          );
        })}

        <path d={areaD} fill="url(#chartAreaGrad)" opacity={strokeDraw} />
        <path
          d={pathD}
          pathLength={1}
          fill="none"
          stroke={mainStroke}
          strokeWidth={4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="1 1"
          strokeDashoffset={Math.max(0, 1 - strokeDraw)}
        />

        {coords.map((pt, idx) => {
          const threshold = idx / Math.max(1, coords.length - 1);
          const visible = strokeDraw >= threshold * 0.92;
          const isPeak = pt.highlight || idx === coords.length - 1;
          return visible ? (
            <g key={idx}>
              {isPeak ? (
                <circle cx={pt.x} cy={pt.y} r={16} fill={mainStroke} opacity={0.22} />
              ) : null}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isPeak ? 8 : 5.5}
                fill={isPeak ? mainStroke : ATHAR_PALETTE.gold}
                stroke={ATHAR_PALETTE.charcoal}
                strokeWidth={2}
              />
              <text
                x={pt.x}
                y={pt.y - 16}
                textAnchor="middle"
                fill={isPeak ? highlightInk : ATHAR_PALETTE.editorialInk}
                fontFamily={ARABIC_FONT_FAMILIES.body}
                fontSize={isPeak ? 20 : 16}
                fontWeight={700}
              >
                {pt.displayValue || String(pt.value)}
              </text>
              <text
                x={pt.x}
                y={padY + plotH + 26}
                textAnchor="middle"
                fill={ATHAR_PALETTE.mutedInk}
                fontFamily={ARABIC_FONT_FAMILIES.body}
                fontSize={15}
                fontWeight={600}
              >
                {pt.label}
              </text>
            </g>
          ) : null;
        })}
        {strokeDraw > 0.95 ? (
          <circle cx={lastPt.x} cy={lastPt.y} r={22} fill="none" stroke={ATHAR_PALETTE.gold} strokeOpacity={0.45} strokeWidth={2} />
        ) : null}
      </svg>
    </div>
  );
};

/**
 * Rapid Eased Counter (`RapidCounterBeat`) with currency conversion badge & dramatic tick reveal.
 */
export const RapidCounterBeat: React.FC<{
  fromValue?: number;
  toValue?: number;
  valueLabel?: string;
  currencyNote?: string;
  title?: string;
  localFrame: number;
  durationFrames: number;
}> = ({
  fromValue = 0,
  toValue = 827,
  valueLabel = "مليون جنيه إسترليني",
  currencyNote,
  title = "حجم الخسارة المتراكمة",
  localFrame,
  durationFrames,
}) => {
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, localFrame),
    fps,
    config: { damping: 14, stiffness: 165 },
  });
  const countProgress = interpolate(
    localFrame,
    [0, Math.max(18, Math.round(durationFrames * 0.58))],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.cubic),
    },
  );
  const currentNum = Math.round(fromValue + (toValue - fromValue) * countProgress);
  const formatted = currentNum.toLocaleString("en-US");

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        width: "100%",
        padding: "28px 30px",
        borderRadius: 12,
        backgroundColor: "#121417",
        backgroundImage: "radial-gradient(circle at 50% 45%, rgba(224, 79, 51, 0.14) 0%, transparent 66%)",
        border: `2px solid rgba(201, 168, 106, 0.44)`,
        borderRight: `7px solid ${ATHAR_PALETTE.redInk}`,
        boxShadow: "0 26px 56px rgba(0, 0, 0, 0.86)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        gap: 14,
        opacity: enter,
        scale: `${(0.92 + enter * 0.08).toFixed(4)}`,
      }}
    >
      <div
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 22,
          fontWeight: 700,
          color: ATHAR_PALETTE.gold,
        }}
      >
        {formatBidiText(title)}
      </div>

      <div
        dir="ltr"
        style={{
          unicodeBidi: "isolate",
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: formatted.length > 6 ? 68 : 84,
          fontWeight: 700,
          lineHeight: 1.05,
          color: ATHAR_PALETTE.editorialInk,
          fontVariantNumeric: "tabular-nums",
          textShadow: "0 6px 24px rgba(224, 79, 51, 0.4)",
        }}
      >
        {formatted}
      </div>

      <div
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: 28,
          fontWeight: 700,
          color: "#F5E6C4",
        }}
      >
        {formatBidiText(formatRtlStatText(valueLabel, "rtl"))}
      </div>

      {currencyNote ? (
        <div
          style={{
            padding: "6px 18px",
            borderRadius: 999,
            backgroundColor: "rgba(201, 168, 106, 0.14)",
            border: `1px solid ${ATHAR_PALETTE.gold}`,
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: 20,
            fontWeight: 700,
            color: "#F5E6C4",
          }}
        >
          {formatBidiText(currencyNote)}
        </div>
      ) : null}
    </div>
  );
};

/**
 * Dark Luxury Geo-Vector Map Route (`MapRouteBeat`) connecting two documentary locations.
 */
export const MapRouteBeat: React.FC<{
  fromLocation?: string;
  toLocation?: string;
  dateStamp?: string;
  title?: string;
  localFrame: number;
  durationFrames: number;
}> = ({
  fromLocation = "لندن",
  toLocation = "سنغافورة",
  dateStamp = "1992 – 1995",
  title = "مسار الأزمة الجغرافي",
  localFrame,
  durationFrames,
}) => {
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, localFrame),
    fps,
    config: { damping: 15, stiffness: 160 },
  });
  const arcProgress = interpolate(
    localFrame,
    [0, Math.max(20, Math.round(durationFrames * 0.55))],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) },
  );
  const pulse = 1 + Math.sin((localFrame / Math.max(1, fps)) * 5) * 0.18;

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        width: "100%",
        padding: "24px 26px",
        borderRadius: 12,
        backgroundColor: "#121417",
        backgroundImage: [
          "linear-gradient(to right, rgba(201, 168, 106, 0.05) 1px, transparent 1px)",
          "linear-gradient(to bottom, rgba(201, 168, 106, 0.05) 1px, transparent 1px)",
        ].join(", "),
        backgroundSize: "36px 36px",
        border: `1.5px solid rgba(201, 168, 106, 0.42)`,
        boxShadow: "0 24px 52px rgba(0, 0, 0, 0.85)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        opacity: enter,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div
          style={{
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: 26,
            fontWeight: 700,
            color: ATHAR_PALETTE.gold,
          }}
        >
          {formatBidiText(title)}
        </div>
        {dateStamp ? (
          <div
            dir="ltr"
            style={{
              unicodeBidi: "isolate",
              padding: "4px 12px",
              borderRadius: 6,
              backgroundColor: "rgba(224, 79, 51, 0.16)",
              border: `1px solid ${ATHAR_PALETTE.redInk}`,
              color: "#F5E6C4",
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: 17,
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {dateStamp}
          </div>
        ) : null}
      </div>

      <svg viewBox="0 0 540 210" style={{ width: "100%", height: "auto" }}>
        {/* Stylized continental backdrop contours */}
        <path
          d="M 48 64 Q 108 32 162 62 T 232 95 T 142 156 T 55 120 Z"
          fill="rgba(243, 240, 232, 0.06)"
          stroke="rgba(201, 168, 106, 0.25)"
          strokeWidth={1.2}
        />
        <path
          d="M 308 72 Q 375 45 458 76 T 492 152 T 378 172 T 302 128 Z"
          fill="rgba(243, 240, 232, 0.06)"
          stroke="rgba(201, 168, 106, 0.25)"
          strokeWidth={1.2}
        />

        {/* Animated parabolic trajectory arc */}
        <path
          d="M 118 96 Q 270 18 424 128"
          pathLength={1}
          fill="none"
          stroke={ATHAR_PALETTE.redInk}
          strokeWidth={3.5}
          strokeDasharray="1 1"
          strokeDashoffset={Math.max(0, 1 - arcProgress)}
          strokeLinecap="round"
        />

        {/* Origin pin (Right/London or start node) */}
        <circle cx={118} cy={96} r={14 * pulse} fill={ATHAR_PALETTE.gold} opacity={0.2} />
        <circle cx={118} cy={96} r={7.5} fill={ATHAR_PALETTE.gold} stroke={ATHAR_PALETTE.charcoal} strokeWidth={2} />
        <text
          x={118}
          y={136}
          textAnchor="middle"
          fill={ATHAR_PALETTE.editorialInk}
          fontFamily={ARABIC_FONT_FAMILIES.display}
          fontSize={22}
          fontWeight={700}
        >
          {fromLocation}
        </text>

        {/* Destination pin */}
        {arcProgress > 0.65 ? (
          <>
            <circle cx={424} cy={128} r={16 * pulse} fill={ATHAR_PALETTE.redInk} opacity={0.26} />
            <circle cx={424} cy={128} r={8.5} fill={ATHAR_PALETTE.redInk} stroke="#F5E6C4" strokeWidth={2} />
            <text
              x={424}
              y={166}
              textAnchor="middle"
              fill="#F5E6C4"
              fontFamily={ARABIC_FONT_FAMILIES.display}
              fontSize={22}
              fontWeight={700}
            >
              {toLocation}
            </text>
          </>
        ) : null}
      </svg>
    </div>
  );
};

/**
 * Animated Decision Cycle / Mechanism Flowchart (`DecisionFlowBeat`).
 * Eliminates dead screen voids by revealing interlocking behavioral nodes progressively.
 */
export const DecisionFlowBeat: React.FC<{
  title?: string;
  steps?: string[];
  localFrame: number;
  durationFrames: number;
}> = ({
  title = "دورة التصعيد النفسية",
  steps,
  localFrame,
  durationFrames,
}) => {
  const { fps } = useVideoConfig();
  const resolvedSteps =
    steps && steps.length >= 2
      ? steps.slice(0, 4)
      : ["خسارة أولى", "إنكار ومضاعفة", "تزوير الأرقام", "انهيار كامل"];
  const stepInterval = Math.max(8, Math.round(durationFrames / (resolvedSteps.length + 0.5)));

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        width: "100%",
        padding: "24px 26px",
        borderRadius: 12,
        backgroundColor: "#121417",
        border: `1.5px solid rgba(201, 168, 106, 0.4)`,
        boxShadow: "0 24px 52px rgba(0, 0, 0, 0.85)",
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.display,
          fontSize: 27,
          fontWeight: 700,
          color: ATHAR_PALETTE.gold,
          borderBottom: "1px solid rgba(201, 168, 106, 0.24)",
          paddingBottom: 8,
        }}
      >
        {formatBidiText(title)}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {resolvedSteps.map((step, idx) => {
          const trigger = idx * Math.round(stepInterval * 0.55);
          const pop = spring({
            frame: Math.max(0, localFrame - trigger),
            fps,
            config: { damping: 14, stiffness: 170 },
          });
          const isTerminal = idx === resolvedSteps.length - 1;
          return (
            <React.Fragment key={idx}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "12px 18px",
                  borderRadius: 8,
                  backgroundColor: isTerminal ? "rgba(224, 79, 51, 0.16)" : "rgba(22, 25, 30, 0.92)",
                  border: `1.5px solid ${isTerminal ? ATHAR_PALETTE.redInk : "rgba(201, 168, 106, 0.32)"}`,
                  opacity: pop,
                  transform: `translate3d(${((1 - pop) * 24).toFixed(1)}px, 0px, 0px)`,
                }}
              >
                <span
                  dir="ltr"
                  style={{
                    unicodeBidi: "isolate",
                    minWidth: 32,
                    height: 32,
                    borderRadius: "50%",
                    backgroundColor: isTerminal ? ATHAR_PALETTE.redInk : ATHAR_PALETTE.gold,
                    color: ATHAR_PALETTE.charcoal,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 18,
                    fontWeight: 700,
                  }}
                >
                  {idx + 1}
                </span>
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 23,
                    fontWeight: 700,
                    color: isTerminal ? "#F5E6C4" : ATHAR_PALETTE.editorialInk,
                  }}
                >
                  {formatBidiText(step)}
                </span>
              </div>
              {idx < resolvedSteps.length - 1 ? (
                <div
                  style={{
                    alignSelf: "center",
                    width: 2,
                    height: 12,
                    backgroundColor: ATHAR_PALETTE.gold,
                    opacity: pop * 0.65,
                  }}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Beat-Synced Archival Newspaper / Keyword Callout Pop-In (`KeywordCalloutOverlay`).
 */
export const KeywordCalloutOverlay: React.FC<{
  badge: string;
  keyword?: string;
  color?: "gold" | "crimson";
  localFrame: number;
}> = ({ badge, keyword, color = "crimson", localFrame }) => {
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, localFrame),
    fps,
    config: { damping: 13, stiffness: 200 },
  });
  const borderAccent = color === "gold" ? ATHAR_PALETTE.gold : ATHAR_PALETTE.redInk;

  return (
    <div
      dir="rtl"
      lang="ar"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 18px",
        borderRadius: 8,
        backgroundColor: "rgba(18, 20, 23, 0.96)",
        border: `1.5px solid ${borderAccent}`,
        borderRight: `6px solid ${borderAccent}`,
        boxShadow: "0 14px 32px rgba(0, 0, 0, 0.85)",
        opacity: enter,
        transform: `translate3d(0px, ${((1 - enter) * 14).toFixed(1)}px, 0px) scale(${(0.92 + enter * 0.08).toFixed(4)})`,
      }}
    >
      {keyword ? (
        <span
          dir="ltr"
          style={{
            unicodeBidi: "isolate",
            padding: "3px 10px",
            borderRadius: 4,
            backgroundColor: borderAccent,
            color: color === "gold" ? ATHAR_PALETTE.charcoal : ATHAR_PALETTE.editorialInk,
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: 18,
            fontWeight: 700,
          }}
        >
          {keyword}
        </span>
      ) : null}
      <span
        style={{
          fontFamily: ARABIC_FONT_FAMILIES.body,
          fontSize: 20,
          fontWeight: 700,
          color: ATHAR_PALETTE.editorialInk,
        }}
      >
        {formatBidiText(badge)}
      </span>
    </div>
  );
};

/**
 * Resolves the active `VisualBeatSpec` for a scene at the current local frame,
 * guaranteeing a visual transformation or callout every 2.5-5 seconds across long scenes.
 */
export const useActiveVisualBeat = (
  scene: VideoSceneSpec,
  sceneWords: WordTiming[],
  sceneStartFrame: number,
  sceneDurationFrames: number,
): {
  activeBeat: VisualBeatSpec | null;
  beatIndex: number;
  beatLocalFrame: number;
  beatDurationFrames: number;
  totalBeats: number;
} => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const normalizedBeats: Array<VisualBeatSpec & { startLocalFrame: number; durFrames: number }> = useMemo(() => {
    const raw = Array.isArray(scene.visual_beats) ? scene.visual_beats : [];
    const beats: VisualBeatSpec[] = raw.length > 0 ? raw : [];
    if (beats.length === 0) {
      return [];
    }
    const count = beats.length;
    const minBeatFrames = Math.max(Math.round(2.4 * fps), Math.round(sceneDurationFrames / Math.max(1, count)));
    const out: Array<VisualBeatSpec & { startLocalFrame: number; durFrames: number }> = [];

    for (let i = 0; i < count; i++) {
      const b = beats[i];
      let startF = Math.round(((b.at_progress ?? b.startFraction ?? i / count) || 0) * sceneDurationFrames);
      const cueTxt = b.cue_phrase || b.triggerPhrase;
      if (cueTxt && sceneWords.length > 0) {
        const span = findPhraseFrameSpan(
          cueTxt,
          sceneWords,
          sceneStartFrame,
          sceneDurationFrames,
          i / count,
          undefined,
          fps,
        );
        startF = Math.max(0, span.startFrame - sceneStartFrame);
      }
      if (i === 0) startF = 0;
      else startF = Math.max(out[i - 1].startLocalFrame + Math.min(Math.round(2.0 * fps), Math.round(sceneDurationFrames / count)), startF);
      startF = Math.min(Math.max(0, sceneDurationFrames - Math.round(1.2 * fps)), startF);
      out.push({ ...b, startLocalFrame: startF, durFrames: minBeatFrames });
    }
    for (let i = 0; i < out.length; i++) {
      const endF = i < out.length - 1 ? out[i + 1].startLocalFrame : sceneDurationFrames;
      out[i].durFrames = Math.max(12, endF - out[i].startLocalFrame);
    }
    return out;
  }, [scene.visual_beats, sceneWords, sceneStartFrame, sceneDurationFrames, fps]);

  if (normalizedBeats.length === 0) {
    return {
      activeBeat: null,
      beatIndex: -1,
      beatLocalFrame: frame,
      beatDurationFrames: sceneDurationFrames,
      totalBeats: 0,
    };
  }

  let idx = 0;
  for (let i = normalizedBeats.length - 1; i >= 0; i--) {
    if (frame >= normalizedBeats[i].startLocalFrame) {
      idx = i;
      break;
    }
  }
  const active = normalizedBeats[idx];
  return {
    activeBeat: active,
    beatIndex: idx,
    beatLocalFrame: Math.max(0, frame - active.startLocalFrame),
    beatDurationFrames: active.durFrames,
    totalBeats: normalizedBeats.length,
  };
};
