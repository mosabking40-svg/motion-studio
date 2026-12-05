import React from "react";
import {
  Download,
  Edit3,
  Film,
  Image as ImageIcon,
  Loader2,
  PlayCircle,
  RotateCcw,
  Scissors,
  Sparkles,
} from "lucide-react";
import { buildProxyDownloadUrl, formatDurationAr } from "../lib/arabic";
import { resolveJuryDecision } from "../lib/factory";
import { JuryDecisionBadge } from "./JuryDecisionBadge";
import { PublishKitPanel } from "./PublishKitPanel";
import type { Episode, ThemeId } from "../types";

const THEME_LABELS: Record<ThemeId, string> = {
  power: "ملف القوة",
  mind: "ملف العقل",
  habits: "ملف العادات",
};

interface CompletedOutputCardProps {
  episode: Episode;
  busy: boolean;
  extractingShorts?: boolean;
  childShorts?: Episode[];
  onEditScript: () => void;
  onReRender: () => void;
  onExtractShorts?: () => void;
  onSelectEpisode?: (id: string) => void;
}

export const CompletedOutputCard: React.FC<CompletedOutputCardProps> = ({
  episode,
  busy,
  extractingShorts = false,
  childShorts = [],
  onEditScript,
  onReRender,
  onExtractShorts,
  onSelectEpisode,
}) => {
  const isYoutube = episode.platform === "youtube";
  const downloadLabel = episode.title?.trim() || episode.slug;
  const resolvedTheme = (episode.theme || episode.script_json?.theme || "power") as ThemeId;
  const themeLabel = THEME_LABELS[resolvedTheme] || THEME_LABELS.power;

  const coverAUrl =
    episode.cover_a_url ||
    episode.script_json?.covers?.coverAUrl ||
    episode.cover_url ||
    null;
  const coverBUrl =
    episode.cover_b_url ||
    episode.script_json?.covers?.coverBUrl ||
    null;

  const videoDownloadHref = episode.video_url
    ? buildProxyDownloadUrl(episode.video_url, downloadLabel, "mp4")
    : "#";
  const coverADownloadHref = coverAUrl
    ? buildProxyDownloadUrl(coverAUrl, `${downloadLabel}-غلاف-A`, "png")
    : "#";
  const coverBDownloadHref = coverBUrl
    ? buildProxyDownloadUrl(coverBUrl, `${downloadLabel}-غلاف-B`, "png")
    : "#";

  const hasScenes = Boolean(episode.script_json?.scenes?.length);
  const jury = resolveJuryDecision(episode);

  return (
    <div className="bg-[#141311] border border-[#C99A2E]/45 rounded-2xl p-4 sm:p-6 space-y-6 shadow-2xl">
      {jury ? <JuryDecisionBadge jury={jury} onManualOverride={onEditScript} /> : null}
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#C99A2E]/20 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
              مكتمل وجاهز للنشر ✓
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#0A0A0A] border border-[#C99A2E]/35 text-[#C99A2E]">
              {isYoutube ? "يوتيوب 16:9" : "تيك توك 9:16"}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#0A0A0A] border border-white/15 text-[#F3EFE6]/85">
              {themeLabel}
            </span>
            <span className="text-xs text-[#A3A3A3]">
              المدة الفعلية: {formatDurationAr(episode.actual_duration_sec || episode.target_duration_sec)}
            </span>
          </div>
          <h2 className="font-display text-2xl font-bold text-[#F3EFE6]">
            {episode.title || "حلقة أثر"}
          </h2>
          {episode.cover_headline ? (
            <p className="text-sm text-[#C99A2E] font-medium">
              عنوان الغلاف: {episode.cover_headline}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          {hasScenes ? (
            <button
              type="button"
              onClick={onEditScript}
              className="h-9 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs font-semibold text-[#F3EFE6] hover:border-[#C99A2E] flex items-center gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5 text-[#C99A2E]" />
              <span>تعديل السكربت</span>
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={onReRender}
            className="h-9 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs font-semibold text-[#F3EFE6] hover:border-[#C99A2E] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#C99A2E]" />
            <span>إعادة الرندر</span>
          </button>
        </div>
      </div>

      {/* One Book = Full Campaign: 1-Click Extract 3 Shorts from 16:9 YouTube Episode */}
      {isYoutube && hasScenes && onExtractShorts ? (
        <div className="p-4 rounded-xl bg-gradient-to-l from-[#B91C1C]/15 via-[#141311] to-[#C99A2E]/15 border border-[#C99A2E]/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-bold text-[#F3EFE6] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C99A2E]" />
              <span>حملة الكتاب الكاملة (One Book = Full Campaign)</span>
            </div>
            <p className="text-xs text-[#A3A3A3]">
              استخرج أقوى 3 زوايا من حلقة اليوتيوب كمسودات عمودية 9:16 مع غلاف الكتاب وعدّة النشر.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || extractingShorts}
            onClick={onExtractShorts}
            className="h-11 px-4 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0 hover:brightness-110 disabled:opacity-55 cursor-pointer shadow-lg"
          >
            {extractingShorts ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري استخراج 3 مقاطع قصيرة...</span>
              </>
            ) : (
              <>
                <Scissors className="w-4 h-4" />
                <span>استخراج 3 مقاطع قصيرة (تيك توك / شورتس)</span>
              </>
            )}
          </button>
        </div>
      ) : null}

      {/* Linked Extracted Shorts Strip */}
      {childShorts.length > 0 && onSelectEpisode ? (
        <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/25 space-y-2.5">
          <div className="text-xs font-bold text-[#C99A2E] flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5" />
            <span>المقاطع القصيرة المستخرجة من هذه الحلقة ({childShorts.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {childShorts.map((shortEp, i) => (
              <button
                key={shortEp.id}
                type="button"
                onClick={() => onSelectEpisode(shortEp.id)}
                className="p-2.5 rounded-lg bg-[#141311] border border-white/10 hover:border-[#C99A2E]/60 text-right transition space-y-1 cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C99A2E] font-bold">مقطع #{shortEp.script_json?.extractIndex || i + 1}</span>
                  <span className="text-[#A3A3A3]">
                    {shortEp.status === "completed"
                      ? "مكتمل ✓"
                      : shortEp.status === "rendering"
                        ? "جاري الرندر"
                        : shortEp.status === "drafting"
                          ? "جاري الكتابة"
                          : "جاهز للمراجعة"}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#F3EFE6] line-clamp-1">
                  {shortEp.title || shortEp.user_prompt}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* MP4 Video Player Preview */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#C99A2E]">
          <PlayCircle className="w-4 h-4" />
          <span>معاينة الفيديو (MP4)</span>
        </div>
        {episode.video_url ? (
          <div
            className={`w-full rounded-xl overflow-hidden bg-black border border-[#C99A2E]/35 shadow-xl mx-auto ${
              isYoutube ? "aspect-video" : "aspect-[9/16] max-w-[340px]"
            }`}
          >
            <video
              controls
              playsInline
              preload="metadata"
              poster={coverAUrl || undefined}
              src={episode.video_url}
              className="w-full h-full object-contain bg-black"
            />
          </div>
        ) : (
          <div className="p-8 rounded-xl bg-[#0A0A0A] border border-white/10 text-center text-sm text-[#A3A3A3]">
            رابط الفيديو غير متوفر
          </div>
        )}

        {episode.video_url ? (
          <a
            href={videoDownloadHref}
            className="w-full h-12 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition"
          >
            <Download className="w-4 h-4" />
            <span>تحميل الفيديو (MP4)</span>
          </a>
        ) : null}
      </div>

      {/* Side-by-Side Dual A/B Cover Previews & Downloads */}
      <div className="space-y-3 pt-2 border-t border-white/10">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#C99A2E]">
            <ImageIcon className="w-4 h-4" />
            <span>أغلفة الاختبار A / B (PNG)</span>
          </div>
          <span className="text-[11px] text-[#A3A3A3]">اختبار نفسي (A) مقابل غلاف الكتاب الحقيقي (B)</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* غلاف A */}
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-0.5 rounded-md bg-[#B91C1C]/20 border border-[#B91C1C]/50 text-xs font-bold text-[#F3EFE6]">
                غلاف A
              </span>
              <span className="text-[11px] text-[#A3A3A3]">أيقونة درامية + خطاف الخسارة</span>
            </div>

            {coverAUrl ? (
              <div
                className={`w-full rounded-xl overflow-hidden bg-black border border-[#C99A2E]/35 shadow-xl mx-auto ${
                  isYoutube ? "aspect-video" : "aspect-[9/16] max-w-[260px]"
                }`}
              >
                <img
                  src={coverAUrl}
                  alt={episode.cover_headline || episode.title || "غلاف A"}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="p-8 rounded-xl bg-[#141311] border border-white/10 text-center text-sm text-[#A3A3A3]">
                صورة غلاف A غير متوفرة
              </div>
            )}

            {coverAUrl ? (
              <a
                href={coverADownloadHref}
                className="w-full h-11 rounded-xl bg-[#141311] hover:bg-[#1e1c19] border border-[#C99A2E]/60 text-[#F3EFE6] font-bold text-sm flex items-center justify-center gap-2 transition"
              >
                <Download className="w-4 h-4 text-[#C99A2E]" />
                <span>تحميل غلاف A (PNG)</span>
              </a>
            ) : null}
          </div>

          {/* غلاف B */}
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-0.5 rounded-md bg-[#C99A2E]/20 border border-[#C99A2E]/50 text-xs font-bold text-[#C99A2E]">
                غلاف B
              </span>
              <span className="text-[11px] text-[#A3A3A3]">الكتاب الحقيقي + خطاف الفضول</span>
            </div>

            {coverBUrl ? (
              <div
                className={`w-full rounded-xl overflow-hidden bg-black border border-[#C99A2E]/35 shadow-xl mx-auto ${
                  isYoutube ? "aspect-video" : "aspect-[9/16] max-w-[260px]"
                }`}
              >
                <img
                  src={coverBUrl}
                  alt={episode.title || "غلاف B"}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="p-8 rounded-xl bg-[#141311] border border-white/10 text-center text-sm text-[#A3A3A3]">
                صورة غلاف B ستتوفر في الحلقات الجديدة
              </div>
            )}

            {coverBUrl ? (
              <a
                href={coverBDownloadHref}
                className="w-full h-11 rounded-xl bg-[#141311] hover:bg-[#1e1c19] border border-[#C99A2E]/60 text-[#F3EFE6] font-bold text-sm flex items-center justify-center gap-2 transition"
              >
                <Download className="w-4 h-4 text-[#C99A2E]" />
                <span>تحميل غلاف B (PNG)</span>
              </a>
            ) : null}
          </div>
        </div>
      </div>

      {/* Ready-to-Publish Kit (عدّة النشر الجاهزة) */}
      <PublishKitPanel episode={episode} />
    </div>
  );
};
