import React, { useState } from "react";
import { AbsoluteFill, Img } from "remotion";
import {
  DOSSIER_PALETTE,
  containsArabicScript,
  formatRtlStatText,
  getTypographicHierarchy,
  localizeEditorialStamp,
  tokenizeBidiStatSegments,
} from "./tokens";
import type { TextDirection, ViewportMode } from "./types";

export interface ThumbnailBlueprintCompat {
  concept_name?: string;
  focal_subject?: string;
  contrast_scheme?: string;
  overlay_text?: string;
}

export interface ThumbnailDataPayload {
  title: string;
  badge?: string;
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  accentStat?: string;
}

export interface ThumbnailCompositionProps {
  title?: string;
  badge?: string;
  hookBadge?: string;
  kicker?: string;
  accentColor?: string;
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  accentStat?: string;
  stampLabel?: string;
  topic?: string;
  episodeSlug?: string;
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  blueprint?: ThumbnailBlueprintCompat;
  thumbnail?: ThumbnailDataPayload;
}

/**
 * Enforces CTR-Psychology strict 2-3 word maximum curiosity-gap headline (#99).
 */
export const formatCuriosityGapHeadline = (
  rawText: string | undefined,
  maxWords = 3,
): string => {
  const cleaned = String(rawText || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return "HIDDEN COST";
  }
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length <= maxWords) {
    return words.join(" ");
  }
  return words.slice(0, maxWords).join(" ");
};

const computeHeadlineFontSize = (headline: string, isArabic: boolean): number => {
  const charCount = headline.length;
  if (isArabic) {
    if (charCount <= 12) return 112;
    if (charCount <= 18) return 96;
    return 82;
  }
  if (charCount <= 10) return 124;
  if (charCount <= 15) return 108;
  if (charCount <= 21) return 94;
  return 80;
};

/**
 * Enhancement #99 — CTR-Psychology Auto-Thumbnail (1280x720 16:9 & 1080x1920 9:16):
 * - High-contrast Dark Tactile Dossier backdrop (#0B0907) with radial rim glow
 * - Strict 2-3 word curiosity-gap headline legible at mobile thumbnail scale
 * - Fusiform Face Area safe framing (50% 20%) + film LUT, or bold dossier SVG artifact
 * - Investigation Red (#C83228) ink circle, directional arrow & tilted EXPOSED/مكشوف stamp
 */
export const ThumbnailComposition: React.FC<ThumbnailCompositionProps> = ({
  title,
  badge,
  hookBadge,
  kicker,
  accentColor,
  mediaUrl,
  focalPoint,
  accentStat,
  stampLabel,
  topic,
  viewportMode = "16:9",
  direction,
  blueprint,
  thumbnail,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const isVertical = viewportMode === "9:16";
  const canvasWidth = isVertical ? 1080 : 1280;
  const canvasHeight = isVertical ? 1920 : 720;
  const primaryAccent = accentColor?.trim() || DOSSIER_PALETTE.investigationRed;

  const rawHeadline =
    thumbnail?.title || title || blueprint?.overlay_text || "2X LOSS PAIN";
  const headline = formatCuriosityGapHeadline(rawHeadline, 3);
  const resolvedArabic =
    direction === "rtl" || containsArabicScript(headline);
  const resolvedDirection: TextDirection = resolvedArabic ? "rtl" : "ltr";
  const fonts = getTypographicHierarchy(resolvedDirection);

  const resolvedMediaUrl = thumbnail?.mediaUrl || mediaUrl;
  const resolvedFocal = thumbnail?.focalPoint || focalPoint;
  const resolvedObjectPos =
    resolvedFocal &&
    typeof resolvedFocal.x === "number" &&
    Number.isFinite(resolvedFocal.x) &&
    typeof resolvedFocal.y === "number" &&
    Number.isFinite(resolvedFocal.y)
      ? `${Math.min(90, Math.max(10, Math.round(resolvedFocal.x)))}% ${Math.min(90, Math.max(10, Math.round(resolvedFocal.y)))}%`
      : "50% 20%";
  const rawBadge =
    thumbnail?.badge ||
    badge ||
    hookBadge ||
    blueprint?.concept_name ||
    (resolvedArabic ? "ملف سري" : "CASE DOSSIER");
  const resolvedBadge = localizeEditorialStamp(rawBadge, resolvedDirection);
  const rawStamp =
    stampLabel || (resolvedArabic ? "مكشوف" : "EXPOSED");
  const resolvedStamp = localizeEditorialStamp(rawStamp, resolvedDirection);
  const resolvedStat = thumbnail?.accentStat || accentStat;
  const focalCaption =
    kicker ||
    blueprint?.focal_subject ||
    topic ||
    (resolvedArabic ? "تحليل نفسي موثق" : "EVIDENCE EXHIBIT");

  const headlineWords = headline.split(" ").filter(Boolean);
  const fontSize = computeHeadlineFontSize(headline, resolvedArabic);
  const isRtl = resolvedDirection === "rtl";

  const plateWidth = isVertical ? 780 : 520;
  const plateHeight = isVertical ? 760 : 556;
  const gridCols = isVertical
    ? [180, 360, 540, 720, 900]
    : [213, 426, 640, 853, 1066];
  const gridRows = isVertical
    ? [320, 640, 960, 1280, 1600]
    : [180, 360, 540];

  return (
    <AbsoluteFill
      dir={resolvedDirection}
      style={{
        width: canvasWidth,
        height: canvasHeight,
        backgroundColor: DOSSIER_PALETTE.canvas,
        backgroundImage: [
          isVertical
            ? "radial-gradient(circle at 50% 66%, rgba(200, 50, 40, 0.28) 0%, transparent 48%)"
            : "radial-gradient(circle at 74% 48%, rgba(200, 50, 40, 0.28) 0%, transparent 48%)",
          isVertical
            ? "radial-gradient(circle at 72% 24%, rgba(212, 164, 76, 0.22) 0%, transparent 52%)"
            : "radial-gradient(circle at 22% 28%, rgba(212, 164, 76, 0.22) 0%, transparent 52%)",
          "radial-gradient(ellipse at 50% 50%, rgba(25, 19, 15, 0.35) 0%, rgba(11, 9, 7, 0.96) 86%)",
        ].join(", "),
        overflow: "hidden",
        fontFamily: fonts.bodySans,
      }}
    >
      {/* Subtle architectural dossier grid + halftone pattern */}
      <svg
        width={canvasWidth}
        height={canvasHeight}
        viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        <defs>
          <pattern
            id="thumb-halftone"
            width={20}
            height={20}
            patternUnits="userSpaceOnUse"
          >
            <circle cx={4} cy={4} r={1.1} fill={DOSSIER_PALETTE.warmIvory} opacity={0.07} />
          </pattern>
        </defs>
        <rect width={canvasWidth} height={canvasHeight} fill="url(#thumb-halftone)" />
        {gridCols.map((x) => (
          <line
            key={`gx-${x}`}
            x1={x}
            y1={0}
            x2={x}
            y2={canvasHeight}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
        {gridRows.map((y) => (
          <line
            key={`gy-${y}`}
            x1={0}
            y1={y}
            x2={canvasWidth}
            y2={y}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
      </svg>

      {/* Main layout: Curiosity-Gap Copy + Focal Evidence Exhibit */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isVertical ? "160px 76px 240px" : "54px 62px",
          display: "flex",
          flexDirection: isVertical ? "column" : isRtl ? "row-reverse" : "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: isVertical ? 44 : 38,
          boxSizing: "border-box",
        }}
      >
        {/* CTR Curiosity Column */}
        <div
          style={{
            flex: isVertical ? 0 : 1.08,
            width: isVertical ? "100%" : undefined,
            display: "flex",
            flexDirection: "column",
            alignItems: isRtl ? "flex-end" : "flex-start",
            justifyContent: "center",
            gap: isVertical ? 28 : 24,
            zIndex: 10,
          }}
        >
          {/* Top High-Contrast Category Badge */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 18px",
              backgroundColor: "rgba(200, 50, 40, 0.22)",
              border: `2px solid ${primaryAccent}`,
            }}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                backgroundColor: primaryAccent,
              }}
            />
            <span
              style={{
                fontFamily: resolvedArabic ? fonts.bodySans : fonts.dataMono,
                fontSize: resolvedArabic ? 20 : 17,
                fontWeight: 800,
                letterSpacing: resolvedArabic ? 0 : "0.14em",
                color: DOSSIER_PALETTE.editorialGold,
                textTransform: "uppercase",
              }}
            >
              {resolvedBadge.slice(0, 26)}
            </span>
          </div>

          {/* 2-3 Word Huge Curiosity-Gap Headline */}
          <h1
            style={{
              margin: 0,
              fontFamily: fonts.displaySerif,
              fontSize,
              fontWeight: 800,
              lineHeight: resolvedArabic ? 1.18 : 1.02,
              letterSpacing: resolvedArabic ? 0 : "-0.02em",
              color: DOSSIER_PALETTE.warmIvory,
              textAlign: isRtl ? "right" : "left",
              textShadow: "0px 8px 28px rgba(0, 0, 0, 0.85)",
            }}
          >
            {headlineWords.map((word, idx) => {
              const isFinalAccent = idx === headlineWords.length - 1;
              return (
                <React.Fragment key={`tw-${idx}`}>
                  {idx > 0 ? " " : ""}
                  <span
                    style={
                      isFinalAccent
                        ? {
                            color: DOSSIER_PALETTE.editorialGold,
                            borderBottom: `6px solid ${primaryAccent}`,
                            paddingBottom: 2,
                          }
                        : undefined
                    }
                  >
                    {word}
                  </span>
                </React.Fragment>
              );
            })}
          </h1>

          {/* Accent Stat Callout OR crisp visual tension pill */}
          {resolvedStat ? (
            (() => {
              const formattedStat = formatRtlStatText(resolvedStat, direction);
              const statHasArabic = isRtl && containsArabicScript(formattedStat);
              const segments = statHasArabic
                ? tokenizeBidiStatSegments(formattedStat)
                : null;
              return (
                <div
                  dir={statHasArabic ? "rtl" : "ltr"}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 14,
                    padding: "10px 22px",
                    backgroundColor: primaryAccent,
                    color: DOSSIER_PALETTE.warmIvory,
                    fontFamily: statHasArabic ? fonts.bodySans : fonts.dataMono,
                    fontSize: 34,
                    fontWeight: 800,
                    letterSpacing: statHasArabic ? 0 : "0.06em",
                    unicodeBidi: "isolate",
                    boxShadow: "0px 10px 26px rgba(200, 50, 40, 0.45)",
                  }}
                >
                  {segments
                    ? segments.map((seg, idx) =>
                        seg.isNumericLtr ? (
                          <span
                            key={`tnum-${idx}`}
                            dir="ltr"
                            style={{ unicodeBidi: "isolate", display: "inline-block" }}
                          >
                            {seg.text}
                          </span>
                        ) : (
                          <React.Fragment key={`ttxt-${idx}`}>{seg.text}</React.Fragment>
                        ),
                      )
                    : formattedStat}
                </div>
              );
            })()
          ) : (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 12,
                paddingTop: 6,
              }}
            >
              <span
                style={{
                  width: 56,
                  height: 4,
                  backgroundColor: primaryAccent,
                }}
              />
              <span
                style={{
                  fontFamily: resolvedArabic ? fonts.bodySans : fonts.dataMono,
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: resolvedArabic ? 0 : "0.1em",
                  color: DOSSIER_PALETTE.mutedInk,
                }}
              >
                {focalCaption.slice(0, 34)}
              </span>
            </div>
          )}
        </div>

        {/* Focal Visual Subject Plate */}
        <div
          style={{
            position: "relative",
            width: plateWidth,
            height: plateHeight,
            flexShrink: 0,
            transform: `rotate(${isRtl ? 1.2 : -1.2}deg)`,
          }}
        >
          {/* Tactile masking tape strips */}
          <div
            style={{
              position: "absolute",
              top: -14,
              left: 44,
              width: 112,
              height: 28,
              backgroundColor: DOSSIER_PALETTE.maskingTape,
              opacity: 0.78,
              transform: "rotate(-6deg)",
              zIndex: 25,
            }}
          />
          <div
            style={{
              position: "absolute",
              top: -12,
              right: 42,
              width: 112,
              height: 28,
              backgroundColor: DOSSIER_PALETTE.maskingTape,
              opacity: 0.78,
              transform: "rotate(7deg)",
              zIndex: 25,
            }}
          />

          {/* Dossier Exhibit Frame */}
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              backgroundColor: "#15110E",
              border: `2px solid ${DOSSIER_PALETTE.editorialGold}`,
              boxShadow:
                "0px 24px 56px rgba(0, 0, 0, 0.88), 0px 0px 44px rgba(200, 50, 40, 0.24)",
              overflow: "hidden",
            }}
          >
            {resolvedMediaUrl && !imgFailed ? (
              <Img
                src={resolvedMediaUrl}
                alt={headline}
                maxRetries={0}
                onError={() => setImgFailed(true)}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  // #81 Fusiform Face Area safe framing + #87 unified film LUT
                  objectPosition: resolvedObjectPos,
                  filter: "contrast(1.12) saturate(0.92) sepia(0.08)",
                  display: "block",
                }}
              />
            ) : (
              /* Bold high-contrast SVG dossier artifact fallback */
              <svg
                width={plateWidth}
                height={plateHeight}
                viewBox="0 0 520 556"
                style={{ display: "block", backgroundColor: "#120E0B" }}
              >
                <defs>
                  <radialGradient id="thumb-rim" cx="50%" cy="44%" r="54%">
                    <stop offset="0%" stopColor="rgba(212, 164, 76, 0.24)" />
                    <stop offset="65%" stopColor="rgba(200, 50, 40, 0.14)" />
                    <stop offset="100%" stopColor="rgba(11, 9, 7, 0.95)" />
                  </radialGradient>
                </defs>
                <rect width={520} height={556} fill="url(#thumb-rim)" />

                {/* Reference baseline */}
                <line
                  x1={48}
                  y1={246}
                  x2={472}
                  y2={246}
                  stroke="rgba(244, 239, 230, 0.35)"
                  strokeWidth={2}
                  strokeDasharray="8 6"
                />
                <line
                  x1={260}
                  y1={64}
                  x2={260}
                  y2={492}
                  stroke="rgba(244, 239, 230, 0.2)"
                  strokeWidth={1.5}
                />

                {/* Asymmetric loss / contrast curve */}
                <path
                  d="M 68 380 C 145 360, 200 285, 260 246 C 325 206, 385 162, 448 148"
                  fill="none"
                  stroke={DOSSIER_PALETTE.editorialGold}
                  strokeWidth={7}
                  strokeLinecap="round"
                />
                <path
                  d="M 260 246 C 300 320, 355 418, 438 468"
                  fill="none"
                  stroke={DOSSIER_PALETTE.investigationRed}
                  strokeWidth={9}
                  strokeLinecap="round"
                />

                {/* Central dossier portrait/target silhouette */}
                <circle
                  cx={260}
                  cy={246}
                  r={74}
                  fill="none"
                  stroke={DOSSIER_PALETTE.editorialGold}
                  strokeWidth={2}
                  opacity={0.75}
                />
                <circle
                  cx={260}
                  cy={246}
                  r={14}
                  fill={DOSSIER_PALETTE.editorialGold}
                />
                <circle
                  cx={438}
                  cy={468}
                  r={16}
                  fill={DOSSIER_PALETTE.investigationRed}
                />
              </svg>
            )}

            {/* Dramatic bottom rim gradient */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                backgroundImage:
                  "linear-gradient(180deg, rgba(11,9,7,0.06) 0%, rgba(11,9,7,0.72) 100%)",
                pointerEvents: "none",
              }}
            />

            {/* Investigation Red Ink Focal Circle (#C83228) */}
            <svg
              width={plateWidth}
              height={plateHeight}
              viewBox="0 0 520 556"
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
              }}
            >
              <ellipse
                cx={274}
                cy={234}
                rx={122}
                ry={116}
                fill="none"
                stroke={primaryAccent}
                strokeWidth={7}
                strokeDasharray="680 28"
                transform="rotate(-8 274 234)"
              />
            </svg>

            {/* Investigation Red Rubber Stamp */}
            <div
              style={{
                position: "absolute",
                bottom: 28,
                right: 24,
                padding: "8px 20px",
                border: `4px solid ${primaryAccent}`,
                backgroundColor: "rgba(11, 9, 7, 0.86)",
                color: primaryAccent,
                fontFamily: resolvedArabic ? fonts.bodySans : fonts.dataMono,
                fontSize: isVertical ? 32 : 28,
                fontWeight: 900,
                letterSpacing: resolvedArabic ? 0 : "0.14em",
                transform: "rotate(-7deg)",
                boxShadow: "0px 8px 20px rgba(0, 0, 0, 0.7)",
              }}
            >
              {resolvedStamp}
            </div>
          </div>
        </div>
      </div>

      {/* Prominent Investigation Red Directional Arrow bridging headline to focal target */}
      <svg
        width={canvasWidth}
        height={canvasHeight}
        viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: 30,
          transform: isRtl ? "scaleX(-1)" : undefined,
        }}
      >
        {isVertical ? (
          <>
            <path
              d="M 220 710 Q 150 860 330 985"
              fill="none"
              stroke={DOSSIER_PALETTE.investigationRed}
              strokeWidth={10}
              strokeLinecap="round"
            />
            <polyline
              points="292,994 336,989 320,946"
              fill="none"
              stroke={DOSSIER_PALETTE.investigationRed}
              strokeWidth={10}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <path
              d="M 590 485 Q 675 515 765 390"
              fill="none"
              stroke={DOSSIER_PALETTE.investigationRed}
              strokeWidth={8}
              strokeLinecap="round"
            />
            <polyline
              points="734,394 769,384 772,422"
              fill="none"
              stroke={DOSSIER_PALETTE.investigationRed}
              strokeWidth={8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
    </AbsoluteFill>
  );
};
