import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Clock,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  type TrackBChannelProfile,
  type TrackBErrorSummary,
  type TrackBRuleCategory,
  type TrackBVoiceEngine,
  createTrackBChannel,
  formatTrackBErrorAr,
  getActiveLearnedRulesList,
  isValidTrackBSlug,
  patchTrackBChannel,
  slugifyTopicToEpisodeSlug,
} from "./api";
import { TrackBVaultPanel } from "./TrackBVaultPanel";

const ACCENT_SWATCHES = [
  { hex: "#C8A97E", label: "رملي دافئ" },
  { hex: "#7E9FB8", label: "أزرق أردوازي" },
  { hex: "#8FA89B", label: "أخضر ضبابي" },
  { hex: "#A68DAD", label: "برقوقي هادئ" },
  { hex: "#B88A7E", label: "طيني دافئ" },
  { hex: "#94A3B8", label: "رمادي بارد" },
];

const DURATION_PRESETS = [
  { sec: 480, label: "8 دقائق" },
  { sec: 600, label: "10 دقائق" },
  { sec: 720, label: "12 دقيقة" },
];

const CATEGORY_BADGE_MAP: Record<TrackBRuleCategory, { label: string; cls: string }> = {
  hook: {
    label: "الهوك",
    cls: "bg-amber-500/[0.08] border-amber-500/20 text-amber-200/90",
  },
  pacing: {
    label: "الإيقاع",
    cls: "bg-sky-500/[0.08] border-sky-500/20 text-sky-200/90",
  },
  visuals: {
    label: "البصريات",
    cls: "bg-emerald-500/[0.08] border-emerald-500/20 text-emerald-200/90",
  },
  packaging: {
    label: "العنوان والغلاف",
    cls: "bg-rose-500/[0.08] border-rose-500/20 text-rose-200/90",
  },
};

interface SharedUnlockProps {
  passphrase: string;
  unlocked: boolean;
  adminPinReady: boolean;
  unlockBusy: boolean;
  authError: TrackBErrorSummary | null;
  lockoutRemainingSec: number;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onLockSession: () => void;
  onAuthError: (err: unknown) => void;
  onRequestUnlock?: () => void;
}

interface TrackBNewChannelModalProps extends SharedUnlockProps {
  open: boolean;
  onClose: () => void;
  onCreated: (channel: TrackBChannelProfile) => void;
}

export const TrackBNewChannelModal: React.FC<TrackBNewChannelModalProps> = ({
  open,
  onClose,
  onCreated,
  passphrase,
  unlocked,
  onAuthError,
  onRequestUnlock,
}) => {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [niche, setNiche] = useState("");
  const [toneStyle, setToneStyle] = useState("");
  const [voiceEngine, setVoiceEngine] = useState<TrackBVoiceEngine>("kokoro");
  const [targetDurationSec, setTargetDurationSec] = useState<number>(600);
  const [accentHex, setAccentHex] = useState<string>("#C8A97E");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedName = name.trim();
  const trimmedNiche = niche.trim();
  const trimmedTone = toneStyle.trim();
  const validForm =
    trimmedName.length >= 2 &&
    isValidTrackBSlug(slug) &&
    trimmedNiche.length >= 3 &&
    trimmedTone.length >= 3 &&
    Number.isInteger(targetDurationSec) &&
    targetDurationSec >= 60 &&
    targetDurationSec <= 900;

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(slugifyTopicToEpisodeSlug(val));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlocked || !passphrase) {
      onRequestUnlock?.();
      return;
    }
    if (!validForm) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const created = await createTrackBChannel(passphrase, {
        slug,
        name: trimmedName,
        niche: trimmedNiche,
        tone_style: trimmedTone,
        pacing_profile: "documentary_8_12m",
        default_voice_engine: voiceEngine,
        default_target_duration_sec: targetDurationSec,
        color_palette: {
          bg: "#09090B",
          surface: "#111114",
          primary: accentHex,
          accent: accentHex,
          text: "#F4F4F5",
        },
      });
      setName("");
      setSlug("");
      setSlugEdited(false);
      setNiche("");
      setToneStyle("");
      onCreated(created);
      onClose();
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر إنشاء القناة الجديدة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-xl bg-[#111114] border border-white/[0.06] p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold tracking-tight text-[#F4F4F5]">
              إضافة قناة جديدة
            </h2>
            <p className="text-xs text-[#8A8A93]">
              لكل قناة أسلوبها وصوتها وذاكرة التعلّم المستقلة الخاصة بها
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!unlocked ? (
          <div className="rounded-lg bg-[#09090B] border border-white/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-[#8A8A93]">
            <span>افتح الجلسة لإتمام إنشاء القناة</span>
            {onRequestUnlock ? (
              <button
                type="button"
                onClick={onRequestUnlock}
                className="text-xs font-medium text-[#F4F4F5] hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>فتح الجلسة</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {errorMsg ? (
          <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90">
            {errorMsg}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">اسم القناة</label>
              <input
                type="text"
                dir="ltr"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="History Mysteries EN"
                className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/45 outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">المعرّف المختصر</label>
              <input
                type="text"
                dir="ltr"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                }}
                placeholder="history-mysteries-en"
                className={`w-full h-10 px-3 rounded-lg bg-[#09090B] border font-mono text-xs text-[#F4F4F5] placeholder:text-[#8A8A93]/45 outline-none transition-colors ${
                  slug && !isValidTrackBSlug(slug)
                    ? "border-red-500/40"
                    : "border-white/[0.06] focus:border-white/20"
                }`}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F4F4F5]">المجال</label>
            <textarea
              rows={2}
              dir="ltr"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Unsolved historical mysteries, ancient engineering secrets, and forgotten turning points"
              className="w-full p-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] placeholder:text-[#8A8A93]/45 leading-relaxed outline-none resize-none transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F4F4F5]">أسلوب السرد</label>
            <textarea
              rows={2}
              dir="ltr"
              value={toneStyle}
              onChange={(e) => setToneStyle(e.target.value)}
              placeholder="Investigative, cinematic, crisp spoken cadence with clear cause-and-effect storytelling"
              className="w-full p-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] placeholder:text-[#8A8A93]/45 leading-relaxed outline-none resize-none transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">الصوت الافتراضي</label>
              <div className="bg-[#09090B] p-1 rounded-lg border border-white/[0.06] grid grid-cols-2 gap-1">
                {(
                  [
                    { id: "kokoro", label: "Kokoro-82M" },
                    { id: "edge_andrew", label: "Edge Andrew" },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setVoiceEngine(v.id)}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      voiceEngine === v.id
                        ? "bg-[#18181B] text-[#F4F4F5]"
                        : "text-[#8A8A93] hover:text-[#F4F4F5]"
                    }`}
                  >
                    <span dir="ltr">{v.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#F4F4F5]">المدة المستهدفة</label>
              <div className="bg-[#09090B] p-1 rounded-lg border border-white/[0.06] grid grid-cols-3 gap-1">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.sec}
                    type="button"
                    onClick={() => setTargetDurationSec(p.sec)}
                    className={`h-8 px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      targetDurationSec === p.sec
                        ? "bg-[#18181B] text-[#F4F4F5]"
                        : "text-[#8A8A93] hover:text-[#F4F4F5]"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#F4F4F5]">لون القناة</label>
            <div className="flex flex-wrap items-center gap-2.5">
              {ACCENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => setAccentHex(sw.hex)}
                  aria-label={sw.label}
                  title={sw.label}
                  className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-all ${
                    accentHex === sw.hex
                      ? "ring-2 ring-[#F4F4F5] ring-offset-2 ring-offset-[#111114]"
                      : "opacity-75 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: sw.hex }}
                >
                  {accentHex === sw.hex ? <Check className="w-3.5 h-3.5 text-[#09090B]" /> : null}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg text-xs font-medium text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] cursor-pointer transition-colors"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={!unlocked || saving || !validForm}
              className="h-9 px-5 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>جاري الإنشاء...</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>إنشاء القناة</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface TrackBChannelSettingsDrawerProps extends SharedUnlockProps {
  open: boolean;
  channel: TrackBChannelProfile | null;
  vaultConfigured?: boolean;
  onClose: () => void;
  onUpdated: (channel: TrackBChannelProfile) => void;
  onVaultChanged?: () => void;
  onOpenBackupVault?: () => void;
}

export const TrackBChannelSettingsDrawer: React.FC<TrackBChannelSettingsDrawerProps> = ({
  open,
  channel,
  vaultConfigured = false,
  onClose,
  onUpdated,
  onVaultChanged,
  passphrase,
  unlocked,
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
  onRequestUnlock,
}) => {
  const [activeTab, setActiveTab] = useState<"channel" | "vault">("channel");
  const [niche, setNiche] = useState("");
  const [toneStyle, setToneStyle] = useState("");
  const [voiceEngine, setVoiceEngine] = useState<TrackBVoiceEngine>("kokoro");
  const [durationSec, setDurationSec] = useState<number>(600);
  const [accentHex, setAccentHex] = useState<string>("#C8A97E");
  const [saving, setSaving] = useState(false);
  const [removingIdx, setRemovingIdx] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const initDrawerKeyRef = React.useRef<string>("");

  useEffect(() => {
    if (!channel || !open) {
      initDrawerKeyRef.current = "";
      return;
    }
    const drawerKey = channel.id;
    if (initDrawerKeyRef.current === drawerKey) return;
    initDrawerKeyRef.current = drawerKey;

    setActiveTab("channel");
    setNiche(channel.niche || "");
    setToneStyle(channel.tone_style || "");
    const voice =
      channel.default_voice_engine === "edge_andrew" ||
      channel.default_voice_engine === "ab_compare"
        ? channel.default_voice_engine
        : "kokoro";
    setVoiceEngine(voice);
    setDurationSec(
      Number.isInteger(channel.default_target_duration_sec)
        ? channel.default_target_duration_sec
        : 600,
    );
    setAccentHex(channel.color_palette?.primary || "#C8A97E");
    setNotice(null);
    setErrorMsg(null);
  }, [channel, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const activeRules = useMemo(
    () => getActiveLearnedRulesList(channel?.learned_rules),
    [channel?.learned_rules],
  );

  if (!open || !channel) return null;

  const validSave =
    niche.trim().length >= 3 &&
    toneStyle.trim().length >= 3 &&
    Number.isInteger(durationSec) &&
    durationSec >= 60 &&
    durationSec <= 900;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlocked || !passphrase) {
      onRequestUnlock?.();
      return;
    }
    if (!validSave) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const updated = await patchTrackBChannel(passphrase, {
        id: channel.id,
        niche: niche.trim(),
        tone_style: toneStyle.trim(),
        default_voice_engine: voiceEngine,
        default_target_duration_sec: durationSec,
        color_palette: {
          bg: channel.color_palette?.bg || "#09090B",
          surface: channel.color_palette?.surface || "#111114",
          primary: accentHex,
          accent: channel.color_palette?.accent || accentHex,
          text: channel.color_palette?.text || "#F4F4F5",
        },
      });
      onUpdated({ ...updated, episode_count: channel.episode_count });
      setNotice("تم حفظ إعدادات القناة");
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر حفظ إعدادات القناة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveRule = async (rawIndex: number) => {
    if (!unlocked || !passphrase) return;
    setRemovingIdx(rawIndex);
    setErrorMsg(null);
    setNotice(null);
    try {
      const currentRules = Array.isArray(channel.learned_rules)
        ? [...channel.learned_rules]
        : [];
      const nextRules = currentRules.filter((_, idx) => idx !== rawIndex);
      const updated = await patchTrackBChannel(passphrase, {
        id: channel.id,
        learned_rules: nextRules,
      });
      onUpdated({ ...updated, episode_count: channel.episode_count });
      setNotice("تمت إزالة القاعدة من ذاكرة القناة");
    } catch (err) {
      const summary = formatTrackBErrorAr(err, "تعذر تحديث قواعد القناة.");
      if (summary.isAuthError || summary.isConfigError) {
        onAuthError(err);
      } else {
        setErrorMsg(summary.detail);
      }
    } finally {
      setRemovingIdx(null);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-lg h-full bg-[#111114] border-r border-white/[0.06] p-6 overflow-y-auto space-y-6 shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: accentHex }}
            />
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-[#F4F4F5] flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[#8A8A93]" />
                <span>إعدادات القناة</span>
              </h2>
              <p dir="ltr" className="text-xs text-[#8A8A93] text-right truncate">
                {channel.name}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clean Drawer Section Tabs: Channel Settings vs Backup Key Vault */}
        <div className="bg-[#09090B] p-1 rounded-lg border border-white/[0.06] grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("channel")}
            className={`h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === "channel"
                ? "bg-[#18181B] text-[#F4F4F5]"
                : "text-[#8A8A93] hover:text-[#F4F4F5]"
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>إعدادات القناة</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("vault")}
            className={`h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === "vault"
                ? "bg-[#18181B] text-[#F4F4F5]"
                : "text-[#8A8A93] hover:text-[#F4F4F5]"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>المفاتيح الاحتياطية</span>
          </button>
        </div>

        {activeTab === "vault" ? (
          <TrackBVaultPanel
            passphrase={passphrase}
            unlocked={unlocked}
            adminPinReady={adminPinReady}
            vaultConfigured={vaultConfigured}
            unlockBusy={unlockBusy}
            authError={authError}
            lockoutRemainingSec={lockoutRemainingSec}
            onUnlock={onUnlock}
            onLockSession={onLockSession}
            onAuthError={onAuthError}
            onVaultChanged={onVaultChanged || (() => {})}
            onRequestUnlock={onRequestUnlock}
          />
        ) : (
          <div className="space-y-6">
            {!unlocked ? (
              <div className="rounded-lg bg-[#09090B] border border-white/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-[#8A8A93]">
                <span>افتح الجلسة لحفظ أي تعديلات</span>
                {onRequestUnlock ? (
                  <button
                    type="button"
                    onClick={onRequestUnlock}
                    className="text-xs font-medium text-[#F4F4F5] hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>فتح الجلسة</span>
                  </button>
                ) : null}
              </div>
            ) : null}

            {notice ? (
              <div className="p-3 rounded-lg bg-emerald-500/[0.08] border border-emerald-500/20 text-xs text-emerald-200/90">
                {notice}
              </div>
            ) : null}

            {errorMsg ? (
              <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 text-xs text-red-200/90">
                {errorMsg}
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
              {/* Voice Engine Segmented Control */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5 text-[#8A8A93]" />
                  <span>الصوت الافتراضي</span>
                </label>
                <div className="bg-[#09090B] p-1 rounded-lg border border-white/[0.06] grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "kokoro", label: "Kokoro-82M", sub: "الافتراضي" },
                      { id: "edge_andrew", label: "Edge Andrew", sub: "طبيعي" },
                      { id: "ab_compare", label: "مقارنة A/B", sub: "تجربة الصوتين" },
                    ] as const
                  ).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVoiceEngine(v.id)}
                      className={`py-2 px-2 rounded-md text-center cursor-pointer transition-colors ${
                        voiceEngine === v.id
                          ? "bg-[#18181B] text-[#F4F4F5]"
                          : "text-[#8A8A93] hover:text-[#F4F4F5]"
                      }`}
                    >
                      <span dir="ltr" className="block text-xs font-medium">
                        {v.label}
                      </span>
                      <span className="block text-[10px] text-[#8A8A93] mt-0.5">{v.sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Duration Segmented Control (Strictly 3 Presets, No Slider) */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#8A8A93]" />
                  <span>المدة المستهدفة</span>
                </label>

                <div className="bg-[#09090B] p-1 rounded-lg border border-white/[0.06] grid grid-cols-3 gap-1">
                  {DURATION_PRESETS.map((p) => (
                    <button
                      key={p.sec}
                      type="button"
                      onClick={() => setDurationSec(p.sec)}
                      className={`h-9 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                        durationSec === p.sec
                          ? "bg-[#18181B] text-[#F4F4F5]"
                          : "text-[#8A8A93] hover:text-[#F4F4F5]"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Niche & Tone */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#F4F4F5]">المجال</label>
                <textarea
                  rows={2}
                  dir="ltr"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  className="w-full p-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] leading-relaxed outline-none transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#F4F4F5]">أسلوب السرد</label>
                <textarea
                  rows={2}
                  dir="ltr"
                  value={toneStyle}
                  onChange={(e) => setToneStyle(e.target.value)}
                  className="w-full p-3 rounded-lg bg-[#09090B] border border-white/[0.06] focus:border-white/20 text-xs text-[#F4F4F5] leading-relaxed outline-none transition-colors"
                />
              </div>

              {/* Accent Color Swatches (6 Muted Editorial Tones) */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#F4F4F5]">لون القناة</label>
                <div className="flex flex-wrap items-center gap-2.5">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      onClick={() => setAccentHex(sw.hex)}
                      aria-label={sw.label}
                      title={sw.label}
                      className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-all ${
                        accentHex === sw.hex
                          ? "ring-2 ring-[#F4F4F5] ring-offset-2 ring-offset-[#111114]"
                          : "opacity-75 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    >
                      {accentHex === sw.hex ? <Check className="w-3 h-3 text-[#09090B]" /> : null}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={!unlocked || saving || !validSave}
                className="w-full h-10 rounded-lg bg-[#F4F4F5] hover:bg-white disabled:opacity-40 text-[#09090B] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحفظ...</span>
                  </>
                ) : (
                  <span>حفظ إعدادات القناة</span>
                )}
              </button>
            </form>

            {/* Active Learned Rules Section */}
            <div className="pt-5 border-t border-white/[0.06] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#8A8A93]" />
                  <h3 className="text-sm font-semibold text-[#F4F4F5]">القواعد المتعلّمة</h3>
                </div>
                <span className="text-xs text-[#8A8A93]">
                  {activeRules.length} قاعدة
                </span>
              </div>

              <p className="text-xs text-[#8A8A93] leading-relaxed">
                تُطبَّق تلقائياً عند اقتراح الأفكار وإنتاج الحلقات، وتُحدَّث عند اعتماد نتائج التحليلات.
              </p>

              {activeRules.length === 0 ? (
                <div className="p-4 rounded-lg bg-[#09090B]/60 border border-dashed border-white/[0.06] text-center text-xs text-[#8A8A93]">
                  لا توجد قواعد متعلّمة لهذه القناة بعد.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeRules.map((rule) => {
                    const catInfo = rule.category ? CATEGORY_BADGE_MAP[rule.category] : null;
                    return (
                      <div
                        key={`${rule.index}-${rule.ruleEn}`}
                        className="p-3 rounded-lg bg-[#09090B]/60 border border-white/[0.06] flex items-start justify-between gap-2.5"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {catInfo ? (
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${catInfo.cls}`}
                              >
                                {catInfo.label}
                              </span>
                            ) : null}
                            <span className="text-xs font-medium text-[#F4F4F5]">
                              {rule.titleAr}
                            </span>
                          </div>
                          {rule.titleAr !== rule.ruleEn ? (
                            <p dir="ltr" className="text-[11px] text-[#8A8A93] text-left leading-relaxed">
                              {rule.ruleEn}
                            </p>
                          ) : null}
                        </div>

                        {unlocked ? (
                          <button
                            type="button"
                            disabled={removingIdx === rule.index}
                            onClick={() => void handleRemoveRule(rule.index)}
                            title="إزالة القاعدة"
                            aria-label="إزالة القاعدة"
                            className="p-1.5 rounded-lg text-[#8A8A93] hover:text-red-300 hover:bg-red-500/[0.08] cursor-pointer shrink-0 transition-colors"
                          >
                            {removingIdx === rule.index ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};

interface TrackBVaultDrawerProps extends SharedUnlockProps {
  open: boolean;
  vaultConfigured: boolean;
  onClose: () => void;
  onVaultChanged: () => void;
}

export const TrackBVaultDrawer: React.FC<TrackBVaultDrawerProps> = ({
  open,
  vaultConfigured,
  onClose,
  onVaultChanged,
  passphrase,
  unlocked,
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
  onRequestUnlock,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-xl h-full bg-[#111114] border-r border-white/[0.06] p-6 overflow-y-auto space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#8A8A93]" />
            <h2 className="text-base font-semibold tracking-tight text-[#F4F4F5]">
              المفاتيح الاحتياطية
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg text-[#8A8A93] hover:text-[#F4F4F5] hover:bg-white/[0.04] flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <TrackBVaultPanel
          passphrase={passphrase}
          unlocked={unlocked}
          adminPinReady={adminPinReady}
          vaultConfigured={vaultConfigured}
          unlockBusy={unlockBusy}
          authError={authError}
          lockoutRemainingSec={lockoutRemainingSec}
          onUnlock={onUnlock}
          onLockSession={onLockSession}
          onAuthError={onAuthError}
          onVaultChanged={onVaultChanged}
          onRequestUnlock={onRequestUnlock}
        />
      </aside>
    </div>
  );
};
