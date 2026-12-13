import {
  jsonResponse,
  loadStudioFlagsFromSupabase,
  persistPipelineFlags,
  resolveGithubEffective,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
} from "../../../_shared/editorial-helpers.js";
import { readJsonObjectBody } from "../../../_shared/track-b-auth.js";

export async function handleEditorialSettingsRequest(request, env, fetchImpl = fetch) {
  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);

  if (request.method === "GET") {
    const state = await loadStudioFlagsFromSupabase(supa, fetchImpl, secrets);
    return jsonResponse(
      {
        ok: true,
        flags: state.flags,
        channel_handle: state.channel_handle,
      },
      200,
    );
  }

  if (request.method === "POST") {
    const parsed = await readJsonObjectBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    const ghWithBody = resolveGithubEffective(env, request, body);
    const result = await persistPipelineFlags(
      supa,
      body.flags || body.pipeline_flags || body,
      ghWithBody,
      fetchImpl,
      secrets,
    );
    return jsonResponse(
      {
        ok: true,
        flags: result.flags,
        supabase_synced: result.supabase_synced,
        github_vars_synced: result.github_vars_synced,
      },
      200,
    );
  }

  return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET or POST." }, 405, {
    Allow: "GET, POST",
  });
}

export async function onRequest(context) {
  try {
    return await handleEditorialSettingsRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial settings error");
  }
}
