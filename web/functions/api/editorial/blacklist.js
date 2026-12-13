import {
  jsonResponse,
  resolveSupabaseReadKey,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  supabaseRestRequest,
} from "../../../_shared/editorial-helpers.js";
import { UUID_RE, readJsonObjectBody } from "../../../_shared/track-b-auth.js";

const VALID_CATEGORIES = new Set([
  "cliche",
  "overused_book",
  "overused_author",
  "canned_cliche",
  "banned_topic",
]);

export async function handleBlacklistRequest(request, env, fetchImpl = fetch) {
  const supa = resolveSupabaseServiceEnv(env);
  const readKey = resolveSupabaseReadKey(supa);
  const secrets = [supa.serviceRoleKey, supa.anonKey].filter(Boolean);

  if (request.method === "GET") {
    if (!supa.url || !readKey) {
      return jsonResponse({ ok: false, error: "إعدادات Supabase غير مكتملة." }, 503);
    }
    const reqUrl = new URL(request.url);
    const includeInactive = reqUrl.searchParams.get("include_inactive") === "1";
    const filter = includeInactive ? "" : "&active=eq.true";
    const res = await supabaseRestRequest(
      supa,
      `editorial_blacklist?select=id,term,category,active,notes,created_at${filter}&order=created_at.desc`,
      { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
    );
    if (!res.ok) {
      return jsonResponse({ ok: false, error: res.error, items: [] }, 502);
    }
    return jsonResponse(
      { ok: true, items: Array.isArray(res.data) ? res.data : [] },
      200,
    );
  }

  if (!supa.configured) {
    return jsonResponse(
      { ok: false, error: "بيانات Supabase Service Role غير مضبوطة على الخادم." },
      503,
    );
  }

  if (request.method === "POST") {
    const parsed = await readJsonObjectBody(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;

    const term = String(body.term || "").replace(/\s+/g, " ").trim();
    if (term.length < 2 || term.length > 140) {
      return jsonResponse(
        { ok: false, error: "يجب أن يكون المصطلح بين حرفين و 140 حرفاً." },
        400,
      );
    }

    const rawCategory = String(body.category || "cliche").trim();
    const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : "cliche";
    const notes = body.notes ? String(body.notes).trim().slice(0, 300) : null;

    const upsertRes = await supabaseRestRequest(
      supa,
      "editorial_blacklist?on_conflict=term",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: {
          term,
          category,
          active: true,
          notes,
        },
        fetchImpl,
        extraSecrets: secrets,
      },
    );
    if (!upsertRes.ok) {
      return jsonResponse({ ok: false, error: upsertRes.error }, 502);
    }
    const created = Array.isArray(upsertRes.data) ? upsertRes.data[0] : upsertRes.data;
    return jsonResponse({ ok: true, item: created }, 200);
  }

  if (request.method === "DELETE") {
    const reqUrl = new URL(request.url);
    let targetId = String(reqUrl.searchParams.get("id") || "").trim();
    if (!targetId) {
      const parsed = await readJsonObjectBody(request).catch(() => ({ ok: false }));
      if (parsed.ok && parsed.body?.id) {
        targetId = String(parsed.body.id).trim();
      }
    }

    if (!UUID_RE.test(targetId)) {
      return jsonResponse({ ok: false, error: "معرّف العنصر (id) غير صالح." }, 400);
    }

    const delRes = await supabaseRestRequest(
      supa,
      `editorial_blacklist?id=eq.${encodeURIComponent(targetId)}`,
      {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
        fetchImpl,
        extraSecrets: secrets,
      },
    );
    if (!delRes.ok) {
      return jsonResponse({ ok: false, error: delRes.error }, 502);
    }
    const removed = Array.isArray(delRes.data) ? delRes.data : [];
    if (removed.length === 0) {
      return jsonResponse({ ok: false, error: "العنصر غير موجود أو تم حذفه مسبقاً." }, 404);
    }
    return jsonResponse({ ok: true, deleted: removed[0] }, 200);
  }

  return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET, POST, or DELETE." }, 405, {
    Allow: "GET, POST, DELETE",
  });
}

export async function onRequest(context) {
  try {
    return await handleBlacklistRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial blacklist error");
  }
}
