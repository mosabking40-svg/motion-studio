import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { formatDurationAr, stripAnsiEscapeCodes } from "../lib/arabic";
import type { Episode } from "../types";

interface ProgressTrackerProps {
  episode: Episode;
  actionsUrl: string;
  onRefresh: () => void;
  onRetryRender: () => void;
  onEditScript?: () => void;
}

export const ProgressTracker: React.FC<ProgressTrackerProps> = ({
  episode,
  actionsUrl,
  onRefresh,
  onRetryRender,
  onEditScript,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (episode.status !== "drafting" && episode.status !== "rendering") return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [episode.status]);

  const elapsedSec = Math.max(
    0,
    Math.floor((nowMs - new Date(episode.created_at).getTime()) / 1000),
  );

  if (episode.status === "failed") {
    return (
      <div className="bg-[#141311] border border-[#B91C1C]/70 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] flex items-center justify-center text-[#B91C1C]">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-lg text-[#F3EFE6]">تعذّر إكمال المعالجة السحابية</h3>
              <p className="text-xs text-[#A3A3A3]">{episode.title || episode.user_prompt}</p>
            </div>
          </div>
          <a
            href={actionsUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-[#C99A2E] hover:underline flex items-center gap-1 shrink-0"
          >
            <span>سجل Actions</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {episode.error_log ? (
          <pre
            dir="ltr"
            className="p-3.5 rounded-xl bg-[#0A0A0A] border border-[#B91C1C]/40 text-xs text-red-200/90 overflow-x-auto max-h-56 whitespace-pre-wrap leading-relaxed"
          >
            {stripAnsiEscapeCodes(episode.error_log)}
          </pre>
        ) : null}

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onRetryRender}
            className="h-11 px-4 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-bold text-sm flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>إعادة المحاولة الآن</span>
          </button>

          {episode.script_json?.scenes?.length && onEditScript ? (
            <button
              type="button"
              onClick={onEditScript}
              className="h-11 px-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/45 text-[#F3EFE6] font-semibold text-sm cursor-pointer"
            >
              تعديل السكربت وإعادة الرندر
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const isDrafting = episode.status === "drafting";
  const hasScript = Boolean(episode.script_json?.scenes?.length);

  const steps = isDrafting
    ? [
        { label: "إرسال الفكرة للمخرج الذكي (Gemini AI)", active: true, done: false },
        { label: "ضبط التطابق الصوتي 1:1 والوقف على السكون", active: false, done: false },
        { label: "حفظ السكربت للمراجعة", active: false, done: false },
      ]
    : [
        { label: "تحضير السكربت والملف الإخراجي", active: !hasScript, done: hasScript },
        { label: "توليد الرسوم الأرشيفية وصوت هيثم (XTTS-v2)", active: hasScript, done: false },
        { label: "رندر الفيديو + الغلاف والرفع إلى السحابة", active: false, done: false },
      ];

  return (
    <div className="bg-[#141311] border border-[#C99A2E]/45 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#C99A2E]/15 border border-[#C99A2E]/60 flex items-center justify-center text-[#C99A2E]">
            {isDrafting ? (
              <Sparkles className="w-5 h-5 animate-pulse" />
            ) : (
              <Film className="w-5 h-5 animate-pulse" />
            )}
          </div>
          <div>
            <h3 className="font-display text-xl font-bold text-[#F3EFE6]">
              {isDrafting ? "جاري تأليف السكربت..." : "جاري الرندر السحابي للحلقة..."}
            </h3>
            <p className="text-xs text-[#A3A3A3]">
              {episode.platform === "youtube" ? "يوتيوب 16:9" : "تيك توك 9:16"} •{" "}
              {formatDurationAr(episode.target_duration_sec)} • مضى {elapsedSec} ثانية
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="h-9 px-3 rounded-lg bg-[#0A0A0A] border border-white/15 text-xs text-[#F3EFE6]/85 flex items-center gap-1.5 hover:border-[#C99A2E] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>تحديث</span>
        </button>
      </div>

      <div className="space-y-2.5">
        {steps.map((st, idx) => (
          <div
            key={idx}
            className={`p-3 rounded-xl border flex items-center gap-3 text-sm ${
              st.active
                ? "bg-[#C99A2E]/10 border-[#C99A2E]/60 text-[#F3EFE6]"
                : st.done
                  ? "bg-emerald-950/30 border-emerald-500/35 text-emerald-200"
                  : "bg-[#0A0A0A]/60 border-white/5 text-[#A3A3A3]"
            }`}
          >
            {st.active ? (
              <Loader2 className="w-4 h-4 text-[#C99A2E] animate-spin shrink-0" />
            ) : (
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  st.done ? "bg-emerald-400" : "bg-[#A3A3A3]/40"
                }`}
              />
            )}
            <span>{st.label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#A3A3A3]">
        <span>يتم التحديث تلقائياً كل 4 ثوانٍ...</span>
        <a
          href={actionsUrl}
          target="_blank"
          rel="noreferrer"
          className="text-[#C99A2E] hover:underline flex items-center gap-1"
        >
          <span>متابعة التنفيذ في GitHub Actions</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
};
