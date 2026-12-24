/**
 * Athar Studio Unified Cinema LUT Color-Grade Helper (single-pass FFmpeg).
 *
 * Unifies Pixabay HD B-roll, Cloudflare Flux cutouts, and archival collage graphics into
 * one cohesive charcoal-and-warm-gold documentary film look with fine anti-banding grain.
 *
 * Safely toggleable via `ENABLE_CINEMA_LUT=false` and fault-tolerant: if FFmpeg lacks
 * an optional filter (e.g. `colorbalance`), gracefully falls back to simpler `eq+noise`.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";

export const ATHAR_CINEMA_LUT_FILTER =
  "eq=contrast=1.06:brightness=-0.015:saturation=0.88,colorbalance=rs=0.025:gs=0.005:bs=-0.03:rm=0.02:gm=0.01:bm=-0.018:rh=0.035:gh=0.02:bh=-0.025,noise=alls=2:allf=t+u";

export const ATHAR_CINEMA_LUT_FALLBACK_FILTER =
  "eq=contrast=1.05:saturation=0.90,noise=alls=2:allf=t";

export const ATHAR_CINEMA_LUT_MINIMAL_FILTER = "noise=alls=2:allf=t";

export function isCinemaLutEnabled(env = process.env) {
  const raw = String(env?.ENABLE_CINEMA_LUT ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
}

export function buildVideoFilterChain({
  scaleFilter = "",
  enableLut = isCinemaLutEnabled(),
  tier = "full",
} = {}) {
  const parts = [];
  if (scaleFilter && scaleFilter.trim()) parts.push(scaleFilter.trim());
  if (!enableLut || tier === "minimal") {
    parts.push(ATHAR_CINEMA_LUT_MINIMAL_FILTER);
  } else if (tier === "fallback") {
    parts.push(ATHAR_CINEMA_LUT_FALLBACK_FILTER);
  } else {
    parts.push(ATHAR_CINEMA_LUT_FILTER);
  }
  return parts.join(",");
}

export function resolveFfmpegBin() {
  const fromEnv = process.env.FFMPEG_BIN;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) return ffmpegStatic;
  return "ffmpeg";
}

/**
 * CLI mode for `youtube_master` 2K Lanczos upscale + unified Cinema LUT single pass:
 * `node scripts/apply-cinema-lut.mjs <in.mp4> <out.mp4> [--scale-2k]`
 */
if (process.argv[1] && path.resolve(process.argv[1]).endsWith("apply-cinema-lut.mjs")) {
  const args = process.argv.slice(2);
  const inputPath = args[0];
  const outputPath = args[1];
  const scale2k = args.includes("--scale-2k");
  if (!inputPath || !outputPath) {
    console.error("Usage: node scripts/apply-cinema-lut.mjs <input.mp4> <output.mp4> [--scale-2k]");
    process.exit(1);
  }

  const ffmpegBin = resolveFfmpegBin();
  const scaleFilter = scale2k ? "scale=2560:1440:flags=lanczos" : "";
  const tiers = isCinemaLutEnabled() ? ["full", "fallback", "minimal"] : ["minimal"];
  let succeeded = false;

  for (const tier of tiers) {
    const vf = buildVideoFilterChain({ scaleFilter, tier });
    console.log(`[cinema-lut] Encoding tier=${tier} vf="${vf}"`);
    const res = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-i",
        path.resolve(process.cwd(), inputPath),
        "-vf",
        vf,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "17",
        "-profile:v",
        "high",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        path.resolve(process.cwd(), outputPath),
      ],
      { stdio: "inherit" },
    );
    if (res.status === 0) {
      succeeded = true;
      break;
    }
    console.warn(`[cinema-lut] Tier '${tier}' exited ${res.status}; trying safer fallback...`);
  }

  if (!succeeded) {
    throw new Error("All FFmpeg Cinema LUT encoding tiers failed.");
  }
}
