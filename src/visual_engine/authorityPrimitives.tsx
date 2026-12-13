import React, { useState } from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { DossierSurface } from "./tactilePrimitives";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  formatRtlStatText,
  getTypographicHierarchy,
  localizeEditorialStamp,
  tokenizeBidiStatSegments,
} from "./tokens";
import type { SpringMood, TextDirection } from "./types";

export const BidiText: React.FC<{
  text: string;
  direction?: TextDirection;
}> = ({ text, direction = "rtl" }) => {
  const clean = String(text || "");
  if (!clean) return null;
  if (direction !== "rtl" || !/\d/.test(clean)) {
    return <>{clean}</>;
  }
  const segs = tokenizeBidiStatSegments(clean);
  return (
    <>
      {segs.map((seg, i) =>
        seg.isNumericLtr ? (
          <span
            key={`bn-${i}`}
            dir="ltr"
            style={{ unicodeBidi: "isolate", display: "inline-block" }}
          >
            {seg.text}
          </span>
        ) : (
          <React.Fragment key={`bt-${i}`}>{seg.text}</React.Fragment>
        ),
      )}
    </>
  );
};

/* ============================================================================
 * 1. StaggeredChunkList (#24)
 * ============================================================================ */
export interface StaggeredChunkListProps {
  items: string[];
  direction: TextDirection;
  accentColor?: string;
  staggerFrames?: number;
  mood?: SpringMood;
  fontSize?: number;
}

export const StaggeredChunkList: React.FC<StaggeredChunkListProps> = ({
  items,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  staggerFrames = 10,
  mood = "editorial",
  fontSize,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isVertical = height > width;
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const resolvedItems = items
    .map((x) => String(x || "").replace(/^\s*(?:\d+[.)]\s+|[-•*–—]\s+)/, "").trim())
    .filter(Boolean)
    .slice(0, 3);
  const showNumberedBadges =
    resolvedItems.length >= 2 && resolvedItems.length <= 3;
  const resolvedFontSize = isVertical
    ? Math.max(46, fontSize ?? 46)
    : (fontSize ?? 23);

  return (
    <div dir={direction} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {resolvedItems.map((item, idx) => {
        const p = spring({
          frame: Math.max(0, frame - (4 + idx * staggerFrames)),
          fps,
          config: SPRING_MOOD_CONFIGS[mood],
        });
        const dx = (1 - p) * (isRtl ? 26 : -26);
        return (
          <div
            key={`chunk-${idx}`}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 14,
              opacity: p,
              transform: `translate3d(${dx.toFixed(2)}px, 0px, 0px)`,
            }}
          >
            {showNumberedBadges ? (
              <span
                dir="ltr"
                style={{
                  unicodeBidi: "isolate",
                  fontFamily: fonts.dataMono,
                  fontSize: isVertical ? 22 : 15,
                  fontWeight: 700,
                  color: accentColor,
                  paddingTop: isVertical ? 10 : 5,
                  flexShrink: 0,
                }}
              >
                0{idx + 1}
              </span>
            ) : null}
            <span
              style={{
                fontFamily: fonts.bodySans,
                fontSize: resolvedFontSize,
                lineHeight: isRtl ? 1.42 : 1.4,
                color: DOSSIER_PALETTE.warmIvory,
              }}
            >
              <BidiText text={item} direction={direction} />
            </span>
          </div>
        );
      })}
    </div>
  );
};

/* ============================================================================
 * 2. HighlighterSweep (#27)
 * ============================================================================ */
export interface HighlighterSweepProps {
  children: React.ReactNode;
  direction: TextDirection;
  color?: string;
  delayFrames?: number;
}

export const HighlighterSweep: React.FC<HighlighterSweepProps> = ({
  children,
  direction,
  color = "rgba(212, 164, 76, 0.34)",
  delayFrames = 10,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sweep = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const isRtl = direction === "rtl";

  return (
    <span style={{ position: "relative", display: "inline-block", padding: "0 6px" }}>
      <span
        style={{
          position: "absolute",
          inset: "4% 0",
          backgroundColor: color,
          transformOrigin: isRtl ? "right center" : "left center",
          transform: `scaleX(${sweep.toFixed(4)})`,
          zIndex: 0,
        }}
      />
      <span style={{ position: "relative", zIndex: 1 }}>{children}</span>
    </span>
  );
};

/* ============================================================================
 * 3. SelectiveDesaturationMedia (#32, #81, #87)
 * ============================================================================ */
export const resolveFocalObjectPosition = (
  focalPoint?: { x?: number; y?: number } | null,
  defaultPosition = "50% 22%",
): string => {
  if (
    focalPoint &&
    typeof focalPoint.x === "number" &&
    Number.isFinite(focalPoint.x) &&
    typeof focalPoint.y === "number" &&
    Number.isFinite(focalPoint.y)
  ) {
    const cx = Math.min(90, Math.max(10, Math.round(focalPoint.x)));
    const cy = Math.min(90, Math.max(10, Math.round(focalPoint.y)));
    return `${cx}% ${cy}%`;
  }
  return defaultPosition;
};

export interface SelectiveDesaturationMediaProps {
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  alt: string;
  direction: TextDirection;
  accentColor?: string;
  faceSafe?: boolean;
  revealColorWindow?: boolean;
  height?: number | string;
}

export const SelectiveDesaturationMedia: React.FC<
  SelectiveDesaturationMediaProps
> = ({
  mediaUrl,
  focalPoint,
  alt,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  faceSafe = true,
  revealColorWindow = true,
  height = 310,
}) => {
  const [failed, setFailed] = useState(false);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const colorRadius = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  // Focal-point safe framing when Vision provided [x, y], else Fusiform Face Area Safe Framing (#81: 50% 22%)
  const objectPos = resolveFocalObjectPosition(
    focalPoint,
    faceSafe ? "50% 22%" : "50% 50%",
  );
  const lutFilter = "contrast(1.06) saturate(0.86) sepia(0.08)";

  if (!mediaUrl || failed) {
    return null;
  }

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height,
        overflow: "hidden",
        backgroundColor: "#14100C",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
      }}
    >
      {/* Desaturated base layer */}
      <Img
        src={mediaUrl}
        alt={alt}
        maxRetries={0}
        onError={() => setFailed(true)}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: objectPos,
          filter: "grayscale(100%) contrast(1.08)",
        }}
      />
      {/* Focused selective color reveal window */}
      {revealColorWindow ? (
        <Img
          src={mediaUrl}
          alt={alt}
          maxRetries={0}
          onError={() => setFailed(true)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: objectPos,
            filter: lutFilter,
            clipPath: `circle(${(colorRadius * 48).toFixed(1)}% at 50% 34%)`,
          }}
        />
      ) : null}
    </div>
  );
};

/* ============================================================================
 * 4. SpotlightDimOverlay (#33)
 * ============================================================================ */
export interface SpotlightDimOverlayProps {
  focusXPct?: number;
  focusYPct?: number;
  delayFrames?: number;
}

export const SpotlightDimOverlay: React.FC<SpotlightDimOverlayProps> = ({
  focusXPct = 50,
  focusYPct = 46,
  delayFrames = 6,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const focus = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const alpha = interpolate(focus, [0, 1], [0.2, 0.75], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        pointerEvents: "none",
        backgroundImage: `radial-gradient(circle at ${focusXPct}% ${focusYPct}%, rgba(212, 164, 76, 0.08) 0%, rgba(11, 9, 7, 0.14) 24%, rgba(6, 5, 4, ${alpha.toFixed(3)}) 66%)`,
        zIndex: 18,
      }}
    />
  );
};

/* ============================================================================
 * 5. MovingMagnifierLoupe (#34)
 * ============================================================================ */
export interface MovingMagnifierLoupeProps {
  focusLabel: string;
  direction: TextDirection;
  accentColor?: string;
}

export const MovingMagnifierLoupe: React.FC<MovingMagnifierLoupeProps> = ({
  focusLabel,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const glide = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const isRtl = direction === "rtl";
  const sweepX = interpolate(glide, [0, 1], [isRtl ? -70 : 70, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `translate3d(${sweepX.toFixed(2)}px, 0px, 0px)`,
      }}
    >
      <div
        style={{
          width: 172,
          height: 172,
          borderRadius: "50%",
          border: `3px solid ${accentColor}`,
          backgroundColor: "rgba(21, 17, 14, 0.92)",
          boxShadow: "0px 14px 32px rgba(0, 0, 0, 0.78)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 8,
            borderRadius: "50%",
            border: "1px dashed rgba(244, 239, 230, 0.25)",
          }}
        />
        <span
          dir={containsArabicScript(focusLabel) ? "rtl" : "ltr"}
          style={{
            fontFamily: containsArabicScript(focusLabel)
              ? fonts.bodySans
              : fonts.dataMono,
            fontSize: 22,
            fontWeight: 700,
            color: accentColor,
            textAlign: "center",
            unicodeBidi: "isolate",
          }}
        >
          {containsArabicScript(focusLabel)
            ? tokenizeBidiStatSegments(formatRtlStatText(focusLabel, "rtl")).map((seg, idx) =>
                seg.isNumericLtr ? (
                  <span
                    key={`lnum-${idx}`}
                    dir="ltr"
                    style={{ unicodeBidi: "isolate", display: "inline-block" }}
                  >
                    {seg.text}
                  </span>
                ) : (
                  <React.Fragment key={`ltxt-${idx}`}>{seg.text}</React.Fragment>
                ),
              )
            : focusLabel}
        </span>
      </div>
      {/* Loupe handle */}
      <div
        style={{
          position: "absolute",
          bottom: -24,
          right: -12,
          width: 14,
          height: 54,
          borderRadius: 6,
          backgroundColor: "#3D3126",
          border: `1.5px solid ${accentColor}`,
          rotate: "-38deg",
        }}
      />
    </div>
  );
};

/* ============================================================================
 * 6. RedInkStrokeAnnotation (#31, #35)
 * ============================================================================ */
export interface RedInkStrokeAnnotationProps {
  variant?: "circle" | "underline" | "strikethrough";
  width?: number;
  height?: number;
  color?: string;
  delayFrames?: number;
}

export const RedInkStrokeAnnotation: React.FC<RedInkStrokeAnnotationProps> = ({
  variant = "underline",
  width = 240,
  height = 56,
  color = DOSSIER_PALETTE.investigationRed,
  delayFrames = 10,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const draw = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const path =
    variant === "circle"
      ? "M 18 28 C 22 6 210 6 222 28 C 232 48 26 52 16 32"
      : variant === "strikethrough"
        ? "M 8 28 Q 120 22 232 29"
        : "M 10 40 Q 118 46 230 37";
  const pathLen = variant === "circle" ? 480 : 250;

  return (
    <svg width={width} height={height} viewBox="0 0 240 56" style={{ overflow: "visible" }}>
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeDasharray={pathLen}
        strokeDashoffset={pathLen * (1 - draw)}
        opacity={0.9}
      />
    </svg>
  );
};

/* ============================================================================
 * 7. RubberStampSlam (#36)
 * ============================================================================ */
export type StampLabelPreset =
  | "KEY EVIDENCE"
  | "FATAL FLAW"
  | "VERIFIED"
  | "MYTH"
  | "UNSOLVED";

export interface RubberStampSlamProps {
  label: StampLabelPreset | string;
  direction?: TextDirection;
  color?: string;
  delayFrames?: number;
  rotateDeg?: number;
}

export const RubberStampSlam: React.FC<RubberStampSlamProps> = ({
  label,
  direction = "ltr",
  color = DOSSIER_PALETTE.investigationRed,
  delayFrames = 8,
  rotateDeg = -7,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const resolvedLabel = localizeEditorialStamp(label, direction);
  const isArabic = containsArabicScript(resolvedLabel);

  const slam = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });
  const scale = interpolate(slam, [0, 1], [2.15, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "8px 18px",
        border: `3px solid ${color}`,
        outline: `1px solid ${color}`,
        outlineOffset: 3,
        backgroundColor: "rgba(11, 9, 7, 0.72)",
        rotate: `${rotateDeg}deg`,
        transform: `scale(${scale.toFixed(4)})`,
        opacity: interpolate(slam, [0, 0.25, 1], [0, 0.96, 0.92], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    >
      <span
        dir={isArabic ? "rtl" : "ltr"}
        style={{
          fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabic ? 20 : 18,
          fontWeight: 700,
          letterSpacing: isArabic ? 0 : "0.14em",
          color,
        }}
      >
        {resolvedLabel}
      </span>
    </div>
  );
};

/* ============================================================================
 * 8. ScaleAnomalyWord (#37)
 * ============================================================================ */
export interface ScaleAnomalyWordProps {
  text: string;
  anomalyWord: string;
  direction: TextDirection;
  accentColor?: string;
  fontSize?: number;
  triggerFrame?: number;
}

export const ScaleAnomalyWord: React.FC<ScaleAnomalyWordProps> = ({
  text,
  anomalyWord,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  fontSize = 44,
  triggerFrame = 12,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const pop = spring({
    frame: Math.max(0, frame - triggerFrame),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const words = text.trim().split(/\s+/).filter(Boolean);
  const target = anomalyWord.trim().toLowerCase();
  const isArabic = direction === "rtl" || containsArabicScript(text);

  return (
    <div
      dir={direction}
      style={{
        fontFamily: fonts.displaySerif,
        fontSize,
        fontWeight: 700,
        lineHeight: isArabic ? 1.38 : 1.18,
        color: DOSSIER_PALETTE.warmIvory,
        textAlign: direction === "rtl" ? "right" : "left",
      }}
    >
      {words.map((word, idx) => {
        const clean = word.replace(/[.,،؛:!؟"'«»()]/g, "").toLowerCase();
        const isMatch =
          (target.length > 0 && clean.indexOf(target) !== -1) ||
          (target.length === 0 && idx === words.length - 1);

        if (!isMatch) {
          return (
            <React.Fragment key={`${word}-${idx}`}>
              {idx > 0 ? " " : ""}
              <span>{word}</span>
            </React.Fragment>
          );
        }

        const wordScale = 1 + pop * 0.15;
        return (
          <React.Fragment key={`${word}-${idx}`}>
            {idx > 0 ? " " : ""}
            <span
              style={{
                display: "inline-block",
                color: accentColor,
                transform: `scale(${wordScale.toFixed(4)})`,
                transformOrigin: "center bottom",
              }}
            >
              {word}
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
};

/* ============================================================================
 * 9. RimGlowAndSheen (#38, #39)
 * ============================================================================ */
export interface RimGlowAndSheenProps {
  accentColor?: string;
  children: React.ReactNode;
}

export const RimGlowAndSheen: React.FC<RimGlowAndSheenProps> = ({
  accentColor = DOSSIER_PALETTE.editorialGold,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const sheenT = interpolate(
    frame,
    [Math.round(fps * 0.3), Math.round(fps * 1.1)],
    [-40, 140],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    },
  );
  const sheenVisible = sheenT > -38 && sheenT < 138;

  return (
    <div
      style={{
        position: "relative",
        border: `1px solid ${accentColor}`,
        boxShadow: `0 0 24px rgba(212, 164, 76, 0.14)`,
        overflow: "hidden",
      }}
    >
      {children}
      {sheenVisible ? (
        <div
          style={{
            position: "absolute",
            top: "-25%",
            bottom: "-25%",
            left: `${sheenT.toFixed(1)}%`,
            width: "22%",
            transform: "skewX(-22deg)",
            backgroundImage:
              "linear-gradient(90deg, transparent 0%, rgba(244,239,230,0.14) 50%, transparent 100%)",
            pointerEvents: "none",
            zIndex: 25,
          }}
        />
      ) : null}
    </div>
  );
};

/* ============================================================================
 * 10. RackFocusLayer (#40)
 * ============================================================================ */
export interface RackFocusLayerProps {
  focusStartFrame?: number;
  focusEndFrame?: number;
  children: React.ReactNode;
}

export const RackFocusLayer: React.FC<RackFocusLayerProps> = ({
  focusStartFrame = 0,
  focusEndFrame = 18,
  children,
}) => {
  const frame = useCurrentFrame();
  const blurPx = interpolate(frame, [focusStartFrame, focusEndFrame], [7.5, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        filter: blurPx > 0.2 ? `blur(${blurPx.toFixed(2)}px)` : undefined,
        opacity: interpolate(frame, [focusStartFrame, focusEndFrame], [0.65, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    >
      {children}
    </div>
  );
};

/* ============================================================================
 * 11-18. Authority & Investigative Cinema Primitives (#82-#90)
 * ============================================================================ */
export const SubjectProfileCard: React.FC<{
  name: string;
  role: string;
  caseNumber: string;
  mediaUrl?: string;
  focalPoint?: { x: number; y: number };
  direction: TextDirection;
  accentColor?: string;
}> = ({
  name,
  role,
  caseNumber,
  mediaUrl,
  focalPoint,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
}) => {
  const fonts = getTypographicHierarchy(direction);
  const cleanCase =
    caseNumber && !/^ch\d+[_-]?sc\d+/i.test(caseNumber.trim())
      ? caseNumber.trim()
      : "";
  const cleanRole = role?.trim() || "";

  return (
    <DossierSurface
      direction={direction}
      accentColor={accentColor}
      attachment="paperclip"
      padding={22}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 14 }}>
        {mediaUrl ? (
          <SelectiveDesaturationMedia
            mediaUrl={mediaUrl}
            focalPoint={focalPoint}
            alt={name}
            direction={direction}
            accentColor={accentColor}
            height={210}
          />
        ) : null}
        {name.trim() ? (
          <div style={{ fontFamily: fonts.displaySerif, fontSize: 26, fontWeight: 700, color: DOSSIER_PALETTE.warmIvory }}>
            {name}
          </div>
        ) : null}
        {cleanRole || cleanCase ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            {cleanRole ? (
              <span style={{ fontFamily: fonts.bodySans, fontSize: 16, color: DOSSIER_PALETTE.mutedInk }}>
                {cleanRole}
              </span>
            ) : <span />}
            {cleanCase ? (
              <span dir="ltr" style={{ fontFamily: fonts.dataMono, fontSize: 12, color: accentColor }}>
                {cleanCase}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </DossierSurface>
  );
};

export const AcademicPaperCard: React.FC<{
  title: string;
  abstractText: string;
  institution: string;
  year: string;
  direction: TextDirection;
}> = ({ title, abstractText, institution, year, direction }) => {
  const fonts = getTypographicHierarchy(direction);
  const cleanInst = institution?.trim() || "";
  const cleanYear = year?.trim() || "";

  return (
    <DossierSurface variant="paper" direction={direction} tornEdge="deckle" padding={28}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, color: DOSSIER_PALETTE.archivalInk }}>
        {cleanInst || cleanYear ? (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              borderBottom: "2px solid #191511",
              paddingBottom: 8,
            }}
          >
            <span style={{ fontFamily: fonts.dataMono, fontSize: 12, fontWeight: 700 }}>
              {cleanInst}
            </span>
            <span dir="ltr" style={{ fontFamily: fonts.dataMono, fontSize: 12, fontWeight: 700 }}>
              {cleanYear}
            </span>
          </div>
        ) : null}
        <div style={{ fontFamily: fonts.displaySerif, fontSize: 28, fontWeight: 700 }}>
          {title}
        </div>
        {abstractText?.trim() ? (
          <div style={{ fontFamily: fonts.bodySans, fontSize: 19, lineHeight: 1.5, color: "#2C261F" }}>
            {abstractText}
          </div>
        ) : null}
      </div>
    </DossierSurface>
  );
};

export const CredibilitySourceStamp: React.FC<{
  institution: string;
  year: string;
  direction: TextDirection;
  accentColor?: string;
}> = ({ institution, year, direction, accentColor = DOSSIER_PALETTE.editorialGold }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const cleanInst = institution?.trim() || "";
  const cleanYear = year?.trim() || "";
  if (!cleanInst && !cleanYear) {
    return null;
  }
  const visibilityFrames = Math.round(fps * 3.5);
  const enter = spring({ frame, fps, config: SPRING_MOOD_CONFIGS.editorial });
  const fade = interpolate(frame, [visibilityFrames, visibilityFrames + 12], [1, 0.72], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      dir="ltr"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "6px 14px",
        border: `1px solid ${accentColor}`,
        backgroundColor: "rgba(11, 9, 7, 0.86)",
        opacity: enter * fade,
      }}
    >
      {cleanYear ? (
        <span style={{ fontFamily: fonts.dataMono, fontSize: 12, fontWeight: 700, color: accentColor }}>
          {cleanYear}
        </span>
      ) : null}
      {cleanYear && cleanInst ? (
        <span style={{ width: 1, height: 12, backgroundColor: DOSSIER_PALETTE.subtleBorder }} />
      ) : null}
      {cleanInst ? (
        <span
          style={{
            fontFamily: containsArabicScript(cleanInst) ? fonts.bodySans : fonts.dataMono,
            fontSize: 12,
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {cleanInst}
        </span>
      ) : null}
    </div>
  );
};

export const PullQuoteAuthorityFrame: React.FC<{
  quote: string;
  author: string;
  direction: TextDirection;
  accentColor?: string;
}> = ({ quote, author, direction, accentColor = DOSSIER_PALETTE.editorialGold }) => {
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(quote);
  const cleanAuthor = author?.trim() || "";

  return (
    <div
      dir={direction}
      style={{
        borderInlineStart: `5px solid ${accentColor}`,
        paddingInlineStart: 24,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div
        style={{
          fontFamily: fonts.displaySerif,
          fontSize: isArabic ? 32 : 30,
          fontWeight: 700,
          lineHeight: isArabic ? 1.42 : 1.24,
          color: DOSSIER_PALETTE.warmIvory,
        }}
      >
        “{quote}”
      </div>
      {cleanAuthor ? (
        <div
          style={{
            fontFamily: fonts.bodySans,
            fontSize: 18,
            fontWeight: 600,
            color: accentColor,
          }}
        >
          — {cleanAuthor}
        </div>
      ) : null}
    </div>
  );
};

export const ArchivalTestimonySlip: React.FC<{
  testimony: string;
  witnessLabel: string;
  timestampCode: string;
  direction: TextDirection;
}> = ({ testimony, witnessLabel, timestampCode, direction }) => {
  const fonts = getTypographicHierarchy(direction);

  return (
    <DossierSurface variant="paper" direction={direction} attachment="masking_tape_top" padding={22}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, color: DOSSIER_PALETTE.archivalInk }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: fonts.dataMono, fontSize: 12 }}>
          <span>{witnessLabel}</span>
          <span dir="ltr">{timestampCode}</span>
        </div>
        <div style={{ fontFamily: fonts.bodySans, fontSize: 20, lineHeight: 1.5 }}>{testimony}</div>
      </div>
    </DossierSurface>
  );
};

export const InvestigationWallZoom: React.FC<{
  cards: string[];
  direction: TextDirection;
  isVertical?: boolean;
  accentColor?: string;
}> = ({
  cards,
  direction,
  isVertical = false,
  accentColor = DOSSIER_PALETTE.investigationRed,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);

  const safeCards = cards.slice(0, 3);
  const stringDraw = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const wallZoom = spring({
    frame: Math.max(0, frame - Math.round(fps * 0.7)),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const scale = 1 + wallZoom * 0.08;

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        padding: 16,
        transform: `scale(${scale.toFixed(4)})`,
        transformOrigin: "80% 50%",
      }}
    >
      {!isVertical ? (
        <svg
          width="100%"
          height={90}
          viewBox="0 0 600 90"
          style={{ position: "absolute", top: 10, left: 0, pointerEvents: "none", zIndex: 10 }}
        >
          <path
            d="M 100 18 Q 220 64 300 22 T 500 24"
            fill="none"
            stroke={accentColor}
            strokeWidth={2.5}
            strokeDasharray={480}
            strokeDashoffset={480 * (1 - stringDraw)}
          />
        </svg>
      ) : null}

      <div
        style={{
          display: "flex",
          flexDirection: isVertical ? "column" : "row",
          gap: 18,
          position: "relative",
          zIndex: 2,
        }}
      >
        {safeCards.map((card, idx) => {
          const isDecisive = idx === safeCards.length - 1;
          return (
            <DossierSurface
              key={`wall-${idx}`}
              direction={direction}
              attachment="pushpin"
              tiltDeg={(idx - 1) * 0.9}
              accentColor={isDecisive ? accentColor : DOSSIER_PALETTE.editorialGold}
              padding={20}
              style={{
                flex: 1,
                borderColor: isDecisive ? accentColor : undefined,
              }}
            >
              <div style={{ fontFamily: fonts.bodySans, fontSize: 19, color: DOSSIER_PALETTE.warmIvory }}>
                {card}
              </div>
            </DossierSurface>
          );
        })}
      </div>
    </div>
  );
};

export const ArchivalTypewriterText: React.FC<{
  text: string;
  direction: TextDirection;
  accentColor?: string;
  fontSize?: number;
}> = ({
  text,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  fontSize = 18,
}) => {
  const frame = useCurrentFrame();
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(text);

  // Strict Arabic RTL guard: reveal Arabic by whole words, never individual characters
  if (isArabic) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const visibleWords = Math.min(words.length, Math.max(1, Math.floor(frame / 3) + 1));
    return (
      <div
        dir="rtl"
        style={{
          fontFamily: fonts.bodySans,
          fontSize: fontSize + 2,
          fontWeight: 600,
          color: accentColor,
        }}
      >
        {words.slice(0, visibleWords).join(" ")}
      </div>
    );
  }

  const visibleChars = Math.min(text.length, Math.max(1, Math.floor(frame * 1.4)));
  return (
    <div
      dir="ltr"
      style={{
        fontFamily: fonts.dataMono,
        fontSize,
        fontWeight: 600,
        letterSpacing: "0.08em",
        color: accentColor,
      }}
    >
      {text.slice(0, visibleChars)}
      {visibleChars < text.length ? "_" : ""}
    </div>
  );
};

export const KineticWatermarkBackdrop: React.FC<{
  keyword: string;
  direction: TextDirection;
}> = ({ keyword, direction }) => {
  const frame = useCurrentFrame();
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(keyword);
  const driftX = interpolate(frame, [0, 180], [-32, 32], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      dir={direction}
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
        overflow: "hidden",
        zIndex: 1,
      }}
    >
      <div
        style={{
          fontFamily: fonts.displaySerif,
          fontSize: isArabic ? 180 : 190,
          fontWeight: 800,
          color: DOSSIER_PALETTE.warmIvory,
          opacity: 0.05,
          whiteSpace: "nowrap",
          transform: `translate3d(${driftX.toFixed(2)}px, 0px, 0px)`,
        }}
      >
        {keyword}
      </div>
    </div>
  );
};
