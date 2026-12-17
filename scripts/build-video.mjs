import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const REQUIRED_SFX = [
  "paper-tear.mp3",
  "page-flip.mp3",
  "whip-pan.mp3",
  "pen-scratch.mp3",
  "clock-tick.mp3",
  "heartbeat.mp3",
  "bass-boom.mp3",
  "riser.mp3",
  "camera-click.mp3",
  "chime-gold.mp3",
  "whoosh-soft.mp3",
  "ambient-drone.mp3",
  "athar_stamp.wav",
  "bass_impact.wav",
  "brush_slash.wav",
  "whip_whoosh.wav",
  "light_flare.wav",
  "paper_rip.wav",
  "punch_thud.wav",
  "ink_scratch.wav",
  "highlighter_sweep.wav",
  "stat_tick.wav",
  "dossier_flip.wav",
  "chime_revelation.wav",
  "riser_tension.wav",
  "dark_ambient_bed.wav",
];

function runNodeScript(scriptRelPath, args = []) {
  execFileSync(process.execPath, [path.resolve(process.cwd(), scriptRelPath), ...args], {
    stdio: "inherit",
  });
}

function runNpx(args) {
  const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
  execFileSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

function ensureSfxReady() {
  const sfxDir = path.resolve(process.cwd(), "public", "sfx");
  const missing = REQUIRED_SFX.some((file) => {
    const p = path.join(sfxDir, file);
    return !fs.existsSync(p) || fs.statSync(p).size === 0;
  });
  if (missing) {
    console.log("[build-video] Missing SFX files detected, running setup-sfx.mjs...");
    runNodeScript("scripts/setup-sfx.mjs");
  }
}

function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--"));
  const isFinal = args.includes("--final");
  const forceAssets = args.includes("--force-assets");

  if (!slug) {
    console.error(
      "Usage: node scripts/build-video.mjs <slug> [--final] [--force-assets]",
    );
    process.exit(1);
  }

  ensureSfxReady();

  console.log(`\n=== [1/3] Voiceover & Word Timings (${slug}) ===`);
  runNodeScript("scripts/generate-voice.mjs", [slug]);

  console.log(`\n=== [2/3] AI Visuals & Vintage Print Cutouts (${slug}) ===`);
  runNodeScript(
    "scripts/generate-assets.mjs",
    forceAssets ? [slug, "--force"] : [slug],
  );

  if (!isFinal) {
    console.log(`\n=== [3/3] Rendering Contact Sheet Preview (${slug}) ===`);
    runNodeScript("scripts/render-contact-sheet.mjs", [slug]);
    console.log(
      `\n[build-video] Preview ready at out/${slug}-contact-sheet.png. Re-run with --final after Vision review.`,
    );
    return;
  }

  console.log(`\n=== [3/4] Rendering Final MP4 + Cover Poster (${slug}) ===`);
  fs.mkdirSync(path.resolve(process.cwd(), "out"), { recursive: true });
  runNpx([
    "remotion",
    "render",
    slug,
    `out/${slug}-raw.mp4`,
    "--image-format=png",
    "--codec=h264",
    "--crf=16",
    "--pixel-format=yuv420p",
    "--overwrite",
  ]);
  runNodeScript("scripts/encode-final-mp4.mjs", [
    `out/${slug}-raw.mp4`,
    `out/${slug}.mp4`,
  ]);
  fs.rmSync(path.resolve(process.cwd(), `out/${slug}-raw.mp4`), { force: true });
  runNpx([
    "remotion",
    "still",
    `${slug}-cover`,
    `out/${slug}-cover.png`,
    "--overwrite",
  ]);

  console.log(`\n=== [4/4] Running Gatekeeper Verification (${slug}) ===`);
  runNodeScript("scripts/verify-output.mjs", [slug]);
}

main();
