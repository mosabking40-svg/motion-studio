import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

const SAMPLE_RATE = 44100;
const SFX_DIR = path.resolve(process.cwd(), "public", "sfx");
const CACHE_DIR = path.resolve(os.tmpdir(), "motion-studio-sfx-cache");
const USER_AGENT = "MotionStudioEditorialBot/1.0 (https://github.com/motion-studio)";

function ensureFfmpeg() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error(
      `ffmpeg-static binary not found at: ${ffmpegPath || "(null)"}. Try reinstalling ffmpeg-static.`,
    );
  }
  return ffmpegPath;
}

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function renderWavBuffer(durationSec, sampleFn) {
  const totalSamples = Math.max(1, Math.floor(durationSec * SAMPLE_RATE));
  const dataBytes = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const raw = sampleFn(t, i, totalSamples);
    const clamped = Math.max(-0.98, Math.min(0.98, raw));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

function encodeFileWithFfmpeg(ffmpeg, inputPath, outMp3Path, argsBeforeInput = [], audioFilter = "") {
  const args = ["-y", ...argsBeforeInput, "-i", inputPath];
  if (audioFilter) {
    args.push("-af", audioFilter);
  }
  args.push("-vn", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "192k", outMp3Path);
  execFileSync(ffmpeg, args, { stdio: "pipe" });
}

async function fetchWithTimeout(url, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCommonsAudioFile(commonsTitle) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const safeName = commonsTitle.replace(/[^a-zA-Z0-9._-]/g, "_");
  const cachedPath = path.join(CACHE_DIR, safeName);
  if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 2048) {
    return cachedPath;
  }

  const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(commonsTitle)}&prop=imageinfo&iiprop=url|extmetadata&format=json`;
  const res = await fetchWithTimeout(apiUrl, 20000);
  if (!res.ok) {
    throw new Error(`Commons API HTTP ${res.status} for ${commonsTitle}`);
  }
  const json = await res.json();
  const pages = Object.values(json?.query?.pages || {});
  const info = pages[0]?.imageinfo?.[0];
  const fileUrl = info?.url;
  const license = info?.extmetadata?.LicenseShortName?.value || "";
  if (!fileUrl) {
    throw new Error(`No file URL found on Commons for ${commonsTitle}`);
  }
  if (license && !/public domain|cc0/i.test(license)) {
    throw new Error(`Refusing non-CC0/PD license "${license}" for ${commonsTitle}`);
  }

  const audioRes = await fetchWithTimeout(fileUrl, 45000);
  if (!audioRes.ok) {
    throw new Error(`Failed downloading ${fileUrl}: HTTP ${audioRes.status}`);
  }
  const buf = Buffer.from(await audioRes.arrayBuffer());
  if (buf.length < 1024) {
    throw new Error(`Downloaded audio too small (${buf.length} bytes) for ${commonsTitle}`);
  }
  fs.writeFileSync(cachedPath, buf);
  return cachedPath;
}

/**
 * Verified CC0 / Public Domain acoustic sources from Wikimedia Commons
 * with gentle warm-room fallback synthesis (strict lowpass <= 180Hz for ambient).
 */
function buildSfxSpecs() {
  const rng = createRng(20261129);
  let lp1 = 0;
  let lp2 = 0;
  const warmBrownNoise = () => {
    const white = rng() * 2 - 1;
    lp1 = lp1 * 0.94 + white * 0.06;
    lp2 = lp2 * 0.88 + lp1 * 0.12;
    return lp2 * 3.2;
  };

  return [
    {
      name: "paper-tear.mp3",
      commonsFiles: ["File:Book paper pages assorted.ogg", "File:Old book.ogg"],
      inputArgs: ["-ss", "0.25", "-t", "0.52"],
      filter: "highpass=f=240,lowpass=f=3800,afade=t=in:st=0:d=0.02,afade=t=out:st=0.34:d=0.18,loudnorm=I=-18:TP=-2:LRA=9",
      fallbackDuration: 0.45,
      fallbackFilter: "highpass=f=320,lowpass=f=2600,afade=t=in:st=0:d=0.02,afade=t=out:st=0.28:d=0.17",
      fallbackFn: (t) => {
        const env = Math.exp(-t * 8.5) * (0.45 + 0.55 * Math.abs(Math.sin(t * 78)));
        return warmBrownNoise() * env * 0.85;
      },
    },
    {
      name: "page-flip.mp3",
      commonsFiles: ["File:Turning a page.ogg", "File:Old book.ogg"],
      inputArgs: ["-ss", "0.05", "-t", "0.55"],
      filter: "highpass=f=200,lowpass=f=3200,afade=t=in:st=0:d=0.02,afade=t=out:st=0.38:d=0.17,loudnorm=I=-18:TP=-2:LRA=9",
      fallbackDuration: 0.42,
      fallbackFilter: "highpass=f=220,lowpass=f=2100,afade=t=in:st=0:d=0.02,afade=t=out:st=0.26:d=0.16",
      fallbackFn: (t) => {
        const p1 = Math.exp(-Math.pow((t - 0.1) / 0.05, 2));
        const p2 = Math.exp(-Math.pow((t - 0.24) / 0.06, 2)) * 0.7;
        return warmBrownNoise() * (p1 + p2) * 0.9;
      },
    },
    {
      name: "whip-pan.mp3",
      commonsFiles: ["File:Turning a page.ogg", "File:Book paper pages assorted.ogg"],
      inputArgs: ["-ss", "0.02", "-t", "0.28"],
      filter: "asetrate=44100*0.60,aresample=44100,highpass=f=90,lowpass=f=520,afade=t=in:st=0:d=0.08,afade=t=out:st=0.18:d=0.20,loudnorm=I=-22:TP=-2:LRA=9",
      fallbackDuration: 0.36,
      fallbackFilter: "highpass=f=85,lowpass=f=480,afade=t=in:st=0:d=0.10,afade=t=out:st=0.16:d=0.20",
      fallbackFn: (t) => {
        const env = Math.sin(Math.PI * (t / 0.36)) ** 2;
        return warmBrownNoise() * env * 0.72;
      },
    },
    {
      name: "pen-scratch.mp3",
      // Ultra-subtle tactile pen-on-paper tick (zero harsh breathy hiss/whoosh)
      commonsFiles: [],
      inputArgs: [],
      filter: "",
      fallbackDuration: 0.18,
      fallbackFilter: "highpass=f=340,lowpass=f=2400,afade=t=in:st=0:d=0.004,afade=t=out:st=0.11:d=0.07,loudnorm=I=-22:TP=-2:LRA=7",
      fallbackFn: (t) => {
        const tap1 = t >= 0.01 ? Math.exp(-(t - 0.01) * 95) * (0.65 * Math.sin(2 * Math.PI * 1080 * t) + 0.35 * warmBrownNoise()) : 0;
        const tap2 = t >= 0.075 ? Math.exp(-(t - 0.075) * 115) * (0.55 * Math.sin(2 * Math.PI * 1320 * t) + 0.45 * warmBrownNoise()) * 0.65 : 0;
        return (tap1 + tap2) * 0.85;
      },
    },
    {
      name: "clock-tick.mp3",
      commonsFiles: ["File:Clock ticking.ogg", "File:Alarm clock ticking.ogg"],
      inputArgs: ["-ss", "0.0", "-t", "1.4"],
      filter: "highpass=f=240,lowpass=f=4800,afade=t=in:st=0:d=0.02,afade=t=out:st=1.0:d=0.4,loudnorm=I=-19:TP=-2:LRA=9",
      fallbackDuration: 0.35,
      fallbackFilter: "highpass=f=300,lowpass=f=4200",
      fallbackFn: (t) => {
        const click = t >= 0.02 ? Math.exp(-(t - 0.02) * 105) * Math.sin(2 * Math.PI * 1650 * t) : 0;
        return click * 0.8;
      },
    },
    {
      name: "heartbeat.mp3",
      commonsFiles: ["File:Heartbeat mitral valve 150 bpm.ogg"],
      inputArgs: ["-ss", "0.0", "-t", "1.4"],
      filter: "lowpass=f=220,afade=t=in:st=0:d=0.03,afade=t=out:st=1.05:d=0.35,loudnorm=I=-18:TP=-2:LRA=9",
      fallbackDuration: 0.95,
      fallbackFilter: "lowpass=f=140",
      fallbackFn: (t) => {
        const lub = t >= 0.04 ? Math.exp(-(t - 0.04) * 16) * Math.sin(2 * Math.PI * 52 * (t - 0.04)) : 0;
        const dub = t >= 0.29 ? Math.exp(-(t - 0.29) * 18) * Math.sin(2 * Math.PI * 46 * (t - 0.29)) * 0.78 : 0;
        return (lub + dub) * 0.85;
      },
    },
    {
      name: "bass-boom.mp3",
      commonsFiles: [
        "File:240382 the-very-real-horst chinese-gong-finish-session-2014-06-10-29-143.wav",
        "File:Gong or bell vibrant (short).ogg",
      ],
      inputArgs: ["-ss", "0.0", "-t", "1.7"],
      filter: "lowpass=f=120,afade=t=in:st=0:d=0.015,afade=t=out:st=1.05:d=0.65,loudnorm=I=-18:TP=-2:LRA=9",
      fallbackDuration: 1.5,
      fallbackFilter: "lowpass=f=120,afade=t=in:st=0:d=0.015,afade=t=out:st=0.95:d=0.55",
      fallbackFn: (t) => {
        const phase = 2 * Math.PI * (34 * t + (62 / 11) * (1 - Math.exp(-t * 11)));
        return Math.sin(phase) * Math.min(1, t / 0.015) * Math.exp(-t * 2.7) * 0.9;
      },
    },
    {
      name: "riser.mp3",
      commonsFiles: [
        "File:Gong or bell vibrant (short).ogg",
        "File:240382 the-very-real-horst chinese-gong-finish-session-2014-06-10-29-143.wav",
      ],
      inputArgs: ["-ss", "0.0", "-t", "2.2"],
      filter: "areverse,lowpass=f=1600,afade=t=in:st=0:d=0.9,afade=t=out:st=2.05:d=0.15,loudnorm=I=-20:TP=-2:LRA=9",
      fallbackDuration: 2.1,
      fallbackFilter: "lowpass=f=900,afade=t=in:st=0:d=1.2,afade=t=out:st=1.95:d=0.15",
      fallbackFn: (t) => {
        const norm = Math.min(1, t / 2.0);
        return warmBrownNoise() * Math.pow(norm, 2.2) * 0.75;
      },
    },
    {
      name: "camera-click.mp3",
      commonsFiles: ["File:Holga shuttersound.ogg"],
      inputArgs: ["-ss", "0.0", "-t", "0.4"],
      filter: "highpass=f=320,lowpass=f=5200,afade=t=out:st=0.25:d=0.15,loudnorm=I=-18:TP=-2:LRA=9",
      fallbackDuration: 0.28,
      fallbackFilter: "highpass=f=450,lowpass=f=4200",
      fallbackFn: (t) => {
        const s1 = t >= 0.01 ? Math.exp(-(t - 0.01) * 145) * warmBrownNoise() : 0;
        const s2 = t >= 0.045 ? Math.exp(-(t - 0.045) * 165) * warmBrownNoise() * 0.7 : 0;
        return s1 + s2;
      },
    },
    {
      name: "chime-gold.mp3",
      commonsFiles: ["File:415061 gsb1039 clock-chime-tubebells-handbells-vibes.wav"],
      inputArgs: ["-ss", "0.0", "-t", "2.4"],
      filter: "highpass=f=180,lowpass=f=4200,afade=t=in:st=0:d=0.015,afade=t=out:st=1.6:d=0.8,loudnorm=I=-19:TP=-2:LRA=9",
      fallbackDuration: 2.2,
      fallbackFilter: "lowpass=f=2800",
      fallbackFn: (t) => {
        const attack = Math.min(1, t / 0.02);
        return (
          (Math.sin(2 * Math.PI * 293.66 * t) * 0.45 * Math.exp(-t * 1.9) +
            Math.sin(2 * Math.PI * 440.0 * t) * 0.3 * Math.exp(-t * 2.4)) *
          attack *
          0.75
        );
      },
    },
    {
      name: "whoosh-soft.mp3",
      commonsFiles: ["File:Turning a page.ogg", "File:Book paper pages assorted.ogg"],
      inputArgs: ["-ss", "0.0", "-t", "0.36"],
      filter: "asetrate=44100*0.58,aresample=44100,highpass=f=80,lowpass=f=760,afade=t=in:st=0:d=0.18,afade=t=out:st=0.32:d=0.28,loudnorm=I=-21:TP=-2:LRA=9",
      fallbackDuration: 0.52,
      fallbackFilter: "highpass=f=80,lowpass=f=550,afade=t=in:st=0:d=0.18,afade=t=out:st=0.28:d=0.24",
      fallbackFn: (t) => {
        const env = Math.sin(Math.PI * (t / 0.52)) ** 2;
        return warmBrownNoise() * env * 0.8;
      },
    },
    {
      name: "paper-slide.mp3",
      // Subtle soft archival paper slide on scene transitions (-19dB..-21dB when mixed)
      commonsFiles: [],
      inputArgs: [],
      filter: "",
      fallbackDuration: 0.32,
      fallbackFilter: "highpass=f=180,lowpass=f=1650,afade=t=in:st=0:d=0.04,afade=t=out:st=0.16:d=0.16,loudnorm=I=-22:TP=-3:LRA=7",
      fallbackFn: (t) => {
        const env = Math.sin(Math.PI * Math.min(1, t / 0.32)) ** 1.6 * Math.exp(-t * 3.8);
        return warmBrownNoise() * env * 0.72;
      },
    },
    {
      name: "marker-swipe.mp3",
      // Faint felt-tip highlighter swipe synced cleanly to red-highlighted key phrases
      commonsFiles: [],
      inputArgs: [],
      filter: "",
      fallbackDuration: 0.24,
      fallbackFilter: "highpass=f=320,lowpass=f=2200,afade=t=in:st=0:d=0.02,afade=t=out:st=0.12:d=0.12,loudnorm=I=-22:TP=-3:LRA=7",
      fallbackFn: (t) => {
        const env = Math.sin(Math.PI * Math.min(1, t / 0.24)) * Math.exp(-t * 4.5);
        const feltTexture = warmBrownNoise() * 0.65 + Math.sin(2 * Math.PI * 620 * t) * 0.14;
        return feltTexture * env * 0.75;
      },
    },
    {
      name: "stat-tick.mp3",
      // Crisp soft tactile tick for stat_timeline / kinetic counters
      commonsFiles: [],
      inputArgs: [],
      filter: "",
      fallbackDuration: 0.12,
      fallbackFilter: "highpass=f=380,lowpass=f=3200,afade=t=in:st=0:d=0.004,afade=t=out:st=0.06:d=0.06,loudnorm=I=-22:TP=-3:LRA=6",
      fallbackFn: (t) => {
        const click = t >= 0.006 ? Math.exp(-(t - 0.006) * 85) * (0.65 * Math.sin(2 * Math.PI * 1420 * t) + 0.35 * Math.sin(2 * Math.PI * 2180 * t)) : 0;
        return click * 0.75;
      },
    },
    {
      name: "ambient-drone.mp3",
      // Genuine CC0 warm low-passed room/pad atmosphere (strict lowpass=f=160, zero electronic hum/buzz)
      commonsFiles: [
        "File:Ambient music test, Yamaha CK61.flac",
        "File:Soft and Furious - 05 - Through the water and rain.ogg",
      ],
      inputArgs: ["-ss", "4.0", "-t", "42.0"],
      filter: "highpass=f=35,lowpass=f=160,afade=t=in:st=0:d=1.8,afade=t=out:st=40.0:d=2.0,loudnorm=I=-26:TP=-3:LRA=7",
      // Strict offline fallback: lowpass=f=160 warm room atmosphere, zero buzzing drone
      fallbackDuration: 36.0,
      fallbackFilter: "highpass=f=35,lowpass=f=160,afade=t=in:st=0:d=1.5,afade=t=out:st=34.5:d=1.5,loudnorm=I=-28:TP=-3:LRA=7",
      fallbackFn: (t) => {
        const roomAir = warmBrownNoise() * 0.22;
        const edge = Math.min(1, t / 0.5, (36.0 - t) / 0.5);
        return roomAir * Math.max(0, edge);
      },
    },
  ];
}

function renderNormalizedWavBuffer(durationSec, sampleFn, targetPeak = 0.88) {
  const totalSamples = Math.max(1, Math.floor(durationSec * SAMPLE_RATE));
  const rawSamples = new Float64Array(totalSamples);
  let peak = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    let env = 1.0;
    if (t < 0.006) {
      env *= 0.5 - 0.5 * Math.cos((Math.PI * t) / 0.006);
    }
    const rem = durationSec - t;
    if (rem < 0.03) {
      env *= 0.5 - 0.5 * Math.cos((Math.PI * Math.max(0, rem)) / 0.03);
    }
    const val = sampleFn(t, i, totalSamples) * Math.max(0, Math.min(1, env));
    rawSamples[i] = val;
    const aval = Math.abs(val);
    if (aval > peak) peak = aval;
  }

  const gain = peak > 1e-6 ? Math.min(4.0, targetPeak / peak) : 1.0;
  const dataBytes = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < totalSamples; i++) {
    const clamped = Math.max(-0.96, Math.min(0.96, rawSamples[i] * gain));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

function tryRunPythonSfxSuite(force) {
  const pySuitePath = path.resolve(process.cwd(), "scripts", "generate_sfx_suite.py");
  if (!fs.existsSync(pySuitePath)) return false;

  const candidates =
    process.platform === "win32"
      ? [
          ["python", [pySuitePath]],
          ["py", ["-3", pySuitePath]],
        ]
      : [
          ["python3", [pySuitePath]],
          ["python", [pySuitePath]],
        ];

  for (const [bin, baseArgs] of candidates) {
    const args = force ? [...baseArgs, "--force"] : baseArgs;
    const res = spawnSync(bin, args, { stdio: "inherit" });
    if (res.status === 0) {
      return true;
    }
  }
  return false;
}

function buildDarkAmbientBedWavBuffer() {
  const durationSec = 24.0;
  const nSamples = Math.round(durationSec * SAMPLE_RATE);
  const rng = createRng(20261205);
  const white = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) {
    white[i] = rng() * 2 - 1;
  }
  const airBuf = new Float64Array(nSamples);
  let lp1 = 0;
  let lp2 = 0;
  const alpha = 0.022;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < nSamples; i++) {
      lp1 += alpha * (white[i] - lp1);
      lp2 += alpha * (lp1 - lp2);
      airBuf[i] = lp2;
    }
  }

  const voices = [
    [1570, 0.38, 1, 0.2],
    [1571, 0.16, 2, 1.1],
    [2352, 0.28, 3, 0.7],
    [2353, 0.12, 2, 2.3],
    [3140, 0.19, 4, 1.4],
    [3139, 0.09, 3, 2.9],
    [4704, 0.04, 5, 0.5],
  ];
  const rawSamples = new Float64Array(nSamples);
  let peak = 0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < nSamples; i++) {
    const prog = i / nSamples;
    const macro = 0.88 + 0.12 * Math.sin(twoPi * 2 * prog + 0.3);
    let val = airBuf[i] * 0.24;
    for (const [cycles, gain, lfoCycles, ph] of voices) {
      const lfo = 0.78 + 0.22 * Math.sin(twoPi * lfoCycles * prog + ph);
      val += Math.sin(twoPi * cycles * prog + ph) * gain * lfo;
    }
    val *= macro;
    rawSamples[i] = val;
    const aval = Math.abs(val);
    if (aval > peak) peak = aval;
  }

  const gain = peak > 1e-6 ? Math.min(2.0, 0.42 / peak) : 1.0;
  const dataBytes = nSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < nSamples; i++) {
    const clamped = Math.max(-0.96, Math.min(0.96, rawSamples[i] * gain));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

function ensureWavSuiteInNode(force = false) {
  const mkBandpass = (seed, lpAlpha, hpAlpha) => {
    const rng = createRng(seed);
    let lp1 = 0;
    let lp2 = 0;
    let hpPrevIn = 0;
    let hpPrevOut = 0;
    return {
      lp: () => {
        const white = rng() * 2 - 1;
        lp1 += lpAlpha * (white - lp1);
        lp2 += lpAlpha * (lp1 - lp2);
        return lp2 * 2.4;
      },
      bp: () => {
        const white = rng() * 2 - 1;
        lp1 += lpAlpha * (white - lp1);
        lp2 += lpAlpha * (lp1 - lp2);
        const lp = lp2 * 2.4;
        const out = hpAlpha * (hpPrevOut + lp - hpPrevIn);
        hpPrevIn = lp;
        hpPrevOut = out;
        return out;
      },
    };
  };

  const wavSpecs = [
    {
      name: "athar_stamp.wav",
      dur: 0.4,
      peak: 0.88,
      makeFn: () => {
        const rng = createRng(20261203);
        return (t) => {
          const thudFreq = 40 + 56 * Math.exp(-t * 28);
          const thud = Math.sin(2 * Math.PI * thudFreq * t) * Math.exp(-t * 14) * 0.72;
          const snapEnv = Math.exp(-t * 36);
          const metallic =
            (Math.sin(2 * Math.PI * 1760 * t) * 0.22 +
              Math.sin(2 * Math.PI * 2940 * t) * 0.14) *
            snapEnv;
          const paperSnap = (rng() * 2 - 1) * Math.exp(-t * 48) * 0.2;
          return thud + metallic + paperSnap;
        };
      },
    },
    {
      name: "bass_impact.wav",
      dur: 0.95,
      peak: 0.88,
      makeFn: () => (t) => {
        const phase = 2 * Math.PI * (31 * t + (47 / 11.5) * (1 - Math.exp(-t * 11.5)));
        const sub = Math.sin(phase) * Math.exp(-t * 2.85);
        const body = Math.sin(phase * 2 + 0.35) * 0.22 * Math.exp(-t * 6.2);
        const click = Math.sin(2 * Math.PI * 115 * t) * Math.exp(-t * 55) * 0.18;
        return sub + body + click;
      },
    },
    {
      name: "brush_slash.wav",
      dur: 0.34,
      peak: 0.8,
      makeFn: () => {
        const flt = mkBandpass(41101, 0.22, 0.92);
        return (t) => {
          const norm = t / 0.34;
          const env = Math.sin(Math.PI * Math.min(1, norm)) ** 1.4 * Math.exp(-t * 4.2);
          return (flt.bp() * 0.95 + Math.sin(2 * Math.PI * (320 + 260 * norm) * t) * 0.16) * env;
        };
      },
    },
    {
      name: "whip_whoosh.wav",
      dur: 0.28,
      peak: 0.78,
      makeFn: () => {
        const flt = mkBandpass(41102, 0.11, 0.95);
        return (t) => {
          const norm = Math.min(1, t / 0.28);
          const bell = Math.sin(Math.PI * norm) ** 1.8;
          const subAir = Math.sin(2 * Math.PI * (95 + 85 * Math.sin(Math.PI * norm)) * t) * 0.18;
          return (flt.bp() * 0.9 + subAir) * bell;
        };
      },
    },
    {
      name: "light_flare.wav",
      dur: 0.48,
      peak: 0.74,
      makeFn: () => {
        const flt = mkBandpass(41103, 0.09, 0.97);
        return (t) => {
          const norm = Math.min(1, t / 0.48);
          const swell = Math.sin(Math.PI * norm) ** 1.5 * Math.exp(-t * 1.4);
          const shimmer =
            0.48 * Math.sin(2 * Math.PI * 293.66 * t) +
            0.34 * Math.sin(2 * Math.PI * 440.0 * t + 0.4) +
            0.22 * Math.sin(2 * Math.PI * 587.33 * t + 0.9);
          return (shimmer + flt.lp() * 0.28) * swell;
        };
      },
    },
    {
      name: "paper_rip.wav",
      dur: 0.36,
      peak: 0.82,
      makeFn: () => {
        const flt = mkBandpass(41104, 0.28, 0.88);
        return (t) => {
          const env =
            Math.exp(-t * 9.5) * (0.45 + 0.55 * Math.abs(Math.sin(t * 72))) +
            0.35 * Math.exp(-(((t - 0.11) / 0.045) ** 2));
          return flt.bp() * env;
        };
      },
    },
    {
      name: "punch_thud.wav",
      dur: 0.24,
      peak: 0.84,
      makeFn: () => (t) => {
        const phase = 2 * Math.PI * (46 * t + (74 / 26) * (1 - Math.exp(-t * 26)));
        return (
          Math.sin(phase) * Math.exp(-t * 15) * 0.85 +
          Math.sin(2 * Math.PI * 140 * t) * Math.exp(-t * 38) * 0.3
        );
      },
    },
    {
      name: "ink_scratch.wav",
      dur: 0.2,
      peak: 0.76,
      makeFn: () => {
        const flt = mkBandpass(41105, 0.24, 0.86);
        return (t) => {
          const tap1 =
            t >= 0.008
              ? Math.exp(-(t - 0.008) * 85) *
                (0.55 * Math.sin(2 * Math.PI * 1050 * t) + 0.45 * flt.bp())
              : 0;
          const tap2 =
            t >= 0.078
              ? Math.exp(-(t - 0.078) * 95) *
                (0.45 * Math.sin(2 * Math.PI * 1280 * t) + 0.55 * flt.bp()) *
                0.7
              : 0;
          return tap1 + tap2;
        };
      },
    },
    {
      name: "highlighter_sweep.wav",
      dur: 0.28,
      peak: 0.74,
      makeFn: () => {
        const flt = mkBandpass(41106, 0.18, 0.91);
        return (t) => {
          const env = Math.sin(Math.PI * Math.min(1, t / 0.28)) * Math.exp(-t * 3.4);
          return (flt.bp() * 0.72 + Math.sin(2 * Math.PI * 540 * t) * 0.14) * env;
        };
      },
    },
    {
      name: "stat_tick.wav",
      dur: 0.12,
      peak: 0.76,
      makeFn: () => (t) => {
        if (t < 0.004) return 0;
        const dt = t - 0.004;
        return (
          Math.exp(-dt * 88) *
          (0.65 * Math.sin(2 * Math.PI * 1380 * dt) + 0.35 * Math.sin(2 * Math.PI * 2120 * dt))
        );
      },
    },
    {
      name: "dossier_flip.wav",
      dur: 0.32,
      peak: 0.78,
      makeFn: () => {
        const flt = mkBandpass(41107, 0.15, 0.93);
        return (t) => {
          const p1 = Math.exp(-(((t - 0.07) / 0.04) ** 2));
          const p2 = Math.exp(-(((t - 0.18) / 0.055) ** 2)) * 0.75;
          return flt.bp() * (p1 + p2);
        };
      },
    },
    {
      name: "chime_revelation.wav",
      dur: 1.4,
      peak: 0.76,
      makeFn: () => (t) => {
        const attack = Math.min(1, t / 0.018);
        return (
          (Math.sin(2 * Math.PI * 293.66 * t) * 0.5 * Math.exp(-t * 1.9) +
            Math.sin(2 * Math.PI * 440 * t + 0.2) * 0.32 * Math.exp(-t * 2.5) +
            Math.sin(2 * Math.PI * 587.33 * t + 0.5) * 0.16 * Math.exp(-t * 3.4)) *
          attack
        );
      },
    },
    {
      name: "riser_tension.wav",
      dur: 1.2,
      peak: 0.75,
      makeFn: () => {
        const flt = mkBandpass(41108, 0.13, 0.94);
        return (t) => {
          const norm = Math.min(1, t / 1.2);
          return (flt.bp() * 0.75 + Math.sin(2 * Math.PI * (110 + 130 * norm) * t) * 0.22) * norm ** 2.4;
        };
      },
    },
  ];

  for (const spec of wavSpecs) {
    const outPath = path.join(SFX_DIR, spec.name);
    if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
      continue;
    }
    const wavBuf = renderNormalizedWavBuffer(spec.dur, spec.makeFn(), spec.peak);
    fs.writeFileSync(outPath, wavBuf);
    console.log(`[setup-sfx] Ready ${spec.name} (${wavBuf.length} bytes, studio-wav)`);
  }

  const darkBedPath = path.join(SFX_DIR, "dark_ambient_bed.wav");
  if (force || !fs.existsSync(darkBedPath) || fs.statSync(darkBedPath).size <= 512) {
    const bedBuf = buildDarkAmbientBedWavBuffer();
    fs.writeFileSync(darkBedPath, bedBuf);
    console.log(`[setup-sfx] Ready dark_ambient_bed.wav (${bedBuf.length} bytes, 24.0s seamless dark ambient drone)`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const wavOnly = args.includes("--wav-only");
  const ffmpeg = ensureFfmpeg();
  fs.mkdirSync(SFX_DIR, { recursive: true });

  const specs = buildSfxSpecs();
  if (!wavOnly) {
    for (const spec of specs) {
      const outPath = path.join(SFX_DIR, spec.name);
      if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
        continue;
      }
      let sourceLabel = "fallback-warm-filtered";
      let downloadedOk = false;

      for (const commonsTitle of spec.commonsFiles || []) {
        try {
          const rawPath = await resolveCommonsAudioFile(commonsTitle);
          encodeFileWithFfmpeg(ffmpeg, rawPath, outPath, spec.inputArgs || [], spec.filter || "");
          downloadedOk = true;
          sourceLabel = commonsTitle;
          break;
        } catch (err) {
          console.warn(`[setup-sfx] Could not use ${commonsTitle} for ${spec.name}: ${err.message}`);
        }
      }

      if (!downloadedOk) {
        const wav = renderWavBuffer(spec.fallbackDuration, spec.fallbackFn);
        const tmpWav = path.join(os.tmpdir(), `sfx-fb-${path.basename(spec.name, ".mp3")}-${Date.now()}.wav`);
        fs.writeFileSync(tmpWav, wav);
        try {
          encodeFileWithFfmpeg(ffmpeg, tmpWav, outPath, [], spec.fallbackFilter || "");
        } finally {
          if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
        }
      }

      const stat = fs.statSync(outPath);
      if (!stat.isFile() || stat.size === 0) {
        throw new Error(`Failed to generate valid SFX file: ${outPath}`);
      }
      console.log(`[setup-sfx] Ready ${spec.name} (${stat.size} bytes, src=${sourceLabel})`);
    }
  }

  if (!tryRunPythonSfxSuite(force)) {
    ensureWavSuiteInNode(force);
  }

  console.log(`[setup-sfx] All MP3 & 44.1kHz WAV SFX files ready in ${SFX_DIR}`);
}

main().catch((err) => {
  console.error("[setup-sfx] Fatal error:", err);
  process.exit(1);
});
