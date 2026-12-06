export const TRACK_B_EPISODE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TRACK_B_VAULT_KEY_NAME_RE = /^[a-z0-9_-]{3,40}$/;
export const TRACK_B_MIN_PASSPHRASE_LENGTH = 16;

export const TRACK_B_ACTIVE_STATUSES = new Set([
  "queued",
  "preparing",
  "rendering",
  "mastering",
]);

const ALLOWED_DOWNLOAD_PROXY_PREFIXES = [
  "https://github.com/mosabking40-svg/motion-studio/releases/download/",
  "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/",
];

export type TrackBVoiceEngine = "kokoro" | "edge_andrew" | "ab_compare";
export type TrackBWhisperModel = "small.en" | "base.en";
export type TrackBVaultProvider = "gemini" | "groq";

export type TrackBEpisodeStatus =
  | "queued"
  | "preparing"
  | "rendering"
  | "mastering"
  | "ready"
  | "dry_run_ready"
  | "failed"
  | (string & {});

export interface TrackBThumbnailBlueprint {
  concept_name: string;
  focal_subject: string;
  contrast_scheme: string;
  overlay_text: string;
}

export interface TrackBYouTubeChapterMark {
  timestamp_mmss: string;
  start_sec: number;
  title: string;
}

export interface TrackBPackagingKit {
  titles?: string[];
  thumbnail_blueprints?: TrackBThumbnailBlueprint[];
  first_5s_alignment_verdict?: boolean;
  youtube_description?: string;
  youtube_chapters?: TrackBYouTubeChapterMark[];
}

export interface TrackBMasterManifest {
  episode_slug?: string;
  dry_run_only?: boolean;
  chapter_count?: number;
  total_frames?: number;
  integrated_lufs?: number | null;
  true_peak_dbtp?: number | null;
  lra?: number | null;
  av_delta_ms?: number | null;
  concat_mode?: string | null;
  file_size_bytes?: number | null;
  sha256?: string | null;
  final_mp4?: string | null;
  chapters_txt?: string | null;
  ab_compare_kokoro_wav?: string | null;
  ab_compare_edge_andrew_wav?: string | null;
  release_url?: string | null;
}

export type TrackBAbCompareUrls =
  | {
      kokoro?: string | null;
      edge_andrew?: string | null;
      kokoro_url?: string | null;
      edge_andrew_url?: string | null;
      [key: string]: string | null | undefined;
    }
  | Array<string | { label?: string; name?: string; url?: string }>;

export interface TrackBEpisode {
  id: string;
  slug: string;
  topic: string;
  target_duration_sec: number;
  voice_engine: TrackBVoiceEngine | string;
  whisper_model: TrackBWhisperModel | string;
  dry_run_only: boolean;
  status: TrackBEpisodeStatus;
  stage: string | null;
  total_frames: number | null;
  chapter_count: number | null;
  video_url: string | null;
  release_url: string | null;
  release_tag: string | null;
  storage_cleaned_at: string | null;
  packaging_kit: TrackBPackagingKit | null;
  chapters_txt: string | null;
  master_manifest: TrackBMasterManifest | null;
  preview_url: string | null;
  storyboard_url: string | null;
  thumb_url: string | null;
  ab_compare_urls: TrackBAbCompareUrls | null;
  error_log: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrackBActionsStateResponse {
  ok: boolean;
  error?: string;
  episodes: TrackBEpisode[];
  vault_configured: boolean;
  admin_pin_ready: boolean;
  github_ready: boolean;
}

export interface TrackBProducePayload {
  topic: string;
  episode_slug: string;
  target_duration_sec: number;
  voice_engine: TrackBVoiceEngine;
  whisper_model: TrackBWhisperModel;
  dry_run_only: boolean;
}

export interface TrackBProduceResponse {
  ok: boolean;
  episode?: TrackBEpisode | null;
  dispatch_status?: "dispatched" | "dispatch_failed" | "not_dispatched";
  workflow?: string;
  error?: string;
  retryAfterSec?: number;
  attemptsRemaining?: number;
}

export interface TrackBCleanupPayload {
  episode_slug: string;
  episode_id?: string;
  delete_stage_caches?: boolean;
}

export interface TrackBCleanupResponse {
  ok: boolean;
  dispatched?: string;
  episode_slug?: string;
  error?: string;
  retryAfterSec?: number;
  attemptsRemaining?: number;
}

export interface TrackBVaultKey {
  id: string | null;
  provider: TrackBVaultProvider;
  key_name: string;
  masked_preview: string;
  priority: number;
  is_active: boolean;
  updated_at: string | null;
}

export interface TrackBVaultUpsertPayload {
  provider: TrackBVaultProvider;
  key_name: string;
  secret_value: string;
  priority?: number;
  is_active?: boolean;
}

export interface TrackBVaultListResponse {
  ok: boolean;
  keys?: TrackBVaultKey[];
  error?: string;
}

export interface TrackBVaultKeyResponse {
  ok: boolean;
  key?: TrackBVaultKey;
  error?: string;
}

export interface TrackBVaultDeleteResponse {
  ok: boolean;
  deleted?: boolean;
  id?: string;
  error?: string;
}

export interface TrackBErrorSummary {
  status: number;
  title: string;
  detail: string;
  retryAfterSec?: number;
  attemptsRemaining?: number;
  isAuthError: boolean;
  isLockout: boolean;
  isConfigError: boolean;
  dispatchStatus?: "dispatched" | "dispatch_failed" | "not_dispatched";
}

interface RawApiErrorPayload {
  ok?: boolean;
  error?: string;
  retryAfterSec?: number;
  attemptsRemaining?: number;
  dispatch_status?: "dispatched" | "dispatch_failed" | "not_dispatched";
  episode?: TrackBEpisode | null;
}

export class TrackBApiError extends Error {
  readonly status: number;
  readonly retryAfterSec?: number;
  readonly attemptsRemaining?: number;
  readonly dispatchStatus?: "dispatched" | "dispatch_failed" | "not_dispatched";
  readonly episode?: TrackBEpisode | null;

  constructor(
    message: string,
    options: {
      status: number;
      retryAfterSec?: number;
      attemptsRemaining?: number;
      dispatchStatus?: "dispatched" | "dispatch_failed" | "not_dispatched";
      episode?: TrackBEpisode | null;
    },
  ) {
    super(message);
    this.name = "TrackBApiError";
    this.status = options.status;
    this.retryAfterSec = options.retryAfterSec;
    this.attemptsRemaining = options.attemptsRemaining;
    this.dispatchStatus = options.dispatchStatus;
    this.episode = options.episode;
  }
}

export function slugifyTopicToEpisodeSlug(topic: string): string {
  const normalized = (topic || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) return "";
  return normalized.slice(0, 80).replace(/-+$/g, "");
}

export function isValidTrackBSlug(slug: string): boolean {
  return (
    typeof slug === "string" &&
    slug.length >= 2 &&
    slug.length <= 80 &&
    TRACK_B_EPISODE_SLUG_RE.test(slug)
  );
}

export function isValidVaultKeyName(keyName: string): boolean {
  return typeof keyName === "string" && TRACK_B_VAULT_KEY_NAME_RE.test(keyName);
}

export function isTrackBEpisodeActive(status: string): boolean {
  return TRACK_B_ACTIVE_STATUSES.has(status);
}

export function canProxyThroughDownloadApi(url: string): boolean {
  const trimmed = (url || "").trim();
  return (
    trimmed.startsWith("https://") &&
    ALLOWED_DOWNLOAD_PROXY_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
  );
}

export function buildTrackBDownloadUrl(
  url: string,
  name: string,
  ext: "mp4" | "png",
): string {
  const params = new URLSearchParams({
    url: (url || "").trim(),
    name: (name || "track-b-episode").trim(),
    ext,
  });
  return `/api/download?${params.toString()}`;
}

export function formatLockoutDurationAr(totalSec: number): string {
  const safeSec = Math.max(1, Math.ceil(totalSec));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  if (mins <= 0) return `${secs} ثانية`;
  if (secs === 0) return mins === 1 ? "دقيقة واحدة" : `${mins} دقيقة`;
  return `${mins} دقيقة و${secs} ثانية`;
}

export function formatTrackBErrorAr(
  err: unknown,
  fallback = "حدث خطأ غير متوقع في Track-B.",
): TrackBErrorSummary {
  if (err instanceof TrackBApiError) {
    if (err.status === 503) {
      const mentionsPin = /TRACK_B_ADMIN_PIN/i.test(err.message);
      const mentionsGh = /GITHUB_TOKEN|GH_TOKEN/i.test(err.message);
      return {
        status: 503,
        title: mentionsPin
          ? "خدمة الحماية غير مهيأة (HTTP 503)"
          : mentionsGh
            ? "إعدادات GitHub Actions غير مكتملة (HTTP 503)"
            : "الخدمة غير مهيأة على Cloudflare Pages (HTTP 503)",
        detail: mentionsPin
          ? "متغير البيئة TRACK_B_ADMIN_PIN غير مضبوط على Cloudflare Pages أو أقصر من 16 حرفاً."
          : mentionsGh
            ? "متغير البيئة GITHUB_TOKEN غير مضبوط على Cloudflare Pages لتشغيل Workflows."
            : err.message || fallback,
        isAuthError: false,
        isLockout: false,
        isConfigError: true,
        dispatchStatus: err.dispatchStatus,
      };
    }

    if (err.status === 429) {
      const waitText =
        err.retryAfterSec !== undefined
          ? formatLockoutDurationAr(err.retryAfterSec)
          : "15 دقيقة";
      return {
        status: 429,
        title: "تم قفل المصادقة مؤقتاً (HTTP 429)",
        detail: `تجاوزت الحد المسموح لمحاولات رمز الحماية الخاطئة. الانتظار المتبقي: ${waitText}.`,
        retryAfterSec: err.retryAfterSec,
        isAuthError: true,
        isLockout: true,
        isConfigError: false,
        dispatchStatus: err.dispatchStatus,
      };
    }

    if (err.status === 401) {
      const rem = err.attemptsRemaining;
      return {
        status: 401,
        title: "رمز الحماية غير صحيح (HTTP 401)",
        detail:
          rem !== undefined
            ? `رمز الحماية الإداري غير مطابق. المحاولات المتبقية قبل القفل المؤقت: ${rem}.`
            : "رمز الحماية الإداري غير مطابق.",
        attemptsRemaining: rem,
        isAuthError: true,
        isLockout: false,
        isConfigError: false,
        dispatchStatus: err.dispatchStatus,
      };
    }

    return {
      status: err.status,
      title: `تعذّر إتمام الطلب${err.status ? ` (HTTP ${err.status})` : ""}`,
      detail: err.message || fallback,
      retryAfterSec: err.retryAfterSec,
      attemptsRemaining: err.attemptsRemaining,
      isAuthError: false,
      isLockout: false,
      isConfigError: false,
      dispatchStatus: err.dispatchStatus,
    };
  }

  const rawMsg = err instanceof Error ? err.message : String(err || "");
  if (/failed to fetch|load failed|networkerror/i.test(rawMsg)) {
    return {
      status: 0,
      title: "تعذّر الاتصال بالخادم",
      detail: "تحقق من اتصال الإنترنت أو تعطيل مانع الإعلانات لهذا الموقع ثم أعد المحاولة.",
      isAuthError: false,
      isLockout: false,
      isConfigError: false,
    };
  }

  return {
    status: 0,
    title: "حدث خطأ",
    detail: rawMsg || fallback,
    isAuthError: false,
    isLockout: false,
    isConfigError: false,
  };
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function postTrackBJson<TResponse>(
  endpoint: string,
  passphrase: string,
  payload: Record<string, unknown>,
): Promise<TResponse> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Track-B-Passphrase": passphrase,
    },
    body: JSON.stringify(payload),
  });

  const data = await parseJsonSafe<RawApiErrorPayload & TResponse>(res);
  if (!res.ok || !data || data.ok === false) {
    const errText =
      (data && typeof data.error === "string" && data.error) ||
      `HTTP ${res.status} ${res.statusText || ""}`.trim();
    throw new TrackBApiError(errText, {
      status: res.status,
      retryAfterSec:
        typeof data?.retryAfterSec === "number" ? data.retryAfterSec : undefined,
      attemptsRemaining:
        typeof data?.attemptsRemaining === "number" ? data.attemptsRemaining : undefined,
      dispatchStatus: data?.dispatch_status,
      episode: data?.episode ?? null,
    });
  }

  return data;
}

export async function fetchTrackBState(): Promise<TrackBActionsStateResponse> {
  const res = await fetch("/api/track-b/actions", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await parseJsonSafe<TrackBActionsStateResponse>(res);
  if (!data) {
    throw new TrackBApiError(`HTTP ${res.status}`, { status: res.status });
  }
  if (!res.ok && !Array.isArray(data.episodes)) {
    throw new TrackBApiError(data.error || `HTTP ${res.status}`, { status: res.status });
  }
  return {
    ok: Boolean(data.ok),
    error: data.error,
    episodes: Array.isArray(data.episodes) ? data.episodes : [],
    vault_configured: Boolean(data.vault_configured),
    admin_pin_ready: Boolean(data.admin_pin_ready),
    github_ready: Boolean(data.github_ready),
  };
}

export async function verifyTrackBPassphrase(passphrase: string): Promise<void> {
  await postTrackBJson<{ ok: boolean }>("/api/track-b/actions", passphrase, {
    action: "verify_auth",
  });
}

export async function produceTrackBEpisode(
  passphrase: string,
  payload: TrackBProducePayload,
): Promise<TrackBProduceResponse> {
  return postTrackBJson<TrackBProduceResponse>("/api/track-b/actions", passphrase, {
    action: "produce",
    topic: payload.topic,
    episode_slug: payload.episode_slug,
    target_duration_sec: payload.target_duration_sec,
    voice_engine: payload.voice_engine,
    whisper_model: payload.whisper_model,
    dry_run_only: payload.dry_run_only,
  });
}

export async function cleanupTrackBEpisode(
  passphrase: string,
  payload: TrackBCleanupPayload,
): Promise<TrackBCleanupResponse> {
  return postTrackBJson<TrackBCleanupResponse>("/api/track-b/actions", passphrase, {
    action: "cleanup",
    episode_slug: payload.episode_slug,
    ...(payload.episode_id ? { episode_id: payload.episode_id } : {}),
    delete_stage_caches: Boolean(payload.delete_stage_caches),
  });
}

export async function listTrackBVaultKeys(passphrase: string): Promise<TrackBVaultKey[]> {
  const data = await postTrackBJson<TrackBVaultListResponse>(
    "/api/track-b/vault",
    passphrase,
    { action: "list" },
  );
  return Array.isArray(data.keys) ? data.keys : [];
}

export async function upsertTrackBVaultKey(
  passphrase: string,
  payload: TrackBVaultUpsertPayload,
): Promise<TrackBVaultKey> {
  const data = await postTrackBJson<TrackBVaultKeyResponse>(
    "/api/track-b/vault",
    passphrase,
    {
      action: "upsert",
      provider: payload.provider,
      key_name: payload.key_name,
      secret_value: payload.secret_value,
      ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
      ...(payload.is_active !== undefined ? { is_active: payload.is_active } : {}),
    },
  );
  if (!data.key) {
    throw new TrackBApiError("Invalid vault upsert response.", { status: 502 });
  }
  return data.key;
}

export async function toggleTrackBVaultKey(
  passphrase: string,
  id: string,
  isActive?: boolean,
): Promise<TrackBVaultKey> {
  const data = await postTrackBJson<TrackBVaultKeyResponse>(
    "/api/track-b/vault",
    passphrase,
    {
      action: "toggle",
      id,
      ...(typeof isActive === "boolean" ? { is_active: isActive } : {}),
    },
  );
  if (!data.key) {
    throw new TrackBApiError("Invalid vault toggle response.", { status: 502 });
  }
  return data.key;
}

export async function deleteTrackBVaultKey(
  passphrase: string,
  id: string,
): Promise<string> {
  const data = await postTrackBJson<TrackBVaultDeleteResponse>(
    "/api/track-b/vault",
    passphrase,
    { action: "delete", id },
  );
  return data.id || id;
}
