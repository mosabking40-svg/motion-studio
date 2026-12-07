import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  PlusCircle,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import {
  TRACK_B_MIN_PASSPHRASE_LENGTH,
  type TrackBErrorSummary,
  type TrackBVaultKey,
  type TrackBVaultProvider,
  deleteTrackBVaultKey,
  formatLockoutDurationAr,
  formatTrackBErrorAr,
  isValidVaultKeyName,
  listTrackBVaultKeys,
  toggleTrackBVaultKey,
  upsertTrackBVaultKey,
} from "./api";

interface TrackBPassphrasePanelProps {
  unlocked: boolean;
  adminPinReady: boolean;
  unlockBusy: boolean;
  authError: TrackBErrorSummary | null;
  lockoutRemainingSec: number;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onLockSession: () => void;
  compact?: boolean;
}

export const TrackBPassphrasePanel: React.FC<TrackBPassphrasePanelProps> = ({
  unlocked,
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  compact = false,
}) => {
  const [pinDraft, setPinDraft] = useState("");
  const [showPin, setShowPin] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinDraft || unlockBusy || lockoutRemainingSec > 0) return;
    const ok = await onUnlock(pinDraft);
    if (ok) {
      setPinDraft("");
      setShowPin(false);
    }
  };

  if (unlocked) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-500/[0.06] border border-emerald-500/20 px-4 py-3">
        <div className="flex items-center gap-2.5 text-xs text-emerald-300/90">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/80 shrink-0" />
          <span className="font-medium">تم حفظ الدخول على هذا الجهاز</span>
        </div>
        <button
          type="button"
          onClick={onLockSession}
          className="h-8 px-3 rounded-lg bg-[#09090B] border border-white/[0.08] hover:border-white/20 text-xs font-medium text-[#F4F4F5] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Lock className="w-3.5 h-3.5 text-[#8A8A93]" />
          <span>قفل الجلسة</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl bg-[#111114] border ${
        authError?.isLockout || authError?.isConfigError
          ? "border-red-500/30"
          : "border-white/[0.06]"
      } ${compact ? "p-4" : "p-5"} space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#8A8A93]" />
          <h3 className="text-sm font-semibold text-[#F4F4F5]">
            فتح الجلسة برمز الحماية
          </h3>
        </div>
        <span className="text-[11px] text-[#8A8A93]">
          يُحفظ تلقائياً على هذا الجهاز
        </span>
      </div>

      {!adminPinReady ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-start gap-2 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-red-300/90 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">رمز الحماية الإداري غير مهيأ على الخادم</p>
            <p className="text-red-200/75 mt-0.5">
              يجب ضبط متغير البيئة المطلوب بطول {TRACK_B_MIN_PASSPHRASE_LENGTH} حرفاً على الأقل لتفعيل التشغيل والإعدادات.
            </p>
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <input
            type={showPin ? "text" : "password"}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            value={pinDraft}
            onChange={(e) => setPinDraft(e.target.value)}
            disabled={unlockBusy || lockoutRemainingSec > 0}
            placeholder="أدخل رمز الحماية..."
            className="w-full h-10 pl-10 pr-3.5 rounded-lg bg-[#09090B] border border-white/[0.08] focus:border-white/25 text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/50 font-mono outline-none disabled:opacity-50 transition-colors"
          />
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            aria-label={showPin ? "إخفاء الرمز" : "إظهار الرمز"}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8A8A93] hover:text-[#F4F4F5] cursor-pointer transition-colors"
          >
            {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <button
          type="submit"
          disabled={
            unlockBusy ||
            lockoutRemainingSec > 0 ||
            pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH
          }
          className="h-10 px-4 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors"
        >
          {unlockBusy ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>جاري التحقق...</span>
            </>
          ) : (
            <>
              <Unlock className="w-3.5 h-3.5" />
              <span>فتح الجلسة</span>
            </>
          )}
        </button>
      </form>

      {pinDraft.length > 0 && pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH ? (
        <p className="text-[11px] text-[#8A8A93]">
          الحد الأدنى للرمز هو {TRACK_B_MIN_PASSPHRASE_LENGTH} حرفاً (الحالي:{" "}
          {pinDraft.trim().length}).
        </p>
      ) : null}

      {lockoutRemainingSec > 0 ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-300/90 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">تم قفل الجلسة مؤقتاً</p>
            <p className="mt-0.5 text-red-200/80">
              المتبقي لإعادة المحاولة:{" "}
              <span className="font-semibold text-[#F4F4F5]">
                {formatLockoutDurationAr(lockoutRemainingSec)}
              </span>
            </p>
          </div>
        </div>
      ) : authError ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-300/90 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">{authError.title}</p>
            <p className="mt-0.5 text-red-200/80">{authError.detail}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
};

interface TrackBVaultPanelProps {
  passphrase: string;
  unlocked: boolean;
  adminPinReady: boolean;
  vaultConfigured: boolean;
  unlockBusy: boolean;
  authError: TrackBErrorSummary | null;
  lockoutRemainingSec: number;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onLockSession: () => void;
  onAuthError: (err: unknown) => void;
  onVaultChanged: () => void;
  onRequestUnlock?: () => void;
}

export const TrackBVaultPanel: React.FC<TrackBVaultPanelProps> = ({
  passphrase,
  unlocked,
  adminPinReady,
  vaultConfigured,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
  onVaultChanged,
  onRequestUnlock,
}) => {
  const [keys, setKeys] = useState<TrackBVaultKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [provider, setProvider] = useState<TrackBVaultProvider>("gemini");
  const [keyName, setKeyName] = useState("gemini_backup_2");
  const [secretValue, setSecretValue] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [priority, setPriority] = useState<number>(20);
  const [isActive, setIsActive] = useState(true);

  const loadKeys = useCallback(async () => {
    if (!unlocked || !passphrase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const rows = await listTrackBVaultKeys(passphrase);
      setKeys(rows);
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر جلب مفاتيح الخزنة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setLoading(false);
    }
  }, [unlocked, passphrase, onAuthError]);

  useEffect(() => {
    if (unlocked) {
      void loadKeys();
    } else {
      setKeys([]);
      setSecretValue("");
      setConfirmDeleteId(null);
    }
  }, [unlocked, loadKeys]);

  const applyPreset = (targetProvider: TrackBVaultProvider, presetName: string, prio: number) => {
    setProvider(targetProvider);
    setKeyName(presetName);
    setPriority(prio);
  };

  const trimmedKeyName = keyName.trim();
  const trimmedSecret = secretValue.trim();
  const keyNameValid = isValidVaultKeyName(trimmedKeyName);
  const secretValid =
    trimmedSecret.length >= 10 &&
    trimmedSecret.length <= 512 &&
    !/[\r\n]/.test(trimmedSecret);
  const priorityValid = Number.isInteger(priority) && priority >= 1 && priority <= 100;

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlocked || !keyNameValid || !secretValid || !priorityValid) return;

    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const saved = await upsertTrackBVaultKey(passphrase, {
        provider,
        key_name: trimmedKeyName,
        secret_value: trimmedSecret,
        priority,
        is_active: isActive,
      });
      setSecretValue("");
      setShowSecret(false);
      setKeys((prev) => {
        const filtered = prev.filter((k) => k.key_name !== saved.key_name);
        return [...filtered, saved].sort(
          (a, b) => a.priority - b.priority || a.key_name.localeCompare(b.key_name),
        );
      });
      setNotice(`تم حفظ المفتاح «${saved.key_name}» (${saved.masked_preview})`);
      onVaultChanged();
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حفظ المفتاح البديل.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleKey = async (item: TrackBVaultKey) => {
    if (!item.id || !unlocked) return;
    setBusyKeyId(item.id);
    setNotice(null);
    setErrorMsg(null);
    try {
      const updated = await toggleTrackBVaultKey(passphrase, item.id, !item.is_active);
      setKeys((prev) => prev.map((k) => (k.id === updated.id ? updated : k)));
      setNotice(
        updated.is_active
          ? `تم تفعيل المفتاح «${updated.key_name}»`
          : `تم إيقاف المفتاح «${updated.key_name}» مؤقتاً`,
      );
      onVaultChanged();
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر تغيير حالة المفتاح.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (id: string) => {
    if (!unlocked) return;
    setBusyKeyId(id);
    setNotice(null);
    setErrorMsg(null);
    try {
      await deleteTrackBVaultKey(passphrase, id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
      setConfirmDeleteId(null);
      setNotice("تم حذف المفتاح من الخزنة نهائياً");
      onVaultChanged();
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حذف المفتاح.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setBusyKeyId(null);
    }
  };

  if (!unlocked) {
    if (onRequestUnlock) {
      return (
        <div className="rounded-xl bg-[#09090B]/70 border border-white/[0.06] p-6 text-center space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-center gap-2">
              <KeyRound className="w-4 h-4 text-[#8A8A93]" />
              <h3 className="text-sm font-semibold text-[#F4F4F5]">خزنة المفاتيح الاحتياطية</h3>
            </div>
            <p className="text-xs text-[#8A8A93] leading-relaxed">
              {vaultConfigured
                ? "توجد مفاتيح احتياطية مفعّلة. افتح الجلسة برمز الحماية لإدارتها."
                : "افتح الجلسة برمز الحماية لإضافة أو إدارة المفاتيح الاحتياطية."}
            </p>
          </div>

          <button
            type="button"
            onClick={onRequestUnlock}
            className="h-9 px-4 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>فتح الجلسة</span>
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-[#111114] border border-white/[0.06] p-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-[#F4F4F5]">
              خزنة المفاتيح الاحتياطية
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                vaultConfigured
                  ? "bg-emerald-500/[0.08] border-emerald-500/20 text-emerald-300/90"
                  : "bg-white/[0.04] border-white/[0.06] text-[#8A8A93]"
              }`}
            >
              {vaultConfigured ? "توجد مفاتيح نشطة" : "لا توجد مفاتيح نشطة"}
            </span>
          </div>
          <p className="text-xs text-[#8A8A93] leading-relaxed">
            أدخل رمز الحماية لإدارة مفاتيح التحويل التلقائي الاحتياطية. لا يُعاد إرسال القيمة السرية للمتصفح بعد الحفظ.
          </p>
        </div>

        <TrackBPassphrasePanel
          unlocked={unlocked}
          adminPinReady={adminPinReady}
          unlockBusy={unlockBusy}
          authError={authError}
          lockoutRemainingSec={lockoutRemainingSec}
          onUnlock={onUnlock}
          onLockSession={onLockSession}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {notice ? (
        <div className="p-3 rounded-lg bg-emerald-500/[0.08] border border-emerald-500/20 text-xs text-emerald-200/90 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400/90 shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer transition-colors"
          >
            إخفاء
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[#8A8A93] hover:text-[#F4F4F5] font-medium cursor-pointer transition-colors"
          >
            إخفاء
          </button>
        </div>
      ) : null}

      {/* Add / Update Backup Key Form */}
      <form onSubmit={(e) => void handleSaveKey(e)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-[#8A8A93]" />
              <span>إضافة أو تحديث مفتاح احتياطي</span>
            </h3>
            <p className="text-[11px] text-[#8A8A93]">
              عند تطابق الاسم مع مفتاح سابق يتم تحديثه تلقائياً.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-[#09090B] p-1 rounded-lg border border-white/[0.06]">
            <button
              type="button"
              onClick={() => applyPreset("gemini", "gemini_backup_2", 20)}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                provider === "gemini" && keyName === "gemini_backup_2"
                  ? "bg-[#18181B] text-[#F4F4F5]"
                  : "text-[#8A8A93] hover:text-[#F4F4F5]"
              }`}
            >
              Gemini
            </button>
            <button
              type="button"
              onClick={() => applyPreset("groq", "groq_primary", 30)}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                provider === "groq"
                  ? "bg-[#18181B] text-[#F4F4F5]"
                  : "text-[#8A8A93] hover:text-[#F4F4F5]"
              }`}
            >
              Groq
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F4F4F5]">المزوّد</label>
            <select
              dir="ltr"
              value={provider}
              onChange={(e) => {
                const nextProv = e.target.value as TrackBVaultProvider;
                setProvider(nextProv);
                setPriority(nextProv === "gemini" ? 20 : 30);
                if (nextProv === "groq" && keyName === "gemini_backup_2") {
                  setKeyName("groq_primary");
                } else if (nextProv === "gemini" && keyName === "groq_primary") {
                  setKeyName("gemini_backup_2");
                }
              }}
              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] outline-none transition-colors"
            >
              <option value="gemini">Gemini</option>
              <option value="groq">Groq</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F4F4F5]">اسم المفتاح</label>
            <input
              type="text"
              dir="ltr"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value.toLowerCase())}
              placeholder="gemini_backup_2"
              className={`w-full h-10 px-3 rounded-lg bg-[#09090B] border text-xs font-mono text-[#F4F4F5] outline-none transition-colors ${
                keyName && !keyNameValid
                  ? "border-red-500/40"
                  : "border-white/[0.06] focus:border-white/20"
              }`}
            />
            {!keyNameValid ? (
              <p className="text-[11px] text-red-300/90">
                أحرف إنجليزية صغيرة وأرقام وشرطة (3–40 حرفاً).
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F4F4F5]">الأولوية</label>
            <input
              type="number"
              dir="ltr"
              min={1}
              max={100}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs font-mono text-[#F4F4F5] outline-none transition-colors"
            />
            <p className="text-[11px] text-[#8A8A93]">الأصغر رقماً يُستخدم أولاً.</p>
          </div>

          <div className="flex items-center sm:pt-5">
            <label className="flex items-center gap-2 text-xs font-medium text-[#F4F4F5] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 accent-[#F4F4F5] rounded cursor-pointer"
              />
              <span>تفعيل المفتاح مباشرة</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#F4F4F5]">القيمة السرية للمفتاح</label>
          <div className="relative">
            <input
              type={showSecret ? "text" : "password"}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder={provider === "gemini" ? "AIzaSy..." : "gsk_..."}
              className="w-full h-10 pl-10 pr-3.5 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs font-mono text-[#F4F4F5] placeholder:text-[#8A8A93]/50 outline-none transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              aria-label={showSecret ? "إخفاء المفتاح" : "إظهار المفتاح"}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8A8A93] hover:text-[#F4F4F5] cursor-pointer transition-colors"
            >
              {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {secretValue.length > 0 && !secretValid ? (
            <p className="text-[11px] text-red-300/90">
              يجب أن يكون المفتاح سطراً واحداً بطول 10 إلى 512 حرفاً.
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={saving || !keyNameValid || !secretValid || !priorityValid}
          className="w-full h-10 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          {saving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>جاري الحفظ...</span>
            </>
          ) : (
            <>
              <ShieldCheck className="w-4 h-4" />
              <span>حفظ في الخزنة</span>
            </>
          )}
        </button>
      </form>

      {/* Vault Key List (Masked Previews Only) */}
      <div className="pt-5 border-t border-white/[0.06] space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#F4F4F5]">
              المفاتيح المخزنة ({keys.length})
            </h3>
            <p className="text-[11px] text-[#8A8A93]">
              تُعرض معاينات مقنّعة فقط حفاظاً على السرية.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadKeys()}
            title="تحديث المفاتيح"
            aria-label="تحديث المفاتيح"
            className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] flex items-center justify-center cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[#F4F4F5]" : ""}`} />
          </button>
        </div>

        {loading && keys.length === 0 ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#8A8A93]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>جاري تحميل المفاتيح...</span>
          </div>
        ) : keys.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#8A8A93] border border-dashed border-white/[0.06] rounded-lg">
            لا توجد مفاتيح احتياطية مضافة بعد.
          </div>
        ) : (
          <div className="space-y-2">
            {keys.map((item) => {
              const rowBusy = Boolean(item.id && busyKeyId === item.id);
              const confirmingDelete = Boolean(item.id && confirmDeleteId === item.id);
              return (
                <div
                  key={item.id || item.key_name}
                  className="rounded-lg bg-[#09090B]/70 border border-white/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded bg-white/[0.05] text-[10px] font-medium uppercase text-[#8A8A93]"
                      >
                        {item.provider}
                      </span>
                      <span dir="ltr" className="font-mono text-xs font-semibold text-[#F4F4F5]">
                        {item.key_name}
                      </span>
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded bg-white/[0.03] font-mono text-[11px] text-[#8A8A93]"
                      >
                        {item.masked_preview}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                          item.is_active
                            ? "bg-emerald-500/[0.08] border-emerald-500/20 text-emerald-300/90"
                            : "bg-white/[0.03] border-white/[0.06] text-[#8A8A93]"
                        }`}
                      >
                        {item.is_active ? "نشط" : "متوقف"}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8A8A93]">
                      الأولوية: <span className="text-[#F4F4F5] font-mono">{item.priority}</span>
                      {item.updated_at ? (
                        <>
                          {" • "}آخر تحديث:{" "}
                          <span dir="ltr" className="font-mono">
                            {new Date(item.updated_at).toLocaleString("en-GB")}
                          </span>
                        </>
                      ) : null}
                    </p>
                  </div>

                  {item.id ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={rowBusy}
                        onClick={() => void handleToggleKey(item)}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] text-[11px] font-medium text-[#F4F4F5] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
                      >
                        {rowBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Power
                            className={`w-3 h-3 ${
                              item.is_active ? "text-emerald-400/90" : "text-[#8A8A93]"
                            }`}
                          />
                        )}
                        <span>{item.is_active ? "إيقاف" : "تفعيل"}</span>
                      </button>

                      {confirmingDelete ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleDeleteKey(item.id!)}
                            className="h-8 px-2.5 rounded-lg bg-red-500/90 hover:bg-red-500 text-[11px] font-semibold text-white cursor-pointer transition-colors"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-8 px-2 rounded-lg text-[11px] text-[#8A8A93] hover:text-[#F4F4F5] cursor-pointer transition-colors"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => setConfirmDeleteId(item.id!)}
                          aria-label="حذف المفتاح"
                          className="h-8 w-8 rounded-lg text-[#8A8A93] hover:text-red-300 hover:bg-red-500/[0.08] flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
