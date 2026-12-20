import {
  VALID_BLUEPRINTS,
  VALID_PILLARS,
  allocateNextEpisodeNumber,
  blueprintToPlatform,
  buildEditorialSlug,
  dispatchRenderWorkflow,
  jsonResponse,
  normalizePipelineFlags,
  persistPipelineFlags,
  resolveGithubEffective,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  supabaseRestRequest,
} from "../../../../_shared/editorial-helpers.js";
import { readJsonObjectBody } from "../../../../_shared/track-b-auth.js";

export async function handlePitchRequestEndpoint(request, env, fetchImpl = fetch) {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use POST." }, 405, {
      Allow: "POST",
    });
  }

  const parsed = await readJsonObjectBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const action = String(body.action || "hunt").trim().toLowerCase();
  const rawBlueprint = String(body.blueprint || "athar_tiktok_ar").trim();
  const blueprint = VALID_BLUEPRINTS.has(rawBlueprint) ? rawBlueprint : "athar_tiktok_ar";
  const rawPillar = String(body.pillar_tag || "").trim();
  const pillarTag = VALID_PILLARS.has(rawPillar) ? rawPillar : "";
  const customTopic = String(body.topic || body.user_prompt || "").trim();

  if (action === "manual_topic" && customTopic.length < 4) {
    return jsonResponse(
      { ok: false, error: "يرجى كتابة فكرة أو موضوع واضح (4 أحرف على الأقل)." },
      400,
    );
  }

  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request, body);
  const secrets = [supa.serviceRoleKey, gh.token].filter(Boolean);

  if (!supa.configured) {
    return jsonResponse(
      { ok: false, error: "بيانات Supabase Service Role غير مضبوطة على الخادم." },
      503,
    );
  }

  const flagState = await persistPipelineFlags(
    supa,
    body.flags || body.pipeline_flags || body,
    gh,
    fetchImpl,
    secrets,
  );
  const flags = normalizePipelineFlags(flagState.flags);

  const platform = blueprintToPlatform(blueprint);
  const slug = buildEditorialSlug(platform);
  const isManual = action === "manual_topic";
  const isYt = platform === "youtube";

  let fileNumber = null;
  if (isManual) {
    const existingEpsRes = await supabaseRestRequest(
      supa,
      "episodes?select=file_number&order=file_number.desc.nullslast&limit=1",
      { method: "GET", fetchImpl, extraSecrets: secrets },
    );
    const baselineMax =
      existingEpsRes.ok && Array.isArray(existingEpsRes.data) && existingEpsRes.data[0]?.file_number
        ? Number(existingEpsRes.data[0].file_number)
        : 0;
    fileNumber = await allocateNextEpisodeNumber(supa, baselineMax, fetchImpl, secrets);
  }

  const requestedStage = String(body.stage || "draft").trim().toLowerCase() === "render" ? "render" : "draft";
  const episodePayload = {
    slug,
    platform,
    target_duration_sec: isYt ? 300 : 50,
    production_mode: isYt ? "youtube_master" : "tiktok_viral",
    seamless_loop: !isYt,
    tone_intensity: isYt ? "balanced" : "sharp",
    ...(fileNumber ? { file_number: fileNumber } : {}),
    user_prompt: isManual ? customTopic : "autopilot",
    status: requestedStage === "render" ? "rendering" : "drafting",
    auto_generated: !isManual,
    script_json: {
      slug,
      platform,
      blueprint_id: blueprint,
      production_mode: isYt ? "youtube_master" : "tiktok_viral",
      workflow_stage: requestedStage === "render" ? "rendering" : "drafting",
      ...(isYt ? { enforce_documentary_pillars: true } : {}),
      ...(pillarTag ? { pillar_tag: pillarTag } : {}),
      ...(fileNumber ? { file_number: fileNumber } : {}),
      auto_generated: !isManual,
      pipeline_flags: flags,
      scenes: [],
    },
  };

  let epRes = await supabaseRestRequest(supa, "episodes", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: episodePayload,
    fetchImpl,
    extraSecrets: secrets,
  });

  if (!epRes.ok) {
    epRes = await supabaseRestRequest(supa, "episodes", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        slug,
        platform,
        target_duration_sec: episodePayload.target_duration_sec,
        user_prompt: episodePayload.user_prompt,
        status: episodePayload.status,
        script_json: episodePayload.script_json,
      },
      fetchImpl,
      extraSecrets: secrets,
    });
  }

  if (!epRes.ok || !Array.isArray(epRes.data) || !epRes.data[0]) {
    return jsonResponse(
      { ok: false, error: epRes.error || "تعذر إنشاء سجل الطلب في قاعدة البيانات." },
      502,
    );
  }
  const episode = epRes.data[0];

  // Prompt 4 two-stage default: always route through draft_youtube_master / draft_tiktok_viral
  const wfMode =
    requestedStage === "render"
      ? (isYt ? "render_youtube_master" : "render_tiktok_viral")
      : (isYt ? "draft_youtube_master" : "draft_tiktok_viral");
  const huntOnly = false;
  const dispatch = await dispatchRenderWorkflow(
    gh,
    {
      episodeId: episode.id,
      mode: wfMode,
      flags,
      blueprint,
      pillarTag,
      huntOnly,
    },
    fetchImpl,
    secrets,
  );

  if (!dispatch.ok) {
    await supabaseRestRequest(supa, `episodes?id=eq.${encodeURIComponent(episode.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: { status: "failed", error_log: dispatch.error },
      fetchImpl,
      extraSecrets: secrets,
    });
    return jsonResponse(
      {
        ok: false,
        error: dispatch.error,
        episode: { ...episode, status: "failed", error_log: dispatch.error },
        dispatch_payload: dispatch.dispatch_payload,
      },
      dispatch.status || 502,
    );
  }

  return jsonResponse(
    {
      ok: true,
      action: isManual ? "manual_topic" : "hunt",
      stage: requestedStage,
      mode: wfMode,
      episode,
      flags,
      dispatched_at: dispatch.dispatched_at || dispatch.dispatch_payload?.dispatched_at || new Date().toISOString(),
      dispatch_payload: dispatch.dispatch_payload,
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handlePitchRequestEndpoint(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial request error");
  }
}
