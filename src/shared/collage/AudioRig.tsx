import React, { useMemo } from "react";
import { Audio } from "@remotion/media";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import type { MediaUtilsAudioData } from "@remotion/media-utils";
import {
  Sequence,
  getStaticFiles,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  resolveBeatTriggerFrame,
  type MotionBeatSpec,
  type WordTimingAlignedWord,
  type WordTimingsManifest,
} from "../../motion/palette";
import { findPhraseFrameSpan } from "./ArabicKineticText";
import { resolveSceneTransitionKind } from "./SceneTransitions";
import type {
  SfxCueName,
  SilenceDropWindowSpec,
  TransitionKind,
  VideoSceneSpec,
  VideoTimings,
} from "./types";

const resolveMediaSrc = (src: string): string => {
  if (
    src.startsWith("http://") ||
    src.startsWith("https://") ||
    src.startsWith("data:") ||
    src.startsWith("/")
  ) {
    return src;
  }
  return staticFile(src);
};

const computeFrameRms = (
  audioData: MediaUtilsAudioData,
  frame: number,
  fps: number,
): number => {
  const maxFrame = Math.max(0, Math.floor(audioData.durationInSeconds * fps) - 1);
  if (frame < 0 || frame > maxFrame) return 0;

  const bins = visualizeAudio({
    fps,
    frame,
    audioData,
    numberOfSamples: 32,
    optimizeFor: "speed",
  });

  const vocalBins = bins.slice(0, 16);
  if (vocalBins.length === 0) return 0;
  const meanSquare =
    vocalBins.reduce((sum, val) => sum + val * val, 0) / vocalBins.length;
  const rms = Math.sqrt(meanSquare);
  return Math.max(0, Math.min(1, rms * 5.2));
};

const buildSmoothedRmsTable = (
  audioData: MediaUtilsAudioData | null,
  totalFrames: number,
  fps: number,
  windowSize?: number,
): Float32Array | null => {
  if (!audioData || totalFrames <= 0) return null;
  const resolvedWindow = windowSize ?? Math.max(6, Math.round(0.6 * fps));
  const stride = Math.max(2, Math.round(fps / 15));
  const raw = new Float32Array(totalFrames);

  for (let f = 0; f < totalFrames; f += stride) {
    raw[f] = computeFrameRms(audioData, f, fps);
  }
  for (let f = 0; f < totalFrames; f++) {
    const lo = Math.floor(f / stride) * stride;
    const hi = Math.min(totalFrames - 1, lo + stride);
    if (lo === hi) continue;
    const t = (f - lo) / (hi - lo);
    raw[f] = raw[lo] + (raw[hi] - raw[lo]) * t;
  }

  if (resolvedWindow <= 1) return raw;

  const backRadius = Math.floor((resolvedWindow - 1) / 2);
  const fwdRadius = resolvedWindow - 1 - backRadius;
  const smoothed = new Float32Array(totalFrames);
  const prefix = new Float32Array(totalFrames + 1);
  for (let f = 0; f < totalFrames; f++) {
    prefix[f + 1] = prefix[f] + raw[f];
  }
  for (let f = 0; f < totalFrames; f++) {
    const lo = Math.max(0, f - backRadius);
    const hi = Math.min(totalFrames - 1, f + fwdRadius);
    smoothed[f] = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1);
  }
  return smoothed;
};

/**
 * Returns normalized 0..1 vocal RMS energy for organic voice-reactive motion & halation.
 */
export const useVoiceEnergy = (voiceSrc?: string): number => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const resolved = voiceSrc ? resolveMediaSrc(voiceSrc) : "";
  const audioData = useAudioData(resolved || staticFile("sfx/dark_ambient_bed.wav"));

  const rmsTable = useMemo(
    () => (voiceSrc ? buildSmoothedRmsTable(audioData, durationInFrames, fps, 1) : null),
    [voiceSrc, audioData, durationInFrames, fps],
  );

  if (!rmsTable || frame < 0 || frame >= rmsTable.length) return 0;
  return rmsTable[frame];
};

// ============================================================================
// 3-LAYER CINEMATIC SOUND CONSTANTS
// ============================================================================
export const UNDERSCORE_DUCKED_GAIN = 0.092; // ~-20.7dB under active narration (-18dB..-22dB band)
export const UNDERSCORE_PAUSE_GAIN = 0.168; // ~-15.5dB gentle rise during breathing pauses
export const UNDERSCORE_OUTRO_GAIN = 0.19; // ~-14.4dB warm outro sting lift
export const UNDERSCORE_MAX_GAIN = 0.22;

export const MIN_SFX_COOLDOWN_SEC = 4.5;
export const TRANSITION_SFX_GAIN_MULTIPLIER = 0.501; // exact -6dB attenuation on transition SFX

export const FOLEY_VOLUMES = {
  subHitDrop: 0.145,
  subHitBeat: 0.115,
  paper: 0.048,
  marker: 0.052,
  stamp: 0.125,
  whoosh: Number((0.085 * TRANSITION_SFX_GAIN_MULTIPLIER).toFixed(4)), // -6dB transition SFX
  riser: 0.085,
  ping: Number((0.095 * TRANSITION_SFX_GAIN_MULTIPLIER).toFixed(4)), // -6dB station/ping SFX
} as const;

export const DEAD_SILENCE_DIP_SEC = 1.2;

export const CINEMA_VOICE_VOLUME = 0.94;
export const CINEMA_MUSIC_SPEECH_GAIN = 0.10;
export const CINEMA_MUSIC_PAUSE_GAIN = 0.22;
export const CINEMA_MIN_PAUSE_BREATH_SEC = 0.28;
export const CINEMA_PAUSE_RISE_FRAMES = 6;
export const CINEMA_SPEECH_DUCK_LEAD_FRAMES = 4;

export interface CinemaWordSpanInput {
  startFrame?: number;
  endFrame?: number;
  start_ms?: number;
  end_ms?: number;
  start?: number;
  end?: number;
}

/**
 * Pure deterministic Cinema Music Envelope helper (unit-testable, zero DOM).
 * - Ducks smoothly to `0.10` during active spoken words.
 * - Breathes smoothly over `6 frames` up to `0.22` during inter-sentence pauses (`gap >= 0.28s`),
 *   and ducks back `4 frames` before speech resumes.
 * - Drops cleanly to `0.00` during the single word-boundary `silenceDropWindow` (`7–8f = ~0.25s`).
 */
export function computeCinemaMusicEnvelope(
  frame: number,
  fps: number,
  wordTimings: ReadonlyArray<CinemaWordSpanInput> | null | undefined,
  totalFrames: number,
  silenceDropWindow?: SilenceDropWindowSpec | null,
): number {
  const safeFps = Math.max(1, fps);
  const f = Math.max(0, frame);
  const safeTotal = Math.max(1, totalFrames);
  if (f >= safeTotal) return 0;

  // 1) Hard single Silence Drop window (drops smoothly into exact 0.00!)
  if (
    silenceDropWindow &&
    Number.isFinite(silenceDropWindow.start_frame) &&
    Number.isFinite(silenceDropWindow.end_frame) &&
    silenceDropWindow.end_frame > silenceDropWindow.start_frame
  ) {
    const ds = silenceDropWindow.start_frame;
    const de = silenceDropWindow.end_frame;
    if (f >= ds && f < de) {
      return 0;
    }
    // 2-frame smooth duck into drop edge
    if (f >= ds - 2 && f < ds) {
      const t = (ds - f) / 2;
      return Number((CINEMA_MUSIC_SPEECH_GAIN * Math.max(0, Math.min(1, t))).toFixed(4));
    }
    // 2-frame crisp bloom back up right after final punchline starts
    if (f >= de && f < de + 2) {
      const t = (f - de + 1) / 2;
      return Number((CINEMA_MUSIC_SPEECH_GAIN * Math.max(0, Math.min(1, t))).toFixed(4));
    }
  }

  // 2) Normalize word intervals in frames
  const spans = (Array.isArray(wordTimings) ? wordTimings : [])
    .map((w) => {
      let sf = 0;
      let ef = 0;
      if (typeof w.startFrame === "number" && Number.isFinite(w.startFrame)) {
        sf = w.startFrame;
      } else if (typeof w.start_ms === "number" && Number.isFinite(w.start_ms)) {
        sf = (w.start_ms / 1000) * safeFps;
      } else if (typeof w.start === "number" && Number.isFinite(w.start)) {
        sf = w.start * safeFps;
      }
      if (typeof w.endFrame === "number" && Number.isFinite(w.endFrame)) {
        ef = w.endFrame;
      } else if (typeof w.end_ms === "number" && Number.isFinite(w.end_ms)) {
        ef = (w.end_ms / 1000) * safeFps;
      } else if (typeof w.end === "number" && Number.isFinite(w.end)) {
        ef = w.end * safeFps;
      }
      return { start: Math.max(0, sf), end: Math.max(sf, ef) };
    })
    .sort((a, b) => a.start - b.start);

  if (spans.length === 0) {
    return CINEMA_MUSIC_SPEECH_GAIN;
  }

  const minGapFrames = CINEMA_MIN_PAUSE_BREATH_SEC * safeFps;
  let gain = CINEMA_MUSIC_SPEECH_GAIN;

  // Check if inside an eligible inter-sentence pause (`gap >= 0.28s`)
  for (let i = 0; i < spans.length - 1; i += 1) {
    const gapStart = spans[i].end;
    const gapEnd = spans[i + 1].start;
    const gapLen = gapEnd - gapStart;
    if (gapLen < minGapFrames) continue;
    if (f < gapStart || f > gapEnd) continue;

    // Swell up smoothly over 6 frames; duck back down 4 frames before next word resumes
    const riseSpan = Math.min(CINEMA_PAUSE_RISE_FRAMES, Math.max(1, gapLen * 0.45));
    const duckStart = gapEnd - CINEMA_SPEECH_DUCK_LEAD_FRAMES;
    if (f <= gapStart + riseSpan) {
      const t = Math.max(0, Math.min(1, (f - gapStart) / riseSpan));
      gain = CINEMA_MUSIC_SPEECH_GAIN + (CINEMA_MUSIC_PAUSE_GAIN - CINEMA_MUSIC_SPEECH_GAIN) * t;
    } else if (f >= duckStart) {
      const t = Math.max(0, Math.min(1, (gapEnd - f) / Math.max(1, CINEMA_SPEECH_DUCK_LEAD_FRAMES)));
      gain = CINEMA_MUSIC_SPEECH_GAIN + (CINEMA_MUSIC_PAUSE_GAIN - CINEMA_MUSIC_SPEECH_GAIN) * t;
    } else {
      gain = CINEMA_MUSIC_PAUSE_GAIN;
    }
    break;
  }

  // Anticipate next word onset by ducking 4 frames ahead if near end of any word gap
  if (f < spans[0].start) {
    const leadStart = spans[0].start - CINEMA_SPEECH_DUCK_LEAD_FRAMES;
    if (spans[0].start >= minGapFrames && f < leadStart) {
      gain = CINEMA_MUSIC_PAUSE_GAIN;
    } else if (spans[0].start >= minGapFrames) {
      const t = Math.max(0, Math.min(1, (spans[0].start - f) / CINEMA_SPEECH_DUCK_LEAD_FRAMES));
      gain = CINEMA_MUSIC_SPEECH_GAIN + (CINEMA_MUSIC_PAUSE_GAIN - CINEMA_MUSIC_SPEECH_GAIN) * t;
    }
  }

  // Graceful clamp
  return Number(Math.max(0, Math.min(CINEMA_MUSIC_PAUSE_GAIN, gain)).toFixed(4));
}

const SFX_VOLUME_CAP = 0.28;
const ATHAR_STAMP_VOLUME = 0.20;
const MICRO_SFX_LOW_VOL = Number((0.085 * TRANSITION_SFX_GAIN_MULTIPLIER).toFixed(4));
const MICRO_SFX_MID_VOL = 0.075;
const MICRO_SFX_MAX_VOL = 0.105;

const COOLDOWN_GATED_SFX_CUES: ReadonlySet<string> = new Set([
  "sfx_sub_hit",
  "sub_impact",
  "sfx_stamp",
  "stamp_slam",
  "ping",
  "chime-gold",
  "bass-boom",
]);

/**
 * Enforces a hard minimum cooldown (`>= 4.5s`) between impact/stamp/ping SFX hits
 * so sound effects emphasize real moments instead of spamming every 2 seconds.
 */
export function enforceSfxCooldown(
  cues: ReadonlyArray<FoleyCue>,
  fps: number,
  minCooldownSec = MIN_SFX_COOLDOWN_SEC,
): FoleyCue[] {
  if (cues.length <= 1) return [...cues];
  const minGapFrames = Math.ceil(Math.max(0.5, minCooldownSec) * Math.max(1, fps));
  const sorted = [...cues].sort((a, b) => a.from - b.from || b.volume - a.volume);
  const kept: FoleyCue[] = [];
  let lastAcceptedFrame = -Infinity;

  for (const cue of sorted) {
    const gated = COOLDOWN_GATED_SFX_CUES.has(String(cue.cue || ""));
    if (!gated) {
      kept.push(cue);
      continue;
    }
    if (cue.from - lastAcceptedFrame >= minGapFrames) {
      kept.push(cue);
      lastAcceptedFrame = cue.from;
    }
  }
  return kept;
}

export type MoodStemName = "mood_mystery" | "mood_tension" | "mood_resolution";

export interface MoodWeights {
  mystery: number;
  tension: number;
  resolution: number;
}

export interface FoleyCue {
  key: string;
  cue: SfxCueName;
  from: number;
  durationFrames: number;
  volume: number;
  reason: string;
}

export interface AudioRigProps {
  voiceSrc: string;
  scenes: VideoSceneSpec[];
  timings: VideoTimings;
  musicDropSec?: number | null;
  silenceDropWindow?: SilenceDropWindowSpec | null;
  wordTimingsManifest?: WordTimingsManifest;
  enableAmbientDrone?: boolean;
  seamlessLoop?: boolean;
}

const AUDIO_DIR_FALLBACK: Partial<Record<SfxCueName, string>> = {
  mood_mystery: "sfx/dark_ambient_bed.wav",
  mood_tension: "sfx/music-bed.mp3",
  mood_resolution: "sfx/music-bed.mp3",
  sfx_sub_hit: "sfx/sub_impact.wav",
  sfx_paper: "sfx/paper_rustle.wav",
  sfx_marker: "sfx/highlighter.wav",
  sfx_stamp: "sfx/stamp_slam.wav",
  sfx_whoosh: "sfx/whoosh.wav",
  riser: "sfx/riser.wav",
  whoosh: "sfx/whoosh.wav",
  stamp_slam: "sfx/stamp_slam.wav",
  sub_impact: "sfx/sub_impact.wav",
  paper_rustle: "sfx/paper_rustle.wav",
  highlighter: "sfx/highlighter.wav",
  ping: "sfx/ping.wav",
};

const SAFE_SFX_FALLBACK: Partial<Record<SfxCueName, SfxCueName>> = {
  "paper-slide": "paper_rustle",
  "marker-swipe": "highlighter",
  "stat-tick": "ping",
  "pen-scratch": "highlighter",
  "paper-tear": "paper_rustle",
  "page-flip": "paper_rustle",
  "whoosh-soft": "whoosh",
  "chime-gold": "ping",
  "bass-boom": "sub_impact",
  riser: "riser",
  "camera-click": "paper_rustle",
  sfx_sub_hit: "sub_impact",
  sfx_paper: "paper_rustle",
  sfx_marker: "highlighter",
  sfx_stamp: "stamp_slam",
  sfx_whoosh: "whoosh",
};

const TRANSITION_SFX_MAP: Partial<Record<TransitionKind, SfxCueName>> = {
  whip_pan: "whoosh",
  light_leak: "ping",
  paper_rip: "paper_rustle",
  punch_zoom: "stamp_slam",
  zoom_punch: "stamp_slam",
};

// ============================================================================
// PURE DETERMINISTIC AUDIO HELPERS (unit-testable with zero browser/DOM)
// ============================================================================

/**
 * Resolves exact frame index where silence ends and the music drop hits.
 * Returns `0` when no silence-to-music cold open is configured.
 */
export function resolveMusicDropFrame(
  musicDropSec: number | null | undefined,
  fps: number,
): number {
  if (typeof musicDropSec !== "number" || !Number.isFinite(musicDropSec) || musicDropSec <= 0) {
    return 0;
  }
  return Math.max(1, Math.round(musicDropSec * Math.max(1, fps)));
}

/**
 * Returns 0..1 speaking factor at `frame` based on exact Prompt 1 `word_timings`
 * (with smooth ±65ms attack/release cushion so audio ducking never pumps mid-syllable).
 */
export function computeWordSpeakingFactor(
  frame: number,
  fps: number,
  alignedWords?: ReadonlyArray<WordTimingAlignedWord>,
  timingWords?: ReadonlyArray<{ startFrame: number; endFrame: number }>,
): number {
  const safeFps = Math.max(1, fps);
  const padFrames = Math.max(2, Math.round(0.065 * safeFps));
  const rampFrames = Math.max(3, Math.round(0.14 * safeFps));

  const checkSpans = (spans: Array<{ start: number; end: number }>): number | null => {
    if (spans.length === 0) return null;
    let best = 0;
    for (let i = 0; i < spans.length; i += 1) {
      const s = spans[i].start - padFrames;
      const e = spans[i].end + padFrames;
      if (frame >= s && frame <= e) {
        return 1;
      }
      if (frame < s && s - frame < rampFrames) {
        const val = 1 - (s - frame) / rampFrames;
        if (val > best) best = val;
      } else if (frame > e && frame - e < rampFrames) {
        const val = 1 - (frame - e) / rampFrames;
        if (val > best) best = val;
      }
    }
    return best;
  };

  if (alignedWords && alignedWords.length > 0) {
    const spans = alignedWords.map((w) => ({
      start: (w.start_ms / 1000) * safeFps,
      end: (w.end_ms / 1000) * safeFps,
    }));
    return checkSpans(spans) ?? 0;
  }

  if (timingWords && timingWords.length > 0) {
    const spans = timingWords.map((w) => ({
      start: w.startFrame,
      end: w.endFrame,
    }));
    return checkSpans(spans) ?? 0;
  }

  return 0;
}

const smoothStep = (t: number): number => {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
};

/**
 * Computes normalized crossfaded weights across the 3 dark documentary mood stems:
 * - YouTube 16:9 (`youtube_master`):
 *     * Ch 1-2 (post-drop): `mood_mystery`
 *     * Ch 3: `mood_tension`
 *     * Ch 4-5: `mood_resolution`
 *   Crossfades smoothly across chapter/act boundaries.
 * - TikTok / vertical (`tiktok_viral` & spinoffs):
 *     * Drops straight into intense `mood_tension` at `music_drop_sec`
 *     * Blends warm `mood_resolution` lift on the final knockout line.
 */
export function computeMoodWeights(params: {
  frame: number;
  durationInFrames: number;
  fps: number;
  dropFrame: number;
  isVertical: boolean;
  scenes?: ReadonlyArray<Pick<VideoSceneSpec, "id" | "chapterNumber">>;
  sceneTimings?: ReadonlyArray<{ sceneId: string; startFrame: number; endFrame: number }>;
}): MoodWeights {
  const { frame, durationInFrames, fps, dropFrame, isVertical, scenes, sceneTimings } = params;
  if (dropFrame > 0 && frame < dropFrame) {
    return { mystery: 0, tension: 0, resolution: 0 };
  }

  const safeFps = Math.max(1, fps);
  const postDropStart = Math.max(0, dropFrame);
  const postDropLen = Math.max(1, durationInFrames - postDropStart);
  const progress = Math.max(0, Math.min(1, (frame - postDropStart) / postDropLen));

  if (isVertical) {
    const liftStart = 0.78;
    const liftT = progress <= liftStart ? 0 : smoothStep((progress - liftStart) / (1 - liftStart));
    const resolution = liftT * 0.38;
    return {
      mystery: 0,
      tension: Number((1 - resolution).toFixed(4)),
      resolution: Number(resolution.toFixed(4)),
    };
  }

  // Derive YouTube chapter boundaries (Ch 1-2 -> mystery, Ch 3 -> tension, Ch 4-5 -> resolution)
  let tensionBoundary = postDropStart + postDropLen * 0.4;
  let resolutionBoundary = postDropStart + postDropLen * 0.68;

  if (scenes && scenes.length > 0 && sceneTimings && sceneTimings.length > 0) {
    const ch3Idx = scenes.findIndex((s) => (s.chapterNumber ?? 0) >= 3);
    const ch4Idx = scenes.findIndex((s) => (s.chapterNumber ?? 0) >= 4);
    if (ch3Idx >= 0 && sceneTimings[ch3Idx]) {
      tensionBoundary = Math.max(postDropStart + safeFps, sceneTimings[ch3Idx].startFrame);
    }
    if (ch4Idx >= 0 && sceneTimings[ch4Idx]) {
      resolutionBoundary = Math.max(tensionBoundary + safeFps, sceneTimings[ch4Idx].startFrame);
    }
  }

  const xfade = Math.min(Math.round(2.4 * safeFps), Math.max(12, Math.round(postDropLen * 0.09)));

  const toTension = smoothStep((frame - (tensionBoundary - xfade / 2)) / xfade);
  const toResolution = smoothStep((frame - (resolutionBoundary - xfade / 2)) / xfade);

  const mystery = (1 - toTension) * (1 - toResolution);
  const tension = toTension * (1 - toResolution);
  const resolution = toResolution;
  const total = mystery + tension + resolution || 1;

  return {
    mystery: Number((mystery / total).toFixed(4)),
    tension: Number((tension / total).toFixed(4)),
    resolution: Number((resolution / total).toFixed(4)),
  };
}

export interface DeadSilenceWindow {
  startFrame: number;
  endFrame: number;
  sceneId: string;
  revealFrame: number;
}

/**
 * Computes 1.0s–1.5s Dead Silence windows right before major twists or stamped reveals.
 * Returns windows sorted chronologically so music drops to exact 0.000 before `sub_impact.wav`.
 */
export function computeDeadSilenceWindows(params: {
  scenes: ReadonlyArray<VideoSceneSpec>;
  timings: Pick<VideoTimings, "scenes">;
  fps: number;
  dipDurationSec?: number;
}): DeadSilenceWindow[] {
  const { scenes, timings, fps, dipDurationSec = DEAD_SILENCE_DIP_SEC } = params;
  const safeFps = Math.max(1, fps);
  const clampedDipFrames = Math.max(
    Math.round(1.0 * safeFps),
    Math.min(Math.round(1.5 * safeFps), Math.round(dipDurationSec * safeFps)),
  );
  const timingMap = new Map(timings.scenes.map((s) => [s.sceneId, s]));
  const windows: DeadSilenceWindow[] = [];

  scenes.forEach((sc, idx) => {
    const st = timingMap.get(sc.id);
    if (!st) return;
    // Support explicit trigger_word `music_dip` events directly
    if (Array.isArray(sc.events)) {
      sc.events.forEach((ev) => {
        if (ev && ev.action === "music_dip" && typeof ev.trigger_frame === "number") {
          const dipStart = Math.max(0, ev.trigger_frame);
          const dipEnd = dipStart + Math.round(0.85 * safeFps);
          windows.push({
            startFrame: dipStart,
            endFrame: dipEnd,
            revealFrame: dipEnd,
            sceneId: sc.id,
          });
        }
      });
    }
    if (idx === 0) return; // never mute opening scene arbitrarily
    const stampVal = String(sc.stamp_text || sc.stampText || "").trim();
    const isMajorReveal =
      Boolean(stampVal) ||
      sc.emotion === "revelation" ||
      sc.re_hook === true;
    if (!isMajorReveal) return;
    if (st.startFrame <= clampedDipFrames + Math.round(1.2 * safeFps)) return;
    if (windows.some((w) => Math.abs(w.revealFrame - st.startFrame) < Math.round(6 * safeFps))) {
      return;
    }
    windows.push({
      startFrame: Math.max(0, st.startFrame - clampedDipFrames),
      endFrame: st.startFrame,
      revealFrame: st.startFrame,
      sceneId: sc.id,
    });
  });

  return windows.slice(0, 4);
}

/**
 * Computes exact underscore master gain at `frame`.
 * STRICT CONTRACT:
 * - returns `0` (exact) for every frame `0 <= frame < dropFrame`
 * - dips smoothly to `0` across Dead Silence windows before major twists/stamped reveals
 * - breathes dynamically across Narrative Acts (tension opening -> analytical groove -> climax)
 */
export function computeUnderscoreVolumeAtFrame(params: {
  frame: number;
  fps: number;
  durationInFrames: number;
  dropFrame: number;
  speakingFactor: number;
  isVertical: boolean;
  isSeamlessLoop: boolean;
  outroFadeFrames: number;
  deadSilenceWindows?: ReadonlyArray<DeadSilenceWindow>;
}): number {
  const {
    frame,
    fps,
    durationInFrames,
    dropFrame,
    speakingFactor,
    isVertical,
    isSeamlessLoop,
    outroFadeFrames,
    deadSilenceWindows = [],
  } = params;

  if (dropFrame > 0 && frame < dropFrame) {
    return 0;
  }

  // Dynamic 1.0s–1.5s Dead Silence dip right before major twists / stamped reveals
  const safeFps = Math.max(1, fps);
  const fadeDipFrames = Math.max(4, Math.round(0.14 * safeFps));
  let silenceMultiplier = 1;
  for (let i = 0; i < deadSilenceWindows.length; i += 1) {
    const w = deadSilenceWindows[i];
    if (frame >= w.startFrame && frame < w.endFrame) {
      return 0;
    }
    if (frame >= w.startFrame - fadeDipFrames && frame < w.startFrame) {
      silenceMultiplier = Math.min(
        silenceMultiplier,
        1 - (frame - (w.startFrame - fadeDipFrames)) / fadeDipFrames,
      );
    }
  }

  // Crisp 2-3 frame anti-click drop-in right at `dropFrame`
  const dropRampFrames = Math.max(2, Math.round(0.05 * safeFps));
  const dropOnset =
    dropFrame > 0
      ? interpolate(frame, [dropFrame, dropFrame + dropRampFrames], [0.85, 1.0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 1.0;

  const isSpeaking = Math.max(0, Math.min(1, speakingFactor));
  const outroLiftWindow = Math.round(2.5 * safeFps);
  const inOutroSting = !isSeamlessLoop && !isVertical && frame >= Math.max(0, durationInFrames - outroLiftWindow);
  const pauseTarget = inOutroSting ? UNDERSCORE_OUTRO_GAIN : UNDERSCORE_PAUSE_GAIN;

  // Voice-aware ducking: -20.7dB under spoken words, swelling smoothly in pauses & outro
  let baseGain = pauseTarget - isSpeaking * (pauseTarget - UNDERSCORE_DUCKED_GAIN);

  // Dynamic 3-Act breathing curve: tension opening (1.06) -> analytical groove (0.94) -> climax (1.14)
  if (durationInFrames > 0) {
    const actPct = frame / durationInFrames;
    const actGain =
      actPct < 0.22
        ? 1.06
        : actPct < 0.72
          ? 0.94 + Math.sin(((actPct - 0.22) / 0.5) * Math.PI) * 0.08
          : 1.02 + smoothStep((actPct - 0.72) / 0.28) * 0.14;
    baseGain *= actGain;
  }

  // Subtle emotional lift on TikTok final knockout line
  if (isVertical && durationInFrames > 0 && frame / durationInFrames > 0.78) {
    const liftT = smoothStep((frame / durationInFrames - 0.78) / 0.22);
    baseGain += liftT * 0.024;
  }

  const outroFade =
    !isSeamlessLoop && outroFadeFrames > 0
      ? interpolate(
          frame,
          [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
          [1, 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        )
      : 1;

  return Math.min(UNDERSCORE_MAX_GAIN, Math.max(0, baseGain * dropOnset * outroFade * silenceMultiplier));
}

/**
 * Maps Prompt 2 `motion_beats[]` (`beat.trigger_sec`), `music_drop_sec`, and `CameraRig`
 * scene transitions onto exact subtle Foley cue frames.
 */
export function collectMotionBeatFoleyCues(params: {
  scenes: ReadonlyArray<VideoSceneSpec>;
  timings: Pick<VideoTimings, "scenes">;
  fps: number;
  musicDropSec?: number | null;
  wordTimingsManifest?: WordTimingsManifest;
}): FoleyCue[] {
  const { scenes, timings, fps, musicDropSec, wordTimingsManifest } = params;
  const safeFps = Math.max(1, fps);
  const cues: FoleyCue[] = [];
  const dropFrame = resolveMusicDropFrame(musicDropSec, safeFps);

  // Deep sub-bass hit at frame 0 (3-Second Power Hook) or exact `music_drop_sec`
  cues.push({
    key: dropFrame > 0 ? "music-drop-sub-hit" : "scene0-power-hook-impact",
    cue: dropFrame > 0 ? "sfx_sub_hit" : "sub_impact",
    from: dropFrame > 0 ? dropFrame : 0,
    durationFrames: Math.max(24, Math.round(1.15 * safeFps)),
    volume: FOLEY_VOLUMES.subHitDrop,
    reason: dropFrame > 0 ? "music_drop_sec" : "power_hook_scene0",
  });

  const sceneTimingMap = new Map<string, VideoTimings["scenes"][number]>();
  for (const s of timings.scenes) sceneTimingMap.set(s.sceneId, s);

  const manifestSceneMap = new Map<string, MotionBeatSpec[]>();
  if (wordTimingsManifest?.scenes) {
    for (const ms of wordTimingsManifest.scenes) {
      if (Array.isArray(ms.motion_beats) && ms.motion_beats.length > 0) {
        manifestSceneMap.set(ms.scene_id, ms.motion_beats);
      }
    }
  }

  scenes.forEach((scene, idx) => {
    const st = sceneTimingMap.get(scene.id);
    const startFrame = st ? st.startFrame : idx * Math.round(8 * safeFps);
    const sceneDuration = st ? st.durationFrames : Math.round(8 * safeFps);
    const sceneStartSec = startFrame / safeFps;

    // Bundled `whoosh.wav` starts STRICTLY 4–6 frames (5f) BEFORE `whip_pan` transitions ONLY (never on crisp `cut`)
    const sceneTrans = String(scene.transition || "").trim().toLowerCase();
    const prevStationForWhoosh = idx > 0 ? String(scenes[idx - 1].station_label || scenes[idx - 1].chapterTitle || "") : "";
    const curStationForWhoosh = String(scene.station_label || scene.chapterTitle || "");
    const isWhipPanTransition =
      idx > 0 &&
      (sceneTrans === "whip_pan" ||
        (sceneTrans === "" && Boolean(curStationForWhoosh && curStationForWhoosh !== prevStationForWhoosh)));
    if (isWhipPanTransition) {
      const leadFrames = Math.min(6, Math.max(4, 5)); // exact 5 frames before whip_pan
      const transitionFrom = Math.max(0, startFrame - leadFrames);
      if (dropFrame === 0 || transitionFrom >= dropFrame) {
        cues.push({
          key: `${scene.id}-transition-whoosh`,
          cue: "sfx_whoosh",
          from: transitionFrom,
          durationFrames: Math.max(10, Math.round(0.46 * safeFps)),
          volume: FOLEY_VOLUMES.whoosh,
          reason: "whip_pan_pre_roll",
        });
      }
    }

    // Optional trigger_word-synced micro-event SFX (never fragile word_index)
    if (Array.isArray(scene.events)) {
      scene.events.forEach((ev, evIdx) => {
        if (!ev || typeof ev.trigger_frame !== "number" || !ev.sfx) return;
        const cueName = ev.sfx as SfxCueName;
        cues.push({
          key: `${scene.id}-ev-${evIdx}-${ev.action}`,
          cue: cueName,
          from: Math.max(0, ev.trigger_frame),
          durationFrames: Math.max(10, Math.round(0.42 * safeFps)),
          volume: ev.action === "stamp" ? FOLEY_VOLUMES.stamp : FOLEY_VOLUMES.ping,
          reason: `event_${ev.action}`,
        });
      });
    }

    // Bundled `ping.wav` when station_label / chapter changes
    const prevStation = idx > 0 ? String(scenes[idx - 1].station_label || scenes[idx - 1].chapterTitle || "") : "";
    const curStation = String(scene.station_label || scene.chapterTitle || "");
    if (idx > 0 && curStation && curStation !== prevStation) {
      cues.push({
        key: `${scene.id}-station-ping`,
        cue: "ping",
        from: startFrame + Math.round(0.05 * safeFps),
        durationFrames: Math.max(16, Math.round(0.75 * safeFps)),
        volume: FOLEY_VOLUMES.ping,
        reason: "station_change",
      });
    }

    // Bundled `paper_rustle.wav` on cutout entrances
    if (scene.cutout_url || String(scene.visual_mode || "").toLowerCase() === "cutout_prop") {
      cues.push({
        key: `${scene.id}-cutout-paper-rustle`,
        cue: "paper_rustle",
        from: startFrame + Math.round(0.04 * safeFps),
        durationFrames: Math.max(10, Math.round(0.42 * safeFps)),
        volume: FOLEY_VOLUMES.paper,
        reason: "cutout_entry",
      });
    }

    // Bundled `stamp_slam.wav` + `sub_impact.wav` on dramatic stamp_text reveals
    const stampVal = String(scene.stamp_text || scene.stampText || "").trim();
    if (stampVal) {
      const slamLocal = Math.round(0.5 * safeFps);
      cues.push({
        key: `${scene.id}-stamp-slam`,
        cue: "stamp_slam",
        from: startFrame + Math.min(Math.max(0, sceneDuration - 4), slamLocal),
        durationFrames: Math.max(10, Math.round(0.4 * safeFps)),
        volume: FOLEY_VOLUMES.stamp,
        reason: "stamp_slam",
      });
      if (idx > 0) {
        cues.push({
          key: `${scene.id}-reveal-sub-impact`,
          cue: "sub_impact",
          from: startFrame,
          durationFrames: Math.max(24, Math.round(1.25 * safeFps)),
          volume: FOLEY_VOLUMES.subHitDrop,
          reason: "dead_silence_reveal",
        });
      }
    }

    // Bundled `highlighter.wav` for ArchivalDocStage highlight_words sweeps
    const hwList = scene.highlight_words ?? scene.highlightWords ?? [];
    if (hwList.length > 0 && (String(scene.template || "").toLowerCase().includes("doc") || scene.quoteText || String(scene.visual_mode || "") === "editorial_scene")) {
      cues.push({
        key: `${scene.id}-doc-highlighter`,
        cue: "highlighter",
        from: startFrame + Math.round(0.24 * safeFps),
        durationFrames: Math.max(8, Math.round(0.36 * safeFps)),
        volume: FOLEY_VOLUMES.marker,
        reason: "archival_doc_highlight",
      });
    }

    // Bundled `riser.wav` tension swell before act turns (chapter boundary)
    if (idx > 0 && scene.isChapterStart && startFrame > Math.round(1.8 * safeFps)) {
      cues.push({
        key: `${scene.id}-act-riser`,
        cue: "riser",
        from: Math.max(0, startFrame - Math.round(1.45 * safeFps)),
        durationFrames: Math.max(24, Math.round(1.55 * safeFps)),
        volume: FOLEY_VOLUMES.riser,
        reason: "act_turn_riser",
      });
    }

    // Bundled `paper_rustle.wav` + `ping.wav` cues synced sequentially across ChecklistBeatStage items
    const checklistCount = Array.isArray(scene.checklist_items) && scene.checklist_items.length >= 3
      ? Math.min(4, scene.checklist_items.length)
      : Array.isArray(scene.dossier_items) && scene.dossier_items.length >= 3
        ? Math.min(4, scene.dossier_items.length)
        : 0;
    if (checklistCount >= 3) {
      for (let ci = 0; ci < checklistCount; ci += 1) {
        const offsetF = Math.round((ci / checklistCount) * sceneDuration);
        cues.push({
          key: `${scene.id}-checklist-paper-${ci}`,
          cue: "paper_rustle",
          from: startFrame + offsetF,
          durationFrames: Math.max(10, Math.round(0.38 * safeFps)),
          volume: FOLEY_VOLUMES.paper,
          reason: "checklist_item_slide",
        });
        cues.push({
          key: `${scene.id}-checklist-ping-${ci}`,
          cue: "ping",
          from: startFrame + offsetF + Math.round(0.06 * safeFps),
          durationFrames: Math.max(12, Math.round(0.5 * safeFps)),
          volume: FOLEY_VOLUMES.ping * 0.78,
          reason: "checklist_item_ping",
        });
      }
    }

    // Bundled `sub_impact.wav` on WordSyncedDataHUD numeric pops
    if (scene.statData || scene.kineticAccent?.type === "counter") {
      cues.push({
        key: `${scene.id}-data-hud-impact`,
        cue: "sub_impact",
        from: startFrame + Math.round(0.1 * safeFps),
        durationFrames: Math.max(20, Math.round(1.1 * safeFps)),
        volume: FOLEY_VOLUMES.subHitBeat,
        reason: "data_hud_pop",
      });
    }

    const tpl = (scene.template || "").trim().toLowerCase();
    if (tpl === "document_highlighter") {
      cues.push({
        key: `${scene.id}-doc-paper`,
        cue: "sfx_paper",
        from: startFrame + Math.round(0.12 * safeFps),
        durationFrames: Math.max(10, Math.round(0.45 * safeFps)),
        volume: FOLEY_VOLUMES.paper,
        reason: "document_highlighter",
      });
    }

    const beats = manifestSceneMap.get(scene.id) ?? (scene.motion_beats as MotionBeatSpec[] | undefined);
    if (!beats || beats.length === 0) return;

    const perBeatFallback = Math.max(Math.round(1.8 * safeFps), Math.round(sceneDuration / beats.length));
    beats.forEach((beat, bIdx) => {
      const localTrig = resolveBeatTriggerFrame(beat, sceneStartSec, safeFps, bIdx * perBeatFallback);
      const absFrame = Math.max(0, startFrame + Math.min(Math.max(0, sceneDuration - 1), localTrig));
      const payload = (beat.visual_payload || {}) as Record<string, unknown>;

      // Keep pre-drop cold-open strictly silent of Foley (narration only)
      if (dropFrame > 0 && absFrame < dropFrame && beat.visual_mode !== "crash_curve") {
        return;
      }

      switch (beat.visual_mode) {
        case "crash_curve":
          cues.push({
            key: `${scene.id}-${beat.beat_id}-crash-sub`,
            cue: "sfx_sub_hit",
            from: absFrame,
            durationFrames: Math.max(22, Math.round(1.05 * safeFps)),
            volume: FOLEY_VOLUMES.subHitBeat,
            reason: "crash_curve",
          });
          break;
        case "kinetic_counter": {
          const isShock =
            payload.polarity === "negative" ||
            payload.shock === true ||
            (typeof payload.to_value === "number" &&
              typeof payload.from_value === "number" &&
              payload.to_value < payload.from_value &&
              payload.polarity !== "positive");
          if (isShock) {
            cues.push({
              key: `${scene.id}-${beat.beat_id}-counter-sub`,
              cue: "sfx_sub_hit",
              from: absFrame,
              durationFrames: Math.max(20, Math.round(0.95 * safeFps)),
              volume: FOLEY_VOLUMES.subHitBeat,
              reason: "kinetic_counter_shock",
            });
          }
          break;
        }
        case "flying_documents":
          cues.push({
            key: `${scene.id}-${beat.beat_id}-docs-paper`,
            cue: "sfx_paper",
            from: absFrame,
            durationFrames: Math.max(10, Math.round(0.45 * safeFps)),
            volume: FOLEY_VOLUMES.paper,
            reason: "flying_documents",
          });
          cues.push({
            key: `${scene.id}-${beat.beat_id}-docs-stamp`,
            cue: "sfx_stamp",
            from: absFrame + Math.round(0.4 * safeFps),
            durationFrames: Math.max(10, Math.round(0.4 * safeFps)),
            volume: FOLEY_VOLUMES.stamp,
            reason: "flying_documents_stamp_slam",
          });
          break;
        case "marker_highlight":
          cues.push({
            key: `${scene.id}-${beat.beat_id}-marker`,
            cue: "sfx_marker",
            from: absFrame,
            durationFrames: Math.max(8, Math.round(0.42 * safeFps)),
            volume: FOLEY_VOLUMES.marker,
            reason: "marker_highlight",
          });
          break;
        case "animated_scale":
          cues.push({
            key: `${scene.id}-${beat.beat_id}-scale-stamp`,
            cue: "sfx_stamp",
            from: absFrame,
            durationFrames: Math.max(10, Math.round(0.38 * safeFps)),
            volume: FOLEY_VOLUMES.stamp,
            reason: "animated_scale_tip",
          });
          break;
        default:
          break;
      }
    });
  });

  return enforceSfxCooldown(cues, safeFps, MIN_SFX_COOLDOWN_SEC);
}

const findAvailableRelativeFile = (
  files: ReturnType<typeof getStaticFiles>,
  candidates: string[],
): string | null => {
  for (const rel of candidates) {
    if (files.some((f) => f.name.replace(/^\/+/, "") === rel && f.sizeInBytes > 256)) {
      return rel;
    }
  }
  return null;
};

const BUNDLED_SFX_MAP: Partial<Record<SfxCueName, string>> = {
  whoosh: "sfx/whoosh.wav",
  sfx_whoosh: "sfx/whoosh.wav",
  "whoosh-soft": "sfx/whoosh.wav",
  stamp_slam: "sfx/stamp_slam.wav",
  sfx_stamp: "sfx/stamp_slam.wav",
  sub_impact: "sfx/sub_impact.wav",
  sfx_sub_hit: "sfx/sub_impact.wav",
  "bass-boom": "sfx/sub_impact.wav",
  paper_rustle: "sfx/paper_rustle.wav",
  sfx_paper: "sfx/paper_rustle.wav",
  "paper-slide": "sfx/paper_rustle.wav",
  "page-flip": "sfx/paper_rustle.wav",
  highlighter: "sfx/highlighter.wav",
  sfx_marker: "sfx/highlighter.wav",
  "marker-swipe": "sfx/highlighter.wav",
  riser: "sfx/riser.wav",
  riser_tension: "sfx/riser.wav",
  ping: "sfx/ping.wav",
  "chime-gold": "sfx/ping.wav",
  cinema_sub_boom: "assets/sfx/cinema_sub_boom.wav",
  cinema_whoosh: "assets/sfx/cinema_whoosh.wav",
  cinema_riser: "assets/sfx/cinema_riser.wav",
  cinema_pen_highlight: "assets/sfx/cinema_pen_highlight.wav",
};

const resolveAudioOrSfxSrc = (cue: SfxCueName): string => {
  const bundled = BUNDLED_SFX_MAP[cue];
  const isAudioStem =
    cue.startsWith("sfx_") || cue.startsWith("mood_");
  const primaryRel = bundled ?? (isAudioStem ? `audio/${cue}.wav` : `sfx/${cue}.wav`);
  const fbPath = AUDIO_DIR_FALLBACK[cue];
  const fbCue = SAFE_SFX_FALLBACK[cue];

  if (typeof document !== "undefined") {
    const files = getStaticFiles();
    if (files.length > 0) {
      const candidates = [primaryRel];
      if (isAudioStem) candidates.push(`audio/${cue}.wav`);
      if (!isAudioStem) candidates.push(`sfx/${cue}.mp3`);
      if (fbPath) candidates.push(fbPath);
      if (fbCue) candidates.push(`sfx/${fbCue}.wav`, `sfx/${fbCue}.mp3`, `audio/${fbCue}.wav`);
      const hit = findAvailableRelativeFile(files, candidates);
      if (hit) return staticFile(hit);
    }
  }
  return staticFile(primaryRel);
};

const SfxTrigger: React.FC<{
  cue: SfxCueName;
  from: number;
  durationFrames?: number;
  volume?: number;
  label?: string;
}> = ({ cue, from, durationFrames, volume = MICRO_SFX_MID_VOL, label }) => {
  const { fps } = useVideoConfig();
  const clampedVol = Math.min(SFX_VOLUME_CAP, Math.max(0, volume));
  const cueSrc = useMemo(() => resolveAudioOrSfxSrc(cue), [cue]);
  const resolvedDuration = durationFrames ?? Math.max(18, Math.round(1.2 * fps));
  return (
    <Sequence
      from={Math.max(0, from)}
      durationInFrames={resolvedDuration}
      name={label || `SFX-${cue}`}
    >
      <Audio src={cueSrc} volume={clampedVol} />
    </Sequence>
  );
};

/**
 * 3-Layer Cinematic Sound Rig for Athar Studio:
 * - Layer 1: Mastered Gemini TTS Narration (`volume = 1.0`, zero-drift sync with `word_timings`)
 * - Layer 2: Signature Silence-to-Music Hook Drop (strict `volume = 0` from frame `0` until `music_drop_sec`)
 *            + 3-mood crossfaded dark documentary underscore (`mood_mystery`, `mood_tension`, `mood_resolution`)
 *            + voice-aware ducking (`-18dB .. -22dB` under active spoken words, swelling in pauses & 2.5s outro)
 * - Layer 3: Subtle word-synced Foley accents aligned strictly to `beat.trigger_sec` & `CameraRig` transitions.
 */
export const AudioRig: React.FC<AudioRigProps> = ({
  voiceSrc,
  scenes,
  timings,
  musicDropSec = null,
  silenceDropWindow = null,
  wordTimingsManifest,
  enableAmbientDrone = true,
  seamlessLoop = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const safeFps = Math.max(1, fps);
  const isLandscape = width > height;
  const isVertical = !isLandscape;

  const resolvedVoice = resolveMediaSrc(voiceSrc);
  const audioData = useAudioData(resolvedVoice);
  const resolvedDropSec = musicDropSec ?? wordTimingsManifest?.music_drop_sec ?? null;
  const dropFrame = resolveMusicDropFrame(resolvedDropSec, safeFps);
  const hasColdOpenSilence = dropFrame > 0;

  // Fallback RMS speech envelope when word_timings are absent
  const smoothedRmsTable = useMemo(
    () => buildSmoothedRmsTable(audioData, durationInFrames, safeFps, Math.max(6, Math.round(0.6 * safeFps))),
    [audioData, durationInFrames, safeFps],
  );
  const rmsActivity =
    smoothedRmsTable && frame >= 0 && frame < smoothedRmsTable.length
      ? smoothedRmsTable[frame]
      : 0;

  const wordSpeakingFactor = useMemo(
    () =>
      computeWordSpeakingFactor(
        frame,
        safeFps,
        wordTimingsManifest?.words,
        timings.words,
      ),
    [frame, safeFps, wordTimingsManifest?.words, timings.words],
  );

  const hasWordTimings =
    (wordTimingsManifest?.words?.length ?? 0) > 0 || (timings.words?.length ?? 0) > 0;
  const rmsSpeakingFactor = Math.min(1, Math.max(0, (rmsActivity - 0.02) / 0.16));
  const speakingFactor = hasWordTimings
    ? Math.max(wordSpeakingFactor, rmsSpeakingFactor * 0.4)
    : rmsSpeakingFactor;

  const isSeamlessLoop = Boolean(seamlessLoop || timings.seamlessLoop);
  const outroFadeFrames = isSeamlessLoop
    ? 0
    : Math.max(Math.round(0.45 * safeFps), timings.outroFadeFrames ?? Math.round(0.35 * safeFps));

  const deadSilenceWindows = useMemo(
    () =>
      computeDeadSilenceWindows({
        scenes,
        timings,
        fps: safeFps,
      }),
    [scenes, timings, safeFps],
  );

  const masterUnderscoreVol = isVertical
    ? (() => {
        if (dropFrame > 0 && frame < dropFrame) return 0;
        const envWords: CinemaWordSpanInput[] =
          wordTimingsManifest?.words && wordTimingsManifest.words.length > 0
            ? wordTimingsManifest.words
            : timings.words;
        return computeCinemaMusicEnvelope(
          frame,
          safeFps,
          envWords,
          durationInFrames,
          silenceDropWindow,
        );
      })()
    : computeUnderscoreVolumeAtFrame({
        frame,
        fps: safeFps,
        durationInFrames,
        dropFrame,
        speakingFactor,
        isVertical,
        isSeamlessLoop,
        outroFadeFrames,
        deadSilenceWindows,
      });

  // Anti-spam cinema SFX cues for vertical Shorts (`public/assets/sfx/cinema_*.wav`)
  const cinemaMasterSfxCues = useMemo<FoleyCue[]>(() => {
    if (!isVertical) return [];
    const list: FoleyCue[] = [];
    const timingMap = new Map(timings.scenes.map((s) => [s.sceneId, s]));
    // 1) Sub boom: frame 0 + max 1 extra hit (FIRST blender_hero entrance OR gauge_barrier; total <= 2!)
    list.push({
      key: "cinema-sub-boom-0",
      cue: "cinema_sub_boom",
      from: 0,
      durationFrames: Math.round(1.2 * safeFps),
      volume: 0.28,
      reason: "cinema_hook_boom",
    });
    let extraBoomUsed = 0;
    let blenderBoomUsed = 0;
    let whooshUsed = 0;
    let penUsed = 0;
    scenes.forEach((sc, idx) => {
      const st = timingMap.get(sc.id);
      if (!st) return;
      const stage = String(sc.motion_spec?.stage_type || "").toLowerCase();
      const isReadyBlenderHero = Boolean(sc.blender_3d?.ready === true && sc.blender_3d.video_url);
      if (isReadyBlenderHero && blenderBoomUsed < 1 && extraBoomUsed < 1 && st.startFrame > Math.round(1.2 * safeFps)) {
        list.push({
          key: `cinema-sub-boom-blender-${sc.id}`,
          cue: "cinema_sub_boom",
          from: st.startFrame,
          durationFrames: Math.round(1.2 * safeFps),
          volume: 0.24,
          reason: "cinema_blender_hero_boom",
        });
        blenderBoomUsed += 1;
        extraBoomUsed += 1;
      } else if (stage === "gauge_barrier" && extraBoomUsed < 1 && st.startFrame > Math.round(2.5 * safeFps)) {
        list.push({
          key: `cinema-sub-boom-stat-${sc.id}`,
          cue: "cinema_sub_boom",
          from: st.startFrame,
          durationFrames: Math.round(1.2 * safeFps),
          volume: 0.28,
          reason: "cinema_hero_stat_boom",
        });
        extraBoomUsed += 1;
      }
      if (stage === "evidence_highlighter" && penUsed < 1) {
        list.push({
          key: `cinema-pen-${sc.id}`,
          cue: "cinema_pen_highlight",
          from: st.startFrame + Math.round(0.08 * safeFps),
          durationFrames: Math.round(0.45 * safeFps),
          volume: 0.22,
          reason: "cinema_evidence_pen",
        });
        penUsed += 1;
      }
      const prevStage = idx > 0 ? String(scenes[idx - 1].motion_spec?.stage_type || "").toLowerCase() : "";
      const isMajorSwitch =
        idx > 0 &&
        ((stage === "hero_kinetic" || stage === "split_wipe" || stage === "gauge_barrier" || stage === "vector_prism" || stage === "evidence_highlighter") !==
          (prevStage === "hero_kinetic" || prevStage === "split_wipe" || prevStage === "gauge_barrier" || prevStage === "vector_prism" || prevStage === "evidence_highlighter"));
      if (isMajorSwitch && whooshUsed < 4) {
        list.push({
          key: `cinema-whoosh-${sc.id}`,
          cue: "cinema_whoosh",
          from: Math.max(0, st.startFrame - 4),
          durationFrames: Math.round(0.38 * safeFps),
          volume: 0.18,
          reason: "cinema_major_transition_whoosh",
        });
        whooshUsed += 1;
      }
    });
    return list;
  }, [isVertical, scenes, timings, safeFps]);

  const riserDurationFrames =
    isVertical &&
    silenceDropWindow &&
    silenceDropWindow.start_frame > silenceDropWindow.riser_start_frame
      ? silenceDropWindow.start_frame - silenceDropWindow.riser_start_frame
      : 0;
  const riserVolumeAtFrame =
    riserDurationFrames > 0 && silenceDropWindow
      ? frame >= silenceDropWindow.riser_start_frame && frame < silenceDropWindow.start_frame
        ? Number(
            (
              0.24 *
              Math.pow(
                (frame - silenceDropWindow.riser_start_frame) / Math.max(1, riserDurationFrames),
                1.4,
              )
            ).toFixed(4),
          )
        : 0
      : 0;

  const moodWeights = useMemo(
    () =>
      computeMoodWeights({
        frame,
        durationInFrames,
        fps: safeFps,
        dropFrame,
        isVertical,
        scenes,
        sceneTimings: timings.scenes,
      }),
    [frame, durationInFrames, safeFps, dropFrame, isVertical, scenes, timings.scenes],
  );

  const mysterySrc = useMemo(() => resolveAudioOrSfxSrc("mood_mystery"), []);
  const tensionSrc = useMemo(() => resolveAudioOrSfxSrc("mood_tension"), []);
  const resolutionSrc = useMemo(() => resolveAudioOrSfxSrc("mood_resolution"), []);

  const hasMotionBeats = useMemo(
    () =>
      scenes.some((sc) => Array.isArray(sc.motion_beats) && sc.motion_beats.length > 0) ||
      Boolean(wordTimingsManifest?.scenes?.some((ms) => (ms.motion_beats?.length ?? 0) > 0)),
    [scenes, wordTimingsManifest],
  );

  const beatFoleyCues = useMemo(
    () =>
      collectMotionBeatFoleyCues({
        scenes,
        timings,
        fps: safeFps,
        musicDropSec: resolvedDropSec,
        wordTimingsManifest,
      }),
    [scenes, timings, safeFps, resolvedDropSec, wordTimingsManifest],
  );

  const sceneTransitions = useMemo(() => {
    const list: TransitionKind[] = [];
    for (let i = 0; i < scenes.length; i++) {
      const prev = i > 0 ? list[i - 1] : null;
      list.push(resolveSceneTransitionKind(scenes[i], i, prev));
    }
    return list;
  }, [scenes]);

  const sceneTimingMap = useMemo(() => {
    const map = new Map<string, (typeof timings.scenes)[number]>();
    for (const s of timings.scenes) map.set(s.sceneId, s);
    return map;
  }, [timings]);

  const underscoreDuration = Math.max(1, durationInFrames - dropFrame);

  return (
    <>
      {/* Layer 1: Mastered Gemini TTS Orus Narration (locked at 0.94 — NEVER ducked or muted!) */}
      <Audio src={resolvedVoice} volume={isVertical ? CINEMA_VOICE_VOLUME : 1.0} />

      {/* Layer 2: Strict Silence-to-Music Hook Drop + 3-Mood Crossfaded Underscore */}
      {enableAmbientDrone && underscoreDuration > 0 ? (
        <Sequence
          from={dropFrame}
          durationInFrames={underscoreDuration}
          name="Underscore-3Mood-PostDrop"
        >
          <Audio
            src={mysterySrc}
            loop
            volume={masterUnderscoreVol * moodWeights.mystery}
          />
          <Audio
            src={tensionSrc}
            loop
            volume={masterUnderscoreVol * moodWeights.tension}
          />
          <Audio
            src={resolutionSrc}
            loop
            volume={masterUnderscoreVol * moodWeights.resolution}
          />
        </Sequence>
      ) : null}

      {/* Legacy frame-0 signature stamp ONLY when no cold-open silence_intro drop is set */}
      {!hasColdOpenSilence ? (
        <>
          <Sequence
            from={0}
            durationInFrames={Math.max(13, Math.round(0.45 * safeFps))}
            name="Pavlovian-Athar-Stamp"
          >
            <Audio src={staticFile("sfx/athar_stamp.wav")} volume={ATHAR_STAMP_VOLUME} />
          </Sequence>
          <SfxTrigger
            cue="sfx_sub_hit"
            from={0}
            durationFrames={Math.max(24, Math.round(1.15 * safeFps))}
            volume={FOLEY_VOLUMES.subHitBeat}
          />
        </>
      ) : null}

      {/* Layer 3: Anti-spam cinema SFX stems + Word-boundary single Silence Drop Riser */}
      {isVertical && cinemaMasterSfxCues.map((fc) => (
        <SfxTrigger
          key={fc.key}
          cue={fc.cue}
          from={fc.from}
          durationFrames={fc.durationFrames}
          volume={fc.volume}
          label={`Cinema-${fc.reason}`}
        />
      ))}
      {isVertical && silenceDropWindow && riserDurationFrames > 0 ? (
        <Sequence
          from={Math.max(0, silenceDropWindow.riser_start_frame)}
          durationInFrames={riserDurationFrames}
          name="Cinema-SilenceDrop-Riser"
        >
          <Audio src={resolveAudioOrSfxSrc("cinema_riser")} volume={riserVolumeAtFrame} />
        </Sequence>
      ) : null}

      {/* Legacy Layer 3 Foley cues for 16:9 landscape or non-cinema beds */}
      {!isVertical && beatFoleyCues.map((fc) => (
        <SfxTrigger
          key={fc.key}
          cue={fc.cue}
          from={fc.from}
          durationFrames={fc.durationFrames}
          volume={fc.volume}
          label={`Foley-${fc.reason}`}
        />
      ))}

      {/* Legacy scene-level SFX preserved cleanly for episodes without Prompt 1 `motion_beats[]` */}
      {!hasMotionBeats
        ? scenes.map((scene, idx) => {
            const timing = sceneTimingMap.get(scene.id);
            const startFrame = timing ? timing.startFrame : idx * Math.round(8 * safeFps);
            const sceneDuration = timing ? timing.durationFrames : Math.round(8 * safeFps);
            const isFirst = idx === 0;
            const isFinal = idx === scenes.length - 1;
            const transitionKind = sceneTransitions[idx] ?? "whip_pan";
            const transitionSfx = TRANSITION_SFX_MAP[transitionKind];
            const hasAnnotations = (scene.annotations?.length ?? 0) > 0;
            const speechStartOffset = timing?.bumperFrames ?? 0;
            const firstAnnotationOffset =
              speechStartOffset +
              Math.round(
                (scene.annotations?.[0]?.atProgress ?? 0.24) *
                  Math.max(1, sceneDuration - speechStartOffset),
              );
            const sceneWords = timings.words.filter((w) => w.sceneId === scene.id);
            let resolvedSceneCue = scene.sfxCue;
            if (isFirst && (resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact")) {
              resolvedSceneCue = undefined;
            } else if (!isFinal && (resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact")) {
              resolvedSceneCue = "chime_revelation";
            }
            const tpl = (scene.template || "").trim().toLowerCase();
            const microBeatCues: Array<{ key: string; cue: SfxCueName; from: number; vol: number; dur?: number }> = [];

            if (scene.microBeats && scene.microBeats.length > 0) {
              scene.microBeats.forEach((beat, bIdx) => {
                if (!beat.sfx) return;
                const offset =
                  beat.atSec !== undefined
                    ? Math.round(beat.atSec * safeFps)
                    : Math.round((beat.atProgress ?? 0.35) * sceneDuration);
                microBeatCues.push({
                  key: `mb-${bIdx}`,
                  cue: beat.sfx,
                  from: startFrame + Math.max(0, offset),
                  vol: Math.min(MICRO_SFX_MAX_VOL, beat.volume ?? MICRO_SFX_MID_VOL),
                  dur: Math.max(10, Math.round(0.45 * safeFps)),
                });
              });
            } else if (tpl === "stat_timeline" || scene.kineticAccent?.type === "counter") {
              const rollStart = startFrame + Math.round(sceneDuration * 0.14);
              [0, 0.22, 0.45].forEach((tickSec, tIdx) => {
                microBeatCues.push({
                  key: `stat-tick-${tIdx}`,
                  cue: "stat_tick",
                  from: rollStart + Math.round(tickSec * safeFps),
                  vol: tIdx === 2 ? MICRO_SFX_MID_VOL : MICRO_SFX_LOW_VOL,
                  dur: Math.max(6, Math.round(0.25 * safeFps)),
                });
              });
            }

            const redPhrase = scene.highlightPhrase || scene.highlightWords?.[0];
            if (redPhrase && !microBeatCues.some((mb) => mb.cue === "sfx_marker")) {
              const hlSpan = findPhraseFrameSpan(
                redPhrase,
                sceneWords,
                startFrame,
                sceneDuration,
                0.4,
                undefined,
                safeFps,
              );
              microBeatCues.push({
                key: "legacy-hl-marker",
                cue: "sfx_marker",
                from: Math.max(startFrame + Math.round(0.14 * safeFps), hlSpan.startFrame),
                vol: FOLEY_VOLUMES.marker,
                dur: Math.max(8, Math.round(0.42 * safeFps)),
              });
            }

            return (
              <React.Fragment key={scene.id}>
                {idx > 0 && transitionSfx && transitionSfx !== "sfx_whoosh" ? (
                  <SfxTrigger
                    cue={transitionSfx}
                    from={Math.max(0, startFrame - Math.round(0.06 * safeFps))}
                    durationFrames={Math.max(10, Math.round(0.38 * safeFps))}
                    volume={MICRO_SFX_LOW_VOL}
                  />
                ) : null}

                {resolvedSceneCue && resolvedSceneCue !== "ambient-drone" ? (
                  <SfxTrigger
                    cue={resolvedSceneCue}
                    from={isFinal ? startFrame : startFrame + 1}
                    durationFrames={Math.min(Math.round(2.0 * safeFps), sceneDuration)}
                    volume={resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact" ? FOLEY_VOLUMES.subHitBeat : MICRO_SFX_MAX_VOL}
                  />
                ) : null}

                {hasAnnotations ? (
                  <SfxTrigger
                    cue="ink_scratch"
                    from={startFrame + firstAnnotationOffset}
                    durationFrames={Math.max(8, Math.round(0.28 * safeFps))}
                    volume={MICRO_SFX_LOW_VOL}
                  />
                ) : null}

                {microBeatCues.map((mb) => (
                  <SfxTrigger
                    key={`${scene.id}-${mb.key}`}
                    cue={mb.cue}
                    from={mb.from}
                    durationFrames={mb.dur}
                    volume={mb.vol}
                  />
                ))}
              </React.Fragment>
            );
          })
        : null}
    </>
  );
};
