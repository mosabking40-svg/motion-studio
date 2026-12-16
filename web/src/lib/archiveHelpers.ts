import type { SceneSpec } from "../types";
import type { AtharEpisode, CriticCouncilReportRow } from "../types/atharStudio";

const COMPLETED_STATUSES = new Set([
  "completed",
  "ready",
  "done",
  "rendered",
  "published",
]);

const RENDERING_STATUSES = new Set([
  "rendering",
  "in_progress",
  "queued",
  "processing",
]);

function pickNonEmpty(...values: Array<unknown>): string | null {
  for (const val of values) {
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function normalizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    /avatar[-_ ]?placeholder|default[-_ ]?user|fallback[-_ ]?motif|procedural[-_ ]?svg/i.test(
      trimmed,
    )
  ) {
    return null;
  }
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith("public/")) {
    return `/${trimmed.slice("public/".length)}`;
  }
  return null;
}

function getStoryboardScenes(ep: AtharEpisode): Array<Partial<SceneSpec>> {
  if (Array.isArray(ep.storyboard)) return ep.storyboard;
  if (ep.storyboard && typeof ep.storyboard === "object" && Array.isArray(ep.storyboard.scenes)) {
    return ep.storyboard.scenes;
  }
  if (Array.isArray(ep.script_json?.scenes)) return ep.script_json.scenes;
  return [];
}

export function isYoutubeEpisode(ep: AtharEpisode): boolean {
  const bp = ep.blueprint_id || ep.script_json?.blueprint_id;
  return ep.platform === "youtube" || bp === "athar_youtube_ar";
}

export function resolveEpisodeFileNumber(ep: AtharEpisode): number | null {
  const raw =
    ep.file_number ??
    ep.episode_number ??
    ep.script_json?.file_number ??
    ep.script_json?.episode_number ??
    ep.episode_dna?.file_number;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function resolveEpisodeTitle(ep: AtharEpisode): string {
  const rawPrompt =
    typeof ep.user_prompt === "string" && !/^(autopilot|auto)$/i.test(ep.user_prompt.trim())
      ? ep.user_prompt.trim()
      : null;

  return (
    pickNonEmpty(
      ep.title,
      ep.script_json?.title,
      ep.publish_kit?.title,
      ep.script_json?.publish_kit?.title,
      ep.topic,
      rawPrompt,
      ep.slug,
    ) || "حلقة أثر"
  );
}

export function resolveEpisodeDescription(ep: AtharEpisode): string {
  const sj = ep.script_json;
  const direct = pickNonEmpty(
    ep.description,
    ep.caption,
    ep.youtube_description,
    ep.summary,
    ep.hook,
    ep.publish_kit?.caption,
    sj?.description,
    sj?.publish_kit?.caption,
    sj?.postKit?.caption,
    sj?.hook_3s,
    sj?.subtitle,
  );
  if (direct) return direct;

  const scenes = getStoryboardScenes(ep);
  const snippets: string[] = [];
  for (const sc of scenes.slice(0, 2)) {
    const txt = pickNonEmpty(sc?.displayText, sc?.narration, sc?.narration_text, sc?.spokenText);
    if (txt) snippets.push(txt);
  }
  const rawPrompt =
    typeof ep.user_prompt === "string" && !/^(autopilot|auto)$/i.test(ep.user_prompt.trim())
      ? ep.user_prompt.trim()
      : null;
  const body = snippets.join(" ").trim() || rawPrompt || "";
  if (!body) return "";

  const tags =
    Array.isArray(sj?.postKit?.hashtags) && sj.postKit.hashtags.length > 0
      ? sj.postKit.hashtags.slice(0, 5).join(" ")
      : "#أثر";
  return `${body}\n\n${tags}`.trim();
}

export function resolveEpisodeThumbnailUrl(
  ep: AtharEpisode,
  criticReport?: CriticCouncilReportRow | null,
): string | null {
  const sj = ep.script_json;
  const directCandidates = [
    ep.thumbnail_url,
    ep.cover_url,
    ep.poster_url,
    ep.cover_a_url,
    ep.cover_b_url,
    sj?.thumbnail_url,
    sj?.covers?.coverAUrl,
    sj?.covers?.coverBUrl,
    sj?.covers?.coverUrl,
    sj?.customBookCoverUrl,
  ];
  for (const cand of directCandidates) {
    const valid = normalizeImageUrl(cand);
    if (valid) return valid;
  }

  for (const sc of getStoryboardScenes(ep)) {
    if (!sc || typeof sc !== "object") continue;
    const assetUrls = Array.isArray(sc.assets)
      ? sc.assets.flatMap((a) => (a ? [a.url, a.source_url, a.localPath] : []))
      : [];
    const sceneCands = [
      sc.customMediaDataUrl,
      sc.selectedMediaUrl,
      sc.mediaUrl,
      sc.imageUrl,
      sc.photoUrl,
      sc.backgroundImage,
      sc.visual_payload?.mediaUrl,
      sc.mediaPath,
      sc.bookCoverPath,
      sc.localPath,
      ...assetUrls,
    ];
    for (const cand of sceneCands) {
      const valid = normalizeImageUrl(cand);
      if (valid) return valid;
    }
  }

  const sheetCands = [
    ep.contact_sheet_url,
    sj?.contact_sheet_url,
    criticReport?.contact_sheet_url,
    ep.critic_report?.contact_sheet_url,
  ];
  for (const cand of sheetCands) {
    const valid = normalizeImageUrl(cand);
    if (valid) return valid;
  }

  return null;
}

export function resolveEpisodeVideoUrl(ep: AtharEpisode): string | null {
  return pickNonEmpty(
    ep.video_url,
    ep.render_url,
    ep.mp4_url,
    ep.script_json?.video_url,
  );
}

export function isEpisodeRendering(ep: AtharEpisode): boolean {
  const raw = String(ep.raw_status || ep.status || "").trim().toLowerCase();
  return RENDERING_STATUSES.has(raw);
}

export function isEpisodeCompleted(ep: AtharEpisode): boolean {
  const raw = String(ep.raw_status || ep.status || "").trim().toLowerCase();
  const statusNorm = String(ep.status || "").trim().toLowerCase();
  if (COMPLETED_STATUSES.has(statusNorm) || COMPLETED_STATUSES.has(raw)) {
    return true;
  }
  const hasVideo = Boolean(resolveEpisodeVideoUrl(ep));
  return hasVideo && !isEpisodeRendering(ep) && raw !== "failed";
}

export function resolveEpisodeStatusLabel(ep: AtharEpisode): {
  label: string;
  ledStatus: "active" | "thinking" | "warning" | "error" | "idle";
} {
  if (isEpisodeCompleted(ep)) {
    return { label: "مكتمل", ledStatus: "active" };
  }
  const raw = String(ep.raw_status || ep.status || "").trim().toLowerCase();
  if (RENDERING_STATUSES.has(raw)) {
    return { label: "جاري الرندر", ledStatus: "thinking" };
  }
  if (raw === "script_ready") {
    return { label: "السكربت جاهز", ledStatus: "warning" };
  }
  if (raw === "drafting") {
    return { label: "قيد التحضير", ledStatus: "warning" };
  }
  if (raw === "failed") {
    return { label: "متوقف", ledStatus: "error" };
  }
  return { label: ep.status || "قيد التحضير", ledStatus: "idle" };
}

export function buildArchiveDownloadHref(rawUrl: string, filenameLabel: string, ext = "mp4"): string {
  const clean = rawUrl.trim();
  const safeName = (filenameLabel || "athar-episode").trim();
  if (
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(clean) ||
    /\.supabase\.co\/storage\/v1\/object\/public\//i.test(clean)
  ) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(safeName)}&ext=${encodeURIComponent(ext)}`;
  }
  return clean;
}

export function buildArchiveCoverDownloadHref(rawCoverUrl: string, filenameLabel: string): string {
  const clean = rawCoverUrl.trim();
  const extMatch = clean.match(/\.(png|jpe?g|webp)(?:[?#]|$)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "png";
  return buildArchiveDownloadHref(clean, `${filenameLabel || "athar"}-cover`, ext);
}

export async function triggerAssetDownload(url: string, filename: string): Promise<void> {
  if (typeof document === "undefined") return;
  const cleanUrl = url.trim();
  if (!cleanUrl) return;

  // Same-origin /api/download proxy already forces attachment Content-Disposition cleanly
  if (cleanUrl.startsWith("/api/download") || cleanUrl.startsWith("data:")) {
    const a = document.createElement("a");
    a.href = cleanUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  try {
    const res = await fetch(cleanUrl, { mode: "cors" });
    if (res.ok) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
      return;
    }
  } catch {
    // CORS fallback below
  }

  const a = document.createElement("a");
  a.href = cleanUrl;
  a.download = filename;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function buildArchiveInlinePlayUrl(rawUrl: string, filenameLabel: string): string {
  const clean = rawUrl.trim();
  const safeName = (filenameLabel || "athar-episode").trim();
  if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(clean)) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(safeName)}&ext=mp4&inline=1`;
  }
  return clean;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const value = (text || "").trim();
  if (!value) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback to hidden textarea below
  }
  if (typeof document !== "undefined") {
    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}
