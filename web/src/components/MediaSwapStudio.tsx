import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  fetchMediaCandidatesClient,
  uploadEpisodeAssetOrFallback,
} from "../lib/factory";
import { supabase } from "../lib/supabase";
import type { Episode, MediaCandidate, SceneSpec, ScriptJson } from "../types";

interface MediaSwapStudioProps {
  episode: Episode;
  busy: boolean;
  onSaveMediaSelections: (nextScript: ScriptJson) => Promise<void>;
  onApproveAndRender?: (nextScript: ScriptJson) => Promise<void>;
}

export const MediaSwapStudio: React.FC<MediaSwapStudioProps> = ({
  episode,
  busy,
  onSaveMediaSelections,
  onApproveAndRender,
}) => {
  const sj = episode.script_json;
  const [customBookCoverUrl, setCustomBookCoverUrl] = useState(
    sj?.customBookCoverUrl || episode.cover_b_url || "",
  );
  const [bookCandidates, setBookCandidates] = useState<MediaCandidate[]>(
    sj?.bookCoverCandidateUrls || [],
  );
  const [bookQuery, setBookQuery] = useState(
    sj?.book_title_ar || sj?.book_title_en || "",
  );
  const [loadingBook, setLoadingBook] = useState(false);

  const [scenes, setScenes] = useState<SceneSpec[]>(sj?.scenes || []);
  const [sceneQueries, setSceneQueries] = useState<Record<string, string>>({});
  const [loadingSceneId, setLoadingSceneId] = useState<string | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    setCustomBookCoverUrl(sj?.customBookCoverUrl || episode.cover_b_url || "");
    setBookCandidates(sj?.bookCoverCandidateUrls || []);
    setBookQuery(sj?.book_title_ar || sj?.book_title_en || "");
    const nextScenes = sj?.scenes || [];
    setScenes(nextScenes);
    const qMap: Record<string, string> = {};
    for (const sc of nextScenes) {
      qMap[sc.id] = sc.visual_search_query_en || sc.assets?.[0]?.prompt || "";
    }
    setSceneQueries(qMap);
  }, [episode.id, episode.cover_b_url, sj]);

  // Initial lightweight pre-fetch for empty scenes/book so user sees real visuals before rendering
  useEffect(() => {
    let cancelled = false;
    const initPreviews = async () => {
      const bookAr = sj?.book_title_ar || "";
      const bookEn = sj?.book_title_en || "";
      const authorEn = sj?.author_en || "";
      if (!customBookCoverUrl && (bookAr || bookEn) && bookCandidates.length === 0) {
        setLoadingBook(true);
        const cands = await fetchMediaCandidatesClient({
          mode: "book",
          query: bookAr || bookEn,
          bookTitleAr: bookAr,
          bookTitleEn: bookEn,
          authorEn,
        });
        if (!cancelled && cands.length > 0) {
          setBookCandidates(cands);
          setCustomBookCoverUrl((prev) => prev || cands[0].url);
        }
        if (!cancelled) setLoadingBook(false);
      }

      const usedUrls = new Set<string>();
      for (const sc of scenes) {
        if (sc.customMediaDataUrl) usedUrls.add(sc.customMediaDataUrl);
        if (sc.selectedMediaUrl) usedUrls.add(sc.selectedMediaUrl);
      }

      for (const sc of scenes) {
        if (cancelled) break;
        const arch = (sc.archetype || "").toLowerCase();
        const isYtOutro = episode.platform === "youtube" && arch.includes("signature-outro");
        if (arch.includes("book") || isYtOutro) continue;
        if (sc.customMediaDataUrl || sc.selectedMediaUrl || (sc.candidateMediaUrls && sc.candidateMediaUrls.length > 0)) {
          continue;
        }
        const q = sc.visual_search_query_en || sc.assets?.[0]?.prompt || "";
        if (!q) continue;

        const cands = await fetchMediaCandidatesClient({
          mode: "scene",
          query: q,
          platform: episode.platform,
          excludeUrls: Array.from(usedUrls),
        });
        if (cancelled) break;
        if (cands.length > 0) {
          usedUrls.add(cands[0].url);
          setScenes((prev) =>
            prev.map((item) =>
              item.id === sc.id
                ? {
                    ...item,
                    selectedMediaUrl: item.selectedMediaUrl || cands[0].url,
                    selectedMediaSource: item.selectedMediaSource || cands[0].source,
                    candidateMediaUrls: cands,
                  }
                : item,
            ),
          );
        }
      }
    };
    void initPreviews();
    return () => {
      cancelled = true;
    };
    // Run only when switching episodes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id]);

  const allSelectedUrls = () => {
    const out: string[] = [];
    for (const sc of scenes) {
      if (sc.selectedMediaUrl) out.push(sc.selectedMediaUrl);
    }
    if (customBookCoverUrl) out.push(customBookCoverUrl);
    return out;
  };

  const handleRefreshBookCover = async () => {
    setLoadingBook(true);
    try {
      const cands = await fetchMediaCandidatesClient({
        mode: "book",
        query: bookQuery || sj?.book_title_ar || sj?.book_title_en || "",
        bookTitleAr: sj?.book_title_ar,
        bookTitleEn: sj?.book_title_en,
        authorEn: sj?.author_en,
      });
      if (cands.length > 0) {
        setBookCandidates(cands);
        const curIdx = cands.findIndex((c) => c.url === customBookCoverUrl);
        const nextCand = cands[(curIdx + 1) % cands.length];
        setCustomBookCoverUrl(nextCand.url);
      }
    } finally {
      setLoadingBook(false);
    }
  };

  const handleCycleSceneCandidate = async (sc: SceneSpec, forceNewSearch = false) => {
    setLoadingSceneId(sc.id);
    try {
      const query = (sceneQueries[sc.id] || sc.visual_search_query_en || "").trim();
      let pool = sc.candidateMediaUrls || [];
      if (forceNewSearch || pool.length === 0) {
        pool = await fetchMediaCandidatesClient({
          mode: "scene",
          query,
          platform: episode.platform,
          excludeUrls: allSelectedUrls().filter((u) => u !== sc.selectedMediaUrl),
        });
      }
      if (pool.length > 0) {
        const curIdx = pool.findIndex((c) => c.url === sc.selectedMediaUrl);
        const next = pool[(curIdx + 1) % pool.length];
        setScenes((prev) =>
          prev.map((item) =>
            item.id === sc.id
              ? {
                  ...item,
                  visual_search_query_en: query || item.visual_search_query_en,
                  selectedMediaUrl: next.url,
                  customMediaDataUrl: undefined,
                  selectedMediaSource: next.source,
                  candidateMediaUrls: pool,
                }
              : item,
          ),
        );
      }
    } finally {
      setLoadingSceneId(null);
    }
  };

  const handleUploadCustomImage = async (
    target: "book" | string,
    file: File | undefined,
  ) => {
    if (!file) return;
    setUploadingKey(target);
    try {
      const uploadedUrl = await uploadEpisodeAssetOrFallback(
        supabase,
        episode,
        "media",
        target === "book" ? "custom-book-cover.jpg" : `${target.toLowerCase()}-custom.jpg`,
        file,
      );
      if (target === "book") {
        setCustomBookCoverUrl(uploadedUrl);
      } else {
        setScenes((prev) =>
          prev.map((item) =>
            item.id === target
              ? {
                  ...item,
                  selectedMediaUrl: uploadedUrl,
                  customMediaDataUrl: uploadedUrl.startsWith("data:") ? uploadedUrl : undefined,
                  selectedMediaSource: "رفع يدوي",
                }
              : item,
          ),
        );
      }
    } finally {
      setUploadingKey(null);
    }
  };

  const buildUpdatedScript = (): ScriptJson => ({
    ...(sj || { slug: episode.slug, scenes }),
    slug: episode.slug,
    customBookCoverUrl: customBookCoverUrl || undefined,
    bookCoverCandidateUrls: bookCandidates.slice(0, 6),
    scenes,
  });

  const handleSave = async () => {
    await onSaveMediaSelections(buildUpdatedScript());
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 2200);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="font-display text-lg sm:text-xl font-bold text-[#F3EFE6] flex items-center gap-2">
            <ImageIcon className="w-5 h-5 text-[#C99A2E]" />
            <span>معاينة وتبديل الصور قبل الرندر (Zero Blind Rendering)</span>
          </h3>
          <p className="text-xs text-[#A3A3A3]">
            راجع غلاف الكتاب وصور كل مشهد — يمكنك التبديل بنقرة واحدة أو رفع صورة من جهازك قبل الرندر النهائي.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/50 text-xs sm:text-sm font-bold text-[#C99A2E] hover:bg-[#C99A2E]/10 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {savedToast ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span className="text-emerald-300">تم الحفظ ✓</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>حفظ اختيارات الصور</span>
              </>
            )}
          </button>

          {onApproveAndRender && episode.status !== "rendering" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onApproveAndRender(buildUpdatedScript())}
              className="h-10 px-4 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>اعتماد الصور وبدء الرندر</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Real Book Cover Preview & Swap */}
      <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#C99A2E]">
            <BookOpen className="w-4 h-4" />
            <span>غلاف الكتاب الحقيقي (للمشهد التقديمي + غلاف B)</span>
          </div>
          {sj?.book_title_ar || sj?.book_title_en ? (
            <span className="text-xs text-[#F3EFE6]/80">
              {sj.book_title_ar} {sj.book_title_en ? `• ${sj.book_title_en}` : ""}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
          <div className="md:col-span-4 flex justify-center">
            <div className="w-44 h-64 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/40 overflow-hidden flex items-center justify-center shadow-2xl">
              {loadingBook ? (
                <Loader2 className="w-7 h-7 text-[#C99A2E] animate-spin" />
              ) : customBookCoverUrl ? (
                <img
                  src={customBookCoverUrl}
                  alt={sj?.book_title_ar || "غلاف الكتاب"}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="p-4 text-center text-xs text-[#A3A3A3] space-y-1">
                  <BookOpen className="w-7 h-7 text-[#C99A2E]/60 mx-auto" />
                  <div>سيُستخدم تصميم البطاقة المطبوع كبديل آمن</div>
                </div>
              )}
            </div>
          </div>

          <div className="md:col-span-8 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={bookQuery}
                onChange={(e) => setBookQuery(e.target.value)}
                placeholder="اسم الكتاب بالعربية أو الإنجليزية..."
                className="flex-1 h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-sm text-[#F3EFE6] focus:outline-none focus:border-[#C99A2E]"
              />
              <button
                type="button"
                disabled={loadingBook}
                onClick={() => void handleRefreshBookCover()}
                className="h-10 px-4 rounded-xl bg-[#C99A2E]/15 border border-[#C99A2E]/50 text-[#C99A2E] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingBook ? "animate-spin" : ""}`} />
                <span>تبديل غلاف الكتاب</span>
              </button>

              <label className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-white/20 hover:border-[#C99A2E] text-[#F3EFE6] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer">
                {uploadingKey === "book" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C99A2E]" />
                ) : (
                  <Upload className="w-3.5 h-3.5 text-[#C99A2E]" />
                )}
                <span>رفع غلاف مخصص</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUploadCustomImage("book", e.target.files?.[0])}
                />
              </label>
            </div>

            {bookCandidates.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {bookCandidates.slice(0, 6).map((cand, i) => (
                  <button
                    key={`${cand.url}-${i}`}
                    type="button"
                    onClick={() => setCustomBookCoverUrl(cand.url)}
                    className={`w-12 h-16 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer transition ${
                      customBookCoverUrl === cand.url
                        ? "border-[#C99A2E] scale-105"
                        : "border-white/15 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img src={cand.thumbUrl} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Per-Scene Cutouts & Contextual Photos */}
      <div className="space-y-3">
        <div className="text-sm font-bold text-[#C99A2E]">
          صور المشاهد ({scenes.length}) — مضمونة عدم التكرار
        </div>

        <div className="space-y-3.5">
          {scenes.map((sc, idx) => {
            const arch = (sc.archetype || "").toLowerCase();
            const isBook = arch.includes("book");
            const isOutro = episode.platform === "youtube" && arch.includes("signature-outro");
            const previewUrl = isBook
              ? customBookCoverUrl
              : sc.customMediaDataUrl || sc.selectedMediaUrl || "";
            const isLoading = loadingSceneId === sc.id;

            return (
              <div
                key={sc.id || idx}
                className="bg-[#141311] border border-white/10 hover:border-[#C99A2E]/35 rounded-2xl p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center transition"
              >
                {/* Right Column: Narration + English Query Control */}
                <div className="lg:col-span-8 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      dir="ltr"
                      className="px-2 py-0.5 rounded bg-[#C99A2E]/15 border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E]"
                    >
                      Scene {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span dir="ltr" className="text-xs font-mono text-[#A3A3A3]">
                      {sc.template || sc.archetype || "cutout_story"}
                    </span>
                    {sc.selectedMediaSource ? (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/35 text-emerald-300">
                        المصدر: {sc.selectedMediaSource}
                      </span>
                    ) : null}
                  </div>

                  <p className="text-sm text-[#F3EFE6] leading-relaxed">{sc.displayText}</p>

                  {!isBook && !isOutro ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <div className="flex-1 min-w-[200px] flex gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          value={sceneQueries[sc.id] ?? sc.visual_search_query_en ?? ""}
                          onChange={(e) =>
                            setSceneQueries((prev) => ({ ...prev, [sc.id]: e.target.value }))
                          }
                          placeholder="Concrete English visual query..."
                          className="flex-1 h-9 px-3 rounded-lg bg-[#0A0A0A] border border-white/15 text-xs text-[#C99A2E] text-left focus:outline-none focus:border-[#C99A2E]"
                        />
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => void handleCycleSceneCandidate(sc, true)}
                          className="h-9 px-3 rounded-lg bg-[#0A0A0A] border border-white/20 hover:border-[#C99A2E] text-xs text-[#F3EFE6] flex items-center gap-1 cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5 text-[#C99A2E]" />
                          <span>بحث</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => void handleCycleSceneCandidate(sc, false)}
                        className="h-9 px-3 rounded-lg bg-[#C99A2E]/15 border border-[#C99A2E]/45 text-xs font-bold text-[#C99A2E] flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                        <span>تبديل الصورة</span>
                      </button>

                      <label className="h-9 px-3 rounded-lg bg-[#0A0A0A] border border-white/20 hover:border-[#C99A2E] text-xs font-semibold text-[#F3EFE6] flex items-center gap-1.5 cursor-pointer">
                        {uploadingKey === sc.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C99A2E]" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 text-[#C99A2E]" />
                        )}
                        <span>رفع صورة</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadCustomImage(sc.id, e.target.files?.[0])}
                        />
                      </label>
                    </div>
                  ) : null}
                </div>

                {/* Left Column: Image Preview */}
                <div className="lg:col-span-4 flex flex-col items-center gap-2">
                  <div className="w-full h-40 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 overflow-hidden flex items-center justify-center relative">
                    {isLoading ? (
                      <Loader2 className="w-6 h-6 text-[#C99A2E] animate-spin" />
                    ) : isOutro ? (
                      <div className="text-xs text-[#A3A3A3] text-center px-3">
                        <Sparkles className="w-5 h-5 text-[#C99A2E] mx-auto mb-1" />
                        مشهد ختامي طباعي (بدون صورة خلفية)
                      </div>
                    ) : previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={sc.visual_search_query_en || sc.id}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-xs text-[#A3A3A3] text-center px-3">
                        سيجلب المحرك الصورة عند الرندر أو اضغط بحث الآن
                      </div>
                    )}
                  </div>

                  {sc.candidateMediaUrls && sc.candidateMediaUrls.length > 1 && !isBook && !isOutro ? (
                    <div className="flex gap-1.5 overflow-x-auto max-w-full">
                      {sc.candidateMediaUrls.slice(0, 5).map((cand, ci) => (
                        <button
                          key={`${cand.url}-${ci}`}
                          type="button"
                          onClick={() =>
                            setScenes((prev) =>
                              prev.map((item) =>
                                item.id === sc.id
                                  ? {
                                      ...item,
                                      selectedMediaUrl: cand.url,
                                      customMediaDataUrl: undefined,
                                      selectedMediaSource: cand.source,
                                    }
                                  : item,
                              ),
                            )
                          }
                          className={`w-10 h-10 rounded overflow-hidden border-2 shrink-0 cursor-pointer ${
                            previewUrl === cand.url
                              ? "border-[#C99A2E]"
                              : "border-white/10 opacity-65 hover:opacity-100"
                          }`}
                        >
                          <img src={cand.thumbUrl} alt="" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
