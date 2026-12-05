import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Infinity as InfinityIcon,
  Loader2,
  MonitorPlay,
  PenTool,
  ShieldCheck,
  Smartphone,
  Sparkles,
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
    <div className="space-y-6">
      {/* 1. Primary 1-Click Full Autopilot Hero Card */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-bl from-[#191613] via-[#12100E] to-[#0B0A09] border border-[#C99A2E]/45 p-5 sm:p-8 shadow-2xl">
        <div
          className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full opacity-25 blur-3xl"
          style={{ background: "radial-gradient(circle, #B91C1C 0%, transparent 70%)" }}
        />

        <div className="relative space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0A0A0A] border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>غرفة القيادة • طيار أثر الذكي</span>
            </div>

            <div className="flex items-center gap-2 text-xs text-[#A3A3A3]">
              <span dir="ltr" className="px-2.5 py-1 rounded-lg bg-[#0A0A0A] border border-white/10 text-[#F3EFE6] font-mono">
                {studioSettings.channel_handle}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[#0A0A0A] border border-emerald-500/35 text-emerald-300 font-semibold">
                {studioSettings.autopilot_auto_render ? "رندر آلي مفعّل ✓" : "مراجعة يدوية قبل الرندر"}
              </span>
            </div>
          </div>

          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F3EFE6] leading-snug">
              أنتج الحلقة القادمة بضغطة واحدة — دون كتابة برومبت أو مفاضلة يدوية
            </h1>
            <p className="text-sm text-[#A3A3A3] leading-relaxed">
              يقرأ الطيار الآلي <span className="text-[#C99A2E] font-semibold">دستور القناة</span> وتاريخ الكتب غير المكررة، ثم تجتمع{" "}
              <span className="text-[#F3EFE6] font-semibold">لجنة المحللين</span> لاختيار أقوى خطاف وغلاف ويرسل الفيديو للرندر السحابي مباشرة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={autopilotBusy || customSubmitting}
              onClick={() => void onRunAutopilot()}
              className="h-14 px-7 rounded-2xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#d9aa38] hover:brightness-110 disabled:opacity-60 text-[#0A0A0A] font-extrabold text-base sm:text-lg flex items-center justify-center gap-2.5 shadow-xl cursor-pointer transition"
            >
              {autopilotBusy ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>{autopilotStageText || "جاري تشغيل الطيار الآلي..."}</span>
                </>
              ) : (
                <>
                  <Zap className="w-5 h-5" />
                  <span>⚡ أنتج الحلقة القادمة تلقائياً (طيار آلي)</span>
                </>
              )}
            </button>

            {!githubReady ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="h-12 px-4 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs font-bold text-red-200 cursor-pointer"
              >
                أضف GITHUB_PAT من الإعدادات لتشغيل الرندر السحابي
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* 2. Active / In-Progress Render Status Card (only when a job is active) */}
      {activeJobs.length > 0 ? (
        <section className="bg-[#141311] border border-sky-500/45 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-sky-300">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>قيد التنفيذ الآن ({activeJobs.length})</span>
            </div>
            <span className="text-xs text-[#A3A3A3]">يتحدّث تلقائياً كل 4 ثوانٍ</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeJobs.map((job) => {
              const jury = resolveJuryDecision(job);
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onSelectEpisode(job)}
                  className="p-3.5 rounded-xl bg-[#0A0A0A] border border-sky-500/30 hover:border-[#C99A2E] text-right space-y-1.5 cursor-pointer transition"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-sky-300 font-bold">
                      {job.status === "rendering" ? "جاري الرندر السحابي..." : "جاري الكتابة والتحليل..."}
                    </span>
                    <span className="text-[#A3A3A3]">
                      {job.platform === "youtube" ? "يوتيوب 16:9" : "تيك توك 9:16"}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-[#F3EFE6] line-clamp-1">
                    {job.title || job.user_prompt}
                  </div>
                  {jury ? (
                    <div className="text-[11px] text-[#C99A2E] flex items-center gap-1">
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

      {/* 3. Quick Compact Summary Bar (Streak + Latest 1-2 Renders) */}
      <section className="bg-[#141311] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-xl bg-[#0A0A0A] border border-white/10 font-bold text-[#F3EFE6]">
              الحلقات المكتملة: <span className="text-[#C99A2E]">{completedCount}</span>
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-[#0A0A0A] border border-white/10 font-bold text-[#F3EFE6]">
              الحلقات المحللة بالدستور: <span className="text-[#C99A2E]">{playbook?.diagnosed_count || 0}</span>
            </span>
            <span
              className={`px-3 py-1.5 rounded-xl bg-[#0A0A0A] border font-bold inline-flex items-center gap-1.5 ${
                nudge.show
                  ? "border-[#C99A2E] text-[#C99A2E]"
                  : "border-white/10 text-[#A3A3A3]"
              }`}
            >
              <InfinityIcon className="w-3.5 h-3.5" />
              <span>
                {nudge.show
                  ? `الدفعة القادمة: صدمة 15ث تلقائياً (بعد ${nudge.streakCount} مقاطع)`
                  : `تسلسل المقاطع القصيرة: ${nudge.streakCount}/4 قبل حلقة ∞`}
              </span>
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenArchive}
            className="h-9 px-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/35 text-xs font-bold text-[#C99A2E] hover:bg-[#C99A2E]/10 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>المجلدات والأرشيف ({episodes.length})</span>
          </button>
        </div>

        {latestRenders.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 border-t border-white/10">
            {latestRenders.map((ep) => {
              const badge = formatDossierBadge(resolveFileNumber(ep));
              const jury = resolveJuryDecision(ep);
              const mode = resolveProductionMode(ep);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => onSelectEpisode(ep)}
                  className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E]/60 text-right flex items-center justify-between gap-3 cursor-pointer transition"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#A3A3A3]">
                      {ep.platform === "youtube" ? (
                        <MonitorPlay className="w-3.5 h-3.5 text-[#C99A2E]" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5 text-[#C99A2E]" />
                      )}
                      <span>{mode === "loop_shock_15s" ? "صدمة 15ث" : ep.platform === "youtube" ? "يوتيوب" : "شورت"}</span>
                      {badge ? <span className="text-[#C99A2E] font-bold">• {badge}</span> : null}
                      {jury ? (
                        <span className="text-emerald-300 font-semibold">• ثقة {jury.confidence_score}%</span>
                      ) : null}
                    </div>
                    <div className="text-sm font-bold text-[#F3EFE6] line-clamp-1">
                      {ep.title || ep.user_prompt}
                    </div>
                  </div>
                  <span className="text-[11px] text-[#C99A2E] shrink-0 font-bold">
                    {formatDurationAr(ep.actual_duration_sec || ep.target_duration_sec)} ←
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* 4. Secondary Collapsed Custom Topic Drawer */}
      <section className="bg-[#141311] border border-white/10 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setCustomOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between text-right hover:bg-white/[0.02] cursor-pointer"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3EFE6]">
            <PenTool className="w-4 h-4 text-[#C99A2E]" />
            <span>موضوع مخصص (تحكم يدوي متقدم)</span>
          </div>
          {customOpen ? (
            <ChevronUp className="w-4 h-4 text-[#C99A2E]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#A3A3A3]" />
          )}
        </button>

        {customOpen ? (
          <div className="p-4 sm:p-5 border-t border-white/10">
            <CreateEpisodeForm
              submitting={customSubmitting || autopilotBusy}
              githubReady={githubReady}
              priorEpisodes={episodes}
              onOpenSettings={onOpenSettings}
              onSubmit={onSubmitCustomEpisode}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
};
