import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { Communicate } from "edge-tts-universal";

const DEFAULT_SHORT_FPS = 60;
const DEFAULT_YOUTUBE_FPS = 30;
const COMPOSITION_TAIL_BUFFER_MS = 180;
const VERTICAL_SAFETY_TAIL_MS = 65;
const VERTICAL_INTER_CLAUSE_TAIL_MS = 35;
const VERTICAL_PAUSE_COMMA_MS = 45;
const VERTICAL_PAUSE_ELLIPSIS_MS = 60;
const MIN_VERTICAL_WPM = 138;
const TARGET_VERTICAL_WPM = 152;
const ATEMPO_MIN = 1.08;
const ATEMPO_MAX = 1.24;
const INTERMEDIATE_TAIL_PAD_MS = 180;
const FINAL_TAIL_PAD_MS = 200;
const FINAL_FADE_OUT_MS = 120;
const DEFAULT_VOICE = "ar-SA-HamedNeural";
const DEFAULT_RATE = "+14%";
const DEFAULT_PITCH = "-2Hz";
const DEFAULT_ELEVENLABS_VOICE_ID = "pNInz6obpgDQGcFmaJgB";
const FLAT_FALLBACK_VOICES_BLOCKLIST = new Set([
  "onwK4e9ZLuTAKqWW03F9",
  "ar-JO-TaimNeural",
  "ar-EG-ShakirNeural",
  "ar-AE-HamdanNeural",
  "ar-KW-FahedNeural",
  "ar-QA-MoazNeural",
  "Orus",
  "Fenrir",
]);
const DEFAULT_GEMINI_TTS_VOICE = "Charon";
const GEMINI_DOC_PERFORMANCE_PROMPT =
  "اقرأ بصوت وثائقي رجالي عميق، حاد، سريع الإيقاع، مشوّق وواثق كأنك تكشف سراً نفسياً خطيراً للمشاهد في وقت ضيق. لا تبطئ أبداً، لا تتصنّع نبرة نشرة أخبار قديمة، وركّز الضغط الصوتي على الكلمات الصادمة.";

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
  if (/\u0629\u064B$/.test(wordCore)) {
    return wordCore.replace(/\u064B$/, "\u0652");
  }
  if (/(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$/.test(wordCore)) {
    return wordCore.replace(/(?:\u0651[\u064E\u064F\u0650\u064C\u064D]+|[\u064E\u064F\u0650\u064C\u064D]+\u0651)$/, "\u0651");
  }
  if (/([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$/.test(wordCore)) {
    return wordCore.replace(/([\u0648\u064A])[\u064E\u064F\u0650\u064C\u064D]+$/, "$1");
  }
  return wordCore.replace(/([^\u0627\u0649\u0648\u064A\s])[\u064E\u064F\u0650\u064C\u064D]+$/, "$1\u0652");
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

function buildMasteringChain() {
  return [
    "highpass=f=75",
    "equalizer=f=145:t=q:w=1.2:g=3.2",
    "equalizer=f=3200:t=q:w=1.6:g=-2.8",
    "equalizer=f=7500:t=q:w=1.2:g=1.5",
    "acompressor=threshold=-18dB:ratio=2.8:attack=12:release=140:makeup=2",
    "aecho=0.8:0.88:18:0.06",
    "loudnorm=I=-15:TP=-1.5:LRA=9",
  ].join(",");
}

function resolveSceneProsody(scene, baseRate, basePitch, explicitRate, explicitPitch) {
  return {
    rate: explicitRate || scene.voiceRate || baseRate,
    pitch: explicitPitch || scene.voicePitch || basePitch,
  };
}

function detectEdgeSilenceBoundsMs(ffmpeg, audioPath, totalDurationMs) {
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

async function synthesizePlainSegmentWithMsEdgeTts(cleanText, voice, rate, pitch) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 45000 });
  const localeMatch = /\b[a-z]{2,}-[A-Z]{2}\b/.exec(voice);
  const voiceLocale = localeMatch ? localeMatch[0] : "ar-EG";

  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
    voiceLocale,
    wordBoundaryEnabled: true,
    sentenceBoundaryEnabled: false,
  });

  try {
    const escapedText = cleanText
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    const prosody = { rate };
    if (pitch) prosody.pitch = pitch;

    const { audioStream, metadataStream } = tts.toStream(escapedText, prosody);

    const audioChunks = [];
    const wordEvents = [];

    if (metadataStream) {
      metadataStream.on("data", (chunk) => {
        try {
          const parsed = JSON.parse(chunk.toString("utf8"));
          const items = Array.isArray(parsed?.Metadata) ? parsed.Metadata : [];
          for (const item of items) {
            if (item?.Type === "WordBoundary" && item?.Data) {
              const startMs = Math.round((item.Data.Offset || 0) / 10000);
              const durationMs = Math.round((item.Data.Duration || 0) / 10000);
              const word = String(item.Data?.text?.Text || "").trim();
              if (word) {
                wordEvents.push({
                  word,
                  startMs,
                  endMs: Math.max(startMs + 80, startMs + durationMs),
                });
              }
            }
          }
        } catch {
          // Ignore malformed metadata chunk; proportional fallback handles missing words
        }
      });
      metadataStream.on("error", () => {});
    }

    await new Promise((resolve, reject) => {
      audioStream.on("data", (chunk) => audioChunks.push(Buffer.from(chunk)));
      audioStream.on("error", reject);
      audioStream.on("end", resolve);
    });

    const audioBuffer = Buffer.concat(audioChunks);
    if (audioBuffer.length < 512) {
      throw new Error("msedge-tts returned empty audio buffer");
    }

    return { audioBuffer, wordEvents };
  } finally {
    tts.close();
  }
}

async function synthesizePlainSegmentWithUniversal(cleanText, voice, rate, pitch) {
  const communicate = new Communicate(cleanText, {
    voice,
    rate,
    pitch: pitch || "+0Hz",
    connectionTimeout: 15000,
  });

  const run = (async () => {
    const audioChunks = [];
    const wordEvents = [];
    for await (const chunk of communicate.stream()) {
      if (chunk.type === "audio" && chunk.data) {
        audioChunks.push(Buffer.from(chunk.data));
      } else if (chunk.type === "WordBoundary" && chunk.text) {
        const startMs = Math.round((chunk.offset || 0) / 10000);
        const durMs = Math.round((chunk.duration || 0) / 10000);
        wordEvents.push({
          word: String(chunk.text).trim(),
          startMs,
          endMs: Math.max(startMs + 80, startMs + durMs),
        });
      }
    }
    const audioBuffer = Buffer.concat(audioChunks);
    if (audioBuffer.length < 256) {
      throw new Error("edge-tts-universal returned empty audio buffer");
    }
    return { audioBuffer, wordEvents };
  })();

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("edge-tts-universal timed out after 18s")), 18000);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function prepareEdgeSubClauses(tashkeelText, isSeamlessTailClause = false, isYoutube = false) {
  const raw = sanitizeArabicForTts(tashkeelText, true)
    .replace(/<break\s+[^>]*\/?>/gi, " — ");
  const parts = raw
    .split(/\s*[—–]+\s*|(?<=…)\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const srcParts = parts.length > 0 ? parts : [stripSsmlTags(raw)];
  const out = [];
  for (let i = 0; i < srcParts.length; i++) {
    let part = stripSsmlTags(srcParts[i]).replace(/[—–]/g, "").trim();
    if (!part) continue;
    const isLast = i === srcParts.length - 1;
    const hasEllipsis = part.endsWith("…");
    part = part.replace(/…+$/g, "").trim();
    if (!part) continue;
    if (!/[.؟!؛:]$/.test(part) && !(isLast && isSeamlessTailClause)) {
      part = part.replace(/[،,]+$/g, "") + ".";
    }
    const pauseAfterMs = isLast
      ? 0
      : isYoutube
        ? hasEllipsis
          ? 140
          : 115
        : hasEllipsis
          ? VERTICAL_PAUSE_ELLIPSIS_MS
          : VERTICAL_PAUSE_COMMA_MS;
    out.push({
      text: part,
      pauseAfterMs,
    });
  }
  return out;
}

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
  const { leadEndMs, trailStartMs } = detectEdgeSilenceBoundsMs(ffmpeg, rawPath, rawDurMs);
  const speechEndMs = Math.max(leadEndMs + 120, trailStartMs);
  const speechSec = Math.max(0.2, (speechEndMs - leadEndMs) / 1000);
  const rawWpm = wordCount > 0 ? (wordCount / speechSec) * 60 : TARGET_VERTICAL_WPM;
  let atempoFactor = 1.0;
  if (!isYoutube && wordCount >= 2 && speechSec >= 0.3 && rawWpm < MIN_VERTICAL_WPM) {
    atempoFactor = Number(
      Math.max(ATEMPO_MIN, Math.min(ATEMPO_MAX, TARGET_VERTICAL_WPM / Math.max(1, rawWpm))).toFixed(3),
    );
  }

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
  const chainParts = ["silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02"];
  if (atempoFactor > 1.0) {
    chainParts.push(`atempo=${atempoFactor.toFixed(3)}`);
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

async function synthesizeGeminiTtsNode(text, rawAudioOut, apiKey, voiceName = DEFAULT_GEMINI_TTS_VOICE) {
  const models = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];
  const retryDelaysMs = [2000, 5000, 10000];
  const maxAttempts = 4;
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  let lastErr = null;

  for (const modelName of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = JSON.stringify({
      contents: [{ parts: [{ text: `${GEMINI_DOC_PERFORMANCE_PROMPT}:\n\n${stripSsmlTags(text)}` }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
      },
    });

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          const errTxt = (await res.text().catch(() => "")).slice(0, 300);
          const err = new Error(`Gemini TTS (${modelName}) HTTP ${res.status}${errTxt ? `: ${errTxt}` : ""}`);
          if (retryableStatuses.has(res.status) && attempt < maxAttempts) {
            const waitMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)];
            console.log(
              `[TTS] Retry ${attempt}/${maxAttempts} provider=gemini-tts voice=${voiceName} model=${modelName} status=${res.status} wait=${waitMs / 1000}s`,
            );
            lastErr = err;
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          throw err;
        }

        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const inline = parts.find((p) => p?.inlineData?.data)?.inlineData;
        if (!inline) throw new Error(`Gemini TTS (${modelName}) returned no inlineData`);
        const raw = Buffer.from(inline.data, "base64");
        if (raw.length < 512) {
          throw new Error(`Gemini TTS (${modelName}) returned tiny audio (${raw.length}B)`);
        }
        const mime = String(inline.mimeType || "audio/L16;rate=24000").toLowerCase();
        if (raw.subarray(0, 4).toString("ascii") === "RIFF" || mime.includes("wav") || mime.includes("mp3") || mime.includes("mpeg") || mime.includes("ogg")) {
          fs.writeFileSync(rawAudioOut, raw);
        } else {
          const rateM = /rate=(\d+)/.exec(mime);
          const sr = rateM ? Number(rateM[1]) : 24000;
          fs.writeFileSync(rawAudioOut, wrapPcm16BufferToWav(raw, sr));
        }
        return `gemini-tts:${modelName}:${voiceName}`;
      } catch (err) {
        clearTimeout(timeoutId);
        lastErr = err;
        const isRetryableHttp = /^Gemini TTS .* HTTP (429|500|502|503|504)\b/.test(err?.message || "");
        const isNetworkOrTimeout =
          err?.name === "AbortError" ||
          err?.name === "TypeError" ||
          /fetch|network|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|UND_ERR/i.test(err?.message || "");
        if ((isRetryableHttp || isNetworkOrTimeout) && attempt < maxAttempts) {
          const waitMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)];
          console.log(
            `[TTS] Retry ${attempt}/${maxAttempts} provider=gemini-tts voice=${voiceName} model=${modelName} err=${err?.name || "Error"} wait=${waitMs / 1000}s`,
          );
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        break;
      }
    }
  }
  throw lastErr || new Error("Gemini Native Audio TTS synthesis failed");
}

async function synthesizeEdgeSceneNode(
  tashkeelText,
  voice,
  rate,
  pitch,
  ffmpeg,
  ffprobe,
  tmpDir,
  sceneId,
  opts = {},
) {
  const isYoutube = Boolean(opts.isYoutube);
  const leadKeepMs = Number.isFinite(opts.leadKeepMs) ? opts.leadKeepMs : (isYoutube ? 35 : 20);
  const finalTailPadMs = Number.isFinite(opts.finalTailPadMs)
    ? opts.finalTailPadMs
    : isYoutube
      ? INTERMEDIATE_TAIL_PAD_MS
      : VERTICAL_SAFETY_TAIL_MS;
  const clauses = prepareEdgeSubClauses(tashkeelText, Boolean(opts.isSeamlessTail), isYoutube);
  const segWavFiles = [];
  const wordEvents = [];
  let cursorMs = 0;

  for (let i = 0; i < clauses.length; i++) {
    const clause = clauses[i];
    let segResult = null;
    let primaryErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        segResult = await synthesizePlainSegmentWithMsEdgeTts(clause.text, voice, rate, pitch);
        break;
      } catch (err) {
        primaryErr = err;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 450 * attempt));
      }
    }
    if (!segResult) {
      try {
        segResult = await synthesizePlainSegmentWithUniversal(clause.text, voice, rate, pitch);
      } catch (fallbackErr) {
        throw new Error(
          `Edge TTS failed (${sceneId} seg ${i}): primary=${primaryErr?.message}; fallback=${fallbackErr.message}`,
        );
      }
    }

    const segMp3 = path.join(tmpDir, `${sceneId}-edge-${i}.mp3`);
    const segWav = path.join(tmpDir, `${sceneId}-edge-${i}.wav`);
    fs.writeFileSync(segMp3, segResult.audioBuffer);

    const segTail = clause.pauseAfterMs > 0
      ? (isYoutube ? 90 : VERTICAL_INTER_CLAUSE_TAIL_MS)
      : finalTailPadMs;
    const { trimStartMs } = trimAndPadSceneWavWithFfmpeg(
      ffmpeg,
      ffprobe,
      segMp3,
      segWav,
      i === 0 ? leadKeepMs : (isYoutube ? 30 : 20),
      segTail,
      0,
      true, // skip per-clause atempo; full-scene WPM guardrail runs in masterSceneWavWithFallback
    );
    const segDurMs = probeDurationMs(ffprobe, segWav);
    for (const w of segResult.wordEvents) {
      const shiftedStart = Math.max(0, w.startMs - trimStartMs);
      const shiftedEnd = Math.max(shiftedStart + 50, Math.min(segDurMs, w.endMs - trimStartMs));
      wordEvents.push({ word: w.word, startMs: cursorMs + shiftedStart, endMs: cursorMs + shiftedEnd });
    }
    segWavFiles.push(segWav);
    cursorMs += segDurMs;

    if (clause.pauseAfterMs > 0) {
      const gapWav = path.join(tmpDir, `${sceneId}-gap-${i}.wav`);
      createSilenceWav(gapWav, clause.pauseAfterMs);
      segWavFiles.push(gapWav);
      cursorMs += clause.pauseAfterMs;
    }
  }

  const outWav = path.join(tmpDir, `${sceneId}-raw.wav`);
  if (segWavFiles.length === 1) {
    fs.copyFileSync(segWavFiles[0], outWav);
  } else {
    const listFile = path.join(tmpDir, `${sceneId}-edge-concat.txt`);
    fs.writeFileSync(listFile, segWavFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"));
    execFileSync(ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", outWav], { stdio: "pipe" });
  }
  return { rawWav: outWav, wordEvents };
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
      const edgeRes = spawnSync(
        cand.bin,
        [...cand.prefixArgs, "-c", "import edge_tts; print('EDGE_OK')"],
        { encoding: "utf8", timeout: 10000, env },
      );
      return {
        bin: cand.bin,
        prefixArgs: cand.prefixArgs,
        hasPython: true,
        hasFasterWhisper: fwRes.status === 0 && (fwRes.stdout || "").includes("FW_OK"),
        hasEdgeTts: edgeRes.status === 0 && (edgeRes.stdout || "").includes("EDGE_OK"),
      };
    }
  }

  return { bin: null, prefixArgs: [], hasPython: false, hasFasterWhisper: false, hasEdgeTts: false };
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
  const totalFrames = Math.ceil(((audioDurationMs + COMPOSITION_TAIL_BUFFER_MS) / 1000) * fps);
  const baseAudioFrames = Math.ceil((audioDurationMs / 1000) * fps);
  const loopTailFrames = Math.max(1, totalFrames - baseAudioFrames);

  const sceneCharWeights = script.scenes.map((scene) => {
    const clean = stripSsmlTags(String(scene.narration || scene.displayText || scene.spokenText || ""));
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
    const text = stripSsmlTags(String(scene.narration || scene.displayText || scene.spokenText || ""));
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
    const endFrame = i === script.scenes.length - 1 ? totalFrames : Math.ceil((endMs / 1000) * fps);
    sceneTimings.push({
      sceneId: scene.id,
      startMs,
      endMs: i === script.scenes.length - 1 ? Math.round((totalFrames / fps) * 1000) : endMs,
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
    tailBufferMs: COMPOSITION_TAIL_BUFFER_MS,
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

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--"));
  if (!slug) {
    console.error("Usage: node scripts/generate-voice.mjs <slug> [--force] [--engine=auto|elevenlabs|gemini|edge] [--voice=...] [--rate=...] [--pitch=...]");
    process.exit(1);
  }

  const voiceFlag = args.find((a) => a.startsWith("--voice="))?.split("=")[1];
  const engineFlag = args.find((a) => a.startsWith("--engine="))?.split("=")[1];
  const rateFlag = args.find((a) => a.startsWith("--rate="))?.split("=")[1];
  const pitchFlag = args.find((a) => a.startsWith("--pitch="))?.split("=")[1];
  const fpsFlag = args.find((a) => a.startsWith("--fps="))?.split("=")[1];

  const scriptPath = path.resolve(process.cwd(), "src", "videos", slug, "script.json");
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script file not found: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  const FPS = resolveTargetFps(script, fpsFlag);
  const OUTRO_SETTLE_FRAMES = Math.round(0.18 * FPS);
  const OUTRO_FADE_FRAMES = Math.max(3, Math.round((FINAL_FADE_OUT_MS / 1000) * FPS));
  const MIN_WORD_FRAMES = Math.max(2, Math.round(0.06 * FPS));

  const voiceCfg = script.voice_config || {};
  const isYoutubeScript = String(script?.platform || "").trim().toLowerCase() === "youtube";
  const voiceLocked = !isYoutubeScript && script?.voice_locked !== false && voiceCfg?.voice_locked !== false;
  const legacyScriptVoice =
    FLAT_FALLBACK_VOICES_BLOCKLIST.has(script.voice) && !voiceCfg.edge_tts_voice ? "" : script.voice;
  const rawEdgeVoice = voiceFlag || voiceCfg.edge_tts_voice || legacyScriptVoice || DEFAULT_VOICE;
  const edgeVoice =
    voiceLocked && !voiceFlag && FLAT_FALLBACK_VOICES_BLOCKLIST.has(rawEdgeVoice)
      ? DEFAULT_VOICE
      : rawEdgeVoice;
  const rawScriptRate = String(script.voiceRate || "").trim();
  const normalizedScriptRate = !isYoutubeScript && ["-7%", "-5%", "+0%", "0%"].includes(rawScriptRate) ? "" : rawScriptRate;
  const rawScriptPitch = String(script.voicePitch || "").trim();
  const normalizedScriptPitch = !isYoutubeScript && rawScriptPitch === "-4Hz" ? "" : rawScriptPitch;
  const baseRate = rateFlag || normalizedScriptRate || DEFAULT_RATE;
  const basePitch = pitchFlag || normalizedScriptPitch || DEFAULT_PITCH;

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

  // Priority 2: Python Tiered Human Documentary TTS Engine (ElevenLabs -> Gemini TTS -> Tuned Edge TTS)
  const hasAnyRemoteKey = Boolean(
    (process.env.ELEVENLABS_API_KEY || "").trim() || (process.env.GEMINI_API_KEY || "").trim(),
  );
  if (pyEngine.hasPython && (hasAnyRemoteKey || pyEngine.hasEdgeTts)) {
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
      ];
      if (engineFlag) pyArgs.push("--engine", engineFlag);
      if (voiceFlag) pyArgs.push("--voice", voiceFlag);
      if (rateFlag) pyArgs.push("--rate", rateFlag);
      if (pitchFlag) pyArgs.push("--pitch", pitchFlag);
      console.log(`[generate-voice] Invoking Python Tiered Human Voice Engine (${pyEngine.bin})...`);
      runPythonVoiceEngine(pyEngine, pyArgs, ffmpeg, ffprobe);
      return;
    } catch (pyErr) {
      console.warn(`[generate-voice] Python engine failed (${pyErr.message}); falling back to Node Tiered TTS...`);
    }
  }

  // Priority 3: Node Tiered TTS Fallback (ElevenLabs -> Gemini Native TTS -> Tuned Documentary Edge TTS)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `voice-${slug}-`));
  const isYoutube = String(script.platform || "").trim().toLowerCase() === "youtube";
  const isSeamlessLoop = isYoutube
    ? false
    : script.seamless_loop === undefined || script.seamless_loop === null
      ? true
      : Boolean(script.seamless_loop);

  const prefEngine = (engineFlag || voiceCfg.voice_engine || "auto").toLowerCase();
  const elKey = (process.env.ELEVENLABS_API_KEY || "").trim();
  const gemKey = (process.env.GEMINI_API_KEY || "").trim();
  const voiceLockedFallback = !isYoutube && script?.voice_locked !== false && voiceCfg?.voice_locked !== false;
  const allowTierFallback = String(process.env.TRACK_A_ALLOW_VOICE_FALLBACK || "").trim() === "1";
  const rawElVoiceId = voiceCfg.elevenlabs_voice_id || (process.env.ELEVENLABS_VOICE_ID || "").trim();
  const elVoiceId =
    voiceLockedFallback && (!rawElVoiceId || FLAT_FALLBACK_VOICES_BLOCKLIST.has(rawElVoiceId))
      ? DEFAULT_ELEVENLABS_VOICE_ID
      : rawElVoiceId || DEFAULT_ELEVENLABS_VOICE_ID;
  const rawGemVoice = voiceCfg.gemini_tts_voice || (process.env.GEMINI_TTS_VOICE || "").trim();
  const gemVoice =
    voiceLockedFallback && (!rawGemVoice || FLAT_FALLBACK_VOICES_BLOCKLIST.has(rawGemVoice))
      ? DEFAULT_GEMINI_TTS_VOICE
      : rawGemVoice || DEFAULT_GEMINI_TTS_VOICE;

  const tierOrder = [];
  if (prefEngine === "elevenlabs") {
    if (!elKey) throw new Error("voice_engine='elevenlabs' locked but ELEVENLABS_API_KEY is missing");
    tierOrder.push("elevenlabs");
  } else if (prefEngine === "gemini") {
    if (!gemKey) throw new Error("voice_engine='gemini' locked but GEMINI_API_KEY is missing");
    tierOrder.push("gemini");
  } else if (prefEngine === "edge") {
    tierOrder.push("edge");
  } else if (elKey && voiceLockedFallback && !allowTierFallback) {
    tierOrder.push("elevenlabs");
  } else {
    for (const t of [...(elKey ? ["elevenlabs"] : []), ...(gemKey ? ["gemini"] : []), "edge"]) {
      if (!tierOrder.includes(t)) tierOrder.push(t);
    }
  }

  try {
    let lastTierErr = null;
    for (const tierName of tierOrder) {
      const tierDir = path.join(tmpDir, `tier-${tierName}`);
      fs.mkdirSync(tierDir, { recursive: true });
      console.log(`[generate-voice] Node Tiered TTS selecting: ${tierName}...`);

      try {
        const concatEntries = [];
        const sceneTimings = [];
        const allWordTimings = [];
        let timelineCursorMs = 0;
        let prevChapterTitle = "";
        let usedFallbackTimings = false;
        let resolvedVoiceLabel = tierName;

        const tashkeelList = script.scenes.map((sc) =>
          enforcePausalSukoon(
            sanitizeArabicForTts(
              String(sc.narration_tashkeel || sc.spokenText || sc.narration || sc.displayText || "").trim(),
              true,
            ),
          ),
        );

        for (let i = 0; i < script.scenes.length; i++) {
          const scene = script.scenes[i];
          const tashkeelText = tashkeelList[i];
          if (!tashkeelText) {
            throw new Error(`Scene ${scene.id} is missing narration text`);
          }

          const isFirst = i === 0;
          const isLast = i === script.scenes.length - 1;
          const chapterTitle = String(scene.chapterTitle || "").trim();
          const isMajorChapterStart =
            isYoutube &&
            i > 0 &&
            (Boolean(scene.isChapterStart) || (chapterTitle.length > 0 && chapterTitle !== prevChapterTitle));
          if (chapterTitle) prevChapterTitle = chapterTitle;

          const sceneStartMs = timelineCursorMs;
          let bumperMs = 0;
          if (isMajorChapterStart) {
            bumperMs = CHAPTER_BUMPER_MS;
            const bumperWav = path.join(tierDir, `${scene.id}-bumper.wav`);
            createSilenceWav(bumperWav, bumperMs);
            concatEntries.push(bumperWav);
            timelineCursorMs += bumperMs;
          }

          const { rate: sceneRate, pitch: scenePitch } = resolveSceneProsody(
            scene,
            baseRate,
            basePitch,
            rateFlag,
            pitchFlag,
          );

          const rawInputPath = path.join(tierDir, `${scene.id}-src.audio`);
          const prepWavPath = path.join(tierDir, `${scene.id}-prep.wav`);
          const masteredWavPath = path.join(tierDir, `${scene.id}-mastered.wav`);
          let rawWords = [];
          const displaySource = String(scene.narration || scene.displayText || tashkeelText).trim();
          const sceneWordCount = Math.max(
            1,
            stripSsmlTags(displaySource).split(/\s+/).filter((t) => isWordToken(t)).length,
          );
          const targetTailMs = isYoutube
            ? isLast
              ? FINAL_TAIL_PAD_MS
              : INTERMEDIATE_TAIL_PAD_MS
            : VERTICAL_SAFETY_TAIL_MS;
          const leadKeepForScene = isYoutube ? 35 : 24;
          let sceneAtempoFactor = 1.0;
          let edgeTrimLeadMs = 0;

          if (tierName === "elevenlabs") {
            const mp3Out = `${rawInputPath}.mp3`;
            resolvedVoiceLabel = await synthesizeElevenLabsNode(
              tashkeelText,
              mp3Out,
              elKey,
              elVoiceId,
              i > 0 ? tashkeelList[i - 1] : "",
              !isLast ? tashkeelList[i + 1] : "",
            );
            const trimInfo = trimAndPadSceneWavWithFfmpeg(
              ffmpeg,
              ffprobe,
              mp3Out,
              prepWavPath,
              leadKeepForScene,
              targetTailMs,
              sceneWordCount,
              isYoutube,
            );
            sceneAtempoFactor = trimInfo.atempoFactor;
          } else if (tierName === "gemini") {
            const gemOut = `${rawInputPath}.wav`;
            resolvedVoiceLabel = await synthesizeGeminiTtsNode(tashkeelText, gemOut, gemKey, gemVoice);
            const trimInfo = trimAndPadSceneWavWithFfmpeg(
              ffmpeg,
              ffprobe,
              gemOut,
              prepWavPath,
              leadKeepForScene,
              targetTailMs,
              sceneWordCount,
              isYoutube,
            );
            sceneAtempoFactor = trimInfo.atempoFactor;
          } else {
            resolvedVoiceLabel = `edge-tts:${edgeVoice}`;
            const edgeRes = await synthesizeEdgeSceneNode(
              tashkeelText,
              edgeVoice,
              sceneRate,
              scenePitch,
              ffmpeg,
              ffprobe,
              tierDir,
              scene.id,
              {
                leadKeepMs: leadKeepForScene,
                finalTailPadMs: targetTailMs,
                isSeamlessTail: isSeamlessLoop && isLast,
                isYoutube,
              },
            );
            const trimInfo = trimAndPadSceneWavWithFfmpeg(
              ffmpeg,
              ffprobe,
              edgeRes.rawWav,
              prepWavPath,
              leadKeepForScene,
              targetTailMs,
              sceneWordCount,
              isYoutube,
            );
            sceneAtempoFactor = trimInfo.atempoFactor;
            edgeTrimLeadMs = trimInfo.trimStartMs;
            rawWords = edgeRes.wordEvents.map((w) => {
              const s = Math.max(0, Math.round((w.startMs - edgeTrimLeadMs) / Math.max(1.0, sceneAtempoFactor)));
              const e = Math.max(s + 35, Math.round((w.endMs - edgeTrimLeadMs) / Math.max(1.0, sceneAtempoFactor)));
              return { word: w.word, startMs: s, endMs: e };
            });
          }

          // Master per-scene BEFORE duration measurement (falls back cleanly to prepWavPath on FFmpeg error)
          const sceneDurationMs = masterSceneWavWithFallback(
            ffmpeg,
            ffprobe,
            prepWavPath,
            masteredWavPath,
            isLast,
            isSeamlessLoop,
            sceneAtempoFactor,
          );

          const speechStartMs = timelineCursorMs;
          const tailTrimOffsetMs = Math.max(0, targetTailMs - (isYoutube ? 40 : 15));
          const speechSpanMs = Math.max(180, sceneDurationMs - tailTrimOffsetMs);
          const sceneEndMs = speechStartMs + sceneDurationMs;

          const { aligned: localWords, usedFallback: sceneUsedFallback } = alignDisplayTextToWordEvents(
            displaySource,
            rawWords,
            speechSpanMs,
            0,
          );
          if (sceneUsedFallback) usedFallbackTimings = true;

          const sceneWordTimings = [];
          for (const w of localWords) {
            const clampedLocalStart = Math.max(0, Math.min(speechSpanMs, w.startMs));
            const clampedLocalEnd = Math.max(clampedLocalStart + 40, Math.min(speechSpanMs, w.endMs));
            const globalStartMs = speechStartMs + clampedLocalStart;
            const globalEndMs = speechStartMs + clampedLocalEnd;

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

          concatEntries.push(masteredWavPath);
          timelineCursorMs = sceneEndMs;

          const sceneStartFrame = i === 0 ? 0 : sceneTimings[sceneTimings.length - 1].endFrame;
          const sceneEndFrame = Math.max(
            sceneStartFrame + 2,
            Math.ceil((sceneEndMs / 1000) * FPS),
          );
          const bumperFrames = bumperMs > 0 ? Math.round((bumperMs / 1000) * FPS) : 0;

          sceneTimings.push({
            sceneId: scene.id,
            startMs: sceneStartMs,
            endMs: sceneEndMs,
            startFrame: sceneStartFrame,
            endFrame: sceneEndFrame,
            durationFrames: Math.max(1, sceneEndFrame - sceneStartFrame),
            wordCount: localWords.length,
            word_timings: sceneWordTimings,
            ...(bumperMs > 0 ? { bumperMs, bumperFrames } : {}),
          });

          if (tierName === "edge" && !isLast) {
            await new Promise((r) => setTimeout(r, 200));
          }
        }

        const concatListPath = path.join(tierDir, "concat-list.txt");
        fs.writeFileSync(
          concatListPath,
          concatEntries.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
        );
        const stitchedWavPath = path.join(tierDir, "stitched.wav");
        execFileSync(
          ffmpeg,
          ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", stitchedWavPath],
          { stdio: "pipe" },
        );

        execFileSync(
          ffmpeg,
          ["-y", "-i", stitchedWavPath, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "1", finalVoicePath],
          { stdio: "pipe" },
        );

        const audioDurationMs = probeDurationMs(ffprobe, finalVoicePath);
        const compTailMs = isSeamlessLoop ? 0 : isYoutube ? COMPOSITION_TAIL_BUFFER_MS : VERTICAL_SAFETY_TAIL_MS;
        const totalFrames = Math.ceil(((audioDurationMs + compTailMs) / 1000) * FPS);
        const baseAudioFrames = Math.ceil((audioDurationMs / 1000) * FPS);
        const loopTailFrames = isSeamlessLoop ? 0 : Math.max(1, totalFrames - baseAudioFrames);

        if (sceneTimings.length > 0) {
          const lastScene = sceneTimings[sceneTimings.length - 1];
          lastScene.endMs = Math.round((totalFrames / FPS) * 1000);
          lastScene.endFrame = totalFrames;
          lastScene.durationFrames = Math.max(1, totalFrames - lastScene.startFrame);
        }

        const timings = {
          slug,
          voice: resolvedVoiceLabel,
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
        const ttsParts = String(resolvedVoiceLabel || "").split(":");
        const ttsProvider = ttsParts[0] || tierName;
        const ttsVoice = ttsParts.length >= 2 ? ttsParts[ttsParts.length - 1] : tierName;
        console.log(`[TTS] Active provider=${ttsProvider} voice=${ttsVoice} label=${resolvedVoiceLabel}`);
        console.log(
          `[generate-voice] Saved ${finalVoicePath} (${audioDurationMs}ms, ${resolvedVoiceLabel}) & ${timingsPath} (${totalFrames} frames @ ${FPS}fps)`,
        );
        return;
      } catch (err) {
        lastTierErr = err;
        console.warn(`[TTS] Tier '${tierName}' failed (${err.message}); falling back...`);
      }
    }
    throw lastTierErr || new Error("All TTS tiers failed");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[generate-voice] Fatal error:", err);
  process.exit(1);
});
