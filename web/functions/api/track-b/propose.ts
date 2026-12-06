import {
  EPISODE_SLUG_RE,
  UUID_RE,
  authFailureResponse,
  getRequestHeader,
  jsonResponse,
  readJsonObjectBody,
  resolveSupabaseServiceEnv,
  scrubSecretText,
  supabaseRestRequest,
  verifyPassphraseWithDbLockout,
} from "../../../_shared/track-b-auth.js";

type SupaRequestFn = (
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  pathAndQuery: string,
  opts?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; data?: unknown; error?: string }>;

const callSupabaseRest = supabaseRestRequest as unknown as SupaRequestFn;

type WaterfallResult = {
  ok: boolean;
  payload?: Record<string, unknown>;
  model?: string;
  error?: string;
};

export const GEMINI_MODEL_WATERFALL = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
] as const;

const PROPOSAL_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: [
    "topic",
    "episode_slug",
    "hook_preview",
    "outline_chapters",
    "critic_summary",
  ],
  properties: {
    topic: { type: "STRING" },
    episode_slug: { type: "STRING" },
    hook_preview: { type: "STRING" },
    outline_chapters: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["chapter_index", "title", "beat_summary", "key_visual"],
        properties: {
          chapter_index: { type: "INTEGER" },
          title: { type: "STRING" },
          beat_summary: { type: "STRING" },
          key_visual: { type: "STRING" },
        },
      },
    },
    critic_summary: {
      type: "OBJECT",
      required: [
        "hook_retention_critic",
        "pacing_clarity_critic",
        "ctr_packaging_critic",
        "overall_score",
      ],
      properties: {
        hook_retention_critic: { type: "STRING" },
        pacing_clarity_critic: { type: "STRING" },
        ctr_packaging_critic: { type: "STRING" },
        overall_score: { type: "INTEGER" },
      },
    },
  },
} as const;

function cleanSingleLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function extractApprovedRules(rawRules: unknown): string[] {
  if (!Array.isArray(rawRules)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawRules) {
    let text = "";
    if (typeof item === "string") {
      text = cleanSingleLine(item, 280);
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const status = String(rec.status || "").trim().toLowerCase();
      if (
        rec.approved === false ||
        status === "rejected" ||
        status === "pending" ||
        status === "archived" ||
        status === "disabled"
      ) {
        continue;
      }
      text = cleanSingleLine(
        rec.rule_en || rec.rule || rec.text || rec.description || rec.summary || "",
        280,
      );
    }
    if (text && !seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}

function sanitizeEpisodeSlug(rawSlug: string, fallbackTopic: string, takenSlugs: Set<string>): string {
  const source = rawSlug || fallbackTopic;
  let base = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
    .replace(/^-+|-+$/g, "");
  if (base.length < 2 || !EPISODE_SLUG_RE.test(base)) {
    base = "track-b-proposal";
  }
  if (!takenSlugs.has(base)) {
    return base;
  }
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base.slice(0, 68)}-${suffix}`.replace(/^-+|-+$/g, "");
    if (!takenSlugs.has(candidate) && EPISODE_SLUG_RE.test(candidate)) {
      return candidate;
    }
  }
  return `${base.slice(0, 62)}-${Date.now() % 10000}`;
}

const HEADER_GEMINI_KEY_NAME = "X-Track-B-Gemini-Key";

/**
 * Resolve Gemini API credentials in deterministic fallback order:
 * 1. Server environment vars (Track-A's GEMINI_API_KEY first, then fallbacks)
 * 2. Optional client-forwarded X-Track-B-Gemini-Key request header
 * 3. Active Gemini entries in Track-B backup vault (last-resort fallback)
 */
export async function resolveTrackBGeminiKeys(params: {
  supa: ReturnType<typeof resolveSupabaseServiceEnv>;
  env: unknown;
  request?: Request;
  fetchImpl: typeof fetch;
  extraSecrets?: string[];
}): Promise<string[]> {
  const { supa, env, request, fetchImpl, extraSecrets = [] } = params;
  const keys: string[] = [];
  const seen = new Set<string>();
  const addKey = (val: unknown) => {
    if (typeof val !== "string") return;
    const trimmed = val.trim();
    if (
      trimmed.length >= 10 &&
      trimmed.length <= 512 &&
      !/[\r\n]/.test(trimmed) &&
      !seen.has(trimmed)
    ) {
      seen.add(trimmed);
      keys.push(trimmed);
    }
  };

  if (env && typeof env === "object") {
    const rec = env as Record<string, unknown>;
    addKey(rec.GEMINI_API_KEY);
    addKey(rec.GEMINI_API_KEY_2);
    addKey(rec.GEMINI_API_KEY_3);
    addKey(rec.GOOGLE_API_KEY);
    addKey(rec.VITE_GEMINI_API_KEY);
  }

  if (request) {
    addKey(getRequestHeader(request, HEADER_GEMINI_KEY_NAME));
  }

  if (supa.configured) {
    try {
      const vaultRes = await callSupabaseRest(
        supa,
        "track_b_vault?select=secret_value,priority,is_active&provider=eq.gemini&is_active=eq.true&order=priority.asc",
        { method: "GET", fetchImpl, extraSecrets: [...extraSecrets, ...keys] },
      );
      if (vaultRes.ok && Array.isArray(vaultRes.data)) {
        for (const row of vaultRes.data as Array<Record<string, unknown>>) {
          addKey(row.secret_value);
        }
      }
    } catch {
      // Preserve any already-resolved server env or header keys if vault is unavailable
    }
  }

  return keys;
}

function buildThreeCriticPrompt(params: {
  channel: Record<string, unknown>;
  approvedRules: string[];
  recentTopics: string[];
  optionalSeed: string;
}): string {
  const { channel, approvedRules, recentTopics, optionalSeed } = params;
  const durationSec = Number(channel.default_target_duration_sec || 600);
  const rulesBlock =
    approvedRules.length > 0
      ? approvedRules.map((r, i) => `  ${i + 1}. ${r}`).join("\n")
      : "  - None specified.";
  const avoidBlock =
    recentTopics.length > 0
      ? recentTopics.map((t) => `  - ${t}`).join("\n")
      : "  - None yet.";

  return [
    "You are an Executive Documentary Showrunner running a 3-Critic Pass to output ONE refined YouTube documentary proposal.",
    "",
    "Channel Profile:",
    `- Name: ${String(channel.name || "")} (${String(channel.slug || "")})`,
    `- Niche: ${String(channel.niche || "")}`,
    `- Tone & Style: ${String(channel.tone_style || "")}`,
    `- Pacing Profile: ${String(channel.pacing_profile || "documentary_8_12m")}`,
    `- Target Duration: ${durationSec} seconds (~${Math.round((durationSec / 60) * 155)} spoken words)`,
    optionalSeed ? `- User Topic Seed: ${optionalSeed}` : "- User Topic Seed: (auto-pick highest curiosity gap in channel niche)",
    "",
    "Approved Channel Learned Rules (MANDATORY):",
    rulesBlock,
    "",
    "Recently Covered Topics (STRICTLY DO NOT REPEAT OR CLOSELY PARAPHRASE):",
    avoidBlock,
    "",
    "Internal 3-Critic Refinement Protocol (execute before finalizing JSON):",
    "1. Hook & Retention Critic: Stress-test the 0-30s premise for an undeniable cognitive/causal paradox; sharpen hook_preview into 2 punchy spoken sentences.",
    "2. Pacing & Clarity Critic: Structure 6 to 8 tight chronological/causal chapters suited for an 8-12 minute documentary, avoiding filler and matching channel tone.",
    "3. CTR & Visual Packaging Critic: Craft a high-CTR, specific documentary topic (<=120 chars), a clean URL slug matching ^[a-z0-9]+(?:-[a-z0-9]+)*$, and concrete visual centerpiece per chapter.",
    "",
    "Return ONLY valid JSON matching the requested schema.",
  ].join("\n");
}

function parseGeminiProposalPayload(text: string): Record<string, unknown> | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      typeof parsed.topic === "string" &&
      typeof parsed.hook_preview === "string" &&
      Array.isArray(parsed.outline_chapters) &&
      parsed.outline_chapters.length > 0 &&
      parsed.critic_summary &&
      typeof parsed.critic_summary === "object"
    ) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

async function runGeminiWaterfall(params: {
  prompt: string;
  apiKeys: string[];
  fetchImpl: typeof fetch;
  extraSecrets: string[];
}): Promise<WaterfallResult> {
  const { prompt, apiKeys, fetchImpl, extraSecrets } = params;
  const allSecrets = [...extraSecrets, ...apiKeys].filter(Boolean);
  let lastError = "All Gemini models and keys failed.";

  for (const model of GEMINI_MODEL_WATERFALL) {
    for (const apiKey of apiKeys) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.7,
              responseMimeType: "application/json",
              responseSchema: PROPOSAL_RESPONSE_SCHEMA,
            },
          }),
        });

        if (!res.ok) {
          const errRaw = await res.text().catch(() => "");
          lastError = scrubSecretText(
            `Gemini ${model} failed (HTTP ${res.status}): ${errRaw.slice(0, 220)}`,
            allSecrets,
          );
          continue;
        }

        const data = (await res.json()) as Record<string, unknown>;
        const candidates = Array.isArray(data.candidates) ? data.candidates : [];
        const first =
          candidates[0] && typeof candidates[0] === "object"
            ? (candidates[0] as Record<string, unknown>)
            : null;
        const content =
          first?.content && typeof first.content === "object"
            ? (first.content as Record<string, unknown>)
            : null;
        const parts = Array.isArray(content?.parts) ? content.parts : [];
        const rawText = parts
          .map((p) =>
            p && typeof p === "object" && typeof (p as Record<string, unknown>).text === "string"
              ? String((p as Record<string, unknown>).text)
              : "",
          )
          .join("");

        const parsed = parseGeminiProposalPayload(rawText);
        if (!parsed) {
          lastError = `Gemini ${model} returned malformed structured proposal JSON.`;
          continue;
        }
        return { ok: true, payload: parsed, model };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = scrubSecretText(
          `Gemini ${model} network error: ${msg}`,
          allSecrets,
        );
      }
    }
  }

  return { ok: false, error: lastError };
}

async function handleGetProposals(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const supa = resolveSupabaseServiceEnv(env);
  const readKey = supa.serviceRoleKey || supa.anonKey;
  if (!supa.url || !readKey) {
    return jsonResponse(
      { ok: false, error: "Supabase credentials are not configured.", proposals: [] },
      503,
    );
  }

  const reqUrl = new URL(request.url);
  const channelIdParam = (reqUrl.searchParams.get("channel_id") || "").trim();
  let query =
    "track_b_proposals?select=id,channel_id,topic,episode_slug,hook_preview,outline_chapters,critic_summary,status,created_at&order=created_at.desc&limit=30";
  if (channelIdParam) {
    if (!UUID_RE.test(channelIdParam)) {
      return jsonResponse({ ok: false, error: "Invalid channel_id filter." }, 400);
    }
    query = `track_b_proposals?select=id,channel_id,topic,episode_slug,hook_preview,outline_chapters,critic_summary,status,created_at&channel_id=eq.${encodeURIComponent(channelIdParam)}&order=created_at.desc&limit=30`;
  }

  const res = await callSupabaseRest(supa, query, {
    method: "GET",
    apiKey: readKey,
    fetchImpl,
  });
  if (!res.ok) {
    return jsonResponse({ ok: false, error: res.error, proposals: [] }, 502);
  }
  return jsonResponse(
    { ok: true, proposals: Array.isArray(res.data) ? res.data : [] },
    200,
  );
}

/**
 * Handle GET/POST /api/track-b/propose requests.
 */
export async function handleProposeRequest(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method === "GET") {
    return handleGetProposals(request, env, fetchImpl);
  }

  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method Not Allowed. Use GET or POST." },
      405,
      { Allow: "GET, POST" },
    );
  }

  const providedPassphrase = getRequestHeader(request, "X-Track-B-Passphrase") || "";
  const headerGeminiKey = getRequestHeader(request, HEADER_GEMINI_KEY_NAME) || "";
  const auth = await verifyPassphraseWithDbLockout(request, env, fetchImpl);
  if (!auth.ok) {
    return authFailureResponse(auth);
  }

  const parsed = await readJsonObjectBody(request);
  if (!parsed.ok) {
    return parsed.response || jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
  }
  const { body } = parsed;

  const channelId = typeof body.channel_id === "string" ? body.channel_id.trim() : "";
  if (!UUID_RE.test(channelId)) {
    return jsonResponse({ ok: false, error: "Invalid channel_id: expected UUID." }, 400);
  }
  const optionalSeed = cleanSingleLine(body.optional_seed, 300);

  const supa = resolveSupabaseServiceEnv(env);
  const adminPin =
    env && typeof env === "object" && "TRACK_B_ADMIN_PIN" in env
      ? String((env as Record<string, unknown>).TRACK_B_ADMIN_PIN || "")
      : "";
  const baseSecrets = [adminPin, providedPassphrase, headerGeminiKey].filter(Boolean);

  // 1. Load target channel profile
  const chRes = await callSupabaseRest(
    supa,
    `track_b_channel_profiles?select=id,slug,name,niche,tone_style,pacing_profile,color_palette,default_voice_engine,default_target_duration_sec,learned_rules,is_active&id=eq.${encodeURIComponent(channelId)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets: baseSecrets },
  );
  if (!chRes.ok) {
    return jsonResponse({ ok: false, error: chRes.error }, 502);
  }
  const chRows = Array.isArray(chRes.data)
    ? (chRes.data as Array<Record<string, unknown>>)
    : [];
  if (chRows.length === 0) {
    return jsonResponse({ ok: false, error: "Channel profile not found." }, 404);
  }
  const channel = chRows[0];
  const approvedRules = extractApprovedRules(channel.learned_rules);

  // 2. Load recent episodes + proposals to prevent repeat topics/slugs
  const recentTopics: string[] = [];
  const seenTopics = new Set<string>();
  const takenSlugs = new Set<string>();

  const epRes = await callSupabaseRest(
    supa,
    `track_b_episodes?select=topic,slug,channel_id&order=created_at.desc&limit=30`,
    { method: "GET", fetchImpl, extraSecrets: baseSecrets },
  );
  if (epRes.ok && Array.isArray(epRes.data)) {
    for (const ep of epRes.data as Array<Record<string, unknown>>) {
      const sl = typeof ep.slug === "string" ? ep.slug.trim() : "";
      if (sl) takenSlugs.add(sl);
      const tp = cleanSingleLine(ep.topic, 180);
      if (tp && !seenTopics.has(tp.toLowerCase())) {
        seenTopics.add(tp.toLowerCase());
        recentTopics.push(tp);
      }
    }
  }

  const propRes = await callSupabaseRest(
    supa,
    `track_b_proposals?select=topic,episode_slug&channel_id=eq.${encodeURIComponent(channelId)}&order=created_at.desc&limit=15`,
    { method: "GET", fetchImpl, extraSecrets: baseSecrets },
  );
  if (propRes.ok && Array.isArray(propRes.data)) {
    for (const pr of propRes.data as Array<Record<string, unknown>>) {
      const sl = typeof pr.episode_slug === "string" ? pr.episode_slug.trim() : "";
      if (sl) takenSlugs.add(sl);
      const tp = cleanSingleLine(pr.topic, 180);
      if (tp && !seenTopics.has(tp.toLowerCase())) {
        seenTopics.add(tp.toLowerCase());
        recentTopics.push(tp);
      }
    }
  }

  // 3. Resolve Gemini keys (server env -> optional header -> track_b_vault) & run 3-Critic waterfall
  const geminiKeys = await resolveTrackBGeminiKeys({
    supa,
    env,
    request,
    fetchImpl,
    extraSecrets: baseSecrets,
  });
  if (geminiKeys.length === 0) {
    return jsonResponse(
      {
        ok: false,
        error:
          "No Gemini API credentials configured in server env (GEMINI_API_KEY), request header, or track_b_vault.",
      },
      503,
    );
  }

  const prompt = buildThreeCriticPrompt({
    channel,
    approvedRules,
    recentTopics: recentTopics.slice(0, 20),
    optionalSeed,
  });

  const genResult = await runGeminiWaterfall({
    prompt,
    apiKeys: geminiKeys,
    fetchImpl,
    extraSecrets: baseSecrets,
  });
  if (!genResult.ok || !genResult.payload) {
    return jsonResponse({ ok: false, error: genResult.error || "Proposal generation failed." }, 502);
  }

  const rawProposal = genResult.payload;
  const cleanTopic = cleanSingleLine(rawProposal.topic, 220);
  const cleanSlug = sanitizeEpisodeSlug(
    String(rawProposal.episode_slug || ""),
    cleanTopic,
    takenSlugs,
  );
  const cleanHook = cleanSingleLine(rawProposal.hook_preview, 600);
  const outlineChapters = Array.isArray(rawProposal.outline_chapters)
    ? rawProposal.outline_chapters.slice(0, 12)
    : [];
  const criticSummary =
    rawProposal.critic_summary && typeof rawProposal.critic_summary === "object"
      ? rawProposal.critic_summary
      : {};

  // 4. Persist proposal row into track_b_proposals
  const insertRes = await callSupabaseRest(supa, "track_b_proposals", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: {
      channel_id: channelId,
      topic: cleanTopic,
      episode_slug: cleanSlug,
      hook_preview: cleanHook,
      outline_chapters: outlineChapters,
      critic_summary: criticSummary,
      status: "pending_approval",
    },
    fetchImpl,
    extraSecrets: [...baseSecrets, ...geminiKeys],
  });

  if (!insertRes.ok) {
    return jsonResponse(
      { ok: false, error: insertRes.error || "Failed to persist proposal." },
      502,
    );
  }

  const savedRows = Array.isArray(insertRes.data) ? insertRes.data : [];
  const savedProposal = savedRows[0] || {
    channel_id: channelId,
    topic: cleanTopic,
    episode_slug: cleanSlug,
    hook_preview: cleanHook,
    outline_chapters: outlineChapters,
    critic_summary: criticSummary,
    status: "pending_approval",
  };

  return jsonResponse(
    {
      ok: true,
      proposal: savedProposal,
      model_used: genResult.model,
      channel: {
        id: channel.id,
        slug: channel.slug,
        name: channel.name,
      },
    },
    201,
  );
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/propose.
 */
export async function onRequest(context: { request: Request; env: unknown }): Promise<Response> {
  return handleProposeRequest(context.request, context.env, fetch);
}
