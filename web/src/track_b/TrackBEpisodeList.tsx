import React, { useState } from "react";
import {
  AlertTriangle,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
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
  type TrackBEpisode,
  type TrackBPackagingKit,
  buildTrackBDownloadUrl,
  canProxyThroughDownloadApi,
  cleanupTrackBEpisode,
  formatTrackBErrorAr,
  isTrackBEpisodeActive,
} from "./api";

interface TrackBEpisodeListProps {
  episodes: TrackBEpisode[];
  loading: boolean;
  isPolling: boolean;
  passphrase: string;
  unlocked: boolean;
  pendingCleanupSlugs: string[];
  onRefresh: () => void;
  onCleanupDispatched: (episodeSlug: string) => void;
  onAuthError: (err: unknown) => void;
  onRequestUnlockFocus: () => void;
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
  { id: "queued", label: "الانتظار" },
  { id: "preparing", label: "التحضير والصوت" },
  { id: "rendering", label: "رندر 16:9" },
  { id: "mastering", label: "الماسترنج والإصدار" },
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

function formatDurationBadge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (mins === 0) return `${rem}s`;
  if (rem === 0) return `${mins}m (${seconds}s)`;
  return `${mins}m ${rem}s`;
}

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatVoiceEngineLabel(voice: string): string {
  if (voice === "ab_compare") return "A/B Compare (Kokoro + Edge Andrew)";
  if (voice === "edge_andrew") return "Edge Andrew";
  if (voice === "kokoro") return "Kokoro-82M";
  return voice;
}

function isReleaseDownloadUrl(url: string): boolean {
  return /\/releases\/download\//i.test(url);
}

function extractReleaseDownloadBase(episode: TrackBEpisode): string | null {
  if (episode.storage_cleaned_at) return null;

  if (episode.video_url && isReleaseDownloadUrl(episode.video_url)) {
    const idx = episode.video_url.lastIndexOf("/");
    if (idx > 0) return episode.video_url.slice(0, idx);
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

  const explicitVideo = keepAssetUrl(episode.video_url);
  const explicitPreview = keepAssetUrl(episode.preview_url);
  const explicitStoryboard = keepAssetUrl(episode.storyboard_url);
  const explicitThumb = keepAssetUrl(episode.thumb_url);

  const dryRunPreviewUrl =
    explicitPreview ||
    (releaseBase && isCompleted ? `${releaseBase}/dry_run_preview.mp4` : null);

  const primaryVideoUrl =
    explicitVideo ||
    (episode.status === "dry_run_ready"
      ? dryRunPreviewUrl
      : releaseBase && episode.status === "ready" && !episode.dry_run_only
        ? `${releaseBase}/${episode.slug}.mp4`
        : null);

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

  if (abCompareLinks.length === 0 && releaseBase && isCompleted && episode.voice_engine === "ab_compare") {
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
  onRefresh,
  onCleanupDispatched,
  onAuthError,
  onRequestUnlockFocus,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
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
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6]">
            سجل حلقات Track-B ({episodes.length})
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
          <span>جاري تحميل حلقات Track-B...</span>
        </div>
      ) : episodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141311] border border-dashed border-white/15 py-12 px-4 text-center space-y-2">
          <Film className="w-8 h-8 text-[#C99A2E]/70 mx-auto" />
          <p className="text-sm font-bold text-[#F3EFE6]">لا توجد حلقات Track-B بعد</p>
          <p className="text-xs text-[#A3A3A3]">
            استخدم نموذج الإنتاج أعلاه لإطلاق أول وثائقي إنجليزي 16:9 عبر GitHub Actions.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {episodes.map((ep) => {
            const active = isTrackBEpisodeActive(ep.status);
            const isFailed = ep.status === "failed";
            const isDispatchError = ep.stage === "dispatch_failed";
            const isCleaned = Boolean(ep.storage_cleaned_at);
            const cleanupPending = pendingCleanupSlugs.includes(ep.slug) && !isCleaned;
            const stageIdx = getStageStepIndex(ep.status);
            const assets = resolveEpisodeAssets(ep);
            const pkg: TrackBPackagingKit | null = ep.packaging_kit || null;
            const chaptersText = buildChaptersText(ep);
            const hasExpandableDetails = Boolean(
              pkg || chaptersText || ep.master_manifest,
            );
            const isExpanded = expandedId === ep.id;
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
                      text: "معاينة Dry-Run جاهزة ✓",
                      cls: "bg-sky-950/70 border-sky-500/45 text-sky-200",
                    }
                  : isFailed
                    ? {
                        text: isDispatchError ? "فشل الإرسال (Dispatch)" : "فشل المعالجة/الرندر",
                        cls: "bg-[#B91C1C]/25 border-[#B91C1C] text-red-200",
                      }
                    : {
                        text:
                          ep.status === "queued"
                            ? "في قائمة الانتظار"
                            : ep.status === "preparing"
                              ? "جاري التحضير (Stages 1–4)"
                              : ep.status === "rendering"
                                ? "جاري رندر Remotion"
                                : ep.status === "mastering"
                                  ? "جاري الماسترنج -14 LUFS"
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
                {/* Header Row */}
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

                      <span
                        dir="ltr"
                        className="px-2.5 py-0.5 rounded-full bg-[#0A0A0A] border border-white/15 font-mono text-[11px] text-[#C99A2E]"
                      >
                        {ep.slug}
                      </span>

                      {ep.stage && ep.stage !== ep.status ? (
                        <span
                          dir="ltr"
                          className="px-2 py-0.5 rounded-md bg-white/5 font-mono text-[11px] text-[#A3A3A3]"
                        >
                          stage: {ep.stage}
                        </span>
                      ) : null}

                      {ep.dry_run_only ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-950/60 border border-amber-500/40 text-[11px] font-semibold text-amber-200">
                          Dry-Run Only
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
                          <span>تم إرسال أمر التنظيف...</span>
                        </span>
                      ) : null}
                    </div>

                    <h3
                      dir="ltr"
                      className="text-base sm:text-lg font-bold text-[#F3EFE6] text-left leading-snug break-words"
                    >
                      {ep.topic}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A3A3A3]">
                      <span>
                        المدة المستهدفة:{" "}
                        <strong dir="ltr" className="text-[#F3EFE6] font-mono">
                          {formatDurationBadge(ep.target_duration_sec)}
                        </strong>
                      </span>
                      <span>
                        الصوت:{" "}
                        <strong dir="ltr" className="text-[#F3EFE6]">
                          {formatVoiceEngineLabel(ep.voice_engine)}
                        </strong>
                      </span>
                      <span>
                        Whisper:{" "}
                        <strong dir="ltr" className="text-[#F3EFE6] font-mono">
                          {ep.whisper_model}
                        </strong>
                      </span>
                      {ep.total_frames ? (
                        <span>
                          الإطارات:{" "}
                          <strong dir="ltr" className="text-[#F3EFE6] font-mono">
                            {ep.total_frames.toLocaleString("en-US")}
                          </strong>
                        </span>
                      ) : null}
                      {ep.chapter_count ? (
                        <span>
                          الفصول:{" "}
                          <strong dir="ltr" className="text-[#F3EFE6] font-mono">
                            {ep.chapter_count}
                          </strong>
                        </span>
                      ) : null}
                      <span dir="ltr" className="font-mono text-[11px]">
                        {new Date(ep.created_at).toLocaleString("en-GB")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Stage Progress Stepper */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {STAGE_STEPS.map((step, idx) => {
                    const reached = !isFailed && stageIdx >= idx;
                    const current = active && stageIdx === idx;
                    return (
                      <div
                        key={step.id}
                        className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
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

                {/* Dispatch vs Render Error Display */}
                {isFailed || ep.error_log ? (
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
                          ? "خطأ إرسال أمر التشغيل إلى GitHub Actions (Dispatch Error)"
                          : "خطأ في محرك الإنتاج / الرندر (Pipeline Render Error)"}
                      </span>
                    </div>
                    <p className="text-[11px] opacity-85">
                      {isDispatchError
                        ? "تعذر بدء تشغيل Workflow على GitHub (تحقق من صلاحيات GITHUB_TOKEN أو اسم الفرع)."
                        : "بدأ التشغيل داخل GitHub Actions ثم توقف أثناء إحدى مراحل البناء أو الرندر:"}
                    </p>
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

                {/* Primary & Secondary Downloads / Previews */}
                {(assets.primaryDownloadHref ||
                  assets.directReleaseUrl ||
                  assets.storyboardUrl ||
                  assets.dryRunDownloadHref ||
                  assets.thumbDownloadHref ||
                  assets.abCompareLinks.length > 0) ? (
                  <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {assets.primaryDownloadHref ? (
                        <a
                          href={assets.primaryDownloadHref}
                          download={`${ep.slug}.mp4`}
                          className="w-full sm:w-auto min-h-11 px-4 py-2.5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] text-sm font-extrabold inline-flex items-center justify-center gap-2 transition"
                        >
                          <Download className="w-4 h-4 shrink-0" />
                          <span>
                            {ep.status === "dry_run_ready"
                              ? "تنزيل المعاينة (Dry-Run MP4)"
                              : "تنزيل الفيديو (MP4)"}
                          </span>
                        </a>
                      ) : null}

                      {assets.directReleaseUrl ? (
                        <a
                          href={assets.directReleaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-10 px-3.5 py-2 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-[#C99A2E]" />
                          <span>إصدار GitHub Release المباشر</span>
                        </a>
                      ) : null}

                      {assets.storyboardUrl ? (
                        <a
                          href={assets.storyboardUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-10 px-3.5 py-2 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 transition"
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-[#C99A2E]" />
                          <span dir="ltr">Storyboard HTML</span>
                        </a>
                      ) : null}

                      {assets.dryRunDownloadHref &&
                      assets.dryRunPreviewUrl !== assets.primaryVideoUrl ? (
                        <a
                          href={assets.dryRunDownloadHref}
                          download={`${ep.slug}-dry-run.mp4`}
                          className="min-h-10 px-3.5 py-2 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 transition"
                        >
                          <Film className="w-3.5 h-3.5 text-[#C99A2E]" />
                          <span dir="ltr">Dry-Run Preview MP4</span>
                        </a>
                      ) : null}

                      {assets.thumbDownloadHref ? (
                        <a
                          href={assets.thumbDownloadHref}
                          download={`${ep.slug}-thumb.png`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-10 px-3.5 py-2 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 transition"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-[#C99A2E]" />
                          <span>تنزيل الصورة المصغرة (Thumbnail)</span>
                        </a>
                      ) : null}
                    </div>

                    {assets.abCompareLinks.length > 0 ? (
                      <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-[#C99A2E] flex items-center gap-1">
                          <AudioLines className="w-3.5 h-3.5" />
                          <span>مقارنة الأصوات (A/B Voice Audition):</span>
                        </span>
                        {assets.abCompareLinks.map((audio) => (
                          <a
                            key={audio.url}
                            href={audio.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-8 px-3 rounded-lg bg-[#141311] border border-[#C99A2E]/35 hover:border-[#C99A2E] text-xs font-semibold text-[#F3EFE6] inline-flex items-center gap-1.5 transition"
                          >
                            <ExternalLink className="w-3 h-3 text-[#C99A2E]" />
                            <span dir="ltr">{audio.label}</span>
                          </a>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Cleaned Notice + Action Row (Expand Packaging + 1-Click GitHub Delete) */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {hasExpandableDetails ? (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : ep.id)}
                        className="h-10 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#C99A2E]" />
                        <span>
                          عدة النشر والفصول وجودة الماستر
                          {pkg?.titles?.length ? ` (${pkg.titles.length} عناوين)` : ""}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#A3A3A3]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#A3A3A3]" />
                        )}
                      </button>
                    ) : null}
                  </div>

                  {isCleaned ? (
                    <div className="px-3.5 py-2 rounded-xl bg-emerald-950/40 border border-emerald-500/35 text-xs font-bold text-emerald-200 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        تم تنظيف ذاكرة GitHub
                        {ep.storage_cleaned_at ? (
                          <span dir="ltr" className="font-mono font-normal text-emerald-300/80 ms-1.5">
                            ({new Date(ep.storage_cleaned_at).toLocaleString("en-GB")})
                          </span>
                        ) : null}
                      </span>
                    </div>
                  ) : !confirmingCleanup ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmCleanupId(ep.id);
                        setDeleteStageCaches(false);
                      }}
                      className="h-10 px-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] hover:bg-[#B91C1C]/35 text-xs font-extrabold text-red-100 inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف من ذاكرة GitHub</span>
                    </button>
                  ) : null}
                </div>

                {/* Inline GitHub Cleanup Confirmation */}
                {confirmingCleanup && !isCleaned ? (
                  <div className="rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C] p-3.5 space-y-3">
                    <div className="space-y-1">
                      <p className="text-xs font-extrabold text-red-100">
                        تأكيد حذف إصدار GitHub Release والوسم المؤقت للحلقة{" "}
                        <code dir="ltr" className="text-[#C99A2E]">
                          track-b-{ep.slug}
                        </code>
                      </p>
                      <p className="text-[11px] text-red-200/85">
                        يُحذف ملف الفيديو من GitHub Releases فقط مع بقاء سجل الحلقة وعدّة النشر والفصول في قاعدة البيانات.
                      </p>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-[#F3EFE6] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={deleteStageCaches}
                        onChange={(e) => setDeleteStageCaches(e.target.checked)}
                        className="w-4 h-4 accent-[#B91C1C] rounded cursor-pointer"
                      />
                      <span>
                        حذف كاش المراحل المؤقتة لهذه الحلقة أيضاً (
                        <code dir="ltr" className="text-[#C99A2E]">
                          delete_stage_caches
                        </code>
                        ) — تبقى الموديلات محمية
                      </span>
                    </label>

                    {!unlocked ? (
                      <div className="p-2.5 rounded-lg bg-[#0A0A0A] border border-[#C99A2E]/45 flex flex-wrap items-center justify-between gap-2 text-xs text-[#F3EFE6]">
                        <span>افتح الجلسة برمز الحماية الإداري أولاً لتنفيذ الحذف.</span>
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
                            <span>جاري الإرسال...</span>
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

                {/* Expandable Packaging Kit, Chapters & Master Manifest */}
                {isExpanded && hasExpandableDetails ? (
                  <div className="rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 p-4 space-y-5">
                    {/* Master Manifest Metrics */}
                    {ep.master_manifest ? (
                      <div className="space-y-2">
                        <h4 className="text-xs font-bold text-[#C99A2E]">
                          مقاييس الماسترنج وجودة الإخراج (Master Manifest)
                        </h4>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <p className="text-[11px] text-[#A3A3A3]">مستوى الصوت (LUFS)</p>
                            <p dir="ltr" className="font-mono text-sm font-bold text-[#F3EFE6] mt-0.5">
                              {typeof ep.master_manifest.integrated_lufs === "number"
                                ? `${ep.master_manifest.integrated_lufs.toFixed(2)} LUFS`
                                : "—"}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <p className="text-[11px] text-[#A3A3A3]">الذروة الحقيقية (True Peak)</p>
                            <p dir="ltr" className="font-mono text-sm font-bold text-[#F3EFE6] mt-0.5">
                              {typeof ep.master_manifest.true_peak_dbtp === "number"
                                ? `${ep.master_manifest.true_peak_dbtp.toFixed(2)} dBTP`
                                : "—"}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <p className="text-[11px] text-[#A3A3A3]">تزامن الصوت والصورة (A/V Delta)</p>
                            <p dir="ltr" className="font-mono text-sm font-bold text-[#F3EFE6] mt-0.5">
                              {typeof ep.master_manifest.av_delta_ms === "number"
                                ? `${ep.master_manifest.av_delta_ms.toFixed(1)} ms`
                                : "—"}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10">
                            <p className="text-[11px] text-[#A3A3A3]">حجم الملف النهائي</p>
                            <p dir="ltr" className="font-mono text-sm font-bold text-[#F3EFE6] mt-0.5">
                              {formatBytes(ep.master_manifest.file_size_bytes)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {/* Packaging Kit: Alignment Verdict, 5 Titles, 3 Thumbnail Blueprints */}
                    {pkg ? (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-[#C99A2E]">
                            عدة النشر ورفع نسبة النقر (YouTube CTR Packaging Kit)
                          </h4>
                          {typeof pkg.first_5s_alignment_verdict === "boolean" ? (
                            <span
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                                pkg.first_5s_alignment_verdict
                                  ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                                  : "bg-amber-950/60 border-amber-500/40 text-amber-200"
                              }`}
                            >
                              {pkg.first_5s_alignment_verdict
                                ? "تطابق الهوك في أول 5 ثوانٍ: معتمد ✓"
                                : "تطابق الهوك في أول 5 ثوانٍ: يحتاج مراجعة"}
                            </span>
                          ) : null}
                        </div>

                        {Array.isArray(pkg.titles) && pkg.titles.length > 0 ? (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-[#F3EFE6]">
                              العناوين المقترحة ({pkg.titles.length})
                            </p>
                            <div className="space-y-1.5">
                              {pkg.titles.map((title, idx) => {
                                const cKey = `${ep.id}-title-${idx}`;
                                return (
                                  <div
                                    key={cKey}
                                    className="rounded-lg bg-[#141311] border border-white/10 px-3 py-2 flex items-center justify-between gap-3"
                                  >
                                    <span dir="ltr" className="text-xs text-[#F3EFE6] text-left font-medium">
                                      <span className="text-[#C99A2E] font-mono mr-2">#{idx + 1}</span>
                                      {title}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopy(cKey, title)}
                                      className="h-7 px-2.5 rounded-md bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                    >
                                      {copiedKey === cKey ? (
                                        <>
                                          <Check className="w-3 h-3 text-emerald-400" />
                                          <span>نُسخ</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3 text-[#C99A2E]" />
                                          <span>نسخ</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {Array.isArray(pkg.thumbnail_blueprints) &&
                        pkg.thumbnail_blueprints.length > 0 ? (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-[#F3EFE6]">
                              مخططات الصورة المصغرة ({pkg.thumbnail_blueprints.length} Thumbnail Blueprints)
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                              {pkg.thumbnail_blueprints.map((bp, idx) => {
                                const bpKey = `${ep.id}-bp-${idx}`;
                                const bpCopyText = [
                                  `Concept: ${bp.concept_name}`,
                                  `Overlay Text: ${bp.overlay_text}`,
                                  `Focal Subject: ${bp.focal_subject}`,
                                  `Contrast Scheme: ${bp.contrast_scheme}`,
                                ].join("\n");
                                return (
                                  <div
                                    key={bpKey}
                                    dir="ltr"
                                    className="rounded-xl bg-[#141311] border border-white/10 p-3 space-y-2 text-left flex flex-col justify-between"
                                  >
                                    <div className="space-y-1.5">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-bold text-[#C99A2E] uppercase">
                                          Blueprint #{idx + 1}
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-[#B91C1C]/25 border border-[#B91C1C]/50 text-[11px] font-extrabold text-white">
                                          {bp.overlay_text}
                                        </span>
                                      </div>
                                      <p className="text-xs font-bold text-[#F3EFE6]">
                                        {bp.concept_name}
                                      </p>
                                      <p className="text-[11px] text-[#A3A3A3] leading-relaxed">
                                        <strong className="text-[#F3EFE6]/85">Subject:</strong>{" "}
                                        {bp.focal_subject}
                                      </p>
                                      <p className="text-[11px] text-[#A3A3A3] leading-relaxed">
                                        <strong className="text-[#F3EFE6]/85">Contrast:</strong>{" "}
                                        {bp.contrast_scheme}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopy(bpKey, bpCopyText)}
                                      className="h-7 px-2.5 rounded-md bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center justify-center gap-1 cursor-pointer"
                                    >
                                      {copiedKey === bpKey ? (
                                        <>
                                          <Check className="w-3 h-3 text-emerald-400" />
                                          <span>Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3 text-[#C99A2E]" />
                                          <span>Copy Blueprint</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {pkg.youtube_description ? (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-[#F3EFE6]">
                                وصف يوتيوب المقترح (YouTube Description)
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopy(`${ep.id}-desc`, pkg.youtube_description || "")
                                }
                                className="h-7 px-2.5 rounded-md bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[11px] font-bold text-[#F3EFE6] inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === `${ep.id}-desc` ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span>نُسخ الوصف</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3 text-[#C99A2E]" />
                                    <span>نسخ الوصف</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <pre
                              dir="ltr"
                              className="p-3 rounded-lg bg-[#141311] border border-white/10 text-xs text-[#F3EFE6]/90 text-left whitespace-pre-wrap break-words font-sans"
                            >
                              {pkg.youtube_description}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Copyable YouTube Chapters */}
                    {chaptersText ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-[#C99A2E]">
                            فصول يوتيوب المتزامنة (YouTube Chapters)
                          </h4>
                          <button
                            type="button"
                            onClick={() => void handleCopy(`${ep.id}-chapters`, chaptersText)}
                            className="h-8 px-3 rounded-lg bg-[#141311] border border-[#C99A2E]/40 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {copiedKey === `${ep.id}-chapters` ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span>تم نسخ الفصول ✓</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-[#C99A2E]" />
                                <span>نسخ الفصول (Chapters)</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre
                          dir="ltr"
                          className="p-3 rounded-lg bg-[#141311] border border-white/10 text-xs font-mono text-[#F3EFE6] text-left whitespace-pre-wrap"
                        >
                          {chaptersText}
                        </pre>
                      </div>
                    ) : null}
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
