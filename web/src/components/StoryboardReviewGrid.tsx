import React, { useRef, useState } from "react";
import { Check, Film, Image as ImageIcon, Loader2, RefreshCw, Upload, X } from "lucide-react";
import { compressImageToJpegDataUrl, deriveBookFolderInfo } from "../lib/factory";
import { supabase } from "../lib/supabase";
import type { Episode, SceneOverridePayload, StoryboardEntry } from "../types";

export interface StoryboardReviewGridProps {
  episode: Episode;
  entries: StoryboardEntry[];
  busy?: boolean;
  onSaveOverride: (override: SceneOverridePayload) => Promise<void>;
}

const MODE_LABELS_AR: Record<string, { label: string; cls: string }> = {
  cutout_prop: {
    label: "قطع كولاج PNG",
    cls: "bg-[#D4AF37]/18 text-[#F2D578] border-[#D4AF37]/45",
  },
  broll_video: {
    label: "فيديو B-Roll",
    cls: "bg-[#C62828]/22 text-[#FF9B9B] border-[#C62828]/50",
  },
  editorial_scene: {
    label: "مشهد تحريري",
    cls: "bg-white/[0.08] text-[#F2EFE9] border-white/[0.16]",
  },
  archival_person: {
    label: "أرشيف تاريخي",
    cls: "bg-[#D4AF37]/14 text-[#F2EFE9] border-[#D4AF37]/35",
  },
};

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

async function uploadCustomSceneMedia(episode: Episode, sceneIdx: number, file: File): Promise<{ url: string; type: "image" | "video" }> {
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);
  const mediaType: "image" | "video" = isVideo ? "video" : "image";
  const { bookSlug } = deriveBookFolderInfo(episode);
  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
  const storagePath = `episodes/${bookSlug}/${episode.id}/overrides/scene-${sceneIdx + 1}-${Date.now()}-${cleanName}`;

  if (supabase) {
    try {
      const { error } = await supabase.storage.from("athar-outputs").upload(storagePath, file, {
        upsert: true,
        contentType: file.type || (isVideo ? "video/mp4" : "image/jpeg"),
      });
      if (!error) {
        const { data } = supabase.storage.from("athar-outputs").getPublicUrl(storagePath);
        if (data?.publicUrl) {
          return { url: data.publicUrl, type: mediaType };
        }
      }
    } catch {
      // fall through cleanly to data URL for images
    }
  }

  if (isVideo) {
    throw new Error("رفع الفيديو المخصص يتطلب تفعيل Supabase Storage (athar-outputs). يمكنك رفع صورة أو لصق رابط الفيديو.");
  }
  const dataUrl = await compressImageToJpegDataUrl(file, 1280, 0.85);
  return { url: dataUrl, type: "image" };
}

/**
 * Interactive Director Storyboard Review Gate inside the Draft Card UI:
 * - Shows every scene thumbnail / cutout / B-roll preview, timestamp range, mode badge & Arabic line
 * - Control 1: «تبديل اللقطة» (edit `literal_prop_prompt` or `broll_query` & queue regeneration)
 * - Control 2: «رفع لقطة مخصصة» (upload image or short 5-second hook video clip via Supabase Storage)
 */
export const StoryboardReviewGrid: React.FC<StoryboardReviewGridProps> = ({
  episode,
  entries,
  busy = false,
  onSaveOverride,
}) => {
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [queryDraft, setQueryDraft] = useState("");
  const [savingIdx, setSavingIdx] = useState<number | null>(null);
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedBadges, setSavedBadges] = useState<Record<number, string>>({});
  const fileInputsRef = useRef<Record<number, HTMLInputElement | null>>({});

  if (!entries.length) return null;

  const openSwapEditor = (entry: StoryboardEntry) => {
    setLocalError(null);
    setEditingIdx(entry.scene_index);
    setPromptDraft(entry.literal_prop_prompt || "");
    setQueryDraft(entry.broll_query || "");
  };

  const handleSaveSwap = async (entry: StoryboardEntry) => {
    setSavingIdx(entry.scene_index);
    setLocalError(null);
    try {
      await onSaveOverride({
        scene_index: entry.scene_index,
        scene_id: entry.scene_id,
        literal_prop_prompt: promptDraft.trim(),
        broll_query: queryDraft.trim(),
        regenerate_requested: true,
      });
      setSavedBadges((prev) => ({ ...prev, [entry.scene_index]: "تم حفظ طلب التبديل" }));
      setEditingIdx(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "تعذر حفظ تعديل اللقطة.");
    } finally {
      setSavingIdx(null);
    }
  };

  const handleUploadFile = async (entry: StoryboardEntry, file: File) => {
    setUploadingIdx(entry.scene_index);
    setLocalError(null);
    try {
      const uploaded = await uploadCustomSceneMedia(episode, entry.scene_index, file);
      await onSaveOverride({
        scene_index: entry.scene_index,
        scene_id: entry.scene_id,
        custom_override_url: uploaded.url,
        custom_override_type: uploaded.type,
      });
      setSavedBadges((prev) => ({
        ...prev,
        [entry.scene_index]: uploaded.type === "video" ? "تم رفع فيديو مخصص" : "تم رفع صورة مخصصة",
      }));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "تعذر رفع اللقطة المخصصة.");
    } finally {
      setUploadingIdx(null);
    }
  };

  return (
    <div className="space-y-3" data-role="storyboard-review-grid">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-[#F2EFE9] inline-flex items-center gap-2">
          <Film className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>مراجعة الستوري بورد التفاعلي ({entries.length} لقطة)</span>
        </div>
        <span className="text-[11px] text-[#8E939C]">
          بدّل وصف أي لقطة أو ارفع صورة/فيديو مخصص قبل «اعتماد ورندر»
        </span>
      </div>

      {localError ? (
        <div className="p-2.5 rounded-lg bg-[#C62828]/15 border border-[#C62828]/45 text-[11px] text-[#FFB4B4]">
          {localError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[480px] overflow-y-auto pr-1 athar-scrollbar">
        {entries.map((entry) => {
          const modeInfo = MODE_LABELS_AR[entry.visual_mode] || MODE_LABELS_AR.editorial_scene;
          const accentColor = entry.collage_accent === "crimson" ? "#C62828" : "#D4AF37";
          const isEditing = editingIdx === entry.scene_index;
          const isSaving = savingIdx === entry.scene_index;
          const isUploading = uploadingIdx === entry.scene_index;
          const customVideo =
            entry.custom_override_url &&
            (entry.custom_override_type === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(entry.custom_override_url))
              ? entry.custom_override_url
              : null;
          const previewVideo = customVideo || entry.video_url || null;
          const previewImg =
            (!customVideo && entry.custom_override_url) ||
            entry.cutout_url ||
            entry.media_url ||
            entry.bg_blur_url ||
            null;
          const statusNote = savedBadges[entry.scene_index] || (entry.regenerate_requested ? "مجدولة للتبديل" : null);

          return (
            <article
              key={`${entry.scene_id || entry.scene_index}`}
              data-storyboard-scene={entry.scene_index}
              className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#0E1014] flex flex-col"
            >
              {/* Visual preview box */}
              <div className="relative h-28 bg-[#14171D] flex items-center justify-center overflow-hidden border-b border-white/[0.06]">
                {previewImg ? (
                  <img
                    src={previewImg}
                    alt={entry.scene_id || `Scene ${entry.scene_index + 1}`}
                    loading="lazy"
                    className={`w-full h-full ${entry.cutout_url && !entry.custom_override_url ? "object-contain p-2" : "object-cover"}`}
                  />
                ) : previewVideo ? (
                  <video
                    src={previewVideo}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-[#555A63]" />
                )}

                {/* Timestamp range */}
                <span
                  dir="ltr"
                  className="athar-mono absolute bottom-1.5 left-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#0E1014]/88 text-[#F2EFE9] border border-white/[0.12]"
                >
                  {fmtTime(entry.start_sec)}–{fmtTime(entry.end_sec)}
                </span>

                {/* Visual mode badge */}
                <span
                  className={`absolute top-1.5 right-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded border ${modeInfo.cls}`}
                >
                  {modeInfo.label}
                </span>

                {/* Stamp pill */}
                {entry.stamp_text ? (
                  <span className="absolute top-1.5 left-1.5 text-[10px] font-black px-1.5 py-0.5 rounded bg-[#C62828] text-white border border-white/25">
                    {entry.stamp_text}
                  </span>
                ) : null}

                {/* Accent indicator bar */}
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 inset-x-0 h-[3px]"
                  style={{ backgroundColor: accentColor }}
                />
              </div>

              {/* Metadata & Arabic spoken line */}
              <div className="p-3 flex-1 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-[10px] text-[#8E939C]">
                  <span className="font-semibold text-[#F2EFE9]/80 truncate">
                    {entry.station_label || `المشهد ${entry.scene_index + 1}`}
                  </span>
                  {statusNote ? (
                    <span className="inline-flex items-center gap-1 text-[#D4AF37] font-bold shrink-0">
                      <Check className="w-3 h-3" />
                      {statusNote}
                    </span>
                  ) : null}
                </div>

                <p className="text-[11px] text-[#F2EFE9] leading-relaxed line-clamp-2">
                  {entry.spoken_text || "—"}
                </p>

                {isEditing ? (
                  <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
                    <input
                      type="text"
                      dir="ltr"
                      value={promptDraft}
                      onChange={(e) => setPromptDraft(e.target.value)}
                      placeholder="literal_prop_prompt (English)"
                      className="w-full h-8 px-2 rounded-lg bg-[#14171D] border border-white/[0.12] focus:border-[#D4AF37] text-[11px] text-[#F2EFE9] outline-none"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={queryDraft}
                      onChange={(e) => setQueryDraft(e.target.value)}
                      placeholder="broll_query (2-4 words)"
                      className="w-full h-8 px-2 rounded-lg bg-[#14171D] border border-white/[0.12] focus:border-[#D4AF37] text-[11px] text-[#F2EFE9] outline-none"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSaving || busy}
                        onClick={() => void handleSaveSwap(entry)}
                        className="flex-1 h-7 rounded-lg bg-[#D4AF37] hover:bg-[#E2C258] text-[#0E1014] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                        <span>حفظ التبديل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingIdx(null)}
                        className="h-7 px-2 rounded-lg bg-white/[0.06] text-[#8E939C] hover:text-[#F2EFE9] text-[11px] cursor-pointer"
                        aria-label="إلغاء"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 pt-1 mt-auto">
                    <button
                      type="button"
                      disabled={busy || isUploading}
                      onClick={() => openSwapEditor(entry)}
                      className="flex-1 h-8 px-2 rounded-lg bg-[#14171D] hover:bg-white/[0.08] border border-white/[0.1] text-[11px] font-semibold text-[#F2EFE9] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3 text-[#D4AF37]" />
                      <span>تبديل اللقطة</span>
                    </button>

                    <input
                      ref={(el) => {
                        fileInputsRef.current[entry.scene_index] = el;
                      }}
                      type="file"
                      accept="image/*,video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void handleUploadFile(entry, f);
                      }}
                    />
                    <button
                      type="button"
                      disabled={busy || isUploading}
                      onClick={() => fileInputsRef.current[entry.scene_index]?.click()}
                      className="flex-1 h-8 px-2 rounded-lg bg-[#14171D] hover:bg-white/[0.08] border border-white/[0.1] text-[11px] font-semibold text-[#F2EFE9] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {isUploading ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#C62828]" />
                      ) : (
                        <Upload className="w-3 h-3 text-[#C62828]" />
                      )}
                      <span>رفع لقطة مخصصة</span>
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
