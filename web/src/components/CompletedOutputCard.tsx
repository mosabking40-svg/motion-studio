import React, { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Edit3,
  Image as ImageIcon,
  PlayCircle,
  RotateCcw,
} from "lucide-react";
import { buildStorageDownloadUrl, formatDurationAr } from "../lib/arabic";
import type { Episode } from "../types";

interface CompletedOutputCardProps {
  episode: Episode;
  busy: boolean;
  onEditScript: () => void;
  onReRender: () => void;
}

export const CompletedOutputCard: React.FC<CompletedOutputCardProps> = ({
  episode,
  busy,
  onEditScript,
  onReRender,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string | null | undefined) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback textarea copy for older mobile webviews
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  const isYoutube = episode.platform === "youtube";
  const videoDownloadHref = episode.video_url
    ? buildStorageDownloadUrl(episode.video_url, `${episode.slug}.mp4`)
    : "#";
  const coverDownloadHref = episode.cover_url
    ? buildStorageDownloadUrl(episode.cover_url, `${episode.slug}-cover.png`)
    : "#";

  return (
    <div className="bg-[#141311] border border-[#C99A2E]/45 rounded-2xl p-4 sm:p-6 space-y-6 shadow-2xl">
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
          {episode.script_json?.scenes?.length ? (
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

      {/* Media Previews: MP4 Player + PNG Cover */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className={isYoutube ? "lg:col-span-7 space-y-3" : "lg:col-span-6 space-y-3"}>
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
                poster={episode.cover_url || undefined}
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
              download={`${episode.slug}.mp4`}
              className="w-full h-12 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition"
            >
              <Download className="w-4 h-4" />
              <span>تحميل الفيديو (MP4)</span>
            </a>
          ) : null}
        </div>

        <div className={isYoutube ? "lg:col-span-5 space-y-3" : "lg:col-span-6 space-y-3"}>
          <div className="flex items-center gap-2 text-sm font-semibold text-[#C99A2E]">
            <ImageIcon className="w-4 h-4" />
            <span>غلاف الحلقة (PNG)</span>
          </div>
          {episode.cover_url ? (
            <div
              className={`w-full rounded-xl overflow-hidden bg-[#0A0A0A] border border-[#C99A2E]/35 shadow-xl mx-auto ${
                isYoutube ? "aspect-video" : "aspect-[9/16] max-w-[340px]"
              }`}
            >
              <img
                src={episode.cover_url}
                alt={episode.cover_headline || episode.title || "غلاف أثر"}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="p-8 rounded-xl bg-[#0A0A0A] border border-white/10 text-center text-sm text-[#A3A3A3]">
              صورة الغلاف غير متوفرة
            </div>
          )}

          {episode.cover_url ? (
            <a
              href={coverDownloadHref}
              download={`${episode.slug}-cover.png`}
              className="w-full h-12 rounded-xl bg-[#0A0A0A] hover:bg-[#1a1815] border border-[#C99A2E]/60 text-[#F3EFE6] font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4 text-[#C99A2E]" />
              <span>تحميل الغلاف (PNG)</span>
            </a>
          ) : null}
        </div>
      </div>

      {/* One-Tap Copy Publishing Kit */}
      <div className="space-y-3 pt-2 border-t border-white/10">
        <h3 className="font-bold text-base text-[#C99A2E]">أدوات النشر السريع</h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Copy Title */}
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs text-[#A3A3A3]">العنوان</div>
              <div className="text-sm font-semibold text-[#F3EFE6] line-clamp-3">
                {episode.title || "—"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy("title", episode.title)}
              className="w-full h-10 rounded-lg bg-[#141311] border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E] hover:bg-[#C99A2E]/10 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedKey === "title" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">تم النسخ ✓</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ العنوان</span>
                </>
              )}
            </button>
          </div>

          {/* Copy Caption + Hashtags */}
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs text-[#A3A3A3]">الوصف والهاشتاقات</div>
              <div className="text-sm text-[#F3EFE6]/90 line-clamp-4 whitespace-pre-line">
                {episode.caption || "—"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy("caption", episode.caption)}
              className="w-full h-10 rounded-lg bg-[#141311] border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E] hover:bg-[#C99A2E]/10 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedKey === "caption" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">تم النسخ ✓</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ الوصف والهاشتاقات</span>
                </>
              )}
            </button>
          </div>

          {/* Copy Pinned Comment */}
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs text-[#A3A3A3]">التعليق المثبت</div>
              <div className="text-sm text-[#F3EFE6]/90 line-clamp-4">
                {episode.pinned_comment || "—"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy("pinned", episode.pinned_comment)}
              className="w-full h-10 rounded-lg bg-[#141311] border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E] hover:bg-[#C99A2E]/10 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedKey === "pinned" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">تم النسخ ✓</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ التعليق المثبت</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
