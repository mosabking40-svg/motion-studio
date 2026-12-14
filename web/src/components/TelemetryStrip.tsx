import React from "react";
import {
  DotMatrixArchiveIcon,
  DotMatrixBrainIcon,
  DotMatrixCouncilIcon,
  DotMatrixCounter,
  DotMatrixQueueIcon,
  DotMatrixSparkline,
  MicroLedDot,
  type MicroLedStatus,
} from "./icons/DotMatrixIcons";
import type { CriticTierState, DashboardTelemetry } from "../types/atharStudio";

interface TelemetryStripProps {
  telemetry: DashboardTelemetry | null;
  loading: boolean;
}

function tierToLedStatus(state: CriticTierState | undefined): MicroLedStatus {
  if (state === "passed") return "active";
  if (state === "failed") return "error";
  if (state === "skipped") return "warning";
  return "idle";
}

function tierLabelAr(name: string, state: CriticTierState | undefined): string {
  const statusAr =
    state === "passed"
      ? "ناجح"
      : state === "failed"
        ? "رُفض/تعديل"
        : state === "skipped"
          ? "معطّل"
          : "بانتظار تقرير";
  return `${name}: ${statusAr}`;
}

export const TelemetryStrip: React.FC<TelemetryStripProps> = ({
  telemetry,
  loading,
}) => {
  if (loading && !telemetry) {
    return (
      <section
        aria-label="شريط قياس حالة المصنع"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="athar-hardware-card p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="athar-skeleton h-4 w-24" />
              <div className="athar-skeleton h-7 w-7 rounded-lg" />
            </div>
            <div className="athar-skeleton h-7 w-28" />
            <div className="athar-skeleton h-4 w-full" />
          </div>
        ))}
      </section>
    );
  }

  const brainStatus = telemetry?.editorial_brain?.status || "READY";
  const isThinking = brainStatus === "THINKING";
  const brainScores = telemetry?.editorial_brain?.recent_scores || [2, 3, 4, 3, 4, 5, 4];

  const passRate = telemetry?.critic_council?.first_pass_rate_pct;
  const totalReports = telemetry?.critic_council?.total_reports ?? 0;
  const triad = telemetry?.critic_council?.triad;

  const queueState = telemetry?.production_queue?.state || "IDLE";
  const isQueueLive = queueState === "LIVE";
  const activeCount = telemetry?.production_queue?.active_count ?? 0;

  const completedCount = telemetry?.archive?.completed_count ?? 0;
  const nextNum = telemetry?.archive?.next_episode_number_preview ?? 1;

  return (
    <section
      aria-label="شريط قياس حالة المصنع"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4"
    >
      {/* 01 — Editorial Brain */}
      <article className="athar-hardware-card athar-telemetry-card p-4 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="athar-mono text-[11px] font-semibold text-[#C9A86A]">
                01
              </span>
              <h2 className="text-xs font-semibold text-[#8E939C]">
                العقل التحريري
              </h2>
            </div>
            <div className="flex items-center gap-2 min-h-[28px]">
              <MicroLedDot
                status={isThinking ? "thinking" : "active"}
                size="sm"
              />
              <span
                dir="ltr"
                className={`athar-mono text-base font-semibold tracking-wider leading-none ${
                  isThinking ? "text-[#C9A86A]" : "text-[#F3F0E8]"
                }`}
              >
                {brainStatus}
              </span>
            </div>
          </div>
          <div className="athar-recessed-well p-2 shrink-0">
            <DotMatrixBrainIcon
              className="w-6 h-6"
              thinking={isThinking}
              active
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-white/[0.06]">
          <span className="text-[11px] text-[#8E939C] truncate">
            {isThinking ? "جاري صيد الأفكار..." : "المحكمة التحريرية جاهزة"}
          </span>
          <DotMatrixSparkline
            values={brainScores}
            tone={isThinking ? "signal" : "gold"}
          />
        </div>
      </article>

      {/* 02 — Critic Council */}
      <article className="athar-hardware-card athar-telemetry-card p-4 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="athar-mono text-[11px] font-semibold text-[#C9A86A]">
                02
              </span>
              <h2 className="text-xs font-semibold text-[#8E939C]">
                مجلس النقّاد
              </h2>
            </div>
            <div className="flex items-baseline gap-1.5 min-h-[28px]">
              <span className="athar-mono text-[22px] font-semibold text-[#F3F0E8] leading-none">
                {passRate !== null && passRate !== undefined ? `${passRate}%` : "--"}
              </span>
              <span className="text-[11px] text-[#8E939C]">أول تمريرة</span>
            </div>
          </div>
          <div className="athar-recessed-well p-2 shrink-0">
            <DotMatrixCouncilIcon className="w-6 h-6" active={totalReports > 0} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
          <span className="athar-mono text-[11px] text-[#8E939C]">
            {totalReports > 0 ? `${totalReports} تقرير` : "بانتظار تقارير"}
          </span>
          <div
            className="flex items-center gap-2"
            aria-label="حالة ثلاثي النقاد"
          >
            <MicroLedDot
              status={tierToLedStatus(triad?.script_critic)}
              size="sm"
              label="S"
            />
            <MicroLedDot
              status={tierToLedStatus(triad?.code_guard)}
              size="sm"
              label="C"
            />
            <MicroLedDot
              status={tierToLedStatus(triad?.visual_critic)}
              size="sm"
              label="V"
            />
          </div>
        </div>
        <span className="sr-only">
          {tierLabelAr("الناقد اللغوي", triad?.script_critic)} |{" "}
          {tierLabelAr("الحارس الهندسي", triad?.code_guard)} |{" "}
          {tierLabelAr("الناقد البصري", triad?.visual_critic)}
        </span>
      </article>

      {/* 03 — Production Queue */}
      <article className="athar-hardware-card athar-telemetry-card p-4 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="athar-mono text-[11px] font-semibold text-[#C9A86A]">
                03
              </span>
              <h2 className="text-xs font-semibold text-[#8E939C]">
                طابور الإنتاج
              </h2>
            </div>
            <div className="flex items-center gap-2 min-h-[28px]">
              <MicroLedDot
                status={isQueueLive ? "warning" : "idle"}
                size="sm"
              />
              <span
                dir="ltr"
                className={`athar-mono text-base font-semibold tracking-wider leading-none ${
                  isQueueLive ? "text-[#E04F33]" : "text-[#F3F0E8]"
                }`}
              >
                {queueState}
              </span>
            </div>
          </div>
          <div className="athar-recessed-well p-2 shrink-0">
            <DotMatrixQueueIcon className="w-6 h-6" active={isQueueLive} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
          <span className="text-[11px] text-[#8E939C] truncate">
            {isQueueLive ? "مهام نشطة في السحابة" : "لا توجد عمليات رندر حالياً"}
          </span>
          <span className="athar-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#F3F0E8]">
            {activeCount}
          </span>
        </div>
      </article>

      {/* 04 — Athar Archive */}
      <article className="athar-hardware-card athar-telemetry-card p-4 flex flex-col justify-between gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="athar-mono text-[11px] font-semibold text-[#C9A86A]">
                04
              </span>
              <h2 className="text-xs font-semibold text-[#8E939C]">
                أرشيف أثر
              </h2>
            </div>
            <div className="flex items-center min-h-[28px]">
              <DotMatrixCounter value={completedCount} digits={3} prefix="" />
            </div>
          </div>
          <div className="athar-recessed-well p-2 shrink-0">
            <DotMatrixArchiveIcon className="w-6 h-6" active={completedCount > 0} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
          <span className="text-[11px] text-[#8E939C]">الملف القادم</span>
          <span className="athar-mono text-xs font-semibold text-[#C9A86A]">
            #{String(nextNum).padStart(3, "0")}
          </span>
        </div>
      </article>
    </section>
  );
};
