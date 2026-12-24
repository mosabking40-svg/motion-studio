import { loadGitHubSettings } from "./github";
import { safeReadJsonResponse } from "./http";
import { recordStudioIncident } from "./studioDiagnostics";
import type {
  AtharBlueprint,
  AtharPillarTag,
  EditorialBlacklistItem,
  EditorialDashboardPayload,
  EditorialDiagnosticsResponse,
  EditorialHealthResponse,
  EditorialPitch,
  PipelineControlFlags,
  StudioIncidentSeverity,
  StudioIncidentSource,
} from "../types/atharStudio";

export const DEFAULT_PIPELINE_FLAGS: PipelineControlFlags = {
  ENABLE_SCRIPT_CRITIC: true,
  ENABLE_CODE_GUARD: true,
  ENABLE_VISUAL_CRITIC: true,
  APPROVAL_MODE: "manual",
};

function buildGithubBridgeHeaders(): Record<string, string> {
  try {
    const gh = loadGitHubSettings();
    const headers: Record<string, string> = {};
    if (gh.pat) headers["X-GitHub-Token"] = gh.pat;
    if (gh.owner) headers["X-GitHub-Owner"] = gh.owner;
    if (gh.repo) headers["X-GitHub-Repo"] = gh.repo;
    if (gh.branch) headers["X-GitHub-Branch"] = gh.branch;
    return headers;
  } catch {
    return {};
  }
}

function classifyIncidentSource(
  defaultSource: StudioIncidentSource,
  rawDetail: string,
): StudioIncidentSource {
  const lower = rawDetail.toLowerCase();
  if (
    lower.includes("github") ||
    lower.includes("workflow") ||
    lower.includes("render-video.yml") ||
    lower.includes("dispatches")
  ) {
    return "GitHub Actions";
  }
  if (lower.includes("supabase") || lower.includes("postgrest")) {
    return "Supabase";
  }
  return defaultSource;
}

function captureApiFailure(opts: {
  endpoint: string;
  method: string;
  httpStatus?: number;
  defaultSource: StudioIncidentSource;
  messageAr: string;
  rawError: string;
  severity?: StudioIncidentSeverity;
  actionUrl?: string;
}): void {
  const severity: StudioIncidentSeverity =
    opts.severity ||
    (opts.httpStatus === 400 || opts.httpStatus === 404 ? "warning" : "critical");
  const source = classifyIncidentSource(opts.defaultSource, opts.rawError);
  recordStudioIncident({
    severity,
    source,
    messageAr: opts.messageAr,
    technicalDetails: [
      `endpoint: ${opts.method} ${opts.endpoint}`,
      `http_status: ${opts.httpStatus ?? "NETWORK_ERROR"}`,
      `raw_error: ${opts.rawError}`,
    ].join("\n"),
    actionUrl: opts.actionUrl,
  });
}

async function callEditorialJson<T>(opts: {
  endpoint: string;
  method?: "GET" | "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: unknown;
  defaultSource: StudioIncidentSource;
  fallbackMessageAr: (status: number) => string;
  validateOk?: (json: T, status: number) => string | null;
}): Promise<T> {
  const method = opts.method || "GET";
  let res: Response;
  try {
    res = await fetch(opts.endpoint, {
      method,
      headers: opts.headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
  } catch (err) {
    const rawError = err instanceof Error ? err.message : String(err);
    const messageAr = `${opts.fallbackMessageAr(0)} — تعذر الوصول إلى الخادم.`;
    captureApiFailure({
      endpoint: opts.endpoint,
      method,
      defaultSource: opts.defaultSource,
      messageAr,
      rawError,
      severity: "critical",
    });
    throw new Error(messageAr);
  }

  let json: T;
  try {
    json = await safeReadJsonResponse<T>(res, opts.endpoint);
  } catch (err) {
    const rawError = err instanceof Error ? err.message : String(err);
    captureApiFailure({
      endpoint: opts.endpoint,
      method,
      httpStatus: res.status,
      defaultSource: opts.defaultSource,
      messageAr: rawError,
      rawError,
      severity: "critical",
    });
    throw new Error(rawError);
  }

  const customErr = opts.validateOk ? opts.validateOk(json, res.status) : null;
  if (customErr) {
    captureApiFailure({
      endpoint: opts.endpoint,
      method,
      httpStatus: res.status,
      defaultSource: opts.defaultSource,
      messageAr: customErr,
      rawError: customErr,
    });
    throw new Error(customErr);
  }

  return json;
}

export async function fetchEditorialDashboard(): Promise<EditorialDashboardPayload> {
  return callEditorialJson<EditorialDashboardPayload>({
    endpoint: "/api/editorial/dashboard",
    method: "GET",
    headers: {
      Accept: "application/json",
      ...buildGithubBridgeHeaders(),
    },
    defaultSource: "API",
    fallbackMessageAr: (status) => `تعذر تحميل غرفة القرار (HTTP ${status})`,
    validateOk: (json, status) =>
      !status || status >= 400 || !json.ok
        ? json.error || `تعذر تحميل غرفة القرار (HTTP ${status})`
        : null,
  });
}

export async function approveEditorialPitch(payload: {
  pitch_id: string;
  flags: PipelineControlFlags;
}): Promise<{
  ok: boolean;
  pitch: EditorialPitch;
  episode: { id: string; slug: string; file_number?: number | null };
  dispatched_at?: string;
}> {
  return callEditorialJson({
    endpoint: "/api/editorial/pitches/approve",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: payload,
    defaultSource: "توليد الفيديو",
    fallbackMessageAr: (status) =>
      `تعذر اعتماد الفكرة وإطلاق الإنتاج (HTTP ${status})`,
    validateOk: (
      json: {
        ok: boolean;
        pitch: EditorialPitch;
        episode: { id: string; slug: string; file_number?: number | null };
        error?: string;
      },
      status,
    ) =>
      status >= 400 || !json.ok
        ? json.error || `تعذر اعتماد الفكرة وإطلاق الإنتاج (HTTP ${status})`
        : null,
  });
}

export async function rejectEditorialPitch(payload: {
  pitch_id: string;
  rejection_note: string;
  blueprint?: AtharBlueprint;
  flags: PipelineControlFlags;
}): Promise<{ ok: boolean; pitch: EditorialPitch; hunt_triggered: boolean }> {
  return callEditorialJson({
    endpoint: "/api/editorial/pitches/reject",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: payload,
    defaultSource: "API",
    fallbackMessageAr: (status) => `تعذر رفض الفكرة وطلب بديل (HTTP ${status})`,
    validateOk: (
      json: {
        ok: boolean;
        pitch: EditorialPitch;
        hunt_triggered: boolean;
        error?: string;
      },
      status,
    ) =>
      status >= 400 || !json.ok
        ? json.error || `تعذر رفض الفكرة وطلب بديل (HTTP ${status})`
        : null,
  });
}

export async function dispatchFactoryDraft(payload: {
  blueprint: AtharBlueprint;
  pillar_tag?: AtharPillarTag;
  topic?: string;
  fast_test_45s?: boolean;
}): Promise<{
  ok: boolean;
  action: string;
  stage: string;
  mode: string;
  fast_test_45s?: boolean;
  dispatched_at?: string;
  episode?: { id: string; slug: string };
}> {
  return callEditorialJson({
    endpoint: "/api/factory-gate",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: {
      action: "dispatch_draft",
      stage: "draft",
      blueprint: payload.blueprint,
      ...(payload.pillar_tag ? { pillar_tag: payload.pillar_tag } : {}),
      ...(payload.fast_test_45s ? { fast_test_45s: true } : {}),
      topic: payload.topic?.trim() || "autopilot",
    },
    defaultSource: "توليد الفيديو",
    fallbackMessageAr: (status) =>
      `تعذر إطلاق مسودة الإنتاج الجديدة (HTTP ${status})`,
    validateOk: (
      json: {
        ok: boolean;
        action: string;
        stage: string;
        mode: string;
        episode?: { id: string; slug: string };
        error?: string;
      },
      status,
    ) =>
      status >= 400 || !json.ok
        ? json.error || `تعذر إطلاق مسودة الإنتاج الجديدة (HTTP ${status})`
        : null,
  });
}

export async function requestEditorialPitchOrTopic(payload: {
  action: "hunt" | "manual_topic";
  blueprint: AtharBlueprint;
  pillar_tag?: AtharPillarTag;
  topic?: string;
  stage?: "draft" | "render";
  flags: PipelineControlFlags;
}): Promise<{
  ok: boolean;
  action: string;
  stage?: string;
  mode?: string;
  dispatched_at?: string;
  episode?: { id: string; slug: string };
}> {
  return callEditorialJson({
    endpoint: "/api/editorial/pitches/request",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: {
      ...payload,
      stage: payload.stage || "draft",
    },
    defaultSource: "توليد الفيديو",
    fallbackMessageAr: (status) =>
      `تعذر إرسال الطلب إلى المحرك السحابي (HTTP ${status})`,
    validateOk: (
      json: {
        ok: boolean;
        action: string;
        episode?: { id: string; slug: string };
        error?: string;
      },
      status,
    ) =>
      status >= 400 || !json.ok
        ? json.error || `تعذر إرسال الطلب إلى المحرك السحابي (HTTP ${status})`
        : null,
  });
}

export async function fetchEditorialBlacklist(): Promise<EditorialBlacklistItem[]> {
  const json = await callEditorialJson<{
    ok: boolean;
    items: EditorialBlacklistItem[];
    error?: string;
  }>({
    endpoint: "/api/editorial/blacklist",
    method: "GET",
    headers: { Accept: "application/json" },
    defaultSource: "Supabase",
    fallbackMessageAr: (status) => `تعذر تحميل القائمة السوداء (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok
        ? data.error || `تعذر تحميل القائمة السوداء (HTTP ${status})`
        : null,
  });
  return Array.isArray(json.items) ? json.items : [];
}

export async function addEditorialBlacklistTerm(payload: {
  term: string;
  category: string;
  notes?: string;
}): Promise<EditorialBlacklistItem> {
  const json = await callEditorialJson<{
    ok: boolean;
    item?: EditorialBlacklistItem;
    error?: string;
  }>({
    endpoint: "/api/editorial/blacklist",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    defaultSource: "Supabase",
    fallbackMessageAr: (status) => `تعذر إضافة المصطلح المحظور (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok || !data.item
        ? data.error || `تعذر إضافة المصطلح المحظور (HTTP ${status})`
        : null,
  });
  return json.item!;
}

export async function deleteEditorialBlacklistTerm(id: string): Promise<void> {
  await callEditorialJson<{ ok: boolean; error?: string }>({
    endpoint: `/api/editorial/blacklist?id=${encodeURIComponent(id)}`,
    method: "DELETE",
    headers: { Accept: "application/json" },
    defaultSource: "Supabase",
    fallbackMessageAr: (status) => `تعذر حذف المصطلح من القائمة (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok
        ? data.error || `تعذر حذف المصطلح من القائمة (HTTP ${status})`
        : null,
  });
}

export async function fetchEditorialHealth(): Promise<EditorialHealthResponse> {
  const endpoint = "/api/editorial/health";
  const json = await callEditorialJson<EditorialHealthResponse>({
    endpoint,
    method: "GET",
    headers: {
      Accept: "application/json",
      ...buildGithubBridgeHeaders(),
    },
    defaultSource: "API",
    fallbackMessageAr: (status) => `تعذر فحص حالة البنية التحتية (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400
        ? data.error || `تعذر فحص حالة البنية التحتية (HTTP ${status})`
        : null,
  });

  if (!json.supabase?.ok) {
    captureApiFailure({
      endpoint,
      method: "GET",
      httpStatus: json.supabase?.http_status ?? 503,
      defaultSource: "Supabase",
      messageAr: `فشل فحص اتصال Supabase: ${json.supabase?.detail || "غير متصل"}`,
      rawError: json.supabase?.detail || "Supabase health check failed",
    });
  }
  if (!json.github_actions?.ok) {
    captureApiFailure({
      endpoint,
      method: "GET",
      httpStatus: json.github_actions?.http_status ?? 503,
      defaultSource: "GitHub Actions",
      messageAr: `فشل فحص اتصال GitHub Actions: ${json.github_actions?.detail || "غير متصل"}`,
      rawError: json.github_actions?.detail || "GitHub Actions health check failed",
    });
  }

  return json;
}

export async function fetchEditorialDiagnostics(): Promise<EditorialDiagnosticsResponse> {
  return callEditorialJson<EditorialDiagnosticsResponse>({
    endpoint: "/api/editorial/diagnostics",
    method: "GET",
    headers: {
      Accept: "application/json",
      ...buildGithubBridgeHeaders(),
    },
    defaultSource: "API",
    fallbackMessageAr: (status) =>
      `تعذر تشغيل الفحص التشخيصي للاستوديو (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400
        ? data.error || `تعذر تشغيل الفحص التشخيصي للاستوديو (HTTP ${status})`
        : null,
  });
}

export async function saveEditorialPipelineFlags(
  flags: PipelineControlFlags,
): Promise<{
  flags: PipelineControlFlags;
  supabase_synced: boolean;
  github_vars_synced: boolean;
}> {
  const json = await callEditorialJson<{
    ok: boolean;
    flags: PipelineControlFlags;
    supabase_synced: boolean;
    github_vars_synced: boolean;
    error?: string;
  }>({
    endpoint: "/api/editorial/settings",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: { flags },
    defaultSource: "API",
    fallbackMessageAr: (status) => `تعذر حفظ إعدادات المحرك (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok
        ? data.error || `تعذر حفظ إعدادات المحرك (HTTP ${status})`
        : null,
  });
  return {
    flags: json.flags,
    supabase_synced: json.supabase_synced,
    github_vars_synced: json.github_vars_synced,
  };
}

export async function deleteEditorialEpisode(episodeId: string): Promise<void> {
  await callEditorialJson<{ ok: boolean; error?: string }>({
    endpoint: `/api/editorial/episode?id=${encodeURIComponent(episodeId)}`,
    method: "DELETE",
    headers: { Accept: "application/json" },
    defaultSource: "Supabase",
    fallbackMessageAr: (status) => `تعذر حذف المحاولة غير المكتملة (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok
        ? data.error || `تعذر حذف المحاولة غير المكتملة (HTTP ${status})`
        : null,
  });
}

export async function retryEditorialEpisode(payload: {
  episode_id: string;
  flags: PipelineControlFlags;
}): Promise<{ ok?: boolean; episode_id?: string; dispatched_at?: string }> {
  return callEditorialJson<{ ok: boolean; episode_id?: string; dispatched_at?: string; error?: string }>({
    endpoint: "/api/editorial/episode",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: payload,
    defaultSource: "توليد الفيديو",
    fallbackMessageAr: (status) => `تعذر إعادة تشغيل إنتاج الحلقة (HTTP ${status})`,
    validateOk: (data, status) =>
      status >= 400 || !data.ok
        ? data.error || `تعذر إعادة تشغيل إنتاج الحلقة (HTTP ${status})`
        : null,
  });
}
