import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  PenLine,
  Rocket,
  Settings,
  Zap,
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
  autoProducing?: boolean;
  autoProduceStep?: string | null;
  unlocked: boolean;
  githubReady: boolean;
  proposalError: string | null;
  onOneClickAutoProduce: (options?: {
    optionalSeed?: string;
    whisperModel?: TrackBWhisperModel;
    dryRunOnly?: boolean;
  }) => Promise<boolean>;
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
  autoProducing = false,
  autoProduceStep = null,
  unlocked,
  githubReady,
  proposalError,
  onOneClickAutoProduce,
  onGenerateProposal: _onGenerateProposal,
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

  const anyBusy = autoProducing || launching || proposing;

  const handleOneClickClick = () => {
    if (!unlocked) {
      onRequestUnlockFocus();
      return;
    }
    void onOneClickAutoProduce({
      optionalSeed,
      whisperModel,
      dryRunOnly,
    });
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
      {/* Subtle Channel Constitution Pill Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8A8A93]">
        <button
          type="button"
          onClick={onOpenChannelSettings}
          className="inline-flex items-center gap-2 hover:text-[#F4F4F5] transition-colors cursor-pointer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              githubReady ? "bg-emerald-400/80" : "bg-[#8A8A93]/70"
            }`}
          />
          <span dir="ltr">{channel.name}</span>
          <span>•</span>
          <span>16:9 YouTube</span>
          <span>•</span>
          <span dir="ltr">{formatVoiceLabelAr(channelVoice)}</span>
          <span>•</span>
          <span>{formatDurationShortAr(channelDuration)}</span>
          {learnedRulesCount > 0 ? (
            <>
              <span>•</span>
              <span>{learnedRulesCount} قواعد نشطة</span>
            </>
          ) : null}
        </button>

        {!unlocked ? (
          <button
            type="button"
            onClick={onRequestUnlockFocus}
            className="text-[11px] text-[#8A8A93] hover:text-[#F4F4F5] underline cursor-pointer transition-colors"
          >
            فتح الجلسة برمز الحماية
          </button>
        ) : null}
      </div>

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

      {/* Track-A-Matching Quiet Luxury 1-Click Auto-Produce Hero */}
      <div className="space-y-4">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F4F5] leading-snug">
            أنتج الحلقة القادمة بضغطة واحدة
          </h1>
          <p className="text-sm text-[#8A8A93] leading-relaxed">
            تختار لجنة التحليل الموضوع والأغلفة الأنسب وفق دستور القناة وترسل حلقة اليوتيوب (16:9) مباشرةً للرندر السحابي.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={anyBusy}
            onClick={handleOneClickClick}
            className="h-11 px-6 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-50 text-[#09090B] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {autoProducing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                <span>{autoProduceStep || "جاري اختيار الفكرة والغلاف..."}</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4 stroke-[1.75]" />
                <span>أنتج الحلقة القادمة بضغطة واحدة</span>
              </>
            )}
          </button>

          {!autoProducing && autoProduceStep ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300/90">
              <CheckCircle2 className="w-4 h-4" />
              <span>{autoProduceStep}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Inline Step Progress Pills While Auto-Producing */}
      {autoProducing ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          <div className="px-3.5 py-2.5 rounded-lg bg-[#09090B]/70 border border-white/[0.1] text-xs flex items-center justify-between gap-2 text-[#F4F4F5]">
            <span>1. جاري اختيار الفكرة والغلاف...</span>
            {autoProduceStep?.includes("الإرسال") ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            )}
          </div>
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              autoProduceStep?.includes("الإرسال")
                ? "bg-[#09090B]/70 border-white/[0.14] text-[#F4F4F5]"
                : "bg-[#09090B]/40 border-white/[0.05] text-[#8A8A93]"
            }`}
          >
            <span>2. تم الإرسال للرندر السحابي</span>
            {autoProduceStep?.includes("جاري الإرسال") ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : autoProduceStep?.includes("تم الإرسال") ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Optional Saved Pending Proposal Quick Review (if an unlaunched draft already exists) */}
      {!loadingProposal && proposal ? (
        <details className="pt-3 border-t border-white/[0.06] text-xs group">
          <summary className="cursor-pointer select-none font-medium text-[#8A8A93] hover:text-[#F4F4F5] list-none flex items-center justify-between transition-colors">
            <span className="inline-flex items-center gap-2">
              <span>مقترح محفوظ سابقاً جاهز للإطلاق:</span>
              <span dir="ltr" className="text-[#F4F4F5]/90 truncate max-w-[320px]">
                {proposal.topic}
              </span>
            </span>
            {typeof critic?.overall_score === "number" ? (
              <span className="text-[11px] font-mono text-emerald-300/90">
                {critic.overall_score}/100
              </span>
            ) : null}
          </summary>

          <div className="mt-4 space-y-4">
            {proposal.hook_preview ? (
              <p dir="ltr" className="text-xs text-[#F4F4F5]/85 text-left leading-relaxed border-l-2 border-white/[0.14] pl-3">
                “{proposal.hook_preview}”
              </p>
            ) : null}
            {chapters.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {chapters.map((ch, idx) => (
                  <div
                    key={`${ch.chapter_index}-${idx}`}
                    dir="ltr"
                    className="rounded-lg bg-[#09090B]/60 border border-white/[0.05] p-3 text-left"
                  >
                    <span className="text-xs font-medium text-[#F4F4F5]">
                      {ch.chapter_index || idx + 1}. {ch.title}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => void handleApproveAndLaunch()}
              className="h-9 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] disabled:opacity-40 text-xs font-semibold text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>إطلاق المقترح المحفوظ الآن</span>
            </button>
          </div>
        </details>
      ) : null}

      {/* Quietly Collapsed Manual Entry & Advanced Settings */}
      <div className="pt-2 border-t border-white/[0.06] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <PenLine className="w-3.5 h-3.5" />
            <span>+ كتابة موضوع أو تلميح مخصص يدوياً</span>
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
          <div className="pt-4 border-t border-white/[0.06] space-y-4 text-right">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">
                تلميح اختياري لتوجيه الاختيار التلقائي
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  dir="auto"
                  value={optionalSeed}
                  onChange={(e) => setOptionalSeed(e.target.value)}
                  placeholder="مثال: سيكولوجية المماطلة أو كتاب محدد..."
                  className="flex-1 h-9 px-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] placeholder:text-[#8A8A93]/50 outline-none transition-colors"
                />
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={handleOneClickClick}
                  className="h-9 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.08] disabled:opacity-40 text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>إنتاج تلقائي بهذا التلميح</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleManualSubmit(e)}
              className="pt-3 border-t border-white/[0.06] space-y-3"
            >
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#F4F4F5]">
                  أو اكتب موضوع الحلقة بالإنجليزية مباشرةً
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
                  disabled={anyBusy || !manualTopicValid || !manualSlugValid}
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
          </div>
        ) : null}
      </div>
    </section>
  );
};
