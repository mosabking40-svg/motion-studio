import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  ARABIC_SAFE_TEXT_STYLE,
  ATHAR_MOTION_FONTS,
  ATHAR_MOTION_PALETTE,
  BidiIsolate,
  CENTER_CROP_BAND_16X9,
  cleanArabicMotionText,
  formatMetricNumber,
  isEnglishStyleMetadata,
  isStopWordOrFragment,
  renderMotionBidiText,
  sanitizeSemanticLabel,
  type MotionChartPoint,
} from "./palette";

export interface CrashCurveProps {
  /** Data points (gold rise -> peak -> violent Signal Red fracture). Accepts Prompt 1 `points`. */
  points?: MotionChartPoint[];
  /** Headline or chart context label */
  title?: string;
  /** Peak or crash badge label synced to `triggerFrame` */
  accentLabel?: string;
  /** Optional concise peak node label (e.g. `"1637"`) */
  peakLabel?: string;
  /** Optional explicit percentage drop override (e.g. `-95` or `95`) */
  dropPercent?: number;
  /** Local frame (relative to Sequence) where the peak fractures downward */
  triggerFrame?: number;
  /** Total duration in frames for smooth pre-rise & post-crash settle */
  durationFrames?: number;
  /** Unit suffix or prefix (e.g., `"%"`, `"$"`, `"فلورين"`) */
  unit?: string;
  prefix?: string;
  /** Keep content centered inside 9:16 crop safe band in 16:9 */
  clipSafe?: boolean;
}

/**
 * Motion Primitive #1: `CrashCurve`
 * Animated coordinate axis + gold line drawing smoothly upward, hitting a glowing peak node,
 * then fracturing violently downward in Signal Red (`#E04F33`) with micro shake & rolling drop numbers.
 */
export const CrashCurve: React.FC<CrashCurveProps> = ({
  points,
  title,
  accentLabel,
  peakLabel,
  dropPercent,
  triggerFrame = 28,
  durationFrames = 150,
  unit = "",
  prefix = "",
  clipSafe = false,
}) => {
  const safeTitle = sanitizeSemanticLabel(title, "", 6);
  const safeAccentLabel =
    accentLabel && !isEnglishStyleMetadata(accentLabel) && !isStopWordOrFragment(accentLabel)
      ? sanitizeSemanticLabel(accentLabel, "", 5)
      : peakLabel && !isEnglishStyleMetadata(peakLabel) && !isStopWordOrFragment(peakLabel)
        ? cleanArabicMotionText(peakLabel)
        : "";
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const safePoints = useMemo<MotionChartPoint[]>(() => {
    const valid = Array.isArray(points)
      ? points.filter((p) => p && typeof p.value === "number" && Number.isFinite(p.value))
      : [];
    if (valid.length < 2) return [];
    // Ensure there is an ascending buildup before peak so the rise->drop arc always reads cleanly
    let peakIdx = 0;
    for (let i = 1; i < valid.length; i += 1) {
      if (valid[i].value > valid[peakIdx].value) peakIdx = i;
    }
    if (peakIdx === 0) {
      const peakV = Math.max(10, valid[0].value);
      return [
        { label: "البداية", value: Math.round(peakV * 0.14) },
        { label: "التصاعد", value: Math.round(peakV * 0.56) },
        ...valid,
      ];
    }
    return valid;
  }, [points]);

  if (safePoints.length < 2) {
    return null;
  }

  const peakIndex = useMemo(() => {
    let best = 0;
    for (let i = 1; i < safePoints.length; i += 1) {
      if (safePoints[i].value > safePoints[best].value) best = i;
    }
    return Math.min(safePoints.length - 2, Math.max(1, best));
  }, [safePoints]);

  const riseStart = 0;
  const riseEnd = Math.max(12, triggerFrame);
  const crashStart = riseEnd;
  const crashEnd = Math.min(
    Math.max(crashStart + 18, durationFrames - 12),
    crashStart + Math.round(0.9 * safeFps),
  );

  const axisProgress = interpolate(frame, [0, Math.round(0.45 * safeFps)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const riseProgress = interpolate(frame, [riseStart, riseEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.inOut(Easing.cubic),
  });
  const crashProgress = interpolate(frame, [crashStart, crashEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.poly(2.6)),
  });

  // Crisp localized fracture micro-shake on the chart itself
  const shakeElapsed = frame - crashStart;
  const shakeWindow = Math.round(0.32 * safeFps);
  const shakeEnv =
    shakeElapsed >= 0 && shakeElapsed < shakeWindow
      ? Math.pow(1 - shakeElapsed / shakeWindow, 2)
      : 0;
  const shakeX = Math.sin(shakeElapsed * 2.4) * 9 * shakeEnv;
  const shakeY = Math.cos(shakeElapsed * 2.9) * 6 * shakeEnv;

  const peakGlowPulse =
    frame >= riseEnd - 4
      ? 1 + Math.sin(((frame - riseEnd) / safeFps) * 5.2) * 0.18
      : 0;
  const badgePop = spring({
    frame: Math.max(0, frame - crashStart),
    fps: safeFps,
    config: { damping: 12, stiffness: 210, mass: 0.72 },
  });

  // SVG Coordinate Box (generous padding so labels & glow nodes never clip)
  const svgW = isLandscape ? (clipSafe ? 920 : 1240) : 920;
  const svgH = isLandscape ? 500 : 580;
  const padL = 88;
  const padR = 76;
  const padT = 82;
  const padB = 96;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const values = safePoints.map((p) => p.value);
  const maxV = Math.max(1, ...values);
  const minV = Math.min(0, ...values);
  const rangeV = Math.max(1, maxV - minV);

  const coords = safePoints.map((pt, idx) => ({
    x: padL + (idx / Math.max(1, safePoints.length - 1)) * plotW,
    y: padT + plotH - ((pt.value - minV) / rangeV) * plotH,
    label: sanitizeSemanticLabel(pt.label, `مرحلة ${idx + 1}`, 3),
    value: pt.value,
    displayValue: pt.displayValue,
  }));

  const peakPt = coords[peakIndex];
  const lastPt = coords[coords.length - 1];
  const riseCoords = coords.slice(0, peakIndex + 1);
  const crashCoords = coords.slice(peakIndex);

  const buildPolyline = (pts: typeof coords): string =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

  const risePath = buildPolyline(riseCoords);
  const riseArea = `${risePath} L ${peakPt.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${riseCoords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  const crashPath = buildPolyline(crashCoords);
  const crashArea = `${crashPath} L ${lastPt.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${peakPt.x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const dropPct =
    typeof dropPercent === "number" && Number.isFinite(dropPercent)
      ? -Math.abs(Math.round(dropPercent))
      : peakPt.value > 0
        ? Math.round(((lastPt.value - peakPt.value) / peakPt.value) * 100)
        : 0;
  const rollingDropPct = Math.round(dropPct * crashProgress);
  const currentValue =
    crashProgress > 0
      ? peakPt.value + (lastPt.value - peakPt.value) * crashProgress
      : riseCoords[0].value + (peakPt.value - riseCoords[0].value) * riseProgress;

  // Fracture crack shards bursting from peak node
  const shards = [
    { dx: -44, dy: -30 },
    { dx: 48, dy: -26 },
    { dx: -36, dy: 34 },
    { dx: 38, dy: 42 },
    { dx: 8, dy: -46 },
    { dx: -16, dy: 48 },
  ];
  const shardBurst = interpolate(frame, [crashStart, crashStart + Math.round(0.55 * safeFps)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const shardAlpha = interpolate(frame, [crashStart, crashStart + 4, crashStart + Math.round(0.6 * safeFps)], [0, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1380 : 960;

  return (
    <AbsoluteFill
      data-component="CrashCurve"
      data-trigger-frame={crashStart}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 56 : 48,
        paddingTop: isLandscape ? 72 : 170,
        paddingBottom: isLandscape ? 128 : 300,
      }}
    >
      <div
        dir="rtl"
        lang="ar"
        style={{
          width: "100%",
          maxWidth: maxContainerW,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: isLandscape ? 18 : 24,
          translate: `${shakeX.toFixed(1)}px ${shakeY.toFixed(1)}px`,
        }}
      >
        {/* Header Row: Title + Rolling Drop Readout */}
        <div
          style={{
            width: "100%",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 16,
            paddingInline: 14,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {safeTitle ? (
              <div
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  fontFamily: ATHAR_MOTION_FONTS.display,
                  fontSize: isLandscape ? 42 : 44,
                  fontWeight: 800,
                  color: ATHAR_MOTION_PALETTE.ivory,
                  lineHeight: 1.28,
                }}
              >
                {renderMotionBidiText(safeTitle)}
              </div>
            ) : null}
            {safeAccentLabel ? (
              <div
                style={{
                  ...ARABIC_SAFE_TEXT_STYLE,
                  fontFamily: ATHAR_MOTION_FONTS.body,
                  fontSize: isLandscape ? 22 : 24,
                  fontWeight: 700,
                  color: crashProgress > 0.05 ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.gold,
                  opacity: Math.max(0.65, badgePop),
                }}
              >
                {renderMotionBidiText(safeAccentLabel)}
              </div>
            ) : null}
          </div>

          {/* Live Rolling Counter + Drop Percentage */}
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 16,
              padding: "10px 22px",
              borderRadius: 12,
              backgroundColor:
                crashProgress > 0.08
                  ? "rgba(224, 79, 51, 0.14)"
                  : "rgba(201, 168, 106, 0.12)",
              border: `1.5px solid ${
                crashProgress > 0.08
                  ? ATHAR_MOTION_PALETTE.redBorder
                  : ATHAR_MOTION_PALETTE.goldBorder
              }`,
            }}
          >
            <BidiIsolate
              style={{
                fontFamily: ATHAR_MOTION_FONTS.display,
                fontSize: isLandscape ? 46 : 50,
                fontWeight: 900,
                color:
                  crashProgress > 0.08
                    ? ATHAR_MOTION_PALETTE.red
                    : ATHAR_MOTION_PALETTE.goldLight,
                lineHeight: 1.1,
              }}
            >
              {`${prefix}${formatMetricNumber(currentValue)}${unit ? ` ${unit}` : ""}`}
            </BidiIsolate>
            {crashProgress > 0.04 ? (
              <BidiIsolate
                style={{
                  fontFamily: ATHAR_MOTION_FONTS.body,
                  fontSize: isLandscape ? 26 : 28,
                  fontWeight: 800,
                  color: ATHAR_MOTION_PALETTE.red,
                }}
              >
                {`${rollingDropPct}%`}
              </BidiIsolate>
            ) : null}
          </div>
        </div>

        {/* Live-Drawn SVG Coordinate Graph */}
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          style={{
            width: "100%",
            height: "auto",
            overflow: "visible",
          }}
        >
          <defs>
            <linearGradient id="crashGoldFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ATHAR_MOTION_PALETTE.gold} stopOpacity={0.28} />
              <stop offset="100%" stopColor={ATHAR_MOTION_PALETTE.gold} stopOpacity={0} />
            </linearGradient>
            <linearGradient id="crashRedFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ATHAR_MOTION_PALETTE.red} stopOpacity={0.34} />
              <stop offset="100%" stopColor={ATHAR_MOTION_PALETTE.red} stopOpacity={0.02} />
            </linearGradient>
          </defs>

          {/* Horizontal reference gridlines */}
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const gy = padT + plotH * (1 - frac);
            return (
              <line
                key={frac}
                x1={padL}
                y1={gy}
                x2={padL + plotW * axisProgress}
                y2={gy}
                stroke="rgba(243, 240, 232, 0.08)"
                strokeWidth={1.2}
                strokeDasharray="6 10"
              />
            );
          })}

          {/* Primary Coordinate Axes */}
          <line
            x1={padL}
            y1={padT + plotH}
            x2={padL + plotW * axisProgress}
            y2={padT + plotH}
            stroke="rgba(201, 168, 106, 0.5)"
            strokeWidth={2.4}
          />
          <line
            x1={padL}
            y1={padT + plotH}
            x2={padL}
            y2={padT + plotH - plotH * axisProgress}
            stroke="rgba(201, 168, 106, 0.5)"
            strokeWidth={2.4}
          />

          {/* Gold Area Fill */}
          <path
            d={riseArea}
            fill="url(#crashGoldFill)"
            opacity={riseProgress * 0.9}
          />

          {/* Signal Red Crash Area Fill */}
          {crashProgress > 0.02 ? (
            <path
              d={crashArea}
              fill="url(#crashRedFill)"
              opacity={crashProgress}
            />
          ) : null}

          {/* Gold Rising Line (strokeDashoffset) */}
          {/* Fast layered halo under Archival Gold rise line (replaces CPU feGaussianBlur) */}
          <path
            d={risePath}
            pathLength={1}
            fill="none"
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={14}
            strokeOpacity={0.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={riseProgress >= 0.995 ? undefined : "1 1"}
            strokeDashoffset={riseProgress >= 0.995 ? undefined : 1 - riseProgress}
          />
          <path
            d={risePath}
            pathLength={1}
            fill="none"
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={riseProgress >= 0.995 ? undefined : "1 1"}
            strokeDashoffset={riseProgress >= 0.995 ? undefined : 1 - riseProgress}
          />

          {/* Signal Red Fracture Drop Line (layered halo replaces CPU feGaussianBlur) */}
          {crashProgress > 0.01 ? (
            <>
              <path
                d={crashPath}
                pathLength={1}
                fill="none"
                stroke={ATHAR_MOTION_PALETTE.red}
                strokeWidth={16}
                strokeOpacity={0.24}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={crashProgress >= 0.995 ? undefined : "1 1"}
                strokeDashoffset={crashProgress >= 0.995 ? undefined : 1 - crashProgress}
              />
              <path
                d={crashPath}
                pathLength={1}
                fill="none"
                stroke={ATHAR_MOTION_PALETTE.red}
                strokeWidth={6.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={crashProgress >= 0.995 ? undefined : "1 1"}
                strokeDashoffset={crashProgress >= 0.995 ? undefined : 1 - crashProgress}
              />
            </>
          ) : null}

          {/* Vertical Peak Fracture Reference Line */}
          {frame >= riseEnd - 3 ? (
            <line
              x1={peakPt.x}
              y1={peakPt.y}
              x2={peakPt.x}
              y2={padT + plotH}
              stroke={crashProgress > 0 ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight}
              strokeWidth={1.8}
              strokeDasharray="6 8"
              opacity={0.55}
            />
          ) : null}

          {/* Fracture Burst Shards at Peak Node */}
          {shardAlpha > 0.02 ? (
            <g opacity={shardAlpha}>
              {shards.map((sh, i) => (
                <line
                  key={i}
                  x1={peakPt.x + sh.dx * shardBurst * 0.25}
                  y1={peakPt.y + sh.dy * shardBurst * 0.25}
                  x2={peakPt.x + sh.dx * shardBurst}
                  y2={peakPt.y + sh.dy * shardBurst}
                  stroke={i % 2 === 0 ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight}
                  strokeWidth={3.2}
                  strokeLinecap="round"
                />
              ))}
            </g>
          ) : null}

          {/* Glowing Peak Node */}
          {riseProgress > 0.85 ? (
            <g>
              <circle
                cx={peakPt.x}
                cy={peakPt.y}
                r={18 * Math.max(0.8, peakGlowPulse)}
                fill={crashProgress > 0.02 ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.gold}
                opacity={0.28}
              />
              <circle
                cx={peakPt.x}
                cy={peakPt.y}
                r={9.5}
                fill={ATHAR_MOTION_PALETTE.obsidian}
                stroke={crashProgress > 0.02 ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight}
                strokeWidth={4}
              />
              <text
                x={peakPt.x}
                y={peakPt.y - 26}
                textAnchor="middle"
                fill={ATHAR_MOTION_PALETTE.goldLight}
                fontFamily={ATHAR_MOTION_FONTS.body}
                fontSize={isLandscape ? 24 : 26}
                fontWeight={800}
              >
                {peakPt.displayValue || formatMetricNumber(peakPt.value)}
              </text>
            </g>
          ) : null}

          {/* Final Crash Node */}
          {crashProgress > 0.88 ? (
            <g>
              <circle
                cx={lastPt.x}
                cy={lastPt.y}
                r={14}
                fill={ATHAR_MOTION_PALETTE.red}
                opacity={0.3}
              />
              <circle
                cx={lastPt.x}
                cy={lastPt.y}
                r={8}
                fill={ATHAR_MOTION_PALETTE.red}
                stroke={ATHAR_MOTION_PALETTE.ivory}
                strokeWidth={2.5}
              />
            </g>
          ) : null}

          {/* X-Axis Labels */}
          {coords.map((pt, idx) => (
            <text
              key={`lbl-${idx}`}
              x={pt.x}
              y={padT + plotH + 42}
              textAnchor="middle"
              fill={
                idx === coords.length - 1 && crashProgress > 0.5
                  ? ATHAR_MOTION_PALETTE.red
                  : idx === peakIndex && riseProgress > 0.85
                    ? ATHAR_MOTION_PALETTE.goldLight
                    : ATHAR_MOTION_PALETTE.ivoryMuted
              }
              fontFamily={ATHAR_MOTION_FONTS.body}
              fontSize={isLandscape ? 22 : 24}
              fontWeight={700}
            >
              {pt.label}
            </text>
          ))}
        </svg>
      </div>
    </AbsoluteFill>
  );
};
