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
  if (raw === "awaiting_approval" || ep.script_json?.workflow_stage === "awaiting_approval") {
    return { label: "بانتظار القرار", ledStatus: "thinking" };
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

export function buildEdgeAssetProxyUrl(params: {
  url?: string | null;
  tag?: string | null;
  asset?: string | null;
  name?: string | null;
  inline?: boolean;
}): string | null {
  const qs = new URLSearchParams();
  if (params.tag && params.asset) {
    qs.set("tag", params.tag.trim());
    qs.set("asset", params.asset.trim());
  } else if (params.url) {
    const clean = params.url.trim();
    if (!clean) return null;
    if (
      !/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(clean) &&
      !/\.supabase\.co\/storage\/v1\/object\/public\//i.test(clean)
    ) {
      return clean;
    }
    qs.set("url", clean);
  } else {
    return null;
  }
  if (params.name) qs.set("name", params.name.trim());
  if (params.inline) qs.set("inline", "1");
  return `/api/download-asset?${qs.toString()}`;
}

export function formatFileSizeMb(sizeBytes?: number | null, sizeMb?: number | null): string | null {
  if (typeof sizeMb === "number" && Number.isFinite(sizeMb) && sizeMb > 0) {
    return `${sizeMb.toFixed(1)} MB`;
  }
  if (typeof sizeBytes === "number" && Number.isFinite(sizeBytes) && sizeBytes > 0) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return null;
}

export function resolveEpisodeQaScore(ep: AtharEpisode): { score: number; verdict: string } | null {
  const rawScore =
    ep.qa_score ??
    ep.script_json?.qa_score ??
    (ep.qa_verdict as { art_director_score?: number } | null | undefined)?.art_director_score ??
    (ep.script_json?.qa_report as { art_director_score?: number } | null | undefined)?.art_director_score;
  const num = Number(rawScore);
  if (!Number.isFinite(num) || num <= 0) return null;
  const verdict = String(
    (ep.qa_verdict as { art_director_verdict?: string } | null | undefined)?.art_director_verdict ||
      (ep.script_json?.qa_report as { art_director_verdict?: string } | null | undefined)?.art_director_verdict ||
      "",
  ).trim();
  return { score: Math.min(10, Math.max(0, num)), verdict };
}

export interface EpisodeBundleView {
  releaseTag: string | null;
  mainVideoUrl: string | null;
  mainPlayUrl: string | null;
  mainDownloadUrl: string | null;
  mainSizeLabel: string | null;
  covers: Array<{ variant: "A" | "B" | "C"; url: string; downloadHref: string }>;
  spinoffs: Array<{
    id: string;
    title: string;
    durationSec: number | null;
    sizeLabel: string | null;
    playUrl: string;
    downloadHref: string;
  }>;
}

export function resolveEpisodeBundle(ep: AtharEpisode): EpisodeBundleView {
  const bundle = ep.bundle_assets || ep.script_json?.bundle_assets || null;
  const tag = bundle?.release_tag || null;
  const resolvedTitle = resolveEpisodeTitle(ep);
  const rawMainUrl = bundle?.main_video?.download_url || resolveEpisodeVideoUrl(ep);
  const mainPlayUrl =
    (tag && bundle?.main_video?.name
      ? buildEdgeAssetProxyUrl({ tag, asset: bundle.main_video.name, name: resolvedTitle, inline: true })
      : null) || (rawMainUrl ? buildEdgeAssetProxyUrl({ url: rawMainUrl, name: resolvedTitle, inline: true }) : null);
  const mainDownloadUrl =
    (tag && bundle?.main_video?.name
      ? buildEdgeAssetProxyUrl({ tag, asset: bundle.main_video.name, name: resolvedTitle })
      : null) || (rawMainUrl ? buildArchiveDownloadHref(rawMainUrl, resolvedTitle || ep.slug, "mp4") : null);

  const coversRaw: Array<{ variant: "A" | "B" | "C"; raw?: string | null; assetName?: string }> = [
    {
      variant: "A",
      raw: bundle?.covers?.A?.url || ep.cover_a_url || ep.script_json?.covers?.coverAUrl || ep.cover_url,
      assetName: bundle?.covers?.A?.asset_name || "cover_a.png",
    },
    {
      variant: "B",
      raw: bundle?.covers?.B?.url || ep.cover_b_url || ep.script_json?.covers?.coverBUrl,
      assetName: bundle?.covers?.B?.asset_name || "cover_b.png",
    },
    {
      variant: "C",
      raw: bundle?.covers?.C?.url || ep.cover_c_url || ep.script_json?.covers?.coverCUrl,
      assetName: bundle?.covers?.C?.asset_name || "cover_c.png",
    },
  ];
  const covers: EpisodeBundleView["covers"] = [];
  for (const item of coversRaw) {
    const u = normalizeImageUrl(item.raw);
    if (!u) continue;
    const dl =
      (tag && item.assetName
        ? buildEdgeAssetProxyUrl({ tag, asset: item.assetName, name: `${ep.slug}-cover-${item.variant}.png` })
        : null) || buildArchiveCoverDownloadHref(u, `${ep.slug}-${item.variant}`);
    const preview =
      tag && item.assetName && /github\.com\/.*\/releases\/download\//i.test(u)
        ? buildEdgeAssetProxyUrl({ tag, asset: item.assetName, inline: true }) || u
        : u;
    covers.push({ variant: item.variant, url: preview, downloadHref: dl });
  }

  const spinoffs: EpisodeBundleView["spinoffs"] = [];
  for (const sp of bundle?.spinoffs || []) {
    const assetName = sp.asset_name || "";
    const playUrl =
      (tag && assetName
        ? buildEdgeAssetProxyUrl({ tag, asset: assetName, name: sp.title || assetName, inline: true })
        : null) || (sp.download_url ? buildEdgeAssetProxyUrl({ url: sp.download_url, name: sp.title || assetName, inline: true }) : null);
    const downloadHref =
      (tag && assetName
        ? buildEdgeAssetProxyUrl({ tag, asset: assetName, name: `${sp.slug || sp.spinoff_id || "clip"}.mp4` })
        : null) || (sp.download_url ? buildArchiveDownloadHref(sp.download_url, sp.slug || "clip", "mp4") : null);
    if (!playUrl || !downloadHref) continue;
    spinoffs.push({
      id: String(sp.spinoff_id || sp.slug || assetName),
      title: String(sp.title || sp.spinoff_id || "مقطع رأسي 9:16"),
      durationSec: typeof sp.duration_sec === "number" ? Math.round(sp.duration_sec) : null,
      sizeLabel: formatFileSizeMb(sp.size_bytes, sp.size_mb),
      playUrl,
      downloadHref,
    });
  }

  return {
    releaseTag: tag,
    mainVideoUrl: rawMainUrl,
    mainPlayUrl,
    mainDownloadUrl,
    mainSizeLabel: formatFileSizeMb(bundle?.main_video?.size_bytes, bundle?.main_video?.size_mb),
    covers,
    spinoffs,
  };
}

export function isAwaitingApprovalDraft(ep: AtharEpisode): boolean {
  const raw = String(ep.raw_status || ep.status || "").trim().toLowerCase();
  const stage = String(ep.script_json?.workflow_stage || "").trim().toLowerCase();
  if (raw === "completed" || raw === "failed" || raw === "cancelled" || raw === "rendering") {
    return false;
  }
  return raw === "awaiting_approval" || stage === "awaiting_approval";
}

export function buildArchiveInlinePlayUrl(rawUrl: string, filenameLabel: string): string {
  const clean = rawUrl.trim();
  const safeName = (filenameLabel || "athar-episode").trim();
  if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(clean)) {
    return `/api/download-asset?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(safeName)}&inline=1`;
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
