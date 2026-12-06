import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  TRACK_B_MAX_ANALYTICS_IMAGE_BYTES,
  TRACK_B_VALID_ANALYTICS_MIMES,
  type TrackBAnalyticsMimeType,
  type TrackBAnalyticsReview,
  type TrackBEpisode,
  type TrackBErrorSummary,
  type TrackBRuleCategory,
  analyzeTrackBScreenshot,
  decideTrackBAnalyticsReview,
  formatTrackBErrorAr,
} from "./api";
import { TrackBPassphrasePanel } from "./TrackBVaultPanel";

const RULE_CATEGORY_LABELS: Record<TrackBRuleCategory, { label: string; cls: string }> = {
  hook: {
    label: "الهوك",
    cls: "bg-amber-950/60 border-amber-500/40 text-amber-200",
  },
  pacing: {
    label: "الإيقاع",
    cls: "bg-sky-950/60 border-sky-500/40 text-sky-200",
  },
  visuals: {
    label: "البصريات",
    cls: "bg-emerald-950/60 border-emerald-500/40 text-emerald-200",
  },
  packaging: {
    label: "العنوان والغلاف",
    cls: "bg-rose-950/60 border-rose-500/40 text-rose-200",
  },
};

function isSupportedAnalyticsMime(mime: string): mime is TrackBAnalyticsMimeType {
  return (TRACK_B_VALID_ANALYTICS_MIMES as readonly string[]).includes(mime.toLowerCase());
}

function readFileAsBase64(
  file: File,
): Promise<{ dataUrl: string; base64: string; mimeType: TrackBAnalyticsMimeType }> {
  return new Promise((resolve, reject) => {
    const normalizedMime = (file.type || "").trim().toLowerCase();
    if (!isSupportedAnalyticsMime(normalizedMime)) {
      reject(new Error("الصيغ المدعومة هي PNG و JPEG و WEBP فقط."));
      return;
    }
    if (file.size <= 0) {
      reject(new Error("ملف الصورة فارغ."));
      return;
    }
    if (file.size > TRACK_B_MAX_ANALYTICS_IMAGE_BYTES) {
      reject(new Error("حجم الصورة يتجاوز الحد المسموح (4 MB). يرجى قص الصورة أو تقليل حجمها."));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      if (!result || commaIdx < 0) {
        reject(new Error("تعذر قراءة بيانات الصورة."));
        return;
      }
      resolve({
        dataUrl: result,
        base64: result.slice(commaIdx + 1),
        mimeType: normalizedMime,
      });
    };
    reader.onerror = () => reject(new Error("فشل قراءة ملف الصورة."));
    reader.readAsDataURL(file);
  });
}

interface MetricChipsRowProps {
  review: TrackBAnalyticsReview;
}

const MetricChipsRow: React.FC<MetricChipsRowProps> = ({ review }) => {
  const m = review.extracted_metrics;
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="p-2.5 rounded-xl bg-[#0A0A0A] border border-white/10 text-center">
        <span className="block text-[10px] text-[#A3A3A3]">نسبة النقر (CTR)</span>
        <span dir="ltr" className="block text-sm font-extrabold text-[#C99A2E] font-mono mt-0.5">
          {typeof m?.ctr_percent === "number" ? `${m.ctr_percent}%` : "—"}
        </span>
      </div>
      <div className="p-2.5 rounded-xl bg-[#0A0A0A] border border-white/10 text-center">
        <span className="block text-[10px] text-[#A3A3A3]">متوسط الاحتفاظ</span>
        <span dir="ltr" className="block text-sm font-extrabold text-emerald-300 font-mono mt-0.5">
          {typeof m?.avg_retention_percent === "number"
            ? `${m.avg_retention_percent}%`
            : "—"}
        </span>
      </div>
      <div className="p-2.5 rounded-xl bg-[#0A0A0A] border border-white/10 text-center">
        <span className="block text-[10px] text-[#A3A3A3]">متوسط المشاهدة</span>
        <span dir="ltr" className="block text-sm font-extrabold text-[#F3EFE6] font-mono mt-0.5">
          {m?.avg_view_duration || "—"}
        </span>
      </div>
    </div>
  );
};

interface TrackBEpisodeLearnedSummaryProps {
  review: TrackBAnalyticsReview;
  onOpenModal: () => void;
}

export const TrackBEpisodeLearnedSummary: React.FC<TrackBEpisodeLearnedSummaryProps> = ({
  review,
  onOpenModal,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (review.status === "pending_review") {
    return (
      <div className="rounded-xl bg-amber-950/30 border border-amber-500/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-amber-200 inline-flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
          <span>تحليلات الـ 48 ساعة جاهزة للمراجعة والاعتماد</span>
        </span>
        <button
          type="button"
          onClick={onOpenModal}
          className="h-8 px-3 rounded-lg bg-[#C99A2E] text-[#0A0A0A] text-xs font-extrabold cursor-pointer"
        >
          مراجعة القواعد المقترحة
        </button>
      </div>
    );
  }

  if (review.status !== "approved") return null;

  const approvedSet = new Set(review.approved_rule_ids || []);
  const approvedRules = (review.proposed_rules || []).filter((r) => approvedSet.has(r.id));

  return (
    <div className="rounded-xl bg-emerald-950/30 border border-emerald-500/35 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>تم التعلّم من تحليلات هذه الحلقة ✓</span>
        </span>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-xs font-bold text-emerald-200 hover:text-white inline-flex items-center gap-1 cursor-pointer"
        >
          <span>{expanded ? "إخفاء الملخص" : "عرض الملخص"}</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {expanded ? (
        <div className="space-y-3 pt-1 border-t border-emerald-500/20">
          <MetricChipsRow review={review} />
          <p className="text-xs text-[#F3EFE6]/90 leading-relaxed">{review.summary_ar}</p>
          {approvedRules.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-bold text-emerald-300">
                القواعد المعتمدة للقناة ({approvedRules.length}):
              </span>
              <div className="space-y-1.5">
                {approvedRules.map((rule) => {
                  const cat = RULE_CATEGORY_LABELS[rule.category] || RULE_CATEGORY_LABELS.pacing;
                  return (
                    <div
                      key={rule.id}
                      className="px-2.5 py-2 rounded-lg bg-[#0A0A0A] border border-white/10 flex flex-wrap items-center gap-2"
                    >
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${cat.cls}`}
                      >
                        {cat.label}
                      </span>
                      <span className="text-xs font-semibold text-[#F3EFE6]">
                        {rule.title_ar}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

interface TrackBAnalyticsModalProps {
  open: boolean;
  episode: TrackBEpisode | null;
  fallbackChannelId: string | null;
  existingReview: TrackBAnalyticsReview | null;
  passphrase: string;
  unlocked: boolean;
  adminPinReady: boolean;
  unlockBusy: boolean;
  authError: TrackBErrorSummary | null;
  lockoutRemainingSec: number;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onLockSession: () => void;
  onAuthError: (err: unknown) => void;
  onClose: () => void;
  onReviewSaved: (
    episodeId: string,
    review: TrackBAnalyticsReview,
    learnedRulesCount?: number,
    channelId?: string | null,
  ) => void;
}

export const TrackBAnalyticsModal: React.FC<TrackBAnalyticsModalProps> = ({
  open,
  episode,
  fallbackChannelId,
  existingReview,
  passphrase,
  unlocked,
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
  onClose,
  onReviewSaved,
}) => {
  const [stagedImage, setStagedImage] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: TrackBAnalyticsMimeType;
    fileSize: number;
  } | null>(null);
  const [activeReview, setActiveReview] = useState<TrackBAnalyticsReview | null>(null);
  const [selectedRuleIds, setSelectedRuleIds] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initSessionKeyRef = useRef<string>("");

  // Sync modal state only when opening or switching episode
  useEffect(() => {
    if (!open || !episode) {
      initSessionKeyRef.current = "";
      return;
    }
    const sessionKey = `${episode.id}`;
    if (initSessionKeyRef.current === sessionKey) return;
    initSessionKeyRef.current = sessionKey;

    setStagedImage(null);
    setErrorMsg(null);
    setAnalyzing(false);
    setDeciding(false);

    if (existingReview && existingReview.status === "pending_review") {
      setActiveReview(existingReview);
      setSelectedRuleIds((existingReview.proposed_rules || []).map((r) => r.id));
    } else {
      setActiveReview(null);
      setSelectedRuleIds([]);
    }
  }, [open, episode, existingReview]);

  const runAnalysis = useCallback(
    async (payload: {
      base64: string;
      mimeType: TrackBAnalyticsMimeType;
    }) => {
      if (!episode || !unlocked || !passphrase) return;
      setAnalyzing(true);
      setErrorMsg(null);
      try {
        const effectiveChannelId = episode.channel_id || fallbackChannelId || undefined;
        const res = await analyzeTrackBScreenshot(passphrase, {
          episode_id: episode.id,
          channel_id: effectiveChannelId,
          image_base64: payload.base64,
          mime_type: payload.mimeType,
        });
        if (res.review) {
          setActiveReview(res.review);
          setSelectedRuleIds((res.review.proposed_rules || []).map((r) => r.id));
          onReviewSaved(episode.id, res.review);
        }
      } catch (err) {
        const summary = formatTrackBErrorAr(err, "تعذر تحليل صورة الإحصائيات.");
        if (summary.isAuthError || summary.isConfigError) {
          onAuthError(err);
        } else {
          setErrorMsg(summary.detail);
        }
      } finally {
        setAnalyzing(false);
      }
    },
    [episode, fallbackChannelId, unlocked, passphrase, onAuthError, onReviewSaved],
  );

  const handleImageFile = useCallback(
    async (file: File) => {
      setErrorMsg(null);
      try {
        const parsed = await readFileAsBase64(file);
        setStagedImage({
          ...parsed,
          fileSize: file.size,
        });
        if (unlocked && passphrase) {
          void runAnalysis({ base64: parsed.base64, mimeType: parsed.mimeType });
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "ملف غير صالح.");
      }
    },
    [unlocked, passphrase, runAnalysis],
  );

  // Global clipboard paste (Ctrl+V) while modal is open and showing upload zone
  useEffect(() => {
    if (!open || activeReview || analyzing) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageFile(file);
            return;
          }
        }
      }
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("paste", handlePaste);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("paste", handlePaste);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, activeReview, analyzing, handleImageFile, onClose]);

  useEffect(() => {
    if (!open || !activeReview) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, activeReview, onClose]);

  if (!open || !episode) return null;

  const toggleRuleSelection = (ruleId: string) => {
    setSelectedRuleIds((prev) =>
      prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId],
    );
  };

  const handleDecision = async (decision: "approve" | "reject") => {
    if (!activeReview) return;
    if (!unlocked || !passphrase) return;
    if (decision === "approve" && selectedRuleIds.length === 0) return;

    setDeciding(true);
    setErrorMsg(null);
    try {
      const res = await decideTrackBAnalyticsReview(passphrase, {
        review_id: activeReview.id,
        decision,
        ...(decision === "approve" ? { selected_rule_ids: selectedRuleIds } : {}),
      });
      const updated = res.review || {
        ...activeReview,
        status: decision === "approve" ? "approved" : "rejected",
        approved_rule_ids: decision === "approve" ? selectedRuleIds : [],
      };
      onReviewSaved(episode.id, updated, res.learned_rules_count, res.channel_id);
      onClose();
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حفظ قرار المراجعة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setDeciding(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !analyzing && !deciding) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#141311] border border-[#C99A2E]/40 p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-[#C99A2E]">
              <BarChart3 className="w-4 h-4" />
              <span>تحليلات بعد 48 ساعة • التعلّم من لقطة يوتيوب</span>
            </div>
            <h2
              dir="ltr"
              className="text-sm sm:text-base font-bold text-[#F3EFE6] text-left truncate"
            >
              {episode.topic}
            </h2>
          </div>

          <button
            type="button"
            disabled={analyzing || deciding}
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E] text-[#A3A3A3] hover:text-[#F3EFE6] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!unlocked ? (
          <TrackBPassphrasePanel
            unlocked={unlocked}
            adminPinReady={adminPinReady}
            unlockBusy={unlockBusy}
            authError={authError}
            lockoutRemainingSec={lockoutRemainingSec}
            onUnlock={onUnlock}
            onLockSession={onLockSession}
            compact
          />
        ) : null}

        {errorMsg ? (
          <div className="p-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100">
            {errorMsg}
          </div>
        ) : null}

        {/* State 1: Loading Vision Analysis */}
        {analyzing ? (
          <div className="rounded-2xl bg-[#0A0A0A] border border-[#C99A2E]/35 p-6 text-center space-y-4">
            {stagedImage ? (
              <img
                src={stagedImage.dataUrl}
                alt="لقطة تحليلات يوتيوب"
                className="max-h-44 mx-auto rounded-xl border border-white/10 opacity-75 object-contain"
              />
            ) : null}
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="w-7 h-7 animate-spin text-[#C99A2E]" />
              <p className="text-sm font-bold text-[#F3EFE6]">
                جاري قراءة مخطط الاحتفاظ والـ CTR...
              </p>
              <p className="text-xs text-[#A3A3A3]">
                يستخرج الذكاء الاصطناعي الأرقام والقواعد القابلة للتطبيق في الحلقات القادمة.
              </p>
            </div>
          </div>
        ) : activeReview ? (
          /* State 2: Review Extracted Analysis & Checkable Rules */
          <div className="space-y-4">
            <MetricChipsRow review={activeReview} />

            {/* Clear Arabic Diagnosis */}
            <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-4 space-y-1.5">
              <span className="block text-xs font-bold text-[#C99A2E]">
                الخلاصة الواضحة
              </span>
              <p className="text-sm text-[#F3EFE6] leading-relaxed">
                {activeReview.summary_ar}
              </p>
            </div>

            {/* Checkable Proposed Rules */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#C99A2E]" />
                  <span>القواعد المقترحة لتعلّم القناة</span>
                </span>
                <span className="text-[11px] text-[#A3A3A3]">
                  حدّد القواعد التي توافق عليها
                </span>
              </div>

              <div className="space-y-2">
                {(activeReview.proposed_rules || []).map((rule) => {
                  const checked = selectedRuleIds.includes(rule.id);
                  const cat = RULE_CATEGORY_LABELS[rule.category] || RULE_CATEGORY_LABELS.pacing;
                  return (
                    <label
                      key={rule.id}
                      className={`p-3.5 rounded-xl border flex items-start gap-3 cursor-pointer select-none transition ${
                        checked
                          ? "bg-[#C99A2E]/10 border-[#C99A2E]/55"
                          : "bg-[#0A0A0A] border-white/10 opacity-75 hover:opacity-100"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRuleSelection(rule.id)}
                        className="w-4 h-4 mt-0.5 accent-[#C99A2E] rounded cursor-pointer shrink-0"
                      />
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${cat.cls}`}
                          >
                            {cat.label}
                          </span>
                          <span className="text-xs sm:text-sm font-bold text-[#F3EFE6]">
                            {rule.title_ar}
                          </span>
                        </div>
                        <p dir="ltr" className="text-[11px] text-[#A3A3A3] text-left">
                          {rule.rule_en}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedRuleIds.length === 0 ? (
                <p className="text-[11px] text-amber-300 font-semibold">
                  اختر قاعدة واحدة على الأقل للاعتماد، أو اضغط «تجاهل».
                </p>
              ) : null}
            </div>

            {/* Approve / Reject Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-white/10">
              <button
                type="button"
                disabled={deciding}
                onClick={() => {
                  setActiveReview(null);
                  setStagedImage(null);
                }}
                className="text-xs text-[#A3A3A3] hover:text-[#F3EFE6] underline cursor-pointer"
              >
                رفع لقطة شاشة أخرى
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!unlocked || deciding}
                  onClick={() => void handleDecision("reject")}
                  className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-white/15 hover:border-[#B91C1C] disabled:opacity-50 text-xs font-bold text-[#A3A3A3] hover:text-red-200 cursor-pointer transition"
                >
                  تجاهل
                </button>

                <button
                  type="button"
                  disabled={!unlocked || deciding || selectedRuleIds.length === 0}
                  onClick={() => void handleDecision("approve")}
                  className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  {deciding ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>جاري الحفظ...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>اعتماد القواعد وتعلّمها للقناة ✓</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* State 3: Screenshot Upload / Drop / Ctrl+V Zone */
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleImageFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center space-y-3 cursor-pointer transition ${
                isDragging
                  ? "border-[#C99A2E] bg-[#C99A2E]/10"
                  : "border-white/20 bg-[#0A0A0A] hover:border-[#C99A2E]/60"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImageFile(file);
                  e.target.value = "";
                }}
              />

              {stagedImage ? (
                <div className="space-y-3">
                  <img
                    src={stagedImage.dataUrl}
                    alt="معاينة لقطة الشاشة"
                    className="max-h-48 mx-auto rounded-xl border border-white/15 object-contain"
                  />
                  <p className="text-xs text-[#A3A3A3]">
                    تم تجهيز الصورة ({(stagedImage.fileSize / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                </div>
              ) : (
                <>
                  <div className="w-12 h-12 rounded-2xl bg-[#141311] border border-[#C99A2E]/40 flex items-center justify-center mx-auto">
                    <ImagePlus className="w-6 h-6 text-[#C99A2E]" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-[#F3EFE6]">
                      اسحب لقطة شاشة تحليلات يوتيوب هنا أو اضغط للاختيار
                    </p>
                    <p className="text-xs text-[#A3A3A3] flex items-center justify-center gap-1.5">
                      <ClipboardPaste className="w-3.5 h-3.5 text-[#C99A2E]" />
                      <span>
                        أو الصق الصورة مباشرة عبر{" "}
                        <kbd
                          dir="ltr"
                          className="px-1.5 py-0.5 rounded bg-[#141311] border border-white/15 font-mono text-[11px] text-[#F3EFE6]"
                        >
                          Ctrl+V
                        </kbd>
                      </span>
                    </p>
                  </div>
                  <p className="text-[11px] text-[#A3A3A3]/75">
                    PNG / JPEG / WEBP — الحد الأقصى 4 MB
                  </p>
                </>
              )}
            </div>

            {stagedImage ? (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStagedImage(null)}
                  className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs font-bold text-[#A3A3A3] cursor-pointer"
                >
                  تغيير الصورة
                </button>
                <button
                  type="button"
                  disabled={!unlocked}
                  onClick={() =>
                    void runAnalysis({
                      base64: stagedImage.base64,
                      mimeType: stagedImage.mimeType,
                    })
                  }
                  className="h-10 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>قراءة التحليلات الآن</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
