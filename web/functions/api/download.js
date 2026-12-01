const ALLOWED_URL_PREFIXES = [
  "https://github.com/mosabking40-svg/motion-studio/releases/download/",
  "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/",
];

function sanitizeFilename(rawName) {
  const cleaned = String(rawName || "")
    .replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.(mp4|png)$/i, "")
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

export async function onRequest(context) {
  const { request } = context;

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const reqUrl = new URL(request.url);
  const targetParam = (reqUrl.searchParams.get("url") || "").trim();
  const rawName = reqUrl.searchParams.get("name") || "athar-episode";
  const rawExt = (reqUrl.searchParams.get("ext") || "").trim().toLowerCase();

  if (!targetParam) {
    return new Response("Missing url parameter", { status: 400 });
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetParam);
  } catch {
    return new Response("Invalid url parameter", { status: 400 });
  }

  const normalizedHref = parsedTarget.href;
  const isAllowed =
    parsedTarget.protocol === "https:" &&
    ALLOWED_URL_PREFIXES.some((prefix) => normalizedHref.startsWith(prefix));

  if (!isAllowed) {
    return new Response("Forbidden upstream URL", { status: 403 });
  }

  const ext =
    rawExt === "png" || (rawExt !== "mp4" && /\.png(?:$|\?)/i.test(normalizedHref))
      ? "png"
      : "mp4";

  const cleanName = sanitizeFilename(rawName);
  const fullArabicFilename = `${cleanName}.${ext}`;

  const upstreamHeaders = new Headers();
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    upstreamHeaders.set("Range", rangeHeader);
  }

  let upstream;
  try {
    upstream = await fetch(normalizedHref, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Upstream fetch failed";
    return new Response(`Failed to reach upstream: ${msg}`, { status: 502 });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return new Response(`Upstream returned HTTP ${upstream.status}`, {
      status: upstream.status,
    });
  }

  const outHeaders = new Headers();
  const fallbackType = ext === "png" ? "image/png" : "video/mp4";
  outHeaders.set(
    "Content-Type",
    upstream.headers.get("content-type") || fallbackType,
  );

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

  outHeaders.set(
    "Content-Disposition",
    `attachment; filename="athar-video.${ext}"; filename*=UTF-8''${encodeRFC5987(fullArabicFilename)}`,
  );
  outHeaders.set("Cache-Control", "private, no-cache");

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}
