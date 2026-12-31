import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { BoilingVectorPath } from "../motion/PaperElements";
import { MIN_ENTRANCE_SCALE, softLand } from "../motion/physics";
import {
  SEMANTIC_ICON_DETAILS,
  SEMANTIC_ICON_PATHS,
  buildCurvedEdgePath,
  evolvePath,
  samplePathTracer,
  type VectorIconShape,
} from "../motion/vectorMath";
import { ARABIC_FONT_FAMILIES } from "../shared/collage/ArabicKineticText";
import { SafeImg } from "../shared/collage/SafeImg";
import { COLLAGE_PALETTE } from "../shared/collage/collage-engine/palette";
import type { VectorPrismEdgeSpec, VectorPrismNodeSpec } from "../shared/collage/types";
import { computeVectorNodeScreenRect } from "./layoutContract";

export interface VectorPrismStageProps {
  nodes: ReadonlyArray<VectorPrismNodeSpec>;
  edges?: ReadonlyArray<VectorPrismEdgeSpec>;
  morphFrom?: VectorIconShape;
  morphTo?: VectorIconShape;
  durationFrames: number;
  bgBlurUrl?: string | null;
  accent?: "gold" | "crimson";
}

/**
 * Structured Semantic SVG Choreography Stage (`vector_prism`).
 * - Consumes `motion_spec.nodes` (max 4), `edges`, and `morph_from -> morph_to` from `visual_director.py`.
 * - Draws curved connecting paths via `@remotion/paths` `evolvePath`.
 * - Animates glowing directional tracer pulses along curves via `getPointAtLength`/`getTangentAtLength`.
 * - Performs true shape morphing via `interpolatePath` inside the central emblem when specified.
 * - Applies quantized `Line Boil` (`BoilingVectorPath`, updates every 3 frames via `noise2D`).
 * - Pins crisp HTML `dir="rtl"` labels directly to exact node screen coordinates (ZERO `<svg><text>`!).
 */
export const VectorPrismStage: React.FC<VectorPrismStageProps> = ({
  nodes,
  edges = [],
  morphFrom,
  morphTo,
  durationFrames,
  bgBlurUrl,
  accent = "gold",
}) => {
  const localFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeNodes = nodes.slice(0, 4);
  if (safeNodes.length < 2) return null;

  const accentHex = accent === "crimson" ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;
  const nodeSize = isLandscape ? 104 : 116;

  const positioned = safeNodes.map((node) => ({
    node,
    rect: computeVectorNodeScreenRect(node.x, node.y, width, height, nodeSize),
  }));
  const byId = new Map(positioned.map((p) => [p.node.id, p]));

  const normEdges =
    edges.length > 0
      ? edges
      : safeNodes.slice(0, -1).map((n, i) => ({
          from: n.id,
          to: safeNodes[i + 1].id,
          curve: i % 2 === 0 ? 0.24 : -0.24,
        }));

  const morphProgress = Math.max(
    0,
    Math.min(1, softLand(Math.max(0, Math.min(1, (localFrame - 10) / Math.max(18, durationFrames * 0.6))))),
  );

  return (
    <AbsoluteFill
      data-component="VectorPrismStage"
      data-node-count={String(safeNodes.length)}
      data-edge-count={String(normEdges.length)}
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {bgBlurUrl ? (
        <AbsoluteFill style={{ opacity: 0.24 }}>
          <SafeImg src={bgBlurUrl} alt="" fallback={null} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </AbsoluteFill>
      ) : null}

      {/* Full-canvas pure vector layer (curves + morph emblem + tracer pulses — ZERO <svg><text>!) */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        {/* Optional central shape-morphing prism emblem via interpolatePath */}
        {morphFrom && morphTo ? (
          <g
            transform={`translate(${(width * 0.5 - 110).toFixed(1)}, ${(isLandscape ? height * 0.24 : 330).toFixed(1)}) scale(2.2)`}
            opacity={0.14}
          >
            <BoilingVectorPath
              d={SEMANTIC_ICON_PATHS[morphFrom]}
              morphTo={morphTo}
              morphProgress={morphProgress}
              stroke={accentHex}
              strokeWidth={1.6}
              seedKey={`vp-morph-${morphFrom}-${morphTo}`}
            />
          </g>
        ) : null}

        {/* Curved connecting edges drawn via evolvePath + tracer pulses via getPointAtLength */}
        {normEdges.map((edge, idx) => {
          const src = byId.get(edge.from);
          const dst = byId.get(edge.to);
          if (!src || !dst) return null;

          const d = buildCurvedEdgePath(
            src.rect.cx,
            src.rect.cy,
            dst.rect.cx,
            dst.rect.cy,
            edge.curve ?? 0.22,
          );
          const edgeStart = 6 + idx * 5;
          const drawRaw = Math.max(0, Math.min(1, (localFrame - edgeStart) / 16));
          const drawEased = Math.max(0.01, softLand(drawRaw));
          const evo = evolvePath(drawEased, d);

          const pulseT = ((localFrame - edgeStart) * 0.022 + idx * 0.31) % 1;
          const pulse = drawRaw > 0.4 && pulseT >= 0 ? samplePathTracer(d, pulseT) : null;

          return (
            <g key={`${edge.from}-${edge.to}-${idx}`}>
              <path
                d={d}
                fill="none"
                stroke={COLLAGE_PALETTE.gold}
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={evo.strokeDasharray}
                strokeDashoffset={evo.strokeDashoffset}
                opacity="0.72"
              />
              {pulse ? (
                <g transform={`translate(${pulse.x.toFixed(1)}, ${pulse.y.toFixed(1)}) rotate(${pulse.angleDeg.toFixed(1)})`}>
                  <polygon points="10,0 -7,-6 -4,0 -7,6" fill={COLLAGE_PALETTE.goldBright} />
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Semantic Nodes: SVG Icon Shape + HTML RTL Label pinned to exact screen coordinates */}
      {positioned.map(({ node, rect }, idx) => {
        const staggerStart = idx * 4;
        const enterRaw = Math.max(0, Math.min(1, (localFrame - staggerStart) / 12));
        const eased = softLand(enterRaw);
        const scale = MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * eased;
        const slideY = (1 - eased) * 26;
        const iconShape: VectorIconShape = node.icon_shape in SEMANTIC_ICON_PATHS ? node.icon_shape : "circle";
        const details = SEMANTIC_ICON_DETAILS[iconShape] ?? [];
        const nodeColor = idx === 0 ? COLLAGE_PALETTE.crimson : idx === safeNodes.length - 1 ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.paperLight;

        return (
          <React.Fragment key={node.id}>
            {/* Vector Icon Node */}
            <div
              data-prism-node={node.id}
              data-icon-shape={iconShape}
              style={{
                position: "absolute",
                left: rect.iconBox.x,
                top: rect.iconBox.y,
                width: rect.iconBox.width,
                height: rect.iconBox.height,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(20, 23, 29, 0.92)",
                border: `2.5px solid ${nodeColor}`,
                borderRadius: "50%",
                transform: `translate3d(0px, ${slideY.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`,
                opacity: Math.max(0, Math.min(1, enterRaw * 1.6)),
              }}
            >
              <svg width="64%" height="64%" viewBox="0 0 100 100" style={{ overflow: "visible" }}>
                <BoilingVectorPath
                  d={SEMANTIC_ICON_PATHS[iconShape]}
                  drawProgress={Math.max(0.05, eased)}
                  stroke={nodeColor}
                  strokeWidth={5.2}
                  seedKey={`vp-node-${node.id}`}
                />
                {details.map((dd, di) => (
                  <BoilingVectorPath
                    key={di}
                    d={dd}
                    drawProgress={Math.max(0.05, eased)}
                    stroke={nodeColor}
                    strokeWidth={3.8}
                    seedKey={`vp-detail-${node.id}-${di}`}
                  />
                ))}
              </svg>
            </div>

            {/* HTML RTL Node Label (NEVER <svg><text>!) */}
            <div
              data-prism-label={node.id}
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                left: rect.labelBox.x,
                top: rect.labelBox.y,
                width: rect.labelBox.width,
                height: rect.labelBox.height,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: isLandscape ? 24 : 27,
                fontWeight: 800,
                color: COLLAGE_PALETTE.textPrimary,
                lineHeight: 1.25,
                backgroundColor: "rgba(14, 16, 20, 0.84)",
                borderBottom: `3px solid ${nodeColor}`,
                paddingInline: 10,
                transform: `translate3d(0px, ${(slideY * 0.8).toFixed(1)}px, 0px)`,
                opacity: Math.max(0, Math.min(1, enterRaw * 1.5)),
                overflow: "visible",
              }}
            >
              {node.label_ar}
            </div>
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};
