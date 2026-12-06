import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Clock,
  Cpu,
  Film,
  KeyRound,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wand2,
} from "lucide-react";
import {
  type TrackBActionsStateResponse,
  type TrackBErrorSummary,
  type TrackBVoiceEngine,
  type TrackBWhisperModel,
  TrackBApiError,
  fetchTrackBState,
  formatTrackBErrorAr,
  isTrackBEpisodeActive,
  isValidTrackBSlug,
  produceTrackBEpisode,
  slugifyTopicToEpisodeSlug,
  verifyTrackBPassphrase,
} from "./api";
import { TrackBEpisodeList } from "./TrackBEpisodeList";
import { TrackBPassphrasePanel, TrackBVaultPanel } from "./TrackBVaultPanel";

interface TrackBStudioPageProps {
  onBackToTrackA: () => void;
}

type TrackBSubTab = "studio" | "vault";

export const TrackBStudioPage: React.FC<TrackBStudioPageProps> = ({
  onBackToTrackA,
}) => {
  const [subTab, setSubTab] = useState<TrackBSubTab>("studio");

  // Strictly in-memory passphrase state (NEVER persisted to storage/cookies/URL/logs)
  const [passphrase, setPassphrase] = useState<string>("");
  const [unlocked, setUnlocked] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [authError, setAuthError] = useState<TrackBErrorSummary | null>(null);
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState<number>(0);

  const [stateData, setStateData] = useState<TrackBActionsStateResponse>({
    ok: true,
    episodes: [],
    vault_configured: false,
    admin_pin_ready: false,
    github_ready: false,
  });
  const [loadingState, setLoadingState] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Production Form State
  const [topic, setTopic] = useState("");
  const [episodeSlug, setEpisodeSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [targetDurationSec, setTargetDurationSec] = useState<number>(105);
  const [voiceEngine, setVoiceEngine] = useState<TrackBVoiceEngine>("ab_compare");
  const [whisperModel, setWhisperModel] = useState<TrackBWhisperModel>("small.en");
  const [dryRunOnly, setDryRunOnly] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [dispatchSuccess, setDispatchSuccess] = useState<string | null>(null);
  const [dispatchFailure, setDispatchFailure] = useState<{
    dispatchStatus: string;
    detail: string;
  } | null>(null);
  const [pendingCleanupSlugs, setPendingCleanupSlugs] = useState<string[]>([]);

  const unlockSectionRef = useRef<HTMLDivElement | null>(null);

  // Live countdown ticker for 429 lockout
  useEffect(() => {
    if (lockoutRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutRemainingSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutRemainingSec]);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) setLoadingState(true);
    setFetchError(null);
    try {
      const next = await fetchTrackBState();
      setStateData(next);
      if (!next.ok && next.error) {
        setFetchError(next.error);
      }
      setPendingCleanupSlugs((prev) =>
        prev.filter((slug) => {
          const match = next.episodes.find((ep) => ep.slug === slug);
          return Boolean(match && !match.storage_cleaned_at);
        }),
      );
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر جلب حالة استوديو Track-B.");
      setFetchError(summary.detail);
    } finally {
      if (!silent) setLoadingState(false);
    }
  }, []);

  useEffect(() => {
    void loadState(false);
  }, [loadState]);

  const hasActiveJobs = useMemo(
    () => stateData.episodes.some((ep) => isTrackBEpisodeActive(ep.status)),
    [stateData.episodes],
  );

  // Auto-poll every 15s ONLY while at least one episode is in an active non-terminal status
  useEffect(() => {
    if (!hasActiveJobs) return;
    const intervalId = window.setInterval(() => {
      void loadState(true);
    }, 15000);
    return () => window.clearInterval(intervalId);
  }, [hasActiveJobs, loadState]);

  const handleLockSession = useCallback(() => {
    setPassphrase("");
    setUnlocked(false);
    setAuthError(null);
  }, []);

  const handleAuthError = useCallback((err: unknown) => {
    const summary = formatTrackBErrorAr(err, "فشل التحقق من رمز الحماية.");
    setAuthError(summary);
    if (summary.isAuthError || summary.isConfigError) {
      setPassphrase("");
      setUnlocked(false);
    }
    if (summary.isLockout && summary.retryAfterSec) {
      setLockoutRemainingSec(summary.retryAfterSec);
    }
  }, []);

  const handleUnlock = useCallback(
    async (candidatePin: string): Promise<boolean> => {
      setUnlockBusy(true);
      setAuthError(null);
      try {
        await verifyTrackBPassphrase(candidatePin);
        setPassphrase(candidatePin);
        setUnlocked(true);
        setLockoutRemainingSec(0);
        return true;
      } catch (err) {
        handleAuthError(err);
        return false;
      } finally {
        setUnlockBusy(false);
      }
    },
    [handleAuthError],
  );

  const handleTopicChange = (nextTopic: string) => {
    setTopic(nextTopic);
    if (!slugManuallyEdited) {
      setEpisodeSlug(slugifyTopicToEpisodeSlug(nextTopic));
    }
  };

  const handleSlugChange = (rawSlug: string) => {
    setSlugManuallyEdited(true);
    setEpisodeSlug(rawSlug.toLowerCase().replace(/\s+/g, "-"));
  };

  const handleAutoRegenerateSlug = () => {
    setSlugManuallyEdited(false);
    setEpisodeSlug(slugifyTopicToEpisodeSlug(topic));
  };

  const applyMvpPreset = () => {
    setTargetDurationSec(105);
    setVoiceEngine("ab_compare");
  };

  const applyFullDocPreset = () => {
    setTargetDurationSec(600);
    setVoiceEngine("kokoro");
  };

  const trimmedTopic = topic.replace(/\s+/g, " ").trim();
  const topicValid =
    trimmedTopic.length >= 5 &&
    trimmedTopic.length <= 240 &&
    !/[\x00-\x1f\x7f]/.test(trimmedTopic);
  const slugValid = isValidTrackBSlug(episodeSlug);
  const durationValid =
    Number.isInteger(targetDurationSec) &&
    targetDurationSec >= 60 &&
    targetDurationSec <= 900;

  const focusUnlockPanel = () => {
    unlockSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleProduceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchSuccess(null);
    setDispatchFailure(null);

    if (!unlocked || !passphrase) {
      focusUnlockPanel();
      return;
    }
    if (!topicValid || !slugValid || !durationValid) return;

    setSubmitting(true);
    try {
      const res = await produceTrackBEpisode(passphrase, {
        topic: trimmedTopic,
        episode_slug: episodeSlug,
        target_duration_sec: targetDurationSec,
        voice_engine: voiceEngine,
        whisper_model: whisperModel,
        dry_run_only: dryRunOnly,
      });

      if (res.episode) {
        const created = res.episode;
        setStateData((prev) => ({
          ...prev,
          episodes: [created, ...prev.episodes.filter((item) => item.slug !== created.slug)],
        }));
      }

      setDispatchSuccess(
        `تم إرسال الحلقة «${episodeSlug}» إلى GitHub Actions (${res.workflow || "track-b-render.yml"}) بنجاح ✓`,
      );
      setTopic("");
      setEpisodeSlug("");
      setSlugManuallyEdited(false);
      void loadState(true);
    } catch (err) {
      if (err instanceof TrackBApiError && err.episode) {
        const failedEp = err.episode;
        setStateData((prev) => ({
          ...prev,
          episodes: [failedEp, ...prev.episodes.filter((item) => item.slug !== failedEp.slug)],
        }));
      }
      const summary = formatTrackBErrorAr(err, "فشل إرسال طلب الإنتاج إلى GitHub Actions.");
      if (summary.isAuthError || (summary.isConfigError && /TRACK_B_ADMIN_PIN/i.test(summary.detail))) {
        handleAuthError(err);
      } else {
        setDispatchFailure({
          dispatchStatus: summary.dispatchStatus || "not_dispatched",
          detail: summary.detail,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCleanupDispatched = (slug: string) => {
    setPendingCleanupSlugs((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
    setDispatchSuccess(
      `تم إرسال أمر التنظيف للحلقة «${slug}» إلى track-b-cleanup.yml — اضغط "تحديث الحالات" بعد 30 ثانية لتأكيد الحذف.`,
    );
    void loadState(true);
  };

  return (
    <div dir="rtl" className="min-h-screen bg-[#0A0A0A] text-[#F3EFE6] pb-16">
      {/* Top Sticky Track-B Header */}
      <header className="sticky top-0 z-30 bg-[#0A0A0A]/95 backdrop-blur-md border-b border-[#C99A2E]/30">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#C99A2E]/25 to-[#B91C1C]/20 border border-[#C99A2E]/45 flex items-center justify-center shrink-0">
              <Clapperboard className="w-5 h-5 text-[#C99A2E]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-lg sm:text-xl font-bold text-[#F3EFE6]">
                  استوديو Track-B • الوثائقيات الإنجليزية 16:9
                </h1>
                <span
                  dir="ltr"
                  className="px-2 py-0.5 rounded-full bg-[#141311] border border-[#C99A2E]/40 text-[11px] font-mono text-[#C99A2E]"
                >
                  1920×1080 @ 30fps
                </span>
              </div>
              <p className="text-xs text-[#A3A3A3]">
                تحكم كامل بالإنتاج والتحميل والخزنة وحذف ذاكرة GitHub دون مغادرة الموقع
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadState(false)}
              disabled={loadingState}
              className="h-9 px-3 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingState ? "animate-spin text-[#C99A2E]" : ""}`}
              />
              <span>تحديث</span>
            </button>

            <button
              type="button"
              onClick={onBackToTrackA}
              className="h-9 px-3.5 rounded-xl bg-[#141311] border border-[#C99A2E]/45 hover:bg-[#C99A2E]/15 text-xs font-bold text-[#C99A2E] inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>العودة للاستوديو العربي (Track A)</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-5 space-y-6">
        {/* Environment Readiness Pills + Sub-Tabs */}
        <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-3 py-1 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 ${
                stateData.admin_pin_ready
                  ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-300"
                  : "bg-[#B91C1C]/20 border-[#B91C1C] text-red-200"
              }`}
            >
              {stateData.admin_pin_ready ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              <span>
                {stateData.admin_pin_ready ? "رمز الحماية مهيأ" : "TRACK_B_ADMIN_PIN غير مهيأ"}
              </span>
            </span>

            <span
              className={`px-3 py-1 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 ${
                stateData.github_ready
                  ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-300"
                  : "bg-[#B91C1C]/20 border-[#B91C1C] text-red-200"
              }`}
            >
              {stateData.github_ready ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              <span>
                {stateData.github_ready ? "GitHub Actions جاهز" : "GITHUB_TOKEN غير مهيأ"}
              </span>
            </span>

            <span
              className={`px-3 py-1 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 ${
                stateData.vault_configured
                  ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-300"
                  : "bg-[#141311] border-white/15 text-[#A3A3A3]"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {stateData.vault_configured
                  ? "خزنة المفاتيح البديلة مفعّلة"
                  : "الخزنة البديلة فارغة/متوقفة"}
              </span>
            </span>
          </div>

          {/* Sub-Tabs */}
          <div className="inline-flex p-1 rounded-xl bg-[#141311] border border-white/10 self-start">
            <button
              type="button"
              onClick={() => setSubTab("studio")}
              className={`h-9 px-4 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
                subTab === "studio"
                  ? "bg-[#C99A2E] text-[#0A0A0A]"
                  : "text-[#F3EFE6]/80 hover:text-[#F3EFE6]"
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>الاستوديو والحلقات</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab("vault")}
              className={`h-9 px-4 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
                subTab === "vault"
                  ? "bg-[#C99A2E] text-[#0A0A0A]"
                  : "text-[#F3EFE6]/80 hover:text-[#F3EFE6]"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>خزنة المفاتيح البديلة</span>
            </button>
          </div>
        </section>

        {fetchError ? (
          <div className="p-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100 flex items-center justify-between gap-2">
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => void loadState(false)}
              className="text-[#C99A2E] font-bold cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : null}

        {subTab === "vault" ? (
          <TrackBVaultPanel
            passphrase={passphrase}
            unlocked={unlocked}
            adminPinReady={stateData.admin_pin_ready}
            vaultConfigured={stateData.vault_configured}
            unlockBusy={unlockBusy}
            authError={authError}
            lockoutRemainingSec={lockoutRemainingSec}
            onUnlock={handleUnlock}
            onLockSession={handleLockSession}
            onAuthError={handleAuthError}
            onVaultChanged={() => void loadState(true)}
          />
        ) : (
          <div className="space-y-6">
            {/* Passphrase Session Unlock / Lock Bar */}
            <div ref={unlockSectionRef}>
              <TrackBPassphrasePanel
                unlocked={unlocked}
                adminPinReady={stateData.admin_pin_ready}
                unlockBusy={unlockBusy}
                authError={authError}
                lockoutRemainingSec={lockoutRemainingSec}
                onUnlock={handleUnlock}
                onLockSession={handleLockSession}
                compact
              />
            </div>

            {/* Dispatch Success Notice */}
            {dispatchSuccess ? (
              <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/45 text-sm text-emerald-100 flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{dispatchSuccess}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setDispatchSuccess(null)}
                  className="text-xs text-[#C99A2E] font-bold cursor-pointer shrink-0"
                >
                  إخفاء
                </button>
              </div>
            ) : null}

            {/* Dedicated Dispatch Failure Box (explicitly separated from pipeline render errors) */}
            {dispatchFailure ? (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/70 text-xs text-amber-100 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-sm">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>
                      فشل إرسال أمر الإنتاج إلى GitHub Actions ({dispatchFailure.dispatchStatus})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDispatchFailure(null)}
                    className="text-[#C99A2E] font-bold cursor-pointer"
                  >
                    إخفاء
                  </button>
                </div>
                <p className="text-amber-100/90 leading-relaxed">{dispatchFailure.detail}</p>
              </div>
            ) : null}

            {/* Track-B Production Form */}
            <form
              onSubmit={(e) => void handleProduceSubmit(e)}
              className="rounded-2xl bg-[#141311] border border-[#C99A2E]/35 p-5 sm:p-6 space-y-5 shadow-2xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C99A2E]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>إطلاق حلقة جديدة عبر GitHub Actions</span>
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6]">
                    نموذج إنتاج وثائقي إنجليزي 16:9
                  </h2>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={applyMvpPreset}
                    className={`h-10 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                      targetDurationSec === 105 && voiceEngine === "ab_compare"
                        ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                        : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/85 hover:border-[#C99A2E]/50"
                    }`}
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>اختبار MVP (90–120 ثانية)</span>
                  </button>

                  <button
                    type="button"
                    onClick={applyFullDocPreset}
                    className={`h-10 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                      targetDurationSec === 600 && voiceEngine === "kokoro"
                        ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                        : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/85 hover:border-[#C99A2E]/50"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>وثائقي كامل (10 دقائق)</span>
                  </button>
                </div>
              </div>

              {/* Topic & Auto-Slugified Kebab-Case Slug */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 space-y-1.5">
                  <label className="block text-xs font-bold text-[#F3EFE6]">
                    موضوع الوثائقي بالإنجليزية (<span dir="ltr">topic</span>)
                  </label>
                  <textarea
                    rows={3}
                    dir="ltr"
                    value={topic}
                    onChange={(e) => handleTopicChange(e.target.value)}
                    placeholder="e.g. Why Modern Stoicism Backfires Under High-Pressure Burnout"
                    className={`w-full p-3.5 rounded-xl bg-[#0A0A0A] border text-sm text-[#F3EFE6] text-left placeholder:text-[#A3A3A3]/45 outline-none resize-y ${
                      topic.length > 0 && !topicValid
                        ? "border-[#B91C1C]"
                        : "border-white/15 focus:border-[#C99A2E]"
                    }`}
                  />
                  <div className="flex items-center justify-between text-[11px] text-[#A3A3A3]">
                    <span>اكتب الفكرة أو العنوان التحليلي باللغة الإنجليزية (5–240 حرفاً).</span>
                    <span dir="ltr" className="font-mono">
                      {trimmedTopic.length}/240
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-bold text-[#F3EFE6]">
                      معرّف الحلقة (<span dir="ltr">episode_slug</span>)
                    </label>
                    <button
                      type="button"
                      onClick={handleAutoRegenerateSlug}
                      className="text-[11px] font-bold text-[#C99A2E] hover:underline cursor-pointer"
                    >
                      توليد تلقائي من الموضوع
                    </button>
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    value={episodeSlug}
                    onChange={(e) => handleSlugChange(e.target.value)}
                    placeholder="why-modern-stoicism-backfires"
                    className={`w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border font-mono text-sm text-[#F3EFE6] text-left outline-none ${
                      episodeSlug.length > 0 && !slugValid
                        ? "border-[#B91C1C]"
                        : "border-white/15 focus:border-[#C99A2E]"
                    }`}
                  />
                  <p
                    className={`text-[11px] ${
                      episodeSlug.length > 0 && !slugValid
                        ? "text-red-300 font-semibold"
                        : "text-[#A3A3A3]"
                    }`}
                  >
                    {episodeSlug.length > 0 && !slugValid
                      ? "غير صالح: يجب أن يطابق ^[a-z0-9]+(?:-[a-z0-9]+)*$ بطول 2–80 حرفاً."
                      : "kebab-case إنجليزي فريد — يُستخدم أيضاً لاسم ملف MP4 ووسم Release."}
                  </p>
                </div>
              </div>

              {/* Controls Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#F3EFE6]">
                    المدة المستهدفة (60–900 ثانية)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={60}
                    max={900}
                    step={5}
                    value={targetDurationSec}
                    onChange={(e) => setTargetDurationSec(Number(e.target.value))}
                    className={`w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border font-mono text-sm text-[#F3EFE6] outline-none ${
                      !durationValid
                        ? "border-[#B91C1C]"
                        : "border-white/15 focus:border-[#C99A2E]"
                    }`}
                  />
                  <p className="text-[11px] text-[#A3A3A3]">
                    {durationValid
                      ? `${Math.floor(targetDurationSec / 60)} د ${targetDurationSec % 60} ث`
                      : "يجب أن تكون المدة عدداً صحيحاً بين 60 و900."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-[#C99A2E]" />
                    <span>محرك الصوت (Voice Engine)</span>
                  </label>
                  <select
                    dir="ltr"
                    value={voiceEngine}
                    onChange={(e) => setVoiceEngine(e.target.value as TrackBVoiceEngine)}
                    className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
                  >
                    <option value="ab_compare">ab_compare (Kokoro + Edge Andrew)</option>
                    <option value="kokoro">kokoro (Kokoro-82M Default)</option>
                    <option value="edge_andrew">edge_andrew (Edge Andrew Neural)</option>
                  </select>
                  <p className="text-[11px] text-[#A3A3A3]">
                    وضع <code dir="ltr">ab_compare</code> يرفق ملفّي WAV للمقارنة.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#C99A2E]" />
                    <span>نموذج المزامنة (Whisper)</span>
                  </label>
                  <select
                    dir="ltr"
                    value={whisperModel}
                    onChange={(e) => setWhisperModel(e.target.value as TrackBWhisperModel)}
                    className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
                  >
                    <option value="small.en">small.en (أدق مزامنة)</option>
                    <option value="base.en">base.en (أسرع)</option>
                  </select>
                </div>

                <div className="flex items-center">
                  <label className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E]/45 flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={dryRunOnly}
                      onChange={(e) => setDryRunOnly(e.target.checked)}
                      className="w-4 h-4 mt-0.5 accent-[#C99A2E] rounded cursor-pointer shrink-0"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-xs font-bold text-[#F3EFE6]">
                        تشغيل تجريبي فقط (<span dir="ltr">dry_run_only</span>)
                      </span>
                      <span className="block text-[11px] text-[#A3A3A3]">
                        يتخطى مصفوفة Remotion ويصدر معاينة 640×360 سريعاً.
                      </span>
                    </div>
                  </label>
                </div>
              </div>

              {/* Submit Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                <div className="text-xs text-[#A3A3A3]">
                  {!unlocked ? (
                    <span className="text-amber-200 font-semibold">
                      أدخل رمز الحماية في الأعلى لفتح الإرسال إلى GitHub Actions.
                    </span>
                  ) : !stateData.github_ready ? (
                    <span className="text-red-300 font-semibold">
                      تحذير: GITHUB_TOKEN غير مهيأ على Cloudflare Pages.
                    </span>
                  ) : (
                    <span>جاهز للإرسال إلى workflow <code dir="ltr">track-b-render.yml</code></span>
                  )}
                </div>

                {!unlocked ? (
                  <button
                    type="button"
                    onClick={focusUnlockPanel}
                    className="h-12 px-6 rounded-xl bg-[#0A0A0A] border border-[#C99A2E] text-[#C99A2E] text-sm font-extrabold flex items-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>افتح الجلسة أولاً لإطلاق الإنتاج</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={submitting || !topicValid || !slugValid || !durationValid}
                    className="h-12 px-6 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#d9aa38] hover:brightness-110 disabled:opacity-50 text-[#0A0A0A] text-sm font-extrabold flex items-center gap-2 shadow-xl cursor-pointer transition"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>جاري إرسال الأمر إلى GitHub...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4" />
                        <span>
                          {dryRunOnly
                            ? "إطلاق المعاينة السريعة (Dry-Run)"
                            : "بدء إنتاج الحلقة (16:9 Render)"}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>

            {/* Episode List */}
            <TrackBEpisodeList
              episodes={stateData.episodes}
              loading={loadingState}
              isPolling={hasActiveJobs}
              passphrase={passphrase}
              unlocked={unlocked}
              pendingCleanupSlugs={pendingCleanupSlugs}
              onRefresh={() => void loadState(false)}
              onCleanupDispatched={handleCleanupDispatched}
              onAuthError={handleAuthError}
              onRequestUnlockFocus={focusUnlockPanel}
            />
          </div>
        )}
      </main>
    </div>
  );
};
