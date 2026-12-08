/**
 * Zero-Regression Visual Media Matcher (Pure Web-API ESM).
 *
 * Designed for BOTH Cloudflare Pages Functions (Workers runtime) and Node.js:
 * uses strictly standard Web APIs (`fetch`, `AbortController`, `URL`,
 * `URLSearchParams`, `Uint8Array`, `btoa`) with zero Node-only built-ins and
 * zero native image-processing binaries (`sharp`/`canvas`).
 */

export const GLOBAL_BLOCKLIST_TERMS = Object.freeze([
  "flower",
  "petal",
  "rose",
  "bouquet",
  "plant",
  "selfie",
  "smiling",
  "laughing",
  "wedding",
  "bride",
  "dog",
  "cat",
  "food",
  "pizza",
  "beach",
  "cartoon",
  "illustration",
  "neon sign",
  "typography",
  "text overlay",
  "meme",
  "surreal",
  "wallpaper",
]);

export const ABSTRACT_PSYCH_PHRASES = Object.freeze([
  "silent danger",
  "mental trap",
  "unspoken decision",
  "dark psychology",
  "psychological manipulation",
  "cognitive bias",
  "inner turmoil",
  "hidden truth",
  "emotional barrier",
  "invisible chain",
  "social anxiety",
  "hidden danger",
]);

export const WIKIMEDIA_TIMEOUT_MS = 4000;
export const THUMB_FETCH_TIMEOUT_MS = 3000;
export const VISION_REQUEST_TIMEOUT_MS = 18000;
export const MAX_VISION_THUMBS_PER_BATCH = 12;
export const UNSPLASH_PER_PAGE = 8;
export const SHORT_PHOTO_FLOOR_RATIO = 0.5;
export const DEFAULT_GEMINI_VISION_MODEL = "gemini-2.5-flash";
export const DEFAULT_WIKIMEDIA_USER_AGENT =
  "AtharMotionStudio/1.0 (https://github.com/mosabking40-svg/motion-studio)";

const WIKIMEDIA_ARCHIVE_NOISE = Object.freeze([
  ".svg",
  "logo",
  "icon",
  "flag_of",
  "coat_of_arms",
  "locator_map",
  "diagram",
]);

const PORTRAIT_HINTS = Object.freeze([
  "person",
  "man",
  "woman",
  "face",
  "portrait",
  "professor",
  "researcher",
  "speaker",
  "executive",
  "psychologist",
  "scientist",
  "author",
  "human",
]);

const GRAPHIC_ONLY_TEMPLATES = new Set([
  "comparison_split",
  "duel_vs",
  "vs_duel",
  "steps_list",
  "numbered_steps",
  "practical_blueprint",
  "book_card",
  "book_quote",
  "book_authority",
  "isotype_grid",
  "crowd_isotype",
  "closing_maxim",
  "verdict_stamp",
  "cta_closer",
]);

export function clampNumber(value, min, max, fallback = min) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, num));
}

export function maskSecret(value) {
  const str = String(value || "").trim();
  if (!str) return "";
  if (str.length <= 8) return "***";
  return `${str.slice(0, 4)}***${str.slice(-4)}`;
}

export function scrubSecrets(text, secrets = []) {
  let out = String(text || "");
  for (const secret of secrets) {
    const token = String(secret || "").trim();
    if (token.length >= 6) {
      out = out.split(token).join(maskSecret(token));
    }
  }
  return out;
}

export function uint8ArrayToBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return "";
  }
  let binary = "";
  const chunkSize = 0x2000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Parses a #RRGGBB, RRGGBB, or #RGB color hex string into 0..255 RGB channels.
 */
export function parseHexRgb(colorHex) {
  if (typeof colorHex !== "string") {
    return null;
  }
  const clean = colorHex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  return null;
}

/**
 * Computes WCAG sRGB relative luminance in [0, 1] directly from 0..255 RGB channels.
 */
export function computeRelativeLuminance({ r, g, b }) {
  const linearize = (channel) => {
    const s = clampNumber(channel, 0, 255, 0) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * Computes HSL saturation in [0, 1] directly from 0..255 RGB channels.
 */
export function computeHslSaturation({ r, g, b }) {
  const rn = clampNumber(r, 0, 255, 0) / 255;
  const gn = clampNumber(g, 0, 255, 0) / 255;
  const bn = clampNumber(b, 0, 255, 0) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  if (delta <= 1e-9) {
    return 0;
  }
  const lightness = (max + min) / 2;
  const denom = 1 - Math.abs(2 * lightness - 1);
  if (denom <= 1e-9) {
    return 0;
  }
  return clampNumber(delta / denom, 0, 1, 0);
}

/**
 * Zero-CPU mood compatibility check using only Unsplash's `#RRGGBB` color string.
 * Rejects blinding bright-white (`luminance > 0.86`) and loud neon
 * (`saturation > 0.85 && luminance > 0.55`) frames incompatible with
 * Dark Tactile Dossier Cinema.
 */
export function analyzeHexMood(colorHex) {
  const rgb = parseHexRgb(colorHex);
  if (!rgb) {
    return {
      valid: false,
      hex: null,
      luminance: null,
      saturation: null,
      isBrightWhite: false,
      isLoudNeon: false,
      rejected: false,
      reason: null,
      darkMoodBonus: 0.25,
    };
  }
  const luminance = computeRelativeLuminance(rgb);
  const saturation = computeHslSaturation(rgb);
  const isBrightWhite = luminance > 0.86;
  const isLoudNeon = saturation > 0.85 && luminance > 0.55;
  const rejected = isBrightWhite || isLoudNeon;
  let reason = null;
  if (isBrightWhite) {
    reason = "mood_bright_white";
  } else if (isLoudNeon) {
    reason = "mood_loud_neon";
  }
  let darkMoodBonus = 0;
  if (!rejected) {
    if (luminance <= 0.35 && saturation <= 0.65) {
      darkMoodBonus = 1.5;
    } else if (luminance <= 0.62 && saturation <= 0.72) {
      darkMoodBonus = 0.75;
    } else {
      darkMoodBonus = 0.2;
    }
  }
  return {
    valid: true,
    hex: colorHex.trim(),
    luminance,
    saturation,
    isBrightWhite,
    isLoudNeon,
    rejected,
    reason,
    darkMoodBonus,
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTermRegex(term) {
  const normalized = String(term || "").trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const tokens = normalized.split(/[\s_-]+/).filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }
  const pattern = tokens
    .map((tok, idx) => {
      const esc = escapeRegExp(tok);
      // Allow optional trailing 's' on the final English word token (flower/flowers, cat/cats).
      return idx === tokens.length - 1 && /^[a-z]+$/.test(tok) && !tok.endsWith("s")
        ? `${esc}s?`
        : esc;
    })
    .join("[\\s\\-_]+");
  const isAscii = /^[a-z0-9\s_-]+$/i.test(normalized);
  return isAscii ? new RegExp(`\\b${pattern}\\b`, "i") : new RegExp(pattern, "i");
}

export function extractCandidateMetadataText(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return "";
  }
  const tagTexts = Array.isArray(candidate.tags)
    ? candidate.tags
        .map((tag) => (typeof tag === "string" ? tag : tag?.title || tag?.name || ""))
        .filter(Boolean)
    : [];
  const slugWords = typeof candidate.slug === "string" ? candidate.slug.replace(/[-_]+/g, " ") : "";
  return [
    candidate.alt_description,
    candidate.description,
    slugWords,
    candidate.altText,
    candidate.title,
    ...tagTexts,
  ]
    .filter(Boolean)
    .map((v) => String(v).trim())
    .join(" ");
}

export function findBlockedTerm(text, forbiddenMotifs = []) {
  const haystack = String(text || "").trim();
  if (!haystack) {
    return null;
  }
  const extra = Array.isArray(forbiddenMotifs) ? forbiddenMotifs : [];
  const allTerms = [...GLOBAL_BLOCKLIST_TERMS, ...extra];
  for (const term of allTerms) {
    const cleanTerm = String(term || "").trim();
    if (!cleanTerm) continue;
    const regex = buildTermRegex(cleanTerm);
    if (regex && regex.test(haystack)) {
      return cleanTerm;
    }
  }
  return null;
}

export function filterAndDeduplicateCandidates(
  candidates,
  { usedIds = new Set(), forbiddenMotifs = [] } = {},
) {
  const accepted = [];
  const rejected = [];
  const seenLocal = new Set();

  for (const cand of Array.isArray(candidates) ? candidates : []) {
    if (!cand || typeof cand !== "object") {
      continue;
    }
    const id = String(cand.id || cand.url || cand.fullUrl || cand.urls?.regular || cand.urls?.raw || cand.urls?.full || "").trim();
    const url = String(cand.fullUrl || cand.thumbUrl || cand.urls?.regular || cand.urls?.raw || cand.urls?.full || cand.urls?.small || cand.url || "").trim();
    if (!id || !url) {
      rejected.push({ candidate: cand, reason: "missing_id_or_url" });
      continue;
    }
    if (usedIds.has(id) || seenLocal.has(id)) {
      rejected.push({ candidate: cand, reason: "duplicate_episode_id" });
      continue;
    }

    const metaText = extractCandidateMetadataText(cand);
    const matchedTerm = findBlockedTerm(metaText, forbiddenMotifs);
    if (matchedTerm) {
      rejected.push({
        candidate: cand,
        reason: "blocklisted_term",
        matchedTerm,
      });
      continue;
    }

    const mood = analyzeHexMood(cand.color || cand.dominantColor || "");
    if (mood.rejected) {
      rejected.push({
        candidate: cand,
        reason: mood.reason,
        luminance: mood.luminance,
        saturation: mood.saturation,
      });
      continue;
    }

    seenLocal.add(id);
    accepted.push({
      ...cand,
      id,
      _mood: mood,
      _metaText: metaText,
    });
  }

  return { accepted, rejected };
}

export function classifySceneVisualMode(scene = {}) {
  const rawMode = String(scene.visual_mode || scene.visualMode || "")
    .trim()
    .toLowerCase();
  if (rawMode === "photo" || rawMode === "archival_person" || rawMode === "graphic_only") {
    return rawMode;
  }

  const templateHint = String(
    scene.template_id || scene.templateId || scene.component || scene.scene_type || scene.type || "",
  )
    .trim()
    .toLowerCase();
  const entityName = String(scene.entity_name || scene.entityName || "").trim();

  if (GRAPHIC_ONLY_TEMPLATES.has(templateHint)) {
    return "graphic_only";
  }
  if (
    scene.comparisonData ||
    scene.comparison ||
    (Array.isArray(scene.steps) && scene.steps.length >= 2) ||
    scene.bookData ||
    scene.book_title
  ) {
    return "graphic_only";
  }
  if (entityName) {
    return "archival_person";
  }
  return "photo";
}

export function sanitizeConcreteImageQuery(rawQuery, episodeVisualWorld = {}) {
  let query = String(rawQuery || "")
    .replace(/["'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const phrase of ABSTRACT_PSYCH_PHRASES) {
    const regex = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi");
    query = query.replace(regex, " ");
  }
  query = query.replace(/\s+/g, " ").trim();

  const words = query ? query.split(" ").filter((w) => w.length > 1) : [];
  const motifs = Array.isArray(episodeVisualWorld?.concrete_motifs)
    ? episodeVisualWorld.concrete_motifs
    : [];
  const fallbackWords = [];
  for (const item of [episodeVisualWorld?.setting, ...motifs]) {
    const clean = String(item || "")
      .replace(/[^\w\s-]/g, " ")
      .trim();
    if (!clean) continue;
    for (const tok of clean.split(/\s+/)) {
      if (tok.length > 2) fallbackWords.push(tok);
    }
  }

  const combined = [...words];
  for (const fw of fallbackWords) {
    if (combined.length >= 4) break;
    if (!combined.some((w) => w.toLowerCase() === fw.toLowerCase())) {
      combined.push(fw);
    }
  }

  if (combined.length === 0) {
    return "dark executive office desk";
  }
  return combined.slice(0, 5).join(" ");
}

async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      const err = new Error(`Request timed out after ${timeoutMs}ms`);
      err.name = "TimeoutError";
      err.code = "ETIMEDOUT";
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([
      Promise.resolve().then(() =>
        fetchImpl(url, {
          ...init,
          signal: controller.signal,
        }),
      ),
      timeoutPromise,
    ]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * 4-second capped Wikimedia Commons search for real historical/public figures
 * or university experiments (`visual_mode === 'archival_person'`).
 * Fail-open guarantee: on timeout, 403, 429, error, or empty hits, returns
 * immediately so caller can fall back to Unsplash without stalling.
 */
export async function lookupWikimediaArchivalPerson(
  entityOrQuery,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = WIKIMEDIA_TIMEOUT_MS,
    usedIds = new Set(),
    forbiddenMotifs = [],
    userAgent = DEFAULT_WIKIMEDIA_USER_AGENT,
  } = {},
) {
  const cleanQuery = String(entityOrQuery || "").trim();
  if (!cleanQuery || typeof fetchImpl !== "function") {
    return { ok: false, reason: "missing_query_or_fetch", candidates: [] };
  }

  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: cleanQuery,
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|size|mime",
    iiurlwidth: "1200",
  });
  const apiUrl = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      apiUrl,
      {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          Accept: "application/json",
        },
      },
      timeoutMs,
    );

    if (!res || !res.ok) {
      return {
        ok: false,
        reason: `http_${res?.status || "error"}`,
        candidates: [],
      };
    }

    const payload = await res.json();
    const pages = Object.values(payload?.query?.pages || {});
    if (pages.length === 0) {
      return { ok: false, reason: "empty_results", candidates: [] };
    }

    const rawCandidates = [];
    for (const page of pages) {
      const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
      if (!info) continue;
      const mime = String(info.mime || "").toLowerCase();
      if (mime !== "image/jpeg" && mime !== "image/png") continue;

      const width = Number(info.width || 0);
      const height = Number(info.height || 0);
      if (width < 600) continue;

      const fullUrl = String(info.thumburl || info.url || "").trim();
      const origUrl = String(info.url || fullUrl).trim();
      if (!fullUrl) continue;

      const titleLower = String(page.title || "").toLowerCase();
      if (WIKIMEDIA_ARCHIVE_NOISE.some((marker) => titleLower.includes(marker))) {
        continue;
      }

      const id = `wikimedia:${page.pageid || fullUrl}`;
      rawCandidates.push({
        id,
        source: "wikimedia",
        title: String(page.title || ""),
        alt_description: `${cleanQuery} ${String(page.title || "").replace(/^File:/i, "").replace(/[_-]+/g, " ")}`,
        thumbUrl: fullUrl,
        fullUrl,
        origUrl,
        width,
        height,
        mime,
        color: "",
      });
    }

    const { accepted } = filterAndDeduplicateCandidates(rawCandidates, {
      usedIds,
      forbiddenMotifs,
    });

    if (accepted.length === 0) {
      return { ok: false, reason: "no_valid_jpeg_png_ge_600px", candidates: [] };
    }

    return {
      ok: true,
      reason: null,
      candidates: accepted,
    };
  } catch (err) {
    const isTimeout = err?.name === "AbortError" || err?.name === "TimeoutError" || err?.code === "ETIMEDOUT";
    return {
      ok: false,
      reason: isTimeout ? "wikimedia_timeout_fail_open" : "wikimedia_error_fail_open",
      candidates: [],
    };
  }
}

export function buildUnsplashThumbnailUrl(item) {
  const raw = String(item?.urls?.raw || "").trim();
  if (raw) {
    const sep = raw.includes("?") ? "&" : "?";
    return `${raw}${sep}w=320&fit=max&q=70&auto=format`;
  }
  return String(item?.urls?.thumb || item?.urls?.small || item?.urls?.regular || "").trim();
}

export async function fetchUnsplashCandidates(
  query,
  accessKey,
  {
    orientation = "portrait",
    perPage = UNSPLASH_PER_PAGE,
    fetchImpl = globalThis.fetch,
    timeoutMs = 5000,
  } = {},
) {
  const cleanQuery = String(query || "").trim();
  const key = String(accessKey || "").trim();
  if (!cleanQuery || !key || typeof fetchImpl !== "function") {
    return { ok: false, status: 0, candidates: [], error: "missing_query_or_key" };
  }

  const safeOrientation = orientation === "landscape" ? "landscape" : "portrait";
  const params = new URLSearchParams({
    query: cleanQuery,
    per_page: String(clampNumber(perPage, 1, 30, UNSPLASH_PER_PAGE)),
    orientation: safeOrientation,
    content_filter: "high",
  });
  const url = `https://api.unsplash.com/search/photos?${params.toString()}`;

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: "GET",
        headers: {
          Authorization: `Client-ID ${key}`,
          "Accept-Version": "v1",
        },
      },
      timeoutMs,
    );

    if (!res || !res.ok) {
      return {
        ok: false,
        status: res?.status || 0,
        candidates: [],
        error: scrubSecrets(`Unsplash HTTP ${res?.status || "error"}`, [key]),
      };
    }

    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const candidates = results
      .map((item) => {
        const thumbUrl = buildUnsplashThumbnailUrl(item);
        const fullUrl = String(
          item?.urls?.regular || item?.urls?.full || item?.urls?.small || "",
        ).trim();
        if (!item?.id || !fullUrl) {
          return null;
        }
        return {
          id: `unsplash:${item.id}`,
          unsplashId: String(item.id),
          source: "unsplash",
          thumbUrl: thumbUrl || fullUrl,
          fullUrl,
          width: Number(item.width || 0),
          height: Number(item.height || 0),
          color: String(item.color || ""),
          alt_description: String(item.alt_description || ""),
          description: String(item.description || ""),
          slug: String(item.slug || ""),
          tags: Array.isArray(item.tags) ? item.tags : [],
          authorName: String(item.user?.name || ""),
          downloadLocation: String(item.links?.download_location || ""),
        };
      })
      .filter(Boolean);

    return { ok: true, status: res.status, candidates, error: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      candidates: [],
      error: scrubSecrets(err?.message || "unsplash_fetch_failed", [key]),
    };
  }
}

function tokenizeKeywords(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3);
}

export function inferDeterministicFocalPoint(candidate, scene = {}) {
  const mode = String(scene.visual_mode || scene.visualMode || "").toLowerCase();
  if (mode === "archival_person") {
    return { x: 50, y: 22 };
  }
  const haystack = `${extractCandidateMetadataText(candidate)} ${scene.image_query || ""}`.toLowerCase();
  if (PORTRAIT_HINTS.some((hint) => new RegExp(`\\b${hint}s?\\b`, "i").test(haystack))) {
    return { x: 50, y: 22 };
  }
  return { x: 50, y: 50 };
}

/**
 * 0ms deterministic fallback/pre-ranker using lexical overlap (`image_query` +
 * `episode_visual_world.concrete_motifs`) + dark-mood bonus + aspect alignment.
 */
export function scoreCandidateDeterministic(
  candidate,
  scene = {},
  episodeVisualWorld = {},
  orientation = "portrait",
) {
  const metaTokens = new Set(tokenizeKeywords(extractCandidateMetadataText(candidate)));
  const queryTokens = tokenizeKeywords(scene.image_query || scene.visual_search_query_en || "");
  const entityTokens = tokenizeKeywords(scene.entity_name || "");
  const motifTokens = tokenizeKeywords(
    [episodeVisualWorld?.setting, ...(episodeVisualWorld?.concrete_motifs || [])]
      .filter(Boolean)
      .join(" "),
  );

  let queryMatches = 0;
  for (const tok of queryTokens) {
    if (metaTokens.has(tok)) queryMatches += 1;
  }
  let entityMatches = 0;
  for (const tok of entityTokens) {
    if (metaTokens.has(tok)) entityMatches += 1;
  }
  let motifMatches = 0;
  for (const tok of motifTokens) {
    if (metaTokens.has(tok)) motifMatches += 1;
  }

  const mood = candidate._mood || analyzeHexMood(candidate.color || "");
  const width = Number(candidate.width || 0);
  const height = Number(candidate.height || 0);
  let orientationBonus = 0;
  if (width > 0 && height > 0) {
    if (orientation === "portrait" && height >= width) orientationBonus = 0.6;
    if (orientation === "landscape" && width >= height) orientationBonus = 0.6;
  }

  const queryCoverage = queryTokens.length > 0 ? (queryMatches / queryTokens.length) * 3.5 : 1.0;
  const motifBonus = Math.min(1.5, motifMatches * 0.5);
  const entityBonus = entityTokens.length > 0 && entityMatches > 0 ? 1.5 : 0;
  const rawScore = 3.8 + queryCoverage + motifBonus + entityBonus + (mood.darkMoodBonus || 0) + orientationBonus;

  return {
    score: Number(clampNumber(rawScore, 0, 10, 5.0).toFixed(2)),
    focalPoint: inferDeterministicFocalPoint(candidate, scene),
  };
}

export async function fetchThumbnailInlinePart(
  thumbUrl,
  { fetchImpl = globalThis.fetch, timeoutMs = THUMB_FETCH_TIMEOUT_MS } = {},
) {
  const url = String(thumbUrl || "").trim();
  if (!url || typeof fetchImpl !== "function") {
    return null;
  }
  try {
    const res = await fetchWithTimeout(fetchImpl, url, { method: "GET" }, timeoutMs);
    if (!res || !res.ok) {
      return null;
    }
    const contentType = String(res.headers?.get?.("content-type") || "image/jpeg").toLowerCase();
    const mimeType = contentType.includes("png")
      ? "image/png"
      : contentType.includes("webp")
        ? "image/webp"
        : "image/jpeg";
    const buffer = await res.arrayBuffer();
    if (!buffer || buffer.byteLength === 0 || buffer.byteLength > 2 * 1024 * 1024) {
      return null;
    }
    return {
      mime_type: mimeType,
      data: uint8ArrayToBase64(new Uint8Array(buffer)),
    };
  } catch {
    return null;
  }
}

function buildFallbackSceneResult(sceneEntry, episodeVisualWorld, orientation, reason) {
  const { sceneIndex, scene, candidates } = sceneEntry;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return {
      sceneIndex,
      bestCandidateIndex: -1,
      candidate: null,
      relevanceScore: 0,
      hasDistractingText: false,
      focalPoint: { x: 50, y: 22 },
      source: "deterministic_fallback",
      fallbackReason: reason,
    };
  }

  let bestIdx = 0;
  let bestEval = scoreCandidateDeterministic(candidates[0], scene, episodeVisualWorld, orientation);
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = scoreCandidateDeterministic(candidates[i], scene, episodeVisualWorld, orientation);
    if (cur.score > bestEval.score) {
      bestEval = cur;
      bestIdx = i;
    }
  }

  return {
    sceneIndex,
    bestCandidateIndex: bestIdx,
    candidate: candidates[bestIdx],
    relevanceScore: bestEval.score,
    hasDistractingText: false,
    focalPoint: bestEval.focalPoint,
    source: "deterministic_fallback",
    fallbackReason: reason,
  };
}

function extractGeminiTextResponse(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .filter(Boolean)
    .join("\n")
    .trim();
}

function parseJsonResponseLenient(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const altStart = text.indexOf("[");
    const first =
      start !== -1 && (altStart === -1 || start < altStart) ? start : altStart;
    if (first === -1) return null;
    const endChar = text[first] === "[" ? "]" : "}";
    const last = text.lastIndexOf(endChar);
    if (last <= first) return null;
    try {
      return JSON.parse(text.slice(first, last + 1));
    } catch {
      return null;
    }
  }
}

function packVisionBatches(sceneEntries, maxBatchImages = MAX_VISION_THUMBS_PER_BATCH) {
  const cap = clampNumber(maxBatchImages, 1, 24, MAX_VISION_THUMBS_PER_BATCH);
  const batches = [];
  let currentBatch = [];
  let currentCount = 0;

  for (const entry of sceneEntries) {
    const clippedCandidates = Array.isArray(entry.candidates)
      ? entry.candidates.slice(0, cap)
      : [];
    if (clippedCandidates.length === 0) continue;

    if (currentBatch.length > 0 && currentCount + clippedCandidates.length > cap) {
      batches.push(currentBatch);
      currentBatch = [];
      currentCount = 0;
    }

    currentBatch.push({
      sceneIndex: entry.sceneIndex,
      scene: entry.scene,
      candidates: clippedCandidates,
    });
    currentCount += clippedCandidates.length;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }
  return batches;
}

/**
 * Single-call batched Gemini Vision reranker.
 * Groups photo scenes into batches of at most 12 thumbnails (`[S0_C0]`, `[S0_C1]`, ...),
 * rejects any candidate with `has_distracting_text === true`, returns `focal_point`,
 * and falls back cleanly on 503/timeout without stalling or failing the episode.
 */
export async function batchRerankScenesWithGeminiVision(
  sceneEntries,
  geminiKey,
  {
    episodeVisualWorld = {},
    fetchImpl = globalThis.fetch,
    model = DEFAULT_GEMINI_VISION_MODEL,
    thumbTimeoutMs = THUMB_FETCH_TIMEOUT_MS,
    visionTimeoutMs = VISION_REQUEST_TIMEOUT_MS,
    maxBatchImages = MAX_VISION_THUMBS_PER_BATCH,
    orientation = "portrait",
  } = {},
) {
  const normalizedEntries = (Array.isArray(sceneEntries) ? sceneEntries : []).map(
    (entry, idx) => ({
      sceneIndex: Number.isInteger(entry.sceneIndex) ? entry.sceneIndex : idx,
      scene: entry.scene || {},
      candidates: Array.isArray(entry.candidates) ? entry.candidates : [],
    }),
  );

  const resultsByScene = new Map();
  let visionCalls = 0;
  let fallbackBatches = 0;

  // Pre-seed scenes with 0 candidates cleanly.
  for (const entry of normalizedEntries) {
    if (entry.candidates.length === 0) {
      resultsByScene.set(
        entry.sceneIndex,
        buildFallbackSceneResult(entry, episodeVisualWorld, orientation, "no_candidates"),
      );
    }
  }

  const key = String(geminiKey || "").trim();
  const batches = packVisionBatches(normalizedEntries, maxBatchImages);

  for (const batch of batches) {
    if (!key || typeof fetchImpl !== "function") {
      fallbackBatches += 1;
      for (const entry of batch) {
        resultsByScene.set(
          entry.sceneIndex,
          buildFallbackSceneResult(entry, episodeVisualWorld, orientation, "missing_gemini_key"),
        );
      }
      continue;
    }

    const thumbJobs = [];
    for (const entry of batch) {
      entry.candidates.forEach((cand, candIdx) => {
        thumbJobs.push({
          sceneIndex: entry.sceneIndex,
          candIdx,
          candidate: cand,
          promise: fetchThumbnailInlinePart(cand.thumbUrl || cand.fullUrl, {
            fetchImpl,
            timeoutMs: thumbTimeoutMs,
          }),
        });
      });
    }

    const thumbParts = await Promise.all(thumbJobs.map((job) => job.promise));
    const parts = [];
    const loadedLabels = new Set();

    const sceneBriefLines = batch.map((entry) => {
      const q = sanitizeConcreteImageQuery(
        entry.scene.image_query || entry.scene.visual_search_query_en || "",
        episodeVisualWorld,
      );
      const nar = String(entry.scene.narration || entry.scene.voiceover || entry.scene.headline || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140);
      return `- scene_index=${entry.sceneIndex}: query="${q}", visual_mode="${entry.scene.visual_mode || "photo"}", narration="${nar}"`;
    });

    parts.push({
      text: [
        "You are a ruthless Documentary Film Visual Director reranking stock photo thumbnails.",
        `Episode visual world: setting="${episodeVisualWorld?.setting || "dark investigative dossier room"}", concrete_motifs=${JSON.stringify(episodeVisualWorld?.concrete_motifs || [])}, forbidden_motifs=${JSON.stringify(episodeVisualWorld?.forbidden_motifs || [])}.`,
        "Evaluate the labeled thumbnails [S<scene_index>_C<candidate_index>] for each scene below:",
        ...sceneBriefLines,
        "RULES:",
        "1. Pick best_candidate_index that best depicts the scene's concrete query visually and fits moody Dark Tactile Dossier Cinema.",
        "2. Set has_distracting_text=true if the candidate image contains book pages with English paragraphs, large typography, watermarks, signs, or UI text overlays. Never pick a cluttered text image as clean.",
        "3. Score relevance_score 0..10 (8-10 exact concrete fit & dark clean mood; 5-6 plausible fallback; 0-4 wrong subject, cheerful wedding/flowers/pets, or cluttered text).",
        "4. Provide focal_point {x: 0..100, y: 0..100} marking the main subject center (e.g. human eyes/head near y=22..32).",
        'Return STRICT JSON object: {"results":[{"scene_index":0,"best_candidate_index":0,"relevance_score":8,"has_distracting_text":false,"focal_point":{"x":50,"y":28}}]}',
      ].join("\n"),
    });

    thumbJobs.forEach((job, idx) => {
      const part = thumbParts[idx];
      if (!part) return;
      const label = `S${job.sceneIndex}_C${job.candIdx}`;
      loadedLabels.add(label);
      parts.push({
        text: `[${label}] alt="${String(job.candidate.alt_description || job.candidate.title || "").slice(0, 90)}"`,
      });
      parts.push({ inline_data: part });
    });

    if (loadedLabels.size === 0) {
      fallbackBatches += 1;
      for (const entry of batch) {
        resultsByScene.set(
          entry.sceneIndex,
          buildFallbackSceneResult(
            entry,
            episodeVisualWorld,
            orientation,
            "all_thumbnails_failed_timeout",
          ),
        );
      }
      continue;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    try {
      visionCalls += 1;
      const res = await fetchWithTimeout(
        fetchImpl,
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: 0.1,
              response_mime_type: "application/json",
            },
          }),
        },
        visionTimeoutMs,
      );

      if (!res || !res.ok) {
        fallbackBatches += 1;
        const reason = `gemini_http_${res?.status || "error"}`;
        for (const entry of batch) {
          resultsByScene.set(
            entry.sceneIndex,
            buildFallbackSceneResult(entry, episodeVisualWorld, orientation, reason),
          );
        }
        continue;
      }

      const rawPayload = await res.json();
      const parsed = parseJsonResponseLenient(extractGeminiTextResponse(rawPayload));
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.results)
          ? parsed.results
          : Array.isArray(parsed?.scenes)
            ? parsed.scenes
            : [];

      if (rows.length === 0) {
        fallbackBatches += 1;
        for (const entry of batch) {
          resultsByScene.set(
            entry.sceneIndex,
            buildFallbackSceneResult(entry, episodeVisualWorld, orientation, "empty_vision_json"),
          );
        }
        continue;
      }

      const rowByScene = new Map();
      for (const row of rows) {
        if (row && Number.isInteger(row.scene_index)) {
          rowByScene.set(row.scene_index, row);
        }
      }

      for (const entry of batch) {
        const row = rowByScene.get(entry.sceneIndex);
        if (!row) {
          resultsByScene.set(
            entry.sceneIndex,
            buildFallbackSceneResult(entry, episodeVisualWorld, orientation, "scene_missing_from_vision"),
          );
          continue;
        }

        const candIdx = Number(row.best_candidate_index);
        const hasDistractingText = Boolean(row.has_distracting_text);
        const relevanceScore = clampNumber(row.relevance_score, 0, 10, 0);
        const fpX = clampNumber(row.focal_point?.x ?? 50, 0, 100, 50);
        const fpY = clampNumber(row.focal_point?.y ?? 22, 0, 100, 22);
        const validIndex =
          Number.isInteger(candIdx) && candIdx >= 0 && candIdx < entry.candidates.length;

        if (hasDistractingText || !validIndex) {
          resultsByScene.set(entry.sceneIndex, {
            sceneIndex: entry.sceneIndex,
            bestCandidateIndex: validIndex ? candIdx : -1,
            candidate: null,
            rejectedCandidateIndex: validIndex ? candIdx : -1,
            relevanceScore: 0,
            hasDistractingText,
            focalPoint: { x: fpX, y: fpY },
            source: "gemini_vision",
            rejectedReason: hasDistractingText ? "has_distracting_text" : "invalid_candidate_index",
          });
          continue;
        }

        resultsByScene.set(entry.sceneIndex, {
          sceneIndex: entry.sceneIndex,
          bestCandidateIndex: candIdx,
          candidate: entry.candidates[candIdx],
          relevanceScore,
          hasDistractingText: false,
          focalPoint: { x: fpX, y: fpY },
          source: "gemini_vision",
          rejectedReason: null,
        });
      }
    } catch (err) {
      fallbackBatches += 1;
      const reason = scrubSecrets(err?.message || "gemini_vision_exception", [key]);
      for (const entry of batch) {
        resultsByScene.set(
          entry.sceneIndex,
          buildFallbackSceneResult(entry, episodeVisualWorld, orientation, reason),
        );
      }
    }
  }

  return {
    results: normalizedEntries.map((entry) => resultsByScene.get(entry.sceneIndex)),
    stats: {
      batchesCount: batches.length,
      visionCalls,
      fallbackBatches,
      maxBatchImages: clampNumber(maxBatchImages, 1, 24, MAX_VISION_THUMBS_PER_BATCH),
    },
  };
}

/**
 * Resolves visual media across an entire episode while upholding:
 * - `'graphic_only'` bypass (diagrams, VS duels, steps, books, maxims)
 * - `'archival_person'` 4s-capped Wikimedia Commons lookup with fail-open Unsplash fallback
 * - Unsplash `per_page=8` + 0ms hex mood/blocklist gate + episode ID deduplication
 * - Single-call Batched Gemini Vision reranking (`<= 12` thumbs) with `focal_point`
 * - `>= 50%` Photo Floor protection for Shorts before downgrading remaining scenes
 */
export async function resolveEpisodeVisualMedia({
  scenes = [],
  episodeVisualWorld = {},
  unsplashKey = "",
  geminiKey = "",
  orientation = "portrait",
  isShort = true,
  photoFloorRatio = SHORT_PHOTO_FLOOR_RATIO,
  preferScore = 7,
  floorMinScore = 5,
  fetchImpl = globalThis.fetch,
  model = DEFAULT_GEMINI_VISION_MODEL,
  wikimediaTimeoutMs = WIKIMEDIA_TIMEOUT_MS,
  thumbTimeoutMs = THUMB_FETCH_TIMEOUT_MS,
  maxBatchImages = MAX_VISION_THUMBS_PER_BATCH,
} = {}) {
  const safeScenes = Array.isArray(scenes) ? scenes : [];
  const usedIds = new Set();
  const forbiddenMotifs = Array.isArray(episodeVisualWorld?.forbidden_motifs)
    ? episodeVisualWorld.forbidden_motifs
    : [];

  const staged = safeScenes.map((scene, idx) => {
    const visualMode = classifySceneVisualMode(scene);
    const imageQuery =
      visualMode === "graphic_only"
        ? ""
        : sanitizeConcreteImageQuery(
            scene.image_query || scene.visual_search_query_en || scene.entity_name || "",
            episodeVisualWorld,
          );
    return {
      sceneIndex: idx,
      scene,
      visualMode,
      imageQuery,
      entityName: String(scene.entity_name || scene.entityName || "").trim(),
      candidates: [],
      wikimediaFallbackToUnsplash: false,
      wikimediaReason: null,
    };
  });

  // Fetch archival Wikimedia (for archival_person) & Unsplash per eligible scene cleanly.
  for (const item of staged) {
    if (item.visualMode === "graphic_only") {
      continue;
    }

    if (item.visualMode === "archival_person") {
      const entityQuery = item.entityName || item.imageQuery;
      const wikiRes = await lookupWikimediaArchivalPerson(entityQuery, {
        fetchImpl,
        timeoutMs: wikimediaTimeoutMs,
        usedIds,
        forbiddenMotifs,
      });
      if (wikiRes.ok && wikiRes.candidates.length > 0) {
        item.candidates = wikiRes.candidates;
        continue;
      }
      item.wikimediaFallbackToUnsplash = true;
      item.wikimediaReason = wikiRes.reason;
    }

    const unsplashRes = await fetchUnsplashCandidates(item.imageQuery, unsplashKey, {
      orientation,
      perPage: UNSPLASH_PER_PAGE,
      fetchImpl,
    });
    const { accepted } = filterAndDeduplicateCandidates(unsplashRes.candidates, {
      usedIds,
      forbiddenMotifs,
    });

    // Reserve pre-sorted survivors so short batches fit cleanly into 1 Vision call (<= 12 thumbs).
    item.candidates = accepted
      .map((cand) => ({
        cand,
        pre: scoreCandidateDeterministic(cand, item.scene, episodeVisualWorld, orientation).score,
      }))
      .sort((a, b) => b.pre - a.pre)
      .map((entry) => entry.cand);
  }

  const visionTargets = staged.filter((item) => item.visualMode !== "graphic_only");
  const capPerScene =
    visionTargets.length > 0
      ? Math.max(2, Math.min(4, Math.floor(maxBatchImages / Math.max(1, visionTargets.length))))
      : 2;

  const visionBatchInput = visionTargets.map((item) => ({
    sceneIndex: item.sceneIndex,
    scene: { ...item.scene, visual_mode: item.visualMode, image_query: item.imageQuery },
    candidates: item.candidates.slice(0, capPerScene),
  }));

  const visionOut = await batchRerankScenesWithGeminiVision(visionBatchInput, geminiKey, {
    episodeVisualWorld,
    fetchImpl,
    model,
    thumbTimeoutMs,
    maxBatchImages,
    orientation,
  });

  const visionResultByScene = new Map();
  for (const res of visionOut.results) {
    if (res) {
      visionResultByScene.set(res.sceneIndex, res);
    }
  }

  const decisions = staged.map((item) => {
    if (item.visualMode === "graphic_only") {
      return {
        sceneIndex: item.sceneIndex,
        initialVisualMode: "graphic_only",
        effectiveVisualMode: "graphic_only",
        imageQuery: "",
        mediaUrl: null,
        focalPoint: null,
        candidate: null,
        relevanceScore: null,
        hasDistractingText: false,
        floorPromoted: false,
        wikimediaFallbackToUnsplash: false,
        downgradeReason: null,
      };
    }

    const vr = visionResultByScene.get(item.sceneIndex);
    const chosen = vr?.candidate || null;
    const isRejectedText = Boolean(vr?.hasDistractingText);
    const score = vr ? Number(vr.relevanceScore || 0) : 0;

    return {
      sceneIndex: item.sceneIndex,
      initialVisualMode: item.visualMode,
      effectiveVisualMode: item.visualMode,
      imageQuery: item.imageQuery,
      mediaUrl: null,
      focalPoint: vr?.focalPoint || { x: 50, y: 22 },
      candidate: chosen,
      alternateCandidates: item.candidates.filter(
        (_cand, cIdx) => cIdx !== vr?.rejectedCandidateIndex,
      ),
      relevanceScore: score,
      hasDistractingText: isRejectedText,
      floorPromoted: false,
      wikimediaFallbackToUnsplash: item.wikimediaFallbackToUnsplash,
      wikimediaReason: item.wikimediaReason,
      downgradeReason: null,
      visionSource: vr?.source || "none",
    };
  });

  // Pass 1: Strict preference (`relevanceScore >= preferScore` for Vision; `>= 5.5` for deterministic 503/timeout fallback).
  let acceptedPhotos = 0;
  for (const dec of decisions) {
    if (dec.initialVisualMode === "graphic_only") continue;
    const cand = dec.candidate;
    const effectivePrefer =
      dec.visionSource === "deterministic_fallback"
        ? Math.min(preferScore, 5.5)
        : preferScore;
    if (
      cand &&
      !dec.hasDistractingText &&
      dec.relevanceScore >= effectivePrefer &&
      !usedIds.has(cand.id)
    ) {
      usedIds.add(cand.id);
      dec.mediaUrl = cand.fullUrl;
      acceptedPhotos += 1;
      continue;
    }
    if (cand && !dec.hasDistractingText && dec.relevanceScore >= effectivePrefer && usedIds.has(cand.id)) {
      const alt = dec.alternateCandidates.find((c) => !usedIds.has(c.id));
      if (alt) {
        usedIds.add(alt.id);
        dec.candidate = alt;
        dec.mediaUrl = alt.fullUrl;
        acceptedPhotos += 1;
      }
    }
  }

  // Pass 2: Retention Photo Floor Guard (>= 50% real visuals in Shorts).
  const targetFloorCount = isShort
    ? Math.ceil(safeScenes.length * clampNumber(photoFloorRatio, 0, 1, SHORT_PHOTO_FLOOR_RATIO))
    : 0;

  if (acceptedPhotos < targetFloorCount) {
    const reserveEligible = decisions
      .filter(
        (dec) =>
          dec.initialVisualMode !== "graphic_only" &&
          !dec.mediaUrl &&
          dec.candidate &&
          !dec.hasDistractingText &&
          dec.relevanceScore >= floorMinScore,
      )
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    for (const dec of reserveEligible) {
      if (acceptedPhotos >= targetFloorCount) break;
      let chosenCand = dec.candidate;
      if (usedIds.has(chosenCand.id)) {
        const alt = (dec.alternateCandidates || []).find((c) => !usedIds.has(c.id));
        if (!alt) continue;
        chosenCand = alt;
        dec.candidate = alt;
      }
      usedIds.add(chosenCand.id);
      dec.mediaUrl = chosenCand.fullUrl;
      dec.floorPromoted = true;
      acceptedPhotos += 1;
    }
  }

  // Pass 3: Cleanly downgrade remaining photo-less scenes to `'graphic_only'`.
  for (const dec of decisions) {
    if (dec.initialVisualMode !== "graphic_only" && !dec.mediaUrl) {
      dec.effectiveVisualMode = "graphic_only";
      dec.focalPoint = null;
      dec.downgradeReason = dec.hasDistractingText
        ? "rejected_distracting_text"
        : dec.candidate
          ? "below_relevance_threshold"
          : "no_clean_candidates";
    }
  }

  return {
    decisions,
    stats: {
      totalScenes: safeScenes.length,
      acceptedPhotos,
      photoCoverageRatio: safeScenes.length > 0 ? acceptedPhotos / safeScenes.length : 0,
      targetFloorCount,
      vision: visionOut.stats,
    },
  };
}
