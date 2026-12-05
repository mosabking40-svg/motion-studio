const HEAVY_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ANSI_ESCAPE_RE = new RegExp("\\u001B(?:[@-Z\\\\-_]|\\[[0-?]*[ -/]*[@-~])", "g");

export function stripAnsiEscapeCodes(text: string): string {
  return (text || "").replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}

export function stripHeavyDiacritics(text: string): string {
  return (text || "")
    .replace(HEAVY_DIACRITICS_RE, "")
    .replace(/\.{3,}|…+/g, " ")
    .replace(/\s*[—–]+\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function countWords(text: string): number {
  return (text || "")
    .trim()
    .split(/\s+/)
    .filter(
      (tok) =>
        tok.replace(/[.,،؛:!؟"'«»()\-—–…\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").length > 0,
    ).length;
}

export function checkWordParity(
  displayText: string,
  spokenText: string,
): { matched: boolean; displayCount: number; spokenCount: number } {
  const displayCount = countWords(displayText);
  const spokenCount = countWords(spokenText);
  return {
    matched: displayCount > 0 && displayCount === spokenCount,
    displayCount,
    spokenCount,
  };
}

export function buildEpisodeSlug(platform: "tiktok" | "youtube"): string {
  const prefix = platform === "youtube" ? "yt" : "tt";
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 6);
  return `athar-${prefix}-${timePart}-${randPart}`;
}

export function formatDurationAr(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "—";
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded} ثانية`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  if (rem === 0) return mins === 1 ? "دقيقة واحدة" : mins === 2 ? "دقيقتان" : `${mins} دقائق`;
  return `${mins} د ${rem} ث`;
}

export function buildProxyDownloadUrl(
  url: string,
  name: string,
  ext: "mp4" | "png",
): string {
  const params = new URLSearchParams({
    url: (url || "").trim(),
    name: (name || "athar-episode").trim(),
    ext,
  });
  return `/api/download?${params.toString()}`;
}

export function formatNetworkErrorAr(err: unknown, fallback: string): string {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message?: unknown }).message || "")
        : String(err || "");
  const msg = stripAnsiEscapeCodes(rawMsg);

  if (/failed to fetch|load failed|networkerror|fetch|invalid value/i.test(msg)) {
    return "تعذّر الاتصال بالسيرفر — تأكد من الإنترنت أو أوقف مانع الإعلانات/Brave Shields لهذا الموقع ثم أعد المحاولة";
  }
  return msg || fallback;
}
