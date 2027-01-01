import React, { useMemo } from "react";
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
import type { VectorPrismEdgeSpec, VectorPrismNodeSpec } from "../shared/collage/types";
import { resolveActSafeBounds } from "./layoutContract";

const STAGE_BASE_BG = "#161B24";
const CARD_BG = "#1F2633";
const GOLD_PRIMARY = "#D4AF37";
const GOLD_BRIGHT = "#F2C94C";
const GOLD_BORDER = "#E5C158";
const IVORY_HIGH = "#FAF6EE";
const CRIMSON_BADGE = "#E53935";
const INK_DARK = "#0E1014";

export interface VectorPrismStageProps {
  nodes?: ReadonlyArray<VectorPrismNodeSpec>;
  edges?: ReadonlyArray<VectorPrismEdgeSpec>;
  morphFrom?: VectorIconShape;
  morphTo?: VectorIconShape;
  /** Optional progressive spotlight index (`0, 1, 2`); when omitted, staggers progressively across the beat. */
  activeIndex?: number | null;
  /** Optional ending spotlight index so a final beat smoothly sweeps through remaining cards (e.g. `02 -> 03`). */
  activeIndexEnd?: number | null;
  durationFrames: number;
  fallbackText?: string | null;
  mediaUrl?: string | null;
  bgBlurUrl?: string | null;
  accent?: "gold" | "crimson";
}

const SHAPE_CYCLE: ReadonlyArray<VectorIconShape> = ["brain", "barrier", "target", "shield"];

function deriveFallbackNodes(fallbackText: string | null | undefined): VectorPrismNodeSpec[] {
  const cleaned = String(fallbackText || "")
    .replace(/[«»"'()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawClauses = cleaned
    .split(/[،؛:.!؟—–]+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3);

  const labels: string[] = [];
  if (rawClauses.length >= 2) {
    for (const cl of rawClauses.slice(0, 3)) {
      labels.push(cl.split(/\s+/).slice(0, 4).join(" "));
    }
  } else {
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length >= 4) {
      const mid = Math.ceil(words.length / 2);
      labels.push(words.slice(0, Math.min(4, mid)).join(" "));
      labels.push(words.slice(mid, Math.min(words.length, mid + 4)).join(" "));
    } else if (words.length >= 2) {
      labels.push(words.slice(0, 2).join(" "));
      labels.push(words.slice(2).join(" ") || "النتيجة");
    } else {
      labels.push(cleaned || "نقطة البداية");
      labels.push("الأثر الحاسم");
    }
  }

  return labels.slice(0, 4).map((label, idx) => ({
    id: `fb-n${idx + 1}`,
    label_ar: label,
    icon_shape: SHAPE_CYCLE[idx % SHAPE_CYCLE.length],
    x: idx % 2 === 0 ? 0.34 : 0.66,
    y: 0.25 + idx * 0.22,
  }));
}

/**
 * High-Contrast Architectural Vector Prism Stage (`vector_prism`).
 * - Fixes Tile 5 faint/muddy low-contrast floating UI:
 *   bold `#1F2633` architectural cards with `3px solid #E5C158`, solid `#D4AF37` icon badges
 *   carrying crisp dark `#0E1014` icons, massive `#FAF6EE` bold `44px–50px` Arabic labels,
 *   and thick `5px` `#F2C94C` connecting SVG paths with bold arrowheads.
 * - Expands generously across `y: 200..1180` on vertical 9:16 (strictly above `y=1280` safe zone).
 * - Guaranteed non-empty Arabic fallback nodes when `motion_spec.nodes` is omitted or incomplete;
 *   NEVER returns `null` and hits `opacity >= 0.9` by frame 4.
 * - Cinema-CPU studio lighting: warm golden radial rim glow, elevated card shadows,
 *   glowing gold SVG connector paths, and crisp `textShadow` (ZERO `<svg><text>` or WebGL).
 */
export const VectorPrismStage: React.FC<VectorPrismStageProps> = ({
  nodes = [],
  edges = [],
  morphFrom,
  morphTo,
  activeIndex = null,
  activeIndexEnd = null,
  durationFrames,
  fallbackText = null,
  mediaUrl = null,
  bgBlurUrl = null,
  accent = "gold",
}) => {
  const localFrame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeBounds = resolveActSafeBounds(width, height);
  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationFrames)));
  const bgScale = 1.04 + progress * 0.06;
  const bgDriftX = Math.sin(progress * Math.PI) * 16;

  const safeNodes = useMemo<VectorPrismNodeSpec[]>(() => {
    const fallbackList = deriveFallbackNodes(fallbackText);
    const cleaned = (Array.isArray(nodes) ? nodes : [])
      .filter((n) => n && typeof n === "object")
      .slice(0, 4)
      .map((n, idx) => ({
        id: String(n.id || `n${idx + 1}`),
        label_ar:
          String(n.label_ar || "").trim() ||
          fallbackList[idx]?.label_ar ||
          fallbackList[0]?.label_ar ||
          "المحطة الأساسية",
        icon_shape: (n.icon_shape in SEMANTIC_ICON_PATHS
          ? n.icon_shape
          : SHAPE_CYCLE[idx % SHAPE_CYCLE.length]) as VectorIconShape,
        x: Number.isFinite(n.x) ? n.x : 0.5,
        y: Number.isFinite(n.y) ? n.y : 0.35 + idx * 0.16,
      }));
    if (cleaned.length >= 2) return cleaned;
    if (cleaned.length === 1) {
      return [
        cleaned[0],
        {
          id: "fb-n2",
          label_ar: fallbackList[1]?.label_ar || "الأثر الحاسم",
          icon_shape: "shield",
          x: 0.68,
          y: 0.62,
        },
      ];
    }
    return fallbackList;
  }, [nodes, fallbackText]);

  const count = safeNodes.length;
  const effectiveActiveIndex = (() => {
    const safeDur = Math.max(1, durationFrames);
    const ratio = Math.max(0, Math.min(0.9999, Math.max(0, localFrame) / safeDur));
    if (typeof activeIndex === "number" && Number.isFinite(activeIndex)) {
      const startIdx = Math.max(0, Math.min(count - 1, Math.floor(activeIndex)));
      if (typeof activeIndexEnd === "number" && Number.isFinite(activeIndexEnd)) {
        const endIdx = Math.max(startIdx, Math.min(count - 1, Math.floor(activeIndexEnd)));
        if (endIdx > startIdx) {
          const span = endIdx - startIdx + 1;
          return Math.min(endIdx, startIdx + Math.floor(ratio * span));
        }
      }
      return startIdx;
    }
    return Math.max(0, Math.min(count - 1, Math.floor(ratio * count)));
  })();
  const backdropSrc = mediaUrl || bgBlurUrl || null;
  const accentHex = accent === "crimson" ? CRIMSON_BADGE : GOLD_PRIMARY;
  const frameMaxWidth = isLandscape ? safeBounds.stageBox.width : 940;
  const frameWidthCss: string | number = isLandscape ? safeBounds.stageBox.width : "92%";
  const frameW = isLandscape ? safeBounds.stageBox.width : Math.min(940, Math.round(width * 0.92));
  const frameLeft = isLandscape ? safeBounds.stageBox.x : Math.round((width - frameW) / 2);

  // Compute generous architectural card rectangles strictly centered inside x in [70..1010] on 1080x1920
  const cardLayout = useMemo(() => {
    if (!isLandscape) {
      const topY = count === 2 ? 250 : 216;
      const bottomLimit = 1164;
      const availH = bottomLimit - topY;
      const cardH = count === 2 ? 286 : count === 3 ? 242 : 194;
      const gap = count > 1 ? Math.max(46, Math.round((availH - cardH * count) / (count - 1))) : 0;
      const totalStackH = cardH * count + gap * Math.max(0, count - 1);
      const startY = topY + Math.max(0, Math.round((availH - totalStackH) * 0.5));
      const cardW = Math.min(828, frameW - 88);
      const badgeSize = count === 4 ? 86 : 98;

      return safeNodes.map((node, idx) => {
        const staggerRight = idx % 2 === 1;
        const x = staggerRight
          ? frameLeft + frameW - cardW
          : frameLeft;
        const y = startY + idx * (cardH + gap);
        return {
          node,
          x,
          y,
          w: cardW,
          h: cardH,
          badgeSize,
          cx: x + cardW * 0.5,
          cy: y + cardH * 0.5,
        };
      });
    }

    // Landscape 16:9 horizontal architectural cards inside safe bounds
    const cardGap = 44;
    const totalW = safeBounds.stageBox.width;
    const cardW = Math.floor((totalW - cardGap * Math.max(0, count - 1)) / Math.max(1, count));
    const cardH = count <= 3 ? 310 : 280;
    const centerBaseY = safeBounds.stageBox.y + Math.round((safeBounds.stageBox.height - cardH) * 0.5);

    return safeNodes.map((node, idx) => {
      const x = safeBounds.stageBox.x + idx * (cardW + cardGap);
      const yOffset = count >= 3 ? (idx % 2 === 0 ? -42 : 42) : 0;
      const y = Math.max(
        safeBounds.stageBox.y + 18,
        Math.min(safeBounds.subtitleSafeTopY - cardH - 22, centerBaseY + yOffset),
      );
      return {
        node,
        x,
        y,
        w: cardW,
        h: cardH,
        badgeSize: 90,
        cx: x + cardW * 0.5,
        cy: y + cardH * 0.5,
      };
    });
  }, [safeNodes, count, isLandscape, safeBounds, frameLeft, frameW]);

  const byId = new Map(cardLayout.map((c) => [c.node.id, c]));

  const normEdges =
    edges && edges.length > 0
      ? edges.filter((e) => byId.has(e.from) && byId.has(e.to))
      : [];
  const effectiveEdges =
    normEdges.length > 0
      ? normEdges
      : safeNodes.slice(0, -1).map((n, i) => ({
          from: n.id,
          to: safeNodes[i + 1].id,
          curve: i % 2 === 0 ? 0.34 : -0.34,
        }));

  const morphProgress = Math.max(
    0,
    Math.min(1, softLand(Math.max(0, Math.min(1, (localFrame - 4) / Math.max(16, durationFrames * 0.55))))),
  );
  const labelFontSize = isLandscape ? (count >= 4 ? 28 : 34) : count >= 4 ? 44 : 48;

  return (
    <AbsoluteFill
      data-component="VectorPrismStage"
      data-node-count={String(safeNodes.length)}
      data-edge-count={String(effectiveEdges.length)}
      data-active-index={String(effectiveActiveIndex)}
      style={{
        backgroundColor: STAGE_BASE_BG,
        overflow: "hidden",
      }}
    >
      {backdropSrc ? (
        <>
          <AbsoluteFill
            data-backdrop-src={backdropSrc}
            style={{
              opacity: 0.5,
              transform: `translate3d(${bgDriftX.toFixed(1)}px, 0px, 0px) scale(${bgScale.toFixed(4)})`,
              transformOrigin: "50% 45%",
            }}
          >
            <SafeImg
              src={backdropSrc}
              alt=""
              fallback={null}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          </AbsoluteFill>
          <AbsoluteFill
            aria-hidden
            style={{ backgroundColor: "rgba(14, 18, 26, 0.42)", pointerEvents: "none" }}
          />
        </>
      ) : null}

      {/* Controlled warm golden studio rim light behind architectural cards */}
      <AbsoluteFill
        aria-hidden
        data-layer="studio-rim-glow"
        style={{
          pointerEvents: "none",
          background:
            accent === "crimson"
              ? "radial-gradient(ellipse 68% 54% at 50% 42%, rgba(229, 57, 53, 0.14) 0%, rgba(242, 201, 76, 0.11) 44%, rgba(22, 27, 36, 0) 78%)"
              : "radial-gradient(ellipse 68% 54% at 50% 42%, rgba(242, 201, 76, 0.17) 0%, rgba(212, 175, 55, 0.08) 44%, rgba(22, 27, 36, 0) 78%)",
        }}
      />

      {/* Architectural bright-gold edge framing centered symmetrically */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: isLandscape ? safeBounds.stageBox.y - 8 : 178,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_PRIMARY,
          opacity: 0.35,
          boxSizing: "border-box",
        }}
      />
      <div
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: isLandscape ? safeBounds.subtitleSafeTopY - 6 : 1196,
          width: frameWidthCss,
          maxWidth: frameMaxWidth,
          margin: "0 auto",
          height: 3,
          backgroundColor: GOLD_PRIMARY,
          opacity: 0.35,
          boxSizing: "border-box",
        }}
      />

      {/* Full-canvas SVG layer: morph prism emblem + thick 5px #F2C94C curved paths + bold arrowheads */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          filter: "drop-shadow(0 0 10px rgba(242, 201, 76, 0.38))",
        }}
      >
        {morphFrom && morphTo ? (
          <g
            transform={`translate(${(width * 0.5 - 150).toFixed(1)}, ${(isLandscape ? height * 0.14 : 460).toFixed(1)}) scale(3.0)`}
            opacity={0.22}
          >
            <BoilingVectorPath
              d={SEMANTIC_ICON_PATHS[morphFrom]}
              morphTo={morphTo}
              morphProgress={morphProgress}
              stroke={accentHex}
              strokeWidth={1.8}
              seedKey={`vp-morph-${morphFrom}-${morphTo}`}
            />
          </g>
        ) : null}

        {effectiveEdges.map((edge, idx) => {
          const src = byId.get(edge.from);
          const dst = byId.get(edge.to);
          if (!src || !dst) return null;

          // Connect outer anchor edges cleanly so thick gold curves & bold arrowheads are fully visible
          const sx = isLandscape ? src.x + src.w : src.cx;
          const sy = isLandscape ? src.cy : src.y + src.h;
          const ex = isLandscape ? dst.x : dst.cx;
          const ey = isLandscape ? dst.cy : dst.y - 4;
          const d = buildCurvedEdgePath(sx, sy, ex, ey, edge.curve ?? (idx % 2 === 0 ? 0.32 : -0.32));

          // Always visible from frame 0, finishing draw crisply by frame 10
          const drawEased = Math.max(0.55, softLand(Math.min(1, (localFrame + 4 - idx * 2) / 10)));
          const evo = evolvePath(drawEased, d);
          const endArrow = samplePathTracer(d, 0.99);
          const pulseT = ((localFrame * 0.025 + idx * 0.35) % 0.85) + 0.08;
          const pulse = samplePathTracer(d, pulseT);

          const edgeRevealed = idx < effectiveActiveIndex;
          return (
            <g key={`${edge.from}-${edge.to}-${idx}`}>
              <path
                d={d}
                fill="none"
                stroke={GOLD_BRIGHT}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={evo.strokeDasharray}
                strokeDashoffset={evo.strokeDashoffset}
                opacity={edgeRevealed ? "0.96" : "0.24"}
              />
              {endArrow ? (
                <g
                  transform={`translate(${endArrow.x.toFixed(1)}, ${endArrow.y.toFixed(1)}) rotate(${endArrow.angleDeg.toFixed(1)})`}
                  opacity={edgeRevealed ? "0.96" : "0.28"}
                >
                  <polygon points="10,0 -14,-11 -9,0 -14,11" fill={GOLD_BRIGHT} />
                </g>
              ) : null}
              {pulse && edgeRevealed ? (
                <g
                  transform={`translate(${pulse.x.toFixed(1)}, ${pulse.y.toFixed(1)}) rotate(${pulse.angleDeg.toFixed(1)})`}
                >
                  <polygon points="11,0 -8,-7 -5,0 -8,7" fill={IVORY_HIGH} opacity="0.92" />
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* High-Contrast Progressive Reveal Architectural Cards (HTML RTL — ZERO <svg><text>!) */}
      {cardLayout.map((item, idx) => {
        const { node, x, y, w, h, badgeSize } = item;
        const enterT = softLand(Math.max(0, Math.min(1, (localFrame + 2 - idx * 2) / 9)));
        const isCompleted = idx < effectiveActiveIndex;
        const isActive = idx === effectiveActiveIndex;
        const cardState = isCompleted ? "completed" : isActive ? "active" : "locked";
        const baseEnterScale = MIN_ENTRANCE_SCALE + (1 - MIN_ENTRANCE_SCALE) * Math.max(0.58, enterT);
        const stateScale = isActive ? 1.03 : isCompleted ? 0.99 : 0.97;
        const scale = baseEnterScale * stateScale;
        const slideY = isActive ? (1 - enterT) * 14 : 0;
        const cardOpacity = isActive ? 1 : isCompleted ? 0.55 : 0.16;
        const cardBorder = isActive
          ? `3px solid ${GOLD_BRIGHT}`
          : isCompleted
            ? `2px solid ${GOLD_PRIMARY}`
            : "2px dashed rgba(212, 175, 55, 0.45)";
        const iconShape: VectorIconShape = node.icon_shape in SEMANTIC_ICON_PATHS ? node.icon_shape : "circle";
        const details = SEMANTIC_ICON_DETAILS[iconShape] ?? [];
        const stripColor = isActive
          ? accent === "crimson"
            ? CRIMSON_BADGE
            : GOLD_BRIGHT
          : GOLD_PRIMARY;

        return (
          <div
            key={node.id}
            data-prism-node={node.id}
            data-prism-state={cardState}
            data-icon-shape={iconShape}
            dir="rtl"
            lang="ar"
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: w,
              height: h,
              backgroundColor: CARD_BG,
              backgroundImage: isActive
                ? "linear-gradient(155deg, rgba(250, 246, 238, 0.08) 0%, rgba(31, 38, 51, 0) 52%, rgba(242, 201, 76, 0.12) 100%)"
                : "linear-gradient(155deg, rgba(250, 246, 238, 0.04) 0%, rgba(31, 38, 51, 0) 52%, rgba(212, 175, 55, 0.04) 100%)",
              border: cardBorder,
              borderRight: isActive ? `10px solid ${stripColor}` : `6px solid ${stripColor}`,
              borderRadius: 18,
              boxShadow: isActive
                ? "0 24px 60px rgba(0, 0, 0, 0.68), 0 0 38px rgba(242, 201, 76, 0.34), inset 0 1px 0 rgba(250, 246, 238, 0.24)"
                : isCompleted
                  ? "0 14px 36px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(250, 246, 238, 0.10)"
                  : "none",
              padding: isLandscape ? "24px 26px" : "24px 32px",
              display: "flex",
              flexDirection: isLandscape ? "column" : "row",
              alignItems: "center",
              justifyContent: isLandscape ? "center" : "flex-start",
              gap: isLandscape ? 20 : 28,
              transform: `translate3d(0px, ${slideY.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`,
              opacity: cardOpacity,
              boxSizing: "border-box",
            }}
          >
            {/* Solid #D4AF37 Icon Badge with dark #0E1014 SVG icon */}
            <div
              aria-hidden
              style={{
                width: badgeSize,
                height: badgeSize,
                minWidth: badgeSize,
                minHeight: badgeSize,
                borderRadius: 16,
                backgroundColor: isActive ? GOLD_BRIGHT : GOLD_PRIMARY,
                border: `2px solid ${GOLD_BORDER}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <svg width="68%" height="68%" viewBox="0 0 100 100" style={{ overflow: "visible" }}>
                <BoilingVectorPath
                  d={SEMANTIC_ICON_PATHS[iconShape]}
                  drawProgress={Math.max(0.7, enterT)}
                  stroke={INK_DARK}
                  strokeWidth={6.5}
                  seedKey={`vp-node-${node.id}`}
                />
                {details.map((dd, di) => (
                  <BoilingVectorPath
                    key={di}
                    d={dd}
                    drawProgress={Math.max(0.7, enterT)}
                    stroke={INK_DARK}
                    strokeWidth={4.8}
                    seedKey={`vp-detail-${node.id}-${di}`}
                  />
                ))}
              </svg>
            </div>

            {/* Crisp #FAF6EE Bold 44px–50px Arabic Label (HTML RTL — NEVER <svg><text>!) */}
            <div
              data-prism-label={node.id}
              dir="rtl"
              lang="ar"
              style={{
                flex: 1,
                fontFamily: ARABIC_FONT_FAMILIES.display,
                fontSize: labelFontSize,
                fontWeight: 900,
                color: isActive ? IVORY_HIGH : "#EAE4D7",
                textShadow: isActive ? "0 3px 14px rgba(0, 0, 0, 0.84)" : "0 2px 8px rgba(0, 0, 0, 0.56)",
                lineHeight: 1.24,
                textAlign: isLandscape ? "center" : "right",
                overflow: "visible",
              }}
            >
              {node.label_ar}
            </div>

            {/* Crisp tabular index badge on vertical cards */}
            {!isLandscape ? (
              <div
                dir="ltr"
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: 30,
                  fontWeight: 900,
                  color: GOLD_BRIGHT,
                  fontVariantNumeric: "tabular-nums",
                  alignSelf: "flex-start",
                }}
              >
                {`0${idx + 1}`}
              </div>
            ) : null}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
