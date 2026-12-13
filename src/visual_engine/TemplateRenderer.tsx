import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  AtmosphereStage,
  type EmotionTone,
  SpatialContiguityCallout,
} from "./atmosphere";
import { getExitChoreographyStyle, getMicroStaggerFrames } from "./choreography";
import {
  CameraRig25D,
  ParallaxStage,
  SceneTransitionShell,
} from "./motionPrimitives";
import { ALL_ARCHETYPE_MAP, TEMPLATE_BY_ID, TEMPLATE_REGISTRY } from "./registry";
import { FilmTextureOverlay } from "./tactilePrimitives";
import {
  DOSSIER_PALETTE,
  SPRING_MOOD_CONFIGS,
  getChannelVisualTokens,
  getTypographicHierarchy,
  getViewportLayout,
} from "./tokens";
import type {
  ChannelVisualDNA,
  TextDirection,
  ViewportMode,
  VisualScenePayload,
} from "./types";

export interface TemplateRendererProps {
  templateId: string;
  payload: VisualScenePayload;
  viewportMode?: ViewportMode;
  direction?: TextDirection;
  dna?: ChannelVisualDNA;
  durationInFrames?: number;
  showGoalGradientBar?: boolean;
  chapterIndex?: number;
  totalChapters?: number;
  showFilmTexture?: boolean;
  accentColorOverride?: string;
  triggerFrame?: number;
  emotionTone?: EmotionTone;
  isStoryMoment?: boolean;
  showLightLeak?: boolean;
  editorialCallout?: string;
  embeddedInAtmosphere?: boolean;
}

const GoalGradientProgressStrip: React.FC<{
  chapterIndex: number;
  totalChapters: number;
  viewportMode: ViewportMode;
  direction: TextDirection;
  accentColor: string;
}> = ({
  chapterIndex,
  totalChapters,
  viewportMode,
  direction,
  accentColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const layout = getViewportLayout(viewportMode, direction);
  // Hide 16:9-inherited progress micro-bar in 9:16 mobile view
  if (layout.isVertical) {
    return null;
  }
  const fonts = getTypographicHierarchy(direction);

  const safeTotal = Math.max(1, totalChapters);
  const safeIndex = Math.max(0, Math.min(safeTotal - 1, chapterIndex));
  const targetRatio = (safeIndex + 1) / safeTotal;

  const progressAnim = spring({
    frame,
    fps,
    config: SPRING_MOOD_CONFIGS.editorial,
  });
  const fillPct = interpolate(progressAnim, [0, 1], [safeIndex / safeTotal, targetRatio], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const topOffset = layout.isVertical ? 64 : 16;

  return (
    <div
      dir={direction}
      style={{
        position: "absolute",
        top: topOffset,
        left: layout.safeZone.left,
        right: layout.safeZone.right,
        display: "flex",
        alignItems: "center",
        gap: 12,
        pointerEvents: "none",
        zIndex: 75,
      }}
    >
      <div
        style={{
          flex: 1,
          height: 3.5,
          backgroundColor: "rgba(244, 239, 230, 0.14)",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: direction === "rtl" ? undefined : 0,
            right: direction === "rtl" ? 0 : undefined,
            width: `${(fillPct * 100).toFixed(2)}%`,
            backgroundColor: accentColor,
          }}
        />
      </div>
      <span
        dir="ltr"
        style={{
          fontFamily: fonts.dataMono,
          fontSize: 12,
          fontWeight: 700,
          color: accentColor,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {String(safeIndex + 1).padStart(2, "0")}/
        {String(safeTotal).padStart(2, "0")}
      </span>
    </div>
  );
};

const UnifiedBackdropLayer: React.FC<{
  width: number;
  height: number;
  accentColor: string;
  ambientPrimary: string;
  ambientSecondary: string;
}> = ({ width, height, accentColor, ambientPrimary, ambientSecondary }) => {
  const cols = [0.16, 0.34, 0.5, 0.66, 0.84];
  const rows = [0.2, 0.4, 0.6, 0.8];

  return (
    <AbsoluteFill
      style={{
        backgroundColor: DOSSIER_PALETTE.canvas,
        backgroundImage: [
          `radial-gradient(circle at 26% 22%, ${ambientPrimary} 0%, transparent 56%)`,
          `radial-gradient(circle at 76% 74%, ${ambientSecondary} 0%, transparent 60%)`,
          "radial-gradient(ellipse at 50% 50%, rgba(25,20,16,0.28) 0%, rgba(11,9,7,0.92) 86%)",
        ].join(", "),
      }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: "absolute", inset: 0 }}
      >
        {cols.map((c) => (
          <line
            key={`ucol-${c}`}
            x1={Math.round(width * c)}
            y1={0}
            x2={Math.round(width * c)}
            y2={height}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
        {rows.map((r) => (
          <line
            key={`urow-${r}`}
            x1={0}
            y1={Math.round(height * r)}
            x2={width}
            y2={Math.round(height * r)}
            stroke={DOSSIER_PALETTE.deskGrid}
            strokeWidth={1}
          />
        ))}
        <circle
          cx={Math.round(width * 0.82)}
          cy={Math.round(height * 0.2)}
          r={Math.round(Math.min(width, height) * 0.22)}
          fill="none"
          stroke={accentColor}
          strokeWidth={1}
          opacity={0.12}
        />
      </svg>
    </AbsoluteFill>
  );
};

/**
 * Unified Pure-Visual Remotion Template Renderer (T001-T200).
 * Supports both 16:9 LTR and 9:16 RTL, resolves any templateId cleanly with safe fallback to T001.
 */
export const TemplateRenderer: React.FC<TemplateRendererProps> = ({
  templateId,
  payload,
  viewportMode = "16:9",
  direction = "ltr",
  dna = "deep_psychology",
  durationInFrames = 150,
  showGoalGradientBar = false,
  chapterIndex = 0,
  totalChapters = 1,
  showFilmTexture = true,
  accentColorOverride,
  triggerFrame,
  emotionTone,
  isStoryMoment,
  showLightLeak,
  editorialCallout,
  embeddedInAtmosphere = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const normalizedId = String(templateId || "").trim().toUpperCase();
  const template =
    TEMPLATE_BY_ID[normalizedId] ??
    TEMPLATE_BY_ID.T001 ??
    TEMPLATE_REGISTRY[0];

  const ArchetypeComponent = ALL_ARCHETYPE_MAP[template.archetypeId];
  const isInternalCodeToken = (raw?: string): boolean => {
    const clean = String(raw || "").trim();
    if (!clean) return false;
    if (/^(?:ch|chapter)\d+[_-]?sc\d+(?:[_-]?p\d+)?$/i.test(clean)) return true;
    const upper = clean.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (
      upper === template.archetypeId.toUpperCase() ||
      upper === template.id.toUpperCase() ||
      upper === template.name.toUpperCase().replace(/[^A-Z0-9]/g, "")
    ) {
      return true;
    }
    return [
      "ACADEMICAUTHORITYDOSSIER",
      "BOOKREFERENCESTAGE",
      "MYTHREALITYSPLITWIPE",
      "MYTHVSREALITYSPLITWIPE",
      "ODOMETERSHOCKSTAT",
      "HORIZONTALTIMELINESWEEP",
      "CHECKLISTEVIDENCESHEET",
    ].includes(upper);
  };
  const sanitizedPayload: VisualScenePayload = {
    ...payload,
    caseNumber: isInternalCodeToken(payload.caseNumber) ? "" : payload.caseNumber,
    eyebrow: isInternalCodeToken(payload.eyebrow) ? "" : payload.eyebrow,
  };
  const cleanEditorialCallout =
    editorialCallout && editorialCallout.trim() && !isInternalCodeToken(editorialCallout)
      ? editorialCallout.trim()
      : undefined;
  const layout = getViewportLayout(viewportMode, direction);
  const fonts = getTypographicHierarchy(direction);
  const tokens = getChannelVisualTokens(dna, template.accentRole);
  const resolvedAccent = accentColorOverride?.trim() || tokens.accent;
  const seedKey = `${template.id}-${payload.seed?.trim() || payload.headline?.trim() || "scene"}`;
  const stagger = getMicroStaggerFrames(fps);
  const resolvedCalloutDelay = triggerFrame ?? stagger.annotation;
  const shouldWrapAtmosphere =
    !embeddedInAtmosphere &&
    (emotionTone !== undefined ||
      isStoryMoment !== undefined ||
      showLightLeak !== undefined);
  const exitStyle = embeddedInAtmosphere
    ? undefined
    : getExitChoreographyStyle(frame, durationInFrames);

  const stageContent = (
    <AbsoluteFill
      dir={direction}
      style={{
        backgroundColor: tokens.canvas,
        color: tokens.ivory,
        fontFamily: fonts.bodySans,
        overflow: "hidden",
        ...exitStyle,
      }}
    >
      <SceneTransitionShell
        styleType={template.defaultTransition}
        direction={direction}
        mood={template.defaultSpring}
        accentColor={resolvedAccent}
      >
        <CameraRig25D
          camera={template.defaultCamera}
          durationInFrames={durationInFrames}
          seedKey={seedKey}
          direction={direction}
        >
          <ParallaxStage
            depths={template.defaultCamera.parallaxDepths}
            durationInFrames={durationInFrames}
            direction={direction}
            backgroundLayer={
              <UnifiedBackdropLayer
                width={layout.width}
                height={layout.height}
                accentColor={resolvedAccent}
                ambientPrimary={tokens.ambientGlowPrimary}
                ambientSecondary={tokens.ambientGlowSecondary}
              />
            }
            foregroundLayer={
              <AbsoluteFill style={{ pointerEvents: "none" }}>
                <div
                  style={{
                    position: "absolute",
                    top: layout.safeZone.top - 22,
                    left: layout.safeZone.left - 18,
                    width: 16,
                    height: 16,
                    borderTop: `1.5px solid ${resolvedAccent}`,
                    borderLeft: `1.5px solid ${resolvedAccent}`,
                    opacity: 0.42,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    bottom: layout.safeZone.bottom - 22,
                    right: layout.safeZone.right - 18,
                    width: 16,
                    height: 16,
                    borderBottom: `1.5px solid ${resolvedAccent}`,
                    borderRight: `1.5px solid ${resolvedAccent}`,
                    opacity: 0.42,
                  }}
                />
              </AbsoluteFill>
            }
          >
            {showGoalGradientBar ? (
              <GoalGradientProgressStrip
                chapterIndex={chapterIndex}
                totalChapters={totalChapters}
                viewportMode={viewportMode}
                direction={direction}
                accentColor={resolvedAccent}
              />
            ) : null}

            <ArchetypeComponent
              template={template}
              payload={sanitizedPayload}
              viewportMode={viewportMode}
              direction={direction}
              channelDna={dna}
              accentColorOverride={accentColorOverride}
              durationInFrames={durationInFrames}
              embeddedInRenderer
            />

            {cleanEditorialCallout ? (
              <SpatialContiguityCallout
                label={cleanEditorialCallout}
                direction={direction}
                accentColor={resolvedAccent}
                delayFrames={resolvedCalloutDelay}
              />
            ) : null}
          </ParallaxStage>
        </CameraRig25D>

        {showFilmTexture ? (
          <FilmTextureOverlay seedKey={seedKey} showHalftone showDust />
        ) : null}
      </SceneTransitionShell>
    </AbsoluteFill>
  );

  if (shouldWrapAtmosphere) {
    return (
      <AtmosphereStage
        emotionTone={emotionTone}
        isStoryMoment={isStoryMoment}
        showLightLeak={showLightLeak}
        viewportMode={viewportMode}
        direction={direction}
        seedKey={seedKey}
      >
        {stageContent}
      </AtmosphereStage>
    );
  }

  return stageContent;
};
