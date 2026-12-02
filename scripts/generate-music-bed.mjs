import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

const SAMPLE_RATE = 44100;
const DURATION_SEC = 60;
const TOTAL_FRAMES = SAMPLE_RATE * DURATION_SEC;
const OUT_PATH = path.resolve(process.cwd(), "public", "sfx", "music-bed.mp3");

function ensureFfmpeg() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error(`ffmpeg-static binary not found at: ${ffmpegPath || "(null)"}`);
  }
  return ffmpegPath;
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Adds a single soft felt-piano note wrapped circularly into the 60s stereo buffer
 * so the loop boundary at t=0 / t=60s has zero phase clicks or envelope discontinuities.
 */
function addFeltPianoNote(bufL, bufR, startSec, freq, velocity = 0.25, pan = 0, durationSec = 4.2) {
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const noteFrames = Math.round(durationSec * SAMPLE_RATE);
  const gainL = Math.cos(((pan + 1) * Math.PI) / 4) * velocity;
  const gainR = Math.sin(((pan + 1) * Math.PI) / 4) * velocity;
  const attackSec = 0.022;
  const decayRate = 1.05 + (freq / 440) * 0.65;

  for (let i = 0; i < noteFrames; i++) {
    const t = i / SAMPLE_RATE;
    const attack = t < attackSec ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attackSec) : 1;
    const tailFade =
      t > durationSec - 0.35
        ? 0.5 + 0.5 * Math.cos((Math.PI * (t - (durationSec - 0.35))) / 0.35)
        : 1;
    const env = attack * Math.exp(-t * decayRate) * tailFade;

    // Soft felt hammer thump + warm detuned dual-string piano harmonics (no harsh high partials)
    const feltThump =
      t < 0.06 ? Math.sin(2 * Math.PI * 105 * t) * Math.exp(-t * 52) * 0.09 : 0;
    const f1 =
      0.55 * Math.sin(2 * Math.PI * freq * t) +
      0.45 * Math.sin(2 * Math.PI * (freq + 0.16) * t + 0.4);
    const f2 = 0.16 * Math.sin(2 * Math.PI * freq * 2 * t) * Math.exp(-t * 1.9);
    const f3 = 0.035 * Math.sin(2 * Math.PI * freq * 3 * t) * Math.exp(-t * 3.4);

    const sample = (f1 + f2 + f3 + feltThump) * env;
    const idx = ((startIdx + i) % TOTAL_FRAMES + TOTAL_FRAMES) % TOTAL_FRAMES;
    bufL[idx] += sample * gainL;
    bufR[idx] += sample * gainR;
  }
}

/**
 * Adds an ultra-warm bowed cello/viola ensemble pad chord wrapped circularly.
 * Uses pure cosine-windowed soft harmonics with slow organic bow vibrato (zero saw/buzz).
 */
function addBowedPadChord(bufL, bufR, startSec, chordNotes, holdSec = 3.0, overlapSec = 2.0, velocity = 0.18) {
  const totalDur = holdSec + overlapSec;
  const startIdx = Math.round(startSec * SAMPLE_RATE);
  const frames = Math.round(totalDur * SAMPLE_RATE);
  const attackSec = 0.9;
  const releaseStart = holdSec - 0.15;
  const releaseDur = totalDur - releaseStart;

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
    for (let n = 0; n < chordNotes.length; n++) {
      const { freq, gain, pan } = chordNotes[n];
      const vibrato = 1 + 0.0022 * Math.sin(2 * Math.PI * (4.1 + n * 0.25) * t + n);
      const f = freq * vibrato;
      // Ultra-warm rounded string spectrum (no harsh upper harmonics)
      const vL =
        Math.sin(2 * Math.PI * (f - 0.11) * t + n * 1.1) +
        0.18 * Math.sin(2 * Math.PI * 2 * (f - 0.08) * t) +
        0.04 * Math.sin(2 * Math.PI * 3 * f * t);
      const vR =
        Math.sin(2 * Math.PI * (f + 0.11) * t + n * 1.7) +
        0.18 * Math.sin(2 * Math.PI * 2 * (f + 0.08) * t) +
        0.04 * Math.sin(2 * Math.PI * 3 * f * t);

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

/**
 * Adds a seamless continuous dark ambient documentary synth drone layer across the entire loop.
 * Uses exact integer cycles over TOTAL_FRAMES so t=0 and t=loopEnd join phase-continuously with zero gaps.
 */
function addContinuousDarkAmbientLayer(bufL, bufR) {
  const durationSec = TOTAL_FRAMES / SAMPLE_RATE;
  const voices = [
    { freq: 73.42, gain: 0.24, pan: -0.08, lfoCycles: 2 },   // D2 warm sub foundation
    { freq: 110.0, gain: 0.20, pan: 0.14, lfoCycles: 3 },    // A2 dark fifth
    { freq: 146.83, gain: 0.28, pan: -0.18, lfoCycles: 4 },  // D3 core body
    { freq: 174.61, gain: 0.21, pan: 0.24, lfoCycles: 5 },   // F3 minor color
    { freq: 220.0, gain: 0.15, pan: -0.26, lfoCycles: 6 },   // A3 airy halo
    { freq: 261.63, gain: 0.11, pan: 0.28, lfoCycles: 7 },   // C4 subtle tension
    { freq: 329.63, gain: 0.08, pan: -0.16, lfoCycles: 5 },  // E4 soft ninth
  ].map((v, idx) => {
    const baseCycles = Math.max(1, Math.round(v.freq * durationSec));
    return {
      ...v,
      cyclesL: baseCycles,
      cyclesR: baseCycles + (idx % 2 === 0 ? 1 : -1),
      phase: idx * 0.85,
      pL: Math.cos(((v.pan + 1) * Math.PI) / 4),
      pR: Math.sin(((v.pan + 1) * Math.PI) / 4),
    };
  });

  const baseLevel = 0.085;
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    const progress = i / TOTAL_FRAMES;
    // Slow global narrative breath (5 cycles = 12s per chord bar)
    const macroBreath = 0.90 + 0.10 * Math.sin(2 * Math.PI * 5 * progress);
    let sumL = 0;
    let sumR = 0;

    for (let v = 0; v < voices.length; v++) {
      const voice = voices[v];
      const shimmer = 0.78 + 0.22 * Math.sin(2 * Math.PI * voice.lfoCycles * progress + voice.phase);
      const phaseL = 2 * Math.PI * voice.cyclesL * progress + voice.phase;
      const phaseR = 2 * Math.PI * voice.cyclesR * progress + voice.phase * 1.15;

      const oscL =
        Math.sin(phaseL) +
        0.22 * Math.sin(2 * phaseL + 0.4) +
        0.04 * Math.sin(3 * phaseL);
      const oscR =
        Math.sin(phaseR) +
        0.22 * Math.sin(2 * phaseR + 0.4) +
        0.04 * Math.sin(3 * phaseR);

      sumL += oscL * voice.gain * shimmer * voice.pL;
      sumR += oscR * voice.gain * shimmer * voice.pR;
    }

    bufL[i] += sumL * baseLevel * macroBreath;
    bufR[i] += sumR * baseLevel * macroBreath;
  }
}

/**
 * Applies gentle circular low-passed stereo hall reverb so decay tails wrap seamlessly across 60s.
 */
function applyCircularHallReverb(dryL, dryR) {
  // Low-pass damp the reverb send first (< 720Hz) so the hall sounds dark & wooden, never metallic
  const sendL = new Float32Array(TOTAL_FRAMES);
  const sendR = new Float32Array(TOTAL_FRAMES);
  const alpha = 0.095;
  let lpL = 0;
  let lpR = 0;
  // Two passes to warm up circular state seamlessly
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < TOTAL_FRAMES; i++) {
      lpL += alpha * (dryL[i] - lpL);
      lpR += alpha * (dryR[i] - lpR);
      if (pass === 1) {
        sendL[i] = lpL;
        sendR[i] = lpR;
      }
    }
  }

  const outL = new Float32Array(TOTAL_FRAMES);
  const outR = new Float32Array(TOTAL_FRAMES);
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    outL[i] = dryL[i] * 0.78;
    outR[i] = dryR[i] * 0.78;
  }

  // Diffused prime-spaced hall reflection taps spanning 45ms .. 1950ms
  const rng = createRng(60241129);
  const tapCount = 30;
  for (let k = 0; k < tapCount; k++) {
    const delaySec = 0.045 + (k / tapCount) * 1.85 + rng() * 0.035;
    const delaySamples = Math.round(delaySec * SAMPLE_RATE);
    const decay = Math.exp(-delaySec * 1.85) * 0.055;
    const cross = k % 2 === 0 ? 0.35 : -0.35;

    for (let i = 0; i < TOTAL_FRAMES; i++) {
      const dst = (i + delaySamples) % TOTAL_FRAMES;
      const sL = sendL[i];
      const sR = sendR[i];
      outL[dst] += (sL * (1 - Math.abs(cross)) + sR * Math.abs(cross)) * decay;
      outR[dst] += (sR * (1 - Math.abs(cross)) + sL * Math.abs(cross)) * decay;
    }
  }

  return { outL, outR };
}

function writeStereoWav(outPath, bufL, bufR) {
  const dataBytes = TOTAL_FRAMES * 4;
  const wav = Buffer.alloc(44 + dataBytes);

  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(2, 22); // Stereo
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataBytes, 40);

  let peak = 0;
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    const aL = Math.abs(bufL[i]);
    const aR = Math.abs(bufR[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  const scale = peak > 0.85 ? 0.85 / peak : 1.0;

  for (let i = 0; i < TOTAL_FRAMES; i++) {
    const l = Math.max(-0.98, Math.min(0.98, bufL[i] * scale));
    const r = Math.max(-0.98, Math.min(0.98, bufR[i] * scale));
    wav.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    wav.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
  }
  fs.writeFileSync(outPath, wav);
}

function buildDMinorDocumentaryProgression() {
  // 60 BPM in 3/4 documentary waltz -> 3.0s per chord, 12.0s per cycle, 5 cycles = 60.0s seamless loop
  // Progression: Dm9 -> Bbmaj7 -> Gm7 -> Asus4
  const chords = [
    {
      name: "Dm9",
      pad: [
        { freq: 73.42, gain: 0.48, pan: -0.1 }, // D2
        { freq: 110.0, gain: 0.28, pan: 0.12 }, // A2
        { freq: 174.61, gain: 0.22, pan: -0.25 }, // F3
        { freq: 329.63, gain: 0.14, pan: 0.25 }, // E4
      ],
      piano: [
        { beat: 0.0, freq: 146.83, vel: 0.34, pan: -0.18, dur: 4.1 }, // D3
        { beat: 0.98, freq: 220.0, vel: 0.24, pan: 0.15, dur: 3.4 }, // A3
        { beat: 1.98, freq: 329.63, vel: 0.20, pan: 0.28, dur: 3.1 }, // E4
        { beat: 2.52, freq: 261.63, vel: 0.14, pan: -0.05, dur: 2.6 }, // C4
      ],
    },
    {
      name: "Bbmaj7",
      pad: [
        { freq: 58.27, gain: 0.48, pan: -0.12 }, // Bb1
        { freq: 116.54, gain: 0.26, pan: 0.1 }, // Bb2
        { freq: 174.61, gain: 0.22, pan: 0.24 }, // F3
        { freq: 220.0, gain: 0.16, pan: -0.22 }, // A3
      ],
      piano: [
        { beat: 0.0, freq: 116.54, vel: 0.33, pan: -0.2, dur: 4.0 }, // Bb2
        { beat: 1.01, freq: 174.61, vel: 0.23, pan: 0.16, dur: 3.3 }, // F3
        { beat: 2.0, freq: 293.66, vel: 0.21, pan: 0.24, dur: 3.0 }, // D4
      ],
    },
    {
      name: "Gm7",
      pad: [
        { freq: 98.0, gain: 0.45, pan: 0.08 }, // G2
        { freq: 146.83, gain: 0.26, pan: -0.18 }, // D3
        { freq: 174.61, gain: 0.21, pan: 0.22 }, // F3
        { freq: 233.08, gain: 0.15, pan: -0.24 }, // Bb3
      ],
      piano: [
        { beat: 0.0, freq: 98.0, vel: 0.34, pan: -0.15, dur: 4.0 }, // G2
        { beat: 1.0, freq: 174.61, vel: 0.22, pan: 0.18, dur: 3.3 }, // F3
        { beat: 1.99, freq: 233.08, vel: 0.20, pan: -0.2, dur: 3.0 }, // Bb3
        { beat: 2.5, freq: 293.66, vel: 0.14, pan: 0.22, dur: 2.5 }, // D4
      ],
    },
    {
      name: "Asus4",
      pad: [
        { freq: 55.0, gain: 0.46, pan: 0.0 }, // A1
        { freq: 110.0, gain: 0.28, pan: -0.14 }, // A2
        { freq: 146.83, gain: 0.22, pan: 0.22 }, // D3
        { freq: 164.81, gain: 0.18, pan: -0.2 }, // E3
      ],
      piano: [
        { beat: 0.0, freq: 110.0, vel: 0.32, pan: -0.16, dur: 4.1 }, // A2
        { beat: 1.01, freq: 164.81, vel: 0.23, pan: 0.14, dur: 3.2 }, // E3
        { beat: 2.02, freq: 293.66, vel: 0.20, pan: -0.18, dur: 3.0 }, // D4
      ],
    },
  ];

  const dryL = new Float32Array(TOTAL_FRAMES);
  const dryR = new Float32Array(TOTAL_FRAMES);
  const rng = createRng(19840412);

  const cycleCount = 5;
  const chordDur = 3.0; // 60 BPM (3 beats per bar)

  for (let cycle = 0; cycle < cycleCount; cycle++) {
    // Organic narrative swell across the 5 cycles, returning cleanly on cycle 5 for seamless wrap
    const cycleIntensity = [0.85, 0.96, 1.08, 0.98, 0.88][cycle];

    for (let cIdx = 0; cIdx < chords.length; cIdx++) {
      const chord = chords[cIdx];
      const barStartSec = cycle * 12.0 + cIdx * chordDur;

      addBowedPadChord(
        dryL,
        dryR,
        barStartSec,
        chord.pad,
        chordDur,
        2.0,
        0.18 * cycleIntensity,
      );

      for (const note of chord.piano) {
        const humanOffset = (rng() - 0.5) * 0.018;
        const velJitter = 0.92 + rng() * 0.16;
        addFeltPianoNote(
          dryL,
          dryR,
          barStartSec + note.beat + humanOffset,
          note.freq,
          note.vel * 0.42 * cycleIntensity * velJitter,
          note.pan,
          note.dur,
        );
      }

      // Sparse high felt documentary motif in middle cycles (cycle 1..3)
      if (cycle >= 1 && cycle <= 3) {
        const motifNotes = [349.23, 329.63, 293.66, 220.0]; // F4 -> E4 -> D4 -> A3
        addFeltPianoNote(
          dryL,
          dryR,
          barStartSec + 1.5,
          motifNotes[cIdx],
          0.065 * cycleIntensity,
          cIdx % 2 === 0 ? 0.28 : -0.28,
          3.2,
        );
      }
    }
  }

  addContinuousDarkAmbientLayer(dryL, dryR);
  return applyCircularHallReverb(dryL, dryR);
}

function masterWarmDocumentaryMp3(ffmpeg, rawWavPath, outMp3Path) {
  const preFilter = [
    "highpass=f=32",
    "lowpass=f=1550",
    "equalizer=f=180:width_type=o:width=1.4:g=2.0",
    "equalizer=f=420:width_type=o:width=1.3:g=-1.5",
  ].join(",");

  // Pass 1: measure true integrated LUFS so linear loudnorm preserves seamless loop dynamics
  const measureArgs = [
    "-y",
    "-i",
    rawWavPath,
    "-af",
    `${preFilter},loudnorm=I=-20:TP=-2.0:LRA=5:print_format=json`,
    "-f",
    "null",
    "-",
  ];
  const measureRes = spawnSync(ffmpeg, measureArgs, { encoding: "utf8" });
  const stderr = measureRes.stderr || "";
  const jsonMatch = /\{[\s\S]*"input_i"[\s\S]*\}/.exec(stderr);

  let loudnormStage = "loudnorm=I=-20:TP=-2.0:LRA=5";
  if (jsonMatch) {
    try {
      const m = JSON.parse(jsonMatch[0]);
      loudnormStage = [
        "loudnorm=I=-20:TP=-2.0:LRA=5",
        `measured_I=${m.input_i}`,
        `measured_TP=${m.input_tp}`,
        `measured_LRA=${m.input_lra}`,
        `measured_thresh=${m.input_thresh}`,
        `offset=${m.target_offset}`,
        "linear=true",
      ].join(":");
    } catch {
      // Fallback to single-pass loudnorm if JSON parse fails
    }
  }

  execFileSync(
    ffmpeg,
    [
      "-y",
      "-i",
      rawWavPath,
      "-af",
      `${preFilter},${loudnormStage}`,
      "-ar",
      "44100",
      "-ac",
      "2",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
      outMp3Path,
    ],
    { stdio: "pipe" },
  );
}

function main() {
  const ffmpeg = ensureFfmpeg();
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });

  console.log("[generate-music-bed] Synthesizing 60s D minor dark ambient synth pad & felt-piano...");
  const { outL, outR } = buildDMinorDocumentaryProgression();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "music-bed-"));
  const rawWavPath = path.join(tmpDir, "raw-music-bed.wav");
  try {
    writeStereoWav(rawWavPath, outL, outR);
    console.log("[generate-music-bed] Mastering with warm <1.55kHz LPF + -20 LUFS two-pass loudnorm...");
    masterWarmDocumentaryMp3(ffmpeg, rawWavPath, OUT_PATH);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const size = fs.statSync(OUT_PATH).size;
  if (size < 100 * 1024) {
    throw new Error(`Generated music-bed.mp3 unexpectedly small (${size} bytes)`);
  }
  console.log(`[generate-music-bed] Saved ${OUT_PATH} (${size} bytes, 60.0s seamless loop).`);
}

main();
