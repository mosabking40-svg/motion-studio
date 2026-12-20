import React, { useMemo, useState } from "react";
import {
  Archive,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  FolderOpen,
  Infinity as InfinityIcon,
  MonitorPlay,
  PlusCircle,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
} from "lucide-react";
import { formatDurationAr } from "../lib/arabic";
import {
  formatDossierBadge,
  getPerformanceBadge,
  groupEpisodesByBookFolder,
  needsPatternInterruptNudge,
  resolveFileNumber,
  resolveJuryDecision,
  resolveProductionMode,
} from "../lib/factory";
import type { Episode, EpisodeStatus, Platform } from "../types";

const STATUS_BADGE: Record<EpisodeStatus, { label: string; cls: string }> = {
  drafting: {
    label: "جاري الكتابة",
    cls: "bg-amber-950/70 text-amber-300 border-amber-500/40",
  },
  script_ready: {
    label: "جاهز للمراجعة",
    cls: "bg-[#C99A2E]/20 text-[#C99A2E] border-[#C99A2E]/50",
  },
  awaiting_approval: {
    label: "بانتظار القرار",
    cls: "bg-[#D4A44C]/20 text-[#D4A44C] border-[#D4A44C]/55",
  },
  rendering: {
    label: "جاري الرندر",
    cls: "bg-sky-950/70 text-sky-300 border-sky-500/40",
  },
  completed: {
    label: "مكتمل",
    cls: "bg-emerald-950/70 text-emerald-300 border-emerald-500/40",
  },
  cancelled: {
    label: "ملغي",
    cls: "bg-zinc-900/70 text-zinc-400 border-zinc-600/50",
  },
  failed: {
    label: "فشل",
    cls: "bg-[#B91C1C]/25 text-red-300 border-[#B91C1C]/60",
  },
};

const FOLDERS_PER_PAGE = 6;

interface FactoryLibraryViewProps {
  episodes: Episode[];
  onSelectEpisode: (episode: Episode) => void;
  onDeleteEpisode: (id: string, e: React.MouseEvent) => void;
  onCreateNew: () => void;
  onCreateLoopShock?: () => void;
}

export const FactoryLibraryView: React.FC<FactoryLibraryViewProps> = ({
  episodes,
  onSelectEpisode,
  onDeleteEpisode,
  onCreateNew,
  onCreateLoopShock,
}) => {
  const [platformFilter, setPlatformFilter] = useState<"all" | Platform>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [archiveMode, setArchiveMode] = useState<"all" | "completed" | "active">("all");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);

  const filteredEpisodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return episodes.filter((ep) => {
      if (platformFilter !== "all" && ep.platform !== platformFilter) return false;
      if (archiveMode === "completed" && ep.status !== "completed") return false;
      if (archiveMode === "active" && ep.status === "completed") return false;
      if (!q) return true;
      const haystack = [
        ep.title,
        ep.user_prompt,
        ep.slug,
        ep.book_slug,
        ep.script_json?.book_title_ar,
        ep.script_json?.book_title_en,
        ep.file_number ? `#${ep.file_number}` : "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [episodes, platformFilter, archiveMode, searchQuery]);

  const folders = useMemo(
    () => groupEpisodesByBookFolder(filteredEpisodes),
    [filteredEpisodes],
  );

  const totalPages = Math.max(1, Math.ceil(folders.length / FOLDERS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const visibleFolders = useMemo(() => {
    const start = (safePage - 1) * FOLDERS_PER_PAGE;
    return folders.slice(start, start + FOLDERS_PER_PAGE);
  }, [folders, safePage]);

  const nudge = useMemo(() => needsPatternInterruptNudge(episodes), [episodes]);

  const toggleFolder = (bookSlug: string) => {
    setExpandedFolders((prev) => ({ ...prev, [bookSlug]: !prev[bookSlug] }));
  };

  return (
    <div className="space-y-6">
      {nudge.show && onCreateLoopShock ? (
        <div className="bg-gradient-to-l from-[#B91C1C]/25 via-[#141311] to-[#C99A2E]/20 border border-[#C99A2E]/60 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="space-y-1">
            <div className="text-sm sm:text-base font-extrabold text-[#F3EFE6] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C99A2E]" />
              <span>حان وقت كسر النمط: ولّد فيديو «صدمة 15 ثانية» لرفع الوصول</span>
            </div>
            <p className="text-xs text-[#F3EFE6]/75">
              نشرت آخر {nudge.streakCount} مقاطع بالنمط القياسي — خوارزميات الشورتس تكافئ كسر النمط بحلقة لانهائية خاطفة الآن.
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateLoopShock}
            className="h-10 px-4 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
          >
            <InfinityIcon className="w-4 h-4" />
            <span>أنشئ صدمة 15 ثانية الآن</span>
          </button>
        </div>
      ) : null}

      {/* Archive Header + Search + Platform & Archive Toggles */}
      <div className="bg-[#141311] border border-[#C99A2E]/30 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6] flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-[#C99A2E]" />
              <span>المجلدات والأرشيف ({episodes.length} حلقة • {folders.length} مجلد)</span>
            </h2>
            <p className="text-xs text-[#A3A3A3]">
              جميع الحلقات مطوية داخل مجلدات الكتب والحملات؛ اضغط على أي مجلد لفتحه واستعراض تفاصيله.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {[
              { id: "all" as const, label: "الكل" },
              { id: "completed" as const, label: "المؤرشفة المكتملة" },
              { id: "active" as const, label: "المسودات والجارية" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setArchiveMode(tab.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1 cursor-pointer ${
                  archiveMode === tab.id
                    ? "bg-[#C99A2E]/20 text-[#C99A2E] border-[#C99A2E]"
                    : "bg-[#0A0A0A] text-[#A3A3A3] border-white/10"
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#A3A3A3] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="ابحث باسم الكتاب، العنوان، رقم الملف #..."
              className="w-full h-10 pr-9 pl-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-xs sm:text-sm text-[#F3EFE6] outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "all" as const, label: "كل المنصات" },
              { id: "tiktok" as const, label: "تيك توك / شورتس" },
              { id: "youtube" as const, label: "يوتيوب 16:9" },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setPlatformFilter(pill.id);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  platformFilter === pill.id
                    ? "bg-[#C99A2E] text-[#0A0A0A] border-[#C99A2E]"
                    : "bg-[#0A0A0A] text-[#A3A3A3] border-white/10 hover:border-[#C99A2E]/40"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {episodes.length === 0 ? (
        <div className="bg-[#141311] border border-white/10 rounded-2xl p-10 text-center space-y-4">
          <BookOpen className="w-10 h-10 text-[#C99A2E] mx-auto" />
          <h3 className="font-display text-xl font-bold text-[#F3EFE6]">لا توجد حلقات بعد</h3>
          <p className="text-sm text-[#A3A3A3]">
            استخدم الطيار الآلي من غرفة القيادة أو أنشئ أول حلقة مخصصة.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="h-11 px-5 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>الذهاب لغرفة القيادة</span>
          </button>
        </div>
      ) : folders.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#141311] border border-white/10 text-center text-sm text-[#A3A3A3]">
          لا توجد حلقات مطابقة للبحث أو الفلتر.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleFolders.map((folder) => {
            const isOpen = Boolean(expandedFolders[folder.bookSlug] || searchQuery.trim().length > 0);
            return (
              <section
                key={folder.bookSlug}
                className="bg-[#141311] border border-[#C99A2E]/25 rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleFolder(folder.bookSlug)}
                  className="w-full p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 text-right hover:bg-white/[0.02] cursor-pointer transition"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#C99A2E]/15 border border-[#C99A2E]/45 flex items-center justify-center text-[#C99A2E]">
                      <FolderOpen className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-display text-lg font-bold text-[#F3EFE6]">
                        {folder.folderTitle}
                      </h3>
                      <div dir="ltr" className="text-[11px] font-mono text-[#A3A3A3]">
                        episodes/{folder.bookSlug}/ • {folder.episodes.length} حلقة
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {folder.bestScore !== null ? (
                      <span className="px-3 py-1 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-xs font-bold text-emerald-300">
                        أعلى نتيجة: {folder.bestScore}/100
                      </span>
                    ) : null}
                    <span className="text-xs font-bold text-[#C99A2E] inline-flex items-center gap-1">
                      <span>{isOpen ? "طيّ المجلد" : "فتح"}</span>
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                    </span>
                  </div>
                </button>

                {isOpen ? (
                  <div className="p-4 sm:p-5 pt-2 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {folder.episodes.map((ep) => {
                      const st = STATUS_BADGE[ep.status] || STATUS_BADGE.drafting;
                      const perf = getPerformanceBadge(ep);
                      const dossierTag = formatDossierBadge(resolveFileNumber(ep));
                      const prodMode = resolveProductionMode(ep);
                      const jury = resolveJuryDecision(ep);
                      const isLoop = Boolean(
                        prodMode === "loop_shock_15s" || ep.seamless_loop || ep.script_json?.seamless_loop,
                      );
                      const thumb =
                        ep.cover_a_url ||
                        ep.script_json?.covers?.coverAUrl ||
                        ep.cover_url ||
                        ep.script_json?.customBookCoverUrl ||
                        null;

                      return (
                        <div
                          key={ep.id}
                          onClick={() => onSelectEpisode(ep)}
                          className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E] transition cursor-pointer flex flex-col justify-between gap-3 group"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {dossierTag ? (
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-[#B91C1C]/20 text-[#F3EFE6] border border-[#B91C1C]/50">
                                  {dossierTag}
                                </span>
                              ) : null}
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${st.cls}`}>
                                {st.label}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${perf.cls}`}>
                                {perf.label}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => onDeleteEpisode(ep.id, e)}
                              className="text-[#A3A3A3]/70 hover:text-[#B91C1C] p-1 cursor-pointer"
                              aria-label="حذف الحلقة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center gap-3">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt=""
                                className="w-14 h-14 rounded-lg object-cover border border-white/15 shrink-0"
                              />
                            ) : null}
                            <div className="min-w-0 space-y-1">
                              <div className="text-sm font-bold text-[#F3EFE6] group-hover:text-[#C99A2E] transition line-clamp-2">
                                {ep.title || ep.user_prompt}
                              </div>
                              {jury ? (
                                <div className="text-[11px] text-[#C99A2E] flex items-center gap-1">
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>اللجنة: ثقة {jury.confidence_score}% (غلاف {jury.winning_cover_variant})</span>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[#A3A3A3] pt-1 border-t border-white/5">
                            <span className="flex items-center gap-1">
                              {ep.platform === "youtube" ? (
                                <MonitorPlay className="w-3.5 h-3.5 text-[#C99A2E]" />
                              ) : (
                                <Smartphone className="w-3.5 h-3.5 text-[#C99A2E]" />
                              )}
                              <span>
                                {ep.platform === "youtube"
                                  ? "يوتيوب 16:9"
                                  : prodMode === "loop_shock_15s"
                                    ? "صدمة 15ث"
                                    : "تيك توك 9:16"}
                              </span>
                              {isLoop ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#C99A2E]/15 text-[#C99A2E] border border-[#C99A2E]/35">
                                  حلقة ∞
                                </span>
                              ) : null}
                            </span>
                            <span>
                              {formatDurationAr(ep.actual_duration_sec || ep.target_duration_sec)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}

          {totalPages > 1 ? (
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-9 px-3.5 rounded-xl bg-[#141311] border border-white/10 text-xs font-bold text-[#F3EFE6] disabled:opacity-40 cursor-pointer"
              >
                السابق
              </button>
              <span className="text-xs text-[#A3A3A3]">
                صفحة {safePage} من {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-9 px-3.5 rounded-xl bg-[#141311] border border-white/10 text-xs font-bold text-[#F3EFE6] disabled:opacity-40 cursor-pointer"
              >
                التالي
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
