import React, { useMemo } from "react";
import { Audio } from "@remotion/media";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import type { MediaUtilsAudioData } from "@remotion/media-utils";
import { Sequence, getStaticFiles, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { findPhraseFrameSpan } from "./ArabicKineticText";
import type { SfxCueName, VideoSceneSpec, VideoTimings } from "./types";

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
  windowSize = 18,
): Float32Array | null => {
  if (!audioData || totalFrames <= 0) return null;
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

  if (windowSize <= 1) return raw;

  const backRadius = Math.floor((windowSize - 1) / 2);
  const fwdRadius = windowSize - 1 - backRadius;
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
  const audioData = useAudioData(resolved || staticFile("sfx/ambient-drone.mp3"));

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

const SFX_VOLUME_CAP = 0.30;
const ATHAR_STAMP_VOLUME = 0.28; // -11dB Pavlovian signature stamp at frame 0
const BASS_BOOM_VOLUME = 0.16;
const MICRO_SFX_LOW_VOL = 0.095; // ~-20.4dB
const MICRO_SFX_MID_VOL = 0.115; // ~-18.8dB
const MICRO_SFX_MAX_VOL = 0.125; // ~-18.0dB
const MUSIC_BED_IDLE_MAX = 0.20;
const MUSIC_BED_DUCKED_MIN = 0.085;

const SAFE_SFX_FALLBACK: Partial<Record<SfxCueName, SfxCueName>> = {
  "paper-slide": "page-flip",
  "marker-swipe": "pen-scratch",
  "stat-tick": "clock-tick",
};

const resolveSfxCueSrc = (cue: SfxCueName): string => {
  if (typeof document !== "undefined") {
    const files = getStaticFiles();
    if (files.length > 0) {
      const target = `sfx/${cue}.mp3`;
      if (files.some((f) => f.name.replace(/^\/+/, "") === target && f.sizeInBytes > 256)) {
        return staticFile(target);
      }
      const fb = SAFE_SFX_FALLBACK[cue];
      if (fb) {
        return staticFile(`sfx/${fb}.mp3`);
      }
    }
  }
  return staticFile(`sfx/${cue}.mp3`);
};

const resolveMusicBedSrc = (): string => {
  if (typeof document !== "undefined") {
    const files = getStaticFiles();
    if (files.length > 0) {
      const hasMusicBed = files.some(
        (f) => f.name.replace(/^\/+/, "") === "sfx/music-bed.mp3" && f.sizeInBytes > 1024,
      );
      if (hasMusicBed) {
        return staticFile("sfx/music-bed.mp3");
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
}> = ({ cue, from, durationFrames = 54, volume = MICRO_SFX_MID_VOL }) => {
  const clampedVol = Math.min(SFX_VOLUME_CAP, Math.max(0, volume));
  const cueSrc = useMemo(() => resolveSfxCueSrc(cue), [cue]);
  return (
    <Sequence from={Math.max(0, from)} durationInFrames={durationFrames} name={`SFX-${cue}`}>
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

  // Smooth RMS speech loudness over an 18-frame centered moving average
  const smoothedRmsTable = useMemo(
    () => buildSmoothedRmsTable(audioData, durationInFrames, fps, 18),
    [audioData, durationInFrames, fps],
  );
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

  // Automatic voiceover ducking: ~0.085 under speech, rising subtly up to ~0.20 in transitions & pauses
  const isSeamlessLoop = Boolean(seamlessLoop || timings.seamlessLoop);
  const isSpeakingFactor = Math.min(1, Math.max(0, (speechActivity - 0.025) / 0.18)) * (1 - 0.55 * transitionLift);
  const outroFadeFrames = isSeamlessLoop ? 0 : (timings.outroFadeFrames ?? Math.round(0.5 * fps));
  const outroAudioFade =
    outroFadeFrames > 0
      ? interpolate(
          frame,
          [Math.max(0, durationInFrames - outroFadeFrames), durationInFrames],
          [1, 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        )
      : 1;
  const musicBedVolume =
    (MUSIC_BED_IDLE_MAX - isSpeakingFactor * (MUSIC_BED_IDLE_MAX - MUSIC_BED_DUCKED_MIN)) *
    outroAudioFade;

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
      <Sequence durationInFrames={Math.max(13, Math.round(0.45 * fps))} name="Pavlovian-Athar-Stamp">
        <Audio src={staticFile("sfx/athar_stamp.wav")} volume={ATHAR_STAMP_VOLUME} />
      </Sequence>

      <SfxTrigger
        cue="bass-boom"
        from={0}
        durationFrames={Math.max(30, Math.round(1.6 * fps))}
        volume={BASS_BOOM_VOLUME}
      />

      {scenes.map((scene, idx) => {
        const timing = sceneTimingMap.get(scene.id);
        const startFrame = timing ? timing.startFrame : idx * Math.round(8 * fps);
        const sceneDuration = timing ? timing.durationFrames : Math.round(8 * fps);
        const isFirst = idx === 0;
        const isFinal = idx === scenes.length - 1;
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

        // Enforce psychoacoustic discipline: bass-boom ONLY at 0.0s hook & final revelation
        let resolvedSceneCue = scene.sfxCue;
        if (isFirst && resolvedSceneCue === "bass-boom") {
          resolvedSceneCue = undefined; // Already triggered at exact frame 0
        } else if (!isFinal && resolvedSceneCue === "bass-boom") {
          resolvedSceneCue = "chime-gold";
        }
        const sceneCueVol = resolvedSceneCue === "bass-boom" ? BASS_BOOM_VOLUME : MICRO_SFX_MAX_VOL;
        const tpl = (scene.template || "").trim().toLowerCase();

        // Synchronized low-volume micro-SFX (-18dB to -22dB: 0.08..0.125)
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
        } else if (archetype === "hook-card" || archetype === "HookCardScene") {
          microBeatCues.push(
            { key: "hook-whoosh", cue: "whoosh-soft", from: startFrame + 1, vol: MICRO_SFX_MID_VOL, dur: 15 },
            { key: "hook-snap", cue: "paper-tear", from: startFrame + 2, vol: MICRO_SFX_MAX_VOL, dur: 14 },
            {
              key: "hook-slash",
              cue: "marker-swipe",
              from: startFrame + 4,
              vol: MICRO_SFX_MID_VOL,
              dur: 12,
            },
          );
        } else if (archetype === "twist-card" || archetype === "TwistCardScene") {
          const strikeSpan = findPhraseFrameSpan(
            scene.strikeWord || scene.displayText.split(/\s+/)[0] || "",
            sceneWords,
            startFrame,
            sceneDuration,
            0.32,
            14,
          );
          microBeatCues.push(
            { key: "twist-slide", cue: "paper-slide", from: startFrame + 2, vol: MICRO_SFX_MID_VOL, dur: 14 },
            {
              key: "twist-slash",
              cue: "marker-swipe",
              from: Math.max(startFrame + 8, strikeSpan.startFrame),
              vol: MICRO_SFX_MID_VOL,
              dur: 12,
            },
          );
        } else if (archetype === "book-card" || archetype === "BookCardScene") {
          const titleSpan = findPhraseFrameSpan(
            scene.bookTitle || scene.displayText,
            sceneWords,
            startFrame,
            sceneDuration,
            0.45,
            Math.round(0.45 * fps),
          );
          microBeatCues.push(
            { key: "book-slide", cue: "page-flip", from: startFrame + 2, vol: MICRO_SFX_MID_VOL, dur: 16 },
            {
              key: "book-stamp",
              cue: "camera-click",
              from: startFrame + Math.min(10, Math.round(sceneDuration * 0.16)),
              vol: MICRO_SFX_MAX_VOL,
              dur: 12,
            },
          );
          if (!hasAnnotations) {
            microBeatCues.push({
              key: "book-ink",
              cue: "marker-swipe",
              from: Math.max(startFrame + 10, titleSpan.startFrame),
              vol: MICRO_SFX_LOW_VOL,
              dur: 10,
            });
          }
        } else if (archetype === "author-quote" || archetype === "AuthorQuoteScene") {
          const phraseSpan = findPhraseFrameSpan(
            scene.highlightCuePhrase || scene.highlightPhrase,
            sceneWords,
            startFrame,
            sceneDuration,
            0.66,
            Math.round(0.65 * fps),
          );
          microBeatCues.push(
            {
              key: "author-ink",
              cue: "pen-scratch",
              from: startFrame + 8,
              vol: MICRO_SFX_LOW_VOL,
              dur: 10,
            },
            {
              key: "quote-highlight",
              cue: "marker-swipe",
              from: Math.max(startFrame + 16, phraseSpan.startFrame),
              vol: MICRO_SFX_MID_VOL,
              dur: 12,
            },
          );
        } else if (archetype === "real-world-card" || archetype === "RealWorldCardScene") {
          const stampSpan = findPhraseFrameSpan(
            scene.stampText || "على أرض الواقع",
            sceneWords,
            startFrame,
            sceneDuration,
            0.05,
            12,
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
            Math.round(0.5 * fps),
          );
          microBeatCues.push(
            { key: "field-flip", cue: "paper-slide", from: startFrame + 1, vol: MICRO_SFX_MID_VOL, dur: 14 },
            {
              key: "field-stamp",
              cue: "camera-click",
              from: startFrame + Math.max(2, Math.min(10, stampSpan.startFrame - startFrame)),
              vol: MICRO_SFX_MAX_VOL,
              dur: 12,
            },
            {
              key: "field-pin",
              cue: "marker-swipe",
              from: Math.max(startFrame + 14, pinSpan.startFrame),
              vol: MICRO_SFX_LOW_VOL,
              dur: 10,
            },
          );
        } else if (archetype === "signature-outro" || archetype === "SignatureOutroScene") {
          const brushSpan = findPhraseFrameSpan(
            scene.highlightPhrase || scene.displayText.split(/\s+/).slice(-3).join(" "),
            sceneWords,
            startFrame,
            sceneDuration,
            0.45,
            Math.round(0.65 * fps),
          );
          const brushStart = Math.max(startFrame + 6, brushSpan.startFrame);
          const stampSettle = startFrame + Math.max(6, Math.round(sceneDuration * 0.18));
          microBeatCues.push(
            {
              key: "outro-brush",
              cue: "marker-swipe",
              from: brushStart,
              vol: MICRO_SFX_MID_VOL,
              dur: 14,
            },
            {
              key: "outro-stamp",
              cue: "camera-click",
              from: stampSettle,
              vol: MICRO_SFX_MAX_VOL,
              dur: 12,
            },
          );
        }

        // Crisp soft ticks during animated stat_timeline / kineticAccent counter roll
        if (
          tpl === "stat_timeline" ||
          archetype === "stat_timeline" ||
          scene.kineticAccent?.type === "counter"
        ) {
          const rollStart = startFrame + Math.round(sceneDuration * 0.14);
          [0, 6, 13].forEach((tickOff, tIdx) => {
            microBeatCues.push({
              key: `stat-tick-${tIdx}`,
              cue: "stat-tick",
              from: rollStart + tickOff,
              vol: tIdx === 2 ? MICRO_SFX_MID_VOL : MICRO_SFX_LOW_VOL,
              dur: 8,
            });
          });
        }

        // Subtle highlighter swipe synced to red-highlighted key phrase when not already queued
        const redPhrase = scene.highlightPhrase || scene.highlightWords?.[0];
        if (
          (tpl === "peak_quote" || redPhrase) &&
          !microBeatCues.some((mb) => mb.cue === "marker-swipe")
        ) {
          const hlSpan = findPhraseFrameSpan(
            redPhrase || scene.displayText.split(/\s+/).slice(0, 3).join(" "),
            sceneWords,
            startFrame,
            sceneDuration,
            0.4,
            12,
          );
          microBeatCues.push({
            key: "red-hl-swipe",
            cue: "marker-swipe",
            from: Math.max(startFrame + 4, hlSpan.startFrame),
            vol: MICRO_SFX_LOW_VOL,
            dur: 11,
          });
        }

        return (
          <React.Fragment key={scene.id}>
            {idx > 0 ? (
              <SfxTrigger
                cue="paper-slide"
                from={Math.max(0, startFrame - Math.round(0.12 * fps))}
                durationFrames={Math.max(10, Math.round(0.34 * fps))}
                volume={MICRO_SFX_MID_VOL}
              />
            ) : null}

            {hasChapterBumper ? (
              <>
                <SfxTrigger
                  cue="whoosh-soft"
                  from={startFrame}
                  durationFrames={Math.max(12, Math.round(0.55 * fps))}
                  volume={MICRO_SFX_LOW_VOL}
                />
                <SfxTrigger
                  cue="chime-gold"
                  from={startFrame + 2}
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
                cue="pen-scratch"
                from={startFrame + firstAnnotationOffset}
                durationFrames={Math.max(8, Math.round(0.25 * fps))}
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
