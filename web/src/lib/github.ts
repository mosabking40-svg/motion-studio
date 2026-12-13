import { formatNetworkErrorAr } from "./arabic";
import { safeReadJsonResponse } from "./http";
import { recordStudioIncident } from "./studioDiagnostics";
import type { GitHubSettings, WorkflowMode } from "../types";

const STORAGE_KEY = "athar_studio_github_settings";
const WORKFLOW_FILE = "render-video.yml";

export const DEFAULT_GITHUB_SETTINGS: GitHubSettings = {
  owner: "mosabking40-svg",
  repo: "motion-studio",
  branch: "main",
  pat: "",
};

const sanitizeHeaderToken = (val: string | undefined): string =>
  (val || "")
    .replace(/[\r\n\t\u200B-\u200D\uFEFF]/g, "")
    .replace(/[^\x21-\x7E]/g, "")
    .trim();

export function loadGitHubSettings(): GitHubSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_GITHUB_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GitHubSettings>;
    return {
      owner: sanitizeHeaderToken(parsed.owner) || DEFAULT_GITHUB_SETTINGS.owner,
      repo: sanitizeHeaderToken(parsed.repo) || DEFAULT_GITHUB_SETTINGS.repo,
      branch: sanitizeHeaderToken(parsed.branch) || DEFAULT_GITHUB_SETTINGS.branch,
      pat: sanitizeHeaderToken(parsed.pat),
    };
  } catch {
    return DEFAULT_GITHUB_SETTINGS;
  }
}

export function saveGitHubSettings(settings: GitHubSettings): GitHubSettings {
  const clean: GitHubSettings = {
    owner: sanitizeHeaderToken(settings.owner) || DEFAULT_GITHUB_SETTINGS.owner,
    repo: sanitizeHeaderToken(settings.repo) || DEFAULT_GITHUB_SETTINGS.repo,
    branch: sanitizeHeaderToken(settings.branch) || DEFAULT_GITHUB_SETTINGS.branch,
    pat: sanitizeHeaderToken(settings.pat),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
}

export function isGitHubConfigured(settings: GitHubSettings): boolean {
  return Boolean(
    sanitizeHeaderToken(settings.owner) &&
      sanitizeHeaderToken(settings.repo) &&
      sanitizeHeaderToken(settings.pat),
  );
}

export function getActionsUrl(settings: GitHubSettings): string {
  const owner = sanitizeHeaderToken(settings.owner) || DEFAULT_GITHUB_SETTINGS.owner;
  const repo = sanitizeHeaderToken(settings.repo) || DEFAULT_GITHUB_SETTINGS.repo;
  return `https://github.com/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}`;
}

export async function testGitHubConnection(settings: GitHubSettings): Promise<void> {
  if (!isGitHubConfigured(settings)) {
    throw new Error("يرجى إدخال اسم المستخدم، اسم المستودع، ومفتاح GITHUB_PAT أولاً.");
  }
  const owner = sanitizeHeaderToken(settings.owner);
  const repo = sanitizeHeaderToken(settings.repo);
  const pat = sanitizeHeaderToken(settings.pat);
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${WORKFLOW_FILE}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${pat}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch (err) {
    const msg = formatNetworkErrorAr(err, "تعذّر الاتصال بـ GitHub.");
    recordStudioIncident({
      severity: "critical",
      source: "GitHub Actions",
      messageAr: msg,
      technicalDetails: `endpoint: GET ${url}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      actionUrl: getActionsUrl(settings),
    });
    throw new Error(msg);
  }

  if (!res.ok) {
    const data = await safeReadJsonResponse<{ message?: string }>(res, "GitHub Actions").catch(() => ({} as { message?: string }));
    const msg = data.message || `HTTP ${res.status}`;
    const errText = `فشل الاتصال بـ GitHub (${msg}). تأكد من صلاحية Actions: Read & Write.`;
    recordStudioIncident({
      severity: "critical",
      source: "GitHub Actions",
      messageAr: errText,
      technicalDetails: `endpoint: GET ${url}\nhttp_status: ${res.status}\ndetail: ${msg}`,
      actionUrl: getActionsUrl(settings),
    });
    throw new Error(errText);
  }
}

export async function triggerAtharWorkflow(
  settings: GitHubSettings,
  episodeId: string,
  mode: WorkflowMode,
  childEpisodeIds?: string[],
): Promise<void> {
  if (!isGitHubConfigured(settings)) {
    const msg = "لم يتم إعداد مفتاح GitHub PAT في الإعدادات. افتح الإعدادات وأدخل الرمز أولاً.";
    recordStudioIncident({
      severity: "critical",
      source: "GitHub Actions",
      messageAr: msg,
      technicalDetails: `workflow: ${WORKFLOW_FILE}\nepisode_id: ${episodeId}\nmode: ${mode}\nerror: GITHUB_PAT missing in browser settings`,
    });
    throw new Error(msg);
  }

  const owner = sanitizeHeaderToken(settings.owner);
  const repo = sanitizeHeaderToken(settings.repo);
  const ref = sanitizeHeaderToken(settings.branch) || "main";
  const pat = sanitizeHeaderToken(settings.pat);
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

  const inputs: Record<string, string> = {
    episode_id: episodeId,
    mode,
  };
  if (childEpisodeIds && childEpisodeIds.length > 0) {
    inputs.child_episode_ids = childEpisodeIds.join(",");
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${pat}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ref,
        inputs,
      }),
    });
  } catch (err) {
    const msg = formatNetworkErrorAr(err, "تعذّر تشغيل GitHub Actions.");
    recordStudioIncident({
      severity: "critical",
      source: "GitHub Actions",
      messageAr: msg,
      technicalDetails: `endpoint: POST ${url}\nepisode_id: ${episodeId}\nmode: ${mode}\nerror: ${err instanceof Error ? err.message : String(err)}`,
      actionUrl: getActionsUrl(settings),
    });
    throw new Error(msg);
  }

  if (!res.ok) {
    const data = await safeReadJsonResponse<{ message?: string }>(res, "GitHub Dispatch").catch(() => ({} as { message?: string }));
    const msg = data.message || `HTTP ${res.status}`;
    const errText = `تعذّر تشغيل GitHub Actions: ${msg}`;
    recordStudioIncident({
      severity: "critical",
      source: "GitHub Actions",
      messageAr: errText,
      technicalDetails: `endpoint: POST ${url}\nhttp_status: ${res.status}\nepisode_id: ${episodeId}\nmode: ${mode}\ndetail: ${msg}`,
      actionUrl: getActionsUrl(settings),
    });
    throw new Error(errText);
  }
}
