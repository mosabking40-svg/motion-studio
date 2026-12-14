import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  Film,
  Grid3X3,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { EpisodeDetailDrawer } from "../components/EpisodeDetailDrawer";
import { MicroLedDot } from "../components/icons/DotMatrixIcons";
import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharEpisode,
  type AtharPillarTag,
  type CriticCouncilReportRow,
} from "../types/atharStudio";

type ArchiveFilter = "all" | "tiktok" | "youtube";

function isYoutubeEpisode(ep: AtharEpisode): boolean {
  const bp = ep.blueprint_id || ep.script_json?.blueprint_id;
  return ep.platform === "youtube" || bp === "athar_youtube_ar";
}

function buildArchiveDownloadHref(rawUrl: string, slug: string): string {
  const clean = rawUrl.trim();
  if (
    /^https:\/\/github\.com\/mosabking40-svg\/motion-studio\/releases\/download\//i.test(clean) ||
    /\.supabase\.co\/storage\/v1\/object\/public\//i.test(clean)
  ) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(slug)}&ext=mp4`;
  }
  return clean;
}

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

  const filteredEpisodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return episodes.filter((ep) => {
      const yt = isYoutubeEpisode(ep);
      if (filter === "tiktok" && yt) return false;
      if (filter === "youtube" && !yt) return false;
      if (!q) return true;
      const resolvedNum = ep.file_number ?? ep.episode_number ?? ep.script_json?.file_number ?? ep.script_json?.episode_number;
      const numStr = resolvedNum ? `#${String(resolvedNum).padStart(3, "0")}` : "";
      const hay = [
        ep.title,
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
    const fn = selectedEpisode.file_number ?? selectedEpisode.script_json?.file_number ?? null;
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
            أرشيف ملفات أثر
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
              placeholder="ابحث برقم الملف أو العنوان..."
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
            const fileNum =
              ep.file_number ??
              ep.episode_number ??
              ep.script_json?.file_number ??
              ep.script_json?.episode_number ??
              null;
            const fileBadge = fileNum
              ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
              : `#${ep.slug.slice(-6)}`;
            const thumb = ep.cover_url || ep.cover_a_url || ep.cover_b_url || null;
            const contactSheet = ep.contact_sheet_url || ep.script_json?.contact_sheet_url || null;
            const downloadHref =
              ep.status === "completed" && ep.video_url
                ? buildArchiveDownloadHref(ep.video_url, ep.slug)
                : null;
            const critic =
              ep.critic_report ||
              (fileNum ? reportByEpisodeNumber.get(fileNum) || null : null);
            const blueprintKey =
              ((ep.blueprint_id || ep.script_json?.blueprint_id) as keyof typeof BLUEPRINT_LABELS_AR | undefined) ||
              (isYoutube ? "athar_youtube_ar" : "athar_tiktok_ar");
            const pillarKey = ep.script_json?.pillar_tag as AtharPillarTag | undefined;

            return (
              <article
                key={ep.id}
                onClick={() => setSelectedEpisodeId(ep.id)}
                className="athar-hardware-card p-4 space-y-3.5 cursor-pointer hover:border-[#C9A86A]/45 transition-colors group"
              >
                {/* Rounded Archival Thumbnail Frame (18px-20px) */}
                <div className="relative h-44 rounded-[18px] overflow-hidden bg-[#0B0C0F] border border-white/[0.08]">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={ep.title || ep.slug}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#555A63]">
                      <Film className="w-7 h-7" />
                      <span className="athar-mono text-[11px]">
                        {isYoutube ? "16:9 ARCHIVE" : "9:16 ARCHIVE"}
                      </span>
                    </div>
                  )}

                  {/* Top Overlay Badges */}
                  <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                    <span className="athar-mono text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#0A0B0D]/85 backdrop-blur-md border border-[#C9A86A]/45 text-[#C9A86A]">
                      {fileBadge}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#0A0B0D]/85 backdrop-blur-md border border-white/[0.12] text-[#F3F0E8]">
                      {isYoutube ? "16:9" : "9:16"}
                    </span>
                  </div>

                  {/* Bottom Status Pill */}
                  <div className="absolute bottom-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0A0B0D]/85 backdrop-blur-md border border-white/[0.1] text-[10px] text-[#F3F0E8]">
                      <MicroLedDot
                        status={
                          ep.status === "completed"
                            ? "active"
                            : ep.status === "failed"
                              ? "error"
                              : "warning"
                        }
                        size="xs"
                      />
                      <span>
                        {ep.status === "completed"
                          ? "مكتمل"
                          : ep.status === "rendering"
                            ? "جاري الرندر"
                            : ep.status === "drafting"
                              ? "قيد التحضير"
                              : ep.status === "failed"
                                ? "متوقف"
                                : ep.status}
                      </span>
                    </span>

                    {contactSheet ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0B0D]/85 border border-white/[0.1] text-[10px] text-[#8E939C]">
                        <Grid3X3 className="w-3 h-3 text-[#C9A86A]" />
                        <span>3×3</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Card Body */}
                <div className="space-y-2">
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

                  <h2 className="text-sm sm:text-base font-bold text-[#F3F0E8] line-clamp-2 leading-snug group-hover:text-[#C9A86A] transition-colors">
                    {ep.title || ep.user_prompt || ep.slug}
                  </h2>

                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px] text-[#8E939C]">
                    <span className="athar-mono">
                      {new Date(ep.created_at).toLocaleDateString("en-GB")}
                    </span>

                    <div className="flex items-center gap-2.5">
                      {downloadHref ? (
                        <a
                          href={downloadHref}
                          download
                          onClick={(e) => e.stopPropagation()}
                          title="تحميل MP4"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#C9A86A]/12 border border-[#C9A86A]/35 text-[#C9A86A] hover:bg-[#C9A86A]/20 transition-colors"
                        >
                          <Download className="w-3 h-3" />
                          <span className="athar-mono text-[10px]">MP4</span>
                        </a>
                      ) : null}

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
                        <span>معاينة الملف</span>
                      )}
                    </div>
                  </div>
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
