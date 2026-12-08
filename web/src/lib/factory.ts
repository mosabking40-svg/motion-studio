import type { SupabaseClient } from "@supabase/supabase-js";
import { safeReadJsonResponse } from "./http";
import type {
  AnalyticsMetrics,
  ChannelPlaybook,
  CsvMatchedRow,
  Episode,
  EpisodeAnalyticsSnapshot,
  ForensicDiagnosis,
  JuryDecision,
  MediaCandidate,
  PerformanceTier,
  ProductionMode,
  ScriptJson,
  StudioSettings,
  ToneIntensity,
} from "../types";

export const DEFAULT_CHANNEL_HANDLE = "@.athar953";

export function normalizeChannelHandle(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return DEFAULT_CHANNEL_HANDLE;
  return s.startsWith("@") ? s : `@${s}`;
}

const KNOWN_BOOK_SLUGS: Record<string, { slug: string; titleAr: string }> = {
  "الأمير": { slug: "the-prince", titleAr: "كتاب الأمير" },
  "الامير": { slug: "the-prince", titleAr: "كتاب الأمير" },
  "the prince": { slug: "the-prince", titleAr: "كتاب الأمير" },
  "48 قانونا للقوة": { slug: "48-laws-of-power", titleAr: "48 قانوناً للقوة" },
  "48 قانوناً للقوة": { slug: "48-laws-of-power", titleAr: "48 قانوناً للقوة" },
  "the 48 laws of power": { slug: "48-laws-of-power", titleAr: "48 قانوناً للقوة" },
  "48 laws of power": { slug: "48-laws-of-power", titleAr: "48 قانوناً للقوة" },
  "العادات الذرية": { slug: "atomic-habits", titleAr: "العادات الذرية" },
  "atomic habits": { slug: "atomic-habits", titleAr: "العادات الذرية" },
  "أمة الدوبامين": { slug: "dopamine-nation", titleAr: "أمة الدوبامين" },
  "امة الدوبامين": { slug: "dopamine-nation", titleAr: "أمة الدوبامين" },
  "dopamine nation": { slug: "dopamine-nation", titleAr: "أمة الدوبامين" },
  "التأملات": { slug: "meditations", titleAr: "التأملات" },
  "meditations": { slug: "meditations", titleAr: "التأملات" },
};

function normalizeBookKey(s: string): string {
  return (s || "").replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").trim().toLowerCase();
}

export function deriveBookFolderInfo(ep: Episode): { bookSlug: string; folderTitle: string } {
  const sj = ep.script_json;
  const bookAr = (sj?.episode_dna?.book_title_ar || sj?.book_title_ar || "").trim();
  const bookEn = (sj?.book_title_en || "").trim();
  const explicit = (ep.book_slug || sj?.book_slug || "").trim().toLowerCase();

  for (const key of [normalizeBookKey(bookEn), normalizeBookKey(bookAr), normalizeBookKey(explicit)]) {
    if (key && KNOWN_BOOK_SLUGS[key]) {
      return {
        bookSlug: KNOWN_BOOK_SLUGS[key].slug,
        folderTitle: bookAr || KNOWN_BOOK_SLUGS[key].titleAr,
      };
    }
  }

  if (explicit && explicit !== "standalone") {
    return {
      bookSlug: explicit,
      folderTitle: bookAr ? `كتاب ${bookAr.replace(/^كتاب\s+/, "")}` : bookEn || explicit,
    };
  }

  if (bookEn) {
    const asciiSlug = bookEn.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (asciiSlug.length >= 2) {
      return {
        bookSlug: asciiSlug,
        folderTitle: bookAr ? `كتاب ${bookAr.replace(/^كتاب\s+/, "")}` : bookEn,
      };
    }
  }

  if (bookAr && !bookAr.includes("مستقل")) {
    const clean = bookAr.replace(/^كتاب\s+/, "");
    return {
      bookSlug: `book-${encodeURIComponent(clean).slice(0, 18).replace(/%/g, "").toLowerCase()}`,
      folderTitle: `كتاب ${clean}`,
    };
  }

  return {
    bookSlug: "standalone",
    folderTitle: "مقاطع مستقلة",
  };
}

export interface BookFolderGroup {
  bookSlug: string;
  folderTitle: string;
  episodes: Episode[];
  bestScore: number | null;
  hasWinner: boolean;
}

export function groupEpisodesByBookFolder(episodes: Episode[]): BookFolderGroup[] {
  const map = new Map<string, BookFolderGroup>();

  for (const ep of episodes) {
    const { bookSlug, folderTitle } = deriveBookFolderInfo(ep);
    let grp = map.get(bookSlug);
    if (!grp) {
      grp = {
        bookSlug,
        folderTitle,
        episodes: [],
        bestScore: null,
        hasWinner: false,
      };
      map.set(bookSlug, grp);
    }
    if (grp.folderTitle === "مقاطع مستقلة" && folderTitle !== "مقاطع مستقلة") {
      grp.folderTitle = folderTitle;
    }
    grp.episodes.push(ep);

    const score = resolveEpisodeScore(ep);
    if (score !== null && (grp.bestScore === null || score > grp.bestScore)) {
      grp.bestScore = score;
    }
    if (isHighPerformingEpisode(ep)) {
      grp.hasWinner = true;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.bookSlug === "standalone" && b.bookSlug !== "standalone") return 1;
    if (b.bookSlug === "standalone" && a.bookSlug !== "standalone") return -1;
    const latestA = new Date(a.episodes[0]?.created_at || 0).getTime();
    const latestB = new Date(b.episodes[0]?.created_at || 0).getTime();
    return latestB - latestA;
  });
}

export function resolveEpisodeDiagnosis(ep: Episode): ForensicDiagnosis | null {
  return ep.forensic_diagnosis || ep.script_json?.forensic_diagnosis || null;
}

export function resolveEpisodeScore(ep: Episode): number | null {
  const diag = resolveEpisodeDiagnosis(ep);
  const raw = ep.composite_score ?? diag?.composite_score ?? null;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function resolvePerformanceTier(ep: Episode): PerformanceTier | null {
  const diag = resolveEpisodeDiagnosis(ep);
  return ep.performance_tier || diag?.performance_tier || null;
}

export function isHighPerformingEpisode(ep: Episode): boolean {
  const tier = resolvePerformanceTier(ep);
  const score = resolveEpisodeScore(ep);
  return tier === "viral" || tier === "strong" || (score !== null && score >= 70);
}

export function getPerformanceBadge(ep: Episode): {
  label: string;
  cls: string;
  score: number | null;
} {
  const tier = resolvePerformanceTier(ep);
  const score = resolveEpisodeScore(ep);

  if (tier === "viral" || (score !== null && score >= 85)) {
    return {
      label: score !== null ? `ضارب 🔥 (${score})` : "ضارب 🔥",
      cls: "bg-[#B91C1C]/25 text-amber-300 border-[#C99A2E]/60",
      score,
    };
  }
  if (tier === "strong" || (score !== null && score >= 70)) {
    return {
      label: score !== null ? `ممتاز ✅ (${score})` : "ممتاز ✅",
      cls: "bg-emerald-950/70 text-emerald-300 border-emerald-500/45",
      score,
    };
  }
  if (tier === "average" || tier === "underperforming" || score !== null) {
    return {
      label: score !== null ? `يحتاج تحسين ⚠️ (${score})` : "يحتاج تحسين ⚠️",
      cls: "bg-amber-950/70 text-amber-200 border-amber-500/45",
      score,
    };
  }
  return {
    label: "بانتظار الإحصاءات",
    cls: "bg-white/5 text-[#A3A3A3] border-white/15",
    score: null,
  };
}

export async function compressImageToJpegDataUrl(file: File, maxAxis = 1280, quality = 0.84): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذّر قراءة الصورة المختارة"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("صيغة الصورة غير صالحة"));
      img.onload = () => {
        const ratio = Math.min(1, maxAxis / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unavailable"));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadEpisodeAssetOrFallback(
  supabase: SupabaseClient | null,
  episode: Episode,
  subfolder: "media" | "analytics",
  filename: string,
  file: File,
): Promise<string> {
  const { bookSlug } = deriveBookFolderInfo(episode);
  const cleanName = filename.replace(/[^a-zA-Z0-9._-]+/g, "-");
  const storagePath = `episodes/${bookSlug}/${episode.id}/${subfolder}/${Date.now()}-${cleanName}`;

  if (supabase) {
    try {
      const { error } = await supabase.storage.from("athar-outputs").upload(storagePath, file, {
        upsert: true,
        contentType: file.type || "image/jpeg",
      });
      if (!error) {
        const { data } = supabase.storage.from("athar-outputs").getPublicUrl(storagePath);
        if (data?.publicUrl) return data.publicUrl;
      }
    } catch {
      // Fall back gracefully if Storage policy migration hasn't run yet
    }
  }

  return compressImageToJpegDataUrl(file, subfolder === "analytics" ? 1400 : 1200, 0.84);
}

export async function fetchMediaCandidatesClient(payload: {
  mode: "book" | "scene";
  query: string;
  platform?: "tiktok" | "youtube";
  bookTitleAr?: string;
  bookTitleEn?: string;
  authorEn?: string;
  excludeUrls?: string[];
}): Promise<MediaCandidate[]> {
  try {
    const res = await fetch("/api/media-candidates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const json = await safeReadJsonResponse<{ ok?: boolean; candidates?: MediaCandidate[] }>(
        res,
        "/api/media-candidates",
      );
      if (json.ok && Array.isArray(json.candidates)) {
        return json.candidates;
      }
    }
  } catch {
    // Fall back to direct browser public CORS fetch for local Vite preview
  }

  const out: MediaCandidate[] = [];
  const seen = new Set<string>(payload.excludeUrls || []);
  const push = (url: string, source: string, title = "") => {
    const clean = (url || "").trim();
    if (!clean || !clean.startsWith("http") || seen.has(clean)) return;
    seen.add(clean);
    out.push({ url: clean, thumbUrl: clean, source, title });
  };

  if (payload.mode === "book") {
    const q = payload.bookTitleAr || payload.query || payload.bookTitleEn || "";
    if (q) {
      try {
        const gb = await fetch(
          `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=6&printType=books`,
        );
        if (gb.ok) {
          const data = (await gb.json()) as { items?: Array<{ volumeInfo?: { title?: string; imageLinks?: Record<string, string> } }> };
          for (const item of data.items || []) {
            const links = item.volumeInfo?.imageLinks || {};
            const raw = links.large || links.medium || links.thumbnail;
            if (raw) {
              push(raw.replace(/^http:\/\//, "https://").replace(/zoom=\d+/, "zoom=2"), "google-books", item.volumeInfo?.title);
            }
          }
        }
      } catch {
        // ignore
      }
    }
    return out;
  }

  if (payload.query) {
    try {
      const wm = await fetch(
        `https://commons.wikimedia.org/w/api.php?action=query&origin=*&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(payload.query)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1000&format=json`,
      );
      if (wm.ok) {
        const data = (await wm.json()) as {
          query?: { pages?: Record<string, { title?: string; imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }> }> };
        };
        for (const p of Object.values(data.query?.pages || {})) {
          const info = p.imageinfo?.[0];
          if (info && /^image\/(jpeg|png|webp)$/.test(info.mime || "")) {
            push(info.thumburl || info.url || "", "wikimedia-commons", p.title);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return out;
}

export async function fetchEpisodeSnapshotsSafe(
  supabase: SupabaseClient | null,
  ep: Episode,
): Promise<EpisodeAnalyticsSnapshot[]> {
  const localSnaps = Array.isArray(ep.script_json?.analytics_snapshots)
    ? ep.script_json.analytics_snapshots
    : [];
  if (!supabase) return localSnaps;

  try {
    const { data, error } = await supabase
      .from("episode_analytics")
      .select("*")
      .eq("episode_id", ep.id)
      .order("created_at", { ascending: false });
    if (!error && Array.isArray(data) && data.length > 0) {
      return data as EpisodeAnalyticsSnapshot[];
    }
  } catch {
    // table may not exist yet before migration 003
  }
  return localSnaps;
}

export async function saveEpisodeAnalyticsAndDiagnosis(
  supabase: SupabaseClient | null,
  ep: Episode,
  metrics: AnalyticsMetrics,
  screenshots: string[],
  diagnosis: ForensicDiagnosis,
  playbook: ChannelPlaybook | null,
): Promise<void> {
  if (!supabase) return;
  const { bookSlug } = deriveBookFolderInfo(ep);
  const existingSnaps = Array.isArray(ep.script_json?.analytics_snapshots)
    ? ep.script_json.analytics_snapshots
    : [];
  const nextSnap: EpisodeAnalyticsSnapshot = {
    ...metrics,
    episode_id: ep.id,
    screenshot_urls: screenshots,
    diagnosis_status: "diagnosed",
    created_at: new Date().toISOString(),
  };

  try {
    await supabase.from("episode_analytics").insert({
      episode_id: ep.id,
      platform: metrics.platform || ep.platform,
      snapshot_hours: Number(metrics.snapshot_hours || 24),
      screenshot_urls: screenshots,
      raw_metrics: metrics,
      views: Number(metrics.views || 0),
      avg_watch_sec: metrics.avg_watch_sec,
      retention_pct: metrics.retention_pct,
      completion_pct: metrics.completion_pct,
      drop_off_sec: metrics.drop_off_sec,
      likes: Number(metrics.likes || 0),
      saves: Number(metrics.saves || 0),
      shares: Number(metrics.shares || 0),
      comments: Number(metrics.comments || 0),
      new_followers: Number(metrics.new_followers || 0),
      ctr_pct: metrics.ctr_pct,
      retention_curve_notes: metrics.retention_curve_notes || null,
      diagnosis_status: "diagnosed",
    });
  } catch {
    // Graceful fallback when episode_analytics table is not created yet
  }

  const nextScript = {
    ...(ep.script_json || { slug: ep.slug, scenes: [] }),
    book_slug: bookSlug,
    forensic_diagnosis: diagnosis,
    analytics_snapshots: [nextSnap, ...existingSnaps].slice(0, 12),
  };

  const optionalPatch = {
    script_json: nextScript,
    book_slug: bookSlug,
    forensic_diagnosis: diagnosis,
    performance_tier: diagnosis.performance_tier,
    composite_score: diagnosis.composite_score,
  };

  const { error: patchErr } = await supabase.from("episodes").update(optionalPatch).eq("id", ep.id);
  if (patchErr) {
    // Fallback strictly to core column `script_json` if migration 003 hasn't been applied
    await supabase.from("episodes").update({ script_json: nextScript }).eq("id", ep.id);
  }

  if (playbook) {
    try {
      await supabase.from("channel_playbook").upsert({
        id: "global",
        playbook,
        diagnosed_count: Number(playbook.diagnosed_count || 0),
        updated_at: playbook.updated_at || new Date().toISOString(),
      });
    } catch {
      // Ignore if channel_playbook table not yet created
    }
  }
}

export async function loadChannelPlaybookSafe(
  supabase: SupabaseClient | null,
  episodes: Episode[],
): Promise<ChannelPlaybook | null> {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("channel_playbook")
        .select("playbook, diagnosed_count, updated_at")
        .eq("id", "global")
        .maybeSingle();
      if (!error && data && data.playbook && Object.keys(data.playbook as object).length > 0) {
        return data.playbook as ChannelPlaybook;
      }
    } catch {
      // table may not exist yet before migration 003
    }
  }

  // Fallback synthesis directly from existing episodes in memory
  const diagnosed = episodes
    .map((ep) => {
      const diag = resolveEpisodeDiagnosis(ep);
      return diag ? { ep, diag } : null;
    })
    .filter((x): x is { ep: Episode; diag: ForensicDiagnosis } => Boolean(x))
    .sort((a, b) => Number(b.diag.composite_score || 0) - Number(a.diag.composite_score || 0));

  const covered = episodes
    .filter((ep) => Boolean(ep.title || ep.script_json?.title))
    .slice(0, 25)
    .map((ep) => ({
      episode_id: ep.id,
      book_slug: deriveBookFolderInfo(ep).bookSlug,
      book_title_ar: ep.script_json?.episode_dna?.book_title_ar || ep.script_json?.book_title_ar || "",
      title: ep.title || ep.script_json?.title || "",
      psychological_angle: ep.script_json?.episode_dna?.psychological_angle || "",
      hook_pattern: ep.script_json?.episode_dna?.hook_pattern || "",
    }));

  if (diagnosed.length === 0 && covered.length === 0) return null;

  return {
    winning_hooks: diagnosed
      .slice(0, 3)
      .map((d) => d.ep.episode_dna?.hook_pattern || d.ep.script_json?.episode_dna?.hook_pattern || d.diag.success_pinpoint?.dominant_driver)
      .filter((v): v is string => Boolean(v)),
    drop_off_traps_to_avoid: diagnosed
      .slice(-2)
      .map((d) => d.diag.drop_off_pinpoint?.diagnosis)
      .filter((v): v is string => Boolean(v)),
    top_blueprints: diagnosed.slice(0, 3).map((d) => ({
      episode_id: d.ep.id,
      title: d.ep.title || d.ep.slug,
      composite_score: d.diag.composite_score,
      hook_pattern: d.ep.episode_dna?.hook_pattern || d.ep.script_json?.episode_dna?.hook_pattern || "",
      winning_formula: d.diag.success_pinpoint?.diagnosis || "",
    })),
    cautionary_examples: diagnosed
      .filter((d) => d.diag.composite_score < 70)
      .slice(-2)
      .map((d) => ({
        episode_id: d.ep.id,
        title: d.ep.title || d.ep.slug,
        composite_score: d.diag.composite_score,
        drop_off_reason: d.diag.drop_off_pinpoint?.diagnosis || "",
      })),
    covered_topics_memory: covered,
    diagnosed_count: diagnosed.length,
  };
}

export function resolveFileNumber(ep: Episode): number | null {
  const raw =
    ep.file_number ??
    ep.script_json?.file_number ??
    ep.episode_dna?.file_number ??
    ep.script_json?.episode_dna?.file_number ??
    null;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
}

export function formatDossierBadge(fileNumber: number | null | undefined): string | null {
  if (typeof fileNumber !== "number" || !Number.isFinite(fileNumber) || fileNumber <= 0) {
    return null;
  }
  return `ملف #${String(Math.floor(fileNumber)).padStart(2, "0")}`;
}

export function resolveProductionMode(ep: Episode): ProductionMode {
  const pm = ep.production_mode || ep.script_json?.production_mode;
  if (pm === "loop_shock_15s" || pm === "standard_30s" || pm === "youtube_long") return pm;
  if (ep.platform === "youtube") return "youtube_long";
  return Number(ep.target_duration_sec || 30) <= 18 ? "loop_shock_15s" : "standard_30s";
}

export function computeNextFileNumber(episodes: Episode[]): number {
  let maxNum = episodes.length;
  for (const ep of episodes) {
    const n = resolveFileNumber(ep);
    if (n !== null && n > maxNum) maxNum = n;
  }
  return maxNum + 1;
}

export function needsPatternInterruptNudge(episodes: Episode[]): {
  show: boolean;
  streakCount: number;
} {
  const shorts = episodes.filter((ep) => ep.platform === "tiktok");
  if (shorts.length < 4) return { show: false, streakCount: 0 };

  let streakCount = 0;
  for (const ep of shorts) {
    if (resolveProductionMode(ep) === "loop_shock_15s") break;
    streakCount += 1;
  }
  return { show: streakCount >= 4, streakCount };
}

export interface EpisodeInsertCore {
  slug: string;
  platform: "tiktok" | "youtube";
  target_duration_sec: number;
  user_prompt: string;
  status: Episode["status"];
  title?: string | null;
  cover_headline?: string | null;
  caption?: string | null;
  pinned_comment?: string | null;
  script_json: ScriptJson;
  error_log?: string | null;
}

export interface EpisodeInsertGrowthExtras {
  theme?: string | null;
  book_slug?: string | null;
  publish_kit?: Episode["publish_kit"];
  episode_dna?: Episode["episode_dna"];
  file_number?: number | null;
  production_mode?: ProductionMode;
  seamless_loop?: boolean;
  tone_intensity?: ToneIntensity;
  cliffhanger_ref_file?: number | null;
  source_episode_id?: string | null;
  jury_decision?: JuryDecision | null;
  auto_generated?: boolean | null;
}

export async function insertEpisodeWithGrowthFallback(
  supabase: SupabaseClient,
  core: EpisodeInsertCore,
  extras: EpisodeInsertGrowthExtras,
): Promise<Episode> {
  const merged = { ...core, ...extras };
  const first = await supabase.from("episodes").insert(merged).select("*").single();
  if (!first.error && first.data) {
    return first.data as Episode;
  }

  // Graceful fallback if optional Upgrade 003/004/005 columns haven't been migrated on live Supabase
  const fallback = await supabase.from("episodes").insert(core).select("*").single();
  if (fallback.error || !fallback.data) {
    throw fallback.error || first.error || new Error("تعذر حفظ الحلقة في Supabase");
  }
  return fallback.data as Episode;
}

export function resolveJuryDecision(ep: Episode): JuryDecision | null {
  const raw = ep.jury_decision || ep.script_json?.jury_decision || null;
  if (!raw || typeof raw !== "object" || !raw.winning_title) return null;
  return raw;
}

const STUDIO_SETTINGS_LS_KEY = "athar_studio_settings_v1";

export function getDefaultStudioSettings(): StudioSettings {
  return {
    channel_handle: DEFAULT_CHANNEL_HANDLE,
    autopilot_auto_render: true,
    analytics_config: {
      youtube_channel_id: "",
      preferred_tone: "sharp",
      custom_tone_notes: "",
      voice_engine: "auto",
      elevenlabs_voice_id: "",
      gemini_tts_voice: "Charon",
      edge_tts_voice: "ar-SA-HamedNeural",
    },
  };
}

export async function loadStudioSettingsSafe(
  supabase: SupabaseClient | null,
): Promise<StudioSettings> {
  const fallback = getDefaultStudioSettings();
  let local: Partial<StudioSettings> = {};
  try {
    const raw = window.localStorage.getItem(STUDIO_SETTINGS_LS_KEY);
    if (raw) local = JSON.parse(raw) as Partial<StudioSettings>;
  } catch {
    // ignore storage failures
  }

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("studio_settings")
        .select("channel_handle,autopilot_auto_render,analytics_config,updated_at")
        .eq("id", "default")
        .maybeSingle();
      if (!error && data) {
        const merged: StudioSettings = {
          channel_handle: normalizeChannelHandle(data.channel_handle || local.channel_handle),
          autopilot_auto_render:
            typeof data.autopilot_auto_render === "boolean"
              ? data.autopilot_auto_render
              : (local.autopilot_auto_render ?? true),
          analytics_config: {
            ...fallback.analytics_config,
            ...(local.analytics_config || {}),
            ...((data.analytics_config as StudioSettings["analytics_config"]) || {}),
          },
          updated_at: data.updated_at || undefined,
        };
        try {
          window.localStorage.setItem(STUDIO_SETTINGS_LS_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      }
    } catch {
      // Fallback gracefully before migration 005 runs
    }
  }

  return {
    channel_handle: normalizeChannelHandle(local.channel_handle),
    autopilot_auto_render: local.autopilot_auto_render ?? true,
    analytics_config: {
      ...fallback.analytics_config,
      ...(local.analytics_config || {}),
    },
  };
}

export async function saveStudioSettingsSafe(
  supabase: SupabaseClient | null,
  next: StudioSettings,
): Promise<StudioSettings> {
  const cleaned: StudioSettings = {
    channel_handle: normalizeChannelHandle(next.channel_handle),
    autopilot_auto_render: Boolean(next.autopilot_auto_render),
    analytics_config: {
      youtube_channel_id: String(next.analytics_config?.youtube_channel_id || "").trim(),
      preferred_tone: next.analytics_config?.preferred_tone || "sharp",
      custom_tone_notes: String(next.analytics_config?.custom_tone_notes || "").trim(),
      voice_engine: next.analytics_config?.voice_engine || "auto",
      elevenlabs_voice_id: String(next.analytics_config?.elevenlabs_voice_id || "").trim(),
      gemini_tts_voice: String(next.analytics_config?.gemini_tts_voice || "Charon").trim() || "Charon",
      edge_tts_voice:
        String(next.analytics_config?.edge_tts_voice || "ar-SA-HamedNeural").trim() ||
        "ar-SA-HamedNeural",
    },
    updated_at: new Date().toISOString(),
  };

  try {
    window.localStorage.setItem(STUDIO_SETTINGS_LS_KEY, JSON.stringify(cleaned));
  } catch {
    // ignore
  }

  if (supabase) {
    try {
      await supabase.from("studio_settings").upsert({
        id: "default",
        channel_handle: cleaned.channel_handle,
        autopilot_auto_render: cleaned.autopilot_auto_render,
        analytics_config: cleaned.analytics_config,
        updated_at: cleaned.updated_at,
      });
    } catch {
      // ignore if table not migrated yet; localStorage cache keeps working
    }
  }

  return cleaned;
}

function normalizeTitleForCsvMatch(s: string): string {
  return String(s || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s#]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstLine = text.split("\n")[0] || "";
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
      ? ";"
      : (firstLine.match(/\t/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
        ? "\t"
        : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cur.trim());
      cur = "";
    } else if (ch === "\n") {
      row.push(cur.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function parseCsvNum(val: string | undefined): number | null {
  if (!val) return null;
  const cleaned = val.replace(/[%,\s\u066C]/g, "").replace(/[٠-٩]/g, (d) =>
    String("٠١٢٣٤٥٦٧٨٩".indexOf(d)),
  );
  if (!cleaned) return null;
  // Support mm:ss duration format (e.g. YouTube Average view duration "0:24")
  const colonMatch = /^(\d+):(\d{1,2})$/.exec(cleaned);
  if (colonMatch) {
    return Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function parseAndMatchAnalyticsCsv(
  csvText: string,
  episodes: Episode[],
): CsvMatchedRow[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((re) => re.test(h)));

  const titleCol = findCol([/video\s*title/i, /^title$/i, /عنوان/i, /الفيديو/i, /caption/i, /description/i]);
  const viewsCol = findCol([/total\s*views/i, /^views$/i, /video\s*views/i, /المشاهدات/i]);
  const likesCol = findCol([/likes/i, /إعجاب/i, /اعجاب/i]);
  const commentsCol = findCol([/comments/i, /تعليق/i]);
  const sharesCol = findCol([/shares/i, /مشارك/i]);
  const savesCol = findCol([/saves/i, /favorites/i, /favourites/i, /حفظ/i, /مفضلة/i]);
  const avgWatchCol = findCol([/average\s*(watch|view)\s*(time|duration)/i, /متوسط\s*(المشاهدة|الوقت)/i]);
  const completionCol = findCol([/watched\s*full/i, /completion/i, /اكتمال/i, /نسبة\s*المشاهدة\s*الكاملة/i]);
  const retentionCol = findCol([/average\s*percentage\s*viewed/i, /retention/i, /الاحتفاظ/i]);
  const ctrCol = findCol([/click-through/i, /\bctr\b/i, /نسبة\s*النقر/i]);

  if (titleCol === -1) return [];

  const matched: CsvMatchedRow[] = [];
  const usedEpisodeIds = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const videoTitle = (r[titleCol] || "").trim();
    if (!videoTitle || /^total$/i.test(videoTitle) || videoTitle === "الإجمالي") continue;

    let hitEp: Episode | null = null;
    let confidence = 0;

    // 1. Exact dossier #NN number match
    const numMatch = /(?:#|ملف\s*#?)(\d{1,3})/.exec(videoTitle);
    if (numMatch) {
      const nVal = Number(numMatch[1]);
      const byNum = episodes.find((e) => resolveFileNumber(e) === nVal && !usedEpisodeIds.has(e.id));
      if (byNum) {
        hitEp = byNum;
        confidence = 0.99;
      }
    }

    // 2. Fuzzy Arabic title similarity
    if (!hitEp) {
      const vNorm = normalizeTitleForCsvMatch(videoTitle);
      const vTokens = new Set(vNorm.split(" ").filter((t) => t.length >= 2));
      for (const ep of episodes) {
        if (usedEpisodeIds.has(ep.id)) continue;
        const epTitle = normalizeTitleForCsvMatch(
          ep.title || ep.script_json?.title || ep.user_prompt || "",
        );
        if (!epTitle) continue;
        if (vNorm.includes(epTitle) || epTitle.includes(vNorm)) {
          hitEp = ep;
          confidence = 0.95;
          break;
        }
        const eTokens = epTitle.split(" ").filter((t) => t.length >= 2);
        if (!eTokens.length) continue;
        const overlap = eTokens.filter((t) => vTokens.has(t)).length / Math.max(1, eTokens.length);
        if (overlap > confidence) {
          confidence = overlap;
          hitEp = ep;
        }
      }
      if (confidence < 0.4) {
        hitEp = null;
      }
    }

    if (!hitEp) continue;
    usedEpisodeIds.add(hitEp.id);

    const views = Number(parseCsvNum(viewsCol >= 0 ? r[viewsCol] : undefined) || 0);
    const likes = Number(parseCsvNum(likesCol >= 0 ? r[likesCol] : undefined) || 0);
    const comments = Number(parseCsvNum(commentsCol >= 0 ? r[commentsCol] : undefined) || 0);
    const shares = Number(parseCsvNum(sharesCol >= 0 ? r[sharesCol] : undefined) || 0);
    const saves = Number(parseCsvNum(savesCol >= 0 ? r[savesCol] : undefined) || 0);
    const avgWatch = avgWatchCol >= 0 ? parseCsvNum(r[avgWatchCol]) : null;
    const compPct = completionCol >= 0 ? parseCsvNum(r[completionCol]) : null;
    const retPct = retentionCol >= 0 ? parseCsvNum(r[retentionCol]) : compPct;
    const ctrPct = ctrCol >= 0 ? parseCsvNum(r[ctrCol]) : null;

    matched.push({
      rowIndex: i,
      videoTitle,
      episode: hitEp,
      confidence: Number(confidence.toFixed(2)),
      metrics: {
        platform: hitEp.platform,
        snapshot_hours: 72,
        views,
        avg_watch_sec: avgWatch,
        retention_pct: retPct,
        completion_pct: compPct,
        drop_off_sec: null,
        likes,
        saves,
        shares,
        comments,
        new_followers: 0,
        ctr_pct: ctrPct,
        retention_curve_notes: `مستورد من ملف CSV (${videoTitle.slice(0, 60)})`,
      },
    });
  }

  return matched;
}

export async function saveSyncedSnapshotSafe(
  supabase: SupabaseClient | null,
  ep: Episode,
  metrics: AnalyticsMetrics,
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from("episode_analytics").insert({
      episode_id: ep.id,
      platform: metrics.platform || ep.platform,
      snapshot_hours: Number(metrics.snapshot_hours || 72),
      screenshot_urls: [],
      raw_metrics: metrics,
      views: Number(metrics.views || 0),
      avg_watch_sec: metrics.avg_watch_sec,
      retention_pct: metrics.retention_pct,
      completion_pct: metrics.completion_pct,
      drop_off_sec: metrics.drop_off_sec,
      likes: Number(metrics.likes || 0),
      saves: Number(metrics.saves || 0),
      shares: Number(metrics.shares || 0),
      comments: Number(metrics.comments || 0),
      new_followers: Number(metrics.new_followers || 0),
      ctr_pct: metrics.ctr_pct,
      retention_curve_notes: metrics.retention_curve_notes || null,
      diagnosis_status: "pending",
    });
  } catch {
    // Graceful fallback if table missing
  }

  const existing = Array.isArray(ep.script_json?.analytics_snapshots)
    ? ep.script_json.analytics_snapshots
    : [];
  const snap: EpisodeAnalyticsSnapshot = {
    ...metrics,
    episode_id: ep.id,
    screenshot_urls: [],
    created_at: new Date().toISOString(),
  };
  await supabase
    .from("episodes")
    .update({
      script_json: {
        ...(ep.script_json || { slug: ep.slug, scenes: [] }),
        analytics_snapshots: [snap, ...existing].slice(0, 12),
      },
    })
    .eq("id", ep.id);
}
