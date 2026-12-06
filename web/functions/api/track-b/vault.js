import {
  UUID_RE,
  authFailureResponse,
  getRequestHeader,
  jsonResponse,
  maskSecretValue,
  readJsonObjectBody,
  resolveSupabaseServiceEnv,
  scrubSecretText,
  supabaseRestRequest,
  verifyPassphraseWithDbLockout,
} from "../../../_shared/track-b-auth.js";

const VALID_PROVIDERS = new Set(["gemini", "groq"]);
const KEY_NAME_RE = /^[a-z0-9_-]{3,40}$/;

function toMaskedVaultRow(row, fallbackSecret = "") {
  return {
    id: row.id ?? null,
    provider: row.provider,
    key_name: row.key_name,
    masked_preview: maskSecretValue(
      typeof row.secret_value === "string" && row.secret_value ? row.secret_value : fallbackSecret,
    ),
    priority: Number(row.priority ?? 20),
    is_active: Boolean(row.is_active),
    updated_at: row.updated_at || row.created_at || null,
  };
}

/**
 * Handle POST /api/track-b/vault requests (strictly passphrase-locked, masked-only responses).
 */
export async function handleVaultRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "Method Not Allowed. Use POST with X-Track-B-Passphrase." },
      405,
      { Allow: "POST" },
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
  const supa = resolveSupabaseServiceEnv(env);
  const baseSecrets = [env?.TRACK_B_ADMIN_PIN || "", providedPassphrase];

  if (action === "list") {
    const res = await supabaseRestRequest(
      supa,
      "track_b_vault?select=id,provider,key_name,secret_value,priority,is_active,created_at,updated_at&order=priority.asc,key_name.asc",
      { method: "GET", fetchImpl, extraSecrets: baseSecrets },
    );
    if (!res.ok) {
      return jsonResponse({ ok: false, error: res.error }, 502);
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    const keys = rows.map((row) => toMaskedVaultRow(row));
    return jsonResponse({ ok: true, keys }, 200);
  }

  if (action === "upsert") {
    const provider = String(body.provider || "").trim().toLowerCase();
    if (!VALID_PROVIDERS.has(provider)) {
      return jsonResponse(
        { ok: false, error: "Invalid provider: must be 'gemini' or 'groq'." },
        400,
      );
    }

    const keyName = String(body.key_name || "").trim();
    if (!KEY_NAME_RE.test(keyName)) {
      return jsonResponse(
        { ok: false, error: "Invalid key_name: must match ^[a-z0-9_-]{3,40}$." },
        400,
      );
    }

    const rawSecret = typeof body.secret_value === "string" ? body.secret_value.trim() : "";
    if (rawSecret.length < 10 || rawSecret.length > 512 || /[\r\n]/.test(rawSecret)) {
      return jsonResponse(
        { ok: false, error: "Invalid secret_value: must be a single-line string of at least 10 characters." },
        400,
      );
    }

    let priority = provider === "gemini" ? 20 : 30;
    if (body.priority !== undefined && body.priority !== null && body.priority !== "") {
      if (typeof body.priority === "boolean") {
        return jsonResponse({ ok: false, error: "priority must be an integer between 1 and 100." }, 400);
      }
      const parsedPriority = Number(body.priority);
      if (!Number.isInteger(parsedPriority) || parsedPriority < 1 || parsedPriority > 100) {
        return jsonResponse({ ok: false, error: "priority must be an integer between 1 and 100." }, 400);
      }
      priority = parsedPriority;
    }

    let isActive = true;
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") {
        return jsonResponse({ ok: false, error: "is_active must be a boolean." }, 400);
      }
      isActive = body.is_active;
    }

    const nowIso = new Date().toISOString();
    const res = await supabaseRestRequest(supa, "track_b_vault?on_conflict=key_name", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: {
        provider,
        key_name: keyName,
        secret_value: rawSecret,
        priority,
        is_active: isActive,
        updated_at: nowIso,
      },
      fetchImpl,
      extraSecrets: [...baseSecrets, rawSecret],
    });
    if (!res.ok) {
      return jsonResponse(
        { ok: false, error: scrubSecretText(res.error, [...baseSecrets, rawSecret]) },
        502,
      );
    }

    const returnedRows = Array.isArray(res.data) ? res.data : [];
    const savedRow = returnedRows[0] || {
      id: null,
      provider,
      key_name: keyName,
      priority,
      is_active: isActive,
      updated_at: nowIso,
    };
    return jsonResponse({ ok: true, key: toMaskedVaultRow(savedRow, rawSecret) }, 200);
  }

  if (action === "toggle") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!UUID_RE.test(id)) {
      return jsonResponse({ ok: false, error: "Invalid vault key id (expected UUID)." }, 400);
    }

    let nextActive;
    if (typeof body.is_active === "boolean") {
      nextActive = body.is_active;
    } else if (body.is_active !== undefined) {
      return jsonResponse({ ok: false, error: "is_active must be a boolean." }, 400);
    } else {
      const lookup = await supabaseRestRequest(
        supa,
        `track_b_vault?select=id,is_active&id=eq.${encodeURIComponent(id)}&limit=1`,
        { method: "GET", fetchImpl, extraSecrets: baseSecrets },
      );
      if (!lookup.ok) {
        return jsonResponse({ ok: false, error: lookup.error }, 502);
      }
      const existingRows = Array.isArray(lookup.data) ? lookup.data : [];
      if (existingRows.length === 0) {
        return jsonResponse({ ok: false, error: "Vault key not found." }, 404);
      }
      nextActive = !Boolean(existingRows[0].is_active);
    }

    const patchRes = await supabaseRestRequest(
      supa,
      `track_b_vault?id=eq.${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: {
          is_active: nextActive,
          updated_at: new Date().toISOString(),
        },
        fetchImpl,
        extraSecrets: baseSecrets,
      },
    );
    if (!patchRes.ok) {
      return jsonResponse({ ok: false, error: patchRes.error }, 502);
    }
    const updatedRows = Array.isArray(patchRes.data) ? patchRes.data : [];
    if (updatedRows.length === 0) {
      return jsonResponse({ ok: false, error: "Vault key not found." }, 404);
    }
    return jsonResponse({ ok: true, key: toMaskedVaultRow(updatedRows[0]) }, 200);
  }

  if (action === "delete") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!UUID_RE.test(id)) {
      return jsonResponse({ ok: false, error: "Invalid vault key id (expected UUID)." }, 400);
    }

    const delRes = await supabaseRestRequest(
      supa,
      `track_b_vault?id=eq.${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
        fetchImpl,
        extraSecrets: baseSecrets,
      },
    );
    if (!delRes.ok) {
      return jsonResponse({ ok: false, error: delRes.error }, 502);
    }
    const deletedRows = Array.isArray(delRes.data) ? delRes.data : [];
    if (deletedRows.length === 0) {
      return jsonResponse({ ok: false, error: "Vault key not found." }, 404);
    }
    return jsonResponse({ ok: true, deleted: true, id }, 200);
  }

  return jsonResponse(
    { ok: false, error: "Unsupported vault action. Expected list, upsert, toggle, or delete." },
    400,
  );
}

/**
 * Cloudflare Pages Function entry point for /api/track-b/vault.
 */
export async function onRequest(context) {
  return handleVaultRequest(context.request, context.env, fetch);
}
