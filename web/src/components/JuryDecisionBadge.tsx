import React, { useState } from "react";
import { ChevronDown, ChevronUp, ShieldCheck, Sliders } from "lucide-react";
import type { JuryDecision } from "../types";

interface JuryDecisionBadgeProps {
  jury: JuryDecision;
  onManualOverride?: () => void;
  overrideLabel?: string;
}

export const JuryDecisionBadge: React.FC<JuryDecisionBadgeProps> = ({
  jury,
  onManualOverride,
  overrideLabel = "تجاوز يدوي وتعديل السكربت",
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/40 overflow-hidden">
      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#F3EFE6]">
          <ShieldCheck className="w-4 h-4 text-[#C99A2E] shrink-0" />
          <span>
            اختارت لجنة المحللين القرار الأفضل (ثقة {jury.confidence_score}%)
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[#C99A2E]/20 border border-[#C99A2E]/45 text-[11px] text-[#C99A2E]">
            غلاف {jury.winning_cover_variant}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-xs font-semibold text-[#C99A2E] hover:text-[#f1c75b] inline-flex items-center gap-1 cursor-pointer"
        >
          <span>عرض مبررات اللجنة / تجاوز يدوي</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {expanded ? (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-white/10 space-y-3 text-xs">
          {jury.winning_hook_reason ? (
            <p className="text-[#F3EFE6]/90 leading-relaxed">
              <strong className="text-[#C99A2E]">خلاصة القرار: </strong>
              {jury.winning_hook_reason}
            </p>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10 space-y-1">
              <div className="font-bold text-[#C99A2E]">1. محلل الخوارزمية</div>
              <p className="text-[#F3EFE6]/80 leading-relaxed">
                {jury.panel_notes_ar?.algorithm_analyst || "الخطاف والإيقاع محسّنان لأول 3 ثوانٍ."}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10 space-y-1">
              <div className="font-bold text-[#C99A2E]">2. محلل السلوك والهوية</div>
              <p className="text-[#F3EFE6]/80 leading-relaxed">
                {jury.panel_notes_ar?.behavior_analyst || "الرسالة توظف تجنب الخسارة والجدل الذكي."}
              </p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#141311] border border-white/10 space-y-1">
              <div className="font-bold text-[#C99A2E]">3. المدير البصري</div>
              <p className="text-[#F3EFE6]/80 leading-relaxed">
                {jury.panel_notes_ar?.visual_director || `اعتماد غلاف ${jury.winning_cover_variant} مع استعلامات دقيقة.`}
              </p>
            </div>
          </div>

          {onManualOverride ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onManualOverride}
                className="h-8 px-3 rounded-lg bg-[#141311] border border-[#C99A2E]/45 text-[#C99A2E] hover:bg-[#C99A2E]/10 font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>{overrideLabel}</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
