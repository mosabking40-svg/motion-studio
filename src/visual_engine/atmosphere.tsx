import React, { useState } from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  type DualCodingGlyphType,
  getDualCodingGlyphType,
  getExitChoreographyStyle,
} from "./choreography";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  containsArabicScript,
  getTypographicHierarchy,
  getViewportLayout,
  seededUnit,
} from "./tokens";
import type { TextDirection, ViewportMode } from "./types";

export type EmotionTone = "analytical" | "tension" | "stark_fact" | "story";

interface EmotionAtmosphereColors {
  primaryHex: string;
  glowRgba: string;
  edgeRgba: string;
}

export const EMOTION_TONE_PALETTE: Readonly<
  Record<EmotionTone, EmotionAtmosphereColors>
> = {
  analytical: {
    primaryHex: "#D4A44C",
    glowRgba: "rgba(212, 164, 76, ALPHA)",
    edgeRgba: "rgba(212, 164, 76, 0.14)",
  },
  tension: {
    primaryHex: "#C83228",
    glowRgba: "rgba(200, 50, 40, ALPHA)",
    edgeRgba: "rgba(200, 50, 40, 0.18)",
  },
  stark_fact: {
    primaryHex: "#C9A86A",
    glowRgba: "rgba(201, 168, 106, ALPHA)",
    edgeRgba: "rgba(201, 168, 106, 0.16)",
  },
  story: {
    primaryHex: "#E08E45",
    glowRgba: "rgba(224, 142, 69, ALPHA)",
    edgeRgba: "rgba(224, 142, 69, 0.16)",
  },
};

export const resolveEmotionAtmosphere = (
  tone: EmotionTone = "analytical",
): EmotionAtmosphereColors =>
  EMOTION_TONE_PALETTE[tone] ?? EMOTION_TONE_PALETTE.analytical;

export interface AtmosphereStageProps {
  emotionTone?: EmotionTone;
  isStoryMoment?: boolean;
  showLightLeak?: boolean;
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  seedKey?: string;
  enableMicroDrift?: boolean;
  children: React.ReactNode;
}

/**
 * Enhancements #71, #73, #78, #79, #80:
 * - #71 Anti-Habituation Micro-Drift (smooth 2-4px sinusoidal float so zero frames are static)
 * - #73 Affective Color Priming (shifts glow hue smoothly by emotionTone)
 * - #78 2.35:1 Anamorphic Letterbox (spring-animated cinema matte bars when isStoryMoment)
 * - #79 Ambient Breathing Radial Glow (~0.15Hz calm sinusoidal pulse)
 * - #80 Light Leak / Film Burn Overlay (frame-driven mixBlendMode: 'screen' sweep)
 */
export const AtmosphereStage: React.FC<AtmosphereStageProps> = ({
  emotionTone = "analytical",
  isStoryMoment = false,
  showLightLeak = false,
  viewportMode = "16:9",
  direction = "ltr",
  seedKey = "atmosphere-stage",
  enableMicroDrift = true,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  const colors = resolveEmotionAtmosphere(emotionTone);

  // #71: Anti-Habituation Micro-Drift (2.4px - 3.6px smooth float)
  const seedPhase = seededUnit(seedKey) * Math.PI * 2;
  const driftX = enableMicroDrift
    ? Math.sin(frame * 0.048 + seedPhase) * 3.1
    : 0;
  const driftY = enableMicroDrift
    ? Math.cos(frame * 0.037 + seedPhase * 1.37) * 2.5
    : 0;

  // #79: Ambient Breathing Radial Glow (~0.15Hz via Math.sin) + #73 Affective Color Priming
  const timeSec = frame / Math.max(1, fps);
  const breathCycle = (Math.sin(timeSec * 0.15 * Math.PI * 2) + 1) * 0.5;
  const glowAlpha = (0.11 + breathCycle * 0.11).toFixed(3);
  const glowStopPct = (52 + breathCycle * 14).toFixed(1);
  const glowColor = colors.glowRgba.replace("ALPHA", glowAlpha);

  // #78: 2.35:1 Anamorphic Letterbox bars (disabled on vertical Shorts to prevent black top/bottom voids!)
  const letterboxSpring = isStoryMoment && !layout.isVertical
    ? spring({
        frame,
        fps,
        config: SPRING_MOOD_CONFIGS.contemplative,
      })
    : 0;
  const targetBarHeight = layout.isVertical
    ? 0
    : Math.round((layout.height - layout.width / 2.35) / 2);
  const barHeight = Math.max(0, targetBarHeight * letterboxSpring);

  // #80: Frame-driven Light Leak / Film Burn Overlay
  const leakDuration = Math.max(24, Math.round(fps * 1.2));
  const leakProgress = showLightLeak
    ? interpolate(frame, [0, leakDuration], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;
  const leakIntensity = showLightLeak
    ? interpolate(leakProgress, [0, 0.22, 0.72, 1], [0.05, 0.62, 0.34, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;
  const leakShiftXPct = interpolate(leakProgress, [0, 1], [-18, 118], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      dir={direction}
      style={{
        overflow: "hidden",
        backgroundColor: DOSSIER_PALETTE.canvas,
      }}
    >
      {/* #71 Micro-drift container */}
      <AbsoluteFill
        style={{
          transform: `translate3d(${driftX.toFixed(2)}px, ${driftY.toFixed(2)}px, 0px)`,
        }}
      >
        {children}
      </AbsoluteFill>

      {/* #73 & #79 Affective color priming + ~0.15Hz breathing radial glow */}
      <AbsoluteFill
        style={{
          pointerEvents: "none",
          backgroundImage: [
            `radial-gradient(circle at 50% 42%, ${glowColor} 0%, transparent ${glowStopPct}%)`,
            `radial-gradient(ellipse at 50% 50%, transparent 58%, ${colors.edgeRgba} 100%)`,
          ].join(", "),
          zIndex: 72,
        }}
      />

      {/* #80 Warm Light Leak / Film Burn Overlay */}
      {showLightLeak && leakIntensity > 0.01 ? (
        <AbsoluteFill
          style={{
            pointerEvents: "none",
            mixBlendMode: "screen",
            opacity: Number(leakIntensity.toFixed(3)),
            backgroundImage: [
              `radial-gradient(circle at ${leakShiftXPct.toFixed(1)}% 26%, rgba(255, 194, 112, 0.68) 0%, rgba(224, 112, 54, 0.32) 28%, transparent 56%)`,
              `radial-gradient(circle at ${(100 - leakShiftXPct * 0.6).toFixed(1)}% 78%, rgba(200, 50, 40, 0.42) 0%, transparent 48%)`,
            ].join(", "),
            zIndex: 78,
          }}
        />
      ) : null}

      {/* #78 2.35:1 Anamorphic Letterbox Bars */}
      {barHeight > 0.5 ? (
        <>
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: Number(barHeight.toFixed(1)),
              backgroundColor: "#040302",
              borderBottom: `1px solid ${colors.edgeRgba}`,
              pointerEvents: "none",
              zIndex: 88,
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              height: Number(barHeight.toFixed(1)),
              backgroundColor: "#040302",
              borderTop: `1px solid ${colors.edgeRgba}`,
              pointerEvents: "none",
              zIndex: 88,
            }}
          />
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export interface FullBleedBreatherSceneProps {
  quote: string;
  attribution?: string;
  chapterLabel?: string;
  mediaUrl?: string;
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  emotionTone?: EmotionTone;
  durationInFrames?: number;
  focalPoint?: { x: number; y: number };
}

/**
 * Enhancement #72 — Full-Bleed Atmospheric Breather Scene:
 * Chapter-end breather with zero cards/grids, warm dim film-LUT media or deep
 * radial texture, and a single calm centered quote.
 */
export const FullBleedBreatherScene: React.FC<FullBleedBreatherSceneProps> = ({
  quote,
  attribution,
  chapterLabel,
  mediaUrl,
  viewportMode = "16:9",
  direction = "ltr",
  emotionTone = "story",
  durationInFrames = 120,
  focalPoint,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const [imgFailed, setImgFailed] = useState(false);
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const colors = resolveEmotionAtmosphere(emotionTone);
  const isRtl = direction === "rtl";
  const isArabic = isRtl || containsArabicScript(quote);

  const reveal = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.contemplative,
  });
  const exitStyle = getExitChoreographyStyle(frame, durationInFrames);

  const kenBurnsScale = interpolate(
    frame,
    [0, Math.max(30, durationInFrames)],
    [1.0, 1.055],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    },
  );

  const fontSize = layout.isVertical ? 48 : 54;

  return (
    <AbsoluteFill
      dir={direction}
      style={{
        backgroundColor: DOSSIER_PALETTE.canvas,
        overflow: "hidden",
        ...exitStyle,
      }}
    >
      {mediaUrl && !imgFailed ? (
        <Img
          src={mediaUrl}
          alt={quote}
          maxRetries={0}
          onError={() => setImgFailed(true)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition:
              focalPoint &&
              typeof focalPoint.x === "number" &&
              Number.isFinite(focalPoint.x) &&
              typeof focalPoint.y === "number" &&
              Number.isFinite(focalPoint.y)
                ? `${Math.min(90, Math.max(10, Math.round(focalPoint.x)))}% ${Math.min(90, Math.max(10, Math.round(focalPoint.y)))}%`
                : "50% 24%",
            filter: "brightness(0.42) contrast(1.08) saturate(0.76) sepia(0.16)",
            transform: `scale(${kenBurnsScale.toFixed(4)})`,
          }}
        />
      ) : null}

      <AbsoluteFill
        style={{
          backgroundImage: [
            `radial-gradient(circle at 50% 46%, ${colors.glowRgba.replace("ALPHA", "0.20")} 0%, rgba(11, 9, 7, 0.88) 72%)`,
            "linear-gradient(180deg, rgba(11,9,7,0.72) 0%, rgba(11,9,7,0.34) 50%, rgba(11,9,7,0.88) 100%)",
          ].join(", "),
        }}
      />

      <AbsoluteFill
        style={{
          paddingLeft: layout.safeZone.left,
          paddingRight: layout.safeZone.right,
          paddingTop: layout.safeZone.top,
          paddingBottom: layout.safeZone.bottom,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 24,
          opacity: reveal,
          transform: `translate3d(0px, ${((1 - reveal) * 18).toFixed(2)}px, 0px)`,
        }}
      >
        {chapterLabel ? (
          <div
            style={{
              fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
              fontSize: isArabic ? 18 : 14,
              fontWeight: 700,
              letterSpacing: isArabic ? 0 : "0.18em",
              color: colors.primaryHex,
            }}
          >
            {chapterLabel}
          </div>
        ) : null}

        <div
          style={{
            maxWidth: layout.isVertical ? 840 : 1240,
            textAlign: "center",
            fontFamily: fonts.displaySerif,
            fontSize,
            fontWeight: 600,
            lineHeight: isArabic ? 1.48 : 1.24,
            letterSpacing: isArabic ? 0 : "-0.01em",
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {quote}
        </div>

        <div
          style={{
            width: Math.round(reveal * 160),
            height: 2,
            backgroundColor: colors.primaryHex,
            opacity: 0.72,
          }}
        />

        {attribution ? (
          <div
            style={{
              fontFamily: fonts.bodySans,
              fontSize: layout.isVertical ? 22 : 20,
              color: DOSSIER_PALETTE.mutedInk,
              textAlign: "center",
            }}
          >
            {attribution}
          </div>
        ) : null}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export interface ChapterResetCardProps {
  chapterIndex: number | string;
  title: string;
  subtitle?: string;
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  accentColor?: string;
  durationInFrames?: number;
}

/**
 * Enhancement #76 — Crisp 2.5s (75 frames @ 30fps) Chapter Divider Reset Card:
 * Features an expanding gold hairline rule, chapter index, and title.
 */
export const ChapterResetCard: React.FC<ChapterResetCardProps> = ({
  chapterIndex,
  title,
  subtitle,
  viewportMode = "16:9",
  direction = "ltr",
  accentColor = DOSSIER_PALETTE.editorialGold,
  durationInFrames = 75,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const isArabic = isRtl || containsArabicScript(title);

  const enter = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const ruleGrow = interpolate(frame, [2, 26], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const exitStyle = getExitChoreographyStyle(frame, durationInFrames);

  const indexStr =
    typeof chapterIndex === "number"
      ? String(chapterIndex).padStart(2, "0")
      : String(chapterIndex || "01");

  return (
    <AbsoluteFill
      dir={direction}
      style={{
        backgroundColor: DOSSIER_PALETTE.canvas,
        backgroundImage: `radial-gradient(circle at 50% 45%, rgba(212, 164, 76, 0.14) 0%, rgba(11, 9, 7, 0.96) 68%)`,
        paddingLeft: layout.safeZone.left,
        paddingRight: layout.safeZone.right,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 22,
        ...exitStyle,
      }}
    >
      <div
        style={{
          fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabic ? 20 : 15,
          fontWeight: 700,
          letterSpacing: isArabic ? 0 : "0.22em",
          color: accentColor,
          opacity: enter,
        }}
      >
        {isRtl ? `الفصل ${indexStr}` : `CHAPTER ${indexStr}`}
      </div>

      <div
        style={{
          width: `${Math.round(ruleGrow * (layout.isVertical ? 54 : 38))}%`,
          height: 2,
          backgroundColor: accentColor,
          opacity: 0.9,
        }}
      />

      <div
        style={{
          maxWidth: layout.isVertical ? 880 : 1280,
          textAlign: "center",
          fontFamily: fonts.displaySerif,
          fontSize: layout.isVertical ? 60 : 70,
          fontWeight: 700,
          lineHeight: isArabic ? 1.32 : 1.12,
          letterSpacing: isArabic ? 0 : "-0.015em",
          color: DOSSIER_PALETTE.warmIvory,
          opacity: enter,
          transform: `translate3d(0px, ${((1 - enter) * 24).toFixed(2)}px, 0px)`,
        }}
      >
        {title}
      </div>

      {subtitle ? (
        <div
          style={{
            maxWidth: layout.isVertical ? 760 : 980,
            textAlign: "center",
            fontFamily: fonts.bodySans,
            fontSize: layout.isVertical ? 26 : 24,
            color: DOSSIER_PALETTE.mutedInk,
            opacity: interpolate(enter, [0.3, 1], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
          }}
        >
          {subtitle}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

export interface SplitPanelItem {
  label: string;
  title: string;
  detail?: string;
  accentColor?: string;
}

export interface DynamicSplitScreenProps {
  panels: readonly SplitPanelItem[];
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  stageTimingsFrames?: readonly [number, number];
  durationInFrames?: number;
}

/**
 * Enhancement #77 — Dynamic Morphing Split Screen:
 * Smoothly interpolates split ratio (50/50 -> 60/40 -> 33/33/33) via Remotion
 * interpolate() as new evidence enters. Supports 16:9 LTR/RTL and 9:16 vertical.
 */
export const DynamicSplitScreen: React.FC<DynamicSplitScreenProps> = ({
  panels,
  viewportMode = "16:9",
  direction = "ltr",
  stageTimingsFrames = [24, 58],
  durationInFrames = 150,
}) => {
  const frame = useCurrentFrame();
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";

  const activePanels = panels.slice(0, 3);
  const hasThird = activePanels.length >= 3;
  const [t1, t2] = stageTimingsFrames;
  const phase1End = Math.max(8, t1);
  const phase2Start = Math.max(phase1End + 4, t2);
  const phase2End = phase2Start + 18;

  const p0Share = interpolate(
    frame,
    [0, phase1End, phase1End + 14, phase2Start, phase2End],
    hasThird ? [50, 50, 60, 60, 33.33] : [50, 50, 60, 60, 60],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const p1Share = interpolate(
    frame,
    [0, phase1End, phase1End + 14, phase2Start, phase2End],
    hasThird ? [50, 50, 40, 40, 33.33] : [50, 50, 40, 40, 40],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const p2Share = hasThird
    ? interpolate(
        frame,
        [0, phase2Start, phase2End],
        [0, 0, 33.34],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
      )
    : 0;

  const shares = [p0Share, p1Share, p2Share];
  const exitStyle = getExitChoreographyStyle(frame, durationInFrames);

  return (
    <AbsoluteFill
      dir={direction}
      style={{
        backgroundColor: DOSSIER_PALETTE.canvas,
        paddingLeft: layout.safeZone.left,
        paddingRight: layout.safeZone.right,
        paddingTop: layout.safeZone.top,
        paddingBottom: layout.safeZone.bottom,
        display: "flex",
        flexDirection: layout.isVertical
          ? "column"
          : isRtl
            ? "row-reverse"
            : "row",
        gap: 18,
        boxSizing: "border-box",
        ...exitStyle,
      }}
    >
      {activePanels.map((panel, idx) => {
        const sharePct = shares[idx] ?? 0;
        if (sharePct < 0.5) {
          return null;
        }
        const panelAccent =
          panel.accentColor ||
          (idx === 1
            ? DOSSIER_PALETTE.investigationRed
            : DOSSIER_PALETTE.editorialGold);
        const isArabic = isRtl || containsArabicScript(panel.title);
        const opacity = interpolate(sharePct, [0.5, 16], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        return (
          <div
            key={`split-panel-${idx}`}
            style={{
              flexBasis: `${sharePct.toFixed(2)}%`,
              flexGrow: 0,
              flexShrink: 0,
              height: layout.isVertical ? undefined : "100%",
              width: layout.isVertical ? "100%" : undefined,
              backgroundColor: DOSSIER_PALETTE.elevatedSurface,
              border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
              borderTop: `3px solid ${panelAccent}`,
              padding: layout.isVertical ? 24 : 32,
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              overflow: "hidden",
              opacity,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div
                style={{
                  fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: isArabic ? 0 : "0.14em",
                  color: panelAccent,
                }}
              >
                {panel.label}
              </div>

              <div
                style={{
                  fontFamily: fonts.displaySerif,
                  fontSize: layout.isVertical ? 34 : 38,
                  fontWeight: 700,
                  lineHeight: isArabic ? 1.32 : 1.15,
                  color: DOSSIER_PALETTE.warmIvory,
                }}
              >
                {panel.title}
              </div>

              {panel.detail ? (
                <div
                  style={{
                    fontFamily: fonts.bodySans,
                    fontSize: layout.isVertical ? 22 : 20,
                    lineHeight: isArabic ? 1.54 : 1.44,
                    color: DOSSIER_PALETTE.mutedInk,
                  }}
                >
                  {panel.detail}
                </div>
              ) : null}
            </div>

            <div
              dir="ltr"
              style={{
                fontFamily: fonts.dataMono,
                fontSize: 12,
                color: DOSSIER_PALETTE.mutedInk,
                opacity: 0.78,
              }}
            >
              {`${Math.round(sharePct)}%`}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

export interface DualCodingGlyphProps {
  type: DualCodingGlyphType;
  color?: string;
  size?: number;
}

/**
 * Crisp inline SVG symbolic icons for Dual Coding Theory (#22).
 */
export const DualCodingGlyph: React.FC<DualCodingGlyphProps> = ({
  type,
  color = DOSSIER_PALETTE.editorialGold,
  size = 24,
}) => {
  const strokeProps = {
    fill: "none",
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      {type === "brain" ? (
        <>
          <path
            d="M9.5 4.5a3.5 3.5 0 0 0-3.5 3.5c-1.5.6-2.5 2-2.5 3.7 0 1.4.8 2.7 2 3.3V17a2.5 2.5 0 0 0 2.5 2.5h2V4.5h-.5Z"
            {...strokeProps}
          />
          <path
            d="M14.5 4.5a3.5 3.5 0 0 1 3.5 3.5c1.5.6 2.5 2 2.5 3.7 0 1.4-.8 2.7-2 3.3V17a2.5 2.5 0 0 1-2.5 2.5h-2V4.5h.5Z"
            {...strokeProps}
          />
        </>
      ) : type === "clock" ? (
        <>
          <circle cx={12} cy={12} r={9} {...strokeProps} />
          <polyline points="12 7 12 12 15.5 14" {...strokeProps} />
        </>
      ) : type === "money" ? (
        <>
          <line x1={12} y1={3} x2={12} y2={21} {...strokeProps} />
          <path
            d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.7 4.5 3.3 4.5 1.6 4.5 3.4-2 3.3-4.5 3.3-4.5-1.3-4.5-3"
            {...strokeProps}
          />
        </>
      ) : type === "warning" ? (
        <>
          <polygon points="12 3 22 20 2 20" {...strokeProps} />
          <line x1={12} y1={9.5} x2={12} y2={14.5} {...strokeProps} />
          <circle cx={12} cy={17.5} r={0.8} fill={color} />
        </>
      ) : type === "crowd" ? (
        <>
          <circle cx={9} cy={8} r={3} {...strokeProps} />
          <circle cx={16.5} cy={9.5} r={2.3} {...strokeProps} />
          <path d="M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5" {...strokeProps} />
          <path d="M15.5 19.5c.3-2 1.8-3.5 4.2-3.5" {...strokeProps} />
        </>
      ) : type === "chart" ? (
        <>
          <polyline points="3 18 9 12 13.5 15.5 21 7" {...strokeProps} />
          <polyline points="16 7 21 7 21 12" {...strokeProps} />
        </>
      ) : type === "shield" ? (
        <path
          d="M12 3 4.5 6.2v5.6c0 4.6 3.2 8.2 7.5 9.2 4.3-1 7.5-4.6 7.5-9.2V6.2L12 3Z"
          {...strokeProps}
        />
      ) : type === "target" ? (
        <>
          <circle cx={12} cy={12} r={9} {...strokeProps} />
          <circle cx={12} cy={12} r={4.5} {...strokeProps} />
          <circle cx={12} cy={12} r={1.2} fill={color} />
        </>
      ) : (
        <>
          <path
            d="M6 3h8l4 4v14H6V3Z"
            {...strokeProps}
          />
          <line x1={9} y1={11} x2={15} y2={11} {...strokeProps} />
          <line x1={9} y1={15} x2={15} y2={15} {...strokeProps} />
        </>
      )}
    </svg>
  );
};

export interface DualCodingBadgeProps {
  text: string;
  glyphType?: DualCodingGlyphType;
  direction?: TextDirection;
  accentColor?: string;
  delayFrames?: number;
  style?: React.CSSProperties;
}

/**
 * Enhancement #22 — Dual Coding Visual Badge:
 * Pairs concise text with its deterministic inline SVG symbol.
 */
export const DualCodingBadge: React.FC<DualCodingBadgeProps> = ({
  text,
  glyphType,
  direction = "ltr",
  accentColor = DOSSIER_PALETTE.editorialGold,
  delayFrames = 6,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isArabic = direction === "rtl" || containsArabicScript(text);
  const resolvedGlyph = glyphType ?? getDualCodingGlyphType(text);

  const reveal = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });

  return (
    <div
      dir={direction}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 14px",
        backgroundColor: "rgba(21, 17, 14, 0.92)",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
        opacity: reveal,
        transform: `translate3d(0px, ${((1 - reveal) * 12).toFixed(2)}px, 0px)`,
        ...style,
      }}
    >
      <DualCodingGlyph type={resolvedGlyph} color={accentColor} size={20} />
      <span
        style={{
          fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
          fontSize: isArabic ? 17 : 13,
          fontWeight: 700,
          letterSpacing: isArabic ? 0 : "0.08em",
          color: DOSSIER_PALETTE.warmIvory,
        }}
      >
        {text}
      </span>
    </div>
  );
};

export interface SpatialContiguityCalloutProps {
  label: string;
  detail?: string;
  anchorX?: number;
  anchorY?: number;
  direction?: TextDirection;
  side?: "left" | "right" | "top" | "bottom";
  accentColor?: string;
  delayFrames?: number;
}

/**
 * Enhancement #23 — Spatial Contiguity Principle:
 * Pins explanatory callouts directly adjacent to the visual anchor they describe
 * with a short leader pin and Dual Coding icon.
 */
export const SpatialContiguityCallout: React.FC<
  SpatialContiguityCalloutProps
> = ({
  label,
  detail,
  anchorX,
  anchorY,
  direction = "ltr",
  side,
  accentColor = DOSSIER_PALETTE.editorialGold,
  delayFrames = 14,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";
  const isArabic = isRtl || containsArabicScript(label);
  const resolvedSide = side ?? (isRtl ? "left" : "right");

  const pop = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: SPRING_MOOD_CONFIGS.impact,
  });

  const glyphType = getDualCodingGlyphType(`${label} ${detail ?? ""}`);

  const posStyle: React.CSSProperties =
    anchorX !== undefined && anchorY !== undefined
      ? {
          position: "absolute",
          left: anchorX,
          top: anchorY,
        }
      : {
          position: "absolute",
          top: 96,
          right: resolvedSide === "right" ? 116 : undefined,
          left: resolvedSide === "left" ? 116 : undefined,
        };

  return (
    <div
      dir={direction}
      style={{
        ...posStyle,
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 16px",
        backgroundColor: "rgba(15, 12, 9, 0.94)",
        border: `1px solid ${accentColor}`,
        boxShadow: "0px 10px 24px rgba(0,0,0,0.68)",
        opacity: pop,
        transform: `scale(${(0.92 + pop * 0.08).toFixed(4)})`,
        pointerEvents: "none",
        zIndex: 68,
        maxWidth: 420,
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          backgroundColor: accentColor,
          flexShrink: 0,
        }}
      />
      <DualCodingGlyph type={glyphType} color={accentColor} size={18} />
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span
          style={{
            fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
            fontSize: isArabic ? 17 : 13,
            fontWeight: 700,
            letterSpacing: isArabic ? 0 : "0.08em",
            color: DOSSIER_PALETTE.warmIvory,
          }}
        >
          {label}
        </span>
        {detail ? (
          <span
            style={{
              fontFamily: fonts.bodySans,
              fontSize: 14,
              color: DOSSIER_PALETTE.mutedInk,
            }}
          >
            {detail}
          </span>
        ) : null}
      </div>
    </div>
  );
};

export interface EditorialLowerThirdProps {
  phrase?: string;
  label?: string;
  triggerFrame?: number;
  visibleFrames?: number;
  direction?: TextDirection;
  viewportMode?: ViewportMode;
  accentColor?: string;
  enabled?: boolean;
}

/**
 * Enhancement #26 — Anti-Split-Attention Editorial Lower-Third:
 * Replaces cluttered permanent transcript boxes in 16:9 with a brief lower-third
 * surfacing only the active pivotal key phrase around `triggerFrame`.
 */
export const EditorialLowerThird: React.FC<EditorialLowerThirdProps> = ({
  phrase,
  label,
  triggerFrame = 12,
  visibleFrames = 56,
  direction = "ltr",
  viewportMode = "16:9",
  accentColor = DOSSIER_PALETTE.editorialGold,
  enabled = true,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const isRtl = direction === "rtl";

  if (!enabled || !phrase || !phrase.trim()) {
    return null;
  }

  const cleanPhrase = phrase.trim();
  const isArabic = isRtl || containsArabicScript(cleanPhrase);
  const start = Math.max(0, Math.round(triggerFrame));
  const hold = Math.max(24, Math.round(visibleFrames));
  const end = start + hold;

  if (frame < start || frame > end) {
    return null;
  }

  const enter = spring({
    frame: frame - start,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const fadeOut = interpolate(frame, [end - 8, end], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = Math.min(enter, fadeOut);
  const slideX = (1 - enter) * (isRtl ? 28 : -28);

  return (
    <div
      dir={direction}
      style={{
        position: "absolute",
        bottom: layout.isVertical ? layout.safeZone.bottom + 16 : 44,
        left: isRtl ? undefined : layout.safeZone.left,
        right: isRtl ? layout.safeZone.right : undefined,
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 18px",
        backgroundColor: "rgba(11, 9, 7, 0.88)",
        border: `1px solid ${DOSSIER_PALETTE.editorialGoldHairline}`,
        borderLeft: isRtl ? undefined : `3px solid ${accentColor}`,
        borderRight: isRtl ? `3px solid ${accentColor}` : undefined,
        opacity: Number(opacity.toFixed(3)),
        transform: `translate3d(${slideX.toFixed(2)}px, 0px, 0px)`,
        pointerEvents: "none",
        zIndex: 74,
        maxWidth: layout.isVertical ? 760 : 680,
      }}
    >
      {label ? (
        <span
          style={{
            fontFamily: isArabic ? fonts.bodySans : fonts.dataMono,
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: isArabic ? 0 : "0.14em",
            color: accentColor,
            textTransform: "uppercase",
          }}
        >
          {label}
        </span>
      ) : null}
      <span
        style={{
          fontFamily: fonts.displaySerif,
          fontSize: layout.isVertical ? 24 : 22,
          fontWeight: 700,
          color: DOSSIER_PALETTE.warmIvory,
        }}
      >
        {cleanPhrase}
      </span>
    </div>
  );
};
