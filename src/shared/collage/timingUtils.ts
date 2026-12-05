import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneTiming, VideoTimings, WordTiming } from "./types";

/**
 * Converts seconds to frames using the composition's live FPS, never hardcoding 30.
 */
export const secToFrames = (seconds: number, fps: number, minFrames = 1): number =>
  Math.max(minFrames, Math.round(seconds * Math.max(1, fps)));

/**
 * Converts milliseconds to frames using the composition's live FPS.
 */
export const msToFrames = (ms: number, fps: number, roundMode: "round" | "ceil" = "round"): number => {
  const raw = (ms / 1000) * Math.max(1, fps);
  return roundMode === "ceil" ? Math.ceil(raw) : Math.round(raw);
};

/**
 * Normalizes any `VideoTimings` object (whether generated at 30fps or 60fps) onto `targetFps`
 * using its exact millisecond timestamps (`startMs` / `endMs`), ensuring 100% locked audio,
 * caption, transition, and scene synchronization across both 60 FPS Shorts and 30 FPS YouTube.
 */
export const normalizeTimingsToFps = (
  timings: VideoTimings,
  targetFps: number,
  durationInFrames: number,
): VideoTimings => {
  const sourceFps = Math.max(1, timings.fps || targetFps);
  const ratio = targetFps / sourceFps;
  const needsRescale = Math.abs(sourceFps - targetFps) > 0.01;

  const isSeamless = Boolean(timings.seamlessLoop);
  const outroSettleFrames = isSeamless
    ? 0
    : timings.outroSettleFrames !== undefined
      ? Math.round(timings.outroSettleFrames * ratio)
      : Math.round(0.2 * targetFps);
  const outroFadeFrames = isSeamless
    ? 0
    : timings.outroFadeFrames !== undefined
      ? Math.max(3, Math.round(timings.outroFadeFrames * ratio))
      : Math.max(3, Math.round(0.15 * targetFps));
  const loopTailFrames = isSeamless
    ? 0
    : timings.loopTailFrames !== undefined
      ? Math.round(timings.loopTailFrames * ratio)
      : 0;

  const rawScenes = timings.scenes || [];
  let prevEndFrame = 0;
  const scenes: SceneTiming[] = rawScenes.map((st, idx) => {
    const isLast = idx === rawScenes.length - 1;
    const startFrame = idx === 0 ? 0 : prevEndFrame;
    let endFrame: number;

    if (isLast) {
      endFrame = Math.max(startFrame + 1, durationInFrames);
    } else if (!needsRescale) {
      endFrame = Math.max(startFrame + 1, st.endFrame);
    } else if (Number.isFinite(st.endMs) && st.endMs > 0) {
      endFrame = Math.max(startFrame + 2, Math.ceil((st.endMs / 1000) * targetFps));
    } else {
      endFrame = Math.max(startFrame + 2, Math.round(st.endFrame * ratio));
    }
    prevEndFrame = endFrame;

    const bumperFrames =
      st.bumperMs && st.bumperMs > 0
        ? Math.round((st.bumperMs / 1000) * targetFps)
        : st.bumperFrames
          ? Math.round(st.bumperFrames * ratio)
          : undefined;

    return {
      ...st,
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
      ...(bumperFrames !== undefined ? { bumperFrames } : {}),
    };
  });

  const minWordSpan = Math.max(2, Math.round(0.06 * targetFps));
  const rawWords = timings.words || [];
  let prevWordStart = 0;
  const words: WordTiming[] = rawWords.map((w) => {
    if (!needsRescale) {
      return w;
    }
    const rawSf = Number.isFinite(w.startMs)
      ? Math.round((w.startMs / 1000) * targetFps)
      : Math.round(w.startFrame * ratio);
    const sf = Math.max(prevWordStart, rawSf);
    const rawEf = Number.isFinite(w.endMs)
      ? Math.round((w.endMs / 1000) * targetFps)
      : Math.round(w.endFrame * ratio);
    const ef = Math.max(sf + minWordSpan, rawEf);
    prevWordStart = sf;
    return {
      ...w,
      startFrame: sf,
      endFrame: ef,
    };
  });

  return {
    ...timings,
    fps: targetFps,
    totalFrames: durationInFrames,
    totalMs: Math.round((durationInFrames / Math.max(1, targetFps)) * 1000),
    loopTailFrames,
    outroSettleFrames,
    outroFadeFrames,
    scenes,
    words,
  };
};

export interface MicroPulseState {
  /** Whether a secondary 1.8s micro-pulse exists in this scene (> 2.2s) */
  enabled: boolean;
  /** Number of 1.8s beats scheduled inside this scene */
  beatCount: number;
  /** Active beat index (-1 before the first 1.8s beat fires) */
  activeBeatIndex: number;
  /** Subtle 4-5.5% kinetic punch zoom (1.0 .. 1.055) firing on every 1.8s beat */
  pulseScale: number;
  /** Alias for pulseScale */
  scale: number;
  /** Spotlight intensity boost (0 .. 0.14) pulsing gently on each beat */
  spotlightBoost: number;
  /** Progress (0..1) of the first mid-scene secondary accent draw (InkUnderline / InkCircle) */
  secondaryAccentProgress: number;
}

/**
 * 1.8-Second Visual Micro-Pulse Rule:
 * In every scene longer than 2.2 seconds, automatically fires secondary mid-scene visual beats
 * every ~1.75 seconds so the screen never remains static for more than ~1.8 seconds.
 */
export const useMicroPulse = (
  sceneDurationFrames: number,
  seedOffset = 0,
): MicroPulseState => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const sceneSec = sceneDurationFrames / safeFps;

  if (sceneSec <= 2.2) {
    return {
      enabled: false,
      beatCount: 0,
      activeBeatIndex: -1,
      pulseScale: 1,
      scale: 1,
      spotlightBoost: 0,
      secondaryAccentProgress: 0,
    };
  }

  const intervalSec = 1.75;
  const maxBeatSec = Math.max(1.8, sceneSec - 0.42);
  const beatTimesSec: number[] = [];
  for (let t = 1.65 + (seedOffset % 2) * 0.1; t <= maxBeatSec; t += intervalSec) {
    beatTimesSec.push(t);
  }
  if (beatTimesSec.length === 0) {
    beatTimesSec.push(Math.min(maxBeatSec, sceneSec * 0.55));
  }

  let activeBeatIndex = -1;
  let pulseScale = 1;
  let spotlightBoost = 0;

  for (let i = 0; i < beatTimesSec.length; i++) {
    const startF = Math.round(beatTimesSec[i] * safeFps);
    if (frame >= startF) {
      activeBeatIndex = i;
      const elapsed = frame - startF;
      const s = spring({
        frame: elapsed,
        fps: safeFps,
        config: { damping: 12, stiffness: 210, mass: 0.72 },
      });
      const decay = Math.exp(-(elapsed / safeFps) * 2.8);
      const wave = Math.sin(Math.min(Math.PI, s * Math.PI));
      pulseScale = Math.max(pulseScale, 1 + wave * 0.048 + s * decay * 0.012);
      spotlightBoost = Math.max(spotlightBoost, wave * 0.14);
    }
  }

  const firstBeatFrame = Math.round(beatTimesSec[0] * safeFps);
  const secondaryAccentProgress =
    frame >= firstBeatFrame
      ? spring({
          frame: frame - firstBeatFrame,
          fps: safeFps,
          config: { damping: 16, stiffness: 185, mass: 0.8 },
        })
      : 0;

  return {
    enabled: true,
    beatCount: beatTimesSec.length,
    activeBeatIndex,
    pulseScale,
    scale: pulseScale,
    spotlightBoost,
    secondaryAccentProgress,
  };
};
