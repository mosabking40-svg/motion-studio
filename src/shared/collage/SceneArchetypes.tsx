import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { getStopMotionStep } from "../../config/brand";
import { AtmosphereStage, FullBleedBreatherScene } from "../../visual_engine/atmosphere";
import {
  getExitChoreographyStyle,
  getMicroStaggerFrames,
  resolveKeywordTriggerFrame,
  type WordTimestamp,
} from "../../visual_engine/choreography";
import { TemplateRenderer } from "../../visual_engine/TemplateRenderer";
import { isValidTemplateId } from "../../visual_engine/registry";
import type { ViewportMode } from "../../visual_engine/types";
import { ATHAR_LOCKS, ATHAR_PALETTE } from "../../visual_engine/theme";
import {
  filterDuplicateListItems,
  stripArabicVowelHarakat,
  tokenizeBidiStatSegments,
} from "../../visual_engine/tokens";
import {
  VERTICAL_SAFE_ZONES_9X16,
  buildTrackAVisualPayload,
  enrichTrackAVisualScenes,
  validateTrackAListCount,
} from "../../visual_engine/verticalRtlAdapter";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
  toConciseCardHeadline,
  useCaptionLayer,
} from "./ArabicKineticText";
import {
  ComparisonScene,
  PauseDossierScene,
  PeakQuoteScene,
  StatTimelineScene,
} from "./BehavioralSceneTemplates";
import {
  AnimatedDataVisualBeat,
  DocumentHighlighterBeat,
  FullBleedKineticTextBeat,
  SplitContrastBeat,
} from "./AtharVarietyBeats";
import { EditorialBackdrop, TornParchmentLayer } from "./EditorialBackdrop";
import { KineticAccent } from "./KineticAccent";
import { PaperCutout } from "./PaperCutout";
import type { CutoutAnnotationConfig } from "./PaperCutout";
import { ParallaxStage } from "./ParallaxStage";
import { BrushStrokeHighlight, InkUnderline } from "./RedInkMarks";
import { resolvePublicStaticFile } from "./SafeImg";
import { SafeZoneBox } from "./SafeZoneBox";
import { useMicroPulse } from "./timingUtils";
import { useTheme } from "./ThemeContext";
import {
  AuthorQuoteScene,
  BookCardScene,
  HookCardScene,
  RealWorldCardScene,
  SignatureOutroScene,
  TwistCardScene,
} from "./BookDocumentaryScenes";
import type { SceneAssetSpec, VideoSceneSpec, WordTiming } from "./types";

export { EditorialBackdrop, TornParchmentLayer };

export interface SceneTemplateProps {
  slug: string;
  scene: VideoSceneSpec;
  sceneIndex: number;
  sceneStartFrame: number;
  sceneDurationFrames: number;
  sceneWords: WordTiming[];
  driftX?: number;
  driftY?: number;
  resolvedAssets: {
    heroCutout?: string;
    backdrop?: string;
    secondaryCutout?: string;
    heroMotif?: string;
    heroBottomFeather?: boolean;
    bookCoverPath?: string;
  };
}

const ARCHITECTURAL_MOTIF_RE =
  /\b(column|columns|pillar|pillars|bust|statue|marble|temple|arch|monument|pedestal)\b/i;

export const resolveSceneAssetPaths = (
  slug: string,
  scene: VideoSceneSpec,
  episodeBookCoverPath?: string,
): SceneTemplateProps["resolvedAssets"] => {
  const assets: SceneAssetSpec[] = scene.assets ?? [];
  const heroCutoutAsset =
    assets.find((a) => a.type === "cutout") ??
    (scene.assetType !== "backdrop" && scene.visualPrompt
      ? {
          id: `${scene.id}-hero`,
          prompt: scene.visualPrompt,
          type: "cutout" as const,
          filename: `${scene.id}-hero.png`,
        }
      : undefined);

  const backdropAsset =
    assets.find((a) => a.type === "backdrop") ??
    (scene.assetType === "backdrop" && scene.visualPrompt
      ? {
          id: `${scene.id}-bg`,
          prompt: scene.visualPrompt,
          type: "backdrop" as const,
          filename: `${scene.id}-bg.png`,
        }
      : undefined);

  const secondaryCutoutAsset = assets.filter((a) => a.type === "cutout")[1];

  const keepIfPresent = (pathVal?: string | null): string | undefined => {
    if (!pathVal || typeof pathVal !== "string") return undefined;
    return resolvePublicStaticFile(pathVal) ? pathVal : undefined;
  };

  const toPublicPath = (asset?: SceneAssetSpec) => {
    if (!asset || asset.localPath === null) return undefined;
    const cand =
      asset.localPath ||
      (asset.filename ? `assets/${slug}/${asset.filename}` : undefined);
    return keepIfPresent(cand);
  };

  const skipHeroMedia = Boolean(scene.mediaRelevanceSkipped);
  const explicitBackdrop =
    keepIfPresent(scene.backgroundImage) || toPublicPath(backdropAsset);
  const primaryImageCandidate =
    keepIfPresent(scene.mediaPath) ||
    keepIfPresent(scene.imageUrl) ||
    keepIfPresent(scene.mediaUrl) ||
    keepIfPresent(scene.photoUrl) ||
    keepIfPresent(scene.visual_payload?.mediaUrl) ||
    toPublicPath(heroCutoutAsset);

  const heroCutout = skipHeroMedia
    ? undefined
    : primaryImageCandidate || explicitBackdrop;
  const resolvedBookCover =
    keepIfPresent(scene.bookCoverPath) || keepIfPresent(episodeBookCoverPath);
  const resolvedBackdrop =
    explicitBackdrop ||
    (skipHeroMedia ? undefined : primaryImageCandidate || resolvedBookCover);

  const heroBottomFeather =
    heroCutoutAsset?.bottomFeather ??
    Boolean(
      heroCutoutAsset &&
        (ARCHITECTURAL_MOTIF_RE.test(heroCutoutAsset.prompt) ||
          ARCHITECTURAL_MOTIF_RE.test(heroCutoutAsset.id) ||
          ARCHITECTURAL_MOTIF_RE.test(heroCutoutAsset.motif || "")),
    );

  return {
    heroCutout,
    backdrop: resolvedBackdrop,
    secondaryCutout: skipHeroMedia ? undefined : toPublicPath(secondaryCutoutAsset),
    heroMotif: heroCutoutAsset?.motif ?? "bust",
    heroBottomFeather,
    bookCoverPath: resolvedBookCover,
  };
};

/**
 * Extracts a subject-bound annotation config from scene.annotations (ignoring floating arrows).
 * Strictly honors explicit empty arrays (`annotations: []`) so circles are never forced on every scene.
 */
export const resolveHeroCutoutAnnotation = (
  scene: VideoSceneSpec,
  sceneDurationFrames: number,
  fps: number,
  defaultSpec?: Omit<CutoutAnnotationConfig, "startFrame">,
  defaultProgress = 0.28,
): CutoutAnnotationConfig | undefined => {
  if (scene.annotations !== undefined) {
    const firstUsable = scene.annotations.find(
      (ann) => ann.type !== "arrow" && ann.anchor !== "secondary",
    );
    if (!firstUsable) return undefined;
    const atProgress = firstUsable.atProgress ?? defaultProgress;
    return {
      type: firstUsable.type as Exclude<CutoutAnnotationConfig["type"], "arrow">,
      color: firstUsable.color ?? defaultSpec?.color,
      strokeWidth: firstUsable.strokeWidth ?? defaultSpec?.strokeWidth ?? 7,
      insetPct: firstUsable.insetPct ?? defaultSpec?.insetPct ?? 12,
      startFrame: Math.round(atProgress * sceneDurationFrames),
      durationFrames: Math.max(8, Math.round(0.45 * fps)),
      seed: defaultSpec?.seed ?? 71,
    };
  }
  if (!defaultSpec) return undefined;
  return {
    ...defaultSpec,
    startFrame: Math.round(defaultProgress * sceneDurationFrames),
  };
};

/**
 * Sleek editorial eyebrow label (>= 30px) replacing cheap solid rectangular sticker boxes.
 */
const EditorialEyebrow: React.FC<{
  text: string;
  accentColor?: string;
  textColor?: string;
  delayFrames?: number;
  fontSize?: number;
}> = ({
  text,
  accentColor,
  textColor,
  delayFrames = 12,
  fontSize = 32,
}) => {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const palette = useTheme();
    const resolvedAccent = accentColor ?? palette.gold;
    const resolvedText = textColor ?? palette.parchment;
    const enter = spring({
      frame: Math.max(0, frame - delayFrames),
      fps,
      config: { damping: 14, stiffness: 130 },
    });

    return (
      <div
        dir="rtl"
        lang="ar"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 14,
          padding: "8px 22px",
          borderBottom: `2px solid ${resolvedAccent}`,
          backgroundColor: "rgba(20, 19, 17, 0.72)",
          color: resolvedText,
          fontFamily: ARABIC_FONT_FAMILIES.accent,
          fontSize: Math.max(38, fontSize),
          fontWeight: 700,
          lineHeight: 1.36,
          letterSpacing: 0,
          opacity: enter,
          translate: `0px ${((1 - enter) * 14).toFixed(1)}px`,
        }}
      >
        <span
          style={{
            width: 10,
            height: 10,
            borderRadius: "50%",
            backgroundColor: resolvedAccent,
            flexShrink: 0,
          }}
        />
        <span>{text}</span>
      </div>
    );
  };

/**
 * 1. HookImpactScene: Layered archival parchment backdrop + subject-locked hero cutout + refined Vox typography.
 */
export const HookImpactScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 1);
  const hookImpactHeadline = toConciseCardHeadline(
    scene.hookHeadline || scene.secondaryText || scene.displayText,
    scene.displayText,
    suppressInSceneCaptions ? 4 : 5,
  );
  const stampRingSpring = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: ATHAR_LOCKS.frameZeroStampStiffness },
  });
  const stampRingScale = interpolate(
    stampRingSpring,
    [0, 1],
    [ATHAR_LOCKS.frameZeroStampScaleStart, ATHAR_LOCKS.frameZeroStampScaleEnd],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const impactSpring = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: ATHAR_LOCKS.frameZeroStampStiffness, mass: 0.55 },
  });
  const impactZoom = 1.18 - impactSpring * 0.18;
  const heroPush =
    interpolate(
      frame,
      [0, Math.max(Math.round(fps), sceneDurationFrames)],
      [1.0, 1.06],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) *
    impactZoom *
    microPulse.scale;
  const brushTrigger = Math.max(2, Math.round(0.065 * fps));

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    {
      type: "circle",
      color: palette.crimson,
      strokeWidth: 7,
      insetPct: 12,
      seed: 71,
    },
    0.3,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 154, 46, 0.2)"
          spotlightY="34%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={220}
            height={520}
            rotate="-3.2deg"
            opacity={0.14}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={360}
            height={260}
            rotate="2.1deg"
            opacity={0.09}
            accentColor={palette.crimson}
            left={40}
            right={40}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "space-evenly",
            paddingTop: suppressInSceneCaptions ? 72 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 64,
          }}
        >
          <div
            style={{
              position: "relative",
              width: "100%",
              height: suppressInSceneCaptions ? 410 : 550,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            {/* Immediate Frame-0 Crimson Ring Stamp (stiffness: 190, scale 1.45 -> 1.0) */}
            <div
              aria-hidden
              style={{
                position: "absolute",
                width: suppressInSceneCaptions ? 340 : 440,
                height: suppressInSceneCaptions ? 340 : 440,
                borderRadius: "50%",
                border: `4px solid ${ATHAR_PALETTE.redInk}`,
                boxShadow: `0 0 28px ${ATHAR_PALETTE.redInkSoft}, inset 0 0 18px ${ATHAR_PALETTE.redInkSoft}`,
                transform: `scale(${stampRingScale.toFixed(4)})`,
                opacity: Math.min(0.88, 0.45 + stampRingSpring * 0.45),
                pointerEvents: "none",
              }}
            />
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif}
              focalPoint={scene.focalPoint ?? scene.focal_point}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={-2.2}
              maxWidth={suppressInSceneCaptions ? 380 : 500}
              maxHeight={suppressInSceneCaptions ? 390 : 510}
              bottomFeather={resolvedAssets.heroBottomFeather}
              annotation={heroAnnotation}
              shadowDepth="high"
            />
          </div>

          <div
            style={{
              width: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 22,
            }}
          >
            {scene.kineticAccent ? (
              <KineticAccent
                spec={scene.kineticAccent}
                sceneDurationFrames={sceneDurationFrames}
                surface="dark"
              />
            ) : !suppressInSceneCaptions && scene.secondaryText ? (
              <div style={{ position: "relative", display: "inline-block", padding: "8px 28px", overflow: "visible" }}>
                <BrushStrokeHighlight triggerFrame={brushTrigger} color={palette.crimson} />
                <div style={{ position: "relative", zIndex: 2 }}>
                  <EditorialEyebrow
                    text={scene.secondaryText}
                    accentColor={palette.gold}
                    textColor="#FFFFFF"
                    delayFrames={Math.max(2, Math.round(0.08 * fps))}
                    fontSize={36}
                  />
                </div>
              </div>
            ) : null}

            {suppressInSceneCaptions ? (
              hookImpactHeadline ? (
                <div
                  dir="rtl"
                  lang="ar"
                  style={{
                    position: "relative",
                    display: "inline-block",
                    padding: "12px 36px",
                    overflow: "visible",
                    textAlign: "center",
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: suppressInSceneCaptions ? 78 : (hookImpactHeadline.length > 24 ? 62 : 74),
                    fontWeight: 800,
                    lineHeight: 1.38,
                    color: "#FFFFFF",
                    textShadow: "0 6px 24px rgba(0, 0, 0, 0.92)",
                  }}
                >
                  <BrushStrokeHighlight triggerFrame={brushTrigger} color={palette.crimson} />
                  <span style={{ position: "relative", zIndex: 2 }}>{hookImpactHeadline}</span>
                </div>
              ) : null
            ) : (
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="display"
                fontSize={62}
                surface="dark"
              />
            )}
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 2. SplitPhilosophyScene: Torn parchment upper half + gold ribbon + feathered bust + kinetic accent + Vox text below.
 */
export const SplitPhilosophyScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 2);
  const splitHeadline = toConciseCardHeadline(
    scene.secondaryText || scene.displayText,
    scene.displayText,
    5,
  );
  const step = getStopMotionStep(fps);
  const steppedFrame = Math.floor(frame / step) * step;

  const splitSlide = spring({
    frame: steppedFrame,
    fps,
    config: { damping: 14, stiffness: 120 },
  });

  const statRevealFrame = Math.round(sceneDurationFrames * 0.28);
  const statEnter = spring({
    frame: Math.max(0, frame - statRevealFrame),
    fps,
    config: { damping: 13, stiffness: 140 },
  });

  const heroPush =
    interpolate(
      frame,
      [0, Math.max(Math.round(fps), sceneDurationFrames)],
      [1.0, 1.06],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) * microPulse.scale;

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    undefined,
    0.26,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 154, 46, 0.15)"
          spotlightY="72%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          {/* Upper translucent gradient scrim preserving background visibility */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: "53%",
              background:
                "linear-gradient(180deg, rgba(9, 9, 11, 0.72) 0%, rgba(9, 9, 11, 0.42) 85%, transparent 100%)",
              backgroundImage:
                "radial-gradient(circle at 50% 42%, rgba(212,175,55,0.16) 0%, rgba(220,38,38,0.12) 48%, rgba(10,10,10,0.92) 100%)",
              clipPath: "polygon(0 0, 100% 0, 100% 89%, 74% 94%, 49% 88%, 24% 95%, 0 88%)",
              transform: `translate3d(0px, ${((1 - splitSlide) * -80).toFixed(1)}px, 0px)`,
            }}
          />
          {/* Gold torn accent ribbon across the seam */}
          <div
            style={{
              position: "absolute",
              top: "46.5%",
              left: -40,
              right: -40,
              height: 18,
              backgroundColor: palette.gold,
              rotate: "-2.2deg",
              boxShadow: "0 10px 24px rgba(0,0,0,0.6)",
              opacity: splitSlide,
            }}
          />
          {/* Subtle lower archival strip */}
          <TornParchmentLayer
            top="64%"
            height={280}
            rotate="1.5deg"
            opacity={0.07}
            accentColor={palette.gold}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: suppressInSceneCaptions ? "space-evenly" : "space-between",
            paddingTop: suppressInSceneCaptions ? 72 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 68,
          }}
        >
          {/* Top Parchment Concept Zone */}
          <div
            style={{
              width: "100%",
              height: suppressInSceneCaptions ? undefined : 550,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 24,
            }}
          >
            <div style={{ scale: `${heroPush.toFixed(4)}` }}>
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif}
                focalPoint={scene.focalPoint ?? scene.focal_point}
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={Math.round(0.1 * fps)}
                rotation={1.5}
                maxWidth={suppressInSceneCaptions ? 340 : 360}
                maxHeight={suppressInSceneCaptions ? 340 : 360}
                bottomFeather
                annotation={heroAnnotation}
                shadowDepth="medium"
              />
            </div>

            {scene.kineticAccent ? (
              <KineticAccent
                spec={scene.kineticAccent}
                sceneDurationFrames={sceneDurationFrames}
                surface="dark"
              />
            ) : splitHeadline ? (
              <div
                dir="rtl"
                lang="ar"
                style={{
                  backgroundColor: "rgba(15, 14, 13, 0.94)",
                  border: `1.5px solid rgba(212, 175, 55, 0.45)`,
                  borderBottom: `3px solid ${palette.crimson}`,
                  padding: "12px 30px",
                  borderRadius: 8,
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: suppressInSceneCaptions ? 46 : 40,
                  fontWeight: 700,
                  lineHeight: 1.38,
                  color: "#F5E6C4",
                  textAlign: "center",
                  boxShadow: "0 14px 30px rgba(0,0,0,0.68)",
                  opacity: statEnter,
                  transform: `translate3d(0px, ${((1 - statEnter) * 16).toFixed(1)}px, 0px)`,
                }}
              >
                {suppressInSceneCaptions ? splitHeadline : scene.secondaryText}
              </div>
            ) : null}
          </div>

          {!suppressInSceneCaptions ? (
            <div
              style={{
                width: "100%",
                minHeight: 260,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "16px 12px",
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="display"
                fontSize={60}
                surface="dark"
              />
            </div>
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 3. RealityTensionScene: Layered torn archival sheets + single focal cutout with subject-locked cross-out + Vox beats.
 */
export const RealityTensionScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 3);
  const tensionKeyword = toConciseCardHeadline(
    scene.secondaryText || scene.displayText,
    scene.displayText,
    4,
  );
  const step = getStopMotionStep(fps);
  const steppedSec = (Math.floor(frame / step) * step) / Math.max(1, fps);

  const floatA = Math.sin(steppedSec * 3.4) * 9;
  const subtlePush =
    interpolate(
      frame,
      [0, Math.max(Math.round(fps), sceneDurationFrames)],
      [0.98, 1.055],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) * microPulse.scale;

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    {
      type: "cross-out",
      color: palette.crimson,
      strokeWidth: 7,
      insetPct: 10,
      seed: 93,
    },
    0.34,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(185, 28, 28, 0.16)"
          spotlightY="35%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={200}
            height={560}
            rotate="2.6deg"
            opacity={0.13}
            accentColor={palette.crimson}
          />
          <TornParchmentLayer
            top={310}
            height={380}
            rotate="-3.4deg"
            opacity={0.09}
            accentColor={palette.gold}
            left={30}
            right={30}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "space-evenly",
            paddingTop: suppressInSceneCaptions ? 72 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 64,
          }}
        >
          {/* Hero Cutout Zone */}
          <div
            style={{
              position: "relative",
              width: "100%",
              height: suppressInSceneCaptions ? 520 : 555,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              alignItems: "center",
              gap: 24,
            }}
          >
            <div
              style={{
                scale: `${subtlePush.toFixed(4)}`,
                translate: `0px ${floatA.toFixed(1)}px`,
              }}
            >
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif || "watch"}
                focalPoint={scene.focalPoint ?? scene.focal_point}
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={0}
                rotation={-2.5}
                maxWidth={430}
                maxHeight={430}
                bottomFeather={resolvedAssets.heroBottomFeather}
                annotation={heroAnnotation}
                shadowDepth="high"
              />
            </div>

            {resolvedAssets.secondaryCutout ? (
              <div
                style={{
                  position: "absolute",
                  top: 24,
                  left: 16,
                  opacity: 0.88,
                }}
              >
                <PaperCutout
                  src={resolvedAssets.secondaryCutout}
                  sceneDurationFrames={sceneDurationFrames}
                  delayFrames={Math.round(0.2 * fps)}
                  maxWidth={170}
                  maxHeight={170}
                  shadowDepth="medium"
                />
              </div>
            ) : null}

            {scene.kineticAccent ? (
              <KineticAccent
                spec={scene.kineticAccent}
                sceneDurationFrames={sceneDurationFrames}
                surface="dark"
              />
            ) : tensionKeyword ? (
              <EditorialEyebrow
                text={suppressInSceneCaptions ? tensionKeyword : (scene.secondaryText || tensionKeyword)}
                accentColor={palette.crimson}
                textColor={palette.parchment}
                delayFrames={Math.round(0.26 * fps)}
                fontSize={suppressInSceneCaptions ? 42 : 32}
              />
            ) : null}
          </div>

          {!suppressInSceneCaptions ? (
            <div
              style={{
                width: "100%",
                minHeight: 240,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "12px 10px",
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={58}
                surface="dark"
              />
            </div>
          ) : null}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 4. QuestionCardScene: Layered charcoal/parchment backdrop + scales cutout + kinetic accent + airy parchment question card.
 */
export const QuestionCardScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 4);
  const questionLabel =
    toConciseCardHeadline(scene.secondaryText, scene.displayText, 4) || "سؤال للتأمّل";
  const questionFocus = toConciseCardHeadline(
    scene.hookHeadline || scene.displayText,
    scene.displayText,
    5,
  );
  const step = getStopMotionStep(fps);
  const steppedFrame = Math.floor(frame / step) * step;

  const cardSpring = spring({
    frame: steppedFrame,
    fps,
    config: { damping: 13, stiffness: 135 },
  });

  const heroPush =
    interpolate(
      frame,
      [0, Math.max(Math.round(fps), sceneDurationFrames)],
      [1.0, 1.06],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) * microPulse.scale;

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    undefined,
    0.26,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 154, 46, 0.18)"
          spotlightY="30%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={180}
            height={480}
            rotate="-2.4deg"
            opacity={0.14}
            accentColor={palette.gold}
          />
          <div
            style={{
              position: "absolute",
              top: 630,
              left: -60,
              right: -60,
              height: 14,
              backgroundColor: palette.gold,
              opacity: 0.38,
              rotate: "1.6deg",
            }}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "space-evenly",
            paddingTop: suppressInSceneCaptions ? 72 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 60,
          }}
        >
          <div
            style={{
              width: "100%",
              height: suppressInSceneCaptions ? 340 : 410,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "scale"}
              focalPoint={scene.focalPoint ?? scene.focal_point}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={Math.round(0.08 * fps)}
              rotation={1.5}
              maxWidth={suppressInSceneCaptions ? 330 : 400}
              maxHeight={suppressInSceneCaptions ? 330 : 400}
              bottomFeather={resolvedAssets.heroBottomFeather}
              annotation={heroAnnotation}
              shadowDepth="high"
            />
          </div>

          {scene.kineticAccent ? (
            <KineticAccent
              spec={scene.kineticAccent}
              sceneDurationFrames={sceneDurationFrames}
              surface="dark"
            />
          ) : null}

          {/* Spacious Dark Obsidian Question Box */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              backgroundColor: "rgba(15, 14, 13, 0.95)",
              backgroundImage:
                "radial-gradient(circle at 50% 18%, rgba(212, 175, 55, 0.14) 0%, rgba(15, 14, 13, 0) 68%)",
              color: palette.parchment,
              padding: "28px 30px 32px",
              borderRadius: 12,
              border: `1.5px solid rgba(212, 175, 55, 0.45)`,
              borderTop: `4px solid ${palette.crimson}`,
              boxShadow:
                "0 26px 56px rgba(0,0,0,0.86), 0 0 28px rgba(212, 175, 55, 0.14)",
              transform: `scale(${((0.9 + cardSpring * 0.1) * microPulse.scale).toFixed(4)})`,
              opacity: cardSpring,
              display: "flex",
              flexDirection: "column",
              gap: 18,
              alignItems: "center",
            }}
          >
            <div
              style={{
                position: "relative",
                display: "inline-block",
                fontFamily: ARABIC_FONT_FAMILIES.accent,
                fontSize: 42,
                fontWeight: 700,
                lineHeight: 1.36,
                color: palette.gold,
                paddingBottom: 12,
              }}
            >
              {suppressInSceneCaptions ? questionLabel : scene.secondaryText || "سؤال للتأمّل"}
              <InkUnderline
                triggerSeconds={0.22}
                color={palette.crimson}
                variant="single"
                style={{ position: "absolute", left: 0, bottom: -4, height: 12 }}
              />
            </div>

            {suppressInSceneCaptions ? (
              questionFocus ? (
                <div
                  style={{
                    fontFamily: ARABIC_FONT_FAMILIES.display,
                    fontSize: 54,
                    fontWeight: 800,
                    lineHeight: 1.38,
                    color: palette.parchment,
                    textAlign: "center",
                  }}
                >
                  {questionFocus}
                </div>
              ) : null
            ) : (
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="display"
                fontSize={58}
                surface="dark"
              />
            )}
          </div>
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 5. PracticalBlueprintScene: Blueprint drafting grid + compass cutout + spacious Vox beat + progressive step strips.
 */
export const PracticalBlueprintScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 5);
  const stepsHeading = toConciseCardHeadline(scene.secondaryText, scene.displayText, 4);

  const derivedStepClauses = stripArabicVowelHarakat(scene.secondaryText || scene.displayText || "")
    .split(/[،؛.!؟\n]+/)
    .map((s: string) => s.trim())
    .filter((s: string) => s.split(/\s+/).length >= 2);
  const rawStepsSource: string[] =
    scene.steps && scene.steps.length > 0
      ? scene.steps
      : derivedStepClauses.length > 0
        ? derivedStepClauses.slice(0, 3)
        : [
            stripArabicVowelHarakat(scene.hookHeadline || scene.displayText || ""),
          ].filter(Boolean);
  const dedupedSteps = filterDuplicateListItems(
    rawStepsSource,
    stepsHeading,
    scene.hookHeadline,
    scene.secondaryText,
  );
  const stepsList: string[] =
    dedupedSteps.length >= 2
      ? dedupedSteps
      : filterDuplicateListItems(
          [...dedupedSteps, ...derivedStepClauses],
          stepsHeading,
          scene.hookHeadline,
          scene.secondaryText,
        ).slice(0, 3);

  const heroPush =
    interpolate(
      frame,
      [0, Math.max(Math.round(fps), sceneDurationFrames)],
      [1.0, 1.055],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) * microPulse.scale;

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    undefined,
    0.24,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 154, 46, 0.17)"
          spotlightY="28%"
          gridOpacity={0.085}
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={160}
            height={420}
            rotate="-2deg"
            opacity={0.13}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={760}
            height={480}
            rotate="1.4deg"
            opacity={0.08}
            accentColor={palette.gold}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: suppressInSceneCaptions ? "center" : "space-between",
            gap: suppressInSceneCaptions ? 22 : undefined,
            paddingTop: suppressInSceneCaptions ? 68 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 60,
          }}
        >
          {/* Compact Compass/Blueprint Cutout */}
          <div
            style={{
              width: "100%",
              height: suppressInSceneCaptions ? 270 : 380,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "compass"}
              focalPoint={scene.focalPoint ?? scene.focal_point}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={-2}
              maxWidth={suppressInSceneCaptions ? 270 : 360}
              maxHeight={suppressInSceneCaptions ? 260 : 360}
              bottomFeather={resolvedAssets.heroBottomFeather}
              annotation={heroAnnotation}
              shadowDepth="high"
            />
          </div>

          {suppressInSceneCaptions ? (
            stepsHeading ? (
              <div
                dir="rtl"
                lang="ar"
                style={{
                  alignSelf: "center",
                  backgroundColor: "rgba(15, 14, 13, 0.94)",
                  color: palette.gold,
                  border: `1.5px solid rgba(212, 175, 55, 0.45)`,
                  borderBottom: `3px solid ${palette.crimson}`,
                  padding: "8px 26px",
                  borderRadius: 8,
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: 42,
                  fontWeight: 700,
                  lineHeight: 1.36,
                }}
              >
                {stepsHeading}
              </div>
            ) : null
          ) : (
            <div
              style={{
                width: "100%",
                minHeight: 190,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "6px 10px",
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="body"
                fontSize={56}
                surface="dark"
              />
            </div>
          )}

          {/* Progressive Staggered Practical Steps: strict 2-3 item lock + BiDi isolation */}
          {validateTrackAListCount(stepsList.slice(0, 3)) && stepsList.length <= 3 ? (
            <div
              dir="rtl"
              lang="ar"
              style={{
                width: "100%",
                display: "flex",
                flexDirection: "column",
                gap: suppressInSceneCaptions ? 14 : 14,
              }}
            >
              {stepsList.slice(0, 3).map((item, idx) => {
                const triggerFrame = Math.round(
                  (0.06 + idx * 0.28) * sceneDurationFrames,
                );
                const enter = spring({
                  frame: Math.max(0, frame - triggerFrame),
                  fps,
                  config: { damping: 13, stiffness: 145 },
                });
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      backgroundColor: "rgba(17, 17, 20, 0.94)",
                      color: palette.parchment,
                      padding: suppressInSceneCaptions ? "14px 22px" : "14px 24px",
                      borderRadius: 8,
                      border: `1px solid ${idx === 2 ? "rgba(200, 50, 40, 0.42)" : "rgba(212, 164, 76, 0.28)"}`,
                      borderRight: `6px solid ${idx === 2 ? palette.crimson : palette.gold}`,
                      boxShadow: "0 14px 28px rgba(0,0,0,0.72)",
                      opacity: enter,
                      transform: `translate3d(${((1 - enter) * 48).toFixed(1)}px, 0px, 0px)`,
                    }}
                  >
                    <span
                      dir="ltr"
                      style={{
                        unicodeBidi: "isolate",
                        minWidth: 42,
                        height: 42,
                        borderRadius: "50%",
                        backgroundColor: idx === 2 ? palette.crimson : "rgba(212, 164, 76, 0.22)",
                        border: `1.5px solid ${idx === 2 ? "#FCA5A5" : palette.gold}`,
                        color: palette.parchment,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontWeight: 700,
                        fontSize: 26,
                        flexShrink: 0,
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span
                      style={{
                        fontFamily: ARABIC_FONT_FAMILIES.body,
                        fontWeight: 700,
                        fontSize: suppressInSceneCaptions ? 46 : 31,
                        lineHeight: 1.38,
                      }}
                    >
                      {tokenizeBidiStatSegments(item).map((seg, sIdx) =>
                        seg.isNumericLtr ? (
                          <span
                            key={`step-num-${sIdx}`}
                            dir="ltr"
                            style={{ unicodeBidi: "isolate", display: "inline-block" }}
                          >
                            {seg.text}
                          </span>
                        ) : (
                          <React.Fragment key={`step-txt-${sIdx}`}>{seg.text}</React.Fragment>
                        ),
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              dir="rtl"
              lang="ar"
              data-fallback-technique="clean_typography"
              style={{
                width: "100%",
                padding: "20px 26px",
                borderRadius: 10,
                backgroundColor: "rgba(17, 17, 20, 0.94)",
                border: `1.5px solid ${ATHAR_PALETTE.goldHairline}`,
                borderRight: `6px solid ${ATHAR_PALETTE.gold}`,
                color: palette.parchment,
                fontFamily: ARABIC_FONT_FAMILIES.body,
                fontWeight: 700,
                fontSize: suppressInSceneCaptions ? 46 : 34,
                lineHeight: 1.4,
                textAlign: "center",
              }}
            >
              {toConciseCardHeadline(stepsList[0] || stepsHeading || scene.displayText, scene.displayText, 6)}
            </div>
          )}
        </SafeZoneBox>
      }
    />
  );
};

/**
 * 6. LoopTakeawayScene: Feathered architectural cutout + layered archival parchment + clean settle finale.
 */
export const LoopTakeawayScene: React.FC<SceneTemplateProps> = ({
  scene,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  driftX = 0,
  driftY = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const palette = useTheme();
  const { suppressInSceneCaptions } = useCaptionLayer();
  const microPulse = useMicroPulse(sceneDurationFrames, 6);
  const takeawayTitle = toConciseCardHeadline(
    scene.hookHeadline || scene.secondaryText || scene.displayText,
    scene.displayText,
    4,
  );

  // Smooth ongoing dolly-in that gently settles during final 0.7s + 0.5s fade-out
  const safeDuration = Math.max(Math.round(0.35 * fps), sceneDurationFrames);
  const settleStart = Math.max(
    2,
    Math.min(safeDuration - 2, safeDuration - Math.round(1.2 * fps)),
  );
  const subtleDolly =
    interpolate(
      frame,
      [0, settleStart, safeDuration],
      [1.0, 1.06, 1.06],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    ) * microPulse.scale;

  const heroAnnotation = resolveHeroCutoutAnnotation(
    scene,
    sceneDurationFrames,
    fps,
    undefined,
    0.26,
  );

  return (
    <ParallaxStage
      driftX={driftX}
      driftY={driftY}
      backgroundBlurPx={resolvedAssets.backdrop ? 3.0 : 0}
      background={
        <EditorialBackdrop
          src={resolvedAssets.backdrop}
          focalPoint={scene.focalPoint ?? scene.focal_point}
          spotlightColor="rgba(201, 154, 46, 0.19)"
          spotlightY="35%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <TornParchmentLayer
            top={220}
            height={540}
            rotate="2.2deg"
            opacity={0.14}
            accentColor={palette.gold}
          />
          <TornParchmentLayer
            top={430}
            height={220}
            rotate="-1.8deg"
            opacity={0.08}
            accentColor={palette.crimson}
            left={40}
            right={40}
          />
        </AbsoluteFill>
      }
      foreground={
        <SafeZoneBox
          style={{
            justifyContent: "space-evenly",
            paddingTop: suppressInSceneCaptions ? 72 : 82,
            paddingBottom: suppressInSceneCaptions ? 16 : 64,
          }}
        >
          <div
            style={{
              width: "100%",
              height: suppressInSceneCaptions ? 460 : 540,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${subtleDolly.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "compass"}
              focalPoint={scene.focalPoint ?? scene.focal_point}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={0}
              maxWidth={suppressInSceneCaptions ? 420 : 480}
              maxHeight={suppressInSceneCaptions ? 420 : 480}
              bottomFeather={resolvedAssets.heroBottomFeather ?? true}
              annotation={heroAnnotation}
              shadowDepth="high"
            />
          </div>

          {scene.kineticAccent ? (
            <KineticAccent
              spec={scene.kineticAccent}
              sceneDurationFrames={sceneDurationFrames}
              surface="dark"
            />
          ) : null}

          {suppressInSceneCaptions ? (
            takeawayTitle ? (
              <div
                dir="rtl"
                lang="ar"
                style={{
                  backgroundColor: "rgba(15, 14, 13, 0.94)",
                  border: `1.5px solid rgba(212, 175, 55, 0.45)`,
                  borderTop: `3px solid ${palette.crimson}`,
                  padding: "16px 34px",
                  borderRadius: 10,
                  fontFamily: ARABIC_FONT_FAMILIES.display,
                  fontSize: 48,
                  fontWeight: 800,
                  textAlign: "center",
                  boxShadow: "0 18px 36px rgba(0, 0, 0, 0.72)",
                }}
              >
                {takeawayTitle}
              </div>
            ) : null
          ) : (
            <div
              style={{
                width: "100%",
                minHeight: 240,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "12px 10px",
              }}
            >
              <LiveWordHighlighter
                displayText={scene.displayText}
                sceneWords={sceneWords}
                wordTimings={scene.word_timings}
                sceneId={scene.id}
                sceneStartFrame={sceneStartFrame}
                sceneDurationFrames={sceneDurationFrames}
                highlightWords={scene.highlightWords}
                fontRole="display"
                fontSize={60}
                surface="dark"
              />
            </div>
          )}
        </SafeZoneBox>
      }
    />
  );
};

export const shouldUseRetentionEngine = (scene: VideoSceneSpec): boolean => {
  if (scene.use_retention_engine === false) {
    return false;
  }
  return (
    scene.is_breather === true ||
    Boolean(scene.template_id && isValidTemplateId(scene.template_id)) ||
    scene.use_retention_engine === true
  );
};

export const TrackARetentionSceneView: React.FC<
  SceneTemplateProps & { viewportMode?: ViewportMode }
> = ({
  scene,
  sceneIndex,
  sceneStartFrame,
  sceneDurationFrames,
  sceneWords,
  resolvedAssets,
  viewportMode = "9:16",
}) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeDuration = Math.max(1, sceneDurationFrames);

  const activeScene =
    scene.use_retention_engine &&
    !scene.is_breather &&
    !(scene.template_id && isValidTemplateId(scene.template_id))
      ? (enrichTrackAVisualScenes([scene], {
          direction: "rtl",
          viewportMode,
          dna: "athar_dossier",
          fps,
          preserveSceneCount: true,
        })[0] ?? scene)
      : scene;

  const rawMediaCandidate =
    activeScene.visual_payload?.mediaUrl ||
    resolvedAssets.heroCutout ||
    resolvedAssets.bookCoverPath ||
    resolvedAssets.backdrop ||
    activeScene.mediaPath ||
    activeScene.imageUrl ||
    activeScene.mediaUrl ||
    activeScene.photoUrl ||
    activeScene.backgroundImage ||
    activeScene.bookCoverPath;
  const resolvedMediaUrl = rawMediaCandidate
    ? resolvePublicStaticFile(rawMediaCandidate)
    : undefined;

  if (activeScene.is_breather === true) {
    const breatherQuote =
      activeScene.visual_payload?.quote ||
      activeScene.quoteText ||
      activeScene.secondaryText ||
      activeScene.displayText;
    const breatherAttr =
      activeScene.visual_payload?.author ||
      activeScene.authorName ||
      activeScene.bookTitle;
    const breatherChapter =
      activeScene.visual_payload?.chapterLabel ||
      activeScene.chapterTitle ||
      `المشهد ${String(sceneIndex + 1).padStart(2, "0")}`;

    return (
      <AtmosphereStage
        emotionTone={activeScene.emotion_tone ?? "story"}
        isStoryMoment={activeScene.is_story_moment}
        showLightLeak={activeScene.show_light_leak}
        viewportMode={viewportMode}
        direction="rtl"
        seedKey={activeScene.id}
      >
      <FullBleedBreatherScene
        quote={breatherQuote}
        attribution={breatherAttr}
        chapterLabel={breatherChapter}
        mediaUrl={resolvedMediaUrl}
        focalPoint={
          activeScene.visual_payload?.focalPoint ??
          activeScene.focalPoint ??
          activeScene.focal_point ??
          undefined
        }
        viewportMode={viewportMode}
        direction="rtl"
        emotionTone={activeScene.emotion_tone ?? "story"}
        durationInFrames={safeDuration}
      />
      </AtmosphereStage>
    );
  }

  const templateId =
    activeScene.template_id && isValidTemplateId(activeScene.template_id)
      ? activeScene.template_id
      : "T101";

  const payload = buildTrackAVisualPayload(activeScene, {
    mediaUrl: resolvedMediaUrl,
    direction: "rtl",
    sceneIndex,
  });
  const sceneFocalPoint =
    activeScene.visual_payload?.focalPoint ??
    activeScene.focalPoint ??
    activeScene.focal_point;
  const payloadWithFocal = sceneFocalPoint && !payload.focalPoint
    ? { ...payload, focalPoint: sceneFocalPoint }
    : payload;

  // In 9:16, keep editorial callout cleanly inside card eyebrow to avoid top badge collision
  const effectivePayload =
    viewportMode === "9:16" && activeScene.editorial_callout && !payloadWithFocal.eyebrow
      ? { ...payloadWithFocal, eyebrow: activeScene.editorial_callout }
      : payloadWithFocal;

  // Read-only word-timestamp cue snapping (#93) without altering any audio props/timings
  const readOnlyTimestamps: WordTimestamp[] =
    sceneWords && sceneWords.length > 0
      ? sceneWords.map((w) => ({
          word: w.word,
          startSec: w.startMs / 1000,
          endSec: w.endMs / 1000,
        }))
      : (activeScene.word_timings ?? []).map((w) => ({
          word: w.text,
          startSec: w.startMs / 1000,
          endSec: w.endMs / 1000,
        }));

  const stagger = getMicroStaggerFrames(fps);
  const sceneStartSec = sceneStartFrame / Math.max(1, fps);
  const triggerFrame = resolveKeywordTriggerFrame(
    readOnlyTimestamps,
    activeScene.emphasis_keyword ||
      effectivePayload.emphasisWord ||
      activeScene.highlightPhrase ||
      activeScene.hookKeyword,
    sceneStartSec,
    fps,
    stagger.stamp,
  );
  const exitStyle = getExitChoreographyStyle(localFrame, safeDuration);

  return (
    <AtmosphereStage
      emotionTone={activeScene.emotion_tone}
      isStoryMoment={activeScene.is_story_moment}
      showLightLeak={activeScene.show_light_leak}
      viewportMode={viewportMode}
      direction="rtl"
      seedKey={activeScene.id}
    >
      <AbsoluteFill
        style={exitStyle}
        data-retention-template={templateId}
        data-vertical-safe-top={
          viewportMode === "9:16" ? VERTICAL_SAFE_ZONES_9X16.top : undefined
        }
        data-vertical-safe-bottom={
          viewportMode === "9:16" ? VERTICAL_SAFE_ZONES_9X16.bottom : undefined
        }
      >
        <TemplateRenderer
          templateId={templateId}
          payload={effectivePayload}
          viewportMode={viewportMode}
          direction="rtl"
          dna="athar_dossier"
          durationInFrames={safeDuration}
          showGoalGradientBar={viewportMode === "16:9"}
          chapterIndex={sceneIndex}
          totalChapters={Math.max(1, sceneIndex + 1)}
          triggerFrame={triggerFrame}
          emotionTone={activeScene.emotion_tone}
          isStoryMoment={activeScene.is_story_moment}
          showLightLeak={activeScene.show_light_leak}
          editorialCallout={
            viewportMode === "16:9" ? activeScene.editorial_callout : undefined
          }
          embeddedInAtmosphere
        />
      </AbsoluteFill>
    </AtmosphereStage>
  );
};

export const SceneRenderer: React.FC<SceneTemplateProps> = (props) => {
  const { width, height } = useVideoConfig();
  const isVertical = height > width;
  if (shouldUseRetentionEngine(props.scene)) {
    return (
      <TrackARetentionSceneView
        {...props}
        viewportMode={isVertical ? "9:16" : "16:9"}
      />
    );
  }
  const rawTemplate = (props.scene.template || "").trim().toLowerCase();
  const archetype = props.scene.archetype ?? props.scene.type ?? "HookImpactScene";
  const isOutro =
    archetype === "signature-outro" ||
    archetype === "SignatureOutroScene";

  if (isVertical && isOutro) {
    return <PeakQuoteScene {...props} />;
  }

  if (rawTemplate === "full_bleed_kinetic") {
    return <FullBleedKineticTextBeat {...props} />;
  }
  if (rawTemplate === "animated_data_visual") {
    return <AnimatedDataVisualBeat {...props} />;
  }
  if (rawTemplate === "document_highlighter") {
    return <DocumentHighlighterBeat {...props} />;
  }
  if (rawTemplate === "split_contrast") {
    return <SplitContrastBeat {...props} />;
  }
  if (rawTemplate === "comparison") {
    return <ComparisonScene {...props} />;
  }
  if (rawTemplate === "stat_timeline") {
    return <StatTimelineScene {...props} />;
  }
  if (rawTemplate === "peak_quote") {
    return <PeakQuoteScene {...props} />;
  }
  if (rawTemplate === "pause_dossier") {
    return <PauseDossierScene {...props} />;
  }
  if (rawTemplate === "book_reveal" && !isOutro) {
    return <BookCardScene {...props} />;
  }
  if (
    rawTemplate === "practical" &&
    !isOutro &&
    archetype !== "PracticalBlueprintScene" &&
    archetype !== "real-world-card" &&
    archetype !== "RealWorldCardScene"
  ) {
    return props.scene.steps?.length ? (
      <PracticalBlueprintScene {...props} />
    ) : (
      <RealWorldCardScene {...props} />
    );
  }
  if (
    rawTemplate === "hook" &&
    !isOutro &&
    archetype !== "hook-card" &&
    archetype !== "HookCardScene" &&
    archetype !== "HookImpactScene"
  ) {
    return props.scene.hookHeadline || props.scene.stampText ? (
      <HookCardScene {...props} />
    ) : (
      <HookImpactScene {...props} />
    );
  }

  switch (archetype) {
    case "comparison":
      return <ComparisonScene {...props} />;
    case "stat_timeline":
      return <StatTimelineScene {...props} />;
    case "peak_quote":
      return <PeakQuoteScene {...props} />;
    case "pause_dossier":
      return <PauseDossierScene {...props} />;
    case "hook-card":
    case "HookCardScene":
      return <HookCardScene {...props} />;
    case "twist-card":
    case "TwistCardScene":
      return <TwistCardScene {...props} />;
    case "book-card":
    case "BookCardScene":
      return <BookCardScene {...props} />;
    case "author-quote":
    case "AuthorQuoteScene":
      return <AuthorQuoteScene {...props} />;
    case "real-world-card":
    case "RealWorldCardScene":
      return <RealWorldCardScene {...props} />;
    case "signature-outro":
    case "SignatureOutroScene":
      return isVertical ? <PeakQuoteScene {...props} /> : <SignatureOutroScene {...props} />;
    case "HookImpactScene":
      return <HookImpactScene {...props} />;
    case "SplitPhilosophyScene":
      return <SplitPhilosophyScene {...props} />;
    case "RealityTensionScene":
      return <RealityTensionScene {...props} />;
    case "QuestionCardScene":
      return <QuestionCardScene {...props} />;
    case "PracticalBlueprintScene":
      return <PracticalBlueprintScene {...props} />;
    case "LoopTakeawayScene":
      return <LoopTakeawayScene {...props} />;
    default:
      if (rawTemplate === "cutout_story") {
        return <SplitPhilosophyScene {...props} />;
      }
      return <HookImpactScene {...props} />;
  }
};
