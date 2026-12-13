import { loadGitHubSettings } from "./github";
import { safeReadJsonResponse } from "./http";
import type {
  AtharBlueprint,
  AtharPillarTag,
  EditorialBlacklistItem,
  EditorialDashboardPayload,
  EditorialHealthResponse,
  EditorialPitch,
  PipelineControlFlags,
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

export async function fetchEditorialDashboard(): Promise<EditorialDashboardPayload> {
  const res = await fetch("/api/editorial/dashboard", {
    method: "GET",
    headers: {
      Accept: "application/json",
      ...buildGithubBridgeHeaders(),
    },
  });
  const json = await safeReadJsonResponse<EditorialDashboardPayload>(
    res,
    "/api/editorial/dashboard",
  );
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر تحميل غرفة القرار (HTTP ${res.status})`);
  }
  return json;
}

export async function approveEditorialPitch(payload: {
  pitch_id: string;
  flags: PipelineControlFlags;
}): Promise<{
  ok: boolean;
  pitch: EditorialPitch;
  episode: { id: string; slug: string; file_number?: number | null };
}> {
  const res = await fetch("/api/editorial/pitches/approve", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    pitch: EditorialPitch;
    episode: { id: string; slug: string; file_number?: number | null };
    error?: string;
  }>(res, "/api/editorial/pitches/approve");
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر اعتماد الفكرة وإطلاق الإنتاج (HTTP ${res.status})`);
  }
  return json;
}

export async function rejectEditorialPitch(payload: {
  pitch_id: string;
  rejection_note: string;
  blueprint?: AtharBlueprint;
  flags: PipelineControlFlags;
}): Promise<{ ok: boolean; pitch: EditorialPitch; hunt_triggered: boolean }> {
  const res = await fetch("/api/editorial/pitches/reject", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    pitch: EditorialPitch;
    hunt_triggered: boolean;
    error?: string;
  }>(res, "/api/editorial/pitches/reject");
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر رفض الفكرة وطلب بديل (HTTP ${res.status})`);
  }
  return json;
}

export async function requestEditorialPitchOrTopic(payload: {
  action: "hunt" | "manual_topic";
  blueprint: AtharBlueprint;
  pillar_tag?: AtharPillarTag;
  topic?: string;
  flags: PipelineControlFlags;
}): Promise<{ ok: boolean; action: string; episode?: { id: string; slug: string } }> {
  const res = await fetch("/api/editorial/pitches/request", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    action: string;
    episode?: { id: string; slug: string };
    error?: string;
  }>(res, "/api/editorial/pitches/request");
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر إرسال الطلب إلى المحرك السحابي (HTTP ${res.status})`);
  }
  return json;
}

export async function fetchEditorialBlacklist(): Promise<EditorialBlacklistItem[]> {
  const res = await fetch("/api/editorial/blacklist", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    items: EditorialBlacklistItem[];
    error?: string;
  }>(res, "/api/editorial/blacklist");
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر تحميل القائمة السوداء (HTTP ${res.status})`);
  }
  return Array.isArray(json.items) ? json.items : [];
}

export async function addEditorialBlacklistTerm(payload: {
  term: string;
  category: string;
  notes?: string;
}): Promise<EditorialBlacklistItem> {
  const res = await fetch("/api/editorial/blacklist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    item?: EditorialBlacklistItem;
    error?: string;
  }>(res, "/api/editorial/blacklist");
  if (!res.ok || !json.ok || !json.item) {
    throw new Error(json.error || `تعذر إضافة المصطلح المحظور (HTTP ${res.status})`);
  }
  return json.item;
}

export async function deleteEditorialBlacklistTerm(id: string): Promise<void> {
  const res = await fetch(`/api/editorial/blacklist?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  const json = await safeReadJsonResponse<{ ok: boolean; error?: string }>(
    res,
    "/api/editorial/blacklist",
  );
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر حذف المصطلح من القائمة (HTTP ${res.status})`);
  }
}

export async function fetchEditorialHealth(): Promise<EditorialHealthResponse> {
  const res = await fetch("/api/editorial/health", {
    method: "GET",
    headers: {
      Accept: "application/json",
      ...buildGithubBridgeHeaders(),
    },
  });
  const json = await safeReadJsonResponse<EditorialHealthResponse>(
    res,
    "/api/editorial/health",
  );
  return json;
}

export async function saveEditorialPipelineFlags(
  flags: PipelineControlFlags,
): Promise<{
  flags: PipelineControlFlags;
  supabase_synced: boolean;
  github_vars_synced: boolean;
}> {
  const res = await fetch("/api/editorial/settings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildGithubBridgeHeaders(),
    },
    body: JSON.stringify({ flags }),
  });
  const json = await safeReadJsonResponse<{
    ok: boolean;
    flags: PipelineControlFlags;
    supabase_synced: boolean;
    github_vars_synced: boolean;
    error?: string;
  }>(res, "/api/editorial/settings");
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `تعذر حفظ إعدادات المحرك (HTTP ${res.status})`);
  }
  return {
    flags: json.flags,
    supabase_synced: json.supabase_synced,
    github_vars_synced: json.github_vars_synced,
  };
}
