import {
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

export const GEMINI_MODEL_WATERFALL = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3-flash-preview",
] as const;

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_CHANNEL_LEARNED_RULES = 20;

const VALID_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const VALID_RULE_CATEGORIES = new Set(["hook", "pacing", "visuals", "packaging"]);
const VALID_RULE_CONFIDENCE = new Set(["high", "medium"]);

const REVIEW_SELECT_COLUMNS = [
  "id",
  "episode_id",
  "channel_id",
  "extracted_metrics",
  "summary_ar",
  "proposed_rules",
  "approved_rule_ids",
  "status",
  "created_at",
  "reviewed_at",
].join(",");

export interface ExtractedMetrics {
  ctr_percent: number | null;
  avg_retention_percent: number | null;
  avg_view_duration: string | null;
  spike_moments: string[];
  drop_off_moments: string[];
}

export interface ProposedRule {
  id: string;
  title_ar: string;
  rule_en: string;
  category: "hook" | "pacing" | "visuals" | "packaging";
  confidence: "high" | "medium";
}

interface NormalizedAnalyticsInsight {
  extracted_metrics: ExtractedMetrics;
  summary_ar: string;
  proposed_rules: ProposedRule[];
}

interface StoredLearnedRule {
  rule_en: string;
  title_ar: string;
  category: "hook" | "pacing" | "visuals" | "packaging";
  source_episode_id: string;
  approved_at: string;
}

type WaterfallResult = {
  ok: boolean;
  payload?: NormalizedAnalyticsInsight;
  model?: string;
  error?: string;
};

const ANALYTICS_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: ["extracted_metrics", "summary_ar", "proposed_rules"],
  properties: {
    extracted_metrics: {
      type: "OBJECT",
      required: [
        "ctr_percent",
        "avg_retention_percent",
        "avg_view_duration",
        "spike_moments",
        "drop_off_moments",
      ],
      properties: {
        ctr_percent: { type: "NUMBER", nullable: true },
        avg_retention_percent: { type: "NUMBER", nullable: true },
        avg_view_duration: { type: "STRING", nullable: true },
        spike_moments: { type: "ARRAY", items: { type: "STRING" } },
        drop_off_moments: { type: "ARRAY", items: { type: "STRING" } },
      },
    },
    summary_ar: { type: "STRING" },
    proposed_rules: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["id", "title_ar", "rule_en", "category", "confidence"],
        properties: {
          id: { type: "STRING" },
          title_ar: { type: "STRING" },
          rule_en: { type: "STRING" },
          category: {
            type: "STRING",
            enum: ["hook", "pacing", "visuals", "packaging"],
          },
          confidence: {
            type: "STRING",
            enum: ["high", "medium"],
          },
        },
      },
    },
  },
} as const;

function cleanSingleLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function cleanMultilineText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLen);
}

function normalizeRuleKey(rawRule: string): string {
  return rawRule.replace(/\s+/g, " ").trim().toLowerCase();
}

function parseFiniteNumberOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "boolean") return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100) / 100;
}

function normalizeStringArray(raw: unknown, maxItems = 10, maxItemLen = 220): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const cleaned = cleanSingleLine(item, maxItemLen);
    if (cleaned && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      out.push(cleaned);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function parseAndValidateBase64Image(
  rawInput: unknown,
  expectedMime: string,
): { ok: true; cleanBase64: string; decodedBytes: number } | { ok: false; status: number; error: string } {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return {
      ok: false,
      status: 400,
      error: "image_base64 is required and must be a non-empty string.",
    };
  }

  let working = rawInput.trim();
  if (/^data:/i.test(working)) {
    const dataUriMatch = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(working);
    if (!dataUriMatch) {
      return {
        ok: false,
        status: 400,
        error: "Invalid data URI format in image_base64.",
      };
    }
    const uriMime = dataUriMatch[1].trim().toLowerCase();
    if (!VALID_MIME_TYPES.has(uriMime)) {
      return {
        ok: false,
        status: 400,
        error: `Unsupported data URI mime type '${uriMime}'. Expected image/png, image/jpeg, or image/webp.`,
      };
    }
    working = dataUriMatch[2];
  }

  const cleanBase64 = working.replace(/\s+/g, "");
  if (!cleanBase64) {
    return { ok: false, status: 400, error: "image_base64 payload is empty." };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid base64 characters in image_base64.",
    };
  }

  const maxBase64Chars = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
  if (cleanBase64.length > maxBase64Chars + 4) {
    return {
      ok: false,
      status: 413,
      error: `Image payload exceeds maximum decoded size of ${MAX_IMAGE_BYTES} bytes (4 MB).`,
    };
  }

  let decodedBinary: string;
  try {
    decodedBinary = atob(cleanBase64);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed base64 encoding in image_base64.",
    };
  }

  const decodedBytes = decodedBinary.length;
  if (decodedBytes === 0) {
    return { ok: false, status: 400, error: "Decoded image cannot be empty." };
  }
  if (decodedBytes > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Decoded image size (${decodedBytes} bytes) exceeds 4 MB limit (${MAX_IMAGE_BYTES} bytes).`,
    };
  }

  // Ensure expectedMime stays referenced for clear contract semantics
  if (!VALID_MIME_TYPES.has(expectedMime)) {
    return {
      ok: false,
      status: 400,
      error: "Invalid mime_type: must be image/png, image/jpeg, or image/webp.",
    };
  }

  return { ok: true, cleanBase64, decodedBytes };
}

async function collectGeminiApiKeys(
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  env: unknown,
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<string[]> {
  const keys: string[] = [];
  const seen = new Set<string>();
  const addKey = (val: unknown) => {
    if (typeof val !== "string") return;
    const trimmed = val.trim();
    if (trimmed.length >= 10 && !seen.has(trimmed)) {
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
  }

  if (supa.configured) {
    const vaultRes = await callSupabaseRest(
      supa,
      "track_b_vault?select=secret_value,priority,is_active&provider=eq.gemini&is_active=eq.true&order=priority.asc",
      { method: "GET", fetchImpl, extraSecrets },
    );
    if (vaultRes.ok && Array.isArray(vaultRes.data)) {
      for (const row of vaultRes.data as Array<Record<string, unknown>>) {
        addKey(row.secret_value);
      }
    }
  }

  return keys;
}

function buildEpisodeChaptersSummary(episode: Record<string, unknown>): string {
  const rawChaptersTxt =
    typeof episode.chapters_txt === "string" ? episode.chapters_txt.trim() : "";
  if (rawChaptersTxt) {
    return cleanMultilineText(rawChaptersTxt, 1600);
  }

  const pkg =
    episode.packaging_kit && typeof episode.packaging_kit === "object"
      ? (episode.packaging_kit as Record<string, unknown>)
      : null;
  if (pkg && Array.isArray(pkg.youtube_chapters) && pkg.youtube_chapters.length > 0) {
    const lines: string[] = [];
    for (const ch of pkg.youtube_chapters.slice(0, 16)) {
      if (ch && typeof ch === "object") {
        const rec = ch as Record<string, unknown>;
        const ts = cleanSingleLine(rec.timestamp_mmss, 16);
        const title = cleanSingleLine(rec.title, 120);
        if (title) {
          lines.push(ts ? `${ts} ${title}` : title);
        }
      }
    }
    if (lines.length > 0) return lines.join("\n");
  }

  const manifest =
    episode.master_manifest && typeof episode.master_manifest === "object"
      ? (episode.master_manifest as Record<string, unknown>)
      : null;
  if (manifest && Array.isArray(manifest.chapters) && manifest.chapters.length > 0) {
    const lines: string[] = [];
    for (const ch of manifest.chapters.slice(0, 16)) {
      if (ch && typeof ch === "object") {
        const rec = ch as Record<string, unknown>;
        const title = cleanSingleLine(rec.title, 120);
        if (title) lines.push(title);
      }
    }
    if (lines.length > 0) return lines.join("\n");
  }

  return "(chapters not yet recorded)";
}

function buildAnalyticsVisionPrompt(params: {
  episode: Record<string, unknown>;
  channel: Record<string, unknown> | null;
}): string {
  const { episode, channel } = params;
  const chaptersSummary = buildEpisodeChaptersSummary(episode);
  const durationSec = Number(episode.target_duration_sec || 0);
  const channelLine = channel
    ? `${cleanSingleLine(channel.name, 100)} (${cleanSingleLine(channel.slug, 80)}) — Niche: ${cleanSingleLine(channel.niche, 260)}`
    : "Standalone Track-B documentary episode";

  return [
    "You are a senior YouTube Documentary Retention & Packaging Analyst.",
    "Inspect the attached YouTube Studio 48-hour analytics screenshot carefully.",
    "",
    "Episode Context:",
    `- Slug: ${cleanSingleLine(episode.slug, 80)}`,
    `- Topic: ${cleanSingleLine(episode.topic, 240)}`,
    durationSec > 0 ? `- Target Duration: ${durationSec}s` : "- Target Duration: unknown",
    `- Channel: ${channelLine}`,
    "- Episode Chapters:",
    chaptersSummary,
    "",
    "Instructions:",
    "1. Read all visible figures and visual curve features from the screenshot: Click-Through Rate (ctr_percent), Average percentage viewed (avg_retention_percent), Average view duration (avg_view_duration, e.g. '4:18'), intro drop-off (0-30s), retention spikes (spike_moments), and retention dips (drop_off_moments). Use null for any numeric/text metric not clearly visible in the image.",
    "2. Write `summary_ar`: a clear, short, everyday Arabic diagnosis (2 to 4 sentences) explaining in simple non-technical language why viewers clicked or skipped, where they stayed engaged, and where they left. Avoid English buzzwords or technical jargon.",
    "3. Propose 1 to 3 concrete, actionable production rules in `proposed_rules`, each with:",
    "   - `id`: short unique identifier (e.g. 'rule-1', 'rule-2')",
    "   - `title_ar`: short Arabic headline for the creator review card",
    "   - `rule_en`: specific, actionable English directive that future script/visual AI prompts can obey directly",
    "   - `category`: one of 'hook' | 'pacing' | 'visuals' | 'packaging'",
    "   - `confidence`: 'high' | 'medium'",
    "",
    "Return ONLY valid JSON matching the requested schema.",
  ].join("\n");
}

function parseAndNormalizeAnalyticsPayload(rawText: string): NormalizedAnalyticsInsight | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const rec = parsed as Record<string, unknown>;
  const rawMetrics = rec.extracted_metrics;
  if (!rawMetrics || typeof rawMetrics !== "object" || Array.isArray(rawMetrics)) {
    return null;
  }
  const metricsObj = rawMetrics as Record<string, unknown>;

  const extracted_metrics: ExtractedMetrics = {
    ctr_percent: parseFiniteNumberOrNull(metricsObj.ctr_percent),
    avg_retention_percent: parseFiniteNumberOrNull(metricsObj.avg_retention_percent),
    avg_view_duration: cleanSingleLine(metricsObj.avg_view_duration, 40) || null,
    spike_moments: normalizeStringArray(metricsObj.spike_moments, 10, 220),
    drop_off_moments: normalizeStringArray(metricsObj.drop_off_moments, 10, 220),
  };

  const summary_ar = cleanMultilineText(rec.summary_ar, 1500);
  if (!summary_ar) {
    return null;
  }

  if (!Array.isArray(rec.proposed_rules) || rec.proposed_rules.length === 0) {
    return null;
  }

  const proposed_rules: ProposedRule[] = [];
  const usedIds = new Set<string>();
  const seenRuleEn = new Set<string>();

  for (let i = 0; i < rec.proposed_rules.length && proposed_rules.length < 3; i += 1) {
    const item = rec.proposed_rules[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const ruleRec = item as Record<string, unknown>;
    const title_ar = cleanSingleLine(ruleRec.title_ar, 160);
    const rule_en = cleanSingleLine(ruleRec.rule_en, 320);
    if (!title_ar || !rule_en) continue;

    const normKey = normalizeRuleKey(rule_en);
    if (seenRuleEn.has(normKey)) continue;
    seenRuleEn.add(normKey);

    let id = cleanSingleLine(ruleRec.id, 64).replace(/[^a-zA-Z0-9_-]/g, "-") || `rule-${i + 1}`;
    if (usedIds.has(id)) {
      id = `${id.slice(0, 56)}-${i + 1}`;
    }
    usedIds.add(id);

    const rawCat = String(ruleRec.category || "").trim().toLowerCase();
    const category = (VALID_RULE_CATEGORIES.has(rawCat)
      ? rawCat
      : "pacing") as ProposedRule["category"];

    const rawConf = String(ruleRec.confidence || "").trim().toLowerCase();
    const confidence = (VALID_RULE_CONFIDENCE.has(rawConf)
      ? rawConf
      : "medium") as ProposedRule["confidence"];

    proposed_rules.push({
      id,
      title_ar,
      rule_en,
      category,
      confidence,
    });
  }

  if (proposed_rules.length === 0) {
    return null;
  }

  return {
    extracted_metrics,
    summary_ar,
    proposed_rules,
  };
}

async function runGeminiVisionWaterfall(params: {
  prompt: string;
  mimeType: string;
  cleanBase64: string;
  apiKeys: string[];
  fetchImpl: typeof fetch;
  extraSecrets: string[];
}): Promise<WaterfallResult> {
  const { prompt, mimeType, cleanBase64, apiKeys, fetchImpl, extraSecrets } = params;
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
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: cleanBase64,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.25,
              responseMimeType: "application/json",
              responseSchema: ANALYTICS_RESPONSE_SCHEMA,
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
          .filter((p) => {
            if (!p || typeof p !== "object") return false;
            const partRec = p as Record<string, unknown>;
            return !partRec.thought && typeof partRec.text === "string";
          })
          .map((p) => String((p as Record<string, unknown>).text))
          .join("");

        const parsed = parseAndNormalizeAnalyticsPayload(rawText);
        if (!parsed) {
          lastError = `Gemini ${model} returned malformed structured analytics JSON.`;
          continue;
        }
        return { ok: true, payload: parsed, model };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = scrubSecretText(`Gemini ${model} network error: ${msg}`, allSecrets);
      }
    }
  }

  return { ok: false, error: lastError };
}

function extractRuleTextFromUnknown(item: unknown): string {
  if (typeof item === "string") {
    return cleanSingleLine(item, 320);
  }
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const rec = item as Record<string, unknown>;
    return cleanSingleLine(
      rec.rule_en || rec.rule || rec.text || rec.description || rec.summary || "",
      320,
    );
  }
  return "";
}

function mergeChannelLearnedRules(
  existingRaw: unknown,
  newlyApproved: StoredLearnedRule[],
): unknown[] {
  const merged: unknown[] = [];
  const keyToIndex = new Map<string, number>();

  const appendOrRefresh = (entry: unknown, ruleText: string) => {
    const key = normalizeRuleKey(ruleText);
    if (!key) return;
    if (keyToIndex.has(key)) {
      const oldIdx = keyToIndex.get(key)!;
      merged.splice(oldIdx, 1);
      keyToIndex.clear();
      merged.forEach((existingEntry, idx) => {
        const existingText = extractRuleTextFromUnknown(existingEntry);
        if (existingText) keyToIndex.set(normalizeRuleKey(existingText), idx);
      });
    }
    keyToIndex.set(key, merged.length);
    merged.push(entry);
  };

  if (Array.isArray(existingRaw)) {
    for (const item of existingRaw) {
      const text = extractRuleTextFromUnknown(item);
      if (text) {
        appendOrRefresh(item, text);
      }
    }
  }

  for (const newRule of newlyApproved) {
    appendOrRefresh(newRule, newRule.rule_en);
  }

  if (merged.length > MAX_CHANNEL_LEARNED_RULES) {
    return merged.slice(-MAX_CHANNEL_LEARNED_RULES);
  }
  return merged;
}

async function handleGetReviews(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const supa = resolveSupabaseServiceEnv(env);
  const readKey = supa.serviceRoleKey || supa.anonKey;
  if (!supa.url || !readKey) {
    return jsonResponse(
      { ok: false, error: "Supabase credentials are not configured.", reviews: [] },
      503,
    );
  }

  const reqUrl = new URL(request.url);
  const episodeIdParam = (reqUrl.searchParams.get("episode_id") || "").trim();
  const channelIdParam = (reqUrl.searchParams.get("channel_id") || "").trim();

  const filters: string[] = [];
  if (episodeIdParam) {
    if (!UUID_RE.test(episodeIdParam)) {
      return jsonResponse({ ok: false, error: "Invalid episode_id filter." }, 400);
    }
    filters.push(`episode_id=eq.${encodeURIComponent(episodeIdParam)}`);
  }
  if (channelIdParam) {
    if (!UUID_RE.test(channelIdParam)) {
      return jsonResponse({ ok: false, error: "Invalid channel_id filter." }, 400);
    }
    filters.push(`channel_id=eq.${encodeURIComponent(channelIdParam)}`);
  }

  const filterClause = filters.length > 0 ? `&${filters.join("&")}` : "";
  const query = `track_b_analytics_reviews?select=${REVIEW_SELECT_COLUMNS}${filterClause}&order=created_at.desc&limit=50`;

  const res = await callSupabaseRest(supa, query, {
    method: "GET",
    apiKey: readKey,
    fetchImpl,
  });
  if (!res.ok) {
    return jsonResponse({ ok: false, error: res.error, reviews: [] }, 502);
  }

  return jsonResponse(
    { ok: true, reviews: Array.isArray(res.data) ? res.data : [] },
    200,
  );
}

async function handlePostScreenshotAnalysis(
  body: Record<string, unknown>,
  env: unknown,
  fetchImpl: typeof fetch,
  baseSecrets: string[],
): Promise<Response> {
  const episodeId = typeof body.episode_id === "string" ? body.episode_id.trim() : "";
  if (!UUID_RE.test(episodeId)) {
    return jsonResponse({ ok: false, error: "Invalid episode_id: expected UUID." }, 400);
  }

  let explicitChannelId = "";
  if (body.channel_id !== undefined && body.channel_id !== null && body.channel_id !== "") {
    if (typeof body.channel_id !== "string" || !UUID_RE.test(body.channel_id.trim())) {
      return jsonResponse({ ok: false, error: "Invalid channel_id: expected UUID." }, 400);
    }
    explicitChannelId = body.channel_id.trim();
  }

  const mimeType = typeof body.mime_type === "string" ? body.mime_type.trim().toLowerCase() : "";
  if (!VALID_MIME_TYPES.has(mimeType)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid mime_type: must be image/png, image/jpeg, or image/webp.",
      },
      400,
    );
  }

  const imageCheck = parseAndValidateBase64Image(body.image_base64, mimeType);
  if (!imageCheck.ok) {
    return jsonResponse({ ok: false, error: imageCheck.error }, imageCheck.status);
  }

  const supa = resolveSupabaseServiceEnv(env);

  // 1. Fetch episode context
  const epRes = await callSupabaseRest(
    supa,
    `track_b_episodes?select=id,slug,topic,channel_id,chapters_txt,packaging_kit,master_manifest,target_duration_sec,voice_engine&id=eq.${encodeURIComponent(episodeId)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets: baseSecrets },
  );
  if (!epRes.ok) {
    return jsonResponse({ ok: false, error: epRes.error || "Failed to load episode." }, 502);
  }
  const epRows = Array.isArray(epRes.data) ? (epRes.data as Array<Record<string, unknown>>) : [];
  if (epRows.length === 0) {
    return jsonResponse({ ok: false, error: "Episode not found." }, 404);
  }
  const episode = epRows[0];

  // 2. Resolve optional channel context
  let resolvedChannelId: string | null = explicitChannelId || null;
  if (!resolvedChannelId && typeof episode.channel_id === "string" && UUID_RE.test(episode.channel_id)) {
    resolvedChannelId = episode.channel_id;
  }

  let channel: Record<string, unknown> | null = null;
  if (resolvedChannelId) {
    const chRes = await callSupabaseRest(
      supa,
      `track_b_channel_profiles?select=id,slug,name,niche,tone_style,pacing_profile,learned_rules&id=eq.${encodeURIComponent(resolvedChannelId)}&limit=1`,
      { method: "GET", fetchImpl, extraSecrets: baseSecrets },
    );
    if (!chRes.ok) {
      return jsonResponse({ ok: false, error: chRes.error || "Failed to load channel profile." }, 502);
    }
    const chRows = Array.isArray(chRes.data) ? (chRes.data as Array<Record<string, unknown>>) : [];
    if (chRows.length === 0) {
      if (explicitChannelId) {
        return jsonResponse({ ok: false, error: "Channel profile not found." }, 404);
      }
      resolvedChannelId = null;
    } else {
      channel = chRows[0];
    }
  }

  // 3. Collect Gemini keys (env + track_b_vault) and analyze screenshot via Gemini Vision
  const geminiKeys = await collectGeminiApiKeys(supa, env, fetchImpl, baseSecrets);
  if (geminiKeys.length === 0) {
    return jsonResponse(
      { ok: false, error: "No Gemini API credentials configured in env or track_b_vault." },
      503,
    );
  }

  const prompt = buildAnalyticsVisionPrompt({ episode, channel });
  const visionResult = await runGeminiVisionWaterfall({
    prompt,
    mimeType,
    cleanBase64: imageCheck.cleanBase64,
    apiKeys: geminiKeys,
    fetchImpl,
    extraSecrets: baseSecrets,
  });

  if (!visionResult.ok || !visionResult.payload) {
    return jsonResponse(
      { ok: false, error: visionResult.error || "Screenshot analysis failed." },
      502,
    );
  }

  // 4. Persist structured insight into track_b_analytics_reviews (never store image bytes)
  const insertRes = await callSupabaseRest(supa, "track_b_analytics_reviews", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: {
      episode_id: episodeId,
      channel_id: resolvedChannelId,
      extracted_metrics: visionResult.payload.extracted_metrics,
      summary_ar: visionResult.payload.summary_ar,
      proposed_rules: visionResult.payload.proposed_rules,
      approved_rule_ids: [],
      status: "pending_review",
    },
    fetchImpl,
    extraSecrets: [...baseSecrets, ...geminiKeys],
  });

  if (!insertRes.ok) {
    return jsonResponse(
      { ok: false, error: insertRes.error || "Failed to save analytics review." },
      502,
    );
  }

  const savedRows = Array.isArray(insertRes.data) ? insertRes.data : [];
  const savedReview = savedRows[0] || {
    episode_id: episodeId,
    channel_id: resolvedChannelId,
    extracted_metrics: visionResult.payload.extracted_metrics,
    summary_ar: visionResult.payload.summary_ar,
    proposed_rules: visionResult.payload.proposed_rules,
    approved_rule_ids: [],
    status: "pending_review",
  };

  return jsonResponse(
    {
      ok: true,
      review: savedReview,
      model_used: visionResult.model,
      episode: {
        id: episode.id,
        slug: episode.slug,
        topic: episode.topic,
      },
      channel: channel
        ? {
            id: channel.id,
            slug: channel.slug,
            name: channel.name,
          }
        : null,
    },
    201,
  );
}

async function handlePatchDecision(
  body: Record<string, unknown>,
  env: unknown,
  fetchImpl: typeof fetch,
  baseSecrets: string[],
): Promise<Response> {
  const reviewId = typeof body.review_id === "string" ? body.review_id.trim() : "";
  if (!UUID_RE.test(reviewId)) {
    return jsonResponse({ ok: false, error: "Invalid review_id: expected UUID." }, 400);
  }

  const decision = typeof body.decision === "string" ? body.decision.trim().toLowerCase() : "";
  if (decision !== "approve" && decision !== "reject") {
    return jsonResponse(
      { ok: false, error: "Invalid decision: expected 'approve' or 'reject'." },
      400,
    );
  }

  let selectedRuleIds: string[] | null = null;
  if (body.selected_rule_ids !== undefined && body.selected_rule_ids !== null) {
    if (!Array.isArray(body.selected_rule_ids)) {
      return jsonResponse(
        { ok: false, error: "Invalid selected_rule_ids: expected an array of strings." },
        400,
      );
    }
    const cleanedIds: string[] = [];
    for (const item of body.selected_rule_ids) {
      if (typeof item !== "string" || !item.trim()) {
        return jsonResponse(
          { ok: false, error: "Invalid selected_rule_ids: every element must be a non-empty string." },
          400,
        );
      }
      cleanedIds.push(item.trim());
    }
    selectedRuleIds = cleanedIds;
  }

  const supa = resolveSupabaseServiceEnv(env);

  // 1. Load existing review
  const reviewRes = await callSupabaseRest(
    supa,
    `track_b_analytics_reviews?select=${REVIEW_SELECT_COLUMNS}&id=eq.${encodeURIComponent(reviewId)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets: baseSecrets },
  );
  if (!reviewRes.ok) {
    return jsonResponse(
      { ok: false, error: reviewRes.error || "Failed to fetch analytics review." },
      502,
    );
  }
  const reviewRows = Array.isArray(reviewRes.data)
    ? (reviewRes.data as Array<Record<string, unknown>>)
    : [];
  if (reviewRows.length === 0) {
    return jsonResponse({ ok: false, error: "Analytics review not found." }, 404);
  }
  const review = reviewRows[0];
  const channelId =
    typeof review.channel_id === "string" && UUID_RE.test(review.channel_id)
      ? review.channel_id
      : null;
  const nowIso = new Date().toISOString();

  if (decision === "reject") {
    const rejectRes = await callSupabaseRest(
      supa,
      `track_b_analytics_reviews?id=eq.${encodeURIComponent(reviewId)}&select=${REVIEW_SELECT_COLUMNS}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: {
          status: "rejected",
          approved_rule_ids: [],
          reviewed_at: nowIso,
        },
        fetchImpl,
        extraSecrets: baseSecrets,
      },
    );
    if (!rejectRes.ok) {
      return jsonResponse(
        { ok: false, error: rejectRes.error || "Failed to reject analytics review." },
        502,
      );
    }
    const updatedRows = Array.isArray(rejectRes.data)
      ? (rejectRes.data as Array<Record<string, unknown>>)
      : [];
    const updatedReview = updatedRows[0] || {
      ...review,
      status: "rejected",
      approved_rule_ids: [],
      reviewed_at: nowIso,
    };

    let currentRulesCount = 0;
    if (channelId) {
      const chReadRes = await callSupabaseRest(
        supa,
        `track_b_channel_profiles?select=id,learned_rules&id=eq.${encodeURIComponent(channelId)}&limit=1`,
        { method: "GET", fetchImpl, extraSecrets: baseSecrets },
      );
      if (chReadRes.ok && Array.isArray(chReadRes.data) && chReadRes.data[0]) {
        const chRow = chReadRes.data[0] as Record<string, unknown>;
        if (Array.isArray(chRow.learned_rules)) {
          currentRulesCount = chRow.learned_rules.length;
        }
      }
    }

    return jsonResponse(
      {
        ok: true,
        review: updatedReview,
        learned_rules_count: currentRulesCount,
        channel_id: channelId,
      },
      200,
    );
  }

  // decision === "approve"
  const rawProposed = Array.isArray(review.proposed_rules) ? review.proposed_rules : [];
  const proposedList: ProposedRule[] = [];
  for (const item of rawProposed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const rule_en = cleanSingleLine(rec.rule_en, 320);
    const title_ar = cleanSingleLine(rec.title_ar, 160);
    if (!id || !rule_en) continue;
    const rawCat = String(rec.category || "").trim().toLowerCase();
    const category = (VALID_RULE_CATEGORIES.has(rawCat)
      ? rawCat
      : "pacing") as ProposedRule["category"];
    const rawConf = String(rec.confidence || "").trim().toLowerCase();
    const confidence = (VALID_RULE_CONFIDENCE.has(rawConf)
      ? rawConf
      : "medium") as ProposedRule["confidence"];
    proposedList.push({ id, title_ar, rule_en, category, confidence });
  }

  if (proposedList.length === 0) {
    return jsonResponse(
      { ok: false, error: "Analytics review contains no valid proposed_rules to approve." },
      400,
    );
  }

  let selectedRules: ProposedRule[];
  if (selectedRuleIds !== null) {
    if (selectedRuleIds.length === 0) {
      return jsonResponse(
        { ok: false, error: "selected_rule_ids cannot be empty when decision is 'approve'." },
        400,
      );
    }
    const wanted = new Set(selectedRuleIds);
    selectedRules = proposedList.filter((r) => wanted.has(r.id));
    if (selectedRules.length === 0) {
      return jsonResponse(
        { ok: false, error: "None of selected_rule_ids matched proposed_rules on this review." },
        400,
      );
    }
  } else {
    selectedRules = proposedList;
  }

  const approvedRuleIds = selectedRules.map((r) => r.id);
  const episodeId = String(review.episode_id || "");

  let updatedRulesCount = 0;
  if (channelId) {
    const chRes = await callSupabaseRest(
      supa,
      `track_b_channel_profiles?select=id,learned_rules&id=eq.${encodeURIComponent(channelId)}&limit=1`,
      { method: "GET", fetchImpl, extraSecrets: baseSecrets },
    );
    if (!chRes.ok) {
      return jsonResponse(
        { ok: false, error: chRes.error || "Failed to load channel profile." },
        502,
      );
    }
    const chRows = Array.isArray(chRes.data)
      ? (chRes.data as Array<Record<string, unknown>>)
      : [];
    if (chRows.length === 0) {
      return jsonResponse({ ok: false, error: "Channel profile not found." }, 404);
    }

    const existingRules = chRows[0].learned_rules;
    const newlyApproved: StoredLearnedRule[] = selectedRules.map((r) => ({
      rule_en: r.rule_en,
      title_ar: r.title_ar,
      category: r.category,
      source_episode_id: episodeId,
      approved_at: nowIso,
    }));
    const mergedRules = mergeChannelLearnedRules(existingRules, newlyApproved);

    const chPatchRes = await callSupabaseRest(
      supa,
      `track_b_channel_profiles?id=eq.${encodeURIComponent(channelId)}&select=id,learned_rules`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: {
          learned_rules: mergedRules,
          updated_at: nowIso,
        },
        fetchImpl,
        extraSecrets: baseSecrets,
      },
    );
    if (!chPatchRes.ok) {
      return jsonResponse(
        { ok: false, error: chPatchRes.error || "Failed to update channel learned_rules." },
        502,
      );
    }
    updatedRulesCount = mergedRules.length;
  }

  const approveRes = await callSupabaseRest(
    supa,
    `track_b_analytics_reviews?id=eq.${encodeURIComponent(reviewId)}&select=${REVIEW_SELECT_COLUMNS}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: {
        status: "approved",
        approved_rule_ids: approvedRuleIds,
        reviewed_at: nowIso,
      },
      fetchImpl,
      extraSecrets: baseSecrets,
    },
  );
  if (!approveRes.ok) {
    return jsonResponse(
      { ok: false, error: approveRes.error || "Failed to mark analytics review approved." },
      502,
    );
  }
  const approvedRows = Array.isArray(approveRes.data)
    ? (approveRes.data as Array<Record<string, unknown>>)
    : [];
  const updatedReview = approvedRows[0] || {
    ...review,
    status: "approved",
    approved_rule_ids: approvedRuleIds,
    reviewed_at: nowIso,
  };

  return jsonResponse(
    {
      ok: true,
      review: updatedReview,
      learned_rules_count: updatedRulesCount,
      channel_id: channelId,
    },
    200,
  );
}

/**
 * Handle GET/POST/PATCH /api/track-b/analytics requests.
 */
export async function handleAnalyticsRequest(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method === "GET") {
    return handleGetReviews(request, env, fetchImpl);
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
    return handlePostScreenshotAnalysis(parsed.body, env, fetchImpl, extraSecrets);
  }
  return handlePatchDecision(parsed.body, env, fetchImpl, extraSecrets);
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/analytics.
 */
export async function onRequest(context: { request: Request; env: unknown }): Promise<Response> {
  return handleAnalyticsRequest(context.request, context.env, fetch);
}
