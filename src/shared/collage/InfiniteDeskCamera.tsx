import React, { useMemo } from "react";
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import { CameraRig } from "../../motion/CameraRig";
import { CinemaAtmosphere } from "../../motion/CinemaAtmosphere";
import { LivingCanvas } from "../../motion/LivingCanvas";
import { MotionBeatStage } from "../../motion/MotionBeatStage";
import { ATHAR_MOTION_PALETTE, type MotionBeatSpec, type ViralSpinoffBound } from "../../motion/palette";
import { VoiceOscilloscope } from "../../motion/PaperElements";
import { SilenceToRevealIntro } from "../../motion/SilenceToRevealIntro";
import {
  CollageBeatRenderer,
  buildCollageBeatTimeline,
  DarkPaperCanvas,
  extractAssetDedupKey,
  PaperCollageChrome,
  shouldUseDarkPaperCollage,
} from "./collage-engine";
import { SceneRenderer, resolveSceneAssetPaths } from "./SceneArchetypes";
import { YoutubeWidescreenScene } from "./YoutubeWidescreenScene";
import type { DeskPosition, VideoSceneSpec, VideoTimings } from "./types";

export const getSceneDeskPositions = (
  scenes: VideoSceneSpec[],
  _isLandscape = false,
): DeskPosition[] =>
  scenes.map((scene) => ({
    x: scene.deskPosition?.x ?? 0,
    y: scene.deskPosition?.y ?? 0,
    rotation: 0,
    scale: 1,
  }));

export interface InfiniteDeskCameraProps {
  slug: string;
  scenes: VideoSceneSpec[];
  timings: VideoTimings;
  bookCoverPath?: string;
  episodeTitle?: string;
  musicDropSec?: number | null;
  viralSpinoffs?: ViralSpinoffBound[];
  collageMode?: boolean;
  /** Real 30fps vocal RMS envelope from `prosody_cuts.py` for VoiceOscilloscope */
  voiceRms30fps?: ReadonlyArray<number> | null;
  /** Real 180° shutter motion-blur samples (`6` default for vertical Shorts, `1` for fast preview / landscape). */
  cinemaMotionBlurSamples?: number;
}

const isSceneInSpinoff = (
  scene: VideoSceneSpec,
  startSec: number,
  endSec: number,
  viralSpinoffs?: ViralSpinoffBound[],
): boolean => {
  if (scene.clip_worthy === true) return true;
  if (!viralSpinoffs || viralSpinoffs.length === 0) return false;
  return viralSpinoffs.some(
    (sp) =>
      (Array.isArray(sp.scene_ids) && sp.scene_ids.includes(scene.id)) ||
      (sp.end_sec > startSec && sp.start_sec < endSec),
  );
};

/**
 * Continuous Cinematic Documentary Camera Stage (replaces static taped-card desk grid).
 * - Always-active `LivingCanvas` world underneath every scene (ZERO dead black voids)
 * - Continuous `CameraRig` virtual pan, zoom, subtle tilt, shock micro-shake & opaque `0.75-0.85s` cross-transitions
 * - Automatic `SilenceToRevealIntro` cold-open for `silence_intro: true` scenes synced to `music_drop_sec`
 * - Automatic `MotionBeatStage` playback whenever Prompt 1 `motion_beats[]` are present
 * - Zero transparent ghost bleed between consecutive scenes
 */
export const InfiniteDeskCamera: React.FC<InfiniteDeskCameraProps> = ({
  slug,
  scenes,
  timings,
  bookCoverPath,
  episodeTitle = "ملف أثر",
  musicDropSec = null,
  viralSpinoffs,
  collageMode,
  voiceRms30fps = null,
  cinemaMotionBlurSamples,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const effectiveMotionBlurSamples = isLandscape
    ? 1
    : Math.max(1, Math.min(12, Math.round(cinemaMotionBlurSamples ?? 6)));
  const useCollage = collageMode ?? shouldUseDarkPaperCollage(scenes);

  const collageTimeline = useMemo(
    () =>
      useCollage
        ? buildCollageBeatTimeline(scenes, timings, safeFps, durationInFrames, {
            isVertical: !isLandscape,
          })
        : [],
    [useCollage, scenes, timings, safeFps, durationInFrames, isLandscape],
  );

  const sceneTimings = useMemo(() => {
    const map = new Map<string, (typeof timings.scenes)[number]>();
    for (const s of timings?.scenes ?? []) map.set(s.sceneId, s);
    const totalEstimated = Math.max(
      1,
      scenes.reduce((sum, s) => sum + (s.estimatedDurationSec ?? 8), 0),
    );
    let cursorFrame = 0;
    return scenes.map((sc, idx) => {
      const found = map.get(sc.id);
      if (found) return found;
      const weight = (sc.estimatedDurationSec ?? 8) / totalEstimated;
      const startFrame = cursorFrame;
      const endFrame =
        idx === scenes.length - 1
          ? durationInFrames
          : Math.min(
              durationInFrames,
              Math.max(
                startFrame + Math.max(15, Math.round(safeFps)),
                Math.round(startFrame + weight * durationInFrames),
              ),
            );
      cursorFrame = endFrame;
      return {
        sceneId: sc.id,
        startMs: Math.round((startFrame / safeFps) * 1000),
        endMs: Math.round((endFrame / safeFps) * 1000),
        startFrame,
        endFrame,
        durationFrames: Math.max(1, endFrame - startFrame),
        wordCount: (sc.display_text || sc.displayText || "").split(/\s+/).filter(Boolean).length,
      };
    });
  }, [scenes, timings, safeFps, durationInFrames]);

  const chapterMeta = useMemo(() => {
    let currentChapterNum = 0;
    let prevTitle = "";
    return scenes.map((sc, idx) => {
      const rawTitle = (sc.chapterTitle || "").trim();
      const explicitStart = Boolean(sc.isChapterStart);
      const changedTitle = rawTitle.length > 0 && rawTitle !== prevTitle;
      const isChapterStart =
        explicitStart || changedTitle || (isLandscape && idx === 0 && rawTitle.length > 0);
      if (isChapterStart) {
        currentChapterNum = sc.chapterNumber ?? currentChapterNum + 1;
      }
      if (rawTitle) prevTitle = rawTitle;
      return {
        chapterNumber: sc.chapterNumber ?? (currentChapterNum > 0 ? currentChapterNum : undefined),
        chapterTitle: rawTitle || prevTitle || undefined,
        isChapterStart,
      };
    });
  }, [scenes, isLandscape]);

  const activeCollageIdx = useCollage
    ? (() => {
        const hit = collageTimeline.findIndex((sl) => frame >= sl.startFrame && frame < sl.endFrame);
        if (hit >= 0) return hit;
        if (collageTimeline.length === 0) return 0;
        return frame >= collageTimeline[collageTimeline.length - 1].endFrame
          ? collageTimeline.length - 1
          : 0;
      })()
    : 0;
  const activeCollageSlice = useCollage ? collageTimeline[activeCollageIdx] ?? collageTimeline[0] : null;
  const stationStartFrame = (() => {
    if (!activeCollageSlice) return 0;
    const lbl = activeCollageSlice.stationLabel;
    for (let i = activeCollageIdx; i >= 0; i -= 1) {
      if (i === 0 || collageTimeline[i - 1].stationLabel !== lbl) {
        return collageTimeline[i].startFrame;
      }
    }
    return 0;
  })();

  if (useCollage && collageTimeline.length > 0 && activeCollageSlice) {
    const activeScene = activeCollageSlice.scene;
    const resolvedFallback = resolveSceneAssetPaths(slug, activeScene, bookCoverPath);
    const activeSceneWords = (timings.words || []).filter((w) => w.sceneId === activeScene.id);
    const hasCustomChartBeat =
      Array.isArray(activeScene.motion_beats) &&
      activeScene.motion_beats.some(
        (b) =>
          b.visual_mode === "crash_curve" ||
          b.visual_mode === "divergence_chart" ||
          b.visual_mode === "animated_scale" ||
          b.visual_mode === "flow_arrows",
      ) &&
      !activeCollageSlice.cutoutUrl &&
      !activeCollageSlice.videoUrl;

    const isProgrammaticMotionStage =
      !hasCustomChartBeat &&
      (activeCollageSlice.stageKind === "hero_kinetic" ||
        activeCollageSlice.stageKind === "gauge_barrier" ||
        activeCollageSlice.stageKind === "vector_prism" ||
        activeCollageSlice.stageKind === "split_wipe");

    return (
      <AbsoluteFill
        data-component="InfiniteDeskCamera"
        data-engine="dark-paper-collage"
        style={{ backgroundColor: "#0E1014", overflow: "hidden" }}
      >
        <DarkPaperCanvas
          accent={activeCollageSlice.accent}
          bgBlurUrl={activeCollageSlice.bgBlurUrl}
          suppressVignette={isProgrammaticMotionStage}
        >
          {(() => {
            const slice = activeCollageSlice;
            const bIdx = activeCollageIdx;
            const prevSlice = bIdx > 0 ? collageTimeline[bIdx - 1] : null;
            const prevAssetKeys = prevSlice
              ? [
                  extractAssetDedupKey(prevSlice.videoUrl),
                  extractAssetDedupKey(prevSlice.mediaUrl),
                  extractAssetDedupKey(prevSlice.cutoutUrl),
                ].filter(Boolean)
              : [];
            return (
              <Sequence
                key={slice.id}
                from={slice.startFrame}
                durationInFrames={slice.durationFrames}
                layout="none"
                name={`CollageBeat-${slice.id}`}
              >
                {hasCustomChartBeat ? (
                  <MotionBeatStage
                    beats={slice.scene.motion_beats as MotionBeatSpec[]}
                    sceneStartSec={slice.startFrame / safeFps}
                    sceneDurationFrames={slice.durationFrames}
                    displayText={slice.scene.display_text || slice.scene.displayText || ""}
                    imageSrc={slice.mediaUrl || resolvedFallback.backdrop || resolvedFallback.heroCutout || undefined}
                    videoSrc={slice.videoUrl || undefined}
                    focalPoint={slice.scene.focalPoint ?? slice.scene.focal_point}
                    clipSafe={isLandscape && isSceneInSpinoff(slice.scene, slice.startFrame / safeFps, slice.endFrame / safeFps, viralSpinoffs)}
                    seedKey={`${slug}-${slice.id}`}
                    isFirstScene={bIdx === 0}
                    musicDropFrame={null}
                  />
                ) : (
                  <CollageBeatRenderer
                    slice={slice}
                    beatGlobalIndex={bIdx}
                    sceneWords={activeSceneWords}
                    fps={safeFps}
                    fallbackMediaUrl={resolvedFallback.heroCutout || resolvedFallback.backdrop || null}
                    prevAssetKeys={prevAssetKeys}
                    prevCarryTransition={prevSlice?.carryTransition ?? "cut_on_motion"}
                    voiceRms30fps={voiceRms30fps}
                    motionBlurSamples={effectiveMotionBlurSamples}
                  />
                )}
              </Sequence>
            );
          })()}
        </DarkPaperCanvas>

        {/* Deterministic warm-gold/ivory bokeh dust atmosphere across all vertical Short scenes (under captions) */}
        {!isLandscape ? (
          <CinemaAtmosphere
            moteCount={16}
            seedKey={`athar-bokeh-${slug}`}
          />
        ) : null}

        {/* Persistent Documentary Chrome (landscape YouTube master ONLY — 100% decluttered vertical Shorts) */}
        {isLandscape ? (
          <>
            <PaperCollageChrome
              episodeTitle={episodeTitle}
              narrationContext={scenes.map((s) => s.display_text || s.displayText || s.narration || "").join(" ")}
              stationLabel={activeCollageSlice.stationLabel}
              accent={activeCollageSlice.accent}
              stationChangeFrame={stationStartFrame}
            />
            <VoiceOscilloscope
              voiceRms30fps={voiceRms30fps}
              isWordActive={activeSceneWords.some((w) => frame >= w.startFrame && frame <= w.endFrame)}
              widthPx={260}
              heightPx={26}
              style={{
                position: "absolute",
                top: 82,
                left: "50%",
                transform: "translate3d(-50%, 0px, 0px)",
                zIndex: 43,
                opacity: 0.84,
              }}
            />
          </>
        ) : null}
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      data-component="InfiniteDeskCamera"
      style={{
        backgroundColor: ATHAR_MOTION_PALETTE.obsidian,
        overflow: "hidden",
      }}
    >
      {/* Persistent Living World Canvas underneath transitions so NO dead black flash can appear */}
      <LivingCanvas
        mood="obsidian"
        durationFrames={durationInFrames}
        seedKey={`${slug}-global-world`}
      />

      {scenes.map((scene, idx) => {
        const timing = sceneTimings[idx];
        const isLastScene = idx === scenes.length - 1;
        const nextTiming = sceneTimings[idx + 1];
        const sequenceFrom = timing.startFrame;
        const contiguousEndFrame = isLastScene
          ? Math.max(timing.endFrame, durationInFrames)
          : nextTiming
            ? Math.max(timing.startFrame + 1, nextTiming.startFrame)
            : timing.endFrame;
        const sequenceDuration = Math.max(1, contiguousEndFrame - sequenceFrom);

        if (frame < sequenceFrom || frame >= contiguousEndFrame) {
          return null;
        }

        const sceneWords = (timings.words || []).filter((w) => w.sceneId === scene.id);
        const effectiveScene =
          !scene.word_timings && timing?.word_timings
            ? { ...scene, word_timings: timing.word_timings }
            : scene;
        const resolvedAssets = resolveSceneAssetPaths(slug, effectiveScene, bookCoverPath);
        const sceneStartSec = sequenceFrom / safeFps;
        const sceneEndSec = contiguousEndFrame / safeFps;
        const clipSafe = isLandscape && isSceneInSpinoff(scene, sceneStartSec, sceneEndSec, viralSpinoffs);
        const chapterInfo = chapterMeta[idx];

        const videoSrc =
          scene.video_url ||
          scene.videoUrl ||
          scene.backgroundVideo ||
          scene.brollUrl ||
          undefined;
        const imageSrc =
          resolvedAssets.backdrop ||
          resolvedAssets.heroCutout ||
          scene.mediaPath ||
          scene.imageUrl ||
          scene.mediaUrl ||
          scene.photoUrl ||
          scene.backgroundImage ||
          undefined;

        const hasPrompt1Beats =
          Array.isArray(scene.motion_beats) && scene.motion_beats.length > 0;
        const isSilenceColdOpen =
          idx === 0 &&
          (scene.silence_intro === true ||
            (typeof musicDropSec === "number" && musicDropSec > 0.35 && musicDropSec < sceneEndSec));
        const resolvedDropSec =
          typeof musicDropSec === "number" && musicDropSec > 0.25
            ? musicDropSec
            : Math.min(sceneEndSec - 0.5, Math.max(1.5, sceneEndSec * 0.65));
        const dropLocalFrame =
          typeof musicDropSec === "number" && musicDropSec >= sceneStartSec && musicDropSec <= sceneEndSec
            ? Math.round((musicDropSec - sceneStartSec) * safeFps)
            : null;

        const renderSceneBody = () => {
          if (isSilenceColdOpen) {
            const introWordTimings = sceneWords.map((w) => ({
              word: w.word,
              startSec: Math.max(0, w.startMs / 1000 - sceneStartSec),
              endSec: Math.max(0, w.endMs / 1000 - sceneStartSec),
            }));
            return (
              <SilenceToRevealIntro
                displayText={scene.display_text || scene.displayText || scene.narration || ""}
                musicDropSec={resolvedDropSec}
                wordTimings={introWordTimings.length > 0 ? introWordTimings : undefined}
                shockWords={scene.highlightWords}
                revealImageSrc={imageSrc}
                revealVideoSrc={videoSrc}
                focalPoint={scene.focalPoint ?? scene.focal_point}
                clipSafe={clipSafe}
                revealChildren={
                  hasPrompt1Beats ? (
                    <MotionBeatStage
                      beats={scene.motion_beats as MotionBeatSpec[]}
                      sceneStartSec={sceneStartSec}
                      sceneDurationFrames={sequenceDuration}
                      displayText={scene.display_text || scene.displayText || ""}
                      imageSrc={imageSrc}
                      videoSrc={videoSrc}
                      focalPoint={scene.focalPoint ?? scene.focal_point}
                      clipSafe={clipSafe}
                      seedKey={`${slug}-${scene.id}`}
                      isFirstScene
                      musicDropFrame={dropLocalFrame}
                    />
                  ) : null
                }
              />
            );
          }

          if (hasPrompt1Beats) {
            return (
              <MotionBeatStage
                beats={scene.motion_beats as MotionBeatSpec[]}
                sceneStartSec={sceneStartSec}
                sceneDurationFrames={sequenceDuration}
                displayText={scene.display_text || scene.displayText || scene.narration || ""}
                imageSrc={imageSrc}
                videoSrc={videoSrc}
                focalPoint={scene.focalPoint ?? scene.focal_point}
                clipSafe={clipSafe}
                seedKey={`${slug}-${scene.id}`}
                isFirstScene={idx === 0}
                musicDropFrame={dropLocalFrame}
              />
            );
          }

          // Upgraded fallback for legacy episodes lacking `motion_beats[]`
          return (
            <CameraRig
              durationFrames={sequenceDuration}
              seedKey={`${slug}-${scene.id}`}
              panMode={idx % 2 === 0 ? "push_in" : "drift"}
              isFirstScene={idx === 0}
              transitionSec={0.78}
              musicDropFrame={dropLocalFrame}
            >
              {isLandscape ? (
                <YoutubeWidescreenScene
                  slug={slug}
                  scene={effectiveScene}
                  sceneIndex={idx}
                  sceneStartFrame={sequenceFrom}
                  sceneDurationFrames={sequenceDuration}
                  sceneWords={sceneWords}
                  resolvedAssets={resolvedAssets}
                  chapterNumber={chapterInfo?.chapterNumber}
                  chapterTitle={chapterInfo?.chapterTitle}
                  isChapterStart={chapterInfo?.isChapterStart}
                />
              ) : (
                <SceneRenderer
                  slug={slug}
                  scene={effectiveScene}
                  sceneIndex={idx}
                  sceneStartFrame={sequenceFrom}
                  sceneDurationFrames={sequenceDuration}
                  sceneWords={sceneWords}
                  resolvedAssets={resolvedAssets}
                />
              )}
            </CameraRig>
          );
        };

        return (
          <Sequence
            key={scene.id}
            from={sequenceFrom}
            durationInFrames={sequenceDuration}
            layout="none"
            name={scene.id}
          >
            {renderSceneBody()}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
