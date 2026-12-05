import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Scissors,
  Sparkles,
} from "lucide-react";
import { checkWordParity, stripHeavyDiacritics } from "../lib/arabic";
import { resolveJuryDecision } from "../lib/factory";
import { JuryDecisionBadge } from "./JuryDecisionBadge";
import { PublishKitPanel, resolvePublishKit } from "./PublishKitPanel";
import type { Episode, SceneSpec, ScriptJson } from "../types";

interface ScriptEditorProps {
  episode: Episode;
  busy: boolean;
  extractingShorts?: boolean;
  childShorts?: Episode[];
  onSaveDraft: (patch: {
    title: string;
    cover_headline: string;
    caption: string;
    pinned_comment: string;
    script_json: ScriptJson;
  }) => Promise<void>;
  onApproveAndRender: (patch: {
    title: string;
    cover_headline: string;
    caption: string;
    pinned_comment: string;
    script_json: ScriptJson;
  }) => Promise<void>;
  onExtractShorts?: () => void;
  onSelectEpisode?: (id: string) => void;
}

export const ScriptEditor: React.FC<ScriptEditorProps> = ({
  episode,
  busy,
  extractingShorts = false,
  childShorts = [],
  onSaveDraft,
  onApproveAndRender,
  onExtractShorts,
  onSelectEpisode,
}) => {
  const initialKit = resolvePublishKit(episode);
  const [title, setTitle] = useState(initialKit.title || "");
  const [coverHeadline, setCoverHeadline] = useState(
    episode.cover_headline || initialKit.cover_text_a || episode.title || "",
  );
  const [coverBHeadline, setCoverBHeadline] = useState(
    episode.script_json?.cover_b_headline || initialKit.cover_text_b || "",
  );
  const [caption, setCaption] = useState(initialKit.caption || "");
  const [pinnedComment, setPinnedComment] = useState(initialKit.pinned_comment || "");
  const [scenes, setScenes] = useState<SceneSpec[]>(episode.script_json?.scenes || []);

  useEffect(() => {
    const nextKit = resolvePublishKit(episode);
    setTitle(nextKit.title || "");
    setCoverHeadline(episode.cover_headline || nextKit.cover_text_a || episode.title || "");
    setCoverBHeadline(episode.script_json?.cover_b_headline || nextKit.cover_text_b || "");
    setCaption(nextKit.caption || "");
    setPinnedComment(nextKit.pinned_comment || "");
    setScenes(episode.script_json?.scenes || []);
  }, [
    episode.id,
    episode.title,
    episode.cover_headline,
    episode.caption,
    episode.pinned_comment,
    episode.publish_kit,
    episode.script_json,
  ]);

  const updateSceneField = (idx: number, patch: Partial<SceneSpec>) => {
    setScenes((prev) =>
      prev.map((sc, i) => {
        if (i !== idx) return sc;
        const next = { ...sc, ...patch };
        if (patch.displayText !== undefined) next.narration = patch.displayText;
        if (patch.narration !== undefined) next.displayText = patch.narration;
        if (patch.spokenText !== undefined) next.narration_tashkeel = patch.spokenText;
        if (patch.narration_tashkeel !== undefined) next.spokenText = patch.narration_tashkeel;
        return next;
      }),
    );
  };

  const syncDisplayFromSpoken = (idx: number) => {
    const sc = scenes[idx];
    if (!sc) return;
    const clean = stripHeavyDiacritics(sc.narration_tashkeel || sc.spokenText);
    updateSceneField(idx, { displayText: clean, narration: clean });
  };

  const buildPatch = () => {
    const cleanCoverA = stripHeavyDiacritics(coverHeadline || title);
    const cleanCoverB = stripHeavyDiacritics(coverBHeadline || cleanCoverA);
    const cleanTitle = stripHeavyDiacritics(title);
    const publishKit = {
      title: cleanTitle,
      cover_text_a: cleanCoverA,
      cover_text_b: cleanCoverB,
      caption,
      pinned_comment: pinnedComment,
    };
    const nextScript: ScriptJson = {
      ...(episode.script_json || { slug: episode.slug, scenes: [] }),
      slug: episode.slug,
      platform: episode.platform,
      targetDurationSec: episode.target_duration_sec,
      title: cleanTitle,
      coverHeadline: cleanCoverA,
      cover_a_headline: cleanCoverA,
      cover_b_headline: cleanCoverB,
      postKit: {
        ...(episode.script_json?.postKit || {}),
        caption,
        pinnedComment,
      },
      publish_kit: publishKit,
      scenes,
    };
    return {
      title: cleanTitle,
      cover_headline: cleanCoverA,
      caption,
      pinned_comment: pinnedComment,
      script_json: nextScript,
    };
  };

  const mismatchCount = scenes.filter(
    (sc) => !checkWordParity(sc.displayText, sc.spokenText).matched,
  ).length;
  const jury = resolveJuryDecision(episode);

  return (
    <div className="bg-[#141311] border border-[#C99A2E]/40 rounded-2xl p-4 sm:p-6 space-y-6 shadow-xl">
      {jury ? <JuryDecisionBadge jury={jury} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C99A2E]/20 pb-4">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-5 h-5 text-[#C99A2E]" />
          <div>
            <h2 className="font-display text-xl font-bold text-[#F3EFE6]">
              مراجعة وتعديل السكربت
            </h2>
            <p className="text-xs text-[#A3A3A3]">
              {scenes.length} مشاهد • عدّل النصوص ثم اعتمد لبدء المونتاج بالصوت الوثائقي الاحترافي
            </p>
          </div>
        </div>

        <span
          className={`px-3 py-1 rounded-full text-xs font-bold border ${
            mismatchCount === 0
              ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
              : "bg-amber-950/60 border-amber-500/40 text-amber-200"
          }`}
        >
          {mismatchCount === 0
            ? "تطابق الكلمات 1:1 جاهز ✓"
            : `${mismatchCount} مشهد يحتاج مزامنة الكلمات`}
        </span>
      </div>

      {/* One Book = Full Campaign on YouTube draft */}
      {episode.platform === "youtube" && scenes.length > 0 && onExtractShorts ? (
        <div className="p-3.5 rounded-xl bg-gradient-to-l from-[#B91C1C]/15 via-[#141311] to-[#C99A2E]/15 border border-[#C99A2E]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs sm:text-sm font-bold text-[#F3EFE6]">
              حملة الكتاب الكاملة (16:9 → 3 مقاطع 9:16)
            </div>
            <div className="text-[11px] text-[#A3A3A3]">
              حوّل هذا السكربت إلى 3 مقاطع تيك توك/شورتس منفصلة جاهزة للمراجعة والرندر.
            </div>
          </div>
          <button
            type="button"
            disabled={busy || extractingShorts}
            onClick={onExtractShorts}
            className="h-10 px-4 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-xs flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {extractingShorts ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>جاري الاستخراج...</span>
              </>
            ) : (
              <>
                <Scissors className="w-3.5 h-3.5" />
                <span>استخراج 3 مقاطع قصيرة (تيك توك / شورتس)</span>
              </>
            )}
          </button>
        </div>
      ) : null}

      {childShorts.length > 0 && onSelectEpisode ? (
        <div className="p-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/25 flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#C99A2E] flex items-center gap-1">
            <Film className="w-3.5 h-3.5" />
            <span>المقاطع المستخرجة:</span>
          </span>
          {childShorts.map((shortEp, i) => (
            <button
              key={shortEp.id}
              type="button"
              onClick={() => onSelectEpisode(shortEp.id)}
              className="px-2.5 py-1 rounded-lg bg-[#141311] border border-white/15 hover:border-[#C99A2E] text-xs text-[#F3EFE6] cursor-pointer"
            >
              مقطع #{shortEp.script_json?.extractIndex || i + 1}: {shortEp.title || "..."}
            </button>
          ))}
        </div>
      ) : null}

      {/* Metadata Fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="block text-sm font-semibold text-[#F3EFE6]/90">عنوان الحلقة</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] focus:outline-none focus:border-[#C99A2E]"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-sm font-semibold text-[#F3EFE6]/90">
              نص الغلاف A (خطاف الخسارة)
            </label>
            <span className="text-[11px] text-[#A3A3A3]">3–5 كلمات حادة</span>
          </div>
          <input
            type="text"
            value={coverHeadline}
            onChange={(e) => setCoverHeadline(e.target.value)}
            className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#C99A2E] font-bold focus:outline-none focus:border-[#C99A2E]"
          />
        </div>

        <div className="space-y-1.5 md:col-span-2">
          <div className="flex items-center justify-between">
            <label className="text-sm font-semibold text-[#F3EFE6]/90">
              نص الغلاف B (خطاف الفضول مع الكتاب)
            </label>
            <span className="text-[11px] text-[#A3A3A3]">يظهر بجانب غلاف الكتاب الحقيقي</span>
          </div>
          <input
            type="text"
            value={coverBHeadline}
            onChange={(e) => setCoverBHeadline(e.target.value)}
            className="w-full h-11 px-3.5 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] font-semibold focus:outline-none focus:border-[#C99A2E]"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-sm font-semibold text-[#F3EFE6]/90">
            الوصف والهاشتاقات (Caption)
          </label>
          <textarea
            rows={3}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-sm leading-relaxed focus:outline-none focus:border-[#C99A2E]"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-sm font-semibold text-[#F3EFE6]/90">
            التعليق المثبت (Pinned Comment)
          </label>
          <textarea
            rows={3}
            value={pinnedComment}
            onChange={(e) => setPinnedComment(e.target.value)}
            className="w-full p-3 rounded-xl bg-[#0A0A0A] border border-[#C99A2E]/30 text-[#F3EFE6] text-sm leading-relaxed focus:outline-none focus:border-[#C99A2E]"
          />
        </div>
      </div>

      {/* Live Ready-to-Publish Kit Panel */}
      <PublishKitPanel
        episode={{
          ...episode,
          title,
          cover_headline: coverHeadline,
          caption,
          pinned_comment: pinnedComment,
          publish_kit: {
            title,
            cover_text_a: coverHeadline,
            cover_text_b: coverBHeadline,
            caption,
            pinned_comment: pinnedComment,
          },
          script_json: {
            ...(episode.script_json || { slug: episode.slug, scenes }),
            cover_a_headline: coverHeadline,
            cover_b_headline: coverBHeadline,
            publish_kit: {
              title,
              cover_text_a: coverHeadline,
              cover_text_b: coverBHeadline,
              caption,
              pinned_comment: pinnedComment,
            },
          },
        }}
      />

      {/* Scenes List */}
      <div className="space-y-4">
        <h3 className="font-bold text-base text-[#C99A2E]">المشاهد ({scenes.length})</h3>

        <div className="space-y-3.5">
          {scenes.map((scene, idx) => {
            const parity = checkWordParity(scene.displayText, scene.spokenText);
            return (
              <div
                key={scene.id || idx}
                className="p-4 rounded-xl bg-[#0A0A0A] border border-white/10 hover:border-[#C99A2E]/35 transition space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className="px-2.5 py-0.5 rounded-md bg-[#C99A2E]/15 border border-[#C99A2E]/40 text-xs font-bold text-[#C99A2E]"
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span dir="ltr" className="text-xs text-[#A3A3A3] font-mono">
                      {scene.template ? `${scene.template} (${scene.archetype || "Scene"})` : scene.archetype || "Scene"}
                    </span>
                    {scene.chapterTitle ? (
                      <span className="text-xs px-2 py-0.5 rounded bg-[#B91C1C]/20 text-[#F3EFE6] border border-[#B91C1C]/40">
                        {scene.chapterTitle}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs flex items-center gap-1 ${
                        parity.matched ? "text-emerald-400" : "text-amber-300"
                      }`}
                    >
                      {parity.matched ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{parity.displayCount} كلمة ✓</span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>
                            المعروض {parity.displayCount} / المنطوق {parity.spokenCount}
                          </span>
                        </>
                      )}
                    </span>

                    {!parity.matched ? (
                      <button
                        type="button"
                        onClick={() => syncDisplayFromSpoken(idx)}
                        className="px-2.5 py-1 rounded-lg bg-[#C99A2E]/20 text-[#C99A2E] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>مزامنة</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {episode.platform === "youtube" ? (
                  <div className="space-y-1">
                    <label className="text-xs text-[#A3A3A3]">عنوان الفصل (YouTube Chapter)</label>
                    <input
                      type="text"
                      value={scene.chapterTitle || ""}
                      onChange={(e) => updateSceneField(idx, { chapterTitle: e.target.value })}
                      placeholder="مثال: الفصل الأول: جذور الفكرة"
                      className="w-full h-9 px-3 rounded-lg bg-[#141311] border border-white/10 text-sm text-[#C99A2E] focus:outline-none focus:border-[#C99A2E]"
                    />
                  </div>
                ) : null}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs text-[#A3A3A3]">النص المعروض على الشاشة (narration)</label>
                    <textarea
                      rows={2}
                      value={scene.narration || scene.displayText}
                      onChange={(e) => updateSceneField(idx, { displayText: e.target.value, narration: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-[#141311] border border-white/10 text-sm text-[#F3EFE6] leading-relaxed focus:outline-none focus:border-[#C99A2E]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-[#A3A3A3]">
                      النص المنطوق بالتشكيل الكامل (narration_tashkeel)
                    </label>
                    <textarea
                      rows={2}
                      value={scene.narration_tashkeel || scene.spokenText}
                      onChange={(e) =>
                        updateSceneField(idx, {
                          spokenText: e.target.value,
                          narration_tashkeel: e.target.value,
                        })
                      }
                      className="w-full p-2.5 rounded-lg bg-[#141311] border border-white/10 text-sm text-[#F3EFE6]/90 leading-relaxed focus:outline-none focus:border-[#C99A2E]"
                    />
                  </div>
                </div>

                {scene.hookHeadline !== undefined ? (
                  <div className="space-y-1">
                    <label className="text-xs text-[#A3A3A3]">عنوان بطاقة الخطاف (Hook)</label>
                    <input
                      type="text"
                      value={scene.hookHeadline}
                      onChange={(e) => updateSceneField(idx, { hookHeadline: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg bg-[#141311] border border-white/10 text-sm text-[#F3EFE6] focus:outline-none focus:border-[#C99A2E]"
                    />
                  </div>
                ) : null}

                {scene.template === "pause_dossier" || scene.dossier_items?.length || scene.margin_note !== undefined ? (
                  <div className="p-3 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/40 space-y-2">
                    <div className="text-xs font-bold text-[#C99A2E]">
                      بطاقة التوقّف والقراءة (Pause-Bait Dossier)
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] text-[#A3A3A3]">
                          بنود الملف السري (سطر لكل بند — 4 إلى 5 بنود)
                        </label>
                        <textarea
                          rows={4}
                          value={(scene.dossier_items || []).join("\n")}
                          onChange={(e) =>
                            updateSceneField(idx, {
                              dossier_items: e.target.value
                                .split("\n")
                                .map((l) => l.trim())
                                .filter(Boolean)
                                .slice(0, 5),
                            })
                          }
                          className="w-full p-2 rounded-lg bg-[#141311] border border-white/10 text-xs text-[#F3EFE6] leading-relaxed focus:outline-none focus:border-[#C99A2E]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-[#A3A3A3]">
                          ملاحظة الهامش الحمراء (Margin Note)
                        </label>
                        <input
                          type="text"
                          value={scene.margin_note || ""}
                          onChange={(e) => updateSceneField(idx, { margin_note: e.target.value })}
                          placeholder="مثال: البند الثالث يكشف الحقيقة الصامتة"
                          className="w-full h-9 px-3 rounded-lg bg-[#141311] border border-[#B91C1C]/45 text-xs text-red-200 focus:outline-none focus:border-[#C99A2E]"
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Action Footer */}
      <div className="sticky bottom-3 z-20 p-3 rounded-2xl bg-[#0A0A0A]/95 border border-[#C99A2E]/40 backdrop-blur-md flex flex-col sm:flex-row gap-3 shadow-2xl">
        <button
          type="button"
          disabled={busy}
          onClick={() => onSaveDraft(buildPatch())}
          className="h-12 px-5 rounded-xl bg-[#141311] border border-[#C99A2E]/45 text-[#F3EFE6] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#1e1c19] disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-4 h-4 text-[#C99A2E]" />
          <span>حفظ التعديلات</span>
        </button>

        <button
          type="button"
          disabled={busy || scenes.length === 0}
          onClick={() => onApproveAndRender(buildPatch())}
          className="flex-1 h-12 px-6 rounded-xl bg-gradient-to-l from-[#B91C1C] via-[#C99A2E] to-[#C99A2E] text-[#0A0A0A] font-extrabold text-base flex items-center justify-center gap-2 hover:brightness-110 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
        >
          <Play className="w-5 h-5 fill-current" />
          <span>{busy ? "جاري تشغيل الرندر..." : "اعتمد وابدأ الرندر"}</span>
        </button>
      </div>
    </div>
  );
};
