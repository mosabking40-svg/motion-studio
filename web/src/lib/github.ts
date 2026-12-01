import type { GitHubSettings, WorkflowMode } from "../types";

const STORAGE_KEY = "athar_studio_github_settings";
const WORKFLOW_FILE = "render-video.yml";

export const DEFAULT_GITHUB_SETTINGS: GitHubSettings = {
  owner: "mosabking40-svg",
  repo: "motion-studio",
  branch: "main",
  pat: "",
};

export function loadGitHubSettings(): GitHubSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_GITHUB_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GitHubSettings>;
    return {
      owner: (parsed.owner || DEFAULT_GITHUB_SETTINGS.owner).trim(),
      repo: (parsed.repo || DEFAULT_GITHUB_SETTINGS.repo).trim(),
      branch: (parsed.branch || DEFAULT_GITHUB_SETTINGS.branch).trim(),
      pat: (parsed.pat || "").trim(),
    };
  } catch {
    return DEFAULT_GITHUB_SETTINGS;
  }
}

export function saveGitHubSettings(settings: GitHubSettings): void {
  const clean: GitHubSettings = {
    owner: settings.owner.trim() || DEFAULT_GITHUB_SETTINGS.owner,
    repo: settings.repo.trim() || DEFAULT_GITHUB_SETTINGS.repo,
    branch: settings.branch.trim() || DEFAULT_GITHUB_SETTINGS.branch,
    pat: settings.pat.trim(),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}

export function isGitHubConfigured(settings: GitHubSettings): boolean {
  return Boolean(settings.owner.trim() && settings.repo.trim() && settings.pat.trim());
}

export function getActionsUrl(settings: GitHubSettings): string {
  const owner = settings.owner.trim() || DEFAULT_GITHUB_SETTINGS.owner;
  const repo = settings.repo.trim() || DEFAULT_GITHUB_SETTINGS.repo;
  return `https://github.com/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}`;
}

export async function testGitHubConnection(settings: GitHubSettings): Promise<void> {
  if (!isGitHubConfigured(settings)) {
    throw new Error("يرجى إدخال اسم المستخدم، اسم المستودع، ومفتاح GITHUB_PAT أولاً.");
  }
  const url = `https://api.github.com/repos/${encodeURIComponent(settings.owner.trim())}/${encodeURIComponent(settings.repo.trim())}/actions/workflows/${WORKFLOW_FILE}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${settings.pat.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = (data as { message?: string }).message || `HTTP ${res.status}`;
    throw new Error(`فشل الاتصال بـ GitHub (${msg}). تأكد من صلاحية Actions: Read & Write.`);
  }
}

export async function triggerAtharWorkflow(
  settings: GitHubSettings,
  episodeId: string,
  mode: WorkflowMode,
): Promise<void> {
  if (!isGitHubConfigured(settings)) {
    throw new Error("لم يتم إعداد مفتاح GitHub PAT في الإعدادات. افتح الإعدادات وأدخل الرمز أولاً.");
  }

  const owner = settings.owner.trim();
  const repo = settings.repo.trim();
  const ref = settings.branch.trim() || "main";
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${settings.pat.trim()}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ref,
      inputs: {
        episode_id: episodeId,
        mode,
      },
    }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = (data as { message?: string }).message || `HTTP ${res.status}`;
    throw new Error(`تعذّر تشغيل GitHub Actions: ${msg}`);
  }
}
