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
  CENTER_CROP_BAND_16X9,
  isEnglishStyleMetadata,
  isStopWordOrFragment,
  renderMotionBidiText,
  sanitizeSemanticLabel,
  type MotionFlowNode,
} from "./palette";

export interface FlowArrowsProps {
  /** Sequence of nodes (accepts Prompt 1 `string[]` or structured `MotionFlowNode[]`) */
  nodes?: Array<string | MotionFlowNode>;
  /** Draw bidirectional exchange arrows (`⇄`) between adjacent nodes */
  bidirectional?: boolean;
  title?: string;
  triggerFrame?: number;
  clipSafe?: boolean;
}

/**
 * Motion Primitive #4: `FlowArrows`
 * Curved SVG bezier arrows drawing in real time connecting cause → effect or bidirectional exchange (`⇄`)
 * between animated dark-glass nodes with traveling light pulses along each path.
 */
export const FlowArrows: React.FC<FlowArrowsProps> = ({
  nodes,
  bidirectional = false,
  title,
  triggerFrame = 8,
  clipSafe = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const t = frame / safeFps;

  const defaultStages = ["شراء الورق", "تضخم الوهم", "انهيار فوري"];
  const safeTitle =
    title && !isEnglishStyleMetadata(title) && !isStopWordOrFragment(title)
      ? sanitizeSemanticLabel(title, "", 5)
      : "";

  const normalizedNodes = useMemo<MotionFlowNode[]>(() => {
    const raw = Array.isArray(nodes) ? nodes : [];
    const cleaned = raw
      .slice(0, 4)
      .map((n, idx): MotionFlowNode | null => {
        const rawLabel = typeof n === "string" ? n : n?.label;
        if (!rawLabel || isEnglishStyleMetadata(rawLabel) || isStopWordOrFragment(rawLabel)) {
          return null;
        }
        const safeLabel = sanitizeSemanticLabel(rawLabel, "", 4);
        if (!safeLabel) return null;
        if (typeof n === "string") {
          return {
            label: safeLabel,
            accent: idx === raw.length - 1 ? "red" : idx === 0 ? "gold" : "ivory",
          };
        }
        const safeSub =
          n.sublabel && !isEnglishStyleMetadata(n.sublabel) && !isStopWordOrFragment(n.sublabel)
            ? sanitizeSemanticLabel(n.sublabel, "", 4)
            : undefined;
        return {
          label: safeLabel,
          sublabel: safeSub || undefined,
          accent: n.accent ?? (idx === raw.length - 1 ? "red" : "gold"),
        };
      })
      .filter((x): x is MotionFlowNode => x !== null);

    if (cleaned.length >= 2) {
      return cleaned.map((node, i) => ({
        ...node,
        accent: i === cleaned.length - 1 ? "red" : node.accent ?? (i === 0 ? "gold" : "ivory"),
      }));
    }
    return defaultStages.map((lbl, idx) => ({
      label: lbl,
      accent: idx === defaultStages.length - 1 ? "red" : idx === 0 ? "gold" : "ivory",
    }));
  }, [nodes]);

  const count = normalizedNodes.length;
  const useHorizontal = isLandscape;
  const svgW = useHorizontal ? (clipSafe ? 920 : 1280) : 900;
  const svgH = useHorizontal ? 420 : Math.min(820, 240 * count);

  const positions = normalizedNodes.map((_, idx) => {
    if (useHorizontal) {
      // RTL reading order: first node on the RIGHT, flowing LEFT
      const padX = clipSafe ? 128 : 148;
      const span = svgW - padX * 2;
      const frac = count > 1 ? idx / (count - 1) : 0.5;
      const x = svgW - padX - frac * span;
      const y = svgH / 2 + (idx % 2 === 0 ? -18 : 18);
      return { x, y };
    }
    const padY = 112;
    const span = svgH - padY * 2;
    const frac = count > 1 ? idx / (count - 1) : 0.5;
    return { x: svgW / 2 + (idx % 2 === 0 ? -24 : 24), y: padY + frac * span };
  });

  const maxContainerW = isLandscape && clipSafe ? CENTER_CROP_BAND_16X9.contentMaxWidthPx : isLandscape ? 1380 : 960;

  return (
    <AbsoluteFill
      data-component="FlowArrows"
      data-bidirectional={bidirectional ? "true" : "false"}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        paddingInline: isLandscape ? 56 : 44,
        paddingTop: isLandscape ? 72 : 165,
        paddingBottom: isLandscape ? 128 : 295,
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
          gap: 24,
        }}
      >
        {safeTitle ? (
          <div
            style={{
              ...ARABIC_SAFE_TEXT_STYLE,
              fontFamily: ATHAR_MOTION_FONTS.display,
              fontSize: isLandscape ? 42 : 44,
              fontWeight: 800,
              color: ATHAR_MOTION_PALETTE.ivory,
              textAlign: "center",
            }}
          >
            {renderMotionBidiText(safeTitle)}
          </div>
        ) : null}

        <svg viewBox={`0 0 ${svgW} ${svgH}`} style={{ width: "100%", height: "auto", overflow: "visible" }}>
          <defs>
            <filter id="flowPulseGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Curved Bezier Arrows & Traveling Light Pulses */}
          {positions.slice(0, -1).map((fromPt, idx) => {
            const toPt = positions[idx + 1];
            const arrowStart = Math.max(0, triggerFrame + idx * Math.round(0.38 * safeFps));
            const arrowDraw = interpolate(
              frame,
              [arrowStart, arrowStart + Math.round(0.55 * safeFps)],
              [0, 1],
              {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: Easing.out(Easing.cubic),
              },
            );

            const midX = (fromPt.x + toPt.x) / 2;
            const midY = (fromPt.y + toPt.y) / 2;
            const ctrlX = useHorizontal ? midX : midX + (idx % 2 === 0 ? 110 : -110);
            const ctrlY = useHorizontal ? midY + (idx % 2 === 0 ? -74 : 74) : midY;
            const d = `M ${fromPt.x.toFixed(1)} ${fromPt.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${toPt.x.toFixed(1)} ${toPt.y.toFixed(1)}`;

            // Quadratic bezier evaluation for traveling glowing pulse dot
            const pulseU = (t * 0.65 + idx * 0.37) % 1;
            const invU = 1 - pulseU;
            const pulseX = invU * invU * fromPt.x + 2 * invU * pulseU * ctrlX + pulseU * pulseU * toPt.x;
            const pulseY = invU * invU * fromPt.y + 2 * invU * pulseU * ctrlY + pulseU * pulseU * toPt.y;

            const isFinalEdge = idx === count - 2;
            const edgeColor = isFinalEdge ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.gold;

            return (
              <g key={`edge-${idx}`}>
                <path
                  d={d}
                  pathLength={1}
                  fill="none"
                  stroke={edgeColor}
                  strokeWidth={4}
                  strokeLinecap="round"
                  strokeDasharray={arrowDraw >= 0.995 ? undefined : "1 1"}
                  strokeDashoffset={arrowDraw >= 0.995 ? undefined : 1 - arrowDraw}
                  opacity={0.85}
                />
                {arrowDraw > 0.7 ? (
                  <text
                    x={ctrlX}
                    y={useHorizontal ? (ctrlY + (idx % 2 === 0 ? 34 : -22)) : ctrlY + 6}
                    textAnchor="middle"
                    fill={ATHAR_MOTION_PALETTE.goldLight}
                    fontFamily={ATHAR_MOTION_FONTS.body}
                    fontSize={24}
                    fontWeight={800}
                    opacity={Math.min(1, (arrowDraw - 0.7) / 0.3)}
                  >
                    {bidirectional ? "⇄" : useHorizontal ? "←" : "↓"}
                  </text>
                ) : null}
                {arrowDraw > 0.45 ? (
                  <circle
                    cx={pulseX}
                    cy={pulseY}
                    r={7}
                    fill={isFinalEdge ? ATHAR_MOTION_PALETTE.red : ATHAR_MOTION_PALETTE.goldLight}
                    filter="url(#flowPulseGlow)"
                  />
                ) : null}
              </g>
            );
          })}

          {/* Animated Dark-Glass Nodes */}
          {normalizedNodes.map((node, idx) => {
            const pt = positions[idx];
            const nodeDelay = Math.max(0, triggerFrame + idx * Math.round(0.28 * safeFps) - 4);
            const nodeSp = spring({
              frame: Math.max(0, frame - nodeDelay),
              fps: safeFps,
              config: { damping: 14, stiffness: 190, mass: 0.74 },
            });
            const accentColor =
              node.accent === "red"
                ? ATHAR_MOTION_PALETTE.red
                : node.accent === "emerald"
                  ? ATHAR_MOTION_PALETTE.emerald
                  : ATHAR_MOTION_PALETTE.gold;
            const nodeW = useHorizontal ? (count >= 4 ? 196 : 240) : 390;
            const nodeH = useHorizontal ? 124 : 112;

            return (
              <g
                key={`node-${idx}`}
                transform={`translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) scale(${(0.84 + nodeSp * 0.16).toFixed(4)})`}
                opacity={Math.min(1, nodeSp * 1.25)}
              >
                <rect
                  x={-nodeW / 2}
                  y={-nodeH / 2}
                  width={nodeW}
                  height={nodeH}
                  rx={18}
                  fill="rgba(18, 20, 23, 0.90)"
                  stroke={accentColor}
                  strokeWidth={2.5}
                />
                <circle
                  cx={nodeW / 2 - 22}
                  cy={-nodeH / 2 + 22}
                  r={6}
                  fill={accentColor}
                />
                <foreignObject x={-nodeW / 2 + 16} y={-nodeH / 2 + 14} width={nodeW - 32} height={nodeH - 28}>
                  <div
                    dir="rtl"
                    lang="ar"
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      textAlign: "center",
                      gap: 4,
                      overflow: "visible",
                    }}
                  >
                    <span
                      style={{
                        ...ARABIC_SAFE_TEXT_STYLE,
                        fontFamily: ATHAR_MOTION_FONTS.display,
                        fontSize: isLandscape ? 24 : 28,
                        fontWeight: 800,
                        lineHeight: 1.24,
                        color: ATHAR_MOTION_PALETTE.ivory,
                      }}
                    >
                      {renderMotionBidiText(node.label)}
                    </span>
                    {node.sublabel ? (
                      <span
                        style={{
                          fontFamily: ATHAR_MOTION_FONTS.body,
                          fontSize: 16,
                          color: accentColor,
                          fontWeight: 600,
                        }}
                      >
                        {renderMotionBidiText(node.sublabel)}
                      </span>
                    ) : null}
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </svg>
      </div>
    </AbsoluteFill>
  );
};
