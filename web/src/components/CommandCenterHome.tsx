import React, { useMemo, useState } from "react";
import {
  Infinity as InfinityIcon,
  Loader2,
  MonitorPlay,
  ShieldCheck,
  Smartphone,
  Zap,
} from "lucide-react";
import { formatDurationAr } from "../lib/arabic";
import {
  formatDossierBadge,
  needsPatternInterruptNudge,
  resolveFileNumber,
  resolveJuryDecision,
  resolveProductionMode,
} from "../lib/factory";
import { CreateEpisodeForm } from "./CreateEpisodeForm";
import type {
  ChannelPlaybook,
  Episode,
  Platform,
  ProductionMode,
  StudioSettings,
  ThemeSelection,
  ToneIntensity,
  WorkflowMode,
} from "../types";

interface CommandCenterHomeProps {
  episodes: Episode[];
  playbook: ChannelPlaybook | null;
  studioSettings: StudioSettings;
  githubReady: boolean;
  autopilotBusy: boolean;
  autopilotStageText: string | null;
  customSubmitting: boolean;
  onRunAutopilot: () => Promise<void>;
  onSubmitCustomEpisode: (payload: {
    platform: Platform;
    theme: ThemeSelection;
    targetDurationSec: number;
    userPrompt: string;
    mode: WorkflowMode;
    productionMode: ProductionMode;
    seamlessLoop: boolean;
    toneIntensity: ToneIntensity;
    cliffhangerEnabled: boolean;
    cliffhangerRefFile: number | null;
  }) => Promise<void>;
  onSelectEpisode: (ep: Episode) => void;
  onOpenArchive: () => void;
  onOpenSettings: () => void;
}

export const CommandCenterHome: React.FC<CommandCenterHomeProps> = ({
  episodes,
  playbook,
  studioSettings,
  githubReady,
  autopilotBusy,
  autopilotStageText,
  customSubmitting,
  onRunAutopilot,
  onSubmitCustomEpisode,
  onSelectEpisode,
  onOpenArchive,
  onOpenSettings,
}) => {
  const [customOpen, setCustomOpen] = useState(false);

  const activeJobs = useMemo(
    () => episodes.filter((e) => e.status === "drafting" || e.status === "rendering"),
    [episodes],
  );

  const latestRenders = useMemo(
    () => episodes.filter((e) => e.status === "completed").slice(0, 2),
    [episodes],
  );

  const nudge = useMemo(() => needsPatternInterruptNudge(episodes), [episodes]);
  const completedCount = useMemo(
    () => episodes.filter((e) => e.status === "completed").length,
    [episodes],
  );

  return (
    <div className="space-y-8">
      {/* 1. Primary 1-Click Full Autopilot Hero Card */}
      <section className="rounded-xl bg-[#111114] border border-white/[0.06] p-6 sm:p-10 space-y-6">
        <div className="flex items-center gap-2 text-xs text-[#8A8A93]">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              studioSettings.autopilot_auto_render ? "bg-emerald-400/80" : "bg-[#8A8A93]/70"
            }`}
          />
          <span>
            <span dir="ltr">{studioSettings.channel_handle}</span>
            {" • "}
            {studioSettings.autopilot_auto_render
              ? "الرندر الآلي جاهز"
              : "مراجعة يدوية قبل الرندر"}
          </span>
        </div>

        <div className="space-y-2.5 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F4F5] leading-snug">
            أنتج الحلقة القادمة بضغطة واحدة
          </h1>
          <p className="text-sm text-[#8A8A93] leading-relaxed">
            تختار لجنة المحللين الموضوع والغلاف الأنسب وفق دستور القناة وترسل الفيديو للرندر السحابي.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={autopilotBusy || customSubmitting}
            onClick={() => void onRunAutopilot()}
            className="h-11 px-6 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-50 text-[#09090B] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {autopilotBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                <span>{autopilotStageText || "جاري تشغيل الطيار الآلي..."}</span>
              </>
            ) : (
              <>
                <Zap className="w-4 h-4 stroke-[1.75]" />
                <span>أنتج الحلقة القادمة</span>
              </>
            )}
          </button>

          {!githubReady ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-11 px-4 rounded-lg bg-red-500/[0.08] border border-red-500/20 hover:border-red-500/35 text-xs font-medium text-red-200/90 cursor-pointer transition-colors"
            >
              أضف GITHUB_PAT من الإعدادات لتشغيل الرندر السحابي
            </button>
          ) : null}
        </div>
      </section>

      {/* 2. Active / In-Progress Render Status Card (only when a job is active) */}
      {activeJobs.length > 0 ? (
        <section className="bg-[#111114] border border-white/[0.06] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-[#F4F4F5]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8A8A93]" />
              <span>قيد التنفيذ الآن ({activeJobs.length})</span>
            </div>
            <span className="text-xs text-[#8A8A93]">يتحدّث تلقائياً كل 4 ثوانٍ</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeJobs.map((job) => {
              const jury = resolveJuryDecision(job);
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onSelectEpisode(job)}
                  className="p-4 rounded-lg bg-[#09090B]/60 border border-white/[0.06] hover:bg-[#16161A] hover:border-white/[0.12] text-right space-y-1.5 cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between text-xs text-[#8A8A93]">
                    <span className="font-medium text-[#F4F4F5]">
                      {job.status === "rendering" ? "جاري الرندر السحابي..." : "جاري الكتابة والتحليل..."}
                    </span>
                    <span>
                      {job.platform === "youtube" ? "يوتيوب 16:9" : "تيك توك 9:16"}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-[#F4F4F5] line-clamp-1 leading-relaxed">
                    {job.title || job.user_prompt}
                  </div>
                  {jury ? (
                    <div className="text-[11px] text-[#8A8A93] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>قرار لجنة المحللين جاهز (ثقة {jury.confidence_score}%)</span>
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 3. Clean Stats & Recent Episodes */}
      <section className="bg-[#111114] border border-white/[0.06] rounded-xl p-6 sm:p-7 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center divide-x divide-x-reverse divide-white/[0.06] text-xs">
            <div className="pl-4 sm:pl-5 py-0.5 flex items-center gap-2">
              <span className="text-[#8A8A93]">الحلقات المكتملة</span>
              <span className="font-semibold text-[#F4F4F5] tabular-nums">{completedCount}</span>
            </div>
            <div className="px-4 sm:px-5 py-0.5 flex items-center gap-2">
              <span className="text-[#8A8A93]">المحللة بالدستور</span>
              <span className="font-semibold text-[#F4F4F5] tabular-nums">
                {playbook?.diagnosed_count || 0}
              </span>
            </div>
            <div className="pr-4 sm:pr-5 py-0.5 flex items-center gap-1.5 text-[#8A8A93]">
              <InfinityIcon className="w-3.5 h-3.5 shrink-0" />
              <span className={nudge.show ? "text-[#F4F4F5] font-medium" : ""}>
                {nudge.show
                  ? `الدفعة القادمة: صدمة 15ث تلقائياً (بعد ${nudge.streakCount} مقاطع)`
                  : `تسلسل المقاطع القصيرة: ${nudge.streakCount}/4 قبل حلقة ∞`}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenArchive}
            className="text-xs font-medium text-[#8A8A93] hover:text-[#F4F4F5] transition-colors cursor-pointer shrink-0"
          >
            عرض الأرشيف ←
          </button>
        </div>

        {latestRenders.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-5 border-t border-white/[0.06]">
            {latestRenders.map((ep) => {
              const badge = formatDossierBadge(resolveFileNumber(ep));
              const jury = resolveJuryDecision(ep);
              const mode = resolveProductionMode(ep);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => onSelectEpisode(ep)}
                  className="p-4 rounded-lg bg-[#09090B]/60 border border-white/[0.06] hover:bg-[#16161A] hover:border-white/[0.12] text-right flex items-center justify-between gap-4 cursor-pointer transition-colors"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs text-[#8A8A93]">
                      {ep.platform === "youtube" ? (
                        <MonitorPlay className="w-3.5 h-3.5 text-[#8A8A93]" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5 text-[#8A8A93]" />
                      )}
                      <span>{mode === "loop_shock_15s" ? "صدمة 15ث" : ep.platform === "youtube" ? "يوتيوب" : "شورت"}</span>
                      {badge ? <span>• {badge}</span> : null}
                      {jury ? <span>• ثقة {jury.confidence_score}%</span> : null}
                    </div>
                    <div className="text-sm font-medium text-[#F4F4F5] line-clamp-1 leading-relaxed">
                      {ep.title || ep.user_prompt}
                    </div>
                  </div>
                  <span className="text-xs text-[#8A8A93] shrink-0">
                    {formatDurationAr(ep.actual_duration_sec || ep.target_duration_sec)} ←
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* 4. Quiet Collapsed Custom Topic Toggle */}
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setCustomOpen((v) => !v)}
          className="text-xs font-medium text-[#8A8A93] hover:text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <span>{customOpen ? "− إخفاء الموضوع المخصص" : "+ كتابة موضوع مخصص يدوياً"}</span>
        </button>

        {customOpen ? (
          <CreateEpisodeForm
            submitting={customSubmitting || autopilotBusy}
            githubReady={githubReady}
            priorEpisodes={episodes}
            onOpenSettings={onOpenSettings}
            onSubmit={onSubmitCustomEpisode}
          />
        ) : null}
      </div>
    </div>
  );
};
