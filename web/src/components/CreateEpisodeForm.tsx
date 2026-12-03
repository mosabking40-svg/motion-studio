import React, { useState } from "react";
import { Clapperboard, Clock, FileText, MonitorPlay, Palette, Smartphone, Sparkles, Zap } from "lucide-react";
import type { Platform, ThemeSelection, WorkflowMode } from "../types";

interface CreateEpisodeFormProps {
  submitting: boolean;
  githubReady: boolean;
  onOpenSettings: () => void;
  onSubmit: (payload: {
    platform: Platform;
    theme: ThemeSelection;
    targetDurationSec: number;
    userPrompt: string;
    mode: WorkflowMode;
  }) => Promise<void>;
}

const THEME_PRESETS: Array<{
  id: ThemeSelection;
  label: string;
  desc: string;
  swatchPrimary: string;
  swatchSecondary: string;
}> = [
  {
    id: "auto",
    label: "تلقائي حسب الكتاب",
    desc: "يختار المخرج المزاج الأنسب تلقائياً",
    swatchPrimary: "#C99A2E",
    swatchSecondary: "#1D4ED8",
  },
  {
    id: "power",
    label: "ملف القوة",
    desc: "أحمر داكن + فحمي وهيبة",
    swatchPrimary: "#B91C1C",
    swatchSecondary: "#C99A2E",
  },
  {
    id: "mind",
    label: "ملف العقل",
    desc: "أزرق فولاذي + ذهبي مصقول",
    swatchPrimary: "#4A89B8",
    swatchSecondary: "#D4A843",
  },
  {
    id: "habits",
    label: "ملف العادات",
    desc: "أخضر زمردي + كريمي دافئ",
    swatchPrimary: "#109668",
    swatchSecondary: "#E2C892",
  },
];

const DURATION_PRESETS = [
  { label: "30 ثانية", value: 30 },
  { label: "45 ثانية", value: 45 },
  { label: "3 دقائق", value: 180 },
  { label: "5 دقائق", value: 300 },
] as const;

const IDEA_CHIPS = [
  "تأثير بنجامين فرانكلين ولماذا نحب من نساعدهم",
  "ملخص كتاب العادات الذرية وقاعدة 1% يومياً",
  "وهم الدوبامين: لماذا يتبخر حماس منتصف الليل صباحاً؟",
  "فلسفة الرواقية: كيف تتحكم في قلقك وسط الفوضى؟",
];

export const CreateEpisodeForm: React.FC<CreateEpisodeFormProps> = ({
  submitting,
  githubReady,
  onOpenSettings,
  onSubmit,
}) => {
  const [platform, setPlatform] = useState<Platform>("tiktok");
  const [theme, setTheme] = useState<ThemeSelection>("auto");
  const [durationPreset, setDurationPreset] = useState<number | "custom">(30);
  const [customSeconds, setCustomSeconds] = useState<number>(90);
  const [userPrompt, setUserPrompt] = useState("");
  const [mode, setMode] = useState<WorkflowMode>("generate_script_only");

  const resolvedDuration =
    durationPreset === "custom" ? Math.max(15, Math.min(600, customSeconds || 30)) : durationPreset;

  const handlePlatformSwitch = (next: Platform) => {
    setPlatform(next);
    if (next === "youtube" && (durationPreset === 30 || durationPreset === 45)) {
      setDurationPreset(180);
    } else if (next === "tiktok" && (durationPreset === 180 || durationPreset === 300)) {
      setDurationPreset(30);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userPrompt.trim()) return;
    await onSubmit({
      platform,
      theme,
      targetDurationSec: resolvedDuration,
      userPrompt: userPrompt.trim(),
      mode,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-[#141311] border border-[#C99A2E]/30 rounded-2xl p-4 sm:p-6 space-y-5 shadow-xl"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B91C1C]/20 border border-[#B91C1C]/50 flex items-center justify-center text-[#C99A2E]">
            <Clapperboard className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-[#F3EFE6]">إنشاء حلقة جديدة</h2>
            <p className="text-xs text-[#A3A3A3]">
              أنتج حلقة كاملة بصوت هيثم ومونتاج الأرشيف مباشرة من هاتفك
            </p>
          </div>
        </div>
      </div>

      {!githubReady ? (
        <div className="p-3.5 rounded-xl bg-[#B91C1C]/15 border border-[#B91C1C]/50 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-[#F3EFE6]">
            مطلوب ضبط مفتاح <span dir="ltr">GITHUB_PAT</span> مرة واحدة لتشغيل المحرك السحابي.
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-1.5 rounded-lg bg-[#C99A2E] text-[#0A0A0A] font-bold text-xs cursor-pointer"
          >
            فتح الإعدادات الآن
          </button>
        </div>
      ) : null}

      {/* Platform Selector */}
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-[#F3EFE6]/90">المنصة والأبعاد</label>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handlePlatformSwitch("tiktok")}
            className={`p-3.5 rounded-xl border text-right transition flex items-center gap-3 cursor-pointer ${
              platform === "tiktok"
                ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6] shadow-[0_0_20px_rgba(201,154,46,0.12)]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
            }`}
          >
            <Smartphone
              className={`w-5 h-5 shrink-0 ${platform === "tiktok" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">تيك توك / ريلز</div>
              <div className="text-xs opacity-80" dir="ltr">
                9:16 • 1080×1920
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handlePlatformSwitch("youtube")}
            className={`p-3.5 rounded-xl border text-right transition flex items-center gap-3 cursor-pointer ${
              platform === "youtube"
                ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6] shadow-[0_0_20px_rgba(201,154,46,0.12)]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
            }`}
          >
            <MonitorPlay
              className={`w-5 h-5 shrink-0 ${platform === "youtube" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">يوتيوب طويل</div>
              <div className="text-xs opacity-80" dir="ltr">
                16:9 • 1920×1080
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Duration Pills */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-sm font-semibold text-[#F3EFE6]/90 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-[#C99A2E]" />
            <span>المدة المستهدفة</span>
          </label>
          <span className="text-xs text-[#C99A2E] font-medium">{resolvedDuration} ثانية</span>
        </div>

        <div className="flex flex-wrap gap-2">
          {DURATION_PRESETS.map((p) => {
            const active = durationPreset === p.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => setDurationPreset(p.value)}
                className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
                  active
                    ? "bg-[#C99A2E] text-[#0A0A0A] border-[#C99A2E]"
                    : "bg-[#0A0A0A] text-[#F3EFE6]/80 border-white/10 hover:border-[#C99A2E]/45"
                }`}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setDurationPreset("custom")}
            className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
              durationPreset === "custom"
                ? "bg-[#C99A2E] text-[#0A0A0A] border-[#C99A2E]"
                : "bg-[#0A0A0A] text-[#F3EFE6]/80 border-white/10 hover:border-[#C99A2E]/45"
            }`}
          >
            مخصص
          </button>
        </div>

        {durationPreset === "custom" ? (
          <div className="pt-1 flex items-center gap-3">
            <input
              type="number"
              min={15}
              max={600}
              dir="ltr"
              value={customSeconds}
              onChange={(e) => setCustomSeconds(Number(e.target.value))}
              className="w-32 h-11 px-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/45 text-[#F3EFE6] text-center font-bold focus:outline-none focus:border-[#C99A2E]"
            />
            <span className="text-xs text-[#A3A3A3]">أدخل المدة بالثواني (من 15 إلى 600 ثانية)</span>
          </div>
        ) : null}
      </div>

      {/* Prompt / Book / Idea */}
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-[#F3EFE6]/90">
          فكرة الحلقة أو اسم الكتاب
        </label>
        <textarea
          rows={3}
          required
          value={userPrompt}
          onChange={(e) => setUserPrompt(e.target.value)}
          placeholder="مثال: اشرح ظاهرة التسويف النفسي ولماذا نؤجل مهامنا المهمة حسب كتاب أمة الدوبامين..."
          className="w-full p-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] placeholder:text-[#A3A3A3]/55 leading-relaxed focus:outline-none focus:border-[#C99A2E]"
        />
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {IDEA_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setUserPrompt(chip)}
              className="text-xs px-2.5 py-1 rounded-lg bg-[#0A0A0A] border border-white/10 text-[#A3A3A3] hover:text-[#C99A2E] hover:border-[#C99A2E]/40 transition cursor-pointer"
            >
              + {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Mood Theme Selector */}
      <div className="space-y-2">
        <label className="text-sm font-semibold text-[#F3EFE6]/90 flex items-center gap-1.5">
          <Palette className="w-4 h-4 text-[#C99A2E]" />
          <span>مزاج الألوان (Theme)</span>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {THEME_PRESETS.map((preset) => {
            const active = theme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setTheme(preset.id)}
                className={`p-3 rounded-xl border text-right transition flex items-center gap-2.5 cursor-pointer ${
                  active
                    ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6]"
                    : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
                }`}
              >
                <span
                  className="w-6 h-6 rounded-full shrink-0 border border-white/20"
                  style={{
                    background: `linear-gradient(135deg, ${preset.swatchPrimary} 55%, ${preset.swatchSecondary} 55%)`,
                  }}
                />
                <div>
                  <div className="font-bold text-xs sm:text-sm">{preset.label}</div>
                  <div className="text-[11px] opacity-80">{preset.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode Toggle */}
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-[#F3EFE6]/90">أسلوب التنفيذ</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setMode("generate_script_only")}
            className={`p-3.5 rounded-xl border text-right flex items-center gap-3 transition cursor-pointer ${
              mode === "generate_script_only"
                ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/35"
            }`}
          >
            <FileText
              className={`w-5 h-5 shrink-0 ${
                mode === "generate_script_only" ? "text-[#C99A2E]" : ""
              }`}
            />
            <div>
              <div className="font-bold text-sm">مراجعة السكربت أولاً (5 ثوانٍ)</div>
              <div className="text-xs opacity-80">تعديل العنوان والمشاهد قبل الرندر</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode("full_auto")}
            className={`p-3.5 rounded-xl border text-right flex items-center gap-3 transition cursor-pointer ${
              mode === "full_auto"
                ? "bg-[#B91C1C]/20 border-[#B91C1C] text-[#F3EFE6]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#B91C1C]/45"
            }`}
          >
            <Zap
              className={`w-5 h-5 shrink-0 ${mode === "full_auto" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">إنتاج تلقائي كامل</div>
              <div className="text-xs opacity-80">سكربت + صوت + رندر مباشر</div>
            </div>
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting || !userPrompt.trim()}
        className="w-full h-12 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-base flex items-center justify-center gap-2 shadow-lg hover:brightness-110 active:scale-[0.99] transition disabled:opacity-50 cursor-pointer"
      >
        <Sparkles className="w-5 h-5" />
        <span>
          {submitting
            ? "جاري الإرسال للسحابة..."
            : mode === "generate_script_only"
              ? "اكتب السكربت الآن"
              : "ابدأ الإنتاج السحابي الكامل"}
        </span>
      </button>
    </form>
  );
};
