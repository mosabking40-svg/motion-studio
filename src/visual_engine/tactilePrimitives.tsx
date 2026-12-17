import React from "react";
import { evolvePath } from "@remotion/paths";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  clampMicroTilt,
  containsArabicScript,
  getTypographicHierarchy,
  seededRange,
  seededUnit,
} from "./tokens";
import type {
  SpringMood,
  TactileAttachment,
  TextDirection,
} from "./types";

export type TornPaperVariant = "none" | "ragged" | "deckle" | "torn_bottom";

const TORN_EDGE_CLIPS: Record<Exclude<TornPaperVariant, "none">, string> = {
  ragged:
    "polygon(1% 2%, 14% 0%, 28% 2%, 42% 0%, 58% 2%, 74% 0%, 89% 2%, 99% 1%, 100% 19%, 98% 37%, 100% 56%, 98% 75%, 99% 96%, 84% 99%, 68% 97%, 50% 100%, 33% 97%, 16% 99%, 1% 97%, 0% 79%, 2% 60%, 0% 41%, 2% 21%)",
  deckle:
    "polygon(1% 1%, 24% 0%, 49% 1.5%, 75% 0%, 99% 1%, 100% 25%, 98.5% 50%, 100% 76%, 99% 99%, 74% 100%, 51% 98.5%, 24% 100%, 1% 99%, 0% 74%, 1.5% 49%, 0% 24%)",
  torn_bottom:
    "polygon(0% 0%, 100% 0%, 100% 94%, 91% 98%, 82% 94%, 71% 99%, 61% 95%, 50% 99%, 39% 94%, 28% 98%, 17% 94%, 8% 99%, 0% 95%)",
};

export interface TactileAttachmentOverlayProps {
  attachment: TactileAttachment;
  direction?: TextDirection;
  accentColor?: string;
  delayFrames?: number;
}

const MaskingTapeStrip: React.FC<{
  width?: number;
  height?: number;
  rotateDeg?: number;
  press: number;
  style?: React.CSSProperties;
}> = ({ width = 128, height = 34, rotateDeg = -10, press, style }) => {
  return (
    <div
      style={{
        position: "absolute",
        width,
        height,
        rotate: `${rotateDeg}deg`,
        opacity: Math.min(DOSSIER_PALETTE.maskingTapeOpacity, press * 0.72),
        scale: `${(1.12 - press * 0.12).toFixed(4)}`,
        pointerEvents: "none",
        zIndex: 35,
        ...style,
      }}
    >
      <svg width={width} height={height} viewBox="0 0 128 34">
        <polygon
          points="2,1 126,2 123,9 127,17 124,25 126,33 2,32 5,23 1,15 4,8"
          fill={DOSSIER_PALETTE.maskingTape}
        />
        <line
          x1={4}
          y1={6}
          x2={124}
          y2={6}
          stroke="rgba(255,248,232,0.34)"
          strokeWidth={1}
        />
        <line
          x1={3}
          y1={28}
          x2={125}
          y2={28}
          stroke="rgba(90,72,46,0.28)"
          strokeWidth={1}
        />
        <line
          x1={22}
          y1={2}
          x2={19}
          y2={32}
          stroke="rgba(255,248,232,0.16)"
          strokeWidth={1}
        />
        <line
          x1={76}
          y1={2}
          x2={74}
          y2={32}
          stroke="rgba(120,96,62,0.16)"
          strokeWidth={1}
        />
      </svg>
    </div>
  );
};

const SvgPaperclip: React.FC<{
  isRtl: boolean;
  press: number;
}> = ({ isRtl, press }) => {
  return (
    <div
      style={{
        position: "absolute",
        top: -18,
        left: isRtl ? undefined : 28,
        right: isRtl ? 28 : undefined,
        opacity: press,
        transform: `translate3d(0px, ${((1 - press) * -14).toFixed(2)}px, 0px) rotate(${isRtl ? 11 : -11}deg)`,
        pointerEvents: "none",
        zIndex: 40,
      }}
    >
      <svg width={38} height={74} viewBox="0 0 38 74">
        <path
          d="M 12 18 L 12 52 C 12 61 26 61 26 52 L 26 14 C 26 6 10 6 10 14 L 10 46 C 10 51 20 51 20 46 L 20 20"
          fill="none"
          stroke="rgba(0,0,0,0.55)"
          strokeWidth={5.2}
          strokeLinecap="round"
          transform="translate(2, 2)"
        />
        <path
          d="M 12 18 L 12 52 C 12 61 26 61 26 52 L 26 14 C 26 6 10 6 10 14 L 10 46 C 10 51 20 51 20 46 L 20 20"
          fill="none"
          stroke="#C9C3B8"
          strokeWidth={3.1}
          strokeLinecap="round"
        />
        <path
          d="M 12 18 L 12 46"
          fill="none"
          stroke="#F4EFE6"
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.75}
        />
      </svg>
    </div>
  );
};

const SvgPushpin: React.FC<{
  accentColor: string;
  press: number;
}> = ({ accentColor, press }) => {
  return (
    <div
      style={{
        position: "absolute",
        top: -16,
        left: "50%",
        marginLeft: -17,
        opacity: press,
        scale: `${(1.24 - press * 0.24).toFixed(4)}`,
        pointerEvents: "none",
        zIndex: 42,
      }}
    >
      <svg width={34} height={36} viewBox="0 0 34 36">
        <ellipse cx={19} cy={22} rx={9} ry={10} fill="rgba(0,0,0,0.48)" />
        <line
          x1={17}
          y1={19}
          x2={17}
          y2={33}
          stroke="#B5AEA2"
          strokeWidth={2.4}
          strokeLinecap="round"
        />
        <circle cx={17} cy={14} r={10} fill={accentColor} />
        <circle
          cx={17}
          cy={14}
          r={10}
          fill="none"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth={1.2}
        />
        <circle cx={13.5} cy={10.5} r={3.2} fill="rgba(255,255,255,0.42)" />
      </svg>
    </div>
  );
};

/**
 * Tactile Attachment Overlay (#51, #53):
 * Renders Masking Tape (#C8B898 at 0.72 opacity in 3 modes), SVG Paperclip, or SVG Pushpin.
 */
export const TactileAttachmentOverlay: React.FC<
  TactileAttachmentOverlayProps
> = ({
  attachment,
  direction = "ltr",
  accentColor = DOSSIER_PALETTE.investigationRed,
  delayFrames = 4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const isRtl = direction === "rtl";

  if (attachment === "none") {
    return null;
  }

  const press = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  if (attachment === "masking_tape_top") {
    return (
      <MaskingTapeStrip
        width={136}
        height={32}
        rotateDeg={isRtl ? 3 : -3}
        press={press}
        style={{ top: -15, left: "50%", marginLeft: -68 }}
      />
    );
  }

  if (attachment === "masking_tape_corners") {
    return (
      <>
        <MaskingTapeStrip
          width={108}
          height={28}
          rotateDeg={-34}
          press={press}
          style={{ top: -8, left: -28 }}
        />
        <MaskingTapeStrip
          width={108}
          height={28}
          rotateDeg={34}
          press={press}
          style={{ top: -8, right: -28 }}
        />
      </>
    );
  }

  if (attachment === "masking_tape_diagonal") {
    return (
      <>
        <MaskingTapeStrip
          width={118}
          height={30}
          rotateDeg={isRtl ? 38 : -38}
          press={press}
          style={{
            top: -10,
            left: isRtl ? undefined : -30,
            right: isRtl ? -30 : undefined,
          }}
        />
        <MaskingTapeStrip
          width={118}
          height={30}
          rotateDeg={isRtl ? 38 : -38}
          press={press}
          style={{
            bottom: -10,
            right: isRtl ? undefined : -30,
            left: isRtl ? -30 : undefined,
          }}
        />
      </>
    );
  }

  if (attachment === "paperclip") {
    return <SvgPaperclip isRtl={isRtl} press={press} />;
  }

  return <SvgPushpin accentColor={accentColor} press={press} />;
};

export interface DossierSurfaceProps {
  mood?: SpringMood;
  delayFrames?: number;
  tiltDeg?: number;
  attachment?: TactileAttachment;
  tornEdge?: TornPaperVariant;
  variant?: "dark" | "paper";
  direction?: TextDirection;
  accentColor?: string;
  padding?: string | number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Tactile Dossier Surface (#41, #52, #54, #56):
 * - Figure-Ground separation against #0B0907 canvas (#41)
 * - Elevation Shadow Physics: soft wide shadow in air -> crisp deep contact shadow on desk (#54)
 * - Organic Micro-Tilt clamped to -1.4deg..+1.4deg (#56)
 * - Optional Torn Paper SVG/polygon clipPath (#52)
 */
export const DossierSurface: React.FC<DossierSurfaceProps> = ({
  mood = "editorial",
  delayFrames = 0,
  tiltDeg = 0,
  attachment = "none",
  tornEdge = "none",
  variant = "dark",
  direction = "ltr",
  accentColor = DOSSIER_PALETTE.editorialGold,
  padding = 28,
  style,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });

  const inv = 1 - enter;
  const clampedTilt = clampMicroTilt(tiltDeg);
  const currentScale = 1 + inv * 0.036;
  const currentLiftY = -inv * 18;

  // Elevation Shadow Physics (#54): wide diffused blur while descending, crisp grounded shadow on landing
  const shadowY = Math.round(10 + inv * 26);
  const shadowBlur = Math.round(20 + inv * 34);
  const shadowAlpha = (0.78 - inv * 0.36).toFixed(2);

  const isPaper = variant === "paper";
  const surfaceBg = isPaper
    ? DOSSIER_PALETTE.archivalPaper
    : DOSSIER_PALETTE.elevatedSurface;
  const borderColor = isPaper
    ? DOSSIER_PALETTE.archivalPaperEdge
    : DOSSIER_PALETTE.editorialGoldHairline;
  const clipPath =
    tornEdge !== "none" ? TORN_EDGE_CLIPS[tornEdge] : undefined;

  return (
    <div
      style={{
        position: "relative",
        rotate: `${clampedTilt.toFixed(2)}deg`,
        scale: `${currentScale.toFixed(4)}`,
        transform: `translate3d(0px, ${currentLiftY.toFixed(2)}px, 0px)`,
        opacity: interpolate(enter, [0, 0.2, 1], [0, 0.94, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
        boxShadow: `0px ${shadowY}px ${shadowBlur}px rgba(0, 0, 0, ${shadowAlpha})`,
        ...style,
      }}
    >
      <TactileAttachmentOverlay
        attachment={attachment}
        direction={direction}
        accentColor={accentColor}
        delayFrames={delayFrames + 4}
      />

      <div
        dir={direction}
        style={{
          position: "relative",
          backgroundColor: surfaceBg,
          border: `1px solid ${borderColor}`,
          padding,
          boxSizing: "border-box",
          clipPath,
          width: "100%",
          height: "100%",
          overflow: tornEdge !== "none" ? "hidden" : "visible",
        }}
      >
        {/* Subtle inner dossier hairline frame */}
        <div
          style={{
            position: "absolute",
            inset: 6,
            border: `1px solid ${isPaper ? "rgba(25,21,17,0.1)" : "rgba(244,239,230,0.06)"}`,
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", zIndex: 2, height: "100%", paddingInline: 4 }}>
          {children}
        </div>
      </div>
    </div>
  );
};

export interface FilmTextureOverlayProps {
  seedKey?: string;
  showHalftone?: boolean;
  showDust?: boolean;
  grainOpacity?: number;
}

/**
 * Procedural Film Grain, Halftone Texture & Drifting Dust Motes (#57).
 * Uses deterministic inline SVG + seeded dust particles (zero dynamic feTurbulence).
 */
export const FilmTextureOverlay: React.FC<FilmTextureOverlayProps> = ({
  seedKey = "film-grain",
  showHalftone = true,
  showDust = true,
  grainOpacity = 0.08,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();

  // ~12fps subtle stop-motion grain stepping
  const stepFrames = Math.max(2, Math.round(fps / 12));
  const tick = Math.floor(frame / stepFrames);
  const grainShiftX = ((tick * 43) % 120) - 60;
  const grainShiftY = ((tick * 61) % 120) - 60;

  const dustParticles = Array.from({ length: 14 }, (_, idx) => {
    const idSeed = `${seedKey}-dust-${idx}`;
    const startX = seededRange(`${idSeed}-x`, 0.06, 0.94) * width;
    const startY = seededRange(`${idSeed}-y`, 0.08, 0.92) * height;
    const radius = seededRange(`${idSeed}-r`, 1.1, 2.8);
    const speedX = seededRange(`${idSeed}-vx`, -0.35, 0.35);
    const speedY = seededRange(`${idSeed}-vy`, -0.45, -0.1);
    const phase = seededUnit(`${idSeed}-p`) * Math.PI * 2;
    const alpha = seededRange(`${idSeed}-a`, 0.14, 0.38);

    const x =
      ((startX + frame * speedX + Math.sin(frame * 0.03 + phase) * 14) %
        width +
        width) %
      width;
    const y =
      ((startY + frame * speedY + Math.cos(frame * 0.025 + phase) * 10) %
        height +
        height) %
      height;

    return { idx, x, y, radius, alpha };
  });

  const grainSpecs = Array.from({ length: 36 }, (_, idx) => {
    const gx = seededRange(`${seedKey}-gx-${idx}`, 2, 118);
    const gy = seededRange(`${seedKey}-gy-${idx}`, 2, 118);
    const gs = seededRange(`${seedKey}-gs-${idx}`, 0.7, 1.5);
    const ga = seededRange(`${seedKey}-ga-${idx}`, 0.15, 0.45);
    return { idx, gx, gy, gs, ga };
  });

  const patternIdHalftone = `halftone-${seedKey.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const patternIdGrain = `grain-${seedKey.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <AbsoluteFill style={{ pointerEvents: "none", zIndex: 80 }}>
      {showHalftone ? (
        <svg
          width="100%"
          height="100%"
          style={{ position: "absolute", inset: 0, opacity: 0.06 }}
        >
          <defs>
            <pattern
              id={patternIdHalftone}
              width={18}
              height={18}
              patternUnits="userSpaceOnUse"
            >
              <circle cx={4} cy={4} r={1.1} fill={DOSSIER_PALETTE.warmIvory} />
              <circle
                cx={13}
                cy={13}
                r={0.85}
                fill={DOSSIER_PALETTE.editorialGold}
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternIdHalftone})`} />
        </svg>
      ) : null}

      <svg
        width="120%"
        height="120%"
        style={{
          position: "absolute",
          left: "-10%",
          top: "-10%",
          opacity: grainOpacity,
          transform: `translate3d(${grainShiftX}px, ${grainShiftY}px, 0px)`,
        }}
      >
        <defs>
          <pattern
            id={patternIdGrain}
            width={120}
            height={120}
            patternUnits="userSpaceOnUse"
          >
            {grainSpecs.map((spec) => (
              <rect
                key={spec.idx}
                x={spec.gx}
                y={spec.gy}
                width={spec.gs}
                height={spec.gs}
                fill={DOSSIER_PALETTE.warmIvory}
                opacity={spec.ga}
              />
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternIdGrain})`} />
      </svg>

      {showDust ? (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ position: "absolute", inset: 0 }}
        >
          {dustParticles.map((p) => (
            <circle
              key={p.idx}
              cx={p.x}
              cy={p.y}
              r={p.radius}
              fill={
                p.idx % 3 === 0
                  ? DOSSIER_PALETTE.editorialGold
                  : DOSSIER_PALETTE.warmIvory
              }
              opacity={p.alpha}
            />
          ))}
        </svg>
      ) : null}
    </AbsoluteFill>
  );
};

export interface ClosureBracketFrameProps {
  color?: string;
  size?: number;
  thickness?: number;
  delayFrames?: number;
  padding?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Gestalt Law of Closure Bracket Frame (#45):
 * Open corner brackets let the viewer's brain complete the enclosing frame cleanly.
 */
export const ClosureBracketFrame: React.FC<ClosureBracketFrameProps> = ({
  color = DOSSIER_PALETTE.editorialGold,
  size = 26,
  thickness = 2.5,
  delayFrames = 3,
  padding = 22,
  style,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const draw = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const leg = Math.round(size * draw);

  const cornerBase: React.CSSProperties = {
    position: "absolute",
    width: leg,
    height: leg,
    pointerEvents: "none",
    opacity: draw,
  };

  return (
    <div style={{ position: "relative", padding, ...style }}>
      <div
        style={{
          ...cornerBase,
          top: 0,
          left: 0,
          borderTop: `${thickness}px solid ${color}`,
          borderLeft: `${thickness}px solid ${color}`,
        }}
      />
      <div
        style={{
          ...cornerBase,
          top: 0,
          right: 0,
          borderTop: `${thickness}px solid ${color}`,
          borderRight: `${thickness}px solid ${color}`,
        }}
      />
      <div
        style={{
          ...cornerBase,
          bottom: 0,
          left: 0,
          borderBottom: `${thickness}px solid ${color}`,
          borderLeft: `${thickness}px solid ${color}`,
        }}
      />
      <div
        style={{
          ...cornerBase,
          bottom: 0,
          right: 0,
          borderBottom: `${thickness}px solid ${color}`,
          borderRight: `${thickness}px solid ${color}`,
        }}
      />
      {children}
    </div>
  );
};

export interface CommonRegionFolderProps {
  tabLabel: string;
  direction: TextDirection;
  accentColor?: string;
  mood?: SpringMood;
  delayFrames?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Gestalt Law of Common Region (#47):
 * Tactile dossier folder with chamfered index tab grouping evidence cleanly.
 */
export const CommonRegionFolder: React.FC<CommonRegionFolderProps> = ({
  tabLabel,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  mood = "editorial",
  delayFrames = 2,
  style,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const isArabic = containsArabicScript(tabLabel);

  const p = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });

  return (
    <div
      dir={direction}
      style={{
        position: "relative",
        opacity: interpolate(p, [0, 0.2, 1], [0, 0.92, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
        transform: `translate3d(0px, ${((1 - p) * 28).toFixed(2)}px, 0px)`,
        ...style,
      }}
    >
      {/* Folder index tab */}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-start",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 20px",
            backgroundColor: "#241D17",
            borderTop: `2px solid ${accentColor}`,
            borderLeft: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
            borderRight: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
            clipPath: isRtl
              ? "polygon(10% 0%, 100% 0%, 100% 100%, 0% 100%)"
              : "polygon(0% 0%, 90% 0%, 100% 100%, 0% 100%)",
          }}
        >
          <span
            style={{
              width: 7,
              height: 7,
              backgroundColor: accentColor,
            }}
          />
          <span
            style={{
              fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
              fontSize: isArabic ? 16 : 14,
              fontWeight: 700,
              letterSpacing: isArabic ? 0 : "0.1em",
              color: DOSSIER_PALETTE.warmIvory,
            }}
          >
            {tabLabel}
          </span>
        </div>
      </div>

      {/* Main folder body */}
      <div
        style={{
          backgroundColor: DOSSIER_PALETTE.elevatedSurface,
          border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
          borderTop: `2px solid ${accentColor}`,
          padding: 28,
          boxShadow: "0px 14px 32px rgba(0, 0, 0, 0.72)",
        }}
      >
        {children}
      </div>
    </div>
  );
};

export interface NewspaperClippingCardProps {
  masthead?: string;
  headline: string;
  excerpt: string;
  dateLabel?: string;
  direction: TextDirection;
  emphasisWord?: string;
  tiltDeg?: number;
  attachment?: TactileAttachment;
  style?: React.CSSProperties;
}

/**
 * Archival Newspaper Clipping Card (#58):
 * Newsprint texture (#EAE2D3), high-contrast ink (#191511), double column rules, torn bottom edge.
 */
export const NewspaperClippingCard: React.FC<NewspaperClippingCardProps> = ({
  masthead,
  headline,
  excerpt,
  dateLabel = "ARCHIVE 1974",
  direction,
  emphasisWord,
  tiltDeg = -1.1,
  attachment = "masking_tape_top",
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const isArabic = isRtl || containsArabicScript(headline);

  const highlightSweep = spring({
    frame: Math.max(0, frame - 14),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const resolvedMasthead =
    masthead || (isRtl ? "نشرة الأرشيف النفسي" : "THE BEHAVIORAL CHRONICLE");

  const words = excerpt.trim().split(/\s+/).filter(Boolean);
  const targetEmph = emphasisWord?.trim().toLowerCase() ?? "";

  return (
    <DossierSurface
      variant="paper"
      direction={direction}
      tiltDeg={tiltDeg}
      attachment={attachment}
      tornEdge="torn_bottom"
      padding={26}
      style={style}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          color: DOSSIER_PALETTE.archivalInk,
          textAlign: isRtl ? "right" : "left",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "2px solid #191511",
            paddingBottom: 8,
          }}
        >
          <span
            style={{
              fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: isArabic ? 0 : "0.14em",
            }}
          >
            {resolvedMasthead}
          </span>
          <span
            dir="ltr"
            style={{
              fontFamily: fonts.dataMono,
              fontSize: 12,
              fontWeight: 600,
              color: "#4F463B",
            }}
          >
            {dateLabel}
          </span>
        </div>

        <div
          style={{
            borderTop: "1px solid rgba(25,21,17,0.35)",
            paddingTop: 10,
            fontFamily: fonts.displaySerif,
            fontSize: isArabic ? 30 : 28,
            fontWeight: 700,
            lineHeight: isArabic ? 1.35 : 1.16,
            color: DOSSIER_PALETTE.archivalInk,
          }}
        >
          {headline}
        </div>

        <div
          style={{
            borderTop: "1px solid rgba(25,21,17,0.22)",
            paddingTop: 10,
            fontFamily: fonts.bodySans,
            fontSize: isArabic ? 20 : 18,
            lineHeight: isArabic ? 1.6 : 1.48,
            color: "#2C261F",
          }}
        >
          {words.map((word, idx) => {
            const clean = word.replace(/[.,،؛:!؟"'«»()]/g, "").toLowerCase();
            const isMatch =
              targetEmph.length > 0 && clean.indexOf(targetEmph) !== -1;
            return (
              <React.Fragment key={`${word}-${idx}`}>
                {idx > 0 ? " " : ""}
                <span
                  style={
                    isMatch
                      ? {
                          backgroundColor: `rgba(212, 164, 76, ${(highlightSweep * 0.42).toFixed(2)})`,
                          padding: "0 4px",
                          fontWeight: 700,
                          color: "#191511",
                        }
                      : undefined
                  }
                >
                  {word}
                </span>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </DossierSurface>
  );
};

export interface BookMockup25DProps {
  title: string;
  subtitle?: string;
  author?: string;
  direction: TextDirection;
  accentColor?: string;
  width?: number;
  height?: number;
  delayFrames?: number;
}

/**
 * 2.5D Hardcover Book Mockup (#59):
 * CSS 3D perspective book cover with ribbed spine, layered pages, embossed title & grounded shadow.
 */
export const BookMockup25D: React.FC<BookMockup25DProps> = ({
  title,
  subtitle,
  author,
  direction,
  accentColor = DOSSIER_PALETTE.editorialGold,
  width = 270,
  height = 390,
  delayFrames = 4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const isArabic = isRtl || containsArabicScript(title);

  const settle = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const hoverRotY = isRtl ? 14 : -14;
  const currentRotY = interpolate(settle, [0, 1], [hoverRotY * 1.9, hoverRotY], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const spineWidth = 26;

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        perspective: "900px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: settle,
      }}
    >
      {/* Contact desk shadow */}
      <div
        style={{
          position: "absolute",
          bottom: -16,
          left: "12%",
          right: "12%",
          height: 22,
          borderRadius: "50%",
          backgroundColor: "rgba(0, 0, 0, 0.72)",
          transform: `scale(${(0.85 + settle * 0.15).toFixed(3)})`,
        }}
      />

      <div
        style={{
          position: "relative",
          width: width - spineWidth,
          height,
          transformStyle: "preserve-3d",
          transform: `rotateY(${currentRotY.toFixed(2)}deg) rotateX(4deg)`,
        }}
      >
        {/* Book spine */}
        <div
          style={{
            position: "absolute",
            top: 2,
            bottom: 2,
            width: spineWidth,
            left: isRtl ? undefined : -spineWidth + 2,
            right: isRtl ? -spineWidth + 2 : undefined,
            backgroundImage:
              "linear-gradient(90deg, #120E0B 0%, #261E18 55%, #16110E 100%)",
            borderTop: `1px solid ${accentColor}`,
            borderBottom: `1px solid ${accentColor}`,
            transformOrigin: isRtl ? "left center" : "right center",
            transform: `rotateY(${isRtl ? 72 : -72}deg)`,
          }}
        />

        {/* Layered cream page block on outer edge */}
        <div
          style={{
            position: "absolute",
            top: 6,
            bottom: 6,
            width: 14,
            right: isRtl ? undefined : -10,
            left: isRtl ? -10 : undefined,
            backgroundImage:
              "repeating-linear-gradient(90deg, #EAE2D3 0px, #EAE2D3 2px, #C8BCAA 2px, #C8BCAA 4px)",
            border: "1px solid rgba(0,0,0,0.25)",
          }}
        />

        {/* Hardcover face */}
        <div
          dir={direction}
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            backgroundColor: "#191410",
            backgroundImage:
              "linear-gradient(145deg, rgba(255,255,255,0.08) 0%, rgba(11,9,7,0.45) 100%)",
            border: `1.5px solid ${accentColor}`,
            padding: 24,
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            boxShadow: "0px 18px 34px rgba(0,0,0,0.72)",
          }}
        >
          <div
            style={{
              borderBottom: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
              paddingBottom: 10,
              fontFamily: fonts.dataMono,
              fontSize: 11,
              letterSpacing: "0.14em",
              color: accentColor,
              textAlign: isRtl ? "right" : "left",
            }}
          >
            MONOGRAPH EDITION
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              textAlign: isRtl ? "right" : "left",
            }}
          >
            <div
              style={{
                fontFamily: fonts.displaySerif,
                fontSize: isArabic ? 28 : 26,
                fontWeight: 700,
                lineHeight: isArabic ? 1.35 : 1.15,
                color: DOSSIER_PALETTE.warmIvory,
              }}
            >
              {title}
            </div>
            {subtitle ? (
              <div
                style={{
                  fontFamily: fonts.bodySans,
                  fontSize: 15,
                  lineHeight: 1.4,
                  color: DOSSIER_PALETTE.mutedInk,
                }}
              >
                {subtitle}
              </div>
            ) : null}
          </div>

          <div
            style={{
              borderTop: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
              paddingTop: 10,
              fontFamily: fonts.bodySans,
              fontSize: 14,
              fontWeight: 600,
              color: DOSSIER_PALETTE.warmIvory,
              textAlign: isRtl ? "right" : "left",
            }}
          >
            {author || (isRtl ? "مرجع وثائقي" : "Archival Edition")}
          </div>
        </div>
      </div>
    </div>
  );
};

export interface ContinuityArrowSvgProps {
  direction: TextDirection;
  color?: string;
  width?: number;
  height?: number;
  delayFrames?: number;
}

/**
 * Gestalt Law of Continuity (#44): smooth animated directional SVG arc connecting elements.
 */
export const ContinuityArrowSvg: React.FC<ContinuityArrowSvgProps> = ({
  direction,
  color = DOSSIER_PALETTE.editorialGold,
  width = 160,
  height = 48,
  delayFrames = 8,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const isRtl = direction === "rtl";

  const drawProgress = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const curvePath = "M 10 34 Q 80 6 146 28";
  const evolved = evolvePath(drawProgress, curvePath);
  const headOpacity = interpolate(drawProgress, [0.75, 1], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 160 48"
      style={{
        transform: isRtl ? "scaleX(-1)" : undefined,
        overflow: "visible",
      }}
    >
      <path
        d={curvePath}
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeDasharray={evolved.strokeDasharray}
        strokeDashoffset={evolved.strokeDashoffset}
      />
      <polyline
        points="137,20 149,29 135,34"
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={headOpacity}
      />
    </svg>
  );
};

export interface SymmetricVsBadgeProps {
  label?: string;
  direction: TextDirection;
  accentColor?: string;
  delayFrames?: number;
}

/**
 * Gestalt Law of Symmetry Divider Badge (#46).
 */
export const SymmetricVsBadge: React.FC<SymmetricVsBadgeProps> = ({
  label,
  direction,
  accentColor = DOSSIER_PALETTE.investigationRed,
  delayFrames = 6,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const resolved = label || (isRtl ? "مقابل" : "VS");
  const isArabic = containsArabicScript(resolved);

  const pop = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `scale(${(0.65 + pop * 0.35).toFixed(4)})`,
        opacity: pop,
      }}
    >
      <div
        style={{
          minWidth: 56,
          height: 56,
          borderRadius: "50%",
          backgroundColor: DOSSIER_PALETTE.elevatedSurfaceSolid,
          border: `2px solid ${accentColor}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "0 12px",
          boxShadow: "0px 8px 20px rgba(0, 0, 0, 0.72)",
        }}
      >
        <span
          style={{
            fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
            fontSize: isArabic ? 17 : 15,
            fontWeight: 700,
            letterSpacing: isArabic ? 0 : "0.1em",
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {resolved}
        </span>
      </div>
    </div>
  );
};
