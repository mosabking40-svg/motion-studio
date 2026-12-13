import React, { useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharBlueprint,
  type AtharPillarTag,
} from "../types/atharStudio";

interface ManualTopicModalProps {
  open: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
  }) => Promise<void>;
}

export const ManualTopicModal: React.FC<ManualTopicModalProps> = ({
  open,
  submitting,
  onClose,
  onSubmit,
}) => {
  const [topic, setTopic] = useState("");
  const [blueprint, setBlueprint] = useState<AtharBlueprint>("athar_tiktok_ar");
  const [pillar, setPillar] = useState<AtharPillarTag | "">("");
  const [formError, setFormError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleaned = topic.trim();
    if (cleaned.length < 4) {
      setFormError("يرجى كتابة موضوع واضح من 4 أحرف على الأقل.");
      return;
    }
    try {
      await onSubmit({
        topic: cleaned,
        blueprint,
        ...(pillar ? { pillar_tag: pillar } : {}),
      });
      setTopic("");
      setPillar("");
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "تعذر إرسال الموضوع.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-topic-title"
    >
      <div className="athar-hardware-card athar-hardware-card-gold w-full max-w-lg p-6 space-y-5">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <h3 id="manual-topic-title" className="text-base sm:text-lg font-bold text-[#F3F0E8]">
            إدخال موضوع مخصص للإنتاج المباشر
          </h3>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="w-8 h-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#8E939C]">
              المسار (Blueprint)
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {(["athar_tiktok_ar", "athar_youtube_ar"] as const).map((bp) => {
                const active = blueprint === bp;
                return (
                  <button
                    key={bp}
                    type="button"
                    onClick={() => setBlueprint(bp)}
                    className={`h-11 px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      active
                        ? "bg-[#C9A86A]/15 border-[#C9A86A]/60 text-[#C9A86A]"
                        : "bg-[#0D0E11] border-white/[0.08] text-[#8E939C] hover:text-[#F3F0E8]"
                    }`}
                  >
                    {BLUEPRINT_LABELS_AR[bp]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#8E939C]">
              الركيزة التحريرية (اختياري)
            </label>
            <select
              value={pillar}
              onChange={(e) => setPillar(e.target.value as AtharPillarTag | "")}
              className="w-full h-11 px-3.5 rounded-xl bg-[#0D0E11] border border-white/[0.1] focus:border-[#C9A86A] text-sm text-[#F3F0E8] outline-none"
            >
              <option value="">تحديد تلقائي حسب الموضوع</option>
              {(Object.entries(PILLAR_LABELS_AR) as Array<[AtharPillarTag, string]>).map(
                ([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#8E939C]">
              بذرة الفكرة أو القصة الموثّقة
            </label>
            <textarea
              rows={4}
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="مثال: تجربة ستانفورد للمارشميلو وكيف كشفت الدراسات اللاحقة أن الثقة الاقتصادية لا قوة الإرادة هي ما يحرك القرار..."
              className="w-full p-3.5 rounded-xl bg-[#0D0E11] border border-white/[0.1] focus:border-[#C9A86A] text-sm text-[#F3F0E8] placeholder:text-[#555A63] outline-none leading-relaxed"
            />
          </div>

          {formError ? (
            <div className="p-3 rounded-xl bg-[#C83E37]/15 border border-[#E04F33]/40 text-xs text-[#FFE4DF]">
              {formError}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-10 px-5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{submitting ? "جاري الإرسال..." : "بدء الإنتاج السحابي"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
