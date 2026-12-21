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
  renderMotionBidiText,
  type MotionChartPoint,
} from "./palette";

export interface DivergenceChartProps {
  /** Series A: Real Value (Archival Gold `#C9A86A`) */
  seriesA?: Array<MotionChartPoint | number>;
  /** Series B: Illusion / Bubble Price (Signal Red `#E04F33`) */
  seriesB?: Array<MotionChartPoint | number>;
  labelA?: string;
  labelB?: string;
  gapLabel?: string;
  ratioLabel?: string;
  title?: string;
  triggerFrame?: number;
  durationFrames?: number;
  clipSafe?: boolean;
}

const normalizeSeries = (
  raw: Array<MotionChartPoint | number> | undefined,
  fallback: MotionChartPoint[],
): MotionChartPoint[] => {
  if (!Array.isArray(raw) || raw.length < 2) return fallback;
  return raw.map((item, idx) =>
    typeof item === "number"
      ? { label: String(idx + 1), value: Number.isFinite(item) ? item : 0 }
      : {
          label: cleanArabicMotionText(item.label || String(idx + 1)),
          value: Number.isFinite(item.value) ? item.value : 0,
        },
  );
};

/**
 * Motion Primitive #2: `DivergenceChart`
 * Two live-drawn curves separating over time (Gold Series A vs Signal Red Series B)
 * with an expanding double-arrow gap indicator and live percentage/ratio label.
 * STRICT TOPIC-BOUND: renders NOTHING if real numeric series (<2 points) are absent.
 */
export const DivergenceChart: React.FC<DivergenceChartProps> = ({
  seriesA,
  seriesB,
  labelA = "",
  labelB = "",
  gapLabel = "",
  ratioLabel,
  title,
  triggerFrame = 18,
  durationFrames = 150,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;

  const goldSeries = useMemo(() => normalizeSeries(seriesA, []), [seriesA]);
  const redSeries = useMemo(() => normalizeSeries(seriesB, []), [seriesB]);

  if (goldSeries.length < 2 || redSeries.length < 2) {
    return null;
  }

  const count = Math.max(2, Math.min(goldSeries.length, redSeries.length));
  const aPts = goldSeries.slice(0, count);
  const bPts = redSeries.slice(0, count);

  const startF = Math.max(0, triggerFrame - Math.round(0.35 * safeFps));
  const drawEnd = Math.min(
    Math.max(startF + 26, durationFrames - 18),
    startF + Math.round(1.15 * safeFps),
  );
  const drawProg = interpolate(frame, [startF, drawEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const gapSpring = spring({
    frame: Math.max(0, frame - Math.max(triggerFrame, Math.round(drawEnd * 0.72))),
    fps: safeFps,
    config: { damping: 14, stiffness: 180, mass: 0.75 },
  });

  const svgW = isLandscape ? (clipSafe ? 920 : 1240) : 920;
  const svgH = isLandscape ? 500 : 580;
  const padL = 82;
  const padR = 110;
  const padT = 72;
  const padB = 92;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const allVals = [...aPts.map((p) => p.value), ...bPts.map((p) => p.value)];
  const maxV = Math.max(1, ...allVals);
  const minV = Math.min(0, ...allVals);
  const rangeV = Math.max(1, maxV - minV);

  const mapPt = (val: number, i: number) => ({
    x: padL + (i / Math.max(1, count - 1)) * plotW,
    y: padT + plotH - ((val - minV) / rangeV) * plotH,
  });

  const coordsA = aPts.map((p, i) => ({ ...mapPt(p.value, i), label: p.label, value: p.value }));
  const coordsB = bPts.map((p, i) => ({ ...mapPt(p.value, i), label: p.label, value: p.value }));

  const pathA = coordsA.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const pathB = coordsB.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const gapPolygon = `${pathB} ${coordsA
    .slice()
    .reverse()
    .map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")} Z`;

  const lastA = coordsA[coordsA.length - 1];
  const lastB = coordsB[coordsB.length - 1];
  const gapX = lastA.x + 28;
  const topY = Math.min(lastA.y, lastB.y);
  const botY = Math.max(lastA.y, lastB.y);
  const midGapY = (topY + botY) / 2;
  const halfGap = ((botY - topY) / 2) * gapSpring;

  const finalRatio =
    lastA.value > 0 ? Math.abs(lastB.value / lastA.value) : Math.abs(lastB.value);
  const finalPctGap =
    lastA.value > 0 ? Math.round(((lastB.value - lastA.value) / lastA.value) * 100) : 0;
  const livePctGap = Math.round(finalPctGap * gapSpring);
  const liveBadgeText =
    ratioLabel ||
    (finalRatio >= 2
      ? `${(1 + (finalRatio - 1) * gapSpring).toFixed(1)}x`
      : `${livePctGap >= 0 ? "+" : ""}${formatMetricNumber(livePctGap)}%`);

  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1380 : 960;

  return (
    <AbsoluteFill
      data-component="DivergenceChart"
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
          gap: isLandscape ? 18 : 22,
        }}
      >
        {/* Title & Clean Legend */}
        <div
          style={{
            width: "100%",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            paddingInline: 12,
          }}
        >
          {title ? (
            <div
              style={{
                ...ARABIC_SAFE_TEXT_STYLE,
                fontFamily: ATHAR_MOTION_FONTS.display,
                fontSize: isLandscape ? 40 : 42,
                fontWeight: 800,
                color: ATHAR_MOTION_PALETTE.ivory,
              }}
            >
              {renderMotionBidiText(cleanArabicMotionText(title))}
            </div>
          ) : (
            <div />
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
            {cleanArabicMotionText(labelA) ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 14,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: ATHAR_MOTION_PALETTE.gold,
                  }}
                />
                <span
                  style={{
                    ...ARABIC_SAFE_TEXT_STYLE,
                    fontFamily: ATHAR_MOTION_FONTS.body,
                    fontSize: isLandscape ? 20 : 22,
                    fontWeight: 700,
                    color: ATHAR_MOTION_PALETTE.goldLight,
                  }}
                >
                  {cleanArabicMotionText(labelA)}
                </span>
              </div>
            ) : null}
            {cleanArabicMotionText(labelB) ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 14,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: ATHAR_MOTION_PALETTE.red,
                  }}
                />
                <span
                  style={{
                    ...ARABIC_SAFE_TEXT_STYLE,
                    fontFamily: ATHAR_MOTION_FONTS.body,
                    fontSize: isLandscape ? 20 : 22,
                    fontWeight: 700,
                    color: ATHAR_MOTION_PALETTE.red,
                  }}
                >
                  {cleanArabicMotionText(labelB)}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* SVG Dual-Curve Divergence Graphic */}
        <svg viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
          <defs>
            <linearGradient id="divGapFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ATHAR_MOTION_PALETTE.red} stopOpacity={0.28} />
              <stop offset="100%" stopColor={ATHAR_MOTION_PALETTE.gold} stopOpacity={0.04} />
            </linearGradient>
          </defs>

          {/* Gridlines */}
          {[0.25, 0.5, 0.75, 1].map((frac) => (
            <line
              key={frac}
              x1={padL}
              y1={padT + plotH * (1 - frac)}
              x2={padL + plotW}
              y2={padT + plotH * (1 - frac)}
              stroke="rgba(243, 240, 232, 0.08)"
              strokeDasharray="5 9"
            />
          ))}

          {/* Base Axis */}
          <line
            x1={padL}
            y1={padT + plotH}
            x2={padL + plotW}
            y2={padT + plotH}
            stroke="rgba(201, 168, 106, 0.45)"
            strokeWidth={2}
          />

          {/* Shaded Divergence Wedge */}
          <path d={gapPolygon} fill="url(#divGapFill)" opacity={drawProg * 0.92} />

          {/* Steady Gold Real Value Line */}
          <path
            d={pathA}
            pathLength={1}
            fill="none"
            stroke={ATHAR_MOTION_PALETTE.gold}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={drawProg >= 0.995 ? undefined : "1 1"}
            strokeDashoffset={drawProg >= 0.995 ? undefined : 1 - drawProg}
          />

          {/* Runaway Signal Red Illusion Price Line */}
          <path
            d={pathB}
            pathLength={1}
            fill="none"
            stroke={ATHAR_MOTION_PALETTE.red}
            strokeWidth={5.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={drawProg >= 0.995 ? undefined : "1 1"}
            strokeDashoffset={drawProg >= 0.995 ? undefined : 1 - drawProg}
          />

          {/* Endpoint Nodes */}
          {drawProg > 0.9 ? (
            <>
              <circle cx={lastA.x} cy={lastA.y} r={8} fill={ATHAR_MOTION_PALETTE.gold} stroke={ATHAR_MOTION_PALETTE.obsidian} strokeWidth={3} />
              <circle cx={lastB.x} cy={lastB.y} r={9} fill={ATHAR_MOTION_PALETTE.red} stroke={ATHAR_MOTION_PALETTE.ivory} strokeWidth={3} />
            </>
          ) : null}

          {/* Animated Expanding Double-Arrow Gap Indicator */}
          {gapSpring > 0.03 ? (
            <g opacity={gapSpring}>
              <line
                x1={gapX}
                y1={midGapY - halfGap}
                x2={gapX}
                y2={midGapY + halfGap}
                stroke={ATHAR_MOTION_PALETTE.red}
                strokeWidth={3.5}
              />
              {/* Top Arrowhead */}
              <path
                d={`M ${(gapX - 8).toFixed(1)} ${(midGapY - halfGap + 12).toFixed(1)} L ${gapX} ${(midGapY - halfGap).toFixed(1)} L ${(gapX + 8).toFixed(1)} ${(midGapY - halfGap + 12).toFixed(1)}`}
                fill="none"
                stroke={ATHAR_MOTION_PALETTE.red}
                strokeWidth={3.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Bottom Arrowhead */}
              <path
                d={`M ${(gapX - 8).toFixed(1)} ${(midGapY + halfGap - 12).toFixed(1)} L ${gapX} ${(midGapY + halfGap).toFixed(1)} L ${(gapX + 8).toFixed(1)} ${(midGapY + halfGap - 12).toFixed(1)}`}
                fill="none"
                stroke={ATHAR_MOTION_PALETTE.goldLight}
                strokeWidth={3.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Dashed Horizontal Callout Guides */}
              <line x1={lastB.x + 8} y1={lastB.y} x2={gapX} y2={lastB.y} stroke={ATHAR_MOTION_PALETTE.redBorder} strokeWidth={1.6} strokeDasharray="4 5" />
              <line x1={lastA.x + 8} y1={lastA.y} x2={gapX} y2={lastA.y} stroke={ATHAR_MOTION_PALETTE.goldBorder} strokeWidth={1.6} strokeDasharray="4 5" />
            </g>
          ) : null}

          {/* X-Axis Labels */}
          {coordsA.map((pt, i) => (
            <text
              key={`div-lbl-${i}`}
              x={pt.x}
              y={padT + plotH + 40}
              textAnchor="middle"
              fill={ATHAR_MOTION_PALETTE.ivoryMuted}
              fontFamily={ATHAR_MOTION_FONTS.body}
              fontSize={isLandscape ? 22 : 24}
              fontWeight={700}
            >
              {pt.label}
            </text>
          ))}
        </svg>

        {/* Bottom Live Gap Indicator Badge */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 16,
            padding: "10px 26px",
            borderRadius: 999,
            backgroundColor: "rgba(18, 20, 23, 0.9)",
            border: `1.5px solid ${ATHAR_MOTION_PALETTE.redBorder}`,
            boxShadow: "0 14px 36px rgba(10, 11, 13, 0.72)",
            opacity: Math.max(0.2, gapSpring),
            scale: `${(0.9 + gapSpring * 0.1).toFixed(4)}`,
          }}
        >
          {cleanArabicMotionText(gapLabel) ? (
            <span
              style={{
                ...ARABIC_SAFE_TEXT_STYLE,
                fontFamily: ATHAR_MOTION_FONTS.body,
                fontSize: isLandscape ? 24 : 26,
                fontWeight: 700,
                color: ATHAR_MOTION_PALETTE.ivory,
              }}
            >
              {cleanArabicMotionText(gapLabel)}
            </span>
          ) : null}
          <BidiIsolate
            style={{
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize: isLandscape ? 30 : 32,
              fontWeight: 900,
              color: ATHAR_MOTION_PALETTE.red,
            }}
          >
            {liveBadgeText}
          </BidiIsolate>
        </div>
      </div>
    </AbsoluteFill>
  );
};
