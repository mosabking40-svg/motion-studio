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
  canProxyThroughDownloadApi,
  cleanupTrackBEpisode,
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
  pendingCleanupSlugs: string[];
  reviewsByEpisodeId: Record<string, TrackBAnalyticsReview | null>;
  onRefresh: () => void;
  onCleanupDispatched: (episodeSlug: string) => void;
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
  primaryDownloadHref: string | null;
  directReleaseUrl: string | null;
  storyboardUrl: string | null;
  dryRunPreviewUrl: string | null;
  dryRunDownloadHref: string | null;
  thumbUrl: string | null;
  thumbDownloadHref: string | null;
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

  const thumbUrl =
    explicitThumb ||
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
    primaryDownloadHref,
    directReleaseUrl,
    storyboardUrl,
    dryRunPreviewUrl,
    dryRunDownloadHref,
    thumbUrl,
    thumbDownloadHref,
    abCompareLinks,
  };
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
  pendingCleanupSlugs,
  reviewsByEpisodeId,
  onRefresh,
  onCleanupDispatched,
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

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="font-display text-xl font-bold text-[#F3EFE6]">
            حلقات القناة ({episodes.length})
          </h2>
          {isPolling ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C99A2E]/15 border border-[#C99A2E]/45 text-[11px] font-bold text-[#C99A2E]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>تحديث تلقائي كل 15 ثانية</span>
            </span>
          ) : null}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="h-9 px-3.5 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5 cursor-pointer transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[#C99A2E]" : ""}`} />
          <span>تحديث الحالات</span>
        </button>
      </div>

      {loading && episodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141311] border border-white/10 py-12 flex items-center justify-center gap-2.5 text-sm text-[#A3A3A3]">
          <Loader2 className="w-5 h-5 animate-spin text-[#C99A2E]" />
          <span>جاري تحميل الحلقات...</span>
        </div>
      ) : episodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141311] border border-dashed border-white/15 py-12 px-4 text-center space-y-2">
          <Film className="w-8 h-8 text-[#C99A2E]/70 mx-auto" />
          <p className="text-sm font-bold text-[#F3EFE6]">لا توجد حلقات لهذه القناة بعد</p>
          <p className="text-xs text-[#A3A3A3]">
            اضغط «اقترح فكرة جاهزة (بالنقاد الثلاثة)» بالأعلى لإنتاج أول حلقة بضغطة زر.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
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

            const statusBadge =
              ep.status === "ready"
                ? {
                    text: "جاهز للنشر 1080p ✓",
                    cls: "bg-emerald-950/70 border-emerald-500/45 text-emerald-300",
                  }
                : ep.status === "dry_run_ready"
                  ? {
                      text: "معاينة سريعة جاهزة ✓",
                      cls: "bg-sky-950/70 border-sky-500/45 text-sky-200",
                    }
                  : isFailed
                    ? {
                        text: isDispatchError ? "فشل الإرسال" : "فشل الإنتاج",
                        cls: "bg-[#B91C1C]/25 border-[#B91C1C] text-red-200",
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
                        cls: "bg-[#C99A2E]/20 border-[#C99A2E]/50 text-[#C99A2E]",
                      };

            return (
              <article
                key={ep.id || ep.slug}
                className={`rounded-2xl bg-[#141311] border p-4 sm:p-5 space-y-4 transition ${
                  active
                    ? "border-[#C99A2E]/55 shadow-lg shadow-[#C99A2E]/5"
                    : isFailed
                      ? "border-[#B91C1C]/65"
                      : "border-white/10"
                }`}
              >
                {/* Clean Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-bold ${statusBadge.cls}`}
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

                      <span className="text-xs text-[#A3A3A3]">
                        {formatDurationShortAr(ep.target_duration_sec)}
                      </span>

                      {ep.dry_run_only ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-950/60 border border-amber-500/40 text-[11px] font-semibold text-amber-200">
                          معاينة سريعة
                        </span>
                      ) : null}

                      {isCleaned ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-950/50 border border-emerald-500/35 text-[11px] font-bold text-emerald-300">
                          <HardDrive className="w-3 h-3" />
                          <span>تم تنظيف ذاكرة GitHub</span>
                        </span>
                      ) : cleanupPending ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-950/50 border border-amber-500/40 text-[11px] font-bold text-amber-200">
                          <Clock className="w-3 h-3" />
                          <span>جاري تنظيف GitHub...</span>
                        </span>
                      ) : null}
                    </div>

                    <h3
                      dir="ltr"
                      className="text-base sm:text-lg font-bold text-[#F3EFE6] text-left leading-snug break-words"
                    >
                      {ep.topic}
                    </h3>
                  </div>

                  <span dir="ltr" className="font-mono text-[11px] text-[#A3A3A3] shrink-0">
                    {new Date(ep.created_at).toLocaleDateString("en-GB")}
                  </span>
                </div>

                {/* In-Progress 4-Step Progress Bar (Zero raw stack traces while active) */}
                {active ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {STAGE_STEPS.map((step, idx) => {
                      const reached = stageIdx > idx;
                      const current = stageIdx === idx;
                      return (
                        <div
                          key={step.id}
                          className={`px-3 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                            current
                              ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#C99A2E] font-bold"
                              : reached
                                ? "bg-emerald-950/35 border-emerald-500/35 text-emerald-200 font-semibold"
                                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3]"
                          }`}
                        >
                          <span className="truncate">
                            {idx + 1}. {step.label}
                          </span>
                          {current ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : reached ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {/* Failure Notice (ONLY shown when failed) */}
                {isFailed ? (
                  <div
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      isDispatchError
                        ? "bg-amber-950/35 border-amber-500/60 text-amber-100"
                        : "bg-[#B91C1C]/15 border-[#B91C1C]/70 text-red-100"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-extrabold">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          isDispatchError ? "text-amber-300" : "text-red-300"
                        }`}
                      />
                      <span>
                        {isDispatchError
                          ? "تعذر إرسال أمر التشغيل إلى GitHub Actions"
                          : "توقّف الإنتاج أثناء المعالجة أو الرندر"}
                      </span>
                    </div>
                    {ep.error_log ? (
                      <pre
                        dir="ltr"
                        className="p-2.5 rounded-lg bg-[#0A0A0A] border border-white/10 text-[11px] font-mono text-left whitespace-pre-wrap break-words max-h-40 overflow-y-auto"
                      >
                        {ep.error_log}
                      </pre>
                    ) : null}
                  </div>
                ) : null}

                {/* Completed Result Card (Zero-Clutter Daily Creator View) */}
                {isCompleted ? (
                  <div className="space-y-4">
                    {/* 1. Primary Video Download + 48h Analytics + GitHub Cleanup */}
                    <div className="flex flex-wrap items-center gap-2.5">
                      {assets.primaryDownloadHref ? (
                        <a
                          href={assets.primaryDownloadHref}
                          download={`${ep.slug}.mp4`}
                          className="w-full sm:w-auto min-h-11 px-5 py-2.5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg transition"
                        >
                          <Download className="w-4 h-4 shrink-0" />
                          <span>
                            {ep.status === "dry_run_ready"
                              ? "تحميل معاينة Dry-Run MP4"
                              : "تحميل الفيديو 1080p MP4"}
                          </span>
                        </a>
                      ) : assets.directReleaseUrl ? (
                        <a
                          href={assets.directReleaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full sm:w-auto min-h-11 px-5 py-2.5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg transition"
                        >
                          <ExternalLink className="w-4 h-4 shrink-0" />
                          <span>فتح صفحة GitHub Release</span>
                        </a>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onOpenAnalytics(ep)}
                        className="min-h-11 px-4 py-2 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/45 hover:border-[#C99A2E] text-xs font-extrabold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <BarChart3 className="w-4 h-4 text-[#C99A2E]" />
                        <span>تحليلات بعد 48 ساعة (ارفع Screenshot)</span>
                      </button>

                      {isCleaned ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-950/35 border border-emerald-500/30 text-xs font-bold text-emerald-300">
                          <ShieldCheck className="w-4 h-4 text-emerald-400" />
                          <span>تم تحرير مساحة GitHub</span>
                        </span>
                      ) : !confirmingCleanup ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmCleanupId(ep.id);
                            setDeleteStageCaches(false);
                          }}
                          className="min-h-11 px-3.5 py-2 rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C]/60 hover:bg-[#B91C1C]/30 text-xs font-bold text-red-200 inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف من ذاكرة GitHub</span>
                        </button>
                      ) : null}
                    </div>

                    {/* Inline GitHub Cleanup Confirmation */}
                    {confirmingCleanup && !isCleaned ? (
                      <div className="rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C] p-3.5 space-y-3">
                        <p className="text-xs font-bold text-red-100">
                          تأكيد حذف ملفات الفيديو من GitHub Releases مع الإبقاء على بيانات الحلقة والنشر؟
                        </p>

                        <label className="flex items-center gap-2 text-xs text-[#F3EFE6] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={deleteStageCaches}
                            onChange={(e) => setDeleteStageCaches(e.target.checked)}
                            className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                          />
                          <span>حذف كاش المراحل المؤقتة أيضاً (تبقى الموديلات محمية)</span>
                        </label>

                        {!unlocked ? (
                          <div className="p-2.5 rounded-lg bg-[#0A0A0A] border border-[#C99A2E]/45 flex flex-wrap items-center justify-between gap-2 text-xs text-[#F3EFE6]">
                            <span>افتح جلسة المسؤول برمز الحماية أولاً لتنفيذ الحذف.</span>
                            <button
                              type="button"
                              onClick={onRequestUnlockFocus}
                              className="h-8 px-3 rounded-lg bg-[#C99A2E] text-[#0A0A0A] font-bold cursor-pointer"
                            >
                              فتح الجلسة
                            </button>
                          </div>
                        ) : null}

                        {cleanupErr ? (
                          <p className="text-xs text-red-200 font-semibold">{cleanupErr}</p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={cleanupBusy || !unlocked}
                            onClick={() => void handleConfirmCleanup(ep)}
                            className="h-9 px-4 rounded-xl bg-[#B91C1C] hover:bg-red-700 disabled:opacity-50 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {cleanupBusy ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>جاري التنفيذ...</span>
                              </>
                            ) : (
                              <>
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>تأكيد الحذف من GitHub</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={cleanupBusy}
                            onClick={() => setConfirmCleanupId(null)}
                            className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Saved 48h Analytics Badge + Expandable Summary */}
                    {episodeReview ? (
                      <TrackBEpisodeLearnedSummary
                        review={episodeReview}
                        onOpenModal={() => onOpenAnalytics(ep)}
                      />
                    ) : null}

                    {/* 2. Quick Publish Kit (1-Click Copy: Title, Description+Chapters, Thumbnail Blueprint) */}
                    {titles.length > 0 || descAndChapters || activeBlueprint ? (
                      <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-4 space-y-3.5">
                        <span className="block text-xs font-extrabold text-[#C99A2E]">
                          حزمة النشر السريعة (نسخ بضغطة زر)
                        </span>

                        {/* Best Title + 5-Title Pill Switcher */}
                        {titles.length > 0 ? (
                          <div className="rounded-xl bg-[#141311] border border-white/10 p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-bold text-[#A3A3A3] ml-1">
                                  العنوان:
                                </span>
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
                                    className={`h-6 px-2 rounded-md text-[11px] font-mono font-bold cursor-pointer transition ${
                                      selectedTitleIdx === idx
                                        ? "bg-[#C99A2E] text-[#0A0A0A]"
                                        : "bg-[#0A0A0A] border border-white/15 text-[#A3A3A3] hover:text-[#F3EFE6]"
                                    }`}
                                  >
                                    #{idx + 1}
                                  </button>
                                ))}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(`${ep.id}-title`, activeTitle)
                                }
                                className="h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#C99A2E]/40 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedKey === `${ep.id}-title` ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>نُسخ ✓</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5 text-[#C99A2E]" />
                                    <span>نسخ العنوان</span>
                                  </>
                                )}
                              </button>
                            </div>

                            <p dir="ltr" className="text-sm font-bold text-[#F3EFE6] text-left">
                              {activeTitle}
                            </p>
                          </div>
                        ) : null}

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {/* Description + Chapters */}
                          {descAndChapters ? (
                            <div className="rounded-xl bg-[#141311] border border-white/10 p-3 flex flex-col justify-between gap-2.5">
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[#F3EFE6]">
                                    الوصف والفصول
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopy(`${ep.id}-desc-ch`, descAndChapters)
                                    }
                                    className="h-7 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#C99A2E]/40 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedKey === `${ep.id}-desc-ch` ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-400" />
                                        <span>نُسخ ✓</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3 text-[#C99A2E]" />
                                        <span>نسخ الوصف والفصول</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                                <pre
                                  dir="ltr"
                                  className="text-[11px] text-[#A3A3A3] text-left whitespace-pre-wrap break-words font-sans max-h-28 overflow-y-auto leading-relaxed"
                                >
                                  {descAndChapters}
                                </pre>
                              </div>
                            </div>
                          ) : null}

                          {/* Selected Thumbnail Blueprint */}
                          {activeBlueprint ? (
                            <div className="rounded-xl bg-[#141311] border border-white/10 p-3 flex flex-col justify-between gap-2.5">
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-[#F3EFE6]">
                                      فكرة الغلاف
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
                                            className={`h-5 px-1.5 rounded text-[10px] font-mono font-bold cursor-pointer ${
                                              selectedBpIdx === idx
                                                ? "bg-[#C99A2E] text-[#0A0A0A]"
                                                : "bg-[#0A0A0A] border border-white/15 text-[#A3A3A3]"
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
                                    className="h-7 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#C99A2E]/40 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedKey === `${ep.id}-bp` ? (
                                      <>
                                        <Check className="w-3 h-3 text-emerald-400" />
                                        <span>نُسخ ✓</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3 text-[#C99A2E]" />
                                        <span>نسخ فكرة الغلاف</span>
                                      </>
                                    )}
                                  </button>
                                </div>

                                <div dir="ltr" className="text-left space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="px-2 py-0.5 rounded bg-[#B91C1C]/30 border border-[#B91C1C]/60 text-[11px] font-extrabold text-white">
                                      {activeBlueprint.overlay_text}
                                    </span>
                                    <span className="text-xs font-bold text-[#F3EFE6]">
                                      {activeBlueprint.concept_name}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#A3A3A3] leading-snug">
                                    {activeBlueprint.focal_subject} •{" "}
                                    {activeBlueprint.contrast_scheme}
                                  </p>
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* 5. Strictly Collapsed by Default: Advanced Technical Details */}
                    <details className="rounded-xl bg-[#0A0A0A] border border-white/10 px-3.5 py-2.5 text-xs group">
                      <summary className="cursor-pointer select-none font-bold text-[#A3A3A3] hover:text-[#F3EFE6] list-none flex items-center justify-between">
                        <span>تفاصيل تقنية متقدمة (Advanced)</span>
                        <span className="text-[11px] text-[#C99A2E] group-open:hidden">
                          عرض
                        </span>
                        <span className="text-[11px] text-[#C99A2E] hidden group-open:inline">
                          إخفاء
                        </span>
                      </summary>

                      <div className="mt-3 pt-3 border-t border-white/10 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <span className="block text-[10px] text-[#A3A3A3]">episode_slug</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F3EFE6] break-all">
                              {ep.slug}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <span className="block text-[10px] text-[#A3A3A3]">Voice Engine</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F3EFE6]">
                              {formatVoiceLabelAr(ep.voice_engine)}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <span className="block text-[10px] text-[#A3A3A3]">Whisper Model</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F3EFE6]">
                              {ep.whisper_model}
                            </span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <span className="block text-[10px] text-[#A3A3A3]">Frames / Chapters</span>
                            <span dir="ltr" className="font-mono text-xs text-[#F3EFE6]">
                              {ep.total_frames ? ep.total_frames.toLocaleString("en-US") : "—"} /{" "}
                              {ep.chapter_count ?? "—"}
                            </span>
                          </div>
                        </div>

                        {ep.master_manifest ? (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                              <span className="block text-[10px] text-[#A3A3A3]">Integrated LUFS</span>
                              <span dir="ltr" className="font-mono text-xs font-bold text-[#F3EFE6]">
                                {typeof ep.master_manifest.integrated_lufs === "number"
                                  ? `${ep.master_manifest.integrated_lufs.toFixed(2)} LUFS`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                              <span className="block text-[10px] text-[#A3A3A3]">True Peak</span>
                              <span dir="ltr" className="font-mono text-xs font-bold text-[#F3EFE6]">
                                {typeof ep.master_manifest.true_peak_dbtp === "number"
                                  ? `${ep.master_manifest.true_peak_dbtp.toFixed(2)} dBTP`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                              <span className="block text-[10px] text-[#A3A3A3]">A/V Delta</span>
                              <span dir="ltr" className="font-mono text-xs font-bold text-[#F3EFE6]">
                                {typeof ep.master_manifest.av_delta_ms === "number"
                                  ? `${ep.master_manifest.av_delta_ms.toFixed(1)} ms`
                                  : "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                              <span className="block text-[10px] text-[#A3A3A3]">File Size</span>
                              <span dir="ltr" className="font-mono text-xs font-bold text-[#F3EFE6]">
                                {formatBytes(ep.master_manifest.file_size_bytes)}
                              </span>
                            </div>
                          </div>
                        ) : null}

                        {/* Secondary Artifact Links */}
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
                                className="h-8 px-3 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1.5"
                              >
                                <ExternalLink className="w-3 h-3 text-[#C99A2E]" />
                                <span dir="ltr">GitHub Release</span>
                              </a>
                            ) : null}
                            {assets.storyboardUrl ? (
                              <a
                                href={assets.storyboardUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1.5"
                              >
                                <FileCode2 className="w-3 h-3 text-[#C99A2E]" />
                                <span dir="ltr">Storyboard HTML</span>
                              </a>
                            ) : null}
                            {assets.thumbDownloadHref ? (
                              <a
                                href={assets.thumbDownloadHref}
                                download={`${ep.slug}-thumb.png`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1.5"
                              >
                                <ImageIcon className="w-3 h-3 text-[#C99A2E]" />
                                <span dir="ltr">thumb_0.png</span>
                              </a>
                            ) : null}
                            {assets.dryRunDownloadHref &&
                            assets.dryRunPreviewUrl !== assets.primaryVideoUrl ? (
                              <a
                                href={assets.dryRunDownloadHref}
                                download={`${ep.slug}-dry-run.mp4`}
                                className="h-8 px-3 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1.5"
                              >
                                <Film className="w-3 h-3 text-[#C99A2E]" />
                                <span dir="ltr">Dry-Run MP4</span>
                              </a>
                            ) : null}
                            {assets.abCompareLinks.map((audio) => (
                              <a
                                key={audio.url}
                                href={audio.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-3 rounded-lg bg-[#141311] border border-[#C99A2E]/35 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1.5"
                              >
                                <AudioLines className="w-3 h-3 text-[#C99A2E]" />
                                <span dir="ltr">{audio.label}</span>
                              </a>
                            ))}
                          </div>
                        ) : null}

                        {/* Raw Master Manifest JSON */}
                        {ep.master_manifest ? (
                          <details className="rounded-lg bg-[#141311] border border-white/10 p-2.5">
                            <summary className="cursor-pointer text-[11px] font-mono text-[#A3A3A3]">
                              master_manifest.json
                            </summary>
                            <pre
                              dir="ltr"
                              className="mt-2 text-[11px] font-mono text-[#F3EFE6]/80 text-left whitespace-pre-wrap break-all max-h-48 overflow-y-auto"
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
