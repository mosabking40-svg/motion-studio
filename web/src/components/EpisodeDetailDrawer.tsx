import React, { useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Grid3X3,
  Layers,
  MessageSquareQuote,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import {
  buildArchiveDownloadHref,
  buildArchiveInlinePlayUrl,
  copyToClipboard,
  isYoutubeEpisode,
  resolveEpisodeDescription,
  resolveEpisodeFileNumber,
  resolveEpisodeStatusLabel,
  resolveEpisodeThumbnailUrl,
  resolveEpisodeTitle,
  resolveEpisodeVideoUrl,
} from "../lib/archiveHelpers";
import { MicroLedDot } from "./icons/DotMatrixIcons";
import type {
  AtharEpisode,
  CriticAppliedRepair,
  CriticCouncilReportRow,
} from "../types/atharStudio";

interface EpisodeDetailDrawerProps {
  episode: AtharEpisode | null;
  criticReport: CriticCouncilReportRow | null;
  onClose: () => void;
  onOpenAssemblyRoom: (episodeId: string) => void;
  onOpenLegacyWorkspace?: (episode: AtharEpisode) => void;
}

export const EpisodeDetailDrawer: React.FC<EpisodeDetailDrawerProps> = ({
  episode,
  criticReport,
  onClose,
  onOpenAssemblyRoom,
  onOpenLegacyWorkspace,
}) => {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!episode) return null;

  const isYoutube = isYoutubeEpisode(episode);
  const fileNum = resolveEpisodeFileNumber(episode);
  const fileBadge = fileNum
    ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
    : episode.slug;

  const resolvedTitle = resolveEpisodeTitle(episode);
  const resolvedDescription = resolveEpisodeDescription(episode);
  const thumb = resolveEpisodeThumbnailUrl(episode, criticReport);
  const videoUrl = resolveEpisodeVideoUrl(episode);
  const playUrl = videoUrl
    ? buildArchiveInlinePlayUrl(videoUrl, resolvedTitle || episode.slug)
    : null;
  const downloadHref = videoUrl
    ? buildArchiveDownloadHref(videoUrl, resolvedTitle || episode.slug)
    : null;
  const contactSheetUrl =
    episode.contact_sheet_url ||
    episode.script_json?.contact_sheet_url ||
    criticReport?.contact_sheet_url ||
    null;

  const pinnedComment =
    episode.pinned_comment ||
    episode.publish_kit?.pinned_comment ||
    episode.script_json?.publish_kit?.pinned_comment ||
    episode.script_json?.postKit?.pinnedComment ||
    "";

  const statusInfo = resolveEpisodeStatusLabel(episode);

  const scenes = Array.isArray(episode.script_json?.scenes)
    ? episode.script_json.scenes
    : Array.isArray(episode.storyboard)
      ? episode.storyboard
      : [];
  const repairs: CriticAppliedRepair[] = Array.isArray(criticReport?.applied_repairs)
    ? criticReport.applied_repairs
    : [];

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex justify-end"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-episode-title"
      >
        <div
          className="flex-1 hidden sm:block"
          onClick={onClose}
          aria-hidden="true"
        />
        <aside className="w-full max-w-3xl h-full overflow-y-auto bg-[#0C0D10] border-s border-white/[0.1] p-5 sm:p-7 space-y-6 shadow-2xl">
          {/* Drawer Header */}
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="athar-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-[#C9A86A]/15 border border-[#C9A86A]/40 text-[#C9A86A]">
                  {fileBadge}
                </span>
                <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[#8E939C]">
                  {isYoutube ? "يوتيوب 16:9" : "تيك توك 9:16"}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[#F3F0E8]">
                  <MicroLedDot status={statusInfo.ledStatus} size="xs" />
                  <span>{statusInfo.label}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2
                  id="drawer-episode-title"
                  className="text-lg sm:text-xl font-bold text-[#F3F0E8] leading-snug"
                >
                  {resolvedTitle}
                </h2>
                <button
                  type="button"
                  onClick={() => void handleCopy("title", resolvedTitle)}
                  className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                    copiedKey === "title"
                      ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                      : "athar-btn-hardware text-[#C9A86A]"
                  }`}
                >
                  {copiedKey === "title" ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>تم النسخ ✓</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ العنوان</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] shrink-0 cursor-pointer"
              aria-label="إغلاق التفاصيل"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Action Bridge Bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            {downloadHref ? (
              <a
                href={downloadHref}
                download={`${episode.slug || "athar-episode"}.mp4`}
                className="h-10 px-5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-2"
              >
                <Download className="w-4 h-4" />
                <span>تحميل الفيديو</span>
              </a>
            ) : null}

            <button
              type="button"
              onClick={() => onOpenAssemblyRoom(episode.id)}
              className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-bold text-[#F3F0E8] inline-flex items-center gap-2 cursor-pointer"
            >
              <Layers className="w-4 h-4 text-[#C9A86A]" />
              <span>فتح في غرفة المونتاج</span>
            </button>

            {onOpenLegacyWorkspace ? (
              <button
                type="button"
                onClick={() => onOpenLegacyWorkspace(episode)}
                className="h-10 px-3.5 rounded-xl athar-btn-hardware text-xs font-medium text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>الوسائط والتحليلات المتقدمة</span>
              </button>
            ) : null}
          </div>

          {/* 1. Aspect-Aware Embedded Video Player & Cover */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#C9A86A]">
                المعاينة السينمائية ({isYoutube ? "16:9 Widescreen" : "9:16 Vertical"})
              </span>
              {episode.actual_duration_sec ? (
                <span className="athar-mono text-xs text-[#8E939C]">
                  {Math.round(episode.actual_duration_sec)}s
                </span>
              ) : null}
            </div>

            {playUrl ? (
              <div className="flex justify-center">
                {isYoutube ? (
                  <div className="w-full aspect-video rounded-2xl overflow-hidden bg-black border border-white/[0.1] shadow-2xl">
                    <video
                      src={playUrl}
                      controls
                      playsInline
                      preload="metadata"
                      poster={thumb || undefined}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="w-full max-w-[290px] aspect-[9/16] rounded-[28px] p-2 bg-[#16191E] border-2 border-white/[0.14] shadow-2xl">
                    <div className="w-full h-full rounded-[20px] overflow-hidden bg-black">
                      <video
                        src={playUrl}
                        controls
                        playsInline
                        preload="metadata"
                        poster={thumb || undefined}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : thumb ? (
              <div className="space-y-3">
                <div className="flex justify-center">
                  <img
                    src={thumb}
                    alt={resolvedTitle}
                    className={`rounded-2xl border border-white/[0.1] object-cover ${
                      isYoutube ? "w-full aspect-video" : "max-w-[280px] aspect-[9/16]"
                    }`}
                  />
                </div>
                <div className="athar-recessed-well p-3 text-center text-xs text-[#8E939C]">
                  ملف الفيديو النهائي غير متوفر بعد لهذه الحلقة (الحالة: {statusInfo.label}).
                </div>
              </div>
            ) : (
              <div className="athar-recessed-well p-6 text-center text-xs text-[#8E939C]">
                ملف الفيديو النهائي غير متوفر بعد لهذه الحلقة (الحالة: {statusInfo.label}).
              </div>
            )}
          </div>

          {/* 2. Full Copyable Publishing Description & Pinned Comment */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>الوصف الكامل للنشر (Description)</span>
              </span>
              <button
                type="button"
                disabled={!resolvedDescription}
                onClick={() => void handleCopy("description", resolvedDescription)}
                className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors ${
                  copiedKey === "description"
                    ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                    : "athar-btn-hardware text-[#C9A86A]"
                }`}
              >
                {copiedKey === "description" ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>تم النسخ ✓</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ الوصف</span>
                  </>
                )}
              </button>
            </div>

            <div className="athar-recessed-well p-4 text-xs sm:text-sm text-[#F3F0E8]/90 leading-relaxed whitespace-pre-line">
              {resolvedDescription || "لا يوجد وصف نشر محفوظ لهذه الحلقة بعد."}
            </div>

            {pinnedComment ? (
              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#8E939C] inline-flex items-center gap-1.5">
                    <MessageSquareQuote className="w-3.5 h-3.5 text-[#C9A86A]" />
                    <span>التعليق المثبت للنقاش</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy("pinned_comment", pinnedComment)}
                    className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      copiedKey === "pinned_comment"
                        ? "bg-[#C9A86A]/20 border-[#C9A86A]/60 text-[#C9A86A]"
                        : "athar-btn-hardware text-[#8E939C] hover:text-[#F3F0E8]"
                    }`}
                  >
                    {copiedKey === "pinned_comment" ? (
                      <>
                        <Check className="w-3 h-3 text-[#C9A86A]" />
                        <span>تم النسخ ✓</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-[#C9A86A]" />
                        <span>نسخ التعليق</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="athar-recessed-well p-3 text-xs text-[#F3F0E8]/85 leading-relaxed whitespace-pre-line">
                  {pinnedComment}
                </div>
              </div>
            ) : null}
          </div>

          {/* 3. Contact Sheet 3x3 Preview */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <Grid3X3 className="w-3.5 h-3.5" />
                <span>لوحة الفحص البصري (Contact Sheet 3x3)</span>
              </span>
              {contactSheetUrl ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="text-xs text-[#F3F0E8] hover:text-[#C9A86A] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>تكبير</span>
                </button>
              ) : null}
            </div>

            {contactSheetUrl ? (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className="block w-full rounded-xl overflow-hidden border border-white/[0.09] hover:border-[#C9A86A]/45 transition-colors cursor-pointer"
              >
                <img
                  src={contactSheetUrl}
                  alt={`Contact Sheet 3x3 — ${fileBadge}`}
                  className="w-full h-auto object-cover"
                />
              </button>
            ) : (
              <div className="athar-recessed-well p-4 text-xs text-[#8E939C]">
                لا تتوفر لوحة فحص بصري (Contact Sheet 3x3) لهذه الحلقة القديمة بعد.
              </div>
            )}
          </div>

          {/* 4. Critic Council Breakdown */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                <span>تقرير مجلس النقّاد الثلاثي</span>
              </span>
              {criticReport ? (
                <div className="flex items-center gap-2">
                  <span
                    className={`athar-mono text-[11px] px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                      criticReport.overall_passed
                        ? "bg-[#C9A86A]/15 border-[#C9A86A]/45 text-[#C9A86A]"
                        : "bg-[#C83E37]/15 border-[#E04F33]/50 text-[#FFE4DF]"
                    }`}
                  >
                    {criticReport.overall_passed ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    <span>{criticReport.overall_passed ? "PASSED" : "FAILED"}</span>
                  </span>
                  <span className="athar-mono text-[11px] text-[#8E939C]">
                    retries: {criticReport.retries_used}
                  </span>
                  {criticReport.vision_fallback_used ? (
                    <span className="athar-mono text-[10px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#8E939C]">
                      vision-fallback
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {criticReport ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    {
                      title: "1. الناقد اللغوي",
                      data: criticReport.script_critic_report,
                      detail:
                        criticReport.script_critic_report?.issues?.join(" • ") ||
                        (criticReport.script_critic_report?.word_count
                          ? `${criticReport.script_critic_report.word_count} كلمة`
                          : "مكتمل"),
                    },
                    {
                      title: "2. الحارس الهندسي $0",
                      data: criticReport.code_guard_report,
                      detail:
                        criticReport.code_guard_report?.violations_found?.join(" • ") ||
                        "صفر مخالفات هندسية",
                    },
                    {
                      title: "3. الناقد البصري",
                      data: criticReport.visual_critic_report,
                      detail:
                        criticReport.visual_critic_report?.defects?.join(" • ") ||
                        "تباين وإطار سليم",
                    },
                  ].map((tier) => {
                    const passed = tier.data?.passed;
                    const skipped = tier.data?.skipped;
                    return (
                      <div key={tier.title} className="athar-recessed-well p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#F3F0E8]">
                            {tier.title}
                          </span>
                          <MicroLedDot
                            status={
                              skipped
                                ? "warning"
                                : passed === true
                                  ? "active"
                                  : passed === false
                                    ? "error"
                                    : "idle"
                            }
                            size="xs"
                          />
                        </div>
                        <p className="text-[11px] text-[#8E939C] leading-relaxed">
                          {skipped ? "معطّل من غرفة المحرك" : tier.detail}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {repairs.length > 0 ? (
                  <div className="athar-recessed-well p-3.5 space-y-2">
                    <div className="text-[11px] font-semibold text-[#C9A86A]">
                      الإصلاحات التلقائية المطبّقة ({repairs.length})
                    </div>
                    <ul className="space-y-1 text-xs text-[#F3F0E8]/85">
                      {repairs.map((rep, idx) => (
                        <li key={idx} className="leading-relaxed">
                          • {rep.rule || rep.stage || "repair"}:{" "}
                          {rep.detail || JSON.stringify(rep)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="athar-recessed-well p-4 text-xs text-[#8E939C]">
                لا يوجد سجل تقرير مجلس نقّاد مرتبط بهذه الحلقة في `critic_council_reports`.
              </div>
            )}
          </div>

          {/* 5. Arabic Script Scenes */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>السكربت العربي ({scenes.length} مشاهد)</span>
              </span>
              {videoUrl ? (
                <a
                  href={videoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1"
                >
                  <span>الرابط الأصلي</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : null}
            </div>

            {scenes.length > 0 ? (
              <div className="space-y-2">
                {scenes.map((sc, idx) => (
                  <div key={sc.id || idx} className="athar-recessed-well p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="athar-mono text-[#C9A86A]">
                        {sc.id || `Scene${idx + 1}`}
                      </span>
                      <span className="athar-mono text-[#8E939C]">
                        {sc.template || sc.archetype || "scene"}
                      </span>
                    </div>
                    {sc.hookHeadline ? (
                      <div className="text-xs font-bold text-[#F3F0E8]">
                        {sc.hookHeadline}
                      </div>
                    ) : null}
                    <p className="text-xs sm:text-sm text-[#F3F0E8]/90 leading-relaxed">
                      {sc.displayText || sc.narration || sc.spokenText}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="athar-recessed-well p-4 text-xs text-[#8E939C]">
                {episode.user_prompt || "لا يوجد نص مشاهد محفوظ بعد."}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Contact Sheet Zoom Lightbox */}
      {lightboxOpen && contactSheetUrl ? (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="relative max-w-5xl w-full space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="athar-mono text-xs text-[#C9A86A]">
                CONTACT SHEET 3x3 — {fileBadge}
              </span>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="w-9 h-9 rounded-xl athar-btn-hardware inline-flex items-center justify-center text-[#F3F0E8] cursor-pointer"
                aria-label="إغلاق المكبّر"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={contactSheetUrl}
              alt={`Contact Sheet Zoom — ${fileBadge}`}
              className="w-full max-h-[84vh] object-contain rounded-2xl border border-white/[0.14]"
            />
          </div>
        </div>
      ) : null}
    </>
  );
};
