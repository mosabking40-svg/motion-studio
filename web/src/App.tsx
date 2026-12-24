import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { AlertTriangle, Film, Loader2 } from "lucide-react";
import { AtharNavBar } from "./components/AtharNavBar";
import { EpisodeFolderWorkspace } from "./components/EpisodeFolderWorkspace";
import { LoginScreen } from "./components/LoginScreen";
import { usePipelineFlags } from "./hooks/usePipelineFlags";
import { buildEpisodeSlug, formatNetworkErrorAr } from "./lib/arabic";
import {
  approveEditorialPitch,
  deleteEditorialEpisode,
  dispatchFactoryDraft,
  fetchEditorialDashboard,
  rejectEditorialPitch,
  retryEditorialEpisode,
} from "./lib/editorialApi";
import { isAwaitingApprovalDraft } from "./lib/archiveHelpers";
import {
  addDismissedRunIds,
  clearStuckPipelineRuns,
  clearStoredStudioGenerationSession,
  deriveStudioThoughtTraceState,
  fetchLivePipelineProgress,
  isRunOrEpisodeDismissed,
  MAX_SESSION_AGE_MS,
  readDismissedRunIds,
  readStoredStudioGenerationSession,
  writeStoredStudioGenerationSession,
  type PipelineProgressResponse,
  type StoredStudioGenerationSession,
} from "./lib/studioThoughtTrace";
import {
  computeNextFileNumber,
  getDefaultStudioSettings,
  insertEpisodeWithGrowthFallback,
  loadChannelPlaybookSafe,
  loadStudioSettingsSafe,
  resolveFileNumber,
} from "./lib/factory";
import {
  getActionsUrl,
  isGitHubConfigured,
  loadGitHubSettings,
  triggerAtharWorkflow,
} from "./lib/github";
import { safeReadJsonResponse } from "./lib/http";
import { recordStudioIncident } from "./lib/studioDiagnostics";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { ArchivePage } from "./pages/ArchivePage";
import { DecisionRoomPage } from "./pages/DecisionRoomPage";
import { EngineRoomPage } from "./pages/EngineRoomPage";
import { TrackBStudioPage } from "./track_b/TrackBStudioPage";
import type {
  ChannelPlaybook,
  ClonedWinnerIdea,
  Episode,
  ExploitMode,
  GitHubSettings,
  Platform,
  ProductionMode,
  SceneOverridePayload,
  ScriptJson,
  StudioSettings,
  WorkflowMode,
} from "./types";
import type {
  AtharBlueprint,
  AtharEpisode,
  EditorialDashboardPayload,
  AtharPillarTag,
  AtharTabId,
  EditorialPitch,
} from "./types/atharStudio";

type RouteState =
  | { tab: "decision"; legacyEpisodeId: null }
  | { tab: "archive"; legacyEpisodeId: string | null }
  | { tab: "engine"; legacyEpisodeId: null };

function parseRouteFromPath(pathname: string): RouteState {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/archive") {
    return { tab: "archive", legacyEpisodeId: null };
  }
  if (clean === "/engine") {
    return { tab: "engine", legacyEpisodeId: null };
  }
  return { tab: "decision", legacyEpisodeId: null };
}

function routeToPath(route: RouteState): string {
  if (route.tab === "engine") return "/engine";
  if (route.tab === "archive") return "/archive";
  return "/";
}

export const App: React.FC = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTrack, setActiveTrack] = useState<"track_a" | "track_b">(() =>
    typeof window !== "undefined" && window.location.hash === "#track-b"
      ? "track_b"
      : "track_a",
  );

  const [route, setRoute] = useState<RouteState>(() =>
    typeof window !== "undefined"
      ? parseRouteFromPath(window.location.pathname)
      : { tab: "decision", legacyEpisodeId: null },
  );

  const [githubSettings, setGithubSettings] = useState<GitHubSettings>(() =>
    loadGitHubSettings(),
  );
  const [studioSettings, setStudioSettings] = useState<StudioSettings>(() =>
    getDefaultStudioSettings(),
  );

  const [dashboard, setDashboard] = useState<EditorialDashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<
    "approve" | "reject" | "hunt" | "manual" | null
  >(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [generationSession, setGenerationSession] =
    useState<StoredStudioGenerationSession | null>(() =>
      readStoredStudioGenerationSession(),
    );
  const [liveProgress, setLiveProgress] = useState<PipelineProgressResponse | null>(null);
  const [progressMonitorStopped, setProgressMonitorStopped] = useState(false);
  const [dismissedRunIds, setDismissedRunIds] = useState<Set<string>>(() => readDismissedRunIds());
  const freshInTabDispatchRef = useRef(false);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const updateGenerationSession = useCallback(
    (next: StoredStudioGenerationSession | null) => {
      setGenerationSession(next);
      writeStoredStudioGenerationSession(next);
      if (next && !next.settled) {
        setProgressMonitorStopped(false);
      }
      if (!next) {
        setLiveProgress(null);
        freshInTabDispatchRef.current = false;
      }
    },
    [],
  );

  // Redirect any legacy /neural, /pipeline, or /assembly/* paths cleanly to /
  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = window.location.pathname.replace(/\/+$/, "") || "/";
    if (p === "/neural" || p === "/pipeline" || p.startsWith("/assembly")) {
      window.history.replaceState(null, "", "/");
    }
  }, []);

  // Legacy workspace support states (preserved for full backward compatibility)
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [playbook, setPlaybook] = useState<ChannelPlaybook | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [extractingShorts, setExtractingShorts] = useState(false);
  const [cloningWinner, setCloningWinner] = useState(false);
  const [exploitingMode, setExploitingMode] = useState<ExploitMode | null>(null);

  const {
    flags,
    saving: savingFlags,
    syncNotice: flagsNotice,
    syncError: flagsError,
    updateFlags,
  } = usePipelineFlags(dashboard?.pipeline_flags || null);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_evt, nextSession) => {
      setSession(nextSession);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const syncHash = () =>
      setActiveTrack(window.location.hash === "#track-b" ? "track_b" : "track_a");
    const syncPath = () =>
      setRoute(parseRouteFromPath(window.location.pathname));

    window.addEventListener("hashchange", syncHash);
    window.addEventListener("popstate", syncPath);
    return () => {
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("popstate", syncPath);
    };
  }, []);

  const navigateRoute = useCallback((next: RouteState) => {
    setRoute(next);
    if (typeof window !== "undefined") {
      const targetPath = routeToPath(next);
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, "", targetPath);
      }
    }
  }, []);

  const switchTrack = (next: "track_a" | "track_b") => {
    setActiveTrack(next);
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        next === "track_b"
          ? "#track-b"
          : `${window.location.pathname}${window.location.search}`,
      );
    }
  };

  const fetchLegacyMetadata = useCallback(async () => {
    if (!supabase || !session) return;
    try {
      const [{ data }, loadedStudio] = await Promise.all([
        supabase
          .from("episodes")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50),
        loadStudioSettingsSafe(supabase),
      ]);
      setStudioSettings(loadedStudio);
      const rows = (data || []) as Episode[];
      setEpisodes(rows);
      const pb = await loadChannelPlaybookSafe(supabase, rows);
      setPlaybook(pb);
    } catch {
      // ignore soft background metadata failures
    }
  }, [session]);

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!silent) {
        setDashboardLoading(true);
        setDashboardError(null);
      }
      try {
        const next = await fetchEditorialDashboard();
        setDashboard(next);
        setDashboardError(null);
        if (Array.isArray(next.episodes) && next.episodes.length > 0) {
          setEpisodes(next.episodes as Episode[]);
        }
      } catch (err) {
        const msg = formatNetworkErrorAr(err, "تعذر جلب بيانات لوحة أثر.");
        if (!silent) {
          setDashboardError(msg);
        }
      } finally {
        if (!silent) {
          setDashboardLoading(false);
        }
      }
    },
    [],
  );

  const handleStopProduction = useCallback(async () => {
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    freshInTabDispatchRef.current = false;

    const idsToDismiss: Array<string | number | null | undefined> = [
      generationSession?.runId,
      generationSession?.episodeId,
      liveProgress?.run_id,
      liveProgress?.episode_id,
      ...(dashboard?.telemetry?.production_queue?.runs || []).map((r) => r?.id),
    ];
    const nextDismissed = addDismissedRunIds(idsToDismiss);
    setDismissedRunIds(nextDismissed);

    clearStoredStudioGenerationSession();
    setGenerationSession(null);
    setLiveProgress(null);
    setSubmittingAction(null);
    setProgressMonitorStopped(true);
    setActionNotice("تم إيقاف المتابعة وتصفير المهام العالقة — أدوات التحكم متاحة الآن.");

    await clearStuckPipelineRuns();
    await loadDashboard(true);
  }, [dashboard, generationSession, liveProgress, loadDashboard]);

  useEffect(() => {
    if (session) {
      void loadDashboard(false);
      void fetchLegacyMetadata();
    }
  }, [session, loadDashboard, fetchLegacyMetadata]);

  const thoughtTrace = useMemo(
    () =>
      deriveStudioThoughtTraceState({
        sessionTrace: generationSession,
        liveProgress,
        dashboard,
        submittingAction,
        forceUnlocked: progressMonitorStopped,
        dismissedIds: dismissedRunIds,
      }),
    [generationSession, liveProgress, dashboard, submittingAction, progressMonitorStopped, dismissedRunIds],
  );

  // Real-time 3000ms backend progress polling ONLY while active (stops cleanly upon settle / idle / error / onStop)
  const hasNonDismissedActiveQueueRun = useMemo(() => {
    const runs = dashboard?.telemetry?.production_queue?.runs || [];
    const nowMs = Date.now();
    return runs.some((r) => {
      if (isRunOrEpisodeDismissed(r?.id, null, dismissedRunIds)) return false;
      const startMs = r?.created_at ? Date.parse(r.created_at) : NaN;
      if (Number.isFinite(startMs) && nowMs - startMs > MAX_SESSION_AGE_MS) return false;
      return true;
    });
  }, [dashboard, dismissedRunIds]);

  const shouldPollProgress = Boolean(
    session &&
      !progressMonitorStopped &&
      ((generationSession &&
        !generationSession.settled &&
        !isRunOrEpisodeDismissed(generationSession.runId, generationSession.episodeId, dismissedRunIds)) ||
        hasNonDismissedActiveQueueRun),
  );

  useEffect(() => {
    if (!shouldPollProgress) return;
    let cancelled = false;

    const unlockStaleProgress = (noticeMsg: string | null, errMsg: string | null) => {
      freshInTabDispatchRef.current = false;
      clearStoredStudioGenerationSession();
      setGenerationSession(null);
      setLiveProgress(null);
      setSubmittingAction(null);
      setProgressMonitorStopped(true);
      if (errMsg) setActionError(errMsg);
      else if (noticeMsg) setActionNotice(noticeMsg);
    };

    const pollOnce = async () => {
      pollAbortRef.current?.abort();
      const ctrl = new AbortController();
      pollAbortRef.current = ctrl;
      try {
        const res = await fetchLivePipelineProgress({
          runId: generationSession?.runId,
          episodeId: generationSession?.episodeId,
          dispatchedAt:
            generationSession?.dispatchedAt ||
            (generationSession?.startedAt ? new Date(generationSession.startedAt).toISOString() : null),
          signal: ctrl.signal,
        });
        if (cancelled) return;

        if (!res.ok) {
          unlockStaleProgress(
            null,
            res.error_message ||
              res.error ||
              "تعذر قراءة تقدم التنفيذ من الخادم — تم فتح أدوات التحكم تلقائياً.",
          );
          return;
        }

        setLiveProgress(res);

        if (!res.active && res.status === "idle") {
          const isFreshInThisTab =
            freshInTabDispatchRef.current &&
            Boolean(generationSession) &&
            Date.now() - (generationSession?.startedAt || 0) < 20_000;
          if (!isFreshInThisTab) {
            unlockStaleProgress(
              generationSession
                ? "لا توجد عملية إنتاج نشطة حالياً على الخادم — واجهة التحكم متاحة الآن."
                : null,
              null,
            );
            return;
          }
        }

        if (generationSession && !generationSession.settled) {
          const nextRunId = res.run_id ?? generationSession.runId ?? null;
          const nextEpId = res.episode_id ?? generationSession.episodeId ?? null;
          if (!res.active && (res.status === "completed" || res.status === "failed")) {
            updateGenerationSession({
              ...generationSession,
              runId: nextRunId,
              episodeId: nextEpId,
              settled: true,
              settledAt: Date.now(),
              outcome: res.status === "failed" ? "failure" : "success",
              errorMessage: res.error_message || null,
            });
            void loadDashboard(true);
          } else if (
            nextRunId !== (generationSession.runId ?? null) ||
            nextEpId !== (generationSession.episodeId ?? null)
          ) {
            updateGenerationSession({
              ...generationSession,
              runId: nextRunId,
              episodeId: nextEpId,
            });
          }
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        unlockStaleProgress(
          null,
          formatNetworkErrorAr(
            err,
            "تعذر الاتصال بمسار متابعة الإنتاج (/api/pipeline-progress) — تم فتح أدوات التحكم.",
          ),
        );
      }
    };

    void pollOnce();
    const timer = window.setInterval(() => {
      void pollOnce();
    }, 3000);
    pollTimerRef.current = timer;

    return () => {
      cancelled = true;
      pollAbortRef.current?.abort();
      window.clearInterval(timer);
      if (pollTimerRef.current === timer) {
        pollTimerRef.current = null;
      }
    };
  }, [
    shouldPollProgress,
    session,
    progressMonitorStopped,
    generationSession?.runId,
    generationSession?.episodeId,
    generationSession?.dispatchedAt,
    generationSession?.startedAt,
    generationSession?.settled,
    loadDashboard,
    updateGenerationSession,
  ]);

  // Decision Room Handlers
  const handleApprovePitch = async (pitch: EditorialPitch) => {
    const startedAt = Date.now();
    const dispatchedAt = new Date(startedAt).toISOString();
    freshInTabDispatchRef.current = true;
    setProgressMonitorStopped(false);
    setLiveProgress(null);
    updateGenerationSession({
      action: "approve",
      topicLabel: pitch.title,
      pitchId: pitch.id,
      dispatchedAt,
      startedAt,
      settled: false,
    });
    setSubmittingAction("approve");
    setActionNotice(null);
    setActionError(null);
    try {
      const res = await approveEditorialPitch({
        pitch_id: pitch.id,
        flags,
      });
      updateGenerationSession({
        action: "approve",
        topicLabel: pitch.title,
        pitchId: pitch.id,
        episodeId: res.episode?.id || null,
        dispatchedAt: res.dispatched_at || dispatchedAt,
        startedAt,
        settled: false,
      });
      setActionNotice(
        `تم اعتماد «${pitch.title}» وإطلاق الإنتاج السحابي (ملف #${String(res.episode?.file_number || 0).padStart(3, "0")}) ✓`,
      );
      await loadDashboard(true);
    } catch (err) {
      const errMsg = formatNetworkErrorAr(err, "تعذر اعتماد الفكرة وإطلاق الإنتاج.");
      updateGenerationSession({
        action: "approve",
        topicLabel: pitch.title,
        pitchId: pitch.id,
        dispatchedAt,
        startedAt,
        settled: true,
        settledAt: Date.now(),
        outcome: "failure",
        errorMessage: errMsg,
      });
      setActionError(errMsg);
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleRejectPitch = async (pitch: EditorialPitch, rejectionNote: string) => {
    const startedAt = Date.now();
    const dispatchedAt = new Date(startedAt).toISOString();
    freshInTabDispatchRef.current = true;
    setProgressMonitorStopped(false);
    setLiveProgress(null);
    updateGenerationSession({
      action: "reject",
      topicLabel: `طلب بديل لـ: ${pitch.title}`,
      dispatchedAt,
      startedAt,
      settled: false,
    });
    setSubmittingAction("reject");
    setActionNotice(null);
    setActionError(null);
    try {
      await rejectEditorialPitch({
        pitch_id: pitch.id,
        rejection_note: rejectionNote,
        blueprint: pitch.blueprint,
        flags,
      });
      setActionNotice(
        `تم تسجيل الرفض («${rejectionNote}») وإطلاق جولة بحث عن فكرة بديلة ✓`,
      );
      await loadDashboard(true);
    } catch (err) {
      const errMsg = formatNetworkErrorAr(err, "تعذر رفض الفكرة وطلب بديل.");
      updateGenerationSession({
        action: "reject",
        topicLabel: pitch.title,
        dispatchedAt,
        startedAt,
        settled: true,
        settledAt: Date.now(),
        outcome: "failure",
        errorMessage: errMsg,
      });
      setActionError(errMsg);
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleRequestNewPitch = async (
    blueprint: AtharBlueprint = "athar_tiktok_ar",
    pillarTag?: AtharPillarTag,
    optionalTopic?: string,
    fastTest45s = false,
  ) => {
    const startedAt = Date.now();
    const dispatchedAt = new Date(startedAt).toISOString();
    const label =
      optionalTopic?.trim() ||
      (blueprint === "athar_youtube_ar" ? "صيد تلقائي • يوتيوب 16:9" : "صيد تلقائي • تيك توك 9:16");
    freshInTabDispatchRef.current = true;
    setProgressMonitorStopped(false);
    setLiveProgress(null);
    updateGenerationSession({
      action: "hunt",
      topicLabel: label,
      dispatchedAt,
      startedAt,
      settled: false,
    });
    setSubmittingAction("hunt");
    setActionNotice(null);
    setActionError(null);
    try {
      const res = await dispatchFactoryDraft({
        blueprint,
        ...(pillarTag ? { pillar_tag: pillarTag } : {}),
        ...(optionalTopic?.trim() ? { topic: optionalTopic.trim() } : {}),
        ...(fastTest45s ? { fast_test_45s: true } : {}),
      });
      updateGenerationSession({
        action: "hunt",
        topicLabel: label,
        episodeId: res.episode?.id || null,
        dispatchedAt: res.dispatched_at || dispatchedAt,
        startedAt,
        settled: false,
      });
      setActionNotice(
        blueprint === "athar_youtube_ar"
          ? "تم إطلاق مسودة يوتيوب الوثائقية (draft_youtube_master) للمراجعة قبل الرندر ✓"
          : "تم إطلاق مسودة تيك توك السريعة (draft_tiktok_viral) للمراجعة قبل الرندر ✓",
      );
      await loadDashboard(true);
    } catch (err) {
      const errMsg = formatNetworkErrorAr(err, "تعذر إطلاق الصيد التلقائي.");
      updateGenerationSession({
        action: "hunt",
        topicLabel: label,
        dispatchedAt,
        startedAt,
        settled: true,
        settledAt: Date.now(),
        outcome: "failure",
        errorMessage: errMsg,
      });
      setActionError(errMsg);
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleDispatchManualTopic = async (payload: {
    topic: string;
    blueprint: AtharBlueprint;
    pillar_tag?: AtharPillarTag;
    fast_test_45s?: boolean;
  }) => {
    const startedAt = Date.now();
    const dispatchedAt = new Date(startedAt).toISOString();
    freshInTabDispatchRef.current = true;
    setProgressMonitorStopped(false);
    setLiveProgress(null);
    updateGenerationSession({
      action: "manual",
      topicLabel: payload.topic,
      dispatchedAt,
      startedAt,
      settled: false,
    });
    setSubmittingAction("manual");
    setActionNotice(null);
    setActionError(null);
    try {
      const res = await dispatchFactoryDraft({
        blueprint: payload.blueprint,
        pillar_tag: payload.pillar_tag,
        topic: payload.topic,
        ...(payload.fast_test_45s ? { fast_test_45s: true } : {}),
      });
      updateGenerationSession({
        action: "manual",
        topicLabel: payload.topic,
        episodeId: res.episode?.id || null,
        dispatchedAt: res.dispatched_at || dispatchedAt,
        startedAt,
        settled: false,
      });
      setActionNotice(
        payload.blueprint === "athar_youtube_ar"
          ? "تم إطلاق مسودة يوتيوب الوثائقية (draft_youtube_master) بنجاح ✓"
          : "تم إطلاق مسودة تيك توك (draft_tiktok_viral) بنجاح ✓",
      );
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر إرسال الموضوع المخصص.");
      updateGenerationSession({
        action: "manual",
        topicLabel: payload.topic,
        dispatchedAt,
        startedAt,
        settled: true,
        settledAt: Date.now(),
        outcome: "failure",
        errorMessage: msg,
      });
      setActionError(msg);
      throw new Error(msg);
    } finally {
      setSubmittingAction(null);
    }
  };

  const awaitingDraft = useMemo(
    () => (dashboard?.episodes || []).find((ep) => isAwaitingApprovalDraft(ep)) || null,
    [dashboard?.episodes],
  );

  const handleSaveDraftSceneOverride = async (
    draft: AtharEpisode,
    override: SceneOverridePayload,
  ) => {
    const gh = loadGitHubSettings();
    const res = await fetch("/api/factory-gate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(gh.pat ? { "X-GitHub-Token": gh.pat } : {}),
        ...(gh.owner ? { "X-GitHub-Owner": gh.owner } : {}),
        ...(gh.repo ? { "X-GitHub-Repo": gh.repo } : {}),
        ...(gh.branch ? { "X-GitHub-Branch": gh.branch } : {}),
      },
      body: JSON.stringify({
        action: "save_scene_override",
        episode_id: draft.id,
        override,
      }),
    });
    const json = await safeReadJsonResponse<{ ok?: boolean; error?: string }>(res, "/api/factory-gate");
    if (!res.ok || !json.ok) {
      throw new Error(json.error || "تعذر حفظ تعديل اللقطة.");
    }
    setActionNotice("تم حفظ تعديل اللقطة في مسودة الستوري بورد ✓");
    await loadDashboard(true);
  };

  const handleApproveDraftRender = async (
    draft: AtharEpisode,
    tweaks: {
      title_override?: string;
      cover_url_override?: string;
      scene_overrides?: SceneOverridePayload[];
    },
  ) => {
    setSubmittingAction("approve");
    setActionNotice(null);
    setActionError(null);
    try {
      const gh = loadGitHubSettings();
      const res = await fetch("/api/factory-gate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(gh.pat ? { "X-GitHub-Token": gh.pat } : {}),
          ...(gh.owner ? { "X-GitHub-Owner": gh.owner } : {}),
          ...(gh.repo ? { "X-GitHub-Repo": gh.repo } : {}),
          ...(gh.branch ? { "X-GitHub-Branch": gh.branch } : {}),
        },
        body: JSON.stringify({
          action: "approve_render",
          episode_id: draft.id,
          ...tweaks,
        }),
      });
      const json = await safeReadJsonResponse<{ ok?: boolean; error?: string }>(res, "/api/factory-gate");
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "تعذر إطلاق الرندر النهائي.");
      }
      setActionNotice(`تم اعتماد المسودة وإطلاق الرندر النهائي (1 → 4) ✓`);
      await loadDashboard(true);
    } catch (err) {
      setActionError(formatNetworkErrorAr(err, "تعذر اعتماد المسودة للرندر."));
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleKillDraftRegenerate = async (draft: AtharEpisode) => {
    setSubmittingAction("reject");
    setActionNotice(null);
    setActionError(null);
    try {
      const gh = loadGitHubSettings();
      const res = await fetch("/api/factory-gate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(gh.pat ? { "X-GitHub-Token": gh.pat } : {}),
          ...(gh.owner ? { "X-GitHub-Owner": gh.owner } : {}),
          ...(gh.repo ? { "X-GitHub-Repo": gh.repo } : {}),
          ...(gh.branch ? { "X-GitHub-Branch": gh.branch } : {}),
        },
        body: JSON.stringify({
          action: "kill_and_regenerate",
          episode_id: draft.id,
          blueprint: draft.blueprint_id || draft.script_json?.blueprint_id,
          rejected_angle:
            draft.draft_manifest?.hook ||
            draft.script_json?.hunter_brief?.contrarian_hook_seed ||
            draft.title ||
            "",
        }),
      });
      const json = await safeReadJsonResponse<{ ok?: boolean; error?: string }>(res, "/api/factory-gate");
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "تعذر إعدام المسودة وتوليد فكرة بديلة.");
      }
      setActionNotice(`تم حفظ الزاوية في ذاكرة منع التكرار وإطلاق مسودة جديدة ✓`);
      await loadDashboard(true);
    } catch (err) {
      setActionError(formatNetworkErrorAr(err, "تعذر إعدام المسودة وتوليد بديل."));
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleDeleteArchiveEpisode = async (ep: AtharEpisode) => {
    setActionError(null);
    try {
      await deleteEditorialEpisode(ep.id);
      setActionNotice(`تم حذف المحاولة غير المكتملة (${ep.slug}) من الأرشيف ✓`);
      await loadDashboard(true);
    } catch (err) {
      setActionError(formatNetworkErrorAr(err, "تعذر حذف المحاولة غير المكتملة."));
    }
  };

  const handleRetryArchiveEpisode = async (ep: AtharEpisode) => {
    setActionError(null);
    const startedAt = Date.now();
    updateGenerationSession({
      action: "manual",
      topicLabel: ep.title || ep.user_prompt || ep.slug,
      episodeId: ep.id,
      startedAt,
      settled: false,
    });
    try {
      await retryEditorialEpisode({ episode_id: ep.id, flags });
      setActionNotice(`تمت إعادة إرسال الحلقة (${ep.slug}) للتشغيل السحابي ✓`);
      await loadDashboard(true);
    } catch (err) {
      const errMsg = formatNetworkErrorAr(err, "تعذر إعادة تشغيل إنتاج الحلقة.");
      updateGenerationSession({
        action: "manual",
        topicLabel: ep.title || ep.slug,
        episodeId: ep.id,
        startedAt,
        settled: true,
        settledAt: Date.now(),
        outcome: "failure",
        errorMessage: errMsg,
      });
      setActionError(errMsg);
    }
  };

  // Legacy EpisodeFolderWorkspace handlers (preserved untouched behavior)
  const githubReady = isGitHubConfigured(githubSettings);
  const actionsUrl = getActionsUrl(githubSettings);

  const legacyEpisode = useMemo(() => {
    if (!route.legacyEpisodeId) return null;
    const fromDash = (dashboard?.episodes || []).find((e) => e.id === route.legacyEpisodeId);
    if (fromDash) return fromDash as Episode;
    return episodes.find((e) => e.id === route.legacyEpisodeId) || null;
  }, [route.legacyEpisodeId, dashboard, episodes]);

  const legacyChildShorts = useMemo(() => {
    if (!legacyEpisode || legacyEpisode.platform !== "youtube") return [];
    return episodes.filter((item) => item.script_json?.parentEpisodeId === legacyEpisode.id);
  }, [episodes, legacyEpisode]);

  const handleSaveDraft = async (
    episodeId: string,
    patch: {
      title: string;
      cover_headline: string;
      caption: string;
      pinned_comment: string;
      script_json: ScriptJson;
    },
  ) => {
    if (!supabase) return;
    setWorkspaceBusy(true);
    setActionError(null);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ ...patch, status: "script_ready", error_log: null })
        .eq("id", episodeId);
      if (error) throw error;
      await Promise.all([loadDashboard(true), fetchLegacyMetadata()]);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر حفظ المسودة");
      recordStudioIncident({
        severity: "warning",
        source: "Supabase",
        messageAr: msg,
        technicalDetails: `operation: saveDraft\nepisode_id: ${episodeId}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleApproveAndRender = async (
    episodeId: string,
    patch: {
      title: string;
      cover_headline: string;
      caption: string;
      pinned_comment: string;
      script_json: ScriptJson;
    },
  ) => {
    if (!supabase) return;
    if (!githubReady) {
      const msg = "يرجى حفظ رمز GITHUB_PAT في غرفة المحرك أولاً.";
      recordStudioIncident({
        severity: "critical",
        source: "GitHub Actions",
        messageAr: msg,
        technicalDetails: `operation: approveAndRender\nepisode_id: ${episodeId}\nerror: GITHUB_PAT not configured`,
      });
      navigateRoute({ tab: "engine", legacyEpisodeId: null });
      setActionError(msg);
      return;
    }
    setWorkspaceBusy(true);
    setActionError(null);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ ...patch, status: "rendering", error_log: null })
        .eq("id", episodeId);
      if (error) throw error;
      await triggerAtharWorkflow(githubSettings, episodeId, "render_existing_script");
      await Promise.all([loadDashboard(true), fetchLegacyMetadata()]);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر بدء الرندر");
      recordStudioIncident({
        severity: "critical",
        source: "توليد الفيديو",
        messageAr: msg,
        technicalDetails: `operation: approveAndRender\nepisode_id: ${episodeId}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleRetryEpisode = async (ep: Episode) => {
    if (!supabase) return;
    if (!githubReady) {
      navigateRoute({ tab: "engine", legacyEpisodeId: null });
      return;
    }
    setWorkspaceBusy(true);
    try {
      const hasScenes = Boolean(ep.script_json?.scenes?.length);
      const mode: WorkflowMode = hasScenes ? "render_existing_script" : "full_auto";
      await supabase
        .from("episodes")
        .update({ status: "rendering", error_log: null })
        .eq("id", ep.id);
      await triggerAtharWorkflow(githubSettings, ep.id, mode);
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "فشل إعادة التشغيل");
      recordStudioIncident({
        severity: "critical",
        source: "توليد الفيديو",
        messageAr: msg,
        technicalDetails: `operation: retryEpisode\nepisode_id: ${ep.id}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleExtractThreeShorts = async (youtubeEp: Episode) => {
    if (!supabase || youtubeEp.platform !== "youtube" || !githubReady) return;
    setExtractingShorts(true);
    try {
      const inheritedTheme = youtubeEp.theme || youtubeEp.script_json?.theme || "power";
      const parentTitle = youtubeEp.title || youtubeEp.script_json?.title || youtubeEp.slug;
      const placeholders = [1, 2, 3].map((idx) => {
        const shortSlug = `${buildEpisodeSlug("tiktok")}-${idx}`;
        return {
          slug: shortSlug,
          platform: "tiktok" as const,
          target_duration_sec: 28,
          user_prompt: `مقطع قصير (${idx}/3) مستخرج من: ${parentTitle}`,
          status: "drafting" as const,
          title: `مقطع #${idx} — جاري الاستخراج...`,
          script_json: {
            slug: shortSlug,
            channel_handle: studioSettings.channel_handle,
            theme: inheritedTheme,
            parentEpisodeId: youtubeEp.id,
            extractIndex: idx,
            scenes: [],
          },
        };
      });
      const { data: insertedDrafts, error } = await supabase
        .from("episodes")
        .insert(placeholders)
        .select("*");
      if (error || !insertedDrafts?.length) throw error || new Error("تعذر إنشاء المقاطع");
      const childIds = (insertedDrafts as Episode[]).map((r) => r.id);
      await triggerAtharWorkflow(githubSettings, youtubeEp.id, "extract_shorts", childIds);
      setActionNotice("تم بدء استخراج 3 مقاطع قصيرة عبر المخرج السحابي ✓");
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر استخراج المقاطع القصيرة.");
      recordStudioIncident({
        severity: "critical",
        source: "توليد الفيديو",
        messageAr: msg,
        technicalDetails: `operation: extractThreeShorts\nepisode_id: ${youtubeEp.id}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setExtractingShorts(false);
    }
  };

  const handleSaveMediaSelections = async (episodeId: string, nextScript: ScriptJson) => {
    if (!supabase) return;
    setWorkspaceBusy(true);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ script_json: nextScript })
        .eq("id", episodeId);
      if (error) throw error;
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر حفظ اختيارات الصور.");
      recordStudioIncident({
        severity: "warning",
        source: "Supabase",
        messageAr: msg,
        technicalDetails: `operation: saveMediaSelections\nepisode_id: ${episodeId}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleRenderWithMedia = async (episodeId: string, nextScript: ScriptJson) => {
    if (!supabase || !githubReady) return;
    setWorkspaceBusy(true);
    try {
      const { error } = await supabase
        .from("episodes")
        .update({ script_json: nextScript, status: "rendering", error_log: null })
        .eq("id", episodeId);
      if (error) throw error;
      await triggerAtharWorkflow(githubSettings, episodeId, "render_existing_script");
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذر بدء الرندر بعد اختيار الصور.");
      recordStudioIncident({
        severity: "critical",
        source: "توليد الفيديو",
        messageAr: msg,
        technicalDetails: `operation: renderWithMedia\nepisode_id: ${episodeId}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleTriggerForensicWorkflow = async (
    mode: "analyze_analytics" | "run_forensic" | "clone_winner",
    ep: Episode,
    extraParam?: string,
  ) => {
    if (!githubReady) {
      throw new Error("يرجى حفظ رمز GITHUB_PAT في غرفة المحرك أولاً.");
    }
    await triggerAtharWorkflow(
      githubSettings,
      ep.id,
      mode,
      extraParam ? [extraParam] : undefined,
    );
  };

  const handleCloneWinnerEdge = async (ep: Episode): Promise<ClonedWinnerIdea[] | null> => {
    setCloningWinner(true);
    try {
      const coveredTitles = episodes.map((item) => item.title || item.user_prompt).filter(Boolean);
      const res = await fetch("/api/clone-winner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          episode: ep,
          playbook,
          coveredTitles,
          channelHandle: studioSettings.channel_handle,
        }),
      });
      if (res.ok) {
        const json = await safeReadJsonResponse<{ ok?: boolean; ideas?: ClonedWinnerIdea[] }>(
          res,
          "/api/clone-winner",
        );
        if (json.ok && Array.isArray(json.ideas) && json.ideas.length > 0) {
          return json.ideas;
        }
      }
      await handleTriggerForensicWorkflow("clone_winner", ep);
      return null;
    } finally {
      setCloningWinner(false);
    }
  };

  const handleStartIdeaProduction = async (idea: ClonedWinnerIdea) => {
    await handleDispatchManualTopic({
      topic: `${idea.title}\n${idea.book_suggestion}\n${idea.prompt_payload}`,
      blueprint: idea.platform === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar",
    });
  };

  const handleExploitWinner = async (winnerEp: Episode, mode: ExploitMode) => {
    if (!supabase || !githubReady) return;
    setExploitingMode(mode);
    try {
      const nextFileNumber = computeNextFileNumber(episodes);
      const isPromote = mode === "promote_youtube";
      const targetPlatform: Platform = isPromote ? "youtube" : "tiktok";
      const targetPm: ProductionMode = isPromote ? "youtube_long" : "standard_30s";
      const targetDuration = isPromote ? 300 : 28;
      const winnerFileNum = resolveFileNumber(winnerEp);
      const cliffRef = mode === "part2" || isPromote ? winnerFileNum : null;
      const placeholderSlug = buildEpisodeSlug(targetPlatform);
      const placeholderEp = await insertEpisodeWithGrowthFallback(
        supabase,
        {
          slug: placeholderSlug,
          platform: targetPlatform,
          target_duration_sec: targetDuration,
          user_prompt: `استثمار الفائز (${mode}): ${winnerEp.title || winnerEp.user_prompt}`,
          status: "drafting",
          script_json: {
            slug: placeholderSlug,
            channel_handle: studioSettings.channel_handle,
            platform: targetPlatform,
            production_mode: targetPm,
            seamless_loop: !isPromote,
            tone_intensity: "sharp",
            file_number: nextFileNumber,
            ...(cliffRef ? { cliffhanger_ref_file: cliffRef } : {}),
            source_episode_id: winnerEp.id,
            scenes: [],
          },
        },
        {
          file_number: nextFileNumber,
          production_mode: targetPm,
          seamless_loop: !isPromote,
          tone_intensity: "sharp",
          ...(cliffRef ? { cliffhanger_ref_file: cliffRef } : {}),
          source_episode_id: winnerEp.id,
        },
      );
      await triggerAtharWorkflow(githubSettings, winnerEp.id, "exploit_winner", [
        `${mode}:${placeholderEp.id}`,
      ]);
      await loadDashboard(true);
    } catch (err) {
      const msg = formatNetworkErrorAr(err, "تعذّر تشغيل استثمار الفائز.");
      recordStudioIncident({
        severity: "critical",
        source: "توليد الفيديو",
        messageAr: msg,
        technicalDetails: `operation: exploitWinner (${mode})\nwinner_id: ${winnerEp.id}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      });
      setActionError(msg);
    } finally {
      setExploitingMode(null);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
  };

  if (activeTrack === "track_b") {
    return <TrackBStudioPage onBackToTrackA={() => switchTrack("track_a")} />;
  }

  const trackBSwitcher = (
    <button
      type="button"
      onClick={() => switchTrack("track_b")}
      className="fixed bottom-4 left-4 z-40 h-9 px-3.5 rounded-full athar-btn-hardware text-xs font-medium text-[#F3F0E8] flex items-center gap-2 cursor-pointer"
    >
      <Film className="w-3.5 h-3.5 text-[#C9A86A]" />
      <span>Track B • الإنجليزية 16:9</span>
    </button>
  );

  if (!isSupabaseConfigured) {
    return (
      <div
        dir="rtl"
        className="athar-shell flex items-center justify-center p-5"
      >
        <div className="athar-ambient-glow" />
        <div className="athar-film-grain" />
        <div className="relative z-10 max-w-lg w-full athar-hardware-card p-6 space-y-3 text-center">
          <AlertTriangle className="w-9 h-9 text-[#E04F33] mx-auto" />
          <h1 className="text-xl font-bold text-[#F3F0E8]">إعدادات Supabase غير مكتملة</h1>
          <p className="text-sm text-[#8E939C] leading-relaxed">
            أضف متغيرات البيئة{" "}
            <code className="athar-mono text-[#C9A86A]">VITE_SUPABASE_URL</code> و{" "}
            <code className="athar-mono text-[#C9A86A]">VITE_SUPABASE_ANON_KEY</code>{" "}
            في Cloudflare Pages أو ملف <code className="athar-mono">.env</code>.
          </p>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return (
      <div className="athar-shell flex items-center justify-center">
        <div className="athar-ambient-glow" />
        <Loader2 className="w-7 h-7 text-[#C9A86A] animate-spin relative z-10" />
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <LoginScreen
          onSuccess={() => {
            void loadDashboard(false);
            void fetchLegacyMetadata();
          }}
        />
        {trackBSwitcher}
      </>
    );
  }

  const handleSelectTab = (tab: AtharTabId) => {
    navigateRoute({ tab, legacyEpisodeId: null });
  };

  return (
    <div dir="rtl" className="athar-shell pb-20">
      <div className="athar-ambient-glow" />
      <div className="athar-film-grain" />

      <div className="relative z-10">
        <AtharNavBar
          activeTab={route.tab}
          onSelectTab={handleSelectTab}
          pendingCount={dashboard?.telemetry?.editorial_brain?.pending_count ?? (dashboard?.pending_pitch ? 1 : 0)}
          liveQueueCount={dashboard?.telemetry?.production_queue?.active_count ?? 0}
          archiveCount={dashboard?.telemetry?.archive?.completed_count ?? 0}
        />

        <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-7 sm:pt-9 space-y-7">
          {route.tab === "archive" && legacyEpisode ? (
            <EpisodeFolderWorkspace
              episode={legacyEpisode}
              allEpisodes={episodes}
              playbook={playbook}
              channelHandle={studioSettings.channel_handle}
              actionsUrl={actionsUrl}
              busy={workspaceBusy}
              extractingShorts={extractingShorts}
              cloningWinner={cloningWinner}
              exploitingMode={exploitingMode}
              childShorts={legacyChildShorts}
              onBackToLibrary={() =>
                navigateRoute({ tab: "archive", legacyEpisodeId: null })
              }
              onRefresh={async () => {
                await Promise.all([loadDashboard(true), fetchLegacyMetadata()]);
              }}
              onSaveDraft={(patch) => handleSaveDraft(legacyEpisode.id, patch)}
              onApproveAndRender={(patch) => handleApproveAndRender(legacyEpisode.id, patch)}
              onSaveMediaSelections={(nextScript) =>
                handleSaveMediaSelections(legacyEpisode.id, nextScript)
              }
              onRenderWithMedia={(nextScript) =>
                handleRenderWithMedia(legacyEpisode.id, nextScript)
              }
              onRetryRender={() => handleRetryEpisode(legacyEpisode)}
              onExtractShorts={() => handleExtractThreeShorts(legacyEpisode)}
              onSelectEpisode={(id) =>
                navigateRoute({ tab: "archive", legacyEpisodeId: id })
              }
              onTriggerForensicWorkflow={handleTriggerForensicWorkflow}
              onCloneWinnerEdge={handleCloneWinnerEdge}
              onStartIdeaProduction={handleStartIdeaProduction}
              onExploitWinner={handleExploitWinner}
            />
          ) : route.tab === "archive" ? (
            <ArchivePage
              episodes={dashboard?.episodes || []}
              criticReports={dashboard?.critic_reports || []}
              loading={dashboardLoading}
              onRefresh={() => loadDashboard(false)}
              onDeleteEpisode={handleDeleteArchiveEpisode}
              onRetryEpisode={handleRetryArchiveEpisode}
            />
          ) : route.tab === "engine" ? (
            <EngineRoomPage
              flags={flags}
              savingFlags={savingFlags}
              flagsNotice={flagsNotice}
              flagsError={flagsError}
              onUpdateFlags={updateFlags}
              githubSettings={githubSettings}
              studioSettings={studioSettings}
              userEmail={session.user.email}
              onSaveGitHub={setGithubSettings}
              onSaveStudio={setStudioSettings}
              onSignOut={() => void handleSignOut()}
              onSwitchToTrackB={() => switchTrack("track_b")}
            />
          ) : (
            <DecisionRoomPage
              pendingPitch={dashboard?.pending_pitch || null}
              awaitingDraft={awaitingDraft}
              loading={dashboardLoading}
              error={dashboardError}
              submittingAction={submittingAction}
              actionNotice={actionNotice}
              actionError={actionError}
              thoughtTrace={thoughtTrace}
              onDismissThoughtTrace={() => updateGenerationSession(null)}
              onStopProduction={handleStopProduction}
              onDismissNotice={() => setActionNotice(null)}
              onDismissError={() => setActionError(null)}
              onRefresh={() => loadDashboard(false)}
              onApprovePitch={handleApprovePitch}
              onRejectPitch={handleRejectPitch}
              onApproveDraftRender={handleApproveDraftRender}
              onSaveDraftSceneOverride={handleSaveDraftSceneOverride}
              onKillAndRegenerate={handleKillDraftRegenerate}
              onRequestNewPitch={handleRequestNewPitch}
              onDispatchManualTopic={handleDispatchManualTopic}
            />
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
