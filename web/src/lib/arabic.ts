const HEAVY_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

export function stripHeavyDiacritics(text: string): string {
  return (text || "").replace(HEAVY_DIACRITICS_RE, "").replace(/\s+/g, " ").trim();
}

export function countWords(text: string): number {
  return (text || "").trim().split(/\s+/).filter(Boolean).length;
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

export function buildStorageDownloadUrl(url: string, filename: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set("download", filename);
    return u.toString();
  } catch {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}download=${encodeURIComponent(filename)}`;
  }
}
