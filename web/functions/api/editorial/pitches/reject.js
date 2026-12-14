import {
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

export async function handleRejectPitchRequest(request, env, fetchImpl = fetch) {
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

  const rejectionNote = String(body.rejection_note || body.note || "").trim().slice(0, 500);
  if (!rejectionNote) {
    return jsonResponse(
      { ok: false, error: "يرجى اختيار سبب الرفض أو كتابة ملاحظة لتوجيه البحث القادم." },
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

  // 1. Update pitch to rejected + persist rejection_note
  const patchRes = await supabaseRestRequest(
    supa,
    `editorial_pitches?id=eq.${encodeURIComponent(pitchId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: {
        status: "rejected",
        rejection_note: rejectionNote,
      },
      fetchImpl,
      extraSecrets: secrets,
    },
  );
  if (!patchRes.ok) {
    return jsonResponse({ ok: false, error: patchRes.error }, 502);
  }
  const rejectedRows = Array.isArray(patchRes.data) ? patchRes.data : [];
  if (rejectedRows.length === 0) {
    return jsonResponse({ ok: false, error: "الفكرة المطلوبة غير موجودة." }, 404);
  }
  const rejectedPitch = rejectedRows[0];

  // 2. Save pipeline flags (keep APPROVAL_MODE manual or user's choice for hunting)
  const flagState = await persistPipelineFlags(
    supa,
    body.flags || body.pipeline_flags || body,
    gh,
    fetchImpl,
    secrets,
  );
  const flags = normalizePipelineFlags(flagState.flags);

  // 3. Create hunt trigger episode & dispatch fresh hunting / pitch-court run
  const blueprint = String(body.blueprint || rejectedPitch.blueprint || "athar_tiktok_ar").trim();
  const platform = blueprintToPlatform(blueprint);
  const slug = buildEditorialSlug(platform);
  const huntBody = {
    slug,
    platform,
    target_duration_sec: platform === "youtube" ? 300 : 30,
    user_prompt: "autopilot",
    status: "drafting",
    auto_generated: true,
    script_json: {
      slug,
      platform,
      blueprint_id: blueprint,
      pillar_tag: rejectedPitch.pillar_tag || "",
      auto_generated: true,
      rejected_pitch_id: pitchId,
      pipeline_flags: flags,
      scenes: [],
    },
  };
  let huntEpRes = await supabaseRestRequest(supa, "episodes", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: huntBody,
    fetchImpl,
    extraSecrets: secrets,
  });

  if (!huntEpRes.ok) {
    huntEpRes = await supabaseRestRequest(supa, "episodes", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        slug,
        platform,
        target_duration_sec: huntBody.target_duration_sec,
        user_prompt: huntBody.user_prompt,
        status: huntBody.status,
        script_json: huntBody.script_json,
      },
      fetchImpl,
      extraSecrets: secrets,
    });
  }

  if (!huntEpRes.ok || !Array.isArray(huntEpRes.data) || !huntEpRes.data[0]) {
    return jsonResponse(
      {
        ok: false,
        error: huntEpRes.error || "تم حفظ الرفض لكن تعذر إنشاء مهمة البحث عن بديل.",
        pitch: rejectedPitch,
      },
      502,
    );
  }
  const huntEpisode = huntEpRes.data[0];

  const dispatch = await dispatchRenderWorkflow(
    gh,
    {
      episodeId: huntEpisode.id,
      mode: flags.APPROVAL_MODE === "auto" ? "full_auto" : "generate_script_only",
      flags,
      pitchId: rejectedPitch.id,
      blueprint,
      pillarTag: rejectedPitch.pillar_tag || "",
      huntOnly: flags.APPROVAL_MODE === "manual",
    },
    fetchImpl,
    secrets,
  );

  if (!dispatch.ok) {
    await supabaseRestRequest(supa, `episodes?id=eq.${encodeURIComponent(huntEpisode.id)}`, {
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
        pitch: rejectedPitch,
        hunt_triggered: false,
        dispatch_payload: dispatch.dispatch_payload,
      },
      dispatch.status || 502,
    );
  }

  return jsonResponse(
    {
      ok: true,
      pitch: rejectedPitch,
      hunt_triggered: true,
      hunt_episode_id: huntEpisode.id,
      flags,
      dispatch_payload: dispatch.dispatch_payload,
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handleRejectPitchRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial reject error");
  }
}
