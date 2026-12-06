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

  const accentColor = channel.color_palette?.primary || "#C99A2E";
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
    <section className="rounded-2xl bg-[#141311] border border-[#C99A2E]/30 p-5 sm:p-6 space-y-5 shadow-2xl">
      {/* Guided Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
            />
            <span className="text-xs font-bold text-[#C99A2E] inline-flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>مقترح الحلقة القادمة</span>
            </span>
            <span
              dir="ltr"
              className="px-2 py-0.5 rounded-full bg-[#0A0A0A] border border-white/15 text-[11px] font-semibold text-[#F3EFE6]"
            >
              {channel.name}
            </span>
            {learnedRulesCount > 0 ? (
              <button
                type="button"
                onClick={onOpenChannelSettings}
                className="px-2.5 py-0.5 rounded-full bg-emerald-950/50 border border-emerald-500/35 text-[11px] font-bold text-emerald-300 hover:border-emerald-400 cursor-pointer transition"
              >
                {learnedRulesCount} قواعد متعلّمة نشطة
              </button>
            ) : null}
          </div>
          <p className="text-xs text-[#A3A3A3]">
            الإعدادات الافتراضية:{" "}
            <button
              type="button"
              onClick={onOpenChannelSettings}
              className="text-[#F3EFE6] font-semibold hover:text-[#C99A2E] underline decoration-white/20 underline-offset-4 cursor-pointer"
            >
              <span dir="ltr">{formatVoiceLabelAr(channelVoice)}</span> •{" "}
              {formatDurationShortAr(channelDuration)}
            </button>
          </p>
        </div>

        {!githubReady ? (
          <span className="px-2.5 py-1 rounded-full bg-[#B91C1C]/20 border border-[#B91C1C] text-[11px] font-bold text-red-200">
            GITHUB_TOKEN غير مهيأ
          </span>
        ) : null}
      </div>

      {proposalError ? (
        <div className="p-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100">
          {proposalError}
        </div>
      ) : null}

      {/* Main Proposal Body */}
      {loadingProposal ? (
        <div className="py-10 flex items-center justify-center gap-2.5 text-sm text-[#A3A3A3]">
          <Loader2 className="w-5 h-5 animate-spin text-[#C99A2E]" />
          <span>جاري تحميل مقترحات القناة...</span>
        </div>
      ) : proposal ? (
        <div className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-4 sm:p-5 space-y-4">
          {/* Topic + Overall Score */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 flex-1 min-w-0">
              <span className="text-[11px] font-bold text-[#C99A2E]">العنوان المقترح</span>
              <h3
                dir="ltr"
                className="text-lg sm:text-xl font-bold text-[#F3EFE6] text-left leading-snug"
              >
                {proposal.topic}
              </h3>
            </div>

            {typeof critic?.overall_score === "number" ? (
              <span className="px-3 py-1 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-xs font-extrabold text-emerald-300 inline-flex items-center gap-1.5 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>تقييم النقاد: {critic.overall_score}/100</span>
              </span>
            ) : null}
          </div>

          {/* Hook Preview */}
          {proposal.hook_preview ? (
            <div className="rounded-xl bg-[#141311] border border-[#C99A2E]/25 p-3.5 space-y-1">
              <span className="block text-[11px] font-bold text-[#C99A2E]">
                معاينة الهوك (أول ثوانٍ)
              </span>
              <p
                dir="ltr"
                className="text-sm text-[#F3EFE6]/95 text-left leading-relaxed italic"
              >
                “{proposal.hook_preview}”
              </p>
            </div>
          ) : null}

          {/* Outline Chapters */}
          {chapters.length > 0 ? (
            <div className="space-y-2">
              <span className="block text-xs font-bold text-[#F3EFE6]">
                خطة الفصول ({chapters.length})
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {chapters.map((ch, idx) => (
                  <div
                    key={`${ch.chapter_index}-${idx}`}
                    dir="ltr"
                    className="rounded-xl bg-[#141311] border border-white/10 p-3 text-left space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#F3EFE6]">
                        <span className="text-[#C99A2E] font-mono mr-1.5">
                          {ch.chapter_index || idx + 1}.
                        </span>
                        {ch.title}
                      </span>
                      {ch.key_visual ? (
                        <span className="px-2 py-0.5 rounded bg-white/5 text-[10px] font-mono text-[#A3A3A3] shrink-0">
                          {ch.key_visual}
                        </span>
                      ) : null}
                    </div>
                    {ch.beat_summary ? (
                      <p className="text-[11px] text-[#A3A3A3] leading-relaxed">
                        {ch.beat_summary}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Critic Summary Badges (Human-readable only, NO raw JSON) */}
          {critic &&
          (critic.hook_retention_critic ||
            critic.pacing_clarity_critic ||
            critic.ctr_packaging_critic) ? (
            <div className="space-y-2 pt-1">
              <span className="block text-xs font-bold text-[#A3A3A3]">
                خلاصة النقاد الثلاثة
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {critic.hook_retention_critic ? (
                  <div className="rounded-xl bg-[#141311] border border-white/10 p-2.5 space-y-1">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-amber-950/60 border border-amber-500/35 text-[10px] font-bold text-amber-200">
                      ناقد الهوك والاحتفاظ
                    </span>
                    <p dir="ltr" className="text-[11px] text-[#F3EFE6]/85 text-left leading-snug">
                      {critic.hook_retention_critic}
                    </p>
                  </div>
                ) : null}
                {critic.pacing_clarity_critic ? (
                  <div className="rounded-xl bg-[#141311] border border-white/10 p-2.5 space-y-1">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-sky-950/60 border border-sky-500/35 text-[10px] font-bold text-sky-200">
                      ناقد الإيقاع والوضوح
                    </span>
                    <p dir="ltr" className="text-[11px] text-[#F3EFE6]/85 text-left leading-snug">
                      {critic.pacing_clarity_critic}
                    </p>
                  </div>
                ) : null}
                {critic.ctr_packaging_critic ? (
                  <div className="rounded-xl bg-[#141311] border border-white/10 p-2.5 space-y-1">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-950/60 border border-emerald-500/35 text-[10px] font-bold text-emerald-200">
                      ناقد العنوان والـ CTR
                    </span>
                    <p dir="ltr" className="text-[11px] text-[#F3EFE6]/85 text-left leading-snug">
                      {critic.ctr_packaging_critic}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Seed input for regeneration + 2 Primary Actions */}
          <div className="pt-3 border-t border-white/10 space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <button
                type="button"
                disabled={launching || proposing}
                onClick={() => void handleApproveAndLaunch()}
                className="flex-1 h-12 px-6 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#d9aa38] hover:brightness-110 disabled:opacity-50 text-[#0A0A0A] text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg cursor-pointer transition"
              >
                {launching ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري إطلاق الإنتاج...</span>
                  </>
                ) : (
                  <>
                    <Rocket className="w-4 h-4" />
                    <span>موافق — ابدأ الإنتاج 🚀</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={proposing || launching}
                onClick={handleProposalClick}
                className="h-12 px-5 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] disabled:opacity-50 text-xs font-extrabold text-[#F3EFE6] inline-flex items-center justify-center gap-2 cursor-pointer transition"
              >
                {proposing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#C99A2E]" />
                    <span>جاري اقتراح فكرة جديدة...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 text-[#C99A2E]" />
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
              placeholder="تلميح اختياري للفكرة القادمة عند التبديل (مثال: dopamine, procrastination...)"
              className="w-full h-9 px-3 rounded-lg bg-[#141311] border border-white/10 focus:border-[#C99A2E]/60 text-xs text-[#F3EFE6] placeholder:text-[#A3A3A3]/55 outline-none"
            />
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-xl font-bold text-[#F3EFE6]">
              جاهز لاقتراح الحلقة القادمة
            </h3>
            <p className="text-xs text-[#A3A3A3] leading-relaxed">
              سيقوم فريق النقاد الثلاثة باختيار موضوع حصري يناسب هوية القناة وقواعدها المتعلّمة وتجهيز الهوك وخطة الفصول بضغطة واحدة.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              dir="auto"
              value={optionalSeed}
              onChange={(e) => setOptionalSeed(e.target.value)}
              placeholder="تلميح أو محور اختياري (اتركه فارغاً للاقتراح التلقائي الذكي)..."
              className="flex-1 h-12 px-4 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] placeholder:text-[#A3A3A3]/50 outline-none"
            />
            <button
              type="button"
              disabled={proposing}
              onClick={handleProposalClick}
              className="h-12 px-6 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#d9aa38] hover:brightness-110 disabled:opacity-50 text-[#0A0A0A] text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-xl shrink-0 cursor-pointer transition"
            >
              {proposing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري المراجعة بالنقاد الثلاثة...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>اقترح فكرة جاهزة (بالنقاد الثلاثة)</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Secondary Toggle: Manual Topic Entry + Collapsed Advanced Settings */}
      <div className="pt-1 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="text-xs font-bold text-[#A3A3A3] hover:text-[#C99A2E] inline-flex items-center gap-1.5 cursor-pointer transition"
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
            className="text-[11px] font-semibold text-[#A3A3A3] hover:text-[#F3EFE6] inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Settings className="w-3 h-3" />
            <span>إعدادات متقدمة</span>
            {showAdvanced ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>

        {showAdvanced ? (
          <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="block font-bold text-[#F3EFE6]">
                نموذج المزامنة (<span dir="ltr">Whisper</span>)
              </label>
              <select
                dir="ltr"
                value={whisperModel}
                onChange={(e) => setWhisperModel(e.target.value as TrackBWhisperModel)}
                className="w-full h-9 px-2.5 rounded-lg bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-xs text-[#F3EFE6] outline-none"
              >
                <option value="small.en">small.en (أدق مزامنة)</option>
                <option value="base.en">base.en (أسرع)</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#141311] border border-white/10 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dryRunOnly}
                onChange={(e) => setDryRunOnly(e.target.checked)}
                className="w-4 h-4 accent-[#C99A2E] rounded cursor-pointer shrink-0"
              />
              <div>
                <span className="block font-bold text-[#F3EFE6]">
                  تشغيل تجريبي فقط (<span dir="ltr">dry_run_only</span>)
                </span>
                <span className="block text-[11px] text-[#A3A3A3]">
                  معاينة سريعة 640×360 بدون رندر 1080p كامل
                </span>
              </div>
            </label>
          </div>
        ) : null}

        {showManual ? (
          <form
            onSubmit={(e) => void handleManualSubmit(e)}
            className="rounded-xl bg-[#0A0A0A] border border-white/10 p-4 space-y-3"
          >
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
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
                className="w-full h-10 px-3 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
              />
            </div>

            {showAdvanced ? (
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#A3A3A3]">
                  معرّف الحلقة (<span dir="ltr">episode_slug</span>)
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
                  className={`w-full h-9 px-3 rounded-lg bg-[#141311] border font-mono text-xs text-[#F3EFE6] outline-none ${
                    manualSlug && !manualSlugValid
                      ? "border-[#B91C1C]"
                      : "border-white/15 focus:border-[#C99A2E]"
                  }`}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#A3A3A3]">
                ينتج الحلقة بصوت <span dir="ltr">{formatVoiceLabelAr(channelVoice)}</span> •{" "}
                {formatDurationShortAr(channelDuration)}
              </span>
              <button
                type="submit"
                disabled={launching || !manualTopicValid || !manualSlugValid}
                className="h-10 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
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
