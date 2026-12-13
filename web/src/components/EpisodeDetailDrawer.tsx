import React, { useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Grid3X3,
  Layers,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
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

function buildInlinePlayUrl(rawUrl: string, slug: string): string {
  const clean = rawUrl.trim();
  if (/^https:\/\/github\.com\/mosabking40-svg\/motion-studio\/releases\/download\//i.test(clean)) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(slug)}&ext=mp4&inline=1`;
  }
  return clean;
}

function buildDownloadHref(rawUrl: string, slug: string): string {
  const clean = rawUrl.trim();
  if (
    /^https:\/\/github\.com\/mosabking40-svg\/motion-studio\/releases\/download\//i.test(clean) ||
    /\.supabase\.co\/storage\/v1\/object\/public\//i.test(clean)
  ) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(slug)}&ext=mp4`;
  }
  return clean;
}

export const EpisodeDetailDrawer: React.FC<EpisodeDetailDrawerProps> = ({
  episode,
  criticReport,
  onClose,
  onOpenAssemblyRoom,
  onOpenLegacyWorkspace,
}) => {
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!episode) return null;

  const isYoutube = episode.platform === "youtube";
  const fileNum = episode.file_number ?? episode.script_json?.file_number ?? null;
  const fileBadge = fileNum
    ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
    : episode.slug;

  const videoUrl = episode.video_url || "";
  const playUrl = videoUrl ? buildInlinePlayUrl(videoUrl, episode.slug) : null;
  const downloadHref = videoUrl ? buildDownloadHref(videoUrl, episode.slug) : null;
  const contactSheetUrl =
    episode.contact_sheet_url ||
    episode.script_json?.contact_sheet_url ||
    criticReport?.contact_sheet_url ||
    null;

  const scenes = Array.isArray(episode.script_json?.scenes)
    ? episode.script_json!.scenes
    : [];
  const repairs: CriticAppliedRepair[] = Array.isArray(criticReport?.applied_repairs)
    ? criticReport!.applied_repairs
    : [];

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
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="athar-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-[#C9A86A]/15 border border-[#C9A86A]/40 text-[#C9A86A]">
                  {fileBadge}
                </span>
                <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[#8E939C]">
                  {isYoutube ? "يوتيوب 16:9" : "تيك توك 9:16"}
                </span>
                <MicroLedDot
                  status={
                    episode.status === "completed"
                      ? "active"
                      : episode.status === "failed"
                        ? "error"
                        : "warning"
                  }
                  size="xs"
                  label={episode.status}
                />
              </div>
              <h2
                id="drawer-episode-title"
                className="text-lg sm:text-xl font-bold text-[#F3F0E8] leading-snug"
              >
                {episode.title || episode.user_prompt || episode.slug}
              </h2>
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
            <button
              type="button"
              onClick={() => onOpenAssemblyRoom(episode.id)}
              className="h-10 px-4 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Layers className="w-4 h-4" />
              <span>فتح في غرفة المونتاج</span>
            </button>

            {downloadHref ? (
              <a
                href={downloadHref}
                download
                className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-2"
              >
                <Download className="w-4 h-4 text-[#C9A86A]" />
                <span>تحميل الفيديو</span>
              </a>
            ) : null}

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

          {/* 1. Aspect-Aware Embedded Video Player */}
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
                      poster={episode.cover_url || episode.cover_a_url || undefined}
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
                        poster={episode.cover_url || episode.cover_a_url || undefined}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="athar-recessed-well p-6 text-center text-xs text-[#8E939C]">
                ملف الفيديو النهائي غير متوفر بعد لهذه الحلقة (الحالة: {episode.status}).
              </div>
            )}
          </div>

          {/* 2. Contact Sheet 3x3 Preview */}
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

          {/* 3. Critic Council Breakdown */}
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

          {/* 4. Arabic Script Scenes */}
          <div className="athar-hardware-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                <span>السكربت العربي ({scenes.length} مشاهد)</span>
              </span>
              {episode.video_url ? (
                <a
                  href={episode.video_url}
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
