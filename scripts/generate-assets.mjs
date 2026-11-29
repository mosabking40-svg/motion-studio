import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import sharp from "sharp";

const MIN_VALID_BYTES = 10 * 1024;
const USER_AGENT = "MotionStudioEditorialBot/1.0 (https://github.com/motion-studio)";

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function validateImageBuffer(buf, contentType = "") {
  if (!buf || buf.length <= MIN_VALID_BYTES) {
    throw new Error(`Image too small (${buf ? buf.length : 0} bytes)`);
  }
  if (contentType && !contentType.toLowerCase().startsWith("image/")) {
    throw new Error(`Unexpected MIME type: ${contentType}`);
  }
  const meta = await sharp(buf).metadata();
  if (!meta.width || !meta.height) {
    throw new Error("Sharp could not decode image dimensions");
  }
  return meta;
}

let lastPollinationsCallAt = 0;

async function fetchFluxImage(prompt, isCutout, seedOffset = 0) {
  const cleanSubject = isCutout
    ? prompt
        .replace(/\b(classical|vintage|19th century|surreal|museum)\b/gi, "")
        .replace(/\b(etching|engraving|illustration|print|drawing|sketch)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    : prompt;

  // For cutouts, ask Flux for a full-frame solid museum studio object on a plain light cream background
  // so ONNX keeps 100% of dark gears, brass, and sculpted subjects intact before vintage print grading.
  const styledPrompt = isCutout
    ? `wide studio photograph showing the entire ${cleanSubject} completely inside frame with generous empty cream margin on all four sides, solid physical museum object, single isolated central object only, no floating extra objects, plain solid cream background, no text`
    : `${prompt}, vintage 19th century editorial collage background texture, high contrast charcoal ink and parchment, no text`;

  const seed = 101 + seedOffset;
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(styledPrompt)}?model=flux&width=1024&height=1024&nologo=true&enhance=false&seed=${seed}`;

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      // Respect Pollinations free-tier 45s per-IP cadence proactively between requests
      const elapsed = Date.now() - lastPollinationsCallAt;
      if (lastPollinationsCallAt > 0 && elapsed < 46000) {
        const waitMs = 46500 - elapsed;
        console.log(
          `[generate-assets] Waiting ${Math.ceil(waitMs / 1000)}s for Pollinations Flux rate window...`,
        );
        await new Promise((r) => setTimeout(r, waitMs));
      }
      lastPollinationsCallAt = Date.now();

      const res = await fetchWithTimeout(
        url,
        { headers: { "User-Agent": USER_AGENT } },
        55000,
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        const retryMatch = /retry after\s+(\d+(?:\.\d+)?)s/i.exec(errBody);
        if ((res.status === 402 || res.status === 429 || res.status === 503) && attempt < 4) {
          const waitSec = retryMatch ? Math.min(65, Math.ceil(Number(retryMatch[1])) + 2) : 46;
          console.warn(
            `[generate-assets] Pollinations Flux HTTP ${res.status} (attempt ${attempt}/4); waiting ${waitSec}s...`,
          );
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          continue;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const ctype = res.headers.get("content-type") || "";
      const rawBuf = Buffer.from(await res.arrayBuffer());
      const meta = await validateImageBuffer(rawBuf, ctype);
      // Crop bottom 9% strip so any bottom-right Pollinations watermark badge is cleanly removed
      const croppedHeight = Math.max(256, Math.floor(meta.height * 0.91));
      const cleanBuf = await sharp(rawBuf)
        .extract({ left: 0, top: 0, width: meta.width, height: croppedHeight })
        .png()
        .toBuffer();
      return { buffer: cleanBuf, source: "pollinations-flux" };
    } catch (err) {
      lastErr = err;
      console.warn(
        `[generate-assets] Pollinations Flux attempt ${attempt}/4 failed: ${err.message}`,
      );
      if (attempt < 4) {
        await new Promise((r) => setTimeout(r, 3000 * attempt));
      }
    }
  }
  throw lastErr || new Error("Pollinations Flux failed");
}

function buildWikimediaSearchTerms(prompt) {
  const stopWords = new Set([
    "surreal",
    "editorial",
    "collage",
    "print",
    "style",
    "background",
    "isolated",
    "white",
    "black",
    "gold",
    "golden",
    "crimson",
    "high",
    "contrast",
    "dramatic",
    "lighting",
    "illustration",
    "artwork",
    "minimalist",
    "dark",
    "flowing",
    "exposed",
    "museum",
    "resting",
    "casting",
    "small",
    "ancient",
    "classical",
    "19th",
    "century",
    "with",
    "and",
    "the",
    "on",
    "in",
    "of",
    "a",
    "an",
  ]);
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
  if (words.length === 0) return ["classical marble statue"];
  const core = words.filter((w) => !["vintage", "engraving", "etching", "antique"].includes(w));
  const subject = (core.length > 0 ? core : words).slice(0, 3).join(" ");
  return [`${subject} engraving`, `${subject} antique`, subject];
}

const WIKIMEDIA_TITLE_BLOCKLIST =
  /\b(car|minivan|kia|sedona|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|document|letter|map|logo|flag|chart|diagram|certificate)\b/i;

async function fetchWikimediaFallback(prompt) {
  const queries = buildWikimediaSearchTerms(prompt);
  for (const query of queries) {
    const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json`;

    const res = await fetchWithTimeout(
      apiUrl,
      { headers: { "User-Agent": USER_AGENT } },
      20000,
    );
    if (!res.ok) {
      continue;
    }
    const json = await res.json();
    const pages = Object.values(json?.query?.pages || {});

    for (const page of pages) {
      if (WIKIMEDIA_TITLE_BLOCKLIST.test(page?.title || "")) continue;
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      const mime = (info.mime || "").toLowerCase();
      if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) continue;
      const imgUrl = info.thumburl || info.url;
      if (!imgUrl) continue;

      try {
        const imgRes = await fetchWithTimeout(
          imgUrl,
          { headers: { "User-Agent": USER_AGENT } },
          20000,
        );
        if (!imgRes.ok) continue;
        const ctype = imgRes.headers.get("content-type") || mime;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        await validateImageBuffer(buf, ctype);
        return { buffer: buf, source: "wikimedia-commons" };
      } catch {
        // Try next Wikimedia hit
      }
    }
  }
  throw new Error(`No usable Wikimedia Commons images found for "${queries.join(" | ")}"`);
}

function generateProceduralEngravingSvg(prompt, motifHint, isCutout) {
  const hint = `${motifHint || ""} ${prompt || ""}`.toLowerCase();

  let motifSvg = "";
  if (hint.includes("hourglass") || hint.includes("sandglass")) {
    motifSvg = `
      <rect x="270" y="130" width="484" height="36" rx="8" fill="#D5CFC3" stroke="#111" stroke-width="10" />
      <rect x="270" y="858" width="484" height="36" rx="8" fill="#D5CFC3" stroke="#111" stroke-width="10" />
      <line x1="312" y1="166" x2="312" y2="858" stroke="#EAE4D7" stroke-width="18" />
      <line x1="712" y1="166" x2="712" y2="858" stroke="#EAE4D7" stroke-width="18" />
      <path d="M350 166 C350 385 486 455 512 512 C538 455 674 385 674 166 Z" fill="#EFEAE0" stroke="#141414" stroke-width="12" />
      <path d="M350 858 C350 639 486 569 512 512 C538 569 674 639 674 858 Z" fill="#EFEAE0" stroke="#141414" stroke-width="12" />
      <path d="M390 270 Q512 315 634 270 Q580 435 512 492 Q444 435 390 270 Z" fill="#C9A84C" />
      <path d="M380 842 Q512 670 644 842 Z" fill="#C9A84C" />
      <line x1="512" y1="512" x2="512" y2="755" stroke="#C9A84C" stroke-width="8" stroke-dasharray="10 8" />
    `;
  } else if (hint.includes("compass") || hint.includes("direction") || hint.includes("north")) {
    motifSvg = `
      <circle cx="512" cy="512" r="340" fill="#181818" stroke="#EAE4D7" stroke-width="14" />
      <circle cx="512" cy="512" r="295" fill="none" stroke="#EAE4D7" stroke-width="4" stroke-dasharray="16 10" />
      <circle cx="512" cy="512" r="230" fill="none" stroke="#9D9689" stroke-width="3" />
      <polygon points="512,130 564,512 512,894 460,512" fill="#EAE4D7" stroke="#0A0A0A" stroke-width="6" />
      <polygon points="130,512 512,564 894,512 512,460" fill="#B6AFA2" stroke="#0A0A0A" stroke-width="6" />
      <circle cx="512" cy="512" r="46" fill="#0A0A0A" stroke="#EAE4D7" stroke-width="8" />
    `;
  } else if (hint.includes("watch") || hint.includes("clock") || hint.includes("hourglass") || hint.includes("time")) {
    motifSvg = `
      <circle cx="512" cy="175" r="56" fill="none" stroke="#EAE4D7" stroke-width="16" />
      <rect x="478" y="210" width="68" height="60" fill="#D4CEC2" stroke="#0A0A0A" stroke-width="6" />
      <circle cx="512" cy="560" r="310" fill="#161616" stroke="#EAE4D7" stroke-width="18" />
      <circle cx="512" cy="560" r="260" fill="#EFEAE0" stroke="#0A0A0A" stroke-width="8" />
      <circle cx="512" cy="560" r="228" fill="none" stroke="#222" stroke-width="3" stroke-dasharray="6 18" />
      <line x1="512" y1="560" x2="512" y2="355" stroke="#111111" stroke-width="14" stroke-linecap="round" />
      <line x1="512" y1="560" x2="668" y2="632" stroke="#111111" stroke-width="10" stroke-linecap="round" />
      <circle cx="512" cy="560" r="22" fill="#111111" />
    `;
  } else if (hint.includes("ship") || hint.includes("sail") || hint.includes("sea") || hint.includes("wave")) {
    motifSvg = `
      <path d="M160 720 Q512 815 864 720 L795 815 Q512 885 229 815 Z" fill="#D5CFC3" stroke="#111" stroke-width="10" />
      <path d="M492 710 L492 170 L775 565 Z" fill="#F2EDE3" stroke="#111" stroke-width="10" />
      <path d="M452 710 L452 260 L220 595 Z" fill="#BDB6A8" stroke="#111" stroke-width="10" />
      <line x1="485" y1="130" x2="485" y2="730" stroke="#EAE4D7" stroke-width="12" />
      <path d="M120 845 Q310 815 512 845 T904 845" fill="none" stroke="#EAE4D7" stroke-width="8" />
    `;
  } else if (hint.includes("scale") || hint.includes("balance") || hint.includes("justice")) {
    motifSvg = `
      <rect x="352" y="830" width="320" height="44" rx="8" fill="#D5CFC3" stroke="#111" stroke-width="8" />
      <line x1="512" y1="190" x2="512" y2="830" stroke="#EAE4D7" stroke-width="20" />
      <line x1="210" y1="295" x2="814" y2="235" stroke="#EAE4D7" stroke-width="16" stroke-linecap="round" />
      <path d="M210 295 L135 555 L285 555 Z" fill="none" stroke="#EAE4D7" stroke-width="7" />
      <path d="M125 555 Q210 640 295 555 Z" fill="#D5CFC3" stroke="#111" stroke-width="8" />
      <path d="M814 235 L739 495 L889 495 Z" fill="none" stroke="#EAE4D7" stroke-width="7" />
      <path d="M729 495 Q814 580 899 495 Z" fill="#BDB6A8" stroke="#111" stroke-width="8" />
    `;
  } else {
    // Classical philosophical bust engraving with hatch shading
    motifSvg = `
      <defs>
        <pattern id="hatch" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <line x1="0" y1="0" x2="0" y2="14" stroke="#222222" stroke-width="3" />
        </pattern>
      </defs>
      <path d="M512 128 C375 128 295 235 295 385 C295 495 340 582 392 642 C315 698 228 778 190 912 L834 912 C796 778 709 698 632 642 C684 582 729 495 729 385 C729 235 649 128 512 128 Z"
        fill="#E9E3D7" stroke="#141414" stroke-width="14" />
      <path d="M512 140 C635 140 715 242 715 385 C715 545 612 670 512 695 Z" fill="url(#hatch)" opacity="0.35" />
      <path d="M412 365 Q455 335 495 365" fill="none" stroke="#141414" stroke-width="10" stroke-linecap="round" />
      <path d="M529 365 Q569 335 612 365" fill="none" stroke="#141414" stroke-width="10" stroke-linecap="round" />
      <path d="M512 355 L500 495 L532 505" fill="none" stroke="#141414" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M442 562 Q512 595 582 562" fill="none" stroke="#141414" stroke-width="10" stroke-linecap="round" />
      <path d="M372 675 Q512 765 652 675" fill="none" stroke="#141414" stroke-width="10" />
    `;
  }

  const bgRect = isCutout
    ? ""
    : `<rect width="1024" height="1024" fill="#141414" />
       <g opacity="0.22">
         ${Array.from({ length: 24 }, (_, i) => `<line x1="0" y1="${i * 44}" x2="1024" y2="${i * 44}" stroke="#EAE4D7" stroke-width="1.5" />`).join("")}
       </g>`;

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      ${bgRect}
      ${motifSvg}
    </svg>
  `;
}

async function createPaperMaskFallback(rawBuffer) {
  const resized = await sharp(rawBuffer)
    .resize(1024, 1024, { fit: "cover" })
    .ensureAlpha()
    .png()
    .toBuffer();

  // Organic torn-paper polygon mask for resilient fallback
  const maskSvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      <polygon
        points="115,90 280,68 470,84 690,62 905,94 942,275 918,510 946,740 902,928 710,956 490,926 285,952 96,920 74,715 96,490 72,265"
        fill="white"
      />
    </svg>
  `;
  const maskPng = await sharp(Buffer.from(maskSvg)).png().toBuffer();

  return sharp(resized)
    .composite([{ input: maskPng, blend: "dest-in" }])
    .png()
    .toBuffer();
}

async function isAlphaUsable(pngBuffer) {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let opaquePixels = 0;
  const totalPixels = info.width * info.height;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 30) opaquePixels++;
  }
  const ratio = opaquePixels / Math.max(1, totalPixels);
  // Valid subject isolation typically occupies between 3% and 95% of frame
  return ratio >= 0.03 && ratio <= 0.96;
}

async function isolateCutoutWithFallback(rawBuffer) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bg-cutout-"));
  const inPng = path.join(tmpDir, "in.png");
  const outPng = path.join(tmpDir, "out.png");

  try {
    await sharp(rawBuffer)
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .png()
      .toFile(inPng);

    const workerScript = path.resolve(process.cwd(), "scripts", "bg-remove-worker.mjs");
    execFileSync(process.execPath, [workerScript, inPng, outPng], {
      stdio: "pipe",
      timeout: 60000,
    });

    if (fs.existsSync(outPng)) {
      const outBuffer = fs.readFileSync(outPng);
      if (await isAlphaUsable(outBuffer)) {
        return { buffer: outBuffer, method: "imgly-onnx" };
      }
    }
    console.warn("[generate-assets] ONNX alpha mask was degenerate; using sharp torn-paper mask fallback.");
  } catch (err) {
    console.warn(`[generate-assets] @imgly/background-removal-node fallback triggered: ${err.message}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const fallbackBuffer = await createPaperMaskFallback(rawBuffer);
  return { buffer: fallbackBuffer, method: "sharp-torn-mask" };
}

function createGrainOverlaySvg(width, height) {
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <filter id="printGrain">
        <feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="17" stitchTiles="stitch" />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" fill="#808080" />
      <rect width="100%" height="100%" filter="url(#printGrain)" opacity="0.22" />
    </svg>
  `);
}

/**
 * Removes tiny stray disconnected alpha specks (< 6% of main subject area)
 * so cutout bounds never expand around floating dust or micro-artifacts.
 */
function pruneTinyAlphaIslands(alphaBuf, width, height) {
  const visited = new Uint8Array(width * height);
  const components = [];
  const queue = new Int32Array(width * height);

  for (let idx = 0; idx < width * height; idx++) {
    if (visited[idx] || alphaBuf[idx] <= 128) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;
    const pixels = [];

    while (head < tail) {
      const curr = queue[head++];
      pixels.push(curr);
      const x = curr % width;
      const y = (curr - x) / width;

      if (x > 0 && !visited[curr - 1] && alphaBuf[curr - 1] > 128) {
        visited[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (x + 1 < width && !visited[curr + 1] && alphaBuf[curr + 1] > 128) {
        visited[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (y > 0 && !visited[curr - width] && alphaBuf[curr - width] > 128) {
        visited[curr - width] = 1;
        queue[tail++] = curr - width;
      }
      if (y + 1 < height && !visited[curr + width] && alphaBuf[curr + width] > 128) {
        visited[curr + width] = 1;
        queue[tail++] = curr + width;
      }
    }
    components.push(pixels);
  }

  if (components.length <= 1) return alphaBuf;

  let maxCount = 0;
  for (const c of components) {
    if (c.length > maxCount) maxCount = c.length;
  }
  const keepThreshold = Math.max(64, Math.floor(maxCount * 0.12));
  const out = Buffer.from(alphaBuf);
  for (const c of components) {
    if (c.length < keepThreshold) {
      for (const p of c) out[p] = 0;
    }
  }
  return out;
}

/**
 * Flood-fills background pixels reachable from the image outer edges and seals only small
 * enclosed interior holes (<= 4% of image area, e.g. eyes or dials) without filling wide windows.
 */
function fillInteriorAlphaHoles(alphaBuf, width, height) {
  const bgReachable = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const trySeed = (idx) => {
    if (!bgReachable[idx] && alphaBuf[idx] <= 128) {
      bgReachable[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++];
    const x = curr % width;
    const y = (curr - x) / width;

    if (x > 0) trySeed(curr - 1);
    if (x + 1 < width) trySeed(curr + 1);
    if (y > 0) trySeed(curr - width);
    if (y + 1 < height) trySeed(curr + width);
  }

  const maxHolePixels = Math.floor(width * height * 0.04);
  const visitedHole = new Uint8Array(width * height);
  const holeQueue = new Int32Array(width * height);
  const out = Buffer.from(alphaBuf);

  for (let idx = 0; idx < width * height; idx++) {
    if (bgReachable[idx] || visitedHole[idx] || alphaBuf[idx] > 128) continue;
    let hHead = 0;
    let hTail = 0;
    holeQueue[hTail++] = idx;
    visitedHole[idx] = 1;
    const pixels = [];
    while (hHead < hTail) {
      const curr = holeQueue[hHead++];
      pixels.push(curr);
      const x = curr % width;
      const y = (curr - x) / width;
      if (x > 0 && !bgReachable[curr - 1] && !visitedHole[curr - 1] && alphaBuf[curr - 1] <= 128) {
        visitedHole[curr - 1] = 1;
        holeQueue[hTail++] = curr - 1;
      }
      if (x + 1 < width && !bgReachable[curr + 1] && !visitedHole[curr + 1] && alphaBuf[curr + 1] <= 128) {
        visitedHole[curr + 1] = 1;
        holeQueue[hTail++] = curr + 1;
      }
      if (y > 0 && !bgReachable[curr - width] && !visitedHole[curr - width] && alphaBuf[curr - width] <= 128) {
        visitedHole[curr - width] = 1;
        holeQueue[hTail++] = curr - width;
      }
      if (y + 1 < height && !bgReachable[curr + width] && !visitedHole[curr + width] && alphaBuf[curr + width] <= 128) {
        visitedHole[curr + width] = 1;
        holeQueue[hTail++] = curr + width;
      }
    }
    if (pixels.length <= maxHolePixels) {
      for (const p of pixels) out[p] = 255;
    }
  }
  return out;
}

function findAlphaBounds(alphaBuf, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (alphaBuf[rowOff + x] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    left: minX,
    top: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

async function applyVintagePrintAndCutoutBorder(buffer, isCutout, tint = "parchment") {
  const base = sharp(buffer).resize(1024, 1024, {
    fit: isCutout ? "contain" : "cover",
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  });

  const basePng = await base.ensureAlpha().png().toBuffer();
  const meta = await sharp(basePng).metadata();
  const width = meta.width || 1024;
  const height = meta.height || 1024;

  // High-contrast editorial print grading (B&W + subtle warm paper tint)
  const tintMap = {
    parchment: { r: 243, g: 239, b: 230 },
    gold: { r: 245, g: 220, b: 145 },
    crimson: { r: 235, g: 165, b: 165 },
    obsidian: { r: 215, g: 215, b: 215 },
    monochrome: { r: 238, g: 238, b: 238 },
  };
  const tintColor = tintMap[tint] || tintMap.parchment;

  const grainBuf = await sharp(createGrainOverlaySvg(width, height))
    .removeAlpha()
    .png()
    .toBuffer();

  // Grade RGB channels cleanly (keeping alpha decoupled so grain never pollutes transparent pixels)
  const gradedRgb = await sharp(basePng)
    .flatten({ background: { r: 243, g: 239, b: 230 } })
    .grayscale()
    .linear(1.12, -14)
    .tint(tintColor)
    .composite([{ input: grainBuf, blend: "overlay" }])
    .removeAlpha()
    .toBuffer();

  if (!isCutout) {
    return sharp(gradedRgb).png().toBuffer();
  }

  // Clean subject alpha: remove faint outer haze (< 65), seal 1-2px rim gaps, then seal interior holes
  const { data: thresholdedRaw, info: threshInfo } = await sharp(basePng)
    .extractChannel(3)
    .threshold(65)
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (threshInfo.channels !== 1) {
    throw new Error(`Expected 1-channel threshold alpha, got ${threshInfo.channels}`);
  }
  const prunedAlphaRaw = pruneTinyAlphaIslands(thresholdedRaw, width, height);
  const prunedPng = await sharp(prunedAlphaRaw, {
    raw: { width, height, channels: 1 },
  })
    .png()
    .toBuffer();
  const { data: bridgedRaw } = await sharp(prunedPng)
    .blur(2.5)
    .threshold(64)
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sealedAlphaRaw = fillInteriorAlphaHoles(bridgedRaw, width, height);

  const cleanSubjectAlpha = await sharp(sealedAlphaRaw, {
    raw: { width, height, channels: 1 },
  })
    .png()
    .toBuffer();

  const { data: dilatedBorderRaw, info: dilatedInfo } = await sharp(cleanSubjectAlpha)
    .blur(4)
    .threshold(55)
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (dilatedInfo.channels !== 1) {
    throw new Error(`Expected 1-channel dilated alpha, got ${dilatedInfo.channels}`);
  }

  const dilatedBorderAlpha = await sharp(dilatedBorderRaw, {
    raw: { width, height, channels: 1 },
  })
    .blur(0.6)
    .png()
    .toBuffer();

  const gradedSubject = await sharp(gradedRgb)
    .joinChannel(cleanSubjectAlpha)
    .png()
    .toBuffer();

  const mattePaperTrimRgb = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 196, g: 186, b: 164 },
    },
  })
    .joinChannel(dilatedBorderAlpha)
    .png()
    .toBuffer();

  // Composite graded cutout cleanly on top of subtle vintage matte paper trim
  const composited = await sharp(mattePaperTrimRgb)
    .composite([{ input: gradedSubject, blend: "over" }])
    .png()
    .toBuffer();

  // Trim transparent margins tightly around the cutout+halo and normalize max axis to 1024px
  // so <PaperCutout /> wrapper & proportionally sized RoughJS annotations hug actual subject bounds.
  const bounds = findAlphaBounds(dilatedBorderRaw, width, height);
  if (!bounds) return composited;

  const pad = 6;
  const extractLeft = Math.max(0, bounds.left - pad);
  const extractTop = Math.max(0, bounds.top - pad);
  const extractRight = Math.min(width, bounds.left + bounds.width + pad);
  const extractBottom = Math.min(height, bounds.top + bounds.height + pad);
  const cropW = Math.max(16, extractRight - extractLeft);
  const cropH = Math.max(16, extractBottom - extractTop);

  const scaleFactor = 1024 / Math.max(cropW, cropH);
  const outW = Math.max(64, Math.round(cropW * scaleFactor));
  const outH = Math.max(64, Math.round(cropH * scaleFactor));

  return sharp(composited)
    .extract({ left: extractLeft, top: extractTop, width: cropW, height: cropH })
    .resize(outW, outH, { fit: "fill" })
    .png()
    .toBuffer();
}

function collectAssetsFromScript(script) {
  const jobs = [];
  const seenFiles = new Set();

  if (script.coverPrompt) {
    const filename = script.coverAsset || "cover-hero.png";
    seenFiles.add(filename);
    jobs.push({
      id: "cover-hero",
      prompt: script.coverPrompt,
      type: "cutout",
      filename,
      motif: "bust",
      tint: "parchment",
    });
  }

  for (const scene of script.scenes || []) {
    if (Array.isArray(scene.assets) && scene.assets.length > 0) {
      for (const asset of scene.assets) {
        const filename = asset.filename || `${asset.id}.png`;
        if (seenFiles.has(filename)) continue;
        seenFiles.add(filename);
        jobs.push({
          id: asset.id,
          prompt: asset.prompt,
          type: asset.type || "cutout",
          filename,
          motif: asset.motif,
          tint: asset.tint || "parchment",
        });
      }
    } else if (scene.visualPrompt) {
      const type = scene.assetType === "backdrop" ? "backdrop" : "cutout";
      const suffix = type === "backdrop" ? "bg" : "hero";
      const filename = `${scene.id}-${suffix}.png`;
      if (!seenFiles.has(filename)) {
        seenFiles.add(filename);
        jobs.push({
          id: `${scene.id}-${suffix}`,
          prompt: scene.visualPrompt,
          type,
          filename,
          motif: "bust",
          tint: "parchment",
        });
      }
    }
  }

  return jobs;
}

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith("--"));
  const force = args.includes("--force");
  const onlyFlag = args.find((a) => a.startsWith("--only="))?.split("=")[1];
  const onlySet = onlyFlag
    ? new Set(onlyFlag.split(",").map((s) => s.trim()).filter(Boolean))
    : null;

  if (!slug) {
    console.error("Usage: node scripts/generate-assets.mjs <slug> [--force]");
    process.exit(1);
  }

  const scriptPath = path.resolve(process.cwd(), "src", "videos", slug, "script.json");
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script file not found: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  const outDir = path.resolve(process.cwd(), "public", "assets", slug);
  fs.mkdirSync(outDir, { recursive: true });

  const jobs = collectAssetsFromScript(script);
  if (jobs.length === 0) {
    console.log(`[generate-assets] No visual asset prompts found for ${slug}.`);
    return;
  }

  for (let jobIdx = 0; jobIdx < jobs.length; jobIdx++) {
    const job = jobs[jobIdx];
    if (onlySet && !onlySet.has(job.filename) && !onlySet.has(job.id)) {
      continue;
    }
    const outPath = path.join(outDir, job.filename);
    if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > MIN_VALID_BYTES) {
      console.log(`[generate-assets] Skipping existing asset ${job.filename}`);
      continue;
    }

    const isCutout = job.type === "cutout";
    console.log(`[generate-assets] Generating ${job.filename} (${job.type})...`);

    let rawResult = null;
    let isProceduralSvg = false;

    try {
      rawResult = await fetchFluxImage(job.prompt, isCutout, jobIdx * 17);
    } catch (fluxErr) {
      console.warn(`[generate-assets] Flux failed for ${job.id}: ${fluxErr.message}`);
      try {
        rawResult = await fetchWikimediaFallback(job.prompt);
      } catch (wikiErr) {
        console.warn(`[generate-assets] Wikimedia failed for ${job.id}: ${wikiErr.message}`);
        const svgMarkup = generateProceduralEngravingSvg(
          job.prompt,
          job.motif,
          isCutout,
        );
        const svgPng = await sharp(Buffer.from(svgMarkup)).png().toBuffer();
        rawResult = { buffer: svgPng, source: "procedural-engraving-svg" };
        isProceduralSvg = true;
      }
    }

    let cutoutBuffer = rawResult.buffer;
    let isolationMethod = "none";

    if (isCutout && !isProceduralSvg) {
      const isolated = await isolateCutoutWithFallback(rawResult.buffer);
      cutoutBuffer = isolated.buffer;
      isolationMethod = isolated.method;
    } else if (isCutout && isProceduralSvg) {
      isolationMethod = "native-svg-alpha";
    }

    const finalBuffer = await applyVintagePrintAndCutoutBorder(
      cutoutBuffer,
      isCutout,
      job.tint,
    );

    fs.writeFileSync(outPath, finalBuffer);
    console.log(
      `[generate-assets] Saved ${job.filename} (${finalBuffer.length} bytes, src=${rawResult.source}, cutout=${isolationMethod})`,
    );
  }
}

main().catch((err) => {
  console.error("[generate-assets] Fatal error:", err);
  process.exit(1);
});
