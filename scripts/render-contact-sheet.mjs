import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import sharp from "sharp";

const TILE_WIDTH = 540;
const TILE_HEIGHT = 960;
const PAD = 20;
const HEADER_HEIGHT = 48;
const PERCENTAGES = [0.05, 0.2, 0.4, 0.6, 0.8, 0.93];

function getCompositionTotalFrames(slug) {
  const timingsPath = path.resolve(process.cwd(), "src", "videos", slug, "timings.json");
  if (fs.existsSync(timingsPath)) {
    const timings = JSON.parse(fs.readFileSync(timingsPath, "utf8"));
    if (Number.isFinite(timings?.totalFrames) && timings.totalFrames > 0) {
      return timings.totalFrames;
    }
  }

  const scriptPath = path.resolve(process.cwd(), "src", "videos", slug, "script.json");
  if (fs.existsSync(scriptPath)) {
    const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
    if (Number.isFinite(script?.durationInFrames) && script.durationInFrames > 0) {
      return script.durationInFrames;
    }
    const fps = script?.fps || (script?.platform === "youtube" ? 30 : 60);
    const est = (script?.scenes || []).reduce(
      (sum, s) => sum + (s.estimatedDurationSec || 8),
      0,
    );
    if (est > 0) return Math.ceil(est * fps) + Math.round(1.2 * fps);
  }

  return 1500;
}

function runRemotionStill(slug, outPath, frame) {
  const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
  execFileSync(
    cmd,
    [
      "remotion",
      "still",
      slug,
      outPath,
      `--frame=${frame}`,
      "--scale=0.5",
      "--timeout=90000",
      "--overwrite",
    ],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
    },
  );
}

function createLabelSvg(text, width, height) {
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="100%" height="100%" fill="#141414" />
      <rect x="0" y="${height - 2}" width="${width}" height="2" fill="#EAB308" opacity="0.7" />
      <text x="16" y="${Math.round(height * 0.66)}" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#F3EFE6">${text}</text>
    </svg>
  `);
}

async function main() {
  const slug = process.argv[2];
  if (!slug) {
    console.error("Usage: node scripts/render-contact-sheet.mjs <slug>");
    process.exit(1);
  }

  const totalFrames = getCompositionTotalFrames(slug);
  const frames = PERCENTAGES.map((pct) => ({
    pct: Math.round(pct * 100),
    frame: Math.max(0, Math.min(totalFrames - 1, Math.round((totalFrames - 1) * pct))),
  }));

  const outDir = path.resolve(process.cwd(), "out");
  fs.mkdirSync(outDir, { recursive: true });
  const sheetPath = path.join(outDir, `${slug}-contact-sheet.png`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `contact-${slug}-`));
  try {
    const composites = [];
    const cols = 3;
    const rows = 2;
    const cellW = TILE_WIDTH;
    const cellH = TILE_HEIGHT + HEADER_HEIGHT;
    const sheetWidth = cols * cellW + (cols + 1) * PAD;
    const sheetHeight = rows * cellH + (rows + 1) * PAD;

    for (let i = 0; i < frames.length; i++) {
      const { pct, frame } = frames[i];
      const tilePath = path.join(tmpDir, `tile-${i}.png`);
      console.log(
        `[render-contact-sheet] Rendering tile ${i + 1}/6 (${pct}% -> frame ${frame}/${totalFrames})...`,
      );
      runRemotionStill(slug, tilePath, frame);

      const resizedTile = await sharp(tilePath)
        .resize(TILE_WIDTH, TILE_HEIGHT, { fit: "cover" })
        .png()
        .toBuffer();

      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = PAD + col * (cellW + PAD);
      const y = PAD + row * (cellH + PAD);

      const labelBuf = await sharp(
        createLabelSvg(`${slug}  |  ${pct}%  (Frame ${frame})`, TILE_WIDTH, HEADER_HEIGHT),
      )
        .png()
        .toBuffer();

      composites.push({ input: labelBuf, left: x, top: y });
      composites.push({ input: resizedTile, left: x, top: y + HEADER_HEIGHT });
    }

    await sharp({
      create: {
        width: sheetWidth,
        height: sheetHeight,
        channels: 4,
        background: { r: 10, g: 10, b: 10, alpha: 1 },
      },
    })
      .composite(composites)
      .png()
      .toFile(sheetPath);

    console.log(`[render-contact-sheet] Saved 3x2 inspection grid to ${sheetPath}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[render-contact-sheet] Fatal error:", err);
  process.exit(1);
});
