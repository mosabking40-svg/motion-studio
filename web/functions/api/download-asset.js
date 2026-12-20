/**
 * Cloudflare Pages Edge Streaming Proxy for GitHub Releases & Episode Bundles.
 *
 * STRICT EDGE COMPLIANCE: ZERO Node-only imports (pure Web Standards: fetch, URL, Headers, Response).
 * Supports:
 * - Private or public GitHub Releases via `?tag=episode-<id>&asset=<filename>` (uses `env.GITHUB_TOKEN`)
 * - Direct allowlisted HTTPS URLs via `?url=https://github.com/<owner>/<repo>/releases/download/...`
 * - HTTP `Range` request forwarding (`206 Partial Content`, `Content-Range`, `Accept-Ranges`)
 *   for smooth in-browser `<video>` / `<audio>` playback and seeking
 * - Cross-origin redirect token stripping (never leaks `GITHUB_TOKEN` to signed blob storage URLs)
 * - 1-click download (`Content-Disposition: attachment`) vs inline stream (`?inline=1`)
 */

const DEFAULT_GH_OWNER = "mosabking40-svg";
const DEFAULT_GH_REPO = "motion-studio";
const DEFAULT_SUPABASE_HOST = "vssfuwvagfmhozoyqmxw.supabase.co";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 4;

const MIME_BY_EXT = {
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  json: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

function sanitizeFilename(rawName) {
  return (
    String(rawName || "")
      .replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\.+$/, "") || "athar-asset"
  );
}

function encodeRFC5987(str) {
  return encodeURIComponent(str).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function getExtension(filename) {
  const seg = String(filename || "").split("/").pop() || "";
  const m = seg.match(/\.([a-z0-9]{1,8})$/i);
  return m ? m[1].toLowerCase() : "";
}

function isIpOrLocalhost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host || !host.includes(".")) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) return true;
  if (/^\d+(?:\.\d+){0,3}$/.test(host)) return true;
  return false;
}

function isSafeSegment(seg) {
  if (!seg || seg.length > 200) return false;
  if (seg.includes("..") || seg.includes("/") || seg.includes("\\")) return false;
  return /^[A-Za-z0-9._-]+$/.test(seg);
}

function resolveAllowedHosts(env) {
  const supabaseHosts = new Set([DEFAULT_SUPABASE_HOST]);
  const envSupa = String((env && (env.SUPABASE_URL || env.VITE_SUPABASE_URL)) || "").trim();
  if (envSupa) {
    try {
      const parsed = new URL(envSupa);
      if (parsed.protocol === "https:" && !isIpOrLocalhost(parsed.hostname)) {
        supabaseHosts.add(parsed.hostname.toLowerCase());
      }
    } catch {
      // Ignore malformed env
    }
  }
  return supabaseHosts;
}

function isAllowedUpstreamHost(hostname, supabaseHosts) {
  const host = String(hostname || "").toLowerCase();
  if (host === "github.com" || host === "api.github.com") return true;
  if (host.endsWith(".githubusercontent.com") && host.length > ".githubusercontent.com".length) return true;
  if (host.endsWith(".blob.core.windows.net") && host.length > ".blob.core.windows.net".length) return true;
  if (host.endsWith(".amazonaws.com") && host.length > ".amazonaws.com".length) return true;
  return supabaseHosts.has(host);
}

function validateDirectUrl(rawUrl, env, supabaseHosts) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, status: 400, error: "Invalid url parameter" };
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port !== "") {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }
  if (isIpOrLocalhost(parsed.hostname) || parsed.pathname.includes("..") || parsed.pathname.includes("\\")) {
    return { ok: false, status: 403, error: "Forbidden upstream URL" };
  }

  const ghOwner = String((env && env.GITHUB_OWNER) || DEFAULT_GH_OWNER).trim();
  const ghRepo = String((env && env.GITHUB_REPO) || DEFAULT_GH_REPO).trim();
  const originPath = `${parsed.origin}${parsed.pathname}`;
  const allowedPrefixes = [
    `https://github.com/${ghOwner}/${ghRepo}/releases/download/`,
    `https://github.com/${DEFAULT_GH_OWNER}/${DEFAULT_GH_REPO}/releases/download/`,
    `https://api.github.com/repos/${ghOwner}/${ghRepo}/releases/assets/`,
    `https://api.github.com/repos/${DEFAULT_GH_OWNER}/${DEFAULT_GH_REPO}/releases/assets/`,
  ];
  for (const host of supabaseHosts) {
    allowedPrefixes.push(`https://${host}/storage/v1/object/public/`);
  }
  if (!allowedPrefixes.some((p) => originPath.startsWith(p))) {
    return { ok: false, status: 403, error: "URL not in allowed Athar storage prefixes" };
  }
  return { ok: true, url: parsed };
}

function validateRedirectTarget(location, baseHref, supabaseHosts) {
  let next;
  try {
    next = new URL(String(location || "").trim(), baseHref);
  } catch {
    return { ok: false, status: 403, error: "Invalid redirect target" };
  }
  if (next.protocol !== "https:" || next.username || next.password || next.port !== "") {
    return { ok: false, status: 403, error: "Forbidden redirect target" };
  }
  if (isIpOrLocalhost(next.hostname) || !isAllowedUpstreamHost(next.hostname, supabaseHosts)) {
    return { ok: false, status: 403, error: "Forbidden redirect host" };
  }
  return { ok: true, url: next };
}

function resolveGithubToken(request, env) {
  const envTok = String((env && (env.GITHUB_TOKEN || env.GITHUB_PAT)) || "").trim();
  if (envTok) return envTok;
  const hdrTok = String(request.headers.get("x-github-token") || "").trim();
  return hdrTok || "";
}

async function resolvePrivateAssetApiUrl({ owner, repo, tag, assetName, token, fetchImpl }) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Athar-Edge-Asset-Proxy/4.0",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const relRes = await fetchImpl(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tag)}`,
    { method: "GET", headers },
  );
  if (!relRes.ok) {
    return { ok: false, status: relRes.status, error: `Release '${tag}' not accessible (HTTP ${relRes.status})` };
  }
  const relData = await relRes.json();
  const assets = Array.isArray(relData?.assets) ? relData.assets : [];
  const hit = assets.find((a) => String(a?.name || "") === assetName);
  if (!hit || !hit.id) {
    return { ok: false, status: 404, error: `Asset '${assetName}' not found in release '${tag}'` };
  }
  return {
    ok: true,
    apiUrl: `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/assets/${encodeURIComponent(String(hit.id))}`,
    publicUrl: hit.browser_download_url || null,
    contentType: hit.content_type || null,
    size: hit.size || null,
  };
}

async function fetchWithSafeRedirects({ startUrl, method, baseHeaders, token, supabaseHosts, fetchImpl }) {
  let currentUrl = startUrl;
  const startOrigin = new URL(startUrl).origin;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const reqHeaders = new Headers(baseHeaders);
    const curOrigin = new URL(currentUrl).origin;
    const isGitHubApi = curOrigin === "https://api.github.com";

    // Only attach Authorization header to GitHub API origin (NEVER leak token to signed Azure/S3 redirect targets!)
    if (token && isGitHubApi && curOrigin === startOrigin) {
      reqHeaders.set("Authorization", `Bearer ${token}`);
    } else {
      reqHeaders.delete("Authorization");
    }

    let res;
    try {
      res = await fetchImpl(currentUrl, {
        method,
        headers: reqHeaders,
        redirect: "manual",
      });
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : "Upstream fetch failed",
      };
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      if (res.body && typeof res.body.cancel === "function") {
        res.body.cancel().catch(() => {});
      }
      if (hop >= MAX_REDIRECT_HOPS) {
        return { ok: false, status: 502, error: "Too many upstream redirects" };
      }
      const location = res.headers.get("location");
      if (!location) {
        return { ok: false, status: 502, error: "Redirect missing Location header" };
      }
      const check = validateRedirectTarget(location, currentUrl, supabaseHosts);
      if (!check.ok) return check;
      currentUrl = check.url.href;
      // On redirect to binary blob storage, switch Accept to */* so CDN doesn't reject octet-stream
      baseHeaders.delete("Accept");
      continue;
    }

    return { ok: true, response: res };
  }

  return { ok: false, status: 502, error: "Too many upstream redirects" };
}

/**
 * Pure Edge-safe streaming handler for GET/HEAD `/api/download-asset`.
 */
export async function handleDownloadAssetRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type, X-GitHub-Token",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD, OPTIONS" } });
  }

  const reqUrl = new URL(request.url);
  const tagParam = String(reqUrl.searchParams.get("tag") || "").trim();
  const assetParam = String(reqUrl.searchParams.get("asset") || "").trim();
  const urlParam = String(reqUrl.searchParams.get("url") || "").trim();
  const nameParam = String(reqUrl.searchParams.get("name") || "").trim();
  const isInline = reqUrl.searchParams.get("inline") === "1";

  const supabaseHosts = resolveAllowedHosts(env);
  const token = resolveGithubToken(request, env);
  const owner = String((env && env.GITHUB_OWNER) || DEFAULT_GH_OWNER).trim();
  const repo = String((env && env.GITHUB_REPO) || DEFAULT_GH_REPO).trim();

  let targetUrl = "";
  let inferredFilename = "";
  let upstreamAccept = "*/*";
  let upstreamContentTypeHint = "";

  if (tagParam && assetParam) {
    if (!isSafeSegment(tagParam) || !isSafeSegment(assetParam)) {
      return new Response("Invalid tag or asset name", { status: 400 });
    }
    inferredFilename = assetParam;
    if (token) {
      const resolved = await resolvePrivateAssetApiUrl({
        owner,
        repo,
        tag: tagParam,
        assetName: assetParam,
        token,
        fetchImpl,
      });
      if (!resolved.ok) {
        return new Response(resolved.error, { status: resolved.status });
      }
      targetUrl = resolved.apiUrl;
      upstreamAccept = "application/octet-stream";
      upstreamContentTypeHint = resolved.contentType || "";
    } else {
      targetUrl = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/download/${encodeURIComponent(tagParam)}/${encodeURIComponent(assetParam)}`;
    }
  } else if (urlParam) {
    const check = validateDirectUrl(urlParam, env, supabaseHosts);
    if (!check.ok) {
      return new Response(check.error, { status: check.status });
    }
    inferredFilename = check.url.pathname.split("/").pop() || "athar-asset";
    const ghReleaseMatch = check.url.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/);
    if (token && ghReleaseMatch) {
      const [, uOwner, uRepo, uTag, uAsset] = ghReleaseMatch;
      const resolved = await resolvePrivateAssetApiUrl({
        owner: decodeURIComponent(uOwner),
        repo: decodeURIComponent(uRepo),
        tag: decodeURIComponent(uTag),
        assetName: decodeURIComponent(uAsset),
        token,
        fetchImpl,
      });
      if (resolved.ok) {
        targetUrl = resolved.apiUrl;
        upstreamAccept = "application/octet-stream";
        upstreamContentTypeHint = resolved.contentType || "";
      } else {
        targetUrl = check.url.href;
      }
    } else {
      targetUrl = check.url.href;
      if (check.url.origin === "https://api.github.com") {
        upstreamAccept = "application/octet-stream";
      }
    }
  } else {
    return new Response("Missing (tag & asset) or url query parameters", { status: 400 });
  }

  const ext = getExtension(inferredFilename || nameParam);
  if (ext && !Object.prototype.hasOwnProperty.call(MIME_BY_EXT, ext)) {
    return new Response("Unsupported asset file type", { status: 400 });
  }

  const baseHeaders = new Headers();
  baseHeaders.set("Accept", upstreamAccept);
  baseHeaders.set("User-Agent", "Athar-Edge-Asset-Proxy/4.0");
  baseHeaders.set("X-GitHub-Api-Version", "2022-11-28");

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    baseHeaders.set("Range", rangeHeader);
  }

  const fetched = await fetchWithSafeRedirects({
    startUrl: targetUrl,
    method: request.method,
    baseHeaders,
    token,
    supabaseHosts,
    fetchImpl,
  });
  if (!fetched.ok) {
    return new Response(fetched.error, { status: fetched.status || 502 });
  }

  const upstream = fetched.response;
  if (!upstream.ok && upstream.status !== 206) {
    if (upstream.body && typeof upstream.body.cancel === "function") {
      upstream.body.cancel().catch(() => {});
    }
    return new Response(`Upstream asset returned HTTP ${upstream.status}`, { status: upstream.status });
  }

  const rawDisplayName = nameParam ? sanitizeFilename(nameParam) : sanitizeFilename(inferredFilename);
  const fullFilename = ext && !rawDisplayName.toLowerCase().endsWith(`.${ext}`)
    ? `${rawDisplayName}.${ext}`
    : rawDisplayName;
  const asciiFallback = /^[A-Za-z0-9._-]+$/.test(fullFilename)
    ? fullFilename
    : `athar-asset${ext ? `.${ext}` : ""}`;

  const outHeaders = new Headers();
  outHeaders.set(
    "Content-Type",
    (ext && MIME_BY_EXT[ext]) ||
      upstream.headers.get("content-type") ||
      upstreamContentTypeHint ||
      "application/octet-stream",
  );
  outHeaders.set("X-Content-Type-Options", "nosniff");
  outHeaders.set("Access-Control-Allow-Origin", "*");
  outHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");

  for (const hName of ["content-length", "content-range", "accept-ranges", "etag"]) {
    const val = upstream.headers.get(hName);
    if (val) outHeaders.set(hName.replace(/\b\w/g, (c) => c.toUpperCase()), val);
  }
  if (!outHeaders.has("Accept-Ranges")) {
    outHeaders.set("Accept-Ranges", "bytes");
  }

  outHeaders.set(
    "Content-Disposition",
    `${isInline ? "inline" : "attachment"}; filename="${asciiFallback}"; filename*=UTF-8''${encodeRFC5987(fullFilename)}`,
  );
  outHeaders.set("Cache-Control", isInline ? "private, max-age=300" : "private, no-cache");

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

/**
 * Cloudflare Pages Function entry point for `/api/download-asset`.
 */
export async function onRequest(context) {
  try {
    return await handleDownloadAssetRequest(context.request, context.env, fetch);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err || "Unexpected download-asset proxy error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}
