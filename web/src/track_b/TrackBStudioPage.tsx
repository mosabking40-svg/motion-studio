import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  Settings2,
  Unlock,
  X,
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
  type TrackBVoiceEngine,
  type TrackBWhisperModel,
  TrackBApiError,
  clearSavedTrackBPin,
  fetchTrackBAnalyticsReviews,
  fetchTrackBChannels,
  fetchTrackBProposals,
  fetchTrackBState,
  formatLockoutDurationAr,
  formatTrackBErrorAr,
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
  const [pinModalOpen, setPinModalOpen] = useState(false);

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
  const [autoProducing, setAutoProducing] = useState(false);
  const [autoProduceStep, setAutoProduceStep] = useState<string | null>(null);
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

  // Modal Escape key & PIN input focus
  useEffect(() => {
    if (!pinModalOpen) return;
    if (!unlocked) {
      const timer = window.setTimeout(() => {
        pinInputRef.current?.focus();
      }, 50);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !unlockBusy) setPinModalOpen(false);
      };
      window.addEventListener("keydown", onKey);
      return () => {
        window.clearTimeout(timer);
        window.removeEventListener("keydown", onKey);
      };
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !unlockBusy) setPinModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinModalOpen, unlocked, unlockBusy]);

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
      const summary = formatTrackBErrorAr(err, "تعذر جلب حالة الاستوديو.");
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
    setPinModalOpen(true);
  }, []);

  const handlePinModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinDraft || unlockBusy || lockoutRemainingSec > 0) return;
    const ok = await handleUnlock(pinDraft);
    if (ok) {
      setPinModalOpen(false);
    }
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
      const summary = formatTrackBErrorAr(err, "تعذر توليد مقترح جديد.");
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
        `تم إطلاق إنتاج الحلقة «${res.episode?.topic || payload.topic || payload.episode_slug}» بنجاح`,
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

  const handleOneClickAutoProduce = async (options?: {
    optionalSeed?: string;
    whisperModel?: TrackBWhisperModel;
    dryRunOnly?: boolean;
  }): Promise<boolean> => {
    if (!activeChannel) return false;
    if (!unlocked || !passphrase) {
      focusUnlockBar();
      return false;
    }

    setAutoProducing(true);
    setAutoProduceStep("جاري اختيار الفكرة والغلاف...");
    setProposalError(null);
    setDispatchSuccess(null);
    setDispatchFailure(null);

    try {
      const propRes = await proposeTrackBEpisode(passphrase, {
        channel_id: activeChannel.id,
        optional_seed: options?.optionalSeed?.trim() || "",
      });
      const proposal = propRes.proposal;
      if (!proposal) {
        throw new Error("تعذر اختيار موضوع جاهز للحلقة.");
      }

      setAutoProduceStep("جاري الإرسال للرندر السحابي...");
      const channelVoice = (activeChannel.default_voice_engine || "kokoro") as TrackBVoiceEngine;
      const channelDuration = Number(activeChannel.default_target_duration_sec || 600);
      const prodRes = await produceTrackBEpisode(passphrase, {
        channel_id: activeChannel.id,
        channel_slug: activeChannel.slug,
        proposal_id: proposal.id,
        topic: proposal.topic,
        episode_slug: proposal.episode_slug,
        voice_engine: channelVoice,
        target_duration_sec: channelDuration,
        whisper_model: options?.whisperModel || "small.en",
        dry_run_only: Boolean(options?.dryRunOnly),
      });

      if (prodRes.episode) {
        const created = prodRes.episode;
        setStateData((prev) => ({
          ...prev,
          episodes: [created, ...prev.episodes.filter((item) => item.slug !== created.slug)],
        }));
      }
      setProposalsByChannelId((prev) => ({
        ...prev,
        [activeChannel.id]: null,
      }));
      setViewingUnassigned(false);
      setAutoProduceStep("تم الإرسال للرندر السحابي");
      setDispatchSuccess(
        `تم اختيار الفكرة وإرسال حلقة اليوتيوب «${prodRes.episode?.topic || proposal.topic}» مباشرةً للرندر السحابي ✓`,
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
      const summary = formatTrackBErrorAr(err, "تعذر إتمام الإنتاج التلقائي للحلقة.");
      if (
        summary.isAuthError ||
        (summary.isConfigError && /TRACK_B_ADMIN_PIN/i.test(summary.detail))
      ) {
        handleAuthError(err);
      } else if (
        summary.dispatchStatus === "dispatch_failed" ||
        summary.dispatchStatus === "not_dispatched"
      ) {
        setDispatchFailure({
          dispatchStatus: summary.dispatchStatus,
          detail: summary.detail,
        });
      } else {
        setProposalError(summary.detail);
      }
      return false;
    } finally {
      setAutoProducing(false);
      window.setTimeout(() => {
        setAutoProduceStep(null);
      }, 1600);
    }
  };

  const handleCleanupDispatched = (slug: string) => {
    setPendingCleanupSlugs((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
    setDispatchSuccess(
      `تم إرسال أمر حذف ملفات «${slug}» من GitHub — يتحدّث السجل خلال ثوانٍ.`,
    );
    void loadState(true);
  };

  const handleEpisodeDeleted = useCallback(
    (episodeId: string) => {
      setStateData((prev) => ({
        ...prev,
        episodes: prev.episodes.filter((ep) => ep.id !== episodeId),
      }));
      setReviewsByEpisodeId((prev) => {
        if (!(episodeId in prev)) return prev;
        const next = { ...prev };
        delete next[episodeId];
        return next;
      });
      void loadChannels();
    },
    [loadChannels],
  );

  const handleFailedEpisodesCleared = useCallback(
    (channelId: string, deletedIds?: string[]) => {
      const idSet =
        Array.isArray(deletedIds) && deletedIds.length > 0 ? new Set(deletedIds) : null;
      setStateData((prev) => ({
        ...prev,
        episodes: prev.episodes.filter((ep) => {
          if (idSet) return !idSet.has(ep.id);
          return !(ep.channel_id === channelId && ep.status === "failed");
        }),
      }));
      void loadChannels();
    },
    [loadChannels],
  );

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

  return (
    <div
      dir="rtl"
      style={{ fontFamily: "'IBM Plex Sans Arabic', system-ui, sans-serif" }}
      className="min-h-screen bg-[#09090B] text-[#F4F4F5] font-sans antialiased pb-20"
    >
      {/* Single-Row Minimalist Studio Header */}
      <header className="sticky top-0 z-30 bg-[#09090B]/90 backdrop-blur-md border-b border-white/[0.06]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Borderless Channel Tabs + Ghost "+" Button */}
          <nav
            aria-label="قنوات الاستوديو"
            className="flex items-center gap-1 overflow-x-auto min-w-0 h-full"
          >
            {channels.map((ch) => {
              const selected = !viewingUnassigned && activeChannel?.id === ch.id;
              const accent = ch.color_palette?.primary || "#C8A97E";
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setViewingUnassigned(false);
                    setActiveChannelId(ch.id);
                    setProposalError(null);
                  }}
                  className={`relative h-14 px-3 text-xs font-medium inline-flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                    selected
                      ? "text-[#F4F4F5]"
                      : "text-[#8A8A93] hover:text-[#F4F4F5]"
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: accent }}
                  />
                  <span dir="ltr" className="truncate max-w-[160px]">
                    {ch.name}
                  </span>
                  {selected ? (
                    <span
                      className="absolute bottom-0 inset-x-2 h-[1.5px] rounded-full"
                      style={{ backgroundColor: accent }}
                    />
                  ) : null}
                </button>
              );
            })}

            {unassignedEpisodes.length > 0 ? (
              <button
                type="button"
                onClick={() => setViewingUnassigned(true)}
                className={`relative h-14 px-3 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  viewingUnassigned
                    ? "text-[#F4F4F5]"
                    : "text-[#8A8A93] hover:text-[#F4F4F5]"
                }`}
              >
                <span>حلقات سابقة ({unassignedEpisodes.length})</span>
                {viewingUnassigned ? (
                  <span className="absolute bottom-0 inset-x-2 h-[1.5px] rounded-full bg-[#F4F4F5]" />
                ) : null}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setNewChannelOpen(true)}
              title="إضافة قناة جديدة"
              aria-label="إضافة قناة جديدة"
              className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </nav>

          {/* Opposite Side: Lightweight Ghost Icon Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setPinModalOpen(true)}
              title={
                autoUnlocking
                  ? "جاري التحقق من الجلسة..."
                  : unlocked
                    ? "الجلسة مفتوحة"
                    : "فتح الجلسة برمز الحماية"
              }
              aria-label={unlocked ? "إدارة قفل الجلسة" : "فتح الجلسة"}
              className="relative h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              {autoUnlocking ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : unlocked ? (
                <Unlock className="w-4 h-4" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              {unlocked && !autoUnlocking ? (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400/80" />
              ) : null}
            </button>

            {activeChannel ? (
              <button
                type="button"
                onClick={() => setChannelSettingsOpen(true)}
                title="إعدادات القناة"
                aria-label="إعدادات القناة"
                className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <Settings2 className="w-4 h-4" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={onBackToTrackA}
              title="العودة للاستوديو العربي"
              aria-label="العودة للاستوديو العربي"
              className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 sm:pt-10 space-y-10">
        {fetchError ? (
          <div className="p-3.5 rounded-xl bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-center justify-between gap-3">
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => void refreshAll(false)}
              className="text-[#F4F4F5] hover:underline font-medium cursor-pointer shrink-0"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : null}

        {dispatchSuccess ? (
          <div className="p-3.5 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/20 text-xs sm:text-sm text-emerald-200/90 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400/90 shrink-0" />
              <span>{dispatchSuccess}</span>
            </span>
            <button
              type="button"
              onClick={() => setDispatchSuccess(null)}
              className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer shrink-0 transition-colors"
            >
              إخفاء
            </button>
          </div>
        ) : null}

        {dispatchFailure ? (
          <div className="p-4 rounded-xl bg-amber-500/[0.08] border border-amber-500/20 text-xs text-amber-100/90 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-300/90 shrink-0" />
                <span>فشل إرسال أمر الإنتاج إلى GitHub Actions</span>
              </div>
              <button
                type="button"
                onClick={() => setDispatchFailure(null)}
                className="text-xs text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer transition-colors"
              >
                إخفاء
              </button>
            </div>
            <p className="text-amber-100/80 leading-relaxed">{dispatchFailure.detail}</p>
          </div>
        ) : null}

        {/* Active Channel Hero Command Bar & Proposal Preview */}
        {!viewingUnassigned ? (
          loadingState && channels.length === 0 ? (
            <div className="rounded-xl bg-[#111114] border border-white/[0.06] py-14 flex items-center justify-center gap-2.5 text-sm text-[#8A8A93]">
              <Loader2 className="w-4 h-4 animate-spin text-[#F4F4F5]" />
              <span>جاري تحميل استوديو القنوات...</span>
            </div>
          ) : activeChannel ? (
            <TrackBProposalCard
              channel={activeChannel}
              proposal={proposalsByChannelId[activeChannel.id] ?? null}
              loadingProposal={loadingProposal}
              proposing={proposing}
              launching={launching}
              autoProducing={autoProducing}
              autoProduceStep={autoProduceStep}
              unlocked={unlocked}
              githubReady={stateData.github_ready}
              proposalError={proposalError}
              onOneClickAutoProduce={handleOneClickAutoProduce}
              onGenerateProposal={(seed) => void handleGenerateProposal(seed)}
              onLaunchEpisode={handleLaunchEpisode}
              onOpenChannelSettings={() => setChannelSettingsOpen(true)}
              onRequestUnlockFocus={focusUnlockBar}
            />
          ) : (
            <div className="rounded-xl bg-[#111114] border border-white/[0.06] py-14 px-6 text-center space-y-3">
              <p className="text-base font-semibold text-[#F4F4F5]">
                لا توجد قنوات مضافة بعد
              </p>
              <p className="text-xs text-[#8A8A93] leading-relaxed">
                أنشئ أول قناة ليصبح لديك مساحة عمل مستقلة لاقتراح الأفكار ومتابعة الإنتاج.
              </p>
              <button
                type="button"
                onClick={() => setNewChannelOpen(true)}
                className="h-9 px-4 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
          activeChannelId={!viewingUnassigned && activeChannel ? activeChannel.id : null}
          pendingCleanupSlugs={pendingCleanupSlugs}
          reviewsByEpisodeId={reviewsByEpisodeId}
          onRefresh={() => void refreshAll(false)}
          onCleanupDispatched={handleCleanupDispatched}
          onEpisodeDeleted={handleEpisodeDeleted}
          onFailedEpisodesCleared={handleFailedEpisodesCleared}
          onAuthError={handleAuthError}
          onRequestUnlockFocus={focusUnlockBar}
          onOpenAnalytics={(ep) => setAnalyticsEpisode(ep)}
        />
      </main>

      {/* Minimal Centered PIN Lock / Unlock Modal */}
      {pinModalOpen ? (
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !unlockBusy) setPinModalOpen(false);
          }}
        >
          <div className="w-full max-w-sm rounded-xl bg-[#111114] border border-white/[0.06] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {unlocked ? (
                  <span className="w-2 h-2 rounded-full bg-emerald-400/80 shrink-0" />
                ) : (
                  <Lock className="w-4 h-4 text-[#8A8A93]" />
                )}
                <h2 className="text-sm font-semibold text-[#F4F4F5]">
                  {unlocked ? "حالة الجلسة" : "فتح الجلسة"}
                </h2>
              </div>
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => setPinModalOpen(false)}
                aria-label="إغلاق"
                className="w-7 h-7 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {unlocked ? (
              <div className="space-y-4">
                <p className="text-xs text-[#8A8A93] leading-relaxed">
                  الجلسة مفتوحة ومفعّلة على هذا الجهاز. يمكنك قفلها في أي وقت.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleLockSession();
                      setPinModalOpen(false);
                    }}
                    className="flex-1 h-9 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.06] text-xs font-medium text-[#F4F4F5] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5 text-[#8A8A93]" />
                    <span>قفل الجلسة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPinModalOpen(false)}
                    className="h-9 px-4 rounded-lg text-xs font-medium text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] cursor-pointer transition-colors"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handlePinModalSubmit(e)} className="space-y-4">
                {!stateData.admin_pin_ready && !loadingState ? (
                  <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 leading-relaxed">
                    رمز الحماية الإداري غير مضبوط على الخادم حالياً.
                  </div>
                ) : null}

                {lockoutRemainingSec > 0 ? (
                  <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 leading-relaxed">
                    تم قفل المصادقة مؤقتاً — المتبقي:{" "}
                    <strong className="text-[#F4F4F5]">
                      {formatLockoutDurationAr(lockoutRemainingSec)}
                    </strong>
                  </div>
                ) : authError ? (
                  <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 leading-relaxed">
                    {authError.detail}
                  </div>
                ) : null}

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
                    placeholder="أدخل رمز الحماية..."
                    className="w-full h-10 pl-10 pr-3.5 rounded-lg bg-[#09090B] border border-white/[0.08] focus:border-white/25 text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/50 font-mono outline-none disabled:opacity-50 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    aria-label={showPin ? "إخفاء الرمز" : "إظهار الرمز"}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8A8A93] hover:text-[#F4F4F5] cursor-pointer transition-colors"
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {pinDraft.length > 0 && pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH ? (
                  <p className="text-[11px] text-[#8A8A93]">
                    الحد الأدنى {TRACK_B_MIN_PASSPHRASE_LENGTH} حرفاً (الحالي:{" "}
                    {pinDraft.trim().length}).
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={
                    unlockBusy ||
                    lockoutRemainingSec > 0 ||
                    pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH
                  }
                  className="w-full h-10 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  {unlockBusy ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>جاري التحقق...</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      <span>فتح الجلسة</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}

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
        onRequestUnlock={() => setPinModalOpen(true)}
      />

      <TrackBChannelSettingsDrawer
        open={channelSettingsOpen}
        channel={activeChannel}
        vaultConfigured={stateData.vault_configured}
        onClose={() => setChannelSettingsOpen(false)}
        onUpdated={(updated) => {
          setChannels((prev) =>
            prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)),
          );
        }}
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
        onRequestUnlock={() => setPinModalOpen(true)}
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
