import React, { useMemo } from "react";
import { Audio } from "@remotion/media";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import type { MediaUtilsAudioData } from "@remotion/media-utils";
import { Sequence, getStaticFiles, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { findPhraseFrameSpan } from "./ArabicKineticText";
import { resolveSceneTransitionKind } from "./SceneTransitions";
import type { SfxCueName, TransitionKind, VideoSceneSpec, VideoTimings } from "./types";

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

  // Focus on fundamental & vocal presence bands (first 16 bins)
  const vocalBins = bins.slice(0, 16);
  if (vocalBins.length === 0) return 0;
  const meanSquare =
    vocalBins.reduce((sum, val) => sum + val * val, 0) / vocalBins.length;
  const rms = Math.sqrt(meanSquare);
  return Math.max(0, Math.min(1, rms * 5.2));
};

/**
 * Precomputes O(1) lookup table of an 18-frame centered moving-average vocal RMS across the timeline.
 * Samples every 2 frames at 30fps and linearly interpolates for fast worker startup.
 */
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

export interface AudioRigProps {
  voiceSrc: string;
  scenes: VideoSceneSpec[];
  timings: VideoTimings;
  enableAmbientDrone?: boolean;
  seamlessLoop?: boolean;
}

const SFX_VOLUME_CAP = 0.28;
const ATHAR_STAMP_VOLUME = 0.26; // Pavlovian signature stamp at frame 0
const BASS_BOOM_VOLUME = 0.16;
const MICRO_SFX_LOW_VOL = 0.085; // ~-21.4dB
const MICRO_SFX_MID_VOL = 0.105; // ~-19.5dB
const MICRO_SFX_MAX_VOL = 0.125; // ~-18.0dB
// Documentary Underscore Ducking Curve:
// - Active narration speech: ducked to -21dB .. -19dB (0.088 .. 0.112)
// - Natural 0.3s-0.8s pauses & 2.5s outro sting: swell up to ~-15dB (0.175)
const MUSIC_BED_DUCKED_MIN = 0.088; // ~-21.1dB under active narration
const MUSIC_BED_PAUSE_SWELL = 0.168; // ~-15.5dB gentle swell in pauses & outro

const SAFE_SFX_FALLBACK: Partial<Record<SfxCueName, SfxCueName>> = {
  "paper-slide": "dossier_flip",
  "marker-swipe": "brush_slash",
  "stat-tick": "stat_tick",
  "pen-scratch": "ink_scratch",
  "paper-tear": "paper_rip",
  "page-flip": "dossier_flip",
  "whoosh-soft": "whip_whoosh",
  "chime-gold": "chime_revelation",
  "bass-boom": "bass_impact",
  "riser": "riser_tension",
  "camera-click": "dossier_flip",
};

const TRANSITION_SFX_MAP: Record<TransitionKind, SfxCueName> = {
  whip_pan: "whip_whoosh",
  light_leak: "light_flare",
  paper_rip: "paper_rip",
  punch_zoom: "punch_thud",
};

const findAvailableAudioFile = (
  files: ReturnType<typeof getStaticFiles>,
  cue: SfxCueName,
): string | null => {
  const wavTarget = `sfx/${cue}.wav`;
  if (files.some((f) => f.name.replace(/^\/+/, "") === wavTarget && f.sizeInBytes > 256)) {
    return wavTarget;
  }
  const mp3Target = `sfx/${cue}.mp3`;
  if (files.some((f) => f.name.replace(/^\/+/, "") === mp3Target && f.sizeInBytes > 256)) {
    return mp3Target;
  }
  return null;
};

const resolveSfxCueSrc = (cue: SfxCueName): string => {
  if (typeof document !== "undefined") {
    const files = getStaticFiles();
    if (files.length > 0) {
      const direct = findAvailableAudioFile(files, cue);
      if (direct) {
        return staticFile(direct);
      }
      const fb = SAFE_SFX_FALLBACK[cue];
      if (fb) {
        const fallbackHit = findAvailableAudioFile(files, fb);
        if (fallbackHit) {
          return staticFile(fallbackHit);
        }
        return staticFile(`sfx/${fb}.wav`);
      }
    }
  }
  return staticFile(cue.includes("_") ? `sfx/${cue}.wav` : `sfx/${cue}.mp3`);
};

const resolveMusicBedSrc = (): string => {
  if (typeof document !== "undefined") {
    const files = getStaticFiles();
    if (files.length > 0) {
      // Prefer warm documentary felt-piano + cello score (`sfx/music-bed.mp3`) over dark synth drone
      const hasMusicBed = files.some(
        (f) => f.name.replace(/^\/+/, "") === "sfx/music-bed.mp3" && f.sizeInBytes > 1024,
      );
      if (hasMusicBed) {
        return staticFile("sfx/music-bed.mp3");
      }
      const hasDarkAmbientBed = files.some(
        (f) => f.name.replace(/^\/+/, "") === "sfx/dark_ambient_bed.wav" && f.sizeInBytes > 1024,
      );
      if (hasDarkAmbientBed) {
        return staticFile("sfx/dark_ambient_bed.wav");
      }
      const hasAmbient = files.some(
        (f) => f.name.replace(/^\/+/, "") === "sfx/ambient-drone.mp3" && f.sizeInBytes > 0,
      );
      if (hasAmbient) {
        return staticFile("sfx/ambient-drone.mp3");
      }
    }
  }
  return staticFile("sfx/music-bed.mp3");
};

const SfxTrigger: React.FC<{
  cue: SfxCueName;
  from: number;
  durationFrames?: number;
  volume?: number;
}> = ({ cue, from, durationFrames, volume = MICRO_SFX_MID_VOL }) => {
  const { fps } = useVideoConfig();
  const clampedVol = Math.min(SFX_VOLUME_CAP, Math.max(0, volume));
  const cueSrc = useMemo(() => resolveSfxCueSrc(cue), [cue]);
  const resolvedDuration = durationFrames ?? Math.max(18, Math.round(1.6 * fps));
  return (
    <Sequence from={Math.max(0, from)} durationInFrames={resolvedDuration} name={`SFX-${cue}`}>
      <Audio src={cueSrc} volume={clampedVol} />
    </Sequence>
  );
};

/**
 * Studio Podcast Audio Rig:
 * - Mastered voiceover at 1.0
 * - 18-frame moving-average RMS-ducked warm documentary music bed (0.11 under speech, swelling to 0.22 in pauses/settle, fading out over final 0.5s)
 * - Clean muffled bass-boom (0.25) ONLY at 0.0s hook & final revelation
 * - Ultra-subtle tactile pen-on-paper tick (0.12) on annotations (zero harsh whooshes)
 */
export const AudioRig: React.FC<AudioRigProps> = ({
  voiceSrc,
  scenes,
  timings,
  enableAmbientDrone = true,
  seamlessLoop = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const isLandscape = width > height;
  const resolvedVoice = resolveMediaSrc(voiceSrc);
  const musicBedSrc = useMemo(() => resolveMusicBedSrc(), []);
  const audioData = useAudioData(resolvedVoice);

  // Smooth RMS speech loudness over a ~0.6s centered moving average
  const smoothedRmsTable = useMemo(
    () => buildSmoothedRmsTable(audioData, durationInFrames, fps, Math.max(6, Math.round(0.6 * fps))),
    [audioData, durationInFrames, fps],
  );

  const sceneTransitions = useMemo(() => {
    const list: TransitionKind[] = [];
    for (let i = 0; i < scenes.length; i++) {
      const prev = i > 0 ? list[i - 1] : null;
      list.push(resolveSceneTransitionKind(scenes[i], i, prev));
    }
    return list;
  }, [scenes]);
  const speechActivity =
    smoothedRmsTable && frame >= 0 && frame < smoothedRmsTable.length
      ? smoothedRmsTable[frame]
      : 0;

  // Compute gentle 0.3-0.6s transition lift envelope around scene boundaries
  const transitionHalfWindow = Math.max(5, Math.round(0.24 * fps));
  const transitionLift = useMemo(() => {
    let peak = 0;
    for (let i = 1; i < timings.scenes.length; i++) {
      const dist = Math.abs(frame - timings.scenes[i].startFrame);
      if (dist <= transitionHalfWindow) {
        const w = Math.cos((dist / transitionHalfWindow) * (Math.PI / 2));
        if (w > peak) peak = w;
      }
    }
    return peak;
  }, [timings.scenes, frame, transitionHalfWindow]);

  // Dynamic Documentary Underscore Progression & Automatic Audio Ducking:
  // Scales subtle underscore tension (intro calm -> investigative pulse -> climax rise -> outro swell)
  // while automatically ducking to -21dB..-19dB under speech and swelling during 0.3s-0.8s pauses & 2.5s outro.
  const timelineRatio = durationInFrames > 0 ? frame / durationInFrames : 0;
  const actIntensityScale =
    timelineRatio < 0.14
      ? interpolate(timelineRatio, [0, 0.14], [0.85, 0.96], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
      : timelineRatio < 0.62
        ? 1.0
        : timelineRatio < 0.88
          ? interpolate(timelineRatio, [0.62, 0.85], [1.0, 1.18], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
          : 0.96;

  const isSeamlessLoop = Boolean(seamlessLoop || timings.seamlessLoop);
  const isSpeakingFactor = Math.min(1, Math.max(0, (speechActivity - 0.02) / 0.16)) * (1 - 0.55 * transitionLift);
  const outroFadeFrames = isSeamlessLoop ? 0 : Math.max(Math.round(0.45 * fps), timings.outroFadeFrames ?? Math.round(0.35 * fps));
  const outroAudioFade =
    outroFadeFrames > 0
      ? interpolate(
        frame,
        [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
        [1, 0],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
      )
      : 1;
  const baseDuckedBed =
    (MUSIC_BED_PAUSE_SWELL - isSpeakingFactor * (MUSIC_BED_PAUSE_SWELL - MUSIC_BED_DUCKED_MIN)) *
    actIntensityScale;
  const musicBedVolume = Math.min(0.22, baseDuckedBed) * outroAudioFade;

  const sceneTimingMap = useMemo(() => {
    const map = new Map<string, (typeof timings.scenes)[number]>();
    for (const s of timings.scenes) {
      map.set(s.sceneId, s);
    }
    return map;
  }, [timings]);

  return (
    <>
      <Audio src={resolvedVoice} volume={1.0} />

      {enableAmbientDrone ? (
        <Audio
          src={musicBedSrc}
          loop
          volume={musicBedVolume}
        />
      ) : null}

      {/* Pavlovian 0.40s Signature Stamp at frame 0 + subtle opening sub-bass impact */}
      <Sequence from={0} durationInFrames={Math.max(13, Math.round(0.45 * fps))} name="Pavlovian-Athar-Stamp">
        <Audio src={staticFile("sfx/athar_stamp.wav")} volume={ATHAR_STAMP_VOLUME} />
      </Sequence>

      <SfxTrigger
        cue="bass_impact"
        from={0}
        durationFrames={Math.max(24, Math.round(1.6 * fps))}
        volume={BASS_BOOM_VOLUME}
      />

      {scenes.map((scene, idx) => {
        const timing = sceneTimingMap.get(scene.id);
        const startFrame = timing ? timing.startFrame : idx * Math.round(8 * fps);
        const sceneDuration = timing ? timing.durationFrames : Math.round(8 * fps);
        const isFirst = idx === 0;
        const isFinal = idx === scenes.length - 1;
        const transitionKind = sceneTransitions[idx] ?? "whip_pan";
        const transitionSfx = TRANSITION_SFX_MAP[transitionKind];
        const hasChapterBumper =
          isLandscape &&
          idx > 0 &&
          ((timing?.bumperFrames ?? 0) > 0 || Boolean(scene.isChapterStart));
        const speechStartOffset = timing?.bumperFrames ?? 0;

        const hasAnnotations = (scene.annotations?.length ?? 0) > 0;
        const firstAnnotationOffset =
          speechStartOffset +
          Math.round((scene.annotations?.[0]?.atProgress ?? 0.24) * Math.max(1, sceneDuration - speechStartOffset));
        const archetype = scene.archetype ?? scene.type;
        const sceneWords = timings.words.filter((w) => w.sceneId === scene.id);

        // Enforce psychoacoustic discipline: bass impact ONLY at 0.0s hook & final revelation
        let resolvedSceneCue = scene.sfxCue;
        if (isFirst && (resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact")) {
          resolvedSceneCue = undefined; // Already triggered at exact frame 0
        } else if (!isFinal && (resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact")) {
          resolvedSceneCue = "chime_revelation";
        }
        const sceneCueVol =
          resolvedSceneCue === "bass-boom" || resolvedSceneCue === "bass_impact"
            ? BASS_BOOM_VOLUME
            : MICRO_SFX_MAX_VOL;
        const tpl = (scene.template || "").trim().toLowerCase();

        // Synchronized low-volume micro-SFX (-18dB to -22dB: 0.08..0.125) scaled by actual fps
        const microBeatCues: Array<{ key: string; cue: SfxCueName; from: number; vol: number; dur?: number }> = [];
        if (scene.microBeats && scene.microBeats.length > 0) {
          scene.microBeats.forEach((beat, bIdx) => {
            if (!beat.sfx) return;
            const offset =
              beat.atSec !== undefined
                ? Math.round(beat.atSec * fps)
                : Math.round((beat.atProgress ?? 0.35) * sceneDuration);
            microBeatCues.push({
              key: `mb-${bIdx}`,
              cue: beat.sfx,
              from: startFrame + Math.max(0, offset),
              vol: Math.min(MICRO_SFX_MAX_VOL, beat.volume ?? MICRO_SFX_MID_VOL),
              dur: Math.max(10, Math.round(0.45 * fps)),
            });
          });
        } else if (isFirst || archetype === "hook-card" || archetype === "HookCardScene" || tpl === "hook_impact") {
          microBeatCues.push(
            { key: "hook-whoosh", cue: "whip_whoosh", from: startFrame + 1, vol: MICRO_SFX_MID_VOL, dur: Math.max(8, Math.round(0.42 * fps)) },
            { key: "hook-brush-slash", cue: "brush_slash", from: startFrame + Math.max(2, Math.round(0.08 * fps)), vol: MICRO_SFX_MAX_VOL, dur: Math.max(10, Math.round(0.48 * fps)) },
          );
        } else if (archetype === "twist-card" || archetype === "TwistCardScene") {
          const strikeSpan = findPhraseFrameSpan(
            scene.strikeWord || scene.displayText.split(/\s+/)[0] || "",
            sceneWords,
            startFrame,
            sceneDuration,
            0.32,
            undefined,
            fps,
          );
          microBeatCues.push(
            { key: "twist-slide", cue: "dossier_flip", from: startFrame + Math.max(1, Math.round(0.07 * fps)), vol: MICRO_SFX_MID_VOL, dur: Math.max(8, Math.round(0.45 * fps)) },
            {
              key: "twist-slash",
              cue: "brush_slash",
              from: Math.max(startFrame + Math.round(0.24 * fps), strikeSpan.startFrame),
              vol: MICRO_SFX_MID_VOL,
              dur: Math.max(8, Math.round(0.42 * fps)),
            },
          );
        } else if (archetype === "book-card" || archetype === "BookCardScene" || tpl === "book_reveal") {
          const titleSpan = findPhraseFrameSpan(
            scene.bookTitle || scene.displayText,
            sceneWords,
            startFrame,
            sceneDuration,
            0.45,
            undefined,
            fps,
          );
          microBeatCues.push(
            { key: "book-slide", cue: "dossier_flip", from: startFrame + Math.max(1, Math.round(0.07 * fps)), vol: MICRO_SFX_MID_VOL, dur: Math.max(10, Math.round(0.5 * fps)) },
            {
              key: "book-stamp",
              cue: "ink_scratch",
              from: startFrame + Math.min(Math.round(0.32 * fps), Math.round(sceneDuration * 0.16)),
              vol: MICRO_SFX_LOW_VOL,
              dur: Math.max(8, Math.round(0.35 * fps)),
            },
          );
          if (!hasAnnotations) {
            microBeatCues.push({
              key: "book-ink",
              cue: "highlighter_sweep",
              from: Math.max(startFrame + Math.round(0.3 * fps), titleSpan.startFrame),
              vol: MICRO_SFX_LOW_VOL,
              dur: Math.max(8, Math.round(0.42 * fps)),
            });
          }
        } else if (archetype === "author-quote" || archetype === "AuthorQuoteScene") {
          const phraseSpan = findPhraseFrameSpan(
            scene.highlightCuePhrase || scene.highlightPhrase,
            sceneWords,
            startFrame,
            sceneDuration,
            0.66,
            undefined,
            fps,
          );
          microBeatCues.push(
            {
              key: "author-ink",
              cue: "ink_scratch",
              from: startFrame + Math.round(0.26 * fps),
              vol: MICRO_SFX_LOW_VOL,
              dur: Math.max(8, Math.round(0.36 * fps)),
            },
            {
              key: "quote-highlight",
              cue: "highlighter_sweep",
              from: Math.max(startFrame + Math.round(0.5 * fps), phraseSpan.startFrame),
              vol: MICRO_SFX_MID_VOL,
              dur: Math.max(8, Math.round(0.44 * fps)),
            },
          );
        } else if (archetype === "real-world-card" || archetype === "RealWorldCardScene") {
          const stampSpan = findPhraseFrameSpan(
            scene.stampText || "على أرض الواقع",
            sceneWords,
            startFrame,
            sceneDuration,
            0.05,
            undefined,
            fps,
          );
          const finalClauseWords = scene.displayText
            .split(/[،؛]/)
            .map((p) => p.trim())
            .filter(Boolean);
          const pinTrigger =
            scene.checkmarkCuePhrase?.trim() ||
            (finalClauseWords.length > 1
              ? finalClauseWords[finalClauseWords.length - 1].split(/\s+/).slice(0, 3).join(" ")
              : scene.displayText.split(/\s+/).slice(-3).join(" "));
          const pinSpan = findPhraseFrameSpan(
            pinTrigger,
            sceneWords,
            startFrame,
            sceneDuration,
            0.58,
            undefined,
            fps,
          );
          microBeatCues.push(
            { key: "field-flip", cue: "dossier_flip", from: startFrame + 1, vol: MICRO_SFX_MID_VOL, dur: Math.max(8, Math.round(0.45 * fps)) },
            {
              key: "field-stamp",
              cue: "paper_rip",
              from: startFrame + Math.max(2, Math.min(Math.round(0.34 * fps), stampSpan.startFrame - startFrame)),
              vol: MICRO_SFX_MID_VOL,
              dur: Math.max(8, Math.round(0.36 * fps)),
            },
            {
              key: "field-pin",
              cue: "ink_scratch",
              from: Math.max(startFrame + Math.round(0.45 * fps), pinSpan.startFrame),
              vol: MICRO_SFX_LOW_VOL,
              dur: Math.max(8, Math.round(0.36 * fps)),
            },
          );
        } else if (archetype === "signature-outro" || archetype === "SignatureOutroScene") {
          const brushSpan = findPhraseFrameSpan(
            scene.highlightPhrase || scene.displayText.split(/\s+/).slice(-3).join(" "),
            sceneWords,
            startFrame,
            sceneDuration,
            0.45,
            undefined,
            fps,
          );
          const brushStart = Math.max(startFrame + Math.round(0.2 * fps), brushSpan.startFrame);
          const stampSettle = startFrame + Math.max(Math.round(0.2 * fps), Math.round(sceneDuration * 0.18));
          microBeatCues.push(
            {
              key: "outro-brush",
              cue: "brush_slash",
              from: brushStart,
              vol: MICRO_SFX_MID_VOL,
              dur: Math.max(10, Math.round(0.48 * fps)),
            },
            {
              key: "outro-stamp",
              cue: "chime_revelation",
              from: stampSettle,
              vol: MICRO_SFX_MAX_VOL,
              dur: Math.max(12, Math.round(0.75 * fps)),
            },
          );
        }

        // Kinetic visual-beat mapped subtle SFX (charts/counters -> data tick, maps -> silky light_flare, collapses -> muted low-end sub-boom)
        if (
          tpl === "stat_timeline" ||
          archetype === "stat_timeline" ||
          scene.kineticAccent?.type === "counter" ||
          (scene.visual_beats || []).some((vb) => vb.module === "animated_chart" || vb.module === "rapid_counter")
        ) {
          const rollStart = startFrame + Math.round(sceneDuration * 0.14);
          [0, 0.22, 0.45].forEach((tickSec, tIdx) => {
            microBeatCues.push({
              key: `stat-tick-${tIdx}`,
              cue: "stat_tick",
              from: rollStart + Math.round(tickSec * fps),
              vol: tIdx === 2 ? MICRO_SFX_MID_VOL : MICRO_SFX_LOW_VOL,
              dur: Math.max(6, Math.round(0.25 * fps)),
            });
          });
        } else if ((scene.visual_beats || []).some((vb) => vb.module === "map_route")) {
          microBeatCues.push({
            key: "map-route-flare",
            cue: "light_flare",
            from: startFrame + Math.round(sceneDuration * 0.22),
            vol: MICRO_SFX_LOW_VOL,
            dur: Math.max(10, Math.round(0.45 * fps)),
          });
        } else if (
          String(scene.emotion) === "shock" ||
          String(scene.emotion) === "twist" ||
          (scene.visual_beats || []).some((vb) => vb.module === "decision_flow")
        ) {
          microBeatCues.push({
            key: "tension-riser",
            cue: String(scene.emotion) === "shock" ? "bass_impact" : "riser_tension",
            from: startFrame + Math.max(2, Math.round(sceneDuration * 0.18)),
            vol: String(scene.emotion) === "shock" ? BASS_BOOM_VOLUME : MICRO_SFX_LOW_VOL,
            dur: Math.max(12, Math.round(0.65 * fps)),
          });
        }

        // Highlighter swipe synced to red-highlighted key phrase when not already queued
        const redPhrase = scene.highlightPhrase || scene.highlightWords?.[0];
        if (
          (tpl === "peak_quote" || tpl === "pause_dossier" || redPhrase) &&
          !microBeatCues.some((mb) => mb.cue === "highlighter_sweep" || mb.cue === "brush_slash" || mb.cue === "marker-swipe")
        ) {
          const hlSpan = findPhraseFrameSpan(
            redPhrase || scene.displayText.split(/\s+/).slice(0, 3).join(" "),
            sceneWords,
            startFrame,
            sceneDuration,
            0.4,
            undefined,
            fps,
          );
          microBeatCues.push({
            key: "red-hl-swipe",
            cue: tpl === "pause_dossier" ? "highlighter_sweep" : "brush_slash",
            from: Math.max(startFrame + Math.round(0.14 * fps), hlSpan.startFrame),
            vol: MICRO_SFX_LOW_VOL,
            dur: Math.max(8, Math.round(0.42 * fps)),
          });
        }

        // Varied documentary micro-pulse beat on longer scenes (soft paper/dossier rustle or ink sweep — zero repetitive click/thud)
        const pulseFrameOffset = Math.round(2.4 * fps);
        if (sceneDuration > Math.round(3.2 * fps)) {
          const pulseAbs = startFrame + pulseFrameOffset;
          const nearbyExists = microBeatCues.some(
            (mb) => Math.abs(mb.from - pulseAbs) < Math.round(0.6 * fps),
          );
          if (!nearbyExists) {
            const VARIED_PULSE_CUES: SfxCueName[] = ["dossier_flip", "highlighter_sweep", "paper_rip", "ink_scratch"];
            microBeatCues.push({
              key: "micro-pulse-beat",
              cue: VARIED_PULSE_CUES[idx % VARIED_PULSE_CUES.length],
              from: pulseAbs,
              vol: MICRO_SFX_LOW_VOL,
              dur: Math.max(8, Math.round(0.36 * fps)),
            });
          }
        }

        return (
          <React.Fragment key={scene.id}>
            {idx > 0 ? (
              <SfxTrigger
                cue={transitionSfx}
                from={Math.max(0, startFrame - Math.round(0.06 * fps))}
                durationFrames={Math.max(10, Math.round(0.38 * fps))}
                volume={MICRO_SFX_MID_VOL}
              />
            ) : null}

            {hasChapterBumper ? (
              <>
                <SfxTrigger
                  cue="whip_whoosh"
                  from={startFrame}
                  durationFrames={Math.max(12, Math.round(0.55 * fps))}
                  volume={MICRO_SFX_LOW_VOL}
                />
                <SfxTrigger
                  cue="chime_revelation"
                  from={startFrame + Math.max(1, Math.round(0.07 * fps))}
                  durationFrames={Math.max(18, Math.round(0.9 * fps))}
                  volume={MICRO_SFX_MID_VOL}
                />
              </>
            ) : null}

            {resolvedSceneCue && resolvedSceneCue !== "ambient-drone" ? (
              <SfxTrigger
                cue={resolvedSceneCue}
                from={isFinal ? startFrame : startFrame + 1}
                durationFrames={Math.min(Math.round(2.5 * fps), sceneDuration)}
                volume={sceneCueVol}
              />
            ) : null}

            {hasAnnotations ? (
              <SfxTrigger
                cue="ink_scratch"
                from={startFrame + firstAnnotationOffset}
                durationFrames={Math.max(8, Math.round(0.28 * fps))}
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
      })}
    </>
  );
};
