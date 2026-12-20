import {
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
import { UUID_RE, readJsonObjectBody } from "../../../../_shared/track-b-auth.js";

export async function handleApprovePitchRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use POST." }, 405, {
      Allow: "POST",
    });
  }

  const parsed = await readJsonObjectBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const pitchId = String(body.pitch_id || "").trim();
  if (!UUID_RE.test(pitchId)) {
    return jsonResponse({ ok: false, error: "معرّف الفكرة (pitch_id) غير صالح." }, 400);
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

  // 1. Fetch pitch
  const pitchRes = await supabaseRestRequest(
    supa,
    `editorial_pitches?select=*&id=eq.${encodeURIComponent(pitchId)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets: secrets },
  );
  if (!pitchRes.ok) {
    return jsonResponse({ ok: false, error: pitchRes.error }, 502);
  }
  const rows = Array.isArray(pitchRes.data) ? pitchRes.data : [];
  if (rows.length === 0) {
    return jsonResponse({ ok: false, error: "الفكرة المطلوبة غير موجودة في قاعدة البيانات." }, 404);
  }
  const pitch = rows[0];

  // 2. Persist & normalize pipeline flags
  const flagState = await persistPipelineFlags(
    supa,
    body.flags || body.pipeline_flags || body,
    gh,
    fetchImpl,
    secrets,
  );
  const flags = normalizePipelineFlags(flagState.flags);

  // 3. Mark pitch as approved
  const approveRes = await supabaseRestRequest(
    supa,
    `editorial_pitches?id=eq.${encodeURIComponent(pitchId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: { status: "approved", rejection_note: null },
      fetchImpl,
      extraSecrets: secrets,
    },
  );
  if (!approveRes.ok) {
    return jsonResponse({ ok: false, error: approveRes.error }, 502);
  }
  const approvedPitch = (Array.isArray(approveRes.data) && approveRes.data[0]) || {
    ...pitch,
    status: "approved",
  };

  // 4. Allocate sequential file number & insert episode
  const existingEpsRes = await supabaseRestRequest(
    supa,
    "episodes?select=file_number&order=file_number.desc.nullslast&limit=1",
    { method: "GET", fetchImpl, extraSecrets: secrets },
  );
  const baselineMax =
    existingEpsRes.ok && Array.isArray(existingEpsRes.data) && existingEpsRes.data[0]?.file_number
      ? Number(existingEpsRes.data[0].file_number)
      : 0;
  const nextFileNumber = await allocateNextEpisodeNumber(supa, baselineMax, fetchImpl, secrets);

  const blueprint = String(pitch.blueprint || "athar_tiktok_ar").trim();
  const platform = blueprintToPlatform(blueprint);
  const slug = buildEditorialSlug(platform);
  const isYt = platform === "youtube";
  const requestedStage = String(body.stage || "draft").trim().toLowerCase() === "render" ? "render" : "draft";
  const targetDurationSec = isYt ? 300 : 50;
  const productionMode = isYt ? "youtube_master" : "tiktok_viral";
  const userPrompt = [
    pitch.title,
    pitch.story_source ? `المصدر الموثق: ${pitch.story_source}` : "",
    pitch.hook_3s ? `الخطاف الافتتاحي: ${pitch.hook_3s}` : "",
    pitch.angle ? `الزاوية التحريرية: ${pitch.angle}` : "",
    pitch.outro_question ? `سؤال الخاتمة: ${pitch.outro_question}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const episodeBody = {
    slug,
    platform,
    target_duration_sec: targetDurationSec,
    production_mode: productionMode,
    seamless_loop: !isYt,
    tone_intensity: isYt ? "balanced" : "sharp",
    file_number: nextFileNumber,
    user_prompt: userPrompt,
    title: pitch.title,
    status: "rendering",
    auto_generated: false,
    script_json: {
      slug,
      platform,
      blueprint_id: blueprint,
      pillar_tag: pitch.pillar_tag || "",
      pitch_id: pitch.id,
      file_number: nextFileNumber,
      production_mode: productionMode,
      seamless_loop: !isYt,
      outro_question: pitch.outro_question || "",
      thumbnail_concept: pitch.thumbnail_concept || null,
      pipeline_flags: flags,
      scenes: [],
    },
  };

  let epInsertRes = await supabaseRestRequest(supa, "episodes", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: episodeBody,
    fetchImpl,
    extraSecrets: secrets,
  });

  if (!epInsertRes.ok) {
    // Graceful core-column fallback if optional columns differ
    epInsertRes = await supabaseRestRequest(supa, "episodes", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        slug,
        platform,
        target_duration_sec: targetDurationSec,
        user_prompt: userPrompt,
        title: pitch.title,
        status: "rendering",
        script_json: episodeBody.script_json,
      },
      fetchImpl,
      extraSecrets: secrets,
    });
  }

  if (!epInsertRes.ok || !Array.isArray(epInsertRes.data) || !epInsertRes.data[0]) {
    return jsonResponse(
      {
        ok: false,
        error: epInsertRes.error || "تعذر إنشاء سجل الحلقة في قاعدة البيانات.",
        pitch: approvedPitch,
      },
      502,
    );
  }
  const episode = epInsertRes.data[0];

  // 5. Dispatch Prompt 4 two-stage GitHub Actions workflow (`draft_*` by default)
  const wfMode =
    requestedStage === "render"
      ? (isYt ? "render_youtube_master" : "render_tiktok_viral")
      : (isYt ? "draft_youtube_master" : "draft_tiktok_viral");
  const dispatch = await dispatchRenderWorkflow(
    gh,
    {
      episodeId: episode.id,
      mode: wfMode,
      flags,
      pitchId: pitch.id,
      blueprint,
      pillarTag: pitch.pillar_tag || "",
      huntOnly: false,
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
        pitch: approvedPitch,
        episode: { ...episode, status: "failed", error_log: dispatch.error },
        dispatch_payload: dispatch.dispatch_payload,
      },
      dispatch.status || 502,
    );
  }

  return jsonResponse(
    {
      ok: true,
      pitch: approvedPitch,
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
    return await handleApprovePitchRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial approve error");
  }
}
