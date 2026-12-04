import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import {
  ARABIC_FONT_FAMILIES,
  LiveWordHighlighter,
} from "./ArabicKineticText";
import {
  ComparisonScene,
  PauseDossierScene,
  PeakQuoteScene,
  StatTimelineScene,
} from "./BehavioralSceneTemplates";
import { EditorialBackdrop, TornParchmentLayer } from "./EditorialBackdrop";
import { KineticAccent } from "./KineticAccent";
import { PaperCutout } from "./PaperCutout";
import type { CutoutAnnotationConfig } from "./PaperCutout";
import { ParallaxStage } from "./ParallaxStage";
import { resolvePublicStaticFile } from "./SafeImg";
import { SafeZoneBox } from "./SafeZoneBox";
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

  const heroCutout = keepIfPresent(scene.mediaPath) || toPublicPath(heroCutoutAsset);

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
    backdrop: toPublicPath(backdropAsset),
    secondaryCutout: toPublicPath(secondaryCutoutAsset),
    heroMotif: heroCutoutAsset?.motif ?? "bust",
    heroBottomFeather,
    bookCoverPath: keepIfPresent(scene.bookCoverPath) || keepIfPresent(episodeBookCoverPath),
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
          fontSize: Math.max(30, fontSize),
          fontWeight: 700,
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
  const heroPush = interpolate(
    frame,
    [0, Math.max(30, sceneDurationFrames)],
    [1.0, 1.07],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 82, paddingBottom: 64 }}>
          <div
            style={{
              position: "relative",
              width: "100%",
              height: 550,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={-2.2}
              maxWidth={500}
              maxHeight={510}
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
            ) : scene.secondaryText ? (
              <EditorialEyebrow
                text={scene.secondaryText}
                accentColor={palette.gold}
                textColor={palette.gold}
                delayFrames={Math.min(Math.round(1.5 * fps), Math.round(sceneDurationFrames * 0.25))}
                fontSize={32}
              />
            ) : null}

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
  const step = BRAND_CONFIG.canvas.stopMotionStep;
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

  const heroPush = interpolate(
    frame,
    [0, Math.max(30, sceneDurationFrames)],
    [1.0, 1.06],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
          spotlightColor="rgba(201, 154, 46, 0.15)"
          spotlightY="72%"
        />
      }
      midground={
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          {/* Upper textured parchment half */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: "53%",
              backgroundColor: palette.parchment,
              backgroundImage:
                "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.45) 0%, rgba(214,205,188,0.28) 72%, rgba(170,158,138,0.35) 100%)",
              clipPath: "polygon(0 0, 100% 0, 100% 89%, 74% 94%, 49% 88%, 24% 95%, 0 88%)",
              translate: `0px ${((1 - splitSlide) * -80).toFixed(1)}px`,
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
        <SafeZoneBox style={{ justifyContent: "space-between", paddingTop: 82, paddingBottom: 68 }}>
          {/* Top Parchment Concept Zone */}
          <div
            style={{
              width: "100%",
              height: 550,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 20,
            }}
          >
            <div style={{ scale: `${heroPush.toFixed(4)}` }}>
              <PaperCutout
                src={resolvedAssets.heroCutout}
                motif={resolvedAssets.heroMotif}
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={Math.round(0.1 * fps)}
                rotation={1.5}
                maxWidth={360}
                maxHeight={360}
                bottomFeather
                annotation={heroAnnotation}
                shadowDepth="medium"
              />
            </div>

            {scene.kineticAccent ? (
              <KineticAccent
                spec={scene.kineticAccent}
                sceneDurationFrames={sceneDurationFrames}
                surface="light"
              />
            ) : scene.secondaryText ? (
              <div
                dir="rtl"
                lang="ar"
                style={{
                  backgroundColor: palette.ink,
                  color: palette.gold,
                  borderBottom: `3px solid ${palette.gold}`,
                  padding: "10px 28px",
                  borderRadius: 4,
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: 34,
                  fontWeight: 700,
                  boxShadow: "0 12px 26px rgba(0,0,0,0.42)",
                  opacity: statEnter,
                  translate: `0px ${((1 - statEnter) * 16).toFixed(1)}px`,
                }}
              >
                {scene.secondaryText}
              </div>
            ) : null}
          </div>

          {/* Bottom Charcoal Editorial Zone with Spacious Word-Pop Kinetic Beats */}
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
  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedSec = (Math.floor(frame / step) * step) / Math.max(1, fps);

  const floatA = Math.sin(steppedSec * 3.4) * 9;
  const subtlePush = interpolate(
    frame,
    [0, Math.max(30, sceneDurationFrames)],
    [0.98, 1.055],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 82, paddingBottom: 64 }}>
          {/* Hero Cutout Zone */}
          <div
            style={{
              position: "relative",
              width: "100%",
              height: 555,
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
                sceneDurationFrames={sceneDurationFrames}
                delayFrames={0}
                rotation={-2.5}
                maxWidth={470}
                maxHeight={470}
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
            ) : scene.secondaryText ? (
              <EditorialEyebrow
                text={scene.secondaryText}
                accentColor={palette.crimson}
                textColor={palette.parchment}
                delayFrames={Math.round(0.26 * fps)}
                fontSize={32}
              />
            ) : null}
          </div>

          {/* Spacious Word-Pop Kinetic Typography */}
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
  const step = BRAND_CONFIG.canvas.stopMotionStep;
  const steppedFrame = Math.floor(frame / step) * step;

  const cardSpring = spring({
    frame: steppedFrame,
    fps,
    config: { damping: 13, stiffness: 135 },
  });

  const heroPush = interpolate(
    frame,
    [0, Math.max(30, sceneDurationFrames)],
    [1.0, 1.06],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 82, paddingBottom: 60 }}>
          <div
            style={{
              width: "100%",
              height: 410,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "scale"}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={Math.round(0.08 * fps)}
              rotation={1.5}
              maxWidth={400}
              maxHeight={400}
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

          {/* Spacious Editorial Parchment Question Card */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              backgroundColor: palette.parchment,
              color: palette.ink,
              padding: "32px 30px",
              borderRadius: 6,
              border: `3px solid ${palette.ink}`,
              boxShadow:
                "0 24px 50px rgba(0,0,0,0.8), 10px 10px 0px rgba(201, 154, 46, 0.88)",
              scale: `${(0.9 + cardSpring * 0.1).toFixed(4)}`,
              opacity: cardSpring,
              display: "flex",
              flexDirection: "column",
              gap: 20,
              alignItems: "center",
            }}
          >
            <div
              style={{
                fontFamily: ARABIC_FONT_FAMILIES.accent,
                fontSize: 34,
                fontWeight: 700,
                color: palette.crimson,
                borderBottom: `2px solid ${palette.crimson}`,
                paddingBottom: 8,
              }}
            >
              {scene.secondaryText || "سؤال للتأمّل"}
            </div>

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
              surface="light"
            />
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

  const stepsList =
    scene.steps && scene.steps.length > 0
      ? scene.steps
      : [
        scene.secondaryText || "توقّف وراقب ردّة فعلك",
        "افصل ما تملكه عمّا لا تملكه",
        "وجّه طاقتك نحو الخطوة العملية",
      ];

  const heroPush = interpolate(
    frame,
    [0, Math.max(30, sceneDurationFrames)],
    [1.0, 1.055],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
        <SafeZoneBox style={{ justifyContent: "space-between", paddingTop: 82, paddingBottom: 60 }}>
          {/* Compact Compass/Blueprint Cutout */}
          <div
            style={{
              width: "100%",
              height: 380,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${heroPush.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "compass"}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={-2}
              maxWidth={360}
              maxHeight={360}
              bottomFeather={resolvedAssets.heroBottomFeather}
              annotation={heroAnnotation}
              shadowDepth="high"
            />
          </div>

          {/* Spacious Live Word-Pop Beat Typography */}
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

          {/* Progressive Staggered Practical Steps (triggered across beats) */}
          <div
            dir="rtl"
            lang="ar"
            style={{
              width: "100%",
              display: "flex",
              flexDirection: "column",
              gap: 14,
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
                    gap: 18,
                    backgroundColor: "rgba(243, 239, 230, 0.94)",
                    color: palette.ink,
                    padding: "14px 24px",
                    borderRadius: 6,
                    borderRight: `8px solid ${idx === 2 ? palette.crimson : palette.gold}`,
                    boxShadow: "0 12px 24px rgba(0,0,0,0.55)",
                    opacity: enter,
                    translate: `${((1 - enter) * 48).toFixed(1)}px 0px`,
                  }}
                >
                  <span
                    style={{
                      minWidth: 42,
                      height: 42,
                      borderRadius: "50%",
                      backgroundColor: palette.ink,
                      color: palette.gold,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontWeight: 700,
                      fontSize: 24,
                      flexShrink: 0,
                    }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    style={{
                      fontFamily: ARABIC_FONT_FAMILIES.body,
                      fontWeight: 700,
                      fontSize: 31,
                      lineHeight: 1.38,
                    }}
                  >
                    {item}
                  </span>
                </div>
              );
            })}
          </div>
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

  // Smooth ongoing dolly-in that gently settles during final 0.7s + 0.5s fade-out
  const safeDuration = Math.max(10, sceneDurationFrames);
  const settleStart = Math.max(
    2,
    Math.min(safeDuration - 2, safeDuration - Math.round(1.2 * fps)),
  );
  const subtleDolly = interpolate(
    frame,
    [0, settleStart, safeDuration],
    [1.0, 1.06, 1.06],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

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
        <SafeZoneBox style={{ justifyContent: "space-evenly", paddingTop: 82, paddingBottom: 64 }}>
          <div
            style={{
              width: "100%",
              height: 540,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              scale: `${subtleDolly.toFixed(4)}`,
            }}
          >
            <PaperCutout
              src={resolvedAssets.heroCutout}
              motif={resolvedAssets.heroMotif || "compass"}
              sceneDurationFrames={sceneDurationFrames}
              delayFrames={0}
              rotation={0}
              maxWidth={480}
              maxHeight={480}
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
        </SafeZoneBox>
      }
    />
  );
};

export const SceneRenderer: React.FC<SceneTemplateProps> = (props) => {
  const rawTemplate = (props.scene.template || "").trim().toLowerCase();
  const archetype = props.scene.archetype ?? props.scene.type ?? "HookImpactScene";
  const isOutro =
    archetype === "signature-outro" ||
    archetype === "SignatureOutroScene";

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
      return <SignatureOutroScene {...props} />;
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
