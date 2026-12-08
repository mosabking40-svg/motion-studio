import React, { useState } from "react";
import {
  AlertTriangle,
  AudioLines,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Film,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  type TrackBAnalyticsReview,
  type TrackBEpisode,
  type TrackBPackagingKit,
  buildTrackBDownloadUrl,
  buildTrackBVideoPlayUrl,
  canProxyThroughDownloadApi,
  cleanupTrackBEpisode,
  clearFailedTrackBEpisodes,
  deleteTrackBEpisode,
  formatDurationShortAr,
  formatTrackBErrorAr,
  formatVoiceLabelAr,
  isTrackBEpisodeActive,
} from "./api";
import { TrackBEpisodeLearnedSummary } from "./TrackBAnalyticsWidget";

interface TrackBEpisodeListProps {
  episodes: TrackBEpisode[];
  loading: boolean;
  isPolling: boolean;
  passphrase: string;
  unlocked: boolean;
  activeChannelId: string | null;
  pendingCleanupSlugs: string[];
  reviewsByEpisodeId: Record<string, TrackBAnalyticsReview | null>;
  onRefresh: () => void;
  onCleanupDispatched: (episodeSlug: string) => void;
  onEpisodeDeleted: (episodeId: string) => void;
  onFailedEpisodesCleared: (channelId: string, deletedIds?: string[]) => void;
  onAuthError: (err: unknown) => void;
  onRequestUnlockFocus: () => void;
  onOpenAnalytics: (episode: TrackBEpisode) => void;
}

interface ResolvedAbAudioLink {
  label: string;
  url: string;
}

interface ResolvedEpisodeAssets {
  primaryVideoUrl: string | null;
  inlineVideoUrl: string | null;
  primaryDownloadHref: string | null;
  directReleaseUrl: string | null;
  storyboardUrl: string | null;
  dryRunPreviewUrl: string | null;
  dryRunDownloadHref: string | null;
  thumbUrl: string | null;
  thumbDownloadHref: string | null;
  thumbnailAUrl: string | null;
  thumbnailBUrl: string | null;
  thumbnailADownloadHref: string | null;
  thumbnailBDownloadHref: string | null;
  abCompareLinks: ResolvedAbAudioLink[];
}

const STAGE_STEPS: Array<{ id: string; label: string }> = [
  { id: "queued", label: "في الانتظار" },
  { id: "preparing", label: "التحضير والصوت" },
  { id: "rendering", label: "رندر الفيديو" },
  { id: "mastering", label: "التجهيز النهائي" },
];

function getStageStepIndex(status: string): number {
  switch (status) {
    case "queued":
      return 0;
    case "preparing":
      return 1;
    case "rendering":
      return 2;
    case "mastering":
    case "ready":
    case "dry_run_ready":
      return 3;
    default:
      return -1;
  }
}

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isReleaseDownloadUrl(url: string): boolean {
  return /\/releases\/download\//i.test(url);
}

function extractReleaseDownloadBase(episode: TrackBEpisode): string | null {
  if (episode.storage_cleaned_at) return null;

  const candidate = episode.release_video_url || episode.video_url;
  if (candidate && isReleaseDownloadUrl(candidate)) {
    const idx = candidate.lastIndexOf("/");
    if (idx > 0) return candidate.slice(0, idx);
  }

  if (episode.release_url) {
    const match = episode.release_url.match(
      /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/releases\/tag\/([^/?#]+)$/i,
    );
    if (match) {
      return `${match[1]}/releases/download/${match[2]}`;
    }
  }

  return null;
}

function resolveEpisodeAssets(episode: TrackBEpisode): ResolvedEpisodeAssets {
  const cleaned = Boolean(episode.storage_cleaned_at);
  const releaseBase = extractReleaseDownloadBase(episode);
  const isCompleted = episode.status === "ready" || episode.status === "dry_run_ready";

  const keepAssetUrl = (raw: string | null | undefined): string | null => {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) return null;
    if (cleaned && isReleaseDownloadUrl(trimmed)) return null;
    return trimmed;
  };

  const explicitReleaseVideo = keepAssetUrl(episode.release_video_url);
  const explicitVideo = keepAssetUrl(episode.video_url);
  const explicitPreview = keepAssetUrl(episode.preview_url);
  const explicitStoryboard = keepAssetUrl(episode.storyboard_url);
  const explicitThumb = keepAssetUrl(episode.thumb_url);

  const dryRunPreviewUrl =
    explicitPreview ||
    (releaseBase && isCompleted ? `${releaseBase}/dry_run_preview.mp4` : null);

  const primaryVideoUrl =
    explicitReleaseVideo ||
    explicitVideo ||
    (episode.status === "dry_run_ready" ? dryRunPreviewUrl : null);

  const inlineVideoUrl = primaryVideoUrl
    ? buildTrackBVideoPlayUrl(primaryVideoUrl, episode.slug)
    : null;

  const primaryDownloadHref = primaryVideoUrl
    ? canProxyThroughDownloadApi(primaryVideoUrl)
      ? buildTrackBDownloadUrl(primaryVideoUrl, episode.slug, "mp4")
      : primaryVideoUrl
    : null;

  const dryRunDownloadHref = dryRunPreviewUrl
    ? canProxyThroughDownloadApi(dryRunPreviewUrl)
      ? buildTrackBDownloadUrl(dryRunPreviewUrl, `${episode.slug}-dry-run`, "mp4")
      : dryRunPreviewUrl
    : null;

  const storyboardUrl =
    explicitStoryboard ||
    (releaseBase && isCompleted ? `${releaseBase}/storyboard_preview.html` : null);

  const thumbnailAUrl = keepAssetUrl(
    episode.packaging_kit?.thumbnail_a_url || episode.master_manifest?.thumbnail_a_url || null,
  );
  const thumbnailBUrl = keepAssetUrl(
    episode.packaging_kit?.thumbnail_b_url || episode.master_manifest?.thumbnail_b_url || null,
  );

  const thumbnailADownloadHref = thumbnailAUrl
    ? canProxyThroughDownloadApi(thumbnailAUrl)
      ? buildTrackBDownloadUrl(thumbnailAUrl, `${episode.slug}-thumbnail-a`, "png")
      : thumbnailAUrl
    : null;

  const thumbnailBDownloadHref = thumbnailBUrl
    ? canProxyThroughDownloadApi(thumbnailBUrl)
      ? buildTrackBDownloadUrl(thumbnailBUrl, `${episode.slug}-thumbnail-b`, "png")
      : thumbnailBUrl
    : null;

  const thumbUrl =
    explicitThumb ||
    thumbnailAUrl ||
    (releaseBase && episode.status === "ready" && !episode.dry_run_only
      ? `${releaseBase}/thumb_0.png`
      : null);

  const thumbDownloadHref = thumbUrl
    ? canProxyThroughDownloadApi(thumbUrl)
      ? buildTrackBDownloadUrl(thumbUrl, `${episode.slug}-thumb`, "png")
      : thumbUrl
    : null;

  const abCompareLinks: ResolvedAbAudioLink[] = [];
  const seenAbUrls = new Set<string>();
  const pushAbLink = (label: string, rawUrl: string | null | undefined) => {
    const valid = keepAssetUrl(rawUrl);
    if (!valid || !/^https?:\/\//i.test(valid) || seenAbUrls.has(valid)) return;
    seenAbUrls.add(valid);
    abCompareLinks.push({ label, url: valid });
  };

  if (Array.isArray(episode.ab_compare_urls)) {
    episode.ab_compare_urls.forEach((item, idx) => {
      if (typeof item === "string") {
        pushAbLink(`مسار صوتي #${idx + 1}`, item);
      } else if (item && typeof item === "object") {
        pushAbLink(item.label || item.name || `مسار صوتي #${idx + 1}`, item.url);
      }
    });
  } else if (episode.ab_compare_urls && typeof episode.ab_compare_urls === "object") {
    const map = episode.ab_compare_urls;
    pushAbLink("Kokoro-82M (A)", map.kokoro || map.kokoro_url);
    pushAbLink("Edge Andrew (B)", map.edge_andrew || map.edge_andrew_url);
    for (const [k, v] of Object.entries(map)) {
      if (
        k === "kokoro" ||
        k === "kokoro_url" ||
        k === "edge_andrew" ||
        k === "edge_andrew_url"
      ) {
        continue;
      }
      pushAbLink(k, v);
    }
  }

  if (
    abCompareLinks.length === 0 &&
    releaseBase &&
    isCompleted &&
    episode.voice_engine === "ab_compare"
  ) {
    pushAbLink("Kokoro-82M WAV (A)", `${releaseBase}/ab_compare_kokoro.wav`);
    pushAbLink("Edge Andrew WAV (B)", `${releaseBase}/ab_compare_edge_andrew.wav`);
  }

  const directReleaseUrl = !cleaned && episode.release_url ? episode.release_url : null;

  return {
    primaryVideoUrl,
    inlineVideoUrl,
    primaryDownloadHref,
    directReleaseUrl,
    storyboardUrl,
    dryRunPreviewUrl,
    dryRunDownloadHref,
    thumbUrl,
    thumbDownloadHref,
    thumbnailAUrl,
    thumbnailBUrl,
    thumbnailADownloadHref,
    thumbnailBDownloadHref,
    abCompareLinks,
  };
}

function formatEpisodeFailureReasonAr(episode: TrackBEpisode): string {
  if (episode.stage === "dispatch_failed") {
    return "تعذر إرسال أمر التشغيل إلى GitHub Actions";
  }
  const log = (episode.error_log || "").trim();
  if (/\b503\b|UNAVAILABLE|high demand|overloaded/i.test(log)) {
    return "ضغط مؤقت على خوادم Gemini — أعد المحاولة بعد قليل";
  }
  if (/TimeoutError|timed out|read operation timed out|ETIMEDOUT/i.test(log)) {
    return "انتهت مهلة الاستجابة من النموذج — أعد المحاولة";
  }
  if (/\b429\b|RESOURCE_EXHAUSTED|RateLimitExhausted|quota|rate limit/i.test(log)) {
    return "تم بلوغ الحد المؤقت لطلبات الذكاء الاصطناعي — أعد المحاولة بعد قليل";
  }
  if (/401|403|api_key_invalid|Unauthorized/i.test(log)) {
    return "تعذر التحقق من مفتاح Gemini API — راجع مفاتيح القناة";
  }
  return "توقّف الإنتاج أثناء المعالجة";
}

function buildChaptersText(episode: TrackBEpisode): string {
  if (typeof episode.chapters_txt === "string" && episode.chapters_txt.trim()) {
    return episode.chapters_txt.trim();
  }
  const chapters = episode.packaging_kit?.youtube_chapters;
  if (Array.isArray(chapters) && chapters.length > 0) {
    return chapters.map((ch) => `${ch.timestamp_mmss} ${ch.title}`).join("\n");
  }
  return "";
}

function buildDescriptionAndChapters(episode: TrackBEpisode): string {
  const desc = (episode.packaging_kit?.youtube_description || "").trim();
  const chapters = buildChaptersText(episode);
  if (desc && chapters) {
    if (/\b00:00\b/.test(desc)) return desc;
    return `${desc}\n\nChapters:\n${chapters}`;
  }
  return desc || chapters;
}

export function buildTrackBYouTubeTags(episode: TrackBEpisode, activeTitle?: string): string {
  const explicitRaw = episode.packaging_kit?.youtube_tags ?? episode.packaging_kit?.tags;
  if (Array.isArray(explicitRaw) && explicitRaw.length > 0) {
    const cleaned = explicitRaw.map((t) => String(t || "").trim()).filter(Boolean);
    if (cleaned.length > 0) return cleaned.join(", ");
  } else if (typeof explicitRaw === "string" && explicitRaw.trim()) {
    return explicitRaw.trim();
  }

  const stopWords = new Set([
    "the", "and", "for", "with", "that", "this", "from", "into", "your", "when", "what",
    "why", "how", "about", "you", "are", "was", "were", "have", "has", "does", "not",
  ]);
  const sources: string[] = [
    activeTitle || "",
    episode.topic || "",
    ...(Array.isArray(episode.packaging_kit?.youtube_chapters)
      ? episode.packaging_kit!.youtube_chapters!.map((ch) => ch.title || "")
      : []),
  ];
  const tags: string[] = [];
  const seen = new Set<string>();
  const pushTag = (raw: string) => {
    const clean = raw.replace(/[^A-Za-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
    if (clean.length < 3 || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    tags.push(clean);
  };

  for (const phrase of sources) {
    const cleanPhrase = phrase.replace(/[^A-Za-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
    if (cleanPhrase && cleanPhrase.split(" ").length <= 4) {
      pushTag(cleanPhrase);
    }
    for (const word of cleanPhrase.split(" ")) {
      if (word.length >= 4 && !stopWords.has(word.toLowerCase())) {
        pushTag(word.toLowerCase());
      }
      if (tags.length >= 16) break;
    }
    if (tags.length >= 16) break;
  }
  for (const evergreen of ["behavioral psychology", "documentary", "human behavior", "decision making"]) {
    if (tags.length >= 18) break;
    pushTag(evergreen);
  }
  return tags.join(", ");
}

export function buildTrackBPinnedComment(episode: TrackBEpisode, activeTitle?: string): string {
  const explicit = episode.packaging_kit?.pinned_comment;
  if (typeof explicit === "string" && explicit.trim()) {
    return explicit.trim();
  }
  const focusTitle = (activeTitle || episode.packaging_kit?.titles?.[0] || episode.topic || "").trim();
  if (!focusTitle) {
    return "Which moment in this documentary changed how you see everyday choices? Drop your take below.";
  }
  return `Which insight from "${focusTitle}" resonated most with your own experience — and what would you push back on?`;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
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

export const TrackBEpisodeList: React.FC<TrackBEpisodeListProps> = ({
  episodes,
  loading,
  isPolling,
  passphrase,
  unlocked,
  activeChannelId,
  pendingCleanupSlugs,
  reviewsByEpisodeId,
  onRefresh,
  onCleanupDispatched,
  onEpisodeDeleted,
  onFailedEpisodesCleared,
  onAuthError,
  onRequestUnlockFocus,
  onOpenAnalytics,
}) => {
  const [selectedTitleByEp, setSelectedTitleByEp] = useState<Record<string, number>>({});
  const [selectedBpByEp, setSelectedBpByEp] = useState<Record<string, number>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmCleanupId, setConfirmCleanupId] = useState<string | null>(null);
  const [deleteStageCaches, setDeleteStageCaches] = useState(false);
  const [cleanupBusyId, setCleanupBusyId] = useState<string | null>(null);
  const [cleanupErrorById, setCleanupErrorById] = useState<Record<string, string>>({});
  const [deletingEpisodeId, setDeletingEpisodeId] = useState<string | null>(null);
  const [deleteErrorById, setDeleteErrorById] = useState<Record<string, string>>({});
  const [clearingFailed, setClearingFailed] = useState(false);
  const [clearFailedError, setClearFailedError] = useState<string | null>(null);
  const [brokenThumbKeys, setBrokenThumbKeys] = useState<Record<string, boolean>>({});

  const failedEpisodes = episodes.filter((ep) => ep.status === "failed");
  const canClearFailed = Boolean(activeChannelId) && failedEpisodes.length >= 1;

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
    }
  };

  const handleConfirmCleanup = async (episode: TrackBEpisode) => {
    if (!unlocked || !passphrase) {
      onRequestUnlockFocus();
      return;
    }
    setCleanupBusyId(episode.id);
    setCleanupErrorById((prev) => {
      const next = { ...prev };
      delete next[episode.id];
      return next;
    });

    try {
      await cleanupTrackBEpisode(passphrase, {
        episode_slug: episode.slug,
        episode_id: episode.id,
        delete_stage_caches: deleteStageCaches,
      });
      setConfirmCleanupId(null);
      setDeleteStageCaches(false);
      onCleanupDispatched(episode.slug);
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر إرسال أمر حذف ذاكرة GitHub.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setCleanupErrorById((prev) => ({
          ...prev,
          [episode.id]: summary.detail,
        }));
      }
    } finally {
      setCleanupBusyId(null);
    }
  };

  const handleDeleteFailedEpisode = async (episode: TrackBEpisode) => {
    if (!unlocked || !passphrase) {
      onRequestUnlockFocus();
      return;
    }
    setDeletingEpisodeId(episode.id);
    setDeleteErrorById((prev) => {
      if (!(episode.id in prev)) return prev;
      const next = { ...prev };
      delete next[episode.id];
      return next;
    });
    setClearFailedError(null);

    try {
      await deleteTrackBEpisode(episode.id, passphrase);
      onEpisodeDeleted(episode.id);
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حذف الحلقة الفاشلة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setDeleteErrorById((prev) => ({
          ...prev,
          [episode.id]: summary.detail,
        }));
      }
    } finally {
      setDeletingEpisodeId(null);
    }
  };

  const handleClearFailed = async () => {
    if (!activeChannelId) return;
    if (!unlocked || !passphrase) {
      onRequestUnlockFocus();
      return;
    }
    setClearingFailed(true);
    setClearFailedError(null);

    try {
      const res = await clearFailedTrackBEpisodes(activeChannelId, passphrase);
      onFailedEpisodesCleared(activeChannelId, res.deleted_ids);
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حذف الحلقات الفاشلة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setClearFailedError(summary.detail);
      }
    } finally {
      setClearingFailed(false);
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#F4F4F5]">
            حلقات القناة{" "}
            <span className="text-sm font-normal text-[#8A8A93]">({episodes.length})</span>
          </h2>
          {isPolling ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#8A8A93]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>تحديث تلقائي</span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {canClearFailed ? (
            <button
              type="button"
              disabled={clearingFailed || Boolean(deletingEpisodeId)}
              onClick={() => void handleClearFailed()}
              title={`حذف الفاشلة (${failedEpisodes.length})`}
              aria-label={`حذف الفاشلة (${failedEpisodes.length})`}
              className="h-8 px-2.5 rounded-lg border border-white/[0.06] text-[#8A8A93] hover:text-red-300 hover:border-red-500/25 hover:bg-red-500/[0.06] disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors"
            >
              {clearingFailed ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F4F4F5]" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>حذف الفاشلة ({failedEpisodes.length})</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            title="تحديث الحالات"
            aria-label="تحديث الحالات"
            className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] disabled:opacity-50 inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-[#F4F4F5]" : ""}`} />
          </button>
        </div>
      </div>

      {clearFailedError ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-center justify-between gap-2">
          <span>{clearFailedError}</span>
          <button
            type="button"
            onClick={() => setClearFailedError(null)}
            className="text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer transition-colors"
          >
            إخفاء
          </button>
        </div>
      ) : null}

      {loading && episodes.length === 0 ? (
        <div className="rounded-xl bg-[#111114] border border-white/[0.06] py-14 flex items-center justify-center gap-2.5 text-sm text-[#8A8A93]">
          <Loader2 className="w-4 h-4 animate-spin text-[#F4F4F5]" />
          <span>جاري تحميل الحلقات...</span>
        </div>
      ) : episodes.length === 0 ? (
        <div className="rounded-xl bg-[#111114] border border-white/[0.06] py-14 px-6 text-center space-y-2">
          <Film className="w-7 h-7 text-[#8A8A93]/70 mx-auto" />
          <p className="text-sm font-medium text-[#F4F4F5]">لا توجد حلقات لهذه القناة بعد</p>
          <p className="text-xs text-[#8A8A93]">
            اضغط «أنتج الحلقة القادمة بضغطة واحدة» بالأعلى لإنتاج أول حلقة.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {episodes.map((ep) => {
            const active = isTrackBEpisodeActive(ep.status);
            const isFailed = ep.status === "failed";
            const isCompleted = ep.status === "ready" || ep.status === "dry_run_ready";
            const isDispatchError = ep.stage === "dispatch_failed";
            const isCleaned = Boolean(ep.storage_cleaned_at);
            const cleanupPending = pendingCleanupSlugs.includes(ep.slug) && !isCleaned;
            const stageIdx = getStageStepIndex(ep.status);
            const assets = resolveEpisodeAssets(ep);
            const pkg: TrackBPackagingKit | null = ep.packaging_kit || null;
            const titles = Array.isArray(pkg?.titles) ? pkg.titles : [];
            const selectedTitleIdx = Math.min(
              selectedTitleByEp[ep.id] ?? 0,
              Math.max(0, titles.length - 1),
            );
            const activeTitle = titles[selectedTitleIdx] || "";
            const descAndChapters = buildDescriptionAndChapters(ep);
            const blueprints = Array.isArray(pkg?.thumbnail_blueprints)
              ? pkg.thumbnail_blueprints
              : [];
            const selectedBpIdx = Math.min(
              selectedBpByEp[ep.id] ?? 0,
              Math.max(0, blueprints.length - 1),
            );
            const activeBlueprint = blueprints[selectedBpIdx] || null;
            const episodeReview = reviewsByEpisodeId[ep.id] || null;

            const confirmingCleanup = confirmCleanupId === ep.id;
            const cleanupBusy = cleanupBusyId === ep.id;
            const cleanupErr = cleanupErrorById[ep.id];
            const deletingThis = deletingEpisodeId === ep.id;
            const deleteErr = deleteErrorById[ep.id];

            const statusBadge =
              ep.status === "ready"
                ? {
                    text: "جاهز للنشر 1080p",
                    cls: "bg-emerald-500/[0.08] border-emerald-500/20 text-emerald-300/90",
                  }
                : ep.status === "dry_run_ready"
                  ? {
                      text: "معاينة سريعة جاهزة",
                      cls: "bg-sky-500/[0.08] border-sky-500/20 text-sky-300/90",
                    }
                  : isFailed
                    ? {
                        text: isDispatchError ? "فشل الإرسال" : "فشل الإنتاج",
                        cls: "bg-red-500/[0.08] border-red-500/20 text-red-300/90",
                      }
                    : {
                        text:
                          ep.status === "queued"
                            ? "في الانتظار"
                            : ep.status === "preparing"
                              ? "التحضير والصوت"
                              : ep.status === "rendering"
                                ? "رندر الفيديو"
                                : ep.status === "mastering"
                                  ? "التجهيز النهائي"
                                  : ep.status,
                        cls: "bg-white/[0.06] border-white/[0.12] text-[#F4F4F5]",
                      };

            return (
              <article
                key={ep.id || ep.slug}
                className={`rounded-xl bg-[#111114] border p-5 sm:p-6 space-y-5 transition-colors ${
                  active
                    ? "border-white/[0.14]"
                    : isFailed
                      ? "border-red-500/25"
                      : "border-white/[0.06]"
                }`}
              >
                {/* Clean Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${statusBadge.cls}`}
                      >
                        {active ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : isFailed ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        <span>{statusBadge.text}</span>
                      </span>

                      <span className="text-xs text-[#8A8A93]">
                        {formatDurationShortAr(ep.target_duration_sec)}
                      </span>

                      {ep.dry_run_only ? (
                        <span className="text-xs text-[#8A8A93]">• معاينة سريعة</span>
                      ) : null}

                      {isCleaned ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-300/80">
                          <HardDrive className="w-3 h-3" />
                          <span>تم تنظيف الذاكرة</span>
                        </span>
                      ) : cleanupPending ? (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-200/80">
                          <Clock className="w-3 h-3" />
                          <span>جاري التنظيف...</span>
                        </span>
                      ) : null}
                    </div>

                    <h3
                      dir="ltr"
                      className="text-base sm:text-lg font-semibold tracking-tight text-[#F4F4F5] text-left leading-snug break-words"
                    >
                      {ep.topic}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span dir="ltr" className="font-mono text-xs text-[#8A8A93]/75">
                      {new Date(ep.created_at).toLocaleDateString("en-GB")}
                    </span>
                    {isFailed ? (
                      <button
                        type="button"
                        disabled={deletingThis || clearingFailed}
                        onClick={() => void handleDeleteFailedEpisode(ep)}
                        title="حذف"
                        aria-label="حذف"
                        className="h-7 px-2 rounded-lg text-[#8A8A93] hover:text-red-300 hover:bg-red-500/[0.08] disabled:opacity-50 inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors"
                      >
                        {deletingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F4F4F5]" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>حذف</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* In-Progress 4-Step Progress Bar */}
                {active ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {STAGE_STEPS.map((step, idx) => {
                      const reached = stageIdx > idx;
                      const current = stageIdx === idx;
                      return (
                        <div
                          key={step.id}
                          className={`px-3 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                            current
                              ? "bg-white/[0.06] border-white/[0.14] text-[#F4F4F5] font-medium"
                              : reached
                                ? "bg-emerald-500/[0.06] border-emerald-500/20 text-emerald-300/90 font-medium"
                                : "bg-[#09090B]/60 border-white/[0.05] text-[#8A8A93]"
                          }`}
                        >
                          <span className="truncate">
                            {idx + 1}. {step.label}
                          </span>
                          {current ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : reached ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400/90 shrink-0" />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {/* Failure Notice (Quiet 1-Line Reason + Collapsed Technical Log) */}
                {isFailed ? (
                  <div className="rounded-lg bg-[#09090B]/70 border border-white/[0.06] px-3.5 py-3 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-medium text-red-300/90">
                      <AlertTriangle className="w-3.5 h-3.5 text-red-400/80 shrink-0" />
                      <span>{formatEpisodeFailureReasonAr(ep)}</span>
                    </div>
                    {deleteErr ? (
                      <p className="text-[11px] text-red-300/90">{deleteErr}</p>
                    ) : null}
                    {ep.error_log ? (
                      <details className="pt-2 border-t border-white/[0.06] text-xs group">
                        <summary className="cursor-pointer select-none text-[11px] font-medium text-[#8A8A93] hover:text-[#F4F4F5] list-none inline-flex items-center gap-1.5 transition-colors">
                          <span>عرض السجل التقني</span>
                        </summary>
                        <pre
                          dir="ltr"
                          className="mt-2.5 p-3 rounded-lg bg-[#09090B] border border-white/[0.06] text-[11px] font-mono text-[#8A8A93] text-left whitespace-pre-wrap break-words max-h-40 overflow-y-auto"
                        >
                          {ep.error_log}
                        </pre>
                      </details>
                    ) : null}
                  </div>
                ) : null}

                {/* Completed Result Card */}
                {isCompleted ? (
                  <div className="space-y-6">
                    {/* 1. 16:9 Video Preview Player + Primary Download Action */}
                    <div className="space-y-3">
                      {assets.inlineVideoUrl ? (
                        <div className="space-y-2">
                          <span className="block text-xs font-medium text-[#8A8A93]">
                            معاينة الفيديو (16:9)
                          </span>
                          <div className="w-full aspect-video rounded-lg overflow-hidden bg-black border border-white/[0.08]">
                            <video
                              controls
                              playsInline
                              preload="metadata"
                              poster={assets.thumbnailAUrl || assets.thumbUrl || undefined}
                              src={assets.inlineVideoUrl}
                              className="w-full h-full object-contain bg-black"
                            />
                          </div>
                        </div>
                      ) : null}

                      {/* Primary Video Download + 48h Analytics + GitHub Cleanup */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        {assets.primaryDownloadHref ? (
                          <a
                            href={assets.primaryDownloadHref}
                            download={`${ep.slug}.mp4`}
                            className="w-full sm:w-auto min-h-10 px-4 py-2 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            <Download className="w-4 h-4 shrink-0" />
                            <span>
                              {ep.status === "dry_run_ready"
                                ? "تحميل المعاينة السريعة"
                                : "تحميل الفيديو 1080p"}
                            </span>
                          </a>
                        ) : assets.directReleaseUrl ? (
                          <a
                            href={assets.directReleaseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full sm:w-auto min-h-10 px-4 py-2 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            <ExternalLink className="w-4 h-4 shrink-0" />
                            <span>فتح صفحة الإصدار</span>
                          </a>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => onOpenAnalytics(ep)}
                          className="min-h-10 px-3.5 py-2 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] hover:border-white/[0.12] text-xs font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-[#8A8A93]" />
                          <span>تحليلات بعد 48 ساعة</span>
                        </button>

                        {isCleaned ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-300/85">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>تم تحرير مساحة GitHub</span>
                          </span>
                        ) : !confirmingCleanup ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmCleanupId(ep.id);
                              setDeleteStageCaches(false);
                            }}
                            className="min-h-10 px-3.5 py-2 rounded-lg border border-white/[0.06] hover:border-red-500/30 hover:bg-red-500/[0.06] text-xs font-medium text-[#8A8A93] hover:text-red-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف من ذاكرة GitHub</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {/* Inline GitHub Cleanup Confirmation */}
                    {confirmingCleanup && !isCleaned ? (
                      <div className="rounded-lg bg-red-500/[0.05] border border-red-500/20 p-4 space-y-3">
                        <p className="text-xs font-medium text-red-200/90 leading-relaxed">
                          تأكيد حذف ملفات الفيديو من GitHub Releases مع الإبقاء على بيانات الحلقة والنشر؟
                        </p>

                        <label className="flex items-center gap-2 text-xs text-[#F4F4F5] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={deleteStageCaches}
                            onChange={(e) => setDeleteStageCaches(e.target.checked)}
                            className="w-4 h-4 accent-red-500 rounded cursor-pointer"
                          />
                          <span>حذف كاش المراحل المؤقتة أيضاً</span>
                        </label>

                        {!unlocked ? (
                          <div className="p-2.5 rounded-lg bg-[#09090B] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-[#8A8A93]">
                            <span>افتح الجلسة أولاً لتنفيذ الحذف.</span>
                            <button
                              type="button"
                              onClick={onRequestUnlockFocus}
                              className="h-7 px-3 rounded-md bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold cursor-pointer transition-colors"
                            >
                              فتح الجلسة
                            </button>
                          </div>
                        ) : null}

                        {cleanupErr ? (
                          <p className="text-xs text-red-300/90 font-medium">{cleanupErr}</p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={cleanupBusy || !unlocked}
                            onClick={() => void handleConfirmCleanup(ep)}
                            className="h-9 px-4 rounded-lg bg-red-500/90 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            {cleanupBusy ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>جاري التنفيذ...</span>
                              </>
                            ) : (
                              <>
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>تأكيد الحذف</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={cleanupBusy}
                            onClick={() => setConfirmCleanupId(null)}
                            className="h-9 px-3 rounded-lg text-xs text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] cursor-pointer transition-colors"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Saved 48h Analytics Summary */}
                    {episodeReview ? (
                      <TrackBEpisodeLearnedSummary
                        review={episodeReview}
                        onOpenModal={() => onOpenAnalytics(ep)}
                      />
                    ) : null}

                    {/* 2. YouTube 1280x720 A/B Rendered PNG Thumbnails (or Graceful Legacy Concept Fallback) */}
                    {assets.thumbnailAUrl || assets.thumbnailBUrl || blueprints.length > 0 ? (
                      <div className="pt-5 border-t border-white/[0.06] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#8A8A93]">
                            أغلفة اليوتيوب A/B (1280×720 PNG)
                          </span>
                          {!assets.thumbnailAUrl && !assets.thumbnailBUrl ? (
                            <span className="text-[11px] text-[#8A8A93]/75">
                              مفاهيم نصية (حلقة سابقة)
                            </span>
                          ) : null}
                        </div>

                        {assets.thumbnailAUrl || assets.thumbnailBUrl ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {(
                              [
                                {
                                  key: `${ep.id}-thumb-a`,
                                  label: "خيار A",
                                  url: assets.thumbnailAUrl,
                                  href: assets.thumbnailADownloadHref,
                                  filename: `${ep.slug}-thumbnail-a.png`,
                                  bp: blueprints[0],
                                },
                                {
                                  key: `${ep.id}-thumb-b`,
                                  label: "خيار B",
                                  url: assets.thumbnailBUrl,
                                  href: assets.thumbnailBDownloadHref,
                                  filename: `${ep.slug}-thumbnail-b.png`,
                                  bp: blueprints[1],
                                },
                              ] as const
                            ).map((item) => {
                              if (!item.url || brokenThumbKeys[item.key]) {
                                return item.bp ? (
                                  <div
                                    key={item.key}
                                    className="rounded-lg bg-[#09090B]/70 border border-white/[0.06] p-3.5 space-y-2"
                                  >
                                    <span className="text-[11px] font-medium text-[#8A8A93]">
                                      {item.label}
                                    </span>
                                    <p dir="ltr" className="text-xs font-medium text-[#F4F4F5] text-left">
                                      {item.bp.overlay_text} — {item.bp.concept_name}
                                    </p>
                                    <p dir="ltr" className="text-[11px] text-[#8A8A93] text-left">
                                      {item.bp.focal_subject}
                                    </p>
                                  </div>
                                ) : null;
                              }
                              const thumbPreviewSrc = canProxyThroughDownloadApi(item.url)
                                ? buildTrackBDownloadUrl(item.url, item.filename.replace(/\.png$/i, ""), "png", true)
                                : item.url;
                              return (
                                <div
                                  key={item.key}
                                  className="rounded-lg bg-[#09090B]/70 border border-white/[0.06] p-3 space-y-3"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[11px] font-medium text-[#F4F4F5]">
                                      {item.label}
                                    </span>
                                    {item.bp?.overlay_text ? (
                                      <span dir="ltr" className="text-[11px] font-mono text-[#8A8A93] truncate">
                                        {item.bp.overlay_text}
                                      </span>
                                    ) : null}
                                  </div>

                                  <div className="aspect-video w-full rounded-md overflow-hidden bg-black border border-white/[0.06]">
                                    <img
                                      src={thumbPreviewSrc}
                                      alt={`${item.label} - ${ep.slug}`}
                                      loading="lazy"
                                      onError={() =>
                                        setBrokenThumbKeys((prev) => ({
                                          ...prev,
                                          [item.key]: true,
                                        }))
                                      }
                                      className="w-full h-full object-cover"
                                    />
                                  </div>

                                  {item.href ? (
                                    <a
                                      href={item.href}
                                      download={item.filename}
                                      className="w-full h-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 transition-colors"
                                    >
                                      <Download className="w-3.5 h-3.5 text-[#8A8A93]" />
                                      <span>تحميل الغلاف PNG</span>
                                    </a>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : activeBlueprint ? (
                          <div className="rounded-lg bg-[#09090B]/70 border border-white/[0.06] p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-medium text-[#F4F4F5]">
                                  مفهوم الغلاف
                                </span>
                                {blueprints.length > 1 ? (
                                  <div className="flex items-center gap-1">
                                    {blueprints.map((_, idx) => (
                                      <button
                                        key={`${ep.id}-bp-pill-${idx}`}
                                        type="button"
                                        onClick={() =>
                                          setSelectedBpByEp((prev) => ({
                                            ...prev,
                                            [ep.id]: idx,
                                          }))
                                        }
                                        className={`h-5 px-1.5 rounded text-[10px] font-mono font-medium cursor-pointer transition-colors ${
                                          selectedBpIdx === idx
                                            ? "bg-[#F4F4F5] text-[#09090B]"
                                            : "bg-white/[0.04] text-[#8A8A93] hover:text-[#F4F4F5]"
                                        }`}
                                      >
                                        #{idx + 1}
                                      </button>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(
                                    `${ep.id}-bp`,
                                    [
                                      `Overlay Text: ${activeBlueprint.overlay_text}`,
                                      `Concept: ${activeBlueprint.concept_name}`,
                                      `Subject: ${activeBlueprint.focal_subject}`,
                                      `Contrast: ${activeBlueprint.contrast_scheme}`,
                                    ].join("\n"),
                                  )
                                }
                                className="h-7 px-2.5 rounded-md bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                {copiedKey === `${ep.id}-bp` ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span>تم النسخ</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3 text-[#8A8A93]" />
                                    <span>نسخ</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <div dir="ltr" className="text-left space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 rounded bg-white/[0.08] border border-white/[0.1] text-[11px] font-semibold text-[#F4F4F5]">
                                  {activeBlueprint.overlay_text}
                                </span>
                                <span className="text-xs font-medium text-[#F4F4F5]">
                                  {activeBlueprint.concept_name}
                                </span>
                              </div>
                              <p className="text-xs text-[#8A8A93] leading-relaxed">
                                {activeBlueprint.focal_subject} • {activeBlueprint.contrast_scheme}
                              </p>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* 3. YouTube Publish Box (Title A/B + Description/Timestamps + Tags + Pinned Comment) */}
                    {titles.length > 0 || descAndChapters || ep.topic ? (
                      (() => {
                        const youtubeTagsText = buildTrackBYouTubeTags(ep, activeTitle);
                        const pinnedCommentText = buildTrackBPinnedComment(ep, activeTitle);
                        return (
                          <div className="pt-5 border-t border-white/[0.06] space-y-4">
                            <span className="block text-xs font-medium text-[#8A8A93]">
                              علبة النشر الجاهزة لليوتيوب
                            </span>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                              {/* Card 1: Title + 1..5 Switcher */}
                              <div className="rounded-lg bg-[#09090B]/60 border border-white/[0.06] p-3.5 flex flex-col justify-between gap-3">
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-[#F4F4F5]">
                                      عنوان الفيديو
                                    </span>
                                    {titles.length > 1 ? (
                                      <div className="flex items-center gap-1">
                                        {titles.map((_, idx) => (
                                          <button
                                            key={`${ep.id}-pill-${idx}`}
                                            type="button"
                                            onClick={() =>
                                              setSelectedTitleByEp((prev) => ({
                                                ...prev,
                                                [ep.id]: idx,
                                              }))
                                            }
                                            className={`h-5 px-1.5 rounded text-[10px] font-mono font-medium cursor-pointer transition-colors ${
                                              selectedTitleIdx === idx
                                                ? "bg-[#F4F4F5] text-[#09090B]"
                                                : "bg-white/[0.04] text-[#8A8A93] hover:text-[#F4F4F5]"
                                            }`}
                                          >
                                            {idx + 1}
                                          </button>
                                        ))}
                                      </div>
                                    ) : null}
                                  </div>
                                  <p dir="ltr" className="text-sm font-medium text-[#F4F4F5] text-left leading-snug">
                                    {activeTitle || ep.topic}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopy(`${ep.id}-title`, activeTitle || ep.topic)
                                  }
                                  className="h-8 px-3 rounded-md bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {copiedKey === `${ep.id}-title` ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>تم النسخ</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-[#8A8A93]" />
                                      <span>نسخ</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              {/* Card 2: Description & Timestamps */}
                              <div className="rounded-lg bg-[#09090B]/60 border border-white/[0.06] p-3.5 flex flex-col justify-between gap-3">
                                <div className="space-y-2">
                                  <span className="block text-xs font-medium text-[#F4F4F5]">
                                    الوصف والفصول (Timestamps)
                                  </span>
                                  <pre
                                    dir="ltr"
                                    className="text-xs text-[#8A8A93] text-left whitespace-pre-wrap break-words font-sans max-h-28 overflow-y-auto leading-relaxed"
                                  >
                                    {descAndChapters || "—"}
                                  </pre>
                                </div>

                                <button
                                  type="button"
                                  disabled={!descAndChapters}
                                  onClick={() =>
                                    void handleCopy(`${ep.id}-desc-ch`, descAndChapters)
                                  }
                                  className="h-8 px-3 rounded-md bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] disabled:opacity-40 text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {copiedKey === `${ep.id}-desc-ch` ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>تم النسخ</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-[#8A8A93]" />
                                      <span>نسخ</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              {/* Card 3: YouTube Tags */}
                              <div className="rounded-lg bg-[#09090B]/60 border border-white/[0.06] p-3.5 flex flex-col justify-between gap-3">
                                <div className="space-y-2">
                                  <span className="block text-xs font-medium text-[#F4F4F5]">
                                    الكلمات المفتاحية (YouTube Tags)
                                  </span>
                                  <p
                                    dir="ltr"
                                    className="text-xs text-[#8A8A93] text-left leading-relaxed line-clamp-4"
                                  >
                                    {youtubeTagsText}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  disabled={!youtubeTagsText}
                                  onClick={() =>
                                    void handleCopy(`${ep.id}-tags`, youtubeTagsText)
                                  }
                                  className="h-8 px-3 rounded-md bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] disabled:opacity-40 text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {copiedKey === `${ep.id}-tags` ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>تم النسخ</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-[#8A8A93]" />
                                      <span>نسخ</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              {/* Card 4: Pinned Comment */}
                              <div className="rounded-lg bg-[#09090B]/60 border border-white/[0.06] p-3.5 flex flex-col justify-between gap-3">
                                <div className="space-y-2">
                                  <span className="block text-xs font-medium text-[#F4F4F5]">
                                    أول تعليق مثبّت (Pinned Comment)
                                  </span>
                                  <p
                                    dir="ltr"
                                    className="text-xs text-[#8A8A93] text-left leading-relaxed"
                                  >
                                    {pinnedCommentText}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  disabled={!pinnedCommentText}
                                  onClick={() =>
                                    void handleCopy(`${ep.id}-pinned`, pinnedCommentText)
                                  }
                                  className="h-8 px-3 rounded-md bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] disabled:opacity-40 text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {copiedKey === `${ep.id}-pinned` ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      <span>تم النسخ</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-[#8A8A93]" />
                                      <span>نسخ</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : null}

                    {/* Strictly Collapsed by Default: Advanced Technical Details */}
                    <details className="pt-4 border-t border-white/[0.06] text-xs group">
                      <summary className="cursor-pointer select-none font-medium text-[#8A8A93] hover:text-[#F4F4F5] list-none flex items-center justify-between transition-colors">
                        <span>تفاصيل تقنية متقدمة</span>
                        <span className="text-[11px] text-[#8A8A93] group-open:hidden">
                          عرض
                        </span>
                        <span className="text-[11px] text-[#8A8A93] hidden group-open:inline">
                          إخفاء
                        </span>
                      </summary>

                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                            <span className="block text-[10px] text-[#8A8A93]">episode_slug</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F4F4F5] break-all">
                              {ep.slug}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                            <span className="block text-[10px] text-[#8A8A93]">Voice Engine</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F4F4F5]">
                              {formatVoiceLabelAr(ep.voice_engine)}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                            <span className="block text-[10px] text-[#8A8A93]">Whisper Model</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F4F4F5]">
                              {ep.whisper_model}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                            <span className="block text-[10px] text-[#8A8A93]">Frames / Chapters</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F4F4F5]">
                              {ep.total_frames ? ep.total_frames.toLocaleString("en-US") : "—"} /{" "}
                              {ep.chapter_count ?? "—"}
                            </span>
                          </div>
                        </div>

                        {ep.master_manifest ? (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                              <span className="block text-[10px] text-[#8A8A93]">Integrated LUFS</span>
                              <span dir="ltr" className="font-mono text-xs font-medium text-[#F4F4F5]">
                                {typeof ep.master_manifest.integrated_lufs === "number"
                                  ? `${ep.master_manifest.integrated_lufs.toFixed(2)} LUFS`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                              <span className="block text-[10px] text-[#8A8A93]">True Peak</span>
                              <span dir="ltr" className="font-mono text-xs font-medium text-[#F4F4F5]">
                                {typeof ep.master_manifest.true_peak_dbtp === "number"
                                  ? `${ep.master_manifest.true_peak_dbtp.toFixed(2)} dBTP`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                              <span className="block text-[10px] text-[#8A8A93]">A/V Delta</span>
                              <span dir="ltr" className="font-mono text-xs font-medium text-[#F4F4F5]">
                                {typeof ep.master_manifest.av_delta_ms === "number"
                                  ? `${ep.master_manifest.av_delta_ms.toFixed(1)} ms`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.05]">
                              <span className="block text-[10px] text-[#8A8A93]">File Size</span>
                              <span dir="ltr" className="font-mono text-xs font-medium text-[#F4F4F5]">
                                {formatBytes(ep.master_manifest.file_size_bytes)}
                              </span>
                            </div>
                          </div>
                        ) : null}

                        {(assets.directReleaseUrl ||
                          assets.storyboardUrl ||
                          assets.thumbDownloadHref ||
                          assets.dryRunDownloadHref ||
                          assets.abCompareLinks.length > 0) ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {assets.directReleaseUrl ? (
                              <a
                                href={assets.directReleaseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 transition-colors"
                              >
                                <ExternalLink className="w-3 h-3 text-[#8A8A93]" />
                                <span dir="ltr">GitHub Release</span>
                              </a>
                            ) : null}
                            {assets.storyboardUrl ? (
                              <a
                                href={assets.storyboardUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 transition-colors"
                              >
                                <FileCode2 className="w-3 h-3 text-[#8A8A93]" />
                                <span dir="ltr">Storyboard HTML</span>
                              </a>
                            ) : null}
                            {assets.thumbDownloadHref ? (
                              <a
                                href={assets.thumbDownloadHref}
                                download={`${ep.slug}-thumb.png`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 transition-colors"
                              >
                                <ImageIcon className="w-3 h-3 text-[#8A8A93]" />
                                <span dir="ltr">thumb_0.png</span>
                              </a>
                            ) : null}
                            {assets.dryRunDownloadHref &&
                            assets.dryRunPreviewUrl !== assets.primaryVideoUrl ? (
                              <a
                                href={assets.dryRunDownloadHref}
                                download={`${ep.slug}-dry-run.mp4`}
                                className="h-8 px-3 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 transition-colors"
                              >
                                <Film className="w-3 h-3 text-[#8A8A93]" />
                                <span dir="ltr">Dry-Run MP4</span>
                              </a>
                            ) : null}
                            {assets.abCompareLinks.map((audio) => (
                              <a
                                key={audio.url}
                                href={audio.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 transition-colors"
                              >
                                <AudioLines className="w-3 h-3 text-[#8A8A93]" />
                                <span dir="ltr">{audio.label}</span>
                              </a>
                            ))}
                          </div>
                        ) : null}

                        {ep.master_manifest ? (
                          <details className="rounded-lg bg-[#09090B]/70 border border-white/[0.05] p-2.5">
                            <summary className="cursor-pointer text-[11px] font-mono text-[#8A8A93]">
                              master_manifest.json
                            </summary>
                            <pre
                              dir="ltr"
                              className="mt-2 text-[11px] font-mono text-[#F4F4F5]/80 text-left whitespace-pre-wrap break-all max-h-48 overflow-y-auto"
                            >
                              {JSON.stringify(ep.master_manifest, null, 2)}
                            </pre>
                          </details>
                        ) : null}
                      </div>
                    </details>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
