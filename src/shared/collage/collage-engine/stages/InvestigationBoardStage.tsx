import React, { useState } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "../../ArabicKineticText";
import { SafeImg, resolvePublicStaticFile } from "../../SafeImg";
import { ArchivalPushPin, DarkPaperCanvas } from "../DarkPaperCanvas";
import { HandArrow } from "../HandDrawnMarks";
import {
  COLLAGE_PALETTE,
  extractAssetDedupKey,
  isGenericPlaceholderCardTitle,
  normalizeArabicDisplayTypos,
  resolveAccentColor,
} from "../palette";

export interface BoardEvidenceCard {
  id: string;
  label: string;
  subtitle?: string;
  imageUrl?: string | null;
}

const FRAGMENT_TAIL_WORDS = new Set([
  "في", "من", "إلى", "الى", "على", "عن", "أن", "ان", "إن", "و", "ف", "ثم", "أو", "او", "مع", "بين",
]);

/**
 * Strictly validates InvestigationBoard cards:
 * - Each card MUST carry a real non-empty, DISTINCT `imageUrl` (no empty text-only boxes, no duplicate images!)
 * - Each card MUST carry a complete 2–4 word concept label (not generic placeholder, not dangling fragment)
 */
export function filterValidBoardEvidenceCards(
  rawCards: ReadonlyArray<BoardEvidenceCard>,
  failedCardImgs: ReadonlyArray<string> = [],
): BoardEvidenceCard[] {
  const seenKeys = new Set<string>();
  const out: BoardEvidenceCard[] = [];
  for (const card of rawCards) {
    if (!card || failedCardImgs.includes(card.id)) continue;
    const rawImg = String(card.imageUrl || "").trim();
    if (!rawImg || !resolvePublicStaticFile(rawImg)) continue;
    const imgKey = extractAssetDedupKey(rawImg);
    if (!imgKey || seenKeys.has(imgKey)) continue;

    const cleanLbl = normalizeArabicDisplayTypos(String(card.label || "").trim())
      .replace(/[«»""''“”]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanLbl || isGenericPlaceholderCardTitle(cleanLbl)) continue;
    const toks = cleanLbl.split(/\s+/).filter(Boolean);
    if (toks.length < 2 || toks.length > 4) continue;
    if (FRAGMENT_TAIL_WORDS.has(toks[toks.length - 1])) continue;

    const cleanSub = card.subtitle ? normalizeArabicDisplayTypos(String(card.subtitle).trim()) : undefined;
    seenKeys.add(imgKey);
    out.push({
      ...card,
      label: cleanLbl,
      subtitle: cleanSub && cleanSub !== cleanLbl ? cleanSub : undefined,
      imageUrl: rawImg,
    });
    if (out.length >= 3) break;
  }
  return out;
}

export interface InvestigationBoardStageProps {
  /** Evidence cards connected with animated gold/crimson SVG investigation string */
  cards: BoardEvidenceCard[];
  accent?: "gold" | "crimson";
  bgBlurUrl?: string | null;
  /** Render clean dark vector map zoom plate when historical/location context exists */
  showMapPlate?: boolean;
  mapLabel?: string;
  durationFrames: number;
}

/**
 * Specialized Stage 4: `InvestigationBoardStage`
 * Dark archival investigation board panning smoothly across pinned evidence cards
 * connected by animated SVG gold/crimson thread, plus an optional dark vector map zoom plate.
 */
export const InvestigationBoardStage: React.FC<InvestigationBoardStageProps> = ({
  cards,
  accent = "crimson",
  bgBlurUrl,
  showMapPlate = false,
  mapLabel = "مسار القضية",
  durationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const progress = interpolate(frame, [0, Math.max(1, durationFrames)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const stringDraw = interpolate(frame, [Math.round(0.15 * safeFps), Math.max(14, Math.round(0.85 * safeFps))], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const [failedCardImgs, setFailedCardImgs] = useState<string[]>([]);
  const accentHex = resolveAccentColor(accent);
  // HARD GUARD: NEVER slice sentences into empty text-only evidence boxes!
  // Only render when >= 2 cards each carry a REAL distinct image asset + complete 2–4 word concept label.
  const safeCards = filterValidBoardEvidenceCards(cards, failedCardImgs);
  if (safeCards.length < 2) {
    return null;
  }

  // Coordinates inside logical SVG space (1920x1080 or 1080x1920)
  const positions = isLandscape
    ? [
        { x: 1420, y: 310, rot: -2.4 },
        { x: 960, y: 495, rot: 1.8 },
        { x: 490, y: 325, rot: -1.6 },
      ]
    : [
        { x: 540, y: 480, rot: -1.8 },
        { x: 540, y: 860, rot: 2.0 },
        { x: 540, y: 1220, rot: -1.5 },
      ];

  const activePositions = safeCards.map((_, i) => positions[i % positions.length]);
  const panOffsetX = isLandscape ? (progress - 0.5) * -52 : 0;
  const panOffsetY = !isLandscape ? (progress - 0.5) * -44 : Math.sin(progress * Math.PI) * -14;

  const cardW = isLandscape ? 360 : 540;
  const cardH = isLandscape ? 270 : 250;

  return (
    <DarkPaperCanvas bgBlurUrl={bgBlurUrl} accent={accent} backdropScale={1.05 + progress * 0.04}>
      <AbsoluteFill
        data-component="InvestigationBoardStage"
        data-accent={accent}
        data-has-map={showMapPlate ? "true" : "false"}
        style={{
          overflow: "hidden",
          transform: `translate3d(${panOffsetX.toFixed(1)}px, ${panOffsetY.toFixed(1)}px, 0px)`,
        }}
      >
        {/* Optional Dark Vector Map Zoom Plate behind evidence pins */}
        {showMapPlate ? (
          <svg
            data-layer="vector-map-plate"
            viewBox={`0 0 ${width} ${height}`}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              opacity: 0.42,
              transform: `scale(${(1.0 + progress * 0.14).toFixed(4)})`,
              transformOrigin: "50% 45%",
              pointerEvents: "none",
            }}
            aria-hidden
          >
            {/* Latitude / Longitude curves */}
            {[0.2, 0.35, 0.5, 0.65, 0.8].map((r, i) => (
              <ellipse
                key={`lat-${i}`}
                cx={width * 0.5}
                cy={height * 0.46}
                rx={width * r * 0.72}
                ry={height * r * 0.44}
                fill="none"
                stroke={COLLAGE_PALETTE.gold}
                strokeWidth="1.2"
                strokeDasharray="6 10"
              />
            ))}
            {/* Stylized land contour polygon */}
            <path
              d={`M ${width * 0.12} ${height * 0.42} Q ${width * 0.3} ${height * 0.28} ${width * 0.48} ${height * 0.36} T ${width * 0.86} ${height * 0.38} L ${width * 0.82} ${height * 0.62} Q ${width * 0.52} ${height * 0.72} ${width * 0.24} ${height * 0.58} Z`}
              fill="rgba(212, 175, 55, 0.08)"
              stroke={COLLAGE_PALETTE.gold}
              strokeWidth="2"
            />
            <circle cx={width * 0.5} cy={height * 0.46} r={12 + Math.sin(frame * 0.15) * 6} fill="none" stroke={accentHex} strokeWidth="2.5" />
            <circle cx={width * 0.5} cy={height * 0.46} r="6" fill={accentHex} />
            <text
              x={width * 0.5}
              y={height * 0.46 - 26}
              textAnchor="middle"
              fill={COLLAGE_PALETTE.goldBright}
              fontSize="22"
              fontFamily={ARABIC_FONT_FAMILIES.body}
              fontWeight="700"
            >
              {mapLabel}
            </text>
          </svg>
        ) : null}

        {/* Animated SVG Gold / Crimson Investigation String */}
        <svg
          data-layer="investigation-strings"
          viewBox={`0 0 ${width} ${height}`}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
          aria-hidden
        >
          {activePositions.slice(0, -1).map((fromPos, idx) => {
            const toPos = activePositions[idx + 1];
            const midX = (fromPos.x + toPos.x) * 0.5;
            const midY = (fromPos.y + toPos.y) * 0.5 + 48;
            const d = `M ${fromPos.x} ${fromPos.y - cardH * 0.42} Q ${midX} ${midY} ${toPos.x} ${toPos.y - cardH * 0.42}`;
            return (
              <path
                key={`str-${idx}`}
                d={d}
                pathLength={1}
                fill="none"
                stroke={idx % 2 === 0 ? accentHex : COLLAGE_PALETTE.gold}
                strokeWidth="3.2"
                strokeDasharray="1 1"
                strokeDashoffset={1 - stringDraw}
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        {/* Pinned Evidence Cards */}
        {safeCards.map((card, idx) => {
          const pos = activePositions[idx];
          const delay = Math.round(idx * 0.14 * safeFps);
          const cardEnter = spring({
            frame: Math.max(0, frame - delay),
            fps: safeFps,
            config: { damping: 14, stiffness: 190, mass: 0.72 },
          });
          const resolvedCardImg = card.imageUrl ? resolvePublicStaticFile(card.imageUrl) : undefined;
          const showCardThumb = Boolean(card.imageUrl && resolvedCardImg && !failedCardImgs.includes(card.id));

          return (
            <div
              key={card.id}
              dir="rtl"
              lang="ar"
              style={{
                position: "absolute",
                left: pos.x - cardW / 2,
                top: pos.y - cardH / 2,
                width: cardW,
                minHeight: showCardThumb ? cardH : undefined,
                padding: showCardThumb ? "14px 14px 18px" : "24px 26px",
                backgroundColor: idx === 1 ? COLLAGE_PALETTE.paperLight : COLLAGE_PALETTE.canvasSurface,
                color: idx === 1 ? COLLAGE_PALETTE.paperInk : COLLAGE_PALETTE.textPrimary,
                border: `2px solid ${idx % 2 === 0 ? accentHex : COLLAGE_PALETTE.gold}`,
                boxShadow: "0 22px 46px rgba(0,0,0,0.74)",
                transform: `rotate(${pos.rot}deg) scale(${(0.8 + cardEnter * 0.2).toFixed(4)})`,
                opacity: Math.min(1, cardEnter * 1.4),
              }}
            >
              <ArchivalPushPin
                color={idx % 2 === 0 ? "crimson" : "gold"}
                size={22}
                seed={`board-pin-${card.id}`}
                style={{ position: "absolute", top: -11, left: "50%", marginLeft: -11 }}
              />
              {showCardThumb && card.imageUrl ? (
                <div
                  data-card-thumb="true"
                  style={{
                    position: "relative",
                    zIndex: 2,
                    width: "100%",
                    height: isLandscape ? 165 : 150,
                    overflow: "hidden",
                    marginBottom: 12,
                    padding: /_cutout\.png(?:[?#]|$)/i.test(card.imageUrl) ? 8 : 0,
                    backgroundColor: COLLAGE_PALETTE.canvasElevated,
                    border: "1px solid rgba(234, 228, 215, 0.16)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SafeImg
                    src={card.imageUrl}
                    alt={card.label}
                    onImageFail={() =>
                      setFailedCardImgs((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]))
                    }
                    style={{
                      display: "block",
                      width: "100%",
                      height: "100%",
                      objectFit: /_cutout\.png(?:[?#]|$)/i.test(card.imageUrl) ? "contain" : "cover",
                      opacity: 1,
                      mixBlendMode: "normal",
                      filter: /_cutout\.png(?:[?#]|$)/i.test(card.imageUrl)
                        ? undefined
                        : "brightness(1.08) contrast(1.08) saturate(0.62)",
                    }}
                  />
                </div>
              ) : null}
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 15,
                  fontWeight: 700,
                  color: idx === 1 ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold,
                  marginBottom: 6,
                }}
              >
                {`دليل 0${idx + 1}`}
              </div>
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: isLandscape ? 25 : 29,
                  fontWeight: 800,
                  lineHeight: 1.42,
                  paddingInline: 4,
                  whiteSpace: "normal",
                  overflowWrap: "break-word",
                  wordBreak: "normal",
                }}
              >
                {card.label}
              </div>
              {card.subtitle ? (
                <div
                  style={{
                    marginTop: 6,
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: isLandscape ? 17 : 20,
                    fontWeight: 600,
                    lineHeight: 1.4,
                    opacity: 0.78,
                    whiteSpace: "normal",
                    overflowWrap: "break-word",
                  }}
                >
                  {card.subtitle}
                </div>
              ) : null}
            </div>
          );
        })}
        {/* Hand-drawn curved arrow pointing from evidence toward the stamp/next beat */}
        <HandArrow
          color={accent}
          startFrame={Math.round(0.32 * safeFps)}
          drawFrames={Math.round(0.45 * safeFps)}
          strokeWidth={5}
          width={isLandscape ? 210 : 180}
          height={isLandscape ? 110 : 96}
          style={{
            position: "absolute",
            top: isLandscape ? 148 : 290,
            left: isLandscape ? 290 : 180,
            opacity: 0.78,
            transform: "rotate(-165deg)",
          }}
        />
      </AbsoluteFill>
    </DarkPaperCanvas>
  );
};
