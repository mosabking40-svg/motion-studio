const DEFAULT_ALLOWED_URL_PREFIXES = [
  "https://github.com/mosabking40-svg/motion-studio/releases/download/",
  "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/",
];
const DEFAULT_SUPABASE_HOST = "vssfuwvagfmhozoyqmxw.supabase.co";

const ALLOWED_EXTENSION_MIME_TYPES = {
  mp4: "video/mp4",
  wav: "audio/wav",
  html: "text/html; charset=utf-8",
  png: "image/png",
  json: "application/json",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  txt: "text/plain; charset=utf-8",
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;

function sanitizeFilename(rawName) {
  const cleaned = String(rawName || "")
    .replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.(mp4|wav|html|png|json|jpe?g|webp|txt)$/i, "")
    .replace(/\.+$/, "")
    .trim();

  return cleaned || "athar-episode";
}

function encodeRFC5987(str) {
  return encodeURIComponent(str).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function isIpOrLocalhost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".")
  ) {
    return true;
  }
  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) {
    return true;
  }
  if (/^\d+(?:\.\d+){0,3}$/.test(host)) {
    return true;
  }
  return false;
}

function decodePathnameSafely(pathname) {
  let current = String(pathname || "");
  for (let i = 0; i < 3; i += 1) {
    let next;
    try {
      next = decodeURIComponent(current);
    } catch {
      return { ok: false, decoded: current };
    }
    if (next === current) break;
    current = next;
  }
  return { ok: true, decoded: current };
}

function hasPathTraversal(rawPath, parsedPathname) {
  const decodedPathCheck = decodePathnameSafely(parsedPathname);
  if (!decodedPathCheck.ok) {
    return { invalidEncoding: true, traversal: false };
  }
  const rawDecodedCheck = decodePathnameSafely(rawPath);
  if (!rawDecodedCheck.ok) {
    return { invalidEncoding: true, traversal: false };
  }
  const candidates = [
    String(rawPath || ""),
    rawDecodedCheck.decoded,
    String(parsedPathname || ""),
    decodedPathCheck.decoded,
  ];
  for (const candidate of candidates) {
    if (candidate.includes("..") || candidate.includes("\\")) {
      return { invalidEncoding: false, traversal: true };
    }
  }
  return { invalidEncoding: false, traversal: false };
}

function resolveAllowedStorageConfig(env) {
  const prefixes = [...DEFAULT_ALLOWED_URL_PREFIXES];
  const supabaseHosts = new Set([DEFAULT_SUPABASE_HOST]);

  const envSupaUrl = String((env && (env.SUPABASE_URL || env.VITE_SUPABASE_URL)) || "").trim();
  if (envSupaUrl) {
    try {
      const parsed = new URL(envSupaUrl);
      if (
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        !isIpOrLocalhost(parsed.hostname)
      ) {
        const host = parsed.hostname.toLowerCase();
        supabaseHosts.add(host);
        const prefix = `${parsed.origin}/storage/v1/object/public/`;
        if (!prefixes.includes(prefix)) {
          prefixes.push(prefix);
        }
      }
    } catch {
      // Ignore malformed SUPABASE_URL env value
    }
  }

  const ghOwner = String((env && env.GITHUB_OWNER) || "").trim();
  const ghRepo = String((env && env.GITHUB_REPO) || "").trim();
  if (/^[A-Za-z0-9_.-]+$/.test(ghOwner) && /^[A-Za-z0-9_.-]+$/.test(ghRepo)) {
    const ghPrefix = `https://github.com/${ghOwner}/${ghRepo}/releases/download/`;
    if (!prefixes.includes(ghPrefix)) {
      prefixes.push(ghPrefix);
    }
  }

  return { prefixes, supabaseHosts };
}

function extractPathExtension(pathname) {
  const segment = String(pathname || "").split("/").pop() || "";
  const match = segment.match(/\.([a-z0-9]{1,10})$/i);
  return match ? match[1].toLowerCase() : "";
}

function isAllowedRedirectHost(hostname, supabaseHosts) {
  const host = String(hostname || "").toLowerCase();
  if (host === "github.com") return true;
  if (host.endsWith(".githubusercontent.com") && host.length > ".githubusercontent.com".length) {
    return true;
  }
  if (host.endsWith(".blob.core.windows.net") && host.length > ".blob.core.windows.net".length) {
    return true;
  }
  return supabaseHosts.has(host);
}

function validateRedirectUrl(location, currentHref, supabaseHosts) {
  const rawLocation = String(location || "").trim();
  if (!rawLocation || /[\x00-\x1f\x7f]/.test(rawLocation)) {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  let parsed;
  try {
    parsed = new URL(rawLocation, currentHref);
  } catch {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  if (/^https:\/\//i.test(rawLocation)) {
    const afterScheme = rawLocation.slice("https://".length);
    const authorityEnd = afterScheme.search(/[/?#]/);
    const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
    if (rawAuthority.includes("@") || rawAuthority.includes("\\")) {
      return { ok: false, status: 403, error: "Forbidden redirect target" };
    }
  }

  if (parsed.username || parsed.password || parsed.port !== "" || isIpOrLocalhost(parsed.hostname)) {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  const rawPath = /^https:\/\//i.test(rawLocation)
    ? (() => {
        const afterScheme = rawLocation.slice("https://".length);
        const idx = afterScheme.search(/[/?#]/);
        return idx === -1 ? "" : afterScheme.slice(idx).split(/[?#]/, 1)[0];
      })()
    : rawLocation.split(/[?#]/, 1)[0];

  const traversalCheck = hasPathTraversal(rawPath, parsed.pathname);
  if (traversalCheck.invalidEncoding || traversalCheck.traversal) {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  if (!isAllowedRedirectHost(parsed.hostname, supabaseHosts)) {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }

  return { ok: true, href: parsed.href };
}

/**
 * Validate and normalize an upstream download URL against strict HTTPS allowlists and SSRF guards.
 */
export function validateDownloadUrl(rawUrl, env) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { ok: false, status: 400, error: "Missing url parameter" };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, status: 400, error: "Invalid url parameter" };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, status: 400, error: "Invalid url parameter" };
  }

  if (parsed.protocol !== "https:" || !/^https:\/\//i.test(trimmed)) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  const afterScheme = trimmed.slice("https://".length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  if (
    parsed.username ||
    parsed.password ||
    rawAuthority.includes("@") ||
    rawAuthority.includes("\\")
  ) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  if (isIpOrLocalhost(parsed.hostname)) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  const afterAuthority = authorityEnd === -1 ? "" : afterScheme.slice(authorityEnd);
  const rawPath = afterAuthority.split(/[?#]/, 1)[0];
  const traversalCheck = hasPathTraversal(rawPath, parsed.pathname);
  if (traversalCheck.invalidEncoding) {
    return { ok: false, status: 400, error: "Invalid url parameter" };
  }
  if (traversalCheck.traversal) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  const { prefixes, supabaseHosts } = resolveAllowedStorageConfig(env);
  const originAndPath = `${parsed.origin}${parsed.pathname}`;
  const matchedPrefix = prefixes.find((prefix) => originAndPath.startsWith(prefix));
  if (!matchedPrefix) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  const relativePath = originAndPath.slice(matchedPrefix.length);
  if (!relativePath || relativePath.endsWith("/")) {
    return { ok: false, status: 400, error: "URL must point to a downloadable file" };
  }

  return {
    ok: true,
    url: parsed,
    href: parsed.href,
    supabaseHosts,
  };
}

/**
 * Handle GET/HEAD /api/download requests with zero-buffer streaming and anti-SSRF redirect guards.
 */
export async function handleDownloadRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const reqUrl = new URL(request.url);
  const targetParam = reqUrl.searchParams.get("url") || "";
  const rawName = reqUrl.searchParams.get("name") || "athar-episode";
  const rawExt = (reqUrl.searchParams.get("ext") || "")
    .trim()
    .toLowerCase()
    .replace(/^\./, "");

  const validation = validateDownloadUrl(targetParam, env);
  if (!validation.ok) {
    return new Response(validation.error, { status: validation.status });
  }

  const pathExt = extractPathExtension(validation.url.pathname);
  if (pathExt && !Object.prototype.hasOwnProperty.call(ALLOWED_EXTENSION_MIME_TYPES, pathExt)) {
    return new Response("Unsupported file extension", { status: 400 });
  }
  if (rawExt && !Object.prototype.hasOwnProperty.call(ALLOWED_EXTENSION_MIME_TYPES, rawExt)) {
    return new Response("Unsupported file extension", { status: 400 });
  }

  const ext = pathExt || rawExt;
  if (!ext) {
    return new Response("Unsupported file extension", { status: 400 });
  }

  const cleanName = sanitizeFilename(rawName);
  const fullFilename = `${cleanName}.${ext}`;
  const asciiFallback = /^[A-Za-z0-9._-]+$/.test(cleanName)
    ? `${cleanName}.${ext}`
    : `athar-video.${ext}`;

  const upstreamHeaders = new Headers();
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    upstreamHeaders.set("Range", rangeHeader);
  }

  let currentUrl = validation.href;
  let upstream = null;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const reqHeaders = new Headers(upstreamHeaders);
    const curHost = new URL(currentUrl).hostname.toLowerCase();
    if (curHost === "github.com" || curHost === "api.github.com") {
      reqHeaders.set("User-Agent", "AtharStudio-Cloudflare/1.0");
      reqHeaders.set("Accept", "application/octet-stream");
      reqHeaders.set("X-GitHub-Api-Version", "2022-11-28");
    }
    let res;
    try {
      res = await fetchImpl(currentUrl, {
        method: request.method,
        headers: reqHeaders,
        redirect: "manual",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upstream fetch failed";
      return new Response(`Failed to reach upstream: ${msg}`, { status: 502 });
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      if (res.body && typeof res.body.cancel === "function") {
        res.body.cancel().catch(() => {});
      }
      if (hop >= MAX_REDIRECT_HOPS) {
        return new Response("Too many upstream redirects", { status: 502 });
      }
      const location = res.headers.get("location");
      if (!location) {
        return new Response("Upstream redirect missing Location header", { status: 502 });
      }
      const nextCheck = validateRedirectUrl(location, currentUrl, validation.supabaseHosts);
      if (!nextCheck.ok) {
        return new Response(nextCheck.error, { status: nextCheck.status });
      }
      currentUrl = nextCheck.href;
      continue;
    }

    upstream = res;
    break;
  }

  if (!upstream) {
    return new Response("Too many upstream redirects", { status: 502 });
  }

  if (!upstream.ok && upstream.status !== 206) {
    if (upstream.body && typeof upstream.body.cancel === "function") {
      upstream.body.cancel().catch(() => {});
    }
    return new Response(`Upstream returned HTTP ${upstream.status}`, {
      status: upstream.status,
    });
  }

  const outHeaders = new Headers();
  outHeaders.set("Content-Type", ALLOWED_EXTENSION_MIME_TYPES[ext]);
  outHeaders.set("X-Content-Type-Options", "nosniff");

  const contentLength = upstream.headers.get("content-length");
  if (contentLength) {
    outHeaders.set("Content-Length", contentLength);
  }

  const contentRange = upstream.headers.get("content-range");
  if (contentRange) {
    outHeaders.set("Content-Range", contentRange);
  }

  const acceptRanges = upstream.headers.get("accept-ranges");
  if (acceptRanges) {
    outHeaders.set("Accept-Ranges", acceptRanges);
  }

  const isInline = reqUrl.searchParams.get("inline") === "1";
  outHeaders.set(
    "Content-Disposition",
    `${isInline ? "inline" : "attachment"}; filename="${asciiFallback}"; filename*=UTF-8''${encodeRFC5987(fullFilename)}`,
  );
  outHeaders.set("Cache-Control", "private, no-cache");

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

/**
 * Cloudflare Pages Function entry point for /api/download.
 */
export async function onRequest(context) {
  try {
    return await handleDownloadRequest(context.request, context.env, fetch);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err || "Unexpected download proxy error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}
