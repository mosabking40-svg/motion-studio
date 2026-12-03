import React from "react";
import { AlertTriangle, BookMarked, Brain, CheckCircle2, Sparkles, Trophy } from "lucide-react";
import type { ChannelPlaybook } from "../types";

interface ChannelPlaybookViewProps {
  playbook: ChannelPlaybook | null;
  onSelectEpisode: (episodeId: string) => void;
}

export const ChannelPlaybookView: React.FC<ChannelPlaybookViewProps> = ({
  playbook,
  onSelectEpisode,
}) => {
  if (!playbook) {
    return (
      <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-8 text-center space-y-3">
        <Brain className="w-10 h-10 text-[#C99A2E] mx-auto" />
        <h2 className="font-display text-xl font-bold text-[#F3EFE6]">
          ذاكرة التعلّم (دستور القناة الحي)
        </h2>
        <p className="text-sm text-[#A3A3A3] max-w-lg mx-auto leading-relaxed">
          ارفع أول تقرير إحصاءات داخل تبويب «التحليلات والتشخيص الذكي» لأي حلقة مكتملة، وسيبني المحرك دستور القناة تلقائياً ويحقنه في كل حلقة قادمة.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#141311] border border-[#C99A2E]/40 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#F3EFE6] flex items-center gap-2">
              <Brain className="w-6 h-6 text-[#C99A2E]" />
              <span>ذاكرة التعلّم — دستور القناة الحي</span>
            </h2>
            <p className="text-xs text-[#A3A3A3]">
              يتم حقن هذه القواعد وذاكرة المواضيع تلقائياً في المخرج الذكي (Gemini) عند توليد كل حلقة جديدة.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full bg-[#C99A2E]/15 border border-[#C99A2E]/45 text-xs font-bold text-[#C99A2E]">
            حلقات مُحلّلة: {playbook.diagnosed_count || 0}
          </span>
        </div>

        {/* Winning Signals vs Traps */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-emerald-950/35 border border-emerald-500/35 space-y-2.5">
            <div className="text-sm font-bold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>أنماط الخطاف والقوالب الفائزة</span>
            </div>
            {(playbook.winning_hooks || []).map((item, i) => (
              <div key={i} className="text-xs text-[#F3EFE6]/90">
                • {item}
              </div>
            ))}
            {(playbook.winning_angles || []).map((item, i) => (
              <div key={`a-${i}`} className="text-xs text-[#F3EFE6]/85">
                • زاوية: {item}
              </div>
            ))}
            {(playbook.winning_templates || []).length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {playbook.winning_templates?.map((t) => (
                  <span
                    key={t}
                    dir="ltr"
                    className="px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/40 text-[11px] font-mono text-emerald-200"
                  >
                    {t}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className="p-4 rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C]/45 space-y-2.5">
            <div className="text-sm font-bold text-red-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              <span>فخاخ التسرب الممنوع تكرارها</span>
            </div>
            {(playbook.drop_off_traps_to_avoid || []).length > 0 ? (
              playbook.drop_off_traps_to_avoid?.map((trap, i) => (
                <div key={i} className="text-xs text-[#F3EFE6]/90">
                  • {trap}
                </div>
              ))
            ) : (
              <div className="text-xs text-[#A3A3A3]">لا توجد فخاخ تسرب مسجلة بعد.</div>
            )}
            {playbook.optimal_duration_sec ? (
              <div className="pt-2 text-xs text-[#C99A2E] font-bold">
                المدة المثالية: تيك توك ~{playbook.optimal_duration_sec.tiktok || 27}ث • يوتيوب ~{playbook.optimal_duration_sec.youtube || 240}ث
              </div>
            ) : null}
          </div>
        </div>

        {/* Top 3 Blueprints vs Cautionary */}
        {((playbook.top_blueprints || []).length > 0 ||
          (playbook.cautionary_examples || []).length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-bold text-[#C99A2E] flex items-center gap-1.5">
                <Trophy className="w-4 h-4" />
                <span>أفضل 3 وصفات ناجحة (Blueprints)</span>
              </div>
              {(playbook.top_blueprints || []).map((bp) => (
                <button
                  key={bp.episode_id}
                  type="button"
                  onClick={() => onSelectEpisode(bp.episode_id)}
                  className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E]/60 text-right space-y-1 cursor-pointer transition"
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-[#F3EFE6]">{bp.title}</span>
                    <span className="text-emerald-300">{bp.composite_score}/100</span>
                  </div>
                  {bp.winning_formula ? (
                    <div className="text-[11px] text-[#A3A3A3] line-clamp-2">{bp.winning_formula}</div>
                  ) : null}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                <span>نماذج تحذيرية لتحاشي أخطائها</span>
              </div>
              {(playbook.cautionary_examples || []).length > 0 ? (
                playbook.cautionary_examples?.map((ce) => (
                  <button
                    key={ce.episode_id}
                    type="button"
                    onClick={() => onSelectEpisode(ce.episode_id)}
                    className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#B91C1C]/60 text-right space-y-1 cursor-pointer transition"
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-[#F3EFE6]">{ce.title}</span>
                      <span className="text-red-300">{ce.composite_score}/100</span>
                    </div>
                    {ce.drop_off_reason ? (
                      <div className="text-[11px] text-[#A3A3A3] line-clamp-2">{ce.drop_off_reason}</div>
                    ) : null}
                  </button>
                ))
              ) : (
                <div className="p-4 rounded-xl bg-[#0A0A0A] border border-white/10 text-xs text-[#A3A3A3]">
                  ستظهر هنا الحلقات الأقل أداءً للمقارنة تلقائياً عند توفر تقييمات متنوعة.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Content Memory Radar */}
      <div className="bg-[#141311] border border-white/15 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="text-sm font-bold text-[#C99A2E] flex items-center gap-2">
          <BookMarked className="w-4 h-4" />
          <span>رادار ذاكرة المحتوى — المواضيع المغطاة ({playbook.covered_topics_memory?.length || 0})</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {(playbook.covered_topics_memory || []).map((item, idx) => (
            <div
              key={`${item.episode_id || idx}`}
              onClick={() => item.episode_id && onSelectEpisode(item.episode_id)}
              className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E]/40 space-y-1 cursor-pointer"
            >
              <div className="text-[11px] font-bold text-[#C99A2E]">
                {item.book_title_ar || "مقطع مستقل"}
              </div>
              <div className="text-xs font-semibold text-[#F3EFE6] line-clamp-1">{item.title}</div>
              {item.psychological_angle ? (
                <div className="text-[11px] text-[#A3A3A3] line-clamp-1">
                  {item.psychological_angle}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
