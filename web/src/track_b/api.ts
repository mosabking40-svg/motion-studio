import { safeReadJsonResponse } from "../lib/http.ts";

export const TRACK_B_EPISODE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TRACK_B_VAULT_KEY_NAME_RE = /^[a-z0-9_-]{3,40}$/;
export const TRACK_B_MIN_PASSPHRASE_LENGTH = 16;
export const TRACK_B_MAX_ANALYTICS_IMAGE_BYTES = 4 * 1024 * 1024;
export const TRACK_B_SAVED_PIN_STORAGE_KEY = "track_b_saved_pin";
export const TRACK_B_GEMINI_KEY_HEADER = "X-Track-B-Gemini-Key";
export const TRACK_B_VALID_ANALYTICS_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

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
export type TrackBAnalyticsMimeType = (typeof TRACK_B_VALID_ANALYTICS_MIMES)[number];
export type TrackBRuleCategory = "hook" | "pacing" | "visuals" | "packaging";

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
  thumbnail_a_url?: string | null;
  thumbnail_b_url?: string | null;
  youtube_tags?: string[] | string | null;
  tags?: string[] | string | null;
  pinned_comment?: string | null;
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
  thumbnail_a_url?: string | null;
  thumbnail_b_url?: string | null;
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
  channel_id?: string | null;
  proposal_id?: string | null;
  status: TrackBEpisodeStatus;
  stage: string | null;
  total_frames: number | null;
  chapter_count: number | null;
  video_url: string | null;
  release_url: string | null;
  release_video_url?: string | null;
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

export interface TrackBChannelPalette {
  bg?: string;
  surface?: string;
  primary?: string;
  accent?: string;
  text?: string;
}

export interface TrackBLearnedRuleObject {
  rule_en?: string;
  rule?: string;
  text?: string;
  description?: string;
  summary?: string;
  title_ar?: string;
  category?: TrackBRuleCategory | string;
  source_episode_id?: string;
  approved_at?: string;
  status?: string;
  approved?: boolean;
}

export type TrackBLearnedRuleEntry = string | TrackBLearnedRuleObject;

export interface NormalizedLearnedRule {
  index: number;
  titleAr: string;
  ruleEn: string;
  category: TrackBRuleCategory | null;
  approvedAt: string | null;
  raw: TrackBLearnedRuleEntry;
}

export interface TrackBChannelProfile {
  id: string;
  slug: string;
  name: string;
  niche: string;
  tone_style: string;
  pacing_profile: string;
  color_palette: TrackBChannelPalette | null;
  default_voice_engine: TrackBVoiceEngine | string;
  default_target_duration_sec: number;
  learned_rules: TrackBLearnedRuleEntry[];
  is_active: boolean;
  episode_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface TrackBChannelsResponse {
  ok: boolean;
  channels?: TrackBChannelProfile[];
  error?: string;
}

export interface TrackBChannelMutationResponse {
  ok: boolean;
  channel?: TrackBChannelProfile;
  error?: string;
}

export interface TrackBCreateChannelPayload {
  slug: string;
  name: string;
  niche: string;
  tone_style: string;
  pacing_profile?: string;
  color_palette?: TrackBChannelPalette;
  default_voice_engine?: TrackBVoiceEngine;
  default_target_duration_sec?: number;
}

export interface TrackBPatchChannelPayload {
  id: string;
  name?: string;
  niche?: string;
  tone_style?: string;
  pacing_profile?: string;
  color_palette?: TrackBChannelPalette;
  default_voice_engine?: TrackBVoiceEngine;
  default_target_duration_sec?: number;
  learned_rules?: TrackBLearnedRuleEntry[];
  is_active?: boolean;
}

export interface TrackBProposalChapter {
  chapter_index: number;
  title: string;
  beat_summary: string;
  key_visual: string;
}

export interface TrackBCriticSummary {
  hook_retention_critic?: string;
  pacing_clarity_critic?: string;
  ctr_packaging_critic?: string;
  overall_score?: number;
}

export interface TrackBProposal {
  id: string;
  channel_id: string;
  topic: string;
  episode_slug: string;
  hook_preview: string;
  outline_chapters: TrackBProposalChapter[];
  critic_summary: TrackBCriticSummary;
  status: "pending_approval" | "approved" | "rejected" | "launched" | string;
  created_at: string;
}

export interface TrackBProposalsResponse {
  ok: boolean;
  proposals?: TrackBProposal[];
  error?: string;
}

export interface TrackBProposePayload {
  channel_id: string;
  optional_seed?: string;
  gemini_key?: string;
}

export interface TrackBProposeResponse {
  ok: boolean;
  proposal?: TrackBProposal;
  model_used?: string;
  channel?: {
    id: string;
    slug: string;
    name: string;
  };
  error?: string;
}

export interface TrackBAnalyticsMetrics {
  ctr_percent: number | null;
  avg_retention_percent: number | null;
  avg_view_duration: string | null;
  spike_moments?: string[];
  drop_off_moments?: string[];
}

export interface TrackBProposedRule {
  id: string;
  title_ar: string;
  rule_en: string;
  category: TrackBRuleCategory;
  confidence: "high" | "medium";
}

export interface TrackBAnalyticsReview {
  id: string;
  episode_id: string;
  channel_id: string | null;
  extracted_metrics: TrackBAnalyticsMetrics;
  summary_ar: string;
  proposed_rules: TrackBProposedRule[];
  approved_rule_ids: string[];
  status: "pending_review" | "approved" | "rejected" | string;
  created_at: string;
  reviewed_at: string | null;
}

export interface TrackBAnalyticsListResponse {
  ok: boolean;
  reviews?: TrackBAnalyticsReview[];
  error?: string;
}

export interface TrackBAnalyzeScreenshotPayload {
  episode_id: string;
  channel_id?: string | null;
  image_base64: string;
  mime_type: TrackBAnalyticsMimeType;
  gemini_key?: string;
}

export interface TrackBAnalyzeScreenshotResponse {
  ok: boolean;
  review?: TrackBAnalyticsReview;
  model_used?: string;
  error?: string;
}

export interface TrackBReviewDecisionPayload {
  review_id: string;
  decision: "approve" | "reject";
  selected_rule_ids?: string[];
}

export interface TrackBReviewDecisionResponse {
  ok: boolean;
  review?: TrackBAnalyticsReview;
  learned_rules_count?: number;
  channel_id?: string | null;
  error?: string;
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
  topic?: string;
  episode_slug?: string;
  target_duration_sec?: number;
  voice_engine?: TrackBVoiceEngine | string;
  whisper_model?: TrackBWhisperModel;
  dry_run_only?: boolean;
  channel_id?: string | null;
  proposal_id?: string | null;
  channel_slug?: string | null;
}

export interface TrackBProduceResponse {
  ok: boolean;
  episode?: TrackBEpisode | null;
  dispatch_status?: "dispatched" | "dispatch_failed" | "not_dispatched";
  workflow?: string;
  channel_slug?: string | null;
  proposal_status?: string | null;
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

export interface TrackBDeleteEpisodeResponse {
  ok: boolean;
  deleted_ids: string[];
  error?: string;
}

export interface TrackBClearFailedEpisodesResponse {
  ok: boolean;
  deleted_count: number;
  deleted_ids?: string[];
  error?: string;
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

export function loadSavedTrackBPin(): string {
  try {
    if (typeof window === "undefined" || !window.localStorage) return "";
    return window.localStorage.getItem(TRACK_B_SAVED_PIN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveTrackBPin(pin: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (pin) {
      window.localStorage.setItem(TRACK_B_SAVED_PIN_STORAGE_KEY, pin);
    } else {
      window.localStorage.removeItem(TRACK_B_SAVED_PIN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or privacy-mode failures
  }
}

export function clearSavedTrackBPin(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(TRACK_B_SAVED_PIN_STORAGE_KEY);
  } catch {
    // Ignore storage failures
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
  inline = false,
): string {
  const params = new URLSearchParams({
    url: (url || "").trim(),
    name: (name || "track-b-episode").trim(),
    ext,
  });
  if (inline) {
    params.set("inline", "1");
  }
  return `/api/download?${params.toString()}`;
}

export function buildTrackBVideoPlayUrl(
  url: string,
  name: string,
): string {
  const clean = (url || "").trim();
  if (!clean) return "";
  return canProxyThroughDownloadApi(clean)
    ? buildTrackBDownloadUrl(clean, name, "mp4", true)
    : clean;
}

export function formatLockoutDurationAr(totalSec: number): string {
  const safeSec = Math.max(1, Math.ceil(totalSec));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  if (mins <= 0) return `${secs} ثانية`;
  if (secs === 0) return mins === 1 ? "دقيقة واحدة" : `${mins} دقيقة`;
  return `${mins} دقيقة و${secs} ثانية`;
}

export function formatDurationShortAr(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return "—";
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins <= 0) return `${secs} ثانية`;
  if (secs === 0) return mins === 1 ? "دقيقة واحدة" : mins === 2 ? "دقيقتان" : mins <= 10 ? `${mins} دقائق` : `${mins} دقيقة`;
  return `${mins} د ${secs} ث`;
}

export function formatVoiceLabelAr(voice: string): string {
  if (voice === "kokoro") return "Kokoro-82M";
  if (voice === "edge_andrew") return "Edge Andrew";
  if (voice === "ab_compare") return "مقارنة A/B";
  return voice || "Kokoro-82M";
}

export function getActiveLearnedRulesList(
  rawRules: unknown,
): NormalizedLearnedRule[] {
  if (!Array.isArray(rawRules)) return [];
  const validCategories = new Set(["hook", "pacing", "visuals", "packaging"]);
  const out: NormalizedLearnedRule[] = [];
  const seen = new Set<string>();

  rawRules.forEach((item, index) => {
    let ruleEn = "";
    let titleAr = "";
    let category: TrackBRuleCategory | null = null;
    let approvedAt: string | null = null;

    if (typeof item === "string") {
      ruleEn = item.replace(/\s+/g, " ").trim();
      titleAr = ruleEn;
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as TrackBLearnedRuleObject;
      const status = String(rec.status || "").trim().toLowerCase();
      if (
        rec.approved === false ||
        status === "rejected" ||
        status === "pending" ||
        status === "archived" ||
        status === "disabled"
      ) {
        return;
      }
      ruleEn = String(
        rec.rule_en || rec.rule || rec.text || rec.description || rec.summary || "",
      )
        .replace(/\s+/g, " ")
        .trim();
      titleAr = String(rec.title_ar || "").replace(/\s+/g, " ").trim() || ruleEn;
      const rawCat = String(rec.category || "").trim().toLowerCase();
      if (validCategories.has(rawCat)) {
        category = rawCat as TrackBRuleCategory;
      }
      if (typeof rec.approved_at === "string" && rec.approved_at.trim()) {
        approvedAt = rec.approved_at.trim();
      }
    }

    if (ruleEn && !seen.has(ruleEn.toLowerCase())) {
      seen.add(ruleEn.toLowerCase());
      out.push({
        index,
        titleAr,
        ruleEn,
        category,
        approvedAt,
        raw: item as TrackBLearnedRuleEntry,
      });
    }
  });

  return out;
}

export function formatTrackBErrorAr(
  err: unknown,
  fallback = "حدث خطأ غير متوقع في Track-B.",
): TrackBErrorSummary {
  if (err instanceof TrackBApiError) {
    if (err.status === 503) {
      const mentionsPin = /TRACK_B_ADMIN_PIN/i.test(err.message);
      const mentionsGh = /GITHUB_TOKEN|GH_TOKEN/i.test(err.message);
      const mentionsGemini = /Gemini API credentials/i.test(err.message);
      return {
        status: 503,
        title: mentionsPin
          ? "خدمة الحماية غير مهيأة (HTTP 503)"
          : mentionsGh
            ? "إعدادات GitHub Actions غير مكتملة (HTTP 503)"
            : mentionsGemini
              ? "مفاتيح Gemini API غير مضبوطة (HTTP 503)"
              : "الخدمة غير مهيأة على Cloudflare Pages (HTTP 503)",
        detail: mentionsPin
          ? "متغير البيئة TRACK_B_ADMIN_PIN غير مضبوط على Cloudflare Pages أو أقصر من 16 حرفاً."
          : mentionsGh
            ? "متغير البيئة GITHUB_TOKEN غير مضبوط على Cloudflare Pages لتشغيل Workflows."
            : mentionsGemini
              ? "تأكد من ضبط GEMINI_API_KEY في إعدادات الخادم (مشترك تلقائياً مع Track-A)، أو أضف مفتاحاً احتياطياً من إعدادات القناة."
              : err.message || fallback,
        isAuthError: false,
        isLockout: false,
        isConfigError: true,
        dispatchStatus: err.dispatchStatus,
      };
    }

    if (err.status === 413) {
      return {
        status: 413,
        title: "حجم الصورة كبير جداً (HTTP 413)",
        detail: "يجب ألا يتجاوز حجم لقطة الشاشة 4 ميجابايت.",
        isAuthError: false,
        isLockout: false,
        isConfigError: false,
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

    if (err.status === 401 || err.status === 403) {
      const rem = err.attemptsRemaining;
      return {
        status: err.status,
        title: `رمز الحماية غير صحيح (HTTP ${err.status})`,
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

async function parseJsonSafe<T>(res: Response, endpointLabel = "/api/track-b"): Promise<T | null> {
  try {
    return await safeReadJsonResponse<T>(res, endpointLabel);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("HTML بدلاً من JSON")) {
      throw new TrackBApiError(msg, { status: res.status || 502 });
    }
    return null;
  }
}

async function sendTrackBJson<TResponse>(
  method: "POST" | "PATCH" | "DELETE",
  endpoint: string,
  passphrase: string,
  payload?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<TResponse> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Track-B-Passphrase": passphrase,
    ...(extraHeaders || {}),
  };
  const init: RequestInit = { method, headers };
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    init.body = JSON.stringify(payload);
  }

  const res = await fetch(endpoint, init);

  const data = await parseJsonSafe<RawApiErrorPayload & TResponse>(res, endpoint);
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

async function postTrackBJson<TResponse>(
  endpoint: string,
  passphrase: string,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<TResponse> {
  return sendTrackBJson<TResponse>("POST", endpoint, passphrase, payload, extraHeaders);
}

export async function fetchTrackBState(): Promise<TrackBActionsStateResponse> {
  const res = await fetch("/api/track-b/actions", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await parseJsonSafe<TrackBActionsStateResponse>(res, "/api/track-b/actions");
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
  const body: Record<string, unknown> = { action: "produce" };
  if (payload.topic !== undefined) body.topic = payload.topic;
  if (payload.episode_slug !== undefined) body.episode_slug = payload.episode_slug;
  if (payload.target_duration_sec !== undefined) {
    body.target_duration_sec = payload.target_duration_sec;
  }
  if (payload.voice_engine !== undefined) body.voice_engine = payload.voice_engine;
  if (payload.whisper_model !== undefined) body.whisper_model = payload.whisper_model;
  if (payload.dry_run_only !== undefined) body.dry_run_only = payload.dry_run_only;
  if (payload.channel_id) body.channel_id = payload.channel_id;
  if (payload.proposal_id) body.proposal_id = payload.proposal_id;
  if (payload.channel_slug) body.channel_slug = payload.channel_slug;

  return postTrackBJson<TrackBProduceResponse>("/api/track-b/actions", passphrase, body);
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

export async function fetchTrackBChannels(): Promise<TrackBChannelProfile[]> {
  const res = await fetch("/api/track-b/channels", {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await parseJsonSafe<TrackBChannelsResponse>(res, "/api/track-b/channels");
  if (!data) {
    throw new TrackBApiError(`HTTP ${res.status}`, { status: res.status });
  }
  if (!res.ok || data.ok === false) {
    throw new TrackBApiError(data.error || `HTTP ${res.status}`, { status: res.status });
  }
  return Array.isArray(data.channels) ? data.channels : [];
}

export async function createTrackBChannel(
  passphrase: string,
  payload: TrackBCreateChannelPayload,
): Promise<TrackBChannelProfile> {
  const data = await sendTrackBJson<TrackBChannelMutationResponse>(
    "POST",
    "/api/track-b/channels",
    passphrase,
    { ...payload },
  );
  if (!data.channel) {
    throw new TrackBApiError("Invalid create channel response.", { status: 502 });
  }
  return data.channel;
}

export async function patchTrackBChannel(
  passphrase: string,
  payload: TrackBPatchChannelPayload,
): Promise<TrackBChannelProfile> {
  const data = await sendTrackBJson<TrackBChannelMutationResponse>(
    "PATCH",
    "/api/track-b/channels",
    passphrase,
    { ...payload },
  );
  if (!data.channel) {
    throw new TrackBApiError("Invalid update channel response.", { status: 502 });
  }
  return data.channel;
}

export async function fetchTrackBProposals(channelId?: string): Promise<TrackBProposal[]> {
  const params = new URLSearchParams();
  if (channelId) params.set("channel_id", channelId);
  const qs = params.toString();
  const res = await fetch(`/api/track-b/propose${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await parseJsonSafe<TrackBProposalsResponse>(res, "/api/track-b/propose");
  if (!data) {
    throw new TrackBApiError(`HTTP ${res.status}`, { status: res.status });
  }
  if (!res.ok || data.ok === false) {
    throw new TrackBApiError(data.error || `HTTP ${res.status}`, { status: res.status });
  }
  return Array.isArray(data.proposals) ? data.proposals : [];
}

function buildGeminiExtraHeaders(geminiKey?: string): Record<string, string> | undefined {
  const clean = typeof geminiKey === "string" ? geminiKey.trim() : "";
  if (!clean || /[\r\n]/.test(clean)) return undefined;
  return { [TRACK_B_GEMINI_KEY_HEADER]: clean };
}

export async function proposeTrackBEpisode(
  passphrase: string,
  payload: TrackBProposePayload,
): Promise<TrackBProposeResponse> {
  return postTrackBJson<TrackBProposeResponse>(
    "/api/track-b/propose",
    passphrase,
    {
      channel_id: payload.channel_id,
      ...(payload.optional_seed?.trim()
        ? { optional_seed: payload.optional_seed.trim() }
        : {}),
    },
    buildGeminiExtraHeaders(payload.gemini_key),
  );
}

export async function fetchTrackBAnalyticsReviews(params: {
  episodeId?: string;
  channelId?: string;
}): Promise<TrackBAnalyticsReview[]> {
  const sp = new URLSearchParams();
  if (params.episodeId) sp.set("episode_id", params.episodeId);
  if (params.channelId) sp.set("channel_id", params.channelId);
  const qs = sp.toString();
  const res = await fetch(`/api/track-b/analytics${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await parseJsonSafe<TrackBAnalyticsListResponse>(res, "/api/track-b/analytics");
  if (!data) {
    throw new TrackBApiError(`HTTP ${res.status}`, { status: res.status });
  }
  if (!res.ok || data.ok === false) {
    throw new TrackBApiError(data.error || `HTTP ${res.status}`, { status: res.status });
  }
  return Array.isArray(data.reviews) ? data.reviews : [];
}

export async function analyzeTrackBScreenshot(
  passphrase: string,
  payload: TrackBAnalyzeScreenshotPayload,
): Promise<TrackBAnalyzeScreenshotResponse> {
  return postTrackBJson<TrackBAnalyzeScreenshotResponse>(
    "/api/track-b/analytics",
    passphrase,
    {
      episode_id: payload.episode_id,
      ...(payload.channel_id ? { channel_id: payload.channel_id } : {}),
      image_base64: payload.image_base64,
      mime_type: payload.mime_type,
    },
    buildGeminiExtraHeaders(payload.gemini_key),
  );
}

export async function decideTrackBAnalyticsReview(
  passphrase: string,
  payload: TrackBReviewDecisionPayload,
): Promise<TrackBReviewDecisionResponse> {
  return sendTrackBJson<TrackBReviewDecisionResponse>(
    "PATCH",
    "/api/track-b/analytics",
    passphrase,
    {
      review_id: payload.review_id,
      decision: payload.decision,
      ...(payload.selected_rule_ids ? { selected_rule_ids: payload.selected_rule_ids } : {}),
    },
  );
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

export async function deleteTrackBEpisode(
  episodeId: string,
  pin: string,
): Promise<TrackBDeleteEpisodeResponse> {
  const params = new URLSearchParams({ episode_id: episodeId });
  const data = await sendTrackBJson<TrackBDeleteEpisodeResponse>(
    "DELETE",
    `/api/track-b/episodes?${params.toString()}`,
    pin,
  );
  return {
    ok: Boolean(data.ok),
    deleted_ids: Array.isArray(data.deleted_ids) ? data.deleted_ids : [episodeId],
    error: data.error,
  };
}

export async function clearFailedTrackBEpisodes(
  channelId: string | null | undefined,
  pin: string,
): Promise<TrackBClearFailedEpisodesResponse> {
  const params = new URLSearchParams({ status: "failed" });
  if (channelId && channelId.trim()) {
    params.set("channel_id", channelId.trim());
  }
  const data = await sendTrackBJson<TrackBClearFailedEpisodesResponse>(
    "DELETE",
    `/api/track-b/episodes?${params.toString()}`,
    pin,
  );
  return {
    ok: Boolean(data.ok),
    deleted_count: typeof data.deleted_count === "number" ? data.deleted_count : 0,
    deleted_ids: Array.isArray(data.deleted_ids) ? data.deleted_ids : undefined,
    error: data.error,
  };
}
