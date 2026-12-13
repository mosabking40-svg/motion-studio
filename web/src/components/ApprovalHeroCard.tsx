import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Loader2,
  MessageSquareQuote,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { MicroLedDot } from "./icons/DotMatrixIcons";
import {
  BLUEPRINT_LABELS_AR,
  PILLAR_LABELS_AR,
  type AtharBlueprint,
  type AtharPillarTag,
  type EditorialPitch,
} from "../types/atharStudio";

export const REJECTION_CHIPS = ["مكرر", "عادي", "خارج الهوية"] as const;

interface ApprovalHeroCardProps {
  pitch: EditorialPitch | null;
  loading: boolean;
  error: string | null;
  submittingAction: "approve" | "reject" | "hunt" | null;
  onRetryLoad: () => void;
  onApprove: (pitch: EditorialPitch) => Promise<void>;
  onReject: (pitch: EditorialPitch, rejectionNote: string) => Promise<void>;
  onRequestNewPitch: (blueprint?: AtharBlueprint) => Promise<void>;
  onOpenManualTopic: () => void;
}

export const ApprovalHeroCard: React.FC<ApprovalHeroCardProps> = ({
  pitch,
  loading,
  error,
  submittingAction,
  onRetryLoad,
  onApprove,
  onReject,
  onRequestNewPitch,
  onOpenManualTopic,
}) => {
  const [courtOpen, setCourtOpen] = useState(false);
  const [rejectPanelOpen, setRejectPanelOpen] = useState(false);
  const [selectedChip, setSelectedChip] = useState<string>("");
  const [customNote, setCustomNote] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  if (loading && !pitch) {
    return (
      <section
        aria-label="جاري تحميل الفكرة المرشحة"
        className="athar-hardware-card athar-hardware-card-gold p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="athar-skeleton h-7 w-32 rounded-full" />
            <div className="athar-skeleton h-7 w-28 rounded-full" />
          </div>
          <div className="athar-skeleton h-7 w-20 rounded-lg" />
        </div>
        <div className="space-y-3">
          <div className="athar-skeleton h-8 w-3/4" />
          <div className="athar-skeleton h-5 w-full" />
          <div className="athar-skeleton h-5 w-5/6" />
        </div>
        <div className="athar-skeleton h-24 w-full rounded-2xl" />
        <div className="flex flex-wrap gap-3">
          <div className="athar-skeleton h-12 w-48 rounded-xl" />
          <div className="athar-skeleton h-12 w-44 rounded-xl" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section
        aria-label="خطأ في تحميل غرفة القرار"
        className="athar-hardware-card p-6 sm:p-8 border-[#E04F33]/40 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="athar-recessed-well p-2.5 border-[#E04F33]/35 shrink-0">
            <AlertTriangle className="w-5 h-5 text-[#E04F33]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#F3F0E8]">
              تعذر جلب بيانات المحكمة التحريرية
            </h2>
            <p className="text-sm text-[#8E939C] leading-relaxed">{error}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRetryLoad}
            className="h-10 px-4 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>إعادة المحاولة</span>
          </button>
          <button
            type="button"
            onClick={onOpenManualTopic}
            className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span>إدخال موضوع يدوياً</span>
          </button>
        </div>
      </section>
    );
  }

  if (!pitch) {
    return (
      <section
        aria-label="لا توجد فكرة بانتظار القرار"
        className="athar-hardware-card p-7 sm:p-10 text-center space-y-5"
      >
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full athar-recessed-well border-white/[0.08] text-xs text-[#8E939C]">
          <MicroLedDot status="active" size="xs" />
          <span>المحكمة التحريرية هادئة</span>
        </div>

        <div className="space-y-2 max-w-lg mx-auto">
          <h2 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
            لا توجد فكرة بانتظار القرار حالياً
          </h2>
          <p className="text-sm text-[#8E939C] leading-relaxed">
            يمكنك إطلاق جولة صيد فوري لاختيار أفضل فكرة من أصل 5 زوايا موثّقة، أو إدخال موضوعك المخصص مباشرة للإنتاج.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            disabled={submittingAction !== null}
            onClick={() => void onRequestNewPitch("athar_tiktok_ar")}
            className="h-12 px-6 rounded-xl athar-btn-gold text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {submittingAction === "hunt" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>
              {submittingAction === "hunt"
                ? "جاري استدعاء العقل التحريري..."
                : "اطلب فكرة جديدة الآن"}
            </span>
          </button>

          <button
            type="button"
            disabled={submittingAction !== null}
            onClick={onOpenManualTopic}
            className="h-12 px-5 rounded-xl athar-btn-hardware text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4 text-[#C9A86A]" />
            <span>إدخال موضوع يدوياً</span>
          </button>
        </div>
      </section>
    );
  }

  const blueprintLabel =
    BLUEPRINT_LABELS_AR[pitch.blueprint] || BLUEPRINT_LABELS_AR.athar_tiktok_ar;
  const pillarLabel =
    PILLAR_LABELS_AR[pitch.pillar_tag as AtharPillarTag] || pitch.pillar_tag;
  const scoreFormatted = Number(pitch.court_score || 0).toFixed(1);
  const alternatives = Array.isArray(pitch.rejected_alternatives)
    ? pitch.rejected_alternatives
    : [];

  const handleSubmitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const parts = [selectedChip, customNote.trim()].filter(Boolean);
    const combinedNote = parts.join(" — ");
    if (!combinedNote) {
      setLocalError("اختر سبباً سريعاً أو اكتب ملاحظة لتوجيه العقل التحريري.");
      return;
    }
    await onReject(pitch, combinedNote);
    setRejectPanelOpen(false);
    setSelectedChip("");
    setCustomNote("");
  };

  return (
    <section
      aria-label="ملف الفكرة المرشحة للاعتماد"
      className="athar-hardware-card athar-hardware-card-gold p-5 sm:p-8 space-y-6"
    >
      {/* Top Dossier Metadata & Court Score */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#C9A86A]/15 border border-[#C9A86A]/40 text-xs font-semibold text-[#C9A86A]">
            <MicroLedDot status="thinking" size="xs" />
            <span>{blueprintLabel}</span>
          </span>

          <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-xs font-medium text-[#F3F0E8]">
            {pillarLabel}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="athar-recessed-well px-3 py-1.5 flex items-center gap-2 border-[#C9A86A]/30">
            <span className="text-[11px] text-[#8E939C]">درجة المحكمة</span>
            <span className="athar-mono text-sm font-semibold text-[#C9A86A]">
              {scoreFormatted} / 10
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenManualTopic}
            disabled={submittingAction !== null}
            className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span>إدخال موضوع يدوياً</span>
          </button>
        </div>
      </div>

      {/* Main Editorial Title & Verified Story */}
      <div className="space-y-4">
        <h2 className="text-xl sm:text-2xl lg:text-[26px] font-bold text-[#F3F0E8] leading-snug">
          {pitch.title}
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          <div className="athar-recessed-well p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#C9A86A]">
              القصة والمصدر الموثّق
            </div>
            <p className="text-sm text-[#F3F0E8]/90 leading-relaxed">
              {pitch.story_source}
            </p>
          </div>

          <div className="athar-recessed-well p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#8E939C]">
              الزاوية النفسية الحاكمة
            </div>
            <p className="text-sm text-[#F3F0E8]/90 leading-relaxed">
              {pitch.angle}
            </p>
          </div>
        </div>

        {/* 3-Second Hook Highlight */}
        <div
          className="rounded-2xl p-4 sm:p-5 border border-[#C9A86A]/35 relative overflow-hidden"
          style={{
            background:
              "linear-gradient(135deg, rgba(201, 168, 106, 0.11) 0%, rgba(18, 20, 23, 0.96) 68%)",
          }}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-bold text-[#C9A86A] inline-flex items-center gap-1.5">
              <MicroLedDot status="active" size="xs" />
              <span>خطاف أول 3 ثوانٍ (Hook 3s)</span>
            </span>
            <span className="athar-mono text-[10px] text-[#C9A86A]/80">
              00:00 — 00:03
            </span>
          </div>
          <p className="text-base sm:text-lg font-semibold text-[#F3F0E8] leading-relaxed">
            «{pitch.hook_3s}»
          </p>
        </div>

        {/* Closing Debate Question + Optional YouTube Thumbnail Concept */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {pitch.outro_question ? (
            <div className="athar-recessed-well p-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-[#8E939C] inline-flex items-center gap-1.5">
                <MessageSquareQuote className="w-3.5 h-3.5 text-[#C9A86A]" />
                <span>سؤال الخاتمة الجدلي</span>
              </div>
              <p className="text-sm font-medium text-[#F3F0E8] leading-relaxed">
                {pitch.outro_question}
              </p>
            </div>
          ) : null}

          {pitch.blueprint === "athar_youtube_ar" && pitch.thumbnail_concept ? (
            <div className="athar-recessed-well p-4 space-y-1.5 border-[#C9A86A]/25">
              <div className="text-[11px] font-semibold text-[#C9A86A] inline-flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5" />
                <span>مفهوم نص الغلاف (YouTube 16:9)</span>
              </div>
              <p className="text-base font-bold text-[#F3F0E8]">
                {pitch.thumbnail_concept}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* Collapsible 5-to-1 Pitch Court Reasoning Accordion */}
      <div className="athar-recessed-well overflow-hidden">
        <button
          type="button"
          onClick={() => setCourtOpen((v) => !v)}
          aria-expanded={courtOpen}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-[#F3F0E8] hover:bg-white/[0.02] cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2">
            <span className="athar-mono text-[11px] px-2 py-0.5 rounded bg-[#C9A86A]/15 text-[#C9A86A] border border-[#C9A86A]/30">
              5 → 1
            </span>
            <span>لماذا فازت على 4 أفكار أخرى؟</span>
          </span>
          {courtOpen ? (
            <ChevronUp className="w-4 h-4 text-[#C9A86A] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#8E939C] shrink-0" />
          )}
        </button>

        {courtOpen ? (
          <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] space-y-4">
            <div className="p-3.5 rounded-xl bg-[#121417] border border-[#C9A86A]/25 space-y-1">
              <div className="text-[11px] font-semibold text-[#C9A86A]">
                حيثيات فوز الفكرة
              </div>
              <p className="text-xs sm:text-sm text-[#F3F0E8]/90 leading-relaxed">
                {pitch.court_reasoning}
              </p>
            </div>

            {alternatives.length > 0 ? (
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold text-[#8E939C]">
                  الأفكار الـ 4 المستبعدة في المحكمة
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {alternatives.map((alt, idx) => (
                    <div
                      key={alt.angle_id || `${idx}-${alt.title}`}
                      className="p-3 rounded-xl bg-[#121417] border border-white/[0.06] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F3F0E8] leading-snug">
                          {alt.title}
                        </span>
                        {alt.court_score !== undefined ? (
                          <span className="athar-mono text-[11px] text-[#8E939C] shrink-0">
                            {Number(alt.court_score).toFixed(1)}
                          </span>
                        ) : null}
                      </div>
                      {alt.angle ? (
                        <p className="text-[11px] text-[#8E939C] leading-relaxed">
                          {alt.angle}
                        </p>
                      ) : null}
                      {alt.elimination_reason ? (
                        <p className="text-[11px] text-[#E04F33]/90 leading-relaxed">
                          سبب الاستبعاد: {alt.elimination_reason}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Inline Rejection Feedback Panel */}
      {rejectPanelOpen ? (
        <form
          onSubmit={(e) => void handleSubmitReject(e)}
          className="athar-recessed-well p-4 sm:p-5 border-[#E04F33]/35 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-bold text-[#F3F0E8]">
              سبب الرفض لتوجيه البحث عن فكرة بديلة
            </span>
            <button
              type="button"
              onClick={() => {
                setRejectPanelOpen(false);
                setLocalError(null);
              }}
              className="text-xs text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {REJECTION_CHIPS.map((chip) => {
              const active = selectedChip === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setSelectedChip(active ? "" : chip)}
                  className={`h-8 px-3.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#E04F33]/20 border-[#E04F33]/70 text-[#FFE4DF]"
                      : "bg-[#121417] border-white/[0.08] text-[#8E939C] hover:text-[#F3F0E8]"
                  }`}
                >
                  {chip}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="أو اكتب ملاحظة حرة بالعربية (مثال: نحتاج قصة واقعية أحدث من هذه)..."
            className="w-full h-11 px-3.5 rounded-xl bg-[#0A0B0D] border border-white/[0.1] focus:border-[#E04F33]/70 text-sm text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
          />

          {localError ? (
            <p className="text-xs text-[#E04F33]">{localError}</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={submittingAction !== null}
              className="h-10 px-5 rounded-xl athar-btn-danger-outline text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {submittingAction === "reject" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>
                {submittingAction === "reject"
                  ? "جاري تسجيل الرفض وطلب بديل..."
                  : "تأكيد الرفض وطلب فكرة بديلة"}
              </span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Executive Primary Action Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
        <button
          type="button"
          disabled={submittingAction !== null}
          onClick={() => void onApprove(pitch)}
          className="h-12 px-6 rounded-xl athar-btn-gold text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 flex-1 sm:flex-initial"
        >
          {submittingAction === "approve" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Check className="w-4 h-4" />
          )}
          <span>
            {submittingAction === "approve"
              ? "جاري الاعتماد وإطلاق المحرك..."
              : "اعتماد وبدء الإنتاج"}
          </span>
        </button>

        <button
          type="button"
          disabled={submittingAction !== null}
          onClick={() => setRejectPanelOpen((v) => !v)}
          className="h-12 px-6 rounded-xl athar-btn-danger-outline text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <RotateCcw className="w-4 h-4" />
          <span>رفض وهات بديلاً</span>
        </button>
      </div>
    </section>
  );
};
