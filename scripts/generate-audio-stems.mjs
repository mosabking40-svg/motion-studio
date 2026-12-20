#!/usr/bin/env node
/**
 * Athar Studio Cinematic Audio Stem & Foley Masterer (`public/audio/`).
 *
 * - Reuses existing real documentary Foley WAVs from `public/sfx/` (warm-filtered & trimmed
 *   via bundled `ffmpeg-static` so they are felt, never loud or shrill).
 * - Synthesizes 3 seamlessly loopable 24s dark documentary underscore stems in pure JS + FFmpeg:
 *     1) `public/audio/mood_mystery.wav`    (Ch 1-2: dark investigative mystery, Dm drone + felt piano)
 *     2) `public/audio/mood_tension.wav`    (Ch 3: steady rising investigative pulse, 90 BPM muffled pulse)
 *     3) `public/audio/mood_resolution.wav` (Ch 4-5: warm grounded authoritative resolution, Dm9/F/C cello+piano)
 * - Skips any healthy existing file (> 4 KB) unless `--force` is passed so custom drop-in
 *   tracks placed by the user in `public/audio/` are NEVER overwritten.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import ffprobePath from "ffprobe-static";

const SAMPLE_RATE = 44100;
const LOOP_DURATION_SEC = 24;
const TOTAL_FRAMES = SAMPLE_RATE * LOOP_DURATION_SEC;
const AUDIO_DIR = path.resolve(process.cwd(), "public", "audio");
const SFX_DIR = path.resolve(process.cwd(), "public", "sfx");
const FORCE = process.argv.includes("--force");

function ensureBinary(binPath, label) {
  if (!binPath || !fs.existsSync(binPath)) {
    throw new Error(`${label} binary not found at: ${binPath || "(null)"}`);
  }
  return binPath;
}

function writeStereoWav(filePath, bufL, bufR, targetPeak = 0.78) {
  const n = bufL.length;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(bufL[i]), Math.abs(bufR[i]));
    if (a > peak) peak = a;
  }
  const gain = peak > 1e-6 ? Math.min(4.0, targetPeak / peak) : 1.0;

  const dataBytes = n * 4; // 2 channels * 2 bytes/sample
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(2, 22); // stereo
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 4, 28); // byte rate
  buffer.writeUInt16LE(4, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-0.96, Math.min(0.96, bufL[i] * gain));
    const r = Math.max(-0.96, Math.min(0.96, bufR[i] * gain));
    buffer.writeInt16LE(Math.round(l * 32767), offset);
    buffer.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(filePath, buffer);
}

/** Integer-cycle frequency wrapper so t=0 and t=LOOP_DURATION_SEC align with zero phase click. */
function snapFreqToLoop(freq) {
  const cycles = Math.max(1, Math.round(freq * LOOP_DURATION_SEC));
  return cycles / LOOP_DURATION_SEC;
}

function addWarmPadChord(bufL, bufR, startSec, notes, holdSec, overlapSec, velocity) {
  const totalDur = holdSec + overlapSec;
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const frames = Math.round(totalDur * SAMPLE_RATE);
  const attackSec = 1.1;
  const releaseStart = Math.max(attackSec, holdSec - 0.15);
  const releaseDur = Math.max(0.4, totalDur - releaseStart);

  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const attack = t < attackSec ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attackSec) : 1;
    const release =
      t > releaseStart
        ? 0.5 + 0.5 * Math.cos((Math.PI * Math.min(releaseDur, t - releaseStart)) / releaseDur)
        : 1;
    const env = attack * release * velocity;

    let sumL = 0;
    let sumR = 0;
    for (let n = 0; n < notes.length; n++) {
      const { freq, gain, pan } = notes[n];
      const f = snapFreqToLoop(freq);
      const vib = 1 + 0.0018 * Math.sin(2 * Math.PI * (3.5 + n * 0.2) * t + n);
      // Warm cello/viola spectrum — strong fundamental, gentle 2nd, whisper 3rd
      const vL =
        0.78 * Math.sin(2 * Math.PI * f * vib * t + n * 0.7) +
        0.18 * Math.sin(2 * Math.PI * f * 2 * t + 0.2) +
        0.04 * Math.sin(2 * Math.PI * f * 3 * t);
      const vR =
        0.78 * Math.sin(2 * Math.PI * f * vib * t + n * 1.15) +
        0.18 * Math.sin(2 * Math.PI * f * 2 * t + 0.55) +
        0.04 * Math.sin(2 * Math.PI * f * 3 * t + 0.3);
      const pL = Math.cos(((pan + 1) * Math.PI) / 4);
      const pR = Math.sin(((pan + 1) * Math.PI) / 4);
      sumL += vL * gain * pL;
      sumR += vR * gain * pR;
    }

    const idx = ((startIdx + i) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES;
    bufL[idx] += sumL * env;
    bufR[idx] += sumR * env;
  }
}

function addFeltNote(bufL, bufR, startSec, freq, velocity, pan, durSec = 4.6) {
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const frames = Math.round(durSec * SAMPLE_RATE);
  const gL = Math.cos(((pan + 1) * Math.PI) / 4) * velocity;
  const gR = Math.sin(((pan + 1) * Math.PI) / 4) * velocity;
  const f = snapFreqToLoop(freq);
  const attackSec = 0.032;
  const decay = 0.92 + (freq / 440) * 0.45;

  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const attack = t < attackSec ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attackSec) : 1;
    const tail =
      t > durSec - 0.4
        ? 0.5 + 0.5 * Math.cos((Math.PI * (t - (durSec - 0.4))) / 0.4)
        : 1;
    const env = attack * Math.exp(-t * decay) * tail;
    const felt = t < 0.055 ? Math.sin(2 * Math.PI * 92 * t) * Math.exp(-t * 58) * 0.07 : 0;
    const s =
      0.72 * Math.sin(2 * Math.PI * f * t) +
      0.22 * Math.sin(2 * Math.PI * (f + 0.14) * t + 0.35) +
      0.11 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t * 2.2) +
      felt;
    const idx = ((startIdx + i) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES;
    bufL[idx] += s * env * gL;
    bufR[idx] += s * env * gR;
  }
}

function addMuffledPulse(bufL, bufR, startSec, baseFreq = 55.0, velocity = 0.24) {
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const durSec = 0.52;
  const frames = Math.round(durSec * SAMPLE_RATE);
  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const attack = t < 0.018 ? 0.5 - 0.5 * Math.cos((Math.PI * t) / 0.018) : 1;
    const phase = 2 * Math.PI * (baseFreq * t + (22 / 14) * (1 - Math.exp(-t * 14)));
    const env = attack * Math.exp(-t * 6.8);
    const val = (Math.sin(phase) + 0.2 * Math.sin(phase * 2) * Math.exp(-t * 9)) * env * velocity;
    const idx = ((startIdx + i) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES;
    bufL[idx] += val * 0.96;
    bufR[idx] += val * 0.96;
  }
}

function addSubDrone(bufL, bufR, voices) {
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    const t = i / SAMPLE_RATE;
    let l = 0;
    let r = 0;
    for (let v = 0; v < voices.length; v++) {
      const { freq, gain, pan, lfoCycles } = voices[v];
      const f = snapFreqToLoop(freq);
      const lfo = 0.72 + 0.28 * Math.sin((2 * Math.PI * lfoCycles * t) / LOOP_DURATION_SEC + v * 1.1);
      const w = Math.sin(2 * Math.PI * f * t + v * 0.4) * gain * lfo;
      l += w * Math.cos(((pan + 1) * Math.PI) / 4);
      r += w * Math.sin(((pan + 1) * Math.PI) / 4);
    }
    bufL[i] += l;
    bufR[i] += r;
  }
}

function buildMoodMystery() {
  const L = new Float32Array(TOTAL_FRAMES);
  const R = new Float32Array(TOTAL_FRAMES);
  addSubDrone(L, R, [
    { freq: 73.42, gain: 0.28, pan: -0.06, lfoCycles: 2 }, // D2
    { freq: 110.0, gain: 0.16, pan: 0.12, lfoCycles: 3 },  // A2
    { freq: 146.83, gain: 0.10, pan: -0.22, lfoCycles: 4 }, // D3
  ]);
  const chords = [
    [
      { freq: 146.83, gain: 0.34, pan: -0.25 }, // D3
      { freq: 174.61, gain: 0.26, pan: 0.25 },  // F3
      { freq: 220.0, gain: 0.24, pan: 0.0 },    // A3
    ],
    [
      { freq: 116.54, gain: 0.34, pan: -0.2 },  // Bb2
      { freq: 174.61, gain: 0.26, pan: 0.22 },  // F3
      { freq: 220.0, gain: 0.20, pan: 0.35 },   // A3
    ],
    [
      { freq: 130.81, gain: 0.32, pan: -0.18 }, // C3
      { freq: 196.0, gain: 0.26, pan: 0.2 },    // G3
      { freq: 220.0, gain: 0.20, pan: -0.35 },  // A3
    ],
    [
      { freq: 110.0, gain: 0.34, pan: -0.15 },  // A2
      { freq: 164.81, gain: 0.24, pan: 0.25 },  // E3
      { freq: 207.65, gain: 0.18, pan: 0.05 },  // G#3 subtle tension
    ],
  ];
  chords.forEach((c, idx) => addWarmPadChord(L, R, idx * 6.0, c, 5.2, 2.8, 0.24));

  // Sparse investigative felt piano motif
  const motif = [
    [0.8, 293.66, 0.18, -0.2],
    [3.6, 349.23, 0.14, 0.22],
    [7.2, 329.63, 0.15, -0.15],
    [10.4, 220.0, 0.16, 0.18],
    [13.4, 261.63, 0.14, -0.24],
    [16.8, 293.66, 0.16, 0.14],
    [20.2, 277.18, 0.12, -0.12],
  ];
  for (const [sec, freq, vel, pan] of motif) addFeltNote(L, R, sec, freq, vel, pan, 4.8);
  return { L, R };
}

function buildMoodTension() {
  const L = new Float32Array(TOTAL_FRAMES);
  const R = new Float32Array(TOTAL_FRAMES);
  addSubDrone(L, R, [
    { freq: 55.0, gain: 0.24, pan: 0.0, lfoCycles: 3 },    // A1 deep undertone
    { freq: 73.42, gain: 0.26, pan: -0.12, lfoCycles: 4 }, // D2
    { freq: 103.83, gain: 0.12, pan: 0.24, lfoCycles: 5 }, // G#2 restrained unease
  ]);
  // Steady 90 BPM investigative double-pulse (exact 36 beats in 24s loop)
  for (let b = 0; b < 36; b++) {
    const tSec = b * (24 / 36);
    const barBeat = b % 4;
    if (barBeat === 0) addMuffledPulse(L, R, tSec, 52.0, 0.30);
    else if (barBeat === 2) addMuffledPulse(L, R, tSec, 58.0, 0.20);
    else addMuffledPulse(L, R, tSec, 48.0, 0.10);
  }
  const tensionChords = [
    [
      { freq: 146.83, gain: 0.34, pan: -0.28 },
      { freq: 174.61, gain: 0.26, pan: 0.28 },
      { freq: 233.08, gain: 0.24, pan: 0.05 }, // Bb3
    ],
    [
      { freq: 116.54, gain: 0.36, pan: -0.22 },
      { freq: 174.61, gain: 0.26, pan: 0.22 },
      { freq: 207.65, gain: 0.22, pan: -0.32 },
    ],
    [
      { freq: 130.81, gain: 0.34, pan: -0.2 },
      { freq: 196.0, gain: 0.28, pan: 0.2 },
      { freq: 233.08, gain: 0.24, pan: 0.3 },
    ],
    [
      { freq: 110.0, gain: 0.38, pan: -0.15 },
      { freq: 164.81, gain: 0.28, pan: 0.22 },
      { freq: 220.0, gain: 0.24, pan: 0.0 },
    ],
  ];
  tensionChords.forEach((c, idx) => addWarmPadChord(L, R, idx * 6.0, c, 5.4, 2.6, 0.28));
  // Subtle pulsing felt ostinato eighths
  const pulseNotes = [146.83, 174.61, 220.0, 174.61];
  for (let step = 0; step < 36; step++) {
    const t = step * (24 / 36);
    const freq = pulseNotes[step % pulseNotes.length];
    addFeltNote(L, R, t, freq, step % 4 === 0 ? 0.14 : 0.08, (step % 2 === 0 ? -0.28 : 0.28), 0.72);
  }
  return { L, R };
}

function buildMoodResolution() {
  const L = new Float32Array(TOTAL_FRAMES);
  const R = new Float32Array(TOTAL_FRAMES);
  addSubDrone(L, R, [
    { freq: 73.42, gain: 0.22, pan: -0.05, lfoCycles: 2 }, // D2
    { freq: 110.0, gain: 0.18, pan: 0.1, lfoCycles: 2 },   // A2 warm open fifth
  ]);
  // Grounded authoritative progression: Dm9 -> Bbmaj7 -> Fmaj7 -> Cadd9
  const resChords = [
    [
      { freq: 146.83, gain: 0.34, pan: -0.3 },
      { freq: 220.0, gain: 0.28, pan: 0.15 },
      { freq: 261.63, gain: 0.22, pan: 0.32 },
      { freq: 329.63, gain: 0.18, pan: -0.1 },
    ],
    [
      { freq: 116.54, gain: 0.34, pan: -0.26 },
      { freq: 174.61, gain: 0.28, pan: 0.22 },
      { freq: 220.0, gain: 0.24, pan: 0.05 },
      { freq: 293.66, gain: 0.18, pan: -0.2 },
    ],
    [
      { freq: 174.61, gain: 0.32, pan: -0.22 },
      { freq: 220.0, gain: 0.26, pan: 0.25 },
      { freq: 261.63, gain: 0.24, pan: -0.3 },
      { freq: 329.63, gain: 0.20, pan: 0.12 },
    ],
    [
      { freq: 130.81, gain: 0.34, pan: -0.2 },
      { freq: 196.0, gain: 0.28, pan: 0.2 },
      { freq: 293.66, gain: 0.24, pan: -0.15 },
      { freq: 329.63, gain: 0.18, pan: 0.3 },
    ],
  ];
  resChords.forEach((c, idx) => addWarmPadChord(L, R, idx * 6.0, c, 5.5, 2.5, 0.28));
  // Authoritative calm felt piano voicings
  const melody = [
    [0.5, 293.66, 0.20, -0.18],
    [2.6, 329.63, 0.16, 0.2],
    [6.5, 349.23, 0.19, -0.15],
    [9.2, 293.66, 0.16, 0.18],
    [12.5, 440.0, 0.15, -0.22],
    [15.4, 392.0, 0.16, 0.16],
    [18.6, 329.63, 0.18, -0.12],
    [21.4, 293.66, 0.17, 0.1],
  ];
  for (const [sec, freq, vel, pan] of melody) addFeltNote(L, R, sec, freq, vel, pan, 5.2);
  return { L, R };
}

function isHealthyAudio(filePath) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).size > 4096;
  } catch {
    return false;
  }
}

function masterMoodStem(ffmpeg, name, builder) {
  const outPath = path.join(AUDIO_DIR, `${name}.wav`);
  if (!FORCE && isHealthyAudio(outPath)) {
    console.log(`[audio-stems] Skipping existing healthy ${name}.wav`);
    return outPath;
  }
  const tmpRaw = path.join(os.tmpdir(), `athar-${name}-raw.wav`);
  const { L, R } = builder();
  writeStereoWav(tmpRaw, L, R, 0.80);
  // Warm analog-style low-pass roll-off (eliminates any harsh upper sheen) + gentle loudness safety
  execFileSync(
    ffmpeg,
    [
      "-y",
      "-i", tmpRaw,
      "-af", "highpass=f=36,lowpass=f=2400,acompressor=threshold=-18dB:ratio=2.5:attack=25:release=250,volume=0.88",
      "-ar", String(SAMPLE_RATE),
      "-ac", "2",
      "-c:a", "pcm_s16le",
      outPath,
    ],
    { stdio: "pipe" },
  );
  try { fs.unlinkSync(tmpRaw); } catch {}
  console.log(`[audio-stems] Generated ${outPath} (${fs.statSync(outPath).size} bytes)`);
  return outPath;
}

function masterFoleyFromExisting(ffmpeg, outName, srcName, filterChain) {
  const outPath = path.join(AUDIO_DIR, `${outName}.wav`);
  if (!FORCE && isHealthyAudio(outPath)) {
    console.log(`[audio-stems] Skipping existing healthy ${outName}.wav`);
    return outPath;
  }
  const srcPath = path.join(SFX_DIR, srcName);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Expected existing SFX asset not found: ${srcPath}`);
  }
  execFileSync(
    ffmpeg,
    [
      "-y",
      "-i", srcPath,
      "-af", filterChain,
      "-ar", String(SAMPLE_RATE),
      "-ac", "1",
      "-c:a", "pcm_s16le",
      outPath,
    ],
    { stdio: "pipe" },
  );
  console.log(`[audio-stems] Mastered ${outName}.wav from public/sfx/${srcName} (${fs.statSync(outPath).size} bytes)`);
  return outPath;
}

function probeFile(ffprobe, filePath) {
  try {
    const out = execFileSync(
      ffprobe,
      ["-v", "error", "-show_entries", "format=duration:stream=sample_rate,channels", "-of", "compact=p=0:nk=1", filePath],
      { encoding: "utf8" },
    );
    return out.trim().replace(/\s+/g, " | ");
  } catch {
    return "probe-skipped";
  }
}

function main() {
  const ffmpeg = ensureBinary(ffmpegPath, "ffmpeg-static");
  const ffprobe = ffprobePath?.path && fs.existsSync(ffprobePath.path) ? ffprobePath.path : null;
  fs.mkdirSync(AUDIO_DIR, { recursive: true });

  const outputs = [
    masterMoodStem(ffmpeg, "mood_mystery", buildMoodMystery),
    masterMoodStem(ffmpeg, "mood_tension", buildMoodTension),
    masterMoodStem(ffmpeg, "mood_resolution", buildMoodResolution),
    // Reuse & warmly master existing real documentary Foley WAVs from public/sfx/
    masterFoleyFromExisting(
      ffmpeg,
      "sfx_sub_hit",
      "bass_impact.wav",
      "lowpass=f=240,volume=0.86,afade=t=out:st=0.72:d=0.23",
    ),
    masterFoleyFromExisting(
      ffmpeg,
      "sfx_paper",
      "dossier_flip.wav",
      "highpass=f=240,lowpass=f=3200,volume=0.82",
    ),
    masterFoleyFromExisting(
      ffmpeg,
      "sfx_marker",
      "highlighter_sweep.wav",
      "highpass=f=420,lowpass=f=4200,volume=0.78",
    ),
    masterFoleyFromExisting(
      ffmpeg,
      "sfx_stamp",
      "punch_thud.wav",
      "lowpass=f=440,volume=0.84",
    ),
    masterFoleyFromExisting(
      ffmpeg,
      "sfx_whoosh",
      "whip_whoosh.wav",
      "highpass=f=180,lowpass=f=2600,volume=0.74",
    ),
  ];

  console.log("\n[audio-stems] Drop-in asset verification:");
  for (const fp of outputs) {
    const rel = path.relative(process.cwd(), fp).replace(/\\/g, "/");
    const sz = fs.statSync(fp).size;
    const info = ffprobe ? probeFile(ffprobe, fp) : "";
    console.log(`  - ${rel} (${(sz / 1024).toFixed(1)} KB) ${info}`);
  }
}

main();
