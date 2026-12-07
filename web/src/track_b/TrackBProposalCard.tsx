import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  PenLine,
  RefreshCw,
  Rocket,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  type TrackBChannelProfile,
  type TrackBProducePayload,
  type TrackBProposal,
  type TrackBVoiceEngine,
  type TrackBWhisperModel,
  formatDurationShortAr,
  formatVoiceLabelAr,
  getActiveLearnedRulesList,
  isValidTrackBSlug,
  slugifyTopicToEpisodeSlug,
} from "./api";

interface TrackBProposalCardProps {
  channel: TrackBChannelProfile;
  proposal: TrackBProposal | null;
  loadingProposal: boolean;
  proposing: boolean;
  launching: boolean;
  unlocked: boolean;
  githubReady: boolean;
  proposalError: string | null;
  onGenerateProposal: (optionalSeed: string) => void;
  onLaunchEpisode: (payload: TrackBProducePayload) => Promise<boolean>;
  onOpenChannelSettings: () => void;
  onRequestUnlockFocus: () => void;
}

export const TrackBProposalCard: React.FC<TrackBProposalCardProps> = ({
  channel,
  proposal,
  loadingProposal,
  proposing,
  launching,
  unlocked,
  githubReady,
  proposalError,
  onGenerateProposal,
  onLaunchEpisode,
  onOpenChannelSettings,
  onRequestUnlockFocus,
}) => {
  const [optionalSeed, setOptionalSeed] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [manualTopic, setManualTopic] = useState("");
  const [manualSlug, setManualSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [whisperModel, setWhisperModel] = useState<TrackBWhisperModel>("small.en");
  const [dryRunOnly, setDryRunOnly] = useState(false);

  // Sync manual form defaults when switching channels
  useEffect(() => {
    setOptionalSeed("");
    setManualTopic("");
    setManualSlug("");
    setSlugEdited(false);
    setShowManual(false);
    setShowAdvanced(false);
    setDryRunOnly(false);
  }, [channel.id]);

  const learnedRulesCount = getActiveLearnedRulesList(channel.learned_rules).length;
  const channelVoice = (channel.default_voice_engine || "kokoro") as TrackBVoiceEngine;
  const channelDuration = Number(channel.default_target_duration_sec || 600);

  const trimmedManualTopic = manualTopic.replace(/\s+/g, " ").trim();
  const manualTopicValid =
    trimmedManualTopic.length >= 5 &&
    trimmedManualTopic.length <= 240 &&
    !/[\x00-\x1f\x7f]/.test(trimmedManualTopic);
  const effectiveManualSlug =
    manualSlug.trim() || slugifyTopicToEpisodeSlug(trimmedManualTopic);
  const manualSlugValid = isValidTrackBSlug(effectiveManualSlug);

  const handleProposalClick = () => {
    if (!unlocked) {
      onRequestUnlockFocus();
      return;
    }
    onGenerateProposal(optionalSeed);
  };

  const handleApproveAndLaunch = async () => {
    if (!proposal) return;
    if (!unlocked) {
      onRequestUnlockFocus();
      return;
    }
    await onLaunchEpisode({
      channel_id: channel.id,
      channel_slug: channel.slug,
      proposal_id: proposal.id,
      topic: proposal.topic,
      episode_slug: proposal.episode_slug,
      voice_engine: channelVoice,
      target_duration_sec: channelDuration,
      whisper_model: whisperModel,
      dry_run_only: dryRunOnly,
    });
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlocked) {
      onRequestUnlockFocus();
      return;
    }
    if (!manualTopicValid || !manualSlugValid) return;
    const ok = await onLaunchEpisode({
      channel_id: channel.id,
      channel_slug: channel.slug,
      topic: trimmedManualTopic,
      episode_slug: effectiveManualSlug,
      voice_engine: channelVoice,
      target_duration_sec: channelDuration,
      whisper_model: whisperModel,
      dry_run_only: dryRunOnly,
    });
    if (ok) {
      setManualTopic("");
      setManualSlug("");
      setSlugEdited(false);
      setShowManual(false);
    }
  };

  const critic = proposal?.critic_summary;
  const chapters = Array.isArray(proposal?.outline_chapters)
    ? proposal.outline_chapters
    : [];

  return (
    <section className="rounded-xl bg-[#111114] border border-white/[0.06] p-6 sm:p-10 space-y-6">
      {proposalError ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90">
          {proposalError}
        </div>
      ) : null}

      {!githubReady ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90">
          ربط النشر على GitHub غير مكتمل حالياً.
        </div>
      ) : null}

      {loadingProposal ? (
        <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-[#8A8A93]">
          <Loader2 className="w-4 h-4 animate-spin text-[#F4F4F5]" />
          <span>جاري تحميل مقترحات القناة...</span>
        </div>
      ) : proposal ? (
        /* Active Proposal Preview (Flat Hairline Layout) */
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 flex-1 min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#8A8A93]">
                <span>مقترح جاهز</span>
                <span>•</span>
                <button
                  type="button"
                  onClick={onOpenChannelSettings}
                  className="hover:text-[#F4F4F5] transition-colors cursor-pointer"
                >
                  <span dir="ltr">{channel.name}</span>
                </button>
              </div>
              <h2
                dir="ltr"
                className="text-lg sm:text-xl font-semibold tracking-tight text-[#F4F4F5] text-left leading-snug"
              >
                {proposal.topic}
              </h2>
            </div>

            {typeof critic?.overall_score === "number" ? (
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/[0.08] border border-emerald-500/20 text-xs font-medium text-emerald-300/90 inline-flex items-center gap-1.5 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>التقييم {critic.overall_score}/100</span>
              </span>
            ) : null}
          </div>

          {/* Hook Preview */}
          {proposal.hook_preview ? (
            <div className="border-r-2 border-white/[0.14] pr-4 py-0.5 space-y-1">
              <span className="block text-[11px] font-medium text-[#8A8A93]">
                معاينة الافتتاحية
              </span>
              <p
                dir="ltr"
                className="text-sm text-[#F4F4F5]/90 text-left leading-relaxed"
              >
                “{proposal.hook_preview}”
              </p>
            </div>
          ) : null}

          {/* Outline Chapters */}
          {chapters.length > 0 ? (
            <div className="space-y-3 pt-4 border-t border-white/[0.06]">
              <span className="block text-xs font-medium text-[#8A8A93]">
                خطة الفصول ({chapters.length})
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {chapters.map((ch, idx) => (
                  <div
                    key={`${ch.chapter_index}-${idx}`}
                    dir="ltr"
                    className="rounded-lg bg-[#09090B]/60 border border-white/[0.05] p-3.5 text-left space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#F4F4F5]">
                        <span className="text-[#8A8A93] font-mono mr-1.5">
                          {ch.chapter_index || idx + 1}.
                        </span>
                        {ch.title}
                      </span>
                      {ch.key_visual ? (
                        <span className="text-[10px] font-mono text-[#8A8A93] shrink-0">
                          {ch.key_visual}
                        </span>
                      ) : null}
                    </div>
                    {ch.beat_summary ? (
                      <p className="text-[11px] text-[#8A8A93] leading-relaxed">
                        {ch.beat_summary}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Critic Summary (Flat Hairline Columns) */}
          {critic &&
          (critic.hook_retention_critic ||
            critic.pacing_clarity_critic ||
            critic.ctr_packaging_critic) ? (
            <div className="space-y-3 pt-4 border-t border-white/[0.06]">
              <span className="block text-xs font-medium text-[#8A8A93]">
                مراجعة الجودة
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {critic.hook_retention_critic ? (
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-[#8A8A93]">
                      الافتتاحية والاحتفاظ
                    </span>
                    <p dir="ltr" className="text-xs text-[#F4F4F5]/85 text-left leading-relaxed">
                      {critic.hook_retention_critic}
                    </p>
                  </div>
                ) : null}
                {critic.pacing_clarity_critic ? (
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-[#8A8A93]">
                      الإيقاع والوضوح
                    </span>
                    <p dir="ltr" className="text-xs text-[#F4F4F5]/85 text-left leading-relaxed">
                      {critic.pacing_clarity_critic}
                    </p>
                  </div>
                ) : null}
                {critic.ctr_packaging_critic ? (
                  <div className="space-y-1">
                    <span className="block text-[11px] font-medium text-[#8A8A93]">
                      العنوان والجاذبية
                    </span>
                    <p dir="ltr" className="text-xs text-[#F4F4F5]/85 text-left leading-relaxed">
                      {critic.ctr_packaging_critic}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Launch Actions + Regenerate Command Bar */}
          <div className="pt-5 border-t border-white/[0.06] space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <button
                type="button"
                disabled={launching || proposing}
                onClick={() => void handleApproveAndLaunch()}
                className="flex-1 h-11 px-6 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {launching ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري إطلاق الإنتاج...</span>
                  </>
                ) : (
                  <>
                    <Rocket className="w-4 h-4" />
                    <span>موافق — ابدأ الإنتاج</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={proposing || launching}
                onClick={handleProposalClick}
                className="h-11 px-4 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] disabled:opacity-40 text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {proposing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جاري التبديل...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-[#8A8A93]" />
                    <span>اقترح فكرة أخرى</span>
                  </>
                )}
              </button>
            </div>

            <input
              type="text"
              dir="auto"
              value={optionalSeed}
              onChange={(e) => setOptionalSeed(e.target.value)}
              placeholder="تلميح اختياري للفكرة القادمة عند التبديل..."
              className="w-full h-9 px-3.5 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] placeholder:text-[#8A8A93]/55 outline-none transition-colors"
            />
          </div>
        </div>
      ) : (
        /* Centered Serene Hero Command Bar */
        <div className="max-w-2xl mx-auto text-center space-y-6 py-2">
          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F4F4F5]">
              جاهز لإعداد الحلقة القادمة
            </h2>
            <p className="text-xs text-[#8A8A93]/80">
              <button
                type="button"
                onClick={onOpenChannelSettings}
                className="hover:text-[#F4F4F5] transition-colors cursor-pointer"
              >
                <span dir="ltr">{channel.name}</span>
                {" • "}
                <span dir="ltr">{formatVoiceLabelAr(channelVoice)}</span>
                {" • "}
                <span>{formatDurationShortAr(channelDuration)}</span>
                {learnedRulesCount > 0 ? (
                  <span>
                    {" • "}
                    {learnedRulesCount} قواعد نشطة
                  </span>
                ) : null}
              </button>
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-1.5 rounded-xl bg-[#09090B] border border-white/[0.06] focus-within:border-white/[0.16] transition-colors text-right">
            <input
              type="text"
              dir="auto"
              value={optionalSeed}
              onChange={(e) => setOptionalSeed(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !proposing) {
                  e.preventDefault();
                  handleProposalClick();
                }
              }}
              placeholder="تلميح أو محور اختياري (اتركه فارغاً للاقتراح التلقائي)..."
              className="flex-1 h-10 px-3.5 bg-transparent text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/55 outline-none"
            />
            <button
              type="button"
              disabled={proposing}
              onClick={handleProposalClick}
              className="h-10 px-5 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-50 text-[#09090B] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
            >
              {proposing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الاقتراح...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>اقترح الحلقة القادمة</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Quietly Collapsed Manual Entry & Advanced Settings */}
      <div className={proposal ? "pt-2 space-y-4" : "max-w-2xl mx-auto space-y-4"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <PenLine className="w-3.5 h-3.5" />
            <span>أو اكتب موضوعك يدوياً</span>
            {showManual ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>إعدادات متقدمة</span>
            {showAdvanced ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {showAdvanced ? (
          <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-right">
            <div className="space-y-1.5">
              <label className="block font-medium text-[#F4F4F5]">دقة مزامنة الصوت</label>
              <select
                dir="ltr"
                value={whisperModel}
                onChange={(e) => setWhisperModel(e.target.value as TrackBWhisperModel)}
                className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] outline-none transition-colors"
              >
                <option value="small.en">small.en (أدق مزامنة)</option>
                <option value="base.en">base.en (أسرع)</option>
              </select>
            </div>

            <label className="flex items-center gap-3 p-3 rounded-lg bg-[#09090B]/70 border border-white/[0.06] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dryRunOnly}
                onChange={(e) => setDryRunOnly(e.target.checked)}
                className="w-4 h-4 accent-[#F4F4F5] rounded cursor-pointer shrink-0"
              />
              <div>
                <span className="block font-medium text-[#F4F4F5]">معاينة سريعة فقط</span>
                <span className="block text-[11px] text-[#8A8A93]">
                  جودة 640×360 بدون تصدير 1080p كامل
                </span>
              </div>
            </label>
          </div>
        ) : null}

        {showManual ? (
          <form
            onSubmit={(e) => void handleManualSubmit(e)}
            className="pt-4 border-t border-white/[0.06] space-y-3 text-right"
          >
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">
                موضوع الحلقة بالإنجليزية
              </label>
              <input
                type="text"
                dir="ltr"
                value={manualTopic}
                onChange={(e) => {
                  const val = e.target.value;
                  setManualTopic(val);
                  if (!slugEdited) {
                    setManualSlug(slugifyTopicToEpisodeSlug(val));
                  }
                }}
                placeholder="e.g. Why Modern Stoicism Backfires Under Burnout"
                className="w-full h-10 px-3.5 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/45 outline-none transition-colors"
              />
            </div>

            {showAdvanced ? (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#8A8A93]">
                  المعرّف المختصر
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={manualSlug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setManualSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                  }}
                  placeholder="why-modern-stoicism-backfires"
                  className={`w-full h-9 px-3 rounded-lg bg-[#09090B] border font-mono text-xs text-[#F4F4F5] outline-none transition-colors ${
                    manualSlug && !manualSlugValid
                      ? "border-red-500/40"
                      : "border-white/[0.06] focus:border-white/20"
                  }`}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-[#8A8A93]">
                <span dir="ltr">{formatVoiceLabelAr(channelVoice)}</span>
                {" • "}
                {formatDurationShortAr(channelDuration)}
              </span>
              <button
                type="submit"
                disabled={launching || !manualTopicValid || !manualSlugValid}
                className="h-9 px-4 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {launching ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>جاري الإطلاق...</span>
                  </>
                ) : (
                  <>
                    <Rocket className="w-3.5 h-3.5" />
                    <span>بدء الإنتاج يدوياً</span>
                  </>
                )}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
};
