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
    fast_test_45s?: boolean;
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
  const [fastTest45s, setFastTest45s] = useState<boolean>(false);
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
    fastTest45s
      ? 45
      : productionMode === "loop_shock_15s"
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
      fast_test_45s: fastTest45s,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-[#111114] border border-white/[0.06] rounded-xl p-6 sm:p-7 space-y-6"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
        <div className="flex items-center gap-2.5">
          <Clapperboard className="w-4 h-4 text-[#8A8A93]" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#F4F4F5]">
              إنشاء حلقة جديدة
            </h2>
            <p className="text-xs text-[#8A8A93]">
              أنتج حلقة كاملة بصوت وثائقي ومونتاج الأرشيف مباشرة
            </p>
          </div>
        </div>
      </div>

      {!githubReady ? (
        <div className="p-3.5 rounded-lg bg-red-500/[0.08] border border-red-500/20 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-red-200/90">
            مطلوب ضبط مفتاح <span dir="ltr">GITHUB_PAT</span> مرة واحدة لتشغيل المحرك السحابي.
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3 py-1.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] font-semibold text-xs cursor-pointer transition-colors"
          >
            فتح الإعدادات الآن
          </button>
        </div>
      ) : null}

      {/* Production Mode & Platform Selector */}
      <div className="space-y-2.5">
        <label className="block text-xs font-medium text-[#F4F4F5]">نمط الإنتاج والأبعاد</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => selectProductionMode("loop_shock_15s")}
            className={`p-3.5 rounded-lg border text-right transition-colors flex items-center gap-3 cursor-pointer ${
              productionMode === "loop_shock_15s"
                ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
            }`}
          >
            <InfinityIcon className="w-4 h-4 shrink-0" />
            <div>
              <div className="font-medium text-xs sm:text-sm">صدمة 15 ثانية (حلقة لانهائية)</div>
              <div className="text-[11px] opacity-80">9:16 • 36–46 كلمة • 150 WPM • إعادة مشاهدة &gt; 100%</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectProductionMode("standard_30s")}
            className={`p-3.5 rounded-lg border text-right transition-colors flex items-center gap-3 cursor-pointer ${
              productionMode === "standard_30s"
                ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
            }`}
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            <div>
              <div className="font-medium text-xs sm:text-sm">تيك توك / ريلز (30ث سريع)</div>
              <div className="text-[11px] opacity-80" dir="ltr">
                9:16 • 58–74w • 150 WPM • Loop
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectProductionMode("youtube_long")}
            className={`p-3.5 rounded-lg border text-right transition-colors flex items-center gap-3 cursor-pointer ${
              productionMode === "youtube_long"
                ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
            }`}
          >
            <MonitorPlay className="w-4 h-4 shrink-0" />
            <div>
              <div className="font-medium text-xs sm:text-sm">يوتيوب طويل (16:9)</div>
              <div className="text-[11px] opacity-80" dir="ltr">
                16:9 • 1920×1080
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Duration Pills */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#8A8A93]" />
            <span>المدة المستهدفة</span>
          </label>
          <span className="text-xs text-[#8A8A93]">{resolvedDuration} ثانية</span>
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
                className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? "bg-[#F4F4F5] text-[#09090B] border-[#F4F4F5]"
                    : "bg-[#09090B]/70 text-[#8A8A93] border-white/[0.06] hover:bg-[#16161A] hover:text-[#F4F4F5]"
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
              className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                durationPreset === "custom"
                  ? "bg-[#F4F4F5] text-[#09090B] border-[#F4F4F5]"
                  : "bg-[#09090B]/70 text-[#8A8A93] border-white/[0.06] hover:bg-[#16161A] hover:text-[#F4F4F5]"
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
              className="w-28 h-10 px-3 rounded-lg bg-[#09090B] border border-white/[0.08] text-[#F4F4F5] text-center text-sm font-medium focus:outline-none focus:border-white/25"
            />
            <span className="text-xs text-[#8A8A93]">أدخل المدة بالثواني (من 15 إلى 600 ثانية)</span>
          </div>
        ) : null}
      </div>

      {/* Prompt / Book / Idea */}
      <div className="space-y-2.5">
        <label className="block text-xs font-medium text-[#F4F4F5]">
          فكرة الحلقة أو اسم الكتاب
        </label>
        <textarea
          rows={3}
          required
          value={userPrompt}
          onChange={(e) => setUserPrompt(e.target.value)}
          placeholder="مثال: اشرح ظاهرة التسويف النفسي ولماذا نؤجل مهامنا المهمة حسب كتاب أمة الدوبامين..."
          className="w-full p-3.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-sm text-[#F4F4F5] placeholder:text-[#8A8A93]/55 leading-relaxed focus:outline-none focus:border-white/25 transition-colors"
        />
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {IDEA_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setUserPrompt(chip)}
              className="text-xs px-2.5 py-1 rounded-lg bg-[#09090B]/70 border border-white/[0.06] text-[#8A8A93] hover:text-[#F4F4F5] hover:border-white/[0.14] transition-colors cursor-pointer"
            >
              + {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Mood Theme Selector */}
      <div className="space-y-2.5">
        <label className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-[#8A8A93]" />
          <span>مزاج الألوان</span>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {THEME_PRESETS.map((preset) => {
            const active = theme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setTheme(preset.id)}
                className={`p-3 rounded-lg border text-right transition-colors flex items-center gap-2.5 cursor-pointer ${
                  active
                    ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                    : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
                }`}
              >
                <span
                  className="w-5 h-5 rounded-full shrink-0 border border-white/15"
                  style={{
                    background: `linear-gradient(135deg, ${preset.swatchPrimary} 55%, ${preset.swatchSecondary} 55%)`,
                  }}
                />
                <div>
                  <div className="font-medium text-xs">{preset.label}</div>
                  <div className="text-[11px] opacity-80">{preset.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Growth Weapons: Tone Intensity + Seamless Loop + Cliffhanger */}
      <div className="p-4 rounded-lg bg-[#09090B]/60 border border-white/[0.06] space-y-4">
        <div className="space-y-2">
          <label className="text-xs font-medium text-[#F4F4F5] flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-[#8A8A93]" />
            <span>أسلوب الطرح النفسي</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setToneIntensity("sharp")}
              className={`p-3 rounded-lg border text-right transition-colors cursor-pointer ${
                toneIntensity === "sharp"
                  ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                  : "bg-[#111114] border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
              }`}
            >
              <div className="font-medium text-xs sm:text-sm">حاد ومستفز فكرياً — موصى به للشورتس</div>
              <div className="text-[11px] opacity-80">نخبة واعية ضد القطيع + قانون كانينغهام للتعليقات</div>
            </button>

            <button
              type="button"
              onClick={() => setToneIntensity("balanced")}
              className={`p-3 rounded-lg border text-right transition-colors cursor-pointer ${
                toneIntensity === "balanced"
                  ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                  : "bg-[#111114] border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
              }`}
            >
              <div className="font-medium text-xs sm:text-sm">متزن ووثائقي هادئ</div>
              <div className="text-[11px] opacity-80">طرح تحليلي رصين مناسب للحلقات الطويلة</div>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
          <label className="flex items-center gap-2 text-xs font-semibold text-[#F2D578] cursor-pointer">
            <input
              type="checkbox"
              checked={fastTest45s}
              onChange={(e) => setFastTest45s(e.target.checked)}
              className="accent-[#D4AF37] w-4 h-4 rounded"
            />
            <Zap className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>اختبار سريع (45 ثانية) — 10–12 لقطة مكثفة</span>
          </label>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
          {platform === "tiktok" ? (
            <label className="flex items-center gap-2 text-xs font-medium text-[#F4F4F5] cursor-pointer">
              <input
                type="checkbox"
                checked={seamlessLoop}
                onChange={(e) => setSeamlessLoop(e.target.checked)}
                className="accent-[#F4F4F5] w-4 h-4 rounded"
              />
              <span>
                حلقة لانهائية بلا توقف (مفعّل تلقائياً في 9:16)
              </span>
            </label>
          ) : (
            <span className="text-[11px] text-[#8A8A93]">يدعم نظام الفصول والختام الوثائقي (16:9)</span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-medium text-[#F4F4F5] cursor-pointer">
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
                className="accent-[#F4F4F5] w-4 h-4 rounded"
              />
              <Link2 className="w-3.5 h-3.5 text-[#8A8A93]" />
              <span>ربط متسلسل</span>
            </label>

            {cliffhangerEnabled && priorNumberedDossiers.length > 0 ? (
              <select
                value={cliffhangerRefFile ?? ""}
                onChange={(e) => setCliffhangerRefFile(e.target.value ? Number(e.target.value) : null)}
                className="h-8 px-2.5 rounded-lg bg-[#111114] border border-white/[0.08] text-xs text-[#F4F4F5] focus:outline-none"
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
      <div className="space-y-2.5">
        <label className="block text-xs font-medium text-[#F4F4F5]">أسلوب التنفيذ</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setMode("generate_script_only")}
            className={`p-3.5 rounded-lg border text-right flex items-center gap-3 transition-colors cursor-pointer ${
              mode === "generate_script_only"
                ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <div>
              <div className="font-medium text-xs sm:text-sm">مراجعة السكربت أولاً (5 ثوانٍ)</div>
              <div className="text-[11px] opacity-80">تعديل العنوان والمشاهد قبل الرندر</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode("full_auto")}
            className={`p-3.5 rounded-lg border text-right flex items-center gap-3 transition-colors cursor-pointer ${
              mode === "full_auto"
                ? "bg-white/[0.06] border-white/[0.16] text-[#F4F4F5]"
                : "bg-[#09090B]/70 border-white/[0.06] text-[#8A8A93] hover:bg-[#16161A] hover:text-[#F4F4F5]"
            }`}
          >
            <Zap className="w-4 h-4 shrink-0" />
            <div>
              <div className="font-medium text-xs sm:text-sm">إنتاج تلقائي كامل</div>
              <div className="text-[11px] opacity-80">سكربت + صوت + رندر مباشر</div>
            </div>
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting || !userPrompt.trim()}
        className="w-full h-11 rounded-lg bg-[#F4F4F5] hover:bg-white text-[#09090B] font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
      >
        <Sparkles className="w-4 h-4 stroke-[1.75]" />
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
