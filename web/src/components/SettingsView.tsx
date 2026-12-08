import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mic,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { formatNetworkErrorAr } from "../lib/arabic";
import { saveStudioSettingsSafe } from "../lib/factory";
import { saveGitHubSettings, testGitHubConnection } from "../lib/github";
import { supabase } from "../lib/supabase";
import { safeReadJsonResponse } from "../lib/http";
import type {
  GitHubSettings,
  StudioSettings,
  ToneIntensity,
  VoiceEnginePreference,
} from "../types";

interface SettingsViewProps {
  githubSettings: GitHubSettings;
  studioSettings: StudioSettings;
  userEmail?: string;
  onSaveGitHub: (next: GitHubSettings) => void;
  onSaveStudio: (next: StudioSettings) => void;
  onSignOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  githubSettings,
  studioSettings,
  userEmail,
  onSaveGitHub,
  onSaveStudio,
  onSignOut,
}) => {
  const [studioDraft, setStudioDraft] = useState<StudioSettings>(studioSettings);
  const [savingStudio, setSavingStudio] = useState(false);
  const [studioMsg, setStudioMsg] = useState<string | null>(null);

  const [ghDraft, setGhDraft] = useState<GitHubSettings>(githubSettings);
  const [showPat, setShowPat] = useState(false);
  const [testingGh, setTestingGh] = useState(false);
  const [ghMsg, setGhMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [capabilities, setCapabilities] = useState<Record<string, boolean> | null>(null);

  useEffect(() => {
    setStudioDraft(studioSettings);
  }, [studioSettings]);

  useEffect(() => {
    setGhDraft(githubSettings);
  }, [githubSettings]);

  useEffect(() => {
    fetch("/api/analytics-sync")
      .then((r) => (r.ok ? safeReadJsonResponse<{ ok?: boolean; capabilities?: Record<string, boolean> }>(r, "/api/analytics-sync") : null))
      .then((j) => {
        if (j?.ok && j.capabilities) setCapabilities(j.capabilities);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleSaveStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStudio(true);
    setStudioMsg(null);
    try {
      const saved = await saveStudioSettingsSafe(supabase, studioDraft);
      setStudioDraft(saved);
      onSaveStudio(saved);
      setStudioMsg("تم حفظ تفضيلات القناة والطيار الآلي بنجاح ✓");
    } finally {
      setSavingStudio(false);
    }
  };

  const handleSaveGitHub = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = saveGitHubSettings(ghDraft);
    setGhDraft(cleaned);
    onSaveGitHub(cleaned);
    setGhMsg({ ok: true, text: "تم حفظ إعدادات GitHub محلياً بنجاح ✓" });
  };

  const handleTestGitHub = async () => {
    setTestingGh(true);
    setGhMsg(null);
    try {
      await testGitHubConnection(ghDraft);
      setGhMsg({ ok: true, text: "الاتصال بـ GitHub Actions سليم وجاهز ✓" });
    } catch (err) {
      setGhMsg({ ok: false, text: formatNetworkErrorAr(err, "فشل اختبار الاتصال") });
    } finally {
      setTestingGh(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#141311] border border-[#C99A2E]/35 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F3EFE6] flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#C99A2E]" />
              <span>إعدادات القناة والطيار الآلي</span>
            </h2>
            <p className="text-xs text-[#A3A3A3]">
              تعديل معرّف القناة (يُطبع تلقائياً على الأغلفة وخاتمة الفيديو وعدّة النشر) وتفضيلات التشغيل الذاتي.
            </p>
          </div>
          {userEmail ? (
            <span dir="ltr" className="text-xs text-[#A3A3A3] font-mono">
              {userEmail}
            </span>
          ) : null}
        </div>

        <form onSubmit={(e) => void handleSaveStudio(e)} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                معرّف القناة (@Handle في العلامة المائية والخاتمة)
              </label>
              <input
                type="text"
                dir="ltr"
                value={studioDraft.channel_handle}
                onChange={(e) =>
                  setStudioDraft((p) => ({ ...p, channel_handle: e.target.value }))
                }
                placeholder="@.athar953"
                className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                معرّف قناة YouTube (اختياري للمزامنة عبر API)
              </label>
              <input
                type="text"
                dir="ltr"
                value={studioDraft.analytics_config?.youtube_channel_id || ""}
                onChange={(e) =>
                  setStudioDraft((p) => ({
                    ...p,
                    analytics_config: {
                      ...p.analytics_config,
                      youtube_channel_id: e.target.value,
                    },
                  }))
                }
                placeholder="UC... أو اتركه فارغاً لاستخدام الـ Handle"
                className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none font-mono"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0A0A0A] border border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-[#F3EFE6] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#C99A2E]" />
                <span>إرسال الرندر تلقائياً بعد قرار لجنة المحللين (افتراضي: مفعّل)</span>
              </div>
              <p className="text-xs text-[#A3A3A3]">
                عند التفعيل، يبدأ الرندر السحابي فور اعتماد اللجنة دون الحاجة لمراجعة يدوية.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={studioDraft.autopilot_auto_render}
                onChange={(e) =>
                  setStudioDraft((p) => ({ ...p, autopilot_auto_render: e.target.checked }))
                }
                className="w-5 h-5 accent-[#C99A2E]"
              />
              <span className="text-xs font-bold text-[#C99A2E]">
                {studioDraft.autopilot_auto_render ? "مفعّل" : "معطّل (مراجعة)"}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                نبرة الأسلوب الافتراضية للشورتس
              </label>
              <select
                value={studioDraft.analytics_config?.preferred_tone || "sharp"}
                onChange={(e) =>
                  setStudioDraft((p) => ({
                    ...p,
                    analytics_config: {
                      ...p.analytics_config,
                      preferred_tone: e.target.value as ToneIntensity,
                    },
                  }))
                }
                className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
              >
                <option value="sharp">حدة نفسية واستفزاز نخبوي (موصى به)</option>
                <option value="balanced">وثائقي تحليلي متزن</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#F3EFE6]">
                قواعد النبرة الخاصة للقناة (اختياري)
              </label>
              <input
                type="text"
                value={studioDraft.analytics_config?.custom_tone_notes || ""}
                onChange={(e) =>
                  setStudioDraft((p) => ({
                    ...p,
                    analytics_config: {
                      ...p.analytics_config,
                      custom_tone_notes: e.target.value,
                    },
                  }))
                }
                placeholder="مثال: تجنّب الوعظ المباشر، ركّز على مواقف بيئة العمل"
                className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
              />
            </div>
          </div>

          {/* Human Documentary Voice Engine Settings */}
          <div className="p-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-[#F3EFE6] flex items-center gap-2">
                  <Mic className="w-4 h-4 text-[#C99A2E]" />
                  <span>محرك الصوت الوثائقي البشري (Human Voice Engine)</span>
                </div>
                <p className="text-xs text-[#A3A3A3]">
                  تشكيل عربي كامل + معالجة استوديو FFmpeg + خلفية صوتية سينمائية داكنة (-25dB).
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-[#C99A2E]/15 border border-[#C99A2E]/45 text-[#C99A2E]">
                {(studioDraft.analytics_config?.voice_engine || "auto") === "auto"
                  ? capabilities?.elevenlabs
                    ? "النشط: Tier 1 • ElevenLabs (تلقائي)"
                    : capabilities?.gemini
                      ? "تلقائي: ElevenLabs (Secrets) ← Gemini TTS ← Edge الحامد"
                      : "تلقائي: ElevenLabs ← Gemini TTS ← Edge الحامد"
                  : studioDraft.analytics_config?.voice_engine === "elevenlabs"
                    ? "المحدد: Tier 1 • ElevenLabs Multilingual v2"
                    : studioDraft.analytics_config?.voice_engine === "gemini"
                      ? "المحدد: Tier 2 • Gemini Native Audio TTS"
                      : "المحدد: Tier 3 • Tuned Edge TTS (ar-SA-HamedNeural)"}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#F3EFE6]">
                  أولوية محرك الصوت (Voice Engine Tier)
                </label>
                <select
                  value={studioDraft.analytics_config?.voice_engine || "auto"}
                  onChange={(e) =>
                    setStudioDraft((p) => ({
                      ...p,
                      analytics_config: {
                        ...p.analytics_config,
                        voice_engine: e.target.value as VoiceEnginePreference,
                      },
                    }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
                >
                  <option value="auto">تلقائي — الأعلى جودة (ElevenLabs ← Gemini TTS ← Edge الحامد)</option>
                  <option value="elevenlabs">Tier 1: ElevenLabs (eleven_multilingual_v2)</option>
                  <option value="gemini">Tier 2: Gemini Native Audio TTS (gemini-2.5-flash-preview-tts)</option>
                  <option value="edge">Tier 3: Edge الوثائقي الموزون (مجاني 100%)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#F3EFE6]">
                  صوت ElevenLabs (ELEVENLABS_VOICE_ID)
                </label>
                <div className="flex gap-2">
                  <select
                    value={
                      ["", "pNInz6obpgDQGcFmaJgB", "onwK4e9ZLuTAKqWW03F9", "JBFqnCBsd6RMkjVDRZzb"].includes(
                        studioDraft.analytics_config?.elevenlabs_voice_id || "",
                      )
                        ? studioDraft.analytics_config?.elevenlabs_voice_id || ""
                        : "__custom__"
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v !== "__custom__") {
                        setStudioDraft((p) => ({
                          ...p,
                          analytics_config: { ...p.analytics_config, elevenlabs_voice_id: v },
                        }));
                      }
                    }}
                    className="w-1/2 h-11 px-3 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-xs text-[#F3EFE6] outline-none"
                  >
                    <option value="">من GitHub Secret / Adam افتراضي</option>
                    <option value="pNInz6obpgDQGcFmaJgB">Adam — عميق وثائقي</option>
                    <option value="onwK4e9ZLuTAKqWW03F9">Daniel — هادئ رخيم</option>
                    <option value="JBFqnCBsd6RMkjVDRZzb">George — سردي فخم</option>
                    <option value="__custom__">معرّف مخصص...</option>
                  </select>
                  <input
                    type="text"
                    dir="ltr"
                    value={studioDraft.analytics_config?.elevenlabs_voice_id || ""}
                    onChange={(e) =>
                      setStudioDraft((p) => ({
                        ...p,
                        analytics_config: {
                          ...p.analytics_config,
                          elevenlabs_voice_id: e.target.value,
                        },
                      }))
                    }
                    placeholder="pNInz6obpgDQGcFmaJgB"
                    className="w-1/2 h-11 px-3 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-xs text-[#F3EFE6] outline-none font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#F3EFE6]">
                  صوت Gemini Native TTS (الاحتياطي الثاني)
                </label>
                <select
                  value={studioDraft.analytics_config?.gemini_tts_voice || "Charon"}
                  onChange={(e) =>
                    setStudioDraft((p) => ({
                      ...p,
                      analytics_config: {
                        ...p.analytics_config,
                        gemini_tts_voice: e.target.value,
                      },
                    }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
                >
                  <option value="Charon">Charon — وثائقي عميق وهادئ (موصى به)</option>
                  <option value="Fenrir">Fenrir — جهوري حازم</option>
                  <option value="Orus">Orus — متزن رصين</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#F3EFE6]">
                  صوت Edge TTS الوثائقي (rate -7% • pitch -4Hz)
                </label>
                <select
                  value={studioDraft.analytics_config?.edge_tts_voice || "ar-SA-HamedNeural"}
                  onChange={(e) =>
                    setStudioDraft((p) => ({
                      ...p,
                      analytics_config: {
                        ...p.analytics_config,
                        edge_tts_voice: e.target.value,
                      },
                    }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl bg-[#141311] border border-white/15 focus:border-[#C99A2E] text-sm text-[#F3EFE6] outline-none"
                >
                  <option value="ar-SA-HamedNeural">ar-SA-HamedNeural — حامد (وثائقي عميق، افتراضي)</option>
                  <option value="ar-EG-ShakirNeural">ar-EG-ShakirNeural — شاكر (رصين)</option>
                  <option value="ar-AE-HamdanNeural">ar-AE-HamdanNeural — حمدان (هادئ)</option>
                  <option value="ar-JO-TaimNeural">ar-JO-TaimNeural — تيم (كلاسيكي)</option>
                </select>
              </div>
            </div>
          </div>

          {studioMsg ? (
            <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/45 text-xs text-emerald-200 font-semibold">
              {studioMsg}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={savingStudio}
            className="h-11 px-5 rounded-xl bg-[#C99A2E] hover:bg-[#d8a735] text-[#0A0A0A] font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>حفظ إعدادات القناة</span>
          </button>
        </form>
      </div>

      {/* Live API & Media Providers Status */}
      {capabilities ? (
        <div className="bg-[#141311] border border-white/10 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#C99A2E]">حالة مفاتيح الـ API على الخادم</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
            {[
              { key: "elevenlabs", label: "ElevenLabs Voice" },
              { key: "gemini", label: "Gemini AI / TTS" },
              { key: "unsplash", label: "Unsplash API" },
              { key: "pixabay", label: "Pixabay API" },
              { key: "pexels", label: "Pexels API" },
              { key: "youtubeApiKey", label: "YouTube Key" },
              { key: "youtubeOAuth", label: "YT OAuth" },
              { key: "tiktokToken", label: "TikTok Token" },
            ].map((item) => {
              const active = Boolean(capabilities[item.key]);
              return (
                <div
                  key={item.key}
                  className={`p-2.5 rounded-xl border text-center font-semibold ${
                    active
                      ? "bg-emerald-950/50 border-emerald-500/40 text-emerald-300"
                      : "bg-[#0A0A0A] border-white/10 text-[#A3A3A3]"
                  }`}
                >
                  {item.label}: {active ? "متصل ✓" : "غير مضبوط"}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* GitHub Cloud Render Config */}
      <div className="bg-[#141311] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-[#C99A2E]" />
            <h3 className="text-base font-bold text-[#F3EFE6]">ربط GitHub Cloud Actions</h3>
          </div>
          <span className="text-xs text-[#A3A3A3] flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[#C99A2E]" />
            <span>محفوظ محلياً على جهازك</span>
          </span>
        </div>

        <form onSubmit={handleSaveGitHub} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="block text-xs text-[#A3A3A3]">Owner</label>
              <input
                type="text"
                dir="ltr"
                value={ghDraft.owner}
                onChange={(e) => setGhDraft((p) => ({ ...p, owner: e.target.value }))}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-sm text-[#F3EFE6]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-[#A3A3A3]">Repo</label>
              <input
                type="text"
                dir="ltr"
                value={ghDraft.repo}
                onChange={(e) => setGhDraft((p) => ({ ...p, repo: e.target.value }))}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-sm text-[#F3EFE6]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-[#A3A3A3]">Branch</label>
              <input
                type="text"
                dir="ltr"
                value={ghDraft.branch}
                onChange={(e) => setGhDraft((p) => ({ ...p, branch: e.target.value }))}
                className="w-full h-10 px-3 rounded-xl bg-[#0A0A0A] border border-white/15 text-sm text-[#F3EFE6]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-[#A3A3A3]">GitHub Token (GITHUB_PAT)</label>
            <div className="relative">
              <input
                type={showPat ? "text" : "password"}
                dir="ltr"
                value={ghDraft.pat}
                onChange={(e) => setGhDraft((p) => ({ ...p, pat: e.target.value }))}
                placeholder="github_pat_..."
                className="w-full h-11 pl-11 pr-3.5 rounded-xl bg-[#0A0A0A] border border-white/15 text-sm text-[#F3EFE6]"
              />
              <button
                type="button"
                onClick={() => setShowPat((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A3A3A3] cursor-pointer"
              >
                {showPat ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {ghMsg ? (
            <div
              className={`p-3 rounded-xl border text-xs ${
                ghMsg.ok
                  ? "bg-emerald-950/60 border-emerald-500/45 text-emerald-200"
                  : "bg-[#B91C1C]/20 border-[#B91C1C] text-red-200"
              }`}
            >
              {ghMsg.text}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs cursor-pointer"
              >
                حفظ رمز GitHub
              </button>
              <button
                type="button"
                disabled={testingGh}
                onClick={() => void handleTestGitHub()}
                className="h-10 px-4 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{testingGh ? "جاري الاختبار..." : "اختبار الاتصال"}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onSignOut}
              className="h-10 px-4 rounded-xl border border-[#B91C1C]/50 text-xs font-bold text-[#FCA5A5] hover:bg-[#B91C1C]/15 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
