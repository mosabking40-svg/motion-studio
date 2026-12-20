import {
  EPISODE_SLUG_RE,
  MIN_PASSPHRASE_LENGTH,
  UUID_RE,
  authFailureResponse,
  getRequestHeader,
  jsonResponse,
  readJsonObjectBody,
  resolveGithubEnv,
  resolveSupabaseServiceEnv,
  scrubSecretText,
  supabaseRestRequest,
  verifyPassphraseWithDbLockout,
} from "../../../_shared/track-b-auth.js";

const VALID_VOICE_ENGINES = new Set(["kokoro", "edge_andrew", "ab_compare"]);
const VALID_WHISPER_MODELS = new Set(["small.en", "base.en"]);
const EPISODE_SELECT_COLUMNS = [
  "id",
  "slug",
  "topic",
  "target_duration_sec",
  "voice_engine",
  "whisper_model",
  "dry_run_only",
  "channel_id",
  "proposal_id",
  "status",
  "stage",
  "total_frames",
  "chapter_count",
  "video_url",
  "release_url",
  "release_video_url",
  "release_tag",
  "storage_cleaned_at",
  "packaging_kit",
  "chapters_txt",
  "master_manifest",
  "preview_url",
  "storyboard_url",
  "thumb_url",
  "ab_compare_urls",
  "error_log",
  "created_at",
  "updated_at",
].join(",");

function isValidEpisodeSlug(rawSlug) {
  return (
    typeof rawSlug === "string" &&
    rawSlug.length >= 2 &&
    rawSlug.length <= 80 &&
    EPISODE_SLUG_RE.test(rawSlug)
  );
}

async function dispatchGithubWorkflow(gh, workflowFile, inputs, fetchImpl, extraSecrets = []) {
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
  const secrets = [gh.token, ...extraSecrets].filter(Boolean);

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${gh.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "AtharStudio-Cloudflare/1.0",
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        ref: gh.ref || "main",
        inputs,
      }),
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 502,
      error: scrubSecretText(`GitHub workflow dispatch network error: ${rawMsg}`, secrets),
    };
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    let detail = errText;
    if (errText) {
      try {
        const parsed = JSON.parse(errText);
        if (parsed && typeof parsed === "object" && parsed.message) {
          detail = String(parsed.message);
        }
      } catch {
        // Keep plain text detail
      }
    }
    return {
      ok: false,
      status: res.status,
      error: scrubSecretText(
        `GitHub workflow dispatch failed (HTTP ${res.status}): ${String(detail || res.statusText || "Error").slice(0, 300)}`,
        secrets,
      ),
    };
  }

  return { ok: true, status: res.status };
}

async function handleGetActions(env, fetchImpl) {
  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEnv(env);
  const adminPin = typeof env?.TRACK_B_ADMIN_PIN === "string" ? env.TRACK_B_ADMIN_PIN : "";
  const adminPinReady =
    adminPin.length >= MIN_PASSPHRASE_LENGTH && adminPin.trim().length >= MIN_PASSPHRASE_LENGTH;

  const readKey = supa.serviceRoleKey || supa.anonKey;
  if (!supa.url || !readKey) {
    return jsonResponse(
      {
        ok: false,
        error: "Supabase credentials are not configured.",
        episodes: [],
        vault_configured: false,
        admin_pin_ready: adminPinReady,
        github_ready: gh.configured,
      },
      503,
    );
  }

  const episodesRes = await supabaseRestRequest(
    supa,
    `track_b_episodes?select=${EPISODE_SELECT_COLUMNS}&order=created_at.desc&limit=30`,
    { method: "GET", apiKey: readKey, fetchImpl },
  );
  if (!episodesRes.ok) {
    return jsonResponse(
      {
        ok: false,
        error: episodesRes.error,
        episodes: [],
        vault_configured: false,
        admin_pin_ready: adminPinReady,
        github_ready: gh.configured,
      },
      502,
    );
  }

  let vaultConfigured = false;
  if (supa.configured) {
    try {
      const vaultRes = await supabaseRestRequest(
        supa,
        "track_b_vault?select=id&is_active=eq.true&limit=1",
        { method: "GET", fetchImpl },
      );
      if (vaultRes.ok && Array.isArray(vaultRes.data) && vaultRes.data.length > 0) {
        vaultConfigured = true;
      }
    } catch {
      vaultConfigured = false;
    }
  }

  return jsonResponse(
    {
      ok: true,
      episodes: Array.isArray(episodesRes.data) ? episodesRes.data : [],
      vault_configured: vaultConfigured,
      admin_pin_ready: adminPinReady,
      github_ready: gh.configured,
    },
    200,
  );
}

async function handleProduceAction(body, env, fetchImpl, extraSecrets) {
  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEnv(env);

  let resolvedChannelId = null;
  if (body.channel_id !== undefined && body.channel_id !== null && body.channel_id !== "") {
    if (typeof body.channel_id !== "string" || !UUID_RE.test(body.channel_id.trim())) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid channel_id: expected UUID.",
          dispatch_status: "not_dispatched",
        },
        400,
      );
    }
    resolvedChannelId = body.channel_id.trim();
  }

  let resolvedProposalId = null;
  if (body.proposal_id !== undefined && body.proposal_id !== null && body.proposal_id !== "") {
    if (typeof body.proposal_id !== "string" || !UUID_RE.test(body.proposal_id.trim())) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid proposal_id: expected UUID.",
          dispatch_status: "not_dispatched",
        },
        400,
      );
    }
    resolvedProposalId = body.proposal_id.trim();
  }

  let proposalRow = null;
  if (resolvedProposalId) {
    const propRes = await supabaseRestRequest(
      supa,
      `track_b_proposals?select=id,channel_id,topic,episode_slug,status&id=eq.${encodeURIComponent(resolvedProposalId)}&limit=1`,
      { method: "GET", fetchImpl, extraSecrets },
    );
    if (!propRes.ok) {
      return jsonResponse(
        {
          ok: false,
          error: propRes.error,
          dispatch_status: "not_dispatched",
        },
        502,
      );
    }
    const propRows = Array.isArray(propRes.data) ? propRes.data : [];
    if (propRows.length === 0) {
      return jsonResponse(
        {
          ok: false,
          error: "Proposal not found.",
          dispatch_status: "not_dispatched",
        },
        404,
      );
    }
    proposalRow = propRows[0];
    if (!resolvedChannelId && typeof proposalRow.channel_id === "string" && proposalRow.channel_id) {
      resolvedChannelId = proposalRow.channel_id;
    }
  }

  let channelRow = null;
  let resolvedChannelSlug =
    typeof body.channel_slug === "string" ? body.channel_slug.trim() : "";
  if (resolvedChannelSlug && !isValidEpisodeSlug(resolvedChannelSlug)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid channel_slug: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 2-80).",
        dispatch_status: "not_dispatched",
      },
      400,
    );
  }

  if (resolvedChannelId) {
    const chRes = await supabaseRestRequest(
      supa,
      `track_b_channel_profiles?select=id,slug,default_voice_engine,default_target_duration_sec&id=eq.${encodeURIComponent(resolvedChannelId)}&limit=1`,
      { method: "GET", fetchImpl, extraSecrets },
    );
    if (!chRes.ok) {
      return jsonResponse(
        {
          ok: false,
          error: chRes.error,
          dispatch_status: "not_dispatched",
        },
        502,
      );
    }
    const chRows = Array.isArray(chRes.data) ? chRes.data : [];
    if (chRows.length === 0) {
      return jsonResponse(
        {
          ok: false,
          error: "Channel profile not found.",
          dispatch_status: "not_dispatched",
        },
        404,
      );
    }
    channelRow = chRows[0];
    if (!resolvedChannelSlug && typeof channelRow.slug === "string") {
      resolvedChannelSlug = channelRow.slug;
    }
  }

  const topicSource =
    body.topic !== undefined && body.topic !== null && String(body.topic).trim()
      ? body.topic
      : proposalRow?.topic || "";
  const rawTopic = typeof topicSource === "string" ? topicSource.replace(/\s+/g, " ").trim() : "";
  if (rawTopic.length < 5 || rawTopic.length > 240 || /[\x00-\x1f\x7f]/.test(rawTopic)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid topic: must be 5-240 printable characters.",
        dispatch_status: "not_dispatched",
      },
      400,
    );
  }

  const slugCandidate =
    body.episode_slug !== undefined && body.episode_slug !== null && String(body.episode_slug).trim()
      ? body.episode_slug
      : proposalRow?.episode_slug;
  if (!isValidEpisodeSlug(slugCandidate)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid episode_slug: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 2-80).",
        dispatch_status: "not_dispatched",
      },
      400,
    );
  }
  const episodeSlug = slugCandidate;

  let targetDurationSec =
    channelRow && Number.isInteger(Number(channelRow.default_target_duration_sec))
      ? Number(channelRow.default_target_duration_sec)
      : 105;
  if (
    body.target_duration_sec !== undefined &&
    body.target_duration_sec !== null &&
    body.target_duration_sec !== ""
  ) {
    if (typeof body.target_duration_sec === "boolean") {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid target_duration_sec: must be an integer between 60 and 900.",
          dispatch_status: "not_dispatched",
        },
        400,
      );
    }
    const parsedDur = Number(body.target_duration_sec);
    if (!Number.isInteger(parsedDur) || parsedDur < 60 || parsedDur > 900) {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid target_duration_sec: must be an integer between 60 and 900.",
          dispatch_status: "not_dispatched",
        },
        400,
      );
    }
    targetDurationSec = parsedDur;
  }

  const defaultVoice =
    channelRow && VALID_VOICE_ENGINES.has(String(channelRow.default_voice_engine || ""))
      ? String(channelRow.default_voice_engine)
      : "kokoro";
  const voiceEngine =
    body.voice_engine === undefined || body.voice_engine === ""
      ? defaultVoice
      : String(body.voice_engine).trim();
  if (!VALID_VOICE_ENGINES.has(voiceEngine)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid voice_engine: must be kokoro, edge_andrew, or ab_compare.",
        dispatch_status: "not_dispatched",
      },
      400,
    );
  }

  const whisperModel =
    body.whisper_model === undefined || body.whisper_model === ""
      ? "small.en"
      : String(body.whisper_model).trim();
  if (!VALID_WHISPER_MODELS.has(whisperModel)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid whisper_model: must be small.en or base.en.",
        dispatch_status: "not_dispatched",
      },
      400,
    );
  }

  let dryRunOnly = false;
  if (body.dry_run_only !== undefined) {
    if (typeof body.dry_run_only !== "boolean") {
      return jsonResponse(
        {
          ok: false,
          error: "Invalid dry_run_only: must be a boolean.",
          dispatch_status: "not_dispatched",
        },
        400,
      );
    }
    dryRunOnly = body.dry_run_only;
  }

  if (!gh.configured) {
    return jsonResponse(
      {
        ok: false,
        error: "GITHUB_TOKEN (or GH_TOKEN) is not configured on Cloudflare Pages.",
        dispatch_status: "not_dispatched",
      },
      503,
    );
  }

  const nowIso = new Date().toISOString();
  const upsertBody = {
    slug: episodeSlug,
    topic: rawTopic,
    target_duration_sec: targetDurationSec,
    voice_engine: voiceEngine,
    whisper_model: whisperModel,
    dry_run_only: dryRunOnly,
    status: "queued",
    stage: "queued",
    error_log: null,
    updated_at: nowIso,
  };
  if (resolvedChannelId) {
    upsertBody.channel_id = resolvedChannelId;
  }
  if (resolvedProposalId) {
    upsertBody.proposal_id = resolvedProposalId;
  }

  const upsertRes = await supabaseRestRequest(supa, "track_b_episodes?on_conflict=slug", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: upsertBody,
    fetchImpl,
    extraSecrets: [...extraSecrets, gh.token],
  });

  if (!upsertRes.ok) {
    return jsonResponse(
      {
        ok: false,
        episode: null,
        dispatch_status: "not_dispatched",
        error: upsertRes.error,
      },
      502,
    );
  }

  const insertedRows = Array.isArray(upsertRes.data) ? upsertRes.data : [];
  const episode = insertedRows[0] || {
    id: "",
    slug: episodeSlug,
    topic: rawTopic,
    target_duration_sec: targetDurationSec,
    voice_engine: voiceEngine,
    whisper_model: whisperModel,
    dry_run_only: dryRunOnly,
    status: "queued",
    stage: "queued",
  };
  const episodeId = String(episode.id || "");

  const dispatch = await dispatchGithubWorkflow(
    gh,
    "track-b-render.yml",
    {
      topic: rawTopic,
      episode_slug: episodeSlug,
      target_duration_sec: String(targetDurationSec),
      voice_engine: voiceEngine,
      whisper_model: whisperModel,
      dry_run_only: dryRunOnly ? "true" : "false",
      episode_id: episodeId,
      channel_slug: resolvedChannelSlug,
    },
    fetchImpl,
    [...extraSecrets, supa.serviceRoleKey],
  );

  if (!dispatch.ok) {
    const scrubbedError = scrubSecretText(dispatch.error, [
      ...extraSecrets,
      gh.token,
      supa.serviceRoleKey,
    ]).slice(0, 4000);

    let failedEpisode = {
      ...episode,
      status: "failed",
      stage: "dispatch_failed",
      error_log: scrubbedError,
    };

    if (episodeId) {
      const patchRes = await supabaseRestRequest(
        supa,
        `track_b_episodes?id=eq.${encodeURIComponent(episodeId)}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: {
            status: "failed",
            stage: "dispatch_failed",
            error_log: scrubbedError,
            updated_at: new Date().toISOString(),
          },
          fetchImpl,
          extraSecrets: [...extraSecrets, gh.token],
        },
      );
      if (patchRes.ok && Array.isArray(patchRes.data) && patchRes.data[0]) {
        failedEpisode = patchRes.data[0];
      }
    }

    return jsonResponse(
      {
        ok: false,
        episode: failedEpisode,
        dispatch_status: "dispatch_failed",
        error: scrubbedError,
      },
      502,
    );
  }

  if (resolvedProposalId) {
    await supabaseRestRequest(
      supa,
      `track_b_proposals?id=eq.${encodeURIComponent(resolvedProposalId)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: { status: "launched" },
        fetchImpl,
        extraSecrets: [...extraSecrets, gh.token],
      },
    );
  }

  return jsonResponse(
    {
      ok: true,
      episode,
      dispatch_status: "dispatched",
      workflow: "track-b-render.yml",
      channel_slug: resolvedChannelSlug || null,
      proposal_status: resolvedProposalId ? "launched" : null,
    },
    200,
  );
}

async function handleCleanupAction(body, env, fetchImpl, extraSecrets) {
  if (!isValidEpisodeSlug(body.episode_slug)) {
    return jsonResponse(
      {
        ok: false,
        error: "Invalid episode_slug: must match ^[a-z0-9]+(?:-[a-z0-9]+)*$ (length 2-80).",
      },
      400,
    );
  }
  const episodeSlug = body.episode_slug;

  let episodeId = "";
  if (body.episode_id !== undefined && body.episode_id !== null && body.episode_id !== "") {
    if (typeof body.episode_id !== "string" || !UUID_RE.test(body.episode_id.trim())) {
      return jsonResponse({ ok: false, error: "Invalid episode_id: expected UUID." }, 400);
    }
    episodeId = body.episode_id.trim();
  }

  let deleteStageCaches = false;
  if (body.delete_stage_caches !== undefined) {
    if (typeof body.delete_stage_caches !== "boolean") {
      return jsonResponse(
        { ok: false, error: "Invalid delete_stage_caches: must be a boolean." },
        400,
      );
    }
    deleteStageCaches = body.delete_stage_caches;
  }

  const gh = resolveGithubEnv(env);
  if (!gh.configured) {
    return jsonResponse(
      {
        ok: false,
        error: "GITHUB_TOKEN (or GH_TOKEN) is not configured on Cloudflare Pages.",
      },
      503,
    );
  }

  const dispatch = await dispatchGithubWorkflow(
    gh,
    "track-b-cleanup.yml",
    {
      episode_slug: episodeSlug,
      episode_id: episodeId,
      delete_stage_caches: deleteStageCaches ? "true" : "false",
    },
    fetchImpl,
    extraSecrets,
  );

  if (!dispatch.ok) {
    return jsonResponse(
      {
        ok: false,
        dispatched: "track-b-cleanup.yml",
        error: dispatch.error,
      },
      502,
    );
  }

  return jsonResponse(
    {
      ok: true,
      dispatched: "track-b-cleanup.yml",
      episode_slug: episodeSlug,
    },
    200,
  );
}

/**
 * Handle GET/POST /api/track-b/actions requests.
 */
export async function handleActionsRequest(request, env, fetchImpl = fetch) {
  if (request.method === "GET") {
    return handleGetActions(env, fetchImpl);
  }

  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method Not Allowed. Use GET or POST." },
      405,
      { Allow: "GET, POST" },
    );
  }

  const providedPassphrase = getRequestHeader(request, "X-Track-B-Passphrase") || "";
  const auth = await verifyPassphraseWithDbLockout(request, env, fetchImpl);
  if (!auth.ok) {
    return authFailureResponse(auth);
  }

  const parsed = await readJsonObjectBody(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  const { body } = parsed;
  const action = String(body.action || "").trim();
  const extraSecrets = [env?.TRACK_B_ADMIN_PIN || "", providedPassphrase];

  if (action === "verify_auth") {
    return jsonResponse({ ok: true }, 200);
  }
  if (action === "produce") {
    return handleProduceAction(body, env, fetchImpl, extraSecrets);
  }
  if (action === "cleanup") {
    return handleCleanupAction(body, env, fetchImpl, extraSecrets);
  }

  return jsonResponse(
    { ok: false, error: "Unsupported action. Expected verify_auth, produce, or cleanup." },
    400,
  );
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/actions.
 */
export async function onRequest(context) {
  return handleActionsRequest(context.request, context.env, fetch);
}
