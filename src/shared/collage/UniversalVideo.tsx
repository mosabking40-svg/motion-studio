import React, { useMemo } from "react";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import type { CalculateMetadataFunction } from "remotion";
import { AbsoluteFill, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BRAND_CONFIG, resolvePlatformFps } from "../../config/brand";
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
import { YoutubeChaptersBar, ChapterBumperOverlay } from "./YoutubeChaptersBar";
import { ATHAR_LOCKS, ATHAR_PALETTE, ATHAR_SAFE_ZONES, ATHAR_Z_INDEX } from "../../visual_engine/theme";
import { enrichTrackAVisualScenes } from "../../visual_engine/verticalRtlAdapter";
import { normalizeTimingsToFps } from "./timingUtils";
import type { SceneTiming, UniversalVideoProps, VideoTimings } from "./types";

/**
 * Clean visual hold tail (+15 frames / 0.5s baseline) added strictly to Track-A
 * composition timeline duration after narration ends so the final spoken syllable
 * never clips in muxing/encoding, without modifying any audio track or props.
 */
export const TRACK_A_VISUAL_TAIL_HOLD_FRAMES = 15;

export const computeTrackADurationWithVisualTail = (
  baseDurationFrames: number,
  tailHoldFrames = TRACK_A_VISUAL_TAIL_HOLD_FRAMES,
): number =>
  Math.max(1, Math.round(baseDurationFrames) + Math.max(0, Math.round(tailHoldFrames)));

export const isTrackARetentionEnabled = (
  props: Pick<UniversalVideoProps, "use_retention_engine" | "script">,
): boolean => (props.use_retention_engine ?? props.script?.use_retention_engine) === true;

/**
 * Computes exact composition dimensions (9:16 TikTok/Reels/Shorts @ 60fps vs 16:9 YouTube @ 30fps default)
 * and FPS-locked duration from actual voice.mp3 audio + outro tail, plus +15f visual tail hold.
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

  try {
    const audioUrl = staticFile(`assets/${props.slug}/voice.mp3`);
    const audioSeconds = await getAudioDurationInSeconds(audioUrl);
    if (Number.isFinite(audioSeconds) && audioSeconds > 0) {
      const actualMasteredAudioMs = audioSeconds * 1000;
      const audioDerivedFrames = Math.ceil(((actualMasteredAudioMs + (isSeamlessVertical ? 0 : tailBufferMs)) / 1000) * fps);
      durationInFrames = Math.max(durationInFrames, audioDerivedFrames);
      hasRealAudio = true;
    }
  } catch {
    // Fallback gracefully to timings.json or targetDurationSec when voice.mp3 is not yet generated
  }

  if (!hasRealAudio && (!durationInFrames || durationInFrames < Math.round(2 * fps))) {
    const estimatedSec = (props.script?.scenes ?? []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec ?? 8),
      0,
    );
    const desiredSec = targetSec && targetSec > 0 ? targetSec : estimatedSec;
    durationInFrames = Math.max(Math.round(8 * fps), Math.ceil(desiredSec * fps) + outroTailFrames);
  }

  let finalFrames = computeTrackADurationWithVisualTail(durationInFrames);
  const probedAudioSec =
    props.probedAudioDurationSec ?? props.script?.probedAudioDurationSec;
  if (typeof probedAudioSec === "number" && Number.isFinite(probedAudioSec) && probedAudioSec > 0) {
    finalFrames = Math.max(
      finalFrames,
      Math.ceil(probedAudioSec * fps) + TRACK_A_VISUAL_TAIL_HOLD_FRAMES,
    );
  }
  const lockedExplicit = props.lockedTotalFrames ?? props.script?.lockedTotalFrames;
  if (typeof lockedExplicit === "number" && Number.isFinite(lockedExplicit) && lockedExplicit > 0) {
    finalFrames = Math.max(finalFrames, Math.ceil(lockedExplicit));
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
 * for both 9:16 Shorts (60 FPS) & 16:9 YouTube (30 FPS / optional 60 FPS).
 */
export const UniversalVideo: React.FC<UniversalVideoProps> = ({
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
  script,
  timings,
}) => {
  void _propFps;
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const voiceSrc = `assets/${slug}/voice.mp3`;
  const voiceEnergy = useVoiceEnergy(voiceSrc);
  const resolvedThemeId = theme ?? script?.theme ?? "power";
  const resolvedTheme = resolveTheme(resolvedThemeId);
  const resolvedHandle = channel_handle ?? script?.channel_handle ?? BRAND_CONFIG.channelHandle;

  const effectiveTimings = useMemo(() => {
    if (timings && Array.isArray(timings.scenes) && timings.scenes.length > 0) {
      return normalizeTimingsToFps(timings, fps, durationInFrames);
    }
    return buildScaledFallbackTimings(
      { slug, platform, theme: resolvedThemeId, targetDurationSec, script, timings },
      durationInFrames,
      fps,
    );
  }, [slug, platform, resolvedThemeId, targetDurationSec, script, timings, durationInFrames, fps]);

  const retentionEnabled = isTrackARetentionEnabled({
    use_retention_engine,
    script,
  });
  const effectiveScenes = useMemo(() => {
    if (!retentionEnabled) {
      return script.scenes;
    }
    return enrichTrackAVisualScenes(script.scenes, {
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
    script.scenes,
    script?.book_title_ar,
    script?.author_ar,
    isLandscape,
    fps,
    effectiveTimings.scenes,
    slug,
  ]);

  const isSeamlessLoop = !isLandscape
    ? (seamless_loop ?? script?.seamless_loop ?? effectiveTimings.seamlessLoop ?? true) !== false
    : Boolean(
        seamless_loop ??
          script?.seamless_loop ??
          ((production_mode ?? script?.production_mode) === "loop_shock_15s" || effectiveTimings.seamlessLoop),
      );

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

  // Pavlovian Frame-0 rubber ink-stamp entrance (stiffness: 190, scale 1.45 -> 1.0)
  const resolvedFileNum = file_number ?? script?.file_number;
  const cleanSceneCaption = (sc: (typeof script.scenes)[number]): string => {
    const raw =
      (typeof sc.narration_text === "string" && sc.narration_text.trim()) ||
      (typeof sc.narration === "string" && sc.narration.trim()) ||
      sc.displayText ||
      "";
    return /[\u0600-\u06FF]/.test(raw) ? raw.replace(/\?+/g, "؟").trim() : raw.trim();
  };
  const stampEntrance = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: ATHAR_LOCKS.frameZeroStampStiffness },
  });
  const stampScale = interpolate(
    stampEntrance,
    [0, 1],
    [ATHAR_LOCKS.frameZeroStampScaleStart, ATHAR_LOCKS.frameZeroStampScaleEnd],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const fileBadgeLabel =
    resolvedFileNum && resolvedFileNum > 0
      ? `ملف أَثَر #${String(resolvedFileNum).padStart(2, "0")}`
      : "ملف أَثَر";

  // Seamless 18-Frame Loop Bridge (strictly post-audio visual transition back to Frame 0 atmosphere)
  const loopBridgeFrames = ATHAR_LOCKS.loopBridgeFrames;
  const rawAudioDurationSec =
    script?.probedAudioDurationSec ??
    (effectiveTimings.audioDurationMs > 0 ? effectiveTimings.audioDurationMs / 1000 : undefined);
  const audioEndFrame =
    typeof rawAudioDurationSec === "number" && Number.isFinite(rawAudioDurationSec) && rawAudioDurationSec > 0
      ? Math.ceil(rawAudioDurationSec * fps)
      : Math.max(0, durationInFrames - TRACK_A_VISUAL_TAIL_HOLD_FRAMES);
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

  return (
    <ThemeProvider themeId={resolvedThemeId} channelHandle={resolvedHandle}>
      <AbsoluteFill
        style={{
          backgroundColor: ATHAR_PALETTE.charcoal,
          WebkitFontSmoothing: "antialiased",
          MozOsxFontSmoothing: "grayscale",
          textRendering: "optimizeLegibility",
        }}
      >
        <AudioRig
          voiceSrc={voiceSrc}
          scenes={script.scenes}
          timings={effectiveTimings}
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
          <CaptionLayerProvider suppressInSceneCaptions={!isLandscape} reserveCaptionZone={!isLandscape}>
            <InfiniteDeskCamera
              slug={slug}
              scenes={effectiveScenes}
              timings={effectiveTimings}
              bookCoverPath={script.bookCoverPath ?? undefined}
            />
          </CaptionLayerProvider>
        </AbsoluteFill>

        {/* Single Unified Subtitle Layer (zIndex: 40) inside 9:16 safe bounds (top 140, bottom 340, inline 60) */}
        {!isLandscape ? (
          <AbsoluteFill style={{ pointerEvents: "none", zIndex: ATHAR_Z_INDEX.unifiedSubtitles }}>
            {script.scenes.map((sc, idx) => {
              const st = effectiveTimings.scenes[idx];
              if (!st) return null;
              const tpl = (sc.template || "").trim().toLowerCase();
              const arch = (sc.archetype || sc.type || "").trim();
              const captionDisplayText = cleanSceneCaption(sc);
              const quoteTextNorm = normalizeArabicToken(sc.quoteText || captionDisplayText);
              const displayNorm = normalizeArabicToken(captionDisplayText);
              const isCenteredPeakQuote =
                (tpl === "peak_quote" || arch === "peak_quote") &&
                (!sc.quoteText || quoteTextNorm === displayNorm);
              const isCenteredSignatureOutro =
                (arch === "signature-outro" || arch === "SignatureOutroScene") &&
                tpl !== "comparison" &&
                tpl !== "stat_timeline" &&
                tpl !== "pause_dossier" &&
                (!sc.quoteText || quoteTextNorm === displayNorm);
              if (isCenteredPeakQuote || isCenteredSignatureOutro) return null;

              const isLast = idx === script.scenes.length - 1;
              const nextSt = effectiveTimings.scenes[idx + 1];
              const seqDur = isLast
                ? Math.max(1, durationInFrames - st.startFrame)
                : nextSt
                  ? Math.max(1, nextSt.startFrame - st.startFrame)
                  : Math.max(1, st.durationFrames);
              const sceneWords = (effectiveTimings.words || []).filter((w) => w.sceneId === sc.id);
              const isBookCard =
                tpl === "book_reveal" || arch === "book-card" || arch === "BookCardScene";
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
                    displayText={captionDisplayText}
                    sceneWords={sceneWords}
                    wordTimings={sc.word_timings ?? st.word_timings}
                    sceneId={sc.id}
                    sceneStartFrame={st.startFrame}
                    sceneDurationFrames={seqDur}
                    highlightWords={sc.highlightWords}
                    highlightedPhrase={sceneHighlightPhrase || undefined}
                    fontRole={isBookCard ? "display" : "body"}
                    fontSize={captionDisplayText.split(/\s+/).filter(Boolean).length > 6 ? 64 : 68}
                  />
                </Sequence>
              );
            })}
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

        <ProgressWhisperBar
          sceneTimings={effectiveTimings.scenes}
          totalScenes={script.scenes.length}
          outroTailFrames={visualOutroTailFrames}
          scenes={script.scenes}
        />

        {/* Brand Identity & ملف أثر Dossier Badge Layer (zIndex: 50) inside safe margins */}
        <div
          dir="rtl"
          lang="ar"
          style={{
            position: "absolute",
            top: isLandscape ? 88 : ATHAR_SAFE_ZONES.trackA9x16.top,
            right: isLandscape ? YOUTUBE_SAFE_ZONE.right : ATHAR_SAFE_ZONES.trackA9x16.right,
            padding: isLandscape ? "5px 14px" : "6px 14px",
            borderRadius: 6,
            backgroundColor: "rgba(17, 17, 20, 0.90)",
            border: `2px solid ${ATHAR_PALETTE.redInk}`,
            borderRight: `4px solid ${ATHAR_PALETTE.gold}`,
            color: ATHAR_PALETTE.editorialInk,
            fontFamily: ARABIC_FONT_FAMILIES.body,
            fontSize: isLandscape ? 19 : 22,
            fontWeight: 700,
            boxShadow: "0 8px 20px rgba(0,0,0,0.65)",
            transform: `scale(${stampScale.toFixed(4)})`,
            opacity: Math.min(0.98, 0.4 + stampEntrance * 0.6),
            pointerEvents: "none",
            zIndex: ATHAR_Z_INDEX.brandBadge,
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
              zIndex: ATHAR_Z_INDEX.brandBadge + 10,
            }}
          />
        ) : null}
      </AbsoluteFill>
    </ThemeProvider>
  );
};
