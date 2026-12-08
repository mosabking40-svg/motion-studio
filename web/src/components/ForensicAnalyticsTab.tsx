import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CopyPlus,
  Flame,
  Link2,
  Loader2,
  MonitorPlay,
  Sparkles,
  TrendingUp,
  UploadCloud,
} from "lucide-react";
import {
  fetchEpisodeSnapshotsSafe,
  formatDossierBadge,
  isHighPerformingEpisode,
  resolveEpisodeDiagnosis,
  resolveFileNumber,
  saveEpisodeAnalyticsAndDiagnosis,
  uploadEpisodeAssetOrFallback,
} from "../lib/factory";
import { supabase } from "../lib/supabase";
import { safeReadJsonResponse } from "../lib/http";
import type {
  AnalyticsMetrics,
  ChannelPlaybook,
  ClonedWinnerIdea,
  Episode,
  EpisodeAnalyticsSnapshot,
  ExploitMode,
  ForensicDiagnosis,
  TimelineMapEntry,
} from "../types";

interface ForensicAnalyticsTabProps {
  episode: Episode;
  allEpisodes: Episode[];
  playbook: ChannelPlaybook | null;
  cloningWinner: boolean;
  exploitingMode?: ExploitMode | null;
  onRefreshEpisodes: () => Promise<void>;
  onTriggerWorkflowFallback: (
    mode: "analyze_analytics" | "run_forensic" | "clone_winner",
    episode: Episode,
    extraParam?: string,
  ) => Promise<void>;
  onCloneWinnerEdge: (episode: Episode) => Promise<ClonedWinnerIdea[] | null>;
  onStartIdeaProduction: (idea: ClonedWinnerIdea) => Promise<void>;
  onExploitWinner?: (episode: Episode, mode: ExploitMode) => Promise<void>;
}

const SCORE_PILLAR_LABELS: Array<{
  key: keyof ForensicDiagnosis["breakdown_scores"];
  label: string;
}> = [
  { key: "attention_grab", label: "جذب الانتباه" },
  { key: "video_completion", label: "إكمال الفيديو" },
  { key: "saves_and_shares", label: "الحفظ والمشاركة" },
  { key: "debate_and_comments", label: "الجدل والتعليقات" },
];

export const ForensicAnalyticsTab: React.FC<ForensicAnalyticsTabProps> = ({
  episode,
  allEpisodes,
  playbook,
  cloningWinner,
  exploitingMode = null,
  onRefreshEpisodes,
  onTriggerWorkflowFallback,
  onCloneWinnerEdge,
  onStartIdeaProduction,
  onExploitWinner,
}) => {
  const [snapshotHours, setSnapshotHours] = useState<number>(24);
  const [screenshotOpen, setScreenshotOpen] = useState(false);
  const [uploadedScreenshots, setUploadedScreenshots] = useState<string[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [extractingVision, setExtractingVision] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<EpisodeAnalyticsSnapshot[]>([]);
  const [clonedIdeas, setClonedIdeas] = useState<ClonedWinnerIdea[]>(
    episode.script_json?.cloned_ideas || [],
  );

  const [metricsDraft, setMetricsDraft] = useState<AnalyticsMetrics>({
    platform: episode.platform,
    snapshot_hours: 24,
    views: 0,
    avg_watch_sec: null,
    retention_pct: null,
    completion_pct: null,
    drop_off_sec: null,
    likes: 0,
    saves: 0,
    shares: 0,
    comments: 0,
    new_followers: 0,
    ctr_pct: null,
    retention_curve_notes: "",
  });

  useEffect(() => {
    setClonedIdeas(episode.script_json?.cloned_ideas || []);
    setMetricsDraft((prev) => ({
      ...prev,
      platform: episode.platform,
    }));
    void fetchEpisodeSnapshotsSafe(supabase, episode).then(setSnapshots);
  }, [episode]);

  const diagnosis = resolveEpisodeDiagnosis(episode);
  const timeline: TimelineMapEntry[] =
    episode.timeline_map || episode.script_json?.timeline_map || [];
  const winnerEligible = isHighPerformingEpisode(episode) || Boolean(diagnosis);

  const handleScreenshotsPicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setUploadingFiles(true);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files).slice(0, 5)) {
        const u = await uploadEpisodeAssetOrFallback(
          supabase,
          episode,
          "analytics",
          file.name,
          file,
        );
        urls.push(u);
      }
      setUploadedScreenshots(urls);

      // Immediately attempt multimodal Vision extraction
      setExtractingVision(true);
      const res = await fetch("/api/analyze-analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "extract",
          episode,
          images: urls,
          snapshotHours,
        }),
      });
      if (res.ok) {
        const json = await safeReadJsonResponse<{ ok?: boolean; metrics?: AnalyticsMetrics }>(
          res,
          "/api/analyze-analytics",
        );
        if (json.ok && json.metrics) {
          setMetricsDraft({
            ...json.metrics,
            platform: episode.platform,
            snapshot_hours: Number(json.metrics.snapshot_hours || snapshotHours),
          });
          setStatusMsg("تمت قراءة الأرقام من لقطات الشاشة بنجاح ✓ راجع الأرقام أدناه ثم احفظ للتشخيص.");
          return;
        }
      }

      // If Pages Gemini key unavailable and images are URLs (not huge base64), support GitHub Actions fallback
      const httpsOnly = urls.filter((u) => u.startsWith("https://"));
      if (httpsOnly.length > 0 && supabase) {
        const nextScript = {
          ...(episode.script_json || { slug: episode.slug, scenes: [] }),
          pending_analytics_images: httpsOnly,
          pending_snapshot_hours: snapshotHours,
        };
        await supabase.from("episodes").update({ script_json: nextScript }).eq("id", episode.id);
        await onTriggerWorkflowFallback("analyze_analytics", episode, httpsOnly.join(","));
        setStatusMsg(
          "تم رفع اللقطات وإرسالها للتحليل السحابي عبر GitHub Actions (Vision) — سيظهر التشخيص تلقائياً خلال ثوانٍ.",
        );
      } else {
        setStatusMsg(
          "تم تجهيز اللقطات! أدخل/أكّد الأرقام بسرعة أدناه ثم اضغط حفظ لتشغيل التشخيص الجنائي.",
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "تعذّر رفع أو قراءة اللقطات.");
    } finally {
      setUploadingFiles(false);
      setExtractingVision(false);
    }
  };

  const handleSaveAndDiagnose = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    setDiagnosing(true);
    try {
      const diagnosedList = allEpisodes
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

      const res = await fetch("/api/analyze-analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "diagnose",
          episode,
          metrics: { ...metricsDraft, snapshot_hours: snapshotHours },
          diagnosedEpisodes: diagnosedList,
          contentMemory: playbook?.covered_topics_memory || [],
        }),
      });

      if (res.ok) {
        const json = await safeReadJsonResponse<{
          ok?: boolean;
          diagnosis?: ForensicDiagnosis;
          playbook?: ChannelPlaybook;
        }>(res, "/api/analyze-analytics");
        if (json.ok && json.diagnosis) {
          await saveEpisodeAnalyticsAndDiagnosis(
            supabase,
            episode,
            { ...metricsDraft, snapshot_hours: snapshotHours },
            uploadedScreenshots,
            json.diagnosis,
            json.playbook || null,
          );
          await onRefreshEpisodes();
          setStatusMsg("تم حفظ التقرير وتحديث التشخيص الجنائي ودستور القناة ✓");
          return;
        }
      }

      // GitHub Actions fallback (`run_forensic`)
      if (supabase) {
        const snap: EpisodeAnalyticsSnapshot = {
          ...metricsDraft,
          snapshot_hours: snapshotHours,
          episode_id: episode.id,
          screenshot_urls: uploadedScreenshots,
          created_at: new Date().toISOString(),
        };
        const existingSnaps = episode.script_json?.analytics_snapshots || [];
        await supabase
          .from("episodes")
          .update({
            script_json: {
              ...(episode.script_json || { slug: episode.slug, scenes: [] }),
              analytics_snapshots: [snap, ...existingSnaps].slice(0, 12),
            },
          })
          .eq("id", episode.id);
        await onTriggerWorkflowFallback("run_forensic", episode);
        setStatusMsg("تم حفظ الأرقام وتشغيل التشخيص الجنائي السحابي — جاري التحديث تلقائياً.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "تعذّر حفظ التقرير أو تشغيل التشخيص.");
    } finally {
      setDiagnosing(false);
    }
  };

  const handleCloneClick = async () => {
    setErrorMsg(null);
    const ideas = await onCloneWinnerEdge(episode);
    if (ideas && ideas.length > 0) {
      setClonedIdeas(ideas);
    }
  };

  const updateNumField = (field: keyof AnalyticsMetrics, val: string) => {
    const trimmed = val.trim();
    setMetricsDraft((prev) => ({
      ...prev,
      [field]: trimmed === "" ? (field === "views" || field === "likes" || field === "saves" || field === "shares" || field === "comments" || field === "new_followers" ? 0 : null) : Number(trimmed),
    }));
  };

  return (
    <div className="space-y-6">
      {/* 1. Secondary Collapsed Per-Episode Screenshot Uploader */}
      <div className="bg-[#141311] border border-white/10 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setScreenshotOpen((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-right hover:bg-white/[0.02] cursor-pointer"
        >
          <span className="text-xs sm:text-sm font-bold text-[#F3EFE6] flex items-center gap-2">
            <UploadCloud className="w-4 h-4 text-[#C99A2E]" />
            <span>رفع لقطة شاشة إضافية لمنحنى الاحتفاظ (خيار ثانوي)</span>
          </span>
          {screenshotOpen ? (
            <ChevronUp className="w-4 h-4 text-[#C99A2E]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#A3A3A3]" />
          )}
        </button>

        {screenshotOpen ? (
          <div className="p-4 sm:p-6 space-y-5 border-t border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div>
            <h3 className="font-display text-lg sm:text-xl font-bold text-[#F3EFE6] flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#C99A2E]" />
              <span>إضافة تقرير إحصاءات (10 ساعات / 24 ساعة)</span>
            </h3>
            <p className="text-xs text-[#A3A3A3]">
              ارفع لقطات الشاشة من TikTok Studio أو YouTube Studio لقراءة الأرقام بالرؤية الذكية وربطها بمشاهد الفيديو بالمللي-ثانية.
            </p>
          </div>

          <div className="flex gap-1.5">
            {[10, 24, 72].map((hr) => (
              <button
                key={hr}
                type="button"
                onClick={() => setSnapshotHours(hr)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                  snapshotHours === hr
                    ? "bg-[#C99A2E] text-[#0A0A0A] border-[#C99A2E]"
                    : "bg-[#0A0A0A] text-[#A3A3A3] border-white/10"
                }`}
              >
                بعد {hr} ساعة
              </button>
            ))}
          </div>
        </div>

        <label className="block p-5 rounded-xl border-2 border-dashed border-[#C99A2E]/40 hover:border-[#C99A2E] bg-[#0A0A0A]/80 text-center cursor-pointer transition space-y-2">
          {uploadingFiles || extractingVision ? (
            <Loader2 className="w-7 h-7 text-[#C99A2E] animate-spin mx-auto" />
          ) : (
            <UploadCloud className="w-7 h-7 text-[#C99A2E] mx-auto" />
          )}
          <div className="text-sm font-bold text-[#F3EFE6]">
            {extractingVision
              ? "جاري قراءة الأرقام ومنحنى الاحتفاظ بالرؤية الذكية..."
              : "اضغط لاختيار لقطة شاشة أو أكثر (Retention + Overview)"}
          </div>
          <div className="text-xs text-[#A3A3A3]">
            مرتبطة مباشرة بمجلد هذه الحلقة: <span dir="ltr">{episode.slug}</span>
          </div>
          <input
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handleScreenshotsPicked(e.target.files)}
          />
        </label>

        {uploadedScreenshots.length > 0 ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {uploadedScreenshots.map((src, i) => (
              <img
                key={i}
                src={src}
                alt={`Analytics ${i + 1}`}
                className="h-24 w-auto rounded-lg border border-white/15 object-cover"
              />
            ))}
          </div>
        ) : null}

        {statusMsg ? (
          <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-xs sm:text-sm text-emerald-200">
            {statusMsg}
          </div>
        ) : null}
        {errorMsg ? (
          <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-xs sm:text-sm text-red-200">
            {errorMsg}
          </div>
        ) : null}

        {/* Quick Verification / Manual Edit Form */}
        <form onSubmit={handleSaveAndDiagnose} className="space-y-4">
          <div className="text-xs font-bold text-[#C99A2E]">
            تحقق سريع من الأرقام المستخرجة قبل التشخيص:
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {[
              { k: "views", label: "المشاهدات", val: metricsDraft.views },
              { k: "avg_watch_sec", label: "متوسط المشاهدة (ث)", val: metricsDraft.avg_watch_sec },
              { k: "retention_pct", label: "نسبة الاحتفاظ (%)", val: metricsDraft.retention_pct },
              { k: "completion_pct", label: "نسبة الإكمال (%)", val: metricsDraft.completion_pct },
              { k: "drop_off_sec", label: "ثانية التسرب الرئيسية", val: metricsDraft.drop_off_sec },
              { k: "likes", label: "الإعجابات", val: metricsDraft.likes },
              { k: "saves", label: "الحفظ (Saves)", val: metricsDraft.saves },
              { k: "shares", label: "المشاركات", val: metricsDraft.shares },
              { k: "comments", label: "التعليقات", val: metricsDraft.comments },
              { k: "new_followers", label: "متابعون جدد", val: metricsDraft.new_followers },
              { k: "ctr_pct", label: "نسبة النقر CTR (%)", val: metricsDraft.ctr_pct },
            ].map((item) => (
              <div key={item.k} className="space-y-1">
                <label className="block text-[11px] text-[#A3A3A3]">{item.label}</label>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={item.val ?? ""}
                  onChange={(e) =>
                    updateNumField(item.k as keyof AnalyticsMetrics, e.target.value)
                  }
                  className="w-full h-9 px-2.5 rounded-lg bg-[#0A0A0A] border border-white/15 text-xs text-[#F3EFE6] text-left focus:outline-none focus:border-[#C99A2E]"
                />
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-[#A3A3A3]">ملاحظات منحنى الاحتفاظ (اختياري)</label>
            <input
              type="text"
              value={metricsDraft.retention_curve_notes || ""}
              onChange={(e) =>
                setMetricsDraft((prev) => ({ ...prev, retention_curve_notes: e.target.value }))
              }
              placeholder="مثال: هبوط حاد بعد الثانية 7 عند تغيير الفكرة..."
              className="w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs text-[#F3EFE6] focus:outline-none focus:border-[#C99A2E]"
            />
          </div>

          <button
            type="submit"
            disabled={diagnosing}
            className="w-full h-11 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {diagnosing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري مطابقة الإحصاءات مع التايملاين وبناء التشخيص...</span>
              </>
            ) : (
              <>
                <Activity className="w-4 h-4" />
                <span>حفظ وتنفيذ التشخيص الجنائي بالمشهد</span>
              </>
            )}
          </button>
        </form>
          </div>
        ) : null}
      </div>

      {/* Saved Snapshots History */}
      {snapshots.length > 0 ? (
        <div className="bg-[#141311] border border-white/10 rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-[#C99A2E] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>السجل الزمني للإحصاءات ({snapshots.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {snapshots.map((snap, i) => (
              <div
                key={snap.id || i}
                className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 text-xs space-y-1"
              >
                <div className="flex items-center justify-between font-bold text-[#C99A2E]">
                  <span>تقرير {snap.snapshot_hours || 24} ساعة</span>
                  <span dir="ltr" className="text-[#F3EFE6]">
                    {(snap.views || 0).toLocaleString()} views
                  </span>
                </div>
                <div className="text-[#A3A3A3] flex flex-wrap gap-2">
                  {snap.avg_watch_sec ? <span>متوسط: {snap.avg_watch_sec}ث</span> : null}
                  {snap.drop_off_sec ? <span className="text-red-300">تسرب: {snap.drop_off_sec}ث</span> : null}
                  <span>حفظ: {snap.saves || 0}</span>
                  <span>مشاركة: {snap.shares || 0}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* 2. Forensic Cross-Reference Diagnosis Report */}
      {diagnosis ? (
        <div className="bg-[#141311] border border-[#C99A2E]/45 rounded-2xl p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div className="space-y-1">
              <div className="text-xs text-[#C99A2E] font-bold">التشخيص الجنائي المرتبط بالمشاهد</div>
              <h4 className="font-display text-2xl font-bold text-[#F3EFE6]">
                التقييم العام: {diagnosis.composite_score}/100
              </h4>
            </div>
            <div className="px-4 py-2 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/50 text-sm font-extrabold text-[#C99A2E]">
              {diagnosis.performance_tier === "viral"
                ? "أداء ضارب 🔥 (Viral)"
                : diagnosis.performance_tier === "strong"
                  ? "أداء ممتاز ✅ (Strong)"
                  : diagnosis.performance_tier === "average"
                    ? "أداء متوسط ⚠️ (Average)"
                    : "يحتاج معالجة فورية ⚠️ (Underperforming)"}
            </div>
          </div>

          {/* 4 Breakdown Scores */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SCORE_PILLAR_LABELS.map((p) => {
              const score = Number(diagnosis.breakdown_scores?.[p.key] || 0);
              return (
                <div key={p.key} className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#A3A3A3]">{p.label}</span>
                    <span className="font-bold text-[#F3EFE6]">{score}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-[#B91C1C] to-[#C99A2E]"
                      style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Drop-off vs Success Spotlight Boxes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C]/55 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-red-300">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  نقطة تسرب المشاهدين
                </span>
                <span dir="ltr">
                  Scene #{diagnosis.drop_off_pinpoint?.scene_index} ({diagnosis.drop_off_pinpoint?.timestamp_label})
                </span>
              </div>
              {diagnosis.drop_off_pinpoint?.visual_headline ? (
                <div className="text-xs font-bold text-[#F3EFE6]">
                  «{diagnosis.drop_off_pinpoint.visual_headline}»
                </div>
              ) : null}
              <p className="text-xs text-[#F3EFE6]/85 leading-relaxed">
                {diagnosis.drop_off_pinpoint?.diagnosis}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/45 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-300">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  سر نجاح الحلقة
                </span>
                <span>
                  مشاهد: {(diagnosis.success_pinpoint?.scene_indices || []).map((n) => `#${n}`).join("، ")}
                </span>
              </div>
              {diagnosis.success_pinpoint?.dominant_driver ? (
                <div className="text-xs font-bold text-[#F3EFE6]">
                  {diagnosis.success_pinpoint.dominant_driver}
                </div>
              ) : null}
              <p className="text-xs text-[#F3EFE6]/85 leading-relaxed">
                {diagnosis.success_pinpoint?.diagnosis}
              </p>
            </div>
          </div>

          {/* Actionable Rules */}
          {diagnosis.actionable_rules?.length ? (
            <div className="p-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 space-y-2">
              <div className="text-xs font-bold text-[#C99A2E] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4" />
                <span>الدروس المستخلصة للمخرج الذكي</span>
              </div>
              <ul className="space-y-1.5 text-xs sm:text-sm text-[#F3EFE6]/90 list-disc pr-4">
                {diagnosis.actionable_rules.map((rule, i) => (
                  <li key={i}>{rule}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Scene-by-Scene Timeline Diagnosis Cards */}
          {timeline.length > 0 ? (
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#C99A2E]">
                خريطة التشخيص ثانيةً بثانية ({timeline.length} مشهد)
              </div>
              <div className="space-y-2">
                {timeline.map((item) => {
                  const isDropOff =
                    diagnosis.drop_off_pinpoint?.scene_index === item.scene_index;
                  const isWin =
                    diagnosis.success_pinpoint?.scene_indices?.includes(item.scene_index) ||
                    diagnosis.scene_verdicts?.some(
                      (v) => v.scene_index === item.scene_index && v.status === "win",
                    );
                  const verdict = diagnosis.scene_verdicts?.find(
                    (v) => v.scene_index === item.scene_index,
                  );

                  return (
                    <div
                      key={item.scene_index}
                      className={`p-3 rounded-xl border space-y-1.5 ${
                        isDropOff
                          ? "bg-[#B91C1C]/15 border-[#B91C1C]/65"
                          : isWin
                            ? "bg-emerald-950/35 border-emerald-500/45"
                            : "bg-[#0A0A0A] border-white/10"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span dir="ltr" className="font-bold text-[#C99A2E]">
                            #{item.scene_index} • {(item.start_ms / 1000).toFixed(1)}s–{(item.end_ms / 1000).toFixed(1)}s
                          </span>
                          <span dir="ltr" className="font-mono text-[#A3A3A3]">
                            {item.template}
                          </span>
                        </div>

                        {isDropOff ? (
                          <span className="px-2 py-0.5 rounded bg-[#B91C1C]/35 text-red-200 font-bold">
                            تسرب المشاهدين هنا ⚠️
                          </span>
                        ) : isWin ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 font-bold">
                            نقطة قوة ✓
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs font-bold text-[#F3EFE6]">{item.visual_headline}</div>
                      <div className="text-xs text-[#F3EFE6]/75">{item.narration_text}</div>
                      {verdict?.reason ? (
                        <div className="text-[11px] text-[#C99A2E]">{verdict.reason}</div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 3. Clone Winning Formula ("استنساخ وصفة النجاح") */}
      {winnerEligible ? (
        <div className="bg-gradient-to-l from-[#B91C1C]/15 via-[#141311] to-[#C99A2E]/15 border border-[#C99A2E]/45 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-bold text-[#F3EFE6] flex items-center gap-2">
                <CopyPlus className="w-4 h-4 text-[#C99A2E]" />
                <span>استنساخ وصفة النجاح (Clone Winner)</span>
              </div>
              <p className="text-xs text-[#A3A3A3]">
                يقرأ DNA هذا الفيديو ومناطق قوته ثم يبتكر 3 أفكار جديدة غير مكررة في ذاكرة القناة بنفس البنية.
              </p>
            </div>
            <button
              type="button"
              disabled={cloningWinner}
              onClick={() => void handleCloneClick()}
              className="h-11 px-4 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50"
            >
              {cloningWinner ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري ابتكار 3 أفكار...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>ولّد 3 أفكار جديدة بنفس وصفة هذا الفيديو</span>
                </>
              )}
            </button>
          </div>

          {clonedIdeas.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {clonedIdeas.map((idea, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-[#C99A2E]">{idea.book_suggestion}</div>
                    <div className="text-sm font-bold text-[#F3EFE6]">{idea.title}</div>
                    <div className="text-xs text-[#F3EFE6]/80">«{idea.hook_preview}»</div>
                    <div className="text-[11px] text-[#A3A3A3]">{idea.angle}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onStartIdeaProduction(idea)}
                    className="w-full h-9 rounded-lg bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-extrabold text-xs cursor-pointer"
                  >
                    ابدأ الإنتاج
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {onExploitWinner ? (
            <div className="pt-4 border-t border-white/15 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-[#F3EFE6] flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#B91C1C]" />
                  <span>استنزاف الفائز (Outlier Exploitation — 3 أسلحة متقدمة)</span>
                </div>
                <span className="text-[11px] text-[#A3A3A3]">
                  ولّد مسودة جديدة جاهزة للمراجعة بنقرة واحدة
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    mode: "remix" as const,
                    title: "إعادة تدوير بزاوية أشرس (Remix)",
                    desc: "نفس القاعدة الفائزة بـ Hook أشرس وسيناريو جديد لنشرها بعد 14–21 يوماً.",
                    icon: <Flame className="w-4 h-4 text-[#B91C1C]" />,
                    badge: "نفس المدة • حاد",
                  },
                  {
                    mode: "part2" as const,
                    title: "الجزء الثاني / الوجه الآخر (Part 2)",
                    desc: `الوجه المظلم والاستثناء الخطير مرتبط تلقائياً بـ ${formatDossierBadge(resolveFileNumber(episode)) || "الملف الأصلي"}.`,
                    icon: <Link2 className="w-4 h-4 text-[#C99A2E]" />,
                    badge: "ربط تسلسلي لزيادة المشاهدات",
                  },
                  {
                    mode: "promote_youtube" as const,
                    title: "ترقية لحلقة يوتيوب 5 دقائق",
                    desc: "توسيع هذا الفائز إلى فيلم 16:9 من 6–7 فصول (~700 كلمة عربية).",
                    icon: <MonitorPlay className="w-4 h-4 text-[#C99A2E]" />,
                    badge: "16:9 • 5 دقائق",
                  },
                ].map((weapon) => {
                  const isBusy = exploitingMode === weapon.mode;
                  const anyBusy = exploitingMode !== null;
                  return (
                    <button
                      key={weapon.mode}
                      type="button"
                      disabled={anyBusy}
                      onClick={() => void onExploitWinner(episode, weapon.mode)}
                      className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-right flex flex-col justify-between gap-2.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#F3EFE6]">
                            {isBusy ? <Loader2 className="w-4 h-4 animate-spin text-[#C99A2E]" /> : weapon.icon}
                            <span>{weapon.title}</span>
                          </span>
                        </div>
                        <p className="text-[11px] text-[#A3A3A3] leading-relaxed">{weapon.desc}</p>
                      </div>
                      <span className="self-start px-2 py-0.5 rounded bg-[#C99A2E]/15 border border-[#C99A2E]/40 text-[10px] font-bold text-[#C99A2E]">
                        {isBusy ? "جاري التوليد..." : weapon.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
