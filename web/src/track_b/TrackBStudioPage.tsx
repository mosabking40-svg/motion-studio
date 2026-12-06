import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import {
  TRACK_B_MIN_PASSPHRASE_LENGTH,
  type TrackBActionsStateResponse,
  type TrackBAnalyticsReview,
  type TrackBChannelProfile,
  type TrackBEpisode,
  type TrackBErrorSummary,
  type TrackBProducePayload,
  type TrackBProposal,
  TrackBApiError,
  clearSavedTrackBPin,
  fetchTrackBAnalyticsReviews,
  fetchTrackBChannels,
  fetchTrackBProposals,
  fetchTrackBState,
  formatLockoutDurationAr,
  formatTrackBErrorAr,
  getActiveLearnedRulesList,
  isTrackBEpisodeActive,
  loadSavedTrackBPin,
  produceTrackBEpisode,
  proposeTrackBEpisode,
  saveTrackBPin,
  verifyTrackBPassphrase,
} from "./api";
import { TrackBAnalyticsModal } from "./TrackBAnalyticsWidget";
import {
  TrackBChannelSettingsDrawer,
  TrackBNewChannelModal,
  TrackBVaultDrawer,
} from "./TrackBChannelDrawers";
import { TrackBEpisodeList } from "./TrackBEpisodeList";
import { TrackBProposalCard } from "./TrackBProposalCard";

interface TrackBStudioPageProps {
  onBackToTrackA: () => void;
}

function pickDisplayReview(reviews: TrackBAnalyticsReview[]): TrackBAnalyticsReview | null {
  if (!Array.isArray(reviews) || reviews.length === 0) return null;
  return (
    reviews.find((r) => r.status === "pending_review") ||
    reviews.find((r) => r.status === "approved") ||
    reviews[0] ||
    null
  );
}

export const TrackBStudioPage: React.FC<TrackBStudioPageProps> = ({
  onBackToTrackA,
}) => {
  // Persisted per-device PIN unlock (stored in localStorage under track_b_saved_pin)
  const [passphrase, setPassphrase] = useState<string>("");
  const [pinDraft, setPinDraft] = useState<string>("");
  const [showPin, setShowPin] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [autoUnlocking, setAutoUnlocking] = useState<boolean>(() => {
    const saved = loadSavedTrackBPin();
    return saved.trim().length >= TRACK_B_MIN_PASSPHRASE_LENGTH;
  });
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [authError, setAuthError] = useState<TrackBErrorSummary | null>(null);
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState<number>(0);

  // Studio & Channels state
  const [stateData, setStateData] = useState<TrackBActionsStateResponse>({
    ok: true,
    episodes: [],
    vault_configured: false,
    admin_pin_ready: false,
    github_ready: false,
  });
  const [channels, setChannels] = useState<TrackBChannelProfile[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>("");
  const [viewingUnassigned, setViewingUnassigned] = useState(false);
  const [loadingState, setLoadingState] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Per-channel proposals cache & generation state
  const [proposalsByChannelId, setProposalsByChannelId] = useState<
    Record<string, TrackBProposal | null>
  >({});
  const [loadingProposal, setLoadingProposal] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [proposalError, setProposalError] = useState<string | null>(null);

  // Episode production & cleanup state
  const [launching, setLaunching] = useState(false);
  const [dispatchSuccess, setDispatchSuccess] = useState<string | null>(null);
  const [dispatchFailure, setDispatchFailure] = useState<{
    dispatchStatus: string;
    detail: string;
  } | null>(null);
  const [pendingCleanupSlugs, setPendingCleanupSlugs] = useState<string[]>([]);

  // Drawers & Modals
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [channelSettingsOpen, setChannelSettingsOpen] = useState(false);
  const [vaultDrawerOpen, setVaultDrawerOpen] = useState(false);
  const [analyticsEpisode, setAnalyticsEpisode] = useState<TrackBEpisode | null>(null);

  // Saved 48h analytics reviews cache keyed by episode_id
  const [reviewsByEpisodeId, setReviewsByEpisodeId] = useState<
    Record<string, TrackBAnalyticsReview | null>
  >({});
  const fetchedReviewIdsRef = useRef<Set<string>>(new Set());

  const pinInputRef = useRef<HTMLInputElement | null>(null);

  // Live countdown ticker for 429 lockout
  useEffect(() => {
    if (lockoutRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutRemainingSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutRemainingSec]);

  const loadChannels = useCallback(async () => {
    try {
      const list = await fetchTrackBChannels();
      setChannels(list);
      setActiveChannelId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id || "";
      });
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر جلب قائمة القنوات.");
      setFetchError((prev) => prev || summary.detail);
    }
  }, []);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) setLoadingState(true);
    if (!silent) setFetchError(null);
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
      if (!silent) setFetchError(summary.detail);
    } finally {
      if (!silent) setLoadingState(false);
    }
  }, []);

  const refreshAll = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoadingState(true);
        setFetchError(null);
        fetchedReviewIdsRef.current.clear();
      }
      await Promise.all([loadState(true), loadChannels()]);
      if (!silent) setLoadingState(false);
    },
    [loadState, loadChannels],
  );

  useEffect(() => {
    void refreshAll(false);
  }, [refreshAll]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || channels[0] || null,
    [channels, activeChannelId],
  );

  // Load pending proposal for the active channel on channel switch
  useEffect(() => {
    if (!activeChannel) return;
    const channelId = activeChannel.id;
    setProposalError(null);

    if (channelId in proposalsByChannelId) return;

    let cancelled = false;
    setLoadingProposal(true);
    fetchTrackBProposals(channelId)
      .then((list) => {
        if (cancelled) return;
        const latestPending =
          list.find((p) => p.status === "pending_approval") || null;
        setProposalsByChannelId((prev) => ({
          ...prev,
          [channelId]: latestPending,
        }));
      })
      .catch(() => {
        if (!cancelled) {
          setProposalsByChannelId((prev) => ({
            ...prev,
            [channelId]: null,
          }));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProposal(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeChannel, proposalsByChannelId]);

  const unassignedEpisodes = useMemo(
    () => stateData.episodes.filter((ep) => !ep.channel_id),
    [stateData.episodes],
  );

  const displayedEpisodes = useMemo(() => {
    if (viewingUnassigned) return unassignedEpisodes;
    if (!activeChannel) return stateData.episodes;
    return stateData.episodes.filter((ep) => ep.channel_id === activeChannel.id);
  }, [viewingUnassigned, unassignedEpisodes, activeChannel, stateData.episodes]);

  // Fetch saved 48h analytics reviews via GET /api/track-b/analytics?episode_id=...
  useEffect(() => {
    const completedToFetch = displayedEpisodes.filter(
      (ep) =>
        (ep.status === "ready" || ep.status === "dry_run_ready") &&
        ep.id &&
        !fetchedReviewIdsRef.current.has(ep.id),
    );
    if (completedToFetch.length === 0) return;

    for (const ep of completedToFetch) {
      fetchedReviewIdsRef.current.add(ep.id);
      void fetchTrackBAnalyticsReviews({ episodeId: ep.id })
        .then((reviews) => {
          const picked = pickDisplayReview(reviews);
          setReviewsByEpisodeId((prev) => ({
            ...prev,
            [ep.id]: picked,
          }));
        })
        .catch(() => {
          // Leave unloaded softly if endpoint unavailable
        });
    }
  }, [displayedEpisodes]);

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
    clearSavedTrackBPin();
    setPassphrase("");
    setUnlocked(false);
    setAuthError(null);
  }, []);

  const handleAuthError = useCallback((err: unknown) => {
    const summary = formatTrackBErrorAr(err, "فشل التحقق من رمز الحماية.");
    setAuthError(summary);
    if (summary.status === 401 || summary.status === 403) {
      clearSavedTrackBPin();
    }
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
        saveTrackBPin(candidatePin);
        setPassphrase(candidatePin);
        setUnlocked(true);
        setLockoutRemainingSec(0);
        setPinDraft("");
        setShowPin(false);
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

  // Automatically restore and silently validate saved device PIN on mount/reload
  useEffect(() => {
    const savedPin = loadSavedTrackBPin();
    if (!savedPin || savedPin.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH) {
      if (savedPin) clearSavedTrackBPin();
      setAutoUnlocking(false);
      return;
    }

    let cancelled = false;
    setAutoUnlocking(true);
    verifyTrackBPassphrase(savedPin)
      .then(() => {
        if (cancelled) return;
        setPassphrase(savedPin);
        setUnlocked(true);
        setAuthError(null);
        setLockoutRemainingSec(0);
      })
      .catch((err) => {
        if (cancelled) return;
        handleAuthError(err);
      })
      .finally(() => {
        if (!cancelled) setAutoUnlocking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [handleAuthError]);

  const focusUnlockBar = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => {
      pinInputRef.current?.focus();
    }, 150);
  }, []);

  const handleHeaderUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinDraft || unlockBusy || lockoutRemainingSec > 0) return;
    await handleUnlock(pinDraft);
  };

  const handleGenerateProposal = async (optionalSeed: string) => {
    if (!activeChannel) return;
    if (!unlocked || !passphrase) {
      focusUnlockBar();
      return;
    }

    setProposing(true);
    setProposalError(null);
    setDispatchSuccess(null);
    setDispatchFailure(null);
    try {
      const res = await proposeTrackBEpisode(passphrase, {
        channel_id: activeChannel.id,
        optional_seed: optionalSeed,
      });
      if (res.proposal) {
        setProposalsByChannelId((prev) => ({
          ...prev,
          [activeChannel.id]: res.proposal!,
        }));
      }
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر توليد مقترح جديد عبر النقاد الثلاثة.");
      if (summary.isAuthError || summary.isConfigError) {
        handleAuthError(err);
      } else {
        setProposalError(summary.detail);
      }
    } finally {
      setProposing(false);
    }
  };

  const handleLaunchEpisode = async (payload: TrackBProducePayload): Promise<boolean> => {
    if (!unlocked || !passphrase) {
      focusUnlockBar();
      return false;
    }

    setLaunching(true);
    setDispatchSuccess(null);
    setDispatchFailure(null);
    setProposalError(null);
    try {
      const res = await produceTrackBEpisode(passphrase, payload);
      if (res.episode) {
        const created = res.episode;
        setStateData((prev) => ({
          ...prev,
          episodes: [created, ...prev.episodes.filter((item) => item.slug !== created.slug)],
        }));
      }
      if (payload.channel_id && payload.proposal_id) {
        setProposalsByChannelId((prev) => ({
          ...prev,
          [payload.channel_id!]: null,
        }));
      }
      setViewingUnassigned(false);
      setDispatchSuccess(
        `تم إطلاق إنتاج الحلقة «${res.episode?.topic || payload.topic || payload.episode_slug}» بنجاح 🚀`,
      );
      void refreshAll(true);
      return true;
    } catch (err) {
      if (err instanceof TrackBApiError && err.episode) {
        const failedEp = err.episode;
        setStateData((prev) => ({
          ...prev,
          episodes: [failedEp, ...prev.episodes.filter((item) => item.slug !== failedEp.slug)],
        }));
      }
      const summary = formatTrackBErrorAr(err, "فشل إرسال طلب الإنتاج إلى GitHub Actions.");
      if (
        summary.isAuthError ||
        (summary.isConfigError && /TRACK_B_ADMIN_PIN/i.test(summary.detail))
      ) {
        handleAuthError(err);
      } else {
        setDispatchFailure({
          dispatchStatus: summary.dispatchStatus || "not_dispatched",
          detail: summary.detail,
        });
      }
      return false;
    } finally {
      setLaunching(false);
    }
  };

  const handleCleanupDispatched = (slug: string) => {
    setPendingCleanupSlugs((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
    setDispatchSuccess(
      `تم إرسال أمر حذف ملفات «${slug}» من GitHub — يتحدّث السجل خلال ثوانٍ.`,
    );
    void loadState(true);
  };

  const handleReviewSaved = useCallback(
    (
      episodeId: string,
      review: TrackBAnalyticsReview,
      _learnedRulesCount?: number,
      _channelId?: string | null,
    ) => {
      setReviewsByEpisodeId((prev) => ({
        ...prev,
        [episodeId]: review,
      }));
      if (review.status === "approved") {
        void loadChannels();
      }
    },
    [loadChannels],
  );

  const activeLearnedRulesCount = activeChannel
    ? getActiveLearnedRulesList(activeChannel.learned_rules).length
    : 0;

  return (
    <div dir="rtl" className="min-h-screen bg-[#0A0A0A] text-[#F3EFE6] pb-16">
      {/* Top Studio Bar */}
      <header className="sticky top-0 z-30 bg-[#0A0A0A]/95 backdrop-blur-md border-b border-[#C99A2E]/25">
        <div className="max-w-6xl mx-auto px-4 py-3 space-y-2.5">
          {/* Row 1: Brand + Isolated Track-A Switcher + Compact Utilities */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-3">
              {/* Isolated Track-A Switcher */}
              <button
                type="button"
                onClick={onBackToTrackA}
                className="h-9 px-3.5 rounded-xl bg-[#141311] border border-[#C99A2E]/50 hover:bg-[#C99A2E]/15 text-xs font-extrabold text-[#C99A2E] inline-flex items-center gap-1.5 cursor-pointer transition shrink-0"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>العودة للاستوديو العربي (Track A)</span>
              </button>

              <span className="hidden sm:inline-block h-5 w-px bg-white/15" />

              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#C99A2E]/15 border border-[#C99A2E]/40 flex items-center justify-center shrink-0">
                  <Clapperboard className="w-4 h-4 text-[#C99A2E]" />
                </div>
                <div>
                  <h1 className="font-display text-base sm:text-lg font-bold text-[#F3EFE6] leading-tight">
                    استوديو القنوات الإنجليزية
                  </h1>
                </div>
              </div>
            </div>

            {/* Utility Controls & Compact Admin PIN Status */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Compact PIN Status / Inline Unlock */}
              {unlocked ? (
                <div className="h-9 px-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-xs font-bold text-emerald-300 inline-flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="hidden sm:inline">تم حفظ الدخول على هذا الجهاز</span>
                  <span className="sm:hidden">تم حفظ الدخول</span>
                  <button
                    type="button"
                    onClick={handleLockSession}
                    className="text-[11px] text-[#F3EFE6]/85 hover:text-[#C99A2E] inline-flex items-center gap-1 cursor-pointer border-r border-emerald-500/30 pr-2"
                  >
                    <Lock className="w-3 h-3" />
                    <span>قفل الجلسة</span>
                  </button>
                </div>
              ) : autoUnlocking ? (
                <div className="h-9 px-3 rounded-xl bg-[#141311] border border-[#C99A2E]/30 text-xs font-bold text-[#C99A2E] inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>جاري التحقق...</span>
                </div>
              ) : (
                <form
                  onSubmit={(e) => void handleHeaderUnlockSubmit(e)}
                  className="flex items-center gap-1.5"
                >
                  <div className="relative">
                    <input
                      ref={pinInputRef}
                      type={showPin ? "text" : "password"}
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      value={pinDraft}
                      onChange={(e) => setPinDraft(e.target.value)}
                      disabled={unlockBusy || lockoutRemainingSec > 0}
                      placeholder="رمز الحماية (16+)"
                      className="w-40 sm:w-48 h-9 pl-8 pr-2.5 rounded-xl bg-[#141311] border border-[#C99A2E]/40 focus:border-[#C99A2E] text-xs text-[#F3EFE6] font-mono outline-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((v) => !v)}
                      aria-label={showPin ? "إخفاء الرمز" : "إظهار الرمز"}
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
                    >
                      {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={
                      unlockBusy ||
                      lockoutRemainingSec > 0 ||
                      pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH
                    }
                    className="h-9 px-3 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    {unlockBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    <span>فتح</span>
                  </button>
                </form>
              )}

              {/* Channel Settings Drawer Trigger */}
              {activeChannel ? (
                <button
                  type="button"
                  onClick={() => setChannelSettingsOpen(true)}
                  className="h-9 px-3 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Settings2 className="w-3.5 h-3.5 text-[#C99A2E]" />
                  <span>إعدادات القناة</span>
                  {activeLearnedRulesCount > 0 ? (
                    <span className="px-1.5 py-0.2 rounded-full bg-[#C99A2E]/20 text-[#C99A2E] text-[10px] font-mono font-extrabold">
                      {activeLearnedRulesCount}
                    </span>
                  ) : null}
                </button>
              ) : null}

              {/* Refresh */}
              <button
                type="button"
                onClick={() => void refreshAll(false)}
                disabled={loadingState}
                aria-label="تحديث"
                className="h-9 w-9 rounded-xl bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-[#F3EFE6] inline-flex items-center justify-center cursor-pointer transition"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingState ? "animate-spin text-[#C99A2E]" : ""}`}
                />
              </button>
            </div>
          </div>

          {/* Compact Auth / Env Warning Line (shown only when relevant) */}
          {!stateData.admin_pin_ready && !loadingState ? (
            <div className="px-3 py-1.5 rounded-lg bg-[#B91C1C]/20 border border-[#B91C1C]/70 text-[11px] text-red-100 flex items-center gap-2">
              <ShieldAlert className="w-3.5 h-3.5 text-red-300 shrink-0" />
              <span>
                تنبيه: متغير <code dir="ltr">TRACK_B_ADMIN_PIN</code> غير مضبوط على Cloudflare Pages (16+ حرفاً).
              </span>
            </div>
          ) : lockoutRemainingSec > 0 ? (
            <div className="px-3 py-1.5 rounded-lg bg-[#B91C1C]/25 border border-[#B91C1C] text-[11px] text-red-100 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />
              <span>
                تم قفل المصادقة مؤقتاً — المتبقي:{" "}
                <strong className="text-[#C99A2E]">
                  {formatLockoutDurationAr(lockoutRemainingSec)}
                </strong>
              </span>
            </div>
          ) : authError ? (
            <div className="px-3 py-1.5 rounded-lg bg-[#B91C1C]/20 border border-[#B91C1C]/70 text-[11px] text-red-100 flex items-center justify-between gap-2">
              <span>{authError.detail}</span>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                className="text-[#C99A2E] font-bold cursor-pointer"
              >
                إخفاء
              </button>
            </div>
          ) : null}

          {/* Row 2: Horizontal Channel Studio Tabs + "+ قناة جديدة" */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 pt-0.5">
            {channels.map((ch) => {
              const selected = !viewingUnassigned && activeChannel?.id === ch.id;
              const accent = ch.color_palette?.primary || "#C99A2E";
              const epCount =
                typeof ch.episode_count === "number"
                  ? ch.episode_count
                  : stateData.episodes.filter((ep) => ep.channel_id === ch.id).length;

              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setViewingUnassigned(false);
                    setActiveChannelId(ch.id);
                    setProposalError(null);
                  }}
                  className={`h-9 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer transition ${
                    selected
                      ? "bg-[#141311] text-[#F3EFE6] shadow-md"
                      : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:text-[#F3EFE6] hover:border-white/25"
                  }`}
                  style={selected ? { borderColor: accent } : undefined}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: accent }}
                  />
                  <span dir="ltr">{ch.name}</span>
                  <span
                    dir="ltr"
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] ${
                      selected
                        ? "bg-white/10 text-[#F3EFE6]"
                        : "bg-white/5 text-[#A3A3A3]"
                    }`}
                  >
                    {epCount}
                  </span>
                </button>
              );
            })}

            {unassignedEpisodes.length > 0 ? (
              <button
                type="button"
                onClick={() => setViewingUnassigned(true)}
                className={`h-9 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                  viewingUnassigned
                    ? "bg-[#141311] border-[#C99A2E] text-[#C99A2E]"
                    : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:text-[#F3EFE6]"
                }`}
              >
                <span>حلقات سابقة ({unassignedEpisodes.length})</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setNewChannelOpen(true)}
              className="h-9 px-3.5 rounded-xl bg-[#141311] border border-dashed border-[#C99A2E]/45 hover:border-[#C99A2E] hover:bg-[#C99A2E]/10 text-xs font-extrabold text-[#C99A2E] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition"
            >
              <span>+ قناة جديدة</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        {fetchError ? (
          <div className="p-3.5 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100 flex items-center justify-between gap-2">
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => void refreshAll(false)}
              className="text-[#C99A2E] font-bold cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : null}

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

        {dispatchFailure ? (
          <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/70 text-xs text-amber-100 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <span>فشل إرسال أمر الإنتاج إلى GitHub Actions</span>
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

        {/* Active Channel 1-Click Guided Proposal Card */}
        {!viewingUnassigned ? (
          loadingState && channels.length === 0 ? (
            <div className="rounded-2xl bg-[#141311] border border-white/10 py-12 flex items-center justify-center gap-2.5 text-sm text-[#A3A3A3]">
              <Loader2 className="w-5 h-5 animate-spin text-[#C99A2E]" />
              <span>جاري تحميل استوديو القنوات...</span>
            </div>
          ) : activeChannel ? (
            <TrackBProposalCard
              channel={activeChannel}
              proposal={proposalsByChannelId[activeChannel.id] ?? null}
              loadingProposal={loadingProposal}
              proposing={proposing}
              launching={launching}
              unlocked={unlocked}
              githubReady={stateData.github_ready}
              proposalError={proposalError}
              onGenerateProposal={(seed) => void handleGenerateProposal(seed)}
              onLaunchEpisode={handleLaunchEpisode}
              onOpenChannelSettings={() => setChannelSettingsOpen(true)}
              onRequestUnlockFocus={focusUnlockBar}
            />
          ) : (
            <div className="rounded-2xl bg-[#141311] border border-dashed border-[#C99A2E]/40 py-12 px-5 text-center space-y-3">
              <p className="text-base font-bold text-[#F3EFE6]">
                لا توجد قنوات مضافة بعد
              </p>
              <p className="text-xs text-[#A3A3A3]">
                أنشئ أول قناة إنجليزية ليصبح لديك مساحة عمل مستقلة لاقتراح الأفكار ومتابعة الإنتاج.
              </p>
              <button
                type="button"
                onClick={() => setNewChannelOpen(true)}
                className="h-10 px-5 rounded-xl bg-[#C99A2E] text-[#0A0A0A] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>قناة جديدة</span>
              </button>
            </div>
          )
        ) : null}

        {/* Filtered Episode List */}
        <TrackBEpisodeList
          episodes={displayedEpisodes}
          loading={loadingState}
          isPolling={hasActiveJobs}
          passphrase={passphrase}
          unlocked={unlocked}
          pendingCleanupSlugs={pendingCleanupSlugs}
          reviewsByEpisodeId={reviewsByEpisodeId}
          onRefresh={() => void refreshAll(false)}
          onCleanupDispatched={handleCleanupDispatched}
          onAuthError={handleAuthError}
          onRequestUnlockFocus={focusUnlockBar}
          onOpenAnalytics={(ep) => setAnalyticsEpisode(ep)}
        />
      </main>

      {/* Modals & Slide-Over Drawers */}
      <TrackBNewChannelModal
        open={newChannelOpen}
        onClose={() => setNewChannelOpen(false)}
        onCreated={(created) => {
          setChannels((prev) => [...prev, created]);
          setActiveChannelId(created.id);
          setViewingUnassigned(false);
        }}
        passphrase={passphrase}
        unlocked={unlocked}
        adminPinReady={stateData.admin_pin_ready}
        unlockBusy={unlockBusy}
        authError={authError}
        lockoutRemainingSec={lockoutRemainingSec}
        onUnlock={handleUnlock}
        onLockSession={handleLockSession}
        onAuthError={handleAuthError}
      />

      <TrackBChannelSettingsDrawer
        open={channelSettingsOpen}
        channel={activeChannel}
        onClose={() => setChannelSettingsOpen(false)}
        onUpdated={(updated) => {
          setChannels((prev) =>
            prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)),
          );
        }}
        onOpenBackupVault={() => {
          setChannelSettingsOpen(false);
          setVaultDrawerOpen(true);
        }}
        passphrase={passphrase}
        unlocked={unlocked}
        adminPinReady={stateData.admin_pin_ready}
        unlockBusy={unlockBusy}
        authError={authError}
        lockoutRemainingSec={lockoutRemainingSec}
        onUnlock={handleUnlock}
        onLockSession={handleLockSession}
        onAuthError={handleAuthError}
      />

      <TrackBVaultDrawer
        open={vaultDrawerOpen}
        vaultConfigured={stateData.vault_configured}
        onClose={() => setVaultDrawerOpen(false)}
        onVaultChanged={() => void loadState(true)}
        passphrase={passphrase}
        unlocked={unlocked}
        adminPinReady={stateData.admin_pin_ready}
        unlockBusy={unlockBusy}
        authError={authError}
        lockoutRemainingSec={lockoutRemainingSec}
        onUnlock={handleUnlock}
        onLockSession={handleLockSession}
        onAuthError={handleAuthError}
      />

      <TrackBAnalyticsModal
        open={Boolean(analyticsEpisode)}
        episode={analyticsEpisode}
        fallbackChannelId={activeChannel?.id || null}
        existingReview={
          analyticsEpisode ? reviewsByEpisodeId[analyticsEpisode.id] || null : null
        }
        passphrase={passphrase}
        unlocked={unlocked}
        adminPinReady={stateData.admin_pin_ready}
        unlockBusy={unlockBusy}
        authError={authError}
        lockoutRemainingSec={lockoutRemainingSec}
        onUnlock={handleUnlock}
        onLockSession={handleLockSession}
        onAuthError={handleAuthError}
        onClose={() => setAnalyticsEpisode(null)}
        onReviewSaved={handleReviewSaved}
      />
    </div>
  );
};
