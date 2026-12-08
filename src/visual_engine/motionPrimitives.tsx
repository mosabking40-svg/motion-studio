import React, { useMemo } from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { createNoise2D } from "simplex-noise";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  getChannelVisualTokens,
  getTypographicHierarchy,
  getViewportLayout,
  seededUnit,
} from "./tokens";
import type {
  CameraMotionProfile,
  ChannelVisualDNA,
  SpringMood,
  TextDirection,
  TransitionStyle,
  ViewportMode,
} from "./types";

const createSeededNoise2D = (seedKey: string) => {
  let state = Math.max(1, Math.floor(seededUnit(seedKey) * 2147483646));
  const rng = () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
  return createNoise2D(rng);
};

export const useAdaptiveSpring = (
  mood: SpringMood = "editorial",
  delayFrames = 0,
): number => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });
};

export interface CameraRig25DProps {
  camera: CameraMotionProfile;
  durationInFrames?: number;
  seedKey?: string;
  direction?: TextDirection;
  children: React.ReactNode;
}

/**
 * 2.5D Camera Rig combining Enhancements #1, #5, #6, #9, #10:
 * - Subtle perspective(1200px) + rotateX/rotateY spatial drift (#6)
 * - Ken Burns zoom_in / zoom_out / pan_left / pan_right cycling (#10)
 * - Deterministic 5-frame MicroShake on impact triggers via 2D pseudo-noise (#9)
 * - Pavlovian Orienting Shift subtle micro-pulse every 3-5s (#1) within comfortable saccadic bounds (#5)
 */
export const CameraRig25D: React.FC<CameraRig25DProps> = ({
  camera,
  durationInFrames = 150,
  seedKey = "dossier-camera",
  direction = "ltr",
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeDuration = Math.max(30, durationInFrames);

  const noise2D = useMemo(() => createSeededNoise2D(seedKey), [seedKey]);

  const progress = interpolate(frame, [0, safeDuration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const easedProgress = 1 - Math.pow(1 - progress, 2.2);

  // Automatic Ken Burns variation (#10)
  const kbIntensity = camera.kenBurnsIntensity ?? 0.055;
  let kbScale = 1;
  let kbTranslateX = 0;
  let kbTranslateY = 0;

  if (camera.kenBurns === "zoom_in") {
    kbScale = 1 + easedProgress * kbIntensity;
    kbTranslateY = -easedProgress * 10;
  } else if (camera.kenBurns === "zoom_out") {
    kbScale = 1 + kbIntensity - easedProgress * kbIntensity;
    kbTranslateY = (1 - easedProgress) * 8;
  } else if (camera.kenBurns === "pan_left") {
    kbScale = 1.045;
    kbTranslateX = (0.5 - easedProgress) * 44;
  } else if (camera.kenBurns === "pan_right") {
    kbScale = 1.045;
    kbTranslateX = (easedProgress - 0.5) * 44;
  }

  // 2.5D subtle perspective rotation drift (#6)
  const timeSec = frame / Math.max(1, fps);
  const dirSign = direction === "rtl" ? -1 : 1;
  const rx =
    camera.rotateXDeg + Math.sin(timeSec * 0.65) * 0.45;
  const ry =
    camera.rotateYDeg * dirSign + Math.cos(timeSec * 0.52) * 0.65;

  // Deterministic 5-frame impact MicroShake (#9)
  let shakeX = 0;
  let shakeY = 0;
  let shakeRot = 0;
  if (camera.microShake) {
    const trigger = camera.microShakeFrame ?? 2;
    const localShakeFrame = frame - trigger;
    if (localShakeFrame >= 0 && localShakeFrame < 5) {
      const env = 1 - localShakeFrame / 5;
      const nX = noise2D(localShakeFrame * 1.73, 0.31);
      const nY = noise2D(0.91, localShakeFrame * 1.97);
      shakeX =
        (nX * 6 + Math.sin(localShakeFrame * Math.PI * 1.45) * 3.5) * env;
      shakeY =
        (nY * 4.5 + Math.cos(localShakeFrame * Math.PI * 1.25) * 2.5) * env;
      shakeRot = nX * 0.52 * env;
    }
  }

  // Pavlovian Orienting Shift every 3-5s (#1) respecting saccadic bounds (#5)
  const intervalSec = Math.max(
    3,
    Math.min(5, camera.orientingPulseIntervalSec ?? 4),
  );
  const pulsePeriodFrames = Math.max(45, Math.round(intervalSec * fps));
  const phaseFrame = frame % pulsePeriodFrames;
  const orientPulse =
    frame >= pulsePeriodFrames * 0.6 && phaseFrame < 14
      ? Math.sin((phaseFrame / 14) * Math.PI) * 0.011
      : 0;

  const totalScale = kbScale + orientPulse;
  const totalTx = kbTranslateX + shakeX;
  const totalTy = kbTranslateY + shakeY;

  return (
    <AbsoluteFill
      style={{
        perspective: `${camera.perspective || 1200}px`,
        transformStyle: "preserve-3d",
        overflow: "hidden",
      }}
    >
      <AbsoluteFill
        style={{
          transform: `translate3d(${totalTx.toFixed(2)}px, ${totalTy.toFixed(2)}px, 0px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${shakeRot.toFixed(2)}deg) scale(${totalScale.toFixed(4)})`,
          transformOrigin: "50% 50%",
        }}
      >
        {children}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export interface ParallaxStageProps {
  depths?: { background: number; subject: number; foreground: number };
  durationInFrames?: number;
  direction?: TextDirection;
  backgroundLayer?: React.ReactNode;
  foregroundLayer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * 3-Layer Depth Parallax Stage (#7): 0.3x background, 1.0x subject, 1.4x foreground.
 */
export const ParallaxStage: React.FC<ParallaxStageProps> = ({
  depths = { background: 0.3, subject: 1.0, foreground: 1.4 },
  durationInFrames = 150,
  direction = "ltr",
  backgroundLayer,
  foregroundLayer,
  children,
}) => {
  const frame = useCurrentFrame();
  const safeDuration = Math.max(30, durationInFrames);
  const t = interpolate(frame, [0, safeDuration], [-1, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const dirSign = direction === "rtl" ? -1 : 1;
  const baseTravel = 24 * dirSign;

  const bgShift = t * baseTravel * depths.background;
  const subjShift = t * baseTravel * depths.subject * 0.28;
  const fgShift = t * baseTravel * depths.foreground;

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          transform: `translate3d(${bgShift.toFixed(2)}px, ${(t * 6 * depths.background).toFixed(2)}px, 0px)`,
        }}
      >
        {backgroundLayer}
      </AbsoluteFill>

      <AbsoluteFill
        style={{
          transform: `translate3d(${subjShift.toFixed(2)}px, ${(t * 4 * depths.subject).toFixed(2)}px, 0px)`,
        }}
      >
        {children}
      </AbsoluteFill>

      {foregroundLayer ? (
        <AbsoluteFill
          style={{
            pointerEvents: "none",
            transform: `translate3d(${fgShift.toFixed(2)}px, ${(t * 9 * depths.foreground).toFixed(2)}px, 0px)`,
          }}
        >
          {foregroundLayer}
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

export interface PeripheralCueProps {
  variant?: "arrow" | "tape_strip" | "red_thread";
  direction: TextDirection;
  viewportMode: ViewportMode;
  accentColor?: string;
  delayFrames?: number;
  yPercent?: number;
}

/**
 * Peripheral Visual Cue (#4): primes eye direction from the leading edge before card arrival.
 */
export const PeripheralCue: React.FC<PeripheralCueProps> = ({
  variant = "red_thread",
  direction,
  viewportMode,
  accentColor = DOSSIER_PALETTE.investigationRed,
  delayFrames = 0,
  yPercent,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  const isRtl = direction === "rtl";
  const topPct = yPercent ?? (layout.isVertical ? 19 : 23);

  const cueProgress = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const lengthPx = layout.isVertical ? 96 : 148;
  const travel = (1 - cueProgress) * (isRtl ? 84 : -84);

  return (
    <div
      style={{
        position: "absolute",
        top: `${topPct}%`,
        left: isRtl ? undefined : 0,
        right: isRtl ? 0 : undefined,
        display: "flex",
        flexDirection: isRtl ? "row-reverse" : "row",
        alignItems: "center",
        gap: 10,
        opacity: interpolate(cueProgress, [0, 0.25, 1], [0, 0.9, 0.85], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
        transform: `translate3d(${travel.toFixed(2)}px, 0px, 0px)`,
        pointerEvents: "none",
        zIndex: 40,
      }}
    >
      {variant === "tape_strip" ? (
        <div
          style={{
            width: lengthPx,
            height: 18,
            backgroundColor: DOSSIER_PALETTE.maskingTape,
            opacity: DOSSIER_PALETTE.maskingTapeOpacity,
            clipPath: isRtl
              ? "polygon(8% 0%, 100% 0%, 100% 100%, 0% 100%, 4% 48%)"
              : "polygon(0% 0%, 92% 0%, 96% 52%, 100% 100%, 0% 100%)",
          }}
        />
      ) : variant === "arrow" ? (
        <svg
          width={lengthPx}
          height={28}
          viewBox="0 0 140 28"
          style={{
            transform: isRtl ? "scaleX(-1)" : undefined,
          }}
        >
          <line
            x1={0}
            y1={14}
            x2={122}
            y2={14}
            stroke={accentColor}
            strokeWidth={2.5}
          />
          <polyline
            points="112,6 126,14 112,22"
            fill="none"
            stroke={accentColor}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: isRtl ? "row-reverse" : "row",
            alignItems: "center",
          }}
        >
          <div
            style={{
              width: lengthPx,
              height: 2,
              backgroundColor: accentColor,
            }}
          />
          <div
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor: accentColor,
              border: `1.5px solid ${DOSSIER_PALETTE.warmIvory}`,
            }}
          />
        </div>
      )}
    </div>
  );
};

export interface GazeAlignedFrameProps {
  direction: TextDirection;
  textSide?: "start" | "end";
  mirrorArtworkTowardText?: boolean;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Gaze Direction Alignment (#3): orients portraits / subject focal vectors toward the primary text column.
 */
export const GazeAlignedFrame: React.FC<GazeAlignedFrameProps> = ({
  direction,
  textSide = "start",
  mirrorArtworkTowardText = false,
  style,
  children,
}) => {
  const isRtl = direction === "rtl";
  const shouldFlip =
    mirrorArtworkTowardText &&
    ((!isRtl && textSide === "start") || (isRtl && textSide === "end"));

  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: shouldFlip ? "scaleX(-1)" : undefined,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

export interface SceneTransitionShellProps {
  styleType: TransitionStyle;
  direction: TextDirection;
  mood?: SpringMood;
  accentColor?: string;
  children: React.ReactNode;
}

/**
 * Scene Transitions (#8, #49, #50):
 * - whip_pan: crisp directional motion sweep (#8)
 * - geometric_mask_wipe: angled clip-path with 2px gold leading edge (#49)
 * - file_folder_slide: physical dossier sliding onto desk (#50)
 * - clean_cut: immediate crisp entrance
 */
export const SceneTransitionShell: React.FC<SceneTransitionShellProps> = ({
  styleType,
  direction,
  mood = "editorial",
  accentColor = DOSSIER_PALETTE.editorialGold,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const isRtl = direction === "rtl";
  const dirSign = isRtl ? -1 : 1;

  if (styleType === "clean_cut") {
    const settle = interpolate(frame, [0, 4], [0.92, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    return <AbsoluteFill style={{ opacity: settle }}>{children}</AbsoluteFill>;
  }

  if (styleType === "whip_pan") {
    const dur = Math.max(6, Math.round(fps * 0.28));
    const t = interpolate(frame, [0, dur], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const ease = 1 - Math.pow(1 - t, 3);
    const inv = 1 - ease;
    const dx = inv * 160 * dirSign;
    const stretch = 1 + inv * 0.08;
    const opacity = interpolate(t, [0, 0.3, 1], [0.6, 0.96, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

    return (
      <AbsoluteFill style={{ overflow: "hidden" }}>
        <AbsoluteFill
          style={{
            opacity,
            transform: `translate3d(${dx.toFixed(2)}px, 0px, 0px) scaleX(${stretch.toFixed(4)})`,
          }}
        >
          {children}
        </AbsoluteFill>
        {t < 0.95 ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              opacity: inv * 0.35,
              backgroundImage: `linear-gradient(${isRtl ? "270deg" : "90deg"}, transparent 0%, rgba(212,164,76,0.22) 50%, transparent 100%)`,
            }}
          />
        ) : null}
      </AbsoluteFill>
    );
  }

  if (styleType === "geometric_mask_wipe") {
    const dur = Math.max(8, Math.round(fps * 0.36));
    const t = interpolate(frame, [0, dur], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const ease = 1 - Math.pow(1 - t, 2.8);
    // Keep clip strictly axis-aligned inside overflow:hidden with opacity ease so no unclipped diagonal/dark corner appears
    const wipeEdgePct = Math.min(100, Math.max(12, 12 + ease * 88));
    const clipPath =
      t >= 1
        ? undefined
        : isRtl
          ? `inset(0% 0% 0% ${Math.max(0, 100 - wipeEdgePct).toFixed(1)}%)`
          : `inset(0% ${Math.max(0, 100 - wipeEdgePct).toFixed(1)}% 0% 0%)`;
    const edgeLeftPct = isRtl ? Math.max(0, 100 - wipeEdgePct) : Math.min(100, wipeEdgePct);
    const wipeOpacity = interpolate(t, [0, 0.25, 1], [0.76, 0.96, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

    return (
      <AbsoluteFill style={{ overflow: "hidden" }}>
        <AbsoluteFill style={{ clipPath, opacity: wipeOpacity }}>{children}</AbsoluteFill>
        {t < 0.96 ? (
          <div
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `${edgeLeftPct.toFixed(2)}%`,
              width: 2,
              backgroundColor: accentColor,
              opacity: 1 - ease * 0.65,
              pointerEvents: "none",
              zIndex: 90,
            }}
          />
        ) : null}
      </AbsoluteFill>
    );
  }

  // file_folder_slide (#50) — clipped container + slight overscale settle (no frame rotation/corner gap)
  const slideSpring = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });
  const invSlide = 1 - slideSpring;
  const slideX = invSlide * 36 * dirSign;
  const overscale = 1 + invSlide * 0.028;

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          opacity: interpolate(slideSpring, [0, 0.28, 1], [0.74, 0.96, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
          transformOrigin: "50% 50%",
          transform: `translate3d(${slideX.toFixed(2)}px, 0px, 0px) scale(${overscale.toFixed(4)})`,
        }}
      >
        {children}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export interface CommonFateGroupProps {
  mood?: SpringMood;
  delayFrames?: number;
  fromX?: number;
  fromY?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Gestalt Law of Common Fate (#43): moves related elements synchronously along one motion vector.
 */
export const CommonFateGroup: React.FC<CommonFateGroupProps> = ({
  mood = "editorial",
  delayFrames = 4,
  fromX = 0,
  fromY = 26,
  style,
  children,
}) => {
  const p = useAdaptiveSpring(mood, delayFrames);
  const inv = 1 - p;

  return (
    <div
      style={{
        opacity: interpolate(p, [0, 0.25, 1], [0, 0.92, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
        transform: `translate3d(${(fromX * inv).toFixed(2)}px, ${(fromY * inv).toFixed(2)}px, 0px)`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

export interface VisualAnchorSlotProps {
  caseNumber: string;
  chapterLabel: string;
  viewportMode: ViewportMode;
  direction: TextDirection;
  channelDna?: ChannelVisualDNA;
  accentColor?: string;
}

/**
 * Persistent Visual Anchor Slot (#48): stabilizes viewer orientation across cuts inside safe bounds.
 */
export const VisualAnchorSlot: React.FC<VisualAnchorSlotProps> = ({
  caseNumber,
  chapterLabel,
  viewportMode,
  direction,
  channelDna = "deep_psychology",
  accentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const tokens = getChannelVisualTokens(channelDna);
  const resolvedAccent = accentColor || tokens.gold;
  const isRtl = direction === "rtl";

  const enter = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  const topPx = layout.isVertical ? 168 : 36;
  const horizontalPad = layout.isVertical ? layout.safeZone.left : layout.safeZone.left;

  return (
    <div
      dir={direction}
      style={{
        position: "absolute",
        top: topPx,
        left: horizontalPad,
        right: layout.isVertical ? layout.safeZone.right : horizontalPad,
        display: "flex",
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        opacity: interpolate(enter, [0, 1], [0, 0.92], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
        pointerEvents: "none",
        zIndex: 60,
      }}
    >
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 10,
          padding: "5px 12px",
          border: `1px solid ${tokens.hairline}`,
          backgroundColor: "rgba(11, 9, 7, 0.78)",
        }}
      >
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            backgroundColor: resolvedAccent,
          }}
        />
        <span
          dir="ltr"
          style={{
            fontFamily: fonts.dataMono,
            fontSize: 13,
            fontWeight: 600,
            letterSpacing: "0.1em",
            color: tokens.ivory,
          }}
        >
          {caseNumber}
        </span>
      </div>

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <span
          style={{
            fontFamily: isRtl ? fonts.bodySans : fonts.dataMono,
            fontSize: isRtl ? 16 : 13,
            fontWeight: 600,
            letterSpacing: isRtl ? 0 : "0.12em",
            color: tokens.muted,
          }}
        >
          {chapterLabel}
        </span>
        <span
          style={{
            width: 24,
            height: 1.5,
            backgroundColor: resolvedAccent,
            opacity: 0.75,
          }}
        />
      </div>
    </div>
  );
};

export interface MaskedKineticHeadlineProps {
  text: string;
  direction: TextDirection;
  mood?: SpringMood;
  delayFrames?: number;
  fontSize: number;
  lineHeight?: number;
  color?: string;
  emphasisWord?: string;
  emphasisColor?: string;
  textAlign?: "left" | "right" | "center";
  maxLines?: number;
  style?: React.CSSProperties;
}

/**
 * Masked Kinetic Typography (#55, #60):
 * - Emerges cleanly from a clipped edge powered by Remotion spring() (#55)
 * - Applies smooth Tracking Expansion on LTR Latin text (#60)
 * - Strictly preserves Arabic ligatures when dir="rtl" or Arabic glyphs are present (zero letterSpacing!)
 */
export const MaskedKineticHeadline: React.FC<MaskedKineticHeadlineProps> = ({
  text,
  direction,
  mood = "editorial",
  delayFrames = 2,
  fontSize,
  lineHeight,
  color = DOSSIER_PALETTE.warmIvory,
  emphasisWord,
  emphasisColor = DOSSIER_PALETTE.editorialGold,
  textAlign,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(text);

  const reveal = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS[mood],
  });

  const inv = 1 - reveal;
  const translateY = inv * 44;
  // Tracking expansion only on non-Arabic Latin text; Arabic stays strictly letterSpacing: 0
  const trackingEm = isArabic ? 0 : 0.045 - reveal * 0.055;
  const wordSpacingPx = isArabic ? inv * 6 : 0;
  const clipInsetBottom = Math.max(0, inv * 100);

  const normalizedEmphasis = emphasisWord?.trim().toLowerCase() ?? "";
  const words = text.trim().split(/\s+/).filter(Boolean);

  return (
    <div
      dir={direction}
      style={{
        overflow: "hidden",
        textAlign: textAlign ?? (direction === "rtl" ? "right" : "left"),
        ...style,
      }}
    >
      <div
        style={{
          fontFamily: fonts.displaySerif,
          fontSize,
          fontWeight: 700,
          lineHeight: lineHeight ?? (isArabic ? 1.3 : 1.1),
          color,
          letterSpacing: isArabic ? 0 : `${trackingEm.toFixed(4)}em`,
          wordSpacing: wordSpacingPx ? `${wordSpacingPx.toFixed(1)}px` : undefined,
          clipPath: `inset(0% 0% ${clipInsetBottom.toFixed(1)}% 0%)`,
          transform: `translate3d(0px, ${translateY.toFixed(2)}px, 0px)`,
          opacity: interpolate(reveal, [0, 0.22, 1], [0, 0.9, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      >
        {words.map((word, idx) => {
          const cleanWord = word.replace(/[.,،؛:!؟"'«»()\-—–]/g, "").toLowerCase();
          const isEmphasized =
            normalizedEmphasis.length > 0 &&
            (cleanWord === normalizedEmphasis ||
              cleanWord.indexOf(normalizedEmphasis) !== -1);

          return (
            <React.Fragment key={`${word}-${idx}`}>
              {idx > 0 ? " " : ""}
              <span
                style={
                  isEmphasized
                    ? {
                        color: emphasisColor,
                        borderBottom: `2px solid ${emphasisColor}`,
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
      </div>
    </div>
  );
};
