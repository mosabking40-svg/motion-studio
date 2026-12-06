import {
  EPISODE_SLUG_RE,
  UUID_RE,
  authFailureResponse,
  getRequestHeader,
  jsonResponse,
  readJsonObjectBody,
  resolveSupabaseServiceEnv,
  supabaseRestRequest,
  verifyPassphraseWithDbLockout,
} from "../../../_shared/track-b-auth.js";

const VALID_VOICE_ENGINES = new Set(["kokoro", "edge_andrew", "ab_compare"]);
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$/;

export const DEFAULT_CHANNEL_PALETTE = {
  bg: "#0B0F19",
  surface: "#141B2D",
  primary: "#F59E0B",
  accent: "#38BDF8",
  text: "#F8FAFC",
} as const;

const CHANNEL_SELECT_COLUMNS = [
  "id",
  "slug",
  "name",
  "niche",
  "tone_style",
  "pacing_profile",
  "color_palette",
  "default_voice_engine",
  "default_target_duration_sec",
  "learned_rules",
  "is_active",
  "created_at",
  "updated_at",
].join(",");

type SupaRequestFn = (
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  pathAndQuery: string,
  opts?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; data?: unknown; error?: string }>;

const callSupabaseRest = supabaseRestRequest as unknown as SupaRequestFn;

type ValueResult<T> = {
  ok: boolean;
  value?: T;
  error?: string;
};

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function isValidChannelSlug(rawSlug: unknown): rawSlug is string {
  return (
    typeof rawSlug === "string" &&
    rawSlug.length >= 2 &&
    rawSlug.length <= 80 &&
    EPISODE_SLUG_RE.test(rawSlug)
  );
}

function normalizeColorPalette(
  rawPalette: unknown,
  fallback = DEFAULT_CHANNEL_PALETTE,
): ValueResult<Record<string, string>> {
  if (rawPalette === undefined || rawPalette === null) {
    return { ok: true, value: { ...fallback } };
  }
  if (typeof rawPalette !== "object" || Array.isArray(rawPalette)) {
    return { ok: false, error: "Invalid color_palette: must be a JSON object." };
  }
  const input = rawPalette as Record<string, unknown>;
  const out: Record<string, string> = { ...fallback };
  for (const key of ["bg", "surface", "primary", "accent", "text"] as const) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== "") {
      const val = typeof input[key] === "string" ? input[key].trim() : "";
      if (!HEX_COLOR_RE.test(val)) {
        return {
          ok: false,
          error: `Invalid color_palette.${key}: must be a #RRGGBB hex color.`,
        };
      }
      out[key] = val;
    }
  }
  return { ok: true, value: out };
}

function normalizeLearnedRules(
  rawRules: unknown,
): ValueResult<unknown[]> {
  if (rawRules === undefined || rawRules === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(rawRules)) {
    return { ok: false, error: "Invalid learned_rules: must be an array." };
  }
  const cleaned: unknown[] = [];
  for (const item of rawRules.slice(0, 40)) {
    if (typeof item === "string") {
      const txt = cleanText(item, 300);
      if (txt) cleaned.push(txt);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      cleaned.push(item);
    }
  }
  return { ok: true, value: cleaned };
}

function parseDurationSec(
  raw: unknown,
  defaultVal: number,
): ValueResult<number> {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: defaultVal };
  }
  if (typeof raw === "boolean") {
    return {
      ok: false,
      error: "Invalid default_target_duration_sec: must be an integer between 60 and 900.",
    };
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 60 || parsed > 900) {
    return {
      ok: false,
      error: "Invalid default_target_duration_sec: must be an integer between 60 and 900.",
    };
  }
  return { ok: true, value: parsed };
}

async function handleGetChannels(env: unknown, fetchImpl: typeof fetch): Promise<Response> {
  const supa = resolveSupabaseServiceEnv(env);
  const readKey = supa.serviceRoleKey || supa.anonKey;
  if (!supa.url || !readKey) {
    return jsonResponse(
      { ok: false, error: "Supabase credentials are not configured.", channels: [] },
      503,
    );
  }

  const chRes = await callSupabaseRest(
    supa,
    `track_b_channel_profiles?select=${CHANNEL_SELECT_COLUMNS}&is_active=eq.true&order=created_at.asc`,
    { method: "GET", apiKey: readKey, fetchImpl },
  );
  if (!chRes.ok) {
    return jsonResponse(
      { ok: false, error: chRes.error, channels: [] },
      502,
    );
  }

  const counts = new Map<string, number>();
  try {
    const epRes = await callSupabaseRest(
      supa,
      "track_b_episodes?select=id,channel_id&channel_id=not.is.null",
      { method: "GET", apiKey: readKey, fetchImpl },
    );
    if (epRes.ok && Array.isArray(epRes.data)) {
      for (const ep of epRes.data as Array<Record<string, unknown>>) {
        const cid = typeof ep.channel_id === "string" ? ep.channel_id.trim() : "";
        if (cid) {
          counts.set(cid, (counts.get(cid) || 0) + 1);
        }
      }
    }
  } catch {
    // Graceful count fallback when channel_id column or read fails
  }

  const rawChannels = Array.isArray(chRes.data)
    ? (chRes.data as Array<Record<string, unknown>>)
    : [];
  const channels = rawChannels.map((row) => {
    const rowId = typeof row.id === "string" ? row.id : "";
    return {
      ...row,
      episode_count: counts.get(rowId) || 0,
    };
  });

  return jsonResponse({ ok: true, channels }, 200);
}

async function handleCreateChannel(
  body: Record<string, unknown>,
  env: unknown,
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<Response> {
  if (!isValidChannelSlug(body.slug)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid slug: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 2-80).",
      },
      400,
    );
  }

  const name = cleanText(body.name, 120);
  if (name.length < 2) {
    return jsonResponse({ ok: false, error: "Invalid name: must be 2-120 characters." }, 400);
  }
  const niche = cleanText(body.niche, 400);
  if (niche.length < 3) {
    return jsonResponse({ ok: false, error: "Invalid niche: must be 3-400 characters." }, 400);
  }
  const toneStyle = cleanText(body.tone_style, 400);
  if (toneStyle.length < 3) {
    return jsonResponse(
      { ok: false, error: "Invalid tone_style: must be 3-400 characters." },
      400,
    );
  }

  const pacingProfile = cleanText(body.pacing_profile, 64) || "documentary_8_12m";
  const paletteRes = normalizeColorPalette(body.color_palette);
  if (!paletteRes.ok) {
    return jsonResponse({ ok: false, error: paletteRes.error }, 400);
  }

  const voiceEngine =
    body.default_voice_engine === undefined || body.default_voice_engine === ""
      ? "kokoro"
      : String(body.default_voice_engine).trim();
  if (!VALID_VOICE_ENGINES.has(voiceEngine)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid default_voice_engine: must be kokoro, edge_andrew, or ab_compare.",
      },
      400,
    );
  }

  const durRes = parseDurationSec(body.default_target_duration_sec, 600);
  if (!durRes.ok) {
    return jsonResponse({ ok: false, error: durRes.error }, 400);
  }

  const rulesRes = normalizeLearnedRules(body.learned_rules);
  if (!rulesRes.ok) {
    return jsonResponse({ ok: false, error: rulesRes.error }, 400);
  }

  let isActive = true;
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== "boolean") {
      return jsonResponse({ ok: false, error: "Invalid is_active: must be a boolean." }, 400);
    }
    isActive = body.is_active;
  }

  const supa = resolveSupabaseServiceEnv(env);
  const nowIso = new Date().toISOString();
  const insertRes = await callSupabaseRest(supa, "track_b_channel_profiles", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: {
      slug: body.slug,
      name,
      niche,
      tone_style: toneStyle,
      pacing_profile: pacingProfile,
      color_palette: paletteRes.value,
      default_voice_engine: voiceEngine,
      default_target_duration_sec: durRes.value,
      learned_rules: rulesRes.value,
      is_active: isActive,
      updated_at: nowIso,
    },
    fetchImpl,
    extraSecrets,
  });

  if (!insertRes.ok) {
    const isDuplicate =
      insertRes.status === 409 || /duplicate key|already exists/i.test(insertRes.error || "");
    return jsonResponse(
      { ok: false, error: insertRes.error || "Failed to create channel profile." },
      isDuplicate ? 409 : 502,
    );
  }

  const rows = Array.isArray(insertRes.data)
    ? (insertRes.data as Array<Record<string, unknown>>)
    : [];
  const channel = rows[0] ? { ...rows[0], episode_count: 0 } : null;
  return jsonResponse({ ok: true, channel }, 201);
}

async function handlePatchChannel(
  body: Record<string, unknown>,
  env: unknown,
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<Response> {
  let filterQuery = "";
  if (typeof body.id === "string" && body.id.trim()) {
    const cid = body.id.trim();
    if (!UUID_RE.test(cid)) {
      return jsonResponse({ ok: false, error: "Invalid channel id: expected UUID." }, 400);
    }
    filterQuery = `id=eq.${encodeURIComponent(cid)}`;
  } else if (body.slug !== undefined) {
    if (!isValidChannelSlug(body.slug)) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid slug: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 2-80).",
        },
        400,
      );
    }
    filterQuery = `slug=eq.${encodeURIComponent(body.slug)}`;
  } else {
    return jsonResponse(
      { ok: false, error: "Either id (UUID) or slug is required for PATCH." },
      400,
    );
  }

  const patchBody: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = cleanText(body.name, 120);
    if (name.length < 2) {
      return jsonResponse({ ok: false, error: "Invalid name: must be 2-120 characters." }, 400);
    }
    patchBody.name = name;
  }
  if (body.niche !== undefined) {
    const niche = cleanText(body.niche, 400);
    if (niche.length < 3) {
      return jsonResponse({ ok: false, error: "Invalid niche: must be 3-400 characters." }, 400);
    }
    patchBody.niche = niche;
  }
  if (body.tone_style !== undefined) {
    const toneStyle = cleanText(body.tone_style, 400);
    if (toneStyle.length < 3) {
      return jsonResponse(
        { ok: false, error: "Invalid tone_style: must be 3-400 characters." },
        400,
      );
    }
    patchBody.tone_style = toneStyle;
  }
  if (body.pacing_profile !== undefined) {
    const pacing = cleanText(body.pacing_profile, 64);
    if (!pacing) {
      return jsonResponse({ ok: false, error: "Invalid pacing_profile." }, 400);
    }
    patchBody.pacing_profile = pacing;
  }
  if (body.color_palette !== undefined) {
    const paletteRes = normalizeColorPalette(body.color_palette);
    if (!paletteRes.ok) {
      return jsonResponse({ ok: false, error: paletteRes.error }, 400);
    }
    patchBody.color_palette = paletteRes.value;
  }
  if (body.default_voice_engine !== undefined) {
    const voiceEngine = String(body.default_voice_engine || "").trim();
    if (!VALID_VOICE_ENGINES.has(voiceEngine)) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid default_voice_engine: must be kokoro, edge_andrew, or ab_compare.",
        },
        400,
      );
    }
    patchBody.default_voice_engine = voiceEngine;
  }
  if (body.default_target_duration_sec !== undefined) {
    const durRes = parseDurationSec(body.default_target_duration_sec, 600);
    if (!durRes.ok) {
      return jsonResponse({ ok: false, error: durRes.error }, 400);
    }
    patchBody.default_target_duration_sec = durRes.value;
  }
  if (body.learned_rules !== undefined) {
    const rulesRes = normalizeLearnedRules(body.learned_rules);
    if (!rulesRes.ok) {
      return jsonResponse({ ok: false, error: rulesRes.error }, 400);
    }
    patchBody.learned_rules = rulesRes.value;
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== "boolean") {
      return jsonResponse({ ok: false, error: "Invalid is_active: must be a boolean." }, 400);
    }
    patchBody.is_active = body.is_active;
  }

  if (Object.keys(patchBody).length === 0) {
    return jsonResponse({ ok: false, error: "No valid channel fields supplied to update." }, 400);
  }
  patchBody.updated_at = new Date().toISOString();

  const supa = resolveSupabaseServiceEnv(env);
  const patchRes = await callSupabaseRest(
    supa,
    `track_b_channel_profiles?${filterQuery}&select=${CHANNEL_SELECT_COLUMNS}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: patchBody,
      fetchImpl,
      extraSecrets,
    },
  );
  if (!patchRes.ok) {
    return jsonResponse(
      { ok: false, error: patchRes.error || "Failed to update channel profile." },
      502,
    );
  }

  const rows = Array.isArray(patchRes.data)
    ? (patchRes.data as Array<Record<string, unknown>>)
    : [];
  if (rows.length === 0) {
    return jsonResponse({ ok: false, error: "Channel profile not found." }, 404);
  }

  return jsonResponse({ ok: true, channel: rows[0] }, 200);
}

/**
 * Handle GET/POST/PATCH /api/track-b/channels requests.
 */
export async function handleChannelsRequest(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method === "GET") {
    return handleGetChannels(env, fetchImpl);
  }

  if (request.method !== "POST" && request.method !== "PATCH") {
    return jsonResponse(
      { ok: false, error: "Method Not Allowed. Use GET, POST, or PATCH." },
      405,
      { Allow: "GET, POST, PATCH" },
    );
  }

  const providedPassphrase = getRequestHeader(request, "X-Track-B-Passphrase") || "";
  const auth = await verifyPassphraseWithDbLockout(request, env, fetchImpl);
  if (!auth.ok) {
    return authFailureResponse(auth);
  }

  const parsed = await readJsonObjectBody(request);
  if (!parsed.ok) {
    return parsed.response || jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
  }

  const adminPin =
    env && typeof env === "object" && "TRACK_B_ADMIN_PIN" in env
      ? String((env as Record<string, unknown>).TRACK_B_ADMIN_PIN || "")
      : "";
  const extraSecrets = [adminPin, providedPassphrase].filter(Boolean);

  if (request.method === "POST") {
    return handleCreateChannel(parsed.body, env, fetchImpl, extraSecrets);
  }
  return handlePatchChannel(parsed.body, env, fetchImpl, extraSecrets);
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/channels.
 */
export async function onRequest(context: { request: Request; env: unknown }): Promise<Response> {
  return handleChannelsRequest(context.request, context.env, fetch);
}
