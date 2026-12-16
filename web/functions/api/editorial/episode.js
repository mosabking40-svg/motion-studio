import {
  dispatchRenderWorkflow,
  jsonResponse,
  normalizePipelineFlags,
  persistPipelineFlags,
  resolveGithubEffective,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  supabaseRestRequest,
} from "../../../_shared/editorial-helpers.js";
import { UUID_RE, readJsonObjectBody } from "../../../_shared/track-b-auth.js";

export async function handleEditorialEpisodeRequest(request, env, fetchImpl = fetch) {
  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);

  if (!supa.configured) {
    return jsonResponse(
      { ok: false, error: "بيانات Supabase Service Role غير مضبوطة على الخادم." },
      503,
    );
  }

  if (request.method === "DELETE") {
    const url = new URL(request.url);
    const id = String(url.searchParams.get("id") || "").trim();
    if (!UUID_RE.test(id)) {
      return jsonResponse({ ok: false, error: "معرّف الحلقة (id) غير صالح." }, 400);
    }

    const delRes = await supabaseRestRequest(
      supa,
      `episodes?id=eq.${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
        fetchImpl,
        extraSecrets: secrets,
      },
    );
    if (!delRes.ok) {
      return jsonResponse({ ok: false, error: delRes.error || "تعذر حذف المحاولة من قاعدة البيانات." }, 502);
    }
    return jsonResponse({ ok: true, deleted_id: id }, 200);
  }

  if (request.method === "POST") {
    const parsed = await readJsonObjectBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    const id = String(body.episode_id || body.id || "").trim();
    if (!UUID_RE.test(id)) {
      return jsonResponse({ ok: false, error: "معرّف الحلقة (episode_id) غير صالح." }, 400);
    }

    const epRes = await supabaseRestRequest(
      supa,
      `episodes?select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
      { method: "GET", fetchImpl, extraSecrets: secrets },
    );
    if (!epRes.ok || !Array.isArray(epRes.data) || !epRes.data[0]) {
      return jsonResponse({ ok: false, error: "تعذر العثور على الحلقة المطلوبة." }, 404);
    }
    const episode = epRes.data[0];

    const ghWithBody = resolveGithubEffective(env, request, body);
    const flagState = await persistPipelineFlags(
      supa,
      body.flags || body.pipeline_flags || {},
      ghWithBody,
      fetchImpl,
      secrets,
    );
    const flags = normalizePipelineFlags(flagState.flags);
    const blueprint =
      episode.blueprint_id ||
      episode.script_json?.blueprint_id ||
      (episode.platform === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar");
    const hasScenes = Array.isArray(episode.script_json?.scenes) && episode.script_json.scenes.length > 0;
    const mode = hasScenes ? "render_existing_script" : "full_auto";

    await supabaseRestRequest(supa, `episodes?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: { status: "rendering", error_log: null },
      fetchImpl,
      extraSecrets: secrets,
    });

    const dispatch = await dispatchRenderWorkflow(
      ghWithBody,
      {
        episodeId: id,
        mode,
        flags,
        blueprint,
        pillarTag: episode.script_json?.pillar_tag || "",
        huntOnly: false,
      },
      fetchImpl,
      secrets,
    );

    if (!dispatch.ok) {
      await supabaseRestRequest(supa, `episodes?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: { status: "failed", error_log: dispatch.error },
        fetchImpl,
        extraSecrets: secrets,
      });
      return jsonResponse(
        { ok: false, error: dispatch.error || "تعذر إعادة تشغيل الرندر السحابي." },
        dispatch.status || 502,
      );
    }

    return jsonResponse(
      {
        ok: true,
        episode_id: id,
        mode,
        dispatched_at: dispatch.dispatched_at || new Date().toISOString(),
        dispatch_payload: dispatch.dispatch_payload,
      },
      200,
    );
  }

  return jsonResponse({ ok: false, error: "Method Not Allowed. Use DELETE or POST." }, 405, {
    Allow: "DELETE, POST",
  });
}

export async function onRequest(context) {
  try {
    return await handleEditorialEpisodeRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial episode endpoint error");
  }
}
