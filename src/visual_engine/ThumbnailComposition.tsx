import React, { useState } from "react";
import { AbsoluteFill, Img } from "remotion";
import {
  containsArabicScript,
  getTypographicHierarchy,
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
 * Enforces strict 2-4 word YouTube CTR headline.
 */
export const formatCuriosityGapHeadline = (
  rawText: string | undefined,
  maxWords = 4,
): string => {
  const cleaned = String(rawText || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return "";
  }
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length <= maxWords) {
    return words.join(" ");
  }
  return words.slice(0, maxWords).join(" ");
};

const computeHeadlineFontSize = (
  headline: string,
  isArabic: boolean,
  isVertical: boolean,
): number => {
  const charCount = headline.length;
  if (isVertical) {
    if (charCount <= 12) return 112;
    if (charCount <= 18) return 100;
    return 92;
  }
  if (isArabic) {
    if (charCount <= 12) return 124;
    if (charCount <= 18) return 110;
    return 98;
  }
  if (charCount <= 10) return 130;
  if (charCount <= 15) return 118;
  if (charCount <= 21) return 106;
  return 96;
};

/**
 * Strict 3-Element High-CTR Thumbnail (1280x720 16:9 / 1080x1920 9:16):
 * 1) Massive full-bleed focal visual with dark vignette scrim
 * 2) Giant 2-4 word display title (#F8F7F4, 96px-130px)
 * 3) One sharp accent stripe/highlight (#C83228 or #D4A44C) — zero small body text, zero corner tags
 */
export const ThumbnailComposition: React.FC<ThumbnailCompositionProps> = ({
  title,
  accentColor,
  mediaUrl,
  focalPoint,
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
  const primaryAccent = accentColor?.trim() || "#C83228";

  const rawHeadline =
    thumbnail?.title || title || blueprint?.overlay_text || topic || "";
  const headline = formatCuriosityGapHeadline(rawHeadline, 4);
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
      : "50% 24%";

  const displayHeadline = resolvedArabic ? headline : headline.toUpperCase();
  const headlineWords = displayHeadline.split(" ").filter(Boolean);
  const fontSize = computeHeadlineFontSize(displayHeadline, resolvedArabic, isVertical);
  const isRtl = resolvedDirection === "rtl";

  return (
    <AbsoluteFill
      dir={resolvedDirection}
      style={{
        width: canvasWidth,
        height: canvasHeight,
        backgroundColor: "#0B0907",
        backgroundImage: [
          `radial-gradient(circle at ${isRtl ? "28%" : "72%"} 48%, ${primaryAccent}33 0%, transparent 56%)`,
          "radial-gradient(ellipse at 50% 50%, rgba(28, 22, 18, 0.45) 0%, rgba(11, 9, 7, 0.98) 84%)",
        ].join(", "),
        overflow: "hidden",
        fontFamily: fonts.bodySans,
      }}
    >
      {/* Element 1: Full-Bleed Focal Visual + Dramatic Dark Scrim */}
      {resolvedMediaUrl && !imgFailed ? (
        <Img
          src={resolvedMediaUrl}
          alt={displayHeadline}
          maxRetries={0}
          onError={() => setImgFailed(true)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: resolvedObjectPos,
            filter: "contrast(1.16) saturate(0.95)",
          }}
        />
      ) : null}

      <AbsoluteFill
        style={{
          pointerEvents: "none",
          backgroundImage: isVertical
            ? "linear-gradient(180deg, rgba(11,9,7,0.92) 0%, rgba(11,9,7,0.68) 46%, rgba(11,9,7,0.34) 100%)"
            : isRtl
              ? "linear-gradient(270deg, rgba(11,9,7,0.95) 0%, rgba(11,9,7,0.82) 44%, rgba(11,9,7,0.22) 100%)"
              : "linear-gradient(90deg, rgba(11,9,7,0.95) 0%, rgba(11,9,7,0.82) 44%, rgba(11,9,7,0.22) 100%)",
        }}
      />

      {/* Element 2 & 3: Giant 2-4 Word Title + Single Sharp Accent Stripe */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: isVertical ? "140px 72px" : "68px 80px",
          display: "flex",
          flexDirection: "column",
          justifyContent: isVertical ? "flex-start" : "center",
          alignItems: isRtl ? "flex-end" : "flex-start",
        }}
      >
        <div
          style={{
            maxWidth: isVertical ? "100%" : "68%",
            display: "flex",
            flexDirection: "column",
            alignItems: isRtl ? "flex-end" : "flex-start",
            gap: 28,
            borderInlineStart: `12px solid ${primaryAccent}`,
            paddingInlineStart: 32,
          }}
        >
          {headlineWords.length > 0 ? (
            <h1
              style={{
                margin: 0,
                fontFamily: fonts.displaySerif,
                fontSize,
                fontWeight: 900,
                lineHeight: resolvedArabic ? 1.16 : 1.0,
                letterSpacing: resolvedArabic ? 0 : "-0.02em",
                color: "#F8F7F4",
                textAlign: isRtl ? "right" : "left",
                textShadow: "0px 10px 36px rgba(0, 0, 0, 0.92)",
              }}
            >
              {headlineWords.map((word, idx) => {
                const isHighlight = idx === headlineWords.length - 1;
                return (
                  <React.Fragment key={`tw-${idx}`}>
                    {idx > 0 ? " " : ""}
                    <span
                      style={
                        isHighlight
                          ? { color: primaryAccent }
                          : { color: "#F8F7F4" }
                      }
                    >
                      {word}
                    </span>
                  </React.Fragment>
                );
              })}
            </h1>
          ) : null}
        </div>
      </div>
    </AbsoluteFill>
  );
};
