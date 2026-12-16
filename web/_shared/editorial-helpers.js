import {
  getRequestHeader,
  jsonResponse,
  resolveGithubEnv,
  resolveSupabaseServiceEnv,
  scrubSecretText,
  supabaseRestRequest,
} from "./track-b-auth.js";

export const DEFAULT_PIPELINE_FLAGS = {
  ENABLE_SCRIPT_CRITIC: true,
  ENABLE_CODE_GUARD: true,
  ENABLE_VISUAL_CRITIC: true,
  APPROVAL_MODE: "manual",
};

export const VALID_BLUEPRINTS = new Set([
  "athar_tiktok_ar",
  "athar_youtube_ar",
  "documentary_longform_en",
]);

export const VALID_PILLARS = new Set([
  "brain_habits",
  "decision_biases",
  "rare_cases",
  "money_psychology",
]);

function parseBoolFlag(val, fallback) {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const clean = val.trim().toLowerCase();
    if (clean === "true" || clean === "1" || clean === "yes") return true;
    if (clean === "false" || clean === "0" || clean === "no") return false;
  }
  return fallback;
}

export function normalizePipelineFlags(raw, fallback = DEFAULT_PIPELINE_FLAGS) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawMode = String(src.APPROVAL_MODE ?? fallback.APPROVAL_MODE ?? "manual")
    .trim()
    .toLowerCase();
  return {
    ENABLE_SCRIPT_CRITIC: parseBoolFlag(
      src.ENABLE_SCRIPT_CRITIC,
      Boolean(fallback.ENABLE_SCRIPT_CRITIC),
    ),
    ENABLE_CODE_GUARD: parseBoolFlag(
      src.ENABLE_CODE_GUARD,
      Boolean(fallback.ENABLE_CODE_GUARD),
    ),
    ENABLE_VISUAL_CRITIC: parseBoolFlag(
      src.ENABLE_VISUAL_CRITIC,
      Boolean(fallback.ENABLE_VISUAL_CRITIC),
    ),
    APPROVAL_MODE: rawMode === "auto" ? "auto" : "manual",
  };
}

export function resolveGithubEffective(env, request, body = null) {
  const base = resolveGithubEnv(env);
  if (base.configured) return base;

  const headerToken = String(getRequestHeader(request, "X-GitHub-Token") || "").trim();
  const bodyToken =
    body && typeof body === "object" && body.github && typeof body.github.pat === "string"
      ? body.github.pat.trim()
      : "";
  const token = headerToken || bodyToken;
  if (!token) return base;

  const owner =
    String(getRequestHeader(request, "X-GitHub-Owner") || "").trim() ||
    (body?.github?.owner ? String(body.github.owner).trim() : "") ||
    base.owner;
  const repo =
    String(getRequestHeader(request, "X-GitHub-Repo") || "").trim() ||
    (body?.github?.repo ? String(body.github.repo).trim() : "") ||
    base.repo;
  const ref =
    String(getRequestHeader(request, "X-GitHub-Branch") || "").trim() ||
    (body?.github?.branch ? String(body.github.branch).trim() : "") ||
    base.ref;

  return {
    token,
    owner,
    repo,
    ref: ref || "main",
    fullRepo: `${owner}/${repo}`,
    configured: true,
  };
}

export function resolveSupabaseReadKey(supa) {
  return supa.serviceRoleKey || supa.anonKey || "";
}

export function blueprintToPlatform(blueprint) {
  const clean = String(blueprint || "").trim();
  if (clean === "athar_youtube_ar" || clean === "documentary_longform_en") {
    return "youtube";
  }
  return "tiktok";
}

export function buildEditorialSlug(platform) {
  const prefix = platform === "youtube" ? "athar-yt" : "athar-tt";
  const ts = Date.now().toString(16);
  const rand = Math.floor(Math.random() * 0xffff)
    .toString(16)
    .padStart(4, "0");
  return `${prefix}-${ts}-${rand}`;
}

export async function loadStudioFlagsFromSupabase(supa, fetchImpl = fetch, extraSecrets = []) {
  const readKey = resolveSupabaseReadKey(supa);
  if (!supa.url || !readKey) {
    return {
      flags: { ...DEFAULT_PIPELINE_FLAGS },
      channel_handle: "@.athar953",
      analytics_config: {},
    };
  }

  const res = await supabaseRestRequest(
    supa,
    "studio_settings?id=eq.default&select=id,channel_handle,autopilot_auto_render,analytics_config&limit=1",
    { method: "GET", apiKey: readKey, fetchImpl, extraSecrets },
  );

  if (!res.ok || !Array.isArray(res.data) || !res.data[0]) {
    return {
      flags: { ...DEFAULT_PIPELINE_FLAGS },
      channel_handle: "@.athar953",
      analytics_config: {},
    };
  }

  const row = res.data[0];
  const analyticsConfig =
    row.analytics_config && typeof row.analytics_config === "object" ? row.analytics_config : {};
  const savedFlags =
    analyticsConfig.pipeline_flags && typeof analyticsConfig.pipeline_flags === "object"
      ? analyticsConfig.pipeline_flags
      : {
          APPROVAL_MODE: row.autopilot_auto_render === true ? "auto" : "manual",
        };

  return {
    flags: normalizePipelineFlags(savedFlags),
    channel_handle: String(row.channel_handle || "@.athar953").trim() || "@.athar953",
    analytics_config: analyticsConfig,
  };
}

export async function syncGithubRepoVariables(gh, flags, fetchImpl = fetch, extraSecrets = []) {
  if (!gh || !gh.configured) {
    return { synced: false, reason: "github_not_configured" };
  }

  const entries = [
    ["ENABLE_SCRIPT_CRITIC", flags.ENABLE_SCRIPT_CRITIC ? "true" : "false"],
    ["ENABLE_CODE_GUARD", flags.ENABLE_CODE_GUARD ? "true" : "false"],
    ["ENABLE_VISUAL_CRITIC", flags.ENABLE_VISUAL_CRITIC ? "true" : "false"],
    ["APPROVAL_MODE", flags.APPROVAL_MODE === "auto" ? "auto" : "manual"],
  ];

  const baseHeaders = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${gh.token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Athar-Editorial-Control/1.0",
    "Content-Type": "application/json; charset=utf-8",
  };

  let allOk = true;
  for (const [name, value] of entries) {
    const varUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/variables/${encodeURIComponent(name)}`;
    try {
      const patchRes = await fetchImpl(varUrl, {
        method: "PATCH",
        headers: baseHeaders,
        body: JSON.stringify({ name, value }),
      });
      if (patchRes.status === 404) {
        const createUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/variables`;
        const postRes = await fetchImpl(createUrl, {
          method: "POST",
          headers: baseHeaders,
          body: JSON.stringify({ name, value }),
        });
        if (!postRes.ok) allOk = false;
      } else if (!patchRes.ok) {
        allOk = false;
      }
    } catch {
      allOk = false;
    }
  }

  return {
    synced: allOk,
    reason: allOk ? "ok" : scrubSecretText("partial_or_permission_limited", extraSecrets),
  };
}

export async function persistPipelineFlags(supa, rawFlags, gh = null, fetchImpl = fetch, extraSecrets = []) {
  const flags = normalizePipelineFlags(rawFlags);
  let supabaseSynced = false;

  if (supa.configured) {
    const current = await loadStudioFlagsFromSupabase(supa, fetchImpl, extraSecrets);
    const nextConfig = {
      ...current.analytics_config,
      pipeline_flags: flags,
    };
    const upsertRes = await supabaseRestRequest(supa, "studio_settings?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: {
        id: "default",
        channel_handle: current.channel_handle,
        autopilot_auto_render: flags.APPROVAL_MODE === "auto",
        analytics_config: nextConfig,
        updated_at: new Date().toISOString(),
      },
      fetchImpl,
      extraSecrets,
    });
    supabaseSynced = upsertRes.ok;
  }

  const ghSync = gh?.configured
    ? await syncGithubRepoVariables(gh, flags, fetchImpl, extraSecrets)
    : { synced: false, reason: "github_not_configured" };

  return {
    flags,
    supabase_synced: supabaseSynced,
    github_vars_synced: ghSync.synced,
  };
}

export async function allocateNextEpisodeNumber(supa, fallbackBaseline = 0, fetchImpl = fetch, extraSecrets = []) {
  const writeKey = supa.serviceRoleKey || supa.anonKey;
  if (supa.url && writeKey) {
    const secrets = [supa.serviceRoleKey, writeKey, ...extraSecrets].filter(Boolean);
    try {
      const res = await fetchImpl(`${supa.url}/rest/v1/rpc/next_episode_number`, {
        method: "POST",
        headers: {
          apikey: writeKey,
          Authorization: `Bearer ${writeKey}`,
          Accept: "application/json",
          "Content-Type": "application/json; charset=utf-8",
        },
        body: "{}",
      });
      if (res.ok) {
        const val = await res.json();
        const num = Number(Array.isArray(val) ? val[0] : val);
        if (Number.isInteger(num) && num > 0) {
          return num;
        }
      }
    } catch (err) {
      void scrubSecretText(err instanceof Error ? err.message : String(err), secrets);
    }
  }
  return Math.max(1, Math.floor(Number(fallbackBaseline || 0)) + 1);
}

export async function dispatchRenderWorkflow(
  gh,
  {
    episodeId = "",
    mode,
    flags,
    pitchId = null,
    blueprint = null,
    pillarTag = null,
    childEpisodeIds = null,
    huntOnly = false,
  },
  fetchImpl = fetch,
  extraSecrets = [],
) {
  const normalizedFlags = normalizePipelineFlags(flags);
  const secrets = [gh.token, ...extraSecrets].filter(Boolean);
  const resolvedMode = String(mode || "full_auto");
  const isHuntOnly =
    Boolean(huntOnly) ||
    (resolvedMode === "generate_script_only" && normalizedFlags.APPROVAL_MODE === "manual");
  const inputs = {
    episode_id: String(episodeId || ""),
    mode: resolvedMode,
    approval_mode: normalizedFlags.APPROVAL_MODE,
    enable_script_critic: normalizedFlags.ENABLE_SCRIPT_CRITIC ? "true" : "false",
    enable_code_guard: normalizedFlags.ENABLE_CODE_GUARD ? "true" : "false",
    enable_visual_critic: normalizedFlags.ENABLE_VISUAL_CRITIC ? "true" : "false",
    hunt_only: isHuntOnly ? "true" : "false",
  };
  if (blueprint && String(blueprint).trim()) {
    inputs.blueprint = String(blueprint).trim();
  }
  if (pillarTag && String(pillarTag).trim()) {
    inputs.pillar_tag = String(pillarTag).trim();
  }
  if (Array.isArray(childEpisodeIds) && childEpisodeIds.length > 0) {
    inputs.child_episode_ids = childEpisodeIds.map((id) => String(id).trim()).filter(Boolean).join(",");
  } else if (typeof childEpisodeIds === "string" && childEpisodeIds.trim()) {
    inputs.child_episode_ids = childEpisodeIds.trim();
  }

  if (!gh.configured) {
    return {
      ok: false,
      status: 503,
      error: "GitHub token is not configured on Cloudflare Pages or in local settings.",
      dispatch_payload: {
        workflow: "render-video.yml",
        ref: gh.ref || "main",
        inputs,
        flags: normalizedFlags,
        pitch_id: pitchId,
        blueprint,
      },
    };
  }

  const endpoint = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/workflows/render-video.yml/dispatches`;
  const ref = gh.ref || "main";

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${gh.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Athar-Editorial-Control/1.0",
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({ ref, inputs }),
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 502,
      error: scrubSecretText(`GitHub workflow dispatch network error: ${rawMsg}`, secrets),
      dispatch_payload: {
        workflow: "render-video.yml",
        ref,
        inputs,
        flags: normalizedFlags,
        pitch_id: pitchId,
        blueprint,
      },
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
        // retain raw detail
      }
    }
    return {
      ok: false,
      status: res.status === 401 || res.status === 403 ? res.status : 502,
      error: scrubSecretText(
        `GitHub workflow dispatch failed (HTTP ${res.status}): ${String(detail || res.statusText || "Error").slice(0, 300)}`,
        secrets,
      ),
      dispatch_payload: {
        workflow: "render-video.yml",
        ref,
        inputs,
        flags: normalizedFlags,
        pitch_id: pitchId,
        blueprint,
      },
    };
  }

  return {
    ok: true,
    status: res.status,
    error: null,
    dispatched_at: new Date().toISOString(),
    dispatch_payload: {
      workflow: "render-video.yml",
      ref,
      inputs,
      flags: normalizedFlags,
      pitch_id: pitchId,
      blueprint,
      dispatched_at: new Date().toISOString(),
    },
  };
}

export function safeUnhandledJsonError(err, contextLabel, secrets = []) {
  const msg = err instanceof Error ? err.message : String(err || "Unexpected server error");
  return jsonResponse(
    {
      ok: false,
      error: scrubSecretText(`${contextLabel}: ${msg}`, secrets),
    },
    500,
  );
}

export {
  getRequestHeader,
  jsonResponse,
  resolveGithubEnv,
  resolveSupabaseServiceEnv,
  scrubSecretText,
  supabaseRestRequest,
};
