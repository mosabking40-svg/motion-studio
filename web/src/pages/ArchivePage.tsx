import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  FolderArchive,
  Grid3X3,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { EpisodeDetailDrawer } from "../components/EpisodeDetailDrawer";
import { MicroLedDot } from "../components/icons/DotMatrixIcons";
import {
  buildArchiveDownloadHref,
  buildArchiveInlinePlayUrl,
  copyToClipboard,
  isEpisodeRendering,
  isYoutubeEpisode,
  resolveEpisodeDescription,
  resolveEpisodeFileNumber,
  resolveEpisodeStatusLabel,
  resolveEpisodeThumbnailUrl,
  resolveEpisodeTitle,
  resolveEpisodeVideoUrl,
} from "../lib/archiveHelpers";
import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharEpisode,
  type AtharPillarTag,
  type CriticCouncilReportRow,
} from "../types/atharStudio";

type ArchiveFilter = "all" | "tiktok" | "youtube";

interface ArchivePageProps {
  episodes: AtharEpisode[];
  criticReports: CriticCouncilReportRow[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenAssemblyRoom: (episodeId: string) => void;
  onOpenLegacyWorkspace?: (episode: AtharEpisode) => void;
  onDeleteEpisode?: (episode: AtharEpisode) => Promise<void>;
  onRetryEpisode?: (episode: AtharEpisode) => Promise<void>;
}

function getCreatedEpoch(ep: AtharEpisode): number {
  const ts = Date.parse(String(ep.created_at || ""));
  return Number.isFinite(ts) ? ts : 0;
}

export const ArchivePage: React.FC<ArchivePageProps> = ({
  episodes,
  criticReports,
  loading,
  onRefresh,
  onOpenAssemblyRoom,
  onOpenLegacyWorkspace,
  onDeleteEpisode,
  onRetryEpisode,
}) => {
  const [filter, setFilter] = useState<ArchiveFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [folderOpen, setFolderOpen] = useState(true);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [busyEpisodeId, setBusyEpisodeId] = useState<string | null>(null);

  const reportByEpisodeNumber = useMemo(() => {
    const map = new Map<number, CriticCouncilReportRow>();
    for (const r of criticReports) {
      if (typeof r.episode_number === "number" && r.episode_number > 0 && !map.has(r.episode_number)) {
        map.set(r.episode_number, r);
      }
    }
    return map;
  }, [criticReports]);

  const reportByPitchId = useMemo(() => {
    const map = new Map<string, CriticCouncilReportRow>();
    for (const r of criticReports) {
      if (r.pitch_id && !map.has(r.pitch_id)) {
        map.set(r.pitch_id, r);
      }
    }
    return map;
  }, [criticReports]);

  const getEpisodeCritic = (ep: AtharEpisode): CriticCouncilReportRow | null => {
    const fileNum = resolveEpisodeFileNumber(ep);
    const pitchId = ep.script_json?.pitch_id;
    return (
      ep.critic_report ||
      (pitchId ? reportByPitchId.get(pitchId) || null : null) ||
      (fileNum ? reportByEpisodeNumber.get(fileNum) || null : null)
    );
  };

  const handleCopyField = async (
    e: React.MouseEvent,
    key: string,
    text: string,
  ) => {
    e.stopPropagation();
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleDeleteAttempt = async (e: React.MouseEvent, ep: AtharEpisode) => {
    e.stopPropagation();
    if (!onDeleteEpisode || busyEpisodeId) return;
    setBusyEpisodeId(ep.id);
    try {
      await onDeleteEpisode(ep);
    } finally {
      setBusyEpisodeId((prev) => (prev === ep.id ? null : prev));
    }
  };

  const handleRetryAttempt = async (e: React.MouseEvent, ep: AtharEpisode) => {
    e.stopPropagation();
    if (!onRetryEpisode || busyEpisodeId) return;
    setBusyEpisodeId(ep.id);
    try {
      await onRetryEpisode(ep);
    } finally {
      setBusyEpisodeId((prev) => (prev === ep.id ? null : prev));
    }
  };

  const {
    latestCompleted,
    olderTikTok,
    olderYoutube,
    incompleteRows,
  } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchesSearchAndFilter = (ep: AtharEpisode) => {
      const yt = isYoutubeEpisode(ep);
      if (filter === "tiktok" && yt) return false;
      if (filter === "youtube" && !yt) return false;
      if (!q) return true;
      const resolvedNum = resolveEpisodeFileNumber(ep);
      const numStr = resolvedNum ? `#${String(resolvedNum).padStart(3, "0")}` : "";
      const hay = [
        resolveEpisodeTitle(ep),
        resolveEpisodeDescription(ep),
        ep.user_prompt,
        ep.slug,
        numStr,
        ep.script_json?.book_title_ar,
        ep.script_json?.pillar_tag,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    };

    const sortedAll = [...episodes].sort((a, b) => getCreatedEpoch(b) - getCreatedEpoch(a));
    const filtered = sortedAll.filter(matchesSearchAndFilter);

    const playable: AtharEpisode[] = [];
    const nonPlayable: AtharEpisode[] = [];
    for (const ep of filtered) {
      if (resolveEpisodeVideoUrl(ep)) {
        playable.push(ep);
      } else {
        nonPlayable.push(ep);
      }
    }

    const hero = playable[0] || null;
    const older = playable.slice(1);
    return {
      latestCompleted: hero,
      olderTikTok: older.filter((ep) => !isYoutubeEpisode(ep)),
      olderYoutube: older.filter((ep) => isYoutubeEpisode(ep)),
      incompleteRows: nonPlayable,
    };
  }, [episodes, filter, query]);

  const olderCount = olderTikTok.length + olderYoutube.length;
  const activeRenderingInIncomplete = useMemo(
    () => incompleteRows.filter((ep) => isEpisodeRendering(ep)).length,
    [incompleteRows],
  );

  const selectedEpisode = useMemo(
    () => episodes.find((e) => e.id === selectedEpisodeId) || null,
    [episodes, selectedEpisodeId],
  );

  const selectedCriticReport = useMemo(
    () => (selectedEpisode ? getEpisodeCritic(selectedEpisode) : null),
    [selectedEpisode, reportByEpisodeNumber, reportByPitchId],
  );

  const renderPreviewFrame = (
    ep: AtharEpisode,
    sizeClass: string,
  ) => {
    const isYoutube = isYoutubeEpisode(ep);
    const fileNum = resolveEpisodeFileNumber(ep);
    const fileBadge = fileNum
      ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
      : `#${ep.slug.slice(-6)}`;
    const critic = getEpisodeCritic(ep);
    const resolvedTitle = resolveEpisodeTitle(ep);
    const thumb = failedThumbIds[ep.id]
      ? null
      : resolveEpisodeThumbnailUrl(ep, critic);
    const videoUrl = resolveEpisodeVideoUrl(ep);
    const inlinePlayUrl = videoUrl
      ? buildArchiveInlinePlayUrl(videoUrl, resolvedTitle || ep.slug)
      : null;
    const contactSheet =
      ep.contact_sheet_url ||
      ep.script_json?.contact_sheet_url ||
      critic?.contact_sheet_url ||
      null;

    return (
      <div
        className={`relative ${sizeClass} rounded-[18px] overflow-hidden bg-[#0B0C0F] border border-white/[0.08] shrink-0`}
      >
        {thumb ? (
          <img
            src={thumb}
            alt={resolvedTitle}
            loading="lazy"
            onError={() =>
              setFailedThumbIds((prev) => ({ ...prev, [ep.id]: true }))
            }
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : inlinePlayUrl ? (
          <video
            src={inlinePlayUrl}
            preload="metadata"
            muted
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#8E939C] bg-gradient-to-b from-[#16191E] to-[#0B0C0F] px-4 text-center">
            <Film className="w-7 h-7 text-[#555A63]" />
            <span className="athar-mono text-[11px] text-[#555A63]">
              {isYoutube ? "16:9 ARCHIVE" : "9:16 ARCHIVE"}
            </span>
          </div>
        )}

        <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
          <span className="athar-mono text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#0A0B0D]/88 backdrop-blur-md border border-[#C9A86A]/45 text-[#C9A86A]">
            {fileBadge}
          </span>
          <span className="athar-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#0A0B0D]/88 backdrop-blur-md border border-white/[0.12] text-[#F3F0E8]">
            {isYoutube ? "16:9" : "9:16"}
          </span>
        </div>

        {contactSheet ? (
          <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0B0D]/88 border border-white/[0.1] text-[10px] text-[#8E939C]">
            <Grid3X3 className="w-3 h-3 text-[#C9A86A]" />
            <span>3×3</span>
          </span>
        ) : null}
      </div>
    );
  };

  const renderCompactVaultRow = (ep: AtharEpisode) => {
    const isYoutube = isYoutubeEpisode(ep);
    const fileNum = resolveEpisodeFileNumber(ep);
    const critic = getEpisodeCritic(ep);
    const resolvedTitle = resolveEpisodeTitle(ep);
    const resolvedDescription = resolveEpisodeDescription(ep);
    const videoUrl = resolveEpisodeVideoUrl(ep);
    const downloadHref = videoUrl
      ? buildArchiveDownloadHref(videoUrl, resolvedTitle || ep.slug)
      : null;
    const blueprintKey =
      ((ep.blueprint_id || ep.script_json?.blueprint_id) as
        | keyof typeof BLUEPRINT_LABELS_AR
        | undefined) || (isYoutube ? "athar_youtube_ar" : "athar_tiktok_ar");
    const pillarKey = ep.script_json?.pillar_tag as AtharPillarTag | undefined;
    const titleCopyKey = `title:${ep.id}`;
    const descCopyKey = `desc:${ep.id}`;
    const titleCopied = copiedKey === titleCopyKey;
    const descCopied = copiedKey === descCopyKey;

    return (
      <article
        key={ep.id}
        data-archive-role="vault-item"
        onClick={() => setSelectedEpisodeId(ep.id)}
        className="athar-recessed-well p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-4 cursor-pointer hover:border-[#C9A86A]/45 transition-colors group"
      >
        {renderPreviewFrame(ep, "w-full sm:w-44 h-36 sm:h-28")}

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded-md bg-[#C9A86A]/10 border border-[#C9A86A]/25 text-[#C9A86A]">
                {BLUEPRINT_LABELS_AR[blueprintKey] || "أثر"}
              </span>
              {pillarKey && PILLAR_LABELS_AR[pillarKey] ? (
                <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#8E939C]">
                  {PILLAR_LABELS_AR[pillarKey]}
                </span>
              ) : null}
              {fileNum ? (
                <span className="athar-mono text-[#8E939C]">
                  #{String(fileNum).padStart(3, "0")}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[#8E939C]">
              <span className="athar-mono">
                {new Date(ep.created_at).toLocaleDateString("en-GB")}
              </span>
              {critic ? (
                <span className="inline-flex items-center gap-1 text-[#C9A86A]">
                  {critic.overall_passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-[#E04F33]" />
                  )}
                  <span className="athar-mono">
                    {critic.overall_passed ? "COUNCIL OK" : "REVIEW"}
                  </span>
                </span>
              ) : null}
            </div>
          </div>

          <h3 className="text-sm font-bold text-[#F3F0E8] group-hover:text-[#C9A86A] transition-colors line-clamp-1">
            {resolvedTitle}
          </h3>

          <p className="text-xs text-[#8E939C] line-clamp-2 leading-relaxed">
            {resolvedDescription || "لا يوجد وصف نشر محفوظ لهذه الحلقة."}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={(e) => void handleCopyField(e, titleCopyKey, resolvedTitle)}
              className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                titleCopied
                  ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                  : "bg-[#121417] border-white/[0.09] text-[#8E939C] hover:text-[#F3F0E8] hover:border-[#C9A86A]/45"
              }`}
            >
              {titleCopied ? <Check className="w-3 h-3 text-[#C9A86A]" /> : <Copy className="w-3 h-3 text-[#C9A86A]" />}
              <span>{titleCopied ? "تم" : "نسخ العنوان"}</span>
            </button>

            <button
              type="button"
              disabled={!resolvedDescription}
              onClick={(e) => void handleCopyField(e, descCopyKey, resolvedDescription)}
              className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 ${
                descCopied
                  ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                  : "bg-[#121417] border-white/[0.09] text-[#C9A86A] hover:border-[#C9A86A]/50"
              }`}
            >
              {descCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{descCopied ? "تم النسخ ✓" : "نسخ الوصف"}</span>
            </button>

            {downloadHref ? (
              <a
                href={downloadHref}
                download={`${ep.slug || "athar-episode"}.mp4`}
                onClick={(e) => e.stopPropagation()}
                className="h-8 px-3 rounded-lg athar-btn-gold text-[11px] font-bold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحميل الفيديو</span>
              </a>
            ) : null}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAssemblyRoom(ep.id);
              }}
              className="h-8 px-3 rounded-lg athar-btn-hardware text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>غرفة المونتاج</span>
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <div className="athar-hardware-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
            أرشيف أثر
          </h1>

          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loading ? "animate-spin" : ""}`} />
            <span>تحديث الأرشيف</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
          <div
            role="tablist"
            aria-label="تصفية الأرشيف حسب المسار"
            className="inline-flex items-center p-1 rounded-xl athar-recessed-well gap-1 self-start"
          >
            {(
              [
                { id: "all", label: "الكل" },
                { id: "tiktok", label: "تيك توك 9:16" },
                { id: "youtube", label: "يوتيوب 16:9" },
              ] as const
            ).map((item) => {
              const active = filter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item.id)}
                  className={`h-8 px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? "bg-[#C9A86A] text-[#0A0B0D] shadow"
                      : "text-[#8E939C] hover:text-[#F3F0E8]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#8E939C] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث برقم الملف، العنوان، أو الوصف..."
              className="w-full h-10 ps-9 pe-3.5 rounded-xl bg-[#0B0C0F] border border-white/[0.09] focus:border-[#C9A86A] text-xs sm:text-sm text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
            />
          </div>
        </div>
      </div>

      {/* Loading Skeletons */}
      {loading && episodes.length === 0 ? (
        <div className="athar-hardware-card p-6 space-y-4">
          <div className="athar-skeleton h-52 w-full rounded-[18px]" />
          <div className="athar-skeleton h-6 w-2/3" />
          <div className="athar-skeleton h-4 w-1/2" />
        </div>
      ) : !latestCompleted && olderCount === 0 && incompleteRows.length === 0 ? (
        <div className="athar-hardware-card athar-architectural-backdrop px-6 py-8 text-center space-y-2.5 overflow-hidden">
          <div className="relative z-10 space-y-2">
            <Film className="w-7 h-7 text-[#C9A86A]/75 mx-auto" />
            <p className="text-sm font-semibold text-[#F3F0E8]">
              لا توجد ملفات مطابقة للبحث الحالي
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* 1. Featured Hero Card — ONLY Single Newest Completed Video */}
          {latestCompleted ? (
            (() => {
              const ep = latestCompleted;
              const isYoutube = isYoutubeEpisode(ep);
              const critic = getEpisodeCritic(ep);
              const resolvedTitle = resolveEpisodeTitle(ep);
              const resolvedDescription = resolveEpisodeDescription(ep);
              const videoUrl = resolveEpisodeVideoUrl(ep);
              const downloadHref = videoUrl
                ? buildArchiveDownloadHref(videoUrl, resolvedTitle || ep.slug)
                : null;
              const blueprintKey =
                ((ep.blueprint_id || ep.script_json?.blueprint_id) as
                  | keyof typeof BLUEPRINT_LABELS_AR
                  | undefined) || (isYoutube ? "athar_youtube_ar" : "athar_tiktok_ar");
              const pillarKey = ep.script_json?.pillar_tag as AtharPillarTag | undefined;
              const titleCopyKey = `title:${ep.id}`;
              const descCopyKey = `desc:${ep.id}`;
              const titleCopied = copiedKey === titleCopyKey;
              const descCopied = copiedKey === descCopyKey;

              return (
                <section
                  aria-label="أحدث حلقة مكتملة"
                  data-archive-role="hero-featured"
                  onClick={() => setSelectedEpisodeId(ep.id)}
                  className="athar-hardware-card athar-hardware-card-gold p-5 sm:p-6 cursor-pointer hover:border-[#C9A86A]/65 transition-colors group"
                >
                  <div className="flex flex-col lg:flex-row gap-5 sm:gap-6 items-stretch">
                    {renderPreviewFrame(ep, "w-full lg:w-80 h-56 sm:h-64 lg:h-auto lg:min-h-[248px]")}

                    <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#C9A86A]/18 border border-[#C9A86A]/50 text-[#D8B97F] font-bold">
                              <Sparkles className="w-3 h-3" />
                              <span>أحدث حلقة مكتملة</span>
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[#C9A86A]/10 border border-[#C9A86A]/25 text-[#C9A86A]">
                              {BLUEPRINT_LABELS_AR[blueprintKey] || "أثر"}
                            </span>
                            {pillarKey && PILLAR_LABELS_AR[pillarKey] ? (
                              <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#8E939C]">
                                {PILLAR_LABELS_AR[pillarKey]}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-[#8E939C]">
                            <span className="athar-mono">
                              {new Date(ep.created_at).toLocaleDateString("en-GB")}
                            </span>
                            {critic ? (
                              <span className="inline-flex items-center gap-1 text-[#C9A86A]">
                                {critic.overall_passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <ShieldCheck className="w-3.5 h-3.5 text-[#E04F33]" />
                                )}
                                <span className="athar-mono">
                                  {critic.overall_passed ? "COUNCIL OK" : "REVIEW"}
                                </span>
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-start justify-between gap-3">
                          <h2 className="text-lg sm:text-xl font-bold text-[#F3F0E8] group-hover:text-[#C9A86A] transition-colors leading-snug">
                            {resolvedTitle}
                          </h2>
                          <button
                            type="button"
                            onClick={(e) => void handleCopyField(e, titleCopyKey, resolvedTitle)}
                            className={`shrink-0 h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              titleCopied
                                ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                                : "bg-[#0D0E11] border-white/[0.09] text-[#8E939C] hover:text-[#F3F0E8] hover:border-[#C9A86A]/45"
                            }`}
                          >
                            {titleCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#C9A86A]" />
                                <span>تم</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-[#C9A86A]" />
                                <span>نسخ العنوان</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="athar-recessed-well p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#8E939C]">
                              وصف النشر
                            </span>
                            <button
                              type="button"
                              disabled={!resolvedDescription}
                              onClick={(e) =>
                                void handleCopyField(e, descCopyKey, resolvedDescription)
                              }
                              className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 ${
                                descCopied
                                  ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                                  : "bg-[#121417] border-white/[0.09] text-[#C9A86A] hover:border-[#C9A86A]/50"
                              }`}
                            >
                              {descCopied ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>تم النسخ ✓</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>نسخ الوصف</span>
                                </>
                              )}
                            </button>
                          </div>
                          <p className="text-xs sm:text-sm text-[#F3F0E8]/90 leading-relaxed line-clamp-3 whitespace-pre-line">
                            {resolvedDescription || "لا يوجد وصف نشر محفوظ لهذه الحلقة."}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/[0.06]">
                        {downloadHref ? (
                          <a
                            href={downloadHref}
                            download={`${ep.slug || "athar-episode"}.mp4`}
                            onClick={(e) => e.stopPropagation()}
                            className="h-10 px-5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-2"
                          >
                            <Download className="w-4 h-4" />
                            <span>تحميل الفيديو</span>
                          </a>
                        ) : null}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEpisodeId(ep.id);
                          }}
                          className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>فتح التفاصيل</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenAssemblyRoom(ep.id);
                          }}
                          className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>غرفة المونتاج</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              );
            })()
          ) : null}

          {/* 2. Organized Collapsible Vault Folder for Older Completed Videos */}
          {olderCount > 0 ? (
            <section
              aria-label="مجلد الحلقات السابقة"
              data-archive-role="vault-folder"
              className="athar-hardware-card p-5 space-y-4"
            >
              <button
                type="button"
                aria-expanded={folderOpen}
                onClick={() => setFolderOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <div className="athar-recessed-well w-9 h-9 rounded-xl inline-flex items-center justify-center border-[#C9A86A]/35">
                    <FolderArchive className="w-4 h-4 text-[#C9A86A]" />
                  </div>
                  <div className="text-start">
                    <h2 className="text-base font-bold text-[#F3F0E8]">
                      مجلد الحلقات السابقة
                    </h2>
                    <p className="text-[11px] text-[#8E939C]">
                      أرشيف الحلقات المكتملة مصنّف حسب مسار العرض ({olderCount})
                    </p>
                  </div>
                </div>

                <span className="inline-flex items-center gap-2 px-3 py-1 rounded-lg athar-recessed-well text-xs text-[#C9A86A]">
                  <span className="athar-mono font-bold">{olderCount}</span>
                  {folderOpen ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              </button>

              {folderOpen ? (
                <div className="space-y-5 pt-2 border-t border-white/[0.07]">
                  {olderTikTok.length > 0 ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#C9A86A]">
                          تيك توك 9:16
                        </span>
                        <span className="athar-mono text-[#8E939C]">
                          {olderTikTok.length} حلقة
                        </span>
                      </div>
                      <div className="space-y-3">
                        {olderTikTok.map(renderCompactVaultRow)}
                      </div>
                    </div>
                  ) : null}

                  {olderYoutube.length > 0 ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#C9A86A]">
                          يوتيوب 16:9
                        </span>
                        <span className="athar-mono text-[#8E939C]">
                          {olderYoutube.length} حلقة
                        </span>
                      </div>
                      <div className="space-y-3">
                        {olderYoutube.map(renderCompactVaultRow)}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* 3. Discrete Collapsed Drawer for Incomplete / Failed Slug-Only Rows */}
          {incompleteRows.length > 0 ? (
            <section
              aria-label="محاولات قيد التحضير / متوقفة"
              data-archive-role="incomplete-drawer"
              className="athar-hardware-card p-4 sm:p-5 space-y-3 border-white/[0.06]"
            >
              <button
                type="button"
                aria-expanded={draftsOpen}
                onClick={() => setDraftsOpen((prev) => !prev)}
                className="w-full flex flex-wrap items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 text-[#8E939C]" />
                  <span className="text-xs sm:text-sm font-semibold text-[#F3F0E8]/90">
                    محاولات قيد التحضير / متوقفة
                  </span>
                  <span className="athar-mono text-[11px] px-2 py-0.5 rounded-full bg-white/[0.06] text-[#C9A86A] border border-white/[0.09]">
                    {incompleteRows.length}
                  </span>
                  {activeRenderingInIncomplete > 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-[#C9A86A]/15 text-[#C9A86A] border border-[#C9A86A]/40">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>جاري الرندر ({activeRenderingInIncomplete})</span>
                    </span>
                  ) : null}
                </div>

                <span className="inline-flex items-center gap-1 text-xs text-[#8E939C]">
                  <span>{draftsOpen ? "إخفاء" : "عرض"}</span>
                  {draftsOpen ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </span>
              </button>

              {draftsOpen ? (
                <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                  {incompleteRows.map((ep) => {
                    const statusInfo = resolveEpisodeStatusLabel(ep);
                    const renderingActive = isEpisodeRendering(ep);
                    const busy = busyEpisodeId === ep.id;
                    const resolvedTitle = resolveEpisodeTitle(ep);
                    return (
                      <div
                        key={ep.id}
                        onClick={() => setSelectedEpisodeId(ep.id)}
                        className="athar-recessed-well p-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:border-[#C9A86A]/40 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <MicroLedDot status={statusInfo.ledStatus} size="xs" />
                            <span className="font-semibold text-[#F3F0E8]">
                              {statusInfo.label}
                            </span>
                            <span className="athar-mono text-[#8E939C]" dir="ltr">
                              {ep.slug}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-[#8E939C] truncate">
                            {resolvedTitle !== ep.slug ? resolvedTitle : ep.error_log || "مسودة غير مكتملة بدون ملف فيديو"}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {onRetryEpisode && !renderingActive ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(e) => void handleRetryAttempt(e, ep)}
                              className="h-8 px-2.5 rounded-lg athar-btn-hardware text-[11px] font-semibold text-[#C9A86A] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                              <span>إعادة المحاولة</span>
                            </button>
                          ) : null}

                          {onDeleteEpisode ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(e) => void handleDeleteAttempt(e, ep)}
                              className="h-8 px-2.5 rounded-lg border border-[#E04F33]/35 bg-[#E04F33]/10 text-[11px] font-semibold text-[#E04F33] hover:bg-[#E04F33]/20 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>حذف</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      {/* Episode Detail Drawer */}
      <EpisodeDetailDrawer
        episode={selectedEpisode}
        criticReport={selectedCriticReport}
        onClose={() => setSelectedEpisodeId(null)}
        onOpenAssemblyRoom={(id) => {
          setSelectedEpisodeId(null);
          onOpenAssemblyRoom(id);
        }}
        onOpenLegacyWorkspace={
          onOpenLegacyWorkspace
            ? (ep) => {
                setSelectedEpisodeId(null);
                onOpenLegacyWorkspace(ep);
              }
            : undefined
        }
      />
    </div>
  );
};
