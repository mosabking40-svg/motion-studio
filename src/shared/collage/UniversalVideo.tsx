import React, { useMemo } from "react";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme } from "../../config/themes";
import { AudioRig, useVoiceEnergy } from "./AudioRig";
import { FilmAtmosphere } from "./FilmAtmosphere";
import { InfiniteDeskCamera } from "./InfiniteDeskCamera";
import { ProgressWhisperBar } from "./ProgressWhisperBar";
import { ThemeProvider } from "./ThemeContext";
import { ChapterBumperOverlay, YoutubeChaptersBar } from "./YoutubeChaptersBar";
import type { SceneTiming, UniversalVideoProps, VideoTimings } from "./types";

/**
 * Computes exact composition dimensions (9:16 TikTok vs 16:9 YouTube) and duration
 * from actual voice.mp3 audio + outro tail, or scales gracefully to targetDurationSec.
 */
export const calculateUniversalMetadata: CalculateMetadataFunction<
  UniversalVideoProps
> = async ({ props }) => {
  const platform = props.platform ?? props.script?.platform ?? "tiktok";
  const isYoutube = platform === "youtube";
  const width = isYoutube ? 1920 : BRAND_CONFIG.canvas.width;
  const height = isYoutube ? 1080 : BRAND_CONFIG.canvas.height;

  const fps = props.timings?.fps || BRAND_CONFIG.canvas.fps;
  const outroTailFrames = props.timings?.loopTailFrames ?? Math.round(0.2 * fps);
  let durationInFrames = props.timings?.totalFrames ?? 0;
  let hasRealAudio = false;

  try {
    const audioUrl = staticFile(`assets/${props.slug}/voice.mp3`);
    const audioSeconds = await getAudioDurationInSeconds(audioUrl);
    if (Number.isFinite(audioSeconds) && audioSeconds > 0) {
      const audioDerivedFrames = Math.ceil(audioSeconds * fps) + outroTailFrames;
      durationInFrames = Math.max(durationInFrames, audioDerivedFrames);
      hasRealAudio = true;
    }
  } catch {
    // Fallback gracefully to timings.json or targetDurationSec when voice.mp3 is not yet generated
  }

  const targetSec = props.targetDurationSec ?? props.script?.targetDurationSec;
  if (!hasRealAudio && (!durationInFrames || durationInFrames < 60)) {
    const estimatedSec = (props.script?.scenes ?? []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec ?? 8),
      0,
    );
    const desiredSec = targetSec && targetSec > 0 ? targetSec : estimatedSec;
    durationInFrames = Math.max(Math.round(10 * fps), Math.ceil(desiredSec * fps) + outroTailFrames);
  }

  return {
    durationInFrames,
    fps,
    width,
    height,
    defaultOutName: props.slug,
  };
};

const buildScaledFallbackTimings = (
  props: UniversalVideoProps,
  durationInFrames: number,
  fps: number,
): VideoTimings => {
  const scenes = props.script?.scenes ?? [];
  const totalEstimated = Math.max(
    1,
    scenes.reduce((sum, s) => sum + (s.estimatedDurationSec ?? 8), 0),
  );
  let cursorFrame = 0;
  const sceneTimings: SceneTiming[] = scenes.map((sc, idx) => {
    const weight = (sc.estimatedDurationSec ?? 8) / totalEstimated;
    const startFrame = cursorFrame;
    const endFrame =
      idx === scenes.length - 1
        ? durationInFrames
        : Math.min(
            durationInFrames,
            Math.max(startFrame + 30, Math.round(startFrame + weight * durationInFrames)),
          );
    cursorFrame = endFrame;
    return {
      sceneId: sc.id,
      startMs: Math.round((startFrame / fps) * 1000),
      endMs: Math.round((endFrame / fps) * 1000),
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
      wordCount: sc.displayText.trim().split(/\s+/).filter(Boolean).length,
    };
  });

  return {
    slug: props.slug,
    voice: props.script?.voice || "ar-JO-TaimNeural",
    fps,
    totalMs: Math.round((durationInFrames / fps) * 1000),
    audioDurationMs: Math.round((durationInFrames / fps) * 1000),
    loopTailFrames: Math.round(0.2 * fps),
    outroSettleFrames: Math.round(0.2 * fps),
    outroFadeFrames: Math.round(0.15 * fps),
    totalFrames: durationInFrames,
    usedFallbackTimings: true,
    scenes: sceneTimings,
    words: [],
  };
};

/**
 * Data-driven master composition assembling InfiniteDeskCamera, ProgressWhisperBar,
 * AudioRig, FilmAtmosphere, and clean outro fade-out for both 9:16 TikTok & 16:9 YouTube.
 */
export const UniversalVideo: React.FC<UniversalVideoProps> = ({
  slug,
  platform,
  theme,
  targetDurationSec,
  script,
  timings,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const voiceSrc = `assets/${slug}/voice.mp3`;
  const voiceEnergy = useVoiceEnergy(voiceSrc);
  const resolvedThemeId = theme ?? script?.theme ?? "power";
  const resolvedTheme = resolveTheme(resolvedThemeId);

  const effectiveTimings = useMemo(() => {
    if (timings && Array.isArray(timings.scenes) && timings.scenes.length > 0) {
      return timings;
    }
    return buildScaledFallbackTimings(
      { slug, platform, theme: resolvedThemeId, targetDurationSec, script, timings },
      durationInFrames,
      fps,
    );
  }, [slug, platform, resolvedThemeId, targetDurationSec, script, timings, durationInFrames, fps]);

  const outroFadeFrames = effectiveTimings.outroFadeFrames ?? Math.round(0.5 * fps);
  const visualOutroTailFrames = Math.max(
    effectiveTimings.loopTailFrames ?? 0,
    (effectiveTimings.outroSettleFrames ?? 0) + outroFadeFrames,
  );
  const fadeOutAlpha = interpolate(
    frame,
    [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <ThemeProvider themeId={resolvedThemeId}>
      <AbsoluteFill style={{ backgroundColor: resolvedTheme.obsidian }}>
        <AudioRig
          voiceSrc={voiceSrc}
          scenes={script.scenes}
          timings={effectiveTimings}
          enableAmbientDrone
        />

        <InfiniteDeskCamera
          slug={slug}
          scenes={script.scenes}
          timings={effectiveTimings}
          bookCoverPath={script.bookCoverPath}
        />

        <ProgressWhisperBar
          sceneTimings={effectiveTimings.scenes}
          totalScenes={script.scenes.length}
          outroTailFrames={visualOutroTailFrames}
          scenes={script.scenes}
        />

        <YoutubeChaptersBar
          scenes={script.scenes}
          sceneTimings={effectiveTimings.scenes}
          explicitChapters={script.chapters}
        />

        <ChapterBumperOverlay
          scenes={script.scenes}
          sceneTimings={effectiveTimings.scenes}
          explicitChapters={script.chapters}
        />

        <FilmAtmosphere voiceEnergy={voiceEnergy} />

        {fadeOutAlpha > 0.001 ? (
          <AbsoluteFill
            style={{
              backgroundColor: resolvedTheme.obsidian,
              opacity: fadeOutAlpha,
              pointerEvents: "none",
              zIndex: 900,
            }}
          />
        ) : null}
      </AbsoluteFill>
    </ThemeProvider>
  );
};
