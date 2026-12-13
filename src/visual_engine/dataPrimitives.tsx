import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { DossierSurface } from "./tactilePrimitives";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  formatRtlStatText,
  getTypographicHierarchy,
  seededUnit,
  tokenizeBidiStatSegments,
} from "./tokens";

export const RtlBidiStatSpan: React.FC<{
  value: string;
  direction: TextDirection;
  style?: React.CSSProperties;
}> = ({ value, direction, style }) => {
  const formatted = formatRtlStatText(value, direction);
  const hasArabic = direction === "rtl" && containsArabicScript(formatted);
  const segments = hasArabic ? tokenizeBidiStatSegments(formatted) : null;
  return (
    <div
      dir={hasArabic ? "rtl" : "ltr"}
      style={{
        ...style,
        unicodeBidi: "isolate",
      }}
    >
      {segments
        ? segments.map((seg, idx) =>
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
          )
        : formatted}
    </div>
  );
};
import type { SpringMood, TextDirection } from "./types";

/* ============================================================================
 * 1. AnticipatoryOdometer (#13)
 * ============================================================================ */
export interface AnticipatoryOdometerProps {
  value: string;
  label?: string;
  direction: TextDirection;
  accentColor?: string;
  fontSize?: number;
  delayFrames?: number;
  mood?: SpringMood;
}

export const AnticipatoryOdometer: React.FC<AnticipatoryOdometerProps> = ({
  value,
  label,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  fontSize = 86,
  delayFrames = 2,
  mood = "impact",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isArabicLabel = Boolean(label && containsArabicScript(label));

  const spinDur = Math.max(12, Math.round(fps * 0.55));
  const localFrame = Math.max(0, frame - delayFrames);
  const rollProgress = interpolate(localFrame, [0, spinDur], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const snap = spring({
    frame: Math.max(0, localFrame - Math.round(spinDur * 0.45)),
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });

  const rawValue = value.trim();
  if (!rawValue) {
    return label ? (
      <div
        dir={direction}
        style={{
          fontFamily: isArabicLabel ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabicLabel ? 26 : 18,
          fontWeight: 700,
          color: DOSSIER_PALETTE.mutedInk,
          letterSpacing: isArabicLabel ? "0em" : "0.08em",
          textAlign: "center",
        }}
      >
        {label}
      </div>
    ) : null;
  }

  const cleanValue = formatRtlStatText(rawValue, direction);
  const hasArabicUnit = containsArabicScript(cleanValue);
  const segments = tokenizeBidiStatSegments(cleanValue);
  const cellHeight = Math.round(fontSize * 1.15);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 12,
      }}
    >
      <div
        dir={direction === "rtl" && hasArabicUnit ? "rtl" : "ltr"}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: hasArabicUnit ? 10 : 0,
          fontFamily: fonts.dataMono,
          fontSize,
          fontWeight: 700,
          lineHeight: `${cellHeight}px`,
          color: accentColor,
          fontVariantNumeric: "tabular-nums",
          unicodeBidi: "isolate",
          padding: "8px 20px",
          backgroundColor: "rgba(11, 9, 7, 0.85)",
          border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
          transform: `scale(${(0.94 + snap * 0.06).toFixed(4)})`,
        }}
      >
        {segments.map((seg, segIdx) => {
          if (!seg.isNumericLtr) {
            const trimmedSeg = seg.text.trim();
            if (!trimmedSeg) return null;
            return (
              <span
                key={`unit-${segIdx}`}
                dir={containsArabicScript(trimmedSeg) ? "rtl" : "ltr"}
                style={{
                  unicodeBidi: "isolate",
                  fontFamily: containsArabicScript(trimmedSeg) ? fonts.bodySans : fonts.dataMono,
                  fontSize: containsArabicScript(trimmedSeg)
                    ? Math.max(24, Math.round(fontSize * 0.54))
                    : fontSize,
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  opacity: interpolate(rollProgress, [0.4, 1], [0.4, 1], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  }),
                }}
              >
                {trimmedSeg}
              </span>
            );
          }

          return (
            <span
              key={`numgrp-${segIdx}`}
              dir="ltr"
              style={{
                display: "inline-flex",
                alignItems: "center",
                unicodeBidi: "isolate",
              }}
            >
              {seg.text.split("").map((ch, idx) => {
                const isDigit = ch >= "0" && ch <= "9";
                if (!isDigit) {
                  return (
                    <span
                      key={`sym-${segIdx}-${idx}`}
                      style={{
                        opacity: interpolate(rollProgress, [0.4, 1], [0.4, 1], {
                          extrapolateLeft: "clamp",
                          extrapolateRight: "clamp",
                        }),
                      }}
                    >
                      {ch}
                    </span>
                  );
                }

                const targetDigit = Number(ch);
                const extraTurns = 1 + ((segIdx + idx) % 2);
                const totalSteps = extraTurns * 10 + targetDigit;
                const easedRoll = 1 - Math.pow(1 - rollProgress, 3);
                const currentOffsetSteps = easedRoll * totalSteps;
                const reelDigits = Array.from(
                  { length: totalSteps + 1 },
                  (_, step) => step % 10,
                );

                return (
                  <div
                    key={`digit-${segIdx}-${idx}`}
                    style={{
                      height: cellHeight,
                      overflow: "hidden",
                      display: "inline-flex",
                      flexDirection: "column",
                    }}
                  >
                    <div
                      style={{
                        transform: `translate3d(0px, ${(-currentOffsetSteps * cellHeight).toFixed(2)}px, 0px)`,
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      {reelDigits.map((d, rIdx) => (
                        <span
                          key={rIdx}
                          style={{
                            height: cellHeight,
                            display: "block",
                            textAlign: "center",
                          }}
                        >
                          {d}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </span>
          );
        })}
      </div>

      {label ? (
        <div
          dir={direction}
          style={{
            fontFamily: isArabicLabel ? fonts.bodySans : fonts.dataMono,
            fontSize: isArabicLabel ? 20 : 14,
            fontWeight: 600,
            letterSpacing: isArabicLabel ? 0 : "0.1em",
            color: DOSSIER_PALETTE.warmIvory,
            textAlign: "center",
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
};

/* ============================================================================
 * 2. CliffhangerLineChart (#18)
 * ============================================================================ */
export interface CliffhangerPoint {
  label: string;
  value: number;
  alert?: boolean;
}

export interface CliffhangerLineChartProps {
  points?: CliffhangerPoint[];
  title?: string;
  direction: TextDirection;
  accentColor?: string;
  dangerColor?: string;
  width?: number;
  height?: number;
}

const DOWNWARD_CUE_RE =
  /\b(drop|drops|dropped|collapse|collapses|collapsed|crash|crashes|crashed|decline|declines|declined|fall|falls|fell|falling|plummet|plummets|plummeted|loss|losses|lose|shrink|shrinks|shrank|decay|decays|decayed|sink|sinks|sank|erosion|erode|erodes)\b/i;
const UPWARD_CUE_RE =
  /\b(rise|rises|rose|rising|growth|grow|grows|grew|surge|surges|surged|climb|climbs|climbed|gain|gains|gained|increase|increases|increased|spike|spikes|spiked|boom|soar|soars)\b/i;

const DEFAULT_DOWNWARD_POINTS: CliffhangerPoint[] = [
  { label: "T1", value: 88 },
  { label: "T2", value: 77 },
  { label: "T3", value: 64 },
  { label: "T4", value: 49 },
  { label: "T5", value: 33 },
  { label: "DROP", value: 14, alert: true },
];

const DEFAULT_DOWNWARD_POINTS_AR: CliffhangerPoint[] = [
  { label: "١", value: 88 },
  { label: "٢", value: 77 },
  { label: "٣", value: 64 },
  { label: "٤", value: 49 },
  { label: "٥", value: 33 },
  { label: "انهيار", value: 14, alert: true },
];

const DEFAULT_UPWARD_POINTS: CliffhangerPoint[] = [
  { label: "T1", value: 22 },
  { label: "T2", value: 35 },
  { label: "T3", value: 49 },
  { label: "T4", value: 64 },
  { label: "T5", value: 78 },
  { label: "PEAK", value: 92 },
];

const DEFAULT_UPWARD_POINTS_AR: CliffhangerPoint[] = [
  { label: "١", value: 22 },
  { label: "٢", value: 35 },
  { label: "٣", value: 49 },
  { label: "٤", value: 64 },
  { label: "٥", value: 78 },
  { label: "ذروة", value: 92 },
];

const DEFAULT_CLIFFHANGER_POINTS: CliffhangerPoint[] = [
  { label: "T1", value: 42 },
  { label: "T2", value: 58 },
  { label: "T3", value: 76 },
  { label: "T4", value: 84 },
  { label: "T5", value: 86 },
  { label: "DROP", value: 19, alert: true },
];

const DEFAULT_CLIFFHANGER_POINTS_AR: CliffhangerPoint[] = [
  { label: "١", value: 42 },
  { label: "٢", value: 58 },
  { label: "٣", value: 76 },
  { label: "٤", value: 84 },
  { label: "٥", value: 86 },
  { label: "انهيار", value: 19, alert: true },
];

export const CliffhangerLineChart: React.FC<CliffhangerLineChartProps> = ({
  points,
  title = "",
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  dangerColor = DOSSIER_PALETTE.investigationRed,
  width = 580,
  height = 290,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const hasDownwardCue = DOWNWARD_CUE_RE.test(title);
  const hasUpwardCue = UPWARD_CUE_RE.test(title) && !hasDownwardCue;

  let pts: CliffhangerPoint[];
  if (Array.isArray(points) && points.length >= 3) {
    const sliced = points.slice(0, 7);
    if (hasDownwardCue && sliced[sliced.length - 1].value >= sliced[0].value) {
      const sortedVals = sliced.map((p) => p.value).sort((a, b) => b - a);
      pts = sliced.map((p, i) => ({
        ...p,
        value: sortedVals[i],
        alert: i === sliced.length - 1 ? true : p.alert,
      }));
    } else if (hasUpwardCue && sliced[sliced.length - 1].value < sliced[0].value) {
      const sortedVals = sliced.map((p) => p.value).sort((a, b) => a - b);
      pts = sliced.map((p, i) => ({
        ...p,
        value: sortedVals[i],
        alert: false,
      }));
    } else {
      pts = sliced;
    }
  } else if (hasDownwardCue) {
    pts = direction === "rtl" ? DEFAULT_DOWNWARD_POINTS_AR : DEFAULT_DOWNWARD_POINTS;
  } else if (hasUpwardCue) {
    pts = direction === "rtl" ? DEFAULT_UPWARD_POINTS_AR : DEFAULT_UPWARD_POINTS;
  } else {
    pts = direction === "rtl" ? DEFAULT_CLIFFHANGER_POINTS_AR : DEFAULT_CLIFFHANGER_POINTS;
  }

  const padX = 48;
  const padTop = 32;
  const padBottom = 46;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const values = pts.map((p) => p.value);
  const minVal = Math.min(...values, 0);
  const maxVal = Math.max(...values, 100);
  const span = Math.max(1, maxVal - minVal);

  const coords = pts.map((pt, idx) => {
    const x = padX + (idx / Math.max(1, pts.length - 1)) * plotW;
    const y = padTop + (1 - (pt.value - minVal) / span) * plotH;
    return { ...pt, x, y };
  });

  // Climb 0..0.72, suspense pause, sharp plunge 0.72..1.0
  const climbWindow = Math.round(fps * 1.1);
  const pauseEnd = Math.round(fps * 1.55);
  const plungeEnd = Math.round(fps * 2.15);

  let revealRatio = 0;
  if (frame <= climbWindow) {
    revealRatio = interpolate(frame, [0, climbWindow], [0, 0.78], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
  } else if (frame <= pauseEnd) {
    revealRatio = 0.78;
  } else {
    revealRatio = interpolate(frame, [pauseEnd, plungeEnd], [0.78, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
  }

  let totalLen = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const dx = coords[i].x - coords[i - 1].x;
    const dy = coords[i].y - coords[i - 1].y;
    totalLen += Math.sqrt(dx * dx + dy * dy);
  }
  const safeLen = Math.max(1, totalLen);
  const dashOffset = safeLen * (1 - revealRatio);
  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  const last = coords[coords.length - 1];
  const isDropChart = hasDownwardCue || (!hasUpwardCue && last.value < coords[0].value) || Boolean(last.alert);
  const alertPulse =
    isDropChart && frame > plungeEnd - 6
      ? 1 + Math.sin((frame - plungeEnd) * 0.25) * 0.22
      : 0;
  const isPlunging = isDropChart && frame >= pauseEnd;

  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ display: "block", overflow: "visible" }}
    >
      {[0.25, 0.5, 0.75, 1].map((g) => {
        const gy = padTop + g * plotH;
        return (
          <line
            key={`grid-${g}`}
            x1={padX}
            y1={gy}
            x2={width - padX}
            y2={gy}
            stroke="rgba(244, 239, 230, 0.1)"
            strokeDasharray="4 4"
          />
        );
      })}

      <polyline
        points={polylinePts}
        fill="none"
        stroke={isPlunging ? dangerColor : accentColor}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={safeLen}
        strokeDashoffset={dashOffset}
      />

      {coords.map((c, idx) => {
        const threshold = idx / Math.max(1, coords.length - 1);
        const visible = revealRatio >= threshold - 0.02;
        const isLast = idx === coords.length - 1;
        return (
          <g key={`pt-${idx}`} opacity={visible ? 1 : 0}>
            <circle
              cx={c.x}
              cy={c.y}
              r={isLast || c.alert ? 6 : 4}
              fill={isLast || c.alert ? dangerColor : accentColor}
            />
            <text
              x={c.x}
              y={height - 14}
              textAnchor="middle"
              fill={DOSSIER_PALETTE.mutedInk}
              fontFamily={fonts.dataMono}
              fontSize={12}
            >
              {c.label}
            </text>
          </g>
        );
      })}

      {alertPulse > 0 ? (
        <g>
          <circle
            cx={last.x}
            cy={last.y}
            r={16 * alertPulse}
            fill="none"
            stroke={dangerColor}
            strokeWidth={2}
            opacity={0.75}
          />
          <circle
            cx={last.x}
            cy={last.y}
            r={26 * alertPulse}
            fill="none"
            stroke={dangerColor}
            strokeWidth={1.2}
            opacity={0.35}
          />
        </g>
      ) : null}
    </svg>
  );
};

/* ============================================================================
 * 3. VisualAnchorCompare (#61)
 * ============================================================================ */
export interface VisualAnchorCompareProps {
  anchorValue: string;
  anchorLabel: string;
  shockValue: string;
  shockLabel: string;
  direction: TextDirection;
  isVertical?: boolean;
  accentColor?: string;
}

export const VisualAnchorCompare: React.FC<VisualAnchorCompareProps> = ({
  anchorValue,
  anchorLabel,
  shockValue,
  shockLabel,
  direction,
  isVertical = false,
  accentColor = DOSSIER_PALETTE.investigationRed,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const anchorEnter = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const shiftPhase = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.55)),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const shockSlam = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.72)),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const anchorScale = interpolate(shiftPhase, [0, 1], [1.1, 0.76], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      dir={direction}
      style={{
        display: "flex",
        flexDirection: isVertical ? "column" : "row",
        alignItems: "center",
        justifyContent: "center",
        gap: isVertical ? 22 : 42,
      }}
    >
      <DossierSurface
        direction={direction}
        padding={24}
        style={{
          flex: 1,
          width: "100%",
          opacity: anchorEnter,
          transform: `scale(${anchorScale.toFixed(3)})`,
        }}
      >
        <div style={{ textAlign: "center" }}>
          {anchorValue.trim() ? (
            <RtlBidiStatSpan
              value={anchorValue}
              direction={direction}
              style={{
                fontFamily: containsArabicScript(anchorValue)
                  ? fonts.bodySans
                  : fonts.dataMono,
                fontSize: isVertical
                  ? containsArabicScript(anchorValue)
                    ? 52
                    : 64
                  : containsArabicScript(anchorValue)
                    ? 62
                    : 78,
                fontWeight: 700,
                color: DOSSIER_PALETTE.mutedInk,
              }}
            />
          ) : null}
          <div
            style={{
              fontFamily: containsArabicScript(anchorLabel)
                ? fonts.bodySans
                : fonts.dataMono,
              fontSize: 18,
              color: DOSSIER_PALETTE.mutedInk,
              marginTop: 8,
            }}
          >
            {anchorLabel}
          </div>
        </div>
      </DossierSurface>

      <DossierSurface
        direction={direction}
        accentColor={accentColor}
        padding={28}
        style={{
          flex: 1.15,
          width: "100%",
          opacity: shockSlam,
          transform: `scale(${(0.84 + shockSlam * 0.16).toFixed(4)})`,
        }}
      >
        <div style={{ textAlign: "center" }}>
          {shockValue.trim() ? (
            <RtlBidiStatSpan
              value={shockValue}
              direction={direction}
              style={{
                fontFamily: containsArabicScript(shockValue)
                  ? fonts.bodySans
                  : fonts.dataMono,
                fontSize: isVertical
                  ? containsArabicScript(shockValue)
                    ? 58
                    : 76
                  : containsArabicScript(shockValue)
                    ? 72
                    : 96,
                fontWeight: 700,
                color: accentColor,
              }}
            />
          ) : null}
          <div
            style={{
              fontFamily: containsArabicScript(shockLabel)
                ? fonts.bodySans
                : fonts.dataMono,
              fontSize: 20,
              fontWeight: 700,
              color: DOSSIER_PALETTE.warmIvory,
              marginTop: 8,
            }}
          >
            {shockLabel}
          </div>
        </div>
      </DossierSurface>
    </div>
  );
};

/* ============================================================================
 * 4. LossAversionCard (#62)
 * ============================================================================ */
export interface LossAversionCardProps {
  lossStat: string;
  title: string;
  detail: string;
  direction: TextDirection;
  dangerColor?: string;
}

export const LossAversionCard: React.FC<LossAversionCardProps> = ({
  lossStat,
  title,
  detail,
  direction,
  dangerColor = DOSSIER_PALETTE.investigationRed,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const arrowDraw = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });
  const dashLen = 140;

  return (
    <DossierSurface
      direction={direction}
      accentColor={dangerColor}
      mood="impact"
      padding={30}
      style={{ borderColor: dangerColor }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 24,
        }}
      >
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
          {lossStat.trim() ? (
            <RtlBidiStatSpan
              value={lossStat}
              direction={direction}
              style={{
                fontFamily: containsArabicScript(lossStat)
                  ? fonts.bodySans
                  : fonts.dataMono,
                fontSize: containsArabicScript(lossStat) ? 48 : 64,
                fontWeight: 700,
                color: dangerColor,
                lineHeight: 1.08,
              }}
            />
          ) : null}
          <div
            style={{
              fontFamily: fonts.displaySerif,
              fontSize: 30,
              fontWeight: 700,
              color: DOSSIER_PALETTE.warmIvory,
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontFamily: fonts.bodySans,
              fontSize: 20,
              color: DOSSIER_PALETTE.mutedInk,
            }}
          >
            {detail}
          </div>
        </div>

        <svg width={110} height={110} viewBox="0 0 110 110">
          <rect
            x={4}
            y={4}
            width={102}
            height={102}
            fill="rgba(200, 50, 40, 0.12)"
            stroke={dangerColor}
            strokeWidth={1.5}
          />
          <path
            d="M 22 24 L 54 52 L 66 42 L 88 84"
            fill="none"
            stroke={dangerColor}
            strokeWidth={4.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashLen}
            strokeDashoffset={dashLen * (1 - arrowDraw)}
          />
          <polyline
            points="72,82 88,84 86,68"
            fill="none"
            stroke={dangerColor}
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={arrowDraw}
          />
        </svg>
      </div>
    </DossierSurface>
  );
};

/* ============================================================================
 * 5. ProportionalScaleShock (#63)
 * ============================================================================ */
export interface ProportionalScaleShockProps {
  leftValue: number;
  leftLabel: string;
  rightValue: number;
  rightLabel: string;
  direction: TextDirection;
  variant?: "circles" | "bars";
  accentColor?: string;
}

export const ProportionalScaleShock: React.FC<ProportionalScaleShockProps> = ({
  leftValue,
  leftLabel,
  rightValue,
  rightLabel,
  direction,
  variant = "circles",
  accentColor = DOSSIER_PALETTE.investigationRed,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const grow = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const safeLeft = Math.max(1, leftValue);
  const safeRight = Math.max(1, rightValue);
  const maxVal = Math.max(safeLeft, safeRight);

  if (variant === "bars") {
    const hLeft = (safeLeft / maxVal) * 180 * grow;
    const hRight = (safeRight / maxVal) * 180 * grow;
    return (
      <svg width="100%" height={250} viewBox="0 0 460 250">
        <rect
          x={90}
          y={205 - hLeft}
          width={92}
          height={hLeft}
          fill={DOSSIER_PALETTE.mutedInk}
          opacity={0.65}
        />
        <rect
          x={278}
          y={205 - hRight}
          width={92}
          height={hRight}
          fill={accentColor}
        />
        <text
          x={136}
          y={235}
          textAnchor="middle"
          fill={DOSSIER_PALETTE.warmIvory}
          fontFamily={fonts.dataMono}
          fontSize={16}
        >
          {leftValue}% • {leftLabel}
        </text>
        <text
          x={324}
          y={235}
          textAnchor="middle"
          fill={accentColor}
          fontFamily={fonts.dataMono}
          fontSize={16}
          fontWeight={700}
        >
          {rightValue}% • {rightLabel}
        </text>
      </svg>
    );
  }

  // Area-proportional circle radii: r proportional to sqrt(value)
  const maxRadius = 86;
  const rLeft = maxRadius * Math.sqrt(safeLeft / maxVal) * grow;
  const rRight = maxRadius * Math.sqrt(safeRight / maxVal) * grow;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-around",
        gap: 24,
        width: "100%",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        <svg width={190} height={190} viewBox="0 0 190 190">
          <circle
            cx={95}
            cy={95}
            r={Math.max(4, rLeft)}
            fill="rgba(168, 159, 145, 0.25)"
            stroke={DOSSIER_PALETTE.mutedInk}
            strokeWidth={2}
          />
          <text
            x={95}
            y={101}
            textAnchor="middle"
            fill={DOSSIER_PALETTE.warmIvory}
            fontFamily={fonts.dataMono}
            fontSize={22}
            fontWeight={700}
          >
            {leftValue}%
          </text>
        </svg>
        <div
          style={{
            fontFamily: containsArabicScript(leftLabel) ? fonts.bodySans : fonts.dataMono,
            fontSize: 17,
            color: DOSSIER_PALETTE.mutedInk,
          }}
        >
          {leftLabel}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        <svg width={190} height={190} viewBox="0 0 190 190">
          <circle
            cx={95}
            cy={95}
            r={Math.max(4, rRight)}
            fill="rgba(200, 50, 40, 0.28)"
            stroke={accentColor}
            strokeWidth={2.5}
          />
          <text
            x={95}
            y={101}
            textAnchor="middle"
            fill={DOSSIER_PALETTE.warmIvory}
            fontFamily={fonts.dataMono}
            fontSize={26}
            fontWeight={700}
          >
            {rightValue}%
          </text>
        </svg>
        <div
          style={{
            fontFamily: containsArabicScript(rightLabel) ? fonts.bodySans : fonts.dataMono,
            fontSize: 17,
            fontWeight: 700,
            color: accentColor,
          }}
        >
          {rightLabel}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. LocalSvgRouteMap (#64)
 * ============================================================================ */
export interface LocalSvgRouteMapProps {
  coordinates: string;
  locationLabel: string;
  direction: TextDirection;
  accentColor?: string;
  height?: number;
}

export const LocalSvgRouteMap: React.FC<LocalSvgRouteMapProps> = ({
  coordinates,
  locationLabel,
  direction,
  accentColor = DOSSIER_PALETTE.investigationRed,
  height = 290,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const routeProgress = interpolate(frame, [4, Math.round(fps * 1.1)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const pinDrop = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.85)),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const routeLen = 360;

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height,
        backgroundColor: "#110E0B",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
        overflow: "hidden",
      }}
    >
      <svg width="100%" height="100%" viewBox="0 0 520 290">
        {[60, 120, 180, 240].map((y) => (
          <line
            key={`lat-${y}`}
            x1={0}
            y1={y}
            x2={520}
            y2={y}
            stroke="rgba(244,239,230,0.06)"
          />
        ))}
        {[85, 170, 255, 340, 425].map((x) => (
          <line
            key={`lon-${x}`}
            x1={x}
            y1={0}
            x2={x}
            y2={290}
            stroke="rgba(244,239,230,0.06)"
          />
        ))}

        {/* Local topographic contour paths */}
        <path
          d="M 20 220 Q 120 140 240 175 T 490 95"
          fill="none"
          stroke="rgba(212,164,76,0.16)"
          strokeWidth={1.2}
        />
        <path
          d="M 40 260 Q 170 190 290 215 T 500 145"
          fill="none"
          stroke="rgba(212,164,76,0.12)"
          strokeWidth={1}
        />

        {/* Animated dotted investigative route */}
        <path
          d="M 96 205 C 165 110 265 210 388 92"
          fill="none"
          stroke={DOSSIER_PALETTE.editorialGold}
          strokeWidth={3}
          strokeDasharray="8 6"
          strokeDashoffset={routeLen * (1 - routeProgress)}
        />

        <circle cx={96} cy={205} r={6} fill={DOSSIER_PALETTE.editorialGold} />
        <circle
          cx={388}
          cy={92}
          r={18 * pinDrop}
          fill="none"
          stroke={accentColor}
          strokeWidth={1.6}
          opacity={0.65}
        />
        <g
          transform={`translate(388, ${(92 - (1 - pinDrop) * 28).toFixed(2)})`}
          opacity={pinDrop}
        >
          <path
            d="M 0 0 C -11 -15 -14 -24 -14 -30 A 14 14 0 1 1 14 -30 C 14 -24 11 -15 0 0 Z"
            fill={accentColor}
          />
          <circle cx={0} cy={-30} r={5} fill={DOSSIER_PALETTE.warmIvory} />
        </g>
      </svg>

      <div
        style={{
          position: "absolute",
          bottom: 12,
          left: 14,
          right: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          backgroundColor: "rgba(11,9,7,0.82)",
          padding: "6px 12px",
          border: `1px solid ${DOSSIER_PALETTE.subtleBorder}`,
        }}
      >
        <span
          style={{
            fontFamily: fonts.bodySans,
            fontSize: 15,
            fontWeight: 600,
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {locationLabel}
        </span>
        <span
          dir="ltr"
          style={{
            fontFamily: fonts.dataMono,
            fontSize: 13,
            color: DOSSIER_PALETTE.editorialGold,
          }}
        >
          {coordinates}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 7. ScrollingHorizontalTimeline (#65)
 * ============================================================================ */
export interface ScrollingHorizontalTimelineProps {
  entries: Array<{ date: string; label: string; detail?: string; highlighted?: boolean }>;
  direction: TextDirection;
  accentColor?: string;
}

export const ScrollingHorizontalTimeline: React.FC<
  ScrollingHorizontalTimelineProps
> = ({ entries, direction, accentColor = DOSSIER_PALETTE.editorialGold }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const items = entries.slice(0, 5);
  const pivotIdx = Math.max(
    0,
    items.findIndex((e) => e.highlighted),
  );
  const slideSpring = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const targetSlideX = items.length > 4 ? -Math.max(0, pivotIdx - 1) * 24 : 0;
  const slideX = interpolate(slideSpring, [0, 1], [36, targetSlideX], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        overflow: "hidden",
        width: "100%",
        paddingLeft: 48,
        paddingRight: 48,
        paddingTop: 14,
        paddingBottom: 14,
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          gap: 18,
          transform: `translate3d(${slideX.toFixed(2)}px, 0px, 0px)`,
        }}
      >
        {items.map((entry, idx) => {
          const isPivot = idx === pivotIdx || Boolean(entry.highlighted);
          const mag = isPivot ? 1 + slideSpring * 0.08 : 0.94;
          return (
            <div
              key={`htl-${idx}`}
              style={{
                flex: 1,
                minWidth: 160,
                padding: 18,
                backgroundColor: isPivot
                  ? "rgba(212, 164, 76, 0.14)"
                  : DOSSIER_PALETTE.elevatedSurface,
                border: `1.5px solid ${isPivot ? accentColor : DOSSIER_PALETTE.subtleBorder}`,
                transform: `scale(${mag.toFixed(3)})`,
              }}
            >
              <div
                dir="ltr"
                style={{
                  fontFamily: fonts.dataMono,
                  fontSize: isPivot ? 26 : 20,
                  fontWeight: 700,
                  color: isPivot ? accentColor : DOSSIER_PALETTE.mutedInk,
                }}
              >
                {entry.date}
              </div>
              <div
                dir={direction}
                style={{
                  fontFamily: fonts.displaySerif,
                  fontSize: 20,
                  fontWeight: 700,
                  color: DOSSIER_PALETTE.warmIvory,
                  marginTop: 8,
                }}
              >
                {entry.label}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. CauseEffectFlowchart (#66)
 * ============================================================================ */
export interface CauseEffectFlowchartProps {
  nodes: string[];
  direction: TextDirection;
  isVertical?: boolean;
  accentColor?: string;
}

export const CauseEffectFlowchart: React.FC<CauseEffectFlowchartProps> = ({
  nodes,
  direction,
  isVertical = false,
  accentColor = DOSSIER_PALETTE.editorialGold,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const items = nodes.slice(0, 3);
  const isRtl = direction === "rtl";

  return (
    <div
      dir={direction}
      style={{
        display: "flex",
        flexDirection: isVertical ? "column" : "row",
        alignItems: "center",
        justifyContent: "center",
        gap: isVertical ? 10 : 12,
        width: "100%",
      }}
    >
      {items.map((node, idx) => {
        const nodePop = spring({
          frame: Math.max(0, frame - idx * 8),
          fps,
          config: SPRING_MOOD_CONFIGS.editorial,
        });
        const arrowDraw = spring({
          frame: Math.max(0, frame - (idx * 8 + 5)),
          fps,
          config: SPRING_MOOD_CONFIGS.impact,
        });

        return (
          <React.Fragment key={`ce-${idx}`}>
            <div
              style={{
                flex: 1,
                width: "100%",
                padding: 20,
                backgroundColor: DOSSIER_PALETTE.elevatedSurface,
                border: `1.5px solid ${idx === items.length - 1 ? accentColor : DOSSIER_PALETTE.editorialGoldHairline}`,
                opacity: nodePop,
                transform: `translate3d(0px, ${((1 - nodePop) * 18).toFixed(2)}px, 0px)`,
              }}
            >
              <div
                dir="ltr"
                style={{
                  fontFamily: fonts.dataMono,
                  fontSize: 12,
                  color: accentColor,
                  marginBottom: 6,
                }}
              >
                0{idx + 1}
              </div>
              <div
                style={{
                  fontFamily: fonts.bodySans,
                  fontSize: 20,
                  fontWeight: 600,
                  color: DOSSIER_PALETTE.warmIvory,
                }}
              >
                {node}
              </div>
            </div>

            {idx < items.length - 1 ? (
              <svg
                width={isVertical ? 32 : 54}
                height={isVertical ? 36 : 32}
                viewBox={isVertical ? "0 0 32 36" : "0 0 54 32"}
                style={{
                  transform: !isVertical && isRtl ? "scaleX(-1)" : undefined,
                  flexShrink: 0,
                }}
              >
                {isVertical ? (
                  <>
                    <line
                      x1={16}
                      y1={2}
                      x2={16}
                      y2={28}
                      stroke={accentColor}
                      strokeWidth={2.5}
                      strokeDasharray={30}
                      strokeDashoffset={30 * (1 - arrowDraw)}
                    />
                    <polyline
                      points="10,22 16,30 22,22"
                      fill="none"
                      stroke={accentColor}
                      strokeWidth={2.5}
                      opacity={arrowDraw}
                    />
                  </>
                ) : (
                  <>
                    <line
                      x1={2}
                      y1={16}
                      x2={44}
                      y2={16}
                      stroke={accentColor}
                      strokeWidth={2.5}
                      strokeDasharray={46}
                      strokeDashoffset={46 * (1 - arrowDraw)}
                    />
                    <polyline
                      points="36,10 46,16 36,22"
                      fill="none"
                      stroke={accentColor}
                      strokeWidth={2.5}
                      opacity={arrowDraw}
                    />
                  </>
                )}
              </svg>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};

/* ============================================================================
 * 9. TieredPyramidIceberg (#67)
 * ============================================================================ */
export interface TieredPyramidIcebergProps {
  tiers: string[];
  direction: TextDirection;
  variant?: "iceberg" | "pyramid";
  accentColor?: string;
}

export const TieredPyramidIceberg: React.FC<TieredPyramidIcebergProps> = ({
  tiers,
  direction,
  variant = "iceberg",
  accentColor = DOSSIER_PALETTE.editorialGold,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const safeTiers = tiers.slice(0, 3);

  const surfaceEnter = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const diveEnter = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.45)),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const isIceberg = variant === "iceberg";

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 10 }}>
      {safeTiers.map((tier, idx) => {
        const isSurface = idx === 0;
        const p = isSurface ? surfaceEnter : diveEnter;
        const widthPct = isIceberg
          ? idx === 0
            ? 52
            : idx === 1
              ? 76
              : 94
          : 50 + idx * 24;

        return (
          <React.Fragment key={`tier-${idx}`}>
            {isIceberg && idx === 1 ? (
              <div
                style={{
                  width: "100%",
                  height: 2,
                  backgroundImage: `linear-gradient(90deg, transparent 0%, ${accentColor} 50%, transparent 100%)`,
                  opacity: diveEnter,
                }}
              />
            ) : null}
            <div
              dir={direction}
              style={{
                width: `${widthPct}%`,
                margin: "0 auto",
                padding: "14px 20px",
                backgroundColor: isSurface
                  ? "rgba(212, 164, 76, 0.16)"
                  : idx === 1
                    ? "rgba(21, 17, 14, 0.94)"
                    : "rgba(200, 50, 40, 0.14)",
                border: `1px solid ${isSurface ? accentColor : idx === 2 ? DOSSIER_PALETTE.investigationRed : DOSSIER_PALETTE.subtleBorder}`,
                opacity: p,
                transform: `translate3d(0px, ${((1 - p) * (isSurface ? -16 : 22)).toFixed(2)}px, 0px)`,
                textAlign: "center",
              }}
            >
              <span
                style={{
                  fontFamily: fonts.bodySans,
                  fontSize: 20,
                  fontWeight: isSurface || idx === 2 ? 700 : 500,
                  color: DOSSIER_PALETTE.warmIvory,
                }}
              >
                {tier}
              </span>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

/* ============================================================================
 * 10. RadialProbabilityRing (#68)
 * ============================================================================ */
export interface RadialProbabilityRingProps {
  percentage: number;
  label?: string;
  direction: TextDirection;
  accentColor?: string;
  size?: number;
}

export const RadialProbabilityRing: React.FC<RadialProbabilityRingProps> = ({
  percentage,
  label,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  size = 220,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const clamped = Math.max(0, Math.min(100, percentage));
  const fill = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const strokeW = 14;
  const r = (size - strokeW * 2) / 2;
  const circ = 2 * Math.PI * r;
  const currentPct = Math.round(clamped * fill);
  const offset = circ * (1 - (clamped / 100) * fill);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
      <div style={{ position: "relative", width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgba(244, 239, 230, 0.1)"
            strokeWidth={strokeW}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={accentColor}
            strokeWidth={strokeW}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </svg>
        <div
          dir="ltr"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: fonts.dataMono,
            fontSize: Math.round(size * 0.24),
            fontWeight: 700,
            fontVariantNumeric: "tabular-nums",
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {currentPct}%
        </div>
      </div>
      {label ? (
        <div
          dir={direction}
          style={{
            fontFamily: containsArabicScript(label) ? fonts.bodySans : fonts.dataMono,
            fontSize: 18,
            color: DOSSIER_PALETTE.mutedInk,
            textAlign: "center",
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
};

/* ============================================================================
 * 11. SvgRadarMatrix (#69)
 * ============================================================================ */
export interface RadarAxis {
  axis: string;
  value: number;
}

export interface SvgRadarMatrixProps {
  axes?: RadarAxis[];
  direction: TextDirection;
  accentColor?: string;
  size?: number;
}

const DEFAULT_RADAR_AXES: RadarAxis[] = [
  { axis: "URGENCY", value: 88 },
  { axis: "CURIOSITY", value: 92 },
  { axis: "EVIDENCE", value: 76 },
  { axis: "CONTRAST", value: 84 },
  { axis: "CLARITY", value: 79 },
];

const DEFAULT_RADAR_AXES_AR: RadarAxis[] = [
  { axis: "الإلحاح", value: 88 },
  { axis: "الفضول", value: 92 },
  { axis: "الدليل", value: 76 },
  { axis: "التباين", value: 84 },
  { axis: "الوضوح", value: 79 },
];

export const SvgRadarMatrix: React.FC<SvgRadarMatrixProps> = ({
  axes,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  size = 290,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const safeAxes =
    Array.isArray(axes) && axes.length >= 3
      ? axes.slice(0, 6)
      : direction === "rtl"
        ? DEFAULT_RADAR_AXES_AR
        : DEFAULT_RADAR_AXES;
  const expand = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.34;
  const n = safeAxes.length;

  const polygonPoints = safeAxes
    .map((item, idx) => {
      const angle = (idx / n) * Math.PI * 2 - Math.PI / 2;
      const ratio = (Math.max(10, Math.min(100, item.value)) / 100) * expand;
      const px = cx + Math.cos(angle) * maxR * ratio;
      const py = cy + Math.sin(angle) * maxR * ratio;
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ overflow: "visible" }}>
      {[0.33, 0.66, 1].map((ring) => {
        const ringPts = safeAxes
          .map((_, idx) => {
            const angle = (idx / n) * Math.PI * 2 - Math.PI / 2;
            const px = cx + Math.cos(angle) * maxR * ring;
            const py = cy + Math.sin(angle) * maxR * ring;
            return `${px.toFixed(1)},${py.toFixed(1)}`;
          })
          .join(" ");
        return (
          <polygon
            key={`ring-${ring}`}
            points={ringPts}
            fill="none"
            stroke="rgba(244, 239, 230, 0.14)"
            strokeWidth={1}
          />
        );
      })}

      {safeAxes.map((item, idx) => {
        const angle = (idx / n) * Math.PI * 2 - Math.PI / 2;
        const lx = cx + Math.cos(angle) * (maxR + 24);
        const ly = cy + Math.sin(angle) * (maxR + 20);
        return (
          <g key={`ax-${idx}`}>
            <line
              x1={cx}
              y1={cy}
              x2={cx + Math.cos(angle) * maxR}
              y2={cy + Math.sin(angle) * maxR}
              stroke="rgba(244, 239, 230, 0.12)"
            />
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="middle"
              fill={DOSSIER_PALETTE.warmIvory}
              fontFamily={containsArabicScript(item.axis) ? fonts.bodySans : fonts.dataMono}
              fontSize={12}
              fontWeight={600}
            >
              {item.axis}
            </text>
          </g>
        );
      })}

      <polygon
        points={polygonPoints}
        fill="rgba(212, 164, 76, 0.24)"
        stroke={accentColor}
        strokeWidth={2.5}
      />
    </svg>
  );
};

/* ============================================================================
 * 12. IsotypeHumanGrid (#70)
 * ============================================================================ */
export interface IsotypeHumanGridProps {
  highlightCount: number;
  direction: TextDirection;
  dangerColor?: string;
  caption?: string;
}

export const IsotypeHumanGrid: React.FC<IsotypeHumanGridProps> = ({
  highlightCount,
  direction,
  dangerColor = DOSSIER_PALETTE.investigationRed,
  caption,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const count = Math.max(1, Math.min(10, Math.round(highlightCount)));

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
      <div
        dir="ltr"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(5, 1fr)",
          gap: 18,
          padding: 20,
          backgroundColor: DOSSIER_PALETTE.elevatedSurface,
          border: `1px solid ${DOSSIER_PALETTE.subtleBorder}`,
        }}
      >
        {Array.from({ length: 10 }, (_, idx) => {
          const active = idx < count;
          const pop = active
            ? spring({
                frame: Math.max(0, frame - (4 + idx * 3)),
                fps,
                config: SPRING_MOOD_CONFIGS.impact,
              })
            : 1;
          const fill = active ? dangerColor : "rgba(168, 159, 145, 0.28)";
          const scale = active ? 0.85 + pop * 0.2 : 1;

          return (
            <svg
              key={`iso-${idx}`}
              width={44}
              height={72}
              viewBox="0 0 44 72"
              style={{
                transform: `scale(${scale.toFixed(3)})`,
                opacity: active ? 0.4 + pop * 0.6 : 0.6,
              }}
            >
              <circle cx={22} cy={13} r={8.5} fill={fill} />
              <path
                d="M 10 30 C 10 24 34 24 34 30 L 36 48 L 30 48 L 29 68 L 24 68 L 22 50 L 20 68 L 15 68 L 14 48 L 8 48 Z"
                fill={fill}
              />
            </svg>
          );
        })}
      </div>

      {caption ? (
        <div
          dir={direction}
          style={{
            fontFamily: containsArabicScript(caption) ? fonts.bodySans : fonts.dataMono,
            fontSize: 18,
            fontWeight: 600,
            color: DOSSIER_PALETTE.warmIvory,
            textAlign: "center",
          }}
        >
          {caption}
        </div>
      ) : null}
    </div>
  );
};

export const parseIsotypeCount = (statValue: string, seed = "iso"): number => {
  const slashMatch = statValue.match(/(\d+)\s*\/\s*10/);
  if (slashMatch) {
    return Math.max(1, Math.min(10, Number(slashMatch[1])));
  }
  const pctMatch = statValue.match(/(\d+)/);
  if (pctMatch) {
    const val = Number(pctMatch[1]);
    if (val > 10) {
      return Math.max(1, Math.min(10, Math.round(val / 10)));
    }
    return Math.max(1, Math.min(10, val));
  }
  return Math.max(4, Math.min(9, Math.round(seededUnit(seed) * 5 + 4)));
};
