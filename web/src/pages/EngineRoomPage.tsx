import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Trash2,
} from "lucide-react";
import { MicroLedDot, type MicroLedStatus } from "../components/icons/DotMatrixIcons";
import { SettingsView } from "../components/SettingsView";
import {
  addEditorialBlacklistTerm,
  deleteEditorialBlacklistTerm,
  fetchEditorialBlacklist,
  fetchEditorialHealth,
} from "../lib/editorialApi";
import type { GitHubSettings, StudioSettings } from "../types";
import type {
  EditorialBlacklistItem,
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
}) => {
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
    void loadBlacklist();
    void checkHealth();
  }, [loadBlacklist, checkHealth]);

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

  return (
    <div className="space-y-6">
      {/* Header + Compact Live Infrastructure Health Indicator */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold text-[#F3F0E8]">
            غرفة المحرك والتحكم
          </h1>
          <p className="text-xs sm:text-sm text-[#8E939C]">
            إدارة القائمة السوداء للكليشيهات، مفاتيح مجلس النقّاد الثلاثي، ونبض البنية التحتية.
          </p>
        </div>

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
                desc: "يفحص القصة، الخطاف، التشكيل، وتكرار القوالب قبل التصدير.",
              },
              {
                key: "ENABLE_CODE_GUARD",
                code: "TIER 02 • $0",
                title: "الحارس الهندسي الحتمي",
                desc: "تحقق برمجي حتمي ($0) من تساوي الكلمات والأصول والأبعاد.",
              },
              {
                key: "ENABLE_VISUAL_CRITIC",
                code: "TIER 03 • 3×3",
                title: "الناقد البصري Contact Sheet",
                desc: "يفحص شبكة إطارات 3×3 للتأكد من التباين وخلو المشاهد من التداخل.",
              },
            ] as const
          ).map((item) => {
            const enabled = flags[item.key];
            return (
              <div
                key={item.key}
                className="athar-recessed-well p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="athar-mono text-[10px] text-[#C9A86A]">
                      {item.code}
                    </span>
                    <MicroLedDot status={enabled ? "active" : "idle"} size="xs" />
                  </div>
                  <div className="text-sm font-bold text-[#F3F0E8]">{item.title}</div>
                  <p className="text-xs text-[#8E939C] leading-relaxed">{item.desc}</p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                  <span className="athar-mono text-[11px] text-[#8E939C]">
                    {item.key}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.title}
                    onClick={() => toggleFlag(item.key)}
                    className={`relative w-12 h-6 rounded-full border transition-colors cursor-pointer ${
                      enabled
                        ? "bg-[#C9A86A]/25 border-[#C9A86A]"
                        : "bg-[#121417] border-white/[0.14]"
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full transition-transform ${
                        enabled
                          ? "-translate-x-7 bg-[#C9A86A] shadow-[0_0_8px_rgba(201,168,106,0.9)]"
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
        <div className="athar-recessed-well p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#F3F0E8]">
                نظام الموافقة التحريرية (APPROVAL_MODE)
              </span>
              <span className="athar-mono text-[11px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[#C9A86A]">
                {flags.APPROVAL_MODE.toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-[#8E939C]">
              تحكّم ما إذا كانت الأفكار تتوقف في غرفة القرار لاعتمادك أم تنطلق مباشرة للرندر.
            </p>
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
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#E04F33]" />
              <h2 className="text-base font-bold text-[#F3F0E8]">
                القائمة السوداء للكليشيهات (Editorial Blacklist)
              </h2>
            </div>
            <p className="text-xs text-[#8E939C]">
              أي مصطلح أو كتاب أو مؤلف هنا يُحظر فوراً في مرحلة صيد الأفكار ومحكمة الاختيار.
            </p>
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

      {/* Section 3: Collapsible Legacy Studio & GitHub Connection Settings */}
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
