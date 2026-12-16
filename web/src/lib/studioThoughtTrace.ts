import { loadGitHubSettings } from "./github";
import { resolveEpisodeVideoUrl } from "./archiveHelpers";
import { safeReadJsonResponse } from "./http";
import type {
  AtharEpisode,
  EditorialDashboardPayload,
  GitHubWorkflowRunSummary,
} from "../types/atharStudio";

export type GenerationTriggerAction = "manual" | "approve" | "hunt" | "reject";

export interface PipelineProgressResponse {
  ok: boolean;
  active: boolean;
  status: "queued" | "in_progress" | "completed" | "failed" | "idle";
  steps: string[];
  current_label: string;
  started_at: string | null;
  elapsed_seconds: number;
  run_id?: number | null;
  episode_id?: string | null;
  episode?: AtharEpisode | null;
  error_message?: string | null;
  error?: string;
}

export interface StoredStudioGenerationSession {
  action: GenerationTriggerAction;
  topicLabel: string;
  episodeId?: string | null;
  pitchId?: string | null;
  runId?: number | null;
  dispatchedAt?: string | null;
  startedAt: number;
  settled?: boolean;
  settledAt?: number;
  outcome?: "success" | "failure";
  errorMessage?: string | null;
}

const SESSION_KEY = "athar_live_generation_trace_v2";
const DISMISSED_RUN_IDS_KEY = "athar_dismissed_run_ids_v1";
export const MAX_SESSION_AGE_MS = 30 * 60 * 1000; // Auto-clear sessions older than 30 minutes

export function readDismissedRunIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(DISMISSED_RUN_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((x) => String(x || "").trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function addDismissedRunIds(
  ids: Array<string | number | null | undefined>,
): Set<string> {
  const next = readDismissedRunIds();
  for (const raw of ids) {
    if (raw === null || raw === undefined) continue;
    const clean = String(raw).trim();
    if (clean) next.add(clean);
  }
  const capped = Array.from(next).slice(-120);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DISMISSED_RUN_IDS_KEY, JSON.stringify(capped));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }
  return new Set(capped);
}

export function isRunOrEpisodeDismissed(
  runId: string | number | null | undefined,
  episodeId: string | null | undefined,
  dismissedIds: Set<string>,
): boolean {
  if (!dismissedIds || dismissedIds.size === 0) return false;
  if (runId !== null && runId !== undefined && String(runId).trim()) {
    const cleanRun = String(runId).trim();
    if (dismissedIds.has(cleanRun) || dismissedIds.has(`run:${cleanRun}`)) {
      return true;
    }
  }
  if (episodeId && String(episodeId).trim()) {
    const cleanEp = String(episodeId).trim();
    if (dismissedIds.has(cleanEp) || dismissedIds.has(`ep:${cleanEp}`)) {
      return true;
    }
  }
  return false;
}

export async function clearStuckPipelineRuns(): Promise<{
  ok: boolean;
  active?: boolean;
  cleared?: boolean;
}> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  try {
    const gh = loadGitHubSettings();
    if (gh.pat) headers["X-GitHub-Token"] = gh.pat;
    if (gh.owner) headers["X-GitHub-Owner"] = gh.owner;
    if (gh.repo) headers["X-GitHub-Repo"] = gh.repo;
    if (gh.branch) headers["X-GitHub-Branch"] = gh.branch;
  } catch {
    // optional GitHub headers
  }

  try {
    const res = await fetch("/api/pipeline-progress", {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "clear_stuck" }),
    });
    return await safeReadJsonResponse<{ ok: boolean; active?: boolean; cleared?: boolean }>(
      res,
      "/api/pipeline-progress",
    );
  } catch {
    return { ok: false, active: false, cleared: false };
  }
}

export function readStoredStudioGenerationSession(
  nowMs = Date.now(),
): StoredStudioGenerationSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStudioGenerationSession;
    if (!parsed || typeof parsed.startedAt !== "number" || !Number.isFinite(parsed.startedAt)) {
      window.sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    const ageMs = nowMs - parsed.startedAt;
    if (ageMs < -60_000 || ageMs > MAX_SESSION_AGE_MS || parsed.settled) {
      window.sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredStudioGenerationSession(
  value: StoredStudioGenerationSession | null,
): void {
  if (typeof window === "undefined") return;
  try {
    if (!value || value.settled) {
      window.sessionStorage.removeItem(SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function clearStoredStudioGenerationSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export async function fetchLivePipelineProgress(params: {
  runId?: number | null;
  episodeId?: string | null;
  dispatchedAt?: string | number | null;
  signal?: AbortSignal;
}): Promise<PipelineProgressResponse> {
  const qs = new URLSearchParams();
  if (params.runId) qs.set("run_id", String(params.runId));
  if (params.episodeId) qs.set("episode_id", params.episodeId);
  if (params.dispatchedAt) {
    const iso =
      typeof params.dispatchedAt === "number"
        ? new Date(params.dispatchedAt).toISOString()
        : String(params.dispatchedAt);
    qs.set("dispatched_at", iso);
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  try {
    const gh = loadGitHubSettings();
    if (gh.pat) headers["X-GitHub-Token"] = gh.pat;
    if (gh.owner) headers["X-GitHub-Owner"] = gh.owner;
    if (gh.repo) headers["X-GitHub-Repo"] = gh.repo;
    if (gh.branch) headers["X-GitHub-Branch"] = gh.branch;
  } catch {
    // optional GitHub headers unavailable in server/test context
  }

  const endpoint = `/api/pipeline-progress${qs.toString() ? `?${qs.toString()}` : ""}`;
  const res = await fetch(endpoint, { method: "GET", headers, signal: params.signal });
  const json = await safeReadJsonResponse<PipelineProgressResponse>(res, endpoint);
  return json;
}

export interface StudioThoughtTraceView {
  visible: boolean;
  working: boolean;
  status: "queued" | "in_progress" | "completed" | "failed" | "idle";
  steps: string[];
  workingLabel: string;
  doneLabel: string;
  statusTone: "gold" | "error";
  startedAt: number | null;
  elapsedSeconds: number | null;
  subtitle: string | null;
  completedEpisode: AtharEpisode | null;
  errorMessage: string | null;
  actionType: GenerationTriggerAction | "live_queue";
}

function findMatchedActiveRun(
  runs: GitHubWorkflowRunSummary[] | undefined,
  sessionTrace: StoredStudioGenerationSession | null,
): GitHubWorkflowRunSummary | undefined {
  if (!Array.isArray(runs) || runs.length === 0) return undefined;
  if (sessionTrace?.runId) {
    return runs.find((r) => r.id === sessionTrace.runId) || runs[0];
  }
  return runs[0];
}

export function deriveStudioThoughtTraceState(params: {
  sessionTrace: StoredStudioGenerationSession | null;
  liveProgress?: PipelineProgressResponse | null;
  dashboard: EditorialDashboardPayload | null;
  submittingAction: "approve" | "reject" | "hunt" | "manual" | null;
  nowMs?: number;
  forceUnlocked?: boolean;
  dismissedIds?: Set<string>;
}): StudioThoughtTraceView {
  const {
    sessionTrace,
    liveProgress,
    dashboard,
    submittingAction,
    nowMs = Date.now(),
    forceUnlocked = false,
    dismissedIds = readDismissedRunIds(),
  } = params;
  const actionType: GenerationTriggerAction | "live_queue" =
    sessionTrace?.action || "live_queue";

  const idleView: StudioThoughtTraceView = {
    visible: false,
    working: false,
    status: "idle",
    steps: [],
    workingLabel: "",
    doneLabel: "",
    statusTone: "gold",
    startedAt: null,
    elapsedSeconds: null,
    subtitle: null,
    completedEpisode: null,
    errorMessage: null,
    actionType,
  };

  if (forceUnlocked && !submittingAction) {
    return idleView;
  }

  // 1. Immediate dispatch handshake before /api/pipeline-progress first tick arrives
  if (submittingAction) {
    const actionLabelMap: Record<NonNullable<typeof submittingAction>, string> = {
      manual: "إرسال الموضوع المخصص إلى محرك أثر السحابي",
      approve: "اعتماد الفكرة وإطلاق الإنتاج السحابي",
      hunt: "إطلاق صائد الوقائع ومحكمة الأفكار",
      reject: "تسجيل الملاحظة وطلب فكرة بديلة",
    };
    const label = actionLabelMap[submittingAction];
    return {
      visible: true,
      working: true,
      status: "queued",
      steps: [label],
      workingLabel: label,
      doneLabel: "اكتمل الإنتاج خلال",
      statusTone: "gold",
      startedAt: sessionTrace?.startedAt || nowMs,
      elapsedSeconds: 0,
      subtitle: sessionTrace?.topicLabel || null,
      completedEpisode: null,
      errorMessage: null,
      actionType: submittingAction,
    };
  }

  // 2. Real backend progress payload from GET /api/pipeline-progress (zero fake timers)
  if (liveProgress && !liveProgress.ok && !sessionTrace) {
    return idleView;
  }

  if (
    liveProgress &&
    liveProgress.ok &&
    liveProgress.status !== "idle" &&
    !isRunOrEpisodeDismissed(liveProgress.run_id, liveProgress.episode_id, dismissedIds)
  ) {
    const isWorking = Boolean(liveProgress.active);
    const isErr = liveProgress.status === "failed";
    const parsedStarted = liveProgress.started_at ? Date.parse(liveProgress.started_at) : NaN;
    const isStaleLive =
      isWorking && Number.isFinite(parsedStarted) && nowMs - parsedStarted > MAX_SESSION_AGE_MS;
    if (isStaleLive) {
      return idleView;
    }
    const safeStarted =
      Number.isFinite(parsedStarted) && parsedStarted > 0 && nowMs - parsedStarted <= MAX_SESSION_AGE_MS
        ? parsedStarted
        : sessionTrace?.startedAt ?? null;
    const safeSteps = Array.isArray(liveProgress.steps)
      ? liveProgress.steps.filter((s) => typeof s === "string" && s.trim().length > 0)
      : [];

    const workingLabel =
      liveProgress.current_label ||
      safeSteps[safeSteps.length - 1] ||
      "جاري الإنتاج في محرك أثر السحابي";

    return {
      visible: true,
      working: isWorking,
      status: liveProgress.status,
      steps: safeSteps,
      workingLabel,
      doneLabel: isErr ? "توقّف الإنتاج السحابي بعد" : "اكتمل إنتاج الفيديو خلال",
      statusTone: isErr ? "error" : "gold",
      startedAt: safeStarted,
      elapsedSeconds:
        typeof liveProgress.elapsed_seconds === "number"
          ? Math.max(0, liveProgress.elapsed_seconds)
          : null,
      subtitle: liveProgress.episode?.title || sessionTrace?.topicLabel || null,
      completedEpisode: !isErr && liveProgress.episode ? liveProgress.episode : null,
      errorMessage: isErr ? liveProgress.error_message || "تعذر إكمال تشغيل المحرك السحابي." : null,
      actionType,
    };
  }

  // 3. Previously tracked session already settled locally (e.g. direct HTTP trigger failure)
  if (sessionTrace?.settled) {
    const isErr = sessionTrace.outcome === "failure";
    const elapsedSec =
      typeof sessionTrace.settledAt === "number"
        ? Math.max(0.1, Math.min(7200, (sessionTrace.settledAt - sessionTrace.startedAt) / 1000))
        : 0;
    return {
      visible: true,
      working: false,
      status: isErr ? "failed" : "completed",
      steps: [isErr ? sessionTrace.errorMessage || "توقّف التشغيل السحابي" : "اكتمل الإنتاج"],
      workingLabel: "جاري الإنتاج في استوديو أثر السحابي",
      doneLabel: isErr ? "توقّف الإنتاج السحابي بعد" : "اكتمل الإنتاج خلال",
      statusTone: isErr ? "error" : "gold",
      startedAt: sessionTrace.startedAt,
      elapsedSeconds: elapsedSec,
      subtitle: sessionTrace.topicLabel || null,
      completedEpisode: null,
      errorMessage: isErr ? sessionTrace.errorMessage || "تعذر إكمال تشغيل المحرك السحابي." : null,
      actionType,
    };
  }

  // 4. Live dashboard fallback if an active GitHub queue or fresh tracked session is running before pipeline-progress responds
  const pq = dashboard?.telemetry?.production_queue;
  const freshActiveRuns = (pq?.runs || []).filter((r) => {
    if (isRunOrEpisodeDismissed(r?.id, null, dismissedIds)) return false;
    const startMs = r?.created_at ? Date.parse(r.created_at) : NaN;
    if (Number.isFinite(startMs) && nowMs - startMs > MAX_SESSION_AGE_MS) return false;
    return true;
  });
  const activeRun = findMatchedActiveRun(freshActiveRuns, sessionTrace);
  const trackedEp = (dashboard?.episodes || []).find((ep) =>
    sessionTrace?.episodeId ? ep.id === sessionTrace.episodeId : false,
  );
  const trackedVideoReady = Boolean(trackedEp && resolveEpisodeVideoUrl(trackedEp));
  if (trackedEp && (trackedEp.status === "completed" || trackedVideoReady)) {
    return {
      visible: true,
      working: false,
      status: "completed",
      steps: ["حفظ الفيديو وأغلفة العرض في أرشيف أثر"],
      workingLabel: "جاري الإنتاج السحابي",
      doneLabel: "اكتمل إنتاج الفيديو خلال",
      statusTone: "gold",
      startedAt: sessionTrace?.startedAt || nowMs,
      elapsedSeconds: sessionTrace ? Math.max(0, (nowMs - sessionTrace.startedAt) / 1000) : null,
      subtitle: trackedEp.title || sessionTrace?.topicLabel || null,
      completedEpisode: trackedEp,
      errorMessage: null,
      actionType,
    };
  }

  const isSessionActive = Boolean(
    sessionTrace &&
      !sessionTrace.settled &&
      !isRunOrEpisodeDismissed(sessionTrace.runId, sessionTrace.episodeId, dismissedIds) &&
      liveProgress?.status !== "idle" &&
      nowMs - sessionTrace.startedAt < 90_000,
  );
  // Only treat queue as LIVE when GitHub Actions actually reports a non-dismissed, non-stale active run
  const queueLive = Boolean(activeRun);
  if (!isSessionActive && !queueLive) {
    return idleView;
  }

  const runStartMs = activeRun?.created_at ? Date.parse(activeRun.created_at) : NaN;
  const startedAt =
    sessionTrace?.startedAt ??
    (Number.isFinite(runStartMs) && nowMs - runStartMs <= MAX_SESSION_AGE_MS ? runStartMs : null);

  return {
    visible: true,
    working: true,
    status: activeRun?.status === "in_progress" ? "in_progress" : "queued",
    steps: [
      activeRun?.status === "in_progress"
        ? "جاري تنفيذ خط الإنتاج السحابي..."
        : "في انتظار بدء التنفيذ على خادم الإنتاج...",
    ],
    workingLabel:
      activeRun?.status === "in_progress"
        ? "جاري تنفيذ خط الإنتاج السحابي..."
        : "في انتظار بدء التنفيذ على خادم الإنتاج...",
    doneLabel: "اكتمل إنتاج الفيديو خلال",
    statusTone: "gold",
    startedAt,
    elapsedSeconds: startedAt ? Math.max(0, (nowMs - startedAt) / 1000) : 0,
    subtitle: sessionTrace?.topicLabel || trackedEp?.title || null,
    completedEpisode: null,
    errorMessage: null,
    actionType,
  };
}
