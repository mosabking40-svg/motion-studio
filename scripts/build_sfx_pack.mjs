/**
 * Zero-dependency procedural studio SFX generator for Athar Studio.
 * Writes 7 crisp, non-clipping 44.1 kHz 16-bit mono RIFF/WAVE files directly into `public/sfx/`:
 * - whoosh.wav        (filtered noise sweep for whip_pan transitions)
 * - stamp_slam.wav    (low-mid punchy thud + crisp transient for stamp_text slams)
 * - sub_impact.wav    (deep sub-bass drop for WordSyncedDataHUD & dramatic reveals)
 * - paper_rustle.wav  (crisp multi-burst archival paper movement for cutout entrances)
 * - highlighter.wav   (subtle felt-tip marker stroke for ArchivalDocStage sweeps)
 * - riser.wav         (tension swell before key act turns)
 * - ping.wav          (subtle metallic pin/bell cue for station changes)
 *
 * Run: `node scripts/build_sfx_pack.mjs`
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(REPO_ROOT, "public", "sfx");
const SAMPLE_RATE = 44100;

/** Deterministic Mulberry32 PRNG for reproducible studio SFX renders */
function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function encodeWavMono16(samples, sampleRate = SAMPLE_RATE, peakTarget = 0.84) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  const scale = peak > 0.0001 ? peakTarget / peak : 1;

  // Apply gentle fade-in (3ms) and fade-out (10ms) to guarantee zero clicks
  const fadeIn = Math.min(samples.length, Math.round(0.003 * sampleRate));
  const fadeOut = Math.min(samples.length, Math.round(0.01 * sampleRate));

  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i += 1) {
    let env = 1;
    if (i < fadeIn) env *= i / Math.max(1, fadeIn);
    if (i > samples.length - fadeOut) env *= (samples.length - i) / Math.max(1, fadeOut);
    const val = Math.tanh(samples[i] * scale * 1.05) * env;
    const pcm = Math.round(clamp(val, -1, 1) * 32767);
    buffer.writeInt16LE(pcm, 44 + i * 2);
  }
  return buffer;
}

/** State-variable resonant bandpass filter sample step */
function createBiquadBandpass(freqHz, q) {
  let lp = 0;
  let bp = 0;
  return (x, nextFreqHz = freqHz, nextQ = q) => {
    const f = clamp((2 * Math.sin((Math.PI * clamp(nextFreqHz, 40, SAMPLE_RATE * 0.42)) / SAMPLE_RATE)), 0.001, 0.95);
    const damp = clamp(1 / Math.max(0.5, nextQ), 0.05, 1.8);
    const hp = x - lp - damp * bp;
    bp += f * hp;
    lp += f * bp;
    return bp;
  };
}

function synthWhoosh() {
  const dur = 0.46;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(101);
  const bpf = createBiquadBandpass(600, 1.8);
  const bpf2 = createBiquadBandpass(1200, 2.2);

  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    const noise = rng() * 2 - 1;
    // Asymmetric swell peaking around 38% for brisk whip_pan feel
    const env = Math.pow(Math.sin(Math.pow(u, 0.72) * Math.PI), 1.6);
    const fSweep = 240 + Math.pow(Math.sin(u * Math.PI), 0.9) * 2600;
    const air = bpf(noise, fSweep, 1.7) * 0.85 + bpf2(noise, fSweep * 1.65, 2.3) * 0.35;
    out[i] = air * env;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.8);
}

function synthStampSlam() {
  const dur = 0.38;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(202);
  const transientFilter = createBiquadBandpass(1800, 1.1);
  let phase = 0;

  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    // Pitch-dropped low-mid punchy thud
    const freq = 52 + 165 * Math.exp(-t * 28);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const body = Math.sin(phase) * Math.exp(-t * 11.5);
    // Crisp mechanical wooden/paper stamp slap transient
    const slapNoise = transientFilter(rng() * 2 - 1, 2100 - t * 2800, 1.2);
    const slap = slapNoise * Math.exp(-t * 58) * 1.35;
    // Tight sub click
    const knock = Math.sin(2 * Math.PI * 128 * t) * Math.exp(-t * 36) * 0.45;
    out[i] = body * 0.95 + slap + knock;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.88);
}

function synthSubImpact() {
  const dur = 1.28;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(303);
  const hitFilter = createBiquadBandpass(420, 0.9);
  let phase = 0;

  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const freq = 34 + 78 * Math.exp(-t * 6.5);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const sub = Math.sin(phase) * Math.exp(-t * 2.1);
    const harmonic = Math.sin(phase * 2.0) * 0.24 * Math.exp(-t * 4.5);
    const airHit = hitFilter(rng() * 2 - 1, 320, 0.9) * Math.exp(-t * 22) * 0.55;
    const attack = 1 - Math.exp(-t * 280);
    out[i] = (sub + harmonic + airHit) * attack;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.9);
}

function synthPaperRustle() {
  const dur = 0.42;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(404);
  const bpf = createBiquadBandpass(3200, 1.4);
  const bpfHigh = createBiquadBandpass(5600, 1.8);

  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const u = i / n;
    // Two quick paper-slide bursts mimicking lifting & placing archival card
    const b1 = Math.exp(-Math.pow((t - 0.08) / 0.045, 2));
    const b2 = Math.exp(-Math.pow((t - 0.24) / 0.075, 2)) * 0.82;
    const grain = (rng() > 0.25 ? 1 : 0.35) * (rng() * 2 - 1);
    const sweep = 2400 + Math.sin(u * Math.PI * 2) * 1400;
    out[i] = (bpf(grain, sweep, 1.3) * 0.72 + bpfHigh(grain, 5200, 1.7) * 0.38) * (b1 + b2);
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.72);
}

function synthHighlighter() {
  const dur = 0.36;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(505);
  const bpf = createBiquadBandpass(2400, 3.2);

  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    // Smooth felt-tip marker stroke with gentle texture ripple
    const env = Math.min(1, u * 10) * Math.min(1, (1 - u) * 7.5);
    const ripple = 0.78 + 0.22 * Math.sin(u * Math.PI * 9);
    const freq = 1950 + u * 900;
    const felt = bpf(rng() * 2 - 1, freq, 3.0);
    out[i] = felt * env * ripple;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.65);
}

function synthRiser() {
  const dur = 1.6;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(606);
  const bpf = createBiquadBandpass(400, 2.0);
  let p1 = 0;
  let p2 = 0;

  for (let i = 0; i < n; i += 1) {
    const u = i / n;
    // Exponential tension swell cutting sharply at climax
    const env = Math.pow(u, 2.15) * (u > 0.96 ? (1 - u) / 0.04 : 1);
    const fBase = 72 * Math.pow(4.2, u);
    p1 += (2 * Math.PI * fBase) / SAMPLE_RATE;
    p2 += (2 * Math.PI * (fBase * 1.498)) / SAMPLE_RATE;
    const tones = (Math.sin(p1) * 0.55 + Math.sin(p2) * 0.35) * env;
    const noiseSwell = bpf(rng() * 2 - 1, 320 + u * 3400, 2.2) * env * 0.58;
    out[i] = tones + noiseSwell;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.8);
}

function synthPing() {
  const dur = 0.78;
  const n = Math.round(dur * SAMPLE_RATE);
  const out = new Float32Array(n);

  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.exp(-t * 5.2);
    const envOver = Math.exp(-t * 11.5);
    // Warm archival brass pin / glass ping (D6 + A6 partial)
    const f1 = 1174.66;
    const f2 = 1760.0;
    const f3 = 2349.32;
    const attack = 1 - Math.exp(-t * 420);
    out[i] =
      (Math.sin(2 * Math.PI * f1 * t) * 0.7 * env +
        Math.sin(2 * Math.PI * f2 * t) * 0.25 * envOver +
        Math.sin(2 * Math.PI * f3 * t) * 0.14 * Math.exp(-t * 16)) *
      attack;
  }
  return encodeWavMono16(out, SAMPLE_RATE, 0.72);
}

export const BUNDLED_SFX_SPECS = [
  { file: "whoosh.wav", gen: synthWhoosh },
  { file: "stamp_slam.wav", gen: synthStampSlam },
  { file: "sub_impact.wav", gen: synthSubImpact },
  { file: "paper_rustle.wav", gen: synthPaperRustle },
  { file: "highlighter.wav", gen: synthHighlighter },
  { file: "riser.wav", gen: synthRiser },
  { file: "ping.wav", gen: synthPing },
];

export function buildSfxPack(outDir = OUT_DIR) {
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];
  for (const spec of BUNDLED_SFX_SPECS) {
    const buf = spec.gen();
    const target = path.join(outDir, spec.file);
    fs.writeFileSync(target, buf);
    results.push({ file: spec.file, path: target, bytes: buf.length });
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const built = buildSfxPack();
  for (const item of built) {
    console.log(`[sfx-pack] ${item.file} -> ${item.bytes} bytes`);
  }
}
