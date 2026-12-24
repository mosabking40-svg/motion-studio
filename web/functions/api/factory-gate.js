/**
 * Cloudflare Pages Edge API for the 2-Stage Production Factory (`draft` -> `render`)
 * and 2-Click "Approve or Kill" Gate (`DecisionRoomPage`).
 *
 * STRICT EDGE COMPLIANCE: ZERO Node-only imports (pure Web Standards only).
 * Supports actions:
 * - `dispatch_draft`: creates draft episode row & dispatches `draft_youtube_master` or `draft_tiktok_viral`
 * - `approve_render`: updates optional title/URL tweaks on existing `episode_id` and dispatches
 *                     `render_youtube_master` or `render_tiktok_viral` reusing exact approved assets
 * - `kill_and_regenerate`: records rejected angle into `editorial_blacklist` + `editorial_pitches`
 *                          (anti-cliché memory) and immediately dispatches a fresh `stage="draft"`
 */

const DEFAULT_GH_OWNER = "mosabking40-svg";
const DEFAULT_GH_REPO = "motion-studio";
const DEFAULT_GH_BRANCH = "main";
const WORKFLOW_FILE = "render-video.yml";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function getSupaConfig(env) {
  const url = String((env && (env.SUPABASE_URL || env.VITE_SUPABASE_URL)) || "").trim().replace(/\/+$/, "");
  const key = String((env && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY)) || "").trim();
  return { url, key, configured: Boolean(url && key) };
}

function getGhConfig(request, env, body) {
  const owner = String(request.headers.get("x-github-owner") || body?.github_owner || env?.GITHUB_OWNER || DEFAULT_GH_OWNER).trim();
  const repo = String(request.headers.get("x-github-repo") || body?.github_repo || env?.GITHUB_REPO || DEFAULT_GH_REPO).trim();
  const ref = String(request.headers.get("x-github-branch") || body?.github_branch || env?.GITHUB_BRANCH || DEFAULT_GH_BRANCH).trim();
  const token = String(env?.GITHUB_TOKEN || env?.GITHUB_PAT || request.headers.get("x-github-token") || "").trim();
  return { owner, repo, ref, token, configured: Boolean(owner && repo && token) };
}

async function supaFetch(supa, path, { method = "GET", body, headers = {}, fetchImpl = fetch }) {
  const res = await fetchImpl(`${supa.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: supa.key,
      Authorization: `Bearer ${supa.key}`,
      "Content-Type": "application/json; charset=utf-8",
      Prefer: "return=representation",
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

function parseBoolFlag(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
  }
  return false;
}

async function dispatchWorkflow(
  gh,
  { episodeId, mode, blueprint, pillarTag = "", approvalMode = "manual", fastTest45s = false },
  fetchImpl = fetch,
) {
  if (!gh.configured) {
    return { ok: false, status: 503, error: "لم يتم ضبط رمز GitHub PAT/TOKEN على الخادم." };
  }
  const url = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
  const inputs = {
    episode_id: String(episodeId || ""),
    mode: String(mode),
    blueprint: String(blueprint || (mode.includes("youtube") ? "athar_youtube_ar" : "athar_tiktok_ar")),
    pillar_tag: String(pillarTag || ""),
    approval_mode: String(approvalMode),
    hunt_only: "false",
    fast_test_45s: parseBoolFlag(fastTest45s) ? "true" : "false",
  };
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${gh.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "AtharStudio-Cloudflare/1.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: gh.ref, inputs }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return {
      ok: false,
      status: res.status,
      error: `GitHub Actions HTTP ${res.status}: ${errText.slice(0, 240)}`,
    };
  }
  return { ok: true, dispatched_at: new Date().toISOString(), mode, inputs };
}

function buildSlug(platform) {
  const prefix = platform === "youtube" ? "athar-yt" : "athar-tt";
  const stamp = Math.floor(Date.now() / 1000);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${stamp}-${rand}`;
}

export function resolveStageMode(stage, blueprint) {
  const isYt = String(blueprint || "").includes("youtube") || blueprint === "athar_youtube_ar";
  if (stage === "draft") {
    return isYt ? "draft_youtube_master" : "draft_tiktok_viral";
  }
  return isYt ? "render_youtube_master" : "render_tiktok_viral";
}

function applySceneOverridesToScript(sj, overrides) {
  if (!overrides || typeof overrides !== "object") return sj;
  const entries = Array.isArray(overrides) ? overrides : Object.values(overrides);
  if (entries.length === 0) return sj;

  const byKey = new Map();
  for (const ov of entries) {
    if (!ov || typeof ov !== "object") continue;
    if (ov.scene_id) byKey.set(String(ov.scene_id), ov);
    if (typeof ov.scene_index === "number") byKey.set(`idx:${ov.scene_index}`, ov);
  }

  const nextSj = { ...sj };
  if (Array.isArray(nextSj.scenes)) {
    nextSj.scenes = nextSj.scenes.map((sc, idx) => {
      const ov = byKey.get(String(sc?.id || "")) || byKey.get(`idx:${idx}`);
      if (!ov) return sc;
      const merged = { ...sc };
      if (typeof ov.literal_prop_prompt === "string") merged.literal_prop_prompt = ov.literal_prop_prompt.trim();
      if (typeof ov.broll_query === "string") merged.broll_query = ov.broll_query.trim();
      if (ov.regenerate_requested === true) {
        merged.regenerate_requested = true;
        delete merged.episode_asset_audit;
      }
      if (typeof ov.custom_override_url === "string" && ov.custom_override_url.trim()) {
        const url = ov.custom_override_url.trim();
        const isVid = ov.custom_override_type === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(url);
        merged.custom_override_url = url;
        merged.custom_override_type = isVid ? "video" : "image";
        if (isVid) {
          merged.video_url = url;
          merged.brollUrl = url;
        } else {
          merged.media_url = url;
          merged.mediaPath = url;
          merged.imageUrl = url;
          if (/\.png(?:[?#]|$)/i.test(url)) merged.cutout_url = url;
        }
      }
      return merged;
    });
  }

  const applySb = (list) =>
    Array.isArray(list)
      ? list.map((sb, idx) => {
          const ov = byKey.get(String(sb?.scene_id || "")) || byKey.get(`idx:${sb?.scene_index ?? idx}`);
          if (!ov) return sb;
          const merged = { ...sb };
          if (typeof ov.literal_prop_prompt === "string") merged.literal_prop_prompt = ov.literal_prop_prompt.trim();
          if (typeof ov.broll_query === "string") merged.broll_query = ov.broll_query.trim();
          if (ov.regenerate_requested === true) merged.regenerate_requested = true;
          if (typeof ov.custom_override_url === "string" && ov.custom_override_url.trim()) {
            const url = ov.custom_override_url.trim();
            const isVid = ov.custom_override_type === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(url);
            merged.custom_override_url = url;
            if (isVid) merged.video_url = url;
            else merged.media_url = url;
          }
          return merged;
        })
      : list;

  if (Array.isArray(nextSj.storyboard)) {
    nextSj.storyboard = applySb(nextSj.storyboard);
  }
  if (nextSj.draft_manifest && typeof nextSj.draft_manifest === "object" && Array.isArray(nextSj.draft_manifest.storyboard)) {
    nextSj.draft_manifest = {
      ...nextSj.draft_manifest,
      storyboard: applySb(nextSj.draft_manifest.storyboard),
    };
  }
  return nextSj;
}

export async function handleFactoryGateRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method !== "POST") {
    return json({ ok: false, error: "Method Not Allowed. Use POST." }, 405);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const action = String(body.action || "").trim().toLowerCase();
  const supa = getSupaConfig(env);
  const gh = getGhConfig(request, env, body);

  if (!supa.configured) {
    return json({ ok: false, error: "بيانات Supabase غير مضبوطة على الخادم." }, 503);
  }

  if (action === "save_scene_override") {
    const episodeId = String(body.episode_id || "").trim();
    if (!UUID_RE.test(episodeId)) {
      return json({ ok: false, error: "معرّف الحلقة (episode_id) غير صالح." }, 400);
    }
    const fetchRes = await supaFetch(supa, `episodes?select=*&id=eq.${encodeURIComponent(episodeId)}&limit=1`, {
      method: "GET",
      fetchImpl,
    });
    const ep = Array.isArray(fetchRes.data) ? fetchRes.data[0] : null;
    if (!ep) {
      return json({ ok: false, error: "الحلقة المطلوبة غير موجودة." }, 404);
    }
    const overrideItem = body.override && typeof body.override === "object" ? body.override : body;
    const baseSj = ep.script_json && typeof ep.script_json === "object" ? { ...ep.script_json } : {};
    const nextSj = applySceneOverridesToScript(baseSj, [overrideItem]);
    if (overrideItem.regenerate_requested === true) {
      // Clear cached asset audit so render re-sources the overridden scene cleanly
      delete nextSj.episode_asset_audit;
    }
    const patchRes = await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
      method: "PATCH",
      body: {
        script_json: nextSj,
        ...(nextSj.draft_manifest ? { draft_manifest: nextSj.draft_manifest } : {}),
        ...(Array.isArray(nextSj.storyboard) ? { storyboard: nextSj.storyboard } : {}),
      },
      fetchImpl,
    });
    if (!patchRes.ok) {
      await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
        method: "PATCH",
        body: { script_json: nextSj },
        fetchImpl,
      });
    }
    return json({
      ok: true,
      action,
      episode_id: episodeId,
      storyboard: nextSj.storyboard || nextSj.draft_manifest?.storyboard || [],
      scenes: nextSj.scenes || [],
    });
  }

  if (action === "approve_render") {
    const episodeId = String(body.episode_id || "").trim();
    if (!UUID_RE.test(episodeId)) {
      return json({ ok: false, error: "معرّف الحلقة (episode_id) غير صالح." }, 400);
    }

    const fetchRes = await supaFetch(supa, `episodes?select=*&id=eq.${encodeURIComponent(episodeId)}&limit=1`, {
      method: "GET",
      fetchImpl,
    });
    const ep = Array.isArray(fetchRes.data) ? fetchRes.data[0] : null;
    if (!ep) {
      return json({ ok: false, error: "الحلقة المطلوبة غير موجودة." }, 404);
    }

    let sj = ep.script_json && typeof ep.script_json === "object" ? { ...ep.script_json } : {};
    if (body.scene_overrides) {
      sj = applySceneOverridesToScript(sj, body.scene_overrides);
    }
    const titleOverride = String(body.title_override || "").trim();
    const coverOverride = String(body.cover_url_override || "").trim();
    if (titleOverride) {
      sj.title = titleOverride;
    }
    if (coverOverride) {
      sj.coverAHeroPath = coverOverride;
    }
    const fastTest45s = parseBoolFlag(
      body.fast_test_45s ?? body.fastTest45s ?? sj.fast_test_45s ?? sj.fastTest45s,
    );
    if (fastTest45s) {
      sj.fast_test_45s = true;
      sj.targetDurationSec = 45;
    }
    sj.workflow_stage = "rendering";
    sj.approved_at = new Date().toISOString();

    const blueprint =
      sj.blueprint_id || (ep.platform === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar");
    const mode = resolveStageMode("render", blueprint);

    await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
      method: "PATCH",
      body: {
        status: "rendering",
        error_log: null,
        ...(titleOverride ? { title: titleOverride } : {}),
        script_json: sj,
      },
      fetchImpl,
    });

    const dispatch = await dispatchWorkflow(
      gh,
      { episodeId, mode, blueprint, pillarTag: sj.pillar_tag || "", approvalMode: "auto", fastTest45s },
      fetchImpl,
    );
    if (!dispatch.ok) {
      await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
        method: "PATCH",
        body: { status: "failed", error_log: dispatch.error },
        fetchImpl,
      });
      return json({ ok: false, error: dispatch.error }, dispatch.status || 502);
    }
    return json({ ok: true, action, stage: "render", mode, episode_id: episodeId, dispatched_at: dispatch.dispatched_at });
  }

  if (action === "kill_and_regenerate") {
    const episodeId = String(body.episode_id || "").trim();
    const reason = String(body.reason || "killed_in_decision_room").trim().slice(0, 300);
    let blueprint = String(body.blueprint || "athar_youtube_ar").trim();
    let pillarTag = String(body.pillar_tag || "").trim();
    let killedTerm = String(body.rejected_angle || body.hook_text || "").trim();

    if (UUID_RE.test(episodeId)) {
      const fetchRes = await supaFetch(supa, `episodes?select=*&id=eq.${encodeURIComponent(episodeId)}&limit=1`, {
        method: "GET",
        fetchImpl,
      });
      const ep = Array.isArray(fetchRes.data) ? fetchRes.data[0] : null;
      if (ep) {
        const sj = ep.script_json && typeof ep.script_json === "object" ? { ...ep.script_json } : {};
        blueprint = String(body.blueprint || sj.blueprint_id || (ep.platform === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar"));
        pillarTag = pillarTag || String(sj.pillar_tag || "");
        killedTerm = killedTerm || String(sj.hunter_brief?.contrarian_hook_seed || sj.title || ep.title || "").trim();
        sj.workflow_stage = "killed";
        sj.killed_reason = reason;
        sj.killed_at = new Date().toISOString();

        // Mark killed episode as failed/cancelled gracefully (never crash if CHECK rejects 'cancelled')
        const patchKilled = await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
          method: "PATCH",
          body: { status: "cancelled", error_log: `تم إعدام المسودة: ${reason}`, script_json: sj },
          fetchImpl,
        });
        if (!patchKilled.ok) {
          await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(episodeId)}`, {
            method: "PATCH",
            body: { status: "failed", error_log: `تم إعدام المسودة: ${reason}`, script_json: sj },
            fetchImpl,
          });
        }
      }
    }

    // Persist rejected angle into Anti-Cliché Memory (`editorial_blacklist`)
    let memoryRecorded = false;
    if (killedTerm && killedTerm.length >= 4) {
      const blRes = await supaFetch(supa, "editorial_blacklist", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: {
          term: killedTerm.slice(0, 140),
          category: "killed_angle",
          active: true,
          notes: reason,
        },
        fetchImpl,
      });
      memoryRecorded = blRes.ok;
    }

    // Immediately create fresh placeholder and dispatch `stage="draft"`
    const isYt = blueprint.includes("youtube");
    const platform = isYt ? "youtube" : "tiktok";
    const freshSlug = buildSlug(platform);
    const freshRes = await supaFetch(supa, "episodes", {
      method: "POST",
      body: {
        slug: freshSlug,
        platform,
        target_duration_sec: isYt ? 300 : 50,
        user_prompt: "autopilot",
        status: "drafting",
        script_json: {
          slug: freshSlug,
          platform,
          blueprint_id: blueprint,
          production_mode: isYt ? "youtube_master" : "tiktok_viral",
          pillar_tag: pillarTag,
          workflow_stage: "drafting",
          ...(isYt ? { enforce_documentary_pillars: true } : {}),
          auto_generated: true,
          scenes: [],
        },
      },
      fetchImpl,
    });
    const freshEp = Array.isArray(freshRes.data) ? freshRes.data[0] : freshRes.data;
    if (!freshRes.ok || !freshEp?.id) {
      return json({ ok: false, error: "تم تسجيل الرفض لكن تعذر إنشاء مسودة جديدة." }, 502);
    }

    const mode = resolveStageMode("draft", blueprint);
    const dispatch = await dispatchWorkflow(
      gh,
      { episodeId: freshEp.id, mode, blueprint, pillarTag, approvalMode: "manual" },
      fetchImpl,
    );
    if (!dispatch.ok) {
      return json({ ok: false, error: dispatch.error, memory_recorded: memoryRecorded }, dispatch.status || 502);
    }

    return json({
      ok: true,
      action,
      stage: "draft",
      mode,
      killed_episode_id: episodeId || null,
      new_episode_id: freshEp.id,
      memory_recorded: memoryRecorded,
      dispatched_at: dispatch.dispatched_at,
    });
  }

  if (action === "dispatch_draft") {
    const blueprint = String(body.blueprint || "athar_youtube_ar").trim();
    const isYt = blueprint.includes("youtube");
    const platform = isYt ? "youtube" : "tiktok";
    const topic = String(body.topic || "autopilot").trim();
    const pillarTag = String(body.pillar_tag || "").trim();
    const fastTest45s = parseBoolFlag(body.fast_test_45s ?? body.fastTest45s);
    const targetDuration = fastTest45s ? 45 : (isYt ? 300 : 50);
    const slug = buildSlug(platform);

    const insRes = await supaFetch(supa, "episodes", {
      method: "POST",
      body: {
        slug,
        platform,
        target_duration_sec: targetDuration,
        user_prompt: topic,
        status: "drafting",
        script_json: {
          slug,
          platform,
          blueprint_id: blueprint,
          production_mode: isYt ? "youtube_master" : "tiktok_viral",
          pillar_tag: pillarTag,
          workflow_stage: "drafting",
          targetDurationSec: targetDuration,
          ...(fastTest45s ? { fast_test_45s: true } : {}),
          ...(isYt ? { enforce_documentary_pillars: true } : {}),
          auto_generated: topic === "autopilot",
          scenes: [],
        },
      },
      fetchImpl,
    });
    const ep = Array.isArray(insRes.data) ? insRes.data[0] : insRes.data;
    if (!insRes.ok || !ep?.id) {
      return json({ ok: false, error: "تعذر إنشاء سجل المسودة في قاعدة البيانات." }, 502);
    }

    const mode = resolveStageMode("draft", blueprint);
    const dispatch = await dispatchWorkflow(
      gh,
      { episodeId: ep.id, mode, blueprint, pillarTag, approvalMode: "manual", fastTest45s },
      fetchImpl,
    );
    if (!dispatch.ok) {
      await supaFetch(supa, `episodes?id=eq.${encodeURIComponent(ep.id)}`, {
        method: "PATCH",
        body: { status: "failed", error_log: dispatch.error },
        fetchImpl,
      });
      return json({ ok: false, error: dispatch.error }, dispatch.status || 502);
    }
    return json({ ok: true, action, stage: "draft", mode, fast_test_45s: fastTest45s, episode: ep, dispatched_at: dispatch.dispatched_at });
  }

  return json({ ok: false, error: `Unsupported action: ${action}` }, 400);
}

export async function onRequest(context) {
  try {
    return await handleFactoryGateRequest(context.request, context.env, fetch);
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : String(err || "Unexpected factory-gate error") },
      500,
    );
  }
}
