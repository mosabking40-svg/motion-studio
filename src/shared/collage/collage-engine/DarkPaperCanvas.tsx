import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ARABIC_FONT_FAMILIES } from "../ArabicKineticText";
import { PAPER_GRAIN_PNG_DATA_URI } from "../paperGrain";
import { SafeImg } from "../SafeImg";
import { COLLAGE_PALETTE, resolveAccentColor, sanitizeShortTitleStrip } from "./palette";
import { usePaperBoil } from "./paperBoil";

export interface DarkPaperCanvasProps {
  /** Pre-rendered darkened Gaussian-blurred 2.5D JPEG backdrop (ZERO live CSS blur!) */
  bgBlurUrl?: string | null;
  /** Optional accent color controlling ambient edge glow */
  accent?: "gold" | "crimson";
  /** Parallax drift offset in px (driven by stage depth) */
  parallaxX?: number;
  parallaxY?: number;
  /** Continuous Ken Burns scale for backdrop depth */
  backdropScale?: number;
  children?: React.ReactNode;
}

/**
 * Athar Studio Dark Textured Paper Canvas (`#0E1014` / `#14171D`).
 * - Procedural archival notebook grid + tiled static paper grain (CPU-fast, ZERO feTurbulence).
 * - Pre-rendered `bg_blur_url` 2.5D JPEG layer (NEVER applies live CSS `filter: blur()`!).
 */
export const DarkPaperCanvas: React.FC<DarkPaperCanvasProps> = ({
  bgBlurUrl,
  accent = "gold",
  parallaxX = 0,
  parallaxY = 0,
  backdropScale = 1.04,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / Math.max(1, fps);
  const isLandscape = width > height;
  const gridStep = isLandscape ? 64 : 56;
  const driftX = (t * 4.5) % gridStep;
  const driftY = (t * 2.8) % gridStep;

  const accentGlow =
    accent === "crimson"
      ? "rgba(198, 40, 40, 0.19)"
      : "rgba(212, 175, 55, 0.18)";
  const secondaryGlow =
    accent === "crimson"
      ? "rgba(212, 175, 55, 0.12)"
      : "rgba(198, 40, 40, 0.11)";

  return (
    <AbsoluteFill
      data-component="DarkPaperCanvas"
      data-accent={accent}
      style={{
        backgroundColor: COLLAGE_PALETTE.canvasBase,
        overflow: "hidden",
      }}
    >
      {/* 1. Deep charcoal paper surface gradient */}
      <AbsoluteFill
        style={{
          backgroundImage: [
            `radial-gradient(ellipse 68% 60% at ${(26 + Math.sin(t * 0.35) * 10).toFixed(1)}% 32%, ${accentGlow} 0%, transparent 72%)`,
            `radial-gradient(ellipse 56% 52% at ${(76 + Math.cos(t * 0.28) * 9).toFixed(1)}% 70%, ${secondaryGlow} 0%, transparent 70%)`,
            `linear-gradient(155deg, ${COLLAGE_PALETTE.canvasSurface} 0%, ${COLLAGE_PALETTE.canvasBase} 58%, #0A0C0F 100%)`,
          ].join(", "),
        }}
      />

      {/* 2. Pre-rendered 2.5D blurred backdrop JPEG (ZERO live CSS blur filter!) */}
      {bgBlurUrl ? (
        <AbsoluteFill
          data-layer="bg-blur-25d"
          style={{
            overflow: "hidden",
            opacity: 0.62,
            transform: `translate3d(${parallaxX.toFixed(1)}px, ${parallaxY.toFixed(1)}px, 0px) scale(${backdropScale.toFixed(4)})`,
            transformOrigin: "50% 50%",
          }}
        >
          <SafeImg
            src={bgBlurUrl}
            alt=""
            fallback={null}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(14,16,20,0.48) 0%, rgba(14,16,20,0.22) 45%, rgba(14,16,20,0.68) 100%)",
            }}
          />
        </AbsoluteFill>
      ) : null}

      {/* 3. Subtle procedural archival notebook grid */}
      <AbsoluteFill
        data-layer="notebook-grid"
        style={{
          pointerEvents: "none",
          backgroundImage: [
            `radial-gradient(circle, ${COLLAGE_PALETTE.gridDot} 1.1px, transparent 1.4px)`,
            `linear-gradient(to right, ${COLLAGE_PALETTE.gridLine} 1px, transparent 1px)`,
            `linear-gradient(to bottom, ${COLLAGE_PALETTE.gridLine} 1px, transparent 1px)`,
          ].join(", "),
          backgroundSize: `${gridStep}px ${gridStep}px, ${gridStep}px ${gridStep}px, ${gridStep}px ${gridStep}px`,
          backgroundPosition: `${driftX.toFixed(1)}px ${driftY.toFixed(1)}px`,
          opacity: bgBlurUrl ? 0.62 : 0.88,
        }}
      />

      {/* 4. Lightweight static paper grain PNG tile */}
      <AbsoluteFill
        data-layer="paper-grain"
        style={{
          pointerEvents: "none",
          backgroundImage: PAPER_GRAIN_PNG_DATA_URI,
          backgroundRepeat: "repeat",
          backgroundSize: "144px 144px",
          opacity: 0.055,
        }}
      />

      {/* 5. Stage content */}
      {children ? <AbsoluteFill style={{ zIndex: 2 }}>{children}</AbsoluteFill> : null}

      {/* 6. Soft documentary corner vignette */}
      <AbsoluteFill
        aria-hidden
        style={{
          pointerEvents: "none",
          zIndex: 3,
          backgroundImage:
            "radial-gradient(ellipse 88% 82% at 50% 48%, rgba(14,16,20,0) 54%, rgba(10,12,15,0.48) 88%, rgba(7,8,10,0.72) 100%)",
        }}
      />
    </AbsoluteFill>
  );
};

export interface PushPinProps {
  color?: "gold" | "crimson";
  size?: number;
  seed?: number | string;
  style?: React.CSSProperties;
}

export const ArchivalPushPin: React.FC<PushPinProps> = ({
  color = "crimson",
  size = 20,
  seed = "pin",
  style,
}) => {
  const frame = useCurrentFrame();
  const boil = usePaperBoil(frame, seed, { maxRotateDeg: 0.6, maxOffsetPx: 1.0 });
  const fill = color === "gold" ? COLLAGE_PALETTE.gold : COLLAGE_PALETTE.crimson;
  const highlight = color === "gold" ? "#F7E59D" : "#EF7A7A";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      style={{
        display: "block",
        overflow: "visible",
        pointerEvents: "none",
        transform: boil.transform,
        ...style,
      }}
    >
      <ellipse cx="14" cy="17" rx="6.5" ry="3.2" fill="rgba(0,0,0,0.52)" />
      <circle cx="12" cy="10.5" r="7.2" fill={fill} stroke="#14171D" strokeWidth="1.4" />
      <circle cx="9.6" cy="8.1" r="2.2" fill={highlight} opacity="0.82" />
    </svg>
  );
};

export interface PaperCollageChromeProps {
  /** Episode title pinned on the top-right torn-paper strip */
  episodeTitle: string;
  /** Optional full narration corpus so vertical Short titles NEVER claim unspoken stats */
  narrationContext?: string;
  /** Active chapter/station label taped on the top-left pill (e.g., "المحطة 1: الفخ") */
  stationLabel: string;
  /** Accent mode synced to current scene */
  accent?: "gold" | "crimson";
  /** Frame index when the current station started (drives smooth spring update) */
  stationChangeFrame?: number;
}

/**
 * Persistent Documentary Chrome for the Dark Paper-Collage Engine:
 * - Top-Right: Pinned torn-paper episode title strip (crimson/gold pushpin)
 * - Top-Left: Taped archival pill displaying the live `station_label`
 */
export const PaperCollageChrome: React.FC<PaperCollageChromeProps> = ({
  episodeTitle,
  narrationContext,
  stationLabel,
  accent = "gold",
  stationChangeFrame = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const safeFps = Math.max(1, fps);

  const stationLocal = Math.max(0, frame - stationChangeFrame);
  const pillSpring = spring({
    frame: stationLocal,
    fps: safeFps,
    config: { damping: 14, stiffness: 210, mass: 0.7 },
  });
  const pillOpacity = interpolate(stationLocal, [0, Math.round(0.2 * safeFps)], [0.4, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const accentHex = resolveAccentColor(accent);
  const topOffset = isLandscape ? 26 : 162;
  const sideOffset = isLandscape ? 38 : 52;

  // NEVER truncate with `...` or `…`, and strip unspoken statistics on vertical Shorts
  const shortTitle = sanitizeShortTitleStrip(
    episodeTitle || "ملف أثر",
    isLandscape ? undefined : narrationContext,
    isLandscape ? 8 : 6,
  );
  const titleFontSize =
    shortTitle.length > 34 ? (isLandscape ? 18 : 18) : isLandscape ? 20 : 21;
  const cleanStation = (stationLabel || "المحطة 1: الفخ").trim();
  const stationFontSize =
    cleanStation.length > 28 ? (isLandscape ? 18 : 19) : isLandscape ? 21 : 22;
  const tapeBoil = usePaperBoil(frame, `chrome-tape-${cleanStation}`, {
    maxRotateDeg: 0.55,
    maxOffsetPx: 1.0,
  });

  return (
    <div
      data-component="PaperCollageChrome"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 44,
      }}
    >
      {/* Top-Left: Taped Archival Pill for active `station_label` (responsive width, zero mid-word clipping) */}
      <div
        data-chrome="station-pill"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          top: topOffset,
          left: sideOffset,
          width: "fit-content",
          maxWidth: isLandscape ? 580 : 520,
          transform: `translate3d(${((1 - pillSpring) * -28).toFixed(1)}px, 0px, 0px) rotate(-1.2deg)`,
          opacity: pillOpacity,
        }}
      >
        {/* Masking tape piece */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: -10,
            left: "50%",
            width: 68,
            height: 18,
            transform: `translateX(-50%) rotate(${(2.4 + tapeBoil.rotateDeg).toFixed(2)}deg) translate3d(${tapeBoil.offsetX.toFixed(2)}px, ${tapeBoil.offsetY.toFixed(2)}px, 0px)`,
            backgroundColor: COLLAGE_PALETTE.tapeTint,
            border: "1px solid rgba(255,255,255,0.18)",
            boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
            zIndex: 2,
          }}
        />
        <div
          style={{
            position: "relative",
            padding: isLandscape ? "9px 20px" : "8px 18px",
            backgroundColor: "rgba(20, 23, 29, 0.94)",
            border: `1.5px solid ${accentHex}`,
            borderRight: `5px solid ${accentHex}`,
            boxShadow: "0 10px 26px rgba(0,0,0,0.62)",
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor: accentHex,
              flexShrink: 0,
            }}
          />
          <span
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.body,
              fontSize: stationFontSize,
              fontWeight: 700,
              color: COLLAGE_PALETTE.textPrimary,
              lineHeight: 1.35,
              paddingInline: 4,
              whiteSpace: "nowrap",
            }}
          >
            {cleanStation}
          </span>
        </div>
      </div>

      {/* Top-Right: Pinned Torn-Paper Title Strip */}
      <div
        data-chrome="episode-title-strip"
        dir="rtl"
        lang="ar"
        style={{
          position: "absolute",
          top: topOffset,
          right: sideOffset,
          maxWidth: isLandscape ? 500 : 480,
          transform: "rotate(1.4deg)",
        }}
      >
        <div
          style={{
            position: "relative",
            padding: isLandscape ? "10px 22px 12px 20px" : "9px 18px 10px 16px",
            backgroundColor: COLLAGE_PALETTE.paperLight,
            color: COLLAGE_PALETTE.paperInk,
            clipPath:
              "polygon(1% 4%, 6% 0%, 19% 3%, 34% 0%, 52% 4%, 71% 1%, 88% 4%, 99% 0%, 98% 24%, 100% 54%, 98% 82%, 99% 98%, 85% 95%, 67% 99%, 46% 96%, 24% 100%, 7% 95%, 0% 99%, 2% 62%, 0% 30%)",
            boxShadow: "0 12px 28px rgba(0,0,0,0.64)",
            borderBottom: `3px solid ${COLLAGE_PALETTE.crimson}`,
          }}
        >
          <span
            style={{
              fontFamily: ARABIC_FONT_FAMILIES.display,
              fontSize: titleFontSize,
              fontWeight: 800,
              lineHeight: 1.32,
              display: "block",
              paddingInline: 4,
              whiteSpace: "normal",
              overflowWrap: "break-word",
            }}
          >
            {shortTitle}
          </span>
        </div>
        <ArchivalPushPin
          color={accent === "gold" ? "crimson" : "gold"}
          size={22}
          style={{
            position: "absolute",
            top: -11,
            right: 18,
          }}
        />
      </div>
    </div>
  );
};
