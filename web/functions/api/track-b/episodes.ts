import {
  UUID_RE,
  authFailureResponse,
  getRequestHeader,
  jsonResponse,
  resolveSupabaseServiceEnv,
  supabaseRestRequest,
  verifyPassphraseWithDbLockout,
} from "../../../_shared/track-b-auth.js";

type SupaRequestFn = (
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  pathAndQuery: string,
  opts?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; data?: unknown; error?: string }>;

const callSupabaseRest = supabaseRestRequest as unknown as SupaRequestFn;
const DELETABLE_EPISODE_STATUSES = new Set(["failed", "cancelled"]);

async function readOptionalJsonObjectBody(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "Unable to read request body." }, 400),
    };
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: true, body: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "Request body must be valid JSON." }, 400),
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "Request body must be a JSON object." }, 400),
    };
  }
  return { ok: true, body: parsed as Record<string, unknown> };
}

async function deleteDependentReviews(
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  episodeIds: string[],
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<{ ok: true } | { ok: false; response: Response }> {
  if (episodeIds.length === 0) {
    return { ok: true };
  }
  const filter =
    episodeIds.length === 1
      ? `episode_id=eq.${encodeURIComponent(episodeIds[0])}`
      : `episode_id=in.(${episodeIds.map((id) => encodeURIComponent(id)).join(",")})`;
  const res = await callSupabaseRest(supa, `track_b_analytics_reviews?${filter}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
    fetchImpl,
    extraSecrets,
  });
  if (!res.ok) {
    return {
      ok: false,
      response: jsonResponse(
        { ok: false, error: res.error || "Failed to delete dependent analytics reviews." },
        502,
      ),
    };
  }
  return { ok: true };
}

async function handleDeleteSingleEpisode(
  episodeId: string,
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<Response> {
  if (!UUID_RE.test(episodeId)) {
    return jsonResponse({ ok: false, error: "Invalid episode_id: expected UUID." }, 400);
  }

  const lookupRes = await callSupabaseRest(
    supa,
    `track_b_episodes?select=id,slug,status,channel_id&id=eq.${encodeURIComponent(episodeId)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets },
  );
  if (!lookupRes.ok) {
    return jsonResponse(
      { ok: false, error: lookupRes.error || "Failed to load episode." },
      502,
    );
  }

  const rows = Array.isArray(lookupRes.data)
    ? (lookupRes.data as Array<Record<string, unknown>>)
    : [];
  if (rows.length === 0) {
    return jsonResponse({ ok: false, error: "Episode not found." }, 404);
  }

  const status = String(rows[0].status || "").trim().toLowerCase();
  if (!DELETABLE_EPISODE_STATUSES.has(status)) {
    return jsonResponse(
      {
        ok: false,
        error: "Only failed or cancelled episodes can be permanently deleted.",
      },
      409,
    );
  }

  const depCleanup = await deleteDependentReviews(supa, [episodeId], fetchImpl, extraSecrets);
  if (!depCleanup.ok) {
    return depCleanup.response;
  }

  const delRes = await callSupabaseRest(
    supa,
    `track_b_episodes?id=eq.${encodeURIComponent(episodeId)}`,
    {
      method: "DELETE",
      headers: { Prefer: "return=representation" },
      fetchImpl,
      extraSecrets,
    },
  );
  if (!delRes.ok) {
    return jsonResponse(
      { ok: false, error: delRes.error || "Failed to delete episode." },
      502,
    );
  }

  const deletedRows = Array.isArray(delRes.data)
    ? (delRes.data as Array<Record<string, unknown>>)
    : [];
  const deletedIds = deletedRows
    .map((r) => (typeof r.id === "string" ? r.id : ""))
    .filter(Boolean);

  return jsonResponse(
    {
      ok: true,
      deleted_ids: deletedIds.length > 0 ? deletedIds : [episodeId],
    },
    200,
  );
}

async function handleBulkDeleteFailedEpisodes(
  channelId: string,
  supa: ReturnType<typeof resolveSupabaseServiceEnv>,
  fetchImpl: typeof fetch,
  extraSecrets: string[],
): Promise<Response> {
  if (channelId && !UUID_RE.test(channelId)) {
    return jsonResponse({ ok: false, error: "Invalid channel_id: expected UUID." }, 400);
  }

  const filters = ["status=eq.failed"];
  if (channelId) {
    filters.push(`channel_id=eq.${encodeURIComponent(channelId)}`);
  }
  const filterQuery = filters.join("&");

  const listRes = await callSupabaseRest(
    supa,
    `track_b_episodes?select=id&${filterQuery}`,
    { method: "GET", fetchImpl, extraSecrets },
  );
  if (!listRes.ok) {
    return jsonResponse(
      { ok: false, error: listRes.error || "Failed to query failed episodes." },
      502,
    );
  }

  const matchingRows = Array.isArray(listRes.data)
    ? (listRes.data as Array<Record<string, unknown>>)
    : [];
  const targetIds = matchingRows
    .map((r) => (typeof r.id === "string" ? r.id.trim() : ""))
    .filter((id) => UUID_RE.test(id));

  if (targetIds.length === 0) {
    return jsonResponse({ ok: true, deleted_count: 0, deleted_ids: [] }, 200);
  }

  const depCleanup = await deleteDependentReviews(supa, targetIds, fetchImpl, extraSecrets);
  if (!depCleanup.ok) {
    return depCleanup.response;
  }

  const delRes = await callSupabaseRest(supa, `track_b_episodes?${filterQuery}`, {
    method: "DELETE",
    headers: { Prefer: "return=representation" },
    fetchImpl,
    extraSecrets,
  });
  if (!delRes.ok) {
    return jsonResponse(
      { ok: false, error: delRes.error || "Failed to clear failed episodes." },
      502,
    );
  }

  const deletedRows = Array.isArray(delRes.data)
    ? (delRes.data as Array<Record<string, unknown>>)
    : [];
  const deletedIds = deletedRows
    .map((r) => (typeof r.id === "string" ? r.id : ""))
    .filter(Boolean);
  const resolvedIds = deletedIds.length > 0 ? deletedIds : targetIds;

  return jsonResponse(
    {
      ok: true,
      deleted_count: resolvedIds.length,
      deleted_ids: resolvedIds,
    },
    200,
  );
}

/**
 * Handle DELETE /api/track-b/episodes requests (PIN-protected permanent deletion).
 */
export async function handleEpisodesRequest(
  request: Request,
  env: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "DELETE") {
    return jsonResponse(
      { ok: false, error: "Method Not Allowed. Use DELETE." },
      405,
      { Allow: "DELETE" },
    );
  }

  const providedPassphrase = getRequestHeader(request, "X-Track-B-Passphrase") || "";
  const auth = await verifyPassphraseWithDbLockout(request, env, fetchImpl);
  if (!auth.ok) {
    return authFailureResponse(auth);
  }

  const parsed = await readOptionalJsonObjectBody(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  const { body } = parsed;

  if (body.delete_all_failed !== undefined && typeof body.delete_all_failed !== "boolean") {
    return jsonResponse(
      { ok: false, error: "Invalid delete_all_failed: must be a boolean." },
      400,
    );
  }

  const reqUrl = new URL(request.url);
  const queryEpisodeId = (reqUrl.searchParams.get("episode_id") || "").trim();
  const bodyEpisodeId = typeof body.episode_id === "string" ? body.episode_id.trim() : "";
  const episodeId = queryEpisodeId || bodyEpisodeId;

  const queryChannelId = (reqUrl.searchParams.get("channel_id") || "").trim();
  const bodyChannelId = typeof body.channel_id === "string" ? body.channel_id.trim() : "";
  const channelId = queryChannelId || bodyChannelId;

  const queryStatus = (reqUrl.searchParams.get("status") || "").trim().toLowerCase();
  const bodyStatus = typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
  const statusParam = queryStatus || bodyStatus;

  const supa = resolveSupabaseServiceEnv(env);
  const adminPin =
    env && typeof env === "object" && "TRACK_B_ADMIN_PIN" in env
      ? String((env as Record<string, unknown>).TRACK_B_ADMIN_PIN || "")
      : "";
  const extraSecrets = [adminPin, providedPassphrase].filter(Boolean);

  if (episodeId) {
    return handleDeleteSingleEpisode(episodeId, supa, fetchImpl, extraSecrets);
  }

  if (statusParam && statusParam !== "failed") {
    return jsonResponse(
      { ok: false, error: "Bulk episode deletion is restricted to status=failed." },
      400,
    );
  }

  const deleteAllFailed = body.delete_all_failed === true || statusParam === "failed";
  if (deleteAllFailed) {
    return handleBulkDeleteFailedEpisodes(channelId, supa, fetchImpl, extraSecrets);
  }

  return jsonResponse(
    {
      ok: false,
      error: "Provide episode_id or status=failed / delete_all_failed=true.",
    },
    400,
  );
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/episodes.
 */
export async function onRequest(context: { request: Request; env: unknown }): Promise<Response> {
  return handleEpisodesRequest(context.request, context.env, fetch);
}
