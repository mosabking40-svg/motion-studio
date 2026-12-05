import React, { useEffect, useMemo, useState } from "react";
import {
  Clapperboard,
  Clock,
  FileText,
  Flame,
  Infinity as InfinityIcon,
  Link2,
  MonitorPlay,
  Palette,
  Smartphone,
  Sparkles,
  Zap,
} from "lucide-react";
import { formatDossierBadge, resolveFileNumber } from "../lib/factory";
import type {
  Episode,
  Platform,
  ProductionMode,
  ThemeSelection,
  ToneIntensity,
  WorkflowMode,
} from "../types";

interface CreateEpisodeFormProps {
  submitting: boolean;
  githubReady: boolean;
  initialProductionMode?: ProductionMode;
  priorEpisodes?: Episode[];
  onOpenSettings: () => void;
  onSubmit: (payload: {
    platform: Platform;
    theme: ThemeSelection;
    targetDurationSec: number;
    userPrompt: string;
    mode: WorkflowMode;
    productionMode: ProductionMode;
    seamlessLoop: boolean;
    toneIntensity: ToneIntensity;
    cliffhangerEnabled: boolean;
    cliffhangerRefFile: number | null;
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
  { label: "15 ثانية (صدمة)", value: 15 },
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
  initialProductionMode = "standard_30s",
  priorEpisodes = [],
  onOpenSettings,
  onSubmit,
}) => {
  const [productionMode, setProductionMode] = useState<ProductionMode>(initialProductionMode);
  const [platform, setPlatform] = useState<Platform>(
    initialProductionMode === "youtube_long" ? "youtube" : "tiktok",
  );
  const [theme, setTheme] = useState<ThemeSelection>("auto");
  const [durationPreset, setDurationPreset] = useState<number | "custom">(
    initialProductionMode === "youtube_long"
      ? 180
      : initialProductionMode === "loop_shock_15s"
        ? 15
        : 30,
  );
  const [customSeconds, setCustomSeconds] = useState<number>(90);
  const [seamlessLoop, setSeamlessLoop] = useState<boolean>(
    initialProductionMode !== "youtube_long",
  );
  const [toneIntensity, setToneIntensity] = useState<ToneIntensity>(
    initialProductionMode === "youtube_long" ? "balanced" : "sharp",
  );
  const [cliffhangerEnabled, setCliffhangerEnabled] = useState<boolean>(false);
  const [cliffhangerRefFile, setCliffhangerRefFile] = useState<number | null>(null);
  const [userPrompt, setUserPrompt] = useState("");
  const [mode, setMode] = useState<WorkflowMode>("generate_script_only");

  const priorNumberedDossiers = useMemo(
    () =>
      priorEpisodes
        .map((ep) => ({
          id: ep.id,
          title: ep.title || ep.user_prompt,
          fileNumber: resolveFileNumber(ep),
        }))
        .filter((x): x is { id: string; title: string; fileNumber: number } => Boolean(x.fileNumber)),
    [priorEpisodes],
  );

  useEffect(() => {
    if (initialProductionMode === "loop_shock_15s") {
      setProductionMode("loop_shock_15s");
      setPlatform("tiktok");
      setDurationPreset(15);
      setSeamlessLoop(true);
      setToneIntensity("sharp");
    } else if (initialProductionMode === "youtube_long") {
      setProductionMode("youtube_long");
      setPlatform("youtube");
      setDurationPreset(180);
      setSeamlessLoop(false);
    } else {
      setProductionMode("standard_30s");
      setPlatform("tiktok");
      setDurationPreset(30);
      setSeamlessLoop(true);
      setToneIntensity("sharp");
    }
  }, [initialProductionMode]);

  const resolvedDuration =
    productionMode === "loop_shock_15s"
      ? 15
      : durationPreset === "custom"
        ? Math.max(15, Math.min(600, customSeconds || 30))
        : durationPreset;

  const selectProductionMode = (nextMode: ProductionMode) => {
    setProductionMode(nextMode);
    if (nextMode === "youtube_long") {
      setPlatform("youtube");
      if (durationPreset === 15 || durationPreset === 30 || durationPreset === 45) {
        setDurationPreset(180);
      }
      setSeamlessLoop(false);
      setToneIntensity("balanced");
    } else if (nextMode === "loop_shock_15s") {
      setPlatform("tiktok");
      setDurationPreset(15);
      setSeamlessLoop(true);
      setToneIntensity("sharp");
    } else {
      setPlatform("tiktok");
      if (durationPreset === 15 || durationPreset === 180 || durationPreset === 300) {
        setDurationPreset(30);
      }
      setSeamlessLoop(true);
      setToneIntensity("sharp");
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
      productionMode,
      seamlessLoop: platform === "youtube" ? false : seamlessLoop,
      toneIntensity,
      cliffhangerEnabled,
      cliffhangerRefFile: cliffhangerEnabled ? cliffhangerRefFile : null,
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
              أنتج حلقة كاملة بصوت وثائقي احترافي ومونتاج الأرشيف مباشرة من هاتفك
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

      {/* Production Mode & Platform Selector */}
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-[#F3EFE6]/90">نمط الإنتاج والأبعاد</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => selectProductionMode("loop_shock_15s")}
            className={`p-3.5 rounded-xl border text-right transition flex items-center gap-3 cursor-pointer ${
              productionMode === "loop_shock_15s"
                ? "bg-[#B91C1C]/20 border-[#C99A2E] text-[#F3EFE6] shadow-[0_0_24px_rgba(185,28,28,0.2)]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/45"
            }`}
          >
            <InfinityIcon
              className={`w-5 h-5 shrink-0 ${productionMode === "loop_shock_15s" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">صدمة 15 ثانية (حلقة لانهائية)</div>
              <div className="text-[11px] opacity-85">9:16 • 36–46 كلمة • 150 WPM • إعادة مشاهدة &gt; 100%</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectProductionMode("standard_30s")}
            className={`p-3.5 rounded-xl border text-right transition flex items-center gap-3 cursor-pointer ${
              productionMode === "standard_30s"
                ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6] shadow-[0_0_20px_rgba(201,154,46,0.12)]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
            }`}
          >
            <Smartphone
              className={`w-5 h-5 shrink-0 ${productionMode === "standard_30s" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">تيك توك / ريلز (30ث سريع)</div>
              <div className="text-xs opacity-80" dir="ltr">
                9:16 • 58–74w • 150 WPM • Loop
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectProductionMode("youtube_long")}
            className={`p-3.5 rounded-xl border text-right transition flex items-center gap-3 cursor-pointer ${
              productionMode === "youtube_long"
                ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6] shadow-[0_0_20px_rgba(201,154,46,0.12)]"
                : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
            }`}
          >
            <MonitorPlay
              className={`w-5 h-5 shrink-0 ${productionMode === "youtube_long" ? "text-[#C99A2E]" : ""}`}
            />
            <div>
              <div className="font-bold text-sm">يوتيوب طويل (16:9)</div>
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
            const active =
              productionMode === "loop_shock_15s" ? p.value === 15 : durationPreset === p.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => {
                  setDurationPreset(p.value);
                  if (p.value === 15) selectProductionMode("loop_shock_15s");
                  else if (p.value >= 180) selectProductionMode("youtube_long");
                  else if (productionMode === "loop_shock_15s") selectProductionMode("standard_30s");
                }}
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
          {productionMode !== "loop_shock_15s" ? (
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
          ) : null}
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

      {/* Growth Weapons: Tone Intensity + Seamless Loop + Cliffhanger */}
      <div className="p-3.5 rounded-xl bg-[#0A0A0A] border border-white/10 space-y-3.5">
        <div className="space-y-2">
          <label className="text-xs sm:text-sm font-semibold text-[#F3EFE6]/90 flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-[#B91C1C]" />
            <span>أسلوب الطرح النفسي (النخبة والجدل)</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setToneIntensity("sharp")}
              className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                toneIntensity === "sharp"
                  ? "bg-[#B91C1C]/20 border-[#C99A2E] text-[#F3EFE6]"
                  : "bg-[#141311] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
              }`}
            >
              <div className="font-bold text-xs sm:text-sm">حاد ومستفز فكرياً — موصى به للشورتس</div>
              <div className="text-[11px] opacity-80">نخبة واعية ضد القطيع + قانون كانينغهام للتعليقات</div>
            </button>

            <button
              type="button"
              onClick={() => setToneIntensity("balanced")}
              className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                toneIntensity === "balanced"
                  ? "bg-[#C99A2E]/15 border-[#C99A2E] text-[#F3EFE6]"
                  : "bg-[#141311] border-white/10 text-[#A3A3A3] hover:border-[#C99A2E]/40"
              }`}
            >
              <div className="font-bold text-xs sm:text-sm">متزن ووثائقي هادئ</div>
              <div className="text-[11px] opacity-80">طرح تحليلي رصين مناسب للحلقات الطويلة</div>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-white/10">
          {platform === "tiktok" ? (
            <label className="flex items-center gap-2 text-xs font-semibold text-[#F3EFE6]/90 cursor-pointer">
              <input
                type="checkbox"
                checked={seamlessLoop}
                onChange={(e) => setSeamlessLoop(e.target.checked)}
                className="accent-[#C99A2E] w-4 h-4"
              />
              <span>
                حلقة لانهائية بلا توقف (Seamless Loop — مفعّل تلقائياً في 9:16)
              </span>
            </label>
          ) : (
            <span className="text-[11px] text-[#A3A3A3]">يدعم نظام الفصول والختام الوثائقي (16:9)</span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#F3EFE6]/90 cursor-pointer">
              <input
                type="checkbox"
                checked={cliffhangerEnabled}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCliffhangerEnabled(next);
                  if (!next) setCliffhangerRefFile(null);
                  else if (priorNumberedDossiers.length > 0 && cliffhangerRefFile === null) {
                    setCliffhangerRefFile(priorNumberedDossiers[0].fileNumber);
                  }
                }}
                className="accent-[#C99A2E] w-4 h-4"
              />
              <Link2 className="w-3.5 h-3.5 text-[#C99A2E]" />
              <span>ربط متسلسل (Cliffhanger)</span>
            </label>

            {cliffhangerEnabled && priorNumberedDossiers.length > 0 ? (
              <select
                value={cliffhangerRefFile ?? ""}
                onChange={(e) => setCliffhangerRefFile(e.target.value ? Number(e.target.value) : null)}
                className="h-8 px-2 rounded-lg bg-[#141311] border border-[#C99A2E]/40 text-xs text-[#C99A2E] focus:outline-none"
              >
                <option value="">اختيار تلقائي لملف مرتبط</option>
                {priorNumberedDossiers.slice(0, 12).map((d) => (
                  <option key={d.id} value={d.fileNumber}>
                    {formatDossierBadge(d.fileNumber)} — {d.title.slice(0, 30)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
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
