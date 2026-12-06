export const MIN_PASSPHRASE_LENGTH = 16;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;
export const EPISODE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DEFAULT_GITHUB_REPO = "mosabking40-svg/motion-studio";

const QUERY_KEY_RE = /([?&]key=)[^&\s"']+/gi;
const BEARER_RE = /\b(Bearer\s+)[^\s"',}]+/gi;
const APIKEY_HEADER_RE = /((?:"apikey"|'apikey'|apikey)\s*:\s*)[^\s"',}]+/gi;
const GOOG_HEADER_RE = /((?:"x-goog-api-key"|'x-goog-api-key'|x-goog-api-key)\s*:\s*)[^\s"',}]+/gi;
const KNOWN_TOKEN_PREFIX_RE =
  /\b(?:AIza[0-9A-Za-z_-]{16,}|gsk_[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z_]{10,}|github_pat_[0-9A-Za-z_]{10,}|eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,})\b/g;

/**
 * Return a JSON HTTP response with strict no-store cache headers.
 */
export function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

/**
 * Safely read a case-insensitive header from a Fetch Request or mock request.
 */
export function getRequestHeader(request, headerName) {
  if (!request || !request.headers) return null;
  if (typeof request.headers.get === "function") {
    return request.headers.get(headerName);
  }
  const target = headerName.toLowerCase();
  for (const [k, v] of Object.entries(request.headers)) {
    if (k.toLowerCase() === target) {
      return typeof v === "string" ? v : String(v);
    }
  }
  return null;
}

/**
 * Compute SHA-256 bytes using Web Crypto API (Cloudflare Workers & Node stdlib compatible).
 */
export async function sha256Bytes(str) {
  const bytes = new TextEncoder().encode(String(str ?? ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest);
}

/**
 * Compute lowercase hex SHA-256 digest of a string.
 */
export async function sha256Hex(str) {
  const bytes = await sha256Bytes(str);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Constant-time equality over SHA-256 digests with a fixed-length byte XOR loop.
 */
export async function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  const [digestA, digestB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = digestA.length ^ digestB.length;
  for (let i = 0; i < digestA.length; i += 1) {
    diff |= digestA[i] ^ digestB[i];
  }
  return diff === 0;
}

/**
 * Return a safe masked preview of an API key (never exposes raw secret).
 */
export function maskSecretValue(secret) {
  const raw = typeof secret === "string" ? secret.trim() : "";
  if (raw.length >= 12) {
    return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
  }
  return "••••";
}

/**
 * Redact known secrets, URL-encoded variants, auth headers, and token patterns.
 */
export function scrubSecretText(text, secrets = []) {
  if (text === null || text === undefined) return "";
  let scrubbed = typeof text === "string" ? text : String(text);

  const variants = new Set();
  for (const secret of secrets) {
    if (typeof secret !== "string") continue;
    const trimmed = secret.trim();
    if (trimmed.length < 4) continue;
    variants.add(secret);
    variants.add(trimmed);
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded.length >= 4) variants.add(encoded);
    } catch {
      // Ignore malformed UTF-16 surrogates
    }
  }

  for (const variant of [...variants].sort((x, y) => y.length - x.length)) {
    if (scrubbed.includes(variant)) {
      scrubbed = scrubbed.split(variant).join("[REDACTED]");
    }
  }

  return scrubbed
    .replace(QUERY_KEY_RE, "$1[REDACTED]")
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(APIKEY_HEADER_RE, "$1[REDACTED]")
    .replace(GOOG_HEADER_RE, "$1[REDACTED]")
    .replace(KNOWN_TOKEN_PREFIX_RE, "[REDACTED]");
}

/**
 * Resolve Supabase REST URL and keys using existing Cloudflare Pages conventions.
 */
export function resolveSupabaseServiceEnv(env) {
  const url = String((env && (env.SUPABASE_URL || env.VITE_SUPABASE_URL)) || "")
    .trim()
    .replace(/\/+$/, "");
  const serviceRoleKey = String((env && env.SUPABASE_SERVICE_ROLE_KEY) || "").trim();
  const anonKey = String((env && (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY)) || "").trim();
  return {
    url,
    serviceRoleKey,
    anonKey,
    configured: Boolean(url && serviceRoleKey),
  };
}

/**
 * Resolve GitHub token and owner/repo using existing Cloudflare Pages conventions.
 */
export function resolveGithubEnv(env) {
  const token = String((env && (env.GITHUB_TOKEN || env.GH_TOKEN)) || "").trim();
  const rawOwner = String((env && env.GITHUB_OWNER) || "").trim();
  const rawRepo = String((env && env.GITHUB_REPO) || "").trim();
  const rawRepository = String((env && env.GITHUB_REPOSITORY) || "").trim();

  const [defaultOwner, defaultRepo] = DEFAULT_GITHUB_REPO.split("/");
  let owner = defaultOwner;
  let repo = defaultRepo;

  if (rawOwner && rawRepo) {
    owner = rawOwner;
    repo = rawRepo.includes("/") ? rawRepo.split("/").pop() || defaultRepo : rawRepo;
  } else if (rawRepo.includes("/")) {
    const [o, r] = rawRepo.split("/");
    if (o && r) {
      owner = o.trim();
      repo = r.trim();
    }
  } else if (rawRepository.includes("/")) {
    const [o, r] = rawRepository.split("/");
    if (o && r) {
      owner = o.trim();
      repo = r.trim();
    }
  } else {
    if (rawOwner) owner = rawOwner;
    if (rawRepo) repo = rawRepo;
  }

  const ref = String((env && (env.GITHUB_REF || env.GITHUB_BRANCH)) || "main").trim() || "main";
  return {
    token,
    owner,
    repo,
    ref,
    fullRepo: `${owner}/${repo}`,
    configured: Boolean(token),
  };
}

/**
 * Safely parse a JSON object request body.
 */
export async function readJsonObjectBody(request) {
  let parsed;
  try {
    parsed = await request.json();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "Request body must be valid JSON." }, 400),
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: "Request body must be a JSON object." }, 400),
    };
  }
  return { ok: true, body: parsed };
}

/**
 * Execute a Supabase PostgREST request with scrubbed error handling.
 */
export async function supabaseRestRequest(
  supa,
  pathAndQuery,
  { method = "GET", headers = {}, body, apiKey, fetchImpl = fetch, extraSecrets = [] } = {},
) {
  const authKey = apiKey || supa.serviceRoleKey;
  const secrets = [supa.serviceRoleKey, authKey, ...extraSecrets].filter(Boolean);
  const endpoint = `${supa.url}/rest/v1/${pathAndQuery}`;

  const reqHeaders = {
    apikey: authKey,
    Authorization: `Bearer ${authKey}`,
    Accept: "application/json",
    ...headers,
  };

  const init = { method, headers: reqHeaders };
  if (body !== undefined) {
    if (!reqHeaders["Content-Type"]) {
      reqHeaders["Content-Type"] = "application/json; charset=utf-8";
    }
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }

  let res;
  try {
    res = await fetchImpl(endpoint, init);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 502,
      data: null,
      error: scrubSecretText(`Supabase request failed: ${rawMsg}`, secrets),
    };
  }

  const text = await res.text().catch(() => "");
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const rawDetail =
      (parsed && typeof parsed === "object" && (parsed.message || parsed.error || parsed.hint)) ||
      text ||
      `HTTP ${res.status}`;
    return {
      ok: false,
      status: res.status,
      data: parsed,
      error: scrubSecretText(`Supabase error (${res.status}): ${String(rawDetail).slice(0, 300)}`, secrets),
    };
  }

  return {
    ok: true,
    status: res.status,
    data: parsed,
    error: null,
  };
}

/**
 * Convert an auth failure result into a standard HTTP JSON response.
 */
export function authFailureResponse(auth) {
  const headers = auth.retryAfterSec !== undefined ? { "Retry-After": String(auth.retryAfterSec) } : {};
  const payload = {
    ok: false,
    error: auth.error || "Unauthorized",
  };
  if (auth.retryAfterSec !== undefined) {
    payload.retryAfterSec = auth.retryAfterSec;
  }
  if (auth.attemptsRemaining !== undefined) {
    payload.attemptsRemaining = auth.attemptsRemaining;
  }
  return jsonResponse(payload, auth.status || 401, headers);
}

/**
 * Verify X-Track-B-Passphrase against TRACK_B_ADMIN_PIN using SHA-256 constant-time
 * equality and Supabase DB-backed brute-force lockout (5 failures -> 15 min lock).
 */
export async function verifyPassphraseWithDbLockout(request, env, fetchImpl = fetch) {
  const adminPin = typeof env?.TRACK_B_ADMIN_PIN === "string" ? env.TRACK_B_ADMIN_PIN : "";
  if (
    !adminPin ||
    adminPin.length < MIN_PASSPHRASE_LENGTH ||
    adminPin.trim().length < MIN_PASSPHRASE_LENGTH
  ) {
    return {
      ok: false,
      status: 503,
      error: `TRACK_B_ADMIN_PIN must be configured with >= ${MIN_PASSPHRASE_LENGTH} characters.`,
    };
  }

  const supa = resolveSupabaseServiceEnv(env);
  if (!supa.configured) {
    return {
      ok: false,
      status: 503,
      error: "Supabase service credentials (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) must be configured.",
    };
  }

  const clientIp = (getRequestHeader(request, "CF-Connecting-IP") || "unknown").trim() || "unknown";
  const clientHash = await sha256Hex(`${clientIp}:track_b_admin`);
  const providedHeader = getRequestHeader(request, "X-Track-B-Passphrase");
  const providedPassphrase = typeof providedHeader === "string" ? providedHeader : "";
  const extraSecrets = [adminPin, providedPassphrase];

  const lookup = await supabaseRestRequest(
    supa,
    `track_b_admin_lockout?select=client_hash,failed_attempts,locked_until&client_hash=eq.${encodeURIComponent(clientHash)}&limit=1`,
    { method: "GET", fetchImpl, extraSecrets },
  );
  if (!lookup.ok) {
    return {
      ok: false,
      status: 503,
      error: "Unable to verify Track-B admin lockout state.",
    };
  }

  const rows = Array.isArray(lookup.data) ? lookup.data : [];
  const existing = rows.length > 0 && rows[0] && typeof rows[0] === "object" ? rows[0] : null;
  const nowMs = Date.now();

  let lockoutExpired = false;
  if (existing && existing.locked_until) {
    const lockedUntilMs = Date.parse(existing.locked_until);
    if (Number.isFinite(lockedUntilMs)) {
      if (lockedUntilMs > nowMs) {
        const retryAfterSec = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
        return {
          ok: false,
          status: 429,
          retryAfterSec,
          error: "Too many failed attempts. Locked temporarily.",
        };
      }
      lockoutExpired = true;
    }
  }

  const matched = await constantTimeEqual(providedPassphrase, adminPin);
  if (!matched) {
    const rawFailed = Number(existing?.failed_attempts ?? 0);
    const prevAttempts = lockoutExpired ? 0 : Math.max(0, Number.isFinite(rawFailed) ? Math.trunc(rawFailed) : 0);
    const nextAttempts = prevAttempts + 1;
    const lockedUntil =
      nextAttempts >= MAX_FAILED_ATTEMPTS
        ? new Date(nowMs + LOCKOUT_MINUTES * 60 * 1000).toISOString()
        : null;
    const attemptsRemaining = Math.max(0, MAX_FAILED_ATTEMPTS - nextAttempts);

    const persistRes = await supabaseRestRequest(
      supa,
      "track_b_admin_lockout?on_conflict=client_hash",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: {
          client_hash: clientHash,
          failed_attempts: nextAttempts,
          locked_until: lockedUntil,
          updated_at: new Date(nowMs).toISOString(),
        },
        fetchImpl,
        extraSecrets,
      },
    );
    if (!persistRes.ok) {
      return {
        ok: false,
        status: 503,
        error: "Unable to persist Track-B admin lockout state.",
      };
    }

    return {
      ok: false,
      status: 401,
      attemptsRemaining,
      error: "Invalid Track-B admin passphrase.",
    };
  }

  const resetRes = await supabaseRestRequest(
    supa,
    "track_b_admin_lockout?on_conflict=client_hash",
    {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: {
        client_hash: clientHash,
        failed_attempts: 0,
        locked_until: null,
        updated_at: new Date(nowMs).toISOString(),
      },
      fetchImpl,
      extraSecrets,
    },
  );
  if (!resetRes.ok) {
    return {
      ok: false,
      status: 503,
      error: "Unable to reset Track-B admin lockout state.",
    };
  }

  return { ok: true };
}
