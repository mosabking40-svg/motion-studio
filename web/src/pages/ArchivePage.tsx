import React, { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Film,
  Grid3X3,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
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
}

export const ArchivePage: React.FC<ArchivePageProps> = ({
  episodes,
  criticReports,
  loading,
  onRefresh,
  onOpenAssemblyRoom,
  onOpenLegacyWorkspace,
}) => {
  const [filter, setFilter] = useState<ArchiveFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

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

  const filteredEpisodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return episodes.filter((ep) => {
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
    });
  }, [episodes, filter, query]);

  const selectedEpisode = useMemo(
    () => episodes.find((e) => e.id === selectedEpisodeId) || null,
    [episodes, selectedEpisodeId],
  );

  const selectedCriticReport = useMemo(() => {
    if (!selectedEpisode) return null;
    if (selectedEpisode.critic_report) return selectedEpisode.critic_report;
    const pitchId = selectedEpisode.script_json?.pitch_id;
    if (pitchId && reportByPitchId.has(pitchId)) {
      return reportByPitchId.get(pitchId) || null;
    }
    const fn = resolveEpisodeFileNumber(selectedEpisode);
    if (fn && reportByEpisodeNumber.has(fn)) {
      return reportByEpisodeNumber.get(fn) || null;
    }
    return null;
  }, [selectedEpisode, reportByEpisodeNumber, reportByPitchId]);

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
          {/* Segmented Filter Bar */}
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

          {/* Search Input */}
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

      {/* Episodes Grid */}
      {loading && episodes.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div key={idx} className="athar-hardware-card p-4 space-y-3">
              <div className="athar-skeleton h-40 w-full rounded-[18px]" />
              <div className="athar-skeleton h-5 w-3/4" />
              <div className="athar-skeleton h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : filteredEpisodes.length === 0 ? (
        <div className="athar-hardware-card athar-architectural-backdrop px-6 py-7 sm:px-8 sm:py-8 text-center space-y-2.5 overflow-hidden">
          <div className="relative z-10 space-y-2">
            <Film className="w-7 h-7 text-[#C9A86A]/75 mx-auto" />
            <p className="text-sm font-semibold text-[#F3F0E8]">
              لا توجد ملفات مطابقة للبحث الحالي
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredEpisodes.map((ep) => {
            const isYoutube = isYoutubeEpisode(ep);
            const fileNum = resolveEpisodeFileNumber(ep);
            const fileBadge = fileNum
              ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
              : `#${ep.slug.slice(-6)}`;
            const pitchId = ep.script_json?.pitch_id;
            const critic =
              ep.critic_report ||
              (pitchId ? reportByPitchId.get(pitchId) || null : null) ||
              (fileNum ? reportByEpisodeNumber.get(fileNum) || null : null);

            const resolvedTitle = resolveEpisodeTitle(ep);
            const resolvedDescription = resolveEpisodeDescription(ep);
            const thumb = failedThumbIds[ep.id]
              ? null
              : resolveEpisodeThumbnailUrl(ep, critic);
            const videoUrl = resolveEpisodeVideoUrl(ep);
            const inlinePlayUrl = videoUrl
              ? buildArchiveInlinePlayUrl(videoUrl, resolvedTitle || ep.slug)
              : null;
            const downloadHref = videoUrl
              ? buildArchiveDownloadHref(videoUrl, resolvedTitle || ep.slug)
              : null;
            const contactSheet =
              ep.contact_sheet_url ||
              ep.script_json?.contact_sheet_url ||
              critic?.contact_sheet_url ||
              null;

            const statusInfo = resolveEpisodeStatusLabel(ep);
            const renderingActive = isEpisodeRendering(ep);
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
                onClick={() => setSelectedEpisodeId(ep.id)}
                className="athar-hardware-card p-4 flex flex-col justify-between gap-3.5 cursor-pointer hover:border-[#C9A86A]/45 transition-colors group"
              >
                <div className="space-y-3.5">
                  {/* 1. Thumbnail / Cover Frame (with <video preload="metadata"> & rendering fallback) */}
                  <div className="relative h-48 rounded-[18px] overflow-hidden bg-[#0B0C0F] border border-white/[0.08]">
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
                        {renderingActive ? (
                          <>
                            <Loader2 className="w-6 h-6 text-[#C9A86A] animate-spin" />
                            <span className="text-xs font-semibold text-[#C9A86A]">
                              جاري الرندر في السحابة...
                            </span>
                          </>
                        ) : (
                          <>
                            <Film className="w-7 h-7 text-[#555A63]" />
                            <span className="athar-mono text-[11px] text-[#555A63]">
                              {isYoutube ? "16:9 ARCHIVE" : "9:16 ARCHIVE"}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Top Overlay Badges: ملف أثر #XXX + 9:16 / 16:9 */}
                    <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                      <span className="athar-mono text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#0A0B0D]/85 backdrop-blur-md border border-[#C9A86A]/45 text-[#C9A86A]">
                        {fileBadge}
                      </span>
                      <span className="athar-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#0A0B0D]/85 backdrop-blur-md border border-white/[0.12] text-[#F3F0E8]">
                        {isYoutube ? "16:9" : "9:16"}
                      </span>
                    </div>

                    {/* Bottom Status Pill */}
                    <div className="absolute bottom-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0A0B0D]/88 backdrop-blur-md border text-[10px] ${
                          renderingActive
                            ? "border-[#C9A86A]/45 text-[#C9A86A]"
                            : "border-white/[0.1] text-[#F3F0E8]"
                        }`}
                      >
                        <MicroLedDot
                          status={statusInfo.ledStatus}
                          size="xs"
                        />
                        <span>{statusInfo.label}</span>
                      </span>

                      {contactSheet ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0B0D]/85 border border-white/[0.1] text-[10px] text-[#8E939C]">
                          <Grid3X3 className="w-3 h-3 text-[#C9A86A]" />
                          <span>3×3</span>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Metadata Chips */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-[#C9A86A]/10 border border-[#C9A86A]/25 text-[#C9A86A]">
                      {BLUEPRINT_LABELS_AR[blueprintKey] || "أثر"}
                    </span>
                    {pillarKey && PILLAR_LABELS_AR[pillarKey] ? (
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#8E939C]">
                        {PILLAR_LABELS_AR[pillarKey]}
                      </span>
                    ) : null}
                  </div>

                  {/* 2. Title + Quick «نسخ العنوان» Button */}
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-sm sm:text-base font-bold text-[#F3F0E8] line-clamp-2 leading-snug group-hover:text-[#C9A86A] transition-colors flex-1">
                        {resolvedTitle}
                      </h2>
                      <button
                        type="button"
                        onClick={(e) => void handleCopyField(e, titleCopyKey, resolvedTitle)}
                        className={`shrink-0 h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          titleCopied
                            ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                            : "bg-[#0D0E11] border-white/[0.09] text-[#8E939C] hover:text-[#F3F0E8] hover:border-[#C9A86A]/45"
                        }`}
                        title="نسخ العنوان"
                      >
                        {titleCopied ? (
                          <>
                            <Check className="w-3 h-3 text-[#C9A86A]" />
                            <span>تم</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-[#C9A86A]" />
                            <span>نسخ العنوان</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* 3. Description Preview + Quick «نسخ الوصف» Button */}
                    <div className="athar-recessed-well p-3 space-y-2">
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
                          className={`h-6.5 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 ${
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
                      <p className="text-xs text-[#F3F0E8]/85 leading-relaxed line-clamp-3 whitespace-pre-line">
                        {resolvedDescription ||
                          (renderingActive
                            ? "جاري تجهيز الوصف والسكربت..."
                            : "لا يوجد وصف نشر محفوظ لهذه الحلقة.")}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 4. Direct MP4 Download Action + Footer Meta */}
                <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E939C]">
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
                    ) : (
                      <span>فتح التفاصيل</span>
                    )}
                  </div>

                  {downloadHref ? (
                    <a
                      href={downloadHref}
                      download={`${ep.slug || "athar-episode"}.mp4`}
                      onClick={(e) => e.stopPropagation()}
                      className="w-full h-10 px-4 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-2"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تحميل الفيديو</span>
                    </a>
                  ) : (
                    <div className="w-full h-10 px-4 rounded-xl athar-recessed-well text-xs font-semibold text-[#8E939C] inline-flex items-center justify-center gap-2">
                      {renderingActive ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 text-[#C9A86A] animate-spin" />
                          <span className="text-[#C9A86A]">جاري الرندر — سيظهر زر التحميل فور الاكتمال</span>
                        </>
                      ) : (
                        <span>الفيديو غير جاهز للتحميل بعد</span>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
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
