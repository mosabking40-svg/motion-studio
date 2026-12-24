import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

import { buildVideoFilterChain, isCinemaLutEnabled } from "./apply-cinema-lut.mjs";

function resolveBinary(envKey, fallbackStatic, systemCmd) {
  const fromEnv = process.env[envKey];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  if (fallbackStatic && fs.existsSync(fallbackStatic)) return fallbackStatic;
  return systemCmd;
}

function probeDurationSec(ffprobeBin, inputPath) {
  const out = execFileSync(
    ffprobeBin,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ],
    { encoding: "utf8" },
  ).trim();
  const sec = Number.parseFloat(out);
  if (!Number.isFinite(sec) || sec <= 0) {
    throw new Error(`Invalid probed duration for ${inputPath}: ${out}`);
  }
  return sec;
}

function probeVideoBitrateKbps(ffprobeBin, inputPath) {
  try {
    const out = execFileSync(
      ffprobeBin,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=bit_rate",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        inputPath,
      ],
      { encoding: "utf8" },
    ).trim();
    const bps = Number.parseInt(out, 10);
    return Number.isFinite(bps) && bps > 0 ? Math.round(bps / 1000) : null;
  } catch {
    return null;
  }
}

function runFfmpeg(ffmpegBin, args) {
  const res = spawnSync(ffmpegBin, args, { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`FFmpeg exited with status ${res.status}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const inputPath = args[0];
  const outputPath = args[1];
  if (!inputPath || !outputPath) {
    console.error("Usage: node scripts/encode-final-mp4.mjs <input.mp4> <output.mp4>");
    process.exit(1);
  }

  const absIn = path.resolve(process.cwd(), inputPath);
  const absOut = path.resolve(process.cwd(), outputPath);
  if (!fs.existsSync(absIn)) {
    throw new Error(`Input video not found: ${absIn}`);
  }

  const ffmpegBin = resolveBinary("FFMPEG_BIN", ffmpegStatic, "ffmpeg");
  const ffprobeBin = resolveBinary("FFPROBE_BIN", ffprobeStatic?.path, "ffprobe");

  const durationSec = probeDurationSec(ffprobeBin, absIn);
  const audioKbps = durationSec <= 90 ? 192 : 160;
  const targetVideoKbps = Math.max(
    450,
    Math.min(10000, Math.floor((85 * 8 * 1000) / durationSec) - audioKbps),
  );

  // Unified Cinema LUT (eq + charcoal-gold colorbalance + subtle anti-banding film grain)
  const lutEnabled = isCinemaLutEnabled();
  const buildArgsForTier = (tier) => [
    "-vf",
    buildVideoFilterChain({ enableLut: lutEnabled, tier }),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
  ];
  let commonVideoArgs = buildArgsForTier("full");

  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const tmpOut = `${absOut}.encoding.mp4`;

  console.log(
    `[encode-final-mp4] duration=${durationSec.toFixed(2)}s | audio=${audioKbps}k | targetVideoCap=${targetVideoKbps}k | mode=${durationSec > 120 ? "2-pass VBR" : "CRF 18 capped"}`,
  );

  if (durationSec <= 120) {
    const tiers = lutEnabled ? ["full", "fallback", "minimal"] : ["minimal"];
    let encoded = false;
    let lastErr = null;
    for (const tier of tiers) {
      try {
        commonVideoArgs = buildArgsForTier(tier);
        runFfmpeg(ffmpegBin, [
          "-y",
          "-hide_banner",
          "-loglevel",
          "warning",
          "-i",
          absIn,
          ...commonVideoArgs,
          "-crf",
          "18",
          "-maxrate",
          `${targetVideoKbps}k`,
          "-bufsize",
          `${targetVideoKbps * 2}k`,
          "-c:a",
          "aac",
          "-b:a",
          `${audioKbps}k`,
          "-movflags",
          "+faststart",
          tmpOut,
        ]);
        encoded = true;
        break;
      } catch (err) {
        lastErr = err;
        console.warn(`[encode-final-mp4] Cinema LUT tier='${tier}' failed; retrying safer filter...`);
      }
    }
    if (!encoded) throw lastErr || new Error("FFmpeg encoding failed across all LUT tiers");
  } else {
    const passLogPrefix = path.join(os.tmpdir(), `athar-x264-pass-${process.pid}`);
    const nullSink = process.platform === "win32" ? "NUL" : "/dev/null";
    try {
      runFfmpeg(ffmpegBin, [
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-i",
        absIn,
        ...commonVideoArgs,
        "-b:v",
        `${targetVideoKbps}k`,
        "-maxrate",
        `${Math.min(10000, Math.round(targetVideoKbps * 1.25))}k`,
        "-bufsize",
        `${targetVideoKbps * 2}k`,
        "-pass",
        "1",
        "-passlogfile",
        passLogPrefix,
        "-an",
        "-f",
        "null",
        nullSink,
      ]);

      runFfmpeg(ffmpegBin, [
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-i",
        absIn,
        ...commonVideoArgs,
        "-b:v",
        `${targetVideoKbps}k`,
        "-maxrate",
        `${Math.min(10000, Math.round(targetVideoKbps * 1.25))}k`,
        "-bufsize",
        `${targetVideoKbps * 2}k`,
        "-pass",
        "2",
        "-passlogfile",
        passLogPrefix,
        "-c:a",
        "aac",
        "-b:a",
        `${audioKbps}k`,
        "-movflags",
        "+faststart",
        tmpOut,
      ]);
    } finally {
      for (const suffix of ["-0.log", "-0.log.mbtree"]) {
        const f = `${passLogPrefix}${suffix}`;
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  }

  fs.renameSync(tmpOut, absOut);
  const sizeMb = fs.statSync(absOut).size / (1024 * 1024);
  const actualVideoKbps = probeVideoBitrateKbps(ffprobeBin, absOut);
  console.log(
    `[encode-final-mp4] Final MP4: ${absOut} | size=${sizeMb.toFixed(2)} MB | videoBitrate=${actualVideoKbps ?? targetVideoKbps} kbps | audioBitrate=${audioKbps} kbps`,
  );
  if (sizeMb >= 100) {
    throw new Error(`Encoded MP4 exceeded 100 MB hard ceiling (${sizeMb.toFixed(2)} MB)`);
  }
}

main();
