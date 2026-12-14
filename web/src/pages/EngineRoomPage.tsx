import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowUpLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Trash2,
  X,
} from "lucide-react";
import { MicroLedDot, type MicroLedStatus } from "../components/icons/DotMatrixIcons";
import { SettingsView } from "../components/SettingsView";
import {
  addEditorialBlacklistTerm,
  deleteEditorialBlacklistTerm,
  fetchEditorialBlacklist,
  fetchEditorialDiagnostics,
  fetchEditorialHealth,
} from "../lib/editorialApi";
import { useStudioDiagnostics } from "../lib/studioDiagnostics";
import type { GitHubSettings, StudioSettings } from "../types";
import type {
  EditorialBlacklistItem,
  EditorialDiagnosticsResponse,
  EditorialHealthResponse,
  PipelineControlFlags,
} from "../types/atharStudio";

interface EngineRoomPageProps {
  flags: PipelineControlFlags;
  savingFlags: boolean;
  flagsNotice: string | null;
  flagsError: string | null;
  onUpdateFlags: (next: PipelineControlFlags) => Promise<void>;
  githubSettings: GitHubSettings;
  studioSettings: StudioSettings;
  userEmail?: string;
  onSaveGitHub: (next: GitHubSettings) => void;
  onSaveStudio: (next: StudioSettings) => void;
  onSignOut: () => void;
  onSwitchToTrackB?: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  cliche: "كليشيه عام",
  overused_book: "كتاب مستهلك",
  overused_author: "مؤلف مكرر",
  canned_cliche: "نصائح معلبة",
  banned_topic: "موضوع محظور",
};

function healthToLed(status: string | undefined): MicroLedStatus {
  if (status === "connected") return "active";
  if (status === "error") return "error";
  return "warning";
}

function formatDiagTimestamp(iso: string | undefined | null): string {
  if (!iso) return "--:--:--";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

export const EngineRoomPage: React.FC<EngineRoomPageProps> = ({
  flags,
  savingFlags,
  flagsNotice,
  flagsError,
  onUpdateFlags,
  githubSettings,
  studioSettings,
  userEmail,
  onSaveGitHub,
  onSaveStudio,
  onSignOut,
  onSwitchToTrackB,
}) => {
  // Live Studio Diagnostics Store
  const {
    incidents,
    dismissedFingerprints,
    unreadErrorCount,
    mergeServerDiagnostics,
    markAllRead,
    dismissIncident,
    restoreDismissed,
    clearAll,
  } = useStudioDiagnostics();
  const [diagnosticsScan, setDiagnosticsScan] =
    useState<EditorialDiagnosticsResponse | null>(null);
  const [scanningDiagnostics, setScanningDiagnostics] = useState(true);
  const [diagnosticsScanError, setDiagnosticsScanError] = useState<string | null>(null);
  const [expandedDetailsIds, setExpandedDetailsIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showHiddenHistory, setShowHiddenHistory] = useState(false);

  // Blacklist state
  const [blacklist, setBlacklist] = useState<EditorialBlacklistItem[]>([]);
  const [loadingBlacklist, setLoadingBlacklist] = useState(true);
  const [blacklistError, setBlacklistError] = useState<string | null>(null);
  const [newTerm, setNewTerm] = useState("");
  const [newCategory, setNewCategory] = useState("cliche");
  const [newNotes, setNewNotes] = useState("");
  const [addingTerm, setAddingTerm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Live Infrastructure Health state
  const [health, setHealth] = useState<EditorialHealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(true);

  // Legacy Studio & GitHub settings drawer/accordion
  const [studioPanelOpen, setStudioPanelOpen] = useState(false);

  const runLiveDiagnosticsScan = useCallback(async () => {
    setScanningDiagnostics(true);
    setDiagnosticsScanError(null);
    try {
      const report = await fetchEditorialDiagnostics();
      setDiagnosticsScan(report);
      if (Array.isArray(report.incidents) && report.incidents.length > 0) {
        mergeServerDiagnostics(report.incidents, { markRead: true });
      }
      markAllRead();
    } catch (err) {
      setDiagnosticsScanError(
        err instanceof Error ? err.message : "تعذر إتمام الفحص التشخيصي المباشر.",
      );
      markAllRead();
    } finally {
      setScanningDiagnostics(false);
    }
  }, [markAllRead, mergeServerDiagnostics]);

  const loadBlacklist = useCallback(async () => {
    setLoadingBlacklist(true);
    setBlacklistError(null);
    try {
      const items = await fetchEditorialBlacklist();
      setBlacklist(items);
    } catch (err) {
      setBlacklistError(
        err instanceof Error ? err.message : "تعذر تحميل القائمة السوداء.",
      );
    } finally {
      setLoadingBlacklist(false);
    }
  }, []);

  const checkHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const res = await fetchEditorialHealth();
      setHealth(res);
    } catch {
      setHealth({
        ok: false,
        checked_at: new Date().toISOString(),
        supabase: {
          status: "error",
          ok: false,
          latency_ms: null,
          detail: "تعذر الوصول إلى نقطة الفحص",
        },
        github_actions: {
          status: "error",
          ok: false,
          latency_ms: null,
          detail: "تعذر الوصول إلى نقطة الفحص",
        },
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    markAllRead();
    void runLiveDiagnosticsScan();
    void loadBlacklist();
    void checkHealth();
  }, [markAllRead, runLiveDiagnosticsScan, loadBlacklist, checkHealth]);

  useEffect(() => {
    if (unreadErrorCount > 0) {
      markAllRead();
    }
  }, [unreadErrorCount, markAllRead]);

  const handleCopyDetails = async (id: string, details: string) => {
    const text = details || "";
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      setCopiedId(id);
    }
  };

  const handleClearLog = () => {
    const serverKeys = (diagnosticsScan?.incidents || [])
      .map((item) => item.fingerprint || item.id)
      .filter(Boolean);
    clearAll(serverKeys);
    setDiagnosticsScanError(null);
  };

  const handleRestoreHidden = () => {
    restoreDismissed();
    if (diagnosticsScan?.incidents && diagnosticsScan.incidents.length > 0) {
      mergeServerDiagnostics(diagnosticsScan.incidents, {
        markRead: true,
        includeDismissed: true,
      });
    }
    setShowHiddenHistory(false);
  };

  const handleAddTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTerm.trim();
    if (cleaned.length < 2) {
      setBlacklistError("أدخل مصطلحاً من حرفين على الأقل.");
      return;
    }
    setAddingTerm(true);
    setBlacklistError(null);
    try {
      const saved = await addEditorialBlacklistTerm({
        term: cleaned,
        category: newCategory,
        notes: newNotes.trim() || undefined,
      });
      setBlacklist((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      setNewTerm("");
      setNewNotes("");
    } catch (err) {
      setBlacklistError(
        err instanceof Error ? err.message : "تعذر إضافة المصطلح.",
      );
    } finally {
      setAddingTerm(false);
    }
  };

  const handleDeleteTerm = async (id: string) => {
    setDeletingId(id);
    setBlacklistError(null);
    const snapshot = blacklist;
    setBlacklist((prev) => prev.filter((item) => item.id !== id));
    try {
      await deleteEditorialBlacklistTerm(id);
    } catch (err) {
      setBlacklist(snapshot);
      setBlacklistError(
        err instanceof Error ? err.message : "تعذر حذف المصطلح.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  const toggleFlag = (
    key: "ENABLE_SCRIPT_CRITIC" | "ENABLE_CODE_GUARD" | "ENABLE_VISUAL_CRITIC",
  ) => {
    void onUpdateFlags({
      ...flags,
      [key]: !flags[key],
    });
  };

  const setApprovalMode = (mode: "manual" | "auto") => {
    if (flags.APPROVAL_MODE === mode) return;
    void onUpdateFlags({
      ...flags,
      APPROVAL_MODE: mode,
    });
  };

  const criticalCount = incidents.filter((inc) => inc.severity === "critical").length;
  const recentRuns = diagnosticsScan?.recent_runs || [];
  const latestRun = diagnosticsScan?.latest_run || recentRuns[0] || null;
  const dismissedSet = new Set(dismissedFingerprints);
  const hiddenServerIncidents = (diagnosticsScan?.incidents || []).filter(
    (item) => dismissedSet.has(item.id) || (item.fingerprint ? dismissedSet.has(item.fingerprint) : false),
  );

  return (
    <div className="space-y-6">
      {/* Header + Compact Live Infrastructure Health Indicator */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
          غرفة المحرك والتحكم
        </h1>

        {/* Live Health Strip */}
        <div className="athar-hardware-card px-4 py-2.5 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2 text-xs">
            <Activity className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span className="text-[#8E939C]">الحالة الحية:</span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <MicroLedDot
              status={healthToLed(health?.supabase?.status)}
              size="sm"
            />
            <span className="font-semibold text-[#F3F0E8]">Supabase</span>
            <span className="athar-mono text-[11px] text-[#8E939C]">
              {health?.supabase?.latency_ms !== null && health?.supabase?.latency_ms !== undefined
                ? `${health.supabase.latency_ms}ms`
                : health?.supabase?.status || "..."}
            </span>
          </div>

          <span className="h-4 w-px bg-white/[0.08]" />

          <div className="flex items-center gap-2 text-xs">
            <MicroLedDot
              status={healthToLed(health?.github_actions?.status)}
              size="sm"
            />
            <span className="font-semibold text-[#F3F0E8]">GitHub Actions</span>
            <span className="athar-mono text-[11px] text-[#8E939C]">
              {health?.github_actions?.latency_ms !== null &&
              health?.github_actions?.latency_ms !== undefined
                ? `${health.github_actions.latency_ms}ms`
                : health?.github_actions?.status || "..."}
            </span>
          </div>

          <button
            type="button"
            disabled={checkingHealth}
            onClick={() => void checkHealth()}
            title="فحص الاتصال الآن"
            className="w-7 h-7 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#C9A86A] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* TOP SECTION: Studio Diagnostics & Live Incident Feed */}
      <section
        aria-label="سجل أعطال وملاحظات الاستوديو"
        className="athar-hardware-card p-5 sm:p-7 space-y-5"
        style={{
          borderTopColor:
            criticalCount > 0 ? "rgba(224, 79, 51, 0.55)" : "rgba(201, 168, 106, 0.42)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-2.5">
            <MicroLedDot
              status={
                scanningDiagnostics
                  ? "thinking"
                  : criticalCount > 0
                    ? "warning"
                    : incidents.length > 0
                      ? "warning"
                      : "active"
              }
              size="sm"
            />
            <h2 className="text-base sm:text-lg font-bold text-[#F3F0E8]">
              سجل أعطال وملاحظات الاستوديو (Live Diagnostics)
            </h2>
            <span className="athar-mono text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-[#8E939C]">
              {incidents.length} INCIDENTS
            </span>
            {latestRun ? (
              <a
                href={latestRun.html_url || "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="athar-mono text-[11px] px-2.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] hover:border-[#C9A86A]/45 text-[#F3F0E8] inline-flex items-center gap-1.5"
              >
                <MicroLedDot
                  status={
                    latestRun.status === "in_progress" || latestRun.status === "queued"
                      ? "thinking"
                      : latestRun.conclusion === "success"
                        ? "active"
                        : "warning"
                  }
                  size="xs"
                />
                <span>
                  #{latestRun.run_number ?? latestRun.id} • {latestRun.conclusion || latestRun.status}
                </span>
              </a>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hiddenServerIncidents.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowHiddenHistory((prev) => !prev)}
                className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 text-[#C9A86A] hover:text-[#F3F0E8] cursor-pointer"
              >
                {showHiddenHistory ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {showHiddenHistory
                    ? "إخفاء السجل المخفي"
                    : `إظهار السجل المخفي (${hiddenServerIncidents.length})`}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              disabled={scanningDiagnostics}
              onClick={() => void runLiveDiagnosticsScan()}
              className="h-9 px-3.5 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {scanningDiagnostics ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>إعادة الفحص</span>
            </button>

            <button
              type="button"
              disabled={incidents.length === 0 && !diagnosticsScanError}
              onClick={handleClearLog}
              className="h-9 px-3.5 rounded-xl athar-btn-hardware text-xs font-semibold inline-flex items-center gap-1.5 text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>مسح السجل</span>
            </button>
          </div>
        </div>

        {diagnosticsScanError ? (
          <div className="p-3.5 rounded-xl bg-[#C83E37]/15 border border-[#E04F33]/45 text-xs text-[#FFE4DF]">
            {diagnosticsScanError}
          </div>
        ) : null}

        {incidents.length === 0 ? (
          <div className="athar-recessed-well p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-[#C9A86A]/14 border border-[#C9A86A]/35 inline-flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4 text-[#C9A86A]" />
                </span>
                <div className="text-sm font-bold text-[#F3F0E8]">
                  الاستوديو سليم — لا توجد أعطال مسجّلة
                </div>
              </div>

              <div className="athar-mono text-[11px] text-[#8E939C]">
                LAST SCAN: {formatDiagTimestamp(diagnosticsScan?.checked_at)}
              </div>
            </div>

            {recentRuns.length > 0 ? (
              <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
                <div className="athar-mono text-[10px] text-[#C9A86A] uppercase tracking-wider">
                  RECENT render-video.yml RUNS ({recentRuns.length})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {recentRuns.map((run) => {
                    const isSuccess = run.conclusion === "success";
                    const isActive = run.status === "in_progress" || run.status === "queued";
                    return (
                      <a
                        key={run.id}
                        href={run.html_url || "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2.5 rounded-xl bg-[#121417] border border-white/[0.07] hover:border-[#C9A86A]/45 transition-colors flex flex-col justify-between gap-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="athar-mono text-xs font-semibold text-[#F3F0E8]">
                            #{run.run_number ?? run.id}
                          </span>
                          <MicroLedDot
                            status={isActive ? "thinking" : isSuccess ? "active" : "warning"}
                            size="xs"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="athar-mono text-[10px] text-[#8E939C] truncate">
                            {run.conclusion || run.status}
                          </span>
                          <ExternalLink className="w-2.5 h-2.5 text-[#555A63] shrink-0" />
                        </div>
                      </a>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 max-h-[520px] overflow-y-auto athar-scrollbar pe-1">
            {incidents.map((inc) => {
              const isCritical = inc.severity === "critical";
              const isExpanded = expandedDetailsIds[inc.id] ?? true;
              const isCopied = copiedId === inc.id;
              return (
                <article
                  key={inc.id}
                  className="athar-hardware-card p-4 sm:p-5 space-y-3"
                  style={{
                    borderColor: isCritical
                      ? "rgba(224, 79, 51, 0.36)"
                      : "rgba(201, 168, 106, 0.3)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Severity Badge */}
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          isCritical
                            ? "bg-[#E04F33]/15 border-[#E04F33]/50 text-[#FFE4DF]"
                            : "bg-[#C9A86A]/15 border-[#C9A86A]/45 text-[#D8B97F]"
                        }`}
                      >
                        <MicroLedDot
                          status={isCritical ? "warning" : "active"}
                          size="xs"
                        />
                        <span>{isCritical ? "خطأ حرج" : "تحذير"}</span>
                      </span>

                      {/* Source Pill */}
                      <span className="athar-mono text-[11px] px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.09] text-[#F3F0E8]">
                        {inc.source}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Monospace Timestamp */}
                      <span className="athar-mono text-[11px] text-[#8E939C]">
                        {formatDiagTimestamp(inc.timestamp)}
                      </span>
                      <button
                        type="button"
                        onClick={() => dismissIncident(inc.fingerprint || inc.id)}
                        title="تجاهل هذا التنبيه"
                        className="w-7 h-7 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Clear Arabic Summary */}
                  <p className="text-sm font-semibold text-[#F3F0E8] leading-relaxed">
                    {inc.messageAr}
                  </p>

                  {/* Action Toolbar & Technical Details */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDetailsIds((prev) => ({
                            ...prev,
                            [inc.id]: !(prev[inc.id] ?? true),
                          }))
                        }
                        className="h-8 px-3 rounded-lg athar-btn-hardware text-[11px] font-medium text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#C9A86A]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#C9A86A]" />
                        )}
                        <span>{isExpanded ? "إخفاء التفاصيل" : "عرض التفاصيل"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyDetails(inc.id, inc.technicalDetails)}
                        className="h-8 px-3 rounded-lg athar-btn-hardware text-[11px] font-medium text-[#C9A86A] hover:text-[#F3F0E8] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {isCopied ? (
                          <Check className="w-3.5 h-3.5 text-[#C9A86A]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{isCopied ? "تم النسخ" : "نسخ التفاصيل"}</span>
                      </button>
                    </div>

                    {inc.actionUrl ? (
                      <a
                        href={inc.actionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-3.5 rounded-lg athar-btn-danger-outline text-[11px] font-bold inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>فتح في GitHub Actions</span>
                      </a>
                    ) : null}
                  </div>

                  {isExpanded && inc.technicalDetails ? (
                    <pre className="athar-recessed-well athar-mono athar-scrollbar p-3 text-[11px] text-[#8E939C] overflow-x-auto whitespace-pre-wrap break-words leading-relaxed">
                      {inc.technicalDetails}
                    </pre>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        {showHiddenHistory && hiddenServerIncidents.length > 0 ? (
          <div className="pt-3 border-t border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="athar-mono text-[11px] text-[#8E939C]">
                ARCHIVED / DISMISSED HISTORICAL INCIDENTS ({hiddenServerIncidents.length})
              </span>
              <button
                type="button"
                onClick={handleRestoreHidden}
                className="h-8 px-3 rounded-lg athar-btn-hardware text-[11px] font-semibold text-[#C9A86A] hover:text-[#F3F0E8] cursor-pointer"
              >
                استعادة السجل المخفي
              </button>
            </div>
            <div className="space-y-2 opacity-80">
              {hiddenServerIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className="athar-recessed-well p-3.5 flex flex-wrap items-center justify-between gap-2.5"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="athar-mono text-[#C9A86A]">{inc.source}</span>
                      <span className="athar-mono text-[#8E939C]">
                        {formatDiagTimestamp(inc.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-[#F3F0E8]">{inc.messageAr}</p>
                  </div>
                  {inc.actionUrl ? (
                    <a
                      href={inc.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-7 px-2.5 rounded-lg athar-btn-hardware text-[11px] text-[#8E939C] hover:text-[#F3F0E8] inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>فتح التشغيل</span>
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Section 1: Critic Council & Approval Mode Hardware Controls */}
      <section className="athar-hardware-card athar-hardware-card-gold p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#C9A86A]" />
            <h2 className="text-base font-bold text-[#F3F0E8]">
              لوحة مفاتيح مجلس النقّاد وبوابة الموافقة
            </h2>
          </div>
          {savingFlags ? (
            <span className="text-xs text-[#C9A86A] inline-flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>جاري المزامنة...</span>
            </span>
          ) : null}
        </div>

        {/* 3 Critic Hardware Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {(
            [
              {
                key: "ENABLE_SCRIPT_CRITIC",
                code: "TIER 01",
                title: "الناقد الإخراجي واللغوي",
                desc: "فحص السرد والخطاف والتشكيل قبل الرندر.",
              },
              {
                key: "ENABLE_CODE_GUARD",
                code: "TIER 02 • $0",
                title: "الحارس الهندسي الحتمي",
                desc: "تحقق حتمي من الكلمات والأصول والأبعاد.",
              },
              {
                key: "ENABLE_VISUAL_CRITIC",
                code: "TIER 03 • 3×3",
                title: "الناقد البصري Contact Sheet",
                desc: "فحص شبكة 3×3 للتباين وسلامة الإطار.",
              },
            ] as const
          ).map((item) => {
            const enabled = flags[item.key];
            return (
              <div
                key={item.key}
                className="athar-recessed-well p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="athar-mono text-[10px] font-semibold text-[#C9A86A]">
                      {item.code}
                    </span>
                    <MicroLedDot status={enabled ? "active" : "idle"} size="xs" />
                  </div>
                  <div className="text-sm font-bold text-[#F3F0E8]">{item.title}</div>
                  <p className="text-[11px] text-[#8E939C] leading-snug">{item.desc}</p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                  <span className="athar-mono text-[10.5px] text-[#8E939C] truncate">
                    {item.key}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.title}
                    onClick={() => toggleFlag(item.key)}
                    className={`relative w-11 h-6 rounded-full border transition-colors cursor-pointer shrink-0 ${
                      enabled
                        ? "bg-[#C9A86A]/25 border-[#C9A86A]"
                        : "bg-[#121417] border-white/[0.14]"
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full transition-transform ${
                        enabled
                          ? "-translate-x-6 bg-[#C9A86A] shadow-[0_0_8px_rgba(201,168,106,0.9)]"
                          : "-translate-x-1 bg-[#8E939C]"
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Approval Mode Segmented Control */}
        <div className="athar-recessed-well p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-[#F3F0E8]">
              نظام الموافقة التحريرية (APPROVAL_MODE)
            </span>
            <span className="athar-mono text-[11px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#C9A86A]">
              {flags.APPROVAL_MODE.toUpperCase()}
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="وضع الموافقة التحريرية"
            className="inline-flex p-1 rounded-xl bg-[#0A0B0D] border border-white/[0.08] gap-1 shrink-0 self-start sm:self-center"
          >
            <button
              type="button"
              role="radio"
              aria-checked={flags.APPROVAL_MODE === "manual"}
              onClick={() => setApprovalMode("manual")}
              className={`h-9 px-4 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                flags.APPROVAL_MODE === "manual"
                  ? "bg-[#C9A86A] text-[#0A0B0D]"
                  : "text-[#8E939C] hover:text-[#F3F0E8]"
              }`}
            >
              انتظار موافقتي
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={flags.APPROVAL_MODE === "auto"}
              onClick={() => setApprovalMode("auto")}
              className={`h-9 px-4 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                flags.APPROVAL_MODE === "auto"
                  ? "bg-[#E04F33] text-white"
                  : "text-[#8E939C] hover:text-[#F3F0E8]"
              }`}
            >
              التشغيل التلقائي
            </button>
          </div>
        </div>

        {flagsNotice ? (
          <p className="text-xs text-[#C9A86A]">{flagsNotice}</p>
        ) : null}
        {flagsError ? (
          <p className="text-xs text-[#E04F33]">{flagsError}</p>
        ) : null}
      </section>

      {/* Section 2: Editorial Blacklist Manager */}
      <section className="athar-hardware-card p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#E04F33]" />
            <h2 className="text-base font-bold text-[#F3F0E8]">
              القائمة السوداء للكليشيهات (Editorial Blacklist)
            </h2>
          </div>

          <button
            type="button"
            disabled={loadingBlacklist}
            onClick={() => void loadBlacklist()}
            className="h-8 px-3 rounded-lg athar-btn-hardware text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C9A86A] ${loadingBlacklist ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>
        </div>

        {/* Add New Term Form */}
        <form
          onSubmit={(e) => void handleAddTerm(e)}
          className="grid grid-cols-1 md:grid-cols-12 gap-3"
        >
          <input
            type="text"
            required
            value={newTerm}
            onChange={(e) => setNewTerm(e.target.value)}
            placeholder="أضف كليشيه أو مؤلفاً أو كتاباً محظوراً..."
            className="md:col-span-5 h-11 px-3.5 rounded-xl bg-[#0B0C0F] border border-white/[0.1] focus:border-[#C9A86A] text-sm text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            className="md:col-span-3 h-11 px-3 rounded-xl bg-[#0B0C0F] border border-white/[0.1] focus:border-[#C9A86A] text-xs sm:text-sm text-[#F3F0E8] outline-none"
          >
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder="ملاحظة (اختياري)"
            className="md:col-span-2 h-11 px-3 rounded-xl bg-[#0B0C0F] border border-white/[0.1] focus:border-[#C9A86A] text-xs text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
          />
          <button
            type="submit"
            disabled={addingTerm}
            className="md:col-span-2 h-11 px-4 rounded-xl athar-btn-gold text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {addingTerm ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            <span>إضافة حظر</span>
          </button>
        </form>

        {blacklistError ? (
          <div className="p-3 rounded-xl bg-[#C83E37]/15 border border-[#E04F33]/40 text-xs text-[#FFE4DF]">
            {blacklistError}
          </div>
        ) : null}

        {loadingBlacklist && blacklist.length === 0 ? (
          <div className="space-y-2">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="athar-skeleton h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : blacklist.length === 0 ? (
          <div className="athar-recessed-well p-6 text-center text-xs text-[#8E939C]">
            لا توجد مصطلحات محظورة نشطة حالياً.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {blacklist.map((item) => (
              <div
                key={item.id}
                className="athar-recessed-well p-3.5 flex items-start justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#F3F0E8] break-words">
                    {item.term}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] px-2 py-0.5 rounded bg-[#E04F33]/12 border border-[#E04F33]/35 text-[#F4B9AE]">
                      {CATEGORY_LABELS[item.category] || item.category}
                    </span>
                    {item.notes ? (
                      <span className="text-[10px] text-[#8E939C] truncate max-w-[160px]">
                        {item.notes}
                      </span>
                    ) : null}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={deletingId === item.id}
                  onClick={() => void handleDeleteTerm(item.id)}
                  title="حذف من القائمة السوداء"
                  aria-label={`حذف ${item.term}`}
                  className="w-8 h-8 rounded-lg athar-btn-hardware inline-flex items-center justify-center text-[#8E939C] hover:text-[#E04F33] shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {deletingId === item.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 3: Secondary Production Tracks (Track B 16:9 English Studio) */}
      <section className="athar-hardware-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-xl athar-recessed-well border border-[#C9A86A]/30 inline-flex items-center justify-center shrink-0">
            <Film className="w-4 h-4 text-[#C9A86A]" />
          </span>
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold text-[#F3F0E8]">
              مسارات الإنتاج الإضافية
            </h2>
            <p className="text-xs text-[#8E939C]">
              Track B • استوديو الوثائقيات الإنجليزية 16:9
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (onSwitchToTrackB) {
              onSwitchToTrackB();
            } else if (typeof window !== "undefined") {
              window.location.hash = "#track-b";
            }
          }}
          className="h-10 px-4 rounded-xl athar-btn-hardware text-xs font-semibold text-[#F3F0E8] hover:text-[#C9A86A] inline-flex items-center gap-2 cursor-pointer shrink-0 self-start sm:self-center"
        >
          <Film className="w-3.5 h-3.5 text-[#C9A86A]" />
          <span>Track B • الإنجليزية 16:9</span>
          <ArrowUpLeft className="w-3.5 h-3.5 text-[#8E939C]" />
        </button>
      </section>

      {/* Section 4: Collapsible Legacy Studio & GitHub Connection Settings */}
      <section className="athar-hardware-card overflow-hidden">
        <button
          type="button"
          onClick={() => setStudioPanelOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-sm font-bold text-[#F3F0E8] hover:bg-white/[0.02] cursor-pointer"
        >
          <span>إعدادات القناة (@Handle)، محرك الصوت، وربط GitHub PAT</span>
          {studioPanelOpen ? (
            <ChevronUp className="w-4 h-4 text-[#C9A86A]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#8E939C]" />
          )}
        </button>

        {studioPanelOpen ? (
          <div className="p-5 pt-2 border-t border-white/[0.07]">
            <SettingsView
              githubSettings={githubSettings}
              studioSettings={studioSettings}
              userEmail={userEmail}
              onSaveGitHub={onSaveGitHub}
              onSaveStudio={onSaveStudio}
              onSignOut={onSignOut}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
};
