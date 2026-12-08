/**
 * Pure Web-API Visual Media Helpers scoped cleanly inside `web/functions/_shared/`
 * so Cloudflare Pages Functions never rely on cross-boundary imports outside `web/`
 * and never import Node-only built-ins (`fs`, `path`, `child_process`, `node:*`).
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

const WIKIMEDIA_TIMEOUT_MS = 4000;
const DEFAULT_WIKIMEDIA_USER_AGENT =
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
]);

function clampNumber(value, min, max, fallback = min) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseHexRgb(colorHex) {
  if (typeof colorHex !== "string") return null;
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

function computeRelativeLuminance({ r, g, b }) {
  const linearize = (channel) => {
    const s = clampNumber(channel, 0, 255, 0) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function computeHslSaturation({ r, g, b }) {
  const rn = clampNumber(r, 0, 255, 0) / 255;
  const gn = clampNumber(g, 0, 255, 0) / 255;
  const bn = clampNumber(b, 0, 255, 0) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  if (delta <= 1e-9) return 0;
  const lightness = (max + min) / 2;
  const denom = 1 - Math.abs(2 * lightness - 1);
  if (denom <= 1e-9) return 0;
  return clampNumber(delta / denom, 0, 1, 0);
}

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
  if (isBrightWhite) reason = "mood_bright_white";
  else if (isLoudNeon) reason = "mood_loud_neon";
  let darkMoodBonus = 0;
  if (!rejected) {
    if (luminance <= 0.35 && saturation <= 0.65) darkMoodBonus = 1.5;
    else if (luminance <= 0.62 && saturation <= 0.72) darkMoodBonus = 0.75;
    else darkMoodBonus = 0.2;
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

function buildTermRegex(term) {
  const normalized = String(term || "").trim().toLowerCase();
  if (!normalized) return null;
  const tokens = normalized.split(/[\s_-]+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const pattern = tokens
    .map((tok, idx) => {
      const esc = escapeRegExp(tok);
      return idx === tokens.length - 1 && /^[a-z]+$/.test(tok) && !tok.endsWith("s")
        ? `${esc}s?`
        : esc;
    })
    .join("[\\s\\-_]+");
  const isAscii = /^[a-z0-9\s_-]+$/i.test(normalized);
  return isAscii ? new RegExp(`\\b${pattern}\\b`, "i") : new RegExp(pattern, "i");
}

export function findBlockedTerm(text, forbiddenMotifs = []) {
  const haystack = String(text || "").trim();
  if (!haystack) return null;
  const extra = Array.isArray(forbiddenMotifs) ? forbiddenMotifs : [];
  for (const term of [...GLOBAL_BLOCKLIST_TERMS, ...extra]) {
    const cleanTerm = String(term || "").trim();
    if (!cleanTerm) continue;
    const regex = buildTermRegex(cleanTerm);
    if (regex && regex.test(haystack)) return cleanTerm;
  }
  return null;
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

  if (GRAPHIC_ONLY_TEMPLATES.has(templateHint)) return "graphic_only";
  if (
    scene.comparisonData ||
    scene.comparison ||
    (Array.isArray(scene.steps) && scene.steps.length >= 2) ||
    scene.bookData ||
    scene.book_title
  ) {
    return "graphic_only";
  }
  if (entityName) return "archival_person";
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

  if (combined.length === 0) return "dark executive office desk";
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
    if (timerId !== null) clearTimeout(timerId);
  }
}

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

    const accepted = [];
    const seen = new Set();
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
      if (usedIds.has(id) || seen.has(id)) continue;
      const altDesc = `${cleanQuery} ${String(page.title || "").replace(/^File:/i, "").replace(/[_-]+/g, " ")}`;
      if (findBlockedTerm(`${page.title || ""} ${altDesc}`, forbiddenMotifs)) continue;

      seen.add(id);
      accepted.push({
        id,
        source: "wikimedia",
        title: String(page.title || ""),
        alt_description: altDesc,
        thumbUrl: fullUrl,
        fullUrl,
        origUrl,
        width,
        height,
        mime,
        color: "",
      });
    }

    if (accepted.length === 0) {
      return { ok: false, reason: "no_valid_jpeg_png_ge_600px", candidates: [] };
    }
    return { ok: true, reason: null, candidates: accepted };
  } catch (err) {
    const isTimeout =
      err?.name === "AbortError" || err?.name === "TimeoutError" || err?.code === "ETIMEDOUT";
    return {
      ok: false,
      reason: isTimeout ? "wikimedia_timeout_fail_open" : "wikimedia_error_fail_open",
      candidates: [],
    };
  }
}
