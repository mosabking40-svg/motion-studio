import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  UploadCloud,
} from "lucide-react";
import {
  loadChannelPlaybookSafe,
  parseAndMatchAnalyticsCsv,
  resolveEpisodeDiagnosis,
  saveEpisodeAnalyticsAndDiagnosis,
  saveSyncedSnapshotSafe,
} from "../lib/factory";
import { supabase } from "../lib/supabase";
import { safeReadJsonResponse } from "../lib/http";
import { ChannelPlaybookView } from "./ChannelPlaybookView";
import type {
  AnalyticsMetrics,
  ChannelPlaybook,
  CsvMatchedRow,
  Episode,
  ForensicDiagnosis,
  StudioSettings,
} from "../types";

interface AnalyticsAndPlaybookViewProps {
  episodes: Episode[];
  playbook: ChannelPlaybook | null;
  studioSettings: StudioSettings;
  onRefreshEpisodes: () => Promise<void>;
  onSelectEpisode: (episodeId: string) => void;
}

export const AnalyticsAndPlaybookView: React.FC<AnalyticsAndPlaybookViewProps> = ({
  episodes,
  playbook,
  studioSettings,
  onRefreshEpisodes,
  onSelectEpisode,
}) => {
  const [syncingApi, setSyncingApi] = useState(false);
  const [apiSyncReport, setApiSyncReport] = useState<{
    youtubeMessage?: string;
    tiktokMessage?: string;
    tiktokBlocked?: boolean;
    savedCount?: number;
  } | null>(null);
  const [csvMatches, setCsvMatches] = useState<CsvMatchedRow[]>([]);
  const [csvFilename, setCsvFilename] = useState<string | null>(null);
  const [importingCsv, setImportingCsv] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<Record<string, boolean> | null>(null);

  useEffect(() => {
    fetch("/api/analytics-sync")
      .then((r) => (r.ok ? safeReadJsonResponse<{ ok?: boolean; capabilities?: Record<string, boolean> }>(r, "/api/analytics-sync") : null))
      .then((j) => {
        if (j?.ok && j.capabilities) setCapabilities(j.capabilities);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const runBatchDiagnosisAndPlaybook = async (
    items: Array<{ episode: Episode; metrics: AnalyticsMetrics }>,
  ) => {
    if (!items.length) return;
    for (const item of items) {
      await saveSyncedSnapshotSafe(supabase, item.episode, item.metrics);
    }

    const diagnosedHistory = episodes
      .map((ep) => {
        const d = resolveEpisodeDiagnosis(ep);
        return d
          ? {
              id: ep.id,
              title: ep.title || ep.slug,
              platform: ep.platform,
              score: d.composite_score,
              tier: d.performance_tier,
              dna: ep.episode_dna || ep.script_json?.episode_dna,
              diagnosis: d,
            }
          : null;
      })
      .filter(Boolean);

    try {
      const res = await fetch("/api/analyze-analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "batch_diagnose",
          channelHandle: studioSettings.channel_handle,
          episodes: items,
          diagnosedEpisodes: diagnosedHistory,
        }),
      });
      if (res.ok) {
        const json = await safeReadJsonResponse<{
          ok?: boolean;
          diagnoses?: Array<{ episode_id: string; diagnosis: ForensicDiagnosis }>;
          playbook?: ChannelPlaybook | null;
        }>(res, "/api/analyze-analytics");
        if (json.ok && Array.isArray(json.diagnoses)) {
          for (const entry of json.diagnoses) {
            const match = items.find((i) => i.episode.id === entry.episode_id);
            if (match && entry.diagnosis) {
              await saveEpisodeAnalyticsAndDiagnosis(
                supabase,
                match.episode,
                match.metrics,
                [],
                entry.diagnosis,
                json.playbook || null,
              );
            }
          }
          await onRefreshEpisodes();
          return;
        }
      }
    } catch {
      // Fallback safely to updating playbook locally if Edge Gemini is unavailable
    }

    if (supabase) {
      const fallbackPb = await loadChannelPlaybookSafe(null, episodes);
      if (fallbackPb) {
        try {
          await supabase.from("channel_playbook").upsert({
            id: "global",
            playbook: fallbackPb,
            diagnosed_count: Number(fallbackPb.diagnosed_count || 0),
            updated_at: new Date().toISOString(),
          });
        } catch {
          // ignore
        }
      }
    }
    await onRefreshEpisodes();
  };

  const handleDirectApiSync = async () => {
    setSyncingApi(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/analytics-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          handle: studioSettings.channel_handle,
          youtubeChannelId: studioSettings.analytics_config?.youtube_channel_id || "",
          episodes,
        }),
      });
      const json = await safeReadJsonResponse<{
        ok?: boolean;
        matchedSnapshots?: Array<{
          episode_id: string;
          platform: "tiktok" | "youtube";
          views: number;
          likes: number;
          comments: number;
          shares: number;
          saves: number;
          retention_notes?: string;
        }>;
        youtubeMessage?: string;
        tiktokMessage?: string;
        tiktokBlocked?: boolean;
      }>(res, "/api/analytics-sync");
      const matches = (json.matchedSnapshots || [])
        .map((m): { episode: Episode; metrics: AnalyticsMetrics } | null => {
          const ep = episodes.find((e) => e.id === m.episode_id);
          if (!ep) return null;
          const metrics: AnalyticsMetrics = {
            platform: ep.platform,
            snapshot_hours: 72,
            views: m.views || 0,
            avg_watch_sec: null,
            retention_pct: null,
            completion_pct: null,
            drop_off_sec: null,
            likes: m.likes || 0,
            saves: m.saves || 0,
            shares: m.shares || 0,
            comments: m.comments || 0,
            new_followers: 0,
            ctr_pct: null,
            retention_curve_notes: m.retention_notes || "مزامنة آلية",
          };
          return { episode: ep, metrics };
        })
        .filter((x): x is { episode: Episode; metrics: AnalyticsMetrics } => Boolean(x));

      if (matches.length > 0) {
        await runBatchDiagnosisAndPlaybook(matches);
      }
      setApiSyncReport({
        youtubeMessage: json.youtubeMessage,
        tiktokMessage: json.tiktokMessage,
        tiktokBlocked: json.tiktokBlocked,
        savedCount: matches.length,
      });
      if (matches.length > 0) {
        setStatusMsg(`تمت مزامنة وتشخيص ${matches.length} حلقة وتحديث دستور القناة ✓`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "تعذّر الاتصال بخدمة المزامنة الآلية.");
    } finally {
      setSyncingApi(false);
    }
  };

  const handleCsvFilePicked = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const text = await file.text();
    const matched = parseAndMatchAnalyticsCsv(text, episodes);
    setCsvFilename(file.name);
    setCsvMatches(matched);
    if (!matched.length) {
      setErrorMsg(
        "لم نعثر على عناوين مطابقة في هذا الملف — تأكد أن تصدير TikTok/YouTube Studio CSV يحتوي على عمود Video title.",
      );
    }
  };

  const handleApplyCsvBatch = async () => {
    if (!csvMatches.length) return;
    setImportingCsv(true);
    setErrorMsg(null);
    try {
      await runBatchDiagnosisAndPlaybook(
        csvMatches.map((m) => ({ episode: m.episode, metrics: m.metrics })),
      );
      setStatusMsg(
        `تم استيراد وتشخيص ${csvMatches.length} حلقة من ملف CSV وتحديث دستور القناة الحي ✓`,
      );
      setCsvMatches([]);
      setCsvFilename(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "فشل حفظ دفعة تحليلات CSV.");
    } finally {
      setImportingCsv(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Unified Auto-Sync Analytics Hub */}
      <section className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6] flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#C99A2E]" />
              <span>مركز المزامنة التلقائية للتحليلات</span>
            </h2>
            <p className="text-xs text-[#A3A3A3]">
              حدّث أرقام القناة ودستور الأداء بضغطة واحدة عبر API أو برفع ملف CSV مجمّع من TikTok Studio / YouTube Studio دون لقطات شاشة متكررة.
            </p>
          </div>

          <button
            type="button"
            disabled={syncingApi || importingCsv}
            onClick={() => void handleDirectApiSync()}
            className="h-11 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#dba936] disabled:opacity-60 text-[#0A0A0A] font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 cursor-pointer shadow-lg"
          >
            {syncingApi ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري المزامنة...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>مزامنة الأرقام تلقائياً ({studioSettings.channel_handle})</span>
              </>
            )}
          </button>
        </div>

        {capabilities ? (
          <div className="flex flex-wrap gap-2 text-[11px]">
            <span
              className={`px-2.5 py-1 rounded-lg border font-semibold ${
                capabilities.youtubeOAuth || capabilities.youtubeApiKey
                  ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                  : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3]"
              }`}
            >
              YouTube API: {capabilities.youtubeOAuth ? "OAuth متصل ✓" : capabilities.youtubeApiKey ? "API Key ✓" : "غير مضاف"}
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg border font-semibold ${
                capabilities.tiktokToken
                  ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                  : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3]"
              }`}
            >
              TikTok API: {capabilities.tiktokToken ? "Display Token متصل ✓" : "جلب عام / CSV أسبوعي"}
            </span>
          </div>
        ) : null}

        {apiSyncReport ? (
          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-1.5 text-xs">
            {apiSyncReport.youtubeMessage ? (
              <div className="text-[#F3EFE6]/90">
                <strong className="text-[#C99A2E]">YouTube: </strong>
                {apiSyncReport.youtubeMessage}
              </div>
            ) : null}
            {apiSyncReport.tiktokMessage ? (
              <div className={apiSyncReport.tiktokBlocked ? "text-amber-300" : "text-[#F3EFE6]/90"}>
                <strong className="text-[#C99A2E]">TikTok: </strong>
                {apiSyncReport.tiktokMessage}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Bulk CSV Importer */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-[#F3EFE6] flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-[#C99A2E]" />
              <span>استيراد CSV مجمّع من TikTok Studio / YouTube Studio (ملف واحد يحدّث كل الحلقات)</span>
            </span>
          </div>

          <label className="block p-5 rounded-xl border-2 border-dashed border-[#C99A2E]/40 hover:border-[#C99A2E] bg-[#0A0A0A]/80 text-center cursor-pointer transition space-y-1.5">
            <UploadCloud className="w-7 h-7 text-[#C99A2E] mx-auto" />
            <div className="text-sm font-bold text-[#F3EFE6]">
              {csvFilename ? `الملف المحدد: ${csvFilename}` : "اسحب أو اختر ملف .csv الأسبوعي لتحديث كل الحلقات دفعة واحدة"}
            </div>
            <div className="text-[11px] text-[#A3A3A3]">
              يطابق الصفوف تلقائياً برقم الملف (#09، #10...) أو بتشابه العنوان العربي ويُحدّث دستور القناة.
            </div>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => void handleCsvFilePicked(e.target.files)}
            />
          </label>

          {csvMatches.length > 0 ? (
            <div className="p-4 rounded-xl bg-[#0A0A0A] border border-emerald-500/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>تمت مطابقة {csvMatches.length} حلقة جاهزة للتحديث والتشخيص</span>
                </div>
                <button
                  type="button"
                  disabled={importingCsv}
                  onClick={() => void handleApplyCsvBatch()}
                  className="h-9 px-4 rounded-lg bg-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {importingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>حفظ وتشخيص الكل وتحديث الدستور</span>
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto space-y-1.5 text-xs">
                {csvMatches.map((m) => (
                  <div
                    key={m.episode.id}
                    className="p-2.5 rounded-lg bg-[#141311] border border-white/10 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#F3EFE6] truncate">
                        {m.episode.title || m.episode.slug}
                      </div>
                      <div className="text-[11px] text-[#A3A3A3] truncate">
                        CSV: {m.videoTitle} • ثقة المطابقة {Math.round(m.confidence * 100)}%
                      </div>
                    </div>
                    <div dir="ltr" className="text-[11px] font-mono text-[#C99A2E]">
                      {m.metrics.views.toLocaleString()} views • {m.metrics.likes} likes • {m.metrics.comments} cmt
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {statusMsg ? (
          <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/45 text-xs text-emerald-200 font-semibold">
            {statusMsg}
          </div>
        ) : null}

        {errorMsg ? (
          <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-200">
            {errorMsg}
          </div>
        ) : null}
      </section>

      {/* Live Channel Playbook Below */}
      <ChannelPlaybookView playbook={playbook} onSelectEpisode={onSelectEpisode} />
    </div>
  );
};
