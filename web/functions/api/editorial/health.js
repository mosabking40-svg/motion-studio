import {
  jsonResponse,
  resolveGithubEffective,
  resolveSupabaseReadKey,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  scrubSecretText,
} from "../../../_shared/editorial-helpers.js";

export async function handleHealthRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET." }, 405, {
      Allow: "GET",
    });
  }

  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);
  const readKey = resolveSupabaseReadKey(supa);

  let supabaseHealth;
  if (!supa.url || !readKey) {
    supabaseHealth = {
      status: "unconfigured",
      ok: false,
      latency_ms: null,
      detail: "SUPABASE_URL or API key missing",
    };
  } else {
    const start = Date.now();
    try {
      const res = await fetchImpl(`${supa.url}/rest/v1/editorial_pitches?select=id&limit=1`, {
        method: "GET",
        headers: {
          apikey: readKey,
          Authorization: `Bearer ${readKey}`,
          Accept: "application/json",
        },
      });
      const latencyMs = Date.now() - start;
      supabaseHealth = {
        status: res.ok ? "connected" : "error",
        ok: res.ok,
        http_status: res.status,
        latency_ms: latencyMs,
        detail: res.ok ? "Supabase REST reachable" : `HTTP ${res.status}`,
      };
    } catch (err) {
      supabaseHealth = {
        status: "error",
        ok: false,
        latency_ms: Date.now() - start,
        detail: scrubSecretText(err instanceof Error ? err.message : String(err), secrets),
      };
    }
  }

  let githubHealth;
  if (!gh.configured) {
    githubHealth = {
      status: "unconfigured",
      ok: false,
      latency_ms: null,
      repo: gh.fullRepo,
      detail: "GITHUB_TOKEN not configured",
    };
  } else {
    const start = Date.now();
    try {
      const url = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/workflows/render-video.yml`;
      const res = await fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${gh.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "AtharStudio-Cloudflare/1.0",
        },
      });
      const latencyMs = Date.now() - start;
      githubHealth = {
        status: res.ok ? "connected" : "error",
        ok: res.ok,
        http_status: res.status,
        latency_ms: latencyMs,
        repo: gh.fullRepo,
        detail: res.ok ? "GitHub Actions API reachable" : `HTTP ${res.status}`,
      };
    } catch (err) {
      githubHealth = {
        status: "error",
        ok: false,
        latency_ms: Date.now() - start,
        repo: gh.fullRepo,
        detail: scrubSecretText(err instanceof Error ? err.message : String(err), secrets),
      };
    }
  }

  const allOk = supabaseHealth.ok && githubHealth.ok;
  return jsonResponse(
    {
      ok: allOk,
      checked_at: new Date().toISOString(),
      supabase: supabaseHealth,
      github_actions: githubHealth,
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handleHealthRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial health check error");
  }
}
