import React from "react";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { AudioRig, useVoiceEnergy } from "./AudioRig";
import { FilmAtmosphere } from "./FilmAtmosphere";
import { InfiniteDeskCamera } from "./InfiniteDeskCamera";
import { ProgressWhisperBar } from "./ProgressWhisperBar";
import type { UniversalVideoProps } from "./types";

/**
 * Computes exact composition duration dynamically from actual audio duration + outro settle/fade tail.
 */
export const calculateUniversalMetadata: CalculateMetadataFunction<
  UniversalVideoProps
> = async ({ props }) => {
  const fps = props.timings?.fps || BRAND_CONFIG.canvas.fps;
  const outroTailFrames = props.timings?.loopTailFrames ?? Math.round(1.2 * fps);
  let durationInFrames = props.timings?.totalFrames ?? 0;

  try {
    const audioUrl = staticFile(`assets/${props.slug}/voice.mp3`);
    const audioSeconds = await getAudioDurationInSeconds(audioUrl);
    if (Number.isFinite(audioSeconds) && audioSeconds > 0) {
      const audioDerivedFrames = Math.ceil(audioSeconds * fps) + outroTailFrames;
      durationInFrames = Math.max(durationInFrames, audioDerivedFrames);
    }
  } catch {
    // Fallback gracefully to timings.json when voice.mp3 is not yet generated
  }

  if (!durationInFrames || durationInFrames < 60) {
    const estimatedSec = (props.script?.scenes ?? []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec ?? 8),
      0,
    );
    durationInFrames = Math.max(Math.round(20 * fps), Math.ceil(estimatedSec * fps) + outroTailFrames);
  }

  return {
    durationInFrames,
    fps,
    width: BRAND_CONFIG.canvas.width,
    height: BRAND_CONFIG.canvas.height,
    defaultOutName: props.slug,
  };
};

/**
 * Data-driven master composition assembling InfiniteDeskCamera, ProgressWhisperBar,
 * AudioRig, FilmAtmosphere, and clean 0.5s outro fade-out.
 */
export const UniversalVideo: React.FC<UniversalVideoProps> = ({
  slug,
  script,
  timings,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const voiceSrc = `assets/${slug}/voice.mp3`;
  const voiceEnergy = useVoiceEnergy(voiceSrc);

  const outroFadeFrames = timings.outroFadeFrames ?? Math.round(0.5 * fps);
  const visualOutroTailFrames = Math.max(
    timings.loopTailFrames ?? 0,
    (timings.outroSettleFrames ?? 0) + outroFadeFrames,
  );
  const fadeOutAlpha = interpolate(
    frame,
    [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <AbsoluteFill style={{ backgroundColor: BRAND_CONFIG.palette.obsidian }}>
      <AudioRig
        voiceSrc={voiceSrc}
        scenes={script.scenes}
        timings={timings}
        enableAmbientDrone
      />

      <InfiniteDeskCamera
        slug={slug}
        scenes={script.scenes}
        timings={timings}
      />

      <ProgressWhisperBar
        sceneTimings={timings.scenes}
        totalScenes={script.scenes.length}
        outroTailFrames={visualOutroTailFrames}
      />

      <FilmAtmosphere voiceEnergy={voiceEnergy} />

      {fadeOutAlpha > 0.001 ? (
        <AbsoluteFill
          style={{
            backgroundColor: BRAND_CONFIG.palette.obsidian,
            opacity: fadeOutAlpha,
            pointerEvents: "none",
            zIndex: 900,
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
