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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-950/35 border border-emerald-500/40 px-4 py-3">
        <div className="flex items-center gap-2.5 text-sm text-emerald-200">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-bold">تم حفظ الدخول على هذا الجهاز</span>
          <span className="hidden sm:inline text-xs text-emerald-300/80">
            (لن تحتاج لإعادة إدخال الرمز عند تحديث الصفحة)
          </span>
        </div>
        <button
          type="button"
          onClick={onLockSession}
          className="h-9 px-3.5 rounded-xl bg-[#0A0A0A] border border-emerald-500/40 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5 cursor-pointer transition"
        >
          <Lock className="w-3.5 h-3.5 text-[#C99A2E]" />
          <span>قفل الجلسة</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl bg-[#141311] border ${
        authError?.isLockout || authError?.isConfigError
          ? "border-[#B91C1C]"
          : "border-[#C99A2E]/40"
      } ${compact ? "p-4" : "p-5 sm:p-6"} space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#C99A2E]" />
          <h3 className="text-sm font-bold text-[#F3EFE6]">
            فتح جلسة Track-B برمز الحماية الإداري
          </h3>
        </div>
        <span className="text-[11px] text-[#A3A3A3]">
          يُحفظ على هذا الجهاز تلقائياً بعد التحقق
        </span>
      </div>

      {!adminPinReady ? (
        <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C]/70 text-xs text-red-200 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">TRACK_B_ADMIN_PIN غير مهيأ على Cloudflare Pages</p>
            <p className="text-red-200/85 mt-0.5">
              يجب ضبط متغير البيئة{" "}
              <code dir="ltr" className="text-[#C99A2E]">
                TRACK_B_ADMIN_PIN
              </code>{" "}
              بطول {TRACK_B_MIN_PASSPHRASE_LENGTH} حرفاً على الأقل لتفعيل التشغيل والإعدادات.
            </p>
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <input
            type={showPin ? "text" : "password"}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            value={pinDraft}
            onChange={(e) => setPinDraft(e.target.value)}
            disabled={unlockBusy || lockoutRemainingSec > 0}
            placeholder="Enter TRACK_B_ADMIN_PIN (16+ chars)"
            className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] font-mono outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            aria-label={showPin ? "إخفاء الرمز" : "إظهار الرمز"}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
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
          className="h-11 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-sm font-extrabold flex items-center justify-center gap-2 shrink-0 cursor-pointer transition"
        >
          {unlockBusy ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>جاري التحقق...</span>
            </>
          ) : (
            <>
              <Unlock className="w-4 h-4" />
              <span>فتح الجلسة</span>
            </>
          )}
        </button>
      </form>

      {pinDraft.length > 0 && pinDraft.trim().length < TRACK_B_MIN_PASSPHRASE_LENGTH ? (
        <p className="text-xs text-[#A3A3A3]">
          الحد الأدنى للرمز هو {TRACK_B_MIN_PASSPHRASE_LENGTH} حرفاً (الحالي:{" "}
          {pinDraft.trim().length}).
        </p>
      ) : null}

      {lockoutRemainingSec > 0 ? (
        <div className="p-3 rounded-xl bg-[#B91C1C]/25 border border-[#B91C1C] text-xs text-red-100 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">تم قفل الجلسة مؤقتاً (HTTP 429)</p>
            <p className="mt-0.5">
              المتبقي لإعادة المحاولة:{" "}
              <span className="font-bold text-[#C99A2E]">
                {formatLockoutDurationAr(lockoutRemainingSec)}
              </span>
            </p>
          </div>
        </div>
      ) : authError ? (
        <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C]/75 text-xs text-red-100 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">{authError.title}</p>
            <p className="mt-0.5 text-red-100/90">{authError.detail}</p>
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
      setNotice(`تم حفظ المفتاح «${saved.key_name}» وتشفير عرضه (${saved.masked_preview}) ✓`);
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
          ? `تم تفعيل المفتاح «${updated.key_name}» ✓`
          : `تم إيقاف المفتاح «${updated.key_name}» مؤقتاً ✓`,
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
      setNotice("تم حذف المفتاح من الخزنة نهائياً ✓");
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
    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-[#141311] border border-white/10 p-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-[#F3EFE6]">
              خزنة المفاتيح البديلة (Gemini #2 / Groq)
            </h2>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                vaultConfigured
                  ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                  : "bg-[#0A0A0A] border-white/15 text-[#A3A3A3]"
              }`}
            >
              {vaultConfigured ? "توجد مفاتيح نشطة في الخزنة" : "لا توجد مفاتيح نشطة حالياً"}
            </span>
          </div>
          <p className="text-xs text-[#A3A3A3] leading-relaxed">
            أدخل رمز الحماية الإداري لفتح الخزنة وإضافة مفاتيح{" "}
            <code dir="ltr" className="text-[#C99A2E]">
              Gemini #2
            </code>{" "}
            أو{" "}
            <code dir="ltr" className="text-[#C99A2E]">
              Groq
            </code>{" "}
            البديلة. لا يُعاد إرسال القيمة السرية للمتصفح بعد الحفظ أبداً — يظهر معاينة مقنّعة فقط.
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
    <div className="space-y-5">
      <TrackBPassphrasePanel
        unlocked={unlocked}
        adminPinReady={adminPinReady}
        unlockBusy={unlockBusy}
        authError={authError}
        lockoutRemainingSec={lockoutRemainingSec}
        onUnlock={onUnlock}
        onLockSession={onLockSession}
        compact
      />

      {notice ? (
        <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-100 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#C99A2E] font-bold cursor-pointer"
          >
            إخفاء
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[#C99A2E] font-bold cursor-pointer"
          >
            إخفاء
          </button>
        </div>
      ) : null}

      {/* Add / Update Backup Key Form */}
      <form
        onSubmit={(e) => void handleSaveKey(e)}
        className="rounded-2xl bg-[#141311] border border-[#C99A2E]/35 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <h3 className="font-display text-lg font-bold text-[#F3EFE6] flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-[#C99A2E]" />
              <span>إضافة أو تحديث مفتاح بديل في الخزنة</span>
            </h3>
            <p className="text-xs text-[#A3A3A3] mt-0.5">
              إذا تطابق <code dir="ltr">key_name</code> مع مفتاح سابق يتم تحديثه تلقائياً.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => applyPreset("gemini", "gemini_backup_2", 20)}
              className={`h-8 px-3 rounded-lg border text-xs font-bold cursor-pointer transition ${
                provider === "gemini" && keyName === "gemini_backup_2"
                  ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                  : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/80 hover:border-[#C99A2E]/50"
              }`}
            >
              قالب Gemini #2
            </button>
            <button
              type="button"
              onClick={() => applyPreset("groq", "groq_primary", 30)}
              className={`h-8 px-3 rounded-lg border text-xs font-bold cursor-pointer transition ${
                provider === "groq"
                  ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                  : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/80 hover:border-[#C99A2E]/50"
              }`}
            >
              قالب Groq
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">المزوّد (Provider)</label>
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
              className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
            >
              <option value="gemini">gemini (Gemini #2 / Failover)</option>
              <option value="groq">groq (Llama / Mixtral Failover)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">
              اسم المفتاح (<span dir="ltr">key_name</span>)
            </label>
            <input
              type="text"
              dir="ltr"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value.toLowerCase())}
              placeholder="gemini_backup_2"
              className={`w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border text-sm font-mono text-[#F3EFE6] outline-none ${
                keyName && !keyNameValid
                  ? "border-[#B91C1C]"
                  : "border-white/15 focus:border-[#C99A2E]"
              }`}
            />
            {!keyNameValid ? (
              <p className="text-[11px] text-red-300">
                أحرف إنجليزية صغيرة وأرقام و <code dir="ltr">_ -</code> (3–40 حرفاً).
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">الأولوية (1–100)</label>
            <input
              type="number"
              dir="ltr"
              min={1}
              max={100}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              className="w-full h-11 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm font-mono text-[#F3EFE6] outline-none"
            />
            <p className="text-[11px] text-[#A3A3A3]">الأصغر رقماً يُستخدم أولاً عند التحويل.</p>
          </div>

          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2.5 text-xs font-bold text-[#F3EFE6] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 accent-[#C99A2E] rounded cursor-pointer"
              />
              <span>مفعّل فوراً في التحويل التلقائي</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-[#F3EFE6]">
            القيمة السرية للمفتاح (<span dir="ltr">API Secret Key</span>)
          </label>
          <div className="relative">
            <input
              type={showSecret ? "text" : "password"}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder={provider === "gemini" ? "AIzaSy..." : "gsk_..."}
              className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm font-mono text-[#F3EFE6] outline-none"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              aria-label={showSecret ? "إخفاء المفتاح" : "إظهار المفتاح"}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
            >
              {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {secretValue.length > 0 && !secretValid ? (
            <p className="text-[11px] text-red-300">
              يجب أن يكون المفتاح سطراً واحداً بطول 10 إلى 512 حرفاً.
            </p>
          ) : null}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !keyNameValid || !secretValid || !priorityValid}
            className="h-11 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-sm font-extrabold flex items-center gap-2 cursor-pointer transition"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري الحفظ...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>حفظ في الخزنة المشفرة</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Vault Key List (Masked Previews Only) */}
      <div className="rounded-2xl bg-[#141311] border border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#F3EFE6]">
              المفاتيح المخزنة ({keys.length})
            </h3>
            <p className="text-xs text-[#A3A3A3]">
              تُعرض معاينات مقنّعة فقط؛ القيمة الكاملة تبقى محصورة داخل الخادم و GitHub Actions.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadKeys()}
            className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[#C99A2E]" : ""}`} />
            <span>تحديث</span>
          </button>
        </div>

        {loading && keys.length === 0 ? (
          <div className="py-8 flex items-center justify-center gap-2 text-sm text-[#A3A3A3]">
            <Loader2 className="w-4 h-4 animate-spin text-[#C99A2E]" />
            <span>جاري تحميل مفاتيح الخزنة...</span>
          </div>
        ) : keys.length === 0 ? (
          <div className="py-8 text-center text-sm text-[#A3A3A3] border border-dashed border-white/10 rounded-xl">
            لا توجد مفاتيح بديلة مضافة بعد. يمكنك إضافة مفتاح Gemini #2 أو Groq من النموذج أعلاه.
          </div>
        ) : (
          <div className="space-y-2.5">
            {keys.map((item) => {
              const rowBusy = Boolean(item.id && busyKeyId === item.id);
              const confirmingDelete = Boolean(item.id && confirmDeleteId === item.id);
              return (
                <div
                  key={item.id || item.key_name}
                  className="rounded-xl bg-[#0A0A0A] border border-white/10 p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded-md bg-[#141311] border border-[#C99A2E]/40 text-[11px] font-bold uppercase text-[#C99A2E]"
                      >
                        {item.provider}
                      </span>
                      <span dir="ltr" className="font-mono text-sm font-bold text-[#F3EFE6]">
                        {item.key_name}
                      </span>
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded-md bg-white/5 font-mono text-xs text-[#A3A3A3]"
                      >
                        {item.masked_preview}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                          item.is_active
                            ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                            : "bg-zinc-900 border-white/15 text-[#A3A3A3]"
                        }`}
                      >
                        {item.is_active ? "نشط" : "متوقف"}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A3A3A3]">
                      الأولوية: <span className="text-[#F3EFE6] font-mono">{item.priority}</span>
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
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={rowBusy}
                        onClick={() => void handleToggleKey(item)}
                        className="h-9 px-3 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {rowBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Power
                            className={`w-3.5 h-3.5 ${
                              item.is_active ? "text-emerald-400" : "text-[#A3A3A3]"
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
                            className="h-9 px-3 rounded-lg bg-[#B91C1C] hover:bg-red-700 text-xs font-bold text-white cursor-pointer"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-9 px-2.5 rounded-lg bg-[#141311] border border-white/15 text-xs text-[#A3A3A3] cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => setConfirmDeleteId(item.id!)}
                          className="h-9 px-3 rounded-lg bg-[#B91C1C]/15 border border-[#B91C1C]/50 hover:bg-[#B91C1C]/30 text-xs font-bold text-red-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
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
