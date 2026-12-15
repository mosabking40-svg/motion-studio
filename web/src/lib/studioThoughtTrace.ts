import { resolveEpisodeVideoUrl } from "./archiveHelpers";
import type {
  AtharEpisode,
  EditorialDashboardPayload,
  GitHubWorkflowRunSummary,
} from "../types/atharStudio";

export const ATHAR_PRODUCTION_STEPS: readonly string[] = [
  "إرسال الطلب إلى محرك أثر السحابي",
  "صيد الوقائع والتحقق من المصادر",
  "محكمة الأفكار وبناء السكربت العربي",
  "تدقيق مجلس النقّاد وتجهيز الأصول البصرية",
  "تجميع المشاهد والرندر السحابي للفيديو",
  "رفع الفيديو وحفظه في أرشيف أثر",
];

export type GenerationTriggerAction = "manual" | "approve" | "hunt" | "reject";

export interface StoredStudioGenerationSession {
  action: GenerationTriggerAction;
  topicLabel: string;
  episodeId?: string | null;
  pitchId?: string | null;
  startedAt: number;
  settled?: boolean;
  settledAt?: number;
  outcome?: "success" | "failure";
  errorMessage?: string | null;
}

const SESSION_KEY = "athar_live_generation_trace_v1";

export function readStoredStudioGenerationSession(): StoredStudioGenerationSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStudioGenerationSession;
    if (!parsed || typeof parsed.startedAt !== "number") return null;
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
    if (!value) {
      window.sessionStorage.removeItem(SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export interface StudioThoughtTraceView {
  visible: boolean;
  working: boolean;
  activeStepIndex: number;
  steps: string[];
  workingLabel: string;
  doneLabel: string;
  statusTone: "gold" | "error";
  startedAt: number;
  elapsedSeconds?: number;
  subtitle: string | null;
  completedEpisode: AtharEpisode | null;
  errorMessage: string | null;
  actionType: GenerationTriggerAction | "live_queue";
}

function inferStepFromGithubRuns(
  activeRun: GitHubWorkflowRunSummary | undefined,
  actionType: GenerationTriggerAction | "live_queue",
): number | null {
  if (!activeRun || !Array.isArray(activeRun.jobs) || activeRun.jobs.length === 0) {
    return null;
  }
  const genJob = activeRun.jobs.find((j) => /generate/i.test(j.name));
  const renderJob = activeRun.jobs.find((j) => /render/i.test(j.name));

  if (renderJob && (renderJob.status === "in_progress" || renderJob.status === "completed")) {
    const steps = renderJob.steps || [];
    const currentStep =
      steps.find((s) => s.status === "in_progress") ||
      [...steps].reverse().find((s) => s.status === "completed");
    const stepName = currentStep?.name || "";
    if (/Publish MP4|Upload A\/B|Upload video/i.test(stepName)) {
      return 5;
    }
    if (/Render final MP4|Optimize MP4|Verify output/i.test(stepName)) {
      return 4;
    }
    return 3;
  }

  if (genJob && genJob.status === "in_progress") {
    const steps = genJob.steps || [];
    const currentStep =
      steps.find((s) => s.status === "in_progress") ||
      [...steps].reverse().find((s) => s.status === "completed");
    const stepName = currentStep?.name || "";
    if (/Generate script|Gemini/i.test(stepName)) {
      return actionType === "approve" ? 3 : 2;
    }
    return 1;
  }

  return 0;
}

function findTrackedEpisode(
  episodes: AtharEpisode[],
  sessionTrace: StoredStudioGenerationSession | null,
): AtharEpisode | null {
  if (sessionTrace?.episodeId) {
    const exact = episodes.find((e) => e.id === sessionTrace.episodeId);
    if (exact) return exact;
  }
  if (sessionTrace?.pitchId) {
    const byPitch = episodes.find((e) => e.script_json?.pitch_id === sessionTrace.pitchId);
    if (byPitch) return byPitch;
  }
  return (
    episodes.find((ep) => {
      const st = String(ep.raw_status || ep.status || "").trim().toLowerCase();
      return st === "rendering" || st === "in_progress" || st === "queued" || st === "drafting";
    }) || null
  );
}

export function deriveStudioThoughtTraceState(params: {
  sessionTrace: StoredStudioGenerationSession | null;
  dashboard: EditorialDashboardPayload | null;
  submittingAction: "approve" | "reject" | "hunt" | "manual" | null;
  nowMs?: number;
}): StudioThoughtTraceView {
  const { sessionTrace, dashboard, submittingAction, nowMs = Date.now() } = params;
  const steps = [...ATHAR_PRODUCTION_STEPS];
  const episodes = dashboard?.episodes || [];
  const pq = dashboard?.telemetry?.production_queue;
  const activeRun = pq?.runs?.[0];
  const latestRun = pq?.latest_runs?.[0] || activeRun;
  const queueLive = pq?.state === "LIVE" || Boolean(activeRun);

  // Immediately show Step 0 when user submits an action before HTTP returns
  if (submittingAction) {
    const actionLabelMap: Record<NonNullable<typeof submittingAction>, string> = {
      manual: "جاري إرسال الموضوع المخصص لمحرك أثر السحابي",
      approve: "جاري اعتماد الفكرة وإطلاق الإنتاج السحابي",
      hunt: "جاري تشغيل صائد الوقائع ومحكمة الأفكار",
      reject: "جاري تسجيل الملاحظة وطلب فكرة بديلة",
    };
    return {
      visible: true,
      working: true,
      activeStepIndex: 0,
      steps,
      workingLabel: actionLabelMap[submittingAction],
      doneLabel: "اكتمل إنتاج الحلقة خلال",
      statusTone: "gold",
      startedAt: sessionTrace?.startedAt || nowMs,
      subtitle: sessionTrace?.topicLabel || null,
      completedEpisode: null,
      errorMessage: null,
      actionType: submittingAction,
    };
  }

  const trackedEp = findTrackedEpisode(episodes, sessionTrace);
  const actionType: GenerationTriggerAction | "live_queue" =
    sessionTrace?.action || "live_queue";

  // Check if a previously tracked run or session already settled
  if (sessionTrace?.settled) {
    const isErr = sessionTrace.outcome === "failure";
    const elapsedSec =
      typeof sessionTrace.settledAt === "number"
        ? Math.max(0.1, (sessionTrace.settledAt - sessionTrace.startedAt) / 1000)
        : undefined;
    return {
      visible: true,
      working: false,
      activeStepIndex: isErr ? 4 : steps.length,
      steps,
      workingLabel: "جاري إنتاج الحلقة في استوديو أثر السحابي",
      doneLabel: isErr ? "توقّف الإنتاج السحابي بعد" : "اكتمل إنتاج الحلقة خلال",
      statusTone: isErr ? "error" : "gold",
      startedAt: sessionTrace.startedAt,
      elapsedSeconds: elapsedSec,
      subtitle: sessionTrace.topicLabel || null,
      completedEpisode: !isErr ? trackedEp : null,
      errorMessage: isErr ? sessionTrace.errorMessage || "تعذر إكمال تشغيل المحرك السحابي." : null,
      actionType,
    };
  }

  const trackedStatus = String(trackedEp?.raw_status || trackedEp?.status || "").toLowerCase();
  const hasRealVideo = Boolean(trackedEp && resolveEpisodeVideoUrl(trackedEp));

  // Settled: completed episode with real video_url
  if (trackedEp && (trackedStatus === "completed" || hasRealVideo)) {
    return {
      visible: true,
      working: false,
      activeStepIndex: steps.length,
      steps,
      workingLabel: "جاري إنتاج الحلقة في استوديو أثر السحابي",
      doneLabel: "اكتمل إنتاج الحلقة خلال",
      statusTone: "gold",
      startedAt: sessionTrace?.startedAt || Date.parse(trackedEp.created_at) || nowMs,
      subtitle: trackedEp.title || sessionTrace?.topicLabel || null,
      completedEpisode: trackedEp,
      errorMessage: null,
      actionType,
    };
  }

  // Settled (Error): tracked episode failed or matching GitHub Actions run concluded failure
  if (trackedEp && trackedStatus === "failed") {
    return {
      visible: true,
      working: false,
      activeStepIndex: 3,
      steps,
      workingLabel: "جاري إنتاج الحلقة في استوديو أثر السحابي",
      doneLabel: "توقّف الإنتاج السحابي بعد",
      statusTone: "error",
      startedAt: sessionTrace?.startedAt || Date.parse(trackedEp.created_at) || nowMs,
      subtitle: trackedEp.title || sessionTrace?.topicLabel || null,
      completedEpisode: null,
      errorMessage: trackedEp.error_log || "فشل التنفيذ أثناء الإنتاج السحابي.",
      actionType,
    };
  }

  // Hunt-only session completes when pending_pitch arrives and queue goes idle
  if (
    sessionTrace &&
    (sessionTrace.action === "hunt" || sessionTrace.action === "reject") &&
    !queueLive &&
    dashboard?.pending_pitch &&
    Date.parse(dashboard.pending_pitch.created_at || "") >= sessionTrace.startedAt - 15000
  ) {
    return {
      visible: true,
      working: false,
      activeStepIndex: 3,
      steps,
      workingLabel: "جاري صيد الوقائع ومحاكمة الأفكار",
      doneLabel: "جاهز للمراجعة في غرفة القرار خلال",
      statusTone: "gold",
      startedAt: sessionTrace.startedAt,
      subtitle: dashboard.pending_pitch.title,
      completedEpisode: null,
      errorMessage: null,
      actionType,
    };
  }

  // Hunt or manual session when latest workflow failed while queue stopped
  if (
    sessionTrace &&
    !queueLive &&
    latestRun?.status === "completed" &&
    latestRun.conclusion &&
    latestRun.conclusion !== "success" &&
    Date.parse(latestRun.created_at || "") >= sessionTrace.startedAt - 15000
  ) {
    return {
      visible: true,
      working: false,
      activeStepIndex: 3,
      steps,
      workingLabel: "جاري المعالجة في محرك أثر السحابي",
      doneLabel: "توقّف التشغيل السحابي بعد",
      statusTone: "error",
      startedAt: sessionTrace.startedAt,
      subtitle: sessionTrace.topicLabel || null,
      completedEpisode: null,
      errorMessage: `انتهى تشغيل GitHub Actions بالحالة: ${latestRun.conclusion}`,
      actionType,
    };
  }

  // Live active state (either from active queue/episode or freshly dispatched session)
  const isActiveSession = Boolean(sessionTrace && !sessionTrace.settled);
  if (!queueLive && !trackedEp && !isActiveSession) {
    return {
      visible: false,
      working: false,
      activeStepIndex: 0,
      steps,
      workingLabel: "",
      doneLabel: "",
      statusTone: "gold",
      startedAt: nowMs,
      subtitle: null,
      completedEpisode: null,
      errorMessage: null,
      actionType,
    };
  }

  // Derive active step index from real polled signals
  let inferredIdx = inferStepFromGithubRuns(activeRun, actionType);
  if (inferredIdx === null) {
    const scenesLen = Array.isArray(trackedEp?.script_json?.scenes)
      ? trackedEp.script_json!.scenes!.length
      : 0;
    const hasCriticReport = Boolean(
      trackedEp?.critic_report || trackedEp?.script_json?.critic_council_report,
    );
    if (trackedEp?.status === "rendering" && hasRealVideo) {
      inferredIdx = 5;
    } else if (trackedEp?.status === "rendering" && hasCriticReport) {
      inferredIdx = 4;
    } else if (trackedEp?.status === "rendering" && scenesLen > 0) {
      inferredIdx = 3;
    } else if (trackedEp?.status === "rendering" || actionType === "approve") {
      inferredIdx = 3;
    } else if (trackedEp?.status === "drafting") {
      inferredIdx = 2;
    } else {
      inferredIdx = 1;
    }
  }

  const startedAt =
    sessionTrace?.startedAt ||
    (activeRun?.created_at ? Date.parse(activeRun.created_at) : undefined) ||
    (trackedEp?.created_at ? Date.parse(trackedEp.created_at) : undefined) ||
    nowMs;

  return {
    visible: true,
    working: true,
    activeStepIndex: Math.max(0, Math.min(steps.length - 1, inferredIdx)),
    steps,
    workingLabel:
      inferredIdx >= 4
        ? "جاري تجميع المشاهد والرندر السحابي للفيديو"
        : inferredIdx >= 3
          ? "جاري تدقيق مجلس النقّاد وتجهيز الأصول البصرية"
          : inferredIdx >= 2
            ? "جاري بناء السكربت العربي في محكمة الأفكار"
            : "جاري تشغيل محرك أثر السحابي وصيد الوقائع",
    doneLabel: "اكتمل إنتاج الحلقة خلال",
    statusTone: "gold",
    startedAt: Number.isFinite(startedAt) ? startedAt : nowMs,
    subtitle:
      trackedEp?.title ||
      (trackedEp?.user_prompt && trackedEp.user_prompt !== "autopilot"
        ? trackedEp.user_prompt
        : null) ||
      sessionTrace?.topicLabel ||
      null,
    completedEpisode: null,
    errorMessage: null,
    actionType,
  };
}
