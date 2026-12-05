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
const LOOP_TAIL_FRAMES = 0; // voice.mp3 embeds explicit 200ms tail padding at the very end
const FINAL_AUDIO_TAIL_PAD_MS = 200;
const DEFAULT_VOICE = "ar-JO-TaimNeural";
const DEFAULT_RATE = "+15%";
const DEFAULT_PITCH = "-2Hz";
const MIN_SENTENCE_TAIL_PAD_MS = 120;
const MAX_INTERNAL_SILENCE_MS = 135;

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

function sanitizeArabicForTts(text) {
  let s = stripSsmlTags(text || "");
  if (!s) return "";

  // Fix detached tatweel article stubs like "الـ اللطف" or "والـ لطف"
  s = s.replace(/(?<!\S)([وفبك])?ال\u0640+\s+(?=ال[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p || "");
  s = s.replace(/(?<!\S)([وفبك])?ال\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])/g, (_, p) => `${p || ""}ال`);
  s = s.replace(/(?<!\S)([وفبكل])\u0640+\s+(?=[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p);
  s = s.replace(/\u0640/g, "");
  s = s.replace(/(?<!\S)([وفبك])?ال\s+(?=ال[\u0621-\u064A\u064B-\u065F])/g, (_, p) => p || "");
  s = s.replace(/(^|\s)تطبيق\s+العملي(?=\s|$)/g, "$1التطبيق العملي");

  // Clean messy punctuation that causes unnatural TTS pauses or glitches
  s = s.replace(/\.{3,}|…+/g, "، ");
  s = s.replace(/[،,]{2,}/g, "،");
  s = s.replace(/\.{2,}/g, ".");
  s = s.replace(/[؟?]{2,}/g, "؟");
  s = s.replace(/!{2,}/g, "!");
  s = s.replace(/[«»"'()]/g, "");
  s = s.replace(/\s+([،.؛!؟:])/g, "$1");
  s = s.replace(/([،؛:])([^\s\d،.؛!؟:])/g, "$1 $2");

  // Collapse immediate consecutive duplicate particles (e.g. "في في", "من من")
  const tokens = s.split(/\s+/).filter(Boolean);
  const deduped = [];
  for (const tok of tokens) {
    const norm = normalizeArabicWord(tok);
    if (deduped.length > 0) {
      const prevNorm = normalizeArabicWord(deduped[deduped.length - 1]);
      if (norm && norm === prevNorm && DUPLICATE_PARTICLES.has(norm)) {
        if (/[،.؛!؟:]$/.test(tok) && !/[،.؛!؟:]$/.test(deduped[deduped.length - 1])) {
          deduped[deduped.length - 1] = tok;
        }
        continue;
      }
    }
    deduped.push(tok);
  }
  return deduped.join(" ").replace(/\s+/g, " ").trim();
}

function parseBreakMs(tag) {
  const match = /time\s*=\s*["']\s*(\d+(?:\.\d+)?)\s*(ms|s)\s*["']/i.exec(tag);
  if (!match) return 150;
  const val = Number.parseFloat(match[1]);
  const ms = match[2].toLowerCase() === "s" ? Math.round(val * 1000) : Math.round(val);
  return Math.max(90, Math.min(165, ms));
}

function buildMasteringChain() {
  return [
    "highpass=f=75",
    "equalizer=f=150:width_type=o:width=1.4:g=3.0",
    "equalizer=f=3000:width_type=o:width=1.2:g=-2.5",
    "equalizer=f=7500:width_type=o:width=1.5:g=1.5",
    "acompressor=threshold=-17dB:ratio=2.8:attack=12:release=140",
    "loudnorm=I=-14:TP=-1.5:LRA=9",
  ].join(",");
}

function resolveSceneProsody(scene, baseRate, basePitch, explicitRate, explicitPitch) {
  if (explicitRate || explicitPitch || scene.voiceRate || scene.voicePitch) {
    return {
      rate: explicitRate || scene.voiceRate || baseRate,
      pitch: explicitPitch || scene.voicePitch || basePitch,
    };
  }
  const emotion = String(scene.emotion || "").toLowerCase();
  if (emotion === "hook" || emotion === "tension") {
    return { rate: "+18%", pitch: "-1Hz" };
  }
  if (emotion === "revelation" || emotion === "philosophy" || emotion === "calm") {
    return { rate: "+13%", pitch: "-2Hz" };
  }
  if (emotion === "action" || emotion === "takeaway" || emotion === "loop") {
    return { rate: "+16%", pitch: "-2Hz" };
  }
  return { rate: baseRate, pitch: basePitch };
}

function detectEdgeSilenceBoundsMs(ffmpeg, audioPath, totalDurationMs) {
  const res = spawnSync(
    ffmpeg,
    ["-i", audioPath, "-af", "silencedetect=noise=-58dB:d=0.015", "-f", "null", "-"],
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
      if (currentStartMs !== null && currentStartMs <= 30) {
        leadEndMs = Math.max(leadEndMs, endMs);
      }
      if (currentStartMs !== null && endMs >= totalDurationMs - 40) {
        trailStartMs = Math.min(trailStartMs, currentStartMs);
      }
      currentStartMs = null;
    }
  }
  // Handle case where trailing silence continues cleanly to EOF without silence_end
  if (currentStartMs !== null && currentStartMs > 200) {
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

function detectInternalSilencesMs(ffmpeg, audioPath, minStartMs, maxEndMs) {
  const res = spawnSync(
    ffmpeg,
    ["-i", audioPath, "-af", "silencedetect=noise=-35dB:d=0.16", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const stderr = res.stderr || "";
  const silences = [];
  let currentStartMs = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*([\d.]+)/.exec(line);
    if (startMatch) {
      currentStartMs = Math.round(Number.parseFloat(startMatch[1]) * 1000);
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch) {
      const endMs = Math.round(Number.parseFloat(endMatch[1]) * 1000);
      if (
        currentStartMs !== null &&
        currentStartMs > minStartMs + 40 &&
        endMs < maxEndMs - 40 &&
        endMs - currentStartMs > MAX_INTERNAL_SILENCE_MS + 25
      ) {
        silences.push({ startMs: currentStartMs, endMs });
      }
      currentStartMs = null;
    }
  }
  return silences;
}

async function synthesizeSceneWithBreaks(
  spokenText,
  voice,
  rate,
  pitch,
  ffmpeg,
  ffprobe,
  tmpDir,
  sceneId,
  opts = {},
) {
  const leadKeepMs = Number.isFinite(opts.leadKeepMs) ? opts.leadKeepMs : 35;
  const finalTailPadMs = Number.isFinite(opts.finalTailPadMs)
    ? opts.finalTailPadMs
    : MIN_SENTENCE_TAIL_PAD_MS;
  // Support optional SSML <break/> tags while keeping single-utterance flow when only punctuation is used
  const tokens = spokenText.split(/(<break\s+[^>]*\/?>)/gi).filter(Boolean);
  const segWavFiles = [];
  const wordEvents = [];
  let cursorMs = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].trim();
    if (!token) continue;

    if (/^<break\s+[^>]*\/?>$/i.test(token)) {
      const requestedGapMs = parseBreakMs(token);
      // Account for 70ms tail already preserved on preceding segment -> tight 90-165ms total break
      const gapMs = Math.max(50, requestedGapMs - 70);
      const gapWav = path.join(tmpDir, `${sceneId}-break-${i}.wav`);
      createSilenceWav(gapWav, gapMs);
      segWavFiles.push(gapWav);
      cursorMs += gapMs;
      continue;
    }

    const cleanSeg = sanitizeArabicForTts(token);
    if (!cleanSeg) continue;

    const hasMoreSpokenTokens = tokens.slice(i + 1).some((t) => sanitizeArabicForTts(t.trim()).length > 0);
    const tailPadMs = hasMoreSpokenTokens ? 70 : finalTailPadMs;

    let segResult = null;
    let primaryErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        segResult = await synthesizePlainSegmentWithMsEdgeTts(cleanSeg, voice, rate, pitch);
        break;
      } catch (err) {
        primaryErr = err;
        console.warn(
          `[generate-voice] msedge-tts attempt ${attempt}/3 failed (${sceneId} seg ${i}): ${err.message}`,
        );
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 450 * attempt));
        }
      }
    }

    if (!segResult) {
      console.log(
        `[generate-voice] Falling back to edge-tts-universal (${sceneId} seg ${i})...`,
      );
      try {
        segResult = await synthesizePlainSegmentWithUniversal(cleanSeg, voice, rate, pitch);
      } catch (fallbackErr) {
        throw new Error(
          `Both TTS engines failed for ${sceneId} seg ${i}: primary=${primaryErr?.message}; fallback=${fallbackErr.message}`,
        );
      }
    }

    const segMp3 = path.join(tmpDir, `${sceneId}-seg-${i}.mp3`);
    const segWav = path.join(tmpDir, `${sceneId}-seg-${i}.wav`);
    fs.writeFileSync(segMp3, segResult.audioBuffer);

    const rawDurMs = probeDurationMs(ffprobe, segMp3);
    const { leadEndMs, trailStartMs } = detectEdgeSilenceBoundsMs(ffmpeg, segMp3, rawDurMs);
    const firstWordStartMs = segResult.wordEvents[0]?.startMs ?? leadEndMs;
    const lastWordEndMs = segResult.wordEvents[segResult.wordEvents.length - 1]?.endMs ?? trailStartMs;

    const segLeadKeep = i === 0 ? leadKeepMs : 35;
    const trimStartMs = Math.max(0, Math.min(leadEndMs, firstWordStartMs) - segLeadKeep);
    const speechEndMs = Math.max(lastWordEndMs, trailStartMs);
    const targetEndMs = speechEndMs + tailPadMs;
    const trimEndMs = Math.min(rawDurMs, targetEndMs);
    const extraPadSec = Math.max(0, (targetEndMs - rawDurMs) / 1000);

    // Compress excessive internal Edge-TTS silences (>160ms -> 135ms max) with exact timestamp mapping
    const internalSilences = detectInternalSilencesMs(ffmpeg, segMp3, trimStartMs, trimEndMs);
    const keptSpans = [];
    const removedIntervals = [];
    let spanStart = trimStartMs;
    for (const sil of internalSilences) {
      const keepUntil = Math.min(sil.endMs, sil.startMs + MAX_INTERNAL_SILENCE_MS);
      if (keepUntil > spanStart + 30 && sil.endMs > keepUntil + 20) {
        keptSpans.push({ startMs: spanStart, endMs: keepUntil });
        removedIntervals.push({ cutStartMs: keepUntil, cutEndMs: sil.endMs });
        spanStart = sil.endMs;
      }
    }
    keptSpans.push({ startMs: spanStart, endMs: trimEndMs });

    const mapTimeMs = (tMs) => {
      let removedBefore = 0;
      for (const r of removedIntervals) {
        if (tMs >= r.cutEndMs) {
          removedBefore += r.cutEndMs - r.cutStartMs;
        } else if (tMs > r.cutStartMs) {
          removedBefore += tMs - r.cutStartMs;
        }
      }
      return Math.max(0, tMs - trimStartMs - removedBefore);
    };

    const totalKeptMs =
      keptSpans.reduce((acc, sp) => acc + Math.max(0, sp.endMs - sp.startMs), 0) +
      Math.round(extraPadSec * 1000);
    const trimmedDurationSec = Math.max(0.12, totalKeptMs / 1000);
    const fadeStartSec = Math.max(0.05, trimmedDurationSec - 0.015);

    if (keptSpans.length <= 1) {
      const segFilters = [
        `atrim=start=${(trimStartMs / 1000).toFixed(3)}:end=${(trimEndMs / 1000).toFixed(3)}`,
        "asetpts=PTS-STARTPTS",
        extraPadSec > 0.005 ? `apad=pad_dur=${extraPadSec.toFixed(3)}` : null,
        `afade=t=out:st=${fadeStartSec.toFixed(3)}:d=0.015`,
      ]
        .filter(Boolean)
        .join(",");

      execFileSync(
        ffmpeg,
        [
          "-y",
          "-i",
          segMp3,
          "-af",
          segFilters,
          "-ac",
          "1",
          "-ar",
          "44100",
          segWav,
        ],
        { stdio: "pipe" },
      );
    } else {
      const filterParts = [];
      const labels = [];
      keptSpans.forEach((sp, kIdx) => {
        const lbl = `[k${kIdx}]`;
        labels.push(lbl);
        filterParts.push(
          `[0:a]atrim=start=${(sp.startMs / 1000).toFixed(3)}:end=${(sp.endMs / 1000).toFixed(3)},asetpts=PTS-STARTPTS${lbl}`,
        );
      });
      const tailFilters = [
        extraPadSec > 0.005 ? `apad=pad_dur=${extraPadSec.toFixed(3)}` : null,
        `afade=t=out:st=${fadeStartSec.toFixed(3)}:d=0.025`,
      ]
        .filter(Boolean)
        .join(",");
      filterParts.push(
        `${labels.join("")}concat=n=${keptSpans.length}:v=0:a=1${tailFilters ? `[cat];[cat]${tailFilters}[out]` : "[out]"}`,
      );
      execFileSync(
        ffmpeg,
        [
          "-y",
          "-i",
          segMp3,
          "-filter_complex",
          filterParts.join(";"),
          "-map",
          "[out]",
          "-ac",
          "1",
          "-ar",
          "44100",
          segWav,
        ],
        { stdio: "pipe" },
      );
    }

    const segDurMs = probeDurationMs(ffprobe, segWav);
    for (const w of segResult.wordEvents) {
      const shiftedStart = mapTimeMs(w.startMs);
      const shiftedEnd = Math.max(shiftedStart + 50, mapTimeMs(w.endMs));
      wordEvents.push({
        word: w.word,
        startMs: cursorMs + shiftedStart,
        endMs: cursorMs + shiftedEnd,
      });
    }
    segWavFiles.push(segWav);
    cursorMs += segDurMs;
  }

  if (segWavFiles.length === 0) {
    throw new Error(`No spoken content in scene ${sceneId}`);
  }

  const listFile = path.join(tmpDir, `${sceneId}-concat.txt`);
  fs.writeFileSync(
    listFile,
    segWavFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
  );
  const sceneWav = path.join(tmpDir, `${sceneId}-norm.wav`);
  execFileSync(
    ffmpeg,
    ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", sceneWav],
    { stdio: "pipe" },
  );

  return { sceneWav, wordEvents };
}

const CHAPTER_BUMPER_MS = 1050;

function alignDisplayTextToWordEvents(displayText, rawWordEvents, durationMs, offsetMs = 0) {
  const clean = stripSsmlTags(displayText || "");
  const displayTokens = clean.split(/\s+/).filter(Boolean);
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

  const env = {
    ...process.env,
    COQUI_TOS_AGREED: "1",
    TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD: "1",
  };

  for (const cand of candidates) {
    const fwRes = spawnSync(
      cand.bin,
      [...cand.prefixArgs, "-c", "import faster_whisper; print('FW_OK')"],
      { encoding: "utf8", timeout: 15000, env },
    );
    if (fwRes.status === 0 && (fwRes.stdout || "").includes("FW_OK")) {
      const ttsRes = spawnSync(
        cand.bin,
        [...cand.prefixArgs, "-c", "import TTS; print('TTS_OK')"],
        { encoding: "utf8", timeout: 30000, env },
      );
      return {
        bin: cand.bin,
        prefixArgs: cand.prefixArgs,
        hasFasterWhisper: true,
        hasTts: ttsRes.status === 0 && (ttsRes.stdout || "").includes("TTS_OK"),
      };
    }
  }

  return { bin: null, prefixArgs: [], hasFasterWhisper: false, hasTts: false };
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
  const outroSettleFrames = Math.round(0.20 * fps);
  const outroFadeFrames = Math.max(3, Math.round(0.15 * fps));
  const minWordFrames = Math.max(2, Math.round(0.06 * fps));
  console.log(`[generate-voice] Mastering human-voice.mp3 override (${humanVoicePath})...`);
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

  const audioDurationMs = probeDurationMs(ffprobe, finalVoicePath);
  const audioFrames = Math.ceil((audioDurationMs / 1000) * fps);
  const totalFrames = audioFrames + LOOP_TAIL_FRAMES;

  const sceneCharWeights = script.scenes.map((scene) => {
    const clean = stripSsmlTags(String(scene.displayText || scene.spokenText || ""));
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
    // Snap to a genuine human silence pause if one falls within ±1800ms of expected boundary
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
    const text = stripSsmlTags(String(scene.displayText || scene.spokenText || ""));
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
    const endFrame = i === script.scenes.length - 1 ? totalFrames : Math.round((endMs / 1000) * fps);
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
    fps,
    totalMs: Math.round((totalFrames / fps) * 1000),
    audioDurationMs,
    loopTailFrames: LOOP_TAIL_FRAMES,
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
    console.error("Usage: node scripts/generate-voice.mjs <slug> [--force] [--voice=...] [--rate=...] [--pitch=...]");
    process.exit(1);
  }

  const force = args.includes("--force");
  const voiceFlag = args.find((a) => a.startsWith("--voice="))?.split("=")[1];
  const rateFlag = args.find((a) => a.startsWith("--rate="))?.split("=")[1];
  const pitchFlag = args.find((a) => a.startsWith("--pitch="))?.split("=")[1];
  const fpsFlag = args.find((a) => a.startsWith("--fps="))?.split("=")[1];

  const scriptPath = path.resolve(process.cwd(), "src", "videos", slug, "script.json");
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script file not found: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  const FPS = resolveTargetFps(script, fpsFlag);
  const OUTRO_SETTLE_FRAMES = Math.round(0.20 * FPS);
  const OUTRO_FADE_FRAMES = Math.max(3, Math.round(0.15 * FPS));
  const MIN_WORD_FRAMES = Math.max(2, Math.round(0.06 * FPS));
  const voice = voiceFlag || script.voice || DEFAULT_VOICE;
  const baseRate = rateFlag || script.voiceRate || DEFAULT_RATE;
  const basePitch = pitchFlag || script.voicePitch || DEFAULT_PITCH;

  if (!Array.isArray(script.scenes) || script.scenes.length === 0) {
    throw new Error(`No scenes found in ${scriptPath}`);
  }

  const ffmpeg = getFfmpegPath();
  const ffprobe = getFfprobePath();

  const outAssetsDir = path.resolve(process.cwd(), "public", "assets", slug);
  fs.mkdirSync(outAssetsDir, { recursive: true });
  const finalVoicePath = path.join(outAssetsDir, "voice.mp3");
  const humanVoicePath = path.join(outAssetsDir, "human-voice.mp3");
  const voiceRefPath = path.resolve(process.cwd(), "public", "voice", "voice-ref.mp3");
  const timingsPath = path.resolve(process.cwd(), "src", "videos", slug, "timings.json");

  const pyEngine = probePythonVoiceEngine();

  // Priority 1: Human voice override -> FFmpeg master + faster-whisper alignment (if installed)
  if (fs.existsSync(humanVoicePath) && fs.statSync(humanVoicePath).size > 2048) {
    if (pyEngine.hasFasterWhisper) {
      console.log(`[generate-voice] Mastering human-voice.mp3 + aligning via faster-whisper...`);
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
      runPythonVoiceEngine(
        pyEngine,
        [
          "--script",
          scriptPath,
          "--align-only",
          finalVoicePath,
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

  // Priority 2: Zero-shot XTTS-v2 voice cloning + faster-whisper alignment when voice-ref.mp3 + Python stack exist
  if (fs.existsSync(voiceRefPath) && fs.statSync(voiceRefPath).size > 10240) {
    if (pyEngine.hasTts && pyEngine.hasFasterWhisper) {
      console.log(
        `[generate-voice] Cloning reference voice (${voiceRefPath}) via XTTS-v2 + faster-whisper${force ? " (--force)" : ""}...`,
      );
      runPythonVoiceEngine(
        pyEngine,
        [
          "--script",
          scriptPath,
          "--ref",
          voiceRefPath,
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
    console.log(
      `[generate-voice] Found ${voiceRefPath}, but Python TTS/faster_whisper not installed locally; using lightweight msedge-tts fallback locally (CI will render with XTTS-v2).`,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `voice-${slug}-`));
  let usedFallbackTimings = false;

  try {
    const concatEntries = [];
    const sceneTimings = [];
    const allWordTimings = [];
    let timelineCursorMs = 0;
    const isYoutube = script.platform === "youtube";
    const isSeamlessLoop = Boolean(
      script.seamless_loop || script.production_mode === "loop_shock_15s",
    );
    let prevChapterTitle = "";

    for (let i = 0; i < script.scenes.length; i++) {
      const scene = script.scenes[i];
      const spokenText = String(scene.spokenText || scene.displayText || "").trim();
      if (!spokenText) {
        throw new Error(`Scene ${scene.id} is missing spokenText/displayText`);
      }

      const chapterTitle = String(scene.chapterTitle || "").trim();
      const isMajorChapterStart =
        isYoutube &&
        i > 0 &&
        (Boolean(scene.isChapterStart) || (chapterTitle.length > 0 && chapterTitle !== prevChapterTitle));
      if (chapterTitle) {
        prevChapterTitle = chapterTitle;
      }

      const sceneStartMs = timelineCursorMs;
      let bumperMs = 0;
      if (isMajorChapterStart) {
        bumperMs = CHAPTER_BUMPER_MS;
        const bumperWav = path.join(tmpDir, `${scene.id}-chapter-bumper.wav`);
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

      console.log(
        `[generate-voice] Synthesizing ${scene.id} (${voice}, emotion=${scene.emotion || "default"}, rate=${sceneRate}, pitch=${scenePitch}${bumperMs ? `, bumper=${bumperMs}ms` : ""})...`,
      );

      const isLastScene = i === script.scenes.length - 1;
      const { sceneWav: normWavPath, wordEvents: rawWords } =
        await synthesizeSceneWithBreaks(
          spokenText,
          voice,
          sceneRate,
          scenePitch,
          ffmpeg,
          ffprobe,
          tmpDir,
          scene.id,
          isSeamlessLoop
            ? {
                // Tight zero-gap trim ONLY on Scene 1 start and final scene end; preserve 110ms natural decay on all intermediate boundaries
                leadKeepMs: i === 0 ? 8 : 35,
                finalTailPadMs: isLastScene ? 22 : 110,
              }
            : {
                leadKeepMs: 35,
                finalTailPadMs: isLastScene ? 120 : 110,
              },
        );

      const sceneDurationMs = probeDurationMs(ffprobe, normWavPath);
      const speechStartMs = timelineCursorMs;
      const sceneEndMs = speechStartMs + sceneDurationMs;

      const displaySource = String(scene.displayText || spokenText).trim();
      const { aligned: localWords, usedFallback: sceneUsedFallback } = alignDisplayTextToWordEvents(
        displaySource,
        rawWords,
        sceneDurationMs,
        0,
      );
      if (sceneUsedFallback) {
        usedFallbackTimings = true;
        console.warn(
          `[generate-voice] Using proportional word timing fallback for ${scene.id} (${sceneDurationMs}ms).`,
        );
      }

      const sceneWordTimings = [];
      for (const w of localWords) {
        const clampedLocalStart = Math.max(0, Math.min(sceneDurationMs, w.startMs));
        const clampedLocalEnd = Math.max(
          clampedLocalStart + 40,
          Math.min(sceneDurationMs, w.endMs),
        );
        const globalStartMs = speechStartMs + clampedLocalStart;
        const globalEndMs = speechStartMs + clampedLocalEnd;

        sceneWordTimings.push({
          text: w.word,
          startMs: globalStartMs,
          endMs: globalEndMs,
        });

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

      concatEntries.push(normWavPath);
      timelineCursorMs = sceneEndMs;

      const isLast = i === script.scenes.length - 1;
      const gapMs = isLast
        ? isSeamlessLoop
          ? 0
          : FINAL_AUDIO_TAIL_PAD_MS
        : getSceneGapMs(scene, isLast);
      if (gapMs > 0) {
        const gapWavPath = path.join(tmpDir, `${scene.id}-${isLast ? "tail" : "gap"}.wav`);
        createSilenceWav(gapWavPath, gapMs);
        concatEntries.push(gapWavPath);
        timelineCursorMs += gapMs;
      }

      const sceneStartFrame = i === 0 ? 0 : sceneTimings[sceneTimings.length - 1].endFrame;
      const sceneSlotEndMs = sceneEndMs + gapMs;
      const intermediateBufferMs = isLast ? 0 : 15;
      const computedEndFrame = Math.ceil(((sceneSlotEndMs + intermediateBufferMs) / 1000) * FPS);
      const minDurFrames = Math.ceil(((sceneDurationMs + (isLast ? 0 : Math.min(gapMs, 110))) / 1000) * FPS);
      const sceneEndFrame = Math.max(sceneStartFrame + minDurFrames, computedEndFrame);
      const bumperFrames = bumperMs > 0 ? Math.round((bumperMs / 1000) * FPS) : 0;

      sceneTimings.push({
        sceneId: scene.id,
        startMs: sceneStartMs,
        endMs: sceneSlotEndMs,
        startFrame: sceneStartFrame,
        endFrame: sceneEndFrame,
        durationFrames: Math.max(1, sceneEndFrame - sceneStartFrame),
        wordCount: localWords.length,
        word_timings: sceneWordTimings,
        ...(bumperMs > 0 ? { bumperMs, bumperFrames } : {}),
      });

      // Gentle spacing between Edge TTS requests to avoid transient WebSocket throttling
      if (!isLast) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    const concatListPath = path.join(tmpDir, "concat-list.txt");
    fs.writeFileSync(
      concatListPath,
      concatEntries.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
    );

    const stitchedWavPath = path.join(tmpDir, "stitched.wav");
    execFileSync(
      ffmpeg,
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
        "-c",
        "copy",
        stitchedWavPath,
      ],
      { stdio: "pipe" },
    );

    console.log("[generate-voice] Running FFmpeg studio mastering chain (-14 LUFS)...");
    execFileSync(
      ffmpeg,
      [
        "-y",
        "-i",
        stitchedWavPath,
        "-af",
        buildMasteringChain(),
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

    const audioDurationMs = probeDurationMs(ffprobe, finalVoicePath);
    const audioFrames = Math.ceil((audioDurationMs / 1000) * FPS);
    const totalFrames = audioFrames + LOOP_TAIL_FRAMES;

    if (sceneTimings.length > 0) {
      const lastScene = sceneTimings[sceneTimings.length - 1];
      lastScene.endMs = Math.round((totalFrames / FPS) * 1000);
      lastScene.endFrame = totalFrames;
      lastScene.durationFrames = Math.max(1, totalFrames - lastScene.startFrame);
    }

    const timings = {
      slug,
      voice,
      fps: FPS,
      totalMs: Math.round((totalFrames / FPS) * 1000),
      audioDurationMs,
      loopTailFrames: LOOP_TAIL_FRAMES,
      outroSettleFrames: isSeamlessLoop ? 0 : OUTRO_SETTLE_FRAMES,
      outroFadeFrames: isSeamlessLoop ? 0 : OUTRO_FADE_FRAMES,
      totalFrames,
      usedFallbackTimings,
      ...(isSeamlessLoop ? { seamlessLoop: true } : {}),
      scenes: sceneTimings,
      words: allWordTimings,
    };

    fs.writeFileSync(timingsPath, JSON.stringify(timings, null, 2), "utf8");

    console.log(
      `[generate-voice] Saved ${finalVoicePath} (${audioDurationMs}ms) & ${timingsPath} (${totalFrames} frames @ ${FPS}fps)`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[generate-voice] Fatal error:", err);
  process.exit(1);
});
