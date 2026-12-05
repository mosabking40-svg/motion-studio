import React, { useMemo } from "react";
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { createNoise2D } from "simplex-noise";
import { getStopMotionStep } from "../../config/brand";
import { RedThreadConnector } from "./RedThreadConnector";
import { SceneTransitionOverlay, SceneTransitionWrapper, resolveSceneTransitionKind } from "./SceneTransitions";
import { SceneRenderer, resolveSceneAssetPaths } from "./SceneArchetypes";
import { useTheme } from "./ThemeContext";
import { YoutubeWidescreenScene } from "./YoutubeWidescreenScene";
import type { DeskPosition, VideoSceneSpec, VideoTimings } from "./types";

const AUTO_DESK_PRESETS: DeskPosition[] = [
  { x: 1550, y: 1500, rotation: 0, scale: 1 },
  { x: 3550, y: 1750, rotation: -3.2, scale: 1.03 },
  { x: 3750, y: 3550, rotation: 2.8, scale: 0.98 },
  { x: 1850, y: 4250, rotation: -2.4, scale: 1.04 },
  { x: 1450, y: 2950, rotation: 2.2, scale: 1.0 },
  { x: 2900, y: 2700, rotation: -1.8, scale: 1.02 },
];

export const getSceneDeskPositions = (
  scenes: VideoSceneSpec[],
  isLandscape = false,
): DeskPosition[] => {
  if (isLandscape) {
    return scenes.map((scene, idx) => {
      if (scene.deskPosition) {
        return {
          x: scene.deskPosition.x,
          y: scene.deskPosition.y,
          rotation: scene.deskPosition.rotation ?? 0,
          scale: scene.deskPosition.scale ?? 1,
        };
      }
      const col = idx % 2 === 0 ? 1500 : 4050;
      const row = 1400 + Math.floor(idx / 2) * 1550;
      return {
        x: col,
        y: row,
        rotation: idx % 2 === 0 ? -1.4 : 1.4,
        scale: 1,
      };
    });
  }

  return scenes.map((scene, idx) => {
    if (scene.deskPosition) {
      return {
        x: scene.deskPosition.x,
        y: scene.deskPosition.y,
        rotation: scene.deskPosition.rotation ?? 0,
        scale: scene.deskPosition.scale ?? 1,
      };
    }
    if (idx < AUTO_DESK_PRESETS.length) {
      return AUTO_DESK_PRESETS[idx];
    }
    const col = idx % 2 === 0 ? 1700 : 3600;
    const row = 1500 + Math.floor(idx / 2) * 1450;
    return {
      x: col,
      y: row,
      rotation: idx % 2 === 0 ? -2.5 : 2.5,
      scale: 1,
    };
  });
};

const seededNoise2D = (() => {
  let s = 1337;
  const rng = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  return createNoise2D(rng);
})();

interface CameraPose {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  driftX: number;
  driftY: number;
  travelProgress: number;
  loopBackProgress: number;
}

const computeCameraPose = (
  frame: number,
  fps: number,
  durationInFrames: number,
  nodes: DeskPosition[],
  sceneStarts: number[],
  outroTailFrames: number,
): CameraPose => {
  if (nodes.length === 0) {
    return {
      x: 0,
      y: 0,
      rotation: 0,
      scale: 1,
      driftX: 0,
      driftY: 0,
      travelProgress: 0,
      loopBackProgress: 0,
    };
  }

  let x = nodes[0].x;
  let y = nodes[0].y;
  let rotation = nodes[0].rotation ?? 0;
  let scale = nodes[0].scale ?? 1;
  let totalSegmentProgress = nodes.length === 1 ? 1 : 0;

  const panLeadFrames = Math.max(3, Math.round(0.18 * fps));
  for (let i = 1; i < nodes.length; i++) {
    const start = Math.max(0, (sceneStarts[i] ?? i * fps * 8) - panLeadFrames);
    const t = spring({
      frame: Math.max(0, frame - start),
      fps,
      config: { damping: 16, stiffness: 120, mass: 0.9 },
    });
    const prev = nodes[i - 1];
    const curr = nodes[i];
    x += (curr.x - prev.x) * t;
    y += (curr.y - prev.y) * t;
    rotation += ((curr.rotation ?? 0) - (prev.rotation ?? 0)) * t;
    scale += ((curr.scale ?? 1) - (prev.scale ?? 1)) * t;
    totalSegmentProgress += t;
  }

  // 0-1.5s Pattern Interrupt Snap Zoom right at frame 0 (fast punch settle synced to sub-bass impact)
  const snapSpring = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 250, mass: 0.72 },
  });
  const snapZoom = 1 + (1 - snapSpring) * 0.22;

  // Subtle kinetic landing zoom-punch when arriving on each subsequent scene card
  let scenePunch = 1;
  for (let i = 1; i < sceneStarts.length; i++) {
    const arriveStart = sceneStarts[i] ?? i * fps * 4;
    if (frame >= arriveStart && frame <= arriveStart + Math.round(0.65 * fps)) {
      const punch = spring({
        frame: Math.max(0, frame - arriveStart),
        fps,
        config: { damping: 14, stiffness: 190, mass: 0.75 },
      });
      scenePunch = Math.max(scenePunch, 1 + Math.sin(punch * Math.PI) * 0.032);
    }
  }

  // Smooth continuous documentary Dolly-In + handheld drift (fading to zero during outro settle)
  const step = getStopMotionStep(fps);
  const steppedFrame = Math.floor(frame / step) * step;
  const steppedSec = steppedFrame / Math.max(1, fps);
  const outroStart = Math.max(0, durationInFrames - Math.max(12, outroTailFrames));
  const outroFadeEnd = Math.max(
    outroStart + 1,
    Math.min(durationInFrames, outroStart + Math.max(2, Math.round(0.5 * fps))),
  );
  const outroSettleFade = interpolate(
    frame,
    [outroStart, outroFadeEnd],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const introRampEnd = Math.max(2, Math.round(0.35 * fps));
  const introRamp = interpolate(
    frame,
    [0, introRampEnd],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const activeMotionFactor = introRamp * outroSettleFade;

  const driftX = seededNoise2D(steppedSec * 0.9, 0) * 16 * activeMotionFactor;
  const driftY = seededNoise2D(0, steppedSec * 0.9) * 16 * activeMotionFactor;
  const driftRot = seededNoise2D(steppedSec * 0.72, 9.7) * 0.55 * activeMotionFactor;
  const gentleDolly =
    1 + Math.sin((frame / Math.max(1, fps)) * 1.1) * 0.016 * activeMotionFactor;

  return {
    x: x + driftX,
    y: y + driftY,
    rotation: rotation + driftRot,
    scale: scale * snapZoom * scenePunch * gentleDolly,
    driftX,
    driftY,
    travelProgress: totalSegmentProgress / Math.max(1, nodes.length - 1),
    loopBackProgress: 0,
  };
};

export interface InfiniteDeskCameraProps {
  slug: string;
  scenes: VideoSceneSpec[];
  timings: VideoTimings;
  bookCoverPath?: string;
}

/**
 * Spatial one-take editorial desk camera with warm charcoal paper desk texture,
 * whip-pan motion blur, 3D parallax drift, and seamless loop return.
 */
export const InfiniteDeskCamera: React.FC<InfiniteDeskCameraProps> = ({
  slug,
  scenes,
  timings,
  bookCoverPath,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const isLandscape = width > height;
  const theme = useTheme();
  const deskBg = theme.obsidian;

  const nodes = useMemo(
    () => getSceneDeskPositions(scenes, isLandscape),
    [scenes, isLandscape],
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
          : Math.min(durationInFrames, Math.max(startFrame + Math.max(15, Math.round(fps)), Math.round(startFrame + weight * durationInFrames)));
      cursorFrame = endFrame;
      return {
        sceneId: sc.id,
        startMs: Math.round((startFrame / Math.max(1, fps)) * 1000),
        endMs: Math.round((endFrame / Math.max(1, fps)) * 1000),
        startFrame,
        endFrame,
        durationFrames: Math.max(1, endFrame - startFrame),
        wordCount: sc.displayText.split(/\s+/).length,
      };
    });
  }, [scenes, timings, fps, durationInFrames]);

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
      if (rawTitle) {
        prevTitle = rawTitle;
      }
      return {
        chapterNumber: sc.chapterNumber ?? (currentChapterNum > 0 ? currentChapterNum : undefined),
        chapterTitle: rawTitle || prevTitle || undefined,
        isChapterStart,
      };
    });
  }, [scenes, isLandscape]);

  const sceneStarts = useMemo(
    () => sceneTimings.map((t) => t.startFrame),
    [sceneTimings],
  );

  const visualOutroTailFrames = Math.max(
    timings.loopTailFrames ?? 0,
    (timings.outroSettleFrames ?? 0) + (timings.outroFadeFrames ?? 0),
  );

  const sceneTransitions = useMemo(() => {
    const list: ReturnType<typeof resolveSceneTransitionKind>[] = [];
    for (let i = 0; i < scenes.length; i++) {
      const prev = i > 0 ? list[i - 1] : null;
      list.push(resolveSceneTransitionKind(scenes[i], i, prev));
    }
    return list;
  }, [scenes]);

  const pose = computeCameraPose(
    frame,
    fps,
    durationInFrames,
    nodes,
    sceneStarts,
    visualOutroTailFrames,
  );

  const viewportCenterX = width / 2;
  const viewportCenterY = height / 2;
  const panWindow = Math.round(0.75 * fps);
  const isInterSceneTravel = sceneStarts.some(
    (s, i) => i > 0 && Math.abs(frame - s) <= panWindow,
  );

  const deskContent = (
    <AbsoluteFill
      style={{
        backgroundColor: deskBg,
        overflow: "hidden",
      }}
    >
      {/* Tactile dark obsidian desk surface + subtle drafting grid (rendered while panning between scene cards) */}
      {isInterSceneTravel ? (
        <AbsoluteFill
          style={{
            backgroundColor: deskBg,
            backgroundImage: [
              "radial-gradient(circle at 50% 45%, rgba(212,175,55,0.12) 0%, rgba(220,38,38,0.06) 42%, transparent 74%)",
              "linear-gradient(rgba(243,239,230,0.05) 1px, transparent 1px)",
              "linear-gradient(90deg, rgba(243,239,230,0.05) 1px, transparent 1px)",
              "repeating-linear-gradient(0deg, rgba(212,175,55,0.03) 0px, rgba(212,175,55,0.03) 1px, transparent 1px, transparent 40px)",
            ].join(", "),
            backgroundSize: "100% 100%, 160px 160px, 160px 160px, 100% 100%",
            backgroundPosition: `0px 0px, ${viewportCenterX - pose.x}px ${viewportCenterY - pose.y}px, ${viewportCenterX - pose.x}px ${viewportCenterY - pose.y}px, 0px ${viewportCenterY - pose.y}px`,
          }}
        />
      ) : null}

      {/* Camera space strictly sized to 1080x1920 */}
      <AbsoluteFill
        style={{
          transformOrigin: "50% 50%",
          scale: `${pose.scale.toFixed(4)}`,
          rotate: `${-pose.rotation.toFixed(3)}deg`,
        }}
      >
        <RedThreadConnector
          nodes={nodes}
          progress={pose.travelProgress}
          loopBackProgress={pose.loopBackProgress}
          width={width}
          height={height}
          viewBox={`${pose.x - viewportCenterX} ${pose.y - viewportCenterY} ${width} ${height}`}
        />

        {scenes.map((scene, idx) => {
          const pos = nodes[idx];
          const timing = sceneTimings[idx];
          const sceneWords = timings.words.filter((w) => w.sceneId === scene.id);
          const effectiveScene =
            !scene.word_timings && timing?.word_timings
              ? { ...scene, word_timings: timing.word_timings }
              : scene;
          const resolvedAssets = resolveSceneAssetPaths(slug, effectiveScene, bookCoverPath);
          const isLastScene = idx === scenes.length - 1;
          const windowPad = Math.max(12, Math.round(0.45 * fps));

          const effectiveEndFrame = isLastScene
            ? Math.max(timing.endFrame, durationInFrames)
            : timing.endFrame;
          const inSceneWindow =
            frame >= timing.startFrame - windowPad && frame <= effectiveEndFrame + windowPad;

          if (!inSceneWindow) {
            return null;
          }

          const sequenceFrom = timing.startFrame;
          const tailPad = Math.max(4, Math.round(0.16 * fps));
          const sequenceDuration = isLastScene
            ? Math.max(1, durationInFrames - sequenceFrom + tailPad)
            : Math.max(1, timing.durationFrames + windowPad);

          const relLeft = pos.x - pose.x;
          const relTop = pos.y - pose.y;

          const sceneDuration = isLastScene
            ? Math.max(timing.durationFrames, durationInFrames - sequenceFrom)
            : timing.durationFrames;
          const chapterInfo = chapterMeta[idx];
          const transitionKind = sceneTransitions[idx] ?? "whip_pan";
          const localSceneFrame = frame - sequenceFrom;

          return (
            <div
              key={scene.id}
              style={{
                position: "absolute",
                width,
                height,
                left: relLeft,
                top: relTop,
                rotate: `${pos.rotation ?? 0}deg`,
                scale: `${1 / (pos.scale ?? 1)}`,
                overflow: "hidden",
                border: "1px solid rgba(212, 175, 55, 0.22)",
                backgroundColor: deskBg,
              }}
            >
              <Sequence
                from={sequenceFrom}
                durationInFrames={sequenceDuration}
                layout="none"
                name={scene.id}
              >
                <SceneTransitionWrapper
                  sceneIndex={idx}
                  transitionKind={transitionKind}
                  localFrame={localSceneFrame}
                >
                  {isLandscape ? (
                    <YoutubeWidescreenScene
                      slug={slug}
                      scene={effectiveScene}
                      sceneIndex={idx}
                      sceneStartFrame={sequenceFrom}
                      sceneDurationFrames={sceneDuration}
                      sceneWords={sceneWords}
                      resolvedAssets={resolvedAssets}
                      driftX={pose.driftX}
                      driftY={pose.driftY}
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
                      sceneDurationFrames={sceneDuration}
                      sceneWords={sceneWords}
                      resolvedAssets={resolvedAssets}
                      driftX={pose.driftX}
                      driftY={pose.driftY}
                    />
                  )}
                </SceneTransitionWrapper>
                <SceneTransitionOverlay
                  sceneIndex={idx}
                  transitionKind={transitionKind}
                  localFrame={localSceneFrame}
                />
              </Sequence>
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );

  return deskContent;
};
