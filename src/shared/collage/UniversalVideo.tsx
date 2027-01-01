import React, { useMemo } from "react";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG, resolvePlatformFps } from "../../config/brand";
import { resolveTheme } from "../../config/themes";
import { WordSyncedCaptions } from "../../components/WordSyncedCaptions";
import { AtharWatermark } from "../../motion/AtharWatermark";
import { AnamorphicLightLeakOverlay } from "../../motion/CinemaTransitions";
import { ATHAR_MOTION_PALETTE } from "../../motion/palette";
import {
  ARABIC_FONT_FAMILIES,
  CaptionLayerProvider,
  WordPopCaptionStage,
  normalizeArabicToken,
} from "./ArabicKineticText";
import { AudioRig, useVoiceEnergy } from "./AudioRig";
import { FilmAtmosphere } from "./FilmAtmosphere";
import { InfiniteDeskCamera } from "./InfiniteDeskCamera";
import {
  CutTransitionOverlay,
  GlobalKaraokeCaptions,
  buildCollageBeatTimeline,
  buildGlobalWordTimeline,
  normalizeArabicDisplayTypos,
  shouldUseDarkPaperCollage,
  stripCaptionQuoteMarks,
  type CollageStageKind,
} from "./collage-engine";
import { SafeImg } from "./SafeImg";
import { ThemeProvider } from "./ThemeContext";
import { ChapterTransitionCard } from "./YoutubeChaptersBar";
import { ATHAR_LOCKS, ATHAR_PALETTE, ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { enrichTrackAVisualScenes } from "../../visual_engine/verticalRtlAdapter";
import { normalizeTimingsToFps } from "./timingUtils";
import type { SceneTiming, UniversalVideoProps, VideoSceneSpec, VideoScriptSpec, VideoTimings } from "./types";

/**
 * Determines whether bottom karaoke captions must render for a scene.
 * ROOT-CAUSE FIX (video_1.mp4 00:19-00:31):
 * In Dark Paper-Collage mode, captions are ONLY hidden when `ArchivalDocStage` is active
 * on screen (`stageKind === "archival_doc"`). NEVER suppress captions on the final vertical
 * scene just because `postprocess_director_output` stamped `archetype: "peak_quote"`!
 */
export const shouldSuppressCaptionScrim = (
  stageKind?: CollageStageKind | null,
): boolean => stageKind === "archival_doc" || stageKind === "hero_kinetic";

export const shouldRenderBottomCaptionScene = (params: {
  isLandscape: boolean;
  useCollageCaptions: boolean;
  stageKind?: CollageStageKind | null;
  isClosingQuestion?: boolean;
  scene: Pick<VideoSceneSpec, "template" | "archetype" | "type" | "quoteText">;
  displayText: string;
}): boolean => {
  const { isLandscape, useCollageCaptions, stageKind, isClosingQuestion, scene, displayText } = params;
  if (useCollageCaptions) {
    return stageKind !== "archival_doc" && stageKind !== "hero_kinetic";
  }
  if (!isLandscape && !isClosingQuestion) {
    const tpl = (scene.template || "").trim().toLowerCase();
    const arch = (scene.archetype || scene.type || "").trim();
    const quoteTextNorm = normalizeArabicToken(scene.quoteText || displayText);
    const displayNorm = normalizeArabicToken(displayText);
    const isCenteredPeakQuote =
      (tpl === "peak_quote" || arch === "peak_quote") &&
      (!scene.quoteText || quoteTextNorm === displayNorm);
    const isCenteredSignatureOutro =
      (arch === "signature-outro" || arch === "SignatureOutroScene") &&
      tpl !== "comparison" &&
      tpl !== "stat_timeline" &&
      tpl !== "pause_dossier" &&
      (!scene.quoteText || quoteTextNorm === displayNorm);
    if (isCenteredPeakQuote || isCenteredSignatureOutro) return false;
  }
  return true;
};

/**
 * Visual hold tail keeping duration drift strictly `< 0.3s`:
 * - At 30fps Cinema-CPU Shorts: `6` frames (`0.20s` tail hold; worst-case drift `<= 0.234s`)
 * - Legacy 60fps baseline constant: `15` frames (`0.25s` @ 60fps)
 */
export const TRACK_A_VISUAL_TAIL_HOLD_FRAMES = 15;
export const DEFAULT_CINEMA_MOTION_BLUR_SAMPLES = 6;

export const computeTrackATailHoldFrames = (fps: number): number =>
  fps <= 35 ? Math.max(1, Math.min(5, Math.round(0.17 * fps))) : TRACK_A_VISUAL_TAIL_HOLD_FRAMES;

export const resolveCinemaMotionBlurSamples = (
  rawSamples?: number | null,
  isLandscape = false,
): number => {
  if (isLandscape) return 1;
  if (typeof rawSamples === "number" && Number.isFinite(rawSamples) && rawSamples >= 1) {
    return Math.min(12, Math.max(1, Math.round(rawSamples)));
  }
  return DEFAULT_CINEMA_MOTION_BLUR_SAMPLES;
};

export const computeTrackADurationWithVisualTail = (
  baseDurationFrames: number,
  tailHoldFrames = TRACK_A_VISUAL_TAIL_HOLD_FRAMES,
): number =>
  Math.max(1, Math.round(baseDurationFrames) + Math.max(0, Math.round(tailHoldFrames)));

export const isTrackARetentionEnabled = (
  props: Pick<UniversalVideoProps, "use_retention_engine" | "script">,
): boolean => (props.use_retention_engine ?? props.script?.use_retention_engine) === true;

/**
 * Computes exact composition dimensions (9:16 TikTok/Reels/Shorts @ 30fps Cinema-CPU vs 16:9 YouTube parameterized)
 * and FPS-locked duration from actual voice.mp3 audio + outro tail, plus FPS-scaled visual tail hold.
 */
export const calculateUniversalMetadata: CalculateMetadataFunction<
  UniversalVideoProps
> = async ({ props }) => {
  const platform = props.platform ?? props.script?.platform ?? "tiktok";
  const isYoutube = platform === "youtube";
  const width = isYoutube ? 1920 : BRAND_CONFIG.canvas.width;
  const height = isYoutube ? 1080 : BRAND_CONFIG.canvas.height;

  const explicitFps =
    props.fps ??
    props.script?.fps ??
    (isYoutube && props.timings?.fps === 60 ? 60 : undefined);
  const fps = resolvePlatformFps(platform, explicitFps);

  const targetSec = props.targetDurationSec ?? props.script?.targetDurationSec;

  const isSeamlessVertical =
    !isYoutube &&
    (props.seamless_loop ?? props.script?.seamless_loop ?? props.timings?.seamlessLoop ?? true) !== false;
  const sourceTimingsFps = Math.max(1, props.timings?.fps || fps);
  const rawTailBufferMs = props.timings?.tailBufferMs;
  const defaultTailMs = isSeamlessVertical ? 0 : isYoutube ? 180 : 65;
  const tailBufferMs =
    typeof rawTailBufferMs === "number" && Number.isFinite(rawTailBufferMs) && rawTailBufferMs >= 0
      ? rawTailBufferMs
      : defaultTailMs;
  const rawTailFrames = props.timings?.loopTailFrames;
  const tailSec =
    rawTailFrames !== undefined
      ? rawTailFrames / sourceTimingsFps
      : tailBufferMs / 1000;
  const outroTailFrames = isSeamlessVertical
    ? 0
    : Math.max(Math.ceil((tailBufferMs / 1000) * fps), Math.round(tailSec * fps));

  const timingsScaledTotal =
    props.timings?.totalFrames && props.timings.totalFrames > 0
      ? Math.ceil((props.timings.totalFrames / sourceTimingsFps) * fps)
      : 0;

  let durationInFrames = timingsScaledTotal;
  let hasRealAudio = false;
  let realAudioSec: number | undefined =
    props.probedAudioDurationSec ??
    props.script?.probedAudioDurationSec ??
    (props.timings?.audioDurationMs && props.timings.audioDurationMs > 0
      ? props.timings.audioDurationMs / 1000
      : undefined);

  try {
    const audioUrl = staticFile(`assets/${props.slug}/voice.mp3`);
    const audioSeconds = await getAudioDurationInSeconds(audioUrl);
    if (Number.isFinite(audioSeconds) && audioSeconds > 0) {
      realAudioSec = audioSeconds;
      const audioDerivedFrames = isYoutube
        ? Math.ceil((audioSeconds + 2.5) * fps)
        : Math.ceil(audioSeconds * fps);
      // Hard audio-video duration lock on BOTH YouTube and Shorts (zero stale 4+s silent tail!)
      durationInFrames = audioDerivedFrames;
      hasRealAudio = true;
    }
  } catch {
    // Fallback gracefully to timings.json or targetDurationSec when voice.mp3 is not yet generated
  }

  if (isYoutube && typeof realAudioSec === "number" && Number.isFinite(realAudioSec) && realAudioSec > 0) {
    return {
      durationInFrames: Math.ceil((realAudioSec + 2.5) * fps),
      fps,
      width,
      height,
      defaultOutName: props.slug,
    };
  }

  const tailHoldFrames = computeTrackATailHoldFrames(fps);
  // Hard Short audio-video duration lock: whenever actual voice duration is known (from voice.mp3,
  // probedAudioDurationSec, or timings.audioDurationMs), lock strictly to ceil(audioSec * fps) + tailHoldFrames.
  if (typeof realAudioSec === "number" && Number.isFinite(realAudioSec) && realAudioSec > 0) {
    return {
      durationInFrames: computeTrackADurationWithVisualTail(
        Math.ceil(realAudioSec * fps),
        tailHoldFrames,
      ),
      fps,
      width,
      height,
      defaultOutName: props.slug,
    };
  }

  if (!hasRealAudio && (!durationInFrames || durationInFrames < Math.round(2 * fps))) {
    const estimatedSec = (props.script?.scenes ?? []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec ?? 8),
      0,
    );
    const desiredSec = targetSec && targetSec > 0 ? targetSec : estimatedSec;
    durationInFrames = Math.max(Math.round(8 * fps), Math.ceil(desiredSec * fps) + outroTailFrames);
  }

  let finalFrames = isYoutube
    ? Math.max(Math.round(5 * fps), durationInFrames)
    : computeTrackADurationWithVisualTail(durationInFrames, tailHoldFrames);
  const lockedExplicit = props.lockedTotalFrames ?? props.script?.lockedTotalFrames;
  if (typeof lockedExplicit === "number" && Number.isFinite(lockedExplicit) && lockedExplicit > 0) {
    finalFrames = Math.ceil(lockedExplicit);
  }

  return {
    durationInFrames: finalFrames,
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
  const minSceneFrames = Math.max(15, Math.round(1.0 * fps));
  const sceneTimings: SceneTiming[] = scenes.map((sc, idx) => {
    const weight = (sc.estimatedDurationSec ?? 8) / totalEstimated;
    const startFrame = cursorFrame;
    const endFrame =
      idx === scenes.length - 1
        ? durationInFrames
        : Math.min(
            durationInFrames,
            Math.max(startFrame + minSceneFrames, Math.round(startFrame + weight * durationInFrames)),
          );
    cursorFrame = endFrame;
    return {
      sceneId: sc.id,
      startMs: Math.round((startFrame / fps) * 1000),
      endMs: Math.round((endFrame / fps) * 1000),
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
      wordCount: (sc.displayText || sc.narration || "").trim().split(/\s+/).filter(Boolean).length,
    };
  });

  return {
    slug: props.slug,
    voice: props.script?.voice || "ar-SA-HamedNeural",
    fps,
    totalMs: Math.round((durationInFrames / fps) * 1000),
    audioDurationMs: Math.round((durationInFrames / fps) * 1000),
    tailBufferMs: 180,
    loopTailFrames: Math.ceil(0.18 * fps),
    outroSettleFrames: Math.round(0.18 * fps),
    outroFadeFrames: Math.max(3, Math.round(0.12 * fps)),
    totalFrames: durationInFrames,
    usedFallbackTimings: true,
    scenes: sceneTimings,
    words: [],
  };
};

/**
 * Data-driven master composition assembling InfiniteDeskCamera, ProgressWhisperBar,
 * AudioRig, FilmAtmosphere, fixed Word-Pop Pro overlay, and clean outro fade-out
 * for both 9:16 Shorts (30 FPS Cinema-CPU + 180° shutter motion blur) & 16:9 YouTube (parameterized FPS).
 */
const hydrateScenesWithManifest = (
  scenes: VideoScriptSpec["scenes"],
  wordTimingsManifest?: UniversalVideoProps["wordTimingsManifest"],
): VideoScriptSpec["scenes"] => {
  const manifestScenes = wordTimingsManifest?.scenes;
  if (!manifestScenes || manifestScenes.length === 0) return scenes;
  const byId = new Map(manifestScenes.map((ms) => [ms.scene_id, ms]));
  return scenes.map((sc) => {
    const hit = byId.get(sc.id);
    if (!hit) return sc;
    return {
      ...sc,
      silence_intro: sc.silence_intro ?? hit.silence_intro,
      re_hook: sc.re_hook ?? hit.re_hook,
      motion_beats:
        Array.isArray(hit.motion_beats) && hit.motion_beats.length > 0
          ? hit.motion_beats
          : sc.motion_beats,
    };
  });
};

const resolveEffectiveTimings = (
  props: UniversalVideoProps,
  durationInFrames: number,
  fps: number,
): VideoTimings => {
  if (props.timings && Array.isArray(props.timings.scenes) && props.timings.scenes.length > 0) {
    return normalizeTimingsToFps(props.timings, fps, durationInFrames);
  }
  return buildScaledFallbackTimings(props, durationInFrames, fps);
};

const resolveIsSeamlessLoop = (params: {
  isLandscape: boolean;
  seamless_loop?: boolean;
  production_mode?: UniversalVideoProps["production_mode"];
  script: VideoScriptSpec;
  effectiveTimings: VideoTimings;
}): boolean => {
  const { isLandscape, seamless_loop, production_mode, script, effectiveTimings } = params;
  return !isLandscape
    ? (seamless_loop ?? script?.seamless_loop ?? effectiveTimings.seamlessLoop ?? true) !== false
    : Boolean(
        seamless_loop ??
          script?.seamless_loop ??
          ((production_mode ?? script?.production_mode) === "loop_shock_15s" ||
            effectiveTimings.seamlessLoop),
      );
};

/**
 * Lightweight Audio-Only Export branch used by `--codec=wav` master mix rendering.
 * Bypasses `useVoiceEnergy`, `WorldCamera3D` / `CameraMotionBlur`, `InfiniteDeskCamera`,
 * all visual stages, images, muted B-roll `<Video>` / `<OffthreadVideo>`, captions, scrims,
 * and `FilmAtmosphere` / `CinemaAtmosphere`, mounting ONLY `<AudioRig />` for bit-identical
 * timing and volume curves in seconds instead of minutes.
 */
const AudioOnlyUniversalVideo: React.FC<UniversalVideoProps> = ({
  slug,
  platform,
  theme,
  seamless_loop,
  production_mode,
  targetDurationSec,
  music_drop_sec,
  silence_drop_window,
  wordTimingsManifest,
  script,
  timings,
}) => {
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const voiceSrc = `assets/${slug}/voice.mp3`;
  const resolvedThemeId = theme ?? script?.theme ?? "power";

  const effectiveTimings = useMemo(
    () =>
      resolveEffectiveTimings(
        { slug, platform, theme: resolvedThemeId, targetDurationSec, script, timings },
        durationInFrames,
        fps,
      ),
    [slug, platform, resolvedThemeId, targetDurationSec, script, timings, durationInFrames, fps],
  );

  const effectiveMusicDropSec =
    music_drop_sec ?? wordTimingsManifest?.music_drop_sec ?? script?.music_drop_sec ?? null;

  const hydratedScenes = useMemo(
    () => hydrateScenesWithManifest(script.scenes, wordTimingsManifest),
    [script.scenes, wordTimingsManifest],
  );

  const isSeamlessLoop = resolveIsSeamlessLoop({
    isLandscape,
    seamless_loop,
    production_mode,
    script,
    effectiveTimings,
  });

  return (
    <AbsoluteFill data-mode="audio-only-export">
      <AudioRig
        voiceSrc={voiceSrc}
        scenes={hydratedScenes}
        timings={effectiveTimings}
        musicDropSec={effectiveMusicDropSec}
        silenceDropWindow={silence_drop_window ?? script.silence_drop_window ?? null}
        wordTimingsManifest={wordTimingsManifest}
        enableAmbientDrone
        seamlessLoop={isSeamlessLoop}
      />
    </AbsoluteFill>
  );
};

const FullUniversalVideo: React.FC<UniversalVideoProps> = ({
  slug,
  platform,
  fps: _propFps,
  theme,
  channel_handle,
  file_number,
  seamless_loop,
  production_mode,
  targetDurationSec,
  use_retention_engine,
  music_drop_sec,
  silence_drop_window,
  cinema_motion_blur_samples,
  wordTimingsManifest,
  script,
  timings,
}) => {
  void _propFps;
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const resolvedMotionBlurSamples = resolveCinemaMotionBlurSamples(
    cinema_motion_blur_samples ?? script?.cinema_motion_blur_samples,
    isLandscape,
  );
  const voiceSrc = `assets/${slug}/voice.mp3`;
  const voiceEnergy = useVoiceEnergy(voiceSrc);
  const resolvedThemeId = theme ?? script?.theme ?? "power";
  const resolvedTheme = resolveTheme(resolvedThemeId);
  const resolvedHandle = channel_handle ?? script?.channel_handle ?? BRAND_CONFIG.channelHandle;

  const effectiveTimings = useMemo(
    () =>
      resolveEffectiveTimings(
        { slug, platform, theme: resolvedThemeId, targetDurationSec, script, timings },
        durationInFrames,
        fps,
      ),
    [slug, platform, resolvedThemeId, targetDurationSec, script, timings, durationInFrames, fps],
  );

  const effectiveMusicDropSec =
    music_drop_sec ??
    wordTimingsManifest?.music_drop_sec ??
    script?.music_drop_sec ??
    null;

  const effectiveViralSpinoffs =
    wordTimingsManifest?.viral_spinoffs ?? script?.viral_spinoffs;

  // Hydrate Prompt 1 `motion_beats` trigger_sec timestamps from wordTimingsManifest if provided
  const hydratedScenes = useMemo(
    () => hydrateScenesWithManifest(script.scenes, wordTimingsManifest),
    [script.scenes, wordTimingsManifest],
  );

  const retentionEnabled = isTrackARetentionEnabled({
    use_retention_engine,
    script,
  });
  const effectiveScenes = useMemo(() => {
    if (!retentionEnabled) {
      return hydratedScenes;
    }
    return enrichTrackAVisualScenes(hydratedScenes, {
      direction: "rtl",
      viewportMode: isLandscape ? "16:9" : "9:16",
      dna: "athar_dossier",
      fps,
      preserveSceneCount: true,
      sceneTimings: effectiveTimings.scenes,
      slug,
      bookTitle: script?.book_title_ar,
      authorName: script?.author_ar,
    });
  }, [
    retentionEnabled,
    hydratedScenes,
    script?.book_title_ar,
    script?.author_ar,
    isLandscape,
    fps,
    effectiveTimings.scenes,
    slug,
  ]);

  const isSeamlessLoop = resolveIsSeamlessLoop({
    isLandscape,
    seamless_loop,
    production_mode,
    script,
    effectiveTimings,
  });

  const outroFadeFrames = isSeamlessLoop
    ? 0
    : (effectiveTimings.outroFadeFrames ?? Math.max(3, Math.round(0.12 * fps)));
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

  const cleanSceneCaption = (sc: (typeof script.scenes)[number]): string => {
    const raw =
      (typeof sc.display_text === "string" && sc.display_text.trim()) ||
      (typeof sc.displayText === "string" && sc.displayText.trim()) ||
      (typeof sc.narration_text === "string" && sc.narration_text.trim()) ||
      (typeof sc.narration === "string" && sc.narration.trim()) ||
      "";
    const norm = /[\u0600-\u06FF]/.test(raw) ? raw.replace(/\?+/g, "؟").trim() : raw.trim();
    return stripCaptionQuoteMarks(normalizeArabicDisplayTypos(norm));
  };
  void file_number;
  void visualOutroTailFrames;

  // Seamless 18-Frame Loop Bridge (strictly post-audio visual transition back to Frame 0 atmosphere)
  const loopBridgeFrames = ATHAR_LOCKS.loopBridgeFrames;
  const rawAudioDurationSec =
    script?.probedAudioDurationSec ??
    (effectiveTimings.audioDurationMs > 0 ? effectiveTimings.audioDurationMs / 1000 : undefined);
  const audioEndFrame =
    typeof rawAudioDurationSec === "number" && Number.isFinite(rawAudioDurationSec) && rawAudioDurationSec > 0
      ? Math.ceil(rawAudioDurationSec * fps)
      : Math.max(0, durationInFrames - computeTrackATailHoldFrames(fps));
  const bridgeEnd = Math.max(1, durationInFrames - 1);
  const bridgeStart = Math.max(audioEndFrame, Math.max(0, durationInFrames - loopBridgeFrames));
  const loopBridgeT =
    !isLandscape && isSeamlessLoop && durationInFrames > loopBridgeFrames && bridgeEnd > bridgeStart
      ? interpolate(frame, [bridgeStart, bridgeEnd], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;
  const loopZoomScale = 1 + loopBridgeT * 0.032;

  const useCollageCaptions =
    script.collage_engine !== false && shouldUseDarkPaperCollage(effectiveScenes);
  const collageBeatTimeline = useMemo(
    () =>
      useCollageCaptions
        ? buildCollageBeatTimeline(effectiveScenes, effectiveTimings, fps, durationInFrames, {
            isVertical: !isLandscape,
          })
        : [],
    [useCollageCaptions, effectiveScenes, effectiveTimings, fps, durationInFrames, isLandscape],
  );
  const activeCollageSlice = useMemo(() => {
    if (!useCollageCaptions || collageBeatTimeline.length === 0) return null;
    const hit = collageBeatTimeline.find((sl) => frame >= sl.startFrame && frame < sl.endFrame);
    if (hit) return hit;
    const last = collageBeatTimeline[collageBeatTimeline.length - 1];
    return frame >= last.endFrame ? last : collageBeatTimeline[0];
  }, [useCollageCaptions, collageBeatTimeline, frame]);
  // Suppress bottom karaoke captions AND static_caption_scrim.png strictly when ArchivalDocStage or HeroKineticTypeStage is active
  const hideBottomCaptionsForArchivalDoc =
    activeCollageSlice?.stageKind === "archival_doc" ||
    activeCollageSlice?.stageKind === "hero_kinetic";

  const resolvedAudioEndFrame =
    typeof rawAudioDurationSec === "number" && Number.isFinite(rawAudioDurationSec) && rawAudioDurationSec > 0
      ? Math.min(durationInFrames, Math.ceil(rawAudioDurationSec * fps))
      : Math.max(1, durationInFrames - Math.round(2.5 * fps));

  // Module 5.2: Single global continuous word-exact karaoke timeline (ZERO dropped words across beat cuts!)
  const globalKaraokeWords = useMemo(
    () =>
      useCollageCaptions
        ? buildGlobalWordTimeline(
            effectiveScenes,
            effectiveTimings.scenes,
            effectiveTimings.words || [],
            fps,
            isLandscape ? resolvedAudioEndFrame : durationInFrames,
          )
        : [],
    [useCollageCaptions, effectiveScenes, effectiveTimings, fps, isLandscape, resolvedAudioEndFrame, durationInFrames],
  );
  const globalHighlightWords = useMemo(
    () =>
      Array.from(
        new Set(
          effectiveScenes.flatMap((sc) => [
            ...(sc.highlight_words ?? []),
            ...(sc.highlightWords ?? []),
          ]).filter((w) => w && w.length >= 2),
        ),
      ),
    [effectiveScenes],
  );
  const outroStingFrames = isLandscape
    ? Math.min(
        Math.round(2.5 * fps),
        Math.max(Math.round(1.5 * fps), durationInFrames - resolvedAudioEndFrame),
      )
    : 0;
  const outroStingStart = Math.max(0, durationInFrames - outroStingFrames);

  return (
    <ThemeProvider themeId={resolvedThemeId} channelHandle={resolvedHandle}>
      <AbsoluteFill
        style={{
          backgroundColor: ATHAR_MOTION_PALETTE.obsidian,
          WebkitFontSmoothing: "antialiased",
          MozOsxFontSmoothing: "grayscale",
          textRendering: "optimizeLegibility",
        }}
      >
        <AudioRig
          voiceSrc={voiceSrc}
          scenes={hydratedScenes}
          timings={effectiveTimings}
          musicDropSec={effectiveMusicDropSec}
          silenceDropWindow={silence_drop_window ?? script.silence_drop_window ?? null}
          wordTimingsManifest={wordTimingsManifest}
          enableAmbientDrone
          seamlessLoop={isSeamlessLoop}
        />

        <AbsoluteFill
          style={{
            zIndex: ATHAR_Z_INDEX.cardsAndData,
            transform: loopBridgeT > 0 ? `scale(${loopZoomScale.toFixed(4)})` : undefined,
            transformOrigin: "50% 42%",
          }}
        >
          <CaptionLayerProvider suppressInSceneCaptions reserveCaptionZone>
            <InfiniteDeskCamera
              slug={slug}
              scenes={effectiveScenes}
              timings={effectiveTimings}
              bookCoverPath={script.bookCoverPath ?? undefined}
              episodeTitle={script.title || "ملف أثر"}
              musicDropSec={effectiveMusicDropSec}
              viralSpinoffs={effectiveViralSpinoffs}
              collageMode={script.collage_engine !== false}
              voiceRms30fps={effectiveTimings.voice_rms_30fps ?? null}
              cinemaMotionBlurSamples={resolvedMotionBlurSamples}
            />
          </CaptionLayerProvider>
        </AbsoluteFill>

        {/* Zero-shift optical cut-point overlay:
            - Vertical Shorts: 7-frame warm-gold/amber anamorphic light leak (screen blend, peak 0.34, zero white flash)
            - Landscape master: crisp CutTransitionOverlay */}
        {useCollageCaptions && collageBeatTimeline.length > 1 ? (
          isLandscape ? (
            <CutTransitionOverlay slices={collageBeatTimeline} />
          ) : (
            <AnamorphicLightLeakOverlay slices={collageBeatTimeline} />
          )
        ) : null}

        {/* Single Unified Global Continuous Word-Exact Karaoke Layer (zIndex: 40):
            - Dark Paper-Collage mode uses GlobalKaraokeCaptions driven by ONE global word_timings stream
              so 100% of spoken words render cleanly across beat cuts with ZERO dropped words.
            - Suppressed strictly during exact active frames of `ArchivalDocStage`.
            - Legacy non-collage fallback preserves WordPopCaptionStage. */}
        {!hideBottomCaptionsForArchivalDoc ? (
          <AbsoluteFill
            data-layer="bottom-captions"
            data-suppressed-for-doc="false"
            style={{ pointerEvents: "none", zIndex: ATHAR_Z_INDEX.unifiedSubtitles }}
          >
            {/* Seamless full-bottom-anchored gradient scrim on 9:16 Shorts (ZERO horizontal seam at 16%);
                16:9 keeps static_caption_scrim_16x9.png anchored at bottom: 0. Strictly OFF HeroKineticTypeStage & ArchivalDocStage! */}
            {useCollageCaptions && !hideBottomCaptionsForArchivalDoc ? (
              isLandscape ? (
                <SafeImg
                  src="assets/static_caption_scrim_16x9.png"
                  alt=""
                  fallback={null}
                  aria-hidden
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    width: "100%",
                    height: 300,
                    objectFit: "cover",
                    pointerEvents: "none",
                    zIndex: 0,
                  }}
                />
              ) : (
                <div
                  data-layer="seamless-caption-scrim"
                  aria-hidden
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: "46%",
                    background:
                      "linear-gradient(to top, rgba(10,12,16,0.82) 0%, rgba(10,12,16,0.68) 42%, rgba(10,12,16,0.28) 72%, rgba(10,12,16,0) 100%)",
                    pointerEvents: "none",
                    zIndex: 0,
                  }}
                />
              )
            ) : null}
            {useCollageCaptions ? (
              isLandscape ? (
                <GlobalKaraokeCaptions
                  globalWords={globalKaraokeWords}
                  highlightWords={globalHighlightWords}
                  accent={activeCollageSlice?.accent ?? "gold"}
                />
              ) : (
                <WordSyncedCaptions
                  globalWords={globalKaraokeWords}
                  highlightWords={globalHighlightWords}
                  accent={activeCollageSlice?.accent ?? "gold"}
                />
              )
            ) : (
              effectiveScenes.map((sc, idx) => {
                const st =
                  effectiveTimings.scenes.find((t) => t.sceneId === sc.id) ??
                  effectiveTimings.scenes[idx];
                if (!st) return null;
                const captionDisplayText = cleanSceneCaption(sc);
                if (
                  !shouldRenderBottomCaptionScene({
                    isLandscape,
                    useCollageCaptions,
                    stageKind: activeCollageSlice?.stageKind ?? null,
                    isClosingQuestion: activeCollageSlice?.isClosingQuestion,
                    scene: sc,
                    displayText: captionDisplayText,
                  })
                ) {
                  return null;
                }

                const isLast = idx === effectiveScenes.length - 1;
                const nextSc = effectiveScenes[idx + 1];
                const nextSt = nextSc
                  ? effectiveTimings.scenes.find((t) => t.sceneId === nextSc.id) ??
                    effectiveTimings.scenes[idx + 1]
                  : undefined;
                const naturalEnd = isLandscape
                  ? (isLast ? resolvedAudioEndFrame : Math.min(resolvedAudioEndFrame, nextSt?.startFrame ?? st.endFrame))
                  : isLast
                    ? durationInFrames
                    : nextSt
                      ? nextSt.startFrame
                      : st.startFrame + st.durationFrames;
                const seqDur = Math.max(1, naturalEnd - st.startFrame);
                if (seqDur <= 1) return null;

                const sceneWords = (effectiveTimings.words || []).filter((w) => w.sceneId === sc.id);
                const sceneHighlightPhrase = [
                  sc.highlightPhrase,
                  sc.strikeWord,
                  sc.hookKeyword,
                  script.timeline_map?.[idx]?.highlighted_phrase,
                ]
                  .filter(Boolean)
                  .join(" ");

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
                      subtitleVariant="documentary"
                      displayText={captionDisplayText}
                      sceneWords={sceneWords}
                      wordTimings={sc.word_timings ?? st.word_timings}
                      sceneId={sc.id}
                      sceneStartFrame={st.startFrame}
                      sceneDurationFrames={seqDur}
                      highlightWords={sc.highlightWords}
                      highlightedPhrase={sceneHighlightPhrase || undefined}
                      fontRole="body"
                      fontSize={isLandscape ? 36 : captionDisplayText.split(/\s+/).filter(Boolean).length > 8 ? 48 : 54}
                    />
                  </Sequence>
                );
              })
            )}
          </AbsoluteFill>
        ) : null}

        {loopBridgeT > 0.001 ? (
          <AbsoluteFill
            style={{
              pointerEvents: "none",
              zIndex: ATHAR_Z_INDEX.unifiedSubtitles + 2,
              opacity: loopBridgeT * 0.56,
              background: [
                `radial-gradient(ellipse 72% 62% at 50% 42%, ${ATHAR_PALETTE.goldSoft} 0%, ${ATHAR_PALETTE.charcoal} 82%)`,
                `linear-gradient(180deg, rgba(9, 9, 11, 0.35) 0%, rgba(9, 9, 11, 0.72) 100%)`,
              ].join(", "),
            }}
          />
        ) : null}

        {/* Center-Safe Discreet Brand Watermark ("أثر") — landscape YouTube only (100% clean vertical Shorts) */}
        {isLandscape ? <AtharWatermark text="أثر" opacity={0.28} /> : null}

        <ChapterTransitionCard
          scenes={script.scenes}
          sceneTimings={effectiveTimings.scenes}
          explicitChapters={script.chapters}
        />

        {/* Hard-locked 2.5s YouTube Athar Brand Outro Sting right after narration completes */}
        {isLandscape && outroStingFrames > 0 ? (
          <Sequence
            from={outroStingStart}
            durationInFrames={outroStingFrames}
            name="Youtube-End-Sting-Outro"
          >
            <AbsoluteFill
              style={{
                backgroundColor: "#0A0B0D",
                backgroundImage:
                  "radial-gradient(circle at 50% 46%, rgba(201, 168, 106, 0.16) 0%, #0A0B0D 72%)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 18,
                zIndex: ATHAR_Z_INDEX.brandBadge + 8,
              }}
            >
              <div
                style={{
                  fontFamily: ARABIC_FONT_FAMILIES.accent,
                  fontSize: 92,
                  fontWeight: 700,
                  color: ATHAR_PALETTE.editorialInk,
                  textShadow: "0 12px 36px rgba(0,0,0,0.85)",
                }}
              >
                أَثَر
              </div>
              <div
                style={{
                  width: 140,
                  height: 3,
                  borderRadius: 99,
                  background: `linear-gradient(90deg, ${ATHAR_PALETTE.redInk}, ${ATHAR_PALETTE.gold})`,
                }}
              />
              <div
                dir="ltr"
                style={{
                  unicodeBidi: "isolate",
                  fontFamily: ARABIC_FONT_FAMILIES.body,
                  fontSize: 22,
                  fontWeight: 700,
                  letterSpacing: "0.1em",
                  color: ATHAR_PALETTE.gold,
                }}
              >
                {resolvedHandle}
              </div>
            </AbsoluteFill>
          </Sequence>
        ) : null}

        <FilmAtmosphere voiceEnergy={voiceEnergy} />

        {fadeOutAlpha > 0.001 ? (
          <AbsoluteFill
            style={{
              backgroundColor: resolvedTheme.obsidian,
              opacity: fadeOutAlpha,
              pointerEvents: "none",
              zIndex: ATHAR_Z_INDEX.brandBadge + 10,
            }}
          />
        ) : null}
      </AbsoluteFill>
    </ThemeProvider>
  );
};

export const UniversalVideo: React.FC<UniversalVideoProps> = (props) => {
  if (props.audio_only_export === true) {
    return <AudioOnlyUniversalVideo {...props} />;
  }
  return <FullUniversalVideo {...props} />;
};
