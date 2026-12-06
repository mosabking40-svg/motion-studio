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
  X,
} from "lucide-react";
import {
  type TrackBChannelProfile,
  type TrackBErrorSummary,
  type TrackBRuleCategory,
  type TrackBVoiceEngine,
  createTrackBChannel,
  formatDurationShortAr,
  formatTrackBErrorAr,
  getActiveLearnedRulesList,
  isValidTrackBSlug,
  patchTrackBChannel,
  slugifyTopicToEpisodeSlug,
} from "./api";
import { TrackBPassphrasePanel, TrackBVaultPanel } from "./TrackBVaultPanel";

const ACCENT_SWATCHES = [
  { hex: "#F59E0B", label: "ذهبي" },
  { hex: "#10B981", label: "زمردي" },
  { hex: "#38BDF8", label: "سماوي" },
  { hex: "#F43F5E", label: "وردي" },
  { hex: "#A855F7", label: "بنفسجي" },
  { hex: "#C99A2E", label: "أثر الذهبي" },
];

const DURATION_PRESETS = [
  { sec: 480, label: "8 دقائق" },
  { sec: 600, label: "10 دقائق" },
  { sec: 720, label: "12 دقيقة" },
];

const CATEGORY_BADGE_MAP: Record<TrackBRuleCategory, { label: string; cls: string }> = {
  hook: {
    label: "الهوك",
    cls: "bg-amber-950/60 border-amber-500/40 text-amber-200",
  },
  pacing: {
    label: "الإيقاع",
    cls: "bg-sky-950/60 border-sky-500/40 text-sky-200",
  },
  visuals: {
    label: "البصريات",
    cls: "bg-emerald-950/60 border-emerald-500/40 text-emerald-200",
  },
  packaging: {
    label: "العنوان والغلاف",
    cls: "bg-rose-950/60 border-rose-500/40 text-rose-200",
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
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
}) => {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [niche, setNiche] = useState("");
  const [toneStyle, setToneStyle] = useState("");
  const [voiceEngine, setVoiceEngine] = useState<TrackBVoiceEngine>("kokoro");
  const [targetDurationSec, setTargetDurationSec] = useState<number>(600);
  const [accentHex, setAccentHex] = useState<string>("#38BDF8");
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
    if (!unlocked || !passphrase || !validForm) return;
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
          bg: "#0B0F19",
          surface: "#141B2D",
          primary: accentHex,
          accent: accentHex,
          text: "#F8FAFC",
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
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#141311] border border-[#C99A2E]/40 p-5 sm:p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-[#C99A2E]/20 border border-[#C99A2E]/40 flex items-center justify-center">
              <Plus className="w-4 h-4 text-[#C99A2E]" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-[#F3EFE6]">
                إضافة قناة يوتيوب جديدة
              </h2>
              <p className="text-xs text-[#A3A3A3]">
                لكل قناة أسلوبها وصوتها وذاكرة التعلّم المستقلة الخاصة بها
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E] text-[#A3A3A3] hover:text-[#F3EFE6] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!unlocked ? (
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
        ) : null}

        {errorMsg ? (
          <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100">
            {errorMsg}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                اسم القناة (بالإنجليزية)
              </label>
              <input
                type="text"
                dir="ltr"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="History Mysteries EN"
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                المعرّف (<span dir="ltr">slug</span>)
              </label>
              <input
                type="text"
                dir="ltr"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"));
                }}
                placeholder="history-mysteries-en"
                className={`w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border font-mono text-sm text-[#F3EFE6] outline-none ${
                  slug && !isValidTrackBSlug(slug)
                    ? "border-[#B91C1C]"
                    : "border-white/15 focus:border-[#C99A2E]"
                }`}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">
              التخصص والمحتوى (Niche)
            </label>
            <textarea
              rows={2}
              dir="ltr"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Unsolved historical mysteries, ancient engineering secrets, and forgotten turning points"
              className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">
              نبرة السرد والأسلوب (Tone &amp; Style)
            </label>
            <textarea
              rows={2}
              dir="ltr"
              value={toneStyle}
              onChange={(e) => setToneStyle(e.target.value)}
              placeholder="Investigative, cinematic, crisp spoken cadence with clear cause-and-effect storytelling"
              className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">الصوت الافتراضي</label>
              <div className="grid grid-cols-2 gap-2">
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
                    className={`h-10 px-3 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      voiceEngine === v.id
                        ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                        : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/80 hover:border-white/30"
                    }`}
                  >
                    <span dir="ltr">{v.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                المدة المستهدفة ({formatDurationShortAr(targetDurationSec)})
              </label>
              <div className="flex flex-wrap gap-1.5">
                {DURATION_PRESETS.map((p) => (
                  <button
                    key={p.sec}
                    type="button"
                    onClick={() => setTargetDurationSec(p.sec)}
                    className={`h-10 px-3 rounded-xl border text-xs font-bold cursor-pointer transition ${
                      targetDurationSec === p.sec
                        ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                        : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/80 hover:border-white/30"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">لون القناة المميّز</label>
            <div className="flex flex-wrap items-center gap-2.5">
              {ACCENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => setAccentHex(sw.hex)}
                  aria-label={sw.label}
                  className={`w-8 h-8 rounded-full border-2 flex items-center justify-center cursor-pointer transition ${
                    accentHex === sw.hex
                      ? "border-white scale-110"
                      : "border-transparent opacity-75 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: sw.hex }}
                >
                  {accentHex === sw.hex ? <Check className="w-3.5 h-3.5 text-[#0A0A0A]" /> : null}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-white/15 text-xs font-bold text-[#A3A3A3] hover:text-[#F3EFE6] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={!unlocked || saving || !validForm}
              className="h-10 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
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
  onClose: () => void;
  onUpdated: (channel: TrackBChannelProfile) => void;
  onOpenBackupVault?: () => void;
}

export const TrackBChannelSettingsDrawer: React.FC<TrackBChannelSettingsDrawerProps> = ({
  open,
  channel,
  onClose,
  onUpdated,
  onOpenBackupVault,
  passphrase,
  unlocked,
  adminPinReady,
  unlockBusy,
  authError,
  lockoutRemainingSec,
  onUnlock,
  onLockSession,
  onAuthError,
}) => {
  const [niche, setNiche] = useState("");
  const [toneStyle, setToneStyle] = useState("");
  const [voiceEngine, setVoiceEngine] = useState<TrackBVoiceEngine>("kokoro");
  const [durationSec, setDurationSec] = useState<number>(600);
  const [accentHex, setAccentHex] = useState<string>("#F59E0B");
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
    setAccentHex(channel.color_palette?.primary || "#F59E0B");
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
    if (!unlocked || !passphrase || !validSave) return;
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
          bg: channel.color_palette?.bg || "#0B0F19",
          surface: channel.color_palette?.surface || "#141B2D",
          primary: accentHex,
          accent: channel.color_palette?.accent || accentHex,
          text: channel.color_palette?.text || "#F8FAFC",
        },
      });
      onUpdated({ ...updated, episode_count: channel.episode_count });
      setNotice("تم حفظ إعدادات القناة بنجاح ✓");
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
      setNotice("تمت إزالة القاعدة من ذاكرة القناة ✓");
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
      <aside className="w-full max-w-lg h-full bg-[#141311] border-r border-[#C99A2E]/35 p-5 sm:p-6 overflow-y-auto space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <span
              className="w-3.5 h-3.5 rounded-full shrink-0"
              style={{ backgroundColor: accentHex }}
            />
            <div>
              <h2 className="font-display text-lg font-bold text-[#F3EFE6] flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-[#C99A2E]" />
                <span>إعدادات القناة</span>
              </h2>
              <p dir="ltr" className="text-xs text-[#A3A3A3] font-mono">
                {channel.name} ({channel.slug})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E] text-[#A3A3A3] hover:text-[#F3EFE6] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!unlocked ? (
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
        ) : null}

        {notice ? (
          <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-100">
            {notice}
          </div>
        ) : null}

        {errorMsg ? (
          <div className="p-3 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C] text-xs text-red-100">
            {errorMsg}
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          {/* Voice Engine Toggle */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-[#C99A2E]" />
              <span>محرك الصوت الافتراضي</span>
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "kokoro", label: "Kokoro-82M", sub: "الافتراضي" },
                  { id: "edge_andrew", label: "Edge Andrew", sub: "عصبي طبيعي" },
                  { id: "ab_compare", label: "A/B Compare", sub: "تجربة الصوتين" },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setVoiceEngine(v.id)}
                  className={`p-2.5 rounded-xl border text-center cursor-pointer transition ${
                    voiceEngine === v.id
                      ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#C99A2E]"
                      : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/85 hover:border-white/30"
                  }`}
                >
                  <span dir="ltr" className="block text-xs font-bold">
                    {v.label}
                  </span>
                  <span className="block text-[10px] text-[#A3A3A3] mt-0.5">{v.sub}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Target Duration (8-12m presets + custom slider) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#F3EFE6] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#C99A2E]" />
                <span>المدة المستهدفة (8–12 دقيقة موصى بها)</span>
              </label>
              <span className="text-xs font-bold text-[#C99A2E]">
                {formatDurationShortAr(durationSec)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {DURATION_PRESETS.map((p) => (
                <button
                  key={p.sec}
                  type="button"
                  onClick={() => setDurationSec(p.sec)}
                  className={`h-9 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    durationSec === p.sec
                      ? "bg-[#C99A2E]/20 border-[#C99A2E] text-[#C99A2E]"
                      : "bg-[#0A0A0A] border-white/15 text-[#F3EFE6]/80 hover:border-white/30"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <input
              type="range"
              min={60}
              max={900}
              step={30}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="w-full accent-[#C99A2E] cursor-pointer"
            />
          </div>

          {/* Niche & Tone */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">
              تخصص القناة (Niche)
            </label>
            <textarea
              rows={2}
              dir="ltr"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-xs text-[#F3EFE6] outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">
              النبرة وأسلوب السرد (Tone &amp; Style)
            </label>
            <textarea
              rows={2}
              dir="ltr"
              value={toneStyle}
              onChange={(e) => setToneStyle(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-xs text-[#F3EFE6] outline-none"
            />
          </div>

          {/* Accent Color */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#F3EFE6]">لون القناة</label>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => setAccentHex(sw.hex)}
                  aria-label={sw.label}
                  className={`w-7 h-7 rounded-full border-2 flex items-center justify-center cursor-pointer transition ${
                    accentHex === sw.hex ? "border-white scale-110" : "border-transparent opacity-75"
                  }`}
                  style={{ backgroundColor: sw.hex }}
                >
                  {accentHex === sw.hex ? <Check className="w-3 h-3 text-[#0A0A0A]" /> : null}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={!unlocked || saving || !validSave}
            className="w-full h-10 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] disabled:opacity-50 text-[#0A0A0A] text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition"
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
        <div className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C99A2E]" />
              <h3 className="text-sm font-bold text-[#F3EFE6]">القواعد المتعلّمة النشطة</h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-[#C99A2E]/15 border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E]">
              {activeRules.length} قاعدة
            </span>
          </div>

          <p className="text-[11px] text-[#A3A3A3] leading-relaxed">
            تُطبَّق هذه القواعد تلقائياً عند اقتراح الأفكار وإنتاج الحلقات لهذه القناة. تُضاف قواعد جديدة عند اعتمادها من تحليلات الـ 48 ساعة.
          </p>

          {activeRules.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#0A0A0A] border border-dashed border-white/15 text-center text-xs text-[#A3A3A3]">
              لا توجد قواعد متعلّمة لهذه القناة بعد.
            </div>
          ) : (
            <div className="space-y-2">
              {activeRules.map((rule) => {
                const catInfo = rule.category ? CATEGORY_BADGE_MAP[rule.category] : null;
                return (
                  <div
                    key={`${rule.index}-${rule.ruleEn}`}
                    className="p-3 rounded-xl bg-[#0A0A0A] border border-white/10 flex items-start justify-between gap-2.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {catInfo ? (
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${catInfo.cls}`}
                          >
                            {catInfo.label}
                          </span>
                        ) : null}
                        <span className="text-xs font-bold text-[#F3EFE6]">
                          {rule.titleAr}
                        </span>
                      </div>
                      {rule.titleAr !== rule.ruleEn ? (
                        <p dir="ltr" className="text-[11px] text-[#A3A3A3] text-left">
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
                        className="p-1.5 rounded-lg text-[#A3A3A3] hover:text-red-300 hover:bg-[#B91C1C]/20 cursor-pointer shrink-0 transition"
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

        {/* Optional Collapsed Backup Key Link (never on main screen) */}
        {onOpenBackupVault ? (
          <div className="pt-3 border-t border-white/10">
            <details className="text-xs group">
              <summary className="cursor-pointer select-none text-[11px] text-[#A3A3A3] hover:text-[#F3EFE6] list-none flex items-center justify-between">
                <span>مفتاح احتياطي (اختياري)</span>
                <span className="text-[10px] text-[#A3A3A3]/70 group-open:hidden">عرض</span>
                <span className="text-[10px] text-[#A3A3A3]/70 hidden group-open:inline">إخفاء</span>
              </summary>
              <div className="mt-2.5 p-3 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-2">
                <p className="text-[11px] text-[#A3A3A3] leading-relaxed">
                  يستخدم Track-B مفتاح Gemini الأساسي من إعدادات الخادم تلقائياً. يمكنك إضافة مفتاح احتياطي هنا فقط عند الحاجة.
                </p>
                <button
                  type="button"
                  onClick={onOpenBackupVault}
                  className="text-[11px] font-bold text-[#C99A2E] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>فتح إدارة المفاتيح الاحتياطية</span>
                </button>
              </div>
            </details>
          </div>
        ) : null}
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
      <aside className="w-full max-w-2xl h-full bg-[#0A0A0A] border-r border-[#C99A2E]/35 p-5 sm:p-6 overflow-y-auto space-y-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#C99A2E]" />
            <h2 className="font-display text-lg font-bold text-[#F3EFE6]">
              خزنة المفاتيح البديلة
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg bg-[#141311] border border-white/10 hover:border-[#C99A2E] text-[#A3A3A3] hover:text-[#F3EFE6] flex items-center justify-center cursor-pointer"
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
        />
      </aside>
    </div>
  );
};
