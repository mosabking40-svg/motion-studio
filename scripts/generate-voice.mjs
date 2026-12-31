import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const DEFAULT_SHORT_FPS = 30;
const DEFAULT_YOUTUBE_FPS = 30;
const COMPOSITION_TAIL_BUFFER_MS = 180;
const YOUTUBE_OUTRO_STING_SEC = 2.5;
const VERTICAL_SAFETY_TAIL_MS = 65;
const VERTICAL_INTER_CLAUSE_TAIL_MS = 35;
const VERTICAL_PAUSE_COMMA_MS = 45;
const VERTICAL_PAUSE_ELLIPSIS_MS = 60;
const MIN_VERTICAL_WPM = 138;
const TARGET_VERTICAL_WPM = 152;
const ATEMPO_MIN = 0.95;
const ATEMPO_MAX = 1.15;
const YOUTUBE_ATEMPO = 1.06;
const TIKTOK_ATEMPO = 1.10;
const SILENCE_REMOVE_STOP_DURATION_SEC = 0.20;
const INTERMEDIATE_TAIL_PAD_MS = 180;
const FINAL_TAIL_PAD_MS = 200;
const FINAL_FADE_OUT_MS = 120;
const DEFAULT_GEMINI_TTS_VOICE = "Charon";
const DEFAULT_VOICE_FALLBACK_ORDER = ["Orus", "Achird", "Fenrir", "Charon"];
// Warmer natural storyteller voices prioritized first (`Orus` -> `Achird` -> `Fenrir` -> fallback `Charon`),
// configurable via `ATHAR_TTS_VOICE`.
// CRITICAL: Never prepend ARABIC instructions into `contents` (Gemini reads Arabic prompt words aloud!).
// Use a concise ENGLISH delivery instruction ending in `:\n\n` before the Arabic narration, with
// automatic failover to raw `Charon` (no style directive) if any preferred voice or style cue fails.
const ALLOWED_LOCKED_GEMINI_VOICES = new Set(["Orus", "Achird", "Fenrir", "Charon", "Gacrux", "Zubenelgenubi"]);
const GEMINI_LOCKED_STYLE_DIRECTIVE =
  "Read the following Arabic narration as a calm, warm, engaging Arab documentary storyteller talking directly to one listener. Use a natural conversational tempo, subtle micro-breaths at commas, genuine rising curiosity on questions, subtle emphasis on contrasts, and natural unvoiced sukun on pause endings. Read in natural contemporary Arabic YouTube narration: soften and drop classical case endings (i'rab) and unnecessary tanween at natural pauses using light sukun, never sounding like a classical grammar textbook. Avoid any robotic news-anchor cadence or theatrical shouting:";
const TTS_INSTRUCTION_LEAK_RE =
  /(?:اقرأ\s+بصوت(?:\s+راوٍ?\s+وثائقي\s+عربي)?[^:\n]{0,260}:?\s*|نفس\s+النبرة\s+والطبقة\s+الصوتية[^:\n]{0,200}:?\s*)/g;

/**
 * Strip any accidental Arabic style/performance instruction leaked before narration text.
 */
export function stripLeakedTtsDirective(text) {
  return String(text || "")
    .replace(TTS_INSTRUCTION_LEAK_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strip ALL Arabic tanween (ً ٌ ٍ) and ALL final-letter harakat (َ ُ ِ ْ) on EVERY word,
 * preserving ONLY shadda (ّ) and internal vowel marks on non-final letters where needed.
 */
export function stripFinalCaseEndings(text) {
  const tokens = String(text || "").split(/\s+/).filter(Boolean);
  return tokens
    .map((tok) => {
      const m = /^(.*?)([،,.:؛!؟?…—–"'«»()]*)$/.exec(tok);
      if (!m) return tok;
      let core = m[1];
      const trail = m[2];
      if (core && /[\u0621-\u064A]/.test(core)) {
        core = core.replace(/[\u064B\u064C\u064D]+/g, "");
        core = core.replace(/[\u064E\u064F\u0650\u0652]*(\u0651)[\u064E\u064F\u0650\u0652]*$/g, "$1");
        core = core.replace(/[\u064E\u064F\u0650\u0652]+$/g, "");
        core = core.replace(/([\u0621-\u064A])[\u064E\u064F\u0650](\u0647)$/g, "$1$2");
      }
      return `${core}${trail}`;
    })
    .join(" ");
}

/**
 * Build the ordered natural Gemini TTS voice fallback chain:
 * `ATHAR_TTS_VOICE` (if set) -> `Orus` -> `Achird` -> `Fenrir` -> proven fallback `Charon`.
 */
export function resolveVoicePreferenceOrder(voiceFlag, voiceCfg = {}, envVoice = process.env.ATHAR_TTS_VOICE || process.env.GEMINI_TTS_VOICE) {
  const ordered = [];
  const push = (v) => {
    const clean = String(v || "").trim();
    if (clean && !ordered.includes(clean)) ordered.push(clean);
  };
  if (voiceFlag) push(voiceFlag);
  if (envVoice) push(envVoice);
  if (voiceCfg?.gemini_tts_voice) push(voiceCfg.gemini_tts_voice);
  for (const v of DEFAULT_VOICE_FALLBACK_ORDER) push(v);
  return ordered;
}

/**
 * Build the exact Gemini TTS request payload.
 * When `includeStyleDirective` is true (default), prepends the concise English storyteller cue before `\n\n`.
 * On failover to safe raw `Charon`, callers pass `{ includeStyleDirective: false }`.
 */
export function buildGeminiTtsRequestBody(
  text,
  voiceName = DEFAULT_GEMINI_TTS_VOICE,
  { includeStyleDirective = true } = {},
) {
  const lockedVoice = resolveLockedGeminiVoice(voiceName);
  const cleanNarration = stripFinalCaseEndings(stripLeakedTtsDirective(stripSsmlTags(text)));
  if (!cleanNarration) {
    throw new Error("Cannot synthesize empty narration text via Gemini TTS.");
  }
  const partText = includeStyleDirective && GEMINI_LOCKED_STYLE_DIRECTIVE
    ? `${GEMINI_LOCKED_STYLE_DIRECTIVE}\n\n${cleanNarration}`
    : cleanNarration;
  return {
    contents: [{ parts: [{ text: partText }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: lockedVoice } } },
    },
  };
}

/**
 * Resolve preferred Gemini TTS voice (`ATHAR_TTS_VOICE` -> `Orus` -> `Charon` fallback).
 */
export function resolveLockedGeminiVoice(voiceFlag, voiceCfg = {}, envVoice = process.env.ATHAR_TTS_VOICE || process.env.GEMINI_TTS_VOICE) {
  const raw = String(voiceFlag || voiceCfg?.gemini_tts_voice || envVoice || DEFAULT_VOICE_FALLBACK_ORDER[0] || DEFAULT_GEMINI_TTS_VOICE).trim();
  if (!raw) return DEFAULT_GEMINI_TTS_VOICE;
  if (ALLOWED_LOCKED_GEMINI_VOICES.has(raw)) return raw;
  return raw;
}

/**
 * Group scenes into the fewest possible large continuous TTS chunks (1-2 calls total)
 * so Gemini TTS maintains identical vocal timbre across the entire episode without drifting.
 */
export function buildVoiceChunks(ttsList, scenes = [], { maxWordsPerChunk = 460, maxChunks = 2 } = {}) {
  const count = ttsList.length;
  if (count === 0) return [];
  const wordCounts = ttsList.map((txt) => Math.max(1, stripSsmlTags(txt).split(/\s+/).filter(Boolean).length));
  const totalWords = wordCounts.reduce((a, b) => a + b, 0);
  if (count === 1 || totalWords <= maxWordsPerChunk || maxChunks <= 1) {
    return [{ startIdx: 0, endIdx: count, indices: Array.from({ length: count }, (_, i) => i), text: ttsList.join("\n\n"), words: totalWords }];
  }

  // Prefer splitting cleanly at the chapter boundary closest to the word midpoint
  const halfWords = totalWords / 2;
  let bestSplit = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  let acc = 0;
  for (let i = 1; i < count; i += 1) {
    acc += wordCounts[i - 1];
    const dist = Math.abs(acc - halfWords);
    const sc = scenes[i] || {};
    const isChapterEdge = Boolean(sc.isChapterStart) || (sc.chapter_number && scenes[i - 1]?.chapter_number && sc.chapter_number !== scenes[i - 1].chapter_number);
    const score = dist - (isChapterEdge ? 60 : 0);
    if (score < bestScore) {
      bestScore = score;
      bestSplit = i;
    }
  }

  const chunkAIndices = Array.from({ length: bestSplit }, (_, i) => i);
  const chunkBIndices = Array.from({ length: count - bestSplit }, (_, i) => bestSplit + i);
  return [
    {
      startIdx: 0,
      endIdx: bestSplit,
      indices: chunkAIndices,
      text: chunkAIndices.map((i) => ttsList[i]).join("\n\n"),
      words: chunkAIndices.reduce((s, i) => s + wordCounts[i], 0),
    },
    {
      startIdx: bestSplit,
      endIdx: count,
      indices: chunkBIndices,
      text: chunkBIndices.map((i) => ttsList[i]).join("\n\n"),
      words: chunkBIndices.reduce((s, i) => s + wordCounts[i], 0),
    },
  ];
}

export { DEFAULT_GEMINI_TTS_VOICE, DEFAULT_VOICE_FALLBACK_ORDER, GEMINI_LOCKED_STYLE_DIRECTIVE };

function resolveTargetFps(script, explicitFpsFlag) {
  const explicit = Number(explicitFpsFlag || script?.fps || 0);
  if (explicit === 60 || explicit === 30) {
    return explicit;
  }
  return String(script?.platform || "").trim().toLowerCase() === "youtube"
    ? DEFAULT_YOUTUBE_FPS
    : DEFAULT_SHORT_FPS;
}

function getFfprobePath() {
  const p = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic?.path;
  if (!p || !fs.existsSync(p)) {
    throw new Error(`ffprobe-static binary not found at: ${p || "(null)"}`);
  }
  return p;
}

function getFfmpegPath() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error(`ffmpeg-static binary not found at: ${ffmpegPath || "(null)"}`);
  }
  return ffmpegPath;
}

function probeDurationMs(ffprobe, audioFilePath) {
  const out = execFileSync(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioFilePath,
    ],
    { encoding: "utf8" },
  ).trim();
  const sec = Number.parseFloat(out);
  if (!Number.isFinite(sec) || sec <= 0) {
    throw new Error(`Invalid duration probed for ${audioFilePath}: "${out}"`);
  }
  return Math.round(sec * 1000);
}

function createSilenceWav(outWavPath, durationMs, sampleRate = 44100) {
  const numSamples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  fs.writeFileSync(outWavPath, buf);
}

function stripSsmlTags(text) {
  return text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const DUPLICATE_PARTICLES = new Set([
  "و", "ف", "ب", "ك", "ل", "ال", "في", "من", "على", "الى", "عن", "ان",
  "ما", "لا", "قد", "لم", "لن", "او", "ثم", "بل", "هذا", "هذه", "التي", "الذي",
]);

function normalizeArabicWord(token) {
  return (token || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();
}

function isWordToken(token) {
  return normalizeArabicWord(token).length > 0;
}

function sanitizeArabicForTts(text, preserveTashkeelAndBreaks = true) {
  let s = stripSsmlTags(text || "");
  if (!s) return "";

  // Fix detached tatweel article stubs like "الـ اللطف" or "والـ لطف"
  s = s.replace(/(?<!\S)([وفبك])?ال\u0640+\s+(?=ال[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p || "");
  s = s.replace(/(?<!\S)([وفبك])?ال\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])/g, (_, p) => `${p || ""}ال`);
  s = s.replace(/(?<!\S)([وفبكل])\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p);
  s = s.replace(/\u0640/g, "");
  s = s.replace(/(?<!\S)([وفبك])?ال\s+(?=ال[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p || "");
  s = s.replace(/(^|\s)تطبيق\s+العملي(?=\s|$)/g, "$1التطبيق العملي");

  if (preserveTashkeelAndBreaks) {
    s = s.replace(/\.{3,}|…+/g, "…");
    s = s.replace(/\s*[—–]{1,2}\s*/g, " — ");
  } else {
    s = s.replace(/\.{3,}|…+/g, "، ");
    s = s.replace(/\s*[—–]+\s*/g, " ");
  }
  s = s.replace(/[،,]{2,}/g, "،");
  s = s.replace(/(?<!\.)\.\.(?!\.)/g, ".");
  s = s.replace(/[؟?]{2,}/g, "؟");
  s = s.replace(/!{2,}/g, "!");
  s = s.replace(/[«»"'()]/g, "");
  s = s.replace(/\s+([،.؛!؟:…])/g, "$1");
  s = s.replace(/([،؛:])([^\s\d،.؛!؟:…])/g, "$1 $2");

  const tokens = s.split(/\s+/).filter(Boolean);
  const deduped = [];
  for (const tok of tokens) {
    const norm = normalizeArabicWord(tok);
    if (deduped.length > 0) {
      const prevNorm = normalizeArabicWord(deduped[deduped.length - 1]);
      if (norm && norm === prevNorm && DUPLICATE_PARTICLES.has(norm)) {
        if (/[،.؛!؟:…]$/.test(tok) && !/[،.؛!؟:…]$/.test(deduped[deduped.length - 1])) {
          deduped[deduped.length - 1] = tok;
        }
        continue;
      }
    }
    deduped.push(tok);
  }
  return deduped.join(" ").replace(/\s+/g, " ").trim();
}

function applyPausalSukoonToWord(wordCore) {
  if (!wordCore) return wordCore;
  // Critical: Leave Taa Marbuta ('ة') unvoweled before pause so Gemini TTS never clips it as harsh 'ت'
  if (/\u0629[\u064B-\u065F\u0670]*$/.test(wordCore)) {
    return wordCore.replace(/(\u0629)[\u064B-\u065F\u0670]+$/, "$1");
  }
  if (/(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$/.test(wordCore)) {
    return wordCore.replace(/(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$/, "\u0651");
  }
  if (/([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$/.test(wordCore)) {
    return wordCore.replace(/([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$/, "$1");
  }
  return wordCore.replace(/([^\u0627\u0649\u0648\u064A\u0629\s])[\u064E\u064F\u0650\u064C\u064D]+$/, "$1\u0652");
}

function enforcePausalSukoon(text) {
  const tokens = String(text || "").split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";
  const wordIndices = [];
  tokens.forEach((t, idx) => {
    if (isWordToken(t)) wordIndices.push(idx);
  });
  if (wordIndices.length === 0) return text;
  const lastWordIdx = wordIndices[wordIndices.length - 1];
  return tokens
    .map((tok, idx) => {
      if (!isWordToken(tok)) return tok;
      const nextTok = idx + 1 < tokens.length ? tokens[idx + 1] : "";
      const hasPausePunct = /[،,.:؛!؟?…—–]+$/.test(tok);
      const followedByPause = Boolean(nextTok && /^[—–…،,.:؛!؟?]+$/.test(nextTok));
      if (idx === lastWordIdx || hasPausePunct || followedByPause) {
        const m = /^(.*?)([،,.:؛!؟?…—–"'«»()]*)$/.exec(tok);
        if (m) {
          return `${applyPausalSukoonToWord(m[1])}${m[2]}`;
        }
      }
      return tok;
    })
    .join(" ");
}

function parseBreakMs(tag) {
  const match = /time\s*=\s*["']\s*(\d+(?:\.\d+)?)\s*(ms|s)\s*["']/i.exec(tag);
  if (!match) return 120;
  const val = Number.parseFloat(match[1]);
  const ms = match[2].toLowerCase() === "s" ? Math.round(val * 1000) : Math.round(val);
  return Math.max(85, Math.min(220, ms));
}

export function buildMasteringChain() {
  // Single-pass warm podcast vocal mastering chain (ZERO tempo stretch or silence trim!)
  return [
    "highpass=f=75",
    "equalizer=f=180:t=q:w=1.2:g=2.0",
    "equalizer=f=3500:t=q:w=1.8:g=-2.5",
    "equalizer=f=8500:t=q:w=1.0:g=1.2",
    "acompressor=threshold=-20dB:ratio=2.5:attack=12:release=140:makeup=2",
    "loudnorm=I=-16:TP=-1.5:LRA=9",
  ].join(",");
}

/**
 * Fault-tolerant single-pass warm podcast vocal mastering (preserves exact audio duration & alignment!).
 * Safely copies raw audio untouched if FFmpeg is missing or any filter flag errors.
 */
export function applyWarmPodcastMastering(ffmpeg, inAudioPath, outAudioPath) {
  const chain = buildMasteringChain();
  try {
    execFileSync(
      ffmpeg,
      ["-y", "-i", inAudioPath, "-af", chain, "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", outAudioPath],
      { stdio: "pipe" },
    );
    return { mastered: true, chain };
  } catch (err) {
    console.warn(`[generate-voice] Warm podcast FFmpeg mastering fallback (${err.message}); preserving raw voice.`);
    fs.copyFileSync(inAudioPath, outAudioPath);
    return { mastered: false, chain };
  }
}

function resolveSceneProsody(scene, baseRate, basePitch, explicitRate, explicitPitch) {
  return {
    rate: explicitRate || scene.voiceRate || baseRate,
    pitch: explicitPitch || scene.voicePitch || basePitch,
  };
}

function detectBoundSilenceBoundsMs(ffmpeg, audioPath, totalDurationMs) {
  const res = spawnSync(
    ffmpeg,
    ["-i", audioPath, "-af", "silencedetect=noise=-42dB:d=0.02", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const stderr = res.stderr || "";
  let leadEndMs = 0;
  let trailStartMs = totalDurationMs;

  const lines = stderr.split(/\r?\n/);
  let currentStartMs = null;
  for (const line of lines) {
    const startMatch = /silence_start:\s*([\d.]+)/.exec(line);
    if (startMatch) {
      currentStartMs = Math.round(Number.parseFloat(startMatch[1]) * 1000);
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch) {
      const endMs = Math.round(Number.parseFloat(endMatch[1]) * 1000);
      if (currentStartMs !== null && currentStartMs <= 40) {
        leadEndMs = Math.max(leadEndMs, endMs);
      }
      if (currentStartMs !== null && endMs >= totalDurationMs - 50) {
        trailStartMs = Math.min(trailStartMs, currentStartMs);
      }
      currentStartMs = null;
    }
  }
  if (currentStartMs !== null && currentStartMs > 180) {
    trailStartMs = Math.min(trailStartMs, currentStartMs);
  }
  return { leadEndMs, trailStartMs };
}

// Athar Studio uses Gemini Native Documentary TTS exclusively (zero robotic fallback).

function trimAndPadSceneWavWithFfmpeg(
  ffmpeg,
  ffprobe,
  rawPath,
  prepWavPath,
  leadKeepMs,
  tailPadMs,
  wordCount = 0,
  isYoutube = false,
) {
  const rawDurMs = probeDurationMs(ffprobe, rawPath);
  const { leadEndMs, trailStartMs } = detectBoundSilenceBoundsMs(ffmpeg, rawPath, rawDurMs);
  const speechEndMs = Math.max(leadEndMs + 120, trailStartMs);
  const speechSec = Math.max(0.2, (speechEndMs - leadEndMs) / 1000);
  const rawWpm = wordCount > 0 ? (wordCount / speechSec) * 60 : TARGET_VERTICAL_WPM;
  let atempoFactor = isYoutube ? YOUTUBE_ATEMPO : TIKTOK_ATEMPO;
  if (!isYoutube && wordCount >= 2 && speechSec >= 0.3 && rawWpm < MIN_VERTICAL_WPM) {
    const wpmBoost = Number(
      Math.max(TIKTOK_ATEMPO, Math.min(ATEMPO_MAX, TARGET_VERTICAL_WPM / Math.max(1, rawWpm))).toFixed(3),
    );
    atempoFactor = wpmBoost;
  }
  atempoFactor = Math.max(ATEMPO_MIN, Math.min(ATEMPO_MAX, atempoFactor));

  const trimStartMs = Math.max(0, leadEndMs - Math.max(6, leadKeepMs));
  const preAtempoTailMs = Math.round(Math.max(20, tailPadMs) * atempoFactor);
  const targetEndMs = speechEndMs + preAtempoTailMs;
  const trimEndMs = Math.min(rawDurMs, targetEndMs);
  const extraPadSec = Math.max(0, (targetEndMs - rawDurMs) / 1000);
  const totalOutSec = Math.max(0.15, (trimEndMs - trimStartMs) / 1000 + extraPadSec);
  const fadeOutSt = Math.max(0.05, totalOutSec - 0.01);

  const filters = [
    `atrim=start=${(trimStartMs / 1000).toFixed(3)}:end=${(trimEndMs / 1000).toFixed(3)}`,
    "asetpts=PTS-STARTPTS",
    extraPadSec > 0.005 ? `apad=pad_dur=${extraPadSec.toFixed(3)}` : null,
    "afade=t=in:st=0:d=0.005",
    `afade=t=out:st=${fadeOutSt.toFixed(3)}:d=0.010`,
  ]
    .filter(Boolean)
    .join(",");

  execFileSync(
    ffmpeg,
    ["-y", "-i", rawPath, "-af", filters, "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", prepWavPath],
    { stdio: "pipe" },
  );
  return {
    trimStartMs: Math.max(0, leadEndMs - 20),
    rawOutDurMs: probeDurationMs(ffprobe, prepWavPath),
    atempoFactor,
    rawWpm,
    speechSec,
  };
}

function masterSceneWavWithFallback(
  ffmpeg,
  ffprobe,
  prepWavPath,
  masteredWavPath,
  isLast,
  isSeamlessLoop,
  atempoFactor = 1.0,
) {
  const prepDurMs = probeDurationMs(ffprobe, prepWavPath);
  const prepDurSec = Math.max(0.15, prepDurMs / 1000);
  const expectedPostSec = Math.max(0.15, prepDurSec / Math.max(1.0, atempoFactor));
  const chainParts = [
    `silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02:stop_periods=-1:stop_duration=${SILENCE_REMOVE_STOP_DURATION_SEC.toFixed(2)}:stop_threshold=-42dB`,
  ];
  const safeTempo = Math.max(ATEMPO_MIN, Math.min(ATEMPO_MAX, atempoFactor));
  if (Math.abs(safeTempo - 1.0) > 0.005) {
    chainParts.push(`atempo=${safeTempo.toFixed(3)}`);
  }
  chainParts.push(buildMasteringChain());
  if (isLast && !isSeamlessLoop) {
    const fadeSec = FINAL_FADE_OUT_MS / 1000;
    const fadeStart = Math.max(0.05, expectedPostSec - fadeSec);
    chainParts.push(`afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeSec.toFixed(3)}`);
  }
  const af = chainParts.join(",");
  try {
    execFileSync(
      ffmpeg,
      ["-y", "-i", prepWavPath, "-af", af, "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", masteredWavPath],
      { stdio: "pipe" },
    );
    const dur = probeDurationMs(ffprobe, masteredWavPath);
    if (dur < 150 && prepDurSec > 0.35) {
      throw new Error(`silenceremove collapsed duration to ${dur}ms`);
    }
    return dur;
  } catch (err) {
    console.warn(`[generate-voice] FFmpeg mastering fallback (${err.message})`);
    try {
      const fbParts = [
        ...(atempoFactor > 1.0 ? [`atempo=${atempoFactor.toFixed(3)}`] : []),
        buildMasteringChain(),
      ];
      execFileSync(
        ffmpeg,
        ["-y", "-i", prepWavPath, "-af", fbParts.join(","), "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", masteredWavPath],
        { stdio: "pipe" },
      );
    } catch {
      fs.copyFileSync(prepWavPath, masteredWavPath);
    }
  }
  return probeDurationMs(ffprobe, masteredWavPath);
}

async function synthesizeElevenLabsNode(text, outMp3, apiKey, voiceId, prevText = "", nextText = "") {
  const vid = String(voiceId || DEFAULT_ELEVENLABS_VOICE_ID).trim() || DEFAULT_ELEVENLABS_VOICE_ID;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const body = {
      text: stripSsmlTags(text),
      model_id: "eleven_multilingual_v2",
      voice_settings: { stability: 0.36, similarity_boost: 0.8, style: 0.45, use_speaker_boost: true },
      ...(attempt === 1 && prevText ? { previous_text: stripSsmlTags(prevText).slice(0, 450) } : {}),
      ...(attempt === 1 && nextText ? { next_text: stripSsmlTags(nextText).slice(0, 450) } : {}),
    };
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify(body),
      },
    );
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length >= 512) {
        fs.writeFileSync(outMp3, buf);
        return `elevenlabs:${vid}`;
      }
    }
    lastErr = new Error(`ElevenLabs HTTP ${res.status} (voice=${vid})`);
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
        continue;
      }
    }
    if (res.status === 401 || res.status === 402 || res.status === 429 || res.status === 404 || res.status === 422) {
      throw lastErr;
    }
  }
  throw lastErr || new Error("ElevenLabs failed");
}

function wrapPcm16BufferToWav(pcmBuf, sampleRate = 24000) {
  const hdr = Buffer.alloc(44);
  hdr.write("RIFF", 0);
  hdr.writeUInt32LE(36 + pcmBuf.length, 4);
  hdr.write("WAVE", 8);
  hdr.write("fmt ", 12);
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(sampleRate, 24);
  hdr.writeUInt32LE(sampleRate * 2, 28);
  hdr.writeUInt16LE(2, 32);
  hdr.writeUInt16LE(16, 34);
  hdr.write("data", 36);
  hdr.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([hdr, pcmBuf]);
}

async function discoverGeminiTtsModelsNode(apiKey) {
  const defaults = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
    );
    if (res.ok) {
      const data = await res.json();
      const discovered = (data?.models || [])
        .filter(
          (m) =>
            Array.isArray(m?.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes("generateContent") &&
            String(m?.name || "").toLowerCase().includes("tts"),
        )
        .map((m) => String(m.name).replace(/^models\//, "").trim())
        .filter(Boolean);
      const ordered = [...defaults.filter((d) => discovered.includes(d)), ...discovered.filter((d) => !defaults.includes(d))];
      if (ordered.length > 0) return ordered;
    }
  } catch {
    // fallback gracefully to defaults
  }
  return defaults;
}

function resolveGeminiTtsApiKeys() {
  const pool = [];
  const multi = String(process.env.GEMINI_API_KEYS || "").trim();
  const single = String(process.env.GEMINI_API_KEY || "").trim();
  for (const raw of [...multi.split(/[\s,;]+/), single]) {
    const clean = String(raw || "").trim();
    if (clean && !pool.includes(clean)) pool.push(clean);
  }
  return pool;
}

/**
 * Synthesize narration using Gemini TTS with automatic ordered voice & style failover:
 * tries `ATHAR_TTS_VOICE` -> `Orus` -> `Achird` -> `Fenrir` -> proven raw `Charon` (no style prompt).
 */
export async function synthesizeGeminiTtsNode(
  text,
  rawAudioOut,
  apiKeysInput,
  voiceName = DEFAULT_VOICE_FALLBACK_ORDER[0],
  _toneHint = "narrative_steady",
  { fetchImpl = globalThis.fetch, modelsOverride = null } = {},
) {
  const keys = Array.isArray(apiKeysInput) ? apiKeysInput : [apiKeysInput].filter(Boolean);
  if (keys.length === 0) {
    throw new Error("GEMINI_API_KEY is required for human-sounding Gemini Documentary TTS.");
  }
  const voiceOrder = resolveVoicePreferenceOrder(voiceName);
  const attemptsPlan = [
    ...voiceOrder.map((v) => ({ voice: v, includeStyle: true })),
    { voice: DEFAULT_GEMINI_TTS_VOICE, includeStyle: false },
  ];
  const models = modelsOverride || (await discoverGeminiTtsModelsNode(keys[0]));
  const retryDelaysMs = [2000, 4500, 9000];
  const maxAttempts = 3;
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  let lastErr = null;

  for (const apiKey of keys) {
    for (const modelName of models) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      for (const plan of attemptsPlan) {
        const body = JSON.stringify(
          buildGeminiTtsRequestBody(text, plan.voice, { includeStyleDirective: plan.includeStyle }),
        );
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 90000);
          try {
            const res = await fetchImpl(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body,
              signal: controller.signal,
            });
            clearTimeout(timeoutId);

            if (!res.ok) {
              const errTxt = (await res.text().catch(() => "")).slice(0, 300);
              const err = new Error(
                `Gemini TTS (${modelName}, voice=${plan.voice}, style=${plan.includeStyle}) HTTP ${res.status}${errTxt ? `: ${errTxt}` : ""}`,
              );
              if (retryableStatuses.has(res.status) && attempt < maxAttempts) {
                const waitMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)];
                console.log(
                  `[TTS] Retry ${attempt}/${maxAttempts} provider=gemini-tts voice=${plan.voice} style=${plan.includeStyle} model=${modelName} status=${res.status} wait=${waitMs / 1000}s`,
                );
                lastErr = err;
                await new Promise((r) => setTimeout(r, waitMs));
                continue;
              }
              console.warn(`[TTS] Failover triggered: ${err.message}`);
              lastErr = err;
              break;
            }

            const data = await res.json();
            const parts = data?.candidates?.[0]?.content?.parts || [];
            const inline = parts.find((p) => p?.inlineData?.data)?.inlineData;
            if (!inline) {
              lastErr = new Error(`Gemini TTS (${modelName}, voice=${plan.voice}) returned no inlineData`);
              break;
            }
            const raw = Buffer.from(inline.data, "base64");
            if (raw.length < 512) {
              lastErr = new Error(`Gemini TTS (${modelName}, voice=${plan.voice}) returned tiny audio (${raw.length}B)`);
              break;
            }
            const mime = String(inline.mimeType || "audio/L16;rate=24000").toLowerCase();
            if (raw.subarray(0, 4).toString("ascii") === "RIFF" || mime.includes("wav") || mime.includes("mp3") || mime.includes("mpeg") || mime.includes("ogg")) {
              fs.writeFileSync(rawAudioOut, raw);
            } else {
              const rateM = /rate=(\d+)/.exec(mime);
              const sr = rateM ? Number(rateM[1]) : 24000;
              fs.writeFileSync(rawAudioOut, wrapPcm16BufferToWav(raw, sr));
            }
            return `gemini-tts:${modelName}:${plan.voice}${plan.includeStyle ? ":storyteller" : ":raw"}`;
          } catch (err) {
            clearTimeout(timeoutId);
            lastErr = err;
            const isNetworkOrTimeout =
              err?.name === "AbortError" ||
              err?.name === "TypeError" ||
              /fetch|network|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|UND_ERR/i.test(err?.message || "");
            if (isNetworkOrTimeout && attempt < maxAttempts) {
              const waitMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)];
              console.log(
                `[TTS] Retry ${attempt}/${maxAttempts} provider=gemini-tts voice=${plan.voice} model=${modelName} err=${err?.name || "Error"} wait=${waitMs / 1000}s`,
              );
              await new Promise((r) => setTimeout(r, waitMs));
              continue;
            }
            console.warn(`[TTS] Failover after error on voice=${plan.voice} style=${plan.includeStyle}: ${err?.message || err}`);
            break;
          }
        }
      }
    }
  }
  throw lastErr || new Error("Gemini Native Audio TTS synthesis failed across all fallback voices");
}

const CHAPTER_BUMPER_MS = 1050;

function alignDisplayTextToWordEvents(displayText, rawWordEvents, durationMs, offsetMs = 0) {
  const clean = stripSsmlTags(displayText || "");
  const displayTokens = clean.split(/\s+/).filter((t) => t && isWordToken(t));
  if (displayTokens.length === 0) {
    return { aligned: [], usedFallback: false };
  }

  if (!Array.isArray(rawWordEvents) || rawWordEvents.length === 0) {
    return {
      aligned: distributeProportionalWords(clean, durationMs, offsetMs),
      usedFallback: true,
    };
  }

  if (displayTokens.length === rawWordEvents.length) {
    let prevEnd = offsetMs;
    const aligned = displayTokens.map((tok, idx) => {
      const ev = rawWordEvents[idx];
      const rawStart = offsetMs + Math.max(0, Math.min(durationMs - 40, ev.startMs));
      const startMs = Math.max(prevEnd, rawStart);
      const rawEnd = offsetMs + Math.min(durationMs, ev.endMs);
      const endMs = Math.max(startMs + 50, rawEnd);
      prevEnd = startMs;
      return { word: tok, startMs, endMs };
    });
    return { aligned, usedFallback: false };
  }

  const displayNorms = displayTokens.map(normalizeArabicWord);
  const eventNorms = rawWordEvents.map((e) => normalizeArabicWord(e.word));
  const matched = new Array(displayTokens.length).fill(null);
  let cursor = 0;
  let matchCount = 0;

  for (let i = 0; i < displayTokens.length; i++) {
    const tNorm = displayNorms[i];
    if (!tNorm) continue;
    const limit = Math.min(eventNorms.length, cursor + 8);
    let subHit = -1;
    for (let j = cursor; j < limit; j++) {
      const eNorm = eventNorms[j];
      if (!eNorm) continue;
      if (tNorm === eNorm) {
        const startMs = offsetMs + Math.max(0, Math.min(durationMs - 40, rawWordEvents[j].startMs));
        const endMs = Math.max(startMs + 50, offsetMs + Math.min(durationMs, rawWordEvents[j].endMs));
        matched[i] = { startMs, endMs };
        cursor = j + 1;
        matchCount++;
        subHit = -2;
        break;
      }
      if (
        subHit === -1 &&
        Math.min(tNorm.length, eNorm.length) >= 3 &&
        (tNorm.includes(eNorm) || eNorm.includes(tNorm))
      ) {
        subHit = j;
      }
    }
    if (subHit >= 0) {
      const startMs = offsetMs + Math.max(0, Math.min(durationMs - 40, rawWordEvents[subHit].startMs));
      const endMs = Math.max(startMs + 50, offsetMs + Math.min(durationMs, rawWordEvents[subHit].endMs));
      matched[i] = { startMs, endMs };
      cursor = subHit + 1;
      matchCount++;
    }
  }

  if (matchCount === 0) {
    return {
      aligned: distributeProportionalWords(clean, durationMs, offsetMs),
      usedFallback: true,
    };
  }

  const endLimit = offsetMs + durationMs;
  const resolved = new Array(displayTokens.length);
  let i = 0;
  while (i < displayTokens.length) {
    if (matched[i]) {
      resolved[i] = { word: displayTokens[i], ...matched[i] };
      i++;
      continue;
    }
    const gapStart = i;
    while (i < displayTokens.length && !matched[i]) i++;
    const gapEnd = i;
    const leftMs = gapStart > 0 ? resolved[gapStart - 1].endMs : offsetMs;
    const rightMs = gapEnd < displayTokens.length ? matched[gapEnd].startMs : endLimit;
    const spanMs = Math.max((gapEnd - gapStart) * 40, rightMs - leftMs);
    const weights = displayTokens.slice(gapStart, gapEnd).map((w) => {
      const bare = w.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "");
      return Math.max(2, bare.length);
    });
    const totalW = Math.max(1, weights.reduce((a, b) => a + b, 0));
    let cur = leftMs;
    for (let k = 0; k < gapEnd - gapStart; k++) {
      const g = gapStart + k;
      const part = Math.round((weights[k] / totalW) * spanMs);
      const endMs = k === gapEnd - gapStart - 1 ? Math.max(cur + 40, rightMs) : Math.max(cur + 40, cur + part);
      resolved[g] = { word: displayTokens[g], startMs: cur, endMs };
      cur = endMs;
    }
  }

  let prevEnd = offsetMs;
  for (let idx = 0; idx < resolved.length; idx++) {
    const s = Math.max(prevEnd, Math.min(endLimit - 40, resolved[idx].startMs));
    const e = Math.max(s + 40, Math.min(endLimit, resolved[idx].endMs));
    resolved[idx] = { word: resolved[idx].word, startMs: s, endMs: e };
    prevEnd = e;
  }

  return { aligned: resolved, usedFallback: matchCount < displayTokens.length * 0.35 };
}

function distributeProportionalWords(spokenText, durationMs, offsetMs = 0) {
  const clean = stripSsmlTags(spokenText);
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const weights = words.map((w) => {
    const bare = w.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "");
    return Math.max(2, bare.length);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = offsetMs;
  const endLimit = offsetMs + durationMs;
  return words.map((word, idx) => {
    const span = Math.round((weights[idx] / totalWeight) * durationMs);
    const startMs = cursor;
    const endMs = idx === words.length - 1 ? endLimit : Math.min(endLimit, cursor + span);
    cursor = endMs;
    return {
      word,
      startMs,
      endMs: Math.max(startMs + 60, endMs),
    };
  });
}

function detectSpeechPausesMs(ffmpeg, audioPath, totalDurationMs) {
  const res = spawnSync(
    ffmpeg,
    ["-i", audioPath, "-af", "silencedetect=noise=-34dB:d=0.22", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const stderr = res.stderr || "";
  const pauses = [];
  const lines = stderr.split(/\r?\n/);
  for (const line of lines) {
    const endMatch = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/.exec(line);
    if (endMatch) {
      const endSec = Number.parseFloat(endMatch[1]);
      const durSec = Number.parseFloat(endMatch[2]);
      const midMs = Math.round((endSec - durSec * 0.5) * 1000);
      if (midMs > 600 && midMs < totalDurationMs - 600) {
        pauses.push({ midMs, durMs: Math.round(durSec * 1000) });
      }
    }
  }
  return pauses;
}

function probePythonVoiceEngine() {
  const candidates = [];
  if (process.env.PYTHON) {
    candidates.push({ bin: process.env.PYTHON, prefixArgs: [] });
  }
  if (process.platform === "win32") {
    candidates.push({ bin: "python", prefixArgs: [] });
    candidates.push({ bin: "py", prefixArgs: ["-3"] });
  } else {
    candidates.push({ bin: "python3", prefixArgs: [] });
    candidates.push({ bin: "python", prefixArgs: [] });
  }

  const env = { ...process.env };

  for (const cand of candidates) {
    const pyRes = spawnSync(
      cand.bin,
      [...cand.prefixArgs, "-c", "import numpy; print('PY_OK')"],
      { encoding: "utf8", timeout: 10000, env },
    );
    if (pyRes.status === 0 && (pyRes.stdout || "").includes("PY_OK")) {
      const fwRes = spawnSync(
        cand.bin,
        [...cand.prefixArgs, "-c", "import faster_whisper; print('FW_OK')"],
        { encoding: "utf8", timeout: 15000, env },
      );
      return {
        bin: cand.bin,
        prefixArgs: cand.prefixArgs,
        hasPython: true,
        hasFasterWhisper: fwRes.status === 0 && (fwRes.stdout || "").includes("FW_OK"),
      };
    }
  }

  return { bin: null, prefixArgs: [], hasPython: false, hasFasterWhisper: false };
}

function runPythonVoiceEngine(py, args, ffmpeg, ffprobe) {
  const enginePath = path.resolve(process.cwd(), "scripts", "xtts_voice_engine.py");
  if (!fs.existsSync(enginePath)) {
    throw new Error(`Python voice engine not found: ${enginePath}`);
  }
  execFileSync(py.bin, [...py.prefixArgs, enginePath, ...args], {
    stdio: "inherit",
    env: {
      ...process.env,
      COQUI_TOS_AGREED: "1",
      TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD: "1",
      FFMPEG_BIN: ffmpeg,
      FFPROBE_BIN: ffprobe,
    },
  });
}

function alignHumanVoiceRecording({
  slug,
  script,
  fps,
  humanVoicePath,
  finalVoicePath,
  timingsPath,
  ffmpeg,
  ffprobe,
}) {
  const outroSettleFrames = Math.round(0.18 * fps);
  const outroFadeFrames = Math.max(3, Math.round((FINAL_FADE_OUT_MS / 1000) * fps));
  const minWordFrames = Math.max(2, Math.round(0.06 * fps));
  console.log(`[generate-voice] Mastering human-voice.mp3 override (${humanVoicePath})...`);
  try {
    execFileSync(
      ffmpeg,
      [
        "-y",
        "-i",
        humanVoicePath,
        "-af",
        buildMasteringChain(),
        "-ac",
        "1",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        "-ar",
        "44100",
        finalVoicePath,
      ],
      { stdio: "pipe" },
    );
  } catch (err) {
    console.warn(`[generate-voice] Mastering failed (${err.message}); copying raw human voice.`);
    fs.copyFileSync(humanVoicePath, finalVoicePath);
  }

  const audioDurationMs = probeDurationMs(ffprobe, finalVoicePath);
  const isYoutubeOverride = String(script?.platform || "").trim().toLowerCase() === "youtube";
  const tailOverrideMs = isYoutubeOverride ? Math.round(YOUTUBE_OUTRO_STING_SEC * 1000) : COMPOSITION_TAIL_BUFFER_MS;
  const totalFrames = isYoutubeOverride
    ? Math.ceil((audioDurationMs / 1000 + YOUTUBE_OUTRO_STING_SEC) * fps)
    : Math.ceil(((audioDurationMs + COMPOSITION_TAIL_BUFFER_MS) / 1000) * fps);
  const baseAudioFrames = Math.ceil((audioDurationMs / 1000) * fps);
  const loopTailFrames = Math.max(1, totalFrames - baseAudioFrames);

  const sceneCharWeights = script.scenes.map((scene) => {
    const clean = stripSsmlTags(String(scene.display_text || scene.narration || scene.displayText || scene.spokenText || ""));
    const bare = clean.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\s]/g, "");
    return Math.max(8, bare.length);
  });
  const totalWeight = sceneCharWeights.reduce((a, b) => a + b, 0);

  const proportionalBoundaries = [];
  let acc = 0;
  for (let i = 0; i < script.scenes.length - 1; i++) {
    acc += sceneCharWeights[i];
    proportionalBoundaries.push(Math.round((acc / totalWeight) * audioDurationMs));
  }

  const detectedPauses = detectSpeechPausesMs(ffmpeg, finalVoicePath, audioDurationMs);
  const boundaries = [0];
  for (const targetMs of proportionalBoundaries) {
    const prevBound = boundaries[boundaries.length - 1];
    const candidate = detectedPauses
      .filter((p) => p.midMs > prevBound + 800 && Math.abs(p.midMs - targetMs) <= 1800)
      .sort((a, b) => Math.abs(a.midMs - targetMs) - Math.abs(b.midMs - targetMs))[0];
    boundaries.push(candidate ? candidate.midMs : targetMs);
  }
  boundaries.push(audioDurationMs);

  const sceneTimings = [];
  const allWordTimings = [];

  for (let i = 0; i < script.scenes.length; i++) {
    const scene = script.scenes[i];
    const startMs = boundaries[i];
    const endMs = boundaries[i + 1];
    const durMs = Math.max(200, endMs - startMs);
    const text = stripSsmlTags(String(scene.display_text || scene.narration || scene.displayText || scene.spokenText || ""));
    const words = distributeProportionalWords(text, durMs, startMs);

    for (const w of words) {
      const startFrame = Math.round((w.startMs / 1000) * fps);
      const endFrame = Math.max(startFrame + minWordFrames, Math.round((w.endMs / 1000) * fps));
      allWordTimings.push({
        word: w.word,
        sceneId: scene.id,
        startMs: w.startMs,
        endMs: w.endMs,
        startFrame,
        endFrame,
      });
    }

    const startFrame = Math.round((startMs / 1000) * fps);
    const endFrame =
      i === script.scenes.length - 1
        ? isYoutubeOverride
          ? baseAudioFrames
          : totalFrames
        : Math.ceil((endMs / 1000) * fps);
    sceneTimings.push({
      sceneId: scene.id,
      startMs,
      endMs: i === script.scenes.length - 1 ? (isYoutubeOverride ? audioDurationMs : Math.round((totalFrames / fps) * 1000)) : endMs,
      startFrame,
      endFrame,
      durationFrames: Math.max(1, endFrame - startFrame),
      wordCount: words.length,
      word_timings: words.map((w) => ({
        text: w.word,
        startMs: w.startMs,
        endMs: w.endMs,
      })),
    });
  }

  const timings = {
    slug,
    voice: "human-voice-override",
    voiceEngine: "human-voice-override",
    fps,
    totalMs: Math.round((totalFrames / fps) * 1000),
    audioDurationMs,
    tailBufferMs: tailOverrideMs,
    loopTailFrames,
    outroSettleFrames,
    outroFadeFrames,
    totalFrames,
    usedFallbackTimings: true,
    scenes: sceneTimings,
    words: allWordTimings,
  };

  fs.writeFileSync(timingsPath, JSON.stringify(timings, null, 2), "utf8");
  console.log(
    `[generate-voice] Human voice mastered & aligned: ${finalVoicePath} (${audioDurationMs}ms, fps=${fps}, pausesMatched=${detectedPauses.length})`,
  );
}

function getSceneGapMs(scene, isLast) {
  if (isLast) return 0;
  if (scene.emotion === "revelation" || scene.emotion === "philosophy") return 110;
  if (scene.emotion === "loop" || scene.emotion === "takeaway") return 100;
  if (scene.emotion === "hook" || scene.emotion === "tension") return 90;
  return 100;
}

function runWordAligner(py, scriptPath, audioPath, outWordTimingsPath) {
  if (!py || !py.hasPython) {
    console.warn("[generate-voice] Python unavailable; skipping word_aligner.py manifest generation.");
    return;
  }
  const alignerModule = "engine.audio.word_aligner";
  try {
    execFileSync(
      py.bin,
      [
        ...py.prefixArgs,
        "-m",
        alignerModule,
        "--script",
        scriptPath,
        "--audio",
        audioPath,
        "--out",
        outWordTimingsPath,
        "--model",
        process.env.WHISPER_MODEL_SIZE || "small",
      ],
      {
        stdio: "inherit",
        env: { ...process.env, PYTHONPATH: process.cwd() },
      },
    );
  } catch (err) {
    // Hard-fail if word_aligner detected TTS style-instruction leakage (exit status 2)
    if (err && typeof err === "object" && err.status === 2) {
      throw new Error(`TTS instruction leakage detected by word_aligner.py — aborting render before alignment (${err.message}).`);
    }
    console.warn(`[generate-voice] word_aligner.py non-fatal skip (${err.message}).`);
  }
}

function resolveIsYoutubeMode(script) {
  const viralMode = String(script?.viral_mode || script?.production_mode || "").trim().toLowerCase();
  if (viralMode === "youtube_master") return true;
  if (viralMode === "tiktok_viral") return false;
  return String(script?.platform || "").trim().toLowerCase() === "youtube";
}

function resolveTargetFpsWithMode(script, explicitFpsFlag) {
  const explicit = Number(explicitFpsFlag || script?.fps || 0);
  if (explicit === 60 || explicit === 30) {
    return explicit;
  }
  return resolveIsYoutubeMode(script) ? DEFAULT_YOUTUBE_FPS : DEFAULT_SHORT_FPS;
}

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--"));
  if (!slug) {
    console.error("Usage: node scripts/generate-voice.mjs <slug> [--force] [--engine=gemini] [--voice=...] [--fps=30|60]");
    process.exit(1);
  }

  const voiceFlag = args.find((a) => a.startsWith("--voice="))?.split("=")[1];
  const engineFlag = args.find((a) => a.startsWith("--engine="))?.split("=")[1];
  const fpsFlag = args.find((a) => a.startsWith("--fps="))?.split("=")[1];

  if (engineFlag && engineFlag.toLowerCase() === "edge") {
    throw new Error("Athar Studio uses Gemini Native Documentary TTS exclusively; legacy neural fallback is permanently disabled.");
  }

  const scriptPath = path.resolve(process.cwd(), "src", "videos", slug, "script.json");
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script file not found: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  const FPS = resolveTargetFpsWithMode(script, fpsFlag);
  const OUTRO_SETTLE_FRAMES = Math.round(0.18 * FPS);
  const OUTRO_FADE_FRAMES = Math.max(3, Math.round((FINAL_FADE_OUT_MS / 1000) * FPS));
  const MIN_WORD_FRAMES = Math.max(2, Math.round(0.06 * FPS));

  const voiceCfg = script.voice_config || {};

  if (!Array.isArray(script.scenes) || script.scenes.length === 0) {
    throw new Error(`No scenes found in ${scriptPath}`);
  }

  const ffmpeg = getFfmpegPath();
  const ffprobe = getFfprobePath();

  const outAssetsDir = path.resolve(process.cwd(), "public", "assets", slug);
  fs.mkdirSync(outAssetsDir, { recursive: true });
  const finalVoicePath = path.join(outAssetsDir, "voice.mp3");
  const humanVoicePath = path.join(outAssetsDir, "human-voice.mp3");
  const timingsPath = path.resolve(process.cwd(), "src", "videos", slug, "timings.json");
  const wordTimingsPath = path.resolve(process.cwd(), "src", "videos", slug, "word_timings.json");

  const pyEngine = probePythonVoiceEngine();

  // Priority 1: Human voice override -> FFmpeg studio master + alignment
  if (fs.existsSync(humanVoicePath) && fs.statSync(humanVoicePath).size > 2048) {
    if (pyEngine.hasFasterWhisper) {
      console.log(`[generate-voice] Mastering human-voice.mp3 + aligning via faster-whisper...`);
      runPythonVoiceEngine(
        pyEngine,
        [
          "--script",
          scriptPath,
          "--align-only",
          humanVoicePath,
          "--out-audio",
          finalVoicePath,
          "--out-timings",
          timingsPath,
          "--fps",
          String(FPS),
        ],
        ffmpeg,
        ffprobe,
      );
      return;
    }

    alignHumanVoiceRecording({
      slug,
      script,
      fps: FPS,
      humanVoicePath,
      finalVoicePath,
      timingsPath,
      ffmpeg,
      ffprobe,
    });
    return;
  }

  // Priority 2: Python Gemini Documentary TTS Engine + faster-whisper
  const geminiKeys = resolveGeminiTtsApiKeys();
  if (pyEngine.hasPython && geminiKeys.length > 0) {
    try {
      const pyArgs = [
        "--script",
        scriptPath,
        "--out-audio",
        finalVoicePath,
        "--out-timings",
        timingsPath,
        "--fps",
        String(FPS),
        "--engine",
        "gemini",
      ];
      if (voiceFlag) pyArgs.push("--gemini-voice", voiceFlag);
      console.log(`[generate-voice] Invoking Python Gemini Documentary Voice Engine (${pyEngine.bin})...`);
      runPythonVoiceEngine(pyEngine, pyArgs, ffmpeg, ffprobe);
      runWordAligner(pyEngine, scriptPath, finalVoicePath, wordTimingsPath);
      return;
    } catch (pyErr) {
      console.warn(`[generate-voice] Python Gemini TTS engine error (${pyErr.message}); retrying via Node Gemini TTS...`);
    }
  }

  // Priority 3: Exclusive Node Gemini Native Audio TTS (zero robotic fallback)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `voice-${slug}-`));
  const isYoutube = resolveIsYoutubeMode(script);
  const isSeamlessLoop = isYoutube
    ? false
    : script.seamless_loop === undefined || script.seamless_loop === null
      ? true
      : Boolean(script.seamless_loop);

  if (geminiKeys.length === 0) {
    throw new Error("GEMINI_API_KEY is missing. Athar Studio requires Gemini Native Documentary TTS exclusively.");
  }
  const gemVoice = resolveLockedGeminiVoice(voiceFlag, voiceCfg);
  const tierOrder = ["gemini"];

  try {
    let lastTierErr = null;
    for (const tierName of tierOrder) {
      const tierDir = path.join(tmpDir, `tier-${tierName}`);
      fs.mkdirSync(tierDir, { recursive: true });
      console.log(`[generate-voice] Generating human documentary voice via Gemini TTS (locked voice=${gemVoice})...`);

      try {
        const concatEntries = [];
        const sceneTimings = [];
        const allWordTimings = [];
        let timelineCursorMs = 0;
        let usedFallbackTimings = true;
        let resolvedVoiceLabel = `gemini-tts:${gemVoice}`;

        const ttsList = script.scenes.map((sc) =>
          stripFinalCaseEndings(
            sanitizeArabicForTts(
              String(sc.tts_text || sc.narration_tashkeel || sc.spokenText || sc.display_text || sc.displayText || sc.narration || "").trim(),
              true,
            ),
          ),
        );
        for (let i = 0; i < ttsList.length; i += 1) {
          if (!ttsList[i]) {
            throw new Error(`Scene ${script.scenes[i].id} is missing narration text`);
          }
        }

        // Synthesize in 1-2 large continuous chunks with the SAME immutable voiceName & style directive
        const chunks = buildVoiceChunks(ttsList, script.scenes, { maxWordsPerChunk: 460, maxChunks: 2 });
        console.log(`[generate-voice] Synthesizing ${script.scenes.length} scenes in ${chunks.length} continuous chunk(s) with locked voice=${gemVoice}`);

        for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
          const chunk = chunks[cIdx];
          const isFirstChunk = cIdx === 0;
          const isLastChunk = cIdx === chunks.length - 1;
          const firstChunkScene = script.scenes[chunk.startIdx];
          const isChapterBreak =
            isYoutube &&
            !isFirstChunk &&
            Boolean(
              firstChunkScene?.isChapterStart ||
                (firstChunkScene?.chapter_number &&
                  script.scenes[chunk.startIdx - 1]?.chapter_number &&
                  firstChunkScene.chapter_number !== script.scenes[chunk.startIdx - 1].chapter_number),
            );

          if (isChapterBreak) {
            const bumperWav = path.join(tierDir, `chunk-${cIdx + 1}-bumper.wav`);
            createSilenceWav(bumperWav, CHAPTER_BUMPER_MS);
            concatEntries.push(bumperWav);
            timelineCursorMs += CHAPTER_BUMPER_MS;
          }

          const gemOut = path.join(tierDir, `chunk-${cIdx + 1}-src.wav`);
          const prepWavPath = path.join(tierDir, `chunk-${cIdx + 1}-prep.wav`);
          const masteredWavPath = path.join(tierDir, `chunk-${cIdx + 1}-mastered.wav`);

          resolvedVoiceLabel = await synthesizeGeminiTtsNode(
            chunk.text,
            gemOut,
            geminiKeys,
            gemVoice,
            "narrative_steady",
          );

          const chunkDisplayWords = chunk.indices.reduce((sum, sIdx) => {
            const sc = script.scenes[sIdx];
            const disp = String(sc.display_text || sc.displayText || sc.narration || ttsList[sIdx]).trim();
            return sum + Math.max(1, stripSsmlTags(disp).split(/\s+/).filter((t) => isWordToken(t)).length);
          }, 0);
          const targetTailMs = isYoutube
            ? isLastChunk
              ? FINAL_TAIL_PAD_MS
              : INTERMEDIATE_TAIL_PAD_MS
            : VERTICAL_SAFETY_TAIL_MS;
          const leadKeepForChunk = isYoutube ? 35 : 24;

          const trimInfo = trimAndPadSceneWavWithFfmpeg(
            ffmpeg,
            ffprobe,
            gemOut,
            prepWavPath,
            leadKeepForChunk,
            targetTailMs,
            chunkDisplayWords,
            isYoutube,
          );
          const chunkAtempoFactor = Math.max(ATEMPO_MIN, Math.min(ATEMPO_MAX, trimInfo.atempoFactor));
          const chunkDurationMs = masterSceneWavWithFallback(
            ffmpeg,
            ffprobe,
            prepWavPath,
            masteredWavPath,
            isLastChunk,
            isSeamlessLoop,
            chunkAtempoFactor,
          );

          // Slice this continuous chunk cleanly across its scenes using pause detection + proportional bare-char weights
          const chunkStartMs = timelineCursorMs;
          const chunkWeights = chunk.indices.map((sIdx) => {
            const sc = script.scenes[sIdx];
            const clean = stripSsmlTags(String(sc.display_text || sc.displayText || sc.narration || ttsList[sIdx]));
            return Math.max(8, clean.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\s]/g, "").length);
          });
          const totalChunkW = Math.max(1, chunkWeights.reduce((a, b) => a + b, 0));
          const pauses = detectSpeechPausesMs(ffmpeg, masteredWavPath, chunkDurationMs);
          const localBounds = [0];
          let wAcc = 0;
          for (let k = 0; k < chunk.indices.length - 1; k += 1) {
            wAcc += chunkWeights[k];
            const targetLocalMs = Math.round((wAcc / totalChunkW) * chunkDurationMs);
            const prevLocal = localBounds[localBounds.length - 1];
            const snap = pauses
              .filter((p) => p.midMs > prevLocal + 500 && Math.abs(p.midMs - targetLocalMs) <= 2200)
              .sort((a, b) => Math.abs(a.midMs - targetLocalMs) - Math.abs(b.midMs - targetLocalMs))[0];
            localBounds.push(snap ? snap.midMs : targetLocalMs);
          }
          localBounds.push(chunkDurationMs);

          for (let k = 0; k < chunk.indices.length; k += 1) {
            const sIdx = chunk.indices[k];
            const scene = script.scenes[sIdx];
            const sceneStartMs = chunkStartMs + localBounds[k];
            const sceneEndMs = chunkStartMs + localBounds[k + 1];
            const sceneDurMs = Math.max(200, sceneEndMs - sceneStartMs);
            // STRICTLY pull subtitle/display tokens from display_text (keeping Western digits like 1634 / 1637!)
            const displaySource = String(scene.display_text || scene.displayText || scene.narration || "").trim() || ttsList[sIdx];

            const { aligned: localWords, usedFallback: sceneUsedFallback } = alignDisplayTextToWordEvents(
              displaySource,
              [],
              sceneDurMs,
              0,
            );
            if (sceneUsedFallback) usedFallbackTimings = true;

            const sceneWordTimings = [];
            for (const w of localWords) {
              const globalStartMs = sceneStartMs + Math.max(0, Math.min(sceneDurMs, w.startMs));
              const globalEndMs = sceneStartMs + Math.max(Math.max(0, w.startMs) + 40, Math.min(sceneDurMs, w.endMs));
              sceneWordTimings.push({ text: w.word, startMs: globalStartMs, endMs: globalEndMs });
              allWordTimings.push({
                word: w.word,
                sceneId: scene.id,
                startMs: globalStartMs,
                endMs: globalEndMs,
                startFrame: Math.round((globalStartMs / 1000) * FPS),
                endFrame: Math.max(
                  Math.round((globalStartMs / 1000) * FPS) + MIN_WORD_FRAMES,
                  Math.round((globalEndMs / 1000) * FPS),
                ),
              });
            }

            const sceneStartFrame = sceneTimings.length === 0 ? 0 : sceneTimings[sceneTimings.length - 1].endFrame;
            const sceneEndFrame = Math.max(sceneStartFrame + 2, Math.ceil((sceneEndMs / 1000) * FPS));
            sceneTimings.push({
              sceneId: scene.id,
              startMs: sceneStartMs,
              endMs: sceneEndMs,
              startFrame: sceneStartFrame,
              endFrame: sceneEndFrame,
              durationFrames: Math.max(1, sceneEndFrame - sceneStartFrame),
              wordCount: localWords.length,
              word_timings: sceneWordTimings,
              ...(isChapterBreak && k === 0 ? { bumperMs: CHAPTER_BUMPER_MS, bumperFrames: Math.round((CHAPTER_BUMPER_MS / 1000) * FPS) } : {}),
            });
          }

          concatEntries.push(masteredWavPath);
          timelineCursorMs = chunkStartMs + chunkDurationMs;
        }

        const concatListPath = path.join(tierDir, "concat-list.txt");
        fs.writeFileSync(
          concatListPath,
          concatEntries.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
        );
        const stitchedWavPath = path.join(tierDir, "stitched.wav");
        if (concatEntries.length === 1) {
          fs.copyFileSync(concatEntries[0], stitchedWavPath);
        } else {
          execFileSync(
            ffmpeg,
            ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", stitchedWavPath],
            { stdio: "pipe" },
          );
        }

        execFileSync(
          ffmpeg,
          ["-y", "-i", stitchedWavPath, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "1", finalVoicePath],
          { stdio: "pipe" },
        );

        const audioDurationMs = probeDurationMs(ffprobe, finalVoicePath);
        const compTailMs = isSeamlessLoop
          ? 0
          : isYoutube
            ? Math.round(YOUTUBE_OUTRO_STING_SEC * 1000)
            : VERTICAL_SAFETY_TAIL_MS;
        const totalFrames = isYoutube
          ? Math.ceil((audioDurationMs / 1000 + YOUTUBE_OUTRO_STING_SEC) * FPS)
          : Math.ceil(((audioDurationMs + compTailMs) / 1000) * FPS);
        const baseAudioFrames = Math.ceil((audioDurationMs / 1000) * FPS);
        const loopTailFrames = isSeamlessLoop ? 0 : Math.max(1, totalFrames - baseAudioFrames);

        if (sceneTimings.length > 0 && !isYoutube) {
          const lastScene = sceneTimings[sceneTimings.length - 1];
          lastScene.endMs = Math.round((totalFrames / FPS) * 1000);
          lastScene.endFrame = totalFrames;
          lastScene.durationFrames = Math.max(1, totalFrames - lastScene.startFrame);
        }

        const timings = {
          slug,
          voice: resolvedVoiceLabel,
          voiceName: gemVoice,
          voiceLocked: true,
          chunkCount: chunks.length,
          voiceEngine: tierName,
          fps: FPS,
          totalMs: Math.round((totalFrames / FPS) * 1000),
          audioDurationMs,
          tailBufferMs: compTailMs,
          loopTailFrames,
          outroSettleFrames: isSeamlessLoop ? 0 : OUTRO_SETTLE_FRAMES,
          outroFadeFrames: isSeamlessLoop ? 0 : OUTRO_FADE_FRAMES,
          totalFrames,
          usedFallbackTimings,
          ...(isSeamlessLoop ? { seamlessLoop: true } : {}),
          scenes: sceneTimings,
          words: allWordTimings,
        };

        fs.writeFileSync(timingsPath, JSON.stringify(timings, null, 2), "utf8");
        runWordAligner(pyEngine, scriptPath, finalVoicePath, wordTimingsPath);
        console.log(`[TTS] Active provider=gemini-tts voice=${gemVoice} locked=true chunks=${chunks.length} label=${resolvedVoiceLabel}`);
        console.log(
          `[generate-voice] Saved ${finalVoicePath} (${audioDurationMs}ms, ${resolvedVoiceLabel}) & ${timingsPath} (${totalFrames} frames @ ${FPS}fps)`,
        );
        return;
      } catch (err) {
        lastTierErr = err;
        console.warn(`[TTS] Tier '${tierName}' failed (${err.message}); no mid-episode voice switch allowed.`);
      }
    }
    throw lastTierErr || new Error("All TTS tiers failed");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isMainEntry =
  typeof process.argv[1] === "string" &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMainEntry) {
  main().catch((err) => {
    console.error("[generate-voice] Fatal error:", err);
    process.exit(1);
  });
}
