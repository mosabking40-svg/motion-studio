import React, { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  CheckCircle2,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  buildArchiveCoverDownloadHref,
  buildArchiveDownloadHref,
  copyToClipboard,
  isYoutubeEpisode,
  resolveEpisodeBundle,
  resolveEpisodeDescription,
  resolveEpisodeFileNumber,
  resolveEpisodeQaScore,
  resolveEpisodeThumbnailUrl,
  resolveEpisodeTitle,
  resolveEpisodeVideoUrl,
  triggerAssetDownload,
} from "../../lib/archiveHelpers";
import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharEpisode,
  type AtharPillarTag,
  type CriticCouncilReportRow,
} from "../../types/atharStudio";
import { TiltedCard, TiltedCardLayer } from "./TiltedCard";

export interface EpisodeTiltedResultCardProps {
  episode: AtharEpisode;
  criticReport?: CriticCouncilReportRow | null;
  badgeText?: string;
}

export const EpisodeTiltedResultCard: React.FC<EpisodeTiltedResultCardProps> = ({
  episode,
  criticReport = null,
  badgeText = "أحدث حلقة مكتملة",
}) => {
  const [copiedKey, setCopiedKey] = useState<"title" | "desc" | "back-desc" | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [previewVideo, setPreviewVideo] = useState<{ title: string; url: string; portrait: boolean } | null>(null);

  const isYoutube = isYoutubeEpisode(episode);
  const aspectRatio: "9:16" | "16:9" = isYoutube ? "16:9" : "9:16";
  const fileNum = resolveEpisodeFileNumber(episode);
  const fileBadge = fileNum
    ? `ملف أثر #${String(fileNum).padStart(3, "0")}`
    : `#${episode.slug.slice(-6)}`;

  const resolvedTitle = resolveEpisodeTitle(episode);
  const resolvedDescription = resolveEpisodeDescription(episode);
  const videoUrl = resolveEpisodeVideoUrl(episode);
  const coverUrl = resolveEpisodeThumbnailUrl(episode, criticReport || episode.critic_report);
  const bundle = resolveEpisodeBundle(episode);
  const qaInfo = resolveEpisodeQaScore(episode);

  const videoDownloadHref =
    bundle.mainDownloadUrl ||
    (videoUrl ? buildArchiveDownloadHref(videoUrl, resolvedTitle || episode.slug, "mp4") : null);
  const coverDownloadHref = coverUrl
    ? buildArchiveCoverDownloadHref(coverUrl, resolvedTitle || episode.slug)
    : null;

  const blueprintKey =
    ((episode.blueprint_id || episode.script_json?.blueprint_id) as
      | keyof typeof BLUEPRINT_LABELS_AR
      | undefined) || (isYoutube ? "athar_youtube_ar" : "athar_tiktok_ar");
  const pillarKey = episode.script_json?.pillar_tag as AtharPillarTag | undefined;

  const handleCopy = async (key: "title" | "desc" | "back-desc", text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const formatShortLabel = isYoutube ? "يوتيوب 16:9" : "تيك توك 9:16";
  void HugeiconsIcon;

  return (
    <section
      aria-label={badgeText}
      data-archive-role="hero-featured"
      data-episode-id={episode.id}
      className="relative overflow-hidden athar-hardware-card athar-hardware-card-gold p-5 sm:p-7"
    >
      <div className="relative z-10 flex flex-col lg:flex-row items-center lg:items-stretch gap-6 sm:gap-8">
        {/* 3D Tilted Cover Card */}
        <div className="shrink-0 flex flex-col items-center gap-2.5">
          <TiltedCard
            imageSrc={coverUrl}
            altText={resolvedTitle}
            captionText={`${fileBadge} • ${formatShortLabel}`}
            aspectRatio={aspectRatio}
            rotateAmplitude={10}
            scaleOnHover={1.04}
            glare={0.45}
            glareColor="#C9A86A"
            shadow={0.6}
            onFlipChange={setFlipped}
            backContent={
              <div className="flex flex-col h-full justify-between gap-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#C9A86A]/25">
                  <span className="text-xs font-bold text-[#C9A86A]">{fileBadge}</span>
                  <span className="text-[11px] text-[#8E939C] inline-flex items-center gap-1">
                    <RotateCcw className="w-3 h-3" />
                    <span>اضغط للعودة</span>
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto athar-scrollbar text-xs leading-relaxed text-[#F3F0E8]/90 whitespace-pre-line">
                  {resolvedDescription || "لا يوجد وصف نشر محفوظ لهذه الحلقة."}
                </div>

                <button
                  type="button"
                  disabled={!resolvedDescription}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleCopy("back-desc", resolvedDescription);
                  }}
                  className="h-9 px-3 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedKey === "back-desc" ? "تم النسخ ✓" : "نسخ الوصف"}</span>
                </button>
              </div>
            }
          >
            <TiltedCardLayer depth={30}>
              <div className="p-3 flex items-start justify-between gap-2">
                <span className="athar-mono text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#0A0B0D]/88 backdrop-blur-md border border-[#C9A86A]/45 text-[#C9A86A]">
                  {fileBadge}
                </span>
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#0A0B0D]/88 backdrop-blur-md border border-white/[0.12] text-[#F3F0E8]">
                  {formatShortLabel}
                </span>
              </div>
            </TiltedCardLayer>
          </TiltedCard>

          <span className="text-[11px] text-[#8E939C]">
            {flipped ? "اضغط على البطاقة للعودة للغلاف" : "اضغط على البطاقة لقراءة الوصف الكامل"}
          </span>
        </div>

        {/* Clean Metadata + Strictly 4 Actions */}
        <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-5 text-start">
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#C9A86A]/18 border border-[#C9A86A]/50 text-[#F5E6C4] font-bold">
                  <Sparkles className="w-3 h-3 text-[#C9A86A]" />
                  <span>{badgeText}</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-md bg-[#C9A86A]/10 border border-[#C9A86A]/25 text-[#C9A86A]">
                  {BLUEPRINT_LABELS_AR[blueprintKey] || formatShortLabel}
                </span>
                {pillarKey && PILLAR_LABELS_AR[pillarKey] ? (
                  <span className="px-2.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-[#8E939C]">
                    {PILLAR_LABELS_AR[pillarKey]}
                  </span>
                ) : null}
                {qaInfo ? (
                  <span
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#34C77B]/12 border border-[#34C77B]/35 text-[#8CF0B7] athar-mono font-semibold"
                    title={qaInfo.verdict || "تقييم المخرج الفني (Gemini Vision 3x2)"}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    <span>QA {qaInfo.score.toFixed(1)}/10</span>
                  </span>
                ) : null}
                {bundle.mainSizeLabel ? (
                  <span className="athar-mono px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.1] text-[#F3F0E8]">
                    {bundle.mainSizeLabel}
                  </span>
                ) : null}
              </div>

              <span className="athar-mono text-[11px] text-[#8E939C]">
                {episode.created_at ? new Date(episode.created_at).toLocaleDateString("en-GB") : ""}
              </span>
            </div>

            <h2 className="text-lg sm:text-2xl font-bold text-[#F3F0E8] leading-snug">
              {resolvedTitle}
            </h2>

            <div className="athar-recessed-well p-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-[#C9A86A]">وصف النشر</div>
              <p className="text-xs sm:text-sm text-[#F3F0E8]/90 leading-relaxed line-clamp-4 whitespace-pre-line">
                {resolvedDescription || "لا يوجد وصف نشر محفوظ لهذه الحلقة."}
              </p>
            </div>
          </div>

          {/* Primary Bundle Actions */}
          <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-white/[0.07]">
            {videoDownloadHref ? (
              <button
                type="button"
                onClick={() =>
                  void triggerAssetDownload(videoDownloadHref, `${episode.slug || "athar"}.mp4`)
                }
                className="h-10 px-5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{isYoutube ? "تحميل حلقة 2K MP4" : "تحميل الفيديو"}</span>
              </button>
            ) : null}

            {bundle.mainPlayUrl ? (
              <button
                type="button"
                onClick={() =>
                  setPreviewVideo({
                    title: resolvedTitle,
                    url: bundle.mainPlayUrl!,
                    portrait: !isYoutube,
                  })
                }
                className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold text-[#F5E6C4] hover:border-[#C9A86A]/55 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 text-[#C9A86A]" />
                <span>معاينة</span>
              </button>
            ) : null}

            {coverDownloadHref ? (
              <button
                type="button"
                onClick={() =>
                  void triggerAssetDownload(coverDownloadHref, `${episode.slug || "athar"}-cover.png`)
                }
                className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold text-[#F5E6C4] hover:border-[#C9A86A]/55 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ImageIcon className="w-4 h-4 text-[#C9A86A]" />
                <span>تحميل صورة الغلاف</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void handleCopy("title", resolvedTitle)}
              className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedKey === "title" ? (
                <CheckCircle2 className="w-4 h-4 text-[#C9A86A]" />
              ) : (
                <Copy className="w-4 h-4 text-[#C9A86A]" />
              )}
              <span>{copiedKey === "title" ? "تم نسخ العنوان ✓" : "نسخ العنوان"}</span>
            </button>

            <button
              type="button"
              disabled={!resolvedDescription}
              onClick={() => void handleCopy("desc", resolvedDescription)}
              className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {copiedKey === "desc" ? (
                <CheckCircle2 className="w-4 h-4 text-[#C9A86A]" />
              ) : (
                <Copy className="w-4 h-4 text-[#C9A86A]" />
              )}
              <span>{copiedKey === "desc" ? "تم نسخ الوصف ✓" : "نسخ الوصف"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 1 -> 4 Complete Bundle Hub: 3 Test & Compare Covers (A/B/C) + 3 Auto 9:16 TikTok/Shorts Clips */}
      {bundle.covers.length > 1 || bundle.spinoffs.length > 0 ? (
        <div className="relative z-10 mt-6 pt-5 border-t border-white/[0.08] grid grid-cols-1 lg:grid-cols-2 gap-5">
          {bundle.covers.length > 0 ? (
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#C9A86A]">
                أغلفة Test &amp; Compare ({bundle.covers.length})
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {bundle.covers.map((c) => (
                  <div
                    key={c.variant}
                    className="rounded-xl overflow-hidden border border-white/[0.1] bg-[#0B0C0F] flex flex-col"
                  >
                    <img
                      src={c.url}
                      alt={`Cover ${c.variant}`}
                      loading="lazy"
                      className="w-full aspect-video object-cover"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void triggerAssetDownload(c.downloadHref, `${episode.slug}-cover-${c.variant}.png`)
                      }
                      className="h-8 text-[11px] font-semibold text-[#F5E6C4] hover:text-[#C9A86A] hover:bg-white/[0.03] inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3 text-[#C9A86A]" />
                      <span>غلاف {c.variant}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {bundle.spinoffs.length > 0 ? (
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#C9A86A]">
                مقاطع TikTok / Shorts التلقائية 9:16 ({bundle.spinoffs.length})
              </div>
              <div className="space-y-2">
                {bundle.spinoffs.map((sp) => (
                  <div
                    key={sp.id}
                    className="athar-recessed-well p-2.5 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Film className="w-4 h-4 text-[#E04F33] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F3F0E8] truncate">
                          {sp.title}
                        </div>
                        <div className="athar-mono text-[10px] text-[#8E939C]">
                          {sp.durationSec ? `${sp.durationSec}s • ` : ""}60fps{sp.sizeLabel ? ` • ${sp.sizeLabel}` : ""}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewVideo({ title: sp.title, url: sp.playUrl, portrait: true })
                        }
                        className="h-7 px-2.5 rounded-lg athar-btn-hardware text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3 text-[#C9A86A]" />
                        <span>تشغيل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void triggerAssetDownload(sp.downloadHref, `${sp.id}.mp4`)}
                        className="h-7 px-2.5 rounded-lg athar-btn-gold text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>تحميل</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Inline Streaming Video Preview Modal */}
      {previewVideo ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewVideo(null)}
        >
          <div
            className={`relative bg-[#121417] border border-[#C9A86A]/40 rounded-2xl p-4 space-y-3 w-full ${
              previewVideo.portrait ? "max-w-sm" : "max-w-4xl"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#F3F0E8] truncate">{previewVideo.title}</span>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="h-8 w-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4 text-[#8E939C]" />
              </button>
            </div>
            <video
              controls
              autoPlay
              playsInline
              src={previewVideo.url}
              className={`w-full rounded-xl bg-black ${previewVideo.portrait ? "aspect-[9/16] max-h-[75vh]" : "aspect-video"}`}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
};

export default EpisodeTiltedResultCard;
