import React, { useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, LogOut, ShieldCheck, X } from "lucide-react";
import { saveGitHubSettings, testGitHubConnection } from "../lib/github";
import type { GitHubSettings } from "../types";

interface SettingsDrawerProps {
  open: boolean;
  settings: GitHubSettings;
  userEmail?: string;
  onClose: () => void;
  onSave: (next: GitHubSettings) => void;
  onSignOut: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  settings,
  userEmail,
  onClose,
  onSave,
  onSignOut,
}) => {
  const [draft, setDraft] = useState<GitHubSettings>(settings);
  const [showPat, setShowPat] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveGitHubSettings(draft);
    onSave({
      owner: draft.owner.trim() || "mosabking40-svg",
      repo: draft.repo.trim() || "motion-studio",
      branch: draft.branch.trim() || "main",
      pat: draft.pat.trim(),
    });
    setStatusMsg({ ok: true, text: "تم حفظ إعدادات GitHub محلياً على جهازك بنجاح." });
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      await testGitHubConnection(draft);
      setStatusMsg({ ok: true, text: "الاتصال بـ GitHub Actions سليم وجاهز للتشغيل ✓" });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : "فشل اختبار الاتصال",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs">
      <div
        className="w-full max-w-md bg-[#141311] border-r border-[#C99A2E]/35 h-full overflow-y-auto p-5 sm:p-6 flex flex-col justify-between gap-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-[#C99A2E]/20 pb-4">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-5 h-5 text-[#C99A2E]" />
              <h2 className="text-lg font-bold text-[#F3EFE6]">إعدادات GitHub السحابية</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl bg-[#0A0A0A] border border-white/10 flex items-center justify-center text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/25 text-xs leading-relaxed text-[#F3EFE6]/85 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[#C99A2E] font-bold">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>تخزين آمن داخل جهازك فقط (localStorage)</span>
            </div>
            <p>
              يُحفظ رمز <span dir="ltr">GITHUB_PAT</span> على هاتفك/آيبادك فقط لتشغيل محرك الرندر
              السحابي مباشرةً، ولا يُرسل لأي طرف ثالث. أنشئ Fine-grained PAT بصلاحية{" "}
              <span dir="ltr" className="text-[#C99A2E]">
                Actions: Read &amp; Write
              </span>
              .
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-[#F3EFE6]/90">
                مالك المستودع (GitHub Owner)
              </label>
              <input
                type="text"
                dir="ltr"
                value={draft.owner}
                onChange={(e) => setDraft({ ...draft, owner: e.target.value })}
                placeholder="mosabking40-svg"
                className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-left focus:outline-none focus:border-[#C99A2E]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-[#F3EFE6]/90">
                  المستودع (Repo)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={draft.repo}
                  onChange={(e) => setDraft({ ...draft, repo: e.target.value })}
                  placeholder="motion-studio"
                  className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-left focus:outline-none focus:border-[#C99A2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-[#F3EFE6]/90">
                  الفرع (Branch)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={draft.branch}
                  onChange={(e) => setDraft({ ...draft, branch: e.target.value })}
                  placeholder="main"
                  className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-left focus:outline-none focus:border-[#C99A2E]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-[#F3EFE6]/90">
                رمز GitHub الشخصي (GITHUB_PAT)
              </label>
              <div className="relative">
                <input
                  type={showPat ? "text" : "password"}
                  dir="ltr"
                  value={draft.pat}
                  onChange={(e) => setDraft({ ...draft, pat: e.target.value })}
                  placeholder="github_pat_..."
                  className="w-full h-11 pl-11 pr-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-left font-mono text-xs focus:outline-none focus:border-[#C99A2E]"
                />
                <button
                  type="button"
                  onClick={() => setShowPat((v) => !v)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#A3A3A3] hover:text-[#F3EFE6] p-1 cursor-pointer"
                  aria-label="إظهار أو إخفاء الرمز"
                >
                  {showPat ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {statusMsg ? (
              <div
                className={`p-3 rounded-xl text-sm flex items-start gap-2 ${
                  statusMsg.ok
                    ? "bg-emerald-950/60 border border-emerald-500/40 text-emerald-200"
                    : "bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-[#F3EFE6]"
                }`}
              >
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{statusMsg.text}</span>
              </div>
            ) : null}

            <div className="flex gap-2.5 pt-1">
              <button
                type="submit"
                className="flex-1 h-11 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-bold text-sm cursor-pointer"
              >
                حفظ الإعدادات
              </button>
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="px-4 h-11 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/45 text-[#C99A2E] hover:bg-[#C99A2E]/10 font-semibold text-sm disabled:opacity-50 cursor-pointer"
              >
                {testing ? "جاري الفحص..." : "اختبار الاتصال"}
              </button>
            </div>
          </form>
        </div>

        <div className="border-t border-white/10 pt-4 space-y-3">
          {userEmail ? (
            <div className="text-xs text-[#A3A3A3] flex items-center justify-between">
              <span>الحساب النشط:</span>
              <span dir="ltr" className="text-[#F3EFE6]/80">
                {userEmail}
              </span>
            </div>
          ) : null}
          <button
            type="button"
            onClick={onSignOut}
            className="w-full h-11 rounded-xl bg-[#B91C1C]/15 hover:bg-[#B91C1C]/25 border border-[#B91C1C]/50 text-[#F3EFE6] font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    </div>
  );
};
