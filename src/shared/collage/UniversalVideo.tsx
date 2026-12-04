import React, { useMemo } from "react";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG } from "../../config/brand";
import { resolveTheme } from "../../config/themes";
import {
  ARABIC_FONT_FAMILIES,
  CaptionLayerProvider,
  WordPopCaptionStage,
  normalizeArabicToken,
} from "./ArabicKineticText";
import { AudioRig, useVoiceEnergy } from "./AudioRig";
import { FilmAtmosphere } from "./FilmAtmosphere";
import { InfiniteDeskCamera } from "./InfiniteDeskCamera";
import { ProgressWhisperBar } from "./ProgressWhisperBar";
import { YOUTUBE_SAFE_ZONE } from "./SafeZoneBox";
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
  const targetSec = props.targetDurationSec ?? props.script?.targetDurationSec;
  const isSeamlessLoop = Boolean(
    props.seamless_loop ??
    props.script?.seamless_loop ??
    (props.script?.production_mode === "loop_shock_15s" || props.timings?.seamlessLoop),
  );
  const outroTailFrames = isSeamlessLoop
    ? 0
    : (props.timings?.loopTailFrames ?? Math.round(0.2 * fps));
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

  if (!hasRealAudio && (!durationInFrames || durationInFrames < 60)) {
    const estimatedSec = (props.script?.scenes ?? []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec ?? 8),
      0,
    );
    const desiredSec = targetSec && targetSec > 0 ? targetSec : estimatedSec;
    durationInFrames = Math.max(Math.round(8 * fps), Math.ceil(desiredSec * fps) + outroTailFrames);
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
  file_number,
  seamless_loop,
  production_mode,
  targetDurationSec,
  script,
  timings,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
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

  const isSeamlessLoop = Boolean(
    seamless_loop ??
    script?.seamless_loop ??
    ((production_mode ?? script?.production_mode) === "loop_shock_15s" || effectiveTimings.seamlessLoop),
  );

  const outroFadeFrames = isSeamlessLoop
    ? 0
    : (effectiveTimings.outroFadeFrames ?? Math.round(0.5 * fps));
  const visualOutroTailFrames = isSeamlessLoop
    ? 0
    : Math.max(
      effectiveTimings.loopTailFrames ?? 0,
      (effectiveTimings.outroSettleFrames ?? 0) + outroFadeFrames,
    );
  const fadeOutAlpha =
    outroFadeFrames > 0
      ? interpolate(
        frame,
        [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
        [0, 1],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
      )
      : 0;

  // Pavlovian 0.35s rubber ink-stamp entrance at frame 0 + numbered dossier badge
  const resolvedFileNum = file_number ?? script?.file_number;
  const stampEntrance = spring({
    frame,
    fps,
    durationInFrames: Math.max(9, Math.round(0.35 * fps)),
    config: { damping: 12, stiffness: 280, mass: 0.65 },
  });
  const fileBadgeLabel =
    resolvedFileNum && resolvedFileNum > 0
      ? `ملف أَثَر #${String(resolvedFileNum).padStart(2, "0")}`
      : "ملف أَثَر";

  return (
    <ThemeProvider themeId={resolvedThemeId}>
      <AbsoluteFill style={{ backgroundColor: resolvedTheme.obsidian }}>
        <AudioRig
          voiceSrc={voiceSrc}
          scenes={script.scenes}
          timings={effectiveTimings}
          enableAmbientDrone
          seamlessLoop={isSeamlessLoop}
        />

        <CaptionLayerProvider suppressInSceneCaptions={!isLandscape}>
          <InfiniteDeskCamera
            slug={slug}
            scenes={script.scenes}
            timings={effectiveTimings}
            bookCoverPath={script.bookCoverPath ?? undefined}
          />
        </CaptionLayerProvider>

        {/* Rock-solid fixed caption overlay anchored in bottom safe zone outside camera pan/slide */}
        {!isLandscape ? (
          <AbsoluteFill style={{ pointerEvents: "none", zIndex: 420 }}>
            {script.scenes.map((sc, idx) => {
              const st = effectiveTimings.scenes[idx];
              if (!st) return null;
              const tpl = (sc.template || "").trim().toLowerCase();
              const arch = (sc.archetype || sc.type || "").trim();
              const quoteTextNorm = normalizeArabicToken(sc.quoteText || sc.displayText || "");
              const displayNorm = normalizeArabicToken(sc.displayText || "");
              const isCenteredPeakQuote =
                (tpl === "peak_quote" || arch === "peak_quote") &&
                (!sc.quoteText || quoteTextNorm === displayNorm);
              if (isCenteredPeakQuote) return null;

              const isLast = idx === script.scenes.length - 1;
              const seqDur = isLast
                ? Math.max(1, durationInFrames - st.startFrame)
                : Math.max(1, st.durationFrames);
              const sceneWords = (effectiveTimings.words || []).filter((w) => w.sceneId === sc.id);
              const isBookCard =
                tpl === "book_reveal" || arch === "book-card" || arch === "BookCardScene";

              return (
                <Sequence
                  key={`fixed-cap-${sc.id}`}
                  from={st.startFrame}
                  durationInFrames={seqDur}
                  layout="none"
                  name={`FixedCaption-${sc.id}`}
                >
                  <WordPopCaptionStage
                    isFixedOverlay
                    displayText={sc.displayText}
                    sceneWords={sceneWords}
                    wordTimings={sc.word_timings ?? st.word_timings}
                    sceneId={sc.id}
                    sceneStartFrame={st.startFrame}
                    sceneDurationFrames={isLast ? seqDur : st.durationFrames}
                    highlightWords={sc.highlightWords}
                    fontRole={isBookCard ? "display" : "body"}
                    fontSize={sc.displayText.trim().split(/\s+/).length > 6 ? 52 : 56}
                  />
                </Sequence>
              );
            })}
          </AbsoluteFill>
        ) : null}

        <ProgressWhisperBar
          sceneTimings={effectiveTimings.scenes}
          totalScenes={script.scenes.length}
          outroTailFrames={visualOutroTailFrames}
          scenes={script.scenes}
        />

        {/* Sleek Top Safe-Zone Classified Dossier Badge positioned cleanly at top: 114px (clear of TikTok tabs & lower cards) */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            top: isLandscape ? 88 : 114,
            right: isLandscape ? YOUTUBE_SAFE_ZONE.right : BRAND_CONFIG.tiktokSafeZone.right,
            padding: isLandscape ? "5px 14px" : "6px 14px",
            borderRadius: 6,
            backgroundColor: "rgba(18, 17, 15, 0.84)",
            border: `1.5px solid ${resolvedTheme.crimson}`,
            borderRight: `4px solid ${resolvedTheme.gold}`,
            color: resolvedTheme.parchment,
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: isLandscape ? 19 : 21,
            fontWeight: 800,
            boxShadow: "0 8px 20px rgba(0,0,0,0.55)",
            scale: `${(1.42 - stampEntrance * 0.42).toFixed(3)}`,
            opacity: Math.min(0.95, stampEntrance * 1.2),
            pointerEvents: "none",
            zIndex: 445,
          }}
        >
          {fileBadgeLabel}
        </div>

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
