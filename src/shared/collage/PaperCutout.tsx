import React, { useId, useState } from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { getStopMotionStep } from "../../config/brand";
import { ARABIC_FONT_FAMILIES } from "./ArabicKineticText";
import { RoughAnnotation } from "./RoughAnnotation";
import { SafeImg, resolvePublicStaticFile } from "./SafeImg";
import { useTheme } from "./ThemeContext";
import type { RoughAnnotationType } from "./types";

export type TornPreset = "ragged" | "deckle" | "diagonal" | "none";
export type CutoutVisualVariant = "engraving" | "documentary" | "book-cover";

export interface CutoutAnnotationConfig {
  type: Exclude<RoughAnnotationType, "arrow">;
  color?: string;
  strokeWidth?: number;
  startFrame?: number;
  durationFrames?: number;
  seed?: number;
  /** Percentage overhang outside cutout box (recommended 10..14). Default 12. */
  insetPct?: number;
}

const TORN_CLIP_PATHS: Record<Exclude<TornPreset, "none">, string> = {
  ragged:
    "polygon(2% 4%, 14% 1%, 27% 3%, 41% 0%, 56% 3%, 72% 1%, 87% 3%, 98% 2%, 99% 17%, 97% 34%, 100% 51%, 98% 69%, 99% 86%, 97% 98%, 83% 97%, 67% 100%, 51% 97%, 35% 99%, 18% 97%, 3% 99%, 1% 83%, 3% 64%, 0% 45%, 2% 25%)",
  deckle:
    "polygon(1% 2%, 22% 0%, 44% 2%, 68% 0%, 98% 2%, 100% 24%, 98% 49%, 100% 74%, 98% 98%, 74% 100%, 52% 98%, 26% 100%, 2% 98%, 0% 72%, 2% 48%, 0% 22%)",
  diagonal:
    "polygon(0% 6%, 100% 0%, 98% 94%, 2% 100%)",
};

/**
 * Realistic translucent kraft masking tape strip for pinned documentary cutouts, cards, and book covers.
 */
export const KraftPaperTape: React.FC<{
  width?: number;
  height?: number;
  rotate?: number;
  delayFrames?: number;
  style?: React.CSSProperties;
}> = ({ width = 136, height = 38, rotate = -14, delayFrames = 2, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const press = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: { damping: 14, stiffness: 190, mass: 0.7 },
  });

  return (
    <div
      style={{
        position: "absolute",
        width,
        height,
        rotate: `${rotate}deg`,
        backgroundColor: "rgba(206, 174, 122, 0.86)",
        backgroundImage:
          "repeating-linear-gradient(90deg, rgba(255,248,232,0.14) 0px, rgba(255,248,232,0.14) 2px, transparent 2px, transparent 6px), linear-gradient(180deg, rgba(255,255,255,0.22), rgba(145,112,68,0.18))",
        clipPath:
          "polygon(2% 0%, 98% 2%, 96% 18%, 100% 34%, 97% 52%, 100% 70%, 96% 86%, 99% 100%, 2% 98%, 4% 82%, 0% 64%, 3% 46%, 0% 26%, 4% 12%)",
        boxShadow: "0 4px 10px rgba(0,0,0,0.34)",
        borderTop: "1px solid rgba(255,248,232,0.35)",
        borderBottom: "1px solid rgba(110,82,42,0.3)",
        opacity: Math.min(0.92, press),
        scale: `${(1.18 - press * 0.18).toFixed(4)}`,
        pointerEvents: "none",
        zIndex: 25,
        ...style,
      }}
    />
  );
};

export interface PaperCutoutProps {
  /** Path relative to public/ (e.g. "assets/my-video/cutout.png" or "media/<id>/scene01.jpg") */
  src?: string;
  alt?: string;
  /** Optional SVG fallback motif if src is omitted */
  motif?: string;
  /** Visual styling mode: auto-selects "documentary" for media/ photos unless overridden */
  variant?: CutoutVisualVariant;
  /** Scene duration in frames for smooth continuous Ken Burns motion */
  sceneDurationFrames?: number;
  /** Optional masking tape strip accent on documentary cutouts */
  showTape?: boolean;
  /** Delay in frames before stop-motion pop-in begins */
  delayFrames?: number;
  /** Initial / resting rotation in degrees */
  rotation?: number;
  /** Resting scale */
  scale?: number;
  /** Apply torn-paper clip path & SVG turbulence edge */
  tornPreset?: TornPreset;
  /** Enable SVG feTurbulence organic edge roughening */
  roughEdge?: boolean;
  /** Subtle editorial paper backing frame */
  paperBacking?: boolean;
  /** Soft bottom gradient feather so cropped architectural/bust cutouts never look chopped */
  bottomFeather?: boolean;
  /** Optional subject-locked annotation rendered inside the exact same relative cutout bounds */
  annotation?: CutoutAnnotationConfig;
  /** Max display bounds for subject-hugging cutout sizing */
  maxWidth?: number;
  maxHeight?: number;
  /** Depth shadow intensity */
  shadowDepth?: "low" | "medium" | "high";
  style?: React.CSSProperties;
  imgStyle?: React.CSSProperties;
}

const SHADOW_MAP: Record<NonNullable<PaperCutoutProps["shadowDepth"]>, string> = {
  low: "drop-shadow(0 4px 6px rgba(0,0,0,0.48))",
  medium: "drop-shadow(0 7px 10px rgba(0,0,0,0.68))",
  high: "drop-shadow(0 10px 14px rgba(0,0,0,0.8))",
};

export const resolveAssetSrc = (src: string): string => {
  return resolvePublicStaticFile(src) ?? "";
};

export const FallbackMotifSvg: React.FC<{ motif?: string; accentLabel?: string }> = ({
  motif = "bust",
  accentLabel,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const key = motif.toLowerCase();
  const t = frame / Math.max(1, fps);
  const pulseR = 166 + Math.sin(t * 2.2) * 8;
  const inkSweep = Math.min(1, frame / Math.max(6, Math.round(0.55 * fps)));

  const renderGlyph = () => {
    if (key.includes("compass")) {
      return (
        <svg viewBox="0 0 400 400" width="76%" height="76%">
          <circle cx="200" cy="200" r="168" fill={palette.ink} stroke={palette.gold} strokeWidth="9" />
          <circle cx="200" cy="200" r="138" fill="none" stroke={palette.parchment} strokeWidth="2.5" strokeDasharray="10 6" />
          <polygon points="200,48 222,200 200,352 178,200" fill={palette.crimson} />
          <polygon points="48,200 200,222 352,200 200,178" fill={palette.gold} />
          <circle cx="200" cy="200" r="22" fill={palette.parchment} stroke={palette.ink} strokeWidth="5" />
        </svg>
      );
    }

    if (key.includes("watch") || key.includes("clock") || key.includes("time")) {
      return (
        <svg viewBox="0 0 400 440" width="76%" height="76%">
          <circle cx="200" cy="78" r="26" fill="none" stroke={palette.gold} strokeWidth="10" />
          <rect x="184" y="96" width="32" height="30" fill={palette.gold} />
          <circle cx="200" cy="260" r="144" fill={palette.ink} stroke={palette.gold} strokeWidth="11" />
          <circle cx="200" cy="260" r="122" fill="rgba(243,239,230,0.08)" stroke={palette.parchment} strokeWidth="3.5" />
          <line x1="200" y1="260" x2="200" y2="164" stroke={palette.parchment} strokeWidth="8" strokeLinecap="round" />
          <line x1="200" y1="260" x2="274" y2="294" stroke={palette.crimson} strokeWidth="7" strokeLinecap="round" />
          <circle cx="200" cy="260" r="11" fill={palette.crimson} />
        </svg>
      );
    }

    if (key.includes("scale") || key.includes("balance")) {
      return (
        <svg viewBox="0 0 400 400" width="76%" height="76%">
          <line x1="200" y1="64" x2="200" y2="338" stroke={palette.gold} strokeWidth="10" />
          <rect x="130" y="335" width="140" height="20" rx="4" fill={palette.gold} />
          <line x1="72" y1="122" x2="328" y2="102" stroke={palette.parchment} strokeWidth="8" />
          <path d="M72 122 L42 220 L102 220 Z" fill="none" stroke={palette.parchment} strokeWidth="4" />
          <path d="M42 220 Q72 250 102 220 Z" fill={palette.crimson} />
          <path d="M328 102 L298 200 L358 200 Z" fill="none" stroke={palette.parchment} strokeWidth="4" />
          <path d="M298 200 Q328 230 358 200 Z" fill={palette.gold} />
        </svg>
      );
    }

    if (key.includes("book")) {
      return (
        <svg viewBox="0 0 360 480" width="74%" height="74%">
          <rect x="44" y="34" width="272" height="412" rx="10" fill="#1C1A17" stroke={palette.gold} strokeWidth="8" />
          <rect x="64" y="54" width="232" height="372" rx="4" fill="none" stroke={palette.gold} strokeWidth="2.5" opacity="0.7" />
          <line x1="76" y1="36" x2="76" y2="444" stroke={palette.gold} strokeWidth="4" opacity="0.55" />
          <circle cx="192" cy="210" r="64" fill="none" stroke={palette.gold} strokeWidth="4" />
          <ellipse cx="192" cy="210" rx="88" ry="28" fill="none" stroke={palette.parchment} strokeWidth="2.5" transform="rotate(-32 192 210)" />
          <ellipse cx="192" cy="210" rx="88" ry="28" fill="none" stroke={palette.parchment} strokeWidth="2.5" transform="rotate(32 192 210)" />
          <circle cx="192" cy="210" r="10" fill={palette.crimson} />
        </svg>
      );
    }

    if (key.includes("mirror") || key.includes("eye") || key.includes("brain") || key.includes("mind")) {
      return (
        <svg viewBox="0 0 400 400" width="76%" height="76%">
          <ellipse cx="200" cy="200" rx="145" ry="96" fill="none" stroke={palette.parchment} strokeWidth="7" opacity="0.92" />
          <circle cx="200" cy="200" r="58" fill="rgba(185,28,28,0.22)" stroke={palette.crimson} strokeWidth="7" />
          <circle cx="200" cy="200" r="22" fill={palette.gold} />
          <path d="M55 200 Q200 74 345 200" fill="none" stroke={palette.crimson} strokeWidth="5" strokeDasharray="10 7" />
        </svg>
      );
    }

    return (
      <svg viewBox="0 0 400 400" width="74%" height="74%">
        <circle cx="200" cy="146" r="56" fill="rgba(243,239,230,0.08)" stroke={palette.parchment} strokeWidth="6" />
        <path d="M108 328 C116 246 154 218 200 218 C246 218 284 246 292 328" fill="rgba(243,239,230,0.06)" stroke={palette.gold} strokeWidth="6" strokeLinecap="round" />
        <path d="M134 114 Q200 72 266 114" fill="none" stroke={palette.crimson} strokeWidth="5" strokeLinecap="round" />
      </svg>
    );
  };

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minHeight: 240,
        borderRadius: 16,
        backgroundColor: "rgba(15, 14, 13, 0.92)",
        backgroundImage: [
          `radial-gradient(circle at 50% 44%, ${palette.spotlightPrimary} 0%, rgba(15,14,13,0) 68%)`,
          "repeating-linear-gradient(0deg, rgba(243,239,230,0.03) 0px, rgba(243,239,230,0.03) 1px, transparent 1px, transparent 34px)",
        ].join(", "),
        border: `1.5px solid rgba(201, 154, 46, 0.36)`,
        boxShadow: "0 20px 44px rgba(0,0,0,0.75)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
    >
      {/* Animated Crimson Ink Framing Ring & Slash */}
      <svg
        viewBox="0 0 400 400"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
      >
        <circle
          cx="200"
          cy="200"
          r={pulseR}
          fill="none"
          stroke={palette.crimson}
          strokeWidth="3.5"
          strokeDasharray="1 1"
          pathLength={1}
          strokeDashoffset={1 - inkSweep}
          opacity={0.72}
        />
        <path
          d="M 48 342 Q 200 326 352 340"
          fill="none"
          stroke={palette.crimson}
          strokeWidth="7"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - inkSweep}
          opacity={0.85}
        />
      </svg>

      {renderGlyph()}

      {accentLabel ? (
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "relative",
            zIndex: 2,
            marginTop: 4,
            padding: "4px 16px",
            fontFamily: ARABIC_FONT_FAMILIES.display,
            fontSize: 28,
            fontWeight: 700,
            color: palette.gold,
            textAlign: "center",
          }}
        >
          {accentLabel}
        </div>
      ) : null}
    </div>
  );
};

/**
 * Crisp full-color real book cover inside a subtle 3D tilted paper-lit frame with soft shadow
 * (gracefully falls back to typographic Arabic book card if no real cover image was downloaded).
 */
export const BookCoverFrame: React.FC<{
  bookCoverSrc?: string;
  fallbackCutoutSrc?: string;
  bookTitle?: string;
  bookSubtitle?: string;
  width?: number;
  height?: number;
  delayFrames?: number;
  tiltDeg?: number;
  annotation?: CutoutAnnotationConfig;
  style?: React.CSSProperties;
}> = ({
  bookCoverSrc,
  fallbackCutoutSrc,
  bookTitle = "ملف الكتاب",
  bookSubtitle = "",
  width = 330,
  height = 470,
  delayFrames = 0,
  tiltDeg = -11,
  annotation,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = useTheme();

  const enter = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: { damping: 14, stiffness: 155, mass: 0.85 },
  });
  const timeSec = frame / Math.max(1, fps);
  const breathY = Math.sin(timeSec * 1.9) * 5.0 * enter;
  const breathTilt = Math.cos(timeSec * 1.4) * 1.2 * enter;

  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);

  const verifiedRealCover = bookCoverSrc ? resolvePublicStaticFile(bookCoverSrc) : undefined;
  const showRealCover = Boolean(
    bookCoverSrc && verifiedRealCover && failedCoverSrc !== bookCoverSrc,
  );
  const resolvedFallback =
    !showRealCover && fallbackCutoutSrc && resolvePublicStaticFile(fallbackCutoutSrc)
      ? fallbackCutoutSrc
      : undefined;

  // If no real cover image was fetched AND an existing engraving cutout asset exists (legacy episodes),
  // render it crisp inside our paper-lit frame
  if (!showRealCover && resolvedFallback) {
    return (
      <div
        style={{
          position: "relative",
          display: "inline-flex",
          justifyContent: "center",
          alignItems: "center",
          translate: `0px ${breathY.toFixed(1)}px`,
          opacity: Math.min(1, enter * 1.4),
          scale: `${(0.92 + enter * 0.08).toFixed(4)}`,
          ...style,
        }}
      >
        <PaperCutout
          src={fallbackCutoutSrc}
          motif="book"
          variant="engraving"
          delayFrames={delayFrames}
          maxWidth={width + 60}
          maxHeight={height + 30}
          annotation={annotation}
          shadowDepth="high"
        />
      </div>
    );
  }

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        perspective: "1100px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: Math.min(1, enter * 1.4),
        translate: `0px ${((1 - enter) * 28 + breathY).toFixed(1)}px`,
        scale: `${(0.88 + enter * 0.12).toFixed(4)}`,
        ...style,
      }}
    >
      {/* Realistic soft ambient book floor shadow */}
      <div
        aria-hidden
        style={{
          position: "absolute",
          inset: "18px 8px -14px 18px",
          borderRadius: 10,
          background: "radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0) 76%)",
          filter: "blur(12px)",
          transform: "translateY(14px)",
          pointerEvents: "none",
        }}
      />

      {/* 3D Tilted True Portrait (2:3) Book-Jacket Container */}
      <div
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          aspectRatio: "2 / 3",
          transform: `rotateY(${(tiltDeg + breathTilt).toFixed(2)}deg) rotateX(2.5deg)`,
          borderRadius: "4px 12px 12px 4px",
          backgroundColor: theme.obsidian,
          border: `1.5px solid rgba(201, 154, 46, 0.38)`,
          boxShadow: [
            "0 28px 58px rgba(0, 0, 0, 0.78)",
            "9px 7px 0px rgba(243, 239, 230, 0.90)",
            "12px 10px 0px rgba(20, 20, 20, 0.48)",
          ].join(", "),
          overflow: "hidden",
        }}
      >
        {showRealCover ? (
          /* Real full-color 2:3 book cover — uncropped (`contain`) so title & bottom author remain crisp */
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              backgroundColor: theme.obsidian,
            }}
          >
            <SafeImg
              src={bookCoverSrc}
              alt={bookTitle}
              onImageFail={() => setFailedCoverSrc(bookCoverSrc ?? null)}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                display: "block",
                filter: "contrast(1.04) saturate(1.05)",
              }}
            />
            {/* Soft hardcover book spine crease highlight & sheen */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                inset: 0,
                background:
                  "linear-gradient(90deg, rgba(255,255,255,0.20) 0px, rgba(0,0,0,0.42) 10px, rgba(255,255,255,0.08) 18px, transparent 34px)",
                pointerEvents: "none",
              }}
            />
          </div>
        ) : (
          /* Styled Typographic Arabic Book Card Fallback */
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              height: "100%",
              padding: "34px 28px",
              background: `linear-gradient(155deg, ${theme.surface} 0%, ${theme.obsidian} 100%)`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              alignItems: "center",
              textAlign: "center",
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                width: "100%",
                height: "100%",
                border: `2px solid ${theme.gold}`,
                borderRadius: 4,
                padding: "24px 18px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                alignItems: "center",
                boxSizing: "border-box",
              }}
            >
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 18,
                  fontWeight: 700,
                  color: theme.crimson,
                  letterSpacing: "0.04em",
                }}
              >
                أرشيف أثر
              </span>
              <span
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: bookTitle.length > 22 ? 32 : 40,
                  fontWeight: 700,
                  color: theme.parchment,
                  lineHeight: 1.4,
                }}
              >
                {bookTitle}
              </span>
              {bookSubtitle ? (
                <span
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.body,
                    fontSize: 20,
                    fontWeight: 600,
                    color: theme.gold,
                    lineHeight: 1.4,
                  }}
                >
                  {bookSubtitle}
                </span>
              ) : (
                <span style={{ width: 60, height: 3, backgroundColor: theme.gold }} />
              )}
            </div>
          </div>
        )}

        {/* Realistic Book Spine Grooves + Paper-Lit Specular Highlight */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            background: [
              "linear-gradient(90deg, rgba(0,0,0,0.34) 0%, rgba(255,255,255,0.22) 3.5%, rgba(0,0,0,0.18) 6%, rgba(255,255,255,0.0) 14%)",
              "linear-gradient(128deg, rgba(255,250,240,0.16) 0%, rgba(255,250,240,0.02) 45%, rgba(0,0,0,0.18) 100%)",
            ].join(", "),
            pointerEvents: "none",
          }}
        />
      </div>
    </div>
  );
};

/**
 * Stepped 12fps stop-motion paper cutout + "Athar Documentary Cutout" treatment for real photos:
 * - Torn-paper SVG clip-path/edge + layered paper mat + masking-tape accent
 * - Dark archival color grade + subtle theme tint
 * - Continuous smooth Ken Burns / Parallax motion (never freezes static)
 * - Subject-locked RoughJS annotations
 */
export const PaperCutout: React.FC<PaperCutoutProps> = ({
  src,
  alt = "Editorial collage cutout",
  motif = "bust",
  variant,
  sceneDurationFrames = 150,
  showTape = true,
  delayFrames = 0,
  rotation = 0,
  scale = 1,
  tornPreset = "none",
  roughEdge = false,
  paperBacking = false,
  bottomFeather = false,
  annotation,
  maxWidth,
  maxHeight,
  shadowDepth = "high",
  style,
  imgStyle,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = useTheme();
  const filterId = useId().replace(/:/g, "");

  const isRealMediaPath = Boolean(
    src &&
      (src.startsWith("media/") ||
        src.includes("/media/") ||
        src.endsWith(".jpg") ||
        src.endsWith(".jpeg") ||
        src.endsWith(".webp") ||
        /-media\.|-side[ab]\.|cover-a-hero\.|book-cover\./i.test(src)),
  );
  const resolvedVariant: CutoutVisualVariant =
    variant ?? (isRealMediaPath ? "documentary" : "engraving");
  const isDocumentaryPhoto =
    resolvedVariant === "documentary" && Boolean(src && resolvePublicStaticFile(src));

  const step = getStopMotionStep(fps);
  const steppedFrame = Math.floor(frame / step) * step;

  const entrance = spring({
    frame: Math.max(0, steppedFrame - delayFrames),
    fps,
    config: {
      damping: 11,
      stiffness: 150,
      mass: 0.85,
    },
  });

  const isCoverFill = imgStyle?.objectFit === "cover";
  const animatedScale = (0.78 + entrance * 0.22) * scale;
  const timeSec = steppedFrame / Math.max(1, fps);
  // Subtle living floating breath motion on foreground cutouts (never on cover-fill backdrops)
  const breathY = isCoverFill ? 0 : Math.sin(timeSec * 2.1 + delayFrames * 0.12) * 5.0 * entrance;
  const breathRot = isCoverFill ? 0 : Math.cos(timeSec * 1.45 + delayFrames * 0.1) * 0.45 * entrance;
  const animatedRotate = rotation + (1 - entrance) * (rotation >= 0 ? -6 : 6) + breathRot;
  const animatedY = (1 - entrance) * 42 + breathY;

  // Continuous smooth Ken Burns motion (1.0 -> 1.11 + pan drift) inside documentary cutouts so screens stay dynamically alive
  const kbSpan = Math.max(Math.round(1.5 * fps), sceneDurationFrames);
  const kenBurnsScale = interpolate(frame, [0, kbSpan], [1.0, 1.12], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kenBurnsPanX = interpolate(frame, [0, kbSpan], [-10, 10], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kenBurnsPanY = interpolate(frame, [0, kbSpan], [6, -7], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const effectiveTornPreset: TornPreset =
    tornPreset !== "none" ? tornPreset : isDocumentaryPhoto && !isCoverFill ? "ragged" : "none";
  const clipPath = effectiveTornPreset === "none" ? undefined : TORN_CLIP_PATHS[effectiveTornPreset];

  const slotMaxW =
    maxWidth ??
    (typeof style?.maxWidth === "number"
      ? style.maxWidth
      : typeof style?.width === "number"
        ? style.width
        : 480);
  const slotMaxH =
    maxHeight ??
    (typeof style?.maxHeight === "number"
      ? style.maxHeight
      : typeof style?.height === "number"
        ? style.height
        : 480);

  // Strip explicit fixed box width/height on cutouts so the relative wrapper hugs the trimmed subject
  const {
    width: _ignoredW,
    height: _ignoredH,
    ...restStyle
  } = style || {};
  void _ignoredW;
  void _ignoredH;

  const insetPct = Math.max(8, Math.min(16, annotation?.insetPct ?? 12));
  const totalSpanPct = 100 + insetPct * 2;
  const innerOrigin = (insetPct / totalSpanPct) * 100;
  const innerSpan = (100 / totalSpanPct) * 100;

  const maskCss = bottomFeather
    ? "linear-gradient(to bottom, black 82%, transparent 100%)"
    : undefined;

  // Dedicated Athar Documentary Cutout rendering for fetched real photos / artworks
  if (isDocumentaryPhoto && !isCoverFill) {
    const frameW = Math.min(slotMaxW, 440);
    const frameH = Math.min(slotMaxH, 410);
    return (
      <div
        style={{
          position: "relative",
          display: "inline-flex",
          justifyContent: "center",
          alignItems: "center",
          opacity: Math.min(1, entrance * 1.35),
          translate: `0px ${animatedY.toFixed(1)}px`,
          scale: `${animatedScale.toFixed(4)}`,
          rotate: `${animatedRotate.toFixed(2)}deg`,
          filter: SHADOW_MAP[shadowDepth],
          ...restStyle,
        }}
      >
        {showTape ? (
          <KraftPaperTape
            width={112}
            height={30}
            rotate={-11}
            delayFrames={delayFrames + 2}
            style={{ top: -14, left: "28%" }}
          />
        ) : null}

        {/* Dark obsidian collector frame with subtle gold hairline & theme rim glow */}
        <div
          style={{
            position: "relative",
            padding: 8,
            backgroundColor: "rgba(17, 16, 14, 0.94)",
            backgroundImage:
              "linear-gradient(145deg, rgba(212, 175, 55, 0.16) 0%, rgba(17, 16, 14, 0.96) 52%, rgba(220, 38, 38, 0.14) 100%)",
            clipPath: TORN_CLIP_PATHS.deckle,
            boxShadow: `0 22px 46px rgba(0,0,0,0.82), 0 0 26px ${theme.spotlightPrimary}`,
          }}
        >
          {/* Inner torn-edge photo viewport with Ken Burns + archival color grade */}
          <div
            style={{
              position: "relative",
              width: frameW,
              height: frameH,
              overflow: "hidden",
              clipPath: clipPath || TORN_CLIP_PATHS.ragged,
              backgroundColor: theme.surface,
              WebkitMaskImage: maskCss,
              maskImage: maskCss,
            }}
          >
            <SafeImg
              src={src}
              alt={alt}
              fallback={
                <div style={{ width: "100%", height: "100%", padding: 24, boxSizing: "border-box" }}>
                  <FallbackMotifSvg motif={motif} />
                </div>
              }
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                objectPosition: "50% 18%",
                display: "block",
                scale: `${kenBurnsScale.toFixed(4)}`,
                translate: `${kenBurnsPanX.toFixed(1)}px ${kenBurnsPanY.toFixed(1)}px`,
                filter: "contrast(1.12) saturate(0.55) brightness(0.95)",
                ...imgStyle,
              }}
            />

            {/* Subtle theme tint + dark archival edge vignette */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                inset: 0,
                background: [
                  `linear-gradient(180deg, ${theme.photoTintOverlay} 0%, rgba(10,10,10,0.28) 100%)`,
                  "radial-gradient(ellipse at 50% 45%, transparent 48%, rgba(10,10,10,0.58) 100%)",
                ].join(", "),
                mixBlendMode: "multiply",
                pointerEvents: "none",
              }}
            />
          </div>
        </div>

        {annotation ? (
          <svg
            viewBox="0 0 400 400"
            preserveAspectRatio="none"
            style={{
              position: "absolute",
              inset: `-${insetPct}%`,
              width: `${totalSpanPct}%`,
              height: `${totalSpanPct}%`,
              pointerEvents: "none",
              overflow: "visible",
              zIndex: 10,
            }}
          >
            <RoughAnnotation
              type={annotation.type}
              x={innerOrigin * 4}
              y={innerOrigin * 4}
              width={innerSpan * 4}
              height={innerSpan * 4}
              color={annotation.color ?? theme.crimson}
              strokeWidth={annotation.strokeWidth ?? 7}
              startFrame={annotation.startFrame ?? Math.round(0.38 * fps)}
              durationFrames={annotation.durationFrames ?? Math.round(0.45 * fps)}
              seed={annotation.seed ?? 71}
              nonScalingStroke
            />
          </svg>
        ) : null}
      </div>
    );
  }

  return (
    <div
      style={{
        position: "relative",
        display: isCoverFill ? "flex" : "inline-flex",
        justifyContent: "center",
        alignItems: "center",
        width: isCoverFill ? "100%" : undefined,
        height: isCoverFill ? "100%" : undefined,
        opacity: Math.min(1, entrance * 1.35),
        translate: `0px ${animatedY.toFixed(1)}px`,
        scale: `${animatedScale.toFixed(4)}`,
        rotate: `${animatedRotate.toFixed(2)}deg`,
        filter: SHADOW_MAP[shadowDepth],
        ...(isCoverFill ? style : restStyle),
      }}
    >
      {roughEdge && (
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
          <defs>
            <filter id={`torn-${filterId}`}>
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.045"
                numOctaves="3"
                result="noise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="noise"
                scale="6"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      )}

      {/* Subject-hugging position:relative wrapper shared by the cutout image and its annotation */}
      <div
        style={{
          position: "relative",
          display: isCoverFill ? "flex" : "inline-flex",
          justifyContent: "center",
          alignItems: "center",
          width: isCoverFill ? "100%" : undefined,
          height: isCoverFill ? "100%" : undefined,
          clipPath,
          filter: roughEdge ? `url(#torn-${filterId})` : undefined,
          backgroundColor: paperBacking ? "rgba(22, 20, 18, 0.92)" : "transparent",
          padding: paperBacking ? 14 : 0,
          boxSizing: "border-box",
          overflow: isCoverFill ? "hidden" : undefined,
        }}
      >
        {src ? (
          <SafeImg
            src={src}
            alt={alt}
            fallback={
              <div
                style={{
                  width: Math.min(slotMaxW, 380),
                  height: Math.min(slotMaxH, 380),
                  WebkitMaskImage: maskCss,
                  maskImage: maskCss,
                }}
              >
                <FallbackMotifSvg motif={motif} />
              </div>
            }
            style={{
              display: "block",
              width: isCoverFill ? "100%" : "auto",
              height: isCoverFill ? "100%" : "auto",
              maxWidth: isCoverFill ? undefined : slotMaxW,
              maxHeight: isCoverFill ? undefined : slotMaxH,
              objectFit: isCoverFill ? "cover" : "contain",
              objectPosition: isCoverFill ? "50% 18%" : undefined,
              scale: isCoverFill ? `${kenBurnsScale.toFixed(4)}` : undefined,
              WebkitMaskImage: maskCss,
              maskImage: maskCss,
              ...imgStyle,
            }}
          />
        ) : (
          <div
            style={{
              width: Math.min(slotMaxW, 380),
              height: Math.min(slotMaxH, 380),
              WebkitMaskImage: maskCss,
              maskImage: maskCss,
            }}
          >
            <FallbackMotifSvg motif={motif} />
          </div>
        )}

        {annotation ? (
          <svg
            viewBox="0 0 400 400"
            preserveAspectRatio="none"
            style={{
              position: "absolute",
              inset: `-${insetPct}%`,
              width: `${totalSpanPct}%`,
              height: `${totalSpanPct}%`,
              pointerEvents: "none",
              overflow: "visible",
              zIndex: 10,
            }}
          >
            <RoughAnnotation
              type={annotation.type}
              x={innerOrigin * 4}
              y={innerOrigin * 4}
              width={innerSpan * 4}
              height={innerSpan * 4}
              color={annotation.color ?? theme.crimson}
              strokeWidth={annotation.strokeWidth ?? 7}
              startFrame={annotation.startFrame ?? Math.round(0.38 * fps)}
              durationFrames={annotation.durationFrames ?? Math.round(0.45 * fps)}
              seed={annotation.seed ?? 71}
              nonScalingStroke
            />
          </svg>
        ) : null}
      </div>
    </div>
  );
};
