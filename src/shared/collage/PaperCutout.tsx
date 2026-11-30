import React, { useId } from "react";
import { Img, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { RoughAnnotation } from "./RoughAnnotation";
import type { RoughAnnotationType } from "./types";

export type TornPreset = "ragged" | "deckle" | "diagonal" | "none";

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

export interface PaperCutoutProps {
  /** Path relative to public/ (e.g. "assets/my-video/cutout.png") or absolute/data URI */
  src?: string;
  alt?: string;
  /** Optional SVG fallback motif if src is omitted */
  motif?: string;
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
  /** Subtle white editorial paper backing frame (for non-alpha backdrops/cards) */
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

const resolveAssetSrc = (src: string): string => {
  if (
    src.startsWith("http://") ||
    src.startsWith("https://") ||
    src.startsWith("data:") ||
    src.startsWith("/")
  ) {
    return src;
  }
  return staticFile(src);
};

export const FallbackMotifSvg: React.FC<{ motif?: string }> = ({ motif = "bust" }) => {
  const { palette } = BRAND_CONFIG;
  const key = motif.toLowerCase();

  if (key.includes("compass")) {
    return (
      <svg viewBox="0 0 400 400" width="100%" height="100%">
        <circle cx="200" cy="200" r="172" fill={palette.ink} stroke={palette.gold} strokeWidth="10" />
        <circle cx="200" cy="200" r="144" fill="none" stroke={palette.parchment} strokeWidth="3" strokeDasharray="10 6" />
        <polygon points="200,45 222,200 200,355 178,200" fill={palette.crimson} />
        <polygon points="45,200 200,222 355,200 200,178" fill={palette.gold} />
        <circle cx="200" cy="200" r="24" fill={palette.parchment} stroke={palette.ink} strokeWidth="5" />
      </svg>
    );
  }

  if (key.includes("watch") || key.includes("clock") || key.includes("time")) {
    return (
      <svg viewBox="0 0 400 440" width="100%" height="100%">
        <circle cx="200" cy="78" r="26" fill="none" stroke={palette.gold} strokeWidth="10" />
        <rect x="184" y="96" width="32" height="30" fill={palette.gold} />
        <circle cx="200" cy="260" r="148" fill={palette.ink} stroke={palette.gold} strokeWidth="12" />
        <circle cx="200" cy="260" r="126" fill={palette.parchment} stroke={palette.ink} strokeWidth="4" />
        <line x1="200" y1="260" x2="200" y2="164" stroke={palette.ink} strokeWidth="8" strokeLinecap="round" />
        <line x1="200" y1="260" x2="274" y2="294" stroke={palette.crimson} strokeWidth="6" strokeLinecap="round" />
        <circle cx="200" cy="260" r="10" fill={palette.crimson} />
      </svg>
    );
  }

  if (key.includes("scale") || key.includes("balance")) {
    return (
      <svg viewBox="0 0 400 400" width="100%" height="100%">
        <line x1="200" y1="60" x2="200" y2="340" stroke={palette.gold} strokeWidth="10" />
        <rect x="130" y="335" width="140" height="22" rx="4" fill={palette.gold} />
        <line x1="70" y1="120" x2="330" y2="100" stroke={palette.parchment} strokeWidth="8" />
        <path d="M70 120 L40 220 L100 220 Z" fill="none" stroke={palette.parchment} strokeWidth="4" />
        <path d="M40 220 Q70 250 100 220 Z" fill={palette.crimson} />
        <path d="M330 100 L300 200 L360 200 Z" fill="none" stroke={palette.parchment} strokeWidth="4" />
        <path d="M300 200 Q330 230 360 200 Z" fill={palette.gold} />
      </svg>
    );
  }

  if (key.includes("book")) {
    return (
      <svg viewBox="0 0 360 480" width="100%" height="100%">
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

  return (
    <svg viewBox="0 0 400 480" width="100%" height="100%">
      <defs>
        <linearGradient id="engravingShade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.parchment} />
          <stop offset="55%" stopColor="#9E988D" />
          <stop offset="100%" stopColor="#2E2C29" />
        </linearGradient>
      </defs>
      <path
        d="M200 44 C136 44 98 98 98 168 C98 220 120 264 144 294 C108 320 68 364 52 440 L348 440 C332 364 292 320 256 294 C280 264 302 220 302 168 C302 98 264 44 200 44 Z"
        fill="url(#engravingShade)"
        stroke={palette.ink}
        strokeWidth="7"
      />
      <path d="M168 158 Q200 136 232 158" fill="none" stroke={palette.ink} strokeWidth="5" />
      <path d="M200 136 L200 218" fill="none" stroke={palette.ink} strokeWidth="5" />
      <path d="M166 250 Q200 272 234 250" fill="none" stroke={palette.ink} strokeWidth="5" />
    </svg>
  );
};

/**
 * Stepped 12fps stop-motion paper cutout with subject-locked RoughJS annotations,
 * optional bottom gradient feathering, and real layered drop shadows.
 */
export const PaperCutout: React.FC<PaperCutoutProps> = ({
  src,
  alt = "Editorial collage cutout",
  motif = "bust",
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
  const filterId = useId().replace(/:/g, "");

  const step = BRAND_CONFIG.canvas.stopMotionStep;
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
  const clipPath = tornPreset === "none" ? undefined : TORN_CLIP_PATHS[tornPreset];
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
          backgroundColor: paperBacking ? BRAND_CONFIG.palette.parchment : "transparent",
          padding: paperBacking ? 14 : 0,
          boxSizing: "border-box",
        }}
      >
        {src ? (
          <Img
            src={resolveAssetSrc(src)}
            alt={alt}
            style={{
              display: "block",
              width: isCoverFill ? "100%" : "auto",
              height: isCoverFill ? "100%" : "auto",
              maxWidth: isCoverFill ? undefined : slotMaxW,
              maxHeight: isCoverFill ? undefined : slotMaxH,
              objectFit: isCoverFill ? "cover" : "contain",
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
              color={annotation.color ?? BRAND_CONFIG.palette.crimson}
              strokeWidth={annotation.strokeWidth ?? 7}
              startFrame={annotation.startFrame ?? 12}
              durationFrames={annotation.durationFrames ?? 14}
              seed={annotation.seed ?? 71}
              nonScalingStroke
            />
          </svg>
        ) : null}
      </div>
    </div>
  );
};
